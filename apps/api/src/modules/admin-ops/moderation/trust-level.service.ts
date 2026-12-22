// R-L / D52 (04 §12 "Trust levels", 03-events §4 `sched-trust-levels`): `new → standard` automatically (≥ 10 approved
// items incl. auto-approved and 0 rejected in 30 d), `any → watch` automatically (≥ 3 counterfeit rejections in 90 d; at 5
// the workspace is proposed for suspension in ADM-01, never suspended automatically), `standard → trusted` and
// `watch → standard` manual only (moderator, reason, audited). Automatic changes are audited with `actorType=system`.
// A level set by hand is not undone by the count that was already there: `any → watch` needs a counterfeit refusal decided
// after the manual change (`evaluateWatch`).
import { Injectable, OnModuleInit } from '@nestjs/common';
import { prisma, type Prisma, type TrustLevel, type Tx } from '@djaber/db';
import { AuditService } from '../../../core/audit/audit.service';
import { notFound } from '../../../core/errors/app.exception';
import { OutboxService } from '../../../core/outbox/outbox.service';
import { ProcessorRegistry } from '../../../core/queue/processor.registry';
import { auditAdmin, requireReason, sys, type PlatformActor } from '../admin-ops.util';
import { AdminNotifier } from '../../notifications/admin-notifier.service';

export const PROMOTE_MIN_APPROVED = 10;
export const WATCH_COUNTERFEIT = 3;
export const SUSPENSION_COUNTERFEIT = 5;
const DAY = 86400_000;

/** Validations that count towards trust: a change accepted without review (client row 71) is none — ten renames would make a shop trusted. */
const VALIDATED = { status: { in: ['approved', 'auto_approved'] }, NOT: { status: 'auto_approved', source: 'update' } } satisfies Prisma.ModerationItemWhereInput;

@Injectable()
export class TrustLevelService implements OnModuleInit {
  constructor(
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly registry: ProcessorRegistry,
    private readonly admins: AdminNotifier,
  ) {}

  onModuleInit() {
    this.registry.cron('sched-trust-levels', '45 3 * * *', () => this.sweep());
  }

  /** Counterfeit refusals of the last 90 days; `after`: only those decided after that moment. */
  private counterfeit90d(workspaceId: string, after?: Date) {
    return prisma.moderationItem.count({ where: { workspaceId, decision: 'counterfeit', status: { in: ['rejected', 'appealed', 'appeal_rejected'] }, decidedAt: { gte: new Date(Date.now() - 90 * DAY), ...(after ? { gt: after } : {}) } } });
  }

  /** When a moderator last set the level by hand (`change`, audited as an admin action; kept 24 months), else null. */
  private async lastManualChange(workspaceId: string): Promise<Date | null> {
    const row = await prisma.auditLog.findFirst({ where: { entity: 'Workspace', entityId: workspaceId, action: 'workspace.trust_level', actorType: 'admin' }, orderBy: { at: 'desc' }, select: { at: true } });
    return row?.at ?? null;
  }

  private async setLevel(tx: Tx | typeof prisma, workspaceId: string, from: TrustLevel, to: TrustLevel, by: PlatformActor | null, reason: string) {
    await tx.workspace.update({ where: { id: workspaceId }, data: { trustLevel: to, ...(by ? { trustSetById: by.userId } : {}) } });
    await this.outbox.ws(tx, `ws:${workspaceId}`, 'workspace.updated', { id: workspaceId, workspace: { trustLevel: to } });
    const entry = { action: 'workspace.trust_level', entity: 'Workspace', entityId: workspaceId, workspaceId, before: { trustLevel: from }, after: { trustLevel: to }, reason };
    if (by) await auditAdmin(this.audit, by, entry);
    else await this.audit.write({ ...entry, actorType: 'system' });
  }

  /** `new → standard` when ≥ 10 approved (incl. auto-approved) and 0 rejected in the last 30 days. */
  async evaluatePromotion(workspaceId: string) {
    return sys(async () => {
      const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { trustLevel: true } });
      if (!ws || ws.trustLevel !== 'new') return null;
      const since = new Date(Date.now() - 30 * DAY);
      const [approved, rejected] = await Promise.all([
        prisma.moderationItem.count({ where: { workspaceId, ...VALIDATED, decidedAt: { gte: since } } }),
        prisma.moderationItem.count({ where: { workspaceId, status: { in: ['rejected', 'appealed', 'appeal_rejected'] }, decidedAt: { gte: since } } }),
      ]);
      if (approved < PROMOTE_MIN_APPROVED || rejected > 0) return null;
      await this.setLevel(prisma, workspaceId, 'new', 'standard', null, `auto: ${approved} approved / 0 rejected in 30 d`);
      return 'standard' as const;
    });
  }

  /**
   * `any → watch` at ≥ 3 counterfeit rejections in 90 days (every item then goes to human review).
   * Workflow test 20/12 (MOD-035): a level set by hand holds until a NEW counterfeit refusal. The count alone put the shop
   * back on watch at its next refusal of any reason, and at 03:45 with no refusal at all — the return `watch → standard`
   * (manual only, 04 §12) never lasted a day while the three refusals were under 90 days old. The 90-day count itself is
   * unchanged: one counterfeit refusal after the manual change is enough when the total is still ≥ 3.
   */
  async evaluateWatch(workspaceId: string) {
    return sys(async () => {
      const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { trustLevel: true } });
      if (!ws || ws.trustLevel === 'watch') return null;
      const n = await this.counterfeit90d(workspaceId);
      if (n < WATCH_COUNTERFEIT) return null;
      const manual = await this.lastManualChange(workspaceId);
      if (manual && (await this.counterfeit90d(workspaceId, manual)) === 0) return null;
      await this.setLevel(prisma, workspaceId, ws.trustLevel, 'watch', null, `auto: ${n} counterfeit rejections in 90 d`);
      await this.outbox.ws(prisma, 'admin:platform', 'platform.alert', { kind: 'trust_watch', payload: { workspaceId, counterfeit90d: n } }, `platform.alert:watch:${workspaceId}:${n}`);
      const shop = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } });
      await this.admins.notify(prisma, { kind: 'alert_trust_watch', key: `alert_trust_watch:${workspaceId}:${n}`, params: { workspace: shop?.name ?? '—', count: n }, ids: { workspaceId } });
      return 'watch' as const;
    });
  }

  /** ADM-01 "Suspension proposée": ≥ 5 counterfeit rejections in 90 days. */
  suspensionProposed() {
    return suspensionProposedShops();
  }

  /** `POST /admin/workspaces/:id/trust-level { trustLevel, reason }` — manual change by a moderator (audited with reason). */
  async change(workspaceId: string, trustLevel: TrustLevel, reason: string | undefined, actor: PlatformActor) {
    const r = requireReason(reason);
    return sys(async () => {
      const ws = await prisma.workspace.findFirst({ where: { id: workspaceId, deletedAt: null }, select: { id: true, trustLevel: true } });
      if (!ws) throw notFound();
      if (ws.trustLevel !== trustLevel) await this.setLevel(prisma, workspaceId, ws.trustLevel, trustLevel, actor, r);
      return { id: workspaceId, trustLevel };
    });
  }

  /** `sched-trust-levels` (03:45): promotions of `new` workspaces with recent approvals, watch for counterfeit repeaters. */
  async sweep() {
    return sys(async () => {
      const since30 = new Date(Date.now() - 30 * DAY);
      const candidates = await prisma.moderationItem.groupBy({ by: ['workspaceId'], where: { ...VALIDATED, decidedAt: { gte: since30 }, workspace: { trustLevel: 'new' } }, _count: { _all: true }, having: { workspaceId: { _count: { gte: PROMOTE_MIN_APPROVED } } } });
      let promoted = 0;
      for (const c of candidates) if (await this.evaluatePromotion(c.workspaceId)) promoted++;
      const repeaters = await prisma.moderationItem.groupBy({ by: ['workspaceId'], where: { decision: 'counterfeit', status: { in: ['rejected', 'appealed', 'appeal_rejected'] }, decidedAt: { gte: new Date(Date.now() - 90 * DAY) }, workspace: { trustLevel: { not: 'watch' } } }, _count: { _all: true }, having: { workspaceId: { _count: { gte: WATCH_COUNTERFEIT } } } });
      let watched = 0;
      for (const r of repeaters) if (await this.evaluateWatch(r.workspaceId)) watched++;
      return { promoted, watched };
    });
  }
}

/** ADM-01 « Suspension proposée » for the overview too (`AdminOverviewService`, another module): one query, one definition (04 §12). */
export async function suspensionProposedShops(): Promise<{ id: string; name: string; counterfeit90d: number }[]> {
  const rows = await sys(() =>
    prisma.$queryRaw<{ id: string; name: string; n: bigint }[]>`
      SELECT w."id", w."name", count(*) AS n FROM "ModerationItem" m JOIN "Workspace" w ON w."id" = m."workspaceId"
      WHERE m."decision" = 'counterfeit' AND m."status" IN ('rejected','appealed','appeal_rejected') AND m."decidedAt" >= now() - interval '90 days' AND w."status" <> 'suspended'
      GROUP BY w."id", w."name" HAVING count(*) >= ${SUSPENSION_COUNTERFEIT} ORDER BY n DESC LIMIT 50`,
  );
  return rows.map((r) => ({ id: r.id, name: r.name, counterfeit90d: Number(r.n) }));
}
