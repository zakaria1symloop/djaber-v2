// PV-DJABER-03 D11 — the value in money of a stock movement (journal, losses and breakage, adjustment dialog).
import { describe, expect, it } from 'vitest';
import { LOSS_REASONS, movementUnitCost, movementValue } from './catalog';

describe('movementUnitCost (D11)', () => {
  it('the cost the stock valuation uses: the variant’s own cost price, else the product’s', () => {
    expect(movementUnitCost(500, 650)).toBe(650);
    expect(movementUnitCost(500, null)).toBe(500);
    expect(movementUnitCost(500)).toBe(500);
  });
  it('a variant cost of 0 is a known cost (it does not fall back to the product)', () => {
    expect(movementUnitCost(500, 0)).toBe(0);
  });
  it('null when no purchase price is known', () => {
    expect(movementUnitCost(null, null)).toBeNull();
    expect(movementUnitCost(undefined)).toBeNull();
  });
});

describe('movementValue (D11)', () => {
  it('quantity × unit cost, signed as the quantity (3 units lost at 500 DA ⇒ −1 500 DA)', () => {
    expect(movementValue(-3, 500)).toBe(-1500);
    expect(movementValue(10, 120)).toBe(1200);
  });
  it('a known cost of 0 gives 0; an unknown cost gives no value at all', () => {
    expect(movementValue(-3, 0)).toBe(0);
    expect(movementValue(-3, null)).toBeNull();
    expect(movementValue(-3, undefined)).toBeNull();
  });
  it('losses and breakage are the two reasons totalled by the journal', () => {
    expect([...LOSS_REASONS]).toEqual(['loss', 'breakage']);
  });
});
