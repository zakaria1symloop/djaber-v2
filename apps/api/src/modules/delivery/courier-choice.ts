// PV-DJABER-03 D6 / D9 (owner decision 22/12/2026) — the delivery company wished for an order (`Order.preferredCourierId`,
// `preferredCourierBy`). INFORMATION ONLY: nothing here (nor anywhere else) picks the company a parcel is sent with.
//   D6  the AI asks the customer once which company they prefer; no answer / « any » / an unknown name ⇒ nothing recorded
//       (the team chooses); on the confirmation call the team records or changes it.
//   D9  by delivery mode (shop option `courierQuestion`): `office` (default) = asked for an order delivered to an office, a
//       home delivery takes the cheapest company; `always` = asked for every order; `off` = never asked, nothing recorded.
// The rules are pure; the two readers at the end take the Prisma client (or transaction) of the caller, tenant-scoped.
import type { ShopOptions } from '@djaber/shared';
import type { prisma, Tx } from '@djaber/db';
import { foldText } from '../ai/tools/wilaya-aliases';
import { customerCourierAccountName } from './courier-name';

export type CourierQuestionOption = ShopOptions['courierQuestion'];
/** A delivery company as the customer is told it: the courier account and its customer name (D7). */
export type CourierCompany = { id: string; name: string };
export type ChoiceAccount = { id: string; provider: string; displayName: string; isDefault: boolean; createdAt: Date };
export type ChoiceRate = { courierAccountId: string; homePrice: number | null; stopdeskPrice: number | null };

/** Is the customer asked for this order's delivery mode? */
export const courierQuestionApplies = (option: CourierQuestionOption, isStopdesk: boolean): boolean => option === 'always' || (option === 'office' && isStopdesk);

/** Does a home delivery take the cheapest company (no question)? Only under `office`: `always` asks, `off` records nothing. */
export const cheapestApplies = (option: CourierQuestionOption, isStopdesk: boolean): boolean => option === 'office' && !isStopdesk;

/**
 * The courier's own price of a mode for a wilaya, from its cached price list — the rule of `realRate` (rates.service): 0 is the
 * courier's way of writing « not served », and a home price of 0 means the wilaya is not served at all. Null: not offered.
 */
export const cachedPrice = (r: Pick<ChoiceRate, 'homePrice' | 'stopdeskPrice'>, isStopdesk: boolean): number | null => {
  if (r.homePrice === 0) return null;
  const v = isStopdesk ? r.stopdeskPrice : r.homePrice;
  return v !== null && v > 0 ? v : null;
};

/** The default account first, then the oldest: the order the companies are named in, and the tie-break of two equal prices. */
const inOrder = <T extends Pick<ChoiceAccount, 'isDefault' | 'createdAt'>>(accounts: readonly T[]): T[] => [...accounts].sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.createdAt.getTime() - b.createdAt.getTime());

/**
 * The companies that serve this delivery mode for the order's wilaya, by the name the customer knows (D7). Every active courier
 * account delivers to a home and to an office; one whose price list says the mode is not offered there (a cached row without a price
 * for it) is left out — an account with no cached row yet is kept (nothing says it does not serve). Two accounts shown under the same
 * name are one company for the customer: the default one (else the oldest) stands for it.
 */
export const courierCompanies = (accounts: readonly ChoiceAccount[], rates: readonly ChoiceRate[], isStopdesk: boolean): CourierCompany[] => {
  const rate = new Map(rates.map((r) => [r.courierAccountId, r]));
  const out: CourierCompany[] = [];
  const seen = new Set<string>();
  for (const a of inOrder(accounts)) {
    const r = rate.get(a.id);
    if (r && cachedPrice(r, isStopdesk) === null) continue;
    const name = customerCourierAccountName(a);
    const key = foldText(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ id: a.id, name });
  }
  return out;
};

/** The question is asked only when the shop asks it for this mode AND the customer really has a choice (two companies or more). */
export const courierQuestionFor = (option: CourierQuestionOption, isStopdesk: boolean, companies: readonly CourierCompany[]): CourierCompany[] =>
  courierQuestionApplies(option, isStopdesk) && companies.length >= 2 ? [...companies] : [];

/**
 * D9: the cheapest company for a home delivery to this wilaya — from the couriers' own prices (`CourierRateCache`, the list each
 * courier returns), never from the shop's fee grid (the same for every company). Recorded only when it is certain: two active
 * accounts or more, and a real price known for EVERY account that may serve the wilaya (an account without a cached row could be
 * cheaper: nothing is recorded then). Equal prices ⇒ the default account, else the oldest. Null: nothing to record.
 */
export const cheapestCourier = (accounts: readonly ChoiceAccount[], rates: readonly ChoiceRate[]): ChoiceAccount | null => {
  if (accounts.length < 2) return null;
  const rate = new Map(rates.map((r) => [r.courierAccountId, r]));
  const priced: { account: ChoiceAccount; price: number }[] = [];
  for (const a of inOrder(accounts)) {
    const r = rate.get(a.id);
    if (!r) return null;
    const price = cachedPrice(r, false);
    if (price !== null) priced.push({ account: a, price });
  }
  if (priced.length < 2) return null;
  return priced.reduce((best, x) => (x.price < best.price ? x : best)).account;
};

// --- readers (tenant-scoped by the caller's context) -----------------------------------------------------------------------
type Db = Tx | typeof prisma;
const ACCOUNT_SELECT = { id: true, provider: true, displayName: true, isDefault: true, createdAt: true } as const;

/**
 * The shop's active courier accounts and their cached prices for one wilaya. The cache holds a courier's whole price list (every
 * wilaya it serves, `RatesService.fetch`): an account whose list is cached but has no row for this wilaya does not serve it — it gets
 * a row without prices here. An account whose list was never fetched has no row at all (nothing is known about it).
 */
export const loadChoiceData = async (db: Db, wilayaId: number): Promise<{ accounts: ChoiceAccount[]; rates: ChoiceRate[] }> => {
  const accounts = await db.courierAccount.findMany({ where: { isActive: true }, select: ACCOUNT_SELECT });
  if (!accounts.length || !wilayaId) return { accounts, rates: [] };
  const ids = accounts.map((a) => a.id);
  const [rows, listed] = await Promise.all([
    db.courierRateCache.findMany({ where: { courierAccountId: { in: ids }, wilayaId }, select: { courierAccountId: true, homePrice: true, stopdeskPrice: true } }),
    db.courierRateCache.findMany({ where: { courierAccountId: { in: ids } }, distinct: ['courierAccountId'], select: { courierAccountId: true } }),
  ]);
  const has = new Set(rows.map((r) => r.courierAccountId));
  return { accounts, rates: [...rows, ...listed.filter((l) => !has.has(l.courierAccountId)).map((l) => ({ courierAccountId: l.courierAccountId, homePrice: null, stopdeskPrice: null }))] };
};

/** The companies the customer may be asked to choose from for this order (empty: no question). */
export const companiesToAsk = async (db: Db, option: CourierQuestionOption, q: { wilayaId: number; isStopdesk: boolean }): Promise<CourierCompany[]> => {
  if (!q.wilayaId || !courierQuestionApplies(option, q.isStopdesk)) return [];
  const { accounts, rates } = await loadChoiceData(db, q.wilayaId);
  return courierQuestionFor(option, q.isStopdesk, courierCompanies(accounts, rates, q.isStopdesk));
};
