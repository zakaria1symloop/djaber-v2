// Unfinished orders « Commandes non finalisées » / « طلبات معلقة » (PV-DJABER-02 R5, CDC §2.3 and §6.3.1, client rows 55 / 88; 03 ORD-13):
// the customers who wanted something on Messenger / Instagram and have no order — a number left, a product chosen, a product out of stock.
import { z } from 'zod';
import { UnfinishedOrderReasonValues, type UnfinishedOrderReason, type UnfinishedOrderStatus } from '../enums';
import type { ChannelRefView } from './channels';

/** A row whose customer wrote less than this ago is « en discussion »: the order may still come by itself. */
export const UNFINISHED_LIVE_MIN = 30;
/** Number kept per row (a conversation naming more out-of-stock products keeps the latest ones). */
export const UNFINISHED_ITEMS_MAX = 20;

export const UnfinishedOrdersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  /** `open` = to handle; `closed` = ordered, handled by the team or refused by the customer */
  status: z.enum(['open', 'closed']).default('open'),
  reason: z.enum(UnfinishedOrderReasonValues).optional(),
  q: z.string().trim().max(100).optional(),
});
export type UnfinishedOrdersQuery = z.infer<typeof UnfinishedOrdersQuerySchema>;

export type UnfinishedOrderItem = {
  productId: string;
  variantId: string | null;
  name: string;
  variantName: string | null;
  quantity: number;
  /** the shop could not serve it when the customer asked: out of stock, or fewer units than asked */
  missing: boolean;
  /** units the customer could have had then (missing items) */
  available: number | null;
};
export type UnfinishedOrderView = {
  id: string;
  reason: UnfinishedOrderReason;
  status: UnfinishedOrderStatus;
  /** the customer wrote less than 30 minutes ago */
  live: boolean;
  customer: { name: string; phone: string | null; phone2: string | null; wilaya: string | null; commune: string | null; address: string | null };
  clientId: string | null;
  conversationId: string;
  channel: ChannelRefView | null;
  items: UnfinishedOrderItem[];
  /** the customer received the order recap and did not confirm */
  recapShown: boolean;
  order: { id: string; number: string } | null;
  closedBy: { id: string; firstName: string; lastName: string } | null;
  closedAt: string | null;
  lastActivityAt: string;
  createdAt: string;
};
/** Open rows, in total and per reason; `closed` = rows of the other tab. */
export type UnfinishedOrdersStats = { open: number; contact: number; cart: number; out_of_stock: number; closed: number };
