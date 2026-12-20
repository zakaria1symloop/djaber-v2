// CDC §6.3.1 « PENDING — En attente validation client — Client : rappel si > 1h » (PV-DJABER-01 D4, owner 29/11): one reminder to a
// customer who received the order recap (the conversation's cart, opened by create_order — tool-registry `markCart`) and went silent.
// Sent 1 h after the customer's last message, so always inside Meta's 24 h window (MSG-06); once per silence; never when the shop
// took the conversation (needs_human / paused), when an order was placed, or when the page has not answered the last message.
import { Injectable, OnModuleInit } from '@nestjs/common';
import { prisma, TenantContext } from '@djaber/db';
import { ProcessorRegistry } from '../../core/queue/processor.registry';
import { OutboundSendService } from './outbound-send.service';

const HOUR = 3_600_000;
export const CART_REMINDER_KEY = 'cartReminder';
/**
 * PV-DJABER-01 D4 (« puis un autre après 24 h pour confirmer la commande », confirmed by the tester 02/12): the last reminder, before Meta's 24 h
 * window closes — 22 h 30 to 23 h 30 after the customer's last message, only after a first reminder of the same silence.
 */
export const CART_LAST_REMINDER_KEY = 'cartReminderLast';
const LAST_FROM = 22.5 * HOUR;
const LAST_TO = 23.5 * HOUR;

type Ctx = { cart?: { items?: unknown; recapShownAt?: unknown; orderId?: unknown } | null; lastSystemTextAt?: Record<string, string> };
type Row = { id: string; workspaceId: string; context: unknown; lastCustomerMessageAt: Date | null; lastMessageAt: Date | null };

/** Pure rule (unit-tested): the reminder this conversation is due at `now` (1 h, then the last one before 24 h), or null. */
export const cartReminderKey = (c: Row, now: Date): typeof CART_REMINDER_KEY | typeof CART_LAST_REMINDER_KEY | null => {
  const ctx = (c.context ?? {}) as Ctx;
  const cart = ctx.cart;
  if (!cart || !(Number(cart.items) > 0) || cart.orderId) return null;
  const shown = typeof cart.recapShownAt === 'string' ? Date.parse(cart.recapShownAt) : NaN;
  const lastCustomer = c.lastCustomerMessageAt?.getTime();
  if (!Number.isFinite(shown) || lastCustomer === undefined) return null;
  const silence = now.getTime() - lastCustomer;
  // 1 h of silence, and only up to 3 h (a cart older than that is not chased — and a deploy never sends a wave of old reminders)
  const first = silence >= HOUR && silence <= 3 * HOUR;
  const second = silence >= LAST_FROM && silence <= LAST_TO;
  if (!first && !second) return null;
  // client row 101 (30/11): the recap must be the last step — it answered the customer's last message. Lella Seba's recap of 14:09 was
  // reminded at 15:30 although she had moved on to other products until 14:27.
  if (shown < lastCustomer) return null;
  // the page spoke last (the customer is the one who did not answer)
  if (!c.lastMessageAt || c.lastMessageAt.getTime() <= lastCustomer) return null;
  const sentSince = (key: string) => Date.parse(ctx.lastSystemTextAt?.[key] ?? '') >= lastCustomer;
  if (first) return sentSince(CART_REMINDER_KEY) ? null : CART_REMINDER_KEY;
  return sentSince(CART_REMINDER_KEY) && !sentSince(CART_LAST_REMINDER_KEY) ? CART_LAST_REMINDER_KEY : null;
};

export const cartReminderDue = (c: Row, now: Date): boolean => cartReminderKey(c, now) !== null;

@Injectable()
export class CartReminderService implements OnModuleInit {
  constructor(
    private readonly registry: ProcessorRegistry,
    private readonly outbound: OutboundSendService,
  ) {}

  onModuleInit() {
    this.registry.cron('sched-cart-reminder', '*/5 * * * *', () => this.run());
  }

  async run(now = new Date()): Promise<number> {
    const rows = await TenantContext.runSystem(() =>
      prisma.conversation.findMany({
        where: {
          deletedAt: null,
          status: 'active',
          aiPaused: false,
          OR: [
            { lastCustomerMessageAt: { gte: new Date(now.getTime() - 3 * HOUR), lte: new Date(now.getTime() - HOUR) } },
            { lastCustomerMessageAt: { gte: new Date(now.getTime() - LAST_TO), lte: new Date(now.getTime() - LAST_FROM) } },
          ],
          context: { path: ['cart', 'items'], gt: 0 },
          channel: { status: 'active' },
        },
        select: { id: true, workspaceId: true, context: true, lastCustomerMessageAt: true, lastMessageAt: true },
        take: 500,
      }),
    );
    let sent = 0;
    for (const c of rows) {
      const key = cartReminderKey(c, now);
      if (!key) continue;
      // client row 101: only an order placed AFTER the recap ends the cart — her order of 10:43 silenced the reminder of her recap of 10:46
      const recapAt = new Date(((c.context as Ctx).cart as { recapShownAt: string }).recapShownAt);
      const placed = await TenantContext.runSystem(() => prisma.order.count({ where: { conversationId: c.id, orderedAt: { gte: recapAt } } }));
      if (placed) continue;
      const msg = await TenantContext.runAs(c.workspaceId, () => this.outbound.sendSystemText(c.id, key, {}, { kind: 'system' }));
      if (msg) sent += 1;
    }
    return sent;
  }
}
