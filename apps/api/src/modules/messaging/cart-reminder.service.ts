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

type Ctx = { cart?: { items?: unknown; recapShownAt?: unknown; orderId?: unknown } | null; lastSystemTextAt?: Record<string, string> };
type Row = { id: string; workspaceId: string; context: unknown; lastCustomerMessageAt: Date | null; lastMessageAt: Date | null };

/** Pure rule (unit-tested): is this conversation due for its cart reminder at `now`? */
export const cartReminderDue = (c: Row, now: Date): boolean => {
  const ctx = (c.context ?? {}) as Ctx;
  const cart = ctx.cart;
  if (!cart || !(Number(cart.items) > 0) || cart.orderId) return false;
  const shown = typeof cart.recapShownAt === 'string' ? Date.parse(cart.recapShownAt) : NaN;
  const lastCustomer = c.lastCustomerMessageAt?.getTime();
  if (!Number.isFinite(shown) || lastCustomer === undefined) return false;
  const silence = now.getTime() - lastCustomer;
  // 1 h of silence, and only up to 3 h (a cart older than that is not chased — and a deploy never sends a wave of old reminders)
  if (silence < HOUR || silence > 3 * HOUR) return false;
  // the recap belongs to this exchange (shown after the customer's last message or at most 1 h before it)
  if (shown < lastCustomer - HOUR) return false;
  // the page spoke last (the customer is the one who did not answer)
  if (!c.lastMessageAt || c.lastMessageAt.getTime() <= lastCustomer) return false;
  const reminded = ctx.lastSystemTextAt?.[CART_REMINDER_KEY];
  return !(reminded && Date.parse(reminded) >= lastCustomer);
};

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
          lastCustomerMessageAt: { gte: new Date(now.getTime() - 3 * HOUR), lte: new Date(now.getTime() - HOUR) },
          context: { path: ['cart', 'items'], gt: 0 },
          channel: { status: 'active' },
        },
        select: { id: true, workspaceId: true, context: true, lastCustomerMessageAt: true, lastMessageAt: true },
        take: 500,
      }),
    );
    let sent = 0;
    for (const c of rows) {
      if (!cartReminderDue(c, now)) continue;
      const placed = await TenantContext.runSystem(() => prisma.order.count({ where: { conversationId: c.id, orderedAt: { gte: new Date((c.lastCustomerMessageAt as Date).getTime() - HOUR) } } }));
      if (placed) continue;
      const msg = await TenantContext.runAs(c.workspaceId, () => this.outbound.sendSystemText(c.id, CART_REMINDER_KEY, {}, { kind: 'system' }));
      if (msg) sent += 1;
    }
    return sent;
  }
}
