// Pure rules of the support / settings / health admin screens (ADM-12/13/14). No business rule is computed here: the
// API gives statuses, SLA minutes and states; these helpers only map them to labels, tabs and query strings.
import { isAppVersion, moderationPolicyOf, QUEUE_REPLAY_ALL_MAX, type AdminTicketDto, type AppVersionDto, type FeatureFlagDto, type QueueHealthDto } from '@djaber/shared';
import type { OpsState } from '@djaber/ui';
import type { ApiQuery } from '@/lib/list-state';

/* ---------- durations: "20 min" · "2 h" · "3 h 25" ---------- */
export type DurationParts = { kind: 'min'; m: number } | { kind: 'h'; h: number } | { kind: 'hm'; h: number; m: number };
export function durationParts(minutes: number): DurationParts {
  const total = Math.max(0, Math.round(Math.abs(minutes)));
  if (total < 60) return { kind: 'min', m: total };
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m === 0 ? { kind: 'h', h } : { kind: 'hm', h, m: m };
}
export const durationKey = (p: DurationParts) => `adminOps.duration.${p.kind}`;
export const durationParams = (p: DurationParts) => (p.kind === 'min' ? { m: p.m } : p.kind === 'h' ? { h: p.h } : { h: p.h, m: String(p.m).padStart(2, '0') });

/* ---------- ADM-14 « Rejouer les N » ---------- */
/**
 * Toast of `POST /admin/queues/:name/replay-failed` (21/12: it said « Échecs remis en file » whatever was done): how many
 * jobs were really put back, and — when the action stopped at its maximum (1 000 per call) — how many are still failed.
 * `null` for an answer without the count (older API): the screen keeps the plain sentence.
 */
export function replayDone(result: unknown): { key: string; params: { count: number; remaining: number; max: number } } | null {
  const r = (result ?? {}) as { replayed?: unknown; remaining?: unknown; max?: unknown };
  if (typeof r.replayed !== 'number') return null;
  const remaining = typeof r.remaining === 'number' ? r.remaining : 0;
  const max = typeof r.max === 'number' ? r.max : QUEUE_REPLAY_ALL_MAX;
  const capped = remaining > 0 && r.replayed >= max;
  return { key: `adminHealth.queue.done.replay-failed.${capped ? 'capped' : 'count'}`, params: { count: r.replayed, remaining, max } };
}
/** More failed jobs than one action replays: the confirmation says so before the click. */
export const replayIsCapped = (failed: number): boolean => failed > QUEUE_REPLAY_ALL_MAX;

/* ---------- ADM-13 « Enregistrer »: the field a refusal belongs to ---------- */
export type SettingRefusal = { reason?: 'short' | 'long'; fields: Record<string, string> };
/**
 * `PUT /admin/settings/:key` refused (21/12: the motive and the two legal contacts had no place for it — the sentence
 * went under the whole panel, or nowhere once the « Motif » dialog had closed). `reason`: the motive is too short
 * (`ADMIN_REASON_REQUIRED`) or too long; `fields`: the message key of each named field of the value (`value.dpoEmail` ⇒ `dpoEmail`).
 */
export function settingRefusal(code: string | null, fields: Record<string, string> | undefined): SettingRefusal {
  const out: SettingRefusal = { fields: {} };
  if (code === 'ADMIN_REASON_REQUIRED') out.reason = 'short';
  else if (fields?.reason) out.reason = 'long';
  for (const [k, v] of Object.entries(fields ?? {})) if (k.startsWith('value.')) out.fields[k.slice('value.'.length)] = v;
  return out;
}

/* ---------- ADM-12 tabs and SLA pill ---------- */
export const TICKET_TABS = ['open', 'mine', 'pending', 'resolved', 'all'] as const;
export type TicketTab = (typeof TICKET_TABS)[number];
export const isTicketTab = (v: string | null | undefined): v is TicketTab => !!v && (TICKET_TABS as readonly string[]).includes(v);

/** Query of `GET /admin/support/tickets` for a tab (HELP-05: Ouverts / Assignés à moi / En attente du client / Résolus / Tous). */
export function ticketTabQuery(tab: TicketTab): ApiQuery {
  switch (tab) {
    case 'open':
      return { status: 'open' };
    case 'mine':
      return { assigneeId: 'me', status: 'open,pending_customer' };
    case 'pending':
      return { status: 'pending_customer' };
    case 'resolved':
      return { status: 'resolved,closed' };
    default:
      return {};
  }
}

export type SlaView = { kind: 'breached' | 'remaining' | 'waiting' | 'done'; minutes: number };
/** DÉPASSÉ DE n (red) · n RESTANTES (green) · EN ATTENTE CLIENT (muted); resolved / closed tickets show no SLA. */
export function ticketSla(t: Pick<AdminTicketDto, 'status' | 'slaBreached' | 'slaRemainingMin'>): SlaView {
  if (t.status === 'resolved' || t.status === 'closed') return { kind: 'done', minutes: 0 };
  if (t.status === 'pending_customer') return { kind: 'waiting', minutes: 0 };
  if (t.slaBreached || t.slaRemainingMin < 0) return { kind: 'breached', minutes: Math.abs(t.slaRemainingMin) };
  return { kind: 'remaining', minutes: t.slaRemainingMin };
}

/** Canned reply typed in the composer: "/sheets-reconnect" at the start of a word. Returns the partial key or null. */
export function cannedQuery(text: string, caret = text.length): string | null {
  const before = text.slice(0, caret);
  const m = /(?:^|\s)(\/[a-z0-9-]*)$/.exec(before);
  return m ? m[1]! : null;
}
/** Replaces the "/partial" before the caret by the canned body. */
export function insertCanned(text: string, caret: number, body: string): string {
  const before = text.slice(0, caret);
  const m = /(?:^|\s)(\/[a-z0-9-]*)$/.exec(before);
  if (!m) return `${before}${body}${text.slice(caret)}`;
  return `${before.slice(0, before.length - m[1]!.length)}${body}${text.slice(caret)}`;
}

/* ---------- ADM-14 queues ---------- */
export const queueState = (q: Pick<QueueHealthDto, 'state'>): OpsState => (q.state === 'ok' ? 'ok' : q.state === 'warning' ? 'warning' : q.state === 'incident' ? 'incident' : 'paused');

/** p95 cell: "0,4 s" · "48 s" · "14 min"; "—" when the queue completed nothing in the last hour. */
export type P95 = { kind: 'none' } | { kind: 's'; value: number } | { kind: 'min'; value: number };
export function p95(q: Pick<QueueHealthDto, 'p95Ms' | 'completedLastHour'>): P95 {
  if (!q.p95Ms && !q.completedLastHour) return { kind: 'none' };
  const s = q.p95Ms / 1000;
  if (s >= 600) return { kind: 'min', value: Math.round(s / 60) };
  return { kind: 's', value: s >= 10 ? Math.round(s) : Math.round(s * 10) / 10 };
}

/** KPI "jobs en retard": the non-OK queue with the largest backlog (waiting + delayed), else the largest overall. */
export function backlogQueue(queues: QueueHealthDto[]): QueueHealthDto | null {
  if (!queues.length) return null;
  const score = (q: QueueHealthDto) => q.waiting + q.delayed;
  const bad = queues.filter((q) => q.state !== 'ok');
  const pool = bad.length ? bad : queues;
  return [...pool].sort((a, b) => score(b) - score(a))[0] ?? null;
}

/* ---------- ADM-13 app versions & flags ---------- */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}
/** Raising `minVersion` is a "force update": the dialog asks for the 2FA code and shows the impact (PFS-01, AT-PFS-02). */
export const isForceUpdate = (current: Pick<AppVersionDto, 'minVersion'>, nextMin: string) => isAppVersion(nextMin) && compareVersions(nextMin, current.minVersion) > 0;
/**
 * The three version fields of « Versions de l'app » that are not written « x.y.z » (PFS-01; the same rule as the server,
 * `isAppVersion`): the dialog names them under the field before « Enregistrer » (22/12: « abc » was only refused on save,
 * « 1.2 » and « 1.2.3.4 » were stored).
 */
export const APP_VERSION_FIELDS = ['minVersion', 'recommendedVersion', 'latestVersion'] as const;
export type AppVersionField = (typeof APP_VERSION_FIELDS)[number];
export const badAppVersions = (v: Record<AppVersionField, string>): AppVersionField[] => APP_VERSION_FIELDS.filter((k) => !isAppVersion(v[k]));
/** `minVersion` cannot exceed the published version while the store has not published it (AT-PFS-02 warning). */
export const minAboveUnpublished = (v: Pick<AppVersionDto, 'storeStatus' | 'latestVersion'>, nextMin: string) => v.storeStatus !== 'published' && v.storeStatus !== 'rollout' && compareVersions(nextMin, v.latestVersion) > 0;

/** "CIBLE" cell of a flag: "100 %" · "20 % · Pro" · "liste : 3 espaces" · "50 % A/B". */
export type FlagTarget = { pct: number; plans: string[]; workspaces: number; abTest: boolean };
export function flagTarget(f: Pick<FeatureFlagDto, 'webPct' | 'mobilePct' | 'targeting'>): FlagTarget {
  return { pct: Math.max(f.webPct, f.mobilePct), plans: f.targeting.planSlugs ?? [], workspaces: f.targeting.workspaceIds?.length ?? 0, abTest: !!f.targeting.abTest };
}
/** Switch of the WEB / MOBILE column: on = the flag is active and its percentage is above 0. */
export const flagOn = (f: Pick<FeatureFlagDto, 'isActive'>, pct: number) => f.isActive && pct > 0;

/**
 * A draft whose base moved (PFS-018, fix 22/12 — another member saved while this tab was open): the fields the admin did
 * not touch follow the server, the touched ones stay as typed (12 « Modifié par quelqu'un d'autre »: draft kept).
 * `read` = the values the draft started from; `current` = the values the server holds now.
 */
export const rebaseDraft = <T extends Record<string, string>>(draft: T, read: T, current: T): T =>
  Object.fromEntries(Object.keys(draft).map((k) => [k, draft[k] === read[k] ? current[k] : draft[k]])) as T;
/** Whether two readings of a form hold the same values. */
export const sameValues = <T extends Record<string, string>>(a: T, b: T): boolean => Object.keys(a).every((k) => a[k] === b[k]);
/** The parameters of « Modifié par {name} {ago} » from the `409 CONFLICT` of a stale save; `someone` when the author is unknown. */
export const staleSaveParams = (c: { changedBy: string; changedAt: string | null }, someone: string, ago: (iso: string | null) => string): { name: string; ago: string } => ({
  name: c.changedBy.trim() || someone,
  ago: c.changedAt ? ago(c.changedAt) : '',
});

/* ---------- ADM-13 « Validation des produits »: the two AI switches (client point D16, 22/12) ---------- */
export type AiPolicy = { aiReview: boolean; aiAutoDecide: boolean };
/** The two AI switches as the API reads the setting `moderation_policy`: reading on unless switched off, deciding alone off unless switched on — and never without the reading. */
export const aiPolicyOf = (value: unknown): AiPolicy => {
  const p = moderationPolicyOf(value);
  return { aiReview: p.aiReview, aiAutoDecide: p.aiAutoDecide };
};
/** Turning the reading off turns « l'IA décide seule » off with it (the API refuses one without the other). */
export const withAiReview = (p: AiPolicy, on: boolean): AiPolicy => ({ aiReview: on, aiAutoDecide: on ? p.aiAutoDecide : false });
export const withAiAutoDecide = (p: AiPolicy, on: boolean): AiPolicy => ({ aiReview: p.aiReview, aiAutoDecide: on && p.aiReview });
