// M2 — stock: adjustments → movements (CAT-05), variants (CAT-03), services (CAT-11), low-stock alerts (CAT-09),
// the journal (GDS-02), reversal, the dashboard (GDS-01), the snapshot, expenses & margins (GDS-09).
import { TenantResolver } from '../../src/core/tenancy/tenant.resolver';
import { algiersDay } from '../../src/core/time/algiers';
import { asAdmin, asOperator, asOwner } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { eventually } from '../support/m1';
import { adjust, createProduct, db, drain, testOrder, wsEvents } from '../support/m2';
import { orderBody, postOrder, seedFees, status } from '../support/m5';

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});

describe('POST /stock/adjustments', () => {
  it('AT-CAT-09 product-level adjustment on a variant product ⇒ PRODUCT_HAS_VARIANTS; on a variant ⇒ movement with variant; set-exact computes the delta; reason required', async () => {
    const owner = await asOwner(app);
    const p = await createProduct(owner, { sku: 'ADJ-V', stock: undefined, variants: [{ name: 'S', price: 2000, stock: 5 }, { name: 'M', price: 2000, stock: 3 }] });
    const [s, m] = p.variants;
    const refused = await adjust(owner, { productId: p.id, type: 'in', quantity: 2, reason: 'correction' }).expect(422);
    expect(refused.body.error.code).toBe('PRODUCT_HAS_VARIANTS');

    const added = await adjust(owner, { productId: p.id, variantId: s.id, type: 'in', quantity: 4, reason: 'correction', note: 'Réception' }).expect(201);
    expect(added.body.data).toMatchObject({ type: 'adjustment_in', quantity: 4, before: 5, after: 9, reason: 'correction', note: 'Réception', variant: { id: s.id, name: 'S' }, product: { id: p.id, hasVariants: true }, actor: { id: owner.userId }, reversed: false });
    const set = await adjust(owner, { productId: p.id, variantId: m.id, type: 'set', quantity: 1, reason: 'inventory' }).expect(201);
    expect(set.body.data).toMatchObject({ type: 'adjustment_out', quantity: -2, before: 3, after: 1, reason: 'inventory' });
    const up = await adjust(owner, { productId: p.id, variantId: m.id, type: 'set', quantity: 6, reason: 'inventory' }).expect(201);
    expect(up.body.data).toMatchObject({ type: 'adjustment_in', quantity: 5, before: 1, after: 6 });
    // product stock = Σ active variants, recomputed
    expect((await owner.get(`/products/${p.id}`).expect(200)).body.data).toMatchObject({ stock: 15, stockDetail: { total: 15 } });

    const noReason = await adjust(owner, { productId: p.id, variantId: s.id, type: 'in', quantity: 1 }).expect(422);
    expect(noReason.body.error.fields).toEqual({ reason: 'validation.required' });
    expect((await adjust(owner, { productId: p.id, variantId: s.id, type: 'in', quantity: 1, reason: 'order_created' }).expect(422)).body.error.fields.reason).toBe('validation.required');
    // row 105 (client list 29/11): the reason fits the direction — no loss on an entry, no restock on an exit
    for (const [type, reason] of [['in', 'loss'], ['in', 'breakage'], ['out', 'restock'], ['out', 'initial']]) {
      const refusedReason = (await adjust(owner, { productId: p.id, variantId: s.id, type, quantity: 1, reason }).expect(422)).body.error;
      expect([refusedReason.code, refusedReason.fields.reason]).toEqual(['VALIDATION_ERROR', 'validation.invalid']);
    }
    expect((await adjust(owner, { productId: p.id, variantId: s.id, type: 'in', quantity: 0, reason: 'other' }).expect(422)).body.error.code).toBe('STOCK_QUANTITY_ZERO');
    expect((await adjust(owner, { productId: p.id, variantId: s.id, type: 'set', quantity: 9, reason: 'other' }).expect(422)).body.error.code).toBe('STOCK_QUANTITY_ZERO');
    expect((await adjust(owner, { productId: p.id, variantId: s.id, type: 'in', quantity: -3, reason: 'other' }).expect(422)).body.error.fields.quantity).toBe('validation.quantity');
    const other = await createProduct(owner, { stock: undefined, variants: [{ name: 'X', price: 1 }] });
    expect((await adjust(owner, { productId: p.id, variantId: other.variants[0].id, type: 'in', quantity: 1, reason: 'other' }).expect(404)).body.error.code).toBe('VARIANT_NOT_FOUND');
    expect(await db.stockMovement.count({ where: { productId: p.id } })).toBe(5); // 2 opening + 3 adjustments
  });

  it('AT-CAT-03 variant product: stock = Σ active variants; variant below its min ⇒ low-stock alert; last variant removed ⇒ simple product again', async () => {
    const owner = await asOwner(app);
    const p = await createProduct(owner, { sku: 'VAR-1', stock: 7 });
    // first variant: the product's own quantity is written off, stock now lives on the variants
    const red = (await owner.post(`/products/${p.id}/variants`, { name: 'Rouge', sku: 'VAR-1-R', price: 2600, stock: 4, minStock: 2, attributes: { couleur: 'rouge' } }).expect(201)).body.data;
    expect(red).toMatchObject({ name: 'Rouge', sku: 'VAR-1-R', stock: 4, minStock: 2, stockState: 'ok', isActive: true, attributes: { couleur: 'rouge' } });
    const blue = (await owner.post(`/products/${p.id}/variants`, { name: 'Bleu', price: 2600, stock: 6 }).expect(201)).body.data;
    expect((await owner.get(`/products/${p.id}`).expect(200)).body.data).toMatchObject({ hasVariants: true, stock: 10, variantSummary: 'Rouge · Bleu' });
    const journal = await db.stockMovement.findMany({ where: { productId: p.id }, orderBy: { createdAt: 'asc' } });
    expect(journal.map((m) => [m.type, m.reason, m.quantity, m.variantId ? 'v' : 'p'])).toEqual([['in', 'initial', 7, 'p'], ['adjustment_out', 'other', -7, 'p'], ['in', 'initial', 4, 'v'], ['in', 'initial', 6, 'v']]);

    expect((await owner.post(`/products/${p.id}/variants`, { name: 'rouge', price: 100 }).expect(422)).body.error.fields).toEqual({ name: 'validation.invalid' });
    expect((await owner.post(`/products/${p.id}/variants`, { name: 'Vert', price: 0 }).expect(422)).body.error.fields.price).toBe('validation.price');
    expect((await owner.patch(`/products/${p.id}/variants/${red.id}`, { stock: 50 }).expect(422)).body.error.code).toBe('VALIDATION_ERROR'); // stock only by adjustment

    // crossing the variant threshold raises the alert (CAT-09: per variant)
    await adjust(owner, { productId: p.id, variantId: red.id, type: 'out', quantity: 2, reason: 'breakage' }).expect(201);
    await drain(app, owner.workspaceId);
    const notes = await db.notification.findMany({ where: { workspaceId: owner.workspaceId, type: 'stock_low' } });
    expect(notes).toHaveLength(1);
    expect(notes[0]!.data).toMatchObject({ productId: p.id, variantId: red.id, stock: 2, minStock: 2 });
    const low = await owner.get('/products/low-stock').expect(200);
    expect(low.body.data).toEqual([expect.objectContaining({ productId: p.id, variantId: red.id, variantName: 'Rouge', sku: 'VAR-1-R', stock: 2, minStock: 2, state: 'low' })]);
    expect((await owner.get(`/products/${p.id}`).expect(200)).body.data.stockState).toBe('low');

    // an inactive variant no longer counts in the product stock
    const off = await owner.patch(`/products/${p.id}/variants/${blue.id}`, { isActive: false, price: 2700, minStock: 1 }).expect(200);
    expect(off.body.data).toMatchObject({ isActive: false, price: 2700, minStock: 1, stock: 6 });
    expect((await owner.get(`/products/${p.id}`).expect(200)).body.data.stock).toBe(2);
    await owner.patch(`/products/${p.id}/variants/${blue.id}`, { isActive: true }).expect(200);

    // generator: one variant per combination, existing names skipped, 100 max
    const generated = await owner.post(`/products/${p.id}/variants/generate`, { attributes: [{ name: 'Couleur', values: ['Rouge', 'Noir'] }, { name: 'Taille', values: ['S', 'M'] }], defaultPrice: 3000, defaultStock: 1 }).expect(201);
    expect(generated.body.data.map((v: any) => v.name)).toEqual(['Rouge / S', 'Rouge / M', 'Noir / S', 'Noir / M']);
    expect(generated.body.data[0]).toMatchObject({ price: 3000, stock: 1, attributes: { Couleur: 'Rouge', Taille: 'S' } });
    const tooMany = await owner.post(`/products/${p.id}/variants/generate`, { attributes: [{ name: 'A', values: Array.from({ length: 11 }, (_, i) => `a${i}`) }, { name: 'B', values: Array.from({ length: 10 }, (_, i) => `b${i}`) }], defaultPrice: 1, defaultStock: 0 }).expect(422);
    expect(tooMany.body.error.code).toBe('VARIANT_LIMIT');
    expect((await owner.get(`/products/${p.id}/variants`).expect(200)).body.data).toHaveLength(6);
    expect((await owner.get(`/products/${p.id}`).expect(200)).body.data.stock).toBe(12);

    // soft delete: quantity leaves by a movement, parent recomputed, the name is free again
    await owner.delete(`/products/${p.id}/variants/${blue.id}`).expect(204);
    await owner.delete(`/products/${p.id}/variants/${blue.id}`).expect(404);
    expect((await owner.get(`/products/${p.id}`).expect(200)).body.data.stock).toBe(6);
    expect((await db.stockMovement.findFirstOrThrow({ where: { variantId: blue.id, refType: 'variant' } })).quantity).toBe(-6);
    await owner.post(`/products/${p.id}/variants`, { name: 'Bleu', price: 2600 }).expect(201);
    for (const v of (await owner.get(`/products/${p.id}/variants`).expect(200)).body.data) await owner.delete(`/products/${p.id}/variants/${v.id}`).expect(204);
    expect((await owner.get(`/products/${p.id}`).expect(200)).body.data).toMatchObject({ hasVariants: false, stock: 0, variants: [] });
    await adjust(owner, { productId: p.id, type: 'in', quantity: 3, reason: 'initial' }).expect(201); // product-level again
  });

  it('AT-CAT-02 service (trackStock=false): stock null, excluded from the dashboard value; adjustment ⇒ PRODUCT_NOT_STOCK_TRACKED', async () => {
    const owner = await asOwner(app);
    await db.workspace.update({ where: { id: owner.workspaceId }, data: { stockMode: 'advanced' } });
    await app.app.get(TenantResolver).invalidate(owner.workspaceId); // the workspace context is cached 30 s
    const service = await createProduct(owner, { name: 'Retouche', price: 800, costPrice: 100, trackStock: false, stock: 50 });
    expect(service).toMatchObject({ stock: null, trackStock: false });
    const refused = await adjust(owner, { productId: service.id, type: 'in', quantity: 1, reason: 'correction' }).expect(422);
    expect(refused.body.error.code).toBe('PRODUCT_NOT_STOCK_TRACKED');
    expect((await owner.post(`/products/${service.id}/variants`, { name: 'Express', price: 1200 }).expect(422)).body.error.code).toBe('PRODUCT_NOT_STOCK_TRACKED');
    expect((await owner.post('/products/bulk/min-stock', { ids: [service.id], minStock: 3 }).expect(200)).body.data.results[0]).toMatchObject({ ok: false, error: { code: 'PRODUCT_NOT_STOCK_TRACKED' } });

    await createProduct(owner, { name: 'Tracked', price: 1000, costPrice: 600, stock: 10 });
    const overview = (await owner.get('/stock/overview').expect(200)).body.data;
    expect(overview).toMatchObject({ mode: 'advanced', totalProducts: 2, trackedProducts: 1, services: 1, totalItems: 10, valueAtCost: 6000, valueAtRetail: 10000, potentialMargin: 4000, lowStockCount: 0, outOfStockCount: 0 });
    expect((await owner.get('/products/low-stock').expect(200)).body.data).toEqual([]);
    expect((await owner.get(`/stock/snapshot?date=${algiersDay()}`).expect(200)).body.data.map((r: any) => r.name)).toEqual(['Tracked']);

    // tracked → service writes the quantity off and clears it; service → tracked starts at 0
    const tracked = await createProduct(owner, { name: 'Bascule', price: 500, stock: 4 });
    const off = await owner.patch(`/products/${tracked.id}`, { trackStock: false, version: 1 }).expect(200);
    expect(off.body.data).toMatchObject({ trackStock: false, stock: null, stockState: 'untracked' });
    expect((await db.stockMovement.findMany({ where: { productId: tracked.id }, orderBy: { createdAt: 'asc' } })).map((m) => m.quantity)).toEqual([4, -4]);
    expect((await owner.patch(`/products/${tracked.id}`, { trackStock: true, version: 2 }).expect(200)).body.data).toMatchObject({ trackStock: true, stock: 0 });
  });

  it('in / out / set on a simple product; insufficient ⇒ STOCK_INSUFFICIENT {available}; force lets Admin+ go negative', async () => {
    const owner = await asOwner(app);
    const p = await createProduct(owner, { stock: 5 });
    const out = await adjust(owner, { productId: p.id, type: 'out', quantity: 2, reason: 'loss' }).expect(201);
    expect(out.body.data).toMatchObject({ type: 'adjustment_out', quantity: -2, before: 5, after: 3, variant: null, reference: null });
    const short = await adjust(owner, { productId: p.id, type: 'out', quantity: 4, reason: 'loss' }).expect(422);
    expect(short.body.error).toMatchObject({ code: 'STOCK_INSUFFICIENT', params: { available: 3 } });
    const forced = await adjust(owner, { productId: p.id, type: 'out', quantity: 4, reason: 'loss', force: true }).expect(201);
    expect(forced.body.data).toMatchObject({ before: 3, after: -1 });
    expect((await owner.get(`/products/${p.id}`).expect(200)).body.data).toMatchObject({ stock: -1, stockState: 'out' });
    // client list L75 (Boutique de Lalla 22/11): a stock below 0 can be refilled — an entry or a « définir » that raises it is not refused
    const back = await adjust(owner, { productId: p.id, type: 'out', quantity: 10, reason: 'loss', force: true }).expect(201);
    expect(back.body.data).toMatchObject({ before: -1, after: -11 });
    expect((await adjust(owner, { productId: p.id, type: 'in', quantity: 5, reason: 'correction' }).expect(201)).body.data).toMatchObject({ before: -11, after: -6 });
    await adjust(owner, { productId: p.id, type: 'out', quantity: 4, reason: 'loss', force: true }).expect(201); // -10
    expect((await adjust(owner, { productId: p.id, type: 'set', quantity: 2, reason: 'inventory' }).expect(201)).body.data).toMatchObject({ before: -10, after: 2 });
    expect((await adjust(owner, { productId: p.id, type: 'out', quantity: 3, reason: 'loss' }).expect(422)).body.error.code).toBe('STOCK_INSUFFICIENT');
    expect((await adjust(owner, { productId: '018f0000-0000-7000-8000-000000000000', type: 'in', quantity: 1, reason: 'other' }).expect(404)).body.error.code).toBe('NOT_FOUND');
    const audit = await eventually(() => db.auditLog.findFirst({ where: { workspaceId: owner.workspaceId, action: 'stock.adjust', entityId: out.body.data.id } }));
    expect(audit).toMatchObject({ entity: 'StockMovement', actorId: owner.userId });
    // client list L76 (02/12): a product sold out of stock goes below 0 on a manual « Sortie » without « Forcer »
    const backorder = await createProduct(owner, { name: 'Veste rupture', stock: 2, sellOutOfStock: true });
    expect((await adjust(owner, { productId: backorder.id, type: 'out', quantity: 5, reason: 'loss' }).expect(201)).body.data).toMatchObject({ before: 2, after: -3 });
  });

  it('Idempotency-Key required; replay returns the stored movement once; roles (Admin+) and cross-workspace 404', async () => {
    const owner = await asOwner(app);
    const admin = await asAdmin(app, owner.workspaceId);
    const operator = await asOperator(app, owner.workspaceId);
    const stranger = await asOwner(app);
    const p = await createProduct(owner, { stock: 5 });
    const body = { productId: p.id, type: 'in', quantity: 3, reason: 'correction' };

    expect((await owner.post('/stock/adjustments', body).expect(400)).body.error.code).toBe('IDEMPOTENCY_KEY_MISSING');
    const first = await owner.post('/stock/adjustments', body).set('Idempotency-Key', 'adj-1').expect(201);
    const replay = await owner.post('/stock/adjustments', body).set('Idempotency-Key', 'adj-1').expect(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual(first.body);
    expect((await owner.post('/stock/adjustments', { ...body, quantity: 9 }).set('Idempotency-Key', 'adj-1').expect(422)).body.error.code).toBe('IDEMPOTENCY_MISMATCH');
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).stock).toBe(8);

    await adjust(admin, body).expect(201);
    expect((await adjust(operator, body).expect(403)).body.error.code).toBe('FORBIDDEN');
    expect((await adjust(stranger, body).expect(404)).body.error.code).toBe('NOT_FOUND');
    // the operator reads the journal and the dashboard
    expect((await operator.get('/stock/movements').expect(200)).body.meta.total).toBe(3);
    await operator.get('/stock/overview').expect(200);
    await operator.get(`/stock/movements/${first.body.data.id}`).expect(200);
    expect((await operator.post(`/stock/movements/${first.body.data.id}/reverse`, {}).expect(403)).body.error.code).toBe('FORBIDDEN');
    // …with the reverse entry greyed out
    expect((await operator.get(`/stock/movements/${first.body.data.id}`).expect(200)).body.data.actions).toEqual([{ key: 'open_product', enabled: true }, { key: 'reverse', enabled: false, reasonCode: 'FORBIDDEN' }]);
    await stranger.get(`/stock/movements/${first.body.data.id}`).expect(404);
    await stranger.post(`/stock/movements/${first.body.data.id}/reverse`, {}).expect(404);
    expect((await stranger.get('/stock/movements').expect(200)).body.data).toEqual([]);
  });
});

describe('low stock (CAT-09)', () => {
  it('tester notes 25/10: two variants of one product going low the same day ⇒ one alert each', async () => {
    const owner = await asOwner(app);
    const p = await createProduct(owner, { name: 'Tee', sku: 'TEE-V', variants: [{ name: 'S', price: 1500, stock: 5, minStock: 2 }, { name: 'M', price: 1500, stock: 5, minStock: 2 }] });
    const [vs, vm] = (await owner.get(`/products/${p.id}/variants`).expect(200)).body.data;
    await adjust(owner, { productId: p.id, variantId: vs.id, type: 'out', quantity: 3, reason: 'breakage' }).expect(201);
    await adjust(owner, { productId: p.id, variantId: vm.id, type: 'out', quantity: 3, reason: 'breakage' }).expect(201);
    const keys = (await db.outbox.findMany({ where: { workspaceId: owner.workspaceId, topic: 'notification', key: { startsWith: 'stock_low:' } } })).map((r) => r.key).sort();
    expect(keys).toEqual([`stock_low:${p.id}:${vm.id}:${algiersDay()}`, `stock_low:${p.id}:${vs.id}:${algiersDay()}`].sort());
  });

  it('AT-CAT-08 low-stock crossing ⇒ one notification per day max; `stock.low` webhook once', async () => {
    const owner = await asOwner(app);
    const admin = await asAdmin(app, owner.workspaceId);
    const p = await createProduct(owner, { name: 'Savon', sku: 'SAV-1', stock: 10, minStock: 4 });
    // M10: the grouped `product.approved` of the creation (auto-approved) is not part of the stock rows
    const lowRows = () => db.outbox.findMany({ where: { workspaceId: owner.workspaceId, topic: { in: ['notification', 'webhook'] }, NOT: [{ key: { startsWith: 'product_approved:' } }, { key: { startsWith: 'product.moderation_changed:' } }] }, orderBy: { createdAt: 'asc' } });

    await adjust(owner, { productId: p.id, type: 'out', quantity: 3, reason: 'breakage' }).expect(201); // 7: above the threshold
    expect(await lowRows()).toHaveLength(0);
    await adjust(owner, { productId: p.id, type: 'out', quantity: 3, reason: 'breakage' }).expect(201); // 4 = min ⇒ low
    const first = await lowRows();
    expect(first.map((r) => `${r.topic} ${r.key}`).sort()).toEqual([`notification stock_low:${p.id}:${algiersDay()}`, `webhook stock.low:${p.id}:${algiersDay()}`]);
    expect(first.find((r) => r.topic === 'webhook')!.payload).toMatchObject({ event: 'stock.low', data: { productId: p.id, sku: 'SAV-1', name: 'Savon', stock: 4, minStock: 4 } });
    expect((await wsEvents(owner.workspaceId, 'product.updated')).at(-1)!.payload.product).toMatchObject({ id: p.id, stock: 4, lowStock: true });

    // back above, then under again the same day: no second notification, no second webhook
    await adjust(owner, { productId: p.id, type: 'in', quantity: 5, reason: 'correction' }).expect(201);
    await adjust(owner, { productId: p.id, type: 'out', quantity: 6, reason: 'loss' }).expect(201); // 3
    expect(await lowRows()).toHaveLength(2);
    await drain(app, owner.workspaceId);
    await drain(app, owner.workspaceId);
    const notifications = await db.notification.findMany({ where: { workspaceId: owner.workspaceId, type: 'stock_low' } });
    expect(notifications.map((n) => n.userId).sort()).toEqual([owner.userId, admin.userId].sort()); // one row per member
    expect(notifications[0]!.data).toMatchObject({ productId: p.id, stock: 4, minStock: 4 });

    // reaching 0 is a different event: stock.out, once
    await adjust(owner, { productId: p.id, type: 'set', quantity: 0, reason: 'inventory' }).expect(201);
    await adjust(owner, { productId: p.id, type: 'in', quantity: 1, reason: 'correction' }).expect(201);
    await adjust(owner, { productId: p.id, type: 'out', quantity: 1, reason: 'loss' }).expect(201);
    expect((await lowRows()).map((r) => r.key).sort()).toEqual([`stock.low:${p.id}:${algiersDay()}`, `stock.out:${p.id}:${algiersDay()}`, `stock_low:${p.id}:${algiersDay()}`, `stock_out:${p.id}:${algiersDay()}`]);
    const list = await owner.get('/products?lowStock=1').expect(200);
    expect(list.body.data.map((r: any) => [r.id, r.stockState])).toEqual([[p.id, 'out']]);
    expect((await owner.get('/products/low-stock').expect(200)).body.data).toEqual([expect.objectContaining({ productId: p.id, variantId: null, stock: 0, state: 'out' })]);
    expect((await owner.get('/stock/overview').expect(200)).body.data).toMatchObject({ mode: 'simple', lowStockCount: 0, outOfStockCount: 1, valueAtCost: null });
  });
});

describe('movements journal (GDS-02), reverse, snapshot', () => {
  it('filters (product, variant, type, reason, actor, dates, quantity, category, search), sort, paging; reverse = inverse movement', async () => {
    const owner = await asOwner(app);
    const admin = await asAdmin(app, owner.workspaceId);
    const category = (await owner.post('/categories', { name: 'Hygiène' }).expect(201)).body.data.id;
    const a = await createProduct(owner, { name: 'Gel douche', sku: 'GEL', stock: 20, categoryId: category });
    const b = await createProduct(owner, { name: 'Brosse', sku: 'BRO', stock: undefined, variants: [{ name: 'Souple', price: 300, stock: 8 }] });
    const out = (await adjust(admin, { productId: a.id, type: 'out', quantity: 5, reason: 'breakage', note: 'Carton écrasé' }).expect(201)).body.data;
    await adjust(owner, { productId: b.id, variantId: b.variants[0].id, type: 'in', quantity: 2, reason: 'correction' }).expect(201);
    const total = async (qs: string) => (await owner.get(`/stock/movements?${qs}`).expect(200)).body.meta.total;

    const all = await owner.get('/stock/movements').expect(200);
    expect(all.body.meta).toMatchObject({ page: 1, pageSize: 25, total: 4 });
    expect(all.body.data[0]).toMatchObject({ type: 'adjustment_in', quantity: 2, variant: { name: 'Souple' }, product: { sku: 'BRO' } }); // newest first
    expect(await total(`productId=${a.id}`)).toBe(2);
    expect(await total(`variantId=${b.variants[0].id}`)).toBe(2);
    expect(await total('type=in')).toBe(2);
    expect(await total('type=adjustment_out,adjustment_in')).toBe(2);
    expect(await total('reason=breakage')).toBe(1);
    expect(await total('refType=manual')).toBe(4);
    expect(await total(`createdById=${admin.userId}`)).toBe(1);
    expect(await total('createdById=system')).toBe(0);
    expect(await total(`from=${algiersDay()}&to=${algiersDay()}`)).toBe(4);
    expect(await total(`to=${algiersDay(new Date(Date.now() - 86400_000))}`)).toBe(0);
    expect(await total('minQty=5')).toBe(3);
    expect(await total('maxQty=5')).toBe(2);
    expect(await total(`categoryId=${category}`)).toBe(2);
    expect(await total('q=carton')).toBe(1);
    expect(await total('q=souple')).toBe(2);
    expect(await total('q=gel')).toBe(2);
    expect((await owner.get('/stock/movements?sort=createdAt').expect(200)).body.data[0]).toMatchObject({ type: 'in', quantity: 20 });
    expect((await owner.get('/stock/movements?sort=quantity').expect(400)).body.error.code).toBe('BAD_REQUEST');
    expect((await owner.get('/stock/movements?type=nope').expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    expect((await owner.get('/stock/movements?limit=2').expect(200)).body.data).toHaveLength(2);

    // contre-passer: the journal is append-only, the correction is a new movement
    const reversed = await owner.post(`/stock/movements/${out.id}/reverse`, { note: 'Erreur de saisie' }).expect(201);
    expect(reversed.body.data).toMatchObject({ type: 'adjustment_in', quantity: 5, before: 15, after: 20, reason: 'correction', note: 'Erreur de saisie', reference: { type: 'manual', id: out.id } });
    const original = (await owner.get(`/stock/movements/${out.id}`).expect(200)).body.data;
    expect(original).toMatchObject({ reversed: true, quantity: -5, lockedBy: 'reversed', reversedAt: expect.any(String) });
    // full-test 15/11 STOCK-06: the reversal names the movement it cancels, never a raw id as its reference label
    expect(reversed.body.data).toMatchObject({ reversalOf: { id: out.id }, lockedBy: 'reversal', reference: { label: '' } });
    expect(original.actions.find((x: any) => x.key === 'reverse')).toEqual({ key: 'reverse', enabled: false, reasonCode: 'GDS_MOVEMENT_IMMUTABLE' });
    expect((await owner.post(`/stock/movements/${out.id}/reverse`).expect(403)).body.error.code).toBe('GDS_MOVEMENT_IMMUTABLE'); // once (a body is optional)
    expect((await owner.post(`/stock/movements/${reversed.body.data.id}/reverse`, {}).expect(403)).body.error.code).toBe('GDS_MOVEMENT_IMMUTABLE'); // a reversal is final
    expect((await db.product.findUniqueOrThrow({ where: { id: a.id } })).stock).toBe(20);
    // a reversal that would make the stock negative is refused
    const small = await createProduct(owner, { stock: 0 });
    const plus = (await adjust(owner, { productId: small.id, type: 'in', quantity: 3, reason: 'correction' }).expect(201)).body.data;
    await adjust(owner, { productId: small.id, type: 'out', quantity: 3, reason: 'loss' }).expect(201);
    expect((await owner.post(`/stock/movements/${plus.id}/reverse`, {}).expect(422)).body.error.code).toBe('STOCK_INSUFFICIENT');
  });

  it('snapshot: stock as of the end of a day, replayed from the movements; before the workspace existed ⇒ INVALID_DATE_RANGE', async () => {
    const owner = await asOwner(app);
    await db.workspace.update({ where: { id: owner.workspaceId }, data: { createdAt: new Date(Date.now() - 10 * 86400_000) } });
    const p = await createProduct(owner, { name: 'Bougie', sku: 'BOU', price: 900, costPrice: 400, stock: 12 });
    const v = await createProduct(owner, { name: 'Vase', sku: 'VAS', costPrice: 1000, stock: undefined, variants: [{ name: 'Grand', sku: 'VAS-G', price: 5000, costPrice: 1500, stock: 2 }] });
    await adjust(owner, { productId: p.id, type: 'out', quantity: 2, reason: 'loss' }).expect(201);
    // age the rows: created 3 days ago, the loss happened yesterday; one more movement today
    const daysAgo = (n: number) => new Date(Date.now() - n * 86400_000);
    await db.product.updateMany({ where: { workspaceId: owner.workspaceId }, data: { createdAt: daysAgo(3) } });
    await db.productVariant.updateMany({ where: { workspaceId: owner.workspaceId }, data: { createdAt: daysAgo(3) } });
    await db.stockMovement.updateMany({ where: { workspaceId: owner.workspaceId, reason: 'initial' }, data: { createdAt: daysAgo(3) } });
    await db.stockMovement.updateMany({ where: { workspaceId: owner.workspaceId, reason: 'loss' }, data: { createdAt: daysAgo(1) } });
    await adjust(owner, { productId: p.id, type: 'in', quantity: 30, reason: 'correction' }).expect(201);

    const today = await owner.get(`/stock/snapshot?date=${algiersDay()}`).expect(200);
    expect(today.body.data).toEqual([
      { productId: p.id, variantId: null, name: 'Bougie', sku: 'BOU', quantityAtDate: 40, costPriceAtDate: 400, valueAtDate: 16000 },
      { productId: v.id, variantId: v.variants[0].id, name: 'Vase — Grand', sku: 'VAS-G', quantityAtDate: 2, costPriceAtDate: 1500, valueAtDate: 3000 },
    ]);
    expect(today.body.meta).toMatchObject({ total: 2, totalValue: 19000, date: algiersDay(), page: 1 });
    const yesterday = await owner.get(`/stock/snapshot?date=${algiersDay(daysAgo(1))}`).expect(200);
    expect(yesterday.body.data.map((r: any) => r.quantityAtDate)).toEqual([10, 2]);
    const before = await owner.get(`/stock/snapshot?date=${algiersDay(daysAgo(2))}&q=bou`).expect(200);
    expect(before.body.data).toEqual([expect.objectContaining({ name: 'Bougie', quantityAtDate: 12, valueAtDate: 4800 })]);
    expect((await owner.get(`/stock/snapshot?date=${algiersDay(daysAgo(5))}`).expect(200)).body.data).toEqual([]); // nothing existed yet
    expect((await owner.get(`/stock/snapshot?date=${algiersDay(daysAgo(30))}`).expect(422)).body.error.code).toBe('INVALID_DATE_RANGE');
    expect((await owner.get('/stock/snapshot').expect(422)).body.error.fields.date).toBe('validation.required');
    expect((await owner.get('/stock/snapshot?date=2026-13-45').expect(422)).body.error.fields.date).toBe('validation.date');
  });
});

describe('expenses & margins (GDS-09)', () => {
  it('CRUD of product expenses; true cost = weighted cost + per-unit + fixed / units sold; margin % on the price', async () => {
    const owner = await asOwner(app);
    const operator = await asOperator(app, owner.workspaceId);
    const stranger = await asOwner(app);
    const p = await createProduct(owner, { name: 'Parfum', price: 6000, costPrice: 3000, stock: 30 });
    expect((await owner.get(`/products/${p.id}/margins`).expect(200)).body.data).toMatchObject({ weightedCost: 3000, expensesPerUnit: 0, trueCost: 3000, marginDzd: 3000, marginPct: 50 });

    const packaging = await owner.post(`/products/${p.id}/expenses`, { category: 'packaging', amount: 200, isPerUnit: true, description: 'Coffret' }).expect(201);
    expect(packaging.body.data).toMatchObject({ category: 'packaging', amount: 200, isPerUnit: true, description: 'Coffret', productId: p.id });
    const ads = await owner.post(`/products/${p.id}/expenses`, { category: 'marketing', amount: 4000, isPerUnit: false, date: algiersDay(new Date(Date.now() - 60 * 86400_000)) }).expect(201);
    await owner.post(`/products/${p.id}/expenses`, { category: 'marketing', amount: 1000, isPerUnit: false }).expect(201);
    expect((await owner.get(`/products/${p.id}/expenses`).expect(200)).body.data).toHaveLength(3);
    // nothing sold yet: the fixed expense of the period weighs on one unit; the one dated 60 days ago is outside the 30-day period
    expect((await owner.get(`/products/${p.id}/margins`).expect(200)).body.data).toMatchObject({ expensesPerUnit: 1200, trueCost: 4200, marginDzd: 1800, marginPct: 30 });
    await testOrder(owner.workspaceId, p, { quantity: 10, unitPrice: 6000, status: 'delivered' });
    await testOrder(owner.workspaceId, p, { quantity: 4, unitPrice: 6000, status: 'cancelled' });
    const margins = (await owner.get(`/products/${p.id}/margins`).expect(200)).body.data;
    expect(margins).toMatchObject({ expensesPerUnit: 300, trueCost: 3300, marginDzd: 2700, marginPct: 45, sales30d: { units: 10, revenue: 60000 } });
    expect((await owner.get(`/products/${p.id}`).expect(200)).body.data.pricing).toEqual(margins);
    // tester report 2026-10-20: the list shows (and filters on) the same margin as the product page, expenses included
    const listed = (await owner.get(`/products?ids=${p.id}`).expect(200)).body.data[0];
    expect(listed.marginPct).toBe(45);
    expect((await owner.get(`/products/${p.id}`).expect(200)).body.data.marginPct).toBe(45);
    expect((await owner.get(`/products?ids=${p.id}&minMargin=46`).expect(200)).body.data).toHaveLength(0);
    expect((await owner.get(`/products?ids=${p.id}&minMargin=44&maxMargin=46`).expect(200)).body.data).toHaveLength(1);

    expect((await owner.patch(`/products/${p.id}/expenses/${ads.body.data.id}`, { amount: 500, date: algiersDay() }).expect(200)).body.data).toMatchObject({ amount: 500 });
    expect((await owner.get(`/products/${p.id}/margins`).expect(200)).body.data.expensesPerUnit).toBe(350);
    await owner.delete(`/products/${p.id}/expenses/${packaging.body.data.id}`).expect(204);
    await owner.delete(`/products/${p.id}/expenses/${packaging.body.data.id}`).expect(404);

    expect((await owner.post(`/products/${p.id}/expenses`, { category: 'bribe', amount: 1, isPerUnit: true }).expect(422)).body.error.fields.category).toBe('validation.required');
    expect((await owner.post(`/products/${p.id}/expenses`, { category: 'other', amount: 0, isPerUnit: true }).expect(422)).body.error.fields.amount).toBe('validation.price');
    expect((await owner.post(`/products/${p.id}/expenses`, { category: 'other', amount: 5 }).expect(422)).body.error.fields.isPerUnit).toBe('validation.required');
    expect((await owner.post(`/products/${p.id}/expenses`, { category: 'other', amount: 5, isPerUnit: true, date: '2999-01-01' }).expect(422)).body.error.fields.date).toBe('validation.date');
    await operator.get(`/products/${p.id}/expenses`).expect(200);
    expect((await operator.post(`/products/${p.id}/expenses`, { category: 'other', amount: 5, isPerUnit: true }).expect(403)).body.error.code).toBe('FORBIDDEN');
    await operator.delete(`/products/${p.id}/expenses/${ads.body.data.id}`).expect(403);
    await stranger.get(`/products/${p.id}/expenses`).expect(404);
    await stranger.post(`/products/${p.id}/expenses`, { category: 'other', amount: 5, isPerUnit: true }).expect(404);
    await stranger.patch(`/products/${p.id}/expenses/${ads.body.data.id}`, { amount: 1 }).expect(404);
    await stranger.delete(`/products/${p.id}/expenses/${ads.body.data.id}`).expect(404);
  });

  it('journey J14-10 « Ventes 30 j » and the margin units = Ventes par produit (04 §4): delivered orders + completed counter sales, never new / confirmed orders', async () => {
    const owner = await asOwner(app);
    const stranger = await asOwner(app);
    const p = await createProduct(owner, { name: 'Musc J14', price: 3500, costPrice: 1500, stock: 20 });
    await testOrder(owner.workspaceId, p, { quantity: 2, unitPrice: 3500, status: 'new' });
    await testOrder(owner.workspaceId, p, { quantity: 1, unitPrice: 3500, status: 'confirmed' });
    await testOrder(owner.workspaceId, p, { quantity: 3, unitPrice: 3500, status: 'returned' });
    await testOrder(owner.workspaceId, p, { quantity: 1, unitPrice: 3500, status: 'delivered' });
    const sale = (number: string, status: 'completed' | 'draft', quantity: number) =>
      db.sale.create({ data: { workspaceId: owner.workspaceId, number, status, subtotal: quantity * 3500, total: quantity * 3500, createdById: owner.userId, items: { create: [{ productId: p.id, productName: p.name, quantity, unitPrice: 3500, costPrice: 1500, total: quantity * 3500 }] } } });
    await sale('VNT-J14-1', 'completed', 1);
    await sale('VNT-J14-2', 'draft', 5);

    const report = ((await owner.get('/reports/sales_by_product?period=30d&groupBy=product').expect(200)).body.data.rows as any[]).find((r) => r.product === 'Musc J14');
    expect(report).toMatchObject({ quantity: 2, grossSales: 7000 });
    const detail = (await owner.get(`/products/${p.id}`).expect(200)).body.data;
    // the 2 units of the NEW order are « réservé », not sold
    expect(detail).toMatchObject({ pricing: { sales30d: { units: 2, revenue: 7000 } }, stockDetail: { reserved: 2 } });

    // the fixed expense of the period is shared over the same 2 units
    await owner.post(`/products/${p.id}/expenses`, { category: 'marketing', amount: 1000, isPerUnit: false }).expect(201);
    expect((await owner.get(`/products/${p.id}/margins`).expect(200)).body.data).toMatchObject({ expensesPerUnit: 500, trueCost: 2000, marginDzd: 1500, marginPct: 42.9, sales30d: { units: 2, revenue: 7000 } });
    expect((await owner.get(`/products?ids=${p.id}`).expect(200)).body.data[0].marginPct).toBe(42.9);
    expect((await owner.get(`/products?ids=${p.id}&minMargin=42&maxMargin=43`).expect(200)).body.data).toHaveLength(1);
    await stranger.get(`/products/${p.id}/margins`).expect(404);
  });
});

// Owner decision 21/12/2026 — shop option `reservedStockRemoval` (client row 95; workflow cases STK-022 … STK-028): a manual
// exit (« Sortie », « Définir » to a lower quantity, reversal of a manual entry) on units held by open (`new`) orders.
describe('shop option reservedStockRemoval — a manual exit on units held by open orders (client row 95)', () => {
  type Choice = 'warn' | 'refuse' | 'allow';
  /** A shop with the delivery fee grid (orders through the API); `choice` saved by `PATCH /workspace`, none = the default. */
  const shop = async (choice?: Choice) => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    if (choice) {
      const ws = (await owner.get('/workspace').expect(200)).body.data;
      expect((await owner.patch('/workspace', { options: { reservedStockRemoval: choice }, version: ws.version }).expect(200)).body.data.options.reservedStockRemoval).toBe(choice);
    }
    return owner;
  };
  type Owner = Awaited<ReturnType<typeof shop>>;
  /** An order left « Nouvelle »: it holds `quantity` units, no movement. */
  const hold = async (owner: Owner, productId: string, quantity: number, variantId?: string) =>
    (await postOrder(owner, orderBody(productId, { items: [{ productId, quantity, ...(variantId ? { variantId } : {}) }] })).expect(201)).body.data as Record<string, any>;
  const product = async (owner: Owner, id: string) => (await owner.get(`/products/${id}`).expect(200)).body.data as Record<string, any>;
  /** « Confirmer » the order with its current version; `expected` = the HTTP status of the answer, returned with its body. */
  const confirm = async (owner: Owner, orderId: string, expected: number) => (await status(owner, (await owner.get(`/orders/${orderId}`).expect(200)).body.data, 'confirmed').expect(expected)).body as Record<string, any>;
  const journal = (productId: string) => db.stockMovement.count({ where: { productId, refType: 'manual', reason: { not: 'initial' } } });

  it('default (`warn`, nothing saved): an exit that takes reserved units ⇒ 422 STOCK_INSUFFICIENT with the figures; « Forcer » saves it; free units, entries and the order are untouched (STK-022, 023, 025, 028)', async () => {
    const owner = await shop();
    const admin = await asAdmin(app, owner.workspaceId);
    expect((await owner.get('/workspace').expect(200)).body.data.options.reservedStockRemoval).toBe('warn');
    const p = await createProduct(owner, { name: 'Pull coton', stock: 5 });
    const o = await hold(owner, p.id, 3);
    expect((await product(owner, p.id)).stockDetail).toMatchObject({ total: 5, reserved: 3 });

    // STK-023: stock 5 / reserved 3 / out 3 — only 2 are free
    const refused = (await adjust(owner, { productId: p.id, type: 'out', quantity: 3, reason: 'loss' }).expect(422)).body.error;
    expect(refused).toMatchObject({ code: 'STOCK_INSUFFICIENT', params: { available: 2 }, fields: { quantity: 'validation.quantity' }, details: { productId: p.id, variantId: null, available: 2, physical: 5, reserved: 3, free: 2, forceable: true } });
    // « Définir » to a lower quantity is the same exit; a « Définir » that leaves the reserved units is not
    expect((await adjust(admin, { productId: p.id, type: 'set', quantity: 2, reason: 'inventory' }).expect(422)).body.error).toMatchObject({ code: 'STOCK_INSUFFICIENT', params: { available: 2 }, details: { reserved: 3, forceable: true } });
    expect(await journal(p.id)).toBe(0);
    expect((await product(owner, p.id)).stockDetail).toMatchObject({ total: 5, reserved: 3 });

    // STK-025: exactly the free units — accepted without « Forcer », as before
    expect((await adjust(owner, { productId: p.id, type: 'out', quantity: 2, reason: 'breakage' }).expect(201)).body.data).toMatchObject({ type: 'adjustment_out', before: 5, after: 3 });
    // nothing is free now: one more unit is refused, an entry never is
    expect((await adjust(owner, { productId: p.id, type: 'out', quantity: 1, reason: 'loss' }).expect(422)).body.error).toMatchObject({ code: 'STOCK_INSUFFICIENT', params: { available: 0 }, details: { physical: 3, reserved: 3, free: 0 } });
    expect((await adjust(owner, { productId: p.id, type: 'in', quantity: 1, reason: 'restock' }).expect(201)).body.data).toMatchObject({ before: 3, after: 4 });
    expect((await adjust(owner, { productId: p.id, type: 'set', quantity: 3, reason: 'inventory' }).expect(201)).body.data).toMatchObject({ before: 4, after: 3 });

    // STK-028: the order that holds its units can always be confirmed
    await confirm(owner, o.id, 200);
    expect(await product(owner, p.id)).toMatchObject({ stock: 0, stockDetail: { reserved: 0 } });

    // STK-022: the only unit is reserved; « Forcer » (Admin+, the same box as the stock below zero) saves the exit
    const one = await createProduct(owner, { name: 'Bonnet laine', stock: 1 });
    const held = await hold(owner, one.id, 1);
    expect((await adjust(owner, { productId: one.id, type: 'out', quantity: 1, reason: 'loss' }).expect(422)).body.error).toMatchObject({ code: 'STOCK_INSUFFICIENT', params: { available: 0 }, details: { physical: 1, reserved: 1, free: 0, forceable: true } });
    expect((await adjust(admin, { productId: one.id, type: 'out', quantity: 1, reason: 'loss', force: true }).expect(201)).body.data).toMatchObject({ type: 'adjustment_out', before: 1, after: 0 });
    expect(await product(owner, one.id)).toMatchObject({ stock: 0, stockDetail: { reserved: 1 } });
    // the forced exit is the merchant's choice: that order now waits for a restock
    expect((await confirm(owner, held.id, 422)).error.code).toBe('ORDER_INSUFFICIENT_STOCK');

    // below zero AND reserved: the refusal names the free units; one « Forcer » passes both rules
    const both = await createProduct(owner, { name: 'Gilet maille', stock: 5 });
    await hold(owner, both.id, 3);
    expect((await adjust(owner, { productId: both.id, type: 'out', quantity: 7, reason: 'loss' }).expect(422)).body.error).toMatchObject({ code: 'STOCK_INSUFFICIENT', params: { available: 2 }, details: { reserved: 3 } });
    expect((await adjust(owner, { productId: both.id, type: 'out', quantity: 7, reason: 'loss', force: true }).expect(201)).body.data).toMatchObject({ before: 5, after: -2 });
  });

  it('default (`warn`): per variant (STK-024) — the figures are those of the variant; `GET /products/:id` gives each variant its reserved units; a product sold beyond its stock holds nothing', async () => {
    const owner = await shop();
    const p = await createProduct(owner, { name: 'Pull laine', stock: undefined, variants: [{ name: 'Noir · M', price: 2500, stock: 5 }, { name: 'Noir · L', price: 2500, stock: 4 }] });
    const m = p.variants.find((v: any) => v.name === 'Noir · M');
    const l = p.variants.find((v: any) => v.name === 'Noir · L');
    const byName = (d: Record<string, any>) => Object.fromEntries(d.variants.map((v: any) => [v.name, [v.stock, v.reserved]]));
    const o = await hold(owner, p.id, 3, m.id);
    const detail = await product(owner, p.id);
    expect(detail.stockDetail).toMatchObject({ total: 9, reserved: 3 });
    expect(byName(detail)).toEqual({ 'Noir · M': [5, 3], 'Noir · L': [4, 0] });

    expect((await adjust(owner, { productId: p.id, variantId: m.id, type: 'out', quantity: 3, reason: 'loss' }).expect(422)).body.error).toMatchObject({ code: 'STOCK_INSUFFICIENT', params: { available: 2 }, details: { productId: p.id, variantId: m.id, physical: 5, reserved: 3, free: 2, forceable: true } });
    // the other variant holds nothing: its whole stock may leave
    expect((await adjust(owner, { productId: p.id, variantId: l.id, type: 'out', quantity: 4, reason: 'breakage' }).expect(201)).body.data).toMatchObject({ before: 4, after: 0 });
    expect((await adjust(owner, { productId: p.id, variantId: m.id, type: 'out', quantity: 2, reason: 'breakage' }).expect(201)).body.data).toMatchObject({ before: 5, after: 3 });
    await confirm(owner, o.id, 200);
    expect(byName(await product(owner, p.id))).toEqual({ 'Noir · M': [0, 0], 'Noir · L': [0, 0] });

    // « Accepter les commandes en rupture de stock »: nothing is held for its new orders, so there is nothing to protect
    const backorder = await createProduct(owner, { name: 'Coffret précommande', stock: 2, sellOutOfStock: true });
    await hold(owner, backorder.id, 2);
    expect((await product(owner, backorder.id)).stockDetail).toMatchObject({ total: 2, reserved: 0 });
    expect((await adjust(owner, { productId: backorder.id, type: 'out', quantity: 3, reason: 'loss' }).expect(201)).body.data).toMatchObject({ before: 2, after: -1 });
  });

  it('`refuse`: the exit on reserved units is refused even with « Forcer »; the rest is unchanged (free units, entries, « Forcer » for a stock below zero where nothing is reserved)', async () => {
    const owner = await shop('refuse');
    const p = await createProduct(owner, { name: 'Chemise oxford', stock: 5 });
    const o = await hold(owner, p.id, 3);
    for (const force of [undefined, true]) {
      const refused = (await adjust(owner, { productId: p.id, type: 'out', quantity: 3, reason: 'loss', ...(force ? { force } : {}) }).expect(422)).body.error;
      expect(refused).toMatchObject({ code: 'STOCK_INSUFFICIENT', params: { available: 2 }, details: { physical: 5, reserved: 3, free: 2, forceable: false } });
    }
    expect((await adjust(owner, { productId: p.id, type: 'set', quantity: 0, reason: 'inventory', force: true }).expect(422)).body.error.details).toMatchObject({ reserved: 3, forceable: false });
    expect((await adjust(owner, { productId: p.id, type: 'out', quantity: 9, reason: 'loss', force: true }).expect(422)).body.error).toMatchObject({ code: 'STOCK_INSUFFICIENT', params: { available: 2 } });
    expect(await journal(p.id)).toBe(0);
    expect((await adjust(owner, { productId: p.id, type: 'out', quantity: 2, reason: 'breakage' }).expect(201)).body.data).toMatchObject({ before: 5, after: 3 });
    expect((await adjust(owner, { productId: p.id, type: 'in', quantity: 2, reason: 'restock' }).expect(201)).body.data).toMatchObject({ before: 3, after: 5 });
    await confirm(owner, o.id, 200);
    // nothing reserved any more: the rule of the stock below zero and its « Forcer » are as before
    expect((await adjust(owner, { productId: p.id, type: 'out', quantity: 4, reason: 'loss' }).expect(422)).body.error).toMatchObject({ code: 'STOCK_INSUFFICIENT', params: { available: 2 } });
    expect((await adjust(owner, { productId: p.id, type: 'out', quantity: 4, reason: 'loss', force: true }).expect(201)).body.data).toMatchObject({ before: 2, after: -2 });
  });

  it('`allow`: exactly the behaviour of before 21/12 — the exit is saved without « Forcer », the order then waits for a restock; below zero keeps its own rule', async () => {
    const owner = await shop('allow');
    const p = await createProduct(owner, { name: 'Foulard soie', stock: 5 });
    const o = await hold(owner, p.id, 3);
    expect((await adjust(owner, { productId: p.id, type: 'out', quantity: 3, reason: 'loss' }).expect(201)).body.data).toMatchObject({ type: 'adjustment_out', before: 5, after: 2 });
    expect(await product(owner, p.id)).toMatchObject({ stock: 2, stockDetail: { reserved: 3 } });
    expect((await confirm(owner, o.id, 422)).error.code).toBe('ORDER_INSUFFICIENT_STOCK');
    const short = (await adjust(owner, { productId: p.id, type: 'out', quantity: 3, reason: 'loss' }).expect(422)).body.error;
    expect(short).toMatchObject({ code: 'STOCK_INSUFFICIENT', params: { available: 2 } });
    expect(short.details ?? null).toBeNull();
    expect((await adjust(owner, { productId: p.id, type: 'set', quantity: 0, reason: 'inventory' }).expect(201)).body.data).toMatchObject({ before: 2, after: 0 });
    // the reversal of a manual entry too
    const entry = (await adjust(owner, { productId: p.id, type: 'in', quantity: 3, reason: 'restock' }).expect(201)).body.data;
    expect((await owner.post(`/stock/movements/${entry.id}/reverse`, {}).expect(201)).body.data).toMatchObject({ type: 'adjustment_out', before: 3, after: 0 });
  });

  it('reversal of a manual entry (« Contre-passer »): a manual exit too — refused when it would take reserved units (`warn` and `refuse`; a reversal has no « Forcer »), never for the reversal of an exit', async () => {
    for (const choice of [undefined, 'refuse'] as const) {
      const owner = await shop(choice);
      const p = await createProduct(owner, { name: 'Service à thé', stock: 0 });
      const entry = (await adjust(owner, { productId: p.id, type: 'in', quantity: 3, reason: 'restock' }).expect(201)).body.data;
      const o = await hold(owner, p.id, 2);
      const refused = (await owner.post(`/stock/movements/${entry.id}/reverse`, {}).expect(422)).body.error;
      expect(refused).toMatchObject({ code: 'STOCK_INSUFFICIENT', params: { available: 1 }, details: { physical: 3, reserved: 2, free: 1, forceable: false } });
      expect((await owner.get(`/stock/movements/${entry.id}`).expect(200)).body.data).toMatchObject({ reversed: false });
      // the reversal of an exit raises the stock: never concerned
      const exit = (await adjust(owner, { productId: p.id, type: 'out', quantity: 1, reason: 'breakage' }).expect(201)).body.data;
      expect((await owner.post(`/stock/movements/${exit.id}/reverse`, {}).expect(201)).body.data).toMatchObject({ type: 'adjustment_in', before: 2, after: 3 });
      // once the order is confirmed its units are out: the entry can be reversed as far as the stock allows
      await confirm(owner, o.id, 200);
      expect((await owner.post(`/stock/movements/${entry.id}/reverse`, {}).expect(422)).body.error).toMatchObject({ code: 'STOCK_INSUFFICIENT', params: { available: 1 } });
      await adjust(owner, { productId: p.id, type: 'in', quantity: 2, reason: 'restock' }).expect(201);
      expect((await owner.post(`/stock/movements/${entry.id}/reverse`, {}).expect(201)).body.data).toMatchObject({ type: 'adjustment_out', before: 3, after: 0 });
    }
  });
});
