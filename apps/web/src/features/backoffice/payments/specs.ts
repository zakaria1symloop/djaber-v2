// URL contracts of the five lists of « Paiements » (docs/specs/15-back-office-v3.md §5.5): filter names = API query names,
// sorts = the keys the billing routes accept (`AdminBillingCatalogService`). A filter by relation carries the id of the
// record picked (`workspaceId`, `ownerId`, `planId`, `packId`, `promoId`, `recordedById`…): `text` = one record, `list` = several.
import type { ListSpec } from '@/lib/list-state';

/** The tabs of the screen, in their order (`?tab=`; the first one has no parameter). */
export const BO_PAYMENT_TABS = ['subscriptions', 'invoices', 'to-record', 'credits', 'promos'] as const;
export type BoPaymentTab = (typeof BO_PAYMENT_TABS)[number];
/** Every list declares the tabs so that writing a filter, a sort or a page keeps `?tab=` (the tab itself is `useBoTab`). */
const tabs = BO_PAYMENT_TABS.slice(1);

/** BO-06 — `GET /admin/subscriptions`. `from` / `to` = the term (`currentPeriodEnd`). */
export const BO_SUBSCRIPTIONS_LIST: ListSpec = {
  filters: { status: 'list', planId: 'list', from: 'date', to: 'date', workspaceId: 'text', method: 'list', cycle: 'list', renewal: 'text', promoId: 'list', ownerId: 'text' },
  sorts: ['currentPeriodEnd', 'workspace', 'plan', 'status', 'amount'],
  defaultSort: 'currentPeriodEnd',
  tabs,
};

/** BO-06b — `GET /admin/invoices`. `from` / `to` = the day the invoice was issued, `dueFrom` / `dueTo` = its term. */
export const BO_INVOICES_LIST: ListSpec = {
  filters: { status: 'list', method: 'list', kind: 'list', from: 'date', to: 'date', dueFrom: 'date', dueTo: 'date', packId: 'list', workspaceId: 'text', ownerId: 'text', planId: 'list', provider: 'list', recordedById: 'text' },
  sorts: ['date', 'number', 'amount', 'dueAt', 'status'],
  defaultSort: '-date',
  tabs,
};

/** BO-06c — `GET /admin/invoices?toRecord=true`: the oldest term first. */
export const BO_TO_RECORD_LIST: ListSpec = {
  filters: { provider: 'list', planId: 'list', dueFrom: 'date', dueTo: 'date', status: 'list', kind: 'list', workspaceId: 'text', ownerId: 'text' },
  sorts: ['dueAt', 'workspace', 'amount', 'status'],
  defaultSort: 'dueAt',
  tabs,
};

/** BO-06d — `GET /admin/credit-packs/purchases`. */
export const BO_PURCHASES_LIST: ListSpec = {
  filters: { packId: 'list', channel: 'list', status: 'list', from: 'date', to: 'date', method: 'list', purchasedById: 'text', workspaceId: 'text', ownerId: 'text' },
  sorts: ['createdAt', 'workspace', 'pack', 'amount', 'channel', 'status'],
  defaultSort: '-createdAt',
  tabs,
};

/** BO-06e — `GET /admin/promo-codes`. */
export const BO_PROMOS_LIST: ListSpec = {
  filters: { state: 'list', planId: 'list', kind: 'list', target: 'list', createdById: 'text', targetWorkspaceId: 'text', usedByWorkspaceId: 'text' },
  sorts: ['createdAt', 'code', 'value', 'uses', 'state'],
  defaultSort: '-createdAt',
  tabs,
};
