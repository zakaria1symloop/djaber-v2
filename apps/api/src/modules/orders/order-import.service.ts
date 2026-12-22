// 03 §37 ORD "Import orders" (P2, D69, `orders.import`) — the CAT-06 wizard applied to orders: upload CSV / XLSX →
// preview job with per-row errors (mapping dialog when required columns are missing) → commit job: one order per valid
// row (`source=import`, `status=new`, `importJobId`), client found or created by phone, stock checked per row by the
// normal order creation (a row refused at commit is reported, the others are kept). Committing twice writes once.
// L80 (client list 22/11): an optional order-date column dates each order (`orderedAt`); absent ⇒ the import time.
// Client row 80 / PV-03 D3 (21/12): a row delivered to a courier office is created as an office order (`isStopdesk`, the
// office found among the offices of the shop's active couriers, the office fee of the grid) — see `order-import-rows`.
import { Injectable, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ORDER_IMPORT_FIELDS, ORDER_IMPORT_MAX_ROWS, IMPORT_MAX_BYTES, type OrderImportMappingInput, type OrderImportPreviewResult, type OrderImportPreviewRow } from '@djaber/shared';
import { prisma, TenantContext, type Job, type Prisma, type Tx } from '@djaber/db';
import { AppException, conflict, notFound, validationError } from '../../core/errors/app.exception';
import { viewerLocale } from '../../core/i18n/viewer-locale';
import { algiersDay } from '../../core/time/algiers';
import { ProcessorRegistry } from '../../core/queue/processor.registry';
import { StorageService } from '../../core/storage/storage.service';
import { fold } from '../ai/tools/wilaya-aliases';
import { reservedQuantities } from '../catalog/stock.service';
import { JobService } from '../jobs/job.service';
import { detectFormat, readTable, TableFileError } from '../jobs/table-file';
import type { UploadedFile } from '../uploads/image-upload.service';
import { autoMapOrders, buildOrderRow, isServicesFile, itemKey, missingOrderColumns, type ImportCatalog, type ImportItem, type ImportOffice, type OrderImportMapping } from './order-import-rows';
import { OrderService } from './order.service';

const PREVIEW = 'order-import-preview';
const COMMIT = 'order-import-commit';
type Payload = { name: string; storageKey: string; fileName: string; mime: string; mapping: OrderImportMapping | null; revision: number };

@Injectable()
export class OrderImportService implements OnModuleInit {
  constructor(
    private readonly jobs: JobService,
    private readonly registry: ProcessorRegistry,
    private readonly storage: StorageService,
    private readonly orders: OrderService,
  ) {}

  onModuleInit() {
    this.registry.register('jobs', PREVIEW, (data: { jobId: string }) => this.preview(data.jobId), { concurrency: 2 });
    this.registry.register('jobs', COMMIT, (data: { jobId: string }) => this.commitJob(data.jobId));
  }

  // --- HTTP side ------------------------------------------------------------------------------------------------------------
  /** `POST /orders/import` (multipart `file`) → 202 { jobId } of the preview job. */
  async start(file: UploadedFile | undefined) {
    if (!file?.buffer?.length) throw validationError({ file: 'validation.required' });
    if (file.size > IMPORT_MAX_BYTES) throw new AppException('IMPORT_TOO_LARGE', {}, { file: 'validation.invalid' });
    const fileName = file.originalname ?? 'import';
    const format = detectFormat(fileName, file.mimetype, file.buffer);
    if (!format) throw new AppException('UPLOAD_TYPE_INVALID', {}, { file: 'validation.invalid' });
    const storageKey = `private/ws/${TenantContext.workspaceId()}/imports/${randomUUID()}.${format}`;
    await this.storage.put(storageKey, file.buffer, file.mimetype);
    const job = await this.jobs.create({ kind: 'import', name: PREVIEW, payload: { storageKey, fileName: fileName.slice(0, 255), mime: file.mimetype, mapping: null, revision: 0 } });
    return { jobId: job.id };
  }

  private async importJob(jobId: string) {
    const job = await this.jobs.byIdOrNotFound(jobId);
    const payload = (job.payload ?? {}) as Payload;
    if (job.kind !== 'import' || !payload.storageKey || (payload.name !== PREVIEW && payload.name !== COMMIT)) throw notFound();
    return { job, payload, result: (job.result as OrderImportPreviewResult | null) ?? null };
  }

  /** `POST /orders/import/mapping { jobId, mapping }` → 202 (preview again with this mapping). */
  async mapping(input: OrderImportMappingInput) {
    const { job, payload, result } = await this.importJob(input.jobId);
    if (job.status === 'queued' || job.status === 'running' || !result || result.stage === 'committed') throw conflict({ reason: 'IMPORT_NOT_MAPPABLE', status: job.status });
    const mapping: OrderImportMapping = {};
    for (const f of ORDER_IMPORT_FIELDS) {
      const h = input.mapping[f];
      if (!h) continue;
      if (!result.headers.includes(h)) throw validationError({ [`mapping.${f}`]: 'validation.invalid' });
      mapping[f] = h;
    }
    const used = Object.values(mapping);
    if (new Set(used).size !== used.length) throw validationError({ mapping: 'validation.invalid' });
    // the wilaya / address columns are checked by the preview: a file of service orders has none (row 102)
    const missing = missingOrderColumns(mapping, { servicesFile: true });
    if (missing.length) throw new AppException('IMPORT_COLUMNS_MISSING', { columns: missing.join(', ') }, Object.fromEntries(missing.map((f) => [`mapping.${f}`, 'validation.required'])));
    const revision = (payload.revision ?? 0) + 1;
    await prisma.$transaction(async (db) => {
      const tx = db as Tx;
      const r = await tx.job.updateMany({ where: { id: job.id, status: { in: ['done', 'failed'] } }, data: { status: 'queued', progress: 0, error: null, payload: { ...payload, name: PREVIEW, mapping, revision } as unknown as Prisma.InputJsonValue } });
      if (!r.count) throw conflict({ reason: 'IMPORT_NOT_MAPPABLE' });
      await this.jobs.schedule(tx, { ...job, status: 'queued', progress: 0 }, PREVIEW, `:map${revision}`);
    });
    return { jobId: job.id };
  }

  /** `POST /orders/import/:jobId/commit` (Idempotency-Key required) → 202. */
  async commit(jobId: string) {
    const { job, payload, result } = await this.importJob(jobId);
    if (result?.stage === 'committed') return { jobId: job.id };
    if (job.status !== 'done' || !result || result.stage !== 'preview') throw conflict({ reason: 'IMPORT_NOT_READY', status: job.status });
    if (!result.totals.valid) throw validationError({ rows: 'validation.required' });
    await prisma.$transaction(async (db) => {
      const tx = db as Tx;
      const r = await tx.job.updateMany({ where: { id: job.id, status: 'done' }, data: { status: 'queued', progress: 0, payload: { ...(job.payload as object), name: COMMIT } as Prisma.InputJsonValue } });
      if (!r.count) return;
      await this.jobs.schedule(tx, { ...job, status: 'queued', progress: 0 }, COMMIT, `:commit${payload.revision ?? 0}`);
    });
    return { jobId: job.id };
  }

  // --- worker: preview ------------------------------------------------------------------------------------------------------
  private async catalog(): Promise<ImportCatalog> {
    const [products, variants, wilayas, rules, communes, clients, couriers] = await Promise.all([
      prisma.product.findMany({ where: { deletedAt: null }, select: { id: true, sku: true, name: true, hasVariants: true, trackStock: true, sellOutOfStock: true, stock: true, price: true } }),
      prisma.productVariant.findMany({ where: { deletedAt: null, isActive: true, product: { deletedAt: null } }, select: { id: true, sku: true, name: true, stock: true, price: true, product: { select: { id: true, name: true, trackStock: true, sellOutOfStock: true } } } }),
      prisma.wilaya.findMany({ select: { id: true, nameFr: true, nameAr: true } }),
      prisma.deliveryFeeRule.findMany({ select: { wilayaId: true, isActive: true, homePrice: true, stopdeskPrice: true } }),
      prisma.commune.findMany({ select: { id: true, wilayaId: true, nameFr: true, nameAr: true } }),
      prisma.client.findMany({ where: { deletedAt: null, phone: { not: null } }, select: { phone: true } }),
      prisma.courierAccount.findMany({ where: { isActive: true }, select: { provider: true } }),
    ]);
    // row 80: the offices a shop can pick are those of its active couriers (`GeoService.stopdesks`); none connected ⇒ none
    const providers = [...new Set(couriers.map((c) => c.provider))];
    const desks = providers.length ? await prisma.courierStopdesk.findMany({ where: { provider: { in: providers } }, select: { id: true, externalId: true, name: true, address: true, communeId: true, commune: { select: { wilayaId: true } } }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }) : [];
    const offices = new Map<number, ImportOffice[]>();
    for (const d of desks) offices.set(d.commune.wilayaId, [...(offices.get(d.commune.wilayaId) ?? []), { id: d.id, name: d.name, address: d.address, code: d.externalId, communeId: d.communeId }]);
    // row 80 (client list 29/11: 14 in stock, 420 reserved by imported orders): what the unconfirmed orders hold is not free
    const held = await reservedQuantities(prisma, products.filter((p) => p.trackStock).map((p) => p.id));
    const free = (productId: string, variantId: string | null, stock: number) => stock - (held.get(`${productId}:${variantId ?? ''}`) ?? 0);
    const rule = new Map(rules.map((r) => [r.wilayaId, r]));
    const skus: ImportCatalog['skus'] = new Map();
    const names: ImportCatalog['names'] = new Map();
    const named = (key: string, item: ImportItem) => {
      if (key && !names.has(key)) names.set(key, item);
    };
    for (const p of products) {
      const item: ImportItem = { productId: p.id, variantId: null, name: p.name, hasVariants: p.hasVariants, trackStock: p.trackStock, available: p.trackStock && !p.hasVariants ? free(p.id, null, p.stock ?? 0) : null, backorder: p.sellOutOfStock, price: p.price };
      skus.set(p.sku, item);
      named(itemKey(p.name), item);
    }
    for (const v of variants) {
      const item: ImportItem = { productId: v.product.id, variantId: v.id, name: `${v.product.name} · ${v.name}`, hasVariants: true, trackStock: v.product.trackStock, available: v.product.trackStock ? free(v.product.id, v.id, v.stock) : null, backorder: v.product.sellOutOfStock, price: v.price };
      if (v.sku) skus.set(v.sku, item);
      // « Robe · S », « Robe S », « Robe (S) », « Robe - S » (the Djaber and ZR Express exports)
      named(itemKey(`${v.product.name} ${v.name}`), item);
    }
    const byWilaya: ImportCatalog['communes'] = new Map();
    for (const c of communes) {
      const m = byWilaya.get(c.wilayaId) ?? new Map<string, number>();
      m.set(fold(c.nameFr), c.id);
      if (c.nameAr) m.set(fold(c.nameAr), c.id);
      byWilaya.set(c.wilayaId, m);
    }
    return {
      skus,
      names,
      wilayas: new Map(wilayas.map((w) => [w.id, { id: w.id, nameFr: w.nameFr, nameAr: w.nameAr, served: rule.get(w.id)?.isActive ?? true, homePrice: rule.get(w.id)?.homePrice ?? 0, stopdeskPrice: rule.get(w.id)?.stopdeskPrice ?? 0, officeServed: rule.has(w.id) ? rule.get(w.id)!.stopdeskPrice > 0 : true }])),
      offices,
      communes: byWilaya,
      existingPhones: new Set(clients.map((c) => c.phone!)),
    };
  }

  /** Job `jobs/order-import-preview`. */
  async preview(jobId: string) {
    await this.jobs.run(jobId, async (job) => {
      const payload = job.payload as unknown as Payload;
      const file = await this.storage.get(payload.storageKey);
      let table;
      try {
        table = readTable(file.body, payload.fileName, payload.mime);
      } catch (e) {
        if (e instanceof TableFileError) throw new AppException('UPLOAD_TYPE_INVALID');
        throw e;
      }
      if (table.rows.length > ORDER_IMPORT_MAX_ROWS) throw new AppException('IMPORT_TOO_LARGE');
      const headers = table.headers.filter(Boolean);
      const mapping = payload.mapping ?? autoMapOrders(headers);
      const records = table.rows.map((r) => Object.fromEntries(table.headers.map((h, c) => [h, r[c] ?? ''])) as Record<string, string>);
      const cat = await this.catalog();
      const missing = missingOrderColumns(mapping, { servicesFile: isServicesFile(records, mapping, cat) });
      if (missing.length || !table.rows.length) {
        const result: OrderImportPreviewResult = { stage: 'mapping', fileName: payload.fileName, headers, mapping, missingColumns: missing, totals: { rows: table.rows.length, valid: 0, invalid: 0, newClients: 0, units: 0 }, rows: [] };
        await prisma.job.updateMany({ where: { id: job.id }, data: { result: result as unknown as Prisma.InputJsonValue } });
        throw new AppException('IMPORT_COLUMNS_MISSING', { columns: (missing.length ? missing : ['clientName', 'phone', 'wilaya', 'address', 'items']).join(', ') });
      }
      const taken = new Map<string, number>();
      const rows: OrderImportPreviewRow[] = records.map((r, i) => buildOrderRow(i + 2, r, mapping, cat, taken));
      const valid = rows.filter((r) => r.ok);
      const result: OrderImportPreviewResult = {
        stage: 'preview',
        fileName: payload.fileName,
        headers,
        mapping,
        missingColumns: [],
        totals: { rows: rows.length, valid: valid.length, invalid: rows.length - valid.length, newClients: new Set(valid.filter((r) => r.client === 'new').map((r) => r.values.phone)).size, units: valid.reduce((n, r) => n + r.values.items.reduce((m, i) => m + i.quantity, 0), 0) },
        rows,
      };
      await prisma.job.updateMany({ where: { id: job.id }, data: { total: rows.length } });
      return { result, notify: false };
    });
  }

  // --- worker: commit -------------------------------------------------------------------------------------------------------
  /** Job `jobs/order-import-commit` — rows in file order; a re-run skips the rows whose order already exists. */
  async commitJob(jobId: string) {
    await this.jobs.run(jobId, async (job: Job) => {
      const preview = job.result as unknown as OrderImportPreviewResult | null;
      if (!preview || preview.stage === 'committed') return { notify: false };
      if (preview.stage !== 'preview') throw new AppException('CONFLICT');
      const signature = (phone: string, items: { productId: string | null; variantId: string | null; quantity: number }[]) => `${phone}|${items.map((i) => `${i.productId}:${i.variantId ?? ''}:${i.quantity}`).sort().join(',')}`;
      const done = await prisma.order.findMany({ where: { importJobId: job.id }, select: { id: true, clientPhone: true, items: { select: { productId: true, variantId: true, quantity: true } } } });
      const existing = new Map<string, string[]>();
      for (const o of done) existing.set(signature(o.clientPhone, o.items), [...(existing.get(signature(o.clientPhone, o.items)) ?? []), o.id]);
      const failed: { row: number; code: string; params?: Record<string, string | number> }[] = [];
      const orderIds: string[] = [];
      const valid = preview.rows.filter((r) => r.ok);
      const locale = viewerLocale();
      for (const [n, r] of valid.entries()) {
        const v = r.values;
        const sig = signature(v.phone!, v.items);
        const again = existing.get(sig);
        if (again?.length) {
          orderIds.push(again.shift()!);
          continue;
        }
        try {
          const order = await this.orders.create(
            {
              client: { name: v.clientName!, phone: v.phone! },
              items: v.items.map((i) => ({ productId: i.productId!, variantId: i.variantId, quantity: i.quantity })),
              // row 80: an office row is an office order (office fee of the grid, the office found from the file when there is one)
              delivery: r.noDelivery ? null : { wilayaId: v.wilayaId!, communeId: v.communeId, communeText: v.communeId ? null : v.commune, isStopdesk: !!v.isStopdesk, stopdeskId: v.isStopdesk ? (v.stopdeskId ?? null) : null, address: v.address },
              paymentMethod: 'cash',
              status: 'new',
              notes: v.note,
              // L80 (client list 22/11): the date of the file, not the import time (absent ⇒ now, as before)
              ...(v.orderedAt ? { orderedAt: v.orderedAt } : {}),
            },
            locale,
            'import',
            { importJobId: job.id, noDelivery: !!r.noDelivery },
          );
          orderIds.push(order.id);
        } catch (e) {
          if (!(e instanceof AppException)) throw e;
          failed.push({ row: r.row, code: e.code, ...(Object.keys(e.params).length ? { params: e.params } : {}) });
        }
        if (n % 20 === 19) await this.jobs.progress(job.id, ((n + 1) * 100) / valid.length);
      }
      await this.staleRollups(orderIds);
      const result: OrderImportPreviewResult = { ...preview, stage: 'committed', report: { created: orderIds.length, skipped: preview.rows.length - valid.length, failed, orderIds } };
      return { result, status: failed.length || result.report!.skipped ? ('partial' as const) : ('done' as const) };
    });
  }

  /**
   * L80: orders dated in the past by the file belong to days whose `DailyStat` row may already be written (the nightly
   * rollup only rewrites the last 8 days). Those rows are dropped: the analytics compute a day without a row live, and the
   * next nightly run writes it again (figures are recomputed, never incremented).
   */
  private async staleRollups(orderIds: string[]) {
    if (!orderIds.length) return;
    const today = algiersDay();
    const dated = await prisma.order.findMany({ where: { id: { in: orderIds } }, select: { orderedAt: true } });
    const days = [...new Set(dated.map((o) => algiersDay(o.orderedAt)))].filter((d) => d < today);
    if (days.length) await prisma.dailyStat.deleteMany({ where: { workspaceId: TenantContext.workspaceId(), day: { in: days.map((d) => new Date(`${d}T00:00:00Z`)) } } });
  }
}
