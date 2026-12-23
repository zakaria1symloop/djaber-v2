// Pure rules of the « IA » area of the back office (docs/specs/15-back-office-v3.md §5.6): the period of a figure tab in
// `Africa/Algiers` days, the money of the AI (integer DZD), shares and rates. No database here — `bo-ai.logic.spec.ts`.
import { BO_AI_RANGE_MAX_DAYS, type BoAiDayPoint, type BoAiPeriod, type BoAiRangeDto } from '@djaber/shared';
import { algiersDay, algiersDayEnd, algiersDayStart } from '../../../core/time/algiers';

const DAY_MS = 86_400_000;
const PERIOD_DAYS: Record<BoAiPeriod, number> = { '7d': 7, '30d': 30, '90d': 90 };

export type BoAiRange = BoAiRangeDto & { gte: Date; lt: Date };
export type BoAiRangeError = { field: 'from' | 'to'; key: 'validation.required' | 'validation.end_before_start' | 'validation.range' };

/** `YYYY-MM-DD` + n days (calendar arithmetic, no time zone involved). */
export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/**
 * The days a figure tab covers. `from` + `to` (both included) win over `period`; `period` = the last 7 / 30 / 90 days of
 * `Africa/Algiers`, today included. Refused: only one bound, an inverted range, more than `BO_AI_RANGE_MAX_DAYS` days.
 */
export function boAiRange(q: { period: BoAiPeriod; from?: string; to?: string }, now = new Date()): BoAiRange | BoAiRangeError {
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
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
  if (days > BO_AI_RANGE_MAX_DAYS) return { field: 'to', key: 'validation.range' };
  return { from, to, days, gte: algiersDayStart(from), lt: algiersDayEnd(to) };
}
export const isRangeError = (r: BoAiRange | BoAiRangeError): r is BoAiRangeError => 'field' in r;

/** Every day of the range, the oldest first. */
export const daysOf = (r: Pick<BoAiRangeDto, 'from' | 'days'>): string[] => Array.from({ length: r.days }, (_, i) => addDays(r.from, i));

/** One point per day of the range: a day without a row is 0, never missing (the chart keeps its scale of days). */
export const fillDays = (r: Pick<BoAiRangeDto, 'from' | 'days'>, rows: readonly { day: string; value: number }[]): BoAiDayPoint[] => {
  const by = new Map(rows.map((x) => [x.day, x.value]));
  return daysOf(r).map((day) => ({ day, value: by.get(day) ?? 0 }));
};

/** USD ⇒ integer DZD at the exchange rate of the pricing version in force. */
export const usdToDzd = (usd: number, rate: number): number => Math.round(usd * rate);
/** USD ⇒ hundredths of a dinar for one call (a reply costs a fraction of a dinar), null when there is no call. */
export const perRunCentimes = (usd: number, rate: number, runs: number): number | null => (runs > 0 ? Math.round(((usd * rate) / runs) * 100) : null);
/** What the shops paid for the credits charged: credits × the price of a credit, integer DZD. */
export const creditsToDzd = (credits: number, creditPriceDzd: number): number => Math.round(credits * creditPriceDzd);
/** Margin in % of what the shops paid; null when they paid nothing (a rate of nothing is not −∞ %). */
export const marginPct = (revenue: number, cost: number): number | null => (revenue > 0 ? Math.round(((revenue - cost) / revenue) * 100) : null);
/** Part of a whole in %, one decimal; null when the whole is 0. */
export const sharePct = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

/** `sort=-cost` ⇒ `{ key: 'cost', dir: 'desc' }`; an unknown or missing key ⇒ the default of the list. */
export const sortOf = (sort: string | undefined, allowed: readonly string[], fallback: string): { key: string; dir: 'asc' | 'desc' } => {
  const s = sort && allowed.includes(sort.replace(/^-/, '')) ? sort : fallback;
  return { key: s.replace(/^-/, ''), dir: s.startsWith('-') ? 'desc' : 'asc' };
};

/** `%` and `_` typed in a search are characters, not wildcards. */
export const likePattern = (q: string): string => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
