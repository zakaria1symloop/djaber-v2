// Helpers of the « admin-core » workflow cases (admin-core.spec.ts): the platform admin's overview, workspaces, users,
// read-only viewers, platform team and audit log, each checked together with what the merchant sees afterwards.
//
// The accounts of the RUN: one platform admin per role (super_admin, support, moderator, finance, read), each with 2FA.
// They are created once (each one waits for a free 30 s code) and kept in a file of the OS temp folder keyed by the
// runner's process id: a case that fails restarts the Playwright worker, which then reads the same accounts again.
// `WFADM_REUSE=1` keeps them between runs too (only while writing cases). No case changes these five accounts: the cases
// about roles, 2FA and sessions make their own targets (`invitedMember`, `platformAdmin`).
//
// Nothing here changes a platform-wide setting. Every shop is « QA adm … », every reason is « QA adm … <unique> » — the
// audit row of an action is found by that reason.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type APIRequestContext, type Browser, type Locator, type Page } from '@playwright/test';
import { API, PASSWORD, authHeaders, createAccount, mailLink, totp, waitForMail, type Account } from '../../e2e/support/m1';
import { platformAdmin, type PlatformRole } from '../../e2e/support/m10-help';
import { loginAdmin, type ModAdmin } from '../../e2e/support/m10-mod';
import { setupShop, type Shop } from '../../e2e/support/m4-real';
import { asShop, must, type Answer } from './moderation';

type Json = Record<string, unknown>;
export type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const window30 = () => Math.floor(Date.now() / 30_000);

/* ---------- the platform admins of the run ---------- */
export type Adm = ModAdmin;
export const ROLES: PlatformRole[] = ['super_admin', 'support', 'moderator', 'finance', 'read'];
export type Team = Record<PlatformRole, Adm> & { createdAt: number; runner: number };
const SESSION_FILE = join(tmpdir(), 'djaber-wfadmcore-session.json');
const save = (t: Team) => writeFileSync(SESSION_FILE, JSON.stringify(t, null, 1));
/** Written after every case: the tokens and the last 2FA window used must survive a worker restart. */
export const keepTeam = save;

export async function openTeam(request: APIRequestContext): Promise<Team> {
  if (existsSync(SESSION_FILE)) {
    try {
      const t = JSON.parse(readFileSync(SESSION_FILE, 'utf8')) as Team;
      if (t.runner === process.ppid || (process.env.WFADM_REUSE === '1' && Date.now() - t.createdAt < 5 * 3600_000)) {
        t.runner = process.ppid;
        save(t);
        return t;
      }
    } catch {
      /* unreadable: new accounts below */
    }
  }
  const made = {} as Record<PlatformRole, Adm>;
  for (const role of ROLES) made[role] = { ...(await platformAdmin(request, role, 'qaadm')), usedWindow: window30() };
  const t: Team = { ...made, createdAt: Date.now(), runner: process.ppid };
  save(t);
  return t;
}

/** A 2FA code of a 30 s window this account has not used yet (a code is accepted once per window). */
export async function nextCode(a: Adm): Promise<string> {
  while (window30() <= a.usedWindow || 30_000 - (Date.now() % 30_000) < 4_000) await sleep(1_000);
  a.usedWindow = window30();
  return totp(a.secret);
}

/** `POST /auth/login` then the 2FA step. */
export async function adminLogin(request: APIRequestContext, a: Adm) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const login = await request.post(`${API}/auth/login`, { data: { email: a.email, password: a.password } });
    if (!login.ok()) throw new Error(`login ${a.email} → ${login.status()} ${await login.text()}`);
    const { mfaToken } = ((await login.json()) as { data: { mfaToken?: string } }).data;
    if (!mfaToken) throw new Error(`login ${a.email}: no 2FA step`);
    const verify = await request.post(`${API}/auth/2fa/verify`, { data: { mfaToken, code: await nextCode(a) } });
    if (verify.ok()) {
      a.accessToken = ((await verify.json()) as { data: { accessToken: string } }).data.accessToken;
      return;
    }
    // a code of this window was used by a worker that stopped before saving: once more with the next window
    if (attempt === 1) throw new Error(`2FA ${a.email} → ${verify.status()} ${await verify.text()}`);
  }
}

/* ---------- API calls that give back the status and the error, never throw on a refusal ---------- */
export type Reply<T = any> = Answer<T> & { params?: Json | null };
async function read<T>(res: Awaited<ReturnType<APIRequestContext['fetch']>>): Promise<Reply<T>> {
  const body = (await res.json().catch(() => null)) as { data?: T; meta?: Json; error?: { code: string; message: string; fields?: Record<string, string>; params?: Json } } | null;
  return { status: res.status(), ok: res.ok(), data: body?.data as T, meta: body?.meta, error: body?.error, params: body?.error?.params ?? null };
}
/** As a platform admin (logs in again through 2FA when the 15-minute token has expired). */
export async function asAdm<T = any>(request: APIRequestContext, a: Adm, method: Method, path: string, data?: unknown, extra: Record<string, string> = {}): Promise<Reply<T>> {
  const once = () => request.fetch(`${API}${path}`, { method, headers: { Authorization: `Bearer ${a.accessToken}`, 'Accept-Language': 'fr', ...extra }, ...(data === undefined ? {} : { data }) });
  let res = await once();
  if (res.status() === 401) {
    await adminLogin(request, a);
    res = await once();
  }
  return read<T>(res);
}
/** With no account, or with a token given as is (never logged in again): logins, password links, impersonation tokens. */
export async function anon<T = any>(request: APIRequestContext, method: Method, path: string, data?: unknown, headers: Record<string, string> = {}): Promise<Reply<T>> {
  return read<T>(await request.fetch(`${API}${path}`, { method, headers: { 'Accept-Language': 'fr', ...headers }, ...(data === undefined ? {} : { data }) }));
}
/** As the merchant with the token it holds now (no refresh): what a session that was closed by the admin answers. */
export const asIs = <T = any>(request: APIRequestContext, a: Account, method: Method, path: string, data?: unknown) => anon<T>(request, method, path, data, authHeaders(a));
/** Under a read-only impersonation session (D21-bis): the session token + its id + the target workspace. */
export const asImp = <T = any>(request: APIRequestContext, s: { token: string; sessionId: string }, workspaceId: string, method: Method, path: string, data?: unknown) =>
  anon<T>(request, method, path, data, { Authorization: `Bearer ${s.token}`, 'X-Impersonation-Session': s.sessionId, 'X-Workspace-Id': workspaceId, ...(method === 'GET' ? {} : { 'Idempotency-Key': randomUUID() }) });
export const idem = () => ({ 'Idempotency-Key': randomUUID() });
/** « 403 FORBIDDEN « Action non autorisée. » {fields} » or the status alone. */
export const said = (r: Reply) =>
  r.ok ? String(r.status) : `${r.status} ${r.error?.code ?? '?'} « ${r.error?.message ?? ''} »${r.error?.fields ? ` fields ${JSON.stringify(r.error.fields)}` : ''}${r.params && Object.keys(r.params).length ? ` ${JSON.stringify(r.params)}` : ''}`;
export const codeOf = (r: Reply) => (r.ok ? null : (r.error?.code ?? '?'));
export { must };

/** `POST /auth/login` of a merchant: the answer (tokens, a 2FA step, or the refusal). */
export const tryLogin = (request: APIRequestContext, email: string, password: string) => anon<{ accessToken?: string; mfaToken?: string }>(request, 'POST', '/auth/login', { email, password });

/* ---------- names, reasons ---------- */
let seq = 0;
export const uid = () => `${Date.now().toString(36).slice(-4)}${(seq++).toString(36)}${randomUUID().slice(0, 3)}`;
/** A reason nobody else typed (≥ 10 characters): the audit row of the action is found by it. */
export const why = (what: string) => `QA adm ${what} ${uid()}`;

/* ---------- shops ---------- */
export type QaShop = { owner: Account; id: string; name: string; shop?: Shop };
/**
 * An own shop « QA adm <tag> <unique> ». `pages: true` = verified e-mail, the fake Facebook / Instagram pages connected
 * and three products (the shop of the other workflow files); otherwise an onboarded owner and nothing else.
 */
export async function newShop(request: APIRequestContext, tag: string, o: { pages?: boolean } = {}): Promise<QaShop> {
  const name = `QA adm ${tag} ${uid()}`;
  const shop = o.pages ? await setupShop(request, `qaadm-${tag}`, { products: true, pages: true }) : undefined;
  const owner = shop?.owner ?? (await createAccount(request, { prefix: `qaadm-${tag}`, finishOnboarding: true }));
  await must(asShop(request, owner, 'PATCH', '/workspace', { name }), `name the shop « ${name} »`);
  return { owner, id: owner.workspaceId!, name, shop };
}

/* ---------- what the admin reads ---------- */
export type WsRow = {
  id: string; name: string; status: string; subscriptionStatus: string; trustLevel: string;
  owner: { id: string; email: string; firstName: string; lastName: string } | null; plan: { slug: string; name: string };
  credits: { used: number; limit: number; exhausted: boolean; pack: number }; pages: { count: number }; actions: { key: string; enabled: boolean; reasonCode?: string }[];
};
export type WsDetail = WsRow & {
  suspendedAt: string | null; suspendReason: string | null; suspendNote: string | null; deletionScheduledAt: string | null;
  subscription: { planName: string; currentPeriodEnd: string; trialEndsAt: string | null } | null;
  creditsDetail: { plan: number; packs: number; lastGrant: { credits: number; reason: string | null; at: string } | null };
  channels: { id: string; name: string; platform: string; status: string }[]; counts: { members: number; products: number };
};
export const wsDetail = (request: APIRequestContext, a: Adm, id: string) => must(asAdm<WsDetail>(request, a, 'GET', `/admin/workspaces/${id}`), 'workspace detail');
export const wsRows = async (request: APIRequestContext, a: Adm, query: string) => (await must(asAdm<WsRow[]>(request, a, 'GET', `/admin/workspaces?pageSize=100&${query}`), `workspaces ?${query}`)) ?? [];
export const wsText = (w: WsDetail) =>
  `« ${w.name} » status ${w.status}${w.suspendReason ? ` (reason ${w.suspendReason}, detail « ${w.suspendNote} »)` : ''}${w.deletionScheduledAt ? ` deletion ${w.deletionScheduledAt.slice(0, 10)}` : ''}, subscription ${w.subscriptionStatus}, pages ${w.pages.count}`;
export const actionOf = (row: { actions: { key: string; enabled: boolean; reasonCode?: string }[] }, key: string) => {
  const a = row.actions.find((x) => x.key === key);
  return a ? (a.enabled ? 'offered' : `greyed (${a.reasonCode ?? 'no reason'})`) : 'absent';
};

export type UserRow = { id: string; email: string; firstName: string; lastName: string; status: string; emailVerified: boolean; totpEnabled: boolean; platformRole: string; workspaces: { id: string; name: string; role: string }[]; actions: { key: string; enabled: boolean; reasonCode?: string }[] };
export type UserDetail = UserRow & { locale: string; blockedAt: string | null; blockReason: string | null; ownedWorkspaceId: string | null; sessions: { familyId: string; device: string | null; ip: string | null }[]; deletion: { id: string; status: string; scheduledAt: string | null; blockedReason: string | null } | null };
/** The admin row of an account, found by its e-mail. */
export async function userOf(request: APIRequestContext, a: Adm, email: string): Promise<UserRow> {
  const rows = (await must(asAdm<UserRow[]>(request, a, 'GET', `/admin/users?q=${encodeURIComponent(email)}`), `user ${email}`)) ?? [];
  const row = rows.find((r) => r.email === email);
  if (!row) throw new Error(`no admin row for ${email}`);
  return row;
}
export const userDetail = (request: APIRequestContext, a: Adm, id: string) => must(asAdm<UserDetail>(request, a, 'GET', `/admin/users/${id}`), 'user detail');
export const userText = (u: UserDetail) =>
  `${u.email}: status ${u.status}${u.blockReason ? ` (« ${u.blockReason} »)` : ''}, e-mail ${u.emailVerified ? 'verified' : 'NOT verified'}, 2FA ${u.totpEnabled ? 'on' : 'off'}, platform role ${u.platformRole}, ${u.sessions.length} session(s), shops [${u.workspaces.map((w) => `${w.name}:${w.role}`).join(', ')}]${u.deletion ? `, deletion ${u.deletion.status}${u.deletion.blockedReason ? ` ${u.deletion.blockedReason}` : ''}` : ''}`;

export type Member = { userId: string; email: string; platformRole: string; totpEnabled: boolean; accessBlocked: boolean; twoFaRequiredFrom: string | null; actions: { key: string; enabled: boolean; reasonCode?: string }[] };
export type TeamDto = { members: Member[]; invitations: { id: string; email: string; platformRole: string; expiresAt: string; acceptedAt: string | null }[] };
export const teamOf = (request: APIRequestContext, a: Adm) => must(asAdm<TeamDto>(request, a, 'GET', '/admin/platform-members'), 'platform members');

export type DelReq = { id: string; source: string; status: string; scheduledAt: string | null; user: { email: string } | null; workspaces: { id: string; name: string; role: string }[]; blockedReason: string | null; blockedReasons: string[]; membershipsRemoved: boolean; actions: { key: string; enabled: boolean; reasonCode?: string }[] };
/** The newest deletion request of an account in the admin queue (`null` when there is none). */
export async function deletionOf(request: APIRequestContext, a: Adm, email: string): Promise<DelReq | null> {
  const rows = (await must(asAdm<DelReq[]>(request, a, 'GET', `/admin/deletion-requests?q=${encodeURIComponent(email)}&pageSize=50`), 'deletion queue')) ?? [];
  return rows.find((r) => r.user?.email === email) ?? rows[0] ?? null;
}
export const delText = (d: DelReq | null) => (d ? `request ${d.status}${d.blockedReasons.length ? ` [${d.blockedReasons.join(', ')}]` : ''}, source ${d.source}, due ${d.scheduledAt?.slice(0, 10) ?? '—'}, memberships removed ${d.membershipsRemoved}, shops [${d.workspaces.map((w) => w.name).join(', ')}]` : 'NO deletion request');

/* ---------- the audit log ---------- */
export type AuditRow = {
  id: string; at: string; action: string; reason: string | null; before: unknown; after: unknown;
  actor: { type: string; id: string | null; name: string | null; role: string | null } | null;
  target: { entity: string; id: string | null; label: string | null; workspace?: { id: string; name: string } | null } | null;
  context: { ip: string | null; userAgent: string | null; impersonationSessionId: string | null } | null;
};
const qs = (o: Record<string, string | undefined>) => Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join('&');
export async function auditRows(request: APIRequestContext, a: Adm, filter: Record<string, string | undefined>): Promise<{ rows: AuditRow[]; total: number }> {
  const r = await asAdm<AuditRow[]>(request, a, 'GET', `/admin/audit-logs?${qs({ period: '24h', pageSize: '100', ...filter })}`);
  if (!r.ok) throw new Error(`audit log → ${said(r)}`);
  return { rows: r.data ?? [], total: Number((r.meta as { total?: number } | undefined)?.total ?? (r.data ?? []).length) };
}
/** The audit rows whose reason is the one typed by the case (waited for: some rows are written after the answer). */
export async function auditBy(request: APIRequestContext, a: Adm, reason: string, o: { min?: number; timeoutMs?: number } = {}): Promise<AuditRow[]> {
  const end = Date.now() + (o.timeoutMs ?? 15_000);
  for (;;) {
    const rows = (await auditRows(request, a, { q: reason })).rows.filter((r) => (r.reason ?? '').includes(reason));
    if (rows.length >= (o.min ?? 1) || Date.now() > end) return rows;
    await sleep(700);
  }
}
export const auditLine = (rows: AuditRow[]) =>
  rows.length
    ? rows.map((r) => `${r.action} by ${r.actor?.name ?? '?'} (${r.actor?.role ?? r.actor?.type ?? '?'}) on ${r.target?.entity ?? '?'} « ${r.target?.label ?? r.target?.id ?? '?'} »${r.target?.workspace ? ` — ${r.target.workspace.name}` : ''}, reason « ${r.reason ?? '—'} », ip ${r.context?.ip ?? '—'}`).join(' ; ')
    : 'NO audit row';

/* ---------- actions used by several cases (through the API; the screen is driven where the case is about it) ---------- */
export const suspend = (request: APIRequestContext, a: Adm, id: string, note: string, reason = 'other', notifyOwner = true) => asAdm<WsDetail>(request, a, 'POST', `/admin/workspaces/${id}/suspend`, { reason, note, notifyOwner });
export const reactivate = (request: APIRequestContext, a: Adm, id: string, reason: string) => asAdm<WsDetail>(request, a, 'POST', `/admin/workspaces/${id}/reactivate`, { reason });
export const grant = (request: APIRequestContext, a: Adm, id: string, credits: number, reason: string, type = 'commercial') => asAdm(request, a, 'POST', `/admin/workspaces/${id}/credits`, { credits, type, reason }, idem());
export const scheduleDeletion = (request: APIRequestContext, a: Adm, shop: QaShop, reason: string, confirmName = shop.name) => asAdm<WsDetail>(request, a, 'POST', `/admin/workspaces/${shop.id}/schedule-deletion`, { confirmName, reason });
export const cancelDeletion = (request: APIRequestContext, a: Adm, id: string, reason: string) => asAdm<WsDetail>(request, a, 'DELETE', `/admin/workspaces/${id}/schedule-deletion`, { reason });
export const userAction = (request: APIRequestContext, a: Adm, userId: string, action: 'resend-verification' | 'reset-password' | 'disable-2fa' | 'revoke-sessions' | 'block' | 'unblock', reason: string, extra: Json = {}) =>
  asAdm<UserDetail>(request, a, 'POST', `/admin/users/${userId}/${action}`, { reason, ...extra });
export type Impersonation = { sessionId: string; token: string; expiresAt: string };
export const impersonate = (request: APIRequestContext, a: Adm, workspaceId: string, reason: string) => asAdm<Impersonation>(request, a, 'POST', '/admin/impersonation/sessions', { workspaceId, reason }, idem());

/* ---------- platform members made by a case ---------- */
/**
 * A platform member invited by the super admin (`@djaber.ai`, the only domain a role may be given to): invitation →
 * the link of the e-mail (dev mailbox, nothing leaves this PC) → password chosen. `twoFa: true` enrols 2FA too and
 * signs in through it, so the member can use the admin.
 */
export async function invitedMember(request: APIRequestContext, sa: Adm, role: PlatformRole, o: { twoFa?: boolean } = {}): Promise<Adm & { invitationId: string }> {
  const email = `qa-adm-${uid()}@djaber.ai`;
  const before = Date.now() - 2_000;
  const inv = await must(asAdm<{ id: string }>(request, sa, 'POST', '/admin/platform-members/invitations', { email, platformRole: role }, idem()), `invite ${email}`);
  const mail = await waitForMail(email, /^platform\/invitation$/, { after: before, timeoutMs: 40_000 });
  const token = new URLSearchParams(mailLink(mail).split('?')[1]).get('token');
  const set = await anon<{ accessToken?: string }>(request, 'POST', '/auth/reset-password', { token, password: PASSWORD });
  if (!set.ok) throw new Error(`password of the invited member → ${said(set)}`);
  const m: Adm & { invitationId: string } = { email, password: PASSWORD, firstName: email.split('@')[0]!, lastName: '', accessToken: set.data?.accessToken ?? '', workspaceId: null, secret: '', role, usedWindow: 0, invitationId: inv.id };
  if (o.twoFa) {
    const setup = await anon<{ secret: string }>(request, 'POST', '/auth/2fa/setup', {}, { Authorization: `Bearer ${m.accessToken}` });
    if (!setup.ok) throw new Error(`2FA setup of the invited member → ${said(setup)}`);
    m.secret = setup.data.secret;
    const enable = await anon(request, 'POST', '/auth/2fa/enable', { code: await nextCode(m) }, { Authorization: `Bearer ${m.accessToken}` });
    if (!enable.ok) throw new Error(`2FA enable of the invited member → ${said(enable)}`);
    await adminLogin(request, m);
  }
  return m;
}

/* ---------- browser ---------- */
const adminPages = new Map<string, Page>();
/** One logged-in browser page per platform admin (password + 2FA once), then a plain navigation to `path`. */
export async function adminPage(browser: Browser, a: Adm, path: string): Promise<Page> {
  const known = adminPages.get(a.email);
  if (known && !known.isClosed()) {
    await known.goto(path);
    return known;
  }
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-DZ', timezoneId: 'Africa/Algiers', baseURL: 'http://localhost:3010' });
  const page = await context.newPage();
  try {
    await loginAdmin(page, a, '/fr/admin');
  } catch {
    // the code of this window was refused (used by a worker that stopped before saving): once more with the next one
    a.usedWindow = window30();
    await loginAdmin(page, a, '/fr/admin');
  }
  adminPages.set(a.email, page);
  await page.goto(path);
  return page;
}
/** A separate browser (own cookies) for somebody who is not signed in: the login screen of a blocked user, a new owner… */
export async function guestPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-DZ', timezoneId: 'Africa/Algiers', baseURL: 'http://localhost:3010' });
  return context.newPage();
}
export const line = (s: string | null | undefined, max = 500) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
/** The visible text of a test id (one line), '' when it is not on the page. */
export const textOf = async (page: Page, testId: string, max = 700) => line(await page.getByTestId(testId).first().innerText({ timeout: 8_000 }).catch(() => ''), max);
/** The row of a list by a text it holds (name, e-mail). */
export const rowOf = (page: Page, text: string) => page.locator('tr', { hasText: text }).first();
/** Opens the « Actions » menu of a row (found by a text it holds, or given) and returns the names of its items (`*` = greyed). */
export async function menuOf(page: Page, row: string | Locator): Promise<string[]> {
  await (typeof row === 'string' ? rowOf(page, row) : row).getByRole('button', { name: 'Actions' }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  return page.getByRole('menuitem').evaluateAll((els) => els.map((e) => `${(e.textContent ?? '').replace(/\s+/g, ' ').trim()}${e.hasAttribute('data-disabled') || e.getAttribute('aria-disabled') === 'true' ? ' *' : ''}`));
}
/** The workspace sheet of the admin (`?sheet=<id>`), optionally on a tab. */
export async function openSheet(page: Page, workspaceId: string, tab?: 'members' | 'subscription' | 'credits' | 'channels' | 'agents' | 'audit') {
  await page.goto(`/fr/admin/workspaces?sheet=${workspaceId}${tab ? `&stab=${tab}` : ''}`);
  await expect(page.getByTestId('ws-sheet')).toBeVisible({ timeout: 30_000 });
}
/** The 403 state of an admin screen (« Votre rôle plateforme (…) ne permet pas cette action (403). »). */
export const forbiddenText = async (page: Page) => line(await page.getByText(/ne permet pas cette action \(403\)/).first().innerText({ timeout: 15_000 }).catch(() => ''));

/**
 * Texts that should never reach a person: « undefined », « null », « NaN », « [object Object] », a translation key, an
 * error code in capitals. `slugs: true` on the audit screens, whose action slugs (`user.block`) are data.
 */
export async function oddTexts(page: Page, selector = 'body', o: { slugs?: boolean } = {}): Promise<string[]> {
  const text = line(await page.locator(selector).first().innerText().catch(() => ''), 60_000);
  const checks: [string, RegExp][] = [
    ['« undefined »', /\bundefined\b/],
    ['« null »', /\bnull\b/],
    ['« NaN »', /\bNaN\b/],
    ['« [object Object] »', /\[object Object\]/],
    ['an error code', /\b[A-Z]{2,}(?:_[A-Z0-9]{2,})+\b/],
    ['an unfilled placeholder', /\{[a-zA-Z_]+\}/],
  ];
  if (!o.slugs) checks.push(['a translation key', /\b(?:admin|common|validation|enum|errors?|state|shell)\.[a-zA-Z0-9_]+\.[a-zA-Z0-9_.]+\b/]);
  const out: string[] = [];
  for (const [what, re] of checks) {
    const m = re.exec(text);
    if (m) out.push(`${what}: « …${text.slice(Math.max(0, m.index - 40), m.index + m[0].length + 30)}… »`);
  }
  return out;
}

/** One Arabic screen: direction, horizontal overflow of the page and of an open dialog, Arabic heading, odd texts. */
export async function rtlLook(page: Page, o: { slugs?: boolean } = {}) {
  const m = await page.evaluate(() => {
    const d = document.documentElement;
    const dlg = document.querySelector('[role="dialog"]');
    const r = dlg?.getBoundingClientRect();
    const h1 = document.querySelector('h1')?.textContent ?? '';
    return { dir: d.getAttribute('dir') ?? getComputedStyle(d).direction, lang: d.getAttribute('lang') ?? '', overflow: d.scrollWidth - d.clientWidth, dialogOut: r ? r.left < -1 || r.right > window.innerWidth + 1 : false, h1 };
  });
  return { ...m, arabicTitle: /[\u0600-\u06FF]/.test(m.h1), odd: await oddTexts(page, 'body', o) };
}
export const rtlText = (where: string, r: Awaited<ReturnType<typeof rtlLook>>) => `${where}: dir=${r.dir}, lang=${r.lang}, title « ${line(r.h1, 60)} », horizontal overflow ${r.overflow}px${r.dialogOut ? ', DIALOG OUT OF THE WINDOW' : ''}${r.odd.length ? `, odd texts: ${r.odd.join(' | ')}` : ''}`;

/* ---------- audit export ---------- */
export type Job = { id: string; status: string; resultUrl: string | null; result: { format?: string; rows?: number; sha256?: string } | null; expiresAt?: string | null };
export async function waitJob(request: APIRequestContext, a: Adm, jobId: string, timeoutMs = 90_000): Promise<Job> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const job = await must(asAdm<Job>(request, a, 'GET', `/admin/jobs/${jobId}`), 'export job');
    if (['done', 'partial', 'failed', 'cancelled'].includes(job.status) || Date.now() > end) return job;
    await sleep(1_000);
  }
}
/** The exported file (local storage of this PC only: any other host is refused). */
export async function exportedFile(request: APIRequestContext, a: Adm, url: string): Promise<{ status: number; text: string }> {
  const u = new URL(url, API);
  if (!['localhost', '127.0.0.1'].includes(u.hostname)) throw new Error(`the export link leaves this PC (${u.hostname}): not followed`);
  const res = await request.get(u.toString(), { headers: { Authorization: `Bearer ${a.accessToken}` } });
  return { status: res.status(), text: await res.text() };
}
/** Signed CSV: first line `# sha256=<hex>`; the hash is the one of everything after that line. */
export function csvSignature(text: string) {
  const nl = text.indexOf('\n');
  const first = text.slice(0, nl).trim();
  const rest = text.slice(nl + 1);
  const claimed = /^#\s*sha256=([0-9a-f]{64})$/i.exec(first)?.[1]?.toLowerCase() ?? null;
  const actual = createHash('sha256').update(rest, 'utf8').digest('hex');
  const lines = rest.split('\n').filter((l) => l.trim() !== '');
  return { first, claimed, actual, header: lines[0] ?? '', rows: Math.max(0, lines.length - 1), body: rest };
}
