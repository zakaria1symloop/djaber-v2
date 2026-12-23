// PV-DJABER-03 D10 — « Différence de frais de livraison »: what the shop pays out of its pocket on a delivery = the courier's
// real cost − the fee charged to the customer (`deliveryOutOfPocket`), shown in three places: the fee grid
// (`GET /delivery/fees`, per row and per price), the order (`GET /orders/:id`), Statistics › Delivery
// (`GET /analytics/delivery`: total of the period + number of parcels). Unknown courier cost ⇒ null, never 0; a negative
// amount (the customer pays more than the courier costs) is kept as such.
import { DailyStatsService } from '../../src/modules/analytics/daily-stats.service';
import { METRICS_VERSION } from '../../src/modules/analytics/day-metrics';
import { anonymous, asOperator, asOwner } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { forbidNetwork } from '../support/m3';
import { closeOutbox } from '../support/m4';
import { seedFees } from '../support/m5';
import { addCourier, confirmedOrder, db, fakeCourier, reloadOrder, sendAndWork } from '../support/m6';
import { at, daysAgo, order, shipment } from '../support/m8';

let app: TestApp;
let net: ReturnType<typeof forbidNetwork>;
beforeAll(async () => {
  app = await createTestApp();
  net = forbidNetwork();
});
afterAll(async () => {
  expect(net.spy).not.toHaveBeenCalled();
  net.restore();
  await closeOutbox();
  await app.close();
});
afterEach(() => fakeCourier(app).reset());

const shop = async () => {
  const owner = await asOwner(app);
  await seedFees(app, owner.workspaceId);
  const courier = await addCourier(owner, 'zrexpress'); // the first courier is the shop's default one
  return { owner, courier };
};
const rowOf = async (actor: { get: (u: string) => any }, wilayaId: number) => (await actor.get('/delivery/fees').expect(200)).body.data.find((r: any) => r.wilayaId === wilayaId);

describe('D10 — fee grid: the difference per row', () => {
  it('courier rate known ⇒ per price « courier cost − price charged »; unknown ⇒ null; negative kept; follows a save and a reset; 422 / 403 / other workspace', async () => {
    const { owner, courier } = await shop();
    const operator = await asOperator(app, owner.workspaceId);
    // no rate of the courier known yet: nothing is invented
    expect(await rowOf(owner, 16)).toMatchObject({ courierCost: null, courierStopdeskCost: null, outOfPocket: { home: null, stopdesk: null } });

    // the courier charges 700 at home and 550 at the office for Alger; the shop charges its customers 600 / 600
    await db.courierRateCache.create({ data: { courierAccountId: courier.id, wilayaId: 16, homePrice: 700, stopdeskPrice: 550 } });
    const saved = await owner.put('/delivery/fees/16', { homePrice: 600, stopdeskPrice: 600 }).expect(200);
    // home: 700 − 600 = 100 DA out of the shop's pocket; office: 550 − 600 = −50 ⇒ the shop keeps 50 DA
    expect(saved.body.data).toMatchObject({ homePrice: 600, stopdeskPrice: 600, courierCost: 700, courierStopdeskCost: 550, outOfPocket: { home: 100, stopdesk: -50 } });
    expect(await rowOf(owner, 16)).toMatchObject({ courierCost: 700, courierStopdeskCost: 550, outOfPocket: { home: 100, stopdesk: -50 } });
    // a wilaya the courier has no rate for stays unknown
    expect(await rowOf(owner, 31)).toMatchObject({ courierCost: null, outOfPocket: { home: null, stopdesk: null } });
    // the customer pays exactly the courier's cost: 0, which is not « unknown »
    expect((await owner.put('/delivery/fees/16', { homePrice: 700, stopdeskPrice: 600 }).expect(200)).body.data.outOfPocket).toEqual({ home: 0, stopdesk: -50 });
    // no office price on the row ⇒ nothing to compare for the office; a wilaya switched off is not served ⇒ nothing at all
    expect((await owner.put('/delivery/fees/16', { homePrice: 600, stopdeskPrice: 0 }).expect(200)).body.data.outOfPocket).toEqual({ home: 100, stopdesk: null });
    expect((await owner.put('/delivery/fees/16', { homePrice: 600, stopdeskPrice: 600, isActive: false }).expect(200)).body.data.outOfPocket).toEqual({ home: null, stopdesk: null });
    // back to the default prices: the difference follows the default row
    const reset = (await owner.delete('/delivery/fees/16').expect(200)).body.data;
    expect(reset).toMatchObject({ source: 'default', courierCost: 700, outOfPocket: { home: 700 - reset.homePrice, stopdesk: 550 - reset.stopdeskPrice } });

    // a courier that is no longer active is not « the cost » any more
    await db.courierAccount.update({ where: { id: courier.id }, data: { isActive: false } });
    expect(await rowOf(owner, 16)).toMatchObject({ courierCost: null, outOfPocket: { home: null, stopdesk: null } });
    await db.courierAccount.update({ where: { id: courier.id }, data: { isActive: true } });

    // 422: a price that is not an amount; 403: an operator reads the grid (delivery.send) but does not change it
    expect((await owner.put('/delivery/fees/16', { homePrice: -5, stopdeskPrice: 600 }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    expect((await rowOf(operator, 16)).outOfPocket).toEqual({ home: 700 - reset.homePrice, stopdesk: 550 - reset.stopdeskPrice });
    expect((await operator.put('/delivery/fees/16', { homePrice: 600, stopdeskPrice: 600 }).expect(403)).body.error.code).toBe('FORBIDDEN');
    await anonymous(app).get('/delivery/fees').expect(401);
    // another workspace never sees this shop's courier cost
    const other = await asOwner(app);
    await seedFees(app, other.workspaceId);
    expect(await rowOf(other, 16)).toMatchObject({ courierCost: null, outOfPocket: { home: null, stopdesk: null } });
  });
});

describe('D10 — order: the difference next to the delivery fee', () => {
  it('null until the courier cost is known; after the send: courier cost − fee charged (500 charged 400 ⇒ 100); a customer charged more ⇒ negative; other workspace ⇒ 404', async () => {
    const { owner, courier } = await shop();
    await db.courierRateCache.create({ data: { courierAccountId: courier.id, wilayaId: 16, homePrice: 500, stopdeskPrice: 350 } });

    // the customer is charged 400 DA, the courier costs 500 DA
    const { order: o1 } = await confirmedOrder(owner);
    const edited = (await owner.patch(`/orders/${o1.id}`, { version: o1.version, deliveryFee: 400 }).expect(200)).body.data;
    expect(edited).toMatchObject({ deliveryFee: 400, courierCost: null, deliveryOutOfPocket: null });
    await sendAndWork(app, owner, edited);
    expect(await reloadOrder(owner, o1.id)).toMatchObject({ status: 'shipped', deliveryFee: 400, courierCost: 500, deliveryOutOfPocket: 100 });

    // charged 650 DA for a courier at 500 DA: the shop keeps 150 DA — said as a negative amount, not hidden
    const { order: o2 } = await confirmedOrder(owner);
    const dearer = (await owner.patch(`/orders/${o2.id}`, { version: o2.version, deliveryFee: 650 }).expect(200)).body.data;
    await sendAndWork(app, owner, dearer);
    expect(await reloadOrder(owner, o2.id)).toMatchObject({ deliveryFee: 650, courierCost: 500, deliveryOutOfPocket: -150 });

    // delivery offered to the customer: the whole courier cost is the shop's
    const { order: o3 } = await confirmedOrder(owner);
    const free = (await owner.patch(`/orders/${o3.id}`, { version: o3.version, deliveryFee: 0 }).expect(200)).body.data;
    await sendAndWork(app, owner, free);
    expect(await reloadOrder(owner, o3.id)).toMatchObject({ deliveryFee: 0, courierCost: 500, deliveryOutOfPocket: 500 });

    const operator = await asOperator(app, owner.workspaceId);
    expect((await operator.get(`/orders/${o1.id}`).expect(200)).body.data.deliveryOutOfPocket).toBe(100);
    const other = await asOwner(app);
    await other.get(`/orders/${o1.id}`).expect(404);
    await anonymous(app).get(`/orders/${o1.id}`).expect(401);
  });
});

describe('D10 — Statistics › Delivery: total of the period and number of parcels', () => {
  it('Σ of the parcels charged less than they cost + how many; the parcels charged more are said apart; unknown cost and cancelled parcels are out; same figures once rolled up', async () => {
    const owner = await asOwner(app);
    const ws = owner.workspaceId;
    const day = daysAgo(2);
    const parcel = async (deliveryFee: number, courierCost: number | undefined, o: { status?: string; when?: string } = {}) => {
      const row = await order(ws, { total: 3000 + deliveryFee, deliveryFee, status: 'shipped', orderedAt: at(o.when ?? day), shippedAt: at(o.when ?? day) });
      await shipment(ws, row.id, { status: o.status ?? 'in_transit', provider: 'zrexpress', createdAt: at(o.when ?? day), courierCost });
    };
    await parcel(400, 500); // the shop pays 100
    await parcel(0, 500); // delivery offered: the shop pays 500
    await parcel(600, 500); // the shop keeps 100
    await parcel(500, 500); // even: in neither figure
    await parcel(400, undefined); // courier cost unknown: in neither figure
    await parcel(0, 900, { status: 'cancelled' }); // a cancelled parcel is not a delivery
    await parcel(300, 500, { when: daysAgo(12) }); // the period before: 200 on 1 parcel

    const read = async (query = 'period=7d') => (await owner.get(`/analytics/delivery?${query}`).expect(200)).body.data.kpis;
    const live = await read();
    expect(live.outOfPocket).toMatchObject({ value: 600, unit: 'money', hint: { parcels: 2, kept: 100, keptParcels: 1, net: 500 } });
    // the neighbouring tile is unchanged: Σ courier cost of the parcels, and the fees charged on them
    expect(live.courierFees).toMatchObject({ value: 2000, hint: { customerFees: 1900 } });
    // compared with the 7 days before: 200 DA on 1 parcel
    expect((await read('period=7d&compare=previous')).outOfPocket).toMatchObject({ value: 600, previous: 200, deltaPct: 200 });
    // a period without a parcel: 0 on 0 parcel
    expect((await read(`from=${daysAgo(40)}&to=${daysAgo(30)}`)).outOfPocket).toMatchObject({ value: 0, hint: { parcels: 0, kept: 0, keptParcels: 0, net: 0 } });

    // rollup of the past days: written with the same figures (recomputed, never incremented), read back identical
    const stats = app.app.get(DailyStatsService);
    await stats.rollupWorkspace(ws, daysAgo(1));
    const row = (await db.dailyStat.findMany({ where: { workspaceId: ws } })).find((r) => r.day.toISOString().slice(0, 10) === day);
    expect(row?.metrics).toMatchObject({ v: METRICS_VERSION, ship: { outOfPocket: 600, outOfPocketParcels: 2, feeKept: 100, feeKeptParcels: 1 } });
    await stats.rollupWorkspace(ws, daysAgo(1));
    expect((await read()).outOfPocket).toEqual(live.outOfPocket);

    // every member reads the statistics (analytics.read); nobody else does; another shop sees nothing of this one
    const operator = await asOperator(app, ws);
    expect((await operator.get('/analytics/delivery?period=7d').expect(200)).body.data.kpis.outOfPocket.value).toBe(600);
    await anonymous(app).get('/analytics/delivery?period=7d').expect(401);
    const other = await asOwner(app);
    expect((await other.get('/analytics/delivery?period=7d').expect(200)).body.data.kpis.outOfPocket).toMatchObject({ value: 0, hint: { parcels: 0 } });
    expect((await owner.get('/analytics/delivery?period=week').expect(422)).body.error.code).toBe('VALIDATION_ERROR');
  });
});
