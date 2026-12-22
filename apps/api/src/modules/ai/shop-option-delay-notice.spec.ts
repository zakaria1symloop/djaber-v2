// Shop option `delayNotice` (client row 45, PV-03 D1 — owner decision 21/12/2026; workflow cases AIS-001 … AIS-012).
//   off (the default)  the server never writes « une partie de la commande peut prendre un peu plus de temps » — not in the recap, not in the
//                      confirmation, in no language; the product sold beyond its stock is treated like the others and the rest of the
//                      reply does not change; the prompt, the tool hint and the guard's corrective note no longer speak of a longer delay
//   on                 the behaviour of before 21/12: once in the recap and once in the confirmation, in the customer's language
import { AiRunService, type TurnRequest } from './ai-run.service';
import { withMsaWording } from './msa';
import { BEYOND_STOCK_LINE, catalogueSection, productBlock } from './prompt/sections/catalogue';
import type { PromptContext } from './prompt/prompt.types';
import { FakeAiGateway } from './provider/fake-ai.gateway';
import { buildGuardFacts, guardFactsOf, guardInstruction } from './reply-guard';
import type { RoutedModel } from './routing.service';
import { orderConfirmationText, orderRecapText, pendingRecap, recapReply } from './tools/order-confirmation-text';
import { optionsOf, ToolRegistry, type ToolRunContext } from './tools/tool-registry';
import { DEFAULT_SHOP_OPTIONS, type ShopOptions } from '@djaber/shared';

/** A sentence that says the delivery may take longer (the expression of the workflow cases AIS-001 … AIS-012). */
const LONGER = /plus\s+de\s+temps|plus\s+longue?|retard|longer|(?<![a-z])delay(?![a-z])|t3att?[ae]l|يتعطل|تتعطل|تعطل|تأخير|يتأخر|تتأخر|وقتا?\s+أطول/iu;
const delayLines = (text: string) => text.split('\n').filter((l) => LONGER.test(l));
const without = (text: string, line: string) => text.split('\n').filter((l) => l !== line).join('\n');

const ITEMS = [{ name: 'Veste en jean', variant: null, quantity: 1, unitPrice: 3000 }];
const BEYOND = [{ name: 'Veste en jean', quantity: 1 }];
/** create_order's answers for « Veste en jean » at stock 0, sold beyond its stock — every unit beyond (`all`) or part of the order. */
const recapResult = (all: boolean) => ({ ok: false, error: { code: 'CONFIRMATION_REQUIRED', draft: 'd', core: 'c' }, recapToShow: true, recap: { items: ITEMS, subtotal: 3000, deliveryFee: 400, total: 3400, clientName: 'Amine Benali', clientPhone: '0555123456', wilaya: 'Alger', wilayaAr: 'الجزائر', communeName: 'Bab Ezzouar', address: 'Cité des 200 logements Bt 4', isStopdesk: false, beyondStock: BEYOND, ...(all ? { beyondAll: true } : {}) } });
const placedResult = (all: boolean) => ({ ok: true, number: 'CMD-1042', items: ITEMS, deliveryFee: 400, total: 3400, etaDays: '2–5', beyondStock: BEYOND, ...(all ? { beyondAll: true } : {}) });
const recapOf = (all: boolean) => pendingRecap([{ name: 'create_order', result: recapResult(all) }])!;
const placedOf = (all: boolean) => [{ name: 'create_order', result: placedResult(all) }];

/** The sentence of each language: [part of the order, the whole order]. « msa » = the Arabic text after `withMsaWording`. */
const SENTENCE = {
  fr: ['Une partie de la commande peut prendre un peu plus de temps à être livrée.', 'La commande peut prendre un peu plus de temps à être livrée.'],
  ar: ['جزء من الطلبية يمكن يتعطل شوية في التوصيل.', 'الطلبية يمكن تتعطل شوية في التوصيل.'],
  arabizi: ['Juz2 men la commande ymken yt3atel chwiya f tawsil.', 'La commande ymken tet3atel chwiya f tawsil.'],
  en: ['Part of the order may take a little longer to be delivered.', 'The order may take a little longer to be delivered.'],
} as const;
const LANGS = ['fr', 'ar', 'arabizi', 'en'] as const;

describe('delayNotice « off » (the default) — the server texts say nothing of a delay, in any language', () => {
  it.each(LANGS)('recap, %s: no delay line with the option absent or false; the rest is the recap of « on » without that one line', (lang) => {
    for (const all of [true, false]) {
      const on = orderRecapText(recapOf(all), lang, { delayNotice: true });
      for (const o of [undefined, {}, { delayNotice: false }]) {
        const off = orderRecapText(recapOf(all), lang, o);
        expect(delayLines(off)).toEqual([]);
        expect(off).toBe(without(on, SENTENCE[lang][all ? 1 : 0]));
      }
    }
  });

  it.each(LANGS)('confirmation, %s: no delay line; the number, the items, the fee, the total, the delay « 2 à 5 jours » and the thanks stay', (lang) => {
    for (const all of [true, false]) {
      const on = orderConfirmationText(placedOf(all), lang, { delayNotice: true })!;
      for (const o of [undefined, {}, { delayNotice: false }]) {
        const off = orderConfirmationText(placedOf(all), lang, o)!;
        expect(delayLines(off)).toEqual([]);
        expect(off).toBe(without(on, SENTENCE[lang][all ? 1 : 0]));
        expect(off).toContain('CMD-1042');
        expect(off).toMatch(/2.+5/u);
      }
    }
  });

  it('standard Arabic (fus-ha): the MSA wording of the recap and of the confirmation carries no delay sentence either', () => {
    for (const all of [true, false]) {
      expect(delayLines(withMsaWording(orderRecapText(recapOf(all), 'ar')))).toEqual([]);
      expect(delayLines(withMsaWording(orderConfirmationText(placedOf(all), 'ar')!))).toEqual([]);
    }
  });

  it('a sentence of the model about the delay is still dropped before the recap (and never comes back through it)', () => {
    for (const [reply, lang, said] of [
      ['Merci Amine ! La veste peut prendre un peu plus de temps à être livrée.', 'fr', 'je la prends'],
      ['صحيت أمين! التوصيل يمكن يتعطل شوية.', 'ar', 'نديها'],
      ['Saha Amine! Tawsil ymken yt3atel chwiya.', 'arabizi', 'ndiha'],
      ['Thanks Amine! Delivery may take a little longer.', 'en', 'I take it'],
    ] as const) {
      const r = recapReply(reply, recapOf(true), lang, said);
      expect(delayLines(r.text)).toEqual([]);
      expect(r.text.endsWith(orderRecapText(recapOf(true), lang))).toBe(true);
    }
  });
});

describe('delayNotice « on » — exactly the behaviour of before 21/12', () => {
  it.each(LANGS)('recap, %s: the sentence once, right before the request to answer yes', (lang) => {
    for (const all of [true, false]) {
      const lines = orderRecapText(recapOf(all), lang, { delayNotice: true }).split('\n');
      expect(delayLines(lines.join('\n'))).toEqual([SENTENCE[lang][all ? 1 : 0]]);
      expect(lines.at(-2)).toBe(SENTENCE[lang][all ? 1 : 0]);
    }
  });

  it.each(LANGS)('confirmation, %s: the sentence once, before the thanks', (lang) => {
    for (const all of [true, false]) {
      const lines = orderConfirmationText(placedOf(all), lang, { delayNotice: true })!.split('\n');
      expect(delayLines(lines.join('\n'))).toEqual([SENTENCE[lang][all ? 1 : 0]]);
      expect(lines.at(-2)).toBe(SENTENCE[lang][all ? 1 : 0]);
    }
  });

  it('standard Arabic: « قد يتأخر توصيل جزء من الطلب قليلاً. » in the recap and in the confirmation', () => {
    expect(withMsaWording(orderRecapText(recapOf(false), 'ar', { delayNotice: true }))).toContain('قد يتأخر توصيل جزء من الطلب قليلاً.');
    expect(withMsaWording(orderConfirmationText(placedOf(false), 'ar', { delayNotice: true })!)).toContain('قد يتأخر توصيل جزء من الطلب قليلاً.');
  });

  it('an order with nothing beyond the stock never carries it, whatever the choice', () => {
    const plain = { ...recapResult(false), recap: { ...recapResult(false).recap, beyondStock: undefined } };
    for (const lang of LANGS) {
      expect(delayLines(orderRecapText(pendingRecap([{ name: 'create_order', result: plain }])!, lang, { delayNotice: true }))).toEqual([]);
      expect(delayLines(orderConfirmationText([{ name: 'create_order', result: { ...placedResult(false), beyondStock: undefined } }], lang, { delayNotice: true })!)).toEqual([]);
    }
  });
});

// --- the turn: what the customer receives ----------------------------------------------------------------------------------------------
const model = { id: 'm1', providerId: 'p1', supportsTools: true, inputPricePerM: 1, outputPricePerM: 5, label: 'Haiku', ref: { provider: 'anthropic', modelId: 'claude-haiku-5-5' } } as unknown as RoutedModel;
const routing = { call: async <T>(_c: unknown, fn: (m: RoutedModel, t: number) => Promise<T>) => ({ value: await fn(model, 20_000), model, usedFallback: false }), route: async () => ({ capability: 'text', primary: model, fallback: null, failoverActive: false }) };
const AGENT = { id: 'a', humanHandoffRules: '', handoffKeywords: [], orderFields: [], maxQtyPerOrder: null, maxAmountPerOrder: null, sellAllProducts: true } as never;
const VESTE = { id: 'v1', name: 'Veste en jean', sku: 'VJ', price: 3000, oldPrice: null, description: null, imageUrl: 'x', hasVariants: false, variants: [], also: [], stock: 0, sellOutOfStock: true };
const SAID: Record<(typeof LANGS)[number] | 'msa', string> = {
  fr: 'Bonjour, je commande 1 Veste en jean. Amine Benali, 0555123456, Alger, Bab Ezzouar, Cité des 200 logements Bt 4',
  ar: 'السلام عليكم خويا، نحب نطلب. أمين بن علي، 0555123456، الجزائر، باب الزوار، حي 200 مسكن عمارة 4',
  msa: 'مرحباً، أريد أن أطلب هذا المنتج من فضلك. الاسم: أمين بن علي، الهاتف: 0555123456، الولاية: الجزائر، البلدية: باب الزوار، العنوان: حي 200 مسكن عمارة 4',
  arabizi: 'salam khouya, nheb ncommandi 1 Veste en jean. smiti Amine Benali, 0555123456, Alger, Bab Ezzouar, cité 200 logements bt 4',
  en: 'Hello, I would like to order 1 Veste en jean please. My name is Amine Benali, my phone is 0555123456, Alger, Bab Ezzouar, cité 200 logements Bt 4',
};
/** One turn: the model calls create_order (the registry is replaced by `result`), then writes `sentence`. */
const turnOf = async (way: keyof typeof SAID, result: unknown, o: { shopOptions?: Partial<ShopOptions>; sentence?: string } = {}) => {
  const lang = way === 'msa' ? 'ar' : way;
  const said = SAID[way];
  const gateway = new FakeAiGateway();
  gateway.script('reply', { toolCalls: [{ name: 'create_order', args: { clientName: 'Amine Benali', clientPhone: '0555123456', wilayaId: 16, communeName: 'Bab Ezzouar', address: 'Cité des 200 logements Bt 4', items: [{ productId: 'v1', quantity: 1 }], customerConfirmed: false } }] }, { reply: o.sentence ?? '', intent: 'SALE' });
  const tools = { defsFor: async () => [{ name: 'create_order', description: '', parameters: {} }], forcedHandoff: () => null, soldProductNamed: async () => null, execute: async () => result } as unknown as ToolRegistry;
  const req: TurnRequest = {
    runId: 'r',
    prompt: { system: 'S', messages: [{ role: 'user', content: said }] } as never,
    toolCtx: { workspaceId: 'w', agent: AGENT, conversationId: null, clientId: null, channelId: null, runId: 'r', dryRun: true, customerText: said, customerHistory: said, orderHistory: [], ordering: true, ...(o.shopOptions ? { shopOptions: o.shopOptions } : {}) },
    temperature: 0.5,
    maxTokens: 500,
    deadline: Date.now() + 30_000,
    persist: false,
    guard: buildGuardFacts({ lang, products: [VESTE] as never, shopTexts: [], freeDeliveryThreshold: null, agentName: null, shopName: 'S', customerText: said, answeredBefore: true, freshStart: false }),
  };
  const r = await new AiRunService(gateway, routing as never, tools, {} as never, {} as never, {} as never).turn(req);
  if (!r.ok) throw new Error('turn failed');
  return r.output.reply.replace(/[\u00a0\u202f]/g, ' ');
};
const WAYS = ['fr', 'ar', 'msa', 'arabizi', 'en'] as const;
const HEAD: Record<(typeof WAYS)[number], { recap: string; placed: string }> = {
  fr: { recap: 'Voici le récapitulatif de votre commande', placed: 'est bien enregistrée' },
  ar: { recap: 'هذا ملخص الطلبية:', placed: 'تم تسجيل طلبيتك' },
  msa: { recap: 'هذا ملخص الطلب:', placed: 'تم تسجيل طلبك' },
  arabizi: { recap: 'Hada récap ta3 la commande:', placed: 'tsajlet' },
  en: { recap: 'Here is your order summary:', placed: 'is confirmed' },
};

describe('the turn — French, darija in Arabic letters, standard Arabic, darija in Latin letters, English', () => {
  it.each(WAYS)('%s, default: the recap and the confirmation the customer receives carry no delay sentence (AIS-001 … AIS-010)', async (way) => {
    const recap = await turnOf(way, recapResult(true));
    expect(recap).toContain(HEAD[way].recap);
    expect(delayLines(recap)).toEqual([]);
    const placed = await turnOf(way, placedResult(true));
    expect(placed).toContain(HEAD[way].placed);
    expect(delayLines(placed)).toEqual([]);
  });

  it.each(WAYS)('%s, « off » saved explicitly: the same', async (way) => {
    expect(delayLines(await turnOf(way, recapResult(false), { shopOptions: { delayNotice: 'off' } }))).toEqual([]);
    expect(delayLines(await turnOf(way, placedResult(false), { shopOptions: { delayNotice: 'off' } }))).toEqual([]);
  });

  it.each(WAYS)('%s, « on »: one delay sentence in the recap, one in the confirmation', async (way) => {
    const recap = await turnOf(way, recapResult(true), { shopOptions: { delayNotice: 'on' } });
    expect(recap).toContain(HEAD[way].recap);
    expect(delayLines(recap)).toHaveLength(1);
    const placed = await turnOf(way, placedResult(true), { shopOptions: { delayNotice: 'on' } });
    expect(placed).toContain(HEAD[way].placed);
    expect(delayLines(placed)).toHaveLength(1);
  });

  it('default: the rest of the reply is the reply of « on » without its delay line (two products, one beyond its stock — AIS-011)', async () => {
    const on = await turnOf('fr', recapResult(false), { shopOptions: { delayNotice: 'on' } });
    const off = await turnOf('fr', recapResult(false));
    expect(off).toBe(without(on, SENTENCE.fr[0]));
  });

  it('default: the model’s own sentence about the delay does not reach the customer with the recap', async () => {
    const text = await turnOf('fr', recapResult(true), { sentence: 'Merci Amine ! La veste peut prendre un peu plus de temps à être livrée.' });
    expect(delayLines(text)).toEqual([]);
    expect(text).toContain(HEAD.fr.recap);
  });
});

// --- what the model is told -------------------------------------------------------------------------------------------------------------
describe('the prompt, the tool hint and the guard note follow the choice', () => {
  const product = { ...VESTE, imageKey: 'x', category: null } as never;
  it('prompt line of a product sold beyond its stock: « off » never sends the model to the recap, nor lets it say the delay when asked', () => {
    expect(productBlock(product, 1, 200)).toContain(BEYOND_STOCK_LINE.off);
    expect(productBlock(product, 1, 200, { delayNotice: false })).toContain(BEYOND_STOCK_LINE.off);
    expect(productBlock(product, 1, 200, { delayNotice: true })).toContain(BEYOND_STOCK_LINE.on);
    expect(BEYOND_STOCK_LINE.off).toContain('Never say that its delivery may take longer');
    expect(BEYOND_STOCK_LINE.off).not.toMatch(/the platform says it|you say it only when/u);
    expect(BEYOND_STOCK_LINE.off).toContain('even when the customer asks about the delay');
    // « on »: the line of before 21/12, word for word
    expect(BEYOND_STOCK_LINE.on).toBe('ORDERABLE BEYOND STOCK: take the order whatever the quantity, even out of stock (do not use OUT_OF_STOCK); present it as available. Never say that its delivery may take longer (in plain words or not: never « au-delà du stock », « beyond stock »): the platform says it once in the recap and once in the confirmation, and you say it only when the customer asks about the delay.');
  });

  const ctx = (options?: ShopOptions): PromptContext =>
    ({ agent: { outOfStockBehavior: 'say_unavailable', showMissingVariants: false, policies: {}, customInstructions: '', closingInstructions: null, productCardTemplate: null, humanHandoffRules: null, displayName: null, name: 'Agent' }, workspace: { name: 'S', freeDeliveryThreshold: null, senderWilaya: null, systemMessages: {}, ...(options ? { options } : {}) }, faqs: [], catalogue: { count: 1, full: true, products: [product] }, lang: 'fr', locale: 'fr', now: new Date(), outOfHours: false, unclearStreak: 0, descriptionMax: 200 }) as never;
  it('the catalogue section reads the shop’s options of the turn context (absent ⇒ the default)', () => {
    expect(catalogueSection(ctx())).toContain(BEYOND_STOCK_LINE.off);
    expect(catalogueSection(ctx(DEFAULT_SHOP_OPTIONS))).toContain(BEYOND_STOCK_LINE.off);
    expect(catalogueSection(ctx({ ...DEFAULT_SHOP_OPTIONS, delayNotice: 'on' }))).toContain(BEYOND_STOCK_LINE.on);
  });

  it('check_availability of a product sold beyond its stock: the hint speaks of the recap only for « on »', async () => {
    const reg = Object.assign(Object.create(ToolRegistry.prototype) as object, { catalogue: { byIds: async () => [VESTE] } }) as unknown as ToolRegistry;
    const base: ToolRunContext = { workspaceId: 'w', agent: {} as never, conversationId: null, clientId: null, channelId: null, runId: 'r', callId: 'c', dryRun: true };
    const say = async (shopOptions?: Partial<ShopOptions>) => ((await reg.execute('check_availability', { productId: 'v1', quantity: 3 }, { ...base, ...(shopOptions ? { shopOptions } : {}) })) as { available?: boolean; beyondStock?: boolean; say?: string });
    for (const r of [await say(), await say({ delayNotice: 'off' })]) {
      expect(r).toMatchObject({ available: true, beyondStock: true });
      expect(r.say).toBe('orderable: say it is available, like any product in stock — nothing about a longer delivery');
    }
    expect((await say({ delayNotice: 'on' })).say).toBe('orderable: say it is available — nothing about a longer delivery (the recap says it)');
  });

  it('the guard’s corrective note names a longer delay only for « on »', () => {
    const note = (options?: ShopOptions) => guardInstruction([{ rule: 'unavailable_offer', sentence: 0 }], guardFactsOf({ ...ctx(options), lang: 'fr' }, { customerText: 'vous avez quoi ?', answeredBefore: true, freshStart: false }));
    expect(note()).toContain('NOT IN STOCK NOW: Veste en jean is at stock 0 (orderable only when the customer asks for it):');
    expect(note(DEFAULT_SHOP_OPTIONS)).not.toContain('longer delay');
    expect(note({ ...DEFAULT_SHOP_OPTIONS, delayNotice: 'on' })).toContain('NOT IN STOCK NOW: Veste en jean is at stock 0 (orderable only when the customer asks for it, with a longer delay):');
  });

  it('a tool context without options reads every default', () => {
    expect(optionsOf({})).toEqual(DEFAULT_SHOP_OPTIONS);
    expect(optionsOf({ shopOptions: { delayNotice: 'on' } })).toEqual({ ...DEFAULT_SHOP_OPTIONS, delayNotice: 'on' });
    expect(DEFAULT_SHOP_OPTIONS.delayNotice).toBe('off');
  });
});
