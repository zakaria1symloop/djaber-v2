// Workflow test — area « billing » (QA campaign 20/12/2026): part B8 « plan, pack, credits used, limits reached » and the
// known client point « Payment link in test mode » (00-known-points.md §2 / §6).
// The payment gateway is the FAKE one (`/dev-payments/:id`: Payé · Échoué · Expiré · En attente) and time is moved with
// `/dev/billing/*`: no real payment, no real message. Every shop is created by this file (prefix `wfbil`); no plan, pack
// or platform setting is ever changed. Expected results: docs/specs 02 §5–6, 04 §6 / §7 / §14, 10 FL-09 / FL-10 / FL-28,
// 11 (error catalogue), 13 (AT-BIL, AT-PCK, AT-DLG-14).
import { test, type Page } from '@playwright/test';
import { conversationOf, createAgent, inject, messagesOf, nextSender, type RealMessage } from '../e2e/support/m4-real';
import { billingClock, chooseOnGateway, devSubscription, packsOf } from '../e2e/support/m9';
import type { Account } from '../e2e/support/m1';
import type { APIRequestContext } from '@playwright/test';
import { expect, mainText as kitMainText, until, userPage, wfCase } from './support/kit';
import {
  agentPages,
  aiShop,
  allBanners,
  amountRe,
  cashOf,
  cashText,
  createLink,
  credText,
  creditsOf,
  crowdedFree,
  crowdedShop,
  da,
  day,
  daysBetween,
  decide,
  facebookOf,
  freeShop,
  gatewayPage,
  get,
  historyText,
  hit,
  invoicePdf,
  invoicesOf,
  invText,
  ledgerOf,
  ledText,
  mailsOf,
  mailText,
  mkOrder,
  notifsOf,
  notifText,
  openBilling,
  openCredits,
  openScreen,
  orderOf,
  paidShop,
  payPlan,
  payText,
  planCheckout,
  plusMonths,
  post,
  returnOf,
  said,
  sameDay,
  setCredits,
  shellBanner,
  subOf,
  subText,
  textOf,
  trialShop,
  waitLink,
  waitMail,
  type Invoice,
} from './support/billing';

// no serial mode: every case builds (or finds) the shop state it starts from
test.describe.configure({ timeout: 420_000 });

const one = (s: string) => s.replace(/\s+/g, ' ').trim();
/** The visible text of the screen, without the menu of the settings section. */
const mainText = async (page: Page, max = 600) => (await kitMainText(page, 4000)).replace(/^PARAMÈTRES .*?Zone de danger\s*/, '').slice(0, max);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const card = (page: Page, slug: string) => page.locator(`[data-testid="plan-card"][data-plan="${slug}"]`);
const cta = (page: Page, slug: string) => page.getByTestId(`plan-cta-${slug}`);
const invoiceRow = (page: Page, number: string) => page.locator(`[data-testid="invoice-row"][data-number="${number}"]`);
/** The state of the return page (`verifying`, `success`, `pending`, `failed`, `expired`, `unknown`), once `want` accepts it. */
const returnState = (page: Page, want: (s: string) => boolean, timeoutMs = 90_000) =>
  until(async () => (await page.getByTestId('checkout-status').getAttribute('data-state', { timeout: 5_000 }).catch(() => null)) ?? '', want, { timeoutMs });
const linkState = (page: Page, want: (s: string) => boolean, timeoutMs = 60_000) =>
  until(async () => (await page.getByTestId('payment-link-dialog').getAttribute('data-status', { timeout: 5_000 }).catch(() => null)) ?? '', want, { timeoutMs });
const paidInvoices = (list: Invoice[], kind = 'subscription') => list.filter((i) => i.status === 'paid' && i.kind === kind);
const newOnes = (after: Invoice[], before: Invoice[]) => after.filter((i) => !before.some((b) => b.id === i.id));

/**
 * Plan & facturation → the button of the plan → the dialog « Changer de plan » → « Payer … » → the fake gateway page.
 * Returns what the dialog and the gateway page said; the browser is left on the gateway page.
 */
async function startPlanPayment(page: Page, slug: 'starter' | 'pro'): Promise<{ preview: string; button: string; gatewayAmount: string; gatewayUrl: string }> {
  await openBilling(page);
  await cta(page, slug).click();
  const d = page.getByRole('dialog');
  await expect(d.getByTestId('change-plan-dialog')).toBeVisible({ timeout: 30_000 });
  await expect(d.getByTestId('change-submit')).toBeEnabled({ timeout: 30_000 });
  const preview = one(await d.getByTestId('change-preview').innerText());
  const button = one(await d.getByTestId('change-submit').innerText());
  await d.getByTestId('change-submit').click();
  await expect(page).toHaveURL(/\/dev-payments\//, { timeout: 60_000 });
  const gatewayAmount = one(await page.getByTestId('dev-pay-amount').innerText());
  return { preview, button, gatewayAmount, gatewayUrl: page.url() };
}
/** The AI messages of a conversation, once `want` accepts the list (or the time is over). */
const thread = (request: APIRequestContext, a: Account, conversationId: string, want: (m: RealMessage[]) => boolean, timeoutMs = 60_000) => until(() => messagesOf(request, a, conversationId), want, { timeoutMs, everyMs: 1_000 });
const lines = (m: RealMessage[]) =>
  [...m]
    .reverse()
    .filter((x) => x.text)
    .map((x) => `${x.author}: « ${x.text} »`)
    .join(' | ');
const UNAVAILABLE = 'Désolé, notre assistant est momentanément indisponible. Un membre de l\'équipe vous répondra bientôt. 🙏';
/** A pack of 500 credits bought on the web through the fake gateway (checkout + « Payé »). */
async function buyPack(request: APIRequestContext, a: Account, outcome: 'paid' | 'failed' | 'expired' = 'paid') {
  const pack = (await packsOf(request, a)).find((p) => p.slug === 'pack-500')!;
  const co = await hit<{ checkoutUrl: string; ref: string }>(request, a, 'POST', '/credits/packs/checkout', { packId: pack.id }, { idem: true });
  expect(co.status, `pack checkout: ${said(co)}`).toBeLessThan(300);
  const gw = await gatewayPage(request, co.data.checkoutUrl);
  await decide(request, a, co.data.checkoutUrl, outcome);
  return { ...co.data, gatewayAmount: gw.amount, gatewayText: gw.text };
}
const enableOnlinePayment = (request: APIRequestContext, a: Account, on = true) => hit(request, a, 'PATCH', '/workspace', { onlinePaymentEnabled: on });
async function openOrder(page: Page, id: string) {
  await openScreen(page, `/fr/orders/${id}`, '[data-testid="payment-block"]');
}
/** Order page → « Lien de paiement » → « Créer le lien »: the URL once the link is « créé ». */
async function createLinkOnScreen(page: Page): Promise<string> {
  await page.getByTestId('open-payment-link').click();
  await expect(page.getByTestId('payment-link-dialog')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('dialog-submit').click();
  await linkState(page, (s) => s === 'pending');
  return page.getByTestId('payment-link-url').inputValue({ timeout: 10_000 });
}

test.describe('Billing: plan, pack, credits, limits — and the order payment link', () => {
  /* =====================================================================================================================
   *  1. Subscription: starting point × action × payment outcome
   * ===================================================================================================================== */

  wfCase(
    {
      id: 'BIL-001', area: 'billing', kind: 'workflow', title: 'New shop: 14-day Pro trial with 300 credits, nothing to pay',
      factors: { start: 'new shop (just signed up)', action: 'none', payment: 'none', follows: 'subscription, credits, invoices, billing screen' },
      steps: ['Sign up a new shop', 'Read its subscription, credits and invoices', 'Open Paramètres › Plan & facturation, then Paramètres › Crédits'],
      expected:
        'The shop is on a free trial of the Pro plan for 14 days (no billing cycle, no invoice, nothing to pay) and has 300 credits, given once (« grant » +300). Plan & facturation says « Essai gratuit Pro · se termine le <date> », the Pro card carries « ESSAI » and the invoice list is empty.',
      spec: 'docs/specs/04-business-rules.md §14 Trial (D60) · 02-actors-roles.md §5 · AT-BIL-13',
    },
    async ({ browser, request, rec }) => {
      const shop = await trialShop(request);
      const a = shop.owner;
      const [sub, credits, ledger, invoices] = [await subOf(request, a), await creditsOf(request, a), await ledgerOf(request, a), await invoicesOf(request, a)];
      rec.seen(`subscription: ${subText(sub)} (trial length ${daysBetween(sub.currentPeriodStart, sub.trialEndsAt ?? sub.currentPeriodStart)} days)`);
      rec.seen(`credits: ${credText(credits)} · history: ${ledText(ledger)}`);
      rec.seen(`invoices: ${invText(invoices)}`);
      const page = await userPage(browser, a);
      await openBilling(page);
      rec.seen(`Plan & facturation: ${await mainText(page, 260)}`);
      const proCard = one(await card(page, 'pro').innerText());
      const invoicesCard = await textOf(page, '[data-testid="invoices-card"]', 160);
      rec.seen(`Pro card: ${proCard.slice(0, 120)} · invoices block: ${invoicesCard}`);
      await rec.shot(page, 'billing-trial');
      await openCredits(page);
      rec.seen(`Crédits: ${await textOf(page, '[data-testid="credits-tiles"]', 260)}`);
      await rec.shot(page, 'credits-trial');
      expect(`${sub.plan.slug}/${sub.status}/${sub.billingCycle}`).toBe('pro/trial/none');
      expect(daysBetween(sub.currentPeriodStart, sub.trialEndsAt!), 'length of the trial in days').toBe(14);
      expect(credits.plan.limit, 'trial credits').toBe(300);
      expect(ledger.filter((l) => l.action === 'grant' && l.bucket === 'plan' && l.credits === 300).length, 'one grant of 300').toBe(1);
      expect(invoices.length, 'no invoice during the trial').toBe(0);
      expect(proCard).toContain('ESSAI');
      expect(invoicesCard).toContain('Aucune facture');
      await openBilling(page);
      await expect(page.getByText(/Essai gratuit Pro · se termine le/)).toBeVisible();
    },
  );

  wfCase(
    {
      id: 'BIL-002', area: 'billing', kind: 'workflow', title: 'Trial → Starter monthly, paid on the gateway: plan active, invoice, credits',
      factors: { start: 'trial running', action: 'subscribe Starter, monthly', payment: 'paid', follows: 'subscription dates, invoice + PDF, credits, return page, billing screen, e-mails' },
      steps: ['Plan & facturation › « Passer à Starter »', 'Dialog « Changer de plan »: read the amount, click « Payer 1 900 DA (CIB / Edahabia) »', 'On the (fake) gateway page choose « Payé »', 'Read the return page, then go back to Plan & facturation'],
      expected:
        'The gateway asks 1 900 DA. Return page: payment confirmed, « Starter actif jusqu\'au <today + 1 month> » with the invoice number. The subscription is Starter, active, monthly, and a new period of one month starts today. One invoice F-<year>-<number> of 1 900 DA, paid (« PAYÉE »), with a PDF. The credits of the month are the Starter allowance: 1 500 (new credit period). The Starter card says « VOTRE PLAN ».',
      spec: 'docs/specs/02-actors-roles.md §5 (upgrade from a trial: a new period starts today) · 10-user-flows.md FL-09 step 3, FL-28 · 04 §14 Invoices',
    },
    async ({ browser, request, rec }) => {
      const shop = await trialShop(request);
      const a = shop.owner;
      const t0 = Date.now();
      const page = await userPage(browser, a);
      const pay = await startPlanPayment(page, 'starter');
      rec.seen(`dialog: « ${pay.preview} » · button « ${pay.button} » · fake gateway page asks ${pay.gatewayAmount}`);
      await rec.shot(page, 'gateway-page');
      await chooseOnGateway(page, 'paid');
      const state = await returnState(page, (s) => s !== '' && s !== 'verifying');
      const returnText = await mainText(page, 300);
      rec.seen(`return page [${state}]: ${returnText}`);
      await rec.shot(page, 'return-page');
      const sub = await until(() => subOf(request, a), (s) => s.plan.slug === 'starter' && s.status === 'active');
      const [invoices, credits] = [await invoicesOf(request, a), await creditsOf(request, a)];
      const paid = paidInvoices(invoices);
      const pdf = paid[0] ? await invoicePdf(request, a, paid[0]) : null;
      rec.seen(`subscription: ${subText(sub)}`);
      rec.seen(`invoices: ${invText(invoices)} · PDF: ${pdf ? `${pdf.status} ${pdf.type}, ${pdf.bytes} bytes` : 'none'}`);
      rec.seen(`credits: ${credText(credits)} · history: ${ledText(await ledgerOf(request, a))}`);
      await openBilling(page);
      rec.seen(`Plan & facturation: ${await mainText(page, 220)}`);
      rec.seen(`e-mails to the owner since the payment: ${mailText(mailsOf(a.email, t0))}`);
      await rec.shot(page, 'billing-after');
      expect(pay.gatewayAmount).toMatch(amountRe(1900));
      expect(state).toBe('success');
      expect(returnText).toMatch(/Starter actif jusqu.au/);
      expect(`${sub.plan.slug}/${sub.status}/${sub.billingCycle}`).toBe('starter/active/monthly');
      expect(sameDay(sub.currentPeriodStart, Date.now()), 'the period starts today').toBe(true);
      expect(day(sub.currentPeriodEnd), 'the period ends one month later').toBe(day(plusMonths(sub.currentPeriodStart, 1)));
      expect(paid.length, 'one paid subscription invoice').toBe(1);
      expect(paid[0]!.amount).toBe(1900);
      expect(paid[0]!.number).toMatch(new RegExp(`^F-${new Date().getFullYear()}-\\d+$`));
      expect(pdf?.isPdf, 'the invoice PDF is a PDF file').toBe(true);
      expect(returnText).toContain(paid[0]!.number);
      expect(credits.plan.limit).toBe(1500);
      expect(credits.plan.remaining).toBe(1500);
      await expect(card(page, 'starter')).toContainText('VOTRE PLAN');
      await expect(invoiceRow(page, paid[0]!.number)).toContainText('PAYÉE');
      await expect(invoiceRow(page, paid[0]!.number)).toContainText(amountRe(1900));
    },
  );

  wfCase(
    {
      id: 'BIL-003', area: 'billing', kind: 'workflow', title: 'Trial → Pro yearly, paid: one year of plan, credits still given month by month',
      factors: { start: 'trial running', action: 'subscribe Pro, yearly', payment: 'paid', follows: 'subscription dates, invoice, credits period, billing screen' },
      steps: ['Ask the checkout of the Pro plan, yearly', 'Read the (fake) gateway page', 'Choose « Payé »', 'Open Plan & facturation'],
      expected:
        'The gateway asks 49 000 DA. The subscription is Pro, active, yearly: the period ends one year from today. One invoice of 49 000 DA, paid. Credits: 5 000 for the current month — a yearly plan is 12 monthly credit periods, so the credit period ends one month from today, not in one year. The Pro card says « VOTRE PLAN ».',
      spec: 'docs/specs/02-actors-roles.md §5 (seed plans, prices) and §6 (credit period = one month, yearly = 12 periods) · AT-BIL-05',
    },
    async ({ browser, request, rec }) => {
      const shop = await trialShop(request);
      const a = shop.owner;
      const co = await planCheckout(request, a, 'pro', 'yearly');
      rec.seen(`checkout: ${said(co)}, to pay now ${co.data ? da(co.data.preview.amountNow) : '—'}`);
      const gw = await gatewayPage(request, co.data.checkoutUrl!);
      rec.seen(`fake gateway page: ${gw.text.slice(0, 160)}`);
      await decide(request, a, co.data.checkoutUrl!, 'paid');
      const sub = await until(() => subOf(request, a), (s) => s.status === 'active');
      const [invoices, credits] = [await invoicesOf(request, a), await creditsOf(request, a)];
      const creditEnd = (credits.plan as { periodEnd?: string }).periodEnd ?? '';
      rec.seen(`subscription: ${subText(sub)}`);
      rec.seen(`invoices: ${invText(invoices)}`);
      rec.seen(`credits: ${credText(credits)}, credit period ends ${day(creditEnd)}`);
      const page = await userPage(browser, a);
      await openBilling(page);
      rec.seen(`Plan & facturation: ${await mainText(page, 220)}`);
      await rec.shot(page, 'billing-yearly');
      expect(gw.amount).toMatch(amountRe(49000));
      expect(`${sub.plan.slug}/${sub.status}/${sub.billingCycle}`).toBe('pro/active/yearly');
      expect(day(sub.currentPeriodEnd), 'the period ends one year later').toBe(day(plusMonths(sub.currentPeriodStart, 12)));
      expect(paidInvoices(invoices).map((i) => i.amount)).toEqual([49000]);
      expect(credits.plan.limit).toBe(5000);
      expect(day(creditEnd), 'the credit period is one month').toBe(day(plusMonths(sub.currentPeriodStart, 1)));
      await expect(card(page, 'pro')).toContainText('VOTRE PLAN');
    },
  );

  for (const o of [
    { id: 'BIL-004', outcome: 'failed' as const, word: 'failed (« Échoué »)', heading: 'Paiement refusé.', action: 'return-retry', says: '« Paiement refusé. » with a way to try again' },
    { id: 'BIL-005', outcome: 'expired' as const, word: 'expired (« Expiré », the 15-minute session ran out)', heading: 'Session de paiement expirée.', action: 'return-restart', says: '« Session de paiement expirée. » with « Recommencer »' },
  ])
    wfCase(
      {
        id: o.id, area: 'billing', kind: 'workflow', title: `Trial → Starter monthly, payment ${o.outcome}: nothing changes`,
        factors: { start: 'trial running', action: 'subscribe Starter, monthly', payment: o.word, follows: 'subscription, invoices, credits, return page' },
        steps: ['Plan & facturation › « Passer à Starter » › « Payer 1 900 DA »', `On the (fake) gateway page choose the outcome: ${o.outcome}`, 'Read the return page', 'Read the subscription, the invoices and the credits again'],
        expected: `The return page says ${o.says}. Nothing changed: the shop is still in its trial with the same end date, no invoice was created, the credits are the same.`,
        spec: 'docs/specs/10-user-flows.md FL-09 F-1, FL-28 (ÉCHEC PAYMENT_FAILED · EXPIRÉ PAYMENT_EXPIRED) · 11-error-catalogue.md PAYMENT_FAILED / PAYMENT_EXPIRED',
      },
      async ({ browser, request, rec }) => {
        const shop = await trialShop(request);
        const a = shop.owner;
        const before = { sub: await subOf(request, a), credits: await creditsOf(request, a), invoices: await invoicesOf(request, a) };
        const page = await userPage(browser, a);
        const pay = await startPlanPayment(page, 'starter');
        await chooseOnGateway(page, o.outcome);
        const state = await returnState(page, (s) => s !== '' && s !== 'verifying');
        const returnText = await mainText(page, 300);
        rec.seen(`fake gateway asked ${pay.gatewayAmount}; outcome ${o.outcome}; return page [${state}]: ${returnText}`);
        await rec.shot(page, 'return-page');
        const after = { sub: await subOf(request, a), credits: await creditsOf(request, a), invoices: await invoicesOf(request, a) };
        rec.seen(`subscription before: ${subText(before.sub)} · after: ${subText(after.sub)}`);
        rec.seen(`invoices after: ${invText(after.invoices)} · credits before: ${credText(before.credits)} · after: ${credText(after.credits)}`);
        expect(state).toBe(o.outcome);
        await expect(page.getByRole('heading', { name: o.heading })).toBeVisible();
        await expect(page.getByTestId(o.action)).toBeVisible();
        expect(after.sub.id, 'same subscription').toBe(before.sub.id);
        expect(`${after.sub.plan.slug}/${after.sub.status}`).toBe('pro/trial');
        expect(after.sub.trialEndsAt).toBe(before.sub.trialEndsAt);
        expect(after.invoices.length, 'no invoice created').toBe(before.invoices.length);
        expect(after.credits.total).toBe(before.credits.total);
      },
    );

  wfCase(
    {
      id: 'BIL-006', area: 'billing', kind: 'workflow', title: 'Trial → Starter monthly, bank answer pending, then paid later: activated when the confirmation arrives',
      factors: { start: 'trial running', action: 'subscribe Starter, monthly', payment: 'pending (« En attente »), then paid', follows: 'return page, subscription' },
      steps: ['Plan & facturation › « Passer à Starter » › « Payer 1 900 DA »', 'On the (fake) gateway page choose « En attente »', 'Read the return page and the subscription', 'The bank confirms later (the gateway sends « paid »)', 'Read the return page and the subscription again'],
      expected:
        'While the bank has not confirmed, the return page stays on the check (« Confirmation du paiement auprès de Chargily (CIB / Edahabia)… ») and nothing changed: the shop is still in its trial. When the confirmation arrives the same page shows the success and the plan is Starter, active.',
      spec: 'docs/specs/10-user-flows.md FL-28 steps 2–4 · AT-BIL-01 / AT-BIL-12 (pending then success when the webhook is late)',
    },
    async ({ browser, request, rec }) => {
      const shop = await trialShop(request);
      const a = shop.owner;
      const page = await userPage(browser, a);
      const pay = await startPlanPayment(page, 'starter');
      await chooseOnGateway(page, 'pending');
      const waiting = await returnState(page, (s) => s !== '', 60_000);
      const waitingText = await mainText(page, 260);
      const mid = await subOf(request, a);
      rec.seen(`return page while pending [${waiting}]: ${waitingText}`);
      rec.seen(`subscription while pending: ${subText(mid)}`);
      await rec.shot(page, 'return-pending');
      await decide(request, a, pay.gatewayUrl, 'paid'); // the late confirmation of the bank
      const done = await returnState(page, (s) => s === 'success', 90_000);
      rec.seen(`return page after the late confirmation [${done}]: ${await mainText(page, 260)}`);
      const sub = await until(() => subOf(request, a), (s) => s.status === 'active');
      rec.seen(`subscription after: ${subText(sub)}`);
      await rec.shot(page, 'return-success');
      expect(waiting).toBe('verifying');
      expect(waitingText).toMatch(/Confirmation du paiement auprès de Chargily/);
      expect(mid.status, 'still the trial while the bank has not confirmed').toBe('trial');
      expect(done).toBe('success');
      expect(`${sub.plan.slug}/${sub.status}/${sub.billingCycle}`).toBe('starter/active/monthly');
    },
  );

  wfCase(
    {
      id: 'BIL-007', area: 'billing', kind: 'workflow', title: 'Trial → Pro monthly, the gateway confirms the same payment twice: activated once',
      factors: { start: 'trial running', action: 'subscribe Pro, monthly', payment: 'paid twice (the confirmation of the same checkout arrives again, and the return check is replayed)', follows: 'invoices, period, credits' },
      steps: ['Ask the checkout of the Pro plan, monthly, and choose « Payé »', 'Note the invoices, the period end and the credits', 'The gateway sends « paid » again for the same checkout; the return check is called twice more', 'Read the invoices, the period end and the credits again'],
      expected: 'One activation only: still one paid invoice of 4 900 DA, the period end does not move, the credits are given once (5 000, one « renewal » line), the return check keeps answering « success » with the same invoice number.',
      spec: 'docs/specs/10-user-flows.md FL-09 F-2 (webhook twice / verify replayed ⇒ no-op) · AT-BIL-01',
    },
    async ({ browser, request, rec }) => {
      const shop = await trialShop(request);
      const a = shop.owner;
      const co = await planCheckout(request, a, 'pro', 'monthly');
      await decide(request, a, co.data.checkoutUrl!, 'paid');
      const first = await until(() => subOf(request, a), (s) => s.status === 'active');
      const snap = async () => ({ sub: await subOf(request, a), invoices: await invoicesOf(request, a), credits: await creditsOf(request, a), ledger: await ledgerOf(request, a) });
      const before = await snap();
      rec.seen(`after the first confirmation: ${subText(first)} · invoices: ${invText(before.invoices)} · credits: ${credText(before.credits)}`);
      const again = await decide(request, a, co.data.checkoutUrl!, 'paid');
      const r1 = await returnOf(request, a, co.data.ref!);
      const r2 = await returnOf(request, a, co.data.ref!);
      await wait(3_000);
      const after = await snap();
      rec.seen(`second « paid » for the same checkout: answered ${again.status}; return check replayed: ${r1.status} / ${r2.status}, invoice ${r2.invoiceNumber}`);
      rec.seen(`after the replay: ${subText(after.sub)} · invoices: ${invText(after.invoices)} · credits: ${credText(after.credits)} · history: ${ledText(after.ledger)}`);
      rec.note('The fake gateway signs a new event for the second « paid » of the same checkout; the replay of the very same event id (signature and event dedup) is covered by the API integration tests (AT-BIL-01).');
      const page = await userPage(browser, a);
      await openBilling(page);
      rec.seen(`Plan & facturation, invoices block: ${await textOf(page, '[data-testid="invoices-card"]', 240)}`);
      await rec.shot(page, 'billing-after-replay');
      expect(paidInvoices(after.invoices).map((i) => i.amount), 'one paid invoice').toEqual([4900]);
      expect(after.sub.currentPeriodEnd, 'the period end did not move').toBe(before.sub.currentPeriodEnd);
      expect(after.credits.plan.limit).toBe(5000);
      expect(after.credits.total, 'credits given once').toBe(before.credits.total);
      expect(after.ledger.filter((l) => l.action === 'renewal').length, 'one « renewal » line of credits').toBe(1);
      expect([r1.status, r2.status]).toEqual(['success', 'success']);
      expect(r2.invoiceNumber).toBe(paidInvoices(before.invoices)[0]!.number);
    },
  );

  wfCase(
    {
      id: 'BIL-008', area: 'billing', kind: 'workflow', title: 'Trial ended with 2 pages and 2 agents: Free plan at once, the newest page and its agent paused, nothing read-only',
      factors: { start: 'trial running, 2 Facebook pages, 2 active AI agents', action: 'the trial ends (day 15)', payment: 'none', follows: 'subscription, credits, pages, agents, banner, e-mail, writing still possible' },
      steps: ['Shop with two pages and one active agent on each', 'The trial reaches its end (the daily job runs)', 'Read the subscription, the credits, the pages, the agents', 'Create a product (is the shop read-only?)', 'Open Pages and Plan & facturation'],
      expected:
        'The trial subscription is over and a Free subscription is active at once (no billing cycle). Free limits apply: 1 page, 1 agent, 100 credits. The newest page (« Boutique Démo 2 ») is paused by the plan (« EN PAUSE (PLAN) », messages kept, AI silent) and so is one agent — the agent answering on the page that stays connected (« Vendeur ancien ») keeps its slot. Nothing is deleted and nothing is read-only: a product can still be created. Banner « Plan expiré le … — limites du plan gratuit appliquées (1 page, 1 agent) ». The owner is told « Plan expiré » in the app and by e-mail.',
      spec: 'docs/specs/02-actors-roles.md §5 « Expiry / downgrade — single rule » · 04 §14 Trial · AT-BIL-02 · 03 §15 subscription.expired',
    },
    async ({ browser, request, rec }) => {
      const shop = await crowdedShop(request);
      const a = shop.owner;
      const start = await subOf(request, a);
      rec.seen(`before: ${subText(start)}`);
      if (start.status === 'trial') await devSubscription(request, a, 'trial_end');
      else {
        await crowdedFree(request);
        rec.note('The shop of this run had already left its trial (an earlier attempt): the case checks the state the Free plan leaves.');
      }
      const sub = await until(() => subOf(request, a), (s) => s.plan.slug === 'free');
      const credits = await creditsOf(request, a);
      const pages = (await get<{ name: string; status: string; pausedReason: string | null; parentChannelId: string | null }[]>(request, a, '/channels')).filter((c) => !c.parentChannelId).sort((x, y) => x.name.localeCompare(y.name));
      const agents = (await get<{ name: string; status: string; pausedReason: string | null }[]>(request, a, '/agents')).filter((x) => x.status !== 'draft').sort((x, y) => x.name.localeCompare(y.name));
      rec.seen(`after: ${subText(sub)}`);
      rec.seen(`credits: ${credText(credits)}`);
      rec.seen(`pages: ${pages.map((c) => `${c.name} ${c.status}${c.pausedReason ? ` (${c.pausedReason})` : ''}`).join(' ; ')} · agents: ${agents.map((x) => `${x.name} ${x.status}${x.pausedReason ? ` (${x.pausedReason})` : ''}`).join(' ; ')}`);
      const write = await hit(request, a, 'POST', '/products', { name: `Produit après essai ${Date.now().toString(36)}`, price: 1000, stock: 1 });
      const ws = await get<{ status: string }>(request, a, '/workspace');
      rec.seen(`creating a product on the Free plan: ${said(write)} · shop status: ${ws.status}`);
      const mail = await waitMail(a.email, shop.createdAt, /subscription_expired/);
      const notifs = await notifsOf(request, a);
      rec.seen(`e-mails: ${mailText(mail.all.filter((m) => m.template !== 'auth/verify'))} · in the app: ${notifText(notifs)}`);
      const page = await userPage(browser, a);
      await openScreen(page, '/fr/channels', 'main');
      const banner = await until(() => shellBanner(page, 'planExpired'), (b) => b !== '', { timeoutMs: 20_000 });
      rec.seen(`Pages screen, banner: ${banner || 'none'} · ${await mainText(page, 220)}`);
      await rec.shot(page, 'pages-after-trial');
      await openBilling(page);
      const pausedBlock = await textOf(page, '[data-testid="paused-resources"]', 260);
      rec.seen(`Plan & facturation, paused block: ${pausedBlock}`);
      await rec.shot(page, 'billing-after-trial');
      expect(`${sub.plan.slug}/${sub.status}/${sub.billingCycle}`).toBe('free/active/none');
      expect(sub.expiredFrom?.planName).toBe('Pro');
      expect(credits.plan.limit).toBe(100);
      expect(pages.map((c) => `${c.name}:${c.status}:${c.pausedReason ?? '-'}`)).toEqual(['Boutique Démo 1:active:-', 'Boutique Démo 2:paused:plan']);
      expect(agents.map((x) => `${x.name}:${x.status}:${x.pausedReason ?? '-'}`)).toEqual(['Vendeur ancien:active:-', 'Vendeur récent:paused:plan']);
      expect(write.status, 'nothing is read-only: a product can be created').toBe(201);
      expect(ws.status).toBe('active');
      expect(mail.found, 'e-mail « Plan expiré » to the owner').not.toBeNull();
      expect(notifs.some((n) => n.type === 'subscription_expired'), 'in-app notification « Plan expiré »').toBe(true);
      expect(banner).toMatch(/Plan expiré le .* limites du plan gratuit appliquées \(1 page, 1 agent\)/);
      expect(pausedBlock).toContain('EN PAUSE (PLAN)');
      expect(pausedBlock).toContain('Boutique Démo 2');
    },
  );

  wfCase(
    {
      id: 'BIL-009', area: 'billing', kind: 'workflow', title: 'Free (trial ended) → Starter monthly, paid: a new period starts today, banner gone',
      factors: { start: 'trial ended = Free', action: 'subscribe Starter, monthly', payment: 'paid', follows: 'subscription dates, invoice, credits, banner' },
      steps: ['Shop whose trial ended (Free plan, banner « Plan expiré »)', 'Plan & facturation › « Passer à Starter » › « Payer 1 900 DA » › « Payé » on the (fake) gateway', 'Read the return page, the subscription, the invoices, the credits', 'Open Plan & facturation'],
      expected: 'A new period of one month starts today on Starter (active, monthly). One more invoice: 1 900 DA, paid. Credits of the month: 1 500. The banner « Plan expiré » is gone.',
      spec: 'docs/specs/02-actors-roles.md §5 (from the free plan / an expired plan: a new period starts today) · FL-09 step 3',
    },
    async ({ browser, request, rec }) => {
      const shop = await freeShop(request);
      const a = shop.owner;
      const before = { sub: await subOf(request, a), invoices: await invoicesOf(request, a), credits: await creditsOf(request, a) };
      rec.seen(`before: ${subText(before.sub)} · credits: ${credText(before.credits)}`);
      const page = await userPage(browser, a);
      await openBilling(page);
      rec.seen(`banners before: ${await allBanners(page)}`);
      const pay = await startPlanPayment(page, 'starter');
      rec.seen(`dialog: « ${pay.preview} » · fake gateway asks ${pay.gatewayAmount}`);
      await chooseOnGateway(page, 'paid');
      const state = await returnState(page, (s) => s !== '' && s !== 'verifying');
      rec.seen(`return page [${state}]: ${await mainText(page, 220)}`);
      const sub = await until(() => subOf(request, a), (s) => s.plan.slug === 'starter');
      const [invoices, credits] = [await invoicesOf(request, a), await creditsOf(request, a)];
      rec.seen(`after: ${subText(sub)} · new invoices: ${invText(newOnes(invoices, before.invoices))} · credits: ${credText(credits)}`);
      await openBilling(page);
      await wait(2_000); // a banner would come with the subscription, after the page
      const banners = await allBanners(page);
      rec.seen(`banners after: ${banners}`);
      await rec.shot(page, 'billing-after');
      expect(state).toBe('success');
      expect(`${sub.plan.slug}/${sub.status}/${sub.billingCycle}`).toBe('starter/active/monthly');
      expect(sameDay(sub.currentPeriodStart, Date.now()), 'the period starts today').toBe(true);
      expect(day(sub.currentPeriodEnd)).toBe(day(plusMonths(sub.currentPeriodStart, 1)));
      expect(newOnes(invoices, before.invoices).map((i) => `${i.status}:${i.amount}`)).toEqual(['paid:1900']);
      expect(credits.plan.limit).toBe(1500);
      expect(sub.expiredFrom, 'no « plan expiré » left').toBeNull();
      expect(banners).not.toContain('Plan expiré');
    },
  );

  wfCase(
    {
      id: 'BIL-010', area: 'billing', kind: 'workflow', title: 'Starter → Pro, same monthly cycle, 10 days into the period: prorata paid now, same end date, credits difference added',
      factors: { start: 'Starter monthly, paid, 10 days used', action: 'upgrade to Pro, monthly', payment: 'paid', follows: 'amount (prorata), period end, credits, invoice' },
      steps: ['Starter shop, 10 days after its payment', 'Plan & facturation › Pro › dialog « Changer de plan »: read the line « Aujourd\'hui … »', '« Payer … » › « Payé » on the (fake) gateway', 'Read the subscription, the credits, the new invoice'],
      expected:
        'The upgrade is immediate. Paid now = the price difference (4 900 − 1 900 = 3 000 DA) for the days left of the period only (prorata: about 3 000 × days left ÷ days of the period); the dialog says « Aujourd\'hui : … DA (prorata N j restants) ». The period end does not move. The credits difference (5 000 − 1 500 = 3 500) is added at once. One new invoice of the prorata amount, paid.',
      spec: 'docs/specs/02-actors-roles.md §5 (upgrade, same cycle: prorata of the price difference, period end kept, credits difference added at once) · AT-DLG-65',
    },
    async ({ browser, request, rec }) => {
      const shop = await paidShop(request, 'starter');
      const a = shop.owner;
      await billingClock(request, a, 10);
      const before = { sub: await subOf(request, a), credits: await creditsOf(request, a), invoices: await invoicesOf(request, a) };
      const left = (new Date(before.sub.currentPeriodEnd).getTime() - Date.now()) / 86_400_000;
      const total = (new Date(before.sub.currentPeriodEnd).getTime() - new Date(before.sub.currentPeriodStart).getTime()) / 86_400_000;
      const theory = (3000 * left) / total;
      rec.seen(`before: ${subText(before.sub)} · credits: ${credText(before.credits)} · ${left.toFixed(1)} days left of ${total.toFixed(0)} ⇒ prorata of 3 000 DA ≈ ${Math.round(theory)} DA`);
      const page = await userPage(browser, a);
      const pay = await startPlanPayment(page, 'pro');
      rec.seen(`dialog: « ${pay.preview} » · button « ${pay.button} » · fake gateway asks ${pay.gatewayAmount}`);
      await rec.shot(page, 'gateway-page');
      await chooseOnGateway(page, 'paid');
      const state = await returnState(page, (s) => s !== '' && s !== 'verifying');
      const sub = await until(() => subOf(request, a), (s) => s.plan.slug === 'pro');
      const [invoices, credits] = [await invoicesOf(request, a), await creditsOf(request, a)];
      const fresh = newOnes(invoices, before.invoices);
      rec.seen(`return page [${state}] · after: ${subText(sub)} · new invoice: ${invText(fresh)}${fresh[0] ? ` « ${fresh[0].label} »` : ''} · credits: ${credText(credits)}`);
      await openBilling(page);
      await rec.shot(page, 'billing-after-upgrade');
      expect(state).toBe('success');
      expect(pay.preview).toMatch(/prorata \d+ j restants/);
      expect(fresh.length, 'one new invoice').toBe(1);
      expect(fresh[0]!.status).toBe('paid');
      expect(Math.abs(fresh[0]!.amount - theory), `the amount paid (${fresh[0]!.amount} DA) is the prorata of 3 000 DA (≈ ${Math.round(theory)} DA, one day of tolerance)`).toBeLessThanOrEqual(100);
      expect(pay.gatewayAmount).toMatch(amountRe(fresh[0]!.amount));
      expect(`${sub.plan.slug}/${sub.status}/${sub.billingCycle}`).toBe('pro/active/monthly');
      expect(sub.currentPeriodEnd, 'the period end is kept').toBe(before.sub.currentPeriodEnd);
      expect(credits.plan.limit).toBe(5000);
      expect(credits.plan.remaining, 'credits difference added at once').toBe(before.credits.plan.remaining + 3500);
    },
  );

  wfCase(
    {
      id: 'BIL-011', area: 'billing', kind: 'workflow', title: 'Pro → Starter (downgrade): booked for the period end, nothing to pay, can be taken back',
      factors: { start: 'Pro monthly, paid', action: 'downgrade to Starter', payment: 'none (nothing to pay today)', follows: 'subscription, invoices, credits, billing screen, undo' },
      steps: ['Plan & facturation › « Passer à Starter »', 'Dialog: read the « RÉTROGRADER » block, click « Programmer le changement »', 'Read the subscription, the invoices, the credits', 'Take the change back from the Pro card'],
      expected:
        'Nothing is paid and no invoice is created today. The change is booked for the end of the period (« Passage à Starter programmé le <period end> »); until then the shop stays on Pro with its limits and its 5 000 credits. The owner can take the change back: nothing is booked any more.',
      spec: 'docs/specs/02-actors-roles.md §5 (downgrade = effective at period end) · 03 §37 BIL (plan change dialog) · AT-DLG-65',
    },
    async ({ browser, request, rec }) => {
      const shop = await paidShop(request, 'pro');
      const a = shop.owner;
      const before = { sub: await subOf(request, a), invoices: await invoicesOf(request, a), credits: await creditsOf(request, a) };
      rec.seen(`before: ${subText(before.sub)}`);
      const page = await userPage(browser, a);
      await openBilling(page);
      await cta(page, 'starter').click();
      const d = page.getByRole('dialog');
      await expect(d.getByTestId('change-plan-dialog')).toBeVisible({ timeout: 30_000 });
      await expect(d.getByTestId('change-submit')).toBeEnabled({ timeout: 30_000 });
      const block = one(await d.getByTestId('change-downgrade').innerText({ timeout: 15_000 }).catch(() => ''));
      const button = one(await d.getByTestId('change-submit').innerText());
      rec.seen(`dialog: « ${block} » · button « ${button} »`);
      await rec.shot(page, 'downgrade-dialog');
      await d.getByTestId('change-submit').click();
      const booked = await until(() => subOf(request, a), (s) => !!s.nextPlan, { timeoutMs: 20_000 });
      const [invoices, credits] = [await invoicesOf(request, a), await creditsOf(request, a)];
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15_000 }).catch(() => undefined);
      const note = await until(async () => one(await card(page, 'starter').innerText()), (t) => /programmé/.test(t), { timeoutMs: 15_000 });
      rec.seen(`booked: ${subText(booked)} (for ${day(booked.nextPlan?.at)}) · invoices: ${invoices.length} (before ${before.invoices.length}) · credits: ${credText(credits)}`);
      rec.seen(`Starter card: ${note.slice(0, 200)}`);
      await rec.shot(page, 'downgrade-booked');
      await cta(page, 'pro').click(); // the current plan's card offers to keep the plan
      const undone = await until(() => subOf(request, a), (s) => !s.nextPlan, { timeoutMs: 20_000 });
      rec.seen(`after taking it back: ${subText(undone)}`);
      await rec.shot(page, 'downgrade-undone');
      expect(block).toContain('RÉTROGRADER');
      expect(block).toMatch(/rien à payer aujourd.hui/);
      expect(button).toBe('Programmer le changement');
      expect(booked.nextPlan?.slug).toBe('starter');
      expect(day(booked.nextPlan?.at), 'booked for the end of the period').toBe(day(before.sub.currentPeriodEnd));
      expect(`${booked.plan.slug}/${booked.status}`, 'still Pro until then').toBe('pro/active');
      expect(invoices.length, 'no invoice today').toBe(before.invoices.length);
      expect(credits.plan.limit).toBe(5000);
      expect(note).toMatch(/Passage à Starter programmé le/);
      expect(undone.nextPlan, 'nothing booked after the undo').toBeNull();
    },
  );

  wfCase(
    {
      id: 'BIL-012', area: 'billing', kind: 'workflow', title: 'Pro → Starter booked, followed to the period end: the renewal is the Starter one (1 900 DA), paid ⇒ Starter',
      factors: { start: 'Pro monthly, downgrade to Starter booked', action: 'renew at the period end', payment: 'paid', follows: 'renewal invoice (plan, amount), subscription, credits' },
      steps: ['Pro shop: book the downgrade to Starter', 'Go to 7 days before the end of the period: read the invoices', 'Go past the end of the period: read the subscription and the invoice', 'Pay the invoice (« Payer maintenant » › « Payé » on the fake gateway)', 'Read the subscription and the credits; open Plan & facturation'],
      expected:
        'From 7 days before the end, the renewal invoice follows the booked change: it is the Starter one, 1 900 DA (« À VENIR »), not 4 900 DA. At the end of the period this invoice is due; once paid the shop is on Starter, active, monthly, for a new month, with 1 500 credits and nothing booked or unpaid.',
      spec: 'docs/specs/02-actors-roles.md §5 (downgrade effective at period end; renewal = a new checkout, no card on file) · 04 §14 « Renewal invoice » (a change rewrites it: plan, amount)',
    },
    async ({ browser, request, rec }) => {
      const shop = await paidShop(request, 'pro');
      const a = shop.owner;
      const co = await planCheckout(request, a, 'starter', 'monthly');
      rec.seen(`booking: ${said(co)}, mode ${co.data?.preview.mode}, to pay now ${da(co.data?.preview.amountNow ?? -1)}`);
      const j7 = await devSubscription(request, a, 'expiring');
      const upcoming = (await invoicesOf(request, a)).find((i) => i.status === 'upcoming');
      rec.seen(`7 days before the end: ${subText(await subOf(request, a))} · renewal invoice: ${upcoming ? `${invText([upcoming])} « ${upcoming.label} »` : 'none'}`);
      const early = upcoming ? await hit(request, a, 'POST', `/billing/invoices/${upcoming.id}/pay`, {}) : null;
      if (early) rec.seen(`paying the « À VENIR » invoice before the end: ${said(early)}`);
      await billingClock(request, a, 8);
      const due = await subOf(request, a);
      rec.seen(`one day after the end, not paid yet: ${subText(due)}`);
      rec.note('Seen on the way: nothing lets the owner pay the Starter renewal before the end of the period (the « À VENIR » invoice cannot be paid, the plan dialog only re-books the downgrade), so a booked downgrade always passes through « facture impayée / relance J0 » on the Pro plan before Starter starts.');
      const page = await userPage(browser, a);
      await openBilling(page);
      rec.seen(`Plan & facturation at the end: banners ${await allBanners(page)}`);
      await rec.shot(page, 'billing-at-period-end');
      const unpaid = due.unpaidInvoice;
      if (unpaid) {
        await invoiceRow(page, unpaid.number).getByTestId('invoice-pay').click();
        await expect(page).toHaveURL(/\/dev-payments\//, { timeout: 60_000 });
        rec.seen(`fake gateway asks ${one(await page.getByTestId('dev-pay-amount').innerText())}`);
        await chooseOnGateway(page, 'paid');
        await returnState(page, (s) => s !== '' && s !== 'verifying');
      }
      const sub = await until(() => subOf(request, a), (s) => s.plan.slug === 'starter' && s.status === 'active', { timeoutMs: 20_000 });
      const credits = await creditsOf(request, a);
      rec.seen(`after paying: ${subText(sub)} · credits: ${credText(credits)} · invoices: ${invText(await invoicesOf(request, a))}`);
      await openBilling(page);
      await rec.shot(page, 'billing-starter');
      expect(j7.nextPlan?.slug).toBe('starter');
      expect(upcoming, 'a renewal invoice exists 7 days before the end').toBeTruthy();
      expect(upcoming!.amount, 'the renewal invoice is the Starter one').toBe(1900);
      expect(upcoming!.label).toContain('Starter');
      expect(unpaid?.amount, 'the invoice due at the end is 1 900 DA').toBe(1900);
      expect(`${sub.plan.slug}/${sub.status}/${sub.billingCycle}`).toBe('starter/active/monthly');
      expect(sub.nextPlan).toBeNull();
      expect(sub.unpaidInvoice).toBeNull();
      expect(credits.plan.limit).toBe(1500);
    },
  );

  wfCase(
    {
      id: 'BIL-013', area: 'billing', kind: 'workflow', title: 'Cancel at period end: access kept until the end, no reminder invoice, then Free',
      factors: { start: 'Pro monthly, paid', action: 'cancel at period end', payment: 'none', follows: 'subscription, invoices, credits, billing screen, after the period end' },
      steps: ['Plan & facturation › « Résilier à la fin de la période » › « Résilier »', 'Read the subscription and the screen', 'Go to 7 days before the end: read the invoices', 'Go past the end of the period: read the subscription, the credits, the invoices'],
      expected:
        'The cancellation is booked: « Résiliation programmée : l\'accès Pro reste actif jusqu\'au <period end> ». Until that day the plan, its limits and its 5 000 credits stay. No renewal invoice is prepared and no reminder stage starts (dunning does not apply to a cancelled plan). After the end of the period the paid subscription is over and the Free plan applies at once (100 credits); there is no unpaid invoice.',
      spec: 'docs/specs/02-actors-roles.md §5 (cancel = effective at period end; single expiry rule) · 04 §14 Dunning (only when cancelAtPeriodEnd = false) · AT-BIL-06',
    },
    async ({ browser, request, rec }) => {
      const shop = await paidShop(request, 'pro');
      const a = shop.owner;
      const before = { sub: await subOf(request, a), invoices: await invoicesOf(request, a) };
      const t0 = Date.now();
      const page = await userPage(browser, a);
      await openBilling(page);
      await page.getByTestId('open-cancel').click();
      const d = page.getByRole('dialog');
      await expect(d.getByTestId('cancel-confirm')).toBeVisible({ timeout: 30_000 });
      rec.seen(`dialog « Résilier »: ${one(await d.innerText()).slice(0, 260)}`);
      await d.getByTestId('cancel-confirm').click();
      const booked = await until(() => subOf(request, a), (s) => s.cancelAtPeriodEnd, { timeoutMs: 20_000 });
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15_000 }).catch(() => undefined);
      const footer = await until(() => textOf(page, '[data-testid="billing-cancel"]', 260), (t) => /programmée/.test(t), { timeoutMs: 15_000 });
      const credits = await creditsOf(request, a);
      rec.seen(`booked: ${subText(booked)} · credits: ${credText(credits)}`);
      rec.seen(`Plan & facturation: ${footer} · Pro card: ${one(await card(page, 'pro').innerText()).slice(0, 160)}`);
      await rec.shot(page, 'cancel-booked');
      const j7 = await devSubscription(request, a, 'expiring');
      const atJ7 = await invoicesOf(request, a);
      rec.seen(`7 days before the end: ${subText(await subOf(request, a))} · invoices: ${invText(atJ7)}`);
      await billingClock(request, a, 8);
      const after = await until(() => subOf(request, a), (s) => s.plan.slug === 'free', { timeoutMs: 15_000 });
      const [invoices, creditsAfter] = [await invoicesOf(request, a), await creditsOf(request, a)];
      rec.seen(`after the end of the period: ${subText(after)} · credits: ${credText(creditsAfter)} · invoices: ${invText(invoices)}`);
      rec.seen(`e-mails since the cancellation: ${mailText(mailsOf(a.email, t0))}`);
      await openBilling(page);
      rec.seen(`banners: ${await allBanners(page)}`);
      await rec.shot(page, 'after-period-end');
      expect(booked.cancelAtPeriodEnd).toBe(true);
      expect(`${booked.plan.slug}/${booked.status}`, 'still Pro until the end').toBe('pro/active');
      expect(booked.currentPeriodEnd).toBe(before.sub.currentPeriodEnd);
      expect(footer).toMatch(/Résiliation programmée : l.accès Pro reste actif jusqu.au/);
      expect(credits.plan.limit).toBe(5000);
      expect(j7.dunningStage, 'no reminder stage on a cancelled plan').toBeNull();
      expect(atJ7.length, 'no renewal invoice prepared').toBe(before.invoices.length);
      expect(`${after.plan.slug}/${after.status}/${after.billingCycle}`).toBe('free/active/none');
      expect(after.unpaidInvoice).toBeNull();
      expect(invoices.filter((i) => i.status === 'unpaid' || i.status === 'upcoming').length, 'no unpaid or upcoming invoice').toBe(0);
      expect(creditsAfter.plan.limit).toBe(100);
    },
  );

  wfCase(
    {
      id: 'BIL-014', area: 'billing', kind: 'workflow', title: 'Renewal of the same plan: refused before J−7, reminder + invoice « À VENIR » at J−7, paid ⇒ one more month',
      factors: { start: 'Starter monthly, paid', action: 'renew (same plan, same cycle)', payment: 'too early, then paid at J−7', follows: 'refusal text, reminder, invoice, period dates' },
      steps: ['Starter shop, more than 7 days before its end: ask to pay the same plan again', 'Go to 7 days before the end: read the e-mails, the notifications, the invoices', 'Plan & facturation › renew Starter › « Payer 1 900 DA » › « Payé »', 'Read the subscription and the invoices'],
      expected:
        'More than 7 days before the end the renewal is refused: 422 « Renouvellement possible 7 jours avant l\'échéance. ». At 7 days before the end the owner is reminded (« Votre plan expire le <date> », in the app and by e-mail), the reminder stage is J−7 and the renewal invoice exists as « À VENIR » (1 900 DA). Paid then: the subscription stays Starter, active, and its end moves one month further (the next period is paid); no reminder stage is left; the renewal invoice is paid and no second invoice is left open.',
      spec: 'docs/specs/04-business-rules.md §14 Dunning (J−7, renewal window RENEWAL_NOT_OPEN) · 11-error-catalogue.md RENEWAL_NOT_OPEN · AT-BIL-10',
    },
    async ({ browser, request, rec }) => {
      const shop = await paidShop(request, 'starter');
      const a = shop.owner;
      const early = await planCheckout(request, a, 'starter', 'monthly');
      rec.seen(`renewing ${daysBetween(Date.now(), (await subOf(request, a)).currentPeriodEnd)} days before the end: ${said(early)}`);
      const t0 = Date.now();
      await devSubscription(request, a, 'expiring');
      const j7 = await subOf(request, a);
      const invJ7 = await invoicesOf(request, a);
      const mail = await waitMail(a.email, t0, /subscription_expiring/);
      const notifs = (await notifsOf(request, a)).filter((n) => Date.parse(n.createdAt) >= t0 - 2_000);
      rec.seen(`7 days before the end: ${subText(j7)} · invoices: ${invText(invJ7)}`);
      rec.seen(`e-mails: ${mailText(mail.all)} · in the app: ${notifText(notifs)}`);
      const page = await userPage(browser, a);
      await openBilling(page);
      rec.seen(`Plan & facturation at J−7: ${await mainText(page, 200)} · invoices block: ${await textOf(page, '[data-testid="invoices-card"]', 200)}`);
      await rec.shot(page, 'billing-j-7');
      const pay = await startPlanPayment(page, 'starter');
      rec.seen(`dialog: « ${pay.preview} » · button « ${pay.button} » · fake gateway asks ${pay.gatewayAmount}`);
      await chooseOnGateway(page, 'paid');
      const state = await returnState(page, (s) => s !== '' && s !== 'verifying');
      const sub = await until(() => subOf(request, a), (s) => s.dunningStage === null, { timeoutMs: 20_000 });
      const invoices = await invoicesOf(request, a);
      rec.seen(`return page [${state}] · after: ${subText(sub)} · invoices: ${invText(invoices)}`);
      await openBilling(page);
      await rec.shot(page, 'billing-renewed');
      expect(`${early.status} ${early.code}`).toBe('422 RENEWAL_NOT_OPEN');
      expect(early.message).toBe('Renouvellement possible 7 jours avant l’échéance.');
      expect(j7.dunningStage).toBe('d_minus_7');
      const upcoming = invJ7.filter((i) => i.status === 'upcoming');
      expect(upcoming.map((i) => i.amount), 'one renewal invoice « à venir » of 1 900 DA').toEqual([1900]);
      expect(mail.found, 'e-mail « Votre plan expire le … »').not.toBeNull();
      expect(notifs.some((n) => n.type === 'subscription_expiring'), 'in-app reminder').toBe(true);
      expect(state).toBe('success');
      expect(`${sub.plan.slug}/${sub.status}/${sub.billingCycle}`).toBe('starter/active/monthly');
      expect(day(sub.currentPeriodEnd), 'the end moves one month further').toBe(day(plusMonths(j7.currentPeriodEnd, 1)));
      expect(sub.dunningStage).toBeNull();
      expect(invoices.filter((i) => i.status === 'upcoming' || i.status === 'unpaid').length, 'no invoice left open').toBe(0);
      expect(invoices.find((i) => i.id === upcoming[0]!.id)?.status, 'the renewal invoice is the one that was paid').toBe('paid');
    },
  );

  wfCase(
    {
      id: 'BIL-015', area: 'billing', kind: 'workflow', title: 'Unpaid renewal: reminders J0 and J+3 (plan limits kept), a failed payment changes nothing, paying reactivates',
      factors: { start: 'Starter monthly, paid, not renewed', action: 'unpaid invoice, dunning stages J0 then J+3, pay the invoice', payment: 'failed, then paid', follows: 'statuses, invoice, e-mails, banners, limits, new period' },
      steps: ['Starter shop on the day its period ends (J0): read the subscription, the invoice, the e-mails', 'Open Accueil (banner) and Plan & facturation', 'Three days later (J+3): read again', '« Payer maintenant » › « Échoué » on the fake gateway: read again', '« Payer maintenant » › « Payé »: read again'],
      expected:
        'J0: the renewal invoice (1 900 DA) is « IMPAYÉE », the subscription is in reminder stage J0, the owner gets « Facture <number> impayée » in the app and by e-mail, a banner on every screen says the invoice is unpaid and Plan & facturation offers « Payer maintenant ». The Starter limits stay in force (2 pages, 3 members, 1 500 credits). J+3: second reminder, stage J+3. A failed payment changes nothing (still unpaid, still in reminder). Once paid: invoice « PAYÉE », subscription active with no stage, a new period, the banner is gone.',
      spec: 'docs/specs/04-business-rules.md §14 Dunning (D49: J0, J+3, paying at any stage) · FL-09 step 4 · AT-BIL-10 · 03 §15 invoice.unpaid',
    },
    async ({ browser, request, rec }) => {
      const shop = await paidShop(request, 'starter');
      const a = shop.owner;
      const t0 = Date.now();
      await devSubscription(request, a, 'dunning', { stage: 'd0' });
      const d0 = await until(() => subOf(request, a), (s) => s.status === 'dunning', { timeoutMs: 20_000 });
      const inv0 = (await invoicesOf(request, a)).find((i) => i.id === d0.unpaidInvoice?.id);
      const credits0 = await creditsOf(request, a);
      const mail0 = await waitMail(a.email, t0, /invoice_unpaid/);
      rec.seen(`J0: ${subText(d0)} · invoice: ${inv0 ? `${invText([inv0])} « ${inv0.label} »` : 'none'} · limits: ${d0.plan.limits.maxPages} pages, ${d0.plan.limits.maxMembers} members · credits: ${credText(credits0)}`);
      rec.seen(`J0 e-mails: ${mailText(mail0.all)}${mail0.found ? ` — text: ${one(mail0.found.text ?? '').slice(0, 200)}` : ''}`);
      const page = await userPage(browser, a);
      await openScreen(page, '/fr/home', 'main');
      const homeBanner = await until(() => shellBanner(page, 'dunning'), (b) => b !== '', { timeoutMs: 20_000 });
      rec.seen(`Accueil, banner: ${homeBanner || 'none'}`);
      await rec.shot(page, 'home-banner-j0');
      await openBilling(page);
      const row0 = d0.unpaidInvoice ? one(await invoiceRow(page, d0.unpaidInvoice.number).innerText()) : '';
      rec.seen(`Plan & facturation J0: banners ${await allBanners(page)} · invoice row: ${row0}`);
      await rec.shot(page, 'billing-j0');
      await devSubscription(request, a, 'dunning', { stage: 'd_plus_3' });
      const d3 = await subOf(request, a);
      const unpaidMails = await until(async () => mailsOf(a.email, t0).filter((m) => m.params?.type === 'invoice_unpaid'), (l) => l.length >= 2, { timeoutMs: 30_000 });
      const notifs = await until(async () => (await notifsOf(request, a)).filter((n) => Date.parse(n.createdAt) >= t0 - 2_000), (l) => l.filter((n) => n.type === 'invoice_unpaid').length >= 2, { timeoutMs: 30_000 });
      rec.seen(`J+3: ${subText(d3)} · reminder e-mails since J0: ${mailText(unpaidMails)} · in the app since J0: ${notifText(notifs)}`);
      // a failed payment of the invoice
      await openBilling(page);
      await invoiceRow(page, d3.unpaidInvoice!.number).getByTestId('invoice-pay').click();
      await expect(page).toHaveURL(/\/dev-payments\//, { timeout: 60_000 });
      const asked = one(await page.getByTestId('dev-pay-amount').innerText());
      await chooseOnGateway(page, 'failed');
      const failedState = await returnState(page, (s) => s !== '' && s !== 'verifying');
      const afterFail = await subOf(request, a);
      rec.seen(`« Payer maintenant » asks ${asked}; « Échoué » ⇒ return page [${failedState}] · ${subText(afterFail)}`);
      // then paid
      await openBilling(page);
      await invoiceRow(page, d3.unpaidInvoice!.number).getByTestId('invoice-pay').click();
      await expect(page).toHaveURL(/\/dev-payments\//, { timeout: 60_000 });
      await chooseOnGateway(page, 'paid');
      const paidState = await returnState(page, (s) => s !== '' && s !== 'verifying');
      const sub = await until(() => subOf(request, a), (s) => s.status === 'active', { timeoutMs: 20_000 });
      const invEnd = (await invoicesOf(request, a)).find((i) => i.id === d0.unpaidInvoice?.id);
      await openBilling(page);
      await wait(2_000); // a banner would come with the subscription, after the page
      const bannersEnd = await allBanners(page);
      rec.seen(`« Payé » ⇒ return page [${paidState}] · ${subText(sub)} · invoice: ${invEnd ? invText([invEnd]) : 'none'} · banners: ${bannersEnd}`);
      await rec.shot(page, 'billing-paid');
      rec.note(`Seen on the way: the reminder titles write the amount « ${/\d[\d\s]*DA/.exec(mail0.found?.subject ?? '')?.[0] ?? '?'} » (the money format of the app is « 1 900 DA »), the e-mail has no text under its title and its link opens Plan & facturation (the payment itself starts with « Payer maintenant »).`);
      expect(`${d0.status}/${d0.dunningStage}`).toBe('dunning/d0');
      expect(inv0?.status).toBe('unpaid');
      expect(inv0?.amount).toBe(1900);
      expect(mail0.found, 'J0 e-mail « Facture … impayée »').not.toBeNull();
      expect(mail0.found!.subject).toContain(d0.unpaidInvoice!.number);
      expect(d0.plan.slug, 'the paid plan stays during the reminders').toBe('starter');
      expect(credits0.plan.limit).toBe(1500);
      expect(homeBanner).toContain(`Facture ${d0.unpaidInvoice!.number} impayée`);
      expect(row0).toContain('IMPAYÉE');
      expect(`${d3.status}/${d3.dunningStage}`).toBe('dunning/d_plus_3');
      expect(unpaidMails.length, 'two reminder e-mails (J0, J+3)').toBe(2);
      expect(notifs.filter((n) => n.type === 'invoice_unpaid').length, 'two in-app reminders (J0, J+3)').toBe(2);
      expect(failedState).toBe('failed');
      expect(`${afterFail.status}/${afterFail.dunningStage}`, 'a failed payment changes nothing').toBe('dunning/d_plus_3');
      expect(afterFail.unpaidInvoice?.remaining).toBe(1900);
      expect(paidState).toBe('success');
      expect(`${sub.plan.slug}/${sub.status}`).toBe('starter/active');
      expect(sub.dunningStage).toBeNull();
      expect(sub.unpaidInvoice).toBeNull();
      expect(invEnd?.status).toBe('paid');
      expect(new Date(sub.currentPeriodEnd).getTime(), 'a new period runs').toBeGreaterThan(Date.now());
      expect(bannersEnd).not.toContain('impayée');
    },
  );

  wfCase(
    {
      id: 'BIL-016', area: 'billing', kind: 'workflow', title: 'Unpaid renewal, 7 days after the due day: Free plan, invoice still unpaid, shop neither read-only nor suspended; paying later reactivates',
      factors: { start: 'Starter monthly, renewal invoice unpaid (reminder J+3)', action: 'J+7 passes without payment, then the invoice is paid', payment: 'none for 7 days, then paid', follows: 'subscription, invoice, credits, banner, e-mail, read/write still possible' },
      steps: ['Starter shop with its renewal invoice unpaid since 3 days', 'Go past 7 days after the due day', 'Read the subscription, the invoice, the credits, the e-mails', 'Create a product and read the orders (read-only? suspended?)', 'Open Plan & facturation, then pay the old invoice (« Payer maintenant » › « Payé »)'],
      expected:
        'The paid subscription is expired and a Free subscription is active at once (free limits, 100 credits). The renewal invoice stays « IMPAYÉE ». Banner « Plan expiré », and the owner is told « Plan expiré » in the app and by e-mail. Nothing is deleted, nothing is read-only and the shop is not suspended: lists still open and a product can be created. Paying the unpaid invoice afterwards puts the shop back on Starter, active, for a new period.',
      spec: 'docs/specs/04-business-rules.md §14 Dunning (J+7: expired ⇒ free plan, no read-only, no suspension; paying at any stage reactivates) · AT-BIL-10',
    },
    async ({ browser, request, rec }) => {
      const shop = await paidShop(request, 'starter');
      const a = shop.owner;
      await devSubscription(request, a, 'dunning', { stage: 'd_plus_3' });
      const d3 = await subOf(request, a);
      rec.seen(`start: ${subText(d3)}`);
      const t0 = Date.now();
      await billingClock(request, a, 5); // J+3 + 5 days = J+8
      const sub = await until(() => subOf(request, a), (s) => s.plan.slug === 'free', { timeoutMs: 20_000 });
      const [invoices, credits] = [await invoicesOf(request, a), await creditsOf(request, a)];
      const old = invoices.find((i) => i.id === d3.unpaidInvoice?.id);
      const mail = await waitMail(a.email, t0, /subscription_expired/);
      rec.seen(`8 days after the due day: ${subText(sub)} · the renewal invoice: ${old ? invText([old]) : 'none'} · credits: ${credText(credits)}`);
      rec.seen(`e-mails: ${mailText(mail.all)}`);
      const write = await hit(request, a, 'POST', '/products', { name: `Produit après expiration ${Date.now().toString(36)}`, price: 1000, stock: 1 });
      const read = await hit(request, a, 'GET', '/orders?pageSize=25');
      const ws = await get<{ status: string }>(request, a, '/workspace');
      rec.seen(`creating a product: ${said(write)} · reading the orders: ${said(read)} · shop status: ${ws.status}`);
      const page = await userPage(browser, a);
      await openBilling(page);
      const banners = await allBanners(page);
      rec.seen(`Plan & facturation: banners ${banners}`);
      await rec.shot(page, 'billing-expired');
      let back = sub;
      if (old) {
        await invoiceRow(page, old.number).getByTestId('invoice-pay').click();
        await expect(page).toHaveURL(/\/dev-payments\//, { timeout: 60_000 });
        await chooseOnGateway(page, 'paid');
        await returnState(page, (s) => s !== '' && s !== 'verifying');
        back = await until(() => subOf(request, a), (s) => s.plan.slug === 'starter', { timeoutMs: 20_000 });
        rec.seen(`after paying the old invoice: ${subText(back)} · invoices: ${invText(await invoicesOf(request, a))}`);
        await openBilling(page);
        await rec.shot(page, 'billing-reactivated');
      }
      expect(`${sub.plan.slug}/${sub.status}/${sub.billingCycle}`).toBe('free/active/none');
      expect(sub.expiredFrom?.planName).toBe('Starter');
      expect(old?.status, 'the renewal invoice stays unpaid').toBe('unpaid');
      expect(credits.plan.limit).toBe(100);
      expect(mail.found, 'e-mail « Plan expiré »').not.toBeNull();
      expect(write.status, 'not read-only').toBe(201);
      expect(read.status).toBe(200);
      expect(ws.status, 'never suspended for non-payment').toBe('active');
      expect(banners).toContain('Plan expiré');
      expect(`${back.plan.slug}/${back.status}`, 'paying the unpaid invoice reactivates the plan').toBe('starter/active');
      expect(new Date(back.currentPeriodEnd).getTime()).toBeGreaterThan(Date.now());
    },
  );

  /* =====================================================================================================================
   *  2. Credit packs and credits
   * ===================================================================================================================== */

  wfCase(
    {
      id: 'BIL-017', area: 'billing', kind: 'workflow', title: 'Buy a pack of 500 credits on the web, paid: +500 in the packs, invoice, plan allowance untouched',
      factors: { start: 'trial running (300 plan credits)', action: 'buy the pack « 500 crédits »', payment: 'paid', follows: 'pack balance, plan allowance, credit history, invoice, e-mail, credits screen' },
      steps: ['Paramètres › Crédits › « Acheter un pack »: choose « 500 crédits »', '« Payer 450 DA (CIB / Edahabia) » › « Payé » on the (fake) gateway', 'Read the return page, go back to Crédits', 'Read the credits, the history, the invoices, the e-mails'],
      expected:
        'The gateway asks 450 DA. Return page: « 500 crédits ajoutés à votre solde ». The pack balance grows by 500 (one line « achat de pack » +500 on the packs), the plan allowance does not change, the total shown is plan + packs. One invoice of kind « pack » for 450 DA, paid. The owner is told « Pack de 500 crédits ajouté » in the app and by e-mail. The subscription does not change.',
      spec: 'docs/specs/04-business-rules.md §14 Credit packs (D40; seed pack-500 = 450 DA) · 03 PCK-01 / PCK-02 · FL-28 · 03 §15 credits.pack_purchased',
    },
    async ({ browser, request, rec }) => {
      const shop = await aiShop(request);
      const a = shop.owner;
      const t0 = Date.now();
      const before = { credits: await creditsOf(request, a), invoices: await invoicesOf(request, a), sub: await subOf(request, a) };
      rec.seen(`before: ${credText(before.credits)}`);
      const page = await userPage(browser, a);
      await openCredits(page, '?buy=1');
      const d = page.getByTestId('buy-pack-dialog');
      await expect(d.getByTestId('pack-option').first()).toBeVisible({ timeout: 30_000 });
      rec.seen(`dialog « Acheter un pack »: ${one(await d.innerText()).slice(0, 260)}`);
      await d.locator('[data-testid="pack-option"][data-pack="pack-500"]').click();
      const button = one(await page.getByTestId('pack-pay').innerText());
      await rec.shot(page, 'buy-pack-dialog');
      await page.getByTestId('pack-pay').click();
      await expect(page).toHaveURL(/\/dev-payments\//, { timeout: 60_000 });
      const asked = one(await page.getByTestId('dev-pay-amount').innerText());
      await chooseOnGateway(page, 'paid');
      const state = await returnState(page, (s) => s !== '' && s !== 'verifying');
      const returnText = await mainText(page, 240);
      rec.seen(`button « ${button} » · fake gateway asks ${asked} · return page [${state}]: ${returnText}`);
      await rec.shot(page, 'return-page');
      const credits = await until(() => creditsOf(request, a), (c) => c.packs.remaining !== before.credits.packs.remaining, { timeoutMs: 20_000 });
      const [invoices, ledger, sub] = [await invoicesOf(request, a), await ledgerOf(request, a), await subOf(request, a)];
      const mail = await waitMail(a.email, t0, /credits_pack_purchased/);
      rec.seen(`after: ${credText(credits)} · new invoices: ${invText(newOnes(invoices, before.invoices))} · newest history line: ${ledText(ledger.slice(0, 1))}`);
      rec.seen(`e-mails: ${mailText(mail.all)}`);
      await openCredits(page);
      rec.seen(`Crédits screen: ${await textOf(page, '[data-testid="credits-tiles"]', 260)}`);
      await rec.shot(page, 'credits-after');
      expect(asked).toMatch(amountRe(450));
      expect(state).toBe('success');
      expect(returnText).toMatch(/500 crédits ajoutés à votre solde/);
      expect(credits.packs.remaining, 'pack balance +500').toBe(before.credits.packs.remaining + 500);
      expect(credits.plan.remaining, 'plan allowance untouched').toBe(before.credits.plan.remaining);
      expect(credits.total).toBe(credits.plan.remaining + credits.packs.remaining);
      expect(`${ledger[0]!.action}/${ledger[0]!.bucket}/${ledger[0]!.credits}`).toBe('pack_purchase/pack/500');
      expect(newOnes(invoices, before.invoices).map((i) => `${i.kind}:${i.status}:${i.amount}`)).toEqual(['credit_pack:paid:450']);
      expect(mail.found, 'e-mail « Pack de 500 crédits ajouté »').not.toBeNull();
      expect(sub.id, 'the subscription is not touched').toBe(before.sub.id);
      await expect(page.locator('[data-testid="ledger-row"][data-action="pack_purchase"]').first()).toContainText('+500');
    },
  );

  for (const o of [
    { id: 'BIL-018', outcome: 'failed' as const, twice: false, title: 'Buy a pack, payment failed: no credit, no invoice', payment: 'failed', expected: 'Nothing is credited: the pack balance and the total are the same, no invoice is created, the return check answers « failed ». A new purchase can be started.' },
    { id: 'BIL-019', outcome: 'expired' as const, twice: false, title: 'Buy a pack, payment session expired: no credit, no invoice', payment: 'expired', expected: 'Nothing is credited: the pack balance and the total are the same, no invoice is created, the return check answers « expired ». A new purchase can be started.' },
    { id: 'BIL-020', outcome: 'paid' as const, twice: true, title: 'Buy a pack, the gateway confirms the same payment twice: credited once', payment: 'paid twice (same checkout confirmed again, return check replayed)', expected: 'The pack is credited once: +500 (not +1 000), one line « achat de pack » and one invoice of 450 DA for this purchase.' },
  ])
    wfCase(
      {
        id: o.id, area: 'billing', kind: 'workflow', title: o.title,
        factors: { start: 'trial running', action: 'buy the pack « 500 crédits »', payment: o.payment, follows: 'pack balance, credit history, invoices, credits screen' },
        steps: ['Ask the checkout of the pack « 500 crédits » (450 DA)', `On the (fake) gateway: ${o.twice ? '« Payé », then « Payé » again for the same checkout; replay the return check' : o.outcome}`, 'Read the credits, the history, the invoices', 'Open Paramètres › Crédits'],
        expected: o.expected,
        spec: 'docs/specs/04-business-rules.md §14 Credit packs · 10-user-flows.md FL-28, FL-09 F-1 / F-2 · 03 PCK-01',
      },
      async ({ browser, request, rec }) => {
        const shop = await aiShop(request);
        const a = shop.owner;
        const before = { credits: await creditsOf(request, a), invoices: await invoicesOf(request, a), ledger: await ledgerOf(request, a) };
        const buy = await buyPack(request, a, o.outcome);
        if (o.twice) await decide(request, a, buy.checkoutUrl, 'paid');
        const r = await until(() => returnOf(request, a, buy.ref), (x) => x.status !== 'verifying', { timeoutMs: 20_000 });
        if (o.twice) await returnOf(request, a, buy.ref);
        await wait(2_500);
        const after = { credits: await creditsOf(request, a), invoices: await invoicesOf(request, a), ledger: await ledgerOf(request, a) };
        const lines = after.ledger.filter((l) => !before.ledger.some((b) => b.id === l.id));
        rec.seen(`fake gateway asked ${buy.gatewayAmount}; outcome ${o.outcome}${o.twice ? ' ×2' : ''}; return check: ${r.status}${r.failureReason ? ` (${r.failureReason})` : ''}`);
        rec.seen(`credits before: ${credText(before.credits)} · after: ${credText(after.credits)} · new history lines: ${ledText(lines)} · new invoices: ${invText(newOnes(after.invoices, before.invoices))}`);
        const again = o.twice ? null : await hit(request, a, 'POST', '/credits/packs/checkout', { packId: (await packsOf(request, a)).find((p) => p.slug === 'pack-500')!.id }, { idem: true });
        if (again) rec.seen(`a new purchase can be started: ${said(again)}${again.data?.checkoutUrl ? ' (a new payment page)' : ''}`);
        const page = await userPage(browser, a);
        await openCredits(page);
        rec.seen(`Crédits screen: ${await textOf(page, '[data-testid="credits-tiles"]', 220)}`);
        await rec.shot(page, 'credits-screen');
        if (o.twice) {
          expect(r.status).toBe('success');
          expect(after.credits.packs.remaining, 'credited once').toBe(before.credits.packs.remaining + 500);
          expect(lines.map((l) => `${l.action}:${l.credits}`)).toEqual(['pack_purchase:500']);
          expect(newOnes(after.invoices, before.invoices).map((i) => `${i.kind}:${i.amount}`)).toEqual(['credit_pack:450']);
        } else {
          expect(r.status).toBe(o.outcome);
          expect(after.credits.packs.remaining, 'nothing credited').toBe(before.credits.packs.remaining);
          expect(after.credits.total).toBe(before.credits.total);
          expect(lines.length, 'no new line in the credit history').toBe(0);
          expect(newOnes(after.invoices, before.invoices).length, 'no invoice').toBe(0);
          expect(again!.status, 'a new purchase can be started').toBeLessThan(300);
        }
      },
    );

  wfCase(
    {
      id: 'BIL-021', area: 'billing', kind: 'workflow', title: 'Credits used per AI reply: the plan allowance first, the pack only when the allowance is at 0',
      factors: { start: 'plan allowance: 1 credit left · pack: several hundred credits', action: 'two customers write, the AI replies twice', payment: 'none', follows: 'which balance pays each reply, credit history, « épuisé » or not, credits screen' },
      steps: ['Shop with a pack bought and exactly 1 credit left on the plan allowance', 'A first customer writes « Bonjour » on Messenger: the AI replies', 'A second customer writes « Bonjour »: the AI replies', 'Read the credits and the history after each reply; open Paramètres › Crédits'],
      expected:
        'Each reply costs 1 credit. The first one is taken from the plan allowance (allowance 1 → 0, pack untouched); the second one is taken from the pack (pack − 1). The AI keeps answering: the shop is not « épuisé » while pack credits remain, and the balance shown is plan + packs.',
      spec: 'docs/specs/02-actors-roles.md §6 (1 credit per text reply; debits consume the plan part first, then packs) · 04 §14 Credit packs · AT-PCK-02',
    },
    async ({ browser, request, rec }) => {
      const shop = await aiShop(request);
      const a = shop.owner;
      const fb = (await agentPages(request, shop)).withAgent;
      let start = await creditsOf(request, a);
      if (start.packs.remaining < 2) {
        await buyPack(request, a, 'paid');
        start = await until(() => creditsOf(request, a), (c) => c.packs.remaining >= 2, { timeoutMs: 20_000 });
      }
      try {
        const c0 = await setCredits(request, a, start.packs.remaining + 1); // test shortcut: leaves exactly 1 credit on the plan allowance
        const ledger0 = await ledgerOf(request, a);
        rec.seen(`start: ${credText(c0)}`);
        const seen: { credits: Awaited<ReturnType<typeof creditsOf>>; reply: string }[] = [];
        for (const n of [1, 2]) {
          const sender = nextSender();
          await inject(request, a, { channelId: fb.id, sender, text: 'Bonjour' });
          const conv = await conversationOf(request, a, sender);
          const msgs = await thread(request, a, conv.id, (m) => m.some((x) => x.author === 'ai'));
          const credits = await until(() => creditsOf(request, a), (c) => c.total === c0.total - n, { timeoutMs: 20_000 });
          seen.push({ credits, reply: msgs.find((x) => x.author === 'ai')?.text ?? '(no AI reply)' });
          rec.seen(`customer ${n} « Bonjour » ⇒ AI: « ${seen[n - 1]!.reply} » · ${credText(credits)}`);
        }
        const spent = (await ledgerOf(request, a)).filter((l) => !ledger0.some((b) => b.id === l.id)).reverse();
        rec.seen(`credit history of the two replies, in order: ${ledText(spent)}`);
        const page = await userPage(browser, a);
        await openCredits(page);
        rec.seen(`Crédits screen: ${await textOf(page, '[data-testid="credits-tiles"]', 260)} · banners: ${await allBanners(page)}`);
        await rec.shot(page, 'credits-after-two-replies');
        expect(seen.every((s) => s.reply !== '(no AI reply)'), 'the AI answered both customers').toBe(true);
        expect(spent.map((l) => `${l.action}:${l.bucket}:${l.credits}`), 'plan first, then pack').toEqual(['text_reply:plan:-1', 'text_reply:pack:-1']);
        expect([seen[0]!.credits.plan.remaining, seen[0]!.credits.packs.remaining]).toEqual([0, c0.packs.remaining]);
        expect([seen[1]!.credits.plan.remaining, seen[1]!.credits.packs.remaining]).toEqual([0, c0.packs.remaining - 1]);
        expect(seen[1]!.credits.exhausted, 'not « épuisé » while the pack has credits').toBe(false);
        expect(seen[1]!.credits.total).toBe(seen[1]!.credits.plan.remaining + seen[1]!.credits.packs.remaining);
      } finally {
        await setCredits(request, a, 300 + (await creditsOf(request, a)).packs.remaining).catch(() => undefined);
      }
    },
  );

  wfCase(
    {
      id: 'BIL-022', area: 'billing', kind: 'workflow', title: 'Credits at 0: the AI does not reply, the customer gets the fixed text once, the conversation goes to the team, the merchant is warned',
      factors: { start: 'credits at 0 (plan and packs)', action: 'a customer writes twice', payment: 'none', follows: 'what the customer receives, conversation status, credits charged, notifications, banners, « Reprendre l\'IA »' },
      steps: ['Shop with an active AI agent and 0 credit', 'A customer writes « Bonjour » on Messenger', 'The same customer writes again (« chhal le prix de la robe satin ? »)', 'Read the conversation, the credits, the notifications and the e-mails', 'Try « Reprendre l\'IA » on this conversation', 'Open the conversation in Messages'],
      expected:
        'The AI writes nothing. The customer receives once the fixed text « Désolé, notre assistant est momentanément indisponible. Un membre de l\'équipe vous répondra bientôt. 🙏 »; the second message gets nothing more (once per conversation per 24 h). The conversation is handed to the team (« à traiter », reason: credits exhausted). No credit is charged. The owner is told « Crédits épuisés » in the app and by e-mail. The screens show the red banner « Crédits épuisés … l\'IA ne répond plus » and, in the conversation, « IA arrêtée : crédits épuisés ». « Reprendre l\'IA » is refused while the credits are at 0: 402 « Crédits épuisés. ».',
      spec: 'docs/specs/10-user-flows.md FL-01 F-4 · 02-actors-roles.md §6 (100 %) · 04 §5 (AI answers only if credits available; resume without credits ⇒ 402 INSUFFICIENT_CREDITS) · 03 §15 credits.exhausted',
    },
    async ({ browser, request, rec }) => {
      const shop = await aiShop(request, 'ai-no-pack'); // a shop that never buys a pack: the screen shows clean figures at 0
      const a = shop.owner;
      const fb = (await agentPages(request, shop)).withAgent;
      try {
        const c0 = await setCredits(request, a, 0);
        rec.seen(`start: ${credText(c0)}`);
        const ledger0 = await ledgerOf(request, a);
        const sender = nextSender();
        await inject(request, a, { channelId: fb.id, sender, text: 'Bonjour' });
        const conv = await conversationOf(request, a, sender);
        await thread(request, a, conv.id, (m) => m.some((x) => x.author !== 'customer'), 45_000);
        await inject(request, a, { channelId: fb.id, sender, text: 'chhal le prix de la robe satin ?' });
        await wait(12_000); // the AI would answer within its 3 s window: 12 s of silence is a « no reply »
        const msgs = await messagesOf(request, a, conv.id);
        const detail = await get<{ status: string; handoffReason: string | null; creditsExhausted: boolean; version: number; actions: { key: string; enabled: boolean; reasonCode?: string }[] }>(request, a, `/conversations/${conv.id}`);
        const charged = (await ledgerOf(request, a)).filter((l) => !ledger0.some((b) => b.id === l.id));
        rec.seen(`conversation: ${lines(msgs)}`);
        rec.seen(`status: ${detail.status}, reason: ${detail.handoffReason} · credits charged: ${ledText(charged)}`);
        const mail = await waitMail(a.email, shop.createdAt, /credits_exhausted/);
        const notifs = await notifsOf(request, a);
        rec.seen(`e-mails: ${mailText(mail.all.filter((m) => m.template !== 'auth/verify').slice(-4))} · in the app: ${notifText(notifs.slice(0, 5))}`);
        const resume = await hit(request, a, 'PATCH', `/conversations/${conv.id}`, { aiPaused: false, version: detail.version });
        rec.seen(`« Reprendre l'IA » at 0 credit: ${said(resume)} (the menu item: ${JSON.stringify(detail.actions.find((x) => x.key === 'resumeAi'))})`);
        const page = await userPage(browser, a);
        await openScreen(page, `/fr/inbox/${conv.id}`, `[data-testid="thread"][data-conversation="${conv.id}"]`);
        const red = await until(() => shellBanner(page, 'credits100'), (b) => b !== '', { timeoutMs: 20_000 });
        const screen = await until(() => textOf(page, '[data-testid="thread"]', 2500), (t) => t.includes('IA arrêtée'), { timeoutMs: 15_000 });
        rec.seen(`the conversation on the screen: ${screen.slice(0, 420)}`);
        rec.seen(`Messages screen: banner « ${red || 'none'} » · conversation banner present: ${screen.includes('IA arrêtée : crédits épuisés')}`);
        await rec.shot(page, 'conversation-credits-exhausted');
        expect(msgs.filter((m) => m.author === 'ai').length, 'no AI reply').toBe(0);
        expect(msgs.filter((m) => m.text === UNAVAILABLE).length, 'the fixed text, once').toBe(1);
        expect(msgs.filter((m) => m.author !== 'customer' && m.text).length, 'nothing else was sent to the customer').toBe(1);
        expect(detail.status).toBe('needs_human');
        expect(detail.handoffReason).toBe('credits_exhausted');
        expect(charged.length, 'no credit charged').toBe(0);
        expect(notifs.some((n) => n.type === 'credits_exhausted'), 'in-app « Crédits épuisés »').toBe(true);
        expect(mail.found, 'e-mail « Crédits épuisés »').not.toBeNull();
        expect(`${resume.status} ${resume.code}`).toBe('402 INSUFFICIENT_CREDITS');
        expect(resume.message).toBe('Crédits épuisés.');
        expect(red).toMatch(/Crédits épuisés .*l'IA ne répond plus/);
        expect(screen).toContain('IA arrêtée : crédits épuisés');
      } finally {
        await setCredits(request, a, 300 + (await creditsOf(request, a)).packs.remaining).catch(() => undefined);
      }
    },
  );

  wfCase(
    {
      id: 'BIL-023', area: 'billing', kind: 'workflow', title: 'Credits come back (a pack is bought): new customers are answered again; the conversation handed over stays with the team until « Reprendre l\'IA »',
      factors: { start: 'credits at 0, one conversation handed to the team for that reason', action: 'buy a pack of 500 credits, then customers write', payment: 'paid', follows: 'AI replies again or not, per conversation; « Reprendre l\'IA »; banner' },
      steps: ['Shop at 0 credit: customer A writes and gets the « indisponible » text', 'Buy the pack « 500 crédits » (paid on the fake gateway)', 'A new customer B writes « Bonjour »', 'Customer A writes again', 'Use « Reprendre l\'IA » on the conversation of A, then A writes once more', 'Open the conversation of A in Messages'],
      expected:
        'With credits again the AI answers the new customer B (1 credit, taken from the pack). The conversation of A, handed to the team because the credits were exhausted, does not go back to the AI on its own: A\'s next message gets no AI reply. « Reprendre l\'IA » is possible again; once done, A\'s next message is answered by the AI. The red banner « Crédits épuisés » is gone.',
      spec: 'docs/specs/04-business-rules.md §5 (Handoff: `credits_exhausted` never comes back on its own; « Resume without credits »: a top-up re-enables it) · FL-01 F-4 (no further AI until credits > 0) · AT-PCK-02',
    },
    async ({ browser, request, rec }) => {
      const shop = await aiShop(request);
      const a = shop.owner;
      const fb = (await agentPages(request, shop)).withAgent;
      try {
        await setCredits(request, a, 0);
        const senderA = nextSender();
        await inject(request, a, { channelId: fb.id, sender: senderA, text: 'Bonjour' });
        const convA = await conversationOf(request, a, senderA);
        const first = await thread(request, a, convA.id, (m) => m.some((x) => x.author !== 'customer'), 45_000);
        rec.seen(`at 0 credit, conversation of A: ${lines(first)}`);
        await buyPack(request, a, 'paid');
        const credits = await until(() => creditsOf(request, a), (c) => c.total > 0, { timeoutMs: 20_000 });
        rec.seen(`after the pack: ${credText(credits)}`);
        const senderB = nextSender();
        await inject(request, a, { channelId: fb.id, sender: senderB, text: 'Bonjour' });
        const convB = await conversationOf(request, a, senderB);
        const msgsB = await thread(request, a, convB.id, (m) => m.some((x) => x.author === 'ai'), 60_000);
        rec.seen(`new customer B: ${lines(msgsB)} · ${credText(await creditsOf(request, a))}`);
        await inject(request, a, { channelId: fb.id, sender: senderA, text: 'Vous êtes là ?' });
        await wait(12_000);
        const msgsA1 = await messagesOf(request, a, convA.id);
        const detail = await get<{ status: string; aiPaused: boolean; version: number; actions: { key: string; enabled: boolean; reasonCode?: string }[] }>(request, a, `/conversations/${convA.id}`);
        rec.seen(`A writes again: ${lines(msgsA1)} · status ${detail.status}, AI paused ${detail.aiPaused}, « Reprendre l'IA »: ${JSON.stringify(detail.actions.find((x) => x.key === 'resumeAi'))}`);
        const resume = await hit(request, a, 'PATCH', `/conversations/${convA.id}`, { aiPaused: false, version: detail.version });
        rec.seen(`« Reprendre l'IA »: ${said(resume)}`);
        await inject(request, a, { channelId: fb.id, sender: senderA, text: 'Bonjour' });
        const msgsA2 = await thread(request, a, convA.id, (m) => m.some((x) => x.author === 'ai'), 45_000);
        rec.seen(`A writes after the resume: ${lines(msgsA2)}`);
        const page = await userPage(browser, a);
        await openScreen(page, `/fr/inbox/${convA.id}`, `[data-testid="thread"][data-conversation="${convA.id}"]`);
        await wait(2_000);
        const banners = await allBanners(page);
        rec.seen(`Messages screen, banners: ${banners}`);
        await rec.shot(page, 'conversation-after-credits-back');
        expect(msgsB.some((x) => x.author === 'ai'), 'the new customer is answered by the AI').toBe(true);
        expect(msgsA1.some((x) => x.author === 'ai'), 'the handed-over conversation does not go back to the AI on its own').toBe(false);
        expect(detail.actions.find((x) => x.key === 'resumeAi')?.enabled, '« Reprendre l\'IA » is possible again').toBe(true);
        expect(resume.status).toBe(200);
        expect(msgsA2.some((x) => x.author === 'ai'), 'after the resume the AI answers A').toBe(true);
        expect(banners).not.toContain('Crédits épuisés');
      } finally {
        await setCredits(request, a, 300 + (await creditsOf(request, a)).packs.remaining).catch(() => undefined);
      }
    },
  );

  /* =====================================================================================================================
   *  3. Plan limits: the exact refusal and what the screen says
   * ===================================================================================================================== */

  wfCase(
    {
      id: 'BIL-024', area: 'billing', kind: 'workflow', title: 'Products at the plan limit (Free: 50): the 51st is refused PLAN_LIMIT, the form offers the plans',
      factors: { start: 'Free plan (trial ended), 50 products', action: 'create one more product (API, then the form)', payment: 'none', follows: 'the refusal (code, text, numbers), the dialog of the form, the 50 products' },
      steps: ['Free shop: create products until it has 50', 'Create one more through the API', 'Produits › Nouveau produit: fill the name, the price, the stock, « Enregistrer »', 'Read the dialog'],
      expected:
        'The 51st product is refused: 403 PLAN_LIMIT, « Limite du plan atteinte (50/50 …) », with the resource (products), the limit 50 and the current count 50. Nothing is created and the 50 products stay. The form shows the dialog « Limite du plan atteinte » (« Gratuit · 50 / 50 produits ») with « Archiver des produits » and « Comparer les plans », and keeps what was typed.',
      spec: 'docs/specs/02-actors-roles.md §5 « Limit enforcement » (maxProducts: 403 PLAN_LIMIT) · 11-error-catalogue.md PLAN_LIMIT {resource, limit, current} (dialog with Upgrade)',
    },
    async ({ browser, request, rec }) => {
      const shop = await freeShop(request);
      const a = shop.owner;
      let usage = (await subOf(request, a)).usage;
      for (let i = usage.products; i < 50; i++) await post(request, a, '/products', { name: `Produit limite ${i + 1} ${Date.now().toString(36)}`, price: 1000, stock: 1 });
      usage = (await subOf(request, a)).usage;
      const refused = await hit(request, a, 'POST', '/products', { name: `Produit de trop ${Date.now().toString(36)}`, price: 1000, stock: 1 });
      const after = (await subOf(request, a)).usage;
      rec.seen(`products before: ${usage.products} / 50 · one more through the API: ${said(refused)} · products after: ${after.products}`);
      const page = await userPage(browser, a);
      await openScreen(page, '/fr/products/new', '[data-testid="form-footer"]');
      await page.locator('#name').fill('Produit de trop (écran)');
      await page.locator('#price').fill('1000');
      await page.locator('#stock').fill('1');
      await page.getByTestId('form-save').click();
      const dialogText = await until(async () => one(await page.getByRole('dialog').first().innerText({ timeout: 3_000 }).catch(() => '')), (t) => t !== '', { timeoutMs: 20_000 });
      rec.seen(`the form after « Enregistrer »: ${dialogText || `no dialog — ${await mainText(page, 200)}`}`);
      await rec.shot(page, 'product-form-plan-limit');
      const kept = await page.locator('#name').inputValue().catch(() => '');
      rec.note(`Seen on the way: the API sentence names the resource in English inside the French text (« ${refused.message} »).`);
      expect(`${refused.status} ${refused.code}`).toBe('403 PLAN_LIMIT');
      expect(refused.params).toMatchObject({ resource: 'products', limit: 50, current: 50 });
      expect(refused.message).toMatch(/^Limite du plan atteinte \(50\/50 /);
      expect(after.products, 'nothing created, nothing removed').toBe(50);
      expect(dialogText).toContain('Limite du plan atteinte');
      expect(dialogText).toMatch(/50 \/ 50 produits/);
      expect(dialogText).toContain('Comparer les plans');
      expect(kept, 'what was typed is kept').toBe('Produit de trop (écran)');
    },
  );

  for (const o of [
    { id: 'BIL-025', plan: 'free' as const, max: 1, label: 'Free (1 member)', how: 'the owner alone already fills the plan' },
    { id: 'BIL-026', plan: 'starter' as const, max: 3, label: 'Starter (3 members)', how: 'the owner + 2 invitations still waiting fill the plan: an invitation not accepted yet counts' },
  ])
    wfCase(
      {
        id: o.id, area: 'billing', kind: 'workflow', title: `Members at the plan limit — ${o.label}: the invitation is refused PLAN_LIMIT, the button is greyed with the reason`,
        factors: { start: `${o.label}: ${o.how}`, action: 'invite one more member', payment: 'none', follows: 'the refusal (code, text, numbers), the invitations list, the Membres screen' },
        steps: [`Shop on ${o.label}${o.plan === 'starter' ? ': invite members until 2 invitations are waiting' : ''}`, 'Invite one more member (API)', 'Open Paramètres › Membres: read the button « Inviter un membre »'],
        expected: `The invitation is refused: 403 PLAN_LIMIT, « Limite du plan atteinte (${o.max}/${o.max} …) » with the resource (members), the limit ${o.max} and the current count ${o.max}; no invitation is created. On Paramètres › Membres the button « Inviter un membre » is greyed with « Limite du plan atteinte : ${o.max} / ${o.max} membres et invitations » and a link « Changer de plan » is offered.`,
        spec: 'docs/specs/04-business-rules.md §7 (members + pending invitations; 403 PLAN_LIMIT {resource: members}) · 10-user-flows.md FL-13 · AT-AUTH-09',
      },
      async ({ browser, request, rec }) => {
        const shop = o.plan === 'free' ? await freeShop(request, { alone: true }) : await paidShop(request, 'starter');
        const a = shop.owner;
        const mail = () => `e2e.wfbil.inv.${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}@example.com`;
        const pending = async () => ((await hit<{ email: string; expiresAt: string }[]>(request, a, 'GET', '/workspace/invitations')).data ?? []).filter((i) => Date.parse(i.expiresAt) > Date.now());
        let seats = (await subOf(request, a)).usage.members + (await pending()).length;
        const made: string[] = [];
        while (seats < o.max) {
          const r = await hit(request, a, 'POST', '/workspace/invitations', { email: mail(), role: 'operator' });
          made.push(said(r));
          if (r.status >= 300) break;
          seats++;
        }
        const before = await pending();
        const refused = await hit(request, a, 'POST', '/workspace/invitations', { email: mail(), role: 'operator' });
        const after = await pending();
        rec.seen(`plan ${(await subOf(request, a)).plan.slug}: ${(await subOf(request, a)).usage.members} member(s) + ${before.length} invitation(s) waiting${made.length ? ` (invitations made for the case: ${made.join(', ')})` : ''}`);
        rec.seen(`one more invitation: ${said(refused)} · invitations waiting after: ${after.length}`);
        const page = await userPage(browser, a);
        await openScreen(page, '/fr/settings/members', '[data-testid="members-invite"]');
        const btn = page.getByTestId('members-invite');
        await until(() => btn.isDisabled(), (d) => d, { timeoutMs: 20_000 }); // the members and the invitations load after the page
        const state = { disabled: await btn.isDisabled(), reason: (await btn.getAttribute('title')) ?? '', changePlan: await page.getByTestId('members-change-plan').count() };
        rec.seen(`Membres screen: « Inviter un membre » ${state.disabled ? 'greyed' : 'ENABLED'}, reason « ${state.reason} », link « Changer de plan »: ${state.changePlan ? 'yes' : 'no'}`);
        await rec.shot(page, 'members-plan-limit');
        expect(`${refused.status} ${refused.code}`).toBe('403 PLAN_LIMIT');
        expect(refused.params).toMatchObject({ resource: 'members', limit: o.max, current: o.max });
        expect(refused.message).toMatch(new RegExp(`^Limite du plan atteinte \\(${o.max}/${o.max} `));
        expect(after.length, 'no invitation created').toBe(before.length);
        expect(state.disabled).toBe(true);
        expect(state.reason).toContain(`Limite du plan atteinte : ${o.max} / ${o.max} membres et invitations`);
        expect(state.changePlan).toBe(1);
      },
    );

  wfCase(
    {
      id: 'BIL-027', area: 'billing', kind: 'workflow', title: 'AI agents at the plan limit (Free: 1): a draft is accepted, activating it or resuming the paused agent is refused PLAN_LIMIT',
      factors: { start: 'Free plan after the trial: 1 agent active, 1 agent paused by the plan', action: 'create a draft agent, activate it; resume the agent paused by the plan', payment: 'none', follows: 'the refusals (code, text, numbers), the Agents screen' },
      steps: ['Free shop with one active agent and one agent « PAUSE (PLAN) »', 'Create a new agent (draft)', 'Give it a page and activate it', 'Resume the agent paused by the plan', 'Open Agents IA: the card of the paused agent, its menu « Reprendre »'],
      expected:
        'The draft is created (drafts never count against the plan). Activating it is refused: 403 PLAN_LIMIT, « Limite du plan atteinte (1/1 …) », resource agents, limit 1, current 1. Resuming the agent paused by the plan is refused the same way; it stays « PAUSE (PLAN) ». On the Agents screen the card says « PAUSE (PLAN) » and « Reprendre » is refused there too with the reason « Limite du plan atteinte ».',
      spec: 'docs/specs/02-actors-roles.md §5 « Limit enforcement » (maxAgents on activation; drafts never count) · AT-AGT-draft-limit · AT-AGV-02',
    },
    async ({ browser, request, rec }) => {
      const shop = await crowdedFree(request);
      const a = shop.owner;
      const older = facebookOf(shop)[0]!;
      const kept = shop.agents.find((x) => x.name === 'Vendeur ancien')!;
      const list = () => get<{ id: string; name: string; status: string; pausedReason: string | null }[]>(request, a, '/agents');
      const paused = (await list()).find((x) => x.pausedReason === 'plan');
      rec.seen(`agents: ${(await list()).map((x) => `${x.name} ${x.status}${x.pausedReason ? ` (${x.pausedReason})` : ''}`).join(' ; ')}`);
      const draft = await createAgent(request, a, { name: `Vendeur brouillon ${Date.now().toString(36)}` });
      let activate: Awaited<ReturnType<typeof hit>>;
      let resume: Awaited<ReturnType<typeof hit>> | null = null;
      try {
        rec.seen(`new agent: created, status ${draft.status}`);
        const noPage = await hit(request, a, 'POST', `/agents/${draft.id}/activate`, {});
        rec.seen(`activating the draft before it has a page: ${said(noPage)}`);
        await hit(request, a, 'PUT', `/channels/${older.id}/agent`, { agentId: draft.id, move: true });
        activate = await hit(request, a, 'POST', `/agents/${draft.id}/activate`, {});
        rec.seen(`activating the draft with the page « ${older.name} »: ${said(activate)}`);
        if (paused) {
          resume = await hit(request, a, 'POST', `/agents/${paused.id}/resume`, {});
          rec.seen(`resuming « ${paused.name} » (paused by the plan): ${said(resume)}`);
        }
      } finally {
        // the page goes back to its agent and the draft is removed: the shop is left as it was
        await hit(request, a, 'PUT', `/channels/${older.id}/agent`, { agentId: kept.id, move: true });
        await hit(request, a, 'DELETE', `/agents/${draft.id}`);
      }
      const page = await userPage(browser, a);
      await openScreen(page, '/fr/agents', '[data-testid="agent-card"]');
      const cardOf = page.locator(`[data-testid="agent-card"][data-agent="${paused?.id}"]`);
      const cardText = one(await cardOf.innerText({ timeout: 15_000 }).catch(() => ''));
      rec.seen(`Agents screen, card of the paused agent: ${cardText.slice(0, 200)}`);
      await cardOf.getByRole('button', { name: 'Actions' }).click();
      const item = page.getByRole('menu').getByRole('menuitem', { name: 'Reprendre', exact: true });
      let limitText = '';
      if ((await item.getAttribute('aria-disabled')) === 'true') limitText = `menu item greyed: ${one(await page.getByRole('menu').innerText())}`;
      else {
        await item.click();
        limitText = await until(async () => one(await page.getByRole('dialog').first().innerText({ timeout: 3_000 }).catch(() => '')), (t) => t !== '', { timeoutMs: 15_000 });
      }
      rec.seen(`« Reprendre » on the screen: ${limitText}`);
      await rec.shot(page, 'agents-plan-limit');
      const still = (await list()).find((x) => x.id === paused?.id);
      expect(draft.status, 'a draft is accepted').toBe('draft');
      expect(`${activate!.status} ${activate!.code}`).toBe('403 PLAN_LIMIT');
      expect(activate!.params).toMatchObject({ resource: 'agents', limit: 1, current: 1 });
      expect(activate!.message).toMatch(/^Limite du plan atteinte \(1\/1 /);
      expect(paused, 'one agent is paused by the plan').toBeTruthy();
      expect(`${resume!.status} ${resume!.code}`).toBe('403 PLAN_LIMIT');
      expect(`${still?.status}/${still?.pausedReason}`).toBe('paused/plan');
      expect(cardText).toContain('PAUSE (PLAN)');
      if (!limitText.includes('Comparer les plans')) rec.note('Seen on the way: on the Agents screen « Reprendre » is greyed with « Limite du plan atteinte. » and nothing there leads to the plans (the error catalogue describes PLAN_LIMIT as a « dialog with Upgrade »); the owner has to know to open Plan & facturation.');
      expect(limitText).toMatch(/Limite du plan atteinte/);
    },
  );

  wfCase(
    {
      id: 'BIL-028', area: 'billing', kind: 'workflow', title: 'Pages at the plan limit (Free: 1): connecting two Facebook pages keeps one, the other is skipped PLAN_LIMIT',
      factors: { start: 'Free plan, no page connected', action: 'connect Facebook: the account grants 2 pages (+ the Instagram account of the first)', payment: 'none', follows: 'the connection report, the pages kept, the Pages screen' },
      steps: ['Free shop with no page', 'Connect Facebook (fake Meta): two pages are granted', 'Read the connection report and the list of pages', 'Open Pages'],
      expected:
        'One page is connected (« Boutique Démo 1 », with its Instagram account, which shares its slot). The second page (« Boutique Démo 2 ») is skipped with the code PLAN_LIMIT in the connection report; it is not created. The Pages screen says the plan limit is reached (1 / 1 pages) and how to connect more.',
      spec: 'docs/specs/02-actors-roles.md §5 « Limit enforcement » (maxPages: extra pages skipped with PLAN_LIMIT in the connect report) · AT-CHN-03',
    },
    async ({ browser, request, rec }) => {
      const shop = await freeShop(request, { noPages: true });
      const a = shop.owner;
      const start = await get<{ url: string }>(request, a, '/channels/connect/facebook');
      expect(new URL(start.url).host, 'the fake Meta adapter answers on the local API').toBe('localhost:4010');
      const res = await request.get(start.url, { headers: { Accept: 'application/json' }, timeout: 60_000 });
      const report = ((await res.json()) as { data: { outcome: string; pages: { name: string; platform: string; status: string; code: string | null }[]; planLimit: { limit: number; current: number } | null } }).data;
      const channels = await get<{ name: string; platform: string; status: string }[]>(request, a, '/channels');
      rec.seen(`connection report: ${report.pages.map((p) => `${p.name} (${p.platform}) ${p.status}${p.code ? ` ${p.code}` : ''}`).join(' ; ')} · plan limit ${JSON.stringify(report.planLimit)}`);
      rec.seen(`pages of the shop: ${channels.map((c) => `${c.name} (${c.platform}) ${c.status}`).join(' ; ')}`);
      const page = await userPage(browser, a);
      await openScreen(page, '/fr/channels', 'main');
      const limitCard = await until(() => textOf(page, '[data-testid="plan-limit-card"]', 260), (t) => t !== '', { timeoutMs: 20_000 });
      rec.seen(`Pages screen: ${limitCard || `no plan-limit block — ${await mainText(page, 260)}`}`);
      await rec.shot(page, 'pages-plan-limit');
      const fb = report.pages.filter((p) => p.platform === 'facebook').sort((x, y) => x.name.localeCompare(y.name));
      expect(fb.map((p) => `${p.name}:${p.status}:${p.code ?? '-'}`)).toEqual(['Boutique Démo 1:connected:-', 'Boutique Démo 2:skipped:PLAN_LIMIT']);
      expect(channels.filter((c) => c.platform === 'facebook').map((c) => c.name), 'one Facebook page kept').toEqual(['Boutique Démo 1']);
      expect(limitCard).toMatch(/Limite du plan atteinte \(1 \/ 1 pages?\)/);
    },
  );

  wfCase(
    {
      id: 'BIL-029', area: 'billing', kind: 'workflow', title: 'Free with a page and an agent paused by the plan → Starter paid: both come back on their own, banner gone',
      factors: { start: 'Free after the trial: 1 page and 1 agent paused by the plan', action: 'subscribe Starter, monthly (2 pages, 2 agents)', payment: 'paid', follows: 'pages, agents, paused list, banner' },
      steps: ['Free shop with « Boutique Démo 2 » and « Vendeur récent » paused by the plan', 'Subscribe to Starter monthly, paid on the (fake) gateway', 'Read the pages, the agents, the subscription', 'Open Pages'],
      expected: 'Restoring a plan un-pauses automatically: with Starter (2 pages, 2 agents) the page « Boutique Démo 2 » and the agent « Vendeur récent » are active again without any action, the list of resources paused by the plan is empty and the banner « Plan expiré » is gone.',
      spec: 'docs/specs/02-actors-roles.md §5 (« Restoring a plan un-pauses automatically (oldest first, up to the new limits) ») · AT-BIL-02 (renew ⇒ un-paused)',
    },
    async ({ browser, request, rec }) => {
      const shop = await crowdedFree(request);
      const a = shop.owner;
      const before = await subOf(request, a);
      rec.seen(`before: ${subText(before)}`);
      await payPlan(request, a, 'starter', 'monthly');
      const sub = await until(() => subOf(request, a), (s) => s.pausedResources.length === 0, { timeoutMs: 20_000 });
      const pages = (await get<{ name: string; status: string; parentChannelId: string | null }[]>(request, a, '/channels')).filter((c) => !c.parentChannelId).sort((x, y) => x.name.localeCompare(y.name));
      const agents = (await get<{ name: string; status: string; pausedReason: string | null }[]>(request, a, '/agents')).filter((x) => x.status !== 'draft').sort((x, y) => x.name.localeCompare(y.name));
      rec.seen(`after: ${subText(sub)}`);
      rec.seen(`pages: ${pages.map((c) => `${c.name} ${c.status}`).join(' ; ')} · agents: ${agents.map((x) => `${x.name} ${x.status}`).join(' ; ')}`);
      const page = await userPage(browser, a);
      await openScreen(page, '/fr/channels', 'main');
      await wait(2_000);
      const banners = await allBanners(page);
      rec.seen(`Pages screen: banners ${banners} · ${await mainText(page, 200)}`);
      await rec.shot(page, 'pages-after-starter');
      expect(before.pausedResources.length, 'something was paused before').toBeGreaterThan(0);
      expect(`${sub.plan.slug}/${sub.status}`).toBe('starter/active');
      expect(sub.pausedResources).toEqual([]);
      expect(pages.map((c) => `${c.name}:${c.status}`)).toEqual(['Boutique Démo 1:active', 'Boutique Démo 2:active']);
      expect(agents.map((x) => `${x.name}:${x.status}`)).toEqual(['Vendeur ancien:active', 'Vendeur récent:active']);
      expect(banners).not.toContain('Plan expiré');
    },
  );

  /* =====================================================================================================================
   *  4. Known client point — « Payment link in test mode » (online payment of an ORDER)
   * ===================================================================================================================== */

  wfCase(
    {
      id: 'BIL-030', area: 'billing', kind: 'works', title: 'Order payment link, paid: the order is paid, with its history line, its payment and its cash entry',
      point: '00-known-points §2 « Online payment » · §6 (PV-01 D10) — « Payment link in test mode »',
      factors: { order: 'manual order « Nouvelle », home delivery, nothing paid', action: 'create an online payment link from the order page', payment: 'paid', follows: 'payment page, amount paid, payment status, history, cash journal, merchant notification' },
      steps: ['Paramètres › Espace de travail: « Paiement en ligne » is on', 'Open the order › « Lien de paiement » › « Créer le lien »', 'Open the link: the (fake) payment page', 'The customer pays (« Payé »)', 'Read the dialog, the order page, the cash journal, the notifications'],
      expected:
        'The link is created (« CRÉÉ », valid 15 min) and opens the payment page for the order number and the amount left to pay = the order total. Once paid: the dialog says « PAYÉ », the order\'s amount paid = its total and its payment status is « payée »; the history shows « en attente du lien → payée »; one payment by card (Chargily) is recorded and the same amount enters the cash journal for this order; the owner is told « Paiement reçu #<order> ». The order status itself does not change.',
      spec: 'docs/specs/04-business-rules.md §6 Online payment · 03 PAY-02 · 10-user-flows.md FL-10 · AT-DLG-14 · 03 §15 payment.received',
    },
    async ({ browser, request, rec }) => {
      const shop = await aiShop(request);
      const a = shop.owner;
      await enableOnlinePayment(request, a);
      const o = await mkOrder(request, a, shop.products[0]!.id);
      rec.seen(`order: ${payText(o)}, status ${o.status}`);
      const page = await userPage(browser, a);
      await openOrder(page, o.id);
      const url = await createLinkOnScreen(page);
      const created = one(await page.getByTestId('payment-link-dialog').innerText());
      const gw = await gatewayPage(request, url);
      rec.seen(`dialog once created: ${created.slice(0, 260)}`);
      rec.seen(`the link opens: ${gw.status} — ${gw.text.slice(0, 170)}`);
      await rec.shot(page, 'link-created');
      const tab = await page.context().newPage();
      await tab.goto(url);
      await rec.shot(tab, 'payment-page');
      await tab.close();
      const paidAnswer = await decide(request, a, url, 'paid');
      rec.seen(`after « Payé » the payer is sent back to: ${paidAnswer.data?.redirectUrl ?? '?'}`);
      rec.note('Seen on the way: after paying, the customer is sent to the address of the merchant application (its home / login page), not to a « thank you » page of the shop; the specs do not say where the customer must land.');
      const state = await linkState(page, (s) => s === 'paid');
      const paidText = one(await page.getByTestId('payment-link-dialog').innerText().catch(() => ''));
      rec.seen(`dialog after the payment [${state}]: ${paidText.slice(0, 200)}`);
      await rec.shot(page, 'link-paid');
      const after = await until(() => orderOf(request, a, o.id), (x) => x.paymentStatus === 'paid', { timeoutMs: 30_000 });
      const cash = await cashOf(request, a, o.number);
      const notifs = await notifsOf(request, a);
      rec.seen(`${payText(after)}, status ${after.status} · history: ${historyText(after)}`);
      rec.seen(`payments: ${after.payments.map((p) => `${da(p.amount)} ${p.method} ${p.note ?? ''} (${p.reference ?? ''})`).join(' ; ') || 'none'} · cash journal: ${cashText(cash)}`);
      rec.seen(`in the app: ${notifText(notifs.filter((n) => n.title.includes(o.number)))}`);
      await page.keyboard.press('Escape');
      await openOrder(page, o.id);
      rec.seen(`order page, payment block: ${await textOf(page, '[data-testid="payment-block"]', 260)}`);
      await rec.shot(page, 'order-page-paid');
      expect(url, 'in test mode the link is the fake payment page').toMatch(/\/dev-payments\//);
      expect(created).toContain('CRÉÉ');
      expect(gw.status).toBe(200);
      expect(gw.amount).toMatch(amountRe(o.total));
      expect(gw.text).toContain(`Commande #${o.number}`);
      expect(state).toBe('paid');
      expect(paidText).toContain('PAYÉ');
      expect(after.amountPaid).toBe(o.total);
      expect(after.paymentStatus).toBe('paid');
      expect(after.status, 'the order status does not change').toBe('new');
      expect(historyText(after)).toContain('pending_link → paid');
      expect(after.payments.map((p) => `${p.amount}:${p.method}`)).toEqual([`${o.total}:card`]);
      expect(cash.filter((c) => c.amount === o.total).length, 'one cash entry of the order total').toBe(1);
      expect(notifs.some((n) => n.type === 'payment_received' && n.title.includes(o.number)), 'in-app « Paiement reçu »').toBe(true);
      await expect(page.getByTestId('payment-block')).toContainText(/PAYÉE/);
    },
  );

  for (const o of [
    { id: 'BIL-031', outcome: 'failed' as const, pill: 'ÉCHEC', text: /Paiement refusé/, word: 'failed (the bank refuses)' },
    { id: 'BIL-032', outcome: 'expired' as const, pill: 'EXPIRÉ', text: /Le lien a expiré sans paiement\./, word: 'expired (the 15 minutes ran out)' },
  ])
    wfCase(
      {
        id: o.id, area: 'billing', kind: 'works', title: `Order payment link, payment ${o.outcome}: nothing changes on the order and a new link can be made`,
        point: '00-known-points §2 « Online payment » · §6 — « Payment link in test mode »',
        factors: { order: 'manual order « Nouvelle », nothing paid', action: 'create an online payment link from the order page', payment: o.word, follows: 'dialog, amount paid, payment status, cash journal, a new link' },
        steps: ['Open the order › « Lien de paiement » › « Créer le lien »', `On the (fake) payment page the outcome is: ${o.outcome}`, 'Read the dialog, the order, the cash journal', '« Générer un nouveau lien »'],
        expected: `The dialog says « ${o.pill} » and offers « Générer un nouveau lien ». Nothing changed on the order: amount paid 0, payment status back to « non payée », no payment and no cash entry. A new link, different from the first one, is created.`,
        spec: 'docs/specs/04-business-rules.md §6 (failure / expiry ⇒ retry or COD) · 10-user-flows.md FL-10 failures · AT-DLG-14',
      },
      async ({ browser, request, rec }) => {
        const shop = await aiShop(request);
        const a = shop.owner;
        await enableOnlinePayment(request, a);
        const order = await mkOrder(request, a, shop.products[0]!.id);
        const page = await userPage(browser, a);
        await openOrder(page, order.id);
        const first = await createLinkOnScreen(page);
        const pending = await orderOf(request, a, order.id);
        await decide(request, a, first, o.outcome);
        const state = await linkState(page, (s) => s === o.outcome);
        const text = one(await page.getByTestId('payment-link-dialog').innerText().catch(() => ''));
        const button = one(await page.getByTestId('dialog-submit').innerText().catch(() => ''));
        rec.seen(`while the link is open: ${payText(pending)} · after « ${o.outcome} », dialog [${state}]: ${text.slice(0, 200)} · button « ${button} »`);
        await rec.shot(page, `link-${o.outcome}`);
        const after = await until(() => orderOf(request, a, order.id), (x) => x.paymentStatus !== 'pending_link', { timeoutMs: 30_000 });
        const cash = await cashOf(request, a, order.number);
        rec.seen(`${payText(after)} · history: ${historyText(after)} · payments: ${after.payments.length} · cash journal: ${cashText(cash)}`);
        rec.seen(`in the app: ${notifText((await notifsOf(request, a)).filter((n) => n.title.includes(order.number)))}`);
        await page.getByTestId('dialog-submit').click();
        await linkState(page, (s) => s === 'pending');
        const second = await page.getByTestId('payment-link-url').inputValue({ timeout: 10_000 });
        rec.seen(`new link: ${second === first ? 'THE SAME as the first' : 'a new address'} (${second.split('/').pop()})`);
        await rec.shot(page, 'new-link');
        await page.keyboard.press('Escape');
        expect(pending.paymentStatus).toBe('pending_link');
        expect(state).toBe(o.outcome);
        expect(text).toContain(o.pill);
        expect(text).toMatch(o.text);
        expect(button).toBe('Générer un nouveau lien');
        expect(after.amountPaid).toBe(0);
        expect(after.paymentStatus).toBe('unpaid');
        expect(after.payments.length, 'no payment recorded').toBe(0);
        expect(cash.length, 'no cash entry').toBe(0);
        expect(second).toMatch(/\/dev-payments\//);
        expect(second).not.toBe(first);
      },
    );

  for (const o of [
    { id: 'BIL-033', kind: 'already paid in full (cash payment recorded)', code: 'ORDER_ALREADY_PAID', message: 'Commande déjà entièrement payée.' },
    { id: 'BIL-034', kind: 'cancelled', code: 'ORDER_PAYMENT_LOCKED', message: 'Paiement verrouillé (commande clôturée).' },
    { id: 'BIL-035', kind: 'without amount (total 0 DA: discount equal to the price, no delivery)', code: null, message: null },
  ])
    wfCase(
      {
        id: o.id, area: 'billing', kind: 'works', title: `Order payment link refused: order ${o.kind.split(' (')[0]}`,
        point: '00-known-points §2 « Online payment » · §6 — « Payment link in test mode »',
        factors: { order: o.kind, action: 'create an online payment link (API, then the order page)', payment: 'none', follows: 'the refusal (code, text), the button of the order page, no link created' },
        steps: [`Order ${o.kind}`, 'Ask a payment link for it (API)', 'Open the order page: read the button « Lien de paiement »'],
        expected: o.code
          ? `The link is refused: 422 ${o.code} « ${o.message} »; no link is created and the order does not move to « en attente du lien ». On the order page the button « Lien de paiement » is greyed with that reason.`
          : 'The link is refused (there is nothing to pay): no link is created and the order does not move to « en attente du lien ». On the order page the button « Lien de paiement » is greyed with its reason.',
        spec: 'docs/specs/11-error-catalogue.md ORDER_ALREADY_PAID · ORDER_PAYMENT_LOCKED (greyed « Lien de paiement » reason, UX-060) · 04 §1.4 (terminal orders lock payment fields) · 00-known-points §2',
      },
      async ({ browser, request, rec }) => {
        const shop = await aiShop(request);
        const a = shop.owner;
        await enableOnlinePayment(request, a);
        const product = shop.products[0]!;
        let order = await mkOrder(request, a, product.id, o.id === 'BIL-035' ? { discount: product.price, delivery: null } : {});
        if (o.id === 'BIL-033') await post(request, a, `/orders/${order.id}/payments`, { amount: order.total, method: 'cash' }, true);
        if (o.id === 'BIL-034') await post(request, a, `/orders/${order.id}/cancel`, { reason: 'changed_mind', version: order.version }, true);
        order = await orderOf(request, a, order.id);
        rec.seen(`${payText(order)}, status ${order.status}`);
        const refused = await createLink(request, a, order.id);
        const link = await hit(request, a, 'GET', `/orders/${order.id}/payment-link`);
        const after = await orderOf(request, a, order.id);
        rec.seen(`asking a link: ${said(refused)} · link of the order: ${link.data ? JSON.stringify(link.data.status) : 'none'} · payment status after: ${after.paymentStatus}`);
        const page = await userPage(browser, a);
        await openOrder(page, order.id);
        const btn = page.getByTestId('open-payment-link');
        const shown = (await btn.count()) > 0;
        const state = shown ? { disabled: await btn.isDisabled(), reason: (await btn.getAttribute('title')) ?? '' } : null;
        rec.seen(`order page: button « Lien de paiement » ${state ? `${state.disabled ? 'greyed' : 'ENABLED'}, reason « ${state.reason} »` : 'not shown'} · payment block: ${await textOf(page, '[data-testid="payment-block"]', 200)}`);
        await rec.shot(page, 'order-page');
        if (o.id === 'BIL-035' && order.paymentStatus !== 'paid') rec.note(`Seen on the way: an order whose total is 0 DA is shown « ${order.paymentStatus} »; 04 §1.4 says a total of 0 is « paid ».`);
        expect(refused.status, 'the link is refused').toBeGreaterThanOrEqual(400);
        expect(refused.status).toBeLessThan(500);
        if (o.code) {
          expect(`${refused.status} ${refused.code}`).toBe(`422 ${o.code}`);
          expect(refused.message).toBe(o.message);
        }
        expect(link.data, 'no link created').toBeNull();
        expect(after.paymentStatus).not.toBe('pending_link');
        expect(state?.disabled ?? true, 'the button is greyed (or absent)').toBe(true);
        if (state && o.message) expect(state.reason).toBe(o.message);
        if (state && !o.message) expect(state.reason.length, 'a reason is given').toBeGreaterThan(3);
      },
    );

  wfCase(
    {
      id: 'BIL-036', area: 'billing', kind: 'works', title: 'Order payment link « sent »: posted in the customer\'s Messenger conversation, then « Paiement reçu »; without conversation it can only be copied',
      point: '00-known-points §2 « Online payment » · §6 — « Payment link in test mode » (what the customer receives)',
      factors: { order: 'order attached to a Messenger conversation · order without conversation', action: 'create the link with « Envoyer le lien au client dans la conversation »', payment: 'paid', follows: 'channel and text received by the customer, « envoyé » mark, message after the payment' },
      steps: ['A customer writes on Messenger; create an order attached to this conversation', 'Order page › « Lien de paiement »: « Envoyer le lien au client dans la conversation » is ticked › « Créer le lien »', 'Read the conversation (Messages)', 'The customer pays; read the conversation again', 'Open « Lien de paiement » on an order without conversation'],
      expected:
        'The link is posted in the customer\'s own conversation (the Messenger thread of the order — no real message leaves: fake Meta) with the text « Payez votre commande #<number> en ligne (<total> DA) : <link> — valable 15 min. » and the link is marked as sent. After the payment the customer receives « Paiement reçu pour #<number>. Merci ! ». For an order without conversation the box is greyed: « Commande sans conversation : copiez le lien pour l\'envoyer. ».',
      spec: 'docs/specs/10-user-flows.md FL-10 step 1 (link sent on chat) and step 3 (customer notified) · 03 PAY-02 · 03 §15 payment.received (customer: payment confirmation) · AT-DLG-14 (copy, send)',
    },
    async ({ browser, request, rec }) => {
      const shop = await aiShop(request);
      const a = shop.owner;
      await enableOnlinePayment(request, a);
      const second = (await agentPages(request, shop)).without; // the page without AI agent: only the shop's own messages appear in the thread
      const sender = nextSender();
      await inject(request, a, { channelId: second.id, sender, text: 'Bonjour, je veux payer en ligne' });
      const conv = await conversationOf(request, a, sender);
      const order = await mkOrder(request, a, shop.products[0]!.id, { conversationId: conv.id });
      rec.seen(`order ${order.number} (${da(order.total)}) attached to the conversation of « ${conv.client.name} » on the page « ${second.name} »`);
      const page = await userPage(browser, a);
      await openOrder(page, order.id);
      await page.getByTestId('open-payment-link').click();
      const d = page.getByTestId('payment-link-dialog');
      await expect(d).toBeVisible({ timeout: 30_000 });
      const box = d.getByTestId('payment-link-send');
      const boxState = { enabled: await box.isEnabled(), checked: await box.isChecked() };
      if (boxState.enabled && !boxState.checked) await box.check();
      rec.seen(`dialog: the box « Envoyer le lien au client dans la conversation » is ${boxState.enabled ? 'available' : 'GREYED'}, ${boxState.checked ? 'ticked' : 'not ticked'} by default`);
      await page.getByTestId('dialog-submit').click();
      await linkState(page, (s) => s === 'pending');
      const link = await waitLink(request, a, order.id, (l) => l.status === 'pending' && !!l.url);
      const msgs1 = await thread(request, a, conv.id, (m) => m.some((x) => (x.text ?? '').includes('Payez votre commande')), 30_000);
      const sent = msgs1.find((x) => (x.text ?? '').includes('Payez votre commande'));
      rec.seen(`link marked as sent: ${link.sentToCustomer} · conversation: ${lines(msgs1)}`);
      rec.seen(`dialog: ${one(await d.innerText()).slice(0, 220)}`);
      await rec.shot(page, 'link-sent-dialog');
      await page.keyboard.press('Escape');
      await decide(request, a, link.url!, 'paid');
      const msgs2 = await thread(request, a, conv.id, (m) => m.some((x) => (x.text ?? '').includes('Paiement reçu')), 30_000);
      rec.seen(`after the payment, conversation: ${lines(msgs2)}`);
      await openScreen(page, `/fr/inbox/${conv.id}`, `[data-testid="thread"][data-conversation="${conv.id}"]`);
      await expect(page.getByText(/Payez votre commande/).first()).toBeVisible({ timeout: 30_000 }).catch(() => undefined);
      await rec.shot(page, 'conversation-with-link');
      // an order without conversation: nothing can be sent
      const lone = await mkOrder(request, a, shop.products[0]!.id);
      await openOrder(page, lone.id);
      await page.getByTestId('open-payment-link').click();
      await expect(d).toBeVisible({ timeout: 30_000 });
      const loneBox = { enabled: await d.getByTestId('payment-link-send').isEnabled(), text: one(await d.innerText()) };
      rec.seen(`order without conversation: the box is ${loneBox.enabled ? 'AVAILABLE' : 'greyed'} — ${loneBox.text.slice(0, 240)}`);
      await rec.shot(page, 'no-conversation-dialog');
      await page.keyboard.press('Escape');
      const amountText = da(order.total).replace(' DA', '');
      expect(boxState.enabled, 'the box is available for an order with a conversation').toBe(true);
      expect(link.sentToCustomer).toBe(true);
      expect(sent, 'the link message is in the conversation').toBeTruthy();
      expect(one(sent!.text!).replace(/\u202f|\u00a0/g, ' ')).toBe(`Payez votre commande #${order.number} en ligne (${amountText} DA) : ${link.url} — valable 15 min.`);
      expect(sent!.direction).toBe('out');
      expect(msgs2.some((x) => x.text === `Paiement reçu pour #${order.number}. Merci !`), 'the customer is told the payment was received').toBe(true);
      expect(loneBox.enabled, 'no conversation: the box is greyed').toBe(false);
      expect(loneBox.text).toContain('Commande sans conversation : copiez le lien pour l’envoyer.');
    },
  );

  wfCase(
    {
      id: 'BIL-037', area: 'billing', kind: 'question', title: 'What the screens say about the payment provider (the client is waiting for the Chargily merchant account)',
      point: '00-known-points §6 « Online payment (PV-01 D10) »: waiting for Djaber\'s verified Chargily merchant account',
      factors: { setting: '« Paiement en ligne » off (default), then on', provider: 'test mode (fake gateway) — no real Chargily account', follows: 'texts of Paramètres › Espace de travail, of the order page, of the API, of Plan & facturation' },
      steps: ['Turn « Paiement en ligne » off', 'Open an order: read the button « Lien de paiement »; ask a link through the API', 'Open Paramètres › Espace de travail: read the block « Paiement en ligne »', 'Turn it on; read the same places again', 'Open Plan & facturation: what is said about the payment provider'],
      expected: 'No rule is asserted: the case records today\'s texts — whether any screen tells the merchant that the payment provider (Chargily) is connected, in test mode, or not connected yet.',
      spec: 'docs/audit/2026-12-20-workflow-test/00-known-points.md §2 and §6 · docs/specs/03 PAY-02 (workspace toggle)',
    },
    async ({ browser, request, rec }) => {
      const shop = await aiShop(request);
      const a = shop.owner;
      const order = await mkOrder(request, a, shop.products[0]!.id);
      const page = await userPage(browser, a);
      try {
        await enableOnlinePayment(request, a, false);
        const off = await createLink(request, a, order.id);
        await openOrder(page, order.id);
        const btn = page.getByTestId('open-payment-link');
        rec.seen(`setting OFF — order page: button « Lien de paiement » ${(await btn.count()) ? `${(await btn.isDisabled()) ? 'greyed' : 'enabled'}, reason « ${(await btn.getAttribute('title')) ?? ''} »` : 'not shown'} · API: ${said(off)}`);
        await rec.shot(page, 'order-page-setting-off');
        await openScreen(page, '/fr/settings/workspace', '[data-testid="online-payment"]');
        const block = page.getByTestId('online-payment');
        const section = one(
          await block.evaluate((el) => {
            let n: HTMLElement | null = el as HTMLElement;
            for (let i = 0; i < 4 && n && !/Chargily \(CIB/.test(n.innerText.replace(n.querySelector('span')?.innerText ?? '', '')); i++) n = n.parentElement;
            return (n ?? (el as HTMLElement)).innerText;
          }),
        );
        rec.seen(`Paramètres › Espace de travail, block « Paiement en ligne » (off): ${section.slice(0, 420)}`);
        await rec.shot(page, 'settings-online-payment-off');
      } finally {
        await enableOnlinePayment(request, a, true);
      }
      const on = await createLink(request, a, order.id);
      const link = await waitLink(request, a, order.id, (l) => !!l?.url);
      await openScreen(page, '/fr/settings/workspace', '[data-testid="online-payment"]');
      rec.seen(`setting ON — the switch reads ${await page.getByTestId('online-payment').getByRole('switch').getAttribute('aria-checked', { timeout: 10_000 }).catch(() => '?')} · API: ${said(on)} · the link: ${link?.url ?? 'none'}`);
      await rec.shot(page, 'settings-online-payment-on');
      const gw = link?.url ? await gatewayPage(request, link.url) : null;
      rec.seen(`the payment page behind the link: ${gw ? gw.text.slice(0, 200) : 'none'}`);
      const help = await hit(request, a, 'GET', '/dev/billing/help');
      rec.seen(`payment driver of this server: ${JSON.stringify(help.data?.driver ?? null)}`);
      await openBilling(page);
      const billing = await mainText(page, 1500);
      const mentions = billing.match(/[^.·|]*Chargily[^.·|]*/g) ?? [];
      rec.seen(`Plan & facturation, sentences naming the provider: ${mentions.length ? mentions.map((m) => `« ${one(m)} »`).slice(0, 4).join(' ; ') : 'none'}`);
      await rec.shot(page, 'billing-provider-mention');
      rec.note('Read with the result: nothing on these screens says whether a real Chargily merchant account is connected, in test mode, or missing — the switch « Paiement en ligne » can be turned on whatever the state of the provider. On this test server the links open the simulated payment page; what a link opens online without the merchant account cannot be reached here.');
    },
  );

  wfCase(
    {
      id: 'BIL-038', area: 'billing', kind: 'workflow', title: 'A new link replaces the first one, then the customer pays the FIRST link: the payment must not be lost',
      point: '00-known-points §2 « Online payment » — one active link per order',
      factors: { order: 'manual order « Nouvelle », nothing paid', action: 'create a link, generate a new one, the customer pays the first one', payment: 'paid on the replaced link', follows: 'the old payment page, the order, the cash journal, the notifications' },
      steps: ['Create a payment link for the order', 'Create a new link for the same order (the first one is replaced)', 'Open the first link: is the payment page still open?', 'Pay on the first link', 'Read the order, its link, the cash journal, the notifications'],
      expected:
        'One link is active per order: making a new link invalidates the previous one. So the first link can no longer take the customer\'s money for nothing: either its payment page refuses the payment, or the payment received is recorded on the order (or at least reported to the shop). Money taken while the order stays « non payée » and nobody is told must not happen.',
      spec: 'docs/specs/04-business-rules.md §6 Online payment (« one active per order (regenerate invalidates) »; « mismatch ⇒ flagged, not paid ») · 03 PAY-02',
    },
    async ({ browser, request, rec }) => {
      const shop = await aiShop(request);
      const a = shop.owner;
      await enableOnlinePayment(request, a);
      const order = await mkOrder(request, a, shop.products[0]!.id);
      await createLink(request, a, order.id);
      const first = await waitLink(request, a, order.id, (l) => l.status === 'pending' && !!l.url);
      await createLink(request, a, order.id);
      const second = await waitLink(request, a, order.id, (l) => l.status === 'pending' && !!l.url && l.id !== first.id);
      const oldPage = await gatewayPage(request, first.url!);
      rec.seen(`first link ${first.url!.split('/').pop()}, replaced by ${second.url!.split('/').pop()} · the first payment page still answers ${oldPage.status}: ${oldPage.text.slice(0, 130)}`);
      const paidOld = await decide(request, a, first.url!, 'paid');
      await wait(5_000);
      const after = await orderOf(request, a, order.id);
      const cash = await cashOf(request, a, order.number);
      const notifs = (await notifsOf(request, a)).filter((n) => n.title.includes(order.number));
      rec.seen(`paying on the replaced link: the gateway answers ${paidOld.status} (${paidOld.data?.status}) · ${payText(after)} · latest link: ${(await waitLink(request, a, order.id)).status} · cash journal: ${cashText(cash)}`);
      rec.seen(`in the app: ${notifText(notifs)}`);
      const page = await userPage(browser, a);
      await openOrder(page, order.id);
      rec.seen(`order page, payment block: ${await textOf(page, '[data-testid="payment-block"]', 220)}`);
      await rec.shot(page, 'order-after-old-link-paid');
      rec.note('The test gateway mirrors Chargily, where a checkout stays open for its 15 minutes unless it is closed there: the application only marks the first link « expiré » on its own side. To decide before the real Chargily account is used: close the old checkout at the provider when a new link is made, or attach / report a payment received on it.');
      const taken = paidOld.status < 300 && paidOld.data?.status === 'paid';
      const lost = taken && after.amountPaid === 0 && cash.length === 0 && notifs.length === 0;
      expect(lost, 'the replaced link took a payment while the order stays unpaid, with no cash entry and no notification').toBe(false);
    },
  );

  wfCase(
    {
      id: 'BIL-039', area: 'billing', kind: 'workflow', title: 'Unpaid-invoice reminder: the amount is written like every amount of the application (« 1 900 DA »)',
      factors: { start: 'Starter monthly, renewal not paid', action: 'reminder of the due day (J0)', payment: 'none', follows: 'title of the reminder in the app (Notifications) and subject of the e-mail' },
      steps: ['Starter shop on the day its period ends (J0)', 'Read the reminder in the app and the e-mail sent to the owner', 'Open Notifications'],
      expected: 'The reminder is titled « Facture <number> impayée — 1 900 DA » in the app and in the e-mail: the amount is written with a space between the thousands, as on the invoice, in the banner and on every screen.',
      spec: 'docs/specs/04-business-rules.md §14 Dunning (J0: `invoice.unpaid` by e-mail + in-app) · project rule « Time & money »: integer DZD, written `12 500 DA`',
    },
    async ({ browser, request, rec }) => {
      const shop = await paidShop(request, 'starter');
      const a = shop.owner;
      const t0 = Date.now();
      await devSubscription(request, a, 'dunning', { stage: 'd0' });
      const sub = await until(() => subOf(request, a), (x) => x.status === 'dunning', { timeoutMs: 20_000 });
      const mail = await waitMail(a.email, t0, /invoice_unpaid/);
      const notif = (await notifsOf(request, a)).find((n) => n.type === 'invoice_unpaid' && Date.parse(n.createdAt) >= t0 - 2_000);
      rec.seen(`invoice: ${sub.unpaidInvoice?.number} ${da(sub.unpaidInvoice?.remaining ?? 0)}`);
      rec.seen(`in the app: « ${notif?.title ?? 'no reminder'} » · e-mail subject: « ${mail.found?.subject ?? 'no e-mail'} »`);
      const page = await userPage(browser, a);
      await openScreen(page, '/fr/notifications', 'main');
      const shown = await until(() => mainText(page, 1200), (t) => /impayée/.test(t), { timeoutMs: 20_000 });
      rec.seen(`Notifications screen: ${(/[^·|]{0,40}Facture [^·|]{0,60}impayée[^·|]{0,30}/.exec(shown)?.[0] ?? shown.slice(0, 200)).trim()}`);
      await rec.shot(page, 'notifications-unpaid-invoice');
      // the shop is left clean: the invoice is paid through the fake gateway
      if (sub.unpaidInvoice) {
        const pay = await hit<{ checkoutUrl: string }>(request, a, 'POST', `/billing/invoices/${sub.unpaidInvoice.id}/pay`, {});
        if (pay.data?.checkoutUrl) await decide(request, a, pay.data.checkoutUrl, 'paid');
        await until(() => subOf(request, a), (x) => x.status === 'active', { timeoutMs: 20_000 });
      }
      const title = `Facture ${sub.unpaidInvoice?.number} impayée — 1 900 DA`;
      const norm = (t: string | undefined) => (t ?? '').replace(/[  ]/g, ' ');
      expect(norm(notif?.title), 'title of the reminder in the app').toBe(title);
      expect(norm(mail.found?.subject), 'subject of the e-mail').toBe(title);
    },
  );
});
