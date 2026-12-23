// Pure rules of the « Boutiques » screens (docs/specs/15-back-office-v3.md §5.2) — tested in `logic.spec.ts`.

const ALGIERS_OFFSET_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** Africa/Algiers day (`YYYY-MM-DD`) of an instant. */
export const algiersDay = (at: Date): string => new Date(at.getTime() + ALGIERS_OFFSET_MS).toISOString().slice(0, 10);

/** First day of the current month in Africa/Algiers — « créées ce mois ». */
export const monthStartDay = (now: Date): string => `${algiersDay(now).slice(0, 7)}-01`;

/** Who wrote a line of the journal, as the frame BO-02k groups it: the platform team, the shop, or an automatic process. */
export type JournalOrigin = 'admin' | 'shop' | 'system';
export const journalOrigin = (actorType: string): JournalOrigin => (actorType === 'admin' ? 'admin' : actorType === 'user' || actorType === 'api' || actorType === 'api_key' ? 'shop' : 'system');

/**
 * How close the end of a trial or of a paid period is: `overdue` once the day has passed, `soon` within 7 days, `later`
 * otherwise; `none` on the free plan (no end). Days are Africa/Algiers days.
 */
export type DueState = 'none' | 'overdue' | 'soon' | 'later';
export const dueState = (periodEnd: string | null | undefined, now: Date): DueState => {
  if (!periodEnd) return 'none';
  const at = new Date(periodEnd);
  // a value that is not a date has no end to show (and must never throw while a table renders)
  if (Number.isNaN(at.getTime())) return 'none';
  const end = Date.parse(`${algiersDay(at)}T00:00:00Z`);
  const today = Date.parse(`${algiersDay(now)}T00:00:00Z`);
  if (end < today) return 'overdue';
  return end - today <= 7 * DAY_MS ? 'soon' : 'later';
};

/** The role an account holds in one shop (an account may belong to several). */
export const roleIn = <R extends string>(workspaces: readonly { id: string; role: R }[], shopId: string): R | null => workspaces.find((w) => w.id === shopId)?.role ?? null;

/**
 * Sort of a list the API returns whole (the pages of one shop): by the value of `key`, empty values last in both
 * directions, text compared without case, ties kept in the order received.
 */
export function sortRows<Row>(rows: readonly Row[], sort: { key: string; dir: 'asc' | 'desc' } | null | undefined, value: (row: Row, key: string) => string | number | null | undefined): Row[] {
  if (!sort) return [...rows];
  const sign = sort.dir === 'desc' ? -1 : 1;
  return rows
    .map((row, index) => ({ row, index, v: value(row, sort.key) }))
    .sort((a, b) => {
      const ea = a.v === null || a.v === undefined || a.v === '';
      const eb = b.v === null || b.v === undefined || b.v === '';
      if (ea || eb) return ea && eb ? a.index - b.index : ea ? 1 : -1;
      const cmp = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : String(a.v).localeCompare(String(b.v), undefined, { sensitivity: 'base', numeric: true });
      return cmp * sign || a.index - b.index;
    })
    .map((x) => x.row);
}

/** « 42 % » or « — » when the rate has no base (never « NaN % »). */
export const pctText = (value: number | null | undefined): string => (value === null || value === undefined ? '—' : `${value} %`);
