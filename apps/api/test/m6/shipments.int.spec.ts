// M6 — sending parcels (DLV-05, FL-08) and the parcel actions (04 §22, FL-25) through the API, with the fake courier
// driver and the worker run synchronously. AT ids from 13-acceptance-tests.md.
import { TenantContext, type Tx } from '@djaber/db';
import { ProcessorRegistry } from '../../src/core/queue/processor.registry';
import { RedisService } from '../../src/core/redis/redis.provider';
import { ShipmentEffects } from '../../src/modules/delivery/shipment-effects.service';
import { ShipmentService } from '../../src/modules/delivery/shipment.service';
import { anonymous, asAdmin, asOperator, asOwner } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { jobOf } from '../support/m2';
import { connectedPage, forbidNetwork, newSender, receive, wsOf } from '../support/m3';
import { closeOutbox } from '../support/m4';
import { address, cashOf, newOrder, orderBody, postOrder, productStock, seedFees, status } from '../support/m5';
import { addCourier, confirmedOrder, db, drain, fakeCourier, idem, reloadOrder, send, sendAndWork, sendBody, shipmentRow } from '../support/m6';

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

const shop = async (provider: 'zrexpress' | 'ecotrack' | 'yalidine' = 'zrexpress') => {
  const owner = await asOwner(app);
  await seedFees(app, owner.workspaceId);
  const courier = await addCourier(owner, provider);
  return { owner, courier };
};

describe('send to courier (DLV-05, FL-08)', () => {
  it('AT-DLV-01 from `new` ⇒ DELIVERY_ORDER_NOT_CONFIRMED; from `confirmed` ⇒ parcel with the ORDER address, tracking stored, order shipped, customer message', async () => {
    const { owner, courier } = await shop();
    const { order: fresh } = await newOrder(owner);
    expect((await send(owner, fresh).expect(422)).body.error.code).toBe('DELIVERY_ORDER_NOT_CONFIRMED');

    const { order } = await confirmedOrder(owner);
    const res = await send(owner, order, { weightKg: 1.2 }).expect(202);
    expect(res.body.data).toMatchObject({ status: 'pending', provider: 'zrexpress', courierAccount: { id: courier.id }, trackingNumber: null, codAmount: order.total, weightKg: 1.2 });
    expect((await reloadOrder(owner, order.id)).deliveryStatus).toBe('pending');

    await drain(app, owner.workspaceId);
    const parcel = (await owner.get(`/shipments/${res.body.data.id}`).expect(200)).body.data;
    expect(parcel).toMatchObject({ status: 'sent', trackingNumber: expect.stringMatching(/^ZR-\d{6}$/), lastError: null, labelSource: 'djaber' });
    // the courier received the order's wilaya / commune / address — never the sender's
    const call = fakeCourier(app).callsOf('create', 'zrexpress');
    expect(call).toHaveLength(1);
    const o = await reloadOrder(owner, order.id);
    expect(o).toMatchObject({ status: 'shipped', deliveryStatus: 'sent', shipment: { provider: 'zrexpress', trackingNumber: parcel.trackingNumber, status: 'sent' } });
    expect(o.history.some((h: any) => h.field === 'status' && h.to === 'shipped' && h.actor.type === 'courier')).toBe(true);
    expect(o.shipments[0].events[0]).toMatchObject({ mappedStatus: 'sent', source: 'system' });
    expect(await db.notification.count({ where: { workspaceId: owner.workspaceId, type: 'shipment_created' } })).toBeGreaterThan(0);
    expect((await wsOf(`ws:${owner.workspaceId}`, 'shipment.updated')).some((e) => e.payload.shipment.id === parcel.id && e.payload.shipment.status === 'sent')).toBe(true);
    expect(await db.outbox.count({ where: { topic: 'webhook', key: { startsWith: `order.shipped:${order.id}` } } })).toBe(1);
  });

  it('tester log 23/11 UX-075: the « en route » message of an order taken in a conversation names the courier and carries the public tracking page', async () => {
    const { owner } = await shop();
    const page = await connectedPage(owner, app);
    const { conversation } = await receive(app, page, newSender(), { text: 'bonjour' });
    const { order } = await confirmedOrder(owner);
    await db.order.update({ where: { id: order.id }, data: { conversationId: conversation.id } });
    const res = await send(owner, order).expect(202);
    await drain(app, owner.workspaceId);
    const parcel = await db.shipment.findUniqueOrThrow({ where: { id: res.body.data.id } });
    const shipped = await db.message.findFirstOrThrow({ where: { conversationId: conversation.id, author: 'system', text: { contains: 'en route' } } });
    expect(shipped.text).toContain(parcel.trackingNumber!);
    expect(shipped.text).toContain(`/s/${parcel.publicTrackingToken}`);
    expect(shipped.text).toContain('(ZR Express)');
  });

  it('loi 26-06: an order in a new wilaya (68 Bou Saâda) reaches the courier under its parent code (28 M’Sila), commune unchanged', async () => {
    const { owner } = await shop();
    const bouSaada = { wilayaId: 68, communeId: 1006, isStopdesk: false, address: 'Cité 200 logements, Bt 4' };
    const { order, product } = await confirmedOrder(owner, { delivery: bouSaada });
    // a commune of Bou Saâda is refused under its former wilaya
    expect((await postOrder(owner, orderBody(product.id, { delivery: { ...bouSaada, wilayaId: 28 } }))).status).toBe(422);
    expect(order.address).toMatchObject({ wilayaId: 68, communeId: 1006 });
    expect(order.deliveryFee).toBe(650); // the default fee of the parent wilaya
    await send(owner, order).expect(202);
    await drain(app, owner.workspaceId);
    expect(fakeCourier(app).created).toEqual([expect.objectContaining({ provider: 'zrexpress', wilayaId: 28, wilayaName: "M'Sila", communeName: 'Bou Saada' })]);
    expect((await reloadOrder(owner, order.id)).address).toMatchObject({ wilayaId: 68 });
  });

  it('AT-DLV-01 the parcel takes the address of the dialog when it was changed there (written to the order first)', async () => {
    const { owner } = await shop();
    const { order } = await confirmedOrder(owner);
    await send(owner, order, { communeText: 'Hydra', address: 'Rue des Frères Bouadou, Hydra' }).expect(202);
    const o = await reloadOrder(owner, order.id);
    expect(o.address).toMatchObject({ communeText: 'Hydra', address: 'Rue des Frères Bouadou, Hydra' });
    await drain(app, owner.workspaceId);
    expect((await reloadOrder(owner, order.id)).status).toBe('shipped');
  });

  it('AT-DLV-02 courier validation error (bad commune) ⇒ parcel failed with the field, order unchanged, retry after the fix', async () => {
    const { owner } = await shop();
    const { order } = await confirmedOrder(owner);
    const res = await send(owner, order, { communeText: 'Inconnue-sur-Mer' }).expect(202);
    await drain(app, owner.workspaceId);
    const parcel = (await owner.get(`/shipments/${res.body.data.id}`).expect(200)).body.data;
    expect(parcel).toMatchObject({ status: 'failed', trackingNumber: null, lastError: 'COURIER_VALIDATION', error: { code: 'COURIER_VALIDATION', field: 'commune', message: expect.stringContaining('Inconnue') } });
    expect(parcel.actions.find((a: any) => a.key === 'retry')).toMatchObject({ enabled: true, primary: true });
    const o = await reloadOrder(owner, order.id);
    expect(o).toMatchObject({ status: 'confirmed', deliveryStatus: 'not_sent' });
    // one courier attempt only: validation errors are never retried
    expect(fakeCourier(app).callsOf('create')).toHaveLength(1);
    // the merchant fixes the commune and sends again (the failed parcel does not block: not active)
    await send(owner, o, { communeText: 'Bab Ezzouar' }).expect(202);
    await drain(app, owner.workspaceId);
    expect((await reloadOrder(owner, order.id)).status).toBe('shipped');
  });

  it('AT-DLV-03 courier 503 ⇒ parcel pending (queued), retries on the schedule, sent when the courier is back; manual retry', async () => {
    const { owner } = await shop();
    const { order } = await confirmedOrder(owner);
    fakeCourier(app).failNext('create', 'unavailable', { times: 2 });
    const res = await send(owner, order).expect(202);
    await drain(app, owner.workspaceId);
    const s = await shipmentRow(res.body.data.id);
    expect(s).toMatchObject({ status: 'sent', attempts: 3 });
    // the retries were scheduled with the 03-events delays (60 s, then 5 min)
    const retries = await db.outbox.findMany({ where: { topic: 'job', key: { startsWith: `parcel:${s.id}:a` } }, orderBy: { createdAt: 'asc' } });
    expect(retries.map((r) => (r.payload as any).opts.delay)).toEqual([60_000, 300_000]);

    // manual retry of a queued parcel: the courier is called at once
    const { order: other } = await confirmedOrder(owner);
    fakeCourier(app).unavailable('zrexpress', true);
    const queued = await send(owner, other).expect(202);
    const [first] = await db.outbox.findMany({ where: { key: `parcel:${queued.body.data.id}` } });
    await db.outbox.updateMany({ where: { key: { startsWith: `parcel:${queued.body.data.id}` } }, data: { processedAt: new Date() } });
    const registry = app.app.get(ProcessorRegistry);
    await TenantContext.runSystem(() => registry.handlers.get('courier')!.get('create-parcel')!((first!.payload as any).data, {} as never));
    let view = (await owner.get(`/shipments/${queued.body.data.id}`).expect(200)).body.data;
    expect(view).toMatchObject({ status: 'pending', lastError: 'COURIER_UNAVAILABLE' });
    expect(view.actions.find((a: any) => a.key === 'retry')).toMatchObject({ enabled: true });
    await db.outbox.updateMany({ where: { key: { startsWith: `parcel:${queued.body.data.id}` } }, data: { processedAt: new Date() } });
    fakeCourier(app).unavailable('zrexpress', false);
    await owner.post(`/shipments/${queued.body.data.id}/retry`).expect(202);
    await drain(app, owner.workspaceId);
    view = (await owner.get(`/shipments/${queued.body.data.id}`).expect(200)).body.data;
    expect(view.status).toBe('sent');
  });

  it('AT-DLV-03 after the last retry ⇒ failed + `shipment.failed` (courier_unavailable, no customer text), order not sent', async () => {
    const { owner } = await shop();
    const { order } = await confirmedOrder(owner);
    fakeCourier(app).unavailable('zrexpress', true);
    const res = await send(owner, order).expect(202);
    await drain(app, owner.workspaceId);
    const s = await shipmentRow(res.body.data.id);
    expect(s).toMatchObject({ status: 'failed', attempts: 7, lastError: 'COURIER_UNAVAILABLE' });
    const n = await db.notification.findFirst({ where: { workspaceId: owner.workspaceId, type: 'shipment_failed' } });
    expect(n?.data).toMatchObject({ reason: 'courier_unavailable', orderId: order.id });
    expect(await reloadOrder(owner, order.id)).toMatchObject({ status: 'confirmed', deliveryStatus: 'not_sent' });
  });

  it('AT-DLV-07 a second parcel after a cancelled one is allowed; two active ⇒ DELIVERY_ORDER_ALREADY_SENT (409)', async () => {
    const { owner } = await shop('ecotrack');
    const { order } = await confirmedOrder(owner);
    const first = await sendAndWork(app, owner, order);
    expect(first.status).toBe('sent');
    const dup = await send(owner, await reloadOrder(owner, order.id)).expect(409);
    expect(dup.body.error.code).toBe('DELIVERY_ORDER_ALREADY_SENT');
    // cancel at the courier (EcoTrack supports it) → order back to confirmed → a new parcel is accepted
    await owner.post(`/shipments/${first.id}/cancel`, { then: 'confirmed' }).expect(202);
    await drain(app, owner.workspaceId);
    expect((await shipmentRow(first.id)).status).toBe('cancelled');
    const o = await reloadOrder(owner, order.id);
    expect(o).toMatchObject({ status: 'confirmed', deliveryStatus: 'not_sent' });
    const second = await sendAndWork(app, owner, o);
    expect(second.status).toBe('sent');
    expect(await db.shipment.count({ where: { orderId: order.id } })).toBe(2);
  });

  it('DELIVERY_NO_COURIER without an active courier; the `send_courier` action follows (greyed / enabled / already sent)', async () => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    const { order } = await confirmedOrder(owner);
    expect(order.actions.find((a: any) => a.key === 'send_courier')).toMatchObject({ enabled: false, reasonCode: 'DELIVERY_NO_COURIER' });
    expect((await send(owner, order).expect(422)).body.error.code).toBe('DELIVERY_NO_COURIER');
    const courier = await addCourier(owner);
    const o = await reloadOrder(owner, order.id);
    expect(o.actions[0]).toMatchObject({ key: 'send_courier', enabled: true, primary: true });
    await owner.patch(`/delivery/couriers/${courier.id}`, { isActive: false }).expect(200);
    expect((await send(owner, o).expect(422)).body.error.code).toBe('DELIVERY_NO_COURIER');
    await owner.patch(`/delivery/couriers/${courier.id}`, { isActive: true }).expect(200);
    await send(owner, o).expect(202);
    expect((await reloadOrder(owner, order.id)).actions.find((a: any) => a.key === 'send_courier')).toMatchObject({ enabled: false, reasonCode: 'DELIVERY_ORDER_ALREADY_SENT' });
  });

  it('Yalidine stop-desk needs a stop-desk id (422 fields.stopdeskId); 422 on an invalid body; idempotent replay', async () => {
    const { owner } = await shop('yalidine');
    const { order } = await confirmedOrder(owner);
    const bad = await send(owner, order, { isStopdesk: true, stopdeskId: null }).expect(422);
    expect(bad.body.error).toMatchObject({ code: 'VALIDATION_ERROR', fields: { stopdeskId: 'validation.required' } });
    const invalid = await owner.post(`/orders/${order.id}/shipments`, sendBody(order, { address: 'court' })).set(idem()).expect(422);
    expect(invalid.body.error.fields).toMatchObject({ address: 'validation.address' });
    expect((await owner.post(`/orders/${order.id}/shipments`, sendBody(order)).expect(400)).body.error.code).toBe('IDEMPOTENCY_KEY_MISSING');
    const key = idem();
    const a = await owner.post(`/orders/${order.id}/shipments`, sendBody(order)).set(key).expect(202);
    const b = await owner.post(`/orders/${order.id}/shipments`, sendBody(order)).set(key).expect(202);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body.data.id).toBe(a.body.data.id);
    expect(await db.shipment.count({ where: { orderId: order.id } })).toBe(1);
  });

  it('403 / cross-workspace 404 on the parcel routes', async () => {
    const { owner } = await shop();
    const { order } = await confirmedOrder(owner);
    const parcel = await sendAndWork(app, owner, order);
    const other = await asOwner(app);
    expect((await other.get(`/shipments/${parcel.id}`).expect(404)).body.error.code).toBe('NOT_FOUND');
    await other.post(`/orders/${order.id}/shipments`, sendBody(order)).set(idem()).expect(404);
    await other.post(`/shipments/${parcel.id}/mark-failed`, { reason: 'address' }).expect(404);
    await other.post(`/shipments/${parcel.id}/sync`).expect(404);
    // operators send and act on parcels; courier settings are Admin+
    const op = await asOperator(app, owner.workspaceId);
    await op.get(`/shipments/${parcel.id}`).expect(200);
    await op.post('/delivery/couriers', { provider: 'yalidine', credentials: { apiId: 'x1', apiToken: 'y1' } }).expect(403);
    const admin = await asAdmin(app, owner.workspaceId);
    await admin.get('/delivery/overview').expect(200);
  });
});

describe('bulk send (MECH Delivery bulk results)', () => {
  it('202 job with per-order results: sent, not confirmed, already sent, courier validation error', async () => {
    const { owner } = await shop();
    const { order: ok } = await confirmedOrder(owner);
    const { order: fresh } = await newOrder(owner);
    const { order: sent } = await confirmedOrder(owner);
    await sendAndWork(app, owner, sent);
    const { order: bad } = await confirmedOrder(owner, { delivery: { wilayaId: 16, communeText: 'Inconnue', isStopdesk: false, address: 'Cité 200 logements, Bt 4' } });
    const res = await owner.post('/shipments/bulk', { orderIds: [ok.id, fresh.id, sent.id, bad.id] }).set(idem()).expect(202);
    await drain(app, owner.workspaceId);
    const job = await jobOf(owner, res.body.data.jobId);
    expect(job).toMatchObject({ kind: 'bulk_send', status: 'partial' });
    const byId = new Map(job.result.results.map((r: any) => [r.id, r]));
    expect(byId.get(ok.id)).toMatchObject({ ok: true, data: { status: 'sent', trackingNumber: expect.any(String) } });
    expect(byId.get(fresh.id)).toMatchObject({ ok: false, error: { code: 'DELIVERY_ORDER_NOT_CONFIRMED' } });
    expect(byId.get(sent.id)).toMatchObject({ ok: false, error: { code: 'DELIVERY_ORDER_ALREADY_SENT' } });
    expect(byId.get(bad.id)).toMatchObject({ ok: false, error: { code: 'COURIER_VALIDATION', fields: { communeId: 'validation.commune' } } });
    expect(job.result).toMatchObject({ ok: 1, failed: 3 });
    expect((await owner.post('/shipments/bulk', { orderIds: [] }).set(idem()).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
  });

  it('bulk "Livraison propre" ⇒ manual parcels, per-row results', async () => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    const { order: a } = await confirmedOrder(owner);
    const { order: b } = await newOrder(owner, { delivery: null });
    const res = await owner.post('/shipments/bulk/ship-manual', { ids: [a.id, b.id] }).expect(200);
    expect(res.body.meta).toMatchObject({ ok: 1, failed: 1 });
    expect((await reloadOrder(owner, a.id)).shipment).toMatchObject({ provider: 'manual', status: 'sent' });
  });
});

describe('parcel actions (04 §22, FL-25)', () => {
  it('AT-DLV-06 courier delivered ⇒ order delivered + COD cash row; a return reported after delivery ⇒ return pending, order returned on reception', async () => {
    const { owner } = await shop();
    const { order, product } = await confirmedOrder(owner);
    const parcel = await sendAndWork(app, owner, order);
    fakeCourier(app).setStatus(parcel.trackingNumber, 'Livré');
    await owner.post(`/shipments/${parcel.id}/sync`).expect(202);
    await drain(app, owner.workspaceId);
    let o = await reloadOrder(owner, order.id);
    expect(o).toMatchObject({ status: 'delivered', deliveryStatus: 'delivered', paymentStatus: 'paid', amountPaid: order.total });
    expect((await cashOf(order.id)).map((c) => [c.type, c.amount])).toEqual([['income', order.total]]);
    expect(await db.notification.count({ where: { workspaceId: owner.workspaceId, type: 'shipment_delivered' } })).toBeGreaterThan(0);

    // the courier reports a return after delivery (webhook / late sync): parcel returned, order waits for the reception
    await TenantContext.runAs(owner.workspaceId, () => db.$transaction((tx) => app.app.get(ShipmentEffects).apply(tx as unknown as Tx, parcel.id, { rawStatus: 'Retour livré', mapped: 'returned', source: 'webhook' })));
    const view = (await owner.get(`/shipments/${parcel.id}`).expect(200)).body.data;
    expect(view).toMatchObject({ status: 'returned', returnPending: true });
    expect(view.actions[0]).toMatchObject({ key: 'mark_returned', enabled: true, primary: true });
    o = await reloadOrder(owner, order.id);
    expect(o).toMatchObject({ status: 'delivered', deliveryStatus: 'returned' });
    // an operator confirms the reception (courier flow: no Admin+ check)
    const op = await asOperator(app, owner.workspaceId);
    const stockBefore = await productStock(product.id);
    await op.post(`/shipments/${parcel.id}/mark-returned`, { restoreStock: true }).set(idem()).expect(200);
    o = await reloadOrder(owner, order.id);
    expect(o).toMatchObject({ status: 'returned', paymentStatus: 'refunded' });
    expect(await productStock(product.id)).toBe((stockBefore ?? 0) + 1);
    // D27 (journey J08r-3): a courier parcel's return costs the grid returnPrice — income row removed, one `shipping` expense
    const rows = await cashOf(order.id);
    expect(rows.map((c) => [c.type, c.category])).toEqual([['expense', 'shipping']]);
    expect(o.returnFee).toBe(rows[0]!.amount);
    expect(o.returnFee).toBeGreaterThan(0);
  });

  it('mark failed (FailureReason) ⇒ notification + order stays shipped; mark delivered ⇒ COD; 409 on a closed parcel', async () => {
    const { owner } = await shop();
    const { order } = await confirmedOrder(owner);
    const parcel = await sendAndWork(app, owner, order);
    const op = await asOperator(app, owner.workspaceId);
    expect((await owner.post(`/shipments/${parcel.id}/mark-failed`, {}).expect(422)).body.error.fields).toMatchObject({ reason: 'validation.required' });
    const failed = (await owner.post(`/shipments/${parcel.id}/mark-failed`, { reason: 'unreachable', note: 'ne répond pas' }).expect(200)).body.data;
    expect(failed).toMatchObject({ status: 'failed', failureReason: 'unreachable', deliveryAttempts: 1 });
    expect(await reloadOrder(owner, order.id)).toMatchObject({ status: 'shipped', deliveryStatus: 'failed' });
    await drain(app, owner.workspaceId);
    // the other members are told (never the author of the action)
    const n = await db.notification.findFirst({ where: { workspaceId: owner.workspaceId, type: 'shipment_failed', userId: op.userId } });
    expect(n?.data).toMatchObject({ failureReason: 'unreachable', reason: 'unreachable', orderId: order.id });
    expect(await db.notification.count({ where: { workspaceId: owner.workspaceId, type: 'shipment_failed', userId: owner.userId } })).toBe(0);
    expect((await op.get('/notifications').expect(200)).body.data[0]).toMatchObject({ type: 'shipment_failed', body: expect.stringContaining('Injoignable') });
    await owner.post(`/shipments/${parcel.id}/mark-delivered`, { amountCollected: order.total - 100 }).set(idem()).expect(422);
    await owner.post(`/shipments/${parcel.id}/mark-delivered`, { amountCollected: order.total - 100, reason: 'remise livreur' }).set(idem()).expect(200);
    expect(await reloadOrder(owner, order.id)).toMatchObject({ status: 'delivered', amountPaid: order.total - 100, paymentStatus: 'partial' });
    expect((await owner.post(`/shipments/${parcel.id}/mark-failed`, { reason: 'address' }).expect(409)).body.error.code).toBe('CONFLICT');
  });

  it('AT-DLV-13 cancel before pickup ⇒ cancelled, order back to confirmed or cancelled (option); ZR (no cancel) ⇒ COURIER_CANCEL_UNSUPPORTED; picked up ⇒ 409 COURIER_CANCEL_NOT_ALLOWED', async () => {
    const { owner } = await shop('yalidine');
    const { order } = await confirmedOrder(owner);
    const parcel = await sendAndWork(app, owner, order, { isStopdesk: false });
    await owner.post(`/shipments/${parcel.id}/cancel`, { then: 'cancelled' }).expect(422);
    await owner.post(`/shipments/${parcel.id}/cancel`, { then: 'cancelled', reason: 'changed_mind' }).expect(202);
    await drain(app, owner.workspaceId);
    expect((await shipmentRow(parcel.id)).status).toBe('cancelled');
    expect(await reloadOrder(owner, order.id)).toMatchObject({ status: 'cancelled', cancelReason: 'changed_mind' });

    const { order: picked } = await confirmedOrder(owner);
    const p2 = await sendAndWork(app, owner, picked);
    fakeCourier(app).setStatus(p2.trackingNumber, 'Ramassé');
    await owner.post(`/shipments/${p2.id}/sync`).expect(202);
    await drain(app, owner.workspaceId);
    expect((await owner.post(`/shipments/${p2.id}/cancel`, {}).expect(409)).body.error.code).toBe('COURIER_CANCEL_NOT_ALLOWED');

    const zr = await asOwner(app);
    await seedFees(app, zr.workspaceId);
    await addCourier(zr, 'zrexpress');
    const { order: zo } = await confirmedOrder(zr);
    const zp = await sendAndWork(app, zr, zo);
    // UX-056 leftovers: a CRÉÉ parcel of a courier without API cancel says so (not « déjà ramassé »)
    expect(zp.actions.find((a: any) => a.key === 'cancel')).toMatchObject({ enabled: false, reasonCode: 'COURIER_CANCEL_UNSUPPORTED' });
    expect(zp.actions.find((a: any) => a.key === 'change_courier')).toMatchObject({ enabled: false, reasonCode: 'COURIER_CANCEL_UNSUPPORTED' });
    expect((await zr.post(`/shipments/${zp.id}/cancel`, {}).expect(409)).body.error.code).toBe('COURIER_CANCEL_UNSUPPORTED');
    // a parcel still queued at Djaber (not created at the courier) is cancelled at once
    const { order: q } = await confirmedOrder(zr);
    fakeCourier(app).unavailable('zrexpress', true);
    const queued = await send(zr, q).expect(202);
    await db.outbox.updateMany({ where: { workspaceId: zr.workspaceId, processedAt: null, topic: 'job' }, data: { processedAt: new Date() } });
    const cancelled = await zr.post(`/shipments/${queued.body.data.id}/cancel`, { then: 'confirmed' }).expect(200);
    expect(cancelled.body.data.status).toBe('cancelled');
    expect(await reloadOrder(zr, q.id)).toMatchObject({ status: 'confirmed', deliveryStatus: 'not_sent' });
  });

  it('AT-DLV-14 change courier on a failed send recomputes the courier cost, never the customer fee', async () => {
    const { owner } = await shop('zrexpress');
    const yal = await addCourier(owner, 'yalidine');
    await db.courierRateCache.create({ data: { courierAccountId: yal.id, wilayaId: 16, homePrice: 350, stopdeskPrice: 250 } });
    const { order } = await confirmedOrder(owner, { delivery: { wilayaId: 16, communeText: 'Invalide', isStopdesk: false, address: 'Cité 200 logements, Bt 4' } });
    const fee = order.deliveryFee;
    const failed = await sendAndWork(app, owner, order);
    expect(failed.status).toBe('failed');
    await db.order.update({ where: { id: order.id }, data: { communeText: 'Kouba' } });
    const res = await owner.post(`/shipments/${failed.id}/change-courier`, { courierAccountId: yal.id }).expect(202);
    expect(res.body.data).toMatchObject({ provider: 'yalidine', courierCost: 350, status: 'pending' });
    await drain(app, owner.workspaceId);
    const o = await reloadOrder(owner, order.id);
    expect(o).toMatchObject({ status: 'shipped', deliveryFee: fee, courierCost: 350 });
    // a parcel already created at the courier is cancelled first (UX-056 leftovers: SHIPMENT_CANCEL_FIRST)
    expect((await owner.post(`/shipments/${res.body.data.id}/change-courier`, { courierAccountId: yal.id }).expect(409)).body.error.code).toBe('SHIPMENT_CANCEL_FIRST');
  });

  it('AT-DLV-11 failure flow: courier `failed unreachable` ⇒ notification + Home card + Échecs row; Relancer with support ⇒ attempt +1; without support ⇒ COURIER_RETRY_UNSUPPORTED; 3rd failure ⇒ return proposed', async () => {
    const { owner } = await shop('ecotrack');
    const { order } = await confirmedOrder(owner);
    const parcel = await sendAndWork(app, owner, order);
    const fake = fakeCourier(app);
    fake.setStatus(parcel.trackingNumber, 'Sorti en livraison');
    await owner.post(`/shipments/${parcel.id}/sync`).expect(202);
    await drain(app, owner.workspaceId);
    fake.setStatus(parcel.trackingNumber, 'Client absent');
    await app.app.get(RedisService).client.del(`trk:manual:${parcel.id}`);
    await owner.post(`/shipments/${parcel.id}/sync`).expect(202);
    await drain(app, owner.workspaceId);
    let view = (await owner.get(`/shipments/${parcel.id}`).expect(200)).body.data;
    expect(view).toMatchObject({ status: 'failed', failureReason: 'unreachable', deliveryAttempts: 1 });
    expect(view.actions[0]).toMatchObject({ key: 'retry_delivery', enabled: true, primary: true });
    expect(await db.notification.count({ where: { workspaceId: owner.workspaceId, type: 'shipment_failed' } })).toBeGreaterThan(0);
    const failures = (await owner.get('/shipments?shipmentStatus=failed').expect(200)).body.data;
    expect(failures.map((r: any) => r.id)).toContain(order.id);
    const home = (await owner.get('/dashboard/home').expect(200)).body.data;
    expect(JSON.stringify(home)).toContain(order.number);
    // the failed-parcel card (and the `shipment_failed` notification) open the delivery list filtered on the order
    // (`ids`, a real filter of GET /shipments) with the tracking panel of the parcel
    const link = `/delivery?tab=all&ids=${order.id}&sheet=${parcel.id}`;
    expect(home.queue.items.find((i: any) => i.key === `parcel:${parcel.id}`)?.path).toBe(link);
    const notified = (await owner.get('/notifications').expect(200)).body.data.find((n: any) => n.type === 'shipment_failed');
    expect(notified?.deepLink.web).toBe(link);
    expect((await owner.get(`/shipments?ids=${order.id}`).expect(200)).body.data.map((r: any) => r.id)).toEqual([order.id]);

    // "Relancer" (EcoTrack supports it): attempt 2, parcel out again
    view = (await owner.post(`/shipments/${parcel.id}/retry-delivery`, {}).expect(202)).body.data;
    await drain(app, owner.workspaceId);
    view = (await owner.get(`/shipments/${parcel.id}`).expect(200)).body.data;
    expect(view).toMatchObject({ status: 'out_for_delivery', deliveryAttempts: 2 });
    expect(fake.callsOf('retry', 'ecotrack')).toHaveLength(1);
    // two more failures ⇒ 3 attempts ⇒ "Marquer retournée" proposed
    await owner.post(`/shipments/${parcel.id}/mark-failed`, { reason: 'unreachable' }).expect(200);
    await owner.post(`/shipments/${parcel.id}/retry-delivery`, {}).expect(202);
    await drain(app, owner.workspaceId);
    view = (await owner.post(`/shipments/${parcel.id}/mark-failed`, { reason: 'refused' }).expect(200)).body.data;
    expect(view).toMatchObject({ deliveryAttempts: 3, failureReason: 'refused' });
    expect(view.actions[0]).toMatchObject({ key: 'mark_returned', primary: true });

    // ZR has no retry: COURIER_RETRY_UNSUPPORTED
    const zr = await shop('zrexpress');
    const { order: zo } = await confirmedOrder(zr.owner);
    const zp = await sendAndWork(app, zr.owner, zo);
    await zr.owner.post(`/shipments/${zp.id}/mark-failed`, { reason: 'unreachable' }).expect(200);
    expect((await zr.owner.post(`/shipments/${zp.id}/retry-delivery`, {}).expect(409)).body.error.code).toBe('COURIER_RETRY_UNSUPPORTED');
  });
});

describe('auto-send & stop-desks (D9, DLV-09)', () => {
  it('Workspace.autoSendToCourier ⇒ a confirmed order is sent to the default courier by the worker', async () => {
    const { owner } = await shop('zrexpress');
    await owner.patch('/workspace', { autoSendToCourier: true }).expect(200);
    const { order } = await confirmedOrder(owner);
    await drain(app, owner.workspaceId);
    const o = await reloadOrder(owner, order.id);
    expect(o).toMatchObject({ status: 'shipped', deliveryStatus: 'sent', shipment: { provider: 'zrexpress', trackingNumber: expect.stringMatching(/^ZR-/) } });
    // off ⇒ nothing sent
    await owner.patch('/workspace', { autoSendToCourier: false }).expect(200);
    const { order: manual } = await confirmedOrder(owner);
    await drain(app, owner.workspaceId);
    expect((await reloadOrder(owner, manual.id)).deliveryStatus).toBe('not_sent');
  });

  it('ORD-060 — automatic send on and the order cannot be sent as it is: it stays confirmed, no parcel, and its history says why (office to choose, no active courier) — once', async () => {
    const { owner, courier } = await shop('yalidine');
    await owner.patch('/workspace', { autoSendToCourier: true }).expect(200);
    const autoLines = (o: Record<string, any>) => o.history.filter((h: any) => h.field === 'deliveryStatus');
    // office (stop-desk) order saved without an office of the courier
    const { order } = await confirmedOrder(owner, { delivery: address({ isStopdesk: true, address: null }) });
    await drain(app, owner.workspaceId);
    const o = await reloadOrder(owner, order.id);
    expect(o).toMatchObject({ status: 'confirmed', deliveryStatus: 'not_sent' });
    expect(o.shipments).toHaveLength(0);
    expect(await db.shipment.count({ where: { orderId: order.id } })).toBe(0);
    expect(autoLines(o)).toHaveLength(1);
    expect(autoLines(o)[0]).toMatchObject({ to: 'not_sent', actor: { type: 'system' }, reason: 'envoi automatique au transporteur non fait · choisissez le bureau du transporteur (stop-desk), puis envoyez la commande' });
    // the job run twice says it once; the order is still sendable by hand
    await TenantContext.runSystem(() => app.app.get(ShipmentService).autoSend({ orderId: order.id, workspaceId: owner.workspaceId }));
    const again = await reloadOrder(owner, order.id);
    expect(autoLines(again)).toHaveLength(1);
    expect(again.version).toBe(o.version);
    expect(again.actions.find((a: any) => a.key === 'send_courier')).toMatchObject({ enabled: true });
    expect(fakeCourier(app).callsOf('create', 'yalidine')).toHaveLength(0);

    // the courier switched off after the option was turned on: the line names it
    await owner.patch(`/delivery/couriers/${courier.id}`, { isActive: false }).expect(200);
    const { order: home } = await confirmedOrder(owner);
    await drain(app, owner.workspaceId);
    const h = await reloadOrder(owner, home.id);
    expect(h).toMatchObject({ status: 'confirmed', deliveryStatus: 'not_sent' });
    expect(autoLines(h)).toHaveLength(1);
    expect(autoLines(h)[0].reason).toMatch(/^envoi automatique au transporteur non fait · Aucun transporteur actif/);

    // an order that IS sent automatically carries no such line (which orders are sent is unchanged)
    await owner.patch(`/delivery/couriers/${courier.id}`, { isActive: true }).expect(200);
    const { order: sendable } = await confirmedOrder(owner);
    await drain(app, owner.workspaceId);
    const s = await reloadOrder(owner, sendable.id);
    expect(await db.shipment.count({ where: { orderId: sendable.id } })).toBe(1);
    expect(s.deliveryStatus).not.toBe('not_sent');
    expect(s.history.some((x: any) => /envoi automatique/.test(x.reason ?? ''))).toBe(false);
  });

  it('a Yalidine account loads its stop-desks (centers) for the send dialog', async () => {
    const { owner } = await shop('yalidine');
    await drain(app, owner.workspaceId);
    const desks = (await owner.get('/delivery/stopdesks?provider=yalidine&wilayaId=16').expect(200)).body.data;
    expect(desks.map((d: any) => d.externalId).sort()).toEqual(['1601', '1602']);
  });
});

describe('orders side', () => {
  it('cancelling an order with a live courier parcel ⇒ DELIVERY_ORDER_ALREADY_SENT; delete too (04 §9)', async () => {
    const { owner } = await shop();
    const { order } = await confirmedOrder(owner);
    await sendAndWork(app, owner, order);
    const o = await reloadOrder(owner, order.id);
    expect((await owner.post(`/orders/${o.id}/cancel`, { reason: 'other' }).expect(409)).body.error.code).toBe('DELIVERY_ORDER_ALREADY_SENT');
    expect((await owner.delete(`/orders/${o.id}`).expect(409)).body.error.code).toBe('DELIVERY_ORDER_ALREADY_SENT');
    expect((await owner.post(`/orders/${o.id}/address`, { wilayaId: 16, communeText: 'Kouba', isStopdesk: false, address: 'Rue 12, Kouba centre' }).expect(409)).body.error.code).toBe('COURIER_ADDRESS_LOCKED');
  });
});

describe('UX-064 — a failed send is handled once the order is delivered / cancelled / returned (04 §22 "Order closed", FL-25 F-8)', () => {
  const failedSend = async () => {
    const { owner, courier } = await shop('zrexpress');
    const { order } = await confirmedOrder(owner, { delivery: { wilayaId: 16, communeText: 'Inconnue-sur-Mer', isStopdesk: false, address: 'Cité 200 logements, Bt 4' } });
    const parcel = await sendAndWork(app, owner, order);
    expect(parcel).toMatchObject({ status: 'failed', trackingNumber: null });
    return { owner, courier, order, parcel };
  };
  const action = (actions: { key: string }[], key: string) => actions.find((a) => a.key === key);

  it('delivered by hand: Home card handled « fait par », out of Échecs (tab, count, overview), failureHandled on the parcel and the row, every send refused with DELIVERY_ORDER_DELIVERED (422), nothing created', async () => {
    const { owner, courier, order, parcel } = await failedSend();
    // before: an open failure everywhere
    expect((await owner.get('/dashboard/home').expect(200)).body.data.queue.items.some((i: any) => i.key === `parcel:${parcel.id}`)).toBe(true);
    expect((await owner.get('/delivery/overview').expect(200)).body.data.tabs.failed).toBe(1);

    await owner.post(`/orders/${order.id}/deliver`, {}).expect(200);

    // Home › À traiter: the open card leaves, a greyed "handled" card « fait par <member> » takes its place for 24 h
    const home = (await owner.get('/dashboard/home').expect(200)).body.data;
    expect(home.queue.items.some((i: any) => i.key === `parcel:${parcel.id}`)).toBe(false);
    expect(home.queue.counts.parcel).toBe(0);
    expect(home.queue.items.find((i: any) => i.key === `parcel:${order.id}:handled`)).toMatchObject({ kind: 'parcel', path: `/orders/${order.id}#delivery`, handled: { by: { id: owner.userId } } });
    // older than 24 h ⇒ the handled card disappears
    await db.orderStatusHistory.updateMany({ where: { orderId: order.id, field: 'status', to: 'delivered' }, data: { at: new Date(Date.now() - 25 * 3_600_000) } });
    expect((await owner.get('/dashboard/home').expect(200)).body.data.queue.items.some((i: any) => i.ref?.orderId === order.id)).toBe(false);

    // Livraison › Échecs: tab, count and overview failures without it; the row (tab "Tous") says how it was handled
    expect((await owner.get('/shipments?shipmentStatus=failed').expect(200)).body.data.map((r: any) => r.id)).not.toContain(order.id);
    const overview = (await owner.get('/delivery/overview').expect(200)).body.data;
    expect(overview.tabs.failed).toBe(0);
    expect(overview.failures.map((r: any) => r.id)).not.toContain(order.id);
    const [row] = (await owner.get(`/shipments?ids=${order.id}`).expect(200)).body.data;
    expect(row.shipment).toMatchObject({ id: parcel.id, status: 'failed', failureHandled: 'delivered' });
    // merge of UX-060 + UX-064 (assumptions-log 2026-11-12): no send action is offered on a delivered order — left out of
    // `actions`, not greyed (`DELIVERY_ORDER_DELIVERED` is a NOT_OFFERED reason); the API still refuses them, below
    for (const key of ['send_courier', 'ship_manual', 'retry', 'change_courier']) expect(action(row.actions, key)).toBeUndefined();
    expect(row.actions.some((a: any) => a.primary && ['retry', 'change_courier', 'send_courier'].includes(a.key))).toBe(false);

    // the order page agrees (same presenters, same shared rule)
    const o = await reloadOrder(owner, order.id);
    expect(o.status).toBe('delivered');
    for (const key of ['send_courier', 'ship_manual']) expect(action(o.actions, key)).toBeUndefined();
    const view = (await owner.get(`/shipments/${parcel.id}`).expect(200)).body.data;
    expect(view.failureHandled).toBe('delivered');
    for (const key of ['retry', 'change_courier']) expect(action(view.actions, key)).toBeUndefined();

    // the server refuses every send with the readable code (never « Transition delivered → shipped »), nothing created
    const shipments = await db.shipment.count({ where: { orderId: order.id } });
    expect((await owner.post(`/shipments/${parcel.id}/retry`).expect(422)).body.error.code).toBe('DELIVERY_ORDER_DELIVERED');
    expect((await owner.post(`/shipments/${parcel.id}/change-courier`, { courierAccountId: courier.id }).expect(422)).body.error.code).toBe('DELIVERY_ORDER_DELIVERED');
    const resend = (await send(owner, o, { communeText: 'Kouba', codAmount: 100_000 }).expect(422)).body.error;
    expect(resend).toMatchObject({ code: 'DELIVERY_ORDER_DELIVERED', message: expect.stringContaining('déjà livrée') });
    expect((await owner.post(`/orders/${order.id}/ship-manual`, {}).expect(422)).body.error.code).toBe('DELIVERY_ORDER_DELIVERED');
    expect(await db.shipment.count({ where: { orderId: order.id } })).toBe(shipments);
    expect(fakeCourier(app).callsOf('create')).toHaveLength(1);
    expect((await reloadOrder(owner, order.id)).status).toBe('delivered');
  });

  it('cancelled order: the same refusal with its own word (DELIVERY_ORDER_CANCELLED), failure handled', async () => {
    const { owner, order, parcel } = await failedSend();
    await owner.post(`/orders/${order.id}/cancel`, { reason: 'other' }).expect(200);
    expect((await owner.get(`/shipments/${parcel.id}`).expect(200)).body.data.failureHandled).toBe('cancelled');
    expect((await owner.post(`/shipments/${parcel.id}/retry`).expect(422)).body.error.code).toBe('DELIVERY_ORDER_CANCELLED');
    expect((await send(owner, order).expect(422)).body.error.code).toBe('DELIVERY_ORDER_CANCELLED');
    expect((await owner.post(`/orders/${order.id}/ship-manual`, {}).expect(422)).body.error.code).toBe('DELIVERY_ORDER_CANCELLED');
    expect((await owner.get('/delivery/overview').expect(200)).body.data.tabs.failed).toBe(0);
  });

  it('existing data (#CMD-1008): an order delivered before the fix with its failed send is handled without any migration', async () => {
    const { owner, order, parcel } = await failedSend();
    // the state the old code left: order delivered, failed parcel untouched
    await db.order.update({ where: { id: order.id }, data: { status: 'delivered', deliveredAt: new Date(Date.now() - 2 * 86_400_000) } });
    expect((await owner.get('/dashboard/home').expect(200)).body.data.queue.items.some((i: any) => i.key === `parcel:${parcel.id}`)).toBe(false);
    expect((await owner.get('/delivery/overview').expect(200)).body.data.tabs.failed).toBe(0);
    expect((await owner.get(`/shipments/${parcel.id}`).expect(200)).body.data).toMatchObject({ status: 'failed', failureHandled: 'delivered' });
  });

  it('cross-workspace 404 on the refused routes', async () => {
    const { owner, order, parcel } = await failedSend();
    await owner.post(`/orders/${order.id}/deliver`, {}).expect(200);
    const other = await asOwner(app);
    await other.post(`/shipments/${parcel.id}/retry`).expect(404);
    await other.post(`/orders/${order.id}/shipments`, sendBody(order)).set(idem()).expect(404);
  });
});

describe('journey J08 — self-delivery parcels and delivery figures', () => {
  const manualShop = async () => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    return owner;
  };
  const shipManual = async (owner: Awaited<ReturnType<typeof asOwner>>, order: Record<string, any>, trackingNumber?: string) =>
    (await owner.post(`/orders/${order.id}/ship-manual`, trackingNumber ? { trackingNumber } : {}).expect(200)).body.data.shipments[0] as Record<string, any>;
  const keys = (actions: { key: string; enabled?: boolean }[]) => new Map(actions.map((a) => [a.key, a]));

  it('J08-4 a self-delivered parcel without tracking that fails is a failed attempt: Marquer livrée / retournée, no « Corriger et renvoyer », counted in « échecs du jour »; J08-9 change courier greyed without a courier', async () => {
    const owner = await manualShop();
    const { order } = await confirmedOrder(owner);
    const parcel = await shipManual(owner, order);
    expect(parcel).toMatchObject({ provider: 'manual', status: 'sent', trackingNumber: null });
    const failed = (await owner.post(`/shipments/${parcel.id}/mark-failed`, { reason: 'unreachable' }).expect(200)).body.data;
    const a = keys(failed.actions);
    expect(a.has('retry')).toBe(false);
    expect(a.get('mark_delivered')).toMatchObject({ enabled: true });
    expect(a.get('mark_returned')).toMatchObject({ enabled: true });
    expect(a.get('change_courier')).toMatchObject({ enabled: false, reasonCode: 'DELIVERY_NO_COURIER' });
    // the same menu on the delivery list row
    const [row] = (await owner.get(`/shipments?ids=${order.id}`).expect(200)).body.data;
    expect(keys(row.actions).has('retry')).toBe(false);
    expect(keys(row.actions).get('mark_delivered')).toMatchObject({ enabled: true });
    // « Corriger et renvoyer » is refused on it (nothing to resend at a courier)
    expect((await owner.post(`/shipments/${parcel.id}/retry`).expect(409)).body.error.code).toBe('CONFLICT');
    const ov = (await owner.get('/delivery/overview').expect(200)).body.data;
    expect(ov.tabs.failed).toBe(1);
    expect(ov.kpis.failedToday).toBe(1);
    // with a courier, « Changer de transporteur » is offered again
    await addCourier(owner, 'zrexpress');
    expect(keys((await owner.get(`/shipments/${parcel.id}`).expect(200)).body.data.actions).get('change_courier')).toMatchObject({ enabled: true });
  });

  it('row 107 (client list 29/11): a manual order shipped by the merchant is in « Livraison & suivi » (En transit, Toutes), the greyed courier send says who has the parcel; a 30-day silent parcel stays in « Sans mouvement »; a service order is never « à envoyer »', async () => {
    const owner = await manualShop();
    await addCourier(owner, 'zrexpress');
    const { order } = await confirmedOrder(owner);
    const parcel = await shipManual(owner, order);
    const view = await reloadOrder(owner, order.id);
    expect(view.shipments[0].events[0]).toMatchObject({ mappedStatus: 'sent' }); // « Expédition créée »
    expect(keys(view.actions).get('send_courier')).toMatchObject({ enabled: false, reasonCode: 'DELIVERY_ORDER_ALREADY_SENT', reasonParams: { provider: 'manual' } });
    const ids = async (q: string) => (await owner.get(`/shipments${q}`).expect(200)).body.data.map((r: any) => r.id);
    expect(await ids('')).toEqual([order.id]);
    expect(await ids('?shipmentStatus=pending,sent,picked_up,in_transit,out_for_delivery')).toEqual([order.id]);
    const [row] = (await owner.get('/shipments').expect(200)).body.data;
    expect(keys(row.actions).get('send_courier')).toMatchObject({ enabled: false, reasonParams: { provider: 'manual' } });
    expect((await owner.get('/delivery/overview').expect(200)).body.data.tabs).toMatchObject({ failed: 0, in_transit: 1, all: 1 });
    // a courier parcel without event for 30 days (`stale`)
    await db.shipment.update({ where: { id: parcel.id }, data: { provider: 'zrexpress', status: 'stale', trackingNumber: 'ZR-1', lastEventAt: new Date(Date.now() - 31 * 86_400_000) } });
    expect(await ids('?lastEvent=gt5d_stale')).toEqual([order.id]);
    expect((await owner.get('/delivery/overview').expect(200)).body.data.tabs).toMatchObject({ no_movement: 1 });
    // services only: no parcel to create
    const { order: service } = await confirmedOrder(owner);
    expect((await owner.get('/delivery/overview').expect(200)).body.data.tabs.to_send).toBe(1);
    await db.order.update({ where: { id: service.id }, data: { noDelivery: true } });
    expect((await owner.get('/delivery/overview').expect(200)).body.data.tabs.to_send).toBe(0);
    expect(await ids('')).toEqual([order.id]);
    expect((await owner.get('/orders/stats').expect(200)).body.data.confirmedNotSent).toBe(0);
  });

  it('J08-6 delivered after a failure with less cashed: COD encaissé = the cash (overview, parcel), 2nd attempt; J08-8 a sent self-delivery is « en transit », never « en attente de ramassage »', async () => {
    const owner = await manualShop();
    const { order: first } = await confirmedOrder(owner);
    const p1 = await shipManual(owner, first, 'QA-1');
    const ov0 = (await owner.get('/delivery/overview').expect(200)).body.data;
    expect(ov0.kpis).toMatchObject({ pendingPickup: 0, inTransit: 1 });
    expect(ov0.tabs.in_transit).toBe(1);
    await owner.post(`/shipments/${p1.id}/mark-failed`, { reason: 'address' }).expect(200);
    await owner.post(`/shipments/${p1.id}/mark-delivered`, { amountCollected: first.total - 250, reason: 'client a payé 250 DA de moins' }).set(idem()).expect(200);
    const { order: second } = await confirmedOrder(owner);
    const p2 = await shipManual(owner, second);
    await owner.post(`/shipments/${p2.id}/mark-delivered`, {}).set(idem()).expect(200);

    expect(await shipmentRow(p1.id)).toMatchObject({ status: 'delivered', deliveryAttempts: 2, codAmount: first.total - 250 });
    expect(await shipmentRow(p2.id)).toMatchObject({ status: 'delivered', deliveryAttempts: 1, codAmount: second.total });
    const cashed = (await cashOf(first.id)).reduce((n, c) => n + c.amount, 0) + (await cashOf(second.id)).reduce((n, c) => n + c.amount, 0);
    const ov = (await owner.get('/delivery/overview').expect(200)).body.data;
    expect(ov.kpis.byCourier).toEqual([expect.objectContaining({ provider: 'manual', delivered: 2, codCollected: cashed })]);
    expect(cashed).toBe(first.total - 250 + second.total);
    expect((await owner.get(`/shipments/${p1.id}`).expect(200)).body.data.codAmount).toBe(first.total - 250);
  });

  it('J08-10 stop-desk agencies: only of the couriers the shop uses (none ⇒ empty); J08-11 auto-send refused without a courier', async () => {
    const withYalidine = await asOwner(app);
    await addCourier(withYalidine, 'yalidine');
    await drain(app, withYalidine.workspaceId);
    expect((await withYalidine.get('/delivery/stopdesks?wilayaId=16').expect(200)).body.data.length).toBeGreaterThan(0);
    const none = await manualShop();
    expect((await none.get('/delivery/stopdesks?wilayaId=16').expect(200)).body.data).toEqual([]);
    expect((await none.get('/delivery/stopdesks?provider=yalidine&wilayaId=16').expect(200)).body.data).toEqual([]);
    expect((await none.patch('/workspace', { autoSendToCourier: true }).expect(422)).body.error.code).toBe('DELIVERY_NO_COURIER');
    await none.patch('/workspace', { autoSendToCourier: false }).expect(200);
  });

  it('J08v-1 a sent self-delivery is « ENVOYÉE » on the public page and in the orders export; its history keeps the raw values (the screens read them with the parcel)', async () => {
    const owner = await manualShop();
    const { order } = await confirmedOrder(owner);
    const parcel = await shipManual(owner, order);
    const token = (await shipmentRow(parcel.id)).publicTrackingToken;
    const pub = (await anonymous(app).get(`/track/${token}`).expect(200)).body.data;
    expect(pub).toMatchObject({ status: 'sent', statusLabel: 'ENVOYÉE' });
    expect(pub.events[0]).toMatchObject({ status: 'sent', label: 'ENVOYÉE' });
    await owner.post(`/shipments/${parcel.id}/mark-failed`, { reason: 'unreachable' }).expect(200);
    const o = await reloadOrder(owner, order.id);
    // « Livraison : ENVOYÉE → ÉCHEC » on the order page = raw `sent → failed` + the parcel of that moment (`parcelProviderAt`, manual)
    expect(o.history.find((h: any) => h.field === 'deliveryStatus' && h.to === 'failed')).toMatchObject({ from: 'sent' });
    expect(o.shipments.map((s: any) => s.provider)).toEqual(['manual']);
    const { order: moving } = await confirmedOrder(owner);
    await shipManual(owner, moving);
    const { default: request } = await import('supertest');
    const { readXlsx } = await import('../../src/modules/jobs/xlsx');
    const res = await owner.get('/orders/export?format=xlsx').set('Accept-Language', 'fr').expect(202);
    await drain(app, owner.workspaceId);
    const url = new URL((await jobOf(owner, res.body.data.jobId)).resultUrl);
    const file = (await request(app.http()).get(`${url.pathname}${url.search}`).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200)).body as Buffer;
    const [head, ...rows] = readXlsx(file);
    expect(rows.find((r) => r[head!.indexOf('N°')] === moving.number)![head!.indexOf('Livraison (statut)')]).toBe('ENVOYÉE');
  });

  it('J08v-4 « Montant à encaisser » = what the order page says is left: 0 for a returned parcel, the balance of a delivered / partly-paid one (order page, list, CSV, orders export, ZR Express file)', async () => {
    const owner = await manualShop();
    const { default: request } = await import('supertest');
    const { parseCsv } = await import('../../src/modules/jobs/table-file');
    const { readXlsx } = await import('../../src/modules/jobs/xlsx');
    const fileOf = async (path: string) => {
      const res = await owner.get(path).set('Accept-Language', 'fr').expect(202);
      await drain(app, owner.workspaceId);
      const url = new URL((await jobOf(owner, res.body.data.jobId)).resultUrl);
      return (await request(app.http()).get(`${url.pathname}${url.search}`).buffer(true).parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200)).body as Buffer;
    };
    // returned (a deposit paid first), delivered with 250 less, in transit with a payment after sending, not sent yet
    const { order: returned } = await confirmedOrder(owner);
    await owner.post(`/orders/${returned.id}/payments`, { amount: 500, method: 'ccp' }).set(idem()).expect(200);
    const pr = await shipManual(owner, returned);
    await owner.post(`/shipments/${pr.id}/mark-failed`, { reason: 'unreachable' }).expect(200);
    await owner.post(`/shipments/${pr.id}/mark-returned`, { reason: 'unreachable' }).set(idem()).expect(200);
    const { order: delivered } = await confirmedOrder(owner);
    const pd = await shipManual(owner, delivered);
    await owner.post(`/shipments/${pd.id}/mark-delivered`, { amountCollected: delivered.total - 250, reason: 'remise livreur' }).set(idem()).expect(200);
    const { order: moving } = await confirmedOrder(owner);
    await shipManual(owner, moving, 'QA-J08V-4');
    await owner.post(`/orders/${moving.id}/payments`, { amount: 1000, method: 'ccp' }).set(idem()).expect(200);
    const { order: waiting } = await confirmedOrder(owner);
    const expected = new Map([[returned.number, 0], [delivered.number, 250], [moving.number, moving.total - 1000], [waiting.number, waiting.total]]);
    // the order pages
    for (const o of [returned, delivered, moving, waiting]) expect((await reloadOrder(owner, o.id)).remaining).toBe(expected.get(o.number));
    // the delivery list rows
    const rows = (await owner.get('/shipments?pageSize=50').expect(200)).body.data as { orderNumber: string; remaining: number }[];
    for (const r of rows) expect(r.remaining).toBe(expected.get(r.orderNumber));
    expect(rows).toHaveLength(4);
    // the delivery CSV
    const [head, ...csv] = parseCsv((await fileOf('/delivery/export?format=csv')).toString('utf8'));
    const cod = head!.indexOf('Montant à encaisser');
    expect(cod).toBeGreaterThan(-1);
    expect(new Map(csv.map((r) => [r[0], Number(r[cod])]))).toEqual(expected);
    // the orders export (« Reste ») and the ZR Express file (COD in « Total »)
    const [oh, ...orows] = readXlsx(await fileOf('/orders/export?format=xlsx'));
    expect(new Map(orows.map((r) => [r[oh!.indexOf('N°')], Number(r[oh!.indexOf('Reste')])]))).toEqual(expected);
    const [zh, ...zrows] = parseCsv((await fileOf('/orders/export?scope=all&format=csv&courierFormat=zrexpress')).toString('utf8'));
    expect(new Map(zrows.map((r) => [r[zh!.indexOf('Référence')], Number(r[zh!.indexOf('Total')])]))).toEqual(expected);
  });
});

describe('shop options `shippedWhen` and `autoSendScope` (04 §1.2 / §1.5, owner decision 21/12/2026)', () => {
  type Owner = Awaited<ReturnType<typeof asOwner>>;
  const WAITING = 'colis créé chez le transporteur : la commande passera à « Expédiée » au ramassage';
  const option = (owner: Owner, options: Record<string, string>) => owner.patch('/workspace', { options }).expect(200);
  /** The courier reports `raw` for the parcel; « Actualiser » (its 5-min wait cleared) + the worker. */
  const courierSays = async (owner: Owner, parcel: Record<string, any>, raw: string) => {
    fakeCourier(app).setStatus(parcel.trackingNumber, raw);
    await app.app.get(RedisService).client.del(`trk:manual:${parcel.id}`);
    await owner.post(`/shipments/${parcel.id}/sync`).expect(202);
    await drain(app, owner.workspaceId);
  };
  /** A confirmed order taken in a Messenger conversation (the customer texts land there). */
  const talkingOrder = async (owner: Owner, page: Awaited<ReturnType<typeof connectedPage>>) => {
    const { conversation } = await receive(app, page, newSender(), { text: 'bonjour' });
    const { order, product } = await confirmedOrder(owner);
    await db.order.update({ where: { id: order.id }, data: { conversationId: conversation.id } });
    return { order, product, conversationId: conversation.id };
  };
  const texts = async (conversationId: string) => (await db.message.findMany({ where: { conversationId, author: 'system' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { text: true } })).map((m) => m.text ?? '');
  const enRoute = async (conversationId: string) => (await texts(conversationId)).filter((t) => t.includes('en route'));
  const statusLines = (o: Record<string, any>) => o.history.filter((h: any) => h.field === 'status').map((h: any) => `${h.from ?? ''}>${h.to}`);
  const shippedHooks = (orderId: string) => db.outbox.count({ where: { topic: 'webhook', key: { startsWith: `order.shipped:${orderId}` } } });
  const leftTheShop = async (owner: Owner) => (await owner.get('/analytics/overview?period=30d').expect(200)).body.data.kpis.deliveryRate.hint.shipped as number;

  it('shippedWhen = picked_up: the parcel is created, the order waits « En préparation » without « en route »; the pickup makes it « Expédiée » and sends the message — once', async () => {
    const { owner } = await shop('zrexpress');
    await option(owner, { shippedWhen: 'picked_up' });
    const page = await connectedPage(owner, app);
    const { order, conversationId } = await talkingOrder(owner, page);

    const parcel = await sendAndWork(app, owner, order);
    expect(parcel).toMatchObject({ status: 'sent', trackingNumber: expect.stringMatching(/^ZR-\d{6}$/) });
    let o = await reloadOrder(owner, order.id);
    expect(o).toMatchObject({ status: 'preparing', deliveryStatus: 'sent', shippedAt: null, shipment: { provider: 'zrexpress', status: 'sent', trackingNumber: parcel.trackingNumber } });
    // the order page says why a parcel exists and the order is not « Expédiée »
    expect(o.history.find((h: any) => h.field === 'status' && h.to === 'preparing')).toMatchObject({ from: 'confirmed', actor: { type: 'courier' }, reason: WAITING });
    expect(await enRoute(conversationId)).toEqual([]);
    expect(await shippedHooks(order.id)).toBe(0);
    // the team is told the parcel exists, as before
    expect(await db.notification.count({ where: { workspaceId: owner.workspaceId, type: 'shipment_created' } })).toBeGreaterThan(0);
    // the figures: a parcel waiting for the courier (« en attente de ramassage »), an order that has not left the shop yet
    expect((await owner.get('/delivery/overview').expect(200)).body.data.kpis).toMatchObject({ toSend: 0, pendingPickup: 1, inTransit: 0 });
    expect(await leftTheShop(owner)).toBe(0);
    // an order waiting for its courier is not cancelled / sent twice (as a shipped one)
    expect((await owner.post(`/orders/${order.id}/cancel`, { reason: 'changed_mind' }).set(idem()).expect(409)).body.error.code).toBe('DELIVERY_ORDER_ALREADY_SENT');
    expect((await send(owner, o).expect(409)).body.error.code).toBe('DELIVERY_ORDER_ALREADY_SENT');

    await courierSays(owner, parcel, 'Ramassé');
    o = await reloadOrder(owner, order.id);
    expect(o).toMatchObject({ status: 'shipped', deliveryStatus: 'in_transit', shipment: { status: 'picked_up' } });
    expect(o.shippedAt).not.toBeNull();
    expect(statusLines(o)).toEqual(expect.arrayContaining(['confirmed>preparing', 'preparing>shipped']));
    expect(o.history.find((h: any) => h.field === 'status' && h.to === 'shipped')).toMatchObject({ actor: { type: 'courier' } });
    const sent = await enRoute(conversationId);
    expect(sent).toHaveLength(1);
    // the same text as at creation under the default: number, public tracking page, the delivery company
    const row = await shipmentRow(parcel.id);
    expect(sent[0]).toContain(parcel.trackingNumber);
    expect(sent[0]).toContain(`/s/${row.publicTrackingToken}`);
    expect(sent[0]).toContain('(ZR Express)');
    expect(await shippedHooks(order.id)).toBe(1);
    expect(await leftTheShop(owner)).toBe(1);
    expect((await owner.get('/delivery/overview').expect(200)).body.data.kpis).toMatchObject({ pendingPickup: 0, inTransit: 1 });

    // the rest of the trip is unchanged — and « en route » is never said twice
    await courierSays(owner, parcel, 'Sorti en livraison');
    await courierSays(owner, parcel, 'Livré');
    o = await reloadOrder(owner, order.id);
    expect(o).toMatchObject({ status: 'delivered', deliveryStatus: 'delivered', paymentStatus: 'paid' });
    expect(await enRoute(conversationId)).toHaveLength(1);
    expect((await texts(conversationId)).some((t) => t.includes('en cours de livraison'))).toBe(true);
    expect(await shippedHooks(order.id)).toBe(1);
  });

  it('shippedWhen = picked_up: the pickup is never reported — the first later status ships the order (never behind its parcel); « en route » only while the parcel is on its way', async () => {
    const { owner } = await shop('ecotrack');
    await option(owner, { shippedWhen: 'picked_up' });
    const page = await connectedPage(owner, app);

    // out for delivery first: « en route » (with the tracking link), then « en cours de livraison »
    const out = await talkingOrder(owner, page);
    const p1 = await sendAndWork(app, owner, out.order);
    expect(await reloadOrder(owner, out.order.id)).toMatchObject({ status: 'preparing', deliveryStatus: 'sent' });
    await courierSays(owner, p1, 'Sorti en livraison');
    expect(await reloadOrder(owner, out.order.id)).toMatchObject({ status: 'shipped', deliveryStatus: 'out_for_delivery' });
    const said = (await texts(out.conversationId)).filter((t) => t.includes('en route') || t.includes('en cours de livraison'));
    expect(said).toHaveLength(2);
    expect(said[0]).toContain('en route');
    expect(said[0]).toContain(p1.trackingNumber);
    expect(said[1]).toContain('en cours de livraison');

    // an order the merchant had put « En préparation » himself waits there too (the delivery line of its history says why)
    const prepared = await talkingOrder(owner, page);
    const byHand = (await status(owner, prepared.order, 'preparing').expect(200)).body.data;
    const p2 = await sendAndWork(app, owner, byHand);
    let o = await reloadOrder(owner, prepared.order.id);
    expect(o).toMatchObject({ status: 'preparing', deliveryStatus: 'sent' });
    expect(o.history.find((h: any) => h.field === 'deliveryStatus' && h.to === 'sent')).toMatchObject({ reason: WAITING });
    // delivered first: the order is « Expédiée » then « Livrée » in the same instant (COD rule as before), no « en route » after the fact
    await courierSays(owner, p2, 'Livré');
    o = await reloadOrder(owner, prepared.order.id);
    expect(o).toMatchObject({ status: 'delivered', deliveryStatus: 'delivered', paymentStatus: 'paid', amountPaid: prepared.order.total });
    expect(o.shippedAt).not.toBeNull();
    expect(statusLines(o)).toEqual(expect.arrayContaining(['preparing>shipped', 'shipped>delivered']));
    expect(await enRoute(prepared.conversationId)).toEqual([]);
    expect(await shippedHooks(prepared.order.id)).toBe(1);

    // a failed attempt first: « Expédiée », the failure message, no « en route »
    const failed = await talkingOrder(owner, page);
    const p3 = await sendAndWork(app, owner, failed.order);
    await courierSays(owner, p3, 'Client absent');
    expect(await reloadOrder(owner, failed.order.id)).toMatchObject({ status: 'shipped', deliveryStatus: 'failed' });
    expect(await enRoute(failed.conversationId)).toEqual([]);

    // a return reported first (webhook): « Expédiée », waiting for the reception — which then closes the order as before
    const back = await talkingOrder(owner, page);
    const p4 = await sendAndWork(app, owner, back.order);
    await TenantContext.runAs(owner.workspaceId, () => db.$transaction((tx) => app.app.get(ShipmentEffects).apply(tx as unknown as Tx, p4.id, { rawStatus: 'Retour livré', mapped: 'returned', source: 'webhook' })));
    expect(await reloadOrder(owner, back.order.id)).toMatchObject({ status: 'shipped', deliveryStatus: 'returned' });
    expect(await enRoute(back.conversationId)).toEqual([]);
    await owner.post(`/shipments/${p4.id}/mark-returned`, { restoreStock: true }).set(idem()).expect(200);
    expect(await reloadOrder(owner, back.order.id)).toMatchObject({ status: 'returned' });

    // « Marquer retournée » by hand on a parcel still waiting (no courier report at all): the order closes, no refusal
    const silent = await talkingOrder(owner, page);
    const p5 = await sendAndWork(app, owner, silent.order);
    const stockBefore = await productStock(silent.product.id);
    await owner.post(`/shipments/${p5.id}/mark-returned`, { reason: 'refused', restoreStock: true }).set(idem()).expect(200);
    o = await reloadOrder(owner, silent.order.id);
    expect(o).toMatchObject({ status: 'returned', deliveryStatus: 'returned' });
    expect(statusLines(o)).toEqual(expect.arrayContaining(['preparing>shipped', 'shipped>returned']));
    expect(await productStock(silent.product.id)).toBe((stockBefore ?? 0) + 1);
    expect(await enRoute(silent.conversationId)).toEqual([]);
  });

  it('shippedWhen = picked_up: the parcel cancelled before the pickup puts the order back to « Confirmée » / not sent (or cancels it), as the cancel of a shipped order does', async () => {
    const { owner } = await shop('yalidine');
    await option(owner, { shippedWhen: 'picked_up' });
    const { order } = await confirmedOrder(owner);
    const parcel = await sendAndWork(app, owner, order, { isStopdesk: false });
    expect(await reloadOrder(owner, order.id)).toMatchObject({ status: 'preparing', deliveryStatus: 'sent' });
    await owner.post(`/shipments/${parcel.id}/cancel`, { then: 'confirmed' }).expect(202);
    await drain(app, owner.workspaceId);
    expect((await shipmentRow(parcel.id)).status).toBe('cancelled');
    const o = await reloadOrder(owner, order.id);
    expect(o).toMatchObject({ status: 'confirmed', deliveryStatus: 'not_sent', shippedAt: null });
    expect(o.history.find((h: any) => h.field === 'status' && h.from === 'preparing' && h.to === 'confirmed')).toMatchObject({ reason: 'parcel_cancelled' });
    expect(o.actions.find((a: any) => a.key === 'send_courier')).toMatchObject({ enabled: true });
    // sent again: it waits again
    const again = await sendAndWork(app, owner, o, { isStopdesk: false });
    expect(again.status).toBe('sent');
    expect(await reloadOrder(owner, order.id)).toMatchObject({ status: 'preparing', deliveryStatus: 'sent' });
    // « Annuler aussi la commande »
    await owner.post(`/shipments/${again.id}/cancel`, { then: 'cancelled', reason: 'changed_mind' }).expect(202);
    await drain(app, owner.workspaceId);
    expect(await reloadOrder(owner, order.id)).toMatchObject({ status: 'cancelled', cancelReason: 'changed_mind' });

    // a parcel never created at the courier (still queued at Djaber) leaves the order where it was, as before
    const { order: q } = await confirmedOrder(owner);
    fakeCourier(app).unavailable('yalidine', true);
    const queued = await send(owner, q, { isStopdesk: false }).expect(202);
    await db.outbox.updateMany({ where: { workspaceId: owner.workspaceId, processedAt: null, topic: 'job' }, data: { processedAt: new Date() } });
    await owner.post(`/shipments/${queued.body.data.id}/cancel`, { then: 'confirmed' }).expect(200);
    expect(await reloadOrder(owner, q.id)).toMatchObject({ status: 'confirmed', deliveryStatus: 'not_sent' });
    fakeCourier(app).unavailable('yalidine', false);

    // after the pickup the cancel is refused as before
    const { order: picked } = await confirmedOrder(owner);
    const p2 = await sendAndWork(app, owner, picked, { isStopdesk: false });
    await courierSays(owner, p2, 'Ramassé');
    expect((await owner.post(`/shipments/${p2.id}/cancel`, {}).expect(409)).body.error.code).toBe('COURIER_CANCEL_NOT_ALLOWED');
    expect(await reloadOrder(owner, picked.id)).toMatchObject({ status: 'shipped' });
  });

  it('shippedWhen = picked_up: own delivery is not concerned (shipped at once); « Marquer expédiée » by hand on a waiting order works as before and the pickup adds nothing', async () => {
    const { owner } = await shop('zrexpress');
    await option(owner, { shippedWhen: 'picked_up' });
    // « Livraison propre »: no courier will ever report a pickup
    const { order: own } = await confirmedOrder(owner);
    const ownParcel = (await owner.post(`/orders/${own.id}/ship-manual`, {}).expect(200)).body.data;
    expect(ownParcel).toMatchObject({ status: 'shipped', deliveryStatus: 'sent', shipments: [expect.objectContaining({ provider: 'manual', status: 'sent' })] });
    expect(ownParcel.shippedAt).not.toBeNull();
    const { order: bulk } = await confirmedOrder(owner);
    await owner.post('/shipments/bulk/ship-manual', { ids: [bulk.id] }).set(idem()).expect(200);
    expect(await reloadOrder(owner, bulk.id)).toMatchObject({ status: 'shipped', shipment: { provider: 'manual', status: 'sent' } });

    // a courier parcel waits; the merchant marks the order shipped himself
    const page = await connectedPage(owner, app);
    const { order, conversationId } = await talkingOrder(owner, page);
    const parcel = await sendAndWork(app, owner, order);
    const waiting = await reloadOrder(owner, order.id);
    expect(waiting).toMatchObject({ status: 'preparing', deliveryStatus: 'sent' });
    await status(owner, waiting, 'shipped').expect(200);
    let o = await reloadOrder(owner, order.id);
    expect(o).toMatchObject({ status: 'shipped', deliveryStatus: 'sent', shipment: { provider: 'zrexpress', status: 'sent' } });
    expect(await db.shipment.count({ where: { orderId: order.id } })).toBe(1);
    await courierSays(owner, parcel, 'Ramassé');
    o = await reloadOrder(owner, order.id);
    expect(o).toMatchObject({ status: 'shipped', deliveryStatus: 'in_transit' });
    expect(statusLines(o).filter((l: string) => l.endsWith('>shipped'))).toHaveLength(1);
    expect(await enRoute(conversationId)).toEqual([]);
  });

  it('shippedWhen = parcel_created (default, also when chosen back): « Expédiée » and « en route » at the creation of the parcel; the pickup changes the delivery status only', async () => {
    const { owner } = await shop('zrexpress');
    expect((await owner.get('/workspace').expect(200)).body.data.options).toMatchObject({ shippedWhen: 'parcel_created', autoSendScope: 'confirm_action' });
    await option(owner, { shippedWhen: 'picked_up' });
    await option(owner, { shippedWhen: 'parcel_created' });
    const page = await connectedPage(owner, app);
    const { order, conversationId } = await talkingOrder(owner, page);
    const parcel = await sendAndWork(app, owner, order);
    let o = await reloadOrder(owner, order.id);
    expect(o).toMatchObject({ status: 'shipped', deliveryStatus: 'sent' });
    expect(o.shippedAt).not.toBeNull();
    expect(o.history.some((h: any) => h.reason === WAITING)).toBe(false);
    expect(await enRoute(conversationId)).toHaveLength(1);
    expect(await leftTheShop(owner)).toBe(1);
    const version = o.version;
    await courierSays(owner, parcel, 'Ramassé');
    o = await reloadOrder(owner, order.id);
    expect(o).toMatchObject({ status: 'shipped', deliveryStatus: 'in_transit', version: version + 1 });
    expect([...statusLines(o)].sort()).toEqual(['>new', 'confirmed>shipped', 'new>confirmed']);
    expect(await enRoute(conversationId)).toHaveLength(1);
    expect(await shippedHooks(order.id)).toBe(1);
  });

  it('shippedWhen switched back to parcel_created while orders wait for their pickup: they still follow their parcel (« Expédiée » + one « en route » at the pickup, cancel before it ⇒ « Confirmée », return ⇒ « Retournée »); an order that never waited for its parcel keeps today\'s behaviour', async () => {
    const { owner } = await shop('yalidine');
    const page = await connectedPage(owner, app);
    await option(owner, { shippedWhen: 'picked_up' });
    const a = await talkingOrder(owner, page);
    const parcelA = await sendAndWork(app, owner, a.order, { isStopdesk: false });
    const { order: b } = await confirmedOrder(owner);
    const parcelB = await sendAndWork(app, owner, b, { isStopdesk: false });
    const { order: c } = await confirmedOrder(owner);
    const parcelC = await sendAndWork(app, owner, c, { isStopdesk: false });
    const e = await talkingOrder(owner, page);
    const parcelE = await sendAndWork(app, owner, e.order, { isStopdesk: false });
    for (const id of [a.order.id, b.id, c.id, e.order.id]) expect(await reloadOrder(owner, id)).toMatchObject({ status: 'preparing', deliveryStatus: 'sent', shippedAt: null });

    // the shop goes back to the default while four orders wait for their courier
    await option(owner, { shippedWhen: 'parcel_created' });
    expect((await owner.get('/workspace').expect(200)).body.data.options).toMatchObject({ shippedWhen: 'parcel_created' });
    expect(await enRoute(a.conversationId)).toEqual([]);

    // the pickup is reported: « Expédiée » and « en route », once — the order is not left « En préparation » behind its parcel
    await courierSays(owner, parcelA, 'Ramassé');
    let o = await reloadOrder(owner, a.order.id);
    expect(o).toMatchObject({ status: 'shipped', deliveryStatus: 'in_transit', shipment: { status: 'picked_up' } });
    expect(o.shippedAt).not.toBeNull();
    const sent = await enRoute(a.conversationId);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain(parcelA.trackingNumber);
    expect(await shippedHooks(a.order.id)).toBe(1);
    // the rest of the trip is unchanged — « en route » is never said twice
    await courierSays(owner, parcelA, 'Sorti en livraison');
    await courierSays(owner, parcelA, 'Livré');
    o = await reloadOrder(owner, a.order.id);
    expect(o).toMatchObject({ status: 'delivered', deliveryStatus: 'delivered' });
    expect(statusLines(o).filter((l: string) => l.endsWith('>shipped'))).toHaveLength(1);
    expect(await enRoute(a.conversationId)).toHaveLength(1);
    expect(await shippedHooks(a.order.id)).toBe(1);

    // a waiting parcel cancelled before its pickup: the order is back to « Confirmée » / not sent
    await owner.post(`/shipments/${parcelB.id}/cancel`, { then: 'confirmed' }).expect(202);
    await drain(app, owner.workspaceId);
    o = await reloadOrder(owner, b.id);
    expect(o).toMatchObject({ status: 'confirmed', deliveryStatus: 'not_sent', shippedAt: null });
    expect(o.history.find((h: any) => h.field === 'status' && h.from === 'preparing' && h.to === 'confirmed')).toMatchObject({ reason: 'parcel_cancelled' });
    // sent again under the default: « Expédiée » at once. This order waited for its FIRST parcel only: put back to
    // « Confirmée » by hand while the new parcel lives, the pickup of that one leaves it alone (today's behaviour)
    const parcelB2 = await sendAndWork(app, owner, o, { isStopdesk: false });
    o = await reloadOrder(owner, b.id);
    expect(o).toMatchObject({ status: 'shipped', deliveryStatus: 'sent', shipment: { status: 'sent' } });
    await status(owner, o, 'confirmed').expect(200);
    await courierSays(owner, parcelB2, 'Ramassé');
    o = await reloadOrder(owner, b.id);
    expect(o).toMatchObject({ status: 'confirmed', deliveryStatus: 'in_transit', shipment: { status: 'picked_up' } });
    expect(statusLines(o).filter((l: string) => l.endsWith('>shipped'))).toHaveLength(1);

    // a waiting parcel that comes back without any pickup reported: « Expédiée » then « Retournée » (the matrix has no « En préparation » → « Retournée »)
    await owner.post(`/shipments/${parcelC.id}/mark-returned`, { reason: 'refused', restoreStock: true }).set(idem()).expect(200);
    o = await reloadOrder(owner, c.id);
    expect(o).toMatchObject({ status: 'returned', deliveryStatus: 'returned' });
    expect(statusLines(o)).toEqual(expect.arrayContaining(['preparing>shipped', 'shipped>returned']));

    // a waiting order marked « Expédiée » then put back to « Confirmée » by hand: it was put to wait for this parcel, so the pickup still ships it and says « en route »
    await status(owner, await reloadOrder(owner, e.order.id), 'shipped').expect(200);
    await status(owner, await reloadOrder(owner, e.order.id), 'confirmed').expect(200);
    expect(await reloadOrder(owner, e.order.id)).toMatchObject({ status: 'confirmed', deliveryStatus: 'not_sent', shipment: { status: 'sent' } });
    expect(await enRoute(e.conversationId)).toEqual([]);
    await courierSays(owner, parcelE, 'Ramassé');
    expect(await reloadOrder(owner, e.order.id)).toMatchObject({ status: 'shipped', deliveryStatus: 'in_transit' });
    expect(await enRoute(e.conversationId)).toHaveLength(1);

    // an order that never waited (sent under the default, put back to « Confirmée » by hand while its parcel lives): today's behaviour — the pickup moves its delivery status only
    const d = await talkingOrder(owner, page);
    const parcelD = await sendAndWork(app, owner, d.order, { isStopdesk: false });
    o = await reloadOrder(owner, d.order.id);
    expect(o).toMatchObject({ status: 'shipped', deliveryStatus: 'sent' });
    expect(o.history.some((h: any) => h.reason === WAITING)).toBe(false);
    expect(await enRoute(d.conversationId)).toHaveLength(1);
    await status(owner, o, 'confirmed').expect(200);
    await courierSays(owner, parcelD, 'Ramassé');
    o = await reloadOrder(owner, d.order.id);
    expect(o).toMatchObject({ status: 'confirmed', deliveryStatus: 'in_transit', shipment: { status: 'picked_up' } });
    expect(statusLines(o).filter((l: string) => l.endsWith('>shipped'))).toHaveLength(1);
    expect(await enRoute(d.conversationId)).toHaveLength(1);
    expect(await shippedHooks(d.order.id)).toBe(1);
  });

  it('autoSendScope = confirm_action (default): with « Envoi automatique » on, an order created « Confirmée » (DLV-006) or moved straight to « En préparation » (ORD-021) is not sent', async () => {
    const { owner } = await shop('zrexpress');
    await owner.patch('/workspace', { autoSendToCourier: true }).expect(200);
    const { order: created } = await newOrder(owner, { status: 'confirmed' });
    expect(created.status).toBe('confirmed');
    const { order: fresh } = await newOrder(owner);
    const prepared = (await status(owner, fresh, 'preparing').expect(200)).body.data;
    await drain(app, owner.workspaceId);
    for (const o of [created, prepared]) {
      expect(await reloadOrder(owner, o.id)).toMatchObject({ status: o.status, deliveryStatus: 'not_sent' });
      expect(await db.shipment.count({ where: { orderId: o.id } })).toBe(0);
      expect(await db.outbox.count({ where: { topic: 'job', key: { startsWith: `autosend:${o.id}:` } } })).toBe(0);
    }
    expect(fakeCourier(app).callsOf('create', 'zrexpress')).toHaveLength(0);
    // the « Confirmer » action still sends
    const { order: confirmed } = await confirmedOrder(owner);
    await drain(app, owner.workspaceId);
    expect(await reloadOrder(owner, confirmed.id)).toMatchObject({ status: 'shipped', deliveryStatus: 'sent' });
  });

  it('autoSendScope = all_confirmed: an order created « Confirmée » and one moved straight to « En préparation » are sent too — once per order, only with « Envoi automatique » on', async () => {
    const { owner } = await shop('zrexpress');
    await option(owner, { autoSendScope: 'all_confirmed' });
    // the switch off: the option sends nothing by itself
    const { order: off } = await newOrder(owner, { status: 'confirmed' });
    await drain(app, owner.workspaceId);
    expect(await reloadOrder(owner, off.id)).toMatchObject({ status: 'confirmed', deliveryStatus: 'not_sent' });
    expect(await db.outbox.count({ where: { topic: 'job', key: { startsWith: `autosend:${off.id}:` } } })).toBe(0);

    await owner.patch('/workspace', { autoSendToCourier: true }).expect(200);
    const { order: created } = await newOrder(owner, { status: 'confirmed' });
    const { order: fresh } = await newOrder(owner);
    const prepared = (await status(owner, fresh, 'preparing').expect(200)).body.data;
    const { order: viaConfirm } = await confirmedOrder(owner);
    await drain(app, owner.workspaceId);
    for (const o of [created, prepared, viaConfirm]) {
      expect(await reloadOrder(owner, o.id)).toMatchObject({ status: 'shipped', deliveryStatus: 'sent', shipment: { provider: 'zrexpress', trackingNumber: expect.stringMatching(/^ZR-/) } });
      expect(await db.shipment.count({ where: { orderId: o.id } })).toBe(1);
      // one job per order
      expect(await db.outbox.count({ where: { topic: 'job', key: { startsWith: `autosend:${o.id}:` } } })).toBe(1);
    }
    expect(fakeCourier(app).callsOf('create', 'zrexpress')).toHaveLength(3);
    // the job run again changes nothing (already sent); a new order (« Nouvelle ») and confirmed → preparing send nothing
    await TenantContext.runSystem(() => app.app.get(ShipmentService).autoSend({ orderId: created.id, workspaceId: owner.workspaceId }));
    expect(await db.shipment.count({ where: { orderId: created.id } })).toBe(1);
    const { order: untouched } = await newOrder(owner);
    await owner.patch('/workspace', { autoSendToCourier: false }).expect(200);
    const { order: later } = await confirmedOrder(owner);
    await owner.patch('/workspace', { autoSendToCourier: true }).expect(200);
    await status(owner, later, 'preparing').expect(200);
    await drain(app, owner.workspaceId);
    expect(await reloadOrder(owner, untouched.id)).toMatchObject({ status: 'new', deliveryStatus: 'not_sent' });
    expect(await reloadOrder(owner, later.id)).toMatchObject({ status: 'preparing', deliveryStatus: 'not_sent' });
    expect(fakeCourier(app).callsOf('create', 'zrexpress')).toHaveLength(3);
  });

  it('autoSendScope = all_confirmed: same guards and same reason in the history when the order cannot be sent (office to choose); with shippedWhen = picked_up the sent order waits for the pickup', async () => {
    const { owner } = await shop('yalidine');
    await owner.patch('/workspace', { autoSendToCourier: true, options: { autoSendScope: 'all_confirmed' } }).expect(200);
    const { order: desk } = await newOrder(owner, { status: 'confirmed', delivery: address({ isStopdesk: true, address: null }) });
    await drain(app, owner.workspaceId);
    const o = await reloadOrder(owner, desk.id);
    expect(o).toMatchObject({ status: 'confirmed', deliveryStatus: 'not_sent' });
    expect(await db.shipment.count({ where: { orderId: desk.id } })).toBe(0);
    const lines = o.history.filter((h: any) => h.field === 'deliveryStatus');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ to: 'not_sent', actor: { type: 'system' }, reason: 'envoi automatique au transporteur non fait · choisissez le bureau du transporteur (stop-desk), puis envoyez la commande' });
    expect(fakeCourier(app).callsOf('create', 'yalidine')).toHaveLength(0);

    await option(owner, { shippedWhen: 'picked_up' });
    const { order: home } = await newOrder(owner, { status: 'confirmed' });
    await drain(app, owner.workspaceId);
    const waiting = await reloadOrder(owner, home.id);
    expect(waiting).toMatchObject({ status: 'preparing', deliveryStatus: 'sent', shipment: { provider: 'yalidine', status: 'sent', trackingNumber: expect.stringMatching(/^YAL-/) } });
    await courierSays(owner, waiting.shipments[0], 'Ramassé');
    expect(await reloadOrder(owner, home.id)).toMatchObject({ status: 'shipped', deliveryStatus: 'in_transit' });
  });
});
