// Pure rules of the « IA » area of the back office: periods in Africa/Algiers days, integer DZD, margins, sorts.
import { addDays, boAiRange, creditsToDzd, daysOf, fillDays, isRangeError, likePattern, marginPct, perRunCentimes, sharePct, sortOf, usdToDzd } from './bo-ai.logic';

describe('boAiRange — the days a figure tab covers (Africa/Algiers)', () => {
  it('a period ends today in Algiers and counts today', () => {
    // 23:30 UTC on the 22nd is already the 23rd in Algiers (UTC+1)
    const r = boAiRange({ period: '7d' }, new Date('2026-12-22T23:30:00Z'));
    expect(r).toMatchObject({ from: '2026-12-17', to: '2026-12-23', days: 7 });
    if (isRangeError(r)) throw new Error('range expected');
    expect(r.gte.toISOString()).toBe('2026-12-16T23:00:00.000Z');
    expect(r.lt.toISOString()).toBe('2026-12-23T23:00:00.000Z');
  });

  it('30 and 90 days', () => {
    const now = new Date('2026-12-23T10:00:00Z');
    expect(boAiRange({ period: '30d' }, now)).toMatchObject({ from: '2026-11-24', to: '2026-12-23', days: 30 });
    expect(boAiRange({ period: '90d' }, now)).toMatchObject({ from: '2026-09-25', to: '2026-12-23', days: 90 });
  });

  it('from + to win over the period, both days included', () => {
    const r = boAiRange({ period: '7d', from: '2026-12-01', to: '2026-12-01' }, new Date('2026-12-23T10:00:00Z'));
    expect(r).toMatchObject({ from: '2026-12-01', to: '2026-12-01', days: 1 });
    if (isRangeError(r)) throw new Error('range expected');
    expect(r.lt.getTime() - r.gte.getTime()).toBe(86_400_000);
  });

  it('refuses one bound alone, an inverted range, more than 366 days', () => {
    expect(boAiRange({ period: '30d', from: '2026-12-01' })).toEqual({ field: 'to', key: 'validation.required' });
    expect(boAiRange({ period: '30d', to: '2026-12-01' })).toEqual({ field: 'from', key: 'validation.required' });
    expect(boAiRange({ period: '30d', from: '2026-12-02', to: '2026-12-01' })).toEqual({ field: 'to', key: 'validation.end_before_start' });
    expect(boAiRange({ period: '30d', from: '2025-01-01', to: '2026-12-01' })).toEqual({ field: 'to', key: 'validation.range' });
    expect(isRangeError(boAiRange({ period: '30d', from: '2025-12-02', to: '2026-12-02' }))).toBe(false);
  });
});

describe('days of a range', () => {
  it('lists every day, across a month and a year end', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(daysOf({ from: '2026-12-30', days: 4 })).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  });

  it('a day without a row is 0, a row outside the range is left out', () => {
    expect(fillDays({ from: '2026-12-01', days: 3 }, [{ day: '2026-12-02', value: 7 }, { day: '2026-11-30', value: 9 }])).toEqual([
      { day: '2026-12-01', value: 0 },
      { day: '2026-12-02', value: 7 },
      { day: '2026-12-03', value: 0 },
    ]);
  });
});

describe('money of the AI', () => {
  it('integer DZD from USD and from credits', () => {
    expect(usdToDzd(454.2, 135)).toBe(61_317);
    expect(usdToDzd(0, 135)).toBe(0);
    expect(creditsToDzd(18_420, 0.9)).toBe(16_578);
    expect(Number.isInteger(creditsToDzd(3, 0.95))).toBe(true);
  });

  it('cost of one call in hundredths of a dinar; no call ⇒ no figure', () => {
    expect(perRunCentimes(1, 135, 300)).toBe(45);
    expect(perRunCentimes(0, 135, 10)).toBe(0);
    expect(perRunCentimes(1, 135, 0)).toBeNull();
  });

  it('margin in % of what the shops paid; nothing paid ⇒ no rate', () => {
    expect(marginPct(1000, 400)).toBe(60);
    expect(marginPct(1000, 1500)).toBe(-50);
    expect(marginPct(0, 400)).toBeNull();
  });

  it('share of a line in the total, one decimal', () => {
    expect(sharePct(48_900, 61_300)).toBe(79.8);
    expect(sharePct(0, 61_300)).toBe(0);
    expect(sharePct(5, 0)).toBeNull();
  });
});

describe('sort and search of the lists', () => {
  it('keeps a known sort, falls back on the default of the list', () => {
    expect(sortOf('-cost', ['cost', 'runs'], '-runs')).toEqual({ key: 'cost', dir: 'desc' });
    expect(sortOf('runs', ['cost', 'runs'], '-cost')).toEqual({ key: 'runs', dir: 'asc' });
    expect(sortOf('password', ['cost', 'runs'], '-cost')).toEqual({ key: 'cost', dir: 'desc' });
    expect(sortOf(undefined, ['cost'], 'cost')).toEqual({ key: 'cost', dir: 'asc' });
  });

  it('a search is text, never a wildcard', () => {
    expect(likePattern('amel')).toBe('%amel%');
    expect(likePattern('100%_a\\b')).toBe('%100\\%\\_a\\\\b%');
  });
});
