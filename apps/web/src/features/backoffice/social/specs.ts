// URL contract of « Réseaux sociaux » (docs/specs/15-back-office-v3.md §5.7): filter names = the query names of
// `GET /admin/bo/social/pages` (`BoSocialPagesQuerySchema`), sorts = `BO_SOCIAL_PAGE_SORTS`.
import { BO_SOCIAL_PAGE_SORTS } from '@djaber/shared';
import type { ListSpec } from '@/lib/list-state';

/** The tabs of the screen, in their order (`?tab=`; the first one has no parameter). */
export const BO_SOCIAL_TABS = ['all', 'facebook', 'instagram', 'reconnect'] as const;
export type BoSocialTab = (typeof BO_SOCIAL_TABS)[number];

/**
 * BO-10 — `GET /admin/bo/social/pages`. Filters by relation keep the id of the record chosen in a picker: `workspaceId`
 * the shop, `ownerId` its owner, `planId` the plans it may be on, `agentId` the agent that answers on the page. `platform`
 * = the network (the tabs « Facebook » / « Instagram » win over it), `agent` = whether an agent answers, `period` = the
 * window of the figures of each row (24 h when absent); `lastMessageFrom` / `lastMessageTo` = two Africa/Algiers days on
 * the last message of the page. (The API still reads `planSlug`; the screen no longer writes it.) The list declares the
 * tabs so that writing a filter, a sort or a page keeps `?tab=` (the tab itself is `useBoTab`).
 */
export const BO_SOCIAL_LIST: ListSpec = {
  filters: { workspaceId: 'text', ownerId: 'text', planId: 'list', platform: 'list', agent: 'text', agentId: 'text', status: 'list', period: 'text', lastMessageFrom: 'date', lastMessageTo: 'date' },
  sorts: BO_SOCIAL_PAGE_SORTS,
  defaultSort: '-lastMessageAt',
  tabs: BO_SOCIAL_TABS.slice(1),
};
