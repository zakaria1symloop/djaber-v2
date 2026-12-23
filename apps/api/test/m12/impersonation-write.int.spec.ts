// M12 (back office V3, docs/specs/15-back-office-v3.md §4) — an administrator ACTS inside a shop: `POST /admin/impersonation/sessions
// { mode: 'write' }`. The work of the shop passes and is logged under the administrator's name; the owner's own account, the
// shop's money and its existence never; four doors wait for a switch of the platform setting `impersonation`.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { rawPrisma as db } from '@djaber/db';
import { IMPERSONATION_POLICY_DEFAULTS } from '@djaber/shared';
import { asOwner, asPlatform } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { productBody } from '../support/m2';

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await db.platformSetting.deleteMany({ where: { key: 'impersonation' } });
  await app.close();
});

const REASON = 'Ticket #5120 : le marchand demande de corriger son catalogue';
type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
const under = (started: { token: string; sessionId: string }) => (m: Method, url: string, body?: object) => {
  const r = request(app.http())[m](`/api/v1${url}`).set('Authorization', `Bearer ${started.token}`).set('X-Impersonation-Session', started.sessionId);
  return body ? r.send(body) : r;
};
const start = async (actor: Awaited<ReturnType<typeof asPlatform>>, workspaceId: string, mode?: 'read' | 'write') =>
  (await actor.post('/admin/impersonation/sessions', { workspaceId, reason: REASON, ...(mode ? { mode } : {}) }).expect(201)).body.data;
const product = () => productBody({ name: `Robe ${randomUUID().slice(0, 6)}` });

describe('specs 15 §4 — the administrator acts inside a shop', () => {
  it('who may open a write session; what the answer and the session row say', async () => {
    const owner = await asOwner(app);
    for (const role of ['moderator', 'finance', 'read']) {
      expect((await (await asPlatform(app, role)).post('/admin/impersonation/sessions', { workspaceId: owner.workspaceId, reason: REASON, mode: 'write' }).expect(403)).body.error.code).toBe('FORBIDDEN');
    }
    const support = await asPlatform(app, 'support');
    expect((await support.post('/admin/impersonation/sessions', { workspaceId: owner.workspaceId, reason: 'court', mode: 'write' }).expect(422)).body.error.code).toBe('ADMIN_REASON_REQUIRED');
    const started = await start(support, owner.workspaceId, 'write');
    expect(started).toMatchObject({ mode: 'write', policy: IMPERSONATION_POLICY_DEFAULTS, workspace: { id: owner.workspaceId } });
    const row = await db.impersonationSession.findUniqueOrThrow({ where: { id: started.sessionId } });
    expect(row).toMatchObject({ mode: 'write', adminUserId: support.userId, reason: REASON });
    const audit = await db.auditLog.findFirstOrThrow({ where: { action: 'impersonation.start', entityId: row.id } });
    expect(audit).toMatchObject({ actorType: 'admin', actorId: support.userId, workspaceId: owner.workspaceId, reason: REASON });
    expect(audit.after).toMatchObject({ mode: 'write', readOnly: false });
    // listed with its mode
    const sa = await asPlatform(app);
    const listed = (await sa.get(`/admin/impersonation/sessions?workspaceId=${owner.workspaceId}`).expect(200)).body.data;
    expect(listed.find((s: any) => s.id === row.id)).toMatchObject({ mode: 'write', active: true });
  });

  it('the work of the shop passes, in the shop, logged under the administrator’s name', async () => {
    const owner = await asOwner(app);
    const other = await asOwner(app);
    const support = await asPlatform(app, 'support');
    const started = await start(support, owner.workspaceId, 'write');
    const imp = under(started);

    const body = product();
    const created = (await imp('post', '/products', body).expect(201)).body.data;
    const stored = await db.product.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.workspaceId).toBe(owner.workspaceId);
    const patched = await imp('patch', `/products/${created.id}`, { name: `${body.name} corrigée`, version: created.version });
    expect([patched.status, JSON.stringify(patched.body.error ?? null)]).toEqual([200, 'null']);
    expect((await db.product.findUniqueOrThrow({ where: { id: created.id } })).name).toBe(`${body.name} corrigée`);
    // the shop reads it; another shop never does
    expect((await owner.get(`/products/${created.id}`).expect(200)).body.data.id).toBe(created.id);
    await other.get(`/products/${created.id}`).expect(404);
    // a setting of the shop
    await imp('patch', '/workspace', { name: 'Boutique corrigée par le support' }).expect(200);
    expect((await db.workspace.findUniqueOrThrow({ where: { id: owner.workspaceId } })).name).toBe('Boutique corrigée par le support');

    // every request is counted and written; the rows the shop's own history keeps carry the administrator and the session
    const rows = await db.auditLog.findMany({ where: { impersonationSessionId: started.sessionId } });
    const requests = rows.filter((r) => r.action === 'impersonation.action');
    expect(requests).toHaveLength(3);
    for (const r of requests) expect(r.after).toMatchObject({ allowed: true, mode: 'write' });
    expect((await db.impersonationSession.findUniqueOrThrow({ where: { id: started.sessionId } })).actionsCount).toBe(3);
    const business = rows.filter((r) => !r.action.startsWith('impersonation.'));
    expect(business.length).toBeGreaterThan(0);
    for (const r of business) expect(r).toMatchObject({ actorType: 'admin', actorId: support.userId, workspaceId: owner.workspaceId });
    // nothing was written under the owner's name
    expect(await db.auditLog.count({ where: { workspaceId: owner.workspaceId, actorId: owner.userId } })).toBe(0);
  });

  it('never: the owner’s own account, the shop’s money, its existence — and the four doors Djaber left closed', async () => {
    const owner = await asOwner(app);
    const sa = await asPlatform(app);
    const started = await start(sa, owner.workspaceId, 'write');
    const imp = under(started);
    const before = await db.user.findUniqueOrThrow({ where: { id: owner.userId } });
    const refused: [Method, string, object | undefined, string][] = [
      ['patch', '/me', { firstName: 'Pirate' }, 'account'],
      ['patch', '/me/password', { currentPassword: 'x', newPassword: 'Y-new-password-123' }, 'account'],
      ['post', '/me/deletion-request', {}, 'account'],
      ['post', '/notifications/read-all', {}, 'account'],
      ['put', '/notification-preferences', {}, 'account'],
      ['post', '/me/saved-views', { screen: 'orders', name: 'Vue', filters: {} }, 'account'],
      ['get', '/me/data-export', undefined, 'account'],
      ['post', '/billing/cancel', {}, 'money'],
      ['post', '/billing/checkout', {}, 'money'],
      ['post', '/credits/packs/checkout', {}, 'money'],
      ['delete', '/workspace', { password: 'x' }, 'shop'],
      ['post', '/workspace/invitations', { email: 'ami@exemple.dz', role: 'operator' }, 'members'],
      ['post', '/api-keys', { name: 'clé' }, 'secrets'],
      ['post', '/delivery/couriers', {}, 'secrets'],
      ['post', `/conversations/${randomUUID()}/messages`, { text: 'Bonjour' }, 'messages'],
      ['post', '/clients/bulk/export', {}, 'export'],
      ['get', '/orders/export', undefined, 'export'],
    ];
    for (const [m, url, body, rule] of refused) {
      const res = await imp(m, url, body);
      expect([url, res.status, res.body.error?.code, res.body.error?.details?.rule]).toEqual([url, 403, 'ADMIN_IMPERSONATION_FORBIDDEN_ACTION', rule]);
    }
    const after = await db.user.findUniqueOrThrow({ where: { id: owner.userId } });
    expect([after.firstName, after.passwordHash, after.status]).toEqual([before.firstName, before.passwordHash, before.status]);
    expect(await db.workspace.findUniqueOrThrow({ where: { id: owner.workspaceId } })).toMatchObject({ deletedAt: null });
    expect(await db.invitation.count({ where: { workspaceId: owner.workspaceId } })).toBe(0);
    // each refusal is written with its rule
    const rows = await db.auditLog.findMany({ where: { action: 'impersonation.action', impersonationSessionId: started.sessionId } });
    expect(rows).toHaveLength(refused.length);
    expect(rows.every((r) => (r.after as any).allowed === false && typeof (r.after as any).rule === 'string')).toBe(true);
    // reads of the same areas stay open
    await imp('get', '/billing/subscription').expect(200);
    await imp('get', '/workspace/members').expect(200);
  });

  it('a switch saved by a super admin opens its own door only; removing it closes the door again', async () => {
    const owner = await asOwner(app);
    const sa = await asPlatform(app);
    const support = await asPlatform(app, 'support');
    // only a role with the settings write key saves it
    expect((await support.put('/admin/settings/impersonation', { value: { ...IMPERSONATION_POLICY_DEFAULTS, members: true }, reason: REASON }).expect(403)).body.error.code).toBe('FORBIDDEN');
    expect((await sa.put('/admin/settings/impersonation', { value: { members: true }, reason: REASON }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    await sa.put('/admin/settings/impersonation', { value: { ...IMPERSONATION_POLICY_DEFAULTS, members: true }, reason: REASON }).expect(200);
    try {
      const started = await start(support, owner.workspaceId, 'write');
      expect(started.policy).toEqual({ ...IMPERSONATION_POLICY_DEFAULTS, members: true });
      const imp = under(started);
      // the guard lets the request reach the handler (the empty body is then refused by the form rules)
      expect((await imp('post', '/workspace/invitations', {}).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
      expect((await imp('post', '/api-keys', { name: 'clé' }).expect(403)).body.error.details.rule).toBe('secrets');
      // a read session gains nothing from the switch
      const looking = under(await start(sa, owner.workspaceId));
      expect((await looking('post', '/workspace/invitations', {}).expect(403)).body.error.details).toMatchObject({ rule: 'read_only', mode: 'read' });
    } finally {
      await db.platformSetting.deleteMany({ where: { key: 'impersonation' } });
    }
    const again = under(await start(support, owner.workspaceId, 'write'));
    expect((await again('post', '/workspace/invitations', {}).expect(403)).body.error.details.rule).toBe('members');
  });

  it('a read session still changes nothing; a suspended shop can be repaired by a write session; a lost role ends the session', async () => {
    const owner = await asOwner(app);
    const support = await asPlatform(app, 'support');
    const looking = under(await start(support, owner.workspaceId, 'read'));
    const res = await looking('post', '/products', product()).expect(403);
    expect(res.body.error).toMatchObject({ code: 'ADMIN_IMPERSONATION_FORBIDDEN_ACTION', details: { rule: 'read_only', mode: 'read' } });
    expect(await db.product.count({ where: { workspaceId: owner.workspaceId } })).toBe(0);

    await (await asPlatform(app)).post(`/admin/workspaces/${owner.workspaceId}/suspend`, { reason: 'fraud', note: REASON, notifyOwner: false }).expect(200);
    expect((await owner.post('/products', product()).expect(403)).body.error.code).toBe('WORKSPACE_SUSPENDED');
    const started = await start(support, owner.workspaceId, 'write');
    const acting = under(started);
    await acting('post', '/products', product()).expect(201);
    expect(await db.product.count({ where: { workspaceId: owner.workspaceId } })).toBe(1);

    // the administrator is no longer support: the open session stops answering
    await db.user.update({ where: { id: support.userId }, data: { platformRole: 'moderator' } });
    expect((await acting('post', '/products', product()).expect(401)).body.error.code).toBe('ADMIN_IMPERSONATION_EXPIRED');
    expect(await db.product.count({ where: { workspaceId: owner.workspaceId } })).toBe(1);
  });
});
