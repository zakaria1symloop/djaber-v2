// DLV-08 / MECH Delivery / 06 §10 "Livraison & suivi" — `GET /shipments` (one row per order, joined with its LATEST
// parcel: the filters apply to that parcel; `not_sent` = a confirmed / preparing order without an active parcel) and
// `GET /delivery/overview` (KPI tiles, tab counts, the first failures and "Sans mouvement" rows, per-courier figures —
// also the data source of Analytics › Livraison, DLV-11). Raw SQL with the workspace filter written explicitly.
import { Injectable, OnModuleInit } from '@nestjs/common';
import { communeNameOf, DELIVERY_TABS, orderRemaining, parcelStatusKey, failureHandledAs, isNotOffered, ORDER_SEND_CLOSED_STATUSES, sendClosedCode, SHIPMENT_STALE_AFTER_DAYS, type ActionDescriptor, type DeliveryOverviewView, type DeliveryRowView, type DeliveryTab, type ShipmentsQuery } from '@djaber/shared';
import { Prisma, prisma, TenantContext, type Shipment } from '@djaber/db';
import { AppException } from '../../core/errors/app.exception';
import { RedisService } from '../../core/redis/redis.provider';
import { page, type Page } from '../../core/http/pagination';
import { algiersDay, algiersDayEnd, algiersDayStart } from '../../core/time/algiers';
import { can } from '../../core/rbac/permission-matrix';
import { checkTransition } from '../orders/order-rules';
import { clientRefOf, stateOf } from '../orders/order.presenter';
import { SafetyService } from '../messaging/safety.service';
import { exportDateTime, exportLabel } from '../jobs/export-cells';
import { ExportService } from '../jobs/export.service';
import { providerName } from './adapters/courier-adapter';
import { viewerLocale } from '../../core/i18n/viewer-locale';
import { isNoMovement, isReturnPending, parseShipmentError, shipmentActions, errorCodeOf } from './shipment.presenter';
import { syncAvailability } from './sync-cooldown';
import { OWN_DELIVERY, OWN_DELIVERY_COD, withOwnDeliveries } from './own-delivery';

const DAY = 86_400_000;
const ACTIVE = Prisma.sql`('pending','sent','picked_up','in_transit','out_for_delivery','delivered')`;
const LATEST = Prisma.sql`LEFT JOIN LATERAL (SELECT x.* FROM "Shipment" x WHERE x."orderId" = o."id" ORDER BY x."createdAt" DESC, x."id" DESC LIMIT 1) s ON true`;
// row 107: an order that is not delivered (services only) is never « à envoyer »
const NOT_SENT = Prisma.sql`(o."status" IN ('confirmed','preparing') AND NOT o."noDelivery" AND NOT EXISTS (SELECT 1 FROM "Shipment" y WHERE y."orderId" = o."id" AND y."status" IN ${ACTIVE}))`;
const lastEvent = Prisma.sql`COALESCE(s."lastEventAt", s."createdAt")`;
/** « Sans mouvement » > 5 days — row 107: a parcel stopped after 30 days (`stale`) stays there (it was in no tab but « Toutes »). */
const NO_MOVEMENT = (before: Date) => Prisma.sql`(s."status" = 'stale' OR (s."status" IN ('sent','picked_up','in_transit') AND ${lastEvent} < ${before}))`;
const SORTS: Record<string, Prisma.Sql> = {
  // full-test DELIVERY-11: the list default — newest activity first (an order not sent yet counts from its confirmation)
  lastEventAt: Prisma.sql`COALESCE(s."lastEventAt", s."createdAt", o."confirmedAt", o."orderedAt")`,
  lastSyncedAt: Prisma.sql`s."lastSyncedAt"`,
  createdAt: Prisma.sql`COALESCE(s."createdAt", o."confirmedAt", o."orderedAt")`,
  orderNumber: Prisma.sql`o."number"`,
};
const list = <T>(values: readonly T[], cast: string) => Prisma.join(values.map((v) => Prisma.sql`${v}::${Prisma.raw(cast)}`));
/**
 * UX-064: a `failed` parcel is a failure to handle only while its order can still be sent — once the order is delivered,
 * cancelled or returned it leaves « Échecs » (tab, count, filter) and the overview failures (derived, no migration).
 */
const FAILED_OPEN = Prisma.sql`(s."status" = 'failed' AND o."status" NOT IN (${list(ORDER_SEND_CLOSED_STATUSES, '"OrderStatus"')}))`;

@Injectable()
export class DeliveryOverviewService implements OnModuleInit {
  constructor(
    private readonly safety: SafetyService,
    private readonly exports: ExportService,
    private readonly redis: RedisService,
  ) {}

  onModuleInit() {
    // M8 (M6 carry-over, MECH "Exporter CSV"): `GET /delivery/export` → the generic export job
    this.exports.registerSource('shipments', (filters, ctx) => this.exportTable(filters as Partial<ShipmentsQuery>, ctx.locale));
  }

  /** Every row of the `/delivery` list for the filters (latest parcel per order), ≤ 50 000 rows. */
  private async exportTable(q: Partial<ShipmentsQuery>, locale: 'fr' | 'ar' | 'en') {
    const pairs = await prisma.$queryRaw<{ id: string; sid: string | null }[]>`SELECT o."id", s."id" AS sid FROM "Order" o ${LATEST} WHERE ${this.where(q)} ORDER BY ${this.orderBy(q.sort)} LIMIT 50000`;
    const rows = await this.rows(pairs, locale);
    const h = EXPORT_HEADERS[locale] ?? EXPORT_HEADERS.fr;
    type R = DeliveryRowView;
    return {
      sheetName: h.sheet,
      fileName: `livraisons-${algiersDay()}`,
      rows,
      columns: [
        { header: h.order, value: (r: R) => r.orderNumber },
        { header: h.client, value: (r: R) => r.client.name },
        { header: h.phone, value: (r: R) => r.client.phone ?? '' },
        { header: h.wilaya, value: (r: R) => r.wilaya?.name ?? '' },
        { header: h.commune, value: (r: R) => r.communeName ?? '' },
        // full-test DELIVERY-14: « Oui » / « Non », like the other human-readable columns
        { header: h.stopdesk, value: (r: R) => (r.isStopdesk ? h.yes : h.no) },
        { header: h.courier, value: (r: R) => r.shipment?.courierAccount?.displayName ?? (r.shipment ? providerName(r.shipment.provider, locale) : '') },
        { header: h.tracking, value: (r: R) => r.shipment?.trackingNumber ?? '' },
        // journey J08-12 #8: a sent self-delivery reads « ENVOYÉE » like on every screen (parcel.manual.sent), not « CRÉÉE »
        // (journey J08v-1: the shared `parcelStatusKey`)
        { header: h.status, value: (r: R) => (r.shipment && parcelStatusKey(r.shipment.status, r.shipment.provider) === 'parcel.manual.sent' ? exportLabel(locale, 'parcel.manual', 'sent') : exportLabel(locale, ['enum.Shipment.status', 'enum.Order.deliveryStatus'], r.shipment?.status ?? 'not_sent')) },
        { header: h.attempts, value: (r: R) => r.shipment?.deliveryAttempts ?? 0 },
        { header: h.failure, value: (r: R) => exportLabel(locale, 'enum.Shipment.failureReason', r.shipment?.failureReason) },
        // journey J08v-4: what is still to collect, the figure of the order pages (shared `orderRemaining`: 0 on a returned /
        // cancelled order, the balance otherwise) — not the parcel's COD (a delivered parcel stores what was collected)
        { header: h.cod, value: (r: R) => r.remaining },
        { header: h.total, value: (r: R) => r.total },
        { header: h.sentAt, value: (r: R) => exportDateTime(r.shipment?.createdAt) },
        { header: h.lastEventAt, value: (r: R) => exportDateTime(r.shipment?.lastEventAt) },
      ],
    };
  }

  private where(q: Partial<ShipmentsQuery>, now = new Date()): Prisma.Sql {
    const ws = TenantContext.workspaceId();
    const and: Prisma.Sql[] = [Prisma.sql`o."workspaceId" = ${ws}::uuid`, Prisma.sql`(s."id" IS NOT NULL OR (o."status" IN ('confirmed','preparing') AND NOT o."noDelivery"))`];
    if (q.shipmentStatus?.length) {
      const statuses = q.shipmentStatus.filter((x) => x !== 'not_sent' && x !== 'failed');
      const or: Prisma.Sql[] = [];
      if (q.shipmentStatus.includes('not_sent')) or.push(NOT_SENT);
      if (q.shipmentStatus.includes('failed')) or.push(FAILED_OPEN);
      if (statuses.length) or.push(Prisma.sql`s."status" IN (${list(statuses, '"ShipmentStatus"')})`);
      and.push(Prisma.sql`(${Prisma.join(or, ' OR ')})`);
    }
    if (q.provider?.length) and.push(Prisma.sql`s."provider" IN (${list(q.provider, '"ShipmentProvider"')})`);
    if (q.courierAccountId?.length) and.push(Prisma.sql`s."courierAccountId" IN (${list(q.courierAccountId, 'uuid')})`);
    if (q.deliveryType) and.push(Prisma.sql`o."isStopdesk" = ${q.deliveryType === 'stopdesk'}`);
    if (q.wilayaId?.length) and.push(Prisma.sql`o."wilayaId" IN (${Prisma.join(q.wilayaId)})`);
    if (q.communeId?.length) and.push(Prisma.sql`o."communeId" IN (${Prisma.join(q.communeId)})`);
    if (q.orderStatus?.length) and.push(Prisma.sql`o."status" IN (${list(q.orderStatus, '"OrderStatus"')})`);
    if (q.lastEvent === 'lt24h') and.push(Prisma.sql`s."id" IS NOT NULL AND ${lastEvent} >= ${new Date(now.getTime() - DAY)}`);
    if (q.lastEvent === '2_5d') and.push(Prisma.sql`s."id" IS NOT NULL AND ${lastEvent} < ${new Date(now.getTime() - 2 * DAY)} AND ${lastEvent} >= ${new Date(now.getTime() - 5 * DAY)}`);
    if (q.lastEvent === 'gt5d_stale') and.push(NO_MOVEMENT(new Date(now.getTime() - SHIPMENT_STALE_AFTER_DAYS * DAY)));
    if (q.failureReason?.length) and.push(Prisma.sql`s."failureReason" IN (${list(q.failureReason, '"FailureReason"')})`);
    if (q.lastError?.length) and.push(Prisma.sql`split_part(s."lastError", '|', 1) IN (${Prisma.join(q.lastError)})`);
    if (q.from) and.push(Prisma.sql`COALESCE(s."createdAt", o."confirmedAt", o."orderedAt") >= ${algiersDayStart(q.from)}`);
    if (q.to) and.push(Prisma.sql`COALESCE(s."createdAt", o."confirmedAt", o."orderedAt") < ${algiersDayEnd(q.to)}`);
    if (q.ids?.length) and.push(Prisma.sql`o."id" IN (${list(q.ids, 'uuid')})`);
    if (q.q && q.q.trim().length >= 2) {
      const like = `%${q.q.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      const digits = q.q.replace(/\D/g, '');
      and.push(Prisma.sql`(o."number" ILIKE ${like} OR s."trackingNumber" ILIKE ${like} OR o."clientName" ILIKE ${like}${digits.length >= 4 ? Prisma.sql` OR o."clientPhone" LIKE ${`%${digits}%`}` : Prisma.empty})`);
    }
    return Prisma.join(and, ' AND ');
  }

  private orderBy(sort?: string): Prisma.Sql {
    const s = sort ?? '-createdAt';
    const key = s.replace(/^-/, '');
    const col = SORTS[key];
    if (!col) throw new AppException('BAD_REQUEST');
    return Prisma.sql`${col} ${Prisma.raw(s.startsWith('-') ? 'DESC' : 'ASC')} NULLS LAST, o."id" DESC`;
  }

  /** `GET /shipments` (api-contract §4 ShipmentsQuery). */
  async list(q: ShipmentsQuery, locale: string): Promise<Page<DeliveryRowView>> {
    const where = this.where(q);
    const order = this.orderBy(q.sort);
    const offset = (q.page - 1) * q.pageSize;
    const [rows, count] = await Promise.all([
      prisma.$queryRaw<{ id: string; sid: string | null }[]>`SELECT o."id", s."id" AS sid FROM "Order" o ${LATEST} WHERE ${where} ORDER BY ${order} LIMIT ${q.pageSize} OFFSET ${offset}`,
      prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "Order" o ${LATEST} WHERE ${where}`,
    ]);
    return page(await this.rows(rows, locale), Number(count[0]?.n ?? 0), q);
  }

  /** Rows of the list / overview for (order id, latest shipment id) pairs, in the given order. */
  async rows(pairs: { id: string; sid: string | null }[], locale: string): Promise<DeliveryRowView[]> {
    if (!pairs.length) return [];
    // UX-056 leftovers: the rows carry the « Actualiser » wait like the tracking panel (greyed item + live countdown)
    const sids = pairs.map((p) => p.sid).filter((x): x is string => !!x);
    const [orders, shipments, couriers, index, waits] = await Promise.all([
      prisma.order.findMany({
        where: { id: { in: pairs.map((p) => p.id) } },
        include: { client: { select: { id: true, name: true, phone: true, riskLevel: true, isPlaceholder: true, orderCount: true } }, wilaya: { select: { id: true, nameFr: true, nameAr: true } }, commune: { select: { nameFr: true, nameAr: true } }, shipments: { where: { status: { in: ['pending', 'sent', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered'] } }, select: { id: true, provider: true, status: true } } },
      }),
      prisma.shipment.findMany({ where: { id: { in: pairs.map((p) => p.sid).filter((x): x is string => !!x) } }, include: { courierAccount: { select: { id: true, displayName: true, baseUrl: true } }, events: { orderBy: [{ at: 'desc' }, { id: 'desc' }], take: 1, select: { source: true } } } }),
      prisma.courierAccount.count({ where: { isActive: true } }),
      this.safety.index(),
      syncAvailability(this.redis, sids),
    ]);
    const byOrder = new Map(orders.map((o) => [o.id, o]));
    const byShip = new Map(shipments.map((s) => [s.id, s]));
    const role = TenantContext.get().role;
    const now = Date.now();
    const out: DeliveryRowView[] = [];
    for (const p of pairs) {
      const o = byOrder.get(p.id);
      if (!o) continue;
      const s = p.sid ? byShip.get(p.sid) : undefined;
      const active = o.shipments[0] ?? null;
      const state = stateOf(o, active);
      const sendable = ['confirmed', 'preparing'].includes(o.status) && !active;
      const orderActs: ActionDescriptor[] = [];
      // UX-060: a transition the state machine refuses is not offered (12 GLOBAL), whatever the member's permission
      const push = (key: string, permitted: boolean, reasonCode: string | null, primary = false) => {
        if (reasonCode && isNotOffered({ enabled: false, reasonCode })) return;
        orderActs.push({ key, enabled: permitted && !reasonCode, ...(!permitted ? { reasonCode: 'FORBIDDEN' } : reasonCode ? { reasonCode, ...(reasonCode === 'DELIVERY_ORDER_ALREADY_SENT' && active ? { reasonParams: { provider: active.provider } } : {}) } : {}), ...(primary ? { primary: true } : {}) });
      };
      push('send_courier', can(role, 'delivery.send'), sendClosedCode(o.status) ?? (active && active.status !== 'delivered' ? 'DELIVERY_ORDER_ALREADY_SENT' : o.status === 'new' ? 'DELIVERY_ORDER_NOT_CONFIRMED' : !sendable ? 'ORDER_INVALID_TRANSITION' : couriers ? null : 'DELIVERY_NO_COURIER'), sendable && couriers > 0);
      push('ship_manual', can(role, 'orders.write'), checkTransition(state, 'shipped', { role })?.code ?? null);
      const syncAvailableAt = s ? (waits.get(s.id) ?? null) : null;
      const shipActs = s ? shipmentActions(s, o, { now, syncAvailableAt, hasCourier: couriers > 0 }) : [];
      if (!s) {
        push('open_order', can(role, 'orders.read'), null);
        push('call_client', can(role, 'orders.write'), null);
      }
      const all = [...orderActs, ...shipActs];
      const first = all.find((a) => a.primary && a.enabled);
      const actions = first ? [first, ...all.filter((a) => a !== first).map(({ primary: _p, ...a }) => a)] : all.map(({ primary: _p, ...a }) => a);
      out.push({
        id: o.id,
        orderId: o.id,
        orderNumber: o.number,
        orderStatus: o.status,
        orderVersion: o.version,
        client: clientRefOf({ ...o.client, name: o.clientName || o.client.name }, index.has({ clientId: o.clientId, channelId: '', externalSenderId: '' }, o.client.phone ?? o.clientPhone)),
        total: o.total,
        remaining: orderRemaining(o),
        wilaya: o.wilaya ? { id: o.wilaya.id, name: locale === 'ar' ? o.wilaya.nameAr : o.wilaya.nameFr } : null,
        communeName: communeNameOf(o, locale),
        isStopdesk: o.isStopdesk,
        confirmedAt: o.confirmedAt?.toISOString() ?? null,
        labelPrintedAt: o.labelPrintedAt?.toISOString() ?? null,
        shipment: s ? this.head(s, o.status, now, syncAvailableAt) : null,
        actions,
      });
    }
    return out;
  }

  private head(s: Shipment & { courierAccount: { id: string; displayName: string } | null; events?: { source: string }[] }, orderStatus: string, now: number, syncAvailableAt: string | null = null): DeliveryRowView['shipment'] {
    const lastSource = s.events?.[0]?.source;
    return {
      id: s.id,
      provider: s.provider,
      courierAccount: s.courierAccount ? { id: s.courierAccount.id, displayName: s.courierAccount.displayName } : null,
      status: s.status,
      trackingNumber: s.trackingNumber,
      failureReason: s.failureReason,
      deliveryAttempts: s.deliveryAttempts,
      lastError: errorCodeOf(s.lastError),
      error: parseShipmentError(s.lastError),
      codAmount: s.codAmount,
      courierCost: s.courierCost,
      lastEventAt: (s.lastEventAt ?? s.createdAt).toISOString(),
      // full-test DELIVERY-07: who made the last event (courier webhook / poll, or a member / the system in Djaber), as in the panel
      lastEventSource: lastSource === 'webhook' || lastSource === 'poll' ? 'courier' : 'djaber',
      lastSyncedAt: s.lastSyncedAt?.toISOString() ?? null,
      syncAvailableAt,
      noMovement: isNoMovement(s, now),
      returnPending: isReturnPending(s, orderStatus),
      failureHandled: failureHandledAs(s.status, orderStatus),
      createdAt: s.createdAt.toISOString(),
    };
  }

  /** `GET /delivery/overview` (the only overview endpoint, 06 §2). */
  async overview(locale: string): Promise<DeliveryOverviewView> {
    const ws = TenantContext.workspaceId();
    const now = new Date();
    const since30 = new Date(now.getTime() - 30 * DAY);
    const today = algiersDayStart(algiersDay(now));
    const stale5 = new Date(now.getTime() - SHIPMENT_STALE_AFTER_DAYS * DAY);
    const base = this.where({}, now);
    // journey J08-8: a self-delivered parcel (`provider=manual`) never waits for a courier pickup — once sent it is on its
    // way (« En transit », like its tab), not « En attente de ramassage · Créées ». J08-4: a failed self-delivery without a
    // tracking number is a failed attempt of the day (only a courier parcel without tracking is a failed send)
    const [tabs] = await prisma.$queryRaw<Record<string, bigint>[]>`
      SELECT
        count(*) FILTER (WHERE ${FAILED_OPEN}) AS failed,
        count(*) FILTER (WHERE ${NO_MOVEMENT(stale5)}) AS no_movement,
        count(*) FILTER (WHERE ${NOT_SENT}) AS to_send,
        count(*) FILTER (WHERE s."status" IN ('pending','sent','picked_up','in_transit','out_for_delivery')) AS in_transit,
        count(*) FILTER (WHERE s."status" = 'returned') AS returns,
        count(*) AS "all",
        count(*) FILTER (WHERE s."status" IN ('pending','sent') AND s."provider" <> 'manual') AS pending_pickup,
        count(*) FILTER (WHERE s."status" IN ('picked_up','in_transit','out_for_delivery') OR (s."status" = 'sent' AND s."provider" = 'manual')) AS moving,
        count(*) FILTER (WHERE ${FAILED_OPEN} AND (s."trackingNumber" IS NOT NULL OR s."provider" = 'manual') AND s."updatedAt" >= ${today}) AS failed_today
      FROM "Order" o ${LATEST} WHERE ${base}`;
    const [closed] = await prisma.$queryRaw<{ delivered: bigint; returned: bigint; avg_days: number | null }[]>`
      SELECT count(*) FILTER (WHERE "status" = 'delivered') AS delivered,
             count(*) FILTER (WHERE "status" = 'returned') AS returned,
             avg(EXTRACT(EPOCH FROM (COALESCE("lastEventAt", "updatedAt") - "createdAt")) / 86400.0) FILTER (WHERE "status" = 'delivered') AS avg_days
      FROM "Shipment" WHERE "workspaceId" = ${ws}::uuid AND "status" IN ('delivered','returned') AND COALESCE("lastEventAt", "updatedAt") >= ${since30}`;
    const byCourier = await prisma.$queryRaw<{ provider: string; account: string | null; name: string | null; sent: bigint; delivered: bigint; failed: bigint; returned: bigint; avg_days: number | null; cod: bigint | null }[]>`
      SELECT s."provider", s."courierAccountId" AS account, a."displayName" AS name,
             count(*) FILTER (WHERE s."trackingNumber" IS NOT NULL OR s."provider" = 'manual') AS sent,
             count(*) FILTER (WHERE s."status" = 'delivered') AS delivered,
             count(*) FILTER (WHERE s."status" = 'failed') AS failed,
             count(*) FILTER (WHERE s."status" = 'returned') AS returned,
             avg(EXTRACT(EPOCH FROM (COALESCE(s."lastEventAt", s."updatedAt") - s."createdAt")) / 86400.0) FILTER (WHERE s."status" = 'delivered') AS avg_days,
             sum(s."codAmount") FILTER (WHERE s."status" = 'delivered') AS cod
      FROM "Shipment" s LEFT JOIN "CourierAccount" a ON a."id" = s."courierAccountId"
      WHERE s."workspaceId" = ${ws}::uuid AND s."createdAt" >= ${since30} AND s."status" <> 'cancelled'
      GROUP BY s."provider", s."courierAccountId", a."displayName" ORDER BY sent DESC`;
    // 04 §22 (workflow test 20/12, NUM-008): an order the shop delivered itself without a parcel is a delivery of « Livraison
    // propre » — in « Livrées · 30 j » and in the per-courier figures, as in Analytics › Livraison (the tile said « 1 livrée
    // 33 % / 2 retournées 67 % » for a shop that had delivered six orders itself)
    const [own] = await prisma.$queryRaw<{ c: bigint; cod: bigint | null }[]>`
      SELECT count(*) AS c, sum(${OWN_DELIVERY_COD}) AS cod FROM "Order" o WHERE o."workspaceId" = ${ws}::uuid AND ${OWN_DELIVERY} AND o."deliveredAt" >= ${since30}`;
    const [failures, stale, couriers, def] = await Promise.all([
      prisma.$queryRaw<{ id: string; sid: string | null }[]>`SELECT o."id", s."id" AS sid FROM "Order" o ${LATEST} WHERE ${this.where(DELIVERY_TABS.failed as Partial<ShipmentsQuery>, now)} ORDER BY s."updatedAt" DESC NULLS LAST, o."id" DESC LIMIT 20`,
      prisma.$queryRaw<{ id: string; sid: string | null }[]>`SELECT o."id", s."id" AS sid FROM "Order" o ${LATEST} WHERE ${this.where(DELIVERY_TABS.no_movement as Partial<ShipmentsQuery>, now)} ORDER BY ${lastEvent} ASC, o."id" DESC LIMIT 20`,
      prisma.courierAccount.count({ where: { isActive: true } }),
      prisma.workspace.findUniqueOrThrow({ where: { id: ws }, select: { defaultCourierAccountId: true } }),
    ]);
    const n = (v: bigint | number | null | undefined) => Number(v ?? 0);
    const ownDelivered = n(own?.c);
    const delivered30d = n(closed?.delivered) + ownDelivered;
    const returned30d = n(closed?.returned);
    const closedTotal = delivered30d + returned30d;
    const round1 = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(Number(v) * 10) / 10);
    const tabCounts = { failed: n(tabs?.failed), no_movement: n(tabs?.no_movement), to_send: n(tabs?.to_send), in_transit: n(tabs?.in_transit), returns: n(tabs?.returns), all: n(tabs?.all) } satisfies Record<DeliveryTab, number>;
    return {
      kpis: {
        toSend: tabCounts.to_send,
        pendingPickup: n(tabs?.pending_pickup),
        inTransit: n(tabs?.moving),
        staleOver5d: tabCounts.no_movement,
        failedToday: n(tabs?.failed_today),
        delivered30d,
        deliveredPct30d: closedTotal ? Math.round((delivered30d / closedTotal) * 100) : 0,
        returned30d,
        returnedPct30d: closedTotal ? Math.round((returned30d / closedTotal) * 100) : 0,
        avgDays: round1(closed?.avg_days),
        byCourier: withOwnDeliveries(
          byCourier.map((r) => ({ provider: r.provider as DeliveryOverviewView['kpis']['byCourier'][number]['provider'], courierAccountId: r.account, displayName: r.name ?? providerName(r.provider, viewerLocale()), sent: n(r.sent), delivered: n(r.delivered), failed: n(r.failed), returned: n(r.returned), avgDays: round1(r.avg_days), codCollected: n(r.cod) })),
          { count: ownDelivered, cod: n(own?.cod), displayName: providerName('manual', viewerLocale()) },
        ),
      },
      tabs: tabCounts,
      failures: await this.rows(failures, locale),
      stale: await this.rows(stale, locale),
      couriers: { active: couriers, defaultId: def.defaultCourierAccountId },
    };
  }
}

const EXPORT_HEADERS = {
  fr: { sheet: 'Livraisons', order: 'Commande', client: 'Client', phone: 'Téléphone', wilaya: 'Wilaya', commune: 'Commune', stopdesk: 'Bureau', courier: 'Transporteur', tracking: 'Suivi', status: 'Statut colis', attempts: 'Tentatives', failure: 'Motif d’échec', cod: 'Montant à encaisser', total: 'Total', sentAt: 'Envoyé le', lastEventAt: 'Dernier événement', yes: 'Oui', no: 'Non' },
  en: { sheet: 'Deliveries', order: 'Order', client: 'Client', phone: 'Phone', wilaya: 'Wilaya', commune: 'Commune', stopdesk: 'Office', courier: 'Courier', tracking: 'Tracking', status: 'Parcel status', attempts: 'Attempts', failure: 'Failure reason', cod: 'Cash to collect', total: 'Total', sentAt: 'Sent on', lastEventAt: 'Last event', yes: 'Yes', no: 'No' },
  ar: { sheet: 'التوصيلات', order: 'الطلب', client: 'العميل', phone: 'الهاتف', wilaya: 'الولاية', commune: 'البلدية', stopdesk: 'المكتب', courier: 'الناقل', tracking: 'التتبع', status: 'حالة الطرد', attempts: 'المحاولات', failure: 'سبب الفشل', cod: 'المبلغ المستحق', total: 'المجموع', sentAt: 'أُرسل في', lastEventAt: 'آخر حدث', yes: 'نعم', no: 'لا' },
} as const;
