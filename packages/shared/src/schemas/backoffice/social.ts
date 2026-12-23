// New back office (m12, docs/specs/15-back-office-v3.md) — area « social »: zod schemas and DTO types of the `admin/bo/social/…` routes.
// Every exported name starts with `BoSocial` (one flat namespace in `@djaber/shared`).
// `GET /admin/channels` (the search before « Libérer la page ») has no filter by relation, no sort and no figure: the screen
// « Réseaux sociaux » reads its own list here. « Libérer la page » stays `POST /admin/channels/:id/release`.
// Platform-wide figures only: no customer's name, phone or message text ever leaves these routes.
import { z } from 'zod';
import { ChannelPlatformValues, ChannelStatusValues, type AgentStatus, type ChannelEventKind, type ChannelPlatform, type ChannelStatus, type MetaPermissionStatus, type PausedReason, type WorkspaceStatus } from '../../enums';

const id = z.string({ required_error: 'validation.required', invalid_type_error: 'validation.id' }).uuid('validation.id');
const csv = <T extends z.ZodTypeAny>(item: T) => z.preprocess((v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : v), z.array(item));
/** a real calendar day (`2026-02-30` is refused) */
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.date')
  .refine((v) => {
    const at = Date.parse(`${v}T00:00:00Z`);
    return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === v;
  }, 'validation.date');
const search = z.string().trim().min(2, 'validation.length').max(100, 'validation.length').optional();
const paging = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().refine((n) => n === 25 || n === 50 || n === 100, 'validation.range').default(25),
};
/** `sort=field` / `sort=-field`, limited to the fields of the list (anything else ⇒ 422 `fields.sort`, the screen drops it). */
const sortOf = (keys: readonly string[]) => z.string().refine((s) => keys.includes(s.replace(/^-/, '')), 'validation.invalid').optional();

/** The period the figures of a page are counted on (rolling, ending now). */
export const BO_SOCIAL_PERIODS = ['24h', '7d', '30d'] as const;
export type BoSocialPeriod = (typeof BO_SOCIAL_PERIODS)[number];
export const BO_SOCIAL_DEFAULT_PERIOD: BoSocialPeriod = '24h';
export const BO_SOCIAL_PERIOD_HOURS: Record<BoSocialPeriod, number> = { '24h': 24, '7d': 7 * 24, '30d': 30 * 24 };
/** Sort fields of `GET /admin/bo/social/pages` (`-lastMessageAt` by default; empty values last). */
export const BO_SOCIAL_PAGE_SORTS = ['lastMessageAt', 'name', 'platform', 'workspace', 'agent', 'status', 'messages', 'aiRate', 'orders', 'connectedAt'] as const;
/** « Agent IA »: a page an agent answers on · a page without agent · a page whose agent is not active. */
export const BO_SOCIAL_AGENT_STATES = ['with', 'without', 'paused'] as const;
export type BoSocialAgentState = (typeof BO_SOCIAL_AGENT_STATES)[number];

// --- GET admin/bo/social/pages -------------------------------------------------------------------------------------------------
/**
 * `GET /admin/bo/social/pages` (`admin.workspaces.read`) — every Facebook page and Instagram account connected by a shop.
 * Without `status` the pages that were disconnected (or released) are left out. `period` is the window of the figures of
 * each row (messages received, answered by the AI, orders); it never narrows the list. `lastMessageFrom` / `lastMessageTo`
 * are Africa/Algiers days, both included, on the last message exchanged on the page.
 * Filters by relation (the pickers of the back office send ids): `workspaceId` the shop, `ownerId` its owner, `planId` the
 * plan it is on today (`planSlug` stays for the links of before), `agentId` the agent that answers on the page.
 */
export const BoSocialPagesQuerySchema = z
  .object({
    ...paging,
    sort: sortOf(BO_SOCIAL_PAGE_SORTS),
    /** name of the page, name of the shop, or the start of the page's Meta identifier */
    q: search,
    platform: csv(z.enum(ChannelPlatformValues)).optional(),
    status: csv(z.enum(ChannelStatusValues)).optional(),
    workspaceId: id.optional(),
    /** the owner of the shop the page belongs to */
    ownerId: id.optional(),
    planSlug: csv(z.string().trim().min(1).max(60)).optional(),
    /** the plan the shop is on today (a shop without a running subscription is on the free plan) */
    planId: csv(id).optional(),
    agent: z.enum(BO_SOCIAL_AGENT_STATES).optional(),
    /** the agent that answers on the page (the picker lists the agents of the shop chosen in `workspaceId`, or of every shop) */
    agentId: id.optional(),
    period: z.enum(BO_SOCIAL_PERIODS).default(BO_SOCIAL_DEFAULT_PERIOD),
    lastMessageFrom: day.optional(),
    lastMessageTo: day.optional(),
  })
  .strict();
export type BoSocialPagesQuery = z.infer<typeof BoSocialPagesQuerySchema>;

/**
 * Figures of one page over the period, counted on the platform's own tables. `received` = messages written by customers;
 * `aiAnswered` = those whose next message sent on the conversation came from the AI agent; `aiRatePct` = their share
 * (null when nothing was received); `orders` = orders created from the page.
 */
export type BoSocialPageFigures = { received: number; aiAnswered: number; aiRatePct: number | null; orders: number };
export type BoSocialPageRowDto = {
  id: string;
  name: string;
  platform: ChannelPlatform;
  /** the public identifier of the page / account at Meta (never a customer's) */
  externalId: string;
  /** the picture of the page / account as Meta gave it at the connection (`Channel.avatarUrl`); null when none is stored */
  avatarUrl: string | null;
  status: ChannelStatus;
  pausedReason: PausedReason | null;
  /** the page was detached from its shop by Djaber's team (« Libérer la page »): it cannot be released again */
  released: boolean;
  connectedAt: string;
  workspace: { id: string; name: string; logoUrl: string | null; status: WorkspaceStatus; plan: { slug: string; name: string } };
  /** the AI agent that answers on the page, if any */
  agent: { id: string; name: string; status: AgentStatus; isActive: boolean } | null;
  figures: BoSocialPageFigures;
  lastMessageAt: string | null;
};
/** `meta` of the list: the period the figures were counted on. */
export type BoSocialPagesMeta = { period: BoSocialPeriod };

// --- GET admin/bo/social/pages/:id -----------------------------------------------------------------------------------------------
/** `GET /admin/bo/social/pages/:id?period=` (`admin.workspaces.read`). */
export const BoSocialPageQuerySchema = z.object({ period: z.enum(BO_SOCIAL_PERIODS).default(BO_SOCIAL_DEFAULT_PERIOD) }).strict();
export type BoSocialPageQuery = z.infer<typeof BoSocialPageQuerySchema>;
/**
 * The record of one page (BO-10b): state of its connection with Meta, what the shop allowed, the agent that answers,
 * the figures of the period, the messages Meta refused, its history. `lastError.code` is the error code Djaber stored for
 * the last refused message — never the text of the message.
 */
export type BoSocialPageDto = BoSocialPageRowDto & {
  period: BoSocialPeriod;
  connection: {
    tokenExpiresAt: string | null;
    tokenExpired: boolean;
    lastTokenCheckAt: string | null;
    /** Meta sends the page's messages to Djaber */
    webhookSubscribed: boolean;
    lastSyncAt: string | null;
    /** last message received from a customer on the page */
    lastInboundAt: string | null;
  };
  grantedScopes: string[];
  /** the Facebook page an Instagram account is attached to */
  parent: { id: string; name: string } | null;
  /** the Instagram accounts attached to a Facebook page */
  children: { id: string; name: string; status: ChannelStatus }[];
  /** messages Djaber sent on the page over the period: delivered to Meta · refused by Meta · not sent because the 24 h window was closed */
  sends: { sent: number; failed: number; skippedWindow: number };
  lastError: { code: string; at: string } | null;
  /** newest first, 30 at most */
  history: { id: string; kind: ChannelEventKind; at: string; actorType: string; actorName: string | null }[];
};

// --- GET admin/bo/social/summary -------------------------------------------------------------------------------------------------
export const BoSocialSummaryQuerySchema = z.object({}).strict();
export type BoSocialSummaryQuery = z.infer<typeof BoSocialSummaryQuerySchema>;
/**
 * `GET /admin/bo/social/summary` (`admin.workspaces.read`) — the tiles and the tab counters of « Réseaux sociaux ».
 * `pages` counts what the list shows without a filter (disconnected pages left out). `last24h`: messages received from
 * customers on every page, and those the AI answered (same rule as `BoSocialPageFigures`).
 */
export type BoSocialSummaryDto = {
  pages: { total: number; facebook: number; instagram: number; shops: number; needsReconnect: number; pendingReview: number };
  last24h: { received: number; aiAnswered: number };
};

// --- GET admin/bo/social/meta ----------------------------------------------------------------------------------------------------
export const BoSocialMetaQuerySchema = z.object({}).strict();
export type BoSocialMetaQuery = z.infer<typeof BoSocialMetaQuerySchema>;
/** What a webhook delivery of Meta carried (read from its envelope, never its content). */
export type BoSocialDeliveryKind = 'message' | 'postback' | 'read' | 'other';
/**
 * `GET /admin/bo/social/meta` (`admin.health.read`) — the state of the link between Djaber and Meta (BO-10c), from the
 * platform's own tables: the deliveries Meta made to the webhook (`InboundEvent`), the messages Djaber sent, the tokens of
 * the pages, the permissions of Djaber's Meta application. No call to Meta is made; no content of a message is returned.
 */
export type BoSocialMetaDto = {
  app: { mode: 'live' | 'development'; webhookUrl: string; verifyTokenSet: boolean };
  permissions: { scope: string; status: MetaPermissionStatus; feature: string; submittedAt: string | null; decidedAt: string | null; daysInReview: number | null }[];
  /** deliveries of the last 24 h: received · whose handling failed · still waiting to be handled · mean time to handle one (ms) */
  reception: { received24h: number; errors24h: number; waiting: number; meanHandlingMs: number | null; lastEventAt: string | null };
  /** messages sent on every page over the last 24 h */
  sends24h: { sent: number; failed: number; skippedWindow: number };
  /** pages still connected whose Meta token ends within 7 days · is already over */
  tokens: { expiring7d: number; expired: number };
  pages: { needsReconnect: number; pendingReview: number; webhookOff: number };
  /** deliveries received today (Africa/Algiers), one entry per hour 0–23 */
  hourly: { hour: number; received: number }[];
  /** the 25 last deliveries, newest first */
  deliveries: { id: string; kind: BoSocialDeliveryKind; receivedAt: string; processedAt: string | null; failed: boolean }[];
  /** the handling errors of the last 24 h, grouped by their text (shortened), most frequent first, 8 at most */
  errors: { error: string; count: number; lastAt: string }[];
  updatedAt: string;
};
