// Helpers of `orders-life.spec.ts` (workflow test 20/12/2026, area « orders »). Everything goes through the REAL API of
// the local servers (fake couriers, fake Meta, fake AI) and the real order page. The helpers never assert a business
// rule: they return what the API answered (status, body, error) so the case can write it in `rec.seen` and judge it.
import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import type { Account } from '../../e2e/support/m1';
import { apiCall, communeOf, uniquePhone } from '../../e2e/support/m5-orders';

type Json = Record<string, unknown>;
export type ApiError = { code: string; message: string; params?: Json; fields?: Json; details?: Json };
export type Answer<T> = { status: number; data: T; error?: ApiError };

/** One API call; the token is refreshed by `apiCall`; writes get a fresh Idempotency-Key. Never throws on a refusal. */
export async function api<T = Json>(request: APIRequestContext, a: Account, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, data?: Json): Promise<Answer<T>> {
  const r = await apiCall<T>(request, a, method, path, data, method === 'GET' ? {} : { 'Idempotency-Key': randomUUID() });
  return r as Answer<T>;
}
/** A call that must succeed (set-up steps): fails the case with the API's own words otherwise. */
export async function must<T = Json>(request: APIRequestContext, a: Account, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, data?: Json): Promise<T> {
  const r = await api<T>(request, a, method, path, data);
  expect(r.status, `${method} ${path} → ${r.status} ${JSON.stringify(r.error ?? '')}`).toBeLessThan(300);
  return r.data;
}
/** « 422 ORDER_TERMINAL "Commande clôturée." » — the way a refusal is written in `rec.seen`. */
export const said = (r: Answer<unknown>) => (r.status < 300 ? `${r.status} accepted` : `${r.status} ${r.error?.code ?? '?'} « ${r.error?.message ?? ''} »`);

/* ---------- catalogue ---------- */
export type Variant = { id: string; name: string; stock: number };
export type Product = { id: string; name: string; sku: string; stock: number | null; variants: Variant[]; stockDetail: { total: number | null; reserved: number; availableForAi: number } };
const tag = () => randomUUID().slice(0, 6).toUpperCase();

/** `POST /products`. `service` = not stock-tracked; `variants` = stock per variant; `sellOutOfStock` = « vendre en rupture ». */
export async function mkProduct(request: APIRequestContext, a: Account, o: { name: string; price?: number; stock?: number; sellOutOfStock?: boolean; service?: boolean; variants?: { name: string; stock: number; price?: number }[] }): Promise<Product> {
  const t = tag();
  const price = o.price ?? 2000;
  const body: Json = { name: `${o.name} ${t}`, sku: `WF-${t}`, price };
  if (o.service) body.trackStock = false;
  else if (o.variants) body.variants = o.variants.map((v, i) => ({ name: v.name, price: v.price ?? price, stock: v.stock, sku: `WF-${t}-${i + 1}` }));
  else body.stock = o.stock ?? 10;
  if (o.sellOutOfStock) body.sellOutOfStock = true;
  return must<Product>(request, a, 'POST', '/products', body);
}
export const getProduct = (request: APIRequestContext, a: Account, id: string) => must<Product>(request, a, 'GET', `/products/${id}`);
/** Stock facts of a product (or of one of its variants): on hand, and held by the unconfirmed orders. */
export async function stockOf(request: APIRequestContext, a: Account, productId: string, variantId?: string): Promise<{ stock: number | null; reserved: number }> {
  const p = await getProduct(request, a, productId);
  if (!variantId) return { stock: p.stock, reserved: p.stockDetail.reserved };
  const v = p.variants.find((x) => x.id === variantId) as (Variant & { reserved?: number }) | undefined;
  return { stock: v?.stock ?? null, reserved: v?.reserved ?? p.stockDetail.reserved };
}
export type Movement = { id: string; type: string; quantity: number; before: number; after: number; reason: string | null; note: string | null; variant: { id: string; name: string } | null; reference: { type: string; id: string; label: string } | null };
/** Stock movements of a product, oldest first. */
export async function movementsOf(request: APIRequestContext, a: Account, productId: string): Promise<Movement[]> {
  const list = await must<Movement[]>(request, a, 'GET', `/stock/movements?productId=${productId}&pageSize=100`);
  return [...list].reverse();
}
/** « out −2 order_created, return +2 order_cancelled » (the creation movement « initial » left out). */
export const movesText = (list: Movement[]) =>
  list
    .filter((m) => m.reason !== 'initial')
    .map((m) => `${m.type} ${m.quantity > 0 ? '+' : ''}${m.quantity} ${m.reason ?? ''}`)
    .join(', ') || 'none';
export const orderMoves = (list: Movement[]) => list.filter((m) => m.reason !== 'initial');

/* ---------- orders ---------- */
export type Action = { key: string; enabled: boolean; reasonCode?: string; reasonParams?: Json };
export type Order = {
  id: string;
  number: string;
  status: string;
  confirmationStatus: string;
  paymentStatus: string;
  deliveryStatus: string;
  version: number;
  noDelivery: boolean;
  subtotal: number;
  discount: number;
  deliveryFee: number;
  total: number;
  amountPaid: number;
  remaining: number;
  returnFee: number | null;
  notes: string | null;
  clientName: string;
  clientPhone: string;
  client: { id: string; orderCount: number };
  source: { source: string };
  address: { wilayaId: number; wilayaName: string; communeId: number | null; address: string | null; isStopdesk: boolean } | null;
  items: { id: string; productName: string; variantName: string | null; variantId: string | null; product: { id: string }; quantity: number; unitPrice: number; total: number; stockWarning: string | null; stock: { physical: number; reserved: number; free: number } | null }[];
  payments: { amount: number; method: string; collectedAtDelivery?: boolean }[];
  history: { field: string; from: string | null; to: string; actor: { type: string; name: string } }[];
  shipments: { id: string; provider: string; status: string; trackingNumber: string | null }[];
  shipment: { provider: string; status: string } | null;
  actions: Action[];
  conversationId: string | null;
};
export type Line = { productId: string; variantId?: string; quantity: number };
export type DeliveryKind = 'home' | 'office' | 'none';
export const HOME_ADDRESS = 'Cité 500 logements, bât. 12, n° 4';

/** The delivery block of `POST /orders` for wilaya 16 (Alger): home (address) or office (stop-desk, no address). */
export async function deliveryBlock(request: APIRequestContext, kind: DeliveryKind, wilayaId = 16): Promise<Json | undefined> {
  if (kind === 'none') return undefined;
  const communeId = await communeOf(request, wilayaId);
  return kind === 'home' ? { wilayaId, communeId, isStopdesk: false, address: HOME_ADDRESS } : { wilayaId, communeId, isStopdesk: true };
}
/** `POST /orders` by hand (source « manual »). Returns the raw answer: a refused creation is a result. */
export async function tryOrder(request: APIRequestContext, a: Account, o: { items: Line[]; delivery?: DeliveryKind; stopdeskId?: string; status?: 'new' | 'confirmed'; name?: string; phone?: string; clientId?: string; amountPaid?: number; discount?: number; notes?: string }): Promise<Answer<Order>> {
  const delivery = await deliveryBlock(request, o.delivery ?? 'home');
  return api<Order>(request, a, 'POST', '/orders', {
    client: o.clientId ? { id: o.clientId } : { name: o.name ?? 'Amina Belkacem', phone: o.phone ?? uniquePhone() },
    items: o.items,
    ...(delivery ? { delivery: o.stopdeskId ? { ...delivery, stopdeskId: o.stopdeskId } : delivery } : {}),
    paymentMethod: 'cash',
    status: o.status ?? 'new',
    ...(o.amountPaid ? { amountPaid: o.amountPaid } : {}),
    ...(o.discount ? { discount: o.discount } : {}),
    ...(o.notes ? { notes: o.notes } : {}),
  });
}
export async function mkOrder(request: APIRequestContext, a: Account, o: Parameters<typeof tryOrder>[2]): Promise<Order> {
  const r = await tryOrder(request, a, o);
  expect(r.status, `POST /orders → ${said(r)}`).toBeLessThan(300);
  return r.data;
}
export const getOrder = (request: APIRequestContext, a: Account, id: string) => must<Order>(request, a, 'GET', `/orders/${id}`);
const version = async (request: APIRequestContext, a: Account, id: string) => (await getOrder(request, a, id)).version;

/** `POST /orders/:id/status` with the current version. Raw answer. */
export const move = async (request: APIRequestContext, a: Account, id: string, to: string, extra: Json = {}) => api<Order>(request, a, 'POST', `/orders/${id}/status`, { to, version: await version(request, a, id), ...extra });
/** Moves that must succeed, one after the other (fixture path). */
export async function walk(request: APIRequestContext, a: Account, id: string, path: string[]) {
  for (const to of path) {
    const r = await move(request, a, id, to);
    expect(r.status, `status → ${to}: ${said(r)}`).toBeLessThan(300);
  }
}
export const cancel = (request: APIRequestContext, a: Account, id: string, reason = 'changed_mind') => api<Order>(request, a, 'POST', `/orders/${id}/cancel`, { reason });
export const deliver = (request: APIRequestContext, a: Account, id: string, extra: Json = {}) => api<Order>(request, a, 'POST', `/orders/${id}/deliver`, extra);
export const giveBack = (request: APIRequestContext, a: Account, id: string, extra: Json = {}) => api<Order>(request, a, 'POST', `/orders/${id}/return`, { reason: 'refused', restoreStock: true, ...extra });
export const shipManual = (request: APIRequestContext, a: Account, id: string) => api<Order>(request, a, 'POST', `/orders/${id}/ship-manual`, {});
/** `PATCH /orders/:id` (items, contact, note…) with the current version. Raw answer. */
export const patch = async (request: APIRequestContext, a: Account, id: string, body: Json) => api<Order>(request, a, 'PATCH', `/orders/${id}`, { version: await version(request, a, id), ...body });
/** `POST /orders/:id/address`. Raw answer. */
export async function setAddress(request: APIRequestContext, a: Account, id: string, kind: 'home' | 'office', o: { wilayaId?: number; address?: string } = {}) {
  const wilayaId = o.wilayaId ?? 16;
  const communeId = await communeOf(request, wilayaId);
  return api<Order>(request, a, 'POST', `/orders/${id}/address`, kind === 'home' ? { wilayaId, communeId, isStopdesk: false, address: o.address ?? 'Rue Didouche Mourad, n° 27, Alger' } : { wilayaId, communeId, isStopdesk: true });
}
export const logCall = (request: APIRequestContext, a: Account, id: string, result: string, extra: Json = {}) => api<Json>(request, a, 'POST', `/orders/${id}/calls`, { result, ...extra });
export const addNote = (request: APIRequestContext, a: Account, id: string, body: string) => api<Json>(request, a, 'POST', `/orders/${id}/notes`, { body });

/** « status confirmed · confirmation confirmed · payment unpaid 0/2 400 · delivery not_sent » */
export const facts = (o: Order) => `status ${o.status} · confirmation ${o.confirmationStatus} · payment ${o.paymentStatus} ${o.amountPaid}/${o.total} · delivery ${o.deliveryStatus}`;
/** The history of the order, oldest first: « status new → confirmed (Zakaria B.) ». */
export const historyText = (o: Order) =>
  [...o.history]
    .reverse()
    .map((h) => `${h.field}${h.from ? ` ${h.from} →` : ''} ${h.to}`.trim())
    .join(' | ');
/** What an action descriptor says: « edit: enabled », « edit_address: greyed (COURIER_ADDRESS_LOCKED) », « cancel: not offered ». */
export const actionOf = (o: Order, key: string) => {
  const a = o.actions.find((x) => x.key === key);
  return a ? (a.enabled ? 'enabled' : `greyed (${a.reasonCode})`) : 'not offered';
};
export const actionsText = (o: Order, keys: string[]) => keys.map((k) => `${k}: ${actionOf(o, k)}`).join(' · ');

/* ---------- clients ---------- */
export type Client = { id: string; name: string; orderCount: number; deliveredCount: number; returnCount: number; cancelCount: number; totalSpent: number; metrics: { orders: number; delivered: number; spent: number; returns: number; cancels: number } };
export const getClient = (request: APIRequestContext, a: Account, id: string) => must<Client>(request, a, 'GET', `/clients/${id}`);
export const clientText = (c: Client) => `client: ${c.metrics.orders} order(s), ${c.metrics.delivered} delivered, ${c.metrics.returns} returned, ${c.metrics.cancels} cancelled, spent ${c.metrics.spent} DA`;

/* ---------- the order page ---------- */
const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
/** Opens `/fr/orders/:id` and waits for the blocks (first hits are slow on the shared machine). */
export async function openOrder(page: Page, id: string) {
  await expect(async () => {
    await page.goto(`/fr/orders/${id}`);
    await expect(page.getByTestId('client-block')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('items-block')).toBeVisible({ timeout: 15_000 });
  }).toPass({ timeout: 120_000 });
}
/** Text of one block of the order page (`client-block`, `items-block`, `payment-block`, `history-block`, `notes-block`). */
export const block = async (page: Page, testId: string) => flat(await page.getByTestId(testId).innerText({ timeout: 5000 }).catch(() => ''));
/** The header of the page: order number, status pill, source pill and the creation line. */
export const header = async (page: Page) => flat(await page.locator('main header, main h1').first().locator('xpath=ancestor-or-self::*[self::header or self::div][1]').innerText({ timeout: 5000 }).catch(() => ''));
/** The read-only banner of a delivered / cancelled / returned order (empty when there is none). */
export const banner = async (page: Page) => flat((await page.getByText(/lecture seule/).first().innerText({ timeout: 1500 }).catch(() => '')) ?? '');

export type MenuRead = { items: { key: string; label: string; disabled: boolean }[]; reasons: string[]; text: string };
/** Opens `Actions ⌄` of the order page, reads every item (enabled / greyed) and the reasons written under the menu, closes it. */
export async function readMenu(page: Page): Promise<MenuRead> {
  await page.getByRole('button', { name: 'Actions' }).first().click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const items = await menu.locator('[role="menuitem"]').evaluateAll((els) => els.map((e) => ({ key: e.getAttribute('data-action') ?? '', label: (e.querySelector('span')?.textContent ?? '').trim(), disabled: e.getAttribute('aria-disabled') === 'true' || e.hasAttribute('data-disabled') })));
  const reasons = await menu.locator('div.border-t > div').evaluateAll((els) => els.map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()));
  const text = flat(await menu.innerText());
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  return { items, reasons, text };
}
export const menuText = (m: MenuRead) => `${m.items.map((i) => `${i.label}${i.disabled ? ' [greyed]' : ''}`).join(' · ')}${m.reasons.length ? ` — reasons: ${m.reasons.join(' / ')}` : ''}`;
export const menuItem = (m: MenuRead, key: string) => m.items.find((i) => i.key === key);

export type EditLink = { shown: boolean; enabled: boolean; reason: string };
/**
 * One of the three edit links of the order page (`edit-items` « Modifier » of ARTICLES, `edit-contact` « Modifier le contact »,
 * `edit-address` « Modifier » of LIVRAISON): is it shown, can it be clicked, and — when greyed — the sentence a user reads
 * when the mouse is put on it (the tooltip). An empty reason = no sentence appeared.
 */
export async function editLink(page: Page, testId: 'edit-items' | 'edit-contact' | 'edit-address'): Promise<EditLink> {
  const link = page.getByTestId(testId);
  if ((await link.count()) === 0) return { shown: false, enabled: false, reason: '' };
  const enabled = await link.isEnabled();
  let reason = '';
  if (!enabled) {
    // no tooltip of a previous link may still be on screen: the sentence read must be the one of THIS link
    await page.mouse.move(3, 3);
    await expect(page.getByRole('tooltip')).toHaveCount(0, { timeout: 5000 }).catch(() => undefined);
    await link.scrollIntoViewIfNeeded();
    await link.hover({ force: true });
    const tip = page.getByRole('tooltip').first();
    reason = flat((await tip.innerText({ timeout: 3000 }).catch(() => '')) ?? '');
    await page.mouse.move(3, 3);
    await expect(page.getByRole('tooltip')).toHaveCount(0, { timeout: 5000 }).catch(() => undefined);
  }
  return { shown: true, enabled, reason };
}
export const linkText = (name: string, l: EditLink) => `${name}: ${!l.shown ? 'no link' : l.enabled ? 'link enabled' : `link greyed, tooltip « ${l.reason} »`}`;

/** « offered: Préparer, Marquer livrée… · greyed: Supprimer : Déjà envoyée (colis actif). » */
export const menuShort = (m: MenuRead) => `offered: ${m.items.filter((i) => !i.disabled).map((i) => i.label).join(', ') || '—'} · greyed: ${m.reasons.join(' / ') || '—'}`;

/** Opens « Changer le statut » from `Actions ⌄` and returns the statuses it offers (`data-value` of each choice), then closes it. */
export async function statusChoices(page: Page): Promise<{ value: string; label: string }[]> {
  await page.getByRole('button', { name: 'Actions' }).first().click();
  await page.getByRole('menuitem', { name: 'Changer le statut' }).click();
  const dlg = page.getByTestId('status-dialog');
  await expect(dlg).toBeVisible();
  const list = await dlg.locator('[role="radio"]').evaluateAll((els) => els.map((e) => ({ value: e.getAttribute('data-value') ?? '', label: (e.textContent ?? '').replace(/\s+/g, ' ').trim() })));
  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();
  return list;
}

/* ---------- a list of checked facts: every fact is written (seen vs expected) before the case is judged ---------- */
const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));
export class Checks {
  private rows: { what: string; got: string; want: string; ok: boolean }[] = [];
  /** `got` must equal `want`. */
  eq(what: string, got: unknown, want: unknown) {
    this.rows.push({ what, got: show(got), want: show(want), ok: show(got) === show(want) });
    return this;
  }
  /** `got` must be one of `wants`. */
  oneOf(what: string, got: unknown, wants: unknown[]) {
    this.rows.push({ what, got: show(got), want: wants.map(show).join(' or '), ok: wants.some((w) => show(w) === show(got)) });
    return this;
  }
  /** `text` must contain `needle` (a screen text, an API sentence). */
  has(what: string, text: string, needle: string | RegExp) {
    const ok = typeof needle === 'string' ? text.includes(needle) : needle.test(text);
    this.rows.push({ what, got: ok ? `contains ${String(needle)}` : `« ${text.slice(0, 220)} »`, want: `contains ${String(needle)}`, ok });
    return this;
  }
  /** a condition, with what was seen. */
  ok(what: string, cond: boolean, got: unknown, want = 'yes') {
    this.rows.push({ what, got: show(got), want, ok: cond });
    return this;
  }
  /** One line per fact: « ✔ stock after confirmation = 8 » / « ✘ reserved = 2 (expected 0) ». */
  text() {
    return this.rows.map((r) => (r.ok ? `✔ ${r.what} = ${r.got}` : `✘ ${r.what} = ${r.got} (expected ${r.want})`)).join(' · ');
  }
  failed() {
    return this.rows.filter((r) => !r.ok).map((r) => `${r.what}: seen ${r.got}, expected ${r.want}`);
  }
}
