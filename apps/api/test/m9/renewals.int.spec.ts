// Faults predicted 02/12 around renewals: a cancellation taken back after J−7, a plan changed while the renewal invoice is out, an extension
// of a shop in dunning, a manual price, a code used twice per shop, seats freed by a removed member.
import { rawPrisma as db } from '@djaber/db';
import { renderNotification } from '../../src/modules/notifications/notification.catalog';
import { asOperator, asOwner, asPlatform, createUser } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { forbidNetwork } from '../support/m3';
import { currentSubOf, DAY, idem, invalidate, makePaid, payFake, planId, runDunning } from '../support/m9';

let app: TestApp;
let net: ReturnType<typeof forbidNetwork>;
beforeAll(async () => {
  app = await createTestApp();
  net = forbidNetwork();
});
afterAll(async () => {
  net.restore();
  await app.close();
});

const REASON = 'test renouvellement 02/12';
const open = (workspaceId: string) => db.invoice.findMany({ where: { workspaceId, kind: 'subscription', status: { in: ['upcoming', 'unpaid'] } } });

it('cancelled then taken back after J−7: a new renewal invoice is issued, the shop is billed (dunning at the end)', async () => {
  const owner = await asOwner(app);
  const end = new Date(Date.now() + 6 * DAY);
  await makePaid(app, owner.workspaceId, 'starter', 'monthly', end);
  await runDunning(app);
  await owner.post('/billing/cancel', {}).expect(200);
  expect(await open(owner.workspaceId)).toHaveLength(0);
  await owner.post('/billing/cancel/undo').expect(200);
  await runDunning(app);
  const inv = await open(owner.workspaceId);
  expect(inv).toHaveLength(1);
  expect(inv[0]).toMatchObject({ status: 'upcoming', amount: 1900 });
  await runDunning(app, new Date(end.getTime() + 3600_000));
  expect(await currentSubOf(owner.workspaceId)).toMatchObject({ status: 'dunning', dunningStage: 'd0' });
});

it('an upgrade while the renewal invoice is out rewrites it; a cycle change voids it', async () => {
  const owner = await asOwner(app);
  await makePaid(app, owner.workspaceId, 'starter', 'monthly', new Date(Date.now() + 5 * DAY));
  await runDunning(app);
  const pro = await planId('pro');
  const up = (await owner.post('/billing/checkout', { planId: pro, cycle: 'monthly' }).set(idem()).expect(200)).body.data;
  expect(up.preview.mode).toBe('upgrade');
  await payFake(app, up.checkoutUrl, 'paid');
  const [inv] = await open(owner.workspaceId);
  expect(inv).toMatchObject({ status: 'upcoming', amount: 4900 });
  expect((inv!.lines as { planId?: string }[])[0]!.planId).toBe(pro);
  const year = (await owner.post('/billing/checkout', { planId: pro, cycle: 'yearly' }).set(idem()).expect(200)).body.data;
  await payFake(app, year.checkoutUrl, 'paid');
  expect(await open(owner.workspaceId)).toHaveLength(0);
  expect(await currentSubOf(owner.workspaceId)).toMatchObject({ billingCycle: 'yearly', plan: { slug: 'pro' } });
});

it('extended while in dunning (both admin ways): active again, the invoice due at the new end, the reminders start again, the Owner told', async () => {
  const fin = await asPlatform(app);
  for (const way of ['workspace', 'subscription'] as const) {
    const owner = await asOwner(app);
    const end = new Date(Date.now() - 3600_000);
    await makePaid(app, owner.workspaceId, 'starter', 'monthly', new Date(Date.now() + 2 * DAY));
    await runDunning(app);
    const s = await currentSubOf(owner.workspaceId);
    await db.subscription.update({ where: { id: s.id }, data: { currentPeriodEnd: end } });
    await runDunning(app);
    expect((await currentSubOf(owner.workspaceId)).status).toBe('dunning');
    if (way === 'workspace') await fin.post(`/admin/workspaces/${owner.workspaceId}/extend`, { days: 30, reason: REASON }).expect(200);
    else await fin.patch(`/admin/subscriptions/${s.id}`, { extendDays: 30, reason: REASON }).expect(200);
    const after = await currentSubOf(owner.workspaceId);
    expect(after).toMatchObject({ status: 'active', dunningStage: null });
    expect(await open(owner.workspaceId)).toEqual([expect.objectContaining({ status: 'upcoming', dueAt: after.currentPeriodEnd })]);
    expect(await db.outbox.count({ where: { workspaceId: owner.workspaceId, topic: 'notification', key: { startsWith: 'subscription_trial_extended:' } } })).toBe(1);
    await runDunning(app, new Date(after.currentPeriodEnd.getTime() - 6 * DAY));
    expect(await currentSubOf(owner.workspaceId)).toMatchObject({ dunningStage: 'd_minus_7' });
    expect(await open(owner.workspaceId)).toHaveLength(1);
  }
});

it('a price set by hand is what the renewal costs, and what the admin reads as next payment; « Modifier » offered', async () => {
  const owner = await asOwner(app);
  const fin = await asPlatform(app);
  await makePaid(app, owner.workspaceId, 'starter', 'monthly', new Date(Date.now() + 5 * DAY));
  const s = await currentSubOf(owner.workspaceId);
  const row = (await fin.patch(`/admin/subscriptions/${s.id}`, { appliedPrice: 1500, reason: REASON }).expect(200)).body.data;
  expect(row).toMatchObject({ appliedPrice: 1500, nextAmount: 1500 });
  expect(row.actions.map((a: { key: string }) => a.key)).toContain('edit');
  await runDunning(app);
  expect((await open(owner.workspaceId))[0]).toMatchObject({ amount: 1500 });
  expect((await owner.post('/billing/preview', { planId: s.planId, cycle: 'monthly' }).expect(200)).body.data).toMatchObject({ mode: 'renewal', amountNow: 1500 });
});

it('« Limite par boutique » 2: a credits code works twice, not three times', async () => {
  const owner = await asOwner(app);
  const admin = await createUser({ platformRole: 'super_admin' });
  const p = await db.promoCode.create({ data: { code: `TW${Date.now()}`, kind: 'credits', value: 10, perWorkspaceLimit: 2, createdById: admin.id } });
  for (const status of [200, 200, 409]) expect((await owner.post('/billing/promo/redeem', { code: p.code })).status).toBe(status);
  expect(await db.creditLedger.count({ where: { workspaceId: owner.workspaceId, reason: `promo:${p.code}` } })).toBe(2);
});

it('a member removed: the read-only one gets the seat, the monthly reports to the former member stop; an expired invitation is not sent again above the limit; every member counts in the usage', async () => {
  const owner = await asOwner(app);
  const first = await asOperator(app, owner.workspaceId);
  const second = await asOperator(app, owner.workspaceId);
  const sub = await currentSubOf(owner.workspaceId);
  const plan = await db.plan.findUniqueOrThrow({ where: { slug: 'starter' } });
  await db.subscription.update({ where: { id: sub.id }, data: { planId: plan.id } }); // 3 seats
  const third = await asOperator(app, owner.workspaceId);
  await db.membership.updateMany({ where: { workspaceId: owner.workspaceId, userId: third.userId }, data: { readOnly: true } });
  await invalidate(app, owner.workspaceId);
  expect((await owner.get('/billing/subscription').expect(200)).body.data.usage.members).toBe(4);
  const u = await db.user.findUniqueOrThrow({ where: { id: first.userId } });
  await db.reportSchedule.create({ data: { workspaceId: owner.workspaceId, reportKey: 'sales_by_period', email: u.email.toLowerCase(), createdById: owner.userId } });
  const inv = await db.invitation.create({ data: { workspaceId: owner.workspaceId, email: `x${Date.now()}@test.dz`, role: 'operator', tokenHash: `h${Date.now()}`, invitedById: owner.userId, expiresAt: new Date(Date.now() - DAY), lastSentAt: new Date(Date.now() - DAY) } });
  // 4 members for 3 seats: above the limit ⇒ PLAN_LIMIT_GRANDFATHERED (04 §14, 22/12); at the limit it is PLAN_LIMIT
  expect((await owner.post(`/workspace/invitations/${inv.id}/resend`)).body.error).toMatchObject({ code: 'PLAN_LIMIT_GRANDFATHERED', params: { resource: 'members', limit: 3, current: 4 } });
  const m = await db.membership.findFirstOrThrow({ where: { workspaceId: owner.workspaceId, userId: first.userId } });
  await owner.delete(`/workspace/members/${m.id}`).expect((r) => expect([200, 204]).toContain(r.status));
  expect((await db.membership.findFirstOrThrow({ where: { workspaceId: owner.workspaceId, userId: third.userId } })).readOnly).toBe(false);
  expect(await db.reportSchedule.count({ where: { workspaceId: owner.workspaceId } })).toBe(0);
  expect(second.userId).toBeTruthy();
});

it('tester S4: a member made read-only (then free) reads it; a cancelled deletion is announced, its date never raw', async () => {
  const owner = await asOwner(app);
  const fin = await asPlatform(app);
  const member = await asOperator(app, owner.workspaceId);
  const free = await planId('free');
  const starter = await planId('starter');
  const told = async () => (await db.outbox.findMany({ where: { workspaceId: owner.workspaceId, topic: 'notification', key: { startsWith: 'member_read_only:' } }, orderBy: { createdAt: 'asc' } })).map((o) => (o.payload as { data: { kind: string }; userIds: string[] }));
  await fin.post(`/admin/workspaces/${owner.workspaceId}/plan`, { planId: free, cycle: 'monthly', when: 'now', reason: REASON }).expect((r) => expect([200, 201]).toContain(r.status));
  await fin.post(`/admin/workspaces/${owner.workspaceId}/plan`, { planId: starter, cycle: 'monthly', when: 'now', reason: REASON }).expect((r) => expect([200, 201]).toContain(r.status));
  const rows = await told();
  expect(rows.map((r) => r.data.kind)).toEqual(['read_only', 'restored']);
  expect(rows[0]!.userIds).toEqual([member.userId]);
  await db.workspace.update({ where: { id: owner.workspaceId }, data: { status: 'deletion_scheduled', deletionScheduledAt: new Date(Date.now() + 30 * DAY) } });
  await invalidate(app, owner.workspaceId);
  await fin.delete(`/admin/workspaces/${owner.workspaceId}/schedule-deletion`).send({ reason: REASON }).expect((r) => expect([200, 201]).toContain(r.status));
  const c = await db.outbox.findFirstOrThrow({ where: { workspaceId: owner.workspaceId, topic: 'notification', key: { startsWith: 'workspace_deletion_cancelled:' } } });
  expect((c.payload as { data: { kind: string } }).data.kind).toBe('cancelled');
  expect(renderNotification('workspace_deletion_scheduled', { kind: 'cancelled', date: '2026-12-30' }, 'fr').title).toContain('annulée');
  expect(renderNotification('workspace_deletion_scheduled', { date: '2026-12-30' }, 'fr').title).toContain('30/12/2026');
});
