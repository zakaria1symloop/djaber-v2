// Helpers of the « roles » workflow file (QA campaign 20/12/2026): one shop with an owner, an admin and an operator
// (the operator is the HUMAN team member the client calls « agent » — never the AI agent), a second shop for the
// isolation cases, a raw API call that returns the status and the error code whatever the answer, and the menu readers.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { API, authHeaders, type Account } from '../../e2e/support/m1';
import { setStockMode } from '../../e2e/support/m2';
import { verifyEmail } from '../../e2e/support/m3-channels';
import { connectFakePages, type E2eChannel } from '../../e2e/support/m3-inbox';
import { seedFeeGrid } from '../../e2e/support/m5-order-form';
import { communeOf, shopOwner, uniquePhone } from '../../e2e/support/m5-orders';
import { seedCourier, type Courier } from '../../e2e/support/m6';
import { inviteMember } from '../../e2e/support/m9';

export type Role = 'owner' | 'admin' | 'operator';
export const ROLES: Role[] = ['owner', 'admin', 'operator'];
/** The words of the screens and of the report. */
export const ROLE_FR: Record<Role, string> = { owner: 'Propriétaire', admin: 'Admin', operator: 'Opérateur' };
export const ALL: Role[] = ['owner', 'admin', 'operator'];
export const ADMIN_UP: Role[] = ['owner', 'admin'];
export const OWNER_ONLY: Role[] = ['owner'];

export type RoleShop = {
  owner: Account;
  admin: Account;
  operator: Account;
  /** the two fake Facebook pages and the Instagram account */
  pages: E2eChannel[];
  product: { id: string; name: string };
  courier: Courier;
  /** a second, unrelated shop (isolation cases) */
  other: Account;
};
export const who = (shop: RoleShop, role: Role): Account => shop[role];

export type Answer = { status: number; code: string | null; message: string | null; data: any };
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** Fixture sign-in. A 5xx of the shared server is tried again twice (seen once: 500 on /auth/login right after a worker restart). */
async function signInAgain(request: APIRequestContext, a: Account) {
  let status = 0;
  for (let i = 0; i < 3; i += 1) {
    const res = await request.post(`${API}/auth/login`, { data: { email: a.email, password: a.password } });
    status = res.status();
    if (res.ok()) a.accessToken = ((await res.json()) as { data: { accessToken: string } }).data.accessToken;
    if (status < 500) break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return status;
}

/**
 * One API call as an account. Never throws on a refusal: the status, the error code and the French message come back.
 * An expired access token (401, they live 15 minutes) signs the account in again once — except with `noRelogin`, used
 * by the « removed member » case where the point is what the OLD token still opens.
 */
export async function hit(request: APIRequestContext, a: Account, method: Method, path: string, data?: unknown, o: { idem?: boolean; noRelogin?: boolean; workspaceId?: string; multipart?: Record<string, any> } = {}): Promise<Answer> {
  const send = () =>
    request.fetch(`${API}${path}`, {
      method,
      headers: { ...authHeaders(a), 'Accept-Language': 'fr', ...(o.workspaceId ? { 'X-Workspace-Id': o.workspaceId } : {}), ...(o.idem ? { 'Idempotency-Key': randomUUID() } : {}) },
      ...(o.multipart ? { multipart: o.multipart } : data === undefined ? {} : { data }),
      timeout: 60_000,
    });
  let res = await send();
  if (res.status() === 401 && !o.noRelogin) {
    await signInAgain(request, a);
    res = await send();
  }
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null; // a file (label PDF, export)
  }
  return { status: res.status(), code: body?.error?.code ?? null, message: body?.error?.message ?? null, data: body?.data ?? null };
}

/** `200` / `403 FORBIDDEN` as one word for the « seen » line. */
export const word = (r: Answer) => `${r.status}${r.code ? ` ${r.code}` : ''}`;

export type Probe = { action: string; allow: Role[]; run: (a: Account, role: Role) => Promise<Answer> };
export type ProbeResult = { action: string; allow: Role[]; got: Record<Role, Answer> };

/** Runs every action as the three roles, in the order owner → admin → operator, and returns what each one got. */
export async function runMatrix(shop: RoleShop, probes: Probe[]): Promise<ProbeResult[]> {
  const out: ProbeResult[] = [];
  for (const p of probes) {
    const got = {} as Record<Role, Answer>;
    for (const role of ROLES) got[role] = await p.run(who(shop, role), role);
    out.push({ action: p.action, allow: p.allow, got });
  }
  return out;
}
/** One line per action: « delete an order: owner 204 · admin 204 · operator 403 FORBIDDEN (expected: owner, admin) ». */
export const matrixLines = (rows: ProbeResult[]) => rows.map((r) => `${r.action}: ${ROLES.map((role) => `${role} ${word(r.got[role])}`).join(' · ')} (allowed by the spec: ${r.allow.join(', ')})`);
/** The rule of the table: an allowed role succeeds (2xx), a role without the right gets `403 FORBIDDEN`. */
export function expectMatrix(rows: ProbeResult[]) {
  for (const r of rows) {
    for (const role of ROLES) {
      const a = r.got[role];
      if (r.allow.includes(role)) expect(a.status, `« ${r.action} » as ${role} must succeed — got ${word(a)} ${a.message ?? ''}`).toBeLessThan(300);
      else expect(`${a.status} ${a.code}`, `« ${r.action} » as ${role} must be refused`).toBe('403 FORBIDDEN');
    }
  }
}

/* ---------- the shop ---------- */
// One shop per RUN, not per worker: a case that stays KO makes Playwright start a new worker (and `beforeAll` again).
// The shop of the run is kept in a temp file keyed by the runner's process id, so a run signs up once (5 accounts).
// `WFROL_CACHE=<file>` is a writing aid only (the same shop over several runs); the official run never sets it.
const RUN_CACHE = join(tmpdir(), 'djaber-wfrol-shop.json');
const DEV_CACHE = process.env.WFROL_CACHE;

export async function buildShop(request: APIRequestContext): Promise<RoleShop> {
  const saved = savedShop();
  if (saved) {
    for (const a of [saved.owner, saved.admin, saved.operator, saved.other]) expect(await signInAgain(request, a), `sign in ${a.email}`).toBeLessThan(300);
    return saved;
  }
  const owner = await shopOwner(request, 'wfrol');
  await verifyEmail(request, owner); // connecting a page needs a verified e-mail
  const pages = await connectFakePages(request, owner);
  await setStockMode(request, owner, 'advanced'); // cash, purchases, the « Mouvements » screen
  await seedFeeGrid(request, owner);
  const courier = await seedCourier(request, owner, { provider: 'zrexpress', isDefault: true });
  const product = await mkProduct(request, owner, 'Parfum Rôles', 500);
  const admin = await inviteMember(request, owner, 'admin', 'Nadia');
  const operator = await inviteMember(request, owner, 'operator', 'Omar');
  const other = await shopOwner(request, 'wfrolb');
  const shop: RoleShop = { owner, admin, operator, pages, product, courier, other };
  writeFileSync(RUN_CACHE, JSON.stringify({ runner: process.ppid, shop }));
  if (DEV_CACHE) writeFileSync(DEV_CACHE, JSON.stringify(shop, null, 1));
  return shop;
}
function savedShop(): RoleShop | null {
  try {
    if (DEV_CACHE && existsSync(DEV_CACHE)) return JSON.parse(readFileSync(DEV_CACHE, 'utf8')) as RoleShop;
    if (existsSync(RUN_CACHE)) {
      const saved = JSON.parse(readFileSync(RUN_CACHE, 'utf8')) as { runner: number; shop: RoleShop };
      if (saved.runner === process.ppid) return saved.shop;
    }
  } catch {
    /* unreadable cache: a new shop */
  }
  return null;
}

/* ---------- fixtures (always created by the owner, so that a refusal can only come from the role under test) ---------- */
export type Order = { id: string; number: string; status: string; version: number; total: number; deliveryFee: number; discount: number; notes: string | null; clientName: string };
const ok = (r: Answer, what: string) => {
  expect(r.status, `${what}: ${word(r)} ${r.message ?? ''}`).toBeLessThan(300);
  return r.data;
};
export async function mkProduct(request: APIRequestContext, owner: Account, name: string, stock = 100, price = 3000): Promise<{ id: string; name: string; sku: string }> {
  return ok(await hit(request, owner, 'POST', '/products', { name, sku: `ROL-${randomUUID().slice(0, 8).toUpperCase()}`, price, stock }), 'POST /products');
}
export async function stockOf(request: APIRequestContext, a: Account, productId: string): Promise<{ stock: number; reserved: number }> {
  const p = ok(await hit(request, a, 'GET', `/products/${productId}`), 'GET /products/:id');
  return { stock: p.stock, reserved: p.stockDetail?.reserved ?? 0 };
}
/** Body of `POST /orders`: home delivery in Algiers (wilaya 16: fee 400 DA, free from 5 000 DA). */
export async function orderBody(request: APIRequestContext, productId: string, o: { quantity?: number; status?: 'new' | 'confirmed'; name?: string; extra?: Record<string, unknown> } = {}) {
  return {
    client: { name: o.name ?? 'Amina Belkacem', phone: uniquePhone() },
    items: [{ productId, quantity: o.quantity ?? 1 }],
    delivery: { wilayaId: 16, communeId: await communeOf(request, 16), isStopdesk: false, address: 'Cité 500 logements, bât. 12, n° 4' },
    paymentMethod: 'cash',
    status: o.status ?? 'new',
    ...(o.extra ?? {}),
  };
}
export async function mkOrder(request: APIRequestContext, by: Account, productId: string, o: { quantity?: number; status?: 'new' | 'confirmed'; name?: string } = {}): Promise<Order> {
  return ok(await hit(request, by, 'POST', '/orders', await orderBody(request, productId, o), { idem: true }), 'POST /orders');
}
export const orderOf = async (request: APIRequestContext, a: Account, id: string): Promise<Order> => ok(await hit(request, a, 'GET', `/orders/${id}`), 'GET /orders/:id');
/** `POST /orders/:id/status` with the current version — the answer comes back as it is (it may be a refusal). */
export async function move(request: APIRequestContext, reader: Account, actor: Account, id: string, to: string, extra: Record<string, unknown> = {}): Promise<Answer> {
  const o = await orderOf(request, reader, id);
  return hit(request, actor, 'POST', `/orders/${id}/status`, { to, version: o.version, ...extra }, { idem: true });
}
/** Sends an order to the default courier as `actor` (the body is the order's own address, as the screen does). */
export async function sendParcel(request: APIRequestContext, reader: Account, actor: Account, orderId: string): Promise<Answer> {
  const ad = (await hit(request, reader, 'GET', `/orders/${orderId}`)).data.address;
  return hit(request, actor, 'POST', `/orders/${orderId}/shipments`, { wilayaId: ad.wilayaId, communeId: ad.communeId, communeText: ad.communeId ? null : ad.communeText, address: ad.address, isStopdesk: ad.isStopdesk }, { idem: true });
}
/** Waits until the worker has called the (fake) courier: the parcel is no longer « pending ». */
export async function parcelReady(request: APIRequestContext, a: Account, parcelId: string): Promise<{ id: string; status: string; trackingNumber: string | null }> {
  let last: any = null;
  await expect.poll(async () => (last = (await hit(request, a, 'GET', `/shipments/${parcelId}`)).data)?.status ?? 'pending', { timeout: 90_000, intervals: [500, 1000, 2000] }).not.toBe('pending');
  return last;
}

/* ---------- screens ---------- */
/** Opens a screen and waits until its main area has text (first hits are slow on the shared server). */
export async function openScreen(page: Page, url: string, ready?: () => Promise<void>) {
  await expect(async () => {
    await page.goto(url, { timeout: 60_000 });
    if (ready) await ready();
    else await expect(page.locator('main').first()).not.toBeEmpty({ timeout: 30_000 });
  }).toPass({ timeout: 150_000 });
}
/** Labels of the links of the left menu. */
export async function sideMenu(page: Page): Promise<string[]> {
  const nav = page.getByRole('complementary').first().locator('nav a');
  await expect(nav.first()).toBeVisible({ timeout: 30_000 });
  return (await nav.allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').replace(/\s\d+$/, '').trim()).filter(Boolean);
}
/** The 403 page of the app: « 403 · Accès refusé · Cette page est réservée … Votre rôle : … ». */
export const page403 = (page: Page) => page.getByText('Accès refusé').first();
export const visibleText = async (page: Page, max = 500) => (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * The entries of the open menu: « Supprimer [greyed: Réservé au propriétaire et aux admins de l’espace.] ».
 * The app writes the reason of every greyed entry at the bottom of the menu (« Supprimer : Réservé … »).
 */
export async function menuEntries(page: Page): Promise<string[]> {
  const menu = page.getByRole('menu').last();
  await expect(menu.getByRole('menuitem').first()).toBeVisible({ timeout: 15_000 });
  const footer = (await menu.innerText()).split(/\r?\n/).map((l) => l.trim());
  const items = await menu.getByRole('menuitem').evaluateAll((els) =>
    els.map((e) => ({ label: ((e.querySelector('span') as HTMLElement | null)?.innerText ?? (e as HTMLElement).innerText).replace(/\s+/g, ' ').trim(), off: e.hasAttribute('data-disabled') || e.getAttribute('aria-disabled') === 'true' })),
  );
  return items.map((i) => {
    if (!i.off) return i.label;
    const why = footer.find((l) => l.startsWith(`${i.label} : `) || l.startsWith(`${i.label}: `));
    return `${i.label} [greyed: ${why ? why.slice(why.indexOf(':') + 1).trim() : 'no reason shown'}]`;
  });
}
/** A button as a person sees it: absent · greyed (with the reason shown on hover) · usable. */
export async function buttonState(b: Locator): Promise<string> {
  if ((await b.count()) === 0) return 'absent';
  const first = b.first();
  if (await first.isDisabled()) return `greyed (« ${(await first.getAttribute('title')) ?? 'no reason shown'} »)`;
  return 'usable';
}
/** The sub-menu of Paramètres (links inside the page). */
export async function settingsMenu(page: Page): Promise<string[]> {
  const links = page.locator('main a[href*="/settings/"]');
  await expect(links.first()).toBeVisible({ timeout: 30_000 });
  return [...new Set((await links.allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean))];
}
/** Opens a screen the role may not open and returns the sentence of the 403 page. */
export async function refusedScreen(page: Page, url: string): Promise<string> {
  await expect(async () => {
    await page.goto(url, { timeout: 60_000 });
    await expect(page403(page)).toBeVisible({ timeout: 20_000 });
  }).toPass({ timeout: 90_000 });
  return (await page.locator('main').first().innerText()).replace(/\s+/g, ' ').trim().replace(/^.*?(403 )/, '$1').slice(0, 260);
}
