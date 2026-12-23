import { algiersPeriods, leftToReceive, promoUsable } from './bo-payments.util';

describe('bo payments — figures', () => {
  it('the month and the year are those of Africa/Algiers (UTC+1), not of UTC', () => {
    // 31/12/2026 23:30 UTC is already 01/01/2027 00:30 in Algiers
    const p = algiersPeriods(new Date('2026-12-31T23:30:00Z'));
    expect(p.year).toBe(2027);
    expect(p.monthStart.toISOString()).toBe('2026-12-31T23:00:00.000Z');
    expect(p.yearStart.toISOString()).toBe('2026-12-31T23:00:00.000Z');
    // 23/12/2026 10:00 UTC: December 2026 starts on 30/11 23:00 UTC
    const d = algiersPeriods(new Date('2026-12-23T10:00:00Z'));
    expect(d.year).toBe(2026);
    expect(d.monthStart.toISOString()).toBe('2026-11-30T23:00:00.000Z');
    expect(d.yearStart.toISOString()).toBe('2025-12-31T23:00:00.000Z');
    // the first instant of a month belongs to it
    expect(algiersPeriods(new Date('2026-11-30T23:00:00Z')).monthStart.toISOString()).toBe('2026-11-30T23:00:00.000Z');
    expect(algiersPeriods(new Date('2026-11-30T22:59:59Z')).monthStart.toISOString()).toBe('2026-10-31T23:00:00.000Z');
  });

  it('a usable promo code is switched on, not past its end, with uses left', () => {
    const now = new Date('2026-12-23T10:00:00Z');
    const base = { isActive: true, validTo: null, maxUses: null, uses: 0 };
    expect(promoUsable(base, now)).toBe(true);
    expect(promoUsable({ ...base, isActive: false }, now)).toBe(false);
    expect(promoUsable({ ...base, validTo: new Date('2026-12-22T00:00:00Z') }, now)).toBe(false);
    expect(promoUsable({ ...base, validTo: new Date('2026-12-31T22:59:59Z') }, now)).toBe(true);
    expect(promoUsable({ ...base, maxUses: 3, uses: 3 }, now)).toBe(false);
    expect(promoUsable({ ...base, maxUses: 3, uses: 2 }, now)).toBe(true);
  });

  it('what is left to receive never goes under zero and reads empty sums as zero', () => {
    expect(leftToReceive(23_100, 4_000)).toBe(19_100);
    expect(leftToReceive(null, null)).toBe(0);
    expect(leftToReceive(1_900, undefined)).toBe(1_900);
    expect(leftToReceive(1_900, 2_500)).toBe(0);
  });
});
