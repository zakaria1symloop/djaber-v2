// CDC §8.4 — Paramètres › Intégrations › Boutiques & ERP: connections, options, problems, Sage files, and the two calls a
// plugin makes (`hello`, `ring`). No shop is ever called from here (CLAUDE.md rule 4): the worker does it.
import { Injectable } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  isPluginStore,
  readStoreOptions,
  STORE_CONNECTIONS_MAX,
  StoreHelloSchema,
  type CreateStoreConnectionInput,
  type OdooLogin,
  type OrderStoreRefDto,
  type StoreConnectionCreatedDto,
  type StoreConnectionDetailDto,
  type StoreConnectionDto,
  type StoreConnectionsOverviewDto,
  type StoreIssueDto,
  type StoreOptions,
  type UpdateStoreConnectionInput,
} from '@djaber/shared';
import { Prisma, prisma, TenantContext, type StoreConnection, type StoreIssue, type StoreLink, type Tx } from '@djaber/db';
import { AuditService } from '../../../core/audit/audit.service';
import { ConfigService } from '../../../core/config/config.service';
import { CryptoService } from '../../../core/crypto/crypto.service';
import { AppException, notFound, validationError } from '../../../core/errors/app.exception';
import { I18nService } from '../../../core/i18n/i18n.service';
import { viewerLocale } from '../../../core/i18n/viewer-locale';
import { QueueOutbox } from '../../../core/queue/queue.outbox';
import { StorageService } from '../../../core/storage/storage.service';
import { algiersDay } from '../../../core/time/algiers';
import type { UploadedFile } from '../../uploads/image-upload.service';
import { act, auditActor, iso, planAllowance } from '../integrations.util';
import { verifyWebhookSignature } from '../webhook-signing';
import { readArticles, writeSageOrders, type SageLine } from './sage-files';
import { storeUrlAllowed } from './store-http';
import { sameTaken } from './store-rules';
import type { TakenByUnit } from './store.gateway';

/** The one text a merchant pastes in the plugin: API address, connection, secret. */
export const connectionKey = (apiUrl: string, id: string, secret: string) => `DJ1.${Buffer.from(JSON.stringify({ u: apiUrl.replace(/\/+$/, ''), c: id, s: secret })).toString('base64url')}`;
const newSecret = () => randomBytes(32).toString('base64url');
const SAGE_STATUSES = ['confirmed', 'preparing', 'shipped', 'delivered'] as const;

@Injectable()
export class StoresService {
  constructor(
    private readonly crypto: CryptoService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    private readonly i18n: I18nService,
    private readonly queue: QueueOutbox,
    private readonly storage: StorageService,
  ) {}

  // --- presenters ----------------------------------------------------------------------------------------------------------
  private error(code: string | null) {
    return code ? { code, message: this.i18n.t(viewerLocale(), `error.${code}`) } : null;
  }

  private async present(c: StoreConnection): Promise<StoreConnectionDto> {
    const options = readStoreOptions(c.kind, c.options);
    const [products, orders, issues, waiting] = await Promise.all([
      prisma.storeLink.count({ where: { connectionId: c.id, kind: 'product' } }),
      prisma.storeLink.count({ where: { connectionId: c.id, kind: 'order', orderId: { not: null } } }),
      prisma.storeIssue.count({ where: { connectionId: c.id } }),
      c.kind === 'sage' ? this.sageRows(c, false).then((r) => r.length) : 0,
    ]);
    const odoo = c.kind === 'odoo' ? this.crypto.decryptJson<OdooLogin>(c.sealed) : null;
    const file = c.kind === 'sage';
    return {
      id: c.id,
      kind: c.kind,
      name: c.name,
      status: c.status,
      url: c.url,
      remoteName: c.remoteName,
      remoteVersion: c.remoteVersion,
      odoo: odoo ? { database: odoo.database, login: odoo.login } : null,
      options,
      // asked for a moment ago counts as running: the screen keeps reading until the result is there
      syncing: !!c.runningAt || (!!c.dirtyAt && c.kind !== 'sage' && Date.now() - c.dirtyAt.getTime() < 60_000),
      activatedAt: iso(c.activatedAt),
      lastSyncAt: iso(c.lastSyncAt),
      lastError: this.error(c.lastError),
      counts: { products, orders, issues, waitingOrders: waiting },
      createdAt: c.createdAt.toISOString(),
      actions: [
        ...(file ? [act('import_file', !c.runningAt), act('export_file', true)] : [act('sync', !!c.activatedAt && !c.runningAt, 'STORE_NOT_CONNECTED', true)]),
        act('edit', true),
        ...(isPluginStore(c.kind) ? [act('rotate_key', true)] : []),
        act('delete', true),
      ],
    };
  }

  private presentIssue(i: StoreIssue): StoreIssueDto {
    const p = (i.params ?? {}) as Record<string, string | number>;
    const l = viewerLocale();
    const text = this.i18n.t(l, `error.${i.code}`, p);
    // a refused field says which rule: « Numéro de téléphone invalide » rather than « Vérifiez les champs »
    const message = typeof p.rule === 'string' ? `${this.i18n.t(l, p.rule)}${p.value ? ` (${p.value})` : ''}` : text;
    return { id: i.id, kind: i.kind, ref: i.ref, label: i.label, code: i.code, message, attempts: i.attempts, updatedAt: i.updatedAt.toISOString() };
  }

  private async byId(id: string) {
    const c = await prisma.storeConnection.findFirst({ where: { id } });
    if (!c) throw notFound();
    return c;
  }

  async overview(): Promise<StoreConnectionsOverviewDto> {
    const [plan, rows] = await Promise.all([planAllowance(TenantContext.workspaceId()), prisma.storeConnection.findMany({ orderBy: { createdAt: 'asc' } })]);
    const enabled = plan.features.includes('store_connectors');
    return {
      connections: await Promise.all(rows.map((r) => this.present(r))),
      featureEnabled: enabled,
      limit: STORE_CONNECTIONS_MAX,
      used: rows.length,
      actions: [act('create', enabled && rows.length < STORE_CONNECTIONS_MAX, enabled ? 'STORE_LIMIT' : 'PLAN_FEATURE_REQUIRED', true)],
    };
  }

  async get(id: string): Promise<StoreConnectionDetailDto> {
    const c = await this.byId(id);
    const [dto, issues, runs] = await Promise.all([this.present(c), prisma.storeIssue.findMany({ where: { connectionId: id }, orderBy: { updatedAt: 'desc' }, take: 100 }), prisma.storeSyncRun.findMany({ where: { connectionId: id }, orderBy: { startedAt: 'desc' }, take: 20 })]);
    return { ...dto, issues: issues.map((i) => this.presentIssue(i)), runs: runs.map((r) => ({ id: r.id, trigger: r.trigger, startedAt: r.startedAt.toISOString(), finishedAt: iso(r.finishedAt), counts: (r.counts ?? {}) as Record<string, number>, error: this.error(r.error) })) };
  }

  // --- create / change / remove ----------------------------------------------------------------------------------------------
  private odoo(o: OdooLogin): OdooLogin {
    if (!storeUrlAllowed(o.url, this.config.isProd)) throw new AppException('STORE_URL_INVALID', {}, { 'odoo.url': 'validation.url' });
    return { ...o, url: new URL(o.url).origin };
  }
  private async wake(tx: Tx, id: string, trigger: string, workspaceId: string) {
    await tx.storeConnection.update({ where: { id }, data: { dirtyAt: new Date() } });
    await this.queue.add(tx, 'jobs', 'store-sync', { connectionId: id, trigger, workspaceId }, `store-sync:${id}:${trigger}-${Date.now()}`, { removeOnComplete: true, removeOnFail: true });
  }

  async create(input: CreateStoreConnectionInput): Promise<StoreConnectionCreatedDto> {
    const t = TenantContext.get();
    const odoo = input.odoo ? this.odoo(input.odoo) : null;
    const secret = newSecret();
    const options: StoreOptions = { ...readStoreOptions(input.kind, {}), ...input.options };
    const row = await prisma.$transaction(async (db) => {
      const tx = db as Tx;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`stores:${t.workspaceId}`}))`;
      if (!(await planAllowance(t.workspaceId)).features.includes('store_connectors')) throw new AppException('PLAN_FEATURE_REQUIRED', { feature: 'store_connectors' });
      if ((await tx.storeConnection.count()) >= STORE_CONNECTIONS_MAX) throw new AppException('STORE_LIMIT');
      const c = await tx.storeConnection.create({
        data: {
          workspaceId: t.workspaceId,
          kind: input.kind,
          name: input.name,
          url: odoo?.url ?? null,
          sealed: odoo ? this.crypto.encryptJson(odoo) : this.crypto.encrypt(secret),
          options,
          createdById: t.userId ?? null,
          // a plugin activates its connection when it answers; Odoo and Sage exist at once
          ...(isPluginStore(input.kind) ? {} : { activatedAt: new Date() }),
          ...(input.kind === 'sage' ? { status: 'active' as const } : {}),
        },
      });
      if (odoo) await this.wake(tx, c.id, 'connect', t.workspaceId);
      return c;
    });
    await this.audit.write({ ...auditActor(), action: 'store_connection.create', entity: 'StoreConnection', entityId: row.id, after: { kind: row.kind, name: row.name } });
    return { ...(await this.present(row)), connectionKey: isPluginStore(row.kind) ? connectionKey(this.config.get('PUBLIC_API_URL'), row.id, secret) : null };
  }

  async update(id: string, input: UpdateStoreConnectionInput): Promise<StoreConnectionDto> {
    const c = await this.byId(id);
    if (input.odoo && c.kind !== 'odoo') throw validationError({ odoo: 'validation.invalid' });
    const odoo = input.odoo ? this.odoo(input.odoo) : null;
    const before = c.kind === 'odoo' ? this.crypto.decryptJson<OdooLogin>(c.sealed) : null;
    const elsewhere = !!odoo && !!before && (odoo.url !== before.url || odoo.database !== before.database);
    const options = { ...readStoreOptions(c.kind, c.options), ...input.options };
    const row = await prisma.$transaction(async (db) => {
      const tx = db as Tx;
      if (elsewhere) await this.forget(tx, id);
      const r = await tx.storeConnection.update({ where: { id }, data: { name: input.name, options, ...(odoo ? { url: odoo.url, sealed: this.crypto.encryptJson(odoo), remoteVersion: null } : {}) } });
      if (r.activatedAt && r.kind !== 'sage') await this.wake(tx, id, odoo ? 'connect' : 'manual', r.workspaceId);
      return r;
    });
    await this.audit.write({ ...auditActor(), action: 'store_connection.update', entity: 'StoreConnection', entityId: id, before: { name: c.name, options: c.options }, after: { name: row.name, options: row.options, ...(odoo ? { login: odoo.login } : {}) } });
    return this.present(row);
  }

  async remove(id: string) {
    const c = await this.byId(id);
    await prisma.storeConnection.delete({ where: { id } });
    await this.audit.write({ ...auditActor(), action: 'store_connection.delete', entity: 'StoreConnection', entityId: id, before: { kind: c.kind, name: c.name } });
  }

  async rotateKey(id: string): Promise<StoreConnectionCreatedDto> {
    const c = await this.byId(id);
    if (!isPluginStore(c.kind)) throw new AppException('STORE_SYNC_KIND');
    const secret = newSecret();
    const row = await prisma.storeConnection.update({ where: { id }, data: { sealed: this.crypto.encrypt(secret), status: 'pending', lastError: null } });
    await this.audit.write({ ...auditActor(), action: 'store_connection.rotate_key', entity: 'StoreConnection', entityId: id });
    return { ...(await this.present(row)), connectionKey: connectionKey(this.config.get('PUBLIC_API_URL'), id, secret) };
  }

  /** « Synchroniser » ; `full` reads the whole catalogue of the shop again. */
  async sync(id: string, full: boolean): Promise<StoreConnectionDto> {
    const c = await this.byId(id);
    if (c.kind === 'sage' || !c.activatedAt) throw new AppException('STORE_SYNC_KIND');
    await prisma.$transaction(async (db) => {
      const tx = db as Tx;
      if (full) await tx.storeConnection.update({ where: { id }, data: { cursor: null } });
      await this.wake(tx, id, 'manual', c.workspaceId);
    });
    return this.present(await this.byId(id));
  }

  /** « Ignorer » : this order or status of the shop is no longer proposed; its units count as sold there. */
  async ignoreIssue(id: string, issueId: string): Promise<StoreConnectionDetailDto> {
    const c = await this.byId(id);
    const i = await prisma.storeIssue.findFirst({ where: { id: issueId, connectionId: c.id } });
    if (!i) throw notFound();
    await prisma.$transaction(async (tx) => {
      if (i.kind === 'order_in') await tx.storeLink.updateMany({ where: { connectionId: c.id, kind: 'order', externalId: i.ref, orderId: null }, data: { data: { ignored: true } } });
      if (i.kind === 'status_in') await tx.storeLink.updateMany({ where: { connectionId: c.id, kind: 'order', externalId: i.ref }, data: { state: 'ignored' } });
      await tx.storeIssue.delete({ where: { id: i.id } });
    });
    return this.get(id);
  }

  /** Order page: where this order also exists. */
  async ofOrder(orderId: string): Promise<OrderStoreRefDto[]> {
    if (!(await prisma.order.count({ where: { id: orderId } }))) throw notFound();
    const rows = await prisma.storeLink.findMany({ where: { orderId, kind: 'order' }, include: { connection: { select: { kind: true, name: true } } }, orderBy: { createdAt: 'asc' } });
    return rows.map((r) => ({ kind: r.connection.kind, name: r.connection.name, number: r.externalLabel ?? r.externalId, origin: r.origin === 'store' ? 'store' : 'djaber' }));
  }

  /** Everything known of the previous site (another site has other numbers). */
  private async forget(tx: Tx, id: string) {
    await tx.storeLink.deleteMany({ where: { connectionId: id } });
    await tx.storeIssue.deleteMany({ where: { connectionId: id } });
    await tx.storeConnection.update({ where: { id }, data: { cursor: null, activatedAt: new Date() } });
  }

  // --- calls of the plugin (public routes, signed with the connection's secret) -------------------------------------------------
  private async signed(id: unknown, signature: unknown, raw: Buffer | undefined): Promise<StoreConnection> {
    const refused = new AppException('STORE_AUTH_FAILED', {}, {}, undefined, 401);
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id) || !raw) throw refused;
    const c = await TenantContext.runSystem(() => prisma.storeConnection.findUnique({ where: { id } }));
    if (!c || !isPluginStore(c.kind) || !verifyWebhookSignature(this.crypto.decrypt(c.sealed), raw.toString('utf8'), typeof signature === 'string' ? signature : null)) throw refused;
    return c;
  }

  async hello(id: unknown, signature: unknown, raw: Buffer | undefined): Promise<{ connected: true; name: string }> {
    const c = await this.signed(id, signature, raw);
    let body: unknown;
    try {
      body = JSON.parse(raw!.toString('utf8'));
    } catch {
      body = null;
    }
    const p = StoreHelloSchema.safeParse(body);
    if (!p.success) throw validationError(Object.fromEntries(p.error.issues.map((i) => [i.path.join('.'), i.message])));
    if (!storeUrlAllowed(p.data.url, this.config.isProd)) throw new AppException('STORE_URL_INVALID', {}, { url: 'validation.url' });
    if (p.data.currency !== 'DZD') throw new AppException('STORE_CURRENCY_UNSUPPORTED');
    await TenantContext.runSystem(() =>
      prisma.$transaction(async (db) => {
        const tx = db as Tx;
        if (c.url && new URL(c.url).host !== new URL(p.data.url).host) await this.forget(tx, c.id);
        await tx.storeConnection.update({ where: { id: c.id }, data: { url: p.data.url, remoteName: p.data.name || null, remoteVersion: p.data.version || null, status: 'active', lastError: null, ...(c.activatedAt ? {} : { activatedAt: new Date() }) } });
        await this.wake(tx, c.id, 'connect', c.workspaceId);
      }),
    );
    return { connected: true, name: c.name };
  }

  /** « Something changed here »: nothing else is read from the call. */
  async ring(id: unknown, signature: unknown, raw: Buffer | undefined): Promise<{ ok: true }> {
    const c = await this.signed(id, signature, raw);
    if (c.activatedAt) {
      const slot = Math.floor(Date.now() / 3000);
      await TenantContext.runSystem(() =>
        prisma.$transaction(async (db) => {
          const tx = db as Tx;
          await tx.storeConnection.update({ where: { id: c.id }, data: { dirtyAt: new Date() } });
          await this.queue.add(tx, 'jobs', 'store-sync', { connectionId: c.id, trigger: 'change', workspaceId: c.workspaceId }, `store-sync:${c.id}:ring-${slot}`, { delay: 1500, removeOnComplete: true, removeOnFail: true });
        }),
      );
    }
    return { ok: true };
  }

  // --- Sage (files) --------------------------------------------------------------------------------------------------------------
  async importFile(id: string, file: UploadedFile | undefined): Promise<StoreConnectionDto> {
    const c = await this.byId(id);
    if (c.kind !== 'sage') throw new AppException('STORE_SYNC_KIND');
    if (!file?.buffer?.length) throw validationError({ file: 'validation.required' });
    const name = file.originalname ?? 'articles.csv';
    readArticles(file.buffer, name, file.mimetype); // refused at once, in the dialog
    const storageKey = `ws/${c.workspaceId}/store-files/${randomUUID()}`;
    await this.storage.put(storageKey, file.buffer, file.mimetype || 'text/csv');
    await prisma.$transaction(async (db) => {
      const tx = db as Tx;
      const claim = await tx.storeConnection.updateMany({ where: { id, OR: [{ runningAt: null }, { runningAt: { lt: new Date(Date.now() - 10 * 60_000) } }] }, data: { runningAt: new Date() } });
      if (!claim.count) throw new AppException('CONFLICT');
      await this.queue.add(tx, 'jobs', 'store-file-import', { connectionId: id, workspaceId: c.workspaceId, storageKey, fileName: name, mime: file.mimetype }, `store-file:${storageKey}`, { removeOnComplete: true, removeOnFail: true });
    });
    await this.audit.write({ ...auditActor(), action: 'store_connection.import_file', entity: 'StoreConnection', entityId: id, after: { fileName: name.slice(0, 200) } });
    return this.present(await this.byId(id));
  }

  /** Orders to enter in Sage: the confirmed ones not given yet, and the cancellations of those already given. */
  private async sageRows(c: StoreConnection, all: boolean) {
    const o = readStoreOptions(c.kind, c.options);
    const statuses = o.orderMoment === 'new' ? ['new', ...SAGE_STATUSES] : [...SAGE_STATUSES];
    const [fresh, given] = await Promise.all([
      prisma.order.findMany({ where: { createdAt: { gte: c.createdAt }, status: { in: statuses as never }, storeLinks: { none: { connectionId: c.id } } }, select: { id: true }, orderBy: { orderedAt: 'asc' }, take: 5000 }),
      prisma.storeLink.findMany({ where: { connectionId: c.id, kind: 'order', orderId: { not: null }, ...(all ? {} : { state: 'open', order: { status: { in: ['cancelled', 'returned'] } } }) }, orderBy: { createdAt: 'asc' }, take: 5000 }),
    ]);
    return [...fresh.map((f) => ({ orderId: f.id, link: null as StoreLink | null })), ...given.map((l) => ({ orderId: l.orderId!, link: l as StoreLink | null }))];
  }

  async exportOrders(id: string, all: boolean): Promise<{ fileName: string; content: string; count: number }> {
    const c = await this.byId(id);
    if (c.kind !== 'sage') throw new AppException('STORE_SYNC_KIND');
    const lines: SageLine[] = [];
    const count = await prisma.$transaction(
      async (db) => {
        const tx = db as Tx;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`stores:${c.id}`}))`;
        const rows = await this.sageRows(c, all);
        const orders = new Map((await tx.order.findMany({ where: { id: { in: rows.map((r) => r.orderId) } }, include: { items: { orderBy: { id: 'asc' } }, wilaya: { select: { nameFr: true } }, commune: { select: { nameFr: true } } } })).map((o) => [o.id, o]));
        const links = await tx.storeLink.findMany({ where: { connectionId: c.id, kind: { in: ['product', 'variant'] } }, select: { id: true, externalId: true, productId: true, variantId: true, qty: true } });
        const unitOf = (i: { productId: string; variantId: string | null }) => links.find((l) => l.productId === i.productId && (l.variantId ?? null) === (i.variantId ?? null));
        for (const r of rows) {
          const o = orders.get(r.orderId);
          if (!o) continue;
          const undone = o.status === 'cancelled' || o.status === 'returned';
          const type = r.link && undone ? 'ANNULATION' : 'BC';
          for (const i of o.items) lines.push({ type, number: o.number, date: algiersDay(o.orderedAt), client: o.clientName, phone: o.clientPhone, address: o.address ?? '', commune: o.commune?.nameFr ?? o.communeText ?? '', wilaya: o.wilaya?.nameFr ?? '', sku: i.sku ?? '', name: [i.productName, i.variantName].filter(Boolean).join(' '), quantity: type === 'BC' ? i.quantity : -i.quantity, unitPrice: i.unitPrice, total: type === 'BC' ? i.total : -i.total, shipping: o.deliveryFee, orderTotal: o.total, status: this.i18n.t('fr', `enum.Order.status.${o.status}`) });
          // once entered in Sage, its next stock file already has these units out (or back)
          const taken: TakenByUnit = {};
          if (!undone) for (const i of o.items) {
            const u = unitOf(i);
            if (u) taken[u.externalId] = (taken[u.externalId] ?? 0) + i.quantity;
          }
          const before = (r.link?.taken ?? {}) as TakenByUnit;
          const state = undone ? 'cancelled' : 'open';
          if (r.link && r.link.state === state && sameTaken(before, taken)) continue;
          for (const u of links) {
            const d = (taken[u.externalId] ?? 0) - (before[u.externalId] ?? 0);
            if (d && u.qty !== null) await tx.storeLink.update({ where: { id: u.id }, data: { qty: { decrement: d } } });
          }
          const data = { state, version: o.version, taken, data: { status: o.status } as Prisma.InputJsonValue };
          if (r.link) await tx.storeLink.update({ where: { id: r.link.id }, data });
          else await tx.storeLink.create({ data: { workspaceId: c.workspaceId, connectionId: c.id, kind: 'order', externalId: o.number, externalLabel: o.number, orderId: o.id, origin: 'djaber', ...data } });
        }
        if (rows.length) await tx.storeSyncRun.create({ data: { workspaceId: c.workspaceId, connectionId: c.id, trigger: 'file', finishedAt: new Date(), counts: { ordersOut: rows.length } } });
        await tx.storeConnection.update({ where: { id: c.id }, data: { lastSyncAt: new Date() } });
        return rows.length;
      },
      { timeout: 60_000 },
    );
    await this.audit.write({ ...auditActor(), action: 'store_connection.export_file', entity: 'StoreConnection', entityId: id, after: { orders: count } });
    return { fileName: `djaber-commandes-sage-${algiersDay(new Date())}.csv`, content: writeSageOrders(lines), count };
  }
}
