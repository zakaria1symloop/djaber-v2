// Client rows 93 and 94 (02/12): « wash 3ankoum comme produits svp » listed the T-shirt only (the Veste, stock -13 and sold beyond its stock, was
// left out), « et les vest? » got « Ila t7ebb tcommandi, galli w nkemlou. »; an out-of-stock T-shirt ⇒ « Formation en line » proposed.
import { AiRunService, type TurnRequest } from './ai-run.service';
import { FakeAiGateway } from './provider/fake-ai.gateway';
import { productBlock } from './prompt/sections/catalogue';
import { buildGuardFacts, checkReply, enforceReply, familyAsked, familyOf, goneProduct, listAsked, splitSentences, unavailableOffers, withoutUnrelatedCards, type GuardFacts } from './reply-guard';
import type { RoutedModel } from './routing.service';
import { TOOL_DEFS, type ToolRegistry } from './tools/tool-registry';

type P = { id: string; name: string; price: number; stock: number | null; sellOutOfStock?: boolean; category?: string | null; also?: { id: string; name: string; price: number; reason: null }[] };
// free stock of -13: never below 0 (CatalogueService.present)
const TSHIRT: P = { id: 'p1', name: 'T-shirt coton Bio', price: 1800, stock: 34, category: 'Vêtements' };
const VESTE: P = { id: 'p2', name: 'Veste de Pluie Imperméable Noir', price: 6500, stock: 0, sellOutOfStock: true, category: 'Vêtements' };
const FORMATION: P = { id: 'p3', name: 'Formation en line', price: 12_000, stock: null, category: 'Services' };
const SHOP = [TSHIRT, VESTE];
const facts = (customerText: string, lang: GuardFacts['lang'], products: P[] = SHOP, extra: Partial<GuardFacts> = {}): GuardFacts => ({
  ...buildGuardFacts({
    lang,
    products: products.map((p) => ({ sku: 'S', oldPrice: null, description: null, imageUrl: null, hasVariants: false, variants: [], sellOutOfStock: false, also: [], ...p })) as never,
    shopTexts: [],
    freeDeliveryThreshold: null,
    agentName: null,
    shopName: 'test shop',
    customerText,
    answeredBefore: true,
    freshStart: false,
    catalogueFull: true,
  }),
  ...extra,
});
const fixed = (reply: string, f: GuardFacts) => {
  const v = checkReply(reply, f);
  return { rules: v.map((x) => x.rule), reply: v.length ? enforceReply(reply, v, f, { hasCards: false }).reply : reply };
};
const plain = (s: string) => s.replace(/[\u00a0\u202f]/gu, ' ');

describe('client row 93 — the product list and a family question', () => {
  it('« wash 3ankoum comme produits svp » is the list question, in every spelling', () => {
    for (const q of ['wash 3ankoum comme produits svp', 'wach 3andkoum', 'wsh 3ndkm f la boutique', 'chno 3andkom comme produits', 'c quoi vos produits svp', 'vous avez quoi comme articles', 'wach kayen 3andkom men sel3a', 'واش كاين عندكم سلعة', 'واش عندكم من منتوجات خويا', 'what products do you have please']) expect([q, listAsked(q)]).toEqual([q, true]);
    for (const q of ['3andkom la veste noire', 'vous avez ce produit en rouge', 'wach 3andkom livraison l Oran', 'kayen ?', 'ch7al tshirt']) expect([q, listAsked(q)]).toEqual([q, false]);
  });

  it('reproduction: the list names the T-shirt only ⇒ the server adds the Veste (orderable beyond its stock)', () => {
    const r = fixed('3andna T-shirt coton Bio b 1800 DA. T7ebb tcommandi ?', facts('wash 3ankoum comme produits svp', 'arabizi'));
    expect(r.rules).toEqual(['list_incomplete']);
    expect(plain(r.reply)).toBe('3andna T-shirt coton Bio b 1800 DA. 3andna tani: Veste de Pluie Imperméable Noir b 6 500 DA. T7ebb tcommandi ?');
    expect(checkReply(r.reply, facts('wash 3ankoum comme produits svp', 'arabizi'))).toEqual([]);
  });

  it('cause: the Veste named in that list was dropped as an unasked offer (stock 0 sold beyond it)', () => {
    const parts = splitSentences('3andna T-shirt coton Bio b 1800 DA. W kayen Veste de Pluie Imperméable Noir b 6500 DA.');
    expect(unavailableOffers(parts, facts('wash 3ankoum comme produits svp', 'arabizi'))).toEqual([]);
    for (const q of ['et les vest?', 'et les vestes ?', 'w les vest', 'kayen des vestes']) expect([q, unavailableOffers(['Veste de Pluie Imperméable Noir b 6500 DA.'], facts(q, 'arabizi'))]).toEqual([q, []]);
    // still no alternative on its own
    expect(unavailableOffers(['Veste de Pluie Imperméable Noir b 6500 DA.'], facts('vous avez des lunettes ?', 'fr'))).toEqual([0]);
  });

  it('reproduction: « et les vest? » ⇒ « Ila t7ebb tcommandi, galli w nkemlou. » gets the Veste with its price first', () => {
    const r = fixed('Ila t7ebb tcommandi, galli w nkemlou.', facts('et les vest?', 'arabizi'));
    expect(r.rules).toEqual(['family_missing']);
    expect(plain(r.reply)).toBe('3andna: Veste de Pluie Imperméable Noir b 6 500 DA. Ila t7ebb tcommandi, galli w nkemlou.');
  });

  it('a family question by the category, the plural, in French and Arabic script', () => {
    const shelf = facts('x', 'fr', [...SHOP, FORMATION]).shelf!;
    expect(familyOf('T-shirt coton Bio', 'Vêtements')).toEqual(['tshirt', 'vetements']);
    const names = (q: string) => familyAsked(q, shelf).map((p) => p.id);
    expect(names('et les vest?')).toEqual(['p2']);
    expect(names('vous avez des t-shirts ?')).toEqual(['p1']);
    expect(names('w les tshirt svp')).toEqual(['p1']);
    expect(names('vêtements ?')).toEqual(['p1', 'p2']);
    expect(names('vous faites des formations ?')).toEqual([]);
    expect(names('formations ?')).toEqual(['p3']);
    // a question about the product itself is no family question
    for (const q of ['la veste c’est en coton ?', 'je veux la veste', 'ch7al la veste', 'bonjour', 'veste', 'la veste svp']) expect([q, names(q)]).toEqual([q, []]);
    expect(plain(fixed('Dites-moi si vous voulez commander.', facts('et les vestes ?', 'fr')).reply)).toBe('On a : Veste de Pluie Imperméable Noir à 6 500 DA. Dites-moi si vous voulez commander.');
    // an answer (or a card) that shows one needs nothing
    expect(checkReply('Oui, la Veste de Pluie est à 6500 DA.', facts('et les vestes ?', 'fr'))).toEqual([]);
    expect(checkReply('Oui, la voici.', facts('et les vestes ?', 'fr', SHOP, { shownIds: ['p2'] }))).toEqual([]);
    // only out-of-stock ones: nothing is added
    expect(checkReply('Dites-moi si vous voulez commander.', facts('et les vestes ?', 'fr', [TSHIRT, { ...VESTE, sellOutOfStock: false }]))).toEqual([]);
  });
});

describe('client row 94 — an alternative is in stock and of the same category (or an ALSO pair)', () => {
  const GONE = { ...TSHIRT, stock: 0 };
  const PULL: P = { id: 'p4', name: 'Pull laine', price: 4200, stock: 5, category: 'Vêtements' };
  const catalogue = [GONE, FORMATION, PULL];

  it('reproduction: T-shirt out of stock ⇒ « Formation en line » is dropped and other products are offered to see', () => {
    const f = facts('Bonjour, le t-shirt coton est dispo ?', 'fr', [GONE, FORMATION]);
    expect(goneProduct('', f)?.id).toBe('p1');
    const r = fixed('Désolé, T-shirt coton Bio est en rupture de stock. Je peux vous proposer notre Formation en line à 12000 DA. Ça vous intéresse ?', f);
    expect(r.rules).toEqual(['unrelated_offer']);
    expect(r.reply).toBe('Désolé, T-shirt coton Bio est en rupture de stock. Voulez-vous voir d’autres produits ?');
    // in one sentence: the out-of-stock word stays said
    expect(fixed('T-shirt coton Bio n’est plus disponible, mais on a Formation en line à 12000 DA. Tu la veux ?', f).reply).toBe('T-shirt coton Bio n’est pas disponible pour le moment. Voulez-vous voir d’autres produits ?');
    expect(withoutUnrelatedCards(['p3'], 'T-shirt coton Bio est en rupture.', f)).toEqual([]);
  });

  it('darija: the same', () => {
    const f = facts('T-shirt coton Bio كاين؟', 'ar', [GONE, FORMATION]);
    expect(fixed('T-shirt coton Bio ماهوش متوفر درك. عندنا Formation en line بـ 12000 دج، تحبها؟', f).reply).toBe('T-shirt coton Bio ماهوش متوفر درك. تحب تشوف منتوجات أخرى؟');
  });

  it('a product of the same category or an ALSO pair stays; so does one the customer named; a list or « autre chose » is free', () => {
    const asked = 'le t-shirt coton est dispo ?';
    expect(checkReply('T-shirt coton Bio est en rupture. Par contre on a Pull laine à 4200 DA, ça vous intéresse ?', facts(asked, 'fr', catalogue))).toEqual([]);
    const also = [{ ...GONE, also: [{ id: 'p3', name: FORMATION.name, price: FORMATION.price, reason: null }] }, FORMATION];
    expect(checkReply('T-shirt coton Bio est en rupture. On a aussi Formation en line à 12000 DA.', facts(asked, 'fr', also))).toEqual([]);
    expect(checkReply('T-shirt coton Bio est en rupture. Formation en line est à 12000 DA.', facts(asked, 'fr', catalogue, { customerHistory: 'formation en line c’est combien ?' }))).toEqual([]);
    expect(checkReply('On a Formation en line à 12000 DA et Pull laine à 4200 DA.', facts('vous avez autre chose ?', 'fr', catalogue, { customerHistory: asked }))).toEqual([]);
  });

  it('no category anywhere: an uncategorised product is no alternative; with no category data at all the rule is off', () => {
    const none = [{ ...GONE, category: null }, { ...FORMATION, category: null }];
    expect(checkReply('T-shirt coton Bio est en rupture. On a Formation en line à 12000 DA.', facts('t-shirt coton dispo ?', 'fr', none)).map((v) => v.rule)).toEqual(['unrelated_offer']);
    const old = none.map(({ category: _c, ...p }) => p);
    expect(checkReply('T-shirt coton Bio est en rupture. On a Formation en line à 12000 DA.', facts('t-shirt coton dispo ?', 'fr', old))).toEqual([]);
  });

  it('turn: no corrective model call, no card of the unrelated product', async () => {
    const model = { id: 'm1', providerId: 'p1', supportsTools: true, inputPricePerM: 1, outputPricePerM: 5, label: 'Haiku', ref: { provider: 'anthropic', modelId: 'claude-haiku-5-5' } } as unknown as RoutedModel;
    const routing = { call: async <T>(_c: unknown, fn: (m: RoutedModel, t: number) => Promise<T>) => ({ value: await fn(model, 20_000), model, usedFallback: false }), route: async () => ({ capability: 'text', primary: model, fallback: null, failoverActive: false }) };
    const gateway = new FakeAiGateway();
    gateway.script('reply', { reply: 'T-shirt coton Bio est en rupture de stock. On a Formation en line à 12000 DA. Ça vous dit ?', intent: 'SALE', productCards: ['p3'] });
    const tools = { defsFor: async () => [TOOL_DEFS.search_products], execute: async () => ({}), forcedHandoff: () => null, soldProductNamed: async () => null } as unknown as ToolRegistry;
    const said = 'le t-shirt coton est dispo ?';
    const req: TurnRequest = { runId: 'r', prompt: { system: 'S', messages: [{ role: 'user', content: said }] } as never, toolCtx: { workspaceId: 'w', agent: { id: 'a', humanHandoffRules: '', handoffKeywords: [], orderFields: [], sellAllProducts: true } as never, conversationId: null, clientId: null, channelId: null, runId: 'r', dryRun: true, customerText: said, customerHistory: said, orderHistory: [] }, temperature: 0.5, maxTokens: 500, deadline: Date.now() + 30_000, persist: false, guard: facts(said, 'fr', [GONE, FORMATION]) };
    const r = await new AiRunService(gateway, routing as never, tools, {} as never, {} as never, {} as never).turn(req);
    if (!r.ok) throw new Error('turn failed');
    expect(gateway.calls).toHaveLength(1);
    expect(r.output.reply).toBe('T-shirt coton Bio est en rupture de stock. Voulez-vous voir d’autres produits ?');
    expect(r.output.reply).not.toContain('Formation');
    expect(r.output.productCards).toEqual([]);
  });

  it('the prompt tells the category of each product', () => {
    const p = { id: 'p1', name: 'T-shirt coton Bio', sku: 'TS', price: 1800, oldPrice: null, stock: 0, sellOutOfStock: false, description: null, hasVariants: false, variants: [], imageUrl: 'x', imageKey: 'x', category: 'Vêtements', also: [] };
    expect(productBlock(p, 1, 200)).toContain('SKU:TS CATEGORY:Vêtements PRICE:');
    expect(productBlock({ ...p, category: null }, 1, 200)).not.toContain('CATEGORY');
  });
});
