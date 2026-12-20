// Helpers of the « stock » workflow cases (stock.spec.ts). Everything goes through the real API with the helpers of
// `apps/web/e2e/support` (fake drivers only); the page helpers read what a person sees on the stock screens.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import type { Account } from '../../e2e/support/m1';
import { setStockMode } from '../../e2e/support/m2';
import { apiCall, communeOf, shopOwner, uniquePhone } from '../../e2e/support/m5-orders';

type Json = Record<string, unknown>;
export type ApiError = { code: string; message?: string; params?: Json; fields?: Json; details?: Json | null };
export type Res<T = Json> = { status: number; data: T; error?: ApiError };

/* ---------- the shop of the file ---------- */
// One account per RUN, not per worker: a case that stays KO makes Playwright start a new worker (and `beforeAll` again).
// The account of the run is kept in a temp file keyed by the runner's process id, so a run signs up once.
const CACHE = join(tmpdir(), 'djaber-wfstk-account.json');
export async function stockShop(request: APIRequestContext): Promise<Account> {
  if (existsSync(CACHE)) {
    try {
      const saved = JSON.parse(readFileSync(CACHE, 'utf8')) as { runner: number; account: Account };
      if (saved.runner === process.ppid) return saved.account; // the token is renewed by the first API call (`freshToken`)
    } catch {
      /* unreadable cache: a new account */
    }
  }
  const account = await shopOwner(request, 'wfstk');
  await setStockMode(request, account, 'advanced'); // the movements journal, purchases, counts and reports are advanced-mode screens
  writeFileSync(CACHE, JSON.stringify({ runner: process.ppid, account }));
  return account;
}

export const api = <T = Json>(request: APIRequestContext, a: Account, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, data?: Json, idem = false) =>
  apiCall<T>(request, a, method as 'GET', path, data, idem ? { 'Idempotency-Key': randomUUID() } : {}) as Promise<Res<T>>;

const ok = <T>(r: Res<T>, what: string): T => {
  expect(r.status, `${what}: ${JSON.stringify(r.error)}`).toBeLessThan(300);
  return r.data;
};
/** `422 CODE « message »` or `201` — one short text for `rec.seen`. */
export const said = (r: Res<unknown>) => (r.error ? `${r.status} ${r.error.code} « ${r.error.message ?? ''} »${r.error.details ? ` ${JSON.stringify(r.error.details)}` : ''}` : String(r.status));

/* ---------- products ---------- */
export type Variant = { id: string; name: string; stock: number; minStock: number; stockState: string };
export type Prod = { id: string; name: string; sku: string; variants: Variant[] };
const tag = () => randomUUID().slice(0, 5).toUpperCase();

/** A product with a unique name (« Parfum Oud 3F2A1 »). `service` = not tracked; `variants` = stock per variant. */
export async function mkProduct(
  request: APIRequestContext,
  a: Account,
  o: { name: string; stock?: number; minStock?: number; price?: number; cost?: number; sellOutOfStock?: boolean; service?: boolean; variants?: { name: string; stock: number; minStock?: number }[] },
): Promise<Prod> {
  const price = o.price ?? 3000;
  const body: Json = { name: `${o.name} ${tag()}`, price, ...(o.cost !== undefined ? { costPrice: o.cost } : {}), ...(o.sellOutOfStock ? { sellOutOfStock: true } : {}) };
  if (o.service) body.trackStock = false;
  else if (o.variants) body.variants = o.variants.map((v) => ({ name: v.name, price, stock: v.stock, ...(v.minStock !== undefined ? { minStock: v.minStock } : {}) }));
  else {
    body.stock = o.stock ?? 10;
    if (o.minStock !== undefined) body.minStock = o.minStock;
  }
  return ok(await api<Prod>(request, a, 'POST', '/products', body), 'POST /products');
}

export type Snap = {
  /** stock on hand (null = not tracked) */
  stock: number | null;
  /** units held by the orders still « Nouvelle » */
  reserved: number;
  /** on hand − reserved */
  free: number | null;
  /** ok | low | out | untracked */
  state: string;
  minStock: number;
  costPrice: number | null;
  availableForAi: number;
  lastInventoryAt: string | null;
  variants: Variant[];
};
export async function snap(request: APIRequestContext, a: Account, productId: string): Promise<Snap> {
  const p = ok(await api<Json>(request, a, 'GET', `/products/${productId}`), 'GET /products/:id');
  const d = p.stockDetail as { reserved: number; availableForAi: number; lastInventoryAt: string | null };
  const stock = p.stock as number | null;
  return { stock, reserved: d.reserved, free: stock === null ? null : stock - d.reserved, state: p.stockState as string, minStock: p.minStock as number, costPrice: p.costPrice as number | null, availableForAi: d.availableForAi, lastInventoryAt: d.lastInventoryAt, variants: (p.variants as Variant[]) ?? [] };
}
export const snapText = (s: Snap) =>
  `stock ${s.stock}, reserved ${s.reserved}, available ${s.free}, state ${s.state}${s.variants.length ? ` [${s.variants.map((v) => `${v.name}: ${v.stock} (${v.stockState}, min ${v.minStock})`).join(' | ')}]` : ''}`;

/* ---------- movements ---------- */
export type Mv = { id: string; type: string; quantity: number; before: number; after: number; reason: string; note: string | null; ref: string | null; variant: string | null; reversible: boolean; reversalOf: boolean; reversed: boolean };
/** The journal of a product, newest first. */
export async function movements(request: APIRequestContext, a: Account, productId: string): Promise<Mv[]> {
  const rows = ok(await api<Json[]>(request, a, 'GET', `/stock/movements?productId=${productId}&pageSize=100`), 'GET /stock/movements');
  return rows.map((m) => {
    const ref = m.reference as { type: string; label: string } | null;
    const actions = m.actions as { key: string; enabled: boolean }[];
    return {
      id: m.id as string,
      type: m.type as string,
      quantity: m.quantity as number,
      before: m.before as number,
      after: m.after as number,
      reason: m.reason as string,
      note: (m.note as string | null) ?? null,
      ref: ref ? `${ref.type}${ref.label ? ` ${ref.label}` : ''}` : null,
      variant: (m.variant as { name: string } | null)?.name ?? null,
      reversible: !!actions.find((x) => x.key === 'reverse')?.enabled,
      reversalOf: !!m.reversalOf,
      reversed: !!m.reversed,
    };
  });
}
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
export const mvText = (m: Mv) => `${m.type} ${signed(m.quantity)} (${m.before}→${m.after}) ${m.reason}${m.ref ? ` ref ${m.ref}` : ''}${m.variant ? ` [${m.variant}]` : ''}${m.note ? ` « ${m.note} »` : ''}`;
export const journal = (list: Mv[]) => (list.length ? list.map(mvText).join(' ; ') : 'no movement');

/** `POST /stock/adjustments` — the raw answer (a refusal is a result, not an error of the test). */
export const adjust = (request: APIRequestContext, a: Account, o: { productId: string; variantId?: string; type: 'in' | 'out' | 'set'; quantity: number; reason: string; note?: string; force?: boolean }) =>
  api<Json>(request, a, 'POST', '/stock/adjustments', { ...o }, true);

/* ---------- alerts ---------- */
export type LowLine = { productId: string; variantId: string | null; stock: number; minStock: number; state: string };
export const lowLines = async (request: APIRequestContext, a: Account) => ok(await api<LowLine[]>(request, a, 'GET', '/products/low-stock'), 'GET /products/low-stock');
export type Overview = { lowStockCount: number; outOfStockCount: number; totalItems: number; valueAtCost: number | null; valueAtRetail: number; services: number; trackedProducts: number };
export const overview = async (request: APIRequestContext, a: Account) => ok(await api<Overview>(request, a, 'GET', '/stock/overview'), 'GET /stock/overview');
export type Notif = { type: string; title: string; body: string; data: { productId?: string; variantId?: string } };
/** The stock notifications of a product (the worker writes them after the answer: poll with `until`). */
export async function stockNotifs(request: APIRequestContext, a: Account, productId: string): Promise<Notif[]> {
  const rows = ok(await api<Notif[]>(request, a, 'GET', '/notifications?types=stock_low,stock_out&limit=50'), 'GET /notifications');
  return rows.filter((n) => n.data?.productId === productId && (n.type === 'stock_low' || n.type === 'stock_out'));
}

/* ---------- orders ---------- */
export type Line = { productId: string; variantId?: string; quantity: number };
export type OrderLite = { id: string; number: string; status: string; version: number };
/** `POST /orders` (manual, home delivery in Algiers, cash) — the raw answer: a refusal for lack of stock is a result. */
export async function order(request: APIRequestContext, a: Account, items: Line[], status: 'new' | 'confirmed' = 'new'): Promise<Res<OrderLite>> {
  const delivery = { wilayaId: 16, communeId: await communeOf(request, 16), isStopdesk: false, address: 'Cité 500 logements, bât. 12, n° 4' };
  return api<OrderLite>(request, a, 'POST', '/orders', { client: { name: 'Amina Belkacem', phone: uniquePhone() }, items, delivery, paymentMethod: 'cash', status }, true);
}
export const orderOk = async (request: APIRequestContext, a: Account, items: Line[], status: 'new' | 'confirmed' = 'new') => ok(await order(request, a, items, status), 'POST /orders');
export const getOrder = async (request: APIRequestContext, a: Account, id: string) => ok(await api<OrderLite & Json>(request, a, 'GET', `/orders/${id}`), 'GET /orders/:id');
/** `POST /orders/:id/status { to }` — raw answer. */
export async function moveOrder(request: APIRequestContext, a: Account, id: string, to: string): Promise<Res<OrderLite>> {
  const o = await getOrder(request, a, id);
  return api<OrderLite>(request, a, 'POST', `/orders/${id}/status`, { to, version: o.version }, true);
}
export const confirmOk = async (request: APIRequestContext, a: Account, id: string) => ok(await moveOrder(request, a, id, 'confirmed'), 'order → confirmed');
export const cancelOk = async (request: APIRequestContext, a: Account, id: string) => ok(await api<OrderLite>(request, a, 'POST', `/orders/${id}/cancel`, { reason: 'changed_mind' }, true), 'order → cancelled');
/** Self-delivery (« Marquer expédiée »), then « Marquer retournée » with or without « remettre en stock ». */
export async function shipAndReturn(request: APIRequestContext, a: Account, id: string, restoreStock: boolean) {
  ok(await api(request, a, 'POST', `/orders/${id}/ship-manual`, {}, true), 'order → shipped (manual)');
  return ok(await api<OrderLite>(request, a, 'POST', `/orders/${id}/return`, { reason: 'refused', restoreStock }, true), 'order → returned');
}

/* ---------- what the screens show ---------- */
const tidy = (s: string) =>
  s
    .replace(/[‎‏‪-‮⁦-⁩]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
export const textOf = async (l: Locator) => tidy(await l.innerText());

/** Opens the product page and returns its « Stock » block rows as shown (TOTAL, RÉSERVÉ, DISPONIBLE POUR L'IA). */
export async function productPage(page: Page, productId: string): Promise<{ block: string; total: string; reserved: string; available: string }> {
  await expect(async () => {
    await page.goto(`/fr/products/${productId}`);
    await expect(page.getByTestId('block-stock')).toBeVisible({ timeout: 30_000 });
  }).toPass({ timeout: 120_000 });
  const row = async (id: string) => ((await page.getByTestId(id).count()) ? textOf(page.getByTestId(id)) : '');
  return { block: await textOf(page.getByTestId('block-stock')), total: await row('stock-total'), reserved: await row('stock-reserved'), available: await row('stock-available') };
}

/** Opens « Mouvements de stock » filtered on the product and returns its rows as shown, newest first. */
export async function movementsPage(page: Page, productId: string, expectedRows: number): Promise<string[]> {
  const rows = page.getByRole('table', { name: 'Mouvements de stock' }).locator('tbody tr');
  await expect(async () => {
    await page.goto(`/fr/movements?productId=${productId}`);
    await expect(page.getByRole('heading', { name: 'Mouvements de stock' })).toBeVisible({ timeout: 30_000 });
    await expect(rows).toHaveCount(expectedRows, { timeout: 20_000 });
  }).toPass({ timeout: 120_000 });
  return Promise.all((await rows.all()).map((r) => textOf(r)));
}

/** Opens « Tableau de bord stock » and returns the « STOCK FAIBLE » tile and the low-stock line of the product (or ''). */
export async function stockDashboard(page: Page, productId: string, variantId?: string): Promise<{ tileLow: string; tiles: string; line: string }> {
  await expect(async () => {
    await page.goto('/fr/stock');
    await expect(page.getByTestId('stock-tiles')).toBeVisible({ timeout: 30_000 });
  }).toPass({ timeout: 120_000 });
  // the low-stock list is loaded apart from the tiles: wait until it is there (or said empty)
  await expect(page.getByTestId('low-stock').or(page.getByText('Aucun produit sous son seuil'))).toBeVisible({ timeout: 30_000 });
  const line = page.getByTestId('low-stock').locator(variantId ? `li[data-variant="${variantId}"]` : `li[data-product="${productId}"]:not([data-variant])`);
  return { tileLow: await textOf(page.getByTestId('tile-low')), tiles: await textOf(page.getByTestId('stock-tiles')), line: (await line.count()) ? await textOf(line.first()) : '' };
}

/** Opens « Ajuster le stock » from the product page. */
export async function openAdjustFromProduct(page: Page, productId: string): Promise<Locator> {
  await productPage(page, productId);
  await page.getByTestId('adjust-stock').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('#adj-qty')).toBeVisible();
  return dialog;
}

/** Fills the adjust dialog (type by its French label, reason by its value) without saving. */
export async function fillAdjust(dialog: Locator, o: { type: 'Entrée' | 'Sortie' | 'Définir'; quantity: number; reason: string; variantId?: string; note?: string }) {
  if (o.variantId) await dialog.locator('#adj-variant').selectOption(o.variantId);
  await dialog.getByRole('radio', { name: new RegExp(o.type) }).click();
  await dialog.locator('#adj-qty').fill(String(o.quantity));
  await dialog.locator('#adj-reason').selectOption(o.reason);
  if (o.note) await dialog.locator('#adj-note').fill(o.note);
}
export const saveAdjust = (dialog: Locator) => dialog.getByRole('button', { name: /Enregistrer l.ajustement/ }).click();
