// « Configuration » (docs/specs/15-back-office-v3.md §5.10): the sections of the rail (`?section=`), the sub-tabs of a
// section (`?tab=`) and the URL contract of each list — ONE list per section or sub-tab. Filter names are the API query
// names when the API filters (contents, failed jobs); the other lists are read whole and filtered in the page. A filter
// by relation carries the id of the record picked (`updatedById`, `createdById`, `invitedById`, `workspaceId`).
import type { PlatformPermission } from '@djaber/shared';
import type { ListSpec } from '@/lib/list-state';

/** The sections of the rail, in their order; the first one a role may read has no parameter. */
export const BO_SETTINGS_SECTIONS = ['offers', 'contents', 'app', 'rules', 'team', 'jobs'] as const;
export type BoSettingsSection = (typeof BO_SETTINGS_SECTIONS)[number];
/** The key a role needs to read a section (a section it cannot read is left out of the rail). */
export const BO_SETTINGS_READ: Record<BoSettingsSection, PlatformPermission> = {
  offers: 'admin.billing.read',
  contents: 'admin.cms.read',
  app: 'admin.settings.read',
  rules: 'admin.settings.read',
  team: 'admin.team.read',
  jobs: 'admin.health.read',
};

/** « Offres »: the offers, the AI credit packs, the versions of the credit price list. */
export const BO_OFFER_TABS = ['offers', 'packs', 'pricing'] as const;
export type BoOfferTab = (typeof BO_OFFER_TABS)[number];
/** « Contenus »: one tab per kind of text — the four of the frame first, then the kinds the platform also holds. */
export const BO_CONTENT_TABS = ['help', 'announcement', 'legal', 'email', 'plan_text', 'system_message_default', 'page'] as const;
export type BoContentTab = (typeof BO_CONTENT_TABS)[number];
/** « Tâches en échec »: the failed jobs, then the queues they come from. */
export const BO_JOB_TABS = ['failed', 'queues'] as const;
export type BoJobTab = (typeof BO_JOB_TABS)[number];

/** Sub-tabs of each section (none ⇒ the section is one panel or one list). */
export const BO_SETTINGS_TABS: Record<BoSettingsSection, readonly string[]> = {
  offers: BO_OFFER_TABS,
  contents: BO_CONTENT_TABS,
  app: [],
  rules: [],
  team: [],
  jobs: BO_JOB_TABS,
};

// Every list declares the sub-tabs of its section so that writing a filter, a sort or a page keeps `?tab=`
// (`section` is not a list parameter: it is always kept).
const offerTabs = BO_OFFER_TABS.slice(1);
const contentTabs = BO_CONTENT_TABS.slice(1);
const jobTabs = BO_JOB_TABS.slice(1);

/** BO-08b — `GET /admin/plans` (read whole). */
export const BO_OFFERS_LIST: ListSpec = {
  filters: { state: 'list' },
  sorts: ['subscribers', 'name', 'priceMonthly', 'priceYearly', 'credits', 'pages', 'agents', 'members', 'products', 'state'],
  defaultSort: '-subscribers',
  tabs: offerTabs,
};
/** BO-08c — `GET /admin/credit-packs` (read whole). */
export const BO_PACKS_LIST: ListSpec = {
  filters: { state: 'list', channel: 'list' },
  sorts: ['sales', 'name', 'credits', 'price', 'perCredit', 'google', 'apple', 'state'],
  defaultSort: '-sales',
  tabs: offerTabs,
};
/** BO-08c — `GET /admin/credit-pricing/versions` (read whole). */
export const BO_PRICING_LIST: ListSpec = {
  filters: { createdById: 'text', from: 'date', to: 'date' },
  sorts: ['version', 'effectiveAt', 'creditPrice', 'usdToDzd', 'margin'],
  defaultSort: '-version',
  tabs: offerTabs,
};
/** BO-08d — `GET /admin/bo/settings/contents` (the type is the tab). */
export const BO_CONTENTS_LIST: ListSpec = {
  filters: { category: 'text', missingLocale: 'text', status: 'list', updatedById: 'text', from: 'date', to: 'date', target: 'text', createdById: 'text' },
  sorts: ['updatedAt', 'title', 'locales', 'status', 'updatedBy'],
  defaultSort: '-updatedAt',
  tabs: contentTabs,
};
/** BO-08g — `GET /admin/platform-members` (members and pending invitations, read whole). */
export const BO_TEAM_LIST: ListSpec = {
  filters: { role: 'list', twoFa: 'text', state: 'list', invitedById: 'text' },
  sorts: ['person', 'role', 'twoFa', 'lastLogin', 'actions', 'state'],
  defaultSort: 'person',
};
/** BO-08h — `GET /admin/bo/settings/failed-jobs`. */
export const BO_FAILED_JOBS_LIST: ListSpec = {
  filters: { queue: 'list', from: 'date', to: 'date', workspaceId: 'text' },
  sorts: ['failedAt', 'queue', 'attempts'],
  defaultSort: '-failedAt',
  tabs: jobTabs,
};
/** BO-08h — the queues of `GET /admin/health` (read whole). `from` / `to` = the day of the last failure. */
export const BO_QUEUES_LIST: ListSpec = {
  filters: { state: 'list', from: 'date', to: 'date' },
  sorts: ['failed', 'name', 'waiting', 'active', 'delayed', 'lastSuccess', 'state'],
  defaultSort: '-failed',
  tabs: jobTabs,
};
