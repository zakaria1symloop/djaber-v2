// Pure rules of the « Support » screens of the new back office (docs/specs/15-back-office-v3.md §5.4). No business rule is
// computed here: the API gives the statuses and the offered actions; these helpers map them to the controls of the screens.
import type { AdminTicketDto, BoSupportDeletionRowDto, CannedReplyDto, PlatformMemberDto } from '@djaber/shared';

/** Platform roles a ticket can be assigned to (`POST /admin/support/tickets/:id/assign` refuses the others). */
export const ASSIGNABLE_ROLES: readonly string[] = ['super_admin', 'support'];

/** The people « Assigné à » offers: support and super admins, by name; the signed-in member first. */
export function assignableMembers<T extends Pick<PlatformMemberDto, 'userId' | 'firstName' | 'lastName' | 'platformRole'>>(members: readonly T[] | undefined, me: string | null): T[] {
  const name = (m: T) => `${m.firstName} ${m.lastName}`.trim();
  return (members ?? [])
    .filter((m) => ASSIGNABLE_ROLES.includes(m.platformRole))
    .sort((a, b) => (a.userId === me ? -1 : b.userId === me ? 1 : name(a).localeCompare(name(b), 'fr', { sensitivity: 'base' })));
}

/** The three states of the « État » control of a ticket (a closed ticket shows « Résolu »: it was, then closed for good). */
export const TICKET_STATES = ['open', 'pending_customer', 'resolved'] as const;
export type TicketState = (typeof TICKET_STATES)[number];
export const ticketState = (status: AdminTicketDto['status']): TicketState => (status === 'closed' ? 'resolved' : status);

const MOVE: Record<TicketState, { action: 'reopen' | 'wait-customer' | 'resolve'; key: string }> = {
  open: { action: 'reopen', key: 'reopen' },
  pending_customer: { action: 'wait-customer', key: 'wait_customer' },
  resolved: { action: 'resolve', key: 'resolve' },
};
/**
 * What choosing a state does: the existing ticket action to call, or why nothing is sent —
 * `same` (already there), `waiting` (a ticket that waits for the shop goes back to « Ouvert » by itself when the shop
 * answers), `forbidden` (the role only reads), `refused` (the state of the ticket does not allow it).
 */
export function ticketStateMove(ticket: Pick<AdminTicketDto, 'status' | 'actions'>, target: TicketState): { action: 'reopen' | 'wait-customer' | 'resolve' } | { blocked: 'same' | 'waiting' | 'forbidden' | 'refused' } {
  if (ticketState(ticket.status) === target && ticket.status !== 'closed') return { blocked: 'same' };
  const move = MOVE[target];
  const d = ticket.actions.find((a) => a.key === move.key);
  if (d?.enabled) return { action: move.action };
  if (d?.reasonCode === 'FORBIDDEN') return { blocked: 'forbidden' };
  if (ticket.status === 'pending_customer' && target === 'open') return { blocked: 'waiting' };
  return { blocked: 'refused' };
}

/** True when the server offers this action on the ticket to this role. */
export const ticketCan = (ticket: Pick<AdminTicketDto, 'actions'>, key: string): boolean => !!ticket.actions.find((a) => a.key === key)?.enabled;

/** Languages a canned reply is written in, in the order FR · AR · EN. */
export const cannedLocales = (c: Pick<CannedReplyDto, 'body'>): ('fr' | 'ar' | 'en')[] => (['fr', 'ar', 'en'] as const).filter((l) => !!c.body[l]?.trim());

/** The shop « Voir la boutique » opens from a deletion request: the shop of a customer request, the only shop of a merchant. */
export function deletionShopId(row: Pick<BoSupportDeletionRowDto, 'kind' | 'workspace' | 'account'>): string | null {
  if (row.kind === 'customer_data') return row.workspace?.id ?? null;
  const shops = row.account?.workspaces ?? [];
  return shops.length === 1 ? shops[0]!.id : (shops.find((w) => w.role === 'owner')?.id ?? null);
}

/** What support should look at in the shop of a ticket, from its record (`GET /admin/workspaces/:id`), worst first. */
export type ShopProblem = { kind: 'suspended' } | { kind: 'credits' } | { kind: 'channel'; name: string; status: string } | { kind: 'courier'; provider: string } | { kind: 'webhooks'; count: number };
export function shopProblems(shop: {
  status: string;
  credits: { exhausted: boolean };
  channels: { name: string; status: string }[];
  integrations: { couriers: { provider: string; ok: boolean }[]; webhooksDisabled: number };
}): ShopProblem[] {
  const out: ShopProblem[] = [];
  if (shop.status === 'suspended') out.push({ kind: 'suspended' });
  if (shop.credits.exhausted) out.push({ kind: 'credits' });
  for (const c of shop.channels) if (c.status !== 'active') out.push({ kind: 'channel', name: c.name, status: c.status });
  for (const c of shop.integrations.couriers) if (!c.ok) out.push({ kind: 'courier', provider: c.provider });
  if (shop.integrations.webhooksDisabled > 0) out.push({ kind: 'webhooks', count: shop.integrations.webhooksDisabled });
  return out;
}

/** Minutes between the opening of a ticket and the first answer of support; null while nobody answered. */
export const firstAnswerMinutes = (ticket: Pick<AdminTicketDto, 'createdAt' | 'firstResponseAt'>): number | null =>
  ticket.firstResponseAt ? Math.max(0, Math.round((new Date(ticket.firstResponseAt).getTime() - new Date(ticket.createdAt).getTime()) / 60_000)) : null;
