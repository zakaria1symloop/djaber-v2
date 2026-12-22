// Helpers of the « moderation » workflow cases (moderation.spec.ts): one shop, two platform moderators (a super admin
// who decides first and a moderator who decides the appeals), platform rules made of invented words, and what each side
// reads after a decision (merchant: product page, list, order-form search, the agent's test chat, e-mail; platform: the
// queue, the review panel, the counters).
//
// A case that fails restarts the Playwright worker (and `beforeAll` again): the accounts of the RUN are kept in a file of
// the OS temp folder keyed by the runner's process id, so one run signs up three accounts once (sign-ups are limited to
// 20 an hour). `WFMOD_REUSE=1` keeps them between runs too (only while writing cases).
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { API, authHeaders, createAccount, totp, type Account } from '../../e2e/support/m1';
import { platformAdmin, sql, type Admin } from '../../e2e/support/m10-help';
import { loginAdmin, type ModAdmin } from '../../e2e/support/m10-mod';
import { createAgent, refreshToken } from '../../e2e/support/m4-real';

export { sql };
type Json = Record<string, unknown>;
const ROOT = resolve(__dirname, '../../../..');
const SESSION_FILE = join(tmpdir(), 'djaber-wfmod-session.json');
const MAIL_DIR = resolve(ROOT, '.local/mail');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const window30 = () => Math.floor(Date.now() / 30_000);

/* ---------- the session of the file: shop + two moderators + the agent of the test chat ---------- */
export type Mod = ModAdmin;
export type Session = { shop: Account; first: Mod; second: Mod; agentId: string; createdAt: number; runner: number };

/** Written after every case: the tokens and the last 2FA window used must survive a worker restart. */
const save = (s: Session) => writeFileSync(SESSION_FILE, JSON.stringify(s, null, 1));

/** `POST /auth/login` then the 2FA step with a code of a 30 s window this account has not used yet. */
async function adminLogin(request: APIRequestContext, a: Mod) {
  const login = await request.post(`${API}/auth/login`, { data: { email: a.email, password: a.password } });
  if (!login.ok()) throw new Error(`login ${a.email} → ${login.status()} ${await login.text()}`);
  const { mfaToken } = ((await login.json()) as { data: { mfaToken?: string } }).data;
  if (!mfaToken) throw new Error(`login ${a.email}: no 2FA step`);
  while (window30() <= a.usedWindow || 30_000 - (Date.now() % 30_000) < 4_000) await sleep(1_000);
  a.usedWindow = window30();
  let verify = await request.post(`${API}/auth/2fa/verify`, { data: { mfaToken, code: totp(a.secret) } });
  if (!verify.ok()) {
    // a code of this window was already used by a worker that stopped before saving: the next window
    while (window30() <= a.usedWindow || 30_000 - (Date.now() % 30_000) < 4_000) await sleep(1_000);
    a.usedWindow = window30();
    const again = await request.post(`${API}/auth/login`, { data: { email: a.email, password: a.password } });
    const token = ((await again.json()) as { data: { mfaToken?: string } }).data.mfaToken;
    verify = await request.post(`${API}/auth/2fa/verify`, { data: { mfaToken: token, code: totp(a.secret) } });
  }
  if (!verify.ok()) throw new Error(`2FA ${a.email} → ${verify.status()} ${await verify.text()}`);
  a.accessToken = ((await verify.json()) as { data: { accessToken: string } }).data.accessToken;
}

/**
 * The accounts of the file. First call of a run: one shop (owner, onboarded, e-mail irrelevant), a super admin, a
 * moderator, one draft agent (its test chat needs no page). Later calls (worker restarted after a failed case): the same
 * accounts, read from the session file.
 */
export async function openSession(request: APIRequestContext): Promise<Session> {
  if (existsSync(SESSION_FILE)) {
    try {
      const s = JSON.parse(readFileSync(SESSION_FILE, 'utf8')) as Session;
      const sameRun = s.runner === process.ppid;
      if (sameRun || (process.env.WFMOD_REUSE === '1' && Date.now() - s.createdAt < 5 * 3600_000)) {
        await refreshToken(request, s.shop);
        s.runner = process.ppid;
        save(s);
        return s;
      }
    } catch {
      /* unreadable or refused: a new session below */
    }
  }
  const shop = await createAccount(request, { prefix: 'wfmod-shop', finishOnboarding: true });
  const a = await platformAdmin(request, 'super_admin', 'wfmod');
  const first: Mod = { ...a, usedWindow: window30() };
  const b = await platformAdmin(request, 'moderator', 'wfmod2');
  const second: Mod = { ...b, usedWindow: window30() };
  const agent = await createAgent(request, shop, { name: `Vendeur test ${Date.now().toString(36)}` });
  const s: Session = { shop, first, second, agentId: agent.id, createdAt: Date.now(), runner: process.ppid };
  save(s);
  return s;
}
export const keepSession = save;

/* ---------- API calls that give back the status and the error, never throw on a refusal ---------- */
export type Answer<T = any> = { status: number; ok: boolean; data: T; meta?: Json; error?: { code: string; message: string; fields?: Record<string, string> } };
async function send<T>(request: APIRequestContext, headers: () => Record<string, string>, relogin: () => Promise<void>, method: string, path: string, data?: unknown, extra: Record<string, string> = {}): Promise<Answer<T>> {
  const once = () => request.fetch(`${API}${path}`, { method, headers: { ...headers(), ...extra }, ...(data === undefined ? {} : { data }) });
  let res = await once();
  if (res.status() === 401) {
    await relogin();
    res = await once();
  }
  const body = (await res.json().catch(() => null)) as { data?: T; meta?: Json; error?: Answer['error'] } | null;
  return { status: res.status(), ok: res.ok(), data: body?.data as T, meta: body?.meta, error: body?.error };
}
/** As the merchant (owner of the shop). */
export const asShop = <T = any>(request: APIRequestContext, a: Account, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, data?: unknown, extra: Record<string, string> = {}) =>
  send<T>(request, () => authHeaders(a), () => refreshToken(request, a), method, path, data, extra);
/** As a platform moderator. */
export const asMod = <T = any>(request: APIRequestContext, a: Mod, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, data?: unknown) =>
  send<T>(request, () => ({ Authorization: `Bearer ${a.accessToken}`, 'Accept-Language': 'fr' }), () => adminLogin(request, a), method, path, data);
/** The same, but a refusal stops the case with the server's answer. */
export async function must<T>(p: Promise<Answer<T>>, what: string): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(`${what} → ${r.status} ${JSON.stringify(r.error)}`);
  return r.data;
}

/* ---------- platform rules made of invented words ---------- */
/** An invented word nobody else uses: `zqxmod` + 6 random letters (letters only: the lists match whole words). */
export const madeUp = (tag = '') => `zqxmod${tag}${Array.from({ length: 6 }, () => 'abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 26)]).join('')}`;
export type RuleKind = 'blocked_word' | 'protected_brand' | 'prohibited_category' | 'sensitive_category' | 'price_reference';
export type Rule = { id: string; key: string; kind: RuleKind; value: string };
/** Adds an entry to « Mots & catégories interdits » (platform wide: the value must be an invented word). */
export async function addRule(request: APIRequestContext, admin: Mod, kind: RuleKind, value: string, extra: Json = {}): Promise<Rule> {
  if (!/zqxmod/.test(value)) throw new Error(`a platform rule of this suite must be an invented word (zqxmod…), got « ${value} »`);
  return must(asMod<Rule>(request, admin, 'POST', '/admin/moderation/rules', { key: `wfmod.${kind}.${randomUUID().slice(0, 8)}`, kind, value, isActive: true, ...extra }), `rule ${kind} ${value}`);
}
export const dropRule = async (request: APIRequestContext, admin: Mod, rule: Rule | undefined) => {
  if (rule) await asMod(request, admin, 'DELETE', `/admin/moderation/rules/${rule.id}`);
};
/** Removes what an interrupted run of this suite left in the platform lists (keys `wfmod.*` only). */
export async function dropLeftoverRules(request: APIRequestContext, admin: Mod) {
  const rules = (await asMod<Rule[]>(request, admin, 'GET', '/admin/moderation/rules')).data ?? [];
  for (const r of rules.filter((x) => x.key.startsWith('wfmod.'))) await dropRule(request, admin, r);
}

/* ---------- products and their moderation item ---------- */
export type Flag = { code: string; message: string; field?: string };
export type Item = {
  id: string; status: string; decision: string | null; merchantMessage: string | null; reasonTemplateKey: string | null; rejectedFields: string[]; aiScore: number | null; aiFlags: Flag[];
  reviewer: { firstName: string; lastName: string } | null; workspace: { id: string; name: string; trustLevel: string }; product: { id: string; name: string; marketReference: number | null; category: string | null } | null;
  source: string; submittedAt: string; decidedAt: string | null; appeal: { id: string; decision: string | null } | null; snapshot?: Json;
};
export type Product = { id: string; name: string; version: number; price: number; stock: number | null; aiState: string; moderation: { status: string; changesRequested?: boolean; reason?: string } | null; contentVersion?: number; variants: { id: string; name: string }[] } & Json;
/** « pending », « approved », « rejected », « appealed » (or « not_required »). */
export const stateOf = (p: Product) => p.moderation?.status ?? 'not_required';

let n = 0;
/** A product name nobody else has: « Lampe zqa-k3f9-1 … » (the tag is what the order form and the test chat search). */
export const tagOf = () => `wm${Date.now().toString(36).slice(-5)}${(n++).toString(36)}`;
export const createProduct = (request: APIRequestContext, shop: Account, data: Json) => must(asShop<Product>(request, shop, 'POST', '/products', { price: 2500, stock: 8, ...data }), `create product ${String(data.name)}`);
export const getProduct = (request: APIRequestContext, shop: Account, id: string) => must(asShop<Product>(request, shop, 'GET', `/products/${id}`), 'read product');
/** `PATCH /products/:id` with the current version. */
export async function editProduct(request: APIRequestContext, shop: Account, id: string, data: Json) {
  const { version } = await getProduct(request, shop, id);
  return asShop<Product>(request, shop, 'PATCH', `/products/${id}`, { ...data, version });
}
/** Every moderation item of the shop, newest first (the platform queue filtered on the workspace). */
export const itemsOf = async (request: APIRequestContext, admin: Mod, workspaceId: string) =>
  (await must(asMod<Item[]>(request, admin, 'GET', `/admin/moderation/items?workspaceId=${workspaceId}&pageSize=100&sort=-submittedAt`), 'queue of the shop')) ?? [];
/** The items of one product, newest first. */
export const itemsOfProduct = async (request: APIRequestContext, admin: Mod, shop: Account, productId: string) => (await itemsOf(request, admin, shop.workspaceId!)).filter((i) => i.product?.id === productId);
/** The current (newest) item of a product, waited for until `ok`. */
export async function itemOf(request: APIRequestContext, admin: Mod, shop: Account, productId: string, ok: (i: Item) => boolean = () => true, timeoutMs = 30_000): Promise<Item> {
  const end = Date.now() + timeoutMs;
  let last: Item | undefined;
  for (;;) {
    last = (await itemsOfProduct(request, admin, shop, productId))[0];
    if (last && ok(last)) return last;
    if (Date.now() > end) throw new Error(`moderation item of ${productId} not in the expected state: ${JSON.stringify(last)}`);
    await sleep(700);
  }
}
export const itemDetail = (request: APIRequestContext, admin: Mod, id: string) => must(asMod<Item & { snapshot: Json; approvedSnapshot: Json | null }>(request, admin, 'GET', `/admin/moderation/items/${id}`), 'item detail');
export const approve = (request: APIRequestContext, admin: Mod, itemId: string) => asMod<Item>(request, admin, 'POST', `/admin/moderation/items/${itemId}/approve`, {});
export const reject = (request: APIRequestContext, admin: Mod, itemId: string, decision: string | undefined, merchantMessage: string | undefined, rejectedFields: string[] = []) =>
  asMod<Item>(request, admin, 'POST', `/admin/moderation/items/${itemId}/reject`, { ...(decision ? { decision } : {}), ...(merchantMessage ? { merchantMessage } : {}), rejectedFields });
export const requestChanges = (request: APIRequestContext, admin: Mod, itemId: string, merchantMessage: string, rejectedFields: string[] = []) =>
  asMod<Item>(request, admin, 'POST', `/admin/moderation/items/${itemId}/request-changes`, { decision: 'missing_info', merchantMessage, rejectedFields });
export const setTrust = (request: APIRequestContext, admin: Mod, workspaceId: string, trustLevel: 'new' | 'standard' | 'trusted' | 'watch') =>
  must(asMod(request, admin, 'POST', `/admin/workspaces/${workspaceId}/trust-level`, { trustLevel, reason: `Campagne de test du 20/12 : niveau ${trustLevel}` }), `trust level ${trustLevel}`);
export type Stats = { pending: number; urgent: number; appealsPending: number; autoApproved7d: number; rejected7d: number; /** every refused item: the number of the « Rejetés » tab since 21/12 (the 7-day figure stays the KPI tile) */ rejectedTotal: number };
export const statsOf = (request: APIRequestContext, admin: Mod) => must(asMod<Stats>(request, admin, 'GET', '/admin/moderation/stats?period=7d'), 'moderation stats');

/* ---------- what the merchant reads ---------- */
export type Summary = { pending: number; rejected: number; appealed: number; sellable: number; trustLevel: string };
export const summaryOf = (request: APIRequestContext, shop: Account) => must(asShop<Summary>(request, shop, 'GET', '/moderation/summary'), 'moderation summary');
export type MerchantView = { status: string; changesRequested: boolean; item: { status: string; decision: string | null; merchantMessage: string | null; rejectedFields: string[] } | null; history: { status: string; actor: string; note: string | null }[]; appeal: { status: string; deadlineAt: string | null; decision: string | null } | null };
export const moderationOf = (request: APIRequestContext, shop: Account, productId: string) => must(asShop<MerchantView>(request, shop, 'GET', `/products/${productId}/moderation`), 'product moderation');

/** Is the product offered by the product search of the manual order form (the form reads `GET /products?q&status=active`)? */
export async function inOrderForm(request: APIRequestContext, shop: Account, tag: string, productId: string): Promise<boolean> {
  const rows = (await must(asShop<{ id: string }[]>(request, shop, 'GET', `/products?q=${encodeURIComponent(tag)}&status=active&pageSize=25`), 'order-form search')) ?? [];
  return rows.some((r) => r.id === productId);
}
/** Is the product in « what the AI may sell » (`GET /products/search`, the catalogue search of the API contract)? */
export async function inSellableSearch(request: APIRequestContext, shop: Account, tag: string, productId: string): Promise<boolean> {
  const rows = (await must(asShop<{ id: string }[]>(request, shop, 'GET', `/products/search?q=${encodeURIComponent(tag)}`), 'sellable search')) ?? [];
  return rows.some((r) => r.id === productId);
}
/** A manual order of one unit (`POST /orders`, status « new », no delivery): the answer, never thrown. */
export const orderOne = (request: APIRequestContext, shop: Account, productId: string) =>
  asShop<{ id: string; number: string }>(request, shop, 'POST', '/orders', { client: { name: 'Karim Mansouri', phone: `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}` }, items: [{ productId, quantity: 1 }], paymentMethod: 'cash', status: 'new' }, { 'Idempotency-Key': randomUUID() });

/** Platform setting « Valider manuellement tous les produits » (ADM-13): on unless a super admin switched it off. */
export async function manualReviewOn(request: APIRequestContext, admin: Mod): Promise<boolean> {
  const all = await must(asMod<{ settings: { key: string; value: { manualReviewAll?: boolean } | null }[] }>(request, admin, 'GET', '/admin/settings'), 'platform settings');
  return all.settings.find((x) => x.key === 'moderation_policy')?.value?.manualReviewAll !== false;
}

/* ---------- a real picture (the API re-encodes real images only) and a stock entry ---------- */
const CRC = Array.from({ length: 256 }, (_, i) => {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf: Buffer) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, sum]);
};
const png = (side: number, shade: number) => {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(side, 0);
  head.writeUInt32BE(side, 4);
  head[8] = 8;
  head[9] = 2;
  const raw = Buffer.alloc((side * 3 + 1) * side, shade);
  for (let y = 0; y < side; y++) raw[y * (side * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};
/** `POST /products/:id/images` with one plain 640 px picture: the answer, never thrown. */
export async function addPhoto(request: APIRequestContext, shop: Account, productId: string, shade = 120): Promise<{ status: number; error?: string }> {
  const once = () => request.post(`${API}/products/${productId}/images`, { headers: authHeaders(shop), multipart: { file: { name: `photo-${shade}.png`, mimeType: 'image/png', buffer: png(640, shade) } } });
  let res = await once();
  if (res.status() === 401) {
    await refreshToken(request, shop);
    res = await once();
  }
  return { status: res.status(), ...(res.ok() ? {} : { error: (await res.text()).slice(0, 300) }) };
}
export const stockIn = (request: APIRequestContext, shop: Account, productId: string, quantity: number) =>
  asShop(request, shop, 'POST', '/stock/adjustments', { productId, type: 'in', quantity, reason: 'restock' }, { 'Idempotency-Key': randomUUID() });
export type AiAnswer = { limited: boolean; found: boolean; reply: string; tools: string; cards: string[]; status: string };
/**
 * One customer message in the agent's test chat (« Bac à essai », a dry run: nothing is written, no credit). The fake AI
 * of the local servers answers a product question by calling the product search: `found` says whether the product came back.
 */
export async function askAi(request: APIRequestContext, shop: Account, agentId: string, tag: string, productId: string): Promise<AiAnswer> {
  const r = await asShop<{ reply: string; status: string; cards: { productId: string; name: string }[]; toolCalls: { name: string; result?: unknown }[] }>(request, shop, 'POST', `/agents/${agentId}/test`, {
    sessionId: `wfmod-${randomUUID().slice(0, 12)}`,
    messages: [{ role: 'user', text: `vous avez ${tag} ?` }],
  });
  if (r.status === 429) return { limited: true, found: false, reply: '', tools: '', cards: [], status: 'RATE_LIMITED' };
  if (!r.ok) throw new Error(`test chat → ${r.status} ${JSON.stringify(r.error)}`);
  const t = r.data;
  const inTool = JSON.stringify(t.toolCalls ?? []).includes(productId);
  return { limited: false, found: t.cards.some((c) => c.productId === productId) || inTool, reply: t.reply.replace(/\s+/g, ' ').slice(0, 200), tools: (t.toolCalls ?? []).map((c) => c.name).join(' + ') || 'no tool', cards: t.cards.map((c) => c.name), status: t.status };
}
export const aiText = (a: AiAnswer) => (a.limited ? 'test chat: hourly limit reached (not checked)' : `test chat: ${a.found ? 'product FOUND' : 'product NOT found'} (${a.tools}; cards [${a.cards.join(', ')}]; « ${a.reply} »)`);

/** In-app notifications of the merchant, newest first. */
export type Notice = { id: string; type: string; title: string; body: string; createdAt: string; data?: Json };
export const noticesOf = async (request: APIRequestContext, shop: Account) => (await asShop<Notice[]>(request, shop, 'GET', '/notifications?limit=50')).data ?? [];

/** E-mails written for an address since `after` (dev mailbox `.local/mail`, one JSON file per message), newest first. */
export type Mail = { to: string; template: string; subject: string; text: string; at: string };
export function mailsTo(to: string, after: number): Mail[] {
  if (!existsSync(MAIL_DIR)) return [];
  return readdirSync(MAIL_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .reverse()
    .slice(0, 600)
    .map((f) => {
      try {
        return JSON.parse(readFileSync(resolve(MAIL_DIR, f), 'utf8')) as Mail;
      } catch {
        return null;
      }
    })
    .filter((m): m is Mail => !!m && m.to === to && Date.parse(m.at) >= after - 2_000);
}
/** Waits for an e-mail whose subject or text matches; `null` after the delay (the case then says « no e-mail »). */
export async function mailAbout(to: string, after: number, about: RegExp, timeoutMs = 25_000): Promise<Mail | null> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const hit = mailsTo(to, after).find((m) => about.test(`${m.subject} ${m.text}`));
    if (hit) return hit;
    if (Date.now() > end) return null;
    await sleep(800);
  }
}
export const mailLine = (m: Mail | null) => (m ? `e-mail « ${m.subject} » (${m.template}): ${m.text.replace(/\s+/g, ' ').slice(0, 220)}` : 'NO e-mail');

/* ---------- the platform moderator's browser ---------- */
const adminPages = new Map<string, Page>();
/** One signed-in browser page per moderator for the whole file (password, then the 2FA code of a window not used yet). */
export async function modPage(browser: Browser, a: Mod): Promise<Page> {
  const known = adminPages.get(a.email);
  if (known && !known.isClosed()) return known;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-DZ', timezoneId: 'Africa/Algiers', baseURL: 'http://localhost:3010' });
  const page = await context.newPage();
  try {
    await loginAdmin(page, a, '/fr/admin/moderation');
  } catch {
    // the code of this window was refused (used by a worker that stopped before saving): once more with the next one
    a.usedWindow = window30();
    await loginAdmin(page, a, '/fr/admin/moderation');
  }
  adminPages.set(a.email, page);
  return page;
}
/** Opens the moderation queue on a tab, searched by a product name, and waits for the list (or its empty state). */
export async function openQueue(page: Page, o: { tab?: 'urgent' | 'appeals' | 'sample' | 'rejected' | 'prompts'; q?: string; sheet?: string } = {}) {
  const p = new URLSearchParams();
  if (o.tab) p.set('tab', o.tab);
  if (o.q) p.set('q', o.q);
  if (o.sheet) p.set('sheet', o.sheet);
  await page.goto(`/fr/admin/moderation${p.toString() ? `?${p}` : ''}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('[data-tab]').first()).toBeVisible({ timeout: 30_000 });
}
export const rowOf = (page: Page, name: string) => page.getByTestId('mod-row').filter({ hasText: name });
export const oneLine = (s: string | null | undefined, max = 400) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
/** The number printed on a tab of the queue (« Rejetés 4 » ⇒ 4). */
export async function tabNumber(page: Page, tab: string): Promise<number | null> {
  const text = oneLine(await page.locator(`[data-tab="${tab}"]`).innerText());
  const m = /(\d[\d\s]*)$/.exec(text);
  return m ? Number(m[1]!.replace(/\s/g, '')) : null;
}

export type { Admin };
