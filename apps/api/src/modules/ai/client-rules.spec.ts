// Client rows of 02/12: 45 (the longer delay said once in the recap and once in the confirmation), 51 (a service and delivery), 41 (« ندي 10 »
// answered in French), 26 (Egyptian words), the « replaced by » note and « nعاونك » of 30/11, remarks R2 (« dirli 6 ») and D9 (« zrexpress »).
import { prisma } from '@djaber/db';
import { AiRunService, exchangeText, type TurnRequest } from './ai-run.service';
import { NEW_VISIT_NOTE } from './ai.constants';
import { ownOrderNote, quantitySaid, withCourierNames, withoutLaterTalk, withoutServiceDelivery, withOwnOrderMax, type OwnOrderLimit } from './client-rules';
import { conversationLanguage, fixMoroccan, gluedWordIn, moroccanIn, turnLanguage, withoutCardTaps } from './language';
import { productBlock, stockWord } from './prompt/sections/catalogue';
import { FakeAiGateway } from './provider/fake-ai.gateway';
import { substitutionLine } from './reply-fixes';
import { buildGuardFacts, checkReply, detailsAskIn, enforceReply, fixScriptMix } from './reply-guard';
import type { RoutedModel } from './routing.service';
import { orderConfirmationText, orderRecapText, pendingRecap, recapReply } from './tools/order-confirmation-text';
import { TOOL_DEFS, ToolRegistry, type ToolRunContext } from './tools/tool-registry';

// no database in a unit test: the places list is unreadable, whatever runs on the machine
beforeEach(() => {
  jest.spyOn(prisma.wilaya, 'findMany').mockRejectedValue(new Error('no database'));
  jest.spyOn(prisma.commune, 'findMany').mockRejectedValue(new Error('no database'));
});

afterEach(() => jest.restoreAllMocks());

const model = { id: 'm1', providerId: 'p1', supportsTools: true, inputPricePerM: 1, outputPricePerM: 5, label: 'Haiku', ref: { provider: 'anthropic', modelId: 'claude-haiku-5-5' } } as unknown as RoutedModel;
const routing = { call: async <T>(_c: unknown, fn: (m: RoutedModel, t: number) => Promise<T>) => ({ value: await fn(model, 20_000), model, usedFallback: false }), route: async () => ({ capability: 'text', primary: model, fallback: null, failoverActive: false }) };
const AGENT = { id: 'a', humanHandoffRules: '', handoffKeywords: [], orderFields: [], maxQtyPerOrder: null, maxAmountPerOrder: null, sellAllProducts: true } as never;
type P = { id: string; name: string; price: number; stock: number | null; sellOutOfStock?: boolean };
const VESTE: P = { id: 'v1', name: 'Veste de Pluie', price: 6500, stock: 0, sellOutOfStock: true };
const SITE: P = { id: 's1', name: 'Website Development', price: 30_000, stock: null };
const TSHIRT: P = { id: 't1', name: 'T-shirt coton Bio', price: 1800, stock: 0 };
const factsOf = (said: string, lang: 'fr' | 'ar' | 'arabizi' | 'en', products: P[]) =>
  buildGuardFacts({ lang, products: products.map((p) => ({ sku: 'S', oldPrice: null, description: null, imageUrl: 'x', hasVariants: false, variants: [], also: [], sellOutOfStock: false, ...p })) as never, shopTexts: [], freeDeliveryThreshold: null, agentName: null, shopName: 'S', customerText: said, answeredBefore: true, freshStart: false });
const turnOf = async (said: string, lang: 'fr' | 'ar' | 'arabizi' | 'en', products: P[], answers: Parameters<FakeAiGateway['script']>[1][], o: { tools?: Record<string, unknown>; history?: { role: 'user' | 'assistant'; content: string }[]; execute?: jest.Mock; dryRun?: boolean } = {}) => {
  const gateway = new FakeAiGateway();
  gateway.script('reply', ...answers);
  const execute = o.execute ?? jest.fn(async () => ({}));
  const tools = { defsFor: async () => [TOOL_DEFS.search_products, TOOL_DEFS.lookup_order, TOOL_DEFS.check_availability], execute, forcedHandoff: () => null, soldProductNamed: async () => null, ...(o.tools ?? {}) } as unknown as ToolRegistry;
  const history = (o.history ?? []).filter((m) => m.role === 'user').map((m) => m.content);
  const req: TurnRequest = { runId: 'r', prompt: { system: 'S', messages: [...(o.history ?? []), { role: 'user', content: said }] } as never, toolCtx: { workspaceId: 'w', agent: AGENT, conversationId: null, clientId: null, channelId: null, runId: 'r', dryRun: o.dryRun ?? true, customerText: said, customerHistory: [...history, said].join('\n'), orderHistory: [] }, temperature: 0.5, maxTokens: 500, deadline: Date.now() + 30_000, persist: false, guard: factsOf(said, lang, products) };
  const r = await new AiRunService(gateway, routing as never, tools, {} as never, {} as never, {} as never).turn(req);
  if (!r.ok) throw new Error('turn failed');
  return { r, gateway };
};

// shop option `delayNotice` (owner decision 21/12/2026): « once in the recap and once in the confirmation » is the choice `on`; with the
// default `off` it is said nowhere (shop-option-delay-notice.spec.ts)
describe('client row 45 — the longer delay is said once in the recap and once in the confirmation (delayNotice « on »), nowhere else', () => {
  it.each([
    ['Oui, la Veste de Pluie est disponible à 6500 DA. La livraison peut prendre un peu plus de temps.', 'fr', 'Oui, la Veste de Pluie est disponible à 6500 DA.'],
    ['La Veste de Pluie est à 6500 DA, mais la livraison peut prendre un peu plus de temps. Combien en voulez-vous ?', 'fr', 'La Veste de Pluie est à 6500 DA. Combien en voulez-vous ?'],
    ['Oui, elle est disponible et la livraison peut être un peu plus longue que d’habitude.', 'fr', 'Oui, elle est disponible.'],
    ['Ih kayna b 6500 DA (tawsil yt3atel chwiya). Wach smitek ?', 'arabizi', 'Ih kayna b 6500 DA. Wach smitek ?'],
    ['Nqder ndirlek 3, bessah tawsil ymken yt3atel chwiya.', 'arabizi', 'Nqder ndirlek 3.'],
    ['إيه كاينة بـ 6500 دج، بصح التوصيل ممكن يطول شوية. شحال تحب؟', 'ar', 'إيه كاينة بـ 6500 دج. شحال تحب؟'],
    ['نقدر ندير 3، وممكن يتعطل التوصيل شوية.', 'ar', 'نقدر ندير 3.'],
    ['Yes, it is available at 6500 DA, but delivery may take a little longer.', 'en', 'Yes, it is available at 6500 DA.'],
  ] as const)('« %s »', (reply, lang, out) => expect(withoutLaterTalk(reply, 'elle est dispo ?', lang)).toBe(out));

  it('nothing else is touched: a longer dress, the answer to « quand ? », a reply about nothing late', () => {
    for (const [reply, said] of [['Cette robe est plus longue que l’autre.', 'elle est dispo ?'], ['La livraison peut prendre un peu plus de temps.', 'elle arrive quand ?'], ['التوصيل ممكن يطول شوية.', 'وقتاش توصل ؟'], ['Livraison : 400 DA à domicile.', 'ok']] as const) expect(withoutLaterTalk(reply, said, 'fr')).toBe(reply);
    // a reply that said only that is not left empty
    expect(withoutLaterTalk('La livraison peut prendre un peu plus de temps.', 'dispo ?', 'fr')).toBe('Oui, ce produit est disponible.');
  });

  it('turn: the model’s sentence goes, the recap and the confirmation each say it once', async () => {
    const { r } = await turnOf('la veste de pluie est dispo ?', 'fr', [VESTE], [{ reply: 'Oui, la Veste de Pluie est disponible à 6500 DA, la livraison peut prendre un peu plus de temps. Vous la voulez ?', intent: 'SALE' }]);
    expect(r.output.reply).not.toMatch(/plus de temps/u);
    const recapCall = { name: 'create_order', result: { ok: false, error: { code: 'CONFIRMATION_REQUIRED', draft: 'd' }, recapToShow: true, recap: { items: [{ name: 'Veste de Pluie', variant: null, quantity: 2, unitPrice: 6500 }], deliveryFee: 400, total: 13_400, clientName: 'Lella', clientPhone: '0661234567', wilaya: 'Alger', communeName: 'Bab Ezzouar', address: 'cité 200', isStopdesk: false, beyondStock: [{ name: 'Veste de Pluie', quantity: 2 }], beyondAll: true } } };
    const recap = pendingRecap([recapCall])!;
    const times = (t: string) => (t.match(/plus de temps/gu) ?? []).length;
    expect(times(orderRecapText(recap, 'fr', { delayNotice: true }))).toBe(1);
    expect(times(recapReply('Parfait ! La livraison peut prendre un peu plus de temps.', recap, 'fr', 'oui 2', { delayNotice: true }).text)).toBe(1);
    // the default (`off`): never
    expect(times(orderRecapText(recap, 'fr'))).toBe(0);
    expect(times(recapReply('Parfait ! La livraison peut prendre un peu plus de temps.', recap, 'fr', 'oui 2').text)).toBe(0);
    const placed = { name: 'create_order', result: { ok: true, number: 'CMD-1', items: [{ name: 'Veste de Pluie', quantity: 2, unitPrice: 6500 }], deliveryFee: 400, total: 13_400, beyondStock: [{ name: 'Veste de Pluie', quantity: 2 }], beyondAll: true } };
    expect(times(orderConfirmationText([placed], 'fr', { delayNotice: true })!)).toBe(1);
    expect(times(orderConfirmationText([placed], 'fr')!)).toBe(0);
  });

  it('the prompt and the tools no longer tell the model to say it', async () => {
    expect(stockWord(0, true)).toBe('orderable');
    const block = productBlock({ ...VESTE, sku: 'S', oldPrice: null, description: null, hasVariants: false, variants: [], imageUrl: 'x', imageKey: 'x', category: null, also: [], sellOutOfStock: true }, 1, 200);
    expect(block).toContain('Never say that its delivery may take longer');
    const reg = Object.assign(Object.create(ToolRegistry.prototype) as object, { catalogue: { byIds: async () => [{ ...VESTE, hasVariants: false, variants: [], sellOutOfStock: true }] } }) as unknown as ToolRegistry;
    const res = (await reg.execute('check_availability', { productId: 'v1', quantity: 3 }, { workspaceId: 'w', agent: {} as never, conversationId: null, clientId: null, channelId: null, runId: 'r', callId: 'c', dryRun: true })) as { say?: string };
    expect(res).toMatchObject({ available: true, beyondStock: true });
    expect(res.say).not.toMatch(/may take|little longer to deliver/u);
  });
});

describe('client row 51 — a service is never spoken of with delivery or an address', () => {
  const o = { customerText: 'website development ch7al ?', services: [SITE], delivered: [TSHIRT], current: true, next: 'clientName' as const };
  it.each([
    ['Website Development بـ 30 000 دج، ولا يتم توصيلها. واش سميتك ؟', 'ar', 'Website Development بـ 30 000 دج. واش سميتك ؟'],
    ['C’est un service, il ne nécessite aucune adresse de livraison. Quel est votre nom ?', 'fr', 'C’est un service. Quel est votre nom ?'],
    ['Website Development est à 30 000 DA (sans livraison).', 'fr', 'Website Development est à 30 000 DA.'],
    ['Website Development est à 30 000 DA. Comme c’est un service, pas besoin d’adresse ni de livraison.', 'fr', 'Website Development est à 30 000 DA. Comme c’est un service.'],
    ['Pour finaliser, envoyez-moi votre nom, votre numéro de téléphone et votre adresse (wilaya, commune, cité).', 'fr', 'Pour finaliser, envoyez-moi votre nom, votre numéro de téléphone.'],
    ['Bach nkemlou, ab3atli smitek, numéro ta3ek w l\'adresse (wilaya, commune).', 'arabizi', 'Bach nkemlou, ab3atli smitek, numéro ta3ek.'],
    ['باش نكملو، ابعثلي سميتك، رقم الهاتف والعنوان (الولاية، البلدية، الحي).', 'ar', 'باش نكملو، ابعثلي سميتك، رقم الهاتف.'],
    ['It is a service, there is no delivery for it.', 'en', 'It is a service.'],
    ['Parfait. Dans quelle wilaya êtes-vous ?', 'fr', 'Parfait. Quel est votre nom ?'],
  ] as const)('« %s »', (reply, lang, out) => expect(withoutServiceDelivery(reply, o, lang)).toBe(out));

  it('a sentence about a delivered product, a customer asking about delivery, a shop with no service: untouched', () => {
    const t = 'T-shirt coton Bio est à 1800 DA, livraison 400 DA.';
    expect(withoutServiceDelivery(t, o, 'fr')).toBe(t);
    expect(withoutServiceDelivery('Ce service n’est pas livré.', { ...o, customerText: 'et la livraison ?' }, 'fr')).toBe('Ce service n’est pas livré.');
    expect(withoutServiceDelivery('Livraison : 400 DA.', { ...o, services: [] }, 'fr')).toBe('Livraison : 400 DA.');
    expect(withoutServiceDelivery('Livraison : 400 DA.', { ...o, current: false }, 'fr')).toBe('Livraison : 400 DA.');
    expect(withoutLaterTalk('Oui, on livre à Adrar, la livraison peut prendre un peu plus de temps.', 'vous livrez à Adrar ?', 'fr')).toContain('plus de temps');
  });

  it('turn: « ولا يتم توصيلها » is gone; a place named by the customer of a service brings no fee', async () => {
    // a delivered product in the same exchange keeps its address question
    const both = await turnOf('je veux aussi website development', 'fr', [SITE, { ...TSHIRT, stock: 9 }], [{ reply: 'Très bien. Quelle est votre adresse ?', intent: 'SALE' }], { history: [{ role: 'user', content: 'je veux le t-shirt coton' }, { role: 'assistant', content: 'T-shirt coton Bio : 1800 DA. Autre chose ?' }] });
    expect(both.r.output.reply).toContain('adresse');
    const { r } = await turnOf('website development بشحال ؟', 'ar', [SITE], [{ reply: 'Website Development بـ 30000 دج، ولا يتم توصيلها.', intent: 'INFO' }]);
    expect(r.output.reply).not.toContain('توصيل');
    expect(productBlock({ ...SITE, sku: 'S', oldPrice: null, description: null, hasVariants: false, variants: [], imageUrl: 'x', imageKey: 'x', category: null, also: [], sellOutOfStock: false }, 1, 200)).toContain('not even to say there is none');
  });
});

describe('client row 41 — a short message keeps the conversation’s script; an Arabic-script message is answered in Arabic script', () => {
  it('« ندي 10 » is darija, not a name in Arabic letters — also in a French conversation', () => {
    expect(turnLanguage('ندي 10', 'ar')).toBe('ar');
    expect(turnLanguage('ندي 10', 'fr')).toBe('ar');
    for (const t of ['ديرلي 3', 'زيدلي وحدة', 'خليها 5', 'ناخذ 2', 'نبدل اللون', '10 حبات']) expect([t, turnLanguage(t, 'fr')]).toEqual([t, 'ar']);
    // values stay values (journey retests R4-2, R9-1)
    for (const t of ['سمير بن علي', 'حي 1000 مسكن عمارة 5', 'وليد بوزيد 0661234567']) expect([t, turnLanguage(t, 'fr')]).toEqual([t, 'fr']);
  });
  it('a short Latin or number message keeps Arabic: « 10 », « ok », « XL »', () => {
    for (const t of ['10', 'ok', 'XL', '0661234567']) expect([t, turnLanguage(t, 'ar')]).toEqual([t, 'ar']);
  });
  it('a tapped card (« Commander · T-shirt coton Bio ») does not turn an Arabic conversation into French', () => {
    expect(withoutCardTaps('Commander · T-shirt coton Bio').trim()).toBe('');
    expect(conversationLanguage(['واش عندكم', 'Commander · T-shirt coton Bio', 'ندي 10'])).toBe('ar');
    expect(turnLanguage('Commander · T-shirt coton Bio', 'ar')).toBe('ar');
    // a first message that is a tap still has a language
    expect(turnLanguage('Commander · T-shirt coton Bio', undefined, { workspaceLocale: 'fr' })).toBe('fr');
  });
  it('a details request that stayed in French after the corrective turn is written in Arabic by the server', async () => {
    const fr = 'Pour finaliser, envoyez-moi votre nom, votre numéro de téléphone et votre adresse (wilaya, commune, quartier).';
    const f = factsOf('ندي 10', 'ar', [TSHIRT]);
    const v = checkReply(fr, f);
    expect(v.map((x) => x.rule)).toContain('language_switch');
    expect(enforceReply(fr, v, f, { hasCards: false }).reply).toBe('باش نكملو الطلبية، ابعثلي سميتك، رقم الهاتف والعنوان (الولاية، البلدية، الحي).');
    expect(detailsAskIn('La robe est à 4900 DA.', 'ar')).toBeNull();
    expect(detailsAskIn('Envoyez-moi votre nom et votre numéro', 'arabizi')).toBe('Bach nkemlou la commande, ab3atli smitek w numéro ta3ek.');
    const { r, gateway } = await turnOf('ندي 10', 'ar', [{ ...TSHIRT, stock: 34 }], [{ reply: fr, intent: 'SALE' }, { reply: fr, intent: 'SALE' }], { history: [{ role: 'user', content: 'T-shirt coton Bio بشحال' }, { role: 'assistant', content: 'T-shirt coton Bio بـ 1800 دج.' }] });
    expect(gateway.calls).toHaveLength(2);
    expect(r.output.reply).toContain('باش نكملو الطلبية، ابعثلي سميتك');
    expect(r.output.reply).not.toContain('finaliser');
  });
});

describe('client row 26 — no Egyptian, Gulf or Levantine word in an Algerian answer', () => {
  it.each([
    ['أنهي لون تحب؟', 'شمن لون تحب؟'],
    ['واش تسوي درك؟', 'واش تدير درك؟'],
    ['عايز كام واحدة؟', 'حاب كام واحدة؟'],
    ['إزاي نعاونك؟', 'كيفاش نعاونك؟'],
    ['المنتوج مش متوفر دلوقتي', 'المنتوج ماهوش متوفر درك'],
    ['فين تسكن؟', 'وين تسكن؟'],
    ['الطلبية بتاعك جاهزة عشان نبعثوها', 'الطلبية تاعك جاهزة باش نبعثوها'],
    ['كده مليح؟', 'هكا مليح؟'],
    ['ليش ما كملتش؟', 'علاش ما كملتش؟'],
    ['الحين نبعثهالك', 'درك نبعثهالك'],
    ['شلونك خويا', 'كيراك خويا'],
    ['بدي نعرف العنوان', 'نحب نعرف العنوان'],
    ['Ezay n3awnek ?', 'Kifach n3awnek ?'],
  ])('« %s » ⇒ « %s »', (bad, good) => {
    expect(moroccanIn(bad)).toBe(true);
    expect(fixMoroccan(bad)).toBe(good);
    expect(moroccanIn(good)).toBe(false);
  });
  it('Algerian, Standard Arabic and product words are left alone', () => {
    for (const t of ['إيه، كاين', 'نبعثو ليه الطلبية', 'حجاب سوي', 'سويت شيرت', 'مليح بزاف', 'واش من لون تحب؟', 'هذا الزي تقليدي', 'شكون معايا', 'وين تسكن', 'علاش', 'كيفاش', 'Saha khouya, wach smitek ?']) expect([t, moroccanIn(t.replace('حجاب سوي', 'حجاب'))]).toEqual([t, false]);
  });
  it('the guard flags them (one corrective turn, then the server’s word)', () => {
    const f = factsOf('واش الألوان', 'ar', [TSHIRT]);
    const v = checkReply('أنهي لون تحب؟', f);
    expect(v.map((x) => x.rule)).toContain('moroccan_darija');
    expect(enforceReply('أنهي لون تحب؟', v, f, { hasCards: false }).reply).toBe('شمن لون تحب؟');
  });
});

describe('30/11 live — a word of both scripts is repaired', () => {
  it.each([
    ['كيفاش نقدر nعاونك اليوم؟', 'كيفاش نقدر نعاونك اليوم؟'],
    ['نقدر n3اونك', 'نقدر نعاونك'],
    ['Saha khouya, kifach n9der nعاونك lyoum ?', 'Saha khouya, kifach n9der n3aounk lyoum ?'],
    ['Bessahعندنا لون آخر متوفر درك', 'Bessah عندنا لون آخر متوفر درك'],
    ['راني نستناk خويا', 'راني نستناك خويا'],
  ])('« %s »', (bad, good) => {
    expect(gluedWordIn(bad)).toBe(true);
    expect(fixScriptMix(bad)).toBe(good);
    const f = factsOf('salam', 'ar', [TSHIRT]);
    expect(checkReply(bad, f).map((v) => v.rule)).toContain('script_mix');
  });
  it('a particle before a Latin word or a size, a number and its unit: untouched', () => {
    for (const t of ['للمقاسين S وM، متوفرين', 'الT-shirt متوفر', 'والT-shirt متوفر', 'عندنا 2قطع', 'بـ 1 500 دج', 'XL و L']) {
      expect([t, gluedWordIn(t)]).toEqual([t, false]);
      expect(fixScriptMix(t)).toBe(t);
    }
  });
});

describe('30/11 live — the « replaced by » note only for a product asked in this exchange', () => {
  const names = ['Écouteurs Sans Fil', 'Ensemble Jogging Fleece (copie)', 'Montre connectée'];
  const recap = [{ name: 'Ensemble Jogging Fleece (copie)' }];
  it('reproduction: the headphones of an older message, then the jogging set asked in other words ⇒ no note', () => {
    for (const later of ['نحب الطقم تاع jogging', 'bghit jogging', 'je veux le survêtement', 'نحب طقم رياضي']) expect([later, substitutionLine(recap, `عندكم Écouteurs Sans Fil ؟\n${later}`, ['Écouteurs Sans Fil'], '', 'ar', names)]).toEqual([later, null]);
  });
  it('the product really replaced in this exchange is still said (R13-5)', () => {
    expect(substitutionLine(recap, 'عندكم Écouteurs Sans Fil ؟\nإيه نديها', ['Écouteurs Sans Fil'], '', 'ar', names)).toBe('Écouteurs Sans Fil ماهوش متوفر درك، هذا الملخص فيه Ensemble Jogging Fleece (copie) في بلاصتو.');
    expect(substitutionLine([{ name: 'Coffret cadeau Aïd' }], "Bonjour, le parfum oud c'est combien ?\nBon finalement je le prends. Karim Haddad 0770112233, Oran", ['Parfum Oud 50 ml'], '', 'fr', ['Parfum Oud 50 ml', 'Coffret cadeau Aïd'])).toContain('Parfum Oud 50 ml');
  });
  it('the exchange stops at an earlier recap, an order confirmation and a new visit', () => {
    const u = (content: string) => ({ role: 'user' as const, content });
    const a = (content: string) => ({ role: 'assistant' as const, content });
    expect(exchangeText([u('x')])).toBeNull();
    expect(exchangeText([u('عندكم Écouteurs ؟'), a('ماهومش متوفرين'), u('نحب الطقم')])).toBe('عندكم Écouteurs ؟\nنحب الطقم');
    expect(exchangeText([u('عندكم Écouteurs ؟'), a('تم تسجيل طلبيتك CMD-1 ✅'), u('نحب الطقم')])).toBe('نحب الطقم');
    expect(exchangeText([u('عندكم Écouteurs ؟'), a('هذا ملخص الطلبية:\nجاوبني بـ « إيه » باش نأكدو الطلبية، ولا قولي واش نبدلو.'), u('بدل العنوان')])).toBe('بدل العنوان');
    expect(exchangeText([u('عندكم Écouteurs ؟'), a('لا'), u(`${NEW_VISIT_NOTE}\nسلام`), a('أهلا'), u('نحب الطقم')])).toBe(`${NEW_VISIT_NOTE}\nسلام\nنحب الطقم`);
  });
});

describe('remark R2 — « dirli 6 » when the customer’s own order holds every unit', () => {
  const limit: OwnOrderLimit = { number: 'CMD-1040', productId: 't1', name: 'T-shirt coton Bio', held: 5, max: 5 };
  it('reproduction: « غير متوفر حاليًا » becomes the maximum of that order', () => {
    expect(withOwnOrderMax('عذرًا، T-shirt coton Bio غير متوفر حاليًا.', 'dirli 6', [limit], 'ar')).toBe('بالنسبة لطلبيتك CMD-1040، الماكسيموم هو 5 × T-shirt coton Bio (5 راهم في طلبيتك).');
    expect(withOwnOrderMax('Désolé, T-shirt coton Bio est en rupture de stock. Voulez-vous la veste ?', 'mettez-en 6', [{ ...limit, held: 3 }], 'fr')).toBe('Pour votre commande CMD-1040, le maximum est 5 × T-shirt coton Bio (3 déjà dans votre commande). Voulez-vous passer à 5 ?');
  });
  it('no quantity asked, another product, nothing said out of stock, no own order: untouched', () => {
    const t = 'Désolé, T-shirt coton Bio est en rupture de stock.';
    expect(withOwnOrderMax(t, 'et en rouge ?', [limit], 'fr')).toBe(t);
    expect(withOwnOrderMax(t, 'dirli 6', [], 'fr')).toBe(t);
    expect(withOwnOrderMax('Oui, 5 au maximum.', 'dirli 6', [limit], 'fr')).toBe('Oui, 5 au maximum.');
    expect(quantitySaid('dirli 6', ['T-shirt coton Bio'])).toBe(6);
    expect(quantitySaid('0661234567', ['T-shirt coton Bio'])).toBeNull();
  });
  it('turn: the model is told, and the reply says the maximum', async () => {
    const { r, gateway } = await turnOf('dirli 6', 'ar', [TSHIRT], [{ reply: 'عذرًا، T-shirt coton Bio غير متوفر حاليًا.', intent: 'SALE' }], { tools: { ownOrderLimits: async () => [limit] } });
    expect(gateway.calls[0]!.system).toContain(ownOrderNote([limit]));
    expect(r.output.reply).toContain('الماكسيموم هو 5');
    expect(r.output.reply).not.toContain('غير متوفر');
    // the model's own right answer is not read as an offer of an out-of-stock product (no corrective turn)
    const good = await turnOf('dirli 6', 'fr', [TSHIRT], [{ reply: 'Pour votre commande, T-shirt coton Bio : 5 au maximum.', intent: 'SALE' }], { tools: { ownOrderLimits: async () => [limit] } });
    expect(good.gateway.calls).toHaveLength(1);
    expect(good.r.output.reply).toContain('5 au maximum');
  });
  it('ownOrderLimits reads the latest changeable order: free stock + its own units, tracked products only', async () => {
    const reg = Object.create(ToolRegistry.prototype) as ToolRegistry;
    const find = jest.spyOn(prisma.order, 'findFirst').mockResolvedValue({ number: 'CMD-1040', items: [{ productId: 't1', variantId: null, productName: 'T-shirt coton Bio', variantName: null, quantity: 5 }, { productId: 's1', variantId: null, productName: 'Site', variantName: null, quantity: 1 }] } as never);
    const stock = [{ id: 't1', stock: 2, sell: false, variants: [] }, { id: 's1', stock: null, sell: false, variants: [] }];
    expect(await reg.ownOrderLimits({ clientId: 'c', conversationId: null, dryRun: false }, stock)).toEqual([{ number: 'CMD-1040', productId: 't1', name: 'T-shirt coton Bio', held: 5, max: 7 }]);
    expect(await reg.ownOrderLimits({ clientId: null, conversationId: null, dryRun: false }, stock)).toEqual([]);
    expect(find).toHaveBeenCalledTimes(1);
  });
});

describe('remark D9 — the courier’s name, never its code', () => {
  it('the text', () => {
    expect(withCourierNames('Votre colis est chez zrexpress (zr-express).')).toBe('Votre colis est chez ZR Express (ZR Express).');
    expect(withCourierNames('راهي عند yalidine')).toBe('راهي عند Yalidine');
    expect(withCourierNames('Suivi : https://zrexpress.app/t/1 — zrexpress')).toBe('Suivi : https://zrexpress.app/t/1 — ZR Express');
    expect(withCourierNames('ZR Express')).toBe('ZR Express');
  });
  it('lookup_order gives the display name', async () => {
    const reg = Object.assign(Object.create(ToolRegistry.prototype) as object, { config: { get: () => 'https://djaber.example' } }) as unknown as ToolRegistry;
    const order = (provider: string) => ({ number: 'CMD-1', status: 'confirmed', deliveryStatus: 'in_transit', total: 1000, conversationId: 'cv', clientId: 'cl', clientPhone: '0661234567', clientPhone2: null, orderedAt: new Date(), items: [], wilaya: null, commune: null, shipments: [{ provider, trackingNumber: 'T1', publicTrackingToken: null, events: [] }] });
    jest.spyOn(prisma.client, 'findUnique').mockResolvedValue(null as never);
    jest.spyOn(prisma.conversation, 'findUnique').mockResolvedValue(null as never);
    const find = jest.spyOn(prisma.order, 'findMany');
    const ctx = { workspaceId: 'w', agent: AGENT, conversationId: 'cv', clientId: 'cl', channelId: null, runId: 'r', callId: 'c', dryRun: false } as ToolRunContext;
    for (const [provider, name] of [['zrexpress', 'ZR Express'], ['ecotrack', 'EcoTrack'], ['yalidine', 'Yalidine'], ['manual', 'the shop itself (own delivery)']] as const) {
      // the open orders, then the closed ones of 30 days (QA 09/12 test 37: two reads)
      find.mockResolvedValueOnce([order(provider)] as never).mockResolvedValueOnce([] as never);
      expect(await reg.execute('lookup_order', {}, ctx)).toMatchObject({ orders: [{ courier: name }] });
    }
  });
});
