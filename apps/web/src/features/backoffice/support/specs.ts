// URL specs of the lists of the « Support » area (docs/specs/15-back-office-v3.md §5.4). `tab` is a reserved parameter of
// the list state: a list that lives under a tab other than the first (`?tab=canned`…) declares that tab, so that a filter,
// a sort or a page change keeps the tab in the URL.
import type { ListSpec } from '@/lib/list-state';

/** Tabs of `/backoffice/support` (the first one has no `?tab=`). */
export const SUPPORT_TABS = ['tickets', 'canned', 'deletions', 'incidents'] as const;
export type SupportTab = (typeof SUPPORT_TABS)[number];

/** BO-05 — `GET /admin/support/tickets` (`sla` = open first, the earliest answer due first). */
export const BO_TICKETS_LIST: ListSpec = {
  filters: { status: 'list', category: 'list', slaBreached: 'bool', workspaceId: 'text', planSlug: 'list', priority: 'list', assigneeId: 'text', channel: 'list', createdFrom: 'date', createdTo: 'date' },
  sorts: ['sla', 'number', 'subject', 'workspace', 'status', 'priority', 'createdAt'],
  defaultSort: 'sla',
};

/** BO-05c — `GET /admin/bo/support/canned-replies`. */
export const BO_CANNED_LIST: ListSpec = {
  filters: { category: 'list', locale: 'text' },
  sorts: ['title', 'key', 'locales', 'used', 'updatedAt'],
  defaultSort: '-used',
  tabs: ['canned'],
};

/** BO-05d — `GET /admin/bo/support/deletions`. */
export const BO_DELETIONS_LIST: ListSpec = {
  filters: { kind: 'text', origin: 'list', state: 'list', workspaceId: 'text', requestedFrom: 'date', requestedTo: 'date' },
  sorts: ['requestedAt', 'code', 'kind', 'origin', 'person', 'workspace', 'state'],
  defaultSort: '-requestedAt',
  tabs: ['deletions'],
};

/** BO-05e — `GET /admin/bo/support/incidents`. */
export const BO_INCIDENTS_LIST: ListSpec = {
  filters: { status: 'list', component: 'list', startedFrom: 'date', startedTo: 'date' },
  sorts: ['startedAt', 'title', 'status', 'tickets', 'severity'],
  defaultSort: '-startedAt',
  tabs: ['incidents'],
};

export const ticketHref = (id: string) => `/backoffice/support/${id}`;
export const shopHref = (workspaceId: string) => `/backoffice/shops/${workspaceId}`;
