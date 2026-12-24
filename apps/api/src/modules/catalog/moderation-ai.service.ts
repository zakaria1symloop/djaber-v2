// Client point D16 (owner decision 22/12/2026) — the job `jobs / moderation-ai-review`: an AI model reads a product that
// waits for moderation and gives its opinion (« Avis de l'IA »); when the platform lets it (`moderation_policy.aiAutoDecide`)
// it decides alone. Queued by `ModerationHookService` through the outbox for every item that still waits after the local rules.
//
// A platform call, like the learning from the team's replies: the platform pays (no shop credit, no `AiRun`), the call goes
// through `RoutingService.call` (primary then fallback model, circuit breaker, provider failures logged) and one log line
// keeps the model, the tokens and the verdict.
// Safe to run twice: an item already decided, refreshed with a newer version, or already read for this version is left alone;
// the write happens under a row lock on the item.
// No readable answer (provider down, timeout, text that is not the expected object) ⇒ nothing is written and nothing is
// decided: the product waits for a person, exactly as before this job existed.
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { prisma, TenantContext, type ModerationItem, type Prisma, type Tx } from '@djaber/db';
import type { ModerationAiOpinion } from '@djaber/shared';
import { AuditService } from '../../core/audit/audit.service';
import { AppException } from '../../core/errors/app.exception';
import { ProcessorRegistry } from '../../core/queue/processor.registry';
import { AI_GATEWAY, AiProviderError, withInput, type AiGateway } from '../ai/provider/ai.gateway';
import { RoutingService } from '../ai/routing.service';
import { NotificationProducer } from '../notifications/notification.producer';
import {
  AI_REJECT_RULE,
  AI_REVIEW_JOB,
  AI_REVIEW_QUEUE,
  aiDecision,
  aiOpinionFlag,
  aiOpinionOf,
  aiRejectedFields,
  aiReviewInput,
  aiReviewSystem,
  localFlagsOf,
  parseAiReview,
  scoreWithVerdict,
  type AiReviewAnswer,
  type AiReviewJob,
} from './moderation-ai';
import { ModerationHookService } from './moderation-hook.service';
import { ModerationPrescreenService, type PrescreenResult } from './moderation-prescreen.service';

/**
 * `approved` / `rejected` the AI decided alone · `opinion` its opinion is kept, a person decides · `local_rejected` the local
 * rules refused it (a word added to the lists since) · `unavailable` no model answered · `unreadable` the answer was not the
 * expected object · `off` the reading is switched off · `skipped` nothing to read (decided, replaced, already read, gone).
 */
export type AiReviewOutcome = 'approved' | 'rejected' | 'opinion' | 'local_rejected' | 'unavailable' | 'unreadable' | 'off' | 'skipped';

type Snapshot = { title?: unknown; description?: unknown; categoryId?: unknown };

@Injectable()
export class ModerationAiService implements OnModuleInit {
  private readonly log = new Logger(ModerationAiService.name);
  constructor(
    private readonly registry: ProcessorRegistry,
    private readonly routing: RoutingService,
    private readonly prescreen: ModerationPrescreenService,
    private readonly hook: ModerationHookService,
    private readonly notifications: NotificationProducer,
    private readonly audit: AuditService,
    @Inject(AI_GATEWAY) private readonly ai: AiGateway,
  ) {}

  onModuleInit() {
    this.registry.register(AI_REVIEW_QUEUE, AI_REVIEW_JOB, (d: AiReviewJob) => this.run(d), { concurrency: 2 });
  }

  /** The item when this job still has something to read on it: a product item, waiting, at the version queued, not read yet. */
  private readable(item: ModerationItem | null, contentVersion: number): item is ModerationItem & { productId: string } {
    return !!item && item.type === 'product' && !!item.productId && item.status === 'pending' && item.contentVersion === contentVersion && aiOpinionOf(item.aiFlags)?.contentVersion !== contentVersion;
  }

  async run(d: AiReviewJob): Promise<{ outcome: AiReviewOutcome }> {
    const item = await TenantContext.runSystem(() => prisma.moderationItem.findUnique({ where: { id: d.itemId } }));
    if (!this.readable(item, d.contentVersion)) return { outcome: 'skipped' };
    return TenantContext.runAs(item.workspaceId, async () => ({ outcome: await this.review(item) }));
  }

  private async review(item: ModerationItem & { productId: string }): Promise<AiReviewOutcome> {
    const rules = await this.prescreen.rules();
    if (!rules.aiReview) return 'off';
    const product = await prisma.product.findFirst({ where: { id: item.productId }, select: { id: true, name: true, moderationItemId: true, category: { select: { id: true, name: true } } } });
    if (!product || product.moderationItemId !== item.id) return 'skipped';

    // first pass, again: the platform lists as they are now (a word added since the product was sent refuses it without the AI)
    let local: PrescreenResult;
    try {
      local = await this.prescreen.prescreenProduct(prisma, item.productId, rules);
    } catch (e) {
      // the local rules could not run: their own job retries, and queues this reading again once they have
      this.log.warn({ itemId: item.id, err: String(e) }, 'moderation-ai-review: local rules unavailable, reading left to the retry');
      return 'skipped';
    }
    if (local.banned) {
      await this.hook.runPrescreenJob(item.id, 1);
      return 'local_rejected';
    }

    const snap = (item.snapshot ?? {}) as Snapshot;
    const categoryId = typeof snap.categoryId === 'string' ? snap.categoryId : null;
    const categoryName = !categoryId ? null : categoryId === product.category?.id ? product.category.name : ((await prisma.category.findFirst({ where: { id: categoryId }, select: { name: true } }))?.name ?? null);
    const input = aiReviewInput({ name: typeof snap.title === 'string' ? snap.title : product.name, description: typeof snap.description === 'string' ? snap.description : null, categoryName }, rules);

    const started = Date.now();
    let answer: AiReviewAnswer | null;
    let model: string;
    try {
      const r = await this.routing.call('text', (m, timeoutMs) =>
        this.ai.generate({ model: m.ref, purpose: 'product_moderation', system: aiReviewSystem(rules.aiInstructions), messages: [{ role: 'user', content: withInput('The product to check and the platform lists:', input) }], temperature: 0, maxTokens: 600, timeoutMs }),
      );
      model = r.model.label;
      answer = parseAiReview(r.value.text);
      this.log.log({ itemId: item.id, workspaceId: item.workspaceId, provider: r.model.provider, model: r.model.modelId, usedFallback: r.usedFallback, inputTokens: r.value.usage.inputTokens, outputTokens: r.value.usage.outputTokens, latencyMs: Date.now() - started, verdict: answer?.verdict ?? null }, 'moderation-ai-review: model answered');
    } catch (e) {
      // the breaker already counts a provider failure; no model configured is the same for the product: a person decides
      if (e instanceof AiProviderError || (e instanceof AppException && e.code === 'AGENT_MODEL_UNAVAILABLE')) {
        this.log.warn({ itemId: item.id, err: String(e) }, 'moderation-ai-review: no model answered, the product waits for a person');
        return 'unavailable';
      }
      throw e;
    }
    if (!answer) {
      this.log.warn({ itemId: item.id }, 'moderation-ai-review: unreadable answer, the product waits for a person');
      return 'unreadable';
    }

    const outcome = await prisma.$transaction((db) => this.apply(db as Tx, item, answer, { model, local, autoDecide: !!rules.aiAutoDecide }));
    if (outcome.audit) await this.audit.write(outcome.audit);
    return outcome.result;
  }

  /** Keeps the opinion on the item and applies the decision, under a lock on the item (two runs: the second one finds it read). */
  private async apply(tx: Tx, queued: ModerationItem & { productId: string }, answer: AiReviewAnswer, o: { model: string; local: PrescreenResult; autoDecide: boolean }): Promise<{ result: AiReviewOutcome; audit?: Parameters<AuditService['write']>[0] }> {
    await tx.$queryRaw`SELECT 1 FROM "ModerationItem" WHERE "id" = ${queued.id}::uuid FOR UPDATE`;
    const item = await tx.moderationItem.findUnique({ where: { id: queued.id } });
    if (!this.readable(item, queued.contentVersion)) return { result: 'skipped' };
    const product = await tx.product.findFirst({ where: { id: item.productId }, select: { id: true, name: true, moderationItemId: true } });
    if (!product || product.moderationItemId !== item.id) return { result: 'skipped' };
    const ws = await tx.workspace.findUnique({ where: { id: item.workspaceId }, select: { trustLevel: true } });
    const decision = aiDecision({ autoDecide: o.autoDecide, verdict: answer.verdict, banned: false, localScore: o.local.aiScore, trustLevel: ws?.trustLevel ?? 'new' });
    const decided: ModerationAiOpinion['decided'] = decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : null;
    const opinion: ModerationAiOpinion = { verdict: answer.verdict, reason: answer.reason, found: answer.found, at: new Date().toISOString(), model: o.model, decided };
    const base = {
      aiScore: scoreWithVerdict(o.local.aiScore, answer.verdict),
      aiFlags: [...localFlagsOf(item.aiFlags), aiOpinionFlag(opinion, item.contentVersion)] as unknown as Prisma.InputJsonValue,
    };
    const auditOf = (action: 'approve' | 'reject', after: Record<string, unknown>) => ({ actorType: 'ai' as const, action: `moderation.${action}`, entity: 'ModerationItem', entityId: item.id, workspaceId: item.workspaceId, after: { ...after, verdict: answer.verdict, model: o.model }, reason: answer.reason });

    if (decision === 'approve') {
      // went live without a moderator: listed in « Auto-approuvés », where a moderator can still remove it
      await tx.moderationItem.update({ where: { id: item.id }, data: { ...base, status: 'auto_approved', decidedAt: new Date() } });
      await this.hook.markApproved(tx, item, { notify: true });
      await this.hook.emitQueue(tx);
      return { result: 'approved', audit: auditOf('approve', { status: 'auto_approved' }) };
    }
    if (decision === 'reject') {
      // the shop is told as for a moderator's refusal (status, reason, notification) and can contest it the same way
      const rejectedFields = aiRejectedFields(answer.found);
      const motif = answer.found.length && answer.found.every((f) => f.kind === 'protected_brand') ? ('counterfeit' as const) : ('prohibited' as const);
      await tx.moderationItem.update({ where: { id: item.id }, data: { ...base, status: 'rejected', decidedAt: new Date(), decision: motif, reasonTemplateKey: AI_REJECT_RULE, merchantMessage: answer.reason, rejectedFields } });
      await tx.product.update({ where: { id: product.id }, data: { moderationStatus: 'rejected' } });
      await this.hook.emitProduct(tx, item.workspaceId, product.id, 'rejected');
      await this.notifications.emit(tx, { type: 'product_rejected', workspaceId: item.workspaceId, target: { roles: ['owner', 'admin'] }, key: `product_rejected:${item.id}`, data: { productId: product.id, name: product.name, decision: motif, rejectedFields, message: answer.reason } });
      await this.hook.emitQueue(tx);
      return { result: 'rejected', audit: auditOf('reject', { status: 'rejected', decision: motif, rejectedFields }) };
    }
    await tx.moderationItem.update({ where: { id: item.id }, data: base });
    await this.hook.emitQueue(tx);
    return { result: 'opinion' };
  }
}
