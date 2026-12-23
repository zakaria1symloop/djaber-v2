// Figures of the « IA » area (docs/specs/15-back-office-v3.md §5.6): Consommation (BO-09c), Coûts (BO-09d), Qualité des
// réponses (BO-09f), Apprentissage (BO-09h) and the pricing versions of the Calculateur (BO-09e). Real aggregates of the
// platform's own tables over the chosen `Africa/Algiers` days — `AiRun` (tokens, credits charged, outcome, delay),
// `AiModel` (provider prices), `CreditPricing` (exchange rate, price of a credit), `Report` (AI messages reported),
// `Message.customerReaction`, `Order.source = ai`, `AgentInsight`, `AgentFaq`. Nothing is stored or incremented, and no
// customer name, phone or message leaves: a line is a day, a model, a use, a provider, a plan, a shop or an agent.
import { Injectable } from '@nestjs/common';
import { Prisma, prisma } from '@djaber/db';
import type {
  BoAiCostMeta,
  BoAiCostRowDto,
  BoAiCostsQuery,
  BoAiLearningMeta,
  BoAiLearningQuery,
  BoAiLearningRowDto,
  BoAiLineRef,
  BoAiPricingVersionDto,
  BoAiPricingVersionsQuery,
  BoAiQualityMeta,
  BoAiQualityQuery,
  BoAiQualityRowDto,
  BoAiUsageMeta,
  BoAiUsageQuery,
  BoAiUsageRowDto,
} from '@djaber/shared';
import { validationError } from '../../../core/errors/app.exception';
import { page, toSkipTake, type Page } from '../../../core/http/pagination';
import { freePlanName, pickLocal, userSelect } from '../../admin-core/admin.util';
import { AdminBillingCatalogService } from '../../admin-core/billing-admin.service';
import { sys } from '../../admin-ops/admin-ops.util';
import { boAiRange, creditsToDzd, fillDays, isRangeError, likePattern, marginPct, perRunCentimes, sharePct, sortOf, usdToDzd, type BoAiRange } from './bo-ai.logic';

type Sql = Prisma.Sql;
const sql = Prisma.sql;
const none = Prisma.empty;
const n = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const dir = (d: 'asc' | 'desc'): Sql => (d === 'desc' ? sql`DESC` : sql`ASC`);

/** Exchange rate and price of a credit used when no pricing version exists yet (the defaults of the calculator, ADM-06). */
const DEFAULT_RATES = { usdToDzd: 135, creditPriceDzd: 0.9 };

type ShopScope = { q?: string; workspaceId?: string; planSlug?: string[]; planId?: string[]; agentId?: string[]; presetId?: string[] };
type RunScope = ShopScope & { modelId?: string[]; providerId?: string[]; channelId?: string[]; platform?: string[]; use?: string[] };
const uuids = (ids: string[]): Sql => sql`ANY(${ids}::uuid[])`;

/** The shop of a row and the plan it is on today (at most one current subscription per shop — partial unique index). */
const shopJoins = (owner: Sql): Sql => sql`
  JOIN "Workspace" w ON w.id = ${owner}."workspaceId"
  LEFT JOIN "Subscription" s ON s."workspaceId" = ${owner}."workspaceId" AND s.status IN ('trial', 'active', 'dunning')
  LEFT JOIN "Plan" p ON p.id = s."planId"`;
/** A call with its model, its provider, its agent, the page its conversation belongs to (none for a test or a generation) and its shop. */
const runJoins: Sql = sql`
  JOIN "AiModel" m ON m.id = r."modelId"
  JOIN "AiProvider" pv ON pv.id = r."providerId"
  LEFT JOIN "Agent" a ON a.id = r."agentId"
  LEFT JOIN "Conversation" cv ON cv.id = r."conversationId"
  LEFT JOIN "Channel" ch ON ch.id = cv."channelId"
  ${shopJoins(sql`r`)}`;
const planSlug: Sql = sql`coalesce(p.slug, 'free')`;
/** Id of the plan the shop is on today; a shop without a running subscription is on the free plan. */
const planId: Sql = sql`coalesce(p.id, (SELECT fp.id FROM "Plan" fp WHERE fp.slug = 'free'))`;
/**
 * The filters by relation every list of the area shares: the shop, its plan (slug or id), the agent (`agentCol`: the
 * column that carries the agent on the counted row) and the agent template that agent was created from (`a` = its agent).
 */
const shopScope = (s: ShopScope, owner: Sql, agentCol: Sql = sql`${owner}."agentId"`): Sql => sql`
  ${s.workspaceId ? sql`AND ${owner}."workspaceId" = ${s.workspaceId}::uuid` : none}
  ${s.planSlug?.length ? sql`AND ${planSlug} = ANY(${s.planSlug}::text[])` : none}
  ${s.planId?.length ? sql`AND ${planId} = ${uuids(s.planId)}` : none}
  ${s.agentId?.length ? sql`AND ${agentCol} = ${uuids(s.agentId)}` : none}
  ${s.presetId?.length ? sql`AND a."presetId" = ${uuids(s.presetId)}` : none}`;
/** `shopScope` + the search on the name of the shop or of the agent (lists counted on rows that carry an agent `a`). */
const shopWhere = (s: ShopScope, owner: Sql): Sql => sql`
  ${shopScope(s, owner)}
  ${s.q ? sql`AND (w.name ILIKE ${likePattern(s.q)} OR a.name ILIKE ${likePattern(s.q)})` : none}`;
/** The filters of a list counted on the calls to the AI: `shopScope`, the model, its provider, the page, the network, the use; the search reads the shop, the agent, the page and the model. */
const runWhere = (s: RunScope): Sql => sql`
  ${shopScope(s, sql`r`)}
  ${s.q ? sql`AND (w.name ILIKE ${likePattern(s.q)} OR a.name ILIKE ${likePattern(s.q)} OR ch.name ILIKE ${likePattern(s.q)} OR m."displayName" ILIKE ${likePattern(s.q)})` : none}
  ${s.modelId?.length ? sql`AND r."modelId" = ${uuids(s.modelId)}` : none}
  ${s.providerId?.length ? sql`AND r."providerId" = ${uuids(s.providerId)}` : none}
  ${s.channelId?.length ? sql`AND ch.id = ${uuids(s.channelId)}` : none}
  ${s.platform?.length ? sql`AND ch."platform"::text = ANY(${s.platform}::text[])` : none}
  ${s.use?.length ? sql`AND r."kind"::text = ANY(${s.use}::text[])` : none}`;
/** The orders the AI created (`Order.source = ai`) under the filters an order can follow: the shop, its plan, the agent, the agent template, the page, the network. */
const orderJoins: Sql = sql`LEFT JOIN "Agent" a ON a.id = o."agentId" LEFT JOIN "Channel" ch ON ch.id = o."channelId" ${shopJoins(sql`o`)}`;
const orderWhere = (s: RunScope, range: BoAiRange): Sql => sql`
  WHERE o."source" = 'ai' AND ${within(sql`o."createdAt"`, range)} ${shopScope(s, sql`o`)}
  ${s.q ? sql`AND (w.name ILIKE ${likePattern(s.q)} OR a.name ILIKE ${likePattern(s.q)} OR ch.name ILIKE ${likePattern(s.q)})` : none}
  ${s.channelId?.length ? sql`AND o."channelId" = ${uuids(s.channelId)}` : none}
  ${s.platform?.length ? sql`AND ch."platform"::text = ANY(${s.platform}::text[])` : none}`;
/** The column of an order a shop / agent / page line is keyed by; the other groupings have no order of their own. */
const ORDER_KEYS: Partial<Record<string, Sql>> = { shop: sql`o."workspaceId"::text`, agent: sql`o."agentId"::text`, page: sql`o."channelId"::text` };
/** The AI messages reported in the period, joined to the answer they point at (the report names the answer itself, or the message that carries it). */
const flaggedFrom = (range: BoAiRange, scope: Sql): Sql => sql`FROM "Report" rp LEFT JOIN "Message" fm ON fm.id = rp."messageId" JOIN "AiRun" r ON r.id = coalesce(rp."aiRunId", fm."aiRunId") ${runJoins}
  WHERE rp."type" = 'ai_message' AND ${within(sql`rp."createdAt"`, range)} ${scope}`;
const within = (col: Sql, range: BoAiRange): Sql => sql`${col} >= ${range.gte} AND ${col} < ${range.lt}`;
/** `Africa/Algiers` day of a stored UTC instant (UTC+1, no DST). */
const dayOf = (col: Sql): Sql => sql`to_char(${col} + interval '1 hour', 'YYYY-MM-DD')`;
/** USD cost of the selected runs: tokens × the provider price of their model (USD per million tokens). */
const costSum: Sql = sql`sum((r."inputTokens" * m."inputPricePerM" + r."outputTokens" * m."outputPricePerM") / 1000000.0)`;
const costUsd: Sql = sql`coalesce(${costSum}, 0)`;

/** How a line of a run-based table is keyed, named (`label`, `sub`), pictured (`image`) and sorted by name. */
type Dim = { key: Sql; label: Sql; sub: Sql; image?: Sql; where?: Sql };
const RUN_DIMS: Record<'day' | 'model' | 'use' | 'provider' | 'shop' | 'plan' | 'agent' | 'page', Dim> = {
  day: { key: dayOf(sql`r."startedAt"`), label: sql`NULL::text`, sub: sql`NULL::text` },
  model: { key: sql`r."modelId"::text`, label: sql`max(m."displayName")`, sub: sql`max(pv."displayName")` },
  use: { key: sql`r."kind"::text`, label: sql`NULL::text`, sub: sql`NULL::text` },
  provider: { key: sql`r."providerId"::text`, label: sql`max(pv."displayName")`, sub: sql`NULL::text` },
  shop: { key: sql`r."workspaceId"::text`, label: sql`max(w.name)`, sub: sql`max(p.name::text)`, image: sql`max(w."logoUrl")` },
  plan: { key: planSlug, label: sql`max(p.name::text)`, sub: sql`NULL::text` },
  agent: { key: sql`r."agentId"::text`, label: sql`max(a.name)`, sub: sql`max(w.name)`, image: sql`max(w."logoUrl")`, where: sql`AND r."agentId" IS NOT NULL` },
  page: { key: sql`ch.id::text`, label: sql`max(ch.name)`, sub: sql`max(w.name)`, image: sql`max(ch."avatarUrl")`, where: sql`AND ch.id IS NOT NULL` },
};
/** `key`, `label`, `sub` and what tells the line apart on the screen: its picture, its shop, its plan. */
const dimSelect = (d: Dim): Sql => sql`${d.key} AS key, ${d.label} AS label, ${d.sub} AS sub, ${d.image ?? sql`NULL::text`} AS image, max(r."workspaceId"::text) AS workspace_id, max(${planId}::text) AS plan_id`;
type DimRow = { key: string; label: string | null; sub: string | null; image: string | null; workspace_id: string | null; plan_id: string | null };
const OF_A_SHOP = ['shop', 'agent', 'page'];
/** The picture, the shop and the plan of a line, kept only for the groupings they mean something for. */
const lineRef = (group: string, r: Pick<DimRow, 'image' | 'workspace_id' | 'plan_id'>): BoAiLineRef => ({
  imageUrl: OF_A_SHOP.includes(group) ? (r.image ?? null) : null,
  workspaceId: OF_A_SHOP.includes(group) ? r.workspace_id : null,
  planId: group === 'plan' ? r.plan_id : null,
});

/** A plan name is stored as `{ fr, ar, en }`: read in the administrator's language; no subscription ⇒ the free plan. */
const planName = (json: string | null): string => {
  if (!json) return freePlanName();
  try {
    return pickLocal(JSON.parse(json)) || freePlanName();
  } catch {
    return json;
  }
};
/** `label` / `sub` of a line as the screen reads them (a plan name in the administrator's language). */
const named = (group: string, r: { label: string | null; sub: string | null }): { label: string | null; sub: string | null } =>
  group === 'plan' ? { label: planName(r.label), sub: null } : group === 'shop' ? { label: r.label, sub: planName(r.sub) } : { label: r.label, sub: r.sub };

@Injectable()
export class BoAiStatsService {
  private range(q: { period: '7d' | '30d' | '90d'; from?: string; to?: string }, now: Date): BoAiRange {
    const r = boAiRange(q, now);
    if (isRangeError(r)) throw validationError({ [r.field]: r.key });
    return r;
  }

  /** The pricing version in force: exchange rate and price of a credit (today's rates, applied to the whole period). */
  private async rates(now: Date) {
    const pr = await prisma.creditPricing.findFirst({ where: { effectiveAt: { lte: now } }, orderBy: { version: 'desc' }, select: { version: true, usdToDzd: true, creditPriceDzd: true } });
    return { pricingVersion: pr?.version ?? null, usdToDzd: pr ? Number(pr.usdToDzd) : DEFAULT_RATES.usdToDzd, creditPriceDzd: pr ? Number(pr.creditPriceDzd) : DEFAULT_RATES.creditPriceDzd };
  }

  /**
   * Orders the AI created in the period for the given lines of a shop / agent / page grouping (null for the other
   * groupings: an order has no model, no use, no provider). A model, provider or use filter does not narrow them.
   */
  private async aiOrders(group: string, keys: string[], scope: RunScope, range: BoAiRange): Promise<Map<string, number> | null> {
    const key = ORDER_KEYS[group];
    if (!key) return null;
    if (!keys.length) return new Map();
    const rows = await prisma.$queryRaw<{ key: string; n: number }[]>(sql`SELECT ${key} AS key, count(*)::int AS n FROM "Order" o ${orderJoins} ${orderWhere(scope, range)} AND ${key} = ANY(${keys}::text[]) GROUP BY 1`);
    return new Map(rows.map((x) => [x.key, n(x.n)]));
  }

  // --- Calculateur: the pricing versions --------------------------------------------------------------------------------
  /** `GET admin/bo/ai/pricing-versions` — every `CreditPricing` version; the one in force is the newest already effective. */
  async pricingVersions(q: BoAiPricingVersionsQuery, now = new Date()): Promise<Page<BoAiPricingVersionDto>> {
    return sys(async () => {
      const s = sortOf(q.sort, ['version', 'effectiveAt', 'creditPriceDzd', 'usdToDzd'], '-version');
      const where: Prisma.CreditPricingWhereInput = q.createdById ? { createdById: q.createdById } : {};
      const [rows, total, current] = await Promise.all([
        prisma.creditPricing.findMany({ where, orderBy: [{ [s.key]: s.dir } as Prisma.CreditPricingOrderByWithRelationInput, { version: 'desc' }], ...toSkipTake(q), include: { createdBy: { select: userSelect } } }),
        prisma.creditPricing.count({ where }),
        prisma.creditPricing.findFirst({ where: { effectiveAt: { lte: now } }, orderBy: { version: 'desc' }, select: { id: true } }),
      ]);
      return page(
        rows.map((r): BoAiPricingVersionDto => ({ ...AdminBillingCatalogService.pricingDto(r, r.id === current?.id), state: r.id === current?.id ? 'current' : r.effectiveAt > now ? 'scheduled' : 'past' })),
        total,
        q,
      );
    });
  }

  // --- Consommation -----------------------------------------------------------------------------------------------------
  /** `GET admin/bo/ai/usage` — calls, tokens and credits charged, one line per day / model / use / shop / plan. */
  async usage(q: BoAiUsageQuery, now = new Date()): Promise<Page<BoAiUsageRowDto> & { meta: BoAiUsageMeta }> {
    const range = this.range(q, now);
    return sys(async () => {
      const d = RUN_DIMS[q.groupBy];
      const where = sql`WHERE ${within(sql`r."startedAt"`, range)} ${runWhere(q)} ${d.where ?? none}`;
      const s = sortOf(q.sort, ['label', 'runs', 'replies', 'inputTokens', 'outputTokens', 'tokens', 'credits'], q.groupBy === 'day' ? '-label' : '-credits');
      const order: Record<string, Sql> = { label: q.groupBy === 'day' || q.groupBy === 'use' ? sql`1` : sql`2`, runs: sql`runs`, replies: sql`replies`, inputTokens: sql`tok_in`, outputTokens: sql`tok_out`, tokens: sql`tok_in + tok_out`, credits: sql`credits` };
      const { skip, take } = toSkipTake(q);
      const measures = sql`count(*)::int AS runs, (count(*) FILTER (WHERE r."kind" = 'reply'))::int AS replies, coalesce(sum(r."inputTokens"), 0)::float8 AS tok_in, coalesce(sum(r."outputTokens"), 0)::float8 AS tok_out, coalesce(sum(r."creditsCharged"), 0)::float8 AS credits`;
      type Measures = { runs: number; replies: number; tok_in: number; tok_out: number; credits: number };
      type Row = DimRow & Measures;
      const [rows, count, totals, series] = await Promise.all([
        prisma.$queryRaw<Row[]>(sql`
          SELECT * FROM (SELECT ${dimSelect(d)}, ${measures} FROM "AiRun" r ${runJoins} ${where} GROUP BY 1) t
          ORDER BY ${order[s.key]!} ${dir(s.dir)} NULLS LAST, 1 ASC LIMIT ${take} OFFSET ${skip}`),
        prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM (SELECT 1 FROM "AiRun" r ${runJoins} ${where} GROUP BY ${d.key}) t`),
        prisma.$queryRaw<(Measures & { shops: number })[]>(sql`SELECT ${measures}, count(DISTINCT r."workspaceId")::int AS shops FROM "AiRun" r ${runJoins} ${where}`),
        prisma.$queryRaw<({ day: string } & Measures)[]>(sql`SELECT ${dayOf(sql`r."startedAt"`)} AS day, ${measures} FROM "AiRun" r ${runJoins} ${where} GROUP BY 1`),
      ]);
      // the lines of this page only: their reported answers, and the orders the AI created for a shop / an agent / a page
      const keys = rows.map((r) => r.key);
      const [flags, orders] = await Promise.all([
        keys.length
          ? prisma.$queryRaw<{ key: string; n: number }[]>(sql`SELECT * FROM (SELECT ${d.key} AS key, count(*)::int AS n ${flaggedFrom(range, sql`${runWhere(q)} ${d.where ?? none}`)} GROUP BY 1) t WHERE t.key = ANY(${keys}::text[])`)
          : [],
        this.aiOrders(q.groupBy, keys, q, range),
      ]);
      const flaggedOf = new Map(flags.map((x) => [x.key, n(x.n)]));
      const t = totals[0];
      const byDay = new Map(series.map((x) => [x.day, x]));
      return {
        ...page(
          rows.map((r): BoAiUsageRowDto => ({
            key: r.key,
            ...named(q.groupBy, r),
            ...lineRef(q.groupBy, r),
            runs: n(r.runs),
            replies: n(r.replies),
            inputTokens: n(r.tok_in),
            outputTokens: n(r.tok_out),
            tokens: n(r.tok_in) + n(r.tok_out),
            credits: n(r.credits),
            flagged: flaggedOf.get(r.key) ?? 0,
            orders: orders ? (orders.get(r.key) ?? 0) : null,
          })),
          n(count[0]?.n),
          q,
        ),
        meta: {
          range: { from: range.from, to: range.to, days: range.days },
          groupBy: q.groupBy,
          totals: { runs: n(t?.runs), inputTokens: n(t?.tok_in), outputTokens: n(t?.tok_out), tokens: n(t?.tok_in) + n(t?.tok_out), credits: n(t?.credits), shops: n(t?.shops) },
          series: fillDays(range, []).map(({ day }) => {
            const x = byDay.get(day);
            return { day, runs: n(x?.runs), tokens: n(x?.tok_in) + n(x?.tok_out), credits: n(x?.credits) };
          }),
        },
      };
    });
  }

  // --- Coûts ------------------------------------------------------------------------------------------------------------
  /**
   * `GET admin/bo/ai/costs` — what the AI costs Djaber (tokens × the provider price of the model, in DZD at the exchange
   * rate in force) against what the shops paid in credits (credits charged × the price of a credit in force).
   */
  async costs(q: BoAiCostsQuery, now = new Date()): Promise<Page<BoAiCostRowDto> & { meta: BoAiCostMeta }> {
    const range = this.range(q, now);
    return sys(async () => {
      const rates = await this.rates(now);
      const d = RUN_DIMS[q.groupBy];
      const where = sql`WHERE ${within(sql`r."startedAt"`, range)} ${runWhere(q)} ${d.where ?? none}`;
      const s = sortOf(q.sort, ['label', 'runs', 'tokens', 'cost', 'revenue', 'margin', 'perRun'], q.groupBy === 'day' ? '-label' : '-cost');
      const order: Record<string, Sql> = {
        label: q.groupBy === 'day' || q.groupBy === 'use' ? sql`1` : sql`2`,
        runs: sql`runs`,
        tokens: sql`tok_in + tok_out`,
        cost: sql`cost_usd`,
        revenue: sql`credits`,
        margin: sql`credits * ${rates.creditPriceDzd}::float8 - cost_usd * ${rates.usdToDzd}::float8`,
        perRun: sql`cost_usd / greatest(runs, 1)`,
      };
      const { skip, take } = toSkipTake(q);
      const measures = sql`count(*)::int AS runs, coalesce(sum(r."inputTokens"), 0)::float8 AS tok_in, coalesce(sum(r."outputTokens"), 0)::float8 AS tok_out, coalesce(sum(r."creditsCharged"), 0)::float8 AS credits, ${costUsd}::float8 AS cost_usd`;
      type Row = DimRow & { runs: number; tok_in: number; tok_out: number; credits: number; cost_usd: number };
      // the AI orders follow the shop, plan, agent, agent template, page and network filters; an order has no model, no
      // provider and no use: with one of those filters the cost is partial, « per order » is not shown
      const partial = !!(q.modelId?.length || q.providerId?.length || q.use?.length);
      const [rows, count, totals, series, orders] = await Promise.all([
        prisma.$queryRaw<Row[]>(sql`
          SELECT * FROM (SELECT ${dimSelect(d)}, ${measures} FROM "AiRun" r ${runJoins} ${where} GROUP BY 1) t
          ORDER BY ${order[s.key]!} ${dir(s.dir)} NULLS LAST, 1 ASC LIMIT ${take} OFFSET ${skip}`),
        prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM (SELECT 1 FROM "AiRun" r ${runJoins} ${where} GROUP BY ${d.key}) t`),
        prisma.$queryRaw<{ runs: number; credits: number; cost_usd: number; charged_usd: number; reply_usd: number; replies: number }[]>(sql`
          SELECT count(*)::int AS runs, coalesce(sum(r."creditsCharged"), 0)::float8 AS credits, ${costUsd}::float8 AS cost_usd,
            coalesce(${costSum} FILTER (WHERE r."creditsCharged" > 0), 0)::float8 AS charged_usd,
            coalesce(${costSum} FILTER (WHERE r."kind" = 'reply'), 0)::float8 AS reply_usd,
            (count(*) FILTER (WHERE r."kind" = 'reply'))::int AS replies
          FROM "AiRun" r ${runJoins} ${where}`),
        prisma.$queryRaw<{ day: string; cost_usd: number }[]>(sql`SELECT ${dayOf(sql`r."startedAt"`)} AS day, ${costUsd}::float8 AS cost_usd FROM "AiRun" r ${runJoins} ${where} GROUP BY 1`),
        prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM "Order" o ${orderJoins} ${orderWhere(q, range)}`),
      ]);
      const t = totals[0];
      const totalUsd = n(t?.cost_usd);
      const cost = usdToDzd(totalUsd, rates.usdToDzd);
      const revenue = creditsToDzd(n(t?.credits), rates.creditPriceDzd);
      const aiOrders = n(orders[0]?.n);
      return {
        ...page(
          rows.map((r): BoAiCostRowDto => {
            const c = usdToDzd(n(r.cost_usd), rates.usdToDzd);
            const rev = creditsToDzd(n(r.credits), rates.creditPriceDzd);
            return { key: r.key, ...named(q.groupBy, r), ...lineRef(q.groupBy, r), runs: n(r.runs), inputTokens: n(r.tok_in), outputTokens: n(r.tok_out), costUsd: Math.round(n(r.cost_usd) * 100) / 100, cost: c, revenue: rev, margin: rev - c, marginPct: marginPct(rev, c), sharePct: sharePct(n(r.cost_usd), totalUsd), perRunCentimes: perRunCentimes(n(r.cost_usd), rates.usdToDzd, n(r.runs)) };
          }),
          n(count[0]?.n),
          q,
        ),
        meta: {
          range: { from: range.from, to: range.to, days: range.days },
          groupBy: q.groupBy,
          totals: {
            runs: n(t?.runs),
            costUsd: Math.round(totalUsd * 100) / 100,
            cost,
            unchargedCost: usdToDzd(Math.max(0, totalUsd - n(t?.charged_usd)), rates.usdToDzd),
            revenue,
            margin: revenue - cost,
            marginPct: marginPct(revenue, cost),
            perReplyCentimes: perRunCentimes(n(t?.reply_usd), rates.usdToDzd, n(t?.replies)),
            aiOrders,
            perOrder: !partial && aiOrders > 0 ? Math.round(cost / aiOrders) : null,
          },
          rates,
          series: fillDays(
            range,
            series.map((x) => ({ day: x.day, value: usdToDzd(n(x.cost_usd), rates.usdToDzd) })),
          ),
        },
      };
    });
  }

  // --- Qualité des réponses ---------------------------------------------------------------------------------------------
  /**
   * `GET admin/bo/ai/quality` — only what the platform stores about the answers to customers (`AiRun.kind = reply`): how
   * they ended, the backup model, the model's delay, the AI messages reported and the customers' reactions.
   */
  async quality(q: BoAiQualityQuery, now = new Date()): Promise<Page<BoAiQualityRowDto> & { meta: BoAiQualityMeta }> {
    const range = this.range(q, now);
    return sys(async () => {
      const d = RUN_DIMS[q.groupBy];
      const scope = sql`${runWhere(q)} ${d.where ?? none}`;
      const runs = sql`WHERE r."kind" = 'reply' AND r."status" <> 'running' AND ${within(sql`r."startedAt"`, range)} ${scope}`;
      // a report points at the answer itself, or at the message that carries it
      const flagged = flaggedFrom(range, scope);
      const reacted = sql`FROM "Message" rm JOIN "AiRun" r ON r.id = rm."aiRunId" ${runJoins}
        WHERE rm."customerReaction" IS NOT NULL AND rm."author" = 'ai' AND ${within(sql`rm."sentAt"`, range)} ${scope}`;
      const measures = sql`
        count(*)::int AS replies,
        count(DISTINCT r."conversationId")::int AS conversations,
        (count(*) FILTER (WHERE r."status" = 'handoff'))::int AS handoffs,
        (count(DISTINCT r."conversationId") FILTER (WHERE r."status" = 'handoff'))::int AS handoff_conversations,
        (count(*) FILTER (WHERE r."status" = 'error'))::int AS failed,
        (count(*) FILTER (WHERE r."usedFallback"))::int AS fallback,
        (count(*) FILTER (WHERE r."status" IN ('unclear', 'unknown')))::int AS unclear,
        (avg(r."latencyMs") FILTER (WHERE r."latencyMs" IS NOT NULL AND r."status" <> 'error'))::float8 AS latency`;
      const s = sortOf(q.sort, ['label', 'replies', 'flagged', 'handoffs', 'failed', 'fallback', 'unclear', 'latency', 'dislikes', 'conversations'], '-replies');
      const order: Record<string, Sql> = { label: sql`label`, conversations: sql`conversations`, replies: sql`replies`, flagged: sql`flagged`, handoffs: sql`handoffs`, failed: sql`failed`, fallback: sql`fallback`, unclear: sql`unclear`, latency: sql`latency`, dislikes: sql`dislikes` };
      const { skip, take } = toSkipTake(q);
      type Row = DimRow & { replies: number; conversations: number; handoffs: number; handoff_conversations: number; failed: number; fallback: number; unclear: number; latency: number | null; flagged: number; likes: number; dislikes: number };
      const [rows, count, totals, flagTotals, reactTotals] = await Promise.all([
        prisma.$queryRaw<Row[]>(sql`
          WITH runs AS (SELECT ${dimSelect(d)}, ${measures} FROM "AiRun" r ${runJoins} ${runs} GROUP BY 1),
            flags AS (SELECT ${d.key} AS key, count(*)::int AS flagged ${flagged} GROUP BY 1),
            reacts AS (SELECT ${d.key} AS key, (count(*) FILTER (WHERE rm."customerReaction" = 'like'))::int AS likes, (count(*) FILTER (WHERE rm."customerReaction" = 'dislike'))::int AS dislikes ${reacted} GROUP BY 1)
          SELECT runs.*, coalesce(flags.flagged, 0)::int AS flagged, coalesce(reacts.likes, 0)::int AS likes, coalesce(reacts.dislikes, 0)::int AS dislikes
          FROM runs LEFT JOIN flags ON flags.key = runs.key LEFT JOIN reacts ON reacts.key = runs.key
          ORDER BY ${order[s.key]!} ${dir(s.dir)} NULLS LAST, runs.key ASC LIMIT ${take} OFFSET ${skip}`),
        prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM (SELECT 1 FROM "AiRun" r ${runJoins} ${runs} GROUP BY ${d.key}) t`),
        prisma.$queryRaw<(Omit<Row, keyof DimRow | 'flagged' | 'likes' | 'dislikes'> & { p95: number | null })[]>(sql`
          SELECT ${measures}, (percentile_cont(0.95) WITHIN GROUP (ORDER BY r."latencyMs"::float8) FILTER (WHERE r."latencyMs" IS NOT NULL AND r."status" <> 'error'))::float8 AS p95
          FROM "AiRun" r ${runJoins} ${runs}`),
        prisma.$queryRaw<{ reason: string; reporter: string; n: number }[]>(sql`SELECT rp."reason"::text AS reason, rp."reporterKind"::text AS reporter, count(*)::int AS n ${flagged} GROUP BY 1, 2`),
        prisma.$queryRaw<{ likes: number; dislikes: number }[]>(sql`SELECT (count(*) FILTER (WHERE rm."customerReaction" = 'like'))::int AS likes, (count(*) FILTER (WHERE rm."customerReaction" = 'dislike'))::int AS dislikes ${reacted}`),
      ]);
      const orders = await this.aiOrders(q.groupBy, rows.map((r) => r.key), q, range);
      const t = totals[0];
      const sumBy = (pick: (x: { reason: string; reporter: string }) => string) => {
        const m = new Map<string, number>();
        for (const x of flagTotals) m.set(pick(x), (m.get(pick(x)) ?? 0) + n(x.n));
        return [...m.entries()].sort((a, b) => b[1] - a[1]);
      };
      const ms = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(Number(v)));
      return {
        ...page(
          rows.map((r): BoAiQualityRowDto => {
            const made = orders ? (orders.get(r.key) ?? 0) : null;
            const ref = lineRef(q.groupBy, r);
            return {
              key: r.key,
              ...named(q.groupBy, r),
              workspaceId: ref.workspaceId,
              imageUrl: ref.imageUrl,
              conversations: n(r.conversations),
              orders: made,
              orderRatePct: made === null ? null : sharePct(made, n(r.conversations)),
              replies: n(r.replies),
              flagged: n(r.flagged),
              handoffs: n(r.handoffs),
              handoffConversations: n(r.handoff_conversations),
              failed: n(r.failed),
              fallback: n(r.fallback),
              unclear: n(r.unclear),
              avgLatencyMs: ms(r.latency),
              likes: n(r.likes),
              dislikes: n(r.dislikes),
            };
          }),
          n(count[0]?.n),
          q,
        ),
        meta: {
          range: { from: range.from, to: range.to, days: range.days },
          groupBy: q.groupBy,
          totals: {
            replies: n(t?.replies),
            flagged: flagTotals.reduce((sum, x) => sum + n(x.n), 0),
            handoffs: n(t?.handoffs),
            handoffConversations: n(t?.handoff_conversations),
            failed: n(t?.failed),
            fallback: n(t?.fallback),
            unclear: n(t?.unclear),
            avgLatencyMs: ms(t?.latency),
            p95LatencyMs: ms(t?.p95),
            likes: n(reactTotals[0]?.likes),
            dislikes: n(reactTotals[0]?.dislikes),
            conversations: n(t?.conversations),
          },
          flaggedByReason: sumBy((x) => x.reason).map(([reason, c]) => ({ reason, count: c })),
          flaggedByReporter: sumBy((x) => x.reporter).map(([reporter, c]) => ({ reporter, count: c })),
        },
      };
    });
  }

  // --- Apprentissage ----------------------------------------------------------------------------------------------------
  /**
   * `GET admin/bo/ai/learning` — what the agents raised to their shop (`AgentInsight`: not understood, unknown topic,
   * hand-off, error) and what the shop did with it, plus the FAQ entries the platform proposed (`AgentFaq` learnt from
   * the team's replies, from the AI, from the page). Counts only: the customer's message of an insight never leaves.
   */
  async learning(q: BoAiLearningQuery, now = new Date()): Promise<Page<BoAiLearningRowDto> & { meta: BoAiLearningMeta }> {
    const range = this.range(q, now);
    return sys(async () => {
      const byAgent = q.groupBy === 'agent';
      const key = byAgent ? sql`x."agentId"::text` : sql`x."workspaceId"::text`;
      const names = byAgent ? sql`max(a.name) AS label, max(w.name) AS sub, max(w."logoUrl") AS image` : sql`max(w.name) AS label, max(p.name::text) AS sub, max(w."logoUrl") AS image`;
      const joins = sql`JOIN "Agent" a ON a.id = x."agentId" ${shopJoins(sql`x`)}`;
      const insights = sql`FROM "AgentInsight" x ${joins} WHERE ${within(sql`x."createdAt"`, range)} ${shopWhere(q, sql`x`)} ${q.type?.length ? sql`AND x."type"::text = ANY(${q.type}::text[])` : none}`;
      // an insight type is not a property of a FAQ entry: with that filter the FAQ columns stay at 0
      const faqs = sql`FROM "AgentFaq" x ${joins} WHERE x."source" IN ('human_reply', 'ai_suggested', 'page_extraction') AND ${within(sql`x."createdAt"`, range)} ${shopWhere(q, sql`x`)} ${q.type?.length ? sql`AND false` : none}`;
      const measures = sql`
        count(*)::int AS raised,
        (count(*) FILTER (WHERE x."status" = 'pending'))::int AS pending,
        (count(*) FILTER (WHERE x."status" = 'resolved'))::int AS resolved,
        (count(*) FILTER (WHERE x."status" = 'dismissed'))::int AS dismissed,
        (count(*) FILTER (WHERE x."resolution" = 'instruction'))::int AS to_instruction,
        (count(*) FILTER (WHERE x."resolution" = 'faq'))::int AS to_faq,
        (count(*) FILTER (WHERE x."resolution" = 'product'))::int AS to_product`;
      const faqMeasures = sql`count(*)::int AS faq_learned, (count(*) FILTER (WHERE NOT x."isActive"))::int AS faq_waiting`;
      const merged = sql`
        WITH ins AS (SELECT ${key} AS key, ${names}, max(x."workspaceId"::text) AS workspace_id, ${measures}, max(x."createdAt") AS last_at ${insights} GROUP BY 1),
          faq AS (SELECT ${key} AS key, ${names}, max(x."workspaceId"::text) AS workspace_id, ${faqMeasures}, max(x."createdAt") AS last_at ${faqs} GROUP BY 1),
          merged AS (
            SELECT coalesce(ins.key, faq.key) AS key, coalesce(ins.label, faq.label) AS label, coalesce(ins.sub, faq.sub) AS sub, coalesce(ins.image, faq.image) AS image, coalesce(ins.workspace_id, faq.workspace_id) AS workspace_id,
              coalesce(ins.raised, 0)::int AS raised, coalesce(ins.pending, 0)::int AS pending, coalesce(ins.resolved, 0)::int AS resolved, coalesce(ins.dismissed, 0)::int AS dismissed,
              coalesce(ins.to_instruction, 0)::int AS to_instruction, coalesce(ins.to_faq, 0)::int AS to_faq, coalesce(ins.to_product, 0)::int AS to_product,
              coalesce(faq.faq_learned, 0)::int AS faq_learned, coalesce(faq.faq_waiting, 0)::int AS faq_waiting,
              greatest(ins.last_at, faq.last_at) AS last_at
            FROM ins FULL JOIN faq ON faq.key = ins.key)`;
      const state = q.state === 'pending' ? sql`WHERE pending > 0` : q.state === 'none_pending' ? sql`WHERE pending = 0` : none;
      const s = sortOf(q.sort, ['label', 'raised', 'pending', 'resolved', 'dismissed', 'faqLearned', 'faqWaiting', 'lastAt'], '-raised');
      const order: Record<string, Sql> = { label: sql`label`, raised: sql`raised`, pending: sql`pending`, resolved: sql`resolved`, dismissed: sql`dismissed`, faqLearned: sql`faq_learned`, faqWaiting: sql`faq_waiting`, lastAt: sql`last_at` };
      const { skip, take } = toSkipTake(q);
      type Row = { key: string; label: string | null; sub: string | null; image: string | null; workspace_id: string | null; raised: number; pending: number; resolved: number; dismissed: number; to_instruction: number; to_faq: number; to_product: number; faq_learned: number; faq_waiting: number; last_at: Date | null };
      const [rows, totals, byType, series] = await Promise.all([
        prisma.$queryRaw<Row[]>(sql`${merged} SELECT * FROM merged ${state} ORDER BY ${order[s.key]!} ${dir(s.dir)} NULLS LAST, key ASC LIMIT ${take} OFFSET ${skip}`),
        prisma.$queryRaw<(Omit<Row, 'key' | 'label' | 'sub' | 'image' | 'workspace_id' | 'last_at'> & { lines: number; shops: number })[]>(sql`
          ${merged} SELECT count(*)::int AS lines, count(DISTINCT workspace_id)::int AS shops, coalesce(sum(raised), 0)::int AS raised, coalesce(sum(pending), 0)::int AS pending,
            coalesce(sum(resolved), 0)::int AS resolved, coalesce(sum(dismissed), 0)::int AS dismissed, coalesce(sum(to_instruction), 0)::int AS to_instruction, coalesce(sum(to_faq), 0)::int AS to_faq,
            coalesce(sum(to_product), 0)::int AS to_product, coalesce(sum(faq_learned), 0)::int AS faq_learned, coalesce(sum(faq_waiting), 0)::int AS faq_waiting
          FROM merged ${state}`),
        prisma.$queryRaw<{ type: string; n: number }[]>(sql`SELECT x."type"::text AS type, count(*)::int AS n ${insights} GROUP BY 1 ORDER BY 2 DESC`),
        prisma.$queryRaw<{ day: string; n: number }[]>(sql`SELECT ${dayOf(sql`x."createdAt"`)} AS day, count(*)::int AS n ${insights} GROUP BY 1`),
      ]);
      const t = totals[0];
      return {
        ...page(
          rows.map((r): BoAiLearningRowDto => ({
            key: r.key,
            label: r.label,
            sub: byAgent ? r.sub : planName(r.sub),
            workspaceId: r.workspace_id,
            imageUrl: r.image ?? null,
            raised: n(r.raised),
            pending: n(r.pending),
            resolved: n(r.resolved),
            dismissed: n(r.dismissed),
            toInstruction: n(r.to_instruction),
            toFaq: n(r.to_faq),
            toProduct: n(r.to_product),
            faqLearned: n(r.faq_learned),
            faqWaiting: n(r.faq_waiting),
            lastAt: r.last_at ? new Date(r.last_at).toISOString() : null,
          })),
          n(t?.lines),
          q,
        ),
        meta: {
          range: { from: range.from, to: range.to, days: range.days },
          groupBy: q.groupBy,
          totals: { raised: n(t?.raised), pending: n(t?.pending), resolved: n(t?.resolved), dismissed: n(t?.dismissed), toInstruction: n(t?.to_instruction), toFaq: n(t?.to_faq), toProduct: n(t?.to_product), faqLearned: n(t?.faq_learned), faqWaiting: n(t?.faq_waiting), shops: n(t?.shops) },
          byType: byType.map((x) => ({ type: x.type, count: n(x.n) })),
          series: fillDays(
            range,
            series.map((x) => ({ day: x.day, value: n(x.n) })),
          ),
        },
      };
    });
  }
}
