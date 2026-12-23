// Pure rules of the « Journal » screen (docs/specs/15-back-office-v3.md §5.9) — unit-tested in `logic.spec.ts`.
import type { AuditImpersonationDto, AuditLogDto, AuditOrigin } from '@djaber/shared';

/**
 * Who wrote a line, as the « Origine » filter names it. A line written during a session of an administrator inside a
 * shop is `in_shop` whatever its actor type (spec 15 §4) — the same rule as the API (`auditOriginWhere`).
 */
export const journalOrigin = (r: { actor: Pick<AuditLogDto['actor'], 'type'>; context: Pick<AuditLogDto['context'], 'impersonationSessionId'> }): AuditOrigin => {
  if (r.context.impersonationSessionId) return 'in_shop';
  switch (r.actor.type) {
    case 'admin':
      return 'team';
    case 'user':
      return 'shop';
    case 'ai':
      return 'ai';
    case 'api':
    case 'api_key':
      return 'api';
    default:
      return 'system';
  }
};

/**
 * The query of `GET /admin/audit-logs` for the filters of the screen: the switch « Dans une boutique par l'équipe »
 * (`inShop` in the address) is the API's `impersonation=only` — every line written during a session inside a shop.
 */
export const journalApiQuery = (q: Record<string, string | number | boolean | string[]>): Record<string, string | number | boolean | string[]> => {
  const { inShop, ...rest } = q;
  return inShop === true ? { ...rest, impersonation: 'only' } : rest;
};

/** The roles of the « Rôle » filter that belong to Djaber's team; the others are roles of a member in a shop. */
export const TEAM_ROLES: readonly string[] = ['super_admin', 'support', 'moderator', 'finance', 'read'];

/** i18n key of the sentence of an action (`workspace.suspend` ⇒ « Boutique suspendue »); the slug is shown when no text names it. */
export const actionKey = (slug: string): string => `bo.journal.action.${slug}`;
/** Colour family of an action slug (REF — Component sheet): destructive red, money green, changes amber, the rest blue. */
export const actionTone = (slug: string): 'danger' | 'success' | 'warning' | 'info' =>
  /suspend|block|delete|impersonation|unmask|release|revoke|remove|purged/.test(slug) ? 'danger' : /credits|mark_paid|grant|payment/.test(slug) ? 'success' : /update|change|publish|version|plan/.test(slug) ? 'warning' : 'info';

/** i18n key of an actor's role: a platform role for the team, a membership role for a shop member; null when there is none. */
export const roleKey = (r: { actor: Pick<AuditLogDto['actor'], 'type' | 'role'> }, has: (key: string) => boolean): string | null => {
  const role = r.actor.role;
  if (!role) return null;
  const platform = `enum.PlatformRole.${role}`;
  const member = `enum.Membership.role.${role}`;
  const first = r.actor.type === 'admin' ? [platform, member] : [member, platform];
  return first.find(has) ?? null;
};

export type ChangedField = { key: string; before: unknown; after: unknown };
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/**
 * « Ce qui a changé »: the fields whose value differs between the two snapshots, in the order of the newer one. A line
 * with one snapshot only (a creation, a deletion) lists every field it holds; empty when nothing differs.
 */
export const changedFields = (before: Record<string, unknown> | null, after: Record<string, unknown> | null): ChangedField[] => {
  const keys = [...new Set([...Object.keys(after ?? {}), ...Object.keys(before ?? {})])];
  return keys.filter((k) => !same(before?.[k], after?.[k])).map((key) => ({ key, before: before?.[key] ?? null, after: after?.[key] ?? null }));
};
/** A snapshot value as one short text; `null` when there is none (the screen writes « — »); booleans are left to the screen. */
export const shownValue = (v: unknown): string | boolean | null => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  return JSON.stringify(v);
};

/** Browser and system named by a `User-Agent`, or null when it names neither (a script, an empty header). */
export const deviceOf = (userAgent: string | null | undefined): { browser: string | null; os: string | null; mobile: boolean } | null => {
  const ua = userAgent ?? '';
  if (!ua.trim()) return null;
  const browser = /Edg(e|A|iOS)?\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox' : /Chrome\/|CriOS\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Dart\//.test(ua) ? 'Djaber mobile' : null;
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : null;
  if (!browser && !os) return null;
  return { browser, os, mobile: /Mobile|Android|iPhone|iPad|Dart\//.test(ua) };
};

/** Whole minutes a session lasted (until `now` while it is open and not past its end); at least 1 once it started. */
export const sessionMinutes = (s: Pick<AuditImpersonationDto, 'startedAt' | 'endedAt' | 'expiresAt'>, now: Date): number => {
  const start = Date.parse(s.startedAt);
  const end = s.endedAt ? Date.parse(s.endedAt) : Math.min(now.getTime(), Date.parse(s.expiresAt));
  return Math.max(1, Math.round((end - start) / 60_000));
};
/** A session is open while it was not left and its time is not over. */
export const sessionOpen = (s: Pick<AuditImpersonationDto, 'endedAt' | 'expiresAt'>, now: Date): boolean => !s.endedAt && Date.parse(s.expiresAt) > now.getTime();

const PERIOD_DAYS: Record<string, number> = { '24h': 1, '7d': 7, '30d': 30, '90d': 90 };
/** Africa/Algiers day (UTC+1 all year) of an instant. */
export const algiersDay = (d: Date): string => new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10);
/**
 * The two days the export dialog opens on: the days of the list when it is filtered by days, else the rolling period of
 * the list (7 days when the list has none), ending today.
 */
export const exportRange = (f: { from?: string; to?: string; period?: string }, now: Date): { from: string; to: string } => {
  const today = algiersDay(now);
  const days = PERIOD_DAYS[f.period ?? ''] ?? 7;
  return { from: f.from || algiersDay(new Date(now.getTime() - days * 86_400_000)), to: f.to || today };
};
/** What blocks the export: a missing day, or an end before the start. */
export const exportRangeProblem = (from: string, to: string): 'missing' | 'inverted' | null => (!from || !to ? 'missing' : to < from ? 'inverted' : null);
