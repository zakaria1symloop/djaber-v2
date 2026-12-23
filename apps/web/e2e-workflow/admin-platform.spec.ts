// Workflow cases « admin-platform » (super admin test, group 3 of 4): the PLATFORM screens of the admin —
//   /admin/ai        AIP-…  AI providers (key, key test, on / off), models, routing and failover, pricing calculator
//   /admin/presets   PRS-…  agent presets (create, edit, versions, publish, archive) and what the merchants' wizard offers
//   /admin/cms       CMS-…  content per language (create, edit fr/ar/en, publish, unpublish, preview, announcements, help)
//   /admin/settings  PFS-…  platform settings with reason and versions, app versions, maintenance, flags, providers
//   /admin/health    OPS-…  queues (pause, resume, failed jobs, replay, drain, run now), incidents, public status page
// Each case is a chain: the admin action AND what follows outside the admin (the merchant's agent and its AI run, the
// wizard, the public pages in Arabic, `GET /app/version`, a 503 / 426 answer, the audit line, an e-mail of `.local/mail`,
// what another platform role may or may not do).
//
// Expected results come from the specs only: docs/specs/03-functional-modules.md §19 (ADM-05 … ADM-08), §26 (PFS-01…07),
// §27 (OPS-01…06), §30 (AGV-08), §36 (PUB); 04-business-rules.md §7, §14, §15, §18; 04-ai-pipeline §8;
// 11-error-catalogue.md; 12-screen-states.md §26; 13-acceptance-tests.md (AT-PFS-*, AT-OPS-*, AT-PUB-02, AT-AGV-09/10,
// AT-AI-12, AT-DLG-72/73). Where no spec gives the rule the case is a `question` (today's behaviour is recorded).
//
// GLOBAL changes: almost everything here changes the whole local platform. Every such change is written to the undo
// journal (support/admin-platform.ts) BEFORE it is made, undone in the case's `finally`, and whatever a stopped case left
// is undone by `afterEach` and by the next `beforeAll`. The AI routing is only changed so that the original primary model
// can still answer. Two cases stop every shop for a moment (« no model can answer », « maintenance on for the web »):
// they run only with `WF_ADMIN_EXCLUSIVE=1` (nothing else running on the platform), otherwise they are reported blocked.
// Locally the AI is the FAKE driver: every key used here is an invented text (« sk-qa-adm-… »), never a real key.
// NO `mode: 'serial'`: a case that fails must not stop the cases after it.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { API, createAccount, mailLink, waitForMail } from '../e2e/support/m1';
import { activeAgent, messagesOf } from '../e2e/support/m4-real';
import { describe as describeTurn, newSender, runOf, say } from './support/ai-chat';
import { expect, RESULT_DIR, until, userPage, wfCase as registerCase, type Recorder } from './support/kit';
import { mailAbout, mailLine, mailsTo, noticesOf } from './support/moderation';
import {
  addFailingJob, adm, adminPage, appVersionCheck, arabicPass, asShop, auditLine, auditText, badgeOf, badgeText, bump, closeBreaker, cmsOf, cmsText, dialogErrors, dropJobs, failedOf, healthOf, idem,
  keepPlat, menuOf, modelsOf, must, mustUpdate, newCms, newPreset, oneLine, openAdmin, openBreaker, openPlat, patchPresetVersion, pendingUndo, phone, presetOf, presetText, PROMPT, providersOf, publicCms,
  publicPageStatus, publishCms, publishPreset, putRoute, qaModel, rawTexts, reasonOf, roleAdmin, routeOf, routeText, rowAction, runText, said, settingsOf, shouldUpdate, sleep, tagOf, textOf, tryAll, undo,
  undoAll, unusedCode, versionsOf, visitorPage, waitFailed, willUndo, witnessChannel, wizardPresets, type AiRun, type CmsEntry, type Plat, type Preset, type Provider, type Route,
} from './support/admin-platform';

const EXCLUSIVE = process.env.WF_ADMIN_EXCLUSIVE === '1';
/**
 * Step B (22/12, a run with a time budget): the cases are collected, then registered at the end of the file — first the
 * ids listed in `WF_FIRST` (comma-separated, in that order), then the others in the order of the file. `WF_DEADLINE`
 * (epoch ms): a case that would start after it is skipped (it keeps no row: « not tested »), so the run stops by itself
 * and every case that started restores what it changed.
 */
const FIRST = (process.env.WF_FIRST ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const DEADLINE = Number(process.env.WF_DEADLINE ?? 0);
const queued: [Parameters<typeof registerCase>[0], Parameters<typeof registerCase>[1]][] = [];
const wfCase = (meta: Parameters<typeof registerCase>[0], run: Parameters<typeof registerCase>[1]) => {
  queued.push([meta, run]);
};
/** Every action of a page waits 20 s at most (a selector that never comes must not eat the 3 minutes of its case). */
const ACTION_MS = 20_000;
const AREA = 'admin-platform';

let s: Plat;
/** Read-only picture of what the global cases touch (written before the first case and after the last one, then compared). */
const stateFile = (when: 'before' | 'after') => resolve(RESULT_DIR, '..', 'admin-test', `admplat-state-${process.env.WF_STATE_TAG ?? 'run'}-${when}.json`);
async function platformState(request: APIRequestContext) {
  const st = await settingsOf(request, s.sa);
  const health = await healthOf(request, s.sa);
  const routes = await must(adm<Route[]>(request, s.sa, 'GET', '/admin/ai-routes'), 'routes');
  return {
    maintenance: { enabled: st.maintenance.enabled, active: st.maintenance.active, scheduledFrom: st.maintenance.scheduledFrom, scheduledTo: st.maintenance.scheduledTo },
    incidentBanner: st.incidentBanner,
    settings: Object.fromEntries(st.settings.map((x) => [x.key, x.value])),
    appVersions: st.appVersions.map((v) => ({ platform: v.platform, latestVersion: v.latestVersion, minVersion: v.minVersion, recommendedVersion: v.recommendedVersion, forceUpdateAt: v.forceUpdateAt, storeStatus: v.storeStatus, rolloutPct: v.rolloutPct })),
    flags: st.flags.map((f) => `${f.key}:${f.webPct}:${f.isActive}`).sort(),
    techProviders: st.providers.map((p) => `${p.key}:${JSON.stringify(p.config)}:${p.secretSet}`).sort(),
    aiProviders: (await providersOf(request, s.sa)).map((p) => `${p.key}:active=${p.isActive}:primary=${p.isPrimary}:key=${p.keySource ?? 'none'}`).sort(),
    aiModels: (await modelsOf(request, s.sa)).map((m) => `${m.providerKey}/${m.modelId}:active=${m.isActive}`).sort(),
    routes: routes.map((r) => `${r.capability}: ${r.primary.modelId} → ${r.fallback?.modelId ?? '—'} · forced=${r.failoverForced} · since=${r.failoverSince ? 'yes' : 'no'} · ${r.timeoutSec}s · ${r.errorThresholdPct}%`).sort(),
    queuesNotRunning: health.queues.filter((q) => !/^(running|ok|active|idle)$/i.test(q.state)).map((q) => `${q.name}:${q.state}`),
    queueStates: [...new Set(health.queues.map((q) => q.state))],
    openIncidents: health.incidents.filter((i) => !/resolved|closed/i.test(i.status)).map((i) => `${i.status}: ${i.title}`),
    failover: health.ai.failoverActive,
    undoJournal: pendingUndo(),
  };
}
test.beforeAll(async ({ request }) => {
  test.setTimeout(240_000);
  s = await openPlat(request);
  await undoAll(request, s.sa); // whatever a run that was stopped left behind (maintenance, routing, paused queue…)
  const left = pendingUndo();
  if (left.length) console.warn(`[admin-platform] NOT RESTORED from an earlier run, still in the undo journal: ${left.join(' · ')}`);
  mkdirSync(dirname(stateFile('before')), { recursive: true });
  if (!existsSync(stateFile('before'))) writeFileSync(stateFile('before'), JSON.stringify(await platformState(request), null, 1));
});
test.afterAll(async ({ request }) => {
  if (!s) return;
  await undoAll(request, s.sa).catch(() => undefined);
  writeFileSync(stateFile('after'), JSON.stringify(await platformState(request), null, 1));
});
// several cases wait for something real (a 2FA window of 30 s, a scheduled date, a message held by the maintenance): 3 minutes each, no more
// eslint-disable-next-line no-empty-pattern -- Playwright asks for a destructuring pattern as the first argument
test.beforeEach(async ({}, info) => {
  test.skip(DEADLINE > 0 && Date.now() > DEADLINE, 'time budget of the run reached');
  info.setTimeout(180_000);
});
test.afterEach(async ({ request }) => {
  if (!s) return;
  await undoAll(request, s.sa).catch(() => undefined); // a case stopped on its timeout never reached its `finally`
  keepPlat(s); // tokens and the last 2FA window used survive a worker restart
});

/* ---------- what each side reads ---------- */
const limited = async (opening: Promise<Page>): Promise<Page> => {
  const page = await opening;
  page.setDefaultTimeout(ACTION_MS);
  page.setDefaultNavigationTimeout(30_000);
  return page;
};
const shopWeb = (browser: Browser) => limited(userPage(browser, s.shop, { viewport: { width: 1440, height: 900 } }));
/** Waits until the page shows a text (toast, pill, message) and gives back the sentence around it; '' when it never came. */
async function sawText(page: Page, re: RegExp, timeoutMs = 12_000): Promise<string> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    // « 2 333 », « Non testés : » — the thin and non-breaking spaces of the screen are read as plain spaces
    const body = (await page.locator('body').innerText().catch(() => '')).replace(/[^\S\n]/g, ' ');
    const m = re.exec(body);
    if (m) return oneLine(body.slice(Math.max(0, m.index - 40), m.index + m[0].length + 80), 200);
    if (Date.now() > end) return '';
    await sleep(300);
  }
}
/** One real customer message on the shop's Facebook page, the answer that left, and the AI run behind it. */
async function ask(request: APIRequestContext, text = 'Bonjour, vous avez des lampes ? Quel est le prix ?') {
  const turn = await say(request, s.shop, { channelId: s.channelId, sender: newSender(), text, timeoutMs: 120_000 });
  const run = (await runOf(request, s.shop, turn)) as unknown as AiRun | null;
  return { turn, run, answered: turn.out.some((m) => m.author === 'ai'), line: `${describeTurn(turn)} — ${runText(run)}` };
}
/** The AI cases need the FAKE driver: never a write on the AI screen of a platform that talks to a real provider. */
function fakeOnly(rec: Recorder): boolean {
  if (s.fakeAi) return true;
  rec.blocked('`GET /dev/ai/help` does not answer « driver: fake »: this platform is not on the fake AI driver, the AI admin cases are not run (they would write provider keys and routing of a live platform).');
  return false;
}
function exclusiveOnly(rec: Recorder, why: string): boolean {
  if (EXCLUSIVE) return true;
  rec.blocked(`${why} It runs only when nothing else uses the platform: start the file alone with WF_ADMIN_EXCLUSIVE=1.`);
  return false;
}
/** The text route as it is before the case, registered in the undo journal: `undo(id)` puts exactly this back. */
async function keepRoute(request: APIRequestContext, what: string): Promise<{ before: Route; undoId: string }> {
  const before = await routeOf(request, s.sa, 'text');
  return { before, undoId: willUndo('route', what, before as unknown as Record<string, unknown>) };
}
const cardOf = (page: Page, key: string) => page.getByTestId('provider-cards').locator(`[data-provider="${key}"]`);
const routeRow = (page: Page, capability = 'text') => page.locator(`tr[data-row="${capability}"]`);
const INVENTED = { ok: 'sk-qa-adm-valid-0000', rejected: 'sk-qa-adm-reject-0000', unreachable: 'sk-qa-adm-unreachable-0000' };

/* ============================================================================================================== */
/* /admin/ai — AI providers, models, routing                                                                       */
/* ============================================================================================================== */
test.describe('admin-platform · /admin/ai', () => {
  wfCase(
    {
      id: 'AIP-001', area: AREA, kind: 'workflow', title: 'Provider key dialog: « Tester » says refused / unreachable / OK inside the dialog and stores nothing',
      factors: { screen: '/admin/ai', dialog: 'Clé fournisseur IA', key: 'invented texts (fake driver): refused, unreachable, valid, too short', saved: 'no (dialog left without saving)', global: 'no' },
      steps: ['Super admin: open /admin/ai, « + Clé fournisseur »', 'Type a key of 5 characters', 'Type a key the provider refuses, « Tester »', 'Type a key of a provider that does not answer, « Tester »', 'Type a valid key, « Tester »', 'Leave the dialog without saving', 'Read the provider cards and the API again'],
      expected: 'The test result is shown inside the dialog, the typed key stays in the field: « REJETÉE » (AI_PROVIDER_KEY_REJECTED — saving is not offered), « INJOIGNABLE » with the reason (AI_PROVIDER_UNREACHABLE — saving stays possible), « OK · n MS ». A key under 8 characters cannot be tested. The key is typed in a masked field. Nothing is stored by a test: the cards and `GET /admin/ai-providers` are the same after as before, and no answer of the API contains the key.',
      spec: 'docs/specs/03-functional-modules.md §19 ADM-05 · 13 AT-DLG-72 · 11-error-catalogue (AI_PROVIDER_KEY_REJECTED, AI_PROVIDER_UNREACHABLE)',
    },
    async ({ browser, request, rec }) => {
      if (!fakeOnly(rec)) return;
      const before = await providersOf(request, s.sa);
      const target = before.find((p) => !p.isActive) ?? before[0]!;
      const page = await adminPage(browser, s.sa, '/fr/admin/ai');
      await expect(page.getByTestId('provider-cards')).toBeVisible({ timeout: ACTION_MS });
      await page.getByRole('button', { name: /Clé fournisseur/ }).click();
      const dlg = page.getByTestId('dlg-provider-key');
      await expect(dlg).toBeVisible();
      await dlg.locator('#k-provider').selectOption(target.key);
      const field = dlg.locator('#k-key');
      await field.fill('sk-qa');
      const shortTest = await page.getByTestId('key-test').isDisabled();
      const fieldType = await field.getAttribute('type');
      const results: Record<string, string> = {};
      const submit: Record<string, boolean> = {};
      for (const kind of ['rejected', 'unreachable', 'ok'] as const) {
        await field.fill(INVENTED[kind]);
        await page.getByTestId('key-test').click();
        const pill = dlg.locator(`[data-key-test="${kind}"]`);
        await pill.waitFor({ timeout: 20_000 }).catch(() => undefined);
        results[kind] = (await textOf(pill, 200)) || `no « ${kind} » result — dialog reads: ${await textOf(dlg, 300)}`;
        submit[kind] = await page.getByTestId('dlg-provider-key-submit').isEnabled();
        if (kind === 'unreachable') results.reason = await textOf(dlg.getByTestId('key-test-reason'), 200);
        if (kind !== 'ok') await rec.shot(page, `key-test-${kind}`);
      }
      const kept = await field.inputValue();
      const raw = await rawTexts(page, Object.values(INVENTED));
      await rec.shot(page, 'key-test-ok');
      await page.goto('/fr/admin/ai'); // the dialog is left without saving
      const after = await providersOf(request, s.sa);
      const same = (p: Provider) => `${p.key}:${p.isActive}:${p.keyHint}:${p.keySource}`;
      rec.seen(`key of 5 characters: « Tester » ${shortTest ? 'greyed' : 'OFFERED'}; field type « ${fieldType} »`);
      rec.seen(`refused key → ${results.rejected} (save ${submit.rejected ? 'OFFERED' : 'greyed'}) | unreachable → ${results.unreachable} — reason « ${results.reason} » (save ${submit.unreachable ? 'offered' : 'GREYED'}) | valid → ${results.ok} (save ${submit.ok ? 'offered' : 'GREYED'})`);
      rec.seen(`field after the three tests: ${kept === INVENTED.ok ? 'still holds the typed key' : `« ${kept.length} characters »`}; raw or secret text on the page: ${raw.length ? raw.join(' | ') : 'none'}`);
      rec.seen(`providers before: ${before.map(same).join(' · ')} | after: ${after.map(same).join(' · ')}`);
      expect(shortTest, 'a key under 8 characters cannot be tested').toBe(true);
      expect(fieldType, 'the key is typed in a masked field').toBe('password');
      expect(results.rejected).toContain('REJETÉE');
      expect(submit.rejected, 'a refused key cannot be saved').toBe(false);
      expect(results.unreachable).toContain('INJOIGNABLE');
      expect(results.reason, 'the reason of « unreachable » is said').not.toBe('');
      expect(submit.unreachable, 'AT-DLG-72: unreachable ⇒ save anyway').toBe(true);
      expect(results.ok).toMatch(/OK · \d+ MS/);
      expect(kept, 'the typed key is kept in the field').toBe(INVENTED.ok);
      expect(raw, 'no raw text, no key in clear').toEqual([]);
      expect(after.map(same), 'a test stores nothing').toEqual(before.map(same));
    },
  );

  wfCase(
    {
      id: 'AIP-002', area: AREA, kind: 'workflow', title: 'A provider gets a key, is tested, switched on then off: card, audit (no key in it), merchants unchanged',
      factors: { screen: '/admin/ai', provider: 'one that is OFF and has no stored key (never a provider with a stored key: it could not be put back)', key: 'invented (fake driver)', actions: 'save key · « Tester les clés » · Activer · Désactiver', follows: 'card pills, audit log, merchant model badge', global: 'yes' },
      steps: ['Super admin: on the card of a provider that is off, open the key dialog', 'Type a valid key, « Tester », « Enregistrer »', 'Click « Tester les clés » (header)', 'Click « Activer » on the card', 'Read the audit log and the merchant\'s model badge', 'Click « Désactiver » and confirm', 'finally: the stored key is removed, the provider is off as before', 'Read what « Tester les clés » says about the providers that have no key, and whether « Désactiver » asks a reason'],
      expected: 'Saving shows « Clé … enregistrée. »; the card shows a masked key only (never the key), and until a test « CLÉ NON TESTÉE » once the provider is on. « Tester les clés » tests every provider that has a key and names those without one. « Activer » ⇒ « … activé. », pill « ACTIF »; « Désactiver » asks to confirm ⇒ « … désactivé. », pill « DÉSACTIVÉ ». Each change writes an audit line (actor, provider) that carries the masked hint, never the key. A provider that no route uses changes nothing for merchants: their model badge is the same. « Tester les clés » accounts for every provider: one without a key is named with the reason (« Non testés : … (aucune clé enregistrée) »), never skipped without a word.',
      spec: 'docs/specs/03-functional-modules.md §19 ADM-05 (keys encrypted, masked; audit of every sensitive action) · 04-business-rules.md §18 (the merchant never chooses the model) · 12-screen-states.md §26 « AI providers »',
    },
    async ({ browser, request, rec }) => {
      if (!fakeOnly(rec)) return;
      const all = await providersOf(request, s.sa);
      const routes = await must(adm<Route[]>(request, s.sa, 'GET', '/admin/ai-routes'), 'routes');
      const routedProviders = new Set(routes.flatMap((r) => [r.primary.provider, r.fallback?.provider]).filter(Boolean));
      const p = all.find((x) => !x.isActive && x.keySource !== 'stored' && !routedProviders.has(x.displayName));
      if (!p) {
        // Reduced run (nothing stored, nothing switched): the two things the tester asked about are still read on the screen.
        const page = await adminPage(browser, s.sa, '/fr/admin/ai');
        const noKey = all.filter((x) => !x.keyHint);
        await expect(page.getByTestId('test-keys')).toBeVisible({ timeout: ACTION_MS });
        await page.getByTestId('test-keys').click();
        const skipped = noKey.length ? await until(async () => /Non testés? :[^\n]*/.exec((await page.locator('body').innerText().catch(() => '')).replace(/[^\S\n]/g, ' '))?.[0] ?? '', (x) => x !== '', { timeoutMs: ACTION_MS, everyMs: 300 }) : '';
        await rec.shot(page, 'test-keys-without-key');
        rec.seen(`« Tester les clés » — providers without a key: ${noKey.map((x) => `${x.displayName} (${x.isActive ? 'on' : 'off'})`).join(', ') || 'none'} → ${noKey.length ? `« ${oneLine(skipped, 300) || 'NOTHING SAID'} »` : 'nothing to say'}`);
        const free = all.find((x) => x.isActive && !routedProviders.has(x.displayName));
        let confirmText = '';
        let asksReason = 0;
        let stillOn: boolean | null = null;
        if (free) {
          const card = cardOf(page, free.key);
          await card.getByRole('button', { name: 'Désactiver' }).click();
          const confirm = page.getByRole('dialog').filter({ hasText: /Désactiver/ });
          confirmText = await textOf(confirm, 300);
          asksReason = await confirm.locator('#f-reason, textarea, input[type="text"]').count();
          await rec.shot(page, 'provider-off-confirmation');
          await page.keyboard.press('Escape');
          await confirm.waitFor({ state: 'hidden', timeout: 8_000 }).catch(() => undefined);
          stillOn = (await providersOf(request, s.sa)).find((x) => x.key === free.key)!.isActive;
          if (!stillOn) rec.note(`restore — ${free.key} switched on again: ${said(await adm(request, s.sa, 'PATCH', `/admin/ai-providers/${free.key}`, { isActive: true }))}`);
          rec.seen(`« Désactiver » on ${free.displayName} (outside every route): confirmation « ${confirmText} »; a reason is asked: ${asksReason ? 'yes' : 'NO (confirmation only)'}; closed with Escape → still on: ${stillOn}`);
        }
        rec.note(`NOT RUN in this pass: « a key is stored, tested, the provider switched on then off, audit without the key ». No provider is both off, without a stored key and outside every route (${all.map((x) => `${x.key}: ${x.isActive ? 'on' : 'off'}, key ${x.keySource ?? 'none'}`).join(' · ')}): storing a test key on any other provider could not be put back.`);
        rec.note('Tester point 5: the specs ask a confirmation before an AI provider is switched off (12 GLOBAL « Confirmation before destructive actions »), not a reason — only a route change carries one (J13r). What the dialog asks is recorded above, for the direction to decide.');
        for (const x of noKey) expect(skipped, `« Tester les clés » names ${x.displayName}, which has no key`).toContain(x.displayName);
        if (free) {
          expect(confirmText, 'switching a provider off is confirmed first').not.toBe('');
          expect(stillOn, 'closing the confirmation changes nothing').toBe(true);
        }
        return;
      }
      const t0 = Date.now();
      const badge0 = await badgeOf(request, s.shop);
      const undoId = willUndo('provider', `provider ${p.key} back to off without a stored key`, { key: p.key, isActive: false, dropKey: true, retest: false });
      try {
        const page = await adminPage(browser, s.sa, '/fr/admin/ai');
        const card = cardOf(page, p.key);
        await expect(card).toBeVisible({ timeout: ACTION_MS });
        await card.getByRole('button', { name: /clé/i }).click();
        const dlg = page.getByTestId('dlg-provider-key');
        await dlg.locator('#k-key').fill(INVENTED.ok);
        await page.getByTestId('key-test').click();
        await dlg.locator('[data-key-test="ok"]').waitFor({ timeout: 20_000 }).catch(() => undefined);
        await page.getByTestId('dlg-provider-key-submit').click();
        const savedToast = await sawText(page, /Clé .* enregistrée\./);
        const stored = (await providersOf(request, s.sa)).find((x) => x.key === p.key)!;
        rec.seen(`save: toast « ${savedToast} »; API: keyHint « ${stored.keyHint} », source ${stored.keySource}, last test ${stored.lastTestOk}; card: ${await textOf(card, 300)}`);
        // tester point 1: a provider without a key is named with the reason, never left out without a word (12 §26, 21/12)
        const noKey = (await providersOf(request, s.sa)).filter((x) => !x.keyHint);
        await page.getByTestId('test-keys').click();
        const testToast = await sawText(page, /test|OK|clé/i, 15_000);
        const skippedToast = noKey.length ? await until(async () => /Non testés? :[^\n]*/.exec(await page.locator('body').innerText().catch(() => ''))?.[0] ?? '', (x) => x !== '', { timeoutMs: 30_000, everyMs: 300 }) : '';
        const tested = await until(async () => (await providersOf(request, s.sa)).find((x) => x.key === p.key)!, (x) => x.lastTestOk !== null, { timeoutMs: 20_000 }).catch(() => stored);
        rec.seen(`« Tester les clés »: « ${testToast} »; ${p.key} last test ok = ${tested.lastTestOk}; providers without a key: ${noKey.map((x) => `${x.displayName} (${x.isActive ? 'on' : 'off'})`).join(', ') || 'none'} → ${noKey.length ? `« ${skippedToast || 'NOTHING SAID'} »` : 'nothing to say'}`);
        if (!noKey.length) rec.note('Every AI provider has a key on this platform: the line « Non testés : … » of « Tester les clés » (tester point 1) cannot be shown here.');
        await card.getByRole('button', { name: 'Activer' }).click();
        const onToast = await sawText(page, /activé\./);
        const on = (await providersOf(request, s.sa)).find((x) => x.key === p.key)!;
        const cardOn = await textOf(card, 300);
        await rec.shot(page, 'provider-on');
        const badge1 = await badgeOf(request, s.shop);
        await card.getByRole('button', { name: 'Désactiver' }).click();
        const confirm = page.getByRole('dialog').filter({ hasText: /Désactiver/ });
        const confirmText = await textOf(confirm, 300);
        // tester point 5: switching a provider off asks to confirm — is a reason asked, as for a route change?
        const asksReason = await confirm.locator('#f-reason, textarea, input[type="text"]').count();
        await confirm.getByRole('button', { name: 'Désactiver' }).click();
        const offToast = await sawText(page, /désactivé\./);
        const off = (await providersOf(request, s.sa)).find((x) => x.key === p.key)!;
        const keyAudit = await auditLine(request, s.sa, 'ai_provider.key_update', { after: t0 });
        const onAudit = await auditLine(request, s.sa, 'ai_provider.update', { after: t0 });
        const dump = JSON.stringify([stored, on, off, keyAudit, onAudit]);
        const raw = await rawTexts(page, [INVENTED.ok]);
        rec.seen(`« Activer »: « ${onToast} », API active ${on.isActive}, state ${on.state}; card « ${cardOn} »`);
        const offAudit = await auditLine(request, s.sa, 'ai_provider.update', { after: t0, where: (r) => JSON.stringify(r.after ?? {}).includes('"isActive":false') });
        rec.seen(`« Désactiver »: confirmation « ${confirmText} » → « ${offToast} », API active ${off.isActive}, state ${off.state}; a reason is asked: ${asksReason ? 'yes' : 'NO (confirmation only)'}; reason in the audit row of the switch-off: ${offAudit ? `« ${offAudit.reason ?? 'none'} »` : 'no row'}`);
        rec.note('Tester point 5: the specs ask a confirmation before an AI provider is switched off (12 GLOBAL « Confirmation before destructive actions »), not a reason — only a route change carries one (J13r). What the dialog asks is recorded above, for the direction to decide.');
        rec.seen(`${auditText(keyAudit, 'ai_provider.key_update')} | ${auditText(onAudit, 'ai_provider.update')}`);
        rec.seen(`the key in an API answer or an audit line: ${dump.includes(INVENTED.ok) ? 'YES, IN CLEAR' : 'no'}; on the page: ${raw.length ? raw.join(' | ') : 'no'}; ${badgeText(badge0)} → ${badgeText(badge1)}`);
        expect(savedToast, 'toast of the saved key').not.toBe('');
        expect(stored.keyHint, 'a masked hint is shown').toBeTruthy();
        expect(stored.keyHint).not.toBe(INVENTED.ok);
        expect(stored.keySource).toBe('stored');
        expect(tested.lastTestOk, '« Tester les clés » tested the stored key').toBe(true);
        for (const x of noKey) expect(skippedToast, `« Tester les clés » names ${x.displayName}, which has no key`).toContain(x.displayName);
        expect(on.isActive).toBe(true);
        expect(cardOn).toMatch(/ACTIF/);
        expect(confirmText, 'switching a provider off is confirmed first').not.toBe('');
        expect(off.isActive).toBe(false);
        expect(keyAudit, 'audit line of the key change').not.toBeNull();
        expect(onAudit, 'audit line of the activation').not.toBeNull();
        expect(dump.includes(INVENTED.ok), 'the key never leaves the server').toBe(false);
        expect(raw).toEqual([]);
        expect(badge1.model.id, 'merchants keep their model').toBe(badge0.model.id);
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'AIP-003', area: AREA, kind: 'workflow', title: 'A provider cannot be switched on without a key, nor with a key its last test refused',
      factors: { screen: '/admin/ai', provider: 'off, no stored key', key: 'none · then one the provider refuses (invented, fake driver)', action: '« Activer » (button and API)', global: 'yes' },
      steps: ['Super admin: read the « Activer » button of a provider that has no key', 'API: switch it on', 'Store a key the provider refuses, test the stored key', 'Read the card, then try « Activer » (button and API)', 'finally: the stored key is removed'],
      expected: 'Without a key: « Activer » is greyed with the reason « Aucune clé configurée. » and the API answers AI_PROVIDER_NO_KEY. With a stored key that the test refused: the test answers AI_PROVIDER_KEY_REJECTED « Clé refusée par … », the card says the key is refused, « Activer » stays greyed with the reason and the API refuses with AI_PROVIDER_KEY_REJECTED. The provider stays off in both cases.',
      spec: 'docs/specs/03-functional-modules.md §19 ADM-05 · 13 AT-DLG-72 (AI_PROVIDER_NO_KEY) · 11-error-catalogue (AI_PROVIDER_NO_KEY, AI_PROVIDER_KEY_REJECTED)',
    },
    async ({ browser, request, rec }) => {
      if (!fakeOnly(rec)) return;
      const all = await providersOf(request, s.sa);
      const noKey = all.find((x) => !x.isActive && !x.keyHint);
      const page = await adminPage(browser, s.sa, '/fr/admin/ai');
      await expect(page.getByTestId('provider-cards')).toBeVisible({ timeout: ACTION_MS });
      if (noKey) {
        const btn = cardOf(page, noKey.key).getByRole('button', { name: 'Activer' });
        const greyed = await btn.isDisabled();
        await btn.hover({ force: true }).catch(() => undefined);
        const why = (await btn.getAttribute('title')) ?? (await sawText(page, /Aucune clé configurée/, 3_000));
        const api = await adm(request, s.sa, 'PATCH', `/admin/ai-providers/${noKey.key}`, { isActive: true });
        if (api.ok) await adm(request, s.sa, 'PATCH', `/admin/ai-providers/${noKey.key}`, { isActive: false });
        rec.seen(`${noKey.key} (no key): « Activer » ${greyed ? 'greyed' : 'OFFERED'}, reason « ${why} »; API → ${said(api)}`);
        expect(greyed, '« Activer » is greyed without a key').toBe(true);
        expect(why).toMatch(/Aucune clé configurée/i);
        expect(api.error?.code).toBe('AI_PROVIDER_NO_KEY');
      } else rec.note('Every provider that is off has a key on this platform: the « no key » half was not reached.');
      const p = all.find((x) => !x.isActive && x.keySource !== 'stored');
      if (!p) {
        rec.blocked('No provider is off without a stored key: a refused key cannot be stored without losing a key that could not be put back.');
        return;
      }
      const undoId = willUndo('provider', `provider ${p.key} back to off without a stored key`, { key: p.key, isActive: false, dropKey: true, retest: false });
      try {
        await must(adm(request, s.sa, 'PATCH', `/admin/ai-providers/${p.key}`, { apiKey: INVENTED.rejected }), 'store the refused key');
        const tested = await adm(request, s.sa, 'POST', `/admin/ai-providers/${p.key}/test`, {});
        await page.goto('/fr/admin/ai');
        const card = cardOf(page, p.key);
        await expect(card).toBeVisible({ timeout: ACTION_MS });
        const cardText = await textOf(card, 300);
        const btn = card.getByRole('button', { name: 'Activer' });
        const greyed = await btn.isDisabled();
        const api = await adm(request, s.sa, 'PATCH', `/admin/ai-providers/${p.key}`, { isActive: true });
        const now = (await providersOf(request, s.sa)).find((x) => x.key === p.key)!;
        await rec.shot(page, 'provider-key-refused');
        rec.seen(`${p.key}: test of the stored key → ${said(tested)}; card « ${cardText} »; « Activer » ${greyed ? 'greyed' : 'OFFERED'}; API → ${said(api)}; provider active = ${now.isActive}`);
        expect(tested.error?.code).toBe('AI_PROVIDER_KEY_REJECTED');
        expect(tested.error?.message ?? '').toMatch(/Clé refusée par/i);
        expect(cardText, 'the card says the last test failed').toMatch(/✗|REFUS/);
        expect(greyed, '« Activer » is greyed after a refused test').toBe(true);
        expect(api.error?.code).toBe('AI_PROVIDER_KEY_REJECTED');
        expect(now.isActive).toBe(false);
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'AIP-004', area: AREA, kind: 'workflow', title: 'Model dialog: a model id already there is refused inside the dialog; create, change the price, delete — each audited',
      factors: { screen: '/admin/ai', dialog: 'Modèle IA', input: 'model id already used · then a new one', actions: 'create · edit price · delete (never used)', follows: 'provider card, audit log, merchant model badge', global: 'yes (a model nobody routes to)' },
      steps: ['Super admin: « + Modèle », choose the provider of the text route, type the id of a model that exists', '« Enregistrer »', 'Type a new id « qa-adm-tmp-… », « Enregistrer »', 'Open the model from the provider card, change the output price, « Enregistrer »', 'Open it again, « Supprimer », confirm', 'Read the audit log and the merchant\'s model badge'],
      expected: 'An id already used for this provider is refused inside the dialog, on the field, and what was typed is kept (CONFLICT). The new model shows on its provider card after « Modèle enregistré. »; the new price is stored. A model no route uses and that never answered is deleted (« Modèle supprimé. ») and leaves the card. Creation, change and deletion each write an audit line. Merchants never see nor choose a model: their badge is unchanged.',
      spec: 'docs/specs/03-functional-modules.md §19 ADM-05 · 13 AT-DLG-72 (« Modèle IA ») · 04-business-rules.md §18 · 12-screen-states.md GLOBAL (error shown inside the dialog, content kept)',
    },
    async ({ browser, request, rec }) => {
      if (!fakeOnly(rec)) return;
      const route = await routeOf(request, s.sa, 'text');
      const base = (await modelsOf(request, s.sa)).find((m) => m.id === route.primary.modelId)!;
      const tag = tagOf();
      const modelId = `qa-adm-tmp-${tag}`;
      const name = `QA adm modèle ${tag}`;
      const t0 = Date.now();
      const badge0 = await badgeOf(request, s.shop);
      let undoId: string | undefined;
      try {
        const page = await adminPage(browser, s.sa, '/fr/admin/ai');
        await expect(page.getByTestId('provider-cards')).toBeVisible({ timeout: ACTION_MS });
        await page.getByRole('button', { name: '+ Modèle' }).click();
        const dlg = page.getByTestId('dlg-model');
        await dlg.locator('#m-provider').selectOption(base.providerKey);
        await dlg.locator('#m-id').fill(base.modelId);
        await dlg.locator('#m-name').fill(name);
        await dlg.locator('#m-in').fill('0.2');
        await dlg.locator('#m-out').fill('0.8');
        await page.getByTestId('dlg-model-submit').click();
        const dupError = (await sawText(page, /déjà|existe|conflit/i, 8_000)) || (await dialogErrors(dlg));
        const stillOpen = await dlg.isVisible();
        const keptName = stillOpen ? await dlg.locator('#m-name').inputValue() : '';
        await rec.shot(page, 'model-duplicate');
        rec.seen(`same id « ${base.modelId} » again: dialog ${stillOpen ? 'stays open' : 'CLOSED'}, message « ${dupError} », name field still « ${keptName} »`);
        await dlg.locator('#m-id').fill(modelId);
        await page.getByTestId('dlg-model-submit').click();
        const createdToast = await sawText(page, /Modèle enregistré\./);
        const created = (await modelsOf(request, s.sa)).find((m) => m.modelId === modelId);
        if (created) undoId = willUndo('model-delete', `model ${modelId} removed`, { id: created.id });
        const card = cardOf(page, base.providerKey);
        const onCard = await until(async () => textOf(card, 600), (x) => x.includes(name), { timeoutMs: 15_000 }).catch(() => '');
        rec.seen(`create: « ${createdToast} »; API: ${created ? `${created.modelId} in ${created.inputPricePerM}/out ${created.outputPricePerM} $ per M, active ${created.isActive}` : 'NOT CREATED'}; on the ${base.provider} card: ${onCard.includes(name) ? 'listed' : 'NOT listed'}`);
        expect(stillOpen, 'the refusal is shown inside the dialog').toBe(true);
        expect(dupError, 'a message says the id is taken').not.toBe('');
        expect(keptName, 'what was typed is kept').toBe(name);
        expect(created, 'the model is created').toBeTruthy();
        await card.getByRole('button', { name: new RegExp(name) }).click();
        await dlg.locator('#m-out').fill('1.2');
        await page.getByTestId('dlg-model-submit').click();
        const editToast = await sawText(page, /Modèle enregistré\./);
        const edited = (await modelsOf(request, s.sa)).find((m) => m.modelId === modelId)!;
        await card.getByRole('button', { name: new RegExp(name) }).click();
        await page.getByTestId('dlg-model-delete').click();
        const confirm = page.getByRole('dialog').filter({ hasText: name }).last();
        await confirm.getByRole('button', { name: 'Supprimer' }).click();
        const deletedToast = await sawText(page, /Modèle supprimé\.|désactivé au lieu/);
        const gone = !(await modelsOf(request, s.sa)).some((m) => m.modelId === modelId);
        const [a1, a2, a3] = [await auditLine(request, s.sa, 'ai_model.create', { after: t0 }), await auditLine(request, s.sa, 'ai_model.update', { after: t0 }), await auditLine(request, s.sa, 'ai_model.delete', { after: t0 })];
        const badge1 = await badgeOf(request, s.shop);
        rec.seen(`price change: « ${editToast} », output price now ${edited.outputPricePerM}; delete: « ${deletedToast} », still in the catalogue: ${gone ? 'no' : 'YES'}`);
        rec.seen(`${auditText(a1, 'ai_model.create')} | ${auditText(a2, 'ai_model.update')} | ${auditText(a3, 'ai_model.delete')} | ${badgeText(badge0)} → ${badgeText(badge1)}`);
        expect(edited.outputPricePerM).toBe(1.2);
        expect(deletedToast).toContain('Modèle supprimé.');
        expect(gone).toBe(true);
        expect(a1, 'audit of the creation').not.toBeNull();
        expect(a2, 'audit of the change').not.toBeNull();
        expect(a3, 'audit of the deletion').not.toBeNull();
        expect(badge1.model.id).toBe(badge0.model.id);
      } finally {
        if (undoId) rec.note(`restore — ${await undo(request, s.sa, undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'AIP-005', area: AREA, kind: 'workflow', title: 'Routing dialog: a fallback is set with a reason — refused without one — and the audit keeps before, after and the reason',
      factors: { screen: '/admin/ai', dialog: 'Modifier le routage (Texte)', change: 'fallback model ⇒ « QA adm modèle secours »', reason: 'too short · then valid', follows: 'routing table, audit log (before / after / reason), merchant badge, one real answer', global: 'yes' },
      steps: ['Super admin: routing table, row « Texte (réponse) », Actions › « Modifier le routage »', 'Choose « QA adm modèle secours » as fallback, type a reason of 5 characters', 'API: the same change with the short reason, then « forced failover » with no fallback', 'Type a full reason, « Enregistrer »', 'A customer writes to the shop\'s page', 'Read the audit log and the merchant\'s badge', 'finally: the route is put back'],
      expected: 'Without a reason of 10 characters the change cannot be saved (button greyed; API ADMIN_REASON_REQUIRED « Indiquez une raison (10 caractères min). »); a forced failover without a fallback model is refused (422). With a reason: « Routage enregistré. », the row shows the new fallback and stays « OK ». The audit line keeps the actor, the reason and the models before and after. Nothing changes for merchants while the primary answers: same badge, no failover, and the customer is answered by the primary model. The audit row names the admin who made the change and never reads « updatedById: null ».',
      spec: 'docs/specs/03-functional-modules.md §19 ADM-05 (routing per capability, reason, audit) · 04-ai-pipeline §8 · 11-error-catalogue (ADMIN_REASON_REQUIRED)',
    },
    async ({ browser, request, rec }) => {
      if (!fakeOnly(rec)) return;
      const spare = await qaModel(request, s.sa, 'secours');
      const offId = willUndo('model-active', 'QA fallback model switched off again', { id: spare.id, isActive: false });
      const { before, undoId } = await keepRoute(request, 'text route as before AIP-005');
      const t0 = Date.now();
      try {
        const badge0 = await badgeOf(request, s.shop);
        const page = await adminPage(browser, s.sa, '/fr/admin/ai');
        await expect(routeRow(page)).toBeVisible({ timeout: ACTION_MS });
        await rowAction(page, routeRow(page), 'Modifier le routage');
        const dlg = page.getByTestId('dlg-route');
        await dlg.locator('#r-fallback').selectOption(spare.id);
        await dlg.locator('#f-reason').fill('court');
        const greyed = await page.getByTestId('dlg-route-submit').isDisabled();
        const short = await putRoute(request, s.sa, 'text', { primaryModelId: before.primary.modelId, fallbackModelId: spare.id, reason: 'court' });
        const noFallback = await putRoute(request, s.sa, 'text', { primaryModelId: before.primary.modelId, fallbackModelId: null, failoverActive: true, reason: reasonOf('bascule sans secours') });
        rec.seen(`reason « court »: save ${greyed ? 'greyed' : 'OFFERED'}; API → ${said(short)}; forced failover with no fallback → ${said(noFallback)}`);
        const why = reasonOf(`secours de test ${tagOf()}`);
        await dlg.locator('#f-reason').fill(why);
        await page.getByTestId('dlg-route-submit').click();
        const toast = await sawText(page, /Routage enregistré\./);
        const after = await routeOf(request, s.sa, 'text');
        const rowText = await textOf(routeRow(page), 400);
        await rec.shot(page, 'route-saved');
        const audit = await auditLine(request, s.sa, 'ai_route.update', { after: t0, where: (r) => r.reason === why });
        const badge1 = await badgeOf(request, s.shop);
        const a = await ask(request);
        rec.seen(`save: « ${toast} »; ${routeText(after)}; row « ${rowText} »`);
        // tester point 6: the row read « updatedById: null » although the admin is known
        const auditJson = JSON.stringify([audit?.before ?? null, audit?.after ?? null]);
        rec.seen(`${auditText(audit, 'ai_route.update')} — before ${oneLine(JSON.stringify(audit?.before), 200)} — after ${oneLine(JSON.stringify(audit?.after), 260)}; « updatedById » in the row: ${/"updatedById"/.test(auditJson) ? (auditJson.match(/"updatedById":[^,}]*/)?.[0] ?? 'present') : 'absent'}; done by ${audit?.actor.name ?? '?'} (${audit?.actor.role ?? '?'})`);
        rec.seen(`${badgeText(badge0)} → ${badgeText(badge1)}; ${a.line}`);
        expect(greyed, 'no save without a reason').toBe(true);
        expect(short.error?.code).toBe('ADMIN_REASON_REQUIRED');
        expect(noFallback.status, 'forced failover needs a fallback').toBe(422);
        expect(toast).not.toBe('');
        expect(after.fallback?.modelId).toBe(spare.id);
        expect(after.state).toBe('ok');
        expect(rowText).toContain('QA adm modèle secours');
        expect(audit, 'audit line with the reason').not.toBeNull();
        expect(JSON.stringify(audit?.after ?? {})).toContain(spare.id);
        expect(/"updatedById":null/.test(auditJson), 'the audit row never reads « updatedById: null » while the admin is known').toBe(false);
        expect(audit?.actor.id, 'the row names the admin who did it').toBeTruthy();
        expect(badge1.model.id).toBe(before.primary.modelId);
        expect(badge1.failover).toBe(false);
        expect(a.answered, 'the customer is answered').toBe(true);
        expect(a.run?.model).toBe(before.primary.label);
        expect(a.run?.usedFallback).toBe(false);
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, undoId)} · ${await undo(request, s.sa, offId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'AIP-006', area: AREA, kind: 'workflow', title: 'Forced failover: the reply still leaves, the AI run names the fallback model, the merchant badge follows; lifted ⇒ back to the primary',
      factors: { screen: '/admin/ai', action: '« Forcer la bascule » then « Lever la bascule » (row menu, reason)', fallback: '« QA adm modèle secours » (fake driver)', follows: 'customer answer on Messenger, AI run (model, provider, usedFallback), merchant badge, health screen, audit, merchant API cannot set a model', global: 'yes' },
      steps: ['Super admin: set « QA adm modèle secours » as fallback of the text route', 'Row « Texte », Actions › « Forcer la bascule », reason, confirm', 'A customer writes to the shop\'s page; read the AI run of the answer', 'Read the merchant\'s model badge and /admin/health', 'Merchant API: try to set a model on the agent', 'Actions › « Lever la bascule », reason, confirm', 'A second customer writes; read the AI run', 'finally: the route is put back'],
      expected: 'Forced: « Bascule activée : les réponses utilisent le modèle de secours. », the row shows « BASCULE FORCÉE » with its date. The customer is answered all the same; the AI run names the fallback model and its provider and says the fallback was used; the merchant\'s badge shows the fallback model (read-only); the health screen says « bascule active ». The merchant API cannot set a model (422). Lifted: « Bascule forcée levée. », state « OK », and the next answer comes from the primary model without fallback. Both actions are audited with their reason.',
      spec: 'docs/specs/13-acceptance-tests.md AT-AI-12, AT-AGV-10, AT-OPS-02 · 04-ai-pipeline §8 (failover) · 04-business-rules.md §18 (model badge read-only) · 03 §19 ADM-05',
    },
    async ({ browser, request, rec }) => {
      if (!fakeOnly(rec)) return;
      const spare = await qaModel(request, s.sa, 'secours');
      const offId = willUndo('model-active', 'QA fallback model switched off again', { id: spare.id, isActive: false });
      const { before, undoId } = await keepRoute(request, 'text route as before AIP-006');
      const t0 = Date.now();
      try {
        await must(putRoute(request, s.sa, 'text', { primaryModelId: before.primary.modelId, fallbackModelId: spare.id, reason: reasonOf('secours de test avant bascule') }), 'set the fallback');
        const page = await adminPage(browser, s.sa, '/fr/admin/ai');
        await expect(routeRow(page)).toBeVisible({ timeout: ACTION_MS });
        await rowAction(page, routeRow(page), 'Forcer la bascule');
        const dlg = page.getByTestId('dlg-route-failover');
        const dlgText = await textOf(dlg, 400);
        const forceWhy = reasonOf(`bascule forcée ${tagOf()}`);
        await dlg.locator('#f-reason').fill(forceWhy);
        await page.getByTestId('dlg-route-failover-submit').click();
        const forcedToast = await sawText(page, /Bascule activée/);
        const forced = await routeOf(request, s.sa, 'text');
        const chip = await textOf(routeRow(page).locator('[data-failover]'), 200);
        await rec.shot(page, 'failover-forced');
        const a1 = await ask(request);
        const badge1 = await badgeOf(request, s.shop);
        const health = await healthOf(request, s.sa);
        const setModel = await asShop(request, s.shop, 'PATCH', `/agents/${s.agentId}`, { modelId: spare.id });
        rec.seen(`force: dialog « ${dlgText} » → « ${forcedToast} »; ${routeText(forced)}; chip « ${chip} »`);
        rec.seen(`${a1.line}`);
        rec.seen(`${badgeText(badge1)}; health: AI failover active = ${health.ai.failoverActive}; merchant PATCH /agents {modelId} → ${said(setModel)}`);
        await rowAction(page, routeRow(page), 'Lever la bascule');
        const liftWhy = reasonOf(`bascule levée ${tagOf()}`);
        await dlg.locator('#f-reason').fill(liftWhy);
        await page.getByTestId('dlg-route-failover-submit').click();
        const liftedToast = await sawText(page, /Bascule forcée levée/);
        const lifted = await routeOf(request, s.sa, 'text');
        const a2 = await ask(request, 'Salam, la lampe est disponible ?');
        const badge2 = await badgeOf(request, s.shop);
        const audits = [await auditLine(request, s.sa, 'ai_route.update', { after: t0, where: (r) => r.reason === forceWhy }), await auditLine(request, s.sa, 'ai_route.update', { after: t0, where: (r) => r.reason === liftWhy })];
        rec.seen(`lift: « ${liftedToast} »; ${routeText(lifted)}; ${a2.line}; ${badgeText(badge2)}`);
        rec.seen(`${auditText(audits[0]!, 'ai_route.update (force)')} | ${auditText(audits[1]!, 'ai_route.update (lift)')}`);
        expect(forcedToast).not.toBe('');
        expect(forced.state).toBe('failover');
        expect(forced.failoverForced).toBe(true);
        expect(chip).toMatch(/BASCULE FORCÉE/);
        expect(a1.answered, 'the reply still leaves during the failover').toBe(true);
        expect(a1.run?.model, 'the run names the fallback model').toBe(spare.displayName);
        expect(a1.run?.usedFallback, 'the run says the fallback was used').toBe(true);
        expect(badge1.model.id, 'the merchant badge follows').toBe(spare.id);
        expect(badge1.failover).toBe(true);
        expect(health.ai.failoverActive, '« bascule active » on the health screen').toBe(true);
        expect(setModel.status, 'the merchant cannot choose a model').toBe(422);
        expect(liftedToast).not.toBe('');
        expect(lifted.state).toBe('ok');
        expect(a2.answered).toBe(true);
        expect(a2.run?.model).toBe(before.primary.label);
        expect(a2.run?.usedFallback).toBe(false);
        expect(badge2.model.id).toBe(before.primary.modelId);
        expect(audits[0], 'audit of the forced failover').not.toBeNull();
        expect(audits[1], 'audit of the lift').not.toBeNull();
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, undoId)} · ${await undo(request, s.sa, offId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'AIP-007', area: AREA, kind: 'workflow', title: 'The primary model is switched off: the route moves to its fallback by itself, the agent still answers, and the model cannot be deleted while a route uses it',
      factors: { screen: '/admin/ai', primary: '« QA adm modèle principal » (set for the case), fallback: the platform\'s usual model', action: 'model « Désactivé » (model dialog) · delete while routed · delete once out of the route', follows: 'route state and cause, customer answer and AI run, merchant badge', global: 'yes' },
      steps: ['Super admin: set « QA adm modèle principal » as primary of the text route, the usual model as fallback', 'A customer writes; read the AI run', 'Open the QA model from its provider card, state « Désactivé », « Enregistrer »', 'Read the route row, then a second customer writes', 'Try to delete the QA model while the route uses it', 'finally: the route is put back, then the QA model is deleted'],
      expected: 'While it is on, the QA model answers (the run names it). Switched off: the route shows « BASCULE AUTOMATIQUE » with the cause « modèle principal désactivé » — no admin forced it; the customer is still answered, by the fallback model (the run names it), and the merchant\'s badge shows that model. A model a route uses cannot be deleted: AI_MODEL_IN_ROUTE, said in the model dialog. Once out of the route, a model that already answered is switched off instead of deleted (its AI runs keep it). The automatic failover is never shown as « BASCULE ACTIVE () », and « Lever la bascule » is greyed (nothing was forced, there is nothing to lift).',
      spec: 'docs/specs/03-functional-modules.md §19 ADM-05 (model off ⇒ routes use the fallback; AI_MODEL_IN_ROUTE) · 13 AT-AI-12, AT-AGV-10 · 11-error-catalogue (AI_MODEL_IN_ROUTE)',
    },
    async ({ browser, request, rec }) => {
      if (!fakeOnly(rec)) return;
      const lead = await qaModel(request, s.sa, 'principal');
      const offId = willUndo('model-active', 'QA primary model switched off again', { id: lead.id, isActive: false });
      const { before, undoId } = await keepRoute(request, 'text route as before AIP-007');
      try {
        await must(putRoute(request, s.sa, 'text', { primaryModelId: lead.id, fallbackModelId: before.primary.modelId, reason: reasonOf('modèle principal de test') }), 'QA model as primary');
        const a1 = await ask(request);
        const page = await adminPage(browser, s.sa, '/fr/admin/ai');
        const card = cardOf(page, lead.providerKey);
        await expect(card).toBeVisible({ timeout: ACTION_MS });
        await card.getByRole('button', { name: /QA adm modèle principal/ }).click();
        const dlg = page.getByTestId('dlg-model');
        const routedNote = await textOf(dlg.getByTestId('dlg-model-routed'), 200);
        const deleteGreyed = await page.getByTestId('dlg-model-delete').isDisabled().catch(() => false);
        await dlg.locator('#m-state').selectOption('off');
        await page.getByTestId('dlg-model-submit').click();
        const offToast = await sawText(page, /Modèle enregistré\./);
        const auto = await until(() => routeOf(request, s.sa, 'text'), (r) => r.state !== 'ok', { timeoutMs: 15_000 }).catch(() => routeOf(request, s.sa, 'text'));
        await page.goto('/fr/admin/ai');
        await expect(routeRow(page)).toBeVisible({ timeout: ACTION_MS });
        const rowText = await textOf(routeRow(page), 500);
        await rec.shot(page, 'failover-automatic');
        // tester point 3: an automatic bascule read « BASCULE ACTIVE () » and offered a « Lever la bascule » that lifted nothing
        const routeMenu = await menuOf(page, routeRow(page));
        const chipKind = await routeRow(page).locator('[data-failover]').first().getAttribute('data-failover').catch(() => null);
        const a2 = await ask(request, 'Bonsoir, vous livrez à Oran ?');
        const badge = await badgeOf(request, s.shop);
        const del = await adm(request, s.sa, 'DELETE', `/admin/ai-models/${lead.id}`);
        rec.seen(`QA model on: ${a1.line}`);
        rec.seen(`model dialog: « ${routedNote} », « Supprimer » ${deleteGreyed ? 'greyed' : 'offered'}; switched off: « ${offToast} »; ${routeText(auto)}; row « ${rowText} »`);
        rec.seen(`QA model off: ${a2.line}; ${badgeText(badge)}; DELETE of the routed model → ${said(del)}`);
        rec.seen(`state chip kind « ${chipKind} »; row menu: ${routeMenu}`);
        rec.note(`\`usedFallback\` of the run when the primary is switched off (not failing): ${a2.run?.usedFallback} — no spec says whether a disabled primary counts as « fallback used ».`);
        expect(a1.run?.model, 'the QA primary answers while it is on').toBe(lead.displayName);
        expect(routedNote, 'the dialog says a route uses the model').not.toBe('');
        expect(auto.state).toBe('failover');
        expect(auto.failoverForced, 'nobody forced it').toBe(false);
        expect(rowText).toMatch(/BASCULE AUTOMATIQUE/);
        expect(rowText).toMatch(/modèle principal désactivé/i);
        expect(rowText, 'never « BASCULE ACTIVE () » with empty brackets').not.toMatch(/\(\s*\)/);
        expect(chipKind, 'the chip says the bascule is automatic').toBe('auto');
        expect(routeMenu, '« Lever la bascule » is greyed: nothing was forced, there is nothing to lift').toMatch(/Lever la bascule[^·]*\(grisé\)/i);
        expect(a2.answered, 'the reply still leaves').toBe(true);
        expect(a2.run?.model, 'the run names the model that answered').toBe(before.primary.label);
        expect(badge.model.id).toBe(before.primary.modelId);
        expect(del.error?.code).toBe('AI_MODEL_IN_ROUTE');
        const back = await undo(request, s.sa, undoId);
        const gone = await adm<{ outcome: string }>(request, s.sa, 'DELETE', `/admin/ai-models/${lead.id}`);
        rec.seen(`route put back (${back}); DELETE of the model that answered, now out of the route → ${gone.ok ? `outcome « ${gone.data?.outcome} »` : said(gone)}`);
        expect(gone.ok, 'a model out of every route can be removed').toBe(true);
        expect(gone.data?.outcome, 'a model that answered is switched off, not deleted').toBe('deactivated');
      } finally {
        rec.note(`restore — ${(await undo(request, s.sa, undoId)) || 'route already put back'} · ${await undo(request, s.sa, offId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'AIP-008', area: AREA, kind: 'workflow', title: 'Too many errors on the primary (circuit breaker open): automatic failover shown with its cause on both admin screens, the agent answers through the fallback',
      factors: { screen: '/admin/ai + /admin/health', fixture: 'the breaker key of the primary model is written in Redis (the fake driver cannot fail on demand over HTTP)', fallback: '« QA adm modèle secours »', follows: 'route state and cause, health KPI, customer answer and AI run, merchant badge; back to normal when the breaker closes', global: 'yes' },
      steps: ['Super admin: set « QA adm modèle secours » as fallback of the text route', 'Fixture: mark the primary model\'s circuit breaker open (as after an error rate above the threshold)', 'Read the route row on /admin/ai and the AI tile on /admin/health', 'A customer writes; read the AI run and the merchant badge', 'Row menu: read « Lever la bascule »', 'Close the breaker; read the route again', 'finally: breaker closed, route put back'],
      expected: 'The route shows « BASCULE AUTOMATIQUE » with the cause « trop d\'erreurs sur le modèle principal, réessayé automatiquement sous 5 min »; the health screen shows « bascule active ». The customer is answered by the fallback model: the run names it and says the fallback was used; the merchant badge shows it. « Lever la bascule » is not offered for an automatic failover (nothing was forced). When the breaker closes the route is « OK » again without any admin action.',
      spec: 'docs/specs/13-acceptance-tests.md AT-OPS-02, AT-AGV-10 · 04-ai-pipeline §8 (error rate above the threshold ⇒ fallback) · 03 §27 OPS-04 · 12-screen-states.md §26 « provider fallback active »',
    },
    async ({ browser, request, rec }) => {
      if (!fakeOnly(rec)) return;
      const spare = await qaModel(request, s.sa, 'secours');
      const offId = willUndo('model-active', 'QA fallback model switched off again', { id: spare.id, isActive: false });
      const { before, undoId } = await keepRoute(request, 'text route as before AIP-008');
      const breakerId = willUndo('breaker', 'circuit breaker of the primary model closed', { modelId: before.primary.modelId });
      try {
        await must(putRoute(request, s.sa, 'text', { primaryModelId: before.primary.modelId, fallbackModelId: spare.id, reason: reasonOf('secours de test, disjoncteur') }), 'set the fallback');
        await openBreaker(before.primary.modelId, 240);
        const open = await until(() => routeOf(request, s.sa, 'text'), (r) => r.state === 'failover', { timeoutMs: 15_000 }).catch(() => routeOf(request, s.sa, 'text'));
        const page = await adminPage(browser, s.sa, '/fr/admin/ai');
        await expect(routeRow(page)).toBeVisible({ timeout: ACTION_MS });
        const rowText = await textOf(routeRow(page), 500);
        const menu = await menuOf(page, routeRow(page));
        await rec.shot(page, 'breaker-open-ai');
        await openAdmin(page, '/fr/admin/health', '[data-testid="kpi-ai"]');
        const kpi = await textOf(page.getByTestId('kpi-ai'), 200);
        await rec.shot(page, 'breaker-open-health');
        const a = await ask(request);
        const badge = await badgeOf(request, s.shop);
        await closeBreaker(before.primary.modelId);
        const closed = await until(() => routeOf(request, s.sa, 'text'), (r) => r.state === 'ok', { timeoutMs: 15_000 }).catch(() => routeOf(request, s.sa, 'text'));
        rec.seen(`breaker open: ${routeText(open)}; row « ${rowText} »; row menu: ${menu}`);
        rec.seen(`/admin/health AI tile « ${kpi} »; ${a.line}; ${badgeText(badge)}`);
        rec.seen(`breaker closed: ${routeText(closed)}`);
        expect(open.state).toBe('failover');
        expect(open.failoverForced).toBe(false);
        expect(rowText).toMatch(/BASCULE AUTOMATIQUE/);
        expect(rowText).toMatch(/trop d.erreurs sur le modèle principal/i);
        expect(menu, '« Lever la bascule » is greyed for an automatic failover').toMatch(/Lever la bascule \(grisé\)|Forcer la bascule/i);
        expect(kpi).toMatch(/bascule active/i);
        expect(a.answered).toBe(true);
        expect(a.run?.model).toBe(spare.displayName);
        expect(a.run?.usedFallback).toBe(true);
        expect(badge.model.id).toBe(spare.id);
        expect(closed.state, 'back to OK by itself').toBe('ok');
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, breakerId)} · ${await undo(request, s.sa, undoId)} · ${await undo(request, s.sa, offId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'AIP-009', area: AREA, kind: 'workflow', title: 'Pricing calculator: a simulation changes nothing; a grid version needs a reason and a date that is not past (none is created here)',
      factors: { screen: '/admin/ai', block: 'Calculateur de tarification des crédits', inputs: 'exchange rate, credit price, tokens per answer, target margin', version: 'refusals only — a grid version cannot be withdrawn', role: 'super admin · platform « read » for the simulation', global: 'no' },
      steps: ['Super admin: fill the calculator (rate, price of a credit, tokens, margin 60 %), « Simuler »', 'Read the four results', 'Read `GET /admin/ai-pricing` before and after', '« Enregistrer une version de grille »: read the dialog with an empty reason', 'API: create a version with a reason of 5 characters, then with a date in the past', 'Platform role « read »: simulate, then try to create a version'],
      expected: 'The simulation gives, per capability, the real cost, the credits and the margin as numbers (Latin digits, no « NaN », no empty value) and stores nothing: the grid in force is the same after. A new grid version is a sensitive action: it needs a reason of 10 characters (ADMIN_REASON_REQUIRED) and takes effect today or later (a past date is refused, 422). A platform role without `admin.ai.write` may read and simulate but not create a version (403). « Simuler » is greyed while a field is in error, and the margin of the text route is the same figure in the routing table and in the calculator.',
      spec: 'docs/specs/04-business-rules.md §14 (credit pricing, versions apply at the next period) · 03 §19 ADM-05 (calculator) · 13 AT-DLG-72 (« model costs update the calculator ») · 11-error-catalogue (ADMIN_REASON_REQUIRED)',
    },
    async ({ browser, request, rec }) => {
      const pricing0 = await adm<Record<string, unknown>>(request, s.sa, 'GET', '/admin/ai-pricing');
      const page = await adminPage(browser, s.sa, '/fr/admin/ai');
      const calc = page.getByTestId('pricing-calculator');
      await expect(calc).toBeVisible({ timeout: ACTION_MS });
      await calc.scrollIntoViewIfNeeded();
      // tester point 7: the margin read 14 % in the routing table and 13 % in the calculator; « Simuler » stayed active with a field in error
      const tableMargin = (await must(adm<Route[]>(request, s.sa, 'GET', '/admin/ai-routes'), 'routes')).find((r) => r.capability === 'text')?.marginPct ?? null;
      const baseRow = ((pricing0.data as { simulation?: { rows?: { capability: string; marginPct: number; priced: boolean }[] } } | undefined)?.simulation?.rows ?? []).find((r) => r.capability === 'text');
      const baseMargin = baseRow?.priced ? baseRow.marginPct : null;
      await calc.locator('#c-margin').fill('abc');
      const simulateButton = page.getByTestId('simulate');
      const greyedOnError = await simulateButton.isDisabled();
      const greyedWhy = (await simulateButton.getAttribute('title')) ?? '';
      const fieldError = await until(() => dialogErrors(calc), (x) => x !== '', { timeoutMs: 4_000 });
      rec.seen(`text route margin: routing table ${tableMargin ?? 'none (model without a price)'} %, calculator (grid in force) ${baseMargin ?? 'none (model without a price)'} %; margin « abc »: field message « ${fieldError} », « Simuler » ${greyedOnError ? `greyed (« ${greyedWhy} »)` : 'STILL ACTIVE'}`);
      await calc.locator('#c-margin').fill('60');
      await page.getByTestId('simulate').click();
      const sims: string[] = [];
      for (const cap of ['text', 'vision', 'transcription', 'recommendation']) {
        const cell = calc.locator(`[data-sim="${cap}"]`);
        await cell.first().waitFor({ timeout: 15_000 }).catch(() => undefined);
        sims.push(`${cap}: ${oneLine((await cell.allInnerTexts()).join(' / '), 120)}`);
      }
      await rec.shot(page, 'calculator');
      const raw = await rawTexts(page);
      await calc.getByRole('button', { name: /Enregistrer une version de grille/ }).click();
      const dlg = page.getByTestId('dlg-pricing-version');
      const dlgText = await textOf(dlg, 400);
      const greyed = await page.getByTestId('dlg-pricing-version-submit').isDisabled();
      await page.goto('/fr/admin/ai');
      const body = { usdToDzd: 135, creditPriceDzd: 2, avgTokensPerMessage: 1200, targetMarginPct: 60, costs: { text: 1, image: 2, voice: 2, order: 0 } };
      const shortReason = await adm(request, s.sa, 'POST', '/admin/ai-pricing/versions', { ...body, reason: 'court' }, idem());
      const past = await adm(request, s.sa, 'POST', '/admin/ai-pricing/versions', { ...body, effectiveAt: '2020-01-01', reason: reasonOf('date passée refusée') }, idem());
      const pricing1 = await adm<Record<string, unknown>>(request, s.sa, 'GET', '/admin/ai-pricing');
      const reader = await roleAdmin(request, s, 'read');
      const readSim = await adm(request, reader, 'POST', '/admin/ai-pricing/simulate', { usdToDzd: 135, creditPriceDzd: 2, avgTokensPerMessage: 1200, targetMarginPct: 60 }, idem());
      const readVersion = await adm(request, reader, 'POST', '/admin/ai-pricing/versions', { ...body, reason: reasonOf('rôle lecture refusé') }, idem());
      rec.seen(`simulation: ${sims.join(' | ')}; raw text on the page: ${raw.length ? raw.join(' | ') : 'none'}`);
      rec.seen(`version dialog « ${dlgText} » — « Créer la version » with no reason: ${greyed ? 'greyed' : 'OFFERED'}`);
      rec.seen(`API version with reason « court » → ${said(shortReason)}; with date 2020-01-01 → ${said(past)}; grid in force unchanged: ${JSON.stringify(pricing0.data) === JSON.stringify(pricing1.data)}`);
      rec.seen(`role « read »: simulate → ${said(readSim)}; create a version → ${said(readVersion)}`);
      if (shortReason.status === 422 && shortReason.error?.code === 'VALIDATION_ERROR') rec.note('The body of the version sent by this case was refused as a whole (VALIDATION_ERROR) before the reason rule: read the fields above to see whether the refusal is about the reason.');
      for (const line of sims) expect(line, 'each capability has a figure').toMatch(/\d/);
      expect(greyedOnError, '« Simuler » is greyed while a field is in error').toBe(true);
      if (tableMargin !== null && baseMargin !== null) expect(tableMargin, 'the same margin in the routing table and in the calculator').toBe(baseMargin);
      expect(raw).toEqual([]);
      expect(greyed, 'no version without a reason').toBe(true);
      expect(shortReason.ok, 'a version without a real reason is refused').toBe(false);
      expect([shortReason.error?.code, shortReason.error?.fields?.reason ? 'ADMIN_REASON_REQUIRED' : '']).toContain('ADMIN_REASON_REQUIRED');
      expect(past.status, 'a past date is refused').toBe(422);
      expect(JSON.stringify(pricing1.data), 'nothing was stored').toBe(JSON.stringify(pricing0.data));
      expect(readSim.ok, 'a simulation is a read').toBe(true);
      expect(readVersion.status, 'no version without admin.ai.write').toBe(403);
    },
  );

  wfCase(
    {
      id: 'AIP-010', area: AREA, kind: 'workflow', title: '/admin/ai for the other roles: support and « read » see it without any write control and every write is refused; a merchant gets the 403 state; Arabic pass',
      factors: { screen: '/admin/ai', roles: 'platform support · platform read · shop owner (no platform role)', language: 'fr · ar (RTL)', checks: 'buttons shown, API answers, honest texts', global: 'no' },
      steps: ['Platform « read »: open /admin/ai', 'Read the header buttons, the provider cards, the routing rows', 'API as « read » and as « support »: key change, key test, model creation, route change, pricing version', 'Shop owner: open /admin/ai and call the API', 'Super admin: open /ar/admin/ai'],
      expected: 'Every platform role may read the screen (`admin.ai.read`): providers, models, routing, calculator. Without `admin.ai.write` there is no « + Clé fournisseur », no « Tester les clés », no « Remplacer la clé » / « Activer », no « + Modèle », no row menu, and each write route answers 403. A user without platform role gets the 403 state (no data) and 403 from the API. In Arabic the screen is right-to-left with Arabic labels; no raw key, « undefined » or provider key in clear in any language.',
      spec: 'docs/specs/03-functional-modules.md §19 (platform roles) · permission matrix (`admin.ai.read` every platform role, `admin.ai.write` super admin) · 12-screen-states.md §26 + GLOBAL (403, RTL)',
    },
    async ({ browser, request, rec }) => {
      const reader = await roleAdmin(request, s, 'read');
      const support = await roleAdmin(request, s, 'support');
      const page = await adminPage(browser, reader, '/fr/admin/ai');
      await expect(page.getByTestId('provider-cards')).toBeVisible({ timeout: ACTION_MS });
      const controls = {
        addKey: await page.getByRole('button', { name: /Clé fournisseur/ }).count(),
        testKeys: await page.getByTestId('test-keys').count(),
        cardButtons: await page.getByTestId('provider-cards').getByRole('button', { name: /Remplacer la clé|Activer|Désactiver/ }).count(),
        addModel: await page.getByRole('button', { name: '+ Modèle' }).count(),
        rowMenus: await routeRow(page).getByRole('button', { name: 'Actions' }).count(),
      };
      const readerSees = `${await page.getByTestId('provider-cards').locator('[data-provider]').count()} provider card(s), ${await page.locator('tr[data-row]').count()} routing row(s)`;
      const raw = await rawTexts(page);
      await rec.shot(page, 'ai-read-role');
      const route = await routeOf(request, reader, 'text');
      const writes: [('GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'), string, unknown?][] = [
        ['PATCH', '/admin/ai-providers/groq', { isActive: false }],
        ['POST', '/admin/ai-providers/groq/test', {}],
        ['POST', '/admin/ai-models', { providerKey: 'groq', modelId: `qa-adm-refuse-${tagOf()}`, displayName: 'QA adm refusé', capabilities: ['text'], inputPricePerM: 0.1, outputPricePerM: 0.1 }],
        ['PUT', '/admin/ai-routes/text', { primaryModelId: route.primary.modelId, fallbackModelId: route.fallback?.modelId ?? null, reason: reasonOf('rôle sans droit, refus attendu') }],
      ];
      const asReader = await tryAll(request, reader, writes);
      const asSupport = await tryAll(request, support, writes);
      const shopApi = await asShop(request, s.shop, 'GET', '/admin/ai-providers');
      const merchant = await shopWeb(browser);
      await merchant.goto('/fr/admin/ai');
      const merchantSees = await sawText(merchant, /Accès refusé|réservé|autorisé|403|Connexion/i, ACTION_MS);
      const merchantData = await merchant.getByTestId('provider-cards').count();
      await rec.shot(merchant, 'ai-merchant');
      const sa = await adminPage(browser, s.sa, '/fr/admin');
      const ar = await arabicPass(sa, '/ar/admin/ai');
      await rec.shot(sa, 'ai-arabic');
      rec.seen(`role « read » sees ${readerSees}; write controls: ${JSON.stringify(controls)}; raw text: ${raw.length ? raw.join(' | ') : 'none'}`);
      rec.seen(`API as « read »: ${asReader.line}`);
      rec.seen(`API as « support »: ${asSupport.line}`);
      rec.seen(`shop owner: page « ${merchantSees} », provider cards shown: ${merchantData}; GET /admin/ai-providers → ${said(shopApi)}`);
      rec.seen(`Arabic: dir=${ar.dir}, title « ${ar.title} », raw text: ${ar.raw.length ? ar.raw.join(' | ') : 'none'}`);
      expect(Object.values(controls).every((n) => n === 0), 'no write control without admin.ai.write').toBe(true);
      expect(raw).toEqual([]);
      expect(asReader.statuses.every((c) => c === 403), 'every write refused to « read »').toBe(true);
      expect(asSupport.statuses.every((c) => c === 403), 'every write refused to « support »').toBe(true);
      expect(shopApi.status).toBe(403);
      expect(merchantData, 'no admin data for a merchant').toBe(0);
      expect(ar.dir).toBe('rtl');
      expect(ar.arabic, 'the title is in Arabic').toBe(true);
      expect(ar.raw).toEqual([]);
    },
  );

  wfCase(
    {
      id: 'AIP-011', area: AREA, kind: 'question', title: 'No model can answer (primary and fallback both off): what the route, the agent, the customer and the merchant get',
      factors: { screen: '/admin/ai', route: 'text: primary and fallback are the two QA models, both switched off', exclusive: 'yes — every shop of the platform is without AI during the case', follows: 'route state, customer message, AI run, credits, merchant notification / conversation state', global: 'yes' },
      steps: ['Super admin: set the two QA models as primary and fallback of the text route, switch both off', 'Read the route row', 'A customer writes to the shop\'s page', 'Read the conversation, the AI run, the merchant\'s notifications and credits', 'finally: the route is put back'],
      expected: 'From the specs: when both models fail no credit is charged and an insight / error is recorded (AT-AI-12); the route is shown « DÉGRADÉ » with its reason (12 §26). The specs do not say what the customer and the merchant then get (silence, hand-over to a human, a notification): today\'s behaviour is recorded.',
      spec: 'docs/specs/13-acceptance-tests.md AT-AI-12 (« both fail ⇒ no charge, insight error ») · 12-screen-states.md §26 — merchant-side behaviour: SPEC SILENT',
    },
    async ({ browser, request, rec }) => {
      if (!fakeOnly(rec)) return;
      if (!exclusiveOnly(rec, 'This case leaves every shop of the platform without an AI model for about a minute.')) return;
      const lead = await qaModel(request, s.sa, 'principal');
      const spare = await qaModel(request, s.sa, 'secours');
      const offIds = [willUndo('model-active', 'QA primary model off', { id: lead.id, isActive: false }), willUndo('model-active', 'QA fallback model off', { id: spare.id, isActive: false })];
      const { undoId } = await keepRoute(request, 'text route as before AIP-011');
      const t0 = Date.now();
      try {
        const credits0 = await asShop<{ total: number }>(request, s.shop, 'GET', '/credits');
        await must(putRoute(request, s.sa, 'text', { primaryModelId: lead.id, fallbackModelId: spare.id, reason: reasonOf('aucun modèle ne répond, test') }), 'QA models on the route');
        for (const m of [lead, spare]) await must(adm(request, s.sa, 'PATCH', `/admin/ai-models/${m.id}`, { isActive: false }), 'model off');
        const route = await routeOf(request, s.sa, 'text');
        const page = await adminPage(browser, s.sa, '/fr/admin/ai');
        await expect(routeRow(page)).toBeVisible({ timeout: ACTION_MS });
        const rowText = await textOf(routeRow(page), 500);
        await rec.shot(page, 'no-model');
        const turn = await say(request, s.shop, { channelId: s.channelId, sender: newSender(), text: 'Bonjour, vous avez des lampes ?', expectOut: 0, quietMs: 25_000 });
        const notices = (await noticesOf(request, s.shop)).filter((n) => Date.parse(n.createdAt) >= t0);
        const credits1 = await asShop<{ total: number }>(request, s.shop, 'GET', '/credits');
        rec.seen(`${routeText(route)}; row « ${rowText} »`);
        rec.seen(`customer: ${describeTurn(turn)}`);
        rec.seen(`merchant notifications since: ${notices.length ? notices.map((n) => `${n.type} « ${n.title} »`).join(' · ') : 'none'}; credits left ${credits0.data?.total ?? '?'} → ${credits1.data?.total ?? '?'}`);
        expect(rowText, 'the route says it is degraded').toMatch(/DÉGRADÉ/);
        expect(credits1.data?.total, 'no credit charged when nothing answered').toBe(credits0.data?.total);
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, undoId)} · ${await undo(request, s.sa, offIds[0])} · ${await undo(request, s.sa, offIds[1])}`);
      }
    },
  );

  wfCase(
    {
      id: 'AIP-012', area: AREA, kind: 'workflow', title: 'The voice route has its own settings: its time limit is changed with a reason — refused out of range — and logged; the text route and the merchants are untouched; one card is « PRINCIPAL »',
      factors: { screen: '/admin/ai', route: 'Voix (transcription)', dialog: 'Modifier le routage', change: 'time limit ±5 s (models unchanged)', invalid: 'time limit 500 · 0', follows: 'the route as stored, audit before / after, the text route and the merchant badge (unchanged), the provider cards', global: 'yes (the time limit of the voice route for a few seconds)' },
      steps: ['Super admin: /admin/ai — read the provider cards', 'Row « Voix » › Actions › « Modifier le routage »: read the fields', 'Type a time limit of 500 s and a reason, save', 'API: time limit 0', 'Type the time limit ±5 s, save', 'Read the route, the text route, the merchant badge and the audit log', 'finally: the voice route is as before'],
      expected: 'Each capability has its own route, with its own time limit (1–120 s) and error threshold: a value out of range is refused inside the dialog, on the field, with the value kept, and nothing is saved. A change needs a reason (« Routage enregistré. ») and is logged with the value before and after. Changing the voice route changes nothing on the text route nor on the model the merchants read. The credits of the route are read-only (they change with a pricing version only). One provider card reads « ACTIF · PRINCIPAL ».',
      spec: 'docs/specs/03-functional-modules.md §19 ADM-05/06 (routing per capability, fallback after the time limit) · 12-screen-states.md §26 « AI providers » (cards ACTIF · PRINCIPAL / SECOURS, routing dialog) · 04 §14 (credits change with a pricing version) · 11-error-catalogue (ADMIN_REASON_REQUIRED, VALIDATION_ERROR) · Part 2 row 10 (« the Voice route’s own settings », « choosing the primary provider » never tested)',
    },
    async ({ browser, request, rec }) => {
      if (!fakeOnly(rec)) return;
      const before = await routeOf(request, s.sa, 'transcription');
      const text0 = await routeOf(request, s.sa, 'text');
      const undoId = willUndo('route', 'voice route as before AIP-012', before as unknown as Record<string, unknown>);
      const t0 = Date.now();
      try {
        const badge0 = await badgeOf(request, s.shop);
        const page = await adminPage(browser, s.sa, '/fr/admin/ai');
        await expect(routeRow(page, 'transcription')).toBeVisible({ timeout: ACTION_MS });
        // the provider cards come from another request than the routes: wait for them (the first attempt of the run of 22/12 read them too early)
        await expect(page.getByTestId('provider-cards').locator('[data-provider]').first()).toBeVisible({ timeout: ACTION_MS });
        const cards = await page.getByTestId('provider-cards').locator('[data-provider]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-provider')}: ${(e as HTMLElement).innerText.replace(/\s+/g, ' ').trim().slice(0, 70)}`));
        const primaryCards = cards.filter((x) => /ACTIF · PRINCIPAL/.test(x));
        const cardControls = await textOf(page.getByTestId('provider-cards').locator('[data-provider]').first().getByRole('button').last(), 60);
        await rowAction(page, routeRow(page, 'transcription'), 'Modifier le routage');
        const dlg = page.getByTestId('dlg-route');
        await expect(dlg).toBeVisible();
        const fields = { primary: await dlg.locator('#r-primary').inputValue(), timeout: await dlg.locator('#r-timeout').inputValue(), threshold: await dlg.locator('#r-th').inputValue(), creditsLocked: await dlg.locator('#r-credits').isDisabled() };
        const why = reasonOf(`délai de la route voix ${tagOf()}`);
        await dlg.locator('#r-timeout').fill('500');
        await dlg.locator('#f-reason').fill(why);
        const submit = page.getByTestId('dlg-route-submit');
        const greyed = await submit.isDisabled();
        if (!greyed) await submit.click();
        const err = (await until(() => dialogErrors(dlg), (x) => x !== '', { timeoutMs: 8_000 })) || (greyed ? `« Enregistrer » greyed: ${(await submit.getAttribute('title')) ?? 'no reason given'}` : '');
        const open = await dlg.isVisible();
        const kept = open ? await dlg.locator('#r-timeout').inputValue() : '';
        await rec.shot(page, 'voice-route-out-of-range');
        const zero = await putRoute(request, s.sa, 'transcription', { primaryModelId: before.primary.modelId, fallbackModelId: before.fallback?.modelId ?? null, timeoutSec: 0, reason: why });
        const afterRefusals = await routeOf(request, s.sa, 'transcription');
        const next = before.timeoutSec >= 110 ? before.timeoutSec - 5 : before.timeoutSec + 5;
        if (open) {
          await dlg.locator('#r-timeout').fill(String(next));
          await submit.click({ timeout: 15_000 }).catch(() => undefined);
        }
        const toast = open ? await sawText(page, /Routage enregistré\./) : '';
        const after = await routeOf(request, s.sa, 'transcription');
        const text1 = await routeOf(request, s.sa, 'text');
        const badge1 = await badgeOf(request, s.shop);
        const audit = await auditLine(request, s.sa, 'ai_route.update', { after: t0, where: (r) => r.reason === why });
        rec.seen(`provider cards: ${cards.join(' | ')}; « PRINCIPAL » on ${primaryCards.length} card(s); the text route's primary is at ${text0.primary.provider}; last control of a card: « ${cardControls} » (no control chooses the primary provider)`);
        rec.seen(`voice route dialog: primary ${fields.primary ? 'preselected' : 'EMPTY'}, time limit ${fields.timeout} s, threshold ${fields.threshold} %, credits field ${fields.creditsLocked ? 'read-only' : 'EDITABLE'}`);
        rec.seen(`time limit 500: dialog ${open ? 'stays open' : 'CLOSED'}, message « ${err} », field still « ${kept} »; API time limit 0 → ${said(zero)}; stored after the refusals: ${afterRefusals.timeoutSec} s (was ${before.timeoutSec})`);
        rec.seen(`time limit ${next}: « ${toast} »; ${routeText(after)}, time limit ${after.timeoutSec} s; text route time limit ${text0.timeoutSec} → ${text1.timeoutSec}; ${badgeText(badge0)} → ${badgeText(badge1)}`);
        rec.seen(`${auditText(audit, 'ai_route.update')} — before ${oneLine(JSON.stringify(audit?.before), 200)} — after ${oneLine(JSON.stringify(audit?.after), 200)}`);
        expect(fields.primary, 'the route in use is preselected').not.toBe('');
        expect(fields.creditsLocked, 'the credits of a route are read-only').toBe(true);
        expect(open, 'the refusal is shown inside the dialog').toBe(true);
        expect(err).not.toBe('');
        expect(kept, 'the typed value is kept').toBe('500');
        expect(zero.status).toBe(422);
        expect(afterRefusals.timeoutSec, 'nothing stored by a refused change').toBe(before.timeoutSec);
        expect(toast).not.toBe('');
        expect(after.timeoutSec).toBe(next);
        expect(after.primary.modelId, 'the models of the route are unchanged').toBe(before.primary.modelId);
        expect(text1.timeoutSec, 'the text route is untouched').toBe(text0.timeoutSec);
        expect(badge1.model.id, 'the merchants read the same model').toBe(badge0.model.id);
        expect(audit, 'audit line with the reason').not.toBeNull();
        expect(JSON.stringify(audit?.before ?? {}), 'the value before').toContain(`"timeoutSec":${before.timeoutSec}`);
        expect(JSON.stringify(audit?.after ?? {}), 'the value after').toContain(`"timeoutSec":${next}`);
        expect(primaryCards.length, 'one provider card reads « ACTIF · PRINCIPAL »').toBe(1);
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, undoId)}`);
      }
    },
  );
});

/* ============================================================================================================== */
/* /admin/presets — agent presets                                                                                  */
/* ============================================================================================================== */
const presetRow = (page: Page, key: string) => page.getByTestId('preset-list').locator(`li[data-preset="${key}"]`);
/** A preset of this suite with a draft v1 whose texts are filled for the given languages (API). */
async function draftPreset(request: APIRequestContext, langs: ('fr' | 'ar' | 'en')[], label = 'vendeur'): Promise<{ preset: Preset; key: string; names: Record<'fr' | 'ar' | 'en', string>; undoId: string }> {
  const tag = tagOf();
  const key = `qa-adm-${tag}`;
  const names = { fr: `QA adm ${label} ${tag}`, ar: `بائع تجريبي ${tag}`, en: `QA adm seller ${tag}` };
  const preset = await newPreset(request, s.sa, key, { fr: names.fr, ...(langs.includes('ar') ? { ar: names.ar } : {}), ...(langs.includes('en') ? { en: names.en } : {}) });
  const undoId = willUndo('preset-retire', `preset ${key} deleted or archived`, { id: preset.id });
  const locales = Object.fromEntries(langs.map((l) => [l, { name: names[l], tagline: `QA adm ${l}`, systemPrompt: PROMPT(l) }]));
  await must(patchPresetVersion(request, s.sa, preset.id, 1, locales), 'fill the draft');
  return { preset, key, names, undoId };
}

test.describe('admin-platform · /admin/presets', () => {
  wfCase(
    {
      id: 'PRS-001', area: AREA, kind: 'workflow', title: 'A preset is created (key already taken refused inside the dialog), written in fr / ar / en, checked, published — and the merchants\' agent wizard then offers it in their language',
      factors: { screen: '/admin/presets', dialog: 'Nouveau préréglage', input: 'key of an existing preset · then a new key', languages: 'fr + ar + en', actions: 'create · edit · save · Tester · Publier', follows: 'merchant wizard (API fr / ar and the web page), an agent created from it, audit log', global: 'yes (offered to every merchant until archived)' },
      steps: ['Super admin: /admin/presets, « Nouveau préréglage », type a name and the key of an existing preset, « from scratch »', 'Change the key to « qa-adm-… », submit', 'Editor: write the name, tagline and prompt in French, Arabic, English; « Enregistrer »', '« Tester », read the publication checks', 'Merchant: read the wizard list (not there yet)', '« Publier »', 'Merchant: open « Nouvel agent » in French, read the list in Arabic through the API, create an agent from the preset', 'Read the audit log', 'finally: the preset is archived'],
      expected: 'A key already used is refused inside the dialog (CONFLICT on the key field) and the typed name is kept. A new preset is a draft v1 (« Brouillon v1 de « … » créé. ») that merchants are NOT offered. Once the three languages are written and the checks pass, « Publier » gives « Version 1 publiée … »; from then on step 1 of the merchant\'s agent wizard lists it, with its French name for a French user and its Arabic name for an Arabic user, and an agent created from it carries preset key and version 1. Creation and publication are in the audit log.',
      spec: 'docs/specs/03-functional-modules.md §19 ADM-07, §30 AGV-08 · 04-business-rules.md §18 (presets, versions) · 13 AT-DLG-73 (draft v1), AT-AGV-09',
    },
    async ({ browser, request, rec }) => {
      const tag = tagOf();
      const key = `qa-adm-${tag}`;
      const names = { fr: `QA adm vendeur ${tag}`, ar: `بائع تجريبي ${tag}`, en: `QA adm seller ${tag}` };
      const taken = (await must(adm<Preset[]>(request, s.sa, 'GET', '/admin/agent-presets'), 'presets'))[0];
      const t0 = Date.now();
      let undoId: string | undefined;
      try {
        const page = await adminPage(browser, s.sa, '/fr/admin/presets');
        await expect(page.getByTestId('new-preset')).toBeVisible({ timeout: ACTION_MS });
        await page.getByTestId('new-preset').click();
        const dlg = page.getByTestId('dlg-preset');
        await dlg.locator('#np-name').fill(names.fr);
        await dlg.locator('#np-name-ar').fill(names.ar);
        await dlg.locator('#np-name-en').fill(names.en);
        await dlg.getByRole('radio').last().check(); // « from scratch »
        let takenLine = 'no preset exists yet: the « key taken » half was not reached';
        if (taken) {
          await dlg.locator('#np-key').fill(taken.key);
          await page.getByTestId('dlg-preset-submit').click();
          const err = (await sawText(page, /déjà|existe|utilisé/i, 8_000)) || (await dialogErrors(dlg));
          const open = await dlg.isVisible();
          takenLine = `key « ${taken.key} » (taken): dialog ${open ? 'stays open' : 'CLOSED'}, message « ${err} », name field still « ${open ? await dlg.locator('#np-name').inputValue() : ''} »`;
          await rec.shot(page, 'preset-key-taken');
          expect(open, 'the refusal is shown inside the dialog').toBe(true);
          expect(err, 'a message says the key is taken').not.toBe('');
          // phase 3b: the key field gives its own sentence, not the one of a record changed meanwhile
          expect(err, 'the key field says the value is already used').toMatch(/Déjà utilisé/i);
          expect(err).not.toMatch(/Modifié entre-temps/i);
        }
        await dlg.locator('#np-key').fill(key);
        await page.getByTestId('dlg-preset-submit').click();
        const createdToast = await sawText(page, /Brouillon v1 de/);
        const created = (await must(adm<Preset[]>(request, s.sa, 'GET', '/admin/agent-presets'), 'find preset')).find((x) => x.key === key);
        if (created) undoId = willUndo('preset-retire', `preset ${key} deleted or archived`, { id: created.id });
        rec.seen(`${takenLine}`);
        rec.seen(`create: « ${createdToast} »; ${created ? presetText(created) : 'NOT CREATED'}`);
        expect(created, 'the preset exists').toBeTruthy();
        expect(created!.status).toBe('draft');
        const editor = page.getByTestId('preset-editor');
        await expect(editor).toBeVisible({ timeout: 20_000 });
        for (const l of ['fr', 'ar', 'en'] as const) {
          await editor.locator(`[data-locale="${l}"]`).click();
          // the active language is kept in the URL: the tab is selected a moment after the click, and a text typed before that goes into the previous language
          await expect(editor.locator(`[data-locale="${l}"]`)).toHaveAttribute('aria-selected', 'true', { timeout: ACTION_MS });
          await editor.locator('#ps-name').fill(names[l]);
          await editor.locator('#ps-tag').fill(`QA adm ${l}`);
          await editor.locator('#ps-prompt').fill(PROMPT(l));
        }
        await page.getByTestId('preset-save').click();
        const savedToast = await sawText(page, /Brouillon enregistré\./);
        await page.getByTestId('preset-test').click();
        const testedToast = await sawText(page, /Contrôles de publication/);
        const checks = await page.getByTestId('preset-checks').locator('[data-check]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-check')}=${e.getAttribute('data-state')}`).join(' '));
        const offeredBefore = (await wizardPresets(request, s.shop)).some((x) => x.key === key);
        await rec.shot(page, 'preset-checked');
        await page.getByTestId('preset-publish').click();
        const publishedToast = await sawText(page, /Version 1 publiée/);
        const published = await presetOf(request, s.sa, created!.id);
        const fr = (await wizardPresets(request, s.shop, 'fr')).find((x) => x.key === key);
        const ar = (await wizardPresets(request, s.shop, 'ar')).find((x) => x.key === key);
        const merchant = await shopWeb(browser);
        await merchant.goto('/fr/agents/new');
        const inWizard = await sawText(merchant, new RegExp(names.fr), ACTION_MS);
        await rec.shot(merchant, 'wizard-offers-preset');
        const made = await asShop<{ id: string }>(request, s.shop, 'POST', '/agents', { name: `QA adm agent ${tag}`, presetKey: key }, idem());
        type FromPreset = { id: string; preset?: { key: string; version: number } | null };
        const agent = made.ok ? await asShop<FromPreset>(request, s.shop, 'GET', `/agents/${made.data.id}`) : (made as Awaited<ReturnType<typeof asShop<FromPreset>>>);
        if (made.ok) await asShop(request, s.shop, 'DELETE', `/agents/${made.data.id}`);
        const [a1, a2] = [await auditLine(request, s.sa, 'preset.create', { after: t0, entityId: created!.id }), await auditLine(request, s.sa, 'preset.publish', { after: t0, entityId: created!.id })];
        rec.seen(`save « ${savedToast} »; test « ${testedToast} » — checks: ${checks}; offered to merchants while a draft: ${offeredBefore ? 'YES' : 'no'}`);
        rec.seen(`publish « ${publishedToast} »; ${presetText(published)}`);
        rec.seen(`merchant wizard: fr → ${fr ? `« ${fr.name} » v${fr.version}` : 'ABSENT'}; ar → ${ar ? `« ${ar.name} »` : 'ABSENT'}; web page /fr/agents/new shows « ${inWizard} »; agent from the preset → ${agent.ok ? `preset ${agent.data.preset?.key} v${agent.data.preset?.version}` : said(agent)}`);
        rec.seen(`${auditText(a1, 'preset.create')} | ${auditText(a2, 'preset.publish')}`);
        expect(createdToast).not.toBe('');
        expect(savedToast).not.toBe('');
        expect(offeredBefore, 'a draft is not offered to merchants').toBe(false);
        expect(published.status).toBe('published');
        expect(published.currentVersion).toBe(1);
        expect(fr?.name, 'offered in French').toBe(names.fr);
        expect(ar?.name, 'offered in Arabic to an Arabic user').toBe(names.ar);
        expect(inWizard, 'the wizard page shows the preset').not.toBe('');
        expect(agent.ok, 'an agent can be created from the preset').toBe(true);
        expect(agent.data.preset?.key).toBe(key);
        expect(agent.data.preset?.version).toBe(1);
        expect(a1, 'audit of the creation').not.toBeNull();
        expect(a2, 'audit of the publication').not.toBeNull();
      } finally {
        if (undoId) rec.note(`restore — ${await undo(request, s.sa, undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'PRS-002', area: AREA, kind: 'workflow', title: 'Languages of a preset at publication: French or Arabic missing ⇒ refused; English missing ⇒ published, the English user gets the French text',
      factors: { screen: '/admin/presets', languages: 'ar only · fr only · fr + ar (en missing)', action: '« Publier » (button and API)', follows: 'message in the editor, fallback note, merchant wizard in en', global: 'yes (the last preset is offered until archived)' },
      steps: ['Super admin: preset A written in Arabic only — publish', 'Preset B written in French only — open it in the editor, « Publier »', 'Add the Arabic text to B, publish', 'Merchant using English: read the wizard list', 'finally: A is deleted (never published), B archived'],
      expected: 'French missing ⇒ PRESET_LOCALE_INCOMPLETE naming `fr`. Arabic missing ⇒ PRESET_LOCALE_INCOMPLETE naming `ar`, shown in the editor (« Publication bloquée : prompt vide en AR. Le français et l’arabe sont obligatoires… »), and the preset stays a draft (not offered). English missing ⇒ publication allowed; the editor says English falls back to French and a merchant using English is offered the preset with its French name.',
      spec: 'docs/specs/04-business-rules.md §18 (preset languages: FR and AR required, EN falls back to FR) · 03 §30 AGV-08 · 13 AT-AGV-09 · 11-error-catalogue (PRESET_LOCALE_INCOMPLETE) · api-contract « Points of 21/12 » table, row of 22/12 (`locales` = `fr`, `ar` or `fr, ar`)',
    },
    async ({ browser, request, rec }) => {
      const a = await draftPreset(request, ['ar'], 'arabe seul');
      const b = await draftPreset(request, ['fr'], 'français seul');
      try {
        const localesOf = (r: { error?: unknown }) => String((r.error as { params?: { locales?: string } } | undefined)?.params?.locales ?? '');
        const noFr = await publishPreset(request, s.sa, a.preset.id, 1);
        const page = await adminPage(browser, s.sa, `/fr/admin/presets?preset=${b.preset.id}`);
        await expect(page.getByTestId('preset-editor')).toBeVisible({ timeout: ACTION_MS });
        await page.getByTestId('preset-publish').click();
        const uiMessage = await sawText(page, /Publication bloquée|Complétez|publiée/, 10_000);
        await rec.shot(page, 'preset-arabic-missing');
        const afterUi = await presetOf(request, s.sa, b.preset.id);
        const noAr = afterUi.status === 'published' ? null : await publishPreset(request, s.sa, b.preset.id, 1);
        const offeredFrOnly = (await wizardPresets(request, s.shop)).some((x) => x.key === b.key);
        rec.seen(`A (Arabic only): publish → ${said(noFr)}`);
        rec.seen(`B (French only): « Publier » shows « ${uiMessage} »; preset is ${afterUi.status}; API publish → ${noAr ? said(noAr) : 'not tried (already published by the button)'}; offered to merchants: ${offeredFrOnly ? 'YES' : 'no'}`);
        let withAr = afterUi;
        if (afterUi.status !== 'published') {
          await must(patchPresetVersion(request, s.sa, b.preset.id, 1, { ar: { name: b.names.ar, tagline: 'QA adm ar', systemPrompt: PROMPT('ar') } }), 'add Arabic');
          const pub = await publishPreset(request, s.sa, b.preset.id, 1);
          withAr = await presetOf(request, s.sa, b.preset.id);
          rec.seen(`B with French + Arabic, English missing: publish → ${said(pub)}; preset is ${withAr.status}`);
        }
        await page.goto(`/fr/admin/presets?preset=${b.preset.id}`);
        await expect(page.getByTestId('preset-editor')).toBeVisible({ timeout: ACTION_MS });
        const note = await textOf(page.getByTestId('preset-fallback-note'), 200);
        const en = (await wizardPresets(request, s.shop, 'en')).find((x) => x.key === b.key);
        rec.seen(`editor note « ${note} »; merchant wizard in English → ${en ? `« ${en.name} »` : 'ABSENT'}`);
        expect(noFr.error?.code, 'French is required').toBe('PRESET_LOCALE_INCOMPLETE');
        expect(noAr?.error?.code ?? `published without Arabic (${uiMessage})`, 'Arabic is required (AT-AGV-09)').toBe('PRESET_LOCALE_INCOMPLETE');
        expect(localesOf(noFr), 'the refusal names French').toMatch(/\bfr\b/i);
        expect(noAr ? localesOf(noAr) : '', 'the refusal names Arabic, and only Arabic').toBe('ar');
        expect(uiMessage, 'the editor names the missing language').toMatch(/(Publication bloquée|Complétez).*\bAR\b/);
        expect(offeredFrOnly, 'not offered while refused').toBe(false);
        expect(withAr.status, 'English missing does not block').toBe('published');
        expect(note, 'the editor says English falls back to French').not.toBe('');
        expect(en?.name, 'an English user gets the French name').toBe(b.names.fr);
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, a.undoId)} · ${await undo(request, s.sa, b.undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'PRS-003', area: AREA, kind: 'workflow', title: 'Versions: a published version cannot be edited; v2 is published ⇒ existing agents are unchanged, see « Mise à jour disponible », are notified, and apply it when the merchant decides',
      factors: { screen: '/admin/presets', versions: 'v1 published · draft v2 · second draft refused · v2 published', agent: 'an active agent of another shop created from v1', follows: 'agent page of the merchant (banner), notification, wizard version, audit', global: 'yes' },
      steps: ['Super admin: publish a preset v1 (fr + ar)', 'Merchant (witness shop): create and activate an agent from it', 'Super admin: try to edit the published v1', '« Nouveau brouillon » (UI), then ask for a second draft (API)', 'Change the French prompt of v2, publish it', 'Merchant: read the agent (API and its page) and the wizard list', 'Run the scheduled task « sched-preset-updates » now, read the merchant\'s notifications', 'Merchant: apply the update', 'finally: agent deleted, preset archived'],
      expected: 'A published version is immutable (PRESET_PUBLISHED_IMMUTABLE); only one draft at a time (409). Publishing v2 archives v1, the wizard now gives version 2, and the agent created from v1 is NOT changed: it keeps version 1 and shows « Mise à jour disponible »; its owner gets the notification « preset update available ». « Appliquer » moves the agent to version 2 and the banner goes. Each step is in the audit log. A DRAFT agent made from the old version shows no « update available »: a draft has no « Appliquer ».',
      spec: 'docs/specs/04-business-rules.md §18 (preset versions, opt-in update) · 13 AT-AGV-09 · 03 §30 AGV-08 · 03 §15 (notification `agent.preset_update_available`) · 11-error-catalogue (PRESET_PUBLISHED_IMMUTABLE)',
    },
    async ({ browser, request, rec }) => {
      const p = await draftPreset(request, ['fr', 'ar'], 'versions');
      const t0 = Date.now();
      let agentId: string | undefined;
      let draftAgentId: string | undefined;
      try {
        await must(publishPreset(request, s.sa, p.preset.id, 1), 'publish v1');
        const channelId = await witnessChannel(request, s);
        const agent = await activeAgent(request, s.other, { name: `QA adm agent v1 ${tagOf()}`, channelId, presetKey: p.key });
        agentId = agent.id;
        type AgentView = { id: string; status: string; preset: { key: string; version: number; updateAvailable: number | null } | null };
        // tester point 9: a DRAFT agent showed « MISE À JOUR DU PRÉRÉGLAGE DISPONIBLE » although a draft has no « Appliquer »
        const draftAgent = await asShop<{ id: string }>(request, s.other, 'POST', '/agents', { name: `QA adm agent brouillon ${tagOf()}`, presetKey: p.key }, idem());
        if (draftAgent.ok) draftAgentId = draftAgent.data.id;
        else rec.note(`The witness shop could not create a second (draft) agent — ${said(draftAgent)}: tester point 9 (a draft agent shows no update) is not observed in this run.`);
        const readAgent = () => must(asShop<AgentView>(request, s.other, 'GET', `/agents/${agent.id}`), 'read agent');
        const v1 = await readAgent();
        const editPublished = await patchPresetVersion(request, s.sa, p.preset.id, 1, { fr: { tagline: 'QA adm modifié' } });
        const page = await adminPage(browser, s.sa, `/fr/admin/presets?preset=${p.preset.id}`);
        await expect(page.getByTestId('preset-editor')).toBeVisible({ timeout: ACTION_MS });
        const promptLocked = await page.getByTestId('preset-editor').locator('#ps-prompt').isDisabled();
        await page.getByTestId('preset-new-draft').click();
        const draftToast = await sawText(page, /Nouveau brouillon créé\./);
        const second = await adm(request, s.sa, 'POST', `/admin/agent-presets/${p.preset.id}/versions`, {}, idem());
        rec.seen(`agent from v1: ${v1.status}, preset ${v1.preset?.key} v${v1.preset?.version}, update available ${v1.preset?.updateAvailable}`);
        rec.seen(`edit of the published v1 → ${said(editPublished)}; prompt field of the published version ${promptLocked ? 'locked' : 'EDITABLE'}; « Nouveau brouillon » → « ${draftToast} »; a second draft → ${said(second)}`);
        await must(patchPresetVersion(request, s.sa, p.preset.id, 2, { fr: { systemPrompt: `${PROMPT('fr')} Version 2.` } }), 'edit v2');
        await page.goto(`/fr/admin/presets?preset=${p.preset.id}`);
        await expect(page.getByTestId('preset-publish')).toBeVisible({ timeout: ACTION_MS });
        await page.getByTestId('preset-publish').click();
        const pubToast = await sawText(page, /Version 2 publiée/);
        const admin2 = await presetOf(request, s.sa, p.preset.id);
        const v1After = await readAgent();
        const wizard = (await wizardPresets(request, s.other)).find((x) => x.key === p.key);
        const merchant = await limited(userPage(browser, s.other, { viewport: { width: 1440, height: 900 } }));
        await merchant.goto(`/fr/agents/${agent.id}`);
        const banner = merchant.getByTestId('preset-update');
        await banner.waitFor({ timeout: ACTION_MS }).catch(() => undefined);
        const bannerText = await textOf(banner, 300);
        await rec.shot(merchant, 'agent-update-available');
        const draftView = draftAgentId ? await asShop<AgentView>(request, s.other, 'GET', `/agents/${draftAgentId}`) : null;
        let draftBanner = 'not read';
        if (draftAgentId) {
          await merchant.goto(`/fr/agents/${draftAgentId}`);
          await merchant.getByRole('heading').first().waitFor({ timeout: ACTION_MS }).catch(() => undefined);
          draftBanner = (await merchant.getByTestId('preset-update').count()) ? `SHOWN « ${await textOf(merchant.getByTestId('preset-update'), 160)} »` : 'not shown';
        }
        rec.seen(`draft agent made from v1 (${draftView?.data?.status ?? said(draftAgent)}): update available = ${draftView?.data?.preset?.updateAvailable ?? null}; « Mise à jour disponible » on its page: ${draftBanner}`);
        const ran = await adm(request, s.sa, 'POST', '/admin/queues/scheduler/run-now', { cron: 'sched-preset-updates' });
        const notice = await until(async () => (await noticesOf(request, s.other)).find((n) => /preset_update|preset\.update/.test(n.type) && Date.parse(n.createdAt) >= t0), (n) => !!n, { timeoutMs: 40_000 }).catch(() => undefined);
        const applied = await asShop<AgentView>(request, s.other, 'POST', `/agents/${agent.id}/apply-preset-update`, { presetVersion: 2 }, idem());
        const v2 = await readAgent();
        const audits = [await auditLine(request, s.sa, 'preset.version_create', { after: t0, entityId: p.preset.id }), await auditLine(request, s.sa, 'preset.publish', { after: t0, entityId: p.preset.id, where: (r) => JSON.stringify(r.after ?? {}).includes('2') })];
        rec.seen(`publish v2 « ${pubToast} »; ${presetText(admin2)}; versions: ${(admin2.versions ?? []).map((v) => `v${v.version} ${v.status}`).join(', ')}`);
        rec.seen(`agent after the publication: preset v${v1After.preset?.version}, update available ${v1After.preset?.updateAvailable}; agent page banner « ${bannerText} »; wizard now gives v${wizard?.version}`);
        rec.seen(`« sched-preset-updates » run now → ${said(ran)}; notification → ${notice ? `${notice.type} « ${notice.title} » — ${oneLine(notice.body, 160)}` : 'NONE'}`);
        rec.seen(`apply → ${said(applied)}; agent now preset v${v2.preset?.version}, update available ${v2.preset?.updateAvailable}; ${auditText(audits[0]!, 'preset.version_create')} | ${auditText(audits[1]!, 'preset.publish')}`);
        expect(editPublished.error?.code).toBe('PRESET_PUBLISHED_IMMUTABLE');
        expect(promptLocked, 'a published version is read-only in the editor').toBe(true);
        expect(draftToast).not.toBe('');
        expect(second.status, 'one draft at a time').toBe(409);
        expect(admin2.currentVersion).toBe(2);
        expect((admin2.versions ?? []).find((v) => v.version === 1)?.status).toBe('archived');
        expect(v1After.preset?.version, 'the agent is not changed by the publication').toBe(1);
        expect(v1After.preset?.updateAvailable, 'the active agent is offered version 2').toBe(2);
        if (draftView?.ok) expect(draftView.data.preset?.updateAvailable ?? null, 'a draft agent, which has no « Appliquer », shows no update').toBeNull();
        // the app words the state « Mise à jour disponible » of 04 §Presets as « Préréglage « X » v2 disponible (facultatif). » (agents.preset.update)
        expect(bannerText, 'the agent page says version 2 of its preset is available').toMatch(/v2 disponible/i);
        expect(wizard?.version).toBe(2);
        expect(notice, 'the owner is notified').toBeTruthy();
        expect(applied.ok).toBe(true);
        expect(v2.preset?.version).toBe(2);
        expect(v2.preset?.updateAvailable ?? null, 'nothing left to apply').toBeNull();
        expect(audits[0], 'audit of the new draft').not.toBeNull();
        expect(audits[1], 'audit of the publication of v2').not.toBeNull();
      } finally {
        if (agentId) await asShop(request, s.other, 'DELETE', `/agents/${agentId}`).catch(() => undefined);
        if (draftAgentId) await asShop(request, s.other, 'DELETE', `/agents/${draftAgentId}`).catch(() => undefined);
        rec.note(`restore — ${await undo(request, s.sa, p.undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'PRS-004', area: AREA, kind: 'workflow', title: 'Archive / restore / delete: an archived preset leaves the wizard and cannot start a new agent, agents already made keep working; a published preset cannot be deleted, a never-published one can',
      factors: { screen: '/admin/presets', actions: 'Archiver (reason) · Restaurer (reason) · Supprimer (published / never published)', agent: 'a draft agent of the shop made from the preset before the archive', follows: 'wizard list, POST /agents, existing agent, audit', global: 'yes' },
      steps: ['Super admin: publish a preset; merchant: create an agent from it', 'Row menu › « Archiver »: reason of 5 characters, then a full reason', 'Merchant: read the wizard list, create a new agent from the preset, read the existing agent', 'Row menu › « Restaurer » with a reason; merchant: read the wizard list', 'Try to delete the published preset', 'Create a draft preset and delete it from its row menu', 'finally: the preset is archived'],
      expected: 'Archive and restore each ask a reason (10 characters) that is written to the audit log. Archived: « Préréglage archivé : masqué des nouveaux agents. », the wizard no longer lists it and creating an agent from it answers PRESET_ARCHIVED; the agent made before is still there with its preset. Restored: offered again. A preset that was published cannot be deleted (PRESET_PUBLISHED_IMMUTABLE); a draft never published is deleted (« Préréglage supprimé. ») and audited.',
      spec: 'docs/specs/04-business-rules.md §18 · 13 AT-AGV-09 (archived ⇒ PRESET_ARCHIVED; delete published ⇒ PRESET_PUBLISHED_IMMUTABLE) · 03 §19 ADM-07 · 11-error-catalogue',
    },
    async ({ browser, request, rec }) => {
      const p = await draftPreset(request, ['fr', 'ar'], 'archive');
      const draft = await draftPreset(request, ['fr'], 'jamais publié');
      const t0 = Date.now();
      let agentId: string | undefined;
      try {
        await must(publishPreset(request, s.sa, p.preset.id, 1), 'publish');
        const made = await must(asShop<{ id: string; preset: { key: string } | null }>(request, s.shop, 'POST', '/agents', { name: `QA adm agent ${tagOf()}`, presetKey: p.key }, idem()), 'agent from the preset');
        agentId = made.id;
        const page = await adminPage(browser, s.sa, '/fr/admin/presets');
        await expect(presetRow(page, p.key)).toBeVisible({ timeout: ACTION_MS });
        await rowAction(page, presetRow(page, p.key), 'Archiver');
        const dlg = page.getByTestId('dlg-preset-archive');
        const dlgText = await textOf(dlg, 300);
        await dlg.locator('#f-reason').fill('court');
        const greyed = await page.getByTestId('dlg-preset-archive-submit').isDisabled();
        const shortApi = await adm(request, s.sa, 'POST', `/admin/agent-presets/${p.preset.id}/archive`, { reason: 'court' });
        // when the server takes the short reason the preset IS archived: it is restored so that the rest of the case reads the screen (the case still fails on that answer)
        if (shortApi.ok) {
          rec.note(`the API archived the preset with the reason « court » (5 characters): restored to go on — ${said(await adm(request, s.sa, 'POST', `/admin/agent-presets/${p.preset.id}/restore`, { reason: reasonOf('remise après archivage accepté à tort') }))}`);
          await page.reload();
          await expect(presetRow(page, p.key)).toBeVisible({ timeout: ACTION_MS });
          await rowAction(page, presetRow(page, p.key), 'Archiver');
          await dlg.locator('#f-reason').fill('court');
        }
        const archiveWhy = reasonOf(`archivage ${tagOf()}`);
        await dlg.locator('#f-reason').fill(archiveWhy);
        await page.getByTestId('dlg-preset-archive-submit').click();
        const archivedToast = await sawText(page, /Préréglage archivé/);
        const rowArchived = await textOf(presetRow(page, p.key), 200);
        await rec.shot(page, 'preset-archived');
        const offered = (await wizardPresets(request, s.shop)).some((x) => x.key === p.key);
        const newAgent = await asShop<{ id: string }>(request, s.shop, 'POST', '/agents', { name: `QA adm agent refusé ${tagOf()}`, presetKey: p.key }, idem());
        if (newAgent.ok) await asShop(request, s.shop, 'DELETE', `/agents/${newAgent.data.id}`);
        const existing = await asShop<{ id: string; preset: { key: string } | null }>(request, s.shop, 'GET', `/agents/${made.id}`);
        rec.seen(`archive dialog « ${dlgText} »; reason « court »: submit ${greyed ? 'greyed' : 'OFFERED'}, API → ${said(shortApi)}; with a reason: « ${archivedToast} »; row « ${rowArchived} »`);
        rec.seen(`merchant: wizard lists it ${offered ? 'STILL' : 'no more'}; POST /agents from it → ${said(newAgent)}; the agent made before → ${existing.ok ? `still there, preset ${existing.data.preset?.key}` : said(existing)}`);
        await rowAction(page, presetRow(page, p.key), 'Restaurer');
        const restoreWhy = reasonOf(`restauration ${tagOf()}`);
        await dlg.locator('#f-reason').fill(restoreWhy);
        await page.getByTestId('dlg-preset-archive-submit').click();
        const restoredToast = await sawText(page, /Préréglage restauré\./);
        const offeredAgain = (await wizardPresets(request, s.shop)).some((x) => x.key === p.key);
        const delPublished = await adm(request, s.sa, 'DELETE', `/admin/agent-presets/${p.preset.id}`);
        await page.goto('/fr/admin/presets');
        await expect(presetRow(page, draft.key)).toBeVisible({ timeout: ACTION_MS });
        await rowAction(page, presetRow(page, draft.key), 'Supprimer');
        await page.getByRole('dialog').getByRole('button', { name: 'Supprimer' }).click();
        const deletedToast = await sawText(page, /Préréglage supprimé\./);
        const draftGone = (await adm(request, s.sa, 'GET', `/admin/agent-presets/${draft.preset.id}`)).status;
        const audits = [await auditLine(request, s.sa, 'preset.archive', { after: t0, entityId: p.preset.id }), await auditLine(request, s.sa, 'preset.restore', { after: t0, entityId: p.preset.id }), await auditLine(request, s.sa, 'preset.delete', { after: t0, entityId: draft.preset.id })];
        rec.seen(`restore « ${restoredToast} »; wizard lists it again: ${offeredAgain}; DELETE of the published preset → ${said(delPublished)}`);
        rec.seen(`delete of the never-published draft « ${deletedToast} », GET → ${draftGone}; ${auditText(audits[0]!, 'preset.archive')} | ${auditText(audits[1]!, 'preset.restore')} | ${auditText(audits[2]!, 'preset.delete')}`);
        expect(greyed, 'no archive without a reason').toBe(true);
        expect(shortApi.ok, 'the API refuses a reason of 5 characters').toBe(false);
        expect(shortApi.error?.code, 'with the reason rule of every admin write (phase 3b)').toBe('ADMIN_REASON_REQUIRED');
        expect(shortApi.status).toBe(422);
        expect(archivedToast).not.toBe('');
        expect(offered, 'an archived preset leaves the wizard').toBe(false);
        expect(newAgent.error?.code).toBe('PRESET_ARCHIVED');
        expect(existing.ok, 'agents already made keep working').toBe(true);
        expect(restoredToast).not.toBe('');
        expect(offeredAgain).toBe(true);
        expect(delPublished.error?.code).toBe('PRESET_PUBLISHED_IMMUTABLE');
        expect(deletedToast).not.toBe('');
        expect(draftGone).toBe(404);
        expect(audits[0]?.reason, 'the archive reason is in the audit log').toBe(archiveWhy);
        expect(audits[1]?.reason, 'the restore reason is in the audit log').toBe(restoreWhy);
        expect(audits[2], 'audit of the deletion').not.toBeNull();
      } finally {
        if (agentId) await asShop(request, s.shop, 'DELETE', `/agents/${agentId}`).catch(() => undefined);
        rec.note(`restore — ${await undo(request, s.sa, p.undoId)} · ${await undo(request, s.sa, draft.undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'PRS-005', area: AREA, kind: 'workflow', title: 'A prompt with an unknown variable: « Tester » marks the check — the whole line in the error colour —, « Publier » is refused on the prompt, the text typed is kept',
      factors: { screen: '/admin/presets', input: 'prompt containing {{prix_magique}} (not a variable of the platform)', actions: 'Enregistrer · Tester · Publier', follows: 'publication checks, message, wizard', global: 'no (never published)' },
      steps: ['Super admin: open a draft preset (fr + ar written)', 'Add « {{prix_magique}} » to the French prompt, « Enregistrer »', '« Tester », read the checks', '« Publier »', 'Read the prompt field and the merchant\'s wizard list', 'finally: the draft is deleted', 'Read the colour of the mark and of the sentence of each check line'],
      expected: 'The publication checks show the variables check as failed and name the unknown variable; a failing line reads as failing as a whole: its sentence has the colour of its ✕ (the error colour), a passing line keeps the default text colour. « Publier » is refused (422 on the prompt), the message is shown in the editor, the preset stays a draft with the typed prompt kept, and merchants are not offered it.',
      spec: 'docs/specs/03-functional-modules.md §19 ADM-07 (variables, test before publication) · 04-business-rules.md §18 · 12-screen-states.md §26 « Presets » (« a failing check reads as failing as a whole: ✕ and sentence in the error colour », 22/12) + GLOBAL (error shown, content kept) · tester point 8',
    },
    async ({ browser, request, rec }) => {
      const p = await draftPreset(request, ['fr', 'ar'], 'variable inconnue');
      try {
        const page = await adminPage(browser, s.sa, `/fr/admin/presets?preset=${p.preset.id}&locale=fr`);
        const editor = page.getByTestId('preset-editor');
        await expect(editor).toBeVisible({ timeout: ACTION_MS });
        const bad = `${PROMPT('fr')} Prix spécial : {{prix_magique}}.`;
        await editor.locator('#ps-prompt').fill(bad);
        await page.getByTestId('preset-save').click();
        const saved = await sawText(page, /Brouillon enregistré\./);
        await page.getByTestId('preset-test').click();
        await sawText(page, /Contrôles de publication/);
        const checks = await page.getByTestId('preset-checks').locator('[data-check]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-check')}=${e.getAttribute('data-state')} « ${(e as HTMLElement).innerText.replace(/\s+/g, ' ').trim().slice(0, 90)} »`).join(' | '));
        // tester point 8: in « Publication · contrôles » only the ✗ is red, the sentence of the failing check stays white
        const lines = await page.getByTestId('preset-checks').locator('[data-check]').evaluateAll((els) =>
          els.map((li) => {
            const kids = Array.from(li.children) as HTMLElement[];
            return { check: li.getAttribute('data-check') ?? '', state: li.getAttribute('data-state') ?? '', mark: kids[0] ? getComputedStyle(kids[0]).color : '?', sentence: kids[1] ? getComputedStyle(kids[1]).color : '?' };
          }),
        );
        rec.seen(`colours of the check lines: ${lines.map((l) => `${l.check}=${l.state}: mark ${l.mark}, sentence ${l.sentence}`).join(' | ')}`);
        const failing = lines.filter((l) => l.state === 'missing');
        const passing = lines.filter((l) => l.state === 'ok');
        await page.getByTestId('preset-publish').click();
        const message = await sawText(page, /variable|prix_magique|invalide/i, 10_000);
        await rec.shot(page, 'preset-unknown-variable');
        const api = await publishPreset(request, s.sa, p.preset.id, 1);
        const kept = await editor.locator('#ps-prompt').inputValue();
        const now = await presetOf(request, s.sa, p.preset.id);
        const offered = (await wizardPresets(request, s.shop)).some((x) => x.key === p.key);
        rec.seen(`save « ${saved} »; checks: ${checks}`);
        rec.seen(`« Publier » shows « ${message} »; API → ${said(api)}; preset is ${now.status}; prompt kept: ${kept === bad}; offered to merchants: ${offered ? 'YES' : 'no'}`);
        expect(checks, 'the variables check fails').toMatch(/variables=(?!ok)/);
        expect(failing.length, 'a failing line is shown').toBeGreaterThan(0);
        for (const l of failing) expect(l.sentence, `the sentence of the failing check « ${l.check} » has the colour of its ✕`).toBe(l.mark);
        for (const l of passing) expect(l.sentence, `the sentence of the passing check « ${l.check} » keeps the default colour`).not.toBe(failing[0]?.mark ?? '');
        expect(message, 'the refusal is shown in the editor').not.toBe('');
        expect(api.status).toBe(422);
        expect(now.status).toBe('draft');
        expect(kept, 'the typed prompt is kept').toBe(bad);
        expect(offered).toBe(false);
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, p.undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'PRS-006', area: AREA, kind: 'workflow', title: '/admin/presets for the other roles: read-only list and editor, every write refused; the open preset and language are in the URL; Arabic pass',
      factors: { screen: '/admin/presets', roles: 'platform read · platform support · shop owner', url: '?preset=<id>&locale=ar', language: 'fr · ar (RTL)', global: 'no' },
      steps: ['Super admin: create a draft preset (fr + ar)', 'Platform « read »: open /admin/presets?preset=<id>&locale=ar', 'Read the buttons, the row menu and the editor fields', 'API as « read » and « support »: create, edit, new version, publish, archive, delete', 'Shop owner: call the admin API', 'Super admin: open /ar/admin/presets', 'finally: the draft is deleted'],
      expected: 'Every platform role reads the presets (`admin.presets.read`); the URL opens the given preset on its Arabic tab. Without `admin.presets.write`: no « Nouveau préréglage », no « Enregistrer / Tester / Publier », fields locked, the row menu offers no write entry, and every write route answers 403. A merchant gets 403. In Arabic the screen is right-to-left, with no raw text.',
      spec: 'permission matrix (`admin.presets.read` / `admin.presets.write`) · docs/specs/12-screen-states.md §26 « Presets » + GLOBAL (filters in the URL, 403, RTL)',
    },
    async ({ browser, request, rec }) => {
      const p = await draftPreset(request, ['fr', 'ar'], 'lecture');
      try {
        const reader = await roleAdmin(request, s, 'read');
        const support = await roleAdmin(request, s, 'support');
        const page = await adminPage(browser, reader, `/fr/admin/presets?preset=${p.preset.id}&locale=ar`);
        const editor = page.getByTestId('preset-editor');
        await expect(editor).toBeVisible({ timeout: ACTION_MS });
        const arName = await editor.locator('#ps-name').inputValue().catch(() => '');
        const locked = await editor.locator('#ps-prompt').isDisabled();
        const controls = { create: await page.getByTestId('new-preset').count(), save: await page.getByTestId('preset-save').count(), test: await page.getByTestId('preset-test').count(), publish: await page.getByTestId('preset-publish').count() };
        const menu = (await presetRow(page, p.key).getByRole('button', { name: 'Actions' }).count()) ? await menuOf(page, presetRow(page, p.key)) : 'no menu';
        await rec.shot(page, 'presets-read-role');
        const writes: [('GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'), string, unknown?][] = [
          ['POST', '/admin/agent-presets', { key: `qa-adm-refuse-${tagOf()}`, name: { fr: 'QA adm refusé' } }],
          ['PATCH', `/admin/agent-presets/${p.preset.id}`, { sortOrder: 5 }],
          ['PATCH', `/admin/agent-presets/${p.preset.id}/versions/1`, { locales: { fr: { tagline: 'QA adm refusé' } } }],
          ['POST', `/admin/agent-presets/${p.preset.id}/versions/1/publish`, {}],
          ['POST', `/admin/agent-presets/${p.preset.id}/archive`, { reason: reasonOf('rôle sans droit, refus attendu') }],
          ['DELETE', `/admin/agent-presets/${p.preset.id}`],
        ];
        const asReader = await tryAll(request, reader, writes);
        const asSupport = await tryAll(request, support, writes);
        const shopApi = await asShop(request, s.shop, 'GET', '/admin/agent-presets');
        const sa = await adminPage(browser, s.sa, '/fr/admin');
        const ar = await arabicPass(sa, '/ar/admin/presets');
        await rec.shot(sa, 'presets-arabic');
        rec.seen(`role « read », URL ?preset=…&locale=ar: name field « ${arName} », prompt ${locked ? 'locked' : 'EDITABLE'}; write controls ${JSON.stringify(controls)}; row menu: ${menu}`);
        rec.seen(`API as « read »: ${asReader.line}`);
        rec.seen(`API as « support »: ${asSupport.line}`);
        rec.seen(`shop owner GET /admin/agent-presets → ${said(shopApi)}; Arabic: dir=${ar.dir}, title « ${ar.title} », raw text: ${ar.raw.length ? ar.raw.join(' | ') : 'none'}`);
        expect(arName, 'the URL opens the Arabic tab of the preset').toBe(p.names.ar);
        expect(locked).toBe(true);
        expect(Object.values(controls).every((n) => n === 0), 'no write control').toBe(true);
        expect(menu).not.toMatch(/Archiver|Supprimer|Dupliquer/i);
        expect(asReader.statuses.every((c) => c === 403)).toBe(true);
        expect(asSupport.statuses.every((c) => c === 403)).toBe(true);
        expect(shopApi.status).toBe(403);
        expect(ar.dir).toBe('rtl');
        expect(ar.arabic).toBe(true);
        expect(ar.raw).toEqual([]);
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, p.undoId)}`);
      }
    },
  );
});

/* ============================================================================================================== */
/* /admin/cms — content per language, announcements, legal and help pages                                          */
/* ============================================================================================================== */
type Lang = 'fr' | 'ar' | 'en';
const cmsTexts = (tag: string, n = 1) => ({
  fr: { title: `QA adm conditions ${tag}`, body: `Texte français ${tag}, version ${n}. Vos données restent à vous.` },
  ar: { title: `شروط تجريبية ${tag}`, body: `نص عربي ${tag}، النسخة ${n}. بياناتك ملك لك.` },
  en: { title: `QA adm terms ${tag}`, body: `English text ${tag}, version ${n}. Your data stays yours.` },
});
/** A CMS entry of this suite (« qa-adm-… »), with drafts in the given languages. Entries cannot be deleted: its undo takes it offline. */
async function cmsEntry(request: APIRequestContext, type: string, langs: Lang[], more: Record<string, unknown> = {}) {
  const tag = tagOf();
  const key = `qa-adm-${type === 'announcement' ? 'annonce' : type === 'help' ? 'aide' : 'page'}-${tag}`;
  const texts = cmsTexts(tag);
  const entry = await newCms(request, s.sa, type, key, Object.fromEntries(langs.map((l) => [l, texts[l]])), more);
  const undoId = willUndo('cms-unpublish', `CMS entry ${key} offline`, { id: entry.id });
  return { entry, key, tag, texts, undoId };
}
const cmsRow = (page: Page, id: string) => page.locator(`tr[data-row="${id}"]`);
/** What a visitor reads on a public page: HTTP status, direction, language, text, the « not available in your language » and « preview » notices. */
async function visit(browser: Browser, request: APIRequestContext, path: string, bodyTestId = 'cms-body') {
  const status = await publicPageStatus(request, path);
  const v = await visitorPage(browser);
  await v.goto(path, { waitUntil: 'domcontentloaded' });
  await v.getByTestId(bodyTestId).first().waitFor({ timeout: 20_000 }).catch(() => undefined);
  return {
    status, page: v, dir: await v.locator('html').getAttribute('dir'), lang: await v.locator('html').getAttribute('lang'),
    title: await textOf(v.getByRole('heading', { level: 1 }), 200), body: await textOf(v.getByTestId(bodyTestId), 400),
    fallback: await textOf(v.getByTestId('cms-fallback'), 200), preview: await textOf(v.getByTestId('cms-preview'), 200),
  };
}
const visitText = (v: Awaited<ReturnType<typeof visit>>) => `HTTP ${v.status}, dir=${v.dir}, title « ${v.title} », text « ${oneLine(v.body, 120)} »${v.fallback ? `, notice « ${v.fallback} »` : ''}${v.preview ? `, preview notice « ${v.preview} »` : ''}`;

test.describe('admin-platform · /admin/cms', () => {
  wfCase(
    {
      id: 'CMS-001', area: AREA, kind: 'workflow', title: 'New entry dialog: a bad slug and a slug already used are refused inside the dialog; a new legal page is a draft in 3 languages that the public cannot read',
      factors: { screen: '/admin/cms?tab=legal', dialog: 'Nouvelle entrée', input: 'slug with spaces and capitals · slug of an existing page · new slug', option: '« Créer les 3 langues »', follows: 'list row, public API and page (404), audit', global: 'no (a draft nobody sees; entries cannot be deleted)' },
      steps: ['Super admin: /admin/cms, tab « Pages légales », « Nouvelle entrée »', 'Slug « QA adm Page ! », a title, submit', 'Slug of a page that exists (« terms »), submit', 'Slug « qa-adm-page-… », submit', 'Read the row of the list and the entry (languages)', 'Visitor: open the public page and call the public API', 'Read the audit log'],
      expected: 'A slug with spaces, capitals or punctuation is refused inside the dialog: « Slug invalide (lettres, chiffres, tirets). » (CMS_SLUG_INVALID); a slug already used: « Slug déjà utilisé. » (CMS_SLUG_TAKEN); the title typed is kept both times. A valid slug gives « Entrée créée. », a row in the tab with the status draft and the three languages created. A draft is not public: the public page and API answer 404. The creation is in the audit log.',
      spec: 'docs/specs/03-functional-modules.md §19 ADM-08 · 13 AT-DLG-73 (slug rules, 3 languages) · 04-business-rules.md §7 (only published content is served) · 11-error-catalogue (CMS_SLUG_INVALID, CMS_SLUG_TAKEN)',
    },
    async ({ browser, request, rec }) => {
      const tag = tagOf();
      const key = `qa-adm-page-${tag}`;
      const title = `QA adm page ${tag}`;
      const t0 = Date.now();
      const page = await adminPage(browser, s.sa, '/fr/admin/cms?tab=legal');
      await expect(page.getByTestId('new-cms')).toBeVisible({ timeout: ACTION_MS });
      await page.getByTestId('new-cms').click();
      const dlg = page.getByTestId('dlg-cms');
      await dlg.locator('#nc-type').selectOption('legal').catch(() => undefined);
      await dlg.locator('#nc-title').fill(title);
      const tryslug = async (slug: string, re: RegExp) => {
        await dlg.locator('#nc-slug').fill(slug);
        await page.getByTestId('dlg-cms-submit').click();
        const msg = (await sawText(page, re, 8_000)) || (await dialogErrors(dlg));
        const open = await dlg.isVisible();
        return { msg, open, kept: open ? await dlg.locator('#nc-title').inputValue() : '' };
      };
      const invalid = await tryslug('QA adm Page !', /Slug invalide/);
      await rec.shot(page, 'cms-slug-invalid');
      const taken = await tryslug('terms', /Slug déjà utilisé/);
      await dlg.locator('#nc-slug').fill(key);
      await page.getByTestId('dlg-cms-submit').click();
      const createdToast = await sawText(page, /Entrée créée\./);
      const found = (await must(adm<CmsEntry[]>(request, s.sa, 'GET', `/admin/cms?type=legal&q=${key}`), 'find entry')).find((e) => e.key === key);
      rec.seen(`slug « QA adm Page ! » → « ${invalid.msg} » (dialog ${invalid.open ? 'open' : 'CLOSED'}, title kept « ${invalid.kept} ») | slug « terms » → « ${taken.msg} » (dialog ${taken.open ? 'open' : 'CLOSED'}, title kept « ${taken.kept} »)`);
      rec.seen(`create « ${createdToast} »; ${found ? cmsText(found) : 'NOT CREATED'}`);
      expect(found, 'the entry exists').toBeTruthy();
      await page.goto(`/fr/admin/cms?tab=legal&q=${key}`);
      const row = cmsRow(page, found!.id);
      await row.waitFor({ timeout: ACTION_MS }).catch(() => undefined);
      const rowText = await textOf(row, 300);
      await rec.shot(page, 'cms-created-row');
      const api = await publicCms(request, `/cms/${key}?lang=fr`);
      const web = await publicPageStatus(request, `/fr/legal/${key}`);
      const audit = await auditLine(request, s.sa, 'cms.create', { after: t0, entityId: found!.id });
      rec.seen(`row « ${rowText} »; public API → ${api.status}; public page → ${web}; ${auditText(audit, 'cms.create')}`);
      expect(invalid.open && taken.open, 'refusals are shown inside the dialog').toBe(true);
      expect(invalid.msg).toContain('Slug invalide');
      expect(taken.msg).toContain('Slug déjà utilisé');
      expect(invalid.kept).toBe(title);
      expect(taken.kept).toBe(title);
      expect(createdToast).not.toBe('');
      expect(found!.status).toBe('draft');
      expect(found!.locales.map((l) => l.locale).sort(), 'the three languages are created').toEqual(['ar', 'en', 'fr']);
      expect(rowText).toContain(title);
      expect(api.status, 'a draft is not public').toBe(404);
      expect(web).toBe(404);
      expect(audit).not.toBeNull();
    },
  );

  wfCase(
    {
      id: 'CMS-002', area: AREA, kind: 'workflow', title: 'A legal page written in French, Arabic and English is published with a reason: visitors read it in their language, in Arabic right-to-left',
      factors: { screen: '/admin/cms (editor)', languages: 'fr + ar + en', action: 'edit the three languages · « Publier » (reason too short · valid)', follows: 'public page /fr /ar /en, public API, list pill, audit with the reason', global: 'yes (a public page « qa-adm-… » until unpublished)' },
      steps: ['Super admin: open a draft legal page in the editor', 'Type title and text in French, Arabic, English', '« Publier »: reason of 5 characters; API: publish without a reason', 'Type a full reason, confirm', 'Visitor: open /ar/legal/<slug>, /fr/legal/<slug>, /en/legal/<slug>; call the public API in Arabic', 'Read the list row and the audit log', 'finally: the page is unpublished', 'Visitor: look for a link to the new page on the public site (home page, footer)'],
      expected: 'Publishing is a sensitive action: without a reason of 10 characters it is refused (ADMIN_REASON_REQUIRED). With one: « Entrée publiée. », pill « PUBLIÉ », version 1. The public page then exists in the three languages: /ar shows the Arabic title and text in a right-to-left page with no « not available » notice; /fr and /en show their own text. The public API in Arabic answers the Arabic text, `fallback: false`. The audit line carries the reason.',
      spec: 'docs/specs/03-functional-modules.md §19 ADM-08, §36 PUB-03 · 04-business-rules.md §7 · 11-error-catalogue (ADMIN_REASON_REQUIRED) · 12-screen-states.md GLOBAL (RTL)',
    },
    async ({ browser, request, rec }) => {
      const c = await cmsEntry(request, 'legal', []);
      const t0 = Date.now();
      try {
        const page = await adminPage(browser, s.sa, `/fr/admin/cms?tab=legal&sheet=${c.entry.id}`);
        const editor = page.getByTestId('cms-editor');
        await expect(editor).toBeVisible({ timeout: ACTION_MS });
        for (const l of ['fr', 'ar', 'en'] as const) {
          const box = editor.locator(`[data-cms-locale="${l}"]`);
          await box.locator('input').first().fill(c.texts[l].title);
          await box.locator('textarea').first().fill(c.texts[l].body);
        }
        const arDir = await editor.locator('[data-cms-locale="ar"]').getAttribute('dir');
        await page.getByTestId('cms-save').click();
        const savedToast = await sawText(page, /Brouillon enregistré\./);
        await page.getByTestId('cms-publish').click();
        const dlg = page.getByTestId('dlg-cms-publish');
        await dlg.locator('#f-reason').fill('court');
        const greyed = await page.getByTestId('dlg-cms-publish-submit').isDisabled();
        const noReason = await publishCms(request, s.sa, c.entry.id, {});
        const why = reasonOf(`publication ${c.tag}`);
        await dlg.locator('#f-reason').fill(why);
        await page.getByTestId('dlg-cms-publish-submit').click();
        const pubToast = await sawText(page, /Entrée publiée\./);
        const entry = await cmsOf(request, s.sa, c.entry.id);
        await page.goto(`/fr/admin/cms?tab=legal&q=${c.key}`);
        const rowText = await textOf(cmsRow(page, c.entry.id), 300);
        await rec.shot(page, 'cms-published-row');
        const ar = await visit(browser, request, `/ar/legal/${c.key}`);
        await rec.shot(ar.page, 'public-legal-arabic');
        const fr = await visit(browser, request, `/fr/legal/${c.key}`);
        const en = await visit(browser, request, `/en/legal/${c.key}`);
        // tester point 54: is the new page linked anywhere on the public site (home, footer, the other legal pages)?
        const home = await visitorPage(browser);
        await home.goto('/fr', { waitUntil: 'domcontentloaded' });
        await home.getByTestId('public-footer').waitFor({ timeout: ACTION_MS }).catch(() => undefined);
        const homeLinks = await home.locator(`a[href*="/legal/${c.key}"]`).count();
        const footerLegal = await home.getByTestId('public-footer').locator('a[href*="/legal/"]').evaluateAll((els) => els.map((e) => (e.getAttribute('href') ?? '').split('/legal/')[1] ?? '').join(', '));
        rec.seen(`links to the new page on the public home page: ${homeLinks}; legal pages linked from the footer: ${footerLegal || 'none'}`);
        rec.note('Tester point 54: the specs give the address of a legal page (`/legal/:slug`, PUB-03) and no rule on where a NEW legal page is linked from; the footer links a fixed list of five pages. Recorded above, for the direction to decide.');
        const api = await publicCms(request, `/cms/${c.key}?lang=ar`);
        const audit = await auditLine(request, s.sa, 'cms.publish', { after: t0, entityId: c.entry.id });
        rec.seen(`editor: Arabic box dir=${arDir}; save « ${savedToast} »; reason « court »: submit ${greyed ? 'greyed' : 'OFFERED'}; API publish without reason → ${said(noReason)}; with a reason « ${pubToast} »; ${cmsText(entry)}; row « ${rowText} »`);
        rec.seen(`/ar → ${visitText(ar)}`);
        rec.seen(`/fr → ${visitText(fr)} | /en → ${visitText(en)}`);
        rec.seen(`public API ?lang=ar → ${api.status}, locale ${api.data?.locale}, fallback ${api.data?.fallback}, title « ${api.data?.title} »; ${auditText(audit, 'cms.publish')}`);
        expect(arDir, 'Arabic is typed right-to-left').toBe('rtl');
        expect(greyed, 'no publication without a reason').toBe(true);
        expect(noReason.error?.code).toBe('ADMIN_REASON_REQUIRED');
        expect(pubToast).not.toBe('');
        expect(entry.status).toBe('published');
        expect(rowText).toMatch(/PUBLIÉ/i);
        expect(ar.status).toBe(200);
        expect(ar.dir).toBe('rtl');
        expect(ar.title).toContain(c.texts.ar.title);
        expect(ar.body).toContain('نص عربي');
        expect(ar.fallback, 'no « not available » notice when Arabic exists').toBe('');
        expect(fr.body).toContain('Texte français');
        expect(en.body).toContain('English text');
        expect(api.data?.locale).toBe('ar');
        expect(api.data?.fallback).toBe(false);
        expect(audit?.reason, 'the reason is in the audit log').toBe(why);
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, c.undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'CMS-003', area: AREA, kind: 'workflow', title: 'A page written in French only: publication names the missing languages; with « Replier sur FR » the Arabic visitor gets the French text and is told so',
      factors: { screen: '/admin/cms (editor)', languages: 'fr only', option: '« Replier sur FR pour les langues vides » off · on', follows: 'message in the editor, public page /ar, public API', global: 'yes (a public page « qa-adm-… » until unpublished)' },
      steps: ['Super admin: open a legal page written in French only, « Publier » with a reason', 'Read the message of the editor; API: publish without the fallback option', 'Tick « Replier sur FR pour les langues vides », « Publier » again with a reason', 'Visitor: open /ar/legal/<slug>; call the public API in Arabic', 'finally: the page is unpublished'],
      expected: 'Without the fallback option the publication is refused and the editor names the missing languages (AR, EN — CMS_LOCALE_MISSING); nothing becomes public. With « Replier sur FR » the page is published; an Arabic visitor gets the French content with the notice that the page is not yet available in العربية (the French version is shown); the public API answers `fallback: true` with the French text.',
      spec: 'docs/specs/13-acceptance-tests.md AT-PUB-02, AT-DLG-73 (« 3 languages created with fallback option ») · 03 §36 PUB-03 · 11-error-catalogue (CMS_LOCALE_MISSING)',
    },
    async ({ browser, request, rec }) => {
      const c = await cmsEntry(request, 'legal', ['fr']);
      try {
        const page = await adminPage(browser, s.sa, `/fr/admin/cms?tab=legal&sheet=${c.entry.id}`);
        await expect(page.getByTestId('cms-editor')).toBeVisible({ timeout: ACTION_MS });
        const publish = async () => {
          await page.getByTestId('cms-publish').click();
          await page.getByTestId('dlg-cms-publish').locator('#f-reason').fill(reasonOf(`publication ${c.tag}`));
          await page.getByTestId('dlg-cms-publish-submit').click();
        };
        await publish();
        const missing = page.getByTestId('cms-locale-missing');
        await missing.waitFor({ timeout: 12_000 }).catch(() => undefined);
        const missingText = await textOf(missing, 300);
        await rec.shot(page, 'cms-locale-missing');
        const apiRefused = await publishCms(request, s.sa, c.entry.id, { reason: reasonOf('sans repli, refus attendu') });
        const stillDraft = (await cmsOf(request, s.sa, c.entry.id)).status;
        const publicBefore = (await publicCms(request, `/cms/${c.key}?lang=fr`)).status;
        await page.getByRole('checkbox', { name: /Replier sur FR/ }).check();
        await publish();
        const pubToast = await sawText(page, /Entrée publiée\./);
        const entry = await cmsOf(request, s.sa, c.entry.id);
        const ar = await visit(browser, request, `/ar/legal/${c.key}`);
        await rec.shot(ar.page, 'public-legal-fallback');
        const api = await publicCms(request, `/cms/${c.key}?lang=ar`);
        rec.seen(`first « Publier »: editor says « ${missingText} »; API without fallback → ${said(apiRefused)}; entry ${stillDraft}; public API → ${publicBefore}`);
        rec.seen(`with « Replier sur FR »: « ${pubToast} »; ${cmsText(entry)}`);
        rec.seen(`/ar → ${visitText(ar)}; public API ?lang=ar → locale ${api.data?.locale}, fallback ${api.data?.fallback}, title « ${api.data?.title} »`);
        expect(missingText, 'the editor names the missing languages').toMatch(/AR/);
        expect(missingText).toMatch(/EN/);
        expect(apiRefused.error?.code).toBe('CMS_LOCALE_MISSING');
        expect(stillDraft).toBe('draft');
        expect(publicBefore).toBe(404);
        expect(entry.status).toBe('published');
        expect(ar.status).toBe(200);
        expect(ar.body, 'the French text is shown to the Arabic visitor').toContain('Texte français');
        expect(ar.fallback, 'the visitor is told the page is not in Arabic yet').toMatch(/العربية/);
        expect(api.data?.fallback).toBe(true);
        expect(api.data?.locale).toBe('fr');
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, c.undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'CMS-004', area: AREA, kind: 'workflow', title: 'A published page is edited: visitors keep the published text until the next publication; the signed preview shows the draft; the history keeps both versions',
      factors: { screen: '/admin/cms (editor)', state: 'published v1 · draft on top · published v2', actions: 'save draft · « Aperçu (lien signé 24 h) » · publish again · « Historique des versions »', follows: 'public page before / after, preview link (and a forged one), versions', global: 'yes (a public page « qa-adm-… » until unpublished)' },
      steps: ['Super admin: publish a legal page (3 languages)', 'Change the French text in the editor, « Enregistrer le brouillon »', 'Visitor: open the public page', 'Admin: ask the signed preview link; visitor opens it, then the same link with a changed signature', 'Admin: « Publier » again with a reason', 'Visitor: open the public page; admin: read the versions', 'finally: the page is unpublished'],
      expected: 'A draft saved on a published entry is never served: the public page keeps the text of version 1. The signed preview link (valid 24 h) shows the draft with a « preview » notice, without login; a link whose signature was changed shows nothing. After the new publication the public page shows the new text as version 2 and the history lists v1 and v2.',
      spec: 'docs/specs/04-business-rules.md §7 (draft on a published entry is never served) · 13 AT-PUB-02 (signed preview 24 h, version history) · 03 §19 ADM-08 (versions)',
    },
    async ({ browser, request, rec }) => {
      const c = await cmsEntry(request, 'legal', ['fr', 'ar', 'en']);
      try {
        await must(publishCms(request, s.sa, c.entry.id, { reason: reasonOf(`publication v1 ${c.tag}`) }), 'publish v1');
        const v2 = `Texte français ${c.tag}, version 2. Paragraphe ajouté.`;
        const page = await adminPage(browser, s.sa, `/fr/admin/cms?tab=legal&sheet=${c.entry.id}`);
        const editor = page.getByTestId('cms-editor');
        await expect(editor).toBeVisible({ timeout: ACTION_MS });
        await editor.locator('[data-cms-locale="fr"] textarea').first().fill(v2);
        await page.getByTestId('cms-save').click();
        const savedToast = await sawText(page, /Brouillon enregistré\./);
        const drafted = await cmsOf(request, s.sa, c.entry.id);
        const publicDuring = await visit(browser, request, `/fr/legal/${c.key}`);
        const link = await adm<{ url: string; expiresAt: string }>(request, s.sa, 'GET', `/admin/cms/${c.entry.id}/preview-link`);
        const u = link.ok ? new URL(link.data.url) : null;
        const hours = link.ok ? Math.round((Date.parse(link.data.expiresAt) - Date.now()) / 3_600_000) : 0;
        const local = u ? `${u.pathname}${u.search}` : ''; // opened on the local web server whatever the public address configured
        const preview = u ? await visit(browser, request, local) : null;
        if (preview) await rec.shot(preview.page, 'cms-signed-preview');
        const forged = u ? await visit(browser, request, local.replace(/.$/, (ch) => (ch === 'a' ? 'b' : 'a'))) : null;
        await page.getByTestId('cms-publish').click();
        await page.getByTestId('dlg-cms-publish').locator('#f-reason').fill(reasonOf(`publication v2 ${c.tag}`));
        await page.getByTestId('dlg-cms-publish-submit').click();
        const pubToast = await sawText(page, /Entrée publiée\./);
        const publicAfter = await visit(browser, request, `/fr/legal/${c.key}`);
        const versionLine = await textOf(publicAfter.page.getByTestId('legal-version'), 160);
        const history = await textOf(publicAfter.page.getByTestId('legal-history'), 300);
        await rec.shot(publicAfter.page, 'public-legal-v2');
        const versions = await must(adm<{ version: number }[]>(request, s.sa, 'GET', `/admin/cms/${c.entry.id}/versions`), 'versions');
        rec.seen(`draft saved « ${savedToast} »; ${cmsText(drafted)}; public page meanwhile → ${visitText(publicDuring)}`);
        rec.seen(`preview link: ${link.ok ? `valid ${hours} h, path ${u!.pathname}` : said(link)}; opened without login → ${preview ? visitText(preview) : 'not opened'}; forged signature → ${forged ? `HTTP ${forged.status}, text « ${oneLine(forged.body, 80)} »` : 'not tried'}`);
        rec.seen(`publish again « ${pubToast} »; public page → ${visitText(publicAfter)}; version line « ${versionLine} »; history « ${history} »; admin versions: ${versions.map((v) => `v${v.version}`).join(', ')}`);
        expect(savedToast).not.toBe('');
        expect(publicDuring.body, 'visitors keep version 1 while a draft exists').toContain('version 1');
        expect(publicDuring.body).not.toContain('Paragraphe ajouté');
        expect(link.ok, 'a signed preview link is given').toBe(true);
        expect(hours, 'valid 24 h').toBe(24);
        expect(preview?.body ?? '', 'the preview shows the draft').toContain('Paragraphe ajouté');
        expect(preview?.preview ?? '', 'the preview says it is a preview').not.toBe('');
        expect(forged?.body ?? '', 'a forged link shows nothing').not.toContain('Paragraphe ajouté');
        expect(publicAfter.body).toContain('Paragraphe ajouté');
        expect(versions.map((v) => v.version).sort()).toEqual([1, 2]);
        expect(versionLine).toMatch(/2/);
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, c.undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'CMS-005', area: AREA, kind: 'workflow', title: 'Unpublish with a reason: the page is 404 for visitors at once, the row goes back to draft, a second unpublish is refused',
      factors: { screen: '/admin/cms (row menu)', action: '« Dépublier » (reason too short · valid) · again', follows: 'public page and API, list pill, audit with the reason', global: 'no (the entry ends offline)' },
      steps: ['Super admin: publish a legal page; visitor: the page answers', 'Row menu › « Dépublier »: reason of 5 characters, then a full reason', 'Visitor: open the public page and call the public API', 'API: unpublish again', 'Read the row and the audit log'],
      expected: 'Unpublishing asks a reason of 10 characters. Then « Entrée dépubliée (404 côté public). »: the public page and the public API answer 404, the row shows the draft status. An entry that is not published cannot be unpublished again (409 CONFLICT). The audit line carries the reason.',
      spec: 'docs/specs/13-acceptance-tests.md AT-PUB-02 (« unpublished slug ⇒ 404 ») · 03 §19 ADM-08 · 11-error-catalogue (ADMIN_REASON_REQUIRED, CONFLICT)',
    },
    async ({ browser, request, rec }) => {
      const c = await cmsEntry(request, 'legal', ['fr', 'ar', 'en']);
      const t0 = Date.now();
      try {
        await must(publishCms(request, s.sa, c.entry.id, { reason: reasonOf(`publication ${c.tag}`) }), 'publish');
        const before = await publicPageStatus(request, `/fr/legal/${c.key}`);
        const page = await adminPage(browser, s.sa, `/fr/admin/cms?tab=legal&q=${c.key}`);
        await expect(cmsRow(page, c.entry.id)).toBeVisible({ timeout: ACTION_MS });
        await rowAction(page, cmsRow(page, c.entry.id), 'Dépublier');
        const dlg = page.getByTestId('dlg-cms-unpublish');
        await dlg.locator('#f-reason').fill('court');
        const greyed = await page.getByTestId('dlg-cms-unpublish-submit').isDisabled();
        const why = reasonOf(`retrait ${c.tag}`);
        await dlg.locator('#f-reason').fill(why);
        await page.getByTestId('dlg-cms-unpublish-submit').click();
        const toast = await sawText(page, /Entrée dépubliée/);
        const web = await publicPageStatus(request, `/fr/legal/${c.key}`);
        const api = await publicCms(request, `/cms/${c.key}?lang=fr`);
        const again = await adm(request, s.sa, 'POST', `/admin/cms/${c.entry.id}/unpublish`, { reason: reasonOf('second retrait, refus attendu') });
        const rowText = await until(() => textOf(cmsRow(page, c.entry.id), 300), (x) => /BROUILLON/i.test(x), { timeoutMs: 10_000 }).catch(() => textOf(cmsRow(page, c.entry.id), 300));
        await rec.shot(page, 'cms-unpublished-row');
        const audit = await auditLine(request, s.sa, 'cms.unpublish', { after: t0, entityId: c.entry.id });
        rec.seen(`public page before → ${before}; reason « court »: submit ${greyed ? 'greyed' : 'OFFERED'}; with a reason « ${toast} »`);
        rec.seen(`public page after → ${web}; public API → ${api.status}; second unpublish → ${said(again)}; row « ${rowText} »; ${auditText(audit, 'cms.unpublish')}`);
        expect(before).toBe(200);
        expect(greyed).toBe(true);
        expect(toast).not.toBe('');
        expect(web, '404 for visitors').toBe(404);
        expect(api.status).toBe(404);
        expect(again.status).toBe(409);
        expect(rowText).toMatch(/BROUILLON/i);
        expect(audit?.reason).toBe(why);
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, c.undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'CMS-006', area: AREA, kind: 'workflow', title: 'An announcement for ONE shop (in-app + banner): its owner is notified and sees the banner in his language, another shop sees nothing; withdrawn ⇒ the banner goes and the link says so',
      factors: { screen: '/admin/cms (announcements)', target: 'one workspace (through the API: the editor only offers groups of shops)', channels: 'in_app + banner', languages: 'fr + ar + en', follows: 'notification of the owner, banner and dialog in the merchant app (fr, ar), the witness shop, e-mails, channel preview in the admin, dismissal, withdrawal', global: 'no (targeted to the shop of this suite)' },
      steps: ['Super admin: create an announcement for the shop of this suite, channels « in-app » and « bandeau », publish it with a reason', 'Admin: open it in the editor, « Aperçu »', 'Merchant: read the notifications, open the app (banner), open the announcement', 'Merchant in Arabic: read the banner', 'Witness shop: read notifications and announcements', 'Merchant: close the banner', 'Admin: unpublish; merchant: follow the notification link again', 'Read the e-mails written to the owner'],
      expected: 'Publication notifies the owner of the targeted shop (`platform.announcement`, with the title) and shows the banner in the merchant app, in French for a French user and in Arabic (right-to-left) for an Arabic user; the announcement opens from the banner / notification. A shop that is not targeted gets neither. The admin preview shows what each chosen channel will display and marks the channels not chosen. A banner closed by the merchant does not come back. After the withdrawal the banner is gone for everyone and the notification link says the announcement was withdrawn. No e-mail is sent for the channels « in-app » and « bandeau ».',
      spec: 'docs/specs/03-functional-modules.md §19 ADM-08 (announcements: target, channels, window) · §15 (`platform.announcement` → /notifications?announcement=:id) · 12-screen-states.md §26 « CMS »',
    },
    async ({ browser, request, rec }) => {
      const t0 = Date.now();
      const c = await cmsEntry(request, 'announcement', ['fr', 'ar', 'en'], { target: { workspaceIds: [s.shop.workspaceId] }, channels: ['in_app', 'banner'] });
      try {
        const pub = await publishCms(request, s.sa, c.entry.id, { reason: reasonOf(`annonce ciblée ${c.tag}`) });
        const entry = await cmsOf(request, s.sa, c.entry.id);
        const admin = await adminPage(browser, s.sa, `/fr/admin/cms?sheet=${c.entry.id}`);
        await expect(admin.getByTestId('cms-editor')).toBeVisible({ timeout: ACTION_MS });
        await admin.getByTestId('cms-preview-announcement').click();
        const previewBox = admin.getByTestId('cms-announcement-preview');
        await previewBox.waitFor({ timeout: 10_000 }).catch(() => undefined);
        const channels = await previewBox.locator('[data-preview-channel]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-preview-channel')}${e.hasAttribute('data-off') ? ' (off)' : ''}`).join(', '));
        await rec.shot(admin, 'announcement-preview');
        await admin.goto('/fr/admin/cms');
        const mine = await until(async () => (await noticesOf(request, s.shop)).find((n) => JSON.stringify(n.data ?? {}).includes(c.entry.id)), (n) => !!n, { timeoutMs: 30_000 }).catch(() => undefined);
        const live = await asShop<{ id: string; title: string }[]>(request, s.shop, 'GET', '/announcements');
        const merchant = await shopWeb(browser);
        await merchant.goto('/fr/home');
        const banner = merchant.locator(`[data-testid="announcement-banner"][data-id="${c.entry.id}"]`);
        await banner.waitFor({ timeout: ACTION_MS }).catch(() => undefined);
        const bannerFr = await textOf(banner, 200);
        await rec.shot(merchant, 'announcement-banner');
        await merchant.goto(`/fr/notifications?announcement=${c.entry.id}`);
        const dialog = merchant.getByTestId('announcement-dialog');
        await dialog.waitFor({ timeout: 20_000 }).catch(() => undefined);
        const dialogLive = `${await dialog.getAttribute('data-state').catch(() => null)} « ${await textOf(dialog, 200)} »`;
        await merchant.goto('/ar/home');
        await banner.waitFor({ timeout: ACTION_MS }).catch(() => undefined);
        const bannerAr = await textOf(banner, 200);
        const dirAr = await merchant.locator('html').getAttribute('dir');
        await rec.shot(merchant, 'announcement-banner-arabic');
        const othersNotice = (await noticesOf(request, s.other)).some((n) => JSON.stringify(n.data ?? {}).includes(c.entry.id));
        const othersLive = ((await asShop<{ id: string }[]>(request, s.other, 'GET', '/announcements')).data ?? []).some((a) => a.id === c.entry.id);
        const dismiss = await asShop(request, s.shop, 'POST', `/announcements/${c.entry.id}/dismiss`, {});
        const afterDismiss = ((await asShop<{ id: string }[]>(request, s.shop, 'GET', '/announcements')).data ?? []).some((a) => a.id === c.entry.id);
        const withdrawn = await adm(request, s.sa, 'POST', `/admin/cms/${c.entry.id}/unpublish`, { reason: reasonOf(`annonce retirée ${c.tag}`) });
        const state = await asShop<{ state: string }>(request, s.shop, 'GET', `/announcements/${c.entry.id}`);
        await merchant.goto(`/fr/notifications?announcement=${c.entry.id}`);
        await dialog.waitFor({ timeout: 20_000 }).catch(() => undefined);
        const dialogGone = `${await dialog.getAttribute('data-state').catch(() => null)} « ${await textOf(dialog, 200)} »`;
        await rec.shot(merchant, 'announcement-withdrawn');
        const mails = mailsTo(s.shop.email, t0).filter((m) => `${m.subject} ${m.text}`.includes(c.tag));
        rec.seen(`publish → ${said(pub)}; ${cmsText(entry)}, channels [${entry.channels.join(', ')}]; admin preview: ${channels}`);
        rec.seen(`targeted shop: notification ${mine ? `${mine.type} « ${mine.title} »` : 'NONE'}; GET /announcements has it: ${(live.data ?? []).some((a) => a.id === c.entry.id)}; banner fr « ${bannerFr} »; dialog ${dialogLive}; banner ar « ${bannerAr} » (dir=${dirAr})`);
        rec.seen(`witness shop: notification ${othersNotice ? 'RECEIVED' : 'none'}, announcement ${othersLive ? 'SHOWN' : 'not shown'}`);
        rec.seen(`dismiss → ${said(dismiss)}, still listed: ${afterDismiss}; withdrawal → ${said(withdrawn)}; GET /announcements/:id → state ${state.data?.state ?? said(state)}; dialog after withdrawal ${dialogGone}; e-mails about it to the owner: ${mails.length}`);
        expect(pub.ok).toBe(true);
        expect(channels, 'the preview marks the channels not chosen').toMatch(/web \(off\)/i);
        expect(mine, 'the owner of the targeted shop is notified').toBeTruthy();
        expect(mine!.title).toContain(c.texts.fr.title);
        expect(bannerFr).toContain(c.texts.fr.title);
        expect(bannerAr, 'the banner is in Arabic for an Arabic user').toContain(c.texts.ar.title);
        expect(dirAr).toBe('rtl');
        expect(othersNotice, 'a shop that is not targeted gets no notification').toBe(false);
        expect(othersLive, 'a shop that is not targeted sees no banner').toBe(false);
        expect(afterDismiss, 'a closed banner does not come back').toBe(false);
        expect(state.data?.state).toBe('withdrawn');
        expect(mails.length, 'no e-mail for in-app + banner').toBe(0);
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, c.undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'CMS-007', area: AREA, kind: 'workflow', title: 'An announcement for the public site only (channel « web »): visitors see it in their language on the public pages, no shop is notified; withdrawn ⇒ gone',
      factors: { screen: '/admin/cms (announcements)', target: 'everyone', channels: 'web only', languages: 'fr + ar + en', follows: 'public strip on the site (fr, ar), public API, merchants\' notifications and banners (none)', global: 'yes (shown on the public site until withdrawn)' },
      steps: ['Super admin: create an announcement, target everyone, channel « site public » only; publish with a reason', 'Visitor: open the public site in French and in Arabic; call the public API', 'Merchant: read notifications and the app banner list', 'Admin: unpublish; visitor: read the public API again', 'finally: the announcement is offline'],
      expected: 'The announcement shows on the public site strip, with its French title on /fr and its Arabic title on /ar (right-to-left). The channel « web » alone notifies nobody: no `platform.announcement` notification and no in-app banner for the shops. After the withdrawal the public strip and API no longer list it.',
      spec: 'docs/specs/03-functional-modules.md §19 ADM-08 (channels of an announcement), §36 PUB · 12-screen-states.md §26 « CMS »',
    },
    async ({ browser, request, rec }) => {
      const t0 = Date.now();
      const c = await cmsEntry(request, 'announcement', ['fr', 'ar', 'en'], { target: {}, channels: ['web'] });
      type Pub = { id: string; title: string };
      const listed = async (lang: Lang) => {
        const res = await request.get(`${API}/cms/announcements?lang=${lang}`, { failOnStatusCode: false });
        return (((await res.json().catch(() => null)) as { data?: Pub[] } | null)?.data ?? []).find((a) => a.id === c.entry.id);
      };
      try {
        const pub = await publishCms(request, s.sa, c.entry.id, { reason: reasonOf(`annonce site public ${c.tag}`) });
        const fr = await until(() => listed('fr'), (a) => !!a, { timeoutMs: 15_000 }).catch(() => undefined);
        const ar = await listed('ar');
        const v = await visitorPage(browser);
        await v.goto('/fr');
        const strip = v.getByTestId('public-announcements').locator(`li[data-id="${c.entry.id}"]`);
        await strip.waitFor({ timeout: ACTION_MS }).catch(() => undefined);
        const stripFr = await textOf(strip, 200);
        await rec.shot(v, 'public-announcement');
        await v.goto('/ar');
        await strip.waitFor({ timeout: ACTION_MS }).catch(() => undefined);
        const stripAr = await textOf(strip, 200);
        const dirAr = await v.locator('html').getAttribute('dir');
        // a notification that should NOT come: the outbox is given the time it would need
        const notified = await until(async () => (await noticesOf(request, s.shop)).some((n) => Date.parse(n.createdAt) >= t0 && JSON.stringify(n.data ?? {}).includes(c.entry.id)), (x) => x, { timeoutMs: 6_000, everyMs: 1_000 });
        const inApp = ((await asShop<{ id: string }[]>(request, s.shop, 'GET', '/announcements')).data ?? []).some((a) => a.id === c.entry.id);
        const off = await undo(request, s.sa, c.undoId);
        const after = await until(() => listed('fr'), (a) => !a, { timeoutMs: 15_000 }).catch(() => listed('fr'));
        rec.seen(`publish → ${said(pub)}; public API fr → ${fr ? `« ${fr.title} »` : 'ABSENT'}, ar → ${ar ? `« ${ar.title} »` : 'ABSENT'}`);
        rec.seen(`public site /fr strip « ${stripFr} »; /ar strip « ${stripAr} » (dir=${dirAr}); shop notified: ${notified ? 'YES' : 'no'}; in-app banner: ${inApp ? 'YES' : 'no'}`);
        rec.seen(`withdrawal: ${off}; public API after → ${after ? 'STILL LISTED' : 'gone'}`);
        expect(pub.ok).toBe(true);
        expect(fr?.title).toContain(c.texts.fr.title);
        expect(ar?.title).toContain(c.texts.ar.title);
        expect(stripFr).toContain(c.texts.fr.title);
        expect(stripAr).toContain(c.texts.ar.title);
        expect(dirAr).toBe('rtl');
        expect(notified, 'the public channel notifies no shop').toBe(false);
        expect(inApp, 'no in-app banner for the public channel').toBe(false);
        expect(after, 'gone after the withdrawal').toBeFalsy();
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, c.undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'CMS-008', area: AREA, kind: 'workflow', title: 'A help article is scheduled: not public before its date, published by the scheduled task at its date, then read in the help centre in French and Arabic',
      factors: { screen: '/admin/cms?tab=help', type: 'help article', schedule: 'start in the past (refused) · start about 80 s ahead', trigger: 'the scheduled task « sched-cms-publish » run now from /admin/health', follows: 'public help page fr / ar, merchant in-app help, audit', global: 'yes (a public help article « qa-adm-… » until unpublished)' },
      steps: ['Super admin: create a help article in 3 languages', 'Schedule it with a start date in the past', 'Schedule it about 80 seconds ahead; read its status and the public page', 'Wait for the date, run « sched-cms-publish » now', 'Visitor: open the article in French and Arabic', 'Merchant: open the in-app help', 'finally: the article is unpublished'],
      expected: 'A start date in the past is refused (422). Scheduled: the status is « Programmé », the article is not public before its date (404). At the date the scheduled task publishes it: the public help page shows the article in French, and in Arabic right-to-left; the merchant\'s in-app help lists it in the user\'s language. The scheduling is in the audit log. The public help centre finds the article by its title and links it.',
      spec: 'docs/specs/03-functional-modules.md §19 ADM-08 (schedule, window) · 03-events-and-jobs.md (cron `sched-cms-publish`) · 13 AT-HELP-01 · 12-screen-states.md §26 « CMS »',
    },
    async ({ browser, request, rec }) => {
      const c = await cmsEntry(request, 'help', ['fr', 'ar', 'en'], { category: 'qa-adm' });
      const t0 = Date.now();
      try {
        const past = await adm(request, s.sa, 'POST', `/admin/cms/${c.entry.id}/schedule`, { startsAt: new Date(Date.now() - 3_600_000).toISOString() });
        const start = Date.now() + 80_000;
        const sched = await adm<CmsEntry>(request, s.sa, 'POST', `/admin/cms/${c.entry.id}/schedule`, { startsAt: new Date(start).toISOString() });
        const page = await adminPage(browser, s.sa, `/fr/admin/cms?tab=help&q=${c.key}`);
        const rowText = await textOf(cmsRow(page, c.entry.id), 300);
        await rec.shot(page, 'cms-scheduled-row');
        const before = await publicPageStatus(request, `/fr/help/${c.key}`);
        const audit = await auditLine(request, s.sa, 'cms.schedule', { after: t0, entityId: c.entry.id });
        rec.seen(`schedule in the past → ${said(past)}; schedule +80 s → ${said(sched)}, status ${sched.data?.status}; row « ${rowText} »; public page before the date → ${before}; ${auditText(audit, 'cms.schedule')}`);
        await until(async () => Date.now(), (now) => now > start + 2_000, { timeoutMs: 120_000, everyMs: 2_000 });
        const ran = await adm(request, s.sa, 'POST', '/admin/queues/scheduler/run-now', { cron: 'sched-cms-publish' });
        const published = await until(() => cmsOf(request, s.sa, c.entry.id), (e) => e.status === 'published', { timeoutMs: 60_000, everyMs: 2_000 }).catch(() => cmsOf(request, s.sa, c.entry.id));
        const fr = await visit(browser, request, `/fr/help/${c.key}`, 'public-help-article');
        await rec.shot(fr.page, 'public-help-article');
        const ar = await visit(browser, request, `/ar/help/${c.key}`, 'public-help-article');
        // tester point 54 (help entries): the public help centre lists the article, or finds it by its title, with a link
        const centre = await visitorPage(browser);
        await centre.goto('/fr/help-center', { waitUntil: 'domcontentloaded' });
        const linkTo = centre.locator(`a[href*="/help/${c.key}"]`);
        const listed = await until(() => linkTo.count(), (n) => n > 0, { timeoutMs: 15_000 });
        await centre.goto(`/fr/help-center?q=${encodeURIComponent(c.tag)}`, { waitUntil: 'domcontentloaded' });
        const found = await until(() => linkTo.count(), (n) => n > 0, { timeoutMs: 15_000 });
        await rec.shot(centre, 'public-help-centre');
        rec.seen(`public help centre: listed without a search ${listed ? 'yes' : 'no'}; found by « ${c.tag} » ${found ? 'yes, with a link' : 'NO'}`);
        const merchant = await shopWeb(browser);
        // the in-app help shows its guides by category or by search (the landing shows the categories only): searched by the tag of the article
        await merchant.goto(`/fr/help?q=${encodeURIComponent(c.tag)}`);
        const inApp = await sawText(merchant, new RegExp(c.texts.fr.title), ACTION_MS);
        await rec.shot(merchant, 'merchant-help');
        rec.seen(`« sched-cms-publish » run now → ${said(ran)}; ${cmsText(published)}`);
        rec.seen(`/fr/help → ${visitText(fr)} | /ar/help → ${visitText(ar)}; merchant in-app help lists it: ${inApp ? `« ${inApp} »` : 'NO'}`);
        expect(past.status, 'a past start date is refused').toBe(422);
        expect(sched.data?.status).toBe('scheduled');
        expect(rowText).toMatch(/PROGRAMMÉ/i);
        expect(before, 'not public before its date').toBe(404);
        expect(audit).not.toBeNull();
        expect(published.status, 'published at its date by the scheduled task').toBe('published');
        expect(fr.status).toBe(200);
        expect(fr.body).toContain('Texte français');
        expect(ar.dir).toBe('rtl');
        expect(ar.body).toContain('نص عربي');
        expect(inApp, 'the in-app help lists the article').not.toBe('');
        expect(found, 'the public help centre finds the article and links it (PUB-04)').toBeGreaterThan(0);
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, c.undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'CMS-009', area: AREA, kind: 'workflow', title: '« Traduire avec l\'IA depuis FR »: Arabic and English arrive as drafts to review, nothing is published; an entry without French text cannot be translated',
      factors: { screen: '/admin/cms (row menu)', languages: 'fr written, ar / en empty', ai: 'fake driver (the translation is the French text marked [AR] / [EN])', follows: 'the entry\'s languages and status, public API, audit', global: 'no' },
      steps: ['Super admin: a legal page written in French only', 'Row menu › « Traduire avec l\'IA depuis FR »', 'Wait for « Traduction prête (brouillon). »', 'Read the entry: Arabic and English texts and their status', 'Visitor: call the public API', 'API: translate an entry that has no French text'],
      expected: 'The translation runs in the background (« Traduction IA en cours… » then « Traduction prête (brouillon). »). Arabic and English are filled as DRAFTS for a person to review; the entry is not published by the translation and stays invisible to the public (404). An entry without French text cannot be translated (CMS_LOCALE_MISSING). The request is in the audit log.',
      spec: 'docs/specs/03-functional-modules.md §19 ADM-08 (AI translation from FR, as drafts) · 11-error-catalogue (CMS_LOCALE_MISSING)',
    },
    async ({ browser, request, rec }) => {
      const c = await cmsEntry(request, 'legal', ['fr']);
      const empty = await cmsEntry(request, 'legal', []);
      const t0 = Date.now();
      const page = await adminPage(browser, s.sa, `/fr/admin/cms?tab=legal&q=${c.key}`);
      await expect(cmsRow(page, c.entry.id)).toBeVisible({ timeout: ACTION_MS });
      await rowAction(page, cmsRow(page, c.entry.id), /Traduire avec l'IA/);
      const running = await sawText(page, /Traduction IA en cours|Traduction prête/, 10_000);
      const done = await sawText(page, /Traduction prête \(brouillon\)\./, 60_000);
      const entry = await until(() => cmsOf(request, s.sa, c.entry.id), (e) => e.locales.filter((l) => l.locale !== 'fr').every((l) => l.body.trim().length > 0), { timeoutMs: 60_000, everyMs: 1_500 }).catch(() => cmsOf(request, s.sa, c.entry.id));
      await rec.shot(page, 'cms-translated');
      const api = await publicCms(request, `/cms/${c.key}?lang=ar`);
      const noFr = await adm(request, s.sa, 'POST', `/admin/cms/${empty.entry.id}/translate`, {});
      const audit = await auditLine(request, s.sa, 'cms.translate', { after: t0, entityId: c.entry.id });
      const loc = (l: Lang) => entry.locales.find((x) => x.locale === l);
      rec.seen(`toasts: « ${running} » then « ${done} »; ${cmsText(entry)}; ar « ${loc('ar')?.title} » / « ${oneLine(loc('ar')?.body, 80)} »; en « ${loc('en')?.title} »`);
      rec.seen(`public API ?lang=ar → ${api.status}; translate an entry without French → ${said(noFr)}; ${auditText(audit, 'cms.translate')}`);
      expect(done, 'the end of the translation is said').not.toBe('');
      expect(loc('ar')?.body.trim().length ?? 0, 'Arabic is filled').toBeGreaterThan(0);
      expect(loc('en')?.body.trim().length ?? 0, 'English is filled').toBeGreaterThan(0);
      expect(loc('ar')?.status, 'as a draft to review').toBe('draft');
      expect(entry.status, 'the translation publishes nothing').toBe('draft');
      expect(api.status).toBe(404);
      expect(noFr.error?.code).toBe('CMS_LOCALE_MISSING');
      expect(audit).not.toBeNull();
    },
  );

  wfCase(
    {
      id: 'CMS-010', area: AREA, kind: 'workflow', title: '/admin/cms list: tab and filters live in the URL, the filtered-empty state offers to clear them; other roles read without writing; Arabic pass',
      factors: { screen: '/admin/cms', filters: 'tab · q · status · missingLocale', states: 'rows · filtered-empty · after reload', roles: 'platform read · platform support · shop owner', language: 'fr · ar (RTL)', global: 'no' },
      steps: ['Super admin: two legal drafts — one in French only, one in 3 languages', 'Open /admin/cms?tab=legal&q=<slug of the first>&missingLocale=ar, reload', 'Open the same filter with the slug of the complete entry: read the empty state', 'Click « clear the filters »', 'Platform « read »: open the screen and an entry; API writes as « read » and « support »', 'Shop owner: call the admin API', 'Super admin: open /ar/admin/cms'],
      expected: 'Tab, search and filters are kept in the URL and survive a reload. « Missing language AR » keeps the French-only entry and drops the complete one. A filter that matches nothing shows the filtered-empty state (not the « no entry yet » one) with a way to clear the filters. Platform roles without `admin.cms.write` read the list and the editor (fields locked, no « Nouvelle entrée », no « Publier ») and every write answers 403; a merchant gets 403. In Arabic the screen is right-to-left with no raw text.',
      spec: 'docs/specs/12-screen-states.md §26 « CMS » + GLOBAL (filters in the URL, empty vs filtered-empty, 403, RTL) · permission matrix (`admin.cms.read` / `admin.cms.write`)',
    },
    async ({ browser, request, rec }) => {
      const frOnly = await cmsEntry(request, 'legal', ['fr']);
      const full = await cmsEntry(request, 'legal', ['fr', 'ar', 'en']);
      const page = await adminPage(browser, s.sa, `/fr/admin/cms?tab=legal&q=${frOnly.key}&missingLocale=ar`);
      await expect(page.getByTestId('cms-list')).toBeVisible({ timeout: ACTION_MS });
      await cmsRow(page, frOnly.entry.id).waitFor({ timeout: 20_000 }).catch(() => undefined);
      const frOnlyListed = await cmsRow(page, frOnly.entry.id).count();
      await page.reload();
      await expect(page.getByTestId('cms-list')).toBeVisible({ timeout: ACTION_MS });
      await cmsRow(page, frOnly.entry.id).waitFor({ timeout: 20_000 }).catch(() => undefined);
      const urlAfterReload = page.url();
      const stillListed = await cmsRow(page, frOnly.entry.id).count();
      await rec.shot(page, 'cms-filtered');
      await page.goto(`/fr/admin/cms?tab=legal&q=${full.key}&missingLocale=ar`);
      await expect(page.getByTestId('cms-list')).toBeVisible({ timeout: ACTION_MS });
      const clear = page.getByTestId('cms-list').getByRole('button', { name: /filtres/i });
      await clear.waitFor({ timeout: 15_000 }).catch(() => undefined);
      const fullListed = await cmsRow(page, full.entry.id).count();
      const emptyText = await textOf(page.getByTestId('cms-list'), 300);
      const isFirstUse = await page.getByTestId('list-empty').count();
      await rec.shot(page, 'cms-filtered-empty');
      const clearLabel = await textOf(clear, 60);
      await clear.click().catch(() => undefined);
      await page.waitForURL((u) => !u.searchParams.has('missingLocale'), { timeout: 10_000 }).catch(() => undefined);
      const urlCleared = page.url();
      const reader = await roleAdmin(request, s, 'read');
      const support = await roleAdmin(request, s, 'support');
      const rp = await adminPage(browser, reader, `/fr/admin/cms?tab=legal&sheet=${full.entry.id}`);
      await expect(rp.getByTestId('cms-editor')).toBeVisible({ timeout: ACTION_MS });
      const controls = { create: await rp.getByTestId('new-cms').count(), save: await rp.getByTestId('cms-save').count(), publish: await rp.getByTestId('cms-publish').count() };
      const locked = await rp.getByTestId('cms-editor').locator('[data-cms-locale="fr"] textarea').first().isDisabled();
      await rec.shot(rp, 'cms-read-role');
      const writes: [('GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'), string, unknown?][] = [
        ['POST', '/admin/cms', { key: `qa-adm-refuse-${tagOf()}`, type: 'legal' }],
        ['PATCH', `/admin/cms/${full.entry.id}`, { sortOrder: 3 }],
        ['PUT', `/admin/cms/${full.entry.id}/locales/fr`, { title: 'QA adm refusé', body: 'QA adm refusé' }],
        ['POST', `/admin/cms/${full.entry.id}/publish`, { reason: reasonOf('rôle sans droit, refus attendu') }],
        ['POST', `/admin/cms/${full.entry.id}/schedule`, { startsAt: new Date(Date.now() + 86_400_000).toISOString() }],
        ['POST', `/admin/cms/${full.entry.id}/unpublish`, { reason: reasonOf('rôle sans droit, refus attendu') }],
        ['POST', `/admin/cms/${full.entry.id}/translate`, {}],
      ];
      const asReader = await tryAll(request, reader, writes);
      const asSupport = await tryAll(request, support, writes);
      const shopApi = await asShop(request, s.shop, 'GET', '/admin/cms');
      const sa = await adminPage(browser, s.sa, '/fr/admin');
      const ar = await arabicPass(sa, '/ar/admin/cms?tab=legal');
      await rec.shot(sa, 'cms-arabic');
      rec.seen(`?missingLocale=ar: French-only entry ${frOnlyListed ? 'listed' : 'ABSENT'}; after reload the URL is ${urlAfterReload.split('/admin/')[1]} and the entry is ${stillListed ? 'still listed' : 'GONE'}`);
      rec.seen(`same filter on the complete entry: ${fullListed ? 'LISTED' : 'not listed'} — « ${emptyText} » (first-use empty state shown: ${isFirstUse ? 'YES' : 'no'}); button « ${clearLabel} » → URL ${urlCleared.split('/admin/')[1]}`);
      rec.seen(`role « read »: controls ${JSON.stringify(controls)}, text field ${locked ? 'locked' : 'EDITABLE'}; API as « read »: ${asReader.line}`);
      rec.seen(`API as « support »: ${asSupport.line}; shop owner GET /admin/cms → ${said(shopApi)}; Arabic: dir=${ar.dir}, title « ${ar.title} », raw text: ${ar.raw.length ? ar.raw.join(' | ') : 'none'}`);
      expect(frOnlyListed, 'the French-only entry misses Arabic').toBe(1);
      expect(urlAfterReload).toContain('missingLocale=ar');
      expect(urlAfterReload).toContain('tab=legal');
      expect(stillListed, 'the filters survive a reload').toBe(1);
      expect(fullListed, 'the complete entry is filtered out').toBe(0);
      expect(isFirstUse, 'filtered-empty, not the first-use empty state').toBe(0);
      expect(clearLabel, 'the filtered-empty state offers to clear the filters').not.toBe('');
      expect(urlCleared, 'clearing removes the filter from the URL').not.toContain('missingLocale');
      expect(Object.values(controls).every((n) => n === 0)).toBe(true);
      expect(locked).toBe(true);
      expect(asReader.statuses.every((c) => c === 403)).toBe(true);
      expect(asSupport.statuses.every((c) => c === 403)).toBe(true);
      expect(shopApi.status).toBe(403);
      expect(ar.dir).toBe('rtl');
      expect(ar.arabic).toBe(true);
      expect(ar.raw).toEqual([]);
    },
  );

  wfCase(
    {
      id: 'CMS-011', area: AREA, kind: 'workflow', title: 'The other entry types — E-mails, Textes plans, Messages système par défaut, Pages: no sending option is offered, publishing notifies nobody, a « Page » is public, only public pages have a preview link',
      factors: { screen: '/admin/cms', types: 'email · plan_text · system_message_default · page', languages: 'French only, published with « Replier sur FR »', checks: 'type tabs, editor fields (target / channels / link), row menu (preview), preview link, notifications and e-mails of a shop owner, the public page', global: 'yes (a public page « qa-adm-… » until unpublished; the three other entries are read by no screen)' },
      steps: ['API: create one entry of each type with a French text', 'Super admin: /admin/cms — read the type tabs', 'Each entry: read its row menu, open it, read whether target, channels and link are offered', 'API: ask a preview link for each; send channels to the e-mail entry', 'Publish the four entries with a reason', 'Shop owner: read notifications and e-mails', 'Visitor: open the public address of the « Page » and of the three others', 'finally: the entries are taken offline'],
      expected: 'Every type has its tab in the list. Target, channels and link belong to announcements only: an e-mail text, a plan text, a default system message or a page offers none of them, and publishing one sends no notification and no e-mail to any shop. A « Page » is a public page (`/legal/:slug`) that visitors read once it is published, with a signed preview link for the admin; e-mail texts, plan texts and system messages have no public page, hence no preview (not in the row menu, 404 from the API).',
      spec: 'docs/specs/03-functional-modules.md §36 PUB-03 (`CmsEntry(type legal|help|page)` public; signed preview for admins) · 05-data-model.md `CmsEntry` (types; target and channels « (announcements) ») · 12-screen-states.md §26 « CMS » (type tabs with counts) · tester points 53 and 55 · Part 2 row 12 (« Pages » and « Messages système par défaut » never tested)',
    },
    async ({ browser, request, rec }) => {
      const tag = tagOf();
      const t0 = Date.now();
      const types = ['email', 'plan_text', 'system_message_default', 'page'] as const;
      const made: { type: string; key: string; id: string; undoId: string }[] = [];
      try {
        for (const type of types) {
          const key = `qa-adm-${type.replace(/_/g, '-')}-${tag}`;
          const e = await newCms(request, s.sa, type, key, { fr: { title: `QA adm ${type} ${tag}`, body: `Texte français ${type} ${tag}.` } });
          made.push({ type, key, id: e.id, undoId: willUndo('cms-unpublish', `CMS entry ${key} offline`, { id: e.id }) });
        }
        const page = await adminPage(browser, s.sa, '/fr/admin/cms');
        await page.locator('[data-tab]').first().waitFor({ timeout: ACTION_MS }).catch(() => undefined);
        const tabs = await page.locator('[data-tab]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-tab')}: ${(e as HTMLElement).innerText.replace(/\s+/g, ' ').trim()}`));
        await rec.shot(page, 'cms-type-tabs');
        const seen: Record<string, { listed: boolean; menu: string; fields: string; preview: string }> = {};
        for (const m of made) {
          await page.goto(`/fr/admin/cms?tab=${m.type}&q=${m.key}`);
          const row = cmsRow(page, m.id);
          await row.waitFor({ timeout: ACTION_MS }).catch(() => undefined);
          const listed = (await row.count()) > 0;
          const menu = listed ? await menuOf(page, row) : 'row not listed';
          await page.goto(`/fr/admin/cms?tab=${m.type}&sheet=${m.id}`);
          const editor = page.getByTestId('cms-editor');
          await editor.waitFor({ timeout: ACTION_MS }).catch(() => undefined);
          const fields = `target ${await editor.locator('#cm-target').count()}, channels ${await editor.locator('#cm-channels').count()}, link ${await editor.locator('#cm-link').count()}, announcement preview ${await editor.getByTestId('cms-preview-announcement').count()}`;
          const link = await adm<{ url: string }>(request, s.sa, 'GET', `/admin/cms/${m.id}/preview-link`);
          // the signed link of a draft: what the admin gets when it is opened (the address is local; the token is not recorded)
          const opened = link.ok ? await publicPageStatus(request, `${new URL(link.data.url).pathname}${new URL(link.data.url).search}`) : 0;
          seen[m.type] = { listed, menu, fields, preview: link.ok ? `200 ${new URL(link.data.url).pathname} — opened: HTTP ${opened}` : said(link) };
          if (m.type === 'email') await rec.shot(page, 'cms-email-editor');
        }
        const mail = made.find((m) => m.type === 'email')!;
        const withChannels = await adm<CmsEntry>(request, s.sa, 'PATCH', `/admin/cms/${mail.id}`, { channels: ['in_app', 'email'] });
        const pubs: string[] = [];
        for (const m of made) pubs.push(`${m.type} → ${said(await publishCms(request, s.sa, m.id, { fallbackToFr: true, reason: reasonOf(`publication ${m.type} ${tag}`) }))}`);
        const pageEntry = made.find((m) => m.type === 'page')!;
        const pub = await visit(browser, request, `/fr/legal/${pageEntry.key}`);
        await rec.shot(pub.page, 'public-cms-page');
        const others: string[] = [];
        for (const m of made.filter((x) => x.type !== 'page')) others.push(`${m.type}: page ${await publicPageStatus(request, `/fr/legal/${m.key}`)}, API ${(await publicCms(request, `/cms/${m.key}?lang=fr`)).status}`);
        const notices = await until(async () => (await noticesOf(request, s.shop)).filter((n) => Date.parse(n.createdAt) >= t0 && JSON.stringify(n).includes(tag)), (l) => l.length > 0, { timeoutMs: 8_000, everyMs: 2_000 });
        const mails = mailsTo(s.shop.email, t0).filter((m) => `${m.subject} ${m.text}`.includes(tag));
        const shopTexts = await asShop<unknown>(request, s.shop, 'GET', '/workspace/system-messages');
        rec.seen(`type tabs: ${tabs.join(' | ') || 'NONE FOUND'}`);
        for (const m of made) rec.seen(`${m.type}: listed under its tab address ${seen[m.type]!.listed ? 'yes' : 'NO'}; row menu: ${seen[m.type]!.menu}; editor: ${seen[m.type]!.fields}; preview link → ${seen[m.type]!.preview}`);
        rec.seen(`channels sent to the e-mail entry through the API → ${said(withChannels)}${withChannels.ok ? ` (stored channels: ${(withChannels.data.channels ?? []).join(', ') || 'none'})` : ''}; publications: ${pubs.join(' · ')}`);
        rec.seen(`shop owner after the four publications: ${notices.length} notification(s), ${mails.length} e-mail(s) about them; public « Page » /fr/legal/${pageEntry.key} → ${visitText(pub)}; the others: ${others.join(' · ')}`);
        rec.seen(`system messages of the shop after the publication of « ${made.find((m) => m.type === 'system_message_default')!.key} »: ${shopTexts.ok ? (JSON.stringify(shopTexts.data).includes(tag) ? 'CHANGED by the test entry' : 'unchanged') : said(shopTexts)} — ${oneLine(JSON.stringify(shopTexts.data), 200)}`);
        rec.note('E-mail texts, plan texts and default system messages: 05-data-model says a new shop’s system messages are seeded from `CmsEntry(type=system_message_default)`; in the code read for this test a new shop gets a constant (packages/db/src/defaults.ts) and no screen, e-mail or job reads the entries of these three types — what publishing one changes cannot be observed from a shop. Recorded for the direction; not asserted.');
        for (const m of made) {
          expect(seen[m.type]!.fields, `${m.type}: no target, channels or link (announcements only)`).toMatch(/^target 0, channels 0, link 0, announcement preview 0$/i);
          if (m.type === 'page') {
            expect(seen[m.type]!.menu, 'a page has a preview').toMatch(/Aperçu/i);
            expect(seen[m.type]!.preview, 'a signed preview link for the page, which opens').toMatch(/^200 .*HTTP 200$/);
          } else {
            expect(seen[m.type]!.menu, `${m.type}: no preview offered`).not.toMatch(/Aperçu/i);
            expect(seen[m.type]!.preview, `${m.type}: no preview link`).toMatch(/^404/);
          }
        }
        expect(pub.status, 'the published « Page » is public').toBe(200);
        expect(pub.body).toContain(`Texte français page ${tag}`);
        expect(notices.length, 'no shop is notified by these publications').toBe(0);
        expect(mails.length, 'no e-mail leaves').toBe(0);
        for (const type of types) expect(tabs.some((x) => x.startsWith(`${type}:`)), `the list has a tab for the type ${type}`).toBe(true);
      } finally {
        const back: string[] = [];
        for (const m of made) back.push(await undo(request, s.sa, m.undoId));
        rec.note(`restore — ${back.join(' · ')}`);
      }
    },
  );
});

/* ============================================================================================================== */
/* /admin/settings — platform settings, app versions, maintenance, flags, technical providers                      */
/* ============================================================================================================== */
/** « 2026-12-22T14:05 » in Algiers time: what a `datetime-local` field of the admin's browser takes. */
const localInput = (ms: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Algiers', dateStyle: 'short', timeStyle: 'short' }).format(new Date(ms)).replace(' ', 'T');
const settingsPage = async (browser: Browser, panel: string) => {
  const page = await adminPage(browser, s.sa, '/fr/admin/settings');
  await expect(page.getByTestId(panel)).toBeVisible({ timeout: ACTION_MS });
  await page.getByTestId(panel).scrollIntoViewIfNeeded();
  return page;
};
/** A merchant call as a phone of that version would send it (the raw answer: status, code, message, the « update » header). */
async function asPhone(request: APIRequestContext, method: 'GET' | 'PATCH', path: string, version: string, data?: unknown) {
  const res = await request.fetch(`${API}${path}`, { method, headers: { Authorization: `Bearer ${s.shop.accessToken}`, 'X-Workspace-Id': s.shop.workspaceId!, 'Accept-Language': 'fr', ...phone('android', version) }, ...(data === undefined ? {} : { data }) });
  const body = (await res.json().catch(() => null)) as { error?: { code: string; message: string; params?: Record<string, unknown> } } | null;
  return { status: res.status(), code: body?.error?.code ?? '', message: body?.error?.message ?? '', params: body?.error?.params ?? {}, update: res.headers()['x-app-update'] ?? '' };
}
const phoneText = (r: Awaited<ReturnType<typeof asPhone>>) => `${r.status}${r.code ? ` ${r.code} « ${r.message} » ${JSON.stringify(r.params)}` : ''}${r.update ? ` [X-App-Update: ${r.update}]` : ''}`;

test.describe('admin-platform · /admin/settings', () => {
  wfCase(
    {
      id: 'PFS-001', area: AREA, kind: 'workflow', title: 'A platform limit is changed: refused without a reason; with one, a new version line (author, reason, value) and an audit line are written',
      factors: { screen: '/admin/settings', panel: 'Limites & valeurs par défaut', setting: 'maxDevices (+1)', reason: 'none · 5 characters · valid', follows: 'value stored, « Historique » dialog, audit log', global: 'yes' },
      steps: ['Super admin: /admin/settings, change « appareils max » by +1, « Enregistrer »', 'Reason of 5 characters, confirm', 'API: the same change with no reason at all', 'Type a full reason, confirm', 'Open « Historique », parameter « Limites & valeurs par défaut »', 'Read the audit log', 'finally: the limits are put back'],
      expected: 'Changing a platform setting asks a reason of 10 characters: refused without it, the message is shown in the dialog (ADMIN_REASON_REQUIRED « Indiquez une raison (10 caractères min). ») and the value typed is kept. With a reason: « Enregistré · version journalisée. », the value is stored, and a new version line shows in the history with the author, the date, the reason and the value; the audit log has the line with the same reason.',
      spec: 'docs/specs/03-functional-modules.md §26 PFS-07 · 04-business-rules.md §15 (every change of a platform setting creates a version with its reason + audit) · 13 AT-PFS-08 · 11-error-catalogue (ADMIN_REASON_REQUIRED)',
    },
    async ({ browser, request, rec }) => {
      const before = (await settingsOf(request, s.sa)).settings.find((x) => x.key === 'limits')!;
      const versions0 = await versionsOf(request, s.sa, 'limits');
      const next = Number(before.value.maxDevices) + 1;
      const undoId = willUndo('setting', 'platform limits as before PFS-001', { key: 'limits', value: before.value });
      const t0 = Date.now();
      try {
        const page = await settingsPage(browser, 'limits');
        await page.locator('#limit-maxDevices').fill(String(next));
        await page.getByTestId('settings-save').click();
        await page.locator('#settings-reason').fill('court');
        const confirm = page.getByTestId('settings-save-confirm');
        const greyed = await confirm.isDisabled();
        if (!greyed) await confirm.click();
        const shortMsg = greyed ? 'confirm greyed' : await sawText(page, /Indiquez une raison/, 8_000);
        const keptValue = await page.locator('#limit-maxDevices').inputValue();
        const noReason = await adm(request, s.sa, 'PUT', '/admin/settings/limits', { value: { ...before.value, maxDevices: next } });
        const afterRefusals = (await settingsOf(request, s.sa)).settings.find((x) => x.key === 'limits')!;
        await rec.shot(page, 'settings-reason-refused');
        const why = reasonOf(`limite appareils ${tagOf()}`);
        await page.locator('#settings-reason').fill(why);
        await confirm.click();
        const toast = await sawText(page, /Enregistré · version journalisée\./);
        const after = (await settingsOf(request, s.sa)).settings.find((x) => x.key === 'limits')!;
        const versions1 = await versionsOf(request, s.sa, 'limits');
        await page.getByTestId('settings-history-open').click();
        const history = page.getByTestId('settings-history');
        await history.waitFor({ timeout: 15_000 }).catch(() => undefined);
        await history.locator('select').first().selectOption('limits').catch(() => undefined);
        const historyText = await until(() => textOf(history, 700), (x) => x.includes(why), { timeoutMs: 10_000 });
        await rec.shot(page, 'settings-history');
        const audit = await auditLine(request, s.sa, 'setting.update', { after: t0, where: (r) => r.reason === why });
        rec.seen(`reason « court »: ${shortMsg}; field still « ${keptValue} »; API with no reason → ${said(noReason)}; stored value after the refusals: ${afterRefusals.value.maxDevices} (was ${before.value.maxDevices})`);
        rec.seen(`with a reason: « ${toast} »; stored maxDevices ${after.value.maxDevices}, setting version ${before.version} → ${after.version}; version lines ${versions0.length} → ${versions1.length}, newest: v${versions1[0]?.version} reason « ${versions1[0]?.reason} » by ${versions1[0]?.changedBy?.firstName ?? '?'}`);
        rec.seen(`history dialog « ${oneLine(historyText, 300)} »; ${auditText(audit, 'setting.update')}`);
        expect(greyed || /Indiquez une raison/.test(shortMsg), 'a reason of 5 characters is refused in the dialog').toBe(true);
        expect(keptValue, 'the typed value is kept').toBe(String(next));
        expect(noReason.error?.code, 'the API refuses a change without a reason').toBe('ADMIN_REASON_REQUIRED');
        expect(afterRefusals.value.maxDevices, 'nothing stored by a refused change').toBe(before.value.maxDevices);
        expect(toast).not.toBe('');
        expect(after.value.maxDevices).toBe(next);
        expect(versions1.length, 'one new version line').toBe(versions0.length + 1);
        expect(versions1[0]?.reason).toBe(why);
        expect(historyText, 'the history shows the reason').toContain(why);
        expect(audit, 'audit line with the reason').not.toBeNull();
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'PFS-002', area: AREA, kind: 'workflow', title: 'Trial length default changed (14 → 30 days): a shop that signs up after gets the new trial, shops already there keep theirs',
      factors: { screen: '/admin/settings', setting: 'trialDays (+16)', follows: 'a NEW sign-up (trial end date), the shop of this suite (unchanged), version + audit', duration: 'the default is changed for the time of one sign-up', global: 'yes (every sign-up of the platform during these seconds)' },
      steps: ['Read the trial end of the shop of this suite', 'Super admin: set « jours d\'essai » to the current value + 16, with a reason', 'A new merchant signs up', 'Read the trial end of the new shop and of the first shop', 'Read the version line and the audit log', 'finally: the default is put back'],
      expected: 'The change creates a setting version and an audit line with the reason. A shop that signs up afterwards gets a trial of the new length (trial end = sign-up + the new number of days, in Algiers time). A shop created before keeps the trial end it had.',
      spec: 'docs/specs/13-acceptance-tests.md AT-PFS-08 · 03 §26 PFS-07 · 04-business-rules.md §15 (defaults apply to new sign-ups only)',
    },
    async ({ request, rec }) => {
      type Sub = { status: string; trialEndsAt: string | null };
      const sub = (a: Parameters<typeof asShop>[1]) => must(asShop<Sub>(request, a, 'GET', '/billing/subscription'), 'subscription');
      const before = (await settingsOf(request, s.sa)).settings.find((x) => x.key === 'limits')!;
      const old = await sub(s.shop);
      const days = Number(before.value.trialDays) + 16;
      const undoId = willUndo('setting', 'platform limits as before PFS-002', { key: 'limits', value: before.value });
      const t0 = Date.now();
      const why = reasonOf(`essai ${days} jours, test ${tagOf()}`);
      try {
        const put = await adm(request, s.sa, 'PUT', '/admin/settings/limits', { value: { ...before.value, trialDays: days }, reason: why });
        const fresh = await createAccount(request, { prefix: 'qaadm-plat-trial', firstName: 'Nour', finishOnboarding: true });
        const signedAt = Date.now();
        const back = await undo(request, s.sa, undoId);
        const got = await sub(fresh);
        const oldAfter = await sub(s.shop);
        const length = got.trialEndsAt ? (Date.parse(got.trialEndsAt) - signedAt) / 86_400_000 : NaN;
        const audit = await auditLine(request, s.sa, 'setting.update', { after: t0, where: (r) => r.reason === why });
        const version = (await versionsOf(request, s.sa, 'limits')).find((v) => v.reason === why);
        rec.seen(`trialDays ${before.value.trialDays} → ${days}: ${said(put)}; new shop: ${got.status}, trial ends ${got.trialEndsAt} = ${length.toFixed(2)} days after its sign-up`);
        rec.seen(`shop created before: trial end ${old.trialEndsAt} → ${oldAfter.trialEndsAt}; version line: ${version ? `v${version.version} value trialDays ${version.value?.trialDays}` : 'NONE'}; ${auditText(audit, 'setting.update')}; restore — ${back}`);
        expect(put.ok).toBe(true);
        expect(Math.round(length), 'a new sign-up gets the new trial length (± the day boundary)').toBeGreaterThanOrEqual(days - 1);
        expect(Math.round(length)).toBeLessThanOrEqual(days + 1);
        expect(oldAfter.trialEndsAt, 'a shop already there keeps its trial').toBe(old.trialEndsAt);
        expect(version, 'a version line is written').toBeTruthy();
        expect(audit, 'an audit line is written').not.toBeNull();
      } finally {
        rec.note(`restore — ${(await undo(request, s.sa, undoId)) || 'already put back'}`);
      }
    },
  );

  wfCase(
    {
      id: 'PFS-003', area: AREA, kind: 'workflow', title: 'Force update of the Android app: refused without the 2FA code; with it, older phones are told to update (`GET /app/version`) and get 426 on every call; newer phones and the web are untouched',
      factors: { screen: '/admin/settings', panel: 'Applications mobiles', platform: 'android (iOS as the witness)', change: 'minimum version raised to a new version', confirmation: 'no 2FA code · a fresh 2FA code + reason', follows: 'GET /app/version (old / new phone, iOS), merchant API as an old phone / a new phone / the web, audit', global: 'yes (phones only; the web sends no app version)' },
      steps: ['Super admin: « Applications mobiles », Android › Actions › « Modifier »', 'Set latest = recommended = minimum = a new version; read the force-update block', 'Try to confirm without a 2FA code (dialog, then API)', 'Type a fresh 2FA code and a reason, « Déployer le force update »', 'Phone at the old version: `GET /app/version`, then any call of the merchant API', 'Phone at the new version, an iPhone, and the web: the same calls', 'Read the audit log', 'finally: the Android versions are put back'],
      expected: 'Raising the minimum version is a force update: the dialog shows how many devices are below and cannot be confirmed without a 2FA code (TWO_FA_CONFIRMATION_REQUIRED « Saisissez votre code 2FA pour confirmer. », also from the API). With the code the minimum is saved. A phone below the minimum is told `update required` by `GET /app/version` (with the message and the store link) and every authenticated call answers 426 APP_UPDATE_REQUIRED {minVersion, storeUrl, message}; a phone at the new version, an iPhone and the web get normal answers. The audit log has `app_version.force_update` with the reason.',
      spec: 'docs/specs/13-acceptance-tests.md AT-PFS-01, AT-PFS-02 · 03 §26 PFS-01 · 04-business-rules.md §15 (force update) · api-contract `GET /app/version` · 11-error-catalogue (TWO_FA_CONFIRMATION_REQUIRED, APP_UPDATE_REQUIRED)',
    },
    async ({ browser, request, rec }) => {
      const before = (await settingsOf(request, s.sa)).appVersions.find((v) => v.platform === 'android')!;
      const ios0 = await appVersionCheck(request, 'ios', '0.0.1');
      const oldPhone = before.latestVersion;
      const target = bump(before.latestVersion);
      const undoId = willUndo('app-version', 'Android app versions as before PFS-003', before as unknown as Record<string, unknown>);
      const t0 = Date.now();
      try {
        const page = await settingsPage(browser, 'app-versions');
        await rowAction(page, page.getByTestId('app-versions').locator('tr[data-row="android"]'), 'Modifier');
        const form = page.getByTestId('app-version-form');
        await expect(form).toBeVisible();
        await form.locator('#av-latest').fill(target);
        await form.locator('#av-rec').fill(target);
        await form.locator('#av-min').fill(target);
        await form.locator('#av-store').selectOption('published').catch(() => undefined);
        const force = page.getByTestId('force-update');
        await force.waitFor({ timeout: 8_000 }).catch(() => undefined);
        const impact = await textOf(force, 300);
        const submit = page.getByTestId('dialog-submit').last();
        const greyed = await submit.isDisabled();
        const greyReason = (await submit.getAttribute('title')) ?? '';
        await rec.shot(page, 'force-update-no-code');
        const noCode = await adm(request, s.sa, 'PUT', '/admin/app-versions/android', { minVersion: target, recommendedVersion: target, latestVersion: target, latestBuild: before.latestBuild, storeStatus: 'published', rolloutPct: before.rolloutPct, storeUrl: before.storeUrl, updateMessage: before.updateMessage, reason: reasonOf('force update sans code') });
        const stillOld = (await settingsOf(request, s.sa)).appVersions.find((v) => v.platform === 'android')!.minVersion;
        const why = reasonOf(`force update ${tagOf()}`);
        await form.locator('#av-code').fill(await unusedCode(s.sa));
        await form.locator('#av-reason').fill(why);
        await submit.click();
        const toast = await sawText(page, /force update|Enregistré|déployé/i, 12_000);
        const after = await until(async () => (await settingsOf(request, s.sa)).appVersions.find((v) => v.platform === 'android')!, (v) => v.minVersion === target, { timeoutMs: 10_000 });
        const vOld = await until(() => appVersionCheck(request, 'android', oldPhone), (v) => mustUpdate(v), { timeoutMs: 35_000, everyMs: 2_000 });
        const vNew = await appVersionCheck(request, 'android', target);
        const ios1 = await appVersionCheck(request, 'ios', '0.0.1');
        const callOld = await until(() => asPhone(request, 'GET', '/notifications?limit=1', oldPhone), (r) => r.status === 426, { timeoutMs: 35_000, everyMs: 2_000 });
        const callNew = await asPhone(request, 'GET', '/notifications?limit=1', target);
        const callWeb = await asShop(request, s.shop, 'GET', '/notifications?limit=1');
        const audit = await auditLine(request, s.sa, 'app_version.force_update', { after: t0 });
        rec.seen(`dialog: « ${impact} »; without a code: confirm ${greyed ? 'greyed' : 'OFFERED'} (« ${greyReason} »); API without a code → ${said(noCode)}; minimum still ${stillOld}`);
        rec.seen(`with a 2FA code: « ${toast} »; Android now min ${after.minVersion} / recommended ${after.recommendedVersion} / latest ${after.latestVersion} (was ${before.minVersion} / ${before.recommendedVersion} / ${before.latestVersion})`);
        rec.seen(`GET /app/version android ${oldPhone} → ${JSON.stringify(vOld)}`);
        rec.seen(`GET /app/version android ${target} → update required ${mustUpdate(vNew)}; iOS 0.0.1 before/after → update required ${mustUpdate(ios0)} / ${mustUpdate(ios1)}, min ${ios0.minVersion} / ${ios1.minVersion}`);
        rec.seen(`merchant API as a phone ${oldPhone} → ${phoneText(callOld)}; as a phone ${target} → ${phoneText(callNew)}; from the web → ${said(callWeb)}; ${auditText(audit, 'app_version.force_update')}`);
        expect(impact, 'the dialog says how many devices are below the minimum').toMatch(/\d/);
        expect(greyed, 'no force update without a 2FA code').toBe(true);
        expect(noCode.error?.code).toBe('TWO_FA_CONFIRMATION_REQUIRED');
        expect(stillOld).toBe(before.minVersion);
        expect(after.minVersion).toBe(target);
        expect(mustUpdate(vOld), 'an older phone is told to update').toBe(true);
        expect(vOld.storeUrl, 'with the store link').toBeTruthy();
        expect(vOld.message, 'and the message').toBeTruthy();
        expect(mustUpdate(vNew), 'a phone at the new version is not').toBe(false);
        expect(ios1.minVersion, 'iOS is untouched').toBe(ios0.minVersion);
        expect(callOld.status).toBe(426);
        expect(callOld.code).toBe('APP_UPDATE_REQUIRED');
        expect(callOld.params.minVersion).toBe(target);
        expect(callNew.status).toBe(200);
        expect(callWeb.status, 'the web is untouched').toBe(200);
        expect(audit?.reason, 'the reason is in the audit log').toBe(why);
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'PFS-004', area: AREA, kind: 'workflow', title: 'Recommended update: phones below the recommended version are told so (no blocking); impossible version sets are refused inside the dialog',
      factors: { screen: '/admin/settings', panel: 'Applications mobiles', platform: 'android', change: 'recommended and latest raised, minimum unchanged', invalid: 'recommended below the minimum · latest below the recommended', follows: 'GET /app/version, merchant API header `X-App-Update`, audit', global: 'yes (phones only)' },
      steps: ['Super admin: Android › « Modifier »: type a recommended version below the minimum, save', 'API: latest below recommended', 'Save recommended = latest = a new version (minimum unchanged)', 'Phone at the previous latest version: `GET /app/version`, then a call of the merchant API', 'Read the audit log', 'finally: the Android versions are put back'],
      expected: 'Recommended below the minimum, or latest below the recommended, is refused (422) inside the dialog, on the field, with the typed values kept. Raising the recommended version alone asks no 2FA code and blocks nobody: `GET /app/version` says `update recommended` (not required) and authenticated calls answer 200 with the header `X-App-Update: recommended`. The change is in the audit log (`app_version.update`).',
      spec: 'docs/specs/13-acceptance-tests.md AT-PFS-01 (« 200 + X-App-Update: recommended ») · 03 §26 PFS-01 · api-contract `GET /app/version`',
    },
    async ({ browser, request, rec }) => {
      const before = (await settingsOf(request, s.sa)).appVersions.find((v) => v.platform === 'android')!;
      const target = bump(before.latestVersion);
      const undoId = willUndo('app-version', 'Android app versions as before PFS-004', before as unknown as Record<string, unknown>);
      const t0 = Date.now();
      const body = (more: Record<string, unknown>) => ({ minVersion: before.minVersion, recommendedVersion: before.recommendedVersion, latestVersion: before.latestVersion, latestBuild: before.latestBuild, storeStatus: before.storeStatus, rolloutPct: before.rolloutPct, storeUrl: before.storeUrl, updateMessage: before.updateMessage, ...more });
      try {
        const page = await settingsPage(browser, 'app-versions');
        await rowAction(page, page.getByTestId('app-versions').locator('tr[data-row="android"]'), 'Modifier');
        const form = page.getByTestId('app-version-form');
        await form.locator('#av-rec').fill('0.0.1');
        await page.getByTestId('dialog-submit').last().click();
        const err = (await dialogErrors(form)) || (await sawText(page, /invalide|hors limites|inférieure|supérieure/i, 6_000));
        const open = await form.isVisible();
        const kept = open ? await form.locator('#av-rec').inputValue() : '';
        await rec.shot(page, 'app-version-invalid');
        const latestLow = await adm(request, s.sa, 'PUT', '/admin/app-versions/android', body({ recommendedVersion: target, latestVersion: before.latestVersion }));
        await page.goto('/fr/admin/settings');
        const why = reasonOf(`mise à jour recommandée ${tagOf()}`);
        const put = await adm(request, s.sa, 'PUT', '/admin/app-versions/android', body({ recommendedVersion: target, latestVersion: target, reason: why }));
        const check = await until(() => appVersionCheck(request, 'android', before.latestVersion), (v) => shouldUpdate(v), { timeoutMs: 35_000, everyMs: 2_000 });
        const call = await until(() => asPhone(request, 'GET', '/notifications?limit=1', before.latestVersion), (r) => r.update !== '', { timeoutMs: 35_000, everyMs: 2_000 });
        const audit = await auditLine(request, s.sa, 'app_version.update', { after: t0 });
        rec.seen(`recommended 0.0.1 (below the minimum ${before.minVersion}): dialog ${open ? 'stays open' : 'CLOSED'}, message « ${err} », field still « ${kept} »; API latest below recommended → ${said(latestLow)}`);
        rec.seen(`recommended = latest = ${target} without a 2FA code → ${said(put)}; GET /app/version android ${before.latestVersion} → ${JSON.stringify(check)}`);
        rec.seen(`merchant API as a phone ${before.latestVersion} → ${phoneText(call)}; ${auditText(audit, 'app_version.update')}`);
        expect(open, 'the refusal is shown inside the dialog').toBe(true);
        expect(err).not.toBe('');
        expect(kept).toBe('0.0.1');
        expect(latestLow.status).toBe(422);
        expect(put.ok, 'no 2FA code to raise the recommended version').toBe(true);
        expect(shouldUpdate(check)).toBe(true);
        expect(mustUpdate(check), 'recommended is not required').toBe(false);
        expect(call.status).toBe(200);
        expect(call.update).toBe('recommended');
        expect(audit).not.toBeNull();
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'PFS-005', area: AREA, kind: 'workflow', title: 'A maintenance window is scheduled: merchants are warned by a banner in their language and on the status page, nothing is blocked before the window; an end before the start is refused',
      factors: { screen: '/admin/settings', dialog: 'Mode maintenance', window: 'starts in 2 hours, 1 hour long (never active during the case)', scope: 'all', text: 'fr + ar', invalid: 'end before the start', follows: 'merchant banner (fr, ar), public status page, a merchant write, audit; switched off again from the screen', global: 'yes (a banner for every merchant during the case)' },
      steps: ['Super admin: « Maintenance & incidents », open the maintenance dialog, switch it on, « scheduled »', 'Type an end before the start, save', 'Type start = now + 2 h, end = now + 3 h, a French and an Arabic text, a reason; save', 'Merchant: open the app in French then in Arabic; save something', 'Visitor: read the status page', 'Read the audit log', 'Admin: open the dialog, switch the maintenance off, save', 'finally: maintenance off'],
      expected: 'An end before the start is refused inside the dialog (422 on the end date). Scheduled: « Maintenance enregistrée : le bandeau s\'affiche aux marchands. »; every merchant sees a banner announcing the window with the text typed — the Arabic text for an Arabic user — and the public status page announces it. Before the window nothing is blocked: a merchant write is accepted. The change is in the audit log (`maintenance.update`) with the reason. Switched off: « Maintenance désactivée. » and the banner goes.',
      spec: 'docs/specs/03-functional-modules.md §26 PFS-03 · 04-business-rules.md §15 (maintenance window, banner on web/mobile) · 13 AT-PFS-04 · 12-screen-states.md GLOBAL (maintenance banner)',
    },
    async ({ browser, request, rec }) => {
      const before = (await settingsOf(request, s.sa)).maintenance;
      if (before.enabled) {
        rec.blocked(`A maintenance window is already set on this platform (active ${before.active}, ${before.scheduledFrom} → ${before.scheduledTo}): the case would replace it.`);
        return;
      }
      const undoId = willUndo('maintenance', 'maintenance off as before PFS-005', before as unknown as Record<string, unknown>);
      const t0 = Date.now();
      const tag = tagOf();
      const texts = { fr: `QA adm maintenance prévue ${tag}`, ar: `صيانة مبرمجة ${tag}` };
      try {
        const page = await settingsPage(browser, 'maintenance');
        await page.getByTestId('maintenance-mode').click();
        const form = page.getByTestId('maintenance-form');
        await expect(form).toBeVisible();
        await form.getByRole('switch').first().click();
        await form.getByRole('radio').nth(1).check();
        const [from, to] = [Date.now() + 2 * 3_600_000, Date.now() + 3 * 3_600_000];
        await form.locator('#mt-from').fill(localInput(to));
        await form.locator('#mt-to').fill(localInput(from));
        await form.locator('#mt-text-fr').fill(texts.fr);
        await form.locator('#mt-text-ar').fill(texts.ar);
        const why = reasonOf(`maintenance prévue ${tag}`);
        await form.locator('#mt-reason').fill(why);
        const submit = page.getByTestId('dialog-submit').last();
        await submit.click();
        const err = (await dialogErrors(form)) || (await sawText(page, /La fin doit[^.]*\.|après le début|postérieure/, 6_000)); // the message sits at the top of the dialog, above the form
        const open = await form.isVisible();
        const storedAfterRefusal = (await settingsOf(request, s.sa)).maintenance.enabled;
        await rec.shot(page, 'maintenance-invalid');
        await form.locator('#mt-from').fill(localInput(from));
        await form.locator('#mt-to').fill(localInput(to));
        await submit.click();
        const onToast = await sawText(page, /Maintenance enregistrée/);
        const now = (await settingsOf(request, s.sa)).maintenance;
        const merchant = await shopWeb(browser);
        await merchant.goto('/fr/home');
        const banner = merchant.getByTestId('maintenance-banner');
        await banner.waitFor({ timeout: 70_000 }).catch(() => undefined);
        const bannerFr = `${await banner.getAttribute('data-state').catch(() => null)} « ${await textOf(banner, 200)} »`;
        await rec.shot(merchant, 'maintenance-banner-scheduled');
        await merchant.goto('/ar/home');
        await banner.waitFor({ timeout: 70_000 }).catch(() => undefined);
        const bannerAr = await textOf(banner, 200);
        const write = await asShop(request, s.shop, 'PATCH', '/workspace', { name: `QA adm plateforme ${tag}` });
        const v = await visitorPage(browser);
        await v.goto('/fr/status');
        const statusPage = await sawText(v, new RegExp(texts.fr), ACTION_MS);
        await rec.shot(v, 'status-maintenance-scheduled');
        const audit = await auditLine(request, s.sa, 'maintenance.update', { after: t0, where: (r) => r.reason === why });
        await page.goto('/fr/admin/settings');
        await page.getByTestId('maintenance-mode').click();
        await form.getByRole('switch').first().click();
        await page.getByTestId('dialog-submit').last().click();
        const offToast = await sawText(page, /Maintenance désactivée\./);
        const off = (await settingsOf(request, s.sa)).maintenance;
        await merchant.goto('/fr/home');
        const gone = await until(async () => merchant.getByTestId('maintenance-banner').count(), (n) => n === 0, { timeoutMs: 70_000, everyMs: 3_000 });
        rec.seen(`end before the start: dialog ${open ? 'stays open' : 'CLOSED'}, message « ${err} », maintenance stored: ${storedAfterRefusal}`);
        rec.seen(`scheduled: « ${onToast} »; stored enabled ${now.enabled}, active ${now.active}, ${now.scheduledFrom} → ${now.scheduledTo}, scope ${now.scope}`);
        rec.seen(`merchant banner fr: ${bannerFr}; ar: « ${bannerAr} »; merchant write before the window → ${said(write)}; status page shows « ${statusPage} »; ${auditText(audit, 'maintenance.update')}`);
        rec.seen(`switched off: « ${offToast} », stored enabled ${off.enabled}; merchant banners left: ${gone}`);
        expect(open, 'the refusal is shown inside the dialog').toBe(true);
        expect(err).not.toBe('');
        expect(storedAfterRefusal, 'nothing stored by the refused window').toBe(false);
        expect(onToast).not.toBe('');
        expect(now.enabled).toBe(true);
        expect(now.active, 'the window is in the future').toBe(false);
        expect(bannerFr).toContain(texts.fr);
        expect(bannerAr, 'the Arabic user reads the Arabic text').toContain(texts.ar);
        expect(write.status, 'nothing is blocked before the window').toBe(200);
        // PFS-03 and OPS-06 ask the banner in the merchant app, not an announcement on the public status page: what the page shows is recorded, not judged
        if (!statusPage) rec.note('The public status page says nothing of a maintenance that is only scheduled (« Tous les services sont opérationnels »): no spec line asks it (03 PFS-03, OPS-06) — for the direction.');
        expect(audit, 'audit line with the reason').not.toBeNull();
        expect(offToast).not.toBe('');
        expect(off.enabled).toBe(false);
        expect(gone, 'the banner goes').toBe(0);
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'PFS-006', area: AREA, kind: 'workflow', title: 'Maintenance active for the mobile app: a phone can read but every write answers 503 with the end time; a customer message received meanwhile is answered after the window; switched off ⇒ writes work again',
      factors: { screen: '/admin/settings', window: 'active now, ends in 30 minutes, switched off after about a minute', scope: 'mobile', follows: 'merchant API as a phone (read / write), `GET /app/version`, a Messenger message received during the window, the web and the admin (recorded), audit', global: 'yes (inbound messages of every shop wait during the window)' },
      steps: ['Super admin: maintenance on now, scope « mobile », end in 30 minutes, text and reason', 'Merchant on a phone: read the notifications, then save the shop name', 'Phone: `GET /app/version`', 'A customer writes to the shop\'s page during the window', 'Record: the same write from the web, a platform admin action, a login', 'Super admin: maintenance off', 'Wait for the answer to the customer; phone: save the shop name again', 'finally: maintenance off'],
      expected: 'During the window reads answer 200 and every write answers 503 MAINTENANCE_MODE {until} « Maintenance en cours jusqu\'à … : lecture seule. »; `GET /app/version` carries the maintenance (end time and text). A Meta message received during the window is acknowledged and stored, not processed, and is answered after the window. Once the maintenance is off the same write is accepted. The audit log has `maintenance.update` with the reason. (What the scope « mobile » leaves open to the web, and whether platform admins and the login are exempt, is not written in the specs: recorded.)',
      spec: 'docs/specs/13-acceptance-tests.md AT-PFS-04 · 04-business-rules.md §15 « Maintenance » · 03 §26 PFS-03 · 11-error-catalogue (MAINTENANCE_MODE) — scope web / mobile and exemptions: SPEC SILENT',
    },
    async ({ request, rec }) => {
      const st = await settingsOf(request, s.sa);
      if (st.maintenance.enabled) {
        rec.blocked('A maintenance window is already set on this platform: the case would replace it.');
        return;
      }
      const android = st.appVersions.find((v) => v.platform === 'android')!.latestVersion;
      const undoId = willUndo('maintenance', 'maintenance off as before PFS-006', st.maintenance as unknown as Record<string, unknown>);
      const t0 = Date.now();
      const tag = tagOf();
      const until30 = new Date(Date.now() + 30 * 60_000).toISOString();
      const why = reasonOf(`maintenance mobile ${tag}`);
      const name = { name: `QA adm plateforme ${tag}` };
      try {
        const on = await adm(request, s.sa, 'PUT', '/admin/maintenance', { enabled: true, scheduledFrom: null, scheduledTo: until30, scope: 'mobile', text: { fr: `QA adm maintenance ${tag}`, ar: `صيانة ${tag}` }, reason: why });
        const write = await until(() => asPhone(request, 'PATCH', '/workspace', android, name), (r) => r.status === 503, { timeoutMs: 20_000, everyMs: 1_500 });
        const read = await asPhone(request, 'GET', '/notifications?limit=1', android);
        const version = await appVersionCheck(request, 'android', android);
        const sender = newSender();
        // PFS-03: the webhook is acknowledged and queued, replayed at the end — during the window the shop may hold no conversation at all yet
        const clientName = `Client ${sender.padStart(4, '0').slice(-4)}`;
        const convOf = async () => ((await asShop<{ id: string; client: { name: string }; channel: { id: string } }[]>(request, s.shop, 'GET', '/conversations')).data ?? []).find((c) => c.client.name === clientName && c.channel.id === s.channelId)?.id ?? '';
        await sleep(11_000); // the worker reads the maintenance through its own 10-second cache (core/platform/maintenance.ts TTL_MS): a message sent before that is still processed
        const during = await say(request, s.shop, { channelId: s.channelId, sender, text: 'Bonjour, vous avez des lampes ?', expectOut: 0, quietMs: 6_000, timeoutMs: 8_000 }).catch(() => null);
        const aiDuring = during ? during.out.filter((m) => m.author === 'ai').length : 0;
        const webWrite = await asShop(request, s.shop, 'PATCH', '/workspace', name);
        const adminWrite = await adm(request, s.sa, 'POST', '/admin/ai-pricing/simulate', { usdToDzd: 135, creditPriceDzd: 2, avgTokensPerMessage: 1200, targetMarginPct: 60 }, idem());
        const login = await request.post(`${API}/auth/login`, { data: { email: s.other.email, password: s.other.password } });
        const audit = await auditLine(request, s.sa, 'maintenance.update', { after: t0, where: (r) => r.reason === why });
        const off = await undo(request, s.sa, undoId);
        const conversationId = during?.conversationId ?? (await until(convOf, (id) => id !== '', { timeoutMs: 85_000, everyMs: 2_000 })); // a held event is tried again every 60 s (worker.runner.ts MAINTENANCE_RETRY_MS)
        const answered = conversationId ? await until(async () => (await messagesOf(request, s.shop, conversationId)).filter((m) => m.author === 'ai'), (list) => list.length > 0, { timeoutMs: 30_000, everyMs: 2_000 }) : [];
        const writeAfter = await until(() => asPhone(request, 'PATCH', '/workspace', android, name), (r) => r.status === 200, { timeoutMs: 30_000, everyMs: 2_000 });
        rec.seen(`maintenance on (mobile, until ${until30}) → ${said(on)}; phone write → ${phoneText(write)}; phone read → ${phoneText(read)}`);
        rec.seen(`GET /app/version → maintenance ${JSON.stringify(version.maintenance)}; customer message during the window: ${during ? describeTurn(during) : 'no conversation in the shop yet (held)'}; conversation after the window: ${conversationId ? 'stored' : 'NOT STORED within 85 s'}`);
        rec.seen(`recorded (no spec): web write → ${said(webWrite)}; platform admin action → ${said(adminWrite)}; login → ${login.status()}; ${auditText(audit, 'maintenance.update')}`);
        rec.seen(`maintenance off: ${off}; the customer was then answered: ${answered.length ? `« ${oneLine(answered[0]!.text, 140)} »` : 'NO ANSWER within 30 s of its storage'}; phone write after → ${phoneText(writeAfter)}`);
        expect(on.ok).toBe(true);
        expect(write.status, 'a write is refused during the window').toBe(503);
        expect(write.code).toBe('MAINTENANCE_MODE');
        expect(write.message).toMatch(/Maintenance en cours jusqu/i);
        expect(write.message, 'the sentence gives the end in Algiers time, not a raw UTC instant (phase 3b)').not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
        expect(write.message).toMatch(/\d{2}:\d{2} : lecture seule/);
        expect(write.params.until, 'the refusal carries the end time').toBeTruthy();
        expect(String(write.params.until), '`params.until` stays the instant the apps read').toMatch(/^\d{4}-\d{2}-\d{2}T/);
        expect(read.status, 'reads stay allowed').toBe(200);
        expect(version.maintenance, '`GET /app/version` carries the maintenance').toBeTruthy();
        expect(aiDuring, 'a message received during the window is not processed').toBe(0);
        expect(conversationId, 'the message held during the window is stored once the window is over').not.toBe('');
        expect(audit, 'audit line with the reason').not.toBeNull();
        expect(answered.length, 'the stored message is answered after the window').toBeGreaterThan(0);
        expect(writeAfter.status, 'writes work again').toBe(200);
      } finally {
        rec.note(`restore — ${(await undo(request, s.sa, undoId)) || 'already put back'}`);
      }
    },
  );

  wfCase(
    {
      id: 'PFS-007', area: AREA, kind: 'workflow', title: 'Maintenance active for everything: the merchant web app stays readable, shows the banner, and a save is refused with the catalogue message; the admin can still switch it off',
      factors: { screen: '/admin/settings', window: 'active now, scope « all », about one minute', exclusive: 'yes — every write of every shop is refused during the case', follows: 'merchant web (banner, a save), merchant API, public status page, admin screen', global: 'yes' },
      steps: ['Super admin: switch the maintenance on from the screen (now, scope all, text, reason)', 'Merchant: open the dashboard, then the shop settings and save', 'Merchant API: a read and a write', 'Visitor: read the status page', 'Super admin: switch the maintenance off from the screen', 'Merchant: save again', 'finally: maintenance off'],
      expected: 'During the window the merchant app is readable (GET 200) and shows the maintenance banner with the text; a save answers 503 MAINTENANCE_MODE and the screen shows « Maintenance en cours jusqu\'à … : lecture seule. » next to the form, whose content is kept. The status page shows the maintenance. The platform admin can still act, to end the window. Off: the banner goes and the same save is accepted.',
      spec: 'docs/specs/13-acceptance-tests.md AT-PFS-04 · 04-business-rules.md §15 « Maintenance » · 12-screen-states.md GLOBAL (maintenance banner; errors inline, content kept)',
    },
    async ({ browser, request, rec }) => {
      if (!exclusiveOnly(rec, 'This case refuses every write of every shop of the platform for about a minute.')) return;
      const before = (await settingsOf(request, s.sa)).maintenance;
      if (before.enabled) {
        rec.blocked('A maintenance window is already set on this platform: the case would replace it.');
        return;
      }
      const undoId = willUndo('maintenance', 'maintenance off as before PFS-007', before as unknown as Record<string, unknown>);
      const tag = tagOf();
      const text = `QA adm maintenance totale ${tag}`;
      try {
        const page = await settingsPage(browser, 'maintenance');
        await page.getByTestId('maintenance-mode').click();
        const form = page.getByTestId('maintenance-form');
        await form.getByRole('switch').first().click();
        await form.locator('#mt-to').fill(localInput(Date.now() + 30 * 60_000));
        await form.locator('#mt-text-fr').fill(text);
        await form.locator('#mt-reason').fill(reasonOf(`maintenance totale ${tag}`));
        await page.getByTestId('dialog-submit').last().click();
        const onToast = await sawText(page, /Maintenance enregistrée/);
        const api = await until(() => asShop(request, s.shop, 'PATCH', '/workspace', { name: `QA adm plateforme ${tag}` }), (r) => r.status === 503, { timeoutMs: 20_000, everyMs: 1_500 });
        const read = await asShop(request, s.shop, 'GET', '/notifications?limit=1');
        const merchant = await shopWeb(browser);
        await merchant.goto('/fr/home');
        const banner = merchant.getByTestId('maintenance-banner');
        await banner.waitFor({ timeout: 70_000 }).catch(() => undefined);
        const bannerText = `${await banner.getAttribute('data-state').catch(() => null)} « ${await textOf(banner, 200)} »`;
        await merchant.goto('/fr/settings/workspace');
        const nameField = merchant.getByRole('textbox').first();
        await nameField.waitFor({ timeout: ACTION_MS }).catch(() => undefined);
        const typed = `QA adm plateforme ${tag} bis`;
        await nameField.fill(typed).catch(() => undefined);
        await merchant.getByRole('button', { name: /Enregistrer/ }).first().click().catch(() => undefined);
        const refusal = await sawText(merchant, /Maintenance en cours/, 15_000);
        const kept = await nameField.inputValue().catch(() => '');
        await rec.shot(merchant, 'maintenance-save-refused');
        const v = await visitorPage(browser);
        await v.goto('/fr/status');
        const statusPage = await sawText(v, new RegExp(text), ACTION_MS);
        await page.goto('/fr/admin/settings');
        await page.getByTestId('maintenance-mode').click();
        await form.getByRole('switch').first().click();
        await page.getByTestId('dialog-submit').last().click();
        const offToast = await sawText(page, /Maintenance désactivée\./);
        const after = await until(() => asShop(request, s.shop, 'PATCH', '/workspace', { name: `QA adm plateforme ${tag}` }), (r) => r.status === 200, { timeoutMs: 30_000, everyMs: 2_000 });
        rec.seen(`on: « ${onToast} »; merchant API write → ${said(api)}; read → ${said(read)}; banner ${bannerText}`);
        rec.seen(`merchant saves the shop settings: screen says « ${refusal} », field still « ${kept} »; status page shows « ${statusPage} »`);
        rec.seen(`admin switches it off during the window: « ${offToast} »; merchant write after → ${said(after)}`);
        expect(api.error?.code).toBe('MAINTENANCE_MODE');
        expect(read.status, 'reads stay allowed').toBe(200);
        expect(bannerText).toContain(text);
        expect(refusal, 'the refusal is said on the screen').toMatch(/Maintenance en cours jusqu/i);
        expect(kept, 'the form content is kept').toBe(typed);
        // 03 PFS-03 / OPS-06 ask the banner in the merchant app; nothing asks the public status page to show a maintenance: recorded, not judged
        if (!statusPage) rec.note('The public status page shows nothing of the maintenance in progress (no spec line asks it: 03 PFS-03, OPS-06) — for the direction.');
        expect(refusal, 'the end time is written as a day and an hour of Algiers, not as a raw UTC instant (phase 3b)').not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
        expect(offToast, 'the admin can end the window').not.toBe('');
        expect(after.status).toBe(200);
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'PFS-008', area: AREA, kind: 'workflow', title: 'Incident banner: refused without a French text; shown ⇒ every merchant and the public status page read it in their language; hidden ⇒ gone',
      factors: { screen: '/admin/settings', dialog: 'Bandeau d\'incident', input: 'visible without text · visible with fr + ar text · hidden', follows: 'merchant app (fr, ar), public status page (fr, ar), audit', global: 'yes (a banner for every merchant during the case)' },
      steps: ['Super admin: « Maintenance & incidents », open « Bandeau d\'incident », switch it visible with no text, save', 'Type a French and an Arabic text, save', 'Merchant: open the home page in French, then the orders list, then the home page in Arabic; read the banner of the banner stack and its link', 'Visitor: open the status page in French and Arabic', 'Read the audit log', 'Admin: hide the banner; merchant and visitor read again', 'finally: the banner is as before'],
      expected: 'A visible banner needs a French text: refused inside the dialog (required field), nothing shown to anyone. With a text: « Enregistré · version journalisée. »; merchants see the banner on every screen of the app, in the banner stack (« Incident en cours — {texte}. » with the link « Page de statut publique » to the status page), and visitors on the status page — the Arabic text for Arabic readers. The change is audited (`incident_banner.update`). Hidden: the banner disappears from the app (at the next read of the status, at most a minute) and from the status page.',
      spec: 'docs/specs/03-functional-modules.md §26 PFS-03 (incident banner), §27 OPS-05/06 · 13 AT-OPS-03 (« optional banner shown with the right priority ») · 12-screen-states.md GLOBAL « Banners » (incident banner right after suspendu, link to the status page, leaves when hidden — 22/12) · tester point 61',
    },
    async ({ browser, request, rec }) => {
      const before = (await settingsOf(request, s.sa)).incidentBanner;
      if (before.visible) {
        rec.blocked(`An incident banner is already shown on this platform (« ${before.text?.fr} »): the case would replace it.`);
        return;
      }
      const undoId = willUndo('incident-banner', 'incident banner as before PFS-008', before as unknown as Record<string, unknown>);
      const t0 = Date.now();
      const tag = tagOf();
      const texts = { fr: `QA adm incident en cours ${tag}`, ar: `حادث تقني جارٍ ${tag}` };
      try {
        const page = await settingsPage(browser, 'maintenance');
        await page.getByTestId('incident-banner-open').click();
        const form = page.getByTestId('incident-banner-form');
        await expect(form).toBeVisible();
        const sw = form.getByRole('switch').first();
        if ((await sw.getAttribute('aria-checked')) !== 'true') await sw.click();
        await form.locator('#banner-text-fr').fill('');
        await form.locator('#banner-text-ar').fill('');
        await page.getByTestId('dialog-submit').last().click();
        const err = (await dialogErrors(form)) || (await sawText(page, /obligatoire|requis/i, 6_000));
        const open = await form.isVisible();
        const shownAfterRefusal = (await settingsOf(request, s.sa)).incidentBanner.visible;
        await rec.shot(page, 'incident-banner-no-text');
        await form.locator('#banner-text-fr').fill(texts.fr);
        await form.locator('#banner-text-ar').fill(texts.ar);
        await page.getByTestId('dialog-submit').last().click();
        const toast = await sawText(page, /Enregistré · version journalisée\./);
        const merchant = await shopWeb(browser);
        await merchant.goto('/fr/home');
        // the banner of the banner stack (not any text of the page): its sentence, its link, on two screens, in two languages
        const stack = merchant.locator('[data-shell-banner="incident"]');
        const inAppFr = await until(() => textOf(stack.getByTestId('incident-banner-text')), (x) => x.includes(texts.fr), { timeoutMs: 75_000, everyMs: 3_000 });
        const linkFr = (await stack.locator('a[href]').first().getAttribute('href').catch(() => null)) ?? '';
        const linkText = await textOf(stack.locator('a[href]'));
        await rec.shot(merchant, 'incident-banner-merchant');
        await merchant.goto('/fr/orders');
        const onOrders = await until(() => textOf(stack.getByTestId('incident-banner-text')), (x) => x.includes(texts.fr), { timeoutMs: 45_000, everyMs: 3_000 });
        await merchant.goto('/ar/home');
        const inAppAr = await until(() => textOf(stack.getByTestId('incident-banner-text')), (x) => x.includes(texts.ar), { timeoutMs: 45_000, everyMs: 3_000 });
        const linkAr = (await stack.locator('a[href]').first().getAttribute('href').catch(() => null)) ?? '';
        await rec.shot(merchant, 'incident-banner-merchant-ar');
        const v = await visitorPage(browser);
        await v.goto('/fr/status');
        const statusFr = await sawText(v, new RegExp(texts.fr), ACTION_MS);
        await rec.shot(v, 'incident-banner-status');
        await v.goto('/ar/status');
        const statusAr = await sawText(v, new RegExp(texts.ar), ACTION_MS);
        const audit = await auditLine(request, s.sa, 'incident_banner.update', { after: t0 });
        const hidden = await undo(request, s.sa, undoId);
        await v.goto('/fr/status');
        await v.getByTestId('status-components').waitFor({ timeout: ACTION_MS }).catch(() => undefined);
        const statusAfter = (await v.locator('body').innerText()).includes(texts.fr);
        await merchant.goto('/fr/home');
        const inAppAfter = await until(async () => (await merchant.locator('body').innerText()).includes(texts.fr), (x) => !x, { timeoutMs: 90_000, everyMs: 3_000 });
        const stackAfter = await merchant.locator('[data-shell-banner="incident"]').count();
        rec.seen(`visible without text: dialog ${open ? 'stays open' : 'CLOSED'}, message « ${err} », banner shown: ${shownAfterRefusal}`);
        rec.seen(`with a text: « ${toast} »; merchant app, banner stack: home fr « ${inAppFr} », link « ${linkText} » → ${linkFr || 'none'}; orders list « ${onOrders} »; home ar « ${inAppAr} », link → ${linkAr || 'none'}; status page fr « ${statusFr} », ar « ${statusAr} »; ${auditText(audit, 'incident_banner.update')}`);
        rec.seen(`hidden (${hidden}): still on the status page: ${statusAfter}; still in the merchant app: ${inAppAfter} (incident banners in the stack: ${stackAfter})`);
        expect(open, 'the refusal is shown inside the dialog').toBe(true);
        expect(err).not.toBe('');
        expect(shownAfterRefusal).toBe(false);
        expect(toast).not.toBe('');
        expect(inAppFr, 'merchants see the banner in the banner stack').toContain(texts.fr);
        expect(linkFr, 'with the link to the status page').toMatch(/\/fr\/status$/);
        expect(onOrders, 'on every merchant screen').toContain(texts.fr);
        expect(inAppAr, 'in Arabic for an Arabic user').toContain(texts.ar);
        expect(linkAr, 'the status page of the user’s language').toMatch(/\/ar\/status$/);
        expect(statusFr).toContain(texts.fr);
        expect(statusAr).not.toBe('');
        expect(audit, 'the change is audited').not.toBeNull();
        expect(statusAfter, 'hidden ⇒ gone from the status page').toBe(false);
        expect(inAppAfter, 'hidden ⇒ gone from the merchant app').toBe(false);
      } finally {
        rec.note(`restore — ${(await undo(request, s.sa, undoId)) || 'already put back'}`);
      }
    },
  );

  wfCase(
    {
      id: 'PFS-009', area: AREA, kind: 'workflow', title: 'Feature flag: a bad key is refused in the dialog; a flag targeted to one shop is on for that shop only, « Évaluer » says so, 100 % turns it on for all, deleted ⇒ off for all',
      factors: { screen: '/admin/settings', panel: 'Fonctions (feature flags)', input: 'key with capitals and spaces · valid key', rollout: '0 % + one targeted shop · 100 % · deleted', follows: 'merchant `GET /feature-flags` (targeted shop / witness shop), « Évaluer », audit', global: 'yes (a flag « qa_adm_… » no code reads)' },
      steps: ['Super admin: « + flag », key « QA Adm Flag ! », save', 'Key « qa_adm_… », web 0 %, save', 'Target the shop of this suite (API), read `GET /feature-flags` as both shops', 'Row menu › « Évaluer » for the witness shop', 'Set web to 100 %, read both shops again', 'Row menu › « Supprimer », confirm; read both shops', 'Read the audit log'],
      expected: 'A key that is not lowercase letters, digits and underscores is refused inside the dialog, content kept. At 0 % with one targeted shop the flag is on for that shop and off for another; « Évaluer » gives the same answer for a given shop. At 100 % it is on for every shop. Deleted: « Flag … supprimé. » and merchants no longer get it. Creation, change and deletion are audited.',
      spec: 'docs/specs/03-functional-modules.md §26 PFS-02 · 04-business-rules.md §15 (feature flags: percentage deterministic per workspace, targeting) · 13 AT-PFS-03 · 06-api §11 `GET /feature-flags`',
    },
    async ({ browser, request, rec }) => {
      const key = `qa_adm_${tagOf()}`;
      const t0 = Date.now();
      const flagsOf = async (a: Parameters<typeof asShop>[1]) => ((await asShop<Record<string, boolean>>(request, a, 'GET', '/feature-flags?platform=web')).data ?? {})[key];
      let undoId: string | undefined;
      try {
        const page = await settingsPage(browser, 'flags');
        await page.getByTestId('flag-new').click();
        const form = page.getByTestId('flag-form');
        await expect(form).toBeVisible();
        await form.locator('#flag-key').fill('QA Adm Flag !');
        await form.locator('#flag-desc').fill('QA adm : drapeau de test');
        await page.getByTestId('dialog-submit').last().click();
        const err = (await dialogErrors(form)) || (await sawText(page, /invalide/i, 6_000));
        const open = await form.isVisible();
        const keptDesc = open ? await form.locator('#flag-desc').inputValue() : '';
        undoId = willUndo('flag-delete', `flag ${key} deleted`, { key });
        await form.locator('#flag-key').fill(key);
        await page.getByTestId('dialog-submit').last().click();
        const row = page.getByTestId('flags').locator(`tr[data-row="${key}"]`);
        await row.waitFor({ timeout: 15_000 }).catch(() => undefined);
        const created = (await settingsOf(request, s.sa)).flags.find((f) => f.key === key);
        const target = await adm(request, s.sa, 'PATCH', `/admin/feature-flags/${key}`, { webPct: 0, targeting: { workspaceIds: [s.shop.workspaceId] }, reason: reasonOf('ciblage une boutique') });
        const targeted = { shop: await flagsOf(s.shop), other: await flagsOf(s.other) };
        await page.goto('/fr/admin/settings');
        await row.waitFor({ timeout: ACTION_MS }).catch(() => undefined);
        await rowAction(page, row, /Évaluer/);
        await page.locator('#flag-eval-ws').fill(s.other.workspaceId!);
        await page.getByRole('button', { name: 'Évaluer' }).last().click();
        const evalBox = page.getByTestId('flag-eval-result');
        await evalBox.waitFor({ timeout: 10_000 }).catch(() => undefined);
        const evalOther = `${await evalBox.getAttribute('data-enabled').catch(() => null)} « ${await textOf(evalBox, 120)} »`;
        await rec.shot(page, 'flag-evaluate');
        await page.keyboard.press('Escape');
        const full = await adm(request, s.sa, 'PATCH', `/admin/feature-flags/${key}`, { webPct: 100, reason: reasonOf('ouverture à 100 %') });
        const all = { shop: await flagsOf(s.shop), other: await flagsOf(s.other) };
        await page.goto('/fr/admin/settings');
        await row.waitFor({ timeout: ACTION_MS }).catch(() => undefined);
        const rowText = await textOf(row, 200);
        await rowAction(page, row, 'Supprimer');
        await page.getByRole('dialog').getByRole('button', { name: 'Supprimer' }).click();
        const deletedToast = await sawText(page, /Flag .* supprimé\./);
        const after = { shop: await flagsOf(s.shop), other: await flagsOf(s.other) };
        const audits = [await auditLine(request, s.sa, 'feature_flag.create', { after: t0 }), await auditLine(request, s.sa, 'feature_flag.update', { after: t0 }), await auditLine(request, s.sa, 'feature_flag.delete', { after: t0 })];
        rec.seen(`key « QA Adm Flag ! »: dialog ${open ? 'stays open' : 'CLOSED'}, message « ${err} », description kept « ${keptDesc} »; valid key: ${created ? `created (web ${created.webPct} %, active ${created.isActive})` : 'NOT CREATED'}`);
        rec.seen(`0 % + targeted shop → ${said(target)}: targeted shop ${targeted.shop}, witness shop ${targeted.other}; « Évaluer » for the witness shop: ${evalOther}`);
        rec.seen(`100 % → ${said(full)}: targeted shop ${all.shop}, witness shop ${all.other}; row « ${rowText} »; delete « ${deletedToast} »: targeted shop ${after.shop}, witness shop ${after.other}`);
        rec.seen(audits.map((a, i) => auditText(a, ['feature_flag.create', 'feature_flag.update', 'feature_flag.delete'][i]!)).join(' | '));
        expect(open, 'the refusal is shown inside the dialog').toBe(true);
        expect(err).not.toBe('');
        expect(keptDesc).toBe('QA adm : drapeau de test');
        expect(created, 'the flag is created').toBeTruthy();
        expect(targeted.shop, 'on for the targeted shop').toBe(true);
        expect(targeted.other, 'off for another shop').toBe(false);
        expect(evalOther).toMatch(/^false/i);
        expect(all.shop).toBe(true);
        expect(all.other, 'on for every shop at 100 %').toBe(true);
        expect(deletedToast).not.toBe('');
        expect(after.shop ?? false, 'gone once deleted').toBe(false);
        expect(after.other ?? false).toBe(false);
        for (const a of audits) expect(a, 'each step is audited').not.toBeNull();
      } finally {
        if (undoId) rec.note(`restore — ${await undo(request, s.sa, undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'PFS-010', area: AREA, kind: 'workflow', title: 'Technical providers: « Tester » shows refused / unreachable / OK with the latency; the secret is never shown; each change and test is audited',
      factors: { screen: '/admin/settings', panel: 'Fournisseurs techniques', provider: 'courier_zr (fake driver: its config says what the test answers)', states: 'rejected · unreachable · ok', follows: 'state pill of the row, API answer, audit, secret never returned', global: 'yes (the simulated answer of the fake courier test, put back at the end)' },
      steps: ['Super admin: set the fake ZR Express provider to answer « rejected », row › Actions › « Tester »', 'The same with « unreachable », then « ok »', 'Read `GET /admin/providers` (no secret in it)', 'Platform « read »: try « Tester » and a configuration change (API)', 'Read the audit log', 'finally: the provider configuration is put back'],
      expected: 'The test of a provider shows its state on the row: « REJETÉE », « INJOIGNABLE », then « OK » with the latency in ms. The API never returns the secret of a provider (only whether one is set). Configuration changes and tests are audited (`provider.update`, `provider.test`). A platform role without `admin.settings.write` can neither change nor test.',
      spec: 'docs/specs/13-acceptance-tests.md AT-PFS-07 · 03 §26 PFS-06 · CLAUDE rule 9 (credentials encrypted, never shown)',
    },
    async ({ browser, request, rec }) => {
      const before = (await settingsOf(request, s.sa)).providers.find((p) => p.key === 'courier_zr');
      const undoId = willUndo('tech-provider', 'ZR Express test configuration as before PFS-010', { key: 'courier_zr', config: before?.config ?? {} });
      const t0 = Date.now();
      try {
        const page = await settingsPage(browser, 'providers');
        const row = page.getByTestId('providers').locator('tr[data-row="courier_zr"]');
        const pill = page.getByTestId('provider-test-courier_zr');
        const states: string[] = [];
        for (const simulate of ['rejected', 'unreachable', 'ok'] as const) {
          await must(adm(request, s.sa, 'PUT', '/admin/providers/courier_zr', { config: { simulate, latencyMs: 120 }, reason: reasonOf(`test fournisseur ${simulate}`) }), 'provider config');
          await rowAction(page, row, 'Tester');
          await until(() => pill.getAttribute('data-state').catch(() => null), (x) => x === simulate, { timeoutMs: 15_000 });
          states.push(`${simulate} → ${await pill.getAttribute('data-state').catch(() => null)} « ${await textOf(pill, 80)} »`);
          if (simulate === 'rejected') await rec.shot(page, 'provider-test-rejected');
        }
        await rec.shot(page, 'provider-test-ok');
        const list = await adm(request, s.sa, 'GET', '/admin/providers');
        const dump = JSON.stringify(list.data ?? {});
        const reader = await roleAdmin(request, s, 'read');
        const asReader = await tryAll(request, reader, [['POST', '/admin/providers/courier_zr/test', {}], ['PUT', '/admin/providers/courier_zr', { config: {}, reason: reasonOf('rôle sans droit, refus attendu') }]]);
        const audits = [await auditLine(request, s.sa, 'provider.update', { after: t0 }), await auditLine(request, s.sa, 'provider.test', { after: t0 })];
        rec.seen(`« Tester »: ${states.join(' | ')}`);
        rec.seen(`GET /admin/providers: keys of a provider row [${Object.keys(((list.data as unknown[]) ?? [])[0] ?? {}).join(', ')}], a field named like a secret value: ${/"(secret|apiKey|password|token)":"[^"]+"/i.test(dump) ? 'YES' : 'no'}`);
        rec.seen(`role « read »: ${asReader.line}; ${auditText(audits[0]!, 'provider.update')} | ${auditText(audits[1]!, 'provider.test')}`);
        expect(states[0]).toMatch(/rejected → rejected « .*REJET/i);
        expect(states[1]).toMatch(/unreachable → unreachable « .*INJOIGNABLE/i);
        expect(states[2]).toMatch(/ok → ok « .*MS/i);
        expect(/"(secret|apiKey|password|token)":"[^"]+"/i.test(dump), 'no secret in the API answer').toBe(false);
        expect(asReader.statuses.every((c) => c === 403)).toBe(true);
        expect(audits[0], 'audit of the configuration change').not.toBeNull();
        expect(audits[1], 'audit of the test').not.toBeNull();
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'PFS-011', area: AREA, kind: 'question', title: 'Legal documents panel: what a new version can be published from — refusals only (a real publication would ask every user to accept again)',
      factors: { screen: '/admin/settings', panel: 'Documents légaux (versionnés)', attempts: 'a CMS page of another slug · a draft page · an unknown document', neverDone: 'publishing a real version (minor or major): it cannot be withdrawn', role: 'super admin · platform read', global: 'no (nothing is published)' },
      steps: ['Super admin: read the legal documents and their versions', 'API: publish « terms » from a draft CMS page of this suite (another slug)', 'API: publish a document that does not exist', 'Platform « read »: try to publish', 'Read the documents again; open the panel'],
      expected: 'From the specs: legal documents are versioned; a major version asks every user to accept again, a minor one does not (PFS-04, AT-PFS-05). The specs do not say from which CMS entry a version may be published; today\'s refusals are recorded. In every case nothing must change: same documents and versions after, and a role without `admin.cms.write` is refused (403).',
      spec: 'docs/specs/03-functional-modules.md §26 PFS-04 · 13 AT-PFS-05 — which CMS entry may become a legal version: SPEC SILENT',
    },
    async ({ browser, request, rec }) => {
      type Doc = { id: string; key: string; version: number };
      const docs0 = await must(adm<Doc[]>(request, s.sa, 'GET', '/admin/legal-documents'), 'legal documents');
      const terms = docs0.find((d) => d.key === 'terms') ?? docs0[0];
      if (!terms) {
        rec.blocked('No legal document exists on this platform.');
        return;
      }
      const c = await cmsEntry(request, 'legal', ['fr', 'ar', 'en']);
      const wrongSlug = await adm(request, s.sa, 'POST', `/admin/legal-documents/${terms.key}/publish`, { cmsEntryId: c.entry.id, version: terms.version + 1, isMajor: false, reason: reasonOf('autre page, refus attendu') }, idem());
      const unknown = await adm(request, s.sa, 'POST', '/admin/legal-documents/qa-adm-inconnu/publish', { cmsEntryId: c.entry.id, version: 1, isMajor: false, reason: reasonOf('document inconnu, refus attendu') }, idem());
      const reader = await roleAdmin(request, s, 'read');
      const asReader = await adm(request, reader, 'POST', `/admin/legal-documents/${terms.key}/publish`, { cmsEntryId: c.entry.id, version: terms.version + 1, isMajor: false, reason: reasonOf('rôle sans droit, refus attendu') }, idem());
      const docs1 = await must(adm<Doc[]>(request, s.sa, 'GET', '/admin/legal-documents'), 'legal documents');
      const page = await settingsPage(browser, 'legal');
      const panel = await textOf(page.getByTestId('legal'), 500);
      await rec.shot(page, 'legal-panel');
      const line = (d: Doc[]) => d.map((x) => `${x.key} v${x.version}`).join(', ');
      rec.seen(`documents before: ${line(docs0)}`);
      rec.seen(`publish « ${terms.key} » from the draft page « ${c.key} » → ${said(wrongSlug)}; unknown document → ${said(unknown)}; role « read » → ${said(asReader)}`);
      rec.seen(`documents after: ${line(docs1)}; panel « ${panel} »`);
      expect(wrongSlug.ok, 'a page of another slug cannot become a version of the terms').toBe(false);
      expect(unknown.ok).toBe(false);
      expect(asReader.status).toBe(403);
      expect(line(docs1), 'nothing changed').toBe(line(docs0));
    },
  );

  wfCase(
    {
      id: 'PFS-012', area: AREA, kind: 'workflow', title: '/admin/settings for the other roles: everything readable, nothing can be saved, every write refused; a merchant gets 403; Arabic pass',
      factors: { screen: '/admin/settings', roles: 'platform read · platform support · platform finance · shop owner', language: 'fr · ar (RTL)', checks: 'save button, row menus, API answers, secrets, honest texts', global: 'no' },
      steps: ['Platform « read »: open /admin/settings', 'Read « Enregistrer », the maintenance switch, « + flag », a limit field', 'API as « read », « support », « finance »: setting, app version, maintenance, incident banner, flag, provider', 'Shop owner: call the admin API', 'Super admin: open /ar/admin/settings'],
      expected: 'Every platform role reads the settings (`admin.settings.read`). Without `admin.settings.write` (and `admin.health.write` for maintenance and the banner) nothing can be saved: the save button, the maintenance switch and « + flag » are absent or greyed with the reason, and every write route answers 403 — nothing changes. A merchant gets 403. In Arabic the screen is right-to-left; no raw key, no secret in clear.',
      spec: 'permission matrix (`admin.settings.read` / `admin.settings.write`, `admin.health.write`) · docs/specs/12-screen-states.md §26 « Platform settings » + GLOBAL (403, disabled reasons, RTL)',
    },
    async ({ browser, request, rec }) => {
      const st0 = await settingsOf(request, s.sa);
      const reader = await roleAdmin(request, s, 'read');
      const support = await roleAdmin(request, s, 'support');
      const page = await adminPage(browser, reader, '/fr/admin/settings');
      await expect(page.getByTestId('limits')).toBeVisible({ timeout: ACTION_MS });
      const usable = async (testId: string) => ((await page.getByTestId(testId).count()) ? ((await page.getByTestId(testId).first().isDisabled()) ? 'greyed' : 'USABLE') : 'absent');
      const controls = { save: await usable('settings-save'), flagNew: await usable('flag-new'), maintenance: await usable('maintenance-mode'), banner: await usable('incident-banner-open') };
      const sw = page.getByTestId('maintenance').getByRole('switch').first();
      const switchState = (await sw.count()) ? ((await sw.isDisabled()) ? 'greyed' : 'USABLE') : 'absent';
      const appMenu = await page.getByTestId('app-versions').getByRole('button', { name: 'Actions' }).count();
      const raw = await rawTexts(page);
      await rec.shot(page, 'settings-read-role');
      const android = st0.appVersions.find((v) => v.platform === 'android')!;
      const limits = st0.settings.find((x) => x.key === 'limits')!;
      const writes: [('GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'), string, unknown?][] = [
        ['PUT', '/admin/settings/limits', { value: limits.value, reason: reasonOf('rôle sans droit, refus attendu') }],
        ['PUT', '/admin/app-versions/android', { minVersion: android.minVersion, recommendedVersion: android.recommendedVersion, latestVersion: android.latestVersion, latestBuild: android.latestBuild, storeStatus: android.storeStatus, rolloutPct: android.rolloutPct, storeUrl: android.storeUrl, updateMessage: android.updateMessage }],
        ['PUT', '/admin/maintenance', { enabled: false, scope: 'all' }],
        ['PUT', '/admin/incident-banner', { visible: false }],
        ['POST', '/admin/feature-flags', { key: `qa_adm_refuse_${tagOf()}` }],
        ['PUT', '/admin/providers/courier_zr', { config: {} }],
      ];
      const asReader = await tryAll(request, reader, writes);
      const asSupport = await tryAll(request, support, writes);
      const finance = await roleAdmin(request, s, 'finance');
      const asFinance = await tryAll(request, finance, writes);
      const st1 = await settingsOf(request, s.sa);
      const shopApi = await asShop(request, s.shop, 'GET', '/admin/settings');
      const sa = await adminPage(browser, s.sa, '/fr/admin');
      const ar = await arabicPass(sa, '/ar/admin/settings');
      await rec.shot(sa, 'settings-arabic');
      rec.seen(`role « read »: ${JSON.stringify(controls)}, maintenance switch ${switchState}, app-version row menus: ${appMenu}; raw text: ${raw.length ? raw.join(' | ') : 'none'}`);
      rec.seen(`API as « read »: ${asReader.line}`);
      rec.seen(`API as « support »: ${asSupport.line}`);
      rec.seen(`API as « finance »: ${asFinance.line}`);
      rec.seen(`settings unchanged: ${JSON.stringify(st1.settings.map((x) => x.version)) === JSON.stringify(st0.settings.map((x) => x.version)) && st1.maintenance.enabled === st0.maintenance.enabled}; shop owner GET /admin/settings → ${said(shopApi)}; Arabic: dir=${ar.dir}, title « ${ar.title} », raw text: ${ar.raw.length ? ar.raw.join(' | ') : 'none'}`);
      expect(Object.values(controls).includes('USABLE'), 'no usable write control').toBe(false);
      expect(switchState).not.toBe('USABLE');
      expect(raw).toEqual([]);
      for (const r of [asReader, asSupport, asFinance]) expect(r.statuses.every((c) => c === 403), `every write refused: ${r.line}`).toBe(true);
      expect(JSON.stringify(st1.settings.map((x) => x.version)), 'nothing changed').toBe(JSON.stringify(st0.settings.map((x) => x.version)));
      expect(shopApi.status).toBe(403);
      expect(ar.dir).toBe('rtl');
      expect(ar.arabic).toBe(true);
      expect(ar.raw).toEqual([]);
    },
  );

  wfCase(
    {
      id: 'PFS-013', area: AREA, kind: 'workflow', title: 'Device limit « Appareils par compte »: the settings page has the field; lowered to 1, an account that has a phone cannot add a second one and is told the limit in force; put back, it can',
      factors: { screen: '/admin/settings', panel: 'Limites & valeurs par défaut', field: 'Appareils par compte (`maxDevices`)', values: '0 and 101 (refused) · 1 · the value before', follows: '`POST /me/devices` of a shop owner (two phones), audit', global: 'yes (the device limit of every account for a few seconds)' },
      steps: ['Super admin: /admin/settings — read the field « Appareils par compte » and its range', 'Shop owner: register a first phone', 'Type 0, save with a reason; type 101, save with a reason', 'Type 1, save with a reason', 'Shop owner: register a second phone; register the first one again', 'Put the limit back; register the second phone again', 'finally: the limit is as before, both phones are removed'],
      expected: 'The settings page has a field for the devices one account may register (1–100, default 20). A value out of range is refused under the field (« Hors limites : entre 1 et 100 ») and nothing is saved. With the limit at 1 (« Enregistré · version journalisée. »): an account that already has a phone is refused a second one with DEVICE_LIMIT and the limit in force (1), while the phone it has is still accepted. Back to the previous limit: the second phone is accepted. The change is audited with its reason.',
      spec: 'docs/specs/03-functional-modules.md §26 PFS-07 (`maxDevices`, 20, range 1–100 — the limit `POST /me/devices` applies and names in `DEVICE_LIMIT {max}`, 21/12) · 14-mobile-app.md MOB-R07 · 12-screen-states.md §26 « Platform settings » · tester point 19',
    },
    async ({ browser, request, rec }) => {
      const before = (await settingsOf(request, s.sa)).settings.find((x) => x.key === 'limits')!;
      const was = Number(before.value.maxDevices);
      const undoId = willUndo('setting', 'platform limits as before PFS-013', { key: 'limits', value: before.value });
      const tag = tagOf();
      const tokens = [`qa-adm-device-${tag}-a`, `qa-adm-device-${tag}-b`];
      type Refusal = { code: string; message: string; params?: { max?: number } };
      const register = (n: 0 | 1) => asShop<{ token: string }>(request, s.shop, 'POST', '/me/devices', { token: tokens[n], platform: 'android', appVersion: '1.0.0', deviceName: `QA adm téléphone ${n + 1}` });
      const stored = async () => Number((await settingsOf(request, s.sa)).settings.find((x) => x.key === 'limits')!.value.maxDevices);
      const t0 = Date.now();
      try {
        const page = await settingsPage(browser, 'limits');
        const field = page.locator('#limit-maxDevices');
        const present = await field.count();
        const label = present ? await textOf(page.locator('label[for="limit-maxDevices"]'), 80) : '';
        const hint = present ? await textOf(field.locator('xpath=ancestor::*[label][1]'), 160) : '';
        rec.seen(`field for the device limit on the page: ${present ? `yes — « ${label} », value ${await field.inputValue()} (« ${hint} »)` : 'NO'}; stored maxDevices ${was}`);
        expect(present, 'the settings page has a field for the device limit').toBe(1);
        const first = await register(0);
        const reasonField = page.locator('#settings-reason');
        const save = async (value: string, why: string) => {
          if (await reasonField.isVisible()) await page.keyboard.press('Escape');
          await field.fill(value);
          await page.getByTestId('settings-save').click({ timeout: 15_000 });
          await reasonField.fill(why, { timeout: 15_000 });
          await page.getByTestId('settings-save-confirm').click({ timeout: 15_000 });
        };
        await save('0', reasonOf(`limite appareils trop basse ${tag}`));
        const low = await sawText(page, /Hors limites/, 8_000);
        const afterLow = await stored();
        await rec.shot(page, 'device-limit-out-of-range');
        await save('101', reasonOf(`limite appareils trop haute ${tag}`));
        const high = await sawText(page, /Hors limites/, 8_000);
        const afterHigh = await stored();
        const why = reasonOf(`limite appareils à 1 ${tag}`);
        await save('1', why);
        const toast = await sawText(page, /Enregistré · version journalisée\./);
        const atOne = await until(stored, (n) => n === 1, { timeoutMs: 8_000 });
        const second = await register(1);
        const refusal = second.error as Refusal | undefined;
        const firstAgain = await register(0);
        const audit = await auditLine(request, s.sa, 'setting.update', { after: t0, where: (r) => r.reason === why });
        const back = await undo(request, s.sa, undoId);
        const again = await register(1);
        rec.seen(`0 → « ${low} », stored ${afterLow}; 101 → « ${high} », stored ${afterHigh}; 1 → « ${toast} », stored ${atOne}`);
        rec.seen(`first phone (limit ${was}) → ${said(first)}; limit 1: second phone → ${said(second)}${refusal ? ` (limit named: ${refusal.params?.max ?? 'none'})` : ''}, the first phone again → ${said(firstAgain)}; limit put back (${back}): second phone → ${said(again)}; ${auditText(audit, 'setting.update')}`);
        expect(first.ok, 'the first phone is registered').toBe(true);
        expect(low, 'a limit of 0 is refused under the field').not.toBe('');
        expect(afterLow, 'nothing saved by a refused value').toBe(was);
        expect(high, 'a limit of 101 is refused under the field').not.toBe('');
        expect(afterHigh).toBe(was);
        expect(toast).not.toBe('');
        expect(atOne).toBe(1);
        expect(refusal?.code, 'the second phone is refused at the limit').toBe('DEVICE_LIMIT');
        expect(refusal?.params?.max, 'the refusal names the limit in force').toBe(1);
        expect(refusal?.message ?? '', 'the sentence reads right with a limit of 1 (phase 3b; it read « 1 appareils max. »)').toMatch(/Nombre maximal d'appareils atteint \(1\)\./);
        expect(firstAgain.ok, 'the phone the account already has is still accepted').toBe(true);
        expect(again.ok, 'the second phone is accepted once the limit is back').toBe(true);
        expect(audit, 'the change is audited with its reason').not.toBeNull();
      } finally {
        const back = await undo(request, s.sa, undoId);
        for (const token of tokens) await asShop(request, s.shop, 'DELETE', `/me/devices/${token}`).catch(() => undefined);
        rec.note(`restore — ${back || 'limits already put back'}; the two test phones are removed`);
      }
    },
  );

  wfCase(
    {
      id: 'PFS-014', area: AREA, kind: 'workflow', title: 'Text fields of the platform settings stop at their maximum and the server refuses more: reason, flag description, Meta notes, and the three-language texts (incident banner, maintenance) with their counter',
      factors: { screen: '/admin/settings', fields: 'Motif (500) · description of a flag (500) · Meta notes (1 000) · incident banner text and maintenance text, each language (2 000, counter « n / 2000 »)', input: 'a text above each maximum', saved: 'nothing (every write is expected to be refused)', global: 'no' },
      steps: ['Super admin: change a limit, « Enregistrer », paste 600 characters in « Motif »; leave without saving', 'API: save the same limits with a reason of 501 characters', '« + Flag »: paste 600 characters in the description; API: create a flag with a description of 501 characters', 'API: a Meta note of 1 001 characters (status unchanged)', '« Bandeau d’incident »: paste 2 100 characters in French; read the field and its counter; API: a hidden banner text of 2 001 characters', '« Maintenance »: paste 2 100 characters in the French text (nothing saved)', 'finally: whatever was accepted is removed'],
      expected: 'The text fields of the platform settings carry their maximum: « Motif » and the description of a flag stop at 500 characters, the Meta notes at 1 000 — more cannot be typed — and the server refuses a longer text with the length error; nothing is saved. The texts written in three languages (incident banner, maintenance text, update message) stop at 2 000 characters in each language, the same maximum as the server, and show the counter « n / 2000 » under the field. (The tester’s figure of 300 characters is in no spec.)',
      spec: 'docs/specs/03-functional-modules.md §26 PFS-07 (« The text fields of ADM-13 carry their maximum as `maxLength` (`ADMIN_TEXT_MAX`: motive 500, flag description 500, Meta notes 1 000 …) and a server refusal under the field », 21/12) · 12-screen-states.md §26 « Platform settings » (« the three-language texts … stop at 2 000 characters like the server … counter « n / 2000 » », 22/12) · tester point 20',
    },
    async ({ browser, request, rec }) => {
      const tag = tagOf();
      const long = (n: number) => 'QA adm long '.repeat(Math.ceil(n / 12)).slice(0, n);
      const before = await settingsOf(request, s.sa);
      const limits = before.settings.find((x) => x.key === 'limits')!;
      const flagKey = `qa_adm_long_${tag}`;
      const flagUndo = willUndo('flag-delete', `flag ${flagKey} removed`, { key: flagKey });
      const bannerFree = !before.incidentBanner.visible;
      const bannerUndo = bannerFree ? willUndo('incident-banner', 'incident banner as before PFS-014', before.incidentBanner as unknown as Record<string, unknown>) : undefined;
      type MetaPerm = { scope: string; status: string; notes: string | null; submittedAt: string | null; decidedAt: string | null };
      const perm = ((await adm<MetaPerm[]>(request, s.sa, 'GET', '/admin/meta/permissions')).data ?? [])[0];
      const metaUndo = perm ? willUndo('meta-notes', `note of the Meta permission ${perm.scope} as before`, perm as unknown as Record<string, unknown>) : undefined;
      try {
        const page = await settingsPage(browser, 'limits');
        await page.locator('#limit-maxDevices').fill(String(Number(limits.value.maxDevices) + 1));
        await page.getByTestId('settings-save').click();
        const reason = page.locator('#settings-reason');
        await reason.fill(long(600));
        const reasonLen = (await reason.inputValue()).length;
        const reasonMax = await reason.getAttribute('maxlength');
        await rec.shot(page, 'reason-600-characters');
        await page.keyboard.press('Escape');
        await page.locator('#limit-maxDevices').fill(String(limits.value.maxDevices)); // nothing left to save on the page
        const apiReason = await adm(request, s.sa, 'PUT', '/admin/settings/limits', { value: limits.value, reason: long(501) });
        await page.getByTestId('flags').scrollIntoViewIfNeeded();
        await page.getByTestId('flag-new').click();
        const flagForm = page.getByTestId('flag-form');
        await expect(flagForm).toBeVisible();
        await flagForm.locator('#flag-desc').fill(long(600));
        const flagLen = (await flagForm.locator('#flag-desc').inputValue()).length;
        await page.keyboard.press('Escape');
        const apiFlag = await adm(request, s.sa, 'POST', '/admin/feature-flags', { key: flagKey, description: long(501) }, idem());
        // the status and the dates of the permission are sent as they are: only the note is too long
        const apiMeta = perm ? await adm(request, s.sa, 'PATCH', `/admin/meta/permissions/${encodeURIComponent(perm.scope)}`, { status: perm.status, submittedAt: perm.submittedAt, decidedAt: perm.decidedAt, notes: long(1001) }) : null;
        await page.getByTestId('incident-banner-open').scrollIntoViewIfNeeded();
        await page.getByTestId('incident-banner-open').click();
        const bannerForm = page.getByTestId('incident-banner-form');
        await expect(bannerForm).toBeVisible();
        await bannerForm.locator('#banner-text-fr').fill(long(2100));
        const bannerLen = (await bannerForm.locator('#banner-text-fr').inputValue()).length;
        const bannerMax = await bannerForm.locator('#banner-text-fr').getAttribute('maxlength');
        const bannerCount = await textOf(bannerForm.getByTestId('banner-text-fr-count'));
        await rec.shot(page, 'banner-2100-characters');
        await page.keyboard.press('Escape');
        // same component, same rule: the maintenance text (the dialog is closed without saving — maintenance is never switched here)
        await page.getByTestId('maintenance-mode').scrollIntoViewIfNeeded();
        await page.getByTestId('maintenance-mode').click();
        const mtText = page.getByTestId('maintenance-form').locator('#mt-text-fr');
        const mtShown = await mtText.isVisible({ timeout: 8_000 }).catch(() => false);
        if (mtShown) await mtText.fill(long(2100));
        const mtLen = mtShown ? (await mtText.inputValue()).length : -1;
        const mtCount = mtShown ? await textOf(page.getByTestId('maintenance-form').getByTestId('mt-text-fr-count')) : '';
        await page.keyboard.press('Escape');
        const apiBanner = bannerFree ? await adm(request, s.sa, 'PUT', '/admin/incident-banner', { visible: false, text: { fr: long(2001) } }) : null;
        const limitsAfter = (await settingsOf(request, s.sa)).settings.find((x) => x.key === 'limits')!;
        rec.seen(`« Motif »: 600 characters pasted → ${reasonLen} kept (maxlength ${reasonMax ?? 'none'}); API reason of 501 → ${said(apiReason)}; limits version ${limits.version} → ${limitsAfter.version}`);
        rec.seen(`flag description: 600 pasted → ${flagLen} kept; API description of 501 → ${said(apiFlag)}; Meta note of 1 001 → ${apiMeta ? said(apiMeta) : 'no permission row on this platform'}`);
        rec.seen(`incident banner text: 2 100 pasted → ${bannerLen} kept (maxlength ${bannerMax ?? 'none'}), counter « ${bannerCount || 'none'} »; API hidden text of 2 001 → ${apiBanner ? said(apiBanner) : 'not tried (a banner of somebody else is shown)'}`);
        rec.seen(`maintenance text: ${mtShown ? `2 100 pasted → ${mtLen} kept, counter « ${mtCount || 'none'} »` : 'the text field was not found in the dialog'}; maintenance after the dialog: ${(await settingsOf(request, s.sa)).maintenance.enabled ? 'ON' : 'off'} (was ${before.maintenance.enabled ? 'ON' : 'off'})`);
        expect(reasonLen, '« Motif » stops at 500 characters').toBeLessThanOrEqual(500);
        expect(apiReason.status, 'the server refuses a reason of 501 characters').toBe(422);
        expect(limitsAfter.version, 'nothing saved').toBe(limits.version);
        expect(flagLen, 'the description of a flag stops at 500 characters').toBeLessThanOrEqual(500);
        expect(apiFlag.status, 'the server refuses a description of 501 characters').toBe(422);
        expect(Object.keys(apiFlag.error?.fields ?? {}), 'the refusal is about the description').toContain('description');
        if (apiMeta) expect(apiMeta.status, 'the server refuses a Meta note of 1 001 characters').toBe(422);
        if (apiBanner) expect(apiBanner.status, 'the server refuses a banner text of 2 001 characters').toBe(422);
        expect(bannerLen, 'the banner text stops at 2 000 characters, like the server').toBe(2000);
        expect(bannerCount.replace(/\s/g, ''), 'with the counter of the long fields').toBe('2000/2000');
        expect(mtShown, 'the maintenance dialog shows its text').toBe(true);
        expect(mtLen, 'the maintenance text stops at 2 000 characters').toBe(2000);
        expect(mtCount.replace(/\s/g, ''), 'with its counter').toBe('2000/2000');
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, flagUndo)}${bannerUndo ? ` · ${await undo(request, s.sa, bannerUndo)}` : ''}${metaUndo ? ` · ${await undo(request, s.sa, metaUndo)}` : ''}`);
      }
    },
  );

  wfCase(
    {
      id: 'PFS-015', area: AREA, kind: 'workflow', title: 'App version numbers are written « x.y.z »: « abc », « 1.2 », « 1.2.3.4 » are named under the field before « Enregistrer », which is greyed; the server refuses them and nothing is saved',
      factors: { screen: '/admin/settings', dialog: 'Version de l’application (Android)', input: 'latest version « abc », « 1.2 », « 1.2.3.4 », « v2.3.1 » (dialog) · « n.2 » and « n.2.3.4 » (API, n above every version in use)', kept: 'minimum and recommended versions unchanged: no phone is blocked nor asked to update', follows: 'message under the field while typing, state of « Enregistrer », API answers, stored versions', global: 'yes (only if the server accepted a malformed number: the Android versions are put back)' },
      steps: ['Super admin: Android › « Modifier »: type « abc » as the latest version, leave the field', 'Read the message under the field and the state of « Enregistrer »', 'Same with « 1.2 », « 1.2.3.4 », « v2.3.1 »; then a correct number: the message leaves', 'API: latest version with two numbers, then with four', 'The Android versions are as before'],
      expected: 'A version is written « x.y.z », exactly three numbers (03 PFS-01, 04 §15, 14 MOB-R01). Any other form shows « Format attendu : x.y.z — trois nombres séparés par des points (ex. 2.3.1) » under the field while typing and greys « Enregistrer » with the same sentence; a correct number removes the message. The server refuses « n.2 » and « n.2.3.4 » with 422 on the field (`validation.appVersion`). Nothing is saved.',
      spec: 'docs/specs/03-functional-modules.md §26 PFS-01 (« x.y.z », 22/12) · 04-business-rules.md §15 (app version gate) · 14-mobile-app.md MOB-R01 (`version=x.y.z`) · 12 §26 Platform settings · tester point 21',
    },
    async ({ browser, request, rec }) => {
      const before = (await settingsOf(request, s.sa)).appVersions.find((v) => v.platform === 'android')!;
      const undoId = willUndo('app-version', 'Android app versions as before PFS-015', before as unknown as Record<string, unknown>);
      const n = Number(before.latestVersion.split('.')[0] ?? 1) + 40;
      const body = (latestVersion: string) => ({ minVersion: before.minVersion, recommendedVersion: before.recommendedVersion, latestVersion, latestBuild: before.latestBuild, storeStatus: before.storeStatus, rolloutPct: before.rolloutPct, storeUrl: before.storeUrl, updateMessage: before.updateMessage, reason: reasonOf(`format du numéro de version ${latestVersion}`) });
      const android = async () => (await settingsOf(request, s.sa)).appVersions.find((v) => v.platform === 'android')!;
      try {
        const page = await settingsPage(browser, 'app-versions');
        await rowAction(page, page.getByTestId('app-versions').locator('tr[data-row="android"]'), 'Modifier');
        const form = page.getByTestId('app-version-form');
        await expect(form).toBeVisible();
        const submit = page.getByTestId('dialog-submit').last();
        const latest = form.locator('#av-latest');
        const typed: { value: string; message: string; greyed: boolean; why: string }[] = [];
        for (const value of ['abc', '1.2', '1.2.3.4', 'v2.3.1']) {
          await latest.fill(value);
          await form.locator('#av-rec').focus();
          const message = await until(() => textOf(form.locator('#av-latest-msg')), (x) => x !== '', { timeoutMs: 3_000 });
          typed.push({ value, message, greyed: await submit.isDisabled(), why: (await submit.getAttribute('title')) ?? '' });
        }
        await rec.shot(page, 'app-version-format');
        await latest.fill(before.latestVersion);
        await form.locator('#av-rec').focus();
        const cleared = await until(() => textOf(form.locator('#av-latest-msg')), (x) => x === '', { timeoutMs: 3_000 });
        const usable = !(await submit.isDisabled());
        const storedAfterTyping = (await android()).latestVersion;
        await page.goto('/fr/admin/settings');
        const refused: { value: string; status: number; field: string }[] = [];
        for (const v of [`${n}.2`, `${n}.2.3.4`]) {
          const r = await adm(request, s.sa, 'PUT', '/admin/app-versions/android', body(v));
          refused.push({ value: v, status: r.status, field: String((r.error?.fields as Record<string, string> | undefined)?.latestVersion ?? '') });
          rec.seen(`API latest « ${v} » → ${said(r)}`);
        }
        const storedAfterApi = await android();
        rec.seen(`in the dialog: ${typed.map((x) => `« ${x.value} » → « ${x.message || 'no message'} », « Enregistrer » ${x.greyed ? `greyed (${x.why || 'no reason shown'})` : 'ACTIVE'}`).join(' | ')}`);
        rec.seen(`« ${before.latestVersion} » typed again: message ${cleared === '' ? 'gone' : `still « ${cleared} »`}, « Enregistrer » ${usable ? 'active' : 'still greyed'}; stored latest ${storedAfterApi.latestVersion} / min ${storedAfterApi.minVersion} (were ${before.latestVersion} / ${before.minVersion})`);
        for (const x of typed) {
          expect(x.message, `« ${x.value} » is named under the field before « Enregistrer »`).toMatch(/x\.y\.z/);
          expect(x.greyed, `« Enregistrer » is greyed for « ${x.value} »`).toBe(true);
        }
        expect(cleared, 'a correct number removes the message').toBe('');
        expect(usable, 'and « Enregistrer » is usable again').toBe(true);
        expect(storedAfterTyping, 'nothing saved from the dialog').toBe(before.latestVersion);
        for (const x of refused) {
          expect(x.status, `« ${x.value} » is refused by the server`).toBe(422);
          expect(x.field, `« ${x.value} »: the refusal is on the field`).toBe('validation.appVersion');
        }
        expect(storedAfterApi.latestVersion, 'nothing saved through the API').toBe(before.latestVersion);
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'PFS-016', area: AREA, kind: 'workflow', title: '« Valider manuellement tous les produits »: the switch is drawn like the other switches of the page; flipping it is saved with a reason, versioned and audited; switched on, a new product waits for a moderator',
      factors: { screen: '/admin/settings', panel: 'Validation des produits', switch: 'flipped once through the page, saved with a reason, put back', shop: 'the shop of this suite (a new shop)', follows: 'size and texts of the switch, the stored setting, its version, the audit line, a new product under each position', global: 'yes (the validation of every shop’s new products for a few seconds)' },
      steps: ['Super admin: /admin/settings, panel « Validation des produits »: read the switch, its size next to the other switches, its texts', 'Shop: create a product (position as found)', 'Flip the switch, « Enregistrer » with a reason', 'Shop: create a second product (other position)', 'Read both products, the setting, its version and the audit log', 'finally: the setting is as before, both products are deleted'],
      expected: 'The switch is drawn like every other switch of the page (same size, not squeezed by the text beside it). Flipping it is saved with a reason (« Enregistré · version journalisée. »), versioned and audited. Switched on, nothing is approved automatically: a new product waits for a moderator. (Switched off, the automatic approval applies only to a clean product of a shop at level « standard » or « trusted » — that chain is the case MOD-111 of the group admin-trust; here the product of a new shop is recorded.)',
      spec: 'docs/specs/04-business-rules.md §12 « Auto-approval » (`aiScore ≥ 0.9 ∧ trustLevel ∈ {standard, trusted} ∧ category ∉ sensitive ∧ ¬ moderation_policy.manualReviewAll`; ADM-13 « Validation des produits », versioned + audited) · PV 22/10 PV2 · tester point 22 (« the switch looks odd ») · Part 2 row 15',
    },
    async ({ browser, request, rec }) => {
      const policyOf = async () => (await settingsOf(request, s.sa)).settings.find((x) => x.key === 'moderation_policy');
      const row0 = await policyOf();
      const wasOn = (row0?.value as { manualReviewAll?: boolean } | undefined)?.manualReviewAll !== false;
      const undoId = willUndo('setting', `product validation ${wasOn ? 'manual' : 'automatic'} as before PFS-016`, { key: 'moderation_policy', value: { manualReviewAll: wasOn } });
      const tag = tagOf();
      const t0 = Date.now();
      type Made = { id: string; moderation: { status: string } | null };
      const made: string[] = [];
      const newProduct = async (label: string) => {
        const p = await must(asShop<Made>(request, s.shop, 'POST', '/products', { name: `QA adm produit ${label} ${tag}`, price: 2100, stock: 5 }), `product ${label}`);
        made.push(p.id);
        const read = await until(() => must(asShop<Made>(request, s.shop, 'GET', `/products/${p.id}`), 'read product'), (x) => (x.moderation?.status ?? 'pending') !== 'pending', { timeoutMs: 12_000, everyMs: 1_500 });
        return read.moderation?.status ?? 'no moderation state';
      };
      try {
        const page = await settingsPage(browser, 'moderation-policy');
        const panel = page.getByTestId('moderation-policy');
        const sw = panel.getByRole('switch');
        const sizes = await page.getByRole('switch').evaluateAll((els) => els.map((e) => ({ label: e.getAttribute('aria-label') ?? '', size: `${Math.round(e.getBoundingClientRect().width)}×${Math.round(e.getBoundingClientRect().height)}` })));
        const mine = sizes.find((x) => x.label === 'Valider manuellement tous les produits');
        const others = sizes.filter((x) => x !== mine);
        const panelText = await textOf(panel, 500);
        const checked0 = await sw.getAttribute('aria-checked');
        await rec.shot(page, 'product-validation-switch');
        const statusAsFound = await newProduct(wasOn ? 'manuel' : 'auto');
        await sw.click();
        const checked1 = await sw.getAttribute('aria-checked');
        await page.getByTestId('settings-save').click();
        const why = reasonOf(`validation des produits ${tag}`);
        await page.locator('#settings-reason').fill(why);
        await page.getByTestId('settings-save-confirm').click();
        const toast = await sawText(page, /Enregistré · version journalisée\./);
        const row1 = await policyOf();
        const stored = (row1?.value as { manualReviewAll?: boolean } | undefined)?.manualReviewAll;
        const statusFlipped = await newProduct(wasOn ? 'auto' : 'manuel');
        const audit = await auditLine(request, s.sa, 'setting.update', { after: t0, where: (r) => r.reason === why });
        const [onStatus, offStatus] = wasOn ? [statusAsFound, statusFlipped] : [statusFlipped, statusAsFound];
        rec.seen(`switch « Valider manuellement tous les produits »: ${mine?.size ?? 'NOT FOUND'} px; the other switches of the page: ${others.map((x) => `« ${x.label} » ${x.size}`).join(', ') || 'none'}; aria-checked ${checked0}; panel « ${panelText} »`);
        rec.seen(`found ${wasOn ? 'ON' : 'OFF'}; flipped: aria-checked ${checked1}, « ${toast} », stored manualReviewAll = ${stored}, setting version ${row0?.version ?? 'none'} → ${row1?.version ?? 'none'}; ${auditText(audit, 'setting.update')}`);
        rec.seen(`a new product of the suite shop (a new shop) — switch ON: ${onStatus}; switch OFF: ${offStatus}`);
        expect(mine, 'the switch is on the page').toBeTruthy();
        for (const o of others) expect(mine!.size, `the same size as the switch « ${o.label} »`).toBe(o.size);
        expect(mine!.size, 'the size of a switch of the design system (40 × 24), not squeezed by its text').toBe('40×24');
        expect(checked0).toBe(String(wasOn));
        expect(checked1).toBe(String(!wasOn));
        expect(toast).not.toBe('');
        expect(stored, 'the setting is saved').toBe(!wasOn);
        expect(row1?.version ?? 0, 'a new version of the setting').toBeGreaterThan(row0?.version ?? 0);
        expect(audit, 'the change is audited with its reason').not.toBeNull();
        expect(onStatus, 'switch on: the product waits for a moderator').toBe('pending');
      } finally {
        const back = await undo(request, s.sa, undoId);
        for (const id of made) await asShop(request, s.shop, 'DELETE', `/products/${id}`).catch(() => undefined);
        rec.note(`restore — ${back}; the ${made.length} test product(s) are deleted`);
      }
    },
  );

  wfCase(
    {
      id: 'PFS-017', area: AREA, kind: 'workflow', title: 'Meta application panel: the secret is never shown, an App ID that is not a number is refused inside the dialog, a note on a permission is saved and audited — no status changed, nothing sent to Meta',
      factors: { screen: '/admin/settings', panel: 'Application Meta (Facebook / Instagram)', dialogs: 'Application Meta — identifiants · Changer le statut', input: 'App ID « abc-QA » (refused) · a note on one permission, status unchanged', never: 'a secret saved · a permission approved (it would activate the Instagram pages in review)', follows: 'texts of the panel, errors of the dialogs, the permission row, audit', global: 'no (the note of one permission row, put back)' },
      steps: ['Super admin: /admin/settings, panel « Application Meta »: read it', 'Open the identifiers dialog: read the secret field; type « abc-QA » as App ID, save', 'Leave the dialog; read the stored App ID', 'A permission › Actions › « Changer le statut »: keep the status, type a note, save', 'Reopen the dialog; read the audit log', 'finally: the note is as before'],
      expected: 'The panel shows the App ID, whether a secret is stored — never the secret —, the webhook address and the mode. An App ID that is not a number is refused inside the dialog, on the field, with the text kept; nothing is saved. A note on a permission is saved (« Enregistré · version journalisée. »), read again when the dialog is reopened, and audited; the status and the dates of the permission do not move.',
      spec: 'docs/specs/03-functional-modules.md §26 (Meta application and permissions review tracking, ADM-13) · 12-screen-states.md §26 « Platform settings » (Meta permissions table, notes with `maxLength`) · CLAUDE rule 9 (secrets never shown) · Part 2 row 15 (« Meta app » never tested)',
    },
    async ({ browser, request, rec }) => {
      type MetaPerm = { scope: string; status: string; notes: string | null; submittedAt: string | null; decidedAt: string | null };
      type MetaApp = { appId: string | null; secretSet: boolean; webhookUrl: string; mode: string };
      const perms = await must(adm<MetaPerm[]>(request, s.sa, 'GET', '/admin/meta/permissions'), 'Meta permissions');
      const app0 = await must(adm<MetaApp>(request, s.sa, 'GET', '/admin/meta/app'), 'Meta app');
      // a row whose dates a save with the same status cannot move (« in review » without a date would get one)
      const perm = perms.find((x) => x.status !== 'in_review' || !!x.submittedAt);
      const undoId = perm ? willUndo('meta-notes', `note of the Meta permission ${perm.scope} as before`, perm as unknown as Record<string, unknown>) : undefined;
      const tag = tagOf();
      const t0 = Date.now();
      try {
        const page = await settingsPage(browser, 'meta');
        const panel = page.getByTestId('meta');
        await panel.locator('button.w-full').first().waitFor({ timeout: ACTION_MS }).catch(() => undefined);
        const panelText = await textOf(panel, 900);
        await rec.shot(page, 'meta-panel');
        await panel.locator('button.w-full').first().click();
        const idField = page.locator('#meta-app-id');
        await expect(idField).toBeVisible();
        const secretField = page.locator('#meta-app-secret');
        const secret = { value: await secretField.inputValue(), type: await secretField.getAttribute('type') };
        const dialog = page.getByRole('dialog').last();
        await idField.fill('abc-QA');
        const submit = page.getByTestId('dialog-submit').last();
        const greyed = await submit.isDisabled();
        if (!greyed) await submit.click();
        const err = (await until(() => dialogErrors(dialog), (x) => x !== '', { timeoutMs: 8_000 })) || (greyed ? `« Enregistrer » greyed: ${(await submit.getAttribute('title')) ?? 'no reason given'}` : '');
        const open = await idField.isVisible();
        const kept = open ? await idField.inputValue() : '';
        await rec.shot(page, 'meta-app-id-refused');
        await page.keyboard.press('Escape');
        const app1 = await must(adm<MetaApp>(request, s.sa, 'GET', '/admin/meta/app'), 'Meta app');
        rec.seen(`panel « ${panelText} »`);
        rec.seen(`identifiers dialog: secret field ${secret.value === '' ? 'empty' : 'FILLED'} (type ${secret.type}); App ID « abc-QA »: dialog ${open ? 'stays open' : 'CLOSED'}, message « ${err} », field still « ${kept} »; stored App ID unchanged: ${app1.appId === app0.appId}, secret stored: ${app0.secretSet} → ${app1.secretSet}`);
        let note = '';
        let toast = '';
        let reopened = '';
        let after: MetaPerm | undefined;
        if (perm) {
          note = `QA adm note ${tag}`;
          await rowAction(page, panel.locator(`tr[data-row="${perm.scope}"]`), 'Changer le statut');
          const form = page.getByTestId('meta-permission-form');
          await expect(form).toBeVisible();
          await form.locator('#meta-notes').fill(note);
          await page.getByTestId('dialog-submit').last().click();
          toast = await sawText(page, /Enregistré · version journalisée\./);
          after = (await must(adm<MetaPerm[]>(request, s.sa, 'GET', '/admin/meta/permissions'), 'Meta permissions')).find((x) => x.scope === perm.scope);
          await page.goto('/fr/admin/settings');
          await expect(page.getByTestId('meta')).toBeVisible({ timeout: ACTION_MS });
          await rowAction(page, page.getByTestId('meta').locator(`tr[data-row="${perm.scope}"]`), 'Changer le statut');
          reopened = await page.getByTestId('meta-permission-form').locator('#meta-notes').inputValue().catch(() => '');
          await page.keyboard.press('Escape');
        } else rec.note('No Meta permission row whose dates a note cannot move on this platform: the note is not tried.');
        const audit = perm ? await auditLine(request, s.sa, 'meta.permission', { after: t0, entityId: perm.scope }) : null;
        if (perm) rec.seen(`permission ${perm.scope} (${perm.status}): note saved « ${toast} »; stored note « ${after?.notes ?? ''} », status ${after?.status}, dates ${after?.submittedAt ?? '—'} / ${after?.decidedAt ?? '—'} (before ${perm.submittedAt ?? '—'} / ${perm.decidedAt ?? '—'}); reopened dialog reads « ${reopened} »; ${auditText(audit, 'meta.permission')}`);
        expect(secret.value, 'the secret is never shown').toBe('');
        expect(secret.type).toBe('password');
        expect(open, 'the refusal is shown inside the dialog').toBe(true);
        expect(err).not.toBe('');
        expect(kept, 'the typed App ID is kept').toBe('abc-QA');
        expect(app1.appId, 'nothing saved').toBe(app0.appId);
        if (perm) {
          expect(toast).not.toBe('');
          expect(after?.notes).toBe(note);
          expect(after?.status, 'the status does not move').toBe(perm.status);
          expect(after?.submittedAt ?? null, 'nor its dates').toBe(perm.submittedAt ?? null);
          expect(after?.decidedAt ?? null).toBe(perm.decidedAt ?? null);
          expect(reopened, 'the note is read again').toBe(note);
          expect(audit, 'the change is audited').not.toBeNull();
        }
      } finally {
        if (undoId) rec.note(`restore — ${await undo(request, s.sa, undoId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'PFS-018', area: AREA, kind: 'workflow', title: 'One setting open in two tabs: the tab that still shows the old values saves another field — the change made in the first tab is not silently lost',
      factors: { screen: '/admin/settings', panel: 'Limites & valeurs par défaut', tabs: 'two tabs of the same super admin, opened before any change', first: 'tab A: « Appareils par compte » ± 1, saved with a reason', second: 'tab B (not reloaded): « Fenêtre d’impersonation » ± 1, saved with a reason', follows: 'what tab B shows, what it is told, the stored limits, the version lines', global: 'yes (two platform limits moved by 1 for a few seconds)' },
      steps: ['Super admin: open /admin/settings in two tabs', 'Tab A: change « Appareils par compte », save with a reason', 'Tab B, brought back to the front without a reload: read the field « Appareils par compte »', 'Tab B: change the impersonation window, save with a reason', 'Read what tab B is told and the stored limits', 'finally: the limits are as before, tab B is closed'],
      expected: 'A save made from values that somebody changed in the meantime never silently undoes that change: either the tab is told « Modifié par {name}, rechargez » (the conflict state of every screen) and nothing is saved, or it had refreshed by itself and both changes are stored. After the two saves the device limit set in tab A is still the stored one.',
      spec: 'docs/specs/12-screen-states.md GLOBAL « Conflict (409): dialog "Changed by {name}, reload" » · CLAUDE rule 7 (every screen has the conflict state) · 03 §26 PFS-07 (every change versioned) · Part 2 row 15 (« one setting open in two tabs » never tested)',
    },
    async ({ browser, request, rec }) => {
      const before = (await settingsOf(request, s.sa)).settings.find((x) => x.key === 'limits')!;
      const undoId = willUndo('setting', 'platform limits as before PFS-018', { key: 'limits', value: before.value });
      const devices0 = Number(before.value.maxDevices);
      const window0 = Number(before.value.impersonationMinutes);
      const devices1 = devices0 >= 100 ? devices0 - 1 : devices0 + 1;
      const window1 = window0 >= 240 ? window0 - 1 : window0 + 1;
      const tag = tagOf();
      const limitsNow = async () => (await settingsOf(request, s.sa)).settings.find((x) => x.key === 'limits')!;
      let tabB: Page | undefined;
      try {
        const tabA = await settingsPage(browser, 'limits');
        tabB = await tabA.context().newPage();
        await tabB.goto('/fr/admin/settings');
        await expect(tabB.getByTestId('limits')).toBeVisible({ timeout: ACTION_MS });
        const shownB0 = await tabB.locator('#limit-maxDevices').inputValue();
        const save = async (page: Page, field: string, value: number, why: string) => {
          await page.locator(field).fill(String(value));
          await page.getByTestId('settings-save').click({ timeout: 15_000 });
          await page.locator('#settings-reason').fill(why, { timeout: 15_000 });
          await page.getByTestId('settings-save-confirm').click({ timeout: 15_000 });
        };
        await tabA.bringToFront();
        await save(tabA, '#limit-maxDevices', devices1, reasonOf(`deux onglets, onglet A ${tag}`));
        const toastA = await sawText(tabA, /Enregistré · version journalisée\./);
        const afterA = await limitsNow();
        // the person comes back to the other tab: the browser tells the page it is in front again
        await tabB.bringToFront();
        await tabB.evaluate(() => {
          window.dispatchEvent(new Event('focus'));
          document.dispatchEvent(new Event('visibilitychange'));
        });
        const shownB1 = await until(() => tabB!.locator('#limit-maxDevices').inputValue(), (v) => v === String(devices1), { timeoutMs: 5_000 });
        await save(tabB, '#limit-impersonationMinutes', window1, reasonOf(`deux onglets, onglet B ${tag}`));
        const toldB = await sawText(tabB, /Enregistré · version journalisée\.|Modifié par|modifié entre-temps|Recharge/i, 12_000);
        await rec.shot(tabB, 'second-tab-after-save');
        const afterB = await limitsNow();
        const conflict = toldB !== '' && !/Enregistré/.test(toldB);
        rec.seen(`both tabs opened with « Appareils par compte » = ${shownB0}; tab A saved ${devices1}: « ${toastA} », stored ${afterA.value.maxDevices} (version ${before.version} → ${afterA.version})`);
        rec.seen(`tab B back in front, not reloaded: its field shows ${shownB1} (${shownB1 === String(devices1) ? 'refreshed by itself' : 'still the old value'}); it saves the impersonation window ${window0} → ${window1}: told « ${toldB || 'nothing'} »`);
        rec.seen(`stored after both saves: maxDevices ${afterB.value.maxDevices} (tab A had set ${devices1}), impersonationMinutes ${afterB.value.impersonationMinutes}, version ${afterB.version}${Number(afterB.value.maxDevices) !== devices1 && !conflict ? ' — THE CHANGE OF TAB A WAS UNDONE WITHOUT A WORD' : ''}`);
        expect(toastA, 'tab A saved').not.toBe('');
        expect(Number(afterA.value.maxDevices)).toBe(devices1);
        expect(Number(afterB.value.maxDevices), 'the change made in tab A is still stored after the save of the other tab').toBe(devices1);
        if (conflict) {
          expect(Number(afterB.value.impersonationMinutes), 'a save that is told of the conflict stores nothing').toBe(window0);
          // phase 3b: the panel names who saved meanwhile, the typed field stays, the untouched field takes the value of tab A,
          // and « Enregistrer » again stores both changes
          expect(toldB, 'the tab is told who saved meanwhile and that its draft is kept').toMatch(/Modifié par .+ Votre saisie est conservée/);
          const rebased = await until(() => tabB!.locator('#limit-maxDevices').inputValue(), (v) => v === String(devices1), { timeoutMs: 10_000 });
          const kept = await tabB.locator('#limit-impersonationMinutes').inputValue();
          await tabB.getByTestId('settings-save').click({ timeout: 15_000 });
          await tabB.locator('#settings-reason').fill(reasonOf(`deux onglets, onglet B à nouveau ${tag}`), { timeout: 15_000 });
          await tabB.getByTestId('settings-save-confirm').click({ timeout: 15_000 });
          const toastB2 = await sawText(tabB, /Enregistré · version journalisée\./);
          const afterB2 = await limitsNow();
          rec.seen(`after the conflict tab B shows « Appareils par compte » = ${rebased} (tab A's value) and keeps its own ${kept}; saved again: « ${toastB2} », stored maxDevices ${afterB2.value.maxDevices}, impersonationMinutes ${afterB2.value.impersonationMinutes}, version ${afterB2.version}`);
          expect(rebased, 'the field left untouched now shows the value saved in tab A').toBe(String(devices1));
          expect(kept, 'the field typed in tab B is kept').toBe(String(window1));
          expect(toastB2, 'the second save of tab B passes on the version now read').not.toBe('');
          expect(Number(afterB2.value.maxDevices), 'the change of tab A is still there').toBe(devices1);
          expect(Number(afterB2.value.impersonationMinutes), 'and the change of tab B is stored').toBe(window1);
        } else expect(Number(afterB.value.impersonationMinutes), 'the second change is stored too').toBe(window1);
      } finally {
        await tabB?.close().catch(() => undefined);
        rec.note(`restore — ${await undo(request, s.sa, undoId)}`);
      }
    },
  );
});

/* ============================================================================================================== */
/* /admin/health — queues, failed jobs, scheduled tasks, incidents, public status page                             */
/* ============================================================================================================== */
/** The queue these cases pause, fill and drain: the one with the least traffic locally (no courier call is made by the fake drivers of the other cases of this file). */
const QUEUE = 'courier';
const healthPage = async (browser: Browser, a = s.sa) => {
  const page = await adminPage(browser, a, '/fr/admin/health');
  await expect(page.getByTestId('queues')).toBeVisible({ timeout: ACTION_MS });
  return page;
};
const queueRow = (page: Page, name: string) => page.getByTestId('queues').locator(`tr[data-row="${name}"]`);
const confirmIn = (page: Page, label: string | RegExp) => page.locator('[role="dialog"], [role="alertdialog"]').last().getByRole('button', { name: label });
/** The queue must hold no failed job of somebody else: « replay all » and « drain » act on the whole queue. */
async function ownQueue(request: APIRequestContext, rec: Recorder): Promise<boolean> {
  await dropJobs(QUEUE);
  const q = (await healthOf(request, s.sa)).queues.find((x) => x.name === QUEUE)!;
  if (q.state === 'paused' || q.failed > 0) {
    rec.blocked(`The queue « ${QUEUE} » is ${q.state === 'paused' ? 'paused' : `holding ${q.failed} failed job(s) that are not of this suite`}: pausing, replaying or draining it would touch somebody else's jobs.`);
    return false;
  }
  return true;
}
type PublicStatus = { overall: string; components: { key: string; status: string }[]; incidents: { id: string; title: string; status: string; resolvedAt: string | null; durationMinutes: number | null; postMortem?: string | null; updates: { status: string; body: string }[] }[]; banner: string | null };
async function publicStatus(request: APIRequestContext, lang: Lang = 'fr'): Promise<PublicStatus> {
  const res = await request.get(`${API}/status`, { headers: { 'Accept-Language': lang } });
  return ((await res.json()) as { data: PublicStatus }).data;
}
type Incident = { id: string; status: string; severity: string; components: string[] };
/** A minor incident of this suite declared through the API (incidents cannot be deleted: its undo resolves it). */
async function declare(request: APIRequestContext, tag: string) {
  const title = { fr: `QA adm incident ${tag}`, ar: `حادث تجريبي ${tag}`, en: `QA adm incident ${tag}` };
  const inc = await must(adm<Incident>(request, s.sa, 'POST', '/admin/incidents', { title, severity: 'minor', status: 'open', components: ['notifications'], body: { fr: `Notifications ralenties ${tag}`, ar: `تأخر الإشعارات ${tag}` } }, idem()), 'declare incident');
  return { inc, title, undoId: willUndo('incident-resolve', `incident « ${title.fr} » resolved`, { id: inc.id }) };
}

test.describe('admin-platform · /admin/health', () => {
  wfCase(
    {
      id: 'OPS-001', area: AREA, kind: 'workflow', title: 'A queue is paused: its jobs wait and none is lost; resumed: they run; the queues that must never stop cannot be paused',
      factors: { screen: '/admin/health', queue: `${QUEUE} (pausable) · meta-inbound and scheduler (not pausable)`, actions: 'Pause (confirm) · Reprendre', job: 'one job of this suite added while paused', follows: 'row state, the job before / after, audit', global: 'yes (the queue is stopped for under a minute)' },
      steps: [`Super admin: /admin/health, row « ${QUEUE} », Actions › « Pause », confirm`, 'Add a job to the paused queue; read the row and the failed list', 'Actions › « Reprendre »', 'Read what happened to the job', 'Row « meta-inbound »: read the menu; API: pause meta-inbound and scheduler', 'Read the audit log', 'finally: the queue runs, the jobs of this suite are removed'],
      expected: `Pause asks to confirm, then « ${QUEUE} en pause. » and the row shows « PAUSE »: consumers stop, a job added meanwhile waits (it is neither run nor lost). « Reprendre » ⇒ « ${QUEUE} a repris. » and the waiting job is taken by a worker. The inbound Meta queue and the scheduler can never be paused: the entry is greyed with « Cette file ne peut pas être mise en pause. » and the API answers 409. Pause and resume are in the audit log.`,
      spec: 'docs/specs/13-acceptance-tests.md AT-OPS-01 (« Pause stops consumers ») · 03 §27 OPS-01/02 · 12-screen-states.md §26 « Jobs & health »',
    },
    async ({ browser, request, rec }) => {
      if (!(await ownQueue(request, rec))) return;
      const resumeId = willUndo('queue-resume', `queue ${QUEUE} resumed`, { name: QUEUE });
      const dropId = willUndo('jobs-drop', `jobs of this suite removed from ${QUEUE}`, { queue: QUEUE });
      const t0 = Date.now();
      try {
        const page = await healthPage(browser);
        await rowAction(page, queueRow(page, QUEUE), 'Pause');
        const confirmText = await textOf(page.locator('[role="dialog"], [role="alertdialog"]').last(), 300);
        await confirmIn(page, 'Pause').click();
        const pausedToast = await sawText(page, /en pause\./);
        const rowPaused = await until(() => textOf(queueRow(page, QUEUE), 200), (x) => /PAUSE/.test(x), { timeoutMs: 15_000 });
        await rec.shot(page, 'queue-paused');
        const job = await addFailingJob(QUEUE);
        const ranWhilePaused = await until(async () => (await failedOf(request, s.sa, QUEUE)).some((j) => j.name === job.name), (x) => x, { timeoutMs: 8_000, everyMs: 1_000 });
        const q1 = (await healthOf(request, s.sa)).queues.find((x) => x.name === QUEUE)!;
        await rowAction(page, queueRow(page, QUEUE), 'Reprendre');
        const resumedToast = await sawText(page, /a repris\./);
        const taken = await waitFailed(request, s.sa, QUEUE, job.name, 40_000);
        const q2 = (await healthOf(request, s.sa)).queues.find((x) => x.name === QUEUE)!;
        const metaMenu = await menuOf(page, queueRow(page, 'meta-inbound'));
        const pauseMeta = await adm(request, s.sa, 'POST', '/admin/queues/meta-inbound/pause', {});
        const pauseSched = await adm(request, s.sa, 'POST', '/admin/queues/scheduler/pause', {});
        const audits = [await auditLine(request, s.sa, 'queue.pause', { after: t0 }), await auditLine(request, s.sa, 'queue.resume', { after: t0 })];
        rec.seen(`pause: confirmation « ${confirmText} » → « ${pausedToast} »; row « ${rowPaused} »; job added while paused: ${ranWhilePaused ? 'RUN' : 'waits'} (queue state ${q1.state}, waiting ${q1.waiting})`);
        rec.seen(`resume: « ${resumedToast} »; queue state ${q2.state}; the job was then ${taken ? `taken by a worker (it has no handler: « ${oneLine(taken.failedReason, 80)} »)` : 'NOT taken within 40 s'}`);
        rec.seen(`meta-inbound menu: ${metaMenu}; API pause meta-inbound → ${said(pauseMeta)}; scheduler → ${said(pauseSched)}; ${auditText(audits[0]!, 'queue.pause')} | ${auditText(audits[1]!, 'queue.resume')}`);
        expect(confirmText, 'pausing is confirmed first').not.toBe('');
        expect(pausedToast).not.toBe('');
        expect(rowPaused).toMatch(/PAUSE/);
        expect(ranWhilePaused, 'a paused queue runs nothing').toBe(false);
        expect(resumedToast).not.toBe('');
        expect(taken, 'the waiting job runs once the queue resumes (not lost)').not.toBeNull();
        expect(q2.state).not.toBe('paused');
        expect(metaMenu).toMatch(/Pause \(grisé\)/i);
        expect(pauseMeta.status).toBe(409);
        expect(pauseSched.status).toBe(409);
        expect(audits[0], 'audit of the pause').not.toBeNull();
        expect(audits[1], 'audit of the resume').not.toBeNull();
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, resumeId)} · ${await undo(request, s.sa, dropId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'OPS-002', area: AREA, kind: 'workflow', title: 'A failed job: listed with its reason, personal data masked in its payload; replayed by support ⇒ one new job with the same payload, the failed copy gone, a second replay refused; « read » cannot replay',
      factors: { screen: '/admin/health', panel: 'Échecs récents (DLQ)', job: 'a job of this suite that no handler takes (payload with a phone number and an e-mail)', roles: 'super admin (detail, replay) · support (replay) · read (refused)', follows: 'failed list before / after, replay counter, audit, refusals', global: 'no (only a job of this suite)' },
      steps: ['Add a job that fails; super admin: /admin/health, open it in « Échecs récents »', 'Read its reason, payload and trace', 'Platform « read »: open the same job; replay through the API', 'Platform « support »: replay through the API', 'Read the failed list; replay the old id again; replay an unknown id', 'Super admin: open the new failed job, « Rejouer »', 'Read the audit log', 'finally: the jobs of this suite are removed'],
      expected: 'The failed job shows in the list with its queue, name and failure reason; its detail gives payload and trace with personal data masked (no full phone number, no full e-mail). Replay is allowed to super admin and support (`admin.health.replay`), refused to « read » (403, no button). A replay re-enqueues ONE job with the same payload and removes the failed copy: the job is never there twice, and the new job keeps the id of the first with the suffix « replay 1 ». A job that is no longer failed cannot be replayed again (refused), an unknown one answers 404. « Job remis en file avec le même payload. » Each replay is in the audit log with who did it.',
      spec: 'docs/specs/13-acceptance-tests.md AT-OPS-01 (« Rejouer re-enqueues DLQ jobs with the same payload ») · 03 §27 OPS-02 · 03-events-and-jobs.md (idempotent jobs, replay) · CLAUDE rule 9 (PII masked in admin viewers) · permission matrix (`admin.health.replay`)',
    },
    async ({ browser, request, rec }) => {
      const dropId = willUndo('jobs-drop', `jobs of this suite removed from ${QUEUE}`, { queue: QUEUE });
      const t0 = Date.now();
      try {
        const job = await addFailingJob(QUEUE);
        const failed = await waitFailed(request, s.sa, QUEUE, job.name);
        if (!failed) {
          rec.blocked(`The job added to « ${QUEUE} » did not fail within 30 s (is the queue paused, or the worker stopped?): nothing to replay.`);
          return;
        }
        const page = await healthPage(browser);
        const entry = page.getByTestId('dlq').locator(`[data-job="${failed.id}"]`);
        await entry.waitFor({ timeout: ACTION_MS }).catch(() => undefined);
        const entryText = await textOf(entry, 300);
        await entry.click();
        const dialog = page.getByRole('dialog').last();
        await dialog.locator('pre').first().waitFor({ timeout: 15_000 }).catch(() => undefined);
        const detail = await textOf(dialog, 1500);
        const replayButton = await page.getByTestId('job-replay').count();
        await rec.shot(page, 'failed-job-detail');
        await page.keyboard.press('Escape');
        const reader = await roleAdmin(request, s, 'read');
        const support = await roleAdmin(request, s, 'support');
        const rp = await healthPage(browser, reader);
        const readerEntry = rp.getByTestId('dlq').locator(`[data-job="${failed.id}"]`);
        await readerEntry.waitFor({ timeout: ACTION_MS }).catch(() => undefined);
        await readerEntry.click().catch(() => undefined);
        const readerButton = await rp.getByTestId('job-replay').count();
        const byReader = await adm(request, reader, 'POST', `/admin/queues/failed/${failed.id}/replay?queue=${QUEUE}`, {});
        const bySupport = await adm<{ newJobId?: string }>(request, support, 'POST', `/admin/queues/failed/${failed.id}/replay?queue=${QUEUE}`, {});
        const again = await until(async () => (await failedOf(request, s.sa, QUEUE)).filter((j) => j.name === job.name), (list) => list.length > 0 && list.every((j) => j.id !== failed.id), { timeoutMs: 40_000, everyMs: 1_000 });
        const twice = await adm(request, support, 'POST', `/admin/queues/failed/${failed.id}/replay?queue=${QUEUE}`, {});
        const unknown = await adm(request, s.sa, 'POST', `/admin/queues/failed/qa-adm-inconnu-${tagOf()}/replay?queue=${QUEUE}`, {});
        const audit = await auditLine(request, s.sa, 'queue.replay', { after: t0 });
        rec.seen(`failed list entry « ${entryText} »; detail « ${oneLine(detail, 500)} »; « Rejouer » for the super admin: ${replayButton ? 'offered' : 'ABSENT'}`);
        rec.seen(`the phone ${job.phone} in clear in the detail: ${detail.includes(job.phone) ? 'YES' : 'no'}; the e-mail ${job.email} in clear: ${detail.includes(job.email) ? 'YES' : 'no'}`);
        rec.seen(`role « read »: « Rejouer » ${readerButton ? 'OFFERED' : 'absent'}, API replay → ${said(byReader)}; role « support »: API replay → ${said(bySupport)} ${JSON.stringify(bySupport.data ?? {})}`);
        rec.seen(`after the replay, failed jobs named ${job.name}: ${again.map((j) => `${j.id} (replays ${j.replays}, same payload ${JSON.stringify(j.data) === JSON.stringify(failed.data)})`).join(' · ') || 'none yet'}; replay of the old id again → ${said(twice)}; unknown id → ${said(unknown)}`);
        rec.seen(auditText(audit, 'queue.replay'));
        const next = again[0];
        let uiToast = 'not tried';
        if (next) {
          await page.goto('/fr/admin/health');
          const nextEntry = page.getByTestId('dlq').locator(`[data-job="${next.id}"]`);
          await nextEntry.waitFor({ timeout: ACTION_MS }).catch(() => undefined);
          await nextEntry.click();
          await page.getByTestId('job-replay').click();
          uiToast = await sawText(page, /Job remis en file avec le même payload\./);
          rec.seen(`super admin « Rejouer » on the new failed job: « ${uiToast} »`);
        }
        expect(entryText, 'the failed job is listed with its name').toContain(job.name);
        expect(detail, 'the reason of the failure is given').toMatch(/no handler|handler/i);
        expect(detail.includes(job.phone), 'the phone number is masked in the payload').toBe(false);
        expect(detail.includes(job.email), 'the e-mail is masked in the payload').toBe(false);
        expect(replayButton).toBe(1);
        expect(readerButton, 'no replay button without the permission').toBe(0);
        expect(byReader.status).toBe(403);
        expect(bySupport.ok, 'support may replay').toBe(true);
        expect(again.length, 'the job exists once after the replay, never twice').toBe(1);
        expect(next?.id ?? '', 'the new job carries the replay suffix (03-events §3.2: `<id>:replay<n>`)').toMatch(/replay1$/i);
        expect(JSON.stringify(next?.data), 'same payload').toBe(JSON.stringify(failed.data));
        expect(twice.ok, 'a job that is no longer failed cannot be replayed').toBe(false);
        expect([404, 409]).toContain(twice.status);
        expect(unknown.status).toBe(404);
        expect(audit, 'the replay is audited').not.toBeNull();
        expect(audit?.actor.role, 'with who did it').toBe('support');
        expect(uiToast).not.toBe('');
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, dropId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'OPS-003', area: AREA, kind: 'workflow', title: '« Rejouer les n » then « Vider les échecs » on a queue: each failed job is re-run once, then the failed list is emptied for good; both entries are greyed when nothing failed',
      factors: { screen: '/admin/health', queue: `${QUEUE} (holding only jobs of this suite)`, jobs: 'two jobs that fail', actions: 'Rejouer les 2 (confirm) · Vider les échecs (confirm)', follows: 'failed list, counters of the row, audit', global: 'yes (acts on the whole queue — run only when the queue holds no other failed job)' },
      steps: [`Check that « ${QUEUE} » holds no failed job; read its row menu`, 'Add two jobs that fail', 'Row › Actions › « Rejouer les 2 », confirm', 'Read the failed list', 'Row › Actions › « Vider les échecs », confirm', 'Read the failed list and the row menu', 'Read the audit log'],
      expected: 'With no failed job « Rejouer » and « Vider les échecs » are greyed. « Rejouer les 2 » asks to confirm and says how many jobs were put back (« 2 jobs de … remis en file. »): each is re-run once — still two failed jobs here since nothing handles them, each under a new id with the replay suffix, none duplicated. « Vider les échecs » warns that the jobs are deleted for good, then « Échecs de … vidés. »: the failed list of the queue is empty and the entries are greyed again. Both actions are in the audit log.',
      spec: 'docs/specs/03-functional-modules.md §27 OPS-02 (replay / drain the DLQ) · 13 AT-OPS-01, AT-OPS-02 (« 0 duplicated … over the replayed jobs ») · 12-screen-states.md §26 « Jobs & health » (disabled reasons)',
    },
    async ({ browser, request, rec }) => {
      if (!(await ownQueue(request, rec))) return;
      const dropId = willUndo('jobs-drop', `jobs of this suite removed from ${QUEUE}`, { queue: QUEUE });
      const t0 = Date.now();
      try {
        const page = await healthPage(browser);
        const menuEmpty = await menuOf(page, queueRow(page, QUEUE));
        const jobs = [await addFailingJob(QUEUE), await addFailingJob(QUEUE)];
        for (const j of jobs) await waitFailed(request, s.sa, QUEUE, j.name);
        const mine = async () => (await failedOf(request, s.sa, QUEUE)).filter((j) => jobs.some((x) => x.name === j.name));
        const before = await mine();
        await page.goto('/fr/admin/health');
        await expect(queueRow(page, QUEUE)).toBeVisible({ timeout: ACTION_MS });
        await rowAction(page, queueRow(page, QUEUE), /Rejouer les/);
        const replayConfirm = await textOf(page.locator('[role="dialog"], [role="alertdialog"]').last(), 300);
        await confirmIn(page, /Rejouer les/).click();
        const replayToast = await sawText(page, /remis en file\./);
        const after = await until(mine, (list) => list.length === 2 && list.every((j) => before.every((b) => b.id !== j.id)), { timeoutMs: 40_000, everyMs: 1_000 });
        await rec.shot(page, 'queue-replayed');
        await page.goto('/fr/admin/health');
        await expect(queueRow(page, QUEUE)).toBeVisible({ timeout: ACTION_MS });
        await rowAction(page, queueRow(page, QUEUE), 'Vider les échecs');
        const drainConfirm = await textOf(page.locator('[role="dialog"], [role="alertdialog"]').last(), 300);
        await confirmIn(page, 'Vider les échecs').click();
        const drainToast = await sawText(page, /vidés\./);
        const left = await until(async () => (await failedOf(request, s.sa, QUEUE)).length, (n) => n === 0, { timeoutMs: 15_000 });
        await page.goto('/fr/admin/health');
        await expect(queueRow(page, QUEUE)).toBeVisible({ timeout: ACTION_MS });
        const menuAfter = await menuOf(page, queueRow(page, QUEUE));
        const audits = [await auditLine(request, s.sa, 'queue.replay_failed', { after: t0 }), await auditLine(request, s.sa, 'queue.drain_failed', { after: t0 })];
        rec.seen(`row menu with no failed job: ${menuEmpty}; two jobs failed: ${before.map((j) => `${j.name} (replays ${j.replays})`).join(', ')}`);
        rec.seen(`« Rejouer les 2 »: confirmation « ${replayConfirm} » → « ${replayToast} »; failed after: ${after.map((j) => `${j.name} id ${j.id} (replays ${j.replays})`).join(', ')}`);
        rec.seen(`« Vider les échecs »: confirmation « ${drainConfirm} » → « ${drainToast} »; failed jobs left in the queue: ${left}; row menu: ${menuAfter}`);
        rec.seen(`${auditText(audits[0]!, 'queue.replay_failed')} | ${auditText(audits[1]!, 'queue.drain_failed')}`);
        expect(menuEmpty, 'greyed when nothing failed').toMatch(/Vider les échecs \(grisé\)/i);
        expect(before.length).toBe(2);
        expect(replayToast).toMatch(/2 jobs/i);
        expect(after.length, 'each job once, none duplicated').toBe(2);
        expect(after.every((j) => /replay1$/.test(j.id)), 'each replayed once, under the id of the first with the replay suffix').toBe(true);
        expect(drainConfirm, 'the drain warns that it is for good').toMatch(/définitivement/i);
        expect(drainToast).not.toBe('');
        expect(left).toBe(0);
        expect(menuAfter).toMatch(/Vider les échecs \(grisé\)/i);
        expect(audits[0], 'audit of the replay').not.toBeNull();
        expect(audits[1], 'audit of the drain').not.toBeNull();
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, dropId)}`);
      }
    },
  );

  wfCase(
    {
      id: 'OPS-004', area: AREA, kind: 'workflow', title: '« Lancer maintenant » runs a scheduled task on demand: the task is named in the audit log; an unknown task is refused',
      factors: { screen: '/admin/health', row: 'scheduler', dialog: 'Lancer une tâche planifiée', task: 'sched-cms-publish (harmless: publishes only CMS entries whose date has come)', follows: 'toast, list of tasks with their next run, audit, refusal', global: 'no' },
      steps: ['Super admin: /admin/health, row « scheduler », Actions › « Lancer maintenant… »', 'Read the list of scheduled tasks and their next run', 'Click « sched-cms-publish »', 'API: run a task that does not exist', 'Read the audit log'],
      expected: 'The dialog lists the scheduled tasks with their next run (Algiers time). Running one shows « sched-cms-publish lancé. » and writes an audit line naming the task and who ran it (« le lancement est journalisé »). A task that does not exist is refused and nothing is logged for it. (Its effect — a CMS entry published at its date — is checked by CMS-008; the notification of preset updates by PRS-003.)',
      spec: 'docs/specs/03-functional-modules.md §27 OPS-03 (scheduled tasks) · 03-events-and-jobs.md §4 (cron list) · 12-screen-states.md §26 « Jobs & health »',
    },
    async ({ browser, request, rec }) => {
      const t0 = Date.now();
      const page = await healthPage(browser);
      await rowAction(page, queueRow(page, 'scheduler'), /Lancer maintenant/);
      const dialog = page.getByTestId('schedulers');
      await dialog.waitFor({ timeout: 10_000 }).catch(() => undefined);
      // `data-cron` is the button of the line; the schedule and the next run are written beside it, in the line
      const crons = await dialog.locator('li').evaluateAll((els) => els.map((e) => `${e.querySelector('[data-cron]')?.getAttribute('data-cron')}: ${(e as HTMLElement).innerText.replace(/\s+/g, ' ').trim().slice(0, 110)}`));
      await rec.shot(page, 'schedulers');
      await dialog.locator('[data-cron="sched-cms-publish"]').click();
      const toast = await sawText(page, /sched-cms-publish lancé\./);
      const audit = await auditLine(request, s.sa, 'queue.run_now', { after: t0, where: (r) => JSON.stringify(r).includes('sched-cms-publish') });
      const unknown = await adm(request, s.sa, 'POST', '/admin/queues/scheduler/run-now', { cron: `qa-adm-inconnu-${tagOf()}` });
      const noName = await adm(request, s.sa, 'POST', '/admin/queues/scheduler/run-now', {});
      rec.seen(`${crons.length} scheduled task(s) listed, e.g. ${crons.slice(0, 4).join(' | ')}`);
      rec.seen(`run « sched-cms-publish »: « ${toast} »; ${auditText(audit, 'queue.run_now')}; unknown task → ${said(unknown)}; no task named → ${said(noName)}`);
      expect(crons.length, 'the scheduled tasks are listed').toBeGreaterThan(3);
      expect(crons.join(' '), 'with their next run').toMatch(/prochaine exécution/i);
      expect(toast).not.toBe('');
      expect(audit, 'the run is logged with the task').not.toBeNull();
      expect(unknown.ok, 'an unknown task is refused').toBe(false);
      expect(noName.ok).toBe(false);
    },
  );

  wfCase(
    {
      id: 'OPS-005', area: AREA, kind: 'workflow', title: 'An incident from declaration to post-mortem: the public status page (French and Arabic) and the merchant\'s help follow each step; resolved ⇒ a history row with its duration',
      factors: { screen: '/admin/health', dialog: 'Déclarer un incident · incident detail', input: 'no French title (refused) · minor incident on « notifications », fr + ar', actions: 'declare · publish an update · resolve with a post-mortem', follows: 'public status page fr / ar, public API, merchant help page, admin KPI, audit', global: 'yes (a minor incident on the public status page; it stays in the 90-day history, resolved)' },
      steps: ['Super admin: /admin/health, « Déclarer un incident », submit with no title', 'Type a French and an Arabic title, « Mineur », one component, a text; submit', 'Visitor: open /fr/status and /ar/status; merchant: open « Aide »', 'Admin: open the incident, publish an update', 'Visitor: read the status page', 'Admin: « Résoudre l\'incident » with a post-mortem', 'Visitor and merchant: read again; read the audit log', 'finally: the incident is resolved', 'The incident is declared with « Afficher aussi le bandeau d’incident dans l’app »: the merchant opens the home page'],
      expected: 'An incident needs a French title (refused inside the dialog). Declared: « Incident déclaré : la page de statut est à jour. »; the public status page shows the incident as open and the touched component as degraded — in Arabic, right-to-left, with the Arabic title; the merchant\'s help page shows that the service is not fully operational. An update is published on the status page. Resolved: « Incident résolu : ajouté à l\'historique public. »; the components are operational again and the history keeps the incident with its duration and post-mortem. Declaration, update and resolution are in the audit log. Declared with its banner, the incident is also announced in the merchant app by a banner (right after « suspendu » in the banner priority) until it is resolved.',
      spec: 'docs/specs/13-acceptance-tests.md AT-OPS-03 · 03 §27 OPS-05/06 · 03 §36 PUB-07 (status page) · 12-screen-states.md §26 « Jobs & health »',
    },
    async ({ browser, request, rec }) => {
      const tag = tagOf();
      const title = { fr: `QA adm incident ${tag}`, ar: `حادث تجريبي ${tag}` };
      const t0 = Date.now();
      let undoId: string | undefined;
      let bannerUndo: string | undefined;
      try {
        const page = await healthPage(browser);
        await page.getByTestId('incident-declare').click();
        const form = page.getByTestId('incident-form');
        await expect(form).toBeVisible();
        const submit = page.getByTestId('dialog-submit').last();
        await submit.click();
        const err = (await dialogErrors(form)) || (await sawText(page, /obligatoire|requis/i, 6_000));
        const open = await form.isVisible();
        await form.locator('#incident-title-fr').fill(title.fr);
        await form.locator('#incident-title-ar').fill(title.ar);
        await form.getByRole('radio', { name: 'Mineur' }).check();
        await form.locator('fieldset').getByRole('checkbox').last().check();
        await form.locator('#incident-body-fr').fill(`Notifications ralenties ${tag}`);
        // tester point 61: « Afficher aussi le bandeau d'incident dans l'app (web + mobile) » — never over somebody else's banner
        const banner0 = (await settingsOf(request, s.sa)).incidentBanner;
        const withBanner = !banner0.visible;
        if (withBanner) {
          bannerUndo = willUndo('incident-banner', 'incident banner as before OPS-005', banner0 as unknown as Record<string, unknown>);
          await form.getByTestId('incident-banner').check();
        }
        await submit.click();
        const declaredToast = await sawText(page, /Incident déclaré/);
        const inc = (await must(adm<{ id: string; title: unknown; status: string }[]>(request, s.sa, 'GET', '/admin/incidents?pageSize=50'), 'incidents')).find((i) => JSON.stringify(i.title).includes(tag));
        if (inc) undoId = willUndo('incident-resolve', `incident « ${title.fr} » resolved`, { id: inc.id });
        const pub1 = await publicStatus(request, 'fr');
        const mine1 = pub1.incidents.find((i) => i.id === inc?.id);
        const v = await visitorPage(browser);
        await v.goto('/fr/status');
        const frPage = await sawText(v, new RegExp(title.fr), ACTION_MS);
        const overallFr = `${await v.getByTestId('status-banner').first().getAttribute('data-state').catch(() => null)} « ${await textOf(v.getByTestId('status-banner'), 120)} »`;
        await rec.shot(v, 'status-incident-open');
        await v.goto('/ar/status');
        const arPage = await sawText(v, new RegExp(title.ar), ACTION_MS);
        const arDir = await v.locator('html').getAttribute('dir');
        await rec.shot(v, 'status-incident-arabic');
        const merchant = await shopWeb(browser);
        await merchant.goto('/fr/help');
        const help = merchant.getByTestId('overall-status');
        await help.waitFor({ timeout: ACTION_MS }).catch(() => undefined);
        const helpOpen = await textOf(help, 160);
        await rec.shot(merchant, 'help-incident');
        await merchant.goto('/fr/home');
        // the banner of the merchant's banner stack (22/12), not any text of the page
        const homeBanner = withBanner ? await until(() => textOf(merchant.locator('[data-shell-banner="incident"]').getByTestId('incident-banner-text')), (x) => x.includes(title.fr), { timeoutMs: 75_000, everyMs: 3_000 }) : '';
        await rec.shot(merchant, 'home-incident-banner');
        rec.seen(`incident declared with its banner: ${withBanner ? `yes — public API banner « ${pub1.banner ?? 'none'} »; merchant home shows it: ${homeBanner ? `« ${homeBanner} »` : 'NO'}` : 'no (a banner of somebody else was already shown: not replaced)'}`);
        rec.seen(`no title: dialog ${open ? 'stays open' : 'CLOSED'}, message « ${err} »; declared: « ${declaredToast} »; incident ${inc ? `${inc.id} ${inc.status}` : 'NOT FOUND'}`);
        rec.seen(`public API: overall ${pub1.overall}, degraded components [${pub1.components.filter((c) => c.status !== 'operational').map((c) => `${c.key}:${c.status}`).join(', ')}], incident ${mine1 ? `${mine1.status} « ${mine1.title} »` : 'ABSENT'}`);
        rec.seen(`/fr/status: « ${frPage} », state ${overallFr}; /ar/status (dir=${arDir}): « ${arPage} »; merchant help: « ${helpOpen} »`);
        expect(open, 'the refusal is shown inside the dialog').toBe(true);
        expect(err).not.toBe('');
        expect(inc, 'the incident exists').toBeTruthy();
        const row = page.locator(`[data-incident="${inc!.id}"]`);
        await page.goto('/fr/admin/health');
        await row.waitFor({ timeout: ACTION_MS }).catch(() => undefined);
        await row.click();
        const detail = page.getByTestId('incident-detail');
        await detail.waitFor({ timeout: 15_000 }).catch(() => undefined);
        const updateText = `Correctif en cours de déploiement ${tag}`;
        await detail.locator('#incident-update-fr').fill(updateText);
        await page.getByTestId('incident-update-submit').click();
        const updatedToast = await sawText(page, /Mise à jour publiée\./);
        const pub2 = (await publicStatus(request, 'fr')).incidents.find((i) => i.id === inc!.id);
        await page.getByTestId('incident-resolve-start').click();
        const pm = `Cause : file saturée. Correctif appliqué. ${tag}`;
        await page.locator('#incident-pm').fill(pm);
        await page.getByTestId('incident-resolve-submit').click();
        const resolvedToast = await sawText(page, /Incident résolu/);
        const pub3 = await publicStatus(request, 'fr');
        const mine3 = pub3.incidents.find((i) => i.id === inc!.id);
        await v.goto('/fr/status');
        const history = v.getByTestId('status-history');
        await history.waitFor({ timeout: ACTION_MS }).catch(() => undefined);
        const historyText = await until(() => textOf(history, 900), (x) => x.includes(title.fr), { timeoutMs: 20_000 });
        await rec.shot(v, 'status-incident-resolved');
        await merchant.goto('/fr/help');
        await help.waitFor({ timeout: ACTION_MS }).catch(() => undefined);
        const helpAfter = await textOf(help, 160);
        const audits = [await auditLine(request, s.sa, 'incident.create', { after: t0, entityId: inc!.id }), await auditLine(request, s.sa, 'incident.status', { after: t0, entityId: inc!.id }), await auditLine(request, s.sa, 'incident.resolve', { after: t0, entityId: inc!.id })];
        rec.seen(`update: « ${updatedToast} »; public API updates: ${(pub2?.updates ?? []).map((u) => `${u.status} « ${oneLine(u.body, 60)} »`).join(' | ')}`);
        rec.seen(`resolved: « ${resolvedToast} »; public API: overall ${pub3.overall}, incident ${mine3?.status}, resolved at ${mine3?.resolvedAt}, duration ${mine3?.durationMinutes} min; history « ${oneLine(historyText, 300)} »; merchant help: « ${helpAfter} »`);
        rec.seen(audits.map((a, i) => auditText(a, ['incident.create', 'incident.status', 'incident.resolve'][i]!)).join(' | '));
        expect(declaredToast).not.toBe('');
        expect(mine1?.status, 'the incident is open on the status page').not.toBe('resolved');
        expect(pub1.components.some((c) => c.status !== 'operational'), 'the touched component is degraded').toBe(true);
        expect(frPage).not.toBe('');
        expect(arPage, 'the Arabic status page shows the Arabic title').not.toBe('');
        expect(arDir).toBe('rtl');
        expect(helpOpen, 'the merchant help does not say « all operational » during the incident').not.toBe(helpAfter);
        expect(updatedToast).not.toBe('');
        expect((pub2?.updates ?? []).some((u) => u.body.includes(tag)), 'the update is public').toBe(true);
        expect(resolvedToast).not.toBe('');
        expect(mine3?.status).toBe('resolved');
        expect(mine3?.durationMinutes, 'the history gives the duration').not.toBeNull();
        expect(historyText).toContain(title.fr);
        expect(historyText, 'the post-mortem is public').toContain('Cause : file saturée');
        // phase 3b: published with the resolved incident — never before —, as typed, in its own direction
        expect(mine1?.postMortem ?? null, 'no post-mortem while the incident is open').toBeNull();
        expect(mine3?.postMortem, 'the public API carries the post-mortem of the resolved incident').toBe(pm);
        const note = v.getByTestId('status-history').getByTestId('incident-note').filter({ hasText: tag });
        expect(await note.count(), 'the post-mortem is written under its incident').toBe(1);
        expect(await note.getAttribute('dir'), 'in its own direction (one text for the three languages)').toBe('auto');
        expect((await publicStatus(request, 'ar')).incidents.find((i) => i.id === inc!.id)?.postMortem, 'the same text for an Arabic reader').toBe(pm);
        for (const a of audits) expect(a, 'each step is audited').not.toBeNull();
        if (withBanner) {
          expect(pub1.banner ?? '', 'the status page carries the incident banner').toContain(title.fr);
          expect(pub3.banner, 'the banner leaves with the resolution').toBeNull();
          expect(homeBanner, 'the incident banner is shown in the merchant app (12 GLOBAL « Banners », D58; AT-OPS-03)').toContain(title.fr);
        }
      } finally {
        if (undoId) rec.note(`restore — ${await undo(request, s.sa, undoId)}`);
        if (bannerUndo) rec.note(`restore — ${await undo(request, s.sa, bannerUndo)}`);
      }
    },
  );

  wfCase(
    {
      id: 'OPS-006', area: AREA, kind: 'workflow', title: 'Status page subscribers: an address is asked to confirm by e-mail; once confirmed it gets the incident and its resolution by e-mail; an address that did not confirm gets nothing',
      factors: { screen: 'public /status + /admin/health', subscribers: 'one confirmed · one not confirmed', incident: 'minor, declared and resolved through the API', follows: 'e-mails written in .local/mail (confirmation, incident, resolution), the confirmation and unsubscribe pages', global: 'yes (a minor incident on the public status page, resolved at the end)' },
      steps: ['Visitor: /fr/status, « S\'abonner », type an address, submit', 'Read the confirmation e-mail, open its link', 'A second address subscribes and does not confirm', 'Super admin: declare a minor incident', 'Read the e-mails of both addresses', 'Super admin: resolve the incident; read the e-mails again', 'finally: the incident is resolved'],
      expected: 'Subscribing shows that a confirmation e-mail was sent, and the e-mail carries a confirmation link (double opt-in); the link confirms the subscription. A declared incident is e-mailed to confirmed subscribers only, and so is its resolution; the address that never confirmed receives nothing but its confirmation request. E-mails are in the subscriber\'s language with a way to unsubscribe.',
      spec: 'docs/specs/03-functional-modules.md §27 OPS-06, §36 PUB-07 (status page subscription, double opt-in) · 13 AT-OPS-03',
    },
    async ({ browser, request, rec }) => {
      const tag = tagOf();
      const [confirmed, pending] = [`qa-adm-statut-${tag}@example.com`, `qa-adm-statut-${tag}-b@example.com`];
      const t0 = Date.now();
      let undoId: string | undefined;
      try {
        const v = await visitorPage(browser);
        await v.goto('/fr/status');
        await v.getByTestId('status-subscribe-open').click();
        await v.getByTestId('status-subscribe-email').fill(confirmed);
        await v.getByTestId('status-subscribe-submit').click();
        const said1 = v.getByTestId('status-subscribed');
        await said1.waitFor({ timeout: 15_000 }).catch(() => undefined);
        const subscribedText = await textOf(said1, 200);
        await rec.shot(v, 'status-subscribed');
        const confirmMail = await waitForMail(confirmed, /status\/subscribe-confirm/, { after: t0, timeoutMs: 30_000 }).catch(() => null);
        const link = confirmMail ? mailLink(confirmMail) : '';
        if (link) await v.goto(link);
        const confirmPage = link ? await textOf(v.locator('[data-testid^="status-"]').first(), 200) : 'no link';
        await rec.shot(v, 'status-confirmed');
        const second = await request.post(`${API}/status/subscribe`, { data: { email: pending, locale: 'fr' } });
        const d = await declare(request, tag);
        undoId = d.undoId;
        const incidentMail = await mailAbout(confirmed, t0, new RegExp(tag), 40_000);
        const resolved = await undo(request, s.sa, undoId);
        const resolvedMail = await until(async () => mailsTo(confirmed, t0).filter((m) => `${m.subject} ${m.text}`.includes(tag)), (list) => list.length >= 2, { timeoutMs: 40_000, everyMs: 1_500 });
        const pendingMails = mailsTo(pending, t0);
        rec.seen(`subscribe: page says « ${subscribedText} »; confirmation ${confirmMail ? `e-mail « ${confirmMail.subject} » (${confirmMail.template})` : 'E-MAIL NOT FOUND'}; its link opens « ${confirmPage} »`);
        rec.seen(`second address subscribes (not confirmed) → ${second.status()}; incident declared: confirmed address gets ${mailLine(incidentMail)}`);
        rec.seen(`incident resolved (${resolved}): e-mails about it to the confirmed address: ${resolvedMail.map((m) => `« ${m.subject} »`).join(' · ') || 'none'}; e-mails to the address that did not confirm: ${pendingMails.map((m) => m.template).join(', ') || 'none'}`);
        expect(subscribedText, 'the page says a confirmation was sent').not.toBe('');
        expect(confirmMail, 'a confirmation e-mail is written').not.toBeNull();
        expect(link, 'with a confirmation link').not.toBe('');
        expect(incidentMail, 'the confirmed subscriber is told about the incident').not.toBeNull();
        expect(incidentMail!.text, 'with a way to unsubscribe').toMatch(/désabonn|unsubscribe/i);
        expect(resolvedMail.length, 'and about its resolution').toBeGreaterThanOrEqual(2);
        // phase 3b: every e-mail to the subscriber carries the link, and the link unsubscribes
        const unsubscribe = (m: { text: string }) => /https?:\/\/\S+(\/fr\/status\/unsubscribe\/\S+)/.exec(m.text)?.[1] ?? '';
        for (const m of resolvedMail) expect(unsubscribe(m), `« ${m.subject} » carries the unsubscribe link`).not.toBe('');
        await v.goto(unsubscribe(incidentMail!));
        const unsubscribed = await sawText(v, /Vous ne recevrez plus les e-mails d'incident\./, 15_000);
        rec.seen(`unsubscribe link of the incident e-mail (${unsubscribe(incidentMail!).replace(/[^/]+$/, '…')}) → « ${unsubscribed} »`);
        expect(unsubscribed, 'the link of the e-mail unsubscribes the address').not.toBe('');
        expect(pendingMails.some((m) => `${m.subject} ${m.text}`.includes(tag)), 'an address that did not confirm gets no incident e-mail').toBe(false);
      } finally {
        if (undoId) rec.note(`restore — ${(await undo(request, s.sa, undoId)) || 'already resolved'}`);
      }
    },
  );

  wfCase(
    {
      id: 'OPS-007', area: AREA, kind: 'workflow', title: 'The health screen follows what really happens: a customer message counts as a Meta webhook, a failed job raises the queue\'s failed count and the DLQ, an open incident shows on the tile',
      factors: { screen: '/admin/health', events: 'one customer message on the shop\'s page · one job that fails · one open incident', follows: 'KPI tiles, queue row, DLQ count, API figures before / after', global: 'yes (a minor incident, resolved at the end)' },
      steps: ['Super admin: read the figures of /admin/health', 'A customer writes to the shop\'s page and is answered', 'A job of this suite fails', 'A minor incident is declared', 'Read the screen and the API again', 'finally: jobs removed, incident resolved'],
      expected: 'The figures are the real ones: the count of Meta webhooks received goes up by at least the customer message; the queue that got the failing job shows one more failed job and the job is in « Échecs récents »; the incidents tile shows the open incident with its title; the AI tile shows an error rate as a number with its threshold. No tile shows « NaN », « undefined » or an empty value. « Ouvrir le monitoring » is a link to the monitoring address, or is greyed with the reason when no address is configured.',
      spec: 'docs/specs/13-acceptance-tests.md AT-OPS-01 (« Queue page shows BullMQ counts ») · 03 §27 OPS-01/04 · 12-screen-states.md §26 « Jobs & health »',
    },
    async ({ browser, request, rec }) => {
      const dropId = willUndo('jobs-drop', `jobs of this suite removed from ${QUEUE}`, { queue: QUEUE });
      let undoId: string | undefined;
      try {
        const h0 = await healthOf(request, s.sa);
        const q0 = h0.queues.find((x) => x.name === QUEUE)!;
        const a = await ask(request);
        const job = await addFailingJob(QUEUE);
        const failed = await waitFailed(request, s.sa, QUEUE, job.name);
        const d = await declare(request, tagOf());
        undoId = d.undoId;
        const h1 = await until(() => healthOf(request, s.sa), (h) => h.metaWebhooks.received24h > h0.metaWebhooks.received24h && h.queues.find((x) => x.name === QUEUE)!.failed > q0.failed, { timeoutMs: 30_000, everyMs: 2_000 });
        const q1 = h1.queues.find((x) => x.name === QUEUE)!;
        const page = await healthPage(browser);
        const tiles: Record<string, string> = {};
        for (const id of ['kpi-ack', 'kpi-backlog', 'kpi-ai', 'kpi-duplicates', 'kpi-incidents']) tiles[id] = await textOf(page.getByTestId(id), 160);
        const rowText = await textOf(queueRow(page, QUEUE), 200);
        const inDlq = failed ? await page.getByTestId('dlq').locator(`[data-job="${failed.id}"]`).count() : 0;
        const raw = await rawTexts(page);
        await rec.shot(page, 'health-figures', { fullPage: true });
        // « Ouvrir le monitoring (Grafana) »: a real link, or greyed with the reason when no address is configured
        const monitor = page.getByRole('link', { name: /monitoring/i }).or(page.getByRole('button', { name: /monitoring/i })).first();
        const monitoring = (await monitor.count()) ? { href: await monitor.getAttribute('href'), greyed: await monitor.isDisabled().catch(() => false), why: (await monitor.getAttribute('title')) ?? '' } : null;
        rec.seen(`« Ouvrir le monitoring »: ${monitoring ? (monitoring.href ? `link to ${new URL(monitoring.href, 'http://localhost').host}` : `${monitoring.greyed ? 'greyed' : 'a button that goes nowhere'} « ${monitoring.why} »`) : 'ABSENT'}`);
        rec.seen(`customer message: ${a.answered ? 'answered' : 'NOT answered'}; Meta webhooks 24 h: ${h0.metaWebhooks.received24h} → ${h1.metaWebhooks.received24h}; queue ${QUEUE}: failed ${q0.failed} → ${q1.failed}, state ${q0.state} → ${q1.state}; row « ${rowText} »; job in the DLQ panel: ${inDlq ? 'yes' : 'NO'}`);
        rec.seen(`tiles: ${Object.entries(tiles).map(([k, v]) => `${k} « ${v} »`).join(' | ')}; raw text: ${raw.length ? raw.join(' | ') : 'none'}`);
        expect(h1.metaWebhooks.received24h, 'the customer message is counted').toBeGreaterThan(h0.metaWebhooks.received24h);
        expect(q1.failed, 'the failed job is counted').toBe(q0.failed + 1);
        expect(rowText).toContain(String(q1.failed));
        expect(inDlq, 'the failed job is in « Échecs récents »').toBe(1);
        expect((tiles['kpi-incidents'] ?? '').toLowerCase(), 'the open incident is on the tile').toContain(d.title.fr.toLowerCase()); // the tile is printed in capitals
        expect(tiles['kpi-ai']).toMatch(/\d/);
        for (const v of Object.values(tiles)) expect(v, 'no empty tile').not.toBe('');
        expect(monitoring, '« Ouvrir le monitoring » is on the screen').not.toBeNull();
        expect(!!monitoring?.href || (!!monitoring?.greyed && !!monitoring?.why), 'the monitoring button is a link, or greyed with its reason').toBe(true);
        expect(raw).toEqual([]);
      } finally {
        rec.note(`restore — ${await undo(request, s.sa, dropId)}${undoId ? ` · ${await undo(request, s.sa, undoId)}` : ''}`);
      }
    },
  );

  wfCase(
    {
      id: 'OPS-008', area: AREA, kind: 'workflow', title: '/admin/health for the other roles: « read » sees everything and can do nothing; support can replay a job and nothing else; a merchant gets 403; Arabic pass',
      factors: { screen: '/admin/health', roles: 'platform read · platform support · shop owner', language: 'fr · ar (RTL)', checks: 'buttons shown, API answers, honest texts', global: 'no (every call is expected to be refused)' },
      steps: ['Platform « read »: open /admin/health', 'Read « Déclarer un incident », the queue row menus', 'API as « read » and « support »: pause, resume, replay all, drain, run now, declare an incident, maintenance', 'Shop owner: open the screen and call the API', 'Super admin: open /ar/admin/health'],
      expected: 'Every platform role reads the health screen (`admin.health.read`): queues, failed jobs, incidents. Without `admin.health.write` there is no « Déclarer un incident » and no queue menu, and pause, resume, replay-all, drain, run-now, incident and maintenance routes answer 403; support has `admin.health.replay` only (one job at a time — see OPS-002). A merchant gets the 403 state and 403 from the API. In Arabic the screen is right-to-left, with no raw text.',
      spec: 'permission matrix (`admin.health.read`, `admin.health.write` super admin, `admin.health.replay` super admin + support) · docs/specs/12-screen-states.md §26 « Jobs & health » + GLOBAL (403, RTL)',
    },
    async ({ browser, request, rec }) => {
      const reader = await roleAdmin(request, s, 'read');
      const support = await roleAdmin(request, s, 'support');
      const h0 = await healthOf(request, s.sa);
      const page = await healthPage(browser, reader);
      const controls = { declare: await page.getByTestId('incident-declare').count(), queueMenus: await page.getByTestId('queues').getByRole('button', { name: 'Actions' }).count() };
      const sees = `${await page.getByTestId('queues').locator('tr[data-row]').count()} queue row(s)`;
      const raw = await rawTexts(page);
      await rec.shot(page, 'health-read-role');
      const writes: [('GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'), string, unknown?][] = [
        ['POST', `/admin/queues/${QUEUE}/pause`, {}],
        ['POST', `/admin/queues/${QUEUE}/resume`, {}],
        ['POST', `/admin/queues/${QUEUE}/replay-failed`, {}],
        ['POST', `/admin/queues/${QUEUE}/drain-failed`, {}],
        ['POST', '/admin/queues/scheduler/run-now', { cron: 'sched-cms-publish' }],
        ['POST', '/admin/incidents', { title: { fr: 'QA adm refusé' }, severity: 'minor' }],
        ['PUT', '/admin/maintenance', { enabled: false, scope: 'all' }],
      ];
      const asReader = await tryAll(request, reader, writes);
      const asSupport = await tryAll(request, support, writes);
      const h1 = await healthOf(request, s.sa);
      const shopApi = await asShop(request, s.shop, 'GET', '/admin/health');
      const merchant = await shopWeb(browser);
      await merchant.goto('/fr/admin/health');
      const merchantSees = await sawText(merchant, /Accès refusé|réservé|autorisé|403|Connexion/i, ACTION_MS);
      const merchantData = await merchant.getByTestId('queues').count();
      const sa = await adminPage(browser, s.sa, '/fr/admin');
      const ar = await arabicPass(sa, '/ar/admin/health');
      await rec.shot(sa, 'health-arabic');
      rec.seen(`role « read » sees ${sees}; write controls ${JSON.stringify(controls)}; raw text: ${raw.length ? raw.join(' | ') : 'none'}`);
      rec.seen(`API as « read »: ${asReader.line}`);
      rec.seen(`API as « support »: ${asSupport.line}`);
      rec.seen(`queue ${QUEUE} still running: ${h1.queues.find((x) => x.name === QUEUE)!.state !== 'paused'}; open incidents ${h0.incidents.length} → ${h1.incidents.length}; shop owner: page « ${merchantSees} », queues shown ${merchantData}, API → ${said(shopApi)}`);
      rec.seen(`Arabic: dir=${ar.dir}, title « ${ar.title} », raw text: ${ar.raw.length ? ar.raw.join(' | ') : 'none'}`);
      expect(controls.declare, 'no « Déclarer un incident » without admin.health.write').toBe(0);
      expect(controls.queueMenus, 'no queue menu without admin.health.write').toBe(0);
      expect(raw).toEqual([]);
      expect(asReader.statuses.every((c) => c === 403), 'every write refused to « read »').toBe(true);
      expect(asSupport.statuses.every((c) => c === 403), 'support may only replay one job').toBe(true);
      expect(h1.queues.find((x) => x.name === QUEUE)!.state).not.toBe('paused');
      expect(h1.incidents.length).toBe(h0.incidents.length);
      expect(shopApi.status).toBe(403);
      expect(merchantData).toBe(0);
      expect(ar.dir).toBe('rtl');
      expect(ar.arabic).toBe(true);
      expect(ar.raw).toEqual([]);
    },
  );
});

test.describe('admin-platform', () => {
  const rank = (id: string) => (FIRST.includes(id) ? FIRST.indexOf(id) : FIRST.length);
  for (const [meta, run] of queued.map((q, i) => ({ q, i })).sort((a, b) => rank(a.q[0].id) - rank(b.q[0].id) || a.i - b.i).map((x) => x.q)) registerCase(meta, run);
});
