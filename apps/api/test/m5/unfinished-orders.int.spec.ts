// ORD-13 « Commandes non finalisées » / « طلبات معلقة » (PV-DJABER-02 R5, CDC §2.3 / §6.3.1; client rows 55 / 88).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { UnfinishedOrderService } from '../../src/modules/messaging/unfinished-order.service';
import { asOperator, asOwner, type Actor } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { createProduct } from '../support/m2';
import { connectedPage, forbidNetwork, newSender, receive, wsOf } from '../support/m3';
import { answer, closeOutbox, db, fakeAi, inTenant, linkedAgent } from '../support/m4';
import { idem, orderBody, phone, seedFees } from '../support/m5';

let app: TestApp;
let net: ReturnType<typeof forbidNetwork>;
type Shop = { owner: Actor; page: Awaited<ReturnType<typeof connectedPage>>; robe: { id: string }; sac: { id: string } };
const shop = async (withAgent = true): Promise<Shop> => {
  const owner = await asOwner(app);
  await seedFees(app, owner.workspaceId);
  const page = await connectedPage(owner, app);
  if (withAgent) await linkedAgent(owner.workspaceId, [page.id]);
  const robe = await createProduct(owner, { name: 'Robe satin', price: 4500, stock: 4, description: 'Robe longue en satin' });
  const sac = await createProduct(owner, { name: 'Sac cuir noir', price: 6200, stock: 0 });
  return { owner, page, robe, sac };
};
const list = async (a: Actor, query = '') => (await a.get(`/orders/unfinished${query}`).expect(200)).body.data as any[];
const stats = async (a: Actor) => (await a.get('/orders/unfinished/stats').expect(200)).body.data;
/** A customer message answered by the scripted model. */
const turn = async (s: Shop, sender: string, text: string, reply: Record<string, unknown>) => {
  fakeAi(app).script('reply', { object: { reply: 'Bien sûr.', status: 'OK', intent: 'SALE', productCards: [], recommendations: [], confidence: 0.9, language: 'fr', ...reply } });
  const { conversation } = await receive(app, s.page, sender, { text });
  await answer(app, s.owner.workspaceId, conversation.id);
  return conversation.id;
};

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
beforeEach(() => fakeAi(app).reset());

describe('ORD-13 unfinished orders', () => {
  it('AT-ORD-32a a customer who only asks for the list and leaves a number is kept — with or without the AI; one row per conversation', async () => {
    const s = await shop(false);
    const sender = newSender();
    const tel = phone();
    const { conversation } = await receive(app, s.page, sender, { text: `Salam, envoyez la liste des produits ${tel}` });
    const [row, ...others] = await list(s.owner);
    expect(others).toHaveLength(0);
    expect(row).toMatchObject({ reason: 'contact', status: 'open', live: true, conversationId: conversation.id, items: [], order: null, customer: { phone: tel }, channel: { id: s.page.id } });
    expect((await wsOf(`ws:${s.owner.workspaceId}`, 'order.unfinished')).length).toBeGreaterThan(0);
    // another number: the latest first, the other one kept
    const tel2 = phone();
    await receive(app, s.page, sender, { text: `ou ${tel2}` });
    expect((await list(s.owner)).map((r) => [r.customer.phone, r.customer.phone2])).toEqual([[tel2, tel]]);
    expect(await stats(s.owner)).toEqual({ open: 1, contact: 1, cart: 0, out_of_stock: 0, closed: 0 });
    // the order form starts with the name of their profile; a profile without a name leaves it to type
    expect(row.customer.name).toMatch(/^Client /);
    const form = async () => (await s.owner.get(`/orders/unfinished/${row.id}/draft`).expect(200)).body.data.client;
    expect(await form()).toEqual({ name: row.customer.name, phone: tel2, phone2: tel });
    await db.client.update({ where: { id: (await db.conversation.findUniqueOrThrow({ where: { id: conversation.id } })).clientId! }, data: { name: 'FB User ·123456' } });
    expect((await form()).name).toBe('');
    // the number of a message looking for an order is not a request
    await receive(app, s.page, newSender(), { text: `je cherche ma commande, numero ${phone()}` });
    expect(await list(s.owner)).toHaveLength(1);
  });

  it('AT-ORD-32b a product out of stock and a quantity above the stock leave their trace, with what was asked and what was left', async () => {
    const s = await shop();
    const a = await turn(s, newSender(), 'Vous avez le sac cuir noir ?', { reply: 'Le Sac cuir noir est en rupture de stock.' });
    const b = await turn(s, newSender(), 'Je veux 10 robe satin', { reply: 'Il en reste 4, je vous en mets 4 ?', cart: { items: [{ productId: s.robe.id, variantId: null, quantity: 10 }] } });
    const rows = await list(s.owner, '?reason=out_of_stock');
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.conversationId === a).items).toEqual([expect.objectContaining({ productId: s.sac.id, name: 'Sac cuir noir', missing: true, available: 0 })]);
    expect(rows.find((r) => r.conversationId === b).items).toEqual([expect.objectContaining({ productId: s.robe.id, quantity: 10, missing: true, available: 4 })]);
    // who wanted the bag?
    expect((await list(s.owner, '?q=SAC%20cuir')).map((r) => r.conversationId)).toEqual([a]);
    expect(await list(s.owner, '?q=%25')).toHaveLength(0);
  });

  it('AT-ORD-32c a chosen product is kept until the order: the order closes the row, a missing product it does not hold stays', async () => {
    const s = await shop();
    const sender = newSender();
    const tel = phone();
    await turn(s, sender, 'Vous avez le sac cuir noir ?', { reply: 'Le Sac cuir noir est en rupture de stock.' });
    const conversationId = await turn(s, sender, `Alors la robe satin, Amina Kaci ${tel}, Alger`, { reply: 'Quelle commune ?', cart: { items: [{ productId: s.robe.id, variantId: null, quantity: 2 }] }, customer: { name: 'Amina Kaci', phone: tel, wilaya: 'Alger' } });
    const [row] = await list(s.owner);
    expect(row).toMatchObject({ reason: 'out_of_stock', customer: { name: 'Amina Kaci', phone: tel, wilaya: 'Alger' } });
    expect(row.items.map((i: any) => [i.productId, i.quantity, i.missing])).toEqual([[s.robe.id, 2, false], [s.sac.id, 1, true]]);
    // the form starts from what the customer gave
    const draft = (await s.owner.get(`/orders/unfinished/${row.id}/draft`).expect(200)).body.data;
    expect(draft).toMatchObject({ client: { name: 'Amina Kaci', phone: tel }, conversationId, delivery: { wilayaId: 16 } });
    expect(draft.items[0]).toEqual({ productId: s.robe.id, variantId: null, quantity: 2, unitPrice: 4500 });
    // the team creates it: the bag is still wanted
    await s.owner.post('/orders', orderBody(s.robe.id, { client: { name: 'Amina Kaci', phone: tel }, conversationId })).set(idem()).expect(201);
    const [left] = await list(s.owner);
    expect(left).toMatchObject({ id: row.id, status: 'open', reason: 'out_of_stock' });
    expect(left.items.map((i: any) => i.productId)).toEqual([s.sac.id]);
    // a request without a missing product is closed by the order of the same number, whatever its conversation
    const tel2 = phone();
    await receive(app, s.page, newSender(), { text: `mon numéro ${tel2}` });
    const order = (await s.owner.post('/orders', orderBody(s.robe.id, { client: { name: 'Lina B', phone: tel2 } })).set(idem()).expect(201)).body.data;
    const closed = await list(s.owner, '?status=closed');
    expect(closed).toEqual([expect.objectContaining({ status: 'ordered', order: { id: order.id, number: order.number } })]);
    // « merci » with the number of the order is no new request
    await receive(app, s.page, sender, { text: `merci, c'est bien ${tel}` });
    expect(await list(s.owner)).toHaveLength(1);
  });

  it('AT-ORD-32d handled / reopened by every member, searched by name or number; another shop gets 404', async () => {
    const s = await shop(false);
    const operator = await asOperator(app, s.owner.workspaceId);
    const tel = phone();
    await receive(app, s.page, newSender(), { text: tel });
    const [row] = await list(operator, `?q=${tel.slice(-5)}`);
    expect(row).toBeDefined();
    expect(await list(operator, '?q=personne')).toHaveLength(0);
    const done = (await operator.post(`/orders/unfinished/${row.id}/handle`, {}).expect(200)).body.data;
    expect(done).toMatchObject({ status: 'dismissed', live: false, closedBy: { id: operator.userId } });
    await operator.post(`/orders/unfinished/${row.id}/handle`, {}).expect(200);
    expect(await list(operator)).toHaveLength(0);
    expect((await operator.post(`/orders/unfinished/${row.id}/reopen`, {}).expect(200)).body.data).toMatchObject({ status: 'open', closedBy: null, closedAt: null });
    const other = await asOwner(app);
    expect(await list(other)).toHaveLength(0);
    await other.post(`/orders/unfinished/${row.id}/handle`, {}).expect(404);
    await other.get(`/orders/unfinished/${row.id}/draft`).expect(404);
    await other.get('/orders/unfinished?status=nope').expect(422);
  });

  it('AT-ORD-32e « non, annulez » after the recap closes the row; what the shop lacked stays; the number that only looked an order up is not kept', async () => {
    const s = await shop(false);
    const rowOf = async (sender: string, text: string) => (await receive(app, s.page, sender, { text })).conversation;
    const done = (conv: { id: string }, o: Partial<Parameters<UnfinishedOrderService['turnDone']>[2]>) =>
      inTenant(app, s.owner.workspaceId, () =>
        db.$transaction(async (tx) => app.app.get(UnfinishedOrderService).turnDone(tx as never, await tx.conversation.findUniqueOrThrow({ where: { id: conv.id } }), { customer: undefined, chosen: [], missing: [], dropped: false, lookedUp: [], recapShownAt: null, since: new Date(Date.now() - 5_000), ...o })),
      );
    const robe = { productId: s.robe.id, variantId: null, quantity: 1 };
    const a = await rowOf(newSender(), 'salam');
    await done(a, { chosen: [robe], recapShownAt: new Date().toISOString() });
    expect(await list(s.owner)).toEqual([expect.objectContaining({ conversationId: a.id, reason: 'cart', recapShown: true })]);
    await done(a, { chosen: [robe], dropped: true });
    expect(await list(s.owner)).toHaveLength(0);
    expect(await list(s.owner, '?status=closed')).toEqual([expect.objectContaining({ conversationId: a.id, status: 'dismissed', closedBy: null, order: null })]);
    const b = await rowOf(newSender(), 'salam');
    await done(b, { missing: [{ productId: s.sac.id, variantId: null, quantity: 1, missing: true, available: 0 }] });
    await done(b, { chosen: [robe], dropped: true });
    expect((await list(s.owner))[0]).toMatchObject({ conversationId: b.id, reason: 'out_of_stock', items: [expect.objectContaining({ productId: s.sac.id })] });
    const tel = phone();
    const c = await rowOf(newSender(), tel);
    await done(c, { lookedUp: [tel] });
    expect(await db.unfinishedOrder.count({ where: { conversationId: c.id } })).toBe(0);
  });

  it('AT-ORD-32f the migration brings the last 30 days back: a number or a cart without an order; nothing for a conversation that ordered', async () => {
    const s = await shop(false);
    const conversation = async (context: object, at = new Date()) => {
      const { conversation: c } = await receive(app, s.page, newSender(), { text: 'salam' });
      await db.conversation.update({ where: { id: c.id }, data: { context: context as never, lastCustomerMessageAt: at } });
      return c;
    };
    const tel = phone();
    const left = await conversation({ customer: { name: 'Amina', phone: tel, wilaya: 'Oran' } });
    const cart = await conversation({ chosen: [{ productId: s.robe.id, variantId: null, quantity: 2 }], cart: { recapShownAt: new Date().toISOString() } });
    const old = await conversation({ customer: { phone: phone() } }, new Date(Date.now() - 40 * 86_400_000));
    const ordered = await conversation({ customer: { phone: phone() } });
    await s.owner.post('/orders', orderBody(s.robe.id, { conversationId: ordered.id })).set(idem()).expect(201);
    await conversation({});
    await db.unfinishedOrder.deleteMany({ where: { workspaceId: s.owner.workspaceId } });
    const sql = readFileSync(join(__dirname, '../../../../packages/db/prisma/migrations/20261213110000_unfinished_orders/migration.sql'), 'utf8').replace(/^--.*$/gm, '');
    // this shop only: the database of the suite holds the conversations of the other tests
    await db.$executeRawUnsafe(sql.slice(sql.indexOf('INSERT INTO')).replace(';', ` AND c."workspaceId" = '${s.owner.workspaceId}'`));
    const rows = await list(s.owner);
    expect(rows.map((r) => r.conversationId).sort()).toEqual([left.id, cart.id].sort());
    expect(rows.find((r) => r.conversationId === left.id)).toMatchObject({ reason: 'contact', customer: { name: 'Amina', phone: tel, wilaya: 'Oran' }, items: [] });
    expect(rows.find((r) => r.conversationId === cart.id)).toMatchObject({ reason: 'cart', recapShown: true, items: [{ productId: s.robe.id, name: 'Robe satin', quantity: 2, missing: false }] });
    expect(rows.some((r) => r.conversationId === old.id)).toBe(false);
  });
});
