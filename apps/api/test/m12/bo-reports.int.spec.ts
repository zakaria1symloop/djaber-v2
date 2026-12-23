// New back office — « Rapports » (docs/specs/15-back-office-v3.md §5.8, Figma BO-11 … BO-11i): `admin/bo/reports/<tab>`.
// The database is shared with the other suites: a test reads the figures of ITS OWN shop (filter `workspaceId`) or
// asserts a difference, never a platform total.
import { randomUUID } from 'node:crypto';
import { rawPrisma as db } from '@djaber/db';
import type { BoReportsKpiDto, BoReportsMeta } from '@djaber/shared';
import { anonymous, asOwner, asPlatform, type Actor } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { forbidNetwork } from '../support/m3';
import { idem, newOrder, seedFees } from '../support/m5';
import { agents } from '../support/m9';
import { drainAll, PLATFORM_ROLES } from '../support/m10-ops';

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

const TABS = ['overview', 'shops', 'sales', 'ai', 'delivery', 'social', 'revenue', 'customers'] as const;
const tag = () => randomUUID().slice(0, 8);
const read = async (a: Actor, url: string): Promise<{ data: any[]; meta: BoReportsMeta & { page: number; pageSize: number; total: number } & Record<string, any> }> => (await a.get(`/admin/bo/reports/${url}`).expect(200)).body;
const kpis = (meta: { kpis: BoReportsKpiDto[] }) => Object.fromEntries(meta.kpis.map((k) => [k.key, k.value]));
const today = () => new Date(Date.now() + 3_600_000).toISOString().slice(0, 10);

/**
 * A shop on the Pro plan with, today: 3 orders in Algiers (one delivered — placed by the AI, marked 5/5 —, one returned,
 * one new), 3 parcels (ZR Express delivered and returned, Yalidine failed), a Facebook page with 2 messages received and
 * one answer of the AI and one of a person, 2 charged AI replies, 3 credits used, one paid and one unpaid invoice.
 */
const shopWithActivity = async () => {
  const owner = await asOwner(app, 'pro');
  const k = tag();
  const name = `Rapport ${k}`;
  await db.workspace.update({ where: { id: owner.workspaceId }, data: { name, senderWilayaId: 16 } });
  await seedFees(app, owner.workspaceId);
  const { order: o1 } = await newOrder(owner);
  const { order: o2 } = await newOrder(owner);
  const { order: o3 } = await newOrder(owner);
  const now = new Date();
  const channel = await db.channel.create({ data: { workspaceId: owner.workspaceId, platform: 'facebook', externalId: `page-${k}`, name: `Page ${k}`, connectedById: owner.userId, status: 'active' } });
  const conv = await db.conversation.create({ data: { workspaceId: owner.workspaceId, channelId: channel.id, externalSenderId: randomUUID() } });
  await db.order.update({ where: { id: o1.id }, data: { status: 'delivered', source: 'ai', channelId: channel.id, confirmedAt: now, shippedAt: now, deliveredAt: now, reviewRating: 5, reviewAnsweredAt: now } });
  await db.order.update({ where: { id: o2.id }, data: { status: 'returned', confirmedAt: now, shippedAt: now } });
  const parcel = (orderId: string, provider: 'zrexpress' | 'yalidine', status: 'delivered' | 'returned' | 'failed', courierCost: number | null = null) =>
    db.shipment.create({ data: { workspaceId: owner.workspaceId, orderId, provider, status, publicTrackingToken: randomUUID(), codAmount: 4500, courierCost } });
  const fee = (await db.order.findUniqueOrThrow({ where: { id: o1.id }, select: { deliveryFee: true } })).deliveryFee;
  await parcel(o1.id, 'zrexpress', 'delivered', fee + 150);
  await parcel(o2.id, 'zrexpress', 'returned');
  await parcel(o3.id, 'yalidine', 'failed');
  const message = (direction: 'in' | 'out', author: 'customer' | 'ai' | 'human') => db.message.create({ data: { workspaceId: owner.workspaceId, conversationId: conv.id, direction, author, text: `SECRET-${k}` } });
  await message('in', 'customer');
  await message('in', 'customer');
  await message('out', 'ai');
  await message('out', 'human');
  const [agent] = await agents(owner.workspaceId, 1);
  const route = await db.aiRoute.findUniqueOrThrow({ where: { capability: 'text' }, include: { primaryModel: true } });
  const run = { workspaceId: owner.workspaceId, agentId: agent!.id, modelId: route.primaryModelId, providerId: route.primaryModel.providerId, conversationId: conv.id };
  await db.aiRun.create({ data: { ...run, kind: 'reply', status: 'ok', inputTokens: 1000, outputTokens: 200, creditsCharged: 1 } });
  await db.aiRun.create({ data: { ...run, kind: 'reply', status: 'handoff', inputTokens: 2000, outputTokens: 100, creditsCharged: 1 } });
  await db.aiRun.create({ data: { ...run, kind: 'reply', status: 'error', error: 'provider_error' } });
  await db.creditLedger.create({ data: { workspaceId: owner.workspaceId, action: 'text_reply', kind: 'debit', credits: -3, balanceAfter: 0, idempotencyKey: `rep-${k}` } });
  const sub = await db.subscription.findFirstOrThrow({ where: { workspaceId: owner.workspaceId }, orderBy: { createdAt: 'desc' } });
  const invoice = await db.invoice.create({ data: { workspaceId: owner.workspaceId, number: `FAC-${k}`, kind: 'subscription', subscriptionId: sub.id, amount: 2900, status: 'paid', method: 'manual_ccp', paidAt: now, lines: [] } });
  await db.billingPayment.create({ data: { workspaceId: owner.workspaceId, invoiceId: invoice.id, subscriptionId: sub.id, amount: 2900, status: 'paid', provider: 'manual', providerCheckoutId: `manual-${k}`, paidAt: now } });
  await db.invoice.create({ data: { workspaceId: owner.workspaceId, number: `FAC-${k}-2`, kind: 'subscription', subscriptionId: sub.id, amount: 1900, status: 'unpaid', lines: [] } });
  return { owner, k, name, orders: [o1, o2, o3], channel, model: route.primaryModel, fee };
};

describe('GET /admin/bo/reports/overview — Vue d’ensemble', () => {
  it('gives the figures, the orders per day and one line per shop, without a customer', async () => {
    const sa = await asPlatform(app);
    const before = kpis((await read(sa, 'overview')).meta);
    const s = await shopWithActivity();
    const ws = s.owner.workspaceId;
    const total = s.orders[0]!.total as number;

    const res = await read(sa, `overview?workspaceId=${ws}`);
    expect(res.meta).toMatchObject({ page: 1, pageSize: 25, total: 1, groupBy: null, previous: null, range: { days: 30, to: today() } });
    expect(res.data).toEqual([
      { id: ws, name: s.name, planSlug: 'pro', planName: expect.any(String), wilaya: { id: 16, code: '16', name: expect.any(String) }, orders: 3, deliveredPct: 50, returnedPct: 50, revenue: total, aiOrders: 1, aiPct: 33.3, credits: 3, rating: 5 },
    ]);
    expect(kpis(res.meta)).toEqual({
      activeShops: 1,
      orders: 3,
      shopRevenue: total,
      aiOrders: 1,
      deliveryRate: 50,
      djaberRevenue: 2900,
      newShops: 1,
      lostShops: 0,
      avgBasket: expect.any(Number),
      returnRate: 50,
      messagesIn: 2,
      rating: 5,
    });
    // one bar per day of the period, the last one is today
    expect(res.meta.chart).toMatchObject({ bucket: 'day', unit: 'count' });
    expect(res.meta.chart.points).toHaveLength(30);
    expect(res.meta.chart.points.at(-1)).toEqual({ key: today(), value: 3, previous: null });

    // the platform totals moved by exactly this shop
    const after = kpis((await read(sa, 'overview')).meta);
    expect(after.orders! - before.orders!).toBe(3);
    expect(after.djaberRevenue! - before.djaberRevenue!).toBe(2900);
    expect(after.activeShops! - before.activeShops!).toBe(1);

    // compared with the 30 days before: a figure of the period has a « before », a figure read today has none
    const cmp = await read(sa, `overview?workspaceId=${ws}&compare=true`);
    expect(cmp.meta.previous).toMatchObject({ days: 30 });
    expect(cmp.meta.kpis.find((x) => x.key === 'orders')).toEqual({ key: 'orders', unit: 'count', value: 3, previous: 0 });
    expect(cmp.meta.kpis.find((x) => x.key === 'activeShops')?.previous).toBeNull();
    expect(cmp.meta.chart.points.at(-1)).toEqual({ key: today(), value: 3, previous: 0 });

    // search by the name of the shop; `%` and `_` are characters, not wildcards
    expect((await read(sa, `overview?q=${s.k}`)).data.map((r) => r.id)).toEqual([ws]);
    expect((await read(sa, `overview?q=${encodeURIComponent('%%')}`)).meta.total).toBe(0);
    // filters of the shop: its plan, its wilaya, a page connected on a network
    expect((await read(sa, `overview?q=${s.k}&planSlug=pro&wilayaId=16&platform=facebook`)).meta.total).toBe(1);
    expect((await read(sa, `overview?q=${s.k}&planSlug=starter`)).meta.total).toBe(0);
    expect((await read(sa, `overview?q=${s.k}&platform=instagram`)).meta.total).toBe(0);
    // sort on a column of the table
    expect((await read(sa, 'overview?sort=-revenue&pageSize=25')).data.length).toBeGreaterThan(0);

    // never the customer's name or phone, nor the words of a message
    const stored = await db.order.findUniqueOrThrow({ where: { id: s.orders[0]!.id }, select: { clientName: true, clientPhone: true } });
    const text = JSON.stringify(cmp) + JSON.stringify(res);
    expect(text).not.toContain(stored.clientName);
    expect(text).not.toContain(stored.clientPhone);
  });
});

describe('GET /admin/bo/reports/shops — Boutiques', () => {
  it('lists the shops with their plan, their orders, their revenue and their AI replies; the new shops per week', async () => {
    const sa = await asPlatform(app, 'read');
    const before = kpis((await read(sa, 'shops')).meta);
    const s = await shopWithActivity();
    const res = await read(sa, `shops?q=${s.k}`);
    expect(res.data).toEqual([
      { id: s.owner.workspaceId, name: s.name, planSlug: 'pro', planName: expect.any(String), createdAt: expect.any(String), orders: 3, revenue: s.orders[0]!.total, aiReplies: 2, lastActivityAt: expect.any(String) },
    ]);
    expect(res.meta.kpis.map((x) => x.key)).toEqual(['newShops', 'departures', 'active7d', 'noOrders']);
    expect(res.meta.chart.bucket).toBe('week');
    expect(res.meta.chart.points.reduce((n, p) => n + p.value, 0)).toBe(kpis(res.meta).newShops);
    const after = kpis(res.meta);
    expect(after.newShops! - before.newShops!).toBe(1);
    expect(after.active7d! - before.active7d!).toBe(1);
    // created today ⇒ inside a « created between » of today, outside one that ended yesterday
    expect((await read(sa, `shops?q=${s.k}&createdFrom=${today()}&createdTo=${today()}`)).meta.total).toBe(1);
    expect((await read(sa, `shops?q=${s.k}&createdTo=2020-01-01`)).meta.total).toBe(0);
    // a shop that went back to the free plan after a paid one is a departure
    const free = await db.plan.findUniqueOrThrow({ where: { slug: 'free' } });
    await db.subscription.updateMany({ where: { workspaceId: s.owner.workspaceId }, data: { status: 'expired', createdAt: new Date(Date.now() - 40 * 86_400_000) } });
    await db.subscription.create({ data: { workspaceId: s.owner.workspaceId, planId: free.id, status: 'active', billingCycle: 'none', appliedPrice: 0, currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000) } });
    const gone = kpis((await read(sa, 'shops')).meta);
    expect(gone.departures! - before.departures!).toBe(1);
  });
});

describe('GET /admin/bo/reports/sales — Ventes & commandes', () => {
  it('follows the orders of the period to the delivery, grouped by wilaya, shop, plan or source', async () => {
    const sa = await asPlatform(app, 'support');
    const s = await shopWithActivity();
    const ws = s.owner.workspaceId;
    const total = s.orders[0]!.total as number;

    const byShop = await read(sa, `sales?groupBy=shop&workspaceId=${ws}`);
    expect(byShop.meta.groupBy).toBe('shop');
    expect(byShop.data).toEqual([{ key: ws, label: s.name, sub: expect.any(String), orders: 3, confirmedPct: 66.7, deliveredPct: 33.3, returnedPct: 33.3, sales: total, basket: expect.any(Number) }]);
    expect(kpis(byShop.meta)).toMatchObject({ orders: 3, confirmedPct: 66.7, deliveredPct: 33.3, returnedPct: 33.3, shopRevenue: total });
    expect(byShop.meta.chart.points.at(-1)).toMatchObject({ key: today(), value: 3 });

    // default: one line per wilaya of delivery
    const byWilaya = await read(sa, `sales?workspaceId=${ws}`);
    expect(byWilaya.meta.groupBy).toBe('wilaya');
    expect(byWilaya.data).toEqual([expect.objectContaining({ key: '16', sub: '16', orders: 3 })]);
    expect((await read(sa, `sales?workspaceId=${ws}&wilayaId=31`)).meta.total).toBe(0);

    const bySource = await read(sa, `sales?groupBy=source&workspaceId=${ws}&sort=-orders`);
    expect(bySource.data.map((r) => [r.key, r.orders])).toEqual([['manual', 2], ['ai', 1]]);
    expect((await read(sa, `sales?groupBy=source&workspaceId=${ws}&source=ai`)).data.map((r) => r.key)).toEqual(['ai']);
    expect((await read(sa, `sales?groupBy=plan&workspaceId=${ws}`)).data.map((r) => r.key)).toEqual(['pro']);
    // the orders that went with a delivery company
    expect(kpis((await read(sa, `sales?workspaceId=${ws}&courier=yalidine`)).meta).orders).toBe(1);
  });
});

describe('GET /admin/bo/reports/ai — IA', () => {
  it('counts the replies, the orders of the AI and what they cost, per plan, shop or model', async () => {
    const sa = await asPlatform(app, 'support');
    const s = await shopWithActivity();
    const ws = s.owner.workspaceId;
    const res = await read(sa, `ai?groupBy=shop&workspaceId=${ws}`);
    expect(res.meta.rates).toMatchObject({ usdToDzd: expect.any(Number), creditPriceDzd: expect.any(Number) });
    expect(res.data).toEqual([
      { key: ws, label: s.name, sub: expect.any(String), shops: 1, replies: 2, aiOrders: 1, ratePct: 50, credits: 2, costUsd: expect.any(Number), costDzd: expect.any(Number), creditsValue: Math.round(2 * res.meta.rates.creditPriceDzd), marginPct: expect.any(Number) },
    ]);
    // 3 000 tokens in and 300 out at the provider's price of the model
    const usd = (3000 * Number(s.model.inputPricePerM) + 300 * Number(s.model.outputPricePerM)) / 1e6;
    expect(res.meta.costUsd).toBeCloseTo(usd, 2);
    expect(kpis(res.meta)).toMatchObject({ aiReplies: 2, aiOrders: 1, aiRate: 50, aiRating: 5, aiCost: Math.round(usd * res.meta.rates.usdToDzd) });
    expect(res.meta.chart.points.at(-1)).toMatchObject({ key: today(), value: 2 });

    expect((await read(sa, `ai?workspaceId=${ws}`)).data.map((r) => [r.key, r.replies])).toEqual([['pro', 2]]);
    // an order has no model: per model, the orders of the AI are not attributed
    const byModel = await read(sa, `ai?groupBy=model&workspaceId=${ws}`);
    expect(byModel.data).toEqual([expect.objectContaining({ key: s.model.id, replies: 2, aiOrders: null, ratePct: null })]);
    expect(kpis(byModel.meta)).toMatchObject({ aiReplies: 2, aiOrders: null });
    expect((await read(sa, `ai?groupBy=shop&workspaceId=${ws}&platform=instagram`)).meta.total).toBe(0);
    expect((await read(sa, `ai?groupBy=shop&workspaceId=${ws}&platform=facebook&modelId=${s.model.id}`)).data[0]).toMatchObject({ replies: 2, aiOrders: null });
  });
});

describe('GET /admin/bo/reports/delivery — Livraison', () => {
  it('counts the parcels per delivery company, what the customers paid and what the shops paid from their pocket', async () => {
    const sa = await asPlatform(app, 'moderator');
    const s = await shopWithActivity();
    const ws = s.owner.workspaceId;
    const res = await read(sa, `delivery?workspaceId=${ws}`);
    expect(res.meta.total).toBe(2);
    expect(res.data).toEqual([
      { key: 'zrexpress', shops: 1, parcels: 2, deliveredPct: 50, returnedPct: 50, avgDays: expect.any(Number), failed: 0, outOfPocket: 150 },
      { key: 'yalidine', shops: 1, parcels: 1, deliveredPct: 0, returnedPct: 0, avgDays: null, failed: 1, outOfPocket: null },
    ]);
    expect(kpis(res.meta)).toMatchObject({ parcels: 3, parcelsDeliveredPct: 33.3, parcelsReturnedPct: 33.3, customerFees: s.fee * 3, outOfPocket: 150 });
    expect(res.meta.chart).toEqual({ bucket: 'category', unit: 'count', points: [{ key: 'zrexpress', value: 2, previous: null }, { key: 'yalidine', value: 1, previous: null }] });
    expect((await read(sa, `delivery?workspaceId=${ws}&courier=yalidine`)).data.map((r) => r.key)).toEqual(['yalidine']);
    expect((await read(sa, `delivery?workspaceId=${ws}&sort=parcels`)).data.map((r) => r.key)).toEqual(['yalidine', 'zrexpress']);
    expect((await read(sa, `delivery?workspaceId=${ws}&mode=stopdesk`)).meta.total).toBe(0);

    // an order the shop delivered itself, without a parcel, is a parcel of « Livraison propre »
    const { order } = await newOrder(s.owner);
    await db.order.update({ where: { id: order.id }, data: { status: 'delivered', confirmedAt: new Date(), deliveredAt: new Date() } });
    expect((await read(sa, `delivery?workspaceId=${ws}&courier=manual`)).data).toEqual([expect.objectContaining({ key: 'manual', parcels: 1, deliveredPct: 100 })]);
  });
});

describe('GET /admin/bo/reports/social — Réseaux sociaux', () => {
  it('counts the messages received and answered per page, and the hours customers write at', async () => {
    const sa = await asPlatform(app, 'read');
    const s = await shopWithActivity();
    const ws = s.owner.workspaceId;
    const res = await read(sa, `social?workspaceId=${ws}`);
    expect(res.data).toEqual([{ id: s.channel.id, name: `Page ${s.k}`, platform: 'facebook', shop: { id: ws, name: s.name }, messages: 2, aiPct: 50, conversations: 1, orders: 1, ratePct: 100 }]);
    expect(kpis(res.meta)).toEqual({ messagesIn: 2, aiAnsweredPct: 50, conversations: 1, facebookPct: 100, instagramPct: 0, outsideWindowPct: 0 });
    expect(res.meta.chart.bucket).toBe('hour');
    expect(res.meta.chart.points.map((p) => p.key)).toEqual(Array.from({ length: 24 }, (_, h) => String(h)));
    expect(res.meta.chart.points.reduce((n, p) => n + p.value, 0)).toBe(2);
    expect((await read(sa, `social?workspaceId=${ws}&platform=instagram`)).meta.total).toBe(0);
    expect((await read(sa, `social?q=${s.k}`)).data.map((r) => r.id)).toEqual([s.channel.id]);
    // the words of the customers never leave
    expect(JSON.stringify(res)).not.toContain('SECRET-');
  });
});

describe('GET /admin/bo/reports/revenue — Revenus Djaber', () => {
  it('gives what the platform received per offer, what is left to receive and the revenue of the last months', async () => {
    const finance = await asPlatform(app, 'finance');
    const s = await shopWithActivity();
    const ws = s.owner.workspaceId;
    const res = await read(finance, `revenue?workspaceId=${ws}`);
    expect(res.data).toEqual([{ key: expect.stringMatching(/^plan:pro:/), kind: 'plan', planSlug: 'pro', label: expect.any(String), cycle: expect.any(String), shops: 1, revenue: 2900, sharePct: 100, unpaid: 1900, newSubs: 1, departures: 0 }]);
    expect(kpis(res.meta)).toMatchObject({ djaberRevenue: 2900, subscriptionsRevenue: 2900, packsRevenue: 0, unpaid: 1900, aiCost: expect.any(Number) });
    expect(res.meta.chart).toMatchObject({ bucket: 'month', unit: 'money' });
    expect(res.meta.chart.points).toHaveLength(6);
    expect(res.meta.chart.points.at(-1)).toEqual({ key: today().slice(0, 7), value: 2900, previous: null });
    // by way of paying: the invoice was paid by CCP
    expect(kpis((await read(finance, `revenue?workspaceId=${ws}&method=manual_ccp`)).meta).djaberRevenue).toBe(2900);
    expect((await read(finance, `revenue?workspaceId=${ws}&method=cib`)).data.filter((r) => r.revenue > 0)).toEqual([]);
    // a payment that failed is not revenue
    await db.billingPayment.create({ data: { workspaceId: ws, amount: 7000, status: 'failed', provider: 'manual', providerCheckoutId: `manual-${tag()}` } });
    expect(kpis((await read(finance, `revenue?workspaceId=${ws}`)).meta).djaberRevenue).toBe(2900);
  });
});

describe('GET /admin/bo/reports/customers — Clients finaux', () => {
  it('counts the buyers per wilaya and the marks after delivery — never a person', async () => {
    const sa = await asPlatform(app, 'support');
    const s = await shopWithActivity();
    const ws = s.owner.workspaceId;
    const client = await db.client.findFirstOrThrow({ where: { workspaceId: ws } });
    await db.customerBlock.create({ data: { workspaceId: ws, clientId: client.id, phone: client.phone } });
    await db.dataDeletionRequest.create({ data: { confirmationCode: `del-${s.k}`, workspaceId: ws } });

    const res = await read(sa, `customers?workspaceId=${ws}`);
    expect(res.data).toHaveLength(1);
    expect(Object.keys(res.data[0]).sort()).toEqual(['clients', 'code', 'deliveredPct', 'key', 'label', 'orders', 'rating', 'returnedPct', 'returningPct']);
    expect(res.data[0]).toMatchObject({ key: '16', code: '16', clients: 3, orders: 3, deliveredPct: 33.3, returnedPct: 33.3, rating: 5 });
    expect(kpis(res.meta)).toMatchObject({ clients: 3, newClients: 3, rating: 5, blocked: 1, deletionRequests: 1 });
    expect(res.meta.chart).toEqual({ bucket: 'category', unit: 'count', points: [1, 2, 3, 4, 5].map((n) => ({ key: String(n), value: n === 5 ? 1 : 0, previous: null })) });
    expect((await read(sa, `customers?workspaceId=${ws}&rating=5`)).data[0]).toMatchObject({ orders: 1 });
    expect((await read(sa, `customers?workspaceId=${ws}&rating=1`)).meta.total).toBe(0);

    const people = await db.client.findMany({ where: { workspaceId: ws }, select: { name: true, phone: true } });
    const text = JSON.stringify(res);
    for (const p of people) {
      if (p.name) expect(text).not.toContain(p.name);
      if (p.phone) expect(text).not.toContain(p.phone);
    }
  });
});

describe('admin/bo/reports — parameters and rights', () => {
  it('refuses a period, a filter, a sort or a parameter it does not know with 422 VALIDATION_ERROR', async () => {
    const sa = await asPlatform(app);
    const bad = async (url: string, field?: string) => {
      const res = await sa.get(`/admin/bo/reports/${url}`).expect(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      if (field) expect(Object.keys(res.body.error.fields ?? {})).toContain(field);
    };
    for (const tab of TABS) {
      await bad(`${tab}?period=12d`, 'period');
      await bad(`${tab}?from=2026-12-01`, 'to');
      await bad(`${tab}?from=2026-12-10&to=2026-12-01`, 'to');
      await bad(`${tab}?from=2025-01-01&to=2026-12-01`, 'to');
      await bad(`${tab}?from=01/12/2026&to=2026-12-10`, 'from');
      await bad(`${tab}?workspaceId=1`);
      await bad(`${tab}?sort=password`);
      await bad(`${tab}?pageSize=1000`);
      await bad(`${tab}?clientPhone=0555123456`);
    }
    await bad('sales?groupBy=client', 'groupBy');
    await bad('ai?groupBy=agent', 'groupBy');
    await bad('delivery?courier=dhl');
    await bad('customers?rating=6');
    await bad('exports?status=ready');
    // the longest range is 366 days
    await sa.get('/admin/bo/reports/sales?from=2026-01-01&to=2027-01-01').expect(200);
    await bad('sales?from=2026-01-01&to=2027-01-02', 'to');
  });

  it('every platform role reads the tabs; a merchant and a visitor never', async () => {
    const owner = await asOwner(app);
    for (const tab of [...TABS, 'exports']) {
      // every `admin.<area>.read` key is held by every platform role (01 §3.2): no platform role is refused a read
      for (const role of PLATFORM_ROLES) await (await asPlatform(app, role)).get(`/admin/bo/reports/${tab}`).expect(200);
      expect((await owner.get(`/admin/bo/reports/${tab}`).expect(403)).body.error.code).toBe('FORBIDDEN');
      await anonymous(app).get(`/admin/bo/reports/${tab}`).expect(401);
    }
    expect((await owner.post('/admin/bo/reports/exports', { report: 'sales' }).set(idem()).expect(403)).body.error.code).toBe('FORBIDDEN');
    await anonymous(app).post('/admin/bo/reports/exports', { report: 'sales' }).expect(401);
  });
});

describe('admin/bo/reports/exports — Exports', () => {
  it('prepares the table of a report as a CSV file, lists it with who asked, audits it', async () => {
    const sa = await asPlatform(app);
    const s = await shopWithActivity();
    const ws = s.owner.workspaceId;
    const created = await sa.post('/admin/bo/reports/exports', { report: 'sales', query: { groupBy: 'shop', workspaceId: ws, period: '7d', page: 3 } }).set(idem()).expect(202);
    const jobId: string = created.body.data.jobId;
    expect(await db.auditLog.count({ where: { action: 'report.export', entityId: jobId, actorId: sa.userId } })).toBe(1);

    const waiting = await read(sa, `exports?requestedById=${sa.userId}`);
    expect(waiting.data).toEqual([expect.objectContaining({ id: jobId, report: 'sales', format: 'csv', to: today(), status: 'queued', rows: null, resultUrl: null })]);
    expect(waiting.meta.requesters).toEqual(expect.arrayContaining([expect.objectContaining({ id: sa.userId })]));

    await drainAll(app, ['job']);
    const done = await read(sa, `exports?requestedById=${sa.userId}&report=sales&status=done`);
    expect(done.data).toEqual([expect.objectContaining({ id: jobId, status: 'done', rows: 1, resultUrl: expect.any(String), requestedBy: expect.objectContaining({ id: sa.userId }) })]);
    expect((await read(sa, `exports?requestedById=${sa.userId}&report=revenue`)).meta.total).toBe(0);
    // the file holds the line of the shop, not a customer
    const job = await db.job.findUniqueOrThrow({ where: { id: jobId } });
    expect(job.result).toMatchObject({ format: 'csv', report: 'sales', rows: 1, total: 1, truncated: false });
    // the same file is listed for another administrator, who gets a link only with the right to export it
    const support = await asPlatform(app, 'support');
    expect((await read(support, `exports?requestedById=${sa.userId}`)).data).toEqual([expect.objectContaining({ id: jobId, status: 'done', resultUrl: null })]);

    // the same request sent twice is one export
    const key = idem();
    const a = await sa.post('/admin/bo/reports/exports', { report: 'customers', query: { workspaceId: ws } }).set(key).expect(202);
    const b = await sa.post('/admin/bo/reports/exports', { report: 'customers', query: { workspaceId: ws } }).set(key).expect(202);
    expect(b.body.data.jobId).toBe(a.body.data.jobId);
  });

  it('refuses a report or parameters it does not know (422) and an administrator without the right to export (403)', async () => {
    const sa = await asPlatform(app);
    const post = (a: Actor, body: object) => a.post('/admin/bo/reports/exports', body).set(idem());
    expect((await post(sa, { report: 'exports' }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    expect((await post(sa, { report: 'sales', query: { period: '12d' } }).expect(422)).body.error).toMatchObject({ code: 'VALIDATION_ERROR', fields: { 'query.period': expect.any(String) } });
    expect((await post(sa, { report: 'sales', query: { from: '2026-12-10', to: '2026-12-01' } }).expect(422)).body.error).toMatchObject({ code: 'VALIDATION_ERROR', fields: { 'query.to': 'validation.end_before_start' } });
    expect((await post(sa, { report: 'sales', query: { clientPhone: '0555' } }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');

    // reading a table and leaving with a file are two rights: support and the read-only role read, they do not export
    for (const role of ['support', 'moderator', 'read']) {
      const a = await asPlatform(app, role);
      for (const report of ['sales', 'revenue']) expect((await post(a, { report }).expect(403)).body.error.code).toBe('FORBIDDEN');
    }
    // finance exports the money of the platform (`admin.billing.write`), not the other reports
    const finance = await asPlatform(app, 'finance');
    await post(finance, { report: 'revenue' }).expect(202);
    expect((await post(finance, { report: 'overview' }).expect(403)).body.error.code).toBe('FORBIDDEN');
    await drainAll(app, ['job']);
  });
});
