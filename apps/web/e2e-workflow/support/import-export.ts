// Helpers of the « import / export » workflow cases (IMX-…): one shared shop, export files read back with a small
// parser, hand-made CSV / XLSX files, the two import wizards driven through the API (set-up, many combinations) —
// the cases drive the real screens themselves for what a merchant sees.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { API, authHeaders, type Account } from '../../e2e/support/m1';
import { freshToken } from '../../e2e/support/m4-inbox';
import { apiCall, shopOwner, uniquePhone } from '../../e2e/support/m5-orders';
import { seedCourier } from '../../e2e/support/m6';
import { until } from './kit';

type Json = Record<string, unknown>;

// the XLSX reader / writer of the product itself (read-only use of the built API): the same bytes a merchant gets
// eslint-disable-next-line @typescript-eslint/no-require-imports
const xlsx = require(resolve(__dirname, '../../../api/dist/modules/jobs/xlsx.js')) as { readXlsx: (b: Buffer) => string[][]; writeXlsx: (sheet: string, rows: (string | number | null)[][]) => Buffer };
export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/* ------------------------------------------------------------------ the shared shop ---- */
export const FEES = { 16: { home: 600, office: 350 }, 31: { home: 800, office: 500, freeAbove: 10_000 }, 9: { home: 700, office: 400 } } as const;
export type Variant = { id: string; name: string; sku: string; price: number };
export type Shop = {
  owner: Account;
  tag: string;
  /** simple tracked product, 500 in stock, 2 500 DA */
  perfume: { id: string; name: string; sku: string; price: number };
  /** product with 2 variants (S / M), 200 each, 4 500 DA */
  dress: { id: string; name: string; sku: string; price: number; variants: Variant[] };
  /** service: no stock tracking, 1 500 DA */
  service: { id: string; name: string; sku: string; price: number };
  category: { id: string; name: string };
  commune16: { id: number; nameFr: string };
  commune31: { id: number; nameFr: string };
  /** an office (relay point) of the fake courier in wilaya 16 */
  office16: { id: string; name: string; address: string | null; communeId: number };
};

export async function api<T = Json>(request: APIRequestContext, a: Account, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, data?: Json, headers: Record<string, string> = {}): Promise<T> {
  if (method === 'PUT') {
    await freshToken(request, a);
    const res = await request.put(`${API}${path}`, { headers: { ...authHeaders(a), ...headers }, data });
    expect(res.status(), `PUT ${path}: ${await res.text()}`).toBeLessThan(300);
    return ((await res.json()) as { data: T }).data;
  }
  const r = await apiCall<T>(request, a, method, path, data, headers);
  expect(r.status, `${method} ${path}: ${JSON.stringify(r.error)}`).toBeLessThan(300);
  return r.data;
}
/** Same call, but the HTTP status and the error code are returned instead of asserted (refusals are results). */
export const tryApi = <T = Json>(request: APIRequestContext, a: Account, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, data?: Json, headers: Record<string, string> = {}) => apiCall<T>(request, a, method, path, data, headers);

/**
 * The shop of the file. A failed case restarts the Playwright worker (and `beforeAll` with it): the shop is kept in a
 * temp file for the length of the run (keyed by the runner's process id) so it is created once, not once per failure.
 */
const stateFile = (name: string) => resolve(tmpdir(), `wfimx-${name}-${process.ppid}.json`);
export async function cached<T extends { owner: Account }>(request: APIRequestContext, name: string, build: () => Promise<T>): Promise<T> {
  const file = stateFile(name);
  // a file older than 2 hours belongs to an earlier run whose process id was reused: ignored
  if (existsSync(file) && Date.now() - statSync(file).mtimeMs < 2 * 3600_000) {
    const s = JSON.parse(readFileSync(file, 'utf8')) as T;
    await freshToken(request, s.owner);
    return s;
  }
  const s = await build();
  writeFileSync(file, JSON.stringify(s));
  return s;
}

export async function buildShop(request: APIRequestContext): Promise<Shop> {
  const owner = await shopOwner(request, 'wfimx');
  // no « X » in the tag: « X12 » inside a SKU would read as a quantity in the items cell (see IMX-024)
  const tag = Date.now().toString(36).slice(-5).toUpperCase().replace(/X/g, 'K');
  // fee grid: Alger 600 home / 350 office, Oran 800 / 500 (home free from 10 000 DA), Blida 700 / 400, Naâma not served
  await api(request, owner, 'POST', '/delivery/fees/seed', { overwrite: false });
  for (const [w, f] of Object.entries(FEES)) await api(request, owner, 'PUT', `/delivery/fees/${w}`, { homePrice: f.home, stopdeskPrice: f.office, returnPrice: 200, ...('freeAbove' in f ? { freeAbove: f.freeAbove } : {}), isActive: true });
  await api(request, owner, 'PUT', '/delivery/fees/45', { homePrice: 1500, stopdeskPrice: 1000, returnPrice: 700, isActive: false });
  await seedCourier(request, owner, { provider: 'yalidine', isDefault: true }); // the fake courier with offices (relay points)
  const category = await api<{ id: string; name: string }>(request, owner, 'POST', '/categories', { name: `Parfums ${tag}` });
  const product = (data: Json) => api<{ id: string; name: string; sku: string; price: number; variants?: { id: string; name: string; sku: string; price: number }[] }>(request, owner, 'POST', '/products', data);
  const perfume = await product({ name: `Parfum Ambre ${tag}`, sku: `IMX-AMB-${tag}`, price: 2500, costPrice: 1200, stock: 500, minStock: 5, categoryId: category.id });
  const dress = await product({
    name: `Robe Kabyle ${tag}`,
    sku: `IMX-ROB-${tag}`,
    price: 4500,
    variants: [
      { name: 'S', sku: `IMX-ROB-S-${tag}`, price: 4500, stock: 200, attributes: { Taille: 'S' } },
      { name: 'M', sku: `IMX-ROB-M-${tag}`, price: 4700, stock: 200, attributes: { Taille: 'M' } },
    ],
  });
  const service = await product({ name: `Retouche couture ${tag}`, sku: `IMX-SRV-${tag}`, price: 1500, trackStock: false });
  const full = await api<{ variants: Variant[] }>(request, owner, 'GET', `/products/${dress.id}`);
  const communes = async (w: number) => ((await (await request.get(`${API}/geo/wilayas/${w}/communes`)).json()) as { data: { id: number; nameFr: string }[] }).data;
  const c16 = await communes(16);
  const desks = await until(
    () => api<{ id: string; name: string; address: string | null; communeId: number }[]>(request, owner, 'GET', '/delivery/stopdesks?wilayaId=16'),
    (l) => l.length > 0,
    { timeoutMs: 120_000, everyMs: 2000 },
  );
  expect(desks.length, 'offices of the fake courier in wilaya 16').toBeGreaterThan(0);
  const office16 = desks[0]!;
  return {
    owner,
    tag,
    perfume: { id: perfume.id, name: perfume.name, sku: perfume.sku, price: 2500 },
    dress: { id: dress.id, name: dress.name, sku: dress.sku, price: 4500, variants: full.variants.map((v) => ({ id: v.id, name: v.name, sku: v.sku, price: v.price })) },
    service: { id: service.id, name: service.name, sku: service.sku, price: 1500 },
    category,
    commune16: c16.find((c) => c.id === office16.communeId) ?? c16[0]!,
    commune31: (await communes(31))[0]!,
    office16,
  };
}

/* ------------------------------------------------------------------ orders ---- */
export type OrderView = {
  id: string;
  number: string;
  status: string;
  source: { source: string; importFileName?: string; importedAt?: string };
  version: number;
  subtotal: number;
  discount: number;
  deliveryFee: number;
  total: number;
  amountPaid: number;
  orderedAt: string;
  notes: string | null;
  noDelivery?: boolean;
  importJobId?: string | null;
  client: { id: string; name: string; phone: string };
  address: { wilayaId: number; wilayaName: string; communeId: number | null; communeText: string | null; address: string | null; isStopdesk: boolean; stopdeskId: string | null; stopdeskName?: string | null } | null;
  items: { product: { id: string; sku: string } | null; variantId: string | null; productName: string; variantName: string | null; quantity: number; unitPrice: number; total?: number }[];
} & Json;
export const getOrder = (request: APIRequestContext, a: Account, id: string) => api<OrderView>(request, a, 'GET', `/orders/${id}`);
export const newOrder = async (request: APIRequestContext, a: Account, data: Json) => {
  const o = await api<{ id: string }>(request, a, 'POST', '/orders', { paymentMethod: 'cash', status: 'new', ...data }, { 'Idempotency-Key': randomUUID() });
  return getOrder(request, a, o.id);
};
export const phone = uniquePhone;
/** One line of facts about an order, the same words for the original and its imported copy. */
export const facts = (o: OrderView) => ({
  client: o.client?.name ?? (o.clientName as string),
  phone: o.client?.phone ?? (o.clientPhone as string),
  wilaya: o.address?.wilayaName ?? '',
  commune: o.address ? String(o.address.communeId ?? o.address.communeText ?? '') : '',
  address: o.address?.address ?? '',
  delivery: !o.address ? 'none (service)' : o.address.isStopdesk ? 'office' : 'home',
  office: o.address?.isStopdesk ? (o.address.stopdeskName ?? o.address.stopdeskId ?? '(no office chosen)') : '',
  fee: o.deliveryFee,
  items: o.items.map((i) => `${i.productName}${i.variantName ? ` · ${i.variantName}` : ''} × ${i.quantity} × ${i.unitPrice}`).join(' ; '),
  subtotal: o.subtotal,
  total: o.total,
  status: o.status,
  orderedAt: o.orderedAt.slice(0, 16),
});
export type Facts = ReturnType<typeof facts>;
/** Field-by-field differences between what went out and what came back (« field: out → back »). */
export const diff = (out: Facts, back: Facts, ignore: (keyof Facts)[] = []): string[] =>
  (Object.keys(out) as (keyof Facts)[]).filter((k) => !ignore.includes(k) && String(out[k]) !== String(back[k])).map((k) => `${k}: « ${out[k]} » → « ${back[k]} »`);

/* ------------------------------------------------------------------ files ---- */
export type Table = { headers: string[]; rows: Record<string, string>[]; raw: string[][] };
/** RFC 4180 CSV (`,` or `;`), quotes, CRLF, BOM. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const first = src.split(/\r?\n/)[0] ?? '';
  const sep = first.split(';').length > first.split(',').length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}
export function readTable(body: Buffer, format: 'csv' | 'xlsx'): Table {
  const raw = (format === 'xlsx' ? xlsx.readXlsx(body) : parseCsv(body.toString('utf8'))).filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
  const headers = (raw[0] ?? []).map((h) => String(h ?? '').trim());
  return { headers, raw, rows: raw.slice(1).map((r) => Object.fromEntries(headers.map((h, i) => [h, String(r[i] ?? '').trim()]))) };
}
const csvCell = (v: string | number) => (/[",;\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
/** A hand-made file as a merchant would save it from a spreadsheet. */
export function makeFile(name: string, headers: string[], rows: (string | number)[][], format: 'csv' | 'xlsx' = 'csv') {
  if (format === 'xlsx') return { name: `${name}.xlsx`, mimeType: XLSX_MIME, buffer: xlsx.writeXlsx('Feuille1', [headers, ...rows]) };
  return { name: `${name}.csv`, mimeType: 'text/csv', buffer: Buffer.from([headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n', 'utf8') };
}
export type UploadFile = { name: string; mimeType: string; buffer: Buffer };

/* ------------------------------------------------------------------ jobs: export / import ---- */
type JobDto<R = unknown> = { id: string; status: string; resultUrl: string | null; result: R | null; error: { code: string; message: string } | null };
export async function waitJob<R = unknown>(request: APIRequestContext, a: Account, jobId: string, done: (j: JobDto<R>) => boolean = (j) => ['done', 'partial', 'failed', 'cancelled'].includes(j.status), timeoutMs = 90_000): Promise<JobDto<R>> {
  return until(() => api<JobDto<R>>(request, a, 'GET', `/jobs/${jobId}`), done, { timeoutMs, everyMs: 700 });
}
/** Downloads the file of a finished export job. */
export async function exportFile(request: APIRequestContext, a: Account, jobId: string, format: 'csv' | 'xlsx'): Promise<{ body: Buffer; table: Table; url: string }> {
  const job = await waitJob(request, a, jobId);
  expect(job.status, `export job: ${JSON.stringify(job.error)}`).toBe('done');
  expect(job.resultUrl, 'export file link').toBeTruthy();
  const url = job.resultUrl!.startsWith('http') ? job.resultUrl! : `${API.replace('/api/v1', '')}${job.resultUrl}`;
  const res = await request.get(url);
  expect(res.status(), `download ${url}`).toBe(200);
  const body = await res.body();
  return { body, table: readTable(body, format), url };
}
/** `GET /<kind>/export?…` → the downloaded file. */
export async function exportOf(request: APIRequestContext, a: Account, path: string, format: 'csv' | 'xlsx') {
  const { jobId } = await api<{ jobId: string }>(request, a, 'GET', `${path}${path.includes('?') ? '&' : '?'}format=${format}`);
  return exportFile(request, a, jobId, format);
}

export type OrderRow = {
  row: number;
  ok: boolean;
  noDelivery?: boolean;
  total: number | null;
  client: string | null;
  values: { clientName: string | null; phone: string | null; wilayaId: number | null; wilaya: string | null; commune: string | null; communeId: number | null; address: string | null; orderedAt?: string | null; items: { sku: string; quantity: number; productId: string | null; variantId: string | null }[] };
  errors: { field: string | null; code: string; params?: Record<string, string | number> }[];
  warnings?: { field: string | null; code: string; params?: Record<string, string | number> }[];
};
export type OrderPreview = { stage: 'mapping' | 'preview' | 'committed'; headers: string[]; mapping: Record<string, string | null>; missingColumns: string[]; totals: { rows: number; valid: number; invalid: number; newClients: number; units: number }; rows: OrderRow[]; report?: { created: number; skipped: number; failed: { row: number; code: string }[]; orderIds: string[] } };

async function upload(request: APIRequestContext, a: Account, path: string, file: UploadFile): Promise<{ status: number; jobId?: string; error?: { code: string; message: string } }> {
  await freshToken(request, a);
  const res = await request.post(`${API}${path}`, { headers: authHeaders(a), multipart: { file: { name: file.name, mimeType: file.mimeType, buffer: file.buffer } } });
  const body = (await res.json().catch(() => ({}))) as { data?: { jobId: string }; error?: { code: string; message: string } };
  return { status: res.status(), jobId: body.data?.jobId, error: body.error };
}
export const uploadOrders = (request: APIRequestContext, a: Account, file: UploadFile) => upload(request, a, '/orders/import', file);
export const uploadProducts = (request: APIRequestContext, a: Account, file: UploadFile) => upload(request, a, '/products/import', file);

/** Upload + analysis of an orders file through the API: the preview (or the mapping stage / the job error). */
export async function previewOrders(request: APIRequestContext, a: Account, file: UploadFile): Promise<{ jobId: string; job: JobDto<OrderPreview>; preview: OrderPreview | null }> {
  const up = await uploadOrders(request, a, file);
  expect(up.status, `POST /orders/import: ${JSON.stringify(up.error)}`).toBe(202);
  const job = await waitJob<OrderPreview>(request, a, up.jobId!);
  return { jobId: up.jobId!, job, preview: job.result };
}
/** Commit of a previewed orders import; waits for the report. */
export async function commitOrders(request: APIRequestContext, a: Account, jobId: string): Promise<{ status: string; report: NonNullable<OrderPreview['report']> | null; error: string | null }> {
  const r = await tryApi(request, a, 'POST', `/orders/import/${jobId}/commit`, {}, { 'Idempotency-Key': randomUUID() });
  if (r.status >= 300) return { status: `refused ${r.status} ${r.error?.code ?? ''}`, report: null, error: r.error?.code ?? null };
  const job = await waitJob<OrderPreview>(request, a, jobId, (j) => ['partial', 'failed', 'cancelled'].includes(j.status) || (j.status === 'done' && j.result?.stage === 'committed'));
  return { status: job.status, report: job.result?.report ?? null, error: job.error?.code ?? null };
}
/** The errors of a preview row: the sentence of the import screen for a field error (« Adresse invalide ») + the code. */
const FIELD_FR: Record<string, string> = { clientName: 'Nom client', phone: 'Téléphone', wilaya: 'Wilaya', commune: 'Commune', address: 'Adresse', items: 'Articles', note: 'Note', orderedAt: 'Date de commande' };
export const rowCodes = (r: OrderRow) =>
  r.errors
    .map((e) => `${e.code === 'VALIDATION_ERROR' && e.field && e.field !== 'orderedAt' ? `${FIELD_FR[e.field] ?? e.field} invalide — ` : ''}${e.field ?? '-'}:${e.code}${e.params?.rule ? `(${e.params.rule})` : e.params?.sku ? `(${e.params.sku})` : ''}`)
    .join(' + ') || 'accepted';

export type ProductRow = { row: number; ok: boolean; action?: string; values: Record<string, unknown>; errors: { field: string | null; code: string; params?: Record<string, string | number> }[] };
export type ProductPreview = { stage: string; headers: string[]; mapping: Record<string, string | null>; totals: Record<string, number>; rows: ProductRow[]; report?: Record<string, unknown> };
export async function previewProducts(request: APIRequestContext, a: Account, file: UploadFile, o: { updateExisting?: boolean } = {}): Promise<{ jobId: string; job: JobDto<ProductPreview>; preview: ProductPreview | null }> {
  const up = await uploadProducts(request, a, file);
  expect(up.status, `POST /products/import: ${JSON.stringify(up.error)}`).toBe(202);
  let job = await waitJob<ProductPreview>(request, a, up.jobId!);
  if (o.updateExisting && job.result) {
    // the « Mettre à jour les produits existants » box of the mapping dialog
    const mapping = Object.fromEntries(Object.entries(job.result.mapping).filter(([, h]) => !!h));
    await api(request, a, 'POST', '/products/import/mapping', { jobId: up.jobId!, mapping, updateExisting: true });
    await new Promise((r) => setTimeout(r, 400));
    job = await waitJob<ProductPreview>(request, a, up.jobId!);
  }
  return { jobId: up.jobId!, job, preview: job.result };
}
export async function commitProducts(request: APIRequestContext, a: Account, jobId: string): Promise<{ status: string; report: Record<string, unknown> | null; error: string | null }> {
  const r = await tryApi(request, a, 'POST', `/products/import/${jobId}/commit`, {}, { 'Idempotency-Key': randomUUID() });
  if (r.status >= 300) return { status: `refused ${r.status} ${r.error?.code ?? ''}`, report: null, error: r.error?.code ?? null };
  const job = await waitJob<ProductPreview>(request, a, jobId, (j) => ['partial', 'failed', 'cancelled'].includes(j.status) || (j.status === 'done' && j.result?.stage === 'committed'));
  return { status: job.status, report: job.result?.report ?? null, error: job.error?.code ?? null };
}

/* ------------------------------------------------------------------ screens ---- */
/** Opens a screen and waits for its ready element (the first hit of a route is slow on the shared machine). */
export async function openScreen(page: Page, url: string, ready: () => ReturnType<Page['locator']>) {
  await expect(async () => {
    await page.goto(url);
    await expect(ready()).toBeVisible({ timeout: 30_000 });
  }).toPass({ timeout: 120_000 });
}
/** /fr/orders/import: drop a file and wait for the preview (the mapping step is saved as proposed when it opens). */
export async function importOrdersOnScreen(page: Page, file: UploadFile): Promise<'preview' | 'mapping' | 'error'> {
  await openScreen(page, '/fr/orders/import', () => page.getByTestId('order-import-dropzone'));
  await page.getByTestId('order-import-file').setInputFiles(file);
  const tiles = page.getByTestId('order-import-tiles');
  const mapping = page.getByTestId('order-import-mapping');
  const error = page.getByTestId('order-import-error');
  await expect(tiles.or(mapping).or(error).first()).toBeVisible({ timeout: 90_000 });
  if (await error.isVisible()) return 'error';
  return (await mapping.isVisible()) ? 'mapping' : 'preview';
}
/** The rows of the visible tab of the orders import preview: « line → client | wilaya | articles | error ». */
export async function previewRowsOnScreen(page: Page): Promise<Record<number, string>> {
  const out: Record<number, string> = {};
  const table = page.getByTestId('order-import-rows');
  if (!(await table.isVisible().catch(() => false))) return out;
  for (const tr of await table.locator('tbody tr').all()) {
    const n = Number(await tr.getAttribute('data-row-number'));
    out[n] = (await tr.locator('td').last().innerText()).replace(/\s+/g, ' ').trim();
  }
  return out;
}
export const jobIdOf = (page: Page) => new URL(page.url()).searchParams.get('job');
