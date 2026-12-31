// R8 « pack au récapitulatif » (PV-DJABER-02, CDC §6.6.1; client row 86): the server offers the second product of a pack with the recap, takes
// the amount off the order, and a plain « oui » always orders exactly what the recap shows.
import { RoutingService } from '../../src/modules/ai/routing.service';
import { asOperator, asOwner, type Actor } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { createProduct } from '../support/m2';
import { connectedPage, forbidNetwork, newSender, receive } from '../support/m3';
import { answer, closeOutbox, fakeAi, linkedAgent, outMessages, runsOf, textRoute } from '../support/m4';
import { db, seedFees } from '../support/m5';

let app: TestApp;
let net: ReturnType<typeof forbidNetwork>;
type P = { id: string };
type Shop = { owner: Actor; page: Awaited<ReturnType<typeof connectedPage>>; robe: P; ceinture: P; sac: P; rule: { id: string } };
const shop = async (over: { agent?: Record<string, unknown>; beltStock?: number } = {}): Promise<Shop> => {
  const owner = await asOwner(app);
  await seedFees(app, owner.workspaceId);
  const page = await connectedPage(owner, app);
  await linkedAgent(owner.workspaceId, [page.id], (over.agent ?? {}) as never);
  const robe = (await createProduct(owner, { name: 'Robe satin bordeaux', price: 4500, stock: 5 })) as P;
  const ceinture = (await createProduct(owner, { name: 'Ceinture dorée', price: 1500, stock: over.beltStock ?? 5 })) as P;
  const sac = (await createProduct(owner, { name: 'Sac cuir noir', price: 6200, stock: 5 })) as P;
  const rule = (await owner.post('/recommendations', { productId: robe.id, recommendedId: ceinture.id, type: 'bundle', discount: 300 }).expect(201)).body.data;
  return { owner, page, robe, ceinture, sac, rule };
};
const resetAi = async () => {
  fakeAi(app).reset();
  const route = await textRoute();
  const routing = app.app.get(RoutingService);
  await routing.resetBreaker(route.primaryModelId);
  if (route.fallbackModelId) await routing.resetBreaker(route.fallbackModelId);
};
const say = async (s: Shop, sender: string, text: string) => {
  const { conversation } = await receive(app, s.page, sender, { text });
  await answer(app, s.owner.workspaceId, conversation.id);
  const runs = await runsOf(conversation.id);
  const last = runs.at(-1)!;
  return { conversationId: conversation.id, run: last, result: last.toolCalls.at(-1)?.result as any, text: (await outMessages(conversation.id)).filter((m) => m.author === 'ai' && m.type === 'text').at(-1)!.text! };
};
/** The customer gives their details: the model calls create_order, the server writes the recap. */
const recap = async (s: Shop, sender: string, items: { productId: string; quantity: number }[]) => {
  fakeAi(app).script('reply', { toolCalls: [{ name: 'create_order', args: { clientName: 'Amine Benali', clientPhone: '0555123456', wilayaId: 16, communeName: 'Bab Ezzouar', address: 'Cité des 200 logements, Bt 4', items, customerConfirmed: false } }] }, { reply: '', intent: 'SALE' });
  const t = await say(s, sender, 'Je commande, Amine Benali, 0555123456, Bab Ezzouar, Cité des 200 logements Bt 4');
  await resetAi();
  return t;
};
const ordersOf = (s: Shop) => db.order.findMany({ where: { workspaceId: s.owner.workspaceId }, include: { items: true }, orderBy: { createdAt: 'asc' } });
const plain = (t: string) => t.replace(/[  ]/g, ' ');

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
beforeEach(resetAi);

describe('R8 pack at the recap (CDC §6.6.1)', () => {
  it('AT-REC-04a the recap offers the missing product at its pack price; « oui » orders the recap as shown, without the pack', async () => {
    const s = await shop();
    const sender = newSender();
    const t = await recap(s, sender, [{ productId: s.robe.id, quantity: 1 }]);
    expect(t.result.recap).toMatchObject({ subtotal: 4500, packOffer: { id: s.ceinture.id, sourceId: s.robe.id, name: 'Ceinture dorée', price: 1200, was: 1500, discount: 300 } });
    expect(t.result.recap.discount).toBeUndefined();
    const lines = plain(t.text).split('\n');
    expect(lines.at(-2)).toBe('🎁 Pack « Robe satin bordeaux + Ceinture dorée » : ajoutez Ceinture dorée pour 1 200 DA au lieu de 1 500 DA. Écrivez « pack » pour l’ajouter.');
    expect(lines.at(-1)).toContain('Répondez « oui »');
    // REC-03: one impression of the pack, no conversion without its second product
    expect(await db.recommendation.findUniqueOrThrow({ where: { id: s.rule.id } })).toMatchObject({ impressions: 1, conversions: 0 });
    await say(s, sender, 'oui');
    const [order, ...more] = await ordersOf(s);
    expect(more).toHaveLength(0);
    expect(order).toMatchObject({ subtotal: 4500, discount: 0, total: 4500 + order!.deliveryFee });
    expect(order!.items.map((i) => i.productId)).toEqual([s.robe.id]);
    expect(await db.recommendation.findUniqueOrThrow({ where: { id: s.rule.id } })).toMatchObject({ impressions: 1, conversions: 0 });
  });

  it('AT-REC-04b « pack » ⇒ a new recap with both products and the amount off, « oui » orders it at that total — no model call', async () => {
    const s = await shop();
    const sender = newSender();
    await recap(s, sender, [{ productId: s.robe.id, quantity: 1 }]);
    const t = await say(s, sender, 'oui avec le pack svp');
    expect(await ordersOf(s)).toHaveLength(0); // nothing is placed before the customer saw the new total
    expect(t.result.recap).toMatchObject({ subtotal: 6000, discount: 300 });
    expect(t.result.recap.packOffer).toBeUndefined();
    const fee = t.result.recap.deliveryFee;
    expect(plain(t.text)).toContain('Remise pack (Robe satin bordeaux + Ceinture dorée) : -300 DA');
    expect(t.result.recap.total).toBe(5700 + fee);
    expect(t.run.inputTokens).toBe(0);
    const done = await say(s, sender, 'oui');
    expect(plain(done.text)).toContain('Remise pack (Robe satin bordeaux + Ceinture dorée) : -300 DA');
    const [order] = await ordersOf(s);
    expect(order).toMatchObject({ subtotal: 6000, discount: 300, total: 5700 + fee });
    expect(order!.items.map((i) => i.productId).sort()).toEqual([s.robe.id, s.ceinture.id].sort());
    expect(await db.recommendation.findUniqueOrThrow({ where: { id: s.rule.id } })).toMatchObject({ impressions: 1, conversions: 1, revenue: 1500 });
  });

  it('AT-REC-04c « non » answers the pack, not the order: the recap comes back without it, then « oui » orders it', async () => {
    const s = await shop();
    const sender = newSender();
    await recap(s, sender, [{ productId: s.robe.id, quantity: 1 }]);
    const t = await say(s, sender, 'non');
    const lines = plain(t.text).split('\n');
    expect(lines[0]).toBe('D’accord, sans le pack.');
    expect(t.text).not.toContain('Ceinture');
    expect(lines.at(-1)).toContain('Répondez « oui »');
    await say(s, sender, 'oui');
    expect((await ordersOf(s)).map((o) => [o.subtotal, o.discount])).toEqual([[4500, 0]]);
  });

  it('AT-REC-04d a second « non » refuses the order; « oui sans le pack » orders at once', async () => {
    const s = await shop();
    const sender = newSender();
    await recap(s, sender, [{ productId: s.robe.id, quantity: 1 }]);
    await say(s, sender, 'non');
    const t = await say(s, sender, 'non');
    expect(t.text).toContain('rien n’a été commandé');
    expect(await ordersOf(s)).toHaveLength(0);
    const other = newSender();
    await recap(s, other, [{ productId: s.robe.id, quantity: 1 }]);
    await say(s, other, 'oui, sans le pack');
    expect((await ordersOf(s)).map((o) => [o.subtotal, o.discount])).toEqual([[4500, 0]]);
  });

  it('AT-REC-04e both products asked ⇒ the amount is taken off at once; a product out of stock, a pack switched off or suggestions disabled ⇒ nothing offered', async () => {
    const s = await shop();
    const both = await recap(s, newSender(), [{ productId: s.robe.id, quantity: 2 }, { productId: s.ceinture.id, quantity: 1 }]);
    expect(both.result.recap).toMatchObject({ subtotal: 10500, discount: 300 });
    expect(both.result.recap.packOffer).toBeUndefined();
    await s.owner.patch(`/recommendations/${s.rule.id}`, { isActive: false }).expect(200);
    const off = await recap(s, newSender(), [{ productId: s.robe.id, quantity: 1 }, { productId: s.ceinture.id, quantity: 1 }]);
    expect(off.result.recap.discount).toBeUndefined();
    expect(off.text).not.toContain('ack');
    const empty = await shop({ beltStock: 0 });
    expect((await recap(empty, newSender(), [{ productId: empty.robe.id, quantity: 1 }])).result.recap.packOffer).toBeUndefined();
    const silent = await shop({ agent: { capabilities: { crossSell: false } } });
    expect((await recap(silent, newSender(), [{ productId: silent.robe.id, quantity: 1 }])).result.recap.packOffer).toBeUndefined();
  });

  it('AT-REC-04f the rule: an amount is needed, below the price of both products; other rules have none; another shop gets 404', async () => {
    const s = await shop();
    const make = (b: Record<string, unknown>) => s.owner.post('/recommendations', { productId: s.sac.id, recommendedId: s.ceinture.id, type: 'bundle', ...b });
    expect((await make({}).expect(422)).body.error.fields).toHaveProperty('discount');
    expect((await make({ discount: 1500 }).expect(422)).body.error.fields).toHaveProperty('discount');
    expect((await make({ discount: 0 }).expect(422)).body.error.fields).toHaveProperty('discount');
    const pack = (await make({ discount: 400 }).expect(201)).body.data;
    expect(pack).toMatchObject({ type: 'bundle', discount: 400, source: 'manual' });
    // the same pair the other way round is the same pack
    expect((await s.owner.post('/recommendations', { productId: s.ceinture.id, recommendedId: s.sac.id, type: 'bundle', discount: 200 }).expect(409)).body.error.code).toBe('RECOMMENDATION_ALREADY_EXISTS');
    expect((await s.owner.patch(`/recommendations/${pack.id}`, { discount: 500 }).expect(200)).body.data.discount).toBe(500);
    expect((await s.owner.patch(`/recommendations/${pack.id}`, { type: 'cross_sell' }).expect(200)).body.data).toMatchObject({ type: 'cross_sell', discount: null });
    expect((await s.owner.patch(`/recommendations/${pack.id}`, { type: 'bundle' }).expect(422)).body.error.fields).toHaveProperty('discount');
    const other = await asOwner(app);
    await other.patch(`/recommendations/${s.rule.id}`, { discount: 100 }).expect(404);
    const operator = await asOperator(app, s.owner.workspaceId);
    await operator.patch(`/recommendations/${s.rule.id}`, { discount: 100 }).expect(403);
  });

  // Houssem 31/12: a pack can carry its own name; empty ⇒ « A + B » (the line of AT-REC-04b)
  it('AT-REC-04g the pack name: saved on the rule, used by the offer, the recap and the order; removed ⇒ the two product names again', async () => {
    const s = await shop();
    expect(s.rule).toMatchObject({ name: null });
    const named = (await s.owner.patch(`/recommendations/${s.rule.id}`, { name: '  Pack Soirée  ' }).expect(200)).body.data;
    expect(named).toMatchObject({ name: 'Pack Soirée', discount: 300 });
    expect((await s.owner.patch(`/recommendations/${s.rule.id}`, { name: 'x'.repeat(81) }).expect(422)).body.error.fields).toHaveProperty('name');
    const sender = newSender();
    const offer = await recap(s, sender, [{ productId: s.robe.id, quantity: 1 }]);
    expect(plain(offer.text)).toContain('🎁 Pack « Pack Soirée » : ajoutez Ceinture dorée pour 1 200 DA au lieu de 1 500 DA.');
    const t = await say(s, sender, 'pack');
    expect(plain(t.text)).toContain('Remise pack (Pack Soirée) : -300 DA');
    const done = await say(s, sender, 'oui');
    expect(plain(done.text)).toContain('Remise pack (Pack Soirée) : -300 DA');
    // the name is removed ⇒ the two products again; a cross-sell rule never keeps a name
    expect((await s.owner.patch(`/recommendations/${s.rule.id}`, { name: '' }).expect(200)).body.data.name).toBeNull();
    const cross = (await s.owner.post('/recommendations', { productId: s.sac.id, recommendedId: s.ceinture.id, type: 'cross_sell', name: 'Ignoré' }).expect(201)).body.data;
    expect(cross.name).toBeNull();
  });
});
