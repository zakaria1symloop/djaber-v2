// M2 — product search ignores accents and case (CAT-08): "theiere" finds "Théière".
import { asOwner } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { createProduct } from '../support/m2';

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});

it('GET /products?q= is accent- and case-insensitive on the name', async () => {
  const owner = await asOwner(app);
  await createProduct(owner, { name: 'Théière émaillée' });
  await createProduct(owner, { name: 'Robe satin' });
  for (const q of ['theiere', 'THÉIÈRE', 'emaillee', 'Théi']) {
    const r = await owner.get(`/products?q=${encodeURIComponent(q)}`);
    expect(r.status).toBe(200);
    expect(r.body.data.map((p: { name: string }) => p.name)).toEqual(['Théière émaillée']);
  }
  const none = await owner.get('/products?q=cafetiere');
  expect(none.body.data).toEqual([]);
});

it('NUM-032: with a search, the product whose name or SKU is the text typed comes first, then the names that contain it, then the look-alikes — before the requested sort', async () => {
  const owner = await asOwner(app);
  // 30 names that only differ by a number: all of them look like each other for the typo-tolerant search, more than one page of 25
  const n3 = (i: number) => String(i).padStart(3, '0');
  for (let i = 1; i <= 30; i++) await createProduct(owner, { name: `Article ${n3(i)} Numbers`, sku: `NUMB-${n3(i)}` });
  const list = async (query: string) => (await owner.get(`/products?${query}`).expect(200)).body as { data: { name: string; sku: string }[]; meta: { total: number } };
  const names = async (query: string) => (await list(query)).data.map((p) => p.name);

  // the full name of one of the oldest products: 30 products match by likeness, the list (newest first, 25 rows) starts with that product
  const byName = await list(`q=${encodeURIComponent('Article 003 Numbers')}&pageSize=25`);
  expect(byName.meta.total).toBe(30);
  expect(byName.data).toHaveLength(25);
  expect(byName.data[0]!.name).toBe('Article 003 Numbers');
  // the rest keeps the default sort (newest first)
  expect(byName.data.slice(1, 4).map((p) => p.name)).toEqual(['Article 030 Numbers', 'Article 029 Numbers', 'Article 028 Numbers']);
  // case, accents and outer spaces do not matter; an explicit sort keeps the exact name first
  expect((await names(`q=${encodeURIComponent('ARTICLE 003 numbérs')}&pageSize=25`))[0]).toBe('Article 003 Numbers');
  expect((await names(`q=${encodeURIComponent('Article 003 Numbers')}&sort=-name&pageSize=25`)).slice(0, 3)).toEqual(['Article 003 Numbers', 'Article 030 Numbers', 'Article 029 Numbers']);
  // part of a name: the 9 names that contain it come before the look-alikes, each group in the requested sort
  const part = await names(`q=${encodeURIComponent('Article 00')}&sort=-name&pageSize=25`);
  expect(part.slice(0, 9)).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1].map((i) => `Article ${n3(i)} Numbers`));
  expect(part[9]).toBe('Article 030 Numbers');
  // the SKU typed in full: that product first, before the SKUs that only contain it
  await createProduct(owner, { name: 'Cadre bois', sku: 'CAD-1' });
  await createProduct(owner, { name: 'Cadre métal', sku: 'CAD-10' });
  await createProduct(owner, { name: 'Cadre verre', sku: 'CAD-11' });
  expect((await list('q=cad-1&sort=-sku')).data.map((p) => p.sku)).toEqual(['CAD-1', 'CAD-11', 'CAD-10']);
  // no search: the sort alone, as before
  expect((await names('sort=name&pageSize=25')).slice(0, 2)).toEqual(['Article 001 Numbers', 'Article 002 Numbers']);
});

it('DELETE /categories/:id?reassignTo=none moves its products to "no category" (CAT-04 reassign dialog)', async () => {
  const owner = await asOwner(app);
  const cat = await owner.post('/categories', { name: 'Robes' });
  expect(cat.status).toBe(201);
  const p = await createProduct(owner, { name: 'Robe lin', categoryId: cat.body.data.id });
  expect((await owner.delete(`/categories/${cat.body.data.id}`)).status).toBe(409);
  expect((await owner.delete(`/categories/${cat.body.data.id}?reassignTo=none`)).status).toBe(204);
  const after = await owner.get(`/products/${p.id}`);
  expect(after.body.data.category ?? null).toBeNull();
});
