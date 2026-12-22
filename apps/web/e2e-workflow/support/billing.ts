// Helpers of the « billing » workflow file (QA campaign 20/12/2026). Everything goes through the real API with the helpers
// of `apps/web/e2e/support` and the FAKE payment gateway (`/dev-payments/:id`, `/dev/billing/*`, `/dev/ai/credits`):
// no real payment, no real message. Billing belongs to each shop: only shops created here (prefix `wfbil`) are touched.
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { API, authHeaders, type Account } from '../../e2e/support/m1';
import { setStockMode } from '../../e2e/support/m2';
import { verifyEmail } from '../../e2e/support/m3-channels';
import { connectFakePages, type E2eChannel } from '../../e2e/support/m3-inbox';
import { activeAgent, refreshToken, type RealAgent } from '../../e2e/support/m4-real';
import { shopOwner } from '../../e2e/support/m5-orders';
import { checkoutIdOf, devSubscription, planBySlug, type E2eSubscription } from '../../e2e/support/m9';

type Json = Record<string, any>;
export type Answer<T = any> = { status: number; code: string | null; message: string | null; params: Json | null; data: T; meta: Json | null };
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** One API call as an account. Never throws on a refusal: the status, the error code and the French message come back. */
export async function hit<T = any>(request: APIRequestContext, a: Account, method: Method, path: string, data?: unknown, o: { idem?: boolean } = {}): Promise<Answer<T>> {
  const send = () =>
    request.fetch(`${API}${path}`, {
      method,
      headers: { ...authHeaders(a), 'Accept-Language': 'fr', ...(o.idem ? { 'Idempotency-Key': randomUUID() } : {}) },
      ...(data === undefined ? {} : { data }),
      timeout: 90_000,
    });
  let res = await send();
  if (res.status() === 401) {
    await refreshToken(request, a);
    res = await send();
  }
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null; // a file (PDF)
  }
  return { status: res.status(), code: body?.error?.code ?? null, message: body?.error?.message ?? null, params: body?.error?.params ?? null, data: body?.data ?? null, meta: body?.meta ?? null };
}
/** `403 PLAN_LIMIT « Limite du plan atteinte (1/1 membres). » {…}` or `201` — one short text for the « seen » line. */
export const said = (r: Answer) => (r.code ? `${r.status} ${r.code} « ${r.message ?? ''} »${r.params && Object.keys(r.params).length ? ` ${JSON.stringify(r.params)}` : ''}` : String(r.status));
const ok = <T>(r: Answer<T>, what: string): T => {
  expect(r.status, `${what}: ${said(r)}`).toBeLessThan(300);
  return r.data;
};
export const get = async <T = any>(request: APIRequestContext, a: Account, path: string) => ok(await hit<T>(request, a, 'GET', path), `GET ${path}`);
export const post = async <T = any>(request: APIRequestContext, a: Account, path: string, data: unknown = {}, idem = false) => ok(await hit<T>(request, a, 'POST', path, data, { idem }), `POST ${path}`);

/* ---------- dates and money as the report reads them ---------- */
export const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { timeZone: 'Africa/Algiers' }) : '—');
export const daysBetween = (fromIso: string | number | Date, toIso: string | number | Date) => Math.round((new Date(toIso).getTime() - new Date(fromIso).getTime()) / 86_400_000);
export const da = (n: number) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} DA`;
/** Regex of an amount on a screen ("4 900": any kind of space between the groups). */
export const amountRe = (n: number) => new RegExp(String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\\s?'));

/* ---------- subscription, invoices, credits ---------- */
export type Sub = E2eSubscription & { trialEndsAt: string | null; currentPeriodStart: string; provider: string; appliedPrice: number; usage: { pages: number; agents: number; products: number; members: number; creditsUsed: number }; nextPayment: { amount: number; cycle: string; at: string } | null; nextPlan: { slug: string; cycle?: string; at?: string } | null; plan: E2eSubscription['plan'] & { limits: { maxPages: number; maxAgents: number; maxProducts: number; maxMembers: number; monthlyCredits: number; features: string[] } } };
export const subOf = (request: APIRequestContext, a: Account) => get<Sub>(request, a, '/billing/subscription');
export const subText = (s: Sub) =>
  `plan ${s.plan.slug}, status ${s.status}, cycle ${s.billingCycle}, period ${day(s.currentPeriodStart)} → ${day(s.currentPeriodEnd)}${s.trialEndsAt ? `, trial ends ${day(s.trialEndsAt)}` : ''}${s.cancelAtPeriodEnd ? ', cancel at period end' : ''}${s.nextPlan ? `, next plan ${s.nextPlan.slug}` : ''}${s.dunningStage ? `, dunning ${s.dunningStage}` : ''}${s.unpaidInvoice ? `, unpaid invoice ${s.unpaidInvoice.number} (${da(s.unpaidInvoice.remaining)} left)` : ''}${s.expiredFrom ? `, expired from ${s.expiredFrom.planName}` : ''}${s.pausedResources.length ? `, paused by plan: ${s.pausedResources.map((r) => `${r.type} ${r.name}`).join(' + ')}` : ''}`;

export type Invoice = { id: string; number: string; kind: string; status: string; amount: number; remaining: number; method: string | null; paidAt: string | null; pdfUrl: string | null; dueAt: string | null; dunningStage: string | null; label: string; date: string; lines: { label: string; amount: number }[] };
export const invoicesOf = (request: APIRequestContext, a: Account) => get<Invoice[]>(request, a, '/billing/invoices?pageSize=100');
export const invText = (list: Invoice[]) => (list.length ? list.map((i) => `${i.number} ${i.kind} ${i.status} ${da(i.amount)}${i.remaining && i.remaining !== i.amount ? ` (left ${da(i.remaining)})` : ''}${i.method ? ` by ${i.method}` : ''}`).join(' ; ') : 'no invoice');
/** The invoice PDF really answers a PDF file (status, content type, first bytes). */
export async function invoicePdf(request: APIRequestContext, a: Account, inv: Invoice): Promise<{ status: number; type: string; isPdf: boolean; bytes: number }> {
  const res = await request.get(`${API}/billing/invoices/${inv.id}/pdf`, { headers: authHeaders(a), timeout: 60_000 });
  const buf = await res.body().catch(() => Buffer.alloc(0));
  return { status: res.status(), type: res.headers()['content-type'] ?? '', isPdf: buf.subarray(0, 5).toString('latin1') === '%PDF-', bytes: buf.length };
}

export type Credits = { plan: { used: number; limit: number; remaining: number }; packs: { remaining: number }; total: number; exhausted: boolean; negative: boolean; periodEnd?: string };
export const creditsOf = (request: APIRequestContext, a: Account) => get<Credits>(request, a, '/credits');
export const credText = (c: Credits) => `plan allowance ${c.plan.remaining} left of ${c.plan.limit} (${c.plan.used} used), packs ${c.packs.remaining}, total ${c.total}${c.exhausted ? ', EXHAUSTED' : ''}${c.negative ? ', NEGATIVE' : ''}`;
export const setCredits = (request: APIRequestContext, a: Account, balance: number) => post<Credits>(request, a, '/dev/ai/credits', { balance });
/** A row of `GET /credits/ledger` (`CreditLedgerRowDto`): its instant is `at` — the type said `createdAt`, a field the API never sends (22/12). */
export type Ledger = { id: string; action: string; bucket: string; kind: string; credits: number; balanceAfter?: number; at: string };
export const ledgerOf = (request: APIRequestContext, a: Account) => get<Ledger[]>(request, a, '/credits/ledger?pageSize=100');
export const ledText = (rows: Ledger[]) => (rows.length ? rows.map((r) => `${r.action} ${r.credits > 0 ? '+' : ''}${r.credits} (${r.bucket})`).join(' ; ') : 'no line');

/* ---------- the fake gateway ---------- */
export type Outcome = 'paid' | 'failed' | 'expired' | 'pending';
/** The choice of the payer on the fake gateway (same effect as the button of the page): the raw answer. */
export const decide = (request: APIRequestContext, a: Account, checkoutUrl: string, outcome: Outcome) => hit<{ redirectUrl: string; status: string }>(request, a, 'POST', `/dev-payments/${checkoutIdOf(checkoutUrl)}`, { outcome });
/** What the fake payment page shows (amount, description, status) — read without a browser. */
export async function gatewayPage(request: APIRequestContext, checkoutUrl: string): Promise<{ status: number; amount: string; text: string }> {
  const res = await request.get(checkoutUrl, { timeout: 60_000 });
  const html = await res.text();
  const amount = /data-testid="dev-pay-amount">([^<]*)</.exec(html)?.[1] ?? '';
  const text = html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
  return { status: res.status(), amount: amount.replace(/\s+/g, ' '), text: text.slice(0, 400) };
}
export type Checkout = { checkoutUrl: string | null; ref: string | null; prorata: number | null; preview: { mode: string; amountNow: number; prorataDays: number | null; nextAmount: number; nextAt: string; effectiveAt: string; creditsNow: number; pausedResources: { type: string; name: string }[] } };
/** `POST /billing/checkout` for a plan slug — the raw answer (a refusal is a result). */
export async function planCheckout(request: APIRequestContext, a: Account, slug: string, cycle: 'monthly' | 'yearly') {
  const plan = await planBySlug(request, a, slug);
  return hit<Checkout>(request, a, 'POST', '/billing/checkout', { planId: plan.id, cycle }, { idem: true });
}
export async function planPreview(request: APIRequestContext, a: Account, slug: string, cycle: 'monthly' | 'yearly') {
  const plan = await planBySlug(request, a, slug);
  return hit<Checkout['preview']>(request, a, 'POST', '/billing/preview', { planId: plan.id, cycle });
}
export type ReturnState = { status: string; kind: string; invoiceNumber: string | null; planName: string | null; planUntil: string | null; credits: number | null; failureReason: string | null };
export const returnOf = (request: APIRequestContext, a: Account, ref: string) => get<ReturnState>(request, a, `/billing/checkout/return?ref=${ref}`);
/** Subscribes through the fake gateway (checkout + « Payé ») and waits for the plan. */
export async function payPlan(request: APIRequestContext, a: Account, slug: 'starter' | 'pro', cycle: 'monthly' | 'yearly' = 'monthly'): Promise<Sub> {
  const c = ok(await planCheckout(request, a, slug, cycle), `checkout ${slug} ${cycle}`);
  expect(c.checkoutUrl, 'checkout url').toBeTruthy();
  ok(await decide(request, a, c.checkoutUrl!, 'paid'), 'fake gateway « Payé »');
  let sub = await subOf(request, a);
  for (let i = 0; i < 60 && !(sub.plan.slug === slug && sub.status === 'active' && sub.billingCycle === cycle); i++) {
    await new Promise((r) => setTimeout(r, 500));
    sub = await subOf(request, a);
  }
  expect(`${sub.plan.slug}/${sub.status}/${sub.billingCycle}`, 'the plan after the payment').toBe(`${slug}/active/${cycle}`);
  return sub;
}

/* ---------- e-mails written to `.local/mail` (file driver) ---------- */
const MAIL_DIR = resolve(__dirname, '../../../../.local/mail');
export type Mail = { to: string; template: string; subject: string; text?: string; params: Json; at: string };
/** Every mail written for an address since `after`, oldest first. */
export function mailsOf(to: string, after = 0): Mail[] {
  if (!existsSync(MAIL_DIR)) return [];
  const out: Mail[] = [];
  for (const f of readdirSync(MAIL_DIR).filter((x) => x.endsWith('.json')).sort()) {
    if (Number(f.split('-')[0]) < after - 5_000) continue; // the file name starts with the time it was written
    try {
      const m = JSON.parse(readFileSync(join(MAIL_DIR, f), 'utf8')) as Mail;
      if (m.to === to && Date.parse(m.at) >= after - 2_000) out.push(m);
    } catch {
      /* a file still being written */
    }
  }
  return out;
}
export const mailText = (list: Mail[]) => (list.length ? list.map((m) => `« ${m.subject} »${m.params?.type ? ` [${m.params.type}]` : ` [${m.template}]`}`).join(' ; ') : 'no e-mail');
/** Waits for a mail whose notification type (or template) matches. Returns the list seen (the match may be missing). */
export async function waitMail(to: string, after: number, match: RegExp, timeoutMs = 25_000): Promise<{ all: Mail[]; found: Mail | null }> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const all = mailsOf(to, after);
    const found = all.find((m) => match.test(String(m.params?.type ?? '')) || match.test(m.template)) ?? null;
    if (found || Date.now() > end) return { all, found };
    await new Promise((r) => setTimeout(r, 500));
  }
}

/* ---------- in-app notifications ---------- */
export type Notif = { id: string; type: string; title: string; body: string; createdAt: string };
export const notifsOf = async (request: APIRequestContext, a: Account) => (await hit<Notif[]>(request, a, 'GET', '/notifications?limit=50')).data ?? [];
export const notifText = (list: Notif[]) => (list.length ? list.map((n) => `[${n.type}] ${n.title}`).join(' ; ') : 'no notification');

/* ---------- the shops of the run ---------- */
// Billing states are used up by the cases (a trial that subscribes is no longer a trial), so the file keeps a POOL of its
// own shops and each case asks for « a shop in this starting state »: one of the pool that is in that state today, else a
// new one brought there. The pool is kept in a temp file keyed by the runner's process id: a case that stays KO restarts
// the worker, not the sign-ups. `WFBIL_CACHE=<file>` is a writing aid only (same pool over several runs).
export type Shop = { tag: string; owner: Account; pages?: E2eChannel[]; agents?: { id: string; name: string }[]; products?: { id: string; name: string; price: number }[]; createdAt: number };
const RUN_CACHE = join(tmpdir(), 'djaber-wfbil-pool.json');
const DEV_CACHE = process.env.WFBIL_CACHE;
let pool: Shop[] | null = null;
function loadPool(): Shop[] {
  if (pool) return pool;
  pool = [];
  try {
    if (DEV_CACHE && existsSync(DEV_CACHE)) pool = JSON.parse(readFileSync(DEV_CACHE, 'utf8')) as Shop[];
    else if (existsSync(RUN_CACHE)) {
      const saved = JSON.parse(readFileSync(RUN_CACHE, 'utf8')) as { runner: number; pool: Shop[] };
      if (saved.runner === process.ppid) pool = saved.pool;
    }
  } catch {
    pool = [];
  }
  return pool!;
}
function savePool() {
  writeFileSync(RUN_CACHE, JSON.stringify({ runner: process.ppid, pool }));
  if (DEV_CACHE) writeFileSync(DEV_CACHE, JSON.stringify(pool, null, 1));
}
let seq = 0;
/** A new shop: owner signed up (14-day Pro trial), onboarding finished, e-mail verified. */
async function newShop(request: APIRequestContext, tag: string): Promise<Shop> {
  const owner = await shopOwner(request, `wfbil${++seq}`);
  await verifyEmail(request, owner); // connecting a page and activating an agent need a verified e-mail
  const shop: Shop = { tag, owner, createdAt: Date.now() };
  loadPool().push(shop);
  savePool();
  return shop;
}
const clean = (s: Sub) => !s.cancelAtPeriodEnd && !s.nextPlan && !s.dunningStage && !s.unpaidInvoice;

/** A plain shop still in its trial (nothing bought, nothing booked). */
export async function trialShop(request: APIRequestContext): Promise<Shop> {
  for (const s of loadPool().filter((x) => x.tag === 'plain')) if ((await subOf(request, s.owner)).status === 'trial') return s;
  return newShop(request, 'plain');
}
/** A plain shop whose trial ended: Free plan. `noPages`: one that never connected a page. `alone`: the owner only, no invitation. */
export async function freeShop(request: APIRequestContext, o: { noPages?: boolean; alone?: boolean } = {}): Promise<Shop> {
  for (const s of loadPool().filter((x) => x.tag === 'plain')) {
    const sub = await subOf(request, s.owner);
    if (!(sub.plan.slug === 'free' && sub.status === 'active' && !sub.unpaidInvoice)) continue;
    if (o.noPages && (await get<unknown[]>(request, s.owner, '/channels')).length) continue;
    if (o.alone && (sub.usage.members > 1 || ((await hit<unknown[]>(request, s.owner, 'GET', '/workspace/invitations')).data ?? []).length)) continue;
    return s;
  }
  const shop = await trialShop(request);
  await devSubscription(request, shop.owner, 'trial_end');
  expect((await subOf(request, shop.owner)).plan.slug, 'the trial ended ⇒ Free plan').toBe('free');
  return shop;
}
/** A plain shop on a paid monthly plan, paid through the fake gateway, more than 7 days before its renewal. */
export async function paidShop(request: APIRequestContext, slug: 'starter' | 'pro'): Promise<Shop> {
  for (const s of loadPool().filter((x) => x.tag === 'plain')) {
    const sub = await subOf(request, s.owner);
    if (sub.plan.slug === slug && sub.status === 'active' && sub.billingCycle === 'monthly' && clean(sub) && daysBetween(Date.now(), sub.currentPeriodEnd) > 9) return s;
  }
  const shop = await trialShop(request);
  await payPlan(request, shop.owner, slug, 'monthly');
  return shop;
}
/**
 * The shop of the AI and order cases: two Facebook pages + Instagram (fake Meta), three products, one active agent on
 * the first page, advanced stock mode (the cash journal). It stays in its trial: no case changes its plan.
 */
export async function aiShop(request: APIRequestContext, tag = 'ai'): Promise<Shop & { pages: E2eChannel[]; agents: { id: string; name: string }[]; products: { id: string; name: string; price: number }[] }> {
  const known = loadPool().find((x) => x.tag === tag);
  if (known) return known as any;
  const shop = await newShop(request, tag);
  shop.pages = await connectFakePages(request, shop.owner);
  await setStockMode(request, shop.owner, 'advanced');
  shop.products = [];
  for (const p of [
    { name: 'Robe satin', price: 4900, stock: 40 },
    { name: 'Foulard soie', price: 2400, stock: 40 },
  ])
    shop.products.push({ ...(await post<{ id: string; name: string }>(request, shop.owner, '/products', { ...p, sku: `WFBIL-${randomUUID().slice(0, 6).toUpperCase()}` })), price: p.price });
  const fb = facebookOf(shop);
  const agent: RealAgent = await activeAgent(request, shop.owner, { name: 'Vendeur facturation', channelId: fb[0]!.id });
  shop.agents = [{ id: agent.id, name: agent.name }];
  savePool();
  return shop as any;
}
/**
 * The shop of the « trial ended with too many pages and agents » cases: two Facebook pages (+ the Instagram account of
 * the first), « Vendeur ancien » active on the older page and « Vendeur récent » active on the newer one. In trial when created.
 */
export type Crowded = Shop & { pages: E2eChannel[]; agents: { id: string; name: string }[] };
export async function crowdedShop(request: APIRequestContext): Promise<Crowded> {
  const known = loadPool().find((x) => x.tag === 'crowded');
  if (known) return known as Crowded;
  const shop = await newShop(request, 'crowded');
  shop.pages = await connectFakePages(request, shop.owner);
  const fb = facebookOf(shop);
  const a1 = await activeAgent(request, shop.owner, { name: 'Vendeur ancien', channelId: fb[0]!.id });
  const a2 = await activeAgent(request, shop.owner, { name: 'Vendeur récent', channelId: fb[1]!.id });
  shop.agents = [
    { id: a1.id, name: a1.name },
    { id: a2.id, name: a2.name },
  ];
  savePool();
  return shop as Crowded;
}
/** The crowded shop on the Free plan (trial ended, or a paid plan cancelled and over): one page and one agent paused by the plan. */
export async function crowdedFree(request: APIRequestContext): Promise<Crowded> {
  const shop = await crowdedShop(request);
  let sub = await subOf(request, shop.owner);
  if (sub.status === 'trial') await devSubscription(request, shop.owner, 'trial_end');
  else if (sub.plan.slug !== 'free') {
    if (!sub.cancelAtPeriodEnd) await post(request, shop.owner, '/billing/cancel', {});
    await post(request, shop.owner, '/dev/billing/clock', { days: Math.max(1, daysBetween(Date.now(), sub.currentPeriodEnd) + 2) });
  }
  sub = await subOf(request, shop.owner);
  expect(sub.plan.slug, 'the crowded shop is on the Free plan').toBe('free');
  return shop;
}
/** The Facebook pages of a shop, oldest first (« Boutique Démo 1 », « Boutique Démo 2 »). */
export const facebookOf = (shop: { pages?: E2eChannel[] }) => (shop.pages ?? []).filter((c) => c.platform === 'facebook').sort((x, y) => x.name.localeCompare(y.name));

/** The Facebook page the shop's active AI agent answers on, and a Facebook page no active agent answers on. */
export async function agentPages(request: APIRequestContext, shop: Shop): Promise<{ withAgent: E2eChannel; without: E2eChannel }> {
  const agents = await get<{ status: string; channels?: { id: string }[] }[]>(request, shop.owner, '/agents');
  const ids = new Set(agents.filter((x) => x.status === 'active').flatMap((x) => (x.channels ?? []).map((c) => c.id)));
  const fb = facebookOf(shop);
  return { withAgent: fb.find((c) => ids.has(c.id)) ?? fb[0]!, without: fb.find((c) => !ids.has(c.id)) ?? fb[1]! };
}

/* ---------- screens ---------- */
/** Opens a screen and waits for its ready element (first hits are slow on the shared machine). */
export async function openScreen(page: Page, url: string, ready: string, timeout = 120_000) {
  await expect(async () => {
    await page.goto(url, { timeout: 60_000 });
    await expect(page.locator(ready).first()).toBeVisible({ timeout: 30_000 });
  }).toPass({ timeout });
}
export const openBilling = (page: Page, query = '') => openScreen(page, `/fr/settings/billing${query}`, '[data-testid="plan-cards"]');
export const openCredits = (page: Page, query = '') => openScreen(page, `/fr/settings/credits${query}`, '[data-testid="credits-tiles"]');
/** The text of a banner of the app shell (« Plan expiré », « Facture impayée », « Crédits épuisés »…), '' when absent. */
export const shellBanner = async (page: Page, id: string) => ((await page.locator(`[data-shell-banner="${id}"]`).first().innerText({ timeout: 2_000 }).catch(() => '')) || '').replace(/\s+/g, ' ').trim();
export const allBanners = async (page: Page) => (await page.locator('[data-shell-banner], [data-banner]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-shell-banner') ?? e.getAttribute('data-banner')}: ${(e as HTMLElement).innerText.replace(/\s+/g, ' ').trim()}`))).join(' | ') || 'no banner';
export const textOf = async (page: Page, selector: string, max = 500) => ((await page.locator(selector).first().innerText({ timeout: 5_000 }).catch(() => '')) || '').replace(/\s+/g, ' ').trim().slice(0, max);

/* ---------- orders and their online payment link ---------- */
export type Order = { id: string; number: string; status: string; version: number; total: number; amountPaid: number; remaining: number; paymentStatus: string; conversationId: string | null; actions: { key: string; enabled: boolean; reasonCode?: string }[]; payments: { amount: number; method: string; reference: string | null; note: string | null }[]; history: { field: string; from: string | null; to: string | null; actor: { type: string; name: string } }[]; paymentLink: { status: string; url: string | null; amount: number } | null };
let phoneSeq = Math.floor(Math.random() * 9e6);
/** A manual order of one product, home delivery to Alger (fee from the grid). `extra` overrides fields of `POST /orders`. */
export async function mkOrder(request: APIRequestContext, a: Account, productId: string, extra: Json = {}): Promise<Order> {
  const communes = await request.get(`${API}/geo/wilayas/16/communes`);
  const communeId = ((await communes.json()) as { data: { id: number }[] }).data[0]!.id;
  const phone = `05${String(50_000_000 + (++phoneSeq % 49_000_000)).padStart(8, '0')}`;
  const body: Json = { client: { name: 'Amina Belkacem', phone }, items: [{ productId, quantity: 1 }], delivery: { wilayaId: 16, communeId, isStopdesk: false, address: 'Cité 500 logements, bât. 12, n° 4' }, paymentMethod: 'cash', status: 'new', ...extra };
  if (extra.delivery === null) delete body.delivery;
  return post<Order>(request, a, '/orders', body, true);
}
export const orderOf = (request: APIRequestContext, a: Account, id: string) => get<Order>(request, a, `/orders/${id}`);
export const payText = (o: Order) => `order ${o.number}: total ${da(o.total)}, paid ${da(o.amountPaid)}, payment status ${o.paymentStatus}`;
export const historyText = (o: Order) => o.history.filter((h) => h.field === 'paymentStatus').reverse().map((h) => `${h.from} → ${h.to} (${h.actor.name})`).join(' ; ') || 'no payment line in the history';
export type Link = { id: string; amount: number; status: string; url: string | null; expiresAt: string | null; sentToCustomer: boolean };
/** `POST /orders/:id/payment-link` — the raw answer. */
export const createLink = (request: APIRequestContext, a: Account, orderId: string, send = false) => hit<Link>(request, a, 'POST', `/orders/${orderId}/payment-link`, { send });
/** The latest link of the order once the worker made the checkout (status « créé » with its URL), or once it left that state. */
export async function waitLink(request: APIRequestContext, a: Account, orderId: string, want: (l: Link) => boolean = (l) => l.status !== 'creating', timeoutMs = 45_000): Promise<Link> {
  const end = Date.now() + timeoutMs;
  let l = await get<Link>(request, a, `/orders/${orderId}/payment-link`);
  while (!(l && want(l)) && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 500));
    l = await get<Link>(request, a, `/orders/${orderId}/payment-link`);
  }
  return l;
}
export type CashRow = { id: string; type: string; amount: number; method: string; description: string | null; reference?: string | null; category?: string | null };
/** The rows of the cash journal that name an order number. */
export async function cashOf(request: APIRequestContext, a: Account, orderNumber: string): Promise<CashRow[]> {
  const r = await hit<CashRow[]>(request, a, 'GET', '/cash?pageSize=200');
  return (r.data ?? []).filter((c) => JSON.stringify(c).includes(orderNumber));
}
export const cashText = (rows: CashRow[]) => (rows.length ? rows.map((c) => `${c.type} ${da(c.amount)} ${c.method} « ${c.description ?? ''} »`).join(' ; ') : 'no cash row');
export const sameDay = (a: string | number | Date, b: string | number | Date) => Math.abs(new Date(a).getTime() - new Date(b).getTime()) < 36 * 3600_000;
/** `iso` + n months (the same day of the month). */
export const plusMonths = (iso: string, n: number) => {
  const d = new Date(iso);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString();
};
