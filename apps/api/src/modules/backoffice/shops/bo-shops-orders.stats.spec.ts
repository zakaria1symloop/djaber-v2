// Back office V3 — figures of a shop's orders (spec 15 §5.2): rates of 04 §22, never « NaN % », never above 100 %.
import { BoShopsOrdersQuerySchema, boShopsOrdersPeriod, boShopsPct } from '@djaber/shared';
import { boShopsOrdersStats, type BoShopsOrdersCounts } from './bo-shops-orders.stats';

const counts = (over: Partial<BoShopsOrdersCounts> = {}): BoShopsOrdersCounts => ({
  period: { from: '2026-12-01', to: '2026-12-30' },
  byStatus: [],
  confirmed: 0,
  deliveredTotal: 0,
  cohort: { shipped: 0, delivered: 0 },
  parcels: [],
  ...over,
});

describe('boShopsOrdersStats', () => {
  it('a shop without orders: every count is 0 and every rate is null', () => {
    const s = boShopsOrdersStats(counts());
    expect(s.orders).toBe(0);
    expect(s.byStatus).toEqual({ new: 0, confirmed: 0, preparing: 0, shipped: 0, delivered: 0, cancelled: 0, returned: 0 });
    expect([s.confirmedPct, s.deliveredPct, s.returnedPct, s.averageBasket]).toEqual([null, null, null, null]);
    expect(s.revenue).toBe(0);
    expect(s.byCourier).toEqual([]);
  });

  it('counts per status, confirmed ÷ placed, delivered ÷ left the shop, returned ÷ (delivered + returned), basket', () => {
    const s = boShopsOrdersStats(
      counts({
        byStatus: [
          { status: 'new', count: 2 },
          { status: 'delivered', count: 6 },
          { status: 'returned', count: 2 },
          { status: 'cancelled', count: 10 },
        ],
        confirmed: 15,
        deliveredTotal: 27_000,
        cohort: { shipped: 9, delivered: 6 },
      }),
    );
    expect(s.orders).toBe(20);
    expect(s.confirmedPct).toBe(75);
    expect(s.deliveredPct).toBe(67);
    expect(s.shipped).toBe(9);
    expect(s.returnedPct).toBe(25);
    expect(s.revenue).toBe(27_000);
    expect(s.averageBasket).toBe(4_500);
  });

  it('parcels per courier: totals, delivered and returned, the busiest courier first', () => {
    const s = boShopsOrdersStats(
      counts({
        parcels: [
          { provider: 'yalidine', status: 'delivered', count: 1 },
          { provider: 'zrexpress', status: 'delivered', count: 4 },
          { provider: 'zrexpress', status: 'returned', count: 1 },
          { provider: 'zrexpress', status: 'in_transit', count: 3 },
        ],
      }),
    );
    expect(s.byCourier).toEqual([
      { provider: 'zrexpress', parcels: 8, delivered: 4, returned: 1 },
      { provider: 'yalidine', parcels: 1, delivered: 1, returned: 0 },
    ]);
  });

  it('an unknown status is ignored, never a new key', () => {
    expect(Object.keys(boShopsOrdersStats(counts({ byStatus: [{ status: 'nope', count: 3 }] })).byStatus)).toHaveLength(7);
  });
});

describe('boShopsPct / boShopsOrdersPeriod / query schema', () => {
  it('a rate has no value without a base and never passes 100', () => {
    expect(boShopsPct(1, 0)).toBeNull();
    expect(boShopsPct(1, 3)).toBe(33);
    expect(boShopsPct(7, 3)).toBe(100);
  });

  it('the period is the days asked for, else 30 days ending today (or starting at `from`)', () => {
    expect(boShopsOrdersPeriod({}, '2026-12-23')).toEqual({ from: '2026-11-24', to: '2026-12-23' });
    expect(boShopsOrdersPeriod({ from: '2026-12-01', to: '2026-12-05' }, '2026-12-23')).toEqual({ from: '2026-12-01', to: '2026-12-05' });
    expect(boShopsOrdersPeriod({ to: '2026-03-01' }, '2026-12-23')).toEqual({ from: '2026-01-31', to: '2026-03-01' });
    expect(boShopsOrdersPeriod({ from: '2026-12-01' }, '2026-12-23')).toEqual({ from: '2026-12-01', to: '2026-12-30' });
  });

  it('the query refuses an unknown status, an inverted period, a page size over 100 and an unknown parameter', () => {
    expect(BoShopsOrdersQuerySchema.safeParse({ status: 'delivered,returned', provider: 'zrexpress' }).success).toBe(true);
    expect(BoShopsOrdersQuerySchema.parse({ status: 'delivered,returned' }).status).toEqual(['delivered', 'returned']);
    expect(BoShopsOrdersQuerySchema.safeParse({ status: 'nope' }).success).toBe(false);
    expect(BoShopsOrdersQuerySchema.safeParse({ from: '2026-12-10', to: '2026-12-01' }).success).toBe(false);
    expect(BoShopsOrdersQuerySchema.safeParse({ pageSize: '1000' }).success).toBe(false);
    expect(BoShopsOrdersQuerySchema.safeParse({ clientPhone: '0550' }).success).toBe(false);
  });
});
