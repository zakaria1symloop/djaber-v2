// Shop options of the AI agent (owner decision 21/12/2026): `suggestionCount` (client row 86), `packOffer`, `outOfStockInList`, and what the
// customer reads of an order that waits for its pickup (`shippedWhen: picked_up`). The rules alone; the reply job: test/m5/ai-shop-options.int.spec.ts.
import { DEFAULT_SHOP_OPTIONS, type ShopOptions } from '@djaber/shared';
import { catalogueSection } from './prompt/sections/catalogue';
import { crossSellSection } from './prompt/sections/behaviour';
import { identitySection } from './prompt/sections/identity';
import { openOrdersReply } from './reply-fixes';
import { buildGuardFacts, checkReply, withSoldOutListed } from './reply-guard';
import type { AiLanguage } from './language';
import { withMsaWording } from './msa';
import { waitsForPickup, type OrderCallHistory } from './tools/order-confirmation';
import { historyPacks, historySuggestions, lastOrderIn, suggestionsSince } from './tools/suggestion-memory';

const NOW = Date.parse('2026-12-21T12:00:00Z');
const ago = (min: number) => new Date(NOW - min * 60_000);
const placed = (number: string, min: number, suggest?: string) => ({ name: 'create_order', at: ago(min), result: { ok: true, number, ...(suggest ? { suggest: { id: suggest } } : {}) } });
const recapWith = (id: string, min: number) => ({ name: 'create_order', at: ago(min), result: { ok: false, error: { code: 'CONFIRMATION_REQUIRED' }, recap: { packOffer: { id, sourceId: 'robe', name: id, price: 1200, was: 1500, discount: 300 } } } });

describe('suggestionCount — from when a suggestion counts', () => {
  const last = { number: 'CMD-1', at: ago(60) };
  it('per_order (default): since the last order of the conversation; every one while there is none', () => {
    expect(DEFAULT_SHOP_OPTIONS.suggestionCount).toBe('per_order');
    expect(suggestionsSince('per_order', last, NOW)).toEqual(last.at);
    expect(suggestionsSince('per_order', null, NOW)).toBeNull();
  });
  it('per_day: the last 24 hours, whatever was ordered; per_conversation: always every one', () => {
    expect(suggestionsSince('per_day', last, NOW)).toEqual(ago(24 * 60));
    expect(suggestionsSince('per_conversation', last, NOW)).toBeNull();
  });
  it('the offer sent with the confirmation of the last order counts for what follows it, though its result was stored around the same instant', () => {
    const history: OrderCallHistory = [recapWith('ceinture', 70), placed('CMD-1', 61, 'sac')];
    expect(historySuggestions(history, last.at, last)).toEqual({ suggested: ['sac'], packs: [] });
    expect(historySuggestions(history, null, last)).toEqual({ suggested: ['sac'], packs: ['ceinture'] });
  });
  it('a dry run reads its last order in the history of the session', () => {
    expect(lastOrderIn([placed('TEST-1', 50), recapWith('x', 5), placed('TEST-2', 10)])).toEqual({ number: 'TEST-2', at: ago(10) });
    expect(lastOrderIn([recapWith('x', 5)])).toBeNull();
    expect(lastOrderIn(undefined)).toBeNull();
  });
});

describe('packOffer — the packs of the recaps', () => {
  it('all of the last 2 hours, or only those offered after the last order; the same pack from either side', () => {
    const history: OrderCallHistory = [recapWith('ceinture', 70), recapWith('foulard', 10)];
    expect(historyPacks(history).map((p) => p.id)).toEqual(['ceinture', 'foulard']);
    expect(historyPacks(history, ago(60))).toEqual([{ id: 'foulard', key: 'foulard|robe' }]);
  });
});

const ctx = (options?: Partial<ShopOptions>) =>
  ({
    catalogue: { full: true, count: 0, products: [] },
    workspace: { name: 'Boutique', systemMessages: {}, ...(options ? { options: { ...DEFAULT_SHOP_OPTIONS, ...options } } : {}) },
    agent: { name: 'Yasmine', personality: 'friendly', capabilities: {}, outOfStockBehavior: 'suggest_alternative' },
    lang: 'fr',
    locale: 'fr',
  }) as never;

describe('the prompt follows the choices', () => {
  it.each([
    ['per_order', 'different suggestions for one order', 'never more than once for the same order'],
    ['per_day', 'different suggestions per day', 'never more than once a day'],
    ['per_conversation', 'At most 3 different suggestions in the whole conversation, never the same product twice, never pushed again', 'never more than once in a conversation'],
  ] as const)('suggestionCount %s', (choice, rule, once) => {
    expect(crossSellSection(ctx({ suggestionCount: choice }))).toContain(rule);
    expect(identitySection(ctx({ suggestionCount: choice }))).toContain(once);
    expect(identitySection(ctx({ suggestionCount: choice }))).not.toContain('{SUGGEST_ONCE}');
  });
  it('no options in the context ⇒ the default', () => expect(crossSellSection(ctx())).toBe(crossSellSection(ctx({ suggestionCount: 'per_order' }))));
  // Houssem retest 22/12 (client row 55, PV-DJABER-03 D2): a service tied by a rule was never suggested by the real model (0 of 2)
  it('the related product is asked for after the choice, and a service is named as one', () => {
    const c = ctx() as { catalogue: { products: unknown[] } };
    c.catalogue.products = [{ id: 'p1', name: 'Chemise', also: [{ id: 's1', name: 'Website Development', price: 2000, reason: null, type: 'cross_sell', service: true }, { id: 'p2', name: 'Ceinture', price: 1200, reason: null, type: 'cross_sell' }] }];
    const text = crossSellSection(c as never);
    expect(text).toContain('suggest it ONCE in that same reply');
    expect(text).toContain('a product in stock, one whose STOCK is orderable, or a service');
    expect(text).toContain('- CROSS-SELL [ID:p1] Chemise → [ID:s1] Website Development (service) 2000 DA — often bought together');
    expect(text).toContain('- CROSS-SELL [ID:p1] Chemise → [ID:p2] Ceinture 1200 DA — often bought together');
    expect(text).toContain('a product at « orderable » and a service may be suggested');
  });
  it('the rule on products offered on its own leaves the pairs to their section', () => expect(catalogueSection(ctx())).toContain('a pair of the CROSS-SELL section, when there is one, is suggested as that section says (in stock, orderable or service)'));
  it('outOfStockInList: the model never lists them itself; « hidden » keeps the sentence of before', () => {
    expect(catalogueSection(ctx())).toContain('Only the out-of-stock ones stay out.');
    expect(catalogueSection(ctx({ outOfStockInList: 'hidden' }))).toBe(catalogueSection(ctx()));
    expect(catalogueSection(ctx({ outOfStockInList: 'mentioned' }))).toContain('the platform adds them itself at its end, marked out of stock — never list them yourself');
  });
});

type P = { id: string; name: string; price: number; stock: number | null; sellOutOfStock?: boolean; hasVariants?: boolean; variants?: { id: string; name: string; price: number; stock: number }[] };
const SHELF: P[] = [
  { id: 'p1', name: 'Robe satin', price: 4500, stock: 5 },
  { id: 'p2', name: 'Montre connectée', price: 15900, stock: 3 },
  { id: 'p3', name: 'Sac cuir noir', price: 6200, stock: 0 },
  { id: 'p4', name: 'Montre', price: 3000, stock: 0 },
  { id: 'p5', name: 'Veste en jean', price: 3000, stock: 0, sellOutOfStock: true },
];
const facts = (customerText: string, o: { lang?: AiLanguage; choice?: 'hidden' | 'mentioned'; products?: P[]; full?: boolean } = {}) =>
  buildGuardFacts({
    lang: o.lang ?? 'fr',
    products: (o.products ?? SHELF).map((p) => ({ sku: 'S', oldPrice: null, also: [], description: null, imageUrl: null, hasVariants: false, variants: [], sellOutOfStock: false, ...p })) as never,
    shopTexts: [], freeDeliveryThreshold: null, agentName: null, shopName: 'Boutique', customerText, answeredBefore: true, freshStart: false, catalogueFull: o.full ?? true,
    ...(o.choice ? { shopOptions: { ...DEFAULT_SHOP_OPTIONS, outOfStockInList: o.choice } } : {}),
  });
const plain = (t: string) => t.replace(/[\u00a0\u202f]/g, ' ');
const LIST = 'On a : Robe satin à 4 500 DA, Montre connectée à 15 900 DA et Veste en jean à 3 000 DA. Lequel vous plaît ?';

describe('outOfStockInList — the out-of-stock products at the end of the list', () => {
  it('hidden (default): no fact, the list is untouched, and an out-of-stock product of the model is still taken out', () => {
    for (const choice of [undefined, 'hidden'] as const) {
      const f = facts('quels produits vous avez', { choice });
      expect(f.soldOut).toBeUndefined();
      expect(withSoldOutListed(LIST, f)).toBe(LIST);
    }
  });
  it('mentioned: one marked sentence before the closing question; « Montre » is not hidden by « Montre connectée »; a product sold beyond its stock is no out-of-stock one', () => {
    const f = facts('quels produits vous avez', { choice: 'mentioned' });
    expect(plain(withSoldOutListed(LIST, f))).toBe('On a : Robe satin à 4 500 DA, Montre connectée à 15 900 DA et Veste en jean à 3 000 DA. En rupture de stock pour le moment : Sac cuir noir à 6 200 DA et Montre à 3 000 DA. Lequel vous plaît ?');
    // …and it is never added twice, nor does the guard take the marked sentence out
    const once = withSoldOutListed(LIST, f);
    expect(withSoldOutListed(once, f)).toBe(once);
    expect(checkReply(once, f)).toEqual([]);
  });
  it('the model alone still may not list one as available', () => {
    expect(checkReply('On a Robe satin à 4 500 DA et Sac cuir noir à 6 200 DA.', facts('quels produits vous avez', { choice: 'mentioned' })).map((v) => v.rule)).toContain('unavailable_offer');
  });
  it('in the language of the reply: English, darija in Arabic letters and in Latin letters, standard Arabic', () => {
    const line = (lang: AiLanguage, reply: string, asked: string) => plain(withSoldOutListed(reply, facts(asked, { lang, choice: 'mentioned' })));
    expect(line('en', 'We have Robe satin at 4 500 DA and Montre connectée at 15 900 DA.', 'what do you sell?')).toContain('Out of stock right now: Sac cuir noir at 6 200 DA and Montre at 3 000 DA.');
    expect(line('arabizi', '3andna Robe satin b 4 500 DA w Montre connectée b 15 900 DA.', 'wach 3andkom')).toContain('Makach dork (rupture de stock): Sac cuir noir b 6 200 DA w Montre b 3 000 DA.');
    const ar = line('ar', 'عندنا Robe satin بـ 4 500 دج و Montre connectée بـ 15 900 دج.', 'واش عندكم');
    expect(ar).toContain('ماهمش متوفرين درك: Sac cuir noir بـ 6 200 دج و Montre بـ 3 000 دج.');
    expect(withMsaWording(ar)).toContain('غير متوفرة حالياً: Sac cuir noir');
  });
  it('a list written as lines keeps its lines', () => {
    const f = facts('quels produits vous avez', { choice: 'mentioned' });
    expect(plain(withSoldOutListed('Voici :\n- Robe satin : 4 500 DA\n- Montre connectée : 15 900 DA\n- Veste en jean : 3 000 DA\nLequel vous plaît ?', f)).split('\n').slice(-2)).toEqual(['En rupture de stock pour le moment : Sac cuir noir à 6 200 DA et Montre à 3 000 DA.', 'Lequel vous plaît ?']);
  });
  it('nothing is added to a reply that is no list, to a partial catalogue, to a product already said out of stock, nor past the length of a message', () => {
    expect(withSoldOutListed('La Robe satin est à 4 500 DA.', facts('c’est combien la robe ?', { choice: 'mentioned' }))).toBe('La Robe satin est à 4 500 DA.');
    expect(facts('quels produits vous avez', { choice: 'mentioned', full: false }).soldOut).toBeUndefined();
    const f = facts('quels produits vous avez', { choice: 'mentioned', products: SHELF.filter((p) => p.id !== 'p4') });
    const said = `${LIST.replace(' Lequel vous plaît ?', '')} Le Sac cuir noir est en rupture.`;
    expect(withSoldOutListed(said, f)).toBe(said);
    expect(withSoldOutListed(LIST, facts('quels produits vous avez', { choice: 'mentioned' }), 120)).toBe(LIST);
  });
  it('a shop with one product left: the question for the list is enough', () => {
    const f = facts('quels produits vous avez', { choice: 'mentioned', products: [SHELF[0]!, SHELF[2]!] });
    expect(plain(withSoldOutListed('On a la Robe satin à 4 500 DA.', f))).toBe('On a la Robe satin à 4 500 DA. En rupture de stock pour le moment : Sac cuir noir à 6 200 DA.');
  });
});

describe('« où est ma commande ? » while the parcel waits for its pickup (shippedWhen: picked_up)', () => {
  const o = (number: string, status: string, deliveryStatus: string) => ({ number, status, deliveryStatus, trackingUrl: 'https://djaber.test/s/x', orderedAt: '2026-12-01 10:00 (Algeria time)' });
  const lookup = [{ args: {}, result: { orders: [o('CMD-2', 'preparing', 'sent'), o('CMD-1', 'shipped', 'sent')] } }];
  it('« Confirmée » / « En préparation » with a parcel not picked up waits; an order « Expédiée », or one with no parcel, does not', () => {
    expect([['confirmed', 'sent'], ['preparing', 'sent'], ['shipped', 'sent'], ['preparing', 'not_sent'], ['preparing', 'in_transit'], ['new', 'not_sent']].map(([status, deliveryStatus]) => waitsForPickup({ status, deliveryStatus }))).toEqual([true, true, false, false, false, false]);
  });
  it.each([
    ['fr', 'où est ma commande ?', '• CMD-2 (01/12/2026) : en préparation', '• CMD-1 (01/12/2026) : remise au livreur'],
    ['en', 'where is my order?', '• CMD-2 (01/12/2026): being prepared', '• CMD-1 (01/12/2026): with the courier'],
    ['arabizi', 'win rahi la commande ta3i', '• CMD-2 (01/12/2026): rahi tet7adder', '• CMD-1 (01/12/2026): '],
    ['ar', 'وين راهي الطلبية نتاعي ?', '• CMD-2 (01/12/2026): ', '• CMD-1 (01/12/2026): '],
  ] as const)('%s: being prepared and no link; the shipped one keeps its state and its link', (lang, ask, waiting, shipped) => {
    const lines = openOrdersReply('…', ask, lookup, lang)!.split('\n');
    const a = lines.find((l) => l.includes('CMD-2'))!;
    const b = lines.find((l) => l.includes('CMD-1'))!;
    expect(a).toContain(waiting);
    expect(a).not.toContain('https://');
    expect(b).toContain(shipped);
    expect(b).toContain('https://djaber.test/s/x');
    if (lang === 'ar') expect(a).toBe(openOrdersReply('…', ask, [{ args: {}, result: { orders: [o('CMD-2', 'preparing', 'not_sent'), o('CMD-1', 'shipped', 'sent')] } }], 'ar')!.split('\n').find((l) => l.includes('CMD-2')));
  });
});
