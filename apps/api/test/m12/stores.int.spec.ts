// CDC §8.4 — shops and ERP (docs/specs/16-store-connectors.md): routes, rights, the plugin's signed calls, the exchange with
// a shop held in memory (AT-STORE-01…09) and the Sage files. The real WooCommerce, PrestaShop and Odoo are tested by
// `tools/qa/stores-lab/run.mjs`.
import request from 'supertest';
import { TenantContext } from '@djaber/db';
import { reservedQuantities } from '../../src/modules/catalog/stock.service';
import { signWebhook } from '../../src/modules/integrations/webhook-signing';
import type { OrderPush, ProductPush, StockPush, StoreGateway, StoreOrder, StoreOrderState, StoreProduct } from '../../src/modules/integrations/stores/store.gateway';
import { StoreApiError } from '../../src/modules/integrations/stores/store.gateway';
import { StoreSyncService } from '../../src/modules/integrations/stores/store-sync.service';
import { asAdmin, asOperator, asOwner } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { createProduct, drain } from '../support/m2';
import { forbidNetwork } from '../support/m3';
import { db, newOrder, phone, productStock, seedFees, status } from '../support/m5';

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
type Owner = Awaited<ReturnType<typeof asOwner>>;

/** A shop in memory: an order takes its units out when it is placed, as WooCommerce does. */
class FakeShop implements StoreGateway {
  list = new Map<string, StoreProduct>();
  placed = new Map<string, StoreOrder>();
  touched = { p: [] as string[], o: [] as string[] };
  keys = new Set<string>();
  pushed: OrderPush[] = [];
  down: StoreApiError | null = null;
  private n = 100;
  article(id: string, sku: string, price: number, stock: number, name = `Article ${sku}`) {
    this.list.set(id, { id, sku, name, description: '', price, oldPrice: null, stock, weightGrams: null, active: true, images: [], variants: [] });
    this.touched.p.push(id);
  }
  sell(id: string, qty: number, over: Partial<StoreOrder> = {}) {
    const p = this.list.get(id)!;
    p.stock! -= qty;
    const o: StoreOrder = { id: String(++this.n), number: `W-${this.n}`, state: 'open', createdAt: new Date().toISOString(), client: { name: 'Lina Cherif', phone: phone(), email: '' }, address: { wilaya: 'Alger', commune: 'Bab Ezzouar', street: 'Rue 1' }, shipping: 500, paid: false, note: '', lines: [{ productId: id, variantId: null, sku: p.sku, name: p.name, quantity: qty, total: p.price * qty, taken: qty }], djaberId: null, ...over };
    this.placed.set(o.id, o);
    this.touched.o.push(o.id);
    return o;
  }
  private set(o: StoreOrder, state: StoreOrderState) {
    const off = (s: StoreOrderState) => s === 'cancelled' || s === 'returned';
    for (const l of o.lines) {
      const next = off(state) ? 0 : l.quantity;
      this.list.get(l.productId)!.stock! += l.taken - next;
      l.taken = next;
    }
    o.state = state;
  }
  cancel(id: string) {
    this.set(this.placed.get(id)!, 'cancelled');
    this.touched.o.push(id);
  }
  private up() {
    if (this.down) throw this.down;
  }
  async identify() {
    this.up();
    return { name: 'Boutique test', version: 'Fake 1', currency: 'DZD' };
  }
  async changes(cursor: string | null) {
    this.up();
    const products = cursor === null ? [...this.list.values()] : [...new Set(this.touched.p)].map((i) => this.list.get(i)!);
    const orders = [...new Set(this.touched.o)].map((i) => this.placed.get(i)!);
    this.touched = { p: [], o: [] };
    return { cursor: String(Date.now()), more: false, products: structuredClone(products), orders: structuredClone(orders) };
  }
  async products(ids: string[]) {
    return structuredClone(ids.map((i) => this.list.get(i)!).filter(Boolean));
  }
  async orders(ids: string[]) {
    return structuredClone(ids.map((i) => this.placed.get(i)!).filter(Boolean));
  }
  async snapshot(_c: string | null, units: string[], orderIds: string[]) {
    return {
      stock: Object.fromEntries(units.filter((u) => this.list.has(u)).map((u) => [u, this.list.get(u)!.stock])),
      taken: Object.fromEntries(orderIds.filter((i) => this.placed.has(i)).map((i) => [i, Object.fromEntries(this.placed.get(i)!.lines.map((l) => [l.productId, l.taken]))])),
      behind: this.touched.o.length > 0,
    };
  }
  async pushStock(moves: StockPush[]) {
    return moves.map((m) => {
      if (!this.keys.has(m.key)) this.list.get(m.unit)!.stock! += m.delta;
      this.keys.add(m.key);
      return { unit: m.unit, ok: true };
    });
  }
  async pushOrder(p: OrderPush) {
    this.up();
    this.pushed.push(p);
    const old = p.externalId ? this.placed.get(p.externalId) : [...this.placed.values()].find((o) => o.djaberId === p.djaberId);
    if (old) this.set(old, 'cancelled');
    const o: StoreOrder = { id: old?.id ?? String(++this.n), number: old?.number ?? `W-${this.n}`, state: 'open', createdAt: new Date().toISOString(), client: { name: p.client.name, phone: p.client.phone, email: '' }, address: { wilaya: p.address.wilaya, commune: p.address.commune, street: p.address.street }, shipping: p.shipping, paid: p.paid, note: '', lines: p.lines.map((l) => ({ ...l, taken: 0 })), djaberId: p.djaberId };
    this.set(o, p.state);
    this.placed.set(o.id, o);
    return { id: o.id, number: o.number, state: o.state };
  }
  async pushState(id: string, state: StoreOrderState) {
    this.set(this.placed.get(id)!, state);
    return { state };
  }
  async pushProduct(p: ProductPush) {
    const id = p.externalId ?? String(++this.n);
    this.list.set(id, { id, sku: p.sku, name: p.name, description: p.description, price: p.price, oldPrice: p.oldPrice, stock: this.list.get(id)?.stock ?? p.stock, weightGrams: null, active: true, images: [], variants: [] });
    return { id, variants: {} };
  }
  async image() {
    return null;
  }
}

const engine = () => app.app.get(StoreSyncService);
const readKey = (k: string) => JSON.parse(Buffer.from(k.replace(/^DJ1\./, ''), 'base64url').toString()) as { u: string; c: string; s: string };
const create = async (owner: Owner, kind = 'woocommerce', over: Record<string, unknown> = {}) => (await owner.post('/store-connections', { kind, name: `Ma boutique ${kind}`, ...over }).expect(201)).body.data as Record<string, any>;
const call = (path: string, id: string, secret: string, body: unknown, sign = true) => {
  const raw = JSON.stringify(body);
  const r = request(app.http()).post(`/api/v1/store-sync/${path}`).set('Content-Type', 'application/json').set('x-djaber-connection', id);
  return (sign ? r.set('x-djaber-signature', signWebhook(secret, raw)) : r).send(raw);
};
/** What may still be sold in Djaber: on hand minus the units of the orders in progress. */
const free = async (workspaceId: string, id: string) => (await productStock(id))! - ((await TenantContext.runAs(workspaceId, () => reservedQuantities(db as never, [id]))).get(`${id}:`) ?? 0);
/** A connected shop with its first exchange done. */
const connected = async (options: Record<string, unknown> = {}) => {
  const owner = await asOwner(app);
  await seedFees(app, owner.workspaceId);
  const c = await create(owner, 'woocommerce', { options });
  const shop = new FakeShop();
  engine().gateways.set(c.id, shop);
  shop.article('1', `SKU-${c.id.slice(-6)}`, 3000, 10);
  const k = readKey(c.connectionKey);
  await call('hello', k.c, k.s, { url: 'http://localhost:9/', name: 'Boutique test', version: 'WooCommerce 9', currency: 'DZD' }).expect(200);
  const sync = () => engine().sync(c.id, 'manual');
  await sync();
  const link = await db.storeLink.findFirstOrThrow({ where: { connectionId: c.id, kind: 'product', externalId: '1' } });
  return { owner, c, shop, sync, productId: link.productId! };
};

describe('store connections (spec 16 §9)', () => {
  it('create ⇒ the key once, never stored in clear nor listed; list, rename, options, new key, delete; audit without secret', async () => {
    const owner = await asOwner(app);
    const c = await create(owner);
    const k = readKey(c.connectionKey);
    expect(k).toMatchObject({ c: c.id });
    expect(k.s.length).toBeGreaterThanOrEqual(40);
    expect(c).toMatchObject({ kind: 'woocommerce', status: 'pending', activatedAt: null, options: { productsIn: true, productsOut: false, stock: true, ordersIn: true, ordersOut: true, orderMoment: 'new' } });
    expect(JSON.stringify(await db.storeConnection.findUniqueOrThrow({ where: { id: c.id } }))).not.toContain(k.s);
    const list = (await owner.get('/store-connections').expect(200)).body.data;
    expect(list).toMatchObject({ used: 1, limit: 5, featureEnabled: true });
    expect(JSON.stringify(list)).not.toContain('connectionKey');
    expect((await owner.patch(`/store-connections/${c.id}`, { name: 'Site web', options: { ordersIn: false } }).expect(200)).body.data).toMatchObject({ name: 'Site web', options: { ordersIn: false, stock: true } });
    // a shop that has not answered cannot be synchronised
    expect((await owner.post(`/store-connections/${c.id}/sync`, {}).expect(409)).body.error.code).toBe('STORE_SYNC_KIND');
    const again = (await owner.post(`/store-connections/${c.id}/rotate-key`, {}).expect(200)).body.data;
    expect(readKey(again.connectionKey).s).not.toBe(k.s);
    expect(JSON.stringify(await db.auditLog.findMany({ where: { workspaceId: owner.workspaceId, entity: 'StoreConnection' } }))).not.toContain(k.s);
    await owner.delete(`/store-connections/${c.id}`).expect(204);
    await owner.get(`/store-connections/${c.id}`).expect(404);
  });

  it('422 on an invalid body; 403 for an Operator, allowed for an Admin; another shop 404; plan and limit refusals', async () => {
    const owner = await asOwner(app);
    expect((await owner.post('/store-connections', { kind: 'woocommerce', name: '' }).expect(422)).body.error.fields).toMatchObject({ name: 'validation.required' });
    expect((await owner.post('/store-connections', { kind: 'odoo', name: 'ERP' }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    expect((await owner.post('/store-connections', { kind: 'shopify', name: 'x' }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    const c = await create(owner);
    const op = await asOperator(app, owner.workspaceId);
    for (const [m, path, body] of [['get', '/store-connections'], ['get', `/store-connections/${c.id}`], ['post', '/store-connections', { kind: 'sage', name: 'S' }], ['patch', `/store-connections/${c.id}`, { name: 'x' }], ['post', `/store-connections/${c.id}/sync`, {}], ['post', `/store-connections/${c.id}/rotate-key`, {}], ['post', `/store-connections/${c.id}/export-orders`, {}], ['delete', `/store-connections/${c.id}`]] as const)
      expect([path, (await (op as any)[m](path, body)).status]).toEqual([path, 403]);
    const admin = await asAdmin(app, owner.workspaceId);
    await admin.get(`/store-connections/${c.id}`).expect(200);
    const other = await asOwner(app);
    await other.get(`/store-connections/${c.id}`).expect(404);
    await other.patch(`/store-connections/${c.id}`, { name: 'x' }).expect(404);
    await other.post(`/store-connections/${c.id}/sync`, {}).expect(404);
    await other.post(`/store-connections/${c.id}/rotate-key`, {}).expect(404);
    await other.post(`/store-connections/${c.id}/export-orders`, {}).expect(404);
    await other.delete(`/store-connections/${c.id}`).expect(404);
    const free = await asOwner(app, 'free');
    expect((await free.post('/store-connections', { kind: 'sage', name: 'x' }).expect(403)).body.error).toMatchObject({ code: 'PLAN_FEATURE_REQUIRED', params: { feature: 'store_connectors' } });
    for (let i = 0; i < 4; i++) await create(owner, 'sage');
    expect((await owner.post('/store-connections', { kind: 'sage', name: 'sixième' }).expect(422)).body.error.code).toBe('STORE_LIMIT');
  });

  it('the plugin calls: no or wrong signature, another key, another currency ⇒ refused; good ⇒ active', async () => {
    const owner = await asOwner(app);
    const c = await create(owner);
    const k = readKey(c.connectionKey);
    const body = { url: 'http://localhost:9/', name: 'B', version: 'W', currency: 'DZD' };
    await call('hello', k.c, k.s, body, false).expect(401);
    expect((await call('hello', k.c, 'x'.repeat(43), body).expect(401)).body.error.code).toBe('STORE_AUTH_FAILED');
    await call('hello', '00000000-0000-7000-8000-000000000000', k.s, body).expect(401);
    await call('ring', k.c, 'x'.repeat(43), {}).expect(401);
    expect((await call('hello', k.c, k.s, { ...body, currency: 'EUR' })).body.error.code).toBe('STORE_CURRENCY_UNSUPPORTED');
    expect((await owner.get(`/store-connections/${c.id}`)).body.data.status).toBe('pending');
    expect((await call('hello', k.c, k.s, body).expect(200)).body.data).toEqual({ connected: true, name: c.name });
    await call('ring', k.c, k.s, {}).expect(200);
    expect((await owner.get(`/store-connections/${c.id}`)).body.data).toMatchObject({ status: 'active', remoteName: 'B' });
    // a replaced key stops at once
    await owner.post(`/store-connections/${c.id}/rotate-key`, {}).expect(200);
    await call('ring', k.c, k.s, {}).expect(401);
  });
});

describe('exchange with a shop (spec 16 §4–§7)', () => {
  it('AT-STORE-01 products arrive once with price and quantity; a second exchange changes nothing', async () => {
    const { owner, c, sync, productId } = await connected();
    expect(await db.product.findUniqueOrThrow({ where: { id: productId } })).toMatchObject({ workspaceId: owner.workspaceId, price: 3000, stock: 10 });
    await sync();
    expect(await db.product.count({ where: { workspaceId: owner.workspaceId } })).toBe(1);
    expect((await owner.get(`/store-connections/${c.id}`)).body.data).toMatchObject({ status: 'active', counts: { products: 1, orders: 0, issues: 0 } });
  });

  it('AT-STORE-02 an order of the shop arrives once and is counted once; cancelled there ⇒ cancelled here, units back', async () => {
    const { owner, shop, sync, productId } = await connected();
    const o = shop.sell('1', 2);
    await sync();
    await sync();
    const orders = await db.order.findMany({ where: { workspaceId: owner.workspaceId } });
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ clientName: 'Lina Cherif', total: 6500 });
    expect([await free(owner.workspaceId, productId), shop.list.get('1')!.stock]).toEqual([8, 8]);
    expect((await owner.get(`/orders/${orders[0]!.id}/stores`).expect(200)).body.data).toEqual([{ kind: 'woocommerce', name: 'Ma boutique woocommerce', number: o.number, origin: 'store' }]);
    shop.cancel(o.id);
    await sync();
    expect((await db.order.findUniqueOrThrow({ where: { id: orders[0]!.id } })).status).toBe('cancelled');
    expect([await free(owner.workspaceId, productId), shop.list.get('1')!.stock]).toEqual([10, 10]);
  });

  it('AT-STORE-03 an order of Djaber is written once in the shop and follows its statuses', async () => {
    const { owner, shop, sync, productId } = await connected();
    const { order } = await newOrder(owner, { items: [{ productId, quantity: 3 }] }, { id: productId });
    await sync();
    await sync();
    expect(shop.placed.size).toBe(1);
    const there = [...shop.placed.values()][0]!;
    expect(there).toMatchObject({ djaberId: order.id, state: 'open', lines: [{ quantity: 3 }] });
    expect([await free(owner.workspaceId, productId), shop.list.get('1')!.stock]).toEqual([7, 7]);
    const v = (await owner.get(`/orders/${order.id}`)).body.data;
    expect((await status(owner, v, 'cancelled', { reason: 'other' })).status).toBeLessThan(300);
    await sync();
    expect(there.id && shop.placed.get(there.id)!.state).toBe('cancelled');
    expect([await free(owner.workspaceId, productId), shop.list.get('1')!.stock]).toEqual([10, 10]);
  });

  it('AT-STORE-04 sold on both sides between two exchanges ⇒ both sales are kept', async () => {
    const { owner, shop, sync, productId } = await connected();
    shop.sell('1', 1);
    await newOrder(owner, { items: [{ productId, quantity: 2 }] }, { id: productId });
    shop.list.get('1')!.stock! += 5; // received in the shop at the same moment
    await sync();
    await sync();
    expect([await free(owner.workspaceId, productId), shop.list.get('1')!.stock]).toEqual([12, 12]);
  });

  it('AT-STORE-05 an order that cannot come in is a problem with its reason, its units count as sold, « Ignorer » closes it', async () => {
    const { owner, c, shop, sync, productId } = await connected();
    shop.sell('1', 1, { client: { name: 'Sans numéro', phone: '12', email: '' } });
    await sync();
    const d = (await owner.get(`/store-connections/${c.id}`)).body.data;
    expect(d.counts.issues).toBe(1);
    expect(d.issues[0]).toMatchObject({ kind: 'order_in' });
    expect(d.issues[0].message).not.toMatch(/^[a-z]+\.[a-z]/);
    expect([await free(owner.workspaceId, productId), shop.list.get('1')!.stock]).toEqual([9, 9]);
    const other = await asOwner(app);
    await other.post(`/store-connections/${c.id}/issues/${d.issues[0].id}/ignore`, {}).expect(404);
    expect((await owner.post(`/store-connections/${c.id}/issues/${d.issues[0].id}/ignore`, {}).expect(200)).body.data.issues).toEqual([]);
    await sync();
    expect((await owner.get(`/store-connections/${c.id}`)).body.data.counts.issues).toBe(0);
    expect([await free(owner.workspaceId, productId), shop.list.get('1')!.stock]).toEqual([9, 9]);
  });

  it('AT-STORE-05 an order of the shop in another currency is not taken at a wrong price: problem with the currency, units counted as sold', async () => {
    const { owner, c, shop, sync, productId } = await connected();
    shop.sell('1', 1, { currency: 'EUR' });
    shop.sell('1', 2, { currency: 'DZD' });
    await sync();
    const d = (await owner.get(`/store-connections/${c.id}`)).body.data;
    expect(d.counts).toMatchObject({ issues: 1, orders: 1 });
    expect(d.issues[0]).toMatchObject({ kind: 'order_in', message: expect.stringContaining('EUR') });
    expect([await free(owner.workspaceId, productId), shop.list.get('1')!.stock]).toEqual([7, 7]);
  });

  it('AT-STORE-06 the shop does not answer ⇒ error shown and owners told once; it answers again ⇒ active, nothing lost', async () => {
    const { owner, c, shop, sync, productId } = await connected();
    shop.sell('1', 4);
    shop.down = new StoreApiError('unreachable', 'HTTP 503');
    // a few minutes without an answer is not an alarm
    await sync();
    expect((await owner.get(`/store-connections/${c.id}`)).body.data).toMatchObject({ status: 'active', lastError: { code: 'STORE_UNREACHABLE' } });
    await db.storeConnection.update({ where: { id: c.id }, data: { lastSyncAt: new Date(Date.now() - 6 * 3_600_000) } });
    await sync();
    await sync();
    expect((await owner.get(`/store-connections/${c.id}`)).body.data).toMatchObject({ status: 'error', lastError: { code: 'STORE_UNREACHABLE' } });
    const told = (await db.outbox.findMany({ where: { workspaceId: owner.workspaceId, topic: 'notification' } })).filter((r) => (r.payload as any).type === 'store_error');
    expect(told).toHaveLength(1);
    shop.down = null;
    await sync();
    expect((await owner.get(`/store-connections/${c.id}`)).body.data).toMatchObject({ status: 'active', lastError: null });
    expect([await free(owner.workspaceId, productId), shop.list.get('1')!.stock]).toEqual([6, 6]);
  });

  it('AT-STORE-09 the same article in two shops ⇒ the second takes the count of Djaber, a sale in one is passed to the other', async () => {
    const { owner, c, shop, sync, productId } = await connected();
    const sku = shop.list.get('1')!.sku;
    const c2 = await create(owner, 'prestashop', { name: 'Deuxième boutique' });
    const other = new FakeShop();
    engine().gateways.set(c2.id, other);
    other.article('77', sku, 3000, 25); // another number there
    await newOrder(owner, { items: [{ productId, quantity: 1 }] }, { id: productId }); // sold before the first exchange with it
    const k = readKey(c2.connectionKey);
    await call('hello', k.c, k.s, { url: 'http://localhost:9/', name: 'Deuxième', version: 'PrestaShop 8', currency: 'DZD' }).expect(200);
    const both = async () => { await engine().sync(c2.id, 'manual'); await sync(); await engine().sync(c2.id, 'manual'); await sync(); };
    const seen = async () => [await free(owner.workspaceId, productId), shop.list.get('1')!.stock, other.list.get('77')!.stock];
    await both();
    expect(c.id).not.toBe(c2.id);
    expect(await seen()).toEqual([9, 9, 9]);
    other.sell('77', 2);
    await both();
    expect(await seen()).toEqual([7, 7, 7]);
    shop.sell('1', 1);
    other.sell('77', 1); // both at once
    await both();
    expect(await seen()).toEqual([5, 5, 5]);
    expect(await db.order.count({ where: { workspaceId: owner.workspaceId } })).toBe(4);
  });

  it('AT-STORE-07 options off ⇒ nothing crosses', async () => {
    const { owner, shop, sync, productId } = await connected({ ordersIn: false, ordersOut: false, stock: false });
    shop.sell('1', 2);
    await newOrder(owner, { items: [{ productId, quantity: 1 }] }, { id: productId });
    await sync();
    expect(await db.order.count({ where: { workspaceId: owner.workspaceId } })).toBe(1);
    expect(shop.pushed).toHaveLength(0);
    expect([await free(owner.workspaceId, productId), shop.list.get('1')!.stock]).toEqual([9, 8]);
  });
});

describe('Sage by files (spec 16 §8)', () => {
  it('AT-STORE-08 articles in, confirmed orders out once, next stock file compared with what Sage should show', async () => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    const c = await create(owner, 'sage');
    expect(c).toMatchObject({ status: 'active', connectionKey: null });
    const send = (text: string, as: Owner = owner) => request(app.http()).post(`/api/v1/store-connections/${c.id}/import-file`).set('Authorization', `Bearer ${as.token}`).attach('file', Buffer.from(text, 'utf8'), 'articles.csv');
    expect((await send('Couleur;Taille\nRouge;M\n')).status).toBe(422);
    await send('Référence;Désignation;Prix;Stock\nREF1;Robe Sage;2500,00;10\n', await asOwner(app)).then((r) => expect(r.status).toBe(404));
    expect((await send('Référence;Désignation;Prix;Stock\nREF1;Robe Sage;2500,00;10\n')).status).toBe(202);
    await drain(app, owner.workspaceId, ['job']);
    const p = await db.product.findFirstOrThrow({ where: { workspaceId: owner.workspaceId } });
    expect(p).toMatchObject({ name: 'Robe Sage', price: 2500, stock: 10 });

    const { order } = await newOrder(owner, { items: [{ productId: p.id, quantity: 3 }] }, { id: p.id });
    const out = async (all = false) => (await owner.post(`/store-connections/${c.id}/export-orders`, { all }).expect(200)).body.data;
    expect((await out()).count).toBe(0); // not confirmed yet
    expect((await status(owner, order, 'confirmed')).status).toBeLessThan(300);
    const f = await out();
    expect(f.count).toBe(1);
    expect(f.content).toContain('REF1');
    expect(f.content).toContain(order.number);
    expect((await out()).count).toBe(0);
    expect((await out(true)).count).toBe(1);
    // Sage entered the order and received 5: 10 − 3 + 5
    expect((await send('Référence;Désignation;Prix;Stock\nREF1;Robe Sage;2600;12\n')).status).toBe(202);
    await drain(app, owner.workspaceId, ['job']);
    expect(await db.product.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ price: 2600 });
    expect(await free(owner.workspaceId, p.id)).toBe(12);
    expect((await owner.post(`/store-connections/${c.id}/sync`, {}).expect(409)).body.error.code).toBe('STORE_SYNC_KIND');
    await createProduct(owner, { name: 'Hors Sage', price: 100, stock: 1 });
  });
});
