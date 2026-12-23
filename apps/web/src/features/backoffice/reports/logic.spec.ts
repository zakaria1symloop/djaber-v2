// Pure rules of « Rapports » (docs/specs/15-back-office-v3.md §5.8): what is sent to a report route and to an export, how a
// tile reads against the days before, the labels of the chart, the state of an export file, the links between tabs.
import { describe, expect, it } from 'vitest';
import { canExport, chartBars, dayTick, exportKey, exportQuery, exportRangeProblem, exportState, groupOf, hourTick, isoWeek, kpiDelta, monthTick, periodOf, reportQuery, signed, tabHref } from './logic';

describe('parameters of a report', () => {
  it('reads the preset of the address, 30 days when it names none or an unknown one', () => {
    expect(periodOf('7d')).toBe('7d');
    expect(periodOf('365d')).toBe('365d');
    expect(periodOf('12d')).toBe('30d');
    expect(periodOf('')).toBe('30d');
    expect(periodOf(null)).toBe('30d');
  });

  it('sends two days of the calendar together, in place of the preset', () => {
    expect(reportQuery({ period: '7d', from: '2026-12-01', to: '2026-12-10', sort: '-orders', page: 1, pageSize: 25 }, false)).toEqual({ from: '2026-12-01', to: '2026-12-10', sort: '-orders', page: 1, pageSize: 25 });
  });

  it('keeps the period while only one day is picked', () => {
    expect(reportQuery({ period: '90d', from: '2026-12-01' }, false)).toEqual({ period: '90d' });
    expect(reportQuery({ to: '2026-12-01', planSlug: ['pro'] }, false)).toEqual({ planSlug: ['pro'] });
  });

  it('asks for the days before only when the comparison is on', () => {
    expect(reportQuery({ period: '7d' }, true)).toEqual({ period: '7d', compare: true });
    expect(reportQuery({ period: '7d' }, false)).not.toHaveProperty('compare');
  });

  it('exports the table on screen without its page', () => {
    expect(exportQuery({ q: 'atelier', groupBy: 'shop', wilayaId: ['16', '31'], from: '2026-12-01', to: '2026-12-10', period: '7d', sort: '-sales', page: 3, pageSize: 50, compare: true })).toEqual({
      q: 'atelier',
      groupBy: 'shop',
      wilayaId: ['16', '31'],
      from: '2026-12-01',
      to: '2026-12-10',
      sort: '-sales',
    });
  });
});

describe('a tile against the days before', () => {
  it('gives nothing without a figure or without a « before »', () => {
    expect(kpiDelta({ unit: 'count', value: 12, previous: null })).toBeNull();
    expect(kpiDelta({ unit: 'pct', value: null, previous: 40 })).toBeNull();
  });

  it('reads a count or an amount in % of the figure before', () => {
    expect(kpiDelta({ unit: 'count', value: 150, previous: 100 })).toEqual({ kind: 'pct', value: 50 });
    expect(kpiDelta({ unit: 'money', value: 75_000, previous: 100_000 })).toEqual({ kind: 'pct', value: -25 });
    expect(kpiDelta({ unit: 'count', value: 7, previous: 7 })).toEqual({ kind: 'same' });
  });

  it('gives no percentage of nothing', () => {
    expect(kpiDelta({ unit: 'count', value: 12, previous: 0 })).toEqual({ kind: 'new' });
    expect(kpiDelta({ unit: 'money', value: 0, previous: 0 })).toEqual({ kind: 'same' });
  });

  it('reads a rate, a mark or a delay in points', () => {
    expect(kpiDelta({ unit: 'pct', value: 86.4, previous: 80 })).toEqual({ kind: 'points', value: 6.4 });
    expect(kpiDelta({ unit: 'rating', value: 4.2, previous: 4.6 })).toEqual({ kind: 'points', value: -0.4 });
    expect(kpiDelta({ unit: 'days', value: 2, previous: 0 })).toEqual({ kind: 'points', value: 2 });
  });

  it('writes the sign with a true minus', () => {
    expect(signed(50, '50')).toBe('+50');
    expect(signed(-0.4, '0,4')).toBe('−0,4');
  });
});

describe('chart', () => {
  it('names a day, an hour and a month', () => {
    expect(dayTick('2026-12-03')).toBe('03/12');
    expect(hourTick('8')).toBe('08 h');
    expect(hourTick('23')).toBe('23 h');
    expect(monthTick('2026-12', 'en')).toBe('Dec');
    expect(monthTick('2026-07', 'fr')).toBe('juil.');
    // Arabic month names, never Arabic-Indic digits
    expect(monthTick('2026-01', 'ar')).not.toMatch(/[\u0660-\u0669]/);
  });

  it('numbers a week as ISO 8601 does', () => {
    expect(isoWeek('2026-12-21')).toBe(52);
    expect(isoWeek('2026-11-09')).toBe(46);
    // 28 December 2026 is a Monday: week 53 of 2026; 4 January 2027 opens week 1
    expect(isoWeek('2026-12-28')).toBe(53);
    expect(isoWeek('2027-01-04')).toBe(1);
    // 1 January 2027 is a Friday: still week 53 of 2026
    expect(isoWeek('2027-01-01')).toBe(53);
    expect(isoWeek('2024-12-30')).toBe(1);
  });

  it('draws one bar per point, and the days before when the answer carries them', () => {
    const chart = { bucket: 'day' as const, unit: 'count' as const, points: [{ key: '2026-12-01', value: 3, previous: 1 }, { key: '2026-12-02', value: 0, previous: 4 }] };
    expect(chartBars(chart, dayTick)).toEqual({ buckets: [{ key: '2026-12-01', label: '01/12', values: [3] }, { key: '2026-12-02', label: '02/12', values: [0] }], previous: [1, 4] });
    expect(chartBars({ ...chart, points: chart.points.map((p) => ({ ...p, previous: null })) }, dayTick).previous).toBeNull();
  });

  it('draws nothing when every bar is empty, so that the chart says so', () => {
    expect(chartBars({ bucket: 'hour', unit: 'count', points: [{ key: '0', value: 0, previous: null }, { key: '1', value: 0, previous: null }] }, hourTick)).toEqual({ buckets: [], previous: null });
    expect(chartBars(undefined, dayTick)).toEqual({ buckets: [], previous: null });
    // nothing now but something before is still a chart
    expect(chartBars({ bucket: 'day', unit: 'count', points: [{ key: '2026-12-01', value: 0, previous: 2 }] }, dayTick).buckets).toHaveLength(1);
  });
});

describe('grouped tables', () => {
  it('falls back on the first grouping of the tab', () => {
    const values = ['wilaya', 'shop', 'plan', 'source'] as const;
    expect(groupOf('shop', values)).toBe('shop');
    expect(groupOf('', values)).toBe('wilaya');
    expect(groupOf('client', values)).toBe('wilaya');
  });
});

describe('exports', () => {
  const role = (...keys: string[]) => (k: string) => keys.includes(k);

  it('asks for a write key to leave with a file: the billing one for the money of the platform', () => {
    expect(exportKey('revenue')).toBe('admin.billing.write');
    expect(exportKey('sales')).toBe('admin.overview.write');
    expect(canExport(role('admin.billing.write'), 'revenue')).toBe(true);
    expect(canExport(role('admin.billing.write'), 'overview')).toBe(false);
    expect(canExport(role('admin.overview.write'), 'revenue')).toBe(true);
    expect(canExport(role(), 'customers')).toBe(false);
  });

  it('refuses two days that are not a range of 366 days at most', () => {
    expect(exportRangeProblem('', '2026-12-10', 366)).toBe('required');
    expect(exportRangeProblem('2026-12-10', '2026-12-01', 366)).toBe('order');
    expect(exportRangeProblem('2026-01-01', '2027-01-02', 366)).toBe('tooLong');
    expect(exportRangeProblem('2026-01-01', '2027-01-01', 366)).toBeNull();
    expect(exportRangeProblem('2026-12-10', '2026-12-10', 366)).toBeNull();
  });

  it('tells what a file is today', () => {
    const now = new Date('2026-12-23T10:00:00Z');
    const row = { status: 'done' as const, resultUrl: null, expiresAt: '2026-12-30T10:00:00Z' };
    expect(exportState({ ...row, status: 'queued' }, now)).toBe('preparing');
    expect(exportState({ ...row, status: 'running' }, now)).toBe('preparing');
    expect(exportState({ ...row, resultUrl: 'https://files/x.csv' }, now)).toBe('ready');
    expect(exportState({ ...row, status: 'partial', resultUrl: 'https://files/x.csv' }, now)).toBe('ready');
    // done, not expired, no link: the file of someone else
    expect(exportState(row, now)).toBe('restricted');
    expect(exportState({ ...row, expiresAt: '2026-12-20T10:00:00Z' }, now)).toBe('expired');
    expect(exportState({ ...row, status: 'failed' }, now)).toBe('failed');
    expect(exportState({ ...row, status: 'cancelled' }, now)).toBe('failed');
  });
});

describe('links between tabs', () => {
  it('gives the first tab no parameter and keeps the period of the page', () => {
    expect(tabHref('/backoffice/reports', 'overview')).toBe('/backoffice/reports');
    expect(tabHref('/backoffice/reports', 'sales', { workspaceId: 'w1' }, { period: '7d', from: null, to: null, compare: '1' })).toBe('/backoffice/reports?tab=sales&period=7d&compare=1&workspaceId=w1');
  });

  it('writes a list as the list state reads it and leaves out what is empty', () => {
    expect(tabHref('/backoffice/reports', 'sales', { wilayaId: ['16', '31'], groupBy: 'shop', workspaceId: null })).toBe('/backoffice/reports?tab=sales&wilayaId=16%2C31&groupBy=shop');
  });
});
