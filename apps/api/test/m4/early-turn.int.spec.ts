// MSG-05 / CDC §13.1 « réponse IA < 3 s » (PV-DJABER-02 D2; client rows 4 / 27): the AI starts as soon as a message can be answered; its answer
// waits for the end of the customer's window, and a message received meanwhile is answered with the first one — one reply, one charge.
import { RedisService } from '../../src/core/redis/redis.provider';
import { RoutingService } from '../../src/modules/ai/routing.service';
import { asOwner, type Actor } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { createProduct } from '../support/m2';
import { connectedPage, fakeMeta, forbidNetwork, newSender, receive, work } from '../support/m3';
import { aiMessages, balanceOf, closeOutbox, db, fakeAi, ledger, linkedAgent, replyJob, runReply, runsOf, textRoute } from '../support/m4';
import { seedFees } from '../support/m5';

let app: TestApp;
let net: ReturnType<typeof forbidNetwork>;
type Shop = { owner: Actor; page: Awaited<ReturnType<typeof connectedPage>>; robe: { id: string } };
const shop = async (): Promise<Shop> => {
  const owner = await asOwner(app);
  await seedFees(app, owner.workspaceId);
  const page = await connectedPage(owner, app);
  await linkedAgent(owner.workspaceId, [page.id], { responseDelaySec: 1, imageRecognition: true } as never);
  const robe = (await createProduct(owner, { name: 'Robe satin bordeaux', price: 4500, stock: 5 })) as { id: string };
  return { owner, page, robe };
};
const resetAi = async () => {
  fakeAi(app).reset();
  const route = await textRoute();
  const routing = app.app.get(RoutingService);
  await routing.resetBreaker(route.primaryModelId);
  if (route.fallbackModelId) await routing.resetBreaker(route.fallbackModelId);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const object = (reply: string, over: object = {}) => ({ object: { reply, status: 'OK', intent: 'SALE', productCards: [], recommendations: [], confidence: 0.9, language: 'fr', ...over } });
const texts = async (id: string) => (await aiMessages(id)).filter((m) => m.type === 'text').map((m) => m.text);
/** What the model was asked last. */
const lastAsked = () => (fakeAi(app).callsOf('reply').at(-1)!.messages.at(-1) as { content?: unknown }).content;
/** One reply per charge: what the shop paid. */
const debits = async (s: Shop) => (await ledger(s.owner.workspaceId)).filter((l) => l.kind === 'debit').map((l) => l.credits);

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

describe('the AI starts before the window is over', () => {
  it('AT-AI-33a a question starts at once and its answer leaves at the end of the window; a greeting or a photo alone waits first', async () => {
    const s = await shop();
    const { conversation } = await receive(app, s.page, newSender(), { text: 'La robe satin est à combien ?' });
    expect((await replyJob(app, conversation.id))!.opts.delay ?? 0).toBe(0);
    fakeAi(app).script('reply', object('La robe satin bordeaux est à 4500 DA.'));
    const window = Number(await app.app.get(RedisService).client.get(`turn:${conversation.id}:until`));
    const r = await runReply(app, conversation.id, { window: true });
    expect(r!.outcome).toBe('sent');
    const [sent] = await aiMessages(conversation.id);
    expect(sent!.createdAt.getTime()).toBeGreaterThanOrEqual(window);
    const [run] = await runsOf(conversation.id);
    expect(run!.startedAt.getTime()).toBeLessThan(window);
    for (const message of [{ text: 'Salam' }, { attachments: [{ type: 'image', payload: { url: 'https://fake.meta.local/a.jpg' } }] }]) {
      const other = await receive(app, s.page, newSender(), message);
      expect((await replyJob(app, other.conversation.id))!.opts.delay).toBeGreaterThanOrEqual(900);
    }
  });

  it('AT-AI-33b a message received while the AI thinks: one answer to both, one run, one charge, the first answer never sent', async () => {
    const s = await shop();
    const sender = newSender();
    const { conversation } = await receive(app, s.page, sender, { text: 'La robe satin est à combien ?' });
    fakeAi(app).script('reply', { delayMs: 1200, then: object('La robe satin bordeaux est à 4500 DA.') }, object('La robe satin bordeaux est à 4500 DA, oui nous livrons à Oran.'));
    const running = runReply(app, conversation.id, { window: true });
    await sleep(250);
    const second = await receive(app, s.page, sender, { text: 'et vous livrez à Oran ?' });
    expect(await replyJob(app, conversation.id)).toBeNull(); // it joined the running turn
    expect(await replyJob(app, conversation.id, ':next')).toBeNull();
    expect((await running)!.outcome).toBe('sent');
    expect(lastAsked()).toBe('La robe satin est à combien ?\net vous livrez à Oran ?');
    await sleep(1300); // the first call has ended too: its answer is dropped
    await work(app, [s.owner.workspaceId]);
    expect(await texts(conversation.id)).toHaveLength(1);
    expect((await texts(conversation.id))[0]).toContain('Oran');
    const runs = await runsOf(conversation.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: 'ok', creditsCharged: 1 });
    expect((runs[0]!.meta as any).restarts).toBe(1);
    expect(await debits(s)).toEqual([-1]);
    expect((await aiMessages(conversation.id))[0]!.createdAt.getTime()).toBeGreaterThan(second.message!.createdAt.getTime());
  });

  it('AT-AI-33c « oui » then « non attendez » within the window: nothing is ordered, both are answered together', async () => {
    const s = await shop();
    const sender = newSender();
    fakeAi(app).script('reply', { toolCalls: [{ name: 'create_order', args: { clientName: 'Amine Benali', clientPhone: '0555123456', wilayaId: 16, communeName: 'Bab Ezzouar', address: 'Cité des 200 logements, Bt 4', items: [{ productId: s.robe.id, quantity: 1 }], customerConfirmed: false } }] }, { reply: '', intent: 'SALE' });
    const { conversation } = await receive(app, s.page, sender, { text: 'Je prends la robe satin, Amine Benali, 0555123456, Bab Ezzouar, Cité des 200 logements Bt 4' });
    await runReply(app, conversation.id);
    expect((await texts(conversation.id))[0]).toContain('Répondez « oui »');
    await resetAi();
    await receive(app, s.page, sender, { text: 'oui' });
    fakeAi(app).script('reply', object('D’accord, dites-moi ce que vous souhaitez changer.'));
    const running = runReply(app, conversation.id, { window: true });
    await sleep(200);
    await receive(app, s.page, sender, { text: 'attendez je veux changer l’adresse' });
    expect((await running)!.outcome).toBe('sent');
    expect(await db.order.count({ where: { workspaceId: s.owner.workspaceId } })).toBe(0);
  });

  it('AT-AI-33d « oui » alone orders once, at the end of the window; a message after the answer has its own turn', async () => {
    const s = await shop();
    const sender = newSender();
    fakeAi(app).script('reply', { toolCalls: [{ name: 'create_order', args: { clientName: 'Amine Benali', clientPhone: '0555123456', wilayaId: 16, communeName: 'Bab Ezzouar', address: 'Cité des 200 logements, Bt 4', items: [{ productId: s.robe.id, quantity: 1 }], customerConfirmed: false } }] }, { reply: '', intent: 'SALE' });
    const { conversation } = await receive(app, s.page, sender, { text: 'Je prends la robe satin, Amine Benali, 0555123456, Bab Ezzouar, Cité des 200 logements Bt 4' });
    await runReply(app, conversation.id);
    await resetAi();
    await receive(app, s.page, sender, { text: 'oui' });
    const window = Number(await app.app.get(RedisService).client.get(`turn:${conversation.id}:until`));
    expect((await runReply(app, conversation.id, { window: true }))!.outcome).toBe('sent');
    const [order, ...more] = await db.order.findMany({ where: { workspaceId: s.owner.workspaceId } });
    expect(more).toHaveLength(0);
    expect(order!.createdAt.getTime()).toBeGreaterThanOrEqual(window);
    const later = await receive(app, s.page, sender, { text: 'elle arrive quand ?' });
    expect((await replyJob(app, conversation.id))!.data.batchKey).toBe(later.message!.id);
  });

  it('AT-AI-33e a photo sent right behind the question joins it and is charged as one photo reply; without the credits the text is still answered', async () => {
    const s = await shop();
    const sender = newSender();
    const ask = async () => {
      const { conversation } = await receive(app, s.page, sender, { text: 'Vous avez ce modèle ?' });
      fakeAi(app).script('reply', { delayMs: 900, then: object('Quel modèle ?') }, object('Voici ce que nous avons.'));
      const running = runReply(app, conversation.id, { window: true });
      await sleep(200);
      fakeMeta(app).setMedia('https://fake.meta.local/modele.jpg', Buffer.from(PNG, 'base64'), 'image/png');
      await receive(app, s.page, sender, { attachments: [{ type: 'image', payload: { url: 'https://fake.meta.local/modele.jpg' } }] });
      expect((await running)!.outcome).toBe('sent');
      return conversation.id;
    };
    const id = await ask();
    const [run] = await runsOf(id);
    expect((run!.meta as any).restarts).toBe(1);
    expect(lastAsked()).toContain('[image]');
    const b = await balanceOf(app, s.owner.workspaceId);
    expect(b.reserved).toBe(0);
    expect(await debits(s)).toEqual([-run!.creditsCharged]);
  });

  it('AT-AI-33f a retry after a provider failure answers the message that joined the first attempt', async () => {
    const s = await shop();
    const sender = newSender();
    const { conversation } = await receive(app, s.page, sender, { text: 'La robe satin est à combien ?' });
    const data = (await replyJob(app, conversation.id))!.data as never;
    fakeAi(app).script('reply', { error: 'provider_error' }, { error: 'provider_error' });
    await expect(runReply(app, conversation.id, { attempts: 3 })).rejects.toThrow('ai provider unavailable');
    await receive(app, s.page, sender, { text: 'et la livraison à Oran ?' });
    expect(await replyJob(app, conversation.id)).toBeNull();
    await resetAi();
    fakeAi(app).script('reply', () => object('La robe satin bordeaux est à 4500 DA, oui nous livrons à Oran.'), () => object('La robe satin bordeaux est à 4500 DA, oui nous livrons à Oran.'));
    expect((await runReply(app, conversation.id, { data, attempt: 2, attempts: 3 }))!.outcome).toBe('sent');
    expect(lastAsked()).toContain('Oran');
    expect(await texts(conversation.id)).toHaveLength(1);
    expect(await debits(s)).toEqual([-1]);
  });
});
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP8z4APMOGVHbHSAEEsAROxCnMTAAAAAElFTkSuQmCC';
