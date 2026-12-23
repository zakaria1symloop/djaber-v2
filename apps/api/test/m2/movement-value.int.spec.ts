// PV-DJABER-03 D11 — « Valeur des pertes et de la casse »: every stock movement keeps the purchase price of one unit when it
// is written (`StockMovement.unitCost`), the journal shows its value (quantity × that price), `GET /stock/movements/stats`
// totals the losses and breakage of the filtered period, the export carries the two columns, and the movements written
// before the column existed are filled by the data migration `20261222200100_movement_cost_backfill`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { TenantContext, type Tx } from '@djaber/db';
import { StockService } from '../../src/modules/catalog/stock.service';
import { algiersDay } from '../../src/core/time/algiers';
import { readXlsx } from '../../src/modules/jobs/xlsx';
import { asOperator, asOwner } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { adjust, createProduct, db, drain, jobOf } from '../support/m2';
import { advancedShop, movementsOf, product, purchase, receive } from '../support/m7';

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});

const download = (url: string) =>
  request(app.http())
    .get(new URL(url).pathname + new URL(url).search)
    .buffer(true)
    .parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
const stats = async (actor: Awaited<ReturnType<typeof asOwner>>, query = '') => (await actor.get(`/stock/movements/stats${query ? `?${query}` : ''}`).expect(200)).body.data;

describe('D11 — value of a stock movement', () => {
  it('a « Perte » keeps the purchase price of the moment: value read back on the adjustment, the journal, the stats and the export — a later price change rewrites nothing', async () => {
    const owner = await advancedShop(app);
    const p = await product(owner, { name: 'Vase', sku: 'VASE', costPrice: 500, price: 1200, stock: 10 });

    // 3 units taken out as lost at 500 DA ⇒ 1 500 DA leave the stock
    const lost = await adjust(owner, { productId: p.id, type: 'out', quantity: 3, reason: 'loss', note: 'Carton perdu' }).expect(201);
    expect(lost.body.data).toMatchObject({ type: 'adjustment_out', quantity: -3, before: 10, after: 7, reason: 'loss', unitCost: 500, value: -1500 });
    expect((await db.stockMovement.findUniqueOrThrow({ where: { id: lost.body.data.id } })).unitCost).toBe(500);
    // read back: one movement, the list of the journal
    expect((await owner.get(`/stock/movements/${lost.body.data.id}`).expect(200)).body.data).toMatchObject({ unitCost: 500, value: -1500 });
    const journal = (await owner.get(`/stock/movements?productId=${p.id}&sort=createdAt`).expect(200)).body.data;
    expect(journal.map((m: any) => [m.reason, m.quantity, m.unitCost, m.value])).toEqual([
      ['initial', 10, 500, 5000], // the opening stock is valued too
      ['loss', -3, 500, -1500],
    ]);

    // the purchase price changes afterwards: the loss keeps its value, the next breakage takes the new price
    await owner.patch(`/products/${p.id}`, { version: (await owner.get(`/products/${p.id}`).expect(200)).body.data.version, costPrice: 800 }).expect(200);
    const broken = await adjust(owner, { productId: p.id, type: 'out', quantity: 2, reason: 'breakage' }).expect(201);
    expect(broken.body.data).toMatchObject({ quantity: -2, unitCost: 800, value: -1600 });
    expect((await owner.get(`/stock/movements/${lost.body.data.id}`).expect(200)).body.data).toMatchObject({ unitCost: 500, value: -1500 });

    // stats of the filtered journal: losses and breakage in money, and the net value from the same unit costs
    const all = await stats(owner, `productId=${p.id}`);
    expect(all.losses).toEqual({ value: 1500 + 1600, units: 5, unknownUnits: 0 });
    expect(all.netValue).toBe(5000 - 1500 - 1600);
    expect((await stats(owner, `productId=${p.id}&reason=loss`)).losses).toEqual({ value: 1500, units: 3, unknownUnits: 0 });
    expect((await stats(owner, `productId=${p.id}&from=${algiersDay()}&to=${algiersDay()}`)).losses).toEqual({ value: 3100, units: 5, unknownUnits: 0 });
    // an entry is never a loss, whatever its reason; another reason is not a loss either
    await adjust(owner, { productId: p.id, type: 'out', quantity: 1, reason: 'correction' }).expect(201);
    expect((await stats(owner, `productId=${p.id}`)).losses).toEqual({ value: 3100, units: 5, unknownUnits: 0 });

    // a loss entered by mistake and counter-passed is no longer a loss; the reversal is valued at today's price
    const back = await owner.post(`/stock/movements/${broken.body.data.id}/reverse`, { note: 'Erreur de saisie' }).expect(201);
    expect(back.body.data).toMatchObject({ quantity: 2, unitCost: 800, value: 1600 });
    expect((await stats(owner, `productId=${p.id}`)).losses).toEqual({ value: 1500, units: 3, unknownUnits: 0 });

    // export: the two columns, with the value signed as the quantity
    const jobId = (await owner.get(`/stock/movements/export?productId=${p.id}&reason=loss`).expect(202)).body.data.jobId;
    await drain(app, owner.workspaceId);
    const job = await jobOf(owner, jobId);
    expect(job).toMatchObject({ status: 'done', result: { kind: 'movements', rows: 1 } });
    const sheet = readXlsx((await download(job.resultUrl).expect(200)).body);
    expect(sheet[0]!.slice(5, 10)).toEqual(['Quantité', 'Avant', 'Après', "Prix d'achat unitaire (DA)", 'Valeur (DA)']);
    expect(sheet[1]!.slice(1, 11)).toEqual(['Vase', 'VASE', '', 'AJUST. −', '-3', '10', '7', '500', '-1500', 'Perte']);
  });

  it('no purchase price ⇒ no value (null, never 0 DA): the units are counted apart in the losses; a variant is valued at its own price, else at its product’s', async () => {
    const owner = await advancedShop(app);
    const bare = await createProduct(owner, { name: 'Sans prix', stock: 6 }); // no costPrice
    const lost = await adjust(owner, { productId: bare.id, type: 'out', quantity: 2, reason: 'loss' }).expect(201);
    expect(lost.body.data).toMatchObject({ quantity: -2, unitCost: null, value: null });
    expect(await stats(owner, `productId=${bare.id}`)).toMatchObject({ netValue: 0, losses: { value: 0, units: 2, unknownUnits: 2 } });

    const robe = await product(owner, { name: 'Robe', costPrice: 900, stock: undefined, variants: [{ name: 'S', price: 3000, costPrice: 1100, stock: 4 }, { name: 'M', price: 3000, stock: 4 }] });
    const [s, m] = robe.variants;
    expect((await adjust(owner, { productId: robe.id, variantId: s.id, type: 'out', quantity: 1, reason: 'breakage' }).expect(201)).body.data).toMatchObject({ unitCost: 1100, value: -1100 });
    expect((await adjust(owner, { productId: robe.id, variantId: m.id, type: 'out', quantity: 2, reason: 'breakage' }).expect(201)).body.data).toMatchObject({ unitCost: 900, value: -1800 });
    expect((await stats(owner, `productId=${robe.id}`)).losses).toEqual({ value: 2900, units: 3, unknownUnits: 0 });
    // the whole journal of the shop: known values summed, the 2 units without a price said apart
    expect((await stats(owner)).losses).toEqual({ value: 2900, units: 5, unknownUnits: 2 });
  });

  it('a purchase receipt comes in at the price of the purchase line; the exits that follow leave at the new average cost', async () => {
    const owner = await advancedShop(app);
    const p = await product(owner, { costPrice: 100, stock: 10 });
    const ach = await purchase(owner, { items: [{ productId: p.id, quantity: 10, unitCost: 160 }], status: 'pending' });
    await receive(owner, ach.id, { items: [{ id: ach.items[0].id, receivedQty: 10 }] }).expect(200);
    expect((await movementsOf('purchase', ach.id)).map((x) => [x.quantity, x.unitCost])).toEqual([[10, 160]]);
    // (10 × 100 + 10 × 160) / 20 = 130: what a unit is worth from now on
    expect((await adjust(owner, { productId: p.id, type: 'out', quantity: 4, reason: 'loss' }).expect(201)).body.data).toMatchObject({ unitCost: 130, value: -520 });
    // net value of the journal = opening 10 × 100 + receipt 10 × 160 − loss 4 × 130
    expect((await stats(owner, `productId=${p.id}`)).netValue).toBe(1000 + 1600 - 520);
  });

  it('the opening quantities written by an import (set-based writer) keep the purchase price too', async () => {
    const owner = await advancedShop(app);
    const priced = await product(owner, { costPrice: 300, stock: 0 });
    const bare = await createProduct(owner, { name: 'Sans prix', stock: 0 });
    await TenantContext.runAs(owner.workspaceId, () =>
      db.$transaction((tx) => app.app.get(StockService).openingStock(tx as unknown as Tx, [{ productId: priced.id, quantity: 8 }, { productId: bare.id, quantity: 2 }], { reason: 'import', refType: 'import' })),
    );
    const rows = await db.stockMovement.findMany({ where: { productId: { in: [priced.id, bare.id] }, reason: 'import' }, select: { productId: true, quantity: true, unitCost: true } });
    expect(rows.find((r) => r.productId === priced.id)).toMatchObject({ quantity: 8, unitCost: 300 });
    expect(rows.find((r) => r.productId === bare.id)).toMatchObject({ quantity: 2, unitCost: null });
    expect((await owner.get(`/stock/movements?productId=${priced.id}`).expect(200)).body.data[0]).toMatchObject({ quantity: 8, unitCost: 300, value: 2400 });
  });

  it('simple stock mode: the movement still keeps its price, the money figures of the stats stay closed (null)', async () => {
    const owner = await asOwner(app);
    const p = await createProduct(owner, { name: 'Savon', costPrice: 200, stock: 5 });
    const lost = await adjust(owner, { productId: p.id, type: 'out', quantity: 1, reason: 'loss' }).expect(201);
    expect(lost.body.data).toMatchObject({ unitCost: 200, value: -200 });
    expect(await stats(owner, `productId=${p.id}`)).toMatchObject({ unitsOut: 1, netValue: null, losses: null });
  });

  it('422 on a refused adjustment, 403 for an operator, 404 across workspaces — nothing is written', async () => {
    const owner = await advancedShop(app);
    const operator = await asOperator(app, owner.workspaceId);
    const stranger = await advancedShop(app);
    const p = await product(owner, { costPrice: 500, stock: 3 });
    const lost = await adjust(owner, { productId: p.id, type: 'out', quantity: 1, reason: 'loss' }).expect(201);

    // 422: « Perte » is not a reason of an entry; a quantity of 0; more than the stock
    expect((await adjust(owner, { productId: p.id, type: 'in', quantity: 1, reason: 'loss' }).expect(422)).body.error).toMatchObject({ code: 'VALIDATION_ERROR', fields: { reason: 'validation.invalid' } });
    expect((await adjust(owner, { productId: p.id, type: 'out', quantity: 0, reason: 'loss' }).expect(422)).body.error.code).toBe('STOCK_QUANTITY_ZERO');
    expect((await adjust(owner, { productId: p.id, type: 'out', quantity: 9, reason: 'breakage' }).expect(422)).body.error.code).toBe('STOCK_INSUFFICIENT');
    expect((await owner.get('/stock/movements/stats?reason=nope').expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    // 403: an operator reads the journal and its values (stock.read) but adjusts nothing (stock.adjust)
    expect((await adjust(operator, { productId: p.id, type: 'out', quantity: 1, reason: 'loss' }).expect(403)).body.error.code).toBe('FORBIDDEN');
    expect((await operator.get(`/stock/movements/${lost.body.data.id}`).expect(200)).body.data).toMatchObject({ unitCost: 500, value: -500 });
    expect((await stats(operator, `productId=${p.id}`)).losses).toEqual({ value: 500, units: 1, unknownUnits: 0 });
    // 404 / nothing across workspaces
    await stranger.get(`/stock/movements/${lost.body.data.id}`).expect(404);
    expect((await adjust(stranger, { productId: p.id, type: 'out', quantity: 1, reason: 'loss' }).expect(404)).body.error.code).toBe('NOT_FOUND');
    expect((await stranger.get(`/stock/movements?productId=${p.id}`).expect(200)).body.data).toEqual([]);
    expect((await stats(stranger)).losses).toEqual({ value: 0, units: 0, unknownUnits: 0 });
    expect(await db.stockMovement.count({ where: { productId: p.id } })).toBe(2); // opening stock + the one loss
  });

  it('data migration 20261222200100: old movements take today’s purchase price (variant’s own, else the product’s); a known price is never rewritten; no price ⇒ stays empty', async () => {
    const owner = await advancedShop(app);
    const p = await product(owner, { costPrice: 500, stock: 10 });
    const bare = await createProduct(owner, { name: 'Sans prix', stock: 4 });
    const robe = await product(owner, { name: 'Robe', costPrice: 900, stock: undefined, variants: [{ name: 'S', price: 3000, costPrice: 1100, stock: 4 }, { name: 'M', price: 3000, stock: 4 }] });
    const [s, m] = robe.variants;
    const loss = (await adjust(owner, { productId: p.id, type: 'out', quantity: 3, reason: 'loss' }).expect(201)).body.data;
    const kept = (await adjust(owner, { productId: p.id, type: 'out', quantity: 1, reason: 'breakage' }).expect(201)).body.data;
    // as before the column existed: no price on the rows (one keeps a price of its time, to prove it is not rewritten)
    await db.stockMovement.updateMany({ where: { workspaceId: owner.workspaceId, id: { not: kept.id } }, data: { unitCost: null } });
    await db.stockMovement.update({ where: { id: kept.id }, data: { unitCost: 450 } });
    await db.product.update({ where: { id: p.id }, data: { costPrice: 650 } }); // today's price

    const sql = readFileSync(join(__dirname, '../../../../packages/db/prisma/migrations/20261222200100_movement_cost_backfill/migration.sql'), 'utf8').replace(/^--.*$/gm, '');
    await db.$executeRawUnsafe(sql);
    await db.$executeRawUnsafe(sql); // safe to run twice

    const cost = async (where: Record<string, unknown>) => (await db.stockMovement.findMany({ where: { workspaceId: owner.workspaceId, ...where }, select: { unitCost: true } })).map((x) => x.unitCost);
    expect(await cost({ id: loss.id })).toEqual([650]);
    expect(await cost({ id: kept.id })).toEqual([450]);
    expect(await cost({ variantId: s.id })).toEqual([1100]);
    expect(await cost({ variantId: m.id })).toEqual([900]);
    expect(await cost({ productId: bare.id })).toEqual([null]);
    expect((await owner.get(`/stock/movements/${loss.id}`).expect(200)).body.data).toMatchObject({ unitCost: 650, value: -1950 });
  });
});
