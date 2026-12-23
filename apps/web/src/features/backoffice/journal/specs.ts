// URL contract of the list of « Journal » (docs/specs/15-back-office-v3.md §5.9): filter names = the query names of
// `GET /admin/audit-logs` (`AdminAuditQuerySchema`), sorts = `AUDIT_SORTS`.
import { AUDIT_SORTS } from '@djaber/shared';
import type { ListSpec } from '@/lib/list-state';

/**
 * BO-07 — `GET /admin/audit-logs`. `origin` = who wrote the line (`in_shop` = an administrator inside a shop);
 * `impersonationSessionId` = the lines of one such session (set by « Les actions de cette session »); `period` is a
 * rolling window, `from` / `to` two Africa/Algiers days (they win over `period`).
 */
export const BO_JOURNAL_LIST: ListSpec = {
  filters: { actorId: 'text', workspaceId: 'text', action: 'list', entity: 'list', origin: 'text', period: 'text', from: 'date', to: 'date', impersonationSessionId: 'text' },
  sorts: AUDIT_SORTS,
  defaultSort: '-at',
};

export const BO_JOURNAL_PERIODS = ['24h', '7d', '30d', '90d'] as const;
export type BoJournalPeriod = (typeof BO_JOURNAL_PERIODS)[number];
