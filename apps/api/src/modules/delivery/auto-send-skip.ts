// ORD-060 (workflow test 20/12) — « Envoi automatique au transporteur » is on, the order is confirmed and no parcel is
// created: an office (stop-desk) order without a courier office chosen, an incomplete address, no active courier. The job
// only logged « auto-send skipped »: the order stayed « Non envoyée » and nothing on the page said why. Which orders are
// sent automatically is unchanged (DLV-05 / D9) — the reason is now written as a line of the order history.
import { sendClosedCode, storedText, ORDER_SEND_CLOSED_STATUSES } from '@djaber/shared';

/** Refusals that need no word: the order moved on meanwhile (closed, not confirmed any more) or already has its parcel. */
const QUIET = new Set<string>(['DELIVERY_ORDER_ALREADY_SENT', 'DELIVERY_ORDER_NOT_CONFIRMED', 'ORDER_INVALID_TRANSITION', 'NOT_FOUND', ...ORDER_SEND_CLOSED_STATUSES.map((s) => sendClosedCode(s) as string)]);

/**
 * Reason of the history line « Livraison : Non envoyée · envoi automatique au transporteur non fait · … », stored as keys
 * and read in each reader's language (`renderStoredTextIn`); null = nothing to tell. The cause says what to do: the
 * office to choose, the address to complete, else the sentence of the refusal itself (`error.<CODE>`).
 */
export const autoSendSkipReason = (e: { code: string; params?: Record<string, string | number>; fields?: Record<string, string> }): string | null => {
  if (QUIET.has(e.code)) return null;
  const cause =
    e.code === 'VALIDATION_ERROR' && e.fields?.stopdeskId
      ? storedText('orders.history.reason.auto_send_stopdesk')
      : e.code === 'ORDER_ADDRESS_REQUIRED'
        ? storedText('orders.history.reason.auto_send_address')
        : storedText(`error.${e.code}`, e.params ?? {});
  return [storedText('orders.history.reason.auto_send_skipped'), cause].join(' · ');
};
