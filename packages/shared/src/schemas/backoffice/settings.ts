// New back office (m12, docs/specs/15-back-office-v3.md) — area « settings »: zod schemas and DTO types of the `admin/bo/settings/…` routes.
// Every exported name starts with `BoSettings` (one flat namespace in `@djaber/shared`).
import { z } from 'zod';
import { CmsStatusValues, CmsTypeValues, LocaleValues } from '../../enums';
import type { AdminCmsCounts } from '../admin';
import type { FailedJobDto } from '../admin-ops';

const csv = <T extends z.ZodTypeAny>(item: T) => z.preprocess((v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : v), z.array(item));
/** a real calendar day (`2026-02-30` is refused) */
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.date')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00.000Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'validation.date');
const paging = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
};
const q = z.string().trim().max(200, 'validation.length').optional();
/** `title` or `-title`: one of the listed fields, `-` = descending */
const sort = (keys: readonly string[]) => z.string().refine((s) => keys.includes(s.replace(/^-/, '')), 'validation.invalid').optional();

// --- Contenus (BO-08d) -----------------------------------------------------------------------------------------------------------
/**
 * Sorts of `GET /admin/bo/settings/contents`: `updatedAt` (default, newest first) · `title` (French title, the key when it
 * is empty) · `locales` (how many of FR / AR / EN are written) · `status` (draft → scheduled → published → archived) ·
 * `updatedBy` (name of the last person who wrote a text).
 */
export const BO_SETTINGS_CONTENT_SORTS = ['updatedAt', 'title', 'locales', 'status', 'updatedBy'] as const;
export type BoSettingsContentSort = (typeof BO_SETTINGS_CONTENT_SORTS)[number];
/**
 * `GET /admin/bo/settings/contents` (`admin.cms.read`) — the entries of ONE type (a tab of « Contenus »), with what the
 * existing `GET /admin/cms` does not take: a sort on every column, the heading of a help page (`category`), the day of
 * the last change (`from` / `to`, days of Africa/Algiers). Rows are `CmsEntryAdminDto`, as `GET /admin/cms` returns them.
 */
export const BoSettingsContentsQuerySchema = z
  .object({
    ...paging,
    sort: sort(BO_SETTINGS_CONTENT_SORTS),
    type: z.enum(CmsTypeValues, { required_error: 'validation.required', invalid_type_error: 'validation.invalid' }),
    status: csv(z.enum(CmsStatusValues)).optional(),
    missingLocale: z.enum(LocaleValues).optional(),
    category: z.string().trim().min(1).max(80, 'validation.length').optional(),
    target: z.string().trim().max(40, 'validation.length').optional(),
    updatedById: z.string().uuid('validation.id').optional(),
    /** the administrator who created the entry (owner's test of 23/12: a list is filtered by its relations) */
    createdById: z.string().uuid('validation.id').optional(),
    from: day.optional(),
    to: day.optional(),
    q,
  })
  .strict();
export type BoSettingsContentsQuery = z.infer<typeof BoSettingsContentsQuerySchema>;
/**
 * `meta` of the list: `counts` per type (the tab counters), then the real option lists of two filters of the tab —
 * `categories` (headings used by the entries of the type) and `editors` (the people who wrote one of its texts).
 */
export type BoSettingsContentsMeta = { counts: AdminCmsCounts; categories: string[]; editors: { id: string; name: string }[] };

// --- Équipe (BO-08g) -------------------------------------------------------------------------------------------------------------
/** `GET /admin/bo/settings/team/activity` takes no parameter: an unknown one is refused (422). */
export const BoSettingsTeamActivityQuerySchema = z.object({}).strict();
/** Number of days the column « Actions 30 j » counts. */
export const BO_SETTINGS_TEAM_ACTIVITY_DAYS = 30;
/**
 * `GET /admin/bo/settings/team/activity` (`admin.team.read`) — for each member of Djaber's team, the number of journal
 * lines written under their name as an administrator over the last `days` days. A member without a line is left out (0).
 */
export type BoSettingsTeamActivityDto = { days: number; members: { userId: string; actions: number }[] };

// --- Tâches en échec (BO-08h) ----------------------------------------------------------------------------------------------------
/** Sorts of the failed jobs: `failedAt` (default, newest first) · `queue` · `attempts`. */
export const BO_SETTINGS_FAILED_JOB_SORTS = ['failedAt', 'queue', 'attempts'] as const;
export type BoSettingsFailedJobSort = (typeof BO_SETTINGS_FAILED_JOB_SORTS)[number];
/** The list reads the newest failed jobs of each queue, this many at most per queue (`meta.capped` says when a queue holds more). */
export const BO_SETTINGS_FAILED_JOBS_CAP = 500;
/**
 * `GET /admin/bo/settings/failed-jobs` (`admin.health.read`) — the failed jobs of every queue in one list (the existing
 * `GET /admin/queues/:name/failed` reads one queue and takes no filter). `queue`: names of queues; `from` / `to`: the day
 * of the failure (Africa/Algiers); `q`: part of the job name or of the error; `workspaceId`: the shop the job worked
 * for (the `workspaceId` of its payload — a job of the platform itself has none).
 */
export const BoSettingsFailedJobsQuerySchema = z
  .object({ ...paging, sort: sort(BO_SETTINGS_FAILED_JOB_SORTS), queue: csv(z.string().trim().min(1).max(40)).optional(), workspaceId: z.string().uuid('validation.id').optional(), from: day.optional(), to: day.optional(), q })
  .strict();
export type BoSettingsFailedJobsQuery = z.infer<typeof BoSettingsFailedJobsQuerySchema>;
/**
 * A row of the list: the job without its payload and its trace (read with `GET /admin/queues/failed/:jobId`). Reasons are
 * masked as there. `workspace`: the shop the job worked for, with its picture; null for a job of the platform itself or
 * of a shop that no longer exists.
 */
export type BoSettingsFailedJobRowDto = Omit<FailedJobDto, 'data' | 'stacktrace'> & { workspace?: { id: string; name: string; logoUrl: string | null } | null };
/** `meta`: the failed count of every queue (the options of the « File » filter), and whether a queue holds more than the list reads. */
export type BoSettingsFailedJobsMeta = { queues: { name: string; failed: number }[]; capped: boolean; cap: number };
/** `POST /admin/bo/settings/failed-jobs/:jobId/discard` (`admin.health.write`) — removes ONE failed job for good (no replay). */
export const BoSettingsDiscardJobSchema = z.object({ queue: z.string({ required_error: 'validation.required', invalid_type_error: 'validation.invalid' }).trim().min(1, 'validation.required').max(40, 'validation.length') }).strict();
export type BoSettingsDiscardJobInput = z.infer<typeof BoSettingsDiscardJobSchema>;
export type BoSettingsDiscardJobDto = { jobId: string; queue: string };
