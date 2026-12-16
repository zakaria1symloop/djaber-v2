import { leftAfterOrder, mergeItems, missingItems, numberLeft, productsNamedInText, reasonOf, type RawItem } from './unfinished-order.rules';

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
