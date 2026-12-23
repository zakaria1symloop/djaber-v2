// M12 back office V3 — « Journal » (docs/specs/15-back-office-v3.md §5.9, BO-07 / BO-07b / BO-07c): what the screen
// added to the existing audit routes (`origin` filter with « administrateur dans une boutique », sorts by person / action /
// reason, the session of an administrator inside a shop on the line, the export options) and its own route
// `GET /admin/bo/journal/options` (the kinds of object the « Objet » filter offers).
import { randomUUID } from 'node:crypto';
import { rawPrisma as db } from '@djaber/db';
import { StorageService } from '../../src/core/storage/storage.service';
import { asOwner, asPlatform } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { forbidNetwork } from '../support/m3';
import { drainAll } from '../support/m10-ops';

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

type Row = { id: string; action: string; reason: string | null; actor: { id: string | null; type: string; name: string }; context: { impersonationSessionId: string | null; impersonation?: Record<string, unknown> | null } };
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000);
const tag = () => randomUUID().slice(0, 8);
const RANGE = 'from=2026-01-01&to=2030-12-31&pageSize=100';

/**
 * One shop with a line of each origin: its owner, Djaber's team from outside, an administrator inside the shop (a session
 * with a reason), the AI agent, an API key, an automatic process. Every action carries `t` so a test reads its own lines.
 */
const scene = async () => {
  const t = tag();
  const owner = await asOwner(app);
  const admin = await asPlatform(app, 'super_admin');
  const ws = owner.workspaceId;
  const session = await db.impersonationSession.create({
    data: { adminUserId: admin.userId, workspaceId: ws, reason: `Le propriétaire demande de corriger un prix ${t}`, mode: 'write', startedAt: ago(900), endedAt: ago(300), expiresAt: ago(-900), actionsCount: 2 },
  });
  const line = (action: string, data: Record<string, unknown>) => db.auditLog.create({ data: { workspaceId: ws, action: `${action}.${t}`, entity: 'Product', entityId: randomUUID(), ...data } as never });
  const rows = {
    shop: await line('bo_shop', { actorType: 'user', actorId: owner.userId, reason: 'b raison', at: ago(60) }),
    team: await line('bo_team', { actorType: 'admin', actorId: admin.userId, reason: 'a raison', at: ago(50) }),
    inShop: await line('bo_in_shop', { actorType: 'admin', actorId: admin.userId, impersonationSessionId: session.id, before: { price: 400 }, after: { price: 350 }, at: ago(40) }),
    // an administrator acting as the owner: the line is written with the owner's actor type, the session says who it was
    inShopAsUser: await line('bo_in_shop_user', { actorType: 'user', actorId: admin.userId, impersonationSessionId: session.id, at: ago(35) }),
    ai: await line('bo_ai', { actorType: 'ai', at: ago(30) }),
    api: await line('bo_api', { actorType: 'api_key', at: ago(20) }),
    system: await line('bo_system', { actorType: 'system', at: ago(10) }),
  };
  return { t, owner, admin, ws, session, rows };
};
const list = async (a: Awaited<ReturnType<typeof asPlatform>>, ws: string, query: string): Promise<Row[]> => (await a.get(`/admin/audit-logs?workspaceId=${ws}&${RANGE}&${query}`).expect(200)).body.data;

describe('GET /admin/bo/journal/options', () => {
  it('lists the kinds of object the journal holds, each with its word, sorted', async () => {
    const s = await scene();
    await db.auditLog.create({ data: { workspaceId: s.ws, actorType: 'system', action: `bo_options.${s.t}`, entity: 'Workspace' } });
    const read = await asPlatform(app, 'read');
    const body = (await read.get('/admin/bo/journal/options').set('Accept-Language', 'fr').expect(200)).body.data;
    const values = body.entities.map((e: { value: string }) => e.value);
    expect(values).toEqual(expect.arrayContaining(['Product', 'Workspace']));
    expect(new Set(values).size).toBe(values.length);
    for (const e of body.entities) expect(e.label.length).toBeGreaterThan(0);
    const labels = body.entities.map((e: { label: string }) => e.label);
    expect([...labels].sort((a: string, b: string) => a.localeCompare(b, 'fr'))).toEqual(labels);
    // every value is accepted by the list as its `entity` filter
    await read.get(`/admin/audit-logs?entity=${encodeURIComponent(values[0])}&${RANGE}`).expect(200);
  });

  it('every platform role reads it; a merchant does not; an unknown parameter is refused', async () => {
    for (const role of ['super_admin', 'support', 'moderator', 'finance', 'read']) await (await asPlatform(app, role)).get('/admin/bo/journal/options').expect(200);
    const owner = await asOwner(app);
    expect((await owner.get('/admin/bo/journal/options').expect(403)).body.error.code).toBe('FORBIDDEN');
    const sa = await asPlatform(app, 'super_admin');
    expect((await sa.get('/admin/bo/journal/options?entity=Product').expect(422)).body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('GET /admin/audit-logs — origin, sorts and session (BO-07)', () => {
  it('filters by who wrote the line; « administrateur dans une boutique » is every line of a session', async () => {
    const s = await scene();
    const read = await asPlatform(app, 'read');
    const ids = async (origin: string) => (await list(read, s.ws, `origin=${origin}`)).map((r) => r.id).filter((id) => Object.values(s.rows).some((x) => x.id === id));
    expect((await ids('in_shop')).sort()).toEqual([s.rows.inShop.id, s.rows.inShopAsUser.id].sort());
    expect(await ids('team')).toEqual([s.rows.team.id]);
    expect(await ids('shop')).toEqual([s.rows.shop.id]);
    expect(await ids('ai')).toEqual([s.rows.ai.id]);
    expect(await ids('api')).toEqual([s.rows.api.id]);
    expect(await ids('system')).toEqual([s.rows.system.id]);
    // the six origins cover every line once
    const all = (await list(read, s.ws, '')).filter((r) => r.action.endsWith(`.${s.t}`));
    expect(all).toHaveLength(7);
    expect((await read.get(`/admin/audit-logs?origin=nobody&${RANGE}`).expect(422)).body.error.fields.origin).toBeDefined();
  });

  it('a line of a session says the administrator was inside the shop, with the reason of the session', async () => {
    const s = await scene();
    const read = await asPlatform(app, 'read');
    const rows = await list(read, s.ws, 'origin=in_shop');
    const row = rows.find((r) => r.id === s.rows.inShop.id)!;
    expect(row.context.impersonationSessionId).toBe(s.session.id);
    expect(row.context.impersonation).toMatchObject({ sessionId: s.session.id, mode: 'write', reason: s.session.reason, actionsCount: 2, ticket: null });
    expect(row.context.impersonation!.startedAt).toBe(s.session.startedAt.toISOString());
    expect(row.context.impersonation!.endedAt).toBe(s.session.endedAt!.toISOString());
    // same on the detail of the line; a line outside a session carries none
    const detail = (await read.get(`/admin/audit-logs/${s.rows.inShop.id}`).expect(200)).body.data;
    expect(detail.context.impersonation).toMatchObject({ sessionId: s.session.id, reason: s.session.reason });
    expect(detail.before).toEqual({ price: 400 });
    expect(detail.after).toEqual({ price: 350 });
    const outside = (await read.get(`/admin/audit-logs/${s.rows.team.id}`).expect(200)).body.data;
    expect(outside.context.impersonationSessionId).toBeNull();
    expect(outside.context.impersonation ?? null).toBeNull();
    // « Les actions de cette session »
    const ofSession = await list(read, s.ws, `impersonationSessionId=${s.session.id}`);
    expect(ofSession.map((r) => r.id).sort()).toEqual([s.rows.inShop.id, s.rows.inShopAsUser.id].sort());
  });

  it('sorts by date, by person, by action and by reason (lines without a reason last)', async () => {
    const s = await scene();
    await db.user.update({ where: { id: s.owner.userId }, data: { firstName: 'Zohra', lastName: 'Test' } });
    await db.user.update({ where: { id: s.admin.userId }, data: { firstName: 'Amine', lastName: 'Test' } });
    const read = await asPlatform(app, 'read');
    const mine = async (sort: string) => (await list(read, s.ws, `sort=${sort}`)).filter((r) => r.action.endsWith(`.${s.t}`));

    const newest = await mine('-at');
    expect(newest[0]!.id).toBe(s.rows.system.id);
    expect(newest[newest.length - 1]!.id).toBe(s.rows.shop.id);
    expect((await mine('at'))[0]!.id).toBe(s.rows.shop.id);

    const people = (await mine('actor')).filter((r) => r.actor.id);
    expect(people.map((r) => r.actor.name.split(' ')[0])).toEqual(['Amine', 'Amine', 'Amine', 'Zohra']);
    const peopleDesc = (await mine('-actor')).filter((r) => r.actor.id);
    expect(peopleDesc[0]!.actor.id).toBe(s.owner.userId);

    const byKind = (await mine('kind')).map((r) => r.action);
    expect(byKind).toEqual([...byKind].sort());
    const byKindDesc = (await mine('-kind')).map((r) => r.action);
    expect(byKindDesc).toEqual([...byKind].reverse());

    const byReason = await mine('reason');
    expect(byReason.slice(0, 2).map((r) => r.reason)).toEqual(['a raison', 'b raison']);
    expect(byReason.slice(2).every((r) => r.reason === null)).toBe(true);
    const byReasonDesc = await mine('-reason');
    expect(byReasonDesc.slice(0, 2).map((r) => r.reason)).toEqual(['b raison', 'a raison']);

    // a sort the list does not know keeps the newest first (unchanged behaviour of the old screen)
    expect((await mine('-action'))[0]!.id).toBe(s.rows.system.id);
  });

  it('filters by the role the person held; a line carries the picture of the person and the logo of the shop', async () => {
    const s = await scene();
    const avatar = `https://cdn.example/avatar-${s.t}.png`;
    const logo = `https://cdn.example/logo-${s.t}.png`;
    await db.user.update({ where: { id: s.owner.userId }, data: { avatarUrl: avatar } });
    await db.workspace.update({ where: { id: s.ws }, data: { logoUrl: logo } });
    await db.auditLog.update({ where: { id: s.rows.shop.id }, data: { actorRole: 'owner' } });
    await db.auditLog.update({ where: { id: s.rows.team.id }, data: { actorRole: 'super_admin' } });
    await db.auditLog.update({ where: { id: s.rows.inShop.id }, data: { actorRole: 'super_admin' } });
    const read = await asPlatform(app, 'read');
    const mine = async (query: string) => (await list(read, s.ws, query)).filter((r) => r.action.endsWith(`.${s.t}`));

    expect((await mine('actorRole=owner')).map((r) => r.id)).toEqual([s.rows.shop.id]);
    expect((await mine('actorRole=super_admin')).map((r) => r.id).sort()).toEqual([s.rows.team.id, s.rows.inShop.id].sort());
    expect((await mine('actorRole=owner,super_admin')).length).toBe(3);
    expect(await mine('actorRole=operator')).toEqual([]);
    // with the person: the lines this administrator wrote as a super admin, inside the shop
    expect((await mine(`actorRole=super_admin&actorId=${s.admin.userId}&impersonation=only`)).map((r) => r.id)).toEqual([s.rows.inShop.id]);

    const shopLine = (await mine('actorRole=owner'))[0] as unknown as { actor: { avatarUrl?: string | null }; target: { workspace?: { id: string; logoUrl?: string | null } } };
    expect(shopLine.actor.avatarUrl).toBe(avatar);
    expect(shopLine.target.workspace).toMatchObject({ id: s.ws, logoUrl: logo });
    const teamLine = (await mine('actorRole=super_admin')).find((r) => r.id === s.rows.team.id) as unknown as { actor: { avatarUrl?: string | null } };
    expect(teamLine.actor.avatarUrl).toBeNull();
    // the system has no picture
    const auto = (await mine('origin=system'))[0] as unknown as { actor: Record<string, unknown> };
    expect('avatarUrl' in auto.actor).toBe(false);
    const detail = (await read.get(`/admin/audit-logs/${s.rows.shop.id}`).expect(200)).body.data;
    expect(detail.actor.avatarUrl).toBe(avatar);
    expect(detail.target.workspace.logoUrl).toBe(logo);

    expect(Object.keys((await read.get(`/admin/audit-logs?actorRole=boss&${RANGE}`).expect(422)).body.error.fields).some((k) => k.split('.')[0] === 'actorRole')).toBe(true);
    expect((await read.get(`/admin/audit-logs?actorId=abc&${RANGE}`).expect(422)).body.error.fields.actorId).toBeDefined();
    expect((await read.get(`/admin/audit-logs?workspaceId=abc&${RANGE}`).expect(422)).body.error.fields.workspaceId).toBeDefined();
  });

  it('a merchant never reads the journal of the platform', async () => {
    const owner = await asOwner(app);
    expect((await owner.get('/admin/audit-logs?origin=in_shop').expect(403)).body.error.code).toBe('FORBIDDEN');
  });
});

describe('POST /admin/audit-logs/export — options of the dialog (BO-07c)', () => {
  const fileOf = async (jobId: string) => {
    const job = await db.job.findUniqueOrThrow({ where: { id: jobId }, include: { resultUpload: true } });
    return (await app.app.get(StorageService).get(job.resultUpload!.storageKey)).body.toString('utf8');
  };

  it('exports the lines of one origin, with or without the before / after detail, and writes the reason in the journal', async () => {
    const s = await scene();
    const fin = await asPlatform(app, 'finance');
    const body = { format: 'json', from: '2026-01-01', to: '2030-12-31', workspaceId: s.ws, origin: 'in_shop' };

    const withDiff = (await fin.post('/admin/audit-logs/export', { ...body, reason: 'Contrôle mensuel' }).expect(202)).body.data;
    const written = await db.auditLog.findFirstOrThrow({ where: { action: 'audit.export', entityId: withDiff.jobId } });
    expect(written).toMatchObject({ actorId: fin.userId, reason: 'Contrôle mensuel' });
    await drainAll(app, ['job']);
    const full = JSON.parse(await fileOf(withDiff.jobId));
    expect(full.entries.map((e: Row) => e.id).sort()).toEqual([s.rows.inShop.id, s.rows.inShopAsUser.id].sort());
    expect(full.entries.find((e: Row) => e.id === s.rows.inShop.id)).toMatchObject({ before: { price: 400 }, after: { price: 350 }, context: { impersonation: { reason: s.session.reason } } });

    const noDiff = (await fin.post('/admin/audit-logs/export', { ...body, includeDiff: false }).expect(202)).body.data;
    expect((await db.auditLog.findFirstOrThrow({ where: { action: 'audit.export', entityId: noDiff.jobId } })).reason).toBeNull();
    await drainAll(app, ['job']);
    const light = JSON.parse(await fileOf(noDiff.jobId));
    expect(light.count).toBe(2);
    expect(light.entries.every((e: { before: unknown; after: unknown }) => e.before === null && e.after === null)).toBe(true);

    // the signed CSV without the detail has no `before` / `after` column
    const csvJob = (await fin.post('/admin/audit-logs/export', { ...body, format: 'csv_signed', includeDiff: false }).expect(202)).body.data;
    await drainAll(app, ['job']);
    const [signature, header] = (await fileOf(csvJob.jobId)).split('\n');
    expect(signature).toMatch(/^# sha256=[0-9a-f]{64}$/);
    expect(header!.split(',')).not.toContain('before');
    expect(header!.split(',')).not.toContain('after');
  });

  it('exports the lines of the roles the list is filtered on', async () => {
    const s = await scene();
    await db.auditLog.update({ where: { id: s.rows.shop.id }, data: { actorRole: 'owner' } });
    await db.auditLog.update({ where: { id: s.rows.team.id }, data: { actorRole: 'support' } });
    const fin = await asPlatform(app, 'finance');
    const body = { format: 'json', from: '2026-01-01', to: '2030-12-31', workspaceId: s.ws };
    const job = (await fin.post('/admin/audit-logs/export', { ...body, actorRole: ['owner'] }).expect(202)).body.data;
    await drainAll(app, ['job']);
    const file = JSON.parse(await fileOf(job.jobId));
    expect(file.entries.map((e: Row) => e.id)).toEqual([s.rows.shop.id]);
    expect(Object.keys((await fin.post('/admin/audit-logs/export', { ...body, actorRole: ['boss'] }).expect(422)).body.error.fields).some((k) => k.split('.')[0] === 'actorRole')).toBe(true);
    expect((await fin.post('/admin/audit-logs/export', { ...body, actorRole: 'owner' }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
  });

  it('refuses an unknown origin, a reason that is too long, a role without the export key', async () => {
    const fin = await asPlatform(app, 'finance');
    const base = { format: 'json', from: '2026-01-01', to: '2026-01-31' };
    expect((await fin.post('/admin/audit-logs/export', { ...base, origin: 'nobody' }).expect(422)).body.error.fields.origin).toBeDefined();
    expect((await fin.post('/admin/audit-logs/export', { ...base, reason: 'x'.repeat(501) }).expect(422)).body.error.fields.reason).toBeDefined();
    expect((await fin.post('/admin/audit-logs/export', { ...base, includeDiff: 'yes' }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    const support = await asPlatform(app, 'support');
    expect((await support.post('/admin/audit-logs/export', { ...base, origin: 'in_shop' }).expect(403)).body.error.code).toBe('FORBIDDEN');
  });
});
