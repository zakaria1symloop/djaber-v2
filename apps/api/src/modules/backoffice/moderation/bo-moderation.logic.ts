// New back office — area « moderation » (15 §5.3): the pure rules of the `admin/bo/moderation/…` lists — who took a decision,
// which rows a filter keeps, in which order. No database call here (unit tested in `bo-moderation.logic.spec.ts`).
import type { Prisma } from '@djaber/db';
import { MODERATION_AI_REVIEW_FLAG, type BoModerationDecider, type BoModerationOutcome } from '@djaber/shared';

type ItemWhere = Prisma.ModerationItemWhereInput;
type ItemStatus = 'pending' | 'approved' | 'auto_approved' | 'rejected' | 'changes_requested' | 'appealed' | 'appeal_rejected';

/** Statuses of an item somebody (or a rule) has decided. */
export const DECIDED_STATUSES: ItemStatus[] = ['approved', 'auto_approved', 'rejected', 'changes_requested', 'appealed', 'appeal_rejected'];
export const REFUSED_STATUSES: ItemStatus[] = ['rejected', 'appealed', 'appeal_rejected'];
export const OUTCOME_STATUSES: Record<BoModerationOutcome, ItemStatus[]> = { approved: ['approved', 'auto_approved'], refused: REFUSED_STATUSES, changes_requested: ['changes_requested'] };
export const outcomeOf = (status: string): BoModerationOutcome => (status === 'approved' || status === 'auto_approved' ? 'approved' : status === 'changes_requested' ? 'changes_requested' : 'refused');

/** The entry of `aiFlags` the AI leaves when it decided alone (`moderation-ai.ts` `aiOpinionFlag`). */
const aiDecidedFlag = (decided: 'approved' | 'rejected'): ItemWhere => ({ aiFlags: { array_contains: [{ code: MODERATION_AI_REVIEW_FLAG, decided }] } });
const AI_DECIDED: ItemWhere = { OR: [aiDecidedFlag('approved'), aiDecidedFlag('rejected')] };
/** A refusal a moderator cancelled on appeal is a person's decision, whoever refused first. */
const OVERTURNED: ItemWhere = { appeal: { is: { decision: 'overturned' } } };

/**
 * Who took the decision an item shows today:
 *  - `person` a member of the platform team decided it (`reviewerId`), or cancelled the refusal on appeal;
 *  - `ai` nobody did and the AI left its decision in `aiFlags` (`moderation_policy.aiAutoDecide`);
 *  - `rules` nobody did and the AI did not: the local rules (pre-screen approval, forbidden word or category).
 */
export const deciderWhere = (who: BoModerationDecider): ItemWhere => {
  if (who === 'person') return { OR: [{ reviewerId: { not: null } }, OVERTURNED] };
  if (who === 'ai') return { AND: [{ reviewerId: null }, { NOT: OVERTURNED }, AI_DECIDED] };
  return { AND: [{ reviewerId: null }, { NOT: OVERTURNED }, { NOT: AI_DECIDED }] };
};
/** Who first refused an item that is contested (the appeal is not decided yet, or is: the first refusal is what is read). */
export const refuserWhere = (who: BoModerationDecider): ItemWhere => {
  if (who === 'person') return { reviewerId: { not: null } };
  if (who === 'ai') return { AND: [{ reviewerId: null }, aiDecidedFlag('rejected')] };
  return { AND: [{ reviewerId: null }, { NOT: aiDecidedFlag('rejected') }] };
};

const aiDecided = (aiFlags: unknown): 'approved' | 'rejected' | null => {
  if (!Array.isArray(aiFlags)) return null;
  const o = aiFlags.find((f) => f && typeof f === 'object' && (f as { code?: unknown }).code === MODERATION_AI_REVIEW_FLAG) as { decided?: unknown } | undefined;
  return o?.decided === 'approved' || o?.decided === 'rejected' ? o.decided : null;
};
/** The same rule as `deciderWhere`, read on one row. */
export const deciderOf = (r: { reviewerId: string | null; aiFlags: unknown; appealDecision?: string | null }): BoModerationDecider =>
  r.reviewerId || r.appealDecision === 'overturned' ? 'person' : aiDecided(r.aiFlags) ? 'ai' : 'rules';
/** The same rule as `refuserWhere`, read on one row. */
export const refuserOf = (r: { reviewerId: string | null; aiFlags: unknown }): BoModerationDecider => (r.reviewerId ? 'person' : aiDecided(r.aiFlags) === 'rejected' ? 'ai' : 'rules');

/** « Avis de l'IA » filter of the waiting items: what the AI answered, or `none` when it did not read the item. */
export const aiVerdictWhere = (verdicts: readonly string[]): ItemWhere => ({
  OR: verdicts.map((verdict) =>
    verdict === 'none' ? { NOT: { aiFlags: { array_contains: [{ code: MODERATION_AI_REVIEW_FLAG }] } } } : { aiFlags: { array_contains: [{ code: MODERATION_AI_REVIEW_FLAG, verdict }] } },
  ),
});

/** Subscriptions that give a shop its plan today; a shop without one is on the free plan. */
export const CURRENT_SUBSCRIPTIONS = ['trial', 'active', 'dunning'] as const;
/** Shops on one of these plans (`free` also keeps the shops that have no current subscription). */
export const planWhere = (slugs: readonly string[]): Prisma.WorkspaceWhereInput => ({
  OR: [
    { subscriptions: { some: { status: { in: [...CURRENT_SUBSCRIPTIONS] }, plan: { slug: { in: [...slugs] } } } } },
    ...(slugs.includes('free') ? [{ subscriptions: { none: { status: { in: [...CURRENT_SUBSCRIPTIONS] } } } }] : []),
  ],
});

const split = (sort: string): { field: string; dir: 'asc' | 'desc' } => ({ field: sort.replace(/^-/, ''), dir: sort.startsWith('-') ? 'desc' : 'asc' });
const flip = (d: 'asc' | 'desc'): 'asc' | 'desc' => (d === 'asc' ? 'desc' : 'asc');

/** Order of the waiting items. `urgency`: urgent first, then the earliest deadline (the order of ADM-10). The id closes every order. */
export const productOrder = (sort: string): Prisma.ModerationItemOrderByWithRelationInput[] => {
  const { field, dir } = split(sort);
  if (field === 'submittedAt') return [{ submittedAt: dir }, { id: dir }];
  if (field === 'name') return [{ product: { name: dir } }, { id: 'asc' }];
  if (field === 'workspace') return [{ workspace: { name: dir } }, { submittedAt: 'asc' }, { id: 'asc' }];
  if (field === 'price') return [{ product: { price: dir } }, { id: 'asc' }];
  if (field === 'aiScore') return [{ aiScore: { sort: dir, nulls: 'last' } }, { id: 'asc' }];
  return [{ priority: flip(dir) }, { slaDueAt: dir }, { submittedAt: dir }, { id: dir }];
};
export const decisionOrder = (sort: string): Prisma.ModerationItemOrderByWithRelationInput[] => {
  const { field, dir } = split(sort);
  if (field === 'name') return [{ product: { name: dir } }, { id: 'asc' }];
  if (field === 'workspace') return [{ workspace: { name: dir } }, { decidedAt: 'desc' }, { id: 'asc' }];
  return [{ decidedAt: dir }, { id: dir }];
};
export const appealOrder = (sort: string): Prisma.ModerationAppealOrderByWithRelationInput[] => {
  const { field, dir } = split(sort);
  if (field === 'name') return [{ item: { product: { name: dir } } }, { id: 'asc' }];
  if (field === 'workspace') return [{ workspace: { name: dir } }, { deadlineAt: 'asc' }, { id: 'asc' }];
  if (field === 'submittedAt') return [{ submittedAt: dir }, { id: dir }];
  return [{ deadlineAt: dir }, { id: dir }];
};
export const ruleOrder = (sort: string): Prisma.ModerationRuleOrderByWithRelationInput[] => {
  const { field, dir } = split(sort);
  const then: Prisma.ModerationRuleOrderByWithRelationInput[] = [{ value: 'asc' }, { id: 'asc' }];
  if (field === 'kind') return [{ kind: dir }, ...then];
  if (field === 'isActive') return [{ isActive: dir }, ...then];
  if (field === 'updatedAt') return [{ updatedAt: dir }, ...then];
  if (field === 'locale') return [{ locale: { sort: dir, nulls: 'last' } }, ...then];
  if (field === 'referencePrice') return [{ referencePrice: { sort: dir, nulls: 'last' } }, ...then];
  return [{ value: dir }, { id: 'asc' }];
};

/**
 * ORDER BY of the shops list — a fixed expression per sort field (never text from the request). `trustLevel` is read as the
 * attention it asks for: watch, new, standard, trusted.
 */
export const SHOP_ORDER_SQL = {
  name: 'lower(s."name")',
  trustLevel: `CASE s."trustLevel" WHEN 'watch' THEN 0 WHEN 'new' THEN 1 WHEN 'standard' THEN 2 ELSE 3 END`,
  refused30d: 's."refused30d"',
  reports30d: 's."reports30d"',
  counterfeit90d: 's."counterfeit90d"',
} as const;
export const shopOrderSql = (sort: string): string => {
  const { field, dir } = split(sort);
  const expr = SHOP_ORDER_SQL[field as keyof typeof SHOP_ORDER_SQL] ?? SHOP_ORDER_SQL.refused30d;
  return `${expr} ${dir === 'desc' ? 'DESC' : 'ASC'}, lower(s."name") ASC, s."id" ASC`;
};

/** 04 §12: a shop is proposed for suspension at 5 counterfeit refusals in 90 days, unless it is already suspended. */
export const shopProposal = (s: { counterfeit90d: number; status: string }, threshold: number): 'suspend' | null => (s.counterfeit90d >= threshold && s.status !== 'suspended' ? 'suspend' : null);

/** `%` and `_` typed in a search are letters, not wildcards. */
export const likePattern = (q: string): string => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
