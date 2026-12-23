// New back office (m12, docs/specs/15-back-office-v3.md) — area « shops »: zod schemas and DTO types of the `admin/bo/shops/…` routes.
// Every exported name starts with `BoShops` (one flat namespace in `@djaber/shared`).
import { z } from 'zod';
import { ChannelPlatformValues, ChannelStatusValues, OrderSourceValues, OrderStatusValues, ShipmentProviderValues } from '../../enums';
import { WILAYA_COUNT } from '../../geo';

const csv = <T extends z.ZodTypeAny>(item: T) => z.preprocess((v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : v), z.array(item));
/** a real calendar day (`2026-02-30` is refused) */
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.date')
  .refine((v) => {
    const at = Date.parse(`${v}T00:00:00Z`);
    return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === v;
  }, 'validation.date');

/** Sort fields of `GET /admin/bo/shops/:id/orders` (`sort=-orderedAt` by default). */
export const BO_SHOPS_ORDER_SORTS = ['orderedAt', 'number', 'total', 'status'] as const;
/** Days of the period when the request names none (the tiles of BO-02i read « 30 j »). */
export const BO_SHOPS_ORDERS_DEFAULT_DAYS = 30;
/** Longest period one request may cover, in days. */
export const BO_SHOPS_ORDERS_MAX_DAYS = 366;

/**
 * `GET /admin/bo/shops/:id/orders` (`admin.workspaces.read`) — the orders of one shop as the platform reads them: figures of
 * the period and a page of orders WITHOUT the customer's name, phone or address (spec 15 §5.2). `from` / `to` are
 * Africa/Algiers days, both included; without them the period is the last 30 days. The period applies to the figures and
 * to the list; the other filters narrow the list only.
 */
export const BoShopsOrdersQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    sort: z.string().regex(/^-?[a-zA-Z]+$/, 'validation.invalid').optional(),
    status: csv(z.enum(OrderStatusValues)).optional(),
    /** orders that have a parcel with one of these couriers (`manual` = the shop's own delivery parcel) */
    provider: csv(z.enum(ShipmentProviderValues)).optional(),
    source: csv(z.enum(OrderSourceValues)).optional(),
    /** the page (channel) the order came from */
    channelId: z.string().uuid('validation.id').optional(),
    /** delivery wilaya (1–58) */
    wilayaId: z.coerce.number().int().min(1).max(WILAYA_COUNT).optional(),
    // owner's test of 23/12 (a list is filtered by its relations) — records picked by id:
    /** the member of the shop who created the order by hand */
    createdById: z.string().uuid('validation.id').optional(),
    /** the AI agent that created the order */
    agentId: z.string().uuid('validation.id').optional(),
    from: day.optional(),
    to: day.optional(),
    /** order number */
    q: z.string().trim().max(60, 'validation.length').optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.from && v.to && v.from > v.to) ctx.addIssue({ code: 'custom', path: ['to'], message: 'validation.range' });
  });
export type BoShopsOrdersQuery = z.infer<typeof BoShopsOrdersQuerySchema>;

/** One order of the shop, without any identity of its customer. */
export type BoShopsOrderRowDto = {
  id: string;
  number: string;
  orderedAt: string;
  status: (typeof OrderStatusValues)[number];
  /** integer DZD */
  total: number;
  source: (typeof OrderSourceValues)[number];
  /** delivery wilaya (1–58), not an identity; null for an order that is not delivered */
  wilayaId: number | null;
  /** courier of the latest parcel; null while no parcel exists */
  courier: (typeof ShipmentProviderValues)[number] | null;
  /** the page the order came from (`avatarUrl` absent when Meta gave no picture) */
  page: { id: string; name: string; platform: string; avatarUrl?: string } | null;
  /**
   * « Créée par »: the member of the shop who typed the order (`member`) or the AI agent that took it (`agent`); null for
   * an order that came by the API, an import or the public page. A member of the shop's team, never the customer.
   */
  createdBy: { kind: 'member'; id: string; name: string; avatarUrl?: string } | { kind: 'agent'; id: string; name: string } | null;
};

/** `meta.stats` of `GET /admin/bo/shops/:id/orders` — the shop's figures over the period (they do not follow the list filters). */
export type BoShopsOrdersStatsDto = {
  /** Africa/Algiers days, both included */
  period: { from: string; to: string };
  /** orders placed in the period */
  orders: number;
  byStatus: Record<(typeof OrderStatusValues)[number], number>;
  /** orders placed in the period that were confirmed ÷ orders placed (%), null without orders */
  confirmedPct: number | null;
  /** 04 §22 « Taux de livraison »: delivered ÷ orders that left the shop in the period (%), null when none left */
  deliveredPct: number | null;
  shipped: number;
  /** 04 §22: returned ÷ (delivered + returned) of the orders placed in the period (%), null when neither */
  returnedPct: number | null;
  /** total of the delivered orders placed in the period (integer DZD) */
  revenue: number;
  /** revenue ÷ delivered orders (integer DZD), null without a delivered order */
  averageBasket: number | null;
  /** parcels created in the period, per courier */
  byCourier: { provider: (typeof ShipmentProviderValues)[number]; parcels: number; delivered: number; returned: number }[];
};

// --- BO-02h « Agents IA & pages »: the pages of one shop ------------------------------------------------------------------------
/** Days the figures of a page cover (« RÉPONSES 30 J »). */
export const BO_SHOPS_PAGES_DAYS = 30;
/** Sort fields of `GET /admin/bo/shops/:id/pages` (`sort=name` by default). */
export const BO_SHOPS_PAGE_SORTS = ['name', 'platform', 'agent', 'status', 'replies', 'orders', 'ratePct', 'reported', 'connectedAt', 'lastMessageAt'] as const;
/**
 * `GET /admin/bo/shops/:id/pages` (`admin.workspaces.read`) — the Facebook and Instagram pages of one shop with the AI
 * agent that answers on each and what it did over the last `BO_SHOPS_PAGES_DAYS` days.
 */
export const BoShopsPagesQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    sort: z.string().regex(/^-?[a-zA-Z0-9]+$/, 'validation.invalid').optional(),
    platform: csv(z.enum(ChannelPlatformValues)).optional(),
    status: csv(z.enum(ChannelStatusValues)).optional(),
    /** the AI agent that answers on the page */
    agentId: z.string().uuid('validation.id').optional(),
    /** « Sans agent »: the pages no agent answers on */
    noAgent: z.preprocess((v) => (v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v), z.boolean()).optional(),
    /** name of the page or its Meta id */
    q: z.string().trim().max(60, 'validation.length').optional(),
  })
  .strict();
export type BoShopsPagesQuery = z.infer<typeof BoShopsPagesQuerySchema>;
/**
 * One page of the shop. `replies`: answers of the AI on the page over the last 30 days (a run that failed is not one);
 * `orders`: orders the AI took from the page; `ratePct`: orders ÷ answers; `reported`: reports opened on a conversation
 * of the page — all over the same 30 days. Counts only: never a customer, never the words of a message.
 */
export type BoShopsPageRowDto = {
  id: string;
  name: string;
  /** the picture of the page; absent when Meta gave none */
  avatarUrl?: string;
  platform: (typeof ChannelPlatformValues)[number];
  status: (typeof ChannelStatusValues)[number];
  /** the id Meta gives the page */
  externalId: string;
  pausedReason: string | null;
  agent: { id: string; name: string; status: string } | null;
  replies: number;
  orders: number;
  ratePct: number | null;
  reported: number;
  connectedAt: string;
  lastMessageAt: string | null;
};

/** Bounds of a period in Africa/Algiers days: the days asked for, else the last `BO_SHOPS_ORDERS_DEFAULT_DAYS` days ending `today`. */
export const boShopsOrdersPeriod = (q: { from?: string; to?: string }, today: string): { from: string; to: string } => {
  const shift = (d: string, days: number) => new Date(Date.parse(`${d}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const to = q.to ?? (q.from ? shift(q.from, BO_SHOPS_ORDERS_DEFAULT_DAYS - 1) : today);
  const from = q.from ?? shift(to, -(BO_SHOPS_ORDERS_DEFAULT_DAYS - 1));
  return { from, to };
};

/** Rounded percentage, null when the base is 0 (never « NaN % », never above 100). */
export const boShopsPct = (part: number, base: number): number | null => (base > 0 ? Math.min(100, Math.round((part / base) * 100)) : null);
