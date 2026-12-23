// Pure rules of « Rapports » (docs/specs/15-back-office-v3.md §5.8): periods in Africa/Algiers days, chart buckets, rates,
// the sort / page of the small tables and the CSV of an export.
import { BO_REPORTS_RANGE_MAX_DAYS } from '@djaber/shared';
import { addDays, boReportsRange, csvHeader, daysOf, fillPoints, isRangeError, kpi, likePattern, matches, monthsBack, pct, ratio, round1, sortOf, sortPage, toCsv, weeksOf, weekStart } from './bo-reports.logic';

describe('boReportsRange', () => {
  // 23/12/2026 23:30 UTC is already the 24th in Africa/Algiers (UTC+1)
  const now = new Date('2026-12-23T23:30:00Z');

  it('reads a preset as the last n days of Africa/Algiers, today included', () => {
    const r = boReportsRange({ period: '30d' }, now);
    if (isRangeError(r)) throw new Error('range refused');
    expect([r.from, r.to, r.days]).toEqual(['2026-11-25', '2026-12-24', 30]);
    // stored instants are UTC: the day starts at 23:00 UTC the day before
    expect(r.gte.toISOString()).toBe('2026-11-24T23:00:00.000Z');
    expect(r.lt.toISOString()).toBe('2026-12-24T23:00:00.000Z');
    expect(r.previous).toBeNull();
  });

  it('lets two days of the calendar win over the preset', () => {
    const r = boReportsRange({ period: '7d', from: '2026-12-01', to: '2026-12-10' }, now);
    if (isRangeError(r)) throw new Error('range refused');
    expect([r.from, r.to, r.days]).toEqual(['2026-12-01', '2026-12-10', 10]);
  });

  it('compares with the same number of days just before', () => {
    const r = boReportsRange({ period: '7d', compare: true }, now);
    if (isRangeError(r)) throw new Error('range refused');
    expect([r.from, r.to]).toEqual(['2026-12-18', '2026-12-24']);
    expect([r.previous?.from, r.previous?.to, r.previous?.days]).toEqual(['2026-12-11', '2026-12-17', 7]);
    expect(r.previous?.lt.getTime()).toBe(r.gte.getTime());
  });

  it('refuses one bound alone, an inverted range and more than the longest range', () => {
    expect(boReportsRange({ period: '30d', from: '2026-12-01' }, now)).toEqual({ field: 'to', key: 'validation.required' });
    expect(boReportsRange({ period: '30d', to: '2026-12-01' }, now)).toEqual({ field: 'from', key: 'validation.required' });
    expect(boReportsRange({ period: '30d', from: '2026-12-10', to: '2026-12-01' }, now)).toEqual({ field: 'to', key: 'validation.end_before_start' });
    expect(boReportsRange({ period: '30d', from: '2025-01-01', to: '2026-12-01' }, now)).toEqual({ field: 'to', key: 'validation.range' });
    const longest = boReportsRange({ period: '30d', from: '2026-01-01', to: addDays('2026-01-01', BO_REPORTS_RANGE_MAX_DAYS - 1) }, now);
    expect(isRangeError(longest)).toBe(false);
  });

  it('covers a year with the 365 d preset', () => {
    const r = boReportsRange({ period: '365d' }, now);
    if (isRangeError(r)) throw new Error('range refused');
    expect(r.days).toBe(365);
  });
});

describe('chart buckets', () => {
  it('lists every day, the oldest first', () => {
    expect(daysOf({ from: '2026-12-30', days: 4 })).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  });

  it('starts a week on Monday', () => {
    expect(weekStart('2026-12-23')).toBe('2026-12-21'); // a Wednesday
    expect(weekStart('2026-12-21')).toBe('2026-12-21'); // a Monday
    expect(weekStart('2026-12-27')).toBe('2026-12-21'); // a Sunday
    expect(weeksOf({ from: '2026-12-09', to: '2026-12-23' })).toEqual(['2026-12-07', '2026-12-14', '2026-12-21']);
  });

  it('goes back n months across a year', () => {
    expect(monthsBack('2027-02-14', 4)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    expect(monthsBack('2026-12-23', 1)).toEqual(['2026-12']);
  });

  it('fills the buckets without a row with 0 and aligns the days before by position', () => {
    expect(fillPoints(['a', 'b', 'c'], [{ key: 'b', value: 4 }])).toEqual([
      { key: 'a', value: 0, previous: null },
      { key: 'b', value: 4, previous: null },
      { key: 'c', value: 0, previous: null },
    ]);
    expect(fillPoints(['d4', 'd5', 'd6'], [{ key: 'd6', value: 2 }], { keys: ['d1', 'd2', 'd3'], rows: [{ key: 'd1', value: 7 }] }).map((p) => p.previous)).toEqual([7, 0, 0]);
  });
});

describe('rates', () => {
  it('gives no rate of nothing', () => {
    expect(pct(0, 0)).toBeNull();
    expect(pct(1, 3)).toBe(33.3);
    expect(pct(3, 3)).toBe(100);
    expect(ratio(1000, 3)).toBe(333);
    expect(ratio(10, 4, 1)).toBe(2.5);
    expect(ratio(5, 0)).toBeNull();
    expect(round1(4.56)).toBe(4.6);
    expect(round1(null)).toBeNull();
  });

  it('keeps the figure of the days before only when a comparison was asked and it exists', () => {
    expect(kpi('orders', 'count', 12, 9, true)).toEqual({ key: 'orders', unit: 'count', value: 12, previous: 9 });
    expect(kpi('orders', 'count', 12, 9, false).previous).toBeNull();
    // a stock read today has no « before »
    expect(kpi('activeShops', 'count', 12, undefined, true).previous).toBeNull();
    expect(kpi('deliveryRate', 'pct', 80, null, true).previous).toBeNull();
  });
});

describe('lists', () => {
  it('accepts only the sort keys of the list', () => {
    expect(sortOf('-orders', ['orders', 'name'], 'name')).toEqual({ key: 'orders', dir: 'desc' });
    expect(sortOf('name', ['orders', 'name'], '-orders')).toEqual({ key: 'name', dir: 'asc' });
    expect(sortOf('password', ['orders', 'name'], '-orders')).toEqual({ key: 'orders', dir: 'desc' });
    expect(sortOf(undefined, ['orders'], '-orders')).toEqual({ key: 'orders', dir: 'desc' });
  });

  it('treats % and _ of a search as characters', () => {
    expect(likePattern('50%_a\\b')).toBe('%50\\%\\_a\\\\b%');
  });

  it('sorts and pages a small table, lines without a value last in both directions', () => {
    const rows = [
      { key: 'a', n: 2 as number | null },
      { key: 'b', n: null },
      { key: 'c', n: 9 },
      { key: 'd', n: 2 },
    ];
    const read = (dir: 'asc' | 'desc', page = 1, pageSize = 25) => sortPage(rows, { key: 'n', dir }, (r) => r.n, (r) => r.key, { page, pageSize });
    expect(read('desc').rows.map((r) => r.key)).toEqual(['c', 'a', 'd', 'b']);
    expect(read('asc').rows.map((r) => r.key)).toEqual(['a', 'd', 'c', 'b']);
    expect(read('desc', 2, 25)).toEqual({ rows: [], total: 4 });
    expect(sortPage(rows, { key: 'key', dir: 'desc' }, (r) => r.key, (r) => r.key, { page: 1, pageSize: 25 }).rows.map((r) => r.key)).toEqual(['d', 'c', 'b', 'a']);
  });

  it('finds a text in the names and codes of a line', () => {
    expect(matches(undefined, 'Pro')).toBe(true);
    expect(matches('pro', 'Pro annuel', null)).toBe(true);
    expect(matches('zr', null, 'yalidine')).toBe(false);
  });
});

describe('export file', () => {
  it('writes one header and one line per row, objects flattened one level', () => {
    const rows = [
      { id: '1', name: 'Dar El Oud', wilaya: { code: '16', name: 'Alger' }, orders: 12, rating: null },
      { id: '2', name: 'Maison "Lina", Oran', wilaya: null, orders: 0, rating: 4.5 },
    ];
    const header = csvHeader(rows);
    expect(header).toEqual(['id', 'name', 'wilaya.code', 'wilaya.name', 'orders', 'rating']);
    expect(toCsv(rows, ['id', 'name', 'wilaya.code', 'orders', 'rating'])).toBe('id,name,wilaya.code,orders,rating\n1,Dar El Oud,16,12,\n2,"Maison ""Lina"", Oran",,0,4.5\n');
  });

  it('writes a text a spreadsheet would run as a formula as plain text, and leaves negative numbers alone', () => {
    expect(toCsv([{ name: '=SUM(A1)', delta: -5 }], ['name', 'delta'])).toBe("name,delta\n'=SUM(A1),-5\n");
  });
});
