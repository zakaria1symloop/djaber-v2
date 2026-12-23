// New back office — « Modération » (docs/specs/15-back-office-v3.md §5.3, Figma BO-04 … BO-04h): the pure rules of the screen —
// tabs, list specs (filter names = API query names), the request each tab sends, small readers. No React here.
import type { BoModerationSummaryDto, ModerationRuleKind, PlatformPermission, ReportAdminDto } from '@djaber/shared';
import type { ApiQuery, ListSpec } from '@/lib/list-state';

export const BO_MOD_PATH = '/admin/bo/moderation';

/** Tabs of the page (`?tab=`; the first one has no parameter). */
export const BO_MOD_TABS = ['products', 'shops', 'reported', 'customers', 'ai', 'appeals', 'decisions', 'rules'] as const;
export type BoModTab = (typeof BO_MOD_TABS)[number];
/** Read key of each tab (the old pages: `/admin/moderation` and `/admin/reports`). */
export const TAB_PERMISSION: Record<BoModTab, PlatformPermission> = {
  products: 'admin.moderation.read',
  shops: 'admin.moderation.read',
  reported: 'admin.safety.read',
  customers: 'admin.safety.read',
  ai: 'admin.safety.read',
  appeals: 'admin.moderation.read',
  decisions: 'admin.moderation.read',
  rules: 'admin.moderation.read',
};

// --- list specs ---------------------------------------------------------------------------------------------------------------
// `tabs: [<tab>]` keeps `?tab=` in the URL when a filter, the sort or the page of the list changes.
export const PRODUCTS_SPEC: ListSpec = {
  filters: { workspaceId: 'text', categoryId: 'text', type: 'list', aiFlag: 'list', aiVerdict: 'list', planSlug: 'list', trustLevel: 'list', from: 'date', to: 'date' },
  sorts: ['urgency', 'submittedAt', 'name', 'workspace', 'price', 'aiScore'],
  defaultSort: 'urgency',
};
export const SHOPS_SPEC: ListSpec = {
  filters: { trustLevel: 'list', status: 'list', planSlug: 'list', proposal: 'text', wilayaId: 'text', ownerId: 'text' },
  sorts: ['name', 'trustLevel', 'refused30d', 'reports30d', 'counterfeit90d'],
  defaultSort: '-refused30d',
  tabs: ['shops'],
};
const REPORT_FILTERS: ListSpec['filters'] = { handled: 'bool', type: 'list', severity: 'list', reporterKind: 'list', reason: 'list', workspaceId: 'text', from: 'date', to: 'date' };
const REPORT_SORTS = ['createdAt', 'severity', 'reason', 'status'] as const;
export const CUSTOMERS_SPEC: ListSpec = { filters: REPORT_FILTERS, sorts: REPORT_SORTS, defaultSort: '-createdAt', tabs: ['customers'] };
export const AI_ANSWERS_SPEC: ListSpec = { filters: REPORT_FILTERS, sorts: REPORT_SORTS, defaultSort: '-createdAt', tabs: ['ai'] };
export const MERCHANT_REPORTS_SPEC: ListSpec = { filters: REPORT_FILTERS, sorts: REPORT_SORTS, defaultSort: '-createdAt', tabs: ['reported'] };
export const APPEALS_SPEC: ListSpec = {
  filters: { handled: 'bool', decision: 'list', refusedBy: 'list', workspaceId: 'text' },
  sorts: ['submittedAt', 'deadlineAt', 'name', 'workspace'],
  defaultSort: '-submittedAt',
  tabs: ['appeals'],
};
export const DECISIONS_SPEC: ListSpec = {
  filters: { outcome: 'list', decidedBy: 'list', reviewerId: 'text', decision: 'list', workspaceId: 'text', type: 'list', from: 'date', to: 'date' },
  sorts: ['decidedAt', 'name', 'workspace'],
  defaultSort: '-decidedAt',
  tabs: ['decisions'],
};

// --- « Clients signalés » / « Réponses de l'IA signalées » ---------------------------------------------------------------------
export type ReportKind = 'customers' | 'ai' | 'merchants';
/**
 * Report types each tab lists: a customer is reported from their card (`customer`) or from a conversation (`conversation`);
 * a shop (`merchant`) or one of its products (`product`) is reported by a buyer from the public abuse form — tab « Boutiques
 * et produits signalés » (`?tab=reported`). Every type has a tab: a report never waits where nobody looks.
 */
export const REPORT_KIND_TYPES: Record<ReportKind, readonly ReportAdminDto['type'][]> = { customers: ['customer', 'conversation'], ai: ['ai_message'], merchants: ['merchant', 'product'] };
/** The report tab of each kind, and back. */
export const REPORT_KIND_TAB: Record<ReportKind, BoModTab> = { customers: 'customers', ai: 'ai', merchants: 'reported' };
export const reportKindOf = (tab: BoModTab): ReportKind | null => (tab === 'customers' ? 'customers' : tab === 'ai' ? 'ai' : tab === 'reported' ? 'merchants' : null);
export const OPEN_REPORT_STATUSES = ['open', 'reviewing'] as const;
export const HANDLED_REPORT_STATUSES = ['actioned', 'dismissed'] as const;
/**
 * `GET /admin/reports` of a tab: the types of the tab (the « Type » filter narrows them, never widens), and the reports to
 * treat — or, with « Déjà traités », the closed ones. `handled` is a switch of the page, not a parameter of the API.
 */
export function reportsQuery(kind: ReportKind, base: ApiQuery): ApiQuery {
  const { handled, type, ...rest } = base;
  const allowed = REPORT_KIND_TYPES[kind] as readonly string[];
  const asked = (Array.isArray(type) ? type : typeof type === 'string' ? [type] : []).filter((v) => allowed.includes(v));
  return { ...rest, type: asked.length ? asked : [...allowed], status: handled === true ? [...HANDLED_REPORT_STATUSES] : [...OPEN_REPORT_STATUSES] };
}
/** `GET /admin/bo/moderation/appeals`: the contested refusals waiting for an answer, or the answered ones. */
export function appealsQuery(base: ApiQuery): ApiQuery {
  const { handled, ...rest } = base;
  return { ...rest, status: handled === true ? 'decided' : 'pending' };
}
/** The reported answer of the AI: the message marked in the extract, else nothing (the row then shows the agent only). */
export const reportedText = (r: Pick<ReportAdminDto, 'excerpt'>): string | null => r.excerpt.find((m) => m.reported)?.text?.trim() || null;

// --- « Mots, marques et numéros interdits » -----------------------------------------------------------------------------------
/** Sub-lists of the tab (`?list=`; the first one has no parameter). */
export const RULE_LISTS = ['words', 'brands', 'categories', 'prices', 'numbers', 'auto'] as const;
export type RuleList = (typeof RULE_LISTS)[number];
/** The kinds of `ModerationRule` a sub-list holds; `numbers` (platform blacklist) and `auto` (automatic rules) are other records. */
export const RULE_LIST_KINDS: Record<RuleList, readonly ModerationRuleKind[]> = {
  words: ['blocked_word'],
  brands: ['protected_brand'],
  categories: ['prohibited_category', 'sensitive_category'],
  prices: ['price_reference'],
  numbers: [],
  auto: [],
};
export const ruleListOf = (raw: string | null | undefined): RuleList => ((RULE_LISTS as readonly string[]).includes(raw ?? '') ? (raw as RuleList) : 'words');
/** Address of a sub-list: only the tab and the sub-list stay (filters, sort and page belong to the list that is left). */
export const ruleListHref = (pathname: string, list: RuleList): string => (list === RULE_LISTS[0] ? `${pathname}?tab=rules` : `${pathname}?tab=rules&list=${list}`);
export const ruleListCount = (list: RuleList, s: Pick<BoModerationSummaryDto, 'rules'> | undefined): number | null => {
  if (!s || !RULE_LIST_KINDS[list].length) return null;
  return RULE_LIST_KINDS[list].reduce((n, k) => n + (s.rules[k] ?? 0), 0);
};
export const RULES_SPEC: ListSpec = {
  filters: { kind: 'list', locale: 'list', active: 'text' },
  sorts: ['value', 'kind', 'locale', 'isActive', 'updatedAt', 'referencePrice'],
  defaultSort: 'value',
  tabs: ['rules'],
};
export const NUMBERS_SPEC: ListSpec = { filters: { active: 'text' }, sorts: ['createdAt', 'phone', 'workspaceCount'], defaultSort: '-createdAt', tabs: ['rules'] };
/** `GET /admin/bo/moderation/rules` of a sub-list: its kinds (the « Liste » filter narrows them, never widens). */
export function rulesQuery(list: RuleList, base: ApiQuery): ApiQuery {
  const { kind, ...rest } = base;
  const allowed = RULE_LIST_KINDS[list] as readonly string[];
  const asked = (Array.isArray(kind) ? kind : typeof kind === 'string' ? [kind] : []).filter((v) => allowed.includes(v));
  return { ...rest, kind: asked.length ? asked : [...allowed] };
}

// --- small readers ------------------------------------------------------------------------------------------------------------
/** Share of the decisions the AI took alone, in whole percent; null when nothing was decided (never « 0 % of nothing »). */
export const aiSharePct = (s: Pick<BoModerationSummaryDto, 'decisions30d' | 'aiDecisions30d'> | undefined): number | null =>
  !s || s.decisions30d <= 0 ? null : Math.round((Math.min(s.aiDecisions30d, s.decisions30d) / s.decisions30d) * 100);

/** Previous / next row of the page around the open sheet (« ← Précédent », « Suivant → »). */
export function sheetNeighbours(ids: readonly string[], current: string | null): { prev: string | null; next: string | null; position: string | null } {
  const i = current ? ids.indexOf(current) : -1;
  if (i < 0) return { prev: null, next: null, position: null };
  return { prev: ids[i - 1] ?? null, next: ids[i + 1] ?? null, position: `${i + 1} / ${ids.length}` };
}

/** The state of the AI switches in one word: `off` nobody reads · `opinion` the AI reads, a person decides · `decides` the AI decides alone. */
export type AiMode = 'off' | 'opinion' | 'decides';
export const aiModeOf = (p: { aiReview: boolean; aiAutoDecide: boolean }): AiMode => (!p.aiReview ? 'off' : p.aiAutoDecide ? 'decides' : 'opinion');
