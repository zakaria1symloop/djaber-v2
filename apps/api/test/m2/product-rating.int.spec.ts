// PV-DJABER-04 point 6 — « Évaluation » of the products: the average rating (D5, 1 to 5) of the orders that contain the product
// (all its variants together, each order once) or the variant; shown in the list (sortable, filterable), on the product page
// (product + each variant) and in the export (last column, ignored by the import). Computed from the orders: no stored figure.
import request from 'supertest';
import { readXlsx } from '../../src/modules/jobs/xlsx';
import { asOperator, asOwner, type Actor } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { createProduct, db, drain, jobOf } from '../support/m2';

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});

let seq = 0;
/** An order of the shop holding these lines, rated or not (the rating is what the customer answered — D5). */
const ratedOrder = async (workspaceId: string, lines: { product: { id: string; name: string }; variantId?: string }[], rating: number | null) => {
  const client = await db.client.create({ data: { workspaceId, name: 'Client test', phone: `05${Math.floor(10000000 + Math.random() * 89999999)}` } });
  const order = await db.order.create({
    data: {
      workspaceId,
      number: `CMD-R-${Date.now()}-${++seq}`,
      clientId: client.id,
      source: 'manual',
      clientName: client.name,
      clientPhone: client.phone!,
      subtotal: 1000 * lines.length,
      total: 1000 * lines.length,
      status: 'delivered',
      deliveredAt: new Date(),
      reviewRating: rating,
      reviewAnsweredAt: rating === null ? null : new Date(),
    },
  });
  for (const l of lines) await db.orderItem.create({ data: { orderId: order.id, productId: l.product.id, variantId: l.variantId ?? null, productName: l.product.name, unitPrice: 1000, quantity: 1, total: 1000 } });
  return order;
};

/** Alpha (2 variants, 4 rated orders + 1 not rated), Bravo (1 ★), Charlie (never rated), Delta (5 ★). */
const catalogue = async (owner: Actor) => {
  const alpha = await createProduct(owner, { name: 'Alpha robe', sku: 'R-ALPHA', stock: undefined, variants: [{ name: 'S', price: 4000, stock: 5 }, { name: 'M', price: 4000, stock: 5 }] });
  const bravo = await createProduct(owner, { name: 'Bravo sac', sku: 'R-BRAVO' });
  const charlie = await createProduct(owner, { name: 'Charlie mug', sku: 'R-CHARLIE' });
  const delta = await createProduct(owner, { name: 'Delta foulard', sku: 'R-DELTA' });
  const page = (await owner.get(`/products/${alpha.id}`).expect(200)).body.data;
  const S = page.variants.find((v: any) => v.name === 'S').id as string;
  const M = page.variants.find((v: any) => v.name === 'M').id as string;
  const ws = owner.workspaceId;
  await ratedOrder(ws, [{ product: alpha, variantId: S }, { product: alpha, variantId: M }], 5); // two lines of the product: counted once
  await ratedOrder(ws, [{ product: alpha, variantId: S }, { product: bravo }], 1); // also Bravo's only order
  await ratedOrder(ws, [{ product: alpha, variantId: M }], 4);
  await ratedOrder(ws, [{ product: alpha, variantId: S }], 2);
  await ratedOrder(ws, [{ product: alpha, variantId: S }], null); // not rated: left out
  await ratedOrder(ws, [{ product: delta }], 5);
  return { alpha, bravo, charlie, delta, S, M };
};

describe('PV-DJABER-04 point 6: « Évaluation » of the products', () => {
  it('list: the average of the rated orders holding the product (one decimal, each order once), sort with the unrated last, filter chips', async () => {
    const owner = await asOwner(app);
    const { alpha, bravo, charlie, delta } = await catalogue(owner);
    // Alpha: orders 5, 1 (the one shared with Bravo), 4, 2 ⇒ 12 / 4 = 3.0; Bravo: 1 ⇒ 1.0; Delta: 5.0; Charlie: none
    const list = (await owner.get('/products?sort=name').expect(200)).body.data as any[];
    const of = (id: string) => list.find((r) => r.id === id).rating;
    expect(of(alpha.id)).toEqual({ average: 3, count: 4 });
    expect(of(bravo.id)).toEqual({ average: 1, count: 1 });
    expect(of(charlie.id)).toBeNull();
    expect(of(delta.id)).toEqual({ average: 5, count: 1 });

    const names = async (qs: string) => (await owner.get(`/products?${qs}`).expect(200)).body.data.map((r: any) => r.name.split(' ')[0]);
    // sort: ascending and descending, the products without a rated order last either way
    expect(await names('sort=rating')).toEqual(['Bravo', 'Alpha', 'Delta', 'Charlie']);
    expect(await names('sort=-rating')).toEqual(['Delta', 'Alpha', 'Bravo', 'Charlie']);
    // filter: each chip, and several at once (any of them)
    expect(await names('rating=4plus&sort=name')).toEqual(['Delta']);
    expect(await names('rating=3plus&sort=name')).toEqual(['Alpha', 'Delta']);
    expect(await names('rating=under3&sort=name')).toEqual(['Bravo']);
    expect(await names('rating=none&sort=name')).toEqual(['Charlie']);
    expect(await names('rating=4plus,none&sort=name')).toEqual(['Charlie', 'Delta']);
    expect(await names('rating=under3,4plus&sort=-rating')).toEqual(['Delta', 'Bravo']);
    // an unknown value is refused, never ignored
    expect((await owner.get('/products?rating=5stars').expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    // an operator reads it too (products.read)
    const operator = await asOperator(app, owner.workspaceId);
    expect((await operator.get(`/products?q=Delta`).expect(200)).body.data[0].rating).toEqual({ average: 5, count: 1 });
  });

  it('rounding: one decimal, as the sort and the filter read it', async () => {
    const owner = await asOwner(app);
    const p = await createProduct(owner, { name: 'Echo robe', sku: 'R-ECHO' });
    for (const r of [5, 4, 4]) await ratedOrder(owner.workspaceId, [{ product: p }], r); // 13 / 3 = 4.33…
    expect((await owner.get('/products').expect(200)).body.data[0].rating).toEqual({ average: 4.3, count: 3 });
    const q = await createProduct(owner, { name: 'Foxtrot robe', sku: 'R-FOX' });
    for (const r of [4, 4, 4, 3]) await ratedOrder(owner.workspaceId, [{ product: q }], r); // 3.75 ⇒ 3.8, not 4 ★ et plus
    expect((await owner.get(`/products/${q.id}`).expect(200)).body.data.rating).toEqual({ average: 3.8, count: 4 });
    expect((await owner.get('/products?rating=4plus').expect(200)).body.data.map((r: any) => r.id)).toEqual([p.id]);
  });

  it('product page: the product\u2019s Évaluation and each variant\u2019s (the rated orders holding that variant)', async () => {
    const owner = await asOwner(app);
    const { alpha, charlie, S, M } = await catalogue(owner);
    const page = (await owner.get(`/products/${alpha.id}`).expect(200)).body.data;
    expect(page.rating).toEqual({ average: 3, count: 4 });
    // S: 5, 1, 2 ⇒ 2.7 (3 orders); M: 5, 4 ⇒ 4.5 (2 orders)
    expect(page.variants.find((v: any) => v.id === S).rating).toEqual({ average: 2.7, count: 3 });
    expect(page.variants.find((v: any) => v.id === M).rating).toEqual({ average: 4.5, count: 2 });
    expect((await owner.get(`/products/${charlie.id}`).expect(200)).body.data.rating).toBeNull();
    // another shop sees nothing of it
    const stranger = await asOwner(app);
    await stranger.get(`/products/${alpha.id}`).expect(404);
    expect((await stranger.get('/products').expect(200)).body.data).toEqual([]);
  });

  it('export: « Évaluation » last — the product\u2019s on its line, each variant\u2019s on its own, empty without a rated order; sort and filter kept', async () => {
    const owner = await asOwner(app);
    await catalogue(owner);
    const jobId = (await owner.get('/products/export?sort=-rating&rating=3plus,none').expect(202)).body.data.jobId;
    await drain(app, owner.workspaceId);
    const url = (await jobOf(owner, jobId)).resultUrl as string;
    const file = await request(app.http())
      .get(new URL(url).pathname + new URL(url).search)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const sheet = readXlsx(file.body as Buffer);
    const header = sheet[0]!;
    expect(header.at(-1)).toBe('Évaluation');
    const col = header.length - 1;
    // the reader drops a blank last cell: no rating ⇒ empty
    expect(sheet.slice(1).map((r) => [r[0], r[2], r[col] ?? ''])).toEqual([
      ['R-DELTA', '', '5'],
      ['R-ALPHA', '', '3'],
      ['R-ALPHA', 'S', '2.7'],
      ['R-ALPHA', 'M', '4.5'],
      ['R-CHARLIE', '', ''],
    ]);
  });
});
