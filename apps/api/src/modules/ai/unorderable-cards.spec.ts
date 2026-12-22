import { AiRunService, type TurnRequest } from './ai-run.service';
import { FakeAiGateway } from './provider/fake-ai.gateway';
import { buildGuardFacts, orderableNow, unorderableIds, withUnavailableSaid, type GuardFacts } from './reply-guard';
import type { RoutedModel } from './routing.service';
import type { ToolRegistry } from './tools/tool-registry';

// Client row 94 (17/12) — workflow AIC-010 / 035 / 036 / 038: a product that cannot be ordered now (no free unit left and not sold
// beyond its stock) went out with its card, its price and sometimes its gallery (« Sac cuir », stock 0: card at 5 200 DA; live 17/12:
// four photos, then « غير متوفر »). Neither its card nor its photos are sent, and the customer is told it is not available.

const product = (o: { id: string; name: string; price: number; stock: number | null; sellOutOfStock?: boolean; category?: string | null }) => ({
  id: o.id,
  name: o.name,
  sku: o.id.toUpperCase(),
  price: o.price,
  oldPrice: null,
  hasVariants: false,
  variants: [],
  also: [],
  description: null,
  stock: o.stock,
  sellOutOfStock: o.sellOutOfStock ?? false,
  imageUrl: `https://cdn.test/${o.id}.jpg`,
});
const SAC = product({ id: 'sac', name: 'Sac cuir', price: 5200, stock: 0 });
const POCHETTE = product({ id: 'poc', name: 'Pochette soirée', price: 1900, stock: 4 });
const MONTRE = product({ id: 'mon', name: 'Montre dorée', price: 7800, stock: 0, sellOutOfStock: true });
const COURS = product({ id: 'crs', name: 'Cours de couture', price: 3000, stock: null });

describe('orderableNow — the one rule of « can be ordered now »', () => {
  const p = (stock: number | null, sellOutOfStock: boolean, hasVariants = false, variants: unknown[] = []) => ({ stock, sellOutOfStock, hasVariants, variants });
  it('in stock, a service (stock not tracked), stock 0 sold beyond its stock: orderable', () => {
    expect(orderableNow(p(3, false))).toBe(true);
    expect(orderableNow(p(null, false))).toBe(true);
    expect(orderableNow(p(0, true))).toBe(true);
  });
  it('no free unit left and not sold beyond the stock (stock 0, or the whole stock held by unconfirmed orders): not orderable', () => {
    expect(orderableNow(p(0, false))).toBe(false);
    // `stock` is the FREE stock: 10 in stock, 10 reserved ⇒ 0 (AIC-036)
    expect(orderableNow(p(Math.max(0, 10 - 10), false))).toBe(false);
  });
  it('a product with variants and none to choose is never orderable; with a variant left it is', () => {
    expect(orderableNow(p(5, false, true, []))).toBe(false);
    expect(orderableNow(p(5, false, true, [{ id: 'v1' }]))).toBe(true);
  });
  it('agrees with the reply guard’s own « out » of the same catalogue', () => {
    const products = [SAC, POCHETTE, MONTRE, COURS];
    const shelf = buildGuardFacts({ lang: 'fr', products, shopTexts: [], freeDeliveryThreshold: null, agentName: null, shopName: 'Boutique', customerText: '', answeredBefore: true, freshStart: false }).shelf!;
    for (const q of products) expect(shelf.find((s) => s.id === q.id)!.out).toBe(!orderableNow(q));
  });
});

describe('unorderableIds — what the turn knows cannot be ordered', () => {
  const shelf = [{ id: 'sac', out: true }, { id: 'poc', out: false }];
  it('the prompt’s out-of-stock products', () => {
    expect([...unorderableIds(shelf, [])]).toEqual(['sac']);
    expect([...unorderableIds(undefined, [])]).toEqual([]);
  });
  it('a search_products / get_product result of this turn wins over the prompt (found out of stock; restocked meanwhile)', () => {
    const search = { products: [{ id: 'poc', name: 'Pochette soirée', stock: 'out of stock' }, { id: 'new', name: 'Ceinture', stock: 'out of stock' }, { id: 'mon', name: 'Montre dorée', stock: 'orderable' }] };
    expect([...unorderableIds(shelf, [search])].sort()).toEqual(['new', 'poc', 'sac']);
    expect([...unorderableIds(shelf, [{ id: 'sac', name: 'Sac cuir', stock: 'in stock' }])]).toEqual([]);
    expect([...unorderableIds(shelf, [{ id: 'crs', name: 'Cours de couture', stock: 'service' }, null, 'x', { ok: false }])]).toEqual(['sac']);
  });
  it('the product the customer’s own open order holds is no lack of stock (remark R2)', () => {
    expect([...unorderableIds(shelf, [], new Set(['sac']))]).toEqual([]);
  });
});

describe('withUnavailableSaid — the customer is told, in their language', () => {
  const f = (lang: GuardFacts['lang']) => ({ lang, agentName: 'Amina' });
  it('French, Arabic letters (darija and standard), darija in Latin letters, English: the server’s sentence comes first', () => {
    expect(withUnavailableSaid('Sac cuir est à 5 200 DA. Voulez-vous le commander ?', ['Sac cuir'], f('fr'))).toBe('Sac cuir n’est pas disponible pour le moment. Sac cuir est à 5 200 DA. Voulez-vous le commander ?');
    expect(withUnavailableSaid('Sac cuir بـ 5200 دج. تحب تطلبو؟', ['Sac cuir'], f('ar'))).toBe('Sac cuir ماهوش متوفر درك. Sac cuir بـ 5200 دج. تحب تطلبو؟');
    expect(withUnavailableSaid('Sac cuir b 5200 DA. T7ebb tcommandih ?', ['Sac cuir'], f('arabizi'))).toBe('Sac cuir makach dork. Sac cuir b 5200 DA. T7ebb tcommandih ?');
    expect(withUnavailableSaid('Sac cuir is 5200 DA.', ['Sac cuir'], f('en'))).toBe('Sac cuir is not available right now. Sac cuir is 5200 DA.');
  });
  it('a reply that already says it is not there is left as it is — in every way of writing', () => {
    for (const [reply, lang] of [
      ['Désolé, le Sac cuir est en rupture de stock.', 'fr'],
      ['Le Sac cuir n’est plus disponible pour le moment.', 'fr'],
      ['Sac cuir غير متوفر حاليا.', 'ar'],
      ['للأسف Sac cuir ماكانش درك.', 'ar'],
      ['المنتج ليس متوفرا حاليا.', 'ar'],
      ['Sme7li, Sac cuir makach dork.', 'arabizi'],
      ['Sac cuir kmel, ma b9ach.', 'arabizi'],
      ['Sorry, the Sac cuir is out of stock.', 'en'],
    ] as const)
      expect(withUnavailableSaid(reply, ['Sac cuir'], f(lang))).toBe(reply);
  });
  it('after an opening greeting, never before it; one sentence per product', () => {
    expect(withUnavailableSaid('Bonjour ! Voici le Sac cuir.', ['Sac cuir'], f('fr'))).toBe('Bonjour ! Sac cuir n’est pas disponible pour le moment. Voici le Sac cuir.');
    expect(withUnavailableSaid('السلام عليكم! هاهو Sac cuir.', ['Sac cuir'], f('ar'))).toBe('السلام عليكم! Sac cuir ماهوش متوفر درك. هاهو Sac cuir.');
    expect(withUnavailableSaid('Voici.', ['Sac cuir', 'Montre dorée', 'Sac cuir'], f('fr'))).toBe('Sac cuir n’est pas disponible pour le moment. Montre dorée n’est pas disponible pour le moment. Voici.');
  });
  it('the model wrote nothing: the sentence alone — with « see other products? » when the agent suggests alternatives', () => {
    expect(withUnavailableSaid('', ['Sac cuir'], f('fr'))).toBe('Sac cuir n’est pas disponible pour le moment.');
    expect(withUnavailableSaid(' ', ['Sac cuir'], f('fr'), true)).toBe('Sac cuir n’est pas disponible pour le moment. Voulez-vous voir d’autres produits ?');
    expect(withUnavailableSaid('', ['Sac cuir'], f('arabizi'), true)).toBe('Sac cuir makach dork. T7ebb tchouf des produits okhrin ?');
    expect(withUnavailableSaid('', ['Sac cuir'], f('ar'), true)).toBe('Sac cuir ماهوش متوفر درك. تحب تشوف منتوجات أخرى؟');
  });
  it('no product kept back: nothing is added', () => {
    expect(withUnavailableSaid('Voici la pochette.', [], f('fr'))).toBe('Voici la pochette.');
  });
});

describe('AiRunService.turn — no card, no photo of a product that cannot be ordered now', () => {
  const model = { id: 'm1', providerId: 'p1', provider: 'anthropic', modelId: 'claude-haiku-4-5', label: 'Haiku', contextTokens: null, supportsTools: true, inputPricePerM: 1, outputPricePerM: 5, ref: { provider: 'anthropic', modelId: 'claude-haiku-4-5' } } as unknown as RoutedModel;
  const facts = (customerText: string, lang: GuardFacts['lang'] = 'fr', products = [SAC, POCHETTE, MONTRE, COURS]): GuardFacts =>
    buildGuardFacts({ lang, products, shopTexts: [], freeDeliveryThreshold: null, agentName: 'Amina', shopName: 'Boutique Lina', customerText, answeredBefore: true, freshStart: false });
  const setup = (toolResult: unknown = { ok: true }, outOfStockBehavior = 'say_unavailable') => {
    const gateway = new FakeAiGateway();
    const routing = { call: async <T>(_c: unknown, fn: (m: RoutedModel, t: number) => Promise<T>) => ({ value: await fn(model, 20_000), model, usedFallback: false }) };
    const tools = { defsFor: async () => [{ name: 'search_products', description: '', parameters: {} }], forcedHandoff: () => null, execute: async () => toolResult } as unknown as ToolRegistry;
    const svc = new AiRunService(gateway, routing as never, tools, {} as never, {} as never, {} as never);
    const req = (guard: GuardFacts | undefined, customerText: string): TurnRequest => ({
      runId: 'r1',
      prompt: { system: 'SYSTEM', messages: [{ role: 'user', content: customerText }] },
      toolCtx: { workspaceId: 'w1', agent: { humanHandoffRules: null, handoffKeywords: [], outOfStockBehavior } as never, conversationId: 'c1', clientId: null, channelId: 'ch1', runId: 'r1', dryRun: false, customerText },
      temperature: 0.5,
      maxTokens: 500,
      deadline: Date.now() + 30_000,
      persist: false,
      guard,
    });
    return { gateway, svc, req };
  };
  /** the model's whole JSON answer (the plain script step carries no `productPhotos`) */
  const answer = (reply: string, o: { productCards?: string[]; productPhotos?: string[]; intent?: string } = {}) => ({ object: { reply, status: 'OK', intent: o.intent ?? 'INFO', productCards: o.productCards ?? [], ...(o.productPhotos ? { productPhotos: o.productPhotos } : {}), recommendations: [], confidence: 0.9 } });
  const out = (t: Awaited<ReturnType<AiRunService['turn']>>) => {
    if (!t.ok) throw new Error('the turn failed');
    return t.output;
  };

  it('AIC-010 (French): « vous avez Sac cuir ? » at stock 0 — its card is not sent, the in-stock product keeps its card, and the reply opens with « n’est pas disponible »', async () => {
    const said = 'vous avez Sac cuir ?';
    const { gateway, svc, req } = setup();
    gateway.script('reply', { reply: 'Voici ce que nous avons : Sac cuir — 5200 DA, Pochette soirée — 1900 DA. Voulez-vous commander ?', intent: 'SALE', productCards: ['sac', 'poc'] });
    const o = out(await svc.turn(req(facts(said), said)));
    expect(o.productCards).toEqual(['poc']);
    expect(o.reply.startsWith('Sac cuir n’est pas disponible pour le moment.')).toBe(true);
  });

  it('darija in Arabic letters: « عندكم Sac cuir؟ » — no card, « Sac cuir ماهوش متوفر درك. » first', async () => {
    const said = 'عندكم Sac cuir؟';
    const { gateway, svc, req } = setup();
    gateway.script('reply', { reply: 'إيه، Sac cuir بـ 5200 دج. تحب تطلبو؟', intent: 'SALE', productCards: ['sac'] });
    const o = out(await svc.turn(req(facts(said, 'ar'), said)));
    expect(o.productCards).toEqual([]);
    expect(o.reply.startsWith('Sac cuir ماهوش متوفر درك.')).toBe(true);
  });

  it('darija in Latin letters: « 3andkom Sac cuir ? » — no card, « Sac cuir makach dork. » first', async () => {
    const said = '3andkom Sac cuir ?';
    const { gateway, svc, req } = setup();
    gateway.script('reply', { reply: 'Ih, Sac cuir b 5200 DA. T7ebb tcommandih ?', intent: 'SALE', productCards: ['sac'] });
    const o = out(await svc.turn(req(facts(said, 'arabizi'), said)));
    expect(o.productCards).toEqual([]);
    expect(o.reply.startsWith('Sac cuir makach dork.')).toBe(true);
  });

  it.each([
    ['French', 'vous avez Sac cuir ?', 'fr', 'Désolé, le Sac cuir est en rupture de stock pour le moment.'],
    ['darija in Arabic letters', 'عندكم Sac cuir؟', 'ar', 'للأسف Sac cuir غير متوفر حاليا.'],
    ['darija in Latin letters', '3andkom Sac cuir ?', 'arabizi', 'Sme7li, Sac cuir makach dork.'],
  ] as const)('the model already says it is not there (%s): the card is dropped, its own sentence is kept, nothing is added', async (_label, said, lang, reply) => {
    const { gateway, svc, req } = setup();
    gateway.script('reply', { reply, intent: 'INFO', productCards: ['sac'] });
    const o = out(await svc.turn(req(facts(said, lang), said)));
    expect(o.productCards).toEqual([]);
    expect(o.reply).toBe(reply);
  });

  it('live 17/12 (photos, then « غير متوفر »): the gallery of a product that cannot be ordered is not sent', async () => {
    const said = 'ابعثلي الصور تاع Sac cuir';
    const { gateway, svc, req } = setup();
    gateway.script('reply', answer('Sac cuir غير متوفر حاليا.', { productPhotos: ['sac'] }));
    const o = out(await svc.turn(req(facts(said, 'ar'), said)));
    expect(o.productPhotos ?? []).toEqual([]);
    expect(o.productCards).toEqual([]);
    expect(o.reply).toBe('Sac cuir غير متوفر حاليا.');
  });

  it('a photo request about it with no word of the stock: no photo is sent and the customer is told it is not available (never « voici les photos »)', async () => {
    const said = 'envoyez-moi les photos du Sac cuir';
    const { gateway, svc, req } = setup();
    gateway.script('reply', answer('Voici les photos du Sac cuir.', { productPhotos: ['sac'] }));
    const o = out(await svc.turn(req(facts(said), said)));
    expect(o.productPhotos ?? []).toEqual([]);
    expect(o.productCards).toEqual([]);
    expect(o.reply).toContain('Sac cuir n’est pas disponible pour le moment.');
    expect(o.reply).not.toMatch(/voici les photos/i);
  });

  it('the products that CAN be ordered keep their card and their photos: in stock, stock 0 sold beyond its stock (AIC-011), a service', async () => {
    const said = 'vous avez la Montre dorée ?';
    const { gateway, svc, req } = setup();
    gateway.script('reply', answer('Oui, la Montre dorée est à 7800 DA.', { intent: 'SALE', productCards: ['mon', 'poc', 'crs'], productPhotos: ['mon'] }));
    const o = out(await svc.turn(req(facts(said), said)));
    expect(o.productCards).toEqual(['mon', 'poc', 'crs']);
    expect(o.productPhotos).toEqual(['mon']);
    expect(o.reply).toBe('Oui, la Montre dorée est à 7\u00a0800\u00a0DA.');
  });

  it('a product the prompt does not hold, found « out of stock » by this turn’s search: no card either', async () => {
    const said = 'vous avez la ceinture cuir ?';
    const found = { products: [{ id: 'cei', name: 'Ceinture cuir', sku: 'CEI', price: 2400, stock: 'out of stock', hasVariants: false, variants: [], imageUrl: 'https://cdn.test/cei.jpg', category: null }] };
    const { gateway, svc, req } = setup(found);
    gateway.script('reply', { toolCalls: [{ name: 'search_products', args: { query: 'ceinture cuir' } }] }, { reply: 'La Ceinture cuir est à 2400 DA.', intent: 'SALE', productCards: ['cei'] });
    const o = out(await svc.turn(req(facts(said), said)));
    expect(o.productCards).toEqual([]);
    expect(o.reply.startsWith('Ceinture cuir n’est pas disponible pour le moment.')).toBe(true);
  });

  it('a card kept back for a product the customer did not ask about adds no sentence (the list of another family)', async () => {
    const said = 'Vous avez quoi comme montres ?';
    const { gateway, svc, req } = setup();
    gateway.script('reply', { reply: 'Voici la Montre dorée à 7800 DA.', intent: 'SALE', productCards: ['mon', 'sac'] });
    const o = out(await svc.turn(req(facts(said), said)));
    expect(o.productCards).toEqual(['mon']);
    expect(o.reply).not.toContain('Sac cuir');
  });

  it('the model wrote no text, only the card: the sentence alone, with « voir d’autres produits ? » when the agent suggests alternatives', async () => {
    const said = 'le Sac cuir svp';
    const plain = setup();
    plain.gateway.script('reply', { reply: '', intent: 'SALE', productCards: ['sac'] });
    expect(out(await plain.svc.turn(plain.req(facts(said), said)))).toMatchObject({ productCards: [], reply: 'Sac cuir n’est pas disponible pour le moment.' });
    const alt = setup({ ok: true }, 'suggest_alternative');
    alt.gateway.script('reply', { reply: '', intent: 'SALE', productCards: ['sac'] });
    expect(out(await alt.svc.turn(alt.req(facts(said), said)))).toMatchObject({ productCards: [], reply: 'Sac cuir n’est pas disponible pour le moment. Voulez-vous voir d’autres produits ?' });
  }, 20_000);

  it('a hand-off keeps its own text: the card is dropped, no sentence is added', async () => {
    const said = 'je veux parler à un humain pour le Sac cuir';
    const { gateway, svc, req } = setup();
    gateway.script('reply', { reply: 'Je transmets à un collègue.', status: 'HANDOFF', statusDetail: 'customer_request', evidence: 'parler à un humain', intent: 'OTHER', productCards: ['sac'] });
    const o = out(await svc.turn(req(facts(said), said)));
    expect(o.productCards).toEqual([]);
    expect(o.reply).not.toContain('n’est pas disponible');
  });
});
