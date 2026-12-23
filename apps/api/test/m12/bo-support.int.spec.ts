// M12 back office V3 — area « support » (docs/specs/15-back-office-v3.md §5.4).
// `GET /admin/bo/support/summary|canned-replies|deletions|incidents`, `POST /admin/bo/support/tickets/:id/priority`, and the
// additive sort / period of `GET /admin/support/tickets` the new list uses. Every route: happy path, 422, 403.
import { randomUUID } from 'node:crypto';
import { rawPrisma as db } from '@djaber/db';
import { asOwner, asPlatform, anonymous, type Actor } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { platformUser } from '../support/m10-ops';

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});

const MSG = 'Ma page Facebook ne reçoit plus les messages depuis ce matin.';
const platform = (role: string) => platformUser(app, role);
const ticket = async (actor: Actor, over: Record<string, unknown> = {}) => {
  const res = await actor.post('/support/tickets', { category: 'meta_connection', message: MSG, ...over });
  if (res.status !== 201) throw new Error(`create ticket ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string; number: string };
};
const uniq = () => randomUUID().slice(0, 8);
/** A signed-in merchant and a platform user without 2FA are both refused on every platform route. */
const refused = async (url: string) => {
  await anonymous(app).get(url).expect(401);
  await (await asOwner(app)).get(url).expect(403);
  await (await asPlatform(app, 'support', { totpEnabled: false })).get(url).expect(403);
};

describe('GET /admin/bo/support/summary', () => {
  it('counts tickets, canned replies, deletion requests and incidents; every platform role reads it', async () => {
    const sa = await platform('super_admin');
    const before = (await sa.get('/admin/bo/support/summary').expect(200)).body.data;

    const owner = await asOwner(app);
    const t = await ticket(owner);
    const key = `/bo-sum-${uniq()}`;
    await sa.post('/admin/support/canned-replies', { key, title: 'Reconnexion', body: { fr: 'Reconnectez la page.' } }).expect(201);
    await sa.post(`/admin/support/tickets/${t.id}/messages`, { body: 'Reconnectez la page.', cannedReplyKey: key, waitCustomer: false }).expect(201);
    await db.supportTicket.update({ where: { id: t.id }, data: { status: 'open', slaDueAt: new Date(Date.now() - 3_600_000) } });
    const inc = await db.incident.create({ data: { title: { fr: `Messenger en retard ${uniq()}` }, createdById: sa.userId } });
    await db.supportTicket.update({ where: { id: t.id }, data: { incidentId: inc.id } });
    await db.dataDeletionRequest.create({ data: { confirmationCode: `DD-${uniq()}`, externalUserId: `psid-${uniq()}` } });
    await db.accountDeletionRequest.create({ data: { userId: owner.userId, source: 'app', status: 'blocked', blockedReason: 'ACCOUNT_OWNS_WORKSPACE' } });

    const after = (await sa.get('/admin/bo/support/summary').expect(200)).body.data;
    expect(after.tickets.total).toBe(before.tickets.total + 1);
    expect(after.tickets.open).toBe(before.tickets.open + 1);
    expect(after.tickets.overSla).toBe(before.tickets.overSla + 1);
    expect(after.cannedReplies.total).toBe(before.cannedReplies.total + 1);
    expect(after.cannedReplies.used30d).toBe(before.cannedReplies.used30d + 1);
    expect(after.deletions.total).toBe(before.deletions.total + 2);
    expect(after.deletions.inProgress).toBe(before.deletions.inProgress + 1);
    expect(after.deletions.blocked).toBe(before.deletions.blocked + 1);
    expect(after.deletions.graceDays).toBeGreaterThan(0);
    expect(after.incidents.total).toBe(before.incidents.total + 1);
    expect(after.incidents.open).toBe(before.incidents.open + 1);
    expect(after.incidents.linkedTickets).toBe(before.incidents.linkedTickets + 1);

    for (const role of ['support', 'moderator', 'finance', 'read']) await (await platform(role)).get('/admin/bo/support/summary').expect(200);
  });

  it('401 without a session, 403 for a merchant and for a platform user without 2FA', async () => {
    await refused('/admin/bo/support/summary');
  });
});

describe('GET /admin/bo/support/canned-replies', () => {
  it('lists the replies with their use over 30 days; search, category, language, sort, paging', async () => {
    const sa = await platform('super_admin');
    const tag = uniq();
    const mk = (key: string, title: string, body: Record<string, string>, category?: string) => sa.post('/admin/support/canned-replies', { key: `/${key}-${tag}`, title: `${title} ${tag}`, body, ...(category ? { category } : {}) }).expect(201);
    await mk('zeta', 'Zeta', { fr: 'Bonjour zeta', ar: 'مرحبا' }, 'billing');
    await mk('alpha', 'Alpha', { fr: 'Bonjour alpha' }, 'delivery');
    // French is the required language of a reply (`OpsLocalizedTextSchema`)
    await mk('mid', 'Milieu', { fr: 'Bonjour milieu', en: 'Hello only' });

    const owner = await asOwner(app);
    const t = await ticket(owner);
    for (let i = 0; i < 2; i++) await sa.post(`/admin/support/tickets/${t.id}/messages`, { body: `Réponse ${i}`, cannedReplyKey: `/alpha-${tag}`, waitCustomer: false }).expect(201);
    // a use older than 30 days does not count
    const old = await db.supportMessage.create({ data: { ticketId: t.id, authorKind: 'support', authorId: sa.userId, body: 'Ancienne', cannedReplyKey: `/zeta-${tag}`, at: new Date(Date.now() - 40 * 86_400_000) } });
    expect(old.id).toBeTruthy();

    const url = `/admin/bo/support/canned-replies?q=${tag}`;
    const def = (await sa.get(url).expect(200)).body;
    expect(def.meta).toMatchObject({ total: 3, page: 1, pageSize: 25, used30d: 2 });
    expect(def.data[0]).toMatchObject({ key: `/alpha-${tag}`, used30d: 2, category: 'delivery' });
    expect(def.data.find((r: any) => r.key === `/zeta-${tag}`).used30d).toBe(0);

    const keys = async (query: string) => (await sa.get(`${url}${query}`).expect(200)).body.data.map((r: any) => r.key.replace(`-${tag}`, '').slice(1));
    expect(await keys('&sort=title')).toEqual(['alpha', 'mid', 'zeta']);
    expect(await keys('&sort=-title')).toEqual(['zeta', 'mid', 'alpha']);
    expect((await keys('&sort=locales'))[0]).toBe('alpha');
    expect((await keys('&sort=-locales')).at(-1)).toBe('alpha');
    expect(await keys('&category=billing,delivery&sort=title')).toEqual(['alpha', 'zeta']);
    expect(await keys('&locale=en')).toEqual(['mid']);
    expect(await keys('&locale=ar')).toEqual(['zeta']);
    expect((await sa.get(`/admin/bo/support/canned-replies?q=hello only`).expect(200)).body.data.some((r: any) => r.key === `/mid-${tag}`)).toBe(true);
    await (await platform('read')).get(url).expect(200);
  });

  it('422 on a bad query; 401 / 403 without the platform read key', async () => {
    const sa = await platform('super_admin');
    const url = '/admin/bo/support/canned-replies';
    expect((await sa.get(`${url}?sort=nope`).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    await sa.get(`${url}?locale=de`).expect(422);
    await sa.get(`${url}?category=nope`).expect(422);
    await sa.get(`${url}?pageSize=1000`).expect(422);
    await sa.get(`${url}?q=a`).expect(422);
    await sa.get(`${url}?unknown=1`).expect(422);
    await refused(url);
  });
});

describe('GET /admin/bo/support/deletions', () => {
  it('account and customer-data requests in one list: kind, origin, state, shop, period, search, sort; the target is masked', async () => {
    const sa = await platform('super_admin');
    const owner = await asOwner(app);
    const code = `DD-${uniq()}`.toUpperCase();
    const account = await db.accountDeletionRequest.create({ data: { userId: owner.userId, source: 'public_page', status: 'blocked', blockedReason: 'ACCOUNT_OWNS_WORKSPACE', requestedAt: new Date('2026-11-10T10:00:00Z') } });
    const data = await db.dataDeletionRequest.create({ data: { confirmationCode: code, source: 'admin', targetPhone: '0550112233', workspaceId: owner.workspaceId, requestedAt: new Date('2026-11-12T10:00:00Z') } });
    const done = await db.dataDeletionRequest.create({ data: { confirmationCode: `${code}-B`, source: 'callback', externalUserId: '998877665544', workspaceId: owner.workspaceId, status: 'done', completedAt: new Date(), result: { conversations: 2, clientsAnonymised: 1 }, requestedAt: new Date('2026-11-14T10:00:00Z') } });

    const url = `/admin/bo/support/deletions?workspaceId=${owner.workspaceId}`;
    const res = (await sa.get(url).expect(200)).body;
    expect(res.meta).toMatchObject({ total: 3, page: 1, pageSize: 25 });
    expect(res.meta.counts.blocked).toBeGreaterThanOrEqual(1);
    // newest first by default
    expect(res.data.map((r: any) => r.key)).toEqual([`customer_data:${done.id}`, `customer_data:${data.id}`, `account:${account.id}`]);

    const acc = res.data[2];
    expect(acc).toMatchObject({ kind: 'account', origin: 'public_page', state: 'blocked', data: null, workspace: null });
    expect(acc.account).toMatchObject({ id: account.id, status: 'blocked', user: { id: owner.userId }, blockedReasons: expect.arrayContaining(['ACCOUNT_OWNS_WORKSPACE']) });
    expect(acc.account.workspaces.map((w: any) => w.id)).toContain(owner.workspaceId);
    expect(acc.account.actions.find((a: any) => a.key === 'cancel')).toMatchObject({ enabled: true });

    const pending = res.data[1];
    expect(pending).toMatchObject({ kind: 'customer_data', origin: 'email', state: 'in_progress', account: null, workspace: { id: owner.workspaceId } });
    expect(pending.data).toMatchObject({ id: data.id, code, source: 'admin', status: 'pending', workspaceId: owner.workspaceId });
    expect(pending.data.statusUrl).toContain(code);
    // the phone never leaves in clear
    expect(pending.data.target).not.toContain('0550112233');
    expect(JSON.stringify(res)).not.toContain('0550112233');
    expect(res.data[0]).toMatchObject({ origin: 'meta', state: 'done' });
    expect(res.data[0].data).toMatchObject({ target: null, summary: { conversations: 2, clientsAnonymised: 1, clientsDeleted: 0 } });

    const keys = async (query: string) => (await sa.get(`${url}${query}`).expect(200)).body.data.map((r: any) => r.key);
    expect(await keys('&kind=account')).toEqual([`account:${account.id}`]);
    expect(await keys('&kind=customer_data&sort=requestedAt')).toEqual([`customer_data:${data.id}`, `customer_data:${done.id}`]);
    expect(await keys('&origin=meta,public_page&sort=requestedAt')).toEqual([`account:${account.id}`, `customer_data:${done.id}`]);
    expect(await keys('&state=blocked')).toEqual([`account:${account.id}`]);
    expect(await keys('&state=done,in_progress&sort=state')).toEqual([`customer_data:${data.id}`, `customer_data:${done.id}`]);
    expect(await keys('&requestedFrom=2026-11-12&requestedTo=2026-11-12')).toEqual([`customer_data:${data.id}`]);
    expect(await keys('&sort=code')).toEqual([`customer_data:${data.id}`, `customer_data:${done.id}`, `account:${account.id}`]);
    expect(await keys('&sort=kind')).toEqual([`customer_data:${done.id}`, `customer_data:${data.id}`, `account:${account.id}`]);
    expect((await sa.get(`/admin/bo/support/deletions?q=${code.toLowerCase()}`).expect(200)).body.data.map((r: any) => r.key)).toEqual([`customer_data:${done.id}`, `customer_data:${data.id}`]);
    // a phone is not a search key
    expect((await sa.get('/admin/bo/support/deletions?q=0550112233').expect(200)).body.data).toEqual([]);

    // a role that reads but cannot write gets the actions greyed with the permission reason
    const ro = (await (await platform('read')).get(`${url}&kind=account`).expect(200)).body.data[0];
    expect(ro.account.actions.find((a: any) => a.key === 'cancel')).toMatchObject({ enabled: false, reasonCode: 'FORBIDDEN' });
  });

  it('422 on a bad query; 401 / 403 without the platform read key', async () => {
    const sa = await platform('super_admin');
    const url = '/admin/bo/support/deletions';
    expect((await sa.get(`${url}?kind=nope`).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    await sa.get(`${url}?state=nope`).expect(422);
    await sa.get(`${url}?origin=fax`).expect(422);
    await sa.get(`${url}?workspaceId=abc`).expect(422);
    await sa.get(`${url}?requestedFrom=12/11/2026`).expect(422);
    await sa.get(`${url}?sort=phone`).expect(422);
    await sa.get(`${url}?pageSize=7`).expect(422);
    await refused(url);
  });
});

describe('GET /admin/bo/support/incidents', () => {
  it('search on the title, filters by state / service / period, sort by title, state, tickets and start', async () => {
    const sa = await platform('super_admin');
    const tag = uniq();
    const mk = (title: string, data: Record<string, unknown> = {}) => db.incident.create({ data: { title: { fr: `${title} ${tag}`, en: `${title} en ${tag}` }, createdById: sa.userId, ...data } as never });
    const a = await mk('Alpha Messenger', { components: ['messenger_instagram'], startedAt: new Date('2026-11-01T09:00:00Z') });
    const b = await mk('Beta paiement', { components: ['payment'], status: 'monitoring', startedAt: new Date('2026-11-05T09:00:00Z') });
    const c = await mk('Gamma livraison', { components: ['couriers', 'payment'], status: 'resolved', resolvedAt: new Date('2026-11-09T12:00:00Z'), startedAt: new Date('2026-11-09T09:00:00Z') });
    const owner = await asOwner(app);
    const t = await ticket(owner);
    await db.supportTicket.update({ where: { id: t.id }, data: { incidentId: b.id } });

    const url = `/admin/bo/support/incidents?q=${tag}`;
    const res = (await sa.get(url).expect(200)).body;
    expect(res.meta).toMatchObject({ total: 3, page: 1, pageSize: 25 });
    expect(res.meta.open).toBeGreaterThanOrEqual(2);
    expect(res.meta.linkedTickets).toBeGreaterThanOrEqual(1);
    expect(res.data.map((i: any) => i.id)).toEqual([c.id, b.id, a.id]);
    expect(res.data[1]).toMatchObject({ id: b.id, status: 'monitoring', tickets: 1, components: ['payment'], bannerVisible: false });
    expect(Array.isArray(res.data[1].updates)).toBe(true);

    const ids = async (query: string) => (await sa.get(`${url}${query}`).expect(200)).body.data.map((i: any) => i.id);
    expect(await ids('&sort=title')).toEqual([a.id, b.id, c.id]);
    expect(await ids('&sort=-tickets')).toEqual([b.id, c.id, a.id]);
    expect(await ids('&sort=status')).toEqual([a.id, b.id, c.id]);
    expect(await ids('&sort=startedAt')).toEqual([a.id, b.id, c.id]);
    expect(await ids('&status=open,monitoring&sort=startedAt')).toEqual([a.id, b.id]);
    expect(await ids('&component=payment&sort=startedAt')).toEqual([b.id, c.id]);
    expect(await ids('&startedFrom=2026-11-05&startedTo=2026-11-05')).toEqual([b.id]);
    await (await platform('support')).get(url).expect(200);
  });

  it('422 on a bad query; 401 / 403 without the platform read key', async () => {
    const sa = await platform('super_admin');
    const url = '/admin/bo/support/incidents';
    expect((await sa.get(`${url}?status=nope`).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    await sa.get(`${url}?sort=nope`).expect(422);
    await sa.get(`${url}?startedTo=2026-13-40x`).expect(422);
    await sa.get(`${url}?pageSize=1000`).expect(422);
    await refused(url);
  });
});

describe('POST /admin/bo/support/tickets/:id/priority', () => {
  it('support changes the priority: ticket returned, audit `support.priority`; 422, 403 without the write key, 404, closed ⇒ TICKET_CLOSED', async () => {
    const owner = await asOwner(app);
    const t = await ticket(owner);
    const support = await platform('support');
    const url = `/admin/bo/support/tickets/${t.id}/priority`;

    const detail = (await support.get(`/admin/support/tickets/${t.id}`).expect(200)).body.data;
    expect(detail.actions.find((a: any) => a.key === 'priority')).toMatchObject({ enabled: true });

    const changed = (await support.post(url, { priority: 'urgent' }).expect(200)).body.data;
    expect(changed).toMatchObject({ id: t.id, priority: 'urgent', status: 'open' });
    expect((await db.supportTicket.findUniqueOrThrow({ where: { id: t.id } })).priority).toBe('urgent');
    const audit = await db.auditLog.findFirstOrThrow({ where: { action: 'support.priority', entityId: t.id } });
    expect(audit).toMatchObject({ actorId: support.userId, workspaceId: owner.workspaceId });
    expect(audit.after).toMatchObject({ priority: 'urgent' });

    expect((await support.post(url, { priority: 'critical' }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    await support.post(url, {}).expect(422);
    await support.post(url, { priority: 'low', other: 1 }).expect(422);
    await support.post(`/admin/bo/support/tickets/${randomUUID()}/priority`, { priority: 'low' }).expect(404);

    // roles that only read the support area: refused, and the menu says so
    for (const role of ['moderator', 'finance', 'read']) {
      const ro = await platform(role);
      expect((await ro.post(url, { priority: 'low' }).expect(403)).body.error.code).toBe('FORBIDDEN');
      const seen = (await ro.get(`/admin/support/tickets/${t.id}`).expect(200)).body.data;
      expect(seen.actions.find((a: any) => a.key === 'priority')).toMatchObject({ enabled: false, reasonCode: 'FORBIDDEN' });
    }
    await owner.post(url, { priority: 'low' }).expect(403);
    await anonymous(app).post(url, { priority: 'low' }).expect(401);

    await db.supportTicket.update({ where: { id: t.id }, data: { status: 'closed', closedAt: new Date() } });
    expect((await support.post(url, { priority: 'low' }).expect(409)).body.error.code).toBe('TICKET_CLOSED');
    expect((await db.supportTicket.findUniqueOrThrow({ where: { id: t.id } })).priority).toBe('urgent');
  });
});

describe('GET /admin/support/tickets — sort and period of the new list', () => {
  it('sorts by number, subject, shop, priority, creation; filters on the period; without `sort` keeps the urgency order', async () => {
    const sa = await platform('super_admin');
    const owner = await asOwner(app);
    // a merchant opens a ticket as « normal » or « urgent »; the other priorities are set by the support
    const first = await ticket(owner, { subject: 'Zèbre en panne', priority: 'normal' });
    const second = await ticket(owner, { subject: 'Abricot livraison', priority: 'urgent', category: 'billing' });
    await db.supportTicket.update({ where: { id: first.id }, data: { createdAt: new Date('2026-11-03T09:00:00Z'), slaDueAt: new Date(Date.now() + 3_600_000) } });
    await db.supportTicket.update({ where: { id: second.id }, data: { createdAt: new Date('2026-11-08T09:00:00Z'), slaDueAt: new Date(Date.now() + 7_200_000) } });

    const url = `/admin/support/tickets?workspaceId=${owner.workspaceId}`;
    const ids = async (query: string) => (await sa.get(`${url}${query}`).expect(200)).body.data.map((t: any) => t.id);
    expect(await ids('')).toEqual([first.id, second.id]);
    expect(await ids('&sort=sla')).toEqual([first.id, second.id]);
    expect(await ids('&sort=-sla')).toEqual([second.id, first.id]);
    expect(await ids('&sort=number')).toEqual([first.id, second.id]);
    expect(await ids('&sort=-number')).toEqual([second.id, first.id]);
    expect(await ids('&sort=subject')).toEqual([second.id, first.id]);
    expect(await ids('&sort=-priority')).toEqual([second.id, first.id]);
    expect(await ids('&sort=-createdAt')).toEqual([second.id, first.id]);
    expect(await ids('&sort=workspace')).toHaveLength(2);
    expect(await ids('&sort=status')).toHaveLength(2);
    expect(await ids('&createdFrom=2026-11-08&createdTo=2026-11-08')).toEqual([second.id]);
    expect(await ids('&createdTo=2026-11-03')).toEqual([first.id]);

    expect((await sa.get(`${url}&sort=nope`).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    await sa.get(`${url}&createdFrom=03-11-2026`).expect(422);
  });
});
