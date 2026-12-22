// PAY-02 / PAY-03 / FL-10 / 04 §6 / 05-integrations §4.3 — online payment of an order (P2) and recorded refunds.
//   POST /orders/:id/payment-link : one active link per order (a new one expires the previous), amount = what is left to
//     pay, valid 15 min, `paymentStatus=pending_link` while open. The gateway checkout (Slick-Pay invoice since 22/12/2026,
//     Chargily before) is created by the worker
//     (`payments/order-link-create`, 03-events §7: no gateway call from a request handler), then the link is posted in the
//     order's conversation (`customer.paymentLink`) unless `send=false`.
//   Webhook / reconcile: paid ⇒ payment entry (card, `<provider>:<id>`) through OrderEffects (cash row), `payment.received`
//     + `customer.paymentReceived`; failed / expired ⇒ `payment.failed` + `customer.paymentFailed` (retry or COD); amount
//     mismatch ⇒ `mismatch`, not paid, admin alert.
//   A Slick-Pay invoice never expires on its side: a link past its 15 min (or replaced by a new one) is closed there too
//     (`expire`: deleted unless paid meanwhile — then it is applied).
//   POST /orders/:id/refunds : recorded refund (neither Chargily nor Slick-Pay has a refund API): negative payment entry + locked `refund`
//     expense row, `paymentStatus=refunded`.
//   AI tool `create_payment_link` (worker): same link, created synchronously, returned to the model.
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { formatMoney, PAYMENT_LINK_MINUTES, storedText, type OrderPaymentLinkDto } from '@djaber/shared';
import { prisma, Prisma, TenantContext, type OrderPayment, type PaymentMethod, type Tx } from '@djaber/db';
import { AuditService } from '../../core/audit/audit.service';
import { ConfigService } from '../../core/config/config.service';
import { AppException, notFound } from '../../core/errors/app.exception';
import { ProcessorRegistry } from '../../core/queue/processor.registry';
import { QueueOutbox } from '../../core/queue/queue.outbox';
import { TenantResolver } from '../../core/tenancy/tenant.resolver';
import { aiDateTime } from '../../core/time/algiers';
import { OrderEffects } from '../orders/order-effects.service';
import { linkPaymentSurplus, paymentLinkRefusal, refundRefusal } from '../orders/order-rules';
import { OrderService } from '../orders/order.service';
import { PAYMENT_GATEWAY, PaymentProviderError, type CheckoutStatus, type CheckoutVerified, type PaymentGateway } from './gateway/payment-gateway';
import { amountWrong, PaymentService } from './payment.service';

type Raw = { send?: boolean; sentToCustomer?: boolean; createdBy?: string | null; source?: 'merchant' | 'ai'; failureReason?: string | null; /** paid after the app had closed the link (04 §6) */ late?: boolean; /** DA to give back to the customer (04 §6) */ surplus?: number };

@Injectable()
export class OrderPaymentService implements OnModuleInit {
  private readonly log = new Logger(OrderPaymentService.name);
  constructor(
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    private readonly payments: PaymentService,
    private readonly orders: OrderService,
    private readonly effects: OrderEffects,
    private readonly registry: ProcessorRegistry,
    private readonly queue: QueueOutbox,
    private readonly tenants: TenantResolver,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    this.registry.register('payments', 'order-link-create', (data: { paymentId: string; workspaceId: string }) => this.createCheckout(data.paymentId, data.workspaceId), { concurrency: 4 });
    this.registry.register('payments', 'order-link-close', (data: { paymentId: string }) => this.closeReplaced(data.paymentId), { concurrency: 2 });
    this.payments.onOrderCheckout((checkoutId, v, source) => this.onCheckout(checkoutId, v, source));
    this.registry.extendCron('sched-payment-reconcile', 'order-links', () => this.reconcile());
  }

  toDto(p: OrderPayment): OrderPaymentLinkDto {
    const raw = (p.raw ?? {}) as Raw;
    return { id: p.id, orderId: p.orderId, amount: p.amount, status: p.status === 'pending' && !p.checkoutUrl ? 'creating' : p.status, url: p.checkoutUrl, expiresAt: p.expiresAt?.toISOString() ?? null, paidAt: p.paidAt?.toISOString() ?? null, sentToCustomer: !!raw.sentToCustomer, createdAt: p.createdAt.toISOString() };
  }

  private async assertEnabled(workspaceId: string) {
    const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { onlinePaymentEnabled: true } });
    if (!ws?.onlinePaymentEnabled) throw new AppException('FEATURE_DISABLED', { feature: 'online_payment' });
  }

  /** Opens a link inside `tx` (previous pending link expired, order `pending_link`). */
  private async open(tx: Tx, orderId: string, raw: Raw) {
    const o = await this.orders.lock(tx, orderId);
    const remaining = o.total - o.amountPaid;
    // UX-060: closed order ⇒ ORDER_PAYMENT_LOCKED; refunded ⇒ ORDER_ALREADY_REFUNDED; nothing left ⇒ ORDER_ALREADY_PAID
    const refused = paymentLinkRefusal(o);
    if (refused) throw new AppException(refused.code);
    const replaced = this.gateway.expire ? await tx.orderPayment.findMany({ where: { orderId, status: 'pending', providerRef: { not: null }, provider: this.gateway.provider }, select: { id: true } }) : [];
    await tx.orderPayment.updateMany({ where: { orderId, status: 'pending' }, data: { status: 'expired' } });
    // a Slick-Pay invoice stays payable at Slick-Pay: the replaced link is closed there by the worker (no gateway call here)
    for (const r of replaced) await this.queue.add(tx, 'payments', 'order-link-close', { paymentId: r.id }, `olink-close:${r.id}`, { attempts: 5, backoff: { type: 'fixed', delay: 60_000 } });
    const p = await tx.orderPayment.create({ data: { workspaceId: o.workspaceId, orderId, provider: this.gateway.provider, amount: remaining, status: 'pending', raw: raw as Prisma.InputJsonValue } });
    const updated = await tx.order.update({ where: { id: orderId }, data: { paymentStatus: 'pending_link', version: { increment: 1 } } });
    if (o.paymentStatus !== 'pending_link') await tx.orderStatusHistory.create({ data: { orderId, field: 'paymentStatus', from: o.paymentStatus, to: 'pending_link', actorType: raw.source === 'ai' ? 'ai' : 'user', actorId: raw.createdBy ?? null } });
    await this.effects.emitUpdated(tx, updated, ['paymentLink', 'paymentStatus']);
    return { order: o, payment: p };
  }

  /** `POST /orders/:id/payment-link { send? }` → 201 `OrderPaymentLinkDto` (`creating`). */
  async create(orderId: string, send = true): Promise<OrderPaymentLinkDto> {
    const t = TenantContext.get();
    if (!(await prisma.order.findFirst({ where: { id: orderId }, select: { id: true } }))) throw notFound();
    await this.assertEnabled(t.workspaceId);
    const p = await prisma.$transaction(async (db) => {
      const tx = db as Tx;
      const { payment } = await this.open(tx, orderId, { send, createdBy: t.userId ?? null, source: 'merchant' });
      await this.queue.add(tx, 'payments', 'order-link-create', { paymentId: payment.id, workspaceId: t.workspaceId }, `olink:${payment.id}`, { attempts: 3, backoff: { type: 'fixed', delay: 10_000 } });
      return payment;
    });
    await this.audit.write({ workspaceId: t.workspaceId, actorType: 'user', actorId: t.userId ?? null, actorRole: t.role ?? null, action: 'order.payment_link', entity: 'Order', entityId: orderId, after: { paymentId: p.id, amount: p.amount } });
    return this.toDto(p);
  }

  /** `GET /orders/:id/payment-link` — the latest link of the order (null when none). */
  async latest(orderId: string): Promise<OrderPaymentLinkDto | null> {
    const order = await prisma.order.findFirst({ where: { id: orderId }, select: { id: true } });
    if (!order) throw notFound();
    const p = await prisma.orderPayment.findFirst({ where: { orderId }, orderBy: { createdAt: 'desc' } });
    return p ? this.toDto(p) : null;
  }

  private async checkout(p: OrderPayment, order: { number: string; clientId: string; clientName: string; clientPhone: string; address: string | null; communeText: string | null }, locale: 'fr' | 'ar' | 'en') {
    const web = this.config.get('PUBLIC_WEB_URL').replace(/\/$/, '');
    // Slick-Pay bills a named contact: the order's customer (first word = first name, the rest = last name)
    const client = await prisma.client.findFirst({ where: { id: order.clientId }, select: { email: true } });
    const [firstName, ...rest] = order.clientName.trim().split(/\s+/);
    const payer = { firstName: firstName ?? null, lastName: rest.join(' ') || null, phone: order.clientPhone, email: client?.email ?? null, address: [order.address, order.communeText].filter(Boolean).join(', ') || null };
    return this.gateway.createCheckout({ amount: p.amount, currency: 'DZD', orderRef: p.id, description: `Commande #${order.number}`, returnUrl: `${web}/`, failUrl: `${web}/`, payer, metadata: { workspaceId: p.workspaceId, kind: 'order', targetId: p.orderId }, expiresInMin: PAYMENT_LINK_MINUTES, locale });
  }

  /** `payments/order-link-create`: the gateway checkout of a `creating` link, then the customer message. */
  async createCheckout(paymentId: string, workspaceId: string) {
    const tenant = await this.tenants.forWorker(workspaceId);
    await TenantContext.run(tenant, async () => {
      const p = await prisma.orderPayment.findFirst({ where: { id: paymentId } });
      if (!p || p.status !== 'pending' || p.checkoutUrl) return;
      const order = await prisma.order.findFirstOrThrow({ where: { id: p.orderId } });
      let created;
      try {
        created = await this.checkout(p, order, tenant.locale);
      } catch (e) {
        if (e instanceof PaymentProviderError && e.kind === 'unavailable') throw e; // retried (3 / 10 s)
        await prisma.$transaction(async (db) => {
          const tx = db as Tx;
          await tx.orderPayment.update({ where: { id: p.id }, data: { status: 'failed', raw: { ...((p.raw ?? {}) as Raw), failureReason: e instanceof Error ? e.message : 'error' } as Prisma.InputJsonValue } });
          await this.settleOrder(tx, p.orderId, ['paymentLink']);
        });
        return;
      }
      await prisma.$transaction(async (db) => {
        const tx = db as Tx;
        const raw = (p.raw ?? {}) as Raw;
        const moved = await tx.orderPayment.updateMany({ where: { id: p.id, status: 'pending', checkoutUrl: null }, data: { checkoutUrl: created.url, providerRef: created.checkoutId, expiresAt: created.expiresAt } });
        if (!moved.count) return;
        let sent = false;
        if (raw.send !== false) sent = !!(await this.effects.customerText(tx, order, 'paymentLink', { number: order.number, total: formatMoney(p.amount).replace(/\s?DA$/, ''), url: created.url, minutes: PAYMENT_LINK_MINUTES }));
        if (sent) await tx.orderPayment.update({ where: { id: p.id }, data: { raw: { ...raw, sentToCustomer: true } as Prisma.InputJsonValue } });
        const o = await tx.order.update({ where: { id: order.id }, data: { version: { increment: 1 } } });
        await this.effects.emitUpdated(tx, o, ['paymentLink']);
      });
    });
  }

  /** Order back to its derived payment status (after a failed / expired link). */
  private async settleOrder(tx: Tx, orderId: string, changed: string[]) {
    const o = await this.orders.lock(tx, orderId);
    const open = await tx.orderPayment.count({ where: { orderId, status: 'pending' } });
    const paid = await this.effects.recomputePaid(tx, o);
    const status = open ? 'pending_link' : o.paymentStatus === 'refunded' ? 'refunded' : paid.paymentStatus;
    const updated = await tx.order.update({ where: { id: orderId }, data: { amountPaid: paid.amountPaid, paymentStatus: status, version: { increment: 1 } } });
    if (status !== o.paymentStatus) await tx.orderStatusHistory.create({ data: { orderId, field: 'paymentStatus', from: o.paymentStatus, to: status, actorType: 'system', actorId: null } });
    await this.effects.emitUpdated(tx, updated, [...changed, 'paymentStatus']);
    return updated;
  }

  /**
   * Gateway verdict for an order link (webhook / reconcile). Returns false when the checkout is not an order link.
   * Workflow test 20/12 (BIL-038, 04 §6): a link the app closed on its own side (`expired`: replaced by a new link, or past
   * its 15 min) stays open at the gateway — nothing closes a checkout there. A `paid` verdict on such a link is money
   * received: it is recorded like any link payment (payment entry + cash row, order recomputed, shop and customer told),
   * once (`expired → paid` moves one row; a second confirmation finds `paid` and does nothing), and the other open links
   * of the order are closed. The order is never paid above its total (`amountPaid` is clamped): what the payment brings
   * above it — the order was already paid by the new link, or is closed — is flagged for refund (`raw.surplus`, audit line,
   * notification « Paiement en trop … à rembourser »); the shop records the refund with « Rembourser ».
   */
  async onCheckout(checkoutId: string, v: { status: CheckoutStatus; amount: number; method: 'cib' | 'edahabia' | null; raw: unknown }, source: 'webhook' | 'reconcile'): Promise<boolean> {
    const p = await TenantContext.runSystem(() => prisma.orderPayment.findUnique({ where: { providerRef: checkoutId } }));
    if (!p) return false;
    const late = p.status === 'expired' && v.status === 'paid';
    if ((p.status !== 'pending' && !late) || v.status === 'pending') return true;
    const from = p.status;
    let flagged: { orderId: string; surplus: number } | null = null;
    const tenant = await this.tenants.forWorker(p.workspaceId);
    await TenantContext.run(tenant, () =>
      prisma.$transaction(
        async (db) => {
          const tx = db as Tx;
          if (v.status === 'paid' && amountWrong(this.gateway, v.amount, p.amount)) {
            const moved = await tx.orderPayment.updateMany({ where: { id: p.id, status: from }, data: { status: 'mismatch', raw: { ...((p.raw ?? {}) as object), received: v.amount, source } as Prisma.InputJsonValue } });
            if (moved.count) {
              this.log.error({ orderPaymentId: p.id, expected: p.amount, received: v.amount }, 'PAYMENT_AMOUNT_MISMATCH on an order link: not marked paid');
              await this.settleOrder(tx, p.orderId, ['paymentLink']);
            }
            return;
          }
          const status = v.status === 'paid' ? 'paid' : v.status === 'expired' ? 'expired' : 'failed';
          const moved = await tx.orderPayment.updateMany({ where: { id: p.id, status: from }, data: { status, paidAt: status === 'paid' ? new Date() : null } });
          if (!moved.count) return;
          const order = await this.orders.lock(tx, p.orderId);
          if (status === 'paid') {
            // a payment on a closed link: the links still open were made for an amount the order no longer owes
            if (late) await tx.orderPayment.updateMany({ where: { orderId: p.orderId, status: 'pending' }, data: { status: 'expired' } });
            const label = p.provider === 'slickpay' ? 'Slick-Pay' : p.provider === 'chargily' ? 'Chargily' : this.gateway.label;
            await this.effects.addPayment(tx, order, { amount: p.amount, method: 'card', reference: `${p.provider}:${checkoutId}`, note: v.method ? `${label} ${v.method === 'cib' ? 'CIB' : 'Edahabia'}` : label, description: `Commande #${order.number} (paiement en ligne)` }, { type: 'system', id: null });
            const updated = await this.settleOrder(tx, p.orderId, ['paymentLink', 'amountPaid']);
            const entries = await tx.paymentEntry.aggregate({ where: { sourceType: 'order', sourceId: p.orderId }, _sum: { amount: true } });
            const surplus = linkPaymentSurplus(order, entries._sum.amount ?? 0, p.amount);
            if (late || surplus) await tx.orderPayment.update({ where: { id: p.id }, data: { raw: { ...((p.raw ?? {}) as Raw), ...(late ? { late: true } : {}), ...(surplus ? { surplus } : {}) } as Prisma.InputJsonValue } });
            if (surplus) flagged = { orderId: p.orderId, surplus };
            // an order the new link (or the shop) had already paid in full is not announced as paid a second time
            if (updated.paymentStatus === 'paid' && (order.paymentStatus !== 'paid' || !surplus)) await this.effects.webhook(tx, 'order.paid', p.orderId, { amountPaid: updated.amountPaid, method: 'card' }, ':paid');
            await this.effects.recomputeClient(tx, order.clientId);
            await this.effects.notify(tx, 'payment_received', { workspaceId: p.workspaceId, key: `payment_received:${p.id}`, roles: ['owner', 'admin'], data: { orderId: p.orderId, paymentId: p.id, amount: p.amount, number: order.number, ...(surplus ? { kind: 'surplus', surplus: formatMoney(surplus) } : {}) } });
            await this.effects.customerText(tx, order, 'paymentReceived', { number: order.number });
          } else {
            await this.settleOrder(tx, p.orderId, ['paymentLink']);
            await this.effects.notify(tx, 'payment_failed', { workspaceId: p.workspaceId, key: `payment_failed:${p.id}`, roles: ['owner', 'admin'], data: { orderId: p.orderId, paymentId: p.id, reason: status, number: order.number } });
            await this.effects.webhookData(tx, 'payment.failed', p.id, p.workspaceId, { orderId: p.orderId, paymentId: p.id, reason: status });
            await this.effects.customerText(tx, order, 'paymentFailed', { number: order.number });
          }
        },
        { timeout: 20_000 },
      ),
    );
    const told = flagged as { orderId: string; surplus: number } | null;
    if (told) {
      this.log.warn({ orderPaymentId: p.id, orderId: told.orderId, amount: p.amount, surplus: told.surplus, late, source }, 'order link paid above what the order owed: flagged for refund');
      await this.audit.write({ workspaceId: p.workspaceId, actorType: 'system', action: 'order.payment_surplus', entity: 'Order', entityId: told.orderId, after: { paymentId: p.id, amount: p.amount, surplus: told.surplus, late, source } });
    }
    return true;
  }

  /**
   * Links past their 15 min: verified once, then expired (part of `sched-payment-reconcile`). A gateway whose checkouts never
   * expire (Slick-Pay) closes the checkout at the same time (`expire`); a link of the previous gateway just expires.
   */
  async reconcile(now = new Date()) {
    const rows = await TenantContext.runSystem(() => prisma.orderPayment.findMany({ where: { status: 'pending', providerRef: { not: null }, expiresAt: { lt: now } }, take: 200 }));
    let n = 0;
    for (const p of rows) {
      let status: CheckoutStatus = 'expired';
      let amount = p.amount;
      let method: 'cib' | 'edahabia' | null = null;
      if (p.provider === this.gateway.provider) {
        try {
          const v: CheckoutVerified = this.gateway.expire ? await this.gateway.expire(p.providerRef!) : await this.gateway.verify(p.providerRef!);
          if (v.status !== 'pending') ({ status, amount, method } = v);
          if (status === 'pending') status = 'expired';
        } catch (e) {
          if (!(e instanceof PaymentProviderError)) throw e;
          continue;
        }
      }
      await this.onCheckout(p.providerRef!, { status, amount, method, raw: null }, 'reconcile');
      n++;
    }
    return n;
  }

  /**
   * `payments/order-link-close`: a link replaced by a newer one is closed at the gateway (Slick-Pay invoices never expire).
   * Paid in the meantime ⇒ recorded like any late payment of a closed link (`onCheckout`, workflow test 20/12 BIL-038).
   */
  async closeReplaced(paymentId: string) {
    if (!this.gateway.expire) return;
    const p = await TenantContext.runSystem(() => prisma.orderPayment.findUnique({ where: { id: paymentId } }));
    if (!p?.providerRef || p.provider !== this.gateway.provider || p.status === 'paid') return;
    const v = await this.gateway.expire(p.providerRef); // PaymentProviderError ⇒ the job is retried
    if (v.status === 'paid') await this.onCheckout(p.providerRef, { status: 'paid', amount: v.amount, method: v.method, raw: null }, 'reconcile');
  }

  /** `POST /orders/:id/refunds { amount, reason, method? }` → the order detail. */
  async refund(orderId: string, input: { amount: number; reason: string; method?: PaymentMethod }, locale: string) {
    const t = TenantContext.get();
    const actor = this.orders.actor();
    let refundId = '';
    await this.orders.inTx(async (tx) => {
      const o = await this.orders.lock(tx, orderId);
      // UX-060: nothing paid ⇒ ORDER_NOTHING_TO_REFUND, already refunded ⇒ ORDER_ALREADY_REFUNDED (not « commande clôturée »)
      const refused = refundRefusal(o);
      if (refused) throw new AppException(refused.code);
      if (input.amount > o.amountPaid) throw new AppException('VALIDATION_ERROR', { max: o.amountPaid }, { amount: 'validation.range' });
      const entry = await this.effects.addPayment(tx, o, { amount: -input.amount, method: input.method ?? o.paymentMethod, reference: 'refund', note: input.reason, description: storedText('stored.cash.orderRefund', { number: o.number }) }, actor);
      refundId = entry?.id ?? '';
      const paid = await this.effects.recomputePaid(tx, o);
      const updated = await tx.order.update({ where: { id: orderId }, data: { amountPaid: paid.amountPaid, paymentStatus: 'refunded', version: { increment: 1 } } });
      await tx.orderStatusHistory.create({ data: { orderId, field: 'paymentStatus', from: o.paymentStatus, to: 'refunded', actorType: actor.type, actorId: actor.id } });
      const link = await tx.orderPayment.findFirst({ where: { orderId, status: 'paid' }, orderBy: { paidAt: 'desc' } });
      if (link) await tx.orderPayment.update({ where: { id: link.id }, data: { status: 'refunded', refundedAt: new Date(), refundReason: input.reason } });
      await this.effects.recomputeClient(tx, o.clientId);
      await this.effects.emitUpdated(tx, updated, ['amountPaid', 'paymentStatus']);
      await this.effects.sheets(tx, updated);
    }, locale);
    await this.audit.write({ workspaceId: t.workspaceId, actorType: 'user', actorId: t.userId ?? null, actorRole: t.role ?? null, action: 'order.refund', entity: 'Order', entityId: orderId, after: { amount: input.amount, reason: input.reason, refundId } });
    return this.orders.get(orderId, locale);
  }

  // --- AI tool `create_payment_link` (04-ai-pipeline §4.2) -------------------------------------------------------------------
  /** Offered when the workspace switched online payment on (and the `online_payment` flag allows it). */
  async enabledFor(workspaceId: string) {
    const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { onlinePaymentEnabled: true } });
    return !!ws?.onlinePaymentEnabled;
  }

  /** The tool: this customer's order only; an open link is reused; created synchronously (we are in the worker). */
  async forAi(ctx: { workspaceId: string; clientId: string | null; dryRun: boolean }, orderRef: string): Promise<Record<string, unknown>> {
    if (!(await this.enabledFor(ctx.workspaceId))) return { ok: false, error: { code: 'ONLINE_PAYMENT_DISABLED' }, paymentOptions: ['cod'] };
    if (!ctx.clientId) return { ok: false, error: { code: 'ORDER_NOT_FOUND' } };
    const isId = /^[0-9a-f-]{36}$/i.test(orderRef);
    const order = await prisma.order.findFirst({ where: { clientId: ctx.clientId, ...(isId ? { id: orderRef } : { number: { equals: orderRef, mode: 'insensitive' } }) } });
    if (!order) return { ok: false, error: { code: 'ORDER_NOT_FOUND' } };
    if (ctx.dryRun) return { ok: true, simulated: true, url: 'https://devapi.slick-pay.com/simulated-payment', amount: order.total - order.amountPaid, minutes: PAYMENT_LINK_MINUTES };
    const open = await prisma.orderPayment.findFirst({ where: { orderId: order.id, status: 'pending', checkoutUrl: { not: null }, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });
    if (open) return { ok: true, orderNumber: order.number, url: open.checkoutUrl, amount: open.amount, expiresAt: aiDateTime(open.expiresAt!), minutes: PAYMENT_LINK_MINUTES };
    let p: OrderPayment;
    try {
      p = await prisma.$transaction(async (db) => (await this.open(db as Tx, order.id, { send: false, source: 'ai', createdBy: null })).payment);
    } catch (e) {
      // the AI tool keeps its one answer for « no link possible on this order » (04-ai-pipeline §4.2)
      if (e instanceof AppException && ['ORDER_PAYMENT_LOCKED', 'ORDER_ALREADY_PAID', 'ORDER_ALREADY_REFUNDED'].includes(e.code)) return { ok: false, error: { code: 'ORDER_PAYMENT_LOCKED' }, orderNumber: order.number };
      throw e;
    }
    try {
      // the payment page is the customer's: shop language, not the member's screen language (07 §4 Language source)
      const created = await this.checkout(p, order, TenantContext.get().locale);
      await prisma.orderPayment.update({ where: { id: p.id }, data: { checkoutUrl: created.url, providerRef: created.checkoutId, expiresAt: created.expiresAt } });
      await prisma.$transaction(async (db) => {
        const o = await (db as Tx).order.update({ where: { id: order.id }, data: { version: { increment: 1 } } });
        await this.effects.emitUpdated(db as Tx, o, ['paymentLink']);
      });
      return { ok: true, orderNumber: order.number, url: created.url, amount: p.amount, expiresAt: aiDateTime(created.expiresAt), minutes: PAYMENT_LINK_MINUTES };
    } catch (e) {
      await prisma.$transaction(async (db) => {
        await (db as Tx).orderPayment.update({ where: { id: p.id }, data: { status: 'failed' } });
        await this.settleOrder(db as Tx, order.id, ['paymentLink']);
      });
      return { ok: false, error: { code: 'PAYMENT_LINK_UNAVAILABLE' }, paymentOptions: ['cod'], detail: e instanceof Error ? e.message : 'error' };
    }
  }
}
