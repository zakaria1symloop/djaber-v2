// Helpers of the « admin-billing » workflow cases (admin-billing.spec.ts): the platform admin's billing desk —
// /admin/plans, /admin/subscriptions, /admin/credits — and what each action changes for the shop owner.
//
// What this file adds to `support/billing.ts` (imported, never copied):
//   · the platform admins of the run, one per role (super_admin, finance, support, read), made when a case first asks;
//   · API calls as a platform admin that never throw on a refusal (status, code, French message, fields, replay header);
//   · the shops of the run, named « QA adm … », asked for by their STARTING STATE (trial, free, starter, pro);
//   · the QA catalogue: plans `qa-adm-…`, packs `qa-adm-pack-…`, promo codes `QAADM…` and their removal;
//   · what the platform reads afterwards (subscription row, invoices, credit ledger with its reasons, audit log);
//   · the three screens (openers, card / row menus) and the text and layout checks (raw codes, Arabic RTL).
//
// A case that fails restarts the Playwright worker: the accounts and the catalogue of the RUN are kept in a file of the OS
// temp folder keyed by the runner's process id (sign-ups are limited to 20 an hour, an admin costs one 2FA window).
// `WFADM_REUSE=1` keeps them between runs too (only while writing cases).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type APIRequestContext, type Browser, type Locator, type Page } from '@playwright/test';
import { API, totp, type Account } from '../../e2e/support/m1';
import { verifyEmail } from '../../e2e/support/m3-channels';
import { shopOwner } from '../../e2e/support/m5-orders';
import { devSubscription } from '../../e2e/support/m9';
import { platformAdmin, type PlatformRole } from '../../e2e/support/m10-help';
import { loginAdmin, type ModAdmin } from '../../e2e/support/m10-mod';
import { daysBetween, hit, notifsOf, openScreen, payPlan, said, subOf, type Answer, type Notif, type Sub } from './billing';
import { until } from './kit';

type Json = Record<string, any>;
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
const SESSION_FILE = join(tmpdir(), 'djaber-wfadmbil-session.json');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const window30 = () => Math.floor(Date.now() / 30_000);

/** A reason the dialogs accept (10 characters at least), told apart in the audit log by the case id. */
export const why = (caseId: string, what = 'contrôle du parcours') => `QA adm ${caseId} : ${what}`;

/* ---------- what the run keeps ---------- */
export type Adm = ModAdmin;
export type Shop = { owner: Account; id: string; name: string; createdAt: number };
type Kept = { runner: number; createdAt: number; admins: Partial<Record<PlatformRole, Adm>>; shops: Shop[]; plans: string[]; packs: string[]; promos: string[] };
let kept: Kept | null = null;

function load(): Kept {
  if (kept) return kept;
  try {
    if (existsSync(SESSION_FILE)) {
      const s = JSON.parse(readFileSync(SESSION_FILE, 'utf8')) as Kept;
      if (s.runner === process.ppid || (process.env.WFADM_REUSE === '1' && Date.now() - s.createdAt < 5 * 3600_000)) kept = { ...s, runner: process.ppid };
    }
  } catch {
    kept = null; // unreadable: a new session
  }
  kept ??= { runner: process.ppid, createdAt: Date.now(), admins: {}, shops: [], plans: [], packs: [], promos: [] };
  return kept;
}
/** Written after every case: tokens, the last 2FA window used and the catalogue made must survive a worker restart. */
export function keep() {
  if (kept) writeFileSync(SESSION_FILE, JSON.stringify(kept, null, 1));
}

/* ---------- platform admins ---------- */
/** `POST /auth/login` then the 2FA step with a code of a 30 s window this account has not used yet. */
async function adminLogin(request: APIRequestContext, a: Adm) {
  const step = async () => {
    const login = await request.post(`${API}/auth/login`, { data: { email: a.email, password: a.password } });
    if (!login.ok()) throw new Error(`login ${a.email} → ${login.status()} ${await login.text()}`);
    const { mfaToken } = ((await login.json()) as { data: { mfaToken?: string } }).data;
    if (!mfaToken) throw new Error(`login ${a.email}: no 2FA step`);
    while (window30() <= a.usedWindow || 30_000 - (Date.now() % 30_000) < 4_000) await sleep(1_000);
    a.usedWindow = window30();
    return request.post(`${API}/auth/2fa/verify`, { data: { mfaToken, code: totp(a.secret) } });
  };
  let verify = await step();
  if (!verify.ok()) verify = await step(); // the code of that window was used by a worker that stopped before saving
  if (!verify.ok()) throw new Error(`2FA ${a.email} → ${verify.status()} ${await verify.text()}`);
  a.accessToken = ((await verify.json()) as { data: { accessToken: string } }).data.accessToken;
  keep();
}

/** The platform admin of a role for this run (account → 2FA → role → login). Made once, when a case first needs it. */
export async function admin(request: APIRequestContext, role: PlatformRole): Promise<Adm> {
  const s = load();
  const known = s.admins[role];
  if (known) return known;
  const a = await platformAdmin(request, role, 'wfadm');
  const made: Adm = { ...a, usedWindow: window30() };
  s.admins[role] = made;
  keep();
  return made;
}

/** One API answer: never throws on a refusal. `fields` = the form fields refused, `replayed` = `Idempotent-Replayed: true`. */
export type Res<T = any> = Answer<T> & { fields: Record<string, string> | null; details: Json | null; replayed: boolean; warnings: { code: string; params?: Json }[] };

/** One API call as a platform admin (French messages). `key` = the `Idempotency-Key` to send. */
export async function adm<T = any>(request: APIRequestContext, a: Adm, method: Method, path: string, data?: unknown, o: { key?: string } = {}): Promise<Res<T>> {
  const send = () =>
    request.fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${a.accessToken}`, 'Accept-Language': 'fr', ...(o.key ? { 'Idempotency-Key': o.key } : {}) },
      ...(data === undefined ? {} : { data }),
      timeout: 90_000,
    });
  let res = await send();
  if (res.status() === 401) {
    await adminLogin(request, a);
    res = await send();
  }
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null; // a file (PDF)
  }
  const e = body?.error;
  return {
    status: res.status(),
    code: e?.code ?? null,
    message: e?.message ?? null,
    params: e?.params ?? null,
    fields: e?.fields ?? null,
    details: e?.details ?? null,
    data: body?.data ?? null,
    meta: body?.meta ?? null,
    replayed: res.headers()['idempotent-replayed'] === 'true',
    warnings: (body?.meta?.warnings as Res['warnings'] | undefined) ?? [],
  };
}
/** The same, but a refusal stops the case with the server's answer (set-up steps). */
export async function admOk<T = any>(request: APIRequestContext, a: Adm, method: Method, path: string, data?: unknown): Promise<T> {
  const r = await adm<T>(request, a, method, path, data);
  expect(r.status, `${method} ${path}: ${told(r)}`).toBeLessThan(300);
  return r.data;
}
/** `422 VALIDATION_ERROR « … » fields {amount: validation.range}` — one short text for the « seen » line. */
export const told = (r: Res) => `${said(r)}${r.fields && Object.keys(r.fields).length ? ` fields ${JSON.stringify(r.fields)}` : ''}${r.warnings.length ? ` warnings ${JSON.stringify(r.warnings)}` : ''}${r.replayed ? ' (Idempotent-Replayed)' : ''}`;

/* ---------- the shops of the run ---------- */
let seq = 0;
/** A new shop: owner signed up (14-day Pro trial), onboarding finished, e-mail verified, named « QA adm … ». */
export async function newShop(request: APIRequestContext): Promise<Shop> {
  const owner = await shopOwner(request, `wfadm${++seq}`);
  await verifyEmail(request, owner);
  const name = `QA adm ${Date.now().toString(36).slice(-5)}${seq}`;
  const r = await hit(request, owner, 'PATCH', '/workspace', { name });
  expect(r.status, `name the shop: ${said(r)}`).toBeLessThan(300);
  const shop: Shop = { owner, id: owner.workspaceId!, name, createdAt: Date.now() };
  load().shops.push(shop);
  keep();
  return shop;
}
const clean = (s: Sub) => !s.cancelAtPeriodEnd && !s.nextPlan && !s.dunningStage && !s.unpaidInvoice;
const listPrice = (s: Sub) => !s.nextPayment || s.nextPayment.amount === s.plan.priceMonthly;
export type Start = 'trial' | 'free' | 'starter' | 'pro';
const isIn = (s: Sub, start: Start) =>
  start === 'trial'
    ? s.status === 'trial' && s.plan.slug === 'pro' && clean(s)
    : start === 'free'
      ? s.plan.slug === 'free' && s.status === 'active' && clean(s)
      : s.plan.slug === start && s.status === 'active' && s.billingCycle === 'monthly' && clean(s) && listPrice(s) && daysBetween(Date.now(), s.currentPeriodEnd) > 9;

/**
 * A shop of this file in a starting state, nothing booked on it: `trial` (14-day Pro trial), `free` (trial ended),
 * `starter` / `pro` (monthly, paid through the fake gateway, more than 9 days before its renewal). One of the run that
 * is in that state today, else one brought there, else a new one. `fresh`: always a new shop (its history is empty).
 */
export async function shopIn(request: APIRequestContext, start: Start, o: { fresh?: boolean; not?: Shop[] } = {}): Promise<Shop> {
  const others = o.fresh ? [] : load().shops.filter((x) => !(o.not ?? []).some((n) => n.id === x.id));
  const states: [Shop, Sub][] = [];
  for (const s of others) states.push([s, await subOf(request, s.owner)]);
  const ready = states.find(([, sub]) => isIn(sub, start));
  if (ready) return ready[0];
  // the cheapest way there: a trial shop for everything, a Free one for a paid plan
  const base = states.find(([, sub]) => isIn(sub, 'trial'))?.[0] ?? (start === 'starter' || start === 'pro' ? states.find(([, sub]) => isIn(sub, 'free'))?.[0] : undefined) ?? (await newShop(request));
  if (start === 'free') {
    await devSubscription(request, base.owner, 'trial_end');
    expect((await subOf(request, base.owner)).plan.slug, 'the trial ended ⇒ Free plan').toBe('free');
  }
  if (start === 'starter' || start === 'pro') await payPlan(request, base.owner, start, 'monthly');
  return base;
}

/* ---------- what the platform reads ---------- */
export type Action = { key: string; enabled: boolean; reasonCode?: string; reasonParams?: Json; primary?: boolean };
export type AdmSub = {
  id: string;
  workspace: { id: string; name: string };
  plan: { id: string; slug: string; name: string };
  status: string;
  dunningStage: string | null;
  cycle: string;
  provider: string;
  appliedPrice: number;
  nextAmount: number;
  nextPlan: { id: string; slug: string; name: string } | null;
  nextCycle: string | null;
  discountPct: number | null;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  trialEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
  endedAt: string | null;
  lastPayment: { method: string | null; label: string | null; at: string | null } | null;
  unpaidInvoice: { id: string; number: string; amount: number; remaining: number; dueAt: string | null } | null;
  actions: Action[];
};
/** The current subscription of a shop as the billing desk shows it (`null`: none current). */
export const admSub = async (request: APIRequestContext, a: Adm, shop: Shop) => admOk<AdmSub | null>(request, a, 'GET', `/admin/workspaces/${shop.id}/subscription`);
export const admSubText = (s: AdmSub | null) =>
  s
    ? `desk row: plan ${s.plan.slug}, ${s.status}${s.dunningStage ? ` (${s.dunningStage})` : ''}, ${s.cycle}, by ${s.provider}, applied ${s.appliedPrice} DA, next payment ${s.nextAmount} DA, period → ${s.currentPeriodEnd.slice(0, 10)}${s.cancelAtPeriodEnd ? ', cancel at period end' : ''}${s.nextPlan ? `, next plan ${s.nextPlan.slug}` : ''}${s.nextCycle ? `, next cycle ${s.nextCycle}` : ''}${s.unpaidInvoice ? `, unpaid ${s.unpaidInvoice.number} left ${s.unpaidInvoice.remaining} DA` : ''}; actions ${s.actions.map((x) => `${x.key}${x.enabled ? '' : `✗${x.reasonCode ? `(${x.reasonCode})` : ''}`}`).join(' ')}`
    : 'desk row: no current subscription';
/** The rows of « Abonnements » for a search and filters (`planSlug=free&status=active`…). */
export const admSubs = async (request: APIRequestContext, a: Adm, query: string) => (await adm<AdmSub[]>(request, a, 'GET', `/admin/subscriptions?pageSize=100&${query}`)).data ?? [];

export type AdmInvoice = { id: string; number: string; kind: string; status: string; amount: number; remaining: number; method: string | null; paidAt: string | null; date: string; label: string; lines?: { label: string; amount: number }[]; workspace: { id: string; name: string }; actions: Action[] };
export const admInvoices = async (request: APIRequestContext, a: Adm, shop: Shop, query = '') => (await adm<AdmInvoice[]>(request, a, 'GET', `/admin/invoices?workspaceId=${shop.id}&pageSize=100${query}`)).data ?? [];
export const admInvText = (list: AdmInvoice[]) => (list.length ? list.map((i) => `${i.number} ${i.kind} ${i.status} ${i.amount} DA${i.remaining && i.remaining !== i.amount ? ` (left ${i.remaining})` : ''}${i.method ? ` by ${i.method}` : ''}`).join(' ; ') : 'no invoice');

export type AdmPayment = { id: string; workspace: { id: string; name: string }; invoice: { id: string; number: string } | null; amount: number; status: string; provider: string; method: string | null; reference: string | null; recordedBy: { name?: string; email?: string } | null; paidAt: string | null; createdAt: string };
/** « Paiements manuels » searched by a reference, an invoice number or a shop. */
export const admPayments = async (request: APIRequestContext, a: Adm, q: string) => (await adm<AdmPayment[]>(request, a, 'GET', `/admin/payments?pageSize=100&q=${encodeURIComponent(q)}`)).data ?? [];
export const admPayText = (list: AdmPayment[]) => (list.length ? list.map((p) => `${p.amount} DA ${p.method ?? p.provider} ref « ${p.reference ?? ''} » on ${p.invoice?.number ?? '—'} (${p.status})`).join(' ; ') : 'no manual payment');

export type CreditRow = { id: string; at: string; action: string; kind: string; bucket: string; credits: number; balanceAfter: number; reason: string | null; grantedBy: string | null };
/** The credit ledger of a shop as the platform reads it — with the reason of each line (`plan_change:<slug>`, `promo:<CODE>`, `admin:…`). */
export const admLedger = async (request: APIRequestContext, a: Adm, shop: Shop) => (await adm<CreditRow[]>(request, a, 'GET', `/admin/workspaces/${shop.id}/credits?pageSize=50`)).data ?? [];
export const admLedText = (rows: CreditRow[], after = 0) => {
  const list = rows.filter((r) => Date.parse(r.at) >= after - 2_000);
  return list.length ? list.map((r) => `${r.action} ${r.credits > 0 ? '+' : ''}${r.credits} (${r.bucket}) « ${r.reason ?? ''} »`).join(' ; ') : 'no line';
};

export type Audit = { id: string; at: string; actor: { type: string; id: string | null; name: string; role: string | null }; action: string; target: { entity: string; id: string | null; label: string; workspace?: { id: string; name: string } }; reason: string | null; before: Json | null; after: Json | null };
/** Audit lines of the last 24 h, newest first, for a shop and / or an action (`plan.update`, `invoice.mark_paid`…). */
export async function auditOf(request: APIRequestContext, reader: Adm, q: { workspaceId?: string; action?: string; entity?: string; q?: string }): Promise<Audit[]> {
  const p = new URLSearchParams({ period: '24h', pageSize: '50' });
  for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
  return (await adm<Audit[]>(request, reader, 'GET', `/admin/audit-logs?${p}`)).data ?? [];
}
/** Waits for the audit line of an action written since `after`; `null` when none came (the case then says so). */
export async function auditLine(request: APIRequestContext, reader: Adm, q: Parameters<typeof auditOf>[2], after: number, ok: (r: Audit) => boolean = () => true, timeoutMs = 15_000): Promise<Audit | null> {
  const find = async () => (await auditOf(request, reader, q)).find((r) => Date.parse(r.at) >= after - 2_000 && ok(r)) ?? null;
  return until(find, (r) => !!r, { timeoutMs, everyMs: 700 });
}
export const auditText = (r: Audit | null) => (r ? `audit ${r.action} by ${r.actor.role ?? r.actor.type} on ${r.target.entity} « ${r.target.label} » reason « ${r.reason ?? ''} » before ${JSON.stringify(r.before)} after ${JSON.stringify(r.after)}`.slice(0, 600) : 'NO audit line');
/** Audit lines of a shop since `after` (to prove that nothing was written). */
export const auditSince = async (request: APIRequestContext, reader: Adm, shop: Shop, after: number) => (await auditOf(request, reader, { workspaceId: shop.id })).filter((r) => Date.parse(r.at) >= after);

/* ---------- what the owner is told ---------- */
/** In-app notifications of the owner written since `after`, newest first. */
export const noticesSince = async (request: APIRequestContext, shop: Shop, after: number) => (await notifsOf(request, shop.owner)).filter((n) => Date.parse(n.createdAt) >= after - 2_000);
/** Waits for a notification of the owner whose title or body matches; `null` when none came. */
export async function noticeSaying(request: APIRequestContext, shop: Shop, after: number, about: RegExp, timeoutMs = 20_000): Promise<Notif | null> {
  const find = async () => (await noticesSince(request, shop, after)).find((n) => about.test(`${n.title} ${n.body}`)) ?? null;
  return until(find, (n) => !!n, { timeoutMs, everyMs: 700 });
}
export const noticeLine = (n: Notif | null) => (n ? `notification [${n.type}] « ${n.title} » ${n.body.replace(/\s+/g, ' ').slice(0, 220)}` : 'NO notification');

/* ---------- the QA catalogue: plans, packs, promo codes ---------- */
let n = 0;
/** Short unique tag (letters and digits) for slugs, codes and names. */
export const tag = () => `${Date.now().toString(36).slice(-5)}${(n++).toString(36)}`;

export type Plan = { id: string; slug: string; name: string; version: number; priceMonthly: number; priceYearly: number; isActive: boolean; isVisible: boolean; isFeatured?: boolean; archivedAt: string | null; subscribers: number; actions: Action[] } & Json;
/** The body of a QA plan: private (not on the pricing page), 2 500 DA a month, small limits. */
export const planBody = (over: Json = {}): Json => {
  const t = tag();
  return { slug: `qa-adm-${t}`, name: { fr: `QA adm plan ${t}` }, priceMonthly: 2500, priceYearly: 25000, maxPages: 2, maxAgents: 2, maxProducts: 50, maxConversationsPerMonth: 500, maxMembers: 3, monthlyCredits: 800, isActive: true, isVisible: false, isFeatured: false, reason: 'QA adm : plan de test du contrôle', ...over };
};
/** A QA plan made through the API (set-up). The case that checks the creation itself uses the dialog. */
export async function mkPlan(request: APIRequestContext, a: Adm, over: Json = {}): Promise<Plan> {
  const p = await admOk<Plan>(request, a, 'POST', '/admin/plans', planBody(over));
  remember('plans', p.id);
  return p;
}
export const plansAdm = async (request: APIRequestContext, a: Adm) => (await adm<Plan[]>(request, a, 'GET', '/admin/plans')).data ?? [];
export const planAdm = async (request: APIRequestContext, a: Adm, id: string) => (await adm<Plan>(request, a, 'GET', `/admin/plans/${id}`)).data;
export const planBySlugAdm = async (request: APIRequestContext, a: Adm, slug: string) => (await plansAdm(request, a)).find((p) => p.slug === slug) ?? null;
export const planText = (p: Plan | null) => (p ? `plan ${p.slug} v${p.version}: ${p.priceMonthly} / ${p.priceYearly} DA, ${p.isVisible ? 'visible' : 'private'}${p.isFeatured ? ', featured' : ''}${p.archivedAt ? ', ARCHIVED' : ''}, ${p.subscribers} subscriber(s); actions ${p.actions.map((x) => `${x.key}${x.enabled ? '' : `✗${x.reasonCode ? `(${x.reasonCode})` : ''}`}`).join(' ')}` : 'plan: not in the admin list');
/** The plans a shop owner is offered (`GET /plans`, the pricing page and « Plan & facturation »). */
export const publicPlans = async (request: APIRequestContext) => ((await (await request.get(`${API}/plans`, { headers: { 'Accept-Language': 'fr' } })).json()) as { data: (Json & { id: string; slug: string; name: string })[] }).data;
/** The packs a shop owner is offered on the web (`GET /credit-packs`). */
export const publicPacks = async (request: APIRequestContext) => ((await (await request.get(`${API}/credit-packs`, { headers: { 'Accept-Language': 'fr' } })).json()) as { data: { id: string; slug: string; name: string; credits: number; priceWebDzd: number }[] }).data;

/** A shop put on a plan by the platform (`POST /admin/subscriptions`, by hand, no invoice). The shop must be on Free. */
export async function putOnPlan(request: APIRequestContext, a: Adm, shop: Shop, plan: { id: string }, over: Json = {}): Promise<AdmSub> {
  return admOk<AdmSub>(request, a, 'POST', '/admin/subscriptions', { workspaceId: shop.id, planId: plan.id, cycle: 'monthly', startsAt: new Date().toISOString(), provider: 'manual', reason: 'QA adm : abonnement de test du contrôle', ...over });
}
/** Hands a shop back on Free whatever it is on (« Résilier immédiatement »), so the next case finds it in a known state. */
export async function toFree(request: APIRequestContext, a: Adm, shop: Shop) {
  const s = (await adm<AdmSub | null>(request, a, 'GET', `/admin/workspaces/${shop.id}/subscription`)).data;
  if (s && s.plan.slug !== 'free') await adm(request, a, 'POST', `/admin/subscriptions/${s.id}/cancel-now`, { reason: 'QA adm : fin du cas, retour au plan gratuit' });
}

export type Pack = { id: string; slug: string; name: string; credits: number; priceWebDzd: number; isActive: boolean; visibleWeb: boolean; visibleMobile: boolean; purchases: number; sales30d: number; actions: Action[] } & Json;
export const packBody = (over: Json = {}): Json => {
  const t = tag();
  return { slug: `qa-adm-pack-${t}`, name: { fr: `QA adm pack ${t}` }, credits: 700, priceWebDzd: 650, isActive: true, visibleWeb: true, visibleMobile: false, isFeatured: false, reason: 'QA adm : pack de test du contrôle', ...over };
};
export async function mkPack(request: APIRequestContext, a: Adm, over: Json = {}): Promise<Pack> {
  const p = await admOk<Pack>(request, a, 'POST', '/admin/credit-packs', packBody(over));
  remember('packs', p.id);
  return p;
}
export const packsAdm = async (request: APIRequestContext, a: Adm) => (await adm<Pack[]>(request, a, 'GET', '/admin/credit-packs')).data ?? [];
export const packAdm = async (request: APIRequestContext, a: Adm, id: string) => (await packsAdm(request, a)).find((p) => p.id === id) ?? null;
export const packText = (p: Pack | null) => (p ? `pack ${p.slug}: ${p.credits} credits = ${p.priceWebDzd} DA, ${p.isActive ? 'active' : 'INACTIVE'}${p.visibleWeb ? ', web' : ''}, ${p.purchases} purchase(s); actions ${p.actions.map((x) => `${x.key}${x.enabled ? '' : `✗${x.reasonCode ? `(${x.reasonCode})` : ''}`}`).join(' ')}` : 'pack: not in the admin list');

export type Promo = { id: string; code: string; kind: string; value: number; periods: number | null; planSlugs: string[]; target: string; maxUses: number | null; perWorkspaceLimit: number; validFrom: string | null; validTo: string | null; isActive: boolean; uses: number; state: 'active' | 'used' | 'expired' | 'inactive' } & Json;
export const promoBody = (over: Json = {}): Json => ({ code: `QAADM${tag().toUpperCase()}`, kind: 'percent_discount', value: 30, planSlugs: [], target: 'all', perWorkspaceLimit: 1, notes: 'QA adm : code de test du contrôle', ...over });
export async function mkPromo(request: APIRequestContext, a: Adm, over: Json = {}): Promise<Promo> {
  const p = await admOk<Promo>(request, a, 'POST', '/admin/promo-codes', promoBody(over));
  remember('promos', p.id);
  return p;
}
export const promoAdm = async (request: APIRequestContext, a: Adm, code: string) => ((await adm<Promo[]>(request, a, 'GET', `/admin/promo-codes?pageSize=100&q=${encodeURIComponent(code)}`)).data ?? []).find((p) => p.code === code) ?? null;
export const promoText = (p: Promo | null) => (p ? `code ${p.code}: ${p.kind} ${p.value}${p.periods ? ` × ${p.periods} period(s)` : ''}, plans [${p.planSlugs.join(', ')}], ${p.uses}/${p.maxUses ?? '∞'} use(s), ${p.perWorkspaceLimit} per shop, state ${p.state}` : 'code: not in the admin list');
/** `YYYY-MM-DD` of today ± n days in Africa/Algiers (the day inputs and the day fields of the API). */
export const dayPlus = (days: number) => new Date(Date.now() + days * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Africa/Algiers' });

function remember(kind: 'plans' | 'packs' | 'promos', id: string) {
  load()[kind].push(id);
  keep();
}
/** Removes a QA plan: every shop still on it goes back to Free, then it is deleted (the server archives one that has a history). */
export async function retirePlan(request: APIRequestContext, a: Adm, id: string | undefined) {
  if (!id) return;
  const p = (await adm<Plan>(request, a, 'GET', `/admin/plans/${id}`)).data;
  if (p) {
    for (const s of await admSubs(request, a, `planSlug=${p.slug}`)) if (!s.endedAt) await adm(request, a, 'POST', `/admin/subscriptions/${s.id}/cancel-now`, { reason: 'QA adm : fin du cas, plan de test retiré' });
    await adm(request, a, 'DELETE', `/admin/plans/${id}`, { reason: 'QA adm : fin du cas, plan de test retiré' });
  }
  const s = load();
  s.plans = s.plans.filter((x) => x !== id);
  keep();
}
/** Removes a QA pack: deleted when never bought, else taken off sale (a bought pack is never deleted). */
export async function retirePack(request: APIRequestContext, a: Adm, id: string | undefined) {
  if (!id) return;
  const del = await adm(request, a, 'DELETE', `/admin/credit-packs/${id}`);
  if (del.status === 409) await adm(request, a, 'PATCH', `/admin/credit-packs/${id}`, { isActive: false, visibleWeb: false, visibleMobile: false, reason: 'QA adm : fin du cas, pack de test retiré' });
  const s = load();
  s.packs = s.packs.filter((x) => x !== id);
  keep();
}
export async function retirePromo(request: APIRequestContext, a: Adm, id: string | undefined) {
  if (!id) return;
  await adm(request, a, 'POST', `/admin/promo-codes/${id}/deactivate`, {});
  const s = load();
  s.promos = s.promos.filter((x) => x !== id);
  keep();
}
/**
 * Nothing of QA stays on sale: every plan `qa-adm-…` not archived, every pack `qa-adm-pack-…` still active and every
 * code `QAADM…` still active — those of this run and those a stopped run left. Called before the first case and after
 * the last one (no case is running then).
 */
export async function sweepCatalogue(request: APIRequestContext, a: Adm) {
  for (const p of await plansAdm(request, a)) if (p.slug.startsWith('qa-adm-') && !p.archivedAt) await retirePlan(request, a, p.id);
  for (const p of await packsAdm(request, a)) if (p.slug.startsWith('qa-adm-pack-') && (p.isActive || p.purchases === 0)) await retirePack(request, a, p.id);
  for (const p of (await adm<Promo[]>(request, a, 'GET', '/admin/promo-codes?pageSize=100&q=QAADM&state=active')).data ?? []) if (p.code.startsWith('QAADM')) await retirePromo(request, a, p.id);
}

/* ---------- the three screens ---------- */
const adminPages = new Map<string, Page>();
/** One signed-in browser page per platform admin for the whole file (password, then the 2FA code of a window not used yet). */
export async function adminPage(browser: Browser, a: Adm): Promise<Page> {
  const known = adminPages.get(a.email);
  if (known && !known.isClosed()) return known;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-DZ', timezoneId: 'Africa/Algiers', baseURL: 'http://localhost:3010' });
  const page = await context.newPage();
  try {
    await loginAdmin(page, a, '/fr/admin');
  } catch {
    a.usedWindow = window30(); // the code of this window was refused (used by a worker that stopped before saving)
    await loginAdmin(page, a, '/fr/admin');
  }
  keep();
  adminPages.set(a.email, page);
  return page;
}
const LISTS = '[data-testid="subs-list"], [data-testid="invoices-list"], [data-testid="payments-list"], [data-testid="packs-list"], [data-testid="list-empty"]';
export const openPlans = (page: Page, query = '', locale = 'fr') => openScreen(page, `/${locale}/admin/plans${query}`, '[data-testid="plan-cards"]');
/** « Abonnements & factures »: `query` carries the tab, the search and the filters (`?tab=invoices&status=unpaid&q=…`). */
export const openSubs = (page: Page, query = '', locale = 'fr') => openScreen(page, `/${locale}/admin/subscriptions${query}`, LISTS);
export const openDesk = (page: Page, query = '', locale = 'fr') => openScreen(page, `/${locale}/admin/credits${query}`, '[data-testid="packs-panel"]');
/** The row of a shop in « Abonnements », searched by the owner's e-mail (unique), found by the shop's name. */
export async function subRowOf(page: Page, shop: Shop, extra = ''): Promise<Locator> {
  await openSubs(page, `?q=${encodeURIComponent(shop.owner.email)}${extra}`);
  const row = page.getByRole('row', { name: new RegExp(esc(shop.name)) });
  await expect(row, `the row of ${shop.name} in « Abonnements »`).toBeVisible({ timeout: 30_000 });
  return row;
}
export const planCard = (page: Page, slug: string) => page.getByTestId('plan-cards').locator(`[data-plan="${slug}"]`);
export const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export type MenuItem = { name: string; disabled: boolean };
/** Opens the « Actions » menu of a card or a row and reads its items (name, greyed or not). The menu stays open. */
export async function openMenu(page: Page, holder: Locator): Promise<MenuItem[]> {
  await holder.getByRole('button', { name: 'Actions' }).click();
  await expect(page.getByRole('menuitem').first()).toBeVisible({ timeout: 10_000 });
  return page.getByRole('menuitem').evaluateAll((els) => els.map((e) => ({ name: (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim(), disabled: e.hasAttribute('data-disabled') || e.getAttribute('aria-disabled') === 'true' })));
}
export const menuText = (items: MenuItem[]) => items.map((i) => `${i.name}${i.disabled ? ' [greyed]' : ''}`).join(' · ') || 'empty menu';
/** Opens the menu and clicks one item. */
export async function pick(page: Page, holder: Locator, item: string | RegExp): Promise<MenuItem[]> {
  const items = await openMenu(page, holder);
  await page.getByRole('menuitem', { name: item }).click();
  return items;
}
/** Whether a card or a row has an « Actions » button at all (a read-only role has none, or a menu without write items). */
export const hasMenu = async (holder: Locator) => (await holder.getByRole('button', { name: 'Actions' }).count()) > 0;
export const closeMenu = (page: Page) => page.keyboard.press('Escape');
/** The text of the open dialog, one line. */
export const dialogText = async (page: Page, max = 900) => ((await page.getByRole('dialog').last().innerText({ timeout: 5_000 }).catch(() => '')) || '').replace(/\s+/g, ' ').trim().slice(0, max);
/** The alerts shown inside the open dialog (form alert and field errors), one line. */
export const dialogAlerts = async (page: Page) => (await page.getByRole('dialog').last().locator('[role="alert"], [aria-invalid="true"] ~ p, [data-field-error]').allInnerTexts().catch(() => [] as string[])).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ');
export const cancelDialog = async (page: Page) => {
  const dlg = page.getByRole('dialog').last();
  if (await dlg.isVisible().catch(() => false)) await dlg.getByRole('button', { name: /^(Annuler|Fermer)$/ }).first().click().catch(() => page.keyboard.press('Escape'));
};
/** The toasts on screen, one line (`Plan archivé : masqué, abonnés conservés.`). */
export const toasts = async (page: Page) => (await page.locator('[data-sonner-toast], [role="status"], [data-toast]').allInnerTexts().catch(() => [] as string[])).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ');

/* ---------- texts and layout ---------- */
/**
 * What a reader should never see in a screen text: an error code (`PLAN_IN_USE`), a model or column name
 * (`CreditPack`, `Plan.version`, `AuditLog.reason`), a translation key (`admin.plans.title`), a placeholder left
 * unfilled (`{count}`), `undefined`, `NaN`, `[object Object]`. E-mail addresses, links and QA slugs are not counted.
 */
export function rawBits(text: string): string[] {
  const out = new Set<string>();
  const t = text.replace(/\S+@\S+/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/\bqa-adm[\w-]*/gi, ' ').replace(/\bQAADM\w*/g, ' ');
  for (const m of t.matchAll(/\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+\b/g)) out.add(m[0]);
  for (const m of t.matchAll(/\b[A-Z][a-z]+(?:[A-Z][a-z]+)+(?:\.[a-zA-Z]+)?\b/g)) if (!/^(JavaScript|PayPal|YouTube|WhatsApp|GitHub|EcoTrack|PlayStation)$/.test(m[0])) out.add(m[0]);
  for (const m of t.matchAll(/\b[A-Z][a-z]+\.[a-z][a-zA-Z]+\b/g)) out.add(m[0]);
  for (const m of t.matchAll(/\b[a-z][a-zA-Z]*(?:\.[a-z][a-zA-Z_]*){2,}\b/g)) if (!/\.(app|com|dz|ai|net|org|io|fr)$/.test(m[0])) out.add(m[0]);
  for (const m of t.matchAll(/\{[a-zA-Z_]+\}/g)) out.add(m[0]);
  for (const m of t.matchAll(/\b(undefined|NaN)\b|\[object Object\]/g)) out.add(m[0]);
  return [...out];
}
/** French words that lost their accents in a text (`Cree`, `Desactive`, `Resilie`, `Periode`…): the commonest ones of these screens. */
export const lostAccents = (text: string): string[] => [...new Set([...text.matchAll(/\b(Cree[rs]?|Desactiv\w*|Reactiv\w*|Resili\w*|Periode\w*|Credits?|Paye[es]?|Impaye\w*|Abonne[s]?|Archive[s]? :|Enregistre[es]? |Reference|Resume|Echeance|Echu|Supprime[es]?|Modifie[es]?|Migre[s]?|Deja|Prolonge[es]? )\b/g)].map((m) => m[0].trim()))];

export type Layout = { dir: string; lang: string; pageScrollsSideways: boolean; dialogOutside: boolean; clipped: string[]; easternDigits: string[]; latinWords: string[] };
/**
 * Layout facts of the page as shown now: text direction, a page that scrolls sideways, an open dialog partly outside
 * the window, buttons / pills / headings whose text is cut, Eastern Arabic digits (the rule is Latin digits), and the
 * French words still shown in the main area (an Arabic screen should have very few).
 */
export const layoutOf = (page: Page): Promise<Layout> =>
  page.evaluate(() => {
    const de = document.documentElement;
    const vw = de.clientWidth;
    const vh = window.innerHeight;
    const dlg = [...document.querySelectorAll('[role="dialog"]')].pop() as HTMLElement | undefined;
    const r = dlg?.getBoundingClientRect();
    const clipped: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('main button, main [data-pill], main h1, main h2, main h3, main th, [role="dialog"] button, [role="dialog"] label, [role="dialog"] h2')) {
      if (!el.offsetWidth) continue;
      if (el.scrollWidth > el.clientWidth + 3 && getComputedStyle(el).overflowX !== 'visible') clipped.push(el.innerText.replace(/\s+/g, ' ').trim().slice(0, 40));
    }
    const scope = (dlg ?? document.querySelector('main') ?? document.body) as HTMLElement;
    const text = scope.innerText;
    return {
      dir: de.getAttribute('dir') || getComputedStyle(de).direction,
      lang: de.lang,
      pageScrollsSideways: de.scrollWidth > vw + 4,
      dialogOutside: !!r && (r.left < -2 || r.right > vw + 2 || r.top < -2 || r.bottom > vh + 2),
      clipped: [...new Set(clipped)].slice(0, 8),
      easternDigits: [...new Set(text.match(/[٠-٩۰-۹]+/g) ?? [])].slice(0, 6),
      latinWords: [...new Set(text.match(/\b[A-Za-zÀ-ÿ]{4,}(?: [a-zà-ÿ]{2,}){1,4}/g) ?? [])].slice(0, 12),
    };
  });
export const layoutText = (l: Layout) => `dir ${l.dir}, lang ${l.lang}, page scrolls sideways: ${l.pageScrollsSideways ? 'YES' : 'no'}, dialog outside the window: ${l.dialogOutside ? 'YES' : 'no'}, cut texts: ${l.clipped.length ? l.clipped.join(' / ') : 'none'}, Eastern digits: ${l.easternDigits.length ? l.easternDigits.join(' ') : 'none'}, French phrases left: ${l.latinWords.length ? l.latinWords.join(' / ') : 'none'}`;
