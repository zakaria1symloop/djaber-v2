// PV-DJABER-02 D5 (CDC §12.1 « demande d'avis après la livraison », §2.3 satisfaction) — the customer rates a delivered order from 1 to 5.
// - At delivery: inside Meta's 24 h window, the question — it says « livrée » itself — replaces the « livrée » text, with five quick-reply
//   buttons (`REVIEW:<orderId>:<n>`); the window closed, the question waits and is asked once at the customer's next message (delivery
//   less than 30 days old), after the reply to that message.
// - Messenger shows the buttons only under the last message (QA 09/12 E1 / E4: a « livrée » text or an AI reply that reached Meta
//   36–180 ms after the question hid them): the question is sent once the conversation's earlier messages are sent (`waitFor`).
// - The answer — a button, or a short answer right after the question (« 4 », « ٤ », « تقييم ٤ », « note 4 », « ⭐⭐⭐⭐ ») — is saved on
//   the order, thanked, and the AI does not answer it.
// - An agent whose `capabilities.reviewRequest` is false asks nothing (the option is on by default).
// - PV-DJABER-04 point 3 (meeting 24/12, built 29/12) replaces D12 (22/12, the invitation to review Djaber with the links of the
//   platform setting `review_links`, no longer sent to customers): after a rating of 4 or 5 the thank-you is followed by the page's
//   own invitation — the text the merchant wrote for that page (« IA & agent » tab, switched on per page) with one link button,
//   « Noter la page » (the Facebook page's reviews tab) or « Voir le profil » (the Instagram profile), in the language of the
//   thank-you. Switched off, no text, or no link that can be built ⇒ the thank-you alone. 1 to 3: unchanged.
import { Injectable } from '@nestjs/common';
import { getMessages, pageReviewUrl, type AppLocale } from '@djaber/shared';
import { Prisma, type Channel, type Conversation, type Message, type Order, type Tx } from '@djaber/db';
import { OutboundSendService, waitForOf } from './outbound-send.service';

const DAY_MS = 86_400_000;
const PENDING_DAYS = 30;
/** a bare answer counts only while the question is fresh */
const ANSWER_DAYS = 7;
export const REVIEW_PAYLOAD = /^REVIEW:([0-9a-f-]{36}):([1-5])$/i;
// QA 09/12 E1: « تقييم ٤ » was not taken (the AI then said « thanks for the rating 4 », nothing saved): a rating word may come first
const DIGIT_ANSWER =
  /^\s*(?:(?:تقييمي|تقييم|نقطة|نعطيك|نعطي|ma\s+note|note|je\s+donne|je\s+mets|my\s+rating|rating|i\s+give|rate)\s*:?\s*)?([1-5١-٥])\s*(?:⭐+|★+|\/\s*5|sur\s*5|من\s*5|نجوم|نجمات|نجمة|étoiles?|stars?)?\s*[.!]*\s*$/iu;
const STARS_ANSWER = /^\s*(⭐{1,5}|★{1,5})\s*$/u;
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export const reviewButtons = (orderId: string) => [1, 2, 3, 4, 5].map((n) => ({ title: `${n} ⭐`, payload: `REVIEW:${orderId}:${n}` }));
/** The rating a customer message gives, read from its quick-reply payload or from a bare digit 1–5. */
export const ratingOf = (m: Pick<Message, 'text' | 'payload'>): { orderId: string | null; rating: number } | null => {
  const qr = (m.payload as { quickReply?: unknown } | null)?.quickReply;
  const hit = typeof qr === 'string' ? REVIEW_PAYLOAD.exec(qr) : null;
  if (hit) return { orderId: hit[1]!.toLowerCase(), rating: Number(hit[2]) };
  const stars = STARS_ANSWER.exec(m.text ?? '');
  if (stars) return { orderId: null, rating: [...stars[1]!].length };
  const digit = DIGIT_ANSWER.exec(m.text ?? '');
  if (!digit) return null;
  const d = digit[1]!;
  return { orderId: null, rating: ARABIC_DIGITS.includes(d) ? ARABIC_DIGITS.indexOf(d) : Number(d) };
};
/** PV-DJABER-04 point 3: the ratings whose thank-you is followed by the page's invitation to review it. */
export const REVIEW_INVITE_MIN = 4;
type InvitingPage = Pick<Channel, 'platform' | 'externalId' | 'name' | 'reviewInviteEnabled' | 'reviewInviteText'>;
/**
 * PV-DJABER-04 point 3 — the page's invitation: its text as the merchant wrote it and one link button, labelled in `locale` (the
 * language of the thank-you). Null when the page has it switched off, has no text, or no link can be built: nothing is sent.
 */
export const pageReviewInvite = (page: InvitingPage, locale: AppLocale): { text: string; button: { title: string; url: string } } | null => {
  const text = page.reviewInviteText?.trim();
  const url = pageReviewUrl(page);
  if (!page.reviewInviteEnabled || !text || !url) return null;
  const title = getMessages(locale)[`customer.pageReviewInvite.${page.platform === 'instagram' ? 'instagram' : 'facebook'}`]!;
  return { text, button: { title, url } };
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
    // the messages still on their way to Meta (this turn's AI reply, its cards …) go first: the question must be the last one
    const before = await tx.message.findMany({ where: { conversationId, direction: 'out', deliveryStatus: 'pending' }, select: { id: true }, take: 20 });
    const waitFor = before.length ? { waitFor: before.map((m) => m.id) } : {};
    await this.outbound.sendSystemText(conversationId, 'reviewAsk', { number: order.number }, { tx, kind: 'transactional', payload: { quickReplyButtons: reviewButtons(order.id), reviewOrderId: order.id, ...waitFor } });
    await tx.order.update({ where: { id: order.id }, data: { reviewAskedAt: new Date(), reviewPendingAt: null } });
  }

  /**
   * At delivery. Inside the 24 h window the question is asked now and true is returned: it says « livrée » itself and stands for the
   * « livrée » text (QA 09/12: « livrée » said twice, and the later of the two hid the buttons). Window closed: kept for the customer's
   * next message, false — the « livrée » text goes as before.
   */
  async askAfterDelivery(tx: Tx, order: ReviewOrder): Promise<boolean> {
    if (!order.conversationId || order.reviewAskedAt || order.reviewAnsweredAt) return false;
    const conv = await tx.conversation.findFirst({ where: { id: order.conversationId, deletedAt: null }, select: { id: true, agentId: true, lastCustomerMessageAt: true } });
    if (!conv || !(await this.wanted(tx, conv.agentId))) return false;
    // a few minutes of margin: the question must not be the message that reaches Meta after the window closed
    const open = !!conv.lastCustomerMessageAt && Date.now() - conv.lastCustomerMessageAt.getTime() < DAY_MS - 10 * 60_000;
    if (open) {
      await this.ask(tx, conv.id, order);
      return true;
    }
    await tx.order.update({ where: { id: order.id }, data: { reviewPendingAt: new Date() } });
    return false;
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
    const thanks = await this.outbound.sendSystemText(conv.id, r.rating >= REVIEW_INVITE_MIN ? 'reviewThanks' : 'reviewThanksLow', { number: order.number }, { tx, kind: 'transactional' });
    // PV-DJABER-04 point 3: a happy customer (4 or 5) is then invited to review the page, when the merchant switched it on
    if (r.rating >= REVIEW_INVITE_MIN) await this.invite(tx, conv.id, thanks?.id ?? null);
    return true;
  }

  /** The page's invitation, sent once the thank-you `after` is sent (it reaches the customer second). */
  private async invite(tx: Tx, conversationId: string, after: string | null) {
    const conv = await tx.conversation.findFirst({ where: { id: conversationId }, select: { channel: { select: { platform: true, externalId: true, name: true, reviewInviteEnabled: true, reviewInviteText: true } } } });
    const invite = conv ? pageReviewInvite(conv.channel, await this.outbound.customerLocale(tx, conversationId)) : null;
    if (!invite) return;
    await this.outbound.store(tx, conversationId, { author: 'system', kind: 'transactional', text: invite.text, payload: { templateKey: 'pageReviewInvite', linkButtons: [invite.button], ...waitForOf([after]) } });
  }

  /** A bare « 4 »: only right after the question (the page's last message is it) for an order not answered yet. */
  private async bareAnswerTarget(tx: Tx, conversationId: string) {
    const last = await tx.message.findFirst({ where: { conversationId, direction: 'out' }, orderBy: { createdAt: 'desc' }, select: { payload: true, createdAt: true } });
    const orderId = (last?.payload as { reviewOrderId?: unknown } | null)?.reviewOrderId;
    if (typeof orderId !== 'string' || Date.now() - last!.createdAt.getTime() > ANSWER_DAYS * DAY_MS) return null;
    return tx.order.findFirst({ where: { id: orderId, conversationId, reviewAnsweredAt: null }, select: { id: true, number: true, reviewAnsweredAt: true } });
  }
}
