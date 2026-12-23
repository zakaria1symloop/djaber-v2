// « Configuration » of the new back office (docs/specs/15-back-office-v3.md §5.10, BO-08 to BO-08h) — only what the
// existing `admin/…` routes do not give: the contents of one type with a sort on every column and two more filters
// (BO-08d), the number of journal lines per team member (BO-08g), the failed jobs of every queue in one list and the
// removal of one of them (BO-08h). Offers, packs, settings, app versions, flags and the team keep their own routes.
import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { prisma, type Prisma } from '@djaber/db';
import {
  BO_SETTINGS_FAILED_JOBS_CAP,
  BO_SETTINGS_TEAM_ACTIVITY_DAYS,
  CmsTypeValues,
  type AdminCmsCounts,
  type BoSettingsContentsMeta,
  type BoSettingsContentsQuery,
  type BoSettingsDiscardJobDto,
  type BoSettingsFailedJobRowDto,
  type BoSettingsFailedJobsMeta,
  type BoSettingsFailedJobsQuery,
  type BoSettingsTeamActivityDto,
  type CmsEntryAdminDto,
} from '@djaber/shared';
import { validationError } from '../../../core/errors/app.exception';
import { page, type Page } from '../../../core/http/pagination';
import type { AdminActor } from '../../admin-core/admin.util';
import { CmsAdminService } from '../../admin-core/cms.service';
import { sys } from '../../admin-ops/admin-ops.util';
import { HEALTH_QUEUES, JobsHealthService } from '../../admin-ops/health/jobs-health.service';
import { algiersDayEnd, algiersDayStart, pageFailedJobs, sortContentIds } from './bo-settings.util';
import { literal } from '../bo-search';

const DAY_MS = 86_400_000;

@Injectable()
export class BoSettingsService {
  constructor(
    private readonly health: JobsHealthService,
    private readonly modules: ModuleRef,
  ) {}

  /** The CMS service of the admin core presents the rows (its module does not export it: it is read from the application). */
  private cms(): CmsAdminService {
    return this.modules.get(CmsAdminService, { strict: false });
  }

  // --- Contenus (BO-08d) -----------------------------------------------------------------------------------------------------
  /**
   * `GET /admin/bo/settings/contents` — the entries of one type. The filters are those of `GET /admin/cms` plus the heading
   * and the day of the last change; the sort reads values a database order cannot (the French title, the number of
   * languages written, the last writer), so the entries of the type are sorted here — content written by Djaber's team, a
   * few hundred rows at most — and only the page is loaded in full.
   */
  async contents(q: BoSettingsContentsQuery, actor: AdminActor): Promise<Page<CmsEntryAdminDto> & { meta: BoSettingsContentsMeta }> {
    return sys(async () => {
      const and: Prisma.CmsEntryWhereInput[] = [{ type: q.type as never }];
      if (q.status?.length) and.push({ status: { in: q.status as never } });
      if (q.missingLocale) and.push({ NOT: { locales: { some: { locale: q.missingLocale as never, title: { not: '' }, body: { not: '' } } } } });
      if (q.category) and.push({ category: q.category });
      if (q.target) and.push({ target: { path: ['scope'], equals: q.target } });
      if (q.updatedById) and.push({ locales: { some: { updatedById: q.updatedById } } });
      if (q.createdById) and.push({ createdById: q.createdById });
      if (q.from) and.push({ updatedAt: { gte: algiersDayStart(q.from) } });
      if (q.to) and.push({ updatedAt: { lte: algiersDayEnd(q.to) } });
      if (q.q) and.push({ OR: [{ key: { contains: literal(q.q), mode: 'insensitive' } }, { locales: { some: { OR: [{ title: { contains: literal(q.q), mode: 'insensitive' } }, { body: { contains: literal(q.q), mode: 'insensitive' } }] } } }] });
      const [light, counts, categories, editors] = await Promise.all([
        prisma.cmsEntry.findMany({
          where: { AND: and },
          select: { id: true, key: true, status: true, updatedAt: true, locales: { select: { locale: true, title: true, body: true, updatedAt: true, updatedBy: { select: { firstName: true, lastName: true } } } } },
        }),
        prisma.cmsEntry.groupBy({ by: ['type'], _count: { _all: true } }),
        prisma.cmsEntry.findMany({ where: { type: q.type as never, category: { not: null } }, distinct: ['category'], select: { category: true }, orderBy: { category: 'asc' } }),
        prisma.cmsEntryLocale.findMany({ where: { entry: { type: q.type as never } }, distinct: ['updatedById'], select: { updatedBy: { select: { id: true, firstName: true, lastName: true } } } }),
      ]);
      const ids = sortContentIds(light, q.sort);
      const start = (q.page - 1) * q.pageSize;
      const rows = await this.cms().byIds(ids.slice(start, start + q.pageSize), actor);
      return {
        ...page(rows, ids.length, q),
        meta: {
          counts: Object.fromEntries(CmsTypeValues.map((t) => [t, counts.find((c) => c.type === t)?._count._all ?? 0])) as AdminCmsCounts,
          categories: categories.map((c) => c.category).filter((c): c is string => !!c && c.trim().length > 0),
          editors: editors
            .map((e) => ({ id: e.updatedBy.id, name: `${e.updatedBy.firstName} ${e.updatedBy.lastName}`.trim() }))
            .sort((a, b) => a.name.localeCompare(b.name, 'fr')),
        },
      };
    });
  }

  // --- Équipe (BO-08g) -------------------------------------------------------------------------------------------------------
  /** `GET /admin/bo/settings/team/activity` — journal lines written as an administrator by each team member over 30 days. */
  async teamActivity(now = new Date()): Promise<BoSettingsTeamActivityDto> {
    return sys(async () => {
      const members = await prisma.user.findMany({ where: { platformRole: { not: 'none' }, deletedAt: null }, select: { id: true } });
      if (!members.length) return { days: BO_SETTINGS_TEAM_ACTIVITY_DAYS, members: [] };
      const rows = await prisma.auditLog.groupBy({
        by: ['actorId'],
        where: { actorType: 'admin', actorId: { in: members.map((m) => m.id) }, at: { gte: new Date(now.getTime() - BO_SETTINGS_TEAM_ACTIVITY_DAYS * DAY_MS) } },
        _count: { _all: true },
      });
      return { days: BO_SETTINGS_TEAM_ACTIVITY_DAYS, members: rows.flatMap((r) => (r.actorId ? [{ userId: r.actorId, actions: r._count._all }] : [])) };
    });
  }

  // --- Tâches en échec (BO-08h) ----------------------------------------------------------------------------------------------
  /**
   * `GET /admin/bo/settings/failed-jobs` — the newest failed jobs of the chosen queues (every queue without the filter),
   * `BO_SETTINGS_FAILED_JOBS_CAP` at most per queue, filtered by period, search and shop (the `workspaceId` of the job's
   * payload), sorted, paged. A queue name that does not exist is refused (422) instead of answering an empty list. Each
   * row of the page carries the shop the job worked for (name and picture).
   */
  async failedJobs(q: BoSettingsFailedJobsQuery): Promise<Page<BoSettingsFailedJobRowDto> & { meta: BoSettingsFailedJobsMeta }> {
    const known = HEALTH_QUEUES as readonly string[];
    if (q.queue?.some((n) => !known.includes(n))) throw validationError({ queue: 'validation.invalid' });
    const names = q.queue?.length ? q.queue : known;
    const { jobs, counts } = await this.health.failedAcross(names, BO_SETTINGS_FAILED_JOBS_CAP);
    const { rows: lines, total } = pageFailedJobs(jobs, q);
    const shopIds = [...new Set(lines.flatMap((j) => j.workspaceId ?? []))];
    const shops = shopIds.length ? await sys(() => prisma.workspace.findMany({ where: { id: { in: shopIds } }, select: { id: true, name: true, logoUrl: true } })) : [];
    const rows = lines.map(({ workspaceId, ...job }) => ({ ...job, workspace: shops.find((w) => w.id === workspaceId) ?? null }));
    const capped = counts.some((c) => names.includes(c.name) && c.failed > BO_SETTINGS_FAILED_JOBS_CAP);
    return { ...page(rows, total, q), meta: { queues: counts, capped, cap: BO_SETTINGS_FAILED_JOBS_CAP } };
  }

  /** `POST /admin/bo/settings/failed-jobs/:jobId/discard` — one failed job removed for good, written in the Journal. */
  discardJob(jobId: string, queue: string, actor: AdminActor): Promise<BoSettingsDiscardJobDto> {
    return this.health.discard(jobId, queue, actor);
  }
}
