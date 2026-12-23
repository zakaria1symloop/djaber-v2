// Workflow cases « admin-core » — the platform admin's overview, workspaces (+ detail sheet and its dialogs,
// impersonation), users (+ user sheet), read-only viewers, platform team (roles, invitations, account deletion requests)
// and audit log. Catalogue (expected results, written from the specs before any run): `.local/qa/admin-test/plan-admin-core.md`.
//
// A case = the admin's action AND what follows from it: the merchant's API and screen, the AI, the e-mails of
// `.local/mail`, the notifications, the audit row (found by the unique reason typed in the case), what the other platform
// roles may or may not do. Each case makes its own shop « QA adm … ». Nothing global of the platform is changed here.
//
// Platform admins of the run: one per role, made once in `beforeAll` (see support/admin-core.ts). No serial mode.
import { test, type Page } from '@playwright/test';
import { mailLink, waitForMail, type Account } from '../e2e/support/m1';
import { createTicket } from '../e2e/support/m10-help';
import { activeAgent, customerSays, nextSender } from '../e2e/support/m4-real';
import { inviteMember } from '../e2e/support/m9';
import { creditsOf, credText, decide, ledgerOf, ledText, planCheckout, setCredits, shellBanner, subOf } from './support/billing';
import { expect, mainText, until, userPage, wfCase } from './support/kit';
import { asShop, createProduct, itemOf, mailAbout, mailLine, mailsTo, noticesOf, reject, summaryOf } from './support/moderation';
import {
  ROLES, actionOf, adminPage, anon, asAdm, asImp, asIs, auditBy, auditLine, auditRows, cancelDeletion, codeOf, csvSignature, delText, deletionOf, exportedFile, grant, guestPage, idem,
  impersonate, invitedMember, keepTeam, line, menuOf, must, newShop, nextCode, oddTexts, openSheet, openTeam, reactivate, rowOf, rtlLook, rtlText, said, scheduleDeletion, suspend, teamOf, textOf,
  tryLogin, uid, userAction, userDetail, userOf, userText, waitJob, why, wsDetail, wsRows, wsText, type Adm, type AuditRow, type Impersonation, type QaShop, type Reply, type Team,
} from './support/admin-core';

const A = 'admin-core';
// A control that is not on the page fails the step after 20 s (a case never waits for its whole time limit: 3 minutes at most).
test.use({ actionTimeout: 20_000, navigationTimeout: 45_000 });
let t: Team;

test.beforeAll(async ({ request }) => {
  test.setTimeout(600_000); // five platform admins, each through a 30 s 2FA window
  t = await openTeam(request);
});
test.afterEach(() => {
  if (t) keepTeam(t);
});

/* ---------- small things used by many cases ---------- */
const OTHERS = ROLES.filter((r) => r !== 'super_admin');
/** One screen judged by the Arabic pass: where, and what was measured there. */
type Look = [string, Awaited<ReturnType<typeof rtlLook>>];
const daysTo = (iso: string | null | undefined) => (iso ? (Date.parse(iso) - Date.now()) / 86_400_000 : Number.NaN);
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date());
const toast = (page: Page, text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible({ timeout: 20_000 });
const dlgText = async (page: Page, testId: string) => line(await page.getByTestId(testId).innerText({ timeout: 8_000 }).catch(() => ''), 900);
/** Opens the row menu and picks an item. */
async function pick(page: Page, row: string | ReturnType<typeof rowOf>, item: string | RegExp) {
  await menuOf(page, row);
  await page.getByRole('menuitem', { name: item }).click();
}
/** Clicks the primary button of an admin dialog when it is enabled; says whether it was. */
async function send(page: Page, dlg: string): Promise<boolean> {
  const b = page.getByTestId(`${dlg}-submit`);
  if (await b.isDisabled()) return false;
  await b.click();
  return true;
}
const notifTypes = async (request: Parameters<typeof noticesOf>[0], a: Account) => (await noticesOf(request, a)).map((n) => `[${n.type}] ${n.title}`);
type Overview = { kpis: { workspaces: { active: number; newInPeriod: number; suspended: number }; users?: { total: number; newInPeriod: number } }; series: { day: string; signups: number }[]; topWorkspaces: { id: string; name: string }[]; trialsExpiring: { id: string; name: string }[]; aiCostByModel: unknown[] };
type Alert = { code: string; severity: string; params: Record<string, unknown>; link: string | null };

/* ================================================================================================================== */
test.describe('ADW — overview and workspaces', () => {
  wfCase(
    {
      id: 'ADW-001', area: A, kind: 'workflow',
      title: 'Overview: the « Espaces » tile and the sign-ups of the chart count a shop created during the case',
      factors: { role: 'super_admin', period: '30 j then 7 j', data: 'one new shop' },
      steps: ['Read GET /admin/analytics', 'Sign up a shop', 'Read again', 'Open /fr/admin', 'Pick « 7 j » in the period picker'],
      expected: 'Active workspaces, new in period and the sign-ups of the chart each grow by at least 1; the tile shows the API figure; the six KPIs of ADM-01 (users — tile « comptes marchands », added on 22/12 —, workspaces, MRR, messages, credits, AI cost), the chart, the alerts, top workspaces, AI cost and trials are on the page; the period is in the URL (?period=7d).',
      spec: '03 §19 ADM-01 · 12 §26 Overview · 02-next-route-map §3.5 /admin',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const read = () => must(asAdm<Overview>(request, sa, 'GET', '/admin/analytics'), 'overview');
      const sum = (o: Overview) => o.series.reduce((n, d) => n + d.signups, 0);
      const before = await read();
      const shop = await newShop(request, 'kpi');
      const after = await until(read, (o) => o.kpis.workspaces.active > before.kpis.workspaces.active && sum(o) > sum(before), { timeoutMs: 30_000, everyMs: 1_500 });
      rec.seen(`API before: active ${before.kpis.workspaces.active}, new in period ${before.kpis.workspaces.newInPeriod}, sign-ups of the chart ${sum(before)}`);
      rec.seen(`API after creating « ${shop.name} »: active ${after.kpis.workspaces.active}, new in period ${after.kpis.workspaces.newInPeriod}, sign-ups ${sum(after)}`);

      const page = await adminPage(browser, sa, '/fr/admin');
      await expect(page.locator('[data-kpi="workspaces"]')).toBeVisible({ timeout: 30_000 });
      const now = await read();
      const tile = line(await page.locator('[data-kpi="workspaces"]').innerText());
      const usersTile = line(await page.locator('[data-kpi="users"]').innerText({ timeout: 8_000 }).catch(() => ''));
      const tiles = await page.locator('[data-kpi]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-kpi')}: ${(e.textContent ?? '').replace(/\s+/g, ' ').trim()}`));
      rec.seen(`tile « Espaces »: ${tile} (API now: active ${now.kpis.workspaces.active})`);
      rec.seen(`KPI tiles on the page: ${tiles.join(' | ')}`);
      const all = tiles.join(' ').toLowerCase();
      const named: [string, RegExp][] = [['users', /comptes marchands|utilisateur/], ['workspaces', /espace/], ['MRR', /mrr/], ['messages', /message|conversation/], ['credits', /crédit/], ['AI cost', /coût ia/]];
      const missing = named.filter(([, re]) => !re.test(all)).map(([n]) => n);
      rec.seen(missing.length ? `KPIs of ADM-01 not found on the page: ${missing.join(', ')}` : 'the six KPIs of ADM-01 are on the page');
      const panels = { chart: await page.getByTestId('overview-chart').count(), alerts: await page.getByTestId('overview-alerts').count(), trials: await page.getByTestId('trials-expiring').count() };
      rec.seen(`panels: chart ${panels.chart}, alerts ${panels.alerts}, trials expiring ${panels.trials}; top workspaces in the API ${now.topWorkspaces.length}, AI cost rows ${now.aiCostByModel.length}`);
      await rec.shot(page, 'overview');
      await page.getByTestId('period-picker').click();
      await page.getByRole('menuitem', { name: '7 j' }).click();
      await expect(page).toHaveURL(/period=7d/);
      // the tiles read « — » while the answer of the new period loads: wait for the figures before reading them again
      const usersTile7 = await until(async () => line(await page.locator('[data-kpi="users"]').innerText({ timeout: 8_000 }).catch(() => '')), (x) => /\d/.test(x), { timeoutMs: 20_000 });
      rec.seen(`after « 7 j »: ${page.url().split('/fr')[1]}; tile of the accounts then: ${usersTile7 || 'NOT drawn'}`);

      expect(after.kpis.workspaces.active, 'active workspaces grew').toBeGreaterThan(before.kpis.workspaces.active);
      expect(after.kpis.workspaces.newInPeriod, 'new in period grew').toBeGreaterThan(before.kpis.workspaces.newInPeriod);
      expect(sum(after), 'sign-ups of the chart grew').toBeGreaterThan(sum(before));
      expect(tile.replace(/\s/g, ''), 'the tile shows the API figure').toContain(String(now.kpis.workspaces.active));
      expect(panels).toEqual({ chart: 1, alerts: 1, trials: 1 });
      expect(missing, 'KPIs named by ADM-01').toEqual([]);
      rec.seen(`tile of the accounts: ${usersTile || 'NOT on the page'} (API: ${now.kpis.users?.total ?? '—'} accounts, ${now.kpis.users?.newInPeriod ?? '—'} new in the period)`);
      expect(now.kpis.users?.total ?? 0, 'fix 22/12: the overview API counts the merchant accounts').toBeGreaterThan(0);
      expect(usersTile.replace(/\s/g, ''), 'fix 22/12: the accounts tile shows the API figure').toContain(String(now.kpis.users?.total));
      expect(usersTile7.replace(/\s/g, ''), 'the total of the accounts does not depend on the period: same figure after « 7 j »').toMatch(/\d+comptesmarchands/i);
    },
  );

  wfCase(
    {
      id: 'ADW-002', area: A, kind: 'workflow',
      title: 'Overview: the « suspendus » figure follows a suspension and its lifting',
      factors: { role: 'super_admin', action: 'suspend then reactivate' },
      steps: ['Read the KPIs', 'Suspend the shop', 'Read', 'Open /fr/admin', 'Reactivate', 'Read'],
      expected: 'Suspended +1 after the suspension and back after « Réactiver »; the tile reads the API figure; no raw key, code or « undefined » on the overview.',
      spec: '03 §19 ADM-01, ADM-02 · 12 §26 Overview',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const read = async () => (await must(asAdm<Overview>(request, sa, 'GET', '/admin/analytics'), 'overview')).kpis.workspaces;
      const shop = await newShop(request, 'kpi-susp');
      const before = await read();
      await must(suspend(request, sa, shop.id, why('overview suspend')), 'suspend');
      const during = await until(read, (k) => k.suspended > before.suspended, { timeoutMs: 20_000, everyMs: 1_500 });
      const page = await adminPage(browser, sa, '/fr/admin');
      await expect(page.locator('[data-kpi="workspaces"]')).toBeVisible({ timeout: 30_000 });
      const tile = await until(async () => line(await page.locator('[data-kpi="workspaces"]').innerText()), (x) => /suspendu/i.test(x), { timeoutMs: 30_000 });
      const shown = await read();
      const odd = await oddTexts(page, 'main');
      await rec.shot(page, 'overview-suspended');
      await must(reactivate(request, sa, shop.id, why('overview reactivate')), 'reactivate');
      const after = await until(read, (k) => k.suspended < during.suspended, { timeoutMs: 20_000, everyMs: 1_500 });
      rec.seen(`suspended: before ${before.suspended}, after the suspension ${during.suspended}, after « Réactiver » ${after.suspended}`);
      rec.seen(`tile: ${tile} (API then: ${shown.suspended} suspended, ${shown.active} active)`);
      rec.seen(odd.length ? `odd texts on the overview: ${odd.join(' | ')}` : 'no raw key / code / « undefined » on the overview');
      expect(during.suspended).toBeGreaterThan(before.suspended);
      expect(after.suspended).toBeLessThan(during.suspended);
      expect(tile.replace(/\s/g, '').toLowerCase()).toContain(`${shown.suspended}suspendu`);
      expect(odd).toEqual([]);
    },
  );

  wfCase(
    {
      id: 'ADW-003', area: A, kind: 'workflow',
      title: 'Overview: a shop at 100 % of its credits is raised in the alerts and found from the alert link',
      factors: { role: 'super_admin', data: 'shop with 0 credit left' },
      steps: ['Empty the credits of the shop', 'GET /admin/alerts', 'Open /fr/admin', 'Follow the link of the alert', 'Look for the shop in the list it opens'],
      expected: 'An alert « espaces à 100 % de crédits » exists and counts at least this shop; its link opens the workspaces list filtered on exhausted credits, where the shop is listed; the alert reads as a sentence.',
      spec: '12 §26 Overview (alerts list, alert links) · 03 §19 ADM-01',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const shop = await newShop(request, 'credits0');
      await setCredits(request, shop.owner, 0);
      rec.seen(`merchant credits: ${credText(await creditsOf(request, shop.owner))}`);
      const alerts = await until(async () => (await must(asAdm<Alert[]>(request, sa, 'GET', '/admin/alerts'), 'alerts')) ?? [], (a) => a.some((x) => x.code === 'credits_exhausted'), { timeoutMs: 30_000, everyMs: 2_000 });
      const alert = alerts.find((x) => x.code === 'credits_exhausted');
      rec.seen(`alerts: ${alerts.map((x) => `${x.code} ${JSON.stringify(x.params)} → ${x.link}`).join(' ; ') || 'none'}`);
      const listed = await wsRows(request, sa, `credits=exhausted&q=${encodeURIComponent(shop.name)}`);
      rec.seen(`list filtered « crédits épuisés » + the shop name: ${listed.map((r) => `${r.name} (exhausted ${r.credits.exhausted})`).join(', ') || 'no row'}`);

      const page = await adminPage(browser, sa, '/fr/admin');
      await expect(page.getByTestId('overview-alerts')).toBeVisible({ timeout: 30_000 });
      const row = page.locator('[data-alert="credits_exhausted"]');
      const text = line(await row.innerText({ timeout: 10_000 }).catch(() => ''));
      rec.seen(`alert on the page: « ${text} »`);
      await rec.shot(page, 'alerts');
      let url = '';
      if (await row.count()) {
        await row.getByRole('link').first().click();
        await page.waitForURL(/\/admin\//, { timeout: 15_000 }).catch(() => undefined);
        url = page.url();
        rec.seen(`the alert link opens ${url.split('/fr')[1]}`);
        await page.goto(`${url}${url.includes('?') ? '&' : '?'}q=${encodeURIComponent(shop.name)}`);
        await expect(rowOf(page, shop.name)).toBeVisible({ timeout: 20_000 });
      }
      expect(alert, 'alert credits_exhausted').toBeTruthy();
      expect(listed.map((r) => r.id)).toContain(shop.id);
      expect(text, 'the alert reads as a sentence').toMatch(/crédit/i);
      expect(text).not.toMatch(/credits_exhausted|\{|undefined/);
      expect(url).toMatch(/\/admin\/workspaces\?.*credits=exhausted/);
    },
  );

  wfCase(
    {
      id: 'ADW-004', area: A, kind: 'workflow',
      title: 'Workspaces list: search, filters kept in the URL, filtered-empty, detail sheet tabs, unknown workspace',
      factors: { role: 'super_admin', filters: 'q, status', sheet: 'tabs', unknown: 'id that does not exist' },
      steps: ['Search the shop by name', 'Filter « Statut = suspendu » while the shop is active', '« Effacer les filtres »', 'Open the sheet and walk its tabs', 'Open ?sheet=<unknown id>'],
      expected: 'The search finds the shop (ACTIF, subscription ESSAI); the filter lives in the URL and survives a reload; with no match « Aucun résultat » + « Effacer les filtres »; the tabs read the shop\'s own data (owner e-mail, one member); an unknown id shows the not-found state, never an endless skeleton.',
      spec: '12 §26 Workspaces · 12 GLOBAL (filtered-empty, 404) · CLAUDE.md rule 7',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const shop = await newShop(request, 'list');
      const page = await adminPage(browser, sa, `/fr/admin/workspaces?q=${encodeURIComponent(shop.name)}`);
      const row = page.locator(`tr[data-row="${shop.id}"]`);
      await expect(row).toBeVisible({ timeout: 30_000 });
      const rowText = line(await row.innerText());
      rec.seen(`row: ${rowText}`);

      await page.goto(`/fr/admin/workspaces?q=${encodeURIComponent(shop.name)}&status=suspended`);
      await expect(page.getByText('Aucun résultat').first()).toBeVisible({ timeout: 20_000 });
      const empty = await mainText(page, 400);
      await page.reload();
      await expect(page.getByText('Aucun résultat').first()).toBeVisible({ timeout: 20_000 });
      const urlFiltered = page.url();
      rec.seen(`filtered-empty (${urlFiltered.split('?')[1]}): ${empty}`);
      await rec.shot(page, 'filtered-empty');
      await page.getByRole('button', { name: 'Effacer les filtres' }).first().click();
      await expect(page).not.toHaveURL(/status=suspended/);
      rec.seen(`after « Effacer les filtres »: ${page.url().split('/fr')[1]}`);

      const tabs: Record<string, string> = {};
      for (const tab of ['members', 'subscription', 'credits', 'channels', 'agents', 'audit'] as const) {
        await openSheet(page, shop.id, tab);
        await expect(page).toHaveURL(new RegExp(`stab=${tab}`));
        tabs[tab] = await textOf(page, 'ws-sheet', 260);
      }
      await openSheet(page, shop.id);
      const summary = await textOf(page, 'ws-sheet', 500);
      rec.seen(`sheet › Résumé: ${summary}`);
      rec.seen(`sheet tabs: ${Object.entries(tabs).map(([k, v]) => `${k}: ${v.slice(0, 140)}`).join(' || ')}`);
      const members = await must(asAdm<{ email: string; role: string }[]>(request, sa, 'GET', `/admin/workspaces/${shop.id}/members`), 'members');
      rec.seen(`members (API): ${members.map((m) => `${m.email} ${m.role}`).join(', ')}`);

      await page.goto('/fr/admin/workspaces?sheet=00000000-0000-4000-8000-000000000000');
      const gone = await until(async () => /Introuvable[^]{0,140}/i.exec(line(await page.locator('body').innerText().catch(() => ''), 30_000))?.[0] ?? '', (s) => s !== '', { timeoutMs: 15_000 });
      const api404 = await asAdm(request, sa, 'GET', '/admin/workspaces/00000000-0000-4000-8000-000000000000');
      rec.seen(`unknown workspace: API ${said(api404)}; screen: ${gone || '(no « Introuvable » on the page)'}`);
      await rec.shot(page, 'unknown-sheet');

      expect(rowText).toMatch(/ACTIF/);
      expect(rowText).toMatch(/ESSAI/);
      expect(urlFiltered).toMatch(/status=suspended/);
      expect(members.map((m) => m.email)).toEqual([shop.owner.email]);
      expect((tabs.members ?? '').toLowerCase()).toContain(shop.owner.email.toLowerCase());
      expect(api404.status).toBe(404);
      expect(gone).toMatch(/introuvable|n.existe|supprim/i);
    },
  );

  wfCase(
    {
      id: 'ADW-005', area: A, kind: 'workflow',
      title: 'Suspension end to end: merchant blocked, AI silent, owner told, audited',
      factors: { role: 'super_admin', reason: 'content', notifyOwner: 'yes', shop: 'page + active agent' },
      steps: ['A customer writes: the AI answers', '« Suspendre » in the sheet (reason « Violation des règles de contenu », detail typed)', 'Merchant: POST /products, GET /products, GET /workspace, GET /me, POST /support/tickets', 'The customer writes again', 'The merchant opens the app', 'Mailbox and notifications', 'Audit row by the detail typed', 'Pill of the list'],
      expected: 'status=suspended with the reason and the detail; the merchant API answers 403 WORKSPACE_SUSPENDED « Espace suspendu, contactez le support. » except GET /workspace, /me* and /support/*; the AI no longer answers customers; the merchant sees the suspended state with the detail typed by the admin; the owner gets the e-mail and the notification workspace.suspended; audit workspace.suspend with the reason; list pill SUSPENDU.',
      spec: '03 §19 ADM-02 · 04 §16 Suspension · api-contract §1 (exceptions) · 11 WORKSPACE_SUSPENDED · 13 AT-DLG-70, AT-NTF-06',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const s = await newShop(request, 'suspend', { pages: true });
      const fb = s.shop!.facebook;
      await activeAgent(request, s.owner, { name: `Vendeur ${uid()}`, channelId: fb.id });
      const who = nextSender();
      const first = await customerSays(request, s.owner, { channelId: fb.id, sender: who, text: 'Salam, chhal le prix de la robe satin ?' });
      rec.seen(`before the suspension: the AI answered ${first.ai.length} message(s) in conversation ${first.conversation.id.slice(0, 8)}`);
      const mp = await userPage(browser, s.owner);

      const note = why('suspension contenu');
      const since = Date.now();
      const page = await adminPage(browser, sa, '/fr/admin/workspaces');
      await openSheet(page, s.id);
      await page.getByTestId('ws-btn-suspend').click();
      const dlg = page.getByTestId('dlg-suspend');
      await dlg.getByRole('radio', { name: 'Violation des règles de contenu' }).check();
      await dlg.locator('#f-note').fill(note);
      await rec.shot(page, 'dialog');
      await send(page, 'dlg-suspend');
      await toast(page, 'Espace suspendu.');
      const d = await wsDetail(request, sa, s.id);
      rec.seen(`admin: ${wsText(d)}`);

      const create = await asShop(request, s.owner, 'POST', '/products', { name: `Lampe ${uid()}`, price: 2500, stock: 3 });
      const list = await asShop(request, s.owner, 'GET', '/products?pageSize=5');
      const ws = await asShop<{ status: string; suspendReason: string | null }>(request, s.owner, 'GET', '/workspace');
      const me = await asShop(request, s.owner, 'GET', '/me');
      const ticket = await asShop(request, s.owner, 'POST', '/support/tickets', { category: 'integrations', priority: 'normal', message: 'Bonjour, mon espace est suspendu, que dois-je faire pour le récupérer ?', context: { page: '/home' } });
      rec.seen(`merchant API: POST /products ${said(create)} · GET /products ${said(list)} · GET /workspace ${said(ws)} (status ${ws.data?.status}) · GET /me ${said(me)} · POST /support/tickets ${said(ticket)}`);

      // the customer writes again: nothing must be answered by the AI
      const again = await asShop(request, s.owner, 'POST', '/dev/meta/inbound', { channelId: fb.id, text: 'Et la abaya noire, elle est à combien ?', senderId: `70000000${who.padStart(4, '0')}` });
      const readAi = async () => {
        const r = await asAdm<{ messages: { author: string }[] }>(request, sa, 'GET', `/admin/conversations/${first.conversation.id}?reason=${encodeURIComponent(note)}`);
        return r.ok ? r.data.messages.filter((m) => m.author === 'ai').length : -1;
      };
      const aiBefore = await readAi();
      const aiAfter = await until(readAi, (n) => n > aiBefore, { timeoutMs: 30_000, everyMs: 3_000 });
      rec.seen(`customer message after the suspension: simulator ${said(again)}; AI messages in the conversation ${aiBefore} → ${aiAfter} after 30 s`);
      if (aiBefore < 0) rec.note('The conversation could not be read through the admin viewer: the AI silence is judged on the simulator answer only.');

      await mp.goto('/fr/products');
      const state = await until(() => mainText(mp, 700), (x) => /suspendu/i.test(x), { timeoutMs: 20_000 });
      const banner = await shellBanner(mp, 'suspended');
      rec.seen(`merchant screen: banner « ${banner} » · page: ${state.slice(0, 400)}`);
      await rec.shot(mp, 'merchant-suspended');

      const mail = await mailAbout(s.owner.email, since, /suspen/i, 40_000);
      const notices = await asShop<{ type: string; title: string }[]>(request, s.owner, 'GET', '/notifications?limit=50');
      rec.seen(`owner: ${mailLine(mail)}`);
      rec.seen(`owner notifications: ${notices.ok ? (notices.data ?? []).map((n) => `[${n.type}] ${n.title}`).join(' ; ') || 'none' : `not readable while suspended (${said(notices)})`}`);
      if (!notices.ok) rec.note('GET /notifications is refused while the shop is suspended: the in-app notification workspace.suspended could not be read by the owner (checked by e-mail only).');

      const audit = await auditBy(request, sa, note);
      const suspendRows = audit.filter((r) => r.action === 'workspace.suspend');
      rec.seen(`audit: ${auditLine(suspendRows)}`);
      await page.goto(`/fr/admin/workspaces?q=${encodeURIComponent(s.name)}`);
      const pill = line(await page.locator(`tr[data-row="${s.id}"]`).innerText({ timeout: 20_000 }));
      rec.seen(`list row: ${pill}`);

      expect(d.status).toBe('suspended');
      expect(d.suspendReason).toBe('content');
      expect(d.suspendNote).toBe(note);
      expect(create.status).toBe(403);
      expect(create.error?.code).toBe('WORKSPACE_SUSPENDED');
      expect(create.error?.message).toBe('Espace suspendu, contactez le support.');
      expect(list.error?.code, 'api-contract §1: every route but GET /workspace, /me*, /support/*').toBe('WORKSPACE_SUSPENDED');
      expect(ws.status).toBe(200);
      expect(me.status).toBe(200);
      expect(ticket.status).toBeLessThan(300);
      expect(aiAfter, 'no new AI message after the suspension').toBe(aiBefore);
      expect(`${banner} ${state}`).toMatch(/suspendu/i);
      expect(state, 'the detail typed by the admin is shown to the merchant').toContain(note);
      expect(mail, 'e-mail of the suspension to the owner').not.toBeNull();
      expect(state, 'the suspended page names the reason by its label').toContain('Contenu non conforme');
      expect(mail?.subject ?? '', 'the subject names the reason by its label (22/12: it read « Espace suspendu : content »)').toContain('Contenu non conforme');
      expect(mail?.subject ?? '', 'never the stored value').not.toMatch(/:\s*content\s*$/);
      expect(`${mail?.subject} ${mail?.text}`, "the admin's detail is in the e-mail").toContain(note);
      if (notices.ok) expect((notices.data ?? []).some((n) => /workspace[._]suspended/.test(n.type))).toBe(true);
      expect(suspendRows.length).toBe(1);
      expect(suspendRows[0]!.target?.label ?? '').toContain(s.name);
      expect(pill).toMatch(/SUSPENDU/);
    },
  );

  wfCase(
    {
      id: 'ADW-006', area: A, kind: 'workflow',
      title: 'Reactivation gives the shop back, tells the owner and is audited',
      factors: { role: 'super_admin', suspended: 'reason unpaid', notifyOwner: 'no' },
      steps: ['Suspend with « Envoyer l\'e-mail de suspension au propriétaire » off', 'Mailbox', '« Réactiver » in the sheet with a reason', 'Merchant: POST /products', 'Notifications and mailbox', 'Audit row'],
      expected: 'After « Réactiver »: status=active, reason and detail of the suspension cleared, mutations work again, no suspended banner; the owner receives workspace.reactivated (in-app + e-mail); one audit row with the reason. What the owner received for the suspension with the box off is recorded only (spec silent S4).',
      spec: '03 §19 ADM-02 · 04 §16 · 13 AT-NTF-06',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const s = await newShop(request, 'reactivate');
      const mp = await userPage(browser, s.owner);
      const t0 = Date.now();
      await must(suspend(request, sa, s.id, why('suspension impayé'), 'unpaid', false), 'suspend without the e-mail');
      const quiet = await mailAbout(s.owner.email, t0, /suspen/i, 10_000);
      rec.seen(`suspension with the box off: ${quiet ? mailLine(quiet) : 'no e-mail in 10 s'}`);
      rec.note(`Spec silent S4 — box « Envoyer l'e-mail… » off: e-mail ${quiet ? 'SENT' : 'not sent'}.`);

      const reason = why('réactivation');
      const t1 = Date.now();
      const page = await adminPage(browser, sa, '/fr/admin/workspaces');
      await openSheet(page, s.id);
      await page.getByTestId('ws-btn-reactivate').click();
      await page.getByTestId('dlg-reactivate').locator('#f-reason').fill(reason);
      await send(page, 'dlg-reactivate');
      await toast(page, 'Espace réactivé.');
      const d = await wsDetail(request, sa, s.id);
      rec.seen(`admin: ${wsText(d)}`);
      const create = await asShop(request, s.owner, 'POST', '/products', { name: `Lampe ${uid()}`, price: 2500, stock: 3 });
      rec.seen(`merchant POST /products: ${said(create)}`);
      const notices = await until(() => notifTypes(request, s.owner), (n) => n.some((x) => /workspace[._]reactivated/.test(x)), { timeoutMs: 25_000, everyMs: 1_500 });
      const mail = await mailAbout(s.owner.email, t1, /réactiv/i, 30_000);
      rec.seen(`owner notifications: ${notices.join(' ; ') || 'none'}`);
      rec.seen(`owner: ${mailLine(mail)}`);
      await mp.goto('/fr/home');
      await mp.waitForLoadState('networkidle').catch(() => undefined);
      const banner = await shellBanner(mp, 'suspended');
      rec.seen(`merchant banner « suspended »: ${banner || 'none'}`);
      const audit = await auditBy(request, sa, reason);
      rec.seen(`audit: ${auditLine(audit)}`);

      expect(d.status).toBe('active');
      expect(d.suspendReason).toBeNull();
      expect(d.suspendNote).toBeNull();
      expect(create.status).toBeLessThan(300);
      expect(notices.some((x) => /workspace[._]reactivated/.test(x)), 'notification workspace.reactivated').toBe(true);
      expect(mail, 'e-mail of the reactivation').not.toBeNull();
      expect(banner).toBe('');
      expect(audit.length).toBe(1);
    },
  );

  wfCase(
    {
      id: 'ADW-007', area: A, kind: 'workflow',
      title: 'Reason rules of the suspend / reactivate dialogs: too short is refused inside the dialog, wrong state is a conflict',
      factors: { role: 'super_admin', detail: '5 chars then valid', state: 'already suspended / already active' },
      steps: ['API: suspend with a 5-character detail', 'Dialog: type 5 characters and submit', 'Complete to a valid detail and submit', 'API: suspend again', 'API: reactivate twice'],
      expected: '< 10 characters ⇒ 422 ADMIN_REASON_REQUIRED « Indiquez une raison (10 caractères min). », said inside the dialog which stays open with what was typed; nothing is suspended and no audit row is written; a second suspension and a reactivation of an active shop ⇒ 409, no second audit row; no error code is shown to the admin.',
      spec: '01-nest-module-map §3.2 (reason ≥ 10) · 11 ADMIN_REASON_REQUIRED · CLAUDE.md rule 8 · 13 AT-ERR-01',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const s = await newShop(request, 'reason');
      const short = await suspend(request, sa, s.id, 'court');
      rec.seen(`API, detail « court »: ${said(short)}`);

      const page = await adminPage(browser, sa, '/fr/admin/workspaces');
      await openSheet(page, s.id);
      await page.getByTestId('ws-btn-suspend').click();
      const dlg = page.getByTestId('dlg-suspend');
      await dlg.getByRole('radio', { name: 'Autre' }).check();
      await dlg.locator('#f-note').fill('court');
      await dlg.locator('#f-note').blur();
      const clicked = await send(page, 'dlg-suspend');
      const shown = await dlgText(page, 'dlg-suspend');
      const kept = await dlg.locator('#f-note').inputValue();
      const whyLine = await textOf(page, 'dlg-suspend-why');
      rec.seen(`line that says why the button is greyed: « ${whyLine} »`);
      const odd = await oddTexts(page, '[data-testid="dlg-suspend"]');
      rec.seen(`dialog with 5 characters: button ${clicked ? 'clicked' : 'greyed'}; dialog still open ${await dlg.isVisible()}; field keeps « ${kept} »; text: ${shown}`);
      rec.seen(odd.length ? `odd texts in the dialog: ${odd.join(' | ')}` : 'no code / key in the dialog');
      await rec.shot(page, 'dialog-short-reason');
      const stillActive = (await wsDetail(request, sa, s.id)).status;

      const note = why('raison valide');
      await dlg.locator('#f-note').fill(note);
      await send(page, 'dlg-suspend');
      await toast(page, 'Espace suspendu.');
      const twice = await suspend(request, sa, s.id, why('seconde suspension'));
      const back = await reactivate(request, sa, s.id, why('retour actif'));
      const backAgain = await reactivate(request, sa, s.id, why('retour actif bis'));
      rec.seen(`second suspension: ${said(twice)} · reactivate: ${said(back)} · reactivate again: ${said(backAgain)}`);
      const rows = (await auditRows(request, sa, { workspaceId: s.id })).rows;
      rec.seen(`audit rows of the shop: ${rows.map((r) => r.action).join(', ')}`);

      expect(short.status).toBe(422);
      expect(short.error?.code).toBe('ADMIN_REASON_REQUIRED');
      expect(short.error?.message).toBe('Indiquez une raison (10 caractères min).');
      expect(await dlg.isVisible().catch(() => false) || kept === 'court', 'the dialog stayed open with its content').toBeTruthy();
      expect(kept).toBe('court');
      expect(shown, 'the dialog says a reason of 10 characters is needed').toMatch(/10 caractères/);
      expect(whyLine, 'fix 22/12: a greyed primary action says why, above the buttons').toMatch(/au moins 10 caractères/);
      expect(stillActive).toBe('active');
      expect(twice.status).toBe(409);
      expect(backAgain.status).toBe(409);
      expect(rows.filter((r) => r.action === 'workspace.suspend').length).toBe(1);
      expect(odd, 'no raw code or key in the dialog').toEqual([]);
    },
  );

  wfCase(
    {
      id: 'ADW-008', area: A, kind: 'workflow',
      title: 'Credits added by the super admin reach the merchant with the reason as typed, the owner\'s e-mail and the audit',
      factors: { role: 'super_admin', credits: '250', type: 'commercial gesture' },
      steps: ['Merchant balance before', 'Sheet › « Ajouter des crédits »: 250 + reason', 'Merchant balance and ledger', 'Sheet › Résumé and Crédits tab', 'Mailbox', 'Audit row'],
      expected: 'Balance +250 exactly; ledger line action=grant, kind=credit, bucket=plan; toast « 250 crédits ajoutés. »; Résumé « dernier geste : +250 (reason as typed · date) », never « admin:commercial: »; the Crédits tab reads GESTE; e-mail to the Owner; one audit row with the reason.',
      spec: '03 §28 PRM-03 · 12 §26 Workspaces (ADMIN-19, J13-12) · 13 AT-DLG-71',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const s = await newShop(request, 'credits');
      const before = await creditsOf(request, s.owner);
      const reason = why('geste commercial');
      const since = Date.now();
      const page = await adminPage(browser, sa, '/fr/admin/workspaces');
      await openSheet(page, s.id);
      await page.getByTestId('ws-btn-add_credits').click();
      const dlg = page.getByTestId('dlg-credits');
      await dlg.locator('#f-credits').fill('250');
      await dlg.locator('#f-reason').fill(reason);
      await rec.shot(page, 'dialog');
      await send(page, 'dlg-credits');
      await toast(page, '250 crédits ajoutés.');
      const after = await until(() => creditsOf(request, s.owner), (c) => c.total !== before.total, { timeoutMs: 15_000 });
      const ledger = await ledgerOf(request, s.owner);
      rec.seen(`merchant credits: ${credText(before)} → ${credText(after)}`);
      rec.seen(`merchant ledger: ${ledText(ledger)}`);
      await openSheet(page, s.id);
      const summary = await textOf(page, 'ws-sheet', 900);
      await openSheet(page, s.id, 'credits');
      const tab = await textOf(page, 'ws-sheet', 500);
      rec.seen(`sheet › Résumé: ${summary.slice(0, 500)}`);
      rec.seen(`sheet › Crédits: ${tab}`);
      await rec.shot(page, 'sheet-credits');
      const mail = await mailAbout(s.owner.email, since, /crédit/i, 40_000);
      rec.seen(`owner: ${mailLine(mail)}`);
      const audit = await auditBy(request, sa, reason);
      rec.seen(`audit: ${auditLine(audit)}`);

      expect(after.total - before.total).toBe(250);
      expect(ledger.some((l) => l.action === 'grant' && l.kind === 'credit' && l.bucket === 'plan' && l.credits === 250), 'ledger grant +250 on the plan bucket').toBe(true);
      expect(summary).toContain('dernier geste : +250');
      expect(summary).toContain(reason);
      expect(`${summary} ${tab}`).not.toContain('admin:commercial');
      expect(tab).toMatch(/GESTE/);
      expect(mail, 'e-mail to the Owner (PRM-03)').not.toBeNull();
      expect(audit.length).toBe(1);
    },
  );

  wfCase(
    {
      id: 'ADW-009', area: A, kind: 'workflow',
      title: 'Credit limits per platform role',
      factors: { roles: 'support, finance, moderator, read', amounts: '1 000 / 1 001 / 5 000 / 10 / 0' },
      steps: ['support +1 000', 'support +1 001 (API, then in the dialog)', 'finance +5 000', 'moderator and read +10', 'super admin 0', 'Merchant balance', 'The sheet as read'],
      expected: 'support ≤ 1 000 accepted; 1 001 ⇒ 403 ADMIN_CREDIT_GRANT_LIMIT {max: 1000} « Geste limité à 1 000 crédits pour votre rôle. » under the amount, dialog open with its content; finance unlimited; moderator and read ⇒ 403 FORBIDDEN and no « Ajouter des crédits » on their sheet; 0 ⇒ 422; the balance moved by 6 000 exactly.',
      spec: '01-nest-module-map §3.2 admin.workspaces.credits · 03 §28 PRM-03 · 11 ADMIN_CREDIT_GRANT_LIMIT · 13 AT-DLG-71',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const s = await newShop(request, 'credit-roles');
      const before = await creditsOf(request, s.owner);
      const ok1000 = await grant(request, t.support, s.id, 1000, why('support mille'));
      const over = await grant(request, t.support, s.id, 1001, why('support mille un'));
      const fin = await grant(request, t.finance, s.id, 5000, why('finance cinq mille'));
      const mod = await grant(request, t.moderator, s.id, 10, why('modérateur dix'));
      const rd = await grant(request, t.read, s.id, 10, why('lecture dix'));
      const zero = await grant(request, t.super_admin, s.id, 0, why('zéro crédit'));
      rec.seen(`support 1 000: ${said(ok1000)} · support 1 001: ${said(over)} · finance 5 000: ${said(fin)} · moderator 10: ${said(mod)} · read 10: ${said(rd)} · super admin 0: ${said(zero)}`);
      const after = await until(() => creditsOf(request, s.owner), (c) => c.total - before.total >= 6000, { timeoutMs: 15_000 });
      rec.seen(`merchant credits: ${credText(before)} → ${credText(after)}`);

      const sp = await adminPage(browser, t.support, '/fr/admin/workspaces');
      await openSheet(sp, s.id);
      await sp.getByTestId('ws-btn-add_credits').click();
      const dlg = sp.getByTestId('dlg-credits');
      await dlg.locator('#f-credits').fill('1001');
      await dlg.locator('#f-reason').fill(why('dialogue mille un'));
      const clicked = await send(sp, 'dlg-credits');
      const shown = await until(() => dlgText(sp, 'dlg-credits'), (x) => /Geste limité/.test(x), { timeoutMs: 12_000 });
      const kept = await dlg.locator('#f-credits').inputValue().catch(() => '(dialog closed)');
      rec.seen(`dialog as support, 1 001: button ${clicked ? 'clicked' : 'greyed'}, amount kept « ${kept} », text: ${shown}`);
      await rec.shot(sp, 'support-limit');
      const rp = await adminPage(browser, t.read, '/fr/admin/workspaces');
      await openSheet(rp, s.id);
      const readButton = await rp.getByTestId('ws-btn-add_credits').count();
      rec.seen(`sheet as read: « Ajouter des crédits » ${readButton ? 'PRESENT' : 'absent'}`);
      const end = await creditsOf(request, s.owner);

      expect(ok1000.ok).toBe(true);
      expect(over.status).toBe(403);
      expect(over.error?.code).toBe('ADMIN_CREDIT_GRANT_LIMIT');
      expect(over.params?.max).toBe(1000);
      expect(over.error?.message.replace(/\s/g, ' '), 'fix 22/12: the limit carries its thousands separator').toMatch(/^Geste limité à 1 000 crédits pour votre rôle\.$/);
      expect(fin.ok).toBe(true);
      expect([mod.status, mod.error?.code]).toEqual([403, 'FORBIDDEN']);
      expect([rd.status, rd.error?.code]).toEqual([403, 'FORBIDDEN']);
      expect(zero.status).toBe(422);
      expect(shown.replace(/\s/g, ' ')).toMatch(/Geste limité à 1 000 crédits pour votre rôle\./);
      expect(kept.replace(/\D/g, '')).toBe('1001');
      expect(readButton).toBe(0);
      expect(end.total - before.total, 'only the two accepted gestures were credited').toBe(6000);
    },
  );

  wfCase(
    {
      id: 'ADW-010', area: A, kind: 'workflow',
      title: 'A workspace created for a new client: trial months, credits, invitation, first sign-in',
      factors: { role: 'super_admin', email: 'new', trial: '3 months', credits: '500', invitation: 'yes' },
      steps: ['« Créer un espace »: name, e-mail, 3 months, 500 credits, reason', 'List and sheet', 'Mailbox of the client', 'The client follows the link, chooses a password and signs in', 'The client\'s shop', 'Audit row'],
      expected: 'Toast « Espace « name » créé. »; the workspace is listed with the e-mail as Owner, in trial ending about 90 days later, 500 credits granted; the client receives an invitation naming the shop, whose link lets them choose a password; they land in the shop named as typed; one audit row with the reason.',
      spec: 'api-contract POST /admin/workspaces · 12 §26 Workspaces (« Créer un espace ») · 13 AT-DLG-74',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const name = `QA adm client ${uid()}`;
      const email = `e2e.qaadm-client.${uid()}@example.com`;
      const reason = why('vente assistée');
      const since = Date.now();
      const page = await adminPage(browser, sa, '/fr/admin/workspaces');
      await page.getByTestId('create-workspace').click();
      const dlg = page.getByTestId('dlg-create-ws');
      await dlg.locator('#f-wsname').fill(name);
      await dlg.locator('#f-wsemail').fill(email);
      await dlg.locator('#f-wsmonths').selectOption('3');
      await dlg.locator('#f-wscredits').fill('500');
      await dlg.getByRole('checkbox', { name: /Envoyer l'invitation/ }).check();
      await dlg.locator('#f-reason').fill(reason);
      await rec.shot(page, 'dialog');
      await send(page, 'dlg-create-ws');
      await toast(page, `Espace « ${name} » créé.`);

      const rows = await wsRows(request, sa, `q=${encodeURIComponent(name)}`);
      const row = rows.find((r) => r.name === name);
      const d = row ? await wsDetail(request, sa, row.id) : null;
      rec.seen(`list: ${rows.map((r) => `${r.name} owner ${r.owner?.email} subscription ${r.subscriptionStatus}`).join(' ; ') || 'NOT listed'}`);
      rec.seen(`sheet: trial ends in ${daysTo(d?.subscription?.trialEndsAt).toFixed(1)} days, last grant ${JSON.stringify(d?.creditsDetail.lastGrant)}, plan ${d?.plan.name}`);
      const mail = await waitForMail(email, /.*/, { after: since, timeoutMs: 40_000 });
      rec.seen(`client e-mail: « ${mail.subject} » (${mail.template}) ${line(mail.text, 240)}`);
      const link = mailLink(mail);
      const gp = await guestPage(browser);
      await gp.goto(link);
      await gp.locator('#password').fill('Client-pass22');
      await gp.locator('#confirm').fill('Client-pass22');
      await rec.shot(gp, 'choose-password');
      await gp.locator('form button[type=submit]').first().click();
      await expect(gp).toHaveURL(/\/fr\/(home|onboarding)/, { timeout: 45_000 });
      rec.seen(`the client lands on ${gp.url().split('/fr')[1]}`);
      const login = await tryLogin(request, email, 'Client-pass22');
      const mine = await anon<{ name: string }>(request, 'GET', '/workspace', undefined, { Authorization: `Bearer ${login.data?.accessToken ?? ''}`, ...(row ? { 'X-Workspace-Id': row.id } : {}) });
      rec.seen(`client login ${said(login)}; GET /workspace ${said(mine)} name « ${mine.data?.name} »`);
      await gp.context().close();
      const audit = await auditBy(request, sa, reason);
      rec.seen(`audit: ${auditLine(audit)}`);

      expect(row, 'the workspace is listed').toBeTruthy();
      expect(row!.owner?.email).toBe(email);
      expect(row!.subscriptionStatus).toBe('trial');
      expect(daysTo(d!.subscription?.trialEndsAt)).toBeGreaterThan(88);
      expect(daysTo(d!.subscription?.trialEndsAt)).toBeLessThan(92);
      expect(d!.creditsDetail.lastGrant?.credits).toBe(500);
      expect(`${mail.subject} ${mail.text}`, 'the invitation names the shop').toContain(name);
      expect(mail.subject, 'an invitation, not a forgotten password').not.toMatch(/oubli|réinitialis/i);
      expect(login.ok).toBe(true);
      expect(mine.data?.name).toBe(name);
      expect(audit.length).toBe(1);
    },
  );

  wfCase(
    {
      id: 'ADW-011', area: A, kind: 'workflow',
      title: 'Create-workspace rules: an existing account becomes owner, an owner cannot own two, credits > 0, reason, same request twice',
      factors: { role: 'super_admin', email: 'account without shop / account owning a shop', credits: '0', idempotency: 'same key twice' },
      steps: ['API: create with the e-mail of a member who owns nothing', 'That member signs in with their own password', 'Dialog with an e-mail that owns a shop', 'Dialog with 0 credit', 'API without reason', 'API twice with one Idempotency-Key'],
      expected: 'An existing account without a shop becomes the Owner and keeps its password; an e-mail that already owns a workspace ⇒ 422 ACCOUNT_OWNS_WORKSPACE, « Cet utilisateur possède déjà un espace … » under « E-mail du propriétaire », content kept; 0 credit ⇒ « Doit être supérieur à 0. » and the button greyed; no reason ⇒ refused; the same key twice ⇒ one workspace.',
      spec: '04 §1 (one owned workspace) · 12 §26 Workspaces (ADMIN-06, J13-8) · 13 AT-DLG-74 · CLAUDE.md rule 3',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const host = await newShop(request, 'host');
      const member = await inviteMember(request, host.owner, 'operator');
      const body = (name: string, ownerEmail: string, extra: Record<string, unknown> = {}) => ({ name, ownerEmail, trialMonths: 0, sendInvite: true, assistedOnboarding: false, reason: why('création règles'), ...extra });

      const n1 = `QA adm second ${uid()}`;
      const since = Date.now();
      const made = await asAdm<{ id: string; owner: { email: string } | null }>(request, sa, 'POST', '/admin/workspaces', body(n1, member.email), idem());
      const login = await tryLogin(request, member.email, member.password);
      const mail = await mailAbout(member.email, since, /./, 30_000);
      rec.seen(`existing account without a shop: ${said(made)} owner ${made.data?.owner?.email}; its login with the same password ${said(login)}; ${mailLine(mail)}`);

      const page = await adminPage(browser, sa, '/fr/admin/workspaces');
      await page.getByTestId('create-workspace').click();
      const dlg = page.getByTestId('dlg-create-ws');
      const n2 = `QA adm doublon ${uid()}`;
      await dlg.locator('#f-wsname').fill(n2);
      await dlg.locator('#f-wsemail').fill(host.owner.email);
      await dlg.locator('#f-reason').fill(why('doublon propriétaire'));
      await send(page, 'dlg-create-ws');
      const owns = await until(() => dlgText(page, 'dlg-create-ws'), (x) => /possède déjà/.test(x), { timeoutMs: 10_000 });
      const keptName = await dlg.locator('#f-wsname').inputValue().catch(() => '(dialog closed)');
      rec.seen(`dialog with an owner's e-mail: name kept « ${keptName} »; text: ${owns}`);
      await rec.shot(page, 'owns-workspace');
      const ownsApi = await asAdm(request, sa, 'POST', '/admin/workspaces', body(n2, host.owner.email), idem());
      rec.seen(`API with an owner's e-mail: ${said(ownsApi)}`);

      await dlg.locator('#f-wsemail').fill(`e2e.qaadm-zero.${uid()}@example.com`);
      await dlg.locator('#f-wscredits').fill('0');
      await dlg.locator('#f-wscredits').blur();
      const zeroText = await dlgText(page, 'dlg-create-ws');
      const zeroDisabled = await page.getByTestId('dlg-create-ws-submit').isDisabled();
      rec.seen(`dialog with 0 credit: button ${zeroDisabled ? 'greyed' : 'ENABLED'}; text: ${zeroText.slice(0, 500)}`);
      await page.getByRole('button', { name: 'Annuler' }).click();

      const noReason = await asAdm(request, sa, 'POST', '/admin/workspaces', { name: `QA adm sans raison ${uid()}`, ownerEmail: `e2e.qaadm-nr.${uid()}@example.com`, trialMonths: 0, sendInvite: false, assistedOnboarding: false }, idem());
      const key = idem();
      const n3 = `QA adm idem ${uid()}`;
      const twin = body(n3, `e2e.qaadm-idem.${uid()}@example.com`, { sendInvite: false });
      const a1 = await asAdm<{ id: string }>(request, sa, 'POST', '/admin/workspaces', twin, key);
      const a2 = await asAdm<{ id: string }>(request, sa, 'POST', '/admin/workspaces', twin, key);
      const twins = await wsRows(request, sa, `q=${encodeURIComponent(n3)}`);
      rec.seen(`no reason: ${said(noReason)} · same key twice: ${said(a1)} ${a1.data?.id?.slice(0, 8)} / ${said(a2)} ${a2.data?.id?.slice(0, 8)} → ${twins.length} workspace(s) named « ${n3} »`);

      expect(made.ok).toBe(true);
      expect(made.data.owner?.email).toBe(member.email);
      expect(login.ok, 'the account keeps its password').toBe(true);
      expect(ownsApi.status).toBe(422);
      expect(ownsApi.error?.code).toBe('ACCOUNT_OWNS_WORKSPACE');
      expect(ownsApi.error?.fields?.ownerEmail, 'the error is attached to the e-mail field').toBeTruthy();
      expect(owns).toMatch(/Cet utilisateur possède déjà un espace/);
      expect(keptName).toBe(n2);
      expect(zeroText).toContain('Doit être supérieur à 0.');
      expect(zeroDisabled).toBe(true);
      expect(noReason.status).toBe(422);
      expect(a2.data?.id).toBe(a1.data?.id);
      expect(twins.length).toBe(1);
    },
  );

  wfCase(
    {
      id: 'ADW-012', area: A, kind: 'workflow',
      title: 'A page released by the admin is disconnected in the shop that held it, the owner is told, the action is audited',
      factors: { role: 'super_admin', shop: 'fake pages connected', proof: 'none' },
      steps: ['Shop A connects its fake pages', 'Sheet › Canaux › « Libérer » with a reason', 'Merchant A: channels', 'Notifications of A', 'Audit row', 'Release again', 'Shop B connects its pages'],
      expected: 'The channel of A is disconnected (history kept); the Owner of A is notified that the page must be reconnected; one audit row with the reason; a second release ⇒ 409; the page id is free for another workspace (NOT TESTED when the fake Meta gives each account its own page ids).',
      spec: '03 §19 ADM-02 (force-release) · api-contract POST /admin/channels/:id/release · 13 AT-DLG-71, AT-CHN-08',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const a = await newShop(request, 'release', { pages: true });
      const fb = a.shop!.facebook;
      type Ch = { id: string; name: string; status: string; externalId: string };
      const chans = (id: string) => must(asAdm<Ch[]>(request, sa, 'GET', `/admin/workspaces/${id}/channels`), 'channels of the shop');
      const before = await chans(a.id);
      rec.seen(`pages of A before: ${before.map((c) => `${c.name} ${c.status} (${c.externalId})`).join(', ')}`);
      const reason = why('libération page');
      const page = await adminPage(browser, sa, '/fr/admin/workspaces');
      await openSheet(page, a.id, 'channels');
      await page.getByTestId(`release-${fb.id}`).click();
      await page.getByTestId('dlg-release').locator('#f-reason').fill(reason);
      await rec.shot(page, 'dialog');
      await send(page, 'dlg-release');
      await toast(page, /Page libérée/);
      const mine = await must(asShop<{ id: string; name: string; status: string }[]>(request, a.owner, 'GET', '/channels'), 'channels of the merchant');
      const fbNow = mine.find((c) => c.id === fb.id);
      rec.seen(`merchant A: ${mine.map((c) => `${c.name} ${c.status}`).join(', ')}`);
      const notices = await until(() => notifTypes(request, a.owner), (n) => n.some((x) => /channel|page/i.test(x)), { timeoutMs: 25_000, everyMs: 1_500 });
      rec.seen(`notifications of A: ${notices.join(' ; ') || 'none'}`);
      const audit = await auditBy(request, sa, reason);
      rec.seen(`audit: ${auditLine(audit)} · after ${JSON.stringify(audit[0]?.after)}`);
      const again = await asAdm(request, sa, 'POST', `/admin/channels/${fb.id}/release`, { reason: why('seconde libération') });
      rec.seen(`second release: ${said(again)}`);

      const b = await newShop(request, 'release-b', { pages: true });
      const theirs = await chans(b.id);
      const freed = before.find((c) => c.id === fb.id)!.externalId;
      const sameId = theirs.find((c) => c.externalId === freed);
      rec.seen(`shop B after connecting: ${theirs.map((c) => `${c.name} ${c.status} (${c.externalId})`).join(', ')}`);
      if (!sameId) rec.note(`NOT TESTED — « another workspace connects the freed page »: the fake Meta gives each account its own page ids (freed ${freed}, none of B's pages has it).`);

      expect(fbNow?.status).toBe('disconnected');
      expect(notices.some((x) => /channel|page/i.test(x)), 'the owner is told the page must be reconnected').toBe(true);
      expect(audit.length).toBe(1);
      expect(again.status).toBe(409);
      if (sameId) expect(sameId.status).not.toBe('disconnected');
    },
  );

  wfCase(
    {
      id: 'ADW-013', area: A, kind: 'workflow',
      title: 'Deletion scheduled by the admin: J+30, pages off, owner told, shop frozen',
      factors: { role: 'super_admin', shop: 'fake pages connected', typedName: 'wrong then right' },
      steps: ['Row menu « Programmer la suppression » with a wrong name', 'Right name + reason', 'Admin sheet and list', 'Merchant: channels, POST /products, banner', 'Mailbox and notifications', 'Admin: add credits, suspend', 'Audit row'],
      expected: 'Wrong name ⇒ refused in the dialog, nothing scheduled; then status=deletion_scheduled, date = today + 30 days, every page disconnected, e-mail + notification workspace.deletion_scheduled to the Owner; merchant banner with the date; every merchant mutation ⇒ 409 WORKSPACE_DELETION_SCHEDULED « Suppression programmée le … : annulez-la d\'abord. »; list pill SUPPRESSION J+30; one audit row. The admin\'s own later actions are recorded (spec silent S14).',
      spec: '03 §29 DEL-05 · 04 §16 · 11 WORKSPACE_DELETION_SCHEDULED · 13 AT-DEL-05, AT-DLG-70',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const s = await newShop(request, 'deletion', { pages: true });
      const mp = await userPage(browser, s.owner);
      const reason = why('suppression programmée');
      const since = Date.now();
      const page = await adminPage(browser, sa, `/fr/admin/workspaces?q=${encodeURIComponent(s.name)}`);
      await expect(page.locator(`tr[data-row="${s.id}"]`)).toBeVisible({ timeout: 30_000 });
      await pick(page, page.locator(`tr[data-row="${s.id}"]`), 'Programmer la suppression');
      const dlg = page.getByTestId('dlg-delete');
      await dlg.locator('#f-confirm').fill('pas le bon nom');
      await dlg.locator('#f-reason').fill(reason);
      const clicked = await send(page, 'dlg-delete');
      const wrongText = await dlgText(page, 'dlg-delete');
      const wrongStatus = (await wsDetail(request, sa, s.id)).status;
      const wrongApi = await scheduleDeletion(request, sa, s, why('mauvais nom'), 'pas le bon nom');
      rec.seen(`wrong name: button ${clicked ? 'clicked' : 'greyed'}, dialog open ${await dlg.isVisible()}, shop still ${wrongStatus}; API ${said(wrongApi)}; dialog: ${wrongText.slice(0, 300)}`);
      await dlg.locator('#f-confirm').fill(s.name);
      await rec.shot(page, 'dialog');
      await send(page, 'dlg-delete');
      await toast(page, 'Suppression programmée.');

      const d = await wsDetail(request, sa, s.id);
      const chans = await must(asAdm<{ name: string; status: string }[]>(request, sa, 'GET', `/admin/workspaces/${s.id}/channels`), 'channels');
      rec.seen(`admin: ${wsText(d)} (in ${daysTo(d.deletionScheduledAt).toFixed(2)} days); pages: ${chans.map((c) => `${c.name} ${c.status}`).join(', ')}`);
      const create = await asShop(request, s.owner, 'POST', '/products', { name: `Lampe ${uid()}`, price: 2500, stock: 3 });
      const sub = await asShop<{ status: string; cancelAtPeriodEnd: boolean }>(request, s.owner, 'GET', '/billing/subscription');
      rec.seen(`merchant POST /products: ${said(create)}; subscription ${sub.data?.status} cancelAtPeriodEnd ${sub.data?.cancelAtPeriodEnd} (${said(sub)})`);
      await mp.goto('/fr/home');
      const banner = await until(() => shellBanner(mp, 'deletionScheduled'), (x) => x !== '', { timeoutMs: 20_000 });
      rec.seen(`merchant banner: « ${banner} »`);
      await rec.shot(mp, 'merchant-banner');
      const mail = await mailAbout(s.owner.email, since, /suppression/i, 40_000);
      const notices = await until(() => notifTypes(request, s.owner), (n) => n.some((x) => /deletion_scheduled/.test(x)), { timeoutMs: 20_000, everyMs: 1_500 });
      rec.seen(`owner: ${mailLine(mail)}`);
      rec.seen(`owner notifications: ${notices.join(' ; ') || 'none'}`);
      const row = (await wsRows(request, sa, `q=${encodeURIComponent(s.name)}`)).find((r) => r.id === s.id)!;
      const credits = await grant(request, sa, s.id, 10, why('crédits après suppression'));
      const susp = await suspend(request, sa, s.id, why('suspension après suppression'));
      rec.seen(`admin afterwards (S14, recorded): add credits ${said(credits)} [menu: ${actionOf(row, 'add_credits')}], suspend ${said(susp)} [menu: ${actionOf(row, 'suspend')}], cancel deletion [menu: ${actionOf(row, 'cancel_deletion')}]`);
      await page.goto(`/fr/admin/workspaces?q=${encodeURIComponent(s.name)}`);
      const pill = line(await page.locator(`tr[data-row="${s.id}"]`).innerText({ timeout: 20_000 }));
      rec.seen(`list row: ${pill}`);
      const audit = await auditBy(request, sa, reason);
      rec.seen(`audit: ${auditLine(audit)}`);

      expect(wrongStatus).toBe('active');
      expect(wrongApi.status).toBe(422);
      expect(d.status).toBe('deletion_scheduled');
      expect(daysTo(d.deletionScheduledAt)).toBeGreaterThan(29.9);
      expect(daysTo(d.deletionScheduledAt)).toBeLessThan(30.1);
      expect(chans.every((c) => c.status === 'disconnected'), 'every page is disconnected').toBe(true);
      expect(create.status).toBe(409);
      expect(create.error?.code).toBe('WORKSPACE_DELETION_SCHEDULED');
      expect(create.error?.message).toMatch(/^Suppression programmée le .+ : annulez-la d.abord\.$/);
      expect(create.error?.message ?? '', 'fix 22/12: a date a person reads, never « 2027-01-21T10:22:47.109Z »').not.toMatch(/\d{4}-\d{2}-\d{2}T/);
      expect([credits.status, codeOf(credits as Reply)], 'fix 22/12: « Ajouter des crédits » refused like the menu says').toEqual([409, 'WORKSPACE_DELETION_SCHEDULED']);
      expect([susp.status, codeOf(susp as Reply)], 'fix 22/12: « Suspendre » refused with the same reason').toEqual([409, 'WORKSPACE_DELETION_SCHEDULED']);
      expect(banner).toMatch(/Suppression/);
      expect(banner).toMatch(/\d{2}\/\d{2}\/\d{4}|\d{1,2} \S+ \d{4}/);
      expect(mail, 'e-mail to the Owner').not.toBeNull();
      expect(notices.some((x) => /deletion_scheduled/.test(x))).toBe(true);
      expect(pill).toMatch(/SUPPRESSION/);
      expect(audit.length).toBe(1);
    },
  );

  wfCase(
    {
      id: 'ADW-014', area: A, kind: 'workflow',
      title: 'Cancelling a scheduled deletion: by the admin, by the Owner, and a suspended shop stays suspended',
      factors: { actor: 'super_admin / Owner', shop: 'active with pages / suspended before the scheduling' },
      steps: ['Schedule; the admin cancels from the row menu with a reason', 'Merchant: POST /products, channels', 'Schedule again; the Owner cancels (POST /workspace/deletion/cancel)', 'Another shop: suspend, schedule, cancel', 'Audit rows'],
      expected: 'After a cancel: status=active, mutations work, the pages stay disconnected (reconnection needed); the Owner can cancel alone; a shop suspended before the scheduling comes back suspended (a sanction outlives the deletion); each cancel by the admin has its audit row.',
      spec: '04 §16 · 03 §29 DEL-05 · 13 AT-DEL-05',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const s = await newShop(request, 'cancel-del', { pages: true });
      await must(scheduleDeletion(request, sa, s, why('programmation 1')), 'schedule');
      const reason = why('annulation admin');
      const page = await adminPage(browser, sa, `/fr/admin/workspaces?q=${encodeURIComponent(s.name)}`);
      await expect(page.locator(`tr[data-row="${s.id}"]`)).toBeVisible({ timeout: 30_000 });
      await pick(page, page.locator(`tr[data-row="${s.id}"]`), 'Annuler la suppression');
      await page.getByTestId('dlg-cancel_deletion').locator('#f-reason').fill(reason);
      await send(page, 'dlg-cancel_deletion');
      await toast(page, 'Suppression annulée.');
      const d1 = await wsDetail(request, sa, s.id);
      const create = await asShop(request, s.owner, 'POST', '/products', { name: `Lampe ${uid()}`, price: 2500, stock: 3 });
      const chans = await must(asShop<{ name: string; status: string }[]>(request, s.owner, 'GET', '/channels'), 'channels');
      rec.seen(`cancel by the admin: ${wsText(d1)}; merchant POST /products ${said(create)}; pages ${chans.map((c) => `${c.name} ${c.status}`).join(', ')}`);
      const audit = await auditBy(request, sa, reason);
      rec.seen(`audit: ${auditLine(audit)}`);

      await must(scheduleDeletion(request, sa, s, why('programmation 2')), 'schedule again');
      const byOwner = await asShop(request, s.owner, 'POST', '/workspace/deletion/cancel', {});
      const d2 = await wsDetail(request, sa, s.id);
      rec.seen(`cancel by the Owner: ${said(byOwner)} → ${wsText(d2)}; notifications: ${(await notifTypes(request, s.owner)).slice(0, 6).join(' ; ')}`);

      const z = await newShop(request, 'cancel-susp');
      await must(suspend(request, sa, z.id, why('sanction avant suppression'), 'fraud'), 'suspend');
      const sched = await scheduleDeletion(request, sa, z, why('programmation suspendu'));
      const cancel = await cancelDeletion(request, sa, z.id, why('annulation suspendu'));
      const d3 = await wsDetail(request, sa, z.id);
      rec.seen(`suspended shop: schedule ${said(sched)}, cancel ${said(cancel)} → ${wsText(d3)}`);

      expect(d1.status).toBe('active');
      expect(create.status).toBeLessThan(300);
      expect(chans.length).toBeGreaterThan(0);
      expect(chans.every((c) => c.status === 'disconnected'), 'the pages stay disconnected after a cancel').toBe(true);
      expect(audit.length).toBe(1);
      expect(byOwner.ok).toBe(true);
      expect(d2.status).toBe('active');
      expect(sched.ok).toBe(true);
      expect(d3.status, 'a sanction outlives the deletion').toBe('suspended');
    },
  );

  wfCase(
    {
      id: 'ADW-015', area: A, kind: 'workflow',
      title: 'Read-only impersonation by the super admin: 30 minutes, reads only, banner, audit, nothing sent to the owner',
      factors: { role: 'super_admin', reason: '9 chars / valid', requests: 'GET / POST / PATCH / data export' },
      steps: ['API: start with a 9-character reason', 'Row menu « Se connecter en tant que » with a reason', 'Banner of the merchant shell', 'Reload the tab', 'API session: reads (products, workspace, /me/sessions)', 'Writes (create a product, rename the shop) and GET /me/data-export', 'End the session, use the token again', 'Audit of the session', 'Owner mailbox'],
      expected: '9 characters ⇒ 422 ADMIN_REASON_REQUIRED; expiresAt = start + 30 min; banner « Vous agissez en tant que {shop} · lecture seule · {mm} min » + « Quitter »; after a reload « Session d\'impersonation terminée » + « Retour à l\'admin »; every GET answers; every write ⇒ 403 ADMIN_IMPERSONATION_FORBIDDEN_ACTION and nothing changes; the data export is refused; after the end the token ⇒ 401 ADMIN_IMPERSONATION_EXPIRED; audit impersonation.start / .action / .stop, actionsCount = the requests made; no e-mail to the Owner.',
      spec: '03 §19 ADM-09 · 04 §17 · 11 ADMIN_IMPERSONATION_* · 12 §26 Workspaces · 13 AT-IMP-01, AT-IMP-02',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const s = await newShop(request, 'imp');
      const prod = await createProduct(request, s.owner, { name: `Lampe ${uid()}` });
      const since = Date.now();
      const short = await impersonate(request, sa, s.id, 'neuf car.');
      rec.seen(`reason of 9 characters: ${said(short)}`);

      const page = await adminPage(browser, sa, `/fr/admin/workspaces?q=${encodeURIComponent(s.name)}`);
      await expect(page.locator(`tr[data-row="${s.id}"]`)).toBeVisible({ timeout: 30_000 });
      await pick(page, page.locator(`tr[data-row="${s.id}"]`), /Se connecter en tant que/);
      const dlgSeen = await dlgText(page, 'dlg-impersonate');
      await page.getByTestId('dlg-impersonate').locator('#f-reason').fill(why('impersonation écran'));
      await send(page, 'dlg-impersonate');
      await expect(page.getByTestId('impersonation-bar')).toBeVisible({ timeout: 30_000 });
      const bar = await textOf(page, 'impersonation-bar');
      rec.seen(`dialog: ${dlgSeen.slice(0, 260)}`);
      rec.seen(`banner on ${page.url().split('/fr')[1]}: « ${bar} »`);
      await rec.shot(page, 'banner');
      await page.reload();
      await expect(page.getByText("Session d'impersonation terminée")).toBeVisible({ timeout: 30_000 });
      const ended = line(await page.locator('body').innerText(), 400);
      rec.seen(`after a reload: ${ended}`);
      await rec.shot(page, 'after-reload');
      const back = await page.getByRole('button', { name: "Retour à l'admin" }).first().click({ timeout: 15_000 }).then(() => true, () => false);
      if (back) await page.waitForURL(/\/fr\/admin/, { timeout: 20_000 }).catch(() => undefined);
      const backUrl = page.url().replace(/^https?:\/\/[^/]+/, '');
      rec.seen(`« Retour à l'admin »: ${back ? 'clicked' : 'NOT clickable within 15 s'}; address then ${backUrl}`);
      if (!back || !/\/fr\/admin/.test(backUrl)) await rec.shot(page, 'back-to-admin');

      const reason = why('impersonation api');
      const imp = await must(impersonate(request, sa, s.id, reason), 'start a session');
      const minutes = (Date.parse(imp.expiresAt) - Date.now()) / 60_000;
      const g1 = await asImp<{ id: string }[]>(request, imp, s.id, 'GET', '/products?pageSize=25');
      const g2 = await asImp<{ name: string }>(request, imp, s.id, 'GET', '/workspace');
      const g3 = await asImp<unknown[]>(request, imp, s.id, 'GET', '/me/sessions');
      const w1 = await asImp(request, imp, s.id, 'POST', '/products', { name: `Intrus ${uid()}`, price: 100, stock: 1 });
      const w2 = await asImp(request, imp, s.id, 'PATCH', '/workspace', { name: 'Renommé par un admin' });
      const ex = await asImp(request, imp, s.id, 'GET', '/me/data-export');
      rec.seen(`session of ${minutes.toFixed(1)} min · GET /products ${said(g1)} (${g1.data?.length} product) · GET /workspace ${said(g2)} « ${g2.data?.name} » · GET /me/sessions ${said(g3)} (${g3.data?.length} row)`);
      rec.seen(`writes: POST /products ${said(w1)} · PATCH /workspace ${said(w2)} · GET /me/data-export ${said(ex)}`);
      const mineAfter = await must(asShop<{ id: string }[]>(request, s.owner, 'GET', '/products?pageSize=25'), 'products of the merchant');
      const nameAfter = (await must(asShop<{ name: string }>(request, s.owner, 'GET', '/workspace'), 'workspace')).name;
      const sessions = await must(asAdm<{ id: string; actionsCount: number; active: boolean }[]>(request, sa, 'GET', '/admin/impersonation/sessions'), 'sessions');
      const mine = sessions.find((x) => x.id === imp.sessionId);
      const stop = await asAdm(request, sa, 'DELETE', `/admin/impersonation/sessions/${imp.sessionId}`);
      const late = await asImp(request, imp, s.id, 'GET', '/products?pageSize=5');
      rec.seen(`after the writes: ${mineAfter.length} product(s), shop named « ${nameAfter} »; session actionsCount ${mine?.actionsCount}; end ${said(stop)}; token afterwards ${said(late)}`);
      const rows = (await auditRows(request, sa, { impersonationSessionId: imp.sessionId })).rows;
      const kinds = rows.map((r) => r.action);
      rec.seen(`audit of the session: ${kinds.join(', ')}; start reason « ${rows.find((r) => r.action === 'impersonation.start')?.reason} »`);
      const mails = mailsTo(s.owner.email, since).filter((m) => m.template !== 'auth/verify');
      rec.seen(`e-mails to the owner since the start (the sign-up verification e-mail left out): ${mails.map((m) => m.subject).join(' ; ') || 'none'}`);

      expect(short.status).toBe(422);
      expect(short.error?.code).toBe('ADMIN_REASON_REQUIRED');
      expect(bar).toMatch(/Vous agissez en tant que/);
      expect(bar).toContain(s.name);
      expect(bar).toMatch(/lecture seule · \d+ min/);
      expect(bar).toMatch(/Quitter/);
      expect(ended, 'the reloaded tab says the session is over').toContain("Session d'impersonation terminée");
      expect(back && /\/fr\/admin/.test(backUrl), "« Retour à l'admin » brings back to the admin").toBe(true);
      expect(minutes).toBeGreaterThan(29);
      expect(minutes).toBeLessThanOrEqual(30.1);
      expect([g1.status, g2.status, g3.status]).toEqual([200, 200, 200]);
      expect(g1.data.map((p) => p.id)).toContain(prod.id);
      for (const w of [w1, w2, ex]) expect([w.status, codeOf(w)]).toEqual([403, 'ADMIN_IMPERSONATION_FORBIDDEN_ACTION']);
      expect(mineAfter.length).toBe(1);
      expect(nameAfter).toBe(s.name);
      expect(mine?.actionsCount).toBe(6);
      expect([late.status, codeOf(late)]).toEqual([401, 'ADMIN_IMPERSONATION_EXPIRED']);
      expect(kinds).toContain('impersonation.start');
      expect(kinds).toContain('impersonation.action');
      expect(kinds).toContain('impersonation.stop');
      expect(rows.find((r) => r.action === 'impersonation.start')?.reason).toBe(reason);
      expect(mails.length, 'no e-mail to the Owner').toBe(0);
    },
  );

  wfCase(
    {
      id: 'ADW-016', area: A, kind: 'workflow',
      title: 'What each platform role may do on a workspace',
      factors: { roles: 'support, moderator, finance, read', actions: 'list, sheet, viewers, impersonate, trust level, suspend, reactivate, create, patch, schedule deletion, release' },
      steps: ['Each role calls each action on one shop', 'The shop after all the refusals', 'The list as read', 'The list as support'],
      expected: 'Exactly the permission table: suspend / reactivate / create / patch / schedule deletion / release = super admin only; impersonation = super admin + support; trust level = super admin + moderator; every other call ⇒ 403 FORBIDDEN and the shop is unchanged; every role reads the list, the sheet and the viewers; the read screen has no « Créer un espace » and no write action in the row menu; the support menu offers impersonation and credits, never « Suspendre ».',
      spec: '01-nest-module-map §3.2 platform keys · 03 §29 PRL-01 · 13 AT-PRL-01, AT-IMP-01',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const s = await newShop(request, 'roles');
      const none = '00000000-0000-4000-8000-000000000000';
      const opened: Impersonation[] = [];
      const calls: [string, string[], (a: Adm) => Promise<Reply>][] = [
        ['list', OTHERS, (a) => asAdm(request, a, 'GET', `/admin/workspaces?q=${encodeURIComponent(s.name)}`)],
        ['sheet', OTHERS, (a) => asAdm(request, a, 'GET', `/admin/workspaces/${s.id}`)],
        ['viewer products', OTHERS, (a) => asAdm(request, a, 'GET', `/admin/products?workspaceId=${s.id}`)],
        ['impersonate', ['support'], async (a) => {
          const r = await impersonate(request, a, s.id, why('rôle impersonation'));
          if (r.ok) opened.push(r.data);
          return r;
        }],
        ['trust level', ['moderator'], (a) => asAdm(request, a, 'POST', `/admin/workspaces/${s.id}/trust-level`, { trustLevel: 'standard', reason: why('rôle confiance') })],
        ['suspend', [], (a) => suspend(request, a, s.id, why('rôle suspension'))],
        ['reactivate', [], (a) => reactivate(request, a, s.id, why('rôle réactivation'))],
        ['create', [], (a) => asAdm(request, a, 'POST', '/admin/workspaces', { name: `QA adm interdit ${uid()}`, ownerEmail: `e2e.qaadm-forbid.${uid()}@example.com`, trialMonths: 0, sendInvite: false, assistedOnboarding: false, reason: why('rôle création') }, idem())],
        ['patch', [], (a) => asAdm(request, a, 'PATCH', `/admin/workspaces/${s.id}`, { name: 'Renommé sans droit', reason: why('rôle renommage') })],
        ['schedule deletion', [], (a) => scheduleDeletion(request, a, s, why('rôle suppression'))],
        ['release a page', [], (a) => asAdm(request, a, 'POST', `/admin/channels/${none}/release`, { reason: why('rôle libération') })],
      ];
      const wrong: string[] = [];
      for (const role of OTHERS) {
        const cells: string[] = [];
        for (const [name, allowed, call] of calls) {
          const r = await call(t[role]);
          const may = allowed.includes(role);
          const fits = may ? r.status !== 403 : r.status === 403 && codeOf(r) === 'FORBIDDEN';
          cells.push(`${name} ${r.ok ? r.status : `${r.status} ${codeOf(r)}`}${fits ? '' : ' ✗'}`);
          if (!fits) wrong.push(`${role} · ${name}: ${said(r)} (expected ${may ? 'allowed' : '403 FORBIDDEN'})`);
        }
        rec.seen(`${role}: ${cells.join(' · ')}`);
      }
      for (const o of opened) await asAdm(request, t.support, 'DELETE', `/admin/impersonation/sessions/${o.sessionId}`);
      const d = await wsDetail(request, sa, s.id);
      rec.seen(`the shop afterwards: ${wsText(d)}`);

      const rp = await adminPage(browser, t.read, `/fr/admin/workspaces?q=${encodeURIComponent(s.name)}`);
      await expect(rp.locator(`tr[data-row="${s.id}"]`)).toBeVisible({ timeout: 30_000 });
      const createBtn = await rp.getByTestId('create-workspace').count();
      const readMenu = await menuOf(rp, rp.locator(`tr[data-row="${s.id}"]`));
      await rp.keyboard.press('Escape');
      rec.seen(`as read: « Créer un espace » ${createBtn ? 'PRESENT' : 'absent'}; row menu: ${readMenu.join(' | ')}`);
      await rec.shot(rp, 'read-list');
      const sp = await adminPage(browser, t.support, `/fr/admin/workspaces?q=${encodeURIComponent(s.name)}`);
      await expect(sp.locator(`tr[data-row="${s.id}"]`)).toBeVisible({ timeout: 30_000 });
      const supportMenu = await menuOf(sp, sp.locator(`tr[data-row="${s.id}"]`));
      await sp.keyboard.press('Escape');
      rec.seen(`as support: row menu: ${supportMenu.join(' | ')}`);
      const live = (items: string[], re: RegExp) => items.some((i) => re.test(i) && !i.endsWith(' *'));
      const writes = /Suspendre|Programmer la suppression|Changer de plan|Prolonger|Niveau de confiance|Retirer des crédits/;

      expect(wrong, 'answers that do not fit the permission table').toEqual([]);
      expect(d.status).toBe('active');
      expect(d.name).toBe(s.name);
      expect(createBtn).toBe(0);
      expect(live(readMenu, new RegExp(`${writes.source}|Ajouter des crédits|Se connecter en tant que`)), 'no write action offered to read').toBe(false);
      expect(live(supportMenu, /Se connecter en tant que/)).toBe(true);
      expect(live(supportMenu, /Ajouter des crédits/)).toBe(true);
      expect(live(supportMenu, writes), 'no super-admin action offered to support').toBe(false);
    },
  );

  wfCase(
    {
      id: 'ADW-017', area: A, kind: 'workflow',
      title: 'Arabic pass: overview, workspaces list, detail sheet, suspend dialog',
      factors: { language: 'ar', direction: 'RTL', role: 'super_admin' },
      steps: ['Open /ar/admin', 'Open /ar/admin/workspaces', 'Open the sheet of a shop', 'Open the suspend dialog'],
      expected: 'dir=rtl on every screen, an Arabic title, no horizontal scroll, the dialog inside the window, no raw key, code or « undefined ».',
      spec: 'CLAUDE.md rule 7 (RTL-safe, every string an i18n key) · 12 GLOBAL',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const s = await newShop(request, 'arabe');
      const page = await adminPage(browser, sa, '/ar/admin');
      await expect(page.locator('[data-kpi="workspaces"]')).toBeVisible({ timeout: 30_000 });
      const looks: Look[] = [['overview', await rtlLook(page)]];
      await rec.shot(page, 'ar-overview', { fullPage: true });
      await page.goto(`/ar/admin/workspaces?q=${encodeURIComponent(s.name)}`);
      await expect(page.locator(`tr[data-row="${s.id}"]`)).toBeVisible({ timeout: 30_000 });
      looks.push(['workspaces', await rtlLook(page)]);
      await page.goto(`/ar/admin/workspaces?sheet=${s.id}`);
      await expect(page.getByTestId('ws-sheet')).toBeVisible({ timeout: 30_000 });
      looks.push(['sheet', await rtlLook(page)]);
      await rec.shot(page, 'ar-sheet');
      await page.getByTestId('ws-btn-suspend').click();
      await expect(page.getByTestId('dlg-suspend')).toBeVisible();
      looks.push(['suspend dialog', await rtlLook(page)]);
      await rec.shot(page, 'ar-dialog');
      for (const [where, r] of looks) rec.seen(rtlText(where, r));
      for (const [where, r] of looks) {
        expect(r.dir, `${where}: direction`).toBe('rtl');
        expect(r.overflow, `${where}: horizontal overflow`).toBeLessThanOrEqual(2);
        expect(r.dialogOut, `${where}: dialog inside the window`).toBe(false);
        expect(r.arabicTitle, `${where}: Arabic title`).toBe(true);
        expect(r.odd, `${where}: odd texts`).toEqual([]);
      }
    },
  );
});

/* ================================================================================================================== */
test.describe('ADU — users and read-only viewers', () => {
  /** Opens the users list on one account and returns the admin page. */
  const usersOf = async (browser: Parameters<typeof adminPage>[0], a: Adm, email: string, locale = 'fr') => {
    const page = await adminPage(browser, a, `/${locale}/admin/users?q=${encodeURIComponent(email)}`);
    await expect(rowOf(page, email)).toBeVisible({ timeout: 30_000 });
    return page;
  };
  /** Row menu → item → the reason dialog of a user action → submit. */
  async function userDialog(page: Page, email: string, item: string | RegExp, action: string, reason: string) {
    await pick(page, email, item);
    const dlg = page.getByTestId(`dlg-user-${action}`);
    await expect(dlg).toBeVisible();
    await dlg.locator('#f-reason').fill(reason);
    return send(page, `dlg-user-${action}`);
  }

  wfCase(
    {
      id: 'ADU-001', area: A, kind: 'workflow',
      title: 'Users: the list and the sheet say what the account is',
      factors: { role: 'super_admin', account: 'owner, e-mail not verified, one browser session', filters: 'q, status' },
      steps: ['The owner signs in with a browser', 'Search by e-mail', 'Open the sheet', 'Filter « Bloqué »', '« Effacer les filtres »'],
      expected: 'The row shows the name, the e-mail, the shop with the role Owner and the status NON VÉRIFIÉ; the sheet shows identity, the membership (shop + owner), the session (device, masked IP), 2FA off, the activity; filters live in the URL; the filtered-empty state offers « Effacer les filtres ».',
      spec: '12 §26 Users, Viewers (ADMIN-19 sessions) · 03 §19 ADM-03',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const s = await newShop(request, 'user');
      await userPage(browser, s.owner);
      const u = await userOf(request, sa, s.owner.email);
      const d = await userDetail(request, sa, u.id);
      rec.seen(`API: ${userText(d)}; sessions ${JSON.stringify(d.sessions.map((x) => ({ device: x.device, ip: x.ip })))}`);
      const page = await usersOf(browser, sa, s.owner.email);
      const rowText = line(await rowOf(page, s.owner.email).innerText());
      rec.seen(`row: ${rowText}`);
      await page.goto(`/fr/admin/users?q=${encodeURIComponent(s.owner.email)}&sheet=${u.id}`);
      await expect(page.getByTestId('user-sheet')).toBeVisible({ timeout: 30_000 });
      const sheet = await textOf(page, 'user-sheet', 1200);
      rec.seen(`sheet: ${sheet}`);
      await rec.shot(page, 'user-sheet');
      await page.goto(`/fr/admin/users?q=${encodeURIComponent(s.owner.email)}&status=blocked`);
      await expect(page.getByText('Aucun résultat').first()).toBeVisible({ timeout: 20_000 });
      const empty = await mainText(page, 300);
      await page.reload();
      await expect(page.getByText('Aucun résultat').first()).toBeVisible({ timeout: 20_000 });
      rec.seen(`filtered-empty (${page.url().split('?')[1]}): ${empty}`);
      await page.getByRole('button', { name: 'Effacer les filtres' }).first().click();
      await expect(page).not.toHaveURL(/status=blocked/);

      expect(rowText).toContain(s.name);
      expect(rowText).toMatch(/NON VÉRIFIÉ/);
      expect(d.workspaces).toEqual([{ id: s.id, name: s.name, role: 'owner' }]);
      expect(d.sessions.length, 'at least the browser session').toBeGreaterThanOrEqual(1);
      expect(d.totpEnabled).toBe(false);
      for (const block of ['Identité', 'Espaces', 'Sessions', 'Activité']) expect(sheet.toLowerCase()).toContain(block.toLowerCase());
      expect(sheet).toContain(s.name);
      for (const x of d.sessions) expect(x.ip ?? '', 'the IP of a session is masked').not.toMatch(/^\d+\.\d+\.\d+\.\d+$/);
    },
  );

  wfCase(
    {
      id: 'ADU-002', area: A, kind: 'workflow',
      title: 'Blocking a user: login refused, open session dead, said on both admin sheets, audited; unblocking gives access back',
      factors: { role: 'super_admin', target: 'shop owner with an open browser session' },
      steps: ['Row menu « Bloquer » with a reason', 'The owner reloads their open page', 'Login through the API and on the login screen', 'User sheet and workspace sheet', 'Audit row', 'The admin blocks themself', '« Débloquer »', 'Login'],
      expected: 'Toast « Utilisateur bloqué. », pill BLOQUÉ; the open session stops working; login ⇒ 403 AUTH_USER_BLOCKED « Compte bloqué, contactez le support. » on the login screen; the user sheet shows the reason, the workspace sheet says its owner is blocked; one audit row with the reason; an admin cannot block themself (ADMIN_CANNOT_DEMOTE_SELF); after « Débloquer » the login works.',
      spec: '12 §26 Users · 11 AUTH_USER_BLOCKED, ADMIN_CANNOT_DEMOTE_SELF · 04 §16',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const s = await newShop(request, 'block');
      const mp = await userPage(browser, s.owner);
      const u = await userOf(request, sa, s.owner.email);
      const reason = why('blocage fraude');
      const page = await usersOf(browser, sa, s.owner.email);
      await userDialog(page, s.owner.email, 'Bloquer', 'block', reason);
      await toast(page, 'Utilisateur bloqué.');
      const pill = line(await rowOf(page, s.owner.email).innerText());
      rec.seen(`row after « Bloquer »: ${pill}`);

      await mp.reload();
      const landed = await until(async () => mp.url(), (x) => /login/.test(x), { timeoutMs: 30_000 });
      const old = await asIs(request, s.owner, 'GET', '/me');
      const login = await tryLogin(request, s.owner.email, s.owner.password);
      rec.seen(`owner: open page now on ${landed.split('/fr')[1]}; old token GET /me ${said(old)}; login ${said(login)}`);
      const gp = await guestPage(browser);
      await gp.goto('/fr/login');
      await gp.locator('#email').fill(s.owner.email);
      await gp.locator('#password').fill(s.owner.password);
      await gp.locator('form button[type=submit]').first().click();
      await expect(gp.getByText('Compte bloqué, contactez le support.').first()).toBeVisible({ timeout: 20_000 });
      const screen = await mainText(gp, 300);
      rec.seen(`login screen: ${screen || line(await gp.locator('body').innerText(), 300)}`);
      await rec.shot(gp, 'login-blocked');
      await gp.context().close();

      const d = await userDetail(request, sa, u.id);
      rec.seen(`admin user sheet: ${userText(d)}`);
      await openSheet(page, s.id);
      const ownerBlocked = await textOf(page, 'ws-owner-blocked');
      rec.seen(`workspace sheet: « ${ownerBlocked} »`);
      await rec.shot(page, 'ws-owner-blocked');
      const audit = await auditBy(request, sa, reason);
      rec.seen(`audit: ${auditLine(audit)}`);
      const me = await userOf(request, sa, sa.email);
      const self = await userAction(request, sa, me.id, 'block', why('blocage de soi'));
      rec.seen(`the admin blocks themself: ${said(self)}`);

      await page.goto(`/fr/admin/users?q=${encodeURIComponent(s.owner.email)}`);
      await userDialog(page, s.owner.email, 'Débloquer', 'unblock', why('déblocage'));
      await toast(page, 'Utilisateur débloqué.');
      const again = await tryLogin(request, s.owner.email, s.owner.password);
      rec.seen(`after « Débloquer »: login ${said(again)}`);

      expect(pill).toMatch(/BLOQUÉ/);
      expect(landed).toMatch(/login/);
      expect([login.status, login.error?.code]).toEqual([403, 'AUTH_USER_BLOCKED']);
      expect(login.error?.message).toBe('Compte bloqué, contactez le support.');
      expect(d.status).toBe('blocked');
      expect(d.blockReason).toBe(reason);
      expect(ownerBlocked).not.toBe('');
      expect(audit.length).toBe(1);
      expect(self.error?.code).toBe('ADMIN_CANNOT_DEMOTE_SELF');
      expect(again.ok).toBe(true);
    },
  );

  wfCase(
    {
      id: 'ADU-003', area: A, kind: 'workflow',
      title: 'Revoking the sessions signs the user out everywhere, not out of their account',
      factors: { role: 'super_admin', target: 'owner with a browser session and an API session' },
      steps: ['Sessions in the sheet', 'Row menu « Déconnecter toutes les sessions » with a reason', 'The owner reloads the open page', 'Login again', 'Sheet', 'Audit row'],
      expected: 'Every session of the user ends (the open page goes back to the login); the password is unchanged: a new login works; the sheet then lists the new session only; one audit row with the reason.',
      spec: '12 §26 Users · api-contract POST /admin/users/:id/revoke-sessions',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const s = await newShop(request, 'sessions');
      const mp = await userPage(browser, s.owner);
      const u = await userOf(request, sa, s.owner.email);
      const before = (await userDetail(request, sa, u.id)).sessions.length;
      const reason = why('révocation sessions');
      const page = await usersOf(browser, sa, s.owner.email);
      await userDialog(page, s.owner.email, 'Déconnecter toutes les sessions', 'revoke_sessions', reason);
      await toast(page, 'Sessions déconnectées.');
      const none = (await userDetail(request, sa, u.id)).sessions.length;
      await mp.reload();
      const landed = await until(async () => mp.url(), (x) => /login/.test(x), { timeoutMs: 30_000 });
      const old = await asIs(request, s.owner, 'GET', '/me');
      rec.seen(`sessions in the sheet: ${before} → ${none}; open page now on ${landed.split('/fr')[1]}; old access token GET /me ${said(old)} (a token lives 15 min at most)`);
      const login = await tryLogin(request, s.owner.email, s.owner.password);
      const after = await userDetail(request, sa, u.id);
      rec.seen(`login again: ${said(login)}; ${userText(after)}`);
      const audit = await auditBy(request, sa, reason);
      rec.seen(`audit: ${auditLine(audit)} · after ${JSON.stringify(audit[0]?.after)}`);

      expect(before).toBeGreaterThanOrEqual(1);
      expect(none).toBe(0);
      expect(landed).toMatch(/login/);
      expect(login.ok).toBe(true);
      expect(after.sessions.length).toBe(1);
      expect(after.status).toBe('active');
      expect(audit.length).toBe(1);
    },
  );

  wfCase(
    {
      id: 'ADU-004', area: A, kind: 'workflow',
      title: 'Password reset sent by the admin',
      factors: { role: 'super_admin', target: 'active user, then the same user blocked' },
      steps: ['Row menu « Réinitialiser le mot de passe » with a reason', 'Mailbox', 'Old password before the link is used', 'Follow the link and choose a password', 'Old and new password', 'Audit row', 'Block the user and ask again'],
      expected: 'The user receives the reset e-mail with a link; the link lets them choose a password, after which the old one is refused and the new one accepted; one audit row with the reason; for a blocked user the action is refused (AUTH_USER_BLOCKED) and greyed. Whether the old password works before the link is used is recorded (spec silent S6).',
      spec: '12 §26 Users · api-contract reset-password · 11 AUTH_USER_BLOCKED',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const s = await newShop(request, 'reset');
      const u = await userOf(request, sa, s.owner.email);
      const reason = why('réinitialisation');
      const since = Date.now();
      const page = await usersOf(browser, sa, s.owner.email);
      await userDialog(page, s.owner.email, 'Réinitialiser le mot de passe', 'reset_password', reason);
      await toast(page, 'Lien de réinitialisation envoyé.');
      const mail = await waitForMail(s.owner.email, /reset/, { after: since, timeoutMs: 40_000 });
      rec.seen(`e-mail: « ${mail.subject} » (${mail.template})`);
      const mid = await tryLogin(request, s.owner.email, s.owner.password);
      rec.seen(`S6 — old password before the link is used: ${said(mid)}`);
      rec.note(`Spec silent S6 — admin reset: before the link is used the old password ${mid.ok ? 'still works' : 'is refused'}.`);
      const token = new URLSearchParams(mailLink(mail).split('?')[1]).get('token');
      const set = await anon(request, 'POST', '/auth/reset-password', { token, password: 'Nouveau-pass22' });
      const oldPw = await tryLogin(request, s.owner.email, s.owner.password);
      const newPw = await tryLogin(request, s.owner.email, 'Nouveau-pass22');
      rec.seen(`link used: ${said(set)}; old password ${said(oldPw)}; new password ${said(newPw)}`);
      const audit = await auditBy(request, sa, reason);
      rec.seen(`audit: ${auditLine(audit)}`);
      await must(userAction(request, sa, u.id, 'block', why('blocage avant reset')), 'block');
      const blocked = await userAction(request, sa, u.id, 'reset-password', why('reset bloqué'));
      const row = await userOf(request, sa, s.owner.email);
      rec.seen(`blocked user: ${said(blocked)}; menu item ${actionOf(row, 'reset_password')}`);

      expect(set.ok).toBe(true);
      expect(oldPw.ok).toBe(false);
      expect(newPw.ok).toBe(true);
      expect(audit.length).toBe(1);
      expect(blocked.error?.code).toBe('AUTH_USER_BLOCKED');
      expect(actionOf(row, 'reset_password')).toBe('greyed (AUTH_USER_BLOCKED)');
    },
  );

  wfCase(
    {
      id: 'ADU-005', area: A, kind: 'workflow',
      title: 'Verification e-mail sent again: once per 10 minutes, never for a verified address',
      factors: { role: 'super_admin', target: 'unverified, then verified' },
      steps: ['Row menu « Renvoyer l\'e-mail de vérification »', 'Mailbox', 'Ask again at once', 'The user follows the link', 'Row', 'Ask again on the verified user', 'Audit row'],
      expected: 'The unverified user receives the verification e-mail; a second request within 10 minutes is refused with a readable message; after the link the status is no longer NON VÉRIFIÉ; for a verified address the action is greyed and refused; one audit row.',
      spec: '12 §26 Users (10 min cooldown) · api-contract resend-verification',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const s = await newShop(request, 'verify');
      const u = await userOf(request, sa, s.owner.email);
      const reason = why('renvoi vérification');
      const since = Date.now();
      const page = await usersOf(browser, sa, s.owner.email);
      const before = line(await rowOf(page, s.owner.email).innerText());
      await userDialog(page, s.owner.email, /Renvoyer l'e-mail de vérification/, 'resend_verification', reason);
      await toast(page, 'E-mail de vérification renvoyé.');
      const mail = await waitForMail(s.owner.email, /verify/, { after: since, timeoutMs: 40_000 });
      rec.seen(`row before: ${before}; e-mail: « ${mail.subject} » (${mail.template})`);
      const again = await userAction(request, sa, u.id, 'resend-verification', why('renvoi immédiat'));
      rec.seen(`second request at once: ${said(again)}`);
      const token = new URLSearchParams(mailLink(mail).split('?')[1]).get('token');
      const verify = await anon(request, 'POST', '/auth/verify-email', { token });
      const row = await userOf(request, sa, s.owner.email);
      const third = await userAction(request, sa, u.id, 'resend-verification', why('renvoi vérifié'));
      rec.seen(`link followed: ${said(verify)}; row: verified ${row.emailVerified}, status ${row.status}, menu item ${actionOf(row, 'resend_verification')}; request on the verified user: ${said(third)}`);
      const audit = await auditBy(request, sa, reason);
      rec.seen(`audit: ${auditLine(audit)}`);

      expect(before).toMatch(/NON VÉRIFIÉ/);
      expect(again.ok, 'a second e-mail within 10 minutes is refused').toBe(false);
      expect(again.error?.message ?? '', 'the refusal is a readable sentence').toMatch(/[a-zé]{3,} [a-zé]{2,}/i);
      expect(again.error?.message ?? '').not.toMatch(/[A-Z]{3,}_[A-Z]{3,}/);
      expect(verify.ok).toBe(true);
      expect(row.emailVerified).toBe(true);
      expect(actionOf(row, 'resend_verification'), 'not available for a verified address').toMatch(/^(greyed|absent)/);
      expect(third.ok).toBe(false);
      expect(audit.length).toBe(1);
    },
  );

  wfCase(
    {
      id: 'ADU-006', area: A, kind: 'workflow',
      title: '2FA removed by the admin for a merchant who lost their device',
      factors: { role: 'super_admin', target: 'merchant with 2FA / platform member / user without 2FA', inputs: 'ticket + reason' },
      steps: ['The merchant enables 2FA', 'Login asks the code', 'The dialog « Désactiver la 2FA »', 'Disable with a ticket and a reason', 'Login', 'Sheet and audit row', 'The same on a platform member', 'The same on the user again'],
      expected: 'After the action the merchant signs in with the password alone; the sheet says 2FA off; one audit row with the reason (and the ticket); for a platform member ⇒ refused TWO_FA_REQUIRED_FOR_ROLE and their 2FA stays on; for a user without 2FA the action is greyed and refused.',
      spec: '12 §26 Users (disable 2FA with ticket + reason) · 03 §29 PRL-02 · 11 TWO_FA_REQUIRED_FOR_ROLE',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const s = await newShop(request, 'twofa');
      const bearer = { Authorization: `Bearer ${s.owner.accessToken}` };
      const setup = await anon<{ secret: string }>(request, 'POST', '/auth/2fa/setup', {}, bearer);
      const me: Adm = { ...s.owner, secret: setup.data?.secret ?? '', role: 'read', usedWindow: 0 };
      const enable = await anon(request, 'POST', '/auth/2fa/enable', { code: await nextCode(me) }, bearer);
      const with2fa = await tryLogin(request, s.owner.email, s.owner.password);
      rec.seen(`merchant enables 2FA: ${said(setup)} / ${said(enable)}; login then answers ${with2fa.data?.mfaToken ? 'a 2FA step' : with2fa.data?.accessToken ? 'TOKENS (no 2FA step)' : said(with2fa)}`);
      const u = await userOf(request, sa, s.owner.email);
      const ticket = await createTicket(request, s.owner, { message: 'Bonjour, j’ai perdu mon téléphone et je ne peux plus entrer le code de vérification.' });

      const page = await usersOf(browser, sa, s.owner.email);
      await pick(page, s.owner.email, 'Désactiver la 2FA');
      const dialog = await dlgText(page, 'dlg-user-disable_2fa');
      rec.seen(`dialog: ${dialog}`);
      await rec.shot(page, 'dialog');
      await page.getByRole('button', { name: 'Annuler' }).click();
      const reason = why('2FA perdue');
      const off = await userAction(request, sa, u.id, 'disable-2fa', reason, { ticketId: ticket.id });
      const plain = await tryLogin(request, s.owner.email, s.owner.password);
      const d = await userDetail(request, sa, u.id);
      rec.seen(`disable with ticket ${ticket.number}: ${said(off)}; login ${plain.data?.accessToken ? 'password alone' : plain.data?.mfaToken ? 'STILL asks the code' : said(plain)}; ${userText(d)}`);
      const audit = await auditBy(request, sa, reason);
      rec.seen(`audit: ${auditLine(audit)} · after ${JSON.stringify(audit[0]?.after)}`);
      const member = await userOf(request, sa, t.read.email);
      const onMember = await userAction(request, sa, member.id, 'disable-2fa', why('2FA membre plateforme'));
      const memberAfter = await userOf(request, sa, t.read.email);
      const twice = await userAction(request, sa, u.id, 'disable-2fa', why('2FA déjà coupée'));
      const row = await userOf(request, sa, s.owner.email);
      rec.seen(`platform member: ${said(onMember)} (2FA still ${memberAfter.totpEnabled ? 'on' : 'OFF'}); user without 2FA: ${said(twice)}, menu item ${actionOf(row, 'disable_2fa')}`);

      expect(with2fa.data?.mfaToken, 'the login asks the code once 2FA is on').toBeTruthy();
      expect(off.ok).toBe(true);
      expect(plain.data?.accessToken, 'password alone after the admin action').toBeTruthy();
      expect(d.totpEnabled).toBe(false);
      expect(audit.length).toBe(1);
      expect(JSON.stringify(audit[0]!.after), 'the ticket is kept with the audit row').toContain(ticket.id);
      expect(onMember.error?.code).toBe('TWO_FA_REQUIRED_FOR_ROLE');
      expect(memberAfter.totpEnabled).toBe(true);
      expect(twice.ok).toBe(false);
      expect(actionOf(row, 'disable_2fa'), 'not available without 2FA').toMatch(/^(greyed|absent)/);
    },
  );

  wfCase(
    {
      id: 'ADU-007', area: A, kind: 'workflow',
      title: 'Deletion of a user scheduled by the admin: an owner is blocked, a member enters the 30-day grace',
      factors: { role: 'super_admin', target: 'owner of a shop / operator of that shop' },
      steps: ['DELETE /admin/users/<owner> with a reason', 'Row menu of the owner', 'The operator: row menu « Programmer la suppression (RGPD) » with a reason', 'The operator: status, memberships', 'The shop\'s member list', 'Mailbox', 'Queue of /admin/team', 'Audit rows', 'The operator signs in'],
      expected: 'Owner ⇒ 422 ACCOUNT_OWNS_WORKSPACE, greyed with that reason in the menu, request listed BLOQUÉE; operator ⇒ SUPPRESSION PROGRAMMÉE, date J+30, removed from the shop\'s members, e-mail account.deletion_confirmed, request EN GRÂCE (retirée des espaces) with source admin; audit rows with the reason.',
      spec: '03 §29 DEL-02, DEL-04 · 04 §16 · 12 §26 Users, Roles & deletion',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const s = await newShop(request, 'user-del');
      const op = await inviteMember(request, s.owner, 'operator');
      const owner = await userOf(request, sa, s.owner.email);
      const r1 = why('suppression propriétaire');
      const refused = await asAdm(request, sa, 'DELETE', `/admin/users/${owner.id}`, { reason: r1 });
      const ownerRow = await userOf(request, sa, s.owner.email);
      const ownerReq = await deletionOf(request, sa, s.owner.email);
      rec.seen(`owner: ${said(refused)}; menu item ${actionOf(ownerRow, 'schedule_deletion')}; queue: ${delText(ownerReq)}`);

      const r2 = why('suppression opérateur');
      const since = Date.now();
      const page = await usersOf(browser, sa, op.email);
      await userDialog(page, op.email, /Programmer la suppression/, 'schedule_deletion', r2);
      await toast(page, 'Suppression du compte programmée.');
      const pill = await until(async () => line(await rowOf(page, op.email).innerText().catch(() => '')), (x) => /SUPPRESSION/i.test(x), { timeoutMs: 15_000 });
      const u = await userOf(request, sa, op.email);
      const d = await userDetail(request, sa, u.id);
      const members = (await must(asShop<{ user: { email: string } }[]>(request, s.owner, 'GET', '/workspace/members'), 'members of the shop')).map((m) => ({ email: m.user.email }));
      const mail = await mailAbout(op.email, since, /suppression/i, 40_000);
      const req = await deletionOf(request, sa, op.email);
      rec.seen(`operator row: ${pill}`);
      rec.seen(`operator: ${userText(d)} (in ${daysTo(d.deletion?.scheduledAt).toFixed(2)} days); members of the shop: ${members.map((m) => m.email).join(', ')}`);
      rec.seen(`operator: ${mailLine(mail)}; queue: ${delText(req)}`);
      await page.goto('/fr/admin/team');
      const queueRow = line(await page.getByTestId('deletion-requests').locator('tr', { hasText: op.email }).first().innerText({ timeout: 20_000 }).catch(() => ''));
      rec.seen(`queue on screen: ${queueRow}`);
      await rec.shot(page, 'queue');
      const a1 = await auditBy(request, sa, r1);
      const a2 = await auditBy(request, sa, r2);
      rec.seen(`audit: ${auditLine(a1)} || ${auditLine(a2)}`);
      const login = await tryLogin(request, op.email, op.password);
      rec.seen(`the operator signs in during the grace: ${said(login)} (DEL-01: « cancel by logging in »)`);

      expect([refused.status, refused.error?.code]).toEqual([422, 'ACCOUNT_OWNS_WORKSPACE']);
      expect(actionOf(ownerRow, 'schedule_deletion')).toBe('greyed (ACCOUNT_OWNS_WORKSPACE)');
      expect(ownerReq?.status).toBe('blocked');
      expect(pill).toMatch(/SUPPRESSION PROGRAMMÉE/);
      expect(d.status).toBe('deletion_scheduled');
      expect(daysTo(d.deletion?.scheduledAt)).toBeGreaterThan(29.9);
      expect(daysTo(d.deletion?.scheduledAt)).toBeLessThan(30.1);
      expect(d.workspaces).toEqual([]);
      expect(members.map((m) => m.email)).not.toContain(op.email);
      expect(mail, 'e-mail account.deletion_confirmed').not.toBeNull();
      expect(req?.status).toBe('grace');
      expect(req?.source).toBe('admin');
      expect(queueRow).toMatch(/EN GRÂCE/);
      expect(queueRow, 'one of the two grace states of DEL-04').toMatch(/EN GRÂCE · (export envoyé|retirée des espaces)/i);
      expect(a1.length).toBeGreaterThanOrEqual(1);
      expect(a2.length).toBe(1);
    },
  );

  wfCase(
    {
      id: 'ADU-008', area: A, kind: 'workflow',
      title: 'Identity corrected by the admin (API): reason required, visible to the user, before / after in the audit',
      factors: { role: 'super_admin', fields: 'firstName, locale', reason: 'none / valid' },
      steps: ['PATCH /admin/users/:id without reason', 'PATCH with a reason', 'Admin sheet', 'The user\'s GET /me', 'Audit row', 'Row menu on the screen'],
      expected: 'No reason ⇒ 422 and nothing changed; with a reason the first name and the language change for the user too; the audit row carries the reason and the before / after values. No screen is specified for this action (spec silent S1): the menu is recorded.',
      spec: 'api-contract PATCH /admin/users/:id · 01-nest-module-map §3.2 admin.users.write · 04 §17',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const s = await newShop(request, 'edit-user');
      const u = await userOf(request, sa, s.owner.email);
      const bare = await asAdm(request, sa, 'PATCH', `/admin/users/${u.id}`, { firstName: 'Yasmine' });
      const untouched = (await userOf(request, sa, s.owner.email)).firstName;
      const reason = why('correction identité');
      const done = await asAdm(request, sa, 'PATCH', `/admin/users/${u.id}`, { firstName: 'Yasmine', locale: 'ar', reason });
      const d = await userDetail(request, sa, u.id);
      const me = await must(asShop<{ firstName: string; locale: string }>(request, s.owner, 'GET', '/me'), 'GET /me');
      rec.seen(`without reason: ${said(bare)} (first name still « ${untouched} »); with a reason: ${said(done)}; admin sheet « ${d.firstName} » ${d.locale}; the user's /me « ${me.firstName} » ${me.locale}`);
      const audit = await auditBy(request, sa, reason);
      rec.seen(`audit: ${auditLine(audit)} · before ${JSON.stringify(audit[0]?.before)} · after ${JSON.stringify(audit[0]?.after)}`);
      const page = await usersOf(browser, sa, s.owner.email);
      const menu = await menuOf(page, s.owner.email);
      await page.keyboard.press('Escape');
      rec.seen(`row menu on the screen: ${menu.join(' | ')}`);
      rec.note(`Spec silent S1 — « edit a user »: the API exists (PATCH /admin/users/:id); the row menu ${menu.some((m) => /modifier|éditer|corriger/i.test(m)) ? 'offers it' : 'has no such item'}.`);

      expect(bare.status).toBe(422);
      expect(untouched).toBe(s.owner.firstName);
      expect(done.ok).toBe(true);
      expect([d.firstName, d.locale]).toEqual(['Yasmine', 'ar']);
      expect([me.firstName, me.locale]).toEqual(['Yasmine', 'ar']);
      expect(audit.length).toBe(1);
      expect((audit[0]!.before as { firstName?: string } | null)?.firstName).toBe(s.owner.firstName);
      expect((audit[0]!.after as { firstName?: string } | null)?.firstName).toBe('Yasmine');
    },
  );

  wfCase(
    {
      id: 'ADU-009', area: A, kind: 'workflow',
      title: 'User actions are for the super admin only',
      factors: { roles: 'support, moderator, finance, read', actions: 'patch, block, reset password, revoke sessions, disable 2FA, resend verification, schedule deletion' },
      steps: ['Each role calls each action on one user', 'Each role reads the list and the sheet', 'The user afterwards', 'The list as support'],
      expected: 'Every write ⇒ 403 FORBIDDEN; the user is unchanged (active, session alive, no e-mail sent); every role reads the list and the sheet; on the support screen the row menu offers no write action.',
      spec: '01-nest-module-map §3.2 admin.users.write · 13 AT-PRL-01',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const s = await newShop(request, 'user-roles');
      const u = await userOf(request, sa, s.owner.email);
      const signUpMail = await mailAbout(s.owner.email, 0, /rifiez/i, 30_000);
      const since = Date.now();
      const writes: [string, (a: Adm) => Promise<Reply>][] = [
        ['patch', (a) => asAdm(request, a, 'PATCH', `/admin/users/${u.id}`, { firstName: 'Intrus', reason: why('rôle patch') })],
        ['block', (a) => userAction(request, a, u.id, 'block', why('rôle blocage'))],
        ['reset password', (a) => userAction(request, a, u.id, 'reset-password', why('rôle reset'))],
        ['revoke sessions', (a) => userAction(request, a, u.id, 'revoke-sessions', why('rôle sessions'))],
        ['disable 2FA', (a) => userAction(request, a, u.id, 'disable-2fa', why('rôle 2FA'))],
        ['resend verification', (a) => userAction(request, a, u.id, 'resend-verification', why('rôle vérification'))],
        ['schedule deletion', (a) => asAdm(request, a, 'DELETE', `/admin/users/${u.id}`, { reason: why('rôle suppression') })],
      ];
      const wrong: string[] = [];
      for (const role of OTHERS) {
        const cells: string[] = [];
        for (const [name, call] of writes) {
          const r = await call(t[role]);
          cells.push(`${name} ${r.ok ? r.status : `${r.status} ${codeOf(r)}`}`);
          if (!(r.status === 403 && codeOf(r) === 'FORBIDDEN')) wrong.push(`${role} · ${name}: ${said(r)}`);
        }
        const list = await asAdm(request, t[role], 'GET', `/admin/users?q=${encodeURIComponent(s.owner.email)}`);
        const sheet = await asAdm(request, t[role], 'GET', `/admin/users/${u.id}`);
        if (!list.ok || !sheet.ok) wrong.push(`${role} · read: list ${said(list)}, sheet ${said(sheet)}`);
        rec.seen(`${role}: ${cells.join(' · ')} · list ${list.status} · sheet ${sheet.status}`);
      }
      const d = await userDetail(request, sa, u.id);
      const alive = await asShop(request, s.owner, 'GET', '/me');
      const mails = mailsTo(s.owner.email, since).filter((m) => m.at !== signUpMail?.at);
      rec.seen(`the user afterwards: ${userText(d)}; own session GET /me ${said(alive)}; e-mails since (the sign-up e-mail left out): ${mails.map((m) => m.subject).join(' ; ') || 'none'}`);
      const sp = await usersOf(browser, t.support, s.owner.email);
      const menu = await menuOf(sp, s.owner.email);
      await sp.keyboard.press('Escape');
      rec.seen(`row menu as support: ${menu.join(' | ')}`);
      await rec.shot(sp, 'support-users');

      expect(wrong, 'answers that do not fit the permission table').toEqual([]);
      expect(d.status).toBe('active');
      expect(d.firstName).toBe(s.owner.firstName);
      expect(alive.ok).toBe(true);
      expect(mails.length).toBe(0);
      expect(menu.filter((m) => !/Ouvrir la fiche/.test(m) && !m.endsWith(' *')), 'no write action offered to support').toEqual([]);
    },
  );

  wfCase(
    {
      id: 'ADU-010', area: A, kind: 'workflow',
      title: 'Conversation viewer: reason asked, personal data masked, nothing to write, « Afficher » for the super admin only, all audited',
      factors: { roles: 'super_admin, support, read', data: 'customer with a name and a phone, who wrote a phone number', reason: '5 chars / valid' },
      steps: ['A customer writes with a phone number', 'The merchant fills the client\'s name and phone', 'List of the shop\'s conversations in the admin', 'Open with a 5-character reason', 'Open with a reason', 'The thread', '« Afficher » as super admin with a reason', 'The same as support and as read', 'Unknown conversation', 'Audit rows'],
      expected: 'The list and the thread mask the customer (name shortened, phone like « 05•• •• •• 67 »); < 10 characters ⇒ refused and the thread is not shown; no composer and no export; badge « LECTURE SEULE · JOURNALISÉ »; each open ⇒ audit viewer.open with the reason; « Afficher » by the super admin with a reason ⇒ unmasked + audit viewer.unmask; support and read ⇒ no button and 403; unknown id ⇒ not found.',
      spec: '03 §19 ADM-08 · 04 §17 · 12 §26 Viewers · 13 AT-AUD-01',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const s = await newShop(request, 'viewer', { pages: true });
      const phone = '0550123467';
      const { conversation } = await customerSays(request, s.owner, { channelId: s.shop!.facebook.id, sender: nextSender(), text: `Salam, appelez-moi au ${phone}, livraison au 12 rue Didouche Mourad, Alger.` }, 0);
      const conv = await asShop<{ client: { id?: string; name: string } }>(request, s.owner, 'GET', `/conversations/${conversation.id}`);
      const clientId = conv.data?.client?.id;
      const patched = clientId ? await asShop(request, s.owner, 'PATCH', `/clients/${clientId}`, { name: 'Karim Mansouri', phone }) : null;
      rec.seen(`merchant: conversation ${conversation.id.slice(0, 8)} of « ${conv.data?.client?.name} »; client named Karim Mansouri with phone ${phone}: ${patched ? said(patched) : 'no client id in the conversation (name and phone left as the fake Meta gave them)'}`);
      const fullName = patched?.ok ? 'Karim Mansouri' : (conv.data?.client?.name ?? '');

      type Row = { id: string; customer: { name: string; phone: string | null }; lastMessagePreview: string | null };
      type Thread = { masked: boolean; customer: { name: string; phone: string | null }; messages: { author: string; text: string | null }[] };
      const rows = (await must(asAdm<Row[]>(request, sa, 'GET', `/admin/conversations?workspaceId=${s.id}`), 'viewer list')) ?? [];
      const mine = rows.find((r) => r.id === conversation.id);
      rec.seen(`admin list: customer « ${mine?.customer.name} » phone « ${mine?.customer.phone} » preview « ${mine?.lastMessagePreview} »`);
      const short = await asAdm(request, sa, 'GET', `/admin/conversations/${conversation.id}?reason=court`);
      const reason = why('lecture conversation');
      const open = await asAdm<Thread>(request, t.support, 'GET', `/admin/conversations/${conversation.id}?reason=${encodeURIComponent(reason)}`);
      const texts = (open.data?.messages ?? []).map((m) => m.text ?? '').join(' | ');
      rec.seen(`open with « court »: ${said(short)}; open by support with a reason: ${said(open)} masked ${open.data?.masked}, customer « ${open.data?.customer.name} » « ${open.data?.customer.phone} », messages: ${line(texts, 300)}`);

      const page = await adminPage(browser, sa, `/fr/admin/viewers/conversations/${conversation.id}`);
      await expect(page.getByTestId('viewer-reason')).toBeVisible({ timeout: 30_000 });
      await page.getByTestId('viewer-reason').locator('#f-reason').fill('court');
      const gate = await page.getByTestId('viewer-open').isDisabled();
      const threadBefore = await page.getByTestId('viewer-thread').count();
      const r2 = why('lecture écran');
      await page.getByTestId('viewer-reason').locator('#f-reason').fill(r2);
      await page.getByTestId('viewer-open').click();
      await expect(page.getByTestId('viewer-thread')).toBeVisible({ timeout: 20_000 });
      const thread = await textOf(page, 'viewer-thread', 1500);
      const whole = await mainText(page, 3000);
      const writing = await page.locator('main textarea, main [contenteditable="true"]').count();
      const exporting = await page.getByRole('button', { name: /export/i }).count();
      rec.seen(`screen: with 5 characters the button is ${gate ? 'greyed' : 'ENABLED'} and the thread is ${threadBefore ? 'SHOWN' : 'hidden'}; thread: ${thread.slice(0, 500)}`);
      rec.seen(`screen: text fields to write ${writing}, export buttons ${exporting}, badge ${/LECTURE SEULE · JOURNALISÉ/.test(whole) ? 'present' : 'ABSENT'}`);
      await rec.shot(page, 'thread-masked');
      const r3 = why('affichage données');
      await page.getByTestId('viewer-unmask').click();
      await page.getByTestId('dlg-unmask').locator('#f-reason').fill(r3);
      await send(page, 'dlg-unmask');
      const clear = await until(() => textOf(page, 'viewer-thread', 1500), (x) => x.includes(phone), { timeoutMs: 15_000 });
      rec.seen(`after « Afficher »: ${clear.slice(0, 400)}`);
      await rec.shot(page, 'thread-unmasked');

      const bySupport = await asAdm(request, t.support, 'POST', `/admin/conversations/${conversation.id}/unmask`, { reason: why('affichage support') });
      const byRead = await asAdm(request, t.read, 'POST', `/admin/conversations/${conversation.id}/unmask`, { reason: why('affichage lecture') });
      const readOpen = await asAdm<Thread>(request, t.read, 'GET', `/admin/conversations/${conversation.id}?reason=${encodeURIComponent(why('lecture rôle lecture'))}`);
      const unknown = await asAdm(request, sa, 'GET', `/admin/conversations/00000000-0000-4000-8000-000000000000?reason=${encodeURIComponent(reason)}`);
      rec.seen(`« Afficher » by support: ${said(bySupport)}; by read: ${said(byRead)}; read opens the thread: ${said(readOpen)} masked ${readOpen.data?.masked}; unknown conversation: ${said(unknown)}`);
      const sp = await adminPage(browser, t.support, `/fr/admin/viewers/conversations/${conversation.id}`);
      await sp.getByTestId('viewer-reason').locator('#f-reason').fill(why('lecture support écran'));
      await sp.getByTestId('viewer-open').click();
      await expect(sp.getByTestId('viewer-thread')).toBeVisible({ timeout: 20_000 });
      const supportButton = await sp.getByTestId('viewer-unmask').count();
      rec.seen(`thread as support: « Afficher » ${supportButton ? 'PRESENT' : 'absent'}`);
      const a1 = await auditBy(request, sa, reason);
      const a2 = await auditBy(request, sa, r2);
      const a3 = await auditBy(request, sa, r3);
      rec.seen(`audit: ${auditLine(a1)} || ${auditLine(a2)} || ${auditLine(a3)}`);

      expect(short.status, 'a reason of 5 characters is refused').toBe(422);
      expect(open.data.masked).toBe(true);
      expect(`${mine?.customer.phone} ${mine?.lastMessagePreview} ${open.data.customer.phone} ${texts}`, 'the phone number is masked in the list and the thread').not.toContain(phone);
      if (patched?.ok) {
        expect(open.data.customer.name).not.toBe(fullName);
        expect(open.data.customer.phone ?? '', 'masked like « 05•• •• •• 67 »').toMatch(/^05•+ ?•+ ?•+ ?67$/);
      }
      expect(gate).toBe(true);
      expect(threadBefore).toBe(0);
      expect(thread).not.toContain(phone);
      expect(writing).toBe(0);
      expect(exporting).toBe(0);
      expect(whole).toContain('LECTURE SEULE · JOURNALISÉ');
      expect(clear).toContain(phone);
      expect([bySupport.status, codeOf(bySupport)]).toEqual([403, 'FORBIDDEN']);
      expect([byRead.status, codeOf(byRead)]).toEqual([403, 'FORBIDDEN']);
      expect(readOpen.ok).toBe(true);
      expect(supportButton).toBe(0);
      expect(unknown.status).toBe(404);
      expect(a1.map((r) => r.action)).toEqual(['viewer.open']);
      expect(a2.map((r) => r.action)).toEqual(['viewer.open']);
      expect(a3.map((r) => r.action)).toEqual(['viewer.unmask']);
    },
  );

  wfCase(
    {
      id: 'ADU-011', area: A, kind: 'workflow',
      title: 'Product viewer: the shop\'s catalogue with its validation and AI pills, read-only, each open audited',
      factors: { roles: 'super_admin, read', products: 'two products of one shop' },
      steps: ['The shop creates two products', 'Open /fr/admin/viewers/products without a workspace', 'Open it for the shop', 'Open a product with a reason', 'Open the second product in the same visit', 'As read (API)', 'Audit rows'],
      expected: 'Title « Visionneuses (lecture seule) » until a workspace is loaded; the list shows each product with a validation pill that is the merchant\'s own status and an IA pill that reads PROPOSÉ only when the product is validated; the reason is asked once per visit; no edit control; each product opened ⇒ audit viewer.open on the product with the reason; read may view.',
      spec: '12 §26 Viewers (ADMIN-10, ADMIN-17, J13r-8) · 04 §17 (UX-118)',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const s = await newShop(request, 'viewer-prod');
      const p1 = await createProduct(request, s.owner, { name: `Lampe ${uid()}` });
      const p2 = await createProduct(request, s.owner, { name: `Tapis ${uid()}` });
      const state = async (id: string) => (await must(asShop<{ moderation: { status: string } | null; aiState?: string }>(request, s.owner, 'GET', `/products/${id}`), 'product')).moderation?.status ?? 'not_required';
      const states = { [p1.name]: await state(p1.id), [p2.name]: await state(p2.id) };
      rec.seen(`merchant: ${Object.entries(states).map(([n, st]) => `${n} = ${st}`).join(', ')}`);

      const page = await adminPage(browser, sa, '/fr/admin/viewers/products');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
      const bare = line(await page.getByRole('heading', { level: 1 }).innerText());
      await page.goto(`/fr/admin/viewers/products?workspaceId=${s.id}`);
      await expect(page.getByTestId('viewer-products')).toBeVisible({ timeout: 30_000 });
      const title = await until(async () => line(await page.getByRole('heading', { level: 1 }).innerText()), (x) => x.includes(s.name), { timeoutMs: 15_000 });
      const lines = await page.locator('tr[data-product]').evaluateAll((els) => els.map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()));
      rec.seen(`title without a workspace: « ${bare} »; with the shop: « ${title} »`);
      rec.seen(`list: ${lines.join(' || ')}`);
      const reason = why('lecture produits');
      await page.locator(`tr[data-product="${p1.id}"]`).click();
      await expect(page.getByTestId('viewer-product-reason')).toBeVisible();
      await page.getByTestId('viewer-product-reason').locator('#f-reason').fill(reason);
      await page.getByTestId('viewer-product-open').click();
      await expect(page.getByTestId('viewer-product')).toBeVisible({ timeout: 20_000 });
      const first = await textOf(page, 'viewer-product', 400);
      await rec.shot(page, 'product');
      await page.keyboard.press('Escape');
      await page.locator(`tr[data-product="${p2.id}"]`).click();
      await expect(page.getByTestId('viewer-product')).toBeVisible({ timeout: 20_000 });
      const askedAgain = await page.getByTestId('viewer-product-reason').count();
      const second = await textOf(page, 'viewer-product', 400);
      const edit = await page.getByRole('button', { name: /^(Modifier|Enregistrer|Supprimer|Archiver)/ }).count();
      rec.seen(`first product: ${first}`);
      rec.seen(`second product in the same visit: reason asked again ${askedAgain ? 'YES' : 'no'}; ${second}; edit buttons ${edit}`);
      const audit = await auditBy(request, sa, reason, { min: 2 });
      rec.seen(`audit: ${auditLine(audit)}`);
      const readList = await asAdm(request, t.read, 'GET', `/admin/products?workspaceId=${s.id}`);
      const readOne = await asAdm(request, t.read, 'GET', `/admin/products/${p1.id}?reason=${encodeURIComponent(why('lecture rôle lecture'))}`);
      const noReason = await asAdm(request, sa, 'GET', `/admin/products/${p1.id}`);
      rec.seen(`as read: list ${said(readList)}, product ${said(readOne)}; API without reason (S11, recorded): ${said(noReason)}`);

      expect(bare).toBe('Visionneuses (lecture seule)');
      expect(title).toContain(s.name);
      expect(lines.length).toBe(2);
      for (const [name, st] of Object.entries(states)) {
        const l = lines.find((x) => x.includes(name)) ?? '';
        expect(l, `row of ${name}`).not.toBe('');
        if (st === 'pending') expect(l, `${name} awaits validation: not PROPOSÉ`).not.toMatch(/PROPOSÉ/);
        if (st === 'approved' || st === 'not_required') expect(l, `${name} is validated: PROPOSÉ`).toMatch(/PROPOSÉ/);
      }
      expect(askedAgain, 'the reason is asked once per visit').toBe(0);
      expect(edit).toBe(0);
      expect(audit.length).toBe(2);
      expect(audit.every((r) => r.action === 'viewer.open' && r.target?.entity === 'Product')).toBe(true);
      expect(readList.ok && readOne.ok).toBe(true);
    },
  );

  wfCase(
    {
      id: 'ADU-012', area: A, kind: 'workflow',
      title: 'Arabic pass: users list, user sheet, block dialog, viewers',
      factors: { language: 'ar', direction: 'RTL', role: 'super_admin' },
      steps: ['Open /ar/admin/users', 'Open the sheet of a user', 'Open the block dialog', 'Open the product viewer of the shop'],
      expected: 'dir=rtl on every screen, an Arabic title, no horizontal scroll, the dialog inside the window, no raw key, code or « undefined ».',
      spec: 'CLAUDE.md rule 7 (RTL-safe, every string an i18n key)',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const s = await newShop(request, 'arabe-u');
      await createProduct(request, s.owner, { name: `Lampe ${uid()}` });
      const u = await userOf(request, sa, s.owner.email);
      const page = await usersOf(browser, sa, s.owner.email, 'ar');
      const looks: Look[] = [['users', await rtlLook(page)]];
      await rec.shot(page, 'ar-users');
      await page.goto(`/ar/admin/users?q=${encodeURIComponent(s.owner.email)}&sheet=${u.id}`);
      await expect(page.getByTestId('user-sheet')).toBeVisible({ timeout: 30_000 });
      looks.push(['user sheet', await rtlLook(page)]);
      await page.goto(`/ar/admin/users?q=${encodeURIComponent(s.owner.email)}`);
      await rowOf(page, s.owner.email).getByRole('button').last().click();
      await page.getByRole('menuitem').first().waitFor({ timeout: 10_000 }).catch(() => undefined);
      const items = await page.getByRole('menuitem').count();
      rec.seen(`row menu in Arabic: ${items} item(s): ${(await page.getByRole('menuitem').allInnerTexts()).join(' | ')}`);
      looks.push(['row menu', await rtlLook(page)]);
      await rec.shot(page, 'ar-menu');
      await page.keyboard.press('Escape');
      await page.goto(`/ar/admin/viewers/products?workspaceId=${s.id}`);
      await expect(page.getByTestId('viewer-products')).toBeVisible({ timeout: 30_000 });
      looks.push(['product viewer', await rtlLook(page)]);
      await rec.shot(page, 'ar-viewer');
      for (const [where, r] of looks) rec.seen(rtlText(where, r));
      for (const [where, r] of looks) {
        expect(r.dir, `${where}: direction`).toBe('rtl');
        expect(r.overflow, `${where}: horizontal overflow`).toBeLessThanOrEqual(2);
        expect(r.arabicTitle, `${where}: Arabic title`).toBe(true);
        expect(r.odd, `${where}: odd texts`).toEqual([]);
      }
      expect(items).toBeGreaterThan(1);
    },
  );
});

/* ================================================================================================================== */
test.describe('PRL — platform team, roles and account deletion requests', () => {
  /** Whether the 2FA rule of platform roles is enforced for a member right now (dated pause / test exemption). */
  const twoFaRule = async (request: Parameters<typeof teamOf>[0], email: string) => {
    const m = (await teamOf(request, t.super_admin)).members.find((x) => x.email === email);
    return { member: m, enforced: !!m && !m.totpEnabled && m.accessBlocked, paused: !!m?.twoFaRequiredFrom };
  };
  const teamRow = (page: Page, email: string) => page.getByTestId('platform-members').locator('tr', { hasText: email }).first();
  const queueRow = (page: Page, email: string) => page.getByTestId('deletion-requests').locator('tr', { hasText: email }).first();

  wfCase(
    {
      id: 'PRL-001', area: A, kind: 'workflow',
      title: 'The role matrix on screen says what the API does',
      factors: { roles: '5 platform roles', capabilities: '12 rows of the matrix, 8 checked live' },
      steps: ['Read every cell of the matrix on /fr/admin/team', 'One live call per role for: view, impersonate, suspend, trust level, credits ≤ 1 000, credits > 1 000, audit log, manage roles'],
      expected: 'The matrix is the permission table: view and audit log = every role; impersonation = super admin + support; suspend = super admin; moderation = super admin + moderator; support tickets = super admin + support; billing = super admin + finance; credits ≤ 1 000 = super admin + support + finance; credits > 1 000 = super admin + finance; providers, CMS, roles = super admin. Each live answer is allowed or 403 exactly as its cell says.',
      spec: '03 §29 PRL-01 · 01-nest-module-map §3.2 · 13 AT-PRL-01',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const all = [...ROLES];
      const table: Record<string, string[]> = {
        view: all, impersonate: ['super_admin', 'support'], suspend: ['super_admin'], moderation: ['super_admin', 'moderator'], support: ['super_admin', 'support'], billing: ['super_admin', 'finance'],
        creditsSmall: ['super_admin', 'support', 'finance'], creditsLarge: ['super_admin', 'finance'], providers: ['super_admin'], cms: ['super_admin'], audit: all, roles: ['super_admin'],
      };
      const page = await adminPage(browser, sa, '/fr/admin/team');
      await expect(page.getByTestId('role-matrix')).toBeVisible({ timeout: 30_000 });
      const cells = await page.getByTestId('role-matrix').locator('[data-capability]').evaluateAll((rows) =>
        rows.map((r) => ({ key: r.getAttribute('data-capability') ?? '', label: (r.querySelector('th, td')?.textContent ?? '').trim(), allowed: [...r.querySelectorAll('[data-role]')].filter((c) => c.getAttribute('data-allowed') === 'true').map((c) => c.getAttribute('data-role') ?? '') })),
      );
      const wrongCells: string[] = [];
      for (const [key, roles] of Object.entries(table)) {
        const c = cells.find((x) => x.key === key);
        const shown = (c?.allowed ?? []).slice().sort().join(',');
        if (!c || shown !== roles.slice().sort().join(',')) wrongCells.push(`${key}: screen [${shown || 'row missing'}], table [${roles.slice().sort().join(',')}]`);
      }
      rec.seen(`matrix on screen: ${cells.map((c) => `${c.key} « ${c.label} » = ${c.allowed.join('/')}`).join(' ; ')}`);
      await rec.shot(page, 'matrix');

      const s = await newShop(request, 'matrix');
      const live: [string, (a: Adm) => Promise<Reply>][] = [
        ['view', (a) => asAdm(request, a, 'GET', '/admin/workspaces?pageSize=1')],
        ['audit', (a) => asAdm(request, a, 'GET', '/admin/audit-logs?pageSize=1')],
        ['impersonate', async (a) => {
          const r = await impersonate(request, a, s.id, why('matrice impersonation'));
          if (r.ok) await asAdm(request, a, 'DELETE', `/admin/impersonation/sessions/${r.data.sessionId}`);
          return r;
        }],
        ['moderation', (a) => asAdm(request, a, 'POST', `/admin/workspaces/${s.id}/trust-level`, { trustLevel: 'standard', reason: why('matrice confiance') })],
        ['creditsSmall', (a) => grant(request, a, s.id, 10, why('matrice dix crédits'))],
        ['creditsLarge', (a) => grant(request, a, s.id, 1001, why('matrice mille un'))],
        ['roles', (a) => asAdm(request, a, 'POST', '/admin/platform-members/invitations', { email: `qa.adm.${uid()}@gmail.com`, platformRole: 'read' }, idem())],
        ['suspend', async (a) => {
          const r = await suspend(request, a, s.id, why('matrice suspension'));
          if (r.ok) await reactivate(request, a, s.id, why('matrice retour'));
          return r;
        }],
      ];
      const wrongLive: string[] = [];
      for (const role of ROLES) {
        const out: string[] = [];
        for (const [key, call] of live) {
          const r = await call(t[role]);
          const allowed = r.status !== 403;
          out.push(`${key} ${r.ok ? r.status : `${r.status} ${codeOf(r)}`}`);
          if (allowed !== table[key]!.includes(role)) wrongLive.push(`${role} · ${key}: ${said(r)} (table: ${table[key]!.includes(role) ? 'allowed' : 'refused'})`);
        }
        rec.seen(`live as ${role}: ${out.join(' · ')}`);
      }
      expect(wrongCells, 'cells of the matrix that differ from the permission table').toEqual([]);
      expect(wrongLive, 'live answers that differ from the permission table').toEqual([]);
    },
  );

  wfCase(
    {
      id: 'PRL-002', area: A, kind: 'workflow',
      title: 'Inviting a platform member: @djaber.ai only, 2FA before anything, invitation revocable',
      factors: { role: 'super_admin', email: 'gmail / @djaber.ai', invitedRole: 'support', extra: 'duplicate, revoke' },
      steps: ['Dialog « Inviter » with a gmail address', 'Dialog with a @djaber.ai address', 'Invitations list and mailbox', 'The invitee chooses a password and calls the admin API', 'Members table', 'Invite the same address again', 'A second invitation revoked before use', 'Audit rows'],
      expected: 'gmail ⇒ « E-mail @djaber.ai requis. » under the field, dialog and content kept; valid ⇒ invitation listed with its role, e-mail with a link; the invitee without 2FA ⇒ every admin route 403 TWO_FA_REQUIRED_FOR_ROLE and the table says 2FA « NON ⚠ » (or the dated-pause / exemption wording when one applies: recorded, that part NOT TESTED); duplicate ⇒ refused under the e-mail; a revoked invitation disappears and its account has no platform role; audit rows.',
      spec: '03 §29 PRL-02 · 11 ADMIN_EMAIL_DOMAIN_INVALID, TWO_FA_REQUIRED_FOR_ROLE · 12 §26 Roles & deletion (ADMIN-12) · 13 AT-PRL-02, AT-DLG-74',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const page = await adminPage(browser, sa, '/fr/admin/team');
      await page.getByTestId('invite-member').click();
      const dlg = page.getByTestId('dlg-invite');
      const gmail = `qa.adm.${uid()}@gmail.com`;
      await dlg.locator('#f-inv-email').fill(gmail);
      await dlg.locator('#f-inv-role').selectOption('support');
      const clicked = await send(page, 'dlg-invite');
      const refused = await until(() => dlgText(page, 'dlg-invite'), (x) => /E-mail @djaber\.ai requis\./i.test(x), { timeoutMs: 12_000 });
      const kept = await dlg.locator('#f-inv-email').inputValue().catch(() => '(dialog closed)');
      const gmailApi = await asAdm(request, sa, 'POST', '/admin/platform-members/invitations', { email: gmail, platformRole: 'support' }, idem());
      rec.seen(`gmail: button ${clicked ? 'clicked' : 'greyed'}, field keeps « ${kept} », dialog: ${refused}; API ${said(gmailApi)}`);
      await rec.shot(page, 'invite-gmail');

      const email = `qa-adm-${uid()}@djaber.ai`;
      const since = Date.now();
      await dlg.locator('#f-inv-email').fill(email);
      await send(page, 'dlg-invite');
      await toast(page, `Invitation envoyée à ${email}.`);
      const listed = await textOf(page, 'invitations', 900);
      rec.seen(`invitations on screen: ${listed}`);
      const mail = await waitForMail(email, /.*/, { after: since, timeoutMs: 40_000 });
      rec.seen(`e-mail to the invitee: « ${mail.subject} » (${mail.template})`);
      const token = new URLSearchParams(mailLink(mail).split('?')[1]).get('token');
      const set = await anon<{ accessToken?: string }>(request, 'POST', '/auth/reset-password', { token, password: 'Invite-pass22' });
      const first = await anon(request, 'GET', '/admin/workspaces?pageSize=1', undefined, { Authorization: `Bearer ${set.data?.accessToken ?? ''}` });
      const rule = await twoFaRule(request, email);
      rec.seen(`the invitee chooses a password: ${said(set)}; first admin call without 2FA: ${said(first)}; member: role ${rule.member?.platformRole}, 2FA ${rule.member?.totpEnabled}, access blocked ${rule.member?.accessBlocked}, rule applies from ${rule.member?.twoFaRequiredFrom ?? 'now'}`);
      await page.reload();
      const tableRow = line(await teamRow(page, email).innerText({ timeout: 20_000 }).catch(() => ''));
      rec.seen(`members table: ${tableRow}`);
      await rec.shot(page, 'members');
      const dup = await asAdm(request, sa, 'POST', '/admin/platform-members/invitations', { email, platformRole: 'read' }, idem());
      rec.seen(`the same address invited again: ${said(dup)}`);

      const email2 = `qa-adm-${uid()}@djaber.ai`;
      const inv2 = await must(asAdm<{ id: string }>(request, sa, 'POST', '/admin/platform-members/invitations', { email: email2, platformRole: 'read' }, idem()), 'second invitation');
      await page.reload();
      await page.getByTestId('invitations').locator('li', { hasText: email2 }).getByRole('button', { name: 'Révoquer' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Révoquer' }).click();
      await toast(page, 'Invitation révoquée.');
      const team = await teamOf(request, sa);
      const ghost = await userOf(request, sa, email2).catch(() => null);
      const a1 = (await auditRows(request, sa, { q: inv2.id })).rows;
      rec.seen(`after the revoke: invitation ${team.invitations.some((i) => i.email === email2) ? 'STILL listed' : 'gone'}, member ${team.members.some((m) => m.email === email2) ? 'STILL a member' : 'not a member'}, account role ${ghost?.platformRole ?? 'no account'}; audit: ${auditLine(a1)}`);
      if (!rule.enforced) rec.note(`NOT TESTED — « invited member without 2FA ⇒ TWO_FA_REQUIRED_FOR_ROLE »: the rule is not enforced for this member in this environment (${rule.paused ? `dated pause, applies from ${rule.member?.twoFaRequiredFrom}` : 'test exemption or already enrolled'}).`);

      expect(gmailApi.error?.code).toBe('ADMIN_EMAIL_DOMAIN_INVALID');
      expect(refused).toContain('E-mail @djaber.ai requis.');
      expect(kept).toBe(gmail);
      expect(listed).toContain(email);
      expect(listed).toMatch(/SUPPORT/);
      expect(set.ok).toBe(true);
      if (rule.enforced) {
        expect([first.status, codeOf(first)]).toEqual([403, 'TWO_FA_REQUIRED_FOR_ROLE']);
        expect(tableRow).toMatch(/NON/);
      }
      expect(dup.ok).toBe(false);
      expect(dup.error?.fields?.email, 'the refusal is attached to the e-mail field').toBeTruthy();
      expect(team.invitations.some((i) => i.email === email2)).toBe(false);
      expect(team.members.some((m) => m.email === email2)).toBe(false);
      expect(ghost?.platformRole ?? 'none').toBe('none');
      expect(a1.length).toBeGreaterThanOrEqual(2);
    },
  );

  wfCase(
    {
      id: 'PRL-003', area: A, kind: 'workflow',
      title: 'A role change needs the actor\'s 2FA code and applies at once',
      factors: { role: 'super_admin', target: 'member read → support', code: 'none / wrong / right', other: 'account outside @djaber.ai' },
      steps: ['Members table › « Modifier le rôle » without code', 'A wrong code', 'The right code', 'The member\'s old session', 'The member signs in again: impersonate, suspend', 'Audit row', 'Give a role to an @example.com account'],
      expected: 'No code ⇒ 403 TWO_FA_CONFIRMATION_REQUIRED said inside the dialog, which stays open; wrong code ⇒ refused; right code ⇒ toast « Rôle plateforme modifié. » and the table shows SUPPORT; the member may then impersonate and still may not suspend; audit row with the before / after role; an account outside @djaber.ai cannot receive a role (ADMIN_EMAIL_DOMAIN_INVALID).',
      spec: '03 §29 PRL-02 · 11 TWO_FA_CONFIRMATION_REQUIRED · 13 AT-PRL-02, AT-DLG-74',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const m = await invitedMember(request, sa, 'read', { twoFa: true });
      const target = await userOf(request, sa, m.email);
      const s = await newShop(request, 'role-change');
      const noCode = await asAdm(request, sa, 'POST', `/admin/users/${target.id}/platform-role`, { platformRole: 'support' });
      const badCode = await asAdm(request, sa, 'POST', `/admin/users/${target.id}/platform-role`, { platformRole: 'support', totpCode: '000000' });
      rec.seen(`API without code: ${said(noCode)}; with « 000000 »: ${said(badCode)}`);

      const page = await adminPage(browser, sa, '/fr/admin/team');
      await expect(teamRow(page, m.email)).toBeVisible({ timeout: 30_000 });
      await pick(page, teamRow(page, m.email), 'Modifier le rôle');
      const dlg = page.getByTestId('dlg-role');
      await dlg.locator('label').filter({ hasText: /^\s*Support\s*$/ }).locator('input').check({ force: true });
      const clicked = await send(page, 'dlg-role');
      const shown = await dlgText(page, 'dlg-role');
      rec.seen(`dialog without code: button ${clicked ? 'clicked' : 'greyed'}, still open ${await dlg.isVisible()}; text: ${shown.slice(0, 500)}`);
      await rec.shot(page, 'dialog-no-code');
      await dlg.locator('#f-totp').fill(await nextCode(sa));
      await send(page, 'dlg-role');
      await toast(page, 'Rôle plateforme modifié.');
      const rowText = line(await teamRow(page, m.email).innerText());
      rec.seen(`members table: ${rowText}`);

      const stale = await anon(request, 'GET', '/admin/workspaces?pageSize=1', undefined, { Authorization: `Bearer ${m.accessToken}` });
      const imp = await impersonate(request, m, s.id, why('nouveau rôle support'));
      if (imp.ok) await asAdm(request, m, 'DELETE', `/admin/impersonation/sessions/${imp.data.sessionId}`);
      const susp = await suspend(request, m, s.id, why('nouveau rôle suspension'));
      rec.seen(`the member: token from before the change ${said(stale)}; after signing in again: impersonate ${said(imp)}, suspend ${said(susp)}`);
      const audit = (await auditRows(request, sa, { q: target.id })).rows.filter((r) => (r.after as { platformRole?: string } | null)?.platformRole === 'support');
      rec.seen(`audit: ${auditLine(audit)} · before ${JSON.stringify(audit[0]?.before)} · after ${JSON.stringify(audit[0]?.after)}`);
      const outsider = await userOf(request, sa, s.owner.email);
      const outside = await asAdm(request, sa, 'POST', `/admin/users/${outsider.id}/platform-role`, { platformRole: 'read', totpCode: await nextCode(sa) });
      rec.seen(`role given to ${s.owner.email}: ${said(outside)}`);

      expect([noCode.status, codeOf(noCode)]).toEqual([403, 'TWO_FA_CONFIRMATION_REQUIRED']);
      expect(badCode.ok).toBe(false);
      expect(await dlg.isVisible().catch(() => false), 'dialog closed only after the valid code').toBe(false);
      expect(rowText).toMatch(/SUPPORT/);
      expect(imp.ok, 'support may impersonate').toBe(true);
      expect([susp.status, codeOf(susp)]).toEqual([403, 'FORBIDDEN']);
      expect(audit.length).toBe(1);
      expect((audit[0]!.before as { platformRole?: string } | null)?.platformRole).toBe('read');
      expect(outside.error?.code).toBe('ADMIN_EMAIL_DOMAIN_INVALID');
      expect((await userOf(request, sa, s.owner.email)).platformRole).toBe('none');
    },
  );

  wfCase(
    {
      id: 'PRL-004', area: A, kind: 'workflow',
      title: 'An admin cannot remove their own rights',
      factors: { role: 'super_admin', target: 'their own account' },
      steps: ['Own row menu in the members table', 'API: own role → read (with a code)', 'API: block oneself', 'API: force own 2FA', 'API: schedule own deletion', 'The account afterwards'],
      expected: 'Each call ⇒ 422 ADMIN_CANNOT_DEMOTE_SELF « Vous ne pouvez pas retirer vos propres droits. »; « Modifier le rôle » is greyed on the own row; the role, the status and the 2FA of the account are unchanged.',
      spec: '03 §29 PRL-02 · 11 ADMIN_CANNOT_DEMOTE_SELF · 13 AT-PRL-02',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const me = await userOf(request, sa, sa.email);
      const page = await adminPage(browser, sa, '/fr/admin/team');
      await expect(teamRow(page, sa.email)).toBeVisible({ timeout: 30_000 });
      const menu = await menuOf(page, teamRow(page, sa.email));
      await rec.shot(page, 'own-menu');
      await page.keyboard.press('Escape');
      const calls: [string, Reply][] = [
        ['role → read', await asAdm(request, sa, 'POST', `/admin/users/${me.id}/platform-role`, { platformRole: 'read', totpCode: await nextCode(sa) })],
        ['block', await userAction(request, sa, me.id, 'block', why('auto blocage'))],
        ['force 2FA', await asAdm(request, sa, 'POST', `/admin/platform-members/${me.id}/force-2fa`, { reason: why('auto 2FA') })],
        ['schedule deletion', await asAdm(request, sa, 'DELETE', `/admin/users/${me.id}`, { reason: why('auto suppression') })],
      ];
      const after = await userOf(request, sa, sa.email);
      rec.seen(`own row menu: ${menu.join(' | ')}`);
      rec.seen(calls.map(([n, r]) => `${n}: ${said(r)}`).join(' · '));
      rec.seen(`the account afterwards: role ${after.platformRole}, status ${after.status}, 2FA ${after.totpEnabled}`);
      expect(menu.find((x) => /Modifier le rôle/.test(x)) ?? '', '« Modifier le rôle » greyed on the own row').toMatch(/\*$/);
      for (const [name, r] of calls) expect([r.status, codeOf(r)], name).toEqual([422, 'ADMIN_CANNOT_DEMOTE_SELF']);
      expect(calls[0]![1].error?.message).toBe('Vous ne pouvez pas retirer vos propres droits.');
      expect([after.platformRole, after.status, after.totpEnabled]).toEqual(['super_admin', 'active', true]);
    },
  );

  wfCase(
    {
      id: 'PRL-005', area: A, kind: 'workflow',
      title: 'Removing a platform member (role « Aucun »)',
      factors: { role: 'super_admin', target: 'member support → none' },
      steps: ['Members table › « Modifier le rôle » › « Aucun (retirer l\'accès) » + code', 'Members table', 'The ex-member signs in and calls the admin API', 'The account in the users list', 'Audit row'],
      expected: 'The member leaves the table; their admin calls ⇒ 403; one audit row with the before / after role. What becomes of the account itself (kept as an ordinary account) is recorded (spec silent S2).',
      spec: '03 §29 PRL-02 · 01-nest-module-map §3.2 admin.team.write',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const m = await invitedMember(request, sa, 'support', { twoFa: true });
      const target = await userOf(request, sa, m.email);
      const before = await asAdm(request, m, 'GET', '/admin/workspaces?pageSize=1');
      const page = await adminPage(browser, sa, '/fr/admin/team');
      await expect(teamRow(page, m.email)).toBeVisible({ timeout: 30_000 });
      await pick(page, teamRow(page, m.email), 'Modifier le rôle');
      const dlg = page.getByTestId('dlg-role');
      await dlg.locator('label').filter({ hasText: /Aucun/ }).locator('input').check({ force: true });
      await dlg.locator('#f-totp').fill(await nextCode(sa));
      await rec.shot(page, 'dialog');
      await send(page, 'dlg-role');
      await toast(page, 'Rôle plateforme modifié.');
      const team = await teamOf(request, sa);
      const after = await asAdm(request, m, 'GET', '/admin/workspaces?pageSize=1');
      const account = await userDetail(request, sa, target.id);
      rec.seen(`as a member before: ${said(before)}; after the removal (signed in again): ${said(after)}; in the table: ${team.members.some((x) => x.email === m.email) ? 'STILL listed' : 'gone'}`);
      rec.seen(`the account: ${userText(account)}`);
      rec.note(`Spec silent S2 — a removed platform member: the account stays (status ${account.status}, 2FA ${account.totpEnabled ? 'on' : 'off'}, platform role ${account.platformRole}); no reason was asked by the dialog.`);
      const audit = (await auditRows(request, sa, { q: target.id })).rows.filter((r) => (r.after as { platformRole?: string } | null)?.platformRole === 'none');
      rec.seen(`audit: ${auditLine(audit)} · before ${JSON.stringify(audit[0]?.before)}`);

      expect(before.ok).toBe(true);
      expect(team.members.some((x) => x.email === m.email)).toBe(false);
      expect(after.status).toBe(403);
      expect(account.platformRole).toBe('none');
      expect(audit.length).toBe(1);
      expect((audit[0]!.before as { platformRole?: string } | null)?.platformRole).toBe('support');
    },
  );

  wfCase(
    {
      id: 'PRL-006', area: A, kind: 'workflow',
      title: '« Forcer la 2FA » on a member',
      factors: { role: 'super_admin', target: 'member with 2FA', reason: 'none / valid' },
      steps: ['API without reason', 'Members table › « Forcer la 2FA » with a reason', 'Members table', 'The member\'s token and a new login', 'Audit row'],
      expected: 'The reason is required; afterwards the table shows the member with 2FA « NON ⚠ » and their admin calls are refused (TWO_FA_REQUIRED_FOR_ROLE) until they enrol again; one audit row with the reason. Sessions closed / secret reset are recorded (spec silent S3).',
      spec: '03 §29 PRL-02 · 12 §26 Roles & deletion',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const m = await invitedMember(request, sa, 'read', { twoFa: true });
      const target = await userOf(request, sa, m.email);
      const bare = await asAdm(request, sa, 'POST', `/admin/platform-members/${target.id}/force-2fa`, {});
      const stillOn = (await userOf(request, sa, m.email)).totpEnabled;
      rec.seen(`without reason: ${said(bare)} (2FA of the member still ${stillOn ? 'on' : 'OFF'})`);
      const reason = why('2FA forcée');
      const page = await adminPage(browser, sa, '/fr/admin/team');
      await expect(teamRow(page, m.email)).toBeVisible({ timeout: 30_000 });
      await pick(page, teamRow(page, m.email), 'Forcer la 2FA');
      const note = await dlgText(page, 'dlg-force-2fa');
      await page.getByTestId('dlg-force-2fa').locator('#f-reason').fill(reason);
      await rec.shot(page, 'dialog');
      await send(page, 'dlg-force-2fa');
      await toast(page, /2FA réinitialisée/);
      // the list is fetched again after the toast: the read waits for the new line (the verdict below still decides)
      await expect(teamRow(page, m.email)).toContainText(/NON/, { timeout: 15_000 }).catch(() => {});
      const rowText = line(await teamRow(page, m.email).innerText());
      const rule = await twoFaRule(request, m.email);
      const stale = await anon(request, 'GET', '/admin/workspaces?pageSize=1', undefined, { Authorization: `Bearer ${m.accessToken}` });
      const login = await tryLogin(request, m.email, m.password);
      const fresh = login.data?.accessToken ? await anon(request, 'GET', '/admin/workspaces?pageSize=1', undefined, { Authorization: `Bearer ${login.data.accessToken}` }) : null;
      rec.seen(`dialog: ${note.slice(0, 300)}`);
      rec.seen(`members table: ${rowText}`);
      rec.seen(`the member: old token ${said(stale)}; new login ${login.data?.accessToken ? 'password alone' : login.data?.mfaToken ? 'STILL asks the old code' : said(login)}; admin call with it ${fresh ? said(fresh) : '—'}`);
      rec.note(`Spec silent S3 — « Forcer la 2FA »: the old session ${stale.ok ? 'still works' : 'is closed'}; the 2FA of the member is ${rule.member?.totpEnabled ? 'still on' : 'reset'}.`);
      const audit = await auditBy(request, sa, reason);
      rec.seen(`audit: ${auditLine(audit)}`);
      if (!rule.enforced) rec.note('NOT TESTED — « access blocked until enrolled again »: the 2FA rule is not enforced for this member in this environment (dated pause or exemption).');

      expect(bare.status, 'a reason is required').toBe(422);
      expect(stillOn).toBe(true);
      expect(rule.member?.totpEnabled).toBe(false);
      expect(rowText).toMatch(/NON/);
      if (rule.enforced) expect(fresh ? [fresh.status, codeOf(fresh)] : null).toEqual([403, 'TWO_FA_REQUIRED_FOR_ROLE']);
      expect(audit.length).toBe(1);
    },
  );

  wfCase(
    {
      id: 'PRL-007', area: A, kind: 'workflow',
      title: 'A member\'s own deletion request in the queue, cancelled by the admin',
      factors: { role: 'super_admin', request: 'in-app, by an operator of a shop' },
      steps: ['The operator asks to delete their account (password)', 'Queue: the row', 'The shop\'s members and the mailbox', '« Annuler » without reason (API), then from the row menu with a reason', 'Queue, the user, the members', 'Audit row'],
      expected: 'The request shows the user, the due date J+30 and « EN GRÂCE · retirée des espaces »; the account is deactivated at once and removed from the shop, e-mail account.deletion_confirmed; « Annuler » needs a reason; after it the request is cancelled, the account active again and the membership NOT restored; one audit row.',
      spec: '03 §29 DEL-01, DEL-04 · 04 §16 · 13 AT-DEL-02',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const s = await newShop(request, 'del-queue');
      const op = await inviteMember(request, s.owner, 'operator');
      const since = Date.now();
      const asked = await asShop(request, op, 'POST', '/me/deletion-request', { password: op.password });
      const req = await deletionOf(request, sa, op.email);
      const u = await userOf(request, sa, op.email);
      const members = (await must(asShop<{ user: { email: string } }[]>(request, s.owner, 'GET', '/workspace/members'), 'members')).map((m) => ({ email: m.user.email }));
      const mail = await mailAbout(op.email, since, /suppression/i, 40_000);
      rec.seen(`request by the operator: ${said(asked)}; queue: ${delText(req)}; account status ${u.status}; members of the shop: ${members.map((m) => m.email).join(', ')}; ${mailLine(mail)}`);
      const page = await adminPage(browser, sa, '/fr/admin/team');
      await expect(queueRow(page, op.email)).toBeVisible({ timeout: 30_000 });
      const rowText = line(await queueRow(page, op.email).innerText());
      rec.seen(`queue on screen: ${rowText}`);
      await rec.shot(page, 'queue');
      const bare = await asAdm(request, sa, 'POST', `/admin/deletion-requests/${req!.id}/cancel`, {});
      const reason = why('annulation demande');
      await pick(page, queueRow(page, op.email), 'Annuler');
      await page.getByTestId('dlg-deletion-cancel').locator('#f-reason').fill(reason);
      await send(page, 'dlg-deletion-cancel');
      await toast(page, 'Demande annulée.');
      const after = await deletionOf(request, sa, op.email);
      const u2 = await userOf(request, sa, op.email);
      const login = await tryLogin(request, op.email, op.password);
      const members2 = (await must(asShop<{ user: { email: string } }[]>(request, s.owner, 'GET', '/workspace/members'), 'members')).map((m) => ({ email: m.user.email }));
      rec.seen(`cancel without reason: ${said(bare)}; after « Annuler »: ${delText(after)}; account ${u2.status}, shops [${u2.workspaces.map((w) => w.name).join(', ')}]; login ${said(login)}; members of the shop: ${members2.map((m) => m.email).join(', ')}`);
      const audit = await auditBy(request, sa, reason);
      rec.seen(`audit: ${auditLine(audit)}`);

      expect(asked.status).toBe(202);
      expect(req?.status).toBe('grace');
      expect(req?.source).toBe('app');
      expect(daysTo(req?.scheduledAt)).toBeGreaterThan(29.9);
      expect(daysTo(req?.scheduledAt)).toBeLessThan(30.1);
      expect(u.status).toBe('deletion_scheduled');
      expect(members.map((m) => m.email)).not.toContain(op.email);
      expect(mail, 'e-mail account.deletion_confirmed').not.toBeNull();
      expect(rowText).toMatch(/EN GRÂCE/);
      expect(rowText, 'one of the two grace states of DEL-04').toMatch(/EN GRÂCE · (export envoyé|retirée des espaces)/i);
      expect(bare.status, 'a reason is required').toBe(422);
      expect(after?.status).toBe('cancelled');
      expect(u2.status).toBe('active');
      expect(login.ok).toBe(true);
      expect(members2.map((m) => m.email), 'the membership is not restored').not.toContain(op.email);
      expect(audit.length).toBe(1);
    },
  );

  wfCase(
    {
      id: 'PRL-008', area: A, kind: 'workflow',
      title: 'An owner\'s deletion request is blocked while the shop is active; « Traiter maintenant » says why it cannot run yet',
      factors: { role: 'super_admin', request: 'by the owner of a shop', resolve: 'before / after the workspace deletion is scheduled', end: '« Traiter maintenant »' },
      steps: ['The owner asks to delete their account', 'Queue', '« Résoudre » while the shop is active', 'The admin schedules the deletion of the workspace', '« Résoudre »', '« Traiter maintenant » (API, then on screen)', 'Queue on screen', 'The owner signs in during the 30 days', 'Audit rows'],
      expected: 'The request is BLOQUÉE ACCOUNT_OWNS_WORKSPACE and the owner reads why; « Résoudre » while the workspace is active ⇒ stays BLOQUÉE; once the workspace is in its own deletion grace ⇒ « Résoudre » moves it to EN GRÂCE (account deactivated); « Traiter maintenant » while the account still owns its shop (the shop runs its own 30 days) ⇒ 422 ACCOUNT_OWNS_WORKSPACE, said in words inside the dialog, the request stays EN GRÂCE and nothing is written to the audit log (fix 22/12 — it answered 200 and the request silently went back to BLOQUÉE). During the 30 days the owner can still sign in (04 §16 « Grace & cancel »: to cancel or export); signing in alone cancels nothing.',
      spec: '03 §29 DEL-02, DEL-03, DEL-04 · 04 §16 · 13 AT-DEL-01, AT-DEL-03 · 01-nest-module-map §3.2 admin.deletion.write',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const s = await newShop(request, 'del-owner');
      const asked = await asShop(request, s.owner, 'POST', '/me/deletion-request', { password: s.owner.password });
      const req = await deletionOf(request, sa, s.owner.email);
      rec.seen(`request by the owner: ${said(asked)}; queue: ${delText(req)}`);
      const act = (kind: string, reason: string) => asAdm<{ status: string; blockedReason: string | null }>(request, sa, 'POST', `/admin/deletion-requests/${req!.id}/${kind}`, { reason });
      const r1 = why('résolution trop tôt');
      const early = await act('resolve', r1);
      rec.seen(`« Résoudre » while the shop is active: ${said(early)} → ${early.data?.status} ${early.data?.blockedReason ?? ''}`);
      await must(scheduleDeletion(request, sa, s, why('suppression de la boutique')), 'schedule the workspace deletion');
      const r2 = why('résolution cause levée');
      const late = await act('resolve', r2);
      const u = await userOf(request, sa, s.owner.email);
      rec.seen(`after the workspace deletion is scheduled, « Résoudre »: ${said(late)} → ${late.data?.status}; account ${u.status}`);
      const r3 = why('traitement immédiat');
      const done = await act('process-now', r3);
      const afterNow = await deletionOf(request, sa, s.owner.email);
      rec.seen(`« Traiter maintenant » (API): ${said(done)}; the request afterwards: ${delText(afterNow)}`);
      const page = await adminPage(browser, sa, '/fr/admin/team?status=grace');
      await expect(page.getByTestId('deletion-requests')).toBeVisible({ timeout: 30_000 });
      const row = page.getByTestId('deletion-requests').locator('tr', { hasText: s.owner.email }).first();
      await expect(row).toBeVisible({ timeout: 20_000 });
      await pick(page, row, /Traiter maintenant/);
      const dlg = page.getByTestId('dlg-deletion-process_now');
      await expect(dlg).toBeVisible();
      const r4 = why('traitement immédiat écran');
      await dlg.locator('#f-reason').fill(r4);
      await send(page, 'dlg-deletion-process_now');
      const said4 = await until(() => dlgText(page, 'dlg-deletion-process_now'), (x) => /possède encore/i.test(x), { timeoutMs: 15_000 });
      const kept = await dlg.locator('#f-reason').inputValue().catch(() => '');
      const odd = await oddTexts(page, '[data-testid="dlg-deletion-process_now"]');
      rec.seen(`« Traiter maintenant » (screen): dialog still open ${await dlg.isVisible()}; it reads: ${said4.slice(0, 420)}; reason kept « ${kept} »`);
      await rec.shot(page, 'process-now-refused');
      await page.keyboard.press('Escape');
      const panel = await textOf(page, 'deletion-requests', 1500);
      const login = await tryLogin(request, s.owner.email, s.owner.password);
      const end = await deletionOf(request, sa, s.owner.email);
      const uEnd = await userOf(request, sa, s.owner.email);
      rec.seen(`queue on screen (filter grace): ${panel.slice(0, 400)}; request at the end: ${delText(end)}; login of the user: ${said(login)}; account then ${uEnd.status}`);
      const audits = [await auditBy(request, sa, r1), await auditBy(request, sa, r2)];
      const refusedAudit = (await auditRows(request, sa, { q: r3 })).rows.length + (await auditRows(request, sa, { q: r4 })).rows.length;
      rec.seen(`audit: ${audits.map(auditLine).join(' || ')}; rows written for the two refused « Traiter maintenant »: ${refusedAudit}`);

      expect([asked.status, asked.error?.code]).toEqual([422, 'ACCOUNT_OWNS_WORKSPACE']);
      expect(asked.error?.message ?? '', 'the owner reads why').toMatch(/espace/i);
      expect(req?.status).toBe('blocked');
      expect(req?.blockedReasons).toContain('ACCOUNT_OWNS_WORKSPACE');
      expect(early.data?.status, 'stays blocked while the cause remains').toBe('blocked');
      expect(late.data?.status).toBe('grace');
      expect(u.status).toBe('deletion_scheduled');
      // fix 22/12 (03 DEL-04): the account still owns its shop (the shop runs its own 30 days) — refused with the reason,
      // nothing changed; it answered 200 and the request went back to BLOQUÉE without a word
      expect([done.status, codeOf(done as Reply)], '« Traiter maintenant » is refused with its reason').toEqual([422, 'ACCOUNT_OWNS_WORKSPACE']);
      expect(afterNow?.status, 'the request keeps its state').toBe('grace');
      expect(said4, 'the dialog says why in words').toMatch(/possède encore un espace/i);
      expect(kept, 'the dialog keeps what was typed').toBe(r4);
      expect(odd, 'no code in the dialog text').toEqual([]);
      expect(end?.status, 'still in grace after the refused attempt on screen and after the owner signed in').toBe('grace');
      expect(panel, 'no raw reason code in the queue').not.toMatch(/ACCOUNT_OWNS_WORKSPACE|WORKSPACE_HAS_DEBT/);
      // 04 §16 « Grace & cancel », 03 DEL-01, 13 AT-DEL-02: during the 30 days the owner signs in with the password and is offered
      // « Annuler la suppression » / « Exporter mes données »; signing in alone cancels nothing
      expect(login.ok, 'the owner can sign in during the 30 days (to cancel or export)').toBe(true);
      expect(uEnd.status, 'signing in alone does not lift the deletion').toBe('deletion_scheduled');
      for (const a of audits) expect(a.length).toBe(1);
      expect(refusedAudit, 'a refused action writes no audit row').toBe(0);
    },
  );

  wfCase(
    {
      id: 'PRL-009', area: A, kind: 'workflow',
      title: 'Team and deletion queue per platform role',
      factors: { roles: 'support, moderator, finance, read', actions: 'invite, role change, force 2FA, revoke an invitation, cancel a deletion request' },
      steps: ['Each role calls each team action', 'Each role reads the members and the queue', 'An operator asks to delete their account', 'moderator, finance and read try to cancel it', 'support cancels it', 'The team screen as support'],
      expected: 'Team writes = super admin only (403 FORBIDDEN for the four others, no « Inviter » button, member actions not offered); every role reads the members and the queue; a deletion request is processed by super admin and support only, the others ⇒ 403 and the request is unchanged.',
      spec: '01-nest-module-map §3.2 admin.team.write, admin.deletion.write · 03 §29 DEL-04 · 13 AT-PRL-01',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const none = '00000000-0000-4000-8000-000000000000';
      const victim = await userOf(request, sa, t.read.email);
      const teamCalls: [string, (a: Adm) => Promise<Reply>][] = [
        ['invite', (a) => asAdm(request, a, 'POST', '/admin/platform-members/invitations', { email: `qa.adm.${uid()}@gmail.com`, platformRole: 'read' }, idem())],
        ['role change', (a) => asAdm(request, a, 'POST', `/admin/users/${victim.id}/platform-role`, { platformRole: 'support' })],
        ['force 2FA', (a) => asAdm(request, a, 'POST', `/admin/platform-members/${none}/force-2fa`, { reason: why('rôle 2FA forcée') })],
        ['revoke invitation', (a) => asAdm(request, a, 'DELETE', `/admin/platform-members/invitations/${none}`)],
      ];
      const wrong: string[] = [];
      for (const role of OTHERS) {
        const out: string[] = [];
        for (const [name, call] of teamCalls) {
          const r = await call(t[role]);
          out.push(`${name} ${r.status} ${codeOf(r) ?? ''}`);
          if (!(r.status === 403 && codeOf(r) === 'FORBIDDEN')) wrong.push(`${role} · ${name}: ${said(r)}`);
        }
        const members = await asAdm(request, t[role], 'GET', '/admin/platform-members');
        const queue = await asAdm(request, t[role], 'GET', '/admin/deletion-requests?pageSize=5');
        if (!members.ok || !queue.ok) wrong.push(`${role} · read: members ${said(members)}, queue ${said(queue)}`);
        rec.seen(`${role}: ${out.join(' · ')} · members ${members.status} · queue ${queue.status}`);
      }
      const s = await newShop(request, 'del-roles');
      const op = await inviteMember(request, s.owner, 'operator');
      await must(asShop(request, op, 'POST', '/me/deletion-request', { password: op.password }), 'deletion request of the operator');
      const req = (await deletionOf(request, sa, op.email))!;
      for (const role of ['moderator', 'finance', 'read'] as const) {
        const r = await asAdm(request, t[role], 'POST', `/admin/deletion-requests/${req.id}/cancel`, { reason: why('annulation sans droit') });
        rec.seen(`${role} cancels the request: ${said(r)}`);
        if (!(r.status === 403 && codeOf(r) === 'FORBIDDEN')) wrong.push(`${role} · cancel a deletion request: ${said(r)}`);
      }
      const untouched = (await deletionOf(request, sa, op.email))?.status;
      const bySupport = await asAdm<{ status: string }>(request, t.support, 'POST', `/admin/deletion-requests/${req.id}/cancel`, { reason: why('annulation par le support') });
      rec.seen(`the request after the three refusals: ${untouched}; support cancels it: ${said(bySupport)} → ${bySupport.data?.status}`);
      const still = await userOf(request, sa, t.read.email);

      const sp = await adminPage(browser, t.support, '/fr/admin/team');
      await expect(sp.getByTestId('platform-members')).toBeVisible({ timeout: 30_000 });
      const inviteBtn = await sp.getByTestId('invite-member').count();
      const menu = await menuOf(sp, teamRow(sp, t.read.email)).catch(() => [] as string[]);
      await sp.keyboard.press('Escape');
      rec.seen(`team screen as support: « Inviter » ${inviteBtn ? 'PRESENT' : 'absent'}; menu of a member: ${menu.join(' | ') || 'no menu'}`);
      await rec.shot(sp, 'support-team');

      expect(wrong, 'answers that do not fit the permission table').toEqual([]);
      expect(still.platformRole, 'the member targeted by the refused role changes keeps the role').toBe('read');
      expect(untouched).toBe('grace');
      expect(bySupport.data?.status).toBe('cancelled');
      expect(inviteBtn).toBe(0);
      expect(menu.filter((x) => !x.endsWith(' *')), 'no team action offered to support').toEqual([]);
    },
  );

  wfCase(
    {
      id: 'PRL-010', area: A, kind: 'workflow',
      title: 'Arabic pass: role matrix, members, invitations, deletion requests, invite dialog',
      factors: { language: 'ar', direction: 'RTL', role: 'super_admin' },
      steps: ['Open /ar/admin/team', 'Open the invite dialog'],
      expected: 'dir=rtl, an Arabic title, no horizontal scroll, the dialog inside the window, no raw key, code or « undefined ».',
      spec: 'CLAUDE.md rule 7 (RTL-safe, every string an i18n key)',
    },
    async ({ browser, rec }) => {
      const page = await adminPage(browser, t.super_admin, '/ar/admin/team');
      await expect(page.getByTestId('role-matrix')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('platform-members')).toBeVisible();
      const looks: Look[] = [['team', await rtlLook(page)]];
      await rec.shot(page, 'ar-team', { fullPage: true });
      await page.getByTestId('invite-member').click();
      await expect(page.getByTestId('dlg-invite')).toBeVisible();
      looks.push(['invite dialog', await rtlLook(page)]);
      await rec.shot(page, 'ar-invite');
      for (const [where, r] of looks) rec.seen(rtlText(where, r));
      for (const [where, r] of looks) {
        expect(r.dir, `${where}: direction`).toBe('rtl');
        expect(r.overflow, `${where}: horizontal overflow`).toBeLessThanOrEqual(2);
        expect(r.dialogOut, `${where}: dialog inside the window`).toBe(false);
        expect(r.arabicTitle, `${where}: Arabic title`).toBe(true);
        expect(r.odd, `${where}: odd texts`).toEqual([]);
      }
    },
  );
});

/* ================================================================================================================== */
test.describe('AUD — audit log', () => {
  /** Five sensitive actions of the super admin on one shop, each with its own reason. */
  async function fiveActions(request: Parameters<typeof newShop>[0], s: QaShop) {
    const sa = t.super_admin;
    const owner = await userOf(request, sa, s.owner.email);
    const r = { suspend: why('audit suspension'), reactivate: why('audit réactivation'), credits: why('audit crédits'), block: why('audit blocage'), unblock: why('audit déblocage') };
    await must(suspend(request, sa, s.id, r.suspend, 'other', false), 'suspend');
    await must(reactivate(request, sa, s.id, r.reactivate), 'reactivate');
    await must(grant(request, sa, s.id, 25, r.credits), 'credits');
    await must(userAction(request, sa, owner.id, 'block', r.block), 'block');
    await must(userAction(request, sa, owner.id, 'unblock', r.unblock), 'unblock');
    return r;
  }

  wfCase(
    {
      id: 'AUD-001', area: A, kind: 'workflow',
      title: 'One readable row per sensitive action, and filters that live in the URL',
      factors: { role: 'super_admin', actions: 'suspend, reactivate, add credits, block the owner, unblock', filters: 'workspace, action, search, none matching' },
      steps: ['Do the five actions with five reasons', 'Read each row by its reason', 'The list filtered on the shop', 'Filter by the action workspace.suspend', 'Search by a reason, reload', 'A search with no match'],
      expected: 'Exactly one row per action; each shows the actor with the role SUPER ADMIN, the action, a readable target (the shop by its name, never a bare id), the reason as typed and the context (IP not in full, device); « Action » lists the slugs present in the log; filters and search are in the URL and survive a reload; the workspace chip shows the shop name; filtered-empty state with « Effacer les filtres ».',
      spec: '03 §19 ADM-07 · 04 §17 · 12 §26 Audit log (ADMIN-14, J13-2, J13-6, J13-9)',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const s = await newShop(request, 'audit');
      const r = await fiveActions(request, s);
      const found: Record<string, Awaited<ReturnType<typeof auditBy>>> = {};
      for (const [k, reason] of Object.entries(r)) found[k] = await auditBy(request, sa, reason);
      for (const [k, rows] of Object.entries(found)) rec.seen(`${k}: ${auditLine(rows)} · device ${line(rows[0]?.context?.userAgent, 40) || '—'}`);
      const slugs = (await must(asAdm<string[]>(request, sa, 'GET', '/admin/audit-logs/actions'), 'action slugs')) ?? [];
      const seenSlugs = Object.values(found).flatMap((rows) => rows.map((x) => x.action));
      rec.seen(`« Action » offers ${slugs.length} slugs; those of the five actions: ${seenSlugs.join(', ')}`);

      const page = await adminPage(browser, sa, `/fr/admin/audit?workspaceId=${s.id}`);
      await expect(page.getByTestId('audit-list')).toBeVisible({ timeout: 30_000 });
      const listText = await until(() => textOf(page, 'audit-list', 4000), (x) => x.includes(r.credits), { timeoutMs: 20_000 });
      const chips = await mainText(page, 500);
      rec.seen(`list filtered on the shop: ${listText.slice(0, 700)}`);
      rec.seen(`top of the page (chips): ${chips}`);
      await rec.shot(page, 'list-workspace');
      await page.goto(`/fr/admin/audit?workspaceId=${s.id}&action=workspace.suspend`);
      const one = await until(() => textOf(page, 'audit-list', 2000), (x) => x.includes(r.suspend), { timeoutMs: 20_000 });
      await page.goto(`/fr/admin/audit?q=${encodeURIComponent(r.block)}`);
      const searched = await until(() => textOf(page, 'audit-list', 2000), (x) => x.includes(r.block), { timeoutMs: 20_000 });
      await page.reload();
      const reloaded = await until(() => textOf(page, 'audit-list', 2000), (x) => x.includes(r.block), { timeoutMs: 20_000 });
      rec.seen(`filter action=workspace.suspend: ${one.slice(0, 300)}`);
      rec.seen(`search by the block reason (${page.url().split('?')[1]}): ${searched.slice(0, 300)}`);
      await page.goto(`/fr/admin/audit?q=${encodeURIComponent(`aucune-ligne-${uid()}`)}`);
      const empty = await until(() => mainText(page, 600), (x) => /Aucun/.test(x), { timeoutMs: 20_000 });
      const clear = await page.getByRole('button', { name: 'Effacer les filtres' }).count();
      rec.seen(`no match: ${empty.slice(-250)}; « Effacer les filtres » ${clear ? 'offered' : 'ABSENT'}`);
      await rec.shot(page, 'filtered-empty');

      for (const [k, rows] of Object.entries(found)) {
        expect(rows.length, `one row for ${k}`).toBe(1);
        const row = rows[0]!;
        expect(row.actor?.role, `${k}: actor role`).toBe('super_admin');
        expect(row.actor?.name ?? '', `${k}: actor name`).not.toBe('');
        expect(row.target?.label ?? '', `${k}: readable target`).not.toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){0,3}/i);
        expect(row.context?.ip ?? '', `${k}: the IP is not written in full`).not.toMatch(/^\d+\.\d+\.\d+\.\d+$/);
      }
      for (const k of ['suspend', 'reactivate', 'credits']) expect(found[k]![0]!.target?.label ?? '', `${k}: the target names the shop`).toContain(s.name);
      expect(found.suspend![0]!.action).toBe('workspace.suspend');
      for (const slug of seenSlugs) expect(slugs, `« Action » lists ${slug}`).toContain(slug);
      for (const reason of [r.suspend, r.reactivate, r.credits]) expect(listText).toContain(reason);
      expect(listText, 'the actor is shown with the role').toMatch(/super admin/i);
      expect(chips, 'the workspace chip shows the shop name').toContain(s.name);
      expect(one).not.toContain(r.reactivate);
      expect(searched).toContain(r.block);
      expect(reloaded).toContain(r.block);
      expect(clear).toBeGreaterThan(0);
    },
  );

  wfCase(
    {
      id: 'AUD-002', area: A, kind: 'workflow',
      title: 'The detail of an audit row shows the reason and the before / after',
      factors: { role: 'super_admin', rows: 'a suspension (before + after), a product opened in the viewer (after only)' },
      steps: ['Suspend a shop with a reason', 'Open the row of the suspension', 'Read the reason and the diff', 'Open the row of a viewer.open'],
      expected: 'The detail shows the reason typed and a before / after diff (status active → suspended); a row that has no « before » does not invent one; no token, password or secret in a detail.',
      spec: '12 §26 Audit log · 04 §17 · 13 AT-AUD-02',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const s = await newShop(request, 'audit-diff');
      const reason = why('audit détail');
      await must(suspend(request, sa, s.id, reason, 'fraud', false), 'suspend');
      const row = (await auditBy(request, sa, reason))[0]!;
      const prod = await createProduct(request, s.owner, { name: `Lampe ${uid()}` }).catch(() => null);
      await must(reactivate(request, sa, s.id, why('audit détail retour')), 'reactivate');
      const p = prod ?? (await createProduct(request, s.owner, { name: `Lampe ${uid()}` }));
      const peek = why('audit ouverture produit');
      await must(asAdm(request, sa, 'GET', `/admin/products/${p.id}?reason=${encodeURIComponent(peek)}`), 'open the product in the viewer');
      const open = (await auditBy(request, sa, peek))[0]!;
      rec.seen(`suspension row: before ${JSON.stringify(row.before)} · after ${JSON.stringify(row.after)}; viewer row: before ${JSON.stringify(open.before)} · after ${JSON.stringify(open.after)}`);

      const page = await adminPage(browser, sa, `/fr/admin/audit?q=${encodeURIComponent(reason)}&sheet=${row.id}`);
      await expect(page.getByTestId('audit-detail')).toBeVisible({ timeout: 30_000 });
      const detail = await textOf(page, 'audit-detail', 2500);
      const shownReason = await textOf(page, 'audit-detail-reason');
      const diff = await page.getByTestId('code-diff').count();
      rec.seen(`detail of the suspension: reason « ${shownReason} »; diff blocks ${diff}; ${detail.slice(0, 700)}`);
      await rec.shot(page, 'detail-diff');
      await page.goto(`/fr/admin/audit?q=${encodeURIComponent(peek)}&sheet=${open.id}`);
      await expect(page.getByTestId('audit-detail')).toBeVisible({ timeout: 30_000 });
      const detail2 = await textOf(page, 'audit-detail', 1500);
      rec.seen(`detail of the viewer.open: ${detail2.slice(0, 500)}`);
      await rec.shot(page, 'detail-no-before');

      expect(shownReason).toContain(reason);
      expect(diff).toBeGreaterThan(0);
      expect(detail).toMatch(/active/);
      expect(detail).toMatch(/suspended/);
      expect(open.before, 'a viewer.open has no « before »').toBeNull();
      expect(`${detail} ${detail2}`).not.toMatch(/accessToken|refreshToken|passwordHash|eyJ[A-Za-z0-9_-]{20,}/);
      expect(`${JSON.stringify(row)} ${JSON.stringify(open)}`).not.toMatch(/passwordHash|eyJ[A-Za-z0-9_-]{20,}/);
    },
  );

  wfCase(
    {
      id: 'AUD-003', area: A, kind: 'workflow',
      title: 'Impersonation entries can be isolated and followed by session',
      factors: { role: 'super_admin', session: 'start, three reads, stop', filters: 'impersonation only / exclude / session' },
      steps: ['Run an impersonation session with three GET', 'List of the shop with « Uniquement les sessions d\'impersonation »', 'The same with « Exclure l\'impersonation »', 'List filtered on the session', 'Open a row and follow the session link'],
      expected: '« only » lists the session\'s rows (start, one row per request, stop), « exclude » hides them; the list filtered on the session shows exactly its five entries; the number of impersonation.action rows equals actionsCount; the detail links to the session.',
      spec: '03 §19 ADM-09 · 12 §26 Audit log (linked impersonation entries) · 13 AT-AUD-02, AT-IMP-01',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const s = await newShop(request, 'audit-imp');
      await must(grant(request, sa, s.id, 5, why('audit hors impersonation')), 'a row outside any session');
      const imp = await must(impersonate(request, sa, s.id, why('audit impersonation')), 'start');
      for (const path of ['/workspace', '/products?pageSize=5', '/orders?pageSize=5']) await asImp(request, imp, s.id, 'GET', path);
      const sessions = await must(asAdm<{ id: string; actionsCount: number }[]>(request, sa, 'GET', '/admin/impersonation/sessions'), 'sessions');
      const count = sessions.find((x) => x.id === imp.sessionId)?.actionsCount;
      await must(asAdm(request, sa, 'DELETE', `/admin/impersonation/sessions/${imp.sessionId}`), 'stop');
      const only = (await auditRows(request, sa, { workspaceId: s.id, impersonation: 'only' })).rows;
      const without = (await auditRows(request, sa, { workspaceId: s.id, impersonation: 'exclude' })).rows;
      const ofSession = (await auditRows(request, sa, { impersonationSessionId: imp.sessionId })).rows;
      rec.seen(`only: ${only.map((r) => r.action).join(', ')} · exclude: ${without.map((r) => r.action).join(', ')} · of the session: ${ofSession.map((r) => r.action).join(', ')} · actionsCount ${count}`);

      const page = await adminPage(browser, sa, `/fr/admin/audit?workspaceId=${s.id}&impersonation=only`);
      await expect(page.getByTestId('audit-list')).toBeVisible({ timeout: 30_000 });
      const listText = await until(() => textOf(page, 'audit-list', 3000), (x) => /impersonation\.start/i.test(x), { timeoutMs: 20_000 });
      rec.seen(`screen « only »: ${listText.slice(0, 500)}`);
      const start = ofSession.find((r) => r.action === 'impersonation.action') ?? ofSession[0]!;
      await page.goto(`/fr/admin/audit?workspaceId=${s.id}&impersonation=only&sheet=${start.id}`);
      await expect(page.getByTestId('audit-detail')).toBeVisible({ timeout: 30_000 });
      // the link is drawn once the detail has loaded
      const link = await until(() => page.getByTestId('audit-session-link').count(), (n) => n > 0, { timeoutMs: 15_000 });
      await rec.shot(page, 'detail-session-link', { fullPage: true });
      if (link) await page.getByTestId('audit-session-link').click();
      await page.waitForURL(/impersonationSessionId=/, { timeout: 15_000 }).catch(() => undefined);
      rec.seen(`session link in the detail: ${link ? 'present' : 'ABSENT'} → ${page.url().split('?')[1]}`);

      expect(only.every((r) => r.context?.impersonationSessionId), 'every row of « only » belongs to a session').toBe(true);
      expect(without.some((r) => r.context?.impersonationSessionId), 'no session row under « exclude »').toBe(false);
      expect(without.length).toBeGreaterThan(0);
      expect(ofSession.map((r) => r.action).sort()).toEqual(['impersonation.action', 'impersonation.action', 'impersonation.action', 'impersonation.start', 'impersonation.stop']);
      expect(count).toBe(3);
      expect(listText).toMatch(/impersonation\.start/i);
      expect(link).toBe(1);
      expect(page.url()).toContain(`impersonationSessionId=${imp.sessionId}`);
    },
  );

  wfCase(
    {
      id: 'AUD-004', area: A, kind: 'workflow',
      title: 'The signed export holds exactly the list\'s filters and is itself logged',
      factors: { role: 'super_admin', formats: 'CSV signed, JSON', filter: 'one workspace, today' },
      steps: ['Five actions on a shop', 'Filter the list on the shop', '« Exporter » from the screen (CSV signed)', 'The same export through the API: wait for the job, download', 'Check the first line against the content', 'Compare the rows with the list', 'JSON format', 'Audit row of the export'],
      expected: 'The dialog offers « CSV signé (SHA-256 dans l\'en-tête) » and JSON; the job ends with a link; the first line of the CSV is « # sha256=<hex> » and equals the SHA-256 of the rest; the file holds the rows of the filtered list and no row of another workspace; the JSON carries its hash and its count; the export is logged audit.export.',
      spec: '03 §19 ADM-07 · 04 §17 · 12 §26 Audit log (J13-1) · 13 AT-AUD-01, AT-DLG-74',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const s = await newShop(request, 'audit-export');
      await fiveActions(request, s);
      const day = today();
      const list = await auditRows(request, sa, { period: undefined, workspaceId: s.id, from: day, to: day });
      rec.seen(`list of the shop today: ${list.total} row(s): ${list.rows.map((r) => r.action).join(', ')}`);

      const page = await adminPage(browser, sa, `/fr/admin/audit?workspaceId=${s.id}`);
      await expect(page.getByTestId('audit-list')).toBeVisible({ timeout: 30_000 });
      await page.getByTestId('audit-export').click();
      const dlg = await dlgText(page, 'dlg-audit-export');
      rec.seen(`export dialog: ${dlg}`);
      await rec.shot(page, 'export-dialog');
      await page.getByTestId('dlg-audit-export').getByRole('radio', { name: 'CSV signé (SHA-256 dans l\'en-tête)' }).check();
      await send(page, 'dlg-audit-export');
      await toast(page, /Export du journal en cours|Export signé prêt/);
      await toast(page, 'Export signé prêt.');

      const ask = (format: string) => asAdm<{ jobId: string }>(request, sa, 'POST', '/admin/audit-logs/export', { format, from: day, to: day, workspaceId: s.id }, idem());
      const csvJob = await must(ask('csv_signed'), 'export CSV');
      const job = await waitJob(request, sa, csvJob.jobId);
      rec.seen(`CSV job: ${job.status}, result ${JSON.stringify(job.result)}, link ${job.resultUrl ? 'present' : 'ABSENT'}`);
      const file = job.resultUrl ? await exportedFile(request, sa, job.resultUrl) : { status: 0, text: '' };
      const sig = csvSignature(file.text);
      const dataLines = sig.body.split('\n').filter((l) => /^[0-9a-f]{8}-/.test(l));
      const fileIds = dataLines.map((l) => l.split(',')[0]!);
      // an export may log itself on the shop: the list is read again after it, and the file must sit between the two
      const listAfter = await auditRows(request, sa, { period: undefined, workspaceId: s.id, from: day, to: day });
      rec.seen(`file: HTTP ${file.status}, first line « ${sig.first} », SHA-256 of the rest ${sig.actual.slice(0, 16)}…, header « ${sig.header.slice(0, 120)} », ${dataLines.length} data row(s); the list of the shop after the export: ${listAfter.total} row(s)`);
      const jsonJob = await waitJob(request, sa, (await must(ask('json'), 'export JSON')).jobId);
      const jsonFile = jsonJob.resultUrl ? await exportedFile(request, sa, jsonJob.resultUrl) : { status: 0, text: '{}' };
      const json = JSON.parse(jsonFile.text || '{}') as { sha256?: string; count?: number; entries?: { target?: { workspace?: { id: string } } }[] };
      rec.seen(`JSON: job ${jsonJob.status}, sha256 ${json.sha256 ? 'present' : 'ABSENT'}, count ${json.count}, entries ${json.entries?.length}`);
      const logged = (await auditRows(request, sa, { q: csvJob.jobId })).rows;
      rec.seen(`audit of the export: ${auditLine(logged)}`);

      expect(dlg).toContain('CSV signé (SHA-256 dans l\'en-tête)');
      expect(dlg).toContain('JSON');
      expect(job.status).toBe('done');
      expect(file.status).toBe(200);
      expect(sig.claimed, 'first line « # sha256=<hex> »').not.toBeNull();
      expect(sig.claimed).toBe(sig.actual);
      expect(job.result?.sha256).toBe(sig.claimed);
      expect(list.rows.map((r) => r.id).filter((id) => !fileIds.includes(id)), 'rows of the filtered list missing from the file').toEqual([]);
      expect(fileIds.filter((id) => !listAfter.rows.some((r) => r.id === id)), 'rows of the file that the filtered list does not show').toEqual([]);
      expect(dataLines.every((l) => l.includes(s.id)), 'no row of another workspace').toBe(true);
      expect(json.sha256).toBeTruthy();
      expect(json.count, 'the count written in the JSON is the number of its entries').toBe(json.entries?.length);
      expect(json.count ?? 0).toBeGreaterThanOrEqual(list.total);
      expect((json.entries ?? []).every((e) => e.target?.workspace?.id === s.id)).toBe(true);
      expect(logged.some((r) => r.action === 'audit.export')).toBe(true);
    },
  );

  wfCase(
    {
      id: 'AUD-005', area: A, kind: 'workflow',
      title: 'Who reads and who exports the audit log; nobody rewrites it',
      factors: { roles: 'support, moderator, finance, read', actions: 'read, export, change a row' },
      steps: ['Each role reads the list', 'Each role asks an export', 'The screen as support and as finance', 'PATCH and DELETE on a row as super admin'],
      expected: 'Every role reads the log; export = super admin + finance, the others ⇒ 403 FORBIDDEN and no « Exporter » button; no route changes or deletes an audit row (404 or 405) and the row is unchanged.',
      spec: '01-nest-module-map §3.2 admin.audit.export · 03 §19 ADM-07 · 04 §17 (immutable)',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const s = await newShop(request, 'audit-roles');
      const reason = why('audit immuable');
      await must(grant(request, sa, s.id, 5, reason), 'a row to protect');
      const row = (await auditBy(request, sa, reason))[0]!;
      const day = today();
      const wrong: string[] = [];
      for (const role of OTHERS) {
        const read = await asAdm(request, t[role], 'GET', `/admin/audit-logs?workspaceId=${s.id}&pageSize=5`);
        const exp = await asAdm(request, t[role], 'POST', '/admin/audit-logs/export', { format: 'csv_signed', from: day, to: day, workspaceId: s.id }, idem());
        const may = role === 'finance';
        rec.seen(`${role}: read ${said(read)} · export ${said(exp)}`);
        if (!read.ok) wrong.push(`${role} · read: ${said(read)}`);
        if (may ? exp.status === 403 : !(exp.status === 403 && codeOf(exp) === 'FORBIDDEN')) wrong.push(`${role} · export: ${said(exp)} (expected ${may ? 'allowed' : '403 FORBIDDEN'})`);
      }
      const sp = await adminPage(browser, t.support, `/fr/admin/audit?workspaceId=${s.id}`);
      await expect(sp.getByTestId('audit-list')).toBeVisible({ timeout: 30_000 });
      const supportBtn = await sp.getByTestId('audit-export').count();
      const fp = await adminPage(browser, t.finance, `/fr/admin/audit?workspaceId=${s.id}`);
      await expect(fp.getByTestId('audit-list')).toBeVisible({ timeout: 30_000 });
      const financeBtn = await fp.getByTestId('audit-export').count();
      rec.seen(`« Exporter » on screen: support ${supportBtn ? 'PRESENT' : 'absent'}, finance ${financeBtn ? 'present' : 'ABSENT'}`);
      const patch = await asAdm(request, sa, 'PATCH', `/admin/audit-logs/${row.id}`, { reason: 'réécrit' });
      const del = await asAdm(request, sa, 'DELETE', `/admin/audit-logs/${row.id}`);
      const same = await must(asAdm<{ reason: string | null }>(request, sa, 'GET', `/admin/audit-logs/${row.id}`), 'the row afterwards');
      rec.seen(`as super admin: PATCH ${patch.status} · DELETE ${del.status} · the row afterwards: reason « ${same.reason} »`);

      expect(wrong, 'answers that do not fit the permission table').toEqual([]);
      expect(supportBtn).toBe(0);
      expect(financeBtn).toBe(1);
      expect([404, 405]).toContain(patch.status);
      expect([404, 405]).toContain(del.status);
      expect(same.reason ?? '').toContain(reason);
    },
  );

  wfCase(
    {
      id: 'AUD-006', area: A, kind: 'workflow',
      title: 'Arabic pass: audit list, detail, export dialog',
      factors: { language: 'ar', direction: 'RTL', role: 'super_admin' },
      steps: ['Open /ar/admin/audit filtered on a shop', 'Open the detail of a row', 'Open the export dialog'],
      expected: 'dir=rtl, an Arabic title, no horizontal scroll, the dialog inside the window, no raw key or « undefined » (action slugs, IPs and JSON values are data and stay as they are).',
      spec: 'CLAUDE.md rule 7 (RTL-safe, every string an i18n key)',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const s = await newShop(request, 'arabe-a');
      const reason = why('audit arabe');
      await must(suspend(request, sa, s.id, reason, 'other', false), 'suspend');
      const row = (await auditBy(request, sa, reason))[0]!;
      const page = await adminPage(browser, sa, `/ar/admin/audit?workspaceId=${s.id}`);
      await expect(page.getByTestId('audit-list')).toBeVisible({ timeout: 30_000 });
      const looks: Look[] = [['audit list', await rtlLook(page, { slugs: true })]];
      await rec.shot(page, 'ar-audit');
      await page.goto(`/ar/admin/audit?workspaceId=${s.id}&sheet=${row.id}`);
      await expect(page.getByTestId('audit-detail')).toBeVisible({ timeout: 30_000 });
      const detail = await rtlLook(page, { slugs: true });
      await rec.shot(page, 'ar-detail');
      await page.goto(`/ar/admin/audit?workspaceId=${s.id}`);
      await page.getByTestId('audit-export').click();
      await expect(page.getByTestId('dlg-audit-export')).toBeVisible();
      looks.push(['export dialog', await rtlLook(page, { slugs: true })]);
      await rec.shot(page, 'ar-export');
      for (const [where, r] of looks) rec.seen(rtlText(where, r));
      rec.seen(rtlText('detail (JSON values are data: « null » is not judged there)', detail));
      const judged: Look[] = [...looks, ['detail', { ...detail, odd: detail.odd.filter((o) => !/« null »/.test(o)) }]];
      for (const [where, r] of judged) {
        expect(r.dir, `${where}: direction`).toBe('rtl');
        expect(r.overflow, `${where}: horizontal overflow`).toBeLessThanOrEqual(2);
        expect(r.dialogOut, `${where}: dialog inside the window`).toBe(false);
        expect(r.arabicTitle, `${where}: Arabic title`).toBe(true);
        expect(r.odd, `${where}: odd texts`).toEqual([]);
      }
    },
  );
});

/* ================================================================================================================== */
/* Cases added on 22/12 for the tester's list (`houssem-open-points-2212.md`): the points of §6, §7, §13 and the pages   */
/* « never tested » of Part 2 that no case above covered.                                                              */
test.describe('Added for the tester\'s list of 22/12', () => {
  type Full = {
    kpis: {
      workspaces: { active: number; newInPeriod: number; suspended: number };
      users: { total: number; newInPeriod: number };
      mrr: { amount: number; byPlan: { slug: string; name: string; count: number }[]; free: number };
      credits: { consumed: number; aiCostUsd: number; unchargedCostUsd: number };
    };
    series: { day: string; signups: number }[];
    aiCostByModel: { provider: string; model: string; costUsd: number; units: number; unit: string }[];
    trialsExpiring: { id: string; name: string; trialEndsAt: string }[];
  };
  const overview = (request: Parameters<typeof asAdm>[0], period = '30d') => must(asAdm<Full>(request, t.super_admin, 'GET', `/admin/analytics?period=${period}`), 'overview');
  const sum = (o: Full) => o.series.reduce((n, x) => n + x.signups, 0);
  const wsRow = (page: Page, id: string) => page.locator(`tr[data-row="${id}"]`);
  const listOf = async (browser: Parameters<typeof adminPage>[0], a: Adm, s: QaShop) => {
    const page = await adminPage(browser, a, `/fr/admin/workspaces?q=${encodeURIComponent(s.name)}`);
    await expect(wsRow(page, s.id)).toBeVisible({ timeout: 30_000 });
    return page;
  };

  wfCase(
    {
      id: 'ADW-018', area: A, kind: 'workflow', point: 'Houssem 22/12 · Part 2 row 2 (trust level never tested)',
      title: 'Trust level changed from the row menu: reason required, shown to the admin and the shop, audited',
      factors: { role: 'super_admin then moderator', levels: 'current → de confiance → surveillance → standard', reason: 'none / 5 chars / valid' },
      steps: ['Row menu « Niveau de confiance »', 'Same level with a reason', 'Another level with a 5-character reason', 'Another level with a reason', 'Admin sheet and list', 'The shop\'s own moderation summary', 'Audit row', 'The moderator sets « surveillance » then « standard » (API)'],
      expected: 'The dialog names the current level; nothing can be sent for the same level or with a reason under 10 characters; with a reason ⇒ toast « Niveau de confiance modifié. », the level is the new one for the admin and for the shop; one audit row with the reason and the before / after level; a moderator may change it too (watch → standard is manual only).',
      spec: '04 §12 Trust levels (D52) · 03 §29 PRL-01 (moderator: trust levels) · 13 AT-TRUST-auto',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const s = await newShop(request, 'confiance');
      const start = (await wsDetail(request, sa, s.id)).trustLevel;
      const target = start === 'trusted' ? 'standard' : 'trusted';
      const label = target === 'trusted' ? 'DE CONFIANCE' : 'STANDARD';
      const page = await listOf(browser, sa, s);
      await pick(page, wsRow(page, s.id), 'Niveau de confiance');
      const dlg = page.getByTestId('dlg-trust');
      await expect(dlg).toBeVisible();
      const opening = await dlgText(page, 'dlg-trust');
      await dlg.locator('#f-reason').fill(why('même niveau'));
      const sameBlocked = await page.getByTestId('dlg-trust-submit').isDisabled();
      await dlg.locator('label', { hasText: label }).locator('input').check();
      await dlg.locator('#f-reason').fill('court');
      const shortBlocked = await page.getByTestId('dlg-trust-submit').isDisabled();
      const shortText = await dlgText(page, 'dlg-trust');
      const reason = why('niveau de confiance');
      await dlg.locator('#f-reason').fill(reason);
      await rec.shot(page, 'dialog');
      await send(page, 'dlg-trust');
      await toast(page, 'Niveau de confiance modifié.');
      rec.seen(`dialog at opening (level of the shop: ${start}): ${opening.slice(0, 300)}`);
      rec.seen(`same level + a reason: button ${sameBlocked ? 'greyed' : 'ENABLED'}; ${target} + « court »: button ${shortBlocked ? 'greyed' : 'ENABLED'}; dialog then: ${shortText.slice(-220)}`);
      const d = await wsDetail(request, sa, s.id);
      const rowText = line(await wsRow(page, s.id).innerText());
      await openSheet(page, s.id);
      const sheet = await textOf(page, 'ws-sheet', 900);
      const mine = await summaryOf(request, s.owner);
      rec.seen(`admin: API trustLevel ${d.trustLevel}; row: ${rowText}`);
      rec.seen(`sheet: ${sheet.slice(0, 500)}`);
      rec.seen(`the shop's own moderation summary: trustLevel ${mine.trustLevel}`);
      const audit = await auditBy(request, sa, reason);
      rec.seen(`audit: ${auditLine(audit)} · before ${JSON.stringify(audit[0]?.before)} · after ${JSON.stringify(audit[0]?.after)}`);
      const r2 = why('surveillance manuelle');
      const r3 = why('retour standard');
      const watch = await asAdm<{ trustLevel: string }>(request, t.moderator, 'POST', `/admin/workspaces/${s.id}/trust-level`, { trustLevel: 'watch', reason: r2 });
      const back = await asAdm<{ trustLevel: string }>(request, t.moderator, 'POST', `/admin/workspaces/${s.id}/trust-level`, { trustLevel: 'standard', reason: r3 });
      const bare = await asAdm(request, t.moderator, 'POST', `/admin/workspaces/${s.id}/trust-level`, { trustLevel: 'trusted' });
      const end = (await wsDetail(request, sa, s.id)).trustLevel;
      rec.seen(`moderator: → watch ${said(watch)}, → standard ${said(back)}, without reason ${said(bare)}; level at the end ${end}; audit ${auditLine(await auditBy(request, sa, r3))}`);

      expect(opening, 'the dialog names the current level').toMatch(new RegExp({ new: 'NOUVEAU', standard: 'STANDARD', trusted: 'DE CONFIANCE', watch: 'SURVEILLANCE' }[start] ?? start, 'i'));
      expect(sameBlocked).toBe(true);
      expect(shortBlocked).toBe(true);
      expect(d.trustLevel).toBe(target);
      expect(mine.trustLevel).toBe(target);
      expect(`${rowText} ${sheet}`, 'the level is shown to the admin').toContain(label);
      expect(audit.length).toBe(1);
      expect((audit[0]!.before as { trustLevel?: string } | null)?.trustLevel).toBe(start);
      expect((audit[0]!.after as { trustLevel?: string } | null)?.trustLevel).toBe(target);
      expect(watch.ok && back.ok).toBe(true);
      expect(bare.status, 'a reason is required').toBe(422);
      expect(end).toBe('standard');
    },
  );

  wfCase(
    {
      id: 'ADW-019', area: A, kind: 'workflow', point: 'Houssem 22/12 · Part 2 row 2 (remove credits never tested)',
      title: 'Credits removed by the platform: plan credits only, never more than what is left, the owner is told, audited',
      factors: { roles: 'super_admin, finance, support', amounts: 'more than what is left / 120', shop: 'trial, plan credits only' },
      steps: ['Row menu « Retirer des crédits »', 'More than what is left', '120 with a reason', 'The shop\'s credits and history', 'Notification and e-mail of the owner', 'Audit row', 'The same call as finance and as support'],
      expected: 'More than what is left ⇒ refused under the amount (422 VALIDATION_ERROR, the maximum given), nothing removed; 120 ⇒ toast « 120 crédits retirés. », the shop\'s plan credits fall by 120 with a line carrying the reason; the Owner gets the notification credits.removed and the e-mail; one audit row credits.remove with the reason; finance may, support may not (403).',
      spec: 'api-contract §M9 admin (POST /admin/workspaces/:id/credits/remove) · 03 §18 notifications (credits.removed) · 01-nest-module-map §3.2 admin.billing.write',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const s = await newShop(request, 'retrait');
      const before = await creditsOf(request, s.owner);
      const page = await listOf(browser, sa, s);
      await pick(page, wsRow(page, s.id), 'Retirer des crédits');
      const dlg = page.getByTestId('dlg-credits-remove');
      await expect(dlg).toBeVisible();
      const opening = await dlgText(page, 'dlg-credits-remove');
      await dlg.locator('#f-credits-remove').fill(String(before.plan.remaining + 500));
      await dlg.locator('#f-reason').fill(why('retrait trop grand'));
      const clicked = await send(page, 'dlg-credits-remove');
      const refused = await until(() => dlgText(page, 'dlg-credits-remove'), (x) => x !== opening, { timeoutMs: 8_000 });
      const tooMuch = await asAdm(request, sa, 'POST', `/admin/workspaces/${s.id}/credits/remove`, { credits: before.plan.remaining + 500, reason: why('retrait trop grand API') }, idem());
      const untouched = await creditsOf(request, s.owner);
      rec.seen(`dialog: ${opening.slice(0, 400)}`);
      rec.seen(`${before.plan.remaining + 500} asked with ${before.plan.remaining} left: button ${clicked ? 'clicked' : 'greyed'}; dialog: ${refused.slice(0, 400)}; API ${said(tooMuch)}; credits then ${credText(untouched)}`);
      await rec.shot(page, 'too-much');
      const reason = why('retrait correction');
      const since = Date.now();
      await dlg.locator('#f-credits-remove').fill('120');
      await dlg.locator('#f-reason').fill(reason);
      await send(page, 'dlg-credits-remove');
      await toast(page, '120 crédits retirés.');
      const after = await until(() => creditsOf(request, s.owner), (c) => c.plan.remaining !== before.plan.remaining, { timeoutMs: 15_000 });
      const ledger = await ledgerOf(request, s.owner);
      rec.seen(`merchant credits: ${credText(before)} → ${credText(after)}; history: ${ledText(ledger)}`);
      const mp = await userPage(browser, s.owner);
      await mp.goto('/fr/settings/credits');
      const screen = await until(() => mainText(mp, 2500), (x) => /120/.test(x), { timeoutMs: 20_000 });
      rec.seen(`merchant screen Crédits: ${screen.slice(0, 700)}`);
      await rec.shot(mp, 'merchant-credits');
      const notices = await until(() => notifTypes(request, s.owner), (x) => x.some((n) => /credits\.removed|credits_removed/.test(n)), { timeoutMs: 20_000 });
      const mail = await mailAbout(s.owner.email, since, /crédit/i, 40_000);
      rec.seen(`owner notifications: ${notices.join(' | ') || 'none'}; ${mailLine(mail)}`);
      const audit = await auditBy(request, sa, reason);
      rec.seen(`audit: ${auditLine(audit)}`);
      const fin = await asAdm(request, t.finance, 'POST', `/admin/workspaces/${s.id}/credits/remove`, { credits: 10, reason: why('retrait finance') }, idem());
      const sup = await asAdm(request, t.support, 'POST', `/admin/workspaces/${s.id}/credits/remove`, { credits: 10, reason: why('retrait support') }, idem());
      rec.seen(`finance removes 10: ${said(fin)}; support removes 10: ${said(sup)}`);

      expect([tooMuch.status, codeOf(tooMuch)]).toEqual([422, 'VALIDATION_ERROR']);
      expect(tooMuch.error?.fields?.credits, 'the refusal is attached to the amount').toBeTruthy();
      expect(untouched.plan.remaining).toBe(before.plan.remaining);
      expect(await dlg.isVisible().catch(() => false), 'the dialog closed after the valid removal').toBe(false);
      expect(before.plan.remaining - after.plan.remaining).toBe(120);
      expect(ledger.some((l) => l.kind === 'debit' && l.credits === -120), 'a line −120 in the shop\'s history').toBe(true);
      expect(screen, 'the reason typed by the admin is in the shop\'s history').toContain(reason);
      expect(notices.some((n) => /credits\.removed|credits_removed/.test(n)), 'notification credits.removed').toBe(true);
      expect(mail, 'e-mail to the Owner').not.toBeNull();
      expect(audit.map((r) => r.action)).toEqual(['credits.remove']);
      expect(fin.ok).toBe(true);
      expect([sup.status, codeOf(sup)]).toEqual([403, 'FORBIDDEN']);
    },
  );

  wfCase(
    {
      id: 'ADW-020', area: A, kind: 'workflow', point: 'Houssem 22/12 · §6 points 23, 24, 25 · Part 2 row 1 (AI cost)',
      title: 'Overview: what « +N », the sign-ups, the plan counts of the MRR tile, the AI cost and the trials list really count',
      factors: { role: 'super_admin', data: 'one new shop on trial with a page, an agent, one invited operator and one AI answer', period: '30 j' },
      steps: ['Read the overview', 'A shop signs up, connects pages, invites an operator who joins, its agent answers one customer', 'Read the overview again', 'Count the trials that end within 7 days in the subscriptions list', 'Read the tiles and the trials card on the screen'],
      expected: 'One more workspace created in the period; at least one more sign-up; the credits consumed grow with the AI answer. Since the corrections of 22/12 the screen says what each figure counts: the tile reads « +N espaces créés sur la période », the accounts have their own tile « comptes marchands » (owners and invited members) and the chart says « comptes créés ». Still recorded, not judged: which subscriptions the plan counts of the MRR tile hold, what the AI cost table counts, and whether the trials card says how many trials it does not list.',
      spec: '03 §19 ADM-01 · 12 §26 Overview · 02-next-route-map §3.5 /admin',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const b = await overview(request);
      const s = await newShop(request, 'chiffres', { pages: true });
      const op = await inviteMember(request, s.owner, 'operator');
      await activeAgent(request, s.owner, { name: `Vendeur ${uid()}`, channelId: s.shop!.facebook.id });
      const said1 = await customerSays(request, s.owner, { channelId: s.shop!.facebook.id, sender: nextSender(), text: 'Salam, chhal le prix de la robe satin ?' });
      const plan = (await wsDetail(request, sa, s.id)).plan;
      const a = await until(() => overview(request), (o) => o.kpis.credits.consumed > b.kpis.credits.consumed, { timeoutMs: 30_000 });
      const count = (o: Full) => o.kpis.mrr.byPlan.find((p) => p.slug === plan.slug)?.count ?? 0;
      const units = (o: Full) => o.aiCostByModel.reduce((n, m) => n + m.units, 0);
      rec.seen(`shop « ${s.name} » (plan ${plan.name}, on trial, pays nothing) + operator ${op.email}; the AI answered ${said1.ai.length} message(s)`);
      rec.seen(`« +N sur la période »: ${b.kpis.workspaces.newInPeriod} → ${a.kpis.workspaces.newInPeriod}; sign-ups of the chart: ${sum(b)} → ${sum(a)}`);
      rec.seen(`MRR tile: amount ${b.kpis.mrr.amount} → ${a.kpis.mrr.amount} DA; « N ${plan.name} » ${count(b)} → ${count(a)}; free ${b.kpis.mrr.free} → ${a.kpis.mrr.free}`);
      rec.seen(`credits consumed ${b.kpis.credits.consumed} → ${a.kpis.credits.consumed}; AI cost table: ${a.aiCostByModel.map((m) => `${m.provider} · ${m.model} ${m.costUsd} $ (${m.units} ${m.unit})`).join(' ; ') || 'empty'} (units ${units(b)} → ${units(a)}); cost of the charged runs ${a.kpis.credits.aiCostUsd} $, not charged ${a.kpis.credits.unchargedCostUsd} $`);

      // every trial that ends within 7 days, counted in the subscriptions list
      const soon: string[] = [];
      let total = 0;
      for (let p = 1; p <= 12; p++) {
        const r = await asAdm<{ workspace: { name: string }; trialEndsAt: string | null }[]>(request, sa, 'GET', `/admin/subscriptions?status=trial&pageSize=100&page=${p}`);
        const rows = r.data ?? [];
        total = Number((r.meta as { total?: number } | undefined)?.total ?? rows.length);
        for (const x of rows) if (x.trialEndsAt && Date.parse(x.trialEndsAt) >= Date.now() && Date.parse(x.trialEndsAt) < Date.now() + 7 * 86_400_000) soon.push(x.workspace.name);
        if (p * 100 >= total) break;
      }
      const page = await adminPage(browser, sa, '/fr/admin');
      await expect(page.locator('[data-kpi="workspaces"]')).toContainText('sur la période', { timeout: 30_000 });
      const tiles = { users: line(await page.locator('[data-kpi="users"]').innerText({ timeout: 8_000 }).catch(() => '')), workspaces: line(await page.locator('[data-kpi="workspaces"]').innerText()), mrr: line(await page.locator('[data-kpi="mrr"]').innerText()), credits: line(await page.locator('[data-kpi="credits"]').innerText()) };
      const totals = await textOf(page, 'overview-chart-totals');
      const trials = await textOf(page, 'trials-expiring', 1500);
      rec.seen(`tiles: ${tiles.workspaces} || ${tiles.mrr} || ${tiles.credits}`);
      rec.seen(`chart totals: ${totals}`);
      rec.seen(`trials card (${a.trialsExpiring.length} listed by the API; ${soon.length} trial(s) end within 7 days in the subscriptions list, ${total} trials in all): ${trials.slice(0, 500)}`);
      await rec.shot(page, 'overview', { fullPage: true });
      rec.note(`Houssem 24 — the plan counts of the MRR tile: a shop on trial that pays nothing ${count(a) > count(b) ? 'IS counted' : 'is not counted'} in « N ${plan.name} » (the amount moved by ${a.kpis.mrr.amount - b.kpis.mrr.amount} DA meanwhile; another run pays plans on the same servers).`);
      rec.note(`Houssem 25 — « +N sur la période » counts workspaces (+${a.kpis.workspaces.newInPeriod - b.kpis.workspaces.newInPeriod}), the sign-ups count accounts, an invited member included (+${sum(a) - sum(b)}); the screen says: « ${tiles.workspaces} » and « ${totals} ».`);
      rec.note(`Houssem 23 — trials card: ${a.trialsExpiring.length} line(s) for ${soon.length} trial(s) ending within 7 days; the card ${/\b(sur|de|parmi|\/)\s*\d+|\+\s*\d+ autres?/.test(trials) ? 'gives' : 'gives no'} total.`);

      expect(a.kpis.workspaces.newInPeriod - b.kpis.workspaces.newInPeriod).toBeGreaterThanOrEqual(1);
      expect(sum(a) - sum(b), 'the new owner is a sign-up').toBeGreaterThanOrEqual(1);
      expect(a.kpis.credits.consumed - b.kpis.credits.consumed).toBeGreaterThanOrEqual(1);
      expect(tiles.workspaces.toLowerCase(), 'fix 22/12: « +N espaces créés sur la période »').toMatch(/\+\d[\d\s]* espaces? créés? sur la période/);
      expect(tiles.users.toLowerCase(), 'fix 22/12: the accounts tile says what it counts').toMatch(/comptes marchands/);
      expect(a.kpis.users.total - b.kpis.users.total, 'the owner and the invited member are two accounts').toBeGreaterThanOrEqual(1);
    },
  );

  wfCase(
    {
      id: 'ADW-021', area: A, kind: 'workflow', point: 'Houssem 22/12 · Part 2 row 1 (« Suspension proposée » never tested)',
      title: 'Five counterfeit rejections in 90 days: the shop is under watch and proposed for suspension on the overview',
      factors: { roles: 'moderator, super_admin', data: 'one new shop, 5 products refused as counterfeit' },
      steps: ['The shop creates five products', 'The moderator refuses each as counterfeit', 'Trust level after the third and the fifth', 'The list « Suspension proposée »', 'The overview screen', 'The shop\'s status'],
      expected: 'At 3 counterfeit rejections the shop is under watch (trust level watch); at 5 it is listed under « Suspension proposée » on the overview (ADM-01): the card names the shop with its number of refusals and links to its sheet (fix 22/12) — the admin decides, the shop is never suspended automatically.',
      spec: '04 §12 Trust levels · 13 AT-MOD-07 · 02-next-route-map §3.5 /admin (« Suspension proposée » list)',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const mod = t.moderator;
      const s = await newShop(request, 'contrefacon');
      const levels: string[] = [(await wsDetail(request, sa, s.id)).trustLevel];
      const answers: string[] = [];
      for (let i = 1; i <= 5; i++) {
        const p = await createProduct(request, s.owner, { name: `Sac ${uid()}` });
        const item = await itemOf(request, mod, s.owner, p.id, (x) => x.status === 'pending', 45_000);
        const r = await reject(request, mod, item.id, 'counterfeit', 'Contrefaçon : la marque affichée est protégée et aucun justificatif n\'est fourni.');
        answers.push(`${i}: ${r.ok ? r.status : said(r as Reply)}`);
        levels.push((await wsDetail(request, sa, s.id)).trustLevel);
      }
      rec.seen(`rejections as counterfeit: ${answers.join(' · ')}; trust level after each: ${levels.join(' → ')}`);
      const stats = await must(asAdm<{ suspensionProposed?: { id: string; name: string; counterfeit90d: number }[] }>(request, mod, 'GET', '/admin/moderation/stats?period=7d'), 'moderation stats');
      const proposed = (stats.suspensionProposed ?? []).find((x) => x.id === s.id);
      rec.seen(`API (moderation stats) « suspension proposée »: ${(stats.suspensionProposed ?? []).length} shop(s); this shop: ${proposed ? `listed with ${proposed.counterfeit90d} counterfeit rejections` : 'NOT listed'}`);
      const alerts = await must(asAdm<{ code: string; params: Record<string, unknown> }[]>(request, sa, 'GET', '/admin/alerts'), 'alerts');
      const page = await adminPage(browser, sa, '/fr/admin');
      await expect(page.locator('[data-kpi="workspaces"]')).toContainText('sur la période', { timeout: 30_000 });
      const whole = await mainText(page, 12_000);
      const overview = await must(asAdm<{ suspensionProposed?: { id: string; name: string; counterfeit90d: number }[] }>(request, sa, 'GET', '/admin/analytics?period=7d'), 'overview');
      const listed = (overview.suspensionProposed ?? []).find((x) => x.id === s.id);
      const card = await textOf(page, 'suspension-proposed', 3000);
      const link = await page.locator(`[data-testid="suspension-proposed"] li[data-shop="${s.id}"] a`).first().getAttribute('href', { timeout: 10_000 }).catch(() => null);
      rec.seen(`overview API suspensionProposed: ${listed ? `this shop with ${listed.counterfeit90d} refusals` : 'this shop NOT listed'}; card « Suspension proposée »: ${card.slice(0, 400) || 'NOT on the page'}; link of the row: ${link ?? 'none'}`);
      rec.seen(`overview: « Suspension proposée » ${/suspension propos/i.test(whole) ? 'is on the page' : 'is NOT on the page'}; the shop's name ${whole.includes(s.name) ? 'is on the page' : 'is NOT on the page'}; alert codes: ${alerts.map((x) => x.code).join(', ') || 'none'}`);
      await rec.shot(page, 'overview', { fullPage: true });
      const mp = await adminPage(browser, mod, '/fr/admin/moderation');
      const modText = await until(() => mainText(mp, 6000), (x) => x.length > 200, { timeoutMs: 20_000 });
      rec.seen(`moderation screen: « Suspension proposée » ${/suspension propos/i.test(modText) ? 'is on the page' : 'is NOT on the page'}; the shop's name ${modText.includes(s.name) ? 'is on the page' : 'is not on the first screen'}`);
      const d = await wsDetail(request, sa, s.id);
      rec.seen(`the shop: status ${d.status}, trust level ${d.trustLevel}`);

      expect(levels[3], 'under watch at the third counterfeit rejection').toBe('watch');
      expect(d.status, 'never suspended automatically').toBe('active');
      expect(proposed, 'listed for a proposed suspension at 5').toBeTruthy();
      expect(/suspension propos/i.test(whole) && whole.includes(s.name), 'the overview lists the shop under « Suspension proposée »').toBe(true);
      expect(listed?.counterfeit90d, 'fix 22/12: the overview API sends the list').toBe(5);
      expect(card, 'fix 22/12: the card names the shop').toContain(s.name);
      expect(link ?? '', 'fix 22/12: the row links to the shop').toContain(`/admin/workspaces?sheet=${s.id}`);
    },
  );

  wfCase(
    {
      id: 'ADW-022', area: A, kind: 'workflow', point: 'Houssem 22/12 · §7 point 31',
      title: 'Read-only impersonation and downloads: which files the admin can take out of a shop',
      factors: { role: 'super_admin', session: 'read-only, 30 min', downloads: 'products, clients, orders, credit history, personal data export' },
      steps: ['A shop with a product and one customer card with a phone number', 'Start « Se connecter en tant que »', 'Ask each export of the shop and follow its job to the file', 'Read the clients list under the session', 'Ask the personal data export of the owner', 'Try one write', 'Read the audit rows of the session'],
      expected: 'Every write ⇒ 403 ADMIN_IMPERSONATION_FORBIDDEN_ACTION; the personal data export of the owner ⇒ the same code; every request is logged impersonation.action. Fix 22/12 (04 §17 now names them): every export of the shop (clients, products, orders, credit history, stock movements…) starts a job whose file holds names and phones in clear ⇒ refused 403 ADMIN_IMPERSONATION_FORBIDDEN_ACTION like a write, no job, no file; reading the lists on screen (masked) stays possible.',
      spec: '04 §17 Admin impersonation (During, Per-user screens) · 13 AT-IMP-01, AT-IMP-02',
    },
    async ({ request, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const s = await newShop(request, 'imp-fichiers');
      const digits = `551${String(Date.now()).slice(-6)}`;
      const made = await asShop<{ id: string }>(request, s.owner, 'POST', '/clients', { name: 'Karim Mansouri', phone: `0${digits}` });
      await createProduct(request, s.owner, { name: `Lampe ${uid()}` });
      rec.seen(`shop « ${s.name} »: one product; customer « Karim Mansouri » with phone 0${digits}: ${said(made as Reply)}`);
      const imp = await must(impersonate(request, sa, s.id, why('fichiers en lecture seule')), 'start the session');
      const files: [string, string][] = [['clients', '/clients/export?format=csv'], ['products', '/products/export?format=csv'], ['orders', '/orders/export?format=csv'], ['credit history', '/credits/ledger/export'], ['stock movements', '/stock/movements/export']];
      type Got = { what: string; asked: string; job: string; file: string; phone: boolean; name: boolean; head: string };
      const got: Got[] = [];
      let requests = 0;
      for (const [what, path] of files) {
        const asked = await asImp<{ jobId?: string; id?: string }>(request, imp, s.id, 'GET', path);
        requests++;
        const g: Got = { what, asked: said(asked), job: '—', file: '—', phone: false, name: false, head: '' };
        got.push(g);
        const jobId = asked.data?.jobId ?? asked.data?.id;
        if (!asked.ok || !jobId) continue;
        let job: { status: string; resultUrl?: string | null } | undefined;
        for (let i = 0; i < 45; i++) {
          const r = await asImp<{ status: string; resultUrl?: string | null }>(request, imp, s.id, 'GET', `/jobs/${jobId}`);
          requests++;
          job = r.data;
          if (!r.ok || ['done', 'partial', 'failed', 'cancelled'].includes(job?.status ?? '')) {
            g.job = r.ok ? (job?.status ?? '—') : said(r);
            break;
          }
          await new Promise((x) => setTimeout(x, 1_000));
        }
        if (!job?.resultUrl) continue;
        const u = new URL(job.resultUrl, 'http://localhost:4010');
        if (!['localhost', '127.0.0.1'].includes(u.hostname)) {
          g.file = `link outside this PC (${u.hostname}): not followed`;
          continue;
        }
        const res = await request.get(u.toString(), { headers: { Authorization: `Bearer ${imp.token}`, 'X-Impersonation-Session': imp.sessionId, 'X-Workspace-Id': s.id }, timeout: 60_000 });
        const text = (await res.body().catch(() => Buffer.alloc(0))).toString('utf8');
        g.file = `HTTP ${res.status()} ${res.headers()['content-type'] ?? ''} ${text.length} characters`;
        g.phone = text.replace(/\D/g, '').includes(digits);
        g.name = text.includes('Mansouri');
        g.head = line(text, 220);
      }
      for (const g of got) rec.seen(`${g.what}: asked ${g.asked}; job ${g.job}; file ${g.file}${g.phone ? ' — holds the customer\'s phone number in clear' : ''}${g.name ? ' — holds the customer\'s full name' : ''}${g.head ? ` · ${g.head}` : ''}`);
      const list = await asImp<{ name: string; phone?: string | null }[]>(request, imp, s.id, 'GET', '/clients?pageSize=25');
      requests++;
      rec.seen(`the clients list read under the same session: ${said(list)} ${(list.data ?? []).map((c) => `« ${c.name} » ${c.phone ?? '—'}`).join(' ; ')}`);
      const personal = await asImp(request, imp, s.id, 'GET', '/me/data-export');
      const write = await asImp(request, imp, s.id, 'POST', '/products', { name: `Intrus ${uid()}`, price: 100 });
      requests += 2;
      rec.seen(`personal data export of the owner: ${said(personal)}; a write (POST /products): ${said(write)}`);
      const rows = await until(async () => (await auditRows(request, sa, { impersonationSessionId: imp.sessionId })).rows, (x) => x.filter((r) => r.action === 'impersonation.action').length >= Math.min(requests, 90), { timeoutMs: 15_000 });
      const session = (await must(asAdm<{ id: string; actionsCount: number }[]>(request, sa, 'GET', '/admin/impersonation/sessions'), 'sessions')).find((x) => x.id === imp.sessionId);
      await asAdm(request, sa, 'DELETE', `/admin/impersonation/sessions/${imp.sessionId}`);
      const logged = rows.filter((r) => r.action === 'impersonation.action').length;
      const refusedRows = rows.filter((r) => r.action === 'impersonation.action' && (r.after as { allowed?: boolean } | null)?.allowed === false).length;
      rec.seen(`${requests} requests sent under the session; audit rows impersonation.action: ${logged}; actionsCount ${session?.actionsCount}`);
      const taken = got.filter((g) => /^HTTP 200/.test(g.file));
      const clear = got.filter((g) => g.phone || g.name).map((g) => g.what);
      rec.note(`Houssem 31 — under a read-only session ${got.filter((g) => /^20\d/.test(g.asked)).length} of ${got.length} exports are accepted and ${taken.length} file(s) download (${taken.map((g) => g.what).join(', ') || 'none'})${clear.length ? `; the ${clear.join(' and ')} file holds the customer's name / phone in clear, while the screens read under the same session mask them (04 §17 Viewers)` : ''}. Since 22/12, 04 §17 refuses every export under the session (each starts a job whose file is not masked).`);

      expect([personal.status, codeOf(personal)]).toEqual([403, 'ADMIN_IMPERSONATION_FORBIDDEN_ACTION']);
      expect([write.status, codeOf(write)]).toEqual([403, 'ADMIN_IMPERSONATION_FORBIDDEN_ACTION']);
      expect(got.filter((g) => /^5\d\d/.test(g.asked)).map((g) => `${g.what} ${g.asked}`), 'no export fails with a server error').toEqual([]);
      // fix 22/12 (04 §17): an export starts a job and its file holds names and phones in clear — refused like a write
      expect(got.filter((g) => !/^403\b.*ADMIN_IMPERSONATION_FORBIDDEN_ACTION/.test(g.asked)).map((g) => `${g.what}: ${g.asked}`), 'every export is refused under the read-only session').toEqual([]);
      expect(taken.map((g) => g.what), 'no file leaves the shop').toEqual([]);
      expect(list.status, 'reading the list on screen stays possible').toBe(200);
      expect(refusedRows, 'the refused exports are logged as refused').toBeGreaterThanOrEqual(got.length);
      expect(logged, 'every request of the session is logged').toBeGreaterThanOrEqual(Math.min(requests, 90));
    },
  );

  wfCase(
    {
      id: 'ADW-023', area: A, kind: 'workflow', point: 'Houssem 22/12 · §7 point 28 · Part 2 row 2 (move to Free over the limits)',
      title: 'Moved to the free plan by the admin while over its limits: what is paused, who becomes read-only, what the dialog says before',
      factors: { role: 'super_admin', shop: 'trial with 3 pages, 2 active agents, owner + 1 operator', change: 'Free, immediately' },
      steps: ['Row menu « Changer de plan »', 'Choose the free plan, « Immédiatement »', 'Read the preview of the dialog', 'Save with a reason', 'The shop\'s subscription, pages, agents and members', 'What the operator can still do', 'Notifications and e-mail of the owner', 'Audit row'],
      expected: 'The plan is Free at once; nothing is deleted; what exceeds the limits of the free plan is paused (the newest pages, the agents) and the members beyond the limit become read-only; the Owner is told (application and e-mail); one audit row with the reason. Before saving, the dialog names what the smaller plan puts on hold: « Page(s) mise(s) en pause », « Agent(s) mis en pause », « Membre(s) passé(s) en lecture seule », each with the names (fix 22/12 — the merchant\'s own window said it, the admin\'s did not).',
      spec: '03-events-and-jobs (LimitService.applyFreeLimits: downgrade) · 04 §Seats (02/12) · 02 §5 · 13 AT-DLG (Changer de plan)',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const s = await newShop(request, 'vers-gratuit', { pages: true });
      await activeAgent(request, s.owner, { name: `Vendeur A ${uid()}`, channelId: s.shop!.facebook.id });
      await activeAgent(request, s.owner, { name: `Vendeur B ${uid()}`, channelId: s.shop!.facebook2.id });
      const op = await inviteMember(request, s.owner, 'operator');
      const before = await subOf(request, s.owner);
      const plans = (await must(asAdm<{ id: string; slug: string; name: string; limits?: { maxPages?: number; maxAgents?: number; maxMembers?: number } }[]>(request, sa, 'GET', '/admin/plans'), 'plans')) ?? [];
      const freePlan = plans.find((p) => p.slug === 'free')!;
      const free = { id: freePlan.id, ...(freePlan.limits ?? {}) };
      rec.seen(`before: plan ${before.plan.slug} (${before.status}), usage ${JSON.stringify(before.usage)}; free plan limits: pages ${free.maxPages}, agents ${free.maxAgents}, members ${free.maxMembers}`);
      const page = await listOf(browser, sa, s);
      await pick(page, wsRow(page, s.id), 'Changer de plan');
      const dlg = page.getByTestId('dlg-plan');
      await expect(dlg).toBeVisible();
      await dlg.locator('#f-plan').selectOption(free.id);
      await expect(page.getByTestId('plan-preview')).toBeVisible({ timeout: 15_000 });
      const preview = await textOf(page, 'plan-preview', 900);
      const whole = await dlgText(page, 'dlg-plan');
      rec.seen(`preview of the dialog: ${preview}`);
      await rec.shot(page, 'dialog');
      const says = { pages: /page/i.test(whole), agents: /agent/i.test(whole), members: /lecture seule|membre/i.test(whole) };
      const reason = why('passage au gratuit');
      const since = Date.now();
      await dlg.locator('#f-reason').fill(reason);
      await send(page, 'dlg-plan');
      await toast(page, 'Plan modifié.');
      const after = await until(() => subOf(request, s.owner), (x) => x.plan.slug === 'free', { timeoutMs: 20_000 });
      const channels = await must(asShop<{ id: string; name: string; status: string }[]>(request, s.owner, 'GET', '/channels'), 'channels');
      const agents = await must(asShop<{ id: string; name: string; status: string }[]>(request, s.owner, 'GET', '/agents'), 'agents');
      const members = await must(asShop<{ user: { email: string }; role: string; readOnly?: boolean }[]>(request, s.owner, 'GET', '/workspace/members'), 'members');
      rec.seen(`after: plan ${after.plan.slug} (${after.status}); paused: ${after.pausedResources.map((r) => `${r.type} « ${r.name} »`).join(', ') || 'nothing'}`);
      rec.seen(`pages: ${channels.map((c) => `${c.name} ${c.status}`).join(' · ')}; agents: ${agents.map((x) => `${x.name} ${x.status}`).join(' · ')}; members: ${members.map((m) => `${m.user.email} ${m.role}${m.readOnly ? ' READ-ONLY' : ''}`).join(' · ')}`);
      // a write every role may do (clients.write): what refuses it is the read-only state, not the role
      const opRead = await asShop(request, op, 'GET', '/clients?pageSize=25');
      const opWrite = await asShop(request, op, 'POST', '/clients', { name: 'Essai Lecture', phone: `0556${String(Date.now()).slice(-6)}` });
      rec.seen(`the operator: read ${said(opRead as Reply)}, write ${said(opWrite as Reply)}`);
      const notices = await until(() => notifTypes(request, s.owner), (x) => x.some((n) => /plan/i.test(n)), { timeoutMs: 20_000 });
      await mailAbout(s.owner.email, since, /plan|gratuit|abonnement/i, 40_000);
      const mails = mailsTo(s.owner.email, since).filter((m) => m.template !== 'auth/verify');
      rec.seen(`owner notifications: ${notices.slice(0, 6).join(' | ') || 'none'}; e-mails within 40 s: ${mails.map((m) => `« ${m.subject} » (${m.template})`).join(' ; ') || 'none'}`);
      rec.seen(`usage after: ${JSON.stringify(after.usage)}`);
      const audit = await auditBy(request, sa, reason);
      rec.seen(`audit: ${auditLine(audit)} · before ${JSON.stringify(audit[0]?.before)} · after ${JSON.stringify(audit[0]?.after)}`);
      rec.note(`Houssem 28 — before saving, the admin dialog ${says.pages || says.agents || says.members ? `mentions ${Object.entries(says).filter(([, v]) => v).map(([k]) => k).join(', ')}` : 'says nothing about pages or agents paused, nor about members becoming read-only'}; it reads: « ${preview} ».`);

      expect(after.plan.slug).toBe('free');
      expect(says.pages && says.agents && says.members, 'fix 22/12: the dialog names the page, the agent and the member put on hold, before saving').toBe(true);
      expect(channels.length, 'no page deleted').toBe(3);
      expect(agents.length, 'no agent deleted').toBe(2);
      expect(members.length, 'no member removed').toBe(2);
      expect(after.pausedResources.some((r) => r.type === 'channel'), 'a page beyond the free limit is paused').toBe(true);
      if (typeof free.maxPages === 'number' && free.maxPages >= 0) expect(after.usage.pages, 'pages counted by the plan ≤ the free limit').toBeLessThanOrEqual(free.maxPages);
      if (typeof free.maxAgents === 'number' && free.maxAgents >= 0) expect(agents.filter((x) => x.status === 'active').length, 'agents left active ≤ the free limit').toBeLessThanOrEqual(free.maxAgents);
      if (typeof free.maxMembers === 'number' && free.maxMembers >= 0 && free.maxMembers < 2) {
        expect(members.find((m) => m.user.email.toLowerCase() === op.email.toLowerCase())?.readOnly, 'the member beyond the limit is read-only').toBe(true);
        expect(opRead.ok).toBe(true);
        expect([opWrite.status, opWrite.error?.code], 'a read-only member cannot write').toEqual([403, 'READ_ONLY_MEMBER']);
      }
      expect(notices.length, 'the Owner is told in the application').toBeGreaterThan(0);
      expect(mails.length, 'the Owner is told by e-mail').toBeGreaterThan(0);
      expect(audit.length).toBe(1);
    },
  );

  wfCase(
    {
      id: 'ADW-024', area: A, kind: 'workflow', point: 'Houssem 22/12 · §7 point 29',
      title: 'A subscription set by hand, then upgraded and paid by card: how the admin sheet says it is paid',
      factors: { role: 'super_admin, Owner', before: 'Starter monthly set by hand (manual)', then: 'upgrade to Pro paid by card on the test gateway' },
      steps: ['The admin sets a Starter subscription by hand', 'Admin sheet › Abonnement', 'The owner upgrades to Pro and pays by card (test gateway)', 'The shop\'s subscription', 'Admin sheet › Abonnement and the subscriptions list'],
      expected: 'After the card payment the shop is on Pro. Fix 22/12: a subscription follows the payment that last activated, upgraded or renewed it — after the card payment the subscriptions list says « chargily » (PAIEMENT par carte) and the admin sheet no longer says « manual ».',
      spec: '03 §19 ADM-04 · tester log 03/12 UX-145 (panel method = the subscription\'s)',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const s = await newShop(request, 'carte');
      const plans = (await must(asAdm<{ id: string; slug: string }[]>(request, sa, 'GET', '/admin/plans'), 'plans')) ?? [];
      const starter = plans.find((p) => p.slug === 'starter')!;
      const made = await asAdm(request, sa, 'POST', '/admin/subscriptions', { workspaceId: s.id, planId: starter.id, cycle: 'monthly', startsAt: today(), provider: 'manual', reason: why('abonnement posé à la main') }, idem());
      type Method = { subscription: { planName: string; method?: string | null } | null };
      const m0 = (await wsDetail(request, sa, s.id)) as unknown as Method;
      const sub0 = await subOf(request, s.owner);
      rec.seen(`subscription set by hand: ${said(made)}; shop: ${sub0.plan.slug} ${sub0.status} provider ${sub0.provider}; admin sheet method « ${m0.subscription?.method ?? '—'} »`);
      if (!made.ok || sub0.plan.slug !== 'starter') {
        rec.blocked(`the subscription could not be set by hand on a shop in trial (${said(made)}): the card upgrade was not reached`);
        return;
      }
      const checkout = await planCheckout(request, s.owner, 'pro', 'monthly');
      const paid = checkout.data?.checkoutUrl ? await decide(request, s.owner, checkout.data.checkoutUrl, 'paid') : null;
      const sub1 = await until(() => subOf(request, s.owner), (x) => x.plan.slug === 'pro', { timeoutMs: 30_000 });
      const m1 = (await wsDetail(request, sa, s.id)) as unknown as Method;
      const row = ((await asAdm<{ workspace: { id: string }; plan: { slug: string }; provider: string; lastPayment: { method: string | null; label: string | null } | null }[]>(request, sa, 'GET', `/admin/subscriptions?q=${encodeURIComponent(s.name)}`)).data ?? []).find((x) => x.workspace.id === s.id && x.plan.slug === 'pro');
      rec.seen(`upgrade to Pro: checkout ${checkout.status}${checkout.code ? ` ${checkout.code} « ${checkout.message} »` : ''} (amount now ${checkout.data?.preview?.amountNow ?? '—'}), gateway ${paid ? paid.status : 'not reached'}`);
      rec.seen(`after the card payment — shop: ${sub1.plan.slug} ${sub1.status} provider ${sub1.provider}; admin sheet method « ${m1.subscription?.method ?? '—'} »; subscriptions list: provider ${row?.provider ?? '—'}, last payment ${row?.lastPayment?.label ?? row?.lastPayment?.method ?? '—'}`);
      const page = await adminPage(browser, sa, '/fr/admin/workspaces');
      await openSheet(page, s.id, 'subscription');
      const tab = await textOf(page, 'ws-sheet', 900);
      rec.seen(`sheet › Abonnement: ${tab}`);
      await rec.shot(page, 'sheet-subscription');
      rec.note(`Houssem 29 — a subscription started by hand then upgraded by card: the admin sheet says « ${m1.subscription?.method ?? '—'} », the subscriptions list « ${row?.provider ?? '—'} » with the last payment « ${row?.lastPayment?.label ?? row?.lastPayment?.method ?? '—'} ».`);

      expect(sub1.plan.slug).toBe('pro');
      expect(sub1.status).toBe('active');
      expect(row?.provider, 'fix 22/12: the subscription follows the payment that upgraded it').toBe('chargily');
      expect(m1.subscription?.method ?? '', 'fix 22/12: the admin sheet no longer says « manual »').not.toMatch(/^manual/);
    },
  );

  wfCase(
    {
      id: 'AUD-007', area: A, kind: 'workflow', point: 'Houssem 22/12 · §13 points 56, 58, 59 · §7 point 27',
      title: 'Audit log: the search finds a shop by its name, « Quand » sorts, the count and the chips read well, the shop picker names the shop',
      factors: { role: 'super_admin', data: 'one shop with 3 rows on the shop and 2 on its owner', search: 'the shop name', sort: 'oldest first', filter: 'impersonation session' },
      steps: ['Five actions on a shop', 'Search by the shop name (API and screen)', 'Sort by « Quand »', 'Read the count line over 90 days', 'Open the list filtered on an impersonation session', 'Open the shop picker of the « Espace » filter and search the shop'],
      expected: 'The search box says « Acteur, cible, raison, IP… »: searching the shop name finds the rows whose target is the shop; « Quand » sorts the list both ways; the count is written with the French thousands separator (« 4 674 »); every active filter is named by a chip and can be cleared; the picker names the shop and its owner.',
      spec: '12 §26 Audit log (ADMIN-14, J13-2, J13-6) · CLAUDE.md rules 7 and 11 (filters in the URL, « 12 500 ») · 03 §19 ADM-07',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const s = await newShop(request, 'recherche');
      const owner = await userOf(request, sa, s.owner.email);
      await must(suspend(request, sa, s.id, why('recherche suspension'), 'other', false), 'suspend');
      await must(reactivate(request, sa, s.id, why('recherche retour')), 'reactivate');
      await must(grant(request, sa, s.id, 15, why('recherche crédits')), 'credits');
      await must(userAction(request, sa, owner.id, 'block', why('recherche blocage')), 'block');
      await must(userAction(request, sa, owner.id, 'unblock', why('recherche déblocage')), 'unblock');
      const ofShop = await auditRows(request, sa, { workspaceId: s.id });
      const byName = await auditRows(request, sa, { q: s.name });
      const byMail = await auditRows(request, sa, { q: s.owner.email });
      rec.seen(`rows of the shop (filter Espace): ${ofShop.total} — ${ofShop.rows.map((r) => `${r.action} « ${line(r.target?.label, 40)} »`).join(' ; ')}`);
      rec.seen(`search « ${s.name} »: ${byName.total} row(s) ${byName.rows.map((r) => r.action).join(', ')}; search by the owner's e-mail: ${byMail.total} row(s) ${byMail.rows.map((r) => r.action).join(', ')}`);

      const asc = await auditRows(request, sa, { workspaceId: s.id, sort: 'at' });
      const desc = await auditRows(request, sa, { workspaceId: s.id, sort: '-at' });
      const order = (rows: { at: string }[]) => (rows.length < 2 ? 'one row' : Date.parse(rows[0]!.at) <= Date.parse(rows[rows.length - 1]!.at) ? 'oldest first' : 'newest first');
      rec.seen(`API sort=at: ${order(asc.rows)}; sort=-at: ${order(desc.rows)}`);
      const page = await adminPage(browser, sa, `/fr/admin/audit?workspaceId=${s.id}`);
      await expect(page.getByTestId('audit-list')).toBeVisible({ timeout: 30_000 });
      const firstOf = async () => line(await page.getByTestId('audit-list').locator('tbody tr').first().innerText({ timeout: 10_000 }).catch(() => ''), 160);
      await until(firstOf, (x) => x !== '', { timeoutMs: 20_000 });
      const top0 = await firstOf();
      await page.getByTestId('audit-list').getByRole('columnheader', { name: /quand/i }).getByRole('button').first().click().catch(async () => page.getByTestId('audit-list').getByRole('columnheader', { name: /quand/i }).click());
      await page.waitForTimeout(2_000);
      const url1 = page.url().split('?')[1] ?? '';
      const top1 = await firstOf();
      await page.getByTestId('audit-list').getByRole('columnheader', { name: /quand/i }).getByRole('button').first().click().catch(async () => page.getByTestId('audit-list').getByRole('columnheader', { name: /quand/i }).click());
      await page.waitForTimeout(2_000);
      const url2 = page.url().split('?')[1] ?? '';
      const top2 = await firstOf();
      rec.seen(`screen, column « Quand »: first row at opening « ${top0} »; after one click (${url1}) « ${top1} »; after a second click (${url2}) « ${top2} »`);
      await rec.shot(page, 'sorted');

      await page.goto('/fr/admin/audit?period=90d');
      const head = await until(() => textOf(page, 'list-count'), (x) => /entr/i.test(x), { timeoutMs: 30_000 });
      const count = /^([\d\s.,]+)/.exec(head)?.[1]?.trim() ?? '';
      rec.seen(`count line over 90 days: « ${head} »`);
      if (!/\d\D?\d{3}/.test(count)) rec.note(`NOT TESTED — the thousands separator of the count (Houssem 59): fewer than 1 000 rows over 90 days here (« ${head} »).`);
      const sid = '00000000-0000-4000-8000-000000000000';
      await page.goto(`/fr/admin/audit?impersonationSessionId=${sid}`);
      const filtered = await until(() => mainText(page, 900), (x) => /Aucun|entrée/.test(x), { timeoutMs: 30_000 });
      const clear = await page.getByRole('button', { name: /Effacer/ }).count();
      rec.seen(`list filtered on an impersonation session (address only): ${filtered.slice(0, 420)}; a button to clear: ${clear ? 'yes' : 'NO'}`);
      await rec.shot(page, 'session-filter');

      let option = '';
      try {
        await page.goto('/fr/admin/audit');
        await expect(page.getByTestId('audit-list')).toBeVisible({ timeout: 30_000 });
        await page.getByRole('button', { name: /^Espace/ }).first().click();
        await page.getByRole('combobox').filter({ hasText: /Choisir un espace/ }).first().click();
        await page.getByPlaceholder('Nom, identifiant, e-mail du propriétaire…').fill(s.name);
        const opt = page.getByRole('option').filter({ hasText: s.name }).first();
        await opt.waitFor({ timeout: 15_000 });
        option = line(await opt.innerText(), 300);
        await rec.shot(page, 'picker');
        await page.keyboard.press('Escape');
      } catch (e) {
        rec.note(`NOT TESTED — the shop picker of the « Espace » filter could not be driven by the case (${line(String(e), 160)}).`);
      }
      if (option) rec.seen(`shop picker, the option of the shop: « ${option} »`);
      const slug = (await must(asAdm<{ slug?: string }>(request, sa, 'GET', `/admin/workspaces/${s.id}`), 'slug')).slug ?? '';
      if (option) rec.note(`Houssem 27 — the picker shows « ${option} »: the technical slug « ${slug} » ${slug && option.includes(slug) ? 'IS shown' : 'is not shown'}.`);

      expect(byName.rows.filter((r) => r.target?.workspace?.id === s.id).length, 'the search by the shop name finds the rows whose target is the shop').toBeGreaterThanOrEqual(3);
      expect(byMail.rows.filter((r) => /^user\./.test(r.action)).length, 'fix 22/12: the search by the owner\'s e-mail finds the rows of the account').toBeGreaterThanOrEqual(2);
      expect(order(asc.rows), 'sort=at lists the oldest first').toBe('oldest first');
      expect(order(desc.rows)).toBe('newest first');
      expect(top1 === top0 && top2 === top0, 'a click on « Quand » changes the order on the screen').toBe(false);
      expect(count, 'thousands separator of the count').not.toMatch(/\d[,.]\d{3}/);
      expect(clear, 'a list filtered by the address can be cleared').toBeGreaterThan(0);
      expect(filtered, 'the session filter is named on the screen').toMatch(/session|impersonation/i);
      if (option) {
        expect(option).toContain(s.name);
        expect(option.toLowerCase(), 'the owner\'s e-mail tells two shops of the same name apart').toContain(s.owner.email.toLowerCase());
        if (slug) expect(option, 'fix 22/12 (UX-149): the technical slug is not shown').not.toContain(slug);
      }
    },
  );

  wfCase(
    {
      id: 'AUD-008', area: A, kind: 'workflow', point: 'Houssem 22/12 · §13 points 57, 59',
      title: 'Audit log: a record that was deleted keeps a readable name, and the detail reads in words',
      factors: { role: 'super_admin', data: 'the rows of this database over 90 days (AI models, presets, plans) + one suspension made by the case' },
      steps: ['Read the rows about AI models, presets and plans over 90 days', 'For each record shown as a short id, look for its name in its other rows', 'Open the detail of a suspension made by the case'],
      expected: 'A target is readable; the short id is used only when the log holds no name for the record. In the detail no field reads « null » for a value that does not exist, and dates are in Algiers time.',
      spec: '12 §26 Audit log (J13-6 readable target, J13v-5) · 04 §17 · CLAUDE.md rule 11',
    },
    async ({ request, browser, rec }) => {
      const sa = t.super_admin;
      const bare: string[] = [];
      const fixable: string[] = [];
      let seen = 0;
      for (const entity of ['ai_model', 'agent_preset', 'plan']) {
        const rows: AuditRow[] = [];
        for (let p = 1; p <= 5; p++) {
          const r = await asAdm<AuditRow[]>(request, sa, 'GET', `/admin/audit-logs?period=90d&entity=${entity}&pageSize=100&page=${p}`);
          if (!r.ok) throw new Error(`audit rows of ${entity} → ${said(r)}`);
          rows.push(...(r.data ?? []));
          if ((r.data ?? []).length < 100) break;
        }
        seen += rows.length;
        const short = rows.filter((r) => /^[A-Za-z]+ [0-9a-f]{8}\b/.test(r.target?.label ?? ''));
        const ids = [...new Set(short.map((r) => r.target!.id!))];
        for (const id of ids) {
          const all = rows.filter((r) => r.target?.id === id);
          const named = all.find((r) => !/^[A-Za-z]+ [0-9a-f]{8}\b/.test(r.target?.label ?? ''));
          const inSnapshot = all.map((r) => JSON.stringify([r.before, r.after])).join(' ').match(/"(?:displayName|name|key|slug)":\s*("[^"]{2,60}"|\{[^}]{2,120}\})/)?.[1];
          bare.push(`${entity} ${id.slice(0, 8)}: ${all.filter((r) => /^[A-Za-z]+ [0-9a-f]{8}\b/.test(r.target?.label ?? '')).length} row(s) as a short id (${[...new Set(all.map((r) => r.action))].join(', ')})`);
          if (named || inSnapshot) fixable.push(`${entity} ${id.slice(0, 8)}: the log holds its name (${named ? `row ${named.action} reads « ${line(named.target?.label, 50)} »` : `snapshot ${line(inSnapshot, 70)}`})`);
        }
      }
      rec.seen(`${seen} row(s) about AI models, presets and plans over 90 days; records shown as a short id: ${bare.length ? bare.join(' ; ') : 'none'}`);
      rec.seen(`of these, records whose name the log itself holds: ${fixable.length ? fixable.join(' ; ') : 'none'}`);
      if (!bare.length) rec.note('NOT TESTED — « a deleted model or preset shows as a short id » (Houssem 57): this database holds no such row over 90 days; creating and deleting an AI model belongs to the group admin-platform.');

      const s = await newShop(request, 'detail');
      const reason = why('détail en mots');
      await must(suspend(request, sa, s.id, reason, 'other', false), 'suspend');
      const row = (await auditBy(request, sa, reason))[0]!;
      const page = await adminPage(browser, sa, `/fr/admin/audit?q=${encodeURIComponent(reason)}&sheet=${row.id}`);
      await expect(page.getByTestId('audit-detail')).toBeVisible({ timeout: 30_000 });
      const detail = await until(() => textOf(page, 'audit-detail', 3000), (x) => /AVANT|APRÈS/i.test(x), { timeoutMs: 20_000 });
      const box = await page.getByTestId('audit-detail').boundingBox();
      const listBox = await page.getByTestId('audit-list').boundingBox();
      rec.seen(`detail of the suspension: ${detail.slice(0, 900)}`);
      rec.seen(`the detail is ${box && listBox && box.y > listBox.y + listBox.height - 5 ? 'under the list' : 'beside or over the list'} (list ${Math.round(listBox?.height ?? 0)} px high)`);
      await rec.shot(page, 'detail', { fullPage: true });
      const nulls = detail.match(/\b[a-zA-Z]+\s*:\s*null\b/g) ?? [];
      const utc = detail.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}[:.\dZ]*/g) ?? [];
      rec.note(`Houssem 59 — detail: ${nulls.length} field(s) written « : null » (${nulls.slice(0, 4).join(', ') || '—'}); ${utc.length} date(s) in machine form (${utc.slice(0, 2).join(', ') || '—'}); code field names shown as they are stored.`);

      expect(detail, 'the detail was read').toMatch(/AVANT|APRÈS/i);
      expect(fixable, 'records shown as a short id although the log holds their name').toEqual([]);
      expect(nulls, 'no « field: null » in the detail').toEqual([]);
      expect(utc, 'no machine date (UTC) in the detail').toEqual([]);
    },
  );

  wfCase(
    {
      id: 'PRL-011', area: A, kind: 'workflow', point: 'Houssem 22/12 · Part 2 row 16 (customer data deletion requests never tested)',
      title: 'A customer\'s data deletion asked by e-mail and run by the admin: the shop loses the customer, the requester gets a status link',
      factors: { roles: 'super_admin, support, moderator', person: 'a customer of one shop, known by a phone number', request: 'by phone, every shop' },
      steps: ['A shop holds a customer card with a phone number', '« Nouvelle demande » on /admin/team: phone + reason', 'The window « Demande enregistrée » and its link', 'The same request sent again', 'Wait for the request to be processed', 'The customer in the shop', 'The public status link', 'Audit row', 'The same call without reason, as support and as moderator'],
      expected: 'The reason is required; the request is saved (201, EN COURS) with a status link to send to the person, the phone masked; the same request while pending gives the same row; once processed the request is TERMINÉE with what was deleted, the target is no longer kept, the customer card without orders is deleted in the shop; the public link shows the state without login; one audit row data_deletion.requested with the reason and the masked phone; support may create a request, moderator may not.',
      spec: '03 §3 MSG-08 · 03 §33 PUB-05 · api-contract (AdminDataDeletionRequestDto, POST /admin/data-deletion-requests) · 01-nest-module-map §3.2 admin.deletion.write',
    },
    async ({ request, browser, rec, info }) => {
      info.setTimeout(180_000);
      const sa = t.super_admin;
      const s = await newShop(request, 'donnees');
      const phone = `0552${String(Date.now()).slice(-6)}`;
      const made = await asShop<{ id: string; name: string; phone?: string }>(request, s.owner, 'POST', '/clients', { name: 'Karim Mansouri', phone });
      const client = made.data;
      rec.seen(`shop « ${s.name} »: customer card created ${said(made as Reply)} (phone ${phone})`);
      if (!made.ok || !client?.id) {
        rec.blocked(`no customer card with a phone number could be created through the API (${said(made as Reply)})`);
        return;
      }
      type Dd = { id: string; code: string; statusUrl: string; source: string; status: string; target: string | null; completedAt: string | null; summary: Record<string, number> | null };
      const bare = await asAdm(request, sa, 'POST', '/admin/data-deletion-requests', { phone }, idem());
      const page = await adminPage(browser, sa, '/fr/admin/team');
      await expect(page.getByTestId('customer-data-deletion')).toBeVisible({ timeout: 30_000 });
      const panel0 = await textOf(page, 'customer-data-deletion', 700);
      await page.getByTestId('data-deletion-new').click();
      const dlg = page.getByTestId('dlg-data-deletion');
      await expect(dlg).toBeVisible();
      const reason = why('suppression données client');
      await dlg.locator('#f-dd-phone').fill(phone);
      await dlg.locator('#f-reason').fill(reason);
      const dialog = await dlgText(page, 'dlg-data-deletion');
      await rec.shot(page, 'dialog');
      await send(page, 'dlg-data-deletion');
      await expect(page.getByTestId('dlg-data-deletion-created')).toBeVisible({ timeout: 20_000 });
      const createdText = line(await page.getByRole('dialog').innerText(), 600);
      const link = await page.locator('#f-dd-url').inputValue();
      await rec.shot(page, 'created');
      await page.keyboard.press('Escape');
      rec.seen(`panel before: ${panel0.slice(0, 300)}`);
      rec.seen(`without reason (API): ${said(bare)}; dialog: ${dialog.slice(0, 500)}`);
      rec.seen(`window after saving: ${createdText}; link « ${link} »`);
      const list = async () => ((await asAdm<Dd[]>(request, sa, 'GET', '/admin/data-deletion-requests?source=admin&pageSize=50')).data ?? []).find((x) => x.statusUrl === link) ?? null;
      const first = await list();
      const again = await asAdm<Dd>(request, sa, 'POST', '/admin/data-deletion-requests', { phone, reason: why('suppression données encore') }, idem());
      rec.seen(`request in the list: ${first ? `${first.status}, source ${first.source}, target « ${first.target} », code ${first.code}` : 'NOT found'}; the same phone asked again: ${said(again)} → ${again.data?.id === first?.id ? 'the same row' : `row ${again.data?.status ?? '—'}`}`);
      const done = await until(list, (x) => !!x && x.status !== 'pending', { timeoutMs: 90_000, everyMs: 2_000 });
      rec.seen(`after processing: ${done ? `${done.status}, target « ${done.target} », completed ${done.completedAt ?? '—'}, summary ${JSON.stringify(done.summary)}` : 'NOT found'}`);
      const card = await asShop<{ name?: string; phone?: string | null }>(request, s.owner, 'GET', `/clients/${client.id}`);
      rec.seen(`the customer in the shop: ${card.ok ? `still there: « ${card.data?.name} » phone « ${card.data?.phone} »` : said(card as Reply)}`);
      await page.reload();
      const rowText = line(await page.getByTestId('data-deletion-requests').locator('tr', { hasText: done?.code ?? link.split('/').pop() ?? '—' }).first().innerText({ timeout: 15_000 }).catch(() => ''));
      rec.seen(`row on the screen: ${rowText || '(no row holding the code)'}`);
      await rec.shot(page, 'panel');
      const u = new URL(link, 'http://localhost:3010');
      let status = '';
      if (['localhost', '127.0.0.1'].includes(u.hostname)) {
        const gp = await guestPage(browser);
        await gp.goto(`http://localhost:3010${u.pathname}${u.search}`);
        status = await until(async () => line(await gp.locator('body').innerText(), 500), (x) => x.length > 30, { timeoutMs: 20_000 });
        await rec.shot(gp, 'status-page');
        await gp.context().close();
        rec.seen(`public status page (no login): ${status}`);
      } else rec.note(`NOT TESTED — the status link points outside this PC (${u.hostname}); it was not opened.`);
      const audit = await auditBy(request, sa, reason);
      rec.seen(`audit: ${auditLine(audit)} · after ${JSON.stringify(audit[0]?.after)}`);
      const bySupport = await asAdm<Dd>(request, t.support, 'POST', '/admin/data-deletion-requests', { phone: `0553${String(Date.now()).slice(-6)}`, reason: why('demande du support') }, idem());
      const byMod = await asAdm(request, t.moderator, 'POST', '/admin/data-deletion-requests', { phone: `0554${String(Date.now()).slice(-6)}`, reason: why('demande du modérateur') }, idem());
      const modReads = await asAdm(request, t.moderator, 'GET', '/admin/data-deletion-requests?pageSize=5');
      rec.seen(`support creates a request: ${said(bySupport)} (${bySupport.data?.status ?? '—'}); moderator: ${said(byMod)}; moderator reads the list: ${said(modReads)}`);

      expect(bare.status, 'a reason is required').toBe(422);
      expect(first?.status).toBe('pending');
      expect(first?.source).toBe('admin');
      expect(first?.target ?? '', 'the phone is masked in the list').not.toContain(phone);
      expect(again.data?.id, 'the same pending request gives the same row').toBe(first?.id);
      expect(done?.status).toBe('done');
      expect(done?.target, 'the target is not kept once processed').toBeNull();
      expect(card.ok, 'the customer card without orders is deleted').toBe(false);
      expect(rowText).toMatch(/TERMINÉE/);
      if (status) expect(status).toMatch(/TERMINÉ/i);
      expect(audit.map((r) => r.action)).toEqual(['data_deletion.requested']);
      expect(JSON.stringify(audit[0]?.after), 'the audit row keeps the masked phone only').not.toContain(phone);
      expect(bySupport.status).toBe(201);
      expect([byMod.status, codeOf(byMod)]).toEqual([403, 'FORBIDDEN']);
      expect(modReads.ok).toBe(true);
    },
  );
});
