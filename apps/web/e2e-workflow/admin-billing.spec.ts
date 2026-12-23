// Workflow test — area « admin-billing » (super admin campaign, 22/12/2026): the billing desk of the platform admin —
// /admin/plans (PLN-…), /admin/subscriptions (SUB-…), /admin/credits (PCK-…) — and what every action changes for the shop
// owner (Plan & facturation, limits, credits and their ledger, invoices, e-mails, notifications) and in the audit log.
// The merchant-driven billing flows (trial, checkout, renewal, dunning, pack purchase, plan limits of the seed plans) are
// in billing.spec.ts (BIL-001…039) and are not repeated here.
//
// Data: every shop is created by this file (« QA adm … », `support/admin-billing.ts`), so are the platform admins (one
// per role). The catalogue is the file's own: plans `qa-adm-…` (private unless the case says otherwise), packs
// `qa-adm-pack-…`, codes `QAADM…` — a seed plan, a seed pack or a platform setting is never edited. A case whose plan or
// pack is ON SALE to every shop while it runs, or that moves the « Populaire » flag, carries `factors.global: 'yes'` and
// takes it back in its `finally`. The payment gateway is the fake one (`/dev-payments/:id`), time moves with
// `/dev/billing/*`, e-mails are read in `.local/mail`.
// Expected results: docs/specs 03 §19 (ADM-03/04) · §28 (PCK, PRM) · §29 (PRL-01), 04 §14, 06 §2 (Platform admin) + §9 + §10, 10 FL-19 / FL-20,
// 11 (error catalogue), 12 §26, 13 (AT-BIL-08/09/10, AT-PRM-01/03, AT-DLG-68/69/71), implementation/api-contract §1.7.
import { randomUUID } from 'node:crypto';
import { test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { API } from '../e2e/support/m1';
import { devPack, devSubscription } from '../e2e/support/m9';
import { sql } from '../e2e/support/m10-help';
import { expect, mainText, until, userPage, wfCase } from './support/kit';
import { allBanners, amountRe, credText, creditsOf, day, daysBetween, decide, hit, invoicePdf, invoicesOf, invText, ledgerOf, ledText, mailsOf, mailText, notifText, openBilling, openCredits, openScreen, plusMonths, said, sameDay, subOf, subText, textOf, type Answer, type Sub } from './support/billing';
import { mailAbout, mailLine, oneLine } from './support/moderation';
import {
  adm,
  admin,
  adminPage,
  admInvoices,
  admInvText,
  admLedger,
  admLedText,
  admOk,
  admPayments,
  admPayText,
  admSub,
  admSubs,
  admSubText,
  auditLine,
  auditOf,
  auditSince,
  auditText,
  cancelDialog,
  closeMenu,
  dayPlus,
  dialogAlerts,
  dialogText,
  esc,
  hasMenu,
  keep,
  layoutOf,
  layoutText,
  lostAccents,
  menuText,
  mkPack,
  mkPlan,
  mkPromo,
  noticeLine,
  noticeSaying,
  noticesSince,
  openDesk,
  openMenu,
  openPlans,
  openSubs,
  packAdm,
  packsAdm,
  packText,
  pick,
  planAdm,
  planBySlugAdm,
  planCard,
  plansAdm,
  planText,
  promoAdm,
  promoText,
  publicPacks,
  publicPlans,
  putOnPlan,
  rawBits,
  retirePack,
  retirePlan,
  retirePromo,
  shopIn,
  subRowOf,
  sweepCatalogue,
  tag,
  toasts,
  toFree,
  told,
  why,
  type Adm,
  type AdmSub,
  type Shop,
} from './support/admin-billing';

test.describe.configure({ timeout: 180_000 }); // hard limit of a case: 3 minutes (step B)

const AREA = 'admin-billing';
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/* ---------- small readers shared by the cases ---------- */
/** « 12 500 DA »: the amount with its thousands space (any space character) and its unit. */
const daRe = (n: number) => new RegExp(`${amountRe(n).source}\\s?DA`);
/** A day as these screens may print it, in Africa/Algiers: 22/01/2027 · 22 janvier 2027 · 22 janv. 2027. */
const dayForms = (iso: string) => {
  const d = new Date(iso);
  const tz = { timeZone: 'Africa/Algiers' } as const;
  const long = d.toLocaleDateString('fr-FR', { ...tz, day: 'numeric', month: 'long', year: 'numeric' });
  return [d.toLocaleDateString('fr-FR', tz), long, long.replace(/^1 /, '1er '), d.toLocaleDateString('fr-FR', { ...tz, day: 'numeric', month: 'short', year: 'numeric' }), d.toLocaleDateString('fr-FR', { ...tz, day: '2-digit', month: 'short', year: 'numeric' }), d.toLocaleDateString('fr-FR', { ...tz, day: '2-digit', month: 'long', year: 'numeric' })];
};
const saysDay = (text: string, iso: string) => dayForms(iso).some((d) => text.replace(/\s+/g, ' ').toLowerCase().includes(d.toLowerCase()));
/** The rows of an admin list (`subs-list`, `invoices-list`, `packs-list`), one line each. */
const rowsOf = async (page: Page, testId: string) => (await page.getByTestId(testId).locator('tbody tr').allInnerTexts()).map((r) => r.replace(/\s+/g, ' ').trim()).filter(Boolean);
/** A day as the admin lists print it: « 02 déc. » this year, « 22 janv. 2027 » another year — the day and its month are read. */
const saysListDay = (text: string, iso: string) => text.replace(/\s+/g, ' ').toLowerCase().includes(new Date(iso).toLocaleDateString('fr-FR', { timeZone: 'Africa/Algiers', day: '2-digit', month: 'short' }));
/** Waits for an element; `false` when it never showed (the case records it and checks afterwards). */
const shown = (l: Locator, timeout = 25_000) => l.first().waitFor({ state: 'visible', timeout }).then(() => true, () => false);
const gone = (l: Locator, timeout = 25_000) => l.first().waitFor({ state: 'hidden', timeout }).then(() => true, () => false);
const text = async (l: Locator, max = 700) => oneLine(await l.first().innerText({ timeout: 8_000 }).catch(() => ''), max);
const value = (l: Locator) => l.first().inputValue({ timeout: 5_000 }).catch(() => '(no field)');
/** Clicks the submit of a dialog when it is enabled; says what happened otherwise. */
async function submit(page: Page, testId: string): Promise<string> {
  const b = page.getByTestId(testId);
  if (await b.isDisabled().catch(() => true)) return 'submit greyed';
  await b.click();
  return 'submit clicked';
}
/** The « Raison » field of an admin dialog (ReasonField), and what it holds. */
const reasonField = async (scope: Page | Locator) => ((await scope.locator('#f-reason').count()) ? scope.locator('#f-reason').first() : scope.getByLabel(/Raison/i).first());
const reason = async (scope: Page | Locator, textValue: string) => (await reasonField(scope)).fill(textValue);
/** Chooses the option of a select by its value (a plan id), else by a text its label contains. `false`: not offered. */
async function choose(select: Locator, wanted: string): Promise<boolean> {
  const v = await select.locator('option').evaluateAll((els, c) => ((els as HTMLOptionElement[]).find((o) => o.value === c) ?? (els as HTMLOptionElement[]).find((o) => (o.textContent ?? '').includes(c)))?.value ?? null, wanted);
  if (v === null) return false;
  await select.selectOption(v);
  return true;
}
/** Chooses a shop in the workspace picker of a dialog (its first combobox unless `trigger` is given), searched by its owner's e-mail. */
async function pickShop(page: Page, dlg: Locator, shop: Shop, trigger: Locator = dlg.getByRole('combobox').first()) {
  await trigger.click();
  await page.getByRole('textbox', { name: /Nom, identifiant, e-mail du propriétaire/ }).fill(shop.owner.email);
  await page.getByRole('option', { name: new RegExp(esc(shop.name)) }).first().click();
}
/** Calls refused to a platform role: one line each and the statuses. */
async function tryAll(request: APIRequestContext, a: Adm, tries: [Method, string, unknown?][]) {
  const lines: string[] = [];
  const statuses: number[] = [];
  for (const [m, p, body] of tries) {
    const r = await adm(request, a, m, p, body);
    lines.push(`${m} ${p.split('?')[0]} → ${told(r)}`);
    statuses.push(r.status);
  }
  return { lines, statuses };
}
/** The owner keeps their plan: the button of « Plan & facturation » when it is there, else the same call. */
async function ownerKeepsPlan(page: Page, request: APIRequestContext, shop: Shop): Promise<string> {
  await openBilling(page);
  const button = page.locator('[data-cta^="resu"], [data-testid="undo-cancel"]').first();
  if (await button.isVisible().catch(() => false)) {
    const label = await text(button, 80);
    await button.click();
    await until(async () => subOf(request, shop.owner), (s) => !s.cancelAtPeriodEnd && !s.nextPlan, { timeoutMs: 20_000 });
    return `button « ${label} » of Plan & facturation`;
  }
  const r = await hit(request, shop.owner, 'DELETE', '/billing/cancel');
  return `NO button to keep the plan on the page; DELETE /billing/cancel → ${said(r)}`;
}
/** A shop put in dunning J0 (renewal invoice unpaid), with its subscription. */
async function inDunning(request: APIRequestContext, shop: Shop): Promise<Sub> {
  await devSubscription(request, shop.owner, 'dunning', { stage: 'd0' });
  const sub = await until(() => subOf(request, shop.owner), (s) => s.status === 'dunning' && !!s.unpaidInvoice, { timeoutMs: 30_000 });
  expect(sub.unpaidInvoice, `set-up: the shop is in dunning with an unpaid invoice (${subText(sub)})`).toBeTruthy();
  return sub;
}
/** The PDF of an invoice as the platform opens it. */
async function admPdf(request: APIRequestContext, a: Adm, invoiceId: string) {
  const res = await request.get(`${API}/admin/invoices/${invoiceId}/pdf`, { headers: { Authorization: `Bearer ${a.accessToken}`, 'Accept-Language': 'fr' } });
  const body = await res.body().catch(() => Buffer.alloc(0));
  return { status: res.status(), type: res.headers()['content-type'] ?? '', isPdf: body.subarray(0, 4).toString() === '%PDF', bytes: body.length };
}
/** The texts of a screen and of its dialogs read for raw codes, keys and lost accents. */
const honest = (label: string, t: string) => {
  const raw = rawBits(t);
  const acc = lostAccents(t);
  return { line: `${label}: ${raw.length ? `RAW TEXT ${raw.join(', ')}` : 'no raw code or key'}${acc.length ? ` · LOST ACCENTS ${acc.join(', ')}` : ''}`, raw, acc };
};

let sa: Adm;
test.describe('Workflow — admin billing desk (plans, subscriptions, credit packs and promo codes)', () => {
  test.beforeAll(async ({ request }) => {
    sa = await admin(request, 'super_admin');
    await sweepCatalogue(request, sa); // nothing a stopped run left stays on sale
  });
  test.afterEach(() => keep());
  test.afterAll(async ({ request }) => {
    if (sa) await sweepCatalogue(request, sa).catch(() => undefined);
    keep();
  });

  /* ======================================================================================================================
   * /admin/plans
   * ====================================================================================================================== */

  wfCase(
    {
      id: 'PLN-001',
      area: AREA,
      kind: 'workflow',
      title: 'A finance admin creates a private plan in the dialog: no shop is offered it, a shop cannot buy it, the platform alone assigns it',
      factors: { screen: '/admin/plans', role: 'finance', action: 'create (dialog)', visible: 'no (private offer)', merchant: 'shop in trial', global: 'no' },
      steps: [
        'Finance admin › Plans › « + Nouveau plan »: slug, name, 12 500 DA a month, 125 000 DA a year, limits, « Visible sur la page tarifs » unticked',
        'Open the card preview, then « Créer le plan »',
        'Read the new card, the plans offered to shops (pricing page and Plan & facturation) and try to buy the plan as a shop owner',
        'Read the audit log',
      ],
      expected:
        'The plan is created in version 1 and its card shows « 12 500 » DA a month; the preview shows the values typed. Being private it is not on the pricing page nor among the plans of Plan & facturation, and a shop owner cannot buy it (the checkout is refused): only the platform can assign it. Finance may write plans. The creation is in the audit log (`plan.create`) under the finance admin.',
      spec: '03 §19 ADM-03 · 03 §29 PRL-01 · 10 FL-19 F-1 · 04 §14 « Plan versions » · 12 §26 Plans · 13 AT-DLG-68',
    },
    async ({ browser, request, rec }) => {
      const fin = await admin(request, 'finance');
      const shop = await shopIn(request, 'trial');
      const t = tag();
      const slug = `qa-adm-${t}`;
      const name = `QA adm offre ${t}`;
      const page = await adminPage(browser, fin);
      const started = Date.now();
      let planId: string | undefined;
      try {
        await openPlans(page);
        await page.getByTestId('new-plan').click();
        const dlg = page.getByTestId('dlg-plan-create');
        await fillPlan(dlg, { slug, name, pm: 12500, py: 125000 });
        await dlg.getByLabel(/Visible sur la page tarifs/).uncheck();
        await page.getByTestId('plan-preview-toggle').click();
        const preview = await text(page.getByTestId('plan-preview'));
        await rec.shot(page, 'create-dialog');
        const pressed = await submit(page, 'dlg-plan-create-submit');
        const cardShown = await shown(planCard(page, slug), 30_000);
        const toast = await toasts(page);
        const card = await text(planCard(page, slug));
        await rec.shot(page, 'plans-after-create');
        const made = await planBySlugAdm(request, sa, slug);
        planId = made?.id;
        const offered = (await publicPlans(request)).map((p) => p.slug);
        const buy = made ? await hit(request, shop.owner, 'POST', '/billing/checkout', { planId: made.id, cycle: 'monthly' }, { idem: true }) : null;
        const mp = await userPage(browser, shop.owner);
        await openBilling(mp);
        const cards = await mp.locator('[data-testid="plan-card"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-plan')));
        const audit = await auditLine(request, sa, { action: 'plan.create' }, started, (r) => r.target.id === planId);
        rec.seen(`Dialog: preview « ${preview} »; ${pressed}; toast « ${toast} »; card shown: ${cardShown} — « ${card} ».`);
        rec.seen(`${planText(made)}. Plans offered to shops (GET /plans): ${offered.join(', ')}. Cards of the shop's Plan & facturation: ${cards.join(', ')}. Shop owner buys it: ${buy ? said(buy) : 'not tried'}${buy?.data?.checkoutUrl ? ' WITH a checkout url' : ''}.`);
        rec.seen(auditText(audit));
        expect(cardShown, 'the new plan has its card').toBe(true);
        expect(made?.version, 'a new plan is version 1').toBe(1);
        expect(preview, 'the card preview shows the monthly price typed').toMatch(amountRe(12500));
        expect(card, 'the card shows the monthly price with its thousands space').toMatch(amountRe(12500));
        expect(offered, 'a private plan is not offered to shops').not.toContain(slug);
        expect(cards, 'a private plan is not on Plan & facturation').not.toContain(slug);
        expect(buy && buy.status >= 400 && !buy.data?.checkoutUrl, 'a shop owner cannot buy a private plan').toBe(true);
        expect(audit, 'the creation is in the audit log (plan.create)').not.toBeNull();
        expect(audit?.actor.role, 'the audit line names the role that acted').toBe('finance');
      } finally {
        await retirePlan(request, sa, planId ?? (await planBySlugAdm(request, sa, slug))?.id);
      }
    },
  );

  wfCase(
    {
      id: 'PLN-002',
      area: AREA,
      kind: 'workflow',
      title: 'The create dialog refuses a slug already taken, a plan whose limits are all 0 and a slug with capitals — inside the dialog, what was typed stays',
      factors: { screen: '/admin/plans', role: 'super_admin', action: 'create (dialog) — refusals', input: 'slug taken · all limits 0 · slug « QA Adm X »', global: 'no' },
      steps: [
        'Super admin › Plans › « + Nouveau plan » with the slug of an existing plan, then « Créer le plan »',
        'Same dialog, a free slug and every limit at 0',
        'Same dialog, the slug « QA Adm X » (capitals and a space)',
        'Send the same three bodies to the API',
      ],
      expected:
        'Slug taken ⇒ `409 PLAN_SLUG_TAKEN`, « Slug déjà utilisé. » shown inside the dialog, the name and the prices typed are still there. Every limit at 0 ⇒ refused (at least one limit above 0), nothing created. A slug with capitals or a space ⇒ refused on the field. No plan is created by any of the three.',
      spec: '13 AT-BIL-09 · AT-DLG-68 · 12 §26 Plans (create dialog) · 11 PLAN_SLUG_TAKEN · 04 §14 « Plan versions »',
    },
    async ({ browser, request, rec }) => {
      const existing = await mkPlan(request, sa);
      const page = await adminPage(browser, sa);
      const t = tag();
      const free = `qa-adm-${t}`;
      const name = `QA adm refus ${t}`;
      const zero = { maxPages: 0, maxAgents: 0, maxProducts: 0, maxConversationsPerMonth: 0, maxMembers: 0, monthlyCredits: 0 };
      try {
        await openPlans(page);
        await page.getByTestId('new-plan').click();
        const dlg = page.getByTestId('dlg-plan-create');
        // 1. slug taken
        await fillPlan(dlg, { slug: existing.slug, name, pm: 2700, py: 27000 });
        const p1 = await submit(page, 'dlg-plan-create-submit');
        await shown(dlg.locator('[role="alert"]'), 10_000);
        const taken = { text: await dialogText(page, 1200), alerts: await dialogAlerts(page), open: await dlg.isVisible(), name: await value(dlg.locator('#p-fr')), price: await value(dlg.locator('#p-pm')) };
        await rec.shot(page, 'slug-taken');
        // 2. every limit at 0
        await dlg.locator('#p-slug').fill(free);
        for (const k of Object.keys(zero)) await dlg.locator(`#p-${k}`).fill('0');
        for (const k of ['maxApiKeys', 'maxWebhooks']) await dlg.locator(`#p-${k}`).fill('0').catch(() => undefined);
        const p2 = await submit(page, 'dlg-plan-create-submit');
        const noLimit = { text: await dialogText(page, 1200), alerts: await dialogAlerts(page), open: await dlg.isVisible() };
        await rec.shot(page, 'all-limits-zero');
        // 3. a slug with capitals and a space
        await dlg.locator('#p-maxPages').fill('2');
        await dlg.locator('#p-slug').fill('QA Adm X');
        const p3 = await submit(page, 'dlg-plan-create-submit');
        const badSlug = { alerts: await dialogAlerts(page), open: await dlg.isVisible(), slug: await value(dlg.locator('#p-slug')) };
        await cancelDialog(page);
        const body = (over: Record<string, unknown>) => ({ slug: free, name: { fr: name }, priceMonthly: 2700, priceYearly: 27000, maxPages: 2, maxAgents: 2, maxProducts: 40, maxConversationsPerMonth: 500, maxMembers: 3, monthlyCredits: 900, isVisible: false, ...over });
        const a1 = await adm(request, sa, 'POST', '/admin/plans', body({ slug: existing.slug }));
        const a2 = await adm(request, sa, 'POST', '/admin/plans', body({ ...zero, maxApiKeys: 0, maxWebhooks: 0 }));
        const a3 = await adm(request, sa, 'POST', '/admin/plans', body({ slug: 'QA Adm X' }));
        const made = (await plansAdm(request, sa)).filter((p) => p.slug === free || p.slug.toLowerCase() === 'qa adm x' || p.name === name);
        rec.seen(`Slug taken: ${p1}; dialog still open: ${taken.open}; alerts « ${taken.alerts} »; name kept « ${taken.name} », price kept « ${taken.price} ». API: ${told(a1)}.`);
        rec.seen(`Every limit 0: ${p2}; dialog still open: ${noLimit.open}; alerts « ${noLimit.alerts} »; dialog says « ${noLimit.text.slice(0, 300)} ». API: ${told(a2)}.`);
        rec.seen(`Slug « QA Adm X »: ${p3}; dialog still open: ${badSlug.open}; field now « ${badSlug.slug} »; alerts « ${badSlug.alerts} ». API: ${told(a3)}.`);
        rec.seen(`Plans created by these attempts: ${made.length ? made.map((p) => p.slug).join(', ') : 'none'}.`);
        const raw = rawBits(`${taken.alerts} ${noLimit.alerts} ${badSlug.alerts}`);
        if (raw.length) rec.note(`Raw code shown in the dialog: ${raw.join(', ')}.`);
        for (const p of made) await retirePlan(request, sa, p.id);
        expect(a1.code, 'slug taken ⇒ PLAN_SLUG_TAKEN').toBe('PLAN_SLUG_TAKEN');
        expect(taken.open && /Slug déjà utilisé/i.test(`${taken.text} ${taken.alerts}`), 'the refusal is shown inside the dialog').toBe(true);
        expect(taken.name, 'what was typed stays in the dialog').toBe(name);
        expect(a2.status, 'every limit at 0 is refused').toBe(422);
        expect(noLimit.open, 'the dialog stays open on the refusal').toBe(true);
        expect(a3.status, 'a slug with capitals and a space is refused').toBe(422);
        expect(made.length, 'none of the three attempts created a plan').toBe(0);
      } finally {
        await cancelDialog(page).catch(() => undefined);
        await retirePlan(request, sa, existing.id);
      }
    },
  );

  wfCase(
    {
      id: 'PLN-003',
      area: AREA,
      kind: 'workflow',
      title: '« Dupliquer » opens the create dialog filled with the plan, slug empty and « Populaire » unticked; the copy is version 1; an unused plan is deleted with a reason and the audit log still names it',
      factors: { screen: '/admin/plans', role: 'super_admin', action: 'duplicate, then delete (unused plan)', reason: 'missing, then given', global: 'no' },
      steps: [
        'Super admin › Plans › card of a QA plan (3 300 DA) › Actions › « Dupliquer »',
        'Read the dialog (slug, name, price, « Populaire »), type a new slug, « Créer le plan »',
        'Card of the copy › Actions › « Supprimer »: confirm without a reason, then with one',
        'Read the list of plans and the audit log',
      ],
      expected:
        'The dialog opens filled with the plan (names, prices, limits) with an EMPTY slug and « Populaire » unticked. The copy is a new plan in version 1; the original is unchanged. A plan with no subscriber can be deleted; the deletion asks a reason of 10 characters (`ADMIN_REASON_REQUIRED` without it); once deleted the plan leaves the list and the audit log still names it, with the reason.',
      spec: '12 §26 Plans (« Dupliquer », 21/12) · 04 §14 « Plan versions » (delete asks a reason, audit names a deleted plan) · 11 ADMIN_REASON_REQUIRED · 03 §19 ADM-03',
    },
    async ({ browser, request, rec }) => {
      const src = await mkPlan(request, sa, { priceMonthly: 3300, priceYearly: 33000 });
      const page = await adminPage(browser, sa);
      const copySlug = `qa-adm-${tag()}`;
      let copyId: string | undefined;
      try {
        await openPlans(page);
        const menu = await pick(page, planCard(page, src.slug), 'Dupliquer');
        const dlg = page.getByTestId('dlg-plan-create');
        await shown(dlg);
        const filled = { slug: await value(dlg.locator('#p-slug')), name: await value(dlg.locator('#p-fr')), price: await value(dlg.locator('#p-pm')), products: await value(dlg.locator('#p-maxProducts')), popular: await dlg.getByLabel(/Populaire/).isChecked().catch(() => null) };
        await rec.shot(page, 'duplicate-dialog');
        await dlg.locator('#p-slug').fill(copySlug);
        const pressed = await submit(page, 'dlg-plan-create-submit');
        const copyShown = await shown(planCard(page, copySlug), 30_000);
        const copy = await planBySlugAdm(request, sa, copySlug);
        copyId = copy?.id;
        const srcAfter = await planAdm(request, sa, src.id);
        rec.seen(`Menu of the card: ${menuText(menu)}. Dialog opened by « Dupliquer »: slug « ${filled.slug} », name « ${filled.name} », monthly price « ${filled.price} », products « ${filled.products} », « Populaire » ticked: ${filled.popular}. ${pressed}; card of the copy shown: ${copyShown}.`);
        rec.seen(`Copy — ${planText(copy)}. Original — ${planText(srcAfter)}.`);
        // delete the copy: first without a reason
        const started = Date.now();
        await pick(page, planCard(page, copySlug), 'Supprimer');
        const del = page.getByTestId('dlg-plan-delete');
        await shown(del);
        const delText = await dialogText(page);
        const noReason = await submit(page, 'dlg-plan-delete-submit');
        const afterNoReason = { alerts: await dialogAlerts(page), open: await del.isVisible(), still: !!(await planBySlugAdm(request, sa, copySlug)) };
        const api = copyId ? await adm(request, sa, 'DELETE', `/admin/plans/${copyId}`, { reason: 'court' }) : null;
        await reason(del, why('PLN-003', 'copie de test supprimée'));
        const withReason = await submit(page, 'dlg-plan-delete-submit');
        const cardGone = await gone(planCard(page, copySlug), 30_000);
        const toast = await toasts(page);
        const after = await planBySlugAdm(request, sa, copySlug);
        const audit = await auditLine(request, sa, { action: 'plan.delete' }, started, (r) => r.target.id === copyId);
        rec.seen(`Delete dialog « ${delText.slice(0, 220)} ». Without a reason: ${noReason}; dialog still open: ${afterNoReason.open}; alerts « ${afterNoReason.alerts} »; plan still there: ${afterNoReason.still}. API with a 5-letter reason: ${api ? told(api) : 'not tried'}.`);
        rec.seen(`With a reason: ${withReason}; toast « ${toast} »; card gone: ${cardGone}; in the admin list afterwards: ${after ? planText(after) : 'no'}. ${auditText(audit)}`);
        expect(filled.slug, '« Dupliquer » leaves the slug empty').toBe('');
        expect(filled.price.replace(/\s/g, ''), 'the dialog is filled with the price of the plan').toBe('3300');
        expect(filled.popular, '« Populaire » is unticked in the copy').toBe(false);
        expect(copy?.version, 'the copy is a new plan in version 1').toBe(1);
        expect(srcAfter?.version, 'the original keeps its version').toBe(src.version);
        expect(afterNoReason.still, 'nothing is deleted without a reason').toBe(true);
        expect(api?.code, 'a reason under 10 characters ⇒ ADMIN_REASON_REQUIRED').toBe('ADMIN_REASON_REQUIRED');
        expect(after, 'the plan left the list').toBeNull();
        expect(audit, 'the deletion is in the audit log').not.toBeNull();
        expect(`${audit?.target.label} ${JSON.stringify(audit?.before)}`, 'the audit log still names the deleted plan').toContain(copySlug);
        expect(audit?.reason ?? '', 'the reason is kept').toContain('PLN-003');
      } finally {
        await cancelDialog(page).catch(() => undefined);
        await retirePlan(request, sa, copyId ?? (await planBySlugAdm(request, sa, copySlug))?.id);
        await retirePlan(request, sa, src.id);
      }
    },
  );

  wfCase(
    {
      id: 'PLN-004',
      area: AREA,
      kind: 'workflow',
      title: 'A new price is a new version: the subscriber finishes the period at the old price and is told at once the new amount and its day',
      factors: { screen: '/admin/plans', role: 'super_admin', action: 'edit › price 2 500 → 2 900 DA', subscribers: '1 shop (monthly, by hand, period started 10 days ago)', reason: 'missing, then given', global: 'no' },
      steps: [
        'A QA plan at 2 500 DA a month; a Free shop is put on it by the platform, its period started 10 days ago',
        'Super admin › Plans › card › Actions › « Modifier »: monthly price 2 900, read « Impact »',
        'Try to save without a reason, then with one',
        'As the owner: Plan & facturation, notifications, e-mail',
        'Read « Historique des versions » and the audit log',
      ],
      expected:
        'The editor announces version 1 → 2 and « Impact : 1 abonné. », and the date it gives for the new price is the renewal day of this subscriber (the price applies at each renewal), not a date counted from today; it cannot be saved without a reason of 10 characters. Saved ⇒ `Plan.version` 2 and both versions in the history. The subscriber keeps 2 500 DA until the end of the period; the next payment is 2 900 DA on the renewal day. The owner is told at once, in the app and by e-mail, with THEIR amount (« 2 900 DA ») and THEIR date. The audit log has `plan.update` with the old and the new price and the reason.',
      spec: '13 AT-BIL-08 · README D63 (the price applies at the next renewal, each subscriber told as soon as the version is saved) · 04 §14 « Plan versions » + « Platform gestures on a subscription » · 12 §26 Plans (edit form, « Raison * »; texts 22/12: « Modifier « Pro » (version 3 → 4) ») · 10 FL-19 · tester points 44 and 46 (13/12: empty notice; « next renewal » = today + 30 days)',
    },
    async ({ browser, request, rec }) => {
      const shop = await shopIn(request, 'free');
      const plan = await mkPlan(request, sa, { priceMonthly: 2500, priceYearly: 25000 });
      const page = await adminPage(browser, sa);
      try {
        // the period started 10 days ago: its end is neither today + 30 days nor today + one month
        await putOnPlan(request, sa, shop, plan, { startsAt: dayPlus(-10) });
        const before = await subOf(request, shop.owner);
        const started = Date.now();
        await openPlans(page);
        await pick(page, planCard(page, plan.slug), 'Modifier');
        const editor = page.getByTestId('plan-editor');
        await shown(editor);
        const title = await text(editor.getByRole('heading').first(), 160);
        await editor.locator('#e-pm').fill('2900');
        await shown(page.getByTestId('plan-impact').getByText(/abonné/), 20_000);
        // the impact is computed again once the new price is typed: read it when it gives a date, at the latest after 12 s
        const impact = await until(() => text(page.getByTestId('plan-impact'), 700), (t) => /\d{4}/.test(t), { timeoutMs: 12_000 });
        const noReason = await submit(page, 'plan-save');
        const afterNoReason = await planAdm(request, sa, plan.id);
        await rec.shot(page, 'editor-impact');
        await reason(editor, why('PLN-004', 'nouveau prix du plan'));
        const pressed = await submit(page, 'plan-save');
        const saved = await shown(page.getByText('Version 2 enregistrée.'), 30_000);
        const after = await planAdm(request, sa, plan.id);
        const sub = await until(() => subOf(request, shop.owner), (s) => s.nextPayment?.amount === 2900, { timeoutMs: 20_000 });
        const desk = await admSub(request, sa, shop);
        const notice = await noticeSaying(request, shop, started, /2\s?900/);
        const mail = await mailAbout(shop.owner.email, started, /2\s?900/);
        const versions = (await adm<{ version: number; impactCount: number | null }[]>(request, sa, 'GET', `/admin/plans/${plan.id}/versions`)).data ?? [];
        const audit = await auditLine(request, sa, { action: 'plan.update' }, started, (r) => r.target.id === plan.id);
        const mp = await userPage(browser, shop.owner);
        await openBilling(mp);
        const billing = await mainText(mp, 1200);
        await rec.shot(mp, 'owner-plan-page');
        const toldText = `${notice?.title ?? ''} ${notice?.body ?? ''} ${mail?.subject ?? ''} ${mail?.text ?? ''}`;
        rec.seen(`Editor « ${title} »; ${impact}. Save without a reason: ${noReason} (plan still v${afterNoReason?.version}, ${afterNoReason?.priceMonthly} DA). With a reason: ${pressed}; toast « Version 2 enregistrée. » shown: ${saved}. ${planText(after)}; versions in the history: ${versions.map((v) => `v${v.version}`).join(', ')}.`);
        rec.seen(`Owner — before: ${subText(before)}, applied ${before.appliedPrice} DA. After: ${subText(sub)}, applied ${sub.appliedPrice} DA, next payment ${sub.nextPayment ? `${sub.nextPayment.amount} DA on ${day(sub.nextPayment.at)}` : 'none'}. ${admSubText(desk)}.`);
        rec.seen(`${noticeLine(notice)} ; ${mailLine(mail)}. Plan & facturation: « ${billing.slice(0, 500)} ».`);
        rec.seen(auditText(audit));
        expect(afterNoReason?.version, 'nothing is saved without a reason').toBe(1);
        expect(title, 'the editor announces the version in words, without a field name').toMatch(/\(version 1 → 2\)/);
        expect(impact, 'the editor counts the subscriber before saving').toMatch(/1 abonné/);
        expect(saysDay(impact, before.currentPeriodEnd), `the date announced for the new price is the renewal day of the subscriber (${day(before.currentPeriodEnd)})`).toBe(true);
        expect(after?.version, 'the edit is version 2').toBe(2);
        expect(versions.map((v) => v.version).sort(), 'both versions are in the history').toEqual([1, 2]);
        expect(sub.appliedPrice, 'the running period keeps the old price').toBe(2500);
        expect(sameDay(sub.currentPeriodEnd, before.currentPeriodEnd), 'the period is not changed by the new price').toBe(true);
        expect(sub.nextPayment?.amount, 'the renewal costs the new price').toBe(2900);
        expect(desk?.nextAmount, 'the desk shows the same next payment').toBe(2900);
        expect(notice, 'the owner is told in the app as soon as the version is saved').not.toBeNull();
        expect(mail, 'the owner is told by e-mail as soon as the version is saved').not.toBeNull();
        expect(toldText, 'the notice gives the amount as « 2 900 DA »').toMatch(daRe(2900));
        expect(saysDay(toldText, sub.currentPeriodEnd), `the notice gives the renewal day (${day(sub.currentPeriodEnd)})`).toBe(true);
        expect(audit, 'the edit is in the audit log').not.toBeNull();
        expect(`${JSON.stringify(audit?.before)} → ${JSON.stringify(audit?.after)}`, 'the audit line carries the old and the new price').toMatch(/2500.*2900/);
        expect(audit?.reason ?? '', 'the reason is kept').toContain('PLN-004');
      } finally {
        await toFree(request, sa, shop);
        await retirePlan(request, sa, plan.id);
      }
    },
  );

  wfCase(
    {
      id: 'PLN-005',
      area: AREA,
      kind: 'workflow',
      title: 'A limit lowered below what a shop already has: the editor warns, the shop keeps everything, only the next creation is refused',
      factors: { screen: '/admin/plans', role: 'super_admin', action: 'edit › products limit lowered under the use', subscribers: '1 shop with 3 more products than the new limit allows', merchant: 'creates one more product', global: 'no' },
      steps: [
        'A QA plan; a Free shop is put on it and creates 3 products',
        'Super admin › Plans › « Modifier »: « Produits max » set one under what the shop has; read « Impact »',
        'Save with a reason',
        'As the owner: list of products, Plan & facturation (use), then create one more product',
      ],
      expected:
        'Before saving, the editor names the limit by the label of its field (« Produits max ») and says that 1 shop would be above it and keeps what it has. After saving (version 2) nothing of the shop is removed or paused: it has the same products. Creating one more is refused with `PLAN_LIMIT_GRANDFATHERED`: « Vous dépassez la nouvelle limite ({current}/{limit} produits) : ajout impossible, l\'existant est conservé. » — the resource in the language of the sentence.',
      spec: '13 AT-BIL-08 · 04 §14 « Plan versions » (22/12: every counted resource, above the limit) · 12 §26 Plans (impact warning; texts 22/12: no code on the screen, the limit by its label, a count of 1 in the singular) · 11 §1 PLAN_LIMIT / §12 PLAN_LIMIT_GRANDFATHERED ({resource} = its name in the language of the reader)',
    },
    async ({ browser, request, rec }) => {
      const shop = await shopIn(request, 'free');
      const had = (await subOf(request, shop.owner)).usage.products;
      const plan = await mkPlan(request, sa, { maxProducts: had + 10 });
      const page = await adminPage(browser, sa);
      try {
        await putOnPlan(request, sa, shop, plan);
        const t = tag();
        for (let i = 1; i <= 3; i++) {
          const r = await hit(request, shop.owner, 'POST', '/products', { name: `QA adm produit ${t} ${i}`, price: 1500, stock: 4 });
          expect(r.status, `set-up: product ${i} (${said(r)})`).toBeLessThan(300);
        }
        const use = (await subOf(request, shop.owner)).usage.products;
        const limit = use - 1;
        const dry = await adm<{ impact: { subscribers: number; overLimit: { limit: string; count: number }[] } }>(request, sa, 'PATCH', `/admin/plans/${plan.id}`, { maxProducts: limit, dryRun: true });
        const started = Date.now();
        await openPlans(page);
        await pick(page, planCard(page, plan.slug), 'Modifier');
        const editor = page.getByTestId('plan-editor');
        await shown(editor);
        await editor.locator('#e-maxProducts').fill(String(limit));
        await shown(page.getByTestId('plan-impact').getByText(/au-dessus/), 20_000);
        const impact = await text(page.getByTestId('plan-impact'), 800);
        await rec.shot(page, 'editor-over-limit');
        await reason(editor, why('PLN-005', 'limite de produits abaissée'));
        const pressed = await submit(page, 'plan-save');
        const saved = await shown(page.getByText('Version 2 enregistrée.'), 30_000);
        const sub = await until(() => subOf(request, shop.owner), (s) => s.plan.limits.maxProducts === limit, { timeoutMs: 20_000 });
        const one = await hit(request, shop.owner, 'POST', '/products', { name: `QA adm produit ${t} de trop`, price: 1500, stock: 4 });
        const useAfter = (await subOf(request, shop.owner)).usage.products;
        const mp = await userPage(browser, shop.owner);
        await openBilling(mp);
        const tile = await textOf(mp, '[data-testid="usage-products"]', 200);
        await rec.shot(mp, 'owner-usage');
        const notices = await noticesSince(request, shop, started);
        rec.seen(`The shop has ${use} products; new limit ${limit}. Impact by the API (dry run): ${JSON.stringify(dry.data?.impact)}. Editor: « ${impact} ». ${pressed}; « Version 2 enregistrée. » shown: ${saved}.`);
        rec.seen(`Owner afterwards: ${subText(sub)}; limit now ${sub.plan.limits.maxProducts}, products ${sub.usage.products}; use tile « ${tile} ». One more product: ${said(one)}. Products after the attempt: ${useAfter}.`);
        rec.note(`What the owner was told about the lowered limit (the specs only rule the price notice): ${notifText(notices)}.`);
        expect(dry.data?.impact.overLimit, 'the impact counts the shop above the new limit').toEqual([{ limit: 'products', count: 1 }]);
        expect(impact, 'the editor warns before saving, in the singular for one shop').toMatch(/placerait 1 espace au-dessus de la limite : il garde l.existant mais ne peut plus en ajouter/);
        expect(rawBits(impact), 'and shows no error code').toEqual([]);
        expect(impact, 'the limit is named by the label of its field').toMatch(/«\s*Produits max\s*»\s+placerait/i);
        expect(impact, 'never by a key or a field name').not.toMatch(/admin\.plans\.|maxProducts|\bproducts\b/);
        expect(sub.plan.limits.maxProducts, 'the new limit applies to the subscriber').toBe(limit);
        expect(sub.usage.products, 'the shop keeps every product').toBe(use);
        expect(sub.pausedResources.length, 'nothing is paused by a lowered limit').toBe(0);
        expect(one.code, 'one more product ⇒ PLAN_LIMIT_GRANDFATHERED').toBe('PLAN_LIMIT_GRANDFATHERED');
        expect(one.message ?? '', 'the catalogue message, with the use and the limit').toMatch(new RegExp(`nouvelle limite \\(${use}\\s?/\\s?${limit} produits\\) : ajout impossible, l.existant est conservé`));
        expect(one.message ?? '', 'a French sentence names the resource in French').not.toMatch(/products/);
        expect(useAfter, 'the refused product was not created').toBe(use);
      } finally {
        await toFree(request, sa, shop);
        await retirePlan(request, sa, plan.id);
      }
    },
  );

  wfCase(
    {
      id: 'PLN-006',
      area: AREA,
      kind: 'workflow',
      title: 'Archiving a plan that a shop is on: a reason is asked, the plan is hidden, the subscriber keeps it; « Restaurer » brings it back hidden and says so — « Visible » puts it back on sale',
      factors: { screen: '/admin/plans', role: 'super_admin', action: 'archive, then restore, then « Visible » again', subscribers: '1 shop', reason: 'missing, then given', catalogue: 'the plan is on sale to every shop until it is archived, and again at the end of the case', global: 'yes' },
      steps: [
        'A VISIBLE QA plan with one shop on it',
        'Super admin › Plans › card › Actions › « Archiver »: confirm without a reason, then with one',
        'Read the card, the owner\'s Plan & facturation and the menu of the archived card',
        'Try to put a second shop on the archived plan (platform)',
        'Actions › « Restaurer »: read the window, give a reason; read the plan, what shops are offered and the audit log',
        'Tick « Visible » again (platform API, the gesture of « Modifier ») and read what shops are offered',
      ],
      expected:
        'Archiving asks a reason (`ADMIN_REASON_REQUIRED` without it). Archived ⇒ « Plan archivé : masqué, abonnés conservés. », the card is ARCHIVÉ with 1 subscriber left; the subscriber keeps the plan, its limits and its period, and Plan & facturation still names it; no shop is offered the plan any more. The « Restaurer » window says that the plan comes back hidden (« masqué ») until « Visible sur la page tarifs » is ticked; « Restaurer » (reason) takes the plan out of the archive and leaves it hidden: still offered to no shop. « Visible » ticked again ⇒ shops are offered it again. Archive and restore are in the audit log with their reason. (Whether the platform may still assign an archived plan is not ruled: recorded.)',
      spec: '04 §14 « Plan versions » (archive: hidden, subscribers kept; archive / restore ask a reason; restore leaves the plan hidden until « Visible » is ticked again — 22/12) · 12 §26 Plans (« Restaurer »: the window says the plan comes back hidden) · 11 ADMIN_REASON_REQUIRED · 10 FL-19',
    },
    async ({ browser, request, rec }) => {
      const shop = await shopIn(request, 'free');
      const plan = await mkPlan(request, sa, { isVisible: true });
      const page = await adminPage(browser, sa);
      let other: Shop | undefined;
      try {
        await putOnPlan(request, sa, shop, plan);
        const before = await subOf(request, shop.owner);
        const onSale = async () => (await publicPlans(request)).some((p) => p.slug === plan.slug);
        const onSale0 = await onSale();
        const started = Date.now();
        await openPlans(page);
        await pick(page, planCard(page, plan.slug), 'Archiver');
        const dlg = page.getByTestId('dlg-plan-archive');
        await shown(dlg);
        const body = await dialogText(page);
        const noReason = await submit(page, 'dlg-plan-archive-submit');
        const afterNoReason = { alerts: await dialogAlerts(page), archived: !!(await planAdm(request, sa, plan.id))?.archivedAt };
        const api = await adm(request, sa, 'POST', `/admin/plans/${plan.id}/archive`, {});
        await reason(dlg, why('PLN-006', 'offre retirée du catalogue'));
        const pressed = await submit(page, 'dlg-plan-archive-submit');
        const toastShown = await shown(page.getByText('Plan archivé : masqué, abonnés conservés.'), 30_000);
        const archived = await planAdm(request, sa, plan.id);
        const onSale1 = await onSale();
        const card = await text(planCard(page, plan.slug));
        const menu = await openMenu(page, planCard(page, plan.slug));
        await rec.shot(page, 'archived-card');
        await closeMenu(page);
        const sub = await subOf(request, shop.owner);
        const mp = await userPage(browser, shop.owner);
        await openBilling(mp);
        const billing = await mainText(mp, 900);
        await rec.shot(mp, 'owner-on-archived-plan');
        // not ruled: may the platform still assign an archived plan?
        other = await shopIn(request, 'free', { not: [shop] });
        const assign = await adm(request, sa, 'POST', '/admin/subscriptions', { workspaceId: other.id, planId: plan.id, cycle: 'monthly', startsAt: new Date().toISOString(), provider: 'manual', reason: why('PLN-006', 'plan archivé attribué ?') });
        rec.seen(`Archive dialog « ${body.slice(0, 260)} ». Without a reason: ${noReason}; alerts « ${afterNoReason.alerts} »; archived: ${afterNoReason.archived}. API without a reason: ${told(api)}. With a reason: ${pressed}; toast shown: ${toastShown}.`);
        rec.seen(`${planText(archived)}. Card « ${card.slice(0, 220)} ». Menu of the archived card: ${menuText(menu)}.`);
        rec.seen(`Subscriber — before: ${subText(before)}. After: ${subText(sub)}; limits pages ${sub.plan.limits.maxPages}, products ${sub.plan.limits.maxProducts}. Plan & facturation: « ${billing.slice(0, 400)} ».`);
        rec.note(`Platform puts another shop on the archived plan: ${told(assign)} (not ruled by the specs).`);
        const restoreAt = Date.now();
        await pick(page, planCard(page, plan.slug), 'Restaurer');
        const rdlg = page.getByTestId('dlg-plan-restore');
        await shown(rdlg);
        const rBody = await dialogText(page, 700);
        await rec.shot(page, 'restore-window');
        await reason(rdlg, why('PLN-006', 'offre remise au catalogue'));
        const rPressed = await submit(page, 'dlg-plan-restore-submit');
        const rToast = await shown(page.getByText('Plan restauré.'), 30_000);
        const restored = await planAdm(request, sa, plan.id);
        const onSale2 = await onSale();
        const rCard = await text(planCard(page, plan.slug));
        await rec.shot(page, 'restored-card');
        const visible = await adm(request, sa, 'PATCH', `/admin/plans/${plan.id}`, { isVisible: true, reason: why('PLN-006', 'plan remis en vente') });
        const onSale3 = await onSale();
        const a1 = await auditLine(request, sa, { action: 'plan.archive' }, started, (r) => r.target.id === plan.id);
        const a2 = await auditLine(request, sa, { action: 'plan.restore' }, restoreAt, (r) => r.target.id === plan.id);
        rec.seen(`Restore window « ${rBody.slice(0, 320)} ». Restore: ${rPressed}; toast shown: ${rToast}; ${planText(restored)}; visible: ${restored?.isVisible}; card « ${rCard.slice(0, 160)} ».`);
        rec.seen(`Offered to shops (GET /plans) — before the archive: ${onSale0}; archived: ${onSale1}; restored: ${onSale2}; « Visible » ticked again (${told(visible)}): ${onSale3}.`);
        rec.seen(`${auditText(a1)} ; ${auditText(a2)}`);
        expect(afterNoReason.archived, 'nothing is archived without a reason').toBe(false);
        expect(api.code, 'no reason ⇒ ADMIN_REASON_REQUIRED').toBe('ADMIN_REASON_REQUIRED');
        expect(archived?.archivedAt, 'the plan is archived').toBeTruthy();
        expect(archived?.subscribers, 'the subscriber stays on the archived plan').toBe(1);
        expect(card, 'the card says ARCHIVÉ').toMatch(/ARCHIVÉ/);
        expect(`${sub.plan.slug}/${sub.status}`, 'the subscriber keeps the plan').toBe(`${plan.slug}/active`);
        expect(sameDay(sub.currentPeriodEnd, before.currentPeriodEnd), 'the period of the subscriber is unchanged').toBe(true);
        expect(sub.plan.limits.maxProducts, 'the limits of the subscriber are unchanged').toBe(before.plan.limits.maxProducts);
        expect(billing, 'Plan & facturation still names the plan').toContain(plan.name);
        expect(`${onSale0}/${onSale1}`, 'set-up: the plan was on sale; archived, no shop is offered it').toBe('true/false');
        expect(rBody, 'the restore window says that the plan comes back hidden').toMatch(/masqué/);
        expect(rBody, 'and names the box that puts it back on sale').toMatch(/Visible sur la page tarifs/);
        expect(rBody, 'it does not promise that the plan is offered again').not.toMatch(/de nouveau proposé/);
        expect(restored?.archivedAt ?? null, '« Restaurer » takes the plan out of the archive').toBeNull();
        expect(`${restored?.isVisible}/${onSale2}`, 'a restored plan stays hidden: no shop is offered it').toBe('false/false');
        expect(`${visible.status}/${onSale3}`, '« Visible » ticked again puts it back on sale').toBe('200/true');
        expect(a1?.reason ?? '', 'the archive is in the audit log with its reason').toContain('PLN-006');
        expect(a2?.reason ?? '', 'the restore is in the audit log with its reason').toContain('PLN-006');
      } finally {
        await cancelDialog(page).catch(() => undefined);
        if (other && (await admSub(request, sa, other))?.plan.id === plan.id) await toFree(request, sa, other);
        await toFree(request, sa, shop);
        await retirePlan(request, sa, plan.id);
      }
    },
  );

  wfCase(
    {
      id: 'PLN-007',
      area: AREA,
      kind: 'workflow',
      title: 'A visible plan is offered on the pricing page and on Plan & facturation; archived while a shop owner is choosing it, the confirmation answers « Plan indisponible. »',
      factors: { screen: '/admin/plans', role: 'super_admin', action: 'create visible, then archive', merchant: 'shop in trial with the dialog « Changer de plan » open', public: 'pricing page', global: 'yes' },
      steps: [
        'Super admin creates a VISIBLE QA plan at 3 700 DA a month',
        'Open the public pricing page; as a shop owner open Plan & facturation — read the label of the yearly choice on both — and click the plan (dialog « Changer de plan »)',
        'Meanwhile the super admin archives the plan',
        'The shop owner confirms the dialog',
        'Read the pricing page and Plan & facturation again',
      ],
      expected:
        'While visible the plan is on the pricing page and among the cards of Plan & facturation with « 3 700 » DA. The yearly choice does not promise one saving (« Annuel −31 % ») when the plans on sale do not all save the same. Once archived, the confirmation of the open dialog is refused with `PLAN_NOT_FOUND` « Plan indisponible. », no payment page opens, the shop keeps its plan; the plan is no longer on the pricing page nor on Plan & facturation.',
      spec: '10 FL-19 F-2 · 04 §14 « Plan versions » (archive = hidden) · 11 PLAN_NOT_FOUND · 02-next-route-map /pricing · brief 00 « honest texts » + tester point 46 (13/12: « Annuel −31 % » shown for every plan; changed 14/12)',
    },
    async ({ browser, request, page: anon, rec }) => {
      const shop = await shopIn(request, 'trial');
      const plan = await mkPlan(request, sa, { isVisible: true, priceMonthly: 3700, priceYearly: 37000 });
      try {
        const offered = (await publicPlans(request)).some((p) => p.slug === plan.slug);
        await openScreen(anon, '/fr/pricing', 'main');
        const priced = await shown(anon.getByText(plan.name), 30_000);
        const pricing = await mainText(anon, 3000);
        await rec.shot(anon, 'pricing-with-the-plan');
        const mp = await userPage(browser, shop.owner);
        await openBilling(mp);
        // what each plan on sale saves on a year, and what the yearly choice promises
        const savings = (await publicPlans(request)).filter((p) => Number(p.priceMonthly) > 0).map((p) => `${p.slug} ${Math.round((1 - Number(p.priceYearly) / (12 * Number(p.priceMonthly))) * 100)} %`);
        const varies = new Set(savings.map((x) => x.split(' ')[1])).size > 1;
        const yearlyLabels = [pricing, await mainText(mp, 3000)].map((t) => t.match(/Annuel[^A-Za-zÀ-ÿ]{0,4}(?:jusqu.{1,3}à\s)?[−-]\s?\d+\s?%/)?.[0] ?? '(no saving named)');
        const card = mp.locator(`[data-testid="plan-card"][data-plan="${plan.slug}"]`);
        const carded = await shown(card, 20_000);
        const cardText = await text(card, 400);
        await mp.getByTestId(`plan-cta-${plan.slug}`).click();
        const dlg = mp.getByTestId('change-plan-dialog');
        const opened = await shown(dlg, 20_000);
        await shown(mp.getByTestId('change-preview'), 20_000);
        const preview = await text(mp.getByTestId('change-preview'), 400);
        const before = await subOf(request, shop.owner);
        await admOk(request, sa, 'POST', `/admin/plans/${plan.id}/archive`, { reason: why('PLN-007', 'archivé pendant le choix du marchand') });
        const pressed = await submit(mp, 'change-submit');
        const refusedShown = await shown(mp.getByText(/Plan indisponible/), 20_000);
        const url = mp.url();
        const screen = `${await dialogText(mp, 500)} | toasts: ${await toasts(mp)}`;
        await rec.shot(mp, 'owner-confirms-archived-plan');
        const api = await hit(request, shop.owner, 'POST', '/billing/checkout', { planId: plan.id, cycle: 'monthly' }, { idem: true });
        const after = await subOf(request, shop.owner);
        const offeredAfter = (await publicPlans(request)).some((p) => p.slug === plan.slug);
        await openScreen(anon, '/fr/pricing', 'main');
        const pricedAfter = await anon.getByText(plan.name).count();
        await cancelDialog(mp);
        await openBilling(mp);
        const cardAfter = await mp.locator(`[data-testid="plan-card"][data-plan="${plan.slug}"]`).count();
        rec.seen(`Visible: in GET /plans ${offered}; on the pricing page ${priced}; card on Plan & facturation ${carded} « ${cardText.slice(0, 160)} »; dialog opened ${opened}, preview « ${preview.slice(0, 200)} ».`);
        rec.seen(`After the archive, the owner confirms: ${pressed}; « Plan indisponible » shown: ${refusedShown}; screen « ${screen.slice(0, 300)} »; address ${url.replace(/^https?:\/\/[^/]+/, '')}. API checkout: ${said(api)}. Shop: ${subText(before)} → ${subText(after)}.`);
        rec.seen(`Afterwards: in GET /plans ${offeredAfter}; on the pricing page ${pricedAfter > 0}; card on Plan & facturation ${cardAfter > 0}.`);
        rec.seen(`Yearly saving of the plans on sale: ${savings.join(', ')}. The yearly choice reads « ${yearlyLabels[0]} » on the pricing page and « ${yearlyLabels[1]} » on Plan & facturation.`);
        expect(offered && priced && carded, 'a visible plan is offered on the pricing page and on Plan & facturation').toBe(true);
        expect(`${pricing} ${cardText}`, 'the price is shown with its thousands space').toMatch(amountRe(3700));
        expect(api.code, 'buying an archived plan ⇒ PLAN_NOT_FOUND').toBe('PLAN_NOT_FOUND');
        expect(api.message, 'the catalogue message').toBe('Plan indisponible.');
        expect(refusedShown, 'the owner reads « Plan indisponible. »').toBe(true);
        expect(url, 'no payment page opens').not.toMatch(/dev-payments/);
        expect(after.plan.slug, 'the shop keeps its plan').toBe(before.plan.slug);
        expect(offeredAfter || pricedAfter > 0 || cardAfter > 0, 'an archived plan is offered nowhere').toBe(false);
        if (varies) expect(yearlyLabels.filter((l) => /^Annuel\s?[−-]/.test(l)), 'the yearly choice does not promise one saving for every plan when they differ').toEqual([]);
      } finally {
        await retirePlan(request, sa, plan.id);
      }
    },
  );

  wfCase(
    {
      id: 'PLN-008',
      area: AREA,
      kind: 'workflow',
      title: 'A plan with a subscriber cannot be deleted (PLAN_IN_USE); « Migrer les abonnés » at the next period books the change, the owner is told and may keep their plan',
      factors: { screen: '/admin/plans', role: 'super_admin', action: 'delete (refused) › migrate at the next period', subscribers: '1 shop (paid period by hand)', merchant: 'owner keeps their plan', global: 'no' },
      steps: [
        'Two QA plans A (2 500 DA) and B (3 100 DA); one shop on A',
        'Super admin › Plans › card A › Actions › « Supprimer »: read what the screen says; ask the deletion to the API',
        'Actions › « Migrer les abonnés » to B, at the next period, with a reason',
        'As the owner: Plan & facturation, notification, e-mail; then keep the plan',
        'Read the audit log',
      ],
      expected:
        'The plan cannot be deleted from the screen: it says that 1 shop is on it and points to migrate / archive; the API answers `409 PLAN_IN_USE {count: 1}`. Migrating at the next period changes nothing now: the shop keeps A until the end of its paid period, B is booked for the renewal at B\'s price (3 100 DA), no invoice is made, and the owner is told in the app and by e-mail (plan B, the date). The owner may keep their plan: the booking is removed and the audit log has `subscription.change_undone` naming what was booked. The migration is audited with its reason.',
      spec: '13 AT-BIL-09 · AT-DLG-69 · 04 §14 « Plan versions » + « Plan changed by the platform » + « Platform gestures » (Undo) · 11 PLAN_IN_USE (« Plan utilisé par 1 espace : archivez-le ou migrez ses abonnés. », plural forms 22/12) · 12 §26 Plans (texts 22/12: no code on the screen) · tester point 46 (13/12: « désactivez-le » in the refusal; no preview before « Migrer les abonnés »)',
    },
    async ({ browser, request, rec }) => {
      const shop = await shopIn(request, 'free');
      const a = await mkPlan(request, sa);
      const b = await mkPlan(request, sa, { priceMonthly: 3100, priceYearly: 31000 });
      const page = await adminPage(browser, sa);
      try {
        await putOnPlan(request, sa, shop, a);
        const before = await subOf(request, shop.owner);
        const invBefore = await invoicesOf(request, shop.owner);
        await openPlans(page);
        const menu = await openMenu(page, planCard(page, a.slug));
        const menuAll = await text(page.getByRole('menu'), 500);
        // the deletion is blocked either in the menu (greyed, with the reason) or by the dialog it opens
        let blocked = menuAll;
        let blockedBy = 'greyed in the menu';
        if (menu.find((i) => i.name.startsWith('Supprimer'))?.disabled === false) {
          await page.getByRole('menuitem', { name: /^Supprimer/ }).click();
          await shown(page.getByTestId('dlg-plan-delete'));
          blocked = await dialogText(page, 700);
          blockedBy = `dialog, confirm button ${(await page.getByTestId('dlg-plan-delete-submit').isDisabled().catch(() => true)) ? 'greyed' : 'ENABLED'}`;
          await rec.shot(page, 'delete-blocked');
          await cancelDialog(page);
        } else {
          await rec.shot(page, 'delete-blocked');
          await closeMenu(page);
        }
        const del = await adm(request, sa, 'DELETE', `/admin/plans/${a.id}`, { reason: why('PLN-008', 'suppression demandée') });
        const started = Date.now();
        await pick(page, planCard(page, a.slug), 'Migrer les abonnés');
        const dlg = page.getByTestId('dlg-plan-migrate');
        await shown(dlg);
        await choose(dlg.locator('#m-target'), b.id);
        await shown(page.getByTestId('plan-migrate-note'), 10_000);
        const note = await text(page.getByTestId('plan-migrate-note'), 500);
        await reason(dlg, why('PLN-008', 'abonnés migrés vers la nouvelle offre'));
        await rec.shot(page, 'migrate-dialog');
        const pressed = await submit(page, 'dlg-plan-migrate-submit');
        const sub = await until(() => subOf(request, shop.owner), (s) => s.nextPlan?.slug === b.slug, { timeoutMs: 30_000 });
        const toast = await toasts(page);
        const desk = await admSub(request, sa, shop);
        const notice = await noticeSaying(request, shop, started, new RegExp(esc(b.name)));
        const mail = await mailAbout(shop.owner.email, started, new RegExp(esc(b.name)));
        const invAfter = await invoicesOf(request, shop.owner);
        const mp = await userPage(browser, shop.owner);
        await openBilling(mp);
        const billing = await mainText(mp, 900);
        await rec.shot(mp, 'owner-booked-change');
        const aMigrate = await auditLine(request, sa, { action: 'plan.migrate' }, started, (r) => r.target.id === a.id);
        rec.seen(`Menu of plan A: ${menuText(menu)}. « Supprimer » is blocked (${blockedBy}): « ${blocked.slice(0, 320)} ». DELETE plan A: ${told(del)}.`);
        rec.seen(`Migrate dialog note « ${note} »; ${pressed}; toast « ${toast} ». Shop — before: ${subText(before)}. After: ${subText(sub)}, next payment ${sub.nextPayment ? `${sub.nextPayment.amount} DA on ${day(sub.nextPayment.at)}` : 'none'}. ${admSubText(desk)}. Invoices: ${invBefore.length} → ${invAfter.length}.`);
        rec.seen(`${noticeLine(notice)} ; ${mailLine(mail)}. Plan & facturation: « ${billing.slice(0, 400)} ». ${auditText(aMigrate)}`);
        const undoAt = Date.now();
        const how = await ownerKeepsPlan(mp, request, shop);
        const kept = await subOf(request, shop.owner);
        const aUndo = await auditLine(request, sa, { workspaceId: shop.id, action: 'subscription.change_undone' }, undoAt);
        rec.seen(`The owner keeps their plan through ${how}: ${subText(kept)}. ${auditText(aUndo)}`);
        expect(blockedBy, 'the screen does not let the plan be deleted').not.toMatch(/ENABLED/);
        expect(blocked, 'it says that 1 shop is on the plan, in the singular').toMatch(/\b1 (espace|abonné actif)(?![a-zé])/);
        expect(blocked, 'and points to migrate / archive').toMatch(/archiv|migr/i);
        expect(rawBits(blocked), 'the text that blocks the deletion shows no error code').toEqual([]);
        expect(`${del.status} ${del.code} ${JSON.stringify(del.params)}`, 'the API refuses the deletion').toBe('409 PLAN_IN_USE {"count":1}');
        expect(note, 'before saving, the migrate window says what will happen, plan B named').toContain(b.name);
        expect(`${blocked} ${del.message ?? ''}`, 'the refusal never says « désactivez-le »: a plan is archived or its subscribers migrated').not.toMatch(/désactiv/i);
        expect(del.message ?? '', 'the catalogue text of the refusal, in the singular with one subscriber').toBe('Plan utilisé par 1 espace : archivez-le ou migrez ses abonnés.');
        expect(`${blocked} ${del.message ?? ''}`, 'never « 1 espaces » / « 1 abonnés »').not.toMatch(/\b1 (espaces|abonnés)\b/);
        expect(sub.plan.slug, 'the shop keeps plan A until the end of its period').toBe(a.slug);
        expect(sameDay(sub.currentPeriodEnd, before.currentPeriodEnd), 'the paid period is unchanged').toBe(true);
        expect(sub.nextPlan?.slug, 'plan B is booked for the renewal').toBe(b.slug);
        expect(sub.nextPayment?.amount, 'the renewal is at the price of plan B').toBe(3100);
        expect(invAfter.length, 'no invoice is made by the migration').toBe(invBefore.length);
        expect(notice, 'the owner is told in the app').not.toBeNull();
        expect(mail, 'the owner is told by e-mail').not.toBeNull();
        expect(saysDay(`${notice?.body ?? ''} ${mail?.text ?? ''}`, sub.currentPeriodEnd), `the notice gives the day of the change (${day(sub.currentPeriodEnd)})`).toBe(true);
        expect(aMigrate?.reason ?? '', 'the migration is in the audit log with its reason').toContain('PLN-008');
        expect(kept.nextPlan, 'the owner kept their plan: nothing is booked any more').toBeNull();
        expect(aUndo, 'the audit log has subscription.change_undone').not.toBeNull();
        expect(JSON.stringify(aUndo?.before ?? {}), 'the line names what was booked').toContain(b.slug);
      } finally {
        await cancelDialog(page).catch(() => undefined);
        await toFree(request, sa, shop);
        await retirePlan(request, sa, a.id);
        await retirePlan(request, sa, b.id);
      }
    },
  );

  wfCase(
    {
      id: 'PLN-009',
      area: AREA,
      kind: 'workflow',
      title: '« Migrer les abonnés › Immédiatement »: the shop is on the new plan at once, keeps its paid period, its credits are closed by one line and replaced; the emptied plan can then be deleted',
      factors: { screen: '/admin/plans', role: 'super_admin', action: 'migrate now, then delete the emptied plan', subscribers: '1 shop (paid period by hand)', credits: 'plan A 800 → plan B 1 200', global: 'no' },
      steps: [
        'Two QA plans A (800 credits) and B (1 200 credits, 3 100 DA); one shop on A',
        'Super admin › Plans › card A › « Migrer les abonnés » to B, « Immédiatement », with a reason',
        'As the owner: plan, end of period, credits and their ledger, invoices, notification, e-mail',
        'Card A › Actions › « Supprimer » with a reason; read the list and the audit log',
      ],
      expected:
        'Before saving, the window says what the migration does (plan B, its credits). The shop is on plan B at once and its limits are B\'s; the end of the paid period does not move; no invoice is made and nothing is refunded. The credits left on A are closed by one ledger line (`plan_change:<slug of A>`) and the month of B is given (1 200). The owner is told in the app and by e-mail. Plan A, now without subscriber, can be deleted with a reason: it is no longer offered or assignable and the audit log names it.',
      spec: '04 §14 « Platform gestures on a subscription » (credits, « Immédiatement » keeps the paid period, no invoice) + « Plan changed by the platform » + « Plan versions » · 13 AT-BIL-09 · tester points 45 (13/12: the shop kept the credits of the old plan, 0 / 80 instead of 5 000; to retest) and 46 (no preview before « Migrer les abonnés »)',
    },
    async ({ browser, request, rec }) => {
      const shop = await shopIn(request, 'free');
      const a = await mkPlan(request, sa, { monthlyCredits: 800 });
      const b = await mkPlan(request, sa, { monthlyCredits: 1200, priceMonthly: 3100, priceYearly: 31000, maxProducts: 80 });
      const page = await adminPage(browser, sa);
      try {
        await putOnPlan(request, sa, shop, a);
        const before = await subOf(request, shop.owner);
        const credBefore = await creditsOf(request, shop.owner);
        const invBefore = await invoicesOf(request, shop.owner);
        const started = Date.now();
        await openPlans(page);
        await pick(page, planCard(page, a.slug), 'Migrer les abonnés');
        const dlg = page.getByTestId('dlg-plan-migrate');
        await shown(dlg);
        await choose(dlg.locator('#m-target'), b.id);
        await dlg.getByRole('radio', { name: /Immédiatement/ }).check();
        const note = await until(() => text(page.getByTestId('plan-migrate-note'), 500), (t) => /tout de suite|1\s?200/.test(t), { timeoutMs: 8_000 });
        await reason(dlg, why('PLN-009', 'migration immédiate vers la nouvelle offre'));
        const pressed = await submit(page, 'dlg-plan-migrate-submit');
        const sub = await until(() => subOf(request, shop.owner), (s) => s.plan.slug === b.slug, { timeoutMs: 30_000 });
        const cred = await creditsOf(request, shop.owner);
        const ledger = await admLedger(request, sa, shop);
        const closing = ledger.filter((r) => Date.parse(r.at) >= started && (r.reason ?? '').startsWith('plan_change:'));
        const invAfter = await invoicesOf(request, shop.owner);
        const notice = await noticeSaying(request, shop, started, new RegExp(esc(b.name)));
        const mail = await mailAbout(shop.owner.email, started, new RegExp(esc(b.name)));
        rec.seen(`Migrate note « ${note} »; ${pressed}. Shop — before: ${subText(before)}; ${credText(credBefore)}. After: ${subText(sub)}; limits products ${sub.plan.limits.maxProducts}; ${credText(cred)}.`);
        rec.seen(`Credit lines since the migration (platform view): ${admLedText(ledger, started)}. Invoices: ${invText(invBefore)} → ${invText(invAfter)}. ${noticeLine(notice)} ; ${mailLine(mail)}.`);
        // the emptied plan can be deleted
        const delAt = Date.now();
        await openPlans(page);
        const menu = await pick(page, planCard(page, a.slug), 'Supprimer');
        const del = page.getByTestId('dlg-plan-delete');
        await shown(del);
        await reason(del, why('PLN-009', 'plan vidé de ses abonnés'));
        const delPressed = await submit(page, 'dlg-plan-delete-submit');
        const toastShown = await shown(page.getByText('Plan supprimé.'), 30_000);
        const aAfter = await planAdm(request, sa, a.id);
        const assign = await adm(request, sa, 'POST', `/admin/workspaces/${shop.id}/plan`, { planId: a.id, cycle: 'monthly', when: 'next_period', reason: why('PLN-009', 'plan supprimé attribué ?') });
        const audit = await auditLine(request, sa, { action: 'plan.delete' }, delAt, (r) => r.target.id === a.id);
        rec.seen(`Menu of emptied plan A: ${menuText(menu)}. Delete: ${delPressed}; « Plan supprimé. » shown: ${toastShown}; plan A afterwards: ${aAfter ? planText(aAfter) : 'gone from the admin list'}. Assigning it again: ${told(assign)}. ${auditText(audit)}`);
        if (aAfter) rec.note('The deleted plan is kept as an ARCHIVED row (a shop was on it once); the specs say « deleted » and do not rule a plan that has a history.');
        expect(note, 'before saving, the window says what the migration does: plan B, named').toContain(b.name);
        expect(note, 'and the credits the subscribers will have (1 200)').toMatch(/1\s?200/);
        expect(sub.plan.slug, 'the shop is on plan B at once').toBe(b.slug);
        expect(sub.plan.limits.maxProducts, 'the limits are those of plan B').toBe(80);
        expect(sameDay(sub.currentPeriodEnd, before.currentPeriodEnd), '« Immédiatement » keeps the paid period').toBe(true);
        expect(invAfter.length, 'no invoice is made').toBe(invBefore.length);
        expect(invAfter.filter((i) => i.status === 'refunded').length, 'nothing is refunded').toBe(0);
        expect(closing.length, 'the credits of plan A are closed by ONE line').toBe(1);
        expect(closing[0]?.reason, 'the line names the plan that ends').toBe(`plan_change:${a.slug}`);
        expect(cred.plan.limit, 'the month of plan B is given').toBe(1200);
        expect(cred.plan.used, 'the new month starts unused').toBe(0);
        expect(notice, 'the owner is told in the app').not.toBeNull();
        expect(mail, 'the owner is told by e-mail').not.toBeNull();
        expect(!aAfter || !!aAfter.archivedAt, 'plan A is no longer in the catalogue').toBe(true);
        expect(assign.status, 'a deleted plan cannot be assigned').toBeGreaterThanOrEqual(400);
        expect(`${audit?.target.label} ${JSON.stringify(audit?.before)}`, 'the audit log names the deleted plan').toContain(a.slug);
      } finally {
        await cancelDialog(page).catch(() => undefined);
        await toFree(request, sa, shop);
        await retirePlan(request, sa, a.id);
        await retirePlan(request, sa, b.id);
      }
    },
  );

  wfCase(
    {
      id: 'PLN-010',
      area: AREA,
      kind: 'workflow',
      title: 'Only one plan is « Populaire »: ticking it on a plan takes it from the other',
      factors: { screen: '/admin/plans', role: 'super_admin', action: 'edit › « Mis en avant « Populaire » »', catalogue: 'the plan that is « Populaire » today loses the flag during the case', global: 'yes' },
      steps: [
        'Note which plan is « Populaire »',
        'Super admin › Plans › « Modifier » a QA plan: tick « Mis en avant « Populaire » », reason, save',
        'Read the cards and the plans offered to shops',
        'Put the flag back where it was (in the `finally`)',
      ],
      expected:
        'After saving, exactly one plan is « Populaire »: the QA plan. The plan that had the flag has lost it — on the admin cards and in what shops are offered.',
      spec: '04 §14 « Plan versions » (`isFeatured` unique) · 12 §26 Plans (« one plan only is « Populaire », ticking it takes it from the other », 21/12)',
    },
    async ({ browser, request, rec }) => {
      const before = (await plansAdm(request, sa)).filter((p) => p.isFeatured).map((p) => ({ id: p.id, slug: p.slug, version: p.version }));
      const plan = await mkPlan(request, sa);
      const page = await adminPage(browser, sa);
      try {
        const started = Date.now();
        await openPlans(page);
        await pick(page, planCard(page, plan.slug), 'Modifier');
        const editor = page.getByTestId('plan-editor');
        await shown(editor);
        await editor.getByLabel(/Mis en avant/).check();
        await reason(editor, why('PLN-010', 'plan mis en avant'));
        const pressed = await submit(page, 'plan-save');
        const saved = await shown(page.getByText('Version 2 enregistrée.'), 30_000);
        const all = await plansAdm(request, sa);
        const featured = all.filter((p) => p.isFeatured).map((p) => p.slug);
        const offered = (await publicPlans(request)).filter((p) => p.isFeatured).map((p) => p.slug);
        await openPlans(page);
        const pills = await page.getByTestId('plan-cards').locator('[data-plan]').evaluateAll((els) => els.filter((e) => /POPULAIRE/.test((e as HTMLElement).innerText)).map((e) => e.getAttribute('data-plan')));
        await rec.shot(page, 'one-popular-plan');
        const audit = await auditLine(request, sa, { action: 'plan.update' }, started, (r) => r.target.id === plan.id);
        const others = all.filter((p) => before.some((x) => x.id === p.id)).map((p) => `${p.slug} v${before.find((x) => x.id === p.id)!.version} → v${p.version}`);
        rec.seen(`« Populaire » before: ${before.map((p) => p.slug).join(', ') || 'none'}. ${pressed}; saved: ${saved}. « Populaire » after — admin list: ${featured.join(', ') || 'none'}; cards with the pill: ${pills.join(', ') || 'none'}; offered to shops: ${offered.join(', ') || 'none'}.`);
        rec.seen(`${auditText(audit)}. Version of the plan that lost the flag: ${others.join(', ') || '—'}.`);
        rec.note('A private plan may take « Populaire »: the pricing page then shows no « Populaire » plan at all — not ruled by the specs.');
        expect(featured, 'exactly one plan is « Populaire »').toEqual([plan.slug]);
        expect(pills, 'one card only carries the pill').toEqual([plan.slug]);
        expect(offered.length, 'shops are offered at most one « Populaire » plan').toBeLessThanOrEqual(1);
      } finally {
        // The flag goes back exactly where it was. Written in the database, not through « Modifier »: an edit would give the
        // seed plan a new version (its subscribers' renewal price follows the version) and a line in the audit log.
        await sql(`UPDATE "Plan" SET "isFeatured" = false WHERE "id" = $1::uuid`, plan.id);
        for (const p of before) await sql(`UPDATE "Plan" SET "isFeatured" = true WHERE "id" = $1::uuid`, p.id);
        await retirePlan(request, sa, plan.id);
      }
    },
  );

  wfCase(
    {
      id: 'PLN-011',
      area: AREA,
      kind: 'workflow',
      title: 'Plans are read-only for the support and read roles (no button, every write refused) and closed to a shop owner',
      factors: { screen: '/admin/plans', role: 'support · read · shop owner (no platform role)', action: 'open the screen, try every write', global: 'no' },
      steps: [
        'As support, then as the read role: open Plans, look for « + Nouveau plan » and the card menu',
        'Send every write of the screen to the API (create, edit, archive, restore, migrate, delete)',
        'As a shop owner: open /admin/plans and call the API',
      ],
      expected:
        'Support and read open the screen and see the plans, without « + Nouveau plan » and without any write action; each write answers `403`. A shop owner does not open the screen (« Cet espace est réservé à l\'équipe Djaber. ») and the API answers `403`. The plan is unchanged.',
      spec: '03 §29 PRL-01 (finance = billing write; support / read cannot) · 06 §9 (role matrix: billing write = finance + super_admin, read for the other roles) · 01-nest-module-map §3.2 · 12 §26 (403 state)',
    },
    async ({ browser, request, rec }) => {
      const plan = await mkPlan(request, sa);
      const shop = await shopIn(request, 'trial');
      try {
        const writes: [Method, string, unknown?][] = [
          ['GET', '/admin/plans'],
          ['POST', '/admin/plans', { slug: `qa-adm-${tag()}`, name: { fr: 'QA adm refus rôle' }, priceMonthly: 100, priceYearly: 1000, maxPages: 1, maxAgents: 1, maxProducts: 1, maxConversationsPerMonth: 1, maxMembers: 1, monthlyCredits: 1, isVisible: false }],
          ['PATCH', `/admin/plans/${plan.id}`, { priceMonthly: 1, reason: why('PLN-011', 'écriture refusée attendue') }],
          ['POST', `/admin/plans/${plan.id}/archive`, { reason: why('PLN-011', 'écriture refusée attendue') }],
          ['POST', `/admin/plans/${plan.id}/restore`, { reason: why('PLN-011', 'écriture refusée attendue') }],
          ['POST', `/admin/plans/${plan.id}/migrate`, { toPlanId: plan.id, when: 'next_period', reason: why('PLN-011', 'écriture refusée attendue') }],
          ['DELETE', `/admin/plans/${plan.id}`, { reason: why('PLN-011', 'écriture refusée attendue') }],
        ];
        for (const role of ['support', 'read'] as const) {
          const a = await admin(request, role);
          const page = await adminPage(browser, a);
          await openPlans(page);
          const newPlan = await page.getByTestId('new-plan').count();
          const card = planCard(page, plan.slug);
          const cardShown = await shown(card, 20_000);
          const menu = (await hasMenu(card)) ? await openMenu(page, card) : null;
          await rec.shot(page, `plans-as-${role}`);
          if (menu) await closeMenu(page);
          const r = await tryAll(request, a, writes);
          rec.seen(`${role}: screen opened, card shown ${cardShown}; « + Nouveau plan » buttons: ${newPlan}; card menu: ${menu ? menuText(menu) : 'none'}. API — ${r.lines.join(' ; ')}`);
          expect(cardShown, `${role} reads the plans`).toBe(true);
          expect(r.statuses[0], `${role} may read the list`).toBe(200);
          expect(newPlan, `${role} has no « + Nouveau plan »`).toBe(0);
          expect((menu ?? []).filter((i) => !i.disabled && /Modifier|Dupliquer|Archiver|Restaurer|Migrer|Supprimer/.test(i.name)).map((i) => i.name), `${role} has no write action in the card menu`).toEqual([]);
          expect(r.statuses.slice(1), `every write is refused to ${role}`).toEqual([403, 403, 403, 403, 403, 403]);
        }
        const own = await hit(request, shop.owner, 'GET', '/admin/plans');
        const ownWrite = await hit(request, shop.owner, 'POST', `/admin/plans/${plan.id}/archive`, { reason: why('PLN-011', 'écriture refusée attendue') });
        const mp = await userPage(browser, shop.owner);
        await mp.goto('/fr/admin/plans');
        const closed = await shown(mp.getByText(/réservé à l.équipe Djaber/), 30_000);
        const where = mp.url().replace(/^https?:\/\/[^/]+/, '');
        // the refusal page has no <main>: read the body, with a limit (a read without one waits for the end of the case)
        const seen = ((await mp.locator('body').innerText({ timeout: 5_000 }).catch(() => '')) || '').replace(/\s+/g, ' ').trim().slice(0, 300);
        let moves = 0;
        mp.on('framenavigated', (f) => void (f === mp.mainFrame() ? moves++ : 0));
        const shot = await Promise.race([rec.shot(mp, 'plans-as-shop-owner').then(() => 'taken'), new Promise<string>((r) => setTimeout(() => r('NOT TAKEN in 15 s'), 15_000))]);
        if (shot !== 'taken') rec.note(`The screenshot of /fr/admin/plans as a shop owner was ${shot}; navigations of the page meanwhile: ${moves}; address ${mp.url().replace(/^https?:\/\/[^/]+/, '')}.`);
        const after = await planAdm(request, sa, plan.id);
        rec.seen(`Shop owner: GET /admin/plans → ${said(own)}; archive → ${said(ownWrite)}; /fr/admin/plans shows « ${seen} » (address ${where}); the refusal text is shown: ${closed}. Plan afterwards: ${planText(after)}.`);
        expect([own.status, ownWrite.status], 'the API is closed to a shop owner').toEqual([403, 403]);
        expect(closed || !/\/admin\/plans/.test(where), 'a shop owner does not get the screen').toBe(true);
        expect(`${after?.version}/${after?.archivedAt ?? 'live'}/${after?.priceMonthly}`, 'the plan is unchanged').toBe(`1/live/${plan.priceMonthly}`);
      } finally {
        await retirePlan(request, sa, plan.id);
      }
    },
  );

  wfCase(
    {
      id: 'PLN-012',
      area: AREA,
      kind: 'workflow',
      title: 'Plans in Arabic: right-to-left layout that holds, Latin digits; and the French texts of the screen and its dialogs show no code, key or lost accent',
      factors: { screen: '/admin/plans', role: 'super_admin', language: 'ar (RTL) · fr (texts)', action: 'page, card menu, create dialog, editor', global: 'no' },
      steps: [
        'Super admin › /fr/admin/plans: read the page, the create dialog and the editor of a QA plan',
        'Open /ar/admin/plans: page, card menu, create dialog, editor',
      ],
      expected:
        'French: no error code, model name, translation key, unfilled placeholder or « undefined » in the page, the create dialog or the editor; accents are there; prices read « 2 500 » with « DA ». Arabic: the page is right-to-left, nothing scrolls sideways, dialogs stay inside the window, numbers are in Latin digits.',
      spec: 'CLAUDE.md rules 7 (i18n fr/ar/en, RTL-safe, <Ltr> for numbers) and 11 (Latin digits, « 12 500 DA ») · 12 §26 Plans · brief 00 « honest texts »',
    },
    async ({ browser, request, rec }) => {
      const plan = await mkPlan(request, sa);
      const page = await adminPage(browser, sa);
      try {
        await openPlans(page);
        const fr = [honest('page', await mainText(page, 8000))];
        const card = await text(planCard(page, plan.slug));
        await page.getByTestId('new-plan').click();
        await shown(page.getByTestId('dlg-plan-create'));
        fr.push(honest('create dialog', await dialogText(page, 4000)));
        await cancelDialog(page);
        await pick(page, planCard(page, plan.slug), 'Modifier');
        await shown(page.getByTestId('plan-editor'));
        fr.push(honest('editor', await text(page.getByTestId('plan-editor'), 4000)));
        await rec.shot(page, 'fr-editor');
        // Arabic
        await openPlans(page, '', 'ar');
        const l1 = await layoutOf(page);
        await rec.shot(page, 'ar-plans', { fullPage: true });
        const arCard = planCard(page, plan.slug);
        await arCard.getByRole('button').last().click();
        const menuShown = await shown(page.getByRole('menuitem'), 10_000);
        const l2 = await layoutOf(page);
        await rec.shot(page, 'ar-card-menu');
        await closeMenu(page);
        await page.getByTestId('new-plan').click();
        await shown(page.getByTestId('dlg-plan-create'));
        const l3 = await layoutOf(page);
        await rec.shot(page, 'ar-create-dialog');
        await page.keyboard.press('Escape');
        await openPlans(page, `?edit=${plan.id}`, 'ar');
        const editorShown = await shown(page.getByTestId('plan-editor'), 20_000);
        const l4 = await layoutOf(page);
        await rec.shot(page, 'ar-editor', { fullPage: true });
        rec.seen(`French — ${fr.map((x) => x.line).join(' ; ')}. Card of the QA plan « ${card.slice(0, 160)} ».`);
        rec.seen(`Arabic page: ${layoutText(l1)}.`);
        rec.seen(`Arabic card menu (opened: ${menuShown}): ${layoutText(l2)}. Arabic create dialog: ${layoutText(l3)}. Arabic editor (opened: ${editorShown}): ${layoutText(l4)}.`);
        const cut = [...l1.clipped, ...l3.clipped, ...l4.clipped];
        if (cut.length) rec.note(`Texts cut in Arabic: ${cut.join(' / ')}.`);
        if (l1.latinWords.length) rec.note(`French phrases still shown on the Arabic page: ${l1.latinWords.join(' / ')}.`);
        expect(card, 'the price reads « 2 500 » with its thousands space').toMatch(amountRe(2500));
        expect(fr.flatMap((x) => x.raw), 'no raw code, model name or key in the French texts').toEqual([]);
        expect(fr.flatMap((x) => x.acc), 'no lost accent in the French texts').toEqual([]);
        expect([l1.dir, l3.dir], 'the Arabic screen is right-to-left').toEqual(['rtl', 'rtl']);
        expect([l1, l2, l3, l4].some((l) => l.pageScrollsSideways), 'nothing scrolls sideways in Arabic').toBe(false);
        expect(l3.dialogOutside, 'the create dialog stays inside the window').toBe(false);
        expect([...l1.easternDigits, ...l3.easternDigits, ...l4.easternDigits], 'numbers are in Latin digits').toEqual([]);
      } finally {
        await page.keyboard.press('Escape').catch(() => undefined);
        await retirePlan(request, sa, plan.id);
      }
    },
  );

  /* ======================================================================================================================
   * /admin/subscriptions — subscriptions, invoices, manual payments
   * ====================================================================================================================== */

  wfCase(
    {
      id: 'SUB-001',
      area: AREA,
      kind: 'workflow',
      title: 'A finance admin creates a subscription by hand for a Free shop (private plan, 12 500 DA): the owner is told, no invoice is made, the next payment is due at the end; a second creation answers « un abonnement actif existe déjà »',
      factors: { screen: '/admin/subscriptions', role: 'finance', action: 'create subscription (dialog), then create again', plan: 'private QA plan', price: 'set by hand 12 500 DA', payment: 'manual', merchant: 'Free shop', global: 'no' },
      steps: [
        'Finance admin › Abonnements & factures › « Créer un abonnement »: the shop, the private plan, monthly, price 12 500, payment « Manuel », reason',
        'As the owner: Plan & facturation, credits, invoices, notification, e-mail',
        'Read the row of the shop in « Abonnements » and the audit log',
        'Same dialog again for the same shop',
      ],
      expected:
        'The shop is on the plan at once (active, monthly, limits and credits of the plan), for one month from the start day. No invoice is made for this first period — the dialog and the notice say so — and the next payment, « 12 500 DA », is due at the end of the period. The owner is told in the app and by e-mail. The row is ACTIF with « 12 500 DA » as next payment. The creation is audited with its reason under the finance admin. A second creation for the same shop is refused (`SUBSCRIPTION_ALREADY_ACTIVE`, « Un abonnement actif existe déjà. ») inside the dialog, which offers « Modifier l\'abonnement existant » and keeps what was typed; the shop is unchanged.',
      spec: '03 §19 ADM-04 · 04 §14 « Platform gestures on a subscription » (subscription created: told; no invoice) + « Price of a renewal » · 10 FL-19 F-1 · 12 §26 Subscriptions · 13 AT-DLG-69 · 11 SUBSCRIPTION_ALREADY_ACTIVE',
    },
    async ({ browser, request, rec }) => {
      const fin = await admin(request, 'finance');
      const shop = await shopIn(request, 'free');
      const plan = await mkPlan(request, sa, { monthlyCredits: 900, maxProducts: 60 });
      const page = await adminPage(browser, fin);
      try {
        const invBefore = await invoicesOf(request, shop.owner);
        const started = Date.now();
        await openSubs(page);
        await page.getByTestId('new-subscription').click();
        const dlg = page.getByTestId('dlg-subscription');
        await shown(dlg);
        await pickShop(page, dlg, shop);
        const listed = await choose(dlg.locator('#s-plan'), plan.id);
        await dlg.locator('#s-cycle').selectOption('monthly');
        await dlg.locator('#s-price').fill('12500');
        await dlg.locator('#s-provider').selectOption('manual');
        const note = await dialogText(page, 1400);
        await reason(dlg, why('SUB-001', 'contrat signé, offre privée'));
        await rec.shot(page, 'create-subscription');
        const pressed = await submit(page, 'dlg-subscription-submit');
        const sub = await until(() => subOf(request, shop.owner), (s) => s.plan.slug === plan.slug, { timeoutMs: 30_000 });
        const toast = await toasts(page);
        const desk = await admSub(request, sa, shop);
        const cred = await creditsOf(request, shop.owner);
        const invAfter = await invoicesOf(request, shop.owner);
        const notice = await noticeSaying(request, shop, started, new RegExp(esc(plan.name)));
        const mail = await mailAbout(shop.owner.email, started, new RegExp(esc(plan.name)));
        const mp = await userPage(browser, shop.owner);
        await openBilling(mp);
        const billing = await mainText(mp, 1500);
        await rec.shot(mp, 'owner-plan-page');
        const row = await subRowOf(page, shop);
        const rowText = await text(row, 400);
        const pill = await text(row.locator('[data-pill]'), 40);
        await rec.shot(page, 'row-after-create');
        const audit = await auditLine(request, sa, { workspaceId: shop.id }, started, (r) => (r.reason ?? '').includes('SUB-001'));
        const toldText = `${notice?.title ?? ''} ${notice?.body ?? ''} ${mail?.subject ?? ''} ${mail?.text ?? ''}`;
        rec.seen(`Dialog: private plan offered in the list: ${listed}; text « ${note.slice(0, 420)} »; ${pressed}; toast « ${toast} ».`);
        rec.seen(`Owner: ${subText(sub)}, applied ${sub.appliedPrice} DA, next payment ${sub.nextPayment ? `${sub.nextPayment.amount} DA on ${day(sub.nextPayment.at)}` : 'none'}; ${credText(cred)}; limits products ${sub.plan.limits.maxProducts}. Invoices: ${invBefore.length} → ${invAfter.length} (${invText(invAfter.slice(0, 3))}).`);
        rec.seen(`${noticeLine(notice)} ; ${mailLine(mail)}. Plan & facturation: « ${billing.slice(0, 500)} ».`);
        rec.seen(`Row in « Abonnements »: pill « ${pill} », « ${rowText} ». ${admSubText(desk)}. ${auditText(audit)}`);
        // a second creation for the same shop
        await openSubs(page);
        await page.getByTestId('new-subscription').click();
        await shown(dlg);
        await pickShop(page, dlg, shop);
        await choose(dlg.locator('#s-plan'), 'Starter');
        const typed = why('SUB-001', 'second abonnement demandé');
        await reason(dlg, typed);
        const pressed2 = await submit(page, 'dlg-subscription-submit');
        const editOffered = await shown(dlg.getByRole('button', { name: "Modifier l'abonnement existant" }), 15_000);
        const second = { text: await dialogText(page, 900), alerts: await dialogAlerts(page), kept: await value(await reasonField(dlg)) };
        await rec.shot(page, 'already-active');
        await cancelDialog(page);
        const api = await adm(request, fin, 'POST', '/admin/subscriptions', { workspaceId: shop.id, planId: plan.id, cycle: 'monthly', startsAt: new Date().toISOString(), provider: 'manual', reason: typed });
        const subAfter = await subOf(request, shop.owner);
        rec.seen(`Second creation: ${pressed2}; dialog « ${second.text.slice(0, 300)} »; alerts « ${second.alerts} »; « Modifier l'abonnement existant » offered: ${editOffered}; reason kept: ${second.kept === typed}. API: ${told(api)}. Shop afterwards: ${subText(subAfter)}.`);
        const raw = rawBits(`${second.text} ${note}`);
        if (raw.length) rec.note(`Raw code shown in the dialog: ${raw.join(', ')}.`);
        expect(listed, 'the platform can choose a private plan').toBe(true);
        expect(`${sub.plan.slug}/${sub.status}/${sub.billingCycle}`, 'the shop is on the plan at once').toBe(`${plan.slug}/active/monthly`);
        expect(sameDay(sub.currentPeriodEnd, plusMonths(sub.currentPeriodStart, 1)), 'the first period is one month').toBe(true);
        expect(sub.nextPayment?.amount, 'the next payment is the price set by hand').toBe(12500);
        expect(sub.nextPayment ? sameDay(sub.nextPayment.at, sub.currentPeriodEnd) : false, 'it is due at the end of the period').toBe(true);
        expect(cred.plan.limit, 'the credits of the plan are given').toBe(900);
        expect(sub.plan.limits.maxProducts, 'the limits of the plan apply').toBe(60);
        expect(invAfter.length, 'no invoice is made for the period the platform starts').toBe(invBefore.length);
        expect(note, 'the dialog says that no invoice is made').toMatch(/aucune facture/i);
        expect(notice, 'the owner is told in the app').not.toBeNull();
        expect(mail, 'the owner is told by e-mail').not.toBeNull();
        expect(toldText, 'the notice says that nothing is invoiced now / when the next payment is due').toMatch(/facture|paiement/i);
        expect(billing, 'Plan & facturation shows the next payment as « 12 500 DA »').toMatch(daRe(12500));
        expect(pill, 'the row is ACTIF').toMatch(/ACTIF/);
        expect(rowText, 'the row shows the next payment').toMatch(amountRe(12500));
        expect(audit, 'the creation is in the audit log with its reason').not.toBeNull();
        expect(audit?.actor.role, 'under the finance admin').toBe('finance');
        expect(api.code, 'a second subscription ⇒ SUBSCRIPTION_ALREADY_ACTIVE').toBe('SUBSCRIPTION_ALREADY_ACTIVE');
        expect(api.message, 'the catalogue message').toBe('Un abonnement actif existe déjà.');
        expect(editOffered, 'the dialog offers to edit the existing subscription').toBe(true);
        expect(second.kept, 'what was typed stays in the dialog').toBe(typed);
        expect(`${subAfter.plan.slug}/${subAfter.appliedPrice}`, 'the shop is unchanged by the refused creation').toBe(`${plan.slug}/12500`);
      } finally {
        await cancelDialog(page).catch(() => undefined);
        await toFree(request, sa, shop);
        await retirePlan(request, sa, plan.id);
      }
    },
  );

  wfCase(
    {
      id: 'SUB-002',
      area: AREA,
      kind: 'workflow',
      title: 'A price set by hand on a paid subscription is the price of the next renewals and the owner is told the amount; saving again with nothing changed sends nothing and writes no audit line',
      factors: { screen: '/admin/subscriptions', role: 'finance', action: 'edit subscription › price 1 900 → 1 500 DA, then save unchanged', merchant: 'Starter monthly, paid by card', global: 'no' },
      steps: [
        'A shop on Starter monthly (1 900 DA, paid through the gateway)',
        'Finance admin › row of the shop › Actions › « Modifier l\'abonnement »: price 1 500, reason',
        'As the owner: next payment, notification, e-mail',
        'Save the same price again; read notifications, e-mails and the audit log',
      ],
      expected:
        'The next payment becomes « 1 500 DA » on the renewal day, for the owner and on the desk; nothing is invoiced now. The owner is told in the app and by e-mail with the amount really due and its day. The change is audited with the old and the new price and the reason. Saving again with nothing changed: nothing is sent to the owner and no audit line is written.',
      spec: '04 §14 « Price of a renewal » + « Platform gestures on a subscription » (next payment that changes: told; nothing sent and no audit row when nothing changes) · 03 §19 ADM-04',
    },
    async ({ browser, request, rec }) => {
      const fin = await admin(request, 'finance');
      const shop = await shopIn(request, 'starter');
      const page = await adminPage(browser, fin);
      const desk0 = await admSub(request, sa, shop);
      try {
        const before = await subOf(request, shop.owner);
        const invBefore = await invoicesOf(request, shop.owner);
        const started = Date.now();
        const row = await subRowOf(page, shop);
        const menu = await pick(page, row, "Modifier l'abonnement");
        const dlg = page.getByTestId('dlg-subscription');
        await shown(dlg);
        const planLocked = await dlg.locator('#s-plan').isDisabled().catch(() => null);
        await dlg.locator('#s-price').fill('1500');
        const note = await dialogText(page, 900);
        await reason(dlg, why('SUB-002', 'remise négociée'));
        await rec.shot(page, 'edit-price');
        const pressed = await submit(page, 'dlg-subscription-submit');
        const sub = await until(() => subOf(request, shop.owner), (s) => s.nextPayment?.amount === 1500, { timeoutMs: 20_000 });
        const desk = await admSub(request, sa, shop);
        const notice = await noticeSaying(request, shop, started, /1\s?500/);
        const mail = await mailAbout(shop.owner.email, started, /1\s?500/);
        const audit = await auditLine(request, sa, { workspaceId: shop.id }, started, (r) => (r.reason ?? '').includes('SUB-002'));
        const invAfter = await invoicesOf(request, shop.owner);
        const toldText = `${notice?.title ?? ''} ${notice?.body ?? ''} ${mail?.subject ?? ''} ${mail?.text ?? ''}`;
        rec.seen(`Row menu: ${menuText(menu)}. Dialog (plan locked: ${planLocked}) « ${note.slice(0, 300)} »; ${pressed}.`);
        rec.seen(`Owner — before: next payment ${before.nextPayment?.amount} DA. After: ${subText(sub)}, next payment ${sub.nextPayment ? `${sub.nextPayment.amount} DA on ${day(sub.nextPayment.at)}` : 'none'}. ${admSubText(desk)}. Invoices: ${invBefore.length} → ${invAfter.length}.`);
        rec.seen(`${noticeLine(notice)} ; ${mailLine(mail)}. ${auditText(audit)}`);
        // the same values again
        const again = Date.now();
        const same = await adm(request, fin, 'PATCH', `/admin/subscriptions/${desk0!.id}`, { appliedPrice: 1500, reason: why('SUB-002', 'enregistré sans changement') });
        // what the first save sent (a second before) is not counted again: only what is newer than it
        const notices2 = await until(async () => (await noticesSince(request, shop, again)).filter((n) => n.id !== notice?.id && Date.parse(n.createdAt) >= again), (l) => l.length > 0, { timeoutMs: 8_000 });
        const mails2 = mailsOf(shop.owner.email, again).filter((m) => Date.parse(m.at) >= again);
        const audit2 = await auditSince(request, sa, shop, again);
        rec.seen(`Saved again unchanged: ${told(same)}. Since then — notifications: ${notifText(notices2)}; e-mails: ${mailText(mails2)}; audit lines: ${audit2.length ? audit2.map((r) => r.action).join(', ') : 'none'}.`);
        expect(sub.nextPayment?.amount, 'the renewal costs the price set by hand').toBe(1500);
        expect(desk?.nextAmount, 'the desk shows the same « Prochain paiement »').toBe(1500);
        expect(invAfter.length, 'nothing is invoiced now').toBe(invBefore.length);
        expect(notice, 'the owner is told in the app').not.toBeNull();
        expect(mail, 'the owner is told by e-mail').not.toBeNull();
        expect(toldText, 'with the amount as « 1 500 DA »').toMatch(daRe(1500));
        expect(saysDay(toldText, sub.currentPeriodEnd), `and its day (${day(sub.currentPeriodEnd)})`).toBe(true);
        expect(`${JSON.stringify(audit?.before)} → ${JSON.stringify(audit?.after)}`, 'the audit line carries the old and the new price').toMatch(/1900.*1500/);
        expect(same.status, 'saving unchanged is accepted').toBe(200);
        expect(notices2.length + mails2.length, 'nothing is sent when nothing changes').toBe(0);
        expect(audit2.length, 'no audit line is written when nothing changes').toBe(0);
      } finally {
        await cancelDialog(page).catch(() => undefined);
        if (desk0) await adm(request, sa, 'PATCH', `/admin/subscriptions/${desk0.id}`, { appliedPrice: 1900, reason: why('SUB-002', 'fin du cas, prix du plan remis') });
      }
    },
  );

  wfCase(
    {
      id: 'SUB-003',
      area: AREA,
      kind: 'workflow',
      title: 'A yearly cycle booked by the platform: the owner is told the amount and the day, and may keep their plan — the audit log says what was booked',
      factors: { screen: '/admin/subscriptions', role: 'super_admin', action: 'edit subscription › cycle monthly → yearly', merchant: 'Starter monthly; the owner undoes the change', global: 'no' },
      steps: [
        'A shop on Starter monthly',
        'Super admin › row › Actions › « Modifier l\'abonnement »: cycle « Annuel » — read the price the window shows — reason',
        'Read the row of the desk; as the owner: Plan & facturation, notification, e-mail',
        'The owner keeps their plan; read the audit log',
      ],
      expected:
        'Nothing changes now: the shop stays monthly until the end of its period; the yearly cycle is booked for the renewal at the price of the plan, « 19 000 DA » — the window shows that price before saving and the row of the desk shows it as the next payment. The owner is told in the app and by e-mail with that amount and the day, and Plan & facturation shows the booked change. The owner may keep their plan: the booking is removed, the next payment is 1 900 DA again, and the audit log has `subscription.change_undone` with the booked cycle named.',
      spec: '04 §14 « Platform gestures on a subscription » (cycle booked: told; Undo by the Owner, audit `subscription.change_undone`) + « Price of a renewal » (a new cycle brings the list price; « Prochain paiement » shows `nextAmount`) · 02 §6 (Starter 1 900 / 19 000) · tester points 34 and 38 (13/12: the shop was never shown 19 000 DA; the row read « Mensuel · 19 000 DA »)',
    },
    async ({ browser, request, rec }) => {
      const shop = await shopIn(request, 'starter');
      const page = await adminPage(browser, sa);
      const desk0 = await admSub(request, sa, shop);
      try {
        const before = await subOf(request, shop.owner);
        const started = Date.now();
        const row = await subRowOf(page, shop);
        await pick(page, row, "Modifier l'abonnement");
        const dlg = page.getByTestId('dlg-subscription');
        await shown(dlg);
        await dlg.locator('#s-cycle').selectOption('yearly');
        const priceShown = (await until(() => value(dlg.locator('#s-price')), (v) => v.replace(/\D/g, '') === '19000', { timeoutMs: 10_000 })).replace(/\D/g, '');
        const note = await dialogText(page, 900);
        await reason(dlg, why('SUB-003', 'passage annuel convenu'));
        await rec.shot(page, 'book-yearly');
        const pressed = await submit(page, 'dlg-subscription-submit');
        const sub = await until(() => subOf(request, shop.owner), (s) => s.nextPayment?.amount === 19000, { timeoutMs: 20_000 });
        const desk = await admSub(request, sa, shop);
        const rowText = await text(await subRowOf(page, shop), 400);
        const notice = await noticeSaying(request, shop, started, /19\s?000/);
        const mail = await mailAbout(shop.owner.email, started, /19\s?000/);
        const mp = await userPage(browser, shop.owner);
        await openBilling(mp);
        const billing = await mainText(mp, 1200);
        await rec.shot(mp, 'owner-booked-yearly');
        const toldText = `${notice?.title ?? ''} ${notice?.body ?? ''} ${mail?.subject ?? ''} ${mail?.text ?? ''}`;
        rec.seen(`Dialog with « Annuel » chosen: price field « ${priceShown} », text « ${note.slice(0, 300)} »; ${pressed}. Owner — before: ${subText(before)}. After: ${subText(sub)}, next payment ${sub.nextPayment ? `${sub.nextPayment.amount} DA (${sub.nextPayment.cycle}) on ${day(sub.nextPayment.at)}` : 'none'}. ${admSubText(desk)}. Row of the desk « ${rowText} ».`);
        if (!/Annuel/.test(rowText)) rec.note(`The row shows the yearly amount without naming the yearly cycle that is booked (not ruled by the specs): « ${rowText} ».`);
        rec.seen(`${noticeLine(notice)} ; ${mailLine(mail)}. Plan & facturation: « ${billing.slice(0, 500)} ».`);
        const undoAt = Date.now();
        const how = await ownerKeepsPlan(mp, request, shop);
        const kept = await until(() => subOf(request, shop.owner), (s) => s.nextPayment?.amount === 1900, { timeoutMs: 15_000 });
        const aUndo = await auditLine(request, sa, { workspaceId: shop.id, action: 'subscription.change_undone' }, undoAt);
        rec.seen(`The owner keeps their plan through ${how}: next payment ${kept.nextPayment ? `${kept.nextPayment.amount} DA (${kept.nextPayment.cycle})` : 'none'}. ${auditText(aUndo)}`);
        expect(sub.billingCycle, 'the running period stays monthly').toBe('monthly');
        expect(sameDay(sub.currentPeriodEnd, before.currentPeriodEnd), 'the period is not changed').toBe(true);
        expect(priceShown, 'the window shows the price of the renewal (19 000) once « Annuel » is chosen').toBe('19000');
        expect(sub.nextPayment?.amount, 'the renewal is yearly at the price of the plan').toBe(19000);
        expect(desk?.nextCycle, 'the desk shows the booked cycle').toBe('yearly');
        expect(rowText, 'the row of the desk shows « 19 000 DA » as the next payment').toMatch(daRe(19000));
        expect(notice, 'the owner is told in the app').not.toBeNull();
        expect(mail, 'the owner is told by e-mail').not.toBeNull();
        expect(toldText, 'with the amount as « 19 000 DA »').toMatch(daRe(19000));
        expect(saysDay(toldText, sub.currentPeriodEnd), `and its day (${day(sub.currentPeriodEnd)})`).toBe(true);
        expect(billing, 'Plan & facturation shows the booked amount').toMatch(amountRe(19000));
        expect(kept.nextPayment?.amount, 'the owner kept their plan: the next payment is 1 900 DA again').toBe(1900);
        expect(aUndo, 'the audit log has subscription.change_undone').not.toBeNull();
        expect(`${JSON.stringify(aUndo?.before)} ${JSON.stringify(aUndo?.after)}`, 'the line names the booked cycle').toContain('yearly');
      } finally {
        await cancelDialog(page).catch(() => undefined);
        const d = await admSub(request, sa, shop);
        if (d?.nextCycle && desk0) await adm(request, sa, 'PATCH', `/admin/subscriptions/${desk0.id}`, { cycle: 'monthly', reason: why('SUB-003', 'fin du cas, cycle mensuel remis') });
      }
    },
  );

  wfCase(
    {
      id: 'SUB-004',
      area: AREA,
      kind: 'workflow',
      title: 'A manual payment of the whole unpaid invoice (bank transfer): the invoice is paid, the shop is active again for a new period, the payment is listed and audited',
      factors: { screen: '/admin/subscriptions', role: 'finance', action: 'mark the invoice paid (dialog) — full amount', method: 'manual_transfer', merchant: 'Starter in dunning J0', global: 'no' },
      steps: [
        'A shop on Starter whose renewal invoice is unpaid (dunning J0)',
        'Finance admin › row (RELANCE J0) › Actions › « Marquer la facture payée (paiement manuel) »: bank transfer, reference, the amount left, date = 3 days ago, « Confirmer et réactiver »',
        'As the owner: Plan & facturation (banner, invoice, PDF)',
        'Read « Paiements manuels » (by reference, by the owner\'s e-mail, by period), the invoice in « Factures » and the audit log',
      ],
      expected:
        'The dialog names the invoice and its amount « 1 900 DA » and offers « Confirmer et réactiver ». After it: the invoice is `paid` by bank transfer, the subscription is `active` with a new period, the unpaid banner is gone for the owner and the invoice PDF opens. « Paiements manuels » lists one payment of 1 900 DA with its method, its reference and who recorded it; it is found by the reference and by the e-mail of the owner; its period is the day of the payment (3 days ago), not the day it was recorded. The audit log has `invoice.mark_paid` (amount, method, reference, reason).',
      spec: '04 §14 « Manual payment (D71) » + « Lists of the billing desk (QA 13/12) » (the period of « Paiements manuels » = `paidAt`) · 06 §10 Admin › Abonnements (manual payments: `q` on the reference, the invoice no., the workspace, the owner e-mail) · 03 §19 ADM-04 · 12 §26 Subscriptions & invoices · 13 AT-BIL-10 · 10 FL-20 F-5 · tester points 37 (Q6) and 38 (13/12: a settling payment showed « — » as its method)',
    },
    async ({ browser, request, rec }) => {
      const fin = await admin(request, 'finance');
      const shop = await shopIn(request, 'starter');
      const page = await adminPage(browser, fin);
      const before = await inDunning(request, shop);
      const inv = before.unpaidInvoice!;
      const ref = `QA-VIR-${tag().toUpperCase()}`;
      const mp = await userPage(browser, shop.owner);
      await openBilling(mp);
      const bannersBefore = await allBanners(mp);
      const started = Date.now();
      const row = await subRowOf(page, shop);
      const pillBefore = await text(row.locator('[data-pill]'), 40);
      await pick(page, row, 'Marquer la facture payée (paiement manuel)');
      const dlg = page.getByTestId('dlg-manual-payment');
      await shown(dlg);
      const title = await dialogText(page, 500);
      const prefilled = await value(dlg.locator('#mp-amount'));
      await dlg.locator('#mp-method').selectOption('manual_transfer');
      await dlg.locator('#mp-ref').fill(ref);
      await dlg.locator('#mp-amount').fill(String(inv.remaining));
      const paidDay = dayPlus(-3);
      await dlg.locator('#mp-date').fill(paidDay);
      const button = await text(page.getByTestId('dlg-manual-payment-submit'), 60);
      await rec.shot(page, 'manual-payment-dialog');
      const pressed = await submit(page, 'dlg-manual-payment-submit');
      const toastShown = await shown(page.getByText(/Paiement enregistré, facture payée/), 30_000);
      const sub = await until(() => subOf(request, shop.owner), (s) => s.status === 'active' && !s.unpaidInvoice, { timeoutMs: 30_000 });
      const pillAfter = await text(row.locator('[data-pill]'), 40);
      const paid = (await invoicesOf(request, shop.owner)).find((i) => i.number === inv.number);
      const pdf = paid ? await invoicePdf(request, shop.owner, paid) : null;
      await openBilling(mp);
      const bannersAfter = await allBanners(mp);
      const invRow = await textOf(mp, `[data-testid="invoice-row"][data-number="${inv.number}"]`, 300);
      await rec.shot(mp, 'owner-after-payment');
      const payments = await admPayments(request, sa, ref);
      const byMail = (await admPayments(request, sa, shop.owner.email)).filter((p) => p.reference === ref);
      const inPeriod = async (d: string) => ((await adm<{ reference: string | null }[]>(request, sa, 'GET', `/admin/payments?pageSize=100&q=${encodeURIComponent(ref)}&from=${d}&to=${d}`)).data ?? []).length;
      const period = { paidDay: await inPeriod(paidDay), today: await inPeriod(dayPlus(0)) };
      await openSubs(page, `?tab=payments&q=${encodeURIComponent(ref)}`);
      const list = await text(page.getByTestId('payments-list'), 500);
      await rec.shot(page, 'manual-payments-tab');
      const audit = await auditLine(request, sa, { workspaceId: shop.id, action: 'invoice.mark_paid' }, started);
      const sent = `notifications: ${notifText(await noticesSince(request, shop, started))}; e-mails: ${mailText(mailsOf(shop.owner.email, started))}`;
      rec.seen(`Before: ${subText(before)}; row pill « ${pillBefore} »; owner banners: ${bannersBefore}. Dialog « ${title.slice(0, 260)} »; amount prefilled « ${prefilled} »; button « ${button} »; ${pressed}; toast shown: ${toastShown}.`);
      rec.seen(`After: ${subText(sub)}; row pill « ${pillAfter} »; invoice ${paid ? `${paid.number} ${paid.status} by ${paid.method}, ${paid.amount} DA` : 'NOT FOUND'}; PDF ${pdf ? `${pdf.status} ${pdf.type} (${pdf.bytes} bytes)` : '—'}; owner banners: ${bannersAfter}; invoice row « ${invRow} ».`);
      rec.seen(`« Paiements manuels »: ${admPayText(payments)}; on screen « ${list.slice(0, 300)} ». Found by the owner's e-mail: ${byMail.length}. Payment dated ${paidDay}, recorded today — listed with the period ${paidDay}: ${period.paidDay}; with the period of today: ${period.today}. ${auditText(audit)}`);
      rec.note(`What the owner was sent after the manual payment (not ruled by the specs): ${sent}.`);
      expect(pillBefore, 'the row is in dunning before the payment').toMatch(/RELANCE J0/);
      expect(title, 'the dialog names the invoice').toContain(inv.number);
      expect(title, 'and its amount as « 1 900 DA »').toMatch(daRe(inv.remaining));
      expect(button, 'the full amount offers « Confirmer et réactiver »').toBe('Confirmer et réactiver');
      expect(`${paid?.status}/${paid?.method}`, 'the invoice is paid by bank transfer').toBe('paid/manual_transfer');
      expect(sub.status, 'the shop is active again').toBe('active');
      expect(daysBetween(before.currentPeriodEnd, sub.currentPeriodEnd), 'a new period is given').toBeGreaterThan(25);
      expect(pillAfter, 'the row is ACTIF').toMatch(/ACTIF/);
      expect(bannersAfter, 'the unpaid banner is gone for the owner').not.toMatch(/dunning/);
      expect(pdf?.isPdf, 'the invoice PDF opens').toBe(true);
      expect(payments.map((p) => `${p.amount}/${p.method}/${p.reference}`), 'one manual payment is listed with its reference').toEqual([`${inv.remaining}/manual_transfer/${ref}`]);
      expect(list, 'the tab shows the reference').toContain(ref);
      expect(list, 'the tab names the method, never « — »').toMatch(/Virement/i);
      expect(byMail.length, '« Paiements manuels » finds the payment by the e-mail of the owner').toBe(1);
      expect(`${period.paidDay}/${period.today}`, 'the period filters on the day of the payment, not on the day it was recorded').toBe('1/0');
      expect(saysListDay(list, `${paidDay}T12:00:00Z`), `the tab shows the day of the payment (${paidDay})`).toBe(true);
      expect(audit, 'the payment is in the audit log (invoice.mark_paid)').not.toBeNull();
      expect(`${audit?.reason ?? ''} ${JSON.stringify(audit?.after ?? {})}`, 'with the reference of the payment').toContain(ref);
      expect(audit?.actor.role, 'under the finance admin').toBe('finance');
    },
  );

  wfCase(
    {
      id: 'SUB-005',
      area: AREA,
      kind: 'workflow',
      title: 'A partial manual payment leaves the invoice unpaid with the amount left; the reminder sent again states that amount; more than what is left is refused; the rest reactivates the shop',
      factors: { screen: '/admin/subscriptions', role: 'finance', action: 'partial payment › resend the reminder › over-payment › the rest', method: 'manual_ccp', merchant: 'Starter in dunning J0', global: 'no' },
      steps: [
        'A shop on Starter in dunning J0 (invoice of 1 900 DA unpaid)',
        'Finance admin › « Marquer la facture payée »: CCP, half of the amount, « Enregistrer le paiement partiel »',
        'As the owner: what is left to pay',
        'Row › Actions › « Renvoyer la relance » with a reason; read the e-mail and the notification',
        'Dialog again with more than what is left; then the exact rest',
      ],
      expected:
        'Half the amount ⇒ recorded and said in words with what is left (« Paiement partiel enregistré, reste 950 DA : facture toujours impayée. »), the invoice stays unpaid and the shop stays in dunning; the owner sees what is left. The window, its note and its message show no error code (INVOICE_PARTIAL_PAYMENT, VALIDATION_ERROR). The reminder sent again states the amount LEFT (950 DA), not the full invoice. An amount above what is left is refused — the window names the maximum (« Maximum 950 DA : c\'est le reste à payer. ») and does not send it, the API answers `422 VALIDATION_ERROR` on `amount` — and nothing is recorded. The exact rest ⇒ invoice paid and shop active again. Two payments are listed for the invoice; each recording is audited.',
      spec: '04 §14 « Manual payment (D71) » + « Renewal invoice » (reminders state the amount left) + « Debt guards » · 11 §12.2 INVOICE_PARTIAL_PAYMENT (text of the warning, without its code) · 12 §26 Subscriptions & invoices · brief 00 « honest texts » · 12 §26 Subscriptions & invoices (texts 22/12: no error code in the windows) · tester point 40 (07/12; corrected 22/12 — the Figma note of ADM-05 that carried both codes loses, docs/audit/figma-text-fixes.md) and Part 2 row 8 (« Renvoyer la relance ») · the maximum named under « Montant »: correction of 14/12 (tester point 38)',
    },
    async ({ browser, request, rec }) => {
      const fin = await admin(request, 'finance');
      const shop = await shopIn(request, 'starter');
      const page = await adminPage(browser, fin);
      const before = await inDunning(request, shop);
      const inv = before.unpaidInvoice!;
      const part = Math.floor(inv.remaining / 2);
      const left = inv.remaining - part;
      const ref = `QA-CCP-${tag().toUpperCase()}`;
      const started = Date.now();
      const row = await subRowOf(page, shop);
      await pick(page, row, 'Marquer la facture payée (paiement manuel)');
      const dlg = page.getByTestId('dlg-manual-payment');
      await shown(dlg);
      await dlg.locator('#mp-method').selectOption('manual_ccp');
      await dlg.locator('#mp-ref').fill(`${ref}-1`);
      await dlg.locator('#mp-amount').fill(String(part));
      const hint = await dialogText(page, 1800);
      const button = await text(page.getByTestId('dlg-manual-payment-submit'), 60);
      await rec.shot(page, 'partial-payment-dialog');
      const pressed = await submit(page, 'dlg-manual-payment-submit');
      const toastShown = await shown(page.getByText(/Paiement partiel enregistré, reste/), 30_000);
      const toast = await toasts(page);
      const sub1 = await until(() => subOf(request, shop.owner), (s) => s.unpaidInvoice?.remaining === left, { timeoutMs: 20_000 });
      const pill1 = await text(row.locator('[data-pill]'), 40);
      const mp = await userPage(browser, shop.owner);
      await openBilling(mp);
      const ownerSees = `${await allBanners(mp)} | ${await textOf(mp, `[data-testid="invoice-row"][data-number="${inv.number}"]`, 300)}`;
      await rec.shot(mp, 'owner-amount-left');
      rec.seen(`Invoice ${inv.number}: ${inv.remaining} DA left. Partial ${part} DA: button « ${button} »; dialog « ${hint.slice(0, 260)} »; ${pressed}; toast shown: ${toastShown} « ${toast} ». After: ${subText(sub1)}; row pill « ${pill1} ». The owner sees « ${ownerSees.slice(0, 400)} ».`);
      // the reminder again
      const resendAt = Date.now();
      await pick(page, await subRowOf(page, shop), 'Renvoyer la relance');
      const rdlg = page.getByTestId('dlg-sub-resend_dunning');
      await shown(rdlg);
      const rNote = await dialogText(page, 400);
      await reason(rdlg, why('SUB-005', 'relance après versement partiel'));
      const rPressed = await submit(page, 'dlg-sub-resend_dunning-submit');
      const rToast = await shown(page.getByText('Relance renvoyée.'), 30_000);
      // the reminder of the set-up (full amount) was written a few seconds before: only a mail written after the gesture counts
      const reminder = await until(async () => mailsOf(shop.owner.email, resendAt).filter((m) => Date.parse(m.at) >= resendAt && `${m.subject} ${m.text ?? ''}`.includes(inv.number)).map((m) => ({ ...m, text: m.text ?? '' })).pop() ?? null, (m) => !!m, { timeoutMs: 20_000 });
      const rNotice = await noticeSaying(request, shop, resendAt, /./);
      const reminderText = `${reminder?.subject ?? ''} ${reminder?.text ?? ''} ${rNotice?.title ?? ''} ${rNotice?.body ?? ''}`;
      rec.seen(`« Renvoyer la relance »: dialog « ${rNote.slice(0, 200)} »; ${rPressed}; toast shown: ${rToast}. ${mailLine(reminder)} ; ${noticeLine(rNotice)}.`);
      // more than what is left
      const over = await adm(request, fin, 'POST', `/admin/invoices/${inv.id}/mark-paid`, { method: 'manual_ccp', reference: `${ref}-X`, amount: left + 500, paidAt: new Date().toISOString(), reason: why('SUB-005', 'montant supérieur au reste') });
      await pick(page, await subRowOf(page, shop), 'Marquer la facture payée (paiement manuel)');
      await shown(dlg);
      await dlg.locator('#mp-ref').fill(`${ref}-X`);
      await dlg.locator('#mp-amount').fill(String(left + 500));
      const overUi = { text: await dialogText(page, 1800), submit: (await page.getByTestId('dlg-manual-payment-submit').isDisabled()) ? 'greyed' : 'enabled' };
      await rec.shot(page, 'over-payment-dialog');
      await cancelDialog(page);
      const sub2 = await subOf(request, shop.owner);
      // the rest
      const rest = await adm(request, fin, 'POST', `/admin/invoices/${inv.id}/mark-paid`, { method: 'manual_ccp', reference: `${ref}-2`, amount: left, paidAt: new Date().toISOString(), reason: why('SUB-005', 'solde du versement CCP') });
      const sub3 = await until(() => subOf(request, shop.owner), (s) => s.status === 'active', { timeoutMs: 30_000 });
      const payments = await admPayments(request, sa, ref);
      const audits = (await auditOf(request, sa, { workspaceId: shop.id, action: 'invoice.mark_paid' })).filter((r) => r.target.id === inv.id && Date.parse(r.at) >= started);
      rec.seen(`More than what is left (${left + 500} DA) — API: ${told(over)}; dialog: submit ${overUi.submit}, « ${overUi.text.slice(0, 240)} »; shop still ${sub2.status}, left ${sub2.unpaidInvoice?.remaining} DA.`);
      rec.seen(`The rest (${left} DA): ${told(rest)}; data ${JSON.stringify({ remaining: rest.data?.remaining, reactivated: rest.data?.reactivated })}. Shop: ${subText(sub3)}. « Paiements manuels »: ${admPayText(payments)}. Audit lines invoice.mark_paid: ${audits.length}.`);
      const windowTexts = [honest('manual payment window (partial amount)', hint), honest('message after the partial payment', toast), honest('manual payment window (more than what is left)', overUi.text), honest('« Renvoyer la relance » window', rNote)];
      rec.seen(`Texts — ${windowTexts.map((x) => x.line).join(' ; ')}.`);
      expect(overUi.text, `the window names the maximum (${left} DA) when the amount is above what is left`).toMatch(daRe(left));
      expect(button, 'a partial amount offers « Enregistrer le paiement partiel »').toBe('Enregistrer le paiement partiel');
      expect(toast, 'the toast gives what is left as « 950 DA »').toMatch(daRe(left));
      expect(toast, 'in the words of the catalogue (11 §12.2)').toMatch(/Paiement partiel enregistré, reste .* : facture toujours impayée\./);
      expect(hint, 'the note of the window says both rules in words').toMatch(/la facture reste impayée jusqu.au paiement du reste[\s\S]*supérieur au reste à payer est refusé/i);
      expect(`${sub1.status}/${sub1.unpaidInvoice?.remaining}`, 'the invoice stays unpaid with the amount left, the shop stays in dunning').toBe(`dunning/${left}`);
      expect(ownerSees, 'the owner sees what is left to pay').toMatch(amountRe(left));
      expect(reminder, 'the reminder is sent again by e-mail').not.toBeNull();
      expect(reminderText, 'the reminder states the amount LEFT').toMatch(daRe(left));
      expect(reminderText, 'not the full amount of the invoice').not.toMatch(daRe(inv.remaining));
      expect(`${over.status} ${over.code} ${over.fields?.amount}`, 'more than what is left is refused on the amount').toBe('422 VALIDATION_ERROR validation.range');
      expect(overUi.submit, 'the dialog does not let it be sent').toBe('greyed');
      expect(sub2.unpaidInvoice?.remaining, 'nothing was recorded by the refused amount').toBe(left);
      expect(`${rest.status}/${rest.data?.remaining}/${rest.data?.reactivated}`, 'the rest pays the invoice and reactivates').toBe('200/0/true');
      expect(sub3.status, 'the shop is active again').toBe('active');
      expect(payments.map((p) => p.amount).sort((x, y) => x - y), 'two payments are listed for the invoice').toEqual([part, left].sort((x, y) => x - y));
      expect(audits.length, 'each recording is audited').toBe(2);
      expect(windowTexts.flatMap((x) => x.raw), 'no error code in the manual payment window, its note or its message').toEqual([]);
    },
  );

  wfCase(
    {
      id: 'SUB-006',
      area: AREA,
      kind: 'workflow',
      title: 'The same manual payment recorded twice gives one payment and one new period: a replay with the same key returns the first answer, a second recording is refused',
      factors: { screen: '/admin/subscriptions (API of the dialog)', role: 'finance', action: 'mark paid ×2 — same Idempotency-Key, same key with another amount, no key', merchant: 'Starter in dunning J0', global: 'no' },
      steps: [
        'A shop on Starter in dunning J0',
        'Record the full amount with an Idempotency-Key (as the dialog does)',
        'Send the same request again with the same key (double click, retry after a timeout)',
        'Send the same key with another amount; then the same payment with no key (second tab)',
        'Read « Paiements manuels », the period of the shop and the audit log',
      ],
      expected:
        'First recording ⇒ invoice paid, shop active. The replay with the same key returns the stored answer (same payment id) with `Idempotent-Replayed: true`. The same key with a different body ⇒ `422 IDEMPOTENCY_MISMATCH`. A new recording on the invoice now paid is refused. In the end there is exactly one manual payment, one new period and one audit line.',
      spec: 'implementation/api-contract.md §1.7 (22/12: the manual payment honours the key it is sent — replay ⇒ stored answer + `Idempotent-Replayed`; other body ⇒ IDEMPOTENCY_MISMATCH) · 04 §14 « Manual payment (D71) » (a recording on a paid invoice ⇒ 409 CONFLICT) · CLAUDE.md rule 3',
    },
    async ({ request, rec }) => {
      const fin = await admin(request, 'finance');
      const shop = await shopIn(request, 'starter');
      const before = await inDunning(request, shop);
      const inv = before.unpaidInvoice!;
      const ref = `QA-DBL-${tag().toUpperCase()}`;
      const key = randomUUID();
      const body = { method: 'manual_cash', reference: ref, amount: inv.remaining, paidAt: new Date().toISOString(), reason: why('SUB-006', 'paiement en agence') };
      const started = Date.now();
      const first = await adm(request, fin, 'POST', `/admin/invoices/${inv.id}/mark-paid`, body, { key });
      const sub1 = await until(() => subOf(request, shop.owner), (s) => s.status === 'active', { timeoutMs: 30_000 });
      const replay = await adm(request, fin, 'POST', `/admin/invoices/${inv.id}/mark-paid`, body, { key });
      const other = await adm(request, fin, 'POST', `/admin/invoices/${inv.id}/mark-paid`, { ...body, amount: inv.remaining - 100 }, { key });
      const again = await adm(request, fin, 'POST', `/admin/invoices/${inv.id}/mark-paid`, body);
      const sub2 = await subOf(request, shop.owner);
      const payments = await admPayments(request, sa, ref);
      const audits = (await auditOf(request, sa, { workspaceId: shop.id, action: 'invoice.mark_paid' })).filter((r) => r.target.id === inv.id && Date.parse(r.at) >= started);
      rec.seen(`First recording (key K): ${told(first)}, payment ${first.data?.paymentId}. Shop: ${subText(sub1)}.`);
      rec.seen(`Same key, same body: ${told(replay)}, payment ${replay.data?.paymentId}. Same key, other amount: ${told(other)}. No key, same payment: ${told(again)}${again.details ? ` details ${JSON.stringify(again.details)}` : ''}.`);
      rec.seen(`In the end — « Paiements manuels » for ${ref}: ${admPayText(payments)}; period of the shop ${day(sub1.currentPeriodEnd)} → ${day(sub2.currentPeriodEnd)}; audit lines invoice.mark_paid: ${audits.length}.`);
      expect(first.status, 'the first recording is accepted').toBe(200);
      expect(payments.length, 'exactly one manual payment exists').toBe(1);
      expect(sameDay(sub1.currentPeriodEnd, sub2.currentPeriodEnd), 'one new period only is given').toBe(true);
      expect(audits.length, 'one audit line only').toBe(1);
      expect(again.status, 'a second recording on the paid invoice is refused').toBeGreaterThanOrEqual(400);
      expect(`${replay.status}/${replay.replayed}/${replay.data?.paymentId}`, 'the replay returns the stored answer with Idempotent-Replayed').toBe(`200/true/${first.data?.paymentId}`);
      expect(`${other.status} ${other.code}`, 'the same key with another body ⇒ IDEMPOTENCY_MISMATCH').toBe('422 IDEMPOTENCY_MISMATCH');
    },
  );

  wfCase(
    {
      id: 'SUB-007',
      area: AREA,
      kind: 'workflow',
      title: '« Résilier à la fin de période » by the platform: a reason is asked, the owner is told (plan, date), keeps full access until then and may keep their plan',
      factors: { screen: '/admin/subscriptions', role: 'super_admin', action: 'cancel at period end (dialog)', reason: 'missing, then given', merchant: 'Starter monthly; the owner undoes the cancellation', global: 'no' },
      steps: [
        'A shop on Starter monthly',
        'Super admin › row › Actions › « Résilier à la fin de période »: confirm without a reason, then with one',
        'As the owner: Plan & facturation, limits, notification, e-mail',
        'Read the row and its menu; the owner keeps their plan; read the audit log',
      ],
      expected:
        'A reason is asked. After it: « Résiliation programmée en fin de période. »; the shop stays active on Starter with its limits until the end of the period, no next payment is due, and the owner is told in the app and by e-mail with the plan and the date. The row says when it ends and no longer offers the cancellation. The owner may keep their plan: the cancellation is removed and the audit log has `subscription.cancel_undone`; the platform\'s cancellation is audited with its reason.',
      spec: '04 §14 « Platform gestures on a subscription » (cancellation at period end: told with plan and date; Undo, audit `subscription.cancel_undone`) · 03 §19 ADM-04 · 11 ADMIN_REASON_REQUIRED · tester points 32 and 38 (13/12: the owner was not told; the row still read « ACTIF · 1 710 DA »)',
    },
    async ({ browser, request, rec }) => {
      const shop = await shopIn(request, 'starter');
      const page = await adminPage(browser, sa);
      const desk0 = await admSub(request, sa, shop);
      try {
        const before = await subOf(request, shop.owner);
        const started = Date.now();
        const row = await subRowOf(page, shop);
        await pick(page, row, 'Résilier à la fin de période');
        const dlg = page.getByTestId('dlg-sub-cancel');
        await shown(dlg);
        const note = await dialogText(page, 600);
        const noReason = await submit(page, 'dlg-sub-cancel-submit');
        const afterNoReason = { alerts: await dialogAlerts(page), cancelled: (await subOf(request, shop.owner)).cancelAtPeriodEnd };
        const api = await adm(request, sa, 'POST', `/admin/subscriptions/${desk0!.id}/cancel`, { reason: 'court' });
        await reason(dlg, why('SUB-007', 'résiliation demandée par téléphone'));
        await rec.shot(page, 'cancel-dialog');
        const pressed = await submit(page, 'dlg-sub-cancel-submit');
        const toastShown = await shown(page.getByText('Résiliation programmée en fin de période.'), 30_000);
        const sub = await until(() => subOf(request, shop.owner), (s) => s.cancelAtPeriodEnd, { timeoutMs: 20_000 });
        const notice = await noticeSaying(request, shop, started, /Starter/);
        const mail = await mailAbout(shop.owner.email, started, /Starter/);
        const mp = await userPage(browser, shop.owner);
        await openBilling(mp);
        const billing = await mainText(mp, 1200);
        await rec.shot(mp, 'owner-cancel-booked');
        const row2 = await subRowOf(page, shop);
        const rowText = await text(row2, 400);
        const menu = await openMenu(page, row2);
        await closeMenu(page);
        const aCancel = await auditLine(request, sa, { workspaceId: shop.id }, started, (r) => (r.reason ?? '').includes('SUB-007'));
        const toldText = `${notice?.title ?? ''} ${notice?.body ?? ''} ${mail?.subject ?? ''} ${mail?.text ?? ''}`;
        rec.seen(`Dialog « ${note.slice(0, 260)} ». Without a reason: ${noReason}; alerts « ${afterNoReason.alerts} »; cancelled: ${afterNoReason.cancelled}. API with a 5-letter reason: ${told(api)}. With a reason: ${pressed}; toast shown: ${toastShown}.`);
        rec.seen(`Owner: ${subText(sub)}; limits pages ${sub.plan.limits.maxPages}; next payment ${sub.nextPayment ? `${sub.nextPayment.amount} DA` : 'none'}. ${noticeLine(notice)} ; ${mailLine(mail)}. Plan & facturation: « ${billing.slice(0, 400)} ».`);
        rec.seen(`Row « ${rowText} »; menu: ${menuText(menu)}. ${auditText(aCancel)}`);
        const undoAt = Date.now();
        const how = await ownerKeepsPlan(mp, request, shop);
        const kept = await subOf(request, shop.owner);
        const aUndo = await auditLine(request, sa, { workspaceId: shop.id, action: 'subscription.cancel_undone' }, undoAt);
        rec.seen(`The owner keeps their plan through ${how}: ${subText(kept)}. ${auditText(aUndo)}`);
        expect(afterNoReason.cancelled, 'nothing is cancelled without a reason').toBe(false);
        expect(api.code, 'a reason under 10 characters ⇒ ADMIN_REASON_REQUIRED').toBe('ADMIN_REASON_REQUIRED');
        expect(`${sub.plan.slug}/${sub.status}/${sub.cancelAtPeriodEnd}`, 'the shop stays active on its plan, cancelled at the end').toBe('starter/active/true');
        expect(sub.plan.limits.maxPages, 'the limits of the paid plan still apply').toBe(before.plan.limits.maxPages);
        expect(sameDay(sub.currentPeriodEnd, before.currentPeriodEnd), 'the paid period is kept').toBe(true);
        expect(sub.nextPayment, 'no next payment is due').toBeNull();
        expect(notice, 'the owner is told in the app').not.toBeNull();
        expect(mail, 'the owner is told by e-mail').not.toBeNull();
        expect(saysDay(toldText, sub.currentPeriodEnd), `the notice gives the date (${day(sub.currentPeriodEnd)})`).toBe(true);
        expect(saysDay(billing, sub.currentPeriodEnd), 'Plan & facturation says when the plan ends').toBe(true);
        expect(saysListDay(rowText, sub.currentPeriodEnd), `the row says when the plan ends (${day(sub.currentPeriodEnd)})`).toBe(true);
        expect(rowText, 'the row no longer announces a payment of 1 900 DA').not.toMatch(daRe(1900));
        expect(menu.filter((i) => i.name === 'Résilier à la fin de période' && !i.disabled).length, 'the cancellation is no longer offered').toBe(0);
        expect(aCancel, 'the cancellation is in the audit log with its reason').not.toBeNull();
        expect(kept.cancelAtPeriodEnd, 'the owner kept their plan').toBe(false);
        expect(kept.nextPayment?.amount, 'the next payment is due again').toBe(1900);
        expect(aUndo, 'the audit log has subscription.cancel_undone').not.toBeNull();
      } finally {
        await cancelDialog(page).catch(() => undefined);
        if ((await subOf(request, shop.owner)).cancelAtPeriodEnd) await hit(request, shop.owner, 'DELETE', '/billing/cancel');
      }
    },
  );

  wfCase(
    {
      id: 'SUB-008',
      area: AREA,
      kind: 'workflow',
      title: '« Résilier immédiatement »: the shop is on Free at once, is told so (never « Plan expiré »), its credits are closed by one line, nothing is refunded',
      factors: { screen: '/admin/subscriptions', role: 'super_admin', action: 'cancel now (dialog)', merchant: 'Starter monthly, paid by card', global: 'no' },
      steps: [
        'A shop on Starter monthly',
        'Super admin › row › Actions › « Résilier immédiatement », reason, « Résilier maintenant »',
        'As the owner: Plan & facturation, credits and their ledger, invoices, notification, e-mail',
        'Read the row of the ended subscription and the audit log',
      ],
      expected:
        'The shop is on the Free plan at once (never read-only, nothing deleted). The owner is told in the app and by e-mail that the platform stopped the plan — the notice is not « Plan expiré ». The credits left on Starter are closed by one ledger line and the month of Free is given. No invoice is refunded automatically. The ended subscription shows today as its end, not the end of the paid period. The action is audited with its reason.',
      spec: '04 §14 « Platform gestures on a subscription » (« Résilier maintenant » told, never « Plan expiré »; credits closed by one line) + « Plan changed by the platform » (no automatic refund) · 02 §5 (never read-only) · 03 §19 ADM-04',
    },
    async ({ browser, request, rec }) => {
      const shop = await shopIn(request, 'starter');
      const page = await adminPage(browser, sa);
      const before = await subOf(request, shop.owner);
      const credBefore = await creditsOf(request, shop.owner);
      const started = Date.now();
      const row = await subRowOf(page, shop);
      await pick(page, row, 'Résilier immédiatement');
      const dlg = page.getByTestId('dlg-sub-cancel_now');
      await shown(dlg);
      const note = await dialogText(page, 600);
      await reason(dlg, why('SUB-008', 'arrêt immédiat demandé'));
      await rec.shot(page, 'cancel-now-dialog');
      const pressed = await submit(page, 'dlg-sub-cancel_now-submit');
      const toastShown = await shown(page.getByText('Abonnement résilié.'), 30_000);
      const sub = await until(() => subOf(request, shop.owner), (s) => s.plan.slug === 'free', { timeoutMs: 30_000 });
      const cred = await creditsOf(request, shop.owner);
      const ledger = await admLedger(request, sa, shop);
      const closing = ledger.filter((r) => Date.parse(r.at) >= started && (r.reason ?? '').startsWith('plan_change:'));
      const invs = await invoicesOf(request, shop.owner);
      const notice = await noticeSaying(request, shop, started, /./);
      const notices = await noticesSince(request, shop, started);
      const mail = await mailAbout(shop.owner.email, started, /./, 20_000);
      const mails = mailsOf(shop.owner.email, started);
      const mp = await userPage(browser, shop.owner);
      await openBilling(mp);
      const banners = await allBanners(mp);
      const billing = await mainText(mp, 900);
      await rec.shot(mp, 'owner-after-cancel-now');
      const ended = (await admSubs(request, sa, `q=${encodeURIComponent(shop.owner.email)}`)).find((s) => s.plan.slug === 'starter');
      const audit = await auditLine(request, sa, { workspaceId: shop.id }, started, (r) => (r.reason ?? '').includes('SUB-008'));
      const toldText = `${notices.map((x) => `${x.title} ${x.body}`).join(' ')} ${mails.map((m) => `${m.subject} ${m.text ?? ''}`).join(' ')}`;
      rec.seen(`Dialog « ${note.slice(0, 260)} »; ${pressed}; toast shown: ${toastShown}. Shop — before: ${subText(before)}; ${credText(credBefore)}. After: ${subText(sub)}; ${credText(cred)}.`);
      rec.seen(`Credit lines since (platform view): ${admLedText(ledger, started)}. Invoices: ${invText(invs.slice(0, 4))}.`);
      rec.seen(`${noticeLine(notice)} ; ${mailLine(mail)}. All sent: ${notifText(notices)} ; ${mailText(mails)}. Owner banners: ${banners}. Plan & facturation: « ${billing.slice(0, 300)} ».`);
      rec.seen(`Ended subscription on the desk: ${ended ? `${ended.status}, ended ${ended.endedAt ? day(ended.endedAt) : '—'} (paid period ended ${day(before.currentPeriodEnd)})` : 'not listed'}. ${auditText(audit)}`);
      if (/expir/i.test(banners)) rec.note(`The owner's page shows an « expiré » banner after a cancellation by the platform: ${banners}.`);
      expect(`${sub.plan.slug}/${sub.status}`, 'the shop is on Free at once').toBe('free/active');
      expect(notices.length, 'the owner is told in the app').toBeGreaterThan(0);
      expect(mails.length, 'the owner is told by e-mail').toBeGreaterThan(0);
      expect(toldText, 'the notice is never « Plan expiré »').not.toMatch(/Plan expiré/i);
      expect(closing.length, 'the credits of the plan are closed by ONE line').toBe(1);
      expect(closing[0]?.reason, 'the line names the plan that ends').toBe('plan_change:starter');
      expect(cred.plan.limit, 'the month of the Free plan is given').toBe(sub.plan.limits.monthlyCredits);
      expect(invs.filter((i) => i.status === 'refunded').length, 'nothing is refunded automatically').toBe(0);
      expect(invs.filter((i) => i.status === 'upcoming' || i.status === 'unpaid').length, 'no invoice stays to pay').toBe(0);
      expect(ended?.endedAt ? sameDay(ended.endedAt, Date.now()) : false, 'the ended subscription ended today').toBe(true);
      expect(audit, 'the action is in the audit log with its reason').not.toBeNull();
    },
  );

  wfCase(
    {
      id: 'SUB-009',
      area: AREA,
      kind: 'workflow',
      title: '« Prolonger » a trial by 7 days: the owner is told the new end; on a Free shop the extension is refused (PLAN_IS_FREE)',
      factors: { screen: '/admin/subscriptions', role: 'super_admin', action: 'extend +7 d (dialog) · extend refused', merchant: 'shop in trial · shop on Free', global: 'no' },
      steps: [
        'A shop in its trial; another shop on the Free plan',
        'Super admin › row of the trial shop › Actions › « Prolonger la période » +7 j with a reason',
        'As the owner: end of trial, notification, e-mail',
        'Row of the Free shop (Plan › Gratuit): read the menu, ask the extension to the API',
      ],
      expected:
        'The trial ends 7 days later (trial end and period end); the owner is told in the app and by e-mail with the new date (day of Africa/Algiers); the extension is audited with its reason. On a Free shop there is nothing to extend: the API answers `422 PLAN_IS_FREE` and the shop is unchanged.',
      spec: '04 §14 « Renewal invoice » (« Prolonger », Espaces and Abonnements, one rule: notice to the Owner, Free refused) · 03 « BIL · ADM » UX-083 · 03 §15 `subscription.trial_extended` · 06 « Recette of 22–24/11 » (`extend`: 422 `PLAN_IS_FREE` on a Free-plan workspace)',
    },
    async ({ browser, request, rec }) => {
      const trial = await shopIn(request, 'trial');
      const free = await shopIn(request, 'free', { not: [trial] });
      const page = await adminPage(browser, sa);
      const before = await subOf(request, trial.owner);
      const started = Date.now();
      const row = await subRowOf(page, trial);
      const menu = await pick(page, row, /Prolonger la période/);
      const dlg = page.getByTestId('dlg-sub-extend');
      await shown(dlg);
      const note = await dialogText(page, 400);
      await dlg.locator('input[name="extendDays"]').nth(1).check(); // +7 j
      await reason(dlg, why('SUB-009', 'essai prolongé, démonstration reportée'));
      await rec.shot(page, 'extend-dialog');
      const pressed = await submit(page, 'dlg-sub-extend-submit');
      const toastShown = await shown(page.getByText('Période prolongée.'), 30_000);
      const sub = await until(() => subOf(request, trial.owner), (s) => daysBetween(before.trialEndsAt!, s.trialEndsAt!) === 7, { timeoutMs: 20_000 });
      const notice = await noticeSaying(request, trial, started, /./);
      const mail = await mailAbout(trial.owner.email, started, /./, 20_000);
      const audit = await auditLine(request, sa, { workspaceId: trial.id }, started, (r) => (r.reason ?? '').includes('SUB-009'));
      const mp = await userPage(browser, trial.owner);
      await openBilling(mp);
      const billing = await mainText(mp, 700);
      const toldText = `${notice?.title ?? ''} ${notice?.body ?? ''} ${mail?.subject ?? ''} ${mail?.text ?? ''}`;
      rec.seen(`Trial shop — menu: ${menuText(menu)}; dialog « ${note.slice(0, 200)} »; ${pressed}; toast shown: ${toastShown}. Trial end ${day(before.trialEndsAt)} → ${day(sub.trialEndsAt)}; period end ${day(before.currentPeriodEnd)} → ${day(sub.currentPeriodEnd)}.`);
      rec.seen(`${noticeLine(notice)} ; ${mailLine(mail)}. Plan & facturation: « ${billing.slice(0, 300)} ». ${auditText(audit)}`);
      // the Free shop
      const fBefore = await subOf(request, free.owner);
      const fDesk = (await admSubs(request, sa, `planSlug=free&q=${encodeURIComponent(free.owner.email)}`))[0] ?? null;
      const fRow = await subRowOf(page, free, '&planSlug=free');
      const fMenu = await openMenu(page, fRow);
      const fMenuAll = await text(page.getByRole('menu'), 500);
      await rec.shot(page, 'free-row-menu');
      await closeMenu(page);
      const api = fDesk ? await adm(request, sa, 'PATCH', `/admin/subscriptions/${fDesk.id}`, { extendDays: 7, reason: why('SUB-009', 'prolongation demandée sur le plan gratuit') }) : null;
      const fAfter = await subOf(request, free.owner);
      rec.seen(`Free shop — ${admSubText(fDesk)}; menu: ${menuText(fMenu)} — « ${fMenuAll.slice(0, 260)} ». Extension by the API: ${api ? told(api) : 'no row found under Plan › Gratuit'}. Period end ${day(fBefore.currentPeriodEnd)} → ${day(fAfter.currentPeriodEnd)}.`);
      if (!fMenu.find((i) => /Prolonger/.test(i.name))?.disabled) rec.note('« Prolonger » is not greyed in the row menu of a Free shop on « Abonnements » (UX-083 rules the greyed item for Espaces; the rule « Free refused » is the same for both screens).');
      expect(daysBetween(before.trialEndsAt!, sub.trialEndsAt!), 'the trial ends 7 days later').toBe(7);
      expect(daysBetween(before.currentPeriodEnd, sub.currentPeriodEnd), 'so does the period').toBe(7);
      expect(sub.status, 'the shop is still in its trial').toBe('trial');
      expect(notice, 'the owner is told in the app').not.toBeNull();
      expect(mail, 'the owner is told by e-mail').not.toBeNull();
      expect(saysDay(toldText, sub.trialEndsAt!), `with the new end (${day(sub.trialEndsAt)})`).toBe(true);
      expect(audit, 'the extension is in the audit log with its reason').not.toBeNull();
      expect(`${api?.status} ${api?.code}`, 'a Free shop cannot be extended').toBe('422 PLAN_IS_FREE');
      expect(sameDay(fBefore.currentPeriodEnd, fAfter.currentPeriodEnd), 'the Free shop is unchanged').toBe(true);
    },
  );

  wfCase(
    {
      id: 'SUB-010',
      area: AREA,
      kind: 'workflow',
      title: '« Prolonger » a shop in dunning by 3 days: its invoice is due later and « à venir » again, the shop is active, the reminders restart from the new date',
      factors: { screen: '/admin/subscriptions', role: 'finance', action: 'extend +3 d (dialog)', merchant: 'Starter in dunning J0', global: 'no' },
      steps: [
        'A shop on Starter in dunning J0 (invoice unpaid)',
        'Finance admin › row › Actions › « Prolonger la période » +3 j with a reason',
        'As the owner: Plan & facturation (banner, invoice), notification, e-mail',
        'Read the row and the invoice on the desk',
      ],
      expected:
        'The end of the period moves 3 days later. The renewal invoice is `upcoming` again with its due date at the new end, the dunning stage is cleared and the shop is `active` (row ACTIF, no unpaid banner for the owner). The owner is told in the app and by e-mail with the new date. Finance may do it from « Abonnements ». The extension is audited.',
      spec: '04 §14 « Renewal invoice (02/12) » (« Prolonger » moves the due date, back to `upcoming`, clears `dunningStage`, shop in dunning active again) · 03 §29 PRL-01 (finance: subscriptions)',
    },
    async ({ browser, request, rec }) => {
      const fin = await admin(request, 'finance');
      const shop = await shopIn(request, 'starter');
      const page = await adminPage(browser, fin);
      const before = await inDunning(request, shop);
      const inv = before.unpaidInvoice!;
      const started = Date.now();
      const row = await subRowOf(page, shop);
      const pillBefore = await text(row.locator('[data-pill]'), 40);
      await pick(page, row, /Prolonger la période/);
      const dlg = page.getByTestId('dlg-sub-extend');
      await shown(dlg);
      await dlg.locator('input[name="extendDays"]').nth(0).check(); // +3 j
      await reason(dlg, why('SUB-010', 'délai accordé pour le virement'));
      const pressed = await submit(page, 'dlg-sub-extend-submit');
      const toastShown = await shown(page.getByText('Période prolongée.'), 30_000);
      const sub = await until(() => subOf(request, shop.owner), (s) => s.status === 'active', { timeoutMs: 20_000 });
      const invAfter = (await admInvoices(request, sa, shop)).find((i) => i.number === inv.number) ?? null;
      const mine = (await invoicesOf(request, shop.owner)).find((i) => i.number === inv.number) ?? null;
      const pillAfter = await text((await subRowOf(page, shop)).locator('[data-pill]'), 40);
      const mp = await userPage(browser, shop.owner);
      await openBilling(mp);
      const banners = await allBanners(mp);
      await rec.shot(mp, 'owner-after-extension');
      const notice = await noticeSaying(request, shop, started, /./);
      const mail = await mailAbout(shop.owner.email, started, /./, 20_000);
      const audit = await auditLine(request, sa, { workspaceId: shop.id }, started, (r) => (r.reason ?? '').includes('SUB-010'));
      const toldText = `${notice?.title ?? ''} ${notice?.body ?? ''} ${mail?.subject ?? ''} ${mail?.text ?? ''}`;
      rec.seen(`Before: ${subText(before)}; pill « ${pillBefore} ». ${pressed}; toast shown: ${toastShown}. After: ${subText(sub)}; pill « ${pillAfter} »; period end ${day(before.currentPeriodEnd)} → ${day(sub.currentPeriodEnd)}.`);
      rec.seen(`Invoice ${inv.number}: ${invAfter ? `${invAfter.status}, ${invAfter.amount} DA` : 'not on the desk'}; for the owner: ${mine ? `${mine.status}, due ${day(mine.dueAt)}` : 'not listed'}. Owner banners: ${banners}. ${noticeLine(notice)} ; ${mailLine(mail)}. ${auditText(audit)}`);
      expect(daysBetween(before.currentPeriodEnd, sub.currentPeriodEnd), 'the period ends 3 days later').toBe(3);
      expect(`${sub.status}/${sub.dunningStage}`, 'the shop is active, the dunning stage is cleared').toBe('active/null');
      expect(mine?.status, 'the invoice is « à venir » again').toBe('upcoming');
      expect(mine?.dueAt ? sameDay(mine.dueAt, sub.currentPeriodEnd) : false, 'its due date is the new end').toBe(true);
      expect(pillAfter, 'the row is ACTIF').toMatch(/ACTIF/);
      expect(banners, 'no unpaid banner for the owner').not.toMatch(/dunning/);
      expect(notice, 'the owner is told in the app').not.toBeNull();
      expect(mail, 'the owner is told by e-mail').not.toBeNull();
      expect(saysDay(toldText, sub.currentPeriodEnd), `with the new date (${day(sub.currentPeriodEnd)})`).toBe(true);
      expect(audit, 'the extension is in the audit log with its reason').not.toBeNull();
    },
  );

  wfCase(
    {
      id: 'SUB-011',
      area: AREA,
      kind: 'workflow',
      title: '« Accorder une remise » of 20 % for 2 periods: the next payment is 1 520 DA, the renewal invoice shows the discount, a promo code cannot be added on top',
      factors: { screen: '/admin/subscriptions', role: 'finance', action: 'discount (dialog): 20 % × 2 periods; 13 periods by the API', merchant: 'Starter monthly; then a promo code', global: 'no' },
      steps: [
        'A shop on Starter monthly (1 900 DA)',
        'Finance admin › row › Actions › « Accorder une remise »: read the periods offered; 20 %, 2 periods, reason (13 periods asked to the API)',
        'Read the next payment on the desk and for the owner',
        'Bring the renewal 7 days away and read the renewal invoice',
        'As the owner: try a promo code',
      ],
      expected:
        'The dialog offers 1 to 12 periods and nothing above; 13 periods asked to the API is refused and grants nothing. With 2 periods: « Remise accordée. », the next payment is « 1 520 DA » on the desk and for the owner. The renewal invoice made at J−7 is of 1 520 DA and shows the discount. While this discount runs, a promo code is refused (`PROMO_NOT_STACKABLE`). The discount is audited with its reason.',
      spec: '04 §14 « Discounts (admin) » (% or DA, 1–12 periods, shown on the invoice, audited) + « Promo codes » (no other running discount) · 03 §28 PRM-02 · 11 PROMO_NOT_STACKABLE',
    },
    async ({ browser, request, rec }) => {
      const fin = await admin(request, 'finance');
      const shop = await shopIn(request, 'starter');
      const page = await adminPage(browser, fin);
      const code = await mkPromo(request, sa, { value: 10 });
      try {
        const started = Date.now();
        const row = await subRowOf(page, shop);
        await pick(page, row, 'Accorder une remise');
        const dlg = page.getByTestId('dlg-sub-discount');
        await shown(dlg);
        await dlg.locator('#d-kind').selectOption('percent');
        await dlg.locator('#d-value').fill('20');
        const offeredPeriods = await dlg.locator('#d-periods option').evaluateAll((els) => (els as HTMLOptionElement[]).map((o) => Number(o.value)));
        await dlg.locator('#d-periods').selectOption('2');
        const desk0 = await admSub(request, sa, shop);
        const api13 = await adm(request, fin, 'POST', `/admin/subscriptions/${desk0!.id}/discount`, { kind: 'percent', value: 20, periods: 13, reason: why('SUB-011', 'treize périodes') });
        const after13 = (await admSub(request, sa, shop))?.discountPct ?? null;
        await reason(dlg, why('SUB-011', 'geste commercial'));
        await rec.shot(page, 'discount-dialog');
        const pressed = await submit(page, 'dlg-sub-discount-submit');
        const toastShown = await shown(page.getByText('Remise accordée.'), 30_000);
        const sub = await until(() => subOf(request, shop.owner), (s) => s.nextPayment?.amount === 1520, { timeoutMs: 20_000 });
        const desk = await admSub(request, sa, shop);
        const audit = await auditLine(request, sa, { workspaceId: shop.id }, started, (r) => (r.reason ?? '').includes('SUB-011'));
        const pro = (await publicPlans(request)).find((p) => p.slug === 'pro')!;
        const stack = await hit(request, shop.owner, 'POST', '/billing/promo/validate', { code: code.code, planId: pro.id });
        const sent = `notifications: ${notifText(await noticesSince(request, shop, started))}; e-mails: ${mailText(mailsOf(shop.owner.email, started))}`;
        await devSubscription(request, shop.owner, 'expiring');
        const renewal = await until(async () => (await invoicesOf(request, shop.owner)).find((i) => i.status === 'upcoming') ?? null, (i) => !!i, { timeoutMs: 30_000 });
        const mp = await userPage(browser, shop.owner);
        await openBilling(mp);
        const invRow = renewal ? await textOf(mp, `[data-testid="invoice-row"][data-number="${renewal.number}"]`, 300) : '';
        await rec.shot(mp, 'owner-renewal-invoice');
        rec.seen(`Periods offered by the dialog: ${offeredPeriods.join(', ')}. 13 periods by the API: ${told(api13)}; discount on the subscription afterwards: ${after13}.`);
        rec.seen(`2 periods: ${pressed}; toast shown: ${toastShown}. ${admSubText(desk)}, discount ${desk?.discountPct} %. Owner: next payment ${sub.nextPayment ? `${sub.nextPayment.amount} DA on ${day(sub.nextPayment.at)}` : 'none'}.`);
        rec.seen(`Renewal invoice at J−7: ${renewal ? `${renewal.number} ${renewal.status} ${renewal.amount} DA, lines ${JSON.stringify(renewal.lines)}; row « ${invRow} »` : 'NONE'}. Promo code on top: ${said(stack)}. ${auditText(audit)}`);
        rec.note(`What the owner was sent about the discount (not ruled by the specs): ${sent}.`);
        expect(api13.status, '13 periods is refused').toBe(422);
        expect(after13, 'nothing is granted by the refused call').toBeNull();
        expect(`${Math.min(...offeredPeriods)}-${Math.max(...offeredPeriods)}`, 'the dialog offers 1 to 12 periods').toBe('1-12');
        expect(desk?.nextAmount, 'the desk shows 1 520 DA as next payment').toBe(1520);
        expect(sub.nextPayment?.amount, 'the owner sees the same next payment').toBe(1520);
        expect(renewal?.amount, 'the renewal invoice is of 1 520 DA').toBe(1520);
        expect(JSON.stringify(renewal?.lines ?? []), 'the invoice shows the discount').toMatch(/remise|20\s?%|-380/i);
        expect(stack.code, 'a promo code cannot be added on a running discount').toBe('PROMO_NOT_STACKABLE');
        expect(audit, 'the discount is in the audit log with its reason').not.toBeNull();
      } finally {
        await cancelDialog(page).catch(() => undefined);
        await retirePromo(request, sa, code.id);
      }
    },
  );

  wfCase(
    {
      id: 'SUB-012',
      area: AREA,
      kind: 'workflow',
      title: '« Changer de plan / cycle » by the super admin shows what changes before saving (price, period, credits, paid days lost); saved, the owner is told, no invoice is made, nothing is refunded; finance cannot do it',
      factors: { screen: '/admin/subscriptions', role: 'super_admin · finance (refused)', action: 'change plan now (dialog with preview)', merchant: 'Starter monthly paid by card → Pro', global: 'no' },
      steps: [
        'A shop on Starter monthly, paid through the gateway',
        'Super admin › row › Actions › « Changer de plan / cycle »: Pro, monthly, now; read the preview',
        'Save with a reason',
        'As the owner: plan, period, credits and ledger, invoices, notification, e-mail',
        'As finance: read the row menu and call the API',
      ],
      expected:
        'Before saving the dialog shows the new price (4 900 DA), the end of the new period, the credits of Pro, that no invoice is made now, and the paid period that the change ends. Saved: the shop is on Pro at once for a new monthly period; the Starter credits are closed by one ledger line (`plan_change:starter`) and the month of Pro is given; no invoice is made and none is refunded; the owner is told in the app and by e-mail. The change is audited with its reason. Changing a plan is for the super admin: finance has no such action and the API answers `403`.',
      spec: '04 §14 « Plan changed by the platform (UX-130 / UX-133) » + « Platform gestures » (credits, no invoice) · 03 §29 PRL-01 (change plan = super_admin) · 01-nest-module-map §3.2 (`admin.workspaces.write`)',
    },
    async ({ browser, request, rec }) => {
      const fin = await admin(request, 'finance');
      const shop = await shopIn(request, 'starter');
      const page = await adminPage(browser, sa);
      const pro = (await publicPlans(request)).find((p) => p.slug === 'pro')!;
      const before = await subOf(request, shop.owner);
      const invBefore = await invoicesOf(request, shop.owner);
      // finance first: the shop is still on Starter
      const fPage = await adminPage(browser, fin);
      const fMenu = await openMenu(fPage, await subRowOf(fPage, shop));
      await rec.shot(fPage, 'row-menu-as-finance');
      await closeMenu(fPage);
      const fApi = await adm(request, fin, 'POST', `/admin/workspaces/${shop.id}/plan`, { planId: pro.id, cycle: 'monthly', when: 'now', reason: why('SUB-012', 'changement demandé par la finance') });
      const stillStarter = (await subOf(request, shop.owner)).plan.slug;
      const started = Date.now();
      const row = await subRowOf(page, shop);
      await pick(page, row, 'Changer de plan / cycle');
      const dlg = page.getByTestId('dlg-plan');
      await shown(dlg);
      await choose(dlg.locator('#f-plan'), pro.id);
      await dlg.locator('#f-cycle').selectOption('monthly');
      await dlg.locator('input[name="when"]').first().check();
      await shown(page.getByTestId('plan-preview'), 20_000);
      const preview = await text(page.getByTestId('plan-preview'), 900);
      const noInvoice = await text(page.getByTestId('plan-preview-no-invoice'), 300);
      const lost = await text(page.getByTestId('plan-preview-lost'), 300);
      await reason(dlg, why('SUB-012', 'passage au plan Pro convenu'));
      await rec.shot(page, 'change-plan-preview');
      const pressed = await submit(page, 'dlg-plan-submit');
      const sub = await until(() => subOf(request, shop.owner), (s) => s.plan.slug === 'pro', { timeoutMs: 30_000 });
      const cred = await creditsOf(request, shop.owner);
      const ledger = await admLedger(request, sa, shop);
      const closing = ledger.filter((r) => Date.parse(r.at) >= started && (r.reason ?? '').startsWith('plan_change:'));
      const invAfter = await invoicesOf(request, shop.owner);
      const notice = await noticeSaying(request, shop, started, /Pro/);
      const mail = await mailAbout(shop.owner.email, started, /Pro/);
      const audit = await auditLine(request, sa, { workspaceId: shop.id }, started, (r) => (r.reason ?? '').includes('SUB-012') && r.actor.role === 'super_admin');
      rec.seen(`Finance: row menu ${menuText(fMenu)}; API change of plan: ${told(fApi)}; the shop stayed on ${stillStarter}.`);
      rec.seen(`Preview « ${preview.slice(0, 420)} »; no-invoice line « ${noInvoice} »; lost period line « ${lost} ». ${pressed}.`);
      rec.seen(`Shop — before: ${subText(before)}. After: ${subText(sub)}, next payment ${sub.nextPayment ? `${sub.nextPayment.amount} DA on ${day(sub.nextPayment.at)}` : 'none'}; ${credText(cred)}. Credit lines since: ${admLedText(ledger, started)}. Invoices: ${invBefore.length} → ${invAfter.length}.`);
      rec.seen(`${noticeLine(notice)} ; ${mailLine(mail)}. ${auditText(audit)}`);
      expect(fMenu.filter((i) => /Changer de plan/.test(i.name) && !i.disabled).length, 'finance has no « Changer de plan » action').toBe(0);
      expect(fApi.status, 'the API refuses the change to finance').toBe(403);
      expect(stillStarter, 'nothing changed by the refused call').toBe('starter');
      expect(preview, 'the preview shows the new price').toMatch(amountRe(4900));
      expect(noInvoice, 'the preview says that no invoice is made now').toMatch(amountRe(4900));
      expect(saysDay(lost, before.currentPeriodEnd), `the preview names the paid period that ends (${day(before.currentPeriodEnd)})`).toBe(true);
      expect(`${sub.plan.slug}/${sub.status}/${sub.billingCycle}`, 'the shop is on Pro at once').toBe('pro/active/monthly');
      expect(sub.nextPayment?.amount, 'the next payment is the price of Pro').toBe(4900);
      expect(closing.length, 'the Starter credits are closed by ONE line').toBe(1);
      expect(closing[0]?.reason, 'the line names the plan that ends').toBe('plan_change:starter');
      expect(cred.plan.limit, 'the month of Pro is given').toBe(sub.plan.limits.monthlyCredits);
      expect(invAfter.length, 'no invoice is made').toBe(invBefore.length);
      expect(invAfter.filter((i) => i.status === 'refunded').length, 'nothing is refunded automatically').toBe(0);
      expect(notice, 'the owner is told in the app').not.toBeNull();
      expect(mail, 'the owner is told by e-mail').not.toBeNull();
      expect(audit, 'the change is in the audit log with its reason').not.toBeNull();
    },
  );

  wfCase(
    {
      id: 'SUB-013',
      area: AREA,
      kind: 'workflow',
      title: '« Factures »: the filters live in the address, an empty result says so, the PDF opens, the accounting export starts; a Free shop is listed under « Plan › Gratuit » only',
      factors: { screen: '/admin/subscriptions?tab=invoices', role: 'finance', action: 'tab, filters in the URL, filtered-empty, PDF, export, lists rule', merchant: 'Starter paid by card · shop on Free', global: 'no' },
      steps: [
        'A shop on Starter with a paid invoice; another shop on Free',
        'Finance admin › Abonnements & factures › tab « Factures », search the shop',
        'Open the address with status=paid, then status=unpaid; reload',
        'Open the PDF of the invoice; « Exporter comptabilité » for today',
        '« Abonnements » with État = Actif, then Plan = Gratuit, for the Free shop; « Renouvellement › Sous 7 jours » for the paid shop',
      ],
      expected:
        'The tab and the filters are in the address and survive a reload. status=paid lists the invoice with « 1 900 DA » and its date; status=unpaid lists nothing and shows the filtered-empty state: « Aucun résultat », the sentence « Aucun résultat pour « {search} · Statut : Impayée ». » that names the active filters, and « Effacer les filtres ». The PDF of the invoice opens. The export answers `202` with a job and the screen says it started. A Free shop is not brought by « État › Actif »; it is listed under « Plan › Gratuit ». A shop renewing in more than 7 days is not under « Sous 7 jours ».',
      spec: '06 §10 (filters of Admin › Abonnements) · 04 §14 « Lists of the billing desk (QA 13/12) » · 12 §26 Subscriptions & invoices + GLOBAL states (filters in the URL; « Filtered-empty »: « Aucun résultat pour « {term} ». » + Clear filters; « List — 6 states › Vide filtré »: names the active filters) · 06 §2 Platform admin (`GET /admin/invoices/export?from&to` → 202)',
    },
    async ({ browser, request, rec }) => {
      const fin = await admin(request, 'finance');
      const paid = await shopIn(request, 'starter');
      const free = await shopIn(request, 'free', { not: [paid] });
      const page = await adminPage(browser, fin);
      const inv = (await invoicesOf(request, paid.owner)).find((i) => i.status === 'paid' && i.kind === 'subscription')!;
      expect(inv, 'set-up: the paid shop has a paid invoice').toBeTruthy();
      const q = encodeURIComponent(paid.owner.email);
      await openSubs(page, `?q=${q}`);
      await page.locator('[data-tab="invoices"]').click();
      const tabUrl = await until(async () => page.url(), (u) => /tab=invoices/.test(u), { timeoutMs: 10_000 });
      await openSubs(page, `?tab=invoices&status=paid&q=${q}`);
      const paidList = await text(page.getByTestId('invoices-list'), 700);
      await rec.shot(page, 'invoices-paid');
      await openSubs(page, `?tab=invoices&status=unpaid&q=${q}`);
      // the filtered-empty state (12 GLOBAL): title « Aucun résultat », a sentence naming the filters, « Effacer les filtres ». It is drawn
      // inside the list (`invoices-list`) and carries no test id of its own — `list-empty` is the state of a list with no filter
      const filteredEmpty = page.getByTestId('invoices-list').getByRole('heading', { name: 'Aucun résultat', exact: true });
      const emptyShown = await shown(filteredEmpty, 15_000);
      const emptyText = emptyShown ? await text(page.getByTestId('invoices-list'), 400) : '';
      const clearShown = emptyShown && (await page.getByTestId('invoices-list').getByRole('button', { name: 'Effacer les filtres' }).count()) > 0;
      await page.reload();
      await shown(filteredEmpty, 30_000);
      const urlAfterReload = page.url().replace(/^https?:\/\/[^/]+/, '');
      await rec.shot(page, 'invoices-filtered-empty');
      const apiPaid = await admInvoices(request, fin, paid, '&status=paid');
      const apiUnpaid = await admInvoices(request, fin, paid, '&status=unpaid');
      const apiPack = await admInvoices(request, fin, paid, '&kind=credit_pack');
      const apiDay = await admInvoices(request, fin, paid, `&from=${dayPlus(-400)}&to=${dayPlus(0)}`);
      const pdf = await admPdf(request, fin, inv.id);
      // export
      await openSubs(page, '?tab=invoices');
      await page.getByRole('button', { name: /Exporter comptabilité/ }).first().click();
      const xdlg = page.getByTestId('dlg-accounting-export');
      const xShown = await shown(xdlg, 15_000);
      const formats = await xdlg.locator('#x-format option').evaluateAll((els) => (els as HTMLOptionElement[]).map((o) => o.value));
      await xdlg.locator('#x-from').fill(dayPlus(-30));
      await xdlg.locator('#x-to').fill(dayPlus(0));
      const xPressed = await submit(page, 'dlg-accounting-export-submit');
      const xStarted = await shown(page.getByText(/Export comptable (en cours|prêt)/), 30_000);
      const xToast = await toasts(page);
      const xApi = await adm(request, fin, 'GET', `/admin/invoices/export?from=${dayPlus(-30)}&to=${dayPlus(0)}&format=${formats[0] ?? 'csv'}`);
      // lists rule
      const fq = `q=${encodeURIComponent(free.owner.email)}`;
      const underActive = await admSubs(request, fin, `${fq}&status=active`);
      const underFree = await admSubs(request, fin, `${fq}&planSlug=free`);
      const under7 = await admSubs(request, fin, `q=${q}&renewal=lt7d`);
      await openSubs(page, `?status=active&${fq}`);
      const activeEmpty = await shown(page.getByTestId('subs-list').getByRole('heading', { name: 'Aucun résultat', exact: true }), 15_000);
      await openSubs(page, `?planSlug=free&${fq}`);
      const freeRow = await shown(page.getByRole('row', { name: new RegExp(esc(free.name)) }), 15_000);
      await rec.shot(page, 'free-shop-under-plan-gratuit');
      rec.seen(`Tab « Factures » clicked: address ${tabUrl.replace(/^https?:\/\/[^/]+/, '')}. status=paid: « ${paidList.slice(0, 300)} ». status=unpaid: filtered-empty state shown ${emptyShown} « ${emptyText} » (« Effacer les filtres »: ${clearShown}); after reload the address is ${urlAfterReload}.`);
      rec.seen(`API — paid: ${admInvText(apiPaid)}; unpaid: ${admInvText(apiUnpaid)}; kind=credit_pack: ${admInvText(apiPack)}; by period: ${apiDay.length} invoice(s). PDF: ${pdf.status} ${pdf.type} (${pdf.bytes} bytes, PDF: ${pdf.isPdf}).`);
      rec.seen(`Export: dialog shown ${xShown}, formats [${formats.join(', ')}]; ${xPressed}; screen says it started: ${xStarted} « ${xToast} ». API: ${told(xApi)} ${JSON.stringify(xApi.data)}.`);
      rec.seen(`Free shop — État › Actif: ${underActive.length} row(s) (screen empty: ${activeEmpty}); Plan › Gratuit: ${underFree.map((s) => s.plan.slug).join(', ') || 'none'} (row on screen: ${freeRow}). Paid shop under « Sous 7 jours »: ${under7.length} row(s).`);
      rec.note('The content of the accounting export (columns) is not described by the specs: only that it starts (202) is checked.');
      expect(tabUrl, 'the tab is in the address').toMatch(/tab=invoices/);
      expect(paidList, 'the paid invoice is listed').toContain(inv.number);
      expect(paidList, 'with its amount and its thousands space').toMatch(amountRe(inv.amount));
      expect(saysListDay(paidList, inv.date), `and its date in Africa/Algiers (${day(inv.date)}; the list shows the day and the month)`).toBe(true);
      expect(emptyShown, 'a filter with no result shows the empty state').toBe(true);
      expect(emptyText, 'with the sentence of the filtered-empty state, which names the search and the filter').toMatch(new RegExp(`Aucun résultat pour «\\s*${esc(paid.owner.email)}\\s*·\\s*Statut\\s*:\\s*Impayée\\s*»\\s*\\.`, 'i'));
      expect(clearShown, 'and « Effacer les filtres » under it').toBe(true);
      expect(urlAfterReload, 'the filters survive a reload').toMatch(/tab=invoices.*status=unpaid|status=unpaid.*tab=invoices/);
      expect(apiPaid.some((i) => i.number === inv.number) && !apiUnpaid.length && !apiPack.length, 'the API filters the same way').toBe(true);
      expect(pdf.isPdf, 'the PDF of the invoice opens').toBe(true);
      expect(xApi.status, 'the export answers 202').toBe(202);
      expect(xStarted, 'the screen says that the export started').toBe(true);
      expect(underActive.length, 'a Free shop is not brought by « État › Actif »').toBe(0);
      expect(underFree.map((s) => s.plan.slug), 'it is listed under « Plan › Gratuit »').toEqual(['free']);
      expect(freeRow, 'and its row is on screen').toBe(true);
      expect(under7.length, 'a shop renewing in more than 7 days is not under « Sous 7 jours »').toBe(0);
    },
  );

  wfCase(
    {
      id: 'SUB-014',
      area: AREA,
      kind: 'workflow',
      title: 'Subscriptions and invoices are read-only for the support and read roles (no create button, every write refused) and closed to a shop owner',
      factors: { screen: '/admin/subscriptions', role: 'support · read · shop owner (no platform role)', action: 'open the screen, try every write', global: 'no' },
      steps: [
        'As support, then as the read role: open Abonnements & factures, look for « Créer un abonnement », « + Paiement manuel » and the row menu of a paid shop',
        'Send every write of the screen to the API',
        'As a shop owner: open /admin/subscriptions and call the API',
      ],
      expected:
        'Support and read open the screen and read the lists, without « Créer un abonnement », « + Paiement manuel » nor « Exporter comptabilité », and the row menu holds no write action; each write (create, edit, discount, cancel, cancel now, resend reminder, mark paid) and the accounting export answer `403`. A shop owner does not open the screen and the API answers `403`. The subscription is unchanged.',
      spec: '03 §29 PRL-01 · 06 §9 (billing: write finance + super_admin, read for the other roles) · 01-nest-module-map §3.2 (`admin.billing.write`: subscriptions, invoices `mark-paid` + export) · 12 §26 (403 state)',
    },
    async ({ browser, request, rec }) => {
      const shop = await shopIn(request, 'starter');
      const desk = (await admSub(request, sa, shop))!;
      const inv = (await admInvoices(request, sa, shop))[0]!;
      const before = await subOf(request, shop.owner);
      const r = why('SUB-014', 'écriture refusée attendue');
      const writes: [Method, string, unknown?][] = [
        ['GET', `/admin/subscriptions?q=${encodeURIComponent(shop.owner.email)}`],
        ['GET', `/admin/invoices?workspaceId=${shop.id}`],
        ['POST', '/admin/subscriptions', { workspaceId: shop.id, planId: desk.plan.id, cycle: 'monthly', startsAt: new Date().toISOString(), provider: 'manual', reason: r }],
        ['PATCH', `/admin/subscriptions/${desk.id}`, { appliedPrice: 1, reason: r }],
        ['POST', `/admin/subscriptions/${desk.id}/discount`, { kind: 'percent', value: 50, periods: 1, reason: r }],
        ['POST', `/admin/subscriptions/${desk.id}/cancel`, { reason: r }],
        ['POST', `/admin/subscriptions/${desk.id}/cancel-now`, { reason: r }],
        ['POST', `/admin/subscriptions/${desk.id}/resend-dunning`, { reason: r }],
        ['POST', `/admin/invoices/${inv.id}/mark-paid`, { method: 'manual_cash', reference: 'QA-REFUS', amount: 1, paidAt: new Date().toISOString(), reason: r }],
      ];
      for (const role of ['support', 'read'] as const) {
        const a = await admin(request, role);
        const page = await adminPage(browser, a);
        const row = await subRowOf(page, shop);
        const create = await page.getByTestId('new-subscription').count();
        const manual = await page.getByTestId('manual-payment-cta').count();
        const menu = (await hasMenu(row)) ? await openMenu(page, row) : null;
        await rec.shot(page, `subscriptions-as-${role}`);
        if (menu) await closeMenu(page);
        const res = await tryAll(request, a, writes);
        const exp = await adm(request, a, 'GET', `/admin/invoices/export?from=${dayPlus(-1)}&to=${dayPlus(0)}&format=csv`);
        rec.seen(`${role}: « Créer un abonnement » buttons ${create}, « + Paiement manuel » buttons ${manual}; row menu: ${menu ? menuText(menu) : 'none'}. API — ${res.lines.join(' ; ')}`);
        const exportButton = await page.getByRole('button', { name: /Exporter comptabilité/ }).count();
        rec.seen(`${role} asks the accounting export: ${told(exp)}; « Exporter comptabilité » buttons on the screen: ${exportButton}.`);
        expect(res.statuses.slice(0, 2), `${role} may read the lists`).toEqual([200, 200]);
        expect(create + manual, `${role} has no create / manual payment button`).toBe(0);
        expect((menu ?? []).filter((i) => !i.disabled && !/Voir les factures|PDF/.test(i.name)).map((i) => i.name), `${role} has no write action in the row menu`).toEqual([]);
        expect(res.statuses.slice(2), `every write is refused to ${role}`).toEqual([403, 403, 403, 403, 403, 403, 403]);
        expect(exp.status, `the accounting export is refused to ${role}`).toBe(403);
        expect(exportButton, `${role} has no « Exporter comptabilité » button`).toBe(0);
      }
      const own = await hit(request, shop.owner, 'GET', '/admin/subscriptions');
      const ownWrite = await hit(request, shop.owner, 'POST', `/admin/invoices/${inv.id}/mark-paid`, { method: 'manual_cash', reference: 'QA-REFUS', amount: 1, paidAt: new Date().toISOString(), reason: r });
      const mp = await userPage(browser, shop.owner);
      await mp.goto('/fr/admin/subscriptions');
      const closed = await shown(mp.getByText(/réservé à l.équipe Djaber/), 30_000);
      const where = mp.url().replace(/^https?:\/\/[^/]+/, '');
      await rec.shot(mp, 'subscriptions-as-shop-owner');
      const after = await subOf(request, shop.owner);
      rec.seen(`Shop owner: GET /admin/subscriptions → ${said(own)}; mark-paid → ${said(ownWrite)}; /fr/admin/subscriptions: refusal text shown ${closed} (address ${where}). Subscription: ${subText(before)} → ${subText(after)}.`);
      expect([own.status, ownWrite.status], 'the API is closed to a shop owner').toEqual([403, 403]);
      expect(closed || !/\/admin\/subscriptions/.test(where), 'a shop owner does not get the screen').toBe(true);
      expect(subText(after), 'the subscription is unchanged').toBe(subText(before));
    },
  );

  wfCase(
    {
      id: 'SUB-015',
      area: AREA,
      kind: 'workflow',
      title: 'Subscriptions & invoices in Arabic: right-to-left layout that holds on the four tabs and the dialogs, Latin digits; the French texts show no code, key or lost accent',
      factors: { screen: '/admin/subscriptions', role: 'super_admin', language: 'ar (RTL) · fr (texts)', action: 'four tabs, create dialog, manual payment dialog, row menu', global: 'no' },
      steps: [
        'Super admin › /fr/admin/subscriptions: read the page, the four tabs, the dialogs « Créer un abonnement », « + Paiement manuel » and the cancel dialog of a row',
        'Open /ar/admin/subscriptions: the four tabs, the create dialog, a row menu',
      ],
      expected:
        'French: no error code, model name, translation key, unfilled placeholder or « undefined » in the page, its tabs and its dialogs; accents are there; amounts read « 1 900 DA ». Arabic: every tab is right-to-left, nothing scrolls sideways, dialogs stay inside the window, numbers are in Latin digits.',
      spec: 'CLAUDE.md rules 7 (i18n fr/ar/en, RTL-safe, <Ltr> for numbers) and 11 (Latin digits, « 12 500 DA ») · 12 §26 Subscriptions & invoices · brief 00 « honest texts »',
    },
    async ({ browser, request, rec }) => {
      const shop = await shopIn(request, 'starter');
      const page = await adminPage(browser, sa);
      const q = `q=${encodeURIComponent(shop.owner.email)}`;
      const fr: ReturnType<typeof honest>[] = [];
      await openSubs(page);
      fr.push(honest('page', await mainText(page, 8000)));
      for (const tab of ['invoices', 'payments', 'packs']) {
        await openSubs(page, `?tab=${tab}`);
        fr.push(honest(`tab ${tab}`, await mainText(page, 6000)));
      }
      await openSubs(page);
      await page.getByTestId('new-subscription').click();
      await shown(page.getByTestId('dlg-subscription'));
      fr.push(honest('create dialog', await dialogText(page, 3000)));
      await cancelDialog(page);
      await page.getByTestId('manual-payment-cta').click();
      await shown(page.getByTestId('dlg-record-payment'));
      fr.push(honest('manual payment dialog', await dialogText(page, 3000)));
      await cancelDialog(page);
      const row = await subRowOf(page, shop);
      const rowText = await text(row, 400);
      for (const item of ['Résilier à la fin de période', 'Accorder une remise', /Prolonger la période/]) {
        await pick(page, await subRowOf(page, shop), item);
        await shown(page.getByRole('dialog'));
        fr.push(honest(`dialog « ${String(item)} »`, await dialogText(page, 2500)));
        await cancelDialog(page);
      }
      // Arabic
      const ar: [string, Awaited<ReturnType<typeof layoutOf>>][] = [];
      for (const tab of ['', 'invoices', 'payments', 'packs']) {
        await openSubs(page, tab ? `?tab=${tab}` : '', 'ar');
        ar.push([tab || 'subscriptions', await layoutOf(page)]);
        await rec.shot(page, `ar-${tab || 'subscriptions'}`, { fullPage: true });
      }
      await openSubs(page, `?${q}`, 'ar');
      await page.getByTestId('new-subscription').click();
      await shown(page.getByTestId('dlg-subscription'));
      const lDialog = await layoutOf(page);
      await rec.shot(page, 'ar-create-dialog');
      await page.keyboard.press('Escape');
      const arRow = page.getByRole('row').filter({ hasText: shop.name }).first();
      const menuOpened = (await shown(arRow, 15_000)) ? await arRow.getByRole('button').last().click().then(() => shown(page.getByRole('menuitem'), 10_000)) : false;
      const lMenu = await layoutOf(page);
      await rec.shot(page, 'ar-row-menu');
      await closeMenu(page);
      rec.seen(`French — ${fr.map((x) => x.line).join(' ; ')}. Row of the shop « ${rowText.slice(0, 200)} ».`);
      rec.seen(`Arabic — ${ar.map(([name, l]) => `${name}: ${layoutText(l)}`).join(' || ')}`);
      rec.seen(`Arabic create dialog: ${layoutText(lDialog)}. Arabic row menu (opened: ${menuOpened}): ${layoutText(lMenu)}.`);
      const cut = [...ar.flatMap(([, l]) => l.clipped), ...lDialog.clipped];
      if (cut.length) rec.note(`Texts cut in Arabic: ${[...new Set(cut)].join(' / ')}.`);
      const frLeft = ar.flatMap(([, l]) => l.latinWords);
      if (frLeft.length) rec.note(`French phrases still shown on the Arabic screen: ${[...new Set(frLeft)].slice(0, 12).join(' / ')}.`);
      expect(rowText, 'the next payment reads « 1 900 DA »').toMatch(daRe(1900));
      expect(fr.flatMap((x) => x.raw), 'no raw code, model name or key in the French texts').toEqual([]);
      expect(fr.flatMap((x) => x.acc), 'no lost accent in the French texts').toEqual([]);
      expect(ar.map(([, l]) => l.dir), 'every tab is right-to-left in Arabic').toEqual(['rtl', 'rtl', 'rtl', 'rtl']);
      expect(ar.some(([, l]) => l.pageScrollsSideways) || lMenu.pageScrollsSideways, 'nothing scrolls sideways in Arabic').toBe(false);
      expect(lDialog.dialogOutside, 'the create dialog stays inside the window').toBe(false);
      expect([...ar.flatMap(([, l]) => l.easternDigits), ...lDialog.easternDigits], 'numbers are in Latin digits').toEqual([]);
    },
  );

  wfCase(
    {
      id: 'SUB-016',
      area: AREA,
      kind: 'workflow',
      title: '« Voir les factures » lists the invoices of that shop only, even when the name of another shop contains its name; the search finds a shop by the e-mail of its owner on the tabs; the sort by « Prochain paiement » is in the address and reorders the list',
      factors: { screen: '/admin/subscriptions (tabs Abonnements · Factures · Packs de crédits)', role: 'finance', action: 'row menu « Voir les factures » · search · sort', merchant: 'shop A on Starter (invoice, pack bought) · shop B, paying too, whose name contains the name of A', global: 'no' },
      steps: [
        'Shop A on Starter with a paid invoice and a pack bought; shop B, paying too, renamed « <name of A> bis »',
        'Finance admin › « Abonnements » › row of A › Actions › « Voir les factures »',
        'Read the address and every row of the list; ask the API what a search of the name of A brings',
        'Search the e-mail of the owner of A on « Abonnements », « Factures » and « Packs de crédits »; read what each search box promises',
        '« Abonnements » limited to the shops of this file: press the column « Prochain paiement »; reload',
      ],
      expected:
        '« Voir les factures » opens the tab « Factures » filtered on shop A (`workspaceId` in the address): every invoice of A is listed, none of B. The search finds a shop by the e-mail of its owner on « Abonnements », « Factures » and « Packs de crédits », and brings that shop only. The sort is written in the address, the rows come in that order (period ends ascending by default, descending once the column is pressed) and it survives a reload.',
      spec: '06 §10 Admin › Abonnements (invoices: `workspaceId`; `q` = workspace, owner e-mail, invoice no.; packs: workspace and owner e-mail) · 04 §14 « Lists of the billing desk (QA 13/12) » · 02-next-route-map §8 (tab, filters and sort are URL state) · tester points 35, 38 (search box) and 39 (13/12 and 30/11: another shop\'s invoices; a sort that changed the address, not the list)',
    },
    async ({ browser, request, rec }) => {
      const fin = await admin(request, 'finance');
      const a = await shopIn(request, 'starter');
      const b = await shopIn(request, 'starter', { not: [a] });
      const page = await adminPage(browser, fin);
      const twin = `${a.name} bis`;
      const path = (u: string) => u.replace(/^https?:\/\/[^/]+/, '');
      try {
        const renamed = await hit(request, b.owner, 'PATCH', '/workspace', { name: twin });
        expect(renamed.status, `set-up: shop B is named « ${twin} » (${said(renamed)})`).toBeLessThan(300);
        const pack = (await publicPacks(request))[0];
        if (pack) await buyPack(request, a, pack.id);
        const mine = await admInvoices(request, fin, a);
        const theirs = await admInvoices(request, fin, b);
        expect(mine.length > 0 && theirs.length > 0, `set-up: both shops have invoices (A ${mine.length}, B ${theirs.length})`).toBe(true);
        // « Voir les factures »
        const menu = await pick(page, await subRowOf(page, a), 'Voir les factures');
        const url = path(await until(async () => page.url(), (u) => /tab=invoices/.test(u), { timeoutMs: 15_000 }));
        await shown(page.getByTestId('invoices-list').locator('tbody tr'), 20_000);
        const rows = await until(() => rowsOf(page, 'invoices-list'), (r) => r.length >= Math.min(mine.length, 25), { timeoutMs: 15_000 });
        const count = await text(page.getByTestId('list-count'), 60);
        await rec.shot(page, 'invoices-of-one-shop');
        const byName = (await adm<{ number: string; workspace: { id: string } }[]>(request, fin, 'GET', `/admin/invoices?pageSize=100&q=${encodeURIComponent(a.name)}`)).data ?? [];
        rec.seen(`Row menu: ${menuText(menu)}. « Voir les factures » ⇒ address ${url}; ${count}; ${rows.length} row(s): ${rows.map((r) => r.slice(0, 70)).join(' || ')}. Shop A has ${mine.length} invoice(s) (${mine.map((i) => i.number).join(', ')}), shop B « ${twin} » has ${theirs.length}.`);
        rec.seen(`For comparison, a search of the NAME of A in « Factures » brings ${byName.length} invoice(s), ${byName.filter((i) => i.workspace.id === b.id).length} of them of shop B.`);
        // the search by the e-mail of the owner
        const mailQ = encodeURIComponent(a.owner.email);
        const subsBy = await admSubs(request, fin, `q=${mailQ}`);
        const invBy = (await adm<{ workspace: { id: string } }[]>(request, fin, 'GET', `/admin/invoices?pageSize=100&q=${mailQ}`)).data ?? [];
        const packsBy = (await adm<{ workspace: { id: string } }[]>(request, fin, 'GET', `/admin/credit-packs/purchases?pageSize=100&q=${mailQ}`)).data ?? [];
        await openSubs(page, `?tab=packs&q=${mailQ}`);
        const packsScreen = (await shown(page.getByTestId('packs-list').locator('tbody tr'), 15_000)) ? await rowsOf(page, 'packs-list') : [];
        await rec.shot(page, 'packs-by-owner-email');
        const boxes: string[] = [];
        for (const tab of ['', 'invoices', 'payments', 'packs']) {
          await openSubs(page, tab ? `?tab=${tab}` : '');
          boxes.push(`${tab || 'subscriptions'} « ${(await page.locator('input[type="search"], input[placeholder]').first().getAttribute('placeholder').catch(() => null)) ?? '?'} »`);
        }
        rec.seen(`Search by the owner's e-mail — « Abonnements »: ${subsBy.length} row(s); « Factures »: ${invBy.length}; « Packs de crédits »: ${packsBy.length} (pack bought in the set-up: ${pack ? pack.slug : 'NO pack on sale'}); on screen « ${packsScreen.map((r) => r.slice(0, 80)).join(' || ') || 'no row'} ». Search boxes: ${boxes.join(' · ')}.`);
        // the sort, on the shops of this file (their owners' e-mails hold « wfadm »)
        const ends = (l: AdmSub[]) => l.map((s) => Date.parse(s.currentPeriodEnd));
        const inOrder = (xs: number[], dir: 1 | -1) => xs.every((x, i) => i === 0 || (x - xs[i - 1]!) * dir >= 0);
        const isRowOf = (t: string, s: AdmSub | undefined) => !!s && t.startsWith(s.workspace.name) && (s.workspace.name === twin || !t.startsWith(twin));
        const first = async () => text(page.getByTestId('subs-list').locator('tbody tr').first(), 200);
        await openSubs(page, '?q=wfadm');
        await shown(page.getByTestId('subs-list').locator('tbody tr'), 20_000);
        const asc = await admSubs(request, fin, 'q=wfadm&sort=currentPeriodEnd');
        const firstAsc = await until(first, (t) => isRowOf(t, asc[0]), { timeoutMs: 10_000 });
        await page.getByRole('columnheader', { name: /Prochain paiement/i }).getByRole('button').click();
        const sortUrl = path(await until(async () => page.url(), (u) => /sort=/.test(u), { timeoutMs: 10_000 }));
        const desc = await admSubs(request, fin, 'q=wfadm&sort=-currentPeriodEnd');
        const firstDesc = await until(first, (t) => isRowOf(t, desc[0]), { timeoutMs: 15_000 });
        await rec.shot(page, 'sorted-by-next-payment');
        await page.reload();
        await shown(page.getByTestId('subs-list').locator('tbody tr'), 30_000);
        const reloaded = { url: path(page.url()), first: await until(first, (t) => isRowOf(t, desc[0]), { timeoutMs: 15_000 }) };
        rec.seen(`Sort — default: API first « ${asc[0]?.workspace.name} » (${asc.length} shops, ends ascending: ${inOrder(ends(asc), 1)}), screen first row « ${firstAsc.slice(0, 80)} ». Column pressed ⇒ address ${sortUrl}; API first « ${desc[0]?.workspace.name} » (ends descending: ${inOrder(ends(desc), -1)}), screen first row « ${firstDesc.slice(0, 80)} ». After reload: ${reloaded.url}, first row « ${reloaded.first.slice(0, 80)} ».`);
        expect(url, 'the tab « Factures » is in the address').toMatch(/tab=invoices/);
        expect(url, 'filtered on the shop itself, not on its name').toContain(`workspaceId=${a.id}`);
        expect(rows.length, 'the invoices of the shop are listed').toBeGreaterThan(0);
        expect(rows.filter((r) => r.includes(twin)), 'no invoice of the shop whose name contains the name of A').toEqual([]);
        expect(mine.slice(0, 25).filter((i) => !rows.some((r) => r.includes(i.number))).map((i) => i.number), 'every invoice of A is on screen').toEqual([]);
        expect(rows.length, 'and nothing else').toBe(Math.min(mine.length, 25));
        expect(subsBy.map((s) => s.workspace.id), '« Abonnements » finds the shop by the e-mail of its owner, and that shop only').toEqual([a.id]);
        expect(invBy.length > 0 && invBy.every((i) => i.workspace.id === a.id), '« Factures » too').toBe(true);
        expect(!!pack && packsBy.length > 0 && packsBy.every((p) => p.workspace.id === a.id), '« Packs de crédits » too').toBe(true);
        expect(packsScreen.length, 'and the purchase is on screen').toBeGreaterThan(0);
        expect(asc.length, 'set-up: at least two shops of this file are listed').toBeGreaterThan(1);
        expect(inOrder(ends(asc), 1), 'by default the period ends are ascending').toBe(true);
        expect(isRowOf(firstAsc, asc[0]), 'and the screen starts with the same shop').toBe(true);
        expect(sortUrl, 'the sort is written in the address').toMatch(/sort=-currentPeriodEnd/);
        expect(inOrder(ends(desc), -1), 'pressed: the period ends are descending').toBe(true);
        expect(isRowOf(firstDesc, desc[0]), 'and the list on screen is reordered, not only the address').toBe(true);
        expect(reloaded.url, 'the sort survives a reload').toMatch(/sort=-currentPeriodEnd/);
        expect(isRowOf(reloaded.first, desc[0]), 'with the same first row').toBe(true);
      } finally {
        await hit(request, b.owner, 'PATCH', '/workspace', { name: b.name });
      }
    },
  );

  wfCase(
    {
      id: 'SUB-017',
      area: AREA,
      kind: 'workflow',
      title: 'A subscription cancelled « à la fin de période » by the platform, from 7 days before its end to its end: it leaves « Sous 7 jours » and its card, nothing is asked to pay, and at the end the shop is on Free — told, never read-only, nothing deleted',
      factors: { screen: '/admin/subscriptions', role: 'super_admin', action: 'cancel at period end › the period ends', merchant: 'Starter monthly, 7 days before its renewal', time: 'J−7, then the end of the period (/dev/billing)', global: 'no' },
      steps: [
        'A shop on Starter brought 7 days before its renewal (/dev/billing): read « Renouvellement › Sous 7 jours » and the card « renouvellements sous 7 j »',
        'Super admin › row › Actions › « Résilier à la fin de période » with a reason',
        'Read the renewal invoice, « Sous 7 jours », the card, the row',
        'The period ends (/dev/billing)',
        'As the owner: Plan & facturation, limits, credits, invoices, notification, e-mail, one change saved; on the desk: « Plan › Gratuit » and the ended subscription',
      ],
      expected:
        'At J−7 the shop is under « Sous 7 jours » and the card counts what that list counts, with the amount those renewals will cost. Once cancelled at its end, it leaves the list and the card, its renewal invoice is no longer to pay and the row says when it ends. At the end of the period: a Free subscription is active with the Free limits and the month of Free credits, the owner is told (`subscription.expired`), the shop still reads and writes (no read-only, not suspended), nothing is left to pay and nothing is refunded. The desk lists the shop under « Plan › Gratuit » and shows the Starter subscription as ended today.',
      spec: '04 §14 « Lists of the billing desk (QA 13/12) » (« Sous 7 jours » and its card: one rule, not cancelled at its end; the card\'s amount) + « Renewal invoice » + « Platform gestures on a subscription » · 02 §5 single rule + §6 (cancel = effective at period end) · 13 AT-BIL-10 (free subscription, free limits, `subscription.expired`, every GET and mutation still 200) · tester point 37 (Q3) and Part 2 row 8 (« the move to Free at the end of a period cancelled at period end »: never tested)',
    },
    async ({ browser, request, rec }) => {
      const shop = await shopIn(request, 'starter');
      const page = await adminPage(browser, sa);
      const q = `q=${encodeURIComponent(shop.owner.email)}`;
      /** « Sous 7 jours » and its card, read from ONE answer of the desk. */
      const card = async () => {
        const r = await adm<AdmSub[]>(request, sa, 'GET', '/admin/subscriptions?renewal=lt7d&pageSize=100');
        const m = (r.meta ?? {}) as { total?: number; kpis?: { renewals7d?: { count: number; amount: number } } };
        const rows = r.data ?? [];
        return { total: m.total ?? -1, count: m.kpis?.renewals7d?.count ?? -1, amount: m.kpis?.renewals7d?.amount ?? -1, sum: rows.reduce((n, s) => n + (s.nextAmount ?? 0), 0), whole: (m.total ?? 101) <= 100, listed: rows.some((s) => s.workspace.id === shop.id) };
      };
      const cardText = (c: Awaited<ReturnType<typeof card>>) => `list ${c.total} row(s), card ${c.count} renewal(s) for ${c.amount} DA${c.whole ? ` (the rows add up to ${c.sum} DA)` : ''}, this shop listed: ${c.listed}`;
      const open = (l: { status: string }[]) => l.filter((i) => i.status === 'upcoming' || i.status === 'unpaid').length;
      // J−7
      await devSubscription(request, shop.owner, 'expiring');
      const j7 = await until(() => subOf(request, shop.owner), (s) => daysBetween(Date.now(), s.currentPeriodEnd) <= 7, { timeoutMs: 20_000 });
      const inv0 = await until(() => admInvoices(request, sa, shop), (l) => open(l) > 0, { timeoutMs: 20_000 });
      const c0 = await card();
      rec.seen(`7 days before the renewal: ${subText(j7)}; invoices ${admInvText(inv0.slice(0, 4))}. « Sous 7 jours »: ${cardText(c0)}.`);
      // cancelled at its end
      const started = Date.now();
      await pick(page, await subRowOf(page, shop), 'Résilier à la fin de période');
      const dlg = page.getByTestId('dlg-sub-cancel');
      await shown(dlg);
      const note = await dialogText(page, 600);
      await reason(dlg, why('SUB-017', 'résiliation au terme'));
      await rec.shot(page, 'cancel-at-j-7');
      const pressed = await submit(page, 'dlg-sub-cancel-submit');
      const cancelled = await until(() => subOf(request, shop.owner), (s) => s.cancelAtPeriodEnd, { timeoutMs: 20_000 });
      const inv1 = await until(() => admInvoices(request, sa, shop), (l) => open(l) === 0, { timeoutMs: 15_000 });
      const c1 = await card();
      const rowText = await text(await subRowOf(page, shop), 400);
      const told7 = await noticeSaying(request, shop, started, /Starter/);
      rec.seen(`Dialog « ${note.slice(0, 220)} »; ${pressed}. After: ${subText(cancelled)}, next payment ${cancelled.nextPayment ? `${cancelled.nextPayment.amount} DA` : 'none'}; invoices ${admInvText(inv1.slice(0, 4))}. « Sous 7 jours »: ${cardText(c1)}. Row « ${rowText} ». ${noticeLine(told7)}.`);
      // the period ends
      const endAt = Date.now();
      await devSubscription(request, shop.owner, 'expire');
      const free = await until(() => subOf(request, shop.owner), (s) => s.plan.slug === 'free', { timeoutMs: 30_000 });
      const cred = await creditsOf(request, shop.owner);
      const invs = await invoicesOf(request, shop.owner);
      const notices = await until(() => noticesSince(request, shop, endAt), (l) => l.length > 0, { timeoutMs: 20_000 });
      const mail = await mailAbout(shop.owner.email, endAt, /./, 20_000);
      const mp = await userPage(browser, shop.owner);
      await openBilling(mp);
      const banners = await allBanners(mp);
      const billing = await mainText(mp, 900);
      await rec.shot(mp, 'owner-at-the-end-of-a-cancelled-period');
      const write = await hit(request, shop.owner, 'PATCH', '/workspace', { name: shop.name });
      const read = await hit<{ status?: string }>(request, shop.owner, 'GET', '/workspace');
      const underFree = await admSubs(request, sa, `${q}&planSlug=free`);
      const ended = (await admSubs(request, sa, q)).find((s) => s.plan.slug === 'starter');
      await openSubs(page, `?planSlug=free&${q}`);
      const freeRow = await shown(page.getByRole('row', { name: new RegExp(esc(shop.name)) }), 15_000);
      await rec.shot(page, 'desk-after-the-end');
      rec.seen(`End of the period: ${subText(free)}; limits pages ${free.plan.limits.maxPages}, agents ${free.plan.limits.maxAgents}; ${credText(cred)}. Invoices: ${invText(invs.slice(0, 4))}.`);
      rec.seen(`The owner was sent — notifications: ${notifText(notices)}; ${mailLine(mail)}. Banners: ${banners}. Plan & facturation « ${billing.slice(0, 300)} ». A change saved by the owner: ${said(write)}; the shop reads: ${said(read)}, status ${read.data?.status ?? '?'}.`);
      rec.seen(`Desk — under « Plan › Gratuit »: ${underFree.map((s) => `${s.plan.slug} ${s.status}`).join(', ') || 'none'} (row on screen: ${freeRow}); the Starter subscription: ${ended ? `${ended.status}, ended ${ended.endedAt ? day(ended.endedAt) : '—'}` : 'not listed'}.`);
      expect(c0.listed, 'at J−7 the shop is under « Sous 7 jours »').toBe(true);
      expect(c0.count, 'the card counts what the list counts').toBe(c0.total);
      if (c0.whole) expect(c0.amount, 'and its amount is what those renewals will cost').toBe(c0.sum);
      expect(cancelled.nextPayment, 'cancelled at its end: no next payment').toBeNull();
      expect(open(inv1), 'its renewal invoice is no longer to pay').toBe(0);
      expect(c1.listed, 'it leaves « Sous 7 jours »').toBe(false);
      expect(c1.count, 'and the card still counts what the list counts').toBe(c1.total);
      expect(saysListDay(rowText, cancelled.currentPeriodEnd), `the row says when the plan ends (${day(cancelled.currentPeriodEnd)})`).toBe(true);
      expect(`${free.plan.slug}/${free.status}`, 'at the end of the period the shop is on Free').toBe('free/active');
      expect(cred.plan.limit, 'with the month of Free credits').toBe(free.plan.limits.monthlyCredits);
      expect(notices.length, 'the owner is told in the app').toBeGreaterThan(0);
      expect(write.status, 'the shop still writes (never read-only)').toBeLessThan(300);
      expect(read.status, 'and still reads (not suspended)').toBe(200);
      expect(open(invs), 'nothing is left to pay').toBe(0);
      expect(invs.filter((i) => i.status === 'refunded').length, 'nothing is refunded').toBe(0);
      expect(underFree.map((s) => s.plan.slug), 'the desk lists the shop under « Plan › Gratuit »').toEqual(['free']);
      expect(freeRow, 'and its row is on screen').toBe(true);
      expect(ended?.endedAt ? sameDay(ended.endedAt, Date.now()) : false, 'the Starter subscription is shown as ended today').toBe(true);
    },
  );

  wfCase(
    {
      id: 'SUB-018',
      area: AREA,
      kind: 'bug',
      title: 'Small remarks of the tester on the windows of a subscription row (13/12, changed on 14/12): one « Annuler » only, a discount above the price announced, an error that leaves once corrected, « Enregistrer » off when nothing changed, the running plan offered in « Changer de plan », a booked cycle shown on the row, no field cutting its value',
      factors: { screen: '/admin/subscriptions (row windows)', role: 'super_admin', action: 'cancel · discount · edit · change plan — opened, read, closed without saving', merchant: 'Starter monthly, paid by card', global: 'no' },
      steps: [
        'A shop on Starter monthly',
        'Row › Actions › « Résilier à la fin de période »: read the buttons, close',
        '« Accorder une remise »: 150 %, reason, « Accorder »; then 20; then « DA » 5 000; close',
        '« Modifier l\'abonnement »: a reason only; read « Enregistrer »; close',
        '« Changer de plan / cycle »: read the plans offered; close',
        'The yearly cycle is booked (API); read the row',
      ],
      expected:
        'The cancel window has one button « Annuler » and one confirmation that reads differently. 150 % is refused under « Valeur » with its limit (« Entre 1 et 100 %. »), « Accorder » stays off and nothing is granted; the message leaves as soon as the value is corrected. An amount above 10 000 000 DA is refused the same way with its limits. A discount in DA above the price (1 900 DA) is announced before it is granted. « Enregistrer » stays off while nothing changed. « Changer de plan / cycle » offers the running plan (its other cycle). With a yearly cycle booked, the row names both cycles and « 19 000 DA ». (A field that cuts its value is recorded: no spec nor correction rules the width of these fields.)',
      spec: 'tester point 38 (13/12 report, small remarks) — each expected result is stated by a spec or by the correction of 14/12 (commit 5486fca: cancel labels « Résilier l\'abonnement » / « Résilier maintenant », `admin.subs.discount.above`, `without()` of the dialog kit « QA 13/12 », « Enregistrer » off « QA 13/12 (2.5) », booked value « from → to » on the row, running plan offered « QA 13/12 (2.9) ») · 12 §26 Subscriptions & invoices (« Accorder une remise »: the limit is said under « Valeur » before anything is sent, 22/12) · packages/shared schemas/admin.ts `AdminDiscountSchema` (1–100 %, 1–10 000 000 DA) · 04 §14 « Platform gestures on a subscription » (nothing is sent when nothing changes) and « Price of a renewal » (« Prochain paiement » shows `nextAmount`) · the width of the fields is ruled nowhere: note',
    },
    async ({ browser, request, rec }) => {
      const shop = await shopIn(request, 'starter');
      const page = await adminPage(browser, sa);
      const desk0 = await admSub(request, sa, shop);
      const clipped = () => page.getByRole('dialog').last().locator('input:not([type="checkbox"]):not([type="radio"]):not([type="file"])').evaluateAll((els) => (els as HTMLInputElement[]).filter((e) => e.scrollWidth > e.clientWidth + 2).map((e) => `${e.id || e.name} « ${e.value} »`));
      const cut: string[] = [];
      try {
        // one « Annuler »
        await pick(page, await subRowOf(page, shop), 'Résilier à la fin de période');
        await shown(page.getByTestId('dlg-sub-cancel'));
        const buttons = (await page.getByRole('dialog').last().getByRole('button').allInnerTexts()).map((b) => b.replace(/\s+/g, ' ').trim()).filter(Boolean);
        await rec.shot(page, 'cancel-window-buttons');
        await cancelDialog(page);
        // the discount window
        await pick(page, await subRowOf(page, shop), 'Accorder une remise');
        const dlg = page.getByTestId('dlg-sub-discount');
        await shown(dlg);
        await dlg.locator('#d-value').fill('150');
        await reason(dlg, why('SUB-018', 'remise hors limites'));
        const pressed = await submit(page, 'dlg-sub-discount-submit');
        await shown(dlg.locator('[role="alert"], [aria-invalid="true"]'), 10_000);
        const refused = { open: await dlg.isVisible(), alerts: await dialogAlerts(page), text: await dialogText(page, 900) };
        await rec.shot(page, 'discount-150-percent');
        const after150 = await admSub(request, sa, shop);
        if (refused.open) await dlg.locator('#d-value').fill('20');
        const corrected = refused.open ? await until(() => dialogAlerts(page), (t) => t !== refused.alerts, { timeoutMs: 5_000 }) : '(the window closed)';
        const offAt20 = refused.open ? await page.getByTestId('dlg-sub-discount-submit').isDisabled() : true;
        const before = refused.open ? await dialogText(page, 900) : '';
        let huge = { alerts: '(not tried)', off: false };
        if (refused.open) {
          await dlg.locator('#d-kind').selectOption('fixed');
          await dlg.locator('#d-value').fill('20000000');
          huge = { alerts: await until(() => dialogAlerts(page), (t) => t !== '', { timeoutMs: 5_000 }), off: await page.getByTestId('dlg-sub-discount-submit').isDisabled() };
          await rec.shot(page, 'discount-above-ten-million');
          await dlg.locator('#d-value').fill('5000');
        }
        const above = refused.open ? await until(() => dialogText(page, 900), (t) => daRe(1900).test(t), { timeoutMs: 5_000 }) : '';
        cut.push(...(refused.open ? await clipped() : []));
        await rec.shot(page, 'discount-above-the-price');
        await cancelDialog(page);
        const afterDiscount = await admSub(request, sa, shop);
        rec.seen(`Cancel window buttons: ${buttons.map((b) => `« ${b} »`).join(' ')}. Discount 150 %: ${pressed}; window open: ${refused.open}; alerts « ${refused.alerts} »; discount on the desk afterwards: ${after150?.discountPct ?? 'none'}. Value corrected to 20: alerts « ${corrected} », « Accorder » ${offAt20 ? 'greyed' : 'enabled'}. 20 000 000 DA: alerts « ${huge.alerts} », « Accorder » ${huge.off ? 'greyed' : 'ENABLED'}. 5 000 DA on a plan of 1 900 DA: « ${above.slice(0, 300)} » (before: price named ${daRe(1900).test(before)}). Closed without granting: discount ${afterDiscount?.discountPct ?? 'none'}, next payment ${afterDiscount?.nextAmount} DA.`);
        // « Enregistrer » with nothing changed
        await pick(page, await subRowOf(page, shop), "Modifier l'abonnement");
        const edit = page.getByTestId('dlg-subscription');
        await shown(edit);
        await reason(edit, why('SUB-018', 'rien de changé'));
        const saveOff = await page.getByTestId('dlg-subscription-submit').isDisabled();
        cut.push(...(await clipped()));
        await rec.shot(page, 'edit-nothing-changed');
        await cancelDialog(page);
        // the running plan in « Changer de plan / cycle »
        await pick(page, await subRowOf(page, shop), 'Changer de plan / cycle');
        const plan = page.getByTestId('dlg-plan');
        await shown(plan);
        const offered = (await plan.locator('#f-plan option').allInnerTexts()).map((o) => o.trim()).filter((o) => o && o !== '—');
        await rec.shot(page, 'change-plan-options');
        await cancelDialog(page);
        // a booked cycle on the row
        const booked = await adm(request, sa, 'PATCH', `/admin/subscriptions/${desk0!.id}`, { cycle: 'yearly', reason: why('SUB-018', 'cycle annuel programmé') });
        const rowText = await text(await subRowOf(page, shop), 400);
        await rec.shot(page, 'row-with-a-booked-cycle');
        rec.seen(`« Modifier l'abonnement » with a reason and nothing changed: « Enregistrer » ${saveOff ? 'greyed' : 'ENABLED'}. « Changer de plan / cycle » offers: ${offered.join(' · ')}. Yearly cycle booked (${told(booked)}): row « ${rowText} ». Fields cutting their value: ${cut.join(', ') || 'none'}.`);
        expect(buttons.filter((b) => /^Annuler$/i.test(b)).length, 'one « Annuler » only in the cancel window').toBe(1);
        expect(buttons.filter((b) => /résilier/i.test(b)).length, 'and one confirmation that says what it does').toBe(1);
        expect(refused.open, '150 % is not granted: the window stays open').toBe(true);
        expect(after150?.discountPct ?? null, 'and no discount is on the subscription').toBeNull();
        expect(pressed, '150 % cannot be sent: « Accorder » is off').toBe('submit greyed');
        expect(refused.alerts, 'the window says why, with the limit').toMatch(/Entre 1 et 100\s?%/);
        expect(corrected, 'the message leaves once the value is corrected').toBe('');
        expect(offAt20, 'and « Accorder » is offered again').toBe(false);
        expect(huge.alerts.replace(/\s/g, ' '), 'an amount above the limit is refused with its limits').toMatch(/Valeur hors limites \(1.10 000 000\)/);
        expect(huge.off, 'and cannot be sent').toBe(true);
        expect(daRe(1900).test(before), 'set-up: the price is not named before the amount is typed').toBe(false);
        expect(above, 'a discount above the price is announced with the price « 1 900 DA »').toMatch(daRe(1900));
        expect(saveOff, '« Enregistrer » stays off while nothing changed').toBe(true);
        expect(offered.some((o) => /Starter/.test(o)), '« Changer de plan / cycle » offers the running plan').toBe(true);
        expect(rowText, 'the row names the booked yearly cycle').toMatch(/Mensuel.*Annuel/);
        expect(rowText, 'and « 19 000 DA » as the next payment').toMatch(daRe(19000));
        if (cut.length) rec.note(`Fields that cut their value in the discount and edit windows: ${cut.join(', ')} (the tester's remark « fields too narrow »; the correction of 14/12 widened the manual payment window only, no spec rules the others).`);
      } finally {
        await cancelDialog(page).catch(() => undefined);
        const d = await admSub(request, sa, shop);
        if (d?.nextCycle && desk0) await adm(request, sa, 'PATCH', `/admin/subscriptions/${desk0.id}`, { cycle: 'monthly', reason: why('SUB-018', 'fin du cas, cycle mensuel remis') });
      }
    },
  );

  /* ======================================================================================================================
   * /admin/credits — credit packs, promo codes, credits granted or removed by the platform
   * ====================================================================================================================== */

  wfCase(
    {
      id: 'PCK-001',
      area: AREA,
      kind: 'workflow',
      title: 'A finance admin creates a credit pack in the dialog (0 credit and a slug already taken are refused inside it): shops are offered it at « 650 DA », one buys it and the purchase shows on the desk',
      factors: { screen: '/admin/credits', role: 'finance', action: 'create pack (dialog): credits 0 · slug taken · valid', merchant: 'shop in trial buys the pack (fake gateway)', catalogue: 'the pack is on sale to every shop during the case', global: 'yes' },
      steps: [
        'Finance admin › Crédits & codes promo › « + Pack »: slug « pack-500 » (seed pack), name, 0 credit, 650 DA',
        'Set 700 credits and save; then a free slug, « Visible sur mobile » unticked, save',
        'As a shop owner: Crédits › « Acheter des crédits », read the pack; buy it and pay on the gateway',
        'Read the credits, the ledger and the invoice of the shop; the pack row and « Achats de packs » on the desk; the audit log',
      ],
      expected:
        '0 credit: « Doit être supérieur à 0. » under the field and the pack cannot be saved. A slug already taken is refused inside the dialog, what was typed stays, no pack is created. With a free slug the pack is saved and listed (700 credits, 650). Shops are offered it (`GET /credit-packs`, the buy dialog shows « 650 DA »). Paid ⇒ +700 pack credits (ledger `pack_purchase`, bucket pack), the plan credits are untouched, an invoice `credit_pack` of 650 DA is paid, and the purchase is listed in « Achats de packs » on the desk. The creation is audited under the finance admin.',
      spec: '03 §28 PCK-01 / PCK-02 / PCK-04 · 04 §14 « Credit packs (D40) » · 12 §26 Credit packs & promos (credits > 0) · 03 §29 PRL-01',
    },
    async ({ browser, request, rec }) => {
      const fin = await admin(request, 'finance');
      const shop = await shopIn(request, 'trial');
      const page = await adminPage(browser, fin);
      const t = tag();
      const slug = `qa-adm-pack-${t}`;
      const name = `QA adm pack ${t}`;
      let packId: string | undefined;
      try {
        const packsBefore = (await packsAdm(request, sa)).length;
        const started = Date.now();
        await openDesk(page);
        await page.getByTestId('new-pack').click();
        const dlg = page.getByTestId('dlg-pack');
        await shown(dlg);
        await dlg.locator('#pk-slug').fill('pack-500');
        await dlg.locator('#pk-name').fill(name);
        await dlg.locator('#pk-credits').fill('0');
        await dlg.locator('#pk-price').fill('650');
        const zero = { alerts: await dialogAlerts(page), text: await dialogText(page, 600), submit: (await page.getByTestId('dlg-pack-submit').isDisabled()) ? 'greyed' : 'enabled' };
        await rec.shot(page, 'pack-zero-credit');
        await dlg.locator('#pk-credits').fill('700');
        const p1 = await submit(page, 'dlg-pack-submit');
        await shown(dlg.locator('[role="alert"], [aria-invalid="true"]'), 10_000);
        const taken = { alerts: await dialogAlerts(page), text: await dialogText(page, 600), open: await dlg.isVisible(), name: await value(dlg.locator('#pk-name')), credits: await value(dlg.locator('#pk-credits')) };
        await rec.shot(page, 'pack-slug-taken');
        const apiTaken = await adm(request, fin, 'POST', '/admin/credit-packs', { slug: 'pack-500', name: { fr: name }, credits: 700, priceWebDzd: 650, isActive: false, visibleWeb: false, visibleMobile: false });
        const apiZero = await adm(request, fin, 'POST', '/admin/credit-packs', { slug: `qa-adm-pack-${tag()}`, name: { fr: name }, credits: 0, priceWebDzd: 650, isActive: false, visibleWeb: false, visibleMobile: false });
        const packsMid = (await packsAdm(request, sa)).length;
        await dlg.locator('#pk-slug').fill(slug);
        await dlg.getByLabel('Visible sur mobile').uncheck();
        const p2 = await submit(page, 'dlg-pack-submit');
        const savedToast = await shown(page.getByText('Pack enregistré.'), 30_000);
        const row = page.getByTestId('packs-panel').getByRole('row', { name: new RegExp(esc(name)) });
        const rowShown = await shown(row, 20_000);
        const rowText = await text(row, 300);
        await rec.shot(page, 'pack-created');
        const made = (await packsAdm(request, sa)).find((p) => p.slug === slug) ?? null;
        packId = made?.id;
        const offered = (await publicPacks(request)).find((p) => p.slug === slug) ?? null;
        rec.seen(`0 credit: alerts « ${zero.alerts} », submit ${zero.submit}. Slug « pack-500 »: ${p1}; dialog still open: ${taken.open}; alerts « ${taken.alerts} »; name kept « ${taken.name} », credits kept « ${taken.credits} ». API — slug taken: ${told(apiTaken)}; 0 credit: ${told(apiZero)}. Packs: ${packsBefore} → ${packsMid}.`);
        rec.seen(`Free slug: ${p2}; « Pack enregistré. » shown: ${savedToast}; row shown: ${rowShown} « ${rowText} ». ${packText(made)}. Offered to shops: ${offered ? `${offered.credits} credits = ${offered.priceWebDzd} DA` : 'NO'}.`);
        // the shop owner buys it
        const credBefore = await creditsOf(request, shop.owner);
        const mp = await userPage(browser, shop.owner);
        await openCredits(mp);
        await mp.getByTestId('open-buy-pack').click();
        await shown(mp.getByTestId('buy-pack-dialog'), 20_000);
        const option = await text(mp.locator(`[data-testid="pack-option"][data-pack="${slug}"]`), 200);
        await rec.shot(mp, 'owner-buy-dialog');
        await cancelDialog(mp);
        const bought = made ? await buyPack(request, shop, made.id) : null;
        const cred = await until(() => creditsOf(request, shop.owner), (c) => c.packs.remaining === credBefore.packs.remaining + 700, { timeoutMs: 30_000 });
        const line = (await ledgerOf(request, shop.owner)).filter((r) => r.action === 'pack_purchase' && Date.parse(r.at) >= started);
        const inv = (await invoicesOf(request, shop.owner)).find((i) => i.kind === 'credit_pack' && Date.parse(i.date) >= started - 60_000) ?? null;
        await openCredits(mp);
        const tiles = `${await textOf(mp, '[data-testid="tile-plan"]', 120)} | ${await textOf(mp, '[data-testid="tile-packs"]', 120)}`;
        await rec.shot(mp, 'owner-credits-after');
        const purchases = (await adm<{ workspace: { id: string }; pack: { slug?: string; name?: string }; amount?: number; credits?: number; status?: string }[]>(request, sa, 'GET', `/admin/credit-packs/purchases?pageSize=50&q=${encodeURIComponent(shop.owner.email)}`)).data ?? [];
        await openSubs(page, `?tab=packs&q=${encodeURIComponent(shop.owner.email)}`);
        const packsTab = await text(page.getByTestId('packs-list'), 500);
        await rec.shot(page, 'pack-purchases-tab');
        const after = packId ? await packAdm(request, sa, packId) : null;
        const audit = await auditLine(request, sa, { action: 'credit_pack.create' }, started, (r) => r.target.id === packId);
        rec.seen(`Buy dialog of the shop: « ${option} ». Purchase: ${bought ? `checkout ${bought.status}` : 'not tried'}. Credits ${credText(credBefore)} → ${credText(cred)}; tiles « ${tiles} ». Ledger: ${ledText(line)}. Invoice: ${inv ? `${inv.number} ${inv.kind} ${inv.status} ${inv.amount} DA by ${inv.method}` : 'NONE'}.`);
        rec.seen(`Desk — ${packText(after)}; purchases of the shop by the API: ${purchases.length}; « Achats de packs » on screen « ${packsTab.slice(0, 300)} ». ${auditText(audit)}`);
        expect(zero.submit, '0 credit cannot be saved').toBe('greyed');
        expect(`${zero.alerts} ${zero.text}`, 'the field says why').toMatch(/Doit être supérieur à 0/);
        expect(apiZero.status, 'the API refuses 0 credit').toBe(422);
        expect(apiTaken.status, 'the API refuses a slug already taken').toBeGreaterThanOrEqual(400);
        expect(taken.open, 'the refusal stays inside the dialog').toBe(true);
        expect(`${taken.name}/${taken.credits}`, 'what was typed stays').toBe(`${name}/700`);
        expect(packsMid, 'no pack is created by the refused attempts').toBe(packsBefore);
        expect(`${made?.credits}/${made?.priceWebDzd}`, 'the pack is saved as typed').toBe('700/650');
        expect(rowText, 'the row shows the credits and the price').toMatch(/700[\s\S]*650/);
        expect(offered?.priceWebDzd, 'shops are offered the pack at its web price').toBe(650);
        expect(option, 'the buy dialog shows « 650 DA »').toMatch(daRe(650));
        expect(cred.packs.remaining - credBefore.packs.remaining, 'the purchase adds 700 pack credits').toBe(700);
        expect(cred.plan.remaining, 'the plan credits are untouched').toBe(credBefore.plan.remaining);
        expect(line.map((r) => `${r.credits}/${r.bucket}`), 'one ledger line pack_purchase in the pack bucket').toEqual(['700/pack']);
        expect(`${inv?.status}/${inv?.amount}`, 'an invoice credit_pack of 650 DA is paid').toBe('paid/650');
        expect(purchases.length, 'the purchase is listed on the desk').toBe(1);
        expect(packsTab, '« Achats de packs » shows the shop').toContain(shop.name);
        expect(after?.purchases, 'the pack counts its purchase').toBe(1);
        expect(audit, 'the creation is in the audit log').not.toBeNull();
        expect(audit?.actor.role, 'under the finance admin').toBe('finance');
      } finally {
        await cancelDialog(page).catch(() => undefined);
        await retirePack(request, sa, packId ?? (await packsAdm(request, sa)).find((p) => p.slug === slug)?.id);
      }
    },
  );

  wfCase(
    {
      id: 'PCK-002',
      area: AREA,
      kind: 'workflow',
      title: 'A pack bought then edited: what the shop bought does not change, the next purchase is at the new price; the bought pack cannot be deleted (CREDIT_PACK_HAS_PURCHASES), it is deactivated and no longer offered',
      factors: { screen: '/admin/credits', role: 'super_admin', action: 'edit a bought pack (700 → 900 credits, 650 → 800 DA) › delete (refused) › deactivate', merchant: 'bought before the edit, buys again after', catalogue: 'the pack is on sale to every shop during the case', global: 'yes' },
      steps: [
        'A QA pack 700 credits = 650 DA; a shop buys it',
        'Super admin › pack row › Actions › « Modifier le pack »: 900 credits, 800 DA, save',
        'Read the first invoice, ledger line and credits of the shop; what shops are offered now',
        'Row › Actions: read « Supprimer le pack »; ask the deletion to the API',
        'The shop buys the pack again; then Actions › « Désactiver le pack » and confirm',
        'As the owner: the buy dialog, a purchase attempt, the credits',
      ],
      expected:
        'After the edit the slug cannot be changed; the first purchase is untouched: invoice of 650 DA, ledger line of +700, pack credits still 700. Shops are now offered 900 credits for « 800 DA » and the next purchase adds 900 credits with an invoice of 800 DA. « Supprimer le pack » is greyed with « Pack déjà acheté 1 fois : désactivez-le plutôt que de le supprimer. » and the API answers `409 CREDIT_PACK_HAS_PURCHASES {count: 1}`. Deactivated ⇒ the pack is no longer offered or buyable, and the credits already bought stay on the shop.',
      spec: '11 CREDIT_PACK_HAS_PURCHASES (« désactivez-le plutôt que de le supprimer »; English « bought once » / « # times ») · tester point 49 (10/12: « 1 times ») · 03 §28 PCK-01 / PCK-02 · 04 §14 « Credit packs (D40) » (pack credits never expire) · CLAUDE.md rule 7 (row menu with disabled reasons) — what an edit does to past purchases is not ruled (finding)',
    },
    async ({ browser, request, rec }) => {
      const shop = await shopIn(request, 'trial');
      const pack = await mkPack(request, sa);
      const page = await adminPage(browser, sa);
      try {
        const cred0 = await creditsOf(request, shop.owner);
        const started = Date.now();
        await buyPack(request, shop, pack.id);
        const cred1 = await until(() => creditsOf(request, shop.owner), (c) => c.packs.remaining === cred0.packs.remaining + 700, { timeoutMs: 30_000 });
        const inv1 = (await invoicesOf(request, shop.owner)).find((i) => i.kind === 'credit_pack' && Date.parse(i.date) >= started - 60_000)!;
        expect(inv1, 'set-up: the first purchase made its invoice').toBeTruthy();
        // edit
        await openDesk(page);
        const row = page.getByTestId('packs-panel').getByRole('row', { name: new RegExp(esc(pack.name)) });
        await pick(page, row, 'Modifier le pack');
        const dlg = page.getByTestId('dlg-pack');
        await shown(dlg);
        const slugLocked = await dlg.locator('#pk-slug').isDisabled();
        await dlg.locator('#pk-credits').fill('900');
        await dlg.locator('#pk-price').fill('800');
        await rec.shot(page, 'edit-bought-pack');
        const pressed = await submit(page, 'dlg-pack-submit');
        const saved = await shown(page.getByText('Pack enregistré.'), 30_000);
        const edited = await packAdm(request, sa, pack.id);
        const inv1After = (await invoicesOf(request, shop.owner)).find((i) => i.number === inv1.number)!;
        const lines1 = (await ledgerOf(request, shop.owner)).filter((r) => r.action === 'pack_purchase' && Date.parse(r.at) >= started);
        const cred2 = await creditsOf(request, shop.owner);
        const pdf = await invoicePdf(request, shop.owner, inv1After);
        const purchases1 = (await adm<Record<string, unknown>[]>(request, sa, 'GET', `/admin/credit-packs/purchases?pageSize=50&q=${encodeURIComponent(shop.owner.email)}`)).data ?? [];
        const offered = (await publicPacks(request)).find((p) => p.slug === pack.slug) ?? null;
        const audit = await auditLine(request, sa, { action: 'credit_pack.update' }, started, (r) => r.target.id === pack.id);
        rec.seen(`First purchase: invoice ${inv1.number} ${inv1.amount} DA; credits ${credText(cred0)} → ${credText(cred1)}. Edit: slug locked ${slugLocked}; ${pressed}; saved toast: ${saved}; ${packText(edited)}.`);
        rec.seen(`After the edit — invoice ${inv1After.number}: ${inv1After.status} ${inv1After.amount} DA, lines ${JSON.stringify(inv1After.lines)}, PDF ${pdf.status}; ledger: ${ledText(lines1)}; ${credText(cred2)}. Offered now: ${offered ? `${offered.credits} credits = ${offered.priceWebDzd} DA` : 'NOT offered'}. ${auditText(audit)}`);
        rec.note(`The purchase row of the desk after the edit (not ruled: does it keep what was bought?): ${JSON.stringify(purchases1[0] ?? null).slice(0, 400)}`);
        // delete is refused
        await openDesk(page);
        const menu = await openMenu(page, row);
        const menuAll = await text(page.getByRole('menu'), 500);
        await rec.shot(page, 'delete-greyed');
        await closeMenu(page);
        const del = await adm(request, sa, 'DELETE', `/admin/credit-packs/${pack.id}`);
        const delEn = await request.delete(`${API}/admin/credit-packs/${pack.id}`, { headers: { Authorization: `Bearer ${sa.accessToken}`, 'Accept-Language': 'en' } });
        const delEnText = ((await delEn.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message ?? `(${delEn.status()}, no message)`;
        // the next purchase is at the new price
        const again = Date.now();
        const mp = await userPage(browser, shop.owner);
        await openCredits(mp);
        await mp.getByTestId('open-buy-pack').click();
        await shown(mp.getByTestId('buy-pack-dialog'), 20_000);
        const option = await text(mp.locator(`[data-testid="pack-option"][data-pack="${pack.slug}"]`), 200);
        await rec.shot(mp, 'owner-buy-dialog-new-price');
        await cancelDialog(mp);
        await buyPack(request, shop, pack.id);
        const cred3 = await until(() => creditsOf(request, shop.owner), (c) => c.packs.remaining === cred2.packs.remaining + 900, { timeoutMs: 30_000 });
        const inv2 = (await invoicesOf(request, shop.owner)).find((i) => i.kind === 'credit_pack' && i.number !== inv1.number && Date.parse(i.date) >= again - 60_000) ?? null;
        rec.seen(`Row menu: ${menuText(menu)} — « ${menuAll.slice(0, 300)} ». DELETE: ${told(del)}; the same refusal read in English: « ${delEnText} ». Buy dialog now « ${option} »; second purchase: ${credText(cred3)}; invoice ${inv2 ? `${inv2.number} ${inv2.amount} DA ${inv2.status}` : 'NONE'}.`);
        // deactivate through the menu
        await openDesk(page);
        await pick(page, row, 'Désactiver le pack');
        const confirm = page.getByRole('dialog').last();
        const confirmText = await dialogText(page, 400);
        await confirm.getByRole('button', { name: 'Désactiver le pack' }).click();
        const offToast = await shown(page.getByText(new RegExp(`Pack « ${esc(pack.name)} » désactivé`)), 30_000);
        const rowAfter = await text(row, 300);
        const offeredAfter = (await publicPacks(request)).some((p) => p.slug === pack.slug);
        const buyOff = await hit(request, shop.owner, 'POST', '/credits/packs/checkout', { packId: pack.id }, { idem: true });
        await openCredits(mp);
        await mp.getByTestId('open-buy-pack').click();
        await shown(mp.getByTestId('buy-pack-dialog'), 20_000);
        const optionsAfter = await mp.locator('[data-testid="pack-option"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-pack')));
        await cancelDialog(mp);
        const cred4 = await creditsOf(request, shop.owner);
        rec.seen(`Deactivate: confirm « ${confirmText.slice(0, 220)} »; toast shown: ${offToast}; row « ${rowAfter} ». Offered afterwards: ${offeredAfter}; packs in the buy dialog: ${optionsAfter.join(', ')}; purchase attempt: ${said(buyOff)}; ${credText(cred4)}.`);
        expect(slugLocked, 'the slug of an existing pack cannot be changed').toBe(true);
        expect(`${edited?.credits}/${edited?.priceWebDzd}`, 'the edit is saved').toBe('900/800');
        expect(`${inv1After.status}/${inv1After.amount}`, 'the invoice of the first purchase is unchanged').toBe('paid/650');
        expect(lines1.map((r) => r.credits), 'the ledger line of the first purchase is unchanged').toEqual([700]);
        expect(cred2.packs.remaining, 'the credits bought are unchanged by the edit').toBe(cred1.packs.remaining);
        expect(`${offered?.credits}/${offered?.priceWebDzd}`, 'shops are offered the new content at the new price').toBe('900/800');
        expect(option, 'the buy dialog shows « 800 DA »').toMatch(daRe(800));
        expect(menu.find((i) => i.name.startsWith('Supprimer le pack'))?.disabled, '« Supprimer le pack » is greyed once bought').toBe(true);
        expect(menuAll, 'the menu says why, with the count').toMatch(/Pack déjà acheté 1 fois : désactivez-le plutôt que de le supprimer/);
        expect(`${del.status} ${del.code} ${JSON.stringify(del.params)}`, 'the API refuses the deletion').toBe('409 CREDIT_PACK_HAS_PURCHASES {"count":1}');
        expect(delEnText, 'in English one purchase reads « once », never « 1 times »').toMatch(/bought once/);
        expect(cred3.packs.remaining - cred2.packs.remaining, 'the next purchase adds the new number of credits').toBe(900);
        expect(`${inv2?.status}/${inv2?.amount}`, 'its invoice is at the new price').toBe('paid/800');
        expect(offeredAfter, 'a deactivated pack is no longer offered').toBe(false);
        expect(optionsAfter, 'nor shown in the buy dialog').not.toContain(pack.slug);
        expect(buyOff.status, 'nor buyable').toBeGreaterThanOrEqual(400);
        expect(cred4.packs.remaining, 'the credits already bought stay on the shop').toBe(cred3.packs.remaining);
      } finally {
        await cancelDialog(page).catch(() => undefined);
        await retirePack(request, sa, pack.id);
      }
    },
  );

  wfCase(
    {
      id: 'PCK-003',
      area: AREA,
      kind: 'workflow',
      title: 'A pack never bought is deleted from its menu after a confirmation; an inactive pack is not offered to shops; « Réactiver le pack » puts it back on sale',
      factors: { screen: '/admin/credits', role: 'finance', action: 'reactivate › deactivate › delete (never bought)', pack: 'created inactive', catalogue: 'the pack is on sale between « Réactiver » and « Désactiver »', global: 'yes' },
      steps: [
        'A QA pack created INACTIVE, never bought',
        'Read what shops are offered; finance › row › Actions › « Réactiver le pack », confirm; read again; « Désactiver le pack »',
        'Row › Actions › « Supprimer le pack »: read the confirmation, cancel; then confirm',
        'Read the list, what shops are offered and the audit log',
      ],
      expected:
        'An inactive pack is not offered to shops; reactivated it is on sale again, deactivated it is off. A pack never bought can be deleted (only a bought one is refused): a confirmation is asked first; cancelled ⇒ the pack stays; confirmed ⇒ the row is gone and the pack is offered nowhere. The deletion is audited.',
      spec: '11 CREDIT_PACK_HAS_PURCHASES (only a bought pack is refused; « deactivate » is the other way) · 03 §28 PCK-01 (`isActive`, `visibleWeb`) · 12 GLOBAL (confirmation before a destructive action) · CLAUDE.md rule 9 (audit) — the delete route, the menu items and their wording are not described in 06 / 12 (finding)',
    },
    async ({ browser, request, rec }) => {
      const fin = await admin(request, 'finance');
      const pack = await mkPack(request, sa, { isActive: false });
      const page = await adminPage(browser, fin);
      try {
        const started = Date.now();
        await openDesk(page);
        const row = page.getByTestId('packs-panel').getByRole('row', { name: new RegExp(esc(pack.name)) });
        const rowInactive = await text(row, 300);
        const offered0 = (await publicPacks(request)).some((p) => p.slug === pack.slug);
        const menu0 = await pick(page, row, 'Réactiver le pack');
        const onText = await dialogText(page, 400);
        await page.getByRole('dialog').last().getByRole('button', { name: 'Réactiver le pack' }).click();
        const onToast = await shown(page.getByText(new RegExp(`Pack « ${esc(pack.name)} » réactivé`)), 30_000);
        const offered1 = (await publicPacks(request)).some((p) => p.slug === pack.slug);
        const rowActive = await text(row, 300);
        await pick(page, row, 'Désactiver le pack');
        await page.getByRole('dialog').last().getByRole('button', { name: 'Désactiver le pack' }).click();
        await shown(page.getByText(new RegExp(`Pack « ${esc(pack.name)} » désactivé`)), 30_000);
        const offered2 = (await publicPacks(request)).some((p) => p.slug === pack.slug);
        rec.seen(`Inactive row « ${rowInactive} »; menu: ${menuText(menu0)}; offered: ${offered0}. « Réactiver »: confirm « ${onText.slice(0, 200)} »; toast shown: ${onToast}; offered: ${offered1}; row « ${rowActive} ». After « Désactiver »: offered ${offered2}.`);
        // delete: cancel first
        const menu = await pick(page, row, 'Supprimer le pack');
        const delText = await dialogText(page, 400);
        await rec.shot(page, 'delete-pack-confirm');
        await cancelDialog(page);
        const stillThere = !!(await packAdm(request, sa, pack.id));
        await pick(page, row, 'Supprimer le pack');
        await page.getByRole('dialog').last().getByRole('button', { name: 'Supprimer', exact: true }).click();
        const delToast = await shown(page.getByText(new RegExp(`Pack « ${esc(pack.name)} » supprimé`)), 30_000);
        const rowGone = await gone(row, 20_000);
        const after = await packAdm(request, sa, pack.id);
        const offered3 = (await publicPacks(request)).some((p) => p.slug === pack.slug);
        const audits = (await auditOf(request, sa, { entity: 'CreditPack' })).filter((r) => Date.parse(r.at) >= started - 2_000 && r.target.id === pack.id);
        const aDel = await auditLine(request, sa, { action: 'credit_pack.delete' }, started, (r) => r.target.id === pack.id);
        rec.seen(`Delete — menu: ${menuText(menu)}; confirm « ${delText.slice(0, 260)} »; after « Annuler » the pack is still there: ${stillThere}. Confirmed: toast shown ${delToast}; row gone ${rowGone}; in the admin list: ${after ? packText(after) : 'no'}; offered: ${offered3}.`);
        rec.seen(`Audit lines of the pack: ${audits.map((r) => r.action).join(', ') || 'none found by entity'}. ${auditText(aDel)}`);
        expect(offered0, 'an inactive pack is not offered to shops').toBe(false);
        expect(offered1, '« Réactiver le pack » puts it back on sale').toBe(true);
        expect(offered2, '« Désactiver le pack » takes it off').toBe(false);
        expect(menu.find((i) => i.name.startsWith('Supprimer le pack'))?.disabled, 'a pack never bought can be deleted').toBe(false);
        expect(delText.length, 'a confirmation is asked before deleting').toBeGreaterThan(10);
        expect(stillThere, '« Annuler » deletes nothing').toBe(true);
        expect(after, 'the pack is deleted').toBeNull();
        expect(offered3, 'and offered nowhere').toBe(false);
        expect(aDel, 'the deletion is in the audit log').not.toBeNull();
      } finally {
        await cancelDialog(page).catch(() => undefined);
        await retirePack(request, sa, pack.id);
      }
    },
  );

  wfCase(
    {
      id: 'PCK-004',
      area: AREA,
      kind: 'workflow',
      title: 'A 30 % code for Starter and Pro: the owner sees 1 900 → 1 330 DA before paying, the invoice is of 1 330 DA, the desk counts the use; the same shop cannot use it again and the next payment is 1 900 DA',
      factors: { screen: '/admin/credits (promo codes)', role: 'finance', action: 'create code (dialog) › merchant uses it › reuse', code: 'percent_discount 30, plans Starter and Pro, first payment only', merchant: 'shop in trial → Starter monthly', global: 'no' },
      steps: [
        'Finance admin › « + Code promo »: code, « % remise » 30, plans Starter and Pro, « Créer le code »',
        'As the owner: Plan & facturation › Starter › type the code › « Appliquer »; read the amounts',
        'Pay (fake gateway); read the invoice and the next payment',
        'Desk: the row of the code, « Utilisations »',
        'Same shop: the code again; then another discount code',
      ],
      expected:
        'The code is created and listed ACTIF (« −30 % », starter & pro, 0 use). In « Changer de plan » the owner sees the price before the code struck through (1 900) and « 1 330 » to pay. Paid ⇒ invoice of 1 330 DA showing the discount; the code counts 1 use and « Utilisations » lists the shop. With no periods the discount is for the first payment only: the next payment is « 1 900 DA ». The same shop using it again ⇒ `PROMO_ALREADY_USED` « Code déjà utilisé sur cet espace. ». The finished discount does not block another code (02/12).',
      spec: '03 §28 PRM-01 / PRM-02 · 04 §14 « Promo codes (D57) » (periods; UX-132) · 13 AT-PRM-01 · 11 PROMO_ALREADY_USED · 12 §26 Credit packs & promos',
    },
    async ({ browser, request, rec }) => {
      const fin = await admin(request, 'finance');
      const shop = await shopIn(request, 'trial');
      const page = await adminPage(browser, fin);
      const code = `QAADM${tag().toUpperCase()}`;
      let promoId: string | undefined;
      const other = await mkPromo(request, sa, { value: 10 });
      try {
        const plans = await publicPlans(request);
        const starter = plans.find((p) => p.slug === 'starter')!;
        const pro = plans.find((p) => p.slug === 'pro')!;
        const started = Date.now();
        await openDesk(page);
        await page.getByTestId('new-promo').click();
        const dlg = page.getByTestId('promo-form');
        await shown(dlg);
        await dlg.locator('#promo-code').fill(code);
        await dlg.locator('#promo-kind').selectOption('percent_discount');
        await dlg.locator('#promo-value').fill('30');
        for (const planName of ['Starter', 'Pro']) await dlg.locator('#promo-plans').getByLabel(planName, { exact: true }).check();
        await rec.shot(page, 'new-code-dialog');
        const pressed = await submit(page, 'promo-form-submit');
        const savedToast = await shown(page.getByText(`Code ${code} enregistré.`), 30_000);
        const row = page.getByTestId('promos-panel').getByRole('row', { name: new RegExp(code) });
        const rowShown = await shown(row, 20_000);
        const rowText = await text(row, 300);
        const made = await promoAdm(request, sa, code);
        promoId = made?.id;
        rec.seen(`Create: ${pressed}; toast shown: ${savedToast}; row shown: ${rowShown} « ${rowText} ». ${promoText(made)}.`);
        // the owner applies it
        const mp = await userPage(browser, shop.owner);
        const applied = await codeInDialog(mp, 'starter', code);
        const before = await text(mp.getByTestId('change-before-promo'), 80);
        const payButton = await text(mp.getByTestId('change-submit'), 80);
        await rec.shot(mp, 'owner-code-applied');
        await cancelDialog(mp);
        const co = await hit<{ checkoutUrl: string | null }>(request, shop.owner, 'POST', '/billing/checkout', { planId: starter.id, cycle: 'monthly', promoCode: code }, { idem: true });
        if (co.data?.checkoutUrl) await decide(request, shop.owner, co.data.checkoutUrl, 'paid');
        const sub = await until(() => subOf(request, shop.owner), (s) => s.plan.slug === 'starter' && s.status === 'active', { timeoutMs: 30_000 });
        const inv = (await invoicesOf(request, shop.owner)).find((i) => i.kind === 'subscription' && i.status === 'paid' && Date.parse(i.date) >= started - 60_000) ?? null;
        const usedPromo = await until(() => promoAdm(request, sa, code), (p) => (p?.uses ?? 0) === 1, { timeoutMs: 15_000 });
        const reds = (await adm<{ workspace: { name: string } }[]>(request, sa, 'GET', `/admin/promo-codes/${promoId}/redemptions`)).data ?? [];
        await openDesk(page);
        const rowUsed = await text(row, 300);
        await pick(page, row, /Utilisations/);
        await shown(page.getByRole('dialog'));
        const redDialog = await dialogText(page, 500);
        await rec.shot(page, 'redemptions-dialog');
        await cancelDialog(page);
        const reuse = await hit(request, shop.owner, 'POST', '/billing/promo/validate', { code, planId: starter.id });
        const reuseUi = await codeInDialog(mp, 'pro', code);
        await cancelDialog(mp);
        const second = await hit(request, shop.owner, 'POST', '/billing/promo/validate', { code: other.code, planId: pro.id });
        rec.seen(`Owner's dialog with the code: « ${applied.slice(0, 380)} »; price before the code « ${before} »; pay button « ${payButton} ». Checkout: ${said(co)}. ${subText(sub)}; next payment ${sub.nextPayment ? `${sub.nextPayment.amount} DA on ${day(sub.nextPayment.at)}` : 'none'}. Invoice: ${inv ? `${inv.number} ${inv.amount} DA, lines ${JSON.stringify(inv.lines)}` : 'NONE'}.`);
        rec.seen(`Desk: ${promoText(usedPromo)}; row « ${rowUsed} »; « Utilisations » dialog « ${redDialog.slice(0, 260)} »; redemptions by the API: ${reds.map((r) => r.workspace.name).join(', ') || 'none'}.`);
        rec.seen(`Same shop, same code: ${said(reuse)}; in the dialog « ${reuseUi.slice(0, 260)} ». Another code after the finished discount: ${said(second)}.`);
        expect(made?.state, 'the code is created ACTIF').toBe('active');
        expect(rowText, 'the row shows the effect and the plans').toMatch(/−30 %[\s\S]*starter & pro/i);
        expect(before, 'the owner sees the price before the code').toMatch(amountRe(1900));
        expect(`${applied} ${payButton}`, 'and what is to pay: 1 330').toMatch(amountRe(1330));
        expect(inv?.amount, 'the invoice is of 1 330 DA').toBe(1330);
        expect(JSON.stringify(inv?.lines ?? []), 'the invoice shows the discount').toMatch(new RegExp(`${code}|remise|-570|30\\s?%`, 'i'));
        expect(usedPromo?.uses, 'the code counts one use').toBe(1);
        expect(reds.map((r) => r.workspace.name), '« Utilisations » lists the shop').toEqual([shop.name]);
        expect(redDialog, 'the dialog names the shop').toContain(shop.name);
        expect(sub.nextPayment?.amount, 'the discount is for the first payment only').toBe(1900);
        expect(`${reuse.status} ${reuse.code}`, 'the same shop cannot use the code again').toBe('409 PROMO_ALREADY_USED');
        expect(reuseUi, 'the dialog says so').toContain('Code déjà utilisé sur cet espace.');
        expect(second.status, 'a finished discount does not block another code').toBe(200);
      } finally {
        await cancelDialog(page).catch(() => undefined);
        await retirePromo(request, sa, promoId ?? (await promoAdm(request, sa, code))?.id);
        await retirePromo(request, sa, other.id);
      }
    },
  );

  wfCase(
    {
      id: 'PCK-005',
      area: AREA,
      kind: 'workflow',
      title: 'What the owner reads for a code that cannot be used: unknown, deactivated by an admin, expired, not started, for another plan',
      factors: { screen: '/admin/credits (promo codes)', role: 'super_admin', action: 'deactivate a code (menu + confirmation); validity window; plan list', code: 'unknown · deactivated · ended yesterday · starts tomorrow · Pro only', merchant: 'shop in trial choosing Starter', global: 'no' },
      steps: [
        'Four QA codes: one active then deactivated from its row menu, one ended yesterday, one starting tomorrow, one for the Pro plan only',
        'Read the pills of the rows on the desk',
        'As the owner: Plan & facturation › Starter › type each code (and an unknown one) › « Appliquer »',
        'Try to pay with each code',
      ],
      expected:
        '« Désactiver » asks a confirmation, then the row reads DÉSACTIVÉ; the code ended yesterday reads EXPIRÉ. The owner reads, inside the dialog: unknown ⇒ « Code promo inconnu. » (`PROMO_INVALID`); deactivated ⇒ `PROMO_INVALID`; ended ⇒ « Code promo expiré. » (`410 PROMO_EXPIRED`); out of its window because not started ⇒ `PROMO_EXPIRED`; for another plan ⇒ « Code valable uniquement pour Pro. » (`PROMO_PLAN_MISMATCH {plans}`, plan names). No discount is applied and paying with any of them is refused with the same code; the uses stay at 0.',
      spec: '13 AT-PRM-01 · 04 §14 « Promo codes (D57) » · 03 §28 PRM-02 · 11 PROMO_INVALID / PROMO_EXPIRED / PROMO_PLAN_MISMATCH · 12 GLOBAL (confirmation before promo deactivation)',
    },
    async ({ browser, request, rec }) => {
      const shop = await shopIn(request, 'trial');
      const page = await adminPage(browser, sa);
      const off = await mkPromo(request, sa);
      const soon = await mkPromo(request, sa, { validFrom: dayPlus(1), validTo: dayPlus(20) });
      const proOnly = await mkPromo(request, sa, { planSlugs: ['pro'] });
      // a code already over: created with a window in the past when the API accepts it, else its window is moved back
      let ended = (await adm<{ id: string; code: string }>(request, sa, 'POST', '/admin/promo-codes', { code: `QAADM${tag().toUpperCase()}`, kind: 'percent_discount', value: 30, planSlugs: [], target: 'all', perWorkspaceLimit: 1, validFrom: dayPlus(-10), validTo: dayPlus(-1) })).data;
      let endedHow = 'created with a past window';
      if (!ended?.id) {
        ended = await mkPromo(request, sa, { validFrom: dayPlus(-1), validTo: dayPlus(5) });
        await sql(`UPDATE "PromoCode" SET "validFrom" = now() - interval '10 days', "validTo" = now() - interval '1 day' WHERE "id" = $1::uuid`, ended.id);
        endedHow = 'a past window is refused at creation: the window was moved back in the database';
      }
      try {
        const starter = (await publicPlans(request)).find((p) => p.slug === 'starter')!;
        // deactivate through the menu
        await openDesk(page);
        const row = page.getByTestId('promos-panel').getByRole('row', { name: new RegExp(off.code) });
        const menu = await pick(page, row, 'Désactiver');
        const confirmText = await dialogText(page, 300);
        await rec.shot(page, 'deactivate-code-confirm');
        await page.getByRole('dialog').last().getByRole('button', { name: 'Désactiver', exact: true }).click();
        const offToast = await shown(page.getByText(`Code ${off.code} désactivé.`), 30_000);
        const pills: Record<string, string> = {};
        for (const [k, c] of [['deactivated', off.code], ['ended', ended.code], ['not started', soon.code], ['Pro only', proOnly.code]] as const) pills[k] = await text(page.getByTestId('promos-panel').getByRole('row', { name: new RegExp(c) }).locator('[data-pill]'), 30);
        await rec.shot(page, 'promo-pills');
        rec.seen(`« Désactiver »: menu ${menuText(menu)}; confirm « ${confirmText} »; toast shown: ${offToast}. Pills — ${Object.entries(pills).map(([k, v]) => `${k}: ${v}`).join(' · ')}. The ended code: ${endedHow}.`);
        const mp = await userPage(browser, shop.owner);
        const tries: [string, string][] = [['unknown', `QAADMNOPE${tag().toUpperCase()}`], ['deactivated', off.code], ['ended', ended.code], ['not started', soon.code], ['Pro only', proOnly.code]];
        const got: Record<string, { api: Answer; ui: string; pay: Answer<{ checkoutUrl: string | null } | null> }> = {};
        for (const [k, c] of tries) {
          const api = await hit(request, shop.owner, 'POST', '/billing/promo/validate', { code: c, planId: starter.id });
          const ui = await codeInDialog(mp, 'starter', c);
          if (k === 'Pro only') await rec.shot(mp, 'owner-code-other-plan');
          await cancelDialog(mp);
          const pay = await hit<{ checkoutUrl: string | null }>(request, shop.owner, 'POST', '/billing/checkout', { planId: starter.id, cycle: 'monthly', promoCode: c }, { idem: true });
          if (pay.data?.checkoutUrl) await decide(request, shop.owner, pay.data.checkoutUrl, 'expired');
          got[k] = { api, ui, pay };
          rec.seen(`${k} (${c}): validate ${said(api)}; the dialog reads « ${ui.slice(0, 240)} »; paying with it: ${said(pay)}${pay.data?.checkoutUrl ? ' — A CHECKOUT WAS OPENED' : ''}.`);
        }
        const sub = await subOf(request, shop.owner);
        const uses = (await Promise.all([off, ended, soon, proOnly].map((c) => promoAdm(request, sa, c.code)))).map((p) => p?.uses ?? -1);
        rec.seen(`Shop afterwards: ${subText(sub)}. Uses of the four codes: ${uses.join(', ')}.`);
        if (got['not started']!.api.code === 'PROMO_EXPIRED') rec.note(`A code that has not started yet reads « ${got['not started']!.api.message} »: the specs give one code for the whole window (PROMO_EXPIRED) and no wording for « not started ».`);
        expect(pills.deactivated, 'the deactivated code reads DÉSACTIVÉ').toMatch(/DÉSACTIVÉ/);
        expect(pills.ended, 'the ended code reads EXPIRÉ').toMatch(/EXPIRÉ/);
        expect(`${got.unknown!.api.status} ${got.unknown!.api.code}`, 'unknown ⇒ PROMO_INVALID').toBe('422 PROMO_INVALID');
        expect(got.unknown!.ui, 'the owner reads « Code promo inconnu. »').toContain('Code promo inconnu.');
        expect(got.deactivated!.api.code, 'deactivated ⇒ PROMO_INVALID').toBe('PROMO_INVALID');
        expect(`${got.ended!.api.status} ${got.ended!.api.code}`, 'ended ⇒ PROMO_EXPIRED').toBe('410 PROMO_EXPIRED');
        expect(got.ended!.ui, 'the owner reads « Code promo expiré. »').toContain('Code promo expiré.');
        expect(got['not started']!.api.code, 'out of its window ⇒ PROMO_EXPIRED').toBe('PROMO_EXPIRED');
        expect(`${got['Pro only']!.api.status} ${got['Pro only']!.api.code}`, 'another plan ⇒ PROMO_PLAN_MISMATCH').toBe('422 PROMO_PLAN_MISMATCH');
        expect(got['Pro only']!.ui, 'the owner reads the plan the code is for').toContain('Code valable uniquement pour Pro.');
        expect(Object.values(got).map((g) => g.pay.code), 'paying with any of them is refused with the same code').toEqual(Object.values(got).map((g) => g.api.code));
        expect(Object.values(got).some((g) => !!g.pay.data?.checkoutUrl), 'no checkout is opened').toBe(false);
        expect(sub.status, 'the shop is unchanged').toBe('trial');
        expect(uses, 'no use is counted').toEqual([0, 0, 0, 0]);
      } finally {
        await cancelDialog(page).catch(() => undefined);
        for (const c of [off, ended, soon, proOnly]) await retirePromo(request, sa, c?.id);
      }
    },
  );

  wfCase(
    {
      id: 'PCK-006',
      area: AREA,
      kind: 'workflow',
      title: 'A code limited to 1 use and two shops: the payment page one shop has open holds the use, the other is told the code can no longer be used; freed when that payment fails; used for good once paid (pill UTILISÉ)',
      factors: { screen: '/admin/credits (promo codes)', role: 'super_admin', action: 'code with « Limite » 1', code: 'percent_discount 30, maxUses 1', merchant: 'two shops in trial, one with an open payment page', global: 'no' },
      steps: [
        'A QA code with a limit of 1 use',
        'Shop A opens the payment of Starter with the code and does not pay yet',
        'Shop B types the code and tries to pay with it',
        'The payment of A fails; B tries again and pays',
        'A tries the code again; read the row of the code on the desk',
      ],
      expected:
        'While A\'s discounted payment page can still be paid, it holds the only use: B is refused with `410 PROMO_LIMIT_REACHED` « Ce code ne peut plus être utilisé : ses utilisations sont prises (un paiement encore ouvert peut retenir la dernière). » (typing it and paying with it). When A\'s payment fails the use is freed: B may use the code and pays 1 330 DA. The code then counts 1 / 1, reads UTILISÉ on the desk, and A is refused with `PROMO_LIMIT_REACHED`.',
      spec: '04 §14 « Promo codes (D57) » (uses < maxUses counted under the code\'s lock; an open discounted checkout holds one use, freed when it fails or expires — UX-124) · 13 AT-PRM-01 · 11 PROMO_LIMIT_REACHED',
    },
    async ({ browser, request, rec }) => {
      const a = await shopIn(request, 'trial');
      const b = await shopIn(request, 'trial', { not: [a] });
      const code = await mkPromo(request, sa, { maxUses: 1 });
      const page = await adminPage(browser, sa);
      try {
        const starter = (await publicPlans(request)).find((p) => p.slug === 'starter')!;
        const pay = (s: Shop) => hit<{ checkoutUrl: string | null }>(request, s.owner, 'POST', '/billing/checkout', { planId: starter.id, cycle: 'monthly', promoCode: code.code }, { idem: true });
        const check = (s: Shop) => hit(request, s.owner, 'POST', '/billing/promo/validate', { code: code.code, planId: starter.id });
        const openA = await pay(a);
        expect(openA.data?.checkoutUrl, `set-up: shop A opened a payment with the code (${said(openA)})`).toBeTruthy();
        const bTyped = await check(b);
        const mb = await userPage(browser, b.owner);
        const bUi = await codeInDialog(mb, 'starter', code.code);
        await rec.shot(mb, 'shop-b-code-held');
        await cancelDialog(mb);
        const bPay = await pay(b);
        if (bPay.data?.checkoutUrl) await decide(request, b.owner, bPay.data.checkoutUrl, 'expired');
        const held = await promoAdm(request, sa, code.code);
        rec.seen(`A opened a payment with the code (${said(openA)}), unpaid. B types it: ${said(bTyped)}; B's dialog « ${bUi.slice(0, 240)} »; B pays with it: ${said(bPay)}${bPay.data?.checkoutUrl ? ' — A CHECKOUT WAS OPENED' : ''}. Desk meanwhile: ${promoText(held)}.`);
        // A's payment fails: the use is freed
        const failed = await decide(request, a.owner, openA.data!.checkoutUrl!, 'failed');
        const bFree = await until(() => check(b), (r) => r.status === 200, { timeoutMs: 20_000 });
        const bPay2 = await pay(b);
        if (bPay2.data?.checkoutUrl) await decide(request, b.owner, bPay2.data.checkoutUrl, 'paid');
        const subB = await until(() => subOf(request, b.owner), (s) => s.plan.slug === 'starter' && s.status === 'active', { timeoutMs: 30_000 });
        const invB = (await invoicesOf(request, b.owner)).find((i) => i.kind === 'subscription' && i.status === 'paid') ?? null;
        const used = await until(() => promoAdm(request, sa, code.code), (p) => p?.state === 'used', { timeoutMs: 15_000 });
        const aAfter = await check(a);
        const subA = await subOf(request, a.owner);
        await openDesk(page);
        const row = page.getByTestId('promos-panel').getByRole('row', { name: new RegExp(code.code) });
        const rowText = await text(row, 300);
        const menu = await openMenu(page, row);
        await rec.shot(page, 'code-used-up');
        await closeMenu(page);
        rec.seen(`A's payment fails (${said(failed)}). B types the code again: ${said(bFree)}; B pays: ${said(bPay2)}; ${subText(subB)}; invoice ${invB ? `${invB.amount} DA` : 'NONE'}.`);
        rec.seen(`Desk: ${promoText(used)}; row « ${rowText} »; menu: ${menuText(menu)}. A types the code now: ${said(aAfter)}; A is still ${subA.plan.slug}/${subA.status}.`);
        expect(`${bTyped.status} ${bTyped.code}`, 'the open payment of A holds the only use: B is refused').toBe('410 PROMO_LIMIT_REACHED');
        expect(bUi.replace(/\s+/g, ' '), 'B reads the sentence of the catalogue (11 PROMO_LIMIT_REACHED, wording of 10/12)').toContain('Ce code ne peut plus être utilisé : ses utilisations sont prises (un paiement encore ouvert peut retenir la dernière).');
        expect(`${bPay.code}/${!!bPay.data?.checkoutUrl}`, 'B cannot pay with it either').toBe('PROMO_LIMIT_REACHED/false');
        expect(bFree.status, 'the use is freed when the payment of A fails').toBe(200);
        expect(invB?.amount, 'B pays with the discount').toBe(1330);
        expect(`${used?.uses}/${used?.maxUses}/${used?.state}`, 'the code is used up').toBe('1/1/used');
        expect(rowText, 'the row reads UTILISÉ').toMatch(/UTILISÉ/);
        expect(aAfter.code, 'A is now refused').toBe('PROMO_LIMIT_REACHED');
        expect(subA.status, 'A was never charged nor changed').toBe('trial');
      } finally {
        await retirePromo(request, sa, code.id);
      }
    },
  );

  wfCase(
    {
      id: 'PCK-007',
      area: AREA,
      kind: 'workflow',
      title: 'A credits code usable twice per shop gives its credits at once, twice and not a third time; a trial-days code moves the end of a trial and gives nothing to a shop that is not in trial',
      factors: { screen: '/admin/credits (promo codes)', role: 'super_admin', action: 'codes « Crédits offerts » (250, 2 per shop) and « Jours d\'essai » (7)', merchant: 'shop in trial · shop on Starter', global: 'no' },
      steps: [
        'A QA code of 250 credits with « Par espace » = 2; a QA code of 7 trial days',
        'As the owner of a shop in trial: Plan & facturation › a plan › type the credits code › « Utiliser le code »',
        'Use it a second time, then a third',
        'Use the trial-days code on the shop in trial, then on a shop on Starter',
        'Read the credits, the ledger, the desk (uses, « Utilisations »)',
      ],
      expected:
        'The credits code needs no plan change: « Utiliser le code » adds 250 credits at once (toast « 250 crédits ajoutés à votre solde »), ledger line `grant` in the plan bucket with the reason `promo:<CODE>`. The second use adds 250 more; the third is refused (`PROMO_ALREADY_USED`). The desk counts 2 uses and lists two rows for the shop. The trial-days code moves the end of the trial and of the period 7 days later for a shop in trial; a shop that is not in trial gets no extension and its period does not move.',
      spec: '04 §14 « Promo codes (D57) » (credits codes credit the ledger immediately; `perWorkspaceLimit ≥ 2` = one redemption row per use; `trial_extension` on a `status=trial` subscription) · 13 AT-PRM-01 (limit 2 works twice, not three times) · 03 §28 PRM-01 — the refusal code of a trial code on a shop not in trial is not ruled (finding)',
    },
    async ({ browser, request, rec }) => {
      const trial = await shopIn(request, 'trial');
      const paid = await shopIn(request, 'starter', { not: [trial] });
      const credits = await mkPromo(request, sa, { kind: 'credits', value: 250, perWorkspaceLimit: 2 });
      const days = await mkPromo(request, sa, { kind: 'trial_extension', value: 7 });
      const page = await adminPage(browser, sa);
      try {
        const started = Date.now();
        const cred0 = await creditsOf(request, trial.owner);
        const sub0 = await subOf(request, trial.owner);
        const mp = await userPage(browser, trial.owner);
        const typed = await codeInDialog(mp, 'starter', credits.code);
        const redeemButton = await shown(mp.getByTestId('promo-redeem'), 10_000);
        if (redeemButton) await mp.getByTestId('promo-redeem').click();
        const toastShown = await shown(mp.getByText(/250 crédits ajoutés à votre solde/), 20_000);
        await rec.shot(mp, 'owner-credits-code-used');
        await cancelDialog(mp);
        const cred1 = await until(() => creditsOf(request, trial.owner), (c) => c.total === cred0.total + 250, { timeoutMs: 20_000 });
        const second = await hit(request, trial.owner, 'POST', '/billing/promo/redeem', { code: credits.code }, { idem: true });
        const cred2 = await until(() => creditsOf(request, trial.owner), (c) => c.total === cred0.total + 500, { timeoutMs: 20_000 });
        const third = await hit(request, trial.owner, 'POST', '/billing/promo/redeem', { code: credits.code }, { idem: true });
        const cred3 = await creditsOf(request, trial.owner);
        const lines = (await admLedger(request, sa, trial)).filter((r) => Date.parse(r.at) >= started && (r.reason ?? '') === `promo:${credits.code}`);
        const promo = await promoAdm(request, sa, credits.code);
        const reds = (await adm<{ workspace: { name: string } }[]>(request, sa, 'GET', `/admin/promo-codes/${credits.id}/redemptions`)).data ?? [];
        await openCredits(mp);
        const ledgerUi = await text(mp.locator('[data-testid="ledger-row"]').first(), 250);
        await rec.shot(mp, 'owner-ledger-promo');
        await openDesk(page);
        const rowText = await text(page.getByTestId('promos-panel').getByRole('row', { name: new RegExp(credits.code) }), 300);
        rec.seen(`Credits code in the dialog: « ${typed.slice(0, 260)} »; « Utiliser le code » offered: ${redeemButton}; toast shown: ${toastShown}. Credits ${credText(cred0)} → ${credText(cred1)} → second use (${said(second)}) ${credText(cred2)} → third use (${said(third)}) ${credText(cred3)}.`);
        rec.seen(`Ledger (platform view): ${admLedText(lines)}; first row of the owner's ledger « ${ledgerUi} ». Desk: ${promoText(promo)}; row « ${rowText} »; redemptions: ${reds.map((r) => r.workspace.name).join(', ') || 'none'}.`);
        // trial days
        const t1 = await hit(request, trial.owner, 'POST', '/billing/promo/redeem', { code: days.code }, { idem: true });
        const sub1 = await until(() => subOf(request, trial.owner), (s) => daysBetween(sub0.trialEndsAt!, s.trialEndsAt!) === 7, { timeoutMs: 15_000 });
        const paid0 = await subOf(request, paid.owner);
        const pCheck = await hit(request, paid.owner, 'POST', '/billing/promo/validate', { code: days.code });
        const p1 = await hit(request, paid.owner, 'POST', '/billing/promo/redeem', { code: days.code }, { idem: true });
        const paid1 = await subOf(request, paid.owner);
        rec.seen(`Trial-days code on the trial shop: ${said(t1)}; trial end ${day(sub0.trialEndsAt)} → ${day(sub1.trialEndsAt)}; period end ${day(sub0.currentPeriodEnd)} → ${day(sub1.currentPeriodEnd)}. On the Starter shop: typed ${said(pCheck)}, used ${said(p1)}; period end ${day(paid0.currentPeriodEnd)} → ${day(paid1.currentPeriodEnd)}.`);
        expect(redeemButton, 'a credits code is used on its own, without changing plan').toBe(true);
        expect(toastShown, 'the owner reads that 250 credits were added').toBe(true);
        expect(cred1.total - cred0.total, 'the first use gives 250 credits at once').toBe(250);
        expect(`${second.status}/${cred2.total - cred0.total}`, 'the second use gives 250 more').toBe('200/500');
        expect(`${third.status} ${third.code}`, 'the third use is refused').toBe('409 PROMO_ALREADY_USED');
        expect(cred3.total, 'and gives nothing').toBe(cred2.total);
        expect(lines.map((r) => `${r.action}/${r.bucket}/${r.credits}/${r.reason}`), 'two ledger lines grant, plan bucket, reason promo:<CODE>').toEqual([`grant/plan/250/promo:${credits.code}`, `grant/plan/250/promo:${credits.code}`]);
        expect(promo?.uses, 'the desk counts 2 uses').toBe(2);
        expect(reds.length, 'one redemption row per use').toBe(2);
        expect(daysBetween(sub0.trialEndsAt!, sub1.trialEndsAt!), 'the trial ends 7 days later').toBe(7);
        expect(daysBetween(sub0.currentPeriodEnd, sub1.currentPeriodEnd), 'so does the period').toBe(7);
        expect(p1.status, 'a shop that is not in trial gets no extension').toBeGreaterThanOrEqual(400);
        expect(sameDay(paid0.currentPeriodEnd, paid1.currentPeriodEnd), 'its period does not move').toBe(true);
      } finally {
        await retirePromo(request, sa, credits.id);
        await retirePromo(request, sa, days.id);
      }
    },
  );

  wfCase(
    {
      id: 'PCK-008',
      area: AREA,
      kind: 'workflow',
      title: 'The code dialog says what to fix before sending (150 %, end before start, code already taken) and keeps what was typed; editing a code keeps « end after start »; what a used code and the list filters do is recorded',
      factors: { screen: '/admin/credits (promo codes)', role: 'finance', action: 'create (dialog) refusals · edit a code (limit, dates) · used code and URL filters recorded', input: '150 % · end before start · taken code', global: 'no' },
      steps: [
        'Finance admin › « + Code promo »: an existing code, « % remise » 150',
        'Value 20; validity ending before it starts',
        'Valid dates; « Créer le code » with the taken code; then a free code',
        'A code already used by a shop › Actions › « Modifier ✎ »: read the fields, change the limit, save; ask the API to change its value and to end before it starts',
        'Open the address with state=used, then kind=credits; reload',
      ],
      expected:
        '150 % ⇒ told under the value (1 to 100 %) before sending and the code cannot be sent; an end before the start ⇒ told under the dates; a code already taken ⇒ refused with « Déjà utilisé » under « Code », the dialog stays open with the value typed. The free code is created. Editing a code: its limit can be changed, and an end before the start is refused (`validation.end_before_start`). Recorded, not ruled by the specs: whether type / value of a used code can still change, and the filters `state` / `kind` of the list.',
      spec: '12 §26 Credit packs & promos (said under the field before submit: 1–100 %, end day not before the start day, a taken code « Déjà utilisé » under Code — ADMIN-08) · 04 §14 « Promo codes (D57) » (editing keeps « end after start », `validation.end_before_start`) · 06 §8.11 (`PATCH /admin/promo-codes/:id`)',
    },
    async ({ browser, request, rec }) => {
      const fin = await admin(request, 'finance');
      const shop = await shopIn(request, 'trial');
      const page = await adminPage(browser, fin);
      const existing = await mkPromo(request, sa);
      const usedCode = await mkPromo(request, sa, { kind: 'credits', value: 120 });
      const fresh = `QAADM${tag().toUpperCase()}`;
      let freshId: string | undefined;
      try {
        const use = await hit(request, shop.owner, 'POST', '/billing/promo/redeem', { code: usedCode.code }, { idem: true });
        expect(use.status, `set-up: the shop used the credits code (${said(use)})`).toBeLessThan(300);
        await openDesk(page);
        await page.getByTestId('new-promo').click();
        const dlg = page.getByTestId('promo-form');
        await shown(dlg);
        await dlg.locator('#promo-code').fill(existing.code);
        await dlg.locator('#promo-value').fill('150');
        const over = { alerts: await dialogAlerts(page), text: await dialogText(page, 900), submit: (await page.getByTestId('promo-form-submit').isDisabled()) ? 'greyed' : 'enabled' };
        await rec.shot(page, 'code-150-percent');
        await dlg.locator('#promo-value').fill('20');
        await dlg.locator('#promo-from').fill(dayPlus(10));
        await dlg.getByLabel('au', { exact: true }).or(dlg.locator('input[type="date"]').nth(1)).first().fill(dayPlus(2));
        const dates = { alerts: await dialogAlerts(page), text: await dialogText(page, 900), submit: (await page.getByTestId('promo-form-submit').isDisabled()) ? 'greyed' : 'enabled' };
        await rec.shot(page, 'code-end-before-start');
        await dlg.locator('input[type="date"]').nth(1).fill(dayPlus(30));
        const p1 = await submit(page, 'promo-form-submit');
        await shown(dlg.locator('[role="alert"], [aria-invalid="true"]'), 10_000);
        const taken = { alerts: await dialogAlerts(page), text: await dialogText(page, 900), open: await dlg.isVisible(), value: await value(dlg.locator('#promo-value')) };
        await rec.shot(page, 'code-taken');
        const apiTaken = await adm(request, fin, 'POST', '/admin/promo-codes', { code: existing.code, kind: 'percent_discount', value: 20, planSlugs: [], target: 'all', perWorkspaceLimit: 1 });
        const api150 = await adm(request, fin, 'POST', '/admin/promo-codes', { code: `QAADM${tag().toUpperCase()}`, kind: 'percent_discount', value: 150, planSlugs: [], target: 'all', perWorkspaceLimit: 1 });
        const apiDates = await adm(request, fin, 'POST', '/admin/promo-codes', { code: `QAADM${tag().toUpperCase()}`, kind: 'percent_discount', value: 20, planSlugs: [], target: 'all', perWorkspaceLimit: 1, validFrom: dayPlus(10), validTo: dayPlus(2) });
        await dlg.locator('#promo-code').fill(fresh);
        const p2 = await submit(page, 'promo-form-submit');
        const created = await shown(page.getByText(`Code ${fresh} enregistré.`), 30_000);
        const made = await promoAdm(request, sa, fresh);
        freshId = made?.id;
        rec.seen(`150 %: alerts « ${over.alerts} », submit ${over.submit}. End before start: alerts « ${dates.alerts} », submit ${dates.submit}. Taken code: ${p1}; dialog open: ${taken.open}; alerts « ${taken.alerts} »; value kept « ${taken.value} ».`);
        rec.seen(`API — taken: ${told(apiTaken)}; 150 %: ${told(api150)}; end before start: ${told(apiDates)}. Free code: ${p2}; toast shown: ${created}; ${promoText(made)}.`);
        // a used code
        const row = page.getByTestId('promos-panel').getByRole('row', { name: new RegExp(usedCode.code) });
        await openDesk(page);
        await pick(page, row, /Modifier/);
        await shown(dlg);
        const locks = { code: await dlg.locator('#promo-code').isDisabled(), kind: await dlg.locator('#promo-kind').isDisabled(), value: await dlg.locator('#promo-value').isDisabled(), periods: await dlg.locator('#promo-periods').isDisabled() };
        const note = await dialogText(page, 900);
        await dlg.locator('#promo-max').fill('5');
        await rec.shot(page, 'edit-used-code');
        const p3 = await submit(page, 'promo-form-submit');
        await gone(dlg, 20_000);
        const afterEdit = await promoAdm(request, sa, usedCode.code);
        const patchValue = await adm(request, fin, 'PATCH', `/admin/promo-codes/${usedCode.id}`, { value: 9000 });
        const afterPatch = await promoAdm(request, sa, usedCode.code);
        const patchDates = await adm(request, fin, 'PATCH', `/admin/promo-codes/${usedCode.id}`, { validFrom: dayPlus(10), validTo: dayPlus(2) });
        rec.seen(`Used code in the dialog — locked: code ${locks.code}, type ${locks.kind}, value ${locks.value}, periods ${locks.periods}; « ${note.slice(-160)} ». Limit set to 5: ${p3}; ${promoText(afterEdit)}. API value 120 → 9000: ${told(patchValue)}; value afterwards ${afterPatch?.value}. API end before start: ${told(patchDates)}.`);
        // filters in the address
        await openDesk(page, '?state=used');
        const usedList = await text(page.getByTestId('promos-panel'), 4000);
        await page.reload();
        await shown(page.getByTestId('promos-panel'), 60_000);
        const urlAfter = page.url().replace(/^https?:\/\/[^/]+/, '');
        const apiUsed = (await adm<{ code: string; state: string }[]>(request, fin, 'GET', '/admin/promo-codes?pageSize=100&state=used')).data ?? [];
        const apiCredits = (await adm<{ code: string; kind: string }[]>(request, fin, 'GET', '/admin/promo-codes?pageSize=100&kind=credits')).data ?? [];
        await openDesk(page, '?kind=credits');
        const creditsList = await text(page.getByTestId('promos-panel'), 4000);
        await rec.shot(page, 'codes-filtered-by-kind');
        const controls = await page.getByTestId('promos-panel').locator('select, [role="combobox"], input[type="search"]').count();
        rec.seen(`state=used — API states: ${[...new Set(apiUsed.map((p) => p.state))].join(', ') || 'none'} (${apiUsed.length}); after reload the address is ${urlAfter}; an ACTIF pill on screen: ${/\bACTIF\b/.test(usedList)}. kind=credits — API kinds: ${[...new Set(apiCredits.map((p) => p.kind))].join(', ') || 'none'}; the used credits code on screen: ${creditsList.includes(usedCode.code)}, the percent code on screen: ${creditsList.includes(existing.code)}.`);
        rec.note(`Used code (not ruled by the specs): fields locked in the dialog — code ${locks.code}, type ${locks.kind}, value ${locks.value}, periods ${locks.periods}; API value 120 → 9000 answered ${told(patchValue)} and the value is now ${afterPatch?.value}.`);
        rec.note(`List filters (06 §10 has no row for the codes list): state=used lists states [${[...new Set(apiUsed.map((p) => p.state))].join(', ')}], kind=credits lists kinds [${[...new Set(apiCredits.map((p) => p.kind))].join(', ')}]; after a reload the address is ${urlAfter}; filter or search controls on screen: ${controls}.`);
        expect(`${over.alerts} ${over.text}`, '150 % is told under the field').toMatch(/1 (et|à) 100\s?%/);
        expect(over.submit, 'and cannot be sent').toBe('greyed');
        expect(`${dates.alerts} ${dates.text}`, 'an end before the start is told').toMatch(/fin doit être après le début/i);
        expect(dates.submit, 'and cannot be sent').toBe('greyed');
        expect(apiTaken.status, 'a taken code is refused').toBeGreaterThanOrEqual(400);
        expect(`${taken.alerts} ${taken.text}`, '« Déjà utilisé » under Code').toMatch(/Déjà utilisé/);
        expect(`${taken.open}/${taken.value}`, 'the dialog stays open with what was typed').toBe('true/20');
        expect([api150.status, apiDates.status], 'the API refuses 150 % and an end before the start').toEqual([422, 422]);
        expect(made?.state, 'the free code is created').toBe('active');
        expect(afterEdit?.maxUses, 'the limit of a code can be changed').toBe(5);
        expect(`${patchDates.status} ${JSON.stringify(patchDates.fields)}`, 'editing keeps « end after start »').toMatch(/422 .*validation\.end_before_start/);
      } finally {
        await cancelDialog(page).catch(() => undefined);
        for (const id of [existing.id, usedCode.id, freshId ?? (await promoAdm(request, sa, fresh))?.id]) await retirePromo(request, sa, id);
      }
    },
  );

  wfCase(
    {
      id: 'PCK-009',
      area: AREA,
      kind: 'workflow',
      title: 'A discount still running (20 % for 3 payments) blocks a second code: the owner reads « les codes ne se cumulent pas » and pays the discounted price until it ends',
      factors: { screen: '/admin/credits (promo codes)', role: 'super_admin', action: 'code with « Périodes » 3; a second code', merchant: 'Starter paid with the first code, then tries a second code on Pro', global: 'no' },
      steps: [
        'Code A: 20 % for 3 periods; code B: 10 %',
        'A shop in trial pays Starter with code A',
        'Read the invoice, the next payment and the row of the shop on the billing desk',
        'As the owner: Plan & facturation › Pro › type code B › « Appliquer »; try to pay with it',
      ],
      expected:
        'The first payment is 1 520 DA and, the periods counting the payments including the first, the next payment is still « 1 520 DA »; the desk shows the running discount on the subscription. While it runs, code B is refused: `409 PROMO_NOT_STACKABLE` « Une remise est déjà active : les codes ne se cumulent pas. » inside the dialog, and paying with it is refused; code B keeps 0 use.',
      spec: '04 §14 « Promo codes (D57) » (periods count payments including the first; no other running discount) · 03 §28 PRM-02 · 13 AT-PRM-01 · 11 PROMO_NOT_STACKABLE',
    },
    async ({ browser, request, rec }) => {
      const shop = await shopIn(request, 'trial');
      const a = await mkPromo(request, sa, { value: 20, periods: 3 });
      const b = await mkPromo(request, sa, { value: 10 });
      const page = await adminPage(browser, sa);
      try {
        const plans = await publicPlans(request);
        const starter = plans.find((p) => p.slug === 'starter')!;
        const pro = plans.find((p) => p.slug === 'pro')!;
        const started = Date.now();
        const co = await hit<{ checkoutUrl: string | null }>(request, shop.owner, 'POST', '/billing/checkout', { planId: starter.id, cycle: 'monthly', promoCode: a.code }, { idem: true });
        expect(co.data?.checkoutUrl, `set-up: checkout with code A (${said(co)})`).toBeTruthy();
        await decide(request, shop.owner, co.data!.checkoutUrl!, 'paid');
        const sub = await until(() => subOf(request, shop.owner), (s) => s.plan.slug === 'starter' && s.status === 'active', { timeoutMs: 30_000 });
        const inv = (await invoicesOf(request, shop.owner)).find((i) => i.kind === 'subscription' && i.status === 'paid' && Date.parse(i.date) >= started - 60_000) ?? null;
        const desk = await admSub(request, sa, shop);
        const row = await subRowOf(page, shop);
        const rowText = await text(row, 400);
        await rec.shot(page, 'desk-row-running-discount');
        const typed = await hit(request, shop.owner, 'POST', '/billing/promo/validate', { code: b.code, planId: pro.id });
        const mp = await userPage(browser, shop.owner);
        const ui = await codeInDialog(mp, 'pro', b.code);
        await rec.shot(mp, 'owner-second-code');
        await cancelDialog(mp);
        const pay = await hit<{ checkoutUrl: string | null }>(request, shop.owner, 'POST', '/billing/checkout', { planId: pro.id, cycle: 'monthly', promoCode: b.code }, { idem: true });
        if (pay.data?.checkoutUrl) await decide(request, shop.owner, pay.data.checkoutUrl, 'expired');
        const bAfter = await promoAdm(request, sa, b.code);
        await openBilling(mp);
        const billing = await mainText(mp, 900);
        rec.seen(`Paid with code A: invoice ${inv ? `${inv.amount} DA, lines ${JSON.stringify(inv.lines)}` : 'NONE'}; ${subText(sub)}; next payment ${sub.nextPayment ? `${sub.nextPayment.amount} DA on ${day(sub.nextPayment.at)}` : 'none'}. ${admSubText(desk)}, discount ${desk?.discountPct} %; desk row « ${rowText.slice(0, 260)} ».`);
        rec.seen(`Code B typed: ${said(typed)}; the dialog reads « ${ui.slice(0, 260)} »; paying with it: ${said(pay)}${pay.data?.checkoutUrl ? ' — A CHECKOUT WAS OPENED' : ''}; ${promoText(bAfter)}. Plan & facturation: « ${billing.slice(0, 300)} ».`);
        expect(inv?.amount, 'the first payment has the discount').toBe(1520);
        expect(sub.nextPayment?.amount, 'the next payment is still discounted (3 periods)').toBe(1520);
        expect(billing, 'the owner sees « 1 520 DA » as next payment').toMatch(daRe(1520));
        expect(desk?.discountPct, 'the desk shows the running discount').toBe(20);
        expect(`${typed.status} ${typed.code}`, 'a second code is refused while the discount runs').toBe('409 PROMO_NOT_STACKABLE');
        expect(ui, 'the owner reads why').toContain('Une remise est déjà active : les codes ne se cumulent pas.');
        expect(`${pay.code}/${!!pay.data?.checkoutUrl}`, 'paying with it is refused').toBe('PROMO_NOT_STACKABLE/false');
        expect(bAfter?.uses, 'code B keeps 0 use').toBe(0);
      } finally {
        await retirePromo(request, sa, a.id);
        await retirePromo(request, sa, b.id);
      }
    },
  );

  wfCase(
    {
      id: 'PCK-010',
      area: AREA,
      kind: 'workflow',
      title: 'Credits granted by the platform: support is limited to 1 000, finance is not; the owner gets the credits, an e-mail and a notification, and each grant is audited with its reason',
      factors: { screen: 'credits granted by an admin (API of « Ajouter des crédits »)', role: 'support · finance · read · moderator', action: 'grant 1 200 / 1 000 / 5 000 credits; reason too short', merchant: 'shop in trial', global: 'no' },
      steps: [
        'Support grants 1 200 credits, then 1 000 (type incident, reason)',
        'Finance grants 5 000 credits (type commercial gesture, reason); then with a 5-letter reason',
        'The read role and a moderator try',
        'As the owner: credits, ledger, e-mail, notification',
        'Read the credit lines on the platform side and the audit log',
      ],
      expected:
        'Support above 1 000 ⇒ `403 ADMIN_CREDIT_GRANT_LIMIT {max: 1000}` « Geste limité à 1 000 crédits pour votre rôle. » and nothing is given; 1 000 is accepted; finance gives 5 000. A reason under 10 characters ⇒ `ADMIN_REASON_REQUIRED`. The read role and a moderator are refused (`403`). The shop gets 6 000 plan credits (ledger `grant`, bucket plan, 2 lines), usable at once; the owner receives an e-mail and a notification for each grant; the owner\'s ledger names the team (« Ajustement par l\'équipe Djaber »). The audit log has `credits.grant` twice, each with its reason and the role that acted.',
      spec: '03 §28 PRM-03 · 13 AT-PRM-03 · AT-DLG-71 · 06 §2 Platform admin (`POST /admin/workspaces/:id/credits`) · 11 ADMIN_CREDIT_GRANT_LIMIT / ADMIN_REASON_REQUIRED · 03 §29 PRL-01 · 12 (ledger sentences, full-test 15/11)',
    },
    async ({ browser, request, rec }) => {
      const shop = await shopIn(request, 'trial');
      const sup = await admin(request, 'support');
      const fin = await admin(request, 'finance');
      const read = await admin(request, 'read');
      const mod = await admin(request, 'moderator');
      const path = `/admin/workspaces/${shop.id}/credits`;
      const cred0 = await creditsOf(request, shop.owner);
      const started = Date.now();
      const over = await adm(request, sup, 'POST', path, { credits: 1200, type: 'incident', reason: why('PCK-010', 'incident, geste du support') });
      const credOver = await creditsOf(request, shop.owner);
      const ok1 = await adm(request, sup, 'POST', path, { credits: 1000, type: 'incident', reason: why('PCK-010', 'incident, geste du support') });
      const ok2 = await adm(request, fin, 'POST', path, { credits: 5000, type: 'commercial', reason: why('PCK-010', 'geste commercial de la finance') });
      const short = await adm(request, fin, 'POST', path, { credits: 10, type: 'commercial', reason: 'court' });
      const none = await adm(request, fin, 'POST', path, { credits: 0, type: 'commercial', reason: why('PCK-010', 'zéro crédit') });
      const r1 = await adm(request, read, 'POST', path, { credits: 10, reason: why('PCK-010', 'rôle lecture') });
      const r2 = await adm(request, mod, 'POST', path, { credits: 10, reason: why('PCK-010', 'rôle modération') });
      const cred = await until(() => creditsOf(request, shop.owner), (c) => c.plan.remaining === cred0.plan.remaining + 6000, { timeoutMs: 20_000 });
      const lines = (await admLedger(request, sa, shop)).filter((r) => Date.parse(r.at) >= started && r.action === 'grant');
      const mails = await until(async () => mailsOf(shop.owner.email, started).filter((m) => /credits-granted/.test(m.template) || /crédit/i.test(m.subject)), (l) => l.length >= 2, { timeoutMs: 30_000 });
      const notices = await until(() => noticesSince(request, shop, started), (l) => l.filter((n) => /credit/i.test(n.type)).length >= 2, { timeoutMs: 20_000 });
      const audits = (await auditOf(request, sa, { workspaceId: shop.id, action: 'credits.grant' })).filter((r) => Date.parse(r.at) >= started);
      const mp = await userPage(browser, shop.owner);
      await openCredits(mp);
      const tiles = await textOf(mp, '[data-testid="credits-tiles"]', 400);
      const ledgerUi = await mp.locator('[data-testid="ledger-row"]').evaluateAll((els) => els.slice(0, 3).map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim()));
      await rec.shot(mp, 'owner-credits-granted');
      rec.seen(`Support 1 200: ${told(over)} (credits unchanged: ${credOver.total === cred0.total}). Support 1 000: ${told(ok1)}. Finance 5 000: ${told(ok2)}. 5-letter reason: ${told(short)}. 0 credit: ${told(none)}. Read role: ${told(r1)}. Moderator: ${told(r2)}.`);
      rec.seen(`Shop: ${credText(cred0)} → ${credText(cred)}; tiles « ${tiles} »; first ledger rows of the owner: ${ledgerUi.join(' || ')}. Platform view: ${admLedText(lines)}.`);
      rec.seen(`E-mails: ${mailText(mails)} — « ${oneLine(mails[0]?.text ?? '', 260)} ». Notifications: ${notifText(notices)}. Audit: ${audits.map((r) => `${r.action} by ${r.actor.role} « ${r.reason} »`).join(' ; ') || 'none'}.`);
      const mailRaw = rawBits(mails.map((m) => `${m.subject} ${m.text ?? ''}`).join(' '));
      if (mailRaw.length) rec.note(`Raw text in the e-mail to the owner: ${mailRaw.join(', ')}.`);
      expect(`${over.status} ${over.code} ${JSON.stringify(over.params)}`, 'support above 1 000 is refused').toBe('403 ADMIN_CREDIT_GRANT_LIMIT {"max":1000}');
      expect(over.message ?? '', 'the catalogue message with « 1 000 »').toMatch(/Geste limité à 1\s?000 crédits pour votre rôle\./);
      expect(credOver.total, 'nothing is given by the refused grant').toBe(cred0.total);
      expect([ok1.status, ok2.status].every((s) => s < 300), 'support 1 000 and finance 5 000 are accepted').toBe(true);
      expect(short.code, 'a reason under 10 characters ⇒ ADMIN_REASON_REQUIRED').toBe('ADMIN_REASON_REQUIRED');
      expect(none.status, '0 credit is refused').toBe(422);
      expect([r1.status, r2.status], 'the read role and a moderator are refused').toEqual([403, 403]);
      expect(cred.plan.remaining - cred0.plan.remaining, 'the shop gets 6 000 plan credits').toBe(6000);
      expect(cred.packs.remaining, 'the pack credits are untouched').toBe(cred0.packs.remaining);
      expect(lines.map((r) => `${r.bucket}/${r.credits}`).sort(), 'two ledger lines grant in the plan bucket').toEqual(['plan/1000', 'plan/5000']);
      expect(mails.length, 'the owner receives an e-mail for each grant').toBe(2);
      expect(mails.map((m) => `${m.subject} ${m.text ?? ''}`).join(' '), 'the e-mails give the numbers of credits').toMatch(/1\s?000[\s\S]*5\s?000|5\s?000[\s\S]*1\s?000/);
      expect(notices.filter((n) => /credit/i.test(n.type)).length, 'and a notification for each grant').toBe(2);
      expect(ledgerUi.join(' '), "the owner's ledger names the team").toMatch(/équipe Djaber/);
      expect(audits.map((r) => r.actor.role).sort(), 'credits.grant is audited twice, with the role that acted').toEqual(['finance', 'support']);
      expect(audits.every((r) => (r.reason ?? '').includes('PCK-010')), 'each with its reason').toBe(true);
    },
  );

  wfCase(
    {
      id: 'PCK-011',
      area: AREA,
      kind: 'workflow',
      title: 'Credits removed by the platform come out of the plan credits only: the packs bought are never touched, more than what is left is refused, the owner is told with the reason',
      factors: { screen: 'credits removed by an admin (API of « Retirer des crédits »)', role: 'finance · support (refused)', action: 'remove 300 credits; remove more than the plan credits left', merchant: 'shop in trial with plan credits and a bought pack', global: 'no' },
      steps: [
        'A shop in trial that also holds pack credits',
        'Support tries to remove 300 credits; finance removes 300 with a reason',
        'Finance tries to remove more than the plan credits left, then with a 5-letter reason',
        'As the owner: credits, ledger, e-mail, notification',
        'Read the audit log',
      ],
      expected:
        'Removing credits is a billing write: support is refused (`403`). Finance removes 300: the plan credits drop by 300, the pack credits are unchanged, one debit line is written. More than the plan credits left ⇒ `422 VALIDATION_ERROR` on `credits` (`validation.range`, `details.max` = what is left) and nothing is removed — the packs can never be taken. A short reason ⇒ `ADMIN_REASON_REQUIRED`. The owner receives the e-mail and the notification « crédits retirés » with the reason. The audit log has `credits.remove` with the reason.',
      spec: 'implementation/api-contract.md (`POST /admin/workspaces/:id/credits/remove`, UX-019 / UX-040) · 03 §15 `credits.removed` · 04 §14 « Credit packs (D40) » (pack rows never expire) · 01-nest-module-map §3.2 (`admin.billing.write`) · 11 ADMIN_REASON_REQUIRED',
    },
    async ({ browser, request, rec }) => {
      const shop = await shopIn(request, 'trial');
      const sup = await admin(request, 'support');
      const fin = await admin(request, 'finance');
      const path = `/admin/workspaces/${shop.id}/credits/remove`;
      if ((await creditsOf(request, shop.owner)).packs.remaining <= 0) await devPack(request, shop.owner, {});
      const cred0 = await until(() => creditsOf(request, shop.owner), (c) => c.packs.remaining > 0, { timeoutMs: 20_000 });
      expect(cred0.packs.remaining, `set-up: the shop holds pack credits (${credText(cred0)})`).toBeGreaterThan(0);
      expect(cred0.plan.remaining, `set-up: the shop holds more than 300 plan credits (${credText(cred0)})`).toBeGreaterThan(300);
      const started = Date.now();
      const text1 = why('PCK-011', 'crédits ajoutés par erreur');
      const bySupport = await adm(request, sup, 'POST', path, { credits: 300, reason: text1 });
      const ok = await adm(request, fin, 'POST', path, { credits: 300, reason: text1 });
      const cred1 = await until(() => creditsOf(request, shop.owner), (c) => c.plan.remaining === cred0.plan.remaining - 300, { timeoutMs: 20_000 });
      const tooMuch = await adm(request, fin, 'POST', path, { credits: cred1.plan.remaining + cred1.packs.remaining, reason: text1 });
      const justOver = await adm(request, fin, 'POST', path, { credits: cred1.plan.remaining + 1, reason: text1 });
      const short = await adm(request, fin, 'POST', path, { credits: 10, reason: 'court' });
      const cred2 = await creditsOf(request, shop.owner);
      const lines = (await admLedger(request, sa, shop)).filter((r) => Date.parse(r.at) >= started);
      const mail = await mailAbout(shop.owner.email, started, /retir|credits-removed/i, 30_000);
      const notice = await noticeSaying(request, shop, started, /./);
      const audits = (await auditOf(request, sa, { workspaceId: shop.id, action: 'credits.remove' })).filter((r) => Date.parse(r.at) >= started);
      const mp = await userPage(browser, shop.owner);
      await openCredits(mp);
      const tiles = `${await textOf(mp, '[data-testid="tile-plan"]', 120)} | ${await textOf(mp, '[data-testid="tile-packs"]', 120)}`;
      const ledgerUi = await text(mp.locator('[data-testid="ledger-row"]').first(), 250);
      await rec.shot(mp, 'owner-credits-removed');
      rec.seen(`Support removes 300: ${told(bySupport)}. Finance removes 300: ${told(ok)}. ${credText(cred0)} → ${credText(cred1)}. Plan + packs (${cred1.plan.remaining + cred1.packs.remaining}): ${told(tooMuch)} details ${JSON.stringify(tooMuch.details)}. Plan left + 1: ${told(justOver)} details ${JSON.stringify(justOver.details)}. 5-letter reason: ${told(short)}. Afterwards: ${credText(cred2)}.`);
      rec.seen(`Platform view: ${admLedText(lines)}. Owner — tiles « ${tiles} »; first ledger row « ${ledgerUi} ». ${mailLine(mail)} ; ${noticeLine(notice)}. Audit: ${audits.map((r) => `${r.action} by ${r.actor.role} « ${r.reason} »`).join(' ; ') || 'none'}.`);
      expect(bySupport.status, 'support cannot remove credits').toBe(403);
      expect(ok.status, 'finance removes 300').toBeLessThan(300);
      expect(cred0.plan.remaining - cred1.plan.remaining, 'the plan credits drop by 300').toBe(300);
      expect(cred1.packs.remaining, 'the pack credits are unchanged').toBe(cred0.packs.remaining);
      expect(`${justOver.status} ${justOver.code} ${justOver.fields?.credits}`, 'more than the plan credits left is refused on the field').toBe('422 VALIDATION_ERROR validation.range');
      expect((justOver.details as { max?: number } | null)?.max, 'the answer gives what can be removed').toBe(cred1.plan.remaining);
      expect(tooMuch.status, 'the packs can never be taken').toBe(422);
      expect(short.code, 'a reason under 10 characters ⇒ ADMIN_REASON_REQUIRED').toBe('ADMIN_REASON_REQUIRED');
      expect(`${cred2.plan.remaining}/${cred2.packs.remaining}`, 'nothing more was removed by the refused calls').toBe(`${cred1.plan.remaining}/${cred1.packs.remaining}`);
      expect(lines.filter((r) => r.credits < 0 || r.kind === 'debit').length, 'one debit line is written').toBe(1);
      expect(mail, 'the owner receives the e-mail').not.toBeNull();
      expect(`${mail?.subject} ${mail?.text ?? ''}`, 'with the reason').toContain('crédits ajoutés par erreur');
      expect(notice?.type ?? '', 'and the notification « crédits retirés »').toMatch(/credits[._]removed/);
      expect(`${notice?.title} ${notice?.body}`, 'with the reason').toContain('crédits ajoutés par erreur');
      expect(audits.map((r) => `${r.actor.role}/${(r.reason ?? '').includes('PCK-011')}`), 'credits.remove is audited with the reason').toEqual(['finance/true']);
    },
  );

  wfCase(
    {
      id: 'PCK-012',
      area: AREA,
      kind: 'workflow',
      title: 'Packs and promo codes are read-only for the support and read roles (no button, no write action, every write refused) and closed to a shop owner',
      factors: { screen: '/admin/credits', role: 'support · read · shop owner (no platform role)', action: 'open the screen, try every write', global: 'no' },
      steps: [
        'As support, then as the read role: open Crédits & codes promo; look for « + Pack », « + Code promo », the menus of a pack row and of a code row; open « Utilisations » and « Historique des grilles »',
        'Send every write of the screen to the API',
        'As a shop owner: open /admin/credits and call the API',
      ],
      expected:
        'Support and read open the screen and read packs, codes, « Utilisations » and « Historique des grilles »; they have no « + Pack », no « + Code promo », and no edit / deactivate / delete action; each write (create, edit, delete a pack; create, edit, deactivate a code) answers `403`. A shop owner does not open the screen and the API answers `403`. The pack and the code are unchanged.',
      spec: '03 §29 PRL-01 · 03 §28 PCK-04 / PRM-01 (finance, super admin) · 06 §9 (role matrix: billing write = finance + super_admin, read for the other roles) · 01-nest-module-map §3.2 · 12 §26 (403 state)',
    },
    async ({ browser, request, rec }) => {
      const shop = await shopIn(request, 'trial');
      const pack = await mkPack(request, sa, { isActive: false });
      const code = await mkPromo(request, sa);
      try {
        const writes: [Method, string, unknown?][] = [
          ['GET', '/admin/credit-packs'],
          ['GET', '/admin/promo-codes'],
          ['POST', '/admin/credit-packs', { slug: `qa-adm-pack-${tag()}`, name: { fr: 'QA adm refus rôle' }, credits: 10, priceWebDzd: 10, isActive: false, visibleWeb: false, visibleMobile: false }],
          ['PATCH', `/admin/credit-packs/${pack.id}`, { priceWebDzd: 1 }],
          ['DELETE', `/admin/credit-packs/${pack.id}`],
          ['POST', '/admin/promo-codes', { code: `QAADM${tag().toUpperCase()}`, kind: 'percent_discount', value: 50, planSlugs: [], target: 'all', perWorkspaceLimit: 1 }],
          ['PATCH', `/admin/promo-codes/${code.id}`, { maxUses: 99 }],
          ['POST', `/admin/promo-codes/${code.id}/deactivate`, {}],
        ];
        for (const role of ['support', 'read'] as const) {
          const a = await admin(request, role);
          const page = await adminPage(browser, a);
          await openDesk(page);
          const buttons = (await page.getByTestId('new-pack').count()) + (await page.getByTestId('new-promo').count());
          const packRow = page.getByTestId('packs-panel').getByRole('row', { name: new RegExp(esc(pack.name)) });
          const codeRow = page.getByTestId('promos-panel').getByRole('row', { name: new RegExp(code.code) });
          const packShown = await shown(packRow, 20_000);
          const packMenu = (await hasMenu(packRow)) ? await openMenu(page, packRow) : null;
          if (packMenu) await closeMenu(page);
          const codeMenu = (await hasMenu(codeRow)) ? await openMenu(page, codeRow) : null;
          await rec.shot(page, `credits-desk-as-${role}`);
          let uses = 'no « Utilisations » item';
          if (codeMenu?.some((i) => /Utilisations/.test(i.name))) {
            await page.getByRole('menuitem', { name: /Utilisations/ }).click();
            await shown(page.getByRole('dialog'));
            uses = await dialogText(page, 200);
            await cancelDialog(page);
          } else if (codeMenu) await closeMenu(page);
          await page.getByRole('button', { name: 'Historique des grilles' }).click();
          const history = await shown(page.getByTestId('pricing-history'), 15_000);
          await cancelDialog(page);
          const r = await tryAll(request, a, writes);
          rec.seen(`${role}: pack row shown ${packShown}; « + Pack » / « + Code promo » buttons: ${buttons}; pack menu: ${packMenu ? menuText(packMenu) : 'none'}; code menu: ${codeMenu ? menuText(codeMenu) : 'none'}; « Utilisations » « ${uses} »; « Historique des grilles » opens: ${history}. API — ${r.lines.join(' ; ')}`);
          expect(r.statuses.slice(0, 2), `${role} may read packs and codes`).toEqual([200, 200]);
          expect(packShown && history, `${role} reads the packs and the pricing history`).toBe(true);
          expect(buttons, `${role} has no « + Pack » nor « + Code promo »`).toBe(0);
          expect([...(packMenu ?? []), ...(codeMenu ?? [])].filter((i) => !i.disabled && !/Utilisations/.test(i.name)).map((i) => i.name), `${role} has no write action in the menus`).toEqual([]);
          expect(r.statuses.slice(2), `every write is refused to ${role}`).toEqual([403, 403, 403, 403, 403, 403]);
        }
        const own = await hit(request, shop.owner, 'GET', '/admin/promo-codes');
        const ownWrite = await hit(request, shop.owner, 'POST', '/admin/promo-codes', { code: `QAADM${tag().toUpperCase()}`, kind: 'credits', value: 5000, planSlugs: [], target: 'all', perWorkspaceLimit: 1 });
        const mp = await userPage(browser, shop.owner);
        await mp.goto('/fr/admin/credits');
        const closed = await shown(mp.getByText(/réservé à l.équipe Djaber/), 30_000);
        const where = mp.url().replace(/^https?:\/\/[^/]+/, '');
        await rec.shot(mp, 'credits-desk-as-shop-owner');
        const packAfter = await packAdm(request, sa, pack.id);
        const codeAfter = await promoAdm(request, sa, code.code);
        rec.seen(`Shop owner: GET /admin/promo-codes → ${said(own)}; create a code → ${said(ownWrite)}; /fr/admin/credits: refusal text shown ${closed} (address ${where}). Afterwards: ${packText(packAfter)}; ${promoText(codeAfter)}.`);
        expect([own.status, ownWrite.status], 'the API is closed to a shop owner').toEqual([403, 403]);
        expect(closed || !/\/admin\/credits/.test(where), 'a shop owner does not get the screen').toBe(true);
        expect(`${packAfter?.priceWebDzd}/${codeAfter?.state}/${codeAfter?.maxUses}`, 'the pack and the code are unchanged').toBe(`${pack.priceWebDzd}/active/null`);
      } finally {
        await retirePack(request, sa, pack.id);
        await retirePromo(request, sa, code.id);
      }
    },
  );

  wfCase(
    {
      id: 'PCK-013',
      area: AREA,
      kind: 'workflow',
      title: 'Crédits & codes promo in Arabic: right-to-left layout that holds on the page and its dialogs, Latin digits; the French texts show no code, key or lost accent',
      factors: { screen: '/admin/credits', role: 'super_admin', language: 'ar (RTL) · fr (texts)', action: 'page, pack dialog, code dialog, « Historique des grilles », row menus', global: 'no' },
      steps: [
        'Super admin › /fr/admin/credits: read the page, « + Pack », « + Code promo », « Historique des grilles », the confirmation of « Désactiver » a code',
        'Open /ar/admin/credits: the page, the pack dialog, the code dialog, the pricing history',
        'In French: compare « Historique des grilles » with the versions the platform holds; read the names of the packs on sale in English and in Arabic',
      ],
      expected:
        'French: no error code, model name, translation key, unfilled placeholder or « undefined » in the page and its dialogs; accents are there; the pricing history gives its dates as days of Africa/Algiers and lists every version of the credit pricing with the day it took effect, one of them marked « ACTUELLE »; a pack named by its credits only reads in the language of the reader. Arabic: the page is right-to-left, nothing scrolls sideways, the dialogs stay inside the window, numbers, codes and slugs are in Latin characters.',
      spec: 'CLAUDE.md rules 7 (i18n fr/ar/en, RTL-safe, <Ltr> for numbers and codes) and 11 (Latin digits) · 12 §26 Credit packs & promos · 03 §28 PCK-04 (« Historique des grilles »: credit pricing versions, D63) and PCK-01 (localized pack name) · brief 00 « honest texts » · tester point 48 (10/12: « 500 crédits » in French in every language) and Part 2 row 9 (pricing versions list never tested)',
    },
    async ({ browser, request, rec }) => {
      const pack = await mkPack(request, sa, { isActive: false });
      const code = await mkPromo(request, sa, { validFrom: dayPlus(0), validTo: dayPlus(30) });
      const page = await adminPage(browser, sa);
      try {
        const fr: ReturnType<typeof honest>[] = [];
        await openDesk(page);
        fr.push(honest('page', await mainText(page, 9000)));
        const codeRow = await text(page.getByTestId('promos-panel').getByRole('row', { name: new RegExp(code.code) }), 400);
        await page.getByTestId('new-pack').click();
        await shown(page.getByTestId('dlg-pack'));
        fr.push(honest('pack dialog', await dialogText(page, 3000)));
        await cancelDialog(page);
        await page.getByTestId('new-promo').click();
        await shown(page.getByTestId('promo-form'));
        fr.push(honest('code dialog', await dialogText(page, 3000)));
        await cancelDialog(page);
        await page.getByRole('button', { name: 'Historique des grilles' }).click();
        await shown(page.getByTestId('pricing-history'), 15_000);
        const history = await dialogText(page, 1500);
        fr.push(honest('pricing history', history));
        // the versions of the credit pricing, as the platform holds them and as the window lists them
        const versions = (await adm<{ version: number; current: boolean; effectiveAt: string }[]>(request, sa, 'GET', '/admin/credit-pricing/versions')).data ?? [];
        const versionRows = (await page.getByTestId('pricing-history').locator('li').allInnerTexts()).map((r) => r.replace(/\s+/g, ' ').trim());
        const packNames = { en: await packNamesIn(request, 'en'), ar: await packNamesIn(request, 'ar') };
        await rec.shot(page, 'fr-pricing-history');
        await cancelDialog(page);
        await pick(page, page.getByTestId('promos-panel').getByRole('row', { name: new RegExp(code.code) }), 'Désactiver');
        fr.push(honest('deactivate confirmation', await dialogText(page, 600)));
        await cancelDialog(page);
        // Arabic
        await openDesk(page, '', 'ar');
        const l1 = await layoutOf(page);
        await rec.shot(page, 'ar-credits-desk', { fullPage: true });
        await page.getByTestId('new-pack').click();
        await shown(page.getByTestId('dlg-pack'));
        const l2 = await layoutOf(page);
        await rec.shot(page, 'ar-pack-dialog');
        await page.keyboard.press('Escape');
        await gone(page.getByTestId('dlg-pack'), 10_000);
        await page.getByTestId('new-promo').click();
        await shown(page.getByTestId('promo-form'));
        const l3 = await layoutOf(page);
        await rec.shot(page, 'ar-code-dialog');
        await page.keyboard.press('Escape');
        await gone(page.getByTestId('promo-form'), 10_000);
        const arRow = page.getByTestId('promos-panel').getByRole('row').filter({ hasText: code.code }).first();
        const menuOpened = (await shown(arRow, 15_000)) ? await arRow.getByRole('button').last().click().then(() => shown(page.getByRole('menuitem'), 10_000)) : false;
        const l4 = await layoutOf(page);
        await rec.shot(page, 'ar-code-menu');
        await closeMenu(page);
        const codeDir = await arRow.locator('[dir="ltr"]').first().innerText().catch(() => '');
        rec.seen(`French — ${fr.map((x) => x.line).join(' ; ')}. Row of the QA code « ${codeRow} ». Pricing history « ${history.slice(0, 260)} ».`);
        rec.seen(`Arabic page: ${layoutText(l1)}.`);
        rec.seen(`Arabic pack dialog: ${layoutText(l2)}. Arabic code dialog: ${layoutText(l3)}. Arabic code menu (opened: ${menuOpened}): ${layoutText(l4)}. The code is kept left-to-right: « ${codeDir} ».`);
        const cut = [...l1.clipped, ...l2.clipped, ...l3.clipped];
        if (cut.length) rec.note(`Texts cut in Arabic: ${[...new Set(cut)].join(' / ')}.`);
        if (l1.latinWords.length) rec.note(`French phrases still shown on the Arabic page: ${l1.latinWords.slice(0, 12).join(' / ')}.`);
        expect(saysDay(codeRow, new Date().toISOString()), `the validity of the code starts today in Africa/Algiers (${day(new Date().toISOString())})`).toBe(true);
        rec.seen(`« Historique des grilles »: ${versions.length} version(s) held (${versions.map((v) => `v${v.version}${v.current ? ' current' : ''}`).join(', ')}); ${versionRows.length} row(s) on screen: ${versionRows.map((r) => `« ${r.slice(0, 110)} »`).join(' ')}.`);
        rec.seen(`Names of the packs on sale — in English: ${packNames.en.join(' · ') || 'none'}; in Arabic: ${packNames.ar.join(' · ') || 'none'}.`);
        if (packNames.en.some((n) => /[éèêàç]/i.test(n)) || packNames.ar.some((n) => /^[\x20-\x7eÀ-ÿ]+$/.test(n))) rec.note(`A pack whose name is not just its credits keeps its French name in English and in Arabic (the pack window saves the French name only; not ruled by the specs): EN ${packNames.en.join(' · ')} ; AR ${packNames.ar.join(' · ')}.`);
        expect(versionRows.length, 'the window lists every version of the credit pricing').toBe(versions.length);
        expect(versions.length, 'at least the pricing in force').toBeGreaterThan(0);
        expect(versionRows.filter((r) => /ACTUELLE/.test(r)).length, 'one version, and one only, is marked as the one in force').toBe(1);
        expect(versions.filter((v) => !versionRows.some((r) => r.startsWith(`v${v.version} `) && saysDay(r, v.effectiveAt))).map((v) => `v${v.version}`), 'each version is listed with the day it took effect').toEqual([]);
        expect([...packNames.en.filter((n) => /^[\d\s]+crédits?$/i.test(n)), ...packNames.ar.filter((n) => /^[\d\s]+cr[ée]dits?$/i.test(n))], 'a pack named by its credits only (« 500 crédits ») is not left in French in the other languages').toEqual([]);
        expect(fr.flatMap((x) => x.raw), 'no raw code, model name or key in the French texts').toEqual([]);
        expect(fr.flatMap((x) => x.acc), 'no lost accent in the French texts').toEqual([]);
        expect([l1.dir, l2.dir, l3.dir], 'the Arabic screen and its dialogs are right-to-left').toEqual(['rtl', 'rtl', 'rtl']);
        expect([l1, l2, l3, l4].some((l) => l.pageScrollsSideways), 'nothing scrolls sideways in Arabic').toBe(false);
        expect(l2.dialogOutside || l3.dialogOutside, 'the dialogs stay inside the window').toBe(false);
        expect([...l1.easternDigits, ...l2.easternDigits, ...l3.easternDigits], 'numbers are in Latin digits').toEqual([]);
        expect(codeDir, 'the code is written left-to-right').toBe(code.code);
      } finally {
        await page.keyboard.press('Escape').catch(() => undefined);
        await retirePack(request, sa, pack.id);
        await retirePromo(request, sa, code.id);
      }
    },
  );

  wfCase(
    {
      id: 'PCK-014',
      area: AREA,
      kind: 'workflow',
      title: 'A referral code « PARRAIN-… »: refused as a « % remise » code, created as a credits code for a sponsor; the referee gets nothing when it enters the code, then 300 credits for both shops at its first paid invoice, once',
      factors: { screen: '/admin/credits (promo codes)', role: 'finance', action: 'create « PARRAIN-… » as −10 % (refused), then as 300 credits for one sponsor shop', merchant: 'sponsor on Starter · referee in trial, then paying, then renewing', time: 'first payment, then the next invoice (/dev/billing)', global: 'no' },
      steps: [
        'Finance admin › « + Code promo »: code PARRAIN-QA…, « % remise » 10, « Créer le code »',
        'Same window: « Crédits offerts » 300, target « Un espace » = the sponsor shop, « Créer le code »',
        'The sponsor tries its own code',
        'The referee (in trial) types the code in « Changer de plan » and uses it; read its credits and the sponsor\'s',
        'The referee pays Starter; read the credit lines of both shops',
        'The referee pays its next invoice; read the lines again; the referee tries the code again; read the desk',
      ],
      expected:
        'A code named « PARRAIN-… » is a referral only as a credits code: with « % remise » it is refused under « Code » and nothing is created. As a credits code of 300 for a sponsor it is saved. The sponsor cannot use its own code. The referee\'s use is recorded and gives nothing now (no credit, no ledger line, for neither shop). At the referee\'s first paid invoice both shops get 300 credits (one `grant` line each, reason `referral:<CODE>`). The next paid invoice gives nothing more, and the referee cannot use the code twice (`PROMO_ALREADY_USED`). The desk counts 1 use.',
      spec: '13 AT-PRM-02 (referee signs up, nothing credited; first paid invoice ⇒ +300 both sides, once) · 03 §28 PRM-01 (referral codes `PARRAIN-<code>` are `kind=credits, value=300`) · 04 §14 « Promo codes (D57) » · 13 AT-PRM-01 (`PROMO_ALREADY_USED`) · assumptions-log 2026-10-13 M9 (the sponsor in `targetWorkspaceId`, never usable by the sponsor) and 2026-12-13 F15 (the prefix is refused on another kind) · tester point 47 (10/12: a −10 % code named PARRAIN- acted as a referral; changed 13/12, not retested)',
    },
    async ({ browser, request, rec }) => {
      const fin = await admin(request, 'finance');
      const sponsor = await shopIn(request, 'starter');
      const referee = await shopIn(request, 'trial', { not: [sponsor] });
      const page = await adminPage(browser, fin);
      const wanted = `PARRAIN-QA${tag().toUpperCase()}`;
      const ids: (string | undefined)[] = [];
      try {
        // « % remise » with the referral prefix
        await openDesk(page);
        await page.getByTestId('new-promo').click();
        const dlg = page.getByTestId('promo-form');
        await shown(dlg);
        await dlg.locator('#promo-code').fill(wanted);
        await dlg.locator('#promo-kind').selectOption('percent_discount');
        await dlg.locator('#promo-value').fill('10');
        const p1 = await submit(page, 'promo-form-submit');
        await shown(dlg.locator('[role="alert"], [aria-invalid="true"]'), 10_000);
        const refused = { open: await dlg.isVisible(), alerts: await dialogAlerts(page) };
        await rec.shot(page, 'parrain-percent-refused');
        const madePct = await promoAdm(request, sa, wanted);
        ids.push(madePct?.id);
        const apiPct = await adm<{ id: string }>(request, fin, 'POST', '/admin/promo-codes', { code: `${wanted}P`, kind: 'percent_discount', value: 10, planSlugs: [], target: 'all', perWorkspaceLimit: 1 });
        ids.push(apiPct.data?.id);
        // the referral itself: 300 credits, for one sponsor
        const code = madePct ? `${wanted}R` : wanted;
        if (!(await dlg.isVisible())) {
          await page.getByTestId('new-promo').click();
          await shown(dlg);
        }
        await dlg.locator('#promo-code').fill(code);
        await dlg.locator('#promo-kind').selectOption('credits');
        await dlg.locator('#promo-value').fill('300');
        await dlg.locator('#promo-target').selectOption('workspace');
        await pickShop(page, dlg, sponsor, dlg.locator('#promo-ws'));
        await rec.shot(page, 'parrain-credits-code');
        const p2 = await submit(page, 'promo-form-submit');
        const saved = await shown(page.getByText(`Code ${code} enregistré.`), 30_000);
        const made = await promoAdm(request, sa, code);
        ids.push(made?.id);
        rec.seen(`« ${wanted} » as −10 %: ${p1}; window open: ${refused.open}; alerts « ${refused.alerts} »; created all the same: ${!!madePct}. API (${wanted}P, −10 %): ${told(apiPct)}. As 300 credits for « ${sponsor.name} »: ${p2}; toast shown: ${saved}; ${promoText(made)}.`);
        expect(made, 'set-up: the referral code exists').not.toBeNull();
        // the sponsor, then the referee
        const lines = async (s: Shop) => (await admLedger(request, sa, s)).filter((r) => (r.reason ?? '') === `referral:${code}`);
        const own = await hit(request, sponsor.owner, 'POST', '/billing/promo/redeem', { code }, { idem: true });
        const cred0 = await creditsOf(request, referee.owner);
        const sCred0 = await creditsOf(request, sponsor.owner);
        const mp = await userPage(browser, referee.owner);
        const typed = await codeInDialog(mp, 'starter', code);
        const redeemButton = await shown(mp.getByTestId('promo-redeem'), 10_000);
        const byApi = redeemButton ? null : await hit(request, referee.owner, 'POST', '/billing/promo/redeem', { code }, { idem: true });
        if (redeemButton) await mp.getByTestId('promo-redeem').click();
        const toast = await until(() => toasts(mp), (t) => t.length > 0, { timeoutMs: 15_000 });
        await rec.shot(mp, 'referee-code-recorded');
        await cancelDialog(mp);
        const used = await until(() => promoAdm(request, sa, code), (p) => (p?.uses ?? 0) >= 1, { timeoutMs: 15_000 });
        const cred1 = await creditsOf(request, referee.owner);
        const sCred1 = await creditsOf(request, sponsor.owner);
        const early = { referee: await lines(referee), sponsor: await lines(sponsor) };
        rec.seen(`The sponsor uses its own code: ${said(own)}. The referee — window « ${typed.slice(0, 260)} »; « Utiliser le code » offered: ${redeemButton}${byApi ? ` (used by the API: ${said(byApi)})` : ''}; message « ${toast} ». Uses on the desk: ${used?.uses}. Credits of the referee ${cred0.total} → ${cred1.total}, of the sponsor ${sCred0.total} → ${sCred1.total}; referral lines so far: referee ${early.referee.length}, sponsor ${early.sponsor.length}.`);
        // the first paid invoice of the referee
        const starter = (await publicPlans(request)).find((p) => p.slug === 'starter')!;
        const co = await hit<{ checkoutUrl: string | null }>(request, referee.owner, 'POST', '/billing/checkout', { planId: starter.id, cycle: 'monthly' }, { idem: true });
        if (co.data?.checkoutUrl) await decide(request, referee.owner, co.data.checkoutUrl, 'paid');
        const sub = await until(() => subOf(request, referee.owner), (s) => s.plan.slug === 'starter' && s.status === 'active', { timeoutMs: 30_000 });
        const first = { referee: await until(() => lines(referee), (l) => l.length > 0, { timeoutMs: 20_000 }), sponsor: await until(() => lines(sponsor), (l) => l.length > 0, { timeoutMs: 20_000 }) };
        const sCred2 = await creditsOf(request, sponsor.owner);
        await openCredits(mp);
        const ledgerUi = await text(mp.locator('[data-testid="ledger-row"]').first(), 250);
        await rec.shot(mp, 'referee-ledger-after-first-payment');
        rec.seen(`First payment of the referee: ${said(co)}; ${subText(sub)}. Referral lines — referee: ${admLedText(first.referee)}; sponsor: ${admLedText(first.sponsor)}. Credits of the sponsor ${sCred1.total} → ${sCred2.total}. First row of the referee's ledger « ${ledgerUi} ».`);
        // the next paid invoice
        await devSubscription(request, referee.owner, 'dunning', { stage: 'd0' });
        const due = await until(() => subOf(request, referee.owner), (s) => !!s.unpaidInvoice, { timeoutMs: 30_000 });
        const pay2 = due.unpaidInvoice ? await hit<{ checkoutUrl: string }>(request, referee.owner, 'POST', `/billing/invoices/${due.unpaidInvoice.id}/pay`, {}) : null;
        if (pay2?.data?.checkoutUrl) await decide(request, referee.owner, pay2.data.checkoutUrl, 'paid');
        await until(() => subOf(request, referee.owner), (s) => s.status === 'active' && !s.unpaidInvoice, { timeoutMs: 30_000 });
        const paidInvoices = (await invoicesOf(request, referee.owner)).filter((i) => i.kind === 'subscription' && i.status === 'paid').length;
        const second = { referee: await lines(referee), sponsor: await lines(sponsor) };
        const again = await hit(request, referee.owner, 'POST', '/billing/promo/redeem', { code }, { idem: true });
        const desk = await promoAdm(request, sa, code);
        await openDesk(page);
        const rowText = await text(page.getByTestId('promos-panel').getByRole('row', { name: new RegExp(code) }), 300);
        await rec.shot(page, 'desk-referral-code');
        rec.seen(`Next invoice of the referee paid (${pay2 ? said(pay2) : 'no unpaid invoice'}): ${paidInvoices} paid subscription invoice(s); referral lines now — referee ${second.referee.length}, sponsor ${second.sponsor.length}. The referee uses the code again: ${said(again)}. Desk: ${promoText(desk)}; row « ${rowText} ».`);
        const line = (l: { action: string; bucket: string; credits: number }[]) => l.map((r) => `${r.action}/${r.bucket}/${r.credits}`);
        expect(refused.open, 'a « % remise » code named PARRAIN- is not created: the window stays open').toBe(true);
        expect(refused.alerts, 'and says why').not.toBe('');
        expect(madePct, 'nothing was created').toBeNull();
        expect(`${apiPct.status >= 400}/${Object.keys(apiPct.fields ?? {}).join(',')}`, 'the API refuses it on the code').toBe('true/code');
        expect(`${made?.kind}/${made?.value}`, 'the referral is a credits code of 300').toBe('credits/300');
        expect(own.status, 'the sponsor cannot use its own code').toBeGreaterThanOrEqual(400);
        expect(used?.uses, 'the use of the referee is recorded').toBe(1);
        expect(toast, 'the referee is not told that credits were added').not.toMatch(/crédits ajoutés à votre solde/);
        expect(`${cred1.total - cred0.total}/${sCred1.total - sCred0.total}`, 'nothing is credited when the code is entered').toBe('0/0');
        expect(early.referee.length + early.sponsor.length, 'no referral line before the first payment').toBe(0);
        expect(line(first.referee), 'first paid invoice: 300 credits for the referee, one grant line').toEqual(['grant/plan/300']);
        expect(line(first.sponsor), 'and 300 for the sponsor').toEqual(['grant/plan/300']);
        expect(sCred2.total - sCred1.total, 'the sponsor has 300 credits more').toBe(300);
        expect(paidInvoices, 'set-up: the referee paid a second invoice').toBeGreaterThanOrEqual(2);
        expect(`${second.referee.length}/${second.sponsor.length}`, 'the next paid invoice gives nothing more').toBe('1/1');
        expect(`${again.status} ${again.code}`, 'the referee cannot use the code twice').toBe('409 PROMO_ALREADY_USED');
        expect(desk?.uses, 'the desk counts 1 use').toBe(1);
      } finally {
        await page.keyboard.press('Escape').catch(() => undefined);
        for (const id of ids) await retirePromo(request, sa, id);
      }
    },
  );

  wfCase(
    {
      id: 'PCK-015',
      area: AREA,
      kind: 'workflow',
      title: 'The pack window holds the name in French, Arabic and English: each reader gets their language, editing the price erases no name, an emptied Arabic name is read in French',
      factors: { screen: '/admin/credits', role: 'finance', action: 'create pack with three names › edit the price only › empty the Arabic name', language: 'fr · ar · en (what a shop is offered)', catalogue: 'the pack is on sale to every shop during the case', global: 'yes' },
      steps: [
        'Finance admin › Crédits & codes promo › « + Pack »: slug, « Nom (français) », « Nom (arabe) », « Nom (anglais) », 700 credits, 650 DA; save',
        'Read the pack on the desk and what a shop is offered in French, Arabic and English',
        'Row › Actions › « Modifier le pack »: read the three names, change the price only (700 DA), save; read the names again',
        '« Modifier le pack » again: empty the Arabic name, save; read what an Arabic and an English reader are offered',
      ],
      expected:
        'The window has three name fields, French required. Saved ⇒ the pack holds the three names and a shop is offered the pack under the name of its language. Opened again the window shows the three names; saving another field keeps them. An emptied Arabic name ⇒ an Arabic reader is offered the French name, the English one is unchanged.',
      spec: '03 §28 PCK-01 (`name` is localized `{ fr, ar?, en? }`: one field per language, French required, an empty Arabic or English name falls back to French — 22/12) · 12 §26 Credit packs & promos (pack window: three names, « saving a pack never erases a name ») · tester point 48 (« can be filled in with Edit the pack »)',
    },
    async ({ browser, request, rec }) => {
      const fin = await admin(request, 'finance');
      const page = await adminPage(browser, fin);
      const t = tag();
      const slug = `qa-adm-pack-${t}`;
      const names = { fr: `QA adm pack ${t}`, ar: `باقة الاختبار ${t}`, en: `QA adm test pack ${t}` };
      const offeredAs = async (locale: 'fr' | 'ar' | 'en') => ((await (await request.get(`${API}/credit-packs`, { headers: { 'Accept-Language': locale } })).json()) as { data?: { slug: string; name: string }[] }).data?.find((x) => x.slug === slug)?.name ?? '(not offered)';
      const held = async () => ((await packsAdm(request, sa)).find((x) => x.slug === slug)?.nameI18n ?? null) as { fr?: string; ar?: string; en?: string } | null;
      const row = () => page.getByTestId('packs-panel').getByRole('row', { name: new RegExp(esc(names.fr)) });
      const dlg = page.getByTestId('dlg-pack');
      const fields = async () => ({ fr: await value(dlg.locator('#pk-name')), ar: await value(dlg.locator('#pk-name-ar')), en: await value(dlg.locator('#pk-name-en')) });
      let packId: string | undefined;
      try {
        await openDesk(page);
        await page.getByTestId('new-pack').click();
        await shown(dlg);
        const labels = await dialogText(page, 900);
        await dlg.locator('#pk-slug').fill(slug);
        await dlg.locator('#pk-name').fill(names.fr);
        await dlg.locator('#pk-name-ar').fill(names.ar);
        await dlg.locator('#pk-name-en').fill(names.en);
        await dlg.locator('#pk-credits').fill('700');
        await dlg.locator('#pk-price').fill('650');
        await rec.shot(page, 'pack-three-names');
        const p1 = await submit(page, 'dlg-pack-submit');
        const saved1 = await shown(page.getByText('Pack enregistré.'), 30_000);
        packId = (await packsAdm(request, sa)).find((x) => x.slug === slug)?.id;
        const held1 = await held();
        const offered1 = { fr: await offeredAs('fr'), ar: await offeredAs('ar'), en: await offeredAs('en') };
        rec.seen(`Window « ${labels.slice(0, 300)} ». Create: ${p1}; « Pack enregistré. » shown: ${saved1}. Names held: ${JSON.stringify(held1)}. Offered to a shop — fr « ${offered1.fr} », ar « ${offered1.ar} », en « ${offered1.en} ».`);
        // the price only
        await shown(row(), 20_000);
        await pick(page, row(), 'Modifier le pack');
        await shown(dlg);
        const opened = await fields();
        await dlg.locator('#pk-price').fill('700');
        await rec.shot(page, 'pack-edit-shows-three-names');
        const p2 = await submit(page, 'dlg-pack-submit');
        await until(() => packsAdm(request, sa).then((l) => l.find((x) => x.slug === slug)?.priceWebDzd), (v) => v === 700, { timeoutMs: 20_000 });
        const after2 = (await packsAdm(request, sa)).find((x) => x.slug === slug) ?? null;
        const held2 = await held();
        rec.seen(`« Modifier le pack » opens with fr « ${opened.fr} », ar « ${opened.ar} », en « ${opened.en} ». Price only: ${p2}; price now ${after2?.priceWebDzd} DA; names held: ${JSON.stringify(held2)}.`);
        // the Arabic name emptied
        await shown(dlg, 1_000).then(async (open) => (open ? cancelDialog(page) : undefined));
        await pick(page, row(), 'Modifier le pack');
        await shown(dlg);
        await dlg.locator('#pk-name-ar').fill('');
        const hintText = await dialogText(page, 900);
        const p3 = await submit(page, 'dlg-pack-submit');
        const held3 = await until(held, (h) => !h?.ar, { timeoutMs: 20_000 });
        const offered3 = { fr: await offeredAs('fr'), ar: await offeredAs('ar'), en: await offeredAs('en') };
        rec.seen(`Arabic name emptied: ${p3}; names held: ${JSON.stringify(held3)}. Offered — fr « ${offered3.fr} », ar « ${offered3.ar} », en « ${offered3.en} ».`);
        expect(labels, 'the window has a name field per language').toMatch(/Nom \(français\)[\s\S]*Nom \(arabe\)[\s\S]*Nom \(anglais\)/i);
        expect(saved1, 'the pack is saved').toBe(true);
        expect(held1, 'the pack holds the three names').toEqual(names);
        expect(offered1, 'a shop is offered the pack under the name of its language').toEqual(names);
        expect(opened, 'the window opens with the three names').toEqual(names);
        expect(after2?.priceWebDzd, 'the price is saved').toBe(700);
        expect(held2, 'saving another field erases no name').toEqual(names);
        expect(hintText, 'the window says what an empty name does').toMatch(/vide : le nom français est affiché/i);
        expect(held3?.fr, 'the French name stays').toBe(names.fr);
        expect(offered3.ar, 'an emptied Arabic name is read in French').toBe(names.fr);
        expect(offered3.en, 'the English name is unchanged').toBe(names.en);
      } finally {
        await cancelDialog(page).catch(() => undefined);
        await retirePack(request, sa, packId ?? (await packsAdm(request, sa)).find((x) => x.slug === slug)?.id);
      }
    },
  );
});

/** The names of the packs on sale on the web, as a reader of that language is given them (`GET /credit-packs`). */
const packNamesIn = async (request: APIRequestContext, locale: 'en' | 'ar') => ((await (await request.get(`${API}/credit-packs`, { headers: { 'Accept-Language': locale } })).json()) as { data?: { name: string }[] }).data?.map((p) => p.name) ?? [];

/** A shop buys a pack on the web: checkout, then « Payé » on the fake gateway. */
async function buyPack(request: APIRequestContext, shop: Shop, packId: string) {
  const co = await hit<{ checkoutUrl: string }>(request, shop.owner, 'POST', '/credits/packs/checkout', { packId }, { idem: true });
  expect(co.status, `set-up: the pack checkout opened (${said(co)})`).toBeLessThan(300);
  await decide(request, shop.owner, co.data.checkoutUrl, 'paid');
  return co;
}

/**
 * The owner types a promo code in « Changer de plan » for a plan and presses « Appliquer ». Returns what the dialog then
 * reads (the dialog stays open: the caller reads more or closes it).
 */
async function codeInDialog(mp: Page, slug: string, code: string): Promise<string> {
  await openBilling(mp);
  await mp.getByTestId(`plan-cta-${slug}`).click();
  await expect(mp.getByTestId('change-plan-dialog'), `the dialog « Changer de plan » for ${slug}`).toBeVisible({ timeout: 20_000 });
  await expect(mp.getByTestId('promo-input'), 'the promo code field of the dialog').toBeVisible({ timeout: 20_000 });
  const before = await dialogText(mp, 1500);
  await mp.getByTestId('promo-input').fill(code);
  await mp.getByTestId('promo-apply').click();
  await until(() => dialogText(mp, 1500), (t) => t !== before, { timeoutMs: 12_000 });
  await mp.waitForTimeout(1_000); // the preview is computed again once the code is accepted
  return dialogText(mp, 1500);
}

/** Fills the create dialog of a plan: slug, French name, prices and the six limits (small values unless given). */
async function fillPlan(dlg: Locator, v: { slug: string; name: string; pm: number; py: number; limits?: Record<string, number> }) {
  await dlg.locator('#p-slug').fill(v.slug);
  await dlg.locator('#p-fr').fill(v.name);
  await dlg.locator('#p-pm').fill(String(v.pm));
  await dlg.locator('#p-py').fill(String(v.py));
  for (const [k, n] of Object.entries({ maxPages: 2, maxAgents: 2, maxProducts: 40, maxConversationsPerMonth: 500, maxMembers: 3, monthlyCredits: 900, ...v.limits })) await dlg.locator(`#p-${k}`).fill(String(n));
}
