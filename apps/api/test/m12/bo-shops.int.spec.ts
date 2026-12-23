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
    expect(Object.keys(row).sort()).toEqual(['courier', 'id', 'number', 'orderedAt', 'page', 'source', 'status', 'total', 'wilayaId']);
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
