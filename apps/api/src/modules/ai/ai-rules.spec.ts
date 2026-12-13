// Pure rules of the AI pipeline (04-ai-pipeline): language detection, structured output, tool-call ids, credit periods,
// the adapter factory guard and the scriptable fake adapter.
import { CREDIT_COST } from '@djaber/shared';
import { parseFaqText } from '../agents/knowledge.service';
import { averagePackPrice, creditPeriod, exhaustionEta, planCreditPrice, trialPeriod } from '../credits/credit.service';
import { canonicalJson, costUsd, toolCallId } from './ai-run.service';
import { plannedCost } from './ai.constants';
import { conversationLanguage, detectLanguage, formalArabic, languageSwitched, MOROCCAN_WORDS, systemLocale, turnLanguage, WRONG_DARIJA } from './language';
import { createAiGateway } from './provider/ai-gateway.factory';
import { AiProviderError, readInput, withInput, type AiGenerateRequest } from './provider/ai.gateway';
import { FakeAiGateway } from './provider/fake-ai.gateway';
import { LiveAiGateway } from './provider/live-ai.gateway';
import { extractJson, parseReplyOutput, salvageReply } from './structured-output';
import { RUN_TOOLS, TOOL_DEFS, canonicalTool } from './tools/tool-registry';
import { fold, WILAYA_ALIASES } from './tools/wilaya-aliases';

describe('detectLanguage (§3.6)', () => {
  it.each([
    ['بشحال هذا المنتوج؟', 'ar'],
    ['واش عندكم روب ساتان', 'ar'],
    ['salam, chhal robe satin ?', 'arabizi'],
    ['3andkom tawsil l wahran ?', 'arabizi'],
    ['wach kayen had lproduit', 'arabizi'],
    ['n7eb nechri hada', 'arabizi'],
    ['chhal la robe ?', 'arabizi'],
    ['Bonjour, quel est le prix de la robe ?', 'fr'],
    ["c'est combien la livraison", 'fr'],
    ['je veux commander', 'fr'],
    ['Hello, how much is the dress?', 'en'],
    ['do you have this in size M', 'en'],
    ['bonjour نحب نشري robe satin من فضلك', 'mixed'],
  ])('%s ⇒ %s', (text, lang) => {
    expect(detectLanguage(text)).toBe(lang);
  });

  it('an empty or symbol-only text keeps the previous language; the system locale follows the script', () => {
    expect(detectLanguage('', 'ar')).toBe('ar');
    expect(detectLanguage('??', 'arabizi')).toBe('arabizi');
    expect(detectLanguage('👍')).toBeUndefined();
    expect(detectLanguage(null, 'fr')).toBe('fr');
    expect([systemLocale('ar'), systemLocale('arabizi'), systemLocale('mixed'), systemLocale('fr'), systemLocale('en'), systemLocale(undefined, 'ar')]).toEqual(['ar', 'fr', 'fr', 'fr', 'en', 'ar']);
  });
});

describe('turn language (journey 16/11 J05-8)', () => {
  it('a phone number or a name keeps the conversation language, Arabic script included', () => {
    const fr = ['Bonsoir, je veux 2 robes kabyles', 'Livraison à Sétif à domicile', 'Nadia Ferhat'];
    expect(conversationLanguage(fr)).toBe('fr');
    expect(turnLanguage('0770123456', conversationLanguage(fr))).toBe('fr');
    expect(turnLanguage('0770 12 34 56', 'fr')).toBe('fr');
    expect(conversationLanguage(['واش عندكم روب ساتان', 'Nadia Ferhat'])).toBe('ar');
    expect(turnLanguage('Nadia Ferhat', 'ar')).toBe('ar');
    expect(turnLanguage('0661234567', conversationLanguage(['salam, chhal robe satin ?', 'Karima Haddad']))).toBe('arabizi');
  });
  it('a clear switch still switches; a first message with no clue takes the shop language (journey 16/11 J04-2)', () => {
    expect(conversationLanguage(['Bonjour, quel est le prix ?', 'Hello, how much is the dress?'])).toBe('en');
    expect(turnLanguage('Nadia Ferhat', undefined)).toBe('fr');
    expect(turnLanguage('0770123456', undefined)).toBe('fr');
    expect(turnLanguage('Nadia Ferhat', undefined, { agentDefault: 'en' })).toBe('en');
    expect(turnLanguage('Nadia Ferhat', undefined, { agentDefault: 'darija' })).toBe('arabizi');
    expect(turnLanguage('0770123456', undefined, { agentDefault: 'darija' })).toBe('ar');
    expect(turnLanguage('👍', undefined, { agentDefault: 'kabyle', workspaceLocale: 'en' })).toBe('en');
    expect(turnLanguage('ok', undefined, { agentDefault: null, workspaceLocale: 'ar' })).toBe('arabizi');
    expect(conversationLanguage([])).toBeUndefined();
  });
});

describe('journey 16/11 J04-2 — the language of a conversation', () => {
  it('« Bonsoir » and the short French greetings are French, not English', () => {
    for (const t of ['Bonsoir', 'bonsoir !', 'bsr', 'Bjr', 'Slt, vous livrez ?']) expect(turnLanguage(t, undefined, { agentDefault: 'en' })).toBe('fr');
  });
  it('a name, a phone or an address keeps the conversation language (O01, O02, O04)', () => {
    expect(conversationLanguage(['Bonsoir', 'je veux la robe kabyle M', 'Samira Benali', '0661234567'])).toBe('fr');
    expect(conversationLanguage(['slm, ch7al djellaba ?', 'nheb wahda', 'smiti Walid Bouzid', '0770112233', 'wilaya Blida, Boufarik, cite 20 aout villa 3'])).toBe('arabizi');
    expect(conversationLanguage(['Hello, do you have the running shoes in size 42?', 'yes I want them', 'John Benali, 0555987654, Oran, Bir El Djir, cité 1000 logements'])).toBe('en');
    expect(turnLanguage('Sétif, El Eulma, cité 500 logements bloc 12', 'en')).toBe('en');
  });
  it('one word of another language keeps the conversation; two clues switch it (P13)', () => {
    expect(turnLanguage('oui', 'arabizi')).toBe('arabizi');
    expect(turnLanguage('merci', 'en')).toBe('en');
    expect(turnLanguage('thanks', 'fr')).toBe('fr');
    expect(turnLanguage('Bonjour, et pour Blida ?', 'arabizi')).toBe('fr');
    expect(turnLanguage('And to Annaba?', 'ar')).toBe('en');
    expect(turnLanguage('wach kayen M ?', 'fr')).toBe('arabizi');
    expect(turnLanguage('شكرا، و لقسنطينة؟', 'fr')).toBe('ar');
  });
  it('the French recap to an English customer breaks the language rule (O04 T3)', () => {
    expect(languageSwitched('en', 'Merci John, voici le récapitulatif de votre commande, répondez oui')).toBe(true);
  });
});

describe('journey 16/11 J04-3 — formal Arabic and non-Algerian darija', () => {
  it('formal Arabic (MSA) is told apart from darija', () => {
    expect(formalArabic('مرحباً، ما هي طرق الدفع المتاحة؟')).toBe(true);
    expect(formalArabic('هل يمكنني إرجاع المنتج؟')).toBe(true);
    expect(formalArabic('كم مدة التوصيل إلى قسنطينة وكم السعر؟')).toBe(true);
    expect(formalArabic('كاش ما عندكم جلابة؟')).toBe(false);
    expect(formalArabic('شحال التوصيل لوهران؟')).toBe(false);
    expect(formalArabic('السلام عليكم')).toBe(false);
    expect(formalArabic('hello')).toBe(false);
  });
  it.each(['Ma nqderch nconfirmi daba', 'Ila bghiti chi 7aja, ana hna', 'ma kaynch paiement 9bal', 'numéro dyal téléphone', 'بالفلوس ملي يوصلك الطرد', 'ما فماش استرجاع نقدي', 'واخا نسجلها', 'صيفطلي العنوان تاعك', 'nsifetlek la photo'])('Moroccan / Tunisian: « %s »', (t) => expect(MOROCCAN_WORDS.test(t)).toBe(true));
  it.each(['Ih kayen M, t7ebb nsajjel lek ?', 'Makach walou f stock', 'واش تحب حاجة أخرى؟', 'Chhal livraison l Oran : 600 DA', 'machine à laver'])('Algerian: « %s »', (t) => expect(MOROCCAN_WORDS.test(t) || WRONG_DARIJA.test(t)).toBe(false));
  it.each(['Ch7al smitek (ism) l\'commande ?', 'Ch7al numéro dyal téléphone ?', 'Ch7al wilaya t7ebb ?', 'شحال اسمك؟'])('« how much » used for « what »: « %s »', (t) => expect(WRONG_DARIJA.test(t)).toBe(true));
  it('the English answer of the J05-8 report breaks the language rule of a French customer', () => {
    expect(languageSwitched('fr', 'Thanks Karima, got it! What is your full address in Blida?')).toBe(true);
    expect(languageSwitched('fr', 'Merci Karima ! Quelle est votre adresse complète à Blida ?')).toBe(false);
  });
});

describe('structured output (§4.1)', () => {
  const valid = { reply: 'La robe est à 4500 DA.', status: 'OK', intent: 'SALE', productCards: ['p1'], recommendations: [], confidence: 0.9 };
  it('accepts the contract, also inside a code fence or a sentence, and null optional fields', () => {
    expect(parseReplyOutput(JSON.stringify(valid))).toEqual({ ok: true, value: valid });
    expect(parseReplyOutput('```json\n' + JSON.stringify({ ...valid, statusDetail: null, language: 'fr' }) + '\n```')).toEqual({ ok: true, value: { ...valid, language: 'fr' } });
    expect(parseReplyOutput(`Here you go: ${JSON.stringify({ ...valid, reply: 'accolade } dans "le" texte {' })} thanks`).ok).toBe(true);
    expect(extractJson('no object here')).toBeNull();
    expect(extractJson('{"a":{"b":"}"}} trailing')).toBe('{"a":{"b":"}"}}');
  });
  it.each([
    ['plain text', 'Sure! It costs 4500.', 'no_json'],
    ['broken JSON', '{"reply": "x", ', 'no_json'],
    ['invalid JSON', '{reply: x}', 'invalid_json'],
    ['no reply', JSON.stringify({ ...valid, reply: undefined, note: 'x' }), 'schema:reply'],
    ['reply not a text', JSON.stringify({ ...valid, reply: 12 }), 'schema:reply'],
    ['reply an object without text', JSON.stringify({ ...valid, reply: { lang: 'fr' } }), 'schema:reply'],
  ])('malformed: %s', (_name, text, reason) => {
    expect(parseReplyOutput(text)).toEqual({ ok: false, reason });
  });
  // journey retest R11-5 (17/11): a reply in another shape (lines, an object holding the text, another key) or after another object
  it.each([
    ['the text under « answer »', JSON.stringify({ ...valid, reply: undefined, answer: 'x' })],
    ['the reply as lines', JSON.stringify({ ...valid, reply: ['x'] })],
    ['the reply as an object', JSON.stringify({ ...valid, reply: { text: 'x' } })],
    ['the reply object after another object', `${JSON.stringify({ tool: 'search_products' })}\n${JSON.stringify({ ...valid, reply: 'x' })}`],
  ])('R11-5 read: %s', (_name, text) => {
    expect(parseReplyOutput(text)).toEqual({ ok: true, value: { ...valid, reply: 'x' } });
  });

  it('tester report 26/10: an object right in substance is read as it is (missing / extra keys, case, numbers as text, too many cards, too long)', () => {
    const neutral = { status: 'OK', intent: 'OTHER', productCards: [], recommendations: [], confidence: 0.5 };
    expect(parseReplyOutput(JSON.stringify({ reply: 'x' }))).toEqual({ ok: true, value: { reply: 'x', ...neutral } });
    expect(parseReplyOutput(JSON.stringify({ ...valid, status: 'DONE', intent: 'BUY' }))).toEqual({ ok: true, value: { ...valid, status: 'OK', intent: 'OTHER' } });
    expect(parseReplyOutput(JSON.stringify({ ...valid, status: 'handoff', statusDetail: ' customer_request ', intent: 'complaint' }))).toEqual({ ok: true, value: { ...valid, status: 'HANDOFF', statusDetail: 'customer_request', intent: 'COMPLAINT' } });
    expect(parseReplyOutput(JSON.stringify({ ...valid, price: 4500 }))).toEqual({ ok: true, value: valid });
    expect((parseReplyOutput(JSON.stringify({ ...valid, productCards: ['1', '2', '3', '4', '5', '6'] })) as { value: { productCards: string[] } }).value.productCards).toEqual(['1', '2', '3', '4', '5']);
    expect((parseReplyOutput(JSON.stringify({ ...valid, confidence: '0.8' })) as { value: { confidence: number } }).value.confidence).toBe(0.8);
    expect((parseReplyOutput(JSON.stringify({ ...valid, confidence: 85 })) as { value: { confidence: number } }).value.confidence).toBe(0.85);
    expect((parseReplyOutput(JSON.stringify({ ...valid, confidence: 1.4 })) as { value: { confidence: number } }).value.confidence).toBe(1);
    expect((parseReplyOutput(JSON.stringify({ ...valid, reply: 'x'.repeat(2001) })) as { value: { reply: string } }).value.reply).toHaveLength(2000);
    expect((parseReplyOutput(JSON.stringify({ ...valid, language: 'FR', customer: { name: ' Amel ', phone: 550123456, city: 'Oran' } })) as { value: unknown }).value).toMatchObject({ language: 'fr', customer: { name: 'Amel', phone: '550123456' } });
  });

  it('salvageReply: a prose answer or a cut object whose reply is complete; never an empty text or half a reply', () => {
    expect(salvageReply('La robe est à 4500 DA.')).toEqual({ reply: 'La robe est à 4500 DA.', status: 'OK', intent: 'OTHER', productCards: [], recommendations: [], confidence: 0.5 });
    expect(salvageReply('{"reply": "Elle est à \\"4500\\" DA.", "status": "OK", "intent"')?.reply).toBe('Elle est à "4500" DA.');
    expect(salvageReply('{"reply": "Elle est à 45')).toBeNull();
    expect(salvageReply('{"answer": "x"}')).toBeNull();
    expect(salvageReply('   ')).toBeNull();
  });
});

describe('tools (§4.2) and runs (§5)', () => {
  it('tool names are final; aliases resolve; every offered tool has a JSON Schema', () => {
    expect(RUN_TOOLS).toEqual(['search_products', 'get_product', 'check_availability', 'quote_delivery', 'lookup_order', 'add_faq_candidate', 'handoff_to_human', 'create_order', 'cancel_order']);
    expect([canonicalTool('get_shipping_fee'), canonicalTool('get_order_status'), canonicalTool('search_products')]).toEqual(['quote_delivery', 'lookup_order', 'search_products']);
    for (const name of RUN_TOOLS) expect(TOOL_DEFS[name]).toMatchObject({ name, parameters: { type: 'object' } });
    expect((TOOL_DEFS.create_order.parameters as any).required).toEqual(['clientName', 'clientPhone', 'items', 'customerConfirmed']);
    expect((TOOL_DEFS.create_order.parameters as any).properties.customerConfirmed).toEqual({ const: true });
    expect((TOOL_DEFS.handoff_to_human.parameters as any).properties.reason.enum).toContain('order_limits');
  });

  it('the persisted tool-call id depends on the call, not on the provider id: same name + args ⇒ same id, whatever the key order', () => {
    const a = toolCallId('create_order', { items: [{ productId: 'p', quantity: 1 }], clientName: 'A' }, 0);
    expect(toolCallId('create_order', { clientName: 'A', items: [{ quantity: 1, productId: 'p' }] }, 0)).toBe(a);
    expect(toolCallId('create_order', { clientName: 'B', items: [{ productId: 'p', quantity: 1 }] }, 0)).not.toBe(a);
    expect(toolCallId('create_order', { items: [{ productId: 'p', quantity: 1 }], clientName: 'A' }, 1)).not.toBe(a); // the same call asked twice in a run
    expect(toolCallId('get_shipping_fee', { wilayaId: 16 }, 0)).toBe(toolCallId('quote_delivery', { wilayaId: 16 }, 0));
    expect(canonicalJson({ b: 1, a: [{ d: null, c: 'x' }] })).toBe('{"a":[{"c":"x","d":null}],"b":1}');
  });

  it('cost = tokens × price per million; per-turn credits = the highest of text 1 / voice 3 / image 5', () => {
    expect(costUsd({ inputPricePerM: 0.15, outputPricePerM: 0.6 }, { inputTokens: 2000, outputTokens: 500 })).toBe(0.0006);
    expect([plannedCost({ hasAudio: false, hasImage: false }, CREDIT_COST), plannedCost({ hasAudio: true, hasImage: false }, CREDIT_COST), plannedCost({ hasAudio: false, hasImage: true }, CREDIT_COST), plannedCost({ hasAudio: true, hasImage: true }, CREDIT_COST)]).toEqual([1, 3, 5, 5]);
  });

  it('wilaya names are folded (accents, articles, Arabic variants) and common spellings are known', () => {
    expect([fold('Sétif'), fold('El Oued'), fold('wilaya Béjaïa'), fold('الجزائر'), fold('  ORAN ')]).toEqual(['setif', 'oued', 'bejaia', 'جزاير', 'oran']);
    expect([WILAYA_ALIASES.wahran, WILAYA_ALIASES.dzair, WILAYA_ALIASES.stif, WILAYA_ALIASES[fold('قسنطينة')]]).toEqual([31, 16, 19, 25]);
  });
});

describe('credit period (02 §6)', () => {
  it('is the month containing now, anchored on the subscription day (clamped at month ends)', () => {
    const p = (anchor: string, now: string) => {
      const r = creditPeriod(new Date(anchor), new Date(now));
      return [r.start.toISOString(), r.end.toISOString()];
    };
    expect(p('2026-01-15T10:00:00.000Z', '2026-01-20T00:00:00Z')).toEqual(['2026-01-15T10:00:00.000Z', '2026-02-15T10:00:00.000Z']);
    expect(p('2026-01-15T10:00:00.000Z', '2026-03-15T09:59:59Z')).toEqual(['2026-02-15T10:00:00.000Z', '2026-03-15T10:00:00.000Z']);
    expect(p('2026-01-15T10:00:00.000Z', '2026-03-15T10:00:00Z')).toEqual(['2026-03-15T10:00:00.000Z', '2026-04-15T10:00:00.000Z']);
    expect(p('2026-01-31T00:00:00.000Z', '2026-02-28T12:00:00Z')).toEqual(['2026-02-28T00:00:00.000Z', '2026-03-31T00:00:00.000Z']);
    expect(p('2025-10-11T08:00:00.000Z', '2026-10-11T07:00:00Z')).toEqual(['2025-09-11T08:00:00.000Z', '2025-10-11T08:00:00.000Z'].map((_, i) => ['2026-09-11T08:00:00.000Z', '2026-10-11T08:00:00.000Z'][i]));
    expect(p('2026-06-01T00:00:00.000Z', '2026-05-01T00:00:00Z')).toEqual(['2026-06-01T00:00:00.000Z', '2026-07-01T00:00:00.000Z']); // an anchor in the future
  });

  it('projects the exhaustion only inside the running period (journey 16/11 J01-6)', () => {
    const now = new Date('2026-11-16T16:00:00.000Z');
    const periodEnd = new Date('2026-12-16T16:00:00.000Z');
    // 295 left at 0.7 / day = 421 days: after the renewal, not shown
    expect(exhaustionEta({ total: 295, burnPerDay: 0.7, periodEnd }, now)).toBeNull();
    // 300 left at 100 / day = 3 days
    expect(exhaustionEta({ total: 300, burnPerDay: 100, periodEnd }, now)).toBe('2026-11-19T16:00:00.000Z');
    expect(exhaustionEta({ total: 300, burnPerDay: 0, periodEnd }, now)).toBeNull();
    expect(exhaustionEta({ total: 0, burnPerDay: 10, periodEnd }, now)).toBeNull();
    expect(exhaustionEta({ total: 300, burnPerDay: 100, periodEnd, unlimited: true }, now)).toBeNull();
  });

  it('a trial period ends with the trial, not one month after its start (journey 16/11 J12-1)', () => {
    const start = new Date('2026-11-16T19:05:15.000Z');
    const trialEnd = new Date('2026-11-30T19:05:15.000Z');
    const month = creditPeriod(start, new Date('2026-11-20T00:00:00Z'));
    expect(trialPeriod(month, trialEnd)).toEqual({ start, end: trialEnd });
    expect(trialPeriod(month, null)).toEqual(month);
    // a trial end outside the period (already past, or later than a month) leaves it alone
    expect(trialPeriod(month, new Date('2026-11-10T00:00:00Z'))).toEqual(month);
    expect(trialPeriod(month, new Date('2027-01-10T00:00:00Z'))).toEqual(month);
  });

  it('credit prices: plan price per credit and the mean of the packs (journey 16/11 J12-4)', () => {
    const pro = { priceMonthly: 4900, priceYearly: 49000, monthlyCredits: 5000 };
    expect(planCreditPrice({ billingCycle: 'monthly', plan: pro })).toBe(0.98);
    expect(planCreditPrice({ billingCycle: 'none', plan: pro })).toBe(0.98); // trial: the monthly list price
    expect(planCreditPrice({ billingCycle: 'yearly', plan: pro })).toBe(0.82); // 49 000 / 12 / 5 000
    expect(planCreditPrice({ billingCycle: 'none', plan: { priceMonthly: 0, priceYearly: 0, monthlyCredits: 100 } })).toBeNull();
    expect(planCreditPrice({ billingCycle: 'monthly', plan: { ...pro, monthlyCredits: -1 } })).toBeNull();
    expect(planCreditPrice(null)).toBeNull();
    const packs = [{ credits: 500, priceWebDzd: 450 }, { credits: 2000, priceWebDzd: 1500 }, { credits: 6000, priceWebDzd: 3900 }];
    expect(averagePackPrice(packs)).toBe(0.77);
    expect(averagePackPrice([])).toBeNull();
  });
});

describe('AI adapter factory (safety)', () => {
  it('fake by default; `live` is refused in development / test unless AI_ALLOW_LIVE=true', () => {
    expect(createAiGateway({ NODE_ENV: 'test', AI_DRIVER: 'fake', AI_ALLOW_LIVE: false })).toBeInstanceOf(FakeAiGateway);
    expect(createAiGateway({ NODE_ENV: 'production', AI_DRIVER: 'fake', AI_ALLOW_LIVE: false })).toBeInstanceOf(FakeAiGateway);
    expect(() => createAiGateway({ NODE_ENV: 'development', AI_DRIVER: 'live', AI_ALLOW_LIVE: false })).toThrow(/refused in development/);
    expect(() => createAiGateway({ NODE_ENV: 'test', AI_DRIVER: 'live', AI_ALLOW_LIVE: false })).toThrow(/AI_ALLOW_LIVE/);
    expect(createAiGateway({ NODE_ENV: 'development', AI_DRIVER: 'live', AI_ALLOW_LIVE: true })).toBeInstanceOf(LiveAiGateway);
    expect(createAiGateway({ NODE_ENV: 'production', AI_DRIVER: 'live', AI_ALLOW_LIVE: false })).toBeInstanceOf(LiveAiGateway);
    expect(createAiGateway({ NODE_ENV: 'staging', AI_DRIVER: 'live', AI_ALLOW_LIVE: false }).driver).toBe('live');
  });
});

describe('FakeAiGateway', () => {
  const model = { provider: 'openai' as const, modelId: 'gpt-4o-mini', apiKey: null };
  const req = (over: Partial<AiGenerateRequest> = {}): AiGenerateRequest => ({ model, purpose: 'reply', system: '', messages: [{ role: 'user', content: 'Bonjour' }], timeoutMs: 1000, ...over });

  it('is deterministic: the same request gives the same answer', async () => {
    const fake = new FakeAiGateway();
    const a = await fake.generate(req());
    const b = await fake.generate(req());
    expect(a).toEqual(b);
    expect(JSON.parse(a.text)).toMatchObject({ status: 'OK', intent: 'GREETING', language: 'fr' });
    expect(a.usage.inputTokens).toBeGreaterThan(0);
  });

  it('scripts: reply, structured object, raw text, tool calls, error classes, timeouts, a failing model, transcripts', async () => {
    const fake = new FakeAiGateway();
    fake.script('reply', { reply: 'ok', intent: 'INFO' }, { object: { a: 1 } }, { text: 'raw' }, { toolCalls: [{ name: 'search_products', args: { query: 'robe' } }] }, { error: 'provider_rejected' }, { delayMs: 5000, then: { reply: 'late' } }, (r) => ({ reply: `echo ${r.messages.length}` }));
    expect(JSON.parse((await fake.generate(req())).text)).toMatchObject({ reply: 'ok', status: 'OK', intent: 'INFO', productCards: [], confidence: 0.9 });
    expect((await fake.generate(req())).text).toBe('{"a":1}');
    expect((await fake.generate(req())).text).toBe('raw');
    expect(await fake.generate(req())).toMatchObject({ text: '', finishReason: 'tool-calls', toolCalls: [{ name: 'search_products', args: { query: 'robe' }, id: expect.any(String) }] });
    await expect(fake.generate(req())).rejects.toMatchObject({ kind: 'provider_rejected', status: 401 });
    await expect(fake.generate(req())).rejects.toMatchObject({ kind: 'timeout' });
    expect(JSON.parse((await fake.generate(req())).text).reply).toBe('echo 1');
    expect(fake.callsOf('reply')).toHaveLength(7);
    fake.failModel('gpt-4o-mini', 'provider_error', 1);
    await expect(fake.generate(req())).rejects.toBeInstanceOf(AiProviderError);
    await expect(fake.generate(req())).resolves.toBeDefined();
    fake.transcript('bonjour', { error: 'provider_error' });
    expect(await fake.transcribe({ model, audio: Buffer.from('x'), mime: 'audio/mpeg', timeoutMs: 1000 })).toMatchObject({ text: 'bonjour', language: 'fr' });
    await expect(fake.transcribe({ model, audio: Buffer.from('x'), mime: 'audio/mpeg', timeoutMs: 1000 })).rejects.toMatchObject({ kind: 'provider_error' });
    fake.reset();
    expect(fake.calls).toHaveLength(0);
  });

  it('default brain: keywords decide the tool call; tool results become the structured answer', async () => {
    const fake = new FakeAiGateway();
    const tools = RUN_TOOLS.map((n) => TOOL_DEFS[n]);
    const ask = async (text: string) => fake.generate(req({ tools, messages: [{ role: 'user', content: text }] }));
    expect((await ask('combien la robe satin ?')).toolCalls[0]).toMatchObject({ name: 'search_products', args: { query: 'robe satin', limit: 5 } });
    expect((await ask('chhal tawsil l wahran ?')).toolCalls[0]).toMatchObject({ name: 'quote_delivery', args: { wilayaName: 'wahran' } });
    expect((await ask('win rahi la commande ?')).toolCalls[0]).toMatchObject({ name: 'lookup_order' });
    expect((await ask('je veux annuler ma commande')).toolCalls[0]).toMatchObject({ name: 'cancel_order', args: { customerConfirmed: false } });
    expect(JSON.parse((await ask('je veux parler à un humain')).text)).toMatchObject({ status: 'HANDOFF', statusDetail: 'customer_request' });
    expect(JSON.parse((await ask('??')).text)).toMatchObject({ status: 'UNCLEAR' });
    const afterSearch = await fake.generate(req({ tools, messages: [{ role: 'user', content: 'بشحال الروب؟' }, { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'search_products', args: {} }] }, { role: 'tool', toolCallId: 'c1', name: 'search_products', result: { products: [{ id: 'p1', name: 'Robe', price: 4500, stock: 2 }] } }] }));
    expect(JSON.parse(afterSearch.text)).toMatchObject({ status: 'OK', intent: 'SALE', productCards: ['p1'], language: 'ar' });
    expect(JSON.parse(afterSearch.text).reply).toMatch(/[؀-ۿ]/);
  });

  it('non-reply calls carry their input after INPUT_JSON and the fake answers from it', async () => {
    const fake = new FakeAiGateway();
    const r = req({ purpose: 'page_post', messages: [{ role: 'user', content: withInput('Analyse this post.', { caption: 'Robe satin bordeaux - 4 500 DA' }) }] });
    expect(readInput(r)).toEqual({ caption: 'Robe satin bordeaux - 4 500 DA' });
    expect(JSON.parse((await fake.generate(r)).text)).toMatchObject({ isProduct: true, name: 'Robe satin bordeaux', price: 4500 });
    const caption = await fake.generate(req({ purpose: 'caption', messages: [{ role: 'user', content: withInput('Caption', { productName: 'Sac cuir' }) }] }));
    expect(caption.text).toBe('Photo du produit Sac cuir');
  });
});

describe('FAQ text import', () => {
  it('reads "Q: / A:" pairs and question lines followed by their answer', () => {
    expect(parseFaqText('Q: Horaires ?\nR: 9h–18h\n\nس: التوصيل؟\nج: نعم لكل الولايات\n\nPeut-on payer par CCP ?\nOui, avant expédition.\nMerci.\n\nligne orpheline')).toEqual([
      { question: 'Horaires ?', answer: '9h–18h' },
      { question: 'التوصيل؟', answer: 'نعم لكل الولايات' },
      { question: 'Peut-on payer par CCP ?', answer: 'Oui, avant expédition.\nMerci.\nligne orpheline' },
    ]);
    expect(parseFaqText('rien à lire')).toEqual([]);
  });
});
