// PV Djaber 28/12/2026 point 4 — the reduction given at the confirmation call (`reductionPreview`).
import { describe, expect, it } from 'vitest';
import type { Order } from './contracts';
import { reductionPreview } from './logic';

const item = (unitPrice: number, quantity: number, costPrice: number | null) => ({ unitPrice, quantity, costPrice }) as Order['items'][number];
// products 10 000 DA (2 × 5 000), cost 6 000 DA, discount 0, fee 500 ⇒ total 10 500
const order = { subtotal: 10_000, discount: 0, total: 10_500, items: [item(5_000, 2, 3_000)] } as Pick<Order, 'subtotal' | 'discount' | 'total' | 'items'>;

describe('reductionPreview (PV 28/12 point 4)', () => {
  it('a fixed amount: new total, what the merchant gives, the margin left', () => {
    expect(reductionPreview(order, { kind: 'amount', value: '1000' })).toEqual({ amount: 1_000, total: 9_500, error: null, marginBefore: 4_000, marginAfter: 3_000 });
  });
  it('a percentage of the products (the delivery fee is not reduced)', () => {
    expect(reductionPreview(order, { kind: 'percent', value: '10' })).toMatchObject({ amount: 1_000, total: 9_500 });
    // the percentage applies after the discount already given
    expect(reductionPreview({ ...order, discount: 2_000, total: 8_500 }, { kind: 'percent', value: '10' })).toMatchObject({ amount: 800, total: 7_700, marginBefore: 2_000, marginAfter: 1_200 });
  });
  it('below the cost: a negative margin (selling at a loss)', () => {
    expect(reductionPreview(order, { kind: 'amount', value: '5000' }).marginAfter).toBe(-1_000);
  });
  it('empty ⇒ no reduction; more than the products or 100 % ⇒ refused', () => {
    expect(reductionPreview(order, { kind: 'amount', value: '' })).toMatchObject({ amount: 0, total: 10_500, error: null });
    expect(reductionPreview(order, { kind: 'amount', value: '10001' })).toMatchObject({ amount: 0, error: 'validation.range' });
    expect(reductionPreview(order, { kind: 'percent', value: '101' })).toMatchObject({ amount: 0, error: 'validation.range' });
    expect(reductionPreview(order, { kind: 'percent', value: '100' })).toMatchObject({ amount: 10_000, total: 500, error: null });
  });
  it('a line without cost price ⇒ no margin shown', () => {
    expect(reductionPreview({ ...order, items: [item(5_000, 2, null)] }, { kind: 'amount', value: '500' })).toMatchObject({ amount: 500, marginBefore: null, marginAfter: null });
  });
});
