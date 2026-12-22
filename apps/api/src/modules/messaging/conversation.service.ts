// 03 §5 INB-01…09 / FL-03 / FL-06 — the inbox: list with tabs and server counts, thread, composer, pause / resume AI,
// resolve / reopen / archive, assign, notes, read / unread, soft delete, bulk actions, handoff and its reminder.
// Every state change emits its WebSocket event through the outbox inside the same transaction.
import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  CONVERSATION_RESTORE_DAYS,
  formatMessage,
  getMessages,
  isAppLocale,
  REPLY_MAX_CHARS,
  type ActionDescriptor,
  type ComposerState,
  type ConversationCounts,
  type ConversationListItemView,
  type ConversationNoteView,
  type ConversationView,
  type InboxBulkAction,
  type InboxQuery,
  type MessagesQuery,
  type MessageView,
  type SendMessageInput,
  type TemplateKey,
  type UpdateConversationInput,
} from '@djaber/shared';
import { prisma, Prisma, TenantContext, type BlockReason, type Conversation, type ConversationStatus, type Tx } from '@djaber/db';
import { AuditService } from '../../core/audit/audit.service';
import { AppException, conflict, notFound, validationError } from '../../core/errors/app.exception';
import { CreditService } from '../credits/credit.service';
import { impersonating, maskName, viewerUserId } from '../../core/privacy/mask';
import { loadPersonal, maskPersonal, type Personal } from '../../core/privacy/personal';
import type { BulkResult, CursorPage } from '../../core/http/pagination';
import { I18nService } from '../../core/i18n/i18n.service';
import { OutboxService } from '../../core/outbox/outbox.service';
import { ProcessorRegistry } from '../../core/queue/processor.registry';
import { QueueOutbox } from '../../core/queue/queue.outbox';
import { memberRefusal, sectionVisible } from '../../core/rbac/member-can';
import { algiersDayEnd, algiersDayStart } from '../../core/time/algiers';
import { customerCourierName } from '../delivery/courier-name';
import { NotificationProducer } from '../notifications/notification.producer';
import { contextOf, conversationHead, conversationInclude, messageInclude, presentConversation, presentMessage, userRef, type ConversationContext, type ConversationRow, type StoredAttachment } from './messaging.presenter';
import { OutboundSendService } from './outbound-send.service';
import { BlockIndex, SafetyService } from './safety.service';
import { isGreetingOnly } from './greeting';
import { LEARN_DELAY_MS, LEARN_JOB, LEARN_QUEUE, learnableHandoffAt, learnJobId, type LearnJob } from './learning-trigger';
import { decideWindow, withinWindow } from './window-rules';

type Changes = { status?: ConversationStatus; aiPaused?: boolean; assigneeId?: string | null };
export type BulkCtx = { locale: string; ref: string };

const HOUR = 3600_000;
const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
const dec = <T>(cursor: string | undefined): T | null => {
  if (!cursor) return null;
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
};

/** A3: how long a thread handed off by an AI failure waits before the next customer message gives it back to the AI. */
export const AI_ERROR_RETRY_AFTER_MS = 2 * 60_000;
/** Retest 12/11: a thread the AI handed off, left unanswered by the team this long, goes back to the AI with the next customer message. */
export const HANDOFF_IDLE_RESUME_MS = 30 * 60_000;
/**
 * Client (Boutique de Lalla) 25/11: « agent actif, page connectée, mais il ne répond pas » — the AI had been paused on her
 * conversations for 9 days (a member's pause, a manual hand-off, the pause of the agent) and such a pause never ended. It now
 * ends when the customer writes again and nobody of the team has written in that conversation for this long.
 */
export const MEMBER_PAUSE_IDLE_MS = 24 * 3_600_000;
/** The moment a member's pause counts from: the latest of the pause itself, the hand-off, the team's last message, the AI's last message. */
export const memberPauseSince = (ctx: ConversationContext, lastTeamAt: Date | null, lastAiAt: Date | null): number =>
  Math.max(ctx.aiPausedAt ? Date.parse(ctx.aiPausedAt) || 0 : 0, ctx.handoffAt ? Date.parse(ctx.handoffAt) || 0 : 0, lastTeamAt?.getTime() ?? 0, lastAiAt?.getTime() ?? 0);
/**
 * Handoffs the next customer message never undoes: decided by a member (`manual`, AGV-07 pause), the flood guard, the
 * credits / quota gate (the AI cannot answer until they are back) or a blocked / risky customer the shop sends to the team.
 */
const HANDOFF_KEPT = new Set(['manual', 'abuse_guard', 'credits_exhausted', 'quota_exceeded', 'risky_client']);
/** The customer (or a shop rule) asked for the team: a greeting does not undo it, only the idle delay does. */
const HANDOFF_ASKED = new Set(['customer_request', 'human_request', 'refund', 'complaint', 'angry', 'anger', 'keyword', 'order_limits', 'over_limits']);

/** A quantity in a customer message: digits (Latin or Arabic) or a number word (fr / darija / Arabic script / en, 1 to 10). */
export const QUANTITY_SAID = /[0-9٠-٩]|(?<![\p{L}])(?:une?|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|wa7ed|wahed|wa7da|wahda|zou?d?j|tlata|rab3a|khamsa|setta|sab3a|tmanya|tes3a|3achra|واحد|وحدة|زوج|ثلاثة|تلاتة|ربعة|أربعة|خمسة|ستة|سبعة|ثمانية|تسعة|عشرة|one|two|three|four|five|six|seven|eight|nine|ten)(?![\p{L}])/iu;

@Injectable()
export class ConversationService implements OnModuleInit {
  constructor(
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly i18n: I18nService,
    private readonly registry: ProcessorRegistry,
    private readonly notifications: NotificationProducer,
    private readonly outbound: OutboundSendService,
    private readonly safety: SafetyService,
    private readonly credits: CreditService,
    private readonly queue: QueueOutbox,
  ) {}

  onModuleInit() {
    // 03-events-and-jobs §4 — FL-03 F-1
    this.registry.cron('sched-handoff-unattended', '*/5 * * * *', () => this.remindUnattended());
  }

  // --- list & counts (INB-01) -------------------------------------------------------------------------------------------
  private channelFilter(q: { channelId?: string; channelIds?: string[] }): Prisma.ConversationWhereInput | null {
    const ids = [...new Set([...(q.channelIds ?? []), ...(q.channelId ? [q.channelId] : [])])];
    return ids.length ? { channelId: { in: ids } } : null;
  }

  private filters(q: InboxQuery, index: BlockIndex, now: Date): Prisma.ConversationWhereInput[] {
    const and: Prisma.ConversationWhereInput[] = [{ deletedAt: null }];
    const channel = this.channelFilter(q);
    if (channel) and.push(channel);
    // blocked customers live in their own tab (04 §13)
    const blockedWhere = index.where();
    const notBlocked = index.whereNot();
    if (q.blocked) and.push(blockedWhere ?? { id: { in: [] } });
    else if (notBlocked) and.push(notBlocked);
    if (q.status) and.push({ status: q.status });
    if (q.ai === 'active') and.push({ aiPaused: false, agentId: { not: null }, status: { not: 'needs_human' } });
    if (q.ai === 'paused') and.push({ OR: [{ aiPaused: true }, { status: 'needs_human' }] });
    if (q.ai === 'no_agent') and.push({ agentId: null });
    // conversations of the agent: answered by it (`Conversation.agentId`, set at its first reply) or not answered yet on a
    // page it is linked to (agent page "Conversations" link, M11)
    if (q.agentId?.length) and.push({ OR: [{ agentId: { in: q.agentId } }, { agentId: null, channel: { agentChannels: { some: { agentId: { in: q.agentId } } } } }] });
    if (q.unread !== undefined) and.push({ unreadCount: q.unread ? { gt: 0 } : 0 });
    if (q.assigneeId === 'me') and.push({ assigneeId: viewerUserId() ?? null }); // J13r-1 owner under impersonation
    else if (q.assigneeId === 'none') and.push({ assigneeId: null });
    else if (q.assigneeId) and.push({ assigneeId: q.assigneeId });
    if (q.order === 'with') and.push({ orders: { some: {} } });
    if (q.order === 'without') and.push({ orders: { none: {} } });
    if (q.order === 'cart') and.push({ context: { path: ['cart', 'items'], gt: 0 } });
    if (q.order === 'abandoned') and.push({ context: { path: ['cart', 'items'], gt: 0 }, orders: { none: {} }, lastCustomerMessageAt: { lt: new Date(now.getTime() - 24 * HOUR) } });
    if (q.intent?.length) and.push({ lastAiIntent: { in: q.intent } });
    if (q.client?.length) {
      const or: Prisma.ConversationWhereInput[] = [];
      if (q.client.includes('risk')) or.push({ client: { riskLevel: 'high' } });
      if (q.client.includes('placeholder')) or.push({ client: { isPlaceholder: true } });
      if (q.client.includes('vip')) or.push({ client: { tags: { has: 'vip' } } });
      and.push({ OR: or });
    }
    if (q.language?.length) and.push({ OR: q.language.map((l) => ({ context: { path: ['lastLanguage'], equals: l } })) });
    if (q.lastMessage === 'lt24h') and.push({ lastCustomerMessageAt: { gte: new Date(now.getTime() - 24 * HOUR) } });
    if (q.lastMessage === 'gt24h') and.push({ OR: [{ lastCustomerMessageAt: null }, { lastCustomerMessageAt: { lt: new Date(now.getTime() - 24 * HOUR) } }] });
    if (q.lastMessage === '7d') and.push({ lastMessageAt: { gte: new Date(now.getTime() - 7 * 24 * HOUR) } });
    if (q.from) and.push({ lastMessageAt: { gte: algiersDayStart(q.from) } });
    if (q.to) and.push({ lastMessageAt: { lt: algiersDayEnd(q.to) } });
    if (q.q) {
      const digits = q.q.replace(/[\s.+-]/g, '');
      const or: Prisma.ConversationWhereInput[] = [
        { client: { name: { contains: q.q, mode: 'insensitive' } } },
        { lastMessagePreview: { contains: q.q, mode: 'insensitive' } },
        { messages: { some: { text: { contains: q.q, mode: 'insensitive' } } } },
      ];
      if (/^\d{3,}$/.test(digits)) or.push({ client: { phone: { contains: digits } } }, { client: { phone2: { contains: digits } } });
      and.push({ OR: or });
    }
    return and;
  }

  async list(q: InboxQuery): Promise<CursorPage<ConversationListItemView>> {
    const now = new Date();
    const index = await this.safety.index();
    const and = this.filters(q, index, now);
    let orderBy: Prisma.ConversationOrderByWithRelationInput[] = [{ lastMessageAt: 'desc' }, { id: 'desc' }];
    let skip = 0;
    if (q.sort === 'lastMessageAt') {
      const c = dec<[string, string]>(q.cursor);
      if (c) and.push({ OR: [{ lastMessageAt: { lt: new Date(c[0]) } }, { lastMessageAt: new Date(c[0]), id: { lt: c[1] } }] });
    } else if (q.sort === 'oldestWaiting') {
      // customers waiting the longest for an answer first
      // a handed-over thread waits for a human even when the AI's handoff text is the last message (queue page)
      and.push(q.status === 'needs_human' ? { lastCustomerMessageAt: { not: null } } : { lastCustomerMessageAt: { not: null }, context: { path: ['lastDirection'], equals: 'in' } });
      orderBy = [{ lastCustomerMessageAt: 'asc' }, { id: 'asc' }];
      const c = dec<[string, string]>(q.cursor);
      if (c) and.push({ OR: [{ lastCustomerMessageAt: { gt: new Date(c[0]) } }, { lastCustomerMessageAt: new Date(c[0]), id: { gt: c[1] } }] });
    } else {
      orderBy = [{ unreadCount: 'desc' }, { lastMessageAt: 'desc' }, { id: 'desc' }];
      skip = Math.max(0, Number(dec<{ o: number }>(q.cursor)?.o ?? 0));
    }
    const rows = await prisma.conversation.findMany({ where: { AND: and }, include: conversationInclude, orderBy, take: q.limit + 1, skip });
    const pageRows = rows.slice(0, q.limit);
    const last = pageRows[pageRows.length - 1];
    let nextCursor: string | null = null;
    if (rows.length > q.limit && last) {
      nextCursor = q.sort === 'lastMessageAt' ? enc([(last.lastMessageAt ?? last.createdAt).toISOString(), last.id]) : q.sort === 'oldestWaiting' ? enc([last.lastCustomerMessageAt!.toISOString(), last.id]) : enc({ o: skip + q.limit });
    }
    const personal = impersonating() ? await loadPersonal(pageRows.map((c) => c.id)) : new Map<string, Personal>();
    return { data: pageRows.map((c) => presentConversation(c, index.has(c, c.client?.phone), now, personal.get(c.id))), nextCursor };
  }

  /** INB-01: tab counts computed by the server (they follow the channel switcher only). */
  async counts(q: { channelId?: string; channelIds?: string[] }): Promise<ConversationCounts> {
    const index = await this.safety.index();
    const base: Prisma.ConversationWhereInput[] = [{ deletedAt: null }];
    const channel = this.channelFilter(q);
    if (channel) base.push(channel);
    const blockedWhere = index.where();
    const notBlocked = index.whereNot();
    const visible = notBlocked ? [...base, notBlocked] : base;
    const [byStatus, unread, blocked] = await Promise.all([
      prisma.conversation.groupBy({ by: ['status'], where: { AND: visible }, _count: { _all: true } }),
      prisma.conversation.count({ where: { AND: [...visible, { unreadCount: { gt: 0 } }] } }),
      blockedWhere ? prisma.conversation.count({ where: { AND: [...base, blockedWhere] } }) : 0,
    ]);
    const n = (s: ConversationStatus) => byStatus.find((r) => r.status === s)?._count._all ?? 0;
    return { all: byStatus.reduce((sum, r) => sum + r._count._all, 0), active: n('active'), needs_human: n('needs_human'), resolved: n('resolved'), archived: n('archived'), unread, blocked };
  }

  // --- detail -----------------------------------------------------------------------------------------------------------
  private async row(id: string, db: Tx | typeof prisma = prisma, includeDeleted = false): Promise<ConversationRow> {
    const c = await db.conversation.findFirst({ where: { id, ...(includeDeleted ? {} : { deletedAt: null }) }, include: conversationInclude });
    if (!c) throw notFound();
    return c;
  }

  composer(c: ConversationRow, now = new Date(), blocked = false): ComposerState {
    const t = TenantContext.get();
    const decision = decideWindow({ platform: c.channel.platform, kind: 'human', lastCustomerMessageAt: c.lastCustomerMessageAt, now, humanAgent: this.outbound.humanAgentTag });
    const within24h = withinWindow(c.lastCustomerMessageAt, now);
    // 04 §13: a blocked customer is not written to (unblock first, Admin+)
    const reasonCode = t.readOnly ? 'READ_ONLY_MEMBER' : c.channel.status !== 'active' ? 'REPLY_CHANNEL_INACTIVE' : blocked ? 'CUSTOMER_BLOCKED' : decision.action === 'reject' ? 'REPLY_OUTSIDE_WINDOW' : null;
    return {
      canSend: reasonCode === null,
      reasonCode,
      channelStatus: c.channel.status,
      within24h,
      humanAgentTag: decision.action === 'send' && decision.tag === 'HUMAN_AGENT',
      windowEndsAt: c.lastCustomerMessageAt ? new Date(c.lastCustomerMessageAt.getTime() + 24 * HOUR).toISOString() : null,
    };
  }

  private actions(c: ConversationRow, blocked: boolean, unblockable: boolean, creditsOut = false): ActionDescriptor[] {
    const t = TenantContext.get();
    const write = !t.readOnly;
    const a = (key: string, enabled: boolean, reasonCode?: string): ActionDescriptor => ({ key, enabled: write && enabled, ...(!write ? { reasonCode: 'READ_ONLY_MEMBER' } : !enabled && reasonCode ? { reasonCode } : {}) });
    const admin = !memberRefusal('inbox.delete');
    const hasAgent = c.channel.agentChannels.length > 0 || !!c.agentId;
    return [
      a('resolve', c.status !== 'resolved'),
      a('reopen', c.status === 'resolved' || c.status === 'archived'),
      a('archive', c.status !== 'archived'),
      // no agent on the page (and none answered this conversation): there is no AI to pause or resume
      a('pauseAi', !c.aiPaused && hasAgent, hasAgent ? undefined : 'CONVERSATION_NO_AGENT'),
      // recette 11/11 (Badro): no credit left ⇒ the AI cannot answer, « Reprendre l'IA » waits for a top-up / the renewal
      a('resumeAi', (c.aiPaused || c.status === 'needs_human') && hasAgent && !creditsOut, !hasAgent ? 'CONVERSATION_NO_AGENT' : creditsOut ? 'INSUFFICIENT_CREDITS' : undefined),
      a('assign', true),
      a('markUnread', c.unreadCount === 0),
      a('block', !blocked),
      a('unblock', blocked && !memberRefusal('safety.manage') && unblockable, blocked && !unblockable ? 'CUSTOMER_BLOCKED_BY_PLATFORM' : 'FORBIDDEN'),
      a('report', true),
      a('delete', admin, 'FORBIDDEN'),
    ];
  }

  async view(c: ConversationRow, index?: BlockIndex): Promise<ConversationView> {
    const now = new Date();
    index ??= await this.safety.index();
    const block = index.blockOf(c, c.client?.phone);
    const ctx = contextOf(c);
    const [notesCount, orders, identity, address, pausedBy, blockedBy, mergedInto] = await Promise.all([
      prisma.conversationNote.count({ where: { conversationId: c.id } }),
      // the orders of the client panel follow the « Commandes » section (hidden ⇒ none)
      c.clientId && sectionVisible('orders.read') ? prisma.order.findMany({ where: { clientId: c.clientId }, orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, number: true, status: true, total: true, orderedAt: true, createdAt: true } }) : [],
      prisma.clientIdentity.findUnique({ where: { channelId_externalSenderId: { channelId: c.channelId, externalSenderId: c.externalSenderId } } }),
      c.clientId ? prisma.clientAddress.findFirst({ where: { clientId: c.clientId }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }] }) : null,
      c.aiPaused && ctx.aiPausedById ? prisma.user.findUnique({ where: { id: ctx.aiPausedById }, ...userRef }) : null,
      block?.blockedById ? prisma.user.findUnique({ where: { id: block.blockedById }, ...userRef }) : null,
      c.client?.mergedIntoId ? prisma.client.findFirst({ where: { id: c.client.mergedIntoId }, select: { id: true, name: true } }) : null,
    ]);
    const personal = impersonating() ? (await loadPersonal([c.id])).get(c.id) : undefined;
    const item = presentConversation(c, !!block, now, personal);
    return {
      ...item,
      firstInboundAt: c.firstInboundAt?.toISOString() ?? null,
      createdAt: c.createdAt.toISOString(),
      deletedAt: c.deletedAt?.toISOString() ?? null,
      notesCount,
      aiPausedBy: pausedBy,
      // set by the AI pipeline (FL-01 F-4 / F-6), cleared when a member resumes the AI or the AI answers again
      creditsExhausted: c.status === 'needs_human' && (ctx.aiUnavailable === 'credits' || ctx.aiUnavailable === 'quota'),
      aiUnavailable: c.status === 'needs_human' && ctx.aiUnavailable === 'error',
      blockedAt: block?.blockedAt.toISOString() ?? null,
      blockedBy,
      blockSource: block?.source ?? null,
      mergedInto,
      composer: this.composer(c, now, !!block),
      clientPanel: {
        client: c.client
          ? {
              ...item.client,
              tags: c.client.tags,
              notes: impersonating() ? maskPersonal(c.client.notes, personal) : c.client.notes,
              totalSpent: c.client.totalSpent,
              lastOrderAt: c.client.lastOrderAt?.toISOString() ?? null,
              mergedIntoId: c.client.mergedIntoId,
              defaultAddress: address ? { wilayaId: address.wilayaId, communeText: address.communeText, address: impersonating() ? '••••' : address.address } : null,
            }
          : null,
        identity: { displayName: ((n) => (n && impersonating() ? maskName(n) : n))(identity?.displayName ?? ctx.displayName ?? null), avatarUrl: identity?.avatarUrl ?? ctx.avatarUrl ?? null, externalSenderId: c.externalSenderId },
        orders: orders.map((o) => ({ id: o.id, number: o.number, status: o.status, total: o.total, orderedAt: (o.orderedAt ?? o.createdAt).toISOString() })),
        block: block ? { id: block.id, reason: block.reason, source: block.source, blockedAt: block.blockedAt.toISOString(), unblockable: block.source !== 'platform' } : null,
      },
      actions: this.actions(c, !!block, block ? block.source !== 'platform' : true, (c.aiPaused || c.status === 'needs_human') && (await this.creditsOut(c.workspaceId))),
    };
  }

  async get(id: string): Promise<ConversationView> {
    return this.view(await this.row(id));
  }

  // --- state changes ----------------------------------------------------------------------------------------------------
  /** Applies status / AI pause / assignee changes with their side effects. Returns the row and whether anything changed. */
  private async apply(tx: Tx, c: Conversation, ch: Changes): Promise<{ conversation: Conversation; changed: boolean }> {
    const t = TenantContext.get();
    const ctx: ConversationContext = { ...contextOf(c) };
    const data: Prisma.ConversationUncheckedUpdateInput = {};
    let status = c.status;
    let aiPaused = c.aiPaused;

    if (ch.status !== undefined && ch.status !== c.status) status = ch.status;
    if (ch.aiPaused !== undefined) aiPaused = ch.aiPaused;
    // FL-03 step 5: "Resume AI" on a handed-off conversation puts it back to active
    if (ch.aiPaused === false && c.status === 'needs_human' && ch.status === undefined) status = 'active';
    // flagging for a human always pauses the AI (04 §5)
    if (status === 'needs_human' && c.status !== 'needs_human') aiPaused = true;

    if (status !== c.status) {
      data.status = status;
      if (status === 'needs_human') Object.assign(ctx, { handoffAt: new Date().toISOString(), handoffReason: ctx.handoffReason ?? 'manual', handoffRemindedAt: null });
      else Object.assign(ctx, { handoffAt: null, handoffReason: null, handoffRemindedAt: null, handoffMessageSentAt: null, aiUnavailable: null });
    }
    if (aiPaused !== c.aiPaused) {
      data.aiPaused = aiPaused;
      ctx.aiPausedById = aiPaused ? (t.userId ?? null) : null;
      ctx.aiPausedAt = aiPaused ? new Date().toISOString() : null;
    }
    // retest 12/11 (« once confused it keeps behaving abnormally »): given back to the AI (« Reprendre l'IA »), the next
    // customer message starts afresh for the model (RESUMED note in its history, unclear streak reset)
    if ((c.status === 'needs_human' || c.aiPaused) && status !== 'needs_human' && !aiPaused) Object.assign(ctx, { resumedAt: new Date().toISOString(), unclearStreak: 0 });
    let assigned: string | null | undefined;
    if (ch.assigneeId !== undefined && ch.assigneeId !== c.assigneeId) {
      if (ch.assigneeId) {
        const member = await tx.membership.findFirst({ where: { userId: ch.assigneeId } });
        if (!member) throw validationError({ assigneeId: 'validation.invalid' });
      }
      data.assigneeId = ch.assigneeId;
      assigned = ch.assigneeId;
    }
    if (!Object.keys(data).length) return { conversation: c, changed: false };
    const conversation = await tx.conversation.update({ where: { id: c.id }, data: { ...data, context: ctx as Prisma.InputJsonValue, version: { increment: 1 } } });
    await this.emitUpdated(tx, conversation);
    if (assigned && assigned !== t.userId) {
      const client = c.clientId ? await tx.client.findFirst({ where: { id: c.clientId }, select: { name: true } }) : null;
      await this.notifications.emit(tx, {
        type: 'conversation_assigned',
        workspaceId: c.workspaceId,
        userIds: [assigned],
        key: `conversation_assigned:${c.id}:${assigned}:${conversation.version}`,
        data: { conversationId: c.id, assignedById: t.userId ?? null, client: client?.name ?? '' },
      });
    }
    return { conversation, changed: true };
  }

  async emitUpdated(tx: Tx, c: Conversation, blocked?: boolean) {
    await this.outbox.ws(tx, `ws:${c.workspaceId}`, 'conversation.updated', { id: c.id, conversation: conversationHead(c, blocked ?? false) }, `conversation.updated:${c.id}:${c.version}:${Date.now()}`);
  }

  /** The workspace has no credit left (plan + packs; never for an unlimited plan): the AI cannot answer. */
  private async creditsOut(workspaceId: string): Promise<boolean> {
    return (await this.credits.balance(workspaceId)).exhausted;
  }

  /** Recette 11/11 (Badro): resuming the AI is refused while the credits are exhausted (`402 INSUFFICIENT_CREDITS`). */
  private async assertCanResume(c: Pick<Conversation, 'workspaceId' | 'aiPaused' | 'status'>) {
    if ((c.aiPaused || c.status === 'needs_human') && (await this.creditsOut(c.workspaceId))) throw new AppException('INSUFFICIENT_CREDITS');
  }

  /** `PATCH /conversations/:id` — optimistic concurrency: a stale `version` answers 409 with the current resource (FL-06 F-3). */
  async update(id: string, dto: UpdateConversationInput): Promise<ConversationView> {
    await prisma.$transaction(async (db) => {
      const tx = db as Tx;
      // row lock: two operators changing the same thread are serialised, the second one sees the new version
      await tx.$queryRaw`SELECT "id" FROM "Conversation" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const c = await tx.conversation.findFirst({ where: { id, deletedAt: null } });
      if (!c) throw notFound();
      if (c.version !== dto.version) throw conflict({ changedBy: null, changedAt: c.updatedAt.toISOString(), current: await this.view(await this.row(id, tx)) });
      if (dto.aiPaused === false) await this.assertCanResume(c);
      await this.apply(tx, c, { status: dto.status, aiPaused: dto.aiPaused, assigneeId: dto.assigneeId });
    });
    return this.get(id);
  }

  /** `POST /conversations/:id/read` — unread 0, pushed to the other clients (FL-06 step 2). */
  async markRead(id: string, unread = false) {
    const c = await this.row(id);
    const next = unread ? Math.max(1, c.unreadCount) : 0;
    if (next !== c.unreadCount) {
      await prisma.$transaction(async (db) => {
        const tx = db as Tx;
        const updated = await tx.conversation.update({ where: { id }, data: { unreadCount: next } });
        await this.emitUpdated(tx, updated);
      });
    }
    return { id, unreadCount: next };
  }

  /** INB-09 soft delete (Admin+): hidden for everyone, data kept. */
  async remove(id: string) {
    const c = await this.row(id);
    await prisma.$transaction(async (db) => {
      const tx = db as Tx;
      await tx.conversation.update({ where: { id }, data: { deletedAt: new Date(), version: { increment: 1 } } });
      await this.outbox.ws(tx, `ws:${c.workspaceId}`, 'conversation.deleted', { id });
    });
    const t = TenantContext.get();
    await this.audit.write({ workspaceId: c.workspaceId, actorType: 'user', actorId: t.userId, actorRole: t.role, action: 'conversation.delete', entity: 'Conversation', entityId: id });
    return { id };
  }

  /** `POST /conversations/:id/restore` (Admin+, ≤ 30 days after the soft delete). */
  async restore(id: string): Promise<ConversationView> {
    const c = await this.row(id, prisma, true);
    if (!c.deletedAt) return this.view(c);
    if (Date.now() - c.deletedAt.getTime() > CONVERSATION_RESTORE_DAYS * 24 * HOUR) throw notFound();
    await prisma.$transaction(async (db) => {
      const tx = db as Tx;
      const updated = await tx.conversation.update({ where: { id }, data: { deletedAt: null, version: { increment: 1 } } });
      await this.emitUpdated(tx, updated);
    });
    const t = TenantContext.get();
    await this.audit.write({ workspaceId: c.workspaceId, actorType: 'user', actorId: t.userId, actorRole: t.role, action: 'conversation.restore', entity: 'Conversation', entityId: id });
    return this.get(id);
  }

  // --- bulk (06 §8.8) ---------------------------------------------------------------------------------------------------
  async bulk(action: InboxBulkAction, ids: string[], o: { assigneeId?: string | null; reason?: BlockReason; note?: string }, ctx: BulkCtx): Promise<{ results: BulkResult[] }> {
    const results: BulkResult[] = [];
    for (const id of [...new Set(ids)]) {
      try {
        if (action === 'block') {
          await this.safety.blockConversation(id, { reason: o.reason ?? 'other', note: o.note });
        } else {
          await prisma.$transaction(async (db) => {
            const tx = db as Tx;
            const c = await tx.conversation.findFirst({ where: { id, deletedAt: null } });
            if (!c) throw notFound();
            const changes: Changes = action === 'resolve' ? { status: 'resolved' } : action === 'archive' ? { status: 'archived' } : action === 'assign' ? { assigneeId: o.assigneeId ?? null } : { aiPaused: false };
            if (changes.aiPaused === false) await this.assertCanResume(c);
            await this.apply(tx, c, changes);
          });
        }
        results.push({ id, ok: true });
      } catch (e) {
        if (!(e instanceof AppException)) throw e;
        results.push({ id, ok: false, error: { code: e.code, message: this.i18n.t(ctx.locale, `error.${e.code}`, e.params), params: e.params, ...(Object.keys(e.fields).length ? { fields: e.fields } : {}), ref: ctx.ref } });
      }
    }
    return { results };
  }

  // --- thread (INB-02) --------------------------------------------------------------------------------------------------
  async messages(id: string, q: MessagesQuery): Promise<CursorPage<MessageView>> {
    const c = await this.row(id);
    const and: Prisma.MessageWhereInput[] = [{ conversationId: id }];
    const cur = dec<[string, string]>(q.cursor);
    if (cur) and.push({ OR: [{ sentAt: { lt: new Date(cur[0]) } }, { sentAt: new Date(cur[0]), id: { lt: cur[1] } }] });
    // newest first; the client prepends older pages while scrolling up
    const rows = await prisma.message.findMany({ where: { AND: and }, include: messageInclude, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }], take: q.limit + 1 });
    const pageRows = rows.slice(0, q.limit);
    const last = pageRows[pageRows.length - 1];
    const personal = impersonating() ? (await loadPersonal([id])).get(id) : undefined;
    return { data: pageRows.map((m) => presentMessage(m, c.agent, personal)), nextCursor: rows.length > q.limit && last ? enc([last.sentAt.toISOString(), last.id]) : null };
  }

  /** `GET /channels/:id/messages?direction&from&to` (CHN-07 message history of a page). */
  async channelMessages(channelId: string, q: { direction?: 'in' | 'out'; from?: string; to?: string; cursor?: string; limit: number }): Promise<CursorPage<MessageView>> {
    const channel = await prisma.channel.findFirst({ where: { id: channelId } });
    if (!channel) throw notFound();
    const and: Prisma.MessageWhereInput[] = [{ conversation: { channelId, deletedAt: null } }, { type: { not: 'system' } }];
    if (q.direction) and.push({ direction: q.direction });
    if (q.from) and.push({ sentAt: { gte: algiersDayStart(q.from) } });
    if (q.to) and.push({ sentAt: { lt: algiersDayEnd(q.to) } });
    const cur = dec<[string, string]>(q.cursor);
    if (cur) and.push({ OR: [{ sentAt: { lt: new Date(cur[0]) } }, { sentAt: new Date(cur[0]), id: { lt: cur[1] } }] });
    const rows = await prisma.message.findMany({ where: { AND: and }, include: messageInclude, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }], take: q.limit + 1 });
    const pageRows = rows.slice(0, q.limit);
    const last = pageRows[pageRows.length - 1];
    const personal = impersonating() ? await loadPersonal(pageRows.map((m) => m.conversationId)) : new Map<string, Personal>();
    return { data: pageRows.map((m) => presentMessage(m, null, personal.get(m.conversationId))), nextCursor: rows.length > q.limit && last ? enc([last.sentAt.toISOString(), last.id]) : null };
  }

  // --- composer (INB-03, INB-04, FL-06 step 3) ----------------------------------------------------------------------------
  private async templateText(c: ConversationRow, key: TemplateKey): Promise<string> {
    const order = await prisma.order.findFirst({ where: { conversationId: c.id }, orderBy: { createdAt: 'desc' }, include: { shipments: { orderBy: { createdAt: 'desc' }, take: 1, include: { courierAccount: { select: { displayName: true } } } } } });
    // placeholders come from the conversation's last order (06 §8.8)
    if (!order) throw validationError({ templateKey: 'validation.invalid' });
    const shipment = order.shipments[0];
    const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: c.workspaceId }, select: { locale: true } });
    const lang = contextOf(c).lastLanguage;
    const locale = isAppLocale(lang) ? lang : ws.locale;
    const time = order.callbackAt ? new Intl.DateTimeFormat('fr-FR', { timeZone: 'Africa/Algiers', hour: '2-digit', minute: '2-digit', hour12: false }).format(order.callbackAt) : '';
    if (key === 'reminderScheduled' && !time) throw validationError({ templateKey: 'validation.invalid' });
    const params = { number: order.number.replace(/^#/, ''), tracking: shipment?.trackingNumber ?? '', courier: shipment ? customerCourierName(shipment, locale) : '', reason: shipment?.failureReason ?? '', time };
    return formatMessage(getMessages(locale)[`customer.${key}`] ?? '', params, locale);
  }

  /** `POST /conversations/:id/messages` — stored `pending`, sent by the `meta-send` job; the reply pauses the AI (D19). */
  async send(id: string, dto: SendMessageInput): Promise<MessageView> {
    const t = TenantContext.get();
    const c = await this.row(id);
    if (c.channel.status !== 'active') throw new AppException('REPLY_CHANNEL_INACTIVE', {}, {}, { status: c.channel.status });
    if ((await this.safety.index()).has(c, c.client?.phone)) throw new AppException('CUSTOMER_BLOCKED', { clientName: c.client?.name ?? '' });

    let text = dto.text?.trim() || null;
    const payload: Record<string, unknown> = {};
    if (dto.quickReplyId) {
      const qr = await prisma.quickReply.findFirst({ where: { id: dto.quickReplyId } });
      if (!qr) throw validationError({ quickReplyId: 'validation.invalid' });
      text = qr.body;
    }
    if (dto.templateKey) {
      text = await this.templateText(c, dto.templateKey);
      payload.templateKey = dto.templateKey;
    }
    if (text && text.length > REPLY_MAX_CHARS) throw new AppException('REPLY_TOO_LONG', {}, { text: 'validation.length' });
    const attachments: StoredAttachment[] = [];
    if (dto.uploadId) {
      const upload = await prisma.upload.findFirst({ where: { id: dto.uploadId, workspaceId: t.workspaceId, kind: 'reply' } });
      if (!upload) throw validationError({ uploadId: 'validation.invalid' });
      attachments.push({ type: 'image', url: upload.url, mime: upload.mime, size: upload.size, storageKey: upload.storageKey });
    }
    if (!text && !attachments.length) throw validationError({ text: 'validation.required' });

    const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: t.workspaceId }, select: { autoPauseOnManualReply: true } });
    const message = await prisma.$transaction(async (db) => {
      const tx = db as Tx;
      const fresh = await tx.conversation.findFirst({ where: { id, deletedAt: null } });
      if (!fresh) throw notFound();
      const ctx: ConversationContext = {};
      const patch: Prisma.ConversationUncheckedUpdateInput = { unreadCount: 0 };
      let changed = false;
      // INB-06: the first human reply assigns the conversation to its author
      if (!fresh.assigneeId && t.userId) {
        patch.assigneeId = t.userId;
        changed = true;
      }
      if (ws.autoPauseOnManualReply) {
        if (!fresh.aiPaused) {
          patch.aiPaused = true;
          ctx.aiPausedById = t.userId ?? null;
          ctx.aiPausedAt = new Date().toISOString();
          changed = true;
        }
      } else if (fresh.status === 'needs_human') {
        // 04 §5 "Handoff": with the auto-pause off, a human reply resumes the AI
        Object.assign(patch, { status: 'active', aiPaused: false });
        Object.assign(ctx, { handoffAt: null, handoffReason: null, handoffRemindedAt: null, handoffMessageSentAt: null, aiPausedById: null });
        changed = true;
      }
      if (changed) patch.version = { increment: 1 };
      patch.context = ctx as Prisma.InputJsonValue;
      // owner 26/11: a member answers a thread the AI handed off — the exchange is read later to propose an FAQ entry
      // (`fresh` = the state before this reply: with the auto-pause off the reply itself gives the thread back to the AI;
      // a picture alone teaches nothing and does not use the hand-off's only job)
      if (text) await this.queueLearning(tx, fresh);
      const out = await this.outbound.store(tx, id, { author: 'human', kind: 'human', text, attachments, payload, authorUserId: t.userId ?? null }, { patch });
      if (changed || fresh.unreadCount > 0) await this.emitUpdated(tx, out.conversation);
      return out.message;
    });
    return presentMessage(message, c.agent);
  }

  /**
   * Owner decision 26/11 (« let the AI learn from human intervention »): a team member answers a conversation the AI handed off
   * (`needs_human`, any reason but `manual`) ⇒ the job `jobs / learn-from-reply` is queued in the caller's transaction, delayed
   * 10 minutes, once per hand-off (`learn:<conversationId>:<handoffAt>` — a second reply is a no-op on the outbox key).
   * Nothing for a hand-off by hand, a thread a member only paused, or a page without an agent. Returns true when queued.
   */
  async queueLearning(tx: Tx, c: Pick<Conversation, 'id' | 'workspaceId' | 'channelId' | 'status' | 'context'>): Promise<boolean> {
    const handoffAt = learnableHandoffAt(c);
    if (!handoffAt) return false;
    const link = await tx.agentChannel.findUnique({ where: { channelId: c.channelId }, select: { agent: { select: { deletedAt: true } } } });
    if (!link || link.agent.deletedAt) return false;
    const data: LearnJob = { workspaceId: c.workspaceId, conversationId: c.id, handoffAt };
    await this.queue.add(tx, LEARN_QUEUE, LEARN_JOB, data, learnJobId(c.id, handoffAt), { delay: LEARN_DELAY_MS, attempts: 3, backoff: { type: 'exponential', delay: 60_000 } });
    return true;
  }

  // --- notes (INB-06) ---------------------------------------------------------------------------------------------------
  async notes(id: string): Promise<ConversationNoteView[]> {
    await this.row(id);
    const rows = await prisma.conversationNote.findMany({ where: { conversationId: id }, include: { author: userRef }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    return rows.map((n) => ({ id: n.id, body: n.body, author: n.author, createdAt: n.createdAt.toISOString() }));
  }

  /** Internal note: stored for the team, never sent to the customer. */
  async addNote(id: string, body: string): Promise<ConversationNoteView> {
    const t = TenantContext.get();
    const c = await this.row(id);
    const n = await prisma.conversationNote.create({ data: { workspaceId: c.workspaceId, conversationId: id, authorId: t.userId!, body }, include: { author: userRef } });
    return { id: n.id, body: n.body, author: n.author, createdAt: n.createdAt.toISOString() };
  }

  /**
   * Is a handed-off thread given back to the AI by this customer message? Only while nobody of the team has written since
   * the handoff and no member paused the AI, and:
   * - A3 (tester report 2026-10-20: the bot "stopped answering"): a handoff only because the AI failed (`ai_error`) — once
   *   the failure is `AI_ERROR_RETRY_AFTER_MS` old;
   * - retest 12/11 (Badro: « after a handoff the bot never recovers; even a "hello" meant as a new conversation goes to a
   *   team member »): another handoff the AI decided — when the message only greets (a new conversation), or once the
   *   handoff is `HANDOFF_IDLE_RESUME_MS` old (the team did not answer, the customer comes back). When the customer asked
   *   for the team (`HANDOFF_ASKED`) only the delay counts. `HANDOFF_KEPT` reasons never come back on their own.
   */
  resumableAfterHandoff(ctx: ConversationContext, text: string | null, now: Date): boolean {
    const reason = ctx.handoffReason ?? null;
    const at = ctx.handoffAt ? new Date(ctx.handoffAt) : null;
    if (!reason || !at || Number.isNaN(at.getTime()) || HANDOFF_KEPT.has(reason) || ctx.aiPausedById) return false;
    const age = now.getTime() - at.getTime();
    if (reason === 'ai_error') return age >= AI_ERROR_RETRY_AFTER_MS;
    if (age >= HANDOFF_IDLE_RESUME_MS) return true;
    // client list L39 (Houssem live 23/11 13:51): « je veux 50 » → handed to the team (limit 10), then « ok 5 » got no answer until a
    // member clicked « Reprendre ». A new quantity in the customer's message gives the thread back to the AI: it takes the order when
    // the quantity fits, and hands off again (the limit sentence) when it still does not.
    if ((reason === 'order_limits' || reason === 'over_limits') && QUANTITY_SAID.test(text ?? '')) return true;
    return !HANDOFF_ASKED.has(reason) && isGreetingOnly(text);
  }

  /**
   * Gives the thread back to the AI when `resumableAfterHandoff` says so: `active`, AI on, the handoff marks cleared (the
   * next handoff is a new episode with its own handoff text), the unclear streak reset, the thread event « IA reprise »
   * for the team. Returns true when the AI may answer this message.
   */
  async resumeAfterHandoff(conversationId: string, text: string | null, now = new Date(), messageAt?: Date): Promise<boolean> {
    return prisma.$transaction(async (db) => {
      const tx = db as Tx;
      const c = await tx.conversation.findFirst({ where: { id: conversationId, deletedAt: null } });
      if (!c || c.status !== 'needs_human') return false;
      const ctx = contextOf(c);
      if (!this.resumableAfterHandoff(ctx, text, now)) return false;
      if (await tx.message.count({ where: { conversationId: c.id, author: 'human', createdAt: { gt: new Date(ctx.handoffAt!) } } })) return false;
      const context: ConversationContext = { ...ctx, handoffAt: null, handoffReason: null, handoffRemindedAt: null, handoffMessageSentAt: null, aiPausedById: null, aiUnavailable: null, unclearStreak: 0, ...(ctx.handoffReason !== 'ai_error' ? { resumedAt: (messageAt ?? now).toISOString() } : {}) };
      const updated = await tx.conversation.update({ where: { id: c.id }, data: { status: 'active', aiPaused: false, version: { increment: 1 }, context: context as Prisma.InputJsonValue } });
      await this.outbound.addThreadEvent(tx, updated, 'ai_resumed', { reason: ctx.handoffReason });
      await this.emitUpdated(tx, updated);
      return true;
    });
  }

  /**
   * Client 25/11: gives the thread back to the AI when the pause was put by the team (a member's pause on the conversation, a
   * manual reply, a hand-off by hand, the pause of the agent) and nobody of the team has written for `MEMBER_PAUSE_IDLE_MS`.
   * The pauses the system decided (abuse guard, credits, quota, risky customer) and the hand-offs the AI decided keep their own
   * rules (`resumeAfterHandoff`). Returns true when the AI may answer this message.
   */
  async resumeAfterIdlePause(conversationId: string, now = new Date(), messageAt?: Date): Promise<boolean> {
    return prisma.$transaction(async (db) => {
      const tx = db as Tx;
      const c = await tx.conversation.findFirst({ where: { id: conversationId, deletedAt: null } });
      if (!c) return false;
      const ctx = contextOf(c);
      const byTeam = c.status === 'needs_human' ? ctx.handoffReason === 'manual' : c.status === 'active' && c.aiPaused;
      if (!byTeam) return false;
      const [team, ai] = await Promise.all([
        tx.message.findFirst({ where: { conversationId: c.id, author: 'human' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
        tx.message.findFirst({ where: { conversationId: c.id, author: 'ai' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
      ]);
      const since = memberPauseSince(ctx, team?.createdAt ?? null, ai?.createdAt ?? null);
      if (!since || now.getTime() - since < MEMBER_PAUSE_IDLE_MS) return false;
      const context: ConversationContext = { ...ctx, handoffAt: null, handoffReason: null, handoffRemindedAt: null, handoffMessageSentAt: null, aiPausedById: null, aiPausedAt: null, pausedWithAgent: null, aiUnavailable: null, unclearStreak: 0, resumedAt: (messageAt ?? now).toISOString() };
      const updated = await tx.conversation.update({ where: { id: c.id }, data: { status: 'active', aiPaused: false, version: { increment: 1 }, context: context as Prisma.InputJsonValue } });
      await this.outbound.addThreadEvent(tx, updated, 'ai_resumed', { reason: 'manual' });
      await this.emitUpdated(tx, updated);
      return true;
    });
  }

  // --- handoff (FL-03) ----------------------------------------------------------------------------------------------------
  /**
   * Hands a conversation to the team: `needs_human`, AI paused, the workspace `handoff` text once per episode, members
   * notified. Called by the abuse guard (D33) now and by the AI pipeline from M4. No-op when already handed off.
   */
  async handoff(conversationId: string, reason: string, o: { silent?: boolean; tx?: Tx; context?: Partial<ConversationContext> } = {}): Promise<boolean> {
    const run = async (tx: Tx) => {
      const c = await tx.conversation.findFirst({ where: { id: conversationId, deletedAt: null }, include: { client: true } });
      if (!c || c.status === 'needs_human') return false;
      const prev = contextOf(c);
      // 04-ai-pipeline §10: one handoff message per episode — the episode ends when the AI is given the thread back (the
      // mark is cleared then). It was « never twice in 24 h »: an edited text was not seen again that day (tester notes 25/10)
      const sendText = !o.silent && !prev.handoffMessageSentAt;
      const at = new Date().toISOString();
      const ctx: ConversationContext = { ...prev, ...(o.context ?? {}), handoffAt: at, handoffReason: reason, handoffRemindedAt: null, aiPausedById: null, ...(sendText ? { handoffMessageSentAt: at } : {}) };
      const updated = await tx.conversation.update({ where: { id: c.id }, data: { status: 'needs_human', aiPaused: true, version: { increment: 1 }, context: ctx as Prisma.InputJsonValue } });
      if (sendText) await this.outbound.sendSystemText(c.id, 'handoff', {}, { tx, kind: 'system' });
      await this.emitUpdated(tx, updated);
      await this.notifications.emit(tx, {
        type: 'conversation_handoff',
        workspaceId: c.workspaceId,
        ...(c.assigneeId ? { userIds: [c.assigneeId] } : {}),
        key: `conversation_handoff:${c.id}:${ctx.handoffAt}`,
        data: { conversationId: c.id, reason, client: c.client?.name ?? '' },
      });
      // outbound webhook `conversation.escalated` (03-events §6): produced now, delivered by the integrations module (M11)
      await this.outbox.enqueue(tx, { topic: 'webhook', key: `conversation.escalated:${c.id}:${ctx.handoffAt}`, workspaceId: c.workspaceId, payload: { event: 'conversation.escalated', data: { conversationId: c.id, channelId: c.channelId, clientId: c.clientId, reason } } });
      return true;
    };
    return o.tx ? run(o.tx) : prisma.$transaction((db) => run(db as Tx));
  }

  /** `sched-handoff-unattended`: nobody answered a handed-off conversation for `handoffReminderMin` ⇒ the Owner is told once. */
  /**
   * FL-01 F-4 — credits or the monthly conversation quota ran out: the fixed platform text `unavailable` once per
   * conversation per 24 h, the thread goes to the queue (`needs_human`, no handoff text) and the Owner is told
   * (`credits.exhausted` once a day, `quota.100` once per period).
   */
  async aiUnavailable(conversationId: string, cause: 'credits' | 'quota', usage: { used: number; limit: number; period?: string }): Promise<void> {
    await prisma.$transaction(async (db) => {
      const tx = db as Tx;
      const c = await tx.conversation.findFirst({ where: { id: conversationId, deletedAt: null }, select: { id: true, workspaceId: true, status: true } });
      if (!c || c.status === 'needs_human') return;
      await this.outbound.sendSystemText(c.id, 'unavailable', {}, { tx, oncePer24h: true });
      await this.handoff(c.id, cause === 'credits' ? 'credits_exhausted' : 'quota_exceeded', { silent: true, tx, context: { aiUnavailable: cause } });
      const day = new Date(Date.now() + 3600_000).toISOString().slice(0, 10);
      if (cause === 'credits') await this.notifications.emit(tx, { type: 'credits_exhausted', workspaceId: c.workspaceId, target: { owner: true }, key: `credits_exhausted:${c.workspaceId}:${day}`, data: { used: usage.used, limit: usage.limit } });
      else await this.notifications.emit(tx, { type: 'quota_100', workspaceId: c.workspaceId, target: { roles: ['owner', 'admin'] }, key: `quota_100:${c.workspaceId}:${usage.period ?? day.slice(0, 7)}`, data: { used: usage.used, limit: usage.limit } });
    });
  }

  async remindUnattended(now = new Date()): Promise<number> {
    return TenantContext.runSystem(async () => {
      const due = await prisma.$queryRaw<{ id: string; workspaceId: string; handoffAt: string; minutes: number; client: string | null }[]>`
        SELECT c."id", c."workspaceId", c."context"->>'handoffAt' AS "handoffAt", w."handoffReminderMin" AS minutes, cl."name" AS client
        FROM "Conversation" c
        JOIN "Workspace" w ON w."id" = c."workspaceId"
        LEFT JOIN "Client" cl ON cl."id" = c."clientId"
        WHERE c."status" = 'needs_human' AND c."deletedAt" IS NULL AND w."status" = 'active' AND w."handoffReminderMin" > 0
          AND c."context"->>'handoffAt' IS NOT NULL AND c."context"->>'handoffRemindedAt' IS NULL
          AND (c."context"->>'handoffAt')::timestamptz < ${now}::timestamptz - make_interval(mins => w."handoffReminderMin")
          AND NOT EXISTS (SELECT 1 FROM "Message" m WHERE m."conversationId" = c."id" AND m."author" = 'human' AND m."sentAt" > ((c."context"->>'handoffAt')::timestamptz AT TIME ZONE 'UTC'))
        LIMIT 500`;
      let sent = 0;
      for (const row of due) {
        await TenantContext.runAs(row.workspaceId, () =>
          prisma.$transaction(async (db) => {
            const tx = db as Tx;
            const c = await tx.conversation.findFirst({ where: { id: row.id } });
            if (!c || (await this.safety.index(tx)).has(c)) return; // blocked customers raise no notification (04 §13)
            await tx.conversation.update({ where: { id: c.id }, data: { context: { ...contextOf(c), handoffRemindedAt: now.toISOString() } as Prisma.InputJsonValue } });
            await this.notifications.emit(tx, {
              type: 'conversation_handoff_unattended',
              workspaceId: row.workspaceId,
              target: { owner: true },
              key: `conversation_handoff_unattended:${row.id}:${row.handoffAt}`,
              data: { conversationId: row.id, handoffAt: row.handoffAt, minutes: row.minutes, client: row.client ?? '' },
            });
            sent++;
          }),
        );
      }
      return sent;
    });
  }
}
