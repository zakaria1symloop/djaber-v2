// ADM-12 — two members on one ticket (04 §11; 12 « Modifié par quelqu'un d'autre »; run of 22/12, SUP-013): what the
// sheet says when the server refuses an answer or « Résoudre » because a colleague changed the ticket meanwhile. Nothing
// was sent; the text typed stays in the composer.
import type { AdminTicketDto } from '@djaber/shared';

type Status = AdminTicketDto['status'];
const STATUSES: readonly string[] = ['open', 'pending_customer', 'resolved', 'closed'];

/** The status the ticket has NOW, when the refusal is a `409 CONFLICT` that carries it (`details.status`); null otherwise. */
export const ticketConflictStatus = (e: { status?: number; code?: string; details?: unknown } | null | undefined): Status | null => {
  if (!e || e.status !== 409 || e.code !== 'CONFLICT') return null;
  const s = (e.details as { status?: unknown } | null | undefined)?.status;
  return typeof s === 'string' && STATUSES.includes(s) ? (s as Status) : null;
};

/** The sentence of the refusal: « un autre membre vient de résoudre ce ticket… », « clos entre-temps », or « a changé ». */
export const ticketConflictKey = (status: Status): string => `adminSupport.conflict.${status === 'resolved' || status === 'closed' ? status : 'changed'}`;

/**
 * What a public answer sends with its text: the status this sheet shows, so the server can refuse an answer that would
 * reopen a ticket the member has not seen resolved. An internal note changes nothing for the merchant: it sends none.
 */
export const answerGuard = (ticket: Pick<AdminTicketDto, 'status'>, internal: boolean): { expectedStatus?: Status } => (internal ? {} : { expectedStatus: ticket.status });
