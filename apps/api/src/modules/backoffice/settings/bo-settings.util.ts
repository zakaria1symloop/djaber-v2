// Pure rules of « Configuration » (docs/specs/15-back-office-v3.md §5.10): the days of a period filter read in
// Africa/Algiers, the filter / sort / page of the failed jobs read across the queues, and the sort of the contents.
import type { BoSettingsContentSort, BoSettingsFailedJobRowDto } from '@djaber/shared';

/** Africa/Algiers is UTC+1 the whole year (no daylight saving): the first and the last instant of a calendar day there. */
export const algiersDayStart = (day: string): Date => new Date(`${day}T00:00:00.000+01:00`);
export const algiersDayEnd = (day: string): Date => new Date(`${day}T23:59:59.999+01:00`);

/** `-failedAt` ⇒ `{ key: 'failedAt', desc: true }`; a missing sort ⇒ the fallback. */
export const sortOf = <K extends string>(sort: string | undefined, fallback: `${'-' | ''}${K}`): { key: K; desc: boolean } => {
  const s = sort ?? fallback;
  return { key: s.replace(/^-/, '') as K, desc: s.startsWith('-') };
};

/** When a job failed: the instant its last attempt ended, the instant it was added when the worker never stamped the end. */
export const failedAt = (j: Pick<BoSettingsFailedJobRowDto, 'finishedOn' | 'timestamp'>): number => Date.parse(j.finishedOn ?? j.timestamp) || 0;

/**
 * The failed jobs of the list: kept when they failed inside `from … to` (days of Africa/Algiers, both ends included),
 * when `q` is part of their name or of their error (case ignored) and when they worked for the shop `workspaceId`; sorted (`failedAt` newest first by default, ties by
 * id so that two pages never share a row); then the page. `total` counts the rows kept, before the page.
 */
export function pageFailedJobs<T extends Omit<BoSettingsFailedJobRowDto, 'workspace'> & { workspaceId?: string | null }>(jobs: readonly T[], q: { from?: string; to?: string; q?: string; workspaceId?: string; sort?: string; page: number; pageSize: number }): { rows: T[]; total: number } {
  const from = q.from ? algiersDayStart(q.from).getTime() : -Infinity;
  const to = q.to ? algiersDayEnd(q.to).getTime() : Infinity;
  const needle = (q.q ?? '').trim().toLowerCase();
  const kept = jobs.filter((j) => {
    const at = failedAt(j);
    if (at < from || at > to) return false;
    if (q.workspaceId && j.workspaceId !== q.workspaceId) return false;
    return !needle || j.name.toLowerCase().includes(needle) || (j.failedReason ?? '').toLowerCase().includes(needle);
  });
  const { key, desc } = sortOf<'failedAt' | 'queue' | 'attempts'>(q.sort, '-failedAt');
  const value = (j: T): number | string => (key === 'queue' ? j.queue : key === 'attempts' ? j.attemptsMade : failedAt(j));
  kept.sort((a, b) => {
    const x = value(a);
    const y = value(b);
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    // the same queue or the same number of attempts: the newest failure first, then the id
    return (desc ? -c : c) || failedAt(b) - failedAt(a) || a.id.localeCompare(b.id);
  });
  const start = (q.page - 1) * q.pageSize;
  return { rows: kept.slice(start, start + q.pageSize), total: kept.length };
}

/** What the sort of « Contenus » reads on an entry (the page is fetched in full after the sort). */
export type ContentSortRow = { id: string; key: string; status: string; updatedAt: Date; locales: { locale: string; title: string; body: string; updatedAt: Date; updatedBy: { firstName: string; lastName: string } | null }[] };

const STATUS_ORDER = ['draft', 'scheduled', 'published', 'archived'];
/** French title of an entry, its key when the French title is empty — what the column « Titre » shows. */
export const contentTitle = (e: ContentSortRow): string => e.locales.find((l) => l.locale === 'fr')?.title.trim() || e.key;
/** How many of FR / AR / EN are written (a title and a body). */
export const contentLocalesWritten = (e: ContentSortRow): number => e.locales.filter((l) => l.title.trim() && l.body.trim()).length;
/** Name of the last person who wrote one of the texts (the column « Par »); empty when nobody did. */
export const contentEditor = (e: ContentSortRow): string => {
  const last = [...e.locales].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
  return last?.updatedBy ? `${last.updatedBy.firstName} ${last.updatedBy.lastName}`.trim() : '';
};

/** Ids of the entries in the order of the sort (`-updatedAt` by default); ties by last change (newest first), then id. */
export function sortContentIds(rows: readonly ContentSortRow[], sort: string | undefined): string[] {
  const { key, desc } = sortOf<BoSettingsContentSort>(sort, '-updatedAt');
  const value = (e: ContentSortRow): number | string =>
    key === 'title' ? contentTitle(e).toLowerCase() : key === 'locales' ? contentLocalesWritten(e) : key === 'status' ? STATUS_ORDER.indexOf(e.status) : key === 'updatedBy' ? contentEditor(e).toLowerCase() : e.updatedAt.getTime();
  return [...rows]
    .sort((a, b) => {
      const x = value(a);
      const y = value(b);
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'fr');
      return (desc ? -c : c) || b.updatedAt.getTime() - a.updatedAt.getTime() || a.id.localeCompare(b.id);
    })
    .map((e) => e.id);
}
