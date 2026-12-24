// Pure rules of « Configuration » (docs/specs/15-back-office-v3.md §5.10). No business rule lives here: the API gives the
// states and the figures; these helpers read the address (section, sub-tab), filter / sort / page the short lists the
// API returns whole (offers, packs, price lists, team, queues) and map records to the words of the columns.
import { CART_REMINDER_CREDITS_MAX, IMPERSONATION_SWITCHES, PLATFORM_PERMISSIONS, type CartRemindersPolicy, type CreditPackAdminDto, type ImpersonationPolicy, type PlanAdminDto, type PlatformInvitationDto, type PlatformMemberDto, type PlatformPermission, type PlatformTeamDto, type QueueHealthDto } from '@djaber/shared';
import { parseSort, type FilterValue, type ListState } from '@/lib/list-state';
import { BO_SETTINGS_READ, BO_SETTINGS_SECTIONS, BO_SETTINGS_TABS, type BoSettingsSection } from './specs';

/* ---------- the address: `?section=` and `?tab=` ---------- */
/** The sections a role may read, in the order of the rail. */
export const visibleSections = (can: (key: PlatformPermission) => boolean): BoSettingsSection[] => BO_SETTINGS_SECTIONS.filter((s) => can(BO_SETTINGS_READ[s]));
/** The section of the address; an unknown or unreadable one falls back to the first the role may read (`null`: none at all). */
export const sectionOf = (raw: string | null | undefined, visible: readonly BoSettingsSection[]): BoSettingsSection | null =>
  (visible as readonly string[]).includes(raw ?? '') ? (raw as BoSettingsSection) : (visible[0] ?? null);
/** The sub-tab of a section; `null` for a section without sub-tabs, the first one for an unknown value. */
export const tabOf = (section: BoSettingsSection, raw: string | null | undefined): string | null => {
  const tabs = BO_SETTINGS_TABS[section];
  return tabs.includes(raw ?? '') ? (raw as string) : (tabs[0] ?? null);
};
/**
 * Address of a section / sub-tab: the first visible section and the first sub-tab carry no parameter. Every other
 * parameter is dropped — filters, sort, page and the open sheet belong to the list that is left. `extra` adds the
 * filters of a deep link (« voir les échecs de cette file »).
 */
export function settingsHref(pathname: string, section: BoSettingsSection, tab: string | null | undefined, first: BoSettingsSection | null, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  if (section !== first) p.set('section', section);
  if (tab && tab !== BO_SETTINGS_TABS[section][0] && BO_SETTINGS_TABS[section].includes(tab)) p.set('tab', tab);
  for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
  const qs = p.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

/* ---------- a list the API returns whole: search, filters, sort and page applied in the page (state in the URL) ---------- */
export type LocalListConfig<Row> = {
  /** the text the search box reads (name, e-mail…), case ignored */
  text?: (row: Row) => string;
  /** filter name (as in the list spec) → whether the row is kept for the chosen value(s) */
  filters?: Record<string, (row: Row, values: string[]) => boolean>;
  /** sort key (as in the list spec) → the value compared; `null` goes last in both directions */
  sorts: Record<string, (row: Row) => number | string | null>;
};
const values = (v: FilterValue): string[] => (Array.isArray(v) ? v : typeof v === 'boolean' ? (v ? ['1'] : []) : [String(v)]);
export function localList<Row>(rows: readonly Row[], state: Pick<ListState, 'q' | 'filters' | 'sort' | 'page' | 'pageSize'>, cfg: LocalListConfig<Row>): { rows: Row[]; total: number } {
  const needle = state.q.trim().toLowerCase();
  const kept = rows.filter((r) => {
    if (needle && !(cfg.text?.(r) ?? '').toLowerCase().includes(needle)) return false;
    for (const [name, value] of Object.entries(state.filters)) {
      const test = cfg.filters?.[name];
      const chosen = values(value);
      if (test && chosen.length && !test(r, chosen)) return false;
    }
    return true;
  });
  const { key, dir } = parseSort(state.sort);
  const read = cfg.sorts[key];
  if (read) {
    const sign = dir === 'desc' ? -1 : 1;
    // the original order breaks ties, so two pages never share a row
    const indexed = kept.map((row, i) => ({ row, i, v: read(row) }));
    indexed.sort((a, b) => {
      if (a.v === null || b.v === null) return a.v === b.v ? a.i - b.i : a.v === null ? 1 : -1;
      const c = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : String(a.v).localeCompare(String(b.v), 'fr', { numeric: true, sensitivity: 'base' });
      return c * sign || a.i - b.i;
    });
    kept.splice(0, kept.length, ...indexed.map((x) => x.row));
  }
  const start = (state.page - 1) * state.pageSize;
  return { rows: kept.slice(start, start + state.pageSize), total: kept.length };
}

/* ---------- Offres ---------- */
export const OFFER_STATES = ['on_sale', 'hidden', 'inactive', 'archived'] as const;
export type OfferState = (typeof OFFER_STATES)[number];
/** Archived → no longer sold; « inactive » → nobody can subscribe; « hidden » → sold but not on the pricing page; else on sale. */
export const offerState = (p: Pick<PlanAdminDto, 'archivedAt' | 'isActive' | 'isVisible'>): OfferState => (p.archivedAt ? 'archived' : !p.isActive ? 'inactive' : !p.isVisible ? 'hidden' : 'on_sale');
/** A limit sorts by its number; « illimité » (−1) is above every number. */
const limitRank = (n: number | null | undefined): number | null => (n === null || n === undefined ? null : n < 0 ? Number.MAX_SAFE_INTEGER : n);
export const OFFERS_LOCAL: LocalListConfig<PlanAdminDto> = {
  text: (p) => `${p.name} ${p.slug}`,
  filters: { state: (p, v) => v.includes(offerState(p)) },
  sorts: {
    subscribers: (p) => p.subscribers,
    name: (p) => p.name,
    priceMonthly: (p) => p.priceMonthly,
    priceYearly: (p) => p.priceYearly,
    credits: (p) => limitRank(p.limits.monthlyCredits),
    pages: (p) => limitRank(p.limits.maxPages),
    agents: (p) => limitRank(p.limits.maxAgents),
    members: (p) => limitRank(p.limits.maxMembers),
    products: (p) => limitRank(p.limits.maxProducts),
    state: (p) => OFFER_STATES.indexOf(offerState(p)),
  },
};

export const PACK_STATES = ['active', 'hiddenMobile', 'inactive'] as const;
export type PackState = (typeof PACK_STATES)[number];
/** The three states the old « Crédits » page shows: switched off · sold on the site only · on sale. */
export const packState = (p: Pick<CreditPackAdminDto, 'isActive' | 'visibleMobile'>): PackState => (!p.isActive ? 'inactive' : !p.visibleMobile ? 'hiddenMobile' : 'active');
export const PACK_CHANNELS = ['web', 'google', 'apple'] as const;
export type PackChannel = (typeof PACK_CHANNELS)[number];
/** Where a pack is sold: on the site when visible there; in a store when visible in the app AND known to that store. */
export const packChannels = (p: Pick<CreditPackAdminDto, 'visibleWeb' | 'visibleMobile' | 'googleProductId' | 'appleProductId'>): PackChannel[] => [
  ...(p.visibleWeb ? (['web'] as const) : []),
  ...(p.visibleMobile && p.googleProductId ? (['google'] as const) : []),
  ...(p.visibleMobile && p.appleProductId ? (['apple'] as const) : []),
];
export const PACKS_LOCAL: LocalListConfig<CreditPackAdminDto> = {
  text: (p) => `${p.name} ${p.slug} ${p.googleProductId ?? ''} ${p.appleProductId ?? ''}`,
  filters: { state: (p, v) => v.includes(packState(p)), channel: (p, v) => packChannels(p).some((c) => v.includes(c)) },
  sorts: {
    sales: (p) => p.sales30d,
    name: (p) => p.name,
    credits: (p) => p.credits,
    price: (p) => p.priceWebDzd,
    perCredit: (p) => p.pricePerCreditDzd,
    google: (p) => p.googleProductId,
    apple: (p) => p.appleProductId,
    state: (p) => PACK_STATES.indexOf(packState(p)),
  },
};

/* ---------- Équipe: members and pending invitations in ONE list ---------- */
export const TEAM_ROLES = ['read', 'support', 'moderator', 'finance', 'super_admin'] as const;
export const TEAM_STATES = ['active', 'blocked', 'invited'] as const;
export type TeamState = (typeof TEAM_STATES)[number];
export type TeamRow = {
  /** `m:<userId>` or `i:<invitationId>` */
  id: string;
  name: string;
  email: string;
  role: string;
  /** `null` for an invitation: the account does not exist yet */
  twoFa: boolean | null;
  lastLoginAt: string | null;
  /** journal lines of the last 30 days; `null` while unknown or for an invitation */
  actions: number | null;
  state: TeamState;
  member: PlatformMemberDto | null;
  invitation: PlatformInvitationDto | null;
};
/**
 * The rows of « Équipe »: every member, then the invitations still waiting. A member whose access is blocked (account
 * blocked, or the double authentication rule applies and is not set up — the API says which) reads « bloqué ».
 */
export function teamRows(team: PlatformTeamDto, activity: ReadonlyMap<string, number> | null): TeamRow[] {
  const members = team.members.map((m): TeamRow => ({
    id: `m:${m.userId}`,
    name: `${m.firstName} ${m.lastName}`.trim(),
    email: m.email,
    role: m.platformRole,
    twoFa: m.totpEnabled,
    lastLoginAt: m.lastLoginAt,
    actions: activity ? (activity.get(m.userId) ?? 0) : null,
    state: m.accessBlocked ? 'blocked' : 'active',
    member: m,
    invitation: null,
  }));
  const invitations = team.invitations
    .filter((i) => !i.acceptedAt)
    .map((i): TeamRow => ({ id: `i:${i.id}`, name: '', email: i.email, role: i.platformRole, twoFa: null, lastLoginAt: null, actions: null, state: 'invited', member: null, invitation: i }));
  return [...members, ...invitations];
}
export const TEAM_LOCAL: LocalListConfig<TeamRow> = {
  text: (r) => `${r.name} ${r.email}`,
  filters: {
    role: (r, v) => v.includes(r.role),
    twoFa: (r, v) => r.twoFa !== null && v.includes(r.twoFa ? 'on' : 'off'),
    state: (r, v) => v.includes(r.state),
    // « Invité par »: the invitations a given administrator sent (a member's account does not keep who invited it)
    invitedById: (r, v) => !!r.invitation?.invitedBy && v.includes(r.invitation.invitedBy.id),
  },
  sorts: {
    person: (r) => r.name || r.email,
    role: (r) => (TEAM_ROLES as readonly string[]).indexOf(r.role),
    twoFa: (r) => (r.twoFa === null ? null : r.twoFa ? 1 : 0),
    lastLogin: (r) => (r.lastLoginAt ? Date.parse(r.lastLoginAt) : null),
    actions: (r) => r.actions,
    state: (r) => TEAM_STATES.indexOf(r.state),
  },
};

/**
 * « Ce que chaque rôle peut faire » (BO-08g): one chip per area, read from `PLATFORM_PERMISSIONS` — the table the API
 * checks. « Voir » is the reading of the back office; every other chip is the right to ACT in that area.
 */
export const ROLE_CAPABILITIES: { key: string; permission: PlatformPermission }[] = [
  { key: 'view', permission: 'admin.overview.read' },
  { key: 'shops', permission: 'admin.workspaces.write' },
  { key: 'enter', permission: 'admin.workspaces.impersonate' },
  { key: 'moderation', permission: 'admin.moderation.write' },
  { key: 'support', permission: 'admin.support.write' },
  { key: 'payments', permission: 'admin.billing.write' },
  { key: 'ai', permission: 'admin.ai.write' },
  { key: 'settings', permission: 'admin.settings.write' },
  { key: 'team', permission: 'admin.team.write' },
];
export const roleCapabilities = (role: string): string[] => ROLE_CAPABILITIES.filter((c) => (PLATFORM_PERMISSIONS[c.permission] as readonly string[]).includes(role)).map((c) => c.key);

/* ---------- Règles & limites: « Interdit à l'administrateur dans une boutique » ---------- */
/** The policy with one switch moved; the other three keep their value (the whole value is saved as one version). */
export const withImpersonationSwitch = (policy: ImpersonationPolicy, key: (typeof IMPERSONATION_SWITCHES)[number], on: boolean): ImpersonationPolicy => ({ ...policy, [key]: on });

/* ---------- Règles & limites: « Relances des clients » (PV-01 D4, 24/12/2026) ---------- */
export type RemindersForm = { credits: string; planOnly: boolean };
/**
 * What the dialog may save: the credits are a whole number from 0 to the limit (« 1,5 », « -1 », « abc », nothing ⇒ invalid);
 * the same values as the ones in force are no change.
 */
export const remindersForm = (form: RemindersForm, current: CartRemindersPolicy): { value: CartRemindersPolicy | null; blocked: 'invalid' | 'unchanged' | null } => {
  const raw = form.credits.trim();
  const n = /^\d{1,3}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < 0 || n > CART_REMINDER_CREDITS_MAX) return { value: null, blocked: 'invalid' };
  const value = { creditsPerReminder: n, planOnly: form.planOnly };
  return { value, blocked: value.creditsPerReminder === current.creditsPerReminder && value.planOnly === current.planOnly ? 'unchanged' : null };
};

/* ---------- Tâches en échec ---------- */
/** `?sheet=` of a failed job: `<queue>:<job id>` — a queue name holds no colon, a job id may. */
export const jobSheetId = (job: { queue: string; id: string }): string => `${job.queue}:${job.id}`;
export const parseJobSheetId = (sheet: string | null | undefined): { queue: string; id: string } | null => {
  const at = (sheet ?? '').indexOf(':');
  return at > 0 && at < (sheet ?? '').length - 1 ? { queue: sheet!.slice(0, at), id: sheet!.slice(at + 1) } : null;
};
/** The figures above the queues: what waits (waiting + delayed), what failed, how many queues are paused or not healthy. */
export const queueTotals = (queues: readonly Pick<QueueHealthDto, 'waiting' | 'delayed' | 'failed' | 'active' | 'state'>[]) => ({
  waiting: queues.reduce((n, q) => n + q.waiting + q.delayed, 0),
  active: queues.reduce((n, q) => n + q.active, 0),
  failed: queues.reduce((n, q) => n + q.failed, 0),
  paused: queues.filter((q) => q.state === 'paused').length,
  unhealthy: queues.filter((q) => q.state === 'warning' || q.state === 'incident').length,
});
/** The day of an instant in Africa/Algiers (`YYYY-MM-DD`; UTC+1 all year, no summer time). */
export const algiersDay = (iso: string): string => new Date(Date.parse(iso) + 3_600_000).toISOString().slice(0, 10);
/** A filter « between two days » on a date of the row, for the lists filtered in the page: `from` / `to` are days of Africa/Algiers, both included; a row without the date is left out. */
export const dayFilters = <Row>(at: (row: Row) => string | null | undefined): Record<'from' | 'to', (row: Row, values: string[]) => boolean> => ({
  from: (r, [day]) => {
    const iso = at(r);
    return !!iso && !!day && algiersDay(iso) >= day;
  },
  to: (r, [day]) => {
    const iso = at(r);
    return !!iso && !!day && algiersDay(iso) <= day;
  },
});
const QUEUE_STATE_ORDER = ['incident', 'warning', 'paused', 'ok'];
export const QUEUES_LOCAL: LocalListConfig<QueueHealthDto> = {
  text: (q) => q.name,
  // `from` / `to`: the day of the last failure the queue still holds (BO-08h « Dernier échec »)
  filters: { state: (q, v) => v.includes(q.state), ...dayFilters<QueueHealthDto>((q) => q.lastFailedAt) },
  sorts: {
    failed: (q) => q.failed,
    name: (q) => q.name,
    waiting: (q) => q.waiting,
    active: (q) => q.active,
    delayed: (q) => q.delayed,
    lastSuccess: (q) => (q.lastCompletedAt ? Date.parse(q.lastCompletedAt) : null),
    state: (q) => QUEUE_STATE_ORDER.indexOf(q.state),
  },
};
