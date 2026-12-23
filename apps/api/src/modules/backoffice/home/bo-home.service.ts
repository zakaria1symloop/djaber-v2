// New back office — Accueil (docs/specs/15-back-office-v3.md §5.1; Figma BO-01 `1131:45318`, BO-01b `1164:48923`).
// One call gives what waits for a decision today (counters + the oldest lines of each kind) and the platform in four
// figures; a second one searches shops, accounts, pages, tickets and invoices. Reads only; never a customer's name or phone.
import { Injectable } from '@nestjs/common';
import {
  BO_HOME_PLATFORM_DAYS,
  BO_HOME_SEARCH_PER_GROUP,
  BO_HOME_TODO_PER_KIND,
  BO_HOME_TRIAL_DAYS,
  type BoHomeDto,
  type BoHomeSearchDto,
  type BoHomeTodoDto,
} from '@djaber/shared';
import { prisma, TenantContext, type Prisma } from '@djaber/db';
import { adminLocale } from '../../admin-core/admin.util';
import { invoicesToRecord } from '../../admin-core/billing-admin.service';

const DAY = 86_400_000;
const ws = { select: { id: true, name: true } } as const;
const live = { deletedAt: null } as const;
/** A name stored per language (`Plan.name`), in the language the administrator reads; French when that one is empty. */
const localName = (v: unknown, locale: 'fr' | 'ar' | 'en'): string | null => {
  if (typeof v === 'string') return v || null;
  const l = (v ?? {}) as Partial<Record<'fr' | 'ar' | 'en', unknown>>;
  const pick = l[locale] || l.fr;
  return typeof pick === 'string' && pick ? pick : null;
};
const snapshotName = (snapshot: unknown): string | null => {
  const name = (snapshot as { name?: unknown } | null)?.name;
  return typeof name === 'string' && name.trim() ? name.trim().slice(0, 120) : null;
};

/** « À traiter »: what is late first, then what has waited longest. */
export const sortTodo = (rows: BoHomeTodoDto[]): BoHomeTodoDto[] => [...rows].sort((a, b) => (a.late === b.late ? a.since.localeCompare(b.since) : a.late ? -1 : 1));

@Injectable()
export class BoHomeService {
  home(now = new Date()): Promise<BoHomeDto> {
    const locale = adminLocale();
    return TenantContext.runSystem(async () => {
      const trialUntil = new Date(now.getTime() + BO_HOME_TRIAL_DAYS * DAY);
      const since = new Date(now.getTime() - BO_HOME_PLATFORM_DAYS * DAY);
      const take = BO_HOME_TODO_PER_KIND;
      const where = {
        ticket: { status: 'open', OR: [{ workspaceId: null }, { workspace: live }] } satisfies Prisma.SupportTicketWhereInput,
        payment: { AND: [invoicesToRecord(), { workspace: live }] } satisfies Prisma.InvoiceWhereInput,
        product: { status: 'pending', workspace: live } satisfies Prisma.ModerationItemWhereInput,
        appeal: { decision: null, workspace: live } satisfies Prisma.ModerationAppealWhereInput,
        report: { status: { in: ['open', 'reviewing'] } } satisfies Prisma.ReportWhereInput,
        trial: { status: 'trial', trialEndsAt: { gte: now, lt: trialUntil }, workspace: live } satisfies Prisma.SubscriptionWhereInput,
        channel: { status: 'needs_reconnect', workspace: live } satisfies Prisma.ChannelWhereInput,
      };
      const [nTicket, nLate, nPayment, nProduct, nAppeal, nReport, nTrial, nChannel, tickets, invoices, items, appeals, reports, trials, channels, activeShops, newShops, paid, aiReplies] = await Promise.all([
        prisma.supportTicket.count({ where: where.ticket }),
        prisma.supportTicket.count({ where: { ...where.ticket, slaDueAt: { lt: now } } }),
        prisma.invoice.count({ where: where.payment }),
        prisma.moderationItem.count({ where: where.product }),
        prisma.moderationAppeal.count({ where: where.appeal }),
        prisma.report.count({ where: where.report }),
        prisma.subscription.count({ where: where.trial }),
        prisma.channel.count({ where: where.channel }),
        prisma.supportTicket.findMany({ where: where.ticket, orderBy: { slaDueAt: 'asc' }, take, select: { id: true, number: true, subject: true, createdAt: true, slaDueAt: true, workspace: ws } }),
        // the most overdue first: with more waiting than the list shows, a late payment is never left out for an older one that is not due
        prisma.invoice.findMany({ where: where.payment, orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }], take, select: { id: true, number: true, amount: true, method: true, dueAt: true, createdAt: true, workspace: ws } }),
        prisma.moderationItem.findMany({ where: where.product, orderBy: { slaDueAt: 'asc' }, take, select: { id: true, snapshot: true, submittedAt: true, slaDueAt: true, type: true, workspace: ws, product: { select: { name: true } }, agent: { select: { name: true } } } }),
        prisma.moderationAppeal.findMany({ where: where.appeal, orderBy: { deadlineAt: 'asc' }, take, select: { id: true, submittedAt: true, deadlineAt: true, workspace: ws, item: { select: { snapshot: true, reasonTemplateKey: true, product: { select: { name: true } }, agent: { select: { name: true } } } } } }),
        prisma.report.findMany({ where: where.report, orderBy: { createdAt: 'asc' }, take, select: { id: true, type: true, reason: true, createdAt: true, workspace: ws, targetWorkspace: ws } }),
        prisma.subscription.findMany({ where: where.trial, orderBy: { trialEndsAt: 'asc' }, take, select: { trialEndsAt: true, workspace: ws, plan: { select: { slug: true, name: true } } } }),
        prisma.channel.findMany({ where: where.channel, orderBy: { updatedAt: 'asc' }, take, select: { id: true, name: true, platform: true, updatedAt: true, workspace: ws } }),
        prisma.workspace.count({ where: { ...live, status: 'active' } }),
        prisma.workspace.count({ where: { ...live, createdAt: { gte: since } } }),
        prisma.billingPayment.aggregate({ where: { status: 'paid', paidAt: { gte: since } }, _sum: { amount: true } }),
        prisma.aiRun.count({ where: { kind: 'reply', status: { not: 'error' }, startedAt: { gte: since } } }),
      ]);
      const row = (r: Pick<BoHomeTodoDto, 'kind' | 'id' | 'workspace' | 'since'> & Partial<BoHomeTodoDto>): BoHomeTodoDto => ({ late: false, ref: null, label: null, amount: null, code: null, detail: null, ...r });
      const todo: BoHomeTodoDto[] = [
        ...tickets.map((t) => row({ kind: 'ticket', id: t.id, workspace: t.workspace, since: t.createdAt.toISOString(), late: t.slaDueAt < now, ref: t.number, label: t.subject })),
        ...invoices.map((i) => row({ kind: 'payment', id: i.id, workspace: i.workspace, since: i.createdAt.toISOString(), late: !!i.dueAt && i.dueAt < now, ref: i.number, amount: i.amount, code: i.method })),
        ...items.map((m) => row({ kind: 'product', id: m.id, workspace: m.workspace, since: m.submittedAt.toISOString(), late: m.slaDueAt < now, label: m.product?.name ?? m.agent?.name ?? snapshotName(m.snapshot), code: m.type })),
        ...appeals.map((a) => row({ kind: 'appeal', id: a.id, workspace: a.workspace, since: a.submittedAt.toISOString(), late: a.deadlineAt < now, label: a.item.product?.name ?? a.item.agent?.name ?? snapshotName(a.item.snapshot), code: a.item.reasonTemplateKey })),
        ...reports.map((r) => row({ kind: 'report', id: r.id, workspace: r.targetWorkspace ?? r.workspace, since: r.createdAt.toISOString(), code: r.reason, detail: r.type })),
        ...trials.map((s) => row({ kind: 'trial', id: s.workspace.id, workspace: s.workspace, since: s.trialEndsAt!.toISOString(), code: s.plan.slug, detail: localName(s.plan.name, locale) })),
        ...channels.map((c) => row({ kind: 'channel', id: c.id, workspace: c.workspace, since: c.updatedAt.toISOString(), label: c.name, code: c.platform })),
      ];
      return {
        counters: { ticket: nTicket, ticketsLate: nLate, payment: nPayment, product: nProduct, appeal: nAppeal, report: nReport, trial: nTrial, channel: nChannel },
        todo: sortTodo(todo),
        platform: { days: BO_HOME_PLATFORM_DAYS, activeShops, newShops, revenue: paid._sum.amount ?? 0, aiReplies },
      };
    });
  }

  /** Shops, merchant accounts, pages, tickets and invoices whose name, e-mail or number contains `q`. */
  search(q: string): Promise<BoHomeSearchDto> {
    const locale = adminLocale();
    return TenantContext.runSystem(async () => {
      // `%` and `_` are searched as written: Prisma passes them to LIKE as jokers unless they are escaped
      const s = q.trim().replace(/[\\%_]/g, '\\$&');
      const has = { contains: s, mode: 'insensitive' } as const;
      const take = BO_HOME_SEARCH_PER_GROUP;
      const [shops, accounts, pages, tickets, invoices] = await Promise.all([
        prisma.workspace.findMany({
          where: { ...live, OR: [{ name: has }, { slug: has }] },
          orderBy: { name: 'asc' },
          take,
          select: { id: true, name: true, status: true, subscriptions: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true, plan: { select: { name: true } } } } },
        }),
        prisma.user.findMany({
          where: { deletedAt: null, platformRole: 'none', OR: [{ email: has }, { firstName: has }, { lastName: has }] },
          orderBy: { firstName: 'asc' },
          take,
          select: { id: true, firstName: true, lastName: true, email: true, status: true, memberships: { where: { workspace: live }, orderBy: { createdAt: 'asc' }, take: 1, select: { role: true, workspace: ws } } },
        }),
        prisma.channel.findMany({ where: { workspace: live, status: { not: 'disconnected' }, name: has }, orderBy: { name: 'asc' }, take, select: { id: true, name: true, platform: true, status: true, workspace: ws } }),
        prisma.supportTicket.findMany({ where: { OR: [{ number: has }, { subject: has }] }, orderBy: { createdAt: 'desc' }, take, select: { id: true, number: true, subject: true, status: true, workspace: ws } }),
        prisma.invoice.findMany({ where: { workspace: live, number: has }, orderBy: { createdAt: 'desc' }, take, select: { id: true, number: true, amount: true, status: true, workspace: ws } }),
      ]);
      return {
        shops: shops.map((w) => ({ id: w.id, name: w.name, status: w.status, planName: localName(w.subscriptions[0]?.plan.name, locale), subscriptionStatus: w.subscriptions[0]?.status ?? null })),
        accounts: accounts.map((u) => ({
          id: u.id,
          name: `${u.firstName} ${u.lastName}`.trim() || u.email,
          email: u.email,
          blocked: u.status === 'blocked',
          shop: u.memberships[0] ? { ...u.memberships[0].workspace, role: u.memberships[0].role } : null,
        })),
        pages,
        tickets,
        invoices,
      };
    });
  }
}
