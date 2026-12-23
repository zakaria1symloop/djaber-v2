// « Configuration » (docs/specs/15-back-office-v3.md §5.10) — pure rules: Algiers days, failed jobs list, contents sort.
import type { BoSettingsFailedJobRowDto } from '@djaber/shared';
import { algiersDayEnd, algiersDayStart, contentEditor, contentLocalesWritten, contentTitle, pageFailedJobs, sortContentIds, sortOf, type ContentSortRow } from './bo-settings.util';

const job = (o: Partial<BoSettingsFailedJobRowDto> & { id: string }): BoSettingsFailedJobRowDto => ({ queue: 'payments', name: 'charge', failedReason: 'boom', attemptsMade: 1, timestamp: '2026-12-20T10:00:00.000Z', finishedOn: '2026-12-20T10:00:05.000Z', replays: 0, ...o });

describe('Algiers days', () => {
  it('a day of Africa/Algiers starts and ends one hour before the UTC day', () => {
    expect(algiersDayStart('2026-12-23').toISOString()).toBe('2026-12-22T23:00:00.000Z');
    expect(algiersDayEnd('2026-12-23').toISOString()).toBe('2026-12-23T22:59:59.999Z');
  });
});

describe('sortOf', () => {
  it('reads the direction and falls back when no sort is given', () => {
    expect(sortOf('-queue', '-failedAt')).toEqual({ key: 'queue', desc: true });
    expect(sortOf('attempts', '-failedAt')).toEqual({ key: 'attempts', desc: false });
    expect(sortOf(undefined, '-failedAt')).toEqual({ key: 'failedAt', desc: true });
  });
});

describe('pageFailedJobs', () => {
  const jobs = [
    job({ id: 'a', queue: 'courier', name: 'shipment-create', failedReason: 'clé refusée', attemptsMade: 3, finishedOn: '2026-12-21T08:00:00.000Z' }),
    job({ id: 'b', queue: 'payments', name: 'charge', failedReason: 'timeout', attemptsMade: 1, finishedOn: '2026-12-22T23:30:00.000Z' }),
    job({ id: 'c', queue: 'courier', name: 'shipment-track', failedReason: null, attemptsMade: 5, finishedOn: null, timestamp: '2026-12-19T12:00:00.000Z' }),
  ];

  it('newest failure first by default; a job without an end instant counts from the instant it was added', () => {
    expect(pageFailedJobs(jobs, { page: 1, pageSize: 25 })).toEqual({ rows: [jobs[1], jobs[0], jobs[2]], total: 3 });
  });

  it('the period is read in Africa/Algiers, both days included', () => {
    // 22/12 23:30 UTC is already the 23rd in Algiers
    expect(pageFailedJobs(jobs, { from: '2026-12-23', to: '2026-12-23', page: 1, pageSize: 25 }).rows.map((j) => j.id)).toEqual(['b']);
    expect(pageFailedJobs(jobs, { from: '2026-12-19', to: '2026-12-21', page: 1, pageSize: 25 }).rows.map((j) => j.id)).toEqual(['a', 'c']);
    expect(pageFailedJobs(jobs, { to: '2026-12-18', page: 1, pageSize: 25 })).toEqual({ rows: [], total: 0 });
  });

  it('the search reads the job name and the error, case ignored', () => {
    expect(pageFailedJobs(jobs, { q: 'SHIPMENT', page: 1, pageSize: 25 }).rows.map((j) => j.id)).toEqual(['a', 'c']);
    expect(pageFailedJobs(jobs, { q: 'refusée', page: 1, pageSize: 25 }).rows.map((j) => j.id)).toEqual(['a']);
  });

  it('the shop filter keeps the jobs that worked for that shop; a job of the platform itself has none', () => {
    const shop = '0190a0a0-0000-7000-8000-000000000001';
    const mine = [{ ...jobs[0]!, workspaceId: shop }, { ...jobs[1]!, workspaceId: '0190a0a0-0000-7000-8000-000000000002' }, { ...jobs[2]!, workspaceId: null }];
    expect(pageFailedJobs(mine, { workspaceId: shop, page: 1, pageSize: 25 })).toEqual({ rows: [mine[0]], total: 1 });
    expect(pageFailedJobs(mine, { page: 1, pageSize: 25 }).total).toBe(3);
  });

  it('sorts by queue or attempts; ties go to the newest failure; the total is counted before the page', () => {
    expect(pageFailedJobs(jobs, { sort: 'queue', page: 1, pageSize: 25 }).rows.map((j) => j.id)).toEqual(['a', 'c', 'b']);
    expect(pageFailedJobs(jobs, { sort: '-attempts', page: 1, pageSize: 25 }).rows.map((j) => j.id)).toEqual(['c', 'a', 'b']);
    expect(pageFailedJobs(jobs, { sort: 'failedAt', page: 2, pageSize: 2 })).toEqual({ rows: [jobs[1]], total: 3 });
  });
});

describe('contents sort', () => {
  const at = (d: string) => new Date(`2026-12-${d}T10:00:00.000Z`);
  const who = (firstName: string) => ({ firstName, lastName: 'K.' });
  const rows: ContentSortRow[] = [
    { id: '1', key: 'livraison', status: 'draft', updatedAt: at('23'), locales: [{ locale: 'fr', title: 'Zones de livraison', body: 'x', updatedAt: at('23'), updatedBy: who('Zakaria') }] },
    {
      id: '2',
      key: 'credits',
      status: 'published',
      updatedAt: at('12'),
      locales: [
        { locale: 'fr', title: 'Comprendre les crédits', body: 'x', updatedAt: at('10'), updatedBy: who('Zakaria') },
        { locale: 'ar', title: 'الرصيد', body: 'x', updatedAt: at('12'), updatedBy: who('Mehdi') },
        { locale: 'en', title: 'Credits', body: '', updatedAt: at('11'), updatedBy: who('Zakaria') },
      ],
    },
    { id: '3', key: 'paiement', status: 'scheduled', updatedAt: at('18'), locales: [{ locale: 'fr', title: '  ', body: '', updatedAt: at('18'), updatedBy: null }] },
  ];

  it('what the columns read: French title or key, languages written, last writer', () => {
    expect(rows.map(contentTitle)).toEqual(['Zones de livraison', 'Comprendre les crédits', 'paiement']);
    expect(rows.map(contentLocalesWritten)).toEqual([1, 2, 0]);
    expect(rows.map(contentEditor)).toEqual(['Zakaria K.', 'Mehdi K.', '']);
  });

  it('newest change first by default, then every column both ways', () => {
    expect(sortContentIds(rows, undefined)).toEqual(['1', '3', '2']);
    expect(sortContentIds(rows, 'updatedAt')).toEqual(['2', '3', '1']);
    expect(sortContentIds(rows, 'title')).toEqual(['2', '3', '1']);
    expect(sortContentIds(rows, '-locales')).toEqual(['2', '1', '3']);
    expect(sortContentIds(rows, 'status')).toEqual(['1', '3', '2']);
    expect(sortContentIds(rows, '-updatedBy')).toEqual(['1', '2', '3']);
  });
});
