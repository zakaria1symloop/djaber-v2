// 04 §3 — the only place where a quantity changes (CLAUDE.md rule 5): every change writes a `StockMovement` with
// before / after, the parent of a variant is recomputed (Σ active variants, never incremented) and low-stock is evaluated.
// CAT-05 / GDS-02 / GDS-03: manual adjustments, the movement journal, reversal, the stock dashboard and the snapshot.
import { Injectable, OnModuleInit } from '@nestjs/common';
import { prisma, Prisma, TenantContext, type MovementReason, type MovementRefType, type MovementType, type StockMovement, type Tx } from '@djaber/db';
import { LOSS_REASONS, MovementTypeValues, movementUnitCost, movementValue, renderStoredTextIn, reservedRemovalRefusal, textIn, type MovementStatsView, type ShopOptions, type StockAdjustmentInput, type StockMovementView, type StockPurchasingView } from '@djaber/shared';
import { viewerLocale } from '../../core/i18n/viewer-locale';
import { can } from '../../core/rbac/permission-matrix';
import { AppException, notFound } from '../../core/errors/app.exception';
import { page, toSkipTake, type Page } from '../../core/http/pagination';
import { originSessionId } from '../../core/tenancy/tenant.guard';
import { OutboxService } from '../../core/outbox/outbox.service';
import { algiersDay, algiersDayEnd, algiersDayStart } from '../../core/time/algiers';
import { exportDateTime, exportLabel } from '../jobs/export-cells';
import { ExportService } from '../jobs/export.service';
import { action, likePattern, shortageSince, stockStateOf } from './catalog.util';
import type { MovementsQuery, SnapshotQuery } from './dto';
import { COUNTED_PURCHASE } from '../gds/purchase-scope';
import { shopOptionsOf } from '../workspace/shop-options';
import { LowStockEvaluator } from './low-stock.evaluator';
import { thumbUrlOf } from './product-image.util';

export type MoveInput = {
  productId: string;
  variantId?: string | null;
  /** relative change, or the exact quantity wanted */
  change: { delta: number } | { setTo: number };
  /** defaults to `adjustment_in` / `adjustment_out` by the sign of the change */
  type?: MovementType;
  reason: MovementReason;
  note?: string | null;
  refType?: MovementRefType | null;
  refId?: string | null;
  actorId?: string | null;
  /**
   * PV-DJABER-03 D11 — purchase price of one unit of THIS movement when the caller knows it better than the product does: a
   * purchase receipt (the units come in at the price of the purchase line, the average cost is recomputed after). Left out
   * everywhere else: the movement keeps the cost the stock is valued at right now (variant's cost price, else the product's).
   */
  unitCost?: number | null;
  /** Admin+ `force`: the quantity may go below zero */
  allowNegative?: boolean;
  /**
   * Shop option `reservedStockRemoval` (04 §3, client row 95): set by the exits a person makes by hand (adjustment « Sortie »
   * / « Définir », reversal of a manual entry) — the units the open orders hold are not taken; `force` is the box « Forcer »
   * (left out by a path that has none: the reversal). Not set by the documents (order, sale, purchase, inventory count,
   * import, archive): they are not concerned.
   */
  reserved?: { choice: ShopOptions['reservedStockRemoval']; force?: boolean };
  /** throw STOCK_QUANTITY_ZERO instead of silently doing nothing when the quantity does not change */
  requireChange?: boolean;
  /** bulk writers (import) emit their own events */
  silent?: boolean;
  /** the refusal of a decrement below zero (order lines: ORDER_INSUFFICIENT_STOCK, 11 §6 usage rule) */
  insufficient?: (available: number, product: { name: string }) => AppException;
};
export type MoveResult = { movement: StockMovement | null; before: number; after: number; productStock: number };

type ProductLock = { id: string; name: string; sku: string; trackStock: boolean; sellOutOfStock: boolean; hasVariants: boolean; stock: number | null; minStock: number; isActive: boolean; moderationStatus: string };
type VariantLock = { id: string; name: string; sku: string | null; stock: number; minStock: number };
/** D11: the cost price read with the row lock of `move` (the value of the movement written) */
type CostLock = { costPrice: number | null };

const MOVEMENT_INCLUDE = {
  product: { select: { id: true, name: true, sku: true, price: true, hasVariants: true, trackStock: true, images: { where: { isPrimary: true }, take: 1, select: { url: true } } } },
  variant: { select: { id: true, name: true } },
  actor: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
  reverses: { select: { id: true, createdAt: true } },
  reversedBy: { select: { createdAt: true } },
} satisfies Prisma.StockMovementInclude;
type MovementRow = Prisma.StockMovementGetPayload<{ include: typeof MOVEMENT_INCLUDE }>;

/** Movements a person may counter-pass: the manual ones. The others belong to their document (order, sale, purchase, count). */
const REVERSIBLE_REF: (MovementRefType | null)[] = [null, 'manual', 'import'];
const SORTS = ['createdAt'] as const;

/**
 * Units held by orders still `new` (owner decision 2026-10-21, tester report 2026-10-20): an unconfirmed order reserves
 * its quantities without a movement, its `out` movement is written when it is confirmed. Orders created before that
 * rule already moved their stock: what they moved is subtracted, so nothing is counted twice. Key `productId:variantId`.
 */
export async function reservedQuantities(db: Tx | typeof prisma, productIds: string[], exceptOrderIds: string[] = []): Promise<Map<string, number>> {
  if (!productIds.length) return new Map();
  const ws = TenantContext.workspaceId();
  const except = exceptOrderIds.length ? Prisma.sql`AND NOT (o."id" = ANY(${exceptOrderIds}::uuid[]))` : Prisma.empty;
  const rows = await (db as typeof prisma).$queryRaw<{ productId: string; variantId: string | null; reserved: number }[]>`
    SELECT x."productId", x."variantId", sum(GREATEST(x.qty + COALESCE(m.moved, 0), 0))::int AS reserved
    FROM (
      SELECT i."orderId", i."productId", i."variantId", sum(i."quantity")::int AS qty
      FROM "OrderItem" i JOIN "Order" o ON o."id" = i."orderId"
      WHERE o."workspaceId" = ${ws}::uuid AND o."status" = 'new' AND i."productId" = ANY(${productIds}::uuid[]) ${except}
      GROUP BY 1, 2, 3
    ) x
    LEFT JOIN (
      SELECT "refId" AS "orderId", "productId", "variantId", sum("quantity")::int AS moved
      FROM "StockMovement" WHERE "refType" = 'order' AND "productId" = ANY(${productIds}::uuid[])
      GROUP BY 1, 2, 3
    ) m ON m."orderId" = x."orderId" AND m."productId" = x."productId" AND m."variantId" IS NOT DISTINCT FROM x."variantId"
    GROUP BY 1, 2`;
  return new Map(rows.filter((r) => r.reserved > 0).map((r) => [`${r.productId}:${r.variantId ?? ''}`, r.reserved]));
}

/**
 * Workflow test 20/12 (ORD-004 / ORD-015) — the products that hold units for a `new` order: stock tracked and not sold out
 * of stock (« Accepter les commandes en rupture de stock », 04 §3: nothing is held for such a product — `reserve` skips
 * it). The screens show a reserved quantity for these only: the product page read « RÉSERVÉ 2 u » for a new order that
 * held nothing.
 */
export const holdsStock = (p: { trackStock: boolean; sellOutOfStock: boolean }): boolean => p.trackStock && !p.sellOutOfStock;


@Injectable()
export class StockService implements OnModuleInit {
  constructor(
    private readonly outbox: OutboxService,
    private readonly lowStock: LowStockEvaluator,
    private readonly exports: ExportService,
  ) {}

  onModuleInit() {
    this.exports.registerSource('movements', (filters, ctx) => this.exportTable(filters as MovementsQuery, ctx.locale));
  }

  // --- the stock writer ---------------------------------------------------------------------------------------------------
  /** Row-locks the product (and the variant), applies the change, writes the movement. Must run inside a transaction. */
  async move(tx: Tx, input: MoveInput): Promise<MoveResult> {
    const ws = TenantContext.workspaceId();
    const [product] = await tx.$queryRaw<(ProductLock & CostLock)[]>`
      SELECT "id","name","sku","trackStock","sellOutOfStock","hasVariants","stock","minStock","isActive","moderationStatus"::text AS "moderationStatus","costPrice"
      FROM "Product" WHERE "id" = ${input.productId}::uuid AND "workspaceId" = ${ws}::uuid FOR UPDATE`;
    if (!product) throw notFound();
    if (!product.trackStock) throw new AppException('PRODUCT_NOT_STOCK_TRACKED');
    if (product.hasVariants && !input.variantId) throw new AppException('PRODUCT_HAS_VARIANTS');

    let variant: (VariantLock & CostLock) | undefined;
    if (input.variantId) {
      [variant] = await tx.$queryRaw<(VariantLock & CostLock)[]>`
        SELECT "id","name","sku","stock","minStock","costPrice" FROM "ProductVariant"
        WHERE "id" = ${input.variantId}::uuid AND "productId" = ${product.id}::uuid AND "workspaceId" = ${ws}::uuid AND "deletedAt" IS NULL FOR UPDATE`;
      if (!variant) throw new AppException('VARIANT_NOT_FOUND');
    }

    const before = variant ? variant.stock : (product.stock ?? 0);
    const after = 'setTo' in input.change ? input.change.setTo : before + input.change.delta;
    const delta = after - before;
    if (delta === 0) {
      if (input.requireChange) throw new AppException('STOCK_QUANTITY_ZERO', {}, { quantity: 'validation.quantity' });
      return { movement: null, before, after, productStock: product.stock ?? 0 };
    }
    // a product sold at zero stock (PV 22/10) goes below 0 for an order (backorder) and for a manual adjustment / reversal: its
    // stock is meant to go negative, so « Stock insuffisant » + « Forcer » made no sense there (client list L76, 02/12);
    // counter sales and every other product keep the rule
    const backorder = product.sellOutOfStock && (input.refType === 'order' || input.refType === 'manual');
    // shop option `reservedStockRemoval` (client row 95, owner decision 21/12/2026): a manual exit does not take the units the
    // open orders hold — `warn` (default) unless « Forcer », `refuse` always, `allow` as before 21/12. Read after the row lock:
    // an order placed meanwhile is counted. A product sold beyond its stock holds nothing (`holdsStock`): never concerned.
    // Checked before the rule of the stock below zero: the units that are free are the ones the refusal names.
    if (input.reserved && input.reserved.choice !== 'allow' && delta < 0 && holdsStock(product)) {
      const held = (await reservedQuantities(tx, [product.id])).get(`${product.id}:${variant?.id ?? ''}`) ?? 0;
      const refusal = reservedRemovalRefusal({ choice: input.reserved.choice, before, after, reserved: held, force: input.reserved.force });
      if (refusal) {
        throw new AppException('STOCK_INSUFFICIENT', { available: refusal.free }, { quantity: 'validation.quantity' }, { productId: product.id, variantId: variant?.id ?? null, available: refusal.free, physical: before, reserved: refusal.reserved, free: refusal.free, forceable: refusal.forceable && input.reserved.force !== undefined });
      }
    }
    // client list L75 (Boutique de Lalla 22/11): a stock already below 0 (orders sold at zero stock) must be refillable — only a move
    // that LOWERS the stock is refused below 0; an entry from -15 to -5 or a « définir » that raises it goes through
    if (after < 0 && delta < 0 && !input.allowNegative && !backorder) throw input.insufficient?.(before, { name: variant ? `${product.name} · ${variant.name}` : product.name }) ?? new AppException('STOCK_INSUFFICIENT', { available: before }, { quantity: 'validation.quantity' });

    let productStock = after;
    if (variant) {
      await tx.productVariant.update({ where: { id: variant.id }, data: { stock: after } });
      productStock = await this.recomputeProductStock(tx, product.id);
    } else {
      await tx.product.update({ where: { id: product.id }, data: { stock: after } });
    }
    const movement = await tx.stockMovement.create({
      data: {
        productId: product.id,
        variantId: variant?.id ?? null,
        type: input.type ?? (delta > 0 ? 'adjustment_in' : 'adjustment_out'),
        quantity: delta,
        quantityBefore: before,
        quantityAfter: after,
        // D11: what one unit cost when this was written — a loss or a breakage keeps its value whatever the price becomes
        unitCost: input.unitCost !== undefined ? input.unitCost : movementUnitCost(product.costPrice, variant?.costPrice),
        reason: input.reason,
        note: input.note ?? null,
        refType: input.refType ?? null,
        refId: input.refId ?? null,
        actorId: input.actorId === undefined ? (TenantContext.get().userId ?? null) : input.actorId,
        // wall clock, not the transaction start (`now()`): several movements of one transaction keep their order in the journal
        createdAt: new Date(),
      } as Prisma.StockMovementUncheckedCreateInput,
    });
    if (!input.silent) {
      await this.lowStock.evaluate(tx, { product, variant, before, after });
      await this.emitProductUpdated(tx, product.id);
    }
    return { movement, before, after, productStock };
  }

  /** Units held by unconfirmed orders (see `reservedQuantities`). */
  reservedQty(db: Tx | typeof prisma, productIds: string[], exceptOrderIds: string[] = []) {
    return reservedQuantities(db, productIds, exceptOrderIds);
  }

  /**
   * Checks that an order still `new` can hold `lines` (quantity ≤ stock − what the other unconfirmed orders hold), the
   * product / variant rows locked in a stable order so two orders cannot take the same last unit. Nothing is written.
   */
  async reserve(tx: Tx, orderId: string, lines: { productId: string; variantId: string | null; quantity: number }[], insufficient: (available: number, p: { name: string; productId: string; variantId: string | null; physical: number; reserved: number }) => Error, releasing: string[] = []) {
    const want = new Map<string, { productId: string; variantId: string | null; qty: number }>();
    for (const l of lines) {
      const k = `${l.productId}:${l.variantId ?? ''}`;
      const cur = want.get(k);
      want.set(k, { productId: l.productId, variantId: l.variantId, qty: (cur?.qty ?? 0) + l.quantity });
    }
    if (!want.size) return;
    const ws = TenantContext.workspaceId();
    const keys = [...want.values()].sort((a, b) => a.productId.localeCompare(b.productId) || (a.variantId ?? '').localeCompare(b.variantId ?? ''));
    // what this order already moved (an order of before the rule): only the rest needs to be available
    const moved = await tx.stockMovement.groupBy({ by: ['productId', 'variantId'], where: { refType: 'order', refId: orderId }, _sum: { quantity: true } });
    const own = new Map(moved.map((m) => [`${m.productId}:${m.variantId ?? ''}`, -(m._sum.quantity ?? 0)]));
    // `releasing`: an order this one replaces (A9) — its units are given back when the new order is in
    const held = await this.reservedQty(tx, [...new Set(keys.map((k) => k.productId))], [orderId, ...releasing]);
    for (const k of keys) {
      const [product] = await tx.$queryRaw<ProductLock[]>`
        SELECT "id","name","sku","trackStock","sellOutOfStock","hasVariants","stock","minStock","isActive","moderationStatus"::text AS "moderationStatus"
        FROM "Product" WHERE "id" = ${k.productId}::uuid AND "workspaceId" = ${ws}::uuid FOR UPDATE`;
      // not tracked, or sold at zero stock (PV 22/10): nothing to hold
      if (!product || !product.trackStock || product.sellOutOfStock) continue;
      let stock = product.stock ?? 0;
      let name = product.name;
      if (k.variantId) {
        const [variant] = await tx.$queryRaw<VariantLock[]>`SELECT "id","name","sku","stock","minStock" FROM "ProductVariant" WHERE "id" = ${k.variantId}::uuid AND "productId" = ${product.id}::uuid AND "deletedAt" IS NULL FOR UPDATE`;
        if (!variant) throw new AppException('VARIANT_NOT_FOUND');
        stock = variant.stock;
        name = `${product.name} · ${variant.name}`;
      }
      const key = `${k.productId}:${k.variantId ?? ''}`;
      const need = k.qty - (own.get(key) ?? 0);
      const available = stock - (held.get(key) ?? 0);
      if (need > 0 && need > available) throw insufficient(Math.max(0, available), { name, productId: k.productId, variantId: k.variantId, physical: stock, reserved: held.get(key) ?? 0 });
    }
  }

  /**
   * Opening quantities of products that hold their own stock, set-based (import commit: up to 2 000 rows in two
   * statements): the quantity is added and one `in` movement per product is written with before / after.
   */
  async openingStock(tx: Tx, lines: { productId: string; quantity: number }[], ref: { reason: MovementReason; refType: MovementRefType; refId?: string | null }) {
    const rows = lines.filter((l) => l.quantity > 0);
    if (!rows.length) return 0;
    const t = TenantContext.get();
    const ids = rows.map((r) => r.productId);
    const qty = rows.map((r) => r.quantity);
    return tx.$executeRaw`
      WITH upd AS (
        UPDATE "Product" p SET "stock" = COALESCE(p."stock", 0) + x.qty
        FROM unnest(${ids}::uuid[], ${qty}::int[]) AS x(id, qty)
        WHERE p."id" = x.id AND p."workspaceId" = ${t.workspaceId}::uuid AND p."trackStock" AND NOT p."hasVariants"
        RETURNING p."id" AS id, p."stock" AS after, x.qty AS qty, p."costPrice" AS cost
      )
      INSERT INTO "StockMovement" ("id","workspaceId","productId","type","quantity","quantityBefore","quantityAfter","unitCost","reason","refType","refId","actorId","createdAt")
      SELECT uuid_generate_v7(), ${t.workspaceId}::uuid, upd.id, 'in'::"MovementType", upd.qty, upd.after - upd.qty, upd.after, upd.cost,
             ${ref.reason}::"MovementReason", ${ref.refType}::"MovementRefType", ${ref.refId ?? null}::uuid, ${t.userId ?? null}::uuid, now()
      FROM upd`;
  }

  /** CAT-03: product stock = Σ stock of its active, live variants (recomputed, never incremented). */
  async recomputeProductStock(tx: Tx, productId: string): Promise<number> {
    const sum = await tx.productVariant.aggregate({ where: { productId, deletedAt: null, isActive: true }, _sum: { stock: true } });
    const stock = sum._sum.stock ?? 0;
    await tx.product.update({ where: { id: productId }, data: { stock } });
    return stock;
  }

  /** WS `product.updated { product: { id, stock, isActive, moderationStatus, lowStock } }` (03-events §2). */
  async emitProductUpdated(tx: Tx, productId: string) {
    const p = await tx.product.findFirst({
      where: { id: productId },
      select: { id: true, stock: true, minStock: true, trackStock: true, isActive: true, moderationStatus: true, deletedAt: true, variants: { where: { deletedAt: null, isActive: true }, select: { stock: true, minStock: true } } },
    });
    if (!p) return;
    const lowStock = p.trackStock && ((p.stock ?? 0) <= p.minStock || p.variants.some((v) => v.stock <= v.minStock));
    await this.outbox.ws(tx, `ws:${TenantContext.workspaceId()}`, 'product.updated', {
      id: p.id,
      product: { id: p.id, stock: p.stock, isActive: p.isActive, moderationStatus: p.moderationStatus, lowStock, archived: !!p.deletedAt },
      // M11: the tab that made the change recognises its own write (web conflict detection, M2 carry-over)
      originSessionId: originSessionId(),
    });
  }

  // --- POST /stock/adjustments (CAT-05) -----------------------------------------------------------------------------------
  async adjust(input: StockAdjustmentInput): Promise<StockMovementView> {
    if (input.type !== 'set' && input.quantity === 0) throw new AppException('STOCK_QUANTITY_ZERO', {}, { quantity: 'validation.quantity' });
    const movementId = await prisma.$transaction(async (db) => {
      const tx = db as Tx;
      const live = await tx.product.findFirst({ where: { id: input.productId, deletedAt: null }, select: { id: true } });
      if (!live) throw notFound();
      // « Sortie » and « Définir » may lower the stock: the shop's choice for the units held by open orders (an entry never asks)
      const reserved = input.type === 'in' ? undefined : { choice: (await shopOptionsOf(tx, TenantContext.workspaceId())).reservedStockRemoval, force: input.force === true };
      const r = await this.move(tx, {
        productId: input.productId,
        variantId: input.variantId ?? null,
        change: input.type === 'set' ? { setTo: input.quantity } : { delta: input.type === 'in' ? input.quantity : -input.quantity },
        reason: input.reason,
        note: input.note ?? null,
        refType: 'manual',
        allowNegative: input.force === true,
        requireChange: true,
        reserved,
      });
      return r.movement!.id;
    });
    return this.getMovement(movementId);
  }

  // --- movements journal (GDS-02) -------------------------------------------------------------------------------------------
  private async where(q: MovementsQuery): Promise<Prisma.StockMovementWhereInput> {
    const and: Prisma.StockMovementWhereInput[] = [];
    if (q.productId) and.push({ productId: q.productId });
    if (q.variantId) and.push({ variantId: q.variantId });
    if (q.type?.length) and.push({ type: { in: q.type } });
    if (q.reason?.length) and.push({ reason: { in: q.reason } });
    if (q.refType?.length) and.push({ refType: { in: q.refType } });
    if (q.refId) and.push({ refId: q.refId });
    if (q.createdById) and.push({ actorId: q.createdById === 'system' ? null : q.createdById });
    if (q.from) and.push({ createdAt: { gte: algiersDayStart(q.from) } });
    if (q.to) and.push({ createdAt: { lt: algiersDayEnd(q.to) } });
    // quantities are signed: the range applies to the absolute value
    if (q.minQty !== undefined) and.push({ OR: [{ quantity: { gte: q.minQty } }, { quantity: { lte: -q.minQty } }] });
    if (q.maxQty !== undefined) and.push({ quantity: { gte: -q.maxQty, lte: q.maxQty } });
    if (q.categoryId) and.push({ product: { categoryId: q.categoryId } });
    if (q.q && q.q.length >= 2) {
      const contains = { contains: q.q, mode: 'insensitive' as const };
      // full-test 15/11 STOCK-04: « #CMD-1023 », « ACH-1008 » or « 1023 » finds the movements of that order / sale /
      // purchase / inventory (the RÉFÉRENCE column), as the search field promises
      const term = q.q.trim().replace(/^#/, '');
      const byNumber = term.length >= 2 ? { number: { contains: term, mode: 'insensitive' as const } } : null;
      const refs = byNumber
        ? (
            await Promise.all([
              prisma.order.findMany({ where: byNumber, select: { id: true }, take: 200 }),
              prisma.sale.findMany({ where: byNumber, select: { id: true }, take: 200 }),
              prisma.purchase.findMany({ where: byNumber, select: { id: true }, take: 200 }),
              prisma.inventoryCount.findMany({ where: byNumber, select: { id: true }, take: 200 }),
            ])
          )
            .flat()
            .map((r) => r.id)
        : [];
      and.push({ OR: [{ product: { name: contains } }, { product: { sku: contains } }, { variant: { name: contains } }, { note: contains }, ...(refs.length ? [{ refId: { in: refs } }] : [])] });
    }
    return { AND: and };
  }

  private async referenceLabels(rows: { refType: MovementRefType | null; refId: string | null }[]) {
    const ids = (type: MovementRefType) => [...new Set(rows.filter((r) => r.refType === type && r.refId).map((r) => r.refId!))];
    const labels = new Map<string, string>();
    const [orders, sales, purchases, variants, inventories] = await Promise.all([
      ids('order').length ? prisma.order.findMany({ where: { id: { in: ids('order') } }, select: { id: true, number: true } }) : [],
      ids('sale').length ? prisma.sale.findMany({ where: { id: { in: ids('sale') } }, select: { id: true, number: true } }) : [],
      ids('purchase').length ? prisma.purchase.findMany({ where: { id: { in: ids('purchase') } }, select: { id: true, number: true } }) : [],
      ids('variant').length ? prisma.productVariant.findMany({ where: { id: { in: ids('variant') } }, select: { id: true, name: true } }) : [],
      ids('inventory').length ? prisma.inventoryCount.findMany({ where: { id: { in: ids('inventory') } }, select: { id: true, number: true } }) : [],
    ]);
    for (const r of [...orders, ...sales, ...purchases, ...inventories]) labels.set(r.id, r.number);
    for (const v of variants) labels.set(v.id, v.name);
    return labels;
  }

  private view(m: MovementRow, labels: Map<string, string>): StockMovementView {
    const isReversal = !!m.reverses;
    const reversible = !isReversal && !m.reversedByMovementId && REVERSIBLE_REF.includes(m.refType);
    return {
      id: m.id,
      product: {
        id: m.product.id,
        name: m.product.name,
        sku: m.product.sku,
        price: m.product.price,
        primaryImageUrl: m.product.images[0] ? thumbUrlOf(m.product.images[0].url) : null,
        hasVariants: m.product.hasVariants,
        trackStock: m.product.trackStock,
      },
      variant: m.variant,
      type: m.type,
      quantity: m.quantity,
      before: m.quantityBefore,
      after: m.quantityAfter,
      unitCost: m.unitCost,
      value: movementValue(m.quantity, m.unitCost),
      reason: m.reason,
      note: renderStoredTextIn(m.note, viewerLocale()),
      // never a raw id as the label (STOCK-06): a reversal's refId is the movement it cancels, said by `reversalOf`
      reference: m.refType && m.refId ? { type: m.refType, id: m.refId, label: labels.get(m.refId) ?? '' } : null,
      actor: m.actor,
      reversed: !!m.reversedByMovementId,
      reversalOf: m.reverses ? { id: m.reverses.id, createdAt: m.reverses.createdAt.toISOString() } : null,
      reversedAt: m.reversedBy?.createdAt.toISOString() ?? null,
      lockedBy: reversible ? null : m.reversedByMovementId ? 'reversed' : isReversal ? 'reversal' : 'document',
      createdAt: m.createdAt.toISOString(),
      actions: [action('open_product', 'catalog.read'), action('reverse', 'stock.adjust', { reasonCode: reversible ? undefined : 'GDS_MOVEMENT_IMMUTABLE' })],
    };
  }

  private async views(rows: MovementRow[]) {
    const labels = await this.referenceLabels(rows);
    return rows.map((r) => this.view(r, labels));
  }

  async listMovements(q: MovementsQuery): Promise<Page<StockMovementView>> {
    const field = (q.sort ?? '-createdAt').replace(/^-/, '');
    if (!(SORTS as readonly string[]).includes(field)) throw new AppException('BAD_REQUEST');
    const dir = (q.sort ?? '-createdAt').startsWith('-') ? 'desc' : 'asc';
    const where = await this.where(q);
    const paging = q.limit ? { skip: 0, take: q.limit } : toSkipTake(q);
    const [rows, total] = await Promise.all([
      prisma.stockMovement.findMany({ where, include: MOVEMENT_INCLUDE, orderBy: [{ createdAt: dir }, { id: dir }], ...paging }),
      prisma.stockMovement.count({ where }),
    ]);
    return page(await this.views(rows), total, q.limit ? { page: 1, pageSize: q.limit } : q);
  }

  /** `GET /stock/movements/stats` — counts and units per type of the filtered journal (quantities are signed). */
  async movementStats(q: MovementsQuery): Promise<MovementStatsView> {
    const where = await this.where(q);
    const rows = await prisma.stockMovement.groupBy({ by: ['type'], where, _count: { _all: true }, _sum: { quantity: true } });
    const byType = Object.fromEntries(MovementTypeValues.map((t) => [t, { count: 0, units: 0 }])) as MovementStatsView['byType'];
    let unitsIn = 0;
    let unitsOut = 0;
    for (const r of rows) {
      const units = r._sum.quantity ?? 0;
      byType[r.type] = { count: r._count._all, units: Math.abs(units) };
    }
    // in / out split on the sign of each movement (an inventory or a reversal can go both ways)
    const signed = await prisma.stockMovement.groupBy({ by: ['type'], where: { AND: [where, { quantity: { gt: 0 } }] }, _sum: { quantity: true } });
    for (const r of signed) unitsIn += r._sum.quantity ?? 0;
    const neg = await prisma.stockMovement.groupBy({ by: ['type'], where: { AND: [where, { quantity: { lt: 0 } }] }, _sum: { quantity: true } });
    for (const r of neg) unitsOut += Math.abs(r._sum.quantity ?? 0);
    // PV-DJABER-03 D11: money figures read from the unit cost kept on each movement (the same value as the VALEUR column of
    // the journal), no longer from today's cost price. Losses and breakage = the exits with one of these two reasons that
    // were not counter-passed (a loss entered by mistake and reversed is not a loss).
    let netValue: number | null = null;
    let losses: MovementStatsView['losses'] = null;
    if (TenantContext.get().stockMode === 'advanced') {
      const ws = TenantContext.workspaceId();
      const ids = (await prisma.stockMovement.findMany({ where, select: { id: true }, take: 100_000 })).map((m) => m.id);
      netValue = 0;
      losses = { value: 0, units: 0, unknownUnits: 0 };
      if (ids.length) {
        const lost = Prisma.sql`m."reason"::text = ANY(${[...LOSS_REASONS]}::text[]) AND m."quantity" < 0 AND m."reversedByMovementId" IS NULL`;
        const [v] = await prisma.$queryRaw<{ net: number; lossValue: number; lossUnits: number; lossUnknown: number }[]>`
          SELECT COALESCE(sum(m."quantity"::bigint * m."unitCost"), 0)::float8 AS "net",
                 COALESCE(sum(-m."quantity"::bigint * m."unitCost") FILTER (WHERE ${lost}), 0)::float8 AS "lossValue",
                 COALESCE(sum(-m."quantity") FILTER (WHERE ${lost}), 0)::int AS "lossUnits",
                 COALESCE(sum(-m."quantity") FILTER (WHERE ${lost} AND m."unitCost" IS NULL), 0)::int AS "lossUnknown"
          FROM "StockMovement" m
          WHERE m."workspaceId" = ${ws}::uuid AND m."id" = ANY(${ids}::uuid[])`;
        netValue = Math.round(v?.net ?? 0);
        losses = { value: Math.round(v?.lossValue ?? 0), units: v?.lossUnits ?? 0, unknownUnits: v?.lossUnknown ?? 0 };
      }
    }
    return { count: rows.reduce((n, r) => n + r._count._all, 0), unitsIn, unitsOut, net: unitsIn - unitsOut, byType, netValue, losses };
  }

  async getMovement(id: string): Promise<StockMovementView> {
    const row = await prisma.stockMovement.findFirst({ where: { id }, include: MOVEMENT_INCLUDE });
    if (!row) throw notFound();
    return (await this.views([row]))[0]!;
  }

  /** `POST /stock/movements/:id/reverse` — the journal is append-only: a new inverse movement with reason `correction`. */
  async reverse(id: string, note?: string | null): Promise<StockMovementView> {
    const inverseId = await prisma.$transaction(async (db) => {
      const tx = db as Tx;
      const m = await tx.stockMovement.findFirst({ where: { id }, include: { reverses: { select: { id: true } }, product: { select: { deletedAt: true } } } });
      if (!m) throw notFound();
      if (m.reverses || m.reversedByMovementId || !REVERSIBLE_REF.includes(m.refType) || m.product.deletedAt) throw new AppException('GDS_MOVEMENT_IMMUTABLE');
      // the reversal of an entry is a manual exit: it does not take the units held by open orders either (shop option
      // `reservedStockRemoval`; a reversal has no « Forcer », as for the stock below zero — `allow` keeps it as before 21/12)
      const reserved = m.quantity > 0 ? { choice: (await shopOptionsOf(tx, TenantContext.workspaceId())).reservedStockRemoval } : undefined;
      const r = await this.move(tx, {
        productId: m.productId,
        variantId: m.variantId,
        change: { delta: -m.quantity },
        reason: 'correction',
        note: note ?? null,
        refType: 'manual',
        refId: m.id,
        requireChange: true,
        reserved,
      });
      // conditional update: two concurrent reversals of the same movement cannot both succeed
      const claimed = await tx.stockMovement.updateMany({ where: { id: m.id, reversedByMovementId: null }, data: { reversedByMovementId: r.movement!.id } });
      if (!claimed.count) throw new AppException('GDS_MOVEMENT_IMMUTABLE');
      return r.movement!.id;
    });
    return this.getMovement(inverseId);
  }

  private async exportTable(q: MovementsQuery, locale: 'fr' | 'ar' | 'en') {
    const rows = await this.views(await prisma.stockMovement.findMany({ where: await this.where(q), include: MOVEMENT_INCLUDE, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50_000 }));
    const h = MOVEMENT_HEADERS[locale] ?? MOVEMENT_HEADERS.fr;
    type R = StockMovementView;
    return {
      sheetName: h.sheet,
      fileName: `mouvements-${algiersDay()}`,
      rows,
      columns: [
        { header: h.date, value: (r: R) => exportDateTime(r.createdAt) },
        { header: h.product, value: (r: R) => r.product.name },
        { header: 'SKU', value: (r: R) => r.product.sku },
        { header: h.variant, value: (r: R) => r.variant?.name ?? '' },
        { header: h.type, value: (r: R) => exportLabel(locale, 'enum.StockMovement.type', r.type) },
        { header: h.quantity, value: (r: R) => r.quantity },
        { header: h.before, value: (r: R) => r.before },
        { header: h.after, value: (r: R) => r.after },
        // D11: the purchase price kept on the movement and its value (quantity × price, signed as the quantity); empty when unknown
        { header: h.unitCost, value: (r: R) => r.unitCost ?? '' },
        { header: h.value, value: (r: R) => r.value ?? '' },
        { header: h.reason, value: (r: R) => exportLabel(locale, 'enum.StockMovement.reason', r.reason) },
        { header: h.note, value: (r: R) => r.note ?? '' },
        // J07-11: a reversal names what it cancels, as on the screen (« Contre-passation du mouvement du 16/11/2026 »)
        { header: h.reference, value: (r: R) => (r.reversalOf ? (textIn('movements.reversalOf', locale, { date: dmy(algiersDay(new Date(r.reversalOf.createdAt))) }) ?? '') : (r.reference?.label ?? '')) },
        { header: h.actor, value: (r: R) => (r.actor ? `${r.actor.firstName} ${r.actor.lastName}`.trim() : '') },
      ],
    };
  }

  // --- GET /stock/overview (GDS-01) -----------------------------------------------------------------------------------------
  async overview() {
    const t = TenantContext.get();
    const ws = t.workspaceId;
    const [totals] = await prisma.$queryRaw<
      { total: number; active: number; tracked: number; services: number; low: number; out: number; items: number; cost: number; retail: number; knownRetail: number; unknownUnits: number }[]
    >`
      WITH lines AS (
        -- one line per stock holder: a tracked product without variants, or an active variant of a tracked product
        -- J11-3: cost NULL = unknown cost price (left out of the value at cost, counted in unknownUnits)
        SELECT p."id" AS pid, COALESCE(p."stock", 0) AS qty, p."minStock" AS min, p."costPrice" AS cost, p."price" AS price
        FROM "Product" p
        WHERE p."workspaceId" = ${ws}::uuid AND p."deletedAt" IS NULL AND p."trackStock" AND NOT p."hasVariants"
        UNION ALL
        SELECT p."id", v."stock", v."minStock", COALESCE(v."costPrice", p."costPrice"), v."price"
        FROM "ProductVariant" v JOIN "Product" p ON p."id" = v."productId"
        WHERE p."workspaceId" = ${ws}::uuid AND p."deletedAt" IS NULL AND p."trackStock" AND p."hasVariants" AND v."deletedAt" IS NULL AND v."isActive"
      ), alerts AS (
        SELECT pid, bool_or(qty <= 0) AS any_out, bool_and(qty <= 0) AS all_out, bool_or(qty > 0 AND qty <= min) AS any_low FROM lines GROUP BY pid
      )
      SELECT
        (SELECT count(*) FROM "Product" WHERE "workspaceId" = ${ws}::uuid AND "deletedAt" IS NULL)::int AS total,
        (SELECT count(*) FROM "Product" WHERE "workspaceId" = ${ws}::uuid AND "deletedAt" IS NULL AND "isActive")::int AS active,
        (SELECT count(*) FROM "Product" WHERE "workspaceId" = ${ws}::uuid AND "deletedAt" IS NULL AND "trackStock")::int AS tracked,
        (SELECT count(*) FROM "Product" WHERE "workspaceId" = ${ws}::uuid AND "deletedAt" IS NULL AND NOT "trackStock")::int AS services,
        (SELECT count(*) FROM alerts WHERE NOT all_out AND (any_low OR any_out))::int AS low,
        (SELECT count(*) FROM alerts WHERE all_out)::int AS out,
        COALESCE((SELECT sum(GREATEST(qty, 0)) FROM lines), 0)::int AS items,
        COALESCE((SELECT sum(GREATEST(qty, 0)::bigint * cost) FROM lines WHERE cost IS NOT NULL), 0)::float8 AS cost,
        COALESCE((SELECT sum(GREATEST(qty, 0)::bigint * price) FROM lines), 0)::float8 AS retail,
        COALESCE((SELECT sum(GREATEST(qty, 0)::bigint * price) FROM lines WHERE cost IS NOT NULL), 0)::float8 AS "knownRetail",
        COALESCE((SELECT sum(GREATEST(qty, 0)) FROM lines WHERE cost IS NULL), 0)::int AS "unknownUnits"`;
    const x = totals!;
    const advanced = t.stockMode === 'advanced';
    const recent = await this.listMovements({ page: 1, pageSize: 25, limit: 10 } as MovementsQuery);
    return {
      mode: t.stockMode,
      totalProducts: x.total,
      activeProducts: x.active,
      trackedProducts: x.tracked,
      services: x.services,
      lowStockCount: x.low,
      outOfStockCount: x.out,
      totalItems: x.items,
      // simple mode has no cost price (ONB-03): the value at cost is an advanced figure
      valueAtCost: advanced ? Math.round(x.cost) : null,
      valueAtRetail: Math.round(x.retail),
      // J11-3: units whose cost price is unknown — not in `valueAtCost` (the tiles say « hors N articles sans prix de revient »)
      unknownCostUnits: advanced ? x.unknownUnits : null,
      // the margin compares the same lines: retail and cost of the lines with a known cost price
      potentialMargin: advanced ? Math.round(x.knownRetail - x.cost) : null,
      recentMovements: recent.data,
      purchasing: advanced && can(t.role, 'gds.read') ? await this.purchasing() : null,
    };
  }

  /** Block "ACHATS & FOURNISSEURS" of the stock dashboard (M2 carry-over, advanced mode, `gds.read`). */
  private async purchasing(): Promise<StockPurchasingView> {
    const now = new Date();
    const [open, late, due, suppliers, bought, restock] = await Promise.all([
      prisma.purchase.aggregate({ where: { status: { in: ['pending', 'partial'] } }, _count: { _all: true }, _sum: { total: true } }),
      prisma.purchase.count({ where: { status: { in: ['pending', 'partial'] }, expectedAt: { lt: now } } }),
      prisma.purchase.findMany({ where: COUNTED_PURCHASE, select: { total: true, amountPaid: true } }),
      prisma.supplier.count({ where: { deletedAt: null, isActive: true } }),
      prisma.purchase.aggregate({ where: { ...COUNTED_PURCHASE, purchasedAt: { gte: new Date(now.getTime() - 30 * 86_400_000) } }, _sum: { total: true } }),
      prisma.stockRecommendation.count({ where: { status: 'active', type: { in: ['restock', 'stockout_imminent'] } } }),
    ]);
    return {
      pendingReceipt: open._count._all,
      pendingValue: open._sum.total ?? 0,
      late,
      dueToSuppliers: due.reduce((s, p) => s + Math.max(0, p.total - p.amountPaid), 0),
      activeSuppliers: suppliers,
      purchased30d: bought._sum.total ?? 0,
      restockSuggestions: restock,
    };
  }

  /** `GET /products/low-stock` — alert lines (products and variants at or below their threshold), worst first. */
  async lowStockLines(limit = 200) {
    const ws = TenantContext.workspaceId();
    const rows = await prisma.$queryRaw<{ productId: string; variantId: string | null; name: string; variantName: string | null; sku: string | null; stock: number; minStock: number; imageUrl: string | null }[]>`
      SELECT * FROM (
        SELECT p."id" AS "productId", NULL::uuid AS "variantId", p."name", NULL::text AS "variantName", p."sku", COALESCE(p."stock", 0) AS "stock", p."minStock",
               (SELECT i."url" FROM "ProductImage" i WHERE i."productId" = p."id" AND i."isPrimary" LIMIT 1) AS "imageUrl"
        FROM "Product" p
        WHERE p."workspaceId" = ${ws}::uuid AND p."deletedAt" IS NULL AND p."trackStock" AND NOT p."hasVariants" AND COALESCE(p."stock", 0) <= p."minStock"
        UNION ALL
        SELECT p."id", v."id", p."name", v."name", COALESCE(v."sku", p."sku"), v."stock", v."minStock",
               (SELECT i."url" FROM "ProductImage" i WHERE i."productId" = p."id" AND i."isPrimary" LIMIT 1)
        FROM "ProductVariant" v JOIN "Product" p ON p."id" = v."productId"
        WHERE p."workspaceId" = ${ws}::uuid AND p."deletedAt" IS NULL AND p."trackStock" AND p."hasVariants" AND v."deletedAt" IS NULL AND v."isActive" AND v."stock" <= v."minStock"
      ) AS a ORDER BY a."stock" ASC, a."name" ASC LIMIT ${limit}`;
    return rows.map((r) => ({
      productId: r.productId,
      variantId: r.variantId,
      name: r.name,
      variantName: r.variantName,
      sku: r.sku,
      stock: r.stock,
      minStock: r.minStock,
      state: stockStateOf(r.stock, r.minStock),
      primaryImageUrl: r.imageUrl ? thumbUrlOf(r.imageUrl) : null,
    }));
  }

  /**
   * Home "À traiter" STOCK cards (ANA-01, UX-062 / UX-065): every alert line (same set as `lowStockLines`) with `since` =
   * the moment it reached its threshold / 0 (`shortageSince`), read from the stock movements in ONE grouped query
   * (index `StockMovement(workspaceId, productId, createdAt)`), sorted out first, then oldest first.
   */
  async shortageLines(now = new Date()) {
    const ws = TenantContext.workspaceId();
    const rows = await prisma.$queryRaw<{ productId: string; variantId: string | null; name: string; variantName: string | null; stock: number; minStock: number; createdAt: Date; outAt: Date | null; lowAt: Date | null }[]>`
      WITH lines AS (
        SELECT p."id" AS pid, NULL::uuid AS vid, p."name", NULL::text AS vname, COALESCE(p."stock", 0) AS stock, p."minStock" AS min, p."createdAt" AS created
        FROM "Product" p
        WHERE p."workspaceId" = ${ws}::uuid AND p."deletedAt" IS NULL AND p."trackStock" AND NOT p."hasVariants" AND COALESCE(p."stock", 0) <= p."minStock"
        UNION ALL
        SELECT p."id", v."id", p."name", v."name", v."stock", v."minStock", v."createdAt"
        FROM "ProductVariant" v JOIN "Product" p ON p."id" = v."productId"
        WHERE p."workspaceId" = ${ws}::uuid AND p."deletedAt" IS NULL AND p."trackStock" AND p."hasVariants" AND v."deletedAt" IS NULL AND v."isActive" AND v."stock" <= v."minStock"
      )
      SELECT l.pid AS "productId", l.vid AS "variantId", l."name", l.vname AS "variantName", l.stock::int AS "stock", l.min::int AS "minStock", l.created AS "createdAt",
             max(m."createdAt") FILTER (WHERE m."quantityBefore" > 0 AND m."quantityAfter" <= 0) AS "outAt",
             max(m."createdAt") FILTER (WHERE m."quantityBefore" > l.min AND m."quantityAfter" <= l.min) AS "lowAt"
      FROM lines l
      LEFT JOIN "StockMovement" m ON m."workspaceId" = ${ws}::uuid AND m."productId" = l.pid AND m."variantId" IS NOT DISTINCT FROM l.vid
        AND m."quantityAfter" <= GREATEST(l.min, 0) AND m."quantityBefore" > m."quantityAfter"
      GROUP BY l.pid, l.vid, l."name", l.vname, l.stock, l.min, l.created`;
    return rows
      .map((r) => ({
        productId: r.productId,
        variantId: r.variantId,
        name: r.name,
        variantName: r.variantName,
        stock: r.stock,
        minStock: r.minStock,
        state: stockStateOf(r.stock, r.minStock),
        since: shortageSince({ stock: r.stock, minStock: r.minStock, createdAt: r.createdAt }, r, now),
      }))
      .sort((a, b) => Number(b.state === 'out') - Number(a.state === 'out') || a.since.getTime() - b.since.getTime() || `${a.productId}:${a.variantId ?? ''}`.localeCompare(`${b.productId}:${b.variantId ?? ''}`));
  }

  // --- GET /stock/snapshot?date (06 §8.6) -----------------------------------------------------------------------------------
  /** Stock as of the end of `date` (Africa/Algiers) = current quantity − movements written after that instant. */
  async snapshot(q: SnapshotQuery) {
    const ws = TenantContext.workspaceId();
    const workspace = await prisma.workspace.findUnique({ where: { id: ws }, select: { createdAt: true } });
    if (!workspace || q.date < algiersDay(workspace.createdAt)) throw new AppException('INVALID_DATE_RANGE', {}, { date: 'validation.date' });
    const end = algiersDayEnd(q.date);
    const category = q.categoryId ? Prisma.sql`AND p."categoryId" = ${q.categoryId}::uuid` : Prisma.empty;
    const pattern = q.q && q.q.length >= 2 ? likePattern(q.q) : null;
    const search = pattern ? Prisma.sql`AND (f_unaccent(p."name") ILIKE f_unaccent(${pattern}) OR p."sku" ILIKE ${pattern})` : Prisma.empty;
    const lines = Prisma.sql`
      SELECT p."id" AS "productId", NULL::uuid AS "variantId", p."name" AS "name", p."sku" AS "sku", p."createdAt" AS "createdAt",
             COALESCE(p."stock", 0) - COALESCE((SELECT sum(m."quantity") FROM "StockMovement" m WHERE m."productId" = p."id" AND m."variantId" IS NULL AND m."createdAt" >= ${end}), 0) AS qty,
             COALESCE(p."costPrice", 0) AS cost
      FROM "Product" p
      WHERE p."workspaceId" = ${ws}::uuid AND p."deletedAt" IS NULL AND p."trackStock" AND NOT p."hasVariants" AND p."createdAt" < ${end} ${category} ${search}
      UNION ALL
      SELECT p."id", v."id", p."name" || ' — ' || v."name", COALESCE(v."sku", p."sku"), v."createdAt",
             v."stock" - COALESCE((SELECT sum(m."quantity") FROM "StockMovement" m WHERE m."variantId" = v."id" AND m."createdAt" >= ${end}), 0),
             COALESCE(v."costPrice", p."costPrice", 0)
      FROM "ProductVariant" v JOIN "Product" p ON p."id" = v."productId"
      WHERE p."workspaceId" = ${ws}::uuid AND p."deletedAt" IS NULL AND p."trackStock" AND p."hasVariants" AND v."deletedAt" IS NULL AND v."createdAt" < ${end} ${category} ${search}`;
    const { skip, take } = toSkipTake(q);
    const [rows, [agg]] = await Promise.all([
      prisma.$queryRaw<{ productId: string; variantId: string | null; name: string; sku: string | null; qty: number | bigint; cost: number }[]>`
        SELECT * FROM (${lines}) AS s ORDER BY s."name" ASC, s."createdAt" ASC LIMIT ${take} OFFSET ${skip}`,
      prisma.$queryRaw<{ total: number; value: number }[]>`SELECT count(*)::int AS total, COALESCE(sum(GREATEST(s.qty, 0)::bigint * s.cost), 0)::float8 AS value FROM (${lines}) AS s`,
    ]);
    const data = rows.map((r) => {
      const quantityAtDate = Number(r.qty);
      return { productId: r.productId, variantId: r.variantId, name: r.name, sku: r.sku, quantityAtDate, costPriceAtDate: r.cost, valueAtDate: Math.max(quantityAtDate, 0) * r.cost };
    });
    return { ...page(data, agg?.total ?? 0, q), meta: { totalValue: Math.round(agg?.value ?? 0), date: q.date } };
  }
}

/** `YYYY-MM-DD` ⇒ « dd/mm/yyyy » (export cells). */
const dmy = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;

const MOVEMENT_HEADERS = {
  fr: { sheet: 'Mouvements', date: 'Date', product: 'Produit', variant: 'Variante', type: 'Type', quantity: 'Quantité', before: 'Avant', after: 'Après', unitCost: "Prix d'achat unitaire (DA)", value: 'Valeur (DA)', reason: 'Motif', note: 'Note', reference: 'Référence', actor: 'Par' },
  en: { sheet: 'Movements', date: 'Date', product: 'Product', variant: 'Variant', type: 'Type', quantity: 'Quantity', before: 'Before', after: 'After', unitCost: 'Unit purchase price (DA)', value: 'Value (DA)', reason: 'Reason', note: 'Note', reference: 'Reference', actor: 'By' },
  ar: { sheet: 'الحركات', date: 'التاريخ', product: 'المنتج', variant: 'المتغيّر', type: 'النوع', quantity: 'الكمية', before: 'قبل', after: 'بعد', unitCost: 'سعر شراء الوحدة (دج)', value: 'القيمة (دج)', reason: 'السبب', note: 'ملاحظة', reference: 'المرجع', actor: 'بواسطة' },
} as const;
