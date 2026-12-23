// Back office V3 — area « shops » (spec 15 §5.2, frame BO-02i « Commandes & livraison »): what the platform reads of one
// shop's orders. Reads run in the platform (bypass) tenant scope, always narrowed to the shop of the path. The customer's
// name, phone and address are never selected: platform staff do not read customers' identities here.
import { Injectable } from '@nestjs/common';
import { BO_SHOPS_ORDER_SORTS, BO_SHOPS_ORDERS_MAX_DAYS, boShopsOrdersPeriod, type BoShopsOrderRowDto, type BoShopsOrdersQuery, type BoShopsOrdersStatsDto } from '@djaber/shared';
import { Prisma, prisma } from '@djaber/db';
import { AppException, notFound } from '../../../core/errors/app.exception';
import { page, toSkipTake, type Page } from '../../../core/http/pagination';
import { algiersDay, algiersDayEnd, algiersDayStart } from '../../../core/time/algiers';
import { assertUuid } from '../../admin-core/admin.util';
import { shippedCohort } from '../../analytics/day-metrics';
import { boShopsOrdersStats } from './bo-shops-orders.stats';
import { literal } from '../bo-search';

/** The only columns of `Order` the platform reads here — no `clientName`, `clientPhone`, `address`, `notes`. */
const ORDER_SELECT = {
  id: true,
  number: true,
  orderedAt: true,
  status: true,
  total: true,
  source: true,
  wilayaId: true,
  channel: { select: { id: true, name: true, platform: true } },
  shipments: { select: { provider: true }, orderBy: { createdAt: 'desc' }, take: 1 },
} satisfies Prisma.OrderSelect;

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
      page: o.channel ? { id: o.channel.id, name: o.channel.name, platform: o.channel.platform } : null,
    }));
    return { ...page(data, total, q), meta: { stats } };
  }
}
