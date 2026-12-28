// Settings › Intégrations calls (contract-ready M11 §1, 02-next-route-map `/settings/integrations/[tab]`) + TanStack
// Query hooks and cache keys. Permission `integrations.manage` (Owner + Admin); every key starts with the workspace id.
import type {
  ApiKeyCreatedDto,
  ApiKeyDto,
  ApiKeysOverviewDto,
  CreateApiKeyInput,
  CreateStoreConnectionInput,
  CreateWebhookInput,
  PutSheetsInput,
  SheetsBackfillInput,
  SheetsIntegrationDto,
  SheetsPickerTokenDto,
  SheetsStatusDto,
  StoreConnectionCreatedDto,
  StoreConnectionDetailDto,
  StoreConnectionDto,
  StoreConnectionsOverviewDto,
  StoreExportDto,
  UpdateStoreConnectionInput,
  UpdateWebhookInput,
  WebhookCreatedDto,
  WebhookDeliveryDto,
  WebhookEndpointDto,
  WebhooksOverviewDto,
} from '@djaber/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, apiRaw } from '@/lib/api';
import type { ApiQuery } from '@/lib/list-state';
import { useWorkspaceId } from '@/lib/session';

export type DeliveriesPage = { rows: WebhookDeliveryDto[]; total: number; page: number; pageSize: number };

export const integrationsApi = {
  // Google Sheets (GSH-01…08)
  sheets: () => api<SheetsIntegrationDto>('/integrations/google-sheets'),
  sheetsStatus: () => api<SheetsStatusDto>('/integrations/google-sheets/status'),
  sheetsConnect: (returnTo: string) => api<{ url: string }>('/integrations/google-sheets/connect', { query: { returnTo } }),
  sheetsPicker: () => api<SheetsPickerTokenDto>('/integrations/google-sheets/picker-token', { method: 'POST', body: {} }),
  sheetsPut: (b: Partial<PutSheetsInput>) => api<SheetsIntegrationDto>('/integrations/google-sheets', { method: 'PUT', body: b }),
  sheetsBackfill: (b: SheetsBackfillInput, key: string) => api<{ jobId: string }>('/integrations/google-sheets/backfill', { method: 'POST', body: b, idempotent: key }),
  sheetsDisconnect: () => api<SheetsIntegrationDto>('/integrations/google-sheets', { method: 'DELETE' }),
  // Shops and ERP (docs/specs/16-store-connectors.md §9)
  stores: () => api<StoreConnectionsOverviewDto>('/store-connections'),
  store: (id: string) => api<StoreConnectionDetailDto>(`/store-connections/${id}`),
  createStore: (b: CreateStoreConnectionInput) => api<StoreConnectionCreatedDto>('/store-connections', { method: 'POST', body: b }),
  updateStore: (id: string, b: UpdateStoreConnectionInput) => api<StoreConnectionDto>(`/store-connections/${id}`, { method: 'PATCH', body: b }),
  deleteStore: (id: string) => api<null>(`/store-connections/${id}`, { method: 'DELETE' }),
  rotateStoreKey: (id: string) => api<StoreConnectionCreatedDto>(`/store-connections/${id}/rotate-key`, { method: 'POST', body: {} }),
  syncStore: (id: string, full: boolean) => api<StoreConnectionDto>(`/store-connections/${id}/sync`, { method: 'POST', body: { full } }),
  ignoreStoreIssue: (id: string, issueId: string) => api<StoreConnectionDetailDto>(`/store-connections/${id}/issues/${issueId}/ignore`, { method: 'POST', body: {} }),
  importStoreFile: (id: string, file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return api<StoreConnectionDto>(`/store-connections/${id}/import-file`, { method: 'POST', formData });
  },
  exportStoreOrders: (id: string, all: boolean) => api<StoreExportDto>(`/store-connections/${id}/export-orders`, { method: 'POST', body: { all } }),
  // API keys (API-01 / API-02)
  apiKeys: () => api<ApiKeysOverviewDto>('/api-keys'),
  createApiKey: (b: CreateApiKeyInput) => api<ApiKeyCreatedDto>('/api-keys', { method: 'POST', body: b }),
  revokeApiKey: (id: string) => api<ApiKeyDto>(`/api-keys/${id}/revoke`, { method: 'POST', body: {} }),
  // Outbound webhooks (API-03)
  webhooks: () => api<WebhooksOverviewDto>('/webhooks'),
  createWebhook: (b: CreateWebhookInput) => api<WebhookCreatedDto>('/webhooks', { method: 'POST', body: b }),
  updateWebhook: (id: string, b: UpdateWebhookInput) => api<WebhookEndpointDto>(`/webhooks/${id}`, { method: 'PATCH', body: b }),
  deleteWebhook: (id: string) => api<null>(`/webhooks/${id}`, { method: 'DELETE' }),
  testWebhook: (id: string, key: string) => api<WebhookDeliveryDto>(`/webhooks/${id}/test`, { method: 'POST', body: {}, idempotent: key }),
  enableWebhook: (id: string) => api<WebhookEndpointDto>(`/webhooks/${id}/enable`, { method: 'POST', body: {} }),
  rotateWebhookSecret: (id: string) => api<WebhookCreatedDto>(`/webhooks/${id}/rotate-secret`, { method: 'POST', body: {} }),
  deliveries: async (q: ApiQuery): Promise<DeliveriesPage> => {
    const r = await apiRaw<WebhookDeliveryDto[]>('/webhooks/deliveries', { query: q });
    const rows = Array.isArray(r.data) ? r.data : [];
    return { rows, total: r.meta?.total ?? rows.length, page: r.meta?.page ?? 1, pageSize: r.meta?.pageSize ?? 25 };
  },
  replayDelivery: (id: string, key: string) => api<WebhookDeliveryDto>(`/webhooks/deliveries/${id}/replay`, { method: 'POST', body: {}, idempotent: key }),
};

export const integrationKeys = {
  all: (ws: string) => [ws, 'integrations'] as const,
  sheets: (ws: string) => [ws, 'integrations', 'sheets'] as const,
  sheetsStatus: (ws: string) => [ws, 'integrations', 'sheets', 'status'] as const,
  stores: (ws: string) => [ws, 'integrations', 'stores'] as const,
  store: (ws: string, id: string) => [ws, 'integrations', 'stores', id] as const,
  apiKeys: (ws: string) => [ws, 'integrations', 'api-keys'] as const,
  webhooks: (ws: string) => [ws, 'integrations', 'webhooks'] as const,
  deliveries: (ws: string, q?: ApiQuery) => (q ? ([ws, 'integrations', 'deliveries', q] as const) : ([ws, 'integrations', 'deliveries'] as const)),
};

export const useSheets = () => {
  const ws = useWorkspaceId();
  return useQuery({ queryKey: integrationKeys.sheets(ws), queryFn: integrationsApi.sheets, enabled: !!ws });
};

/** Light poll of the sync health (GSH-07) while a sheet is chosen. */
export const useSheetsStatus = (enabled: boolean) => {
  const ws = useWorkspaceId();
  return useQuery({ queryKey: integrationKeys.sheetsStatus(ws), queryFn: integrationsApi.sheetsStatus, enabled: !!ws && enabled, refetchInterval: 15_000 });
};

/** Read again often while something moves (exchange running, shop not answered yet), else every 30 s. */
const storePace = (rows: StoreConnectionDto[]) => (rows.some((c) => c.syncing || c.status === 'pending') ? 3_000 : 30_000);
export const useStores = () => {
  const ws = useWorkspaceId();
  return useQuery({ queryKey: integrationKeys.stores(ws), queryFn: integrationsApi.stores, enabled: !!ws, refetchInterval: (q) => storePace(q.state.data?.connections ?? []) });
};
export const useStore = (id: string | null) => {
  const ws = useWorkspaceId();
  return useQuery({ queryKey: integrationKeys.store(ws, id ?? ''), queryFn: () => integrationsApi.store(id!), enabled: !!ws && !!id, refetchInterval: (q) => storePace(q.state.data ? [q.state.data] : []) });
};

export const useApiKeys = () => {
  const ws = useWorkspaceId();
  return useQuery({ queryKey: integrationKeys.apiKeys(ws), queryFn: integrationsApi.apiKeys, enabled: !!ws });
};

export const useWebhooks = () => {
  const ws = useWorkspaceId();
  return useQuery({ queryKey: integrationKeys.webhooks(ws), queryFn: integrationsApi.webhooks, enabled: !!ws });
};

/** Journal of every endpoint; refreshed every 10 s while a delivery is pending (worker retries). */
export const useDeliveries = (q: ApiQuery, enabled = true) => {
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: integrationKeys.deliveries(ws, q),
    queryFn: () => integrationsApi.deliveries(q),
    enabled: !!ws && enabled,
    placeholderData: keepPreviousData,
    refetchInterval: (query) => (query.state.data?.rows.some((r) => r.status === 'pending') ? 5_000 : 30_000),
  });
};
