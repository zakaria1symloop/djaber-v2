// M12 back office V3 — « Paiements » (docs/specs/15-back-office-v3.md §5.5, BO-06 to BO-06e): the figures above the tabs
// (`GET /admin/bo/payments/summary`) and the filters / sorts the screen added to the existing billing lists
// (`admin/subscriptions`, `admin/invoices`, `admin/credit-packs/purchases`, `admin/promo-codes`).
import { randomUUID } from 'node:crypto';
import { rawPrisma as db } from '@djaber/db';
import { asOwner, asPlatform } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { forbidNetwork } from '../support/m3';
import { DAY, makePaid, packBySlug } from '../support/m9';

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

const number = () => `T-${randomUUID().slice(0, 8)}`;
/** Rows created in one test get distinct creation instants: `ago(3)` is older than `ago(1)`. */
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000);
const summary = async (a: Awaited<ReturnType<typeof asPlatform>>) => (await a.get('/admin/bo/payments/summary').expect(200)).body.data;
/** A shop on a paid plan that pays by hand (transfer / CCP / cash). */
const manualShop = async (slug = 'starter') => {
  const owner = await asOwner(app);
  const sub = await makePaid(app, owner.workspaceId, slug);
  await db.subscription.update({ where: { id: sub.id }, data: { provider: 'manual' } });
  return { owner, sub };
};

describe('GET /admin/bo/payments/summary', () => {
  it('counts and sums what the tabs list: subscriptions, what waits for a payment record, money received, packs, promo codes', async () => {
    const fin = await asPlatform(app, 'finance');
    const before = await summary(fin);
    expect(before).toMatchObject({
      counts: { subscriptions: expect.any(Number), toRecord: expect.any(Number), promoCodes: expect.any(Number) },
      collectedThisMonth: expect.any(Number),
      invoices: { year: expect.any(Number), yearCount: expect.any(Number), unpaidCount: expect.any(Number), toReceive: expect.any(Number) },
      toRecord: { count: expect.any(Number), amount: expect.any(Number) },
      packPurchases: { monthCount: expect.any(Number), monthAmount: expect.any(Number), creditsSold: expect.any(Number), byChannel: { web: expect.any(Number), google_play: expect.any(Number), app_store: expect.any(Number) } },
      promoCodes: { total: expect.any(Number), active: expect.any(Number), redemptionsThisMonth: expect.any(Number) },
    });
    expect(before.counts.toRecord).toBe(before.toRecord.count);
    expect(before.counts.promoCodes).toBe(before.promoCodes.total);

    // a shop that pays by hand: one unpaid invoice (1 900, 400 already received) and its coming renewal (1 900)
    const { owner, sub } = await manualShop();
    const unpaid = await db.invoice.create({ data: { workspaceId: owner.workspaceId, number: number(), kind: 'subscription', status: 'unpaid', amount: 1900, lines: [], subscriptionId: sub.id } });
    await db.invoice.create({ data: { workspaceId: owner.workspaceId, number: number(), kind: 'subscription', status: 'upcoming', amount: 1900, lines: [], subscriptionId: sub.id, dueAt: new Date(Date.now() + 5 * DAY) } });
    await db.billingPayment.create({ data: { workspaceId: owner.workspaceId, invoiceId: unpaid.id, amount: 400, status: 'paid', provider: 'manual', providerCheckoutId: `manual:${randomUUID()}`, reference: 'CCP 0021', paidAt: new Date() } });
    // a shop that pays by card: its coming renewal waits for nobody's record
    const card = await asOwner(app);
    const cardSub = await makePaid(app, card.workspaceId, 'starter');
    await db.invoice.create({ data: { workspaceId: card.workspaceId, number: number(), kind: 'subscription', status: 'upcoming', amount: 1900, lines: [], subscriptionId: cardSub.id } });
    // a credited pack bought on the site, a promo code with one use left and one used up
    const pack = await packBySlug('pack-500').catch(() => db.creditPack.findFirstOrThrow());
    await db.creditPackPurchase.create({ data: { workspaceId: owner.workspaceId, creditPackId: pack.id, channel: 'web', status: 'credited', amount: 500, purchasedById: owner.userId, creditedAt: new Date() } });
    await db.creditPackPurchase.create({ data: { workspaceId: owner.workspaceId, creditPackId: pack.id, channel: 'app_store', status: 'failed', amount: 500, purchasedById: owner.userId } });
    const live = await db.promoCode.create({ data: { code: `BO${Date.now()}A`, kind: 'percent_discount', value: 20, maxUses: 2, createdById: fin.userId } });
    const used = await db.promoCode.create({ data: { code: `BO${Date.now()}B`, kind: 'credits', value: 50, maxUses: 1, createdById: fin.userId } });
    await db.promoRedemption.create({ data: { promoCodeId: used.id, workspaceId: owner.workspaceId, userId: owner.userId } });

    const after = await summary(fin);
    expect(after.counts.subscriptions - before.counts.subscriptions).toBe(2);
    expect(after.toRecord.count - before.toRecord.count).toBe(2);
    expect(after.toRecord.amount - before.toRecord.amount).toBe(1900 - 400 + 1900);
    expect(after.invoices.unpaidCount - before.invoices.unpaidCount).toBe(1);
    expect(after.invoices.toReceive - before.invoices.toReceive).toBe(1500);
    expect(after.invoices.yearCount - before.invoices.yearCount).toBe(3);
    expect(after.collectedThisMonth - before.collectedThisMonth).toBe(400);
    expect(after.packPurchases.monthCount - before.packPurchases.monthCount).toBe(1);
    expect(after.packPurchases.monthAmount - before.packPurchases.monthAmount).toBe(500);
    expect(after.packPurchases.creditsSold - before.packPurchases.creditsSold).toBe(pack.credits);
    expect(after.packPurchases.byChannel.web - before.packPurchases.byChannel.web).toBe(1);
    expect(after.packPurchases.byChannel.app_store).toBe(before.packPurchases.byChannel.app_store);
    expect(after.promoCodes.total - before.promoCodes.total).toBe(2);
    expect(after.promoCodes.active - before.promoCodes.active).toBe(1);
    expect(after.promoCodes.redemptionsThisMonth - before.promoCodes.redemptionsThisMonth).toBe(1);
    // the counter of the tab is the total of the list it opens
    expect((await fin.get('/admin/invoices?toRecord=true&pageSize=25').expect(200)).body.meta.total).toBe(after.counts.toRecord);
    await db.promoRedemption.deleteMany({ where: { promoCodeId: used.id } });
    await db.promoCode.deleteMany({ where: { id: { in: [live.id, used.id] } } });
  });

  it('422 on a parameter it does not know; 403 for a merchant; every platform role reads it', async () => {
    const sa = await asPlatform(app);
    expect((await sa.get('/admin/bo/payments/summary?period=30d').expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    const owner = await asOwner(app);
    expect((await owner.get('/admin/bo/payments/summary').expect(403)).body.error.code).toBe('FORBIDDEN');
    for (const role of ['support', 'moderator', 'finance', 'read'] as const) await (await asPlatform(app, role)).get('/admin/bo/payments/summary').expect(200);
  });
});

describe('billing lists — filters and sorts of the back office', () => {
  it('subscriptions: one shop, the term between two days, the owner on the row, sortable headers; 422 on a bad id', async () => {
    const read = await asPlatform(app, 'read');
    const a = await asOwner(app);
    const b = await asOwner(app);
    const subA = await makePaid(app, a.workspaceId, 'starter', 'monthly', new Date(Date.now() + 10 * DAY));
    await makePaid(app, b.workspaceId, 'pro', 'monthly', new Date(Date.now() + 40 * DAY));
    const one = (await read.get(`/admin/subscriptions?workspaceId=${a.workspaceId}`).expect(200)).body;
    expect(one.meta.total).toBe(1);
    expect(one.data[0]).toMatchObject({ id: subA.id, workspace: { id: a.workspaceId }, owner: { id: a.userId } });
    expect(one.data[0].owner.email).toContain('@');
    const day = (d: Date) => new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10);
    const inRange = (await read.get(`/admin/subscriptions?from=${day(new Date(Date.now() + 9 * DAY))}&to=${day(new Date(Date.now() + 11 * DAY))}&pageSize=100`).expect(200)).body.data.map((s: any) => s.workspace.id);
    expect(inRange).toContain(a.workspaceId);
    expect(inRange).not.toContain(b.workspaceId);
    for (const sort of ['workspace', '-workspace', 'plan', '-status', 'amount', '-amount', 'currentPeriodEnd', '-currentPeriodEnd']) await read.get(`/admin/subscriptions?sort=${sort}`).expect(200);
    const byPrice = (await read.get('/admin/subscriptions?sort=-amount&pageSize=100').expect(200)).body.data.map((s: any) => s.appliedPrice);
    expect(byPrice).toEqual([...byPrice].sort((x: number, y: number) => y - x));
    const names = (await read.get('/admin/subscriptions?sort=workspace&pageSize=100').expect(200)).body.data.map((s: any) => s.workspace.name);
    expect(names.length).toBeGreaterThanOrEqual(2);
    await read.get('/admin/subscriptions?workspaceId=nope').expect(422);
    await read.get('/admin/subscriptions?from=23-12-2026').expect(422);
  });

  it('invoices: « to record » = unpaid + coming renewals paid by hand; one invoice by id; plan, method, sorts; the row carries its subscription', async () => {
    const fin = await asPlatform(app, 'finance');
    const { owner, sub } = await manualShop('starter');
    const unpaid = await db.invoice.create({ data: { workspaceId: owner.workspaceId, number: number(), kind: 'subscription', status: 'unpaid', amount: 1900, lines: [], subscriptionId: sub.id, dueAt: new Date(Date.now() - 3 * DAY), createdAt: ago(3) } });
    const coming = await db.invoice.create({ data: { workspaceId: owner.workspaceId, number: number(), kind: 'subscription', status: 'upcoming', amount: 2100, lines: [], subscriptionId: sub.id, dueAt: new Date(Date.now() + 5 * DAY), createdAt: ago(2) } });
    const paid = await db.invoice.create({ data: { workspaceId: owner.workspaceId, number: number(), kind: 'subscription', status: 'paid', amount: 1900, lines: [], subscriptionId: sub.id, method: 'manual_ccp', paidAt: new Date(), createdAt: ago(1) } });
    const card = await asOwner(app);
    const cardSub = await makePaid(app, card.workspaceId, 'pro');
    const cardComing = await db.invoice.create({ data: { workspaceId: card.workspaceId, number: number(), kind: 'subscription', status: 'upcoming', amount: 4900, lines: [], subscriptionId: cardSub.id } });

    const waiting = (await fin.get(`/admin/invoices?toRecord=true&workspaceId=${owner.workspaceId}&sort=dueAt`).expect(200)).body;
    expect(waiting.data.map((i: any) => i.id)).toEqual([unpaid.id, coming.id]);
    expect(waiting.data[0]).toMatchObject({ remaining: 1900, subscription: { id: sub.id, provider: 'manual', plan: { slug: 'starter' } } });
    expect(waiting.data[0].actions.find((x: any) => x.key === 'mark_paid')).toMatchObject({ enabled: true });
    expect((await fin.get(`/admin/invoices?toRecord=true&workspaceId=${card.workspaceId}`).expect(200)).body.meta.total).toBe(0);
    // without the flag the list is unchanged: every invoice of the shop, newest first
    expect((await fin.get(`/admin/invoices?workspaceId=${owner.workspaceId}`).expect(200)).body.data.map((i: any) => i.id)).toEqual([paid.id, coming.id, unpaid.id]);
    expect((await fin.get(`/admin/invoices?workspaceId=${owner.workspaceId}&sort=date`).expect(200)).body.data.map((i: any) => i.id)).toEqual([unpaid.id, coming.id, paid.id]);
    expect((await fin.get(`/admin/invoices?workspaceId=${owner.workspaceId}&sort=-amount`).expect(200)).body.data[0].id).toBe(coming.id);
    // one invoice (the side sheet), the way it was paid, the plan it bills
    const single = (await fin.get(`/admin/invoices?id=${cardComing.id}`).expect(200)).body;
    expect(single.meta.total).toBe(1);
    expect(single.data[0]).toMatchObject({ id: cardComing.id, workspace: { id: card.workspaceId }, subscription: { plan: { slug: 'pro' }, provider: 'chargily' } });
    expect((await fin.get(`/admin/invoices?workspaceId=${owner.workspaceId}&method=manual_ccp`).expect(200)).body.data.map((i: any) => i.id)).toEqual([paid.id]);
    expect((await fin.get(`/admin/invoices?workspaceId=${owner.workspaceId}&planSlug=pro`).expect(200)).body.meta.total).toBe(0);
    expect((await fin.get(`/admin/invoices?workspaceId=${owner.workspaceId}&planSlug=starter`).expect(200)).body.meta.total).toBe(3);
    // a reader sees the list, not the write
    const read = await asPlatform(app, 'read');
    expect((await read.get(`/admin/invoices?id=${unpaid.id}`).expect(200)).body.data[0].actions.find((x: any) => x.key === 'mark_paid')).toMatchObject({ enabled: false, reasonCode: 'FORBIDDEN' });
    await fin.get('/admin/invoices?method=bitcoin').expect(422);
    await fin.get('/admin/invoices?id=nope').expect(422);
    await fin.get(`/admin/invoices?id=${randomUUID()}`).expect(200);
  });

  it('pack purchases: the pack, the shop, the invoice number in the search, sortable headers; 422 on a bad pack id', async () => {
    const read = await asPlatform(app, 'read');
    const owner = await asOwner(app);
    const packs = await db.creditPack.findMany({ orderBy: { credits: 'asc' }, take: 2 });
    expect(packs.length).toBe(2);
    const [small, big] = packs as [(typeof packs)[number], (typeof packs)[number]];
    const p1 = await db.creditPackPurchase.create({ data: { workspaceId: owner.workspaceId, creditPackId: small.id, channel: 'web', status: 'credited', amount: 500, purchasedById: owner.userId, creditedAt: new Date(), createdAt: ago(2) } });
    const p2 = await db.creditPackPurchase.create({ data: { workspaceId: owner.workspaceId, creditPackId: big.id, channel: 'google_play', status: 'refunded', amount: 1500, purchasedById: owner.userId, storeTransactionId: `GPA.${randomUUID()}`, createdAt: ago(1) } });
    const inv = await db.invoice.create({ data: { workspaceId: owner.workspaceId, number: number(), kind: 'credit_pack', status: 'paid', amount: 500, lines: [], creditPackPurchaseId: p1.id, method: 'cib', paidAt: new Date() } });
    const mine = (await read.get(`/admin/credit-packs/purchases?workspaceId=${owner.workspaceId}`).expect(200)).body;
    expect(mine.data.map((p: any) => p.id)).toEqual([p2.id, p1.id]);
    expect(mine.data[1]).toMatchObject({ invoice: { id: inv.id, number: inv.number }, method: 'cib' });
    expect(mine.data[0]).toMatchObject({ invoice: null, method: null });
    expect((await read.get(`/admin/credit-packs/purchases?workspaceId=${owner.workspaceId}&packId=${small.id}`).expect(200)).body.data.map((p: any) => p.id)).toEqual([p1.id]);
    expect((await read.get(`/admin/credit-packs/purchases?workspaceId=${owner.workspaceId}&packId=${small.id},${big.id}`).expect(200)).body.meta.total).toBe(2);
    expect((await read.get(`/admin/credit-packs/purchases?q=${inv.number}`).expect(200)).body.data.map((p: any) => p.id)).toEqual([p1.id]);
    expect((await read.get(`/admin/credit-packs/purchases?workspaceId=${owner.workspaceId}&sort=amount`).expect(200)).body.data.map((p: any) => p.id)).toEqual([p1.id, p2.id]);
    expect((await read.get(`/admin/credit-packs/purchases?workspaceId=${owner.workspaceId}&sort=-pack`).expect(200)).body.data.map((p: any) => p.id)).toEqual([p2.id, p1.id]);
    expect((await read.get(`/admin/credit-packs/purchases?workspaceId=${owner.workspaceId}&sort=createdAt`).expect(200)).body.data.map((p: any) => p.id)).toEqual([p1.id, p2.id]);
    for (const sort of ['workspace', 'channel', '-status']) await read.get(`/admin/credit-packs/purchases?sort=${sort}`).expect(200);
    await read.get('/admin/credit-packs/purchases?packId=nope').expect(422);
  });

  it('promo codes: sorted by code, uses, discount and state; newest first stays the default', async () => {
    const fin = await asPlatform(app, 'finance');
    const owner = await asOwner(app);
    const tag = `BOS${Date.now()}`;
    const a = await db.promoCode.create({ data: { code: `${tag}A`, kind: 'percent_discount', value: 50, createdById: fin.userId, createdAt: ago(3) } });
    const b = await db.promoCode.create({ data: { code: `${tag}B`, kind: 'percent_discount', value: 10, maxUses: 1, createdById: fin.userId, createdAt: ago(2) } });
    const c = await db.promoCode.create({ data: { code: `${tag}C`, kind: 'percent_discount', value: 30, isActive: false, createdById: fin.userId, createdAt: ago(1) } });
    await db.promoRedemption.create({ data: { promoCodeId: b.id, workspaceId: owner.workspaceId, userId: owner.userId } });
    const codes = async (sort?: string) => (await fin.get(`/admin/promo-codes?q=${tag}${sort ? `&sort=${sort}` : ''}`).expect(200)).body.data.map((p: any) => p.code);
    expect(await codes()).toEqual([c.code, b.code, a.code]);
    expect(await codes('-createdAt')).toEqual([c.code, b.code, a.code]);
    expect(await codes('createdAt')).toEqual([a.code, b.code, c.code]);
    expect(await codes('code')).toEqual([a.code, b.code, c.code]);
    expect(await codes('-code')).toEqual([c.code, b.code, a.code]);
    expect(await codes('-uses')).toEqual([b.code, c.code, a.code]);
    expect(await codes('value')).toEqual([b.code, c.code, a.code]);
    // active · used · expired · inactive
    expect(await codes('state')).toEqual([a.code, b.code, c.code]);
    await db.promoRedemption.deleteMany({ where: { promoCodeId: b.id } });
    await db.promoCode.deleteMany({ where: { id: { in: [a.id, b.id, c.id] } } });
  });
});
