// Back office V3 — area « support » (spec 15 §5.4). What the existing `admin/…` routes do not give: the counters of the four
// tabs, the use of the canned replies, the two kinds of deletion requests in one list, the incidents with search / sort.
// Records are presented by the services that own them (tickets, incidents, account deletion): no rule is copied here.
import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { prisma, type DataDeletionRequest, type Prisma } from '@djaber/db';
import {
  PLATFORM_LIMITS_DEFAULTS,
  type AdminDataDeletionRequestDto,
  type BoSupportCannedQuery,
  type BoSupportCannedRowDto,
  type BoSupportDeletionRowDto,
  type BoSupportDeletionsQuery,
  type BoSupportIncidentsQuery,
  type BoSupportSummaryDto,
  type IncidentDto,
  type BoSupportTicketPriorityInput,
  type OpsLocalizedText,
} from '@djaber/shared';
import { page } from '../../../core/http/pagination';
import { viewerLocale } from '../../../core/i18n/viewer-locale';
import { maskPhone } from '../../../core/privacy/mask';
import { canPlatform } from '../../../core/rbac/permission-matrix';
import { AdminUsersService } from '../../admin-core/users.service';
import { pick, sys, type PlatformActor } from '../../admin-ops/admin-ops.util';
import { IncidentService } from '../../admin-ops/health/incident.service';
import { SupportTicketService } from '../../admin-ops/support/support-ticket.service';
import { DataLifecycleService } from '../../messaging/data-lifecycle.service';
import {
  boSupportCannedLocales,
  boSupportDeletionOrigin,
  boSupportDeletionState,
  boSupportDeletionValues,
  boSupportFilterCanned,
  boSupportFilterDeletions,
  boSupportIncidentRank,
  boSupportPage,
  boSupportSort,
  type BoSupportDeletionLite,
} from './bo-support.rules';

const DAY = 86_400_000;
const dayStart = (day: string) => new Date(`${day}T00:00:00+01:00`);
const OPEN_ACCOUNT_DELETION = ['pending_confirmation', 'grace'] as const;

@Injectable()
export class BoSupportService {
  constructor(
    private readonly tickets: SupportTicketService,
    private readonly incidentService: IncidentService,
    private readonly lifecycle: DataLifecycleService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /**
   * The service of ADM-16 presents an account-deletion request (blocking reasons, offered actions). `AdminCoreModule` does not
   * export it, so it is resolved from the application container rather than copied.
   */
  private get users(): AdminUsersService {
    return this.moduleRef.get(AdminUsersService, { strict: false });
  }

  // --- GET admin/bo/support/summary ------------------------------------------------------------------------------------------
  async summary(actor: PlatformActor): Promise<BoSupportSummaryDto> {
    const now = new Date();
    const since = new Date(now.getTime() - 30 * DAY);
    const seesDeletions = canPlatform(actor.platformRole, 'admin.deletion.read');
    const seesIncidents = canPlatform(actor.platformRole, 'admin.health.read');
    return sys(async () => {
      const [total, open, overSla, canned, used30d] = await Promise.all([
        prisma.supportTicket.count(),
        prisma.supportTicket.count({ where: { status: 'open' } }),
        prisma.supportTicket.count({ where: { status: 'open', slaDueAt: { lt: now } } }),
        prisma.cannedReply.count(),
        prisma.supportMessage.count({ where: { cannedReplyKey: { not: null }, at: { gte: since } } }),
      ]);
      const deletions = seesDeletions
        ? await Promise.all([
            prisma.accountDeletionRequest.count(),
            prisma.dataDeletionRequest.count(),
            prisma.accountDeletionRequest.count({ where: { status: { in: [...OPEN_ACCOUNT_DELETION] } } }),
            prisma.dataDeletionRequest.count({ where: { status: 'pending' } }),
            prisma.accountDeletionRequest.count({ where: { status: 'blocked' } }),
            prisma.platformSetting.findUnique({ where: { key: 'limits' } }),
          ])
        : null;
      const incidents = seesIncidents
        ? await Promise.all([prisma.incident.count(), prisma.incident.count({ where: { status: { not: 'resolved' } } }), prisma.supportTicket.count({ where: { incident: { status: { not: 'resolved' } } } })])
        : null;
      return {
        tickets: { total, open, overSla },
        cannedReplies: { total: canned, used30d },
        deletions: deletions
          ? {
              total: deletions[0] + deletions[1],
              inProgress: deletions[2] + deletions[3],
              blocked: deletions[4],
              graceDays: (deletions[5]?.value as { deletionGraceDays?: number } | null)?.deletionGraceDays ?? PLATFORM_LIMITS_DEFAULTS.deletionGraceDays,
            }
          : null,
        incidents: incidents ? { total: incidents[0], open: incidents[1], linkedTickets: incidents[2] } : null,
      };
    });
  }

  // --- GET admin/bo/support/canned-replies -----------------------------------------------------------------------------------
  /** The canned replies with their use over the last 30 days (answers sent with `cannedReplyKey`), searched, filtered, sorted. */
  async cannedReplies(q: BoSupportCannedQuery) {
    const since = new Date(Date.now() - 30 * DAY);
    const [all, used] = await Promise.all([
      this.tickets.cannedList(),
      sys(() => prisma.supportMessage.groupBy({ by: ['cannedReplyKey'], where: { cannedReplyKey: { not: null }, at: { gte: since } }, _count: { _all: true } })),
    ]);
    const uses = new Map(used.map((u) => [u.cannedReplyKey, u._count._all]));
    const needle = q.q?.toLocaleLowerCase('fr');
    const rows: BoSupportCannedRowDto[] = boSupportFilterCanned(
      all.map((c) => ({ ...c, used30d: uses.get(c.key) ?? 0 })),
      q,
    ).filter((c) => !needle || [c.key, c.title, ...Object.values(c.body as Record<string, string | undefined>)].some((v) => typeof v === 'string' && v.toLocaleLowerCase('fr').includes(needle)));
    const sorted = boSupportSort(
      rows,
      q.sort,
      {
        title: (c) => c.title,
        key: (c) => c.key,
        category: (c) => c.category,
        locales: (c) => boSupportCannedLocales(c.body).length,
        used: (c) => c.used30d,
        updatedAt: (c) => new Date(c.updatedAt).getTime(),
      },
      '-used',
    );
    return { ...page(boSupportPage(sorted, q), sorted.length, q), meta: { used30d: rows.reduce((n, c) => n + c.used30d, 0) } };
  }

  // --- GET admin/bo/support/deletions ----------------------------------------------------------------------------------------
  /**
   * Account-deletion requests (merchants) and data-deletion requests (end customers) in one list. The two tables are read
   * with the few fields the filters and the sort need, merged, then only the page asked is presented in full.
   * The target of a customer request (phone, sender id) is never searched and leaves masked.
   */
  async deletions(q: BoSupportDeletionsQuery, actor: PlatformActor) {
    const { lite, dataRows } = await sys(async () => {
      const [accounts, data] = await Promise.all([
        q.kind === 'customer_data'
          ? []
          : prisma.accountDeletionRequest.findMany({
              select: {
                id: true,
                source: true,
                status: true,
                requestedAt: true,
                userId: true,
                processedById: true,
                user: { select: { firstName: true, lastName: true, email: true, memberships: { select: { workspace: { select: { id: true, name: true, logoUrl: true } } } } } },
              },
              orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
            }),
        q.kind === 'account' ? [] : prisma.dataDeletionRequest.findMany({ orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }] }),
      ]);
      const shopIds = [...new Set(data.map((d) => d.workspaceId).filter((x): x is string => !!x))];
      const shops = shopIds.length ? await prisma.workspace.findMany({ where: { id: { in: shopIds } }, select: { id: true, name: true, logoUrl: true } }) : [];
      const shopName = new Map(shops.map((s) => [s.id, s.name]));
      const shopLogo = new Map(shops.map((s) => [s.id, s.logoUrl]));
      const rows: BoSupportDeletionLite[] = [
        ...accounts.map((a) => ({
          key: `account:${a.id}`,
          id: a.id,
          kind: 'account' as const,
          requestedAt: a.requestedAt,
          origin: boSupportDeletionOrigin('account', a.source),
          state: boSupportDeletionState('account', a.status),
          code: null,
          person: `${a.user.firstName ?? ''} ${a.user.lastName ?? ''}`.trim() || null,
          email: a.user.email,
          workspaces: a.user.memberships.map((m) => ({ id: m.workspace.id, name: m.workspace.name, logoUrl: m.workspace.logoUrl })),
          userId: a.userId,
          adminId: a.processedById,
        })),
        ...data.map((d) => ({
          key: `customer_data:${d.id}`,
          id: d.id,
          kind: 'customer_data' as const,
          requestedAt: d.requestedAt,
          origin: boSupportDeletionOrigin('customer_data', d.source),
          state: boSupportDeletionState('customer_data', d.status),
          code: d.confirmationCode,
          person: null,
          email: null,
          // a shop deleted since keeps the row in the filter by its id, without a name
          workspaces: d.workspaceId ? [{ id: d.workspaceId, name: shopName.get(d.workspaceId) ?? '', logoUrl: shopLogo.get(d.workspaceId) ?? null }] : [],
          userId: null,
          adminId: d.requestedById,
        })),
      ].sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime());
      return { lite: rows, dataRows: new Map(data.map((d) => [d.id, d])) };
    });

    const sorted = boSupportSort(boSupportFilterDeletions(lite, q), q.sort, boSupportDeletionValues, '-requestedAt');
    const shown = boSupportPage(sorted, q);
    const users = this.users;
    const rows: BoSupportDeletionRowDto[] = await Promise.all(
      shown.map(async (r) => {
        const shop = r.kind === 'customer_data' && r.workspaces[0]?.name ? r.workspaces[0] : null;
        return {
          key: r.key,
          kind: r.kind,
          requestedAt: r.requestedAt.toISOString(),
          origin: r.origin,
          state: r.state,
          workspace: shop ? { id: shop.id, name: shop.name } : null,
          shops: r.workspaces.filter((w) => w.name).map((w) => ({ id: w.id, name: w.name, logoUrl: w.logoUrl ?? null })),
          account: r.kind === 'account' ? await sys(() => users.deletionRequest(r.id, actor)) : null,
          data: r.kind === 'customer_data' ? this.presentData(dataRows.get(r.id)!) : null,
        };
      }),
    );
    const inProgress = lite.filter((r) => r.state === 'in_progress').length;
    const blocked = lite.filter((r) => r.state === 'blocked').length;
    return { ...page(rows, sorted.length, q), meta: { counts: { inProgress, blocked } } };
  }

  /** Same fields as `GET /admin/data-deletion-requests` (MSG-08): the target stays masked while pending and is gone after. */
  private presentData(r: DataDeletionRequest): AdminDataDeletionRequestDto {
    const res = (r.result ?? null) as Partial<Record<'conversations' | 'clientsAnonymised' | 'clientsDeleted' | 'orders' | 'workspaces', number>> & { resolution?: string | null };
    const pending = r.status === 'pending';
    return {
      id: r.id,
      code: r.confirmationCode,
      statusUrl: this.lifecycle.statusUrl(r.confirmationCode),
      source: r.source === 'admin' ? 'admin' : 'callback',
      status: r.status,
      target: pending ? (r.targetPhone ? maskPhone(r.targetPhone) : r.externalUserId ? `…${r.externalUserId.slice(-4)}` : null) : null,
      workspaceId: r.workspaceId,
      requestedAt: r.requestedAt.toISOString(),
      completedAt: r.completedAt?.toISOString() ?? null,
      affectedWorkspaces: r.affectedWorkspaces,
      summary: res ? { conversations: res.conversations ?? 0, clientsAnonymised: res.clientsAnonymised ?? 0, clientsDeleted: res.clientsDeleted ?? 0, orders: res.orders ?? 0, workspaces: res.workspaces ?? 0 } : null,
      resolution: res?.resolution ?? null,
    };
  }

  // --- GET admin/bo/support/incidents ----------------------------------------------------------------------------------------
  /** The incidents of the public status page, with search on the title, filters by state / service / period and sort. */
  async incidents(q: BoSupportIncidentsQuery) {
    const locale = viewerLocale();
    const where: Prisma.IncidentWhereInput = {
      ...(q.status?.length ? { status: { in: q.status } } : {}),
      ...(q.component?.length ? { components: { hasSome: q.component } } : {}),
      ...(q.severity?.length ? { severity: { in: q.severity } } : {}),
      ...(q.createdById ? { createdById: q.createdById } : {}),
      ...(q.withTickets ? { tickets: { some: {} } } : {}),
      ...(q.startedFrom || q.startedTo
        ? { startedAt: { ...(q.startedFrom ? { gte: dayStart(q.startedFrom) } : {}), ...(q.startedTo ? { lt: new Date(dayStart(q.startedTo).getTime() + DAY) } : {}) } }
        : {}),
    };
    const [lite, open, linkedTickets] = await sys(() =>
      Promise.all([
        prisma.incident.findMany({ where, select: { id: true, title: true, status: true, severity: true, startedAt: true, _count: { select: { tickets: true } } }, orderBy: [{ startedAt: 'desc' }, { id: 'desc' }] }),
        prisma.incident.count({ where: { status: { not: 'resolved' } } }),
        prisma.supportTicket.count({ where: { incident: { status: { not: 'resolved' } } } }),
      ]),
    );
    const needle = q.q?.toLocaleLowerCase('fr');
    const found = needle ? lite.filter((i) => Object.values((i.title ?? {}) as OpsLocalizedText).some((v) => typeof v === 'string' && v.toLocaleLowerCase('fr').includes(needle))) : lite;
    const sorted = boSupportSort(
      found,
      q.sort,
      {
        startedAt: (i) => i.startedAt.getTime(),
        title: (i) => pick(i.title, locale),
        status: (i) => boSupportIncidentRank.status(i.status),
        severity: (i) => boSupportIncidentRank.severity(i.severity),
        tickets: (i) => i._count.tickets,
      },
      '-startedAt',
    );
    const rows: IncidentDto[] = await Promise.all(boSupportPage(sorted, q).map((i) => this.incidentService.get(i.id)));
    return { ...page(rows, sorted.length, q), meta: { open, linkedTickets } };
  }

  // --- POST admin/bo/support/tickets/:id/priority ----------------------------------------------------------------------------
  setPriority(id: string, priority: BoSupportTicketPriorityInput['priority'], actor: PlatformActor) {
    return this.tickets.setPriority(id, priority, actor);
  }
}
