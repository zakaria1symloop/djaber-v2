// 04 §22 « Delivery figures » (workflow test 20/12, NUM-005 / NUM-008) — an order the shop delivers ITSELF with « Marquer
// livrée » has no parcel row (04 §1.2: manual → delivered without shipment). In the delivery figures it is a delivery of
// « Livraison propre » all the same: it left the shop and it was delivered. Read models only — no parcel is created.
// The same SQL is used by Analytics (`day-metrics.ts`) and by « Livraison & suivi » (`delivery-overview.service.ts`), so
// the two screens count the same orders.
import type { DeliveryOverviewView } from '@djaber/shared';
import { Prisma } from '@djaber/db';

/**
 * `o` = "Order": delivered, with no delivered parcel on record ⇒ the shop delivered it itself. An order of services
 * (`noDelivery`) is not delivered at all, so it is not one. Once such an order is returned it gets a real `manual` parcel
 * (`returned`) and its status is no longer `delivered`: it is then counted through that parcel, never twice.
 */
export const OWN_DELIVERY = Prisma.sql`(o."status" = 'delivered' AND o."deliveredAt" IS NOT NULL AND NOT o."noDelivery" AND NOT EXISTS (SELECT 1 FROM "Shipment" od WHERE od."orderId" = o."id" AND od."status" = 'delivered'))`;

/**
 * Cash taken at the door for such an order = the COD entry of the COD rule (04 §6), what a delivered parcel keeps in
 * `codAmount` (« COD encaissé » is the Caisse figure). Rows written before the labels became keys say « (COD) ».
 */
export const OWN_DELIVERY_COD = Prisma.sql`(SELECT coalesce(sum(pe."amount"), 0) FROM "PaymentEntry" pe JOIN "CashTransaction" ct ON ct."id" = pe."cashTransactionId" WHERE pe."workspaceId" = o."workspaceId" AND pe."sourceType" = 'order' AND pe."sourceId" = o."id" AND pe."method" = 'cash' AND (ct."description" LIKE '§stored.cash.orderCod%' OR ct."description" LIKE '%(COD)%'))`;

/**
 * « Taux de livraison » (04 §22): the orders that LEFT THE SHOP in `[gte, lt)` — sent to a courier or marked shipped
 * (`shippedAt`), or delivered by the shop itself without a parcel (they left on `deliveredAt`) — that are still shipped,
 * delivered or returned today. `o` = "Order". One set for both sides of the rate.
 */
export const leftTheShop = (gte: Date, lt: Date) =>
  Prisma.sql`(o."status" IN ('shipped', 'delivered', 'returned') AND NOT o."noDelivery" AND ((o."shippedAt" >= ${gte} AND o."shippedAt" < ${lt}) OR (o."shippedAt" IS NULL AND o."deliveredAt" >= ${gte} AND o."deliveredAt" < ${lt})))`;

type CourierFigures = DeliveryOverviewView['kpis']['byCourier'][number];
/**
 * 04 §22 (NUM-008) — the orders the shop delivered itself without a parcel join the line « Livraison propre » (provider
 * `manual`, no account): sent and delivered, with the cash taken at the door; the line is created when the shop has no
 * manual parcel. Their delay is unknown (no departure time): `avgDays` stays the one of the real parcels.
 */
export const withOwnDeliveries = (rows: CourierFigures[], own: { count: number; cod: number; displayName: string }): CourierFigures[] => {
  if (own.count <= 0) return rows;
  const line = rows.find((r) => r.provider === 'manual' && r.courierAccountId === null);
  const merged: CourierFigures = line
    ? { ...line, sent: line.sent + own.count, delivered: line.delivered + own.count, codCollected: line.codCollected + own.cod }
    : { provider: 'manual', courierAccountId: null, displayName: own.displayName, sent: own.count, delivered: own.count, failed: 0, returned: 0, avgDays: null, codCollected: own.cod };
  return [...rows.filter((r) => r !== line), merged].sort((a, b) => b.sent - a.sent);
};
