// 06 §12 / 04 §22 — public parcel tracking (`/s/[code]`, QR of the labels): the mapped status timeline only — no
// customer name, phone or address, no amount (only the shop name, the order number, the courier and the tracking
// number). "Signaler ce vendeur": a `Report { type: merchant, reporterKind: end_customer }` (3 / h / IP ⇒ 429
// ABUSE_REPORT_RATE_LIMITED); moderators handle it in M10.
import { Injectable } from '@nestjs/common';
import { isAppLocale, parcelStatusKey, type PublicTrackingReportInput, type ShipmentStatusName, type TrackingPublicView } from '@djaber/shared';
import { prisma, TenantContext, type Tx } from '@djaber/db';
import { ConfigService } from '../../core/config/config.service';
import { AppException, notFound } from '../../core/errors/app.exception';
import { I18nService } from '../../core/i18n/i18n.service';
import { MailOutbox } from '../../core/mail/mail.outbox';
import { OutboxService } from '../../core/outbox/outbox.service';
import { RedisService } from '../../core/redis/redis.provider';
import { PROVIDER_NAMES, type CourierProvider } from './adapters/courier-adapter';
import { AdminNotifier } from '../notifications/admin-notifier.service';

const REPORT_LIMIT = 3;
const REPORT_WINDOW_S = 3600;

@Injectable()
export class PublicTrackingService {
  constructor(
    private readonly i18n: I18nService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
    private readonly outbox: OutboxService,
    private readonly mail: MailOutbox,
    private readonly admins: AdminNotifier,
  ) {}

  private async byToken(token: string) {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(token)) throw notFound();
    const s = await TenantContext.runSystem(() =>
      prisma.shipment.findUnique({
        where: { publicTrackingToken: token },
        include: {
          events: { where: { mappedStatus: { not: null } }, orderBy: [{ at: 'desc' }, { createdAt: 'desc' }], take: 50 },
          courierAccount: { select: { displayName: true } },
          order: { select: { number: true, isStopdesk: true, wilaya: { select: { nameFr: true, nameAr: true } } } },
          workspace: { select: { id: true, name: true, status: true } },
        },
      }),
    );
    if (!s || s.workspace.status === 'deletion_scheduled') throw notFound();
    return s;
  }

  /** `GET /track/:publicToken`. */
  async view(token: string, locale: string): Promise<TrackingPublicView> {
    const s = await this.byToken(token);
    // journey J08v-1: the shared parcel label — a sent self-delivery reads « ENVOYÉE » as on the merchant's screens
    const label = (st: string) => this.i18n.t(locale, parcelStatusKey(st, s.provider));
    // consecutive identical statuses collapse into the latest one
    const events: TrackingPublicView['events'] = [];
    for (const e of s.events) {
      const st = e.mappedStatus as ShipmentStatusName;
      if (events.length && events[events.length - 1]!.status === st) continue;
      events.push({ at: e.at.toISOString(), status: st, label: label(st), location: e.location });
    }
    // full-test 15/11 PUBLIC-06: a parcel whose status was set without a history line (older self-delivered returns)
    // still shows the step that brought it there
    if (!events.length && s.status !== 'pending') events.push({ at: (s.lastEventAt ?? s.updatedAt).toISOString(), status: s.status as ShipmentStatusName, label: label(s.status), location: null });
    const web = this.config.get('PUBLIC_WEB_URL').replace(/\/$/, '');
    return {
      orderNumber: s.order.number,
      shopName: s.workspace.name,
      status: s.status,
      statusLabel: label(s.status),
      events,
      // PUBLIC-06: « Livraison propre » is a text of the page language (courier brands stay as they are)
      courier: s.courierAccount?.displayName ?? (s.provider === 'manual' ? this.i18n.t(locale, 'couriers.provider.manual') : (PROVIDER_NAMES[s.provider as CourierProvider] ?? s.provider)),
      trackingNumber: s.trackingNumber,
      wilayaName: s.order.wilaya ? (locale === 'ar' ? s.order.wilaya.nameAr : s.order.wilaya.nameFr) : null,
      isStopdesk: s.order.isStopdesk,
      selfDelivery: s.provider === 'manual',
      updatedAt: (s.lastEventAt ?? s.updatedAt).toISOString(),
      reportUrl: `${web}/s/${token}#report`,
    };
  }

  /** `POST /track/:publicToken/report` — "Signaler ce vendeur" (public). */
  async report(token: string, input: PublicTrackingReportInput, ip: string, locale = 'fr') {
    const key = `rl:track-report:${ip}`;
    const n = await this.redis.client.incr(key);
    if (n === 1) await this.redis.client.expire(key, REPORT_WINDOW_S);
    if (n > REPORT_LIMIT) throw new AppException('ABUSE_REPORT_RATE_LIMITED');
    const s = await this.byToken(token);
    const r = await TenantContext.runSystem(() =>
      prisma.$transaction(async (db) => {
        const tx = db as Tx;
        const row = await tx.report.create({
          data: { type: 'merchant', reporterKind: 'end_customer', reporterEmail: input.email ?? null, targetWorkspaceId: s.workspace.id, reason: input.reason, details: input.details ?? null, excerpt: { orderNumber: s.order.number, trackingNumber: s.trackingNumber, source: 'public_tracking', locale } }, // `locale`: language of the customer's e-mails
          select: { id: true, status: true },
        });
        // 04 §13: acknowledged at once by e-mail when the customer left one; ADM-11 queue counter (M10)
        if (input.email) await this.mail.send({ to: input.email, template: 'reports/acknowledged', locale: isAppLocale(locale) ? locale : 'fr', key: `reports-ack:${row.id}` }, tx);
        const open = await tx.report.count({ where: { status: { in: ['open', 'reviewing'] } } });
        await this.outbox.ws(tx, 'admin:platform', 'reports.queue', { open }, `reports.queue:${row.id}`);
        await this.admins.notify(tx, { kind: 'report_opened', key: `report_opened:${row.id}`, params: { reason: input.reason, from: s.workspace.name }, ids: { workspaceId: s.workspace.id, reportId: row.id } });
        return row;
      }),
    );
    return r;
  }
}
