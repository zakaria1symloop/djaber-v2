// DLV-048 (workflow test 20/12) — what the return of an order did to the stock, read from the stock journal. The order
// page and the tracking panel said « Retournée · stock réintégré » for every returned parcel, also when the member had
// unchecked « Remettre en stock ». Nothing is stored on the order: the journal already tells it (04 §21) — a return with
// restock writes `return` / `order_returned` movements; without it the `out` movements of the order stay alone.
import { prisma } from '@djaber/db';

export type ReturnStock = 'restored' | 'not_restored' | null;

/** `movements` = the stock movements whose reference is the order. null = not returned, or no tracked unit was ever taken. */
export const returnStockFrom = (orderStatus: string, movements: { type: string; reason: string | null }[]): ReturnStock => {
  if (orderStatus !== 'returned') return null;
  if (movements.some((m) => m.type === 'return' && m.reason === 'order_returned')) return 'restored';
  return movements.some((m) => m.type === 'out') ? 'not_restored' : null;
};

export const returnStockOf = async (order: { id: string; status: string }): Promise<ReturnStock> => {
  if (order.status !== 'returned') return null;
  const movements = await prisma.stockMovement.findMany({ where: { refType: 'order', refId: order.id, type: { in: ['out', 'return'] } }, select: { type: true, reason: true } });
  return returnStockFrom(order.status, movements);
};
