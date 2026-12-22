// D36 / 04 §12 — product moderation, merchant side + the decision primitives shared with the admin queue (M10).
// Client row 71 (meeting with Djaber and Zakaria, owner 13/12): the platform checks a product ONCE, at its creation. A change of a product
// already validated is live at once (`checkedProducts` ⇒ `auto_approved`, seen afterwards in the admin « Échantillon » tab); only a word of the
// platform lists still refuses it. A product never validated, refused, sent back or removed by a moderator waits for a decision as before.
// A `ModerationItem` is written when a product is created and each time a customer-visible part changes (name,
// description, category, a new picture, a new / renamed variant — never a price, PV 08/11), at the save of the change. The pre-screen (`ModerationPrescreenService`, free and local) scores it at
// once: a platform banned word (whole word) ⇒ rejected by the system; `aiScore ≥ 0.9 ∧ trustLevel ∈ {standard, trusted} ∧
// category not sensitive ∧ no unreviewed variant` ⇒ approved (snapshot live), otherwise
// the item waits in the human queue (ADM-10) while the last approved snapshot keeps selling (AI catalogue). When the
// inline pre-screen fails the item stays pending with `prescreen_unavailable` and the `moderation-prescreen` job retries.
// Client point D16 (owner decision 22/12): an item that still waits after the local rules is read by an AI model
// (`moderation_policy.aiReview`, on by default) — the job `moderation-ai-review` is queued here through the outbox and run by
// `ModerationAiService`, which keeps the opinion on the item and, when the platform lets the AI decide alone, decides.
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Prisma, prisma, TenantContext, type ModerationItem, type ModerationSource, type Tx } from '@djaber/db';
import type { ModerationAiFlagView, ModerationDetailView } from '@djaber/shared';
import { AppException, notFound, validationError } from '../../core/errors/app.exception';
import { viewerLocale } from '../../core/i18n/viewer-locale';
import { I18nService } from '../../core/i18n/i18n.service';
import { originSessionId } from '../../core/tenancy/tenant.guard';
import { OutboxService } from '../../core/outbox/outbox.service';
import { ProcessorRegistry } from '../../core/queue/processor.registry';
import { QueueOutbox } from '../../core/queue/queue.outbox';
import { algiersClock, algiersDay } from '../../core/time/algiers';
import { AdminNotifier } from '../notifications/admin-notifier.service';
import { NotificationProducer, groupNames } from '../notifications/notification.producer';
import { imageToken } from './approved-content';
import { AI_REVIEW_JOB, AI_REVIEW_QUEUE, aiOpinionOf, aiReviewJobId, localFlagsOf } from './moderation-ai';
import { autoRejectedIn, autoRejectionOf, autoRuleOf } from './moderation-message';
import { ModerationPrescreenService, type BannedHit, type PrescreenResult } from './moderation-prescreen.service';

export type ModeratedFields = { name: string; description: string | null; categoryId: string | null; price: number };

/**
 * 04 §12 "Trigger": name, description or category. Stock, unit, keywords, … never — nor the price since PV 08/11 (« la
 * modification du prix ne doit pas être soumise à une validation super admin, seulement admin »): the shop's Owner / Admin
 * (`catalog.write`) set it and it is live at once, for the AI too.
 */
export const needsReview = (before: ModeratedFields, after: ModeratedFields): boolean =>
  before.name !== after.name || (before.description ?? '') !== (after.description ?? '') || before.categoryId !== after.categoryId;

export type SnapshotVariant = { id: string; name: string; price: number };

/**
 * Tester report 25/10 UX-001 / UX-003 / UX-007: what in the product as saved now differs from the last version sent to
 * moderation (`snapshot`): the fields of `needsReview`, a picture that was not in it, a variant that was not in it or
 * renamed (a new price never, PV 08/11). Removing a picture or a variant never needs a review. A snapshot written before variants were kept
 * (`variants` absent) only compares the fields and the pictures.
 */
export const contentChanged = (snapshot: Snapshot, now: Snapshot): boolean => {
  if (needsReview({ name: snapshot.title, description: snapshot.description, categoryId: snapshot.categoryId, price: snapshot.price }, { name: now.title, description: now.description, categoryId: now.categoryId, price: now.price })) return true;
  const seen = new Set((snapshot.images ?? []).map(imageToken));
  if (now.images.some((u) => !seen.has(imageToken(u)))) return true;
  if (!snapshot.variants) return false;
  const before = new Map(snapshot.variants.map((v) => [v.id, v]));
  return (now.variants ?? []).some((v) => {
    const b = before.get(v.id);
    return !b || b.name !== v.name;
  });
};

/**
 * Tester log 26/10 UX-034: the variants of `now` a moderator has not approved yet — new, renamed or shown again since the
 * approved snapshot (a new price is not reviewed, PV 08/11). An approved snapshot written before variants were kept counts every variant as new.
 * A product never approved has no reference (its variants are reviewed with it).
 */
export const unreviewedVariants = (approved: Snapshot | null | undefined, now: Snapshot | null | undefined): string[] => {
  if (!approved || !now?.variants?.length) return [];
  const before = new Map((approved.variants ?? []).map((v) => [v.id, v]));
  return now.variants.filter((v) => {
    const b = before.get(v.id);
    return !b || b.name !== v.name;
  }).map((v) => v.name);
};

const OPEN_HOUR = 9;
const CLOSE_HOUR = 18;
const isBusinessDay = (weekday: number) => weekday <= 4; // Sunday (0) … Thursday (4)

/** 04 §12 "SLA": 2 business hours, Sun–Thu 09:00–18:00 Africa/Algiers (created 17:30 ⇒ due next business day 10:30). */
export const moderationSlaDueAt = (from: Date, minutes = 120): Date => {
  let t = new Date(from.getTime());
  let left = minutes;
  for (let guard = 0; guard < 40 && left > 0; guard++) {
    const c = algiersClock(t);
    const minuteOfDay = c.hour * 60 + c.minute;
    if (!isBusinessDay(c.weekday) || minuteOfDay >= CLOSE_HOUR * 60) {
      // jump to 09:00 of the next day
      t = new Date(t.getTime() + (24 * 60 - minuteOfDay + OPEN_HOUR * 60) * 60_000);
      continue;
    }
    if (minuteOfDay < OPEN_HOUR * 60) {
      t = new Date(t.getTime() + (OPEN_HOUR * 60 - minuteOfDay) * 60_000);
      continue;
    }
    const usable = Math.min(left, CLOSE_HOUR * 60 - minuteOfDay);
    t = new Date(t.getTime() + usable * 60_000);
    left -= usable;
  }
  t.setUTCSeconds(0, 0);
  return t;
};

export const APPEAL_WINDOW_MS = 7 * 24 * 3600 * 1000;
/** 04 §12: the appeal is decided within 24 h. */
export const APPEAL_DECISION_MS = 24 * 3600 * 1000;
const PRESCREEN_UNAVAILABLE: ModerationAiFlagView = { code: 'prescreen_unavailable', message: 'prescreen_unavailable' };

type Snapshot = { title: string; description: string | null; price: number; categoryId: string | null; images: string[]; variants?: SnapshotVariant[] };

@Injectable()
export class ModerationHookService implements OnModuleInit {
  private readonly log = new Logger(ModerationHookService.name);
  constructor(
    private readonly outbox: OutboxService,
    private readonly prescreen: ModerationPrescreenService,
    private readonly queue: QueueOutbox,
    private readonly registry: ProcessorRegistry,
    private readonly notifications: NotificationProducer,
    private readonly i18n: I18nService,
    private readonly admins: AdminNotifier,
  ) {}

  onModuleInit() {
    // 03-events §3 `jobs / moderation-prescreen` — retry of a failed inline pre-screen (attempts 3, then the flag stays)
    this.registry.register('jobs', 'moderation-prescreen', (d: { itemId: string; workspaceId: string }, job) => this.runPrescreenJob(d.itemId, (job?.attemptsMade ?? 0) + 1), { concurrency: 2 });
  }

  /** Admin room counters (contract §5 `moderation.queue { pending, urgent }`). */
  async emitQueue(tx: Tx | typeof prisma) {
    const [pending, urgent] = await TenantContext.runSystem(() =>
      Promise.all([tx.moderationItem.count({ where: { status: 'pending' } }), tx.moderationItem.count({ where: { status: 'pending', priority: 'urgent' } })]),
    );
    await this.outbox.ws(tx, 'admin:platform', 'moderation.queue', { pending, urgent }, `moderation.queue:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`);
  }

  private async trustOf(tx: Tx | typeof prisma, workspaceId: string) {
    const ws = await tx.workspace.findUnique({ where: { id: workspaceId }, select: { trustLevel: true } });
    return ws?.trustLevel ?? 'new';
  }

  /** Product goes live with the approved snapshot; product.updated + moderation.updated + grouped `product.approved`. */
  async markApproved(tx: Tx, item: Pick<ModerationItem, 'id' | 'workspaceId' | 'productId' | 'snapshot'>, o: { notify: boolean }) {
    if (!item.productId) return;
    const product = await tx.product.update({ where: { id: item.productId }, data: { moderationStatus: 'approved', approvedSnapshot: item.snapshot as Prisma.InputJsonValue } });
    await this.emitProduct(tx, item.workspaceId, item.productId, 'approved');
    if (o.notify) {
      await this.notifications.emit(tx, {
        type: 'product_approved',
        workspaceId: item.workspaceId,
        target: { roles: ['owner', 'admin'] },
        // journey 16/11 J05-15: one event per product, grouped per day (the count of the day's notification grows)
        key: `product_approved:${item.workspaceId}:${algiersDay()}:${item.productId}`,
        group: `product_approved:${item.workspaceId}:${algiersDay()}`,
        // 03 §15 « listing the products » (UX-128): the names, kept per product so the day's notification can grow
        data: { productIds: [item.productId], count: 1, nameById: { [item.productId]: product.name }, names: product.name },
      });
    }
  }

  async emitProduct(tx: Tx, workspaceId: string, productId: string, status: string) {
    await this.outbox.ws(tx, `ws:${workspaceId}`, 'moderation.updated', { id: productId, productId, status });
    // outbound webhook `product.moderation_changed` (api-contract §6, D36)
    await this.outbox.enqueue(tx, { topic: 'webhook', key: `product.moderation_changed:${productId}:${status}:${Date.now()}`, workspaceId, payload: { event: 'product.moderation_changed', workspaceId, data: { productId, status } } });
    // 03-events §2 full `product.updated` shape (same as StockService.emitProductUpdated)
    const p = await tx.product.findFirst({
      where: { id: productId },
      select: { id: true, stock: true, minStock: true, trackStock: true, isActive: true, moderationStatus: true, deletedAt: true, variants: { where: { deletedAt: null, isActive: true }, select: { stock: true, minStock: true } } },
    });
    if (!p) return;
    const lowStock = p.trackStock && ((p.stock ?? 0) <= p.minStock || p.variants.some((v) => v.stock <= v.minStock));
    await this.outbox.ws(tx, `ws:${workspaceId}`, 'product.updated', { id: p.id, product: { id: p.id, stock: p.stock, isActive: p.isActive, moderationStatus: p.moderationStatus, lowStock, archived: !!p.deletedAt }, originSessionId: originSessionId() });
  }

  /** Client row 71: the products validated once and whose last decision is still that validation — their changes are not reviewed again. */
  private async checkedProducts(tx: Tx, productIds: string[]): Promise<Set<string>> {
    const live = await tx.product.findMany({ where: { id: { in: productIds }, approvedSnapshot: { not: Prisma.AnyNull } }, select: { id: true } });
    if (!live.length) return new Set();
    const last = await tx.moderationItem.findMany({
      where: { productId: { in: live.map((p) => p.id) }, type: 'product', status: { not: 'pending' } },
      orderBy: [{ contentVersion: 'desc' }, { decidedAt: 'desc' }],
      distinct: ['productId'],
      select: { productId: true, status: true },
    });
    const refused = new Set(last.filter((m) => m.status !== 'approved' && m.status !== 'auto_approved').map((m) => m.productId));
    return new Set(live.map((p) => p.id).filter((id) => !refused.has(id)));
  }

  /**
   * D16: the AI reading of an item that still waits after the local rules — one job per item and content version (the outbox
   * key is the job id: queued twice ⇒ once).
   */
  private async queueAiReview(tx: Tx, itemId: string, workspaceId: string, contentVersion: number) {
    await this.queue.add(tx, AI_REVIEW_QUEUE, AI_REVIEW_JOB, { itemId, workspaceId, contentVersion }, aiReviewJobId(itemId, contentVersion), { attempts: 3, backoff: { type: 'exponential', delay: 30_000 } });
  }

  /**
   * Applies a pre-screen result to a pending item: rejected at once on a platform banned word, auto-approved, or left in
   * the human queue. A change of a product already validated is approved (client row 71), its new variants are only named.
   */
  private async applyPrescreen(tx: Tx, item: ModerationItem, r: PrescreenResult, trust: string): Promise<'approved' | 'pending' | 'rejected'> {
    const snapshot = { ...(item.snapshot as Record<string, unknown>), marketReference: r.marketReference, sensitive: r.sensitive };
    if (r.banned) {
      await this.rejectBanned(tx, item, r, r.banned, snapshot);
      return 'rejected';
    }
    const approvedRef = item.productId ? (await tx.product.findFirst({ where: { id: item.productId }, select: { approvedSnapshot: true } }))?.approvedSnapshot : null;
    const variants = unreviewedVariants(approvedRef as Snapshot | null, item.snapshot as Snapshot | null);
    const flags = variants.length ? [...r.aiFlags, { code: 'new_variant', message: variants.join(', '), field: 'variants' }] : r.aiFlags;
    const checked = !!item.productId && (await this.checkedProducts(tx, [item.productId])).has(item.productId);
    const approve = checked || ModerationPrescreenService.autoApprove(r, trust);
    await tx.moderationItem.update({
      where: { id: item.id },
      data: {
        aiScore: r.aiScore,
        aiFlags: flags as unknown as Prisma.InputJsonValue,
        snapshot: snapshot as Prisma.InputJsonValue,
        ...(approve ? { status: 'auto_approved', decidedAt: new Date() } : {}),
      },
    });
    // the merchant is told of a validation they were waiting for, not of their own change
    if (approve) await this.markApproved(tx, { ...item, snapshot: snapshot as Prisma.JsonValue }, { notify: !checked });
    return approve ? 'approved' : 'pending';
  }

  /**
   * UX-034: a word of the platform lists ⇒ the item is rejected by the system (no reviewer, decision `prohibited`), with the
   * reason in the shop's language; the product is hidden like after a moderator's rejection and the merchant is notified
   * (in-app + e-mail + push). The appeal stays open, so a wrong match reaches a moderator.
   * MOD-031 (21/12): a hit of « Catégories interdites » has its own rule code and sentence (`autoRejectionOf`) — it read
   * « « {word} » est un mot interdit », which sent the merchant looking for a word to remove when the category was the cause.
   */
  private async rejectBanned(tx: Tx, item: ModerationItem, r: PrescreenResult, hit: BannedHit, snapshot: Record<string, unknown>) {
    const ws = await tx.workspace.findUnique({ where: { id: item.workspaceId }, select: { locale: true } });
    const locale = ws?.locale ?? 'fr';
    const field = this.i18n.t(locale, `products.form.moderation.field.${hit.field}`);
    // the category the merchant chose, by its own name (the sentence of a forbidden category names it)
    const category = hit.code === 'prohibited_category' && hit.field === 'categoryId' && item.productId ? ((await tx.product.findFirst({ where: { id: item.productId }, select: { category: { select: { name: true } } } }))?.category?.name ?? null) : null;
    const refusal = autoRejectionOf(hit, category);
    await tx.moderationItem.update({
      where: { id: item.id },
      data: {
        aiScore: r.aiScore,
        aiFlags: r.aiFlags as unknown as Prisma.InputJsonValue,
        snapshot: snapshot as Prisma.InputJsonValue,
        status: 'rejected',
        decidedAt: new Date(),
        decision: 'prohibited',
        reasonTemplateKey: refusal.rule,
        merchantMessage: this.i18n.t(locale, refusal.key, { word: hit.word, field, category: refusal.category }),
        rejectedFields: [hit.field],
      },
    });
    if (!item.productId) return;
    const product = await tx.product.findFirst({ where: { id: item.productId }, select: { id: true, name: true, moderationItemId: true } });
    if (!product || product.moderationItemId !== item.id) return;
    await tx.product.update({ where: { id: product.id }, data: { moderationStatus: 'rejected' } });
    await this.emitProduct(tx, item.workspaceId, product.id, 'rejected');
    await this.notifications.emit(tx, { type: 'product_rejected', workspaceId: item.workspaceId, target: { roles: ['owner', 'admin'] }, key: `product_rejected:${item.id}`, data: { productId: product.id, name: product.name, decision: 'prohibited', rejectedFields: [hit.field] } });
  }

  /**
   * Creates the item of the product's next content version and pre-screens it. Runs in the caller's transaction.
   * One open item per product (04 §12): while an item is still pending, a new change refreshes it in place (new snapshot
   * and content version, pre-screen re-run; submission time, SLA and assignee kept) instead of adding a row to the queue.
   */
  /** The customer-visible content of a product as it is now (the shape of a moderation snapshot). */
  private async contentOf(tx: Tx, productId: string) {
    const p = await tx.product.findFirst({
      where: { id: productId },
      include: {
        images: { orderBy: { sortOrder: 'asc' }, select: { id: true, url: true } },
        variants: { where: { deletedAt: null, isActive: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, name: true, price: true } },
        moderationItems: { where: { type: 'product' }, orderBy: { contentVersion: 'desc' }, take: 1, select: { contentVersion: true, snapshot: true } },
      },
    });
    if (!p) throw notFound();
    const snapshot: Snapshot = { title: p.name, description: p.description, price: p.price, categoryId: p.categoryId, images: p.images.map((i) => i.url), variants: p.variants.map((v) => ({ id: v.id, name: v.name, price: v.price })) };
    return { p, snapshot };
  }

  /**
   * Submits the product when what it shows now differs from the last version sent to moderation (`contentChanged`) — the
   * save of the product form (`POST /products/:id/submit-changes`), a variant written, a field update. `force`: the caller
   * already knows a moderated field changed. A product never sent to moderation is submitted. Returns true when submitted.
   */
  async submitIfChanged(tx: Tx, productId: string, source: ModerationSource = 'update', o: { force?: boolean } = {}): Promise<boolean> {
    const { p, snapshot } = await this.contentOf(tx, productId);
    const last = p.moderationItems[0]?.snapshot as Snapshot | undefined;
    const reference = p.moderationStatus === 'approved' && p.approvedSnapshot ? (p.approvedSnapshot as unknown as Snapshot) : last;
    if (!o.force && reference && !contentChanged(reference, snapshot)) return false;
    await this.submit(tx, productId, source);
    return true;
  }

  async submit(tx: Tx, productId: string, source: ModerationSource) {
    const { p, snapshot } = await this.contentOf(tx, productId);
    const last = p.moderationItems[0]?.contentVersion ?? 0;
    const contentVersion = Math.max(p.contentVersion, last + 1);
    const now = new Date();
    const open = await tx.moderationItem.findFirst({ where: { productId: p.id, type: 'product', status: 'pending' }, orderBy: { submittedAt: 'desc' }, select: { id: true } });
    // older duplicates written before this rule (several pending rows for one product) are dropped: never decided, no appeal
    if (open) await tx.moderationItem.deleteMany({ where: { productId: p.id, type: 'product', status: 'pending', id: { not: open.id } } });
    const item = open
      ? await tx.moderationItem.update({
          where: { id: open.id },
          data: { contentVersion, snapshot: snapshot as unknown as Prisma.InputJsonValue, aiScore: null, aiFlags: [] },
        })
      : await tx.moderationItem.create({
          data: {
            workspaceId: p.workspaceId,
            type: 'product',
            productId: p.id,
            contentVersion,
            snapshot: snapshot as unknown as Prisma.InputJsonValue,
            status: 'pending',
            aiFlags: [],
            slaDueAt: moderationSlaDueAt(now),
            submittedAt: now,
            source,
          } as Prisma.ModerationItemUncheckedCreateInput,
        });
    // pending until decided; a previously approved snapshot keeps selling (approvedSnapshot untouched)
    await tx.product.update({ where: { id: p.id }, data: { moderationItemId: item.id, moderationStatus: 'pending', contentVersion } });
    let status: 'approved' | 'pending' | 'rejected' = 'pending';
    let aiReview = false;
    try {
      const r = await this.prescreen.prescreenProduct(tx, p.id);
      status = await this.applyPrescreen(tx, item, r, await this.trustOf(tx, p.workspaceId));
      aiReview = !!r.aiReview;
    } catch (err) {
      this.log.warn({ itemId: item.id, err: (err as Error).message }, 'inline pre-screen failed, job queued');
      await tx.moderationItem.update({ where: { id: item.id }, data: { aiScore: null, aiFlags: [PRESCREEN_UNAVAILABLE] as unknown as Prisma.InputJsonValue } });
      await this.queue.add(tx, 'jobs', 'moderation-prescreen', { itemId: item.id, workspaceId: p.workspaceId }, `moderation-prescreen:${item.id}`, { attempts: 3, backoff: { type: 'exponential', delay: 30_000 } });
    }
    if (status === 'pending') {
      await this.emitProduct(tx, p.workspaceId, p.id, 'pending');
      // owner request 09/11: the moderators are told of every product waiting for them
      const shop = await tx.workspace.findUnique({ where: { id: p.workspaceId }, select: { name: true } });
      await this.admins.notify(tx, { kind: 'moderation_pending', key: `moderation_pending:${item.id}:${contentVersion}`, params: { workspace: shop?.name ?? '—', product: p.name }, ids: { workspaceId: p.workspaceId, itemId: item.id } });
      if (aiReview) await this.queueAiReview(tx, item.id, p.workspaceId, contentVersion);
    }
    if (status !== 'approved') await this.emitQueue(tx);
    return { ...item, status: status === 'approved' ? ('auto_approved' as const) : status === 'rejected' ? ('rejected' as const) : ('pending' as const) };
  }

  /** `jobs / moderation-prescreen`: re-runs the pre-screen of a still-pending item (idempotent: decided items are skipped). */
  async runPrescreenJob(itemId: string, attempt: number) {
    const item = await TenantContext.runSystem(() => prisma.moderationItem.findUnique({ where: { id: itemId } }));
    if (!item || item.status !== 'pending' || !item.productId) return { skipped: true };
    await TenantContext.runAs(item.workspaceId, () =>
      prisma.$transaction(async (db) => {
        const tx = db as Tx;
        const r = await this.prescreen.prescreenProduct(tx, item.productId!);
        const status = await this.applyPrescreen(tx, item, r, await this.trustOf(tx, item.workspaceId));
        if (status !== 'approved') await this.emitQueue(tx);
        if (status === 'pending' && r.aiReview) await this.queueAiReview(tx, item.id, item.workspaceId, item.contentVersion);
      }),
    );
    return { attempt };
  }

  /** Import commit: one item per created product, inserted in one statement, then pre-screened in bulk. */
  async submitMany(tx: Tx, productIds: string[], source: ModerationSource) {
    if (!productIds.length) return;
    const ws = TenantContext.workspaceId();
    const now = new Date();
    const due = moderationSlaDueAt(now);
    // one open item per product (see `submit`): a bulk resubmission replaces the products' undecided items
    await tx.$executeRaw`
      DELETE FROM "ModerationItem" WHERE "workspaceId" = ${ws}::uuid AND "type" = 'product'::"ModerationItemType"
        AND "status" = 'pending'::"ModerationItemStatus" AND "productId" = ANY(${productIds}::uuid[])`;
    await tx.$executeRaw`
      INSERT INTO "ModerationItem" ("id","workspaceId","type","productId","contentVersion","snapshot","status","aiFlags","priority","slaDueAt","submittedAt","source","rejectedFields")
      SELECT uuid_generate_v7(), p."workspaceId", 'product'::"ModerationItemType", p."id", p."contentVersion",
             jsonb_build_object('title', p."name", 'description', p."description", 'price', p."price", 'categoryId', p."categoryId",
               'images', COALESCE((SELECT jsonb_agg(i."url" ORDER BY i."sortOrder") FROM "ProductImage" i WHERE i."productId" = p."id"), '[]'::jsonb),
               'variants', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', v."id", 'name', v."name", 'price', v."price") ORDER BY v."createdAt", v."id") FROM "ProductVariant" v WHERE v."productId" = p."id" AND v."deletedAt" IS NULL AND v."isActive"), '[]'::jsonb)),
             'pending'::"ModerationItemStatus", '[]'::jsonb, 'normal'::"ModerationPriority", ${due}, ${now}, ${source}::"ModerationSource", ARRAY[]::text[]
      FROM "Product" p WHERE p."workspaceId" = ${ws}::uuid AND p."id" = ANY(${productIds}::uuid[])`;
    await tx.$executeRaw`
      UPDATE "Product" p SET "moderationItemId" = m."id", "moderationStatus" = 'pending'::"ModerationStatusProduct"
      FROM "ModerationItem" m
      WHERE m."productId" = p."id" AND m."contentVersion" = p."contentVersion" AND p."workspaceId" = ${ws}::uuid AND p."id" = ANY(${productIds}::uuid[])`;
    await this.prescreenMany(tx, ws, productIds);
  }

  /** Scores every current item of these products and applies the decisions with two statements. */
  private async prescreenMany(tx: Tx, ws: string, productIds: string[]) {
    const trust = await this.trustOf(tx, ws);
    const items = await tx.moderationItem.findMany({ where: { productId: { in: productIds }, status: 'pending', currentOf: { isNot: null } } });
    if (!items.length) return;
    let scored: { item: ModerationItem; r: PrescreenResult }[] = [];
    try {
      const rules = await this.prescreen.rules(tx);
      for (const item of items) scored.push({ item, r: await this.prescreen.prescreenProduct(tx, item.productId!, rules) });
    } catch (err) {
      this.log.warn({ err: (err as Error).message }, 'bulk pre-screen failed, jobs queued');
      scored = [];
      for (const item of items) {
        await tx.moderationItem.update({ where: { id: item.id }, data: { aiFlags: [PRESCREEN_UNAVAILABLE] as unknown as Prisma.InputJsonValue } });
        await this.queue.add(tx, 'jobs', 'moderation-prescreen', { itemId: item.id, workspaceId: ws }, `moderation-prescreen:${item.id}`, { attempts: 3, backoff: { type: 'exponential', delay: 30_000 } });
      }
    }
    // UX-034: a platform banned word rejects the item at once (rare in an import: one by one)
    for (const s of scored.filter((x) => x.r.banned)) await this.rejectBanned(tx, s.item, s.r, s.r.banned!, { ...(s.item.snapshot as Record<string, unknown>), marketReference: s.r.marketReference, sensitive: s.r.sensitive });
    scored = scored.filter((x) => !x.r.banned);
    if (scored.length) {
      const now = new Date();
      const checked = await this.checkedProducts(tx, scored.map((s) => s.item.productId!));
      const approves = (s: (typeof scored)[number]) => checked.has(s.item.productId!) || ModerationPrescreenService.autoApprove(s.r, trust);
      const approved = scored.filter(approves);
      const ids = scored.map((s) => s.item.id);
      const scores = scored.map((s) => s.r.aiScore);
      const flags = scored.map((s) => JSON.stringify(s.r.aiFlags));
      const extras = scored.map((s) => JSON.stringify({ marketReference: s.r.marketReference, sensitive: s.r.sensitive }));
      const approve = scored.map(approves);
      await tx.$executeRaw`
        UPDATE "ModerationItem" m SET "aiScore" = v.score, "aiFlags" = v.flags::jsonb, "snapshot" = m."snapshot" || v.extra::jsonb,
               "status" = CASE WHEN v.approve THEN 'auto_approved'::"ModerationItemStatus" ELSE m."status" END,
               "decidedAt" = CASE WHEN v.approve THEN ${now} ELSE m."decidedAt" END
        FROM unnest(${ids}::uuid[], ${scores}::numeric[], ${flags}::text[], ${extras}::text[], ${approve}::boolean[]) AS v(id, score, flags, extra, approve)
        WHERE m."id" = v.id`;
      if (approved.length) {
        const approvedIds = approved.map((s) => s.item.productId!);
        const told = approvedIds.filter((id) => !checked.has(id));
        await tx.$executeRaw`
          UPDATE "Product" p SET "moderationStatus" = 'approved'::"ModerationStatusProduct", "approvedSnapshot" = m."snapshot"
          FROM "ModerationItem" m WHERE m."id" = p."moderationItemId" AND p."workspaceId" = ${ws}::uuid AND p."id" = ANY(${approvedIds}::uuid[])`;
        const named = await tx.product.findMany({ where: { id: { in: told.slice(0, 200) } }, select: { id: true, name: true } });
        const nameById = Object.fromEntries(named.map((p) => [p.id, p.name]));
        if (told.length) await this.notifications.emit(tx, { type: 'product_approved', workspaceId: ws, target: { roles: ['owner', 'admin'] }, key: `product_approved:${ws}:${algiersDay()}:${approved[0]!.item.id}`, group: `product_approved:${ws}:${algiersDay()}`, data: { productIds: told.slice(0, 200), count: told.length, nameById, names: groupNames(told, nameById) } });
      }
      if (approved.length < scored.length) await this.emitQueue(tx);
      // D16: what still waits is read by the AI, one job per product
      for (const s of scored.filter((x) => !approves(x) && x.r.aiReview)) await this.queueAiReview(tx, s.item.id, ws, s.item.contentVersion);
    }
    // owner request 09/11: one summary for the moderators (an import can submit hundreds of products)
    const waiting = await tx.moderationItem.count({ where: { id: { in: items.map((i) => i.id) }, status: 'pending' } });
    if (waiting) {
      const shop = await tx.workspace.findUnique({ where: { id: ws }, select: { name: true } });
      await this.admins.notify(tx, { kind: 'moderation_pending_many', key: `moderation_pending_many:${ws}:${items[0]!.id}`, params: { workspace: shop?.name ?? '—', count: waiting }, ids: { workspaceId: ws } });
    }
    await this.outbox.ws(tx, `ws:${ws}`, 'moderation.updated', { id: productIds[0]!, productIds: productIds.slice(0, 200), status: 'bulk' });
  }

  /** Bulk change of a moderated field (category reassign, bulk price): next content version for every product, then one item each. */
  async resubmitMany(tx: Tx, productIds: string[], source: ModerationSource) {
    if (!productIds.length) return;
    const ws = TenantContext.workspaceId();
    await tx.$executeRaw`
      UPDATE "Product" p SET "contentVersion" = GREATEST(p."contentVersion", COALESCE((SELECT max(m."contentVersion") FROM "ModerationItem" m WHERE m."productId" = p."id"), 0)) + 1
      WHERE p."workspaceId" = ${ws}::uuid AND p."id" = ANY(${productIds}::uuid[])`;
    await this.submitMany(tx, productIds, source);
  }

  /**
   * MOD-08 / 04 §12 "Agent prompts": a saved agent configuration whose instructions contain a platform blocked word or a
   * protected brand ⇒ `ModerationItem(type=agent_prompt)` in the "Agents IA (prompts)" tab; the agent stays active unless
   * rejected. One pending item per agent (a later save refreshes it); a clean save leaves nothing.
   */
  async submitAgentPrompt(tx: Tx, agentId: string, instructions: string) {
    const flags = await this.prescreen.promptFlags(instructions);
    if (!flags.length) return null;
    const agent = await tx.agent.findFirst({ where: { id: agentId }, select: { id: true, workspaceId: true } });
    if (!agent) return null;
    const snapshot = { excerpt: instructions.slice(0, 2000) } as Prisma.InputJsonValue;
    const open = await tx.moderationItem.findFirst({ where: { agentId, type: 'agent_prompt', status: 'pending' } });
    const item = open
      ? await tx.moderationItem.update({ where: { id: open.id }, data: { snapshot, aiFlags: flags as unknown as Prisma.InputJsonValue, contentVersion: { increment: 1 } } })
      : await tx.moderationItem.create({
          data: { workspaceId: agent.workspaceId, type: 'agent_prompt', agentId, snapshot, status: 'pending', aiScore: null, aiFlags: flags as unknown as Prisma.InputJsonValue, slaDueAt: moderationSlaDueAt(new Date()), source: 'update' } as Prisma.ModerationItemUncheckedCreateInput,
        });
    await this.emitQueue(tx);
    return item;
  }

  /**
   * Owner request 11/11 (« the AI agent name should be confirmed from the admin dashboard »): the names customers read —
   * the agent's name and display name — wait for a moderator (`ModerationItem(type=agent_name)`, tab « Agents IA »).
   * Called after every save that touches an agent: names equal to the approved ones ⇒ approved, a pending request withdrawn;
   * names a moderator already refused, unchanged ⇒ they stay refused; other names ⇒ one pending item per agent (refreshed).
   * Until a name is approved the AI introduces itself with the last approved one, or with no personal name.
   */
  async syncAgentName(tx: Tx, agentId: string) {
    const a = await tx.agent.findFirst({ where: { id: agentId }, select: { id: true, workspaceId: true, name: true, displayName: true, approvedName: true, approvedDisplayName: true, nameStatus: true, deletedAt: true } });
    if (!a || a.deletedAt) return null;
    const norm = (s: string | null | undefined) => (s ?? '').trim();
    const same = (x: { name?: unknown; displayName?: unknown }) => norm(x.name as string) === norm(a.name) && norm(x.displayName as string) === norm(a.displayName);
    const open = await tx.moderationItem.findFirst({ where: { agentId, type: 'agent_name', status: 'pending' } });
    if (a.approvedName !== null && same({ name: a.approvedName, displayName: a.approvedDisplayName })) {
      if (open) await tx.moderationItem.delete({ where: { id: open.id } });
      if (a.nameStatus !== 'approved') await tx.agent.update({ where: { id: agentId }, data: { nameStatus: 'approved', nameRejectReason: null } });
      if (open) await this.emitQueue(tx);
      return null;
    }
    const snapshot = { name: a.name, displayName: a.displayName, approvedName: a.approvedName, approvedDisplayName: a.approvedDisplayName };
    if (open) {
      if (same(open.snapshot as Record<string, unknown>)) return open;
      const item = await tx.moderationItem.update({ where: { id: open.id }, data: { snapshot: snapshot as Prisma.InputJsonValue, contentVersion: { increment: 1 }, submittedAt: new Date() } });
      await this.emitQueue(tx);
      return item;
    }
    const last = await tx.moderationItem.findFirst({ where: { agentId, type: 'agent_name' }, orderBy: { submittedAt: 'desc' } });
    if (a.nameStatus === 'rejected' && last && last.status !== 'pending' && same(last.snapshot as Record<string, unknown>)) return null;
    const item = await tx.moderationItem.create({
      data: { workspaceId: a.workspaceId, type: 'agent_name', agentId, snapshot: snapshot as Prisma.InputJsonValue, status: 'pending', aiScore: null, aiFlags: [] as unknown as Prisma.InputJsonValue, slaDueAt: moderationSlaDueAt(new Date()), source: a.approvedName === null ? 'create' : 'update' } as Prisma.ModerationItemUncheckedCreateInput,
    });
    await tx.agent.update({ where: { id: agentId }, data: { nameStatus: 'pending', nameRejectReason: null } });
    const shop = await tx.workspace.findUnique({ where: { id: a.workspaceId }, select: { name: true } });
    await this.admins.notify(tx, { kind: 'moderation_pending', key: `moderation_pending:${item.id}:agent_name`, params: { workspace: shop?.name ?? '—', product: `🤖 ${norm(a.displayName) || a.name}` }, ids: { workspaceId: a.workspaceId, itemId: item.id } });
    await this.emitQueue(tx);
    return item;
  }

  // --- merchant-side reads and actions (06 §8.2) ---------------------------------------------------------------------------
  async detail(productId: string): Promise<ModerationDetailView | null> {
    const items = await prisma.moderationItem.findMany({ where: { productId, type: 'product' }, orderBy: { submittedAt: 'asc' }, include: { appeal: true } });
    const current = items[items.length - 1];
    if (!current) return null;
    const product = await prisma.product.findFirst({ where: { id: productId }, select: { moderationStatus: true } });
    const history: ModerationDetailView['history'] = [];
    for (const i of items) {
      history.push({ at: i.submittedAt.toISOString(), status: 'pending', actor: 'merchant', note: i.source });
      // D16: a decision the AI took alone is its own, never a person's nor the local rules' (`aiOpinionOf(...).decided`)
      if (i.decidedAt) history.push({ at: i.decidedAt.toISOString(), status: i.status === 'appealed' || i.status === 'appeal_rejected' ? 'rejected' : i.status, actor: i.reviewerId ? 'moderator' : aiOpinionOf(i.aiFlags)?.decided ? 'ai' : 'system', note: i.reviewerId ? i.merchantMessage : autoRejectedIn(i.merchantMessage, viewerLocale()) });
      if (i.appeal) {
        history.push({ at: i.appeal.submittedAt.toISOString(), status: 'appealed', actor: 'merchant', note: i.appeal.message });
        if (i.appeal.decidedAt) history.push({ at: i.appeal.decidedAt.toISOString(), status: i.appeal.decision === 'overturned' ? 'approved' : 'appeal_rejected', actor: 'moderator', note: i.appeal.decisionNote });
      }
    }
    const appealed = items.find((i) => i.appeal)?.appeal ?? null;
    const rejectedItem = [...items].reverse().find((i) => i.status === 'rejected' && i.decidedAt);
    const deadline = rejectedItem?.decidedAt ? new Date(rejectedItem.decidedAt.getTime() + APPEAL_WINDOW_MS) : null;
    return {
      status: product?.moderationStatus ?? 'not_required',
      changesRequested: product?.moderationStatus === 'pending' && current.status === 'changes_requested',
      submittedAt: current.submittedAt.toISOString(),
      decidedAt: current.decidedAt ? current.decidedAt.toISOString() : null,
      decision: current.decision,
      // UX-099: the system's own refusal sentence in the reader's language (a moderator's message stays as written)
      merchantMessage: current.reviewerId ? current.merchantMessage : autoRejectedIn(current.merchantMessage, viewerLocale()),
      rejectedFields: current.rejectedFields,
      // MOD-031: a forbidden category refused before 21/12 kept the banned-word rule code — named as what it is
      rules: current.reasonTemplateKey ? [(current.reviewerId ? current.reasonTemplateKey : autoRuleOf(current.reasonTemplateKey, current.rejectedFields)) ?? current.reasonTemplateKey] : [],
      history,
      appeal: {
        status: appealed ? 'used' : deadline && deadline < new Date() ? 'expired' : 'available',
        deadlineAt: appealed ? appealed.deadlineAt.toISOString() : deadline ? deadline.toISOString() : null,
        decision: appealed?.decision ?? null,
      },
    };
  }

  /** `GET /products/:id/moderation` */
  async get(productId: string) {
    const product = await prisma.product.findFirst({ where: { id: productId }, select: { id: true, moderationStatus: true, contentVersion: true } });
    if (!product) throw notFound();
    const detail = await this.detail(productId);
    const item = await prisma.moderationItem.findFirst({ where: { productId, type: 'product' }, orderBy: { submittedAt: 'desc' } });
    return {
      status: product.moderationStatus,
      changesRequested: !!detail?.changesRequested,
      contentVersion: product.contentVersion,
      item: item
        ? // D16: the AI's opinion is the moderator's — the shop reads the alerts of the local rules as before, and the reason of a refusal
          { id: item.id, status: item.status, aiFlags: localFlagsOf(item.aiFlags), decision: item.decision, merchantMessage: item.merchantMessage, rejectedFields: item.rejectedFields, slaDueAt: item.slaDueAt.toISOString(), decidedAt: item.decidedAt ? item.decidedAt.toISOString() : null }
        : null,
      history: detail?.history ?? [],
      appeal: detail?.appeal ?? null,
    };
  }

  /** `GET /moderation/summary` — banner "n produits en attente". */
  async summary() {
    const ws = TenantContext.workspaceId();
    const [groups, workspace, sellable] = await Promise.all([
      prisma.product.groupBy({ by: ['moderationStatus'], where: { deletedAt: null }, _count: { _all: true } }),
      prisma.workspace.findUnique({ where: { id: ws }, select: { trustLevel: true } }),
      // journey J02-8: the active products the AI may offer (validated, or not subject to review) — the banner says « the rest
      // keeps selling » only when there is a rest
      prisma.product.count({ where: { deletedAt: null, isActive: true, moderationStatus: { in: ['approved', 'not_required'] } } }),
    ]);
    const n = (s: string) => groups.find((g) => g.moderationStatus === s)?._count._all ?? 0;
    return { pending: n('pending'), rejected: n('rejected'), appealed: n('appealed'), sellable, trustLevel: workspace?.trustLevel ?? 'new' };
  }

  /** `POST /products/:id/resubmit` — only a rejected product (409 MODERATION_NOT_REJECTED otherwise): a new item, pre-screened. */
  /**
   * `POST /products/:id/submit-changes` — the save of the product form (tester report 25/10 UX-001): pictures are stored as
   * soon as they are added, the moderation request leaves only now, and only when the product shows something that was
   * not reviewed yet. Idempotent: a second call with nothing new submits nothing.
   */
  async submitChanges(productId: string) {
    return prisma.$transaction(async (db) => {
      const tx = db as Tx;
      const product = await tx.product.findFirst({ where: { id: productId, deletedAt: null }, select: { id: true } });
      if (!product) throw notFound();
      const submitted = await this.submitIfChanged(tx, productId);
      const after = await tx.product.findUniqueOrThrow({ where: { id: productId }, select: { moderationStatus: true } });
      return { submitted, moderationStatus: after.moderationStatus };
    });
  }

  async resubmit(productId: string) {
    return prisma.$transaction(async (db) => {
      const tx = db as Tx;
      const product = await tx.product.findFirst({ where: { id: productId, deletedAt: null }, select: { id: true, moderationStatus: true } });
      if (!product) throw notFound();
      if (product.moderationStatus !== 'rejected') throw new AppException('MODERATION_NOT_REJECTED');
      const item = await this.submit(tx, productId, 'update');
      return { moderationItemId: item.id, status: item.status === 'auto_approved' ? ('approved' as const) : item.status === 'rejected' ? ('rejected' as const) : ('pending' as const) };
    });
  }

  /** `POST /products/:id/appeal` — once per product, within 7 days of the rejection (04 §12 "Appeal"). */
  async appeal(productId: string, input: { message: string; attachmentUploadId?: string | null }) {
    const t = TenantContext.get();
    const result = await prisma.$transaction(async (db) => {
      const tx = db as Tx;
      const product = await tx.product.findFirst({ where: { id: productId, deletedAt: null }, select: { id: true, name: true, moderationStatus: true, moderationItemId: true } });
      if (!product) throw notFound();
      const used = await tx.moderationAppeal.count({ where: { item: { productId } } });
      if (used) throw new AppException('MODERATION_APPEAL_ALREADY_USED');
      const item = product.moderationItemId ? await tx.moderationItem.findFirst({ where: { id: product.moderationItemId } }) : null;
      if (product.moderationStatus !== 'rejected' || !item || item.status !== 'rejected' || !item.decidedAt) throw new AppException('MODERATION_NOT_REJECTED');
      const windowEnd = new Date(item.decidedAt.getTime() + APPEAL_WINDOW_MS);
      if (windowEnd < new Date()) throw new AppException('MODERATION_APPEAL_WINDOW_EXPIRED');
      if (input.attachmentUploadId) {
        const upload = await tx.upload.findFirst({ where: { id: input.attachmentUploadId, workspaceId: t.workspaceId, kind: 'appeal_attachment' } });
        if (!upload) throw validationError({ attachmentUploadId: 'validation.invalid' });
      }
      // the appeal is decided by a second moderator within 24 h (04 §12): deadline of the decision
      const deadlineAt = new Date(Date.now() + APPEAL_DECISION_MS);
      const appeal = await tx.moderationAppeal.create({
        data: { workspaceId: t.workspaceId, moderationItemId: item.id, message: input.message, attachmentUploadId: input.attachmentUploadId ?? null, submittedById: t.userId!, deadlineAt } as Prisma.ModerationAppealUncheckedCreateInput,
      });
      await tx.moderationItem.update({ where: { id: item.id }, data: { status: 'appealed' } });
      await tx.product.update({ where: { id: product.id }, data: { moderationStatus: 'appealed' } });
      await this.emitProduct(tx, t.workspaceId, product.id, 'appealed');
      await this.emitQueue(tx);
      const shop = await tx.workspace.findUnique({ where: { id: t.workspaceId }, select: { name: true } });
      await this.admins.notify(tx, { kind: 'moderation_appeal', key: `moderation_appeal:${appeal.id}`, params: { workspace: shop?.name ?? '—', product: product.name }, ids: { workspaceId: t.workspaceId, appealId: appeal.id } });
      return { id: appeal.id, status: 'appealed' as const, deadlineAt: deadlineAt.toISOString() };
    });
    return result;
  }
}
