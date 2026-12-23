// ADM-09 audit log viewer (filters incl. impersonation, before / after) + signed export (CSV with a `# sha256=` header line,
// or JSON) as a platform job; the export is itself audited (`audit.export`). Also the invoices export job of ADM-05.
import { Injectable, OnModuleInit } from '@nestjs/common';
import { renderStoredTextIn, type AdminAuditExportInput, type AdminAuditQuery, type AuditImpersonationDto, type AuditLogDto } from '@djaber/shared';
import { Prisma, prisma, TenantContext, type Job } from '@djaber/db';
import { AuditService } from '../../core/audit/audit.service';
import { viewerLocale } from '../../core/i18n/viewer-locale';
import { AppException, notFound } from '../../core/errors/app.exception';
import { page, toSkipTake, type Page } from '../../core/http/pagination';
import { algiersDay, algiersDayEnd, algiersDayStart, algiersStamp } from '../../core/time/algiers';
import { AdminJobsService, sha256 } from './admin-jobs.service';
import { DAY, assertUuid, entityName, type AdminActor } from './admin.util';
import { auditTargetNames, entityWord } from './audit-targets';
import { AUDIT_SEARCH_TARGETS, NO_TARGETS, auditOrderBy, auditOriginWhere, auditSearchWhere, type AuditSearchTargets } from './audit-search';

const EXPORT_MAX_ROWS = 100_000;
const PERIOD_DAYS: Record<string, number> = { '24h': 1, '7d': 7, '30d': 30, '90d': 90 };
type Row = Prisma.AuditLogGetPayload<{ include: { actor: { select: { id: true; firstName: true; lastName: true; avatarUrl: true } } } }>;

@Injectable()
export class AuditQueryService implements OnModuleInit {
  constructor(
    private readonly jobs: AdminJobsService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    this.jobs.handle('admin-audit-export', (job) => this.runExport(job));
    this.jobs.handle('admin-invoices-export', (job) => this.runInvoicesExport(job));
  }

  private where(q: Partial<AdminAuditQuery>, found: AuditSearchTargets = NO_TARGETS): Prisma.AuditLogWhereInput {
    const and: Prisma.AuditLogWhereInput[] = [];
    if (q.actorId) and.push({ actorId: q.actorId });
    if (q.action?.length) and.push({ OR: q.action.map((a) => (a.endsWith('*') || !a.includes('.') ? { action: { startsWith: a.replace(/\*$/, '') } } : { action: a })) });
    // the « Type de cible » filter sends snake_case slugs (agent_preset); rows store the model name (AgentPreset) — both accepted
    if (q.entity?.length) and.push({ entity: { in: [...new Set(q.entity.flatMap((e) => [e, entityName(e)]))] } });
    if (q.workspaceId) and.push({ workspaceId: q.workspaceId });
    if (q.impersonationSessionId) and.push({ OR: [{ impersonationSessionId: q.impersonationSessionId }, { entity: 'ImpersonationSession', entityId: q.impersonationSessionId }] });
    if (q.impersonation === 'only') and.push({ impersonationSessionId: { not: null } });
    if (q.impersonation === 'exclude') and.push({ impersonationSessionId: null });
    // back office V3 (BO-07 « Origine »): team · administrator inside a shop · shop · AI · automatic · API
    if (q.origin) and.push(auditOriginWhere(q.origin));
    // BO-07c « Rôle »: the role the person held when the line was written
    if (q.actorRole?.length) and.push({ actorRole: { in: q.actorRole } });
    // BO-02k « Administrateurs seulement »: what Djaber's team wrote, from the back office or during a session in a shop
    if (q.adminOnly) and.push({ OR: [{ actorType: 'admin' }, { impersonationSessionId: { not: null } }] });
    if (q.from) and.push({ at: { gte: algiersDayStart(q.from) } });
    if (q.to) and.push({ at: { lt: algiersDayEnd(q.to) } });
    if (q.period && !q.from) and.push({ at: { gte: new Date(Date.now() - PERIOD_DAYS[q.period]! * DAY) } });
    if (q.q?.trim()) and.push(auditSearchWhere(q.q.trim(), found));
    return and.length ? { AND: and } : {};
  }

  private async dtos(rows: Row[]): Promise<AuditLogDto[]> {
    const wsIds = [...new Set(rows.map((r) => r.workspaceId).filter((x): x is string => !!x))];
    const wss = wsIds.length ? await prisma.workspace.findMany({ where: { id: { in: wsIds } }, select: { id: true, name: true, logoUrl: true } }) : [];
    const users = rows.filter((r) => r.entity === 'User' && r.entityId).map((r) => r.entityId!);
    const targets = users.length ? await prisma.user.findMany({ where: { id: { in: users } }, select: { id: true, email: true } }) : [];
    const locale = viewerLocale();
    const names = await this.targetNames(rows, locale);
    // back office V3 (spec 15 §4 / §5.9): a line written by an administrator inside a shop says so — the session's mode
    // (looking / acting as the owner), the reason given when entering, the ticket it came from
    const sessionIds = [...new Set(rows.map((r) => r.impersonationSessionId).filter((x): x is string => !!x))];
    const sessions = sessionIds.length
      ? await TenantContext.runSystem(() => prisma.impersonationSession.findMany({ where: { id: { in: sessionIds } }, select: { id: true, mode: true, reason: true, startedAt: true, endedAt: true, expiresAt: true, actionsCount: true, ticket: { select: { id: true, number: true } } } }))
      : [];
    const sessionOf = (id: string | null): AuditImpersonationDto | null => {
      const s = id ? sessions.find((x) => x.id === id) : null;
      return s ? { sessionId: s.id, mode: s.mode, reason: s.reason || null, startedAt: s.startedAt.toISOString(), endedAt: s.endedAt ? s.endedAt.toISOString() : null, expiresAt: s.expiresAt.toISOString(), actionsCount: s.actionsCount, ticket: s.ticket } : null;
    };
    // workflow test 22/12: the kind of record in the reader's words (« Invitation plateforme · a…@djaber.ai »), never the stored name
    const kind = (entity: string) => entityWord(entity, locale === 'ar' || locale === 'en' ? locale : 'fr');
    return rows.map((r) => {
      const ws = wss.find((w) => w.id === r.workspaceId);
      const name = r.actor ? `${r.actor.firstName} ${r.actor.lastName}`.trim() : r.actorType === 'system' ? 'Système' : r.actorType === 'ai' ? 'IA' : r.actorType;
      const named = names.get(`${r.entity}:${r.entityId}`) ?? names.get(`row:${r.id}`);
      // J13-6: a readable target (plan name + slug, pack, preset, product / agent name with its shop…), the short id only when the record is gone
      const label =
        r.entity === 'Workspace'
          ? ws?.name ?? r.entityId ?? '—'
          : r.entity === 'User'
            ? targets.find((t) => t.id === r.entityId)?.email ?? r.entityId ?? '—'
            : named
              ? `${kind(r.entity)} · ${named}${ws ? ` — ${ws.name}` : ''}`
              : `${kind(r.entity)}${r.entityId ? ` ${r.entityId.slice(0, 8)}` : ''}${ws ? ` — ${ws.name}` : ''}`;
      return {
        id: r.id,
        at: r.at.toISOString(),
        actor: { type: r.actorType, id: r.actorId, name, role: r.actorRole, ...(r.actor ? { avatarUrl: r.actor.avatarUrl ?? null } : {}) },
        action: r.action,
        target: { entity: r.entity, id: r.entityId, label, ...(ws ? { workspace: ws } : {}) },
        // journey J13r-10: a reason picked from a list is stored as a token (`§sales.cancel.reason.entry_error`) — read in words
        reason: renderStoredTextIn(r.reason, locale),
        context: { ip: r.ip ? r.ip.replace(/\.\d+\.\d+$/, '.x.x') : null, userAgent: r.userAgent, impersonationSessionId: r.impersonationSessionId, twoFactor: r.actorType === 'admin' && (r.actor as { totpEnabled?: boolean } | null)?.totpEnabled === true, ...(r.impersonationSessionId ? { impersonation: sessionOf(r.impersonationSessionId) } : {}) },
        before: (r.before as Record<string, unknown> | null) ?? null,
        after: (r.after as Record<string, unknown> | null) ?? null,
      };
    });
  }
  /** Readable names of the page's targets — every audited record type has an entry in `AUDIT_TARGETS` (journey J13v-5). */
  private targetNames(rows: Row[], locale: string): Promise<Map<string, string>> {
    const l = (locale === 'ar' || locale === 'en' ? locale : 'fr') as 'fr' | 'ar' | 'en';
    return TenantContext.runSystem(() => auditTargetNames(rows, l));
  }

  // full-test 15/11 ADMIN-02: « 2FA ✓ » only for an actor whose account has 2FA on (a sign-in of such an account always asks for the code) — it was claimed for every admin row
  private readonly include = { actor: { select: { id: true, firstName: true, lastName: true, avatarUrl: true, totpEnabled: true } } } as const;

  /** The shops (name) and accounts (e-mail, first / last name) the search text names — ids only, bounded. */
  private async searchTargets(text?: string): Promise<AuditSearchTargets> {
    const t = text?.trim();
    if (!t || t.length < 2) return NO_TARGETS;
    const has = { contains: t, mode: 'insensitive' as const };
    const [wss, users] = await TenantContext.runSystem(() =>
      Promise.all([
        prisma.workspace.findMany({ where: { name: has }, select: { id: true }, take: AUDIT_SEARCH_TARGETS, orderBy: { createdAt: 'desc' } }),
        prisma.user.findMany({ where: { OR: [{ email: has }, { firstName: has }, { lastName: has }] }, select: { id: true }, take: AUDIT_SEARCH_TARGETS, orderBy: { createdAt: 'desc' } }),
      ]),
    );
    return { workspaceIds: wss.map((w) => w.id), userIds: users.map((u) => u.id) };
  }

  async list(q: AdminAuditQuery): Promise<Page<AuditLogDto>> {
    const where = this.where(q, await this.searchTargets(q.q));
    const [total, rows] = await Promise.all([prisma.auditLog.count({ where }), prisma.auditLog.findMany({ where, include: this.include, orderBy: auditOrderBy(q.sort), ...toSkipTake(q) })]);
    return page(await this.dtos(rows), total, q);
  }

  /** `GET /admin/audit-logs/actions` — the distinct action slugs of the log, sorted (ADMIN-14: the filter offered 15 fixed ones). */
  async actions(): Promise<string[]> {
    const rows = await prisma.$queryRaw<{ action: string }[]>`SELECT DISTINCT "action" FROM "AuditLog" ORDER BY "action"`;
    return rows.map((r) => r.action);
  }

  async get(id: string): Promise<AuditLogDto> {
    assertUuid(id);
    const r = await prisma.auditLog.findUnique({ where: { id }, include: this.include });
    if (!r) throw notFound();
    return (await this.dtos([r]))[0]!;
  }

  async workspaceAudit(workspaceId: string, q: { page: number; pageSize: number }) {
    assertUuid(workspaceId);
    if (!(await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true } }))) throw notFound();
    return this.list({ ...q, workspaceId } as AdminAuditQuery);
  }

  /** `POST /admin/audit-logs/export` → 202 `{ jobId }`. */
  async export(input: AdminAuditExportInput, actor: AdminActor) {
    if (input.to < input.from) throw new AppException('VALIDATION_ERROR', {}, { to: 'validation.range' });
    const job = await this.jobs.create('audit_export', 'admin-audit-export', { ...input }, actor.userId);
    await this.audit.write({ actorType: 'admin', actorId: actor.userId, actorRole: actor.platformRole, action: 'audit.export', entity: 'Job', entityId: job.id, after: { ...input }, reason: input.reason || null, ip: actor.ip, userAgent: actor.userAgent });
    return { jobId: job.id };
  }

  private csvCell(v: unknown) {
    const s = v === null || v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  private async runExport(job: Job) {
    const p = job.payload as AdminAuditExportInput;
    // J13-1: the same filters as the list the admin saw (action, target type, search, impersonation session included)
    const where = this.where({ from: p.from, to: p.to, workspaceId: p.workspaceId, actorId: p.actorId, action: p.action, entity: p.entity, impersonation: p.impersonation, impersonationSessionId: p.impersonationSessionId, origin: p.origin, actorRole: p.actorRole, q: p.q });
    const rows = await TenantContext.runSystem(() => prisma.auditLog.findMany({ where, include: this.include, orderBy: [{ at: 'asc' }, { id: 'asc' }], take: EXPORT_MAX_ROWS }));
    // back office V3 (BO-07c « Inclure le détail avant / après »): `includeDiff: false` leaves the two snapshots out of the file
    const withDiff = p.includeDiff !== false;
    const dtos = (await this.dtos(rows)).map((d) => (withDiff ? d : { ...d, before: null, after: null }));
    const stamp = `${p.from}_${p.to}`;
    if (p.format === 'json') {
      const body = JSON.stringify({ from: p.from, to: p.to, count: dtos.length, entries: dtos });
      const hash = sha256(body);
      return { result: { format: 'json', rows: dtos.length, sha256: hash }, file: { body: Buffer.from(JSON.stringify({ sha256: hash, ...JSON.parse(body) })), name: `audit-${stamp}.json`, mime: 'application/json' } };
    }
    const header = ['id', 'at', 'actorType', 'actorId', 'actorName', 'actorRole', 'action', 'entity', 'entityId', 'workspaceId', 'reason', 'ip', 'impersonationSessionId', ...(withDiff ? ['before', 'after'] : [])];
    const lines = [header.join(',')];
    for (const d of dtos) lines.push([d.id, d.at, d.actor.type, d.actor.id, d.actor.name, d.actor.role, d.action, d.target.entity, d.target.id, d.target.workspace?.id ?? null, d.reason, d.context.ip, d.context.impersonationSessionId, ...(withDiff ? [d.before, d.after] : [])].map((c) => this.csvCell(c)).join(','));
    const content = `${lines.join('\n')}\n`;
    const hash = sha256(content);
    return { result: { format: 'csv_signed', rows: dtos.length, sha256: hash }, file: { body: Buffer.from(`# sha256=${hash}\n${content}`, 'utf8'), name: `audit-${stamp}.csv`, mime: 'text/csv' } };
  }

  /** `GET /admin/invoices/export?from&to` → 202 (ADM-05 "Exporter comptabilité"). CSV only (xlsx requested ⇒ CSV, same columns). */
  async exportInvoices(input: { from: string; to: string; format: string }, actor: AdminActor) {
    if (input.to < input.from) throw new AppException('VALIDATION_ERROR', {}, { to: 'validation.range' });
    const job = await this.jobs.create('export', 'admin-invoices-export', { ...input }, actor.userId);
    await this.audit.write({ actorType: 'admin', actorId: actor.userId, actorRole: actor.platformRole, action: 'invoice.export', entity: 'Job', entityId: job.id, after: { ...input }, ip: actor.ip, userAgent: actor.userAgent });
    return { jobId: job.id };
  }

  private async runInvoicesExport(job: Job) {
    const p = job.payload as { from: string; to: string };
    const rows = await TenantContext.runSystem(() => prisma.invoice.findMany({ where: { createdAt: { gte: algiersDayStart(p.from), lt: algiersDayEnd(p.to) } }, include: { workspace: { select: { name: true } }, payments: { where: { status: 'paid' } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: EXPORT_MAX_ROWS }));
    const lines = [['number', 'date', 'workspace', 'kind', 'status', 'amount', 'paid', 'method', 'paidAt'].join(',')];
    for (const i of rows) lines.push([i.number, algiersDay(i.createdAt), i.workspace.name, i.kind, i.status, i.amount, i.payments.reduce((n, x) => n + x.amount, 0), i.method, i.paidAt ? algiersStamp(i.paidAt) : ''].map((c) => this.csvCell(c)).join(','));
    return { result: { rows: rows.length, format: 'csv' }, file: { body: Buffer.from(`${lines.join('\n')}\n`, 'utf8'), name: `invoices-${p.from}_${p.to}.csv`, mime: 'text/csv' } };
  }
}
