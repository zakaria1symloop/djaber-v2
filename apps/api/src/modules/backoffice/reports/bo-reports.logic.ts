// Pure rules of « Rapports » (docs/specs/15-back-office-v3.md §5.8): the days a report covers in `Africa/Algiers` (and the
// same number of days just before, for the comparison), the buckets of the charts, rates, the sort / page of the small
// tables merged in memory, and the CSV of an export. No database here — `bo-reports.logic.spec.ts`.
import { BO_REPORTS_RANGE_MAX_DAYS, type BoReportsChartDto, type BoReportsKpiDto, type BoReportsPeriod, type BoReportsRangeDto, type BoReportsUnit } from '@djaber/shared';
import { algiersDay, algiersDayEnd, algiersDayStart } from '../../../core/time/algiers';

const DAY_MS = 86_400_000;
const PERIOD_DAYS: Record<BoReportsPeriod, number> = { '7d': 7, '30d': 30, '90d': 90, '365d': 365 };

export type BoReportsSpan = BoReportsRangeDto & { gte: Date; lt: Date };
export type BoReportsRange = BoReportsSpan & { previous: BoReportsSpan | null };
export type BoReportsRangeError = { field: 'from' | 'to'; key: 'validation.required' | 'validation.end_before_start' | 'validation.range' };

/** `YYYY-MM-DD` + n days (calendar arithmetic, no time zone involved). */
export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const span = (from: string, to: string): BoReportsSpan => ({ from, to, days: Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1, gte: algiersDayStart(from), lt: algiersDayEnd(to) });

/**
 * The days a report covers. `from` + `to` (both included) win over `period`; `period` = the last 7 / 30 / 90 / 365 days of
 * `Africa/Algiers`, today included. Refused: only one bound, an inverted range, more than `BO_REPORTS_RANGE_MAX_DAYS`
 * days. `compare` adds the same number of days ending the day before `from`.
 */
export function boReportsRange(q: { period: BoReportsPeriod; from?: string; to?: string; compare?: boolean }, now = new Date()): BoReportsRange | BoReportsRangeError {
  let from: string;
  let to: string;
  if (q.from || q.to) {
    if (!q.from) return { field: 'from', key: 'validation.required' };
    if (!q.to) return { field: 'to', key: 'validation.required' };
    if (q.to < q.from) return { field: 'to', key: 'validation.end_before_start' };
    from = q.from;
    to = q.to;
  } else {
    to = algiersDay(now);
    from = addDays(to, -(PERIOD_DAYS[q.period] - 1));
  }
  const cur = span(from, to);
  if (cur.days > BO_REPORTS_RANGE_MAX_DAYS) return { field: 'to', key: 'validation.range' };
  const pTo = addDays(from, -1);
  return { ...cur, previous: q.compare ? span(addDays(pTo, -(cur.days - 1)), pTo) : null };
}
export const isRangeError = (r: BoReportsRange | BoReportsRangeError): r is BoReportsRangeError => 'field' in r;
export const rangeDto = (r: BoReportsSpan): BoReportsRangeDto => ({ from: r.from, to: r.to, days: r.days });

/** Every day of the span, the oldest first. */
export const daysOf = (r: Pick<BoReportsRangeDto, 'from' | 'days'>): string[] => Array.from({ length: r.days }, (_, i) => addDays(r.from, i));
/** The Monday of the week of a day (`YYYY-MM-DD`). */
export const weekStart = (day: string): string => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
/** The Mondays of every week the span touches, the oldest first. */
export const weeksOf = (r: Pick<BoReportsRangeDto, 'from' | 'to'>): string[] => {
  const out: string[] = [];
  for (let w = weekStart(r.from); w <= r.to; w = addDays(w, 7)) out.push(w);
  return out;
};
/** `YYYY-MM` of the month of `day` and of the `n − 1` months before it, the oldest first. */
export const monthsBack = (day: string, n: number): string[] => {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7)) - 1;
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - (n - 1 - i), 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  });
};

type Point = { key: string; value: number };
/**
 * One point per bucket of `keys`: a bucket without a row is 0, never missing (the chart keeps its scale). `previous` rows
 * are those of the days before, aligned by position (the 3rd day of the period against the 3rd day before it).
 */
export const fillPoints = (keys: readonly string[], rows: readonly Point[], previous?: { keys: readonly string[]; rows: readonly Point[] } | null): BoReportsChartDto['points'] => {
  const by = new Map(rows.map((x) => [x.key, x.value]));
  const prev = previous ? new Map(previous.rows.map((x) => [x.key, x.value])) : null;
  return keys.map((key, i) => ({ key, value: by.get(key) ?? 0, previous: prev && previous ? (previous.keys[i] !== undefined ? (prev.get(previous.keys[i]!) ?? 0) : null) : null }));
};

/** Part of a whole in %, one decimal; null when the whole is 0 (a rate of nothing is not 0 %). */
export const pct = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);
/** A quotient rounded to `digits` decimals; null when the divisor is 0. */
export const ratio = (a: number, b: number, digits = 0): number | null => (b > 0 ? Math.round((a / b) * 10 ** digits) / 10 ** digits : null);
/** A mark out of 5 or a number of days with one decimal; null stays null. */
export const round1 = (v: number | null | undefined): number | null => (v === null || v === undefined || Number.isNaN(Number(v)) ? null : Math.round(Number(v) * 10) / 10);

/** A tile. `previous` is kept only when a comparison was asked (`compared`) and the figure has a « before ». */
export const kpi = (key: string, unit: BoReportsUnit, value: number | null, previous: number | null | undefined, compared: boolean): BoReportsKpiDto => ({ key, unit, value, previous: compared && previous !== undefined ? previous : null });

/** `sort=-cost` ⇒ `{ key: 'cost', dir: 'desc' }`; an unknown or missing key ⇒ the default of the list. */
export const sortOf = (sort: string | undefined, allowed: readonly string[], fallback: string): { key: string; dir: 'asc' | 'desc' } => {
  const s = sort && allowed.includes(sort.replace(/^-/, '')) ? sort : fallback;
  return { key: s.replace(/^-/, ''), dir: s.startsWith('-') ? 'desc' : 'asc' };
};

/** `%` and `_` typed in a search are characters, not wildcards. */
export const likePattern = (q: string): string => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * Sort and page of a table merged in memory (a handful of lines: delivery companies, offers). Lines without a value go
 * last in both directions; ties keep the order of `tie` (a name), so two reads give the same page.
 */
export function sortPage<T>(rows: readonly T[], s: { key: string; dir: 'asc' | 'desc' }, value: (row: T, key: string) => string | number | null, tie: (row: T) => string, q: { page: number; pageSize: number }): { rows: T[]; total: number } {
  const sign = s.dir === 'desc' ? -1 : 1;
  const sorted = [...rows].sort((a, b) => {
    const x = value(a, s.key);
    const y = value(b, s.key);
    if (x === null || y === null) return x === y ? tie(a).localeCompare(tie(b)) : x === null ? 1 : -1;
    const c = typeof x === 'string' || typeof y === 'string' ? String(x).localeCompare(String(y)) : x - y;
    return c !== 0 ? c * sign : tie(a).localeCompare(tie(b));
  });
  const start = (q.page - 1) * q.pageSize;
  return { rows: sorted.slice(start, start + q.pageSize), total: sorted.length };
}

/** Does a line of a small table carry the searched text in one of its names or codes? */
export const matches = (q: string | undefined, ...texts: (string | null | undefined)[]): boolean => {
  const s = q?.trim().toLowerCase();
  return !s || texts.some((t) => !!t && t.toLowerCase().includes(s));
};

const cell = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  const raw = typeof v === 'object' ? JSON.stringify(v) : String(v);
  // a cell a spreadsheet would run as a formula is written as text
  const s = /^[=+\-@\t\r]/.test(raw) && typeof v === 'string' ? `'${raw}` : raw;
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** CSV of an export: one header line, then one line per row with the columns of `header` (objects are flattened one level). */
export function toCsv(rows: readonly Record<string, unknown>[], header: readonly string[]): string {
  const flat = (r: Record<string, unknown>): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(r)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k2, v2] of Object.entries(v as Record<string, unknown>)) out[`${k}.${k2}`] = v2;
      else out[k] = v;
    }
    return out;
  };
  const lines = [header.join(',')];
  for (const r of rows) {
    const f = flat(r);
    lines.push(header.map((h) => cell(f[h])).join(','));
  }
  return `${lines.join('\n')}\n`;
}
/** Columns of an export file: every (flattened) key met in the rows, in the order they first appear. */
export const csvHeader = (rows: readonly Record<string, unknown>[]): string[] => {
  const keys: string[] = [];
  for (const r of rows) {
    for (const [k, v] of Object.entries(r)) {
      const names = v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v as Record<string, unknown>).map((k2) => `${k}.${k2}`) : [k];
      for (const n of names) if (!keys.includes(n)) keys.push(n);
    }
  }
  // a value that is an object in one row and empty in another (a shop without a wilaya) is one set of columns, not two
  return keys.filter((k) => !keys.some((x) => x.startsWith(`${k}.`)));
};
