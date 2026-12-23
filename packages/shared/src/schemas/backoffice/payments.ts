// New back office (m12, docs/specs/15-back-office-v3.md) — area « payments »: zod schemas and DTO types of the `admin/bo/payments/…` routes.
// Every exported name starts with `BoPayments` (one flat namespace in `@djaber/shared`).
import { z } from 'zod';

/** `GET /admin/bo/payments/summary` takes no parameter: an unknown one is refused (422). */
export const BoPaymentsSummaryQuerySchema = z.object({}).strict();
export type BoPaymentsSummaryQuery = z.infer<typeof BoPaymentsSummaryQuerySchema>;

/**
 * `GET /admin/bo/payments/summary` (`admin.billing.read`) — the figures the « Paiements » screen writes above its tabs
 * (BO-06 to BO-06e): the tab counters, the sentence under the title and the tiles of « Crédits achetés ». Platform-wide
 * sums, no shop and no person. Money = integer DZD; « this month » and « this year » are those of Africa/Algiers.
 */
export type BoPaymentsSummaryDto = {
  /** counters of the tabs « Abonnements », « À enregistrer », « Codes promo » */
  counts: { subscriptions: number; toRecord: number; promoCodes: number };
  /** payments received this month, every way of paying (card, transfer, CCP, cash, stores) */
  collectedThisMonth: number;
  /** invoices issued this year; the unpaid ones (any year) and what is left to receive on them */
  invoices: { year: number; yearCount: number; unpaidCount: number; toReceive: number };
  /** what waits for a payment to be recorded (`GET /admin/invoices?toRecord=true`) and what is left to receive on it */
  toRecord: { count: number; amount: number };
  /** credit packs bought this month (credited purchases): number, amount, credits sold, number per channel */
  packPurchases: { monthCount: number; monthAmount: number; creditsSold: number; byChannel: { web: number; google_play: number; app_store: number } };
  /** promo codes: all, the usable ones (active, not expired, uses left), redemptions of this month */
  promoCodes: { total: number; active: number; redemptionsThisMonth: number };
};
