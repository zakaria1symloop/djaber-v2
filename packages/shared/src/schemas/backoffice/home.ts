// New back office (m12, docs/specs/15-back-office-v3.md §5.1) — area « home »: `GET /admin/bo/home` (what waits for a
// decision today + the platform in four figures) and `GET /admin/bo/home/search?q=` (search everywhere, Ctrl K).
import { z } from 'zod';

/**
 * What waits for someone at Djaber: `ticket` an open support ticket · `payment` an invoice whose payment is to record ·
 * `product` a product that waits for a decision · `appeal` a refusal a shop contests · `report` a report not handled yet ·
 * `trial` a trial that ends within 7 days · `channel` a page whose connection must be redone.
 */
export const BO_HOME_TODO_KINDS = ['ticket', 'payment', 'product', 'appeal', 'report', 'trial', 'channel'] as const;
export type BoHomeTodoKind = (typeof BO_HOME_TODO_KINDS)[number];
/** Lines of « À traiter » listed per kind (the counters give the whole number). */
export const BO_HOME_TODO_PER_KIND = 8;
/** « Essais qui finissent »: the trials that end within this many days. */
export const BO_HOME_TRIAL_DAYS = 7;
/** « La plateforme »: the figures cover this many days up to now. */
export const BO_HOME_PLATFORM_DAYS = 30;

export type BoHomeTodoDto = {
  kind: BoHomeTodoKind;
  /** id of the ticket, invoice, moderation item (product), appeal, report, shop (trial) or page */
  id: string;
  workspace: { id: string; name: string } | null;
  /** since when it waits (a trial: when it ends) */
  since: string;
  /** over its delay: a ticket or a product past its SLA, an appeal past its deadline, an invoice past its due date */
  late: boolean;
  /** ticket number · invoice number */
  ref: string | null;
  /** ticket subject · product name · page name */
  label: string | null;
  /** invoice amount, integer DZD */
  amount: number | null;
  /** enum value the screen translates: invoice method · report reason · page platform · plan slug (trial) */
  code: string | null;
  /** report type (`customer`, `ai_message`…) · plan name (trial) */
  detail: string | null;
};
export type BoHomeDto = {
  counters: Record<BoHomeTodoKind, number> & { ticketsLate: number };
  todo: BoHomeTodoDto[];
  platform: { days: number; activeShops: number; newShops: number; revenue: number; aiReplies: number };
};

export const BoHomeSearchQuerySchema = z.object({ q: z.string().trim().min(2, 'validation.length').max(80, 'validation.length') }).strict();
export type BoHomeSearchQuery = z.infer<typeof BoHomeSearchQuerySchema>;
/** Results listed per group. */
export const BO_HOME_SEARCH_PER_GROUP = 5;
export type BoHomeSearchDto = {
  shops: { id: string; name: string; status: string; planName: string | null; subscriptionStatus: string | null }[];
  accounts: { id: string; name: string; email: string; blocked: boolean; shop: { id: string; name: string; role: string } | null }[];
  pages: { id: string; name: string; platform: string; status: string; workspace: { id: string; name: string } }[];
  tickets: { id: string; number: string; subject: string; status: string; workspace: { id: string; name: string } | null }[];
  invoices: { id: string; number: string; amount: number; status: string; workspace: { id: string; name: string } }[];
};
