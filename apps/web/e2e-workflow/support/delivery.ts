// Helpers of the « delivery » workflow cases (e2e-workflow/delivery.spec.ts). Everything talks to the REAL local API and
// worker; the couriers are the FAKE driver (nothing leaves the machine). Three things the fake driver cannot do are said
// in the cases that need them:
//  - it never reports « picked up / in transit / out for delivery »: `courierReports()` writes those three statuses
//    directly in the local database (parcel row + its event line + the order's delivery status, as the tracking sync does);
//  - it cannot be made unavailable or refuse its keys at SEND time (only the connection test reads `down` / `invalid`);
//  - a parcel created by the fake stays « sent » until a member marks it (failed / delivered / returned).
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { API, type Account } from '../../e2e/support/m1';
import { apiCall, communeOf, open, shopOwner, uniquePhone } from '../../e2e/support/m5-orders';
import { sql } from '../../e2e/support/m10-help';
import { setStockMode } from '../../e2e/support/m2';
import { verifyEmail } from '../../e2e/support/m3-channels';
import { connectFakePages } from '../../e2e/support/m3-inbox';
import { conversationOf, inject, messagesOf } from '../../e2e/support/m4-real';
import { waitJob } from '../../e2e/support/m8';

type Json = Record<string, unknown>;
export type Action = { key: string; enabled: boolean; reasonCode?: string };
export type Courier = { id: string; provider: 'zrexpress' | 'ecotrack' | 'yalidine'; displayName: string; isDefault: boolean; isActive: boolean; baseUrl: string };
export type Event = { at: string; rawStatus: string; mappedStatus: string | null; source: string };
export type Parcel = {
  id: string; orderId: string; orderNumber: string; provider: string; courierAccount: { id: string; displayName: string } | null; status: string; trackingNumber: string | null;
  publicTrackingUrl: string; codAmount: number; courierCost: number | null; failureReason: string | null; deliveryAttempts: number; lastError: string | null;
  error: { code: string; field: string | null; message: string | null } | null; labelSource: string; events: Event[]; actions: Action[];
};
export type History = { field: string; from: string | null; to: string | null; reason: string | null; actor: { type: string; name?: string } | null };
export type Order = {
  id: string; number: string; status: string; deliveryStatus: string; paymentStatus: string; confirmationStatus: string; version: number; total: number; subtotal: number; amountPaid: number; remaining: number;
  deliveryFee: number; courierCost: number | null; returnFee: number | null; feeExplanation: string | null; clientPhone: string; labelPrintedAt: string | null;
  address: { wilayaId: number; communeId: number | null; communeText: string | null; address: string | null; isStopdesk: boolean; stopdeskId: string | null; stopdeskName: string | null };
  shipments: Parcel[]; history: History[]; actions: Action[]; payments: { amount: number; method: string; collectedAtDelivery?: boolean }[];
};
export type Tracking = { status: string; statusLabel: string; courier: string; trackingNumber: string | null; selfDelivery: boolean; isStopdesk: boolean; wilayaName: string | null; events: { status: string; label: string }[] };
export type ApiError = { code: string; message?: string; fields?: Record<string, string>; params?: Json } | undefined;

const idem = () => ({ 'Idempotency-Key': randomUUID() });
export const ADDRESS = 'Cité 500 logements, bât. 12, n° 4';

/* ---------- shop set-up ---------- */
/** `POST /delivery/couriers` (fake driver) + the connection test. Returns the account and what the test answered. */
export async function addCourier(
  request: APIRequestContext,
  a: Account,
  o: { provider: Courier['provider']; displayName?: string; baseUrl?: string; token?: string; isDefault?: boolean; test?: boolean },
): Promise<Courier & { test: { ok: boolean; error: string | null } | null }> {
  const token = o.token ?? `tok-${randomUUID().slice(0, 8)}`;
  const credentials = o.provider === 'zrexpress' ? { token, key: `key-${token}` } : o.provider === 'ecotrack' ? { baseUrl: o.baseUrl ?? `https://wf${randomUUID().slice(0, 6)}.ecotrack.dz`, token } : { apiId: `id-${token}`, apiToken: token };
  const r = await apiCall<Courier>(request, a, 'POST', '/delivery/couriers', { provider: o.provider, credentials, ...(o.displayName ? { displayName: o.displayName } : {}), isDefault: o.isDefault ?? false, sender: { name: 'Boutique Workflow', phone: '0550112233', wilayaId: 19, address: 'Cité 200 logements, Sétif' } });
  expect(r.status, `POST /delivery/couriers ${o.provider}: ${JSON.stringify(r.error)}`).toBeLessThan(300);
  let test: { ok: boolean; error: string | null } | null = null;
  if (o.test !== false) test = (await apiCall<{ ok: boolean; error: string | null }>(request, a, 'POST', `/delivery/couriers/${r.data.id}/test`, {})).data;
  return { ...r.data, test };
}
export const listCouriers = async (request: APIRequestContext, a: Account) => (await apiCall<Courier[]>(request, a, 'GET', '/delivery/couriers')).data;
export const setDefaultCourier = (request: APIRequestContext, a: Account, id: string) => apiCall<Courier>(request, a, 'PATCH', `/delivery/couriers/${id}`, { isDefault: true });

/** Asks for the courier's price list and waits until the worker stored it (the « courier cost » of the grid and of new parcels). */
export async function warmRates(request: APIRequestContext, a: Account, couriers: Courier[], timeoutMs = 120_000) {
  const read = async (c: Courier) => (await apiCall<{ rates: { wilayaId: number; homePrice: number | null; stopdeskPrice: number | null }[] }>(request, a, 'GET', `/delivery/rates?courierAccountId=${c.id}`)).data;
  await expect(async () => {
    for (const c of couriers) expect((await read(c)).rates.length, `price list of ${c.displayName}`).toBeGreaterThan(50);
  }).toPass({ timeout: timeoutMs, intervals: [2000, 3000, 5000] });
}
export async function courierRate(request: APIRequestContext, a: Account, c: Courier, wilayaId: number) {
  const r = await apiCall<{ rates: { wilayaId: number; homePrice: number | null; stopdeskPrice: number | null }[] }>(request, a, 'GET', `/delivery/rates?courierAccountId=${c.id}&wilayaId=${wilayaId}`);
  return r.data.rates.find((x) => x.wilayaId === wilayaId) ?? null;
}

/** Fee grid of the shop: wilaya 16 home 400 / office 250 / return 200 / free home delivery from 5 000 DA; wilaya 33 not served. */
export async function feeGrid(request: APIRequestContext, a: Account) {
  for (const [path, method, body] of [
    ['/delivery/fees/seed', 'POST', { overwrite: false }],
    ['/delivery/fees/16', 'PUT', { homePrice: 400, stopdeskPrice: 250, returnPrice: 200, freeAbove: 5000, isActive: true }],
    ['/delivery/fees/33', 'PUT', { homePrice: 1500, stopdeskPrice: 1000, returnPrice: 700, isActive: false }],
  ] as const) {
    const r = await apiCall(request, a, method as 'POST', path, body as Json);
    expect(r.status, `${method} ${path}: ${JSON.stringify(r.error)}`).toBeLessThan(300);
  }
}
export const quote = async (request: APIRequestContext, a: Account, wilayaId: number, office: boolean, subtotal: number) =>
  (await apiCall<{ fee: number; base: number; free: boolean; reason: string; wilayaServed: boolean; freeFrom: number | null; courierCost: number | null }>(request, a, 'GET', `/delivery/fees/quote?wilayaId=${wilayaId}&stopdesk=${office}&subtotal=${subtotal}`)).data;

export const newShop = (request: APIRequestContext, prefix: string) => shopOwner(request, prefix);
export async function product(request: APIRequestContext, a: Account, name: string, price: number, stock: number): Promise<{ id: string; name: string }> {
  const r = await apiCall<{ id: string; name: string }>(request, a, 'POST', '/products', { name, sku: `WF-${randomUUID().slice(0, 8).toUpperCase()}`, price, stock });
  expect(r.status, JSON.stringify(r.error)).toBeLessThan(300);
  return r.data;
}
export const stockOf = async (request: APIRequestContext, a: Account, productId: string) => (await apiCall<{ stock: number }>(request, a, 'GET', `/products/${productId}`)).data.stock;
export const movementsOf = async (request: APIRequestContext, a: Account, productId: string) =>
  (await apiCall<{ type: string; reason: string; quantity: number }[]>(request, a, 'GET', `/stock/movements?productId=${productId}`)).data.map((m) => `${m.type}/${m.reason}/${m.quantity}`);
/** Cash register rows that name an order (« Commande #CMD-… ») — needs the advanced stock mode. */
export async function cashOf(request: APIRequestContext, a: Account, orderNumber: string) {
  const r = await apiCall<{ type: string; category: string; amount: number; description: string }[]>(request, a, 'GET', '/cash?pageSize=100');
  expect(r.status, `GET /cash: ${JSON.stringify(r.error)}`).toBe(200);
  return r.data.filter((c) => (c.description ?? '').includes(orderNumber)).map((c) => `${c.type}/${c.category}/${c.amount}`);
}

/** Offices (« bureaux ») of a courier in a wilaya — reference data loaded by the worker when the account is created. */
export async function officesOf(request: APIRequestContext, a: Account, provider: 'ecotrack' | 'yalidine', wilayaId: number, timeoutMs = 180_000) {
  let list: { id: string; name: string }[] = [];
  await expect(async () => {
    list = (await apiCall<{ id: string; name: string }[]>(request, a, 'GET', `/delivery/stopdesks?provider=${provider}&wilayaId=${wilayaId}`)).data;
    expect(list.length, `offices of ${provider} in wilaya ${wilayaId}`).toBeGreaterThan(0);
  }).toPass({ timeout: timeoutMs, intervals: [2000, 4000] });
  return list;
}

/* ---------- orders ---------- */
export type NewOrder = { productId: string; quantity?: number; status?: 'new' | 'confirmed'; name?: string; wilayaId?: number; office?: boolean; officeId?: string; communeText?: string; amountPaid?: number; conversationId?: string; deliveryFee?: number };
export async function tryOrder(request: APIRequestContext, a: Account, o: NewOrder) {
  const wilayaId = o.wilayaId ?? 16;
  const delivery: Json = { wilayaId, isStopdesk: !!o.office };
  if (o.communeText) delivery.communeText = o.communeText;
  else delivery.communeId = await communeOf(request, wilayaId);
  if (o.office) {
    if (o.officeId) delivery.stopdeskId = o.officeId;
  } else delivery.address = ADDRESS;
  if (o.deliveryFee !== undefined) delivery.deliveryFee = o.deliveryFee;
  return apiCall<Order>(
    request,
    a,
    'POST',
    '/orders',
    { client: { name: o.name ?? 'Amina Belkacem', phone: uniquePhone() }, items: [{ productId: o.productId, quantity: o.quantity ?? 1 }], delivery, paymentMethod: 'cash', status: o.status ?? 'confirmed', ...(o.amountPaid ? { amountPaid: o.amountPaid } : {}), ...(o.conversationId ? { conversationId: o.conversationId } : {}) },
    idem(),
  );
}
export async function newOrder(request: APIRequestContext, a: Account, o: NewOrder): Promise<Order> {
  const r = await tryOrder(request, a, o);
  expect(r.status, `POST /orders: ${JSON.stringify(r.error)}`).toBeLessThan(300);
  return r.data;
}
export async function orderOf(request: APIRequestContext, a: Account, id: string): Promise<Order> {
  const r = await apiCall<Order>(request, a, 'GET', `/orders/${id}`);
  expect(r.status).toBe(200);
  return r.data;
}
export async function confirm(request: APIRequestContext, a: Account, id: string) {
  const o = await orderOf(request, a, id);
  const r = await apiCall<Order>(request, a, 'POST', `/orders/${id}/status`, { to: 'confirmed', version: o.version }, idem());
  expect(r.status, `confirm: ${JSON.stringify(r.error)}`).toBeLessThan(300);
}
/** History lines, oldest first: « status: confirmed → shipped (courier) ». */
export const historyOf = (o: Order) => [...o.history].reverse().map((h) => `${h.field}: ${h.from ?? '—'} → ${h.to}${h.reason ? ` · ${h.reason}` : ''} (${h.actor?.type ?? '?'})`);
/** The parcel an order page shows: the newest that is not cancelled, else the newest. */
export const parcelOfOrder = (o: Order): Parcel | null => {
  const sorted = [...o.shipments].sort((x, y) => (x.id < y.id ? 1 : -1));
  return sorted.find((s) => s.status !== 'cancelled') ?? sorted[0] ?? null;
};

/* ---------- parcels ---------- */
export async function parcelOf(request: APIRequestContext, a: Account, id: string): Promise<Parcel> {
  const r = await apiCall<Parcel>(request, a, 'GET', `/shipments/${id}`);
  expect(r.status).toBe(200);
  return r.data;
}
export async function waitParcel(request: APIRequestContext, a: Account, id: string, ok: (p: Parcel) => boolean = (p) => p.status !== 'pending', timeoutMs = 60_000): Promise<Parcel> {
  let last: Parcel | null = null;
  await expect
    .poll(async () => ok((last = await parcelOf(request, a, id))), { timeout: timeoutMs, intervals: [400, 800, 1500] })
    .toBe(true);
  return last!;
}
/** `POST /orders/:id/shipments` with the ORDER's own address and office (what the send dialog sends when nothing is edited). */
export async function trySend(request: APIRequestContext, a: Account, orderId: string, courierId?: string, patch: Json = {}) {
  const ad = (await orderOf(request, a, orderId)).address;
  return apiCall<Parcel>(
    request,
    a,
    'POST',
    `/orders/${orderId}/shipments`,
    { ...(courierId ? { courierAccountId: courierId } : {}), wilayaId: ad.wilayaId, communeId: ad.communeId, communeText: ad.communeId ? null : ad.communeText, address: ad.address, isStopdesk: ad.isStopdesk, ...(ad.stopdeskId ? { stopdeskId: ad.stopdeskId } : {}), ...patch },
    idem(),
  );
}
/** Sends and waits until the worker called the (fake) courier. */
export async function send(request: APIRequestContext, a: Account, orderId: string, courierId?: string, patch: Json = {}): Promise<Parcel> {
  const r = await trySend(request, a, orderId, courierId, patch);
  expect(r.status, `send: ${JSON.stringify(r.error)}`).toBeLessThan(300);
  return waitParcel(request, a, r.data.id);
}
/** A parcel action (`cancel`, `mark-failed`, `mark-delivered`, `mark-returned`, `retry`, `retry-delivery`, `change-courier`). */
export const parcelAction = (request: APIRequestContext, a: Account, id: string, action: string, body: Json = {}) => apiCall<Parcel>(request, a, 'POST', `/shipments/${id}/${action}`, body, idem());
export async function mark(request: APIRequestContext, a: Account, id: string, action: 'mark-failed' | 'mark-delivered' | 'mark-returned', body: Json = {}) {
  const r = await parcelAction(request, a, id, action, body);
  expect(r.status, `${action}: ${JSON.stringify(r.error)}`).toBeLessThan(300);
  return r.data;
}

const ON_THE_WAY = { picked_up: ['Ramassé', 'in_transit'], in_transit: ['En transit', 'in_transit'], out_for_delivery: ['Sorti en livraison', 'out_for_delivery'] } as const;
/**
 * The fake courier never reports these three statuses. Written directly in the local database, as the tracking sync
 * writes them (04 §1.5): the parcel status, one event line of the courier, and the order's delivery status
 * (picked up and in transit read « in_transit » on the order). Everything the screens then show is computed by the app.
 */
export async function courierReports(parcelId: string, status: keyof typeof ON_THE_WAY) {
  const [raw, delivery] = ON_THE_WAY[status];
  await sql(`UPDATE "Shipment" SET "status" = '${status}', "rawStatus" = '${raw}', "lastEventAt" = now(), "lastSyncedAt" = now() WHERE "id" = $1::uuid`, parcelId);
  await sql(`INSERT INTO "ShipmentEvent" ("shipmentId", "rawStatus", "mappedStatus", "at", "source") VALUES ($1::uuid, '${raw}', '${status}', now(), 'poll')`, parcelId);
  await sql(`UPDATE "Order" SET "deliveryStatus" = '${delivery}', "version" = "version" + 1 WHERE "id" = (SELECT "orderId" FROM "Shipment" WHERE "id" = $1::uuid)`, parcelId);
}

/* ---------- public tracking page ---------- */
export const trackPath = (p: Pick<Parcel, 'publicTrackingUrl'>) => `/fr${new URL(p.publicTrackingUrl).pathname.replace(/^\/(fr|ar|en)(?=\/)/, '')}`;
export async function tracking(request: APIRequestContext, p: Pick<Parcel, 'publicTrackingUrl'>): Promise<Tracking> {
  const res = await request.get(`${API}/track/${new URL(p.publicTrackingUrl).pathname.split('/').pop()}`);
  expect(res.ok(), await res.text()).toBeTruthy();
  return ((await res.json()) as { data: Tracking }).data;
}
/** Opens `/fr/s/<token>` (the page the customer gets) and returns its visible text. */
export async function openTracking(page: Page, p: Pick<Parcel, 'publicTrackingUrl'>, status?: string): Promise<string> {
  const card = page.getByTestId('tracking-public');
  await open(page, trackPath(p), () => (status ? card.and(page.locator(`[data-state="${status}"]`)) : card.and(page.locator('[data-state]:not([data-state="loading"])'))));
  return (await card.innerText()).replace(/\s+/g, ' ').trim();
}

/* ---------- screens ---------- */
export const block = (page: Page) => page.getByTestId('delivery-block');
export const flat = (s: string, max = 400) => s.replace(/[⁦-⁩]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
/** Opens the order page; returns the head line (number + status pill) and the text of the LIVRAISON block. */
export async function openOrder(page: Page, id: string): Promise<{ head: string; delivery: string }> {
  await open(page, `/fr/orders/${id}`, () => block(page));
  const main = flat(await page.locator('main').first().innerText(), 4000);
  return { head: main.slice(0, main.indexOf('SOURCE') > 0 ? main.indexOf('SOURCE') : 60).trim(), delivery: flat(await block(page).innerText(), 700) };
}
export const row = (page: Page, orderId: string) => page.locator(`tr[data-row="${orderId}"]`);
/** The row of an order in the orders list (`/fr/orders`) — one line of visible text. */
export async function ordersListRow(page: Page, orderId: string): Promise<string> {
  await open(page, `/fr/orders?ids=${orderId}`, () => row(page, orderId));
  return flat(await row(page, orderId).innerText());
}
/** The row of an order in « Livraison & suivi » (`/fr/delivery`, tab Toutes). */
export async function deliveryListRow(page: Page, orderId: string): Promise<string> {
  await open(page, `/fr/delivery?tab=all&ids=${orderId}`, () => row(page, orderId));
  return flat(await row(page, orderId).innerText());
}
export const historyText = async (page: Page) => flat(await page.getByTestId('history-block').innerText(), 900);

/* ---------- documents ---------- */
export type LabelFile = { url: string; fileName: string; size: number; source: 'courier' | 'djaber'; format: string };
export async function label(request: APIRequestContext, a: Account, parcelId: string, format: 'a6' | 'thermal' | 'a5', source?: 'djaber') {
  const res = await apiCall<LabelFile>(request, a, 'GET', `/shipments/${parcelId}/label?format=${format}${source ? `&source=${source}` : ''}`);
  expect(res.status, `label ${format}: ${JSON.stringify(res.error)}`).toBe(200);
  return res.data;
}
/** Page count and size (millimetres, rounded) of a PDF served by the API (signed URL). */
export async function pdfPages(request: APIRequestContext, url: string): Promise<{ pages: number; mm: string[] }> {
  const res = await request.get(url);
  expect(res.ok(), `download ${url.split('?')[0]} → ${res.status()}`).toBeTruthy();
  const require = createRequire(resolve(__dirname, '../../../api/package.json'));
  const { PDFDocument } = require('pdf-lib') as { PDFDocument: { load: (b: Buffer) => Promise<{ getPages: () => { getSize: () => { width: number; height: number } }[] }> } };
  const doc = await PDFDocument.load(await res.body());
  const mm = (pt: number) => Math.round((pt / 72) * 25.4);
  const pages = doc.getPages();
  return { pages: pages.length, mm: pages.map((p) => `${mm(p.getSize().width)}×${mm(p.getSize().height)}`) };
}
/** The text lines printed on a PDF made by Djaber or by the fake courier (standard fonts, text stored as hex strings). */
export async function pdfText(request: APIRequestContext, url: string): Promise<string[]> {
  const res = await request.get(url);
  expect(res.ok(), `download ${url.split('?')[0]} → ${res.status()}`).toBeTruthy();
  const bin = (await res.body()).toString('latin1');
  let ops = '';
  for (const m of bin.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    try {
      ops += `${inflateSync(Buffer.from(m[1]!, 'latin1')).toString('latin1')}\n`;
    } catch {
      ops += `${m[1]}\n`;
    }
  }
  const lines: string[] = [];
  for (const t of ops.matchAll(/\[((?:<[0-9A-Fa-f]*>|[^\]])*)\]\s*TJ|<([0-9A-Fa-f]+)>\s*Tj/g)) {
    const hex = t[1] !== undefined ? [...t[1].matchAll(/<([0-9A-Fa-f]*)>/g)].map((x) => x[1]).join('') : t[2]!;
    lines.push(Buffer.from(hex, 'hex').toString('latin1'));
  }
  return lines;
}
export { waitJob };

/* ---------- the shops of the file ---------- */
// One set of shops per RUN, not per worker: a case that stays KO makes Playwright start a new worker (and `beforeAll`
// again). The shops of the run are kept in a temp file keyed by the runner's process id, so a run signs up twice.
export type World = {
  runner: number;
  /** Main shop: ZR Express (default) + two EcoTrack accounts + Yalidine, advanced stock mode, fee grid, automatic send OFF. */
  a: Account;
  /** A shop that never gets a courier (manual shipping, no-courier refusals, fee grid edits). */
  b: Account;
  zr: Courier; noest: Courier; anderson: Courier; yal: Courier;
  product: { id: string; name: string }; bProduct: { id: string; name: string };
  yalOffice: { id: string; name: string }; ecoOffice: { id: string; name: string };
  tests: string[];
  /** A fake Facebook page of the main shop (customer messages), or why it could not be connected. */
  channelId: string | null; channelError: string | null;
};
const CACHE = join(tmpdir(), 'djaber-wfdlv-world.json');
export async function world(request: APIRequestContext): Promise<World> {
  if (existsSync(CACHE)) {
    try {
      const saved = JSON.parse(readFileSync(CACHE, 'utf8')) as World;
      if (saved.runner === process.ppid) return saved; // tokens are renewed by the first API call
    } catch {
      /* unreadable cache: new shops */
    }
  }
  const a = await shopOwner(request, 'wfdlv');
  const b = await shopOwner(request, 'wfdlvb');
  for (const s of [a, b]) {
    await setStockMode(request, s, 'advanced'); // the cash register lines (COD, return fee) are advanced-mode screens
    await feeGrid(request, s);
  }
  const zr = await addCourier(request, a, { provider: 'zrexpress', isDefault: true });
  const noest = await addCourier(request, a, { provider: 'ecotrack', displayName: 'Noest Express', baseUrl: 'https://noest.ecotrack.dz' });
  const anderson = await addCourier(request, a, { provider: 'ecotrack', displayName: 'Anderson Delivery', baseUrl: 'https://anderson.ecotrack.dz' });
  const yal = await addCourier(request, a, { provider: 'yalidine' });
  const tests = [zr, noest, anderson, yal].map((x) => `${x.displayName}: ${x.test?.ok ? 'connexion OK' : `refusée (${x.test?.error})`}`);
  await warmRates(request, a, [zr, noest, anderson, yal], 240_000);
  let channelId: string | null = null;
  let channelError: string | null = null;
  try {
    await verifyEmail(request, a);
    channelId = (await connectFakePages(request, a))[0]?.id ?? null;
  } catch (e) {
    channelError = (e instanceof Error ? e.message : String(e)).slice(0, 200);
  }
  const w: World = {
    runner: process.ppid, a, b, zr, noest, anderson, yal, tests, channelId, channelError,
    product: await product(request, a, 'Parfum Oud', 3000, 500),
    bProduct: await product(request, b, 'Parfum Musc', 3000, 100),
    yalOffice: (await officesOf(request, a, 'yalidine', 16))[0]!,
    ecoOffice: (await officesOf(request, a, 'ecotrack', 16))[0]!,
  };
  writeFileSync(CACHE, JSON.stringify(w));
  return w;
}

/* ---------- the customer's conversation ---------- */
let senderSeq = Date.now() % 9000;
/** A fake customer writes to the shop's page; returns the conversation the order will be tied to. */
export async function customerConversation(request: APIRequestContext, a: Account, channelId: string) {
  const sender = String(1000 + (senderSeq++ % 9000));
  await inject(request, a, { channelId, sender, text: 'Salam, je veux commander' });
  return conversationOf(request, a, sender);
}
/** The texts the shop sent to the customer in a conversation (everything that is not the customer's own message). */
export async function sentToCustomer(request: APIRequestContext, a: Account, conversationId: string): Promise<string[]> {
  const list = await messagesOf(request, a, conversationId);
  return list.filter((m) => m.direction !== 'inbound' && m.text).map((m) => `[${m.author}] ${m.text}`);
}
