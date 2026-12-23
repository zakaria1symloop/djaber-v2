// Pure rules of the « Rapports » screen (docs/specs/15-back-office-v3.md §5.8): the parameters sent to a report route and
// to an export, the words of a tile (value, difference with the days before), the labels under the bars of the one chart,
// the state of an export file and the links between tabs.
import { BoReportsPeriodValues, type BoReportsChartDto, type BoReportsExportRowDto, type BoReportsKpiDto, type BoReportsPeriod, type BoReportsReport, type BoReportsTab } from '@djaber/shared';
import type { ApiQuery } from '@/lib/list-state';

// --- period and parameters ------------------------------------------------------------------------------------------------
export const BO_REPORTS_DEFAULT_PERIOD: BoReportsPeriod = '30d';
/** The preset of the URL when it is one of the screen's, else the last 30 days. */
export const periodOf = (raw: string | null | undefined): BoReportsPeriod => ((BoReportsPeriodValues as readonly string[]).includes(raw ?? '') ? (raw as BoReportsPeriod) : BO_REPORTS_DEFAULT_PERIOD);

/**
 * The parameters of a report route: two days of the calendar win over the preset and are sent only together (one day alone
 * is not a range — the report keeps its period until the second day is picked); « Comparer » adds `compare`.
 */
export function reportQuery(q: ApiQuery, compare: boolean): ApiQuery {
  const next = { ...q };
  if (next.from && next.to) delete next.period;
  else {
    delete next.from;
    delete next.to;
  }
  if (compare) next.compare = true;
  return next;
}

/** The parameters of an export of the table on screen: the same report, without the page (the file holds every line). */
export function exportQuery(q: ApiQuery): ApiQuery {
  const { page: _page, pageSize: _pageSize, compare: _compare, ...rest } = reportQuery(q, false);
  return rest;
}

// --- tiles ----------------------------------------------------------------------------------------------------------------
/**
 * How a figure moved against the same number of days just before: a count or an amount in % of the figure before (no
 * percentage of nothing: « new » when it was 0), a rate, a mark or a delay in points. Null when there is nothing to compare.
 */
export type KpiDelta = { kind: 'pct'; value: number } | { kind: 'points'; value: number } | { kind: 'new' } | { kind: 'same' } | null;
export function kpiDelta(k: Pick<BoReportsKpiDto, 'unit' | 'value' | 'previous'>): KpiDelta {
  if (k.value === null || k.previous === null) return null;
  if (k.value === k.previous) return { kind: 'same' };
  if (k.unit === 'count' || k.unit === 'money') return k.previous === 0 ? { kind: 'new' } : { kind: 'pct', value: Math.round(((k.value - k.previous) / Math.abs(k.previous)) * 100) };
  return { kind: 'points', value: Math.round((k.value - k.previous) * 10) / 10 };
}
/** « +12 » / « −3,5 » (true minus); `text` = the absolute value already formatted. */
export const signed = (n: number, text: string): string => `${n < 0 ? '−' : '+'}${text}`;

// --- chart ----------------------------------------------------------------------------------------------------------------
/** `2026-12-03` ⇒ « 03/12 » under a bar. */
export const dayTick = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}`;
/** ISO 8601 week number of a day (`YYYY-MM-DD`): the week of its Thursday. */
export function isoWeek(day: string): number {
  const d = new Date(`${day}T00:00:00Z`);
  const thursday = new Date(d.getTime() + (3 - ((d.getUTCDay() + 6) % 7)) * 86_400_000);
  const jan4 = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4));
  const firstThursday = new Date(jan4.getTime() + (3 - ((jan4.getUTCDay() + 6) % 7)) * 86_400_000);
  return 1 + Math.round((thursday.getTime() - firstThursday.getTime()) / (7 * 86_400_000));
}
/** `2026-12` ⇒ « déc. » (« déc. 26 » when the chart crosses a year is not needed: six months at most). Latin digits. */
export const monthTick = (month: string, locale: string): string =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1)).toLocaleDateString(locale === 'ar' ? 'ar-DZ-u-nu-latn' : locale === 'en' ? 'en-GB' : 'fr-FR', { month: 'short', timeZone: 'UTC' });
/** `8` ⇒ « 08 h ». */
export const hourTick = (hour: string): string => `${hour.padStart(2, '0')} h`;

/**
 * The bars of the one chart: one bucket per point, named by `label`; no bucket at all when every bar is empty (the chart
 * then says so instead of drawing a flat line). `previous` = the line of the days before, when the answer carries one.
 */
export function chartBars(chart: BoReportsChartDto | undefined, label: (key: string) => string): { buckets: { key: string; label: string; values: number[] }[]; previous: (number | null)[] | null } {
  const points = chart?.points ?? [];
  const compared = points.some((p) => p.previous !== null);
  if (!points.some((p) => p.value > 0 || (p.previous ?? 0) > 0)) return { buckets: [], previous: null };
  return { buckets: points.map((p) => ({ key: p.key, label: label(p.key), values: [p.value] })), previous: compared ? points.map((p) => p.previous) : null };
}

// --- grouped tables -------------------------------------------------------------------------------------------------------
/** What « Grouper par » of the URL means on a tab: one of its values, else its first one. */
export const groupOf = <G extends string>(raw: string, values: readonly G[]): G => ((values as readonly string[]).includes(raw) ? (raw as G) : values[0]!);

// --- exports --------------------------------------------------------------------------------------------------------------
/** The right a role needs to leave with the table of a report as a file (reading it on screen asks for less). */
export type ExportPermission = 'admin.billing.write' | 'admin.overview.write';
export const exportKey = (report: BoReportsReport): ExportPermission => (report === 'revenue' ? 'admin.billing.write' : 'admin.overview.write');
export const canExport = (can: (permission: ExportPermission) => boolean, report: BoReportsReport): boolean => can(exportKey(report)) || can('admin.overview.write');

/**
 * What an export line is today: being prepared, ready with its link, ready but for someone else (no link for this
 * reader), past its 7 days, or failed.
 */
export type ExportState = 'preparing' | 'ready' | 'restricted' | 'expired' | 'failed';
export function exportState(r: Pick<BoReportsExportRowDto, 'status' | 'resultUrl' | 'expiresAt'>, now: Date): ExportState {
  if (r.status === 'queued' || r.status === 'running') return 'preparing';
  if (r.status === 'failed' || r.status === 'cancelled') return 'failed';
  if (r.resultUrl) return 'ready';
  return r.expiresAt && new Date(r.expiresAt).getTime() <= now.getTime() ? 'expired' : 'restricted';
}

/** Longest range an export (and a report) is computed on, in days — the API refuses more (`BO_REPORTS_RANGE_MAX_DAYS`). */
const DAY_MS = 86_400_000;
/** Why two days of the calendar cannot be exported, as a key suffix (`bo.reports.exports.problem.<x>`), or null. */
export function exportRangeProblem(from: string, to: string, maxDays: number): 'required' | 'order' | 'tooLong' | null {
  if (!from || !to) return 'required';
  if (to < from) return 'order';
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS + 1 > maxDays ? 'tooLong' : null;
}

// --- links between tabs ---------------------------------------------------------------------------------------------------
/** Address of a tab of the screen with filters; `carried` = the period and the comparison of the address being left. */
export function tabHref(base: string, tab: BoReportsTab, params: Record<string, string | string[] | null | undefined> = {}, carried: Record<string, string | null | undefined> = {}): string {
  const p = new URLSearchParams();
  if (tab !== 'overview') p.set('tab', tab);
  for (const [k, v] of Object.entries({ ...carried, ...params })) {
    const text = Array.isArray(v) ? v.join(',') : (v ?? '');
    if (text) p.set(k, text);
  }
  const qs = p.toString();
  return qs ? `${base}?${qs}` : base;
}
