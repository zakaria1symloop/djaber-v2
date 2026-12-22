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
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The conversation as it was `ms` ago — its messages, its AI runs, its rows: the customer wrote nothing since. */
const age = async (conversationId: string, ms: number) => {
  await db.$executeRaw`UPDATE "Conversation" SET "lastCustomerMessageAt" = "lastCustomerMessageAt" - (${ms} * interval '1 millisecond'), "lastMessageAt" = "lastMessageAt" - (${ms} * interval '1 millisecond') WHERE "id" = ${conversationId}::uuid`;
  await db.$executeRaw`UPDATE "Message" SET "createdAt" = "createdAt" - (${ms} * interval '1 millisecond'), "sentAt" = "sentAt" - (${ms} * interval '1 millisecond') WHERE "conversationId" = ${conversationId}::uuid`;
  await db.$executeRaw`UPDATE "AiRun" SET "startedAt" = "startedAt" - (${ms} * interval '1 millisecond') WHERE "conversationId" = ${conversationId}::uuid`;
  await db.$executeRaw`UPDATE "UnfinishedOrder" SET "createdAt" = "createdAt" - (${ms} * interval '1 millisecond'), "lastActivityAt" = "lastActivityAt" - (${ms} * interval '1 millisecond'), "recapShownAt" = "recapShownAt" - (${ms} * interval '1 millisecond') WHERE "conversationId" = ${conversationId}::uuid`;
};
/** The end of an AI turn, as the reply processor reports it (what the model chose is given here: the fake model reports no recap). */
const endOfTurn = (s: Shop, conversationId: string, o: Partial<Parameters<UnfinishedOrderService['turnDone']>[2]>) =>
  inTenant(app, s.owner.workspaceId, () =>
    db.$transaction(async (tx) => app.app.get(UnfinishedOrderService).turnDone(tx as never, await tx.conversation.findUniqueOrThrow({ where: { id: conversationId } }), { customer: undefined, chosen: [], missing: [], dropped: false, lookedUp: [], recapShownAt: null, since: new Date(), ...o })),
  );
const lines = (r: any) => (r.items as any[]).map((i) => [i.productId, i.quantity, i.missing]);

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

  // --- shop option `unfinishedOrderRows` (owner decision 21/12/2026; client row 88, PV-01 R4 / R5; workflow cases AIS-028, AIC-024) ---
  it('AT-ORD-32g option « per_request » (default): 8 days later the robe opens its own row « Produit choisi »; the bag of 8 days ago keeps its row, its reason and its date; each order closes the rows of its products', async () => {
    const s = await shop();
    expect((await s.owner.get('/workspace').expect(200)).body.data.options.unfinishedOrderRows).toBe('per_request');
    const sender = newSender();
    const conversationId = await turn(s, sender, 'Vous avez le sac cuir noir ?', { reply: 'Le Sac cuir noir est en rupture de stock.' });
    const [day1, ...none] = await list(s.owner);
    expect(none).toHaveLength(0);
    expect(day1).toMatchObject({ reason: 'out_of_stock', live: true });
    expect(lines(day1)).toEqual([[s.sac.id, 1, true]]);
    await age(conversationId, 8 * DAY);
    const stored = await db.unfinishedOrder.findUniqueOrThrow({ where: { id: day1.id } });
    const aged = { createdAt: stored.createdAt.toISOString(), lastActivityAt: stored.lastActivityAt.toISOString() };
    // the customer comes back and asks nothing yet: no new row, and the row of 8 days ago takes nothing — not even today's date
    await turn(s, sender, 'Bonjour', { reply: 'Bonjour, que puis-je pour vous ?' });
    expect(await list(s.owner)).toEqual([expect.objectContaining({ id: day1.id, live: false, lastActivityAt: aged.lastActivityAt })]);
    // today's request
    await turn(s, sender, 'Je veux 2 robe satin, Amina Kaci, Alger', { reply: 'Quelle commune ?', cart: { items: [{ productId: s.robe.id, variantId: null, quantity: 2 }] }, customer: { name: 'Amina Kaci', wilaya: 'Alger' } });
    const [today, old, ...more] = await list(s.owner);
    expect(more).toHaveLength(0);
    expect(today).toMatchObject({ reason: 'cart', status: 'open', live: true, conversationId, customer: { name: 'Amina Kaci', wilaya: 'Alger' } });
    expect(today.id).not.toBe(day1.id);
    expect(lines(today)).toEqual([[s.robe.id, 2, false]]);
    // the older row is left as it is: its product, its reason, its dates (two rows of one customer read apart)
    expect(old).toMatchObject({ id: day1.id, reason: 'out_of_stock', status: 'open', live: false, conversationId, createdAt: aged.createdAt, lastActivityAt: aged.lastActivityAt });
    expect(old.items).toEqual(day1.items);
    expect(Date.now() - Date.parse(old.lastActivityAt)).toBeGreaterThan(7 * DAY);
    expect(await stats(s.owner)).toEqual({ open: 2, contact: 0, cart: 1, out_of_stock: 1, closed: 0 });
    expect((await list(s.owner, '?reason=out_of_stock')).map((r) => r.id)).toEqual([day1.id]);
    // within the request the row keeps accumulating, as before: a number, then another quantity
    const tel = phone();
    await turn(s, sender, `mon numéro ${tel}`, { reply: 'Merci.', cart: { items: [{ productId: s.robe.id, variantId: null, quantity: 3 }] } });
    const [same, ...rest] = await list(s.owner);
    expect(rest.map((r) => r.id)).toEqual([day1.id]);
    expect(same).toMatchObject({ id: today.id, reason: 'cart', customer: { phone: tel } });
    expect(lines(same)).toEqual([[s.robe.id, 3, false]]);
    // the older row is not rewritten, but it reads under the same name and number: the bag can still be called back, its order form is filled
    expect(await db.unfinishedOrder.findUniqueOrThrow({ where: { id: day1.id } })).toMatchObject({ name: null, phone: null, lastActivityAt: stored.lastActivityAt, createdAt: stored.createdAt });
    expect(rest[0]).toMatchObject({ reason: 'out_of_stock', live: false, lastActivityAt: aged.lastActivityAt, customer: { name: 'Amina Kaci', phone: tel, phone2: null } });
    // … and it is found by them: the search of « À traiter » gives both requests of the customer
    expect((await list(s.owner, `?q=${tel.slice(-5)}`)).map((r) => r.id)).toEqual([today.id, day1.id]);
    expect((await list(s.owner, '?q=amina')).map((r) => r.id)).toEqual([today.id, day1.id]);
    expect((await list(s.owner, '?q=robe')).map((r) => r.id)).toEqual([today.id]);
    expect(await list(s.owner, `?status=closed&q=${tel.slice(-5)}`)).toHaveLength(0);
    expect((await s.owner.get(`/orders/unfinished/${day1.id}/draft`).expect(200)).body.data).toMatchObject({ client: { name: 'Amina Kaci', phone: tel }, conversationId, items: [{ productId: s.sac.id, variantId: null, quantity: 1, unitPrice: 6200 }] });
    // « Marquer comme traitée » then « Remettre à traiter » on the older row while the newer one is open: several rows are allowed
    const operator = await asOperator(app, s.owner.workspaceId);
    expect((await operator.post(`/orders/unfinished/${day1.id}/handle`, {}).expect(200)).body.data).toMatchObject({ status: 'dismissed' });
    expect((await list(s.owner)).map((r) => r.id)).toEqual([today.id]);
    expect((await operator.post(`/orders/unfinished/${day1.id}/reopen`, {}).expect(200)).body.data).toMatchObject({ id: day1.id, status: 'open', live: false, lastActivityAt: aged.lastActivityAt });
    expect((await list(s.owner)).map((r) => r.id)).toEqual([today.id, day1.id]);
    // the robe is ordered: the row of that request only is closed
    const order = (await s.owner.post('/orders', orderBody(s.robe.id, { client: { name: 'Amina Kaci', phone: tel }, conversationId })).set(idem()).expect(201)).body.data;
    expect(await list(s.owner)).toEqual([expect.objectContaining({ id: day1.id, reason: 'out_of_stock', status: 'open', items: day1.items })]);
    expect(await list(s.owner, '?status=closed')).toEqual([expect.objectContaining({ id: today.id, status: 'ordered', order: { id: order.id, number: order.number } })]);
    // the bag is back in stock and the customer takes it: a second row for it (the first one is 8 days old); its order closes both
    await db.product.update({ where: { id: s.sac.id }, data: { stock: 5 } });
    await endOfTurn(s, conversationId, { chosen: [{ productId: s.sac.id, variantId: null, quantity: 1 }] });
    const again = await list(s.owner);
    expect(again.map((r) => [r.id === day1.id, r.reason, lines(r)])).toEqual([[false, 'cart', [[s.sac.id, 1, false]]], [true, 'out_of_stock', [[s.sac.id, 1, true]]]]);
    const bag = (await s.owner.post('/orders', orderBody(s.sac.id, { client: { name: 'Amina Kaci', phone: tel }, conversationId })).set(idem()).expect(201)).body.data;
    expect(await list(s.owner)).toHaveLength(0);
    expect((await list(s.owner, '?status=closed')).filter((r) => r.order?.id === bag.id).map((r) => r.id).sort()).toEqual([again[0].id, day1.id].sort());
  });

  it('AT-ORD-32h option « per_request »: a number left after 6 h of silence is a new row; a recap for other products is a new row with its own recap; a product of the row asked again stays on it', async () => {
    const s = await shop();
    const abaya = await createProduct(s.owner, { name: 'Abaya lin', price: 5200, stock: 3 });
    // a number, 7 h of silence, another number: two rows — the new one starts with who the customer is (the other number), the old one stays
    const sender = newSender();
    const tel1 = phone();
    const first = (await receive(app, s.page, sender, { text: tel1 })).conversation.id;
    const [number1] = await list(s.owner);
    await age(first, 5 * HOUR);
    await receive(app, s.page, sender, { text: 'vous êtes là ?' });
    // under 6 h it is the same request: the row follows the customer
    expect(await list(s.owner)).toEqual([expect.objectContaining({ id: number1.id, live: true })]);
    await age(first, 7 * HOUR);
    const tel2 = phone();
    await receive(app, s.page, sender, { text: `appelez-moi au ${tel2}` });
    const [number2, kept, ...more] = await list(s.owner);
    expect(more).toHaveLength(0);
    expect(number2).toMatchObject({ reason: 'contact', live: true, customer: { phone: tel2, phone2: tel1 }, items: [] });
    expect(kept).toMatchObject({ id: number1.id, reason: 'contact', live: false, customer: { phone: tel1, phone2: null } });
    // --- the recap (the fake model reports none: the end of the turn is given as the reply processor reports it)
    const conversationId = await turn(s, newSender(), 'Je veux la robe satin', { reply: 'Quelle wilaya ?', cart: { items: [{ productId: s.robe.id, variantId: null, quantity: 1 }] } });
    const mine = async () => (await list(s.owner)).filter((r) => r.conversationId === conversationId);
    const robe = { productId: s.robe.id, variantId: null, quantity: 2 };
    const lin = { productId: abaya.id, variantId: null, quantity: 1 };
    const [cart] = await mine();
    const recap1 = new Date();
    await endOfTurn(s, conversationId, { chosen: [robe], recapShownAt: recap1.toISOString(), since: new Date(recap1.getTime() - 1_000) });
    expect(await mine()).toEqual([expect.objectContaining({ id: cart.id, reason: 'cart', recapShown: true })]);
    // « d'accord » — no product in the turn: the row stays the request
    await endOfTurn(s, conversationId, { recapShownAt: recap1.toISOString(), since: new Date(recap1.getTime() + 1) });
    expect((await mine()).map((r) => [r.id, lines(r)])).toEqual([[cart.id, [[s.robe.id, 2, false]]]]);
    // the robe again with the abaya: one of the products is on the row — the same request, the row keeps accumulating
    await endOfTurn(s, conversationId, { chosen: [robe, lin], recapShownAt: recap1.toISOString(), since: new Date(recap1.getTime() + 2) });
    await endOfTurn(s, conversationId, { chosen: [robe], recapShownAt: recap1.toISOString(), since: new Date(recap1.getTime() + 3) });
    expect((await mine()).map((r) => [r.id, r.recapShown, lines(r)])).toEqual([[cart.id, true, [[s.robe.id, 2, false]]]]);
    // a recap for the abaya alone: another request — a new row with its own product and its own recap; the robe's row is left as it is
    const recap2 = new Date(recap1.getTime() + 10);
    await endOfTurn(s, conversationId, { chosen: [lin], recapShownAt: recap2.toISOString(), since: new Date(recap1.getTime() + 5) });
    const byProduct = async () => Object.fromEntries((await mine()).map((r) => [r.items[0].name as string, r]));
    const afterRecap2 = await byProduct();
    expect(Object.keys(afterRecap2).sort()).toEqual(['Abaya lin', 'Robe satin']);
    expect(afterRecap2['Robe satin']).toMatchObject({ id: cart.id, reason: 'cart', recapShown: true });
    expect(lines(afterRecap2['Robe satin'])).toEqual([[s.robe.id, 2, false]]);
    expect(afterRecap2['Abaya lin']).toMatchObject({ reason: 'cart', recapShown: true, status: 'open' });
    expect(lines(afterRecap2['Abaya lin'])).toEqual([[abaya.id, 1, false]]);
    // another quantity of the abaya: the same request
    await endOfTurn(s, conversationId, { chosen: [{ ...lin, quantity: 2 }], recapShownAt: recap2.toISOString(), since: new Date(recap2.getTime() + 1) });
    expect(lines((await byProduct())['Abaya lin'])).toEqual([[abaya.id, 2, false]]);
    // the bag, out of stock, and nothing else: its own row and reason, without the recap that still waits for the abaya
    await endOfTurn(s, conversationId, { missing: [{ productId: s.sac.id, variantId: null, quantity: 1, missing: true, available: 0 }], recapShownAt: recap2.toISOString(), since: new Date(recap2.getTime() + 2) });
    const three = await byProduct();
    expect(Object.keys(three).sort()).toEqual(['Abaya lin', 'Robe satin', 'Sac cuir noir']);
    expect(three['Sac cuir noir']).toMatchObject({ reason: 'out_of_stock', recapShown: false });
    expect(lines(three['Sac cuir noir'])).toEqual([[s.sac.id, 1, true]]);
    expect(await stats(s.owner)).toEqual({ open: 5, contact: 2, cart: 2, out_of_stock: 1, closed: 0 });
    // « non, annulez »: the recap refused is the last one shown, the abaya's — that row is closed; the robe and what the shop lacked stay to handle
    await endOfTurn(s, conversationId, { chosen: [lin], dropped: true });
    expect(Object.keys(await byProduct()).sort()).toEqual(['Robe satin', 'Sac cuir noir']);
    expect((await list(s.owner, '?status=closed')).filter((r) => r.conversationId === conversationId)).toEqual([expect.objectContaining({ id: three['Abaya lin'].id, status: 'dismissed', closedBy: null, order: null })]);
  });

  it('AT-ORD-32i option « per_conversation »: one open row per conversation, as before 21/12 — the bag of 8 days ago stays on the row of the robe and gives it « Rupture de stock »', async () => {
    const s = await shop();
    const abaya = await createProduct(s.owner, { name: 'Abaya lin', price: 5200, stock: 3 });
    expect((await s.owner.patch('/workspace', { options: { unfinishedOrderRows: 'per_conversation' } }).expect(200)).body.data.options.unfinishedOrderRows).toBe('per_conversation');
    const sender = newSender();
    const conversationId = await turn(s, sender, 'Vous avez le sac cuir noir ?', { reply: 'Le Sac cuir noir est en rupture de stock.' });
    const [day1] = await list(s.owner);
    await age(conversationId, 8 * DAY);
    await turn(s, sender, 'Bonjour', { reply: 'Bonjour, que puis-je pour vous ?' });
    // the row follows the conversation: « Dernier message » is today's
    expect(await list(s.owner)).toEqual([expect.objectContaining({ id: day1.id, live: true })]);
    await turn(s, sender, 'Je veux 2 robe satin', { reply: 'Quelle wilaya ?', cart: { items: [{ productId: s.robe.id, variantId: null, quantity: 2 }] } });
    const [row, ...others] = await list(s.owner);
    expect(others).toHaveLength(0);
    expect(row).toMatchObject({ id: day1.id, reason: 'out_of_stock', live: true });
    expect(lines(row)).toEqual([[s.robe.id, 2, false], [s.sac.id, 1, true]]);
    // a number after the silence, a recap, then a recap for another product: always the same row
    await age(conversationId, 7 * HOUR);
    const tel = phone();
    await turn(s, sender, `mon numéro ${tel}`, {});
    const recap1 = new Date();
    await endOfTurn(s, conversationId, { chosen: [{ productId: s.robe.id, variantId: null, quantity: 2 }], recapShownAt: recap1.toISOString(), since: new Date(recap1.getTime() - 1_000) });
    await endOfTurn(s, conversationId, { chosen: [{ productId: abaya.id, variantId: null, quantity: 1 }], recapShownAt: new Date(recap1.getTime() + 5).toISOString(), since: new Date(recap1.getTime() + 1) });
    const [one, ...extra] = await list(s.owner);
    expect(extra).toHaveLength(0);
    expect(one).toMatchObject({ id: day1.id, reason: 'out_of_stock', recapShown: true, customer: { phone: tel } });
    expect(lines(one)).toEqual([[abaya.id, 1, false], [s.sac.id, 1, true]]);
    expect(await stats(s.owner)).toEqual({ open: 1, contact: 0, cart: 0, out_of_stock: 1, closed: 0 });
    // the order closes the row except the missing product it does not hold
    await s.owner.post('/orders', orderBody(abaya.id, { client: { name: 'Amina Kaci', phone: tel }, conversationId })).set(idem()).expect(201);
    const [left] = await list(s.owner);
    expect(left).toMatchObject({ id: day1.id, status: 'open', reason: 'out_of_stock', recapShown: false });
    expect(lines(left)).toEqual([[s.sac.id, 1, true]]);
    // one open row per conversation: a handled row cannot be reopened next to another open one
    await s.owner.post(`/orders/unfinished/${day1.id}/handle`, {}).expect(200);
    await endOfTurn(s, conversationId, { missing: [{ productId: s.sac.id, variantId: null, quantity: 2, missing: true, available: 0 }] });
    const [next] = await list(s.owner);
    expect(next.id).not.toBe(day1.id);
    expect((await s.owner.post(`/orders/unfinished/${day1.id}/reopen`, {}).expect(409)).body.error.code).toBe('CONFLICT');
    // back to « per_request »: the same reopen is accepted
    await s.owner.patch('/workspace', { options: { unfinishedOrderRows: 'per_request' } }).expect(200);
    expect((await s.owner.post(`/orders/unfinished/${day1.id}/reopen`, {}).expect(200)).body.data).toMatchObject({ id: day1.id, status: 'open' });
    expect(await list(s.owner)).toHaveLength(2);
  });
});
