// DLV-05 / D9 « Envoi automatique au transporteur » + shop option `autoSendScope` (04 §1.5, owner decision 21/12/2026):
// the one place that queues the job `courier.auto-send` (delivery module, `ShipmentService.autoSend`) for its two callers —
// a status change (`OrderWorkflowService.transition`) and a creation (`OrderService.create`). The job does the rest with
// the guards of a manual send (default courier, address / office, fee) and writes the reason in the order history when it
// cannot send (ORD-060).
import { completeShopOptions, type OrderStatusName } from '@djaber/shared';
import type { Tx } from '@djaber/db';
import type { QueueOutbox } from '../../core/queue/queue.outbox';
import { autoSendApplies } from './order-rules';

/**
 * Queues the automatic send of `order` (its row AFTER the event) when the shop asked for it and this event is one of those
 * the shop option `autoSendScope` sends. `from` = the status the order left, `null` when it has just been created.
 * Once per order: an order has one such event (`autoSendApplies`), and the job id keeps the order's version
 * (`autosend:<orderId>:<version>`), so a replay of the same request is a no-op in the outbox.
 */
export async function queueAutoSend(
  tx: Tx,
  queueOutbox: QueueOutbox,
  order: { id: string; workspaceId: string; status: OrderStatusName; version: number },
  from: OrderStatusName | null,
  userId: string | null,
): Promise<boolean> {
  // no event of any scope: no query (every other status change of every order passes here)
  if (!autoSendApplies('all_confirmed', from, order.status)) return false;
  const ws = await tx.workspace.findUnique({ where: { id: order.workspaceId }, select: { autoSendToCourier: true, options: true } });
  if (!ws?.autoSendToCourier || !autoSendApplies(completeShopOptions(ws.options).autoSendScope, from, order.status)) return false;
  await queueOutbox.add(tx, 'courier', 'auto-send', { orderId: order.id, workspaceId: order.workspaceId, userId }, `autosend:${order.id}:${order.version}`, { attempts: 1 });
  return true;
}
