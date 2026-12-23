// « Rapports » — the tabs built on what the platform does for the shops (docs/specs/15-back-office-v3.md §5.8): IA
// (BO-11d), Livraison (BO-11e), Réseaux sociaux (BO-11f) and Revenus Djaber (BO-11g). Real aggregates of the platform's
// own tables over the chosen `Africa/Algiers` days, computed in SQL at every read.
// Definitions already in use, never a second one: AI replies and the cost of the AI as the platform overview and
// IA › Coûts count them (tokens × the provider price, exchange rate and price of a credit of the pricing version in
// force); parcels as the merchant analytics count them (`day-metrics.ts`: the parcels created in the period plus the
// orders a shop delivered itself, « de la poche » = courier cost above the fee charged); recurring revenue as the
// overview; what is left to receive as « Paiements ». A line is a plan, a shop, a model, a delivery company, a page or an
// offer — never a customer.
import { Injectable } from '@nestjs/common';
import { prisma } from '@djaber/db';
import {
  BO_REPORTS_REVENUE_MONTHS,
  type BoReportsAiMeta,
  type BoReportsAiQuery,
  type BoReportsAiRowDto,
  type BoReportsDeliveryQuery,
  type BoReportsDeliveryRowDto,
  type BoReportsMeta,
  type BoReportsRevenueQuery,
  type BoReportsRevenueRowDto,
  type BoReportsSocialQuery,
  type BoReportsSocialRowDto,
} from '@djaber/shared';
import { page, toSkipTake, type Page } from '../../../core/http/pagination';
import { algiersDayStart } from '../../../core/time/algiers';
import { sys } from '../../admin-ops/admin-ops.util';
import { OWN_DELIVERY } from '../../delivery/own-delivery';
import { creditsToDzd, marginPct, usdToDzd } from '../ai/bo-ai.logic';
import { leftToReceive } from '../payments/bo-payments.util';
import { daysOf, fillPoints, kpi, likePattern, matches, monthsBack, pct, rangeDto, ratio, round1, sortOf, sortPage, type BoReportsSpan } from './bo-reports.logic';
import { picture, rangeOf } from './bo-reports-orders.service';
import { costUsd, dayOf, dir, isReply, lineSearch, none, num, numOrNull, orderWhere, planName, planSlug, shopJoins, shopWhere, sql, within, type OrderScope, type ShopScope, type Sql } from './bo-reports.sql';

type N = { n: number };
const one = async (q: Sql): Promise<number> => num((await prisma.$queryRaw<N[]>(q))[0]?.n);
/** Exchange rate and price of a credit used when no pricing version exists yet (the defaults of the calculator, ADM-06). */
const DEFAULT_RATES = { usdToDzd: 135, creditPriceDzd: 0.9 };
const COURIERS = ['zrexpress', 'yalidine', 'ecotrack', 'manual'];

@Injectable()
export class BoReportsActivityService {
  /** The pricing version in force: exchange rate and price of a credit (today's rates, applied to the whole period). */
  private async rates(now: Date) {
    const pr = await prisma.creditPricing.findFirst({ where: { effectiveAt: { lte: now } }, orderBy: { version: 'desc' }, select: { version: true, usdToDzd: true, creditPriceDzd: true } });
    return { pricingVersion: pr?.version ?? null, usdToDzd: pr ? Number(pr.usdToDzd) : DEFAULT_RATES.usdToDzd, creditPriceDzd: pr ? Number(pr.creditPriceDzd) : DEFAULT_RATES.creditPriceDzd };
  }

  // === IA (BO-11d) =======================================================================================================
  /** `GET admin/bo/reports/ai` — what the AI sells and what it costs; the replies per day; one line per plan / shop / model. */
  async ai(q: BoReportsAiQuery, now = new Date()): Promise<Page<BoReportsAiRowDto> & { meta: BoReportsAiMeta }> {
    const range = rangeOf(q, now);
    return sys(async () => {
      const rates = await this.rates(now);
      const shop: ShopScope = { workspaceId: q.workspaceId, planSlug: q.planSlug, planId: q.planId };
      // an order has no model: with a line per model, or a model filter, the orders of the AI cannot be attributed
      const attributable = q.groupBy !== 'model' && !q.modelId?.length;
      const runWhere = sql`
        ${shopWhere(shop)}
        ${q.modelId?.length ? sql`AND r."modelId" = ANY(${q.modelId}::uuid[])` : none}
        ${q.presetId?.length ? sql`AND EXISTS (SELECT 1 FROM "Agent" ag WHERE ag.id = r."agentId" AND ag."presetId" = ANY(${q.presetId}::uuid[]))` : none}
        ${q.platform?.length ? sql`AND EXISTS (SELECT 1 FROM "Conversation" rc JOIN "Channel" rch ON rch.id = rc."channelId" WHERE rc.id = r."conversationId" AND rch."platform"::text = ANY(${q.platform}::text[]))` : none}
        ${q.agentId?.length ? sql`AND r."agentId" = ANY(${q.agentId}::uuid[])` : none}
        ${q.channelId?.length ? sql`AND EXISTS (SELECT 1 FROM "Conversation" rcc WHERE rcc.id = r."conversationId" AND rcc."channelId" = ANY(${q.channelId}::uuid[]))` : none}`;
      const orderScope: OrderScope = { ...shop, platform: q.platform, agentId: q.agentId, channelId: q.channelId };
      const aiOrderWhere = sql`${orderWhere(orderScope)} ${q.presetId?.length ? sql`AND EXISTS (SELECT 1 FROM "Agent" oag WHERE oag.id = o."agentId" AND oag."presetId" = ANY(${q.presetId}::uuid[]))` : none}`;
      const runFrom = (r: BoReportsSpan): Sql => sql`FROM "AiRun" r JOIN "AiModel" m ON m.id = r."modelId" ${shopJoins(sql`r`)} WHERE ${within(sql`r."startedAt"`, r)} ${runWhere}`;
      const orderFrom = (r: BoReportsSpan): Sql => sql`FROM "Order" o ${shopJoins(sql`o`)} WHERE o."source" = 'ai' AND ${within(sql`o."orderedAt"`, r)} ${aiOrderWhere}`;
      const measures = sql`count(DISTINCT r."workspaceId")::int AS shops, count(*) FILTER (WHERE ${isReply})::int AS replies, coalesce(sum(r."creditsCharged"), 0)::float8 AS credits, ${costUsd} AS cost_usd`;
      const dims: Record<BoReportsAiQuery['groupBy'], { key: Sql; label: Sql; sub: Sql }> = {
        plan: { key: planSlug, label: sql`max(p.name::text)`, sub: sql`NULL::text` },
        shop: { key: sql`w.id::text`, label: sql`max(w.name)`, sub: sql`max(p.name::text)` },
        model: { key: sql`r."modelId"::text`, label: sql`max(m."displayName")`, sub: sql`max(m."modelId")` },
      };
      const d = dims[q.groupBy];
      // the logo of the shop, on a line per shop
      const logo = q.groupBy === 'shop' ? sql`max(w."logoUrl")` : sql`NULL::text`;
      const runs = sql`SELECT ${d.key} AS key, ${d.label} AS label, ${d.sub} AS sub, ${logo} AS logo_url, ${measures} ${runFrom(range)} GROUP BY 1`;
      const merged = attributable
        ? sql`SELECT coalesce(a.key, b.key) AS key, coalesce(a.label, b.label) AS label, coalesce(a.sub, b.sub) AS sub, coalesce(a.logo_url, b.logo_url) AS logo_url, coalesce(a.shops, 0)::int AS shops, coalesce(a.replies, 0)::int AS replies,
                     coalesce(a.credits, 0)::float8 AS credits, coalesce(a.cost_usd, 0)::float8 AS cost_usd, coalesce(b.ai_orders, 0)::int AS ai_orders
              FROM (${runs}) a FULL JOIN (SELECT ${d.key} AS key, ${d.label} AS label, ${d.sub} AS sub, ${logo} AS logo_url, count(*)::int AS ai_orders ${orderFrom(range)} GROUP BY 1) b ON a.key = b.key`
        : sql`SELECT a.key, a.label, a.sub, a.logo_url, a.shops, a.replies, a.credits, a.cost_usd, NULL::int AS ai_orders FROM (${runs}) a`;
      const value = sql`(t.credits * ${rates.creditPriceDzd}::float8)`;
      const s = sortOf(q.sort, ['label', 'shops', 'replies', 'aiOrders', 'ratePct', 'credits', 'cost', 'creditsValue', 'marginPct'], '-cost');
      const order: Record<string, Sql> = {
        label: sql`lower(coalesce(t.label, t.key))`,
        shops: sql`t.shops`,
        replies: sql`t.replies`,
        aiOrders: sql`t.ai_orders`,
        ratePct: sql`CASE WHEN t.replies > 0 THEN t.ai_orders::float8 / t.replies END`,
        credits: sql`t.credits`,
        cost: sql`t.cost_usd`,
        creditsValue: sql`t.credits`,
        marginPct: sql`CASE WHEN ${value} > 0 THEN (${value} - t.cost_usd * ${rates.usdToDzd}::float8) / ${value} END`,
      };
      const { skip, take } = toSkipTake(q);
      type Row = { key: string; label: string | null; sub: string | null; logo_url: string | null; shops: number; replies: number; credits: number; cost_usd: number; ai_orders: number | null };
      type Totals = { replies: number; credits: number; cost_usd: number };
      const figures = async (r: BoReportsSpan) => {
        const [t, orders] = await Promise.all([
          prisma.$queryRaw<Totals[]>(sql`SELECT count(*) FILTER (WHERE ${isReply})::int AS replies, coalesce(sum(r."creditsCharged"), 0)::float8 AS credits, ${costUsd} AS cost_usd ${runFrom(r)}`),
          attributable
            ? prisma.$queryRaw<{ n: number; rating: number | null }[]>(sql`
                SELECT count(*) FILTER (WHERE ${within(sql`o."orderedAt"`, r)})::int AS n,
                       avg(o."reviewRating") FILTER (WHERE o."reviewRating" IS NOT NULL AND ${within(sql`o."reviewAnsweredAt"`, r)})::float8 AS rating
                FROM "Order" o ${shopJoins(sql`o`)} WHERE o."source" = 'ai' AND (${within(sql`o."orderedAt"`, r)} OR ${within(sql`o."reviewAnsweredAt"`, r)}) ${aiOrderWhere}`)
            : null,
        ]);
        const replies = num(t[0]?.replies);
        const usd = num(t[0]?.cost_usd);
        const cost = usdToDzd(usd, rates.usdToDzd);
        const aiOrders = orders ? num(orders[0]?.n) : null;
        return { replies, aiOrders, ratePct: aiOrders === null ? null : pct(aiOrders, replies), rating: orders ? round1(numOrNull(orders[0]?.rating)) : null, cost, usd, costPerOrder: aiOrders === null ? null : ratio(cost, aiOrders, 1) };
      };
      const perDay = (r: BoReportsSpan) => prisma.$queryRaw<{ key: string; value: number }[]>(sql`SELECT ${dayOf(sql`r."startedAt"`)} AS key, count(*) FILTER (WHERE ${isReply})::int AS value ${runFrom(r)} GROUP BY 1`);
      const [rows, total, cur, prev, series, prevSeries] = await Promise.all([
        prisma.$queryRaw<Row[]>(sql`SELECT * FROM (${merged}) t WHERE true ${lineSearch(q.q)} ORDER BY ${order[s.key]!} ${dir(s.dir)} NULLS LAST, t.key ASC LIMIT ${take} OFFSET ${skip}`),
        one(sql`SELECT count(*)::int AS n FROM (${merged}) t WHERE true ${lineSearch(q.q)}`),
        figures(range),
        range.previous ? figures(range.previous) : null,
        perDay(range),
        range.previous ? perDay(range.previous) : null,
      ]);
      const named = (r: Row) => (q.groupBy === 'plan' ? { label: planName(r.label), sub: null } : q.groupBy === 'shop' ? { label: r.label, sub: planName(r.sub) } : { label: r.label, sub: r.sub });
      const cmp = !!range.previous;
      return {
        ...page(
          rows.map((r): BoReportsAiRowDto => {
            const costDzd = usdToDzd(num(r.cost_usd), rates.usdToDzd);
            const creditsValue = creditsToDzd(num(r.credits), rates.creditPriceDzd);
            const aiOrders = r.ai_orders === null ? null : num(r.ai_orders);
            return {
              key: r.key,
              ...named(r),
              ...picture(r.logo_url),
              shops: num(r.shops),
              replies: num(r.replies),
              aiOrders,
              ratePct: aiOrders === null ? null : pct(aiOrders, num(r.replies)),
              credits: num(r.credits),
              costUsd: Math.round(num(r.cost_usd) * 100) / 100,
              costDzd,
              creditsValue,
              marginPct: marginPct(creditsValue, costDzd),
            };
          }),
          total,
          q,
        ),
        meta: {
          range: rangeDto(range),
          previous: range.previous ? rangeDto(range.previous) : null,
          groupBy: q.groupBy,
          rates,
          costUsd: Math.round(cur.usd * 100) / 100,
          kpis: [
            kpi('aiReplies', 'count', cur.replies, prev?.replies, cmp),
            kpi('aiOrders', 'count', cur.aiOrders, prev?.aiOrders, cmp),
            kpi('aiRate', 'pct', cur.ratePct, prev?.ratePct, cmp),
            kpi('aiRating', 'rating', cur.rating, prev?.rating, cmp),
            kpi('aiCost', 'money', cur.cost, prev?.cost, cmp),
            kpi('aiCostPerOrder', 'money', cur.costPerOrder, prev?.costPerOrder, cmp),
          ],
          chart: { bucket: 'day', unit: 'count', points: fillPoints(daysOf(range), series, range.previous && prevSeries ? { keys: daysOf(range.previous), rows: prevSeries } : null) },
        },
      };
    });
  }

  // === Livraison (BO-11e) ================================================================================================
  /** The parcels created in a span (and the orders a shop delivered itself), per delivery company, plus one line of totals (`provider` null). */
  private parcels(r: BoReportsSpan, scope: OrderScope, couriers: string[] | undefined) {
    type Row = { provider: string | null; shops: number; parcels: number; delivered: number; returned: number; failed: number; days_sum: number | null; days_count: number; customer_fees: number; out_of_pocket: number; costed: number };
    const only = couriers?.length ? sql`AND x.provider = ANY(${couriers}::text[])` : none;
    return prisma.$queryRaw<Row[]>(sql`
      SELECT x.provider, count(DISTINCT x.ws)::int AS shops, count(*)::int AS parcels,
             count(*) FILTER (WHERE x.status = 'delivered')::int AS delivered, count(*) FILTER (WHERE x.status = 'returned')::int AS returned, count(*) FILTER (WHERE x.status = 'failed')::int AS failed,
             sum(x.days) FILTER (WHERE x.status = 'delivered')::float8 AS days_sum, count(x.days) FILTER (WHERE x.status = 'delivered')::int AS days_count,
             coalesce(sum(x.customer), 0)::float8 AS customer_fees,
             coalesce(sum(x.cost - x.customer) FILTER (WHERE x.cost > x.customer), 0)::float8 AS out_of_pocket, count(*) FILTER (WHERE x.cost > 0)::int AS costed
      FROM (
        SELECT sh."workspaceId" AS ws, sh."provider"::text AS provider, sh."status"::text AS status, sh."courierCost" AS cost, o."deliveryFee" AS customer,
               (EXTRACT(EPOCH FROM (COALESCE(sh."lastEventAt", sh."updatedAt") - sh."createdAt")) / 86400.0)::float8 AS days
        FROM "Shipment" sh JOIN "Order" o ON o.id = sh."orderId" ${shopJoins(sql`sh`)}
        WHERE sh."status" <> 'cancelled' AND ${within(sql`sh."createdAt"`, r)} ${orderWhere(scope)}
        UNION ALL
        SELECT o."workspaceId" AS ws, 'manual' AS provider, 'delivered' AS status, NULL::int AS cost, o."deliveryFee" AS customer, NULL::float8 AS days
        FROM "Order" o ${shopJoins(sql`o`)}
        WHERE ${OWN_DELIVERY} AND ${within(sql`o."deliveredAt"`, r)} ${orderWhere(scope)}
      ) x WHERE true ${only} GROUP BY GROUPING SETS ((x.provider), ())`);
  }

  /** `GET admin/bo/reports/delivery` — the parcels of every shop, per delivery company. */
  async delivery(q: BoReportsDeliveryQuery, now = new Date()): Promise<Page<BoReportsDeliveryRowDto> & { meta: BoReportsMeta }> {
    const range = rangeOf(q, now);
    return sys(async () => {
      const scope: OrderScope = { workspaceId: q.workspaceId, planSlug: q.planSlug, planId: q.planId, wilayaId: q.wilayaId, mode: q.mode };
      const [cur, prev] = await Promise.all([this.parcels(range, scope, q.courier), range.previous ? this.parcels(range.previous, scope, q.courier) : null]);
      type Agg = (typeof cur)[number];
      const figures = (t: Agg | undefined) => ({
        parcels: num(t?.parcels),
        deliveredPct: pct(num(t?.delivered), num(t?.parcels)),
        returnedPct: pct(num(t?.returned), num(t?.parcels)),
        avgDays: num(t?.days_count) > 0 ? round1(num(t?.days_sum) / num(t?.days_count)) : null,
        customerFees: num(t?.customer_fees),
        outOfPocket: num(t?.costed) > 0 ? num(t?.out_of_pocket) : null,
      });
      const lines = cur.filter((r) => r.provider !== null);
      const all = lines.map((r): BoReportsDeliveryRowDto => {
        const f = figures(r);
        return { key: r.provider!, shops: num(r.shops), parcels: f.parcels, deliveredPct: f.deliveredPct, returnedPct: f.returnedPct, avgDays: f.avgDays, failed: num(r.failed), outOfPocket: f.outOfPocket };
      });
      const s = sortOf(q.sort, ['label', 'shops', 'parcels', 'deliveredPct', 'returnedPct', 'avgDays', 'failed', 'outOfPocket'], '-parcels');
      const picked = sortPage(
        all.filter((r) => matches(q.q, r.key)),
        s,
        (r, k) => (k === 'label' ? r.key : (r[k as keyof BoReportsDeliveryRowDto] as number | null)),
        (r) => r.key,
        q,
      );
      const c = figures(cur.find((r) => r.provider === null));
      const p = prev ? figures(prev.find((r) => r.provider === null)) : undefined;
      const cmp = !!range.previous;
      const byProvider = new Map(lines.map((r) => [r.provider!, num(r.parcels)]));
      return {
        ...page(picked.rows, picked.total, q),
        meta: {
          range: rangeDto(range),
          previous: range.previous ? rangeDto(range.previous) : null,
          groupBy: 'courier',
          kpis: [
            kpi('parcels', 'count', c.parcels, p?.parcels, cmp),
            kpi('parcelsDeliveredPct', 'pct', c.deliveredPct, p?.deliveredPct, cmp),
            kpi('parcelsReturnedPct', 'pct', c.returnedPct, p?.returnedPct, cmp),
            kpi('avgDays', 'days', c.avgDays, p?.avgDays, cmp),
            kpi('customerFees', 'money', c.customerFees, p?.customerFees, cmp),
            kpi('outOfPocket', 'money', c.outOfPocket, p?.outOfPocket, cmp),
          ],
          // one bar per delivery company that carried a parcel, the biggest first
          chart: { bucket: 'category', unit: 'count', points: [...COURIERS.filter((k) => byProvider.has(k)), ...[...byProvider.keys()].filter((k) => !COURIERS.includes(k))].map((key) => ({ key, value: byProvider.get(key) ?? 0, previous: null })).sort((a, b) => b.value - a.value) },
        },
      };
    });
  }

  // === Réseaux sociaux (BO-11f) ==========================================================================================
  /** `GET admin/bo/reports/social` — messages received and answered, per network and per page; the hours customers write at. */
  async social(q: BoReportsSocialQuery, now = new Date()): Promise<Page<BoReportsSocialRowDto> & { meta: BoReportsMeta }> {
    const range = rangeOf(q, now);
    return sys(async () => {
      const shop: ShopScope = { workspaceId: q.workspaceId, planSlug: q.planSlug, planId: q.planId };
      // what narrows the pages: their network, the pages picked, the AI agent that answers on them
      const net = sql`
        ${q.platform?.length ? sql`AND ch."platform"::text = ANY(${q.platform}::text[])` : none}
        ${q.channelId?.length ? sql`AND ch.id = ANY(${q.channelId}::uuid[])` : none}
        ${q.agentId?.length ? sql`AND EXISTS (SELECT 1 FROM "AgentChannel" ach WHERE ach."channelId" = ch.id AND ach."agentId" = ANY(${q.agentId}::uuid[]))` : none}`;
      const measures = sql`
        count(*) FILTER (WHERE m."direction" = 'in')::int AS messages, count(*) FILTER (WHERE m."author" = 'ai')::int AS ai, count(*) FILTER (WHERE m."author" = 'human')::int AS human,
        count(DISTINCT m."conversationId") FILTER (WHERE m."direction" = 'in')::int AS conversations`;
      const msgFrom = (r: BoReportsSpan): Sql => sql`FROM "Message" m JOIN "Conversation" c ON c.id = m."conversationId" JOIN "Channel" ch ON ch.id = c."channelId" ${shopJoins(sql`m`)} WHERE ${within(sql`m."sentAt"`, r)} ${shopWhere(shop)} ${net}`;
      type Agg = { platform: string | null; messages: number; ai: number; human: number; conversations: number };
      const figures = async (r: BoReportsSpan) => {
        const [byNet, window] = await Promise.all([
          prisma.$queryRaw<Agg[]>(sql`SELECT ch."platform"::text AS platform, ${measures} ${msgFrom(r)} GROUP BY GROUPING SETS ((ch."platform"), ())`),
          // a reply the AI could not send because Meta's 24 h window was closed (`flags` of the run), among its reply runs
          prisma.$queryRaw<{ skipped: number; runs: number }[]>(sql`
            SELECT count(*) FILTER (WHERE 'outside_window' = ANY(r."flags"))::int AS skipped, count(*)::int AS runs
            FROM "AiRun" r ${shopJoins(sql`r`)} LEFT JOIN "Conversation" c ON c.id = r."conversationId" LEFT JOIN "Channel" ch ON ch.id = c."channelId"
            WHERE r."kind" = 'reply' AND ${within(sql`r."startedAt"`, r)} ${shopWhere(shop)} ${net}`),
        ]);
        const all = byNet.find((x) => x.platform === null);
        const of = (k: string) => num(byNet.find((x) => x.platform === k)?.messages);
        return {
          messagesIn: num(all?.messages),
          aiPct: pct(num(all?.ai), num(all?.ai) + num(all?.human)),
          conversations: num(all?.conversations),
          facebookPct: pct(of('facebook'), num(all?.messages)),
          instagramPct: pct(of('instagram'), num(all?.messages)),
          outsideWindowPct: pct(num(window[0]?.skipped), num(window[0]?.runs)),
        };
      };
      const s = sortOf(q.sort, ['name', 'platform', 'messages', 'aiPct', 'conversations', 'orders', 'ratePct'], '-messages');
      const order: Record<string, Sql> = {
        name: sql`lower(ch.name)`,
        platform: sql`ch."platform"::text`,
        messages: sql`coalesce(ma.messages, 0)`,
        aiPct: sql`CASE WHEN coalesce(ma.ai, 0) + coalesce(ma.human, 0) > 0 THEN ma.ai::float8 / (ma.ai + ma.human) END`,
        conversations: sql`coalesce(ma.conversations, 0)`,
        orders: sql`coalesce(oa.orders, 0)`,
        ratePct: sql`CASE WHEN coalesce(ma.conversations, 0) > 0 THEN coalesce(oa.orders, 0)::float8 / ma.conversations END`,
      };
      const search = q.q ? sql`AND (ch.name ILIKE ${likePattern(q.q)} OR w.name ILIKE ${likePattern(q.q)})` : none;
      // the pages connected today, and the ones that received a message in the period before they were disconnected
      const where = sql`WHERE (ch."status" <> 'disconnected' OR coalesce(ma.messages, 0) > 0) ${shopWhere(shop)} ${net} ${search}`;
      const withs = sql`
        WITH ma AS (SELECT c."channelId" AS ch, ${measures} FROM "Message" m JOIN "Conversation" c ON c.id = m."conversationId" WHERE ${within(sql`m."sentAt"`, range)} GROUP BY 1),
             oa AS (SELECT o."channelId" AS ch, count(*)::int AS orders FROM "Order" o WHERE o."channelId" IS NOT NULL AND ${within(sql`o."orderedAt"`, range)} GROUP BY 1)`;
      const from = sql`FROM "Channel" ch ${shopJoins(sql`ch`)} LEFT JOIN ma ON ma.ch = ch.id LEFT JOIN oa ON oa.ch = ch.id ${where}`;
      const { skip, take } = toSkipTake(q);
      type Row = { id: string; name: string; avatar_url: string | null; platform: string; ws_id: string; ws_name: string; messages: number; ai: number; human: number; conversations: number; orders: number };
      const [rows, total, cur, prev, hours] = await Promise.all([
        prisma.$queryRaw<Row[]>(sql`
          ${withs}
          SELECT ch.id, ch.name, ch."avatarUrl" AS avatar_url, ch."platform"::text AS platform, w.id AS ws_id, w.name AS ws_name, coalesce(ma.messages, 0)::int AS messages, coalesce(ma.ai, 0)::int AS ai, coalesce(ma.human, 0)::int AS human,
                 coalesce(ma.conversations, 0)::int AS conversations, coalesce(oa.orders, 0)::int AS orders
          ${from} ORDER BY ${order[s.key]!} ${dir(s.dir)} NULLS LAST, lower(ch.name) ASC, ch.id ASC LIMIT ${take} OFFSET ${skip}`),
        one(sql`${withs} SELECT count(*)::int AS n ${from}`),
        figures(range),
        range.previous ? figures(range.previous) : null,
        prisma.$queryRaw<{ key: string; value: number }[]>(sql`SELECT EXTRACT(HOUR FROM m."sentAt" + interval '1 hour')::int::text AS key, count(*)::int AS value ${msgFrom(range)} AND m."direction" = 'in' GROUP BY 1`),
      ]);
      const cmp = !!range.previous;
      return {
        ...page(
          rows.map(
            (r): BoReportsSocialRowDto => ({
              id: r.id,
              name: r.name,
              ...(r.avatar_url ? { avatarUrl: r.avatar_url } : {}),
              platform: r.platform,
              shop: { id: r.ws_id, name: r.ws_name },
              messages: num(r.messages),
              aiPct: pct(num(r.ai), num(r.ai) + num(r.human)),
              conversations: num(r.conversations),
              orders: num(r.orders),
              ratePct: pct(num(r.orders), num(r.conversations)),
            }),
          ),
          total,
          q,
        ),
        meta: {
          range: rangeDto(range),
          previous: range.previous ? rangeDto(range.previous) : null,
          groupBy: 'page',
          kpis: [
            kpi('messagesIn', 'count', cur.messagesIn, prev?.messagesIn, cmp),
            kpi('aiAnsweredPct', 'pct', cur.aiPct, prev?.aiPct, cmp),
            kpi('conversations', 'count', cur.conversations, prev?.conversations, cmp),
            kpi('facebookPct', 'pct', cur.facebookPct, prev?.facebookPct, cmp),
            kpi('instagramPct', 'pct', cur.instagramPct, prev?.instagramPct, cmp),
            kpi('outsideWindowPct', 'pct', cur.outsideWindowPct, prev?.outsideWindowPct, cmp),
          ],
          chart: { bucket: 'hour', unit: 'count', points: fillPoints(Array.from({ length: 24 }, (_, h) => String(h)), hours) },
        },
      };
    });
  }

  // === Revenus Djaber (BO-11g) ===========================================================================================
  /** `GET admin/bo/reports/revenue` — what the platform receives, per offer; the revenue of the last months. */
  async revenue(q: BoReportsRevenueQuery, now = new Date()): Promise<Page<BoReportsRevenueRowDto> & { meta: BoReportsMeta }> {
    const range = rangeOf(q, now);
    return sys(async () => {
      const rates = await this.rates(now);
      const shop: ShopScope = { workspaceId: q.workspaceId, shopWilayaId: q.wilayaId };
      // the offer of a payment or of an invoice: the plan and cycle of the subscription it bills, or the credit packs
      const offerJoins = sql`LEFT JOIN "Subscription" isub ON isub.id = inv."subscriptionId" LEFT JOIN "Plan" ip ON ip.id = isub."planId"`;
      const kind = sql`CASE WHEN inv."kind" = 'credit_pack' THEN 'packs' WHEN ip.slug IS NOT NULL THEN 'plan' ELSE 'other' END`;
      const offerWhere = sql`
        ${shopWhere(shop, false)}
        ${q.planSlug?.length ? sql`AND ip.slug = ANY(${q.planSlug}::text[])` : none}
        ${q.planId?.length ? sql`AND ip.id = ANY(${q.planId}::uuid[])` : none}
        ${q.method?.length ? sql`AND inv."method"::text = ANY(${q.method}::text[])` : none}`;
      const paidFrom = (r: { gte: Date; lt: Date }): Sql => sql`
        FROM "BillingPayment" bp JOIN "Workspace" w ON w.id = bp."workspaceId" LEFT JOIN "Invoice" inv ON inv.id = bp."invoiceId" ${offerJoins}
        WHERE bp."status" = 'paid' AND ${within(sql`bp."paidAt"`, r)} ${offerWhere}`;
      type Offer = { kind: 'plan' | 'packs' | 'other'; slug: string | null; plan_name: string | null; cycle: string | null };
      const paid = (r: BoReportsSpan) =>
        prisma.$queryRaw<(Offer & { shops: number; revenue: number })[]>(sql`
          SELECT ${kind} AS kind, ip.slug, max(ip.name::text) AS plan_name, isub."billingCycle"::text AS cycle, count(DISTINCT bp."workspaceId")::int AS shops, coalesce(sum(bp."amount"), 0)::float8 AS revenue
          ${paidFrom(r)} GROUP BY 1, 2, 4`);
      // subscriptions started / shops gone back to the free plan are not tied to a way of paying: left out under that filter
      const planOnly = sql`${shopWhere(shop, false)} ${q.planSlug?.length ? sql`AND np.slug = ANY(${q.planSlug}::text[])` : none} ${q.planId?.length ? sql`AND np.id = ANY(${q.planId}::uuid[])` : none}`;
      const months = monthsBack(range.to, BO_REPORTS_REVENUE_MONTHS);
      const chartFrom = { gte: algiersDayStart(`${months[0]}-01`), lt: range.lt };
      // the cost of the AI follows the filters like the other tiles (owner's test of 23/12): under an offer it is the cost
      // of the shops that are on that offer today; a way of paying says nothing of a reply, so the tile has no figure then
      const costScope: ShopScope = { ...shop, planSlug: q.planSlug, planId: q.planId };
      const aiCost = async (r: BoReportsSpan): Promise<number | null> =>
        q.method?.length
          ? null
          : usdToDzd(num((await prisma.$queryRaw<N[]>(sql`SELECT ${costUsd} AS n FROM "AiRun" r JOIN "AiModel" m ON m.id = r."modelId" ${shopJoins(sql`r`)} WHERE ${within(sql`r."startedAt"`, r)} ${shopWhere(costScope, false)}`))[0]?.n), rates.usdToDzd);
      const [cur, prev, unpaid, started, gone, mrr, cost, prevCost, perMonth] = await Promise.all([
        paid(range),
        range.previous ? paid(range.previous) : null,
        // what is left to receive on the invoices that are unpaid today (their amount minus what was already paid on them)
        prisma.$queryRaw<(Offer & { amount: number; paid: number })[]>(sql`
          SELECT ${kind} AS kind, ip.slug, max(ip.name::text) AS plan_name, isub."billingCycle"::text AS cycle, coalesce(sum(inv."amount"), 0)::float8 AS amount, coalesce(sum(got.sum), 0)::float8 AS paid
          FROM "Invoice" inv JOIN "Workspace" w ON w.id = inv."workspaceId" ${offerJoins}
          LEFT JOIN LATERAL (SELECT sum(bp."amount") AS sum FROM "BillingPayment" bp WHERE bp."invoiceId" = inv.id AND bp."status" = 'paid') got ON true
          WHERE inv."status" = 'unpaid' ${offerWhere} GROUP BY 1, 2, 4`),
        q.method?.length
          ? null
          : prisma.$queryRaw<{ slug: string; plan_name: string | null; cycle: string; n: number }[]>(sql`
              SELECT np.slug, max(np.name::text) AS plan_name, ns."billingCycle"::text AS cycle, count(*)::int AS n
              FROM "Subscription" ns JOIN "Plan" np ON np.id = ns."planId" JOIN "Workspace" w ON w.id = ns."workspaceId"
              WHERE np.slug <> 'free' AND ${within(sql`ns."createdAt"`, range)} ${planOnly} GROUP BY 1, 3`),
        // departures as the platform overview counts them, attributed to the paid plan the shop was on just before
        q.method?.length
          ? null
          : prisma.$queryRaw<{ slug: string; plan_name: string | null; cycle: string; n: number }[]>(sql`
              SELECT np.slug, max(np.name::text) AS plan_name, was."billingCycle"::text AS cycle, count(*)::int AS n
              FROM "Subscription" cs JOIN "Plan" cp ON cp.id = cs."planId" JOIN "Workspace" w ON w.id = cs."workspaceId"
              JOIN LATERAL (SELECT os."planId", os."billingCycle" FROM "Subscription" os JOIN "Plan" op ON op.id = os."planId"
                            WHERE os."workspaceId" = cs."workspaceId" AND op.slug <> 'free' AND os."createdAt" < cs."createdAt" ORDER BY os."createdAt" DESC LIMIT 1) was ON true
              JOIN "Plan" np ON np.id = was."planId"
              WHERE cp.slug = 'free' AND ${within(sql`cs."createdAt"`, range)} ${planOnly} GROUP BY 1, 3`),
        // recurring revenue as the platform overview computes it: the paying subscriptions that run today, a yearly one counted for a twelfth
        one(sql`
          SELECT coalesce(sum(CASE WHEN ms."billingCycle" = 'yearly' THEN round(ms."appliedPrice" / 12.0) ELSE ms."appliedPrice" END), 0)::float8 AS n
          FROM "Subscription" ms JOIN "Plan" np ON np.id = ms."planId" JOIN "Workspace" w ON w.id = ms."workspaceId"
          WHERE ms."status" IN ('active', 'dunning') AND ms."billingCycle" <> 'none' ${planOnly}`),
        aiCost(range),
        range.previous ? aiCost(range.previous) : null,
        prisma.$queryRaw<{ key: string; value: number }[]>(sql`SELECT to_char(bp."paidAt" + interval '1 hour', 'YYYY-MM') AS key, coalesce(sum(bp."amount"), 0)::float8 AS value ${paidFrom(chartFrom)} GROUP BY 1`),
      ]);
      const keyOf = (o: { kind: string; slug: string | null; cycle: string | null }) => (o.kind === 'plan' ? `plan:${o.slug}:${o.cycle ?? 'none'}` : o.kind);
      const lines = new Map<string, BoReportsRevenueRowDto>();
      const line = (o: Offer): BoReportsRevenueRowDto => {
        const key = keyOf(o);
        let row = lines.get(key);
        if (!row) lines.set(key, (row = { key, kind: o.kind, planSlug: o.kind === 'plan' ? o.slug : null, label: o.kind === 'plan' ? planName(o.plan_name) : null, cycle: o.kind === 'plan' ? (o.cycle ?? 'none') : null, shops: 0, revenue: 0, sharePct: null, unpaid: null, newSubs: o.kind === 'plan' ? 0 : null, departures: o.kind === 'plan' ? 0 : null }));
        return row;
      };
      for (const r of cur) {
        const row = line(r);
        row.shops = num(r.shops);
        row.revenue = num(r.revenue);
      }
      for (const r of unpaid) line(r).unpaid = leftToReceive(num(r.amount), num(r.paid));
      for (const r of started ?? []) line({ kind: 'plan', slug: r.slug, plan_name: r.plan_name, cycle: r.cycle }).newSubs = num(r.n);
      for (const r of gone ?? []) line({ kind: 'plan', slug: r.slug, plan_name: r.plan_name, cycle: r.cycle }).departures = num(r.n);
      const sum = (rows: { kind: string; revenue: number }[] | null, only?: string) => (rows ? rows.filter((r) => !only || r.kind === only).reduce((n, r) => n + num(r.revenue), 0) : undefined);
      const total = sum(cur) ?? 0;
      const all = [...lines.values()].map((r) => ({ ...r, sharePct: pct(r.revenue, total), ...(q.method?.length ? { newSubs: null, departures: null } : {}) }));
      const s = sortOf(q.sort, ['label', 'shops', 'revenue', 'sharePct', 'unpaid', 'newSubs', 'departures'], '-revenue');
      const picked = sortPage(
        all.filter((r) => matches(q.q, r.label, r.planSlug, r.kind)),
        s,
        (r, k) => (k === 'label' ? (r.label ?? r.kind) : (r[k as keyof BoReportsRevenueRowDto] as number | null)),
        (r) => r.key,
        q,
      );
      const cmp = !!range.previous;
      return {
        ...page(picked.rows, picked.total, q),
        meta: {
          range: rangeDto(range),
          previous: range.previous ? rangeDto(range.previous) : null,
          groupBy: 'offer',
          kpis: [
            kpi('djaberRevenue', 'money', total, sum(prev), cmp),
            kpi('subscriptionsRevenue', 'money', sum(cur, 'plan') ?? 0, sum(prev, 'plan'), cmp),
            kpi('packsRevenue', 'money', sum(cur, 'packs') ?? 0, sum(prev, 'packs'), cmp),
            kpi('unpaid', 'money', unpaid.reduce((n, r) => n + leftToReceive(num(r.amount), num(r.paid)), 0), undefined, cmp),
            kpi('mrr', 'money', q.method?.length ? null : mrr, undefined, cmp),
            kpi('aiCost', 'money', cost, prevCost, cmp),
          ],
          chart: { bucket: 'month', unit: 'money', points: fillPoints(months, perMonth) },
        },
      };
    });
  }
}
