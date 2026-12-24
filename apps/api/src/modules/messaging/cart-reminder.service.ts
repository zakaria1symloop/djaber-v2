// CDC §6.3.1 « PENDING — En attente validation client — Client : rappel si > 1h » (PV-DJABER-01 D4, owner 29/11): reminders to a
// customer who received the order recap (the conversation's cart, opened by create_order — tool-registry `markCart`) and went silent.
// Always inside Meta's 24 h window (MSG-06); never when the shop took the conversation (needs_human / paused), when an order was
// placed, or when the page has not answered the last message.
//
// Owner decision 24/12/2026 (« make it configurable … for the client, and it is paid », « the admin decides in the back office »):
//  - each SHOP chooses how many reminders a silence gets — option `cartReminders`: none (default), 1, 2 or 3;
//  - the reminders are PAID: the platform setting `cart_reminders` gives the credits taken for each reminder sent (0 = free)
//    and whether they are reserved to the plans that carry the feature `cart_reminders`;
//  - a reminder the shop cannot pay (no credits left) or may not use (plan) is not sent; the debit and the message are written
//    in one transaction (never one without the other), once per reminder of a silence.
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { prisma, TenantContext, type Tx } from '@djaber/db';
import { CART_REMINDER_COUNT, CART_REMINDERS_FEATURE, completeShopOptions } from '@djaber/shared';
import { ProcessorRegistry } from '../../core/queue/processor.registry';
import { TenantResolver } from '../../core/tenancy/tenant.resolver';
import { CreditService } from '../credits/credit.service';
import { readCartRemindersPolicy } from './cart-reminder.policy';
import { OutboundSendService } from './outbound-send.service';

const HOUR = 3_600_000;
export const CART_REMINDER_KEY = 'cartReminder';
/** The reminder in between (shops that chose three): 6 h to 8 h after the customer's last message, after the first one. */
export const CART_MIDDLE_REMINDER_KEY = 'cartReminderSecond';
/**
 * PV-DJABER-01 D4 (« puis un autre après 24 h pour confirmer la commande », confirmed by the tester 02/12): the last reminder, before Meta's 24 h
 * window closes — 22 h 30 to 23 h 30 after the customer's last message, only after a first reminder of the same silence.
 */
export const CART_LAST_REMINDER_KEY = 'cartReminderLast';
export type CartReminderKey = typeof CART_REMINDER_KEY | typeof CART_MIDDLE_REMINDER_KEY | typeof CART_LAST_REMINDER_KEY;
const FIRST_FROM = HOUR;
const FIRST_TO = 3 * HOUR;
const MIDDLE_FROM = 6 * HOUR;
const MIDDLE_TO = 8 * HOUR;
const LAST_FROM = 22.5 * HOUR;
const LAST_TO = 23.5 * HOUR;

type Ctx = { cart?: { items?: unknown; recapShownAt?: unknown; orderId?: unknown } | null; lastSystemTextAt?: Record<string, string> };
type Row = { id: string; workspaceId: string; context: unknown; lastCustomerMessageAt: Date | null; lastMessageAt: Date | null };

/**
 * Pure rule (unit-tested): the reminder this conversation is due at `now`, or null. `count` = the reminders the shop chose
 * (0 none · 1 the first, after 1 h · 2 the first and the last, before 24 h · 3 also one in between, after 6 h); left out = 2,
 * the rule of before 24/12/2026.
 */
export const cartReminderKey = (c: Row, now: Date, count = 2): CartReminderKey | null => {
  if (count <= 0) return null;
  const ctx = (c.context ?? {}) as Ctx;
  const cart = ctx.cart;
  if (!cart || !(Number(cart.items) > 0) || cart.orderId) return null;
  const shown = typeof cart.recapShownAt === 'string' ? Date.parse(cart.recapShownAt) : NaN;
  const lastCustomer = c.lastCustomerMessageAt?.getTime();
  if (!Number.isFinite(shown) || lastCustomer === undefined) return null;
  const silence = now.getTime() - lastCustomer;
  // 1 h of silence, and only up to 3 h (a cart older than that is not chased — and a deploy never sends a wave of old reminders)
  const first = silence >= FIRST_FROM && silence <= FIRST_TO;
  const middle = count >= 3 && silence >= MIDDLE_FROM && silence <= MIDDLE_TO;
  const last = count >= 2 && silence >= LAST_FROM && silence <= LAST_TO;
  if (!first && !middle && !last) return null;
  // client row 101 (30/11): the recap must be the last step — it answered the customer's last message. Lella Seba's recap of 14:09 was
  // reminded at 15:30 although she had moved on to other products until 14:27.
  if (shown < lastCustomer) return null;
  // the page spoke last (the customer is the one who did not answer)
  if (!c.lastMessageAt || c.lastMessageAt.getTime() <= lastCustomer) return null;
  const sentSince = (key: string) => Date.parse(ctx.lastSystemTextAt?.[key] ?? '') >= lastCustomer;
  if (first) return sentSince(CART_REMINDER_KEY) ? null : CART_REMINDER_KEY;
  // the later ones only follow a first reminder of the same silence (never a lone « last reminder » on an old cart)
  if (!sentSince(CART_REMINDER_KEY)) return null;
  if (middle) return sentSince(CART_MIDDLE_REMINDER_KEY) ? null : CART_MIDDLE_REMINDER_KEY;
  return sentSince(CART_LAST_REMINDER_KEY) ? null : CART_LAST_REMINDER_KEY;
};

export const cartReminderDue = (c: Row, now: Date, count = 2): boolean => cartReminderKey(c, now, count) !== null;

/** `sent` reminders; why the others were not: the shop's plan does not carry them, or its credits cannot pay. */
export type CartReminderRun = { sent: number; notInPlan: number; noCredits: number };

@Injectable()
export class CartReminderService implements OnModuleInit {
  private readonly log = new Logger(CartReminderService.name);
  constructor(
    private readonly registry: ProcessorRegistry,
    private readonly outbound: OutboundSendService,
    private readonly credits: CreditService,
    private readonly tenants: TenantResolver,
  ) {}

  onModuleInit() {
    this.registry.cron('sched-cart-reminder', '*/5 * * * *', () => this.run());
  }

  /** `sched-cart-reminder`: returns the number of reminders sent (the detail is `runDetailed`). */
  async run(now = new Date()): Promise<number> {
    return (await this.runDetailed(now)).sent;
  }

  async runDetailed(now = new Date()): Promise<CartReminderRun> {
    const out: CartReminderRun = { sent: 0, notInPlan: 0, noCredits: 0 };
    const window = (from: number, to: number) => ({ lastCustomerMessageAt: { gte: new Date(now.getTime() - to), lte: new Date(now.getTime() - from) } });
    const rows = await TenantContext.runSystem(() =>
      prisma.conversation.findMany({
        where: {
          deletedAt: null,
          status: 'active',
          aiPaused: false,
          OR: [window(FIRST_FROM, FIRST_TO), window(MIDDLE_FROM, MIDDLE_TO), window(LAST_FROM, LAST_TO)],
          context: { path: ['cart', 'items'], gt: 0 },
          channel: { status: 'active' },
        },
        select: { id: true, workspaceId: true, channelId: true, context: true, lastCustomerMessageAt: true, lastMessageAt: true },
        take: 500,
      }),
    );
    if (!rows.length) return out;
    const policy = await readCartRemindersPolicy();
    const shops = await TenantContext.runSystem(() => prisma.workspace.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.workspaceId))] }, deletedAt: null }, select: { id: true, options: true } }));
    const countOf = new Map(shops.map((s) => [s.id, CART_REMINDER_COUNT[completeShopOptions(s.options).cartReminders]]));
    const included = new Map<string, boolean>();
    for (const c of rows) {
      const key = cartReminderKey(c, now, countOf.get(c.workspaceId) ?? 0);
      if (!key) continue;
      // client row 101: only an order placed AFTER the recap ends the cart — her order of 10:43 silenced the reminder of her recap of 10:46
      const recapAt = new Date(((c.context as Ctx).cart as { recapShownAt: string }).recapShownAt);
      const placed = await TenantContext.runSystem(() => prisma.order.count({ where: { conversationId: c.id, orderedAt: { gte: recapAt } } }));
      if (placed) continue;
      if (policy.planOnly) {
        if (!included.has(c.workspaceId)) included.set(c.workspaceId, await this.tenants.hasFeature(c.workspaceId, CART_REMINDERS_FEATURE));
        if (!included.get(c.workspaceId)) {
          out.notInPlan += 1;
          continue;
        }
      }
      const tenant = await this.tenants.forWorker(c.workspaceId).catch(() => null);
      if (!tenant) continue;
      // one debit per reminder of a silence: the key carries the conversation, the reminder and the customer's last message
      const chargeKey = `cart_reminder:${c.id}:${key}:${c.lastCustomerMessageAt!.getTime()}`;
      const result = await TenantContext.run(tenant, () =>
        prisma.$transaction(async (db) => {
          const tx = db as Tx;
          if (policy.creditsPerReminder > 0) {
            const paid = await this.credits.chargeIn(tx, c.workspaceId, 'cart_reminder', policy.creditsPerReminder, { key: chargeKey, conversationId: c.id, channelId: c.channelId });
            if (paid !== 'charged') return paid;
          }
          const msg = await this.outbound.sendSystemText(c.id, key, {}, { kind: 'system', tx });
          // nothing to send (no text for this language): the debit of this transaction is undone with it
          if (!msg) throw new NothingSent();
          return 'sent' as const;
        }),
      ).catch((e) => {
        if (e instanceof NothingSent) return 'nothing' as const;
        throw e;
      });
      if (result === 'sent') out.sent += 1;
      else if (result === 'insufficient') out.noCredits += 1;
    }
    if (out.notInPlan || out.noCredits) this.log.log({ ...out }, 'sched-cart-reminder: reminders not sent (plan or credits)');
    return out;
  }
}

class NothingSent extends Error {}
