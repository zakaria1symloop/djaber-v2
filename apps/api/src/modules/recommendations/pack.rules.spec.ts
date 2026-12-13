import { packsOf, packsToOffer, type PackRule } from './pack.rules';

const rule = (id: string, a: string, b: string, discount: number): PackRule => ({ id, productId: a, recommendedId: b, discount });
const line = (productId: string, quantity = 1, unitPrice = 1000) => ({ productId, quantity, unitPrice });

describe('pack rules (R8, CDC §6.6.1)', () => {
  it('both products in the order ⇒ the amount off, once per pair of units', () => {
    const r = [rule('1', 'robe', 'ceinture', 300)];
    expect(packsOf([line('robe', 1, 4500), line('ceinture', 1, 1200)], r)).toEqual({ discount: 300, packs: [{ id: '1', count: 1, amount: 300 }] });
    expect(packsOf([line('robe', 3, 4500), line('ceinture', 2, 1200)], r).discount).toBe(600);
    expect(packsOf([line('robe', 2, 4500)], r)).toEqual({ discount: 0, packs: [] });
  });
  it('a unit counts in one pack only, the best discount first', () => {
    const rules = [rule('1', 'robe', 'ceinture', 300), rule('2', 'robe', 'sac', 500)];
    expect(packsOf([line('robe', 1, 4500), line('ceinture', 1, 1200), line('sac', 1, 6000)], rules).packs).toEqual([{ id: '2', count: 1, amount: 500 }]);
    expect(packsOf([line('robe', 2, 4500), line('ceinture', 1, 1200), line('sac', 1, 6000)], rules).discount).toBe(800);
  });
  it('never more than the cheaper product; two variants of a product count together', () => {
    expect(packsOf([line('robe', 1, 4500), line('ceinture', 1, 200)], [rule('1', 'robe', 'ceinture', 300)]).discount).toBe(200);
    expect(packsOf([line('robe', 1, 4500), line('robe', 1, 4700), line('ceinture', 2, 1200)], [rule('1', 'robe', 'ceinture', 300)]).discount).toBe(600);
  });
  it('offers the missing product, from either side of the rule', () => {
    const rules = [rule('1', 'robe', 'ceinture', 300), rule('2', 'sac', 'robe', 500), rule('3', 'x', 'y', 900)];
    expect(packsToOffer([line('robe')], rules).map((o) => [o.sourceId, o.addId, o.rule.discount])).toEqual([['robe', 'sac', 500], ['robe', 'ceinture', 300]]);
    expect(packsToOffer([line('robe'), line('ceinture'), line('sac')], rules)).toEqual([]);
  });
});
