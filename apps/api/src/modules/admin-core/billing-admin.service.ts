// ADM-04 plans editor (versions, impact, archive, migrate, delete — D63), ADM-05 subscriptions & invoices & manual payments
// list, ADM-15 credit packs & promo codes (D40, D57). `mark-paid` and credit grants are the M9 `AdminBillingService`.
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type {
  ActionDescriptor,
  AdminCreatePackInput,
  AdminCreatePlanInput,
  AdminCreatePromoInput,
  AdminCreateSubscriptionInput,
  AdminDiscountInput,
  AdminInvoiceRowDto,
  AdminInvoicesQuery,
  AdminMigratePlanInput,
  AdminPackPurchaseRowDto,
  AdminPacksKpis,
  AdminPatchSubscriptionInput,
  AdminPaymentRowDto,
  AdminSubscriptionKpis,
  AdminSubscriptionRowDto,
  AdminSubscriptionsQuery,
  AdminUpdatePackInput,
  AdminUpdatePlanInput,
  AdminUpdatePromoInput,
  CreditPackAdminDto,
  CreditPricingDto,
  PlanAdminDto,
  PlanImpactDto,
  PlanUpdateResultDto,
  PlanVersionDto,
  PromoCodeDto,
  PromoRedemptionRowDto,
} from '@djaber/shared';
import { Prisma, prisma, TenantContext, type CreditPack, type Plan, type PromoCode, type Tx } from '@djaber/db';
import { AuditService } from '../../core/audit/audit.service';
import { AppException, notFound } from '../../core/errors/app.exception';
import { page, toSkipTake, type Page } from '../../core/http/pagination';
import { canPlatform } from '../../core/rbac/permission-matrix';
import { StorageService } from '../../core/storage/storage.service';
import { TenantResolver } from '../../core/tenancy/tenant.resolver';
import { CURRENT_STATUSES, addCycle, isFreePlan, isPaid, lockBilling, priceOf } from '../billing/billing.util';
import { InvoiceService } from '../billing/invoice.service';
import { LimitService } from '../billing/limit.service';
import { PackService } from '../billing/pack.service';
import { PlanService } from '../billing/plan.service';
import { SubscriptionService } from '../billing/subscription.service';
import { CreditService } from '../credits/credit.service';
import { NotificationProducer } from '../notifications/notification.producer';
import { DAY, STATE_REFUSED, assertUuid, fromLocalized, adminLocale, iso, offered, pickLocal, requireReason, toLocalized, userRef, userSelect, type AdminActor } from './admin.util';
import { AdminWorkspacesService } from './workspaces.service';

const LIMIT_KEYS = ['maxPages', 'maxAgents', 'maxProducts', 'maxConversationsPerMonth', 'maxMembers', 'maxApiKeys', 'maxWebhooks', 'monthlyCredits'] as const;
/** The limits the impact of an edit counts (`impact.overLimit[].limit`) — the plan editor has one label per name (`features/admin/plans/impact.ts`). */
export const IMPACT_LIMITS = ['pages', 'agents', 'products', 'members'] as const;
const PLAN_SNAPSHOT_KEYS = ['name', 'description', 'priceMonthly', 'priceYearly', 'trialDays', ...LIMIT_KEYS, 'syncHistoryDays', 'features', 'isActive', 'isVisible', 'isFeatured', 'sortOrder'] as const;
/** A paid plan that renews within 7 days: the « Renouvellement › Sous 7 jours » filter and its card (QA 13/12 Q3) — a trial or a plan that ends is not one. */
const renewsWithin7d = (now = new Date()): Prisma.SubscriptionWhereInput => ({ status: 'active', billingCycle: { not: 'none' }, provider: { not: 'none' }, cancelAtPeriodEnd: false, currentPeriodEnd: { gte: now, lt: new Date(now.getTime() + 7 * DAY) } });
/** The billing desk's transactions pause / resume pages, agents and members too: the 5 s default was short for them (QA 13/12, « Internal error » then OK). */
const TX = { timeout: 30_000 } as const;
/** « Espace, propriétaire » of the search box, the same on the four tabs (QA 13/12: three of them searched the shop's name only). */
const shopMatches = (q: string) => [{ workspace: { name: { contains: q, mode: 'insensitive' as const } } }, { workspace: { owner: { email: { contains: q, mode: 'insensitive' as const } } } }];
/**
 * Back office V3 (spec 15 §5.5, BO-06c « À enregistrer »): the invoices that wait for a payment to be recorded — every unpaid
 * invoice (the subscriptions in dunning), and the coming renewal of a shop that pays by hand (transfer, CCP, cash).
 */
export const invoicesToRecord = (): Prisma.InvoiceWhereInput => ({ OR: [{ status: 'unpaid' }, { status: 'upcoming', subscription: { provider: 'manual' } }] });
/** `sort=-amount` ⇒ `{ key: 'amount', dir: 'desc' }` (back office V3: the sortable headers of the billing lists). */
const sortOf = (sort: string | undefined): { key: string; dir: 'asc' | 'desc' } => ({ key: (sort ?? '').replace(/^-/, ''), dir: sort?.startsWith('-') ? 'desc' : 'asc' });
/** The owner of the shop a row belongs to (back office V3: the lists are filtered by their relations). */
const ownedBy = (ownerId: string) => ({ workspace: { owner: { id: ownerId } } });
/** Two Africa/Algiers days (`YYYY-MM-DD`, both included) as an instant range. */
const betweenDays = (from?: string, to?: string) => ({ ...(from ? { gte: new Date(`${from}T00:00:00+01:00`) } : {}), ...(to ? { lt: new Date(new Date(`${to}T00:00:00+01:00`).getTime() + DAY) } : {}) });

@Injectable()
export class AdminBillingCatalogService {
  constructor(
    private readonly audit: AuditService,
    private readonly tenants: TenantResolver,
    private readonly plans: PlanService,
    private readonly packs: PackService,
    private readonly invoices: InvoiceService,
    private readonly subs: SubscriptionService,
    private readonly workspaces: AdminWorkspacesService,
    private readonly limits: LimitService,
    private readonly credits: CreditService,
    private readonly notifications: NotificationProducer,
    private readonly storage: StorageService,
  ) {}

  private async log(actor: AdminActor, action: string, entity: string, entityId: string | null, before: unknown, after: unknown, reason: string | null, workspaceId: string | null = null) {
    await this.audit.write({ workspaceId, actorType: 'admin', actorId: actor.userId, actorRole: actor.platformRole, action, entity, entityId, before, after, reason, ip: actor.ip, userAgent: actor.userAgent });
  }
  private can(actor: AdminActor) {
    return canPlatform(actor.platformRole, 'admin.billing.write');
  }
  private act(actor: AdminActor, key: string, ok = true, reasonCode = STATE_REFUSED): ActionDescriptor {
    const perm = this.can(actor);
    return perm && ok ? { key, enabled: true } : { key, enabled: false, reasonCode: perm ? reasonCode : 'FORBIDDEN' };
  }

  // =========================================================================================================================
  // plans
  // =========================================================================================================================
  private async subscriberCounts(): Promise<Map<string, number>> {
    const rows = await prisma.subscription.groupBy({ by: ['planId'], where: { status: { in: [...CURRENT_STATUSES] } }, _count: { _all: true } });
    return new Map(rows.map((r) => [r.planId, r._count._all]));
  }

  private planDto(p: Plan, subscribers: number, actor: AdminActor): PlanAdminDto {
    return {
      ...this.plans.toDto(p, adminLocale()),
      nameI18n: fromLocalized(p.name),
      descriptionI18n: fromLocalized(p.description),
      version: p.version,
      isActive: p.isActive,
      isVisible: p.isVisible,
      archivedAt: iso(p.archivedAt),
      subscribers,
      maxApiKeys: p.maxApiKeys,
      maxWebhooks: p.maxWebhooks,
      syncHistoryDays: p.syncHistoryDays,
      features: p.features,
      sortOrder: p.sortOrder,
      // ADMIN-05 (UX-060): an action the plan's state refuses (edit an archived plan — restore it, archive / delete the free
      // plan, migrate a plan nobody uses) is not offered; « Supprimer » stays greyed while subscribers remain (PLAN_IN_USE)
      actions: offered([
        this.act(actor, 'edit', !p.archivedAt),
        this.act(actor, 'duplicate'),
        p.archivedAt ? this.act(actor, 'restore') : this.act(actor, 'archive', p.slug !== 'free'),
        this.act(actor, 'migrate', subscribers > 0),
        { ...this.act(actor, 'delete', subscribers === 0 && p.slug !== 'free', subscribers > 0 ? 'PLAN_IN_USE' : STATE_REFUSED), ...(subscribers > 0 && this.can(actor) ? { reasonParams: { count: subscribers } } : {}) },
      ]),
    };
  }

  async listPlans(actor: AdminActor): Promise<PlanAdminDto[]> {
    const [rows, counts] = await Promise.all([prisma.plan.findMany({ orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { sortOrder: 'asc' }, { priceMonthly: 'asc' }] }), this.subscriberCounts()]);
    return rows.map((p) => this.planDto(p, counts.get(p.id) ?? 0, actor));
  }

  private async planOr404(id: string) {
    assertUuid(id);
    const p = await prisma.plan.findUnique({ where: { id } });
    if (!p) throw new AppException('PLAN_NOT_FOUND');
    return p;
  }

  async getPlan(id: string, actor: AdminActor) {
    const p = await this.planOr404(id);
    return this.planDto(p, (await this.subscriberCounts()).get(p.id) ?? 0, actor);
  }

  private snapshot(p: Plan) {
    return Object.fromEntries(PLAN_SNAPSHOT_KEYS.map((k) => [k, (p as Record<string, unknown>)[k]]));
  }

  /**
   * 05 `Plan.isFeatured (one)`, form hint « un seul » (21/12: duplicating the « Populaire » plan made a second one): the
   * plan that takes the flag is the only one — it leaves the others. A display flag: the other plans get no new version
   * (their subscribers' renewal follows `Plan.version`); their slugs go to the audit line of the change.
   */
  private async soleFeatured(db: Tx, exceptId?: string): Promise<string[]> {
    const others = await db.plan.findMany({ where: { isFeatured: true, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true, slug: true } });
    if (others.length) await db.plan.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { isFeatured: false } });
    return others.map((o) => o.slug);
  }

  async createPlan(input: AdminCreatePlanInput, actor: AdminActor) {
    if (!LIMIT_KEYS.some((k) => ((input as Record<string, unknown>)[k] as number | undefined) !== undefined && ((input as Record<string, unknown>)[k] as number) !== 0)) {
      throw new AppException('VALIDATION_ERROR', {}, { maxPages: 'validation.range' });
    }
    if (await prisma.plan.findUnique({ where: { slug: input.slug } })) throw new AppException('PLAN_SLUG_TAKEN', {}, { slug: 'validation.taken' });
    let unfeatured: string[] = [];
    const p = await prisma.$transaction(async (db) => {
      if (input.isFeatured) unfeatured = await this.soleFeatured(db as Tx);
      const row = await db.plan.create({
        data: {
          slug: input.slug,
          name: toLocalized(input.name)!,
          description: toLocalized(input.description) ?? { fr: '', ar: '', en: '' },
          priceMonthly: input.priceMonthly,
          priceYearly: input.priceYearly,
          trialDays: input.trialDays ?? 14,
          maxPages: input.maxPages,
          maxAgents: input.maxAgents,
          maxProducts: input.maxProducts,
          maxConversationsPerMonth: input.maxConversationsPerMonth,
          maxMembers: input.maxMembers,
          maxApiKeys: input.maxApiKeys ?? 0,
          maxWebhooks: input.maxWebhooks ?? 0,
          syncHistoryDays: input.syncHistoryDays ?? 30,
          monthlyCredits: input.monthlyCredits,
          features: input.features ?? [],
          // « Actif (souscriptible) » unticked ⇒ nobody can subscribe to it until it is ticked in the editor
          isActive: input.isActive ?? true,
          isVisible: input.isVisible ?? true,
          isFeatured: input.isFeatured ?? false,
          sortOrder: input.sortOrder ?? 0,
        },
      });
      await db.planVersion.create({ data: { planId: row.id, version: 1, snapshot: this.snapshot(row) as Prisma.InputJsonValue, changedById: actor.userId } });
      return row;
    });
    await this.log(actor, 'plan.create', 'Plan', p.id, null, { ...this.snapshot(p), ...(unfeatured.length ? { unfeatured } : {}) }, input.reason?.trim() || null);
    return this.planDto(p, 0, actor);
  }

  /** Impact of an edit (D63): subscribers, workspaces over a lowered limit (grandfathered), price notice date. */
  private async impact(p: Plan, next: Record<string, unknown>): Promise<PlanImpactDto> {
    const subs = await prisma.subscription.findMany({ where: { planId: p.id, status: { in: [...CURRENT_STATUSES] } }, select: { workspaceId: true } });
    const ids = subs.map((s) => s.workspaceId);
    const overLimit: PlanImpactDto['overLimit'] = [];
    const lowered = (k: (typeof LIMIT_KEYS)[number]) => {
      const n = next[k] as number | undefined;
      const cur = p[k];
      return n !== undefined && n >= 0 && (cur < 0 || n < cur) ? n : null;
    };
    if (ids.length) {
      const counters: [(typeof IMPACT_LIMITS)[number], (typeof LIMIT_KEYS)[number], () => Promise<{ workspaceId: string; n: number }[]>][] = [
        ['pages', 'maxPages', async () => (await prisma.channel.groupBy({ by: ['workspaceId'], where: { workspaceId: { in: ids }, status: { notIn: ['disconnected'] }, parentChannelId: null }, _count: { _all: true } })).map((r) => ({ workspaceId: r.workspaceId, n: r._count._all }))],
        ['agents', 'maxAgents', async () => (await prisma.agent.groupBy({ by: ['workspaceId'], where: { workspaceId: { in: ids }, status: { in: ['active', 'paused'] }, deletedAt: null }, _count: { _all: true } })).map((r) => ({ workspaceId: r.workspaceId, n: r._count._all }))],
        ['products', 'maxProducts', async () => (await prisma.product.groupBy({ by: ['workspaceId'], where: { workspaceId: { in: ids }, deletedAt: null }, _count: { _all: true } })).map((r) => ({ workspaceId: r.workspaceId, n: r._count._all }))],
        ['members', 'maxMembers', async () => (await prisma.membership.groupBy({ by: ['workspaceId'], where: { workspaceId: { in: ids } }, _count: { _all: true } })).map((r) => ({ workspaceId: r.workspaceId, n: r._count._all }))],
      ];
      for (const [limit, key, count] of counters) {
        const n = lowered(key);
        if (n === null) continue;
        const over = (await count()).filter((r) => r.n > n).length;
        if (over) overLimit.push({ limit, count: over });
      }
    }
    const priceChanged = (next.priceMonthly !== undefined && next.priceMonthly !== p.priceMonthly) || (next.priceYearly !== undefined && next.priceYearly !== p.priceYearly);
    // QA 13/12: the first renewal really concerned — « today + 30 days » was nobody's
    const first = priceChanged ? (await this.priceConcerned(prisma as unknown as Tx, p.id)).find((s) => s.currentPeriodEnd > new Date()) : null;
    return { subscribers: ids.length, overLimit, priceChangeAt: iso(first?.currentPeriodEnd), emailDueBy: priceChanged ? new Date().toISOString() : null };
  }
  /** The subscriptions a new price of the plan reaches at their renewal, the first one first. An overdue renewal (`dunning`) keeps the price of its invoice. */
  private priceConcerned(db: Tx, planId: string) {
    return db.subscription.findMany({ where: { planId, status: 'active', billingCycle: { not: 'none' }, provider: { not: 'none' }, cancelAtPeriodEnd: false, nextPlanId: null }, orderBy: { currentPeriodEnd: 'asc' } });
  }

  /** `PATCH /admin/plans/:id` (D63): version n+1; existing subscribers keep their price until renewal and are told the new one at once. */
  async updatePlan(id: string, input: AdminUpdatePlanInput, actor: AdminActor): Promise<PlanUpdateResultDto> {
    const p = await this.planOr404(id);
    if (p.archivedAt && !input.dryRun) throw new AppException('CONFLICT', {}, {}, { reason: 'ARCHIVED' });
    const { dryRun, reason, ...fields } = input;
    const next: Record<string, unknown> = { ...fields };
    if (fields.name) next.name = toLocalized(fields.name);
    if (fields.description) next.description = toLocalized(fields.description);
    const merged = { ...p, ...next } as Plan;
    if (!LIMIT_KEYS.some((k) => merged[k] !== 0)) throw new AppException('VALIDATION_ERROR', {}, { maxPages: 'validation.range' });
    const impact = await this.impact(p, next);
    if (dryRun) return { plan: null, impact };
    // journeys 16/11 J13-4: a new version changes what subscribers pay / may use — reason ≥ 10 chars, logged (06 §9)
    const why = requireReason(reason);
    let unfeatured: string[] = [];
    const updated = await prisma.$transaction(async (db) => {
      if (next.isFeatured === true) unfeatured = await this.soleFeatured(db as Tx, id);
      const row = await db.plan.update({ where: { id }, data: { ...(next as Prisma.PlanUpdateInput), version: { increment: 1 } } });
      await db.planVersion.create({ data: { planId: id, version: row.version, snapshot: this.snapshot(row) as Prisma.InputJsonValue, changedById: actor.userId, impactCount: impact.subscribers } });
      // D63: a new price ⇒ every subscriber it reaches is told now, with their own amount and day (KO 13/12: the notice was the « plan
      // expiring » one, with no date and no price)
      if (impact.emailDueBy)
        for (const s of await this.priceConcerned(db as Tx, id))
          await TenantContext.runAs(s.workspaceId, async () => {
            // the renewal invoice already made (J−7) follows, or it asked the old price while the page and the notice say the new one
            await this.subs.syncUpcoming(db as Tx, { ...s, plan: row });
            await this.workspaces.tellNextPayment(db as Tx, { ...s, plan: p }, { ...s, plan: row }, `price:${id}:${row.version}`);
          });
      return row;
    }, TX);
    for (const s of await prisma.subscription.findMany({ where: { planId: id, status: { in: [...CURRENT_STATUSES] } }, select: { workspaceId: true } })) await this.tenants.invalidate(s.workspaceId);
    const before = this.snapshot(p);
    const after = this.snapshot(updated);
    const changed = Object.keys(after).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
    await this.log(actor, 'plan.update', 'Plan', id, { version: p.version, ...Object.fromEntries(changed.map((k) => [k, before[k]])) }, { version: updated.version, ...Object.fromEntries(changed.map((k) => [k, after[k]])), impact: impact.subscribers, ...(unfeatured.length ? { unfeatured } : {}) }, why);
    return { plan: this.planDto(updated, impact.subscribers, actor), impact };
  }

  async planVersions(id: string): Promise<PlanVersionDto[]> {
    await this.planOr404(id);
    const rows = await prisma.planVersion.findMany({ where: { planId: id }, include: { changedBy: { select: userSelect } }, orderBy: { version: 'desc' } });
    return rows.map((v) => ({ version: v.version, snapshot: v.snapshot as Record<string, unknown>, changedBy: userRef(v.changedBy), impactCount: v.impactCount, createdAt: v.createdAt.toISOString() }));
  }

  async archivePlan(id: string, archive: boolean, reason: string | undefined, actor: AdminActor) {
    const p = await this.planOr404(id);
    if (archive && p.slug === 'free') throw new AppException('CONFLICT', {}, {}, { reason: 'FREE_PLAN' });
    if (archive === !!p.archivedAt) throw new AppException('CONFLICT', {}, {}, { archivedAt: iso(p.archivedAt) });
    const why = requireReason(reason);
    const row = await prisma.plan.update({ where: { id }, data: archive ? { archivedAt: new Date(), isVisible: false } : { archivedAt: null } });
    await this.log(actor, archive ? 'plan.archive' : 'plan.restore', 'Plan', id, { archivedAt: iso(p.archivedAt) }, { archivedAt: iso(row.archivedAt) }, why);
    return this.planDto(row, (await this.subscriberCounts()).get(id) ?? 0, actor);
  }

  async deletePlan(id: string, reason: string | undefined, actor: AdminActor) {
    const p = await this.planOr404(id);
    if (p.slug === 'free') throw new AppException('CONFLICT', {}, {}, { reason: 'FREE_PLAN' });
    const count = await prisma.subscription.count({ where: { planId: id } });
    const live = await prisma.subscription.count({ where: { planId: id, status: { in: [...CURRENT_STATUSES] } } });
    if (live) throw new AppException('PLAN_IN_USE', { count: live });
    const why = requireReason(reason);
    if (count) {
      // history keeps the plan row: archived instead of deleted (subscriptions reference it)
      await prisma.plan.update({ where: { id }, data: { archivedAt: p.archivedAt ?? new Date(), isVisible: false, isActive: false } });
    } else {
      await prisma.plan.delete({ where: { id } });
    }
    await this.log(actor, 'plan.delete', 'Plan', id, { slug: p.slug, ...this.snapshot(p) }, { deleted: !count, archived: !!count }, why);
  }

  /** `POST /admin/plans/:id/migrate { toPlanId, when }` — `next_period` books the change for each renewal, `now` switches at once. */
  async migratePlan(id: string, input: AdminMigratePlanInput, actor: AdminActor) {
    const reason = requireReason(input.reason);
    const from = await this.planOr404(id);
    const to = await this.planOr404(input.toPlanId);
    if (to.id === from.id || to.archivedAt) throw new AppException('VALIDATION_ERROR', {}, { toPlanId: 'validation.invalid' });
    const subs = await prisma.subscription.findMany({ where: { planId: id, status: { in: [...CURRENT_STATUSES] } }, select: { id: true, workspaceId: true } });
    const key = `migrate:${to.id}:${Date.now()}`;
    let migrated = 0;
    for (const { id: subId, workspaceId } of subs) {
      const tenant = await this.tenants.forWorker(workspaceId);
      const done = await TenantContext.run(tenant, () =>
        prisma.$transaction(async (db) => {
          const tx = db as Tx;
          await lockBilling(tx, workspaceId);
          // read under the lock: the shop may have changed plan since the list
          const s = await tx.subscription.findFirst({ where: { id: subId, planId: id, status: { in: [...CURRENT_STATUSES] } } });
          if (!s) return false;
          if (isPaid(s) && (input.when === 'next_period' || isFreePlan(to))) {
            // a paid period is never thrown away: « Gratuit » comes at its end, whenever it was asked for
            await this.workspaces.bookChange(tx, s, to, s.billingCycle === 'yearly' ? 'yearly' : 'monthly', key);
          } else {
            const row = await tx.subscription.update({ where: { id: s.id }, data: { planId: to.id, planVersion: to.version, ...(isPaid(s) ? { appliedPrice: priceOf(to, s.billingCycle) } : {}) } });
            // the renewal invoice already issued (J−7) follows the new plan
            if (isPaid(s)) await this.subs.syncUpcoming(tx, row);
            await this.limits.apply(tx, workspaceId, to, `plan-migrate:${s.id}:${to.id}`);
            // KO 13/12 (D5): the shop kept the old plan's credits (0 / 80 on Pro). A trial keeps its own, as for a single plan change
            if (s.status !== 'trial') await this.credits.swapPlan(tx, workspaceId, from, to, `${s.id}:${key}`);
            // UX-133: the Owner is told, as for a single plan change
            await this.workspaces.notifyPlanChange(tx, workspaceId, to, { key });
          }
          await this.subs.emitWorkspace(tx, workspaceId);
          return true;
        }, TX),
      );
      await this.tenants.invalidate(workspaceId);
      if (done) migrated++;
    }
    await this.log(actor, 'plan.migrate', 'Plan', id, { planSlug: from.slug, subscribers: subs.length }, { toPlanSlug: to.slug, when: input.when, migrated }, reason);
    return { migrated };
  }

  // =========================================================================================================================
  // subscriptions & invoices
  // =========================================================================================================================
  private async subRows(rows: Prisma.SubscriptionGetPayload<{ include: { plan: true; workspace: { select: { id: true; name: true; logoUrl: true; owner: { select: typeof userSelect } } }; promoRedemption: { select: { promoCode: { select: { id: true; code: true } } } } } }>[], actor: AdminActor): Promise<AdminSubscriptionRowDto[]> {
    if (!rows.length) return [];
    const ws = rows.map((r) => r.workspaceId);
    const [unpaid, payments] = await Promise.all([
      prisma.invoice.findMany({ where: { workspaceId: { in: ws }, status: 'unpaid' }, orderBy: { createdAt: 'desc' } }),
      prisma.billingPayment.findMany({ where: { workspaceId: { in: ws }, status: 'paid' }, orderBy: { paidAt: 'desc' } }),
    ]);
    const nextPlans = rows.some((s) => s.nextPlanId) ? await prisma.plan.findMany({ where: { id: { in: rows.flatMap((s) => s.nextPlanId ?? []) } }, select: { id: true, slug: true, name: true } }) : [];
    const out: AdminSubscriptionRowDto[] = [];
    for (const s of rows) {
      const next = nextPlans.find((p) => p.id === s.nextPlanId);
      const inv = unpaid.find((i) => i.workspaceId === s.workspaceId);
      const pay = payments.find((p) => p.workspaceId === s.workspaceId);
      const remaining = inv ? await this.invoices.remaining(prisma as unknown as Tx, inv) : 0;
      const raw = (pay?.raw ?? {}) as { manual?: { method?: string }; data?: { payment_method?: string; card_last4?: string } };
      const method = pay ? raw.manual?.method ?? pay.provider : null;
      const live = (CURRENT_STATUSES as readonly string[]).includes(s.status);
      out.push({
        id: s.id,
        workspace: { id: s.workspace.id, name: s.workspace.name, logoUrl: s.workspace.logoUrl ?? null },
        owner: userRef(s.workspace.owner),
        plan: { id: s.plan.id, slug: s.plan.slug, name: pickLocal(s.plan.name) },
        status: s.status,
        dunningStage: s.dunningStage,
        cycle: s.billingCycle,
        provider: s.provider,
        appliedPrice: s.appliedPrice,
        // what the renewal will really cost (running code, booked change): « Prochain paiement » showed the last price paid
        nextAmount: isPaid(s) ? (await this.subs.renewalTerms(prisma as unknown as Tx, s)).amount : s.appliedPrice,
        nextPlan: next ? { id: next.id, slug: next.slug, name: pickLocal(next.name) } : null,
        nextCycle: s.nextBillingCycle && s.nextBillingCycle !== 'none' && s.nextBillingCycle !== s.billingCycle ? s.nextBillingCycle : null,
        discountPct: s.discountPct,
        promo: s.promoRedemption?.promoCode ?? null,
        currentPeriodStart: s.currentPeriodStart.toISOString(),
        currentPeriodEnd: s.currentPeriodEnd.toISOString(),
        trialEndsAt: iso(s.trialEndsAt),
        cancelAtPeriodEnd: s.cancelAtPeriodEnd,
        // UX-153 (07/12): « Cancel now » keeps the paid period's end, so a subscription stopped on 06/12 read « ended on 01 Jan 2027 »;
        // an ended row stopped at its cancellation (stopped now), else at its period's end — never after it was last changed
        endedAt: live ? null : (s.status === 'cancelled' && !s.cancelAtPeriodEnd && s.cancelledAt ? s.cancelledAt : new Date(Math.min(s.currentPeriodEnd.getTime(), s.updatedAt.getTime()))).toISOString(),
        lastPayment: pay ? { method, label: raw.data?.card_last4 ? `${method?.toUpperCase()} ••${raw.data.card_last4}` : null, at: iso(pay.paidAt) } : null,
        unpaidInvoice: inv ? { id: inv.id, number: inv.number, amount: inv.amount, remaining, dueAt: iso(inv.dueAt) } : null,
        actions: offered([
          { key: 'invoices', enabled: true, primary: !inv },
          { ...this.act(actor, 'mark_paid', !!inv), primary: !!inv },
          this.act(actor, 'resend_dunning', s.status === 'dunning' && !!inv),
          this.act(actor, 'extend', live),
          this.act(actor, 'change_plan', live),
          this.act(actor, 'edit', live && isPaid(s)),
          this.act(actor, 'discount', live && isPaid(s)),
          this.act(actor, 'cancel', live && isPaid(s) && !s.cancelAtPeriodEnd),
          this.act(actor, 'cancel_now', live && s.plan.slug !== 'free'),
        ]),
      });
    }
    return out;
  }
  private readonly subInclude = { plan: true, workspace: { select: { id: true, name: true, logoUrl: true, owner: { select: userSelect } } }, promoRedemption: { select: { promoCode: { select: { id: true, code: true } } } } } as const;

  async subscriptions(q: AdminSubscriptionsQuery, actor: AdminActor) {
    const and: Prisma.SubscriptionWhereInput[] = [];
    // QA 13/12 (2.8, Q2): the Free shops are listed when « Plan › Gratuit » is asked for, by no other filter — « État › Actif » alone added 53
    // of them, « Plan › Gratuit » found none. Asked for, a row is what the shop is on now (Free, or the paid plan), never its ended plan.
    // the offer picked as a record (`planId`) reads like its slug: « Gratuit » picked ⇒ the Free shops are listed
    const pickedPlans = q.planId?.length ? await prisma.plan.findMany({ where: { id: { in: q.planId } }, select: { slug: true } }) : [];
    const free = !!q.planSlug?.includes('free') || pickedPlans.some((p) => p.slug === 'free');
    // one row per workspace: its current subscription, or its last one when none is current — S-1 (QA 07/12): every ended
    // subscription of such a workspace was listed (68 rows for 66 shops), each with the shop's unpaid invoice
    const lastEnded = await prisma.$queryRaw<{ id: string }[]>`
      SELECT DISTINCT ON (s."workspaceId") s.id FROM "Subscription" s JOIN "Plan" p ON p.id = s."planId" WHERE s.status IN ('expired', 'cancelled') AND p.slug <> 'free' ORDER BY s."workspaceId", s."createdAt" DESC, s.id DESC`;
    if (free) and.push({ status: { in: [...CURRENT_STATUSES] } });
    else and.push({ NOT: { plan: { slug: 'free' } } }, { OR: [{ status: { in: [...CURRENT_STATUSES] } }, { id: { in: lastEnded.map((r) => r.id) }, workspace: { subscriptions: { none: { status: { in: [...CURRENT_STATUSES] }, NOT: { plan: { slug: 'free' } } } } } }] });
    if (q.status?.length) and.push({ status: { in: q.status as never } });
    if (q.planSlug?.length) and.push({ plan: { slug: { in: q.planSlug } } });
    if (q.cycle?.length) and.push({ billingCycle: { in: q.cycle as never } });
    if (q.method?.length) and.push({ OR: q.method.map((m) => (m.startsWith('manual') ? { provider: 'manual' as const } : { provider: m as never })) });
    if (q.renewal === 'lt7d') and.push(renewsWithin7d());
    if (q.renewal === 'overdue') and.push({ currentPeriodEnd: { lt: new Date() }, status: { in: ['active', 'dunning'] } });
    if (q.q) and.push({ OR: [{ workspace: { name: { contains: q.q, mode: 'insensitive' } } }, { workspace: { owner: { email: { contains: q.q, mode: 'insensitive' } } } }, { invoices: { some: { number: { contains: q.q, mode: 'insensitive' } } } }] });
    // back office V3 (BO-06): one shop, the term between two days, and the sortable headers (the term stays the default)
    if (q.workspaceId) and.push({ workspaceId: q.workspaceId });
    if (q.from || q.to) and.push({ currentPeriodEnd: betweenDays(q.from, q.to) });
    // owner's test of 23/12 — filters by relation: the offer, the owner of the shop, the promo code of the discount
    if (q.planId?.length) and.push({ planId: { in: q.planId } });
    if (q.ownerId) and.push(ownedBy(q.ownerId));
    if (q.promoId?.length) and.push({ promoRedemption: { promoCodeId: { in: q.promoId } } });
    const s = sortOf(q.sort);
    const order: Prisma.SubscriptionOrderByWithRelationInput =
      s.key === 'workspace' ? { workspace: { name: s.dir } } : s.key === 'plan' ? { plan: { sortOrder: s.dir } } : s.key === 'status' ? { status: s.dir } : s.key === 'amount' ? { appliedPrice: s.dir } : { currentPeriodEnd: q.sort === '-currentPeriodEnd' ? 'desc' : 'asc' };
    const where: Prisma.SubscriptionWhereInput = { AND: and };
    const [total, rows] = await Promise.all([prisma.subscription.count({ where }), prisma.subscription.findMany({ where, include: this.subInclude, orderBy: [order, { id: 'desc' }], ...toSkipTake(q) })]);
    return { ...page(await this.subRows(rows, actor), total, q), meta: { kpis: await this.subscriptionKpis() } };
  }

  async subscriptionKpis(): Promise<AdminSubscriptionKpis> {
    const now = Date.now();
    const paid = await prisma.subscription.findMany({ where: { status: { in: ['active', 'dunning'] }, billingCycle: { not: 'none' } }, select: { appliedPrice: true, billingCycle: true, currentPeriodEnd: true, status: true, dunningStage: true } });
    const mrr = paid.reduce((n, s) => n + (s.billingCycle === 'yearly' ? Math.round(s.appliedPrice / 12) : s.appliedPrice), 0);
    const prev = await prisma.platformDailyStat.findFirst({ where: { day: { lte: new Date(now - 30 * DAY) } }, orderBy: { day: 'desc' } }).catch(() => null);
    const prevMrr = (prev?.metrics as { mrr?: number } | null)?.mrr;
    const r7 = await prisma.subscription.findMany({ where: renewsWithin7d(new Date(now)), include: { plan: true } });
    const expected = await Promise.all(r7.map(async (s) => (await this.subs.renewalTerms(prisma as unknown as Tx, s)).amount));
    const dunning = paid.filter((s) => s.status === 'dunning');
    const monthStart = new Date(new Date(now + 3600_000).toISOString().slice(0, 7) + '-01T00:00:00+01:00');
    const [trialsEnded, trialsConverted, manualToConfirm, subsCount, invCount, manualCount, packCount] = await Promise.all([
      prisma.subscription.count({ where: { trialEndsAt: { gte: monthStart, lt: new Date(now) } } }),
      prisma.subscription.count({ where: { trialEndsAt: { gte: monthStart, lt: new Date(now) }, workspace: { subscriptions: { some: { billingCycle: { not: 'none' }, createdAt: { gte: monthStart } } } } } }),
      prisma.invoice.count({ where: { status: 'unpaid', payments: { some: { provider: 'manual', status: 'paid' } } } }),
      prisma.subscription.count({ where: { status: { in: [...CURRENT_STATUSES] }, NOT: { plan: { slug: 'free' } } } }),
      prisma.invoice.count(),
      prisma.billingPayment.count({ where: { provider: 'manual' } }),
      prisma.creditPackPurchase.count(),
    ]);
    return {
      mrr,
      mrrDeltaPct: prevMrr ? Math.round(((mrr - prevMrr) / prevMrr) * 100) : null,
      renewals7d: { count: r7.length, amount: expected.reduce((n, a) => n + a, 0) },
      dunning: { count: dunning.length, expiringTomorrow: dunning.filter((s) => s.currentPeriodEnd.getTime() + 7 * DAY < now + DAY).length },
      trialConversionPct: trialsEnded ? Math.round((trialsConverted / trialsEnded) * 100) : null,
      trialsConverted,
      manualToConfirm,
      counts: { subscriptions: subsCount, invoices: invCount, manualPayments: manualCount, packPurchases: packCount },
    };
  }

  async subscriptionOfWorkspace(workspaceId: string, actor: AdminActor) {
    assertUuid(workspaceId);
    if (!(await prisma.workspace.findFirst({ where: { id: workspaceId, deletedAt: null }, select: { id: true } }))) throw notFound();
    const s = await prisma.subscription.findFirst({ where: { workspaceId, status: { in: [...CURRENT_STATUSES] } }, include: this.subInclude, orderBy: { createdAt: 'desc' } });
    return s ? (await this.subRows([s], actor))[0]! : null;
  }

  private async subOr404(id: string) {
    assertUuid(id);
    const s = await prisma.subscription.findUnique({ where: { id }, include: this.subInclude });
    if (!s) throw notFound();
    return s;
  }
  private async subRow(id: string, actor: AdminActor) {
    return (await this.subRows([await this.subOr404(id)], actor))[0]!;
  }

  /** `POST /admin/subscriptions` — a paid subscription set by hand (provider manual); `SUBSCRIPTION_ALREADY_ACTIVE` when one runs. */
  async createSubscription(input: AdminCreateSubscriptionInput, actor: AdminActor) {
    const reason = requireReason(input.reason);
    if (!(await prisma.workspace.findFirst({ where: { id: input.workspaceId, deletedAt: null } }))) throw notFound();
    const plan = await this.planOr404(input.planId);
    if (plan.archivedAt) throw new AppException('PLAN_NOT_FOUND');
    const tenant = await this.tenants.forWorker(input.workspaceId);
    const start = new Date(input.startsAt.length === 10 ? `${input.startsAt}T00:00:00+01:00` : input.startsAt);
    const sub = await TenantContext.run({ ...tenant, userId: actor.userId }, () =>
      prisma.$transaction(async (db) => {
        const tx = db as Tx;
        await lockBilling(tx, input.workspaceId);
        const cur = await tx.subscription.findFirst({ where: { workspaceId: input.workspaceId, status: { in: [...CURRENT_STATUSES] } }, include: { plan: true } });
        if (cur && (isPaid(cur) || cur.status === 'dunning')) throw new AppException('SUBSCRIPTION_ALREADY_ACTIVE', {}, {}, { subscriptionId: cur.id });
        // KO 13/12 (2.4): the credits of the plan it replaces disappeared with no line
        if (cur) await this.credits.closePlanPeriod(tx, input.workspaceId, cur.id, cur.plan.slug, cur.plan.monthlyCredits);
        if (cur) await tx.subscription.update({ where: { id: cur.id }, data: { status: cur.status === 'trial' ? 'expired' : 'cancelled', cancelledAt: new Date(), cancelReason: 'admin_subscription' } });
        await this.subs.voidOpenRenewals(tx, input.workspaceId);
        const row = await tx.subscription.create({ data: { workspaceId: input.workspaceId, planId: plan.id, planVersion: plan.version, status: 'active', billingCycle: input.cycle, provider: input.provider, appliedPrice: input.appliedPrice ?? priceOf(plan, input.cycle), currentPeriodStart: start, currentPeriodEnd: addCycle(start, input.cycle) } });
        await this.limits.apply(tx, input.workspaceId, plan, `admin-sub:${row.id}`);
        await this.credits.ensurePeriod(tx, input.workspaceId, plan.monthlyCredits, new Date());
        await this.workspaces.notifyPlanChange(tx, input.workspaceId, plan, { key: 'create' });
        await this.subs.emitWorkspace(tx, input.workspaceId);
        return row;
      }, TX),
    );
    await this.tenants.invalidate(input.workspaceId);
    await this.log(actor, 'subscription.create', 'Subscription', sub.id, null, { planSlug: plan.slug, cycle: input.cycle, appliedPrice: sub.appliedPrice, provider: input.provider, startsAt: start.toISOString() }, reason, input.workspaceId);
    return this.subRow(sub.id, actor);
  }

  async patchSubscription(id: string, input: AdminPatchSubscriptionInput, actor: AdminActor) {
    const reason = requireReason(input.reason);
    const s = await this.subOr404(id);
    if (!(CURRENT_STATUSES as readonly string[]).includes(s.status)) throw new AppException('CONFLICT', {}, {}, { status: s.status });
    // the same extension as the workspace's (Owner told, Free refused, reminders moved — UX-083 / 120 / 122 were fixed there only)
    if (input.extendDays) await this.workspaces.extend(s.workspaceId, { days: input.extendDays, reason }, actor);
    if (input.appliedPrice === undefined && !input.cycle) return this.subRow(id, actor);
    const saved = await TenantContext.runAs(s.workspaceId, () =>
      prisma.$transaction(async (db) => {
        const tx = db as Tx;
        await lockBilling(tx, s.workspaceId);
        const cur = await tx.subscription.findUniqueOrThrow({ where: { id }, include: { plan: true } });
        // the running cycle asked for = no cycle change booked any more
        const next = input.cycle && isPaid(cur) ? (input.cycle === cur.billingCycle ? null : input.cycle) : cur.nextBillingCycle;
        const price = input.appliedPrice ?? cur.appliedPrice;
        // QA 13/12 (2.5): « Enregistrer » with nothing changed wrote an audit row for nothing
        if (price === cur.appliedPrice && (next ?? cur.billingCycle) === (cur.nextBillingCycle ?? cur.billingCycle)) return null;
        const row = await tx.subscription.update({ where: { id }, data: { appliedPrice: price, nextBillingCycle: next } });
        await this.subs.syncUpcoming(tx, row);
        // KO 13/12 (2.5, Q1): the shop was never told that its next payment changes
        await this.workspaces.tellNextPayment(tx, cur, { ...row, plan: cur.plan }, `edit:${Date.now()}`);
        await this.subs.emitWorkspace(tx, s.workspaceId);
        return { before: cur, row };
      }, TX),
    );
    if (!saved) return this.subRow(id, actor);
    await this.tenants.invalidate(s.workspaceId);
    const view = (x: { appliedPrice: number; billingCycle: string; nextBillingCycle: string | null }) => ({ appliedPrice: x.appliedPrice, cycle: x.billingCycle, nextCycle: x.nextBillingCycle });
    await this.log(actor, 'subscription.update', 'Subscription', id, view(saved.before), view(saved.row), reason, s.workspaceId);
    return this.subRow(id, actor);
  }

  async subscriptionAction(id: string, kind: 'cancel' | 'cancel-now' | 'resend-dunning', reasonIn: string, actor: AdminActor) {
    const reason = requireReason(reasonIn);
    const s = await this.subOr404(id);
    const live = (CURRENT_STATUSES as readonly string[]).includes(s.status);
    const tenant = await this.tenants.forWorker(s.workspaceId);
    await TenantContext.run({ ...tenant, userId: actor.userId }, () =>
      prisma.$transaction(async (db) => {
        const tx = db as Tx;
        await lockBilling(tx, s.workspaceId);
        if (kind === 'cancel') {
          if (!live || !isPaid(s) || s.cancelAtPeriodEnd) throw new AppException('CONFLICT', {}, {}, { status: s.status, cancelAtPeriodEnd: s.cancelAtPeriodEnd });
          await this.workspaces.bookEnd(tx, s, `end:${Date.now()}`);
        } else if (kind === 'cancel-now') {
          // 02 §5: the workspace goes to the free plan at once (never read-only, never suspended)
          if (!live || s.plan.slug === 'free') throw new AppException('CONFLICT', {}, {}, { status: s.status });
          await tx.invoice.updateMany({ where: { subscriptionId: id, status: 'upcoming' }, data: { status: 'void' } });
          // KO 13/12 (2.4): the credits left on the plan are closed by one line, as for a plan change (04)
          await this.credits.closePlanPeriod(tx, s.workspaceId, s.id, s.plan.slug, s.plan.monthlyCredits);
          await this.subs.expire(tx, s, 'platform');
          await tx.subscription.update({ where: { id }, data: { status: 'cancelled', cancelledAt: new Date(), cancelReason: 'admin_now' } });
        } else {
          const inv = await tx.invoice.findFirst({ where: { workspaceId: s.workspaceId, status: 'unpaid' }, orderBy: { createdAt: 'desc' } });
          if (s.status !== 'dunning' || !inv) throw new AppException('CONFLICT', {}, {}, { status: s.status });
          const remaining = await this.invoices.remaining(tx, inv);
          await this.notifications.emit(tx, { type: 'invoice_unpaid', workspaceId: s.workspaceId, target: { owner: true }, key: `invoice_unpaid:${inv.id}:resend:${Date.now()}`, data: { invoiceId: inv.id, number: inv.number, amount: remaining, dueAt: s.currentPeriodEnd.toISOString(), stage: s.dunningStage ?? 'd0' } });
        }
        await this.subs.emitWorkspace(tx, s.workspaceId);
      }, TX),
    );
    await this.tenants.invalidate(s.workspaceId);
    await this.log(actor, `subscription.${kind.replace('-', '_')}`, 'Subscription', id, { status: s.status, cancelAtPeriodEnd: s.cancelAtPeriodEnd }, { kind }, reason, s.workspaceId);
    return this.subRow(id, actor);
  }

  /** "Accorder une remise": a workspace-targeted discount code redeemed on the subscription (applies to the next n invoices). */
  async discount(id: string, input: AdminDiscountInput, actor: AdminActor) {
    const reason = requireReason(input.reason);
    const s = await this.subOr404(id);
    if (!(CURRENT_STATUSES as readonly string[]).includes(s.status) || !isPaid(s)) throw new AppException('CONFLICT', {}, {}, { status: s.status });
    const code = (input.promoCode?.trim().toUpperCase() || `ADM-${randomUUID().slice(0, 8).toUpperCase()}`).slice(0, 40);
    if (await prisma.promoCode.findUnique({ where: { code } })) throw new AppException('CONFLICT', {}, { promoCode: 'validation.taken' });
    await TenantContext.runAs(s.workspaceId, () =>
      prisma.$transaction(async (db) => {
        const tx = db as Tx;
        const promo = await tx.promoCode.create({ data: { code, kind: input.kind === 'percent' ? 'percent_discount' : 'fixed_discount', value: input.value, periods: input.periods, target: 'workspace', targetWorkspaceId: s.workspaceId, maxUses: 1, createdById: actor.userId, notes: reason } });
        const red = await tx.promoRedemption.create({ data: { promoCodeId: promo.id, workspaceId: s.workspaceId, userId: actor.userId } });
        const row = await tx.subscription.update({ where: { id }, data: { promoRedemptionId: red.id, discountPct: input.kind === 'percent' ? input.value : null } });
        await this.subs.syncUpcoming(tx, row);
      }, TX),
    );
    await this.log(actor, 'subscription.discount', 'Subscription', id, { discountPct: s.discountPct }, { kind: input.kind, value: input.value, periods: input.periods, code }, reason, s.workspaceId);
    return this.subRow(id, actor);
  }

  async invoicesList(q: AdminInvoicesQuery, actor: AdminActor): Promise<Page<AdminInvoiceRowDto>> {
    const where: Prisma.InvoiceWhereInput = {
      ...(q.status?.length ? { status: { in: q.status as never } } : {}),
      ...(q.kind?.length ? { kind: { in: q.kind as never } } : {}),
      ...(q.workspaceId ? { workspaceId: q.workspaceId } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: new Date(`${q.from}T00:00:00+01:00`) } : {}), ...(q.to ? { lt: new Date(new Date(`${q.to}T00:00:00+01:00`).getTime() + DAY) } : {}) } } : {}),
      ...(q.q ? { OR: [{ number: { contains: q.q, mode: 'insensitive' } }, ...shopMatches(q.q)] } : {}),
      // back office V3 (BO-06b / BO-06c): one invoice, how it was paid, the plan it bills, what waits for a payment record
      ...(q.id ? { id: q.id } : {}),
      ...(q.method?.length ? { method: { in: q.method } } : {}),
      ...(q.planSlug?.length ? { subscription: { plan: { slug: { in: q.planSlug } } } } : {}),
      // owner's test of 23/12 — filters by relation: the offer, the owner, the pack, who recorded a payment, how the shop
      // pays, the term between two days
      ...(q.ownerId ? ownedBy(q.ownerId) : {}),
      ...(q.packId?.length ? { packPurchase: { creditPackId: { in: q.packId } } } : {}),
      ...(q.recordedById ? { payments: { some: { recordedById: q.recordedById } } } : {}),
      ...(q.dueFrom || q.dueTo ? { dueAt: betweenDays(q.dueFrom, q.dueTo) } : {}),
      AND: [
        ...(q.toRecord ? [invoicesToRecord()] : []),
        ...(q.planId?.length ? [{ subscription: { planId: { in: q.planId } } }] : []),
        ...(q.provider?.length ? [{ subscription: { provider: { in: q.provider } } }] : []),
      ],
    };
    // newest first unless a header was clicked (`sort=date` = oldest first)
    const s = sortOf(q.sort);
    const order: Prisma.InvoiceOrderByWithRelationInput =
      s.key === 'number' ? { number: s.dir } : s.key === 'amount' ? { amount: s.dir } : s.key === 'dueAt' ? { dueAt: { sort: s.dir, nulls: 'last' } } : s.key === 'status' ? { status: s.dir } : s.key === 'workspace' ? { workspace: { name: s.dir } } : { createdAt: s.key === 'date' && s.dir === 'asc' ? 'asc' : 'desc' };
    const [total, rows] = await Promise.all([
      prisma.invoice.count({ where }),
      prisma.invoice.findMany({ where, include: { workspace: { select: { id: true, name: true, logoUrl: true } }, subscription: { select: { id: true, status: true, provider: true, plan: { select: { slug: true, name: true } } } } }, orderBy: [order, { id: 'desc' }], ...toSkipTake(q) }),
    ]);
    const out: AdminInvoiceRowDto[] = [];
    const reader = adminLocale(); // read before `runAs` replaces the context
    for (const inv of rows) {
      const dto = await TenantContext.runAs(inv.workspaceId, () => this.invoices.toDto(inv, reader));
      const planName = inv.subscription ? fromLocalized(inv.subscription.plan.name) : null;
      out.push({
        ...dto,
        workspace: inv.workspace,
        subscription: inv.subscription && planName ? { id: inv.subscription.id, status: inv.subscription.status, provider: inv.subscription.provider, plan: { slug: inv.subscription.plan.slug, name: planName[reader] || planName.fr } } : null,
        actions: offered([{ key: 'pdf', enabled: true }, { ...this.act(actor, 'mark_paid', inv.status === 'unpaid' || inv.status === 'upcoming'), primary: inv.status === 'unpaid' }]),
      });
    }
    return page(out, total, q);
  }

  /** UX-152 (QA 07/12): the PDF of any invoice — the merchant's document — from Subscriptions & invoices › Invoices › Actions › PDF. */
  async invoicePdf(id: string): Promise<{ body: Buffer; fileName: string }> {
    assertUuid(id);
    const inv = await prisma.invoice.findUnique({ where: { id }, select: { id: true, workspaceId: true } });
    if (!inv) throw notFound();
    const lang = adminLocale(); // read before `runAs` replaces the context
    return TenantContext.runAs(inv.workspaceId, () => this.invoices.pdf(inv.id, lang));
  }

  async payments(q: { page: number; pageSize: number; provider?: string[]; status?: string[]; from?: string; to?: string; q?: string }): Promise<Page<AdminPaymentRowDto>> {
    const between = q.from || q.to ? { ...(q.from ? { gte: new Date(`${q.from}T00:00:00+01:00`) } : {}), ...(q.to ? { lt: new Date(new Date(`${q.to}T00:00:00+01:00`).getTime() + DAY) } : {}) } : null;
    const where: Prisma.BillingPaymentWhereInput = {
      provider: { in: (q.provider?.length ? q.provider : ['manual']) as never },
      ...(q.status?.length ? { status: { in: q.status as never } } : {}),
      // QA 13/12 Q6: the period is the date the list shows — the day the shop paid, else the day the payment was recorded
      ...(between ? { AND: [{ OR: [{ paidAt: between }, { paidAt: null, createdAt: between }] }] } : {}),
      ...(q.q ? { OR: [{ reference: { contains: q.q, mode: 'insensitive' } }, { invoice: { number: { contains: q.q, mode: 'insensitive' } } }, ...shopMatches(q.q)] } : {}),
    };
    const [total, rows] = await Promise.all([
      prisma.billingPayment.count({ where }),
      prisma.billingPayment.findMany({ where, include: { workspace: { select: { id: true, name: true } }, invoice: { select: { id: true, number: true, method: true } }, recordedBy: { select: userSelect }, proof: { select: { storageKey: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...toSkipTake(q) }),
    ]);
    const out: AdminPaymentRowDto[] = [];
    for (const p of rows) {
      out.push({
        id: p.id,
        workspace: p.workspace,
        invoice: p.invoice ? { id: p.invoice.id, number: p.invoice.number } : null,
        amount: p.amount,
        status: p.status,
        provider: p.provider,
        // the payment that settles an invoice kept its method on the invoice only (QA 13/12: « — »)
        method: (p.raw as { manual?: { method?: string } } | null)?.manual?.method ?? p.invoice?.method ?? null,
        reference: p.reference,
        proofUrl: p.proof ? this.storage.signedUrl(p.proof.storageKey, 24 * 3600) : null,
        recordedBy: userRef(p.recordedBy),
        paidAt: iso(p.paidAt),
        createdAt: p.createdAt.toISOString(),
      });
    }
    return page(out, total, q);
  }

  // =========================================================================================================================
  // credit packs & promo codes & pricing history (ADM-15)
  // =========================================================================================================================
  private packDto(p: CreditPack, sales30d: number, purchases: number): CreditPackAdminDto {
    // a pack that was ever bought keeps its history (CreditPackPurchase ON DELETE RESTRICT): deactivate it instead
    const actions = [{ key: 'edit', enabled: true }, purchases > 0 ? { key: 'delete', enabled: false, reasonCode: 'CREDIT_PACK_HAS_PURCHASES' } : { key: 'delete', enabled: true }];
    // journeys 16/11 J13-12: the pack name in the admin's language (ar / en read the French names), French when that one is empty
    return { ...this.packs.toDto(p, adminLocale()), nameI18n: fromLocalized(p.name), storeTier: p.storeTier, isActive: p.isActive, visibleWeb: p.visibleWeb, visibleMobile: p.visibleMobile, sales30d, sortOrder: p.sortOrder, purchases, actions };
  }

  async packsList() {
    const since = new Date(Date.now() - 30 * DAY);
    const [rows, sales, all] = await Promise.all([
      prisma.creditPack.findMany({ orderBy: [{ sortOrder: 'asc' }, { credits: 'asc' }] }),
      prisma.creditPackPurchase.groupBy({ by: ['creditPackId'], where: { status: 'credited', createdAt: { gte: since } }, _count: { _all: true } }),
      prisma.creditPackPurchase.groupBy({ by: ['creditPackId'], _count: { _all: true } }),
    ]);
    const data = rows.map((p) => this.packDto(p, sales.find((s) => s.creditPackId === p.id)?._count._all ?? 0, all.find((s) => s.creditPackId === p.id)?._count._all ?? 0));
    return { ...page(data, data.length, { page: 1, pageSize: Math.max(1, data.length) }), meta: { kpis: await this.packKpis() } };
  }

  private async packKpis(): Promise<AdminPacksKpis> {
    const since = new Date(Date.now() - 30 * DAY);
    const now = new Date();
    const [byChannel, net, live, granted, buyers, totalWs] = await Promise.all([
      prisma.creditPackPurchase.groupBy({ by: ['channel'], where: { status: 'credited', createdAt: { gte: since } }, _count: { _all: true } }),
      prisma.invoice.aggregate({ where: { kind: 'credit_pack', status: 'paid', paidAt: { gte: since } }, _sum: { amount: true } }),
      prisma.promoCode.findMany({ where: { isActive: true, OR: [{ validTo: null }, { validTo: { gt: now } }] }, select: { maxUses: true, validTo: true, _count: { select: { redemptions: true } } } }),
      // UX-155 (07/12): « Goodwill gestures + referrals » — the admin's grants AND the referral credits (system grants, `referral:<code>`)
      prisma.creditLedger.aggregate({ where: { action: 'grant', kind: 'credit', createdAt: { gte: since }, OR: [{ grantedById: { not: null } }, { reason: { startsWith: 'referral:' } }] }, _sum: { credits: true } }),
      prisma.creditPackPurchase.groupBy({ by: ['workspaceId'], where: { status: 'credited', createdAt: { gte: since } } }),
      prisma.workspace.count({ where: { deletedAt: null } }),
    ]);
    // UX-155: « Active codes » = the codes the table shows ACTIVE — a code whose uses are all taken is USED, not counted
    const usable = live.filter((p) => p.maxUses === null || p._count.redemptions < p.maxUses);
    const active = usable.length;
    const expiring = usable.filter((p) => p.validTo && p.validTo.getTime() < now.getTime() + 7 * DAY).length;
    const web = byChannel.find((c) => c.channel === 'web')?._count._all ?? 0;
    const total = byChannel.reduce((n, c) => n + c._count._all, 0);
    return { packsSold30d: { total, web, mobile: total - web }, netDzd30d: net._sum.amount ?? 0, activeCodes: active, codesExpiringThisWeek: expiring, creditsGranted30d: granted._sum.credits ?? 0, buyingWorkspacesPct: totalWs ? Math.round((buyers.length / totalWs) * 100) : 0 };
  }

  async createPack(input: AdminCreatePackInput, actor: AdminActor) {
    if (await prisma.creditPack.findUnique({ where: { slug: input.slug } })) throw new AppException('CONFLICT', {}, { slug: 'validation.taken' });
    const { reason, name, ...rest } = input;
    try {
      const p = await prisma.creditPack.create({ data: { ...rest, name: toLocalized(name)! } });
      await this.log(actor, 'credit_pack.create', 'CreditPack', p.id, null, { ...rest, name }, reason?.trim() || null);
      return this.packDto(p, 0, 0);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new AppException('CONFLICT', {}, { googleProductId: 'validation.taken' });
      throw e;
    }
  }

  async updatePack(id: string, input: AdminUpdatePackInput, actor: AdminActor) {
    assertUuid(id);
    const p = await prisma.creditPack.findUnique({ where: { id } });
    if (!p) throw notFound();
    const { reason, name, ...rest } = input;
    try {
      const row = await prisma.creditPack.update({ where: { id }, data: { ...rest, ...(name ? { name: toLocalized(name) } : {}) } });
      await this.log(actor, 'credit_pack.update', 'CreditPack', id, Object.fromEntries(Object.keys(input).map((k) => [k, (p as Record<string, unknown>)[k]])), input, reason?.trim() || null);
      return this.packDto(row, 0, await prisma.creditPackPurchase.count({ where: { creditPackId: id } }));
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new AppException('CONFLICT', {}, { googleProductId: 'validation.taken' });
      throw e;
    }
  }

  /** `DELETE /admin/credit-packs/:id` (UX-010) — only a pack never bought (any purchase row keeps it: 409 CREDIT_PACK_HAS_PURCHASES {count}). */
  async deletePack(id: string, actor: AdminActor) {
    assertUuid(id);
    const p = await prisma.creditPack.findUnique({ where: { id } });
    if (!p) throw notFound();
    const count = await prisma.creditPackPurchase.count({ where: { creditPackId: id } });
    if (count > 0) throw new AppException('CREDIT_PACK_HAS_PURCHASES', { count });
    try {
      await prisma.creditPack.delete({ where: { id } });
    } catch (e) {
      // a purchase started meanwhile (FK restrict)
      if (e instanceof Prisma.PrismaClientKnownRequestError && (e.code === 'P2003' || e.code === 'P2014')) throw new AppException('CREDIT_PACK_HAS_PURCHASES', { count: 1 });
      throw e;
    }
    await this.log(actor, 'credit_pack.delete', 'CreditPack', id, { slug: p.slug, name: p.name, credits: p.credits, priceWebDzd: p.priceWebDzd }, null, null);
  }

  async packPurchases(q: { page: number; pageSize: number; sort?: string; channel?: string[]; status?: string[]; from?: string; to?: string; packId?: string[]; workspaceId?: string; ownerId?: string; purchasedById?: string; method?: string[]; q?: string }): Promise<Page<AdminPackPurchaseRowDto>> {
    const where: Prisma.CreditPackPurchaseWhereInput = {
      ...(q.channel?.length ? { channel: { in: q.channel as never } } : {}),
      ...(q.status?.length ? { status: { in: q.status as never } } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: new Date(`${q.from}T00:00:00+01:00`) } : {}), ...(q.to ? { lt: new Date(new Date(`${q.to}T00:00:00+01:00`).getTime() + DAY) } : {}) } } : {}),
      // back office V3 (BO-06d): the pack, the shop; the search also reads the store transaction and the invoice number
      ...(q.packId?.length ? { creditPackId: { in: q.packId } } : {}),
      ...(q.workspaceId ? { workspaceId: q.workspaceId } : {}),
      // owner's test of 23/12 — filters by relation: the owner of the shop, the account that bought, how the site purchase was paid
      ...(q.ownerId ? ownedBy(q.ownerId) : {}),
      ...(q.purchasedById ? { purchasedById: q.purchasedById } : {}),
      ...(q.method?.length ? { invoice: { method: { in: q.method as never } } } : {}),
      ...(q.q ? { OR: [...shopMatches(q.q), { storeTransactionId: { contains: q.q, mode: 'insensitive' } }, { invoice: { number: { contains: q.q, mode: 'insensitive' } } }] } : {}),
    };
    // newest first unless a header was clicked
    const s = sortOf(q.sort);
    const order: Prisma.CreditPackPurchaseOrderByWithRelationInput =
      s.key === 'workspace' ? { workspace: { name: s.dir } } : s.key === 'pack' ? { pack: { credits: s.dir } } : s.key === 'amount' ? { amount: s.dir } : s.key === 'channel' ? { channel: s.dir } : s.key === 'status' ? { status: s.dir } : { createdAt: s.key === 'createdAt' && s.dir === 'asc' ? 'asc' : 'desc' };
    const [total, rows] = await Promise.all([
      prisma.creditPackPurchase.count({ where }),
      prisma.creditPackPurchase.findMany({ where, include: { workspace: { select: { id: true, name: true, logoUrl: true } }, pack: true, invoice: { select: { id: true, number: true, method: true } }, purchasedBy: { select: userSelect } }, orderBy: [order, { id: 'desc' }], ...toSkipTake(q) }),
    ]);
    return page(
      rows.map((r) => ({
        id: r.id,
        workspace: r.workspace,
        pack: { id: r.pack.id, slug: r.pack.slug, name: this.packs.nameOf(r.pack, adminLocale()), credits: r.pack.credits },
        channel: r.channel,
        status: r.status,
        amount: r.amount,
        storeTransactionId: r.storeTransactionId,
        createdAt: r.createdAt.toISOString(),
        creditedAt: iso(r.creditedAt),
        refundedAt: iso(r.refundedAt),
        invoice: r.invoice ? { id: r.invoice.id, number: r.invoice.number } : null,
        method: r.invoice?.method ?? null,
        purchasedBy: userRef(r.purchasedBy),
      })),
      total,
      q,
    );
  }

  async pricingVersions(): Promise<CreditPricingDto[]> {
    const rows = await prisma.creditPricing.findMany({ include: { createdBy: { select: userSelect } }, orderBy: { version: 'desc' } });
    const current = rows.find((r) => r.effectiveAt <= new Date());
    return rows.map((r) => AdminBillingCatalogService.pricingDto(r, r.id === current?.id));
  }

  static pricingDto(r: Prisma.CreditPricingGetPayload<{ include: { createdBy: { select: typeof userSelect } } }>, current: boolean): CreditPricingDto {
    const c = (r.costs ?? {}) as Record<string, number>;
    return { id: r.id, version: r.version, usdToDzd: Number(r.usdToDzd), creditPriceDzd: Number(r.creditPriceDzd), costs: { text: c.text ?? 1, image: c.image ?? 5, voice: c.voice ?? 3, order: c.order ?? 0 }, avgTokensPerMessage: r.avgTokensPerMessage, targetMarginPct: r.targetMarginPct, effectiveAt: r.effectiveAt.toISOString(), createdBy: userRef(r.createdBy), announcementCmsEntryId: r.announcementCmsEntryId, createdAt: r.createdAt.toISOString(), current };
  }

  private promoState(p: PromoCode, uses: number): PromoCodeDto['state'] {
    if (!p.isActive) return 'inactive';
    if (p.validTo && p.validTo < new Date()) return 'expired';
    if (p.maxUses !== null && uses >= p.maxUses) return 'used';
    return 'active';
  }

  private async promoDtos(rows: Prisma.PromoCodeGetPayload<{ include: { createdBy: { select: typeof userSelect }; targetWorkspace: { select: { id: true; name: true; slug: true } }; _count: { select: { redemptions: true } } } }>[]): Promise<PromoCodeDto[]> {
    return rows.map((p) => ({
      id: p.id,
      code: p.code,
      kind: p.kind,
      value: p.value,
      periods: p.periods,
      planSlugs: p.planSlugs,
      target: p.target,
      targetWorkspaceId: p.targetWorkspaceId,
      targetWorkspace: p.targetWorkspace,
      maxUses: p.maxUses,
      perWorkspaceLimit: p.perWorkspaceLimit,
      validFrom: iso(p.validFrom),
      validTo: iso(p.validTo),
      isActive: p.isActive,
      uses: p._count.redemptions,
      createdBy: p.code.startsWith('PARRAIN-') ? 'system' : userRef(p.createdBy) ?? 'system',
      notes: p.notes,
      state: this.promoState(p, p._count.redemptions),
      createdAt: p.createdAt.toISOString(),
    }));
  }
  private readonly promoInclude = { createdBy: { select: userSelect }, targetWorkspace: { select: { id: true, name: true, slug: true } }, _count: { select: { redemptions: true } } } as const;

  async promos(q: { page: number; pageSize: number; sort?: string; state?: string[]; kind?: string[]; createdById?: string; targetWorkspaceId?: string; usedByWorkspaceId?: string; planId?: string[]; target?: string[]; q?: string }): Promise<Page<PromoCodeDto>> {
    // owner's test of 23/12 — filters by relation: who created the code, the shop it is reserved for, a shop that used it,
    // an offer it is limited to (a code keeps the slugs of its offers), who may use it
    const planSlugs = q.planId?.length ? (await prisma.plan.findMany({ where: { id: { in: q.planId } }, select: { slug: true } })).map((p) => p.slug) : null;
    const where: Prisma.PromoCodeWhereInput = {
      ...(q.kind?.length ? { kind: { in: q.kind as never } } : {}),
      ...(q.q ? { code: { contains: q.q.toUpperCase() } } : {}),
      ...(q.createdById ? { createdById: q.createdById } : {}),
      ...(q.targetWorkspaceId ? { targetWorkspaceId: q.targetWorkspaceId } : {}),
      ...(q.usedByWorkspaceId ? { redemptions: { some: { workspaceId: q.usedByWorkspaceId } } } : {}),
      ...(planSlugs ? { planSlugs: { hasSome: planSlugs } } : {}),
      ...(q.target?.length ? { target: { in: q.target as never } } : {}),
    };
    const rows = await prisma.promoCode.findMany({ where, include: this.promoInclude, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    let dtos = await this.promoDtos(rows);
    if (q.state?.length) dtos = dtos.filter((d) => q.state!.includes(d.state));
    // back office V3 (BO-06e): the sortable headers — the state and the uses are computed, so the sort is done here (the
    // sort is stable: equal rows stay newest first). A discount compares inside its kind (% with %, DA with DA).
    const s = sortOf(q.sort);
    const states = ['active', 'used', 'expired', 'inactive'];
    const by: Record<string, (a: PromoCodeDto, b: PromoCodeDto) => number> = {
      code: (a, b) => a.code.localeCompare(b.code),
      value: (a, b) => a.kind.localeCompare(b.kind) || a.value - b.value,
      uses: (a, b) => a.uses - b.uses,
      state: (a, b) => states.indexOf(a.state) - states.indexOf(b.state),
    };
    const cmp = by[s.key];
    if (cmp) dtos = [...dtos].sort((a, b) => (s.dir === 'desc' ? -cmp(a, b) : cmp(a, b)));
    else if (s.key === 'createdAt' && s.dir === 'asc') dtos = [...dtos].reverse();
    return page(dtos.slice((q.page - 1) * q.pageSize, q.page * q.pageSize), dtos.length, q);
  }

  private date(v: string | null | undefined, end = false) {
    if (v === undefined) return undefined;
    if (v === null) return null;
    return v.length === 10 ? new Date(`${v}T${end ? '23:59:59' : '00:00:00'}+01:00`) : new Date(v);
  }

  async createPromo(input: AdminCreatePromoInput, actor: AdminActor) {
    if (await prisma.promoCode.findUnique({ where: { code: input.code } })) throw new AppException('CONFLICT', {}, { code: 'validation.taken' });
    if (input.targetWorkspaceId && !(await prisma.workspace.findUnique({ where: { id: input.targetWorkspaceId } }))) throw new AppException('VALIDATION_ERROR', {}, { targetWorkspaceId: 'validation.id' });
    const from = this.date(input.validFrom);
    const to = this.date(input.validTo, true);
    if (from && to && to <= from) throw new AppException('VALIDATION_ERROR', {}, { validTo: 'validation.end_before_start' });
    const p = await prisma.promoCode.create({ data: { code: input.code, kind: input.kind, value: input.value, periods: input.periods ?? null, planSlugs: input.planSlugs, target: input.target, targetWorkspaceId: input.target === 'workspace' ? input.targetWorkspaceId ?? null : null, maxUses: input.maxUses ?? null, perWorkspaceLimit: input.perWorkspaceLimit, validFrom: from ?? null, validTo: to ?? null, createdById: actor.userId, notes: input.notes ?? null }, include: this.promoInclude });
    await this.log(actor, 'promo_code.create', 'PromoCode', p.id, null, input, null);
    return (await this.promoDtos([p]))[0]!;
  }

  async updatePromo(id: string, input: AdminUpdatePromoInput, actor: AdminActor) {
    assertUuid(id);
    const p = await prisma.promoCode.findUnique({ where: { id }, include: this.promoInclude });
    if (!p) throw notFound();
    if ((input.value !== undefined || input.periods !== undefined) && p._count.redemptions > 0) throw new AppException('CONFLICT', {}, { value: 'validation.invalid' }, { reason: 'USED' });
    // the same rule as at creation: an end before the start made a code that was never valid
    const from = input.validFrom !== undefined ? this.date(input.validFrom) : p.validFrom;
    const to = input.validTo !== undefined ? this.date(input.validTo, true) : p.validTo;
    if (from && to && to <= from) throw new AppException('VALIDATION_ERROR', {}, { validTo: 'validation.end_before_start' });
    const row = await prisma.promoCode.update({
      where: { id },
      data: {
        ...(input.maxUses !== undefined ? { maxUses: input.maxUses } : {}),
        ...(input.validFrom !== undefined ? { validFrom: this.date(input.validFrom) } : {}),
        ...(input.validTo !== undefined ? { validTo: this.date(input.validTo, true) } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.planSlugs ? { planSlugs: input.planSlugs } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.value !== undefined ? { value: input.value } : {}),
        ...(input.periods !== undefined ? { periods: input.periods } : {}),
      },
      include: this.promoInclude,
    });
    await this.log(actor, 'promo_code.update', 'PromoCode', id, Object.fromEntries(Object.keys(input).map((k) => [k, (p as Record<string, unknown>)[k]])), input, null);
    return (await this.promoDtos([row]))[0]!;
  }

  async deactivatePromo(id: string, actor: AdminActor) {
    return this.updatePromo(id, { isActive: false } as AdminUpdatePromoInput, actor);
  }

  async redemptions(id: string, q: { page: number; pageSize: number }): Promise<Page<PromoRedemptionRowDto>> {
    assertUuid(id);
    if (!(await prisma.promoCode.findUnique({ where: { id } }))) throw notFound();
    const where = { promoCodeId: id };
    const [total, rows] = await Promise.all([prisma.promoRedemption.count({ where }), prisma.promoRedemption.findMany({ where, include: { workspace: { select: { id: true, name: true, slug: true } }, user: { select: userSelect } }, orderBy: [{ redeemedAt: 'desc' }, { id: 'desc' }], ...toSkipTake(q) })]);
    return page(rows.map((r) => ({ id: r.id, workspace: r.workspace, user: userRef(r.user)!, redeemedAt: r.redeemedAt.toISOString() })), total, q);
  }
}
