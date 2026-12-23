// New back office — area « moderation » (docs/specs/15-back-office-v3.md §5.3, Figma BO-04 … BO-04h): the lists the page
// reads that the `admin/moderation/…` routes do not give — waiting items and decisions with filters by relation and sorts,
// the shops as moderation sees them, the contested refusals, the rule lists one page at a time, and the figures of the page.
// Read only: every decision stays on the audited routes of `admin-ops` (`ModerationService`, `TrustLevelService`).
// Platform-wide reads run in `TenantContext.runSystem`; nothing here returns a customer's name or phone.
import { Injectable } from '@nestjs/common';
import { prisma, Prisma } from '@djaber/db';
import type {
  BoModerationAppealRowDto,
  BoModerationAppealsQuery,
  BoModerationDecisionRowDto,
  BoModerationDecisionsQuery,
  BoModerationProductsQuery,
  BoModerationRulesQuery,
  BoModerationShopRowDto,
  BoModerationShopsQuery,
  BoModerationSummaryDto,
  ModerationItemDto,
  ModerationRuleDto,
} from '@djaber/shared';
import { ModerationRuleKindValues } from '@djaber/shared';
import { page, toSkipTake, type Page } from '../../../core/http/pagination';
import { algiersDay, algiersDayEnd, algiersDayStart } from '../../../core/time/algiers';
import { freePlanName, pickLocal } from '../../admin-core/admin.util';
import { sys, toUserRef, userRefSelect, type PlatformActor } from '../../admin-ops/admin-ops.util';
import { ModerationService } from '../../admin-ops/moderation/moderation.service';
import { SUSPENSION_COUNTERFEIT, suspensionProposedShops } from '../../admin-ops/moderation/trust-level.service';
import {
  aiVerdictWhere,
  appealOrder,
  CURRENT_SUBSCRIPTIONS,
  DECIDED_STATUSES,
  decisionOrder,
  deciderOf,
  deciderWhere,
  likePattern,
  OUTCOME_STATUSES,
  outcomeOf,
  planWhere,
  productOrder,
  REFUSED_STATUSES,
  refuserOf,
  refuserWhere,
  ruleOrder,
  shopOrderSql,
  shopProposal,
} from './bo-moderation.logic';
import { literal } from '../bo-search';

const DAY = 86_400_000;
type ShopSql = { id: string; name: string; logoUrl: string | null; status: BoModerationShopRowDto['status']; trustLevel: BoModerationShopRowDto['trustLevel']; createdAt: Date; refused30d: number; counterfeit90d: number; reports30d: number };

@Injectable()
export class BoModerationService {
  constructor(private readonly moderation: ModerationService) {}

  // --- « Produits à valider » ---------------------------------------------------------------------------------------------
  products(q: BoModerationProductsQuery, canWrite: boolean): Promise<Page<ModerationItemDto>> {
    const and: Prisma.ModerationItemWhereInput[] = [{ status: 'pending' }];
    if (q.type?.length) and.push({ type: { in: q.type } });
    if (q.workspaceId) and.push({ workspaceId: q.workspaceId });
    if (q.categoryId) and.push({ product: { categoryId: q.categoryId } });
    if (q.aiFlag?.length) and.push({ OR: q.aiFlag.map((code) => ({ aiFlags: { array_contains: [{ code }] } })) });
    if (q.aiVerdict?.length) and.push(aiVerdictWhere(q.aiVerdict));
    if (q.trustLevel?.length) and.push({ workspace: { trustLevel: { in: q.trustLevel } } });
    if (q.planSlug?.length) and.push({ workspace: planWhere(q.planSlug) });
    if (q.from) and.push({ submittedAt: { gte: algiersDayStart(q.from) } });
    if (q.to) and.push({ submittedAt: { lt: algiersDayEnd(q.to) } });
    if (q.q) and.push({ OR: [{ product: { name: { contains: literal(q.q), mode: 'insensitive' } } }, { workspace: { name: { contains: literal(q.q), mode: 'insensitive' } } }, { agent: { name: { contains: literal(q.q), mode: 'insensitive' } } }, { category: { name: { contains: literal(q.q), mode: 'insensitive' } } }] });
    return this.moderation.listBy({ AND: and }, productOrder(q.sort), q, canWrite);
  }

  // --- « Décisions déjà prises » ------------------------------------------------------------------------------------------
  async decisions(q: BoModerationDecisionsQuery, canWrite: boolean): Promise<Page<BoModerationDecisionRowDto>> {
    const and: Prisma.ModerationItemWhereInput[] = [{ status: { in: q.outcome?.length ? q.outcome.flatMap((o) => OUTCOME_STATUSES[o]) : DECIDED_STATUSES } }, { decidedAt: { not: null } }];
    if (q.type?.length) and.push({ type: { in: q.type } });
    if (q.decidedBy?.length) and.push({ OR: q.decidedBy.map(deciderWhere) });
    if (q.reviewerId) and.push({ reviewerId: q.reviewerId });
    if (q.decision?.length) and.push({ decision: { in: q.decision } });
    if (q.workspaceId) and.push({ workspaceId: q.workspaceId });
    if (q.from) and.push({ decidedAt: { gte: algiersDayStart(q.from) } });
    if (q.to) and.push({ decidedAt: { lt: algiersDayEnd(q.to) } });
    if (q.q) {
      and.push({
        OR: [
          { product: { name: { contains: literal(q.q), mode: 'insensitive' } } },
          { workspace: { name: { contains: literal(q.q), mode: 'insensitive' } } },
          { agent: { name: { contains: literal(q.q), mode: 'insensitive' } } },
          { reviewer: { is: { OR: [{ firstName: { contains: literal(q.q), mode: 'insensitive' } }, { lastName: { contains: literal(q.q), mode: 'insensitive' } }] } } },
        ],
      });
    }
    const list = await this.moderation.listBy({ AND: and }, decisionOrder(q.sort), q, canWrite);
    const facts = await this.deciderFacts(list.data.map((r) => r.id));
    return { ...list, data: list.data.map((r) => ({ ...r, decidedBy: deciderOf({ ...(facts.get(r.id) ?? { reviewerId: r.reviewer?.id ?? null, aiFlags: [] }), appealDecision: r.appeal?.decision ?? null }), outcome: outcomeOf(r.status) })) };
  }

  /** What `deciderOf` / `refuserOf` read, for the items of one page. */
  private async deciderFacts(ids: string[]) {
    if (!ids.length) return new Map<string, { reviewerId: string | null; aiFlags: unknown }>();
    const rows = await sys(() => prisma.moderationItem.findMany({ where: { id: { in: ids } }, select: { id: true, reviewerId: true, aiFlags: true } }));
    return new Map(rows.map((r) => [r.id, { reviewerId: r.reviewerId, aiFlags: r.aiFlags as unknown }]));
  }

  // --- « Contestations » --------------------------------------------------------------------------------------------------
  async appeals(q: BoModerationAppealsQuery, actor: PlatformActor, canWrite: boolean): Promise<Page<BoModerationAppealRowDto>> {
    const and: Prisma.ModerationAppealWhereInput[] = [];
    if (q.status === 'pending') and.push({ decision: null });
    if (q.status === 'decided') and.push({ decision: { not: null } });
    if (q.decision?.length) and.push({ item: { decision: { in: q.decision } } });
    if (q.refusedBy?.length) and.push({ item: { OR: q.refusedBy.map(refuserWhere) } });
    if (q.workspaceId) and.push({ workspaceId: q.workspaceId });
    if (q.q) and.push({ OR: [{ item: { product: { name: { contains: literal(q.q), mode: 'insensitive' } } } }, { workspace: { name: { contains: literal(q.q), mode: 'insensitive' } } }] });
    const list = await this.moderation.appealsBy(and.length ? { AND: and } : {}, appealOrder(q.sort), q, actor, canWrite);
    const facts = await this.deciderFacts(list.data.map((a) => a.item.id));
    return { ...list, data: list.data.map((a) => ({ ...a, refusedBy: refuserOf(facts.get(a.item.id) ?? { reviewerId: a.item.reviewer?.id ?? null, aiFlags: [] }) })) };
  }

  // --- « Boutiques à surveiller » -----------------------------------------------------------------------------------------
  async shops(q: BoModerationShopsQuery): Promise<Page<BoModerationShopRowDto>> {
    return sys(async () => {
      const conds: Prisma.Sql[] = [];
      if (q.trustLevel?.length) conds.push(Prisma.sql`w."trustLevel"::text IN (${Prisma.join(q.trustLevel)})`);
      if (q.status?.length) conds.push(Prisma.sql`w."status"::text IN (${Prisma.join(q.status)})`);
      if (q.wilayaId) conds.push(Prisma.sql`w."senderWilayaId" = ${q.wilayaId}`);
      if (q.ownerId) conds.push(Prisma.sql`EXISTS (SELECT 1 FROM "User" u WHERE u."ownedWorkspaceId" = w."id" AND u."id" = ${q.ownerId}::uuid)`);
      if (q.planSlug?.length) {
        const current = Prisma.sql`sb."workspaceId" = w."id" AND sb."status"::text IN (${Prisma.join([...CURRENT_SUBSCRIPTIONS])})`;
        const onPlan = Prisma.sql`EXISTS (SELECT 1 FROM "Subscription" sb JOIN "Plan" p ON p."id" = sb."planId" WHERE ${current} AND p."slug" IN (${Prisma.join(q.planSlug)}))`;
        conds.push(q.planSlug.includes('free') ? Prisma.sql`(${onPlan} OR NOT EXISTS (SELECT 1 FROM "Subscription" sb WHERE ${current}))` : onPlan);
      }
      if (q.q) {
        const like = likePattern(q.q);
        conds.push(Prisma.sql`(w."name" ILIKE ${like} OR EXISTS (SELECT 1 FROM "User" u WHERE u."ownedWorkspaceId" = w."id" AND (u."firstName" ILIKE ${like} OR u."lastName" ILIKE ${like} OR u."email" ILIKE ${like})))`);
      }
      const filter = conds.length ? Prisma.sql`AND ${Prisma.join(conds, ' AND ')}` : Prisma.empty;
      const base = Prisma.sql`
        SELECT w."id", w."name", w."logoUrl", w."status"::text AS "status", w."trustLevel"::text AS "trustLevel", w."createdAt",
          (SELECT count(*) FROM "ModerationItem" m WHERE m."workspaceId" = w."id" AND m."status" IN ('rejected','appealed','appeal_rejected') AND m."decidedAt" >= now() - interval '30 days')::int AS "refused30d",
          (SELECT count(*) FROM "ModerationItem" m WHERE m."workspaceId" = w."id" AND m."decision" = 'counterfeit' AND m."status" IN ('rejected','appealed','appeal_rejected') AND m."decidedAt" >= now() - interval '90 days')::int AS "counterfeit90d",
          (SELECT count(*) FROM "Report" r WHERE r."targetWorkspaceId" = w."id" AND r."type" = 'merchant' AND r."createdAt" >= now() - interval '30 days')::int AS "reports30d"
        FROM "Workspace" w
        WHERE w."deletedAt" IS NULL AND w."status" <> 'purged' ${filter}`;
      const proposed = q.proposal === 'suspend' ? Prisma.sql`WHERE s."counterfeit90d" >= ${SUSPENSION_COUNTERFEIT} AND s."status" <> 'suspended'` : Prisma.empty;
      const { skip, take } = toSkipTake(q);
      const [rows, count] = await Promise.all([
        // the ORDER BY is one of the fixed expressions of `SHOP_ORDER_SQL` (the sort is an enum of the query schema)
        prisma.$queryRaw<ShopSql[]>`SELECT s.* FROM (${base}) s ${proposed} ORDER BY ${Prisma.raw(shopOrderSql(q.sort))} LIMIT ${take} OFFSET ${skip}`,
        prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM (${base}) s ${proposed}`,
      ]);
      const ids = rows.map((r) => r.id);
      const [owners, subs, changes] = await Promise.all([
        prisma.user.findMany({ where: { ownedWorkspaceId: { in: ids } }, select: { ownedWorkspaceId: true, firstName: true, lastName: true } }),
        prisma.subscription.findMany({ where: { workspaceId: { in: ids }, status: { in: [...CURRENT_SUBSCRIPTIONS] } }, select: { workspaceId: true, plan: { select: { slug: true, name: true } } }, orderBy: { createdAt: 'desc' } }),
        // when the trust level last changed: the audit log is the only place that keeps it (no column on the shop)
        prisma.auditLog.groupBy({ by: ['entityId'], where: { entity: 'Workspace', action: 'workspace.trust_level', entityId: { in: ids } }, _max: { at: true } }),
      ]);
      const data = rows.map((r): BoModerationShopRowDto => {
        const owner = owners.find((o) => o.ownedWorkspaceId === r.id);
        const plan = subs.find((s) => s.workspaceId === r.id)?.plan;
        return {
          id: r.id,
          name: r.name,
          owner: owner ? { firstName: owner.firstName ?? '', lastName: owner.lastName ?? '' } : null,
          plan: plan ? { slug: plan.slug, name: pickLocal(plan.name) } : { slug: 'free', name: freePlanName() },
          status: r.status,
          trustLevel: r.trustLevel,
          trustChangedAt: changes.find((c) => c.entityId === r.id)?._max.at?.toISOString() ?? null,
          createdAt: r.createdAt.toISOString(),
          refused30d: r.refused30d,
          counterfeit90d: r.counterfeit90d,
          reports30d: r.reports30d,
          proposal: shopProposal(r, SUSPENSION_COUNTERFEIT),
          logoUrl: r.logoUrl ?? null,
        };
      });
      return page(data, count[0]?.n ?? 0, q);
    });
  }

  // --- « Mots, marques et numéros interdits »: the lists of the local rules -------------------------------------------------
  async rules(q: BoModerationRulesQuery): Promise<Page<ModerationRuleDto>> {
    return sys(async () => {
      const and: Prisma.ModerationRuleWhereInput[] = [];
      if (q.kind?.length) and.push({ kind: { in: q.kind } });
      if (q.active !== undefined) and.push({ isActive: q.active });
      if (q.locale?.length) {
        const named = q.locale.filter((l): l is Exclude<typeof l, 'none'> => l !== 'none');
        and.push({ OR: [...(named.length ? [{ locale: { in: named } }] : []), ...(q.locale.includes('none') ? [{ locale: null }] : [])] });
      }
      if (q.q) and.push({ value: { contains: literal(q.q), mode: 'insensitive' } });
      const where: Prisma.ModerationRuleWhereInput = and.length ? { AND: and } : {};
      const [rows, total] = await Promise.all([prisma.moderationRule.findMany({ where, include: { createdBy: userRefSelect }, orderBy: ruleOrder(q.sort), ...toSkipTake(q) }), prisma.moderationRule.count({ where })]);
      return page(
        rows.map((r) => ({ id: r.id, key: r.key, kind: r.kind, value: r.value, locale: r.locale, categoryId: r.categoryId, referencePrice: r.referencePrice, isActive: r.isActive, createdBy: toUserRef(r.createdBy)!, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() })),
        total,
        q,
      );
    });
  }

  // --- figures -------------------------------------------------------------------------------------------------------------
  async summary(): Promise<BoModerationSummaryDto> {
    return sys(async () => {
      const since30 = new Date(Date.now() - 30 * DAY);
      const monthStart = algiersDayStart(`${algiersDay().slice(0, 8)}01`);
      const decided30: Prisma.ModerationItemWhereInput = { status: { in: DECIDED_STATUSES }, decidedAt: { gte: since30 } };
      const liveShop: Prisma.WorkspaceWhereInput = { deletedAt: null, status: { not: 'purged' } };
      const [pending, appealsPending, aiApproved30d, aiRefused30d, decisions30d, aiDecisions30d, delays, watch, trusted, proposed, suspendedThisMonth, refused30d, ruleCounts] = await Promise.all([
        prisma.moderationItem.count({ where: { status: 'pending' } }),
        prisma.moderationAppeal.count({ where: { decision: null } }),
        prisma.moderationItem.count({ where: { AND: [decided30, { status: { in: OUTCOME_STATUSES.approved } }, deciderWhere('ai')] } }),
        prisma.moderationItem.count({ where: { AND: [decided30, { status: { in: REFUSED_STATUSES } }, deciderWhere('ai')] } }),
        prisma.moderationItem.count({ where: decided30 }),
        prisma.moderationItem.count({ where: { AND: [decided30, deciderWhere('ai')] } }),
        prisma.$queryRaw<{ median: number | null }[]>`SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM ("decidedAt" - "submittedAt")) / 60)::float AS median FROM "ModerationItem" WHERE "reviewerId" IS NOT NULL AND "decidedAt" >= ${since30}`,
        prisma.workspace.count({ where: { ...liveShop, trustLevel: 'watch' } }),
        prisma.workspace.count({ where: { ...liveShop, trustLevel: 'trusted' } }),
        suspensionProposedShops(),
        prisma.workspace.count({ where: { deletedAt: null, status: 'suspended', suspendedAt: { gte: monthStart } } }),
        prisma.moderationItem.count({ where: { status: { in: REFUSED_STATUSES }, decidedAt: { gte: since30 } } }),
        prisma.moderationRule.groupBy({ by: ['kind'], _count: { _all: true } }),
      ]);
      const median = delays[0]?.median;
      const rules = Object.fromEntries(ModerationRuleKindValues.map((k) => [k, ruleCounts.find((c) => c.kind === k)?._count._all ?? 0])) as BoModerationSummaryDto['rules'];
      return {
        pending,
        appealsPending,
        aiApproved30d,
        aiRefused30d,
        decisions30d,
        aiDecisions30d,
        medianDelayMinutes30d: median === null || median === undefined ? null : Math.round(median),
        shops: { watch, trusted, suspensionProposed: proposed.length, suspendedThisMonth, refused30d },
        rules,
      };
    });
  }
}
