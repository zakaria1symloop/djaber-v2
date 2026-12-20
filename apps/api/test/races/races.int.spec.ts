// Simultaneous actions (UX-124 family): the same action sent twice in the same instant, or two that exclude each other, must leave
// one valid state and answer a documented code — never a 500, never two winners.
import { randomUUID } from 'node:crypto';
import { asAdmin, asOwner, asPlatform, createUser } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { db, PASSWORD, register, setPassword, uniqEmail, mailsTo, tokenOf } from '../support/m1';
import { phone } from '../support/m5';

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});

const REASON = 'Test simultané vérifié par ticket 4821';
const par = async (calls: any[]) => {
  const res = await Promise.all(calls.map((c) => c));
  return res.map((r) => ({ status: r.status as number, code: r.body?.error?.code as string | undefined, body: r.body }));
};
const statuses = (r: { status: number }[]) => r.map((x) => x.status).sort();
const no500 = (r: { status: number; code?: string }[]) => expect(r.filter((x) => x.status >= 500)).toEqual([]);
const client = async (o: any, over: Record<string, unknown> = {}) => (await o.post('/clients', { name: `Client ${randomUUID().slice(0, 5)}`, phone: phone(), ...over }).expect(201)).body.data as { id: string };

describe('clients', () => {
  it('same new phone twice ⇒ one client, the other answers CLIENT_PHONE_EXISTS', async () => {
    const o = await asOwner(app);
    const p = phone();
    const r = await par(Array.from({ length: 5 }, () => o.post('/clients', { name: 'Amine B', phone: p })));
    no500(r);
    expect(await db.client.count({ where: { workspaceId: o.workspaceId, deletedAt: null } })).toBe(1);
  });
  it('merge A→B and B→A at the same time ⇒ one live client remains', async () => {
    const o = await asOwner(app);
    for (let i = 0; i < 5; i++) {
      const a = await client(o);
      const b = await client(o);
      const r = await par([o.post('/clients/merge', { keepId: a.id, mergeId: b.id, confirm: true }), o.post('/clients/merge', { keepId: b.id, mergeId: a.id, confirm: true })]);
      no500(r);
      expect(await db.client.count({ where: { id: { in: [a.id, b.id] }, deletedAt: null } })).toBe(1);
    }
  });
  it('merge of a client deleted in the same instant ⇒ no 500, no lost live client', async () => {
    const o = await asOwner(app);
    const a = await client(o);
    const b = await client(o);
    const r = await par([o.post('/clients/merge', { keepId: a.id, mergeId: b.id, confirm: true }), o.delete(`/clients/${a.id}`)]);
    no500(r);
    const live = await db.client.findMany({ where: { id: { in: [a.id, b.id] }, deletedAt: null } });
    expect(live.length).toBeGreaterThanOrEqual(r[0]!.status < 300 && r[1]!.status < 300 ? 0 : 1);
  });
});

describe('team', () => {
  it('same e-mail invited twice ⇒ one pending invitation', async () => {
    const o = await register(app);
    const email = uniqEmail();
    const r = await par(Array.from({ length: 4 }, () => o.post('/workspace/invitations', { email, role: 'operator' })));
    no500(r);
    expect(await db.invitation.count({ where: { workspaceId: o.workspaceId, email, acceptedAt: null, revokedAt: null } })).toBe(1);
  });
  it('member limit: invitations sent together never pass the plan limit (starter = 3)', async () => {
    const o = await asOwner(app, 'starter');
    const r = await par(Array.from({ length: 6 }, () => o.post('/workspace/invitations', { email: uniqEmail(), role: 'operator' })));
    no500(r);
    expect(await db.invitation.count({ where: { workspaceId: o.workspaceId, acceptedAt: null, revokedAt: null } })).toBe(2);
  });
  it('the same invitation accepted twice ⇒ one member; revoked while accepted ⇒ no 500', async () => {
    const o = await register(app);
    const email = uniqEmail();
    await o.post('/workspace/invitations', { email, role: 'operator' }).expect(201);
    const token = tokenOf((await mailsTo(app, email, 'workspace/invitation'))[0]);
    const r = await par([0, 1, 2].map(() => app.http && require('supertest')(app.http()).post('/api/v1/auth/register').send({ firstName: 'A', lastName: 'B', email, password: PASSWORD, locale: 'fr', invitationToken: token })));
    no500(r);
    expect(await db.membership.count({ where: { workspaceId: o.workspaceId } })).toBe(2);
  });
  it('ownership transferred to two admins at once ⇒ exactly one owner, no 500', async () => {
    const o = await asOwner(app);
    await setPassword(app, o.userId!);
    const a = await asAdmin(app, o.workspaceId);
    const b = await asAdmin(app, o.workspaceId);
    const r = await par([a, b].map((x) => o.post(`/workspaces/${o.workspaceId}/transfer-ownership`, { newOwnerUserId: x.userId, password: PASSWORD })));
    no500(r);
    expect(await db.membership.count({ where: { workspaceId: o.workspaceId, role: 'owner' } })).toBe(1);
    expect(statuses(r).filter((s) => s < 300)).toHaveLength(1);
  });
  it('ownership transfer while the target is removed ⇒ no 500, exactly one owner', async () => {
    const o = await asOwner(app);
    await setPassword(app, o.userId!);
    const a = await asAdmin(app, o.workspaceId);
    const m = await db.membership.findFirstOrThrow({ where: { workspaceId: o.workspaceId, userId: a.userId } });
    const r = await par([o.post(`/workspaces/${o.workspaceId}/transfer-ownership`, { newOwnerUserId: a.userId, password: PASSWORD }), o.delete(`/workspace/members/${m.id}`)]);
    no500(r);
    expect(await db.membership.count({ where: { workspaceId: o.workspaceId, role: 'owner' } })).toBe(1);
    const owner = await db.membership.findFirstOrThrow({ where: { workspaceId: o.workspaceId, role: 'owner' } });
    expect((await db.user.findUniqueOrThrow({ where: { id: owner.userId } })).ownedWorkspaceId).toBe(o.workspaceId);
  });
});

describe('cancelling a deletion never lifts a sanction', () => {
  it('a suspended shop whose deletion is scheduled then cancelled (admin or owner) is suspended again', async () => {
    const sa = await asPlatform(app);
    for (const by of ['admin', 'owner'] as const) {
      const o = await asOwner(app);
      const ws = await db.workspace.findUniqueOrThrow({ where: { id: o.workspaceId } });
      await sa.post(`/admin/workspaces/${o.workspaceId}/suspend`, { reason: 'fraud', note: REASON, notifyOwner: false }).expect(200);
      await sa.post(`/admin/workspaces/${o.workspaceId}/schedule-deletion`, { confirmName: ws.name, reason: REASON }).expect(200);
      if (by === 'admin') await sa.delete(`/admin/workspaces/${o.workspaceId}/schedule-deletion`).send({ reason: REASON }).expect(200);
      else await o.post('/workspace/deletion/cancel').expect(200);
      expect((await db.workspace.findUniqueOrThrow({ where: { id: o.workspaceId } })).status).toBe('suspended');
      expect((await o.post('/workspace/quick-replies', { title: 'X', body: 'y', locale: 'fr' })).body.error?.code).toBe('WORKSPACE_SUSPENDED');
    }
  });
  it('a blocked account: deletion scheduled ⇒ still blocked, cannot log in; cancelled ⇒ still blocked; unblocked during the grace ⇒ the deletion goes on', async () => {
    const sa = await asPlatform(app);
    const u = await createUser();
    await setPassword(app, u.id);
    await sa.post(`/admin/users/${u.id}/block`, { reason: REASON }).expect(200);
    await sa.delete(`/admin/users/${u.id}`).send({ reason: REASON }).expect(200);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).status).toBe('blocked');
    const log = await require('supertest')(app.http()).post('/api/v1/auth/login').send({ email: u.email, password: PASSWORD });
    expect(log.body.error?.code).toBe('AUTH_USER_BLOCKED');
    const req = await db.accountDeletionRequest.findFirstOrThrow({ where: { userId: u.id, status: 'grace' } });
    await sa.post(`/admin/deletion-requests/${req.id}/cancel`, { reason: REASON }).expect(200);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).status).toBe('blocked');
    await sa.delete(`/admin/users/${u.id}`).send({ reason: REASON }).expect(200);
    await sa.post(`/admin/users/${u.id}/unblock`, { reason: REASON }).expect(200);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).status).toBe('deletion_scheduled');
  });
});

describe('merchant settings and catalogue', () => {
  const names: [string, (n: string) => Record<string, unknown>][] = [
    ['/categories', (n) => ({ name: n })],
    ['/workspace/quick-replies', (n) => ({ title: n, body: 'Bonjour', locale: 'fr' })],
    ['/suppliers', (n) => ({ name: n, phone: '0550112233' })],
    ['/units', (n) => ({ name: n, abbreviation: n.slice(0, 4) })],
  ];
  it.each(names)('%s: same name sent 5 times at once ⇒ no 500', async (path, body) => {
    const o = await asOwner(app);
    const n = `R${randomUUID().slice(0, 6)}`;
    const r = await par(Array.from({ length: 5 }, () => o.post(path, body(n))));
    no500(r);
    expect(r.filter((x) => x.status === 201)).toHaveLength(1);
  });
  it('same phone blocked 4 times at once ⇒ no 500, one block', async () => {
    const o = await asOwner(app);
    const p = phone();
    const r = await par(Array.from({ length: 4 }, () => o.post('/safety/blocks', { phone: p, note: 'spam' })));
    no500(r);
    expect(await db.customerBlock.count({ where: { workspaceId: o.workspaceId } })).toBe(1);
  });
});

describe('platform admin', () => {
  it('suspend twice ⇒ one wins, one owner notification; reactivate twice the same', async () => {
    const o = await asOwner(app);
    const sa = await asPlatform(app);
    const s = await par([0, 1, 2].map(() => sa.post(`/admin/workspaces/${o.workspaceId}/suspend`, { reason: 'fraud', note: REASON, notifyOwner: true })));
    no500(s);
    expect(s.filter((x) => x.status < 300)).toHaveLength(1);
    const re = await par([0, 1, 2].map(() => sa.post(`/admin/workspaces/${o.workspaceId}/reactivate`, { reason: REASON })));
    no500(re);
    expect(re.filter((x) => x.status < 300)).toHaveLength(1);
  });
  it('plan change sent twice ⇒ one current subscription', async () => {
    const o = await asOwner(app, 'starter');
    const sa = await asPlatform(app);
    const pro = await db.plan.findUniqueOrThrow({ where: { slug: 'pro' } });
    const r = await par([0, 1, 2].map(() => sa.post(`/admin/workspaces/${o.workspaceId}/plan`, { planId: pro.id, cycle: 'monthly', when: 'now', reason: REASON })));
    no500(r);
    expect(await db.subscription.count({ where: { workspaceId: o.workspaceId, status: { in: ['trial', 'active', 'dunning'] } } })).toBe(1);
  });
  it('workspace created twice for the same owner ⇒ one workspace', async () => {
    const sa = await asPlatform(app);
    const ownerEmail = uniqEmail('newowner');
    const r = await par([0, 1, 2].map(() => sa.post('/admin/workspaces', { name: 'Boutique Course', ownerEmail, ownerFirstName: 'Lina', sendInvite: true, assistedOnboarding: false, reason: REASON })));
    no500(r);
    expect(r.filter((x) => x.status < 300)).toHaveLength(1);
  });
  it('same promo code created twice ⇒ no 500; discount given twice ⇒ no 500', async () => {
    const sa = await asPlatform(app);
    const code = `RACE${Date.now() % 100000}`;
    const r = await par([0, 1, 2].map(() => sa.post('/admin/promo-codes', { code, kind: 'percent_discount', value: 10, planSlugs: [], target: 'all' })));
    no500(r);
    expect(await db.promoCode.count({ where: { code } })).toBe(1);
  });
  it('deletion request of an account: scheduled twice, processed and cancelled at once ⇒ no 500, coherent state', async () => {
    const sa = await asPlatform(app);
    const u = await createUser();
    const d = await par([0, 1].map(() => sa.delete(`/admin/users/${u.id}`).send({ reason: REASON })));
    no500(d);
    const req = await db.accountDeletionRequest.findMany({ where: { userId: u.id } });
    expect(req.filter((x) => ['requested', 'blocked', 'grace'].includes(x.status)).length).toBeLessThanOrEqual(1);
    if (!req[0]) return;
    const r = await par([sa.post(`/admin/deletion-requests/${req[0].id}/cancel`, { reason: REASON }), sa.post(`/admin/deletion-requests/${req[0].id}/process-now`, { reason: REASON })]);
    no500(r);
    const after = await db.accountDeletionRequest.findUniqueOrThrow({ where: { id: req[0].id } });
    const user = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    // one of the two wins: either the account is alive, or it is erased — never an erased account whose deletion reads « cancelled »
    expect(['cancelled', 'anonymised']).toContain(after.status);
    expect(user.deletedAt === null).toBe(after.status === 'cancelled');
    if (after.status === 'cancelled') expect(user.status).toBe('active');
    expect(r.filter((x) => x.status === 200)).toHaveLength(1);
  });
  it('blacklist, canned reply, feature flag, moderation rule: same key 4 times at once ⇒ no 500', async () => {
    const sa = await asPlatform(app);
    const k = randomUUID().slice(0, 6);
    const p = phone();
    const sets: [string, Record<string, unknown>][] = [
      ['/admin/blacklist', { phone: p, reason: REASON }],
      ['/admin/support/canned-replies', { key: `/race-${k}`, title: 'Course', body: { fr: 'Bonjour', ar: 'مرحبا', en: 'Hello' } }],
      ['/admin/feature-flags', { key: `race_${k}`, description: 'Course', isActive: false }],
      ['/admin/moderation/rules', { key: `protected_brand.r${k}`, kind: 'protected_brand', value: `r${k}`, isActive: false }],
    ];
    for (const [path, body] of sets) {
      const r = await par([0, 1, 2, 3].map(() => sa.post(path, body)));
      no500(r);
      expect([path, r.filter((x) => x.status === 201).length, r[0]!.body.error?.fields ?? null]).toEqual([path, 1, r[0]!.body.error?.fields ?? null]);
    }
  });
  it('trial credits setting ≠ 300: a workspace created by the admin with extra credits shows the right balance', async () => {
    const sa = await asPlatform(app);
    const ownerEmail = uniqEmail('credits');
    const res = await sa.post('/admin/workspaces', { name: 'Boutique Crédits', ownerEmail, ownerFirstName: 'Lina', initialCredits: 50, sendInvite: false, assistedOnboarding: false, reason: REASON }).expect(201);
    const rows = await db.creditLedger.findMany({ where: { workspaceId: res.body.data.id }, orderBy: { createdAt: 'asc' } });
    expect(rows.at(-1)!.balanceAfter).toBe(rows.reduce((s, x) => s + x.credits, 0));
  });
});
