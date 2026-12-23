// M12 back office V3 — area « shops » (docs/specs/15-back-office-v3.md §5.2), filters by relation of the shops list.
// Owner's test of 23/12/2026: « filters … based on models and relationship ». `GET /admin/workspaces` takes the owner
// (`ownerId`), « sans ticket ouvert » (`noOpenTicket`) and « avec un signalement » (`reported`), and every row carries the
// logo of the shop (`logoUrl`). `GET /admin/bo/moderation/shops` takes the owner too and carries the logo.
import { randomUUID } from 'node:crypto';
import { rawPrisma as db } from '@djaber/db';
import { asOwner, asPlatform } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => app.close());

const ticket = (workspaceId: string, userId: string, status: 'open' | 'pending_customer' | 'resolved' | 'closed') =>
  db.supportTicket.create({ data: { number: `T-${randomUUID().slice(0, 10)}`, workspaceId, userId, category: 'billing', channel: 'web', status, subject: 'Question', slaDueAt: new Date(Date.now() + 3_600_000), slaHours: 24 } });
const report = (targetWorkspaceId: string, status: 'open' | 'reviewing' | 'dismissed') =>
  db.report.create({ data: { type: 'merchant', reporterKind: 'end_customer', targetWorkspaceId, reason: 'fraud', status, reporterEmail: `c-${randomUUID().slice(0, 8)}@example.test` } });

describe('GET /admin/workspaces — owner, open ticket, report, logo', () => {
  it('narrows by the owner of the shop, by « no open ticket » and by « has a report »; the row carries the logo', async () => {
    const a = await asOwner(app);
    const b = await asOwner(app);
    const c = await asOwner(app);
    // the three shops share a word no other shop has
    const word = `Rel${randomUUID().slice(0, 8)}`;
    await db.workspace.update({ where: { id: a.workspaceId }, data: { name: `${word} A`, logoUrl: 'https://cdn.example.test/logo-a.webp' } });
    await db.workspace.update({ where: { id: b.workspaceId }, data: { name: `${word} B` } });
    await db.workspace.update({ where: { id: c.workspaceId }, data: { name: `${word} C` } });
    // a: one ticket still open, one report being handled · b: a closed ticket, a resolved report · c: nothing
    await ticket(a.workspaceId, a.userId, 'open');
    await ticket(b.workspaceId, b.userId, 'closed');
    await report(a.workspaceId, 'reviewing');
    await report(b.workspaceId, 'dismissed');

    const sa = await asPlatform(app);
    const rows = async (qs = '') => (await sa.get(`/admin/workspaces?pageSize=100&q=${word}${qs}`).expect(200)).body.data as { id: string; logoUrl: string | null }[];
    const ids = async (qs = '') => (await rows(qs)).map((r) => r.id).sort();
    const all = [a.workspaceId, b.workspaceId, c.workspaceId].sort();
    expect(await ids()).toEqual(all);

    // the owner: one person owns one shop
    expect(await ids(`&ownerId=${a.userId}`)).toEqual([a.workspaceId]);
    expect(await ids(`&ownerId=${randomUUID()}`)).toEqual([]);
    // « sans ticket ouvert »: a closed ticket does not count; an open or a waiting one does
    expect(await ids('&noOpenTicket=true')).toEqual([b.workspaceId, c.workspaceId].sort());
    await ticket(c.workspaceId, c.userId, 'pending_customer');
    expect(await ids('&noOpenTicket=true')).toEqual([b.workspaceId]);
    // « avec un signalement »: only a report still open or being handled
    expect(await ids('&reported=true')).toEqual([a.workspaceId]);
    // the filters add up
    expect(await ids(`&reported=true&ownerId=${a.userId}`)).toEqual([a.workspaceId]);
    expect(await ids('&reported=true&noOpenTicket=true')).toEqual([]);
    // absent or false: no narrowing
    expect(await ids('&reported=false&noOpenTicket=false')).toEqual(all);

    // the logo of the shop, null when it has none
    const list = await rows();
    expect(list.find((r) => r.id === a.workspaceId)!.logoUrl).toBe('https://cdn.example.test/logo-a.webp');
    expect(list.find((r) => r.id === b.workspaceId)!.logoUrl).toBeNull();

    // 422 on a value that is not an identifier / a boolean; a merchant does not read the list
    expect((await sa.get('/admin/workspaces?ownerId=moi').expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    await sa.get('/admin/workspaces?reported=peut-etre').expect(422);
    await a.get(`/admin/workspaces?ownerId=${a.userId}`).expect(403);
  });
});

describe('GET /admin/bo/moderation/shops — owner and logo', () => {
  it('narrows by the owner and carries the logo of the shop', async () => {
    const a = await asOwner(app);
    const b = await asOwner(app);
    const word = `Mod${randomUUID().slice(0, 8)}`;
    await db.workspace.update({ where: { id: a.workspaceId }, data: { name: `${word} A`, logoUrl: 'https://cdn.example.test/logo-m.webp' } });
    await db.workspace.update({ where: { id: b.workspaceId }, data: { name: `${word} B` } });
    const sa = await asPlatform(app, 'moderator');
    const rows = async (qs = '') => (await sa.get(`/admin/bo/moderation/shops?pageSize=100&q=${word}${qs}`).expect(200)).body.data as { id: string; logoUrl: string | null }[];
    expect((await rows()).map((r) => r.id).sort()).toEqual([a.workspaceId, b.workspaceId].sort());
    expect((await rows(`&ownerId=${a.userId}`)).map((r) => r.id)).toEqual([a.workspaceId]);
    expect((await rows(`&ownerId=${randomUUID()}`)).length).toBe(0);
    const list = await rows();
    expect(list.find((r) => r.id === a.workspaceId)!.logoUrl).toBe('https://cdn.example.test/logo-m.webp');
    expect(list.find((r) => r.id === b.workspaceId)!.logoUrl).toBeNull();
    await sa.get('/admin/bo/moderation/shops?ownerId=moi').expect(422);
  });
});
