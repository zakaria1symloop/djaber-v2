// ADM-11 pure mapping of the URL (tabs, filters) and of the treatment panel (no business rule: the API decides).
import type { ReportAdminDto, ReportStatsDto } from '@djaber/shared';
import type { ApiQuery, ListSpec } from '@/lib/list-state';

export const REPORT_TABS = ['todo', 'customers', 'merchants', 'ai', 'done'] as const;
export type ReportTab = (typeof REPORT_TABS)[number];

export const REPORTS_SPEC: ListSpec = {
  filters: { type: 'list', severity: 'list', reporterKind: 'list', period: 'text' },
  sorts: ['createdAt'],
  defaultSort: '-createdAt',
  tabs: REPORT_TABS.filter((t) => t !== 'todo'),
};
export const reportTabOf = (tab: string | null): ReportTab => (tab && (REPORT_TABS as readonly string[]).includes(tab) ? (tab as ReportTab) : 'todo');

const OPEN = ['open', 'reviewing'];
/** Preset of each tab, merged over the URL filters (a tab's `type` wins over the Type filter). */
export function reportTabQuery(tab: ReportTab): ApiQuery {
  switch (tab) {
    case 'customers':
      return { type: ['customer', 'conversation'] };
    case 'merchants':
      return { type: ['merchant'] };
    case 'ai':
      return { type: ['ai_message'] };
    case 'done':
      return { status: ['actioned', 'dismissed'] };
    default:
      return { status: OPEN };
  }
}
export function reportTabCount(tab: ReportTab, s: ReportStatsDto | undefined): number | null {
  if (!s) return null;
  return { todo: s.tabs.todo, customers: s.tabs.customers, merchants: s.tabs.merchants, ai: s.tabs.aiContent, done: s.tabs.done }[tab];
}

/** "Période ⌄" presets → from / to (Africa/Algiers days, inclusive). */
export const PERIODS = ['24h', '7d', '30d', '90d'] as const;
export function periodRange(period: string, now = new Date()): { from: string; to: string } | null {
  const days = { '24h': 1, '7d': 7, '30d': 30, '90d': 90 }[period as (typeof PERIODS)[number]];
  if (!days) return null;
  const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  return { from: day(new Date(now.getTime() - (days - 1) * 86_400_000)), to: day(now) };
}

/** Decisions offered by the treatment panel, in the frame order; "more_info" is the secondary button. */
export const PANEL_DECISIONS = ['block_confirmed', 'platform_blacklist', 'reported_to_meta', 'dismissed'] as const;
export type PanelDecision = (typeof PANEL_DECISIONS)[number] | 'more_info';

/** A decision is offered when the server descriptor says so (or, without descriptors, when the target fits). */
export function decisionOffered(r: Pick<ReportAdminDto, 'type' | 'actions'>, d: PanelDecision): { offered: boolean; enabled: boolean; reasonCode?: string; cause?: string } {
  const desc = r.actions?.find((a) => a.key === d || a.key === `decide.${d}`);
  if (desc) {
    // why the server greys it (`reasonParams.cause`: report_about_merchant, report_without_phone) — shown under the label
    const cause = desc.enabled ? undefined : desc.reasonParams?.cause;
    return { offered: true, enabled: desc.enabled, reasonCode: desc.enabled ? undefined : desc.reasonCode, ...(typeof cause === 'string' ? { cause } : {}) };
  }
  if (d === 'block_confirmed' || d === 'platform_blacklist') return { offered: r.type === 'customer' || r.type === 'conversation', enabled: true };
  if (d === 'reported_to_meta') return { offered: r.type === 'customer' || r.type === 'conversation' || r.type === 'merchant', enabled: true };
  return { offered: true, enabled: true };
}

/** API query of the list: the URL state minus `sort` / `period` (not API names), the period as from / to, the tab preset. */
export function reportsApiQuery(base: ApiQuery, tab: ReportTab, now = new Date()): ApiQuery {
  const { sort: _sort, period, ...rest } = base;
  const range = typeof period === 'string' ? periodRange(period, now) : null;
  return { ...rest, ...(range ?? {}), ...reportTabQuery(tab) };
}

/**
 * i18n key of the sentence shown under a greyed decision (21/12: the reason was a hover text reading « Vérifiez les
 * champs. »). `null` ⇒ no sentence of its own: the role refusal is said once under the group (« Lecture seule… »), any
 * other code goes through the shared reason text.
 */
export const decisionOffKey = (o: { enabled: boolean; cause?: string }): string | null => (!o.enabled && o.cause ? `adminSafety.decisionOff.${o.cause}` : null);

export const isOpenReport = (r: Pick<ReportAdminDto, 'status'>) => OPEN.includes(r.status);

/** "HH:mm" of an excerpt line in Africa/Algiers. */
export const excerptTime = (iso: string) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Africa/Algiers', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

/** Current month in Africa/Algiers as `YYYY-MM` and the previous one (default of the compliance export). */
export function previousMonth(now = new Date()): string {
  const [y, m] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers', year: 'numeric', month: '2-digit' }).format(now).split('-').map(Number) as [number, number];
  const pm = m === 1 ? 12 : m - 1;
  const py = m === 1 ? y - 1 : y;
  return `${py}-${String(pm).padStart(2, '0')}`;
}

/**
 * A report opened by a platform auto-rule (04 §13) stores one technical line — `blocked_by_workspaces:3:7d — blacklist
 * proposed`, `merchant_reported_by_customers:4:30d — workspace review`. The screens say it in words (fix 22/12): the
 * rule, its count and its window, or null for anything else (a reporter's own words are shown as written).
 */
export const SYSTEM_REPORT_RULES = ['blocked_by_workspaces', 'merchant_reported_by_customers'] as const;
export type SystemReportDetails = { rule: (typeof SYSTEM_REPORT_RULES)[number]; count: number; days: number };
export function systemReportDetails(r: Pick<ReportAdminDto, 'reporterKind' | 'details'>): SystemReportDetails | null {
  if (r.reporterKind !== 'system') return null;
  const m = /^(blocked_by_workspaces|merchant_reported_by_customers):(\d+):(\d+)d(?![\p{L}\p{N}])/u.exec(r.details?.trim() ?? '');
  return m ? { rule: m[1] as SystemReportDetails['rule'], count: Number(m[2]), days: Number(m[3]) } : null;
}

/**
 * The other line a system report stores: `blocked_word:<word>`, written when an AI reply carried a word of the platform
 * list and was not sent (04 §13, `reply.processor`). The screens name the word in a sentence (it read
 * « BLOCKED_WORD:ARNAQUE », fix 22/12); null for anything else.
 */
export function blockedWordOfReport(r: Pick<ReportAdminDto, 'reporterKind' | 'details'>): string | null {
  if (r.reporterKind !== 'system') return null;
  const m = /^blocked_word:(.+)$/su.exec(r.details?.trim() ?? '');
  return m?.[1]?.trim() || null;
}
