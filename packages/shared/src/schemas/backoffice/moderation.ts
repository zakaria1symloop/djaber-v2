// New back office (m12, docs/specs/15-back-office-v3.md §5.3) — area « moderation »: zod schemas and DTO types of the
// `admin/bo/moderation/…` routes. Every exported name starts with `BoModeration` (one flat namespace in `@djaber/shared`).
// The decisions themselves (approve, refuse, ask a change, appeal, trust level, rules) stay on the `admin/moderation/…` routes.
import { z } from 'zod';
import { LocaleValues, ModerationDecisionValues, ModerationItemTypeValues, ModerationRuleKindValues, TrustLevelValues } from '../../enums';
import type { ModerationAppealDto, ModerationItemDto } from '../admin-ops';

const id = z.string({ required_error: 'validation.required', invalid_type_error: 'validation.id' }).uuid('validation.id');
const csv = <T extends z.ZodTypeAny>(item: T) => z.preprocess((v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : v), z.array(item));
const flag = z.preprocess((v) => (v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v), z.boolean());
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.date');
const pageSize = z.coerce.number().refine((n) => n === 25 || n === 50 || n === 100, 'validation.range').default(25);
const paging = { page: z.coerce.number().int().min(1).default(1), pageSize };
const search = z.string().trim().min(2, 'validation.length').max(100, 'validation.length').optional();
const planSlug = csv(z.string().trim().min(1).max(40));
/** `name` and `-name` of every field */
const sorts = <T extends string>(fields: readonly T[]) => fields.flatMap((f) => [f, `-${f}`]) as [string, ...string[]];
const ordered = (v: { from?: string; to?: string }, ctx: z.RefinementCtx) => {
  if (v.from && v.to && v.from > v.to) ctx.addIssue({ code: 'custom', path: ['to'], message: 'validation.range' });
};

/** Who took a decision: a person of the platform team, the AI alone (`moderation_policy.aiAutoDecide`), or the local rules. */
export const BO_MODERATION_DECIDERS = ['person', 'ai', 'rules'] as const;
export type BoModerationDecider = (typeof BO_MODERATION_DECIDERS)[number];
/** What the AI answered on a waiting item (`none`: it did not read it). */
export const BO_MODERATION_AI_VERDICT_FILTERS = ['ok', 'doubt', 'forbidden', 'none'] as const;
/** The outcome of a decision, whoever took it. */
export const BO_MODERATION_OUTCOMES = ['approved', 'refused', 'changes_requested'] as const;
export type BoModerationOutcome = (typeof BO_MODERATION_OUTCOMES)[number];

// --- « Produits à valider » (BO-04) -------------------------------------------------------------------------------------------
export const BO_MODERATION_PRODUCT_SORTS = ['urgency', 'submittedAt', 'name', 'workspace', 'price', 'aiScore'] as const;
/**
 * `GET /admin/bo/moderation/products` (`admin.moderation.read`) — what waits for a decision, with the filters by relation
 * and the sorts the queue of `GET /admin/moderation/items` does not have. Rows are `ModerationItemDto`.
 */
export const BoModerationProductsQuerySchema = z
  .object({
    ...paging,
    q: search,
    workspaceId: id.optional(),
    categoryId: id.optional(),
    type: csv(z.enum(ModerationItemTypeValues)).optional(),
    /** code of an alert of the local rules (`protected_brand`, `blocked_word`…) */
    aiFlag: csv(z.string().trim().min(1).max(40)).optional(),
    aiVerdict: csv(z.enum(BO_MODERATION_AI_VERDICT_FILTERS)).optional(),
    planSlug: planSlug.optional(),
    trustLevel: csv(z.enum(TrustLevelValues)).optional(),
    /** received between two Africa/Algiers days, both included */
    from: day.optional(),
    to: day.optional(),
    sort: z.enum(sorts(BO_MODERATION_PRODUCT_SORTS)).default('urgency'),
  })
  .strict()
  .superRefine(ordered);
export type BoModerationProductsQuery = z.infer<typeof BoModerationProductsQuerySchema>;

// --- « Décisions déjà prises » (BO-04g) ---------------------------------------------------------------------------------------
export const BO_MODERATION_DECISION_SORTS = ['decidedAt', 'name', 'workspace'] as const;
/** `GET /admin/bo/moderation/decisions` (`admin.moderation.read`) — every decision taken, by a person, the AI or the rules. */
export const BoModerationDecisionsQuerySchema = z
  .object({
    ...paging,
    q: search,
    outcome: csv(z.enum(BO_MODERATION_OUTCOMES)).optional(),
    decidedBy: csv(z.enum(BO_MODERATION_DECIDERS)).optional(),
    /** one member of the platform team */
    reviewerId: id.optional(),
    /** motif of a refusal / change request */
    decision: csv(z.enum(ModerationDecisionValues)).optional(),
    workspaceId: id.optional(),
    type: csv(z.enum(ModerationItemTypeValues)).optional(),
    /** decided between two Africa/Algiers days, both included */
    from: day.optional(),
    to: day.optional(),
    sort: z.enum(sorts(BO_MODERATION_DECISION_SORTS)).default('-decidedAt'),
  })
  .strict()
  .superRefine(ordered);
export type BoModerationDecisionsQuery = z.infer<typeof BoModerationDecisionsQuerySchema>;
export type BoModerationDecisionRowDto = ModerationItemDto & { decidedBy: BoModerationDecider; outcome: BoModerationOutcome };

// --- « Contestations » (BO-04f) -----------------------------------------------------------------------------------------------
export const BO_MODERATION_APPEAL_SORTS = ['submittedAt', 'deadlineAt', 'name', 'workspace'] as const;
/** `GET /admin/bo/moderation/appeals` (`admin.moderation.read`) — the refusals a shop contests. */
export const BoModerationAppealsQuerySchema = z
  .object({
    ...paging,
    q: search,
    status: z.enum(['pending', 'decided']).optional(),
    /** motif of the refusal that is contested */
    decision: csv(z.enum(ModerationDecisionValues)).optional(),
    refusedBy: csv(z.enum(BO_MODERATION_DECIDERS)).optional(),
    workspaceId: id.optional(),
    sort: z.enum(sorts(BO_MODERATION_APPEAL_SORTS)).default('deadlineAt'),
  })
  .strict();
export type BoModerationAppealsQuery = z.infer<typeof BoModerationAppealsQuerySchema>;
export type BoModerationAppealRowDto = ModerationAppealDto & { refusedBy: BoModerationDecider };

// --- « Boutiques à surveiller » (BO-04c) --------------------------------------------------------------------------------------
export const BO_MODERATION_SHOP_SORTS = ['name', 'trustLevel', 'refused30d', 'reports30d', 'counterfeit90d'] as const;
/**
 * `GET /admin/bo/moderation/shops` (`admin.moderation.read`) — every shop with what moderation knows of it: trust level,
 * refusals of the last 30 days, reports about the shop, and whether its suspension is proposed (≥ 5 counterfeit refusals
 * in 90 days, 04 §12). No customer data.
 */
export const BoModerationShopsQuerySchema = z
  .object({
    ...paging,
    q: search,
    trustLevel: csv(z.enum(TrustLevelValues)).optional(),
    status: csv(z.enum(['active', 'suspended', 'deletion_scheduled'])).optional(),
    planSlug: planSlug.optional(),
    /** `suspend`: only the shops whose suspension is proposed */
    proposal: z.enum(['suspend']).optional(),
    wilayaId: z.coerce.number().int().min(1).max(99).optional(),
    /** the person who owns the shop (a list is filtered by its relations — owner's test of 23/12/2026) */
    ownerId: z.string().uuid().optional(),
    sort: z.enum(sorts(BO_MODERATION_SHOP_SORTS)).default('-refused30d'),
  })
  .strict();
export type BoModerationShopsQuery = z.infer<typeof BoModerationShopsQuerySchema>;
export type BoModerationShopRowDto = {
  id: string;
  name: string;
  /** the owner of the shop (a merchant, never a customer) */
  owner: { firstName: string; lastName: string } | null;
  plan: { slug: string; name: string };
  status: 'active' | 'suspended' | 'deletion_scheduled';
  trustLevel: (typeof TrustLevelValues)[number];
  /** when the level was last changed (audit log, kept 24 months); null: never changed since the shop was created */
  trustChangedAt: string | null;
  createdAt: string;
  /** items refused in the last 30 days (contested ones included) */
  refused30d: number;
  /** counterfeit refusals of the last 90 days — what the proposal reads */
  counterfeit90d: number;
  /** reports about the shop received in the last 30 days */
  reports30d: number;
  /** `suspend`: proposed for suspension (never suspended automatically) */
  proposal: 'suspend' | null;
  /** the logo the shop uploaded; null when it has none */
  logoUrl?: string | null;
};

// --- « Mots, marques et numéros interdits » (BO-04h) --------------------------------------------------------------------------
export const BO_MODERATION_RULE_SORTS = ['value', 'kind', 'locale', 'isActive', 'updatedAt', 'referencePrice'] as const;
/** `GET /admin/bo/moderation/rules` (`admin.moderation.read`) — the lists the local rules read, one page at a time. */
export const BoModerationRulesQuerySchema = z
  .object({
    ...paging,
    q: z.string().trim().min(1, 'validation.length').max(100, 'validation.length').optional(),
    kind: csv(z.enum(ModerationRuleKindValues)).optional(),
    /** `none`: the entries without a language */
    locale: csv(z.union([z.enum(LocaleValues), z.literal('none')])).optional(),
    active: flag.optional(),
    sort: z.enum(sorts(BO_MODERATION_RULE_SORTS)).default('value'),
  })
  .strict();
export type BoModerationRulesQuery = z.infer<typeof BoModerationRulesQuerySchema>;

// --- figures of the page ------------------------------------------------------------------------------------------------------
/** `GET /admin/bo/moderation/summary` (`admin.moderation.read`) — the tiles and the sentences of the tabs. Counts only. */
export type BoModerationSummaryDto = {
  /** items waiting for a decision */
  pending: number;
  /** contested refusals waiting for an answer */
  appealsPending: number;
  /** last 30 days */
  aiApproved30d: number;
  aiRefused30d: number;
  /** every decision of the last 30 days (person, AI, rules) and the share the AI took alone */
  decisions30d: number;
  aiDecisions30d: number;
  /** median minutes between reception and a person's decision, last 30 days; null: no decision */
  medianDelayMinutes30d: number | null;
  shops: { watch: number; trusted: number; suspensionProposed: number; suspendedThisMonth: number; refused30d: number };
  /** entries of each list of the local rules */
  rules: Record<(typeof ModerationRuleKindValues)[number], number>;
};
