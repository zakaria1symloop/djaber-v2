// M7 — carry-over M5: order import (03 §37 ORD, D69, `orders.import`): preview job with per-row errors, mapping dialog,
// commit job (Idempotency-Key, committed once), orders `source=import`, client found or created by phone; nightly
// recommendations scheduling is deterministic (one job per workspace and night).
import { asAdmin, asOperator, asOwner } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { csv, drain, jobOf, upload } from '../support/m2';
import request from 'supertest';
import { orderBody, seedFees } from '../support/m5';
import { db, idem, product } from '../support/m7';
import { addCourier } from '../support/m6';
import { TenantResolver } from '../../src/core/tenancy/tenant.resolver';
import { RecommendationsScheduler } from '../../src/modules/recommendations/recommendations.module';
import { algiersDay } from '../../src/core/time/algiers';
import { emptyDay } from '../../src/modules/analytics/day-metrics';

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});

const file = (rows: (string | number)[][]) => [{ buffer: csv(rows), name: 'commandes.csv', type: 'text/csv' }];
/** Body of a file behind a signed URL, fetched through the API like a browser would. */
const download = (url: string) =>
  request(app.http())
    .get(new URL(url).pathname + new URL(url).search)
    .buffer(true)
    .parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });

describe('order import (carry-over M5, D69)', () => {
  it('PV 08/11 « fichier plateforme conforme »: a file exported by Commandes › Exporter (XLSX in French and Arabic, ZR Express CSV) is imported back, variants without their own SKU included', async () => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    const robe = await product(owner, { name: 'Robe satin', sku: 'ROB-1', price: 4500, stock: 50 });
    const kab = await product(owner, { name: 'Kabyle brodée', sku: 'KAB', price: 5000, stock: undefined, variants: [{ name: 'M', price: 5000, stock: 40 }, { name: 'L', price: 5200, stock: 40 }] });
    const m = kab.variants.find((v: { name: string }) => v.name === 'M');
    const placed = (await owner.post('/orders', orderBody(robe.id, { items: [{ productId: robe.id, quantity: 2 }, { productId: kab.id, variantId: m.id, quantity: 1 }] })).set(idem()).expect(201)).body.data;
    // L80: the « Date » cell of the export (to the minute) is read back as the order date; the ZR Express layout has none
    const minute = new Date(Math.floor(Date.parse(placed.orderedAt) / 60_000) * 60_000).toISOString();
    const exported = async (query: string, locale = 'fr') => {
      const jobId = (await owner.get(`/orders/export?${query}`).set('Accept-Language', locale).expect(202)).body.data.jobId;
      await drain(app, owner.workspaceId, ['job']);
      const job = await jobOf(owner, jobId);
      expect(job.status).toBe('done');
      return { buffer: (await download(job.resultUrl).expect(200)).body as Buffer, name: job.result.fileName as string, type: job.result.fileName.endsWith('.csv') ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
    };
    const reimport = async (f: { buffer: Buffer; name: string; type: string }) => {
      const jobId = (await upload(owner, app, '/orders/import', 'file', [f]).expect(202)).body.data.jobId;
      await drain(app, owner.workspaceId, ['job']);
      return jobOf(owner, jobId);
    };
    const lines = (p: any) => p.result.rows[0].values.items.map((i: any) => [i.productId, i.variantId, i.quantity]);
    const want = [[robe.id, null, 2], [kab.id, m.id, 1]];
    for (const [query, locale] of [['scope=all', 'fr'], ['scope=all&format=csv&courierFormat=zrexpress', 'fr']] as const) {
      const preview = await reimport(await exported(query, locale));
      expect([query, preview.status, preview.result.stage, preview.result.totals]).toEqual([query, 'done', 'preview', expect.objectContaining({ rows: 1, valid: 1, invalid: 0 })]);
      expect(lines(preview)).toEqual(want);
      expect([query, preview.result.rows[0].values.orderedAt]).toEqual([query, query.includes('zrexpress') ? null : minute]);
    }
    // the workspace is switched to Arabic: wilayas and communes are exported in Arabic
    await db.workspace.update({ where: { id: owner.workspaceId }, data: { locale: 'ar' } });
    await db.user.update({ where: { id: owner.userId }, data: { locale: 'ar' } });
    await app.app.get(TenantResolver).invalidate(owner.workspaceId);
    const arabic = await reimport(await exported('scope=all', 'ar'));
    expect(arabic.result.totals).toMatchObject({ rows: 1, valid: 1 });
    expect(lines(arabic)).toEqual(want);
    expect(arabic.result.rows[0].values.orderedAt).toBe(minute);
    expect(arabic.result.rows[0].values.wilayaId).toBe(16);
  });

  it('preview with row errors → commit job ⇒ orders source=import, client found or created, stock held; second commit writes nothing; SOURCE badge = file name', async () => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    const robe = await product(owner, { name: 'Robe', sku: 'ROBE-01', price: 4500, stock: 3 });
    await db.client.create({ data: { workspaceId: owner.workspaceId, name: 'Amine Benali', phone: '0555123456', source: 'manual' } });
    const res = await upload(owner, app, '/orders/import', 'file', file([
      ['Nom', 'Téléphone', 'Wilaya', 'Commune', 'Adresse', 'Articles', 'Note'],
      ['Amine Benali', '0555 12 34 56', '16', 'Bab Ezzouar', 'Cité 200 logements Bt 4', 'ROBE-01×2', 'appeler le soir'],
      ['Sara Kaci', '0770112233', 'Alger', '', 'Rue Didouche Mourad 12', 'ROBE-01×1', ''],
      ['X', '123', '99', '', 'court', 'NOPE×1', ''],
      ['Nadia F.', '0661223344', '16', '', 'Rue Larbi Ben Mhidi 3', 'ROBE-01×1', ''],
    ])).expect(202);
    const jobId = res.body.data.jobId;
    await drain(app, owner.workspaceId, ['job']);
    const preview = await jobOf(owner, jobId);
    expect(preview).toMatchObject({ status: 'done', name: 'order-import-preview', result: { stage: 'preview', totals: { rows: 4, valid: 2, invalid: 2, newClients: 1, units: 3 } } });
    const rows = preview.result.rows;
    expect(rows[0]).toMatchObject({ row: 2, ok: true, client: 'existing', values: { wilayaId: 16, phone: '0555123456' } });
    expect(rows[2].errors.map((e: any) => [e.field, e.code])).toEqual([
      ['clientName', 'VALIDATION_ERROR'],
      ['phone', 'VALIDATION_ERROR'],
      ['wilaya', 'VALIDATION_ERROR'],
      ['address', 'VALIDATION_ERROR'],
      ['items', 'NOT_FOUND'],
    ]);
    // the stock (3) is used by the rows above: the 4th row would need a 4th unit
    expect(rows[3].errors).toEqual([{ field: 'items', code: 'ORDER_INSUFFICIENT_STOCK', params: { product: 'Robe', available: 0 } }]);

    expect((await owner.post(`/orders/import/${jobId}/commit`).expect(400)).body.error.code).toBe('IDEMPOTENCY_KEY_MISSING');
    await owner.post(`/orders/import/${jobId}/commit`).set(idem()).expect(202);
    await drain(app, owner.workspaceId, ['job']);
    const committed = await jobOf(owner, jobId);
    expect(committed).toMatchObject({ status: 'partial', name: 'order-import-commit', result: { stage: 'committed', report: { created: 2, skipped: 2, failed: [] } } });
    const orders = await db.order.findMany({ where: { workspaceId: owner.workspaceId }, orderBy: { number: 'asc' } });
    expect(orders.map((o) => [o.source, o.status, o.importJobId, o.clientPhone])).toEqual([
      ['import', 'new', jobId, '0555123456'],
      ['import', 'new', jobId, '0770112233'],
    ]);
    expect(orders[0]!.notes).toBe('appeler le soir');
    // imported orders are `new`: their 3 units are held (no movement) until they are confirmed (owner decision 2026-10-21)
    expect((await db.product.findUniqueOrThrow({ where: { id: robe.id } })).stock).toBe(3);
    expect((await owner.get(`/products/${robe.id}`).expect(200)).body.data.stockDetail.reserved).toBe(3);
    expect(await db.client.count({ where: { workspaceId: owner.workspaceId } })).toBe(2);
    const view = (await owner.get(`/orders/${orders[0]!.id}`).expect(200)).body.data;
    expect(view.source).toMatchObject({ source: 'import', importFileName: 'commandes.csv' });
    // committing again changes nothing
    await owner.post(`/orders/import/${jobId}/commit`).set(idem()).expect(202);
    await drain(app, owner.workspaceId, ['job']);
    expect(await db.order.count({ where: { workspaceId: owner.workspaceId } })).toBe(2);
  });

  it('row 80 (client list 29/11): the units already held by unconfirmed orders are not free; a product sold out of stock is imported with a warning', async () => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    const robe = await product(owner, { name: 'Robe', sku: 'ROBE-R', price: 4500, stock: 14 });
    const sac = await product(owner, { name: 'Sac', sku: 'SAC-R', price: 2000, stock: 14, sellOutOfStock: true });
    const kab = await product(owner, { name: 'Kabyle', sku: 'KAB-R', price: 5000, stock: undefined, variants: [{ name: 'M', sku: 'KAB-R-M', price: 5000, stock: 3 }] });
    await owner.post('/orders', orderBody(robe.id, { items: [{ productId: robe.id, quantity: 12 }, { productId: sac.id, quantity: 10 }, { productId: kab.id, variantId: kab.variants[0].id, quantity: 2 }] })).set(idem()).expect(201);
    const line = (n: number, items: string) => [`Client Essai ${'ABCDEFG'[n]}`, `05551234${10 + n}`, '16', 'Bab Ezzouar', 'Cité 200 logements Bt 4', items];
    const res = await upload(owner, app, '/orders/import', 'file', file([['Nom', 'Téléphone', 'Wilaya', 'Commune', 'Adresse', 'Articles'], line(0, 'ROBE-R×3'), line(1, 'ROBE-R×2'), line(2, 'SAC-R×30'), line(3, 'SAC-R×30'), line(4, 'KAB-R-M×2')])).expect(202);
    const jobId = res.body.data.jobId;
    await drain(app, owner.workspaceId, ['job']);
    const preview = await jobOf(owner, jobId);
    expect(preview.result.rows.map((r: any) => [r.ok, r.errors.map((e: any) => e.params), (r.warnings ?? []).map((w: any) => [w.code, w.params])])).toEqual([
      [false, [{ product: 'Robe', available: 2 }], []],
      [true, [], []],
      [true, [], [['ORDER_INSUFFICIENT_STOCK', { product: 'Sac', beyond: 26 }]]],
      [true, [], [['ORDER_INSUFFICIENT_STOCK', { product: 'Sac', beyond: 30 }]]],
      [false, [{ product: 'Kabyle · M', available: 1 }], []],
    ]);
    await owner.post(`/orders/import/${jobId}/commit`).set(idem()).expect(202);
    await drain(app, owner.workspaceId, ['job']);
    expect((await jobOf(owner, jobId)).result.report).toMatchObject({ created: 3, skipped: 2, failed: [] });
    expect((await owner.get(`/products/${robe.id}`).expect(200)).body.data.stockDetail.reserved).toBe(14);
  });

  it('row 102 (client list 29/11): an order of services only is imported without wilaya, commune nor address — no delivery, no fee, confirmed without an address', async () => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    const service = await product(owner, { name: 'Retouche', sku: 'RET-1', price: 1500, trackStock: false, stock: undefined });
    await product(owner, { name: 'Robe', sku: 'ROBE-S', price: 4500, stock: 5 });
    // a file of services has neither column
    const only = (await upload(owner, app, '/orders/import', 'file', file([['Nom', 'Téléphone', 'Articles'], ['Amine Benali', '0555123451', 'RET-1×2']])).expect(202)).body.data.jobId;
    await drain(app, owner.workspaceId, ['job']);
    expect(await jobOf(owner, only)).toMatchObject({ status: 'done', result: { stage: 'preview', missingColumns: [], totals: { rows: 1, valid: 1 }, rows: [{ ok: true, noDelivery: true, total: 3000 }] } });
    await owner.post(`/orders/import/${only}/commit`).set(idem()).expect(202);
    await drain(app, owner.workspaceId, ['job']);
    expect(await jobOf(owner, only)).toMatchObject({ status: 'done', result: { report: { created: 1, failed: [] } } });
    const row = (await owner.get('/orders').expect(200)).body.data[0];
    expect(row).toMatchObject({ noDelivery: true, total: 3000, source: { source: 'import' } });
    const view = (await owner.get(`/orders/${row.id}`).expect(200)).body.data;
    expect(view).toMatchObject({ noDelivery: true, deliveryFee: 0, address: null });
    expect(view.actions.map((a: any) => a.key)).not.toContain('send_courier');
    expect((await owner.post(`/orders/${row.id}/status`, { to: 'confirmed', version: view.version }).set(idem()).expect(200)).body.data.status).toBe('confirmed');
    // a delivered order in the file: the columns are missing again; with them, a mixed row still needs the address
    const mixed = (await upload(owner, app, '/orders/import', 'file', file([['Nom', 'Téléphone', 'Articles'], ['Amine Benali', '0555123451', 'RET-1×1'], ['Sara Kaci', '0770112251', 'ROBE-S×1']])).expect(202)).body.data.jobId;
    await drain(app, owner.workspaceId, ['job']);
    expect(await jobOf(owner, mixed)).toMatchObject({ status: 'failed', error: { code: 'IMPORT_COLUMNS_MISSING' }, result: { stage: 'mapping', missingColumns: ['wilaya', 'address'] } });
    const rows = (await upload(owner, app, '/orders/import', 'file', file([['Nom', 'Téléphone', 'Wilaya', 'Adresse', 'Articles'], ['Amine Benali', '0555123451', '', '', 'RET-1×1'], ['Sara Kaci', '0770112251', '', '', 'RET-1×1;ROBE-S×1']])).expect(202)).body.data.jobId;
    await drain(app, owner.workspaceId, ['job']);
    expect((await jobOf(owner, rows)).result.rows.map((r: any) => [r.ok, !!r.noDelivery, r.errors.map((e: any) => e.field)])).toEqual([[true, true, []], [false, false, ['wilaya', 'address']]]);
    // the product became tracked after the preview: the order is refused, not created without an address
    await db.product.update({ where: { id: service.id }, data: { trackStock: true, stock: 5 } });
    await owner.post(`/orders/import/${rows}/commit`).set(idem()).expect(202);
    await drain(app, owner.workspaceId, ['job']);
    expect((await jobOf(owner, rows)).result.report).toMatchObject({ created: 0, failed: [{ row: 2, code: 'ORDER_ADDRESS_REQUIRED' }] });
  });

  it('row 103 (client list 29/11): `importJobId` lists (and counts) the orders of one import only; not readable across workspaces', async () => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    await product(owner, { name: 'Robe', sku: 'ROBE-I', price: 4500, stock: 50 });
    const run = async (phones: string[]) => {
      const jobId = (await upload(owner, app, '/orders/import', 'file', file([['Nom', 'Téléphone', 'Wilaya', 'Adresse', 'Articles'], ...phones.map((p) => ['Amine Benali', p, '16', 'Cité 200 logements Bt 4', 'ROBE-I×1'])])).expect(202)).body.data.jobId;
      await drain(app, owner.workspaceId, ['job']);
      await owner.post(`/orders/import/${jobId}/commit`).set(idem()).expect(202);
      await drain(app, owner.workspaceId, ['job']);
      return jobId as string;
    };
    const first = await run(['0555123461', '0555123462']);
    const second = await run(['0555123463']);
    expect((await owner.get('/orders?source=import').expect(200)).body.meta.total).toBe(3);
    const listed = (await owner.get(`/orders?importJobId=${second}`).expect(200)).body;
    expect([listed.meta.total, listed.data[0].source.importFileName]).toEqual([1, 'commandes.csv']);
    expect((await owner.get(`/orders/stats?importJobId=${first}`).expect(200)).body.data.total).toBe(2);
    expect((await owner.get('/orders?importJobId=nope').expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    const other = await asOwner(app);
    expect((await other.get(`/orders?importJobId=${first}`).expect(200)).body.meta.total).toBe(0);
  });

  it('L80 (client list 22/11): the order date comes from the file (Algiers wall time, stored UTC); empty ⇒ import time; unreadable / future ⇒ row error; reports read the imported date', async () => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    await product(owner, { name: 'Robe', sku: 'ROBE-D', price: 4500, stock: 10 });
    const now = Date.now();
    const old = algiersDay(new Date(now - 15 * 86_400_000));
    const [y, m, d] = old.split('-');
    const tomorrow = algiersDay(new Date(now + 86_400_000)).split('-').reverse().join('/');
    // the nightly rollup already wrote the old day (empty): the imported order must not stay invisible in the reports
    await db.dailyStat.create({ data: { workspaceId: owner.workspaceId, day: new Date(`${old}T00:00:00Z`), metrics: emptyDay() as object } });
    const res = await upload(owner, app, '/orders/import', 'file', file([
      ['Date', 'Nom', 'Téléphone', 'Wilaya', 'Adresse', 'Articles'],
      [`${d}/${m}/${y} 14:30`, 'Amine Benali', '0555123401', '16', 'Cité 200 logements Bt 4', 'ROBE-D×1'],
      ['', 'Sara Kaci', '0770112202', '16', 'Rue Didouche Mourad 12', 'ROBE-D×1'],
      ['31/02/2026', 'Nadia Fares', '0661223303', '16', 'Rue Larbi Ben Mhidi 3', 'ROBE-D×1'],
      [tomorrow, 'Karim Ziani', '0661223304', '16', 'Rue Larbi Ben Mhidi 4', 'ROBE-D×1'],
    ])).expect(202);
    const jobId = res.body.data.jobId;
    await drain(app, owner.workspaceId, ['job']);
    const preview = await jobOf(owner, jobId);
    expect(preview.result).toMatchObject({ stage: 'preview', mapping: { orderedAt: 'Date' }, totals: { rows: 4, valid: 2, invalid: 2 } });
    expect(preview.result.rows.map((r: any) => [r.values.orderedAt, r.errors.map((e: any) => [e.field, e.code, e.params?.reason])])).toEqual([
      [`${old}T13:30:00.000Z`, []],
      [null, []],
      [null, [['orderedAt', 'VALIDATION_ERROR', 'format']]],
      [expect.any(String), [['orderedAt', 'VALIDATION_ERROR', 'future']]],
    ]);
    const before = Date.now();
    await owner.post(`/orders/import/${jobId}/commit`).set(idem()).expect(202);
    await drain(app, owner.workspaceId, ['job']);
    const orders = await db.order.findMany({ where: { workspaceId: owner.workspaceId }, orderBy: { number: 'asc' } });
    expect(orders.map((o) => o.clientPhone)).toEqual(['0555123401', '0770112202']);
    expect(orders[0]!.orderedAt.toISOString()).toBe(`${old}T13:30:00.000Z`);
    // the record's own creation stamp stays the import time (audit); the empty date row is dated at the import
    expect(orders[0]!.createdAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(orders[1]!.orderedAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
    const view = (await owner.get(`/orders/${orders[0]!.id}`).expect(200)).body.data;
    expect(view.orderedAt).toBe(`${old}T13:30:00.000Z`);
    // orders list « date » filter, analytics of that day (the stale rollup row was dropped) and « today » all read orderedAt
    const listed = (await owner.get(`/orders?from=${old}&to=${old}`).expect(200)).body.data;
    expect(listed.map((o: any) => o.id)).toEqual([orders[0]!.id]);
    expect(await db.dailyStat.count({ where: { workspaceId: owner.workspaceId, day: new Date(`${old}T00:00:00Z`) } })).toBe(0);
    const day = (await owner.get(`/analytics/orders?from=${old}&to=${old}`).expect(200)).body.data;
    expect(day.kpis.orders.value).toBe(1);
    const today = algiersDay();
    expect((await owner.get(`/orders?from=${today}&to=${today}`).expect(200)).body.data.map((o: any) => o.id)).toEqual([orders[1]!.id]);
  });

  it('L81 (client list 22/11): an imported order is cancelled through the normal cancel endpoint — reservation released, order cancelled', async () => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    const robe = await product(owner, { name: 'Robe', sku: 'ROBE-C', price: 4500, stock: 5 });
    const res = await upload(owner, app, '/orders/import', 'file', file([
      ['Nom', 'Téléphone', 'Wilaya', 'Commune', 'Adresse', 'Articles'],
      ['Amine Benali', '0555123411', '16', 'Bab Ezzouar', 'Cité 200 logements Bt 4', 'ROBE-C×2'],
      ['Sara Kaci', '0770112212', '16', 'Hydra', 'Rue Didouche Mourad 12', 'ROBE-C×1'],
    ])).expect(202);
    const jobId = res.body.data.jobId;
    await drain(app, owner.workspaceId, ['job']);
    await owner.post(`/orders/import/${jobId}/commit`).set(idem()).expect(202);
    await drain(app, owner.workspaceId, ['job']);
    const [first, second] = await db.order.findMany({ where: { workspaceId: owner.workspaceId }, orderBy: { number: 'asc' } });
    expect((await owner.get(`/products/${robe.id}`).expect(200)).body.data.stockDetail.reserved).toBe(3);
    // the order page offers « Annuler » enabled
    const page = (await owner.get(`/orders/${first!.id}`).expect(200)).body.data;
    expect(page.source.source).toBe('import');
    expect(page.actions.find((a: any) => a.key === 'cancel')).toMatchObject({ enabled: true });
    // the web dialog body: reason + version (notifyCustomer omitted, no conversation)
    const cancelled = (await owner.post(`/orders/${first!.id}/cancel`, { reason: 'changed_mind', note: null, version: page.version }).expect(200)).body.data;
    expect(cancelled).toMatchObject({ status: 'cancelled', cancelReason: 'changed_mind' });
    expect((await owner.get(`/products/${robe.id}`).expect(200)).body.data.stockDetail.reserved).toBe(1);
    expect((await db.product.findUniqueOrThrow({ where: { id: robe.id } })).stock).toBe(5);
    // a confirmed imported order gives its taken stock back on cancel
    const s = (await owner.get(`/orders/${second!.id}`).expect(200)).body.data;
    await owner.post(`/orders/${second!.id}/status`, { to: 'confirmed', version: s.version }).set(idem()).expect(200);
    expect((await db.product.findUniqueOrThrow({ where: { id: robe.id } })).stock).toBe(4);
    const s2 = (await owner.get(`/orders/${second!.id}`).expect(200)).body.data;
    await owner.post(`/orders/${second!.id}/cancel`, { reason: 'other', version: s2.version }).expect(200);
    expect((await db.product.findUniqueOrThrow({ where: { id: robe.id } })).stock).toBe(5);
    expect((await owner.get(`/products/${robe.id}`).expect(200)).body.data.stockDetail.reserved).toBe(0);
  });

  it('row 80 / PV-03 D3 (21/12): office (stop-desk) orders — our export (standard and ZR Express) comes back as office orders at the office fee with their office; hand-made office rows; without a courier the row is still an office order', async () => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    await addCourier(owner, 'yalidine');
    await drain(app, owner.workspaceId);
    const desk = (await owner.get('/delivery/stopdesks?wilayaId=16').expect(200)).body.data.find((d: any) => d.name === 'Bureau 16-1');
    expect(desk).toMatchObject({ externalId: '1601' });
    const fee = (await owner.get('/delivery/fees').expect(200)).body.data.find((g: any) => g.wilayaId === 16);
    expect(fee.stopdeskPrice).toBeGreaterThan(0);
    expect(fee.stopdeskPrice).not.toBe(fee.homePrice);
    const robe = await product(owner, { name: 'Robe', sku: 'ROBE-O', price: 4500, stock: 80 });
    const place = (name: string, phone: string, delivery: Record<string, unknown>) => owner.post('/orders', orderBody(robe.id, { client: { name, phone }, delivery })).set(idem()).expect(201);
    await place('Karim Bureau', '0555123471', { wilayaId: 16, communeId: desk.communeId, isStopdesk: true, stopdeskId: desk.id });
    // an office order saved without an office (the client's CMD-1049: the export writes « Bureau » alone)
    await place('Nadia Bureau Libre', '0555123472', { wilayaId: 16, communeId: desk.communeId, isStopdesk: true });
    await place('Amina Domicile', '0555123473', { wilayaId: 16, communeId: desk.communeId, isStopdesk: false, address: 'Cité 200 logements, Bt 4, Bab Ezzouar' });
    const exported = async (query: string) => {
      const jobId = (await owner.get(`/orders/export?${query}`).expect(202)).body.data.jobId;
      await drain(app, owner.workspaceId, ['job']);
      const job = await jobOf(owner, jobId);
      expect(job.status).toBe('done');
      return [{ buffer: (await download(job.resultUrl).expect(200)).body as Buffer, name: job.result.fileName as string, type: job.result.fileName.endsWith('.csv') ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }];
    };
    const preview = async (actor: typeof owner, files: { buffer: Buffer; name: string; type: string }[]) => {
      const jobId = (await upload(actor, app, '/orders/import', 'file', files).expect(202)).body.data.jobId as string;
      await drain(app, actor.workspaceId, ['job']);
      return { jobId, job: await jobOf(actor, jobId) };
    };
    const commit = async (actor: typeof owner, jobId: string) => {
      await actor.post(`/orders/import/${jobId}/commit`).set(idem()).expect(202);
      await drain(app, actor.workspaceId, ['job']);
      const report = (await jobOf(actor, jobId)).result.report;
      const views = await Promise.all((report.orderIds as string[]).map(async (id) => (await actor.get(`/orders/${id}`).expect(200)).body.data));
      return { report, byName: new Map<string, any>(views.map((v) => [v.client.name, v])) };
    };
    const rowsOf = (job: any) => new Map<string, any>(job.result.rows.map((r: any) => [r.values.clientName, r]));
    // both files are written before anything is imported back
    const [standard, zr] = [await exported('scope=all'), await exported('scope=all&format=csv&courierFormat=zrexpress')];

    // 1. the standard export: 3 rows accepted, the office rows are office rows (no « Adresse invalide »), the office is found again
    const first = await preview(owner, standard);
    expect(first.job.result.totals).toMatchObject({ rows: 3, valid: 3, invalid: 0 });
    const rows = rowsOf(first.job);
    expect(rows.get('Karim Bureau')).toMatchObject({ ok: true, errors: [], total: 4500 + fee.stopdeskPrice, values: { wilayaId: 16, communeId: desk.communeId, isStopdesk: true, stopdeskId: desk.id, stopdeskName: 'Bureau 16-1', address: null } });
    expect(rows.get('Nadia Bureau Libre')).toMatchObject({ ok: true, errors: [], total: 4500 + fee.stopdeskPrice, values: { isStopdesk: true, stopdeskId: null, address: null } });
    expect(rows.get('Amina Domicile')).toMatchObject({ ok: true, total: 4500 + fee.homePrice, values: { address: 'Cité 200 logements, Bt 4, Bab Ezzouar' } });
    expect(rows.get('Amina Domicile').values.isStopdesk).toBeUndefined();
    expect(first.job.result.rows.flatMap((r: any) => r.warnings ?? [])).toEqual([]);
    const back = await commit(owner, first.jobId);
    expect(back.report).toMatchObject({ created: 3, skipped: 0, failed: [] });
    expect(back.byName.get('Karim Bureau')).toMatchObject({ deliveryFee: fee.stopdeskPrice, total: 4500 + fee.stopdeskPrice, address: { wilayaId: 16, communeId: desk.communeId, isStopdesk: true, stopdeskId: desk.id, stopdeskName: 'Bureau 16-1' } });
    expect(back.byName.get('Nadia Bureau Libre')).toMatchObject({ deliveryFee: fee.stopdeskPrice, address: { isStopdesk: true, stopdeskId: null } });
    expect(back.byName.get('Amina Domicile')).toMatchObject({ deliveryFee: fee.homePrice, address: { isStopdesk: false, address: 'Cité 200 logements, Bt 4, Bab Ezzouar' } });

    // 2. the ZR Express layout: « Stop desk » = 1 with an empty address is an office order (the layout carries no office name)
    const second = await preview(owner, zr);
    expect(second.job.result).toMatchObject({ mapping: { stopdesk: 'Stop desk' }, totals: { rows: 3, valid: 3, invalid: 0 } });
    expect([...rowsOf(second.job)].map(([name, r]) => [name, !!r.values.isStopdesk, r.total]).sort()).toEqual([
      ['Amina Domicile', false, 4500 + fee.homePrice],
      ['Karim Bureau', true, 4500 + fee.stopdeskPrice],
      ['Nadia Bureau Libre', true, 4500 + fee.stopdeskPrice],
    ]);

    // 3. a hand-made file: the word in the address, an office name (found / not found), the two columns, the courier's code
    const hand = await preview(owner, file([
      ['Client', 'Téléphone', 'Wilaya', 'Commune', 'Adresse', 'Type de livraison', 'Stop desk', 'Articles'],
      ['Client Mot', '0555123481', 'Alger', '', 'bureau', '', '', 'ROBE-O×1'],
      ['Client Arabe', '0555123482', '16', '', 'مكتب', '', '', 'ROBE-O×1'],
      ['Client Nom', '0555123483', '16', '', 'Bureau 16-2', '', '', 'ROBE-O×1'],
      ['Client Inconnu', '0555123484', '16', '', 'Bureau Yalidine Alger Centre', '', '', 'ROBE-O×1'],
      ['Client Type', '0555123485', '16', '', '', 'Bureau', '', 'ROBE-O×1'],
      ['Client Code', '0555123486', '16', '', '', '', '1601', 'ROBE-O×1'],
      ['Client Drapeau', '0555123487', '16', '', 'Cité 200 logements Bt 4', 'Bureau', '1', 'ROBE-O×1'],
      ['Client Maison', '0555123488', '16', '', 'Cité 200 logements Bt 4', 'Domicile', '0', 'ROBE-O×1'],
      ['Client Sans Adresse', '0555123489', '16', '', '', 'Domicile', '', 'ROBE-O×1'],
      ['Client Express', '0555123490', '16', '', 'Cité 200 logements Bt 4', 'Express', '', 'ROBE-O×1'],
    ]));
    expect(hand.job.result.mapping).toMatchObject({ deliveryType: 'Type de livraison', stopdesk: 'Stop desk' });
    const h = rowsOf(hand.job);
    const seen = (name: string) => [h.get(name).ok, !!h.get(name).values.isStopdesk, h.get(name).values.stopdeskName ?? null, h.get(name).values.address, h.get(name).errors.map((e: any) => [e.field, e.code]), (h.get(name).warnings ?? []).map((w: any) => [w.field, w.code, w.params])];
    expect(seen('Client Mot')).toEqual([true, true, null, null, [], []]);
    expect(seen('Client Arabe')).toEqual([true, true, null, null, [], []]);
    expect(seen('Client Nom')).toEqual([true, true, 'Bureau 16-2', null, [], []]);
    expect(seen('Client Inconnu')).toEqual([true, true, null, 'Bureau Yalidine Alger Centre', [], [['stopdesk', 'NOT_FOUND', { office: 'Yalidine Alger Centre', wilaya: 'Alger', offices: 2 }]]]);
    expect(seen('Client Type')).toEqual([true, true, null, null, [], []]);
    expect(seen('Client Code')).toEqual([true, true, 'Bureau 16-1', null, [], []]);
    expect(seen('Client Drapeau')).toEqual([true, true, null, 'Cité 200 logements Bt 4', [], []]);
    expect(seen('Client Maison')).toEqual([true, false, null, 'Cité 200 logements Bt 4', [], []]);
    expect(seen('Client Sans Adresse')).toEqual([false, false, null, null, [['address', 'VALIDATION_ERROR']], []]);
    expect(seen('Client Express')).toEqual([false, false, null, 'Cité 200 logements Bt 4', [['deliveryType', 'VALIDATION_ERROR']], []]);
    const made = await commit(owner, hand.jobId);
    expect(made.report).toMatchObject({ created: 8, skipped: 2, failed: [] });
    for (const name of ['Client Mot', 'Client Arabe', 'Client Nom', 'Client Inconnu', 'Client Type', 'Client Code', 'Client Drapeau']) expect([name, made.byName.get(name).address.isStopdesk, made.byName.get(name).deliveryFee]).toEqual([name, true, fee.stopdeskPrice]);
    expect(made.byName.get('Client Maison')).toMatchObject({ deliveryFee: fee.homePrice, address: { isStopdesk: false } });
    expect(made.byName.get('Client Code').address).toMatchObject({ stopdeskId: desk.id, stopdeskName: 'Bureau 16-1', communeId: desk.communeId });
    expect(made.byName.get('Client Inconnu').address).toMatchObject({ stopdeskId: null, address: 'Bureau Yalidine Alger Centre' });

    // 4. a file of office orders only needs no address column
    const noAddress = await preview(owner, file([['Client', 'Téléphone', 'Wilaya', 'Bureau', 'Articles'], ['Client Colonne', '0555123491', '16', 'Bureau 16-1', 'ROBE-O×1'], ['Client Oui', '0555123492', '16', 'oui', 'ROBE-O×1']]));
    expect(noAddress.job).toMatchObject({ status: 'done', result: { stage: 'preview', missingColumns: [], mapping: { stopdesk: 'Bureau' }, totals: { valid: 2 } } });
    expect(noAddress.job.result.rows.map((r: any) => [r.values.isStopdesk, r.values.stopdeskId])).toEqual([[true, desk.id], [true, null]]);

    // 5. a shop without a courier sees no office (the list is the one of ITS couriers): the row is still an office order at the
    //    office fee, and the warning says that no office is known
    const alone = await asOwner(app);
    await seedFees(app, alone.workspaceId);
    expect((await alone.get('/delivery/stopdesks?wilayaId=16').expect(200)).body.data).toEqual([]);
    await product(alone, { name: 'Robe', sku: 'ROBE-O', price: 4500, stock: 10 });
    const lone = await preview(alone, file([['Client', 'Téléphone', 'Wilaya', 'Adresse', 'Articles'], ['Client Seul', '0555123493', '16', 'Bureau Bureau 16-1', 'ROBE-O×1'], ['Client Mot Seul', '0555123494', '16', 'Stop desk', 'ROBE-O×1']]));
    expect(lone.job.result.rows.map((r: any) => [r.ok, r.values.isStopdesk, r.values.stopdeskId, (r.warnings ?? []).map((w: any) => w.params)])).toEqual([
      [true, true, null, [{ office: 'Bureau 16-1', wilaya: 'Alger', offices: 0 }]],
      [true, true, null, []],
    ]);
    const loneFee = (await alone.get('/delivery/fees').expect(200)).body.data.find((g: any) => g.wilayaId === 16).stopdeskPrice;
    const loneMade = await commit(alone, lone.jobId);
    expect([...loneMade.byName.values()].map((o) => [o.address.isStopdesk, o.address.stopdeskId, o.deliveryFee])).toEqual([[true, null, loneFee], [true, null, loneFee]]);
  });

  it('missing columns ⇒ failed with IMPORT_COLUMNS_MISSING and stage mapping; mapping dialog ⇒ preview again; roles (Admin+ only) and tenancy', async () => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    await product(owner, { sku: 'TUN-1', price: 2000, stock: 5 });
    const res = await upload(owner, app, '/orders/import', 'file', file([
      ['Client', 'Mobile', 'Wil', 'Adresse complète', 'Panier'],
      ['Yacine Merabet', '0550998877', '31', 'Boulevard Front de mer 10', 'TUN-1x2'],
    ])).expect(202);
    await drain(app, owner.workspaceId, ['job']);
    const failed = await jobOf(owner, res.body.data.jobId);
    expect(failed).toMatchObject({ status: 'failed', error: { code: 'IMPORT_COLUMNS_MISSING' }, result: { stage: 'mapping', missingColumns: ['wilaya', 'address', 'items'] } });
    expect((await owner.post('/orders/import/mapping', { jobId: res.body.data.jobId, mapping: { clientName: 'Client', phone: 'Mobile' } }).expect(422)).body.error.code).toBe('IMPORT_COLUMNS_MISSING');
    await owner.post('/orders/import/mapping', { jobId: res.body.data.jobId, mapping: { clientName: 'Client', phone: 'Mobile', wilaya: 'Wil', address: 'Adresse complète', items: 'Panier' } }).expect(202);
    await drain(app, owner.workspaceId, ['job']);
    expect(await jobOf(owner, res.body.data.jobId)).toMatchObject({ status: 'done', result: { stage: 'preview', totals: { valid: 1 } } });
    const admin = await asAdmin(app, owner.workspaceId);
    await upload(admin, app, '/orders/import', 'file', file([['clientName'], ['x']])).expect(202);
    const op = await asOperator(app, owner.workspaceId);
    expect((await upload(op, app, '/orders/import', 'file', file([['a'], ['b']])).expect(403)).body.error.code).toBe('FORBIDDEN');
    await op.post(`/orders/import/${res.body.data.jobId}/commit`).set(idem()).expect(403);
    const other = await asOwner(app);
    await other.post(`/orders/import/${res.body.data.jobId}/commit`).set(idem()).expect(404);
    expect((await owner.post('/orders/import').expect(422)).body.error.fields).toEqual({ file: 'validation.required' });
  });
});

describe('sched-nightly-recommendations (03-events §4)', () => {
  it('one cross-sell job and one stock job per workspace with a delivered order in 90 d; running twice the same night schedules nothing new', async () => {
    const owner = await asOwner(app);
    const p = await product(owner, { stock: 5 });
    const client = await db.client.create({ data: { workspaceId: owner.workspaceId, name: 'Client Nuit', phone: '0699887766', source: 'manual' } });
    await db.order.create({ data: { workspaceId: owner.workspaceId, number: 'CMD-9001', clientId: client.id, source: 'manual', status: 'delivered', deliveredAt: new Date(), clientName: 'Client Nuit', clientPhone: '0699887766', subtotal: 2500, total: 2500, items: { create: [{ productId: p.id, productName: p.name, unitPrice: 2500, quantity: 1, total: 2500 }] } } });
    const scheduler = app.app.get(RecommendationsScheduler);
    await scheduler.nightly();
    await scheduler.nightly();
    const jobs = await db.job.findMany({ where: { workspaceId: owner.workspaceId, kind: 'recommendations' } });
    expect(jobs.map((j) => (j.payload as { name: string }).name).sort()).toEqual(['recommendations-generate', 'stock-recommendations-generate']);
    await drain(app, owner.workspaceId, ['job']);
    expect((await db.job.findMany({ where: { workspaceId: owner.workspaceId, kind: 'recommendations' } })).every((j) => j.status === 'done')).toBe(true);
    // nightly jobs notify nobody
    expect(await db.notification.count({ where: { workspaceId: owner.workspaceId, type: 'job_finished' } })).toBe(0);
  });
});
