// CDC §6.3.1 « PENDING — En attente validation client — Client : rappel si > 1h » (PV-DJABER-01 D4, owner 29/11): reminders to a
// customer who received the order recap (the conversation's cart, opened by create_order — tool-registry `markCart`) and went silent.
// Always inside Meta's 24 h window (MSG-06); never when the shop took the conversation (needs_human / paused), when an order was
// placed, or when the page has not answered the last message.
//
// Owner decision 24/12/2026: each SHOP chooses how many reminders a silence gets — option `cartReminders`: none (default), 1, 2 or 3.
// PV-DJABER-04 point 7 (meeting 24/12/2026, choices of Houssem 31/12; replaces the paid reminders of 24/12 — « no payment part »):
//  - the platform setting `cart_reminders` turns the reminders off for every shop (`enabled`), or says who writes them (`sender`);
//  - `platform`: the shop's own text (`Workspace.cartReminderText`, one text for the three reminders, per language), else the
//    platform text of that reminder — free;
//  - `ai`: the shop's AI writes each reminder from the conversation and it costs the credits of a normal AI reply (pricing
//    `text`). The debit and the message are written in one transaction, once per reminder of a silence. A shop whose credits
//    cannot pay it, or an AI that fails, sends the shop's / platform text instead (free): the customer is still reminded.
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { prisma, TenantContext, type Tx } from '@djaber/db';
import { CART_REMINDER_COUNT, cartReminderTextOf, completeShopOptions, isAppLocale } from '@djaber/shared';
import { ProcessorRegistry } from '../../core/queue/processor.registry';
import { TenantResolver } from '../../core/tenancy/tenant.resolver';
import { CreditService } from '../credits/credit.service';
import { readCartRemindersPolicy } from './cart-reminder.policy';
import { CartReminderWriter } from './cart-reminder.writer';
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

/**
 * `sent` reminders, of which `byAi` written by the AI; `off`: the platform turned them off (nothing looked at); `aiFallback`: AI
 * reminders sent with the shop's / platform text (credits that cannot pay, or the AI failed).
 */
export type CartReminderRun = { sent: number; byAi: number; aiFallback: number; off: boolean };

@Injectable()
export class CartReminderService implements OnModuleInit {
  private readonly log = new Logger(CartReminderService.name);
  constructor(
    private readonly registry: ProcessorRegistry,
    private readonly outbound: OutboundSendService,
    private readonly credits: CreditService,
    private readonly tenants: TenantResolver,
    private readonly writer: CartReminderWriter,
  ) {}

  onModuleInit() {
    this.registry.cron('sched-cart-reminder', '*/5 * * * *', () => this.run());
  }

  /** `sched-cart-reminder`: returns the number of reminders sent (the detail is `runDetailed`). */
  async run(now = new Date()): Promise<number> {
    return (await this.runDetailed(now)).sent;
  }

  async runDetailed(now = new Date()): Promise<CartReminderRun> {
    const out: CartReminderRun = { sent: 0, byAi: 0, aiFallback: 0, off: false };
    const policy = await readCartRemindersPolicy();
    // PV-04 point 7: off for every shop — whatever each one chose (their choices stay for when it is on again)
    if (!policy.enabled) return { ...out, off: true };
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
    const shops = await TenantContext.runSystem(() => prisma.workspace.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.workspaceId))] }, deletedAt: null }, select: { id: true, name: true, options: true, cartReminderText: true } }));
    const shopOf = new Map(shops.map((s) => [s.id, s]));
    for (const c of rows) {
      const shop = shopOf.get(c.workspaceId);
      if (!shop) continue;
      const key = cartReminderKey(c, now, CART_REMINDER_COUNT[completeShopOptions(shop.options).cartReminders]);
      if (!key) continue;
      // client row 101: only an order placed AFTER the recap ends the cart — her order of 10:43 silenced the reminder of her recap of 10:46
      const recapAt = new Date(((c.context as Ctx).cart as { recapShownAt: string }).recapShownAt);
      const placed = await TenantContext.runSystem(() => prisma.order.count({ where: { conversationId: c.id, orderedAt: { gte: recapAt } } }));
      if (placed) continue;
      const tenant = await this.tenants.forWorker(c.workspaceId).catch(() => null);
      if (!tenant) continue;
      const result = await TenantContext.run(tenant, () => this.sendOne(c, key, shop, policy.sender)).catch((e) => {
        if (e instanceof NothingSent) return null;
        throw e;
      });
      if (!result) continue;
      out.sent += 1;
      if (result === 'ai') out.byAi += 1;
      if (result === 'fallback') out.aiFallback += 1;
    }
    if (out.aiFallback) this.log.log({ ...out }, 'sched-cart-reminder: AI reminders sent with the shop / platform text (credits or AI)');
    return out;
  }

  /**
   * One reminder of one silence. The shop's own text in the customer's language (empty ⇒ the platform text of this reminder);
   * with the AI sender, the AI's text paid like a reply, in one transaction with its debit — or, when the credits cannot pay
   * it or the AI fails, the shop's / platform text (free). 'text' | 'ai' | 'fallback' = what was sent.
   */
  private async sendOne(c: Row & { channelId: string }, key: CartReminderKey, shop: { id: string; name: string; cartReminderText: unknown }, sender: 'platform' | 'ai'): Promise<'text' | 'ai' | 'fallback'> {
    const locale = await prisma.$transaction((db) => this.outbound.customerLocale(db as Tx, c.id));
    const own = cartReminderTextOf(shop.cartReminderText)[isAppLocale(locale) ? locale : 'fr'];
    const sendText = (tx: Tx, text: string | null) => this.outbound.sendSystemText(c.id, key, {}, { kind: 'system', tx, text });
    if (sender === 'ai') {
      const cost = (await this.credits.costs(c.workspaceId)).text;
      // the credits are looked at before the model is called: a shop that cannot pay costs no AI call
      const canPay = cost <= 0 || (await prisma.$transaction(async (db) => { const b = await this.credits.balanceIn(db as Tx, c.workspaceId); return b.unlimited || b.total >= cost; }));
      const written = canPay ? await this.writer.write(await this.writer.input(prisma, c.id, key, shop.name, isAppLocale(locale) ? locale : 'fr')) : null;
      if (written) {
        // one debit per reminder of a silence: the key carries the conversation, the reminder and the customer's last message
        const chargeKey = `cart_reminder:${c.id}:${key}:${c.lastCustomerMessageAt!.getTime()}`;
        const sent = await prisma.$transaction(async (db) => {
          const tx = db as Tx;
          if (cost > 0) {
            const paid = await this.credits.chargeIn(tx, c.workspaceId, 'cart_reminder', cost, { key: chargeKey, conversationId: c.id, channelId: c.channelId });
            if (paid === 'insufficient') return false;
            // charged before for this very reminder (a retried tick): it went out with its debit
            if (paid === 'already') throw new NothingSent();
          }
          if (!(await sendText(tx, written))) throw new NothingSent();
          return true;
        });
        if (sent) return 'ai';
      }
      // the credits (or the AI) let the customer down: the shop's / platform text, free
      if (!(await prisma.$transaction((db) => sendText(db as Tx, own)))) throw new NothingSent();
      return 'fallback';
    }
    // nothing to send (no text for this language): nothing is written
    if (!(await prisma.$transaction((db) => sendText(db as Tx, own)))) throw new NothingSent();
    return 'text';
  }
}

class NothingSent extends Error {}
