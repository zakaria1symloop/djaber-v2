// Helpers of the « admin-trust » workflow cases (admin-trust.spec.ts — super admin campaign of 22/12/2026):
// ADM-11 `/admin/reports` (abuse reports, platform blocked words, platform blacklist, automatic rules, monthly export),
// ADM-12 `/admin/support` + `/admin/support/[id]` (tickets, canned replies) and the parts of ADM-10 `/admin/moderation`
// that moderation.spec.ts (MOD-001…035) does not cover.
//
// Two shops « QA adm trust A / B » and four platform accounts (super admin, moderator, support, finance) are signed up
// ONCE per run and kept in a file of the OS temp folder keyed by the runner's process id (a failed case restarts the
// Playwright worker; each platform account costs a 30 s wait for a fresh 2FA code). Every case creates its own records
// (customers, reports, tickets, products, words) on top of them. Nothing here starts a server or touches another app.
//
// Reused, not copied: the API callers, the moderation queue helpers, the dev mailbox and the signed-in admin page of
// support/moderation.ts; the platform account factory of e2e/support/m10-help.ts; the parcel helpers of support/delivery.ts.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { API, type Account, createAccount } from '../../e2e/support/m1';
import { platformAdmin, sql, type PlatformRole } from '../../e2e/support/m10-help';
import { verifyEmail } from '../../e2e/support/m3-channels';
import { connectFakePages } from '../../e2e/support/m3-inbox';
import { activeAgent, refreshToken } from '../../e2e/support/m4-real';
import { addCourier, newOrder, send, trackPath } from './delivery';
import type { Recorder } from './kit';
import { approve, asMod, asShop, createProduct, itemOf, mailsTo, modPage, must, noticesOf, oneLine, type Answer, type Item, type Mail, type Mod, type Notice, type Product } from './moderation';

export { sql };
type Json = Record<string, unknown>;
const SESSION_FILE = join(tmpdir(), 'djaber-wfadm-trust-session.json');
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const window30 = () => Math.floor(Date.now() / 30_000);

/* ---------- the session of the file ---------- */
export type Trust = {
  /** « QA adm trust A … »: the shop that reports its customers and writes to the support */
  shopA: Account;
  nameA: string;
  /** « QA adm trust B … »: a second shop (the same phone in two shops, the shop an end customer reports) */
  shopB: Account;
  nameB: string;
  /** platform accounts, renamed « QA adm <rôle> » (their role is set in the development database, as platformAdmin() does) */
  sa: Mod;
  mod: Mod;
  sup: Mod;
  fin: Mod;
  /**
   * fake pages of shop A — set up by the first case that needs them: `channelId` = the Facebook page the active agent
   * answers on, `quietChannelId` = a second Facebook page without agent (nothing answers), `igChannelId` = the Instagram account
   */
  inbox?: { channelId: string; quietChannelId: string; igChannelId: string; agentId: string };
  /** a sent parcel of shop B and its public tracking page — set up by the first case that needs it */
  parcel?: { token: string; path: string; orderNumber: string };
  /** 5 letters that make every name of this run unique */
  stamp: string;
  createdAt: number;
  runner: number;
};
export const keepTrust = (s: Trust) => writeFileSync(SESSION_FILE, JSON.stringify(s, null, 1));

const ROLE_NAME: Record<Exclude<PlatformRole, 'read'>, string> = { super_admin: 'Superadmin', moderator: 'Moderatrice', support: 'Support', finance: 'Finance' };
async function admin(request: APIRequestContext, role: Exclude<PlatformRole, 'read'>): Promise<Mod> {
  const a = await platformAdmin(request, role, 'wfadm-trust');
  // told apart in the assignee columns and the « Assigner » lists: « QA adm Moderatrice », « QA adm Support »…
  await sql(`UPDATE "User" SET "firstName" = 'QA adm', "lastName" = $1 WHERE "email" = $2`, ROLE_NAME[role], a.email);
  return { ...a, firstName: 'QA adm', lastName: ROLE_NAME[role], usedWindow: window30() };
}
async function shop(request: APIRequestContext, letter: 'a' | 'b' | 'c', firstName: string, name: string): Promise<Account> {
  const a = await createAccount(request, { prefix: `wfadm-trust-${letter}`, firstName, finishOnboarding: true });
  await must(asShop(request, a, 'PATCH', '/workspace', { name }), `name the shop « ${name} »`);
  return a;
}

/**
 * The accounts of the file. First call of a run: two shops, four platform accounts (about 2 min 30: one fresh 2FA window
 * each). Later calls (worker restarted after a failed case): the same accounts, read back. `WFADM_REUSE=1` keeps them
 * between runs for 5 hours (only while writing cases).
 */
export async function openTrust(request: APIRequestContext): Promise<Trust> {
  if (existsSync(SESSION_FILE)) {
    try {
      const s = JSON.parse(readFileSync(SESSION_FILE, 'utf8')) as Trust;
      if (s.runner === process.ppid || (process.env.WFADM_REUSE === '1' && Date.now() - s.createdAt < 5 * 3600_000)) {
        await refreshToken(request, s.shopA);
        await refreshToken(request, s.shopB);
        s.runner = process.ppid;
        keepTrust(s);
        return s;
      }
    } catch {
      /* unreadable or refused: a new session below */
    }
  }
  const stamp = Date.now().toString(36).slice(-5);
  const nameA = `QA adm trust A ${stamp}`;
  const nameB = `QA adm trust B ${stamp}`;
  const shopA = await shop(request, 'a', 'Samira', nameA);
  const shopB = await shop(request, 'b', 'Karim', nameB);
  const sa = await admin(request, 'super_admin');
  const mod = await admin(request, 'moderator');
  const sup = await admin(request, 'support');
  const fin = await admin(request, 'finance');
  const s: Trust = { shopA, nameA, shopB, nameB, sa, mod, sup, fin, stamp, createdAt: Date.now(), runner: process.ppid };
  keepTrust(s);
  return s;
}
/** One more shop for a case that must not share its counters (hourly ticket limit, trust level, third shop of a rule). */
export const extraShop = (request: APIRequestContext, s: Trust, label: string) => shop(request, 'c', 'Nadia', `QA adm trust ${label} ${s.stamp}`);

/** Fake Messenger page + active agent of shop A (the local servers answer with the FAKE keyword brain). */
export async function inboxOf(request: APIRequestContext, s: Trust) {
  if (s.inbox) return s.inbox;
  await refreshToken(request, s.shopA);
  await verifyEmail(request, s.shopA);
  const pages = await connectFakePages(request, s.shopA);
  const [fb, fb2] = pages.filter((c) => c.platform === 'facebook');
  const ig = pages.find((c) => c.platform === 'instagram');
  if (!fb || !fb2 || !ig) throw new Error(`the fake pages of shop A are not all connected (${pages.map((c) => c.platform).join(', ') || 'none'})`);
  const agent = await activeAgent(request, s.shopA, { name: `Vendeur QA adm ${s.stamp}`, channelId: fb.id });
  s.inbox = { channelId: fb.id, quietChannelId: fb2.id, igChannelId: ig.id, agentId: agent.id };
  keepTrust(s);
  return s.inbox;
}
let senderSeq = Math.floor(Math.random() * 4000) + 5000;
/** A fake Messenger customer nobody used yet (« Client 5123 »). */
export const newSender = () => String(++senderSeq).slice(-4);

/* ---------- soft checks: every expected point is written to the row, the case fails once at its end ---------- */
export type Checks = { is: (what: string, ok: boolean, seen?: string) => boolean; info: (text: string) => void; end: () => void };
/**
 * `c.is('what the spec says', condition, 'what was seen')` writes « ✓ / ✗ what — seen: … » to the row at once (so the
 * matrix shows what was really seen even when the case fails later); `c.end()` fails the case with the list of ✗.
 */
export function checks(rec: Recorder): Checks {
  const failed: string[] = [];
  return {
    is(what, ok, seen) {
      rec.seen(`${ok ? '✓' : '✗'} ${what}${seen !== undefined ? ` — seen: ${seen}` : ''}`);
      if (!ok) failed.push(`${what}${seen !== undefined ? ` (seen: ${seen})` : ''}`);
      return ok;
    },
    info: (text) => rec.seen(`· ${text}`),
    end() {
      expect(failed, `not as the specs say:\n- ${failed.join('\n- ')}`).toEqual([]);
    },
  };
}
/** `status CODE « message »` of an API answer, for the row. */
export const said = (r: Answer) => (r.ok ? `${r.status} ok` : `${r.status} ${r.error?.code ?? '?'} « ${r.error?.message ?? ''} »${r.error?.fields ? ` fields ${JSON.stringify(r.error.fields)}` : ''}`);
/** Polls until `ok`; returns the last value (never throws). */
export async function waitFor<T>(read: () => Promise<T>, ok: (v: T) => boolean, timeoutMs = 20_000, everyMs = 600): Promise<T> {
  const end = Date.now() + timeoutMs;
  let v = await read();
  while (!ok(v) && Date.now() < end) {
    await sleep(everyMs);
    v = await read();
  }
  return v;
}

/* ---------- texts: nothing a person should not read ---------- */
/**
 * What a screen text must not carry (brief: « texts honest »): a raw error code (ADMIN_REASON_REQUIRED), a raw value
 * (merchant_user), an i18n key (adminSafety.panel.title), an unfilled placeholder ({count}), « undefined » / « null » /
 * « NaN » / « [object Object] ».
 * E-mail addresses and links are left out first.
 */
export function dishonest(text: string): string[] {
  const t = text.replace(/\S+@\S+/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/\b[\w-]+\.(?:ai|com|dz|app|png|jpg|csv|pdf)\b/g, ' ');
  const out = new Set<string>();
  for (const m of t.matchAll(/\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+\b/g)) out.add(m[0]);
  for (const m of t.matchAll(/\b[a-z][A-Za-z]+(?:\.[a-z][A-Za-z0-9_]+){2,}\b/g)) out.add(m[0]);
  for (const m of t.matchAll(/\b[a-z]{2,}(?:_[a-z0-9]+)+\b/g)) out.add(m[0]); // raw values: merchant_user, block_confirmed, blocked_by_workspaces
  for (const m of t.matchAll(/\{[a-zA-Z_]+\}/g)) out.add(m[0]);
  for (const m of t.matchAll(/\bundefined\b|\bnull\b|\bNaN\b|\[object Object\]/g)) out.add(m[0]);
  return [...out];
}
/** French interface words written without their accent (« Categorie », « Reponse »…). */
export const unaccented = (text: string) => [...new Set([...text.matchAll(/\b(?:reponse|numero|categorie|deja|priorite|cloture|resolu|envoye|assigne|traite|modere|securite|periode|gravite|supprime|enregistre)s?\b/gi)].map((m) => m[0]))];
/** One line for `c.is`: is the text free of codes, keys, placeholders and missing accents? */
export const honest = (c: Checks, where: string, text: string) => {
  const bad = [...dishonest(text), ...unaccented(text)];
  return c.is(`${where}: the text carries no raw code, no key, no « undefined », no missing accent`, bad.length === 0, bad.length ? bad.join(' · ') : 'clean');
};

/* ---------- the platform member's browser ---------- */
/** The signed-in page of a platform account (one per account for the whole file), opened on `path`. */
export async function adminOn(browser: Browser, a: Mod, path: string): Promise<Page> {
  const page = await modPage(browser, a);
  // an action or a wait without its own limit gives up after 20 s (step B of 22/12: a selector that never comes must not cost minutes)
  page.setDefaultTimeout(20_000);
  page.setDefaultNavigationTimeout(45_000);
  await page.goto(path);
  await expect(page.locator('main').first()).toBeVisible({ timeout: 20_000 });
  return page;
}
/** Text of the toasts on screen (`role=status` cards of the corner), one line. */
export const toasts = async (page: Page) => oneLine((await page.locator('[data-toast]').allInnerTexts()).join(' | '));
/** Waits for a toast matching `about`; returns every toast text seen (empty string when none came). */
export async function toastAbout(page: Page, about: RegExp, timeoutMs = 12_000): Promise<string> {
  const end = Date.now() + timeoutMs;
  let last = '';
  for (;;) {
    const now = await toasts(page);
    if (now) last = now;
    if (about.test(now) || Date.now() > end) return last;
    await sleep(250);
  }
}
/** The text of a locator when it is on screen, else ''. */
export const textOf = async (page: Page, selector: string, max = 1200) => ((await page.locator(selector).count()) ? oneLine(await page.locator(selector).first().innerText(), max) : '');
/** Opens the « Actions » menu of a table row and returns the labels offered, with « (désactivé) » on the greyed ones. */
export async function rowMenu(page: Page, row: ReturnType<Page['locator']>): Promise<string[]> {
  await row.getByRole('button', { name: 'Actions' }).click();
  const items = page.getByRole('menuitem');
  await expect(items.first()).toBeVisible({ timeout: 10_000 });
  const out: string[] = [];
  for (const it of await items.all()) out.push(`${oneLine(await it.innerText())}${(await it.getAttribute('aria-disabled')) === 'true' || (await it.isDisabled().catch(() => false)) ? ' (désactivé)' : ''}`);
  return out;
}
/**
 * The Arabic pass of a screen: text direction, horizontal overflow of the page, elements cut by the window's edge,
 * French interface words left in the page (the data of the cases is French and is not counted: only labels are listed).
 */
export async function rtlLook(page: Page): Promise<{ dir: string; lang: string; overflowPx: number; cut: string[]; french: string[]; text: string }> {
  const m = await page.evaluate(() => {
    const de = document.documentElement;
    const w = window.innerWidth;
    const cut: string[] = [];
    for (const el of Array.from(document.querySelectorAll('main button, main a, main th, main [role=tab], main h1, main h2, main label'))) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && (r.left < -1 || r.right > w + 1) && cut.length < 8) cut.push((el.textContent ?? '').trim().slice(0, 40));
    }
    return { dir: de.getAttribute('dir') ?? getComputedStyle(de).direction, lang: de.getAttribute('lang') ?? '', overflowPx: de.scrollWidth - de.clientWidth, cut };
  });
  const text = oneLine(await page.locator('main').first().innerText(), 6000);
  const french = [...new Set([...text.matchAll(/\b(?:Signalements?|Traiter|Assigner|Rejeter|Approuver|Résoudre|Répondre|Rouvrir|Aucun|Enregistrer|Annuler|Supprimer|Rechercher|Ouverts|Tous|Gravité|Motif|Priorité|Catégorie|Décision|Lecture seule|Mots bloqués|Règles automatiques|Urgents|Rejetés|Nouveau ticket)\b/g)].map((x) => x[0]))];
  return { ...m, french, text };
}

/* ---------- customers, reports (merchant side) ---------- */
/** An Algerian mobile number nobody else has in this database. */
export const phoneNew = () => `05${5 + Math.floor(Math.random() * 3)}${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
/** « 0551 23 45 67 » as the lists print it. */
export const phoneShown = (p: string) => `${p.slice(0, 4)} ${p.slice(4, 6)} ${p.slice(6, 8)} ${p.slice(8, 10)}`;
export type Client = { id: string; name: string; phone: string | null };
export const newClient = async (request: APIRequestContext, a: Account, name: string, phone: string | null = phoneNew()): Promise<Client> => {
  const c = await must(asShop<{ id: string }>(request, a, 'POST', '/clients', { name, ...(phone ? { phone } : {}) }), `create the customer « ${name} »`);
  return { id: c.id, name, phone };
};
export type ReportInput = { type?: 'customer' | 'conversation' | 'ai_message' | 'product'; clientId?: string; conversationId?: string; messageId?: string; productId?: string; reason?: string; details?: string; blockAlso?: boolean };
/** `POST /safety/reports` as a member of the shop: the answer, never thrown. */
export const sendReport = (request: APIRequestContext, a: Account, o: ReportInput) =>
  asShop<{ id?: string; status?: string }>(request, a, 'POST', '/safety/reports', { type: o.type ?? 'customer', reason: o.reason ?? 'harassment', details: o.details ?? 'Insultes répétées envers l’équipe (QA adm).', ...(o.clientId ? { clientId: o.clientId } : {}), ...(o.conversationId ? { conversationId: o.conversationId } : {}), ...(o.messageId ? { messageId: o.messageId } : {}), ...(o.productId ? { productId: o.productId } : {}), ...(o.blockAlso ? { blockAlso: true } : {}) });

export type Action = { key: string; enabled: boolean; reasonCode?: string; reasonParams?: Json };
export type Report = {
  id: string; type: string; reporterKind: string; reporter: { firstName: string; lastName: string } | null; reporterEmail: string | null; workspace: { id: string; name: string } | null;
  target: { kind: string; id: string; label: string; meta?: Record<string, string> }; reason: string; details: string | null; excerpt: { author: string; text: string; at: string; reported?: boolean }[];
  severity: string; status: string; assignee: { id?: string; firstName: string; lastName: string } | null; decision: string | null; decisionNote: string | null; blockRequested: boolean;
  slaDueAt: string; slaBreached: boolean; createdAt: string; resolvedAt: string | null; signals: string[]; actions: Action[];
};
/** The platform's reports about a shop (as author or as target), newest first. */
export const reportsOf = async (request: APIRequestContext, a: Mod, workspaceId: string, extra = '') => (await must(asMod<Report[]>(request, a, 'GET', `/admin/reports?workspaceId=${workspaceId}&pageSize=100${extra}`), 'platform reports of the shop')) ?? [];
/** Waits for the report the platform received about a target (customer id, conversation id, message id) or matching `pick`. */
export async function reportAbout(request: APIRequestContext, a: Mod, workspaceId: string, pick: string | ((r: Report) => boolean), timeoutMs = 20_000): Promise<Report> {
  const ok = typeof pick === 'string' ? (r: Report) => r.target.id === pick : pick;
  const rows = await waitFor(() => reportsOf(request, a, workspaceId), (list) => list.some(ok), timeoutMs);
  const hit = rows.find(ok);
  if (!hit) throw new Error(`the platform holds no such report for workspace ${workspaceId} (${rows.length} reports listed)`);
  return reportOf(request, a, hit.id);
}
export const reportOf = (request: APIRequestContext, a: Mod, id: string) => must(asMod<Report>(request, a, 'GET', `/admin/reports/${id}`), 'report detail');
export type Decision = 'block_confirmed' | 'platform_blacklist' | 'reported_to_meta' | 'dismissed' | 'more_info';
export const decide = (request: APIRequestContext, a: Mod, id: string, decision: Decision, note = 'Décision de test QA adm : extrait relu, motif vérifié.', notifyReporter = true) =>
  asMod<Report>(request, a, 'POST', `/admin/reports/${id}/decide`, { decision, note, notifyReporter });
export const assignReport = (request: APIRequestContext, a: Mod, id: string, assigneeId: string | null) => asMod(request, a, 'POST', `/admin/reports/${id}/assign`, { assigneeId });
export type ReportStats = { open: number; over24h: number; handled30d: number; merchantBlocks7d: number; merchantsReported30d: number; blockedWords: number; autoFiltered7d: number; tabs: { todo: number; customers: number; merchants: number; aiContent: number; done: number } };
export const reportStats = (request: APIRequestContext, a: Mod) => must(asMod<ReportStats>(request, a, 'GET', '/admin/reports/stats'), 'report stats');
/** A customer of shop `a` reported by its owner, found back on the platform. */
export async function reportedClient(request: APIRequestContext, s: Trust, a: Account, label: string, o: Omit<ReportInput, 'clientId' | 'type'> = {}) {
  const client = await newClient(request, a, `QA adm ${label}`);
  const sent = await sendReport(request, a, { ...o, clientId: client.id });
  if (!sent.ok) throw new Error(`report of « ${client.name} » → ${said(sent)}`);
  const report = await reportAbout(request, s.sa, a.workspaceId!, client.id);
  return { client, report, sent };
}
/** What the shop reads in « Vos signalements à Djaber » (`GET /safety/reports?scope=workspace`). */
export type MyReport = { id: string; type: string; reason: string; status: string; targetLabel?: string | null; decision?: string | null; resolvedAt?: string | null; createdAt: string } & Json;
export const myReports = async (request: APIRequestContext, a: Account) => (await asShop<MyReport[]>(request, a, 'GET', '/safety/reports?scope=workspace&pageSize=100')).data ?? [];
export type Block = { id: string; source: string; phone: string | null; reason?: string | null; client?: { id: string; name: string } | null } & Json;
export const blocksOf = async (request: APIRequestContext, a: Account) => (await asShop<Block[]>(request, a, 'GET', '/safety/blocks?pageSize=100')).data ?? [];
const digits = (p: string | null | undefined) => (p ?? '').replace(/\D/g, '').slice(-9);
/** The shop's block rows of a phone number (whatever the way it is stored: 0551…, +213551…). */
export const blocksOfPhone = async (request: APIRequestContext, a: Account, phone: string) => (await blocksOf(request, a)).filter((b) => digits(b.phone) === digits(phone));
export const blockPhone = (request: APIRequestContext, a: Account, phone: string) => asShop<Block>(request, a, 'POST', '/safety/blocks', { phone, reason: 'spam', note: 'QA adm : blocage manuel du marchand' });

/* ---------- platform lists: blocked words, blacklist ---------- */
export type Word = { word: string; locale?: string | null };
export const wordsOf = async (request: APIRequestContext, a: Mod) => (await must(asMod<{ words: Word[] }>(request, a, 'GET', '/admin/blocked-words'), 'platform blocked words')).words ?? [];
/** `PUT /admin/blocked-words` REPLACES the platform list: always sent as « the list read now ± the invented word ». */
export const saveWords = (request: APIRequestContext, a: Mod, words: Word[], reason?: string) =>
  asMod<{ words: Word[] }>(request, a, 'PUT', '/admin/blocked-words', { words: words.map((w) => ({ word: w.word, ...(w.locale ? { locale: w.locale } : {}) })), ...(reason ? { reason } : {}) });
export async function addWord(request: APIRequestContext, a: Mod, word: string) {
  if (!/zqxmod/.test(word)) throw new Error(`a platform word of this suite must be an invented word (zqxmod…), got « ${word} »`);
  const now = await wordsOf(request, a);
  return saveWords(request, a, [...now.filter((w) => w.word !== word), { word }], 'QA adm : mot inventé ajouté pour un test');
}
/** Takes the invented words of this suite out of the platform list and leaves every other word as it is (the `finally` of the cases). */
export async function dropWords(request: APIRequestContext, a: Mod, mine: (w: string) => boolean = (w) => /zqxmod/.test(w)) {
  const now = await wordsOf(request, a);
  if (now.some((w) => mine(w.word))) await saveWords(request, a, now.filter((w) => !mine(w.word)), 'QA adm : retrait du mot inventé après le test');
}
export type Blacklisted = { id: string; phone: string; reason?: string | null; revokedAt?: string | null } & Json;
export const blacklistOf = async (request: APIRequestContext, a: Mod, phone: string) =>
  ((await asMod<Blacklisted[]>(request, a, 'GET', `/admin/blacklist?q=${digits(phone)}&pageSize=100`)).data ?? []).filter((b) => digits(b.phone) === digits(phone));
export const blacklistAdd = (request: APIRequestContext, a: Mod, phone: string, reason = 'QA adm : numéro inventé mis sur la liste noire pour un test') => asMod<Blacklisted>(request, a, 'POST', '/admin/blacklist', { phone, reason });
export const blacklistRevoke = (request: APIRequestContext, a: Mod, id: string, reason = 'QA adm : levée après le test') => asMod(request, a, 'DELETE', `/admin/blacklist/${id}`, { reason });
/** Takes a phone off the platform blacklist if it is still on it (the `finally` of the cases). */
export async function dropBlacklist(request: APIRequestContext, a: Mod, phone: string) {
  for (const b of (await blacklistOf(request, a, phone)).filter((x) => !x.revokedAt)) await blacklistRevoke(request, a, b.id);
}

/* ---------- audit log, alerts, scheduled jobs ---------- */
export type Audit = { id: string; at: string; actor: { type: string; name: string; role: string | null }; action: string; target: { entity: string; id: string | null; label: string }; reason: string | null; after: Json | null };
/**
 * The audit lines of an action on one record since `since` (`GET /admin/audit-logs?action&q=<record id>`), waited for.
 * `action` may end with `*` (« report.* »).
 */
export async function auditOf(request: APIRequestContext, a: Mod, o: { action: string; entityId?: string; workspaceId?: string; since: number }, timeoutMs = 12_000): Promise<Audit[]> {
  const p = new URLSearchParams({ action: o.action, period: '24h', pageSize: '50' });
  if (o.entityId) p.set('q', o.entityId);
  if (o.workspaceId) p.set('workspaceId', o.workspaceId);
  const read = async () => ((await asMod<Audit[]>(request, a, 'GET', `/admin/audit-logs?${p}`)).data ?? []).filter((r) => Date.parse(r.at) >= o.since - 3_000);
  return waitFor(read, (rows) => rows.length > 0, timeoutMs);
}
export const auditLine = (rows: Audit[]) => (rows.length ? rows.map((r) => `${r.action} by ${r.actor.name} (${r.actor.role ?? r.actor.type}) on ${r.target.label} — reason « ${r.reason ?? '—'} »`).join(' ; ') : 'NO audit line');
export type Alert = { code: string; severity: string; params: Json; link: string };
export const alertsOf = async (request: APIRequestContext, a: Mod) => (await asMod<Alert[]>(request, a, 'GET', '/admin/alerts')).data ?? [];
/** « Lancer maintenant » of a scheduled job (ADM-06 health screen, `POST /admin/queues/scheduler/run-now { cron }`): the answer, never thrown. */
export const runCron = (request: APIRequestContext, a: Mod, cron: string) => asMod<{ jobId: string | null }>(request, a, 'POST', '/admin/queues/scheduler/run-now', { cron });

/* ---------- e-mails and notifications ---------- */
export type MailFull = Mail & { params?: Json };
/** Waits for an e-mail to `to` written after `after` that `pick` accepts; `null` after the delay. */
export async function mailOf(to: string, after: number, pick: (m: MailFull) => boolean, timeoutMs = 25_000): Promise<MailFull | null> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const hit = (mailsTo(to, after) as MailFull[]).find(pick);
    if (hit) return hit;
    if (Date.now() > end) return null;
    await sleep(800);
  }
}
export const mailText = (m: MailFull | null) => (m ? `e-mail « ${m.subject} » (template ${m.template}${m.params?.type ? `, type ${String(m.params.type)}` : ''}): ${oneLine(m.text, 260)}` : 'NO e-mail');
/** Waits for an in-app notification of the shop that `pick` accepts; `undefined` after the delay. */
export async function noticeOf(request: APIRequestContext, a: Account, pick: (n: Notice) => boolean, timeoutMs = 20_000): Promise<Notice | undefined> {
  return (await waitFor(() => noticesOf(request, a), (list) => list.some(pick), timeoutMs)).find(pick);
}
export const noticeText = (n: Notice | undefined) => (n ? `notification ${n.type}: « ${n.title} » — « ${oneLine(n.body, 160)} » ${oneLine(JSON.stringify(n), 400)}` : 'NO notification');
export const has = (n: unknown, piece: string) => JSON.stringify(n ?? '').includes(piece);

/* ---------- products (moderation gaps, parcels, orders) ---------- */
/** A product of the shop waiting in the platform queue, with its item. */
export async function waiting(request: APIRequestContext, s: Trust, a: Account, name: string, data: Json = {}): Promise<{ product: Product; item: Item }> {
  const product = await createProduct(request, a, { name, ...data });
  const item = await itemOf(request, s.sa, a, product.id, (i) => i.status === 'pending', 45_000);
  return { product, item };
}
/** A product of the shop validated by the super admin (what a manual order and the AI may sell). */
export async function sellable(request: APIRequestContext, s: Trust, a: Account, name: string, data: Json = {}): Promise<Product> {
  const product = await createProduct(request, a, { name, ...data });
  const item = await itemOf(request, s.sa, a, product.id, (i) => i.status === 'pending' || i.status === 'approved', 45_000);
  if (item.status === 'pending') await must(approve(request, s.sa, item.id), `approve « ${name} »`);
  await itemOf(request, s.sa, a, product.id, (i) => i.status === 'approved', 30_000);
  return product;
}
/** A manual order of one unit for a given phone (`POST /orders`): the answer, never thrown. */
export const orderFor = (request: APIRequestContext, a: Account, productId: string, phone: string, name = 'QA adm Client commande') =>
  asShop<{ id: string; number: string }>(request, a, 'POST', '/orders', { client: { name, phone }, items: [{ productId, quantity: 1 }], paymentMethod: 'cash', status: 'new' }, { 'Idempotency-Key': randomUUID() });

/** A sent parcel of shop B (fake courier) and the address of its public tracking page `/s/<token>`. */
export async function parcelOfB(request: APIRequestContext, s: Trust) {
  if (s.parcel) return s.parcel;
  await refreshToken(request, s.shopB);
  const courier = await addCourier(request, s.shopB, { provider: 'yalidine', displayName: `Yalidine QA adm ${s.stamp}`, isDefault: true });
  const product = await sellable(request, s, s.shopB, `Lampe QA adm colis ${s.stamp}`, { stock: 20 });
  const order = await newOrder(request, s.shopB, { productId: product.id, name: 'QA adm Client final' });
  const parcel = await send(request, s.shopB, order.id, courier.id);
  const token = new URL(parcel.publicTrackingUrl).pathname.split('/').pop()!;
  s.parcel = { token, path: trackPath(parcel).replace(/^\/fr/, ''), orderNumber: order.number };
  keepTrust(s);
  return s.parcel;
}
/** « Signaler ce vendeur » sent straight to the public route (the dev captcha accepts the token `fake-pass`): the answer, never thrown. */
export async function publicReport(request: APIRequestContext, token: string, o: { reason?: string; details?: string; email?: string; locale?: 'fr' | 'ar' | 'en' }): Promise<Answer> {
  const res = await request.post(`${API}/track/${token}/report`, { headers: { 'Accept-Language': o.locale ?? 'fr' }, data: { reason: o.reason ?? 'fraud', ...(o.details ? { details: o.details } : {}), ...(o.email ? { email: o.email } : {}), captchaToken: 'fake-pass' } });
  const body = (await res.json().catch(() => null)) as { data?: unknown; error?: Answer['error'] } | null;
  return { status: res.status(), ok: res.ok(), data: body?.data, error: body?.error };
}

/* ---------- support tickets ---------- */
export type TicketMessage = { id: string; authorKind: 'user' | 'support' | 'system'; body: string; attachments: { name: string; url: string; size: number }[]; at: string; isInternal?: boolean; cannedReplyKey?: string | null };
export type Ticket = {
  id: string; number: string; subject: string; category: string; priority: string; channel: string; status: string; createdAt: string; lastMessageAt: string; slaDueAt: string; slaHours: number; slaRemainingMin: number;
  slaBreached: boolean; satisfaction: number | null; messages: TicketMessage[]; context: Record<string, string>; workspace: { id: string; name: string; plan: string; status: string } | null;
  user: { id?: string; firstName: string; lastName: string; email: string; role: string | null }; assignee: { id?: string; firstName: string; lastName: string } | null; firstResponseAt: string | null; resolvedAt: string | null;
  escalatedAt: string | null; escalationNote: string | null; incident: { id: string; title: string } | null; previousTickets: { count: number; avgSatisfaction: number | null }; actions: Action[];
};
export type MyTicket = { id: string; number: string; status: string; awaitingMe?: boolean; satisfaction?: number | null; messages: TicketMessage[] } & Json;
/** `POST /support/tickets` as a member of the shop (the contact form of Aide): the answer, never thrown. */
export const sendTicket = (request: APIRequestContext, a: Account, o: { category?: string; priority?: 'normal' | 'urgent'; message: string; attachments?: string[] }) =>
  asShop<{ id: string; number: string }>(request, a, 'POST', '/support/tickets', { category: o.category ?? 'integrations', priority: o.priority ?? 'normal', message: o.message, context: { page: '/settings' }, ...(o.attachments ? { attachments: o.attachments } : {}) });
/**
 * A shop opens at most ten tickets an hour (10 FL-18 F-5, applied since 22/12): the cases of this file open about twenty on
 * shop A. Before a case opens one, the tickets of that shop that are ALREADY resolved or closed (those of the cases before)
 * are moved two hours back — every date of the ticket together, so its delays stay what they were — and the hourly
 * allowance is judged by SUP-014 alone, on a shop of its own.
 */
export const ticketRoom = (a: Account) =>
  sql(
    `UPDATE "SupportTicket" SET "createdAt" = "createdAt" - interval '2 hours', "slaDueAt" = "slaDueAt" - interval '2 hours', "firstResponseAt" = "firstResponseAt" - interval '2 hours',
       "resolvedAt" = "resolvedAt" - interval '2 hours', "closedAt" = "closedAt" - interval '2 hours', "escalatedAt" = "escalatedAt" - interval '2 hours'
     WHERE "workspaceId" = $1::uuid AND "status"::text IN ('resolved', 'closed') AND "createdAt" > now() - interval '1 hour'`,
    a.workspaceId,
  );
export async function newTicket(request: APIRequestContext, a: Account, message: string, o: { category?: string; priority?: 'normal' | 'urgent' } = {}) {
  await ticketRoom(a);
  return must(sendTicket(request, a, { ...o, message }), 'create the ticket');
}
export const ticketOf = (request: APIRequestContext, a: Mod, id: string) => must(asMod<Ticket>(request, a, 'GET', `/admin/support/tickets/${id}`), 'ticket (platform side)');
export const myTicket = (request: APIRequestContext, a: Account, id: string) => must(asShop<MyTicket>(request, a, 'GET', `/support/tickets/${id}`), 'ticket (shop side)');
export const myReply = (request: APIRequestContext, a: Account, id: string, body: string, attachments: string[] = []) => asShop<MyTicket>(request, a, 'POST', `/support/tickets/${id}/messages`, { body, attachments });
export const supReply = (request: APIRequestContext, a: Mod, id: string, body: string, o: { internal?: boolean; wait?: boolean; attachments?: string[]; cannedReplyKey?: string } = {}) =>
  asMod<Ticket>(request, a, 'POST', `/admin/support/tickets/${id}/messages`, { body, isInternal: !!o.internal, attachments: o.attachments ?? [], ...(o.wait ? { waitCustomer: true } : {}), ...(o.cannedReplyKey ? { cannedReplyKey: o.cannedReplyKey } : {}) });
export type TicketAction = 'assign' | 'resolve' | 'reopen' | 'wait-customer' | 'escalate' | 'link-incident';
export const supAct = (request: APIRequestContext, a: Mod, id: string, action: TicketAction, data: Json = {}) => asMod<Ticket>(request, a, 'POST', `/admin/support/tickets/${id}/${action}`, data);
/** Moves the SLA deadline of a ticket `minutes` into the past (a business hour cannot be waited for in a test). */
export const lateTicket = (id: string, minutes = 25) => sql(`UPDATE "SupportTicket" SET "slaDueAt" = now() - make_interval(mins => $2::int) WHERE "id" = $1::uuid`, id, minutes);
export type SupportStats = { open: number; overSla: number; medianFirstResponseMin: number | null; solvedFirstExchangePct: number; satisfactionAvg: number | null; topCategories: { category: string; count: number }[]; tabs: { open: number; mine: number; pendingCustomer: number; resolved: number; all: number } };
export const supportStats = (request: APIRequestContext, a: Mod) => must(asMod<SupportStats>(request, a, 'GET', '/admin/support/stats?period=30d'), 'support stats');
export const ticketsOf = async (request: APIRequestContext, a: Mod, query: string) => (await asMod<Ticket[]>(request, a, 'GET', `/admin/support/tickets?${query}`)).data ?? [];
export type Canned = { id: string; key: string; title: string; body: { fr: string; ar?: string; en?: string }; category: string | null };
export const cannedOf = async (request: APIRequestContext, a: Mod) => (await asMod<Canned[]>(request, a, 'GET', '/admin/support/canned-replies')).data ?? [];
/** Removes the canned replies this suite created (keys `/qa-adm-…`) — the `finally` of the case and the start of the file. */
export async function dropCanned(request: APIRequestContext, a: Mod) {
  for (const c of (await cannedOf(request, a)).filter((x) => x.key.startsWith('/qa-adm-'))) await asMod(request, a, 'DELETE', `/admin/support/canned-replies/${c.id}`);
}
/** One line of a ticket as the platform holds it. */
export const ticketLine = (t: Ticket) =>
  `#${t.number} ${t.status}, priority ${t.priority}, channel ${t.channel}, SLA ${t.slaHours} h (${t.slaBreached ? 'BREACHED' : `${t.slaRemainingMin} min left`}), assignee ${t.assignee ? `${t.assignee.firstName} ${t.assignee.lastName}` : 'nobody'}, first response ${t.firstResponseAt ? 'set' : 'not set'}, ${t.messages.length} messages [${t.messages.map((m) => `${m.authorKind}${m.isInternal ? '/internal' : ''}`).join(', ')}]`;

/** `POST /uploads { kind: ticket_attachment }` as a member of the shop (what the contact form does before sending): the upload id, or the refusal. */
export async function uploadAsShop(request: APIRequestContext, a: Account, file: { name: string; mimeType: string; buffer: Buffer }): Promise<Answer<{ id: string }>> {
  await refreshToken(request, a);
  const res = await request.post(`${API}/uploads`, { headers: { Authorization: `Bearer ${a.accessToken}`, ...(a.workspaceId ? { 'X-Workspace-Id': a.workspaceId } : {}) }, multipart: { file, kind: 'ticket_attachment' } });
  const body = (await res.json().catch(() => null)) as { data?: { id: string }; error?: Answer['error'] } | null;
  return { status: res.status(), ok: res.ok(), data: body?.data as { id: string }, error: body?.error };
}

export type { Mod, Answer, Item, Notice, Product };
