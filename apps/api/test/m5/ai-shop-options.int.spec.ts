// Shop options of the AI agent (owner decision 21/12/2026 — 03 §20 SET « Options de la boutique ») through the real reply job: the choice saved
// with `PATCH /workspace { options }` is read by the next turn (`TurnContextService`), with no restart and no second query.
//   delayNotice       off (default) / on — client row 45, PV-03 D1
//   suggestionCount   per_order (default) / per_day / per_conversation — client row 86
//   packOffer         per_draft (default) / per_order
//   outOfStockInList  hidden (default) / mentioned
//   shippedWhen       picked_up: what `lookup_order` tells of an order that waits for its pickup
import { RoutingService } from '../../src/modules/ai/routing.service';
import { asOwner, type Actor } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { createProduct } from '../support/m2';
import { connectedPage, forbidNetwork, newSender, receive } from '../support/m3';
import { answer, closeOutbox, fakeAi, linkedAgent, outMessages, runsOf, textRoute } from '../support/m4';
import { db, seedFees } from '../support/m5';

let app: TestApp;
let net: ReturnType<typeof forbidNetwork>;
type P = { id: string };
type Shop = { owner: Actor; page: Awaited<ReturnType<typeof connectedPage>> };
const shop = async (agent: Record<string, unknown> = {}): Promise<Shop> => {
  const owner = await asOwner(app);
  await seedFees(app, owner.workspaceId);
  const page = await connectedPage(owner, app);
  await linkedAgent(owner.workspaceId, [page.id], agent as never);
  return { owner, page };
};
const resetAi = async () => {
  fakeAi(app).reset();
  const route = await textRoute();
  const routing = app.app.get(RoutingService);
  await routing.resetBreaker(route.primaryModelId);
  if (route.fallbackModelId) await routing.resetBreaker(route.fallbackModelId);
};
const plain = (t: string) => t.replace(/[\u00a0\u202f]/g, ' ');
const say = async (s: Shop, sender: string, text: string) => {
  const { conversation } = await receive(app, s.page, sender, { text });
  await answer(app, s.owner.workspaceId, conversation.id);
  const runs = await runsOf(conversation.id);
  const last = runs.at(-1)!;
  const out = await outMessages(conversation.id);
  return { conversationId: conversation.id, run: last, result: last.toolCalls.filter((c) => c.name === 'create_order').at(-1)?.result as any, text: plain(out.filter((m) => m.author === 'ai' && m.type === 'text').at(-1)?.text ?? ''), out };
};
let phones = 0;
/** A phone number no other customer of the run has (the same number twice is the same client: its second order would be a duplicate). */
const newPhone = () => `05551${String(10000 + phones++)}`;
/** The customer gives their details: the model calls create_order (scripted), the server writes the recap. */
const recap = async (s: Shop, sender: string, items: { productId: string; quantity: number }[], o: { phone?: string; text?: (phone: string) => string } = {}) => {
  const phone = o.phone ?? newPhone();
  fakeAi(app).script('reply', { toolCalls: [{ name: 'create_order', args: { clientName: 'Amine Benali', clientPhone: phone, wilayaId: 16, communeName: 'Bab Ezzouar', address: 'Cité des 200 logements, Bt 4', items, customerConfirmed: false } }] }, { reply: '', intent: 'SALE' });
  const t = await say(s, sender, (o.text ?? ((n) => `Je commande, Amine Benali, ${n}, Bab Ezzouar, Cité des 200 logements Bt 4`))(phone));
  await resetAi();
  return t;
};
const setOptions = (s: Shop, options: Record<string, string>) => s.owner.patch('/workspace', { options }).expect(200);
const ordersOf = (s: Shop) => db.order.findMany({ where: { workspaceId: s.owner.workspaceId }, include: { items: true }, orderBy: { createdAt: 'asc' } });
/** A sentence that says the delivery may take longer (the expression of the workflow cases AIS-001 … AIS-012). */
const LONGER = /plus\s+de\s+temps|plus\s+longue?|retard|longer|(?<![a-z])delay(?![a-z])|t3att?[ae]l|يتعطل|تتعطل|تعطل|تأخير|يتأخر|تتأخر|وقتا?\s+أطول/iu;
const delayLines = (text: string) => text.split('\n').filter((l) => LONGER.test(l));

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

describe('shop option delayNotice (client row 45, PV-03 D1)', () => {
  it('default « off »: the recap and the confirmation of a product sold beyond its stock say nothing of a delay; « on »: each says it once; back to « off »: gone again', async () => {
    const s = await shop();
    const veste = (await createProduct(s.owner, { name: 'Veste en jean', price: 3000, stock: 0, sellOutOfStock: true })) as P;
    expect((await s.owner.get('/workspace').expect(200)).body.data.options.delayNotice).toBe('off');

    // default: nothing, and the order is placed like any other
    const first = newSender();
    const r1 = await recap(s, first, [{ productId: veste.id, quantity: 1 }]);
    expect(r1.result.recap.beyondStock).toEqual([{ name: 'Veste en jean', quantity: 1 }]);
    expect(r1.text).toContain('Voici le récapitulatif de votre commande');
    expect(delayLines(r1.text)).toEqual([]);
    const c1 = await say(s, first, 'oui');
    expect(c1.text).toContain('est bien enregistrée');
    expect(c1.text).toContain('Délai de livraison : 2 à 5 jours.');
    expect(delayLines(c1.text)).toEqual([]);
    expect(await ordersOf(s)).toHaveLength(1);

    // « on »: the behaviour of before 21/12 — the next turn reads the saved choice
    await setOptions(s, { delayNotice: 'on' });
    const second = newSender();
    const r2 = await recap(s, second, [{ productId: veste.id, quantity: 1 }]);
    expect(delayLines(r2.text)).toEqual(['La commande peut prendre un peu plus de temps à être livrée.']);
    expect(r2.text.split('\n').at(-1)).toContain('Répondez « oui »');
    const c2 = await say(s, second, 'oui');
    expect(c2.text).toContain('est bien enregistrée');
    expect(delayLines(c2.text)).toEqual(['La commande peut prendre un peu plus de temps à être livrée.']);
    // the rest of the reply is the same as with « off »
    const number = (t: string) => t.replace(/CMD-\d+/gu, 'CMD-N');
    expect(number(c2.text.split('\n').filter((l) => !LONGER.test(l)).join('\n'))).toBe(number(c1.text));
    const phone = (t: string) => t.replace(/0555\d{6}/gu, '0555');
    expect(phone(r2.text.split('\n').filter((l) => !LONGER.test(l)).join('\n'))).toBe(phone(r1.text));

    // darija in Arabic letters, « on »: « الطلبية يمكن تتعطل شوية في التوصيل. »
    const third = newSender();
    const r3 = await recap(s, third, [{ productId: veste.id, quantity: 1 }], { text: (n) => `السلام عليكم خويا، نحب نطلب. أمين بن علي، ${n}، الجزائر، باب الزوار، حي 200 مسكن عمارة 4` });
    expect(r3.text).toContain('هذا ملخص الطلبية:');
    expect(delayLines(r3.text)).toEqual(['الطلبية يمكن تتعطل شوية في التوصيل.']);

    // back to « off »: the same shop, the next recap says nothing again
    await setOptions(s, { delayNotice: 'off' });
    const r4 = await recap(s, newSender(), [{ productId: veste.id, quantity: 1 }]);
    expect(delayLines(r4.text)).toEqual([]);
    expect(await ordersOf(s)).toHaveLength(2);
  });

  it('another shop keeps its own choice (tenancy): « on » in one shop changes nothing in the other', async () => {
    const a = await shop();
    const b = await shop();
    await setOptions(a, { delayNotice: 'on' });
    const va = (await createProduct(a.owner, { name: 'Veste en jean', price: 3000, stock: 0, sellOutOfStock: true })) as P;
    const vb = (await createProduct(b.owner, { name: 'Veste en jean', price: 3000, stock: 0, sellOutOfStock: true })) as P;
    expect(delayLines((await recap(a, newSender(), [{ productId: va.id, quantity: 1 }])).text)).toHaveLength(1);
    expect(delayLines((await recap(b, newSender(), [{ productId: vb.id, quantity: 1 }])).text)).toEqual([]);
  });
});

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const product = (s: Shop, name: string, price: number, over: Record<string, unknown> = {}) => createProduct(s.owner, { name, price, stock: 20, ...over }) as Promise<P>;
/** The suggestions the customer already received in this conversation, `agoMs` ago. */
const shownBefore = async (conversationId: string, ruleIds: string[], agoMs: number) => {
  for (const recommendationId of ruleIds) await db.recommendationEvent.create({ data: { recommendationId, conversationId, kind: 'impression', at: new Date(Date.now() - agoMs) } });
};
/** Moves the conversation's orders and tool calls back, as if `ms` had passed. */
const age = async (conversationId: string, ms: number) => {
  await db.$executeRaw`UPDATE "AiToolCall" SET "executedAt" = "executedAt" - (${ms} * interval '1 millisecond') WHERE "executedAt" IS NOT NULL AND "aiRunId" IN (SELECT "id" FROM "AiRun" WHERE "conversationId" = ${conversationId}::uuid)`;
  await db.$executeRaw`UPDATE "Order" SET "createdAt" = "createdAt" - (${ms} * interval '1 millisecond'), "orderedAt" = "orderedAt" - (${ms} * interval '1 millisecond') WHERE "conversationId" = ${conversationId}::uuid`;
  await db.$executeRaw`UPDATE "RecommendationEvent" SET "at" = "at" - (${ms} * interval '1 millisecond') WHERE "conversationId" = ${conversationId}::uuid`;
};

describe('shop option suggestionCount (client row 86)', () => {
  /** A robe with four complementary products, best score first. */
  const suggestionShop = async () => {
    const s = await shop();
    const robe = await product(s, 'Robe satin bordeaux', 4500);
    const rules: { id: string; productId: string }[] = [];
    for (const [i, name] of ['Sac cuir noir', 'Foulard soie', 'Bracelet argent', 'Ceinture tressée'].entries()) {
      const p = await product(s, name, 1000 + i);
      const rule = (await s.owner.post('/recommendations', { productId: robe.id, recommendedId: p.id, type: 'cross_sell', score: 90 - i }).expect(201)).body.data as P;
      rules.push({ id: rule.id, productId: p.id });
    }
    return { s, robe, rules };
  };
  const order = async (s: Shop, sender: string, robe: P, quantity: number) => {
    await recap(s, sender, [{ productId: robe.id, quantity }], { phone: `0666${String(100000 + phones++)}` });
    const t = await say(s, sender, 'oui');
    expect(t.text).toContain('est bien enregistrée');
    return { ...t, suggest: (t.result.suggest ?? null) as { id: string; name: string } | null };
  };

  it('default per_order: 3 suggestions received before an earlier order no longer count; per_conversation: nothing is suggested any more', async () => {
    const { s, robe, rules } = await suggestionShop();
    expect((await s.owner.get('/workspace').expect(200)).body.data.options.suggestionCount).toBe('per_order');
    const sender = newSender();
    const first = await order(s, sender, robe, 1);
    expect(first.suggest?.name).toBe('Sac cuir noir');
    await age(first.conversationId, 10 * DAY);
    await shownBefore(first.conversationId, rules.slice(0, 3).map((r) => r.id), 11 * DAY);
    const second = await order(s, sender, robe, 2);
    expect(second.suggest?.name).toBe('Sac cuir noir');
    expect(second.text).toContain('Sac cuir noir');

    await setOptions(s, { suggestionCount: 'per_conversation' });
    await age(first.conversationId, 10 * DAY);
    expect((await order(s, sender, robe, 3)).suggest).toBeNull();
  });

  it('per_order: what was suggested while this order was being taken is not offered again with its confirmation, and 3 are a maximum', async () => {
    const { s, robe, rules } = await suggestionShop();
    const a = newSender();
    const one = await recap(s, a, [{ productId: robe.id, quantity: 1 }]);
    await shownBefore(one.conversationId, [rules[0]!.id], MIN);
    expect((await say(s, a, 'oui')).result.suggest.name).toBe('Foulard soie');
    const b = newSender();
    const two = await recap(s, b, [{ productId: robe.id, quantity: 1 }]);
    await shownBefore(two.conversationId, rules.slice(0, 3).map((r) => r.id), MIN);
    expect((await say(s, b, 'oui')).result.suggest).toBeUndefined();
  });

  it('per_day: the suggestions of two days ago no longer count, those of today do — with or without an order', async () => {
    const { s, robe, rules } = await suggestionShop();
    await setOptions(s, { suggestionCount: 'per_day' });
    const a = newSender();
    const old = await recap(s, a, [{ productId: robe.id, quantity: 1 }]);
    await shownBefore(old.conversationId, rules.slice(0, 3).map((r) => r.id), 2 * DAY);
    expect((await say(s, a, 'oui')).result.suggest.name).toBe('Sac cuir noir');
    // three more today: the next order of the same day gets none, though it is another order
    await shownBefore(old.conversationId, rules.slice(0, 3).map((r) => r.id), 60 * MIN);
    expect((await order(s, a, robe, 2)).suggest).toBeNull();
  });
});

describe('shop option packOffer', () => {
  const packShop = async () => {
    const s = await shop();
    const robe = await product(s, 'Robe satin bordeaux', 4500);
    const ceinture = await product(s, 'Ceinture dorée', 1500);
    await s.owner.post('/recommendations', { productId: robe.id, recommendedId: ceinture.id, type: 'bundle', discount: 300 }).expect(201);
    return { s, robe };
  };
  it('per_draft (default): offered again once the recap is 2 h old; per_order: not before the customer has ordered, then again', async () => {
    const { s, robe } = await packShop();
    const a = newSender();
    const items = (quantity: number) => [{ productId: robe.id, quantity }];
    const r1 = await recap(s, a, items(1));
    expect(r1.result.recap.packOffer?.name).toBe('Ceinture dorée');
    await age(r1.conversationId, 125 * MIN);
    expect((await recap(s, a, items(1))).result.recap.packOffer?.name).toBe('Ceinture dorée');

    await setOptions(s, { packOffer: 'per_order' });
    const b = newSender();
    const p1 = await recap(s, b, items(1));
    expect(p1.result.recap.packOffer?.name).toBe('Ceinture dorée');
    await age(p1.conversationId, 3 * DAY);
    expect((await recap(s, b, items(1))).result.recap.packOffer).toBeUndefined();
    expect((await say(s, b, 'oui')).text).toContain('est bien enregistrée');
    await age(p1.conversationId, MIN);
    expect((await recap(s, b, items(2))).result.recap.packOffer?.name).toBe('Ceinture dorée');
  });
});

describe('shop option outOfStockInList', () => {
  it('hidden (default): the list names the orderable products only; mentioned: the out-of-stock one follows, marked, with no card — and still cannot be ordered', async () => {
    const s = await shop();
    const robe = await product(s, 'Robe satin bordeaux', 4500);
    const foulard = await product(s, 'Foulard soie', 900);
    const sac = await product(s, 'Sac cuir noir', 6200, { stock: 0 });
    const list = async () => {
      fakeAi(app).script('reply', { reply: 'On a la Robe satin bordeaux à 4 500 DA et le Foulard soie à 900 DA. Lequel vous plaît ?', intent: 'QUESTION', productCards: [robe.id, foulard.id] });
      const t = await say(s, newSender(), 'quels produits vous avez ?');
      await resetAi();
      return t;
    };
    expect((await list()).text).toBe('On a la Robe satin bordeaux à 4 500 DA et le Foulard soie à 900 DA. Lequel vous plaît ?');
    await setOptions(s, { outOfStockInList: 'mentioned' });
    const t = await list();
    expect(t.text).toBe('On a la Robe satin bordeaux à 4 500 DA et le Foulard soie à 900 DA. En rupture de stock pour le moment : Sac cuir noir à 6 200 DA. Lequel vous plaît ?');
    expect(JSON.stringify(t.out.filter((m) => m.type === 'product_cards').map((m) => m.payload))).not.toContain(sac.id);
    const refused = await recap(s, newSender(), [{ productId: sac.id, quantity: 1 }]);
    expect(refused.result.ok).toBe(false);
    expect(refused.result.recapToShow).toBeUndefined();
    expect(await ordersOf(s)).toHaveLength(0);
  });
});

describe('lookup_order while the parcel waits for its pickup (shop option shippedWhen: picked_up)', () => {
  it('an order « En préparation » with its parcel created is told as being prepared, with no courier, number nor link; once « Expédiée », with them', async () => {
    const s = await shop();
    const robe = await product(s, 'Robe satin bordeaux', 4500);
    const sender = newSender();
    await recap(s, sender, [{ productId: robe.id, quantity: 1 }]);
    await say(s, sender, 'oui');
    const o = (await ordersOf(s))[0]!;
    await db.order.update({ where: { id: o.id }, data: { status: 'preparing', deliveryStatus: 'sent' } });
    await db.shipment.create({ data: { workspaceId: s.owner.workspaceId, orderId: o.id, provider: 'zrexpress', status: 'sent', trackingNumber: 'ZR-901', publicTrackingToken: `tok-${o.id}`, codAmount: o.total } });
    const ask = async () => {
      fakeAi(app).script('reply', { toolCalls: [{ name: 'lookup_order', args: {} }] }, { reply: `Votre commande ${o.number} est en cours.`, intent: 'ORDER_STATUS' });
      const t = await say(s, sender, 'où est ma commande ?');
      await resetAi();
      return (t.run.toolCalls.find((c) => c.name === 'lookup_order')!.result as { orders: Record<string, unknown>[] }).orders[0]!;
    };
    expect(await ask()).toMatchObject({ number: o.number, status: 'preparing', deliveryStatus: 'not_sent', courier: null, trackingNumber: null, trackingUrl: null, lastEvent: null, changeable: false });
    await db.order.update({ where: { id: o.id }, data: { status: 'shipped' } });
    expect(await ask()).toMatchObject({ status: 'shipped', deliveryStatus: 'sent', trackingNumber: 'ZR-901', trackingUrl: expect.stringContaining(`tok-${o.id}`) });
  });
});
