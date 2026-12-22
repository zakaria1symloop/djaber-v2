// Helpers of the « admin-platform » workflow cases (admin-platform.spec.ts): the platform screens /admin/ai, /admin/presets,
// /admin/cms, /admin/settings and /admin/health, and what each action changes OUTSIDE the admin (the merchant's agent and
// its wizard, the public pages, the mobile version gate, the maintenance answers, the queues, the status page, e-mails).
//
// Almost everything these screens change is GLOBAL to the platform. Two rules keep the local platform as it was found:
//  1. every global change is written to an UNDO JOURNAL (a file of the OS temp folder) BEFORE it is made; the case undoes
//     it in its `finally`, and `test.afterEach` + the next `beforeAll` undo whatever a case that timed out left behind
//     (a `finally` is not reached when Playwright stops a test on its timeout);
//  2. the AI routing is only ever changed so that the ORIGINAL primary model stays able to answer (as primary or as
//     fallback): the other shops of the platform keep their answers during these cases.
//
// A case that fails restarts the Playwright worker (and `beforeAll` again): the accounts of the RUN are kept in a file of
// the OS temp folder keyed by the runner's process id, so one run signs up its accounts once (20 sign-ups an hour).
// `WFADM_REUSE=1` keeps them between runs too (only while writing cases).
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, type APIRequestContext, type Browser, type Locator, type Page } from '@playwright/test';
import { API, createAccount, totp, type Account } from '../../e2e/support/m1';
import { platformAdmin, type PlatformRole } from '../../e2e/support/m10-help';
import { loginAdmin } from '../../e2e/support/m10-mod';
import { verifyEmail } from '../../e2e/support/m3-channels';
import { connectFakePages } from '../../e2e/support/m3-inbox';
import { activeAgent, refreshToken } from '../../e2e/support/m4-real';
import { db } from './ai-chat';
import { asMod, asShop, must, type Answer, type Mod } from './moderation';

/** The force-update stamp PFS-003 left on the Android row during the run of 22/12 (the platform had none before). */
const LEFT_BY_RUN_2212 = '2026-12-22T13:29:30.527Z';

export { asShop, must };
export type { Answer, Mod };
type Json = Record<string, unknown>;
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export const WEB = 'http://localhost:3010';
const SESSION_FILE = join(tmpdir(), 'djaber-wfadm-platform-session.json');
const UNDO_FILE = join(tmpdir(), 'djaber-wfadm-platform-undo.json');
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const window30 = () => Math.floor(Date.now() / 30_000);
/** A short tag nobody else has: keys, slugs and names of this suite start with « qa-adm » / « QA adm ». */
export const tagOf = () => `${Date.now().toString(36).slice(-5)}${randomUUID().slice(0, 3)}`;
export const oneLine = (s: string | null | undefined, max = 400) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
/** A reason of the « Raison * » fields (10 characters at least), recognisable in the audit log. */
export const reasonOf = (what: string) => `QA adm : ${what}`;

/* ---------- the session of the file ---------- */
export type Plat = {
  /** super admin: every write of the five screens */
  sa: Mod;
  /** platform roles without the write permissions (created on first use, see `roleAdmin`) */
  roles: Partial<Record<Exclude<PlatformRole, 'super_admin'>, Mod>>;
  /** « QA adm plateforme » — a shop with a fake Facebook page, one product and one ACTIVE agent on that page */
  shop: Account;
  channelId: string;
  agentId: string;
  /** « QA adm témoin » — a second shop that must never be touched by a targeted action */
  other: Account;
  /** a fake Facebook page of the witness shop (connected on first use, see `witnessChannel`) */
  otherChannelId?: string;
  /** true when the local API runs the FAKE AI driver (`GET /dev/ai/help` answers only then) */
  fakeAi: boolean;
  createdAt: number;
  runner: number;
};
const save = (s: Plat) => writeFileSync(SESSION_FILE, JSON.stringify(s, null, 1));
export const keepPlat = save;

/**
 * The accounts of the file. First call of a run: the super admin, the shop (page + active agent) and the witness shop.
 * Later calls (worker restarted after a failed case): the same accounts, read from the session file.
 */
export async function openPlat(request: APIRequestContext): Promise<Plat> {
  if (existsSync(SESSION_FILE)) {
    try {
      const s = JSON.parse(readFileSync(SESSION_FILE, 'utf8')) as Plat;
      if (s.runner === process.ppid || (process.env.WFADM_REUSE === '1' && Date.now() - s.createdAt < 5 * 3600_000)) {
        await refreshToken(request, s.shop);
        await refreshToken(request, s.other);
        s.runner = process.ppid;
        save(s);
        return s;
      }
    } catch {
      /* unreadable or refused: a new session below */
    }
  }
  const tag = tagOf();
  const shop = await createAccount(request, { prefix: 'qaadm-plat-shop', firstName: 'Lina', finishOnboarding: true });
  await asShop(request, shop, 'PATCH', '/workspace', { name: `QA adm plateforme ${tag}` });
  await verifyEmail(request, shop); // connecting a page and activating an agent need a verified e-mail
  const pages = await connectFakePages(request, shop);
  const fb = pages.filter((c) => c.platform === 'facebook').sort((x, y) => x.name.localeCompare(y.name))[0]!;
  await asShop(request, shop, 'POST', '/products', { name: `QA adm lampe ${tag}`, price: 2500, stock: 20, sku: `QAADM-${tag.toUpperCase()}` });
  const agent = await activeAgent(request, shop, { name: `QA adm vendeur ${tag}`, channelId: fb.id });
  const other = await createAccount(request, { prefix: 'qaadm-plat-other', firstName: 'Samir', finishOnboarding: true });
  await asShop(request, other, 'PATCH', '/workspace', { name: `QA adm témoin ${tag}` });
  const a = await platformAdmin(request, 'super_admin', 'qaadm-plat');
  const sa: Mod = { ...a, usedWindow: window30() };
  const help = await asShop<{ driver?: string }>(request, shop, 'GET', '/dev/ai/help');
  const s: Plat = { sa, roles: {}, shop, channelId: fb.id, agentId: agent.id, other, fakeAi: help.ok && help.data?.driver === 'fake', createdAt: Date.now(), runner: process.ppid };
  save(s);
  return s;
}

/** A platform user of a role that cannot write on these screens (created once per run: each costs one 2FA window). */
export async function roleAdmin(request: APIRequestContext, s: Plat, role: Exclude<PlatformRole, 'super_admin'>): Promise<Mod> {
  const known = s.roles[role];
  if (known) return known;
  const a = await platformAdmin(request, role, 'qaadm-plat');
  const m: Mod = { ...a, usedWindow: window30() };
  s.roles[role] = m;
  save(s);
  return m;
}

/** The witness shop's own Facebook page (verified e-mail + fake pages, once per run): a second place to activate an agent. */
export async function witnessChannel(request: APIRequestContext, s: Plat): Promise<string> {
  if (s.otherChannelId) return s.otherChannelId;
  await verifyEmail(request, s.other);
  const pages = await connectFakePages(request, s.other);
  s.otherChannelId = pages.filter((c) => c.platform === 'facebook').sort((x, y) => x.name.localeCompare(y.name))[0]!.id;
  await asShop(request, s.other, 'POST', '/products', { name: 'QA adm lampe témoin', price: 1900, stock: 10 });
  save(s);
  return s.otherChannelId;
}

/* ---------- API calls: the status and the error are given back, a refusal never throws ---------- */
/**
 * As a platform user. `extra`: more headers (`Idempotency-Key`…). A 401 that is NOT a business answer signs the user in
 * again (2FA, through the moderation helper) — `AI_PROVIDER_KEY_REJECTED` is a 401 of the catalogue and is given back as is.
 */
export async function adm<T = any>(request: APIRequestContext, a: Mod, method: Method, path: string, data?: unknown, extra: Record<string, string> = {}): Promise<Answer<T>> {
  const once = async (): Promise<Answer<T>> => {
    const res = await request.fetch(`${API}${path}`, { method, headers: { Authorization: `Bearer ${a.accessToken}`, 'Accept-Language': 'fr', ...extra }, ...(data === undefined ? {} : { data }) });
    const body = (await res.json().catch(() => null)) as { data?: T; meta?: Json; error?: Answer['error'] } | null;
    return { status: res.status(), ok: res.ok(), data: body?.data as T, meta: body?.meta, error: body?.error };
  };
  let r = await once();
  if (r.status === 401 && r.error?.code !== 'AI_PROVIDER_KEY_REJECTED') {
    await asMod(request, a, 'GET', '/admin/health'); // signs in again and updates the token in place
    r = await once();
  }
  return r;
}
export const idem = () => ({ 'Idempotency-Key': randomUUID() });
/** « 422 ADMIN_REASON_REQUIRED « Indiquez une raison… » {fields} » — one line for `rec.seen`. */
export const said = (r: Answer) => (r.ok ? String(r.status) : `${r.status} ${r.error?.code ?? '?'} « ${r.error?.message ?? ''} »${r.error?.fields ? ` ${JSON.stringify(r.error.fields)}` : ''}`);
/** A unused 2FA code of the admin (a code is accepted once per 30 s window). */
export async function unusedCode(a: Mod): Promise<string> {
  while (window30() <= a.usedWindow || 30_000 - (Date.now() % 30_000) < 5_000) await sleep(1_000);
  a.usedWindow = window30();
  return totp(a.secret);
}

/* ---------- the audit log (ADM-09), read through its API ---------- */
export type AuditRow = { id: string; at: string; actor: { type: string; id: string | null; name: string; role: string | null }; action: string; target: { entity: string; id: string | null; label: string }; reason: string | null; before: Json | null; after: Json | null };
/** The audit lines of an action written since `after`, newest first; `entityId` keeps the lines of one target. */
export async function auditOf(request: APIRequestContext, sa: Mod, action: string, o: { after: number; entityId?: string }): Promise<AuditRow[]> {
  const r = await adm<AuditRow[]>(request, sa, 'GET', `/admin/audit-logs?action=${encodeURIComponent(action)}&period=24h&pageSize=100`);
  return (r.data ?? []).filter((x) => Date.parse(x.at) >= o.after - 2_000 && (!o.entityId || x.target?.id === o.entityId));
}
/** Waits for one audit line (the log is written after the HTTP answer of some actions); `null` when none came. */
export async function auditLine(request: APIRequestContext, sa: Mod, action: string, o: { after: number; entityId?: string; where?: (r: AuditRow) => boolean }, timeoutMs = 12_000): Promise<AuditRow | null> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const hit = (await auditOf(request, sa, action, o)).find((r) => !o.where || o.where(r));
    if (hit) return hit;
    if (Date.now() > end) return null;
    await sleep(700);
  }
}
export const auditText = (r: AuditRow | null, action: string) =>
  r ? `audit « ${r.action} » by ${r.actor?.name ?? '?'} (${r.actor?.role ?? 'no role'}) on ${r.target?.entity}:${r.target?.label ?? r.target?.id} — reason « ${r.reason ?? '—'} » — after ${oneLine(JSON.stringify(r.after), 260)}` : `NO audit line « ${action} »`;

/* ---------- the undo journal of the GLOBAL changes ---------- */
export type UndoKind =
  | 'route' // data: the AiRouteDto read before the change
  | 'model-active' // data: { id, isActive }
  | 'model-delete' // data: { id } (a model of this suite: deleted, or switched off when it already served)
  | 'provider' // data: { key, isActive, dropKey, retest }
  | 'app-version' // data: the AppVersionDto read before the change
  | 'setting' // data: { key, value }
  | 'maintenance' // data: the MaintenanceDto read before the change
  | 'incident-banner' // data: the IncidentBannerDto read before the change
  | 'tech-provider' // data: { key, config }
  | 'queue-resume' // data: { name }
  | 'jobs-drop' // data: { queue }
  | 'cms-unpublish' // data: { id }
  | 'preset-retire' // data: { id }
  | 'breaker' // data: { modelId }
  | 'incident-resolve' // data: { id }
  | 'flag-delete' // data: { key }
  | 'meta-notes'; // data: the Meta permission row read before { scope, status, notes, submittedAt, decidedAt } — its status is never changed
type Undo = { id: string; kind: UndoKind; what: string; data: Json; at: number };
const readUndo = (): Undo[] => {
  try {
    return JSON.parse(readFileSync(UNDO_FILE, 'utf8')) as Undo[];
  } catch {
    return [];
  }
};
const writeUndo = (list: Undo[]) => writeFileSync(UNDO_FILE, JSON.stringify(list, null, 1));
/** Registers how to put a GLOBAL thing back, BEFORE changing it. Returns the id to give to `undo`. */
export function willUndo(kind: UndoKind, what: string, data: Json): string {
  const u: Undo = { id: randomUUID(), kind, what, data, at: Date.now() };
  writeUndo([...readUndo(), u]);
  return u.id;
}
async function runUndo(request: APIRequestContext, sa: Mod, u: Undo): Promise<string> {
  const d = u.data as any;
  const why = reasonOf(`remise en état après test (${u.what})`).slice(0, 190);
  switch (u.kind) {
    case 'route':
      return said(await putRoute(request, sa, d.capability, { primaryModelId: d.primary.modelId, fallbackModelId: d.fallback?.modelId ?? null, failoverActive: !!d.failoverForced && !!d.fallback, timeoutSec: d.timeoutSec, errorThresholdPct: d.errorThresholdPct, reason: why }));
    case 'model-active':
      return said(await adm(request, sa, 'PATCH', `/admin/ai-models/${d.id}`, { isActive: d.isActive }));
    case 'model-delete':
      return said(await adm(request, sa, 'DELETE', `/admin/ai-models/${d.id}`));
    case 'provider': {
      const r = await adm(request, sa, 'PATCH', `/admin/ai-providers/${d.key}`, { ...(d.dropKey ? { apiKey: null } : {}), isActive: d.isActive });
      if (d.retest) await adm(request, sa, 'POST', `/admin/ai-providers/${d.key}/test`, {});
      return said(r);
    }
    case 'app-version': {
      const put = said(await adm(request, sa, 'PUT', `/admin/app-versions/${d.platform}`, { minVersion: d.minVersion, recommendedVersion: d.recommendedVersion, latestVersion: d.latestVersion, latestBuild: d.latestBuild, storeStatus: d.storeStatus, rolloutPct: d.rolloutPct, storeUrl: d.storeUrl, updateMessage: d.updateMessage, reason: why }));
      // A raised minimum stamps `AppVersion.forceUpdateAt` and no route clears it (lowering the minimum keeps the stamp): the
      // value read before the case is written back straight in the local development database (run of 22/12: PFS-003 left
      // `2026-12-22T13:29:30.527Z` where the platform had null — that one stamp is read as « was null »).
      const was = d.forceUpdateAt === LEFT_BY_RUN_2212 ? null : ((d.forceUpdateAt as string | null | undefined) ?? null);
      const stamp = await db<{ platform: string }>(`UPDATE "AppVersion" SET "forceUpdateAt" = ($1::timestamptz AT TIME ZONE 'UTC') WHERE "platform" = $2::"AppPlatform" AND "forceUpdateAt" IS DISTINCT FROM ($1::timestamptz AT TIME ZONE 'UTC') RETURNING "platform"`, [was, String(d.platform)])
        .then((rows) => (rows.length ? `forceUpdateAt put back to ${was ?? 'null'}` : `forceUpdateAt already ${was ?? 'null'}`))
        .catch((e: unknown) => `forceUpdateAt NOT put back (${e instanceof Error ? e.message : String(e)})`);
      return `${put}; ${stamp}`;
    }
    case 'setting':
      return said(await adm(request, sa, 'PUT', `/admin/settings/${d.key}`, { value: d.value, reason: why }));
    case 'maintenance':
      return said(await adm(request, sa, 'PUT', '/admin/maintenance', { enabled: !!d.enabled, scheduledFrom: d.enabled ? d.scheduledFrom : null, scheduledTo: d.enabled ? d.scheduledTo : null, scope: d.scope ?? 'all', text: d.text ?? null, reason: why }));
    case 'incident-banner':
      return said(await adm(request, sa, 'PUT', '/admin/incident-banner', { visible: !!d.visible && !!d.text, text: d.text ?? null }));
    case 'tech-provider':
      return said(await adm(request, sa, 'PUT', `/admin/providers/${d.key}`, { config: d.config ?? {}, reason: why }));
    case 'queue-resume':
      return said(await adm(request, sa, 'POST', `/admin/queues/${d.name}/resume`, {}));
    case 'jobs-drop':
      return `${await dropJobs(d.queue)} job(s) removed`;
    case 'cms-unpublish': {
      const r = await adm(request, sa, 'POST', `/admin/cms/${d.id}/unpublish`, { reason: why });
      return r.status === 409 ? 'already offline' : said(r);
    }
    case 'preset-retire': {
      const del = await adm(request, sa, 'DELETE', `/admin/agent-presets/${d.id}`);
      if (del.ok || del.status === 404) return 'deleted';
      const r = await adm(request, sa, 'POST', `/admin/agent-presets/${d.id}/archive`, { reason: why });
      return r.error?.code === 'PRESET_ARCHIVED' ? 'already archived' : `archived (${said(r)})`;
    }
    case 'breaker':
      await closeBreaker(d.modelId);
      return 'breaker keys removed';
    case 'incident-resolve': {
      const r = await adm(request, sa, 'POST', `/admin/incidents/${d.id}/resolve`, { postMortem: why });
      return r.status === 409 ? 'already resolved' : said(r);
    }
    case 'flag-delete':
      return said(await adm(request, sa, 'DELETE', `/admin/feature-flags/${d.key}`));
    case 'meta-notes':
      return said(await adm(request, sa, 'PATCH', `/admin/meta/permissions/${encodeURIComponent(d.scope)}`, { status: d.status, notes: d.notes ?? null, submittedAt: d.submittedAt ?? null, decidedAt: d.decidedAt ?? null }));
  }
}
/** An answer that means « it is back as it was » (or was never changed). Anything else stays in the journal and is tried again. */
const RESTORED = /^(2\d\d|already|deleted|archived|breaker|\d+ job)/;
/**
 * Puts one registered thing back (the `finally` of a case). The entry leaves the journal only when the platform answered
 * that it is done; a refusal keeps it there — `afterEach` and the next `beforeAll` try again, for six hours.
 */
export async function undo(request: APIRequestContext, sa: Mod, id: string | undefined): Promise<string> {
  if (!id) return '';
  const u = readUndo().find((x) => x.id === id);
  if (!u) return '';
  const out = await runUndo(request, sa, u).catch((e) => `FAILED ${String(e).slice(0, 200)}`);
  const gone = out.startsWith('404') && (u.kind === 'model-delete' || u.kind === 'flag-delete');
  const done = RESTORED.test(out) || gone || Date.now() - u.at > 6 * 3600_000;
  if (done) writeUndo(readUndo().filter((x) => x.id !== id));
  return `${u.what}: ${out}${done ? '' : ' — NOT RESTORED, kept in the undo journal'}`;
}
/** Everything still in the journal, newest first (a route is put back before the model it used is switched off). */
export async function undoAll(request: APIRequestContext, sa: Mod): Promise<string[]> {
  const out: string[] = [];
  for (const u of readUndo().slice().reverse()) out.push(await undo(request, sa, u.id));
  return out;
}
export const pendingUndo = () => readUndo().map((u) => `${u.kind}: ${u.what}`);

/* ---------- /admin/ai : providers, models, routes ---------- */
export type Provider = { key: string; displayName: string; isActive: boolean; isPrimary: boolean; state: string; keyHint: string | null; keySource: 'stored' | 'env' | null; lastTestedAt: string | null; lastTestOk: boolean | null; models: { id: string; modelId: string; displayName: string; capabilities: string[]; isActive: boolean }[]; health: { runs24h: number; errorRatePct: number | null; failoverActive: boolean } };
export type Model = { id: string; provider: string; providerKey: string; modelId: string; displayName: string; capabilities: string[]; inputPricePerM: number; outputPricePerM: number; contextTokens: number | null; isActive: boolean; usedBy: string[] };
export type Route = {
  capability: string; primary: { modelId: string; label: string; provider: string }; fallback: { modelId: string; label: string; provider: string } | null; credits: number; marginPct: number | null;
  state: string; issue: string | null; failoverSince: string | null; failoverForced: boolean; primaryIssue: string | null; tooLarge: unknown[]; timeoutSec: number; errorThresholdPct: number;
};
export const providersOf = (request: APIRequestContext, sa: Mod) => must(adm<Provider[]>(request, sa, 'GET', '/admin/ai-providers'), 'AI providers');
export const modelsOf = (request: APIRequestContext, sa: Mod) => must(adm<Model[]>(request, sa, 'GET', '/admin/ai-models'), 'AI models');
export const routeOf = (request: APIRequestContext, a: Mod, capability = 'text') => must(adm<Route>(request, a, 'GET', `/admin/ai-routes/${capability}`), `route ${capability}`);
export const putRoute = (request: APIRequestContext, a: Mod, capability: string, data: { primaryModelId: string; fallbackModelId: string | null; failoverActive?: boolean; timeoutSec?: number; errorThresholdPct?: number; reason?: string }) =>
  adm<Route>(request, a, 'PUT', `/admin/ai-routes/${capability}`, data);
export const routeText = (r: Route) =>
  `route ${r.capability}: primary « ${r.primary.label} » (${r.primary.provider}), fallback ${r.fallback ? `« ${r.fallback.label} » (${r.fallback.provider})` : 'none'}, state ${r.state}${r.issue ? ` (${r.issue})` : ''}, forced ${r.failoverForced}, primaryIssue ${r.primaryIssue ?? 'none'}`;
/** The model badge the MERCHANT reads (`GET /ai/routes`, R-H): the model that answers a capability now. */
export type Badge = { capability: string; model: { id: string; label: string; provider: string }; failover: boolean };
export const badgeOf = async (request: APIRequestContext, shop: Account, capability = 'text') => (await must(asShop<Badge[]>(request, shop, 'GET', '/ai/routes'), 'merchant model badges')).find((b) => b.capability === capability)!;
export const badgeText = (b: Badge | undefined) => (b ? `merchant badge ${b.capability}: « ${b.model.label} » (${b.model.provider}), failover ${b.failover}` : 'NO merchant badge');

/**
 * A text model of this suite (« QA adm modèle principal / secours »), under the provider of the route's current primary
 * (an active provider: the fake AI driver answers for any model id). Found again from one run to the next (a model that
 * served cannot be deleted: it is switched off between the cases) and switched on here.
 */
export async function qaModel(request: APIRequestContext, sa: Mod, role: 'principal' | 'secours'): Promise<Model> {
  const [models, route] = [await modelsOf(request, sa), await routeOf(request, sa, 'text')];
  const base = models.find((m) => m.id === route.primary.modelId);
  if (!base) throw new Error('the text route has no primary model: nothing to copy the provider from');
  const modelId = `qa-adm-${role}`;
  const known = models.find((m) => m.modelId === modelId && m.providerKey === base.providerKey);
  if (known) {
    if (!known.isActive) await must(adm(request, sa, 'PATCH', `/admin/ai-models/${known.id}`, { isActive: true }), 'QA model on');
    return { ...known, isActive: true };
  }
  return must(adm<Model>(request, sa, 'POST', '/admin/ai-models', { providerKey: base.providerKey, modelId, displayName: `QA adm modèle ${role}`, capabilities: ['text'], inputPricePerM: 0.15, outputPricePerM: 0.6, contextTokens: 128000 }, idem()), `create ${modelId}`);
}

/* ---------- one real customer message and the AI run behind the answer ---------- */
export type AiRun = { id: string; status: string; model: string; provider: string; usedFallback: boolean; credits: number | null; error: string | null };
export const runOfMessage = (request: APIRequestContext, shop: Account, messageId: string) => asShop<AiRun>(request, shop, 'GET', `/messages/${messageId}/ai-run`);
export const runText = (r: AiRun | null | undefined) => (r ? `AI run ${r.status}: model « ${r.model} » (${r.provider}), usedFallback ${r.usedFallback}, credits ${r.credits ?? 0}${r.error ? `, error ${r.error}` : ''}` : 'NO AI run');

/* ---------- BullMQ and Redis of the local platform (127.0.0.1:63799), the way the existing e2e helpers reach them ---------- */
const CONNECTION = { host: '127.0.0.1', port: 63799, maxRetriesPerRequest: null };
type BullQueue = { add: (name: string, data: unknown, o: unknown) => Promise<{ id?: string }>; getJobs: (types: string[], start?: number, end?: number) => Promise<{ id?: string; name: string; remove: () => Promise<void> }[]>; client: Promise<any>; close: () => Promise<void> };
async function withQueue<T>(name: string, fn: (q: BullQueue) => Promise<T>): Promise<T> {
  const req = createRequire(resolve(__dirname, '../../../api/package.json'));
  const { Queue } = req('bullmq') as { Queue: new (name: string, o: unknown) => BullQueue };
  const q = new Queue(name, { connection: CONNECTION });
  try {
    return await fn(q);
  } finally {
    await q.close().catch(() => undefined);
  }
}
/**
 * A job nobody handles (name « qa-adm-… »): the worker fails it at once with « no handler for <queue>/<name> ».
 * The payload carries a phone number and an e-mail address: the admin viewer must mask them.
 */
export async function addFailingJob(queue: string): Promise<{ id: string; name: string; phone: string; email: string }> {
  const name = `qa-adm-${randomUUID().slice(0, 8)}`;
  const phone = '0551234567';
  const email = 'client.qa-adm@example.com';
  const id = await withQueue(queue, async (q) => String((await q.add(name, { qa: name, phone, email, note: `Appeler le ${phone}` }, { attempts: 1, removeOnFail: { age: 3600 } })).id));
  return { id, name, phone, email };
}
/** Removes the jobs of this suite (name « qa-adm-… ») from a queue, whatever their state. Never touches another job. */
export async function dropJobs(queue: string): Promise<number> {
  return withQueue(queue, async (q) => {
    const jobs = (await q.getJobs(['failed', 'waiting', 'delayed', 'paused', 'completed'], 0, 2000)).filter((j) => j && j.name.startsWith('qa-adm-'));
    for (const j of jobs) await j.remove().catch(() => undefined);
    return jobs.length;
  });
}
/**
 * FIXTURE (the fake AI driver cannot fail on demand over HTTP): the circuit breaker of a model marked « open » in Redis,
 * exactly the key `RoutingService` writes when the error rate passes the threshold (`ai:cb:<modelId>:open`, 5 min).
 */
export const openBreaker = (modelId: string, seconds = 180) => withQueue('jobs', async (q) => void (await (await q.client).set(`ai:cb:${modelId}:open`, '1', 'EX', seconds)));
export const closeBreaker = (modelId: string) => withQueue('jobs', async (q) => void (await (await q.client).del(`ai:cb:${modelId}:open`, `ai:cb:${modelId}:total`, `ai:cb:${modelId}:err`)));

/* ---------- /admin/health ---------- */
export type QueueRow = { name: string; waiting: number; active: number; failed: number; delayed: number; state: string; pausable: boolean };
export type Health = { queues: QueueRow[]; metaWebhooks: { received24h: number; invalidSignatures: number; byType: { messages: number } }; ai: { errorRate24hPct: number; failoverActive: boolean; provider: string }; incidents: { id: string; title: string; status: string }[]; schedulers: { name: string; pattern: string; nextRunAt: string | null }[] };
export const healthOf = (request: APIRequestContext, a: Mod) => must(adm<Health>(request, a, 'GET', '/admin/health'), 'health');
export type FailedJob = { id: string; queue: string; name: string; data: unknown; failedReason: string | null; attemptsMade: number; replays: number };
export const failedOf = async (request: APIRequestContext, a: Mod, queue: string) => (await adm<FailedJob[]>(request, a, 'GET', `/admin/queues/${queue}/failed?pageSize=100`)).data ?? [];
/** Waits until the worker failed the job (it then shows in the DLQ of the screen). */
export async function waitFailed(request: APIRequestContext, a: Mod, queue: string, name: string, timeoutMs = 30_000): Promise<FailedJob | null> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const hit = (await failedOf(request, a, queue)).find((j) => j.name === name);
    if (hit) return hit;
    if (Date.now() > end) return null;
    await sleep(600);
  }
}

/* ---------- /admin/settings ---------- */
export type AppVersion = { platform: 'android' | 'ios'; latestVersion: string; latestBuild: number | null; minVersion: string; recommendedVersion: string; storeStatus: string; rolloutPct: number | null; storeUrl: string; updateMessage: { fr: string; ar?: string; en?: string }; forceUpdateAt: string | null; devicesBelowMin: { count: number; pct: number } };
export type Maintenance = { enabled: boolean; active: boolean; scheduledFrom: string | null; scheduledTo: string | null; scope: 'all' | 'web' | 'mobile'; text: { fr: string; ar?: string; en?: string } | null };
export type Settings = {
  settings: { key: string; value: any; version: number }[]; maintenance: Maintenance; incidentBanner: { visible: boolean; text: { fr: string; ar?: string; en?: string } | null }; appVersions: AppVersion[];
  flags: { key: string; webPct: number; isActive: boolean }[]; providers: { key: string; config: Json; secretSet: boolean }[];
};
export const settingsOf = (request: APIRequestContext, a: Mod) => must(adm<Settings>(request, a, 'GET', '/admin/settings'), 'platform settings');
export type SettingVersion = { version: number; value: any; changedBy: { firstName?: string; lastName?: string } | null; reason: string | null; at: string };
export const versionsOf = (request: APIRequestContext, a: Mod, key: string) => must(adm<SettingVersion[]>(request, a, 'GET', `/admin/settings/${key}/versions`), `versions of ${key}`);
/** `GET /app/version` (public, no login): what a phone of that version is told. */
export type VersionCheck = { minVersion: string; recommendedVersion: string; latestVersion: string; forceUpdate?: boolean; recommendUpdate?: boolean; status?: string; message: string; storeUrl: string; maintenance: { until: string | null; text: string } | null };
export async function appVersionCheck(request: APIRequestContext, platform: 'android' | 'ios', version: string): Promise<VersionCheck> {
  const res = await request.get(`${API}/app/version?platform=${platform}&version=${version}`, { headers: { 'Accept-Language': 'fr' } });
  return ((await res.json()) as { data: VersionCheck }).data;
}
/** Is this phone told « update required » / « update recommended »? (api-contract: booleans; 06 §13: a `status` word — both read here.) */
export const mustUpdate = (v: VersionCheck) => v.forceUpdate === true || v.status === 'update_required';
export const shouldUpdate = (v: VersionCheck) => v.recommendUpdate === true || v.status === 'update_recommended';
/** The headers a phone sends: the version gate and the « mobile » scope of the maintenance read them. */
export const phone = (platform: 'android' | 'ios', version: string) => ({ 'X-App-Platform': platform, 'X-App-Version': version });
/** « 2.3.1 » ⇒ « 2.3.2 »: the next version of the last number (a version nobody runs). */
export const bump = (v: string, by = 1) => {
  const p = v.split('.').map(Number);
  p[p.length - 1] = (p[p.length - 1] ?? 0) + by;
  return p.join('.');
};

/* ---------- /admin/cms and the public pages ---------- */
export type CmsLocale = { locale: 'fr' | 'ar' | 'en'; title: string; body: string; status: string; fallbackToFr: boolean };
export type CmsEntry = { id: string; key: string; type: string; status: string; currentVersion: number; target: Json; channels: string[]; startsAt: string | null; endsAt: string | null; locales: CmsLocale[]; versions: { version: number }[]; actions: { key: string; enabled: boolean; reasonCode?: string }[] };
export const cmsOf = (request: APIRequestContext, a: Mod, id: string) => must(adm<CmsEntry>(request, a, 'GET', `/admin/cms/${id}`), 'CMS entry');
export const cmsText = (e: CmsEntry) => `« ${e.key} » ${e.type} ${e.status} v${e.currentVersion} [${e.locales.map((l) => `${l.locale}:${l.status}`).join(' ')}]`;
/** A CMS entry made through the API (the dialog itself is the subject of CMS-001), with the given texts as drafts. */
export async function newCms(request: APIRequestContext, sa: Mod, type: string, key: string, texts: Partial<Record<'fr' | 'ar' | 'en', { title: string; body: string }>>, more: Json = {}): Promise<CmsEntry> {
  return must(adm<CmsEntry>(request, sa, 'POST', '/admin/cms', { key, type, locales: texts, ...more }, idem()), `create CMS ${key}`);
}
export const publishCms = (request: APIRequestContext, a: Mod, id: string, o: { fallbackToFr?: boolean; reason?: string } = {}) => adm<CmsEntry>(request, a, 'POST', `/admin/cms/${id}/publish`, { ...(o.fallbackToFr === undefined ? {} : { fallbackToFr: o.fallbackToFr }), ...(o.reason === undefined ? {} : { reason: o.reason }) });
/** What a visitor gets: the HTTP status of the public page, and the JSON of the public API. */
export async function publicPageStatus(request: APIRequestContext, path: string): Promise<number> {
  return (await request.get(`${WEB}${path}`, { maxRedirects: 3, failOnStatusCode: false })).status();
}
export type PublicCms = { key: string; locale: string; requestedLocale: string; fallback: boolean; title: string; body: string; version: number; versions: { version: number }[]; preview: boolean };
export async function publicCms(request: APIRequestContext, path: string): Promise<{ status: number; data: PublicCms | null }> {
  const res = await request.get(`${API}${path}`, { failOnStatusCode: false });
  const body = (await res.json().catch(() => null)) as { data?: PublicCms } | null;
  return { status: res.status(), data: res.ok() ? (body?.data ?? null) : null };
}

/* ---------- presets ---------- */
export type PresetLocales = Record<'fr' | 'ar' | 'en', { name: string; tagline: string; systemPrompt: string }>;
export type PresetVersion = { version: number; status: string; locales: PresetLocales; missingLocales: string[]; testResults: { checks: { key: string; ok: boolean; params: Json }[] } | null; publishedAt: string | null };
export type Preset = { id: string; key: string; name: { fr: string; ar?: string; en?: string }; status: string; currentVersion: number; draftVersion: number | null; agents: number; archivedAt: string | null; actions: { key: string; enabled: boolean; reasonCode?: string }[]; versions?: PresetVersion[] };
export const presetOf = (request: APIRequestContext, a: Mod, id: string) => must(adm<Preset>(request, a, 'GET', `/admin/agent-presets/${id}`), 'preset');
export const presetText = (p: Preset) => `preset « ${p.key} » ${p.status} current v${p.currentVersion}${p.draftVersion ? `, draft v${p.draftVersion}` : ''}, ${p.agents} agent(s)`;
export const PROMPT = (lang: string) => `Tu es le vendeur de {{shop_name}}. Catalogue : {{catalog}}. Livraison : {{delivery_grid}}. Règles : {{policies}}. Langue : {{language}}. (${lang})`;
/** A draft preset made through the API (the dialog itself is the subject of PRS-001). */
export async function newPreset(request: APIRequestContext, sa: Mod, key: string, name: { fr: string; ar?: string; en?: string }): Promise<Preset> {
  return must(adm<Preset>(request, sa, 'POST', '/admin/agent-presets', { key, name, sectors: ['mode'] }, idem()), `create preset ${key}`);
}
export const patchPresetVersion = (request: APIRequestContext, a: Mod, id: string, v: number, locales: Partial<Record<'fr' | 'ar' | 'en', Partial<{ name: string; tagline: string; systemPrompt: string }>>>, config: Json = {}) =>
  adm<PresetVersion>(request, a, 'PATCH', `/admin/agent-presets/${id}/versions/${v}`, { locales, ...(Object.keys(config).length ? { config } : {}) });
export const publishPreset = (request: APIRequestContext, a: Mod, id: string, v: number) => adm<Preset>(request, a, 'POST', `/admin/agent-presets/${id}/versions/${v}/publish`, {});
/** What the merchant's agent wizard is offered (`GET /agents/presets`, step 1 of « Nouvel agent »). */
export type WizardPreset = { key: string; name: string; tagline: string | null; version: number };
export const wizardPresets = async (request: APIRequestContext, shop: Account, lang: 'fr' | 'ar' | 'en' = 'fr') => (await asShop<WizardPreset[]>(request, shop, 'GET', '/agents/presets', undefined, { 'Accept-Language': lang })).data ?? [];

/* ---------- the browser ---------- */
const adminPages = new Map<string, Page>();
/** One signed-in admin page per platform user for the whole file (password, then a 2FA code of a window not used yet), opened on `path`. */
export async function adminPage(browser: Browser, a: Mod, path = '/fr/admin'): Promise<Page> {
  const known = adminPages.get(a.email);
  if (known && !known.isClosed()) {
    await known.goto(path);
    return known;
  }
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-DZ', timezoneId: 'Africa/Algiers', baseURL: WEB });
  // every action 20 s at most: a selector that never comes fails at once instead of eating the case's time
  context.setDefaultTimeout(20_000);
  context.setDefaultNavigationTimeout(30_000);
  const page = await context.newPage();
  try {
    await loginAdmin(page, a, path);
  } catch {
    // the code of this window was refused (used by a worker that stopped before saving): once more with the next one
    a.usedWindow = window30();
    await loginAdmin(page, a, path);
  }
  adminPages.set(a.email, page);
  return page;
}
/** A visitor's page (no session at all), kept for the file. */
let visitor: Page | null = null;
export async function visitorPage(browser: Browser): Promise<Page> {
  if (visitor && !visitor.isClosed()) return visitor;
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fr-DZ', timezoneId: 'Africa/Algiers', baseURL: WEB });
  context.setDefaultTimeout(20_000);
  context.setDefaultNavigationTimeout(30_000);
  visitor = await context.newPage();
  return visitor;
}
/** Opens an admin screen and waits for its title (the admin shell reads the session first). */
export async function openAdmin(page: Page, path: string, ready?: string) {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });
  if (ready) await expect(page.locator(ready).first()).toBeVisible({ timeout: 20_000 });
}
/** The one « Actions ⌄ » menu of a row: opens it and clicks an entry. */
export async function rowAction(page: Page, row: Locator, entry: string | RegExp) {
  await row.getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('menuitem', { name: entry }).click();
}
/** The entries of the open « Actions ⌄ » menu with their state: « Modifier · Pause (grisé) ». */
export async function menuOf(page: Page, row: Locator): Promise<string> {
  await row.getByRole('button', { name: 'Actions' }).click();
  const items = await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => `${(e as HTMLElement).innerText.replace(/\s+/g, ' ').trim()}${e.getAttribute('aria-disabled') === 'true' || (e as HTMLButtonElement).disabled ? ' (grisé)' : ''}`));
  await page.keyboard.press('Escape');
  return items.join(' · ');
}
export const textOf = async (l: Locator, max = 500) => oneLine(await l.first().innerText({ timeout: 8_000 }).catch(() => ''), max);
/** The error shown INSIDE an open dialog (alert or field error), one line. */
export const dialogErrors = async (dialog: Locator) => oneLine((await dialog.locator('[role="alert"], [aria-invalid="true"] ~ p, p.text-accent-alert').allInnerTexts().catch(() => [])).join(' | '), 500);
export const toastText = async (page: Page) => oneLine((await page.locator('[role="status"], [data-sonner-toast], [data-toast]').allInnerTexts().catch(() => [])).join(' | '), 400);

/**
 * « Honest texts »: what a person must never read on a screen — a raw translation key, « undefined », « [object Object] »,
 * « NaN », a provider key in clear. Returns the offending fragments (empty = clean).
 */
export async function rawTexts(page: Page, secrets: string[] = []): Promise<string[]> {
  const text = await page.locator('body').innerText().catch(() => '');
  const bad: string[] = [];
  for (const re of [/\bundefined\b/, /\[object Object\]/, /\bNaN\b/, /\b(?:admin|adminSettings|adminHealth|adminOps|public|error|validation|state|action)\.[a-zA-Z][\w-]*(?:\.[\w-]+)+/]) {
    const m = re.exec(text);
    if (m) bad.push(oneLine(text.slice(Math.max(0, m.index - 30), m.index + 60), 100));
  }
  for (const s of secrets) if (s && text.includes(s)) bad.push(`a secret is shown in clear (…${s.slice(-4)})`);
  return bad;
}
/** One pass of a screen in Arabic: right-to-left document, Arabic title, no raw text. One line for `rec.seen`. */
export async function arabicPass(page: Page, path: string): Promise<{ dir: string | null; title: string; arabic: boolean; raw: string[] }> {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });
  const dir = await page.locator('html').getAttribute('dir');
  const title = oneLine(await page.getByRole('heading', { level: 1 }).innerText(), 120);
  return { dir, title, arabic: /[\u0600-\u06FF]/.test(title), raw: await rawTexts(page) };
}
/** What the write routes answer to a platform user: « PUT /admin/maintenance → 403 FORBIDDEN ». */
export async function tryAll(request: APIRequestContext, a: Mod, calls: [Method, string, unknown?][]): Promise<{ line: string; statuses: number[] }> {
  const statuses: number[] = [];
  const parts: string[] = [];
  for (const [method, path, data] of calls) {
    const r = await adm(request, a, method, path, data ?? (method === 'GET' || method === 'DELETE' ? undefined : {}), method === 'POST' ? idem() : {});
    statuses.push(r.status);
    parts.push(`${method} ${path} → ${r.status}${r.error?.code ? ` ${r.error.code}` : ''}`);
  }
  return { line: parts.join(' ; '), statuses };
}
