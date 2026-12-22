// Shop options `suggestionCount` and `packOffer` (client row 86 — owner decision 21/12/2026): what of the earlier suggestions still counts.
//   suggestionCount  per_order (default)  the count of 3 and « never the same product twice » restart after each order of the conversation
//                    per_day              only the last 24 h count
//                    per_conversation     everything ever suggested in the conversation (the behaviour of before 21/12)
//   packOffer        per_draft (default)  a pack offered in the last 2 h (the life of a recap) is not offered again (as before 21/12)
//                    per_order            a pack once offered is not offered again before the next order of the conversation
import { SUGGESTION_DAY_WINDOW_HOURS, type ShopOptions } from '@djaber/shared';
import { packOfferOf, type OrderCallHistory } from './order-confirmation';

/** The latest order of the conversation that is not cancelled, whoever created it (the AI, or the team from the conversation). */
export type LastOrder = { number: string; at: Date } | null;

/** From when a suggestion counts; null ⇒ every suggestion of the conversation counts. */
export const suggestionsSince = (choice: ShopOptions['suggestionCount'], lastOrder: LastOrder, now = Date.now()): Date | null =>
  choice === 'per_conversation' ? null : choice === 'per_day' ? new Date(now - SUGGESTION_DAY_WINDOW_HOURS * 3_600_000) : (lastOrder?.at ?? null);

type Placed = { ok?: unknown; number?: unknown; suggest?: { id?: unknown } } | null;

/**
 * The products the server itself suggested in the `create_order` results of the last 2 hours: `suggest` (offered with an order's
 * confirmation) and the pack of a recap. The offer that went out WITH the last order belongs to what follows that order.
 */
export const historySuggestions = (history: OrderCallHistory | undefined, since: Date | null, lastOrder: LastOrder): { suggested: string[]; packs: string[] } => {
  const out = { suggested: [] as string[], packs: [] as string[] };
  for (const h of history ?? []) {
    const r = h.result as Placed;
    const withLastOrder = !!lastOrder && r?.ok === true && r.number === lastOrder.number;
    if (since && h.at < since && !withLastOrder) continue;
    if (typeof r?.suggest?.id === 'string' && r.suggest.id) out.suggested.push(r.suggest.id);
    const pack = packOfferOf(h.result);
    if (pack) out.packs.push(pack.id);
  }
  return out;
};

/** The last order as the history of a dry run (playground, no stored order) tells it. */
export const lastOrderIn = (history: OrderCallHistory | undefined): LastOrder => {
  const placed = (history ?? []).filter((h) => (h.name ?? 'create_order') === 'create_order' && (h.result as Placed)?.ok === true && typeof (h.result as Placed)?.number === 'string');
  const last = placed.sort((a, b) => b.at.getTime() - a.at.getTime())[0];
  return last ? { number: String((last.result as Placed)!.number), at: last.at } : null;
};

/** The two products of a pack, whichever side was ordered. */
export const packKey = (a: string, b: string): string => [a, b].sort().join('|');

/** The packs of the recaps of the last 2 hours: all of them, or (`since`) those offered after the last order. */
export const historyPacks = (history: OrderCallHistory | undefined, since: Date | null = null): { id: string; key: string }[] =>
  (history ?? []).flatMap((h) => {
    const p = packOfferOf(h.result);
    return p && (!since || h.at >= since) ? [{ id: p.id, key: packKey(p.id, p.sourceId) }] : [];
  });
