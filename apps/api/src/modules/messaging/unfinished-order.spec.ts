import { DEFAULT_SHOP_OPTIONS, SHOP_OPTION_CHOICES, UNFINISHED_ORDER_NEW_REQUEST_HOURS } from '@djaber/shared';
import { answeredByOrder, leftAfterOrder, mergeItems, missingItems, numberLeft, productsNamedInText, reasonOf, silentTooLong, startsNewRequest, type RawItem } from './unfinished-order.rules';

const item = (productId: string, o: Partial<RawItem> = {}): RawItem => ({ productId, variantId: null, quantity: 1, missing: false, available: null, ...o });
const STOCK = [
  { id: 'robe', stock: 4, sell: false, variants: [] },
  { id: 'sac', stock: 0, sell: false, variants: [] },
  { id: 'abaya', stock: 5, sell: false, variants: [{ id: 'm', stock: 0 }, { id: 'l', stock: 5 }] },
  { id: 'voile', stock: 0, sell: true, variants: [] },
  { id: 'retouche', stock: null, sell: false, variants: [] },
];
const PRODUCTS = [{ id: 'robe', name: 'Robe satin' }, { id: 'sac', name: 'Sac cuir noir' }, { id: 'abaya', name: 'Abaya lin' }, { id: 'voile', name: 'Voile soie' }];
const missing = (o: Partial<Parameters<typeof missingItems>[0]>) => missingItems({ tools: [], chosen: [], text: '', stock: STOCK, products: PRODUCTS, ...o });

describe('unfinished orders (ORD-13, client rows 55 / 88)', () => {
  it('a number left is the customer’s, never the number of a message looking for an order', () => {
    expect(numberLeft('Salam, 0555 12 34 56')).toBe('0555123456');
    expect(numberLeft('أعطوني قائمة المنتجات\n٠٦٦١٢٣٤٥٦٧')).toBe('0661234567');
    expect(numberLeft('je cherche ma commande, numero 0554123456')).toBeNull();
    expect(numberLeft('2 robes svp')).toBeNull();
    expect(numberLeft(null)).toBeNull();
  });
  it('a product out of stock, or a quantity above the stock, is missing — not one sold beyond its stock, nor a service', () => {
    expect(missing({ text: 'Vous avez le sac cuir noir ?' })).toEqual([item('sac', { missing: true, available: 0 })]);
    expect(missing({ chosen: [{ productId: 'robe', variantId: null, quantity: 10 }] })).toEqual([item('robe', { quantity: 10, missing: true, available: 4 })]);
    expect(missing({ chosen: [{ productId: 'abaya', variantId: 'm', quantity: 1 }], text: 'abaya lin en M' })).toEqual([item('abaya', { variantId: 'm', missing: true, available: 0 })]);
    expect(missing({ chosen: [{ productId: 'robe', variantId: null, quantity: 4 }, { productId: 'voile', variantId: null, quantity: 3 }, { productId: 'retouche', variantId: null, quantity: 2 }] })).toEqual([]);
    expect(missing({ text: 'Vous avez la robe satin ?' })).toEqual([]);
  });
  it('QA 14/12 G1: names told apart by one letter — « Nike C » asked is not « Nike A » out of stock', () => {
    const nikes = [{ id: 'a', name: 'QA 02/12 Nike A' }, { id: 'c', name: 'QA 02/12 Nike C' }];
    const stock = [{ id: 'a', stock: 0, sell: false, variants: [] }, { id: 'c', stock: 3, sell: false, variants: [] }];
    expect(missingItems({ tools: [], chosen: [], text: 'نحب qa 02/12 Nike C', stock, products: nikes })).toEqual([]);
    expect(missingItems({ tools: [], chosen: [], text: 'kayen QA 02/12 nike a ?', stock, products: nikes })).toEqual([item('a', { missing: true, available: 0 })]);
    // « nike » alone names both: ambiguous, nothing is put on the row
    expect(missingItems({ tools: [], chosen: [], text: 'wach kayen nike ?', stock, products: nikes })).toEqual([]);
    expect(productsNamedInText('la robe satin svp', [{ id: 'r', name: 'Robe' }, { id: 'rs', name: 'Robe satin' }]).map((p) => p.id)).toEqual(['rs']);
    // two products named, both checked
    expect(missing({ text: 'le sac cuir noir et la robe satin' }).map((x) => x.productId)).toEqual(['sac']);
  });
  it('the refusals of the tools count, with the quantity asked; a change of the customer’s own order does not', () => {
    expect(missing({ tools: [{ name: 'check_availability', result: { ok: true, productId: 'robe', quantity: 9, available: false, availableQuantity: 4 } }] })).toEqual([item('robe', { quantity: 9, missing: true, available: 4 })]);
    expect(missing({ tools: [{ name: 'create_order', args: { items: [{ productId: 'robe', quantity: 7 }] }, result: { ok: false, error: { code: 'ORDER_INSUFFICIENT_STOCK', productId: 'robe', available: 4 } } }] })).toEqual([item('robe', { quantity: 7, missing: true, available: 4 })]);
    expect(missing({ tools: [{ name: 'check_availability', result: { ok: true, productId: 'robe', quantity: 9, available: false, asChangeOf: 'CMD-1', availableQuantity: 6 } }] })).toEqual([]);
    expect(missing({ tools: [{ name: 'check_availability', result: { ok: true, productId: 'robe', quantity: 1, available: true } }] })).toEqual([]);
  });
  it('the cart follows the customer; a missing product stays until they take a quantity the shop has', () => {
    const short = item('robe', { quantity: 10, missing: true, available: 4 });
    expect(mergeItems([], [item('robe')], [])).toEqual([item('robe')]);
    expect(mergeItems([item('robe')], [item('abaya')], [])).toEqual([item('abaya')]);
    expect(mergeItems([item('robe')], [], [])).toEqual([item('robe')]);
    expect(mergeItems([], [item('robe', { quantity: 10 })], [short])).toEqual([short]);
    expect(mergeItems([short], [item('abaya')], [])).toEqual([item('abaya'), short]);
    expect(mergeItems([short], [item('robe', { quantity: 4 })], [])).toEqual([item('robe', { quantity: 4 })]);
  });
  it('reason and what an order leaves', () => {
    expect(reasonOf([], false)).toBe('contact');
    expect(reasonOf([], true)).toBe('cart');
    expect(reasonOf([item('robe')], false)).toBe('cart');
    expect(reasonOf([item('robe'), item('sac', { missing: true })], true)).toBe('out_of_stock');
    expect(leftAfterOrder([item('robe', { missing: true }), item('sac', { missing: true }), item('abaya')], ['robe'])).toEqual([item('sac', { missing: true })]);
  });
});

// Shop option `unfinishedOrderRows` (owner decision 21/12/2026, client row 88, PV-01 R4 / R5): the rules of the choice « per_request ».
// With « per_conversation » the service calls none of them: one open row per conversation, as before (AT-ORD-32h).
describe('unfinished orders — shop option unfinishedOrderRows « per_request » (client row 88)', () => {
  const T0 = new Date('2026-12-21T09:00:00Z');
  const later = (hours: number) => new Date(T0.getTime() + hours * 3_600_000);
  const row = (o: Partial<Parameters<typeof startsNewRequest>[0]> = {}) => ({ lastActivityAt: T0, recapShown: false, items: [item('robe')], ...o });

  it('the option: « per_request » is the default, « per_conversation » the other choice; the silence is 6 h', () => {
    expect(SHOP_OPTION_CHOICES.unfinishedOrderRows).toEqual(['per_request', 'per_conversation']);
    expect(DEFAULT_SHOP_OPTIONS.unfinishedOrderRows).toBe('per_request');
    expect(UNFINISHED_ORDER_NEW_REQUEST_HOURS).toBe(6);
  });
  it('(a) 6 h of silence on the row: what the customer asks next is another request, whatever the product', () => {
    expect(silentTooLong(T0, later(5.99))).toBe(false);
    expect(silentTooLong(T0, later(6))).toBe(true);
    // a message dated before the row's last activity (delivered late) is no silence
    expect(silentTooLong(T0, later(-1))).toBe(false);
    expect(startsNewRequest(row(), { at: later(1), asked: [item('sac')] })).toBe(false);
    expect(startsNewRequest(row(), { at: later(8 * 24), asked: [item('sac')] })).toBe(true);
    // the same product asked again 8 days later is a new request too, and so is a turn without a product (the row takes nothing more)
    expect(startsNewRequest(row(), { at: later(8 * 24), asked: [item('robe')] })).toBe(true);
    expect(startsNewRequest(row(), { at: later(7), asked: [] })).toBe(true);
  });
  it('(b) the recap was shown: products none of which is on the row are another request; one of them on it is the same request', () => {
    const shown = row({ recapShown: true, items: [item('robe'), item('sac', { missing: true })] });
    expect(startsNewRequest(shown, { at: later(1), asked: [item('abaya')] })).toBe(true);
    expect(startsNewRequest(shown, { at: later(1), asked: [item('abaya'), item('robe')] })).toBe(false);
    // another size of a product of the row, or the product that was missing on it
    expect(startsNewRequest(shown, { at: later(1), asked: [item('robe', { variantId: 'l' })] })).toBe(false);
    expect(startsNewRequest(shown, { at: later(1), asked: [item('sac', { missing: true })] })).toBe(false);
    // nothing asked in this turn (« d'accord », an address): the row stays the request
    expect(startsNewRequest(shown, { at: later(1), asked: [] })).toBe(false);
    // no recap yet: the row keeps accumulating, as before
    expect(startsNewRequest(row(), { at: later(1), asked: [item('abaya')] })).toBe(false);
    // a recap whose products the row never got: what comes now is taken as that request
    expect(startsNewRequest(row({ recapShown: true, items: [] }), { at: later(1), asked: [item('abaya')] })).toBe(false);
  });
  it('an order closes the rows of the products it holds; a request for another product stays; a single row behaves as before', () => {
    const r = (id: string, conversationId: string, day: number, items: RawItem[]) => ({ id, conversationId, createdAt: later(day * 24), items });
    const ids = (rows: { id: string }[]) => rows.map((x) => x.id);
    const old = r('sac-8-days-ago', 'c1', 0, [item('sac', { missing: true })]);
    const today = r('robe-today', 'c1', 8, [item('robe')]);
    // client row 88: the robe ordered today leaves the bag asked 8 days ago where it is
    expect(ids(answeredByOrder([old, today], ['robe']))).toEqual(['robe-today']);
    // « Créer la commande » on the older row once the bag is back: that row, not the robe's
    expect(ids(answeredByOrder([old, today], ['sac']))).toEqual(['sac-8-days-ago']);
    // the same product asked twice (the customer came back after the silence), and a number left before: answered together
    const number = r('number-left', 'c1', 1, []);
    const again = r('robe-again', 'c1', 9, [item('robe'), item('abaya')]);
    expect(ids(answeredByOrder([old, number, today, again], ['robe']))).toEqual(['number-left', 'robe-today', 'robe-again']);
    // an order for something no row lists (typed by the team): the newest row of the conversation, as with one row
    expect(ids(answeredByOrder([old, today], ['voile']))).toEqual(['robe-today']);
    expect(ids(answeredByOrder([today], ['voile']))).toEqual(['robe-today']);
    expect(ids(answeredByOrder([old], ['robe']))).toEqual(['sac-8-days-ago']);
    // each conversation of the customer on its own
    const other = r('other-page', 'c2', 2, [item('abaya')]);
    expect(ids(answeredByOrder([old, today, other], ['robe']))).toEqual(['robe-today', 'other-page']);
  });
});
