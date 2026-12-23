// URL specs of the lists of the « Boutiques » area (docs/specs/15-back-office-v3.md §5.2). `tab` is a reserved parameter of
// the list state: a list that lives under a tab of the screen (`?tab=accounts`, `?tab=orders`…) declares that tab, so that
// a filter, a sort or a page change keeps the tab in the URL.
import { AUDIT_LIST, USERS_LIST, WORKSPACES_LIST } from '@/features/admin/specs';
import type { ListSpec } from '@/lib/list-state';

/** Tabs of `/backoffice/shops` (the first one has no `?tab=`). */
export const SHOPS_TABS = ['shops', 'accounts'] as const;
export type ShopsTab = (typeof SHOPS_TABS)[number];

/** Tabs of `/backoffice/shops/[id]`. */
export const SHOP_TABS = ['summary', 'billing', 'team', 'ai', 'orders', 'journal'] as const;
export type ShopTab = (typeof SHOP_TABS)[number];

/** BO-02 — `GET /admin/workspaces`. */
export const BO_SHOPS_LIST: ListSpec = { ...WORKSPACES_LIST, filters: { ...WORKSPACES_LIST.filters, ownerId: 'text', noOpenTicket: 'bool', reported: 'bool' } };

/** BO-02d — `GET /admin/users` (the platform role is not a filter here: it belongs to Configuration › Équipe). */
const { platformRole: _platformRole, ...ACCOUNT_FILTERS } = USERS_LIST.filters;
export const BO_ACCOUNTS_LIST: ListSpec = { ...USERS_LIST, filters: ACCOUNT_FILTERS, tabs: ['accounts'] };

/** BO-02f — `GET /admin/invoices?workspaceId=`. */
export const BO_SHOP_INVOICES_LIST: ListSpec = {
  filters: { kind: 'list', status: 'list', method: 'list', planId: 'list', packId: 'list', recordedById: 'text', from: 'date', to: 'date' },
  sorts: ['date', 'number', 'amount', 'status'],
  defaultSort: '-date',
  tabs: ['billing'],
};

/** BO-02g — `GET /admin/users?workspaceId=` (the shop is fixed by the page, not a filter). */
const { workspaceId: _workspaceId, ...TEAM_FILTERS } = ACCOUNT_FILTERS;
export const BO_SHOP_TEAM_LIST: ListSpec = { filters: TEAM_FILTERS, sorts: USERS_LIST.sorts, defaultSort: '-lastLoginAt', tabs: ['team'] };

/** BO-02h — `GET /admin/bo/shops/:id/pages` (the pages of the shop, the agent on each, its figures of the last 30 days). */
export const BO_SHOP_PAGES_LIST: ListSpec = {
  filters: { platform: 'list', status: 'list', agentId: 'text', noAgent: 'bool' },
  sorts: ['name', 'platform', 'agent', 'status', 'replies', 'orders', 'ratePct', 'reported', 'connectedAt', 'lastMessageAt'],
  defaultSort: 'name',
  tabs: ['ai'],
};

/** BO-02i — `GET /admin/bo/shops/:id/orders`. */
export const BO_SHOP_ORDERS_LIST: ListSpec = {
  filters: { status: 'list', source: 'list', provider: 'list', channelId: 'text', wilayaId: 'text', createdById: 'text', agentId: 'text', from: 'date', to: 'date' },
  sorts: ['orderedAt', 'number', 'total', 'status'],
  defaultSort: '-orderedAt',
  tabs: ['orders'],
};

/** BO-02k — `GET /admin/audit-logs?workspaceId=` (the shop is fixed by the page). */
export const BO_SHOP_JOURNAL_LIST: ListSpec = {
  filters: { actorId: 'text', action: 'list', impersonation: 'text', adminOnly: 'bool', origin: 'text', from: 'date', to: 'date' },
  sorts: AUDIT_LIST.sorts,
  defaultSort: AUDIT_LIST.defaultSort,
  tabs: ['journal'],
};
