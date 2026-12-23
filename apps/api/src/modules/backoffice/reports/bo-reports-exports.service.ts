// « Rapports › Exports » (docs/specs/15-back-office-v3.md §5.8, BO-11i): the files prepared from the platform's figures.
// A report export is a platform job (`Job` without a shop, `AdminJobsService` — the mechanism of the signed journal and of
// the accounting file): `POST admin/bo/reports/exports` books it, the worker reads the table of the report page by page
// with the very service of the screen and writes ONE CSV file (kept 7 days, link valid 24 h). The list shows these files
// and the two other platform exports (journal, accounting) with who asked for them. A file holds what the table shows:
// aggregates per shop, wilaya, plan, page… — never a customer.
import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  BO_REPORTS_EXPORT_MAX_ROWS,
  BoReportsQuerySchemas,
  type BoReportsExportCreatedDto,
  type BoReportsExportCreateInput,
  type BoReportsExportKind,
  type BoReportsExportRowDto,
  type BoReportsExportsMeta,
  type BoReportsExportsQuery,
  type BoReportsReport,
} from '@djaber/shared';
import { prisma, type Job, type Prisma } from '@djaber/db';
import { AuditService } from '../../../core/audit/audit.service';
import { forbidden, validationError } from '../../../core/errors/app.exception';
import { page, toSkipTake, type Page } from '../../../core/http/pagination';
import { ProcessorRegistry } from '../../../core/queue/processor.registry';
import { canPlatform, type PlatformPermission } from '../../../core/rbac/permission-matrix';
import { StorageService } from '../../../core/storage/storage.service';
import { algiersDayEnd, algiersDayStart } from '../../../core/time/algiers';
import { AdminJobsService } from '../../admin-core/admin-jobs.service';
import { auditAdmin, sys, type PlatformActor } from '../../admin-ops/admin-ops.util';
import { BoReportsActivityService } from './bo-reports-activity.service';
import { boReportsRange, csvHeader, isRangeError, sortOf, toCsv } from './bo-reports.logic';
import { BoReportsOrdersService } from './bo-reports-orders.service';
import { dir, none, sql, type Sql } from './bo-reports.sql';

/** Name of the job on the `jobs` queue and in `Job.payload.name`. */
export const BO_REPORTS_EXPORT_JOB = 'bo-reports-export';
/** `Job.payload.name` of the platform exports the list shows ⇒ what the line is when the payload does not say. */
const JOB_NAMES: Record<string, BoReportsExportKind | null> = { [BO_REPORTS_EXPORT_JOB]: null, 'admin-audit-export': 'audit', 'admin-invoices-export': 'invoices' };
const LINK_TTL_S = 24 * 3600;
const PAGE = 100;

/**
 * Who may take a report as a file. Reading a figure on the screen and leaving with a file are two rights (super admin
 * test 22/12 SUB-014: the accounting file asks for `admin.billing.write`): the money of the platform follows that rule,
 * the other reports ask for the write key of the area.
 */
export const exportKeyOf = (report: BoReportsReport): PlatformPermission => (report === 'revenue' ? 'admin.billing.write' : 'admin.overview.write');
export const mayExport = (role: string | undefined, report: BoReportsReport): boolean => canPlatform(role, exportKeyOf(report)) || canPlatform(role, 'admin.overview.write');

type Payload = { name?: string; report?: string; query?: Record<string, unknown>; format?: string; from?: string; to?: string };
/** A file holds the figures of the table, not the pictures the screen draws beside a name. */
const withoutPictures = ({ logoUrl: _logo, avatarUrl: _avatar, ...row }: Record<string, unknown>): Record<string, unknown> => row;

@Injectable()
export class BoReportsExportsService implements OnModuleInit {
  constructor(
    private readonly registry: ProcessorRegistry,
    private readonly jobs: AdminJobsService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly orders: BoReportsOrdersService,
    private readonly activity: BoReportsActivityService,
  ) {}

  onModuleInit() {
    // same queue and runner as the other platform exports; running a job twice is a no-op once it left `queued | running`
    this.registry.register('jobs', BO_REPORTS_EXPORT_JOB, (d: { jobId: string }) => this.jobs.run(d.jobId), { concurrency: 1 });
    this.jobs.handle(BO_REPORTS_EXPORT_JOB, (job) => this.run(job));
  }

  /** One page of the table of a report, with the service of its tab. */
  private read(report: BoReportsReport, query: Record<string, unknown>): Promise<Page<Record<string, unknown>>> {
    const q = query as never;
    switch (report) {
      case 'overview':
        return this.orders.overview(q) as Promise<Page<Record<string, unknown>>>;
      case 'shops':
        return this.orders.shops(q) as Promise<Page<Record<string, unknown>>>;
      case 'sales':
        return this.orders.sales(q) as Promise<Page<Record<string, unknown>>>;
      case 'customers':
        return this.orders.customers(q) as Promise<Page<Record<string, unknown>>>;
      case 'ai':
        return this.activity.ai(q) as Promise<Page<Record<string, unknown>>>;
      case 'delivery':
        return this.activity.delivery(q) as Promise<Page<Record<string, unknown>>>;
      case 'social':
        return this.activity.social(q) as Promise<Page<Record<string, unknown>>>;
      case 'revenue':
        return this.activity.revenue(q) as Promise<Page<Record<string, unknown>>>;
    }
  }

  /** `POST admin/bo/reports/exports` → 202 `{ jobId }` (followed with `GET admin/jobs/:id`). Audited `report.export`. */
  async create(input: BoReportsExportCreateInput, actor: PlatformActor): Promise<BoReportsExportCreatedDto> {
    if (!mayExport(actor.platformRole, input.report)) throw forbidden();
    // the parameters of the screen, checked as the route of the report checks them; the page is the file's, not the screen's
    const { page: _page, pageSize: _pageSize, ...asked } = input.query;
    const parsed = BoReportsQuerySchemas[input.report].safeParse(Object.fromEntries(Object.entries(asked).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : String(v)])));
    if (!parsed.success) throw validationError(Object.fromEntries(parsed.error.issues.map((i) => [`query.${i.path.join('.') || 'query'}`, typeof i.message === 'string' && i.message.startsWith('validation.') ? i.message : 'validation.invalid'])));
    const range = boReportsRange(parsed.data);
    if (isRangeError(range)) throw validationError({ [`query.${range.field}`]: range.key });
    // the days are fixed when the export is asked: a file read tomorrow still says which days it covers
    const query = { ...parsed.data, from: range.from, to: range.to, compare: false };
    const job = await this.jobs.create('report_export', BO_REPORTS_EXPORT_JOB, { report: input.report, query, format: 'csv', from: range.from, to: range.to }, actor.userId);
    await auditAdmin(this.audit, actor, { action: 'report.export', entity: 'Job', entityId: job.id, after: { report: input.report, from: range.from, to: range.to } });
    return { jobId: job.id };
  }

  /** Worker side: every line of the table, `PAGE` at a time, at most `BO_REPORTS_EXPORT_MAX_ROWS`. */
  private async run(job: Job) {
    const p = (job.payload ?? {}) as Payload;
    const report = p.report as BoReportsReport;
    const rows: Record<string, unknown>[] = [];
    let total = 0;
    for (let n = 1; rows.length < BO_REPORTS_EXPORT_MAX_ROWS; n++) {
      const res = await this.read(report, { ...p.query, page: n, pageSize: PAGE });
      total = res.total;
      rows.push(...res.data.slice(0, BO_REPORTS_EXPORT_MAX_ROWS - rows.length).map(withoutPictures));
      if (res.data.length < PAGE || rows.length >= total) break;
    }
    const body = toCsv(rows, csvHeader(rows));
    // UTF-8 with a byte order mark: a spreadsheet opens Arabic and accented names as they are
    return { result: { format: 'csv', report, rows: rows.length, total, truncated: total > rows.length }, file: { body: Buffer.from(`\uFEFF${body}`, 'utf8'), name: `rapport-${report}-${p.from}_${p.to}.csv`, mime: 'text/csv' } };
  }

  /** `GET admin/bo/reports/exports` — the platform's export files, the newest first, with who asked for each. */
  async list(q: BoReportsExportsQuery, actor: PlatformActor, now = new Date()): Promise<Page<BoReportsExportRowDto> & { meta: BoReportsExportsMeta }> {
    if (q.from && q.to && q.to < q.from) throw validationError({ to: 'validation.end_before_start' });
    return sys(async () => {
      const names = Object.keys(JOB_NAMES);
      // what a line is: the report of the payload, or the fixed kind of the two older exports
      const kindOf: Sql = sql`CASE j."payload"->>'name' WHEN 'admin-audit-export' THEN 'audit' WHEN 'admin-invoices-export' THEN 'invoices' ELSE j."payload"->>'report' END`;
      const base = sql`FROM "Job" j LEFT JOIN "User" u ON u.id = j."createdById" LEFT JOIN "Upload" up ON up.id = j."resultUploadId" WHERE j."workspaceId" IS NULL AND j."payload"->>'name' = ANY(${names}::text[])`;
      const where = sql`
        ${q.report?.length ? sql`AND ${kindOf} = ANY(${q.report}::text[])` : none}
        ${q.status?.length ? sql`AND j."status"::text = ANY(${q.status}::text[])` : none}
        ${q.requestedById ? sql`AND j."createdById" = ${q.requestedById}::uuid` : none}
        ${q.from ? sql`AND j."createdAt" >= ${algiersDayStart(q.from)}` : none}
        ${q.to ? sql`AND j."createdAt" < ${algiersDayEnd(q.to)}` : none}`;
      const s = sortOf(q.sort, ['createdAt', 'status', 'requestedBy'], '-createdAt');
      const order: Record<string, Sql> = { createdAt: sql`j."createdAt"`, status: sql`j."status"::text`, requestedBy: sql`lower(coalesce(u."firstName", '') || ' ' || coalesce(u."lastName", ''))` };
      const { skip, take } = toSkipTake(q);
      type Row = { id: string; kind: string | null; status: BoReportsExportRowDto['status']; payload: Prisma.JsonValue; result: Prisma.JsonValue; created_at: Date; expires_at: Date | null; created_by: string | null; first_name: string | null; last_name: string | null; avatar_url: string | null; storage_key: string | null };
      const [rows, total, requesters] = await Promise.all([
        prisma.$queryRaw<Row[]>(sql`
          SELECT j.id, ${kindOf} AS kind, j."status"::text AS status, j."payload" AS payload, j."result" AS result, j."createdAt" AS created_at, j."expiresAt" AS expires_at, j."createdById" AS created_by,
                 u."firstName" AS first_name, u."lastName" AS last_name, u."avatarUrl" AS avatar_url, up."storageKey" AS storage_key
          ${base} ${where} ORDER BY ${order[s.key]!} ${dir(s.dir)} NULLS LAST, j."createdAt" DESC, j.id DESC LIMIT ${take} OFFSET ${skip}`),
        prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n ${base} ${where}`),
        // the option list of « Demandé par »: the administrators who asked for at least one of these files
        prisma.$queryRaw<{ id: string; first_name: string; last_name: string }[]>(sql`SELECT DISTINCT u.id, u."firstName" AS first_name, u."lastName" AS last_name ${base} AND u.id IS NOT NULL ORDER BY 2, 3 LIMIT 100`),
      ]);
      return {
        ...page(
          rows.map((r): BoReportsExportRowDto => {
            const p = (r.payload ?? {}) as Payload;
            const result = (r.result ?? {}) as { rows?: unknown; format?: unknown };
            const report = (r.kind ?? 'overview') as BoReportsExportKind;
            const own = r.created_by === actor.userId;
            // a file of this screen: anyone who may export that report; the journal and the accounting file: only who asked
            const allowed = own || (p.name === BO_REPORTS_EXPORT_JOB && mayExport(actor.platformRole, report as BoReportsReport));
            const ready = (r.status === 'done' || r.status === 'partial') && !!r.storage_key && (!r.expires_at || r.expires_at > now);
            return {
              id: r.id,
              report,
              format: typeof result.format === 'string' ? result.format : typeof p.format === 'string' ? p.format : 'csv',
              from: typeof p.from === 'string' ? p.from : null,
              to: typeof p.to === 'string' ? p.to : null,
              requestedBy: r.created_by ? { id: r.created_by, firstName: r.first_name ?? '', lastName: r.last_name ?? '', ...(r.avatar_url ? { avatarUrl: r.avatar_url } : {}) } : null,
              createdAt: r.created_at.toISOString(),
              status: r.status,
              rows: typeof result.rows === 'number' ? result.rows : null,
              expiresAt: r.expires_at ? r.expires_at.toISOString() : null,
              resultUrl: ready && allowed ? this.storage.signedUrl(r.storage_key!, LINK_TTL_S) : null,
            };
          }),
          Number(total[0]?.n ?? 0),
          q,
        ),
        meta: { requesters: requesters.map((u) => ({ id: u.id, firstName: u.first_name, lastName: u.last_name })) },
      };
    });
  }
}
