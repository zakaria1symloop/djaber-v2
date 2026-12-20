// Helpers of the « screens » workflow cases (pages-reco.spec.ts): the page each order came from (row 104 · PV-03 D4),
// recommendations on the merchant side (row 86), what a product page says « pour l'IA » (PV-03 D2) and numbers in the Arabic
// interface (PV-01 R6). Everything goes through the real API with the helpers of
// `apps/web/e2e/support` (fake Meta, fake AI, file mail); the page helpers read what a person sees.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { API, authHeaders, createAccount, totp, type Account } from '../../e2e/support/m1';
import { setStockMode } from '../../e2e/support/m2';
import { verifyEmail } from '../../e2e/support/m3-channels';
import { connectFakePages } from '../../e2e/support/m3-inbox';
import { freshToken } from '../../e2e/support/m4-inbox';
import { activeAgent, conversationOf, inject } from '../../e2e/support/m4-real';
import { apiCall, communeOf, uniquePhone } from '../../e2e/support/m5-orders';
import { sale } from '../../e2e/support/m7';
import { platformAdmin } from '../../e2e/support/m10-help';
import { until } from './kit';

export type Json = Record<string, unknown>;
export type ApiError = { code: string; message?: string; params?: Json; fields?: Json; details?: Json | null };
export type Res<T = Json> = { status: number; data: T; error?: ApiError };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tag = () => randomUUID().slice(0, 5).toUpperCase();

export const api = <T = Json>(request: APIRequestContext, a: Account, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, data?: Json, idem = false) =>
  apiCall<T>(request, a, method as 'GET', path, data, idem ? { 'Idempotency-Key': randomUUID() } : {}) as Promise<Res<T>>;
export const ok = <T>(r: Res<T>, what: string): T => {
  expect(r.status, `${what}: ${JSON.stringify(r.error)}`).toBeLessThan(300);
  return r.data;
};
/** `422 CODE « message »` or `201` — one short text for `rec.seen`. */
export const said = (r: Res<unknown>) => (r.error ? `${r.status} ${r.error.code} « ${r.error.message ?? ''} »` : String(r.status));
/** A list answer with its `meta` (the total of the filter). */
export async function listWithTotal<T = Json>(request: APIRequestContext, a: Account, path: string): Promise<{ rows: T[]; total: number }> {
  await freshToken(request, a);
  const res = await request.get(`${API}${path}`, { headers: authHeaders(a) });
  expect(res.ok(), `GET ${path}: ${await res.text()}`).toBeTruthy();
  const body = (await res.json()) as { data: T[]; meta?: { total?: number } };
  return { rows: body.data, total: body.meta?.total ?? body.data.length };
}

/* ------------------------------------------------------------------ the accounts of the run ---- */
// One set of accounts per RUN, not per worker: a case that stays KO makes Playwright start a new worker (and `beforeAll`
// again). Everything built for the run is kept in a temp file keyed by the runner's process id, so a run signs up once.
type AdminAcc = Account & { secret: string; usedWindow: number };
export type Chan = { id: string; name: string; platform: 'facebook' | 'instagram'; status: string };
export type Prod = { id: string; name: string; sku: string; price: number };
type MainKey = 'kabyle' | 'satin' | 'ete' | 'soiree' | 'lin' | 'oud' | 'musc' | 'ambre' | 'jasmin' | 'rose';
export type MainShop = { owner: Account; fb1: Chan; fb2: Chan; ig: Chan; cat: { robes: string; parfums: string }; p: Record<MainKey, Prod>; agentId: string };
export type SideShop = { owner: Account; fb1: Chan; fb2: Chan; ig: Chan; tapis: Prod; lampe: Prod; orderFb1: OrderRef; orderFb2: OrderRef; channelsAfter: string };
export type OrderRef = { id: string; number: string; client: string; phone: string };
export type Origin = { key: 'fb1' | 'fb2' | 'ig' | 'manual' | 'import'; what: string; order: OrderRef | null; why?: string; channel: Chan | null };
type Cache = { runner: number; admin?: AdminAcc; main?: MainShop; side?: SideShop; empty?: Account; origins?: Origin[]; jobs?: Record<string, string> };

const CACHE = join(tmpdir(), 'djaber-wfpgr-run.json');
function load(): Cache {
  if (existsSync(CACHE)) {
    try {
      const saved = JSON.parse(readFileSync(CACHE, 'utf8')) as Cache;
      // WF_PGR_REUSE=1 (while writing cases only): the shops of the previous run are used again
      if (saved.runner === process.ppid || process.env.WF_PGR_REUSE === '1') return saved;
    } catch {
      /* unreadable cache: a new run */
    }
  }
  return { runner: process.ppid };
}
const save = (patch: Partial<Cache>) => {
  const now = load();
  writeFileSync(CACHE, JSON.stringify({ ...now, ...patch, runner: process.env.WF_PGR_REUSE === '1' ? now.runner : process.ppid }));
};
/** A job started once per run (generation is limited to 1 per 10 minutes and per shop): its id, kept across retries. */
export const runJob = (name: string) => load().jobs?.[name] ?? null;
export const keepJob = (name: string, jobId: string) => save({ jobs: { ...(load().jobs ?? {}), [name]: jobId } });

/* ---------- the platform admin: on this platform every product waits for a super admin before the AI may show it ---------- */
const window30 = () => Math.floor(Date.now() / 30_000);
async function adminOf(request: APIRequestContext): Promise<AdminAcc> {
  const known = load().admin;
  if (known) return known;
  const a = await platformAdmin(request, 'super_admin', 'wfpgr');
  const admin: AdminAcc = { ...a, usedWindow: window30() };
  save({ admin });
  return admin;
}
/** `POST /auth/login` then the 2FA step with a code of a 30 s window this account has not used yet. */
async function adminLogin(request: APIRequestContext, a: AdminAcc) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const login = await request.post(`${API}/auth/login`, { data: { email: a.email, password: a.password } });
    if (!login.ok()) throw new Error(`login ${a.email} → ${login.status()} ${await login.text()}`);
    const { mfaToken } = ((await login.json()) as { data: { mfaToken?: string } }).data;
    if (!mfaToken) throw new Error(`login ${a.email}: no 2FA step`);
    while (window30() <= a.usedWindow || 30_000 - (Date.now() % 30_000) < 4_000) await sleep(1_000);
    a.usedWindow = window30();
    const verify = await request.post(`${API}/auth/2fa/verify`, { data: { mfaToken, code: totp(a.secret) } });
    if (verify.ok()) {
      a.accessToken = ((await verify.json()) as { data: { accessToken: string } }).data.accessToken;
      save({ admin: a });
      return;
    }
  }
  throw new Error(`2FA login of ${a.email} refused 3 times`);
}
async function adminCall<T>(request: APIRequestContext, method: 'GET' | 'POST', path: string, data?: Json): Promise<T> {
  const a = await adminOf(request);
  const send = () => request.fetch(`${API}${path}`, { method, headers: { Authorization: `Bearer ${a.accessToken}`, 'Accept-Language': 'fr' }, ...(data === undefined ? {} : { data }) });
  let res = await send();
  if (res.status() === 401) {
    await adminLogin(request, a);
    res = await send();
  }
  if (!res.ok()) throw new Error(`${method} ${path} → ${res.status()} ${await res.text()}`);
  return ((await res.json()) as { data: T }).data;
}
export const moderationOf = async (request: APIRequestContext, a: Account, productId: string) => (ok(await api<{ moderation: { status: string } | null }>(request, a, 'GET', `/products/${productId}`), 'GET /products/:id').moderation?.status ?? 'not_required');
/** Validates products as a platform moderator would (admin route « Valider »), and waits until the shop sees them validated. */
export async function approve(request: APIRequestContext, shop: Account, productIds: string[]) {
  const end = Date.now() + 120_000;
  for (;;) {
    const items = await adminCall<{ id: string; product: { id: string } | null }[]>(request, 'GET', `/admin/moderation/items?pageSize=100&status=pending&workspaceId=${shop.workspaceId}`);
    for (const it of items.filter((i) => i.product && productIds.includes(i.product.id))) await adminCall(request, 'POST', `/admin/moderation/items/${it.id}/approve`, {});
    const states = await Promise.all(productIds.map((id) => moderationOf(request, shop, id)));
    if (states.every((s) => s === 'approved' || s === 'not_required')) return;
    if (Date.now() > end) throw new Error(`products not validated after 2 min: ${states.join(', ')}`);
    await sleep(800);
  }
}

/* ---------- products, orders ---------- */
export async function mkProduct(request: APIRequestContext, a: Account, o: { name: string; price: number; stock?: number; unique?: boolean } & Json): Promise<Prod> {
  const { name, unique, ...rest } = o;
  const body: Json = { name: unique === false ? name : `${name} ${tag()}`, sku: `PGR-${randomUUID().slice(0, 8).toUpperCase()}`, ...rest };
  if (body.trackStock !== false && body.stock === undefined) body.stock = 20;
  const p = ok(await api<Prod>(request, a, 'POST', '/products', body), `POST /products ${name}`);
  return { id: p.id, name: p.name, sku: p.sku, price: p.price };
}
const HOME = 'Cité 500 logements, bât. 12, n° 4';
export async function mkOrder(request: APIRequestContext, a: Account, o: { items: { productId: string; quantity: number }[]; name: string; phone?: string; conversationId?: string; status?: 'new' | 'confirmed'; delivery?: boolean }): Promise<OrderRef> {
  const phone = o.phone ?? uniquePhone();
  const delivery = o.delivery === false ? undefined : { wilayaId: 16, communeId: await communeOf(request, 16), isStopdesk: false, address: HOME };
  const r = await api<{ id: string; number: string }>(request, a, 'POST', '/orders', { client: { name: o.name, phone }, items: o.items, ...(delivery ? { delivery } : {}), paymentMethod: 'cash', status: o.status ?? 'new', ...(o.conversationId ? { conversationId: o.conversationId } : {}) }, true);
  const d = ok(r, 'POST /orders');
  return { id: d.id, number: d.number, client: o.name, phone };
}
export type Conv = { id: string; channel: { id: string; name: string }; client: { name: string } };
/** A first message of a new fake customer on a page (« Client 4821 »), and the conversation the intake stored for it. */
export async function customerWrites(request: APIRequestContext, a: Account, channel: Chan, text: string): Promise<{ conv: Conv; sender: string }> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const sender = String(1000 + Math.floor(Math.random() * 9000));
    await inject(request, a, { channelId: channel.id, sender, text });
    const conv = (await conversationOf(request, a, sender)) as unknown as Conv;
    // the same 4 digits on another page of the shop would be another customer's conversation: a new number is drawn
    if (conv.channel.id === channel.id) return { conv, sender };
  }
  throw new Error(`no conversation stored on ${channel.name}`);
}
/** An order typed by a member from the conversation of a customer of that page (order form opened from the inbox). */
export async function orderFromPage(request: APIRequestContext, a: Account, channel: Chan, productId: string, name: string): Promise<OrderRef & { conversationId: string }> {
  const { conv } = await customerWrites(request, a, channel, 'Salam, je veux commander');
  return { ...(await mkOrder(request, a, { items: [{ productId, quantity: 1 }], name, conversationId: conv.id })), conversationId: conv.id };
}
export const getOrder = async (request: APIRequestContext, a: Account, id: string) => ok(await api<Json & { id: string; number: string; status: string; version: number }>(request, a, 'GET', `/orders/${id}`), 'GET /orders/:id');

/* ---------- jobs, files ---------- */
export type JobDto<R = Json> = { id: string; status: string; progress: number; resultUrl: string | null; result: R | null; error: { code: string; message: string } | null };
export const waitJob = <R = Json>(request: APIRequestContext, a: Account, jobId: string, done: (j: JobDto<R>) => boolean = (j) => ['done', 'partial', 'failed', 'cancelled'].includes(j.status), timeoutMs = 90_000) =>
  until(async () => ok(await api<JobDto<R>>(request, a, 'GET', `/jobs/${jobId}`), 'GET /jobs/:id'), done, { timeoutMs, everyMs: 700 });

// the API's own reader of .xlsx files (apps/api must be built: `apps/api/dist`)
const xlsx = () => require(resolve(__dirname, '../../../api/dist/modules/jobs/xlsx.js')) as { readXlsx: (b: Buffer) => string[][] };
function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const first = src.split(/\r?\n/)[0] ?? '';
  const sep = first.split(';').length > first.split(',').length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}
export type Table = { headers: string[]; rows: Record<string, string>[] };
/** The orders export of the shop (every order, standard columns) as a table: `GET /orders/export` → job → file. */
export async function ordersExport(request: APIRequestContext, a: Account, format: 'csv' | 'xlsx'): Promise<Table> {
  const { jobId } = ok(await api<{ jobId: string }>(request, a, 'GET', `/orders/export?scope=all&columns=standard&format=${format}`), 'GET /orders/export');
  const job = await waitJob(request, a, jobId);
  expect(job.status, `export job: ${JSON.stringify(job.error)}`).toBe('done');
  const url = job.resultUrl!.startsWith('http') ? job.resultUrl! : `${API.replace('/api/v1', '')}${job.resultUrl}`;
  const res = await request.get(url);
  expect(res.status(), `download ${url}`).toBe(200);
  const body = await res.body();
  const raw = (format === 'xlsx' ? xlsx().readXlsx(body) : parseCsv(body.toString('utf8'))).filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
  const headers = (raw[0] ?? []).map((h) => String(h ?? '').trim());
  return { headers, rows: raw.slice(1).map((r) => Object.fromEntries(headers.map((h, i) => [h, String(r[i] ?? '').trim()]))) };
}
/** One order created by the import of a small CSV file (the columns of the import screen). Null + the reason when the import refuses it. */
async function importedOrder(request: APIRequestContext, a: Account, sku: string, name: string): Promise<{ order: OrderRef | null; why?: string }> {
  const phone = uniquePhone();
  const csv = `clientName,phone,wilaya,commune,address,items,note\r\n${name},${phone},Alger,Alger Centre,"${HOME}",${sku}×1,\r\n`;
  await freshToken(request, a);
  const up = await request.post(`${API}/orders/import`, { headers: authHeaders(a), multipart: { file: { name: 'commandes-pages.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') } } });
  const upBody = (await up.json().catch(() => ({}))) as { data?: { jobId: string }; error?: ApiError };
  if (up.status() !== 202 || !upBody.data) return { order: null, why: `upload refused: ${up.status()} ${upBody.error?.code ?? ''}` };
  type Preview = { stage: string; totals?: { valid: number; invalid: number }; report?: { created: number; orderIds: string[] } };
  const jobId = upBody.data.jobId;
  const preview = await waitJob<Preview>(request, a, jobId);
  if (preview.result?.stage !== 'preview' || !preview.result.totals?.valid) return { order: null, why: `import preview: stage ${preview.result?.stage}, ${JSON.stringify(preview.result?.totals ?? preview.error)}` };
  const commit = await api(request, a, 'POST', `/orders/import/${jobId}/commit`, {}, true);
  if (commit.status >= 300) return { order: null, why: `import commit refused: ${said(commit)}` };
  const done = await waitJob<Preview>(request, a, jobId, (j) => ['partial', 'failed', 'cancelled'].includes(j.status) || (j.status === 'done' && j.result?.stage === 'committed'));
  const id = done.result?.report?.orderIds?.[0];
  if (!id) return { order: null, why: `import report: ${JSON.stringify(done.result?.report ?? done.error)}` };
  const o = await getOrder(request, a, id);
  return { order: { id, number: o.number, client: name, phone } };
}

/* ---------- shop A: 2 Facebook pages + Instagram, 10 products in 2 categories, orders that buy products together ---------- */
export async function mainShop(request: APIRequestContext): Promise<MainShop> {
  const known = load().main;
  if (known) return known;
  const owner = await createAccount(request, { prefix: 'wfpgr', finishOnboarding: true });
  await setStockMode(request, owner, 'advanced'); // « Ventes croisées » and the purchase / margin advice are advanced-mode screens
  await verifyEmail(request, owner); // connecting a page needs a verified e-mail
  const channels = (await connectFakePages(request, owner)) as unknown as Chan[];
  const fb = channels.filter((c) => c.platform === 'facebook').sort((x, y) => x.name.localeCompare(y.name));
  const ig = channels.find((c) => c.platform === 'instagram')!;
  const robes = ok(await api<{ id: string }>(request, owner, 'POST', '/categories', { name: 'Robes' }), 'category').id;
  const parfums = ok(await api<{ id: string }>(request, owner, 'POST', '/categories', { name: 'Parfums' }), 'category').id;
  const mk = (name: string, price: number, categoryId: string, extra: Json = {}) => mkProduct(request, owner, { name, price, categoryId, unique: false, stock: 40, ...extra });
  const p: Record<MainKey, Prod> = {
    kabyle: await mk('Robe kabyle', 14_000, robes, { costPrice: 6_000 }),
    satin: await mk('Robe satin', 9_000, robes, { costPrice: 8_000 }),
    ete: await mk('Robe été', 8_000, robes, { costPrice: 7_000 }),
    soiree: await mk('Robe soirée', 12_000, robes, { costPrice: 10_500 }),
    lin: await mk('Robe lin', 5_000, robes, { costPrice: 4_500 }),
    oud: await mk('Parfum oud', 4_500, parfums, { costPrice: 1_500, stock: 11, minStock: 5 }),
    musc: await mk('Parfum musc', 2_500, parfums, { costPrice: 2_200 }),
    ambre: await mk('Parfum ambre', 3_000, parfums, { costPrice: 2_700 }),
    jasmin: await mk('Parfum jasmin', 4_000, parfums, { costPrice: 3_600, keywords: ['floral', 'femme', 'cadeau'] }),
    rose: await mk('Parfum rose', 6_000, parfums, { costPrice: 5_500, keywords: ['floral', 'femme', 'cadeau'] }),
  };
  await approve(request, owner, Object.values(p).map((x) => x.id));
  // « Robe kabyle » and « Parfum musc » bought together in 2 orders; « Robe satin » and « Parfum ambre » in 1 order only
  for (let i = 0; i < 2; i++) await mkOrder(request, owner, { name: `Achat groupé ${i + 1}`, items: [{ productId: p.kabyle.id, quantity: 1 }, { productId: p.musc.id, quantity: 1 }] });
  await mkOrder(request, owner, { name: 'Achat groupé unique', items: [{ productId: p.satin.id, quantity: 1 }, { productId: p.ambre.id, quantity: 1 }] });
  // 10 « Parfum oud » sold at the counter in 2 sales: 1 left, about 3 days of stock at that speed
  for (let i = 0; i < 2; i++) await sale(request, owner, { lines: [{ productId: p.oud.id, quantity: 5 }], amountPaid: 22_500 });
  const agent = await activeAgent(request, owner, { name: 'Vendeur QA', channelId: fb[0]!.id });
  const shop: MainShop = { owner, fb1: fb[0]!, fb2: fb[1]!, ig, cat: { robes, parfums }, p, agentId: agent.id };
  save({ main: shop });
  return shop;
}

/** The five orders of the « where does this order come from » cases, built once per run (the cases only read them). */
export async function originOrders(request: APIRequestContext): Promise<Origin[]> {
  const known = load().origins;
  if (known) return known;
  const s = await mainShop(request);
  const a = s.owner;
  const imp = await importedOrder(request, a, s.p.lin.sku, 'Nadia Import');
  const origins: Origin[] = [
    { key: 'import', what: 'order created by the import of a file', order: imp.order, why: imp.why, channel: null },
    { key: 'manual', what: 'order typed by hand, no conversation', order: await mkOrder(request, a, { name: 'Karim Manuel', items: [{ productId: s.p.lin.id, quantity: 1 }] }), channel: null },
    { key: 'ig', what: `order from a conversation of the Instagram account « ${s.ig.name} »`, order: await orderFromPage(request, a, s.ig, s.p.lin.id, 'Lina Insta'), channel: s.ig },
    { key: 'fb2', what: `order from a conversation of the Facebook page « ${s.fb2.name} »`, order: await orderFromPage(request, a, s.fb2, s.p.lin.id, 'Samir PageB'), channel: s.fb2 },
    { key: 'fb1', what: `order from a conversation of the Facebook page « ${s.fb1.name} »`, order: await orderFromPage(request, a, s.fb1, s.p.lin.id, 'Amina PageA'), channel: s.fb1 },
  ];
  save({ origins });
  return origins;
}

/* ---------- shop B: 2 unrelated products; 3 pages connected, then 2 of them disconnected ---------- */
export async function sideShop(request: APIRequestContext): Promise<SideShop> {
  const known = load().side;
  if (known) return known;
  const owner = await createAccount(request, { prefix: 'wfpgr2', finishOnboarding: true });
  await setStockMode(request, owner, 'advanced');
  await verifyEmail(request, owner);
  const channels = (await connectFakePages(request, owner)) as unknown as Chan[];
  const fb = channels.filter((c) => c.platform === 'facebook').sort((x, y) => x.name.localeCompare(y.name));
  const ig = channels.find((c) => c.platform === 'instagram')!;
  const tapis = await mkProduct(request, owner, { name: 'Tapis berbère', price: 9_000, unique: false });
  const lampe = await mkProduct(request, owner, { name: 'Lampe cuivre', price: 2_500, unique: false });
  await approve(request, owner, [tapis.id, lampe.id]);
  const orderFb1 = await orderFromPage(request, owner, fb[0]!, tapis.id, 'Amina PageA');
  const orderFb2 = await orderFromPage(request, owner, fb[1]!, lampe.id, 'Samir PageB');
  // the second Facebook page and the Instagram account are disconnected: one page stays connected
  for (const c of [fb[1]!, ig]) expect((await api(request, owner, 'DELETE', `/channels/${c.id}`)).status, `disconnect ${c.name}`).toBeLessThan(300);
  const after = ok(await api<Chan[]>(request, owner, 'GET', '/channels'), 'GET /channels');
  const shop: SideShop = { owner, fb1: fb[0]!, fb2: fb[1]!, ig, tapis, lampe, orderFb1, orderFb2, channelsAfter: after.map((c) => `${c.name} = ${c.status}`).join(', ') };
  save({ side: shop });
  return shop;
}

/* ---------- shop C: a new shop as it is after sign-up (simple stock mode, no product, no page) ---------- */
export async function emptyShop(request: APIRequestContext): Promise<Account> {
  const known = load().empty;
  if (known) return known;
  const empty = await createAccount(request, { prefix: 'wfpgr3', finishOnboarding: true });
  save({ empty });
  return empty;
}

/* ------------------------------------------------------------------ what the screens show ---- */
export const tidy = (s: string) =>
  s
    .replace(/[‎‏‪-‮⁦-⁩]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
export const textOf = async (l: Locator) => tidy(await l.innerText());
/** Opens a screen and waits for its ready element (the first hit of a route can be slow on the shared server). */
export async function openScreen(page: Page, url: string, ready: () => Locator) {
  await expect(async () => {
    await page.goto(url);
    await expect(ready()).toBeVisible({ timeout: 30_000 });
  }).toPass({ timeout: 120_000 });
}

export type RowView = {
  /** the order is on the screen */ present: boolean;
  /** 'table' (a row with columns) or 'card' (the phone layout) */ layout: 'table' | 'card' | 'none';
  /** the column headers shown at this width */ columns: string[];
  /** the visible text of the row, cell by cell (« N° : … | CLIENT : … ») */ text: string;
  /** where the page name is written in the row: the column header, 'card', or null when it is nowhere visible */ labelIn: string | null;
  /** the label as written (« FB · Boutique Démo 1 ») */ label: string | null;
  /** the end of the label is cut by its box (« … ») */ cut: boolean;
  /** size of the label text in px */ fontPx: number | null;
};
/**
 * How an order shows in the orders list at the current width, and where its page name is written (`needle` = the page
 * name). Only what is really drawn counts: a column hidden at this width is ignored.
 */
export async function orderRow(page: Page, orderId: string, needle: string | null): Promise<RowView> {
  return page.evaluate(
    ({ orderId, needle }) => {
      const clean = (s: string) => s.replace(/[‎‏‪-‮⁦-⁩]/g, '').replace(/\s+/g, ' ').trim();
      const drawn = (el: Element) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
      const findLabel = (root: Element) => {
        if (!needle) return null;
        let best: HTMLElement | null = null;
        for (const el of Array.from(root.querySelectorAll<HTMLElement>('*'))) {
          if (!drawn(el) || !clean(el.innerText ?? '').includes(needle)) continue;
          if (!best || best.contains(el)) best = el; // the deepest drawn element that holds the name
        }
        return best;
      };
      const tr = document.querySelector<HTMLElement>(`tr[data-row="${orderId}"]`);
      if (tr && drawn(tr)) {
        const table = tr.closest('table')!;
        const heads = Array.from(table.querySelectorAll<HTMLElement>('thead th'));
        const cells = Array.from(tr.children) as HTMLElement[];
        const shown = cells.map((td, i) => ({ td, head: clean(heads[i]?.innerText ?? '') || `col ${i + 1}` })).filter((c) => drawn(c.td));
        const label = findLabel(tr);
        const cell = label ? shown.find((c) => c.td.contains(label)) : undefined;
        return {
          present: true,
          layout: 'table' as const,
          columns: shown.map((c) => c.head).filter((h) => !/^col \d+$/.test(h)),
          text: shown.map((c) => `${c.head}: ${clean(c.td.innerText)}`).join(' | '),
          labelIn: label ? (cell?.head ?? '?') : null,
          label: label ? clean(label.innerText) : null,
          cut: label ? label.scrollWidth > label.clientWidth + 1 : false,
          fontPx: label ? Math.round(parseFloat(getComputedStyle(label).fontSize)) : null,
        };
      }
      const link = Array.from(document.querySelectorAll<HTMLElement>(`a[href$="/orders/${orderId}"]`)).find(drawn);
      const li = link?.closest('li');
      if (li) {
        const label = findLabel(li);
        return { present: true, layout: 'card' as const, columns: [], text: clean(li.innerText), labelIn: label ? 'card' : null, label: label ? clean(label.innerText) : null, cut: label ? label.scrollWidth > label.clientWidth + 1 : false, fontPx: label ? Math.round(parseFloat(getComputedStyle(label).fontSize)) : null };
      }
      return { present: false, layout: 'none' as const, columns: [], text: '', labelIn: null, label: null, cut: false, fontPx: null };
    },
    { orderId, needle },
  );
}
/** Opens the orders list (100 rows per page) and waits until the given order is drawn, in a row or in a phone card. */
export async function openOrders(page: Page, query: string, waitForOrderId: string | null, locale = 'fr') {
  const url = `/${locale}/orders?pageSize=100${query ? `&${query}` : ''}`;
  await expect(async () => {
    await page.goto(url);
    if (waitForOrderId) await expect.poll(async () => (await orderRow(page, waitForOrderId, null)).present, { timeout: 30_000 }).toBe(true);
    else await expect(page.locator('main table, main ul, [data-testid="orders-empty"]').first()).toBeVisible({ timeout: 30_000 });
  }).toPass({ timeout: 120_000 });
}

export type NumberSeen = { text: string; ltr: boolean; where: string };
/**
 * Every group of digits drawn inside `selector` (amounts « 14 000 », phones « 0555 12 34 56 », plain « 14000 »), with
 * the order its digits have ON SCREEN: `ltr` is true when each digit is drawn to the right of the one before it in the
 * text, i.e. the number reads left to right exactly as it is written. A number shown reversed (« 000 14 ») has `ltr` false.
 */
export async function numbersOnScreen(page: Page, selector: string, minDigits = 4): Promise<NumberSeen[]> {
  return page.evaluate(
    ({ selector, minDigits }) => {
      const root = document.querySelector(selector) ?? document.body;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const re = /\+?\d[\d   .]*\d/g;
      const out: { text: string; ltr: boolean; where: string }[] = [];
      let n: Node | null;
      while ((n = walker.nextNode())) {
        const text = n.nodeValue ?? '';
        const el = n.parentElement;
        if (!el || !/\d/.test(text) || getComputedStyle(el).visibility === 'hidden') continue;
        for (const m of text.matchAll(re)) {
          if (m[0].replace(/\D/g, '').length < minDigits) continue;
          const xs: number[] = [];
          let top: number | null = null;
          let wrapped = false;
          for (let i = m.index!; i < m.index! + m[0].length; i++) {
            if (!/\d/.test(text[i]!)) continue;
            const r = document.createRange();
            r.setStart(n, i);
            r.setEnd(n, i + 1);
            const b = r.getBoundingClientRect();
            if (!b.width && !b.height) {
              xs.length = 0;
              break;
            }
            if (top === null) top = b.top;
            else if (Math.abs(b.top - top) > b.height / 2) wrapped = true;
            xs.push(b.left);
          }
          if (xs.length < 2 || wrapped) continue; // not drawn, or cut over two lines
          const box = el.closest('td, li, p, dd, [data-message-id], [data-testid]') ?? el;
          out.push({ text: m[0], ltr: xs.every((x, i) => i === 0 || x > xs[i - 1]! - 0.5), where: ((box as HTMLElement).innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 70) });
        }
      }
      return out;
    },
    { selector, minDigits },
  );
}
export const numbersText = (list: NumberSeen[], max = 14) => {
  const uniq = [...new Map(list.map((n) => [`${n.text}|${n.ltr}`, n])).values()];
  return `${uniq.slice(0, max).map((n) => `« ${n.text} » ${n.ltr ? 'left-to-right' : 'REVERSED'}`).join(', ')}${uniq.length > max ? ` … (+${uniq.length - max})` : ''}`;
};
