// SQL pieces shared by the report services (docs/specs/15-back-office-v3.md §5.8). Every value of a request reaches the
// database as a bound parameter (`Prisma.sql`); the only text put in a query is written here. Aliases are fixed: `w` the
// shop, `s` / `p` its current subscription and plan, `o` an order (the delivery rules of `own-delivery.ts` name it so).
import { Prisma } from '@djaber/db';
import { adminLocale, freePlanName, pickLocal } from '../../admin-core/admin.util';
import { CONSUMPTION_ACTIONS } from '../../credits/consumption';
import { likePattern, type BoReportsSpan } from './bo-reports.logic';

export type Sql = Prisma.Sql;
export const sql = Prisma.sql;
export const none = Prisma.empty;
export const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
export const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
export const dir = (d: 'asc' | 'desc'): Sql => (d === 'desc' ? sql`DESC` : sql`ASC`);
export type Span = Pick<BoReportsSpan, 'gte' | 'lt'>;

/** `col` inside the days of the span (stored UTC, bounds = the first instants of the `Africa/Algiers` days). */
export const within = (col: Sql, r: Span): Sql => sql`(${col} >= ${r.gte} AND ${col} < ${r.lt})`;
/** `Africa/Algiers` day of a stored UTC instant (UTC+1, no DST). */
export const dayOf = (col: Sql): Sql => sql`to_char(${col} + interval '1 hour', 'YYYY-MM-DD')`;

/** The plan a shop is on today (at most one current subscription per shop — partial unique index). */
export const planJoins: Sql = sql`LEFT JOIN "Subscription" s ON s."workspaceId" = w.id AND s.status IN ('trial', 'active', 'dunning') LEFT JOIN "Plan" p ON p.id = s."planId"`;
/** The shop of a row (`owner` = the alias of the table that carries `workspaceId`) and its plan. */
export const shopJoins = (owner: Sql): Sql => sql`JOIN "Workspace" w ON w.id = ${owner}."workspaceId" ${planJoins}`;
export const planSlug: Sql = sql`coalesce(p.slug, 'free')`;
/** The id of that plan: a shop without a running subscription is on the free plan. */
export const planId: Sql = sql`coalesce(p.id, (SELECT fp.id FROM "Plan" fp WHERE fp.slug = 'free'))`;
/** An agent of the shop `w` that is not deleted, in one of these states (`sa` = "Agent"). */
const shopAgent = (states: string[]): Sql => sql`EXISTS (SELECT 1 FROM "Agent" sa WHERE sa."workspaceId" = w.id AND sa."deletedAt" IS NULL AND sa."status"::text = ANY(${states}::text[]))`;

export type ShopScope = {
  workspaceId?: string;
  planSlug?: string[];
  /** the offer the shop is on today, by its id (filters by relation) */
  planId?: string[];
  /** the person who owns the shop */
  ownerId?: string;
  /** the shop has an agent that answers / only paused ones / none (the rule of the shops list, `AdminWorkspacesService`) */
  agentState?: 'active' | 'paused' | 'none';
  /** the shop has an agent made from one of these templates */
  shopPresetId?: string[];
  /** wilaya of the shop */
  shopWilayaId?: number[];
  /** the shop has an active account at one of these delivery companies */
  shopCourier?: string[];
  /** the shop has a connected page on one of these networks */
  shopPlatform?: string[];
  createdGte?: Date;
  createdLt?: Date;
};
/**
 * `AND …` conditions on the shop `w` (after `shopJoins` / `planJoins`). `live`: only shops that are not deleted — money
 * already received keeps counting after a shop is gone, so the revenue queries pass `false`.
 */
export const shopWhere = (s: ShopScope, live = true): Sql => sql`
  ${live ? sql`AND w."deletedAt" IS NULL` : none}
  ${s.workspaceId ? sql`AND w.id = ${s.workspaceId}::uuid` : none}
  ${s.planSlug?.length ? sql`AND ${planSlug} = ANY(${s.planSlug}::text[])` : none}
  ${s.planId?.length ? sql`AND ${planId} = ANY(${s.planId}::uuid[])` : none}
  ${s.ownerId ? sql`AND EXISTS (SELECT 1 FROM "User" so WHERE so."ownedWorkspaceId" = w.id AND so.id = ${s.ownerId}::uuid)` : none}
  ${s.agentState === 'active' ? sql`AND ${shopAgent(['active'])}` : none}
  ${s.agentState === 'paused' ? sql`AND ${shopAgent(['paused'])} AND NOT ${shopAgent(['active'])}` : none}
  ${s.agentState === 'none' ? sql`AND NOT ${shopAgent(['active', 'paused'])}` : none}
  ${s.shopPresetId?.length ? sql`AND EXISTS (SELECT 1 FROM "Agent" sp WHERE sp."workspaceId" = w.id AND sp."deletedAt" IS NULL AND sp."presetId" = ANY(${s.shopPresetId}::uuid[]))` : none}
  ${s.shopWilayaId?.length ? sql`AND w."senderWilayaId" = ANY(${s.shopWilayaId}::int[])` : none}
  ${s.shopCourier?.length ? sql`AND EXISTS (SELECT 1 FROM "CourierAccount" sca WHERE sca."workspaceId" = w.id AND sca."isActive" AND sca."provider"::text = ANY(${s.shopCourier}::text[]))` : none}
  ${s.shopPlatform?.length ? sql`AND EXISTS (SELECT 1 FROM "Channel" sch WHERE sch."workspaceId" = w.id AND sch."status" <> 'disconnected' AND sch."platform"::text = ANY(${s.shopPlatform}::text[]))` : none}
  ${s.createdGte ? sql`AND w."createdAt" >= ${s.createdGte}` : none}
  ${s.createdLt ? sql`AND w."createdAt" < ${s.createdLt}` : none}`;

export type OrderScope = ShopScope & {
  /** wilaya of the order */
  wilayaId?: number[];
  source?: string[];
  /** the order has a parcel (not cancelled) at one of these companies */
  courier?: string[];
  /** network of the page the order came from */
  platform?: string[];
  rating?: number[];
  mode?: string[];
  /** the page the order came from */
  channelId?: string[];
  /** the AI agent that created the order */
  agentId?: string[];
};
/** Does the scope narrow the orders themselves (their wilaya, origin, parcel, page, agent, mark, mode), beyond their shop? */
export const narrowsOrders = (s: OrderScope): boolean =>
  !!(s.wilayaId?.length || s.source?.length || s.courier?.length || s.platform?.length || s.rating?.length || s.mode?.length || s.channelId?.length || s.agentId?.length);
/** `AND …` conditions on the order `o` and on its shop. */
export const orderWhere = (s: OrderScope): Sql => sql`${shopWhere(s)} ${orderOnly(s)}`;
/** `AND …` conditions on the order `o` alone (its shop is narrowed elsewhere). */
export const orderOnly = (s: OrderScope): Sql => {
  const home = s.mode?.includes('home');
  const desk = s.mode?.includes('stopdesk');
  return sql`
  ${s.wilayaId?.length ? sql`AND o."wilayaId" = ANY(${s.wilayaId}::int[])` : none}
  ${s.source?.length ? sql`AND o."source"::text = ANY(${s.source}::text[])` : none}
  ${s.courier?.length ? sql`AND EXISTS (SELECT 1 FROM "Shipment" fs WHERE fs."orderId" = o.id AND fs."status" <> 'cancelled' AND fs."provider"::text = ANY(${s.courier}::text[]))` : none}
  ${s.platform?.length ? sql`AND EXISTS (SELECT 1 FROM "Channel" och WHERE och.id = o."channelId" AND och."platform"::text = ANY(${s.platform}::text[]))` : none}
  ${s.rating?.length ? sql`AND o."reviewRating" = ANY(${s.rating}::int[])` : none}
  ${s.channelId?.length ? sql`AND o."channelId" = ANY(${s.channelId}::uuid[])` : none}
  ${s.agentId?.length ? sql`AND o."agentId" = ANY(${s.agentId}::uuid[])` : none}
  ${home && !desk ? sql`AND NOT o."isStopdesk"` : none}
  ${desk && !home ? sql`AND o."isStopdesk"` : none}`;
};

/**
 * Shops that left in the span — the definition of the platform overview (`AdminOverviewService.metricsOf`, « churned »):
 * a free subscription started in the span by a shop that had a paid plan before it.
 */
export const churnedCount = (r: Span, scope: ShopScope): Sql => sql`
  SELECT count(*)::int AS n FROM "Subscription" cs JOIN "Plan" cp ON cp.id = cs."planId" ${shopJoins(sql`cs`)}
  WHERE cp.slug = 'free' AND ${within(sql`cs."createdAt"`, r)}
    AND EXISTS (SELECT 1 FROM "Subscription" os JOIN "Plan" op ON op.id = os."planId" WHERE os."workspaceId" = cs."workspaceId" AND op.slug <> 'free' AND os."createdAt" < cs."createdAt")
    ${shopWhere(scope, false)}`;

/** AI replies — the definition of the platform overview: reply runs that did not end in an error. */
export const isReply: Sql = sql`(r."kind" = 'reply' AND r."status" <> 'error')`;
/** USD cost of the selected runs: tokens × the provider price of their model (USD per million tokens) — as IA › Coûts. */
export const costUsd: Sql = sql`coalesce(sum((r."inputTokens" * m."inputPricePerM" + r."outputTokens" * m."outputPricePerM") / 1000000.0), 0)::float8`;
/** Credits the AI used (`credits/consumption.ts`): the settled debits of its runs, never an adjustment. `l` = "CreditLedger". */
export const isConsumption: Sql = sql`(l."kind" = 'debit' AND l."action"::text = ANY(${CONSUMPTION_ACTIONS as string[]}::text[]))`;
/**
 * When a shop was last active — the expression of the shops list of the administration (`AdminWorkspacesService`): its
 * last message, its last order or the last sign-in of one of its members.
 */
export const lastActivity: Sql = sql`greatest((SELECT max(lc."lastMessageAt") FROM "Conversation" lc WHERE lc."workspaceId" = w.id), (SELECT max(lo."createdAt") FROM "Order" lo WHERE lo."workspaceId" = w.id), (SELECT max(lu."lastLoginAt") FROM "Membership" lm JOIN "User" lu ON lu.id = lm."userId" WHERE lm."workspaceId" = w.id))`;

/** Search of the lines of a grouped table: the text is looked for in their name, their small line and their code. */
export const lineSearch = (q: string | undefined): Sql => {
  if (!q) return none;
  const pattern = likePattern(q);
  return sql`AND (t.label ILIKE ${pattern} OR t.sub ILIKE ${pattern} OR t.key ILIKE ${pattern})`;
};

/** A plan name is stored as `{ fr, ar, en }`: read in the administrator's language; no subscription ⇒ the free plan. */
export const planName = (json: string | null | undefined): string => {
  if (!json) return freePlanName();
  try {
    return pickLocal(JSON.parse(json)) || freePlanName();
  } catch {
    return json;
  }
};
/** The column that holds the name of a wilaya in the administrator's language (`wi` = "Wilaya"). */
export const wilayaName = (): Sql => (adminLocale() === 'ar' ? sql`wi."nameAr"` : sql`wi."nameFr"`);
