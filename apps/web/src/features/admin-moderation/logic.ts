// ADM-10 pure rules of the screen (no business decision: the API decides, these only map the URL and format values).
import type { ActionDescriptor, ModerationItemDto, ModerationStatsDto } from '@djaber/shared';
import { MODERATION_AUTO_APPROVE_SCORE } from '@djaber/shared';
import type { ApiQuery, ListSpec } from '@/lib/list-state';

export const MOD_TABS = ['todo', 'urgent', 'appeals', 'sample', 'rejected', 'prompts'] as const;
export type ModTab = (typeof MOD_TABS)[number];

/**
 * Retest 12/11 (Badro: « the page still says "product moderation"; filters to tell products from AI agent names »): the
 * « Type » filter of the queue — what a moderator reviews. The « Agents IA » tab only offers the agent types.
 */
export const MOD_TYPES = ['product', 'product_image', 'category', 'agent_name', 'agent_prompt'] as const;
export type ModType = (typeof MOD_TYPES)[number];
const AGENT_TYPES: readonly ModType[] = ['agent_name', 'agent_prompt'];
export const typeOptions = (tab: ModTab): readonly ModType[] => (tab === 'prompts' ? AGENT_TYPES : MOD_TYPES);

/**
 * journeys 16/11 J13-11: motifs of an agent-name review, mapped onto the stored `ModerationDecision` values (no schema change):
 * prohibited = offensive / forbidden name, misleading = impersonation (a person, another shop, Djaber), counterfeit = protected
 * brand, other = free text. Labels `adminMod.reasonName.<key>`.
 */
export const AGENT_NAME_REASONS = ['prohibited', 'misleading', 'counterfeit', 'other'] as const;

/** URL state: tab, search, filters with the API names (AdminModerationQuery), the reviewed item in `sheet`. */
export const MOD_SPEC: ListSpec = {
  filters: { type: 'list', aiFlag: 'list', scoreMin: 'text', scoreMax: 'text', trustLevel: 'list', categoryId: 'text', waitingOver: 'int' },
  sorts: ['urgency', 'submittedAt'],
  defaultSort: 'urgency',
  tabs: MOD_TABS.filter((t) => t !== 'todo'),
};

export const tabOf = (tab: string | null): ModTab => (tab && (MOD_TABS as readonly string[]).includes(tab) ? (tab as ModTab) : 'todo');

/**
 * Sort of the queue, kept in the URL (`?sort=`, the values of `AdminModerationQuery.sort`): urgency then age (default),
 * newest first, oldest first. « Rejetés » lists decided items — nothing is urgent there: newest first unless « oldest first »
 * is chosen. Labels `adminMod.sort.<SORT_LABEL>`.
 */
export const MOD_SORTS = ['urgency', '-submittedAt', 'submittedAt'] as const;
export type ModSort = (typeof MOD_SORTS)[number];
export const SORT_LABEL: Record<ModSort, 'urgency' | 'newest' | 'oldest'> = { urgency: 'urgency', '-submittedAt': 'newest', submittedAt: 'oldest' };
const DECIDED_SORTS: readonly ModSort[] = ['-submittedAt', 'submittedAt'];
export const sortOptions = (tab: ModTab): readonly ModSort[] => (tab === 'rejected' ? DECIDED_SORTS : MOD_SORTS);
/** The sort a tab applies for the sort of the URL: that one when the tab offers it, else the tab's first choice. */
export const sortOf = (tab: ModTab, sort: string | null | undefined): ModSort => {
  const offered = sortOptions(tab);
  return offered.includes(sort as ModSort) ? (sort as ModSort) : offered[0]!;
};

/** Query preset of a tab (contract-b ADM-10, merged over the URL filters). The appeals and sample tabs read their own endpoints. */
export function tabQuery(tab: ModTab): ApiQuery {
  switch (tab) {
    case 'urgent':
      return { status: ['pending'], priority: 'urgent' };
    case 'rejected':
      return { status: ['rejected', 'appeal_rejected'], sort: '-submittedAt' };
    case 'prompts':
      // owner request 11/11: agent names wait in the same tab as the agent prompts. Fix 21/12 (family of MOD-030): the tab
      // lists what its number counts — the agent items still waiting (`agentPrompts`); it listed the decided ones too, oldest first
      return { status: ['pending'], type: ['agent_prompt', 'agent_name'] };
    case 'appeals':
      return { status: 'pending' };
    case 'sample':
      return {};
    default:
      return { status: ['pending'] };
  }
}

/**
 * Request of the queue: the URL filters with the tab preset over them. On « Agents IA » the chosen types narrow the
 * preset (agent names only, prompts only); a choice with no agent type there keeps both. The sort of the URL is the one
 * the tab offers (`sortOf`): « oldest first » holds on « Rejetés », whose own default is newest first.
 */
export function queueQuery(tab: ModTab, base: ApiQuery): ApiQuery {
  const preset = tabQuery(tab);
  const sort: ApiQuery = typeof base.sort === 'string' ? { sort: sortOf(tab, base.sort) } : {};
  if (tab !== 'prompts') return { ...base, ...preset, ...sort };
  const chosen = (Array.isArray(base.type) ? base.type : typeof base.type === 'string' ? [base.type] : []).filter((x) => AGENT_TYPES.includes(x as ModType));
  return { ...base, ...preset, ...sort, type: chosen.length ? chosen : (preset.type as string[]) };
}

/**
 * Tab counts from the KPIs: each number is the number of rows its tab lists. MOD-030: « Rejetés » lists every refused item,
 * so it counts them all (`rejectedTotal`) — the 7-day figure stays on its KPI tile only. An API that does not send the
 * figure yet shows no number, never the 7-day one.
 */
export function tabCount(tab: ModTab, s: ModerationStatsDto | undefined): number | null {
  if (!s) return null;
  switch (tab) {
    case 'todo':
      return s.pending;
    case 'urgent':
      return s.urgent;
    case 'appeals':
      return s.appealsPending;
    case 'rejected':
      return s.rejectedTotal ?? null;
    case 'prompts':
      return s.agentPrompts;
    case 'sample':
      return s.autoApproved7d;
    default:
      return null;
  }
}

/** A refusal: decided against the merchant, contested or not. */
export const isRefusal = (status: string): boolean => status === 'rejected' || status === 'appealed' || status === 'appeal_rejected';
/** Short form of the message sent to the merchant, for a row of the list (one line of spaces, cut at a word with « … »). */
export function shortMessage(message: string | null | undefined, max = 90): string | null {
  const m = (message ?? '').replace(/\s+/g, ' ').trim();
  if (!m) return null;
  if (m.length <= max) return m;
  const cut = m.slice(0, max - 1);
  const atWord = cut.lastIndexOf(' ');
  return `${(atWord > max * 0.6 ? cut.slice(0, atWord) : cut).trimEnd()}…`;
}
/**
 * MOD-029: what the row of a refused item says about the refusal — the status and the motif (the parts joined by the caller's
 * labels), and the short message. Null for an item that was not refused.
 */
export function refusalSummary(item: Pick<ModerationItemDto, 'status' | 'decision' | 'merchantMessage'>): { status: string; decision: string | null; message: string | null } | null {
  if (!isRefusal(item.status)) return null;
  return { status: item.status, decision: item.decision, message: shortMessage(item.merchantMessage) };
}

/** Score buckets of the "Score ⌄" filter (scoreMin / scoreMax, 0–1). */
export const SCORE_BUCKETS = [
  { key: 'low', min: '0', max: '0.3' },
  { key: 'mid', min: '0.3', max: '0.7' },
  { key: 'high', min: '0.7', max: '0.9' },
  { key: 'auto', min: '0.9', max: '1' },
] as const;
export const scoreBucketOf = (min: string, max: string) => SCORE_BUCKETS.find((b) => b.min === min && b.max === max)?.key ?? null;

/** "Attente ⌄" presets in minutes since submission. */
export const WAITING_PRESETS = [30, 60, 120, 240, 1440] as const;

/** `0,31` (fr / ar use the comma, en the dot); null ⇒ "—". */
export function formatScore(score: number | null, locale: string): string {
  if (score === null || score === undefined || Number.isNaN(score)) return '—';
  const s = score.toFixed(2);
  return locale === 'en' ? s : s.replace('.', ',');
}
/** Every score under the auto-approval threshold is drawn red in the frame; at or over it, green. */
export const scoreTone = (score: number | null): 'danger' | 'success' | undefined => (score === null ? undefined : score >= MODERATION_AUTO_APPROVE_SCORE ? 'success' : 'danger');

/** "2 h 40" — waiting time in hours and minutes (Latin digits, no day unit: the SLA is counted in hours). */
/** Units of the viewer's language (journeys 16/11 J13-12: « 32 min » stayed Latin in Arabic) — `waitUnits(t)` in ui.tsx. */
export type WaitUnits = { min: string; h: string };
const LATIN_UNITS: WaitUnits = { min: 'min', h: 'h' };
export function formatWaiting(minutes: number, u: WaitUnits = LATIN_UNITS): string {
  const m = Math.max(0, Math.round(minutes));
  return `${Math.floor(m / 60)} ${u.h} ${String(m % 60).padStart(2, '0')}`;
}
/** "38 min" under one hour, "1 h 05" above; null ⇒ "—". */
export function formatDelay(minutes: number | null, u: WaitUnits = LATIN_UNITS): string {
  if (minutes === null || minutes === undefined) return '—';
  return minutes < 60 ? `${Math.round(minutes)} ${u.min}` : formatWaiting(minutes, u);
}

/** State of a decision for this row: the server descriptor when present, otherwise the role + status. */
export function decisionState(item: Pick<ModerationItemDto, 'status' | 'actions'>, key: string, canWrite: boolean): { enabled: boolean; reasonCode?: string } {
  const d: ActionDescriptor | undefined = item.actions?.find((a) => a.key === key || a.key === key.replace('-', '_'));
  if (!canWrite) return { enabled: false, reasonCode: 'FORBIDDEN' };
  if (d) return { enabled: d.enabled, reasonCode: d.enabled ? undefined : d.reasonCode };
  const open = item.status === 'pending' || item.status === 'changes_requested';
  return open ? { enabled: true } : { enabled: false, reasonCode: 'MODERATION_ITEM_ALREADY_DECIDED' };
}

/** Fields the moderator may mark as refused (names read by the merchant rejected view: `name`, `image:1`…). */
export function refusableFields(item: Pick<ModerationItemDto, 'product'>): string[] {
  if (!item.product) return [];
  const fields = ['name', 'description', 'price', 'category'];
  item.product.images.forEach((_, i) => fields.push(`image:${i + 1}`));
  return fields;
}
/**
 * Default refused fields = the fields the AI flagged (`aiFlags[].field`) and the flagged images. A flag on the images as a
 * whole (`field: 'images'`, e.g. `single_image`, `logo_in_image`) names no picture, so it pre-ticks none: only the image
 * carrying its own flag is pre-ticked.
 */
export function flaggedFields(item: Pick<ModerationItemDto, 'aiFlags' | 'product'>): string[] {
  const out = new Set<string>();
  // `variants` / `keywords` (PV1 keyword hits) are shown as evidence but are not refusable fields of the merchant view
  for (const f of item.aiFlags) if (f.field && !/^(images?|variants|keywords)$/i.test(f.field.trim())) out.add(normaliseField(f.field));
  item.product?.images.forEach((img, i) => {
    if (img.flag) out.add(`image:${i + 1}`);
  });
  return [...out];
}
/** `title` → `name`, `images.0` → `image:1` (same vocabulary as the merchant side). */
export function normaliseField(raw: string): string {
  const k = raw.trim().toLowerCase();
  const img = /^images?(?:[.:[\s#]+(\d+))?\]?$/.exec(k);
  if (img) {
    const n = img[1] === undefined ? 1 : Number(img[1]);
    return `image:${k.startsWith('images.') || k.includes('[') ? n + 1 : Math.max(1, n)}`;
  }
  if (k === 'title') return 'name';
  if (k === 'categoryid') return 'category';
  return k;
}

/** Price vs market reference: −87 % (integer, rounded half up); null when no reference. */
export function priceGapPct(price: number, reference: number | null): number | null {
  if (!reference || reference <= 0) return null;
  return Math.round(((price - reference) / reference) * 100);
}

export type ReviewDraft = { decision: string | null; message: string; fields: string[] };
/** Client-side check before a reject: a reason and a message are required (the API answers MODERATION_REASON_REQUIRED too). */
export function rejectReady(d: ReviewDraft): boolean {
  return !!d.decision && d.message.trim().length > 0;
}
