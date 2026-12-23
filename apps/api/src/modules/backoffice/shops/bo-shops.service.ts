// Back office V3 — area « shops » (spec 15 §5.2, frame BO-02i « Commandes & livraison »): what the platform reads of one
// shop's orders. Reads run in the platform (bypass) tenant scope, always narrowed to the shop of the path. The customer's
// name, phone and address are never selected: platform staff do not read customers' identities here.
import { Injectable } from '@nestjs/common';
import {
  BO_SHOPS_ORDER_SORTS,
  BO_SHOPS_ORDERS_MAX_DAYS,
  BO_SHOPS_PAGE_SORTS,
  BO_SHOPS_PAGES_DAYS,
  boShopsOrdersPeriod,
  type BoShopsOrderRowDto,
  type BoShopsOrdersQuery,
  type BoShopsOrdersStatsDto,
  type BoShopsPageRowDto,
  type BoShopsPagesQuery,
} from '@djaber/shared';
import { Prisma, prisma } from '@djaber/db';
import { AppException, notFound } from '../../../core/errors/app.exception';
import { page, toSkipTake, type Page } from '../../../core/http/pagination';
import { algiersDay, algiersDayEnd, algiersDayStart } from '../../../core/time/algiers';
import { assertUuid } from '../../admin-core/admin.util';
import { shippedCohort } from '../../analytics/day-metrics';
import { boShopsOrdersStats } from './bo-shops-orders.stats';
import { literal } from '../bo-search';

/**
 * The only columns of `Order` the platform reads here — no `clientName`, `clientPhone`, `address`, `notes`.
 * `createdBy` is a member of the shop's team and `agent` its AI agent: who took the order, never who placed it.
 */
const ORDER_SELECT = {
  id: true,
  number: true,
  orderedAt: true,
  status: true,
  total: true,
  source: true,
  wilayaId: true,
  channel: { select: { id: true, name: true, platform: true, avatarUrl: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true, email: true, avatarUrl: true } },
  agent: { select: { id: true, name: true } },
  shipments: { select: { provider: true }, orderBy: { createdAt: 'desc' }, take: 1 },
} satisfies Prisma.OrderSelect;

/** Pages read for one shop (a shop connects a handful of pages; the cap only bounds the read). */
const MAX_PAGES = 500;

@Injectable()
export class BoShopsService {
  /** `GET /admin/bo/shops/:id/orders` — figures of the period (`meta.stats`) and one page of the shop's orders. */
  async orders(id: string, q: BoShopsOrdersQuery): Promise<Page<BoShopsOrderRowDto> & { meta: { stats: BoShopsOrdersStatsDto } }> {
    assertUuid(id);
    const ws = await prisma.workspace.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
    if (!ws) throw notFound();
    const period = boShopsOrdersPeriod(q, algiersDay());
    const gte = algiersDayStart(period.from);
    const lt = algiersDayEnd(period.to);
    if (lt.getTime() - gte.getTime() > BO_SHOPS_ORDERS_MAX_DAYS * 86_400_000) throw new AppException('VALIDATION_ERROR', {}, { to: 'validation.range' });

    const inPeriod: Prisma.OrderWhereInput = { workspaceId: id, orderedAt: { gte, lt } };
    const and: Prisma.OrderWhereInput[] = [inPeriod];
    if (q.status?.length) and.push({ status: { in: q.status } });
    if (q.source?.length) and.push({ source: { in: q.source } });
    if (q.provider?.length) and.push({ shipments: { some: { provider: { in: q.provider } } } });
    if (q.channelId) and.push({ channelId: q.channelId });
    if (q.wilayaId) and.push({ wilayaId: q.wilayaId });
    // filters by relation: the member who typed the order, the AI agent that took it
    if (q.createdById) and.push({ createdById: q.createdById });
    if (q.agentId) and.push({ agentId: q.agentId });
    if (q.q) and.push({ number: { contains: literal(q.q), mode: 'insensitive' } });
    const where: Prisma.OrderWhereInput = { AND: and };

    const key = q.sort?.replace(/^-/, '');
    const field = (BO_SHOPS_ORDER_SORTS as readonly string[]).includes(key ?? '') ? key! : 'orderedAt';
    const dir = q.sort && !q.sort.startsWith('-') && field === key ? 'asc' : 'desc';
    const orderBy = [{ [field]: dir }, { id: 'desc' as const }] as Prisma.OrderOrderByWithRelationInput[];

    const [total, rows, byStatus, confirmed, delivered, cohort, parcels] = await Promise.all([
      prisma.order.count({ where }),
      prisma.order.findMany({ where, orderBy, ...toSkipTake(q), select: ORDER_SELECT }),
      prisma.order.groupBy({ by: ['status'], where: inPeriod, _count: { _all: true } }),
      prisma.order.count({ where: { ...inPeriod, confirmedAt: { not: null } } }),
      prisma.order.aggregate({ where: { ...inPeriod, status: 'delivered' }, _sum: { total: true } }),
      shippedCohort({ workspaceId: id, gte, lt }),
      prisma.shipment.groupBy({ by: ['provider', 'status'], where: { workspaceId: id, createdAt: { gte, lt } }, _count: { _all: true } }),
    ]);

    const stats = boShopsOrdersStats({
      period,
      byStatus: byStatus.map((r) => ({ status: r.status, count: r._count._all })),
      confirmed,
      deliveredTotal: delivered._sum.total ?? 0,
      cohort,
      parcels: parcels.map((r) => ({ provider: r.provider, status: r.status, count: r._count._all })),
    });
    const data: BoShopsOrderRowDto[] = rows.map((o) => ({
      id: o.id,
      number: o.number,
      orderedAt: o.orderedAt.toISOString(),
      status: o.status,
      total: o.total,
      source: o.source,
      wilayaId: o.wilayaId,
      courier: o.shipments[0]?.provider ?? null,
      page: o.channel ? { id: o.channel.id, name: o.channel.name, platform: o.channel.platform, ...(o.channel.avatarUrl ? { avatarUrl: o.channel.avatarUrl } : {}) } : null,
      createdBy:
        o.source === 'ai' && o.agent
          ? { kind: 'agent', id: o.agent.id, name: o.agent.name }
          : o.createdBy
            ? { kind: 'member', id: o.createdBy.id, name: `${o.createdBy.firstName} ${o.createdBy.lastName}`.trim() || o.createdBy.email, ...(o.createdBy.avatarUrl ? { avatarUrl: o.createdBy.avatarUrl } : {}) }
            : null,
    }));
    return { ...page(data, total, q), meta: { stats } };
  }

  /**
   * `GET /admin/bo/shops/:id/pages` — the pages of the shop (BO-02h): the agent that answers on each, and over the last
   * `BO_SHOPS_PAGES_DAYS` days its answers, the orders it took, its rate and the reports. A shop has a handful of pages:
   * they are read at once, so that every column sorts (the computed ones too), then cut in pages.
   */
  async pages(id: string, q: BoShopsPagesQuery, now = new Date()): Promise<Page<BoShopsPageRowDto>> {
    assertUuid(id);
    const ws = await prisma.workspace.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
    if (!ws) throw notFound();
    const where: Prisma.ChannelWhereInput = {
      workspaceId: id,
      ...(q.platform?.length ? { platform: { in: q.platform } } : {}),
      ...(q.status?.length ? { status: { in: q.status } } : {}),
      ...(q.agentId ? { agentChannels: { some: { agentId: q.agentId } } } : {}),
      ...(q.noAgent ? { agentChannels: { none: {} } } : {}),
      ...(q.q ? { OR: [{ name: { contains: literal(q.q), mode: 'insensitive' } }, { externalId: { startsWith: q.q } }] } : {}),
    };
    const channels = await prisma.channel.findMany({
      where,
      take: MAX_PAGES,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, avatarUrl: true, platform: true, status: true, externalId: true, pausedReason: true, createdAt: true, agentChannels: { take: 1, select: { agent: { select: { id: true, name: true, status: true } } } } },
    });
    const ids = channels.map((c) => c.id);
    const since = new Date(now.getTime() - BO_SHOPS_PAGES_DAYS * 86_400_000);
    type Count = { id: string; n: number };
    const [replies, orders, reported, last] = ids.length
      ? await Promise.all([
          // an answer of the AI as the reports count it: a reply run that did not fail
          prisma.$queryRaw<Count[]>(Prisma.sql`
            SELECT c."channelId" AS id, count(*)::int AS n FROM "AiRun" r JOIN "Conversation" c ON c.id = r."conversationId"
            WHERE r."workspaceId" = ${id}::uuid AND r."kind" = 'reply' AND r."status" <> 'error' AND r."startedAt" >= ${since} GROUP BY 1`),
          prisma.order.groupBy({ by: ['channelId'], where: { workspaceId: id, source: 'ai', orderedAt: { gte: since }, channelId: { in: ids } }, _count: { _all: true } }),
          prisma.$queryRaw<Count[]>(Prisma.sql`
            SELECT c."channelId" AS id, count(*)::int AS n FROM "Report" rp JOIN "Conversation" c ON c.id = rp."conversationId"
            WHERE c."workspaceId" = ${id}::uuid AND rp."createdAt" >= ${since} GROUP BY 1`),
          prisma.conversation.groupBy({ by: ['channelId'], where: { workspaceId: id, channelId: { in: ids } }, _max: { lastMessageAt: true } }),
        ])
      : [[], [], [], []];
    const of = (rows: Count[], channelId: string) => Number(rows.find((r) => r.id === channelId)?.n ?? 0);
    const all = channels.map((c): BoShopsPageRowDto => {
      const answered = of(replies, c.id);
      const taken = orders.find((o) => o.channelId === c.id)?._count._all ?? 0;
      const agent = c.agentChannels[0]?.agent ?? null;
      return {
        id: c.id,
        name: c.name,
        ...(c.avatarUrl ? { avatarUrl: c.avatarUrl } : {}),
        platform: c.platform,
        status: c.status,
        // an Instagram account linked to a page carries the page's id after `#`: Meta's id is the part before
        externalId: c.externalId.split('#')[0]!,
        pausedReason: c.pausedReason,
        agent: agent ? { id: agent.id, name: agent.name, status: agent.status } : null,
        replies: answered,
        orders: taken,
        ratePct: answered > 0 ? Math.min(100, Math.round((taken / answered) * 1000) / 10) : null,
        reported: of(reported, c.id),
        connectedAt: c.createdAt.toISOString(),
        lastMessageAt: last.find((l) => l.channelId === c.id)?._max.lastMessageAt?.toISOString() ?? null,
      };
    });

    const key = q.sort?.replace(/^-/, '');
    const field = (BO_SHOPS_PAGE_SORTS as readonly string[]).includes(key ?? '') ? (key as (typeof BO_SHOPS_PAGE_SORTS)[number]) : 'name';
    const desc = !!q.sort?.startsWith('-') && field === key;
    const value = (r: BoShopsPageRowDto): string | number | null => (field === 'agent' ? (r.agent?.name.toLowerCase() ?? null) : field === 'name' ? r.name.toLowerCase() : r[field]);
    // a page without a value (no agent, no rate, no message) goes last in both directions
    const sorted = [...all].sort((a, b) => {
      const [x, y] = [value(a), value(b)];
      if (x === null || y === null) return x === y ? a.id.localeCompare(b.id) : x === null ? 1 : -1;
      const d = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return d === 0 ? a.id.localeCompare(b.id) : desc ? -d : d;
    });
    const { skip, take } = toSkipTake(q);
    return page(sorted.slice(skip, skip + take), sorted.length, q);
  }
}
