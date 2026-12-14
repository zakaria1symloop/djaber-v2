// QA 13/12 (super admin, subscriptions & plans): what the platform does to a subscription is told to its Owner, closes the credits it
// replaces, shows on the shop's Plan & billing, and the lists of the billing desk answer for the shop and the dates they show.
import { randomUUID } from 'node:crypto';
import { rawPrisma as db } from '@djaber/db';
import { NOTIFICATION_VARIANTS, renderNotification } from '../../src/modules/notifications/notification.catalog';
import { asOwner, asPlatform } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { forbidNetwork } from '../support/m3';
import { drainAll } from '../support/m10-ops';
import { currentSubOf, DAY, makePaid, makeTrial, planId, runDunning, runExpiry } from '../support/m9';

let app: TestApp;
let net: ReturnType<typeof forbidNetwork>;
const createdPlans: string[] = [];
beforeAll(async () => {
  app = await createTestApp();
  net = forbidNetwork();
});
afterAll(async () => {
  await db.subscription.deleteMany({ where: { plan: { slug: { in: createdPlans } } } });
  await db.planVersion.deleteMany({ where: { plan: { slug: { in: createdPlans } } } });
  await db.plan.deleteMany({ where: { slug: { in: createdPlans } } });
  net.restore();
  await app.close();
});

const REASON = 'QA 13/12 bureau des abonnements';
const frDay = (d: Date) => new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10).split('-').reverse().join('/');
/** What the Owner reads (French), oldest first. */
const told = async (workspaceId: string) =>
  (await db.outbox.findMany({ where: { workspaceId, topic: 'notification' }, orderBy: { createdAt: 'asc' } }))
    .map((r) => r.payload as { type: string; data: Record<string, unknown> })
    .filter((p) => p.type.startsWith('subscription_'))
    .map((p) => ({ type: p.type, data: p.data, ...renderNotification(p.type, p.data, 'fr', (t, k) => { throw new Error(`${t}: ${k} missing`); }) }));
const ledger = (workspaceId: string) => db.creditLedger.findMany({ where: { workspaceId, bucket: 'plan' }, orderBy: { createdAt: 'asc' } });
const planBody = (slug: string) => (createdPlans.push(slug), { slug, name: { fr: `Offre ${slug}`, ar: 'عرض', en: `Offer ${slug}` }, priceMonthly: 1000, priceYearly: 10000, maxPages: 2, maxAgents: 2, maxProducts: 50, maxConversationsPerMonth: 500, maxMembers: 2, monthlyCredits: 80, features: [] });
const lastAudit = (action: string, entityId: string) => db.auditLog.findFirst({ where: { action, entityId }, orderBy: { at: 'desc' } });

describe('the Owner is told', () => {
  it('2.3 « Cancel at period end »: in-app and by e-mail, with the plan and the date; the row says the end, not a payment', async () => {
    const fin = await asPlatform(app, 'finance');
    const owner = await asOwner(app);
    const s = await makePaid(app, owner.workspaceId, 'starter');
    const row = (await fin.post(`/admin/subscriptions/${s.id}/cancel`, { reason: REASON }).expect(200)).body.data;
    expect(row).toMatchObject({ cancelAtPeriodEnd: true, nextPlan: null, nextCycle: null });
    const [n] = await told(owner.workspaceId);
    expect(n!.title).toContain('Starter');
    expect(n!.title).toContain(frDay(s.currentPeriodEnd));
    expect(n!.body).toContain('gratuit');
    await drainAll(app, ['notification']);
    expect(await db.notification.count({ where: { workspaceId: owner.workspaceId, type: 'subscription_trial_extended' } })).toBe(1);
  });

  it('2.4 « Cancel now »: says the platform stopped the plan, never « expired »', async () => {
    const fin = await asPlatform(app, 'finance');
    const owner = await asOwner(app);
    const s = await makePaid(app, owner.workspaceId, 'starter');
    await fin.post(`/admin/subscriptions/${s.id}/cancel-now`, { reason: REASON }).expect(200);
    const all = await told(owner.workspaceId);
    expect(all).toHaveLength(1);
    expect(all[0]!.title).toContain('Starter');
    expect(all[0]!.title.toLowerCase()).not.toContain('expir');
    expect(all[0]!.body).toContain('remboursement');
    // a trial or a paid plan that really ends keeps its own text
    const other = await asOwner(app);
    await makeTrial(app, other.workspaceId, new Date(Date.now() - 3_600_000));
    await runExpiry(app);
    expect((await told(other.workspaceId)).at(-1)!.title.toLowerCase()).toContain('expir');
  });

  it('2.5 / Q1 the price and the cycle changed by the platform: told, shown on Plan & billing; nothing changed ⇒ nothing written', async () => {
    const fin = await asPlatform(app, 'finance');
    const owner = await asOwner(app);
    const s = await makePaid(app, owner.workspaceId, 'starter');
    const patch = (body: object) => fin.patch(`/admin/subscriptions/${s.id}`, { ...body, reason: REASON });
    // the form as it opens: no change, no audit row, nobody told
    await patch({ appliedPrice: 1900, cycle: 'monthly' }).expect(200);
    expect(await lastAudit('subscription.update', s.id)).toBeNull();
    expect(await told(owner.workspaceId)).toHaveLength(0);
    expect((await patch({ appliedPrice: 1500, cycle: 'monthly' }).expect(200)).body.data).toMatchObject({ appliedPrice: 1500, nextAmount: 1500, nextCycle: null });
    const price = (await told(owner.workspaceId)).at(-1)!;
    expect(`${price.title} ${price.body}`.replace(/\s/g, ' ')).toContain('1 500 DA');
    expect(price.title + price.body).toContain(frDay(s.currentPeriodEnd));
    let dto = (await owner.get('/billing/subscription').expect(200)).body.data;
    expect(dto).toMatchObject({ nextPlan: null, nextPayment: { amount: 1500, cycle: 'monthly', at: s.currentPeriodEnd.toISOString() } });
    // the booked cycle brings the list price back (04 « Price of a renewal »)
    expect((await patch({ appliedPrice: 1500, cycle: 'yearly' }).expect(200)).body.data).toMatchObject({ cycle: 'monthly', nextCycle: 'yearly', nextAmount: 19000 });
    const cycle = (await told(owner.workspaceId)).at(-1)!;
    expect(`${cycle.title} ${cycle.body}`.replace(/\s/g, ' ')).toContain('19 000 DA');
    expect(cycle.title).toContain('annuel');
    dto = (await owner.get('/billing/subscription').expect(200)).body.data;
    expect(dto).toMatchObject({ nextPlan: { slug: 'starter', cycle: 'yearly' }, nextPayment: { amount: 19000, cycle: 'yearly' } });
    // Q4: the Owner keeps the plan as it is; the audit names what was removed
    await owner.post('/billing/cancel/undo').expect(200);
    expect(await currentSubOf(owner.workspaceId)).toMatchObject({ nextPlanId: null, nextBillingCycle: null });
    const undo = await db.auditLog.findFirstOrThrow({ where: { workspaceId: owner.workspaceId, action: 'subscription.change_undone' } });
    expect(undo.before).toMatchObject({ nextPlanSlug: 'starter', nextCycle: 'yearly' });
    // the booked cycle set back to the running one is no booking any more
    await patch({ cycle: 'yearly' }).expect(200);
    expect((await patch({ cycle: 'monthly' }).expect(200)).body.data).toMatchObject({ nextCycle: null });
    expect((await currentSubOf(owner.workspaceId)).nextBillingCycle).toBeNull();
  });

  it('Q4 a plan booked by the platform and removed by the Owner: `change_undone` with the plan; a cancellation stays `cancel_undone`', async () => {
    const sa = await asPlatform(app);
    const owner = await asOwner(app);
    await makePaid(app, owner.workspaceId, 'starter');
    const pro = await planId('pro');
    await sa.post(`/admin/workspaces/${owner.workspaceId}/plan`, { planId: pro, cycle: 'monthly', when: 'next_period', reason: REASON }).expect(200);
    const s = await currentSubOf(owner.workspaceId);
    expect((await sa.get(`/admin/workspaces/${owner.workspaceId}/subscription`).expect(200)).body.data).toMatchObject({ plan: { slug: 'starter' }, nextPlan: { slug: 'pro' }, nextAmount: 4900 });
    await owner.post('/billing/cancel/undo').expect(200);
    expect((await db.auditLog.findFirstOrThrow({ where: { workspaceId: owner.workspaceId, action: 'subscription.change_undone' } })).before).toMatchObject({ nextPlanSlug: 'pro', nextCycle: 'monthly' });
    await sa.post(`/admin/subscriptions/${s.id}/cancel`, { reason: REASON }).expect(200);
    await owner.post('/billing/cancel/undo').expect(200);
    expect(await db.auditLog.count({ where: { workspaceId: owner.workspaceId, action: 'subscription.cancel_undone' } })).toBe(1);
  });

  it('« Create a subscription » tells the Owner', async () => {
    const fin = await asPlatform(app, 'finance');
    const owner = await asOwner(app, 'free');
    const today = new Date(Date.now() + 3_600_000).toISOString().slice(0, 10);
    const row = (await fin.post('/admin/subscriptions', { workspaceId: owner.workspaceId, planId: await planId('starter'), cycle: 'monthly', startsAt: today, reason: REASON }).expect(201)).body.data;
    const [n] = await told(owner.workspaceId);
    expect(n!.title).toContain('Starter');
    expect(n!.body).toContain(frDay(new Date(row.currentPeriodEnd)));
    // Q5: no invoice is made for a period the platform starts, and the text says so
    expect(n!.body).toContain('facture');
    expect(await db.invoice.count({ where: { workspaceId: owner.workspaceId } })).toBe(0);
  });

  it('D4 a plan price change: each subscriber reads the new price and the day it applies to them — never « Votre plan expire »', async () => {
    const sa = await asPlatform(app);
    const slug = `n-${randomUUID().slice(0, 6)}`;
    const plan = (await sa.post('/admin/plans', planBody(slug)).expect(201)).body.data;
    const owner = await asOwner(app);
    const end = new Date(Date.now() + 31 * DAY);
    const s = await makePaid(app, owner.workspaceId, slug, 'monthly', end);
    const leaving = await asOwner(app);
    const gone = await makePaid(app, leaving.workspaceId, slug, 'monthly', new Date(Date.now() + 12 * DAY));
    await db.subscription.update({ where: { id: gone.id }, data: { cancelAtPeriodEnd: true } });
    const yearly = await asOwner(app);
    await makePaid(app, yearly.workspaceId, slug, 'yearly', new Date(Date.now() + 200 * DAY));
    // J−7 passed: the renewal invoice exists and follows the new price; an overdue one keeps its amount, its shop is told nothing
    const soon = await asOwner(app);
    const s3 = await makePaid(app, soon.workspaceId, slug, 'monthly', new Date(Date.now() + 3 * DAY));
    const late = await asOwner(app);
    await makePaid(app, late.workspaceId, slug, 'monthly', new Date(Date.now() - DAY));
    await runDunning(app);
    const open = (workspaceId: string) => db.invoice.findFirstOrThrow({ where: { workspaceId, kind: 'subscription' } });
    expect([(await open(soon.workspaceId)).status, (await open(late.workspaceId)).status]).toEqual(['upcoming', 'unpaid']);
    // the box: the first renewal concerned, not « today + 30 days »
    const dry = (await sa.patch(`/admin/plans/${plan.id}`, { priceMonthly: 1200, dryRun: true }).expect(200)).body.data;
    expect(dry.impact.priceChangeAt).toBe(s3.currentPeriodEnd.toISOString());
    await sa.patch(`/admin/plans/${plan.id}`, { priceMonthly: 1200, reason: REASON }).expect(200);
    const all = await told(owner.workspaceId);
    expect(all).toHaveLength(1);
    expect(`${all[0]!.title} ${all[0]!.body}`.replace(/\s/g, ' ')).toContain('1 200 DA');
    expect(all[0]!.title + all[0]!.body).toContain(frDay(s.currentPeriodEnd));
    expect(all[0]!.title.toLowerCase()).not.toContain('expire');
    expect([(await open(soon.workspaceId)).amount, (await open(late.workspaceId)).amount]).toEqual([1200, 1000]);
    expect((await told(soon.workspaceId)).at(-1)!.title.replace(/\s/g, ' ')).toContain('1 200 DA');
    expect((await told(late.workspaceId)).filter((x) => x.type === 'subscription_trial_extended')).toHaveLength(0);
    // a plan that ends at its term, or a cycle whose price did not move, reads nothing
    expect(await told(leaving.workspaceId)).toHaveLength(0);
    expect(await told(yearly.workspaceId)).toHaveLength(0);
    expect(await currentSubOf(owner.workspaceId)).toMatchObject({ appliedPrice: 1000 });
  });

  it('every text of a changed subscription exists in the three languages', () => {
    for (const type of ['subscription_trial_extended', 'subscription_expired'] as const)
      for (const v of NOTIFICATION_VARIANTS[type] ?? [])
        for (const locale of ['fr', 'ar', 'en'] as const) {
          const r = renderNotification(type, v.example!, locale, (t, k) => { throw new Error(`${t}.${v.suffix}: ${k} missing`); });
          expect({ v: v.suffix, locale, title: r.title.length > 5, braces: /[{}]/.test(r.title + r.body) }).toEqual({ v: v.suffix, locale, title: true, braces: false });
        }
  });
});

describe('the credits of a plan the platform replaces', () => {
  it('2.4 « Cancel now » and « Create a subscription »: one line closes what was left, then the new plan opens', async () => {
    const fin = await asPlatform(app, 'finance');
    const owner = await asOwner(app);
    const s = await makePaid(app, owner.workspaceId, 'starter');
    await owner.get('/credits').expect(200); // opens the period
    const starter = await db.plan.findUniqueOrThrow({ where: { slug: 'starter' } });
    const free = await db.plan.findUniqueOrThrow({ where: { slug: 'free' } });
    await fin.post(`/admin/subscriptions/${s.id}/cancel-now`, { reason: REASON }).expect(200);
    let rows = await ledger(owner.workspaceId);
    expect(rows.filter((r) => r.reason === 'plan_change:starter')).toEqual([expect.objectContaining({ credits: -starter.monthlyCredits, action: 'adjustment' })]);
    expect((await owner.get('/credits').expect(200)).body.data.plan).toMatchObject({ remaining: free.monthlyCredits });
    const today = new Date(Date.now() + 3_600_000).toISOString().slice(0, 10);
    await fin.post('/admin/subscriptions', { workspaceId: owner.workspaceId, planId: starter.id, cycle: 'monthly', startsAt: today, reason: REASON }).expect(201);
    rows = await ledger(owner.workspaceId);
    expect(rows.filter((r) => r.reason === 'plan_change:free')).toEqual([expect.objectContaining({ credits: -free.monthlyCredits })]);
    expect((await owner.get('/credits').expect(200)).body.data.plan).toMatchObject({ remaining: starter.monthlyCredits });
  });

  it('D5 « Migrate subscribers » › Immediately: the old credits closed, the new plan’s opened, the paid period kept; twice works', async () => {
    const sa = await asPlatform(app);
    const slug = `m-${randomUUID().slice(0, 6)}`;
    const plan = (await sa.post('/admin/plans', planBody(slug)).expect(201)).body.data;
    const owner = await asOwner(app);
    const s = await makePaid(app, owner.workspaceId, slug);
    await owner.get('/credits').expect(200);
    const pro = await db.plan.findUniqueOrThrow({ where: { slug: 'pro' } });
    await sa.post(`/admin/plans/${plan.id}/migrate`, { toPlanId: pro.id, when: 'now', reason: REASON }).expect(200);
    const after = await currentSubOf(owner.workspaceId);
    expect(after).toMatchObject({ id: s.id, plan: { slug: 'pro' }, currentPeriodEnd: s.currentPeriodEnd, appliedPrice: 4900 });
    expect((await owner.get('/credits').expect(200)).body.data.plan).toMatchObject({ remaining: pro.monthlyCredits });
    let rows = (await ledger(owner.workspaceId)).slice(-2);
    expect(rows.map((r) => [r.reason, r.credits])).toEqual([[`plan_change:${slug}`, -80], ['planStart', pro.monthlyCredits]]);
    expect(rows[1]!.balanceAfter).toBe(pro.monthlyCredits);
    // back and forth on the same subscription: each change has its own two lines
    await sa.post(`/admin/plans/${pro.id}/migrate`, { toPlanId: plan.id, when: 'now', reason: REASON }).expect(200);
    rows = (await ledger(owner.workspaceId)).slice(-2);
    expect(rows.map((r) => [r.reason, r.credits])).toEqual([['plan_change:pro', -pro.monthlyCredits], ['planStart', 80]]);
    expect((await owner.get('/credits').expect(200)).body.data.plan).toMatchObject({ remaining: 80 });
  });

  it('« Change plan » to Free at the next period: the plan ends at its term — no invoice of 0 DA, no reminder to pay', async () => {
    const sa = await asPlatform(app);
    const owner = await asOwner(app);
    await makePaid(app, owner.workspaceId, 'starter', 'monthly', new Date(Date.now() + 5 * DAY));
    await sa.post(`/admin/workspaces/${owner.workspaceId}/plan`, { planId: await planId('free'), cycle: 'monthly', when: 'next_period', reason: REASON }).expect(200);
    expect(await currentSubOf(owner.workspaceId)).toMatchObject({ cancelAtPeriodEnd: true, nextPlanId: null });
    await runDunning(app);
    expect(await db.invoice.count({ where: { workspaceId: owner.workspaceId } })).toBe(0);
    expect((await told(owner.workspaceId)).at(-1)!.title).toContain('Starter');
  });

  it('2.9 the current plan in the other cycle: only the cycle is booked', async () => {
    const sa = await asPlatform(app);
    const owner = await asOwner(app);
    const s = await makePaid(app, owner.workspaceId, 'starter');
    await sa.post(`/admin/workspaces/${owner.workspaceId}/plan`, { planId: s.planId, cycle: 'yearly', when: 'next_period', reason: REASON }).expect(200);
    expect(await currentSubOf(owner.workspaceId)).toMatchObject({ nextPlanId: null, nextBillingCycle: 'yearly' });
    expect((await told(owner.workspaceId)).at(-1)!.title).toContain('annuel');
  });
});

describe('the lists of the billing desk', () => {
  it('2.8 « Plan › Free » lists the Free shops; a State never adds them; « Within 7 days » counts the renewals of the card', async () => {
    const fin = await asPlatform(app, 'finance');
    const tag = `Desk${randomUUID().slice(0, 6)}`;
    const [free, paid, trial, leaving] = await Promise.all([asOwner(app, 'free'), asOwner(app), asOwner(app), asOwner(app)]);
    for (const [i, o] of [free, paid, trial, leaving].entries()) await db.workspace.update({ where: { id: o!.workspaceId }, data: { name: `${tag} ${i}` } });
    const soon = new Date(Date.now() + 3 * DAY);
    await makePaid(app, paid!.workspaceId, 'starter', 'monthly', soon);
    await makeTrial(app, trial!.workspaceId, soon);
    const l = await makePaid(app, leaving!.workspaceId, 'starter', 'monthly', soon);
    await db.subscription.update({ where: { id: l.id }, data: { cancelAtPeriodEnd: true } });
    const ids = async (q: string) => (await fin.get(`/admin/subscriptions?q=${tag}&${q}`).expect(200)).body.data.map((x: any) => x.workspace.name.slice(-1)).sort();
    expect(await ids('')).toEqual(['1', '2', '3']);
    expect(await ids('planSlug=free')).toEqual(['0']);
    expect(await ids('planSlug=free,starter')).toEqual(['0', '1', '3']);
    expect(await ids('status=active')).toEqual(['1', '3']);
    expect(await ids('planSlug=free&status=active')).toEqual(['0']);
    expect(await ids('renewal=lt7d')).toEqual(['1']);
    // the card and the filter: the same shops, the amount the renewals will really cost
    const before = (await fin.get('/admin/subscriptions').expect(200)).body.meta.kpis.renewals7d;
    expect(before.count).toBe((await fin.get('/admin/subscriptions?renewal=lt7d').expect(200)).body.meta.total);
    const p = await currentSubOf(paid!.workspaceId);
    await fin.post(`/admin/subscriptions/${p.id}/discount`, { kind: 'percent', value: 10, periods: 1, reason: REASON }).expect(200);
    expect((await fin.get('/admin/subscriptions').expect(200)).body.meta.kpis.renewals7d).toEqual({ count: before.count, amount: before.amount - 190 });
  });

  it('2.10 / 2.11 the payment that settles an invoice keeps its method; the period is the payment date; owner and invoice number are found', async () => {
    const fin = await asPlatform(app, 'finance');
    const owner = await asOwner(app);
    const s = await makePaid(app, owner.workspaceId, 'starter');
    const number = `Q-${randomUUID().slice(0, 8)}`;
    const inv = await db.invoice.create({ data: { workspaceId: owner.workspaceId, number, kind: 'subscription', status: 'unpaid', amount: 1900, lines: [], subscriptionId: s.id } });
    const paidAt = new Date(Date.now() - 40 * DAY).toISOString().slice(0, 10);
    const today = new Date(Date.now() + 3_600_000).toISOString().slice(0, 10);
    expect((await fin.post(`/admin/invoices/${inv.id}/mark-paid`, { method: 'manual_transfer', amount: 1901, reference: number, paidAt, reason: REASON }).expect(422)).body.error).toMatchObject({ params: { max: 1900 } });
    await fin.post(`/admin/invoices/${inv.id}/mark-paid`, { method: 'manual_transfer', amount: 1900, reference: number, paidAt, reason: REASON }).expect(200);
    const rows = async (q: string) => (await fin.get(`/admin/payments?q=${encodeURIComponent(number)}&${q}`).expect(200)).body.data;
    expect(await rows('')).toEqual([expect.objectContaining({ method: 'manual_transfer', invoice: { id: inv.id, number } })]);
    expect(await rows(`from=${paidAt}&to=${paidAt}`)).toHaveLength(1);
    expect(await rows(`from=${today}&to=${today}`)).toHaveLength(0);
    // a row of before 14/12 holds no method of its own: the invoice's is shown
    await db.billingPayment.updateMany({ where: { invoiceId: inv.id }, data: { raw: {} } });
    expect((await rows(''))[0]).toMatchObject({ method: 'manual_transfer' });
    const email = encodeURIComponent((await db.workspace.findUniqueOrThrow({ where: { id: owner.workspaceId }, include: { owner: true } })).owner!.email);
    for (const path of ['invoices', 'payments']) expect((await fin.get(`/admin/${path}?q=${email}`).expect(200)).body.data.map((x: any) => x.workspace.id)).toEqual([owner.workspaceId]);
    expect((await fin.get(`/admin/payments?q=${number}`).expect(200)).body.data).toHaveLength(1);
    await fin.get(`/admin/credit-packs/purchases?q=${email}`).expect(200);
  });
});

describe('plans: archive, restore, delete', () => {
  it('a reason for each, written to the audit; the audit still names a deleted plan', async () => {
    const sa = await asPlatform(app);
    const slug = `a-${randomUUID().slice(0, 6)}`;
    const plan = (await sa.post('/admin/plans', planBody(slug)).expect(201)).body.data;
    for (const a of ['archive', 'restore']) {
      expect((await sa.post(`/admin/plans/${plan.id}/${a}`, {}).expect(422)).body.error.code).toBe('ADMIN_REASON_REQUIRED');
      await sa.post(`/admin/plans/${plan.id}/${a}`, { reason: REASON }).expect(200);
      expect((await lastAudit(`plan.${a}`, plan.id))!.reason).toBe(REASON);
    }
    expect((await sa.delete(`/admin/plans/${plan.id}`).expect(422)).body.error.code).toBe('ADMIN_REASON_REQUIRED');
    await sa.delete(`/admin/plans/${plan.id}`).send({ reason: REASON }).expect(204);
    const rows = (await sa.get('/admin/audit-logs?entity=Plan&pageSize=100').expect(200)).body.data.filter((r: any) => r.target.id === plan.id);
    expect(rows).toHaveLength(4);
    for (const r of rows) expect(r.target.label).toContain(`Offre ${slug}`);
    expect(rows.find((r: any) => r.action === 'plan.delete').reason).toBe(REASON);
  });
});
