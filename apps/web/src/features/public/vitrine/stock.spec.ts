// Vitrine, stock section: what stands on the shelves is what the labels say (15-vitrine §6).
import { describe, expect, it } from 'vitest';
import { MOVES, SHELVES, STOCK_STEPS, cashAt, lowAt, movesAt, placesOf, stockAt } from './stock';

const steps = Array.from({ length: STOCK_STEPS.length }, (_, i) => i);

describe('vitrine section 5: the shelves (15-vitrine §6)', () => {
  it('has one step for the full shelves, one per movement, one for the end', () => {
    expect(STOCK_STEPS).toHaveLength(MOVES.length + 2);
  });
  it('changes one product at a time, by the quantity written in the list', () => {
    MOVES.forEach((m, i) => {
      for (const { id } of SHELVES) expect(stockAt(id, i + 1) - stockAt(id, i)).toBe(m.product === id ? m.quantity : 0);
      expect(movesAt(i + 1)[0]).toMatchObject(m);
    });
    expect(SHELVES.map((x) => stockAt(x.id, steps.at(-1)!))).toEqual([2, 3, 8, 9]);
  });
  it('never shows more products than there are places, and never less than none', () => {
    for (const { id } of SHELVES) for (const step of steps) expect(stockAt(id, step)).toBeGreaterThanOrEqual(0);
    for (const { id } of SHELVES) for (const step of steps) expect(stockAt(id, step)).toBeLessThanOrEqual(placesOf(id));
  });
  it('gives the alert when the stock is not above its minimum (CAT-09), and takes it away when goods arrive', () => {
    expect(steps.map((x) => lowAt('perfume', x))).toEqual([false, false, true, true, true, true]);
    expect(steps.map((x) => lowAt('cream', x))).toEqual([true, true, true, true, false, false]);
    const alert = MOVES.findIndex((m) => m.id === 'alert');
    expect(lowAt(MOVES[alert]!.product, alert)).toBe(true);
  });
  it('puts the counter sale into the cash register', () => {
    expect(cashAt(2) - cashAt(1)).toBe(2 * SHELVES.find((x) => x.id === 'perfume')!.price);
    expect(cashAt(5)).toBe(cashAt(2));
  });
  it('names every line of the list once', () => {
    const keys = movesAt(MOVES.length).map((m) => m.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
