// Pure rules of the Accueil screen (docs/specs/15-back-office-v3.md §5.1): where each line of « À traiter », each alert
// and each search result leads, and how the list is ordered.
import { BO_HOME_TODO_KINDS, type AdminAlertCode, type BoHomeSearchDto, type BoHomeTodoDto, type BoHomeTodoKind } from '@djaber/shared';

export const TODO_KINDS = BO_HOME_TODO_KINDS;
export const isTodoKind = (v: string | null | undefined): v is BoHomeTodoKind => (TODO_KINDS as readonly string[]).includes(v ?? '');

/** Tab of Modération that holds the reports of a type. */
const REPORT_TAB: Record<string, string> = { customer: 'customers', conversation: 'customers', ai_message: 'ai', merchant: 'reported', product: 'reported' };

/** The whole list a counter is taken from. */
export const kindHref = (kind: BoHomeTodoKind): string =>
  ({
    ticket: '/backoffice/support',
    payment: '/backoffice/payments?tab=to-record',
    product: '/backoffice/moderation',
    appeal: '/backoffice/moderation?tab=appeals',
    report: '/backoffice/moderation?tab=customers',
    trial: '/backoffice/payments?status=trial',
    channel: '/backoffice/social',
  })[kind];

/** « Ouvrir » of a line: the record itself where the area opens one from its address, else its list. */
export const todoHref = (r: Pick<BoHomeTodoDto, 'kind' | 'id' | 'detail'>): string => {
  switch (r.kind) {
    case 'ticket':
      return `/backoffice/support/${r.id}`;
    case 'payment':
      return `/backoffice/payments?tab=to-record&sheet=${r.id}`;
    case 'product':
      return `/backoffice/moderation?sheet=${r.id}`;
    case 'appeal':
      return `/backoffice/moderation?tab=appeals&sheet=${r.id}`;
    case 'report':
      return `/backoffice/moderation?tab=${REPORT_TAB[r.detail ?? ''] ?? 'customers'}&sheet=${r.id}`;
    case 'trial':
      return `/backoffice/shops/${r.id}?tab=billing`;
    case 'channel':
      return `/backoffice/social?sheet=${r.id}`;
  }
};

/** Where an alert of the platform is handled in the new back office. */
export const alertHref = (code: AdminAlertCode): string =>
  ({
    ai_error_rate: '/backoffice/ai',
    ai_route_degraded: '/backoffice/ai',
    ai_request_too_large: '/backoffice/ai',
    ig_review_backlog: '/backoffice/social',
    credits_exhausted: '/backoffice/shops',
    queue_delay: '/backoffice/settings?section=jobs',
    courier_key_expired: '/backoffice/shops',
    moderation_sla: '/backoffice/moderation',
    ticket_sla: '/backoffice/support',
    dunning_overdue: '/backoffice/payments?status=dunning',
  })[code];

export const TODO_SORTS = ['what', 'shop', 'since'] as const;
export type TodoSortKey = (typeof TODO_SORTS)[number];
export type TodoSort = { key: TodoSortKey; dir: 'asc' | 'desc' };
/** `?sort=since:desc`; anything else = the order of the server (what is late first, then the oldest). */
export const parseTodoSort = (raw: string | null | undefined): TodoSort | null => {
  const [key, dir] = (raw ?? '').split(':');
  return (TODO_SORTS as readonly string[]).includes(key ?? '') && (dir === 'asc' || dir === 'desc') ? { key: key as TodoSortKey, dir } : null;
};

/** The lines of one kind (or all), in the asked order. `what` follows the order of the counters. */
export const todoRows = (rows: readonly BoHomeTodoDto[], kind: BoHomeTodoKind | null, sort: TodoSort | null): BoHomeTodoDto[] => {
  const list = kind ? rows.filter((r) => r.kind === kind) : [...rows];
  if (!sort) return list;
  const by: Record<TodoSortKey, (r: BoHomeTodoDto) => string | number> = {
    what: (r) => TODO_KINDS.indexOf(r.kind),
    shop: (r) => (r.workspace?.name ?? '').toLocaleLowerCase(),
    since: (r) => r.since,
  };
  const pick = by[sort.key];
  const sign = sort.dir === 'asc' ? 1 : -1;
  return list
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const x = pick(a.r);
      const y = pick(b.r);
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return c ? c * sign : a.i - b.i;
    })
    .map((x) => x.r);
};

export const SEARCH_GROUPS = ['shops', 'accounts', 'pages', 'tickets', 'invoices'] as const;
export type SearchGroup = (typeof SEARCH_GROUPS)[number];
export type SearchItem =
  | { group: 'shops'; id: string; href: string; row: BoHomeSearchDto['shops'][number] }
  | { group: 'accounts'; id: string; href: string; row: BoHomeSearchDto['accounts'][number] }
  | { group: 'pages'; id: string; href: string; row: BoHomeSearchDto['pages'][number] }
  | { group: 'tickets'; id: string; href: string; row: BoHomeSearchDto['tickets'][number] }
  | { group: 'invoices'; id: string; href: string; row: BoHomeSearchDto['invoices'][number] };

/** The results in the order they are drawn (↑ ↓ walk this list), each with the place it opens. */
export const searchItems = (d: BoHomeSearchDto | undefined): SearchItem[] =>
  !d
    ? []
    : [
        ...d.shops.map((row) => ({ group: 'shops' as const, id: row.id, href: `/backoffice/shops/${row.id}`, row })),
        ...d.accounts.map((row) => ({ group: 'accounts' as const, id: row.id, href: `/backoffice/shops?tab=accounts&sheet=${row.id}`, row })),
        ...d.pages.map((row) => ({ group: 'pages' as const, id: row.id, href: `/backoffice/social?sheet=${row.id}`, row })),
        ...d.tickets.map((row) => ({ group: 'tickets' as const, id: row.id, href: `/backoffice/support/${row.id}`, row })),
        ...d.invoices.map((row) => ({ group: 'invoices' as const, id: row.id, href: `/backoffice/payments?tab=invoices&sheet=${row.id}`, row })),
      ];

/** ↑ ↓ in the results: wraps around; −1 = nothing chosen yet. */
export const moveChoice = (current: number, delta: 1 | -1, count: number): number => (count === 0 ? -1 : current < 0 ? (delta === 1 ? 0 : count - 1) : (current + delta + count) % count);
