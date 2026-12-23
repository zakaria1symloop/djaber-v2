// M12 back office V3 — area « shops » (docs/specs/15-back-office-v3.md §5.2).
// `GET /admin/bo/shops/:id/orders`: figures of one shop over a period + its orders WITHOUT the customer's identity; and the
// additive filters / sorts of `GET /admin/workspaces` and `GET /admin/users` the new lists use.
import { randomUUID } from 'node:crypto';
import { rawPrisma as db } from '@djaber/db';
import { asOwner, asPlatform, anonymous } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { forbidNetwork } from '../support/m3';
import { newOrder, seedFees } from '../support/m5';
import { PLATFORM_ROLES } from '../support/m10-ops';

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

const shop = async (plan = 'pro') => {
  const owner = await asOwner(app, plan);
  await seedFees(app, owner.workspaceId);
  return owner;
};
const parcel = (workspaceId: string, orderId: string, provider: 'zrexpress' | 'yalidine' | 'manual', status: 'delivered' | 'returned' | 'sent') =>
  db.shipment.create({ data: { workspaceId, orderId, provider, status, publicTrackingToken: randomUUID(), codAmount: 4500 } });

describe('GET /admin/bo/shops/:id/orders', () => {
  it('figures of the period and a page of orders without any identity of the customer', async () => {
    const owner = await shop();
    const other = await shop();
    const { order: o1 } = await newOrder(owner);
    const { order: o2 } = await newOrder(owner);
    const { order: o3 } = await newOrder(owner);
    const { order: o4 } = await newOrder(owner);
    await newOrder(other);
    const now = new Date();
    await db.order.update({ where: { id: o1.id }, data: { status: 'delivered', confirmedAt: now, shippedAt: now, deliveredAt: now } });
    await db.order.update({ where: { id: o2.id }, data: { status: 'returned', confirmedAt: now, shippedAt: now } });
    await db.order.update({ where: { id: o3.id }, data: { status: 'shipped', confirmedAt: now, shippedAt: now } });
    await parcel(owner.workspaceId, o1.id, 'zrexpress', 'delivered');
    await parcel(owner.workspaceId, o2.id, 'zrexpress', 'returned');
    await parcel(owner.workspaceId, o3.id, 'yalidine', 'sent');

    const sa = await asPlatform(app);
    const res = (await sa.get(`/admin/bo/shops/${owner.workspaceId}/orders`).expect(200)).body;
    expect(res.meta).toMatchObject({ page: 1, pageSize: 25, total: 4 });
    expect(res.data.map((r: any) => r.id).sort()).toEqual([o1.id, o2.id, o3.id, o4.id].sort());
    const row = res.data.find((r: any) => r.id === o1.id);
    // `createdBy` (23/12): the member of the shop's team who typed the order or its AI agent — never the customer
    expect(Object.keys(row).sort()).toEqual(['courier', 'createdBy', 'id', 'number', 'orderedAt', 'page', 'source', 'status', 'total', 'wilayaId']);
    expect(row).toMatchObject({ number: o1.number, status: 'delivered', total: o1.total, courier: 'zrexpress', source: 'manual', page: null });
    // never the customer's name, phone or address — anywhere in the answer
    const text = JSON.stringify(res);
    expect(text).not.toContain('Amine Benali');
    const stored = await db.order.findUniqueOrThrow({ where: { id: o1.id }, select: { clientName: true, clientPhone: true } });
    expect(text).not.toContain(stored.clientName);
    expect(text).not.toContain(stored.clientPhone);
    expect(text).not.toContain('clientName');
    expect(text).not.toContain('clientPhone');
    expect(text).not.toContain('Bab Ezzouar');

    const s = res.meta.stats;
    expect(s.orders).toBe(4);
    expect(s.byStatus).toEqual({ new: 1, confirmed: 0, preparing: 0, shipped: 1, delivered: 1, cancelled: 0, returned: 1 });
    expect(s.confirmedPct).toBe(75);
    // 04 §22: delivered ÷ the orders that left the shop (3: delivered, returned, shipped) ; returned ÷ (delivered + returned)
    expect(s).toMatchObject({ shipped: 3, deliveredPct: 33, returnedPct: 50, revenue: o1.total, averageBasket: o1.total });
    expect(s.byCourier).toEqual([
      { provider: 'zrexpress', parcels: 2, delivered: 1, returned: 1 },
      { provider: 'yalidine', parcels: 1, delivered: 0, returned: 0 },
    ]);
    expect(s.period.to >= s.period.from).toBe(true);
  });

  it('filters narrow the list (status, courier, source, number), not the figures; sort and paging; an empty period', async () => {
    const owner = await shop();
    const { order: o1 } = await newOrder(owner);
    const { order: o2 } = await newOrder(owner);
    await db.order.update({ where: { id: o1.id }, data: { status: 'delivered', confirmedAt: new Date(), shippedAt: new Date(), deliveredAt: new Date() } });
    await parcel(owner.workspaceId, o1.id, 'yalidine', 'delivered');
    const read = await asPlatform(app, 'read');
    const url = `/admin/bo/shops/${owner.workspaceId}/orders`;

    const delivered = (await read.get(`${url}?status=delivered`).expect(200)).body;
    expect(delivered.data.map((r: any) => r.id)).toEqual([o1.id]);
    expect(delivered.meta.total).toBe(1);
    expect(delivered.meta.stats.orders).toBe(2);
    expect((await read.get(`${url}?provider=yalidine`).expect(200)).body.data.map((r: any) => r.id)).toEqual([o1.id]);
    expect((await read.get(`${url}?provider=zrexpress`).expect(200)).body.meta.total).toBe(0);
    expect((await read.get(`${url}?source=manual`).expect(200)).body.meta.total).toBe(2);
    expect((await read.get(`${url}?source=ai`).expect(200)).body.meta.total).toBe(0);
    expect((await read.get(`${url}?q=${encodeURIComponent(o2.number)}`).expect(200)).body.data.map((r: any) => r.id)).toEqual([o2.id]);

    const asc = (await read.get(`${url}?sort=orderedAt`).expect(200)).body.data.map((r: any) => r.id);
    const desc = (await read.get(`${url}?sort=-orderedAt`).expect(200)).body.data.map((r: any) => r.id);
    expect(asc).toEqual([...desc].reverse());
    const paged = (await read.get(`${url}?pageSize=1&page=2`).expect(200)).body;
    expect(paged.data).toHaveLength(1);
    expect(paged.meta).toMatchObject({ page: 2, pageSize: 1, total: 2 });

    const past = (await read.get(`${url}?from=2020-01-01&to=2020-01-31`).expect(200)).body;
    expect(past.data).toEqual([]);
    expect(past.meta.stats).toMatchObject({ period: { from: '2020-01-01', to: '2020-01-31' }, orders: 0, confirmedPct: null, deliveredPct: null, returnedPct: null, revenue: 0, averageBasket: null, byCourier: [] });
  });

  it('422 on a bad query, 404 on an unknown shop', async () => {
    const owner = await shop();
    const sa = await asPlatform(app);
    const url = `/admin/bo/shops/${owner.workspaceId}/orders`;
    expect((await sa.get(`${url}?status=nope`).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    await sa.get(`${url}?provider=dhl`).expect(422);
    await sa.get(`${url}?pageSize=1000`).expect(422);
    await sa.get(`${url}?from=2026-13-40`).expect(422);
    await sa.get(`${url}?from=2026-12-10&to=2026-12-01`).expect(422);
    await sa.get(`${url}?from=2020-01-01&to=2026-01-01`).expect(422);
    await sa.get(`${url}?clientPhone=0550112233`).expect(422);
    await sa.get(`/admin/bo/shops/${randomUUID()}/orders`).expect(404);
    await sa.get('/admin/bo/shops/not-a-uuid/orders').expect(404);
  });

  it('every platform role reads it (admin.workspaces.read); a merchant, a platform user without 2FA and a visitor do not', async () => {
    const owner = await shop();
    const url = `/admin/bo/shops/${owner.workspaceId}/orders`;
    for (const role of PLATFORM_ROLES) await (await asPlatform(app, role)).get(url).expect(200);
    // the owner of the shop is not platform staff: the route is refused to a role without the key
    await owner.get(url).expect(403);
    await (await asPlatform(app, 'support', { totpEnabled: false })).get(url).expect(403);
    await anonymous(app).get(url).expect(401);
  });
});

describe('GET /admin/workspaces — filters and sorts of the back office list', () => {
  it('courier, network, agent, period end, orders range; computed sorts; periodEnd and members on the row', async () => {
    const a = await shop('pro');
    const b = await shop('starter');
    await newOrder(a);
    await newOrder(a);
    // the two shops share a word no other shop has: every list below is narrowed to them, whatever else the database holds
    const word = `Tri${randomUUID().slice(0, 8)}`;
    await db.workspace.update({ where: { id: a.workspaceId }, data: { name: `${word} A` } });
    await db.workspace.update({ where: { id: b.workspaceId }, data: { name: `${word} B` } });
    const sa = await asPlatform(app);
    const ids = async (qs: string) => (await sa.get(`/admin/workspaces?pageSize=100&q=${word}&${qs}`).expect(200)).body.data.map((w: any) => w.id) as string[];

    const row = (await sa.get(`/admin/workspaces?q=${word}&planSlug=pro`).expect(200)).body.data.find((w: any) => w.id === a.workspaceId);
    expect(row.members).toBe(1);
    expect(typeof row.periodEnd).toBe('string');

    expect(await ids('minOrders=2')).toContain(a.workspaceId);
    expect(await ids('minOrders=2')).not.toContain(b.workspaceId);
    expect(await ids('maxOrders=0')).not.toContain(a.workspaceId);
    expect((await ids('agentState=none')).sort()).toEqual([a.workspaceId, b.workspaceId].sort());
    expect(await ids('agentState=active')).not.toContain(a.workspaceId);
    expect(await ids('platform=instagram')).not.toContain(a.workspaceId);
    expect(await ids('needsReconnect=true')).not.toContain(a.workspaceId);
    expect(await ids('courier=zrexpress')).not.toContain(a.workspaceId);
    expect(await ids('renewal=overdue')).not.toContain(a.workspaceId);
    await db.subscription.updateMany({ where: { workspaceId: a.workspaceId }, data: { currentPeriodEnd: new Date(Date.now() - 3 * 86_400_000) } });
    expect(await ids('renewal=overdue')).toContain(a.workspaceId);

    // computed sorts: the shop with two orders comes before the one without, and after it in the other direction
    expect(await ids('sort=-orders')).toEqual([a.workspaceId, b.workspaceId]);
    expect(await ids('sort=orders')).toEqual([b.workspaceId, a.workspaceId]);
    expect(await ids('sort=name')).toEqual([a.workspaceId, b.workspaceId]);
    expect(await ids('sort=-name')).toEqual([b.workspaceId, a.workspaceId]);
    // paging of a computed sort: one row per page, the total stays the number of matching shops
    const second = (await sa.get(`/admin/workspaces?q=${word}&sort=-orders&pageSize=1&page=2`).expect(200)).body;
    expect(second.data.map((w: any) => w.id)).toEqual([b.workspaceId]);
    expect(second.meta).toMatchObject({ page: 2, pageSize: 1, total: 2 });
    for (const sort of ['status', 'plan', '-periodEnd', 'creditsUsed', '-pages', 'lastActivityAt']) {
      const res = (await sa.get(`/admin/workspaces?pageSize=5&sort=${sort}`).expect(200)).body;
      expect(res.data.length).toBeGreaterThan(0);
      expect(res.meta.total).toBeGreaterThanOrEqual(res.data.length);
    }

    // a sort the list does not know (even the name of a method of every object) falls back to the default order
    for (const sort of ['toString', '-constructor', 'nope']) await sa.get(`/admin/workspaces?pageSize=1&sort=${sort}`).expect(200);
    await sa.get('/admin/workspaces?courier=dhl').expect(422);
    await sa.get('/admin/workspaces?agentState=nope').expect(422);
    await sa.get('/admin/workspaces?renewal=tomorrow').expect(422);
  });
});

describe('GET /admin/users — role filter and sorts of the accounts tab', () => {
  it('memberRole narrows to the role held in a shop; new sorts answer; 422 on an unknown role', async () => {
    const a = await shop();
    const sa = await asPlatform(app);
    const owners = (await sa.get(`/admin/users?workspaceId=${a.workspaceId}&memberRole=owner`).expect(200)).body;
    expect(owners.data.map((u: any) => u.id)).toEqual([a.userId]);
    expect((await sa.get(`/admin/users?workspaceId=${a.workspaceId}&memberRole=operator`).expect(200)).body.meta.total).toBe(0);
    for (const sort of ['name', '-status', 'emailVerified', '-totpEnabled', 'toString', 'nope']) await sa.get(`/admin/users?pageSize=5&sort=${sort}`).expect(200);
    await sa.get('/admin/users?memberRole=boss').expect(422);
  });
});

// Owner's test of 23/12/2026: « filters should be detailed, built on the models and their relations » and « images are not
// appearing ». The lists of a shop's record are filtered by the records they are linked to and carry the pictures.
describe('GET /admin/bo/shops/:id/orders — who took the order (filters by relation)', () => {
  it('filters by the member who typed the order and by the AI agent that took it; the row says who, never the customer', async () => {
    const owner = await shop();
    const { order: o1 } = await newOrder(owner);
    const { order: o2 } = await newOrder(owner);
    const agent = await db.agent.create({ data: { workspaceId: owner.workspaceId, name: 'Agent Ventes', modelId: (await db.aiRoute.findUniqueOrThrow({ where: { capability: 'text' } })).primaryModelId, status: 'active', isActive: true } });
    const channel = await db.channel.create({ data: { workspaceId: owner.workspaceId, platform: 'facebook', externalId: `page-${randomUUID()}`, name: 'Page Ventes', avatarUrl: 'https://cdn.example.test/page.png', connectedById: owner.userId, status: 'active' } });
    await db.order.update({ where: { id: o2.id }, data: { source: 'ai', agentId: agent.id, channelId: channel.id, createdById: null } });
    await db.user.update({ where: { id: owner.userId }, data: { avatarUrl: 'https://cdn.example.test/owner.png' } });
    const sa = await asPlatform(app, 'support');
    const url = `/admin/bo/shops/${owner.workspaceId}/orders`;
    const ids = async (qs: string) => (await sa.get(`${url}?${qs}`).expect(200)).body.data.map((r: any) => r.id) as string[];

    expect(await ids(`createdById=${owner.userId}`)).toEqual([o1.id]);
    expect(await ids(`createdById=${randomUUID()}`)).toEqual([]);
    expect(await ids(`agentId=${agent.id}`)).toEqual([o2.id]);
    expect(await ids(`agentId=${randomUUID()}`)).toEqual([]);
    expect(await ids(`channelId=${channel.id}`)).toEqual([o2.id]);
    // the figures of the period do not follow the list filters (as before)
    expect((await sa.get(`${url}?agentId=${agent.id}`).expect(200)).body.meta.stats.orders).toBe(2);

    const res = (await sa.get(url).expect(200)).body;
    const byHand = res.data.find((r: any) => r.id === o1.id);
    const byAi = res.data.find((r: any) => r.id === o2.id);
    const me = await db.user.findUniqueOrThrow({ where: { id: owner.userId } });
    expect(byHand.createdBy).toEqual({ kind: 'member', id: owner.userId, name: `${me.firstName} ${me.lastName}`.trim(), avatarUrl: 'https://cdn.example.test/owner.png' });
    expect(byAi.createdBy).toEqual({ kind: 'agent', id: agent.id, name: 'Agent Ventes' });
    expect(byAi.page).toEqual({ id: channel.id, name: 'Page Ventes', platform: 'facebook', avatarUrl: 'https://cdn.example.test/page.png' });
    // still no identity of the customer anywhere
    const stored = await db.order.findUniqueOrThrow({ where: { id: o1.id }, select: { clientName: true, clientPhone: true } });
    const text = JSON.stringify(res);
    expect(text).not.toContain(stored.clientName);
    expect(text).not.toContain(stored.clientPhone);

    await sa.get(`${url}?createdById=me`).expect(422);
    await sa.get(`${url}?agentId=1`).expect(422);
    // the right of the route is unchanged
    await owner.get(`${url}?createdById=${owner.userId}`).expect(403);
    await anonymous(app).get(`${url}?agentId=${agent.id}`).expect(401);
  });
});

describe('GET /admin/bo/shops/:id/pages — the pages of a shop, their agent and their last 30 days', () => {
  it('lists the pages with their picture, the agent that answers, its answers, orders, rate and reports; filters and sorts', async () => {
    const owner = await shop();
    const ws = owner.workspaceId;
    const route = await db.aiRoute.findUniqueOrThrow({ where: { capability: 'text' }, include: { primaryModel: true } });
    const agent = await db.agent.create({ data: { workspaceId: ws, name: 'Agent Page', modelId: route.primaryModelId, status: 'active', isActive: true } });
    const k = randomUUID().slice(0, 8);
    const fb = await db.channel.create({ data: { workspaceId: ws, platform: 'facebook', externalId: `fb-${k}`, name: `Alpha ${k}`, avatarUrl: 'https://cdn.example.test/fb.png', connectedById: owner.userId, status: 'active' } });
    const ig = await db.channel.create({ data: { workspaceId: ws, platform: 'instagram', externalId: `ig-${k}#fb-${k}`, name: `Beta ${k}`, connectedById: owner.userId, status: 'needs_reconnect' } });
    await db.agentChannel.create({ data: { agentId: agent.id, channelId: fb.id } });
    const conv = await db.conversation.create({ data: { workspaceId: ws, channelId: fb.id, externalSenderId: randomUUID(), lastMessageAt: new Date() } });
    const run = { workspaceId: ws, agentId: agent.id, modelId: route.primaryModelId, providerId: route.primaryModel.providerId, conversationId: conv.id };
    for (const status of ['ok', 'ok', 'ok', 'handoff'] as const) await db.aiRun.create({ data: { ...run, kind: 'reply', status } });
    await db.aiRun.create({ data: { ...run, kind: 'reply', status: 'error', error: 'provider_error' } });
    // an answer older than 30 days is not counted
    await db.aiRun.create({ data: { ...run, kind: 'reply', status: 'ok', startedAt: new Date(Date.now() - 40 * 86_400_000) } });
    const { order } = await newOrder(owner);
    await db.order.update({ where: { id: order.id }, data: { source: 'ai', agentId: agent.id, channelId: fb.id } });
    await db.report.create({ data: { workspaceId: ws, type: 'conversation', reporterKind: 'merchant_user', reason: 'other', conversationId: conv.id } });

    const sa = await asPlatform(app, 'read');
    const url = `/admin/bo/shops/${ws}/pages`;
    const res = (await sa.get(url).expect(200)).body;
    expect(res.meta).toMatchObject({ page: 1, pageSize: 25, total: 2 });
    expect(res.data).toEqual([
      { id: fb.id, name: `Alpha ${k}`, avatarUrl: 'https://cdn.example.test/fb.png', platform: 'facebook', status: 'active', externalId: `fb-${k}`, pausedReason: null, agent: { id: agent.id, name: 'Agent Page', status: 'active' }, replies: 4, orders: 1, ratePct: 25, reported: 1, connectedAt: expect.any(String), lastMessageAt: expect.any(String) },
      { id: ig.id, name: `Beta ${k}`, platform: 'instagram', status: 'needs_reconnect', externalId: `ig-${k}`, pausedReason: null, agent: null, replies: 0, orders: 0, ratePct: null, reported: 0, connectedAt: expect.any(String), lastMessageAt: null },
    ]);
    // never a token, never the words of a message, never a customer
    expect(JSON.stringify(res)).not.toMatch(/accessToken|clientName|clientPhone|externalSenderId/);

    const ids = async (qs: string) => (await sa.get(`${url}?${qs}`).expect(200)).body.data.map((r: any) => r.id) as string[];
    expect(await ids('platform=instagram')).toEqual([ig.id]);
    expect(await ids('status=needs_reconnect')).toEqual([ig.id]);
    expect(await ids(`agentId=${agent.id}`)).toEqual([fb.id]);
    expect(await ids(`agentId=${randomUUID()}`)).toEqual([]);
    expect(await ids('noAgent=true')).toEqual([ig.id]);
    expect(await ids(`q=beta ${k}`)).toEqual([ig.id]);
    expect(await ids(`q=fb-${k}`)).toEqual([fb.id]);
    // every column sorts, the computed ones too; a page without a value goes last in both directions
    expect(await ids('sort=-name')).toEqual([ig.id, fb.id]);
    expect(await ids('sort=-replies')).toEqual([fb.id, ig.id]);
    expect(await ids('sort=replies')).toEqual([ig.id, fb.id]);
    expect(await ids('sort=ratePct')).toEqual([fb.id, ig.id]);
    expect(await ids('sort=-agent')).toEqual([fb.id, ig.id]);
    expect(await ids('sort=nope')).toEqual([fb.id, ig.id]);
    const paged = (await sa.get(`${url}?pageSize=1&page=2`).expect(200)).body;
    expect(paged.data.map((r: any) => r.id)).toEqual([ig.id]);
    expect(paged.meta).toMatchObject({ page: 2, pageSize: 1, total: 2 });
    // the pages of another shop never show
    const other = await shop();
    expect((await sa.get(`/admin/bo/shops/${other.workspaceId}/pages`).expect(200)).body.data).toEqual([]);
  });

  it('422 on a bad query, 404 on an unknown shop, and the right of the route', async () => {
    const owner = await shop();
    const sa = await asPlatform(app);
    const url = `/admin/bo/shops/${owner.workspaceId}/pages`;
    expect((await sa.get(`${url}?platform=tiktok`).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    await sa.get(`${url}?status=sleeping`).expect(422);
    await sa.get(`${url}?agentId=1`).expect(422);
    await sa.get(`${url}?noAgent=maybe`).expect(422);
    await sa.get(`${url}?pageSize=1000`).expect(422);
    await sa.get(`${url}?accessToken=1`).expect(422);
    await sa.get(`/admin/bo/shops/${randomUUID()}/pages`).expect(404);
    await sa.get('/admin/bo/shops/not-a-uuid/pages').expect(404);
    for (const role of PLATFORM_ROLES) await (await asPlatform(app, role)).get(url).expect(200);
    await owner.get(url).expect(403);
    await (await asPlatform(app, 'support', { totpEnabled: false })).get(url).expect(403);
    await anonymous(app).get(url).expect(401);
  });
});

describe('GET /admin/users and /admin/audit-logs — what the lists of a shop read', () => {
  it('an account row carries the photo of the person and the sessions it has open', async () => {
    const a = await shop();
    const sa = await asPlatform(app);
    await db.user.update({ where: { id: a.userId }, data: { avatarUrl: 'https://cdn.example.test/me.png' } });
    const family = randomUUID();
    const token = (n: number, over: Record<string, unknown> = {}) => db.refreshToken.create({ data: { userId: a.userId, familyId: family, tokenHash: `hash-${family}-${n}`, expiresAt: new Date(Date.now() + 86_400_000), ...over } as never });
    await token(1);
    await token(2); // the same browser, renewed: one session
    await token(3, { familyId: randomUUID() });
    await token(4, { familyId: randomUUID(), revokedAt: new Date() }); // signed out
    await token(5, { familyId: randomUUID(), expiresAt: new Date(Date.now() - 1000) }); // expired
    const row = (await sa.get(`/admin/users?workspaceId=${a.workspaceId}`).expect(200)).body.data.find((u: any) => u.id === a.userId);
    expect(row).toMatchObject({ id: a.userId, avatarUrl: 'https://cdn.example.test/me.png', openSessions: 2 });
    // the shop filter of the accounts tab is the id of a shop
    await sa.get('/admin/users?workspaceId=my-shop').expect(422);
    expect((await sa.get(`/admin/users?workspaceId=${randomUUID()}`).expect(200)).body.meta.total).toBe(0);
    await a.get(`/admin/users?workspaceId=${a.workspaceId}`).expect(403);
  });

  it('the journal of a shop is narrowed to a person and to what Djaber’s team wrote (adminOnly)', async () => {
    const a = await shop();
    const sa = await asPlatform(app);
    const t = randomUUID().slice(0, 8);
    const line = (action: string, data: Record<string, unknown>) => db.auditLog.create({ data: { workspaceId: a.workspaceId, action: `${action}.${t}`, entity: 'Product', entityId: randomUUID(), ...data } as never });
    const byOwner = await line('product.update', { actorType: 'user', actorId: a.userId, actorRole: 'owner' });
    const byAdmin = await line('workspace.note', { actorType: 'admin', actorId: sa.userId, actorRole: 'super_admin' });
    await line('stock.sync', { actorType: 'system' });
    const url = `/admin/audit-logs?workspaceId=${a.workspaceId}`;
    const ids = async (qs: string) => (await sa.get(`${url}&${qs}`).expect(200)).body.data.map((r: any) => r.id) as string[];

    expect((await ids('pageSize=100')).length).toBeGreaterThanOrEqual(3);
    expect(await ids('adminOnly=true')).toEqual([byAdmin.id]);
    expect(await ids(`actorId=${a.userId}`)).toContain(byOwner.id);
    expect(await ids(`actorId=${a.userId}`)).not.toContain(byAdmin.id);
    expect(await ids(`actorId=${sa.userId}&adminOnly=true`)).toEqual([byAdmin.id]);
    expect(await ids(`actorId=${a.userId}&adminOnly=true`)).toEqual([]);
    await sa.get(`${url}&adminOnly=maybe`).expect(422);
    await sa.get(`${url}&actorId=someone`).expect(422);
    await a.get(`${url}&adminOnly=true`).expect(403);
  });
});
