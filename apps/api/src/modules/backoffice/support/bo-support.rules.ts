// Back office V3 — area « support » (spec 15 §5.4): the pure rules of the lists that merge or re-order records the database
// cannot sort by itself — the two kinds of deletion requests in one list, the canned replies by use, the incidents by title.
import {
  BoSupportDeletionStateValues,
  IncidentSeverityValues,
  IncidentStatusValues,
  type BoSupportDeletionKind,
  type BoSupportDeletionOrigin,
  type BoSupportDeletionState,
  type BoSupportDeletionsQuery,
} from '@djaber/shared';

/**
 * One state for the two kinds of requests:
 * account `pending_confirmation` / `grace` and customer data `pending` are « in progress »; `anonymised` / `done` are done;
 * `no_data` / `not_found` mean nothing was found to delete.
 */
export const boSupportDeletionState = (kind: BoSupportDeletionKind, status: string): BoSupportDeletionState => {
  if (kind === 'account') {
    if (status === 'blocked') return 'blocked';
    if (status === 'anonymised') return 'done';
    if (status === 'cancelled') return 'cancelled';
    return 'in_progress';
  }
  if (status === 'done') return 'done';
  if (status === 'no_data' || status === 'not_found') return 'no_data';
  return 'in_progress';
};

/** Where a request came from: accounts keep their source; customer data is Meta's callback or an e-mail handled by support. */
export const boSupportDeletionOrigin = (kind: BoSupportDeletionKind, source: string): BoSupportDeletionOrigin => {
  if (kind === 'customer_data') return source === 'admin' ? 'email' : 'meta';
  return source === 'public_page' ? 'public_page' : source === 'admin' ? 'admin' : 'app';
};

/** The fields of a request the list filters and sorts on (never a phone: the target of a customer request is not searchable). */
export type BoSupportDeletionLite = {
  key: string;
  id: string;
  kind: BoSupportDeletionKind;
  requestedAt: Date;
  origin: BoSupportDeletionOrigin;
  state: BoSupportDeletionState;
  /** customer data: the confirmation code; accounts have none */
  code: string | null;
  /** accounts: « first name last name » of the merchant; customer data: null */
  person: string | null;
  /** accounts: the e-mail (search only) */
  email: string | null;
  /** shops of the row: the one a customer request is limited to, the ones the merchant belongs to */
  workspaces: { id: string; name: string; logoUrl?: string | null }[];
  /** accounts: the merchant who asks; customer data: nobody (the customer has no account) */
  userId?: string | null;
  /** the administrator who registered the request (customer data) or last acted on it (accounts) */
  adminId?: string | null;
};

const dayStart = (day: string) => new Date(`${day}T00:00:00+01:00`).getTime();
const norm = (s: string) => s.toLocaleLowerCase('fr');

export const boSupportFilterDeletions = (rows: BoSupportDeletionLite[], q: Pick<BoSupportDeletionsQuery, 'kind' | 'origin' | 'state' | 'workspaceId' | 'userId' | 'adminId' | 'requestedFrom' | 'requestedTo' | 'q'>): BoSupportDeletionLite[] => {
  const from = q.requestedFrom ? dayStart(q.requestedFrom) : null;
  const to = q.requestedTo ? dayStart(q.requestedTo) + 86_400_000 : null;
  const needle = q.q ? norm(q.q) : null;
  return rows.filter((r) => {
    if (q.kind && r.kind !== q.kind) return false;
    if (q.origin?.length && !q.origin.includes(r.origin)) return false;
    if (q.state?.length && !q.state.includes(r.state)) return false;
    if (q.workspaceId && !r.workspaces.some((w) => w.id === q.workspaceId)) return false;
    if (q.userId && r.userId !== q.userId) return false;
    if (q.adminId && r.adminId !== q.adminId) return false;
    const at = r.requestedAt.getTime();
    if (from !== null && at < from) return false;
    if (to !== null && at >= to) return false;
    if (needle && ![r.code, r.person, r.email, ...r.workspaces.map((w) => w.name)].some((v) => v && norm(v).includes(needle))) return false;
    return true;
  });
};

type Value = string | number | null;
/**
 * Stable sort on one value: texts compared the French way (accents, « 2 » before « 10 »), an empty value always last whatever
 * the direction, ties in the order given (the caller passes the rows newest first).
 */
export const boSupportSort = <T>(rows: T[], sort: string | undefined, values: Record<string, (row: T) => Value>, fallback: string): T[] => {
  const asked = sort && values[sort.replace(/^-/, '')] ? sort : fallback;
  const desc = asked.startsWith('-');
  const get = values[asked.replace(/^-/, '')];
  if (!get) return rows;
  const cmp = (a: Value, b: Value) => {
    if (a === null || a === '') return b === null || b === '' ? 0 : 1;
    if (b === null || b === '') return -1;
    const d = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'fr', { numeric: true, sensitivity: 'base' });
    return desc ? -d : d;
  };
  return rows
    .map((row, i) => ({ row, i, v: get(row) }))
    .sort((a, b) => cmp(a.v, b.v) || a.i - b.i)
    .map((x) => x.row);
};

export const boSupportDeletionValues: Record<string, (r: BoSupportDeletionLite) => Value> = {
  requestedAt: (r) => r.requestedAt.getTime(),
  code: (r) => r.code,
  kind: (r) => (r.kind === 'customer_data' ? 0 : 1),
  origin: (r) => r.origin,
  person: (r) => r.person,
  workspace: (r) => r.workspaces[0]?.name ?? null,
  state: (r) => BoSupportDeletionStateValues.indexOf(r.state),
};

/** Languages a canned reply is written in, in the order fr · ar · en. */
export const boSupportCannedLocales = (body: unknown): string[] => {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  return ['fr', 'ar', 'en'].filter((l) => typeof b[l] === 'string' && (b[l] as string).trim().length > 0);
};

/** The filters of the canned replies the database cannot apply (the texts are one JSON value, the use is counted apart). */
export const boSupportFilterCanned = <T extends { category: string | null; body: unknown; used30d: number; updatedAt: string; createdBy: { id: string } }>(
  rows: T[],
  q: { category?: string[]; locale?: string; missingLocale?: string; unused?: boolean; createdById?: string; updatedFrom?: string; updatedTo?: string },
): T[] => {
  const from = q.updatedFrom ? dayStart(q.updatedFrom) : null;
  const to = q.updatedTo ? dayStart(q.updatedTo) + 86_400_000 : null;
  return rows.filter((c) => {
    if (q.category?.length && (c.category === null || !q.category.includes(c.category))) return false;
    const locales = boSupportCannedLocales(c.body);
    if (q.locale && !locales.includes(q.locale)) return false;
    if (q.missingLocale && locales.includes(q.missingLocale)) return false;
    if (q.unused && c.used30d > 0) return false;
    if (q.createdById && c.createdBy.id !== q.createdById) return false;
    const at = new Date(c.updatedAt).getTime();
    if (from !== null && at < from) return false;
    if (to !== null && at >= to) return false;
    return true;
  });
};

export const boSupportIncidentRank = { status: (s: string) => (IncidentStatusValues as readonly string[]).indexOf(s), severity: (s: string) => (IncidentSeverityValues as readonly string[]).indexOf(s) };

export const boSupportPage = <T>(rows: T[], q: { page: number; pageSize: number }): T[] => rows.slice((q.page - 1) * q.pageSize, q.page * q.pageSize);
