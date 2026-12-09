// PV-DJABER-02 D5 (CDC §12.1 « demande d'avis après la livraison », §2.3 satisfaction) — the customer rates a delivered order from 1 to 5.
// - At delivery: inside Meta's 24 h window, the question follows the « livrée » text, with five quick-reply buttons (`REVIEW:<orderId>:<n>`);
//   the window closed, the question waits and is asked once at the customer's next message (delivery less than 30 days old).
// - The answer — a button, or a bare « 4 » / « ٤ » right after the question — is saved on the order, thanked, and the AI does not answer it.
// - An agent whose `capabilities.reviewRequest` is false asks nothing (the option is on by default).
import { Injectable } from '@nestjs/common';
import { Prisma, type Conversation, type Message, type Order, type Tx } from '@djaber/db';
import { OutboundSendService } from './outbound-send.service';

const DAY_MS = 86_400_000;
const PENDING_DAYS = 30;
/** a bare answer counts only while the question is fresh */
const ANSWER_DAYS = 7;
export const REVIEW_PAYLOAD = /^REVIEW:([0-9a-f-]{36}):([1-5])$/i;
const DIGIT_ANSWER = /^\s*([1-5١-٥])\s*(?:⭐+|★+|\/\s*5|sur\s*5|من\s*5)?\s*$/iu;
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export const reviewButtons = (orderId: string) => [1, 2, 3, 4, 5].map((n) => ({ title: `${n} ⭐`, payload: `REVIEW:${orderId}:${n}` }));
/** The rating a customer message gives, read from its quick-reply payload or from a bare digit 1–5. */
export const ratingOf = (m: Pick<Message, 'text' | 'payload'>): { orderId: string | null; rating: number } | null => {
  const qr = (m.payload as { quickReply?: unknown } | null)?.quickReply;
  const hit = typeof qr === 'string' ? REVIEW_PAYLOAD.exec(qr) : null;
  if (hit) return { orderId: hit[1]!.toLowerCase(), rating: Number(hit[2]) };
  const digit = DIGIT_ANSWER.exec(m.text ?? '');
  if (!digit) return null;
  const d = digit[1]!;
  return { orderId: null, rating: ARABIC_DIGITS.includes(d) ? ARABIC_DIGITS.indexOf(d) : Number(d) };
};
type ReviewOrder = Pick<Order, 'id' | 'number' | 'conversationId' | 'reviewAskedAt' | 'reviewAnsweredAt'>;

@Injectable()
export class OrderReviewService {
  constructor(private readonly outbound: OutboundSendService) {}

  private async wanted(tx: Tx, agentId: string | null) {
    if (!agentId) return true;
    const agent = await tx.agent.findFirst({ where: { id: agentId }, select: { capabilities: true } });
    return (agent?.capabilities as { reviewRequest?: boolean } | null)?.reviewRequest !== false;
  }

  private async ask(tx: Tx, conversationId: string, order: Pick<Order, 'id' | 'number'>) {
    await this.outbound.sendSystemText(conversationId, 'reviewAsk', { number: order.number }, { tx, kind: 'transactional', payload: { quickReplyButtons: reviewButtons(order.id), reviewOrderId: order.id } });
    await tx.order.update({ where: { id: order.id }, data: { reviewAskedAt: new Date(), reviewPendingAt: null } });
  }

  /** Right after the « livrée » text: asked now inside the 24 h window, else kept for the customer's next message. */
  async askAfterDelivery(tx: Tx, order: ReviewOrder) {
    if (!order.conversationId || order.reviewAskedAt || order.reviewAnsweredAt) return;
    const conv = await tx.conversation.findFirst({ where: { id: order.conversationId, deletedAt: null }, select: { id: true, agentId: true, lastCustomerMessageAt: true } });
    if (!conv || !(await this.wanted(tx, conv.agentId))) return;
    // a few minutes of margin: the question must not be the message that reaches Meta after the window closed
    const open = !!conv.lastCustomerMessageAt && Date.now() - conv.lastCustomerMessageAt.getTime() < DAY_MS - 10 * 60_000;
    if (open) return this.ask(tx, conv.id, order);
    await tx.order.update({ where: { id: order.id }, data: { reviewPendingAt: new Date() } });
  }

  /** The question that waited for the window: asked once, after the reply to the customer's new message. */
  async askPending(tx: Tx, conversationId: string) {
    const order = await tx.order.findFirst({
      where: { conversationId, reviewPendingAt: { not: null }, reviewAskedAt: null, reviewAnsweredAt: null, deliveredAt: { gte: new Date(Date.now() - PENDING_DAYS * DAY_MS) } },
      orderBy: { deliveredAt: 'desc' },
      select: { id: true, number: true },
    });
    if (!order) return false;
    const conv = await tx.conversation.findFirst({ where: { id: conversationId }, select: { agentId: true } });
    if (!(await this.wanted(tx, conv?.agentId ?? null))) return false;
    await this.ask(tx, conversationId, order);
    return true;
  }

  /**
   * A customer message that answers the question: the rating is saved, the message is marked `reviewAnswer` (the AI leaves it) and the
   * customer is thanked. False when the message is no answer.
   */
  async answer(tx: Tx, conv: Pick<Conversation, 'id'>, message: Pick<Message, 'id' | 'text' | 'payload'>): Promise<boolean> {
    const r = ratingOf(message);
    if (!r) return false;
    const order = r.orderId
      ? await tx.order.findFirst({ where: { id: r.orderId, conversationId: conv.id }, select: { id: true, number: true, reviewAnsweredAt: true } })
      : await this.bareAnswerTarget(tx, conv.id);
    if (!order) return false;
    await tx.message.update({ where: { id: message.id }, data: { payload: { ...((message.payload as object | null) ?? {}), reviewAnswer: r.rating } as Prisma.InputJsonValue } });
    // a second tap keeps the first answer, without a second thanks
    if (order.reviewAnsweredAt) return true;
    await tx.order.update({ where: { id: order.id }, data: { reviewRating: r.rating, reviewAnsweredAt: new Date(), reviewPendingAt: null } });
    await this.outbound.sendSystemText(conv.id, r.rating >= 4 ? 'reviewThanks' : 'reviewThanksLow', { number: order.number }, { tx, kind: 'transactional' });
    return true;
  }

  /** A bare « 4 »: only right after the question (the page's last message is it) for an order not answered yet. */
  private async bareAnswerTarget(tx: Tx, conversationId: string) {
    const last = await tx.message.findFirst({ where: { conversationId, direction: 'out' }, orderBy: { createdAt: 'desc' }, select: { payload: true, createdAt: true } });
    const orderId = (last?.payload as { reviewOrderId?: unknown } | null)?.reviewOrderId;
    if (typeof orderId !== 'string' || Date.now() - last!.createdAt.getTime() > ANSWER_DAYS * DAY_MS) return null;
    return tx.order.findFirst({ where: { id: orderId, conversationId, reviewAnsweredAt: null }, select: { id: true, number: true, reviewAnsweredAt: true } });
  }
}
