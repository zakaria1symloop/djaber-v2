// New back office (m12, docs/specs/15-back-office-v3.md) — area « support »: zod schemas and DTO types of the `admin/bo/support/…` routes.
// Every exported name starts with `BoSupport` (one flat namespace in `@djaber/shared`).
// The screens read the existing `admin/support/…`, `admin/deletion-requests`, `admin/data-deletion-requests` and `admin/incidents`
// routes first; these routes give only what those do not: the counters of the four tabs, the use of the canned replies, the
// two kinds of deletion requests in one sorted list, the incidents with search / filters / sort, and the priority of a ticket.
import { z } from 'zod';
import { IncidentSeverityValues, IncidentStatusValues, TicketCategoryValues, TicketPriorityValues } from '../../enums';
import type { AdminDataDeletionRequestDto, DeletionRequestAdminDto } from '../admin';
import type { CannedReplyDto } from '../admin-ops';

const id = z.string({ required_error: 'validation.required', invalid_type_error: 'validation.id' }).uuid('validation.id');
const csv = <T extends z.ZodTypeAny>(item: T) => z.preprocess((v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : v), z.array(item));
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.date');
/** a switch of « Tous les filtres »: `1` / `true` when it is on (the screen sends nothing when it is off) */
const flag = z.preprocess((v) => (v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v), z.boolean());
const search = z.string().trim().min(2, 'validation.length').max(100, 'validation.length').optional();
const paging = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().refine((n) => n === 25 || n === 50 || n === 100, 'validation.range').default(25),
};
/** `sort=field` / `sort=-field`, limited to the fields of the list (anything else ⇒ 422 `fields.sort`, the screen drops it). */
const sortOf = (keys: readonly string[]) => z.string().refine((s) => keys.includes(s.replace(/^-/, '')), 'validation.invalid').optional();

// --- GET admin/bo/support/summary ----------------------------------------------------------------------------------------------
/**
 * Counters of the four tabs and of their header sentences, in one call. `deletions` / `incidents` are null for a role
 * without `admin.deletion.read` / `admin.health.read`.
 */
export type BoSupportSummaryDto = {
  tickets: { total: number; open: number; overSla: number };
  cannedReplies: { total: number; used30d: number };
  deletions: { total: number; inProgress: number; blocked: number; graceDays: number } | null;
  incidents: { total: number; open: number; linkedTickets: number } | null;
};

// --- GET admin/bo/support/canned-replies ---------------------------------------------------------------------------------------
export const BoSupportCannedSorts = ['title', 'key', 'category', 'locales', 'used', 'updatedAt'] as const;
export const BoSupportLocaleValues = ['fr', 'ar', 'en'] as const;
export const BoSupportCannedQuerySchema = z
  .object({
    ...paging,
    sort: sortOf(BoSupportCannedSorts),
    q: search,
    category: csv(z.enum(TicketCategoryValues)).optional(),
    /** the replies that have a text in this language */
    locale: z.enum(BoSupportLocaleValues).optional(),
    /** the replies that have NO text in this language (what is left to translate) */
    missingLocale: z.enum(BoSupportLocaleValues).optional(),
    /** the replies nobody sent in the last 30 days */
    unused: flag.optional(),
    /** the member of the platform team who wrote the reply (`CannedReply.createdById`) */
    createdById: id.optional(),
    /** last change — days of `Africa/Algiers`, both included */
    updatedFrom: day.optional(),
    updatedTo: day.optional(),
  })
  .strict();
export type BoSupportCannedQuery = z.infer<typeof BoSupportCannedQuerySchema>;
/** A canned reply and how often support sent it in the last 30 days (`SupportMessage.cannedReplyKey`). */
export type BoSupportCannedRowDto = CannedReplyDto & { used30d: number };

// --- GET admin/bo/support/deletions --------------------------------------------------------------------------------------------
/** `account` = a merchant asks to delete the account (DEL-02); `customer_data` = an end customer's data (MSG-08). */
export const BoSupportDeletionKindValues = ['account', 'customer_data'] as const;
export type BoSupportDeletionKind = (typeof BoSupportDeletionKindValues)[number];
/** Where the request came from: the app, the public page, an administrator (accounts); Meta's callback, an e-mail to support (customer data). */
export const BoSupportDeletionOriginValues = ['app', 'public_page', 'admin', 'meta', 'email'] as const;
export type BoSupportDeletionOrigin = (typeof BoSupportDeletionOriginValues)[number];
/** One state for the two kinds — the row keeps its own status for the pill. */
export const BoSupportDeletionStateValues = ['in_progress', 'blocked', 'done', 'no_data', 'cancelled'] as const;
export type BoSupportDeletionState = (typeof BoSupportDeletionStateValues)[number];
export const BoSupportDeletionSorts = ['requestedAt', 'code', 'kind', 'origin', 'person', 'workspace', 'state'] as const;
export const BoSupportDeletionsQuerySchema = z
  .object({
    ...paging,
    sort: sortOf(BoSupportDeletionSorts),
    q: search,
    kind: z.enum(BoSupportDeletionKindValues).optional(),
    origin: csv(z.enum(BoSupportDeletionOriginValues)).optional(),
    state: csv(z.enum(BoSupportDeletionStateValues)).optional(),
    workspaceId: id.optional(),
    /** the merchant who asks to delete the account (`AccountDeletionRequest.userId`): account requests only */
    userId: id.optional(),
    /**
     * the administrator behind the request: the one who registered a customer's request received by e-mail
     * (`DataDeletionRequest.requestedById`) or the last one who acted on an account request (`AccountDeletionRequest.processedById`)
     */
    adminId: id.optional(),
    /** days of `Africa/Algiers`, both included */
    requestedFrom: day.optional(),
    requestedTo: day.optional(),
  })
  .strict();
export type BoSupportDeletionsQuery = z.infer<typeof BoSupportDeletionsQuerySchema>;
/**
 * One row of the list « Suppressions de données ». `account` / `data` hold the record exactly as its own route gives it
 * (`GET admin/deletion-requests/:id`, `GET admin/data-deletion-requests`): the screen reuses their cells, menus and dialogs.
 */
export type BoSupportDeletionRowDto = {
  /** `<kind>:<id of the request>` — the two kinds live in two tables */
  key: string;
  kind: BoSupportDeletionKind;
  requestedAt: string;
  origin: BoSupportDeletionOrigin;
  state: BoSupportDeletionState;
  /** customer data: the shop the request is limited to (null = every shop); accounts: null (see `account.workspaces`) */
  workspace: { id: string; name: string } | null;
  /**
   * the shops of the row with their logo (the picture of the « Boutique » cell): the one a customer request is limited to,
   * the ones the merchant belongs to. A shop deleted since is left out.
   */
  shops: { id: string; name: string; logoUrl: string | null }[];
  account: DeletionRequestAdminDto | null;
  data: AdminDataDeletionRequestDto | null;
};

// --- GET admin/bo/support/incidents --------------------------------------------------------------------------------------------
export const BoSupportIncidentSorts = ['startedAt', 'title', 'status', 'tickets', 'severity'] as const;
export const BoSupportIncidentsQuerySchema = z
  .object({
    ...paging,
    sort: sortOf(BoSupportIncidentSorts),
    q: search,
    status: csv(z.enum(IncidentStatusValues)).optional(),
    /** components of the public status page (`STATUS_COMPONENTS`) or queue names */
    component: csv(z.string().trim().min(1).max(60)).optional(),
    severity: csv(z.enum(IncidentSeverityValues)).optional(),
    /** the member of the platform team who declared the incident (`Incident.createdById`) */
    createdById: id.optional(),
    /** the incidents at least one support ticket is linked to */
    withTickets: flag.optional(),
    /** days of `Africa/Algiers`, both included */
    startedFrom: day.optional(),
    startedTo: day.optional(),
  })
  .strict();
export type BoSupportIncidentsQuery = z.infer<typeof BoSupportIncidentsQuerySchema>;

// --- POST admin/bo/support/tickets/:id/priority --------------------------------------------------------------------------------
export const BoSupportTicketPrioritySchema = z.object({ priority: z.enum(TicketPriorityValues, { required_error: 'validation.required', invalid_type_error: 'validation.invalid' }) }).strict();
export type BoSupportTicketPriorityInput = z.infer<typeof BoSupportTicketPrioritySchema>;
