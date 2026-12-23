// Houssem open point 50 (22/12): support answers a shop in the language of its owner. The API writes that language into
// the ticket's context at its creation (`context.locale`: contact form and « Nouveau ticket » of support); the composer of
// ADM-12 inserts the text of a canned reply in it. A ticket without a known language, or a canned reply with no text in
// that language, falls back to French (the language every canned reply has).
import type { CannedReplyDto } from '@djaber/shared';

export const TICKET_LOCALES = ['fr', 'ar', 'en'] as const;
export type TicketLocale = (typeof TICKET_LOCALES)[number];

const known = (v: unknown): v is TicketLocale => typeof v === 'string' && (TICKET_LOCALES as readonly string[]).includes(v);

/** The language the ticket carries, or null (ticket opened before the language was written, or an unknown value). */
export const ticketStoredLocale = (context: Record<string, unknown> | null | undefined): TicketLocale | null => (known(context?.locale) ? context.locale : null);

/** The language canned replies are inserted in for this ticket. */
export const ticketReplyLocale = (context: Record<string, unknown> | null | undefined): TicketLocale => ticketStoredLocale(context) ?? 'fr';

/** The text of a canned reply for that language — its French text when that language was left empty. */
export const cannedBody = (c: Pick<CannedReplyDto, 'body'>, locale: TicketLocale): string => {
  const body = c.body as Partial<Record<TicketLocale, string | null>>;
  const text = body[locale];
  return text && text.trim() ? text : (body.fr ?? '');
};
