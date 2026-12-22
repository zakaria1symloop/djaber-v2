// ORD-004 / ORD-015 (workflow test 20/12) — 04 §3: a `new` order holds its units only on a product with tracked stock that
// is not sold out of stock; the reserved quantity of the screens follows the same rule as `StockService.reserve`.
import { holdsStock } from './stock.service';

describe('ORD-004 — which products hold units for a new order', () => {
  it('tracked stock, not sold out of stock: units are held', () => {
    expect(holdsStock({ trackStock: true, sellOutOfStock: false })).toBe(true);
  });
  it('« Accepter les commandes en rupture de stock »: nothing is held, so nothing reserved is shown', () => {
    expect(holdsStock({ trackStock: true, sellOutOfStock: true })).toBe(false);
  });
  it('a service (no tracked stock) holds nothing, whatever the flag', () => {
    expect(holdsStock({ trackStock: false, sellOutOfStock: false })).toBe(false);
    expect(holdsStock({ trackStock: false, sellOutOfStock: true })).toBe(false);
  });
});
