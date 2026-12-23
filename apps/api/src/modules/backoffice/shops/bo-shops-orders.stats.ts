// Figures of one shop's orders over a period (back office V3, spec 15 §5.2, frame BO-02i): a pure assembly of the counts the
// service reads, so the rules are tested without a database. Rates follow 04 §22: « Taux de livraison » = delivered ÷ the
// orders that left the shop in the period (`shippedCohort`), « retours » = returned ÷ (delivered + returned).
import { OrderStatusValues, boShopsPct, type BoShopsOrdersStatsDto } from '@djaber/shared';

export type BoShopsOrdersCounts = {
  period: { from: string; to: string };
  /** orders placed in the period, per status */
  byStatus: { status: string; count: number }[];
  /** orders placed in the period with a confirmation date */
  confirmed: number;
  /** total (DZD) of the delivered orders placed in the period */
  deliveredTotal: number;
  /** orders that left the shop in the period, and those of them delivered today (04 §22) */
  cohort: { shipped: number; delivered: number };
  /** parcels created in the period, per courier and parcel status */
  parcels: { provider: string; status: string; count: number }[];
};

export function boShopsOrdersStats(c: BoShopsOrdersCounts): BoShopsOrdersStatsDto {
  const byStatus = Object.fromEntries(OrderStatusValues.map((s) => [s, 0])) as BoShopsOrdersStatsDto['byStatus'];
  for (const r of c.byStatus) if (r.status in byStatus) byStatus[r.status as keyof typeof byStatus] += r.count;
  const orders = Object.values(byStatus).reduce((a, b) => a + b, 0);
  const couriers = new Map<string, { parcels: number; delivered: number; returned: number }>();
  for (const p of c.parcels) {
    const row = couriers.get(p.provider) ?? { parcels: 0, delivered: 0, returned: 0 };
    row.parcels += p.count;
    if (p.status === 'delivered') row.delivered += p.count;
    if (p.status === 'returned') row.returned += p.count;
    couriers.set(p.provider, row);
  }
  return {
    period: c.period,
    orders,
    byStatus,
    confirmedPct: boShopsPct(c.confirmed, orders),
    deliveredPct: boShopsPct(c.cohort.delivered, c.cohort.shipped),
    shipped: c.cohort.shipped,
    returnedPct: boShopsPct(byStatus.returned, byStatus.delivered + byStatus.returned),
    revenue: c.deliveredTotal,
    averageBasket: byStatus.delivered > 0 ? Math.round(c.deliveredTotal / byStatus.delivered) : null,
    byCourier: [...couriers.entries()].map(([provider, v]) => ({ provider: provider as BoShopsOrdersStatsDto['byCourier'][number]['provider'], ...v })).sort((a, b) => b.parcels - a.parcels || a.provider.localeCompare(b.provider)),
  };
}
