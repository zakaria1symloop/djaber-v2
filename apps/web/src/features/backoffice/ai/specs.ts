// URL contracts of the lists of « IA » (docs/specs/15-back-office-v3.md §5.6): one list per tab, filter names = the API
// query names (`admin/bo/ai/…`), sorts = the keys those routes accept. The lists of the tabs that read a whole array
// (versions of the instructions, routes, agent templates) are filtered, sorted and paged in the browser — same URL names.
import { BoAiCostSorts, BoAiLearningSorts, BoAiPricingVersionSorts, BoAiQualitySorts, BoAiUsageSorts } from '@djaber/shared';
import type { ListSpec } from '@/lib/list-state';

/** The tabs of the screen, in their order (`?tab=`; the first one has no parameter). */
export const BO_AI_TABS = ['instructions', 'models', 'usage', 'costs', 'calculator', 'quality', 'presets', 'learning'] as const;
export type BoAiTab = (typeof BO_AI_TABS)[number];
/** Every list declares the tabs so that writing a filter, a sort or a page keeps `?tab=` (the tab itself is `useBoTab`). */
const tabs = BO_AI_TABS.slice(1);
const period = { period: 'text', from: 'date', to: 'date' } as const;
/**
 * Filters by relation (ids of records, chosen in pickers): the shop, the plan it is on, its AI agent, the template the
 * agent was created from. (The API still reads `planSlug`; the screen no longer writes it — a plan is chosen by its record.)
 */
const shop = { workspaceId: 'text', planId: 'list', agentId: 'list', presetId: 'list' } as const;
/** …and what a call to the AI is linked to: the page of its conversation and its network, the model and its provider. */
const run = { channelId: 'list', platform: 'list', modelId: 'list', providerId: 'list' } as const;

/** BO-09 — the versions of the general instructions (`GET /admin/bo/ai/instructions`, the last 20). */
export const BO_AI_VERSIONS_LIST: ListSpec = { filters: { changedById: 'list' }, sorts: ['version', 'chars', 'by'], defaultSort: '-version', tabs };

/** BO-09b — the routes « Modèles par usage » (`GET /admin/ai-routes`). */
export const BO_AI_ROUTES_LIST: ListSpec = { filters: { providerId: 'list', modelId: 'list', state: 'list' }, sorts: ['capability', 'primary', 'fallback', 'credits', 'margin', 'state'], defaultSort: 'capability', tabs };

/** BO-09c — `GET /admin/bo/ai/usage`. */
export const BO_AI_USAGE_LIST: ListSpec = { filters: { ...period, ...shop, ...run, groupBy: 'text', use: 'list' }, sorts: BoAiUsageSorts, defaultSort: '-label', tabs };

/** BO-09d — `GET /admin/bo/ai/costs`. */
export const BO_AI_COSTS_LIST: ListSpec = { filters: { ...period, ...shop, ...run, groupBy: 'text', use: 'list' }, sorts: BoAiCostSorts, defaultSort: '-cost', tabs };

/** BO-09e — `GET /admin/bo/ai/pricing-versions`. */
export const BO_AI_PRICING_LIST: ListSpec = { filters: { createdById: 'text' }, sorts: BoAiPricingVersionSorts, defaultSort: '-version', tabs };

/** BO-09f — `GET /admin/bo/ai/quality`. */
export const BO_AI_QUALITY_LIST: ListSpec = { filters: { ...period, ...shop, ...run, groupBy: 'text' }, sorts: BoAiQualitySorts, defaultSort: '-replies', tabs };

/** BO-09g — the agent templates (`GET /admin/agent-presets`). */
export const BO_AI_PRESETS_LIST: ListSpec = { filters: { status: 'list', sector: 'list' }, sorts: ['name', 'version', 'shops', 'agents', 'status', 'order'], defaultSort: 'order', tabs };

/** BO-09h — `GET /admin/bo/ai/learning`. */
export const BO_AI_LEARNING_LIST: ListSpec = { filters: { ...period, ...shop, groupBy: 'text', type: 'list', state: 'text' }, sorts: BoAiLearningSorts, defaultSort: '-raised', tabs };
