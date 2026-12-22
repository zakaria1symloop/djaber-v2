// Settings › Sécurité — « Vos signalements à Djaber » (21/12): pure mapping of a report of the shop (`GET /safety/reports`)
// to what its row shows. No business rule: the status and the decision are the server's.
import type { SafetyReportView } from '@djaber/shared';

/** `/settings/security#reports` — where the notification « Signalement traité » opens the page. */
export const REPORTS_ANCHOR = 'reports';
/** URL parameter of the page of the list (the block shares the route with « Clients bloqués »: `blockPage`). */
export const REPORTS_PAGE_PARAM = 'reportPage';
export const REPORTS_PAGE_SIZE = 25;

export type ReportTone = 'warning' | 'info' | 'success' | 'neutral';
/** Waiting = amber, being examined = blue, handled = green, closed with no action = grey; an unknown status stays grey. */
export const reportStatusTone = (status: string): ReportTone => ({ open: 'warning', reviewing: 'info', actioned: 'success', dismissed: 'neutral' } as Record<string, ReportTone>)[status] ?? 'neutral';

/**
 * The decision the row words (`notification.value.decision.<decision>`, the words of the notification), or null:
 * - a report still open or being examined has none to show (« plus d'infos » sends the shop nothing: it stays « en cours »);
 * - a dismissed one is said by its pill (« CLASSÉ SANS SUITE »), not twice.
 */
export const reportDecisionShown = (r: Pick<SafetyReportView, 'status' | 'decision'>): string | null => (r.status === 'actioned' && r.decision && r.decision !== 'more_info' ? r.decision : null);

/** Page asked in the URL (`?reportPage=2`), 1 for anything else. */
export const reportsPageOf = (value: string | null): number => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? n : 1;
};
