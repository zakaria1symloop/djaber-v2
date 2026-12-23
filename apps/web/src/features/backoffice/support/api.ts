'use client';
// Data layer of the « Support » area of the new back office: the routes `admin/bo/support/…` (counters of the tabs, priority
// of a ticket) and the one refresh every write of the area calls. The lists read `useAdminList` on their own path.
import type { AdminTicketDto, BoSupportSummaryDto, PlatformTeamDto } from '@djaber/shared';
import { useQueryClient } from '@tanstack/react-query';
import { adminWrite, useAdminGet, useAdminInvalidate } from '@/features/admin/api';
import { opsKeys } from '@/features/admin-ops/api';

export const BO_SUPPORT = '/admin/bo/support';

/** Counters of the four tabs and of the header sentences. */
export const useSupportSummary = () => useAdminGet<BoSupportSummaryDto>(`${BO_SUPPORT}/summary`);

/** The platform team — the people a ticket can be assigned to are picked from it (`assignableMembers`). */
export const usePlatformTeam = (enabled = true) => useAdminGet<PlatformTeamDto>(enabled ? '/admin/platform-members' : null);

export const setTicketPriority = (id: string, priority: AdminTicketDto['priority']) => adminWrite<AdminTicketDto>(`${BO_SUPPORT}/tickets/${encodeURIComponent(id)}/priority`, 'POST', { priority });

/** After any write of the area: the lists and counters of `admin/bo/support/…`, the ticket list and its figures. */
export function useSupportRefresh() {
  const qc = useQueryClient();
  const invalidate = useAdminInvalidate();
  return () => Promise.all([invalidate(BO_SUPPORT), qc.invalidateQueries({ queryKey: opsKeys.ticketsRoot }), qc.invalidateQueries({ queryKey: opsKeys.supportStats })]);
}
