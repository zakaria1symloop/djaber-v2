// ORD-13 « Commandes non finalisées » — URL state of the list. No tab in the URL = the rows to handle (`?tab=closed` = the closed ones).
import { UnfinishedOrderReasonValues, type UnfinishedOrderItem, type UnfinishedOrderReason } from '@djaber/shared';
import type { ApiQuery, ListSpec, ListState } from '@/lib/list-state';
import { filterText } from '@/lib/list-state';

export const UNFINISHED_LIST: ListSpec = { filters: { reason: 'text' }, sorts: ['lastActivityAt'], defaultSort: '-lastActivityAt', tabs: ['closed'] };

export const reasonFilter = (s: ListState): UnfinishedOrderReason | null => {
  const v = filterText(s, 'reason');
  return (UnfinishedOrderReasonValues as readonly string[]).includes(v) ? (v as UnfinishedOrderReason) : null;
};

/** Query of `GET /orders/unfinished` (the list has one order: the latest message first). */
export function unfinishedQuery(s: ListState): ApiQuery {
  const reason = reasonFilter(s);
  const q = s.q.trim();
  return { page: s.page, pageSize: s.pageSize, status: s.tab === 'closed' ? 'closed' : 'open', ...(reason ? { reason } : {}), ...(q ? { q } : {}) };
}

/** « Robe satin — M ×2 »; a single unit says nothing. */
export const itemLabel = (i: Pick<UnfinishedOrderItem, 'name' | 'variantName' | 'quantity'>): string => `${i.name}${i.variantName ? ` — ${i.variantName}` : ''}${i.quantity > 1 ? ` ×${i.quantity}` : ''}`;

/** Where the customer is, as they wrote it: « Bab Ezzouar, Alger ». */
export const placeLabel = (c: { wilaya: string | null; commune: string | null }): string | null => [c.commune, c.wilaya].filter(Boolean).join(', ') || null;
