'use client';
// New back office — « Modération » data layer (15 §5.3). New read routes under `/admin/bo/moderation/…`; every write goes
// through the audited routes of the old admin (`modApi`, `safetyApi`, the workspace dialogs). Query keys start with `'admin'`,
// so `useModerationRefresh` (old panels and dialogs) and the admin WS events refresh these lists too.
import type { BoModerationSummaryDto, ReportStatsDto } from '@djaber/shared';
import { useAdminGet, useAdminInvalidate } from '@/features/admin/api';
import { BO_MOD_PATH } from './logic';

/** The tiles and the sentences of the page (`admin.moderation.read`). */
export const useBoModerationSummary = () => useAdminGet<BoModerationSummaryDto>(`${BO_MOD_PATH}/summary`);
/** Counts of the report tabs (`admin.safety.read`): not asked for a role that cannot open them. */
export const useBoReportStats = (enabled: boolean) => useAdminGet<ReportStatsDto>(enabled ? '/admin/reports/stats' : null);

/** After a write made by a dialog of another area (suspend, trust level): the lists and the figures of this page. */
export function useBoModerationRefresh() {
  const invalidate = useAdminInvalidate();
  return () => invalidate(BO_MOD_PATH, '/admin/moderation');
}
