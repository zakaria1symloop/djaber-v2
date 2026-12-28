// CDC §8.4 — worker side of the connected shops and ERP (docs/specs/16-store-connectors.md §4–§7). One sync at a time per
// connection: 1. read what changed there, 2. send what changed here, 3. balance the quantities. A shop only « rings »
// (`/store-sync/ring`); nothing it sends in that call is trusted, everything is read from it with the signed calls.
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { CreateProductSchema, isPluginStore, readStoreOptions, STORE_SYNC_DEBOUNCE_MS, type CancelReasonName, type CreateOrderInput, type ErrorCode, type OdooLogin, type OrderDeliveryInput, type StoreOptions } from '@djaber/shared';
import { Prisma, prisma, TenantContext, type StoreConnection, type StoreLink, type Tx } from '@djaber/db';
import { ConfigService } from '../../../core/config/config.service';
import { CryptoService } from '../../../core/crypto/crypto.service';
import { AppException } from '../../../core/errors/app.exception';
import { ProcessorRegistry } from '../../../core/queue/processor.registry';
import { QueueService } from '../../../core/queue/queue.service';
import { StorageService } from '../../../core/storage/storage.service';
import { TenantResolver } from '../../../core/tenancy/tenant.resolver';
import { fold } from '../../ai/tools/wilaya-aliases';
import { ProductImageService } from '../../catalog/product-image.service';
import { ProductService } from '../../catalog/product.service';
import { reservedQuantities, StockService } from '../../catalog/stock.service';
import { VariantService } from '../../catalog/variant.service';
import type { ImportCatalog } from '../../orders/order-import-rows';
import { OrderWorkflowService } from '../../orders/order-workflow.service';
import { OrderService } from '../../orders/order.service';
import { NotificationProducer } from '../../notifications/notification.producer';
import { planAllowance } from '../integrations.util';
import { OdooStoreGateway } from './odoo.gateway';
import { PluginStoreGateway } from './plugin.gateway';
import { readArticles } from './sage-files';
import { clientNameOf, contentHash, factsOf, linePrice, phoneOf, placeOf, sameTaken, shopTarget, skuOf, stateFor, statusFromStore, sumTaken, toCreateProduct, unexplained, type OrderStatus, type ProductFacts } from './store-rules';
import { StoreApiError, STORE_ERROR_CODE, unitKey, type OrderPush, type StoreGateway, type StoreOrder, type StoreOrderState, type StoreProduct, type TakenByUnit } from './store.gateway';

const LEASE_MS = 10 * 60_000;
const MAX_PAGES = 60;
const OUT_PER_RUN = 100;
const STOCK_BATCH = 100;
const UNREACHABLE_GRACE_MS = 30 * 60_000;
/** An order closed for longer than this no longer moves the shop's quantities. */
const CLOSED_AFTER_MS = 14 * 86_400_000;
const RUNS_KEPT_DAYS = 30;

export type SyncTrigger = 'change' | 'schedule' | 'manual' | 'connect' | 'file';
type ProductData = { remote?: ProductFacts; local?: LocalFacts; images?: string[]; key?: string };
type LocalFacts = { name: string; description: string; price: number; oldPrice: number | null; variants: Record<string, number> };
type OrderData = { status?: OrderStatus; ignored?: boolean; importing?: string };
type FileJob = { connectionId: string; storageKey: string; fileName: string; mime: string };
type IssueKind = 'product_in' | 'product_out' | 'order_in' | 'order_out' | 'stock_out' | 'status_in';
type Ctx = { c: StoreConnection; g: StoreGateway; o: StoreOptions; counts: Record<string, number>; geo?: Pick<ImportCatalog, 'wilayas' | 'communes'>; /** products created by this very exchange */ fresh: Set<string>; done: Set<string> };
type Unit = { link: StoreLink; unit: string; productId: string; variantId: string | null };

const pData = (l: StoreLink) => (l.data ?? {}) as ProductData;
const oData = (l: StoreLink) => (l.data ?? {}) as OrderData;
const json = (v: unknown) => v as Prisma.InputJsonValue;

@Injectable()
export class StoreSyncService implements OnModuleInit {
  private readonly log = new Logger(StoreSyncService.name);
  /** workspaces with a connection, re-read every 15 s: the outbox tap must cost nothing to the others */
  private readonly known = new Map<string, { at: number; ids: string[] }>();
  /** tests: a simulated shop per connection */
  readonly gateways = new Map<string, StoreGateway>();

  constructor(
    private readonly registry: ProcessorRegistry,
    private readonly queue: QueueService,
    private readonly crypto: CryptoService,
    private readonly config: ConfigService,
    private readonly tenants: TenantResolver,
    private readonly products: ProductService,
    private readonly variants: VariantService,
    private readonly images: ProductImageService,
    private readonly stock: StockService,
    private readonly orders: OrderService,
    private readonly workflow: OrderWorkflowService,
    private readonly notifications: NotificationProducer,
    private readonly storage: StorageService,
  ) {}

  onModuleInit() {
    this.registry.tapOutbox((row) => this.onOutboxRow(row));
    this.registry.register('jobs', 'store-sync', (d: { connectionId: string; trigger?: SyncTrigger }) => this.sync(d.connectionId, d.trigger ?? 'change'));
    this.registry.register('jobs', 'store-file-import', (d: FileJob) => this.takeFile(d));
    this.registry.cron('sched-store-sync', '*/5 * * * *', () => this.sweep());
  }

  // --- when to sync ------------------------------------------------------------------------------------------------------
  /** An order or a quantity changed in Djaber. */
  private async onOutboxRow(row: { topic: string; workspaceId: string | null; payload: any }) {
    if (row.topic !== 'sheets' && !(row.topic === 'ws' && ['product.updated', 'order.deleted'].includes(row.payload?.event))) return;
    const ws = row.workspaceId ?? /^ws:([0-9a-f-]{36})$/.exec(String(row.payload?.room ?? ''))?.[1];
    if (!ws) return;
    let k = this.known.get(ws);
    if (!k || Date.now() - k.at > 5_000) {
      const rows = await TenantContext.runSystem(() => prisma.storeConnection.findMany({ where: { workspaceId: ws, activatedAt: { not: null }, kind: { not: 'sage' } }, select: { id: true } }));
      this.known.set(ws, (k = { at: Date.now(), ids: rows.map((r) => r.id) }));
    }
    for (const id of k.ids) await this.request(id, 'change');
  }

  /** Marks the connection and queues one sync for the next seconds (several changes = one sync). */
  async request(connectionId: string, trigger: SyncTrigger, delayMs = STORE_SYNC_DEBOUNCE_MS) {
    await TenantContext.runSystem(() => prisma.storeConnection.updateMany({ where: { id: connectionId }, data: { dirtyAt: new Date() } }));
    const slot = Math.floor(Date.now() / STORE_SYNC_DEBOUNCE_MS);
    await this.queue.add('jobs', 'store-sync', { connectionId, trigger }, `store-sync:${connectionId}:${trigger === 'change' ? slot : `${trigger}-${Date.now()}`}`, { delay: delayMs, removeOnComplete: true, removeOnFail: true });
  }

  /** Every 5 minutes: the changes a shop could not announce, and the connections in error. */
  async sweep() {
    const rows = await TenantContext.runSystem(() => prisma.storeConnection.findMany({ where: { activatedAt: { not: null }, kind: { not: 'sage' }, workspace: { suspendedAt: null } }, select: { id: true } }));
    for (const r of rows) await this.queue.add('jobs', 'store-sync', { connectionId: r.id, trigger: 'schedule' }, `store-sync:${r.id}:schedule-${Math.floor(Date.now() / 60_000)}`, { removeOnComplete: true, removeOnFail: true });
    return { queued: rows.length };
  }

  gateway(c: StoreConnection): StoreGateway {
    const fake = this.gateways.get(c.id);
    if (fake) return fake;
    const http = { isProd: this.config.isProd, allowLive: this.config.get('STORES_ALLOW_LIVE') };
    if (c.kind === 'odoo') return new OdooStoreGateway(http, this.crypto.decryptJson<OdooLogin>(c.sealed));
    if (isPluginStore(c.kind) && c.url) return new PluginStoreGateway(http, { id: c.id, url: c.url, secret: this.crypto.decrypt(c.sealed) });
    throw new AppException('STORE_SYNC_KIND');
  }

  /** Runs `fn` as the workspace, acting for the connection. */
  async asStore<T>(c: Pick<StoreConnection, 'id' | 'workspaceId'>, fn: () => Promise<T>): Promise<T | null> {
    const tenant = await this.tenants.forWorker(c.workspaceId);
    if (tenant.suspended) return null;
    return TenantContext.run({ ...tenant, role: 'owner', userId: undefined, readOnly: false, storeConnectionId: c.id }, fn);
  }

  // --- one sync ----------------------------------------------------------------------------------------------------------
  /** Job `jobs/store-sync`. A second job while one runs only leaves its mark: the running one starts again. */
  async sync(connectionId: string, trigger: SyncTrigger): Promise<{ status: string; counts?: Record<string, number> }> {
    let total: Record<string, number> = {};
    for (let round = 0; round < 5; round++) {
      const started = new Date();
      const claim = await TenantContext.runSystem(() => prisma.storeConnection.updateMany({ where: { id: connectionId, activatedAt: { not: null }, OR: [{ runningAt: null }, { runningAt: { lt: new Date(Date.now() - LEASE_MS) } }] }, data: { runningAt: started } }));
      if (!claim.count) return { status: round ? 'done' : 'busy', counts: total };
      const c = (await TenantContext.runSystem(() => prisma.storeConnection.findUnique({ where: { id: connectionId } })))!;
      let failed = false;
      try {
        if (!(await planAllowance(c.workspaceId)).features.includes('store_connectors')) return { status: 'plan' };
        const counts = await this.asStore(c, () => this.run(c, trigger, started));
        if (!counts) return { status: 'suspended' };
        for (const [k, n] of Object.entries(counts)) total = { ...total, [k]: (total[k] ?? 0) + n };
      } catch (e) {
        failed = true;
        await this.failed(c, e, trigger, started);
      } finally {
        await TenantContext.runSystem(() => prisma.storeConnection.updateMany({ where: { id: connectionId, runningAt: { not: null } }, data: { runningAt: null } }));
      }
      if (failed) return { status: 'error' };
      const clean = await TenantContext.runSystem(() => prisma.storeConnection.updateMany({ where: { id: connectionId, OR: [{ dirtyAt: null }, { dirtyAt: { lte: started } }] }, data: { dirtyAt: null } }));
      if (clean.count) return { status: 'done', counts: total };
      trigger = 'change';
    }
    return { status: 'more', counts: total };
  }

  private async beat(c: StoreConnection) {
    await prisma.storeConnection.updateMany({ where: { id: c.id }, data: { runningAt: new Date() } });
  }

  private async run(c: StoreConnection, trigger: SyncTrigger, started: Date) {
    const x: Ctx = { c, g: this.gateway(c), o: readStoreOptions(c.kind, c.options), counts: {}, done: new Set(), fresh: new Set() };
    if (!c.remoteVersion || trigger === 'connect') {
      this.known.delete(c.workspaceId); // the changes made from now on concern this shop too
      const who = await x.g.identify();
      if (who.currency !== 'DZD') throw new StoreApiError('currency', who.currency);
      await prisma.storeConnection.updateMany({ where: { id: c.id }, data: { remoteName: who.name || null, remoteVersion: who.version || null } });
    }
    let settled = false;
    // an order placed between the reading and the quantities is read before they are compared
    for (let i = 0; i < 3 && !settled; i++) {
      await this.read(x);
      if (i === 0) {
        await this.retryIssues(x);
        await this.sendProducts(x);
        await this.sendOrders(x);
      }
      settled = await this.balance(x, i === 2);
    }
    // an order refused for lack of units while the shop's own quantity was not known yet
    const short = await prisma.storeIssue.findMany({ where: { connectionId: c.id, kind: 'order_in', code: 'ORDER_INSUFFICIENT_STOCK', updatedAt: { gte: started } }, select: { ref: true }, take: 50 });
    if (short.length) {
      x.done.clear();
      for (const o of await x.g.orders(short.map((s) => s.ref))) await this.takeOrder(x, o);
      await this.balance(x, true);
    }
    await prisma.$transaction(async (tx) => {
      await tx.storeConnection.updateMany({ where: { id: c.id }, data: { status: 'active', lastError: null, lastSyncAt: new Date() } });
      if (Object.keys(x.counts).length || trigger === 'manual' || trigger === 'connect') await tx.storeSyncRun.create({ data: { workspaceId: c.workspaceId, connectionId: c.id, trigger, startedAt: started, finishedAt: new Date(), counts: x.counts } });
      await tx.storeSyncRun.deleteMany({ where: { connectionId: c.id, startedAt: { lt: new Date(Date.now() - RUNS_KEPT_DAYS * 86_400_000) } } });
    });
    return x.counts;
  }

  /** The whole sync stopped: login refused, shop unreachable, currency — or a bug here. */
  private async failed(c: StoreConnection, e: unknown, trigger: SyncTrigger, started: Date) {
    const code: ErrorCode = e instanceof StoreApiError ? STORE_ERROR_CODE[e.kind] : e instanceof AppException ? e.code : 'INTERNAL';
    if (code === 'INTERNAL') this.log.error({ connectionId: c.id, err: e instanceof Error ? (e.stack ?? e.message) : String(e) }, 'store sync failed');
    else this.log.warn({ connectionId: c.id, code, reason: e instanceof StoreApiError ? e.reason : undefined }, 'store sync stopped');
    // a site down for a few minutes is not worth an alarm
    const brief = code === 'STORE_UNREACHABLE' && !!c.lastSyncAt && Date.now() - c.lastSyncAt.getTime() < UNREACHABLE_GRACE_MS;
    await TenantContext.runSystem(() =>
      prisma.$transaction(async (db) => {
        const tx = db as Tx;
        await tx.storeConnection.updateMany({ where: { id: c.id }, data: { lastError: code, ...(brief ? {} : { status: 'error' }) } });
        await tx.storeSyncRun.create({ data: { workspaceId: c.workspaceId, connectionId: c.id, trigger, startedAt: started, finishedAt: new Date(), error: code } });
        if (!brief && c.status !== 'error') await this.notifications.emit(tx, { type: 'store_error', workspaceId: c.workspaceId, target: { roles: ['owner', 'admin'] }, key: `store_error:${c.id}:${Math.floor(Date.now() / 3_600_000)}`, data: { name: c.name, code } });
      }),
    );
  }

  private count(x: Ctx, key: string, n = 1) {
    if (n) x.counts[key] = (x.counts[key] ?? 0) + n;
  }

  // --- problems shown to the merchant --------------------------------------------------------------------------------------
  private async issue(x: Ctx, kind: IssueKind, ref: string, label: string, e: unknown) {
    if (e instanceof StoreApiError && e.kind !== 'refused') throw e;
    let code: string = 'INTERNAL';
    let params: Record<string, unknown> = {};
    if (e instanceof StoreApiError) [code, params] = ['STORE_REFUSED', { reason: e.reason }];
    else if (e instanceof AppException) {
      const [field, rule] = Object.entries(e.fields)[0] ?? [];
      code = e.code;
      params = { ...e.params, ...(field ? { field, rule } : {}) };
    } else this.log.error({ connectionId: x.c.id, kind, ref, err: e instanceof Error ? (e.stack ?? e.message) : String(e) }, 'store item failed');
    const data = { label: label.slice(0, 200), code, params: json(params) };
    await prisma.storeIssue.upsert({ where: { connectionId_kind_ref: { connectionId: x.c.id, kind, ref } }, create: { workspaceId: x.c.workspaceId, connectionId: x.c.id, kind, ref, ...data }, update: { ...data, attempts: { increment: 1 } } });
    this.count(x, 'problems');
  }
  private clear(x: Ctx, kind: IssueKind, ref: string) {
    return prisma.storeIssue.deleteMany({ where: { connectionId: x.c.id, kind, ref } });
  }
  /** One item: its failure is kept as a problem and never stops the others. */
  private async each(x: Ctx, kind: IssueKind, ref: string, label: string, fn: () => Promise<unknown>) {
    try {
      await fn();
      await this.clear(x, kind, ref);
      return true;
    } catch (e) {
      await this.issue(x, kind, ref, label, e);
      return false;
    }
  }

  // --- 1. the shop → Djaber -----------------------------------------------------------------------------------------------
  private async read(x: Ctx) {
    let cursor = (await prisma.storeConnection.findUniqueOrThrow({ where: { id: x.c.id }, select: { cursor: true } })).cursor;
    for (let page = 0; page < MAX_PAGES; page++) {
      const ch = await x.g.changes(cursor, { products: true, orders: x.o.ordersIn || x.o.ordersOut });
      for (const p of ch.products) await this.takeProduct(x, p);
      if (ch.products.length) await this.openQuantities(x, ch.products);
      for (const o of ch.orders) await this.takeOrder(x, o);
      cursor = ch.cursor;
      await prisma.storeConnection.updateMany({ where: { id: x.c.id }, data: { cursor, runningAt: new Date() } });
      if (!ch.more) return;
    }
    // a very large catalogue goes on with the next sync
    await prisma.storeConnection.updateMany({ where: { id: x.c.id }, data: { dirtyAt: new Date(Date.now() + 1000) } });
  }

  private async retryIssues(x: Ctx) {
    const rows = await prisma.storeIssue.findMany({ where: { connectionId: x.c.id, kind: { in: ['product_in', 'order_in', 'status_in'] } }, orderBy: { updatedAt: 'asc' }, take: 100 });
    const refs = (kinds: string[]) => [...new Set(rows.filter((r) => kinds.includes(r.kind)).map((r) => r.ref))];
    const pending = refs(['product_in']).filter((r) => !x.done.has(`p:${r}`));
    for (const p of await x.g.products(pending)) await this.takeProduct(x, p);
    const orders = refs(['order_in', 'status_in']).filter((r) => !x.done.has(`o:${r}`));
    for (const o of await x.g.orders(orders)) await this.takeOrder(x, o);
  }

  takeProduct(x: Ctx, p: StoreProduct) {
    x.done.add(`p:${p.id}`);
    return this.each(x, 'product_in', p.id, p.name || p.sku || p.id, () => this.product(x, p));
  }

  private localFacts(p: { name: string; description: string | null; price: number; oldPrice: number | null; variants: { id: string; price: number }[] }): LocalFacts {
    return { name: p.name, description: p.description ?? '', price: p.price, oldPrice: p.oldPrice, variants: Object.fromEntries(p.variants.map((v) => [v.id, v.price])) };
  }
  private live(id: string) {
    return prisma.product.findFirst({ where: { id, deletedAt: null }, include: { variants: { where: { deletedAt: null }, orderBy: { createdAt: 'asc' } } } });
  }
  private link(x: Ctx, kind: 'product' | 'variant', externalId: string, ids: { productId?: string; variantId?: string }, label: string, data: ProductData, origin = 'store') {
    const base = { externalLabel: label.slice(0, 200), productId: ids.productId ?? null, variantId: ids.variantId ?? null, data: json(data) };
    return prisma.storeLink.upsert({ where: { connectionId_kind_externalId: { connectionId: x.c.id, kind, externalId } }, create: { workspaceId: x.c.workspaceId, connectionId: x.c.id, kind, externalId, origin, ...base }, update: base });
  }

  private async product(x: Ctx, p: StoreProduct) {
    const link = await prisma.storeLink.findUnique({ where: { connectionId_kind_externalId: { connectionId: x.c.id, kind: 'product', externalId: p.id } } });
    const facts = factsOf(p);
    if (!link?.productId) {
      const match = await this.sameSku(x, p);
      if (match) {
        // known on both sides: linked as it is — only later changes of the shop are taken
        await this.link(x, 'product', p.id, { productId: match.id }, p.sku || p.name, { remote: facts, local: this.localFacts(match), images: p.images });
        await this.linkVariants(x, p, match);
        this.count(x, 'productsLinked');
        return;
      }
      if (!x.o.productsIn || !p.active) return;
      const taken = await this.takenSkus([p.sku, ...p.variants.map((v) => v.sku)].map(skuOf).filter(Boolean));
      const { input, order } = toCreateProduct(p, (s) => (s && !taken.has(s) ? (taken.add(s), s) : undefined));
      const parsed = CreateProductSchema.safeParse(input);
      if (!parsed.success) throw new AppException('VALIDATION_ERROR', {}, Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.'), i.message])));
      const { data: made } = await this.products.create(parsed.data, 'import');
      x.fresh.add(made.id);
      const row = (await this.live(made.id))!;
      await this.link(x, 'product', p.id, { productId: row.id }, p.sku || p.name, { remote: facts, local: this.localFacts(row), images: p.images });
      for (const [i, id] of order.entries()) {
        const name = parsed.data.variants![i]!.name.toLowerCase();
        const v = row.variants.find((r) => r.name.toLowerCase() === name);
        if (v) await this.link(x, 'variant', `${p.id}:${id}`, { productId: row.id, variantId: v.id }, v.sku || v.name, {});
      }
      this.count(x, 'productsCreated');
      await this.pictures(x, row.id, p.images);
      return;
    }
    const before = pData(link);
    const row = await this.live(link.productId);
    if (!row || (before.remote && contentHash(before.remote) === contentHash(facts) && contentHash(before.images ?? []) === contentHash(p.images))) return;
    if (x.o.productsIn) {
      const old = before.remote;
      const diff: Record<string, unknown> = {};
      if (old?.name !== facts.name && facts.name) diff.name = facts.name.slice(0, 255);
      if (old?.description !== facts.description) diff.description = facts.description.slice(0, 5000) || null;
      if (!p.variants.length && old?.price !== facts.price && facts.price > 0) diff.price = facts.price;
      if (old?.oldPrice !== facts.oldPrice || diff.price) diff.oldPrice = facts.oldPrice && facts.oldPrice > (Number(diff.price ?? row.price)) ? facts.oldPrice : null;
      if (old?.active !== facts.active) diff.isActive = facts.active;
      if (Object.keys(diff).length) {
        await this.products.update(row.id, { ...diff, version: row.version } as never);
        this.count(x, 'productsUpdated');
      }
      await this.linkVariants(x, p, row, old);
      const fresh = p.images.filter((i) => !(before.images ?? []).includes(i));
      await this.pictures(x, row.id, fresh);
    }
    const now = (await this.live(row.id))!;
    await prisma.storeLink.update({ where: { id: link.id }, data: { data: json({ ...before, remote: facts, local: this.localFacts(now), images: p.images }) } });
  }

  private async takenSkus(skus: string[]) {
    if (!skus.length) return new Set<string>();
    const [a, b] = await Promise.all([prisma.product.findMany({ where: { sku: { in: skus }, deletedAt: null }, select: { sku: true } }), prisma.productVariant.findMany({ where: { sku: { in: skus }, deletedAt: null }, select: { sku: true } })]);
    return new Set([...a, ...b].map((r) => r.sku!).filter(Boolean));
  }

  /** The Djaber product with the same reference (or holding a variant with it), not linked yet to this shop. */
  private async sameSku(x: Ctx, p: StoreProduct) {
    const skus = [p.sku, ...p.variants.map((v) => v.sku)].map(skuOf).filter(Boolean);
    if (!skus.length) return null;
    const free = { deletedAt: null, storeLinks: { none: { connectionId: x.c.id, kind: 'product' } } };
    const hit = await prisma.product.findFirst({ where: { ...free, hasVariants: p.variants.length > 0, OR: [{ sku: { in: skus } }, { variants: { some: { sku: { in: skus }, deletedAt: null } } }] }, select: { id: true } });
    return hit ? this.live(hit.id) : null;
  }

  /** Variants: linked by reference, else by name; a new one of the shop is added, one taken off sale there is switched off here. */
  private async linkVariants(x: Ctx, p: StoreProduct, row: NonNullable<Awaited<ReturnType<StoreSyncService['live']>>>, old?: ProductFacts) {
    if (!p.variants.length && !row.hasVariants) return;
    const links = await prisma.storeLink.findMany({ where: { connectionId: x.c.id, kind: 'variant', productId: row.id } });
    const used = new Set(links.map((l) => l.variantId));
    for (const v of p.variants) {
      const ext = `${p.id}:${v.id}`;
      const link = links.find((l) => l.externalId === ext);
      const mine = link ? row.variants.find((r) => r.id === link.variantId) : undefined;
      if (link) {
        if (!mine || !x.o.productsIn) continue;
        const was = old?.variants[v.id];
        const diff: Record<string, unknown> = {};
        if (was?.price !== v.price && v.price > 0 && v.price !== mine.price) diff.price = v.price;
        if (was?.active !== v.active && v.active !== mine.isActive) diff.isActive = v.active;
        if (was && was.name !== v.name && v.name) diff.name = v.name.slice(0, 120);
        if (Object.keys(diff).length) {
          await this.variants.update(row.id, mine.id, diff as never);
          this.count(x, 'productsUpdated');
        }
        continue;
      }
      const sku = skuOf(v.sku);
      const same = row.variants.find((r) => !used.has(r.id) && sku && r.sku === sku) ?? row.variants.find((r) => !used.has(r.id) && fold(r.name) === fold(v.name));
      let id = same?.id;
      if (!id && x.o.productsIn && v.active && v.price > 0) {
        const taken = await this.takenSkus(sku ? [sku] : []);
        id = (await this.variants.create(row.id, { name: v.name.slice(0, 120) || `#${v.id}`, sku: sku && !taken.has(sku) ? sku : null, attributes: v.attributes, price: v.price, stock: 0 } as never)).id;
        this.count(x, 'productsUpdated');
      }
      if (id) {
        used.add(id);
        await this.link(x, 'variant', ext, { productId: row.id, variantId: id }, sku || v.name, {});
      }
    }
    const kept = new Set(p.variants.map((v) => `${p.id}:${v.id}`));
    for (const l of links.filter((l) => !kept.has(l.externalId) && x.o.productsIn)) {
      const mine = row.variants.find((r) => r.id === l.variantId);
      if (mine?.isActive) await this.variants.update(row.id, mine.id, { isActive: false });
      await prisma.storeLink.delete({ where: { id: l.id } });
    }
  }

  /** Pictures never block a product: a refused one is skipped. */
  private async pictures(x: Ctx, productId: string, refs: string[]) {
    for (const ref of refs.slice(0, 8)) {
      try {
        const img = await x.g.image(ref);
        if (img) await this.images.upload(productId, { buffer: img.body, mimetype: img.mime, size: img.body.length });
      } catch (e) {
        if (e instanceof AppException && e.code === 'IMAGES_LIMIT') return;
        this.log.debug({ connectionId: x.c.id, productId, err: String(e) }, 'store picture skipped');
      }
    }
  }

  // --- orders of the shop -------------------------------------------------------------------------------------------------
  private orderLink(x: Ctx, externalId: string) {
    return prisma.storeLink.findUnique({ where: { connectionId_kind_externalId: { connectionId: x.c.id, kind: 'order', externalId } } });
  }

  async takeOrder(x: Ctx, o: StoreOrder) {
    x.done.add(`o:${o.id}`);
    let link = await this.orderLink(x, o.id);
    if (!link && o.djaberId && /^[0-9a-f-]{36}$/.test(o.djaberId)) {
      // sent by Djaber, but the answer was lost before it was written here
      const mine = await prisma.order.findFirst({ where: { id: o.djaberId, storeLinks: { none: { connectionId: x.c.id } } } });
      if (mine) link = await prisma.storeLink.create({ data: { workspaceId: x.c.workspaceId, connectionId: x.c.id, kind: 'order', externalId: o.id, externalLabel: o.number, orderId: mine.id, origin: 'djaber', state: o.state, version: mine.version, data: json({ status: mine.status }) } });
    }
    if (link && oData(link).ignored) return;
    if (!link?.orderId) {
      // an order deleted in Djaber stays deleted; one closed or older than the connection is not brought over
      if (link && oData(link).status) return;
      if (!x.o.ordersIn || o.djaberId) return;
      if (o.state === 'cancelled' || o.state === 'returned' || new Date(o.createdAt).getTime() < (x.c.activatedAt?.getTime() ?? 0) - 60_000) {
        if (link) await prisma.storeLink.update({ where: { id: link.id }, data: { data: json({ ignored: true }), taken: {} } });
        await this.clear(x, 'order_in', o.id);
        return;
      }
      link ??= await prisma.storeLink.create({ data: { workspaceId: x.c.workspaceId, connectionId: x.c.id, kind: 'order', externalId: o.id, externalLabel: o.number, origin: 'store', state: 'open' } });
      const l = link;
      if (!(await this.each(x, 'order_in', o.id, `${o.number} · ${o.client.name}`, () => this.importOrder(x, l, o)))) return;
      link = (await this.orderLink(x, o.id))!;
    }
    const l = link;
    await this.each(x, 'status_in', o.id, o.number, () => this.stateIn(x, l, o));
  }

  private async geo(x: Ctx) {
    if (x.geo) return x.geo;
    const [wilayas, communes] = await Promise.all([prisma.wilaya.findMany({ select: { id: true, nameFr: true, nameAr: true } }), prisma.commune.findMany({ select: { id: true, wilayaId: true, nameFr: true, nameAr: true } })]);
    const by: ImportCatalog['communes'] = new Map();
    for (const c of communes) {
      const m = by.get(c.wilayaId) ?? new Map<string, number>();
      m.set(fold(c.nameFr), c.id);
      if (c.nameAr) m.set(fold(c.nameAr), c.id);
      by.set(c.wilayaId, m);
    }
    return (x.geo = { wilayas: new Map(wilayas.map((w) => [w.id, { ...w, served: true, homePrice: 0 }])) as ImportCatalog['wilayas'], communes: by });
  }

  private async lineOf(x: Ctx, l: StoreOrder['lines'][number]): Promise<{ productId: string; variantId: string | null }> {
    const find = async () => {
      const link = l.productId ? await prisma.storeLink.findUnique({ where: { connectionId_kind_externalId: { connectionId: x.c.id, kind: l.variantId ? 'variant' : 'product', externalId: unitKey(l.productId, l.variantId) } } }) : null;
      return link?.productId ? { productId: link.productId, variantId: link.variantId } : null;
    };
    const known = await find();
    if (known) return known;
    if (l.productId) {
      for (const p of await x.g.products([l.productId])) await this.takeProduct(x, p);
      const again = await find();
      if (again) return again;
    }
    const sku = skuOf(l.sku);
    if (sku) {
      const v = await prisma.productVariant.findFirst({ where: { sku, deletedAt: null, product: { deletedAt: null } }, select: { id: true, productId: true } });
      if (v) return { productId: v.productId, variantId: v.id };
      const p = await prisma.product.findFirst({ where: { sku, deletedAt: null, hasVariants: false }, select: { id: true } });
      if (p) return { productId: p.id, variantId: null };
    }
    throw new AppException('STORE_NOT_LINKED', {}, {});
  }

  private async importOrder(x: Ctx, link: StoreLink, o: StoreOrder) {
    if (o.currency && o.currency !== 'DZD') throw new AppException('STORE_ORDER_CURRENCY', { currency: o.currency.slice(0, 10) });
    const phone = phoneOf(o.client.phone);
    if (!phone) throw new AppException('VALIDATION_ERROR', { value: o.client.phone.slice(0, 40) }, { 'client.phone': 'validation.phone' });
    const items: CreateOrderInput['items'] = [];
    for (const l of o.lines) {
      if (l.quantity <= 0) continue;
      const ids = await this.lineOf(x, l);
      const { unitPrice, discount } = linePrice(l.total, l.quantity);
      items.push({ ...ids, quantity: l.quantity, unitPrice, discount });
    }
    if (!items.length) throw new AppException('VALIDATION_ERROR', {}, { items: 'validation.required' });
    const place = placeOf(o.address, await this.geo(x));
    const where = [o.address.street, o.address.commune, o.address.wilaya].map((s) => s.trim()).filter(Boolean).join(', ');
    const street = [o.address.street.trim(), o.address.commune.trim()].filter(Boolean).join(', ');
    const delivery: OrderDeliveryInput | null = place.wilayaId
      ? { wilayaId: place.wilayaId, communeId: place.communeId, communeText: place.communeId ? null : o.address.commune.trim().slice(0, 100) || null, isStopdesk: false, address: street.length >= 10 ? street.slice(0, 500) : where.length >= 10 ? where.slice(0, 500) : null, deliveryFee: o.shipping }
      : null;
    const goods = items.reduce((s, i) => s + i.unitPrice! * i.quantity - (i.discount ?? 0), 0);
    const note = (extra: string[]) => [`${x.c.name} n° ${o.number}`, o.note.trim(), ...extra].filter(Boolean).join('\n').slice(0, 2000);
    const send = (d: OrderDeliveryInput | null) =>
      this.orders.create(
        {
          client: { name: clientNameOf(o.client.name), phone, ...(/^\S+@\S+\.\S+$/.test(o.client.email) ? { email: o.client.email } : {}) },
          items,
          delivery: d,
          paymentMethod: o.paid ? 'card' : 'cash',
          ...(o.paid ? { amountPaid: goods + (d ? o.shipping : 0) } : {}),
          notes: note(d ? [] : [where && `Adresse de la boutique : ${where}`, o.shipping ? `Livraison dans la boutique : ${o.shipping} DA` : ''].filter(Boolean) as string[]),
          status: 'new',
          confirm: true,
        } as CreateOrderInput,
        'fr',
        'api',
      );
    // the process may have stopped right after the order was made: it is taken back, never made twice
    const since = oData(link).importing;
    let order: { id: string; version: number; status: string } | null = since ? await prisma.order.findFirst({ where: { source: 'api', clientPhone: phone, createdAt: { gte: new Date(since) }, storeLinks: { none: { connectionId: x.c.id } }, notes: { startsWith: `${x.c.name} n° ${o.number}` } } }) : null;
    if (!order) {
      await prisma.storeLink.update({ where: { id: link.id }, data: { data: json({ importing: new Date(Date.now() - 1000).toISOString() }) } });
      try {
        order = await send(delivery);
      } catch (e) {
        // wilaya not delivered by the shop, address refused: the order comes in without it, the address stays in the note
        if (!delivery || !(e instanceof AppException) || !(e.code === 'WILAYA_NOT_SERVED' || Object.keys(e.fields).some((f) => f.startsWith('delivery')))) throw e;
        order = await send(null);
      }
      this.count(x, 'ordersIn');
    }
    await prisma.storeLink.update({ where: { id: link.id }, data: { orderId: order.id, state: 'open', version: order.version, data: json({ status: order.status }) } });
  }

  /** The status changed in the shop. When both sides changed, Djaber's is kept and sent. */
  private async stateIn(x: Ctx, link: StoreLink, o: StoreOrder) {
    if (link.state === o.state || !link.orderId) return;
    const order = await prisma.order.findFirst({ where: { id: link.orderId }, select: { id: true, status: true, version: true } });
    if (!order) return;
    const from = order.status as OrderStatus;
    const to = from === oData(link).status ? statusFromStore(from, o.state) : null;
    if (to === 'restore') await this.workflow.restore(order.id, { note: x.c.name }, 'fr');
    else if (to === 'cancelled') await this.workflow.cancel(order.id, { reason: 'other' as CancelReasonName, note: x.c.name }, 'fr');
    else if (to) await this.workflow.changeStatus(order.id, { to, version: order.version, ...(to === 'returned' ? { reason: 'other', restoreStock: true } : {}) } as never, 'fr');
    const now = await prisma.order.findFirstOrThrow({ where: { id: order.id }, select: { status: true, version: true } });
    // Djaber changed too: its status is still to send
    const sent = from === oData(link).status ? (now.status as OrderStatus) : oData(link).status;
    await prisma.storeLink.update({ where: { id: link.id }, data: { state: o.state, data: json({ ...oData(link), status: sent }), ...(from === oData(link).status ? { version: now.version } : {}) } });
    if (to) this.count(x, 'statusesIn');
  }

  // --- 2. Djaber → the shop -----------------------------------------------------------------------------------------------
  private async sendProducts(x: Ctx) {
    if (!x.o.productsOut) return;
    const fresh = await prisma.product.findMany({ where: { deletedAt: null, isActive: true, storeLinks: { none: { connectionId: x.c.id } } }, include: { images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], take: 5 }, variants: { where: { deletedAt: null, isActive: true }, orderBy: { createdAt: 'asc' } } }, orderBy: { createdAt: 'asc' }, take: OUT_PER_RUN + 1 });
    const base = this.config.get('PUBLIC_API_URL').replace(/\/+$/, '');
    for (const p of fresh.slice(0, OUT_PER_RUN)) {
      await this.each(x, 'product_out', p.id, p.name, async () => {
        const counted = p.trackStock;
        const made = await x.g.pushProduct({
          djaberId: p.id,
          externalId: null,
          sku: p.sku,
          name: p.name,
          description: p.description ?? '',
          price: p.price,
          oldPrice: p.oldPrice,
          stock: counted && !p.hasVariants ? 0 : null,
          weightGrams: p.weightGrams,
          images: p.images.map((i) => (i.url.startsWith('/') ? `${base}${i.url}` : i.url)),
          variants: p.variants.map((v) => ({ djaberId: v.id, externalId: null, sku: v.sku ?? '', name: v.name, attributes: (v.attributes ?? {}) as Record<string, string>, price: v.price, stock: counted ? 0 : null })),
        });
        const [remote] = await x.g.products([made.id]);
        // sent at 0, then raised by the stock step: `qty` 0 = what the shop shows now
        const l = await this.link(x, 'product', made.id, { productId: p.id }, p.sku, { ...(remote ? { remote: factsOf(remote), images: remote.images } : {}), local: this.localFacts(p) }, 'djaber');
        if (counted && !p.hasVariants) await prisma.storeLink.update({ where: { id: l.id }, data: { qty: remote?.stock ?? 0 } });
        for (const v of p.variants) {
          const ext = made.variants[v.id];
          if (!ext) continue;
          const vl = await this.link(x, 'variant', `${made.id}:${ext}`, { productId: p.id, variantId: v.id }, v.sku ?? v.name, {}, 'djaber');
          if (counted) await prisma.storeLink.update({ where: { id: vl.id }, data: { qty: remote?.variants.find((r) => r.id === ext)?.stock ?? 0 } });
        }
        this.count(x, 'productsOut');
      });
      await this.beat(x.c);
    }
    if (fresh.length > OUT_PER_RUN) await prisma.storeConnection.updateMany({ where: { id: x.c.id }, data: { dirtyAt: new Date(Date.now() + 1000) } });

    // name, price or description changed in Djaber since the last sync (the shop's own change was taken just before)
    const links = await prisma.storeLink.findMany({ where: { connectionId: x.c.id, kind: 'product', product: { deletedAt: null } }, include: { product: { include: { variants: { where: { deletedAt: null } } } } } });
    for (const l of links) {
      const d = pData(l);
      const now = this.localFacts(l.product!);
      if (!d.local || contentHash(d.local) === contentHash(now)) continue;
      await this.each(x, 'product_out', l.product!.id, l.product!.name, async () => {
        const vs = await prisma.storeLink.findMany({ where: { connectionId: x.c.id, kind: 'variant', productId: l.product!.id } });
        await x.g.pushProduct({
          djaberId: l.product!.id,
          externalId: l.externalId,
          sku: l.product!.sku,
          name: now.name,
          description: now.description,
          price: now.price,
          oldPrice: now.oldPrice,
          stock: null,
          weightGrams: l.product!.weightGrams,
          images: [],
          variants: l.product!.variants.flatMap((v) => {
            const ext = vs.find((r) => r.variantId === v.id)?.externalId.split(':')[1];
            return ext ? [{ djaberId: v.id, externalId: ext, sku: v.sku ?? '', name: v.name, attributes: {}, price: v.price, stock: null }] : [];
          }),
        });
        const [remote] = await x.g.products([l.externalId]);
        await prisma.storeLink.update({ where: { id: l.id }, data: { data: json({ ...d, ...(remote ? { remote: factsOf(remote), images: remote.images } : {}), local: now }) } });
        this.count(x, 'productsOut');
      });
    }
  }

  private async pushable(id: string) {
    return prisma.order.findFirst({ where: { id }, include: { items: { orderBy: { id: 'asc' } }, wilaya: { select: { id: true, nameFr: true } }, commune: { select: { nameFr: true } }, client: { select: { email: true } } } });
  }

  private async toPush(x: Ctx, o: NonNullable<Awaited<ReturnType<StoreSyncService['pushable']>>>, externalId: string | null): Promise<OrderPush> {
    const links = await prisma.storeLink.findMany({ where: { connectionId: x.c.id, kind: { in: ['product', 'variant'] }, productId: { in: o.items.map((i) => i.productId) } } });
    const lines = o.items.map((i) => {
      const l = links.find((r) => (i.variantId ? r.kind === 'variant' && r.variantId === i.variantId : r.kind === 'product' && r.productId === i.productId));
      if (!l) throw new AppException('STORE_NOT_LINKED');
      const [productId, variantId] = l.externalId.split(':');
      return { productId: productId!, variantId: variantId ?? null, sku: i.sku ?? '', name: [i.productName, i.variantName].filter(Boolean).join(' · '), quantity: i.quantity, total: i.total };
    });
    return {
      djaberId: o.id,
      number: o.number,
      externalId,
      state: stateFor(o.status as OrderStatus),
      client: { name: o.clientName, phone: o.clientPhone, phone2: o.clientPhone2, email: o.client?.email ?? null },
      address: { wilaya: o.wilaya?.nameFr ?? '', wilayaCode: o.wilaya?.id ?? null, commune: o.commune?.nameFr ?? o.communeText ?? '', street: o.address ?? '', stopdesk: o.isStopdesk },
      shipping: o.deliveryFee,
      discount: o.discount,
      total: o.total,
      paid: o.paymentStatus === 'paid',
      note: o.notes ?? '',
      lines,
    };
  }
  private pushHash = (p: OrderPush) => contentHash([p.client, p.address, p.shipping, p.discount, p.lines]);

  private async sendOrders(x: Ctx) {
    if (x.o.ordersOut) {
      const statuses = x.o.orderMoment === 'confirmed' ? ['confirmed', 'preparing', 'shipped', 'delivered'] : ['new', 'confirmed', 'preparing', 'shipped', 'delivered'];
      const fresh = await prisma.order.findMany({
        where: { createdAt: { gte: x.c.activatedAt ?? new Date() }, status: { in: statuses as never }, storeLinks: { none: { connectionId: x.c.id } }, items: { some: { product: { storeLinks: { some: { connectionId: x.c.id } } } } } },
        select: { id: true, number: true },
        orderBy: { createdAt: 'asc' },
        take: OUT_PER_RUN,
      });
      for (const f of fresh) {
        await this.each(x, 'order_out', f.id, f.number, async () => {
          const o = (await this.pushable(f.id))!;
          const p = await this.toPush(x, o, null);
          const made = await x.g.pushOrder(p);
          const status = o.status as OrderStatus;
          // sent at « open » : the next step of `follow` brings its status
          await prisma.storeLink.create({ data: { workspaceId: x.c.workspaceId, connectionId: x.c.id, kind: 'order', externalId: made.id, externalLabel: made.number, orderId: o.id, origin: 'djaber', state: made.state, hash: this.pushHash(p), version: stateFor(status) === made.state ? o.version : 0, data: json({ status: stateFor(status) === made.state ? status : 'new' }) } });
          this.count(x, 'ordersOut');
        });
      }
    }
    const links = await prisma.storeLink.findMany({ where: { connectionId: x.c.id, kind: 'order' }, include: { order: { select: { id: true, number: true, status: true, version: true } } }, orderBy: { updatedAt: 'desc' }, take: 5000 });
    for (const l of links) {
      const d = oData(l);
      if (d.ignored || !d.status) continue;
      if (!l.order) {
        // deleted in Djaber: cancelled in the shop, once
        await this.each(x, 'order_out', l.externalId, l.externalLabel ?? l.externalId, async () => {
          const s = l.state === 'open' || l.state === 'preparing' ? (await x.g.pushState(l.externalId, 'cancelled')).state : l.state;
          await prisma.storeLink.update({ where: { id: l.id }, data: { state: s, data: json({ ...d, ignored: true }) } });
        });
        continue;
      }
      if (l.order.version === l.version) continue;
      await this.each(x, 'order_out', l.order.id, l.order.number, () => this.follow(x, l, l.order!.id));
    }
  }

  /** A linked order changed in Djaber: its content (orders born here only), then its status. */
  private async follow(x: Ctx, l: StoreLink, orderId: string) {
    const o = (await this.pushable(orderId))!;
    const status = o.status as OrderStatus;
    let state = l.state as StoreOrderState;
    let hash = l.hash;
    if (l.origin === 'djaber' && ['new', 'confirmed', 'preparing'].includes(status)) {
      const p = await this.toPush(x, o, l.externalId);
      const h = this.pushHash(p);
      if (h !== l.hash) {
        state = (await x.g.pushOrder(p)).state;
        this.count(x, 'ordersOut');
      }
      hash = h;
    }
    const before = oData(l).status;
    if (status !== before && stateFor(status) !== state) {
      state = (await x.g.pushState(l.externalId, stateFor(status))).state;
      this.count(x, 'statusesOut');
    }
    await prisma.storeLink.update({ where: { id: l.id }, data: { state, hash, version: o.version, data: json({ ...oData(l), status }) } });
  }

  // --- 3. quantities ------------------------------------------------------------------------------------------------------
  /** Linked articles whose quantity Djaber counts. */
  private async units(x: Ctx, only?: string[]): Promise<Unit[]> {
    if (!x.o.stock && !only) return [];
    const rows = await prisma.storeLink.findMany({
      where: { connectionId: x.c.id, kind: { in: ['product', 'variant'] }, product: { deletedAt: null, trackStock: true }, ...(only ? { productId: { in: only } } : {}) },
      include: { product: { select: { hasVariants: true } }, variant: { select: { deletedAt: true } } },
    });
    return rows
      .filter((r) => (r.kind === 'variant' ? r.variantId && !r.variant?.deletedAt : !r.product!.hasVariants))
      .map((r) => ({ link: r, unit: r.externalId, productId: r.productId!, variantId: r.variantId }));
  }

  /** What Djaber may still sell of each unit, as the shop must see it (§4). Key = link id. */
  private async available(x: Ctx, units: Unit[], db: Tx | typeof prisma = prisma) {
    const ids = [...new Set(units.map((u) => u.productId))];
    // sent only once confirmed: the orders still to call do not touch the ERP
    const apart = x.o.orderMoment === 'confirmed' ? (await db.order.findMany({ where: { status: 'new', storeLinks: { none: { connectionId: x.c.id } } }, select: { id: true } })).map((o) => o.id) : [];
    const [products, variants, held, waiting] = await Promise.all([
      db.product.findMany({ where: { id: { in: ids } }, select: { id: true, stock: true } }),
      db.productVariant.findMany({ where: { id: { in: units.map((u) => u.variantId).filter((v): v is string => !!v) } }, select: { id: true, stock: true } }),
      reservedQuantities(db, ids, apart),
      // orders of the shop not brought over yet: their units are sold all the same
      db.storeLink.findMany({ where: { connectionId: x.c.id, kind: 'order', orderId: null }, select: { taken: true, data: true } }),
    ]);
    const p = new Map(products.map((r) => [r.id, r.stock ?? 0]));
    const v = new Map(variants.map((r) => [r.id, r.stock]));
    const virtual = sumTaken(waiting.filter((w) => !(w.data as OrderData).ignored && !(w.data as OrderData).status).map((w) => w.taken as TakenByUnit));
    return new Map(units.map((u) => [u.link.id, (u.variantId ? (v.get(u.variantId) ?? 0) : (p.get(u.productId) ?? 0)) - (held.get(`${u.productId}:${u.variantId ?? ''}`) ?? 0) - (virtual.get(u.unit) ?? 0)]));
  }

  private move(tx: Tx, x: Ctx, u: Unit, delta: number) {
    return this.stock.move(tx, { productId: u.productId, variantId: u.variantId ?? undefined, change: { delta }, reason: 'correction', note: x.c.name, refType: 'manual', allowNegative: true } as never);
  }

  /** Units whose quantity Djaber already shares with another shop or ERP: there Djaber's count is the right one (§4). */
  private async shared(x: Ctx, units: Unit[]): Promise<Set<string>> {
    const rows = await prisma.storeLink.findMany({
      where: { workspaceId: x.c.workspaceId, connectionId: { not: x.c.id }, kind: { in: ['product', 'variant'] }, qty: { not: null }, productId: { in: [...new Set(units.map((u) => u.productId))] } },
      select: { productId: true, variantId: true, connection: { select: { kind: true, options: true } } },
    });
    const same = new Set(rows.filter((r) => readStoreOptions(r.connection.kind, r.connection.options).stock).map((r) => `${r.productId}:${r.variantId ?? ''}`));
    return new Set(units.filter((u) => same.has(`${u.productId}:${u.variantId ?? ''}`)).map((u) => u.link.id));
  }

  /** Articles met for the first time: the quantity of the shop is the right one, unless another shop already shares it. */
  private async openQuantities(x: Ctx, list: StoreProduct[]) {
    const seen = new Map<string, number | null>(list.flatMap((p) => (p.variants.length ? p.variants.map((v) => [unitKey(p.id, v.id), v.stock] as const) : [[p.id, p.stock] as const])));
    // quantities not exchanged: a product just created still starts with the quantity of the shop (0 could not be sold)
    const units = (await this.units(x, x.o.stock ? undefined : [...x.fresh])).filter((u) => u.link.qty === null && (seen.get(u.unit) ?? null) !== null);
    if (!units.length) return;
    const [have, shared] = [await this.available(x, units), await this.shared(x, units)];
    for (const u of units) {
      const s = seen.get(u.unit)!;
      await prisma.$transaction(async (db) => {
        const tx = db as Tx;
        const delta = shared.has(u.link.id) ? 0 : s - have.get(u.link.id)!;
        if (delta) await this.move(tx, x, u, delta);
        await tx.storeLink.update({ where: { id: u.link.id }, data: { qty: s } });
        if (delta) await this.stock.emitProductUpdated(tx, u.productId);
      });
    }
  }

  /** Returns false when orders arrived meanwhile and must be read first. */
  private async balance(x: Ctx, force: boolean): Promise<boolean> {
    const units = await this.units(x);
    const since = new Date(Date.now() - CLOSED_AFTER_MS);
    const orders = (await prisma.storeLink.findMany({ where: { connectionId: x.c.id, kind: 'order', OR: [{ state: { in: ['open', 'preparing', 'shipped'] } }, { updatedAt: { gte: since } }] } })) as StoreLink[];
    if (!units.length) return true;

    // a change sent without an answer last time: sent again with the same key, the shop applies it once
    await this.push(x, units.filter((u) => u.link.pendingQty !== null).map((u) => ({ u, delta: u.link.pendingQty!, key: pData(u.link).key! })));

    const cursor = (await prisma.storeConnection.findUniqueOrThrow({ where: { id: x.c.id }, select: { cursor: true } })).cursor;
    // an order that cannot come in (wrong phone, unknown article) is a sale Djaber does not hold: its units leave the count
    // here until it is brought over. Refused for lack of units, it waits for the quantities of this very step instead.
    const stuck = new Set((await prisma.storeIssue.findMany({ where: { connectionId: x.c.id, kind: 'order_in', code: { not: 'ORDER_INSUFFICIENT_STOCK' } }, select: { ref: true } })).map((i) => i.ref));
    const apart = (o: StoreLink) => !!oData(o).ignored || (!o.orderId && stuck.has(o.externalId));
    const live = orders.filter((o) => !apart(o));
    const snap = await x.g.snapshot(cursor, units.map((u) => u.unit), live.map((o) => o.externalId));
    if (snap.behind && !force) return false;

    const moved = orders.map((o) => ({ o, before: o.taken as TakenByUnit, now: apart(o) ? {} : (snap.taken[o.externalId] ?? {}) })).filter((t) => !sameTaken(t.before, t.now));
    const was = sumTaken(moved.map((t) => t.before));
    const is = sumTaken(moved.map((t) => t.now));
    const touched: { u: Unit; now: number; diff: number }[] = [];
    for (const u of units) {
      const now = snap.stock[u.unit];
      if (now === undefined || now === null) continue; // gone, or not counted there
      if (u.link.qty === null) continue; // opened just below
      const diff = unexplained(now, u.link.qty, was.get(u.unit) ?? 0, is.get(u.unit) ?? 0);
      if (diff || now !== u.link.qty) touched.push({ u, now, diff });
    }
    if (touched.length || moved.length) {
      await prisma.$transaction(
        async (db) => {
          const tx = db as Tx;
          for (const t of touched) {
            if (t.diff) await this.move(tx, x, t.u, t.diff);
            await tx.storeLink.update({ where: { id: t.u.link.id }, data: { qty: t.now } });
            t.u.link.qty = t.now;
          }
          for (const t of moved) await tx.storeLink.update({ where: { id: t.o.id }, data: { taken: t.now } });
          for (const id of new Set(touched.filter((t) => t.diff).map((t) => t.u.productId))) await this.stock.emitProductUpdated(tx, id);
        },
        { timeout: 60_000 },
      );
      this.count(x, 'stockIn', touched.filter((t) => t.diff).length);
    }
    const first = units.filter((u) => u.link.qty === null && (snap.stock[u.unit] ?? null) !== null);
    if (first.length) {
      const [have, shared] = [await this.available(x, first), await this.shared(x, first)];
      for (const u of first) {
        const s = snap.stock[u.unit]!;
        await prisma.$transaction(async (db) => {
          const tx = db as Tx;
          const delta = shared.has(u.link.id) ? 0 : s - have.get(u.link.id)!;
          if (delta) await this.move(tx, x, u, delta);
          await tx.storeLink.update({ where: { id: u.link.id }, data: { qty: s } });
          if (delta) await this.stock.emitProductUpdated(tx, u.productId);
        });
        u.link.qty = s;
      }
    }
    // what Djaber may sell and what the shop shows: the difference goes to the shop
    const counted = units.filter((u) => u.link.qty !== null && (snap.stock[u.unit] ?? null) !== null);
    const have = await this.available(x, counted);
    const out = counted.flatMap((u) => {
      const delta = shopTarget(have.get(u.link.id)!, u.link.qty!) - u.link.qty!;
      return delta ? [{ u, delta, key: `${u.link.id.slice(-12)}-${Date.now().toString(36)}` }] : [];
    });
    this.count(x, 'stockOut', await this.push(x, out));
    return true;
  }

  private async push(x: Ctx, list: { u: Unit; delta: number; key: string }[]): Promise<number> {
    let sent = 0;
    for (let i = 0; i < list.length; i += STOCK_BATCH) {
      const part = list.slice(i, i + STOCK_BATCH);
      await prisma.$transaction(part.map((m) => prisma.storeLink.update({ where: { id: m.u.link.id }, data: { pendingQty: m.delta, data: json({ ...pData(m.u.link), key: m.key }) } })));
      const results = new Map((await x.g.pushStock(part.map((m) => ({ unit: m.u.unit, delta: m.delta, key: m.key })))).map((r) => [r.unit, r]));
      for (const m of part) {
        const r = results.get(m.u.unit);
        const qty = (m.u.link.qty ?? 0) + (r?.ok ? m.delta : 0);
        await prisma.storeLink.update({ where: { id: m.u.link.id }, data: { pendingQty: null, qty } });
        m.u.link.qty = qty;
        m.u.link.pendingQty = null;
        if (r?.ok) {
          sent++;
          await this.clear(x, 'stock_out', m.u.unit);
        } else await this.issue(x, 'stock_out', m.u.unit, m.u.link.externalLabel ?? m.u.unit, new StoreApiError('refused', r?.error ?? 'no answer'));
      }
      await this.beat(x.c);
    }
    return sent;
  }

  // --- Sage: the article file (§8) ------------------------------------------------------------------------------------------
  /**
   * Job `jobs/store-file-import`. The connection was reserved by the request. The quantity of the file is the one on the
   * shelves: compared with `qty` = the quantity Sage is expected to show (last file, minus the orders given since).
   */
  private async takeFile(d: FileJob) {
    const c = await TenantContext.runSystem(() => prisma.storeConnection.findUnique({ where: { id: d.connectionId } }));
    if (!c) return { status: 'gone' };
    const started = new Date();
    try {
      const file = await this.storage.get(d.storageKey);
      const list = readArticles(file.body, d.fileName, d.mime);
      const none = { image: async () => null, products: async () => [], orders: async () => [] } as unknown as StoreGateway;
      await this.asStore(c, async () => {
        const x: Ctx = { c, g: none, o: readStoreOptions(c.kind, c.options), counts: {}, done: new Set(), fresh: new Set() };
        for (const [i, p] of list.entries()) {
          await this.takeProduct(x, p);
          if (i % 50 === 49) await this.beat(c);
        }
        const wanted = new Map(list.map((p) => [p.id, p.stock]));
        for (const u of await this.units(x, x.o.stock ? undefined : [...x.fresh])) {
          const now = wanted.get(u.unit);
          if (now === undefined || now === null) continue;
          await prisma.$transaction(async (db) => {
            const tx = db as Tx;
            const row = u.variantId ? await tx.productVariant.findUniqueOrThrow({ where: { id: u.variantId }, select: { stock: true } }) : await tx.product.findUniqueOrThrow({ where: { id: u.productId }, select: { stock: true } });
            const delta = u.link.qty === null ? now - (row.stock ?? 0) : now - u.link.qty;
            if (delta) await this.move(tx, x, u, delta);
            await tx.storeLink.update({ where: { id: u.link.id }, data: { qty: now } });
            if (delta) {
              await this.stock.emitProductUpdated(tx, u.productId);
              this.count(x, 'stockIn');
            }
          });
        }
        await prisma.storeSyncRun.create({ data: { workspaceId: c.workspaceId, connectionId: c.id, trigger: 'file', startedAt: started, finishedAt: new Date(), counts: { articles: list.length, ...x.counts } } });
        await prisma.storeConnection.updateMany({ where: { id: c.id }, data: { lastSyncAt: new Date(), lastError: null, status: 'active' } });
      });
      return { status: 'done' };
    } catch (e) {
      await this.failed(c, e, 'file', started);
      return { status: 'error' };
    } finally {
      await TenantContext.runSystem(() => prisma.storeConnection.updateMany({ where: { id: c.id }, data: { runningAt: null } }));
      await this.storage.delete(d.storageKey).catch(() => undefined);
    }
  }
}
