// New back office (m12, docs/specs/15-back-office-v3.md §5.8) — area « reports »: zod schemas and DTO types of the `admin/bo/reports/…` routes.
// Every exported name starts with `BoReports` (one flat namespace in `@djaber/shared`).
// One route per tab of « Rapports & statistiques » (Figma BO-11 … BO-11i). A tab route answers a page of the ONE table of
// the tab (`data`) and, in `meta`, the days the figures were computed on, the KPI tiles and the one chart. Figures are
// platform-wide aggregates: no route returns a customer's name, phone or address — « Clients finaux » is counts only.
import { z } from 'zod';

const uuid = z.string({ invalid_type_error: 'validation.id' }).uuid('validation.id');
const csv = <T extends z.ZodTypeAny>(item: T) => z.preprocess((v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : v), z.array(item).max(60, 'validation.range'));
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.date').refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), 'validation.date');
const search = z.string().trim().min(2, 'validation.length').max(100, 'validation.length').optional();
const slug = z.string().trim().min(1).max(60);
const flag = z.preprocess((v) => (v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v), z.boolean({ invalid_type_error: 'validation.invalid' })).optional();
const paging = {
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().refine((n) => n === 25 || n === 50 || n === 100, 'validation.range').default(25),
};
/** `sort=field` / `sort=-field`, limited to the fields of the list (anything else ⇒ 422 `fields.sort`). */
const sortOf = (keys: readonly string[]) => z.string().refine((s) => keys.includes(s.replace(/^-/, '')), 'validation.invalid').optional();
const wilayaIds = csv(z.coerce.number().int().min(1).max(99)).optional();

// --- tabs ---------------------------------------------------------------------------------------------------------------------
/** The tabs of the screen, in their order (`?tab=`; the first one has no parameter). */
export const BoReportsTabValues = ['overview', 'shops', 'sales', 'ai', 'delivery', 'social', 'revenue', 'customers', 'exports'] as const;
export type BoReportsTab = (typeof BoReportsTabValues)[number];
/** The tabs whose table can be exported as a file (every tab but « Exports » itself). */
export const BoReportsReportValues = ['overview', 'shops', 'sales', 'ai', 'delivery', 'social', 'revenue', 'customers'] as const;
export type BoReportsReport = (typeof BoReportsReportValues)[number];

// --- period -------------------------------------------------------------------------------------------------------------------
export const BoReportsPeriodValues = ['7d', '30d', '90d', '365d'] as const;
export type BoReportsPeriod = (typeof BoReportsPeriodValues)[number];
/** Longest range a report is computed on (`from` … `to`, both included), in days of `Africa/Algiers`. */
export const BO_REPORTS_RANGE_MAX_DAYS = 366;
/** Months drawn by « Revenu par mois » (the month of the last day of the period and the ones before it). */
export const BO_REPORTS_REVENUE_MONTHS = 6;
/** Most lines written in one export file. */
export const BO_REPORTS_EXPORT_MAX_ROWS = 5000;
const period = {
  /** the last 7 / 30 / 90 / 365 days of `Africa/Algiers`, today included; ignored when `from` and `to` are given */
  period: z.enum(BoReportsPeriodValues).default('30d'),
  /** days of `Africa/Algiers`, both included (both or none) */
  from: day.optional(),
  to: day.optional(),
  /** « Comparer à la période d'avant »: the tiles also carry the figure of the same number of days just before */
  compare: flag,
};
const uuids = csv(uuid).optional();
/**
 * Filters by relation (owner's test of 23/12/2026: a list is filtered by the records it is linked to). The value is the id
 * of a record picked in `GET admin/bo/lookup/<entity>`; the older slug filters keep working beside them.
 */
const plan = {
  planSlug: csv(slug).optional(),
  /** the offer, picked among the offers (`planSlug` keeps working) */
  planId: uuids,
};
const shop = { workspaceId: uuid.optional(), ...plan };
/** « Agent IA » of a shop: one that answers, only paused ones, none. */
export const BoReportsAgentStateValues = ['active', 'paused', 'none'] as const;
/** What a shop has, for the tabs whose lines are shops. */
const shopLinks = {
  /** the person who owns the shop */
  ownerId: uuid.optional(),
  /** the shop has an active account at one of these delivery companies */
  courier: csv(z.enum(['zrexpress', 'yalidine', 'ecotrack'])).optional(),
  /** the shop has a connected page on one of these networks */
  platform: csv(z.enum(['facebook', 'instagram'])).optional(),
  /** « Agent IA »: the shop has an agent that answers (`active`), only paused ones (`paused`) or none (`none`) */
  agentState: z.enum(BoReportsAgentStateValues).optional(),
  /** « Agent type »: the shop has an agent made from one of these templates */
  presetId: uuids,
};

export const BoReportsCourierValues = ['zrexpress', 'yalidine', 'ecotrack', 'manual'] as const;
export type BoReportsCourier = (typeof BoReportsCourierValues)[number];
export const BoReportsPlatformValues = ['facebook', 'instagram'] as const;
export const BoReportsOrderSourceValues = ['ai', 'manual', 'mobile', 'api', 'import'] as const;
export const BoReportsDeliveryModeValues = ['home', 'stopdesk'] as const;
export const BoReportsPaymentMethodValues = ['cib', 'edahabia', 'manual_transfer', 'manual_ccp', 'manual_cash', 'google_play', 'app_store'] as const;

// --- shared answer ------------------------------------------------------------------------------------------------------------
export type BoReportsRangeDto = { from: string; to: string; days: number };
export type BoReportsUnit = 'count' | 'money' | 'pct' | 'rating' | 'days';
/**
 * One KPI tile. `value` null = no data to compute it on (a rate of nothing). `previous`: the same figure on the days just
 * before — only when `compare` is asked and the figure is a flow (a stock read today has no « before »).
 */
export type BoReportsKpiDto = { key: string; unit: BoReportsUnit; value: number | null; previous: number | null };
/** `day` / `week` (`YYYY-MM-DD`, the Monday for a week) · `month` (`YYYY-MM`) · `hour` (`0`…`23`) · `category` (a code the screen names). */
export type BoReportsChartDto = { bucket: 'day' | 'week' | 'month' | 'hour' | 'category'; unit: BoReportsUnit; points: { key: string; value: number; previous: number | null }[] };
export type BoReportsMeta = { range: BoReportsRangeDto; previous: BoReportsRangeDto | null; groupBy: string | null; kpis: BoReportsKpiDto[]; chart: BoReportsChartDto };

// --- Vue d'ensemble (BO-11) ---------------------------------------------------------------------------------------------------
export const BoReportsOverviewSorts = ['name', 'orders', 'deliveredPct', 'returnedPct', 'revenue', 'aiOrders', 'credits', 'rating'] as const;
export const BoReportsOverviewQuerySchema = z
  .object({
    ...paging,
    ...period,
    ...shop,
    q: search,
    sort: sortOf(BoReportsOverviewSorts),
    /** wilaya of the shop */
    wilayaId: wilayaIds,
    ...shopLinks,
  })
  .strict();
export type BoReportsOverviewQuery = z.infer<typeof BoReportsOverviewQuerySchema>;
export type BoReportsWilayaRef = { id: number; code: string; name: string };
/** One shop. `deliveredPct` / `returnedPct`: share of the orders that left the shop in the period (04 §22); null when none left. */
export type BoReportsOverviewRowDto = {
  id: string;
  name: string;
  planSlug: string;
  planName: string;
  /** the logo of the shop (its picture in the table); absent when it has none */
  logoUrl?: string;
  wilaya: BoReportsWilayaRef | null;
  orders: number;
  deliveredPct: number | null;
  returnedPct: number | null;
  /** Σ total of the orders delivered in the period (04 §4), integer DZD */
  revenue: number;
  aiOrders: number;
  aiPct: number | null;
  /** credits the AI used in the period (the consumption of `credits/consumption.ts`) */
  credits: number;
  rating: number | null;
};

// --- Boutiques (BO-11b) -------------------------------------------------------------------------------------------------------
export const BoReportsShopsSorts = ['name', 'plan', 'createdAt', 'orders', 'revenue', 'aiReplies', 'lastActivityAt'] as const;
export const BoReportsShopsQuerySchema = z
  .object({ ...paging, ...period, ...plan, q: search, sort: sortOf(BoReportsShopsSorts), /** wilaya of the shop */ wilayaId: wilayaIds, createdFrom: day.optional(), createdTo: day.optional(), ...shopLinks })
  .strict();
export type BoReportsShopsQuery = z.infer<typeof BoReportsShopsQuerySchema>;
export type BoReportsShopRowDto = { id: string; name: string; /** the logo of the shop; absent when it has none */ logoUrl?: string; planSlug: string; planName: string; createdAt: string; orders: number; revenue: number; aiReplies: number; lastActivityAt: string | null };

// --- Ventes & commandes (BO-11c) ----------------------------------------------------------------------------------------------
export const BoReportsSalesGroupValues = ['wilaya', 'shop', 'plan', 'source'] as const;
export type BoReportsSalesGroup = (typeof BoReportsSalesGroupValues)[number];
export const BoReportsSalesSorts = ['label', 'orders', 'confirmedPct', 'deliveredPct', 'returnedPct', 'sales', 'basket'] as const;
export const BoReportsSalesQuerySchema = z
  .object({
    ...paging,
    ...period,
    ...shop,
    q: search,
    sort: sortOf(BoReportsSalesSorts),
    groupBy: z.enum(BoReportsSalesGroupValues).default('wilaya'),
    /** wilaya of the order */
    wilayaId: wilayaIds,
    /** « Créée par »: where the order came from */
    source: csv(z.enum(BoReportsOrderSourceValues)).optional(),
    /** the order has a parcel at one of these delivery companies (`manual` = a parcel of the shop itself) */
    courier: csv(z.enum(BoReportsCourierValues)).optional(),
    /** network of the page the order came from */
    platform: csv(z.enum(BoReportsPlatformValues)).optional(),
    /** the page the order came from */
    channelId: uuids,
    /** the AI agent that created the order */
    agentId: uuids,
  })
  .strict();
export type BoReportsSalesQuery = z.infer<typeof BoReportsSalesQuerySchema>;
/**
 * One line of the grouping. `key`: a wilaya id, a shop id, a plan slug or an order source. `label` / `sub`: the name of a
 * wilaya (+ its code), of a shop (+ its plan) or of a plan; null for a source (the screen names the code).
 * The three rates are shares of the orders placed in the period; `sales` = Σ total of the orders delivered in it (04 §4).
 */
export type BoReportsSalesRowDto = { key: string; label: string | null; sub: string | null; /** the logo of the shop, on a line per shop that has one */ logoUrl?: string; orders: number; confirmedPct: number | null; deliveredPct: number | null; returnedPct: number | null; sales: number; basket: number | null };

// --- IA (BO-11d) --------------------------------------------------------------------------------------------------------------
export const BoReportsAiGroupValues = ['plan', 'shop', 'model'] as const;
export type BoReportsAiGroup = (typeof BoReportsAiGroupValues)[number];
export const BoReportsAiSorts = ['label', 'shops', 'replies', 'aiOrders', 'ratePct', 'credits', 'cost', 'creditsValue', 'marginPct'] as const;
export const BoReportsAiQuerySchema = z
  .object({
    ...paging,
    ...period,
    ...shop,
    q: search,
    sort: sortOf(BoReportsAiSorts),
    groupBy: z.enum(BoReportsAiGroupValues).default('plan'),
    modelId: csv(uuid).optional(),
    /** « Agent type »: the agent of the run was made from one of these templates */
    presetId: csv(uuid).optional(),
    /** network of the page the conversation is on */
    platform: csv(z.enum(BoReportsPlatformValues)).optional(),
    /** the page the conversation is on (and the page an order of the AI came from) */
    channelId: uuids,
    /** the AI agent that answered (and that created the order) */
    agentId: uuids,
  })
  .strict();
export type BoReportsAiQuery = z.infer<typeof BoReportsAiQuerySchema>;
/**
 * One line (a plan, a shop or a model). `aiOrders` / `ratePct` are null where an order cannot be attributed (a line per
 * model, or a model filter). `costDzd` = tokens × the provider price, at the exchange rate in force; `creditsValue` = the
 * credits charged × the price of a credit in force; `marginPct` compares the two (same definitions as IA › Coûts).
 */
export type BoReportsAiRowDto = {
  key: string;
  label: string | null;
  sub: string | null;
  /** the logo of the shop, on a line per shop that has one */
  logoUrl?: string;
  shops: number;
  replies: number;
  aiOrders: number | null;
  ratePct: number | null;
  credits: number;
  costUsd: number;
  costDzd: number;
  creditsValue: number;
  marginPct: number | null;
};
export type BoReportsAiMeta = BoReportsMeta & { rates: { usdToDzd: number; creditPriceDzd: number; pricingVersion: number | null }; costUsd: number };

// --- Livraison (BO-11e) -------------------------------------------------------------------------------------------------------
export const BoReportsDeliverySorts = ['label', 'shops', 'parcels', 'deliveredPct', 'returnedPct', 'avgDays', 'failed', 'outOfPocket'] as const;
export const BoReportsDeliveryQuerySchema = z
  .object({
    ...paging,
    ...period,
    ...shop,
    q: search,
    sort: sortOf(BoReportsDeliverySorts),
    courier: csv(z.enum(BoReportsCourierValues)).optional(),
    /** wilaya the parcel goes to */
    wilayaId: wilayaIds,
    /** « Mode »: delivered at home or at a relay office */
    mode: csv(z.enum(BoReportsDeliveryModeValues)).optional(),
  })
  .strict();
export type BoReportsDeliveryQuery = z.infer<typeof BoReportsDeliveryQuerySchema>;
/**
 * One delivery company (`manual` = the shops' own delivery). Parcels created in the period and what became of them.
 * `avgDays`: creation → delivery of the delivered ones (null for own deliveries: no departure time). `outOfPocket`: Σ of
 * (courier cost − fee charged to the customer) where the cost is higher; null when no parcel of the line has a known cost.
 */
export type BoReportsDeliveryRowDto = { key: BoReportsCourier | string; shops: number; parcels: number; deliveredPct: number | null; returnedPct: number | null; avgDays: number | null; failed: number; outOfPocket: number | null };

// --- Réseaux sociaux (BO-11f) -------------------------------------------------------------------------------------------------
export const BoReportsSocialSorts = ['name', 'platform', 'messages', 'aiPct', 'conversations', 'orders', 'ratePct'] as const;
export const BoReportsSocialQuerySchema = z
  .object({
    ...paging,
    ...period,
    ...shop,
    q: search,
    sort: sortOf(BoReportsSocialSorts),
    platform: csv(z.enum(BoReportsPlatformValues)).optional(),
    /** one or several pages */
    channelId: uuids,
    /** the AI agent that answers on the page */
    agentId: uuids,
  })
  .strict();
export type BoReportsSocialQuery = z.infer<typeof BoReportsSocialQuerySchema>;
/**
 * One page (a Facebook page or an Instagram account of a shop). `messages`: received from customers; `aiPct`: share of the
 * replies written by the AI (the others by a person); `ratePct`: orders ÷ conversations.
 */
export type BoReportsSocialRowDto = { id: string; name: string; /** the picture of the page; absent when Meta gave none */ avatarUrl?: string; platform: string; shop: { id: string; name: string }; messages: number; aiPct: number | null; conversations: number; orders: number; ratePct: number | null };

// --- Revenus Djaber (BO-11g) --------------------------------------------------------------------------------------------------
export const BoReportsRevenueSorts = ['label', 'shops', 'revenue', 'sharePct', 'unpaid', 'newSubs', 'departures'] as const;
export const BoReportsRevenueQuerySchema = z
  .object({
    ...paging,
    ...period,
    ...shop,
    q: search,
    sort: sortOf(BoReportsRevenueSorts),
    /** « Moyen de paiement » of the invoice */
    method: csv(z.enum(BoReportsPaymentMethodValues)).optional(),
    /** wilaya of the shop */
    wilayaId: wilayaIds,
  })
  .strict();
export type BoReportsRevenueQuery = z.infer<typeof BoReportsRevenueQuerySchema>;
/**
 * One offer: a plan on a billing cycle (`kind: plan`), the credit packs (`packs`) or the payments tied to neither
 * (`other`). `revenue`: payments received in the period; `unpaid`: what is left to receive on its unpaid invoices today;
 * `newSubs` / `departures`: subscriptions started on it / shops that went back to the free plan from it, in the period.
 */
export type BoReportsRevenueRowDto = {
  key: string;
  kind: 'plan' | 'packs' | 'other';
  planSlug: string | null;
  label: string | null;
  cycle: string | null;
  shops: number;
  revenue: number;
  sharePct: number | null;
  unpaid: number | null;
  newSubs: number | null;
  departures: number | null;
};

// --- Clients finaux (BO-11h) --------------------------------------------------------------------------------------------------
export const BoReportsCustomersSorts = ['label', 'clients', 'orders', 'deliveredPct', 'returnedPct', 'returningPct', 'rating'] as const;
export const BoReportsCustomersQuerySchema = z
  .object({
    ...paging,
    ...period,
    ...shop,
    q: search,
    sort: sortOf(BoReportsCustomersSorts),
    /** wilaya of the order */
    wilayaId: wilayaIds,
    /** network of the page the order came from */
    platform: csv(z.enum(BoReportsPlatformValues)).optional(),
    /** « Note »: the mark the buyer gave after delivery */
    rating: csv(z.coerce.number().int().min(1).max(5)).optional(),
  })
  .strict();
export type BoReportsCustomersQuery = z.infer<typeof BoReportsCustomersQuerySchema>;
/**
 * One wilaya — counts only, never a person. `clients`: distinct buyers who ordered in the period; `returningPct`: share
 * of them with at least two orders in their shop; the rates are shares of the orders placed in the period.
 */
export type BoReportsCustomersRowDto = { key: string; code: string | null; label: string | null; clients: number; orders: number; deliveredPct: number | null; returnedPct: number | null; returningPct: number | null; rating: number | null };

// --- Exports (BO-11i) ---------------------------------------------------------------------------------------------------------
/** What an export line is: a report of this screen, the signed journal (`audit`) or the accounting file (`invoices`). */
export const BoReportsExportKindValues = [...BoReportsReportValues, 'audit', 'invoices'] as const;
export type BoReportsExportKind = (typeof BoReportsExportKindValues)[number];
export const BoReportsExportStatusValues = ['queued', 'running', 'done', 'partial', 'failed', 'cancelled'] as const;
export const BoReportsExportsSorts = ['createdAt', 'status', 'requestedBy'] as const;
export const BoReportsExportsQuerySchema = z
  .object({ ...paging, sort: sortOf(BoReportsExportsSorts), report: csv(z.enum(BoReportsExportKindValues)).optional(), status: csv(z.enum(BoReportsExportStatusValues)).optional(), requestedById: uuid.optional(), from: day.optional(), to: day.optional() })
  .strict();
export type BoReportsExportsQuery = z.infer<typeof BoReportsExportsQuerySchema>;
/** `resultUrl`: a link valid 24 h, only when the file is ready, not expired and the reader may take it (its own file, or a report of this screen). */
export type BoReportsExportRowDto = {
  id: string;
  report: BoReportsExportKind;
  format: string;
  /** the days the file covers, when the export has a period */
  from: string | null;
  to: string | null;
  /** who asked for the file: a member of the platform team (`avatarUrl` absent when the person has no photo) */
  requestedBy: { id: string; firstName: string; lastName: string; avatarUrl?: string } | null;
  createdAt: string;
  status: (typeof BoReportsExportStatusValues)[number];
  rows: number | null;
  expiresAt: string | null;
  resultUrl: string | null;
};
export type BoReportsExportsMeta = { requesters: { id: string; firstName: string; lastName: string }[] };

/**
 * `POST admin/bo/reports/exports` — the table of one report as a CSV file. `query` = the parameters of that report's route
 * (period, filters, « Grouper par », sort — the address of the screen), checked with the same schema; paging is ignored:
 * the file holds every line, up to `BO_REPORTS_EXPORT_MAX_ROWS`.
 */
export const BoReportsExportCreateSchema = z
  .object({
    report: z.enum(BoReportsReportValues, { required_error: 'validation.required', invalid_type_error: 'validation.invalid' }),
    query: z.record(z.string().max(40), z.union([z.string().max(600), z.number(), z.boolean(), z.array(z.union([z.string().max(100), z.number()])).max(60)])).default({}),
  })
  .strict();
export type BoReportsExportCreateInput = z.infer<typeof BoReportsExportCreateSchema>;
export type BoReportsExportCreatedDto = { jobId: string };

/** The schema that checks the parameters of each report. */
export const BoReportsQuerySchemas = {
  overview: BoReportsOverviewQuerySchema,
  shops: BoReportsShopsQuerySchema,
  sales: BoReportsSalesQuerySchema,
  ai: BoReportsAiQuerySchema,
  delivery: BoReportsDeliveryQuerySchema,
  social: BoReportsSocialQuerySchema,
  revenue: BoReportsRevenueQuerySchema,
  customers: BoReportsCustomersQuerySchema,
} as const;
