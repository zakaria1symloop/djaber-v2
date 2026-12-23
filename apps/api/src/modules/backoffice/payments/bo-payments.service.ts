// « Paiements » of the new back office (docs/specs/15-back-office-v3.md §5.5, BO-06 to BO-06e): the figures above the
// tabs. The lists themselves are the existing `admin/subscriptions`, `admin/invoices`, `admin/credit-packs/purchases` and
// `admin/promo-codes` routes (`AdminBillingCatalogService`); this service only counts and sums, platform-wide.
import { Injectable } from '@nestjs/common';
import type { BoPaymentsSummaryDto } from '@djaber/shared';
import { prisma } from '@djaber/db';
import { invoicesToRecord } from '../../admin-core/billing-admin.service';
import { CURRENT_STATUSES } from '../../billing/billing.util';
import { algiersPeriods, leftToReceive, promoUsable } from './bo-payments.util';

@Injectable()
export class BoPaymentsService {
  /** `GET /admin/bo/payments/summary` — a dozen counts and sums on indexed columns; no row of a shop or of a person leaves. */
  async summary(now = new Date()): Promise<BoPaymentsSummaryDto> {
    const { year, monthStart, yearStart } = algiersPeriods(now);
    const waiting = invoicesToRecord();
    const [subscriptions, collected, yearCount, unpaid, unpaidPaid, toRecord, toRecordPaid, purchases, promos, redemptionsThisMonth] = await Promise.all([
      // the paid or trial subscriptions that run now — the rows « Abonnements » lists without a filter
      prisma.subscription.count({ where: { status: { in: [...CURRENT_STATUSES] }, NOT: { plan: { slug: 'free' } } } }),
      prisma.billingPayment.aggregate({ where: { status: 'paid', paidAt: { gte: monthStart, lte: now } }, _sum: { amount: true } }),
      prisma.invoice.count({ where: { createdAt: { gte: yearStart } } }),
      prisma.invoice.aggregate({ where: { status: 'unpaid' }, _count: { _all: true }, _sum: { amount: true } }),
      prisma.billingPayment.aggregate({ where: { status: 'paid', invoice: { status: 'unpaid' } }, _sum: { amount: true } }),
      prisma.invoice.aggregate({ where: waiting, _count: { _all: true }, _sum: { amount: true } }),
      prisma.billingPayment.aggregate({ where: { status: 'paid', invoice: waiting }, _sum: { amount: true } }),
      prisma.creditPackPurchase.groupBy({ by: ['creditPackId', 'channel'], where: { status: 'credited', createdAt: { gte: monthStart } }, _count: { _all: true }, _sum: { amount: true } }),
      prisma.promoCode.findMany({ select: { isActive: true, validTo: true, maxUses: true, _count: { select: { redemptions: true } } } }),
      prisma.promoRedemption.count({ where: { redeemedAt: { gte: monthStart } } }),
    ]);
    const packIds = [...new Set(purchases.map((p) => p.creditPackId))];
    const packs = packIds.length ? await prisma.creditPack.findMany({ where: { id: { in: packIds } }, select: { id: true, credits: true } }) : [];
    const creditsOf = new Map(packs.map((p) => [p.id, p.credits]));
    const byChannel = { web: 0, google_play: 0, app_store: 0 };
    let monthCount = 0;
    let monthAmount = 0;
    let creditsSold = 0;
    for (const p of purchases) {
      byChannel[p.channel] += p._count._all;
      monthCount += p._count._all;
      monthAmount += p._sum.amount ?? 0;
      creditsSold += p._count._all * (creditsOf.get(p.creditPackId) ?? 0);
    }
    return {
      counts: { subscriptions, toRecord: toRecord._count._all, promoCodes: promos.length },
      collectedThisMonth: collected._sum.amount ?? 0,
      invoices: { year, yearCount, unpaidCount: unpaid._count._all, toReceive: leftToReceive(unpaid._sum.amount, unpaidPaid._sum.amount) },
      toRecord: { count: toRecord._count._all, amount: leftToReceive(toRecord._sum.amount, toRecordPaid._sum.amount) },
      packPurchases: { monthCount, monthAmount, creditsSold, byChannel },
      promoCodes: { total: promos.length, active: promos.filter((p) => promoUsable({ isActive: p.isActive, validTo: p.validTo, maxUses: p.maxUses, uses: p._count.redemptions }, now)).length, redemptionsThisMonth },
    };
  }
}
