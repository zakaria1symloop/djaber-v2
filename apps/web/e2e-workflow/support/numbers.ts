// Helpers of the « numbers » workflow cases (numbers.spec.ts, NUM-…).
//
// Method: ONE shop (« the numbers shop ») receives a KNOWN list of orders — the table `BOOK` below, every amount typed by
// hand next to its calculation — through the real API (fake courier, fake Meta, nothing leaves the machine). The cases
// then read the same figure on every screen / API / exported file and compare it with what the table gives. Nothing of
// the expected side is read from the app. That shop is never changed by a case.
// A second shop (« the playground ») takes everything that changes figures or needs bulk data: an order delivered then
// returned, 105 suppliers, 105 products, a rated order, the report filters.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { API, authHeaders, type Account } from '../../e2e/support/m1';
import { freshToken } from '../../e2e/support/m4-inbox';
import { communeOf, uniquePhone } from '../../e2e/support/m5-orders';
import { seedCourier } from '../../e2e/support/m6';
import { gdsOwner } from '../../e2e/support/m7';
import { until } from './kit';

export type Json = Record<string, unknown>;
export type ApiError = { code: string; message?: string; params?: Json; fields?: Json; details?: Json | null };
export type Res<T = Json> = { status: number; data: T; meta?: Json; error?: ApiError };

/* ------------------------------------------------------------------ API ---- */
/** One API call with the account's token (renewed when needed). POSTs carry a fresh Idempotency-Key. The raw answer is returned. */
export async function api<T = Json>(request: APIRequestContext, a: Account, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, data?: Json): Promise<Res<T>> {
  await freshToken(request, a);
  const res = await request.fetch(`${API}${path}`, { method, headers: { ...authHeaders(a), ...(method === 'POST' ? { 'Idempotency-Key': randomUUID() } : {}) }, ...(data === undefined ? {} : { data }) });
  const text = await res.text();
  let body: { data?: T; meta?: Json; error?: ApiError } = {};
  try {
    body = text ? (JSON.parse(text) as typeof body) : {};
  } catch {
    body = { error: { code: `HTTP_${res.status()}`, message: text.slice(0, 200) } };
  }
  return { status: res.status(), data: body.data as T, meta: body.meta, error: body.error };
}
/** Same call, refused answers fail the test with the server's own words (set-up steps). */
export async function must<T = Json>(request: APIRequestContext, a: Account, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, data?: Json): Promise<T> {
  const r = await api<T>(request, a, method, path, data);
  expect(r.status, `${method} ${path}: ${JSON.stringify(r.error)}`).toBeLessThan(300);
  return r.data;
}
export const get = <T = Json>(request: APIRequestContext, a: Account, path: string) => must<T>(request, a, 'GET', path);
export const said = (r: Res<unknown>) => (r.error ? `${r.status} ${r.error.code} « ${r.error.message ?? ''} »` : String(r.status));

/* ------------------------------------------------------------------ time (Africa/Algiers = UTC+1, no summer time) ---- */
const DAY = 86_400_000;
/** `YYYY-MM-DD` of the Algiers day `daysAgo` days before today. */
export const algiersDay = (daysAgo = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - daysAgo * DAY));
/** The instant of `HH:MM` (Algiers clock) of an Algiers day, as ISO text with the +01:00 offset. */
export const algiersAt = (day: string, hhmm: string) => `${day}T${hhmm}:00+01:00`;

/* ------------------------------------------------------------------ the numbers shop: catalogue, fees ---- */
/** Customer delivery prices of the shop's fee grid, wilaya 16 (Alger). Free HOME delivery from 8 000 DA of products after discount. */
export const GRID = { wilayaId: 16, home: 600, office: 350, returnFee: 250, freeAbove: 8000 } as const;

export type ProductKey = 'parfum' | 'robe' | 'foulard' | 'sac' | 'savon';
/** price = selling price, cost = purchase price, stock = units typed at creation, min = alert threshold. */
export const CATALOGUE: Record<ProductKey, { name: string; price: number; cost: number; stock: number; min: number }> = {
  parfum: { name: 'Parfum Oud Numbers', price: 3000, cost: 1800, stock: 50, min: 5 },
  robe: { name: 'Robe Satin Numbers', price: 4500, cost: 2500, stock: 40, min: 5 },
  foulard: { name: 'Foulard Soie Numbers', price: 1200, cost: 700, stock: 6, min: 5 },
  sac: { name: 'Sac Cuir Numbers', price: 9000, cost: 6000, stock: 3, min: 1 },
  savon: { name: 'Savon Alep Numbers', price: 2000, cost: 1100, stock: 2, min: 1 },
};

/**
 * Where an order of the book ends:
 * new · confirmed · preparing · shipped (parcel created at the fake courier) · delivered-hand (marked delivered by the shop, cash
 * collected at delivery) · delivered-courier (parcel sent then reported delivered) · cancelled-new (cancelled before confirmation) ·
 * cancelled-confirmed (confirmed then cancelled) · returned-courier (parcel sent then returned, return fee of the grid) ·
 * delivered-returned (marked delivered by the shop, then returned — no courier, so no return fee).
 */
export type End = 'new' | 'confirmed' | 'preparing' | 'shipped' | 'delivered-hand' | 'delivered-courier' | 'cancelled-new' | 'cancelled-confirmed' | 'returned-courier' | 'delivered-returned';
export type Entry = {
  key: string;
  what: string;
  client: string;
  lines: [ProductKey, number][];
  to: 'home' | 'office';
  end: End;
  discount?: number;
  /** cash deposit taken when the order is created */
  deposit?: number;
  /** ordered AND delivered that many days ago (Algiers), instead of today */
  daysAgo?: number;
  /** ordered at 00:10 and delivered at 00:20 today, Algiers clock: 23:10 / 23:20 of YESTERDAY in UTC */
  justAfterMidnight?: boolean;
  /** hand calculation: products − discount, delivery fee charged to the customer, total = the two together */
  fee: number;
  total: number;
};

export const LOYAL = 'Karim Benslimane';
/**
 * THE BOOK — 16 orders, every outcome. `fee` and `total` are typed by hand:
 * total = Σ(price × quantity) − discount + fee; fee = 600 home / 350 office, 0 at home from 8 000 DA of products (after discount).
 */
export const BOOK: Entry[] = [
  { key: 'O01', what: 'new, not confirmed', client: 'Amina Belkacem', lines: [['parfum', 1]], to: 'home', end: 'new', fee: 600, total: 3600 }, // 3 000 + 600
  { key: 'O02', what: 'confirmed, office', client: 'Sofiane Hamdi', lines: [['robe', 1]], to: 'office', end: 'confirmed', fee: 350, total: 4850 }, // 4 500 + 350
  { key: 'O03', what: 'in preparation', client: 'Nadia Cherif', lines: [['parfum', 2]], to: 'home', end: 'preparing', fee: 600, total: 6600 }, // 6 000 + 600
  { key: 'O04', what: 'shipped with the courier', client: 'Yacine Mansouri', lines: [['robe', 1]], to: 'home', end: 'shipped', fee: 600, total: 5100 }, // 4 500 + 600
  { key: 'O05', what: 'delivered by the shop, cash at delivery, home', client: LOYAL, lines: [['parfum', 1], ['foulard', 2]], to: 'home', end: 'delivered-hand', fee: 600, total: 6000 }, // 3 000 + 2 400 + 600
  { key: 'O06', what: 'delivered by the shop, cash at delivery, office (just after midnight)', client: 'Lina Bouzid', lines: [['robe', 1]], to: 'office', end: 'delivered-hand', justAfterMidnight: true, fee: 350, total: 4850 }, // 4 500 + 350
  { key: 'O07', what: 'delivered through the courier', client: 'Riad Meziane', lines: [['parfum', 2]], to: 'home', end: 'delivered-courier', fee: 600, total: 6600 }, // 6 000 + 600
  { key: 'O08', what: 'cancelled before confirmation', client: LOYAL, lines: [['foulard', 1]], to: 'home', end: 'cancelled-new', fee: 600, total: 1800 }, // 1 200 + 600
  { key: 'O09', what: 'cancelled after confirmation', client: 'Samia Touati', lines: [['robe', 1]], to: 'home', end: 'cancelled-confirmed', fee: 600, total: 5100 }, // 4 500 + 600
  { key: 'O10', what: 'returned by the courier, return fee 250', client: 'Mourad Ziani', lines: [['parfum', 1]], to: 'home', end: 'returned-courier', fee: 600, total: 3600 }, // 3 000 + 600
  { key: 'O11', what: 'discount 500, delivered', client: LOYAL, lines: [['robe', 1]], to: 'home', end: 'delivered-hand', discount: 500, fee: 600, total: 4600 }, // 4 500 − 500 + 600
  { key: 'O12', what: 'free delivery (9 000 ≥ 8 000), delivered', client: 'Ines Saadi', lines: [['sac', 1]], to: 'home', end: 'delivered-hand', fee: 0, total: 9000 }, // 9 000 + 0
  { key: 'O13', what: 'confirmed, paid partly (deposit 1 000)', client: 'Walid Ferhat', lines: [['parfum', 1]], to: 'home', end: 'confirmed', deposit: 1000, fee: 600, total: 3600 }, // 3 000 + 600
  { key: 'O14', what: 'delivered by the shop, then returned', client: 'Hakim Daoud', lines: [['foulard', 1]], to: 'home', end: 'delivered-returned', fee: 600, total: 1800 }, // 1 200 + 600
  { key: 'O15', what: 'delivered, takes the last 2 units of the product', client: 'Farida Kaci', lines: [['savon', 2]], to: 'home', end: 'delivered-hand', fee: 600, total: 4600 }, // 4 000 + 600
  { key: 'O16', what: 'ordered and delivered 3 days ago', client: 'Djamel Rahmani', lines: [['robe', 1]], to: 'home', end: 'delivered-hand', daysAgo: 3, fee: 600, total: 5100 }, // 4 500 + 600
];

/* ------------------------------------------------------------------ the expected figures, from the BOOK only ---- */
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
const isDelivered = (e: Entry) => e.end === 'delivered-hand' || e.end === 'delivered-courier';
const isOpen = (e: Entry) => e.end === 'new' || e.end === 'confirmed' || e.end === 'preparing' || e.end === 'shipped';
const isCancelled = (e: Entry) => e.end === 'cancelled-new' || e.end === 'cancelled-confirmed';
const isReturned = (e: Entry) => e.end === 'returned-courier' || e.end === 'delivered-returned';
/** the units of an order have left the stock for good (not `new`: only held; cancelled / returned: put back) */
const tookStock = (e: Entry) => e.end !== 'new' && !isCancelled(e) && !isReturned(e);
const gross = (e: Entry) => sum(e.lines.map(([p, q]) => CATALOGUE[p].price * q));
const cogs = (e: Entry) => sum(e.lines.map(([p, q]) => CATALOGUE[p].cost * q));
const units = (e: Entry) => sum(e.lines.map(([, q]) => q));
export const STATUS_OF: Record<End, string> = { new: 'new', confirmed: 'confirmed', preparing: 'preparing', shipped: 'shipped', 'delivered-hand': 'delivered', 'delivered-courier': 'delivered', 'cancelled-new': 'cancelled', 'cancelled-confirmed': 'cancelled', 'returned-courier': 'returned', 'delivered-returned': 'returned' };

export type Scope = 'all' | 'today' | 'threeDaysAgo';
const inScope = (e: Entry, s: Scope) => (s === 'all' ? true : s === 'today' ? !e.daysAgo : e.daysAgo === 3);

/**
 * The figures the BOOK gives, with the rule each one follows (docs/specs/04-business-rules.md §4 « Named figures », §3):
 * - Revenue = Σ total of the DELIVERED orders, on the day of delivery (« Revenue = Σ Sale.total (soldAt) + Σ Order.total (delivered, deliveredAt) »);
 * - Net revenue = Revenue − delivery fees; Pipeline = Σ total of the orders new / confirmed / preparing / shipped;
 * - Cash collected = Σ amount paid of the orders placed in the period (« the same money as Caisse and the Paiements report »):
 *   the delivered orders paid at delivery + the deposit; a returned or cancelled order keeps no money (04 §3: auto income rows removed);
 * - Ventes brutes = line amounts before discounts, without delivery fees, of the delivered orders; COGS = their purchase prices;
 * - Caisse: one income per delivered cash-on-delivery order + the deposit; one expense « shipping » = the grid's return fee for the
 *   parcel returned by the courier (none for the order returned without a courier).
 */
export function expected(scope: Scope = 'all') {
  const book = BOOK.filter((e) => inScope(e, scope));
  const delivered = book.filter(isDelivered);
  const open = BOOK.filter(isOpen); // a state of now, whatever the period
  const revenue = sum(delivered.map((e) => e.total));
  const deliveryFees = sum(delivered.map((e) => e.fee));
  const discounts = sum(delivered.map((e) => e.discount ?? 0));
  const deposits = sum(book.filter((e) => !isCancelled(e) && !isReturned(e) && !isDelivered(e)).map((e) => e.deposit ?? 0));
  const returnCosts = book.filter((e) => e.end === 'returned-courier').length * GRID.returnFee;
  const byStatus: Record<string, number> = {};
  for (const e of book) byStatus[STATUS_OF[e.end]] = (byStatus[STATUS_OF[e.end]] ?? 0) + 1;
  const products = (Object.keys(CATALOGUE) as ProductKey[]).map((key) => {
    const c = CATALOGUE[key];
    const soldQty = sum(delivered.flatMap((e) => e.lines.filter(([p]) => p === key).map(([, q]) => q)));
    const outQty = sum(BOOK.filter(tookStock).flatMap((e) => e.lines.filter(([p]) => p === key).map(([, q]) => q)));
    const stock = c.stock - outQty;
    return { key, name: c.name, soldQty, grossSales: soldQty * c.price, cogs: soldQty * c.cost, stock, state: stock === 0 ? 'out' : stock <= c.min ? 'low' : 'ok', valueAtCost: stock * c.cost, valueAtRetail: stock * c.price };
  });
  const loyal = book.filter((e) => e.client === LOYAL);
  return {
    orders: book.length,
    byStatus,
    toConfirm: BOOK.filter((e) => e.end === 'new').length,
    deliveredOrders: delivered.length,
    revenue,
    deliveryFees,
    netRevenue: revenue - deliveryFees,
    discounts,
    avgBasket: delivered.length ? Math.round(revenue / delivered.length) : 0,
    pipeline: sum(open.map((e) => e.total)),
    cashCollected: revenue + deposits,
    cashIn: revenue + deposits,
    cashOut: returnCosts,
    cashBalance: revenue + deposits - returnCosts,
    returnCosts,
    returnedOrders: book.filter(isReturned).length,
    cancelledOrders: book.filter(isCancelled).length,
    grossSales: sum(delivered.map(gross)),
    cogs: sum(delivered.map(cogs)),
    unitsSold: sum(delivered.map(units)),
    /** parcels created at the fake courier: shipped, delivered through the courier, returned by the courier */
    parcels: book.filter((e) => e.end === 'shipped' || e.end === 'delivered-courier' || e.end === 'returned-courier').length,
    parcelsDelivered: book.filter((e) => e.end === 'delivered-courier').length,
    parcelsReturned: book.filter((e) => e.end === 'returned-courier').length,
    codByCourier: sum(book.filter((e) => e.end === 'delivered-courier').map((e) => e.total)),
    customerFeesOnParcels: sum(book.filter((e) => e.end === 'shipped' || e.end === 'delivered-courier' || e.end === 'returned-courier').map((e) => e.fee)),
    products,
    lowStock: products.filter((p) => p.state === 'low').length,
    outOfStock: products.filter((p) => p.state === 'out').length,
    stockAtCost: sum(products.map((p) => p.valueAtCost)),
    stockAtRetail: sum(products.map((p) => p.valueAtRetail)),
    stockUnits: sum(products.map((p) => p.stock)),
    loyal: { orders: loyal.length, delivered: loyal.filter(isDelivered).length, cancelled: loyal.filter(isCancelled).length, spent: sum(loyal.filter(isDelivered).map((e) => e.total)) },
  };
}
export type Expected = ReturnType<typeof expected>;

/* ------------------------------------------------------------------ building the shops ---- */
export type Made = { key: string; id: string; number: string; clientId: string; parcelId?: string };
export type Shop = {
  owner: Account;
  /** Algiers day the book was written (the « today » of the expected figures) */
  day: string;
  products: Record<ProductKey, { id: string; name: string; sku: string }>;
  orders: Made[];
  loyalId: string;
  courierId: string;
  /** what the fake courier charges the SHOP for a home parcel to wilaya 16 (its price list, read once at set-up; null = no price list) */
  courierHomeCost: number | null;
  /** false when the order « just after midnight » could not be back-dated (run before 00:40 Algiers) */
  midnight: boolean;
};
export type Playground = { owner: Account; day: string; courierId: string; courierHomeCost: number | null; channelId?: string | null; channelError?: string | null };

const CACHE = join(tmpdir(), 'djaber-wfnum-shops.json');
type Cache = { runner: number; day: string; shop?: Shop; play?: Playground };
/**
 * A failed case restarts the Playwright worker and runs `beforeAll` again: the shops of the run are kept in a temp file keyed by
 * the runner's process id, so a run signs up once. `WF_NUM_REUSE=1` (writing the cases only) keeps them from one run to the
 * next during the same Algiers day.
 */
function readCache(): Cache | null {
  if (!existsSync(CACHE)) return null;
  try {
    const c = JSON.parse(readFileSync(CACHE, 'utf8')) as Cache;
    if (c.day !== algiersDay()) return null;
    return c.runner === process.ppid || process.env.WF_NUM_REUSE === '1' ? c : null;
  } catch {
    return null;
  }
}
const writeCache = (patch: Partial<Cache>) => writeFileSync(CACHE, JSON.stringify({ ...(readCache() ?? {}), runner: process.ppid, day: algiersDay(), ...patch }));

/** Asks for the courier's price list (the worker stores it) and returns its home price for wilaya 16: the « courier cost » of new parcels. */
export async function courierHomeCost(request: APIRequestContext, a: Account, courierId: string): Promise<number | null> {
  type Rates = { rates: { wilayaId: number; homePrice: number | null; stopdeskPrice: number | null }[] };
  const r = await until(
    async () => (await api<Rates>(request, a, 'GET', `/delivery/rates?courierAccountId=${courierId}&wilayaId=${GRID.wilayaId}`)).data,
    (x) => (x?.rates ?? []).some((q) => q.wilayaId === GRID.wilayaId && q.homePrice !== null),
    { timeoutMs: 120_000, everyMs: 2000 },
  );
  return r?.rates?.find((q) => q.wilayaId === GRID.wilayaId)?.homePrice ?? null;
}

export async function feeGrid(request: APIRequestContext, a: Account) {
  await must(request, a, 'POST', '/delivery/fees/seed', { overwrite: false });
  await must(request, a, 'PUT', `/delivery/fees/${GRID.wilayaId}`, { homePrice: GRID.home, stopdeskPrice: GRID.office, returnPrice: GRID.returnFee, freeAbove: GRID.freeAbove, isActive: true });
}

type OrderView = { id: string; number: string; status: string; version: number; total: number; subtotal: number; discount: number; deliveryFee: number; amountPaid: number; paymentStatus: string; deliveryStatus: string; client: { id: string }; shipments?: { id: string; status: string; provider: string }[] };
export const orderOf = (request: APIRequestContext, a: Account, id: string) => get<OrderView & Json>(request, a, `/orders/${id}`);
export async function move(request: APIRequestContext, a: Account, id: string, to: string, extra: Json = {}) {
  const o = await orderOf(request, a, id);
  return must<OrderView>(request, a, 'POST', `/orders/${id}/status`, { to, version: o.version, ...extra });
}
/** `POST /orders` by hand (source « manual »), wilaya 16. */
export async function placeOrder(
  request: APIRequestContext,
  a: Account,
  o: { lines: { productId: string; quantity: number }[]; to: 'home' | 'office'; client: { name: string; phone: string } | { id: string }; status?: 'new' | 'confirmed'; discount?: number; amountPaid?: number; orderedAt?: string; conversationId?: string },
): Promise<OrderView> {
  const communeId = await communeOf(request, GRID.wilayaId);
  const delivery = o.to === 'office' ? { wilayaId: GRID.wilayaId, communeId, isStopdesk: true, stopdeskId: `${GRID.wilayaId}01` } : { wilayaId: GRID.wilayaId, communeId, isStopdesk: false, address: 'Cité 500 logements, bât. 12, n° 4' };
  return must<OrderView>(request, a, 'POST', '/orders', {
    client: o.client,
    items: o.lines,
    delivery,
    paymentMethod: 'cash',
    status: o.status ?? 'new',
    ...(o.discount ? { discount: o.discount } : {}),
    ...(o.amountPaid ? { amountPaid: o.amountPaid } : {}),
    ...(o.orderedAt ? { orderedAt: o.orderedAt } : {}),
    ...(o.conversationId ? { conversationId: o.conversationId } : {}),
  });
}
type Parcel = { id: string; status: string; orderId: string };
/** Sends a confirmed order to the fake courier and waits until the worker created the parcel. */
export async function sendToCourier(request: APIRequestContext, a: Account, orderId: string, courierId: string): Promise<Parcel> {
  const o = await get<{ address: { wilayaId: number; communeId: number | null; communeText: string | null; address: string | null; isStopdesk: boolean } }>(request, a, `/orders/${orderId}`);
  const ad = o.address;
  const p = await must<Parcel>(request, a, 'POST', `/orders/${orderId}/shipments`, { courierAccountId: courierId, wilayaId: ad.wilayaId, communeId: ad.communeId, communeText: ad.communeId ? null : ad.communeText, address: ad.address, isStopdesk: ad.isStopdesk });
  const sent = await until(
    () => get<Parcel>(request, a, `/shipments/${p.id}`),
    (x) => x.status !== 'pending',
    { timeoutMs: 90_000, everyMs: 1000 },
  );
  expect(sent.status, `parcel of ${orderId} after the send`).toBe('sent');
  return sent;
}
export const deliverByHand = (request: APIRequestContext, a: Account, id: string, deliveredAt?: string) => must<OrderView>(request, a, 'POST', `/orders/${id}/deliver`, deliveredAt ? { deliveredAt } : {});

async function writeEntry(request: APIRequestContext, a: Account, shop: Pick<Shop, 'products' | 'courierId' | 'day'>, e: Entry, phones: Map<string, string>, midnightOk: boolean): Promise<Made> {
  if (!phones.has(e.client)) phones.set(e.client, uniquePhone());
  const day = e.daysAgo ? algiersDay(e.daysAgo) : shop.day;
  const orderedAt = e.daysAgo ? algiersAt(day, '12:00') : e.justAfterMidnight && midnightOk ? algiersAt(day, '00:10') : undefined;
  const deliveredAt = e.daysAgo ? algiersAt(day, '15:00') : e.justAfterMidnight && midnightOk ? algiersAt(day, '00:20') : undefined;
  const o = await placeOrder(request, a, {
    lines: e.lines.map(([p, q]) => ({ productId: shop.products[p].id, quantity: q })),
    to: e.to,
    client: { name: e.client, phone: phones.get(e.client)! },
    status: e.end === 'confirmed' && e.deposit ? 'confirmed' : 'new',
    discount: e.discount,
    amountPaid: e.deposit,
    orderedAt,
  });
  const made: Made = { key: e.key, id: o.id, number: o.number, clientId: o.client.id };
  const id = o.id;
  switch (e.end) {
    case 'new':
      break;
    case 'confirmed':
      if (!e.deposit) await move(request, a, id, 'confirmed');
      break;
    case 'preparing':
      await move(request, a, id, 'confirmed');
      await move(request, a, id, 'preparing');
      break;
    case 'shipped':
      await move(request, a, id, 'confirmed');
      made.parcelId = (await sendToCourier(request, a, id, shop.courierId)).id;
      break;
    case 'delivered-hand':
      await move(request, a, id, 'confirmed');
      await deliverByHand(request, a, id, deliveredAt);
      break;
    case 'delivered-courier':
      await move(request, a, id, 'confirmed');
      made.parcelId = (await sendToCourier(request, a, id, shop.courierId)).id;
      await must(request, a, 'POST', `/shipments/${made.parcelId}/mark-delivered`, {});
      break;
    case 'cancelled-new':
      await must(request, a, 'POST', `/orders/${id}/cancel`, { reason: 'changed_mind' });
      break;
    case 'cancelled-confirmed':
      await move(request, a, id, 'confirmed');
      await must(request, a, 'POST', `/orders/${id}/cancel`, { reason: 'changed_mind' });
      break;
    case 'returned-courier':
      await move(request, a, id, 'confirmed');
      made.parcelId = (await sendToCourier(request, a, id, shop.courierId)).id;
      await must(request, a, 'POST', `/shipments/${made.parcelId}/mark-returned`, { restoreStock: true });
      break;
    case 'delivered-returned':
      await move(request, a, id, 'confirmed');
      await deliverByHand(request, a, id);
      await must(request, a, 'POST', `/orders/${id}/return`, { reason: 'refused', restoreStock: true });
      break;
  }
  return made;
}

/** The numbers shop: advanced stock mode (so the cash register exists), the fee grid, a fake courier, 5 products, the 16 orders of the BOOK. */
export async function numbersShop(request: APIRequestContext): Promise<Shop> {
  const known = readCache()?.shop;
  if (known) return known;
  const owner = await gdsOwner(request, 'wfnum');
  await feeGrid(request, owner);
  const courier = await seedCourier(request, owner, { provider: 'zrexpress', isDefault: true });
  const cost = await courierHomeCost(request, owner, courier.id);
  const products = {} as Shop['products'];
  for (const key of Object.keys(CATALOGUE) as ProductKey[]) {
    const c = CATALOGUE[key];
    products[key] = await must<{ id: string; name: string; sku: string }>(request, owner, 'POST', '/products', { name: c.name, sku: `NUM-${key.toUpperCase()}-${randomUUID().slice(0, 4).toUpperCase()}`, price: c.price, costPrice: c.cost, stock: c.stock, minStock: c.min });
  }
  const day = algiersDay();
  // 00:10 / 00:20 of today must already be in the past (and not a second ago) to be accepted as dates of the order
  const midnight = Date.now() > Date.parse(algiersAt(day, '00:40'));
  const phones = new Map<string, string>();
  const orders: Made[] = [];
  for (const e of BOOK) orders.push(await writeEntry(request, owner, { products, courierId: courier.id, day }, e, phones, midnight));
  const shop: Shop = { owner, day, products, orders, loyalId: orders.find((m) => m.key === 'O05')!.clientId, courierId: courier.id, courierHomeCost: cost, midnight };
  writeCache({ shop });
  return shop;
}

/** The playground shop: same settings, no fixed data. Cases add what they need and compare before / after. */
export async function playground(request: APIRequestContext): Promise<Playground> {
  const known = readCache()?.play;
  if (known) return known;
  const owner = await gdsOwner(request, 'wfnumb');
  await feeGrid(request, owner);
  const courier = await seedCourier(request, owner, { provider: 'zrexpress', isDefault: true });
  const play: Playground = { owner, day: algiersDay(), courierId: courier.id, courierHomeCost: await courierHomeCost(request, owner, courier.id) };
  writeCache({ play });
  return play;
}
/** Keeps a fact found by a case (the connected fake page…) for the next cases and the retries of the run. */
export function rememberPlay(play: Playground) {
  writeCache({ play });
}

const tag = () => randomUUID().slice(0, 5).toUpperCase();
/** A product of the playground with a unique name. */
export const mkProduct = (request: APIRequestContext, a: Account, o: { name: string; price: number; cost?: number; stock?: number; min?: number }) =>
  must<{ id: string; name: string; sku: string }>(request, a, 'POST', '/products', { name: `${o.name} ${tag()}`, sku: `NUMB-${tag()}${tag()}`, price: o.price, ...(o.cost !== undefined ? { costPrice: o.cost } : {}), stock: o.stock ?? 20, minStock: o.min ?? 0 });

/* ------------------------------------------------------------------ reading the app ---- */
export type HomeKpis = {
  products: { total: number; lowStock: number; outOfStock: number } | null;
  revenue30d: { value: number } | null;
  revenueSources30d: { deliveredOrders: number; sales: number } | null;
  pipeline: number | null;
  cashCollected30d: number | null;
  orders30d: { value: number } | null;
  ordersToConfirm: number | null;
  stockValue: { retail: number; cost: number | null; unknownCostUnits: number } | null;
};
export const home = async (request: APIRequestContext, a: Account) => (await get<{ kpis: HomeKpis }>(request, a, '/dashboard/home')).kpis;

export type Kpi = { key: string; value: number | null; previous?: number | null };
export type ReportView = { kpis: Kpi[]; rows: Json[]; totals: Json | null; totalRows: number; definition: { columns: { key: string; type: string }[] } };
/** `GET /reports/:key` (JSON, 100 rows). `query` = `period=today`, `period=custom&from=…&to=…`, filters… */
export const report = (request: APIRequestContext, a: Account, key: string, query = 'period=30d') => get<ReportView>(request, a, `/reports/${key}?${query}${query ? '&' : ''}pageSize=100`);
export const kpiOf = (v: { kpis: Kpi[] }, key: string) => v.kpis.find((k) => k.key === key)?.value ?? null;
export type Tab = { kpis: Kpi[] } & Json;
export const analytics = (request: APIRequestContext, a: Account, tab: string, query = 'period=30d') => get<Tab>(request, a, `/analytics/${tab}?${query}`);

/** The period reports and the Statistics read daily rollups the worker refreshes after each change: wait until a figure is there. */
export async function settled(read: () => Promise<number | null>, want: number, timeoutMs = 60_000): Promise<number | null> {
  return until(read, (v) => v === want, { timeoutMs, everyMs: 1500 });
}

/* ------------------------------------------------------------------ files ---- */
// the XLSX reader of the product itself (read-only use of the built API): the same bytes a merchant gets
// eslint-disable-next-line @typescript-eslint/no-require-imports
const xlsx = require(resolve(__dirname, '../../../api/dist/modules/jobs/xlsx.js')) as { readXlsx: (b: Buffer) => string[][] };
export function parseCsv(text: string): string[][] {
  const t = text.replace(/^\uFEFF/, '');
  const sep = (t.split(/\r?\n/)[0] ?? '').split(';').length > (t.split(/\r?\n/)[0] ?? '').split(',').length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (quoted) {
      if (ch === '"' && t[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) (row.push(cell), (cell = ''));
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) (row.push(cell), rows.push(row));
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}
export const readXlsx = (body: Buffer) => xlsx.readXlsx(body).filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
export async function download(request: APIRequestContext, url: string): Promise<Buffer> {
  const res = await request.get(url.startsWith('http') ? url : `${API.replace('/api/v1', '')}${url}`);
  expect(res.status(), `download ${url}`).toBe(200);
  return res.body();
}
/** Waits for a background job (an XLSX export) and returns it. */
export async function jobDone(request: APIRequestContext, a: Account, jobId: string) {
  return until(
    () => get<{ status: string; resultUrl: string | null }>(request, a, `/jobs/${jobId}`),
    (j) => ['done', 'partial', 'failed', 'cancelled'].includes(j.status),
    { timeoutMs: 90_000, everyMs: 1000 },
  );
}
/** A number as written in a file or on a screen (« 35 650 DA », « 35,650 », « 35650.00 ») → 35650; null when the cell holds no number. */
export function num(cell: unknown): number | null {
  const s = String(cell ?? '').replace(/[\u00A0\u202F\u2066-\u2069\s]/g, '').replace(/[−–]/g, '-').replace(/^\+/, '').replace(/DA$|دج$|%$/i, '');
  if (!/^-?\d[\d.,]*$/.test(s)) return null;
  const plain = /[.,]\d{1,2}$/.test(s) ? s.replace(/[.,](\d{1,2})$/, '.$1').replace(/[,](?=\d{3})/g, '') : s.replace(/[.,]/g, '');
  const n = Number(plain);
  return Number.isFinite(n) ? n : null;
}

/* ------------------------------------------------------------------ pages ---- */
/** Opens a screen and waits for one of its elements (first hits of a route are slow on the shared machine). */
export async function open(page: Page, url: string, ready: string) {
  await expect(async () => {
    await page.goto(url);
    await expect(page.locator(ready).first()).toBeVisible({ timeout: 30_000 });
  }).toPass({ timeout: 120_000 });
}
/** Visible text of an element, on one line, without the invisible direction marks. */
export const flat = (s: string, max = 500) => s.replace(/[\u2066-\u2069\u200E\u200F]/g, '').replace(/[\u00A0\u202F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export const textOf = async (page: Page, selector: string, max = 500) => flat(await page.locator(selector).first().innerText({ timeout: 10_000 }).catch(() => ''), max);
/** « 35 650 » as the screens write it (space, narrow space or no separator between thousands). */
export const shown = (n: number) => new RegExp(`(?<![\\d\\s\u00A0\u202F])${String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '[\\s\u00A0\u202F]?')}(?![\\d])`);
/** True when the text shows the amount (thousands separated or not). */
export const shows = (text: string, n: number) => new RegExp(String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '[\\s\u00A0\u202F]?') + '(?!\\d)').test(text);

/* ------------------------------------------------------------------ figures on a screen ---- */
/** Every number written in a text (« 40 750 DA · 7 commandes · 22,2 % » → [40750, 7, 22.2]); thousands by a space, decimals by a comma. */
export function amounts(text: string): number[] {
  const t = flat(text, 100_000).replace(/[−–]/g, '-');
  return [...t.matchAll(/\d{1,3}(?: \d{3})+(?:,\d+)?|\d+(?:,\d+)?/g)].map((m) => Number(m[0].replace(/ /g, '').replace(',', '.')));
}
/** True when the text writes that number. */
export const has = (text: string, n: number) => amounts(text).includes(Math.abs(n));
/** Text of one figure tile (`data-kpi` / `data-metric`) of a block of the page. */
export const tile = (page: Page, block: string, key: string) => textOf(page, `${block} [data-kpi="${key}"], ${block} [data-metric="${key}"]`);
/** The rows of the report table on screen, cell by cell; the totals row apart. */
export async function reportTable(page: Page): Promise<{ head: string[]; rows: string[][]; totals: string[] }> {
  const table = page.getByTestId('report-table');
  const cellsOf = (sel: string) => table.locator(sel).evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('th,td')].map((c) => (c as HTMLElement).innerText)));
  const clean = (rows: string[][]) => rows.map((r) => r.map((c) => flat(c)));
  const head = clean(await cellsOf('thead tr'))[0] ?? [];
  const totals = clean(await cellsOf('tr[data-testid="report-totals"]'))[0] ?? [];
  const rows = clean(await cellsOf('tbody tr:not([data-testid="report-totals"])'));
  return { head, rows, totals };
}
/** The numbers of a row of cells (texts without a number are dropped): what a person can compare between a file and a screen. */
export const numbersOf = (cells: unknown[]) => cells.map(num).filter((n): n is number => n !== null);
export const fmt = (n: number | null | undefined) => (n === null || n === undefined ? '—' : String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' '));
