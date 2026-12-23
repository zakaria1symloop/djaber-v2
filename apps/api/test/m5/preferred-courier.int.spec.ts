// PV-DJABER-03 D6 / D9 / D7 (owner decisions 22/12/2026):
//   D6  the AI asks the customer which delivery company they prefer — once, without insisting; the team records or changes it on the
//       confirmation call and on the order page. Information only: it never picks the company the parcel is sent with.
//   D9  by delivery mode (shop option `courierQuestion`): asked for a delivery to an office; a home delivery takes the cheapest company.
//   D7  the customer reads the « Nom affiché » of the courier account wherever a company is named to them.
import { RoutingService } from '../../src/modules/ai/routing.service';
import { anonymous, asMember, asOperator, asOwner, type Actor } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { createProduct, drain } from '../support/m2';
import { connectedPage, forbidNetwork, newSender, receive, reply, work } from '../support/m3';
import { answer, closeOutbox, fakeAi, linkedAgent, outMessages, runsOf, textRoute } from '../support/m4';
import { db, newOrder, seedFees, status } from '../support/m5';
import { addCourier, send } from '../support/m6';

let app: TestApp;
let net: ReturnType<typeof forbidNetwork>;
type Courier = { id: string; displayName: string };
type Shop = { owner: Actor; page: Awaited<ReturnType<typeof connectedPage>>; robe: { id: string }; zr: Courier; yal: Courier };
/** A shop with an agent on its page and two delivery companies: « ZR Express » (the default, created first) and « Yalidine ». */
const shop = async (over: { couriers?: 1 | 2; option?: 'office' | 'off' | 'always' } = {}): Promise<Shop> => {
  const owner = await asOwner(app);
  await seedFees(app, owner.workspaceId);
  const page = await connectedPage(owner, app);
  await linkedAgent(owner.workspaceId, [page.id]);
  const robe = (await createProduct(owner, { name: 'Robe satin bordeaux', price: 4500, stock: 20 })) as { id: string };
  const zr = (await addCourier(owner, 'zrexpress')) as Courier;
  const yal = over.couriers === 1 ? zr : ((await addCourier(owner, 'yalidine')) as Courier);
  if (over.option) await owner.patch('/workspace', { options: { courierQuestion: over.option } }).expect(200);
  return { owner, page, robe, zr, yal };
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
const recap = async (s: Shop, sender: string, over: Record<string, unknown> = {}) => {
  const args = { clientName: 'Amine Benali', clientPhone: '0555123456', wilayaId: 16, communeName: 'Bab Ezzouar', isStopdesk: true, items: [{ productId: s.robe.id, quantity: 1 }], customerConfirmed: false, ...over };
  fakeAi(app).script('reply', { toolCalls: [{ name: 'create_order', args }] }, { reply: '', intent: 'SALE' });
  // the customer's own words carry the name, the phone, the place and the delivery mode (the registry reads them)
  const t = await say(s, sender, `Je commande la robe, ${args.clientName}, ${args.clientPhone}, ${args.communeName}, ${args.isStopdesk ? 'livraison au bureau' : (args as { address?: string }).address}`);
  await resetAi();
  return t;
};
const HOME = { isStopdesk: false, address: 'Cité des 200 logements, Bt 4' };
const ordersOf = (s: Shop) => db.order.findMany({ where: { workspaceId: s.owner.workspaceId }, orderBy: { createdAt: 'asc' } });
const plain = (t: string) => t.replace(/[\u00a0\u202f]/g, ' ');
const QUESTION = '🚚 Société de livraison : ZR Express ou Yalidine ? Écrivez son nom si vous en préférez une, sinon nous choisissons pour vous.';
const reload = async (actor: Actor, id: string) => (await actor.get(`/orders/${id}`).expect(200)).body.data as Record<string, any>;
const prices = (courierAccountId: string, homePrice: number | null, stopdeskPrice: number | null, wilayaId = 16) =>
  db.courierRateCache.upsert({ where: { courierAccountId_wilayaId: { courierAccountId, wilayaId } }, create: { courierAccountId, wilayaId, homePrice, stopdeskPrice }, update: { homePrice, stopdeskPrice } });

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

describe('AT-ORD-33 D6 the team records the delivery company the customer prefers (PATCH /orders/:id, POST /orders/:id/calls)', () => {
  it('PATCH sets, changes and clears it (« merchant »), with its history line; an operator may; nothing else of the order moves', async () => {
    const s = await shop();
    const { order } = await newOrder(s.owner);
    expect(order.preferredCourier).toBeNull();
    const set = (await s.owner.patch(`/orders/${order.id}`, { version: order.version, preferredCourierId: s.yal.id }).expect(200)).body.data;
    expect(set.preferredCourier).toEqual({ id: s.yal.id, displayName: 'Yalidine', by: 'merchant' });
    expect(set).toMatchObject({ status: 'new', total: order.total, deliveryFee: order.deliveryFee });
    expect(set.history.filter((h: any) => h.field === 'preferredCourier')).toEqual([expect.objectContaining({ from: null, to: 'Yalidine', actor: expect.objectContaining({ type: 'user' }) })]);
    // the same company again changes nothing (no second line)
    const same = (await s.owner.patch(`/orders/${order.id}`, { version: set.version, preferredCourierId: s.yal.id }).expect(200)).body.data;
    expect(same.history.filter((h: any) => h.field === 'preferredCourier')).toHaveLength(1);
    const op = await asOperator(app, s.owner.workspaceId);
    const changed = (await op.patch(`/orders/${order.id}`, { version: same.version, preferredCourierId: s.zr.id }).expect(200)).body.data;
    expect(changed.preferredCourier).toEqual({ id: s.zr.id, displayName: 'ZR Express', by: 'merchant' });
    const cleared = (await op.patch(`/orders/${order.id}`, { version: changed.version, preferredCourierId: null }).expect(200)).body.data;
    expect(cleared.preferredCourier).toBeNull();
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ preferredCourierId: null, preferredCourierBy: null });
    expect(cleared.history.filter((h: any) => h.field === 'preferredCourier').map((h: any) => [h.from, h.to])).toEqual(expect.arrayContaining([[null, 'Yalidine'], ['Yalidine', 'ZR Express'], ['ZR Express', '']]));
    // a patch that does not name it leaves it as it is
    await op.patch(`/orders/${order.id}`, { version: cleared.version, preferredCourierId: s.yal.id }).expect(200);
    const noted = (await op.patch(`/orders/${order.id}`, { version: cleared.version + 1, notes: 'rappeler après 17 h' }).expect(200)).body.data;
    expect(noted.preferredCourier).toMatchObject({ id: s.yal.id, by: 'merchant' });
  });

  it('PATCH 422: not an id, an unknown company, a company of another shop, a switched-off account; a stale version ⇒ 409', async () => {
    const s = await shop();
    const stranger = await shop();
    const { order } = await newOrder(s.owner);
    const patch = (preferredCourierId: unknown) => s.owner.patch(`/orders/${order.id}`, { version: order.version, preferredCourierId });
    expect((await patch('yalidine').expect(422)).body.error).toMatchObject({ code: 'VALIDATION_ERROR', fields: { preferredCourierId: 'validation.id' } });
    for (const id of ['018f3a4e-7c11-7000-8000-000000000001', stranger.yal.id]) expect((await patch(id).expect(422)).body.error).toMatchObject({ code: 'VALIDATION_ERROR', fields: { preferredCourierId: 'validation.invalid' } });
    await s.owner.patch(`/delivery/couriers/${s.yal.id}`, { isActive: false }).expect(200);
    expect((await patch(s.yal.id).expect(422)).body.error.fields).toEqual({ preferredCourierId: 'validation.invalid' });
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ preferredCourierId: null, preferredCourierBy: null, version: order.version });
    expect(await db.orderStatusHistory.count({ where: { orderId: order.id, field: 'preferredCourier' } })).toBe(0);
    await s.owner.patch(`/orders/${order.id}`, { version: order.version + 7, preferredCourierId: s.zr.id }).expect(409);
  });

  it('PATCH 403 for a member who may only read; 404 for the order of another shop', async () => {
    const s = await shop();
    const other = await shop();
    const { order } = await newOrder(s.owner);
    const reader = await asMember(app, s.owner.workspaceId, 'operator', { readOnly: true });
    await reader.get(`/orders/${order.id}`).expect(200);
    expect((await reader.patch(`/orders/${order.id}`, { version: order.version, preferredCourierId: s.yal.id }).expect(403)).body.error.code).toMatch(/FORBIDDEN|READ_ONLY_MEMBER/);
    expect((await other.owner.patch(`/orders/${order.id}`, { version: order.version, preferredCourierId: other.yal.id }).expect(404)).body.error.code).toBe('NOT_FOUND');
    expect((await reload(s.owner, order.id)).preferredCourier).toBeNull();
  });

  it('the confirmation call records it with the call; absent = unchanged, null = cleared; a refused company logs no call', async () => {
    const s = await shop();
    const { order } = await newOrder(s.owner);
    const missed = (await s.owner.post(`/orders/${order.id}/calls`, { result: 'no_answer', preferredCourierId: s.zr.id }).expect(200)).body.data;
    expect(missed).toMatchObject({ status: 'new', callAttempts: 1, preferredCourier: { id: s.zr.id, displayName: 'ZR Express', by: 'merchant' } });
    const confirmed = (await s.owner.post(`/orders/${order.id}/calls`, { result: 'picked_up', preferredCourierId: s.yal.id }).expect(200)).body.data;
    expect(confirmed).toMatchObject({ status: 'confirmed', callAttempts: 2, preferredCourier: { id: s.yal.id, displayName: 'Yalidine', by: 'merchant' } });
    expect(confirmed.history.filter((h: any) => h.field === 'preferredCourier').map((h: any) => [h.from, h.to])).toEqual(expect.arrayContaining([[null, 'ZR Express'], ['ZR Express', 'Yalidine']]));
    // a later call that does not name it keeps it; null clears it
    expect((await s.owner.post(`/orders/${order.id}/calls`, { result: 'busy' }).expect(200)).body.data.preferredCourier).toMatchObject({ id: s.yal.id });
    expect((await s.owner.post(`/orders/${order.id}/calls`, { result: 'busy', preferredCourierId: null }).expect(200)).body.data.preferredCourier).toBeNull();
    // 422: nothing of the call is written
    const calls = await db.orderCall.count({ where: { orderId: order.id } });
    expect((await s.owner.post(`/orders/${order.id}/calls`, { result: 'busy', preferredCourierId: '018f3a4e-7c11-7000-8000-000000000001' }).expect(422)).body.error.fields).toEqual({ preferredCourierId: 'validation.invalid' });
    expect((await s.owner.post(`/orders/${order.id}/calls`, { result: 'busy', preferredCourierId: 'x' }).expect(422)).body.error.fields).toEqual({ preferredCourierId: 'validation.id' });
    expect(await db.orderCall.count({ where: { orderId: order.id } })).toBe(calls);
  });

  it('calls: 403 for a member who may only read, 404 for the order of another shop; a call on a closed order changes nothing', async () => {
    const s = await shop();
    const other = await shop();
    const { order } = await newOrder(s.owner);
    const reader = await asMember(app, s.owner.workspaceId, 'operator', { readOnly: true });
    expect((await reader.post(`/orders/${order.id}/calls`, { result: 'picked_up', preferredCourierId: s.yal.id }).expect(403)).body.error.code).toMatch(/FORBIDDEN|READ_ONLY_MEMBER/);
    expect((await other.owner.post(`/orders/${order.id}/calls`, { result: 'picked_up', preferredCourierId: other.yal.id }).expect(404)).body.error.code).toBe('NOT_FOUND');
    expect(await db.orderCall.count({ where: { orderId: order.id } })).toBe(0);
    const confirmed = (await status(s.owner, order, 'confirmed').expect(200)).body.data;
    await s.owner.post(`/orders/${order.id}/ship-manual`, { version: confirmed.version }).expect(200);
    const late = await s.owner.post(`/orders/${order.id}/calls`, { result: 'rejected', preferredCourierId: s.yal.id }).expect(200);
    expect(late.body.meta.warnings).toEqual([expect.objectContaining({ code: 'ORDER_CALL_ON_TERMINAL' })]);
    expect(late.body.data.preferredCourier).toBeNull();
  });

  it('information only: « Envoyer au transporteur » still takes the shop’s default company, whatever the customer prefers', async () => {
    const s = await shop();
    const { order } = await newOrder(s.owner, { status: 'confirmed' });
    const wished = (await s.owner.patch(`/orders/${order.id}`, { version: order.version, preferredCourierId: s.yal.id }).expect(200)).body.data;
    const sent = await send(s.owner, wished).expect(202);
    await drain(app, s.owner.workspaceId);
    expect(await db.shipment.findUniqueOrThrow({ where: { id: sent.body.data.id } })).toMatchObject({ courierAccountId: s.zr.id, provider: 'zrexpress' });
    expect((await reload(s.owner, order.id)).preferredCourier).toMatchObject({ id: s.yal.id, by: 'merchant' });
  });
});

describe('AT-AI-34 / AT-AI-35 D6 / D9 the AI asks once, never insists, and records the customer’s own answer', () => {
  it('delivery to an office (default option): the recap asks, « Yalidine » is noted with no model call, « oui » places the order with the customer’s choice', async () => {
    const s = await shop();
    const sender = newSender();
    const t = await recap(s, sender);
    expect(t.result.recap.courierChoice).toEqual([{ id: s.zr.id, name: 'ZR Express' }, { id: s.yal.id, name: 'Yalidine' }]);
    const lines = plain(t.text).split('\n');
    expect(lines.at(-2)).toBe(QUESTION);
    expect(lines.at(-1)).toContain('Répondez « oui »');
    const noted = await say(s, sender, 'Yalidine svp');
    expect(plain(noted.text).split('\n')[0]).toBe('C’est noté : vous préférez Yalidine pour la livraison.');
    expect(noted.text).toContain('Répondez « oui »');
    expect(noted.run.inputTokens).toBe(0);
    expect(await ordersOf(s)).toHaveLength(0);
    const done = await say(s, sender, 'oui');
    expect(done.run.inputTokens).toBe(0);
    const [order, ...more] = await ordersOf(s);
    expect(more).toHaveLength(0);
    expect(order).toMatchObject({ source: 'ai', isStopdesk: true, preferredCourierId: s.yal.id, preferredCourierBy: 'customer' });
    expect((await reload(s.owner, order!.id)).preferredCourier).toEqual({ id: s.yal.id, displayName: 'Yalidine', by: 'customer' });
  });

  it('« oui avec Yalidine » is the yes and the answer at once; a plain « oui » records nothing — the shop chooses', async () => {
    const s = await shop();
    const first = newSender();
    await recap(s, first);
    const both = await say(s, first, 'oui avec Yalidine');
    expect(both.run.inputTokens).toBe(0);
    const second = newSender();
    await recap(s, second, { clientName: 'Karim Haddad', clientPhone: '0770112233' });
    await say(s, second, 'oui');
    const third = newSender();
    await recap(s, third, { clientName: 'Samira Saadi', clientPhone: '0661445566' });
    // « any »: the model answers (no company to note), then the yes it relays places the order with nothing recorded
    fakeAi(app).script('reply', { reply: 'D’accord, nous choisirons pour vous. Répondez « oui » pour confirmer.', intent: 'SALE' });
    const any = await say(s, third, 'n’importe laquelle');
    expect(any.text).not.toContain('C’est noté');
    await resetAi();
    fakeAi(app).script('reply', { toolCalls: [{ name: 'create_order', args: { clientName: 'Samira Saadi', clientPhone: '0661445566', wilayaId: 16, communeName: 'Bab Ezzouar', isStopdesk: true, items: [{ productId: s.robe.id, quantity: 1 }], customerConfirmed: true } }] }, { reply: '', intent: 'SALE' });
    await say(s, third, 'oui');
    expect((await ordersOf(s)).map((o) => [o.clientPhone.slice(-9), o.preferredCourierId, o.preferredCourierBy])).toEqual([
      ['555123456', s.yal.id, 'customer'],
      ['770112233', null, null],
      ['661445566', null, null],
    ]);
  });

  it('never insists: the question is asked once per order — a changed order gets its recap without it, and a name the shop does not have is not asked again', async () => {
    const s = await shop();
    const sender = newSender();
    expect((await recap(s, sender)).text).toContain('🚚');
    // the customer changes the quantity: a new recap, without the question
    const changed = await recap(s, sender, { items: [{ productId: s.robe.id, quantity: 2 }] });
    expect(changed.result.error.code).toBe('CONFIRMATION_REQUIRED');
    expect(changed.result.recap.courierChoice).toBeUndefined();
    expect(changed.text).not.toContain('🚚');
    // an unknown company is no answer: nothing is noted by the server (the model answers), nothing is recorded
    fakeAi(app).script('reply', { reply: 'Nous ne travaillons pas avec cette société.', intent: 'SALE' });
    const unknown = await say(s, sender, 'Maystro');
    expect(unknown.text).not.toContain('🚚');
    expect(unknown.text).not.toContain('C’est noté');
    await resetAi();
    // the earlier question still stands: a company named later is recorded with the order
    await say(s, sender, 'ZR Express');
    fakeAi(app).script('reply', { toolCalls: [{ name: 'create_order', args: { clientName: 'Amine Benali', clientPhone: '0555123456', wilayaId: 16, communeName: 'Bab Ezzouar', isStopdesk: true, items: [{ productId: s.robe.id, quantity: 2 }], customerConfirmed: true } }] }, { reply: '', intent: 'SALE' });
    await say(s, sender, 'oui');
    expect((await ordersOf(s)).map((o) => [o.preferredCourierId, o.preferredCourierBy])).toEqual([[s.zr.id, 'customer']]);
  });

  it('AT-AI-35 D9 home delivery under « office »: no question; the cheapest company of the couriers’ own prices is recorded — nothing while a price list is unknown', async () => {
    const s = await shop();
    // no price list in the cache yet: nothing is recorded
    const unknown = newSender();
    const t = await recap(s, unknown, HOME);
    expect(t.result.recap.courierChoice).toBeUndefined();
    expect(t.text).not.toContain('🚚');
    await say(s, unknown, 'oui');
    // both couriers' prices for Alger are known: Yalidine is cheaper at home
    await prices(s.zr.id, 700, 350);
    await prices(s.yal.id, 550, 400);
    const known = newSender();
    await recap(s, known, { ...HOME, clientName: 'Karim Haddad', clientPhone: '0770112233' });
    await say(s, known, 'oui');
    // one of the two is unknown for another wilaya (Oran): nothing
    await prices(s.zr.id, 800, 450, 31);
    const partial = newSender();
    await recap(s, partial, { ...HOME, wilayaId: 31, communeName: 'Bir El Djir', clientName: 'Samira Saadi', clientPhone: '0661445566' });
    await say(s, partial, 'oui');
    expect((await ordersOf(s)).map((o) => [o.wilayaId, o.isStopdesk, o.preferredCourierId, o.preferredCourierBy])).toEqual([
      [16, false, null, null],
      [16, false, s.yal.id, 'cheapest'],
      [31, false, null, null],
    ]);
    expect((await reload(s.owner, (await ordersOf(s))[1]!.id)).preferredCourier).toEqual({ id: s.yal.id, displayName: 'Yalidine', by: 'cheapest' });
  });

  it('the shop option: « off » never asks and records nothing; « always » asks for a home delivery too (no cheapest); one company ⇒ no question', async () => {
    const off = await shop({ option: 'off' });
    await prices(off.zr.id, 700, 350);
    await prices(off.yal.id, 550, 400);
    for (const over of [{}, HOME]) {
      const sender = newSender();
      const t = await recap(off, sender, { ...over, clientPhone: over === HOME ? '0770112233' : '0555123456' });
      expect(t.result.recap.courierChoice).toBeUndefined();
      await say(off, sender, 'oui');
    }
    expect((await ordersOf(off)).map((o) => [o.preferredCourierId, o.preferredCourierBy])).toEqual([[null, null], [null, null]]);

    const always = await shop({ option: 'always' });
    await prices(always.zr.id, 700, 350);
    await prices(always.yal.id, 550, 400);
    const home = newSender();
    expect(plain((await recap(always, home, HOME)).text).split('\n').at(-2)).toBe(QUESTION);
    await say(always, home, 'oui');
    const named = newSender();
    await recap(always, named, { ...HOME, clientName: 'Karim Haddad', clientPhone: '0770112233' });
    await say(always, named, 'oui, ZR Express');
    expect((await ordersOf(always)).map((o) => [o.preferredCourierId, o.preferredCourierBy])).toEqual([[null, null], [always.zr.id, 'customer']]);

    const one = await shop({ couriers: 1 });
    const t = await recap(one, newSender());
    expect(t.result.recap.courierChoice).toBeUndefined();
    expect(t.text).not.toContain('🚚');
  });
});

describe('AT-DLV-15 D7 the customer reads the « Nom affiché » of the courier account', () => {
  it('the « en route » message, the inbox template, the AI’s order lookup and the public tracking page all name it; the question of the recap too', async () => {
    const s = await shop();
    // the shop shows its ZR Express account under the name its customers know
    await s.owner.patch(`/delivery/couriers/${s.zr.id}`, { displayName: 'Rapide Colis' }).expect(200);
    const sender = newSender();
    const t = await recap(s, sender);
    expect(plain(t.text)).toContain('🚚 Société de livraison : Rapide Colis ou Yalidine ?');
    await say(s, sender, 'oui');
    const [order] = await ordersOf(s);
    const view = await reload(s.owner, order!.id);
    const confirmed = (await status(s.owner, view, 'confirmed').expect(200)).body.data;
    const sent = await send(s.owner, confirmed).expect(202);
    await drain(app, s.owner.workspaceId);
    const parcel = await db.shipment.findUniqueOrThrow({ where: { id: sent.body.data.id } });
    // the automatic message when the parcel leaves
    const shipped = await db.message.findFirstOrThrow({ where: { conversationId: t.conversationId, author: 'system', text: { contains: 'en route' } } });
    expect(shipped.text).toContain('(Rapide Colis)');
    expect(shipped.text).not.toContain('ZR Express');
    // what the agent is told when the customer asks where the order is
    await resetAi();
    fakeAi(app).script('reply', { toolCalls: [{ name: 'lookup_order', args: { orderNumber: order!.number } }] }, { reply: 'Votre commande est en route avec Rapide Colis.', intent: 'OTHER' });
    const where = await say(s, sender, `où est ma commande ${order!.number} ?`);
    const looked = where.run.toolCalls.find((c) => c.name === 'lookup_order')!.result as any;
    expect(looked.orders[0]).toMatchObject({ number: order!.number, courier: 'Rapide Colis', trackingNumber: parcel.trackingNumber });
    expect(JSON.stringify(looked)).not.toContain('ZR Express');
    // the inbox template « commande expédiée » (its `{courier}` variable) — last: a reply of the team pauses the AI on the conversation
    const tpl = await reply(s.owner, t.conversationId, { templateKey: 'orderShipped' }).expect(201);
    expect(tpl.body.data.text).toContain(`suivi ${parcel.trackingNumber} (Rapide Colis)`);
    await work(app, [s.owner.workspaceId]);
    // the public tracking page
    expect((await anonymous(app).get(`/track/${parcel.publicTrackingToken}`).expect(200)).body.data.courier).toBe('Rapide Colis');
    // the merchant's own screens keep what they showed
    expect((await reload(s.owner, order!.id)).shipment).toMatchObject({ provider: 'zrexpress' });
  });
});
