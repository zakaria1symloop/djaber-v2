// « Réseaux sociaux » of the new back office (docs/specs/15-back-office-v3.md §5.7, BO-10 / BO-10b / BO-10c): every
// connected Facebook page and Instagram account of every shop with its figures, the record of one page, the tiles of the
// screen and the state of the link with Meta. Reads only, in the platform (bypass) tenant scope. « Libérer la page » stays
// `POST /admin/channels/:id/release` (`AdminWorkspacesService`).
//
// Nothing of a customer leaves this service: the figures are counts over `Message`, `Order`, `InboundEvent`; no name, no
// phone, no text of a message, no payload of a webhook.
import { Injectable } from '@nestjs/common';
import type { BoSocialMetaDto, BoSocialPageDto, BoSocialPageQuery, BoSocialPageRowDto, BoSocialPagesMeta, BoSocialPagesQuery, BoSocialSummaryDto } from '@djaber/shared';
import { Prisma, prisma, TenantContext } from '@djaber/db';
import { ConfigService } from '../../../core/config/config.service';
import { AppException, notFound } from '../../../core/errors/app.exception';
import { page, toSkipTake, type Page } from '../../../core/http/pagination';
import { algiersDay, algiersDayEnd, algiersDayStart } from '../../../core/time/algiers';
import { assertUuid, freePlanName, iso, pickLocal } from '../../admin-core/admin.util';
import { CURRENT_STATUSES } from '../../billing/billing.util';
import { deliveryKind, groupErrors, hourBuckets, isReleased, likePattern, pageFigures, pageSort, periodSince, publicExternalId } from './bo-social.rules';

const DAY_MS = 86_400_000;
const sys = <T>(fn: () => Promise<T>) => TenantContext.runSystem(fn);

/** `"Channel" c` with its shop and the agent that answers on it (`AgentChannel.channelId` is unique: one row per page). */
const FROM = Prisma.sql`
  FROM "Channel" c
  JOIN "Workspace" w ON w.id = c."workspaceId"
  LEFT JOIN "AgentChannel" ac ON ac."channelId" = c.id
  LEFT JOIN "Agent" a ON a.id = ac."agentId" AND a."deletedAt" IS NULL`;
/** A shop that still exists (a purged shop keeps only its billing rows). */
const LIVE_SHOP = Prisma.sql`w."deletedAt" IS NULL AND w."status"::text <> 'purged'`;
/** Slug of the plan the shop is on now (`free` without a running subscription). */
const PLAN_SLUG = Prisma.sql`coalesce((SELECT p."slug" FROM "Subscription" s JOIN "Plan" p ON p.id = s."planId" WHERE s."workspaceId" = c."workspaceId" AND s."status" IN ('trial', 'active', 'dunning') ORDER BY s."createdAt" DESC LIMIT 1), 'free')`;
/** Id of that plan; a shop without a running subscription is on the free plan. */
const PLAN_ID = Prisma.sql`coalesce((SELECT s."planId" FROM "Subscription" s WHERE s."workspaceId" = c."workspaceId" AND s."status" IN ('trial', 'active', 'dunning') ORDER BY s."createdAt" DESC LIMIT 1), (SELECT fp.id FROM "Plan" fp WHERE fp."slug" = 'free'))`;
const LAST_MESSAGE = Prisma.sql`(SELECT max(cv."lastMessageAt") FROM "Conversation" cv WHERE cv."channelId" = c.id)`;
/** « Answered by the AI »: the next message really sent on the conversation after the customer's one was written by the AI agent. */
const AI_ANSWERED = Prisma.sql`(SELECT x."author" FROM "Message" x WHERE x."conversationId" = m."conversationId" AND x."direction" = 'out' AND x."deliveryStatus" = 'sent' AND x."sentAt" > m."sentAt" ORDER BY x."sentAt" ASC LIMIT 1) = 'ai'`;
/**
 * Customers' messages of the period on one page and those the AI answered. `Conversation.lastMessageAt` (kept by every
 * inbound and outbound message) leaves the conversations without a recent message out before `Message` is read by its
 * `(conversationId, sentAt)` index.
 */
const messageStats = (since: Date) => Prisma.sql`
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS received, (count(*) FILTER (WHERE ${AI_ANSWERED}))::int AS answered
    FROM "Conversation" cv JOIN "Message" m ON m."conversationId" = cv.id
    WHERE cv."channelId" = c.id AND cv."lastMessageAt" >= ${since} AND m."sentAt" >= ${since} AND m."direction" = 'in' AND m."author" = 'customer'
  ) st ON true`;
const ordersCount = (since: Date) => Prisma.sql`(SELECT count(*)::int FROM "Order" o WHERE o."workspaceId" = c."workspaceId" AND o."channelId" = c.id AND o."createdAt" >= ${since})`;

type FigureRow = { id: string; received: number; answered: number; orders: number; lastMessageAt: Date | null };

@Injectable()
export class BoSocialService {
  constructor(private readonly config: ConfigService) {}

  // --- list --------------------------------------------------------------------------------------------------------------------
  private conditions(q: BoSocialPagesQuery): Prisma.Sql[] {
    const conds: Prisma.Sql[] = [LIVE_SHOP];
    // without a state filter the screen lists what is connected: a disconnected (or released) page is asked for by its state
    if (q.status?.length) conds.push(Prisma.sql`c."status"::text IN (${Prisma.join(q.status)})`);
    else conds.push(Prisma.sql`c."status"::text <> 'disconnected'`);
    if (q.platform?.length) conds.push(Prisma.sql`c."platform"::text IN (${Prisma.join(q.platform)})`);
    if (q.workspaceId) conds.push(Prisma.sql`c."workspaceId" = ${q.workspaceId}::uuid`);
    if (q.ownerId) conds.push(Prisma.sql`EXISTS (SELECT 1 FROM "User" o WHERE o."ownedWorkspaceId" = w.id AND o.id = ${q.ownerId}::uuid)`);
    if (q.planSlug?.length) conds.push(Prisma.sql`${PLAN_SLUG} IN (${Prisma.join(q.planSlug)})`);
    if (q.planId?.length) conds.push(Prisma.sql`${PLAN_ID} = ANY(${q.planId}::uuid[])`);
    if (q.agent === 'with') conds.push(Prisma.sql`a.id IS NOT NULL`);
    if (q.agent === 'without') conds.push(Prisma.sql`a.id IS NULL`);
    if (q.agent === 'paused') conds.push(Prisma.sql`a.id IS NOT NULL AND (a."isActive" = false OR a."status"::text <> 'active')`);
    if (q.agentId) conds.push(Prisma.sql`a.id = ${q.agentId}::uuid`);
    if (q.lastMessageFrom) conds.push(Prisma.sql`${LAST_MESSAGE} >= ${algiersDayStart(q.lastMessageFrom)}`);
    if (q.lastMessageTo) conds.push(Prisma.sql`${LAST_MESSAGE} < ${algiersDayEnd(q.lastMessageTo)}`);
    if (q.q) conds.push(Prisma.sql`(c."name" ILIKE ${likePattern(q.q)} OR w."name" ILIKE ${likePattern(q.q)} OR c."externalId" LIKE ${likePattern(q.q, 'prefix')})`);
    return conds;
  }

  /** `GET /admin/bo/social/pages` — one page of the list, in the order asked; the figures are counted for its rows only. */
  async pages(q: BoSocialPagesQuery, now = new Date()): Promise<Page<BoSocialPageRowDto> & { meta: BoSocialPagesMeta }> {
    if (q.lastMessageFrom && q.lastMessageTo && q.lastMessageTo < q.lastMessageFrom) throw new AppException('VALIDATION_ERROR', {}, { lastMessageTo: 'validation.range' });
    const since = periodSince(q.period, now);
    const where = Prisma.join(this.conditions(q), ' AND ');
    const { key, desc } = pageSort(q.sort);
    const byFigure = key === 'messages' || key === 'aiRate';
    const order: Record<typeof key, Prisma.Sql> = {
      lastMessageAt: LAST_MESSAGE,
      name: Prisma.sql`lower(c."name")`,
      platform: Prisma.sql`c."platform"::text`,
      workspace: Prisma.sql`lower(w."name")`,
      agent: Prisma.sql`lower(a."name")`,
      status: Prisma.sql`c."status"::text`,
      messages: Prisma.sql`st.received`,
      aiRate: Prisma.sql`CASE WHEN st.received > 0 THEN st.answered::float / st.received END`,
      orders: ordersCount(since),
      connectedAt: Prisma.sql`c."createdAt"`,
    };
    const { skip, take } = toSkipTake(q);
    const [count, ids] = await sys(() =>
      Promise.all([
        prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n ${FROM} WHERE ${where}`,
        prisma.$queryRaw<{ id: string }[]>`
          SELECT c.id ${FROM} ${byFigure ? messageStats(since) : Prisma.empty}
          WHERE ${where}
          ORDER BY ${order[key]} ${desc ? Prisma.sql`DESC` : Prisma.sql`ASC`} NULLS LAST, c.id DESC
          LIMIT ${take} OFFSET ${skip}`,
      ]),
    );
    const rows = await this.rows(ids.map((r) => r.id), since);
    return { ...page(rows, Number(count[0]?.n ?? 0), q), meta: { period: q.period } };
  }

  /** Row DTOs in the given order: the pages, the plan of their shops, and one grouped read of the figures. */
  private async rows(ids: string[], since: Date): Promise<BoSocialPageRowDto[]> {
    if (!ids.length) return [];
    const idSql = Prisma.join(ids.map((i) => Prisma.sql`${i}::uuid`));
    return sys(async () => {
      const channels = await prisma.channel.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          name: true,
          platform: true,
          externalId: true,
          avatarUrl: true,
          status: true,
          pausedReason: true,
          createdAt: true,
          workspace: { select: { id: true, name: true, logoUrl: true, status: true } },
          agentChannels: { select: { agent: { select: { id: true, name: true, status: true, isActive: true, deletedAt: true } } } },
        },
      });
      const wsIds = [...new Set(channels.map((c) => c.workspace.id))];
      const [subs, figures] = await Promise.all([
        prisma.subscription.findMany({ where: { workspaceId: { in: wsIds }, status: { in: [...CURRENT_STATUSES] } }, select: { workspaceId: true, plan: { select: { slug: true, name: true } } }, orderBy: { createdAt: 'desc' } }),
        prisma.$queryRaw<FigureRow[]>`
          SELECT c.id, st.received, st.answered, ${ordersCount(since)} AS orders, ${LAST_MESSAGE} AS "lastMessageAt"
          FROM "Channel" c ${messageStats(since)}
          WHERE c.id IN (${idSql})`,
      ]);
      const free = freePlanName();
      const byId = new Map(channels.map((c) => [c.id, c]));
      const figureOf = new Map(figures.map((f) => [f.id, f]));
      return ids.flatMap((id) => {
        const c = byId.get(id);
        if (!c) return [];
        const sub = subs.find((s) => s.workspaceId === c.workspace.id);
        const agent = c.agentChannels.map((x) => x.agent).find((x) => !x.deletedAt) ?? null;
        const f = figureOf.get(id);
        return [
          {
            id: c.id,
            name: c.name,
            platform: c.platform,
            externalId: publicExternalId(c.externalId),
            avatarUrl: c.avatarUrl ?? null,
            status: c.status,
            pausedReason: c.pausedReason,
            released: isReleased(c.externalId),
            connectedAt: c.createdAt.toISOString(),
            workspace: { id: c.workspace.id, name: c.workspace.name, logoUrl: c.workspace.logoUrl ?? null, status: c.workspace.status, plan: sub ? { slug: sub.plan.slug, name: pickLocal(sub.plan.name) } : { slug: 'free', name: free } },
            agent: agent ? { id: agent.id, name: agent.name, status: agent.status, isActive: agent.isActive } : null,
            figures: pageFigures(f),
            lastMessageAt: iso(f?.lastMessageAt ?? null),
          },
        ];
      });
    });
  }

  // --- record of one page --------------------------------------------------------------------------------------------------------
  /** `GET /admin/bo/social/pages/:id` — the record of one page (a page of a purged shop does not exist any more: 404). */
  async record(id: string, q: BoSocialPageQuery, now = new Date()): Promise<BoSocialPageDto> {
    assertUuid(id);
    const since = periodSince(q.period, now);
    const live = await sys(() => prisma.channel.findFirst({ where: { id, workspace: { deletedAt: null, status: { not: 'purged' } } }, select: { id: true } }));
    if (!live) throw notFound();
    const [row] = await this.rows([id], since);
    if (!row) throw notFound();
    return sys(async () => {
      const [c, children, sends, lastError, lastInbound, history] = await Promise.all([
        prisma.channel.findUniqueOrThrow({ where: { id }, select: { tokenExpiresAt: true, lastTokenCheckAt: true, webhookSubscribed: true, lastSyncAt: true, grantedScopes: true, parent: { select: { id: true, name: true } } } }),
        prisma.channel.findMany({ where: { parentChannelId: id }, select: { id: true, name: true, status: true }, orderBy: { createdAt: 'asc' } }),
        prisma.$queryRaw<{ sent: number; failed: number; skipped: number }[]>`
          SELECT (count(*) FILTER (WHERE m."deliveryStatus" = 'sent'))::int AS sent,
                 (count(*) FILTER (WHERE m."deliveryStatus" = 'failed'))::int AS failed,
                 (count(*) FILTER (WHERE m."deliveryStatus" = 'skipped_window'))::int AS skipped
          FROM "Conversation" cv JOIN "Message" m ON m."conversationId" = cv.id
          WHERE cv."channelId" = ${id}::uuid AND cv."lastMessageAt" >= ${since} AND m."sentAt" >= ${since} AND m."direction" = 'out'`,
        prisma.$queryRaw<{ error: string; at: Date }[]>`
          SELECT m."error", m."sentAt" AS at
          FROM "Conversation" cv JOIN "Message" m ON m."conversationId" = cv.id
          WHERE cv."channelId" = ${id}::uuid AND cv."lastMessageAt" >= ${since} AND m."sentAt" >= ${since} AND m."direction" = 'out' AND m."deliveryStatus" = 'failed' AND m."error" IS NOT NULL
          ORDER BY m."sentAt" DESC LIMIT 1`,
        prisma.conversation.aggregate({ where: { channelId: id }, _max: { lastCustomerMessageAt: true } }),
        prisma.channelEvent.findMany({ where: { channelId: id }, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: 30, select: { id: true, kind: true, at: true, actorType: true, actor: { select: { firstName: true, lastName: true } } } }),
      ]);
      return {
        ...row,
        period: q.period,
        connection: {
          tokenExpiresAt: iso(c.tokenExpiresAt),
          tokenExpired: !!c.tokenExpiresAt && c.tokenExpiresAt.getTime() <= now.getTime(),
          lastTokenCheckAt: iso(c.lastTokenCheckAt),
          webhookSubscribed: c.webhookSubscribed,
          lastSyncAt: iso(c.lastSyncAt),
          lastInboundAt: iso(lastInbound._max.lastCustomerMessageAt),
        },
        grantedScopes: c.grantedScopes,
        parent: c.parent,
        children,
        sends: { sent: Number(sends[0]?.sent ?? 0), failed: Number(sends[0]?.failed ?? 0), skippedWindow: Number(sends[0]?.skipped ?? 0) },
        // the stored error is a code (`OutboundSendService`), shortened in case a provider text ever lands there
        lastError: lastError[0] ? { code: lastError[0].error.slice(0, 80), at: lastError[0].at.toISOString() } : null,
        history: history.map((h) => ({ id: h.id, kind: h.kind, at: h.at.toISOString(), actorType: h.actorType, actorName: h.actor ? `${h.actor.firstName} ${h.actor.lastName}`.trim() || null : null })),
      };
    });
  }

  // --- tiles and tab counters ------------------------------------------------------------------------------------------------------
  /** `GET /admin/bo/social/summary` — two reads: the pages by network and state, the customers' messages of the last 24 h. */
  async summary(now = new Date()): Promise<BoSocialSummaryDto> {
    const since = new Date(now.getTime() - DAY_MS);
    const [pages, messages] = await sys(() =>
      Promise.all([
        prisma.$queryRaw<{ total: number; facebook: number; instagram: number; shops: number; needsReconnect: number; pendingReview: number }[]>`
          SELECT count(*)::int AS total,
                 (count(*) FILTER (WHERE c."platform" = 'facebook'))::int AS facebook,
                 (count(*) FILTER (WHERE c."platform" = 'instagram'))::int AS instagram,
                 count(DISTINCT c."workspaceId")::int AS shops,
                 (count(*) FILTER (WHERE c."status" = 'needs_reconnect'))::int AS "needsReconnect",
                 (count(*) FILTER (WHERE c."status" = 'pending_review'))::int AS "pendingReview"
          FROM "Channel" c JOIN "Workspace" w ON w.id = c."workspaceId"
          WHERE ${LIVE_SHOP} AND c."status"::text <> 'disconnected'`,
        prisma.$queryRaw<{ received: number; answered: number }[]>`
          SELECT count(*)::int AS received, (count(*) FILTER (WHERE ${AI_ANSWERED}))::int AS answered
          FROM "Conversation" cv JOIN "Message" m ON m."conversationId" = cv.id
          WHERE cv."lastMessageAt" >= ${since} AND m."sentAt" >= ${since} AND m."direction" = 'in' AND m."author" = 'customer'`,
      ]),
    );
    const p = pages[0];
    const f = pageFigures(messages[0]);
    return {
      pages: { total: Number(p?.total ?? 0), facebook: Number(p?.facebook ?? 0), instagram: Number(p?.instagram ?? 0), shops: Number(p?.shops ?? 0), needsReconnect: Number(p?.needsReconnect ?? 0), pendingReview: Number(p?.pendingReview ?? 0) },
      last24h: { received: f.received, aiAnswered: f.aiAnswered },
    };
  }

  // --- link with Meta ----------------------------------------------------------------------------------------------------------------
  /** `GET /admin/bo/social/meta` — the state of the link with Meta from the platform's own tables; Meta is never called. */
  async meta(now = new Date()): Promise<BoSocialMetaDto> {
    const since = new Date(now.getTime() - DAY_MS);
    const today = algiersDay(now);
    const dayStart = algiersDayStart(today);
    const dayEnd = algiersDayEnd(today);
    const in7d = new Date(now.getTime() + 7 * DAY_MS);
    return sys(async () => {
      const [permissions, reception, last, sends, pages, hourly, deliveries, errors] = await Promise.all([
        prisma.metaPermission.findMany({ orderBy: { scope: 'asc' } }),
        prisma.$queryRaw<{ received: number; errors: number; waiting: number; mean: number | null }[]>`
          SELECT count(*)::int AS received,
                 (count(*) FILTER (WHERE "error" IS NOT NULL))::int AS errors,
                 (count(*) FILTER (WHERE "processedAt" IS NULL AND "error" IS NULL))::int AS waiting,
                 (avg(EXTRACT(EPOCH FROM ("processedAt" - "receivedAt")) * 1000) FILTER (WHERE "processedAt" IS NOT NULL))::float AS mean
          FROM "InboundEvent" WHERE "provider" = 'meta' AND "receivedAt" >= ${since}`,
        prisma.inboundEvent.findFirst({ where: { provider: 'meta' }, orderBy: { receivedAt: 'desc' }, select: { receivedAt: true } }),
        prisma.$queryRaw<{ sent: number; failed: number; skipped: number }[]>`
          SELECT (count(*) FILTER (WHERE m."deliveryStatus" = 'sent'))::int AS sent,
                 (count(*) FILTER (WHERE m."deliveryStatus" = 'failed'))::int AS failed,
                 (count(*) FILTER (WHERE m."deliveryStatus" = 'skipped_window'))::int AS skipped
          FROM "Conversation" cv JOIN "Message" m ON m."conversationId" = cv.id
          WHERE cv."lastMessageAt" >= ${since} AND m."sentAt" >= ${since} AND m."direction" = 'out'`,
        prisma.$queryRaw<{ needsReconnect: number; pendingReview: number; webhookOff: number; expiring: number; expired: number }[]>`
          SELECT (count(*) FILTER (WHERE c."status" = 'needs_reconnect'))::int AS "needsReconnect",
                 (count(*) FILTER (WHERE c."status" = 'pending_review'))::int AS "pendingReview",
                 (count(*) FILTER (WHERE c."webhookSubscribed" = false))::int AS "webhookOff",
                 (count(*) FILTER (WHERE c."tokenExpiresAt" > ${now} AND c."tokenExpiresAt" <= ${in7d}))::int AS expiring,
                 (count(*) FILTER (WHERE c."tokenExpiresAt" <= ${now}))::int AS expired
          FROM "Channel" c JOIN "Workspace" w ON w.id = c."workspaceId"
          WHERE ${LIVE_SHOP} AND c."status"::text <> 'disconnected'`,
        // Africa/Algiers is UTC+1 all year: the hour of the day of a stored (UTC) instant
        prisma.$queryRaw<{ hour: number; received: number }[]>`
          SELECT EXTRACT(HOUR FROM "receivedAt" + interval '1 hour')::int AS hour, count(*)::int AS received
          FROM "InboundEvent" WHERE "provider" = 'meta' AND "receivedAt" >= ${dayStart} AND "receivedAt" < ${dayEnd}
          GROUP BY 1`,
        prisma.$queryRaw<{ id: string; receivedAt: Date; processedAt: Date | null; failed: boolean; isMessage: boolean | null; isPostback: boolean | null; isRead: boolean | null }[]>`
          SELECT "id", "receivedAt", "processedAt", ("error" IS NOT NULL) AS failed,
                 ("payload"->'item' ? 'message') AS "isMessage", ("payload"->'item' ? 'postback') AS "isPostback", ("payload"->'item' ? 'read') AS "isRead"
          FROM "InboundEvent" WHERE "provider" = 'meta'
          ORDER BY "receivedAt" DESC LIMIT 25`,
        prisma.$queryRaw<{ error: string; count: number; lastAt: Date }[]>`
          SELECT left("error", 300) AS error, count(*)::int AS count, max("receivedAt") AS "lastAt"
          FROM "InboundEvent" WHERE "provider" = 'meta' AND "receivedAt" >= ${since} AND "error" IS NOT NULL
          GROUP BY 1 ORDER BY 2 DESC LIMIT 40`,
      ]);
      const r = reception[0];
      const p = pages[0];
      return {
        app: {
          mode: this.config.get('META_DRIVER') === 'graph' ? 'live' : 'development',
          webhookUrl: `${this.config.get('PUBLIC_API_URL').replace(/\/$/, '')}/api/v1/webhooks/meta`,
          verifyTokenSet: !!this.config.get('META_VERIFY_TOKEN'),
        },
        permissions: permissions.map((x) => ({
          scope: x.scope,
          status: x.status,
          feature: x.feature,
          submittedAt: iso(x.submittedAt),
          decidedAt: iso(x.decidedAt),
          daysInReview: x.status === 'in_review' && x.submittedAt ? Math.floor((now.getTime() - x.submittedAt.getTime()) / DAY_MS) : null,
        })),
        reception: { received24h: Number(r?.received ?? 0), errors24h: Number(r?.errors ?? 0), waiting: Number(r?.waiting ?? 0), meanHandlingMs: r?.mean === null || r?.mean === undefined ? null : Math.round(r.mean), lastEventAt: iso(last?.receivedAt ?? null) },
        sends24h: { sent: Number(sends[0]?.sent ?? 0), failed: Number(sends[0]?.failed ?? 0), skippedWindow: Number(sends[0]?.skipped ?? 0) },
        tokens: { expiring7d: Number(p?.expiring ?? 0), expired: Number(p?.expired ?? 0) },
        pages: { needsReconnect: Number(p?.needsReconnect ?? 0), pendingReview: Number(p?.pendingReview ?? 0), webhookOff: Number(p?.webhookOff ?? 0) },
        hourly: hourBuckets(hourly),
        deliveries: deliveries.map((d) => ({ id: d.id, kind: deliveryKind(d), receivedAt: d.receivedAt.toISOString(), processedAt: iso(d.processedAt), failed: d.failed })),
        errors: groupErrors(errors),
        updatedAt: now.toISOString(),
      };
    });
  }
}
