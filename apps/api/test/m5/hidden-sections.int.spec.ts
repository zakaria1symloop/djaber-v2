// Decision 2026-10-21 « Accès par section » (04 §17) outside the route guard: notifications, home cards and figures, the
// `actions` of a row, the panels of another page and the WebSocket — plus the read-only member (never the role alone).
import { TenantContext, type NotificationType, type Tx } from '@djaber/db';
import { eventSection, hiddenRoom } from '../../src/core/ws/ws.emitter';
import { WsGateway } from '../../src/core/ws/ws.gateway';
import { NotificationProducer } from '../../src/modules/notifications/notification.producer';
import { asMember, asOperator, asOwner } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { createProduct, drain } from '../support/m2';
import { connectedPage, forbidNetwork, newSender, receive } from '../support/m3';
import { closeOutbox } from '../support/m4';
import { db, newOrder, seedFees } from '../support/m5';

let app: TestApp;
let net: ReturnType<typeof forbidNetwork>;
beforeAll(async () => {
  app = await createTestApp();
  net = forbidNetwork();
});
afterAll(async () => {
  net.restore();
  await closeOutbox();
  await app.close();
});

type Owner = Awaited<ReturnType<typeof asOwner>>;
const operatorWithout = async (owner: Owner, hiddenSections: string[]) => {
  const op = await asOperator(app, owner.workspaceId);
  const m = await db.membership.findFirstOrThrow({ where: { workspaceId: owner.workspaceId, userId: op.userId } });
  await owner.patch(`/workspace/members/${m.id}`, { hiddenSections }).expect(200);
  return op;
};

describe('notifications of a hidden section', () => {
  it('every type is filtered by the page it opens (and the stock alerts by « Stock »), even sent to a named user; the Owner always gets it', async () => {
    const owner = await asOwner(app);
    const noOrders = await operatorWithout(owner, ['orders']);
    const noStock = await operatorWithout(owner, ['stock']);
    const producer = app.app.get(NotificationProducer);
    const users = [owner.userId, noOrders.userId, noStock.userId];
    const emit = async (type: NotificationType, data: Record<string, unknown>) => {
      await TenantContext.runAs(owner.workspaceId, () => db.$transaction((tx) => producer.emit(tx as unknown as Tx, { type, workspaceId: owner.workspaceId, userIds: users, data, key: `${type}:${Math.random()}` })));
      await drain(app, owner.workspaceId);
    };
    const got = async (type: NotificationType) => (await db.notification.findMany({ where: { workspaceId: owner.workspaceId, type }, select: { userId: true } })).map((n) => n.userId).sort();
    await emit('order_ai_created', { number: 'CMD-1', total: 1000, agent: 'Nour', client: 'Karim', channel: 'Page', orderId: '00000000-0000-7000-8000-000000000001' });
    expect(await got('order_ai_created')).toEqual([owner.userId, noStock.userId].sort());
    await emit('stock_low', { product: 'Robe', stock: 2, min: 5, productId: 'p' });
    expect(await got('stock_low')).toEqual([owner.userId, noOrders.userId].sort());
  });
});

describe('home, orders, clients and inbox views', () => {
  it('an operator without « Commandes » sees no order figure, card or panel and no enabled order action', async () => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    const op = await operatorWithout(owner, ['orders']);
    const p = await createProduct(owner, { name: 'Robe', price: 1600, stock: 9 });
    const { order } = await newOrder(owner, {}, p);
    await db.order.update({ where: { id: order.id }, data: { confirmationStatus: 'callback', callbackAt: new Date(Date.now() - 60_000) } });
    const full = (await owner.get('/dashboard/home').expect(200)).body.data;
    expect(full.kpis).toMatchObject({ pipeline: order.total, ordersToConfirm: 1 });
    expect(full.queue.items.some((i: any) => i.kind === 'callback')).toBe(true);
    const h = (await op.get('/dashboard/home').expect(200)).body.data;
    expect(h.kpis).toMatchObject({ revenue30d: null, aiRevenue30d: null, pipeline: null, cashCollected30d: null, orders30d: null, aiOrders30d: null, ordersToConfirm: null, products: { total: 1 } });
    expect(h.queue.items.some((i: any) => i.kind === 'callback')).toBe(false);
    expect(h.quickActions.find((a: any) => a.key === 'new_order')).toMatchObject({ enabled: false, reasonCode: 'FORBIDDEN' });
    expect(h.quickActions.find((a: any) => a.key === 'open_inbox')).toMatchObject({ enabled: true });
    // the same data behind another page
    const clientId = order.client.id;
    expect((await owner.get(`/clients/${clientId}`).expect(200)).body.data.recentOrders).toHaveLength(1);
    expect((await op.get(`/clients/${clientId}`).expect(200)).body.data.recentOrders).toEqual([]);
    expect((await op.get(`/clients/${clientId}/orders`).expect(403)).body.error.code).toBe('FORBIDDEN');
    const page = await connectedPage(owner, app);
    await receive(app, page, newSender(), { text: 'Bonjour' });
    const conv = await db.conversation.findFirstOrThrow({ where: { workspaceId: owner.workspaceId } });
    await db.conversation.update({ where: { id: conv.id }, data: { clientId } });
    expect(JSON.stringify((await owner.get(`/conversations/${conv.id}`).expect(200)).body.data)).toContain(order.number);
    expect(JSON.stringify((await op.get(`/conversations/${conv.id}`).expect(200)).body.data)).not.toContain(order.number);
  });

  it('a read-only administrator: every write action is disabled with READ_ONLY_MEMBER (the buttons answered 403)', async () => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    const { order } = await newOrder(owner);
    const ro = await asMember(app, owner.workspaceId, 'admin', { readOnly: true });
    const h = (await ro.get('/dashboard/home').expect(200)).body.data;
    expect(h.quickActions.find((a: any) => a.key === 'new_order')).toMatchObject({ enabled: false, reasonCode: 'READ_ONLY_MEMBER' });
    expect(h.quickActions.find((a: any) => a.key === 'open_inbox')).toMatchObject({ enabled: true });
    const view = (await ro.get(`/orders/${order.id}`).expect(200)).body.data;
    const on = view.actions.filter((a: any) => a.enabled).map((a: any) => a.key);
    for (const k of ['confirm', 'cancel', 'edit']) expect(on).not.toContain(k);
    expect(view.actions.some((a: any) => a.reasonCode === 'READ_ONLY_MEMBER')).toBe(true);
    const client = (await ro.get(`/clients/${order.client.id}`).expect(200)).body.data;
    expect(client.actions.find((a: any) => a.key === 'edit')?.enabled ?? false).toBe(false);
  });
});

describe('WebSocket', () => {
  it('resync returns nothing of a hidden section; the events of a section are told apart', async () => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    const op = await operatorWithout(owner, ['orders']);
    const since = new Date(Date.now() - 60_000).toISOString();
    const { order } = await newOrder(owner);
    const gateway = app.app.get(WsGateway);
    const resync = (userId: string) => gateway.resyncData({ sub: userId, wid: owner.workspaceId, exp: Date.now() / 1000 + 60 } as never, { since });
    expect((await resync(owner.userId)).orders.map((o: any) => o.id)).toContain(order.id);
    expect((await resync(op.userId)).orders).toEqual([]);
    expect([eventSection('order.updated'), eventSection('conversation.updated'), eventSection('message.created'), eventSection('shipment.updated'), eventSection('member.updated')]).toEqual(['orders', 'inbox', 'inbox', 'delivery', null]);
    expect(hiddenRoom('ws:1', 'orders')).toBe('ws:1:hidden:orders');
  });
});
