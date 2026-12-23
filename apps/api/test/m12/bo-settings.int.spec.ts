// M12 back office V3 — area « settings » / Configuration (docs/specs/15-back-office-v3.md §5.10, BO-08d, BO-08g, BO-08h).
// `GET /admin/bo/settings/contents`, `GET /admin/bo/settings/team/activity`, `GET /admin/bo/settings/failed-jobs`,
// `POST /admin/bo/settings/failed-jobs/:jobId/discard`. Every route: happy path, 422, 403.
import { randomUUID } from 'node:crypto';
import { Queue, Worker } from 'bullmq';
import { rawPrisma as db } from '@djaber/db';
import { ConfigService } from '../../src/core/config/config.service';
import { bullConnection } from '../../src/core/queue/queue.service';
import { anonymous, asOwner, asPlatform } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { platformUser } from '../support/m10-ops';

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});

const REASON = 'Mise à jour demandée par le support';
const uniq = () => randomUUID().slice(0, 8);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const platform = (role: string) => platformUser(app, role);
/** A visitor, a merchant and a platform member without 2FA are refused on every platform route. */
const refused = async (url: string) => {
  await anonymous(app).get(url).expect(401);
  await (await asOwner(app)).get(url).expect(403);
  await (await asPlatform(app, 'support', { totpEnabled: false })).get(url).expect(403);
};

/** Puts one failed job in `queue` the way production does: a worker throws on the last attempt. */
const failedJob = async (queueName: string, data: Record<string, unknown>, error = 'boom: provider said no') => {
  const connection = bullConnection(app.app.get(ConfigService).get('REDIS_URL'));
  const q = new Queue(queueName, { connection });
  const name = `bo-settings-${uniq()}`;
  const id = `bs-${randomUUID()}`;
  const worker = new Worker(
    queueName,
    async (job) => {
      if (job.name === name) throw new Error(error);
    },
    { connection, autorun: true },
  );
  await q.add(name, data, { jobId: id, attempts: 1 });
  for (let i = 0; i < 100 && (await q.getJob(id).then((j) => j?.getState())) !== 'failed'; i++) await sleep(50);
  await worker.close();
  return { q, id, name };
};

describe('GET /admin/bo/settings/contents', () => {
  it('lists the entries of one type with the heading and writer filters, sorts on every column, facets and tab counters', async () => {
    const sa = await platform('super_admin');
    const tag = uniq();
    const category = `rubrique-${tag}`;
    const create = async (key: string, title: string, extra: Record<string, unknown> = {}) =>
      (await sa.post('/admin/cms', { key: `${key}-${tag}`, type: 'help', category, locales: { fr: { title, body: 'Corps de la page' } }, ...extra }).expect(201)).body.data as { id: string; key: string };
    const zones = await create('zones', `Zones de livraison ${tag}`);
    const credits = await create('credits', `Comprendre les crédits ${tag}`, { locales: { fr: { title: `Comprendre les crédits ${tag}`, body: 'Corps' }, ar: { title: 'الرصيد', body: 'متن' } } });
    const other = (await sa.post('/admin/cms', { key: `autre-${tag}`, type: 'help', locales: { fr: { title: `Autre rubrique ${tag}`, body: 'Corps' } } }).expect(201)).body.data as { id: string };
    await sa.post(`/admin/cms/${credits.id}/publish`, { fallbackToFr: true, reason: REASON }).expect(200);

    const url = (qs: string) => `/admin/bo/settings/contents?type=help&category=${category}&${qs}`;
    const byTitle = (await sa.get(url('sort=title')).expect(200)).body;
    expect(byTitle.data.map((e: any) => e.id)).toEqual([credits.id, zones.id]);
    expect(byTitle.meta.total).toBe(2);
    // a row is the `CmsEntryAdminDto` of `GET /admin/cms`: locales, status, row actions
    expect(byTitle.data[0]).toMatchObject({ id: credits.id, type: 'help', category, status: 'published' });
    expect(byTitle.data[0].actions.map((a: any) => a.key)).toContain('edit');
    expect((await sa.get(url('sort=-title')).expect(200)).body.data.map((e: any) => e.id)).toEqual([zones.id, credits.id]);
    expect((await sa.get(url('sort=-locales')).expect(200)).body.data.map((e: any) => e.id)).toEqual([credits.id, zones.id]);
    expect((await sa.get(url('sort=status')).expect(200)).body.data.map((e: any) => e.id)).toEqual([zones.id, credits.id]);
    expect((await sa.get(url('status=published')).expect(200)).body.data.map((e: any) => e.id)).toEqual([credits.id]);
    expect((await sa.get(url('missingLocale=ar')).expect(200)).body.data.map((e: any) => e.id)).toEqual([zones.id]);
    expect((await sa.get(url(`updatedById=${sa.userId}`)).expect(200)).body.meta.total).toBe(2);
    expect((await sa.get(url(`updatedById=${randomUUID()}`)).expect(200)).body.meta.total).toBe(0);
    expect((await sa.get(url('to=2000-01-01')).expect(200)).body.meta.total).toBe(0);
    expect((await sa.get(url('from=2000-01-01')).expect(200)).body.meta.total).toBe(2);
    expect((await sa.get(url('pageSize=1&page=2&sort=title')).expect(200)).body.data.map((e: any) => e.id)).toEqual([zones.id]);
    // without the heading filter the third page of the type is there too; the search reads the titles
    expect((await sa.get(`/admin/bo/settings/contents?type=help&q=${encodeURIComponent(`rubrique ${tag}`)}`).expect(200)).body.data.map((e: any) => e.id)).toEqual([other.id]);
    // facets: the headings used by the type, the people who wrote one of its texts; counts per type for the tabs
    expect(byTitle.meta.categories).toContain(category);
    expect(byTitle.meta.editors.map((e: any) => e.id)).toContain(sa.userId);
    expect(byTitle.meta.counts.help).toBeGreaterThanOrEqual(3);
    expect(byTitle.meta.counts).toHaveProperty('announcement');
    // another type never shows these rows
    expect((await sa.get(`/admin/bo/settings/contents?type=legal&q=${tag}`).expect(200)).body.meta.total).toBe(0);
  });

  it('422 on a missing or unknown type, an unknown sort, a malformed day, an unknown parameter', async () => {
    const sa = await platform('super_admin');
    expect((await sa.get('/admin/bo/settings/contents').expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    await sa.get('/admin/bo/settings/contents?type=nope').expect(422);
    await sa.get('/admin/bo/settings/contents?type=help&sort=key').expect(422);
    await sa.get('/admin/bo/settings/contents?type=help&from=2026-02-30').expect(422);
    await sa.get('/admin/bo/settings/contents?type=help&pageSize=1000').expect(422);
    await sa.get('/admin/bo/settings/contents?type=help&nope=1').expect(422);
  });

  it('every platform role reads it (write actions greyed for a role without admin.cms.write); 401 / 403 outside the platform', async () => {
    const read = await platform('read');
    const body = (await read.get('/admin/bo/settings/contents?type=help&pageSize=1').expect(200)).body;
    for (const row of body.data) expect(row.actions.find((a: any) => a.key === 'edit')).toMatchObject({ enabled: false, reasonCode: 'FORBIDDEN' });
    await refused('/admin/bo/settings/contents?type=help');
  });
});

describe('GET /admin/bo/settings/team/activity', () => {
  it('counts the journal lines written as an administrator over the last 30 days, per team member', async () => {
    const sa = await platform('super_admin');
    const quiet = await platform('finance');
    const before = (await sa.get('/admin/bo/settings/team/activity').expect(200)).body.data;
    expect(before.days).toBe(30);
    const mine = (d: any) => d.members.find((m: any) => m.userId === sa.userId)?.actions ?? 0;
    await db.auditLog.createMany({
      data: [
        { actorType: 'admin', actorId: sa.userId, actorRole: 'super_admin', action: 'setting.update', entity: 'PlatformSetting', entityId: 'limits' },
        { actorType: 'admin', actorId: sa.userId, actorRole: 'super_admin', action: 'plan.update', entity: 'Plan', entityId: randomUUID() },
        // older than the window, and a line written as a merchant: neither counts
        { actorType: 'admin', actorId: sa.userId, actorRole: 'super_admin', action: 'plan.update', entity: 'Plan', entityId: randomUUID(), at: new Date(Date.now() - 40 * 86_400_000) },
        { actorType: 'user', actorId: sa.userId, action: 'product.update', entity: 'Product', entityId: randomUUID() },
      ],
    });
    const after = (await sa.get('/admin/bo/settings/team/activity').expect(200)).body.data;
    expect(mine(after)).toBe(mine(before) + 2);
    // a member who wrote nothing is left out
    expect(after.members.find((m: any) => m.userId === quiet.userId)).toBeUndefined();
  });

  it('422 on an unknown parameter; every platform role reads it; 401 / 403 outside the platform', async () => {
    await (await platform('super_admin')).get('/admin/bo/settings/team/activity?days=7').expect(422);
    await (await platform('read')).get('/admin/bo/settings/team/activity').expect(200);
    await refused('/admin/bo/settings/team/activity');
  });
});

describe('GET /admin/bo/settings/failed-jobs', () => {
  it('reads the failed jobs of every queue in one list: queue filter, period, search, sort, masked reason, counts per queue', async () => {
    const sa = await platform('super_admin');
    const a = await failedJob('payments', { orderId: randomUUID(), phone: '0550123456' }, 'refused for 0550123456');
    const b = await failedJob('courier', { shipmentId: randomUUID() });
    const all = (await sa.get('/admin/bo/settings/failed-jobs?pageSize=100').expect(200)).body;
    const ids = all.data.map((j: any) => j.id);
    expect(ids).toEqual(expect.arrayContaining([a.id, b.id]));
    // newest failure first by default
    expect(ids.indexOf(b.id)).toBeLessThan(ids.indexOf(a.id));
    const row = all.data.find((j: any) => j.id === a.id);
    expect(row).toMatchObject({ queue: 'payments', name: a.name, attemptsMade: 1, replays: 0, failedReason: 'refused for 05•• •• •• 56' });
    // the list carries neither the payload nor the trace
    expect(row).not.toHaveProperty('data');
    expect(row).not.toHaveProperty('stacktrace');
    expect(all.meta.queues.find((q: any) => q.name === 'payments').failed).toBeGreaterThanOrEqual(1);
    expect(all.meta.queues.map((q: any) => q.name)).toEqual(expect.arrayContaining(['payments', 'courier', 'scheduler']));
    expect(all.meta).toMatchObject({ capped: false, cap: 500 });

    const onlyCourier = (await sa.get('/admin/bo/settings/failed-jobs?queue=courier&pageSize=100').expect(200)).body;
    expect(onlyCourier.data.every((j: any) => j.queue === 'courier')).toBe(true);
    expect(onlyCourier.data.map((j: any) => j.id)).toContain(b.id);
    // the counts stay those of every queue: they are the options of the filter
    expect(onlyCourier.meta.queues.find((q: any) => q.name === 'payments').failed).toBeGreaterThanOrEqual(1);
    expect((await sa.get(`/admin/bo/settings/failed-jobs?q=${a.name}`).expect(200)).body.data.map((j: any) => j.id)).toEqual([a.id]);
    expect((await sa.get('/admin/bo/settings/failed-jobs?to=2000-01-01').expect(200)).body.meta.total).toBe(0);
    expect((await sa.get(`/admin/bo/settings/failed-jobs?from=2000-01-01&q=${b.name}`).expect(200)).body.meta.total).toBe(1);
    const byQueue = (await sa.get('/admin/bo/settings/failed-jobs?sort=queue&queue=courier,payments&pageSize=100').expect(200)).body.data.map((j: any) => j.queue);
    expect(byQueue).toEqual([...byQueue].sort());
    await a.q.close();
    await b.q.close();
  });

  it('422 on a queue that does not exist, an unknown sort, a malformed day; every platform role reads it; 401 / 403 outside', async () => {
    const sa = await platform('super_admin');
    expect((await sa.get('/admin/bo/settings/failed-jobs?queue=nope').expect(422)).body.error.fields).toMatchObject({ queue: 'validation.invalid' });
    await sa.get('/admin/bo/settings/failed-jobs?sort=name').expect(422);
    await sa.get('/admin/bo/settings/failed-jobs?from=hier').expect(422);
    await (await platform('read')).get('/admin/bo/settings/failed-jobs').expect(200);
    await refused('/admin/bo/settings/failed-jobs');
  });
});

describe('POST /admin/bo/settings/failed-jobs/:jobId/discard', () => {
  it('removes one failed job for good (super_admin), written in the journal; 422 / 403 / 404 / 409', async () => {
    const sa = await platform('super_admin');
    const support = await platform('support');
    const a = await failedJob('payments', { n: 1 });
    const keep = await failedJob('payments', { n: 2 });
    await sa.post(`/admin/bo/settings/failed-jobs/${a.id}/discard`, {}).expect(422);
    await sa.post(`/admin/bo/settings/failed-jobs/${a.id}/discard`, { queue: 'payments', nope: true }).expect(422);
    // « Relancer » is open to the support role, removing is not
    expect((await support.post(`/admin/bo/settings/failed-jobs/${a.id}/discard`, { queue: 'payments' }).expect(403)).body.error.code).toBe('FORBIDDEN');
    await sa.post(`/admin/bo/settings/failed-jobs/${a.id}/discard`, { queue: 'nope' }).expect(404);
    await sa.post(`/admin/bo/settings/failed-jobs/missing-${uniq()}/discard`, { queue: 'payments' }).expect(404);

    expect((await sa.post(`/admin/bo/settings/failed-jobs/${a.id}/discard`, { queue: 'payments' }).expect(200)).body.data).toEqual({ jobId: a.id, queue: 'payments' });
    expect(await a.q.getJob(a.id)).toBeFalsy();
    // the other failure is untouched, and nothing was replayed
    expect(await (await keep.q.getJob(keep.id))?.getState()).toBe('failed');
    expect((await sa.get(`/admin/bo/settings/failed-jobs?q=${a.name}`).expect(200)).body.meta.total).toBe(0);
    const audit = await db.auditLog.findFirst({ where: { action: 'queue.discard', entityId: a.id }, orderBy: { at: 'desc' } });
    expect(audit).toMatchObject({ actorType: 'admin', actorId: sa.userId, entity: 'Job' });
    expect(audit!.after).toMatchObject({ queue: 'payments', name: a.name });
    // run twice: nothing is left to remove
    await sa.post(`/admin/bo/settings/failed-jobs/${a.id}/discard`, { queue: 'payments' }).expect(404);

    // a job that is not failed (waiting on a paused queue name nobody consumes) cannot be discarded
    const waiting = await keep.q.add(`bo-settings-wait-${uniq()}`, {}, { jobId: `bs-wait-${randomUUID()}`, delay: 600_000 });
    expect((await sa.post(`/admin/bo/settings/failed-jobs/${waiting.id}/discard`, { queue: 'payments' }).expect(409)).body.error.code).toBe('CONFLICT');
    await waiting.remove();
    await sa.post(`/admin/bo/settings/failed-jobs/${keep.id}/discard`, { queue: 'payments' }).expect(200);
    await a.q.close();
    await keep.q.close();
  });
});

// Owner's test of 23/12/2026: « filters … based on models and relationship », « images are not appearing ». The lists of
// Configuration are filtered by the records they are tied to (the administrator who created a content, the shop a failed
// job worked for) and carry the pictures the screen draws (the shop of a failed job, the photo of a team member).
describe('Configuration — filters by relation and pictures', () => {
  it('contents: the administrator who created the entry, beside the one who last wrote it; 422 on a bad id', async () => {
    const author = await platform('super_admin');
    const editor = await platform('super_admin');
    const tag = uniq();
    const mine = (await author.post('/admin/cms', { key: `rel-a-${tag}`, type: 'help', locales: { fr: { title: `Relation A ${tag}`, body: 'Corps' } } }).expect(201)).body.data as { id: string };
    const theirs = (await editor.post('/admin/cms', { key: `rel-b-${tag}`, type: 'help', locales: { fr: { title: `Relation B ${tag}`, body: 'Corps' } } }).expect(201)).body.data as { id: string };
    const url = (qs: string) => `/admin/bo/settings/contents?type=help&q=${encodeURIComponent(`Relation`)}&${qs}`;
    const idsOf = async (qs: string) => (await author.get(url(qs)).expect(200)).body.data.map((e: any) => e.id);
    expect(await idsOf(`createdById=${author.userId}`)).toEqual([mine.id]);
    expect(await idsOf(`createdById=${editor.userId}`)).toEqual([theirs.id]);
    expect(await idsOf(`createdById=${randomUUID()}`)).toEqual([]);
    // both people filters add up: created by one, last written by the other ⇒ nothing here
    expect(await idsOf(`createdById=${author.userId}&updatedById=${editor.userId}`)).toEqual([]);
    expect(await idsOf(`createdById=${author.userId}&updatedById=${author.userId}`)).toEqual([mine.id]);
    // the row names the last writer with their photo field, for the « Par » column
    expect((await author.get(url(`createdById=${author.userId}`)).expect(200)).body.data[0].updatedBy).toMatchObject({ id: author.userId, avatarUrl: null });
    expect((await author.get('/admin/bo/settings/contents?type=help&createdById=nope').expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    await (await platform('read')).get(url(`createdById=${author.userId}`)).expect(200);
    await refused(`/admin/bo/settings/contents?type=help&createdById=${author.userId}`);
  });

  it('failed jobs: the shop the job worked for — filter by shop, name and logo on the row, none for a job of the platform', async () => {
    const sa = await platform('super_admin');
    const shop = await asOwner(app);
    const otherShop = await asOwner(app);
    await db.workspace.update({ where: { id: shop.workspaceId }, data: { name: `Boutique échec ${uniq()}`, logoUrl: 'https://cdn.test/logo-job.png' } });
    const forShop = await failedJob('courier', { workspaceId: shop.workspaceId, shipmentId: randomUUID() });
    const forOther = await failedJob('courier', { workspaceId: otherShop.workspaceId, shipmentId: randomUUID() });
    const forPlatform = await failedJob('payments', { n: 1 });
    // a payload that names something that is not a shop id is a job without a shop
    const odd = await failedJob('payments', { workspaceId: 'not-a-uuid' });

    const mine = (await sa.get(`/admin/bo/settings/failed-jobs?workspaceId=${shop.workspaceId}&pageSize=100`).expect(200)).body;
    expect(mine.data.map((j: any) => j.id)).toEqual([forShop.id]);
    expect(mine.meta.total).toBe(1);
    const ws = await db.workspace.findUniqueOrThrow({ where: { id: shop.workspaceId } });
    expect(mine.data[0].workspace).toEqual({ id: shop.workspaceId, name: ws.name, logoUrl: 'https://cdn.test/logo-job.png' });
    // the row never leaks the raw payload field
    expect(mine.data[0]).not.toHaveProperty('workspaceId');
    expect(mine.data[0]).not.toHaveProperty('data');
    // the filter adds up with the queue, and the counts of the queues stay those of every queue
    expect((await sa.get(`/admin/bo/settings/failed-jobs?workspaceId=${shop.workspaceId}&queue=payments`).expect(200)).body.meta.total).toBe(0);
    expect(mine.meta.queues.find((q: any) => q.name === 'payments').failed).toBeGreaterThanOrEqual(2);
    expect((await sa.get(`/admin/bo/settings/failed-jobs?workspaceId=${randomUUID()}`).expect(200)).body.meta.total).toBe(0);

    const all = (await sa.get('/admin/bo/settings/failed-jobs?pageSize=100').expect(200)).body.data;
    expect(all.find((j: any) => j.id === forOther.id).workspace).toMatchObject({ id: otherShop.workspaceId, logoUrl: null });
    expect(all.find((j: any) => j.id === forPlatform.id).workspace).toBeNull();
    expect(all.find((j: any) => j.id === odd.id).workspace).toBeNull();

    expect((await sa.get('/admin/bo/settings/failed-jobs?workspaceId=nope').expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    await (await platform('read')).get(`/admin/bo/settings/failed-jobs?workspaceId=${shop.workspaceId}`).expect(200);
    await refused(`/admin/bo/settings/failed-jobs?workspaceId=${shop.workspaceId}`);
    for (const j of [forShop, forOther, forPlatform, odd]) {
      await sa.post(`/admin/bo/settings/failed-jobs/${j.id}/discard`, { queue: j === forShop || j === forOther ? 'courier' : 'payments' }).expect(200);
      await j.q.close();
    }
  });

  it('queues: each one says when its last job succeeded and when its last one failed (BO-08h)', async () => {
    const sa = await platform('super_admin');
    const before = Date.now();
    const failed = await failedJob('courier', { n: 1 });
    // a job that succeeds on the same queue
    const connection = bullConnection(app.app.get(ConfigService).get('REDIS_URL'));
    const okName = `bo-settings-ok-${uniq()}`;
    const okId = `bs-ok-${randomUUID()}`;
    const worker = new Worker('courier', async () => 'done', { connection, autorun: true });
    await failed.q.add(okName, {}, { jobId: okId, attempts: 1 });
    for (let i = 0; i < 100 && (await failed.q.getJob(okId).then((j) => j?.getState())) !== 'completed'; i++) await sleep(50);
    await worker.close();

    const queues = (await sa.get('/admin/health').expect(200)).body.data.queues as { name: string; lastCompletedAt: string | null; lastFailedAt: string | null }[];
    const courier = queues.find((q) => q.name === 'courier')!;
    expect(Date.parse(courier.lastFailedAt!)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(courier.lastCompletedAt!)).toBeGreaterThanOrEqual(before);
    // every queue carries both fields; a queue that kept no job says null, not a made-up date
    for (const q of queues) {
      expect(q).toHaveProperty('lastCompletedAt');
      expect(q).toHaveProperty('lastFailedAt');
      expect(q.lastFailedAt === null || !Number.isNaN(Date.parse(q.lastFailedAt))).toBe(true);
    }
    await (await asOwner(app)).get('/admin/health').expect(403);
    await sa.post(`/admin/bo/settings/failed-jobs/${failed.id}/discard`, { queue: 'courier' }).expect(200);
    await (await failed.q.getJob(okId))?.remove();
    await failed.q.close();
  });

  it('team: a member is listed with their photo (null when they have none)', async () => {
    const sa = await platform('super_admin');
    const withPhoto = await platform('support');
    await db.user.update({ where: { id: withPhoto.userId }, data: { avatarUrl: 'https://cdn.test/avatar.png' } });
    const members = (await sa.get('/admin/platform-members').expect(200)).body.data.members as { userId: string; avatarUrl: string | null }[];
    expect(members.find((m) => m.userId === withPhoto.userId)).toMatchObject({ avatarUrl: 'https://cdn.test/avatar.png' });
    expect(members.find((m) => m.userId === sa.userId)).toMatchObject({ avatarUrl: null });
    await (await asOwner(app)).get('/admin/platform-members').expect(403);
  });
});
