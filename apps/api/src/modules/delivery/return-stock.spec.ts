// DLV-048 (workflow test 20/12) — what the return of an order did to the stock, read from the stock journal.
import { returnStockFrom } from './return-stock';

const out = { type: 'out', reason: 'order_created' };
const back = { type: 'return', reason: 'order_returned' };

describe('returnStockFrom', () => {
  it('returned with restock: the units came back', () => {
    expect(returnStockFrom('returned', [out, back])).toBe('restored');
  });

  it('returned without restock: the units the order took stay out — also for the returns made when a « perte » line was written', () => {
    expect(returnStockFrom('returned', [out])).toBe('not_restored');
    expect(returnStockFrom('returned', [out, { type: 'adjustment_out', reason: 'loss' }])).toBe('not_restored');
    // a line removed from the order before it was shipped gave its unit back (`order_cancelled`): that is not the return
    expect(returnStockFrom('returned', [out, out, { type: 'return', reason: 'order_cancelled' }])).toBe('not_restored');
  });

  it('nothing tracked was taken, or the order is not returned: nothing to say', () => {
    expect(returnStockFrom('returned', [])).toBeNull();
    expect(returnStockFrom('delivered', [out])).toBeNull();
    expect(returnStockFrom('cancelled', [out, { type: 'return', reason: 'order_cancelled' }])).toBeNull();
  });
});
