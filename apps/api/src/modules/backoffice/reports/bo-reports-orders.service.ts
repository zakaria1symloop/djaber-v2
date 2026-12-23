// « Rapports » — the tabs built on the shops and their orders (docs/specs/15-back-office-v3.md §5.8): Vue d'ensemble
// (BO-11), Boutiques (BO-11b), Ventes & commandes (BO-11c) and Clients finaux (BO-11h). Real aggregates of the platform's
// own tables over the chosen `Africa/Algiers` days, computed in SQL at every read — nothing is stored or incremented.
// Definitions are the ones the platform already uses: revenue of the shops = Σ total of the orders delivered in the
// period (04 §4); delivery rate = delivered ÷ the orders that left the shop (04 §22, `leftTheShop`); credits = the
// consumption of `credits/consumption.ts`; AI replies and departures as the platform overview counts them.
// No customer name, phone or address leaves: a line is a shop or a wilaya, « Clients finaux » is counts only.
import { Injectable } from '@nestjs/common';
import { prisma } from '@djaber/db';
import type {
  BoReportsCustomersQuery,
  BoReportsCustomersRowDto,
  BoReportsMeta,
  BoReportsOverviewQuery,
  BoReportsOverviewRowDto,
  BoReportsSalesQuery,
  BoReportsSalesRowDto,
  BoReportsShopRowDto,
  BoReportsShopsQuery,
} from '@djaber/shared';
import { validationError } from '../../../core/errors/app.exception';
import { page, toSkipTake, type Page } from '../../../core/http/pagination';
import { algiersDayEnd, algiersDayStart } from '../../../core/time/algiers';
import { sys } from '../../admin-ops/admin-ops.util';
import { leftTheShop } from '../../delivery/own-delivery';
import { boReportsRange, daysOf, fillPoints, isRangeError, kpi, likePattern, pct, rangeDto, ratio, round1, sortOf, weekStart, weeksOf, type BoReportsRange, type BoReportsSpan } from './bo-reports.logic';
import { churnedCount, dayOf, dir, isConsumption, isReply, lastActivity, lineSearch, narrowsOrders, none, num, numOrNull, orderOnly, orderWhere, planJoins, planName, planSlug, shopJoins, shopWhere, sql, wilayaName, within, type OrderScope, type ShopScope, type Sql } from './bo-reports.sql';

type Answer<Row> = Page<Row> & { meta: BoReportsMeta };
type N = { n: number };
const DAY_MS = 86_400_000;

/** Reads the period of a request; a bad pair of days is a 422 on the field at fault. */
export const rangeOf = (q: { period: '7d' | '30d' | '90d' | '365d'; from?: string; to?: string; compare?: boolean }, now: Date): BoReportsRange => {
  const r = boReportsRange(q, now);
  if (isRangeError(r)) throw validationError({ [r.field]: r.key });
  return r;
};
const one = async (q: Sql): Promise<number> => num((await prisma.$queryRaw<N[]>(q))[0]?.n);
/** A picture is sent only when there is one (a line without a logo has no `logoUrl` key). */
export const picture = (url: string | null | undefined): { logoUrl?: string } => (url ? { logoUrl: url } : {});

// --- the orders of a span, measured once ------------------------------------------------------------------------------------
type OrderAgg = { orders: number; ai_orders: number; ordered_value: number; revenue: number; shipped: number; delivered: number; returned: number; rating: number | null };
/** Orders placed, by the AI, their value; revenue delivered; the orders that left the shop and what became of them; marks. */
const orderMeasures = (r: BoReportsSpan): Sql => {
  const placed = within(sql`o."orderedAt"`, r);
  return sql`
    count(*) FILTER (WHERE ${placed})::int AS orders,
    count(*) FILTER (WHERE ${placed} AND o."source" = 'ai')::int AS ai_orders,
    coalesce(sum(o."total") FILTER (WHERE ${placed}), 0)::float8 AS ordered_value,
    coalesce(sum(o."total") FILTER (WHERE o."status" = 'delivered' AND ${within(sql`o."deliveredAt"`, r)}), 0)::float8 AS revenue,
    count(*) FILTER (WHERE ${leftTheShop(r.gte, r.lt)})::int AS shipped,
    count(*) FILTER (WHERE ${leftTheShop(r.gte, r.lt)} AND o."status" = 'delivered')::int AS delivered,
    count(*) FILTER (WHERE ${leftTheShop(r.gte, r.lt)} AND o."status" = 'returned')::int AS returned,
    avg(o."reviewRating") FILTER (WHERE o."reviewRating" IS NOT NULL AND ${within(sql`o."reviewAnsweredAt"`, r)})::float8 AS rating`;
};
/** The orders any of these measures may count. */
const orderTouched = (r: BoReportsSpan): Sql =>
  sql`(${within(sql`o."orderedAt"`, r)} OR ${within(sql`o."deliveredAt"`, r)} OR ${within(sql`o."shippedAt"`, r)} OR ${within(sql`o."reviewAnsweredAt"`, r)})`;

/** The funnel of the orders placed in a span, and the sales delivered in it. */
const salesMeasures = (r: BoReportsSpan): Sql => {
  const placed = within(sql`o."orderedAt"`, r);
  return sql`
    count(*) FILTER (WHERE ${placed})::int AS orders,
    count(*) FILTER (WHERE ${placed} AND o."confirmedAt" IS NOT NULL)::int AS confirmed,
    count(*) FILTER (WHERE ${placed} AND o."status" = 'delivered')::int AS delivered,
    count(*) FILTER (WHERE ${placed} AND o."status" = 'returned')::int AS returned,
    coalesce(sum(o."total") FILTER (WHERE ${placed}), 0)::float8 AS ordered_value,
    coalesce(sum(o."total") FILTER (WHERE o."status" = 'delivered' AND ${within(sql`o."deliveredAt"`, r)}), 0)::float8 AS sales`;
};
type SalesAgg = { orders: number; confirmed: number; delivered: number; returned: number; ordered_value: number; sales: number };

@Injectable()
export class BoReportsOrdersService {
  // === Vue d'ensemble (BO-11) ============================================================================================
  private async overviewFigures(r: BoReportsSpan, scope: ShopScope) {
    const [orders, messagesIn, djaberRevenue, newShops, lostShops] = await Promise.all([
      prisma.$queryRaw<OrderAgg[]>(sql`SELECT ${orderMeasures(r)} FROM "Order" o ${shopJoins(sql`o`)} WHERE ${orderTouched(r)} ${shopWhere(scope)}`),
      one(sql`SELECT count(*)::int AS n FROM "Message" m ${shopJoins(sql`m`)} WHERE m."direction" = 'in' AND ${within(sql`m."sentAt"`, r)} ${shopWhere(scope)}`),
      one(sql`SELECT coalesce(sum(bp."amount"), 0)::float8 AS n FROM "BillingPayment" bp ${shopJoins(sql`bp`)} WHERE bp."status" = 'paid' AND ${within(sql`bp."paidAt"`, r)} ${shopWhere(scope, false)}`),
      one(sql`SELECT count(*)::int AS n FROM "Workspace" w ${planJoins} WHERE ${within(sql`w."createdAt"`, r)} ${shopWhere(scope)}`),
      one(churnedCount(r, scope)),
    ]);
    const o = orders[0];
    return {
      orders: num(o?.orders),
      shopRevenue: num(o?.revenue),
      aiOrders: num(o?.ai_orders),
      deliveryRate: pct(num(o?.delivered), num(o?.shipped)),
      djaberRevenue,
      newShops,
      lostShops,
      avgBasket: ratio(num(o?.ordered_value), num(o?.orders)),
      returnRate: pct(num(o?.returned), num(o?.shipped)),
      messagesIn,
      rating: round1(numOrNull(o?.rating)),
    };
  }

  /** `GET admin/bo/reports/overview` — the platform in twelve figures, the orders per day, one line per shop. */
  async overview(q: BoReportsOverviewQuery, now = new Date()): Promise<Answer<BoReportsOverviewRowDto>> {
    const range = rangeOf(q, now);
    return sys(async () => {
      const scope: ShopScope = { workspaceId: q.workspaceId, planSlug: q.planSlug, planId: q.planId, ownerId: q.ownerId, agentState: q.agentState, shopPresetId: q.presetId, shopWilayaId: q.wilayaId, shopCourier: q.courier, shopPlatform: q.platform };
      const s = sortOf(q.sort, ['name', 'orders', 'deliveredPct', 'returnedPct', 'revenue', 'aiOrders', 'credits', 'rating'], '-orders');
      const order: Record<string, Sql> = {
        name: sql`lower(w.name)`,
        orders: sql`coalesce(oa.orders, 0)`,
        deliveredPct: sql`CASE WHEN oa.shipped > 0 THEN oa.delivered::float8 / oa.shipped END`,
        returnedPct: sql`CASE WHEN oa.shipped > 0 THEN oa.returned::float8 / oa.shipped END`,
        revenue: sql`coalesce(oa.revenue, 0)`,
        aiOrders: sql`coalesce(oa.ai_orders, 0)`,
        credits: sql`coalesce(ca.credits, 0)`,
        rating: sql`oa.rating`,
      };
      const where = sql`WHERE true ${shopWhere(scope)} ${q.q ? sql`AND w.name ILIKE ${likePattern(q.q)}` : none}`;
      const { skip, take } = toSkipTake(q);
      const chartOf = (r: BoReportsSpan) =>
        prisma.$queryRaw<{ key: string; value: number }[]>(sql`SELECT ${dayOf(sql`o."orderedAt"`)} AS key, count(*)::int AS value FROM "Order" o ${shopJoins(sql`o`)} WHERE ${within(sql`o."orderedAt"`, r)} ${shopWhere(scope)} GROUP BY 1`);
      type Row = OrderAgg & { id: string; name: string; logo_url: string | null; plan_slug: string; plan_name: string | null; wilaya_id: number | null; wilaya_code: string | null; wilaya_name: string | null; credits: number };
      const [cur, prev, activeShops, rows, total, series, prevSeries] = await Promise.all([
        this.overviewFigures(range, scope),
        range.previous ? this.overviewFigures(range.previous, scope) : null,
        // « active shop » as the platform overview counts it: not deleted, status active — read today
        one(sql`SELECT count(*)::int AS n FROM "Workspace" w ${planJoins} WHERE w."status" = 'active' ${shopWhere(scope)}`),
        prisma.$queryRaw<Row[]>(sql`
          WITH oa AS (SELECT o."workspaceId" AS ws, ${orderMeasures(range)} FROM "Order" o WHERE ${orderTouched(range)} GROUP BY 1),
               ca AS (SELECT l."workspaceId" AS ws, (-sum(l."credits"))::float8 AS credits FROM "CreditLedger" l WHERE ${isConsumption} AND ${within(sql`l."createdAt"`, range)} GROUP BY 1)
          SELECT w.id, w.name, w."logoUrl" AS logo_url, ${planSlug} AS plan_slug, p.name::text AS plan_name, wi.id AS wilaya_id, wi.code AS wilaya_code, ${wilayaName()} AS wilaya_name,
                 coalesce(oa.orders, 0)::int AS orders, coalesce(oa.ai_orders, 0)::int AS ai_orders, coalesce(oa.ordered_value, 0)::float8 AS ordered_value, coalesce(oa.revenue, 0)::float8 AS revenue,
                 coalesce(oa.shipped, 0)::int AS shipped, coalesce(oa.delivered, 0)::int AS delivered, coalesce(oa.returned, 0)::int AS returned, oa.rating, coalesce(ca.credits, 0)::float8 AS credits
          FROM "Workspace" w ${planJoins} LEFT JOIN "Wilaya" wi ON wi.id = w."senderWilayaId" LEFT JOIN oa ON oa.ws = w.id LEFT JOIN ca ON ca.ws = w.id
          ${where} ORDER BY ${order[s.key]!} ${dir(s.dir)} NULLS LAST, lower(w.name) ASC, w.id ASC LIMIT ${take} OFFSET ${skip}`),
        one(sql`SELECT count(*)::int AS n FROM "Workspace" w ${planJoins} ${where}`),
        chartOf(range),
        range.previous ? chartOf(range.previous) : null,
      ]);
      const cmp = !!range.previous;
      return {
        ...page(
          rows.map(
            (r): BoReportsOverviewRowDto => ({
              id: r.id,
              name: r.name,
              planSlug: r.plan_slug,
              planName: planName(r.plan_name),
              ...picture(r.logo_url),
              wilaya: r.wilaya_id ? { id: r.wilaya_id, code: r.wilaya_code ?? '', name: r.wilaya_name ?? '' } : null,
              orders: num(r.orders),
              deliveredPct: pct(num(r.delivered), num(r.shipped)),
              returnedPct: pct(num(r.returned), num(r.shipped)),
              revenue: num(r.revenue),
              aiOrders: num(r.ai_orders),
              aiPct: pct(num(r.ai_orders), num(r.orders)),
              credits: num(r.credits),
              rating: round1(numOrNull(r.rating)),
            }),
          ),
          total,
          q,
        ),
        meta: {
          range: rangeDto(range),
          previous: range.previous ? rangeDto(range.previous) : null,
          groupBy: null,
          kpis: [
            kpi('activeShops', 'count', activeShops, undefined, cmp),
            kpi('orders', 'count', cur.orders, prev?.orders, cmp),
            kpi('shopRevenue', 'money', cur.shopRevenue, prev?.shopRevenue, cmp),
            kpi('aiOrders', 'count', cur.aiOrders, prev?.aiOrders, cmp),
            kpi('deliveryRate', 'pct', cur.deliveryRate, prev?.deliveryRate, cmp),
            kpi('djaberRevenue', 'money', cur.djaberRevenue, prev?.djaberRevenue, cmp),
            kpi('newShops', 'count', cur.newShops, prev?.newShops, cmp),
            kpi('lostShops', 'count', cur.lostShops, prev?.lostShops, cmp),
            kpi('avgBasket', 'money', cur.avgBasket, prev?.avgBasket, cmp),
            kpi('returnRate', 'pct', cur.returnRate, prev?.returnRate, cmp),
            kpi('messagesIn', 'count', cur.messagesIn, prev?.messagesIn, cmp),
            kpi('rating', 'rating', cur.rating, prev?.rating, cmp),
          ],
          chart: { bucket: 'day', unit: 'count', points: fillPoints(daysOf(range), series, range.previous && prevSeries ? { keys: daysOf(range.previous), rows: prevSeries } : null) },
        },
      };
    });
  }

  // === Boutiques (BO-11b) ================================================================================================
  /** `GET admin/bo/reports/shops` — creations, activity and departures; the new shops per week; one line per shop. */
  async shops(q: BoReportsShopsQuery, now = new Date()): Promise<Answer<BoReportsShopRowDto>> {
    const range = rangeOf(q, now);
    if (q.createdFrom && q.createdTo && q.createdTo < q.createdFrom) throw validationError({ createdTo: 'validation.end_before_start' });
    return sys(async () => {
      const scope: ShopScope = { planSlug: q.planSlug, planId: q.planId, ownerId: q.ownerId, agentState: q.agentState, shopPresetId: q.presetId, shopCourier: q.courier, shopPlatform: q.platform, shopWilayaId: q.wilayaId, createdGte: q.createdFrom ? algiersDayStart(q.createdFrom) : undefined, createdLt: q.createdTo ? algiersDayEnd(q.createdTo) : undefined };
      const s = sortOf(q.sort, ['name', 'plan', 'createdAt', 'orders', 'revenue', 'aiReplies', 'lastActivityAt'], '-revenue');
      const order: Record<string, Sql> = {
        name: sql`lower(w.name)`,
        plan: planSlug,
        createdAt: sql`w."createdAt"`,
        orders: sql`coalesce(oa.orders, 0)`,
        revenue: sql`coalesce(oa.revenue, 0)`,
        aiReplies: sql`coalesce(ra.replies, 0)`,
        lastActivityAt: lastActivity,
      };
      const where = sql`WHERE true ${shopWhere(scope)} ${q.q ? sql`AND w.name ILIKE ${likePattern(q.q)}` : none}`;
      const { skip, take } = toSkipTake(q);
      const created = (r: BoReportsSpan) => one(sql`SELECT count(*)::int AS n FROM "Workspace" w ${planJoins} WHERE ${within(sql`w."createdAt"`, r)} ${shopWhere(scope)}`);
      type Row = { id: string; name: string; logo_url: string | null; plan_slug: string; plan_name: string | null; created_at: Date; orders: number; revenue: number; replies: number; last_activity: Date | null };
      const weekAgo = new Date(now.getTime() - 7 * DAY_MS);
      const [newShops, prevNew, departures, prevDepartures, active7d, noOrders, rows, total, weeks] = await Promise.all([
        created(range),
        range.previous ? created(range.previous) : null,
        one(churnedCount(range, scope)),
        range.previous ? one(churnedCount(range.previous, scope)) : null,
        one(sql`SELECT count(*)::int AS n FROM "Workspace" w ${planJoins} WHERE w."status" = 'active' AND ${lastActivity} >= ${weekAgo} ${shopWhere(scope)}`),
        one(sql`SELECT count(*)::int AS n FROM "Workspace" w ${planJoins} WHERE w."status" = 'active' AND NOT EXISTS (SELECT 1 FROM "Order" o WHERE o."workspaceId" = w.id AND ${within(sql`o."orderedAt"`, range)}) ${shopWhere(scope)}`),
        prisma.$queryRaw<Row[]>(sql`
          WITH oa AS (SELECT o."workspaceId" AS ws, count(*) FILTER (WHERE ${within(sql`o."orderedAt"`, range)})::int AS orders,
                             coalesce(sum(o."total") FILTER (WHERE o."status" = 'delivered' AND ${within(sql`o."deliveredAt"`, range)}), 0)::float8 AS revenue
                      FROM "Order" o WHERE (${within(sql`o."orderedAt"`, range)} OR ${within(sql`o."deliveredAt"`, range)}) GROUP BY 1),
               ra AS (SELECT r."workspaceId" AS ws, count(*)::int AS replies FROM "AiRun" r WHERE ${isReply} AND ${within(sql`r."startedAt"`, range)} GROUP BY 1)
          SELECT w.id, w.name, w."logoUrl" AS logo_url, ${planSlug} AS plan_slug, p.name::text AS plan_name, w."createdAt" AS created_at,
                 coalesce(oa.orders, 0)::int AS orders, coalesce(oa.revenue, 0)::float8 AS revenue, coalesce(ra.replies, 0)::int AS replies, ${lastActivity} AS last_activity
          FROM "Workspace" w ${planJoins} LEFT JOIN oa ON oa.ws = w.id LEFT JOIN ra ON ra.ws = w.id
          ${where} ORDER BY ${order[s.key]!} ${dir(s.dir)} NULLS LAST, lower(w.name) ASC, w.id ASC LIMIT ${take} OFFSET ${skip}`),
        one(sql`SELECT count(*)::int AS n FROM "Workspace" w ${planJoins} ${where}`),
        prisma.$queryRaw<{ key: string; value: number }[]>(sql`SELECT ${dayOf(sql`w."createdAt"`)} AS key, count(*)::int AS value FROM "Workspace" w ${planJoins} WHERE ${within(sql`w."createdAt"`, range)} ${shopWhere(scope)} GROUP BY 1`),
      ]);
      // days ⇒ weeks (Monday to Sunday of Africa/Algiers)
      const perWeek = new Map<string, number>();
      for (const d of weeks) perWeek.set(weekStart(d.key), (perWeek.get(weekStart(d.key)) ?? 0) + num(d.value));
      const cmp = !!range.previous;
      return {
        ...page(
          rows.map((r): BoReportsShopRowDto => ({ id: r.id, name: r.name, ...picture(r.logo_url), planSlug: r.plan_slug, planName: planName(r.plan_name), createdAt: r.created_at.toISOString(), orders: num(r.orders), revenue: num(r.revenue), aiReplies: num(r.replies), lastActivityAt: r.last_activity ? r.last_activity.toISOString() : null })),
          total,
          q,
        ),
        meta: {
          range: rangeDto(range),
          previous: range.previous ? rangeDto(range.previous) : null,
          groupBy: null,
          kpis: [kpi('newShops', 'count', newShops, prevNew, cmp), kpi('departures', 'count', departures, prevDepartures, cmp), kpi('active7d', 'count', active7d, undefined, cmp), kpi('noOrders', 'count', noOrders, undefined, cmp)],
          chart: { bucket: 'week', unit: 'count', points: fillPoints(weeksOf(range), [...perWeek].map(([key, value]) => ({ key, value }))) },
        },
      };
    });
  }

  // === Ventes & commandes (BO-11c) =======================================================================================
  /** `GET admin/bo/reports/sales` — the orders of every shop, from the message to the delivery; one line per wilaya / shop / plan / source. */
  async sales(q: BoReportsSalesQuery, now = new Date()): Promise<Answer<BoReportsSalesRowDto>> {
    const range = rangeOf(q, now);
    return sys(async () => {
      const scope: OrderScope = { workspaceId: q.workspaceId, planSlug: q.planSlug, planId: q.planId, wilayaId: q.wilayaId, source: q.source, courier: q.courier, platform: q.platform, channelId: q.channelId, agentId: q.agentId };
      const dims: Record<BoReportsSalesQuery['groupBy'], { key: Sql; label: Sql; sub: Sql }> = {
        wilaya: { key: sql`coalesce(o."wilayaId"::text, 'none')`, label: sql`max(${wilayaName()})`, sub: sql`max(wi.code)` },
        shop: { key: sql`w.id::text`, label: sql`max(w.name)`, sub: sql`max(p.name::text)` },
        plan: { key: planSlug, label: sql`max(p.name::text)`, sub: sql`NULL::text` },
        source: { key: sql`o."source"::text`, label: sql`NULL::text`, sub: sql`NULL::text` },
      };
      const d = dims[q.groupBy];
      const from = (r: BoReportsSpan): Sql => sql`FROM "Order" o ${shopJoins(sql`o`)} LEFT JOIN "Wilaya" wi ON wi.id = o."wilayaId" WHERE (${within(sql`o."orderedAt"`, r)} OR ${within(sql`o."deliveredAt"`, r)}) ${orderWhere(scope)}`;
      // the logo of the shop, on a line per shop
      const logo = q.groupBy === 'shop' ? sql`max(w."logoUrl")` : sql`NULL::text`;
      const grouped = sql`SELECT ${d.key} AS key, ${d.label} AS label, ${d.sub} AS sub, ${logo} AS logo_url, ${salesMeasures(range)} ${from(range)} GROUP BY 1`;
      const s = sortOf(q.sort, ['label', 'orders', 'confirmedPct', 'deliveredPct', 'returnedPct', 'sales', 'basket'], '-orders');
      const order: Record<string, Sql> = {
        label: sql`lower(coalesce(t.label, t.key))`,
        orders: sql`t.orders`,
        confirmedPct: sql`CASE WHEN t.orders > 0 THEN t.confirmed::float8 / t.orders END`,
        deliveredPct: sql`CASE WHEN t.orders > 0 THEN t.delivered::float8 / t.orders END`,
        returnedPct: sql`CASE WHEN t.orders > 0 THEN t.returned::float8 / t.orders END`,
        sales: sql`t.sales`,
        basket: sql`CASE WHEN t.orders > 0 THEN t.ordered_value / t.orders END`,
      };
      const { skip, take } = toSkipTake(q);
      const totals = (r: BoReportsSpan) => prisma.$queryRaw<SalesAgg[]>(sql`SELECT ${salesMeasures(r)} ${from(r)}`);
      const perDay = (r: BoReportsSpan) => prisma.$queryRaw<{ key: string; value: number }[]>(sql`SELECT ${dayOf(sql`o."orderedAt"`)} AS key, count(*)::int AS value FROM "Order" o ${shopJoins(sql`o`)} WHERE ${within(sql`o."orderedAt"`, r)} ${orderWhere(scope)} GROUP BY 1`);
      type Row = SalesAgg & { key: string; label: string | null; sub: string | null; logo_url: string | null };
      const [rows, total, cur, prev, series, prevSeries] = await Promise.all([
        prisma.$queryRaw<Row[]>(sql`SELECT * FROM (${grouped}) t WHERE true ${lineSearch(q.q)} ORDER BY ${order[s.key]!} ${dir(s.dir)} NULLS LAST, t.key ASC LIMIT ${take} OFFSET ${skip}`),
        one(sql`SELECT count(*)::int AS n FROM (${grouped}) t WHERE true ${lineSearch(q.q)}`),
        totals(range),
        range.previous ? totals(range.previous) : null,
        perDay(range),
        range.previous ? perDay(range.previous) : null,
      ]);
      const figures = (t: SalesAgg | undefined) => ({
        orders: num(t?.orders),
        confirmedPct: pct(num(t?.confirmed), num(t?.orders)),
        deliveredPct: pct(num(t?.delivered), num(t?.orders)),
        returnedPct: pct(num(t?.returned), num(t?.orders)),
        sales: num(t?.sales),
        basket: ratio(num(t?.ordered_value), num(t?.orders)),
      });
      const c = figures(cur[0]);
      const p = prev ? figures(prev[0]) : undefined;
      const cmp = !!range.previous;
      const named = (r: Row) => (q.groupBy === 'plan' ? { label: planName(r.label), sub: null } : q.groupBy === 'shop' ? { label: r.label, sub: planName(r.sub) } : { label: r.label, sub: r.sub });
      return {
        ...page(rows.map((r): BoReportsSalesRowDto => ({ key: r.key, ...named(r), ...picture(r.logo_url), ...figures(r) })), total, q),
        meta: {
          range: rangeDto(range),
          previous: range.previous ? rangeDto(range.previous) : null,
          groupBy: q.groupBy,
          kpis: [
            kpi('orders', 'count', c.orders, p?.orders, cmp),
            kpi('confirmedPct', 'pct', c.confirmedPct, p?.confirmedPct, cmp),
            kpi('deliveredPct', 'pct', c.deliveredPct, p?.deliveredPct, cmp),
            kpi('returnedPct', 'pct', c.returnedPct, p?.returnedPct, cmp),
            kpi('shopRevenue', 'money', c.sales, p?.sales, cmp),
            kpi('avgBasket', 'money', c.basket, p?.basket, cmp),
          ],
          chart: { bucket: 'day', unit: 'count', points: fillPoints(daysOf(range), series, range.previous && prevSeries ? { keys: daysOf(range.previous), rows: prevSeries } : null) },
        },
      };
    });
  }

  // === Clients finaux (BO-11h) ===========================================================================================
  /**
   * `GET admin/bo/reports/customers` — the buyers of the shops as counts: how many, how many new, how many come back,
   * the marks after delivery, one line per wilaya. Never a person: no name, no phone, no address, no identifier.
   */
  async customers(q: BoReportsCustomersQuery, now = new Date()): Promise<Answer<BoReportsCustomersRowDto>> {
    const range = rangeOf(q, now);
    return sys(async () => {
      const shop: ShopScope = { workspaceId: q.workspaceId, planSlug: q.planSlug, planId: q.planId };
      const scope: OrderScope = { ...shop, wilayaId: q.wilayaId, platform: q.platform, rating: q.rating };
      // a filter on the orders (wilaya, network, mark) narrows the buyers too: the tiles count the buyers who have such an
      // order, so that the tiles, the chart and the table always describe the same people (owner's test of 23/12)
      const narrowed = narrowsOrders(scope);
      const ordered = (client: Sql): Sql => (narrowed ? sql`AND EXISTS (SELECT 1 FROM "Order" o WHERE o."clientId" = ${client} ${orderOnly(scope)})` : none);
      const anyShop = !q.workspaceId && !q.planSlug?.length && !q.planId?.length;
      const grouped = sql`
        SELECT o."wilayaId"::text AS key, max(wi.code) AS sub, max(${wilayaName()}) AS label, count(DISTINCT o."clientId")::int AS clients, count(*)::int AS orders,
               count(*) FILTER (WHERE o."status" = 'delivered')::int AS delivered, count(*) FILTER (WHERE o."status" = 'returned')::int AS returned,
               count(DISTINCT o."clientId") FILTER (WHERE cl."orderCount" >= 2)::int AS repeat_buyers, avg(o."reviewRating")::float8 AS rating
        FROM "Order" o ${shopJoins(sql`o`)} JOIN "Client" cl ON cl.id = o."clientId" JOIN "Wilaya" wi ON wi.id = o."wilayaId"
        WHERE ${within(sql`o."orderedAt"`, range)} ${orderWhere(scope)} GROUP BY 1`;
      const s = sortOf(q.sort, ['label', 'clients', 'orders', 'deliveredPct', 'returnedPct', 'returningPct', 'rating'], '-clients');
      const order: Record<string, Sql> = {
        label: sql`lower(t.label)`,
        clients: sql`t.clients`,
        orders: sql`t.orders`,
        deliveredPct: sql`CASE WHEN t.orders > 0 THEN t.delivered::float8 / t.orders END`,
        returnedPct: sql`CASE WHEN t.orders > 0 THEN t.returned::float8 / t.orders END`,
        returningPct: sql`CASE WHEN t.clients > 0 THEN t.repeat_buyers::float8 / t.clients END`,
        rating: sql`t.rating`,
      };
      const { skip, take } = toSkipTake(q);
      // a buyer of a shop: not deleted, not merged into another one, not the placeholder of an unknown sender
      const buyer = sql`cl."deletedAt" IS NULL AND cl."mergedIntoId" IS NULL AND NOT cl."isPlaceholder"`;
      const created = (r: BoReportsSpan) => one(sql`SELECT count(*)::int AS n FROM "Client" cl ${shopJoins(sql`cl`)} WHERE ${buyer} AND ${within(sql`cl."createdAt"`, r)} ${shopWhere(shop)} ${ordered(sql`cl.id`)}`);
      const ratingOf = async (r: BoReportsSpan) =>
        round1(numOrNull((await prisma.$queryRaw<{ n: number | null }[]>(sql`SELECT avg(o."reviewRating")::float8 AS n FROM "Order" o ${shopJoins(sql`o`)} WHERE o."reviewRating" IS NOT NULL AND ${within(sql`o."reviewAnsweredAt"`, r)} ${orderWhere(scope)}`))[0]?.n));
      // a deletion request names a shop at most (no wilaya, no network, no mark): it follows the shop and its offer, and
      // has no figure under a filter on the orders (the tile reads « — », never a number the filter did not narrow)
      const requests = (r: BoReportsSpan): Promise<number | null> =>
        narrowed
          ? Promise.resolve(null)
          : one(sql`SELECT count(*)::int AS n FROM "DataDeletionRequest" dr WHERE ${within(sql`dr."requestedAt"`, r)}
                     ${anyShop ? none : sql`AND EXISTS (SELECT 1 FROM "Workspace" w ${planJoins} WHERE w.id = dr."workspaceId" ${shopWhere(shop, false)})`}`);
      type Row = { key: string; label: string | null; sub: string | null; clients: number; orders: number; delivered: number; returned: number; repeat_buyers: number; rating: number | null };
      const [rows, total, stock, newClients, prevNew, rating, prevRating, blocked, deletions, prevDeletions, marks] = await Promise.all([
        prisma.$queryRaw<Row[]>(sql`SELECT * FROM (${grouped}) t WHERE true ${lineSearch(q.q)} ORDER BY ${order[s.key]!} ${dir(s.dir)} NULLS LAST, t.key ASC LIMIT ${take} OFFSET ${skip}`),
        one(sql`SELECT count(*)::int AS n FROM (${grouped}) t WHERE true ${lineSearch(q.q)}`),
        prisma.$queryRaw<{ clients: number; buyers: number; repeat_buyers: number }[]>(sql`
          SELECT count(*)::int AS clients, count(*) FILTER (WHERE cl."orderCount" >= 1)::int AS buyers, count(*) FILTER (WHERE cl."orderCount" >= 2)::int AS repeat_buyers
          FROM "Client" cl ${shopJoins(sql`cl`)} WHERE ${buyer} ${shopWhere(shop)} ${ordered(sql`cl.id`)}`),
        created(range),
        range.previous ? created(range.previous) : null,
        ratingOf(range),
        range.previous ? ratingOf(range.previous) : null,
        one(sql`SELECT count(*)::int AS n FROM "CustomerBlock" cb ${shopJoins(sql`cb`)} WHERE cb."unblockedAt" IS NULL ${shopWhere(shop)} ${ordered(sql`cb."clientId"`)}`),
        requests(range),
        range.previous ? requests(range.previous) : null,
        prisma.$queryRaw<{ key: string; value: number }[]>(sql`
          SELECT o."reviewRating"::text AS key, count(*)::int AS value FROM "Order" o ${shopJoins(sql`o`)}
          WHERE o."reviewRating" IS NOT NULL AND ${within(sql`o."reviewAnsweredAt"`, range)} ${orderWhere(scope)} GROUP BY 1`),
      ]);
      const cmp = !!range.previous;
      return {
        ...page(
          rows.map(
            (r): BoReportsCustomersRowDto => ({
              key: r.key,
              code: r.sub,
              label: r.label,
              clients: num(r.clients),
              orders: num(r.orders),
              deliveredPct: pct(num(r.delivered), num(r.orders)),
              returnedPct: pct(num(r.returned), num(r.orders)),
              returningPct: pct(num(r.repeat_buyers), num(r.clients)),
              rating: round1(numOrNull(r.rating)),
            }),
          ),
          total,
          q,
        ),
        meta: {
          range: rangeDto(range),
          previous: range.previous ? rangeDto(range.previous) : null,
          groupBy: 'wilaya',
          kpis: [
            kpi('clients', 'count', num(stock[0]?.clients), undefined, cmp),
            kpi('newClients', 'count', newClients, prevNew, cmp),
            kpi('returningPct', 'pct', pct(num(stock[0]?.repeat_buyers), num(stock[0]?.buyers)), undefined, cmp),
            kpi('rating', 'rating', rating, prevRating, cmp),
            kpi('blocked', 'count', blocked, undefined, cmp),
            kpi('deletionRequests', 'count', deletions, prevDeletions, cmp),
          ],
          chart: { bucket: 'category', unit: 'count', points: fillPoints(['1', '2', '3', '4', '5'], marks) },
        },
      };
    });
  }
}
