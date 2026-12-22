// Client row 94 (17/12) — workflow AIC-010 / 012 / 013 / 035 / 036 / 038, end to end through the reply job and the fake Meta adapter:
//  - a product that cannot be ordered now (no free unit left, not sold beyond its stock) gets neither its card nor its photos, on
//    Messenger and in the test chat, and the customer is told it is not available;
//  - the text of a reply is sent before its cards, and the welcome message before that text (`payload.waitFor`).
import { RoutingService } from '../../src/modules/ai/routing.service';
import { asOwner, type Actor } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { createProduct, drain, image, upload } from '../support/m2';
import { connectedPage, delivery, fakeMeta, forbidNetwork, newSender, postWebhook, receive, work } from '../support/m3';
import { answer, closeOutbox, db, fakeAi, linkedAgent, outMessages, textRoute } from '../support/m4';
import { orderBody, postOrder, seedFees } from '../support/m5';

let app: TestApp;
let net: ReturnType<typeof forbidNetwork>;
type Shop = { owner: Actor; page: Awaited<ReturnType<typeof connectedPage>>; agent: Awaited<ReturnType<typeof linkedAgent>>; robe: { id: string; name: string }; sac: { id: string; name: string } };

/** « Robe satin bordeaux » (5 in stock) and « Sac cuir noir » at `sacStock`, not sold beyond its stock unless `sellOutOfStock`. */
const shop = async (sac: { stock: number; sellOutOfStock?: boolean } = { stock: 0 }): Promise<Shop> => {
  const owner = await asOwner(app);
  const page = await connectedPage(owner, app);
  const agent = await linkedAgent(owner.workspaceId, [page.id]);
  const robe = await createProduct(owner, { name: 'Robe satin bordeaux', price: 4500, stock: 5 });
  const made = await createProduct(owner, { name: 'Sac cuir noir', price: 6200, stock: sac.stock, ...(sac.sellOutOfStock ? { sellOutOfStock: true } : {}) });
  return { owner, page, agent, robe, sac: made };
};
const resetAi = async () => {
  fakeAi(app).reset();
  const route = await textRoute();
  const routing = app.app.get(RoutingService);
  await routing.resetBreaker(route.primaryModelId);
  if (route.fallbackModelId) await routing.resetBreaker(route.fallbackModelId);
};
const turn = async (s: Shop, sender: string, text: string) => {
  const { conversation } = await receive(app, s.page, sender, { text });
  await answer(app, s.owner.workspaceId, conversation.id);
  return { conversationId: conversation.id, out: await outMessages(conversation.id) };
};
const kinds = (sender: string) => fakeMeta(app).callsOf('send').filter((c) => c.args.recipientId === sender).map((c) => (c.args as any).message.kind as string);
const cardIds = (m: { payload: unknown } | undefined) => ((m?.payload as { cards?: { productId: string }[] } | null)?.cards ?? []).map((c) => c.productId);
const waitFor = (m: { payload: unknown }) => (m.payload as { waitFor?: string[] } | null)?.waitFor ?? [];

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

describe('client row 94 — a product that cannot be ordered now', () => {
  it('AIC-010 / 012 / 013: stock 0, not sold beyond it — its card is not sent, the customer is told; welcome → text → cards, each waiting for the one before', async () => {
    const s = await shop({ stock: 0 });
    const sender = newSender();
    fakeAi(app).script('reply', { reply: 'Voici ce que nous avons : Sac cuir noir — 6200 DA, Robe satin bordeaux — 4500 DA. Voulez-vous commander ?', intent: 'SALE', productCards: [s.sac.id, s.robe.id] });
    // (the customer asks about both: a product they did not ask about is not offered in place of the out-of-stock one — row 94 of 02/12)
    const t = await turn(s, sender, 'vous avez le Sac cuir noir et la Robe satin bordeaux ?');
    expect(t.out.map((m) => [m.author, m.type, m.deliveryStatus])).toEqual([['system', 'text', 'sent'], ['ai', 'text', 'sent'], ['ai', 'product_cards', 'sent']]);
    const [welcome, text, cards] = t.out as [(typeof t.out)[number], (typeof t.out)[number], (typeof t.out)[number]];
    // the card of the product that cannot be ordered is gone; the one of the in-stock product stays
    expect(cardIds(cards)).toEqual([s.robe.id]);
    expect(text.text!.startsWith('Sac cuir noir n’est pas disponible pour le moment.')).toBe(true);
    // the order the customer receives them in is fixed: each message names the ones it follows to Meta
    expect(waitFor(welcome)).toEqual([]);
    expect(waitFor(text)).toEqual([welcome.id]);
    expect(waitFor(cards)).toEqual([welcome.id, text.id]);
    expect(kinds(sender)).toEqual(['text', 'text', 'generic']);
  });

  it('AIC-036: the whole stock is held by an unconfirmed order — no card either; AIC-011: stock 0 sold beyond its stock keeps its card', async () => {
    const reserved = await shop({ stock: 2 });
    await seedFees(app, reserved.owner.workspaceId);
    // the team's order « Nouvelle » of 2 sacs: both units are held, none is free
    await postOrder(reserved.owner, orderBody(reserved.sac.id, { items: [{ productId: reserved.sac.id, quantity: 2 }] })).expect(201);
    fakeAi(app).script('reply', { reply: 'Le Sac cuir noir est à 6200 DA.', intent: 'SALE', productCards: [reserved.sac.id] });
    const held = await turn(reserved, newSender(), 'vous avez le Sac cuir noir ?');
    expect(held.out.some((m) => m.type === 'product_cards')).toBe(false);
    expect(held.out.find((m) => m.author === 'ai' && m.type === 'text')!.text).toContain('Sac cuir noir n’est pas disponible pour le moment.');

    await resetAi();
    const beyond = await shop({ stock: 0, sellOutOfStock: true });
    fakeAi(app).script('reply', { reply: 'Le Sac cuir noir est à 6200 DA.', intent: 'SALE', productCards: [beyond.sac.id] });
    const sold = await turn(beyond, newSender(), 'vous avez le Sac cuir noir ?');
    expect(cardIds(sold.out.find((m) => m.type === 'product_cards'))).toEqual([beyond.sac.id]);
    expect(sold.out.find((m) => m.author === 'ai' && m.type === 'text')!.text).not.toContain('n’est pas disponible');
  });

  it('live 17/12 (4 photos, then « غير متوفر »): « Plus de photos » tapped on its old card, or photos asked for — no gallery, the customer is told', async () => {
    const s = await shop({ stock: 3 });
    for (const n of ['a', 'b']) await upload(s.owner, app, `/products/${s.sac.id}/images`, 'file', [{ buffer: await image(800, 800), name: `${n}.jpg`, type: 'image/jpeg' }]).expect(201);
    await s.owner.post(`/products/${s.sac.id}/submit-changes`, {}).expect(200);
    await drain(app, s.owner.workspaceId);
    const sender = newSender();
    // in stock: the gallery goes out, after its text
    fakeAi(app).script('reply', { object: { reply: 'Voici les photos du Sac cuir noir.', status: 'OK', intent: 'SALE', productCards: [], productPhotos: [s.sac.id], recommendations: [], confidence: 0.9 } });
    const first = await turn(s, sender, 'envoyez-moi les photos du Sac cuir noir');
    const gallery = first.out.find((m) => m.type === 'product_cards')!;
    const said = first.out.find((m) => m.author === 'ai' && m.type === 'text')!;
    expect(gallery.payload).toMatchObject({ gallery: true });
    expect(waitFor(gallery)).toContain(said.id);

    // the last units are sold: the same request and the tap on « Plus de photos » send no picture any more
    await db.product.update({ where: { id: s.sac.id }, data: { stock: 0 } });
    await resetAi();
    fakeAi(app).script('reply', { object: { reply: 'Voici les photos du Sac cuir noir.', status: 'OK', intent: 'SALE', productCards: [s.sac.id], productPhotos: [s.sac.id], recommendations: [], confidence: 0.9 } });
    const before = (await outMessages(first.conversationId)).length;
    const tap = { sender: { id: sender }, recipient: { id: s.page.externalId }, timestamp: Date.now(), postback: { mid: `m_${Math.random().toString(36).slice(2)}`, title: 'Plus de photos', payload: `PHOTOS:${s.sac.id}` } };
    await postWebhook(app, delivery(s.page, [tap])).expect(200);
    await work(app, [s.owner.workspaceId]);
    await answer(app, s.owner.workspaceId, first.conversationId);
    const after = (await outMessages(first.conversationId)).slice(before);
    expect(after.some((m) => m.type === 'product_cards')).toBe(false);
    const reply = after.find((m) => m.author === 'ai' && m.type === 'text')!;
    expect(reply.text).toContain('Sac cuir noir n’est pas disponible pour le moment.');
    expect(reply.text).not.toMatch(/voici les photos/i);
  });

  it('AIC-038: the test chat shows no card and no photo of it either', async () => {
    const s = await shop({ stock: 0 });
    fakeAi(app).script('reply', { object: { reply: 'Voici le Sac cuir noir.', status: 'OK', intent: 'SALE', productCards: [s.sac.id, s.robe.id], productPhotos: [s.sac.id], recommendations: [], confidence: 0.9 } });
    const chat = (await s.owner.post(`/agents/${s.agent.id}/test`, { sessionId: 's-94', messages: [{ role: 'user', text: 'vous avez le Sac cuir noir et la Robe satin bordeaux ?' }] }).expect(200)).body.data as { reply: string; cards: { productId: string; gallery?: unknown[] }[] };
    expect(chat.cards.map((c) => c.productId)).toEqual([s.robe.id]);
    expect(chat.cards.some((c) => c.gallery?.length)).toBe(false);
    expect(chat.reply).toContain('Sac cuir noir n’est pas disponible pour le moment.');
  });
});
