// ORD-13 calls (api-contract §3.7) + TanStack Query hooks. Every key starts with the orders prefix: a created order refreshes the list.
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { UnfinishedOrdersStats, UnfinishedOrderView } from '@djaber/shared';
import { api, apiRaw } from '@/lib/api';
import type { ApiQuery } from '@/lib/list-state';
import { useWorkspaceId } from '@/lib/session';
import type { OrderDraft } from '../contracts';

export type UnfinishedPage = { rows: UnfinishedOrderView[]; total: number };
export const unfinishedApi = {
  list: async (q: ApiQuery): Promise<UnfinishedPage> => {
    const r = await apiRaw<UnfinishedOrderView[]>('/orders/unfinished', { query: q });
    return { rows: r.data ?? [], total: r.meta?.total ?? r.data?.length ?? 0 };
  },
  stats: () => api<UnfinishedOrdersStats>('/orders/unfinished/stats'),
  handle: (id: string) => api<UnfinishedOrderView>(`/orders/unfinished/${id}/handle`, { method: 'POST', body: {} }),
  reopen: (id: string) => api<UnfinishedOrderView>(`/orders/unfinished/${id}/reopen`, { method: 'POST', body: {} }),
  /** the new-order form filled with what the customer gave (nothing is written) */
  draft: (id: string) => api<OrderDraft>(`/orders/unfinished/${id}/draft`),
};
export const unfinishedKeys = {
  all: (ws: string) => [ws, 'orders', 'unfinished'] as const,
  list: (ws: string, q: ApiQuery) => [ws, 'orders', 'unfinished', 'list', q] as const,
  stats: (ws: string) => [ws, 'orders', 'unfinished', 'stats'] as const,
};

export const useUnfinishedOrders = (q: ApiQuery) => {
  const ws = useWorkspaceId();
  return useQuery({ queryKey: unfinishedKeys.list(ws, q), queryFn: () => unfinishedApi.list(q), enabled: !!ws, placeholderData: keepPreviousData });
};
export const useUnfinishedStats = () => {
  const ws = useWorkspaceId();
  return useQuery({ queryKey: unfinishedKeys.stats(ws), queryFn: unfinishedApi.stats, enabled: !!ws, placeholderData: keepPreviousData });
};
export function useUnfinishedRefresh() {
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useCallback(() => qc.invalidateQueries({ queryKey: unfinishedKeys.all(ws) }), [ws, qc]);
}
