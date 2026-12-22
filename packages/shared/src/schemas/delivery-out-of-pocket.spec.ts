// PV-DJABER-03 D10 — what the shop pays out of its pocket on a delivery (fee grid, order page, Statistics › Delivery).
import { describe, expect, it } from 'vitest';
import { deliveryOutOfPocket } from './delivery';

describe('deliveryOutOfPocket (D10)', () => {
  it('courier cost − fee charged to the customer: the shop pays the rest (500 DA charged 400 DA ⇒ 100 DA)', () => {
    expect(deliveryOutOfPocket(500, 400)).toBe(100);
  });
  it('a delivery offered to the customer costs the shop the whole courier fee', () => {
    expect(deliveryOutOfPocket(500, 0)).toBe(500);
  });
  it('a negative amount is a margin the shop keeps: it is returned as such, never clamped to 0', () => {
    expect(deliveryOutOfPocket(350, 400)).toBe(-50);
    expect(deliveryOutOfPocket(400, 400)).toBe(0);
  });
  it('a courier cost of 0 is not a cost (a wilaya the courier does not serve): unknown, not « the shop keeps the fee »', () => {
    expect(deliveryOutOfPocket(0, 400)).toBeNull();
    expect(deliveryOutOfPocket(-1, 400)).toBeNull();
  });
  it('unknown while the courier cost (or the fee) is not known: null, never 0', () => {
    expect(deliveryOutOfPocket(null, 400)).toBeNull();
    expect(deliveryOutOfPocket(undefined, 400)).toBeNull();
    expect(deliveryOutOfPocket(500, null)).toBeNull();
    expect(deliveryOutOfPocket(500, undefined)).toBeNull();
  });
});
