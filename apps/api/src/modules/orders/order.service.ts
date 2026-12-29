// ORD-01 / ORD-02 / ORD-05 / ORD-06 / ORD-08 / ORD-10 — orders: numbering (`CMD-1001…`, legacy kept), manual / API /
// AI creation with the shared validation and the CLI-02 client rule, list + KPIs + export, order page, PATCH with
// optimistic `version`, delete with rollback, duplicate. Status changes, calls, payments… live in OrderWorkflowService.
// Side effects (stock, cash, aggregates, outbox) only through OrderEffects (04 §3).
import { formatSlipAmount } from './print/order-slip.pdf';
import { Injectable, OnModuleInit } from '@nestjs/common';
import { AI_ORDER_DUPLICATE_WINDOW_MIN, communeDisplayName, communeNameOf, confirmationShown, parcelStatusKey, formatMessage, formatMoney, getMessages, isAppLocale, isReliableClient, isWilayaSeat, ORDER_READ_ONLY_STATUSES, orderRiskPill, storedText, type CreateOrderInput, type OrderDraft, type OrderListItemView, type OrdersExportQuery, type OrdersQuery, type OrderView, type UpdateOrderInput } from '@djaber/shared';
import { prisma, TenantContext, type Order, type Prisma, type Tx } from '@djaber/db';
import { AuditService } from '../../core/audit/audit.service';
import { ConfigService } from '../../core/config/config.service';
import { CounterService } from '../../core/counter/counter.service';
import { QueueOutbox } from '../../core/queue/queue.outbox';
import { RedisService } from '../../core/redis/redis.provider';
import { AppException, conflict, forbidden, notFound } from '../../core/errors/app.exception';
import { page, type Page } from '../../core/http/pagination';
import { memberRefusal } from '../../core/rbac/member-can';
import { algiersDay, algiersTime } from '../../core/time/algiers';
import { customerBlockedResult, type CreateOrderRequest, type OrderToolContext, type ToolResult } from '../ai/tools/order-tools';
import { fold } from '../ai/tools/wilaya-aliases';
import { holdsStock, reservedQuantities } from '../catalog/stock.service';
import { ClientService } from '../clients/client.service';
import { cheapestApplies, cheapestCourier, loadChoiceData } from '../delivery/courier-choice';
import { feeExplanation, FeeService, quoteFee } from '../delivery/fee.service';
import { GeoService } from '../delivery/geo.service';
import { stopdeskLabels, stopdeskText } from '../delivery/stopdesk-names';
import { syncAvailability } from '../delivery/sync-cooldown';
import { returnStockOf } from '../delivery/return-stock';
import { exportDateTime, exportLabel } from '../jobs/export-cells';
import { ExportService } from '../jobs/export.service';
import { contextOf, type ConversationContext } from '../messaging/messaging.presenter';
import { SafetyService } from '../messaging/safety.service';
import { shopOptionsOf } from '../workspace/shop-options';
import { queueAutoSend } from './auto-send';
import { OrderEffects, type Actor } from './order-effects.service';
import { checkOrderedAt, checkPaymentPatch, isTerminal, itemsChange, itemsHistoryText, orderTotals, remainingOf, type Refusal, type StockLine } from './order-rules';
import { ACTIVE_SHIPMENT, hasDeliveryAddress, ORDER_DETAIL_INCLUDE, ORDER_LIST_INCLUDE, parseAddressSnapshot, presentOrder, presentOrderListItem, type PresentCtx } from './order.presenter';
import { orderOrderBy, orderStats, orderWhere, type OrderFilters } from './order.query';

const MIN = 60_000;
export const refuse = (r: Refusal) => new AppException(r.code, r.params ?? {}, r.fields ?? {});
/** Thrown inside a transaction when the row moved on; turned into 409 CONFLICT with `details.current` outside it. */
export class StaleVersion extends Error {
  constructor(readonly orderId: string) {
    super('stale order version');
  }
}
type LockedOrder = Prisma.OrderGetPayload<{ include: { items: true; shipments: true } }>;
type Line = { productId: string; variantId: string | null; productName: string; variantName: string | null; sku: string | null; unitPrice: number; costPrice: number | null; quantity: number; discount: number; trackStock: boolean };

@Injectable()
export class OrderService implements OnModuleInit {
  constructor(
    readonly effects: OrderEffects,
    private readonly counter: CounterService,
    readonly fees: FeeService,
    readonly geo: GeoService,
    readonly clients: ClientService,
    readonly safety: SafetyService,
    private readonly exports: ExportService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    private readonly redis: RedisService,
    private readonly queueOutbox: QueueOutbox,
  ) {}

  onModuleInit() {
    this.exports.registerSource('orders', (filters, ctx) => this.exportTable(filters as OrdersExportQuery, ctx.locale));
  }

  // --- context helpers ------------------------------------------------------------------------------------------------
  actor(): Actor {
    const t = TenantContext.get();
    if (t.storeConnectionId) return { type: 'api', id: t.storeConnectionId };
    return t.apiKeyId ? { type: 'api', id: null } : { type: 'user', id: t.userId ?? null };
  }

  async presentCtx(locale: string): Promise<PresentCtx> {
    const [index, couriers, ws] = await Promise.all([this.safety.index(), prisma.courierAccount.count({ where: { isActive: true } }), prisma.workspace.findUnique({ where: { id: TenantContext.workspaceId() }, select: { onlinePaymentEnabled: true } })]);
    return {
      onlinePayment: !!ws?.onlinePaymentEnabled,
      locale: locale === 'ar' || locale === 'en' ? locale : 'fr',
      blocked: (clientId, phone) => index.has({ clientId, channelId: '', externalSenderId: '' }, phone),
      hasCourier: couriers > 0,
      publicWebUrl: this.config.get('PUBLIC_WEB_URL'),
    };
  }

  /** Row-locks the order (`SELECT … FOR UPDATE`) and returns it with its items and shipments. 404 across workspaces. */
  async lock(tx: Tx, id: string): Promise<LockedOrder> {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Order" WHERE "id" = ${id}::uuid AND "workspaceId" = ${TenantContext.workspaceId()}::uuid FOR UPDATE`;
    if (!rows.length) throw notFound();
    return tx.order.findUniqueOrThrow({ where: { id }, include: { items: { orderBy: { id: 'asc' } }, shipments: { orderBy: { createdAt: 'desc' } } } });
  }

  activeShipment(o: { shipments: { provider: string; status: string; id: string }[] }) {
    return o.shipments.find((s) => (ACTIVE_SHIPMENT as readonly string[]).includes(s.status)) ?? null;
  }

  /** 409 CONFLICT `{ changedBy, changedAt, current }` (api-contract §1.8, merge-by-section dialog). */
  async conflictOf(id: string, locale = 'fr') {
    const [current, last] = await Promise.all([this.get(id, locale), prisma.orderStatusHistory.findFirst({ where: { orderId: id }, orderBy: { at: 'desc' } })]);
    let changedBy: string | null = null;
    if (last?.actorType === 'user' && last.actorId) {
      const u = await prisma.user.findUnique({ where: { id: last.actorId }, select: { firstName: true, lastName: true } });
      changedBy = u ? `${u.firstName} ${u.lastName}`.trim() : null;
    }
    return conflict({ changedBy, changedAt: current.updatedAt, current });
  }

  /** Runs `fn` in a transaction; a StaleVersion becomes the 409 CONFLICT with the current order. */
  async inTx<T>(fn: (tx: Tx) => Promise<T>, locale = 'fr'): Promise<T> {
    try {
      return await prisma.$transaction((db) => fn(db as Tx), { timeout: 20_000 });
    } catch (e) {
      if (e instanceof StaleVersion) throw await this.conflictOf(e.orderId, locale);
      throw e;
    }
  }

  // --- reads ------------------------------------------------------------------------------------------------------------
  async list(q: OrdersQuery, locale: string): Promise<Page<OrderListItemView>> {
    const { page: p, pageSize, sort, view: _view, ...filters } = q;
    const where = orderWhere(filters);
    const [rows, total, ctx] = await Promise.all([
      prisma.order.findMany({ where, include: ORDER_LIST_INCLUDE, orderBy: orderOrderBy(sort), skip: (p - 1) * pageSize, take: pageSize }),
      prisma.order.count({ where }),
      this.presentCtx(locale),
    ]);
    return page(rows.map((o) => presentOrderListItem(o, ctx)), total, q);
  }

  stats(q: OrderFilters) {
    return orderStats(q);
  }

  async get(id: string, locale = 'fr'): Promise<OrderView> {
    const o = await prisma.order.findFirst({ where: { id }, include: ORDER_DETAIL_INCLUDE });
    if (!o) throw notFound();
    // full-test 15/11 ORDERS-03: the members named by « Assignation » lines too (the history showed their UUID)
    const assigned = o.history.filter((h) => h.field === 'assigneeId').flatMap((h) => [h.from, h.to]).filter((x): x is string => !!x && /^[0-9a-f-]{36}$/.test(x));
    const userIds = [...new Set([...o.history.filter((h) => h.actorType === 'user' && h.actorId).map((h) => h.actorId!), ...assigned])];
    const agentIds = [...new Set(o.history.filter((h) => h.actorType === 'ai' && h.actorId).map((h) => h.actorId!))];
    const storeIds = [...new Set(o.history.filter((h) => h.actorType === 'api' && h.actorId).map((h) => h.actorId!))];
    const [payments, users, agents, stores, ctx, rule, ws, held] = await Promise.all([
      prisma.paymentEntry.findMany({ where: { sourceType: 'order', sourceId: id }, orderBy: [{ paidAt: 'desc' }, { id: 'desc' }], include: { createdBy: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } }, cashTransaction: { select: { category: true, method: true, description: true } } } }),
      userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } }) : [],
      agentIds.length ? prisma.agent.findMany({ where: { id: { in: agentIds } }, select: { id: true, name: true } }) : [],
      // CDC §8.4: a change made by a connected shop / ERP carries its name
      storeIds.length ? prisma.storeConnection.findMany({ where: { id: { in: storeIds } }, select: { id: true, name: true } }) : [],
      this.presentCtx(locale),
      o.wilayaId ? prisma.deliveryFeeRule.findFirst({ where: { wilayaId: o.wilayaId } }) : null,
      prisma.workspace.findUniqueOrThrow({ where: { id: o.workspaceId }, select: { freeDeliveryThreshold: true } }),
      o.status === 'new' ? reservedQuantities(prisma, o.items.filter((i) => holdsStock(i.product)).map((i) => i.product.id), [o.id]) : undefined, // ORD-004: nothing is held on a product sold out of stock
    ]);
    const actorNames = new Map<string, string>([...users.map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()] as [string, string]), ...[...agents, ...stores].map((a) => [a.id, a.name] as [string, string])]);
    let explanation = '';
    if (o.wilayaId) {
      // journey J08-2: the threshold is read on the subtotal after the discount, as the create / items paths and the order
      // form do — the gross subtotal labelled an untouched fee « MODIFIÉ » (an Admin override) on a discounted order
      const base = o.subtotal - o.discount;
      const grid = quoteFee(rule, { wilayaId: o.wilayaId, isStopdesk: o.isStopdesk, subtotal: base, threshold: ws.freeDeliveryThreshold });
      const q = grid.fee === o.deliveryFee || !grid.wilayaServed ? grid : quoteFee(rule, { wilayaId: o.wilayaId, isStopdesk: o.isStopdesk, subtotal: base, threshold: ws.freeDeliveryThreshold, override: o.deliveryFee });
      explanation = feeExplanation(q, o.wilaya ?? null, ctx.locale);
    }
    // the « Actualiser » wait of the order's parcels (UX-056 leftovers: same countdown as the tracking panel and the list)
    const [desks, historyText, waits, returnStock] = await Promise.all([stopdeskLabels([o.isStopdesk ? o.stopdeskId : null]), this.addressHistory(o.history, ctx.locale), syncAvailability(this.redis, o.shipments.map((s) => s.id)), returnStockOf(o)]);
    ctx.syncAvailableAt = (shipmentId) => waits.get(shipmentId) ?? null;
    // full-test 15/11 ORDERS-03: a member's name for « Assignation ». Journey J05r-5: a « Rappel » line keeps its ISO instant
    // (the clients format it in the viewer's language — a server-formatted « 18 نوفمبر، 02:38 م » crashed the Arabic page);
    // no history value is ever a localized date
    const readable = (v: string | null) => (v ? (actorNames.get(v) ?? v) : v);
    for (const h of o.history) if (h.field === 'assigneeId' && !historyText.has(h.id)) historyText.set(h.id, { from: readable(h.from), to: readable(h.to) });
    // journey J05v-3: a removed line reads « Foulard (retiré) », not « Foulard ×0 »
    const m = getMessages(isAppLocale(ctx.locale) ? ctx.locale : 'fr');
    const lineWord = (side: 'from' | 'to', name: string) => formatMessage(m[side === 'to' ? 'orders.history.itemRemoved' : 'orders.history.itemAdded'] ?? '{name}', { name });
    for (const h of o.history) if (h.field === 'items') historyText.set(h.id, { from: itemsHistoryText(h.from, 'from', lineWord), to: itemsHistoryText(h.to, 'to', lineWord) });
    const stopdeskName = o.isStopdesk && o.stopdeskId ? stopdeskText(desks.get(o.stopdeskId)) : null;
    return presentOrder(o, { payments, actorNames, feeExplanation: explanation, stopdeskName, historyText, held, returnStock }, ctx);
  }

  /**
   * UX-046 (10/11): « Adresse » history rows read « Sétif · El Eulma · point relais Yalidine El Eulma → … » in the
   * request's language (wilaya / commune names of that language), instead of the raw wilaya ids (« 19 → 19 »).
   */
  private async addressHistory(rows: { id: string; field: string; from: string | null; to: string | null }[], locale: string) {
    const out = new Map<string, { from: string | null; to: string | null }>();
    const parsed = rows.filter((h) => h.field === 'address').map((h) => ({ id: h.id, from: parseAddressSnapshot(h.from), to: parseAddressSnapshot(h.to) }));
    if (!parsed.length) return out;
    const all = parsed.flatMap((p) => [p.from, p.to]).filter((x): x is NonNullable<typeof x> => !!x);
    const ids = <T>(f: (a: (typeof all)[number]) => T | null) => [...new Set(all.map(f).filter((x): x is T => x !== null))];
    const [wilayas, communes, desks] = await Promise.all([
      prisma.wilaya.findMany({ where: { id: { in: ids((a) => a.wilayaId) } }, select: { id: true, nameFr: true, nameAr: true } }),
      prisma.commune.findMany({ where: { id: { in: ids((a) => a.communeId) } }, select: { id: true, nameFr: true, nameAr: true } }),
      stopdeskLabels(all.map((a) => (a.isStopdesk ? a.stopdeskId : null))),
    ]);
    const name = (x: { nameFr: string; nameAr: string } | undefined) => (x ? (locale === 'ar' ? x.nameAr || x.nameFr : x.nameFr) : null);
    const w = new Map(wilayas.map((x) => [x.id, x]));
    const c = new Map(communes.map((x) => [x.id, x]));
    // journey 16/11 J05-17: the stop-desk word of the screens (common.stopdesk)
    // Houssem 25/11 (UX-059 retest): the English history read « Sétif · stopdesk » — the screens write « stop-desk » in English too
    const relay = locale === 'ar' ? 'المكتب' : locale === 'en' ? 'office' : 'bureau';
    const text = (a: (typeof all)[number] | null) => {
      if (!a) return null;
      const where = a.isStopdesk ? [relay, a.stopdeskId ? (desks.get(a.stopdeskId)?.name ?? null) : null].filter(Boolean).join(' ') : a.address;
      const wilaya = a.wilayaId !== null ? w.get(a.wilayaId) : undefined;
      const wName = name(wilaya) ?? (a.wilayaId !== null ? String(a.wilayaId) : null);
      // journey J05v-3: the commune's display form, written once when it is the wilaya's seat (« Sétif · Setif »)
      const commune = communeDisplayName(a.communeText ?? name(a.communeId !== null ? c.get(a.communeId) : undefined), wilaya);
      return [wName, isWilayaSeat(commune, wName) ? null : commune, where].filter(Boolean).join(' · ') || null;
    };
    for (const p of parsed) out.set(p.id, { from: text(p.from), to: text(p.to) });
    return out;
  }

  async history(id: string, locale: string) {
    return (await this.get(id, locale)).history;
  }

  // --- lines & money ----------------------------------------------------------------------------------------------------
  /** Catalogue lines with snapshots (04 §4 "prices snapshotted on lines"); 422 VARIANT_REQUIRED on a variant product without variant. */
  /**
   * `priceLock` (a member without `orders.money`, full-test 15/11 ROLES-01: an operator sold a 2 500 DA product at 1 DA): a
   * line price must be the catalogue price, or the price that line already had in this order (an Admin set it) — else 403.
   * Row 106: a line taken before the product had variants keeps its price when its variant is chosen.
   */
  async resolveLines(tx: Tx, items: CreateOrderInput['items'], priceLock?: { kept: Map<string, Set<number>> }): Promise<Line[]> {
    const ids = [...new Set(items.map((i) => i.productId))];
    const products = await tx.product.findMany({ where: { id: { in: ids }, deletedAt: null }, include: { variants: { where: { deletedAt: null } } } });
    const by = new Map(products.map((p) => [p.id, p]));
    return items.map((i, n) => {
      const p = by.get(i.productId);
      if (!p) throw new AppException('VALIDATION_ERROR', {}, { [`items.${n}.productId`]: 'validation.invalid' });
      if (p.hasVariants && !i.variantId) throw new AppException('VARIANT_REQUIRED', {}, { [`items.${n}.variantId`]: 'validation.required' });
      const v = i.variantId ? p.variants.find((x) => x.id === i.variantId) : null;
      if (i.variantId && !v) throw new AppException('VARIANT_NOT_FOUND', {}, { [`items.${n}.variantId`]: 'validation.invalid' });
      const catalogue = v?.price ?? p.price;
      if (priceLock && i.unitPrice !== undefined && i.unitPrice !== catalogue && !priceLock.kept.get(`${p.id}:${v?.id ?? ''}`)?.has(i.unitPrice) && !(v && priceLock.kept.get(`${p.id}:`)?.has(i.unitPrice))) throw forbidden();
      return {
        productId: p.id,
        variantId: v?.id ?? null,
        productName: p.name,
        variantName: v?.name ?? null,
        sku: v?.sku ?? p.sku,
        unitPrice: i.unitPrice ?? v?.price ?? p.price,
        costPrice: v?.costPrice ?? p.costPrice ?? null,
        quantity: i.quantity,
        discount: i.discount ?? 0,
        trackStock: p.trackStock,
      };
    });
  }

  stockLines(lines: { productId: string; variantId: string | null; quantity: number; trackStock: boolean }[]): StockLine[] {
    return lines.map((l) => ({ productId: l.productId, variantId: l.variantId, quantity: l.quantity, trackStock: l.trackStock }));
  }

  async itemLines(tx: Tx, orderId: string): Promise<StockLine[]> {
    const items = await tx.orderItem.findMany({ where: { orderId }, include: { product: { select: { trackStock: true } } } });
    return items.map((i) => ({ productId: i.productId, variantId: i.variantId, quantity: i.quantity, trackStock: i.product.trackStock }));
  }

  // --- create (manual / mobile / API) -----------------------------------------------------------------------------------
  /** `POST /orders` (Idempotency-Key required). */
  async create(input: CreateOrderInput, locale: string, source: 'manual' | 'mobile' | 'api' | 'import' = 'manual', o: { importJobId?: string; noDelivery?: boolean } = {}): Promise<OrderView> {
    const t = TenantContext.get();
    const actor = this.actor();
    const orderedAt = input.orderedAt ? new Date(input.orderedAt) : new Date();
    const r = checkOrderedAt(orderedAt);
    if (r) throw refuse(r);
    const money = !memberRefusal('orders.money') || !!t.apiKeyId;
    // 04 §4: fee / discount overrides are Admin+ (`orders.money`)
    if (!money && (input.delivery?.deliveryFee !== undefined || (input.discount ?? 0) > 0 || input.items.some((i) => (i.discount ?? 0) > 0))) throw forbidden();
    if (input.status === 'confirmed' && !input.delivery) throw new AppException('ORDER_ADDRESS_REQUIRED');
    const priceLock = money ? undefined : { kept: new Map<string, Set<number>>() };

    const id = await this.inTx(async (tx) => {
      const conversation = input.conversationId ? await tx.conversation.findFirst({ where: { id: input.conversationId, deletedAt: null } }) : null;
      if (input.conversationId && !conversation) throw new AppException('VALIDATION_ERROR', {}, { conversationId: 'validation.invalid' });
      if (input.assigneeId && !(await tx.membership.findFirst({ where: { workspaceId: t.workspaceId, userId: input.assigneeId } }))) throw new AppException('VALIDATION_ERROR', {}, { assigneeId: 'validation.invalid' });
      const { client, created } = await this.clients.resolveForOrder(tx, input.client, { source: source === 'api' ? 'api' : source === 'import' ? 'import' : 'manual', conversationClientId: conversation?.clientId });
      // 04 §13: a blocked customer needs the explicit confirmation of the warning
      const index = await this.safety.index(tx);
      if (!input.confirm && (index.has({ clientId: client.id, channelId: conversation?.channelId ?? '', externalSenderId: conversation?.externalSenderId ?? '' }, client.phone))) {
        throw new AppException('CUSTOMER_BLOCKED', { clientName: client.name });
      }
      const lines = await this.resolveLines(tx, input.items, priceLock);
      // an order that is not delivered holds services only (UX-082 / row 102); a product tracked since the preview needs an address
      if (o.noDelivery && lines.some((l) => l.trackStock)) throw new AppException('ORDER_ADDRESS_REQUIRED');
      const d = input.delivery ?? null;
      if (d) await this.geo.checkAddress(d, tx, 'delivery.communeId');
      const { subtotal } = orderTotals(lines, { deliveryFee: 0 });
      let deliveryFee = 0;
      if (d) {
        const q = await this.fees.quote({ wilayaId: d.wilayaId, isStopdesk: d.isStopdesk, subtotal: subtotal - (input.discount ?? 0), override: d.deliveryFee ?? null }, tx);
        if (!q.wilayaServed || q.reason === 'stopdesk_unavailable') throw new AppException('WILAYA_NOT_SERVED', {}, { 'delivery.wilayaId': 'validation.wilaya' });
        deliveryFee = q.fee;
      }
      const totals = orderTotals(lines, { discount: input.discount ?? 0, deliveryFee });
      if (totals.total < 0) throw new AppException('VALIDATION_ERROR', {}, { discount: 'validation.range' });
      if ((input.amountPaid ?? 0) > totals.total) throw new AppException('VALIDATION_ERROR', {}, { amountPaid: 'validation.range' });
      const address = { wilayaId: d?.wilayaId ?? null, communeId: d?.communeId ?? null, communeText: d?.communeText ?? null, address: d?.address ?? null, isStopdesk: d?.isStopdesk ?? false, stopdeskId: d?.stopdeskId ?? null };
      if (input.status === 'confirmed' && !hasDeliveryAddress(address)) throw new AppException('ORDER_ADDRESS_REQUIRED');
      const phone = 'id' in input.client ? (client.phone ?? '') : input.client.phone;
      const number = await this.counter.next(tx, 'order');
      const order = await tx.order.create({
        data: {
          workspaceId: t.workspaceId,
          number,
          clientId: client.id,
          conversationId: conversation?.id ?? null,
          channelId: conversation?.channelId ?? null,
          source,
          importJobId: o.importJobId ?? null,
          createdById: source === 'api' ? null : (t.userId ?? null),
          apiKeyId: t.apiKeyId ?? null,
          assigneeId: input.assigneeId ?? null,
          status: input.status,
          confirmationStatus: input.status === 'confirmed' ? 'confirmed' : 'pending',
          confirmedAt: input.status === 'confirmed' ? new Date() : null,
          paymentMethod: input.paymentMethod,
          clientName: 'id' in input.client ? client.name : input.client.name,
          clientPhone: phone,
          clientPhone2: 'id' in input.client ? client.phone2 : (input.client.phone2 ?? null),
          ...address,
          noDelivery: !!o.noDelivery && !d,
          subtotal: totals.subtotal,
          discount: input.discount ?? 0,
          deliveryFee,
          total: totals.total,
          riskLevel: client.riskLevel,
          notes: input.notes ?? null,
          orderedAt,
          items: { create: lines.map((l, i) => ({ productId: l.productId, variantId: l.variantId, productName: l.productName, variantName: l.variantName, sku: l.sku, unitPrice: l.unitPrice, costPrice: l.costPrice, quantity: l.quantity, discount: l.discount, total: totals.lineTotals[i]! })) },
        },
      });
      await this.afterCreate(tx, order, lines, actor, { amountPaid: input.amountPaid ?? 0, clientCreated: created });
      // shop option `autoSendScope = all_confirmed` (04 §1.5): with « Envoi automatique » on, an order created directly
      // « Confirmée » goes to the default courier like one confirmed with « Confirmer » (same job, same guards, same reason
      // in its history when it cannot be sent). Default `confirm_action`: nothing is queued here
      await queueAutoSend(tx, this.queueOutbox, order, null, actor.type === 'user' ? actor.id : null);
      return order.id;
    }, locale);
    return this.get(id, locale);
  }

  /** Effects common to every creation path (04 §3 "Order created"). */
  private async afterCreate(tx: Tx, order: Order, lines: StockLine[], actor: Actor, o: { amountPaid: number; clientCreated: boolean; releasing?: string[] }) {
    await this.effects.holdStock(tx, order, lines, actor.type === 'user' ? actor.id : null, o.releasing ?? []);
    let current = order;
    if (o.amountPaid > 0) {
      await this.effects.addPayment(tx, order, { amount: o.amountPaid, method: order.paymentMethod, description: storedText('stored.cash.orderDeposit', { number: order.number }) }, actor);
      const paid = await this.effects.recomputePaid(tx, order);
      current = await tx.order.update({ where: { id: order.id }, data: paid });
    }
    await tx.orderStatusHistory.create({ data: { orderId: order.id, field: 'status', from: null, to: order.status, actorType: actor.type, actorId: actor.id } });
    await this.effects.recomputeClient(tx, order.clientId);
    await this.effects.recoConversions(tx, order);
    await this.effects.unfinished.ordered(tx, order, lines.map((l) => l.productId));
    await this.effects.emitCreated(tx, current);
    await this.effects.webhook(tx, 'order.created', order.id);
    if (current.paymentStatus === 'paid') await this.effects.webhook(tx, 'order.paid', order.id, { amountPaid: current.amountPaid, method: current.paymentMethod }, ':paid');
    await this.effects.sheets(tx, current);
    await this.effects.threadEvent(tx, order, 'order_created', { orderId: order.id, number: order.number, total: order.total });
  }

  // --- create by the AI (ORDER_TOOLS port, 04-ai-pipeline §4.2 create_order) ---------------------------------------------
  /**
   * FL-02 step 7 in one transaction: blocked / risky guards, wrong-number confirmation, duplicate guard (same phone + same
   * items within 10 min ⇒ the existing order), CLI-02 client merge, `CMD-n`, conditional stock decrement (failure rolls
   * everything back), cart closed, `order.ai_created`. Idempotent on `runId:callId` (api-contract §1.7). 0 credits.
   */
  /**
   * 04 §13 block check of an AI order (phone, the phone's client, the conversation's sender / client). Also run by the dry
   * run of the playground and the shared test link (journey J09-14), so a blocked number is refused there like live.
   */
  async aiBlockCheck(ctx: Pick<OrderToolContext, 'conversationId'>, phone: string) {
    const conversation = ctx.conversationId ? await prisma.conversation.findFirst({ where: { id: ctx.conversationId }, include: { channel: { select: { name: true } } } }) : null;
    const owner = await prisma.client.findFirst({ where: { phone, deletedAt: null } });
    const convClient = conversation?.clientId ? await prisma.client.findFirst({ where: { id: conversation.clientId } }) : null;
    const index = await this.safety.index();
    const blocked = !!(index.phones.has(phone) || (owner && index.clientIds.has(owner.id)) || (conversation && index.has(conversation, convClient?.phone)));
    return { blocked, conversation, owner, convClient };
  }

  async createFromAi(ctx: OrderToolContext, req: CreateOrderRequest): Promise<ToolResult> {
    const key = `ai:${ctx.runId}:${ctx.callId}`;
    const stored = await prisma.idempotencyKey.findFirst({ where: { key } });
    if (stored) return stored.responseBody as ToolResult;
    const agent = await prisma.agent.findFirst({ where: { id: ctx.agentId }, select: { id: true, name: true, riskyClientBehavior: true } });
    const { blocked, conversation, owner, convClient } = await this.aiBlockCheck(ctx, req.clientPhone);
    // 04 §13: the AI says the shop cannot take the order and hands off — never "you are blocked"
    if (blocked) return customerBlockedResult();
    // 04 §21: after a "faux numéro" the AI confirms the number with the customer before ordering again
    if (owner && !req.phoneConfirmed && (await prisma.order.count({ where: { clientId: owner.id, cancelReason: 'fake' } })) > 0) {
      return { ok: false, error: { code: 'PHONE_CONFIRMATION_REQUIRED', phone: req.clientPhone, message: 'read the phone number back to the customer, ask them to confirm it, then call create_order again with phoneConfirmed=true' } };
    }
    const risky = (owner ?? convClient)?.riskLevel === 'high';
    if (risky && agent?.riskyClientBehavior === 'handoff') return { ok: false, hint: 'risky_client' };
    // FL-02 F-4 duplicate guard
    const signature = (items: { productId: string; variantId: string | null; quantity: number }[]) => items.map((i) => `${i.productId}:${i.variantId ?? ''}:${i.quantity}`).sort().join('|');
    // Houssem live 23/11 UX-081: the order being replaced is no duplicate of its replacement (same phone and items, another address)
    // QA 09/12 (D5 E1 / E2): CMD-1055, DELIVERED a few minutes after it was placed, made the same product ordered again « CMD-1055 مسجلة
    // من قبل ✅ » with nothing created — only an order still open (not yet shipped) can be the same order taken twice
    const recent = await prisma.order.findMany({ where: { clientPhone: req.clientPhone, status: { in: ['new', 'confirmed', 'preparing'] }, ...(req.replaces ? { id: { not: req.replaces.id } } : {}), orderedAt: { gte: new Date(Date.now() - AI_ORDER_DUPLICATE_WINDOW_MIN * MIN) } }, include: { items: true }, orderBy: { orderedAt: 'desc' } });
    const duplicate = recent.find((o) => signature(o.items) === signature(req.items));
    if (duplicate) return this.toolResult(duplicate, duplicate.items, duplicate.number);

    try {
      const result = await prisma.$transaction(async (db) => {
        const tx = db as Tx;
        const { client, created } = await this.clients.resolveForOrder(tx, { name: req.clientName, phone: req.clientPhone, phone2: req.secondPhone }, { source: 'ai', conversationClientId: conversation?.clientId });
        if (conversation && conversation.clientId !== client.id) await tx.conversation.update({ where: { id: conversation.id }, data: { clientId: client.id, version: { increment: 1 } } });
        const communes = req.communeName && req.wilayaId ? await tx.commune.findMany({ where: { wilayaId: req.wilayaId }, select: { id: true, nameFr: true, nameAr: true } }) : [];
        const wanted = fold(req.communeName ?? '');
        const commune = wanted ? communes.find((c) => fold(c.nameFr) === wanted || fold(c.nameAr) === wanted) : undefined;
        const lines = await this.resolveLines(tx, req.items.map((i) => ({ productId: i.productId, variantId: i.variantId, quantity: i.quantity, unitPrice: i.unitPrice })));
        // R8: the pack price of CDC §6.6.1 is a discount of the order (the team sees and can change it)
        const discount = req.discount ?? 0;
        const totals = orderTotals(lines, { discount, deliveryFee: req.deliveryFee });
        const number = await this.counter.next(tx, 'order');
        // PV-DJABER-03 D6 / D9: the delivery company the customer named, else the cheapest one for a home delivery (information only)
        const preferred = await this.aiPreferredCourier(tx, ctx.workspaceId, req);
        const order = await tx.order.create({
          data: {
            workspaceId: ctx.workspaceId,
            number,
            clientId: client.id,
            conversationId: conversation?.id ?? null,
            channelId: ctx.channelId ?? conversation?.channelId ?? null,
            ...preferred,
            source: 'ai',
            agentId: ctx.agentId,
            status: 'new',
            paymentMethod: 'cash',
            clientName: req.clientName,
            clientPhone: req.clientPhone,
            clientPhone2: req.secondPhone,
            // UX-082: an order of services is not delivered (wilayaId 0 from the AI tool)
            wilayaId: req.wilayaId || null,
            noDelivery: !req.wilayaId,
            communeId: commune?.id ?? null,
            communeText: commune ? null : req.communeName,
            address: req.address,
            isStopdesk: req.isStopdesk,
            stopdeskId: req.stopdeskId,
            subtotal: totals.subtotal,
            discount,
            deliveryFee: req.deliveryFee,
            total: totals.total,
            riskLevel: client.riskLevel,
            notes: req.notes,
            items: { create: lines.map((l, i) => ({ productId: l.productId, variantId: l.variantId, productName: l.productName, variantName: l.variantName, sku: l.sku, unitPrice: l.unitPrice, costPrice: l.costPrice, quantity: l.quantity, discount: 0, total: totals.lineTotals[i]! })) },
          },
          include: { items: true },
        });
        await this.afterCreate(tx, order, lines, { type: 'ai', id: ctx.agentId, name: agent?.name }, { amountPaid: 0, clientCreated: created, releasing: req.replaces ? [req.replaces.id] : [] });
        // 04 §1.1: the cart of the conversation is closed with the order id (abandon rate = recap shown, no order)
        if (conversation) {
          const fresh = await tx.conversation.findUniqueOrThrow({ where: { id: conversation.id } });
          const c = contextOf(fresh) as ConversationContext & { cart?: { recapShownAt?: string } };
          await tx.conversation.update({ where: { id: conversation.id }, data: { context: { ...c, cart: { items: [], recapShownAt: c.cart?.recapShownAt, orderId: order.id, updatedAt: new Date().toISOString() } } as Prisma.InputJsonValue } });
        }
        await this.effects.notify(tx, 'order_ai_created', {
          workspaceId: ctx.workspaceId,
          key: `order_ai_created:${order.id}`,
          data: { orderId: order.id, number: order.number, total: formatMoney(order.total), amount: order.total, agent: agent?.name ?? '', client: order.clientName, channel: conversation?.channel?.name ?? '', ...(order.riskLevel === 'high' ? { risk: true } : {}) },
        });
        const out = this.toolResult(order, order.items, null);
        await tx.idempotencyKey.create({ data: { workspaceId: ctx.workspaceId, key, actorKey: 'ai', requestHash: `${ctx.runId}:${ctx.callId}`, responseCode: 200, responseBody: out as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 24 * 3600_000) } });
        return out;
      });
      return result;
    } catch (e) {
      // F-1: the whole order is rolled back; the model offers the available quantity or another product
      if (e instanceof AppException && e.code === 'ORDER_INSUFFICIENT_STOCK') {
        const d = (e.details ?? {}) as { productId?: string; available?: number };
        return { ok: false, error: { code: 'ORDER_INSUFFICIENT_STOCK', productId: d.productId, available: d.available ?? e.params.available } };
      }
      if (e instanceof AppException && (e.code === 'VARIANT_REQUIRED' || e.code === 'VARIANT_NOT_FOUND' || e.code === 'VALIDATION_ERROR')) return { ok: false, error: { code: e.code, fields: e.fields } };
      throw e;
    }
  }

  /**
   * PV-DJABER-03 D6 / D9 (owner decision 22/12/2026) — the delivery company recorded with an order the AI takes:
   *   - the one the customer named when the recap asked (`preferredCourierBy = customer`), if that courier account is still active;
   *   - else, for a home delivery under the shop option « ask for a delivery to an office » (`courierQuestion = office`), the cheapest
   *     company for the wilaya from the couriers' own cached prices (`cheapest`) — only when that is certain (`cheapestCourier`);
   *   - else nothing: the team chooses. It never picks the company the parcel is sent with.
   */
  private async aiPreferredCourier(tx: Tx, workspaceId: string, req: CreateOrderRequest): Promise<{ preferredCourierId?: string; preferredCourierBy?: 'customer' | 'cheapest' }> {
    if (!req.wilayaId) return {};
    if (req.preferredCourierId) {
      const named = await tx.courierAccount.findFirst({ where: { id: req.preferredCourierId, isActive: true }, select: { id: true } });
      if (named) return { preferredCourierId: named.id, preferredCourierBy: 'customer' };
    }
    if (!cheapestApplies((await shopOptionsOf(tx, workspaceId)).courierQuestion, req.isStopdesk)) return {};
    const { accounts, rates } = await loadChoiceData(tx, req.wilayaId);
    const cheapest = cheapestCourier(accounts, rates);
    return cheapest ? { preferredCourierId: cheapest.id, preferredCourierBy: 'cheapest' } : {};
  }

  /**
   * PV-DJABER-03 D6: the team records, changes or clears (`null`) the delivery company wished for an order — on the confirmation call
   * or on the order page (`preferredCourierBy = merchant`). Returns the columns to write (null: nothing changes) and writes the
   * history line. A company that is not an active courier account of the shop, or any company for an order that is not delivered ⇒ 422.
   */
  async preferredCourierChange(tx: Tx, o: Pick<Order, 'id' | 'preferredCourierId' | 'noDelivery'>, courierId: string | null | undefined, actor: Actor): Promise<{ preferredCourierId: string | null; preferredCourierBy: 'merchant' | null } | null> {
    if (courierId === undefined || courierId === (o.preferredCourierId ?? null)) return null;
    const after = courierId ? await tx.courierAccount.findFirst({ where: { id: courierId, isActive: true }, select: { displayName: true } }) : null;
    if (courierId && (!after || o.noDelivery)) throw new AppException('VALIDATION_ERROR', {}, { preferredCourierId: 'validation.invalid' });
    const before = o.preferredCourierId ? await tx.courierAccount.findFirst({ where: { id: o.preferredCourierId }, select: { displayName: true } }) : null;
    await tx.orderStatusHistory.create({ data: { orderId: o.id, field: 'preferredCourier', from: before?.displayName ?? null, to: after?.displayName ?? '', actorType: actor.type, actorId: actor.id } });
    return { preferredCourierId: courierId, preferredCourierBy: courierId ? 'merchant' : null };
  }

  private toolResult(o: Pick<Order, 'id' | 'number' | 'subtotal' | 'discount' | 'deliveryFee' | 'total'>, items: { productName: string; variantName: string | null; quantity: number; unitPrice: number }[], duplicateOf: string | null): ToolResult {
    return { ok: true, orderId: o.id, number: o.number, subtotal: o.subtotal, ...(o.discount ? { discount: o.discount } : {}), deliveryFee: o.deliveryFee, total: o.total, items: items.map((i) => ({ name: i.productName, variant: i.variantName, quantity: i.quantity, unitPrice: i.unitPrice })), duplicateOf, paymentOptions: ['cod'] };
  }

  // --- PATCH ------------------------------------------------------------------------------------------------------------
  /** `PATCH /orders/:id { …, version }` — contact, notes, items (stock re-synced), money fields (04 §1.4 rules). */
  async update(id: string, input: UpdateOrderInput, locale: string): Promise<OrderView> {
    const t = TenantContext.get();
    const actor = this.actor();
    const money = !memberRefusal('orders.money') || !!t.apiKeyId;
    if (!money && (input.deliveryFee !== undefined || input.discount !== undefined || input.tax !== undefined || input.items?.some((i) => (i.discount ?? 0) > 0))) throw forbidden();
    if (input.orderedAt) {
      const r = checkOrderedAt(new Date(input.orderedAt));
      if (r) throw refuse(r);
    }
    await this.inTx(async (tx) => {
      const o = await this.lock(tx, id);
      if (o.version !== input.version) throw new StaleVersion(id);
      const readOnly = (ORDER_READ_ONLY_STATUSES as readonly string[]).includes(o.status);
      const touchesMoney = input.amountPaid !== undefined || input.paymentStatus !== undefined || input.paymentMethod !== undefined;
      const onlyNotes = Object.keys(input).every((k) => k === 'version' || k === 'notes');
      if (readOnly && !onlyNotes) throw new AppException(touchesMoney && isTerminal(o.status) ? 'ORDER_PAYMENT_LOCKED' : 'ORDER_TERMINAL');
      const changed: string[] = [];
      const data: Prisma.OrderUncheckedUpdateInput = {};
      for (const k of ['clientName', 'clientPhone', 'clientPhone2', 'notes', 'paymentMethod'] as const) {
        if (input[k] !== undefined && input[k] !== o[k]) {
          (data as Record<string, unknown>)[k] = input[k];
          changed.push(k);
        }
      }
      if (input.orderedAt) {
        data.orderedAt = new Date(input.orderedAt);
        changed.push('orderedAt');
      }
      let subtotal = o.subtotal;
      let lines: Line[] | null = null;
      if (input.items) {
        if (!['new', 'confirmed', 'preparing'].includes(o.status) || o.deliveryStatus !== 'not_sent') throw new AppException('ORDER_INVALID_TRANSITION', { from: o.status, to: o.status });
        const kept = new Map<string, Set<number>>();
        if (!money) for (const it of await tx.orderItem.findMany({ where: { orderId: id }, select: { productId: true, variantId: true, unitPrice: true } })) kept.set(`${it.productId}:${it.variantId ?? ''}`, (kept.get(`${it.productId}:${it.variantId ?? ''}`) ?? new Set()).add(it.unitPrice));
        lines = await this.resolveLines(tx, input.items, money ? undefined : { kept });
        subtotal = orderTotals(lines, { deliveryFee: 0 }).subtotal;
        changed.push('items');
      }
      const discount = input.discount ?? o.discount;
      const tax = input.tax ?? o.tax;
      let deliveryFee = input.deliveryFee ?? o.deliveryFee;
      if (input.deliveryFee === undefined && (lines || input.discount !== undefined) && o.wilayaId) {
        // fee recomputed for the new subtotal unless it was an Admin override (fee ≠ what the grid gave)
        const before = await this.fees.quote({ wilayaId: o.wilayaId, isStopdesk: o.isStopdesk, subtotal: o.subtotal - o.discount }, tx);
        if (before.fee === o.deliveryFee) deliveryFee = (await this.fees.quote({ wilayaId: o.wilayaId, isStopdesk: o.isStopdesk, subtotal: subtotal - discount }, tx)).fee;
      }
      // journey J08r-5: a fee the grid re-quoted for the new subtotal gets its history line too (« Frais de livraison : 0 → 500 »),
      // as the address change does — only the total had one
      if (deliveryFee !== o.deliveryFee) changed.push('deliveryFee');
      if (input.discount !== undefined) changed.push('discount');
      const total = subtotal - discount + tax + deliveryFee;
      if (total < 0) throw new AppException('VALIDATION_ERROR', {}, { discount: 'validation.range' });
      // journey 16/11 J05-5: the new total gets its own history line (« Total : 10 500 DA → 15 000 DA »)
      if (total !== o.total) changed.push('total');
      const payment = checkPaymentPatch({ amountPaid: input.amountPaid, paymentStatus: input.paymentStatus }, total);
      if (payment) throw refuse(payment);
      // full-test 15/11 ROLES-02: money already received is never rewritten by an edit of the lines / discount / fee — the
      // paid amount was clamped to the new total (1 400 DA cash row, « payé 401 DA », no history line, no refund)
      if (input.amountPaid === undefined && total < o.amountPaid) throw new AppException('ORDER_TOTAL_BELOW_PAID', { paid: o.amountPaid });
      Object.assign(data, { subtotal, discount, tax, deliveryFee, total });
      let itemsLine: { from: string; to: string } | null = null;
      if (lines) {
        const totals = orderTotals(lines, { discount, tax, deliveryFee });
        itemsLine = itemsChange(await tx.orderItem.findMany({ where: { orderId: id }, orderBy: { id: 'asc' } }), lines);
        await tx.orderItem.deleteMany({ where: { orderId: id } });
        await tx.orderItem.createMany({ data: lines.map((l, i) => ({ orderId: id, productId: l.productId, variantId: l.variantId, productName: l.productName, variantName: l.variantName, sku: l.sku, unitPrice: l.unitPrice, costPrice: l.costPrice, quantity: l.quantity, discount: l.discount, total: totals.lineTotals[i]! })) });
        await this.effects.holdStock(tx, o, this.stockLines(lines), actor.id);
      }
      // 04 §3 "amount paid changed": the order's automatic rows are replaced by one row for the new amount
      if (input.amountPaid !== undefined && input.amountPaid !== o.amountPaid) {
        await this.effects.clearPayments(tx, id);
        await this.effects.addPayment(tx, o, { amount: input.amountPaid, method: input.paymentMethod ?? o.paymentMethod, description: storedText('stored.cash.orderPayment', { number: o.number }) }, actor);
        changed.push('amountPaid');
      }
      const paid = await this.effects.recomputePaid(tx, { id, total });
      if (paid.amountPaid > total) throw new AppException('VALIDATION_ERROR', {}, { amountPaid: 'validation.range' });
      // PV-DJABER-03 D6: the delivery company wished for the order, set / changed / cleared by the team (its own history line)
      const preferred = await this.preferredCourierChange(tx, o, input.preferredCourierId, actor);
      const updated = await tx.order.update({ where: { id }, data: { ...data, ...paid, ...(preferred ?? {}), version: { increment: 1 } } });
      for (const field of changed) {
        if (field === 'items' && !itemsLine) continue;
        await tx.orderStatusHistory.create({ data: { orderId: id, field, from: field === 'items' ? itemsLine!.from : String((o as Record<string, unknown>)[field] ?? ''), to: field === 'items' ? itemsLine!.to : String((updated as Record<string, unknown>)[field] ?? ''), actorType: actor.type, actorId: actor.id } });
      }
      if (paid.paymentStatus !== o.paymentStatus) {
        await tx.orderStatusHistory.create({ data: { orderId: id, field: 'paymentStatus', from: o.paymentStatus, to: paid.paymentStatus, actorType: actor.type, actorId: actor.id } });
        if (paid.paymentStatus === 'paid') await this.effects.webhook(tx, 'order.paid', id, { amountPaid: paid.amountPaid, method: updated.paymentMethod }, ':paid');
      }
      if (lines || input.amountPaid !== undefined) await this.effects.recomputeClient(tx, o.clientId);
      if (preferred) changed.push('preferredCourier');
      await this.effects.emitUpdated(tx, updated, changed);
      await this.effects.sheets(tx, updated);
    }, locale);
    return this.get(id, locale);
  }

  // --- delete (ORD-08, 04 §9 / §21) -------------------------------------------------------------------------------------
  /** `DELETE /orders/:id` — not delivered, no live courier parcel; rollback first (stock, automatic cash rows only). */
  async remove(id: string, confirmNumber?: string) {
    const actor = this.actor();
    const t = TenantContext.get();
    const snapshot = await this.inTx(async (tx) => {
      const o = await this.lock(tx, id);
      if (confirmNumber !== undefined && confirmNumber !== o.number) throw new AppException('VALIDATION_ERROR', {}, { confirmNumber: 'validation.invalid' });
      if (o.status === 'delivered') throw new AppException('ORDER_DELETE_DELIVERED');
      // 04 §9 « active parcel ⇒ DELIVERY_ORDER_ALREADY_SENT », self-delivery included (journey J05r-6: a parcel handed to the
      // merchant's own delivery person was deleted and its units came back to stock while they were out). The merchant marks
      // it returned first (a shipped order cannot be cancelled), then deletes it
      const active = this.activeShipment(o);
      if (active) throw new AppException('DELIVERY_ORDER_ALREADY_SENT');
      // a returned order already settled its stock (restocked or written off as a loss)
      if (o.status !== 'returned') await this.effects.syncStock(tx, o, [], 'order_cancelled', actor.id);
      await this.effects.removeOrderCash(tx, id);
      await this.effects.recoReverse(tx, id);
      await tx.order.delete({ where: { id } });
      await this.effects.recomputeClient(tx, o.clientId);
      await this.effects.emitDeleted(tx, o);
      return { number: o.number, status: o.status, total: o.total, clientId: o.clientId };
    });
    await this.audit.write({ workspaceId: t.workspaceId, actorType: actor.type === 'api' ? 'api_key' : 'user', actorId: t.userId ?? null, actorRole: t.role ?? null, action: 'order.delete', entity: 'Order', entityId: id, before: snapshot });
    return { id, deleted: true };
  }

  /** `POST /orders/:id/duplicate` → a draft of `POST /orders` (nothing written). */
  async duplicate(id: string): Promise<OrderDraft> {
    const o = await prisma.order.findFirst({ where: { id }, include: { items: { orderBy: { id: 'asc' } } } });
    if (!o) throw notFound();
    return {
      client: { id: o.clientId },
      items: o.items.map((i) => ({ productId: i.productId, variantId: i.variantId, quantity: i.quantity, unitPrice: i.unitPrice, ...(i.discount ? { discount: i.discount } : {}) })),
      delivery: o.wilayaId ? { wilayaId: o.wilayaId, communeId: o.communeId, communeText: o.communeText, isStopdesk: o.isStopdesk, stopdeskId: o.stopdeskId, address: o.address } : null,
      paymentMethod: o.paymentMethod,
      discount: o.discount || undefined,
      notes: o.notes,
      status: 'new',
      conversationId: o.conversationId,
    };
  }

  // --- export (ORD-09, 06 §7 columns) ----------------------------------------------------------------------------------
  private async exportTable(q: OrdersExportQuery, locale: 'fr' | 'ar' | 'en') {
    const { scope, format: _f, columns, includeItems, courierFormat, sort, ...filters } = q;
    const where = scope === 'all' ? {} : orderWhere(filters);
    const rows = await prisma.order.findMany({ where, orderBy: orderOrderBy(sort), take: 100_000, include: { items: { orderBy: { id: 'asc' } }, wilaya: true, commune: true, channel: { select: { name: true } }, shipments: { where: { status: { in: [...ACTIVE_SHIPMENT] } }, take: 1, orderBy: { createdAt: 'desc' } }, client: { select: { riskLevel: true, returnCount: true, phone: true, _count: { select: { orders: { where: { status: 'delivered' } } } } } } } });
    const h = EXPORT_HEADERS[locale] ?? EXPORT_HEADERS.fr;
    type R = (typeof rows)[number] & { line?: (typeof rows)[number]['items'][number] };
    const flat: R[] = includeItems ? rows.flatMap((o) => o.items.map((line) => ({ ...o, line }))) : rows;
    const wilaya = (r: R) => (r.wilaya ? (locale === 'ar' ? r.wilaya.nameAr : r.wilaya.nameFr) : '');
    // journey J05v-3: the commune as the screens show it (« Ain Sebt », the seat « Sétif »); the ZR Express file keeps the
    // stored name — the courier's import matches it
    const commune = (r: R) => communeNameOf(r, locale) ?? '';
    const courierCommune = (r: R) => r.communeText ?? r.commune?.nameFr ?? '';
    if (courierFormat === 'zrexpress') {
      // ZR Express bulk-import layout (one parcel per row, COD = remaining)
      return {
        sheetName: 'ZR Express',
        fileName: `zr-express-${algiersDay()}`,
        rows,
        columns: [
          { header: 'Client', value: (r: R) => r.clientName },
          { header: 'Tel 1', value: (r: R) => r.clientPhone },
          { header: 'Tel 2', value: (r: R) => r.clientPhone2 ?? '' },
          { header: 'Wilaya', value: (r: R) => r.wilaya?.code ?? '' },
          { header: 'Commune', value: (r: R) => courierCommune(r) },
          { header: 'Adresse', value: (r: R) => r.address ?? '' },
          { header: 'Produit', value: (r: R) => r.items.map((i) => `${i.productName}${i.variantName ? ` ${i.variantName}` : ''} x${i.quantity}`).join(', ') },
          // journey J08v-4: COD = the shared « reste à encaisser » (0 on a cancelled / returned order)
          { header: 'Total', value: (r: R) => remainingOf(r) },
          { header: 'Stop desk', value: (r: R) => (r.isStopdesk ? 1 : 0) },
          { header: 'Référence', value: (r: R) => r.number },
        ],
      };
    }
    const desks = await stopdeskLabels(rows.map((r) => (r.isStopdesk ? r.stopdeskId : null)));
    const blocks = columns === 'all' ? await this.safety.index() : null;
    const RISK_LABEL = { blocked: ['enum.Client', 'blocked'], risk: ['enum.Client.riskLevel', 'high'], reliable: ['enum.Client.riskLevel', 'normal'] } as const;
    const riskCell = (r: R) => {
      const pill = orderRiskPill({ blocked: !!blocks?.has({ clientId: r.clientId, channelId: '', externalSenderId: '' }, r.client.phone ?? r.clientPhone), orderRisk: r.riskLevel, clientRisk: r.client.riskLevel, reliable: isReliableClient({ deliveredCount: r.client._count.orders, returnCount: r.client.returnCount }) });
      return pill ? exportLabel(locale, RISK_LABEL[pill][0], RISK_LABEL[pill][1]) : '';
    };
    const standard = [
      { header: h.number, value: (r: R) => r.number },
      { header: h.date, value: (r: R) => exportDateTime(r.orderedAt) },
      // creation time (PV 22/10: « la date et l'heure de chaque commande »)
      { header: h.time, value: (r: R) => algiersTime(r.orderedAt) },
      { header: h.channel, value: (r: R) => r.channel?.name ?? '' },
      { header: h.source, value: (r: R) => exportLabel(locale, 'enum.Order.source', r.source) },
      { header: h.client, value: (r: R) => r.clientName },
      { header: h.phone, value: (r: R) => r.clientPhone },
      { header: h.wilaya, value: wilaya },
      { header: h.commune, value: commune },
      // journey J05r-10: « Stop-desk » + the relay point's name, as on the screens (it read « Point relais <id> »)
      { header: h.address, value: (r: R) => (r.isStopdesk ? `${h.stopdesk} ${(r.stopdeskId ? stopdeskText(desks.get(r.stopdeskId)) : null) ?? r.stopdeskId ?? ''}`.trim() : (r.address ?? '')) },
      { header: h.items, value: (r: R) => (r.line ? `${r.line.productName}${r.line.variantName ? ` · ${r.line.variantName}` : ''} × ${r.line.quantity} × ${r.line.unitPrice}` : r.items.map((i) => `${i.productName}${i.variantName ? ` · ${i.variantName}` : ''} × ${i.quantity} × ${i.unitPrice}`).join(' ; ')) },
      { header: h.subtotal, value: (r: R) => r.subtotal },
      { header: h.discount, value: (r: R) => r.discount },
      { header: h.deliveryFee, value: (r: R) => r.deliveryFee },
      { header: h.total, value: (r: R) => r.total },
      { header: h.paid, value: (r: R) => r.amountPaid },
      { header: h.remaining, value: (r: R) => remainingOf(r) },
      { header: h.paymentMethod, value: (r: R) => exportLabel(locale, 'enum.Order.paymentMethod', r.paymentMethod) },
      { header: h.status, value: (r: R) => exportLabel(locale, 'enum.Order.status', r.status) },
      // journey J05v-3: no « À APPELER » on a cancelled / returned order (shared `confirmationShown`, as the orders list)
      { header: h.confirmation, value: (r: R) => (confirmationShown(r) ? exportLabel(locale, 'enum.Order.confirmationStatus', r.confirmationStatus, { attempts: r.callAttempts, time: '' }) : '') },
      // journey J08v-1: a sent self-delivery reads « ENVOYÉE » as on the screens (shared `parcelStatusKey`), not « CRÉÉE »
      { header: h.delivery, value: (r: R) => (parcelStatusKey(r.deliveryStatus, r.shipments[0]?.provider) === 'parcel.manual.sent' ? exportLabel(locale, 'parcel.manual', 'sent') : exportLabel(locale, ['enum.Order.deliveryStatus', 'enum.Shipment.status'], r.deliveryStatus)) },
      // PV-DJABER-04 point 5: the customer's rating, the number only (Excel / CSV; not in the PDF)
      { header: h.rating, value: (r: R) => r.reviewRating ?? '' },
      { header: h.courier, value: (r: R) => exportLabel(locale, 'couriers.provider', r.shipments[0]?.provider) },
      { header: h.tracking, value: (r: R) => r.shipments[0]?.trackingNumber ?? '' },
    ];
    if (q.format === 'pdf') {
      // M8 (06 §7 "Orders XLSX/PDF"): A4 landscape — the columns that fit a printed page, totals at the bottom
      const pick: string[] = [h.number, h.date, h.channel, h.client, h.phone, h.wilaya, h.items, h.total, h.remaining, h.status, h.delivery];
      const money = new Set<string>([h.total, h.remaining]);
      const cols = standard.filter((c) => pick.includes(c.header)).map((c) => ({ ...c, kind: money.has(c.header) ? ('money' as const) : ('text' as const), width: c.header === h.items ? 6 : c.header === h.client ? 3 : 2 }));
      const totalOf = (f: (o: (typeof rows)[number]) => number) => rows.reduce((sum, o) => sum + f(o), 0);
      return {
        sheetName: h.sheet,
        fileName: `commandes-${algiersDay()}`,
        rows: flat,
        columns: cols,
        pdf: { title: h.sheet, subtitle: `· ${rows.length}`, landscape: true, totals: [{ label: h.total, value: formatSlipAmount(totalOf((o) => o.total)), bold: true }, { label: h.remaining, value: formatSlipAmount(totalOf((o) => remainingOf(o))) }] },
      };
    }
    const extra =
      columns === 'all'
        ? [
            { header: h.phone2, value: (r: R) => r.clientPhone2 ?? '' },
            // journey J05r-8: merchant words, as the standard columns (it wrote « unpaid », « normal », « unreachable »)
            { header: h.payment, value: (r: R) => exportLabel(locale, 'enum.Order.paymentStatus', r.paymentStatus) },
            { header: h.calls, value: (r: R) => r.callAttempts },
            // journey J05v-2: the RISQUE pill of the orders list (blocked > risk > reliable > « — »), not the raw level — « normal »
            // only means « not risky » and was written « FIABLE » for every client
            { header: h.risk, value: (r: R) => riskCell(r) },
            { header: h.notes, value: (r: R) => r.notes ?? '' },
            { header: h.cancelReason, value: (r: R) => exportLabel(locale, 'enum.Order.cancelReason', r.cancelReason) },
          ]
        : [];
    return { sheetName: h.sheet, fileName: `commandes-${algiersDay()}`, rows: flat, columns: [...standard, ...extra] };
  }
}

const EXPORT_HEADERS = {
  fr: { sheet: 'Commandes', number: 'N°', date: 'Date', time: 'Heure', channel: 'Canal', source: 'Source', client: 'Client', phone: 'Téléphone', phone2: 'Téléphone 2', wilaya: 'Wilaya', commune: 'Commune', address: 'Adresse / bureau', stopdesk: 'Bureau', items: 'Articles (nom × qté × prix)', subtotal: 'Sous-total', discount: 'Remise', deliveryFee: 'Livraison', total: 'Total', paid: 'Payé', remaining: 'Reste', paymentMethod: 'Mode de paiement', status: 'Statut', confirmation: 'Confirmation', delivery: 'Livraison (statut)', courier: 'Transporteur', rating: 'Évaluation', tracking: 'Suivi', payment: 'Paiement', calls: 'Appels', risk: 'Risque', notes: 'Notes', cancelReason: "Motif d'annulation" },
  en: { sheet: 'Orders', number: 'No.', date: 'Date', time: 'Time', channel: 'Channel', source: 'Source', client: 'Client', phone: 'Phone', phone2: 'Phone 2', wilaya: 'Wilaya', commune: 'Commune', address: 'Address / office', stopdesk: 'Office', items: 'Items (name × qty × price)', subtotal: 'Subtotal', discount: 'Discount', deliveryFee: 'Delivery fee', total: 'Total', paid: 'Paid', remaining: 'Remaining', paymentMethod: 'Payment method', status: 'Status', confirmation: 'Confirmation', delivery: 'Delivery status', courier: 'Courier', rating: 'Rating', tracking: 'Tracking', payment: 'Payment', calls: 'Calls', risk: 'Risk', notes: 'Notes', cancelReason: 'Cancel reason' },
  ar: { sheet: 'الطلبات', number: 'الرقم', date: 'التاريخ', time: 'الوقت', channel: 'القناة', source: 'المصدر', client: 'العميل', phone: 'الهاتف', phone2: 'الهاتف 2', wilaya: 'الولاية', commune: 'البلدية', address: 'العنوان / المكتب', stopdesk: 'المكتب', items: 'المنتجات (الاسم × الكمية × السعر)', subtotal: 'المجموع الفرعي', discount: 'الخصم', deliveryFee: 'التوصيل', total: 'المجموع', paid: 'المدفوع', remaining: 'المتبقي', paymentMethod: 'طريقة الدفع', status: 'الحالة', confirmation: 'التأكيد', delivery: 'حالة التوصيل', courier: 'الناقل', rating: 'التقييم', tracking: 'التتبع', payment: 'الدفع', calls: 'المكالمات', risk: 'الخطر', notes: 'ملاحظات', cancelReason: 'سبب الإلغاء' },
} as const;
