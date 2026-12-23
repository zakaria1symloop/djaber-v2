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

type ShopScope = { q?: string; workspaceId?: string; planSlug?: string[] };
type RunScope = ShopScope & { modelId?: string[]; use?: string[] };

/** The shop of a row and the plan it is on today (at most one current subscription per shop — partial unique index). */
const shopJoins = (owner: Sql): Sql => sql`
  JOIN "Workspace" w ON w.id = ${owner}."workspaceId"
  LEFT JOIN "Subscription" s ON s."workspaceId" = ${owner}."workspaceId" AND s.status IN ('trial', 'active', 'dunning')
  LEFT JOIN "Plan" p ON p.id = s."planId"`;
const runJoins: Sql = sql`
  JOIN "AiModel" m ON m.id = r."modelId"
  JOIN "AiProvider" pv ON pv.id = r."providerId"
  LEFT JOIN "Agent" a ON a.id = r."agentId"
  ${shopJoins(sql`r`)}`;
const planSlug: Sql = sql`coalesce(p.slug, 'free')`;
const shopWhere = (s: ShopScope, owner: Sql): Sql => sql`
  ${s.workspaceId ? sql`AND ${owner}."workspaceId" = ${s.workspaceId}::uuid` : none}
  ${s.planSlug?.length ? sql`AND ${planSlug} = ANY(${s.planSlug}::text[])` : none}
  ${s.q ? sql`AND w.name ILIKE ${likePattern(s.q)}` : none}`;
const runWhere = (s: RunScope): Sql => sql`
  ${shopWhere(s, sql`r`)}
  ${s.modelId?.length ? sql`AND r."modelId" = ANY(${s.modelId}::uuid[])` : none}
  ${s.use?.length ? sql`AND r."kind"::text = ANY(${s.use}::text[])` : none}`;
const within = (col: Sql, range: BoAiRange): Sql => sql`${col} >= ${range.gte} AND ${col} < ${range.lt}`;
/** `Africa/Algiers` day of a stored UTC instant (UTC+1, no DST). */
const dayOf = (col: Sql): Sql => sql`to_char(${col} + interval '1 hour', 'YYYY-MM-DD')`;
/** USD cost of the selected runs: tokens × the provider price of their model (USD per million tokens). */
const costSum: Sql = sql`sum((r."inputTokens" * m."inputPricePerM" + r."outputTokens" * m."outputPricePerM") / 1000000.0)`;
const costUsd: Sql = sql`coalesce(${costSum}, 0)`;

/** How a line of a run-based table is keyed, named (`label`, `sub`) and sorted by name. */
type Dim = { key: Sql; label: Sql; sub: Sql; where?: Sql };
const RUN_DIMS: Record<'day' | 'model' | 'use' | 'provider' | 'shop' | 'plan' | 'agent', Dim> = {
  day: { key: dayOf(sql`r."startedAt"`), label: sql`NULL::text`, sub: sql`NULL::text` },
  model: { key: sql`r."modelId"::text`, label: sql`max(m."displayName")`, sub: sql`max(pv."displayName")` },
  use: { key: sql`r."kind"::text`, label: sql`NULL::text`, sub: sql`NULL::text` },
  provider: { key: sql`r."providerId"::text`, label: sql`max(pv."displayName")`, sub: sql`NULL::text` },
  shop: { key: sql`r."workspaceId"::text`, label: sql`max(w.name)`, sub: sql`max(p.name::text)` },
  plan: { key: planSlug, label: sql`max(p.name::text)`, sub: sql`NULL::text` },
  agent: { key: sql`r."agentId"::text`, label: sql`max(a.name)`, sub: sql`max(w.name)`, where: sql`AND r."agentId" IS NOT NULL` },
};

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

  // --- Calculateur: the pricing versions --------------------------------------------------------------------------------
  /** `GET admin/bo/ai/pricing-versions` — every `CreditPricing` version; the one in force is the newest already effective. */
  async pricingVersions(q: BoAiPricingVersionsQuery, now = new Date()): Promise<Page<BoAiPricingVersionDto>> {
    return sys(async () => {
      const s = sortOf(q.sort, ['version', 'effectiveAt', 'creditPriceDzd', 'usdToDzd'], '-version');
      const [rows, total, current] = await Promise.all([
        prisma.creditPricing.findMany({ orderBy: [{ [s.key]: s.dir } as Prisma.CreditPricingOrderByWithRelationInput, { version: 'desc' }], ...toSkipTake(q), include: { createdBy: { select: userSelect } } }),
        prisma.creditPricing.count(),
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
      const s = sortOf(q.sort, ['label', 'runs', 'inputTokens', 'outputTokens', 'tokens', 'credits'], q.groupBy === 'day' ? '-label' : '-credits');
      const order: Record<string, Sql> = { label: q.groupBy === 'day' || q.groupBy === 'use' ? sql`1` : sql`2`, runs: sql`runs`, inputTokens: sql`tok_in`, outputTokens: sql`tok_out`, tokens: sql`tok_in + tok_out`, credits: sql`credits` };
      const { skip, take } = toSkipTake(q);
      const measures = sql`count(*)::int AS runs, coalesce(sum(r."inputTokens"), 0)::float8 AS tok_in, coalesce(sum(r."outputTokens"), 0)::float8 AS tok_out, coalesce(sum(r."creditsCharged"), 0)::float8 AS credits`;
      type Row = { key: string; label: string | null; sub: string | null; runs: number; tok_in: number; tok_out: number; credits: number };
      const [rows, count, totals, series] = await Promise.all([
        prisma.$queryRaw<Row[]>(sql`
          SELECT * FROM (SELECT ${d.key} AS key, ${d.label} AS label, ${d.sub} AS sub, ${measures} FROM "AiRun" r ${runJoins} ${where} GROUP BY 1) t
          ORDER BY ${order[s.key]!} ${dir(s.dir)} NULLS LAST, 1 ASC LIMIT ${take} OFFSET ${skip}`),
        prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM (SELECT 1 FROM "AiRun" r ${runJoins} ${where} GROUP BY ${d.key}) t`),
        prisma.$queryRaw<(Omit<Row, 'key' | 'label' | 'sub'> & { shops: number })[]>(sql`SELECT ${measures}, count(DISTINCT r."workspaceId")::int AS shops FROM "AiRun" r ${runJoins} ${where}`),
        prisma.$queryRaw<{ day: string; runs: number; tok_in: number; tok_out: number; credits: number }[]>(sql`SELECT ${dayOf(sql`r."startedAt"`)} AS day, ${measures} FROM "AiRun" r ${runJoins} ${where} GROUP BY 1`),
      ]);
      const t = totals[0];
      const byDay = new Map(series.map((x) => [x.day, x]));
      return {
        ...page(
          rows.map((r): BoAiUsageRowDto => ({ key: r.key, ...named(q.groupBy, r), runs: n(r.runs), inputTokens: n(r.tok_in), outputTokens: n(r.tok_out), tokens: n(r.tok_in) + n(r.tok_out), credits: n(r.credits) })),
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
      type Row = { key: string; label: string | null; sub: string | null; runs: number; tok_in: number; tok_out: number; credits: number; cost_usd: number };
      // the AI orders follow the shop filters only: with a model or a use filter the cost is partial, « per order » is not shown
      const partial = !!(q.modelId?.length || q.use?.length);
      const [rows, count, totals, series, orders] = await Promise.all([
        prisma.$queryRaw<Row[]>(sql`
          SELECT * FROM (SELECT ${d.key} AS key, ${d.label} AS label, ${d.sub} AS sub, ${measures} FROM "AiRun" r ${runJoins} ${where} GROUP BY 1) t
          ORDER BY ${order[s.key]!} ${dir(s.dir)} NULLS LAST, 1 ASC LIMIT ${take} OFFSET ${skip}`),
        prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM (SELECT 1 FROM "AiRun" r ${runJoins} ${where} GROUP BY ${d.key}) t`),
        prisma.$queryRaw<{ runs: number; credits: number; cost_usd: number; charged_usd: number; reply_usd: number; replies: number }[]>(sql`
          SELECT count(*)::int AS runs, coalesce(sum(r."creditsCharged"), 0)::float8 AS credits, ${costUsd}::float8 AS cost_usd,
            coalesce(${costSum} FILTER (WHERE r."creditsCharged" > 0), 0)::float8 AS charged_usd,
            coalesce(${costSum} FILTER (WHERE r."kind" = 'reply'), 0)::float8 AS reply_usd,
            (count(*) FILTER (WHERE r."kind" = 'reply'))::int AS replies
          FROM "AiRun" r ${runJoins} ${where}`),
        prisma.$queryRaw<{ day: string; cost_usd: number }[]>(sql`SELECT ${dayOf(sql`r."startedAt"`)} AS day, ${costUsd}::float8 AS cost_usd FROM "AiRun" r ${runJoins} ${where} GROUP BY 1`),
        prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM "Order" o ${shopJoins(sql`o`)} WHERE o."source" = 'ai' AND ${within(sql`o."createdAt"`, range)} ${shopWhere(q, sql`o`)}`),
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
            return { key: r.key, ...named(q.groupBy, r), runs: n(r.runs), inputTokens: n(r.tok_in), outputTokens: n(r.tok_out), costUsd: Math.round(n(r.cost_usd) * 100) / 100, cost: c, revenue: rev, margin: rev - c, marginPct: marginPct(rev, c), sharePct: sharePct(n(r.cost_usd), totalUsd), perRunCentimes: perRunCentimes(n(r.cost_usd), rates.usdToDzd, n(r.runs)) };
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
      const flagged = sql`FROM "Report" rp LEFT JOIN "Message" fm ON fm.id = rp."messageId" JOIN "AiRun" r ON r.id = coalesce(rp."aiRunId", fm."aiRunId") ${runJoins}
        WHERE rp."type" = 'ai_message' AND ${within(sql`rp."createdAt"`, range)} ${scope}`;
      const reacted = sql`FROM "Message" rm JOIN "AiRun" r ON r.id = rm."aiRunId" ${runJoins}
        WHERE rm."customerReaction" IS NOT NULL AND rm."author" = 'ai' AND ${within(sql`rm."sentAt"`, range)} ${scope}`;
      const measures = sql`
        count(*)::int AS replies,
        (count(*) FILTER (WHERE r."status" = 'handoff'))::int AS handoffs,
        (count(DISTINCT r."conversationId") FILTER (WHERE r."status" = 'handoff'))::int AS handoff_conversations,
        (count(*) FILTER (WHERE r."status" = 'error'))::int AS failed,
        (count(*) FILTER (WHERE r."usedFallback"))::int AS fallback,
        (count(*) FILTER (WHERE r."status" IN ('unclear', 'unknown')))::int AS unclear,
        (avg(r."latencyMs") FILTER (WHERE r."latencyMs" IS NOT NULL AND r."status" <> 'error'))::float8 AS latency`;
      const s = sortOf(q.sort, ['label', 'replies', 'flagged', 'handoffs', 'failed', 'fallback', 'unclear', 'latency', 'dislikes'], '-replies');
      const order: Record<string, Sql> = { label: sql`label`, replies: sql`replies`, flagged: sql`flagged`, handoffs: sql`handoffs`, failed: sql`failed`, fallback: sql`fallback`, unclear: sql`unclear`, latency: sql`latency`, dislikes: sql`dislikes` };
      const { skip, take } = toSkipTake(q);
      type Row = { key: string; label: string | null; sub: string | null; workspace_id: string | null; replies: number; handoffs: number; handoff_conversations: number; failed: number; fallback: number; unclear: number; latency: number | null; flagged: number; likes: number; dislikes: number };
      const [rows, count, totals, flagTotals, reactTotals] = await Promise.all([
        prisma.$queryRaw<Row[]>(sql`
          WITH runs AS (SELECT ${d.key} AS key, ${d.label} AS label, ${d.sub} AS sub, max(r."workspaceId"::text) AS workspace_id, ${measures} FROM "AiRun" r ${runJoins} ${runs} GROUP BY 1),
            flags AS (SELECT ${d.key} AS key, count(*)::int AS flagged ${flagged} GROUP BY 1),
            reacts AS (SELECT ${d.key} AS key, (count(*) FILTER (WHERE rm."customerReaction" = 'like'))::int AS likes, (count(*) FILTER (WHERE rm."customerReaction" = 'dislike'))::int AS dislikes ${reacted} GROUP BY 1)
          SELECT runs.*, coalesce(flags.flagged, 0)::int AS flagged, coalesce(reacts.likes, 0)::int AS likes, coalesce(reacts.dislikes, 0)::int AS dislikes
          FROM runs LEFT JOIN flags ON flags.key = runs.key LEFT JOIN reacts ON reacts.key = runs.key
          ORDER BY ${order[s.key]!} ${dir(s.dir)} NULLS LAST, runs.key ASC LIMIT ${take} OFFSET ${skip}`),
        prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM (SELECT 1 FROM "AiRun" r ${runJoins} ${runs} GROUP BY ${d.key}) t`),
        prisma.$queryRaw<(Omit<Row, 'key' | 'label' | 'sub' | 'workspace_id' | 'flagged' | 'likes' | 'dislikes'> & { p95: number | null; conversations: number })[]>(sql`
          SELECT ${measures}, (percentile_cont(0.95) WITHIN GROUP (ORDER BY r."latencyMs"::float8) FILTER (WHERE r."latencyMs" IS NOT NULL AND r."status" <> 'error'))::float8 AS p95,
            count(DISTINCT r."conversationId")::int AS conversations
          FROM "AiRun" r ${runJoins} ${runs}`),
        prisma.$queryRaw<{ reason: string; reporter: string; n: number }[]>(sql`SELECT rp."reason"::text AS reason, rp."reporterKind"::text AS reporter, count(*)::int AS n ${flagged} GROUP BY 1, 2`),
        prisma.$queryRaw<{ likes: number; dislikes: number }[]>(sql`SELECT (count(*) FILTER (WHERE rm."customerReaction" = 'like'))::int AS likes, (count(*) FILTER (WHERE rm."customerReaction" = 'dislike'))::int AS dislikes ${reacted}`),
      ]);
      const t = totals[0];
      const sumBy = (pick: (x: { reason: string; reporter: string }) => string) => {
        const m = new Map<string, number>();
        for (const x of flagTotals) m.set(pick(x), (m.get(pick(x)) ?? 0) + n(x.n));
        return [...m.entries()].sort((a, b) => b[1] - a[1]);
      };
      const ms = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(Number(v)));
      return {
        ...page(
          rows.map((r): BoAiQualityRowDto => ({
            key: r.key,
            ...named(q.groupBy, r),
            workspaceId: q.groupBy === 'model' ? null : r.workspace_id,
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
          })),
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
      const names = byAgent ? sql`max(a.name) AS label, max(w.name) AS sub` : sql`max(w.name) AS label, max(p.name::text) AS sub`;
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
            SELECT coalesce(ins.key, faq.key) AS key, coalesce(ins.label, faq.label) AS label, coalesce(ins.sub, faq.sub) AS sub, coalesce(ins.workspace_id, faq.workspace_id) AS workspace_id,
              coalesce(ins.raised, 0)::int AS raised, coalesce(ins.pending, 0)::int AS pending, coalesce(ins.resolved, 0)::int AS resolved, coalesce(ins.dismissed, 0)::int AS dismissed,
              coalesce(ins.to_instruction, 0)::int AS to_instruction, coalesce(ins.to_faq, 0)::int AS to_faq, coalesce(ins.to_product, 0)::int AS to_product,
              coalesce(faq.faq_learned, 0)::int AS faq_learned, coalesce(faq.faq_waiting, 0)::int AS faq_waiting,
              greatest(ins.last_at, faq.last_at) AS last_at
            FROM ins FULL JOIN faq ON faq.key = ins.key)`;
      const state = q.state === 'pending' ? sql`WHERE pending > 0` : q.state === 'none_pending' ? sql`WHERE pending = 0` : none;
      const s = sortOf(q.sort, ['label', 'raised', 'pending', 'resolved', 'dismissed', 'faqLearned', 'faqWaiting', 'lastAt'], '-raised');
      const order: Record<string, Sql> = { label: sql`label`, raised: sql`raised`, pending: sql`pending`, resolved: sql`resolved`, dismissed: sql`dismissed`, faqLearned: sql`faq_learned`, faqWaiting: sql`faq_waiting`, lastAt: sql`last_at` };
      const { skip, take } = toSkipTake(q);
      type Row = { key: string; label: string | null; sub: string | null; workspace_id: string | null; raised: number; pending: number; resolved: number; dismissed: number; to_instruction: number; to_faq: number; to_product: number; faq_learned: number; faq_waiting: number; last_at: Date | null };
      const [rows, totals, byType, series] = await Promise.all([
        prisma.$queryRaw<Row[]>(sql`${merged} SELECT * FROM merged ${state} ORDER BY ${order[s.key]!} ${dir(s.dir)} NULLS LAST, key ASC LIMIT ${take} OFFSET ${skip}`),
        prisma.$queryRaw<(Omit<Row, 'key' | 'label' | 'sub' | 'workspace_id' | 'last_at'> & { lines: number; shops: number })[]>(sql`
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
