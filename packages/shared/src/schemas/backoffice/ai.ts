// New back office (m12, docs/specs/15-back-office-v3.md §5.6) — area « ai »: zod schemas and DTO types of the `admin/bo/ai/…` routes.
// Every exported name starts with `BoAi` (one flat namespace in `@djaber/shared`).
// The screen reads the existing `admin/ai-providers`, `admin/ai-models`, `admin/ai-routes`, `admin/ai-pricing…` and
// `admin/agent-presets…` routes first; these routes give only what those do not: the general instructions of every agent
// (versioned), the pricing versions as a list, and the platform-wide figures of the tabs Consommation, Coûts, Qualité des
// réponses and Apprentissage. No figure carries a customer's name, phone or message.
import { z } from 'zod';
import { AiRunKindValues, ChannelPlatformValues, InsightTypeValues } from '../../enums';
import type { CreditPricingDto } from '../admin';
import type { InboxUserRef } from '../inbox';

const id = z.string({ required_error: 'validation.required', invalid_type_error: 'validation.id' }).uuid('validation.id');
const csv = <T extends z.ZodTypeAny>(item: T) => z.preprocess((v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : v), z.array(item));
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.date');
const search = z.string().trim().min(2, 'validation.length').max(100, 'validation.length').optional();
const slug = z.string().trim().min(1).max(60);
const paging = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().refine((n) => n === 25 || n === 50 || n === 100, 'validation.range').default(25),
};
/** `sort=field` / `sort=-field`, limited to the fields of the list (anything else ⇒ 422 `fields.sort`, the screen drops it). */
const sortOf = (keys: readonly string[]) => z.string().refine((s) => keys.includes(s.replace(/^-/, '')), 'validation.invalid').optional();

// --- general instructions (PlatformSetting `ai_instructions`) ---------------------------------------------------------------
/**
 * Key of the `PlatformSetting` row that holds the general instructions: value `{ text, mode: 'full' }` — the text takes the
 * place of the conversation rules of the code. A row saved before 24/12/2026 has no `mode`: its text is an extra block
 * added after the rules of the code, until the next save.
 */
export const BO_AI_INSTRUCTIONS_KEY = 'ai_instructions';
/** Longest text the administrators may save (characters). The original text of the code is about 5 000. */
export const BO_AI_INSTRUCTIONS_MAX = 12000;
/** Versions returned beside the current text. */
export const BO_AI_INSTRUCTIONS_VERSIONS = 20;
/** Key of the `PlatformSetting` row that holds the saved models of the general instructions: value `{ items }`. */
export const BO_AI_INSTRUCTIONS_TEMPLATES_KEY = 'ai_instructions_templates';
/** Most models kept; a model saved under the name of another replaces it. */
export const BO_AI_INSTRUCTIONS_TEMPLATES_MAX = 20;

/**
 * `PUT admin/bo/ai/instructions` — `version` = the version the editor read (0 when nothing was ever saved): another
 * administrator saved since ⇒ `409 CONFLICT`, nothing is written. An empty `text` removes every conversation rule from the
 * agents: it is refused (`422 fields.text`) unless `allowEmpty` is true — the screen only sends it from its danger zone.
 */
export const BoAiInstructionsSaveSchema = z
  .object({
    text: z.string({ required_error: 'validation.required', invalid_type_error: 'validation.invalid' }).max(BO_AI_INSTRUCTIONS_MAX, 'validation.length'),
    reason: z.string({ required_error: 'validation.required' }).trim().max(500, 'validation.length'),
    version: z.number({ required_error: 'validation.required', invalid_type_error: 'validation.number' }).int().min(0),
    allowEmpty: z.boolean({ invalid_type_error: 'validation.invalid' }).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!v.text.trim() && !v.allowEmpty) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['text'], message: 'validation.required' });
  });
export type BoAiInstructionsSaveInput = z.infer<typeof BoAiInstructionsSaveSchema>;

/** `POST admin/bo/ai/instructions/templates` — keeps `text` as a model named `name` (same name, case ignored ⇒ replaced). */
export const BoAiInstructionsTemplateSaveSchema = z
  .object({
    name: z.string({ required_error: 'validation.required', invalid_type_error: 'validation.invalid' }).trim().min(2, 'validation.length').max(60, 'validation.length'),
    text: z.string({ required_error: 'validation.required', invalid_type_error: 'validation.invalid' }).trim().min(1, 'validation.required').max(BO_AI_INSTRUCTIONS_MAX, 'validation.length'),
  })
  .strict();
export type BoAiInstructionsTemplateSaveInput = z.infer<typeof BoAiInstructionsTemplateSaveSchema>;

/**
 * `POST admin/bo/ai/instructions/restore` — the text of `version` becomes a new version. `readVersion` (optional) = the
 * current version the screen read, checked like `version` of the save.
 */
export const BoAiInstructionsRestoreSchema = z
  .object({
    version: z.number({ required_error: 'validation.required', invalid_type_error: 'validation.number' }).int().min(1),
    reason: z.string({ required_error: 'validation.required' }).trim().max(500, 'validation.length'),
    readVersion: z.number({ invalid_type_error: 'validation.number' }).int().min(0).optional(),
  })
  .strict();
export type BoAiInstructionsRestoreInput = z.infer<typeof BoAiInstructionsRestoreSchema>;

export type BoAiInstructionsVersionDto = { version: number; text: string; chars: number; changedBy: InboxUserRef | null; reason: string | null; at: string; current: boolean };
/** A saved model of the general instructions: a text kept under a name, loaded into the editor on demand. */
export type BoAiInstructionsTemplateDto = { id: string; name: string; text: string; chars: number; savedBy: InboxUserRef | null; at: string };
/**
 * `GET admin/bo/ai/instructions` — while nothing was ever saved: `version` 0 and `text` = `defaultText` (the original text,
 * the conversation rules written in the code), which is what the agents follow.
 */
export type BoAiInstructionsDto = {
  text: string;
  version: number;
  updatedBy: InboxUserRef | null;
  updatedAt: string | null;
  maxChars: number;
  /** the original text of the code — what « Revenir au texte d'origine » puts back */
  defaultText: string;
  /** the text in force is the original text */
  isDefault: boolean;
  /** the last `BO_AI_INSTRUCTIONS_VERSIONS` versions, the newest first */
  versions: BoAiInstructionsVersionDto[];
  versionsTotal: number;
  /** the saved models, the newest first (at most `BO_AI_INSTRUCTIONS_TEMPLATES_MAX`) */
  templates: BoAiInstructionsTemplateDto[];
};

// --- pricing versions --------------------------------------------------------------------------------------------------------
export const BoAiPricingVersionSorts = ['version', 'effectiveAt', 'creditPriceDzd', 'usdToDzd'] as const;
/** `createdById`: the administrator who saved the version (the « Enregistrée par » picker lists the platform team). */
export const BoAiPricingVersionsQuerySchema = z.object({ ...paging, sort: sortOf(BoAiPricingVersionSorts), createdById: id.optional() }).strict();
export type BoAiPricingVersionsQuery = z.infer<typeof BoAiPricingVersionsQuerySchema>;
/** One `CreditPricing` version; `state`: the one in force, one that starts later, or a past one. */
export type BoAiPricingVersionDto = CreditPricingDto & { state: 'current' | 'scheduled' | 'past' };

// --- period and filters shared by the four figure tabs -----------------------------------------------------------------------
export const BoAiPeriodValues = ['7d', '30d', '90d'] as const;
export type BoAiPeriod = (typeof BoAiPeriodValues)[number];
/** Longest custom range (`from` … `to`), in days. */
export const BO_AI_RANGE_MAX_DAYS = 366;
const period = {
  /** the last 7 / 30 / 90 days of `Africa/Algiers`, today included; ignored when `from` and `to` are given */
  period: z.enum(BoAiPeriodValues).default('30d'),
  /** days of `Africa/Algiers`, both included */
  from: day.optional(),
  to: day.optional(),
};
const shopFilters = {
  /** name of the shop — and, on the lists built on the calls to the AI, of the agent, of the page or of the model */
  q: search,
  workspaceId: id.optional(),
  /** the plan the shop is on today, by its slug (links of before) or by its id (the « Plan » picker of the back office) */
  planSlug: csv(slug).optional(),
  planId: csv(id).optional(),
  /** the AI agent (one or several) · the agent template the agent was created from */
  agentId: csv(id).optional(),
  presetId: csv(id).optional(),
};
/**
 * Filters by relation of the lists built on the calls to the AI (`AiRun`): the model and its provider, the page the
 * conversation of the call belongs to and its network. A call with no conversation (an agent test, a generation) has no page.
 */
const runFilters = {
  modelId: csv(id).optional(),
  providerId: csv(id).optional(),
  channelId: csv(id).optional(),
  platform: csv(z.enum(ChannelPlatformValues)).optional(),
};
/** What the list was computed on — sent back in `meta` so the screen names the period it shows. */
export type BoAiRangeDto = { from: string; to: string; days: number };
export type BoAiDayPoint = { day: string; value: number };

// --- GET admin/bo/ai/usage (Consommation) ------------------------------------------------------------------------------------
export const BoAiUsageGroupValues = ['day', 'model', 'use', 'shop', 'plan', 'agent', 'page'] as const;
export type BoAiUsageGroup = (typeof BoAiUsageGroupValues)[number];
export const BoAiUsageSorts = ['label', 'runs', 'replies', 'inputTokens', 'outputTokens', 'tokens', 'credits'] as const;
export const BoAiUsageQuerySchema = z
  .object({
    ...paging,
    ...period,
    ...shopFilters,
    ...runFilters,
    sort: sortOf(BoAiUsageSorts),
    groupBy: z.enum(BoAiUsageGroupValues).default('day'),
    /** `AiRun.kind`: what the call was for */
    use: csv(z.enum(AiRunKindValues)).optional(),
  })
  .strict();
export type BoAiUsageQuery = z.infer<typeof BoAiUsageQuerySchema>;
/**
 * What a line of a grouped table is, beside its name: `imageUrl` = the logo of the shop (a shop line, an agent line) or
 * the picture of the page (a page line), null when none is stored and for every other grouping; `workspaceId` = the shop
 * of a shop / agent / page line (link to its record); `planId` = the plan of a plan line (the value of the `planId` filter).
 */
export type BoAiLineRef = { imageUrl: string | null; workspaceId: string | null; planId: string | null };
/**
 * One line of the grouped table. `key`: the day (`YYYY-MM-DD`), the model id, the use (`AiRun.kind`), the shop id, the
 * plan slug, the agent id or the page id; `label` / `sub`: its name and a second line (provider of a model, plan of a
 * shop, shop of an agent or of a page) — null for a day or a use, which the screen words itself.
 * `replies`: the calls that are answers to customers; `flagged`: the AI messages of the line reported in the period
 * (`Report.type = ai_message`); `orders`: the orders the AI created (`Order.source = ai`) for a shop, an agent or a page
 * line — null for the other groupings (an order has no model, no use).
 */
export type BoAiUsageRowDto = BoAiLineRef & { key: string; label: string | null; sub: string | null; runs: number; replies: number; inputTokens: number; outputTokens: number; tokens: number; credits: number; flagged: number; orders: number | null };
export type BoAiUsageTotals = { runs: number; inputTokens: number; outputTokens: number; tokens: number; credits: number; shops: number };
export type BoAiUsageMeta = { range: BoAiRangeDto; groupBy: BoAiUsageGroup; totals: BoAiUsageTotals; series: { day: string; tokens: number; credits: number; runs: number }[] };

// --- GET admin/bo/ai/costs (Coûts) -------------------------------------------------------------------------------------------
export const BoAiCostGroupValues = ['model', 'use', 'provider', 'shop', 'plan', 'day'] as const;
export type BoAiCostGroup = (typeof BoAiCostGroupValues)[number];
export const BoAiCostSorts = ['label', 'runs', 'tokens', 'cost', 'revenue', 'margin', 'perRun'] as const;
export const BoAiCostsQuerySchema = z
  .object({
    ...paging,
    ...period,
    ...shopFilters,
    ...runFilters,
    sort: sortOf(BoAiCostSorts),
    groupBy: z.enum(BoAiCostGroupValues).default('model'),
    use: csv(z.enum(AiRunKindValues)).optional(),
  })
  .strict();
export type BoAiCostsQuery = z.infer<typeof BoAiCostsQuerySchema>;
/**
 * Money is integer DZD. `cost` = tokens × the provider price of the model (USD) × the exchange rate of the pricing version
 * in force; `revenue` = credits charged × the price of a credit of that version; `margin` = revenue − cost.
 * `sharePct` = part of this line in the total cost; `perRunCentimes` = cost of one call in hundredths of a dinar.
 */
export type BoAiCostRowDto = BoAiLineRef & { key: string; label: string | null; sub: string | null; runs: number; inputTokens: number; outputTokens: number; costUsd: number; cost: number; revenue: number; margin: number; marginPct: number | null; sharePct: number | null; perRunCentimes: number | null };
export type BoAiCostTotals = {
  runs: number;
  costUsd: number;
  cost: number;
  /** cost of the calls no shop paid for (agent tests, page analyses, generations…) */
  unchargedCost: number;
  revenue: number;
  margin: number;
  marginPct: number | null;
  /** cost of the answers to customers ÷ their number, in hundredths of a dinar */
  perReplyCentimes: number | null;
  /** orders created by the AI in the period (`Order.source = ai`), and the cost of the period ÷ that number */
  aiOrders: number;
  perOrder: number | null;
};
export type BoAiCostMeta = { range: BoAiRangeDto; groupBy: BoAiCostGroup; totals: BoAiCostTotals; rates: { pricingVersion: number | null; usdToDzd: number; creditPriceDzd: number }; series: BoAiDayPoint[] };

// --- GET admin/bo/ai/quality (Qualité des réponses) --------------------------------------------------------------------------
export const BoAiQualityGroupValues = ['shop', 'agent', 'model', 'page'] as const;
export type BoAiQualityGroup = (typeof BoAiQualityGroupValues)[number];
export const BoAiQualitySorts = ['label', 'replies', 'flagged', 'handoffs', 'failed', 'fallback', 'unclear', 'latency', 'dislikes', 'conversations'] as const;
export const BoAiQualityQuerySchema = z
  .object({ ...paging, ...period, ...shopFilters, ...runFilters, sort: sortOf(BoAiQualitySorts), groupBy: z.enum(BoAiQualityGroupValues).default('shop') })
  .strict();
export type BoAiQualityQuery = z.infer<typeof BoAiQualityQuerySchema>;
/**
 * Figures of the answers to customers (`AiRun.kind = reply`) of the period.
 * `flagged`: reports of an AI message (`Report.type = ai_message`) made by a shop, a customer or the platform's own filter;
 * `handoffs`: answers that ended by handing the conversation to a human; `handoffConversations`: conversations concerned;
 * `failed`: answers in error; `fallback`: answers given by the backup model; `unclear`: answers the agent itself marked
 * as not understood / unknown topic; `avgLatencyMs`: time the model took; `likes` / `dislikes`: customers' reactions.
 * `conversations`: conversations the answers of the line belong to; `orders`: orders the AI created (`Order.source = ai`)
 * for a shop, an agent or a page line — null for a model line (an order has no model); `orderRatePct`: orders ÷
 * conversations, one decimal, null when one of them is missing.
 */
export type BoAiQualityRowDto = {
  key: string;
  label: string | null;
  sub: string | null;
  /** shop of a shop, an agent or a page line (link to its record) */
  workspaceId: string | null;
  /** logo of the shop (shop and agent lines) · picture of the page (page line); null when none is stored, and for a model */
  imageUrl: string | null;
  conversations: number;
  orders: number | null;
  orderRatePct: number | null;
  replies: number;
  flagged: number;
  handoffs: number;
  handoffConversations: number;
  failed: number;
  fallback: number;
  unclear: number;
  avgLatencyMs: number | null;
  likes: number;
  dislikes: number;
};
export type BoAiQualityTotals = Omit<BoAiQualityRowDto, 'key' | 'label' | 'sub' | 'workspaceId' | 'imageUrl' | 'orders' | 'orderRatePct'> & { p95LatencyMs: number | null };
export type BoAiQualityMeta = {
  range: BoAiRangeDto;
  groupBy: BoAiQualityGroup;
  totals: BoAiQualityTotals;
  /** reports of AI messages of the period, by stored reason (`Report.reason`) and by who reported */
  flaggedByReason: { reason: string; count: number }[];
  flaggedByReporter: { reporter: string; count: number }[];
};

// --- GET admin/bo/ai/learning (Apprentissage) --------------------------------------------------------------------------------
export const BoAiLearningGroupValues = ['shop', 'agent'] as const;
export type BoAiLearningGroup = (typeof BoAiLearningGroupValues)[number];
export const BoAiLearningStateValues = ['pending', 'none_pending'] as const;
export const BoAiLearningSorts = ['label', 'raised', 'pending', 'resolved', 'dismissed', 'faqLearned', 'faqWaiting', 'lastAt'] as const;
export const BoAiLearningQuerySchema = z
  .object({
    ...paging,
    ...period,
    ...shopFilters,
    sort: sortOf(BoAiLearningSorts),
    groupBy: z.enum(BoAiLearningGroupValues).default('shop'),
    /** `AgentInsight.type` */
    type: csv(z.enum(InsightTypeValues)).optional(),
    /** `pending`: lines with insights still waiting for the shop; `none_pending`: lines with none waiting */
    state: z.enum(BoAiLearningStateValues).optional(),
  })
  .strict();
export type BoAiLearningQuery = z.infer<typeof BoAiLearningQuerySchema>;
/**
 * What the agents raised and what the shops did with it. `raised`: insights (`AgentInsight`) created in the period;
 * `pending` / `resolved` / `dismissed`: their state today; `toInstruction` / `toFaq` / `toProduct`: resolved by adding an
 * instruction, a FAQ entry or a product; `faqLearned`: FAQ entries the platform proposed in the period (from the team's
 * replies, from the AI, from the page — `AgentFaq.source`), `faqWaiting`: those the shop has not switched on.
 * The text of a customer's message never leaves.
 */
export type BoAiLearningRowDto = {
  key: string;
  label: string | null;
  sub: string | null;
  workspaceId: string | null;
  /** logo of the shop of the line; null when none is stored */
  imageUrl: string | null;
  raised: number;
  pending: number;
  resolved: number;
  dismissed: number;
  toInstruction: number;
  toFaq: number;
  toProduct: number;
  faqLearned: number;
  faqWaiting: number;
  lastAt: string | null;
};
export type BoAiLearningTotals = Omit<BoAiLearningRowDto, 'key' | 'label' | 'sub' | 'workspaceId' | 'imageUrl' | 'lastAt'> & { shops: number };
export type BoAiLearningMeta = { range: BoAiRangeDto; groupBy: BoAiLearningGroup; totals: BoAiLearningTotals; byType: { type: string; count: number }[]; series: BoAiDayPoint[] };
