// 04 §22 (workflow test 20/12, NUM-008) — the orders the shop delivered itself without a parcel in the per-courier figures.
import { withOwnDeliveries } from './own-delivery';

const zr = { provider: 'zrexpress' as const, courierAccountId: 'acc-1', displayName: 'ZR Express', sent: 3, delivered: 1, failed: 0, returned: 1, avgDays: 2.5, codCollected: 4000 };
const manual = { provider: 'manual' as const, courierAccountId: null, displayName: 'Livraison propre', sent: 1, delivered: 0, failed: 0, returned: 1, avgDays: null, codCollected: 0 };
const own = { count: 6, cod: 27_000, displayName: 'Livraison propre' };

describe('withOwnDeliveries', () => {
  it('adds them to the line « Livraison propre »: sent and delivered, with the cash taken at the door', () => {
    const rows = withOwnDeliveries([zr, manual], own);
    // 1 returned of 7 — it was « 0 livrée, 1 retournée » (100 % returned) for a shop that had delivered six orders itself
    expect(rows).toEqual([{ ...manual, sent: 7, delivered: 6, codCollected: 27_000 }, zr]);
  });

  it('creates the line when the shop has no manual parcel; the delay stays unknown', () => {
    expect(withOwnDeliveries([zr], own)).toEqual([{ provider: 'manual', courierAccountId: null, displayName: 'Livraison propre', sent: 6, delivered: 6, failed: 0, returned: 0, avgDays: null, codCollected: 27_000 }, zr]);
    expect(withOwnDeliveries([], { ...own, count: 1, cod: 0 })).toEqual([{ provider: 'manual', courierAccountId: null, displayName: 'Livraison propre', sent: 1, delivered: 1, failed: 0, returned: 0, avgDays: null, codCollected: 0 }]);
  });

  it('keeps the delay of the real manual parcels and never touches a courier line', () => {
    const real = { ...manual, sent: 2, delivered: 2, returned: 0, avgDays: 1.5, codCollected: 5000 };
    const rows = withOwnDeliveries([zr, real], { ...own, count: 1, cod: 2000 });
    expect(rows.find((r) => r.provider === 'manual')).toEqual({ ...real, sent: 3, delivered: 3, avgDays: 1.5, codCollected: 7000 });
    expect(rows.find((r) => r.provider === 'zrexpress')).toEqual(zr);
  });

  it('no own delivery ⇒ the rows are returned as they are', () => {
    const rows = [zr, manual];
    expect(withOwnDeliveries(rows, { ...own, count: 0, cod: 0 })).toBe(rows);
  });
});
