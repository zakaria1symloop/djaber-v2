// Workflow test — Part B5 « Import / export round trips: products and orders (home, office, service) » and the known
// client point row 80 (« Excel import refuses orders delivered to an office », 00-known-points §1.2 / §4.2).
// One shared shop (fee grid: Alger 600 home / 350 office · Oran 800 / 500, home free from 10 000 DA · Blida 700 / 400 ·
// Naâma not served; a fake courier with offices; a simple product, a product with variants, a service).
// The cases are NOT chained (no `serial` mode): several of them are expected to fail while the row-80 bug is there, and a
// serial file would skip everything after the first failure. Each case creates its own orders / products.
import { randomUUID } from 'node:crypto';
import { test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import type { Account } from '../e2e/support/m1';
import { shopOwner } from '../e2e/support/m5-orders';
import { inviteMember } from '../e2e/support/m9';
import { expect, mainText, until, userPage, wfCase, type Recorder } from './support/kit';
import {
  api,
  buildShop,
  cached,
  commitOrders,
  commitProducts,
  diff,
  exportFile,
  exportOf,
  facts,
  FEES,
  getOrder,
  importOrdersOnScreen,
  jobIdOf,
  makeFile,
  newOrder,
  openScreen,
  phone,
  previewOrders,
  previewProducts,
  previewRowsOnScreen,
  rowCodes,
  tryApi,
  uploadOrders,
  uploadProducts,
  waitJob,
  type OrderPreview,
  type OrderRow,
  type OrderView,
  type ProductPreview,
  type Shop,
  type Table,
  type UploadFile,
} from './support/import-export';

const HOME_ADDRESS = 'Cité 500 logements, bât. 12, n° 4';
const ORDER_HEADERS = ['Client', 'Téléphone', 'Wilaya', 'Commune', 'Adresse', 'Articles'];
const ADDRESS_COL = 'Adresse / bureau';
const SPEC_ROUND_TRIP = 'docs/specs/06-api.md §7 (« Orders exported here … are accepted back by the order import »), 04-business-rules.md §21 « Import orders », §4 (delivery fee)';
const POINT_80 = 'row 80 · PV-03 D3 (00-known-points §1.2, §4.2)';

test.describe('Import / export', () => {
  let shop: Shop;
  let a: Account;
  test.beforeAll(async ({ request }) => {
    shop = await cached(request, 'shop', () => buildShop(request));
    a = shop.owner;
  });

  /** A short unique word put in the client / product names of one case, so the lists can be filtered on it. */
  const mark = () => `${shop.tag}${randomUUID().slice(0, 4).toUpperCase()}`;
  const seedHome = (request: APIRequestContext, name: string, extra: Record<string, unknown> = {}) =>
    newOrder(request, a, { client: { name, phone: phone() }, items: [{ productId: shop.perfume.id, quantity: 1 }], delivery: { wilayaId: 16, communeId: shop.commune16.id, isStopdesk: false, address: HOME_ADDRESS }, ...extra });
  const seedOffice = (request: APIRequestContext, name: string, withOffice: boolean) =>
    newOrder(request, a, { client: { name, phone: phone() }, items: [{ productId: shop.perfume.id, quantity: 1 }], delivery: { wilayaId: 16, communeId: shop.commune16.id, isStopdesk: true, ...(withOffice ? { stopdeskId: shop.office16.id } : {}) } });
  const seedService = (request: APIRequestContext, name: string) => newOrder(request, a, { client: { name, phone: phone() }, items: [{ productId: shop.service.id, quantity: 1 }] });
  const jobPreview = async (request: APIRequestContext, jobId: string) => (await api<{ status: string; result: OrderPreview | null; error: { code: string; message: string } | null }>(request, a, 'GET', `/jobs/${jobId}`));
  const ordersOf = async (request: APIRequestContext, ids: string[]) => {
    const out = new Map<string, OrderView>();
    for (const id of ids) {
      const o = await getOrder(request, a, id);
      out.set(o.client.name, o);
    }
    return out;
  };
  const rowOf = (p: OrderPreview | null, name: string): OrderRow | undefined => p?.rows.find((r) => r.values.clientName === name);
  const delivery = (o: OrderView) => (!o.address ? 'no delivery' : o.address.isStopdesk ? 'OFFICE' : 'HOME');
  const short = (o: OrderView) => `${o.number}: ${delivery(o)}, fee ${o.deliveryFee} DA, total ${o.total} DA${o.address ? `, address « ${o.address.isStopdesk ? (o.address.stopdeskName ?? '(no office)') : (o.address.address ?? '')} »` : ''}`;

  /** Drops a file on « Importer des commandes », reads the preview (screen messages + the job) and takes a screenshot. */
  async function screenImport(page: Page, request: APIRequestContext, file: UploadFile, rec: Recorder, label = 'import-preview') {
    let state = await importOrdersOnScreen(page, file);
    if (state === 'mapping') {
      rec.seen(`mapping step shown: ${(await page.getByTestId('order-import-mapping').innerText()).replace(/\s+/g, ' ').slice(0, 240)}`);
      const save = page.getByTestId('order-import-mapping-save');
      if (await save.isEnabled()) {
        await save.click();
        await expect(page.getByTestId('order-import-tiles').or(page.getByTestId('order-import-mapping')).first()).toBeVisible({ timeout: 90_000 });
        await page.waitForTimeout(1500);
        if (await page.getByTestId('order-import-tiles').isVisible()) state = 'preview';
      }
    }
    const jobId = jobIdOf(page);
    const job = jobId ? await jobPreview(request, jobId) : null;
    const messages = state === 'preview' ? await previewRowsOnScreen(page) : {};
    const errorText = state === 'error' ? (await page.getByTestId('order-import-error').innerText()).trim() : null;
    await rec.shot(page, label, { fullPage: true });
    return { state, jobId, preview: job?.result ?? null, messages, errorText };
  }
  /** « Importer n commandes » on the screen, then the report of the job. */
  async function screenCommit(page: Page, request: APIRequestContext, jobId: string, rec: Recorder) {
    await page.getByTestId('order-import-commit').click();
    await expect(page.getByTestId('order-import-done')).toBeVisible({ timeout: 120_000 });
    await rec.shot(page, 'import-done');
    const job = await until(() => jobPreview(request, jobId), (j) => j.result?.stage === 'committed', { timeoutMs: 60_000 });
    return job.result!.report!;
  }
  const outcome = (row: OrderRow | undefined, message: string | undefined) => (!row ? 'row not read' : row.ok ? 'accepted' : `refused « ${message ?? rowCodes(row)} »`);

  // =====================================================================================================================
  // Known client point — row 80 « Excel import refuses orders delivered to an office »
  // =====================================================================================================================

  wfCase(
    {
      id: 'IMX-001', area: 'import-export', kind: 'bug', point: POINT_80,
      title: 'Row 80 (a) — our own Excel export of 4 orders (home, office with an office chosen, office without one, service) dropped back on « Importer des commandes »: which rows are accepted',
      factors: { object: 'orders', format: 'xlsx', direction: 'export then import of the same file, on the screens', content: 'home + office (office chosen) + office (no office chosen) + service', outcome: 'rows accepted / refused in the preview' },
      steps: ['Create 4 orders: home delivery, office delivery with an office chosen, office delivery without an office, a service without delivery', 'Orders list filtered on them › Exporter › XLSX', 'Orders › Importer: drop that same file', 'Read the preview: valid rows, rows in error and their message'],
      expected: 'The 4 rows of our own export are accepted (0 row in error, button « Importer 4 commandes »). No office row is refused for its address: an office order needs no home address.',
      spec: `${SPEC_ROUND_TRIP}; client point row 80`,
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const names = { home: `Amina Domicile ${m}`, office: `Karim Bureau ${m}`, officeFree: `Nadia Bureau Libre ${m}`, service: `Lina Service ${m}` };
      const home = await seedHome(request, names.home);
      await seedOffice(request, names.office, true);
      await seedOffice(request, names.officeFree, false);
      await seedService(request, names.service);
      const page = await userPage(browser, a);
      await openScreen(page, `/fr/orders?q=${m}`, () => page.locator(`tr[data-row="${home.id}"]`));
      await expect(page.locator('tr[data-row]')).toHaveCount(4);
      await page.getByRole('button', { name: 'Exporter' }).first().click();
      await expect(page.getByTestId('export-dialog')).toBeVisible();
      await rec.shot(page, 'export-dialog');
      const started = page.waitForResponse((r) => r.url().includes('/orders/export') && r.request().method() === 'GET');
      await page.getByTestId('export-submit').click();
      const { data } = (await (await started).json()) as { data: { jobId: string } };
      const toast = await page.getByText(/Export terminé/).first().waitFor({ timeout: 60_000 }).then(() => true, () => false);
      const file = await exportFile(request, a, data.jobId, 'xlsx');
      rec.seen(`export: toast « Export terminé » ${toast ? 'shown' : 'NOT seen'}; ${file.table.rows.length} rows; column « ${ADDRESS_COL} »: ${file.table.rows.map((r) => `${r['Client']!.replace(` ${m}`, '')} = « ${r[ADDRESS_COL]} »`).join(' · ')}`);

      const s = await screenImport(page, request, { name: `commandes-${m}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: file.body }, rec);
      const p = s.preview;
      rec.seen(`import preview (${s.state}): ${p?.totals.valid ?? 0} valid, ${p?.totals.invalid ?? 0} in error — tiles: ${(await page.getByTestId('order-import-tiles').innerText().catch(() => '')).replace(/\s+/g, ' ')}`);
      const lines = Object.entries(names).map(([kind, name]) => {
        const r = rowOf(p, name);
        return { kind, ok: !!r?.ok, text: `${kind}: ${outcome(r, r ? s.messages[r.row] : undefined)}` };
      });
      for (const l of lines) rec.seen(l.text);
      const commit = page.getByTestId('order-import-commit');
      rec.seen(`button: « ${(await commit.innerText().catch(() => '')).trim()} »`);

      expect(s.state, 'the file of our own export reaches the preview').toBe('preview');
      expect(lines.filter((l) => !l.ok).map((l) => l.text), 'rows of our own export refused by the import').toEqual([]);
      await expect(commit).toHaveText('Importer 4 commandes');
    },
  );

  wfCase(
    {
      id: 'IMX-002', area: 'import-export', kind: 'bug', point: POINT_80,
      title: 'Row 80 (a) — round trip of the Excel export: what each re-imported order really contains (delivery type, fee, address, items, totals)',
      factors: { object: 'orders', format: 'xlsx', direction: 'round trip (export → import unchanged → commit)', content: 'home + office (office chosen) + office (no office chosen) + service', outcome: 'created orders compared field by field with the originals' },
      steps: ['Create the 4 orders (home 600 DA, office 350 DA with an office, office 350 DA without office, service)', 'Export them in XLSX', 'Import that same file and confirm the import', 'Compare each created order with its original: client, phone, wilaya, commune, address, delivery type, office, fee, items, totals, date', 'Open the imported orders list and the page of the re-imported office order'],
      expected: 'One order is created per exported row. Home row ⇒ home order, fee 600 DA. Office rows ⇒ OFFICE orders with the office fee 350 DA (no home address required). Service row ⇒ order without delivery, fee 0. Client, phone, wilaya, commune, items, totals and date are those of the original.',
      spec: `${SPEC_ROUND_TRIP}; client point row 80`,
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const names = { home: `Amina Domicile ${m}`, office: `Karim Bureau ${m}`, officeFree: `Nadia Bureau Libre ${m}`, service: `Lina Service ${m}` };
      const originals = {
        home: await seedHome(request, names.home, { items: [{ productId: shop.perfume.id, quantity: 2 }, { productId: shop.dress.id, variantId: shop.dress.variants[0]!.id, quantity: 1 }] }),
        office: await seedOffice(request, names.office, true),
        officeFree: await seedOffice(request, names.officeFree, false),
        service: await seedService(request, names.service),
      };
      const file = await exportOf(request, a, `/orders/export?scope=filter&q=${m}`, 'xlsx');
      const { jobId, preview } = await previewOrders(request, a, { name: `commandes-${m}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: file.body });
      const done = preview?.totals.valid ? await commitOrders(request, a, jobId) : null;
      const created = await ordersOf(request, done?.report?.orderIds ?? []);
      rec.seen(`import: ${preview?.totals.valid} valid / ${preview?.totals.invalid} in error; report: ${done?.report?.created ?? 0} created, ${done?.report?.skipped ?? 0} ignored, ${done?.report?.failed.length ?? 0} refused at import`);
      const want = { home: { type: 'HOME', fee: FEES[16].home }, office: { type: 'OFFICE', fee: FEES[16].office }, officeFree: { type: 'OFFICE', fee: FEES[16].office }, service: { type: 'no delivery', fee: 0 } } as const;
      const problems: string[] = [];
      for (const kind of Object.keys(names) as (keyof typeof names)[]) {
        const out = originals[kind];
        const back = created.get(names[kind]);
        const row = rowOf(preview, names[kind]);
        if (!back) {
          rec.seen(`${kind} — went out: ${short(out)} · came back: NOTHING (${outcome(row, undefined)})`);
          problems.push(`${kind}: no order created (${row ? rowCodes(row) : 'row not read'})`);
          continue;
        }
        const d = diff(facts(out), facts(back));
        rec.seen(`${kind} — went out: ${short(out)} · came back: ${short(back)} · differences: ${d.length ? d.join(' ; ') : 'none'}`);
        if (delivery(back) !== want[kind].type) problems.push(`${kind}: created as ${delivery(back)} (expected ${want[kind].type})`);
        if (back.deliveryFee !== want[kind].fee) problems.push(`${kind}: fee ${back.deliveryFee} DA (expected ${want[kind].fee})`);
        for (const line of d.filter((x) => /^(client|phone|wilaya|commune|items|subtotal|total|orderedAt):/.test(x))) problems.push(`${kind}: ${line}`);
      }
      const page = await userPage(browser, a);
      if (created.size) {
        await openScreen(page, `/fr/orders?importJobId=${jobId}`, () => page.locator('tr[data-row]').first());
        await rec.shot(page, 'imported-orders-list');
      }
      const officeBack = created.get(names.office);
      if (officeBack) {
        await openScreen(page, `/fr/orders/${officeBack.id}`, () => page.getByTestId('client-block'));
        rec.seen(`order page of the re-imported office order: ${(await page.getByTestId('client-block').innerText()).replace(/\s+/g, ' ').slice(0, 300)}`);
        await rec.shot(page, 'office-order-after-import');
      }
      expect(problems, 'differences between the exported orders and the re-imported ones').toEqual([]);
      if (officeBack) await expect(page.getByTestId('client-block')).not.toContainText('À DOMICILE');
    },
  );

  wfCase(
    {
      id: 'IMX-003', area: 'import-export', kind: 'bug', point: POINT_80,
      title: 'Row 80 (b) — what the export writes in « Adresse / bureau » for an office order whose office is chosen (XLSX and CSV)',
      factors: { object: 'orders', format: 'xlsx + csv', direction: 'export', content: 'office order with an office chosen + a home order', outcome: 'address / office column' },
      steps: ['Create an office order with an office of the courier chosen, and a home order', 'Export both in XLSX and in CSV', 'Read the column « Adresse / bureau » of each row', 'Open the page of the office order'],
      expected: 'Office row: « Bureau <name of the office> » in both files (not « Bureau » alone); home row: the street address. The order page shows the same office name.',
      spec: 'docs/specs/06-api.md §7 (« a stop-desk address is « Bureau <relay point name> » »); client point row 80 / §4.2 (CMD-1049 exported « Office » with no office name)',
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const office = await seedOffice(request, `Karim Bureau ${m}`, true);
      await seedHome(request, `Amina Domicile ${m}`);
      const cells: Record<string, string> = {};
      for (const format of ['xlsx', 'csv'] as const) {
        const t = (await exportOf(request, a, `/orders/export?scope=filter&q=${m}`, format)).table;
        for (const r of t.rows) cells[`${format} ${r['Client']!.startsWith('Karim') ? 'office' : 'home'}`] = r[ADDRESS_COL] ?? '(no such column)';
        rec.seen(`${format}: office row « ${cells[`${format} office`]} » · home row « ${cells[`${format} home`]} » (wilaya « ${t.rows[0]!['Wilaya']} », commune « ${t.rows[0]!['Commune']} », fee column « Livraison » ${t.rows.map((r) => r['Livraison']).join(' / ')})`);
      }
      const page = await userPage(browser, a);
      await openScreen(page, `/fr/orders/${office.id}`, () => page.getByTestId('client-block'));
      rec.seen(`order page: ${(await page.getByTestId('client-block').innerText()).replace(/\s+/g, ' ').slice(0, 260)}`);
      await rec.shot(page, 'office-order-page');
      const want = `Bureau ${shop.office16.name}${shop.office16.address ? ` — ${shop.office16.address}` : ''}`;
      expect(cells['xlsx office']).toBe(want);
      expect(cells['csv office']).toBe(want);
      expect(cells['xlsx home']).toBe(HOME_ADDRESS);
      expect(cells['csv home']).toBe(HOME_ADDRESS);
      await expect(page.getByTestId('client-block')).toContainText(shop.office16.name);
    },
  );

  wfCase(
    {
      id: 'IMX-004', area: 'import-export', kind: 'question', point: `${POINT_80} — question 4.2 « why did CMD-1049 export « Office » with no office name? »`,
      title: 'Row 80 (b) — an office order saved WITHOUT an office chosen: what the export writes and what the order page shows',
      factors: { object: 'orders', format: 'xlsx + csv', direction: 'export', content: 'office order, no office chosen (the wilaya and commune only)', outcome: 'address / office column' },
      steps: ['Create an office order with the wilaya and commune but no office chosen (the server accepts it)', 'Export it in XLSX and CSV', 'Read « Adresse / bureau »', 'Open the order page'],
      expected: 'No rule written for this case: the result is recorded to answer question 4.2.',
      spec: 'docs/audit/2026-12-20-workflow-test/00-known-points.md §4.2 (open question)',
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const made = await tryApi<{ id: string }>(request, a, 'POST', '/orders', { client: { name: `Nadia Bureau Libre ${m}`, phone: phone() }, items: [{ productId: shop.perfume.id, quantity: 1 }], delivery: { wilayaId: 16, communeId: shop.commune16.id, isStopdesk: true }, paymentMethod: 'cash', status: 'new' }, { 'Idempotency-Key': randomUUID() });
      rec.seen(`creating an office order without an office: HTTP ${made.status}${made.error ? ` ${made.error.code}` : ' (accepted)'}`);
      if (made.status >= 300) return;
      const o = await getOrder(request, a, made.data.id);
      rec.seen(`order ${o.number}: ${short(o)}`);
      for (const format of ['xlsx', 'csv'] as const) {
        const t = (await exportOf(request, a, `/orders/export?scope=filter&q=${m}`, format)).table;
        rec.seen(`${format}: « ${ADDRESS_COL} » = « ${t.rows[0]?.[ADDRESS_COL]} » (wilaya « ${t.rows[0]?.['Wilaya']} », commune « ${t.rows[0]?.['Commune']} »)`);
      }
      const page = await userPage(browser, a);
      await openScreen(page, `/fr/orders/${o.id}`, () => page.getByTestId('client-block'));
      rec.seen(`order page: ${(await page.getByTestId('client-block').innerText()).replace(/\s+/g, ' ').slice(0, 260)}`);
      rec.note('The export writes the word « Bureau » (« Office » for a member whose language is English) followed by the office name; with no office saved on the order nothing follows the word. That is what CMD-1049 shows: an office order saved without an office (for example taken by the AI with the commune only).');
      await rec.shot(page, 'office-order-without-office');
    },
  );

  /** Row 80 (c): a hand-made file with office rows, through the screens. `want` = what the client's point asks for each row. */
  async function officeFileCase(ctx: { browser: Browser; request: APIRequestContext; rec: Recorder }, file: UploadFile, rows: { name: string; label: string; want: 'OFFICE' | 'HOME' }[]) {
    const { browser, request, rec } = ctx;
    const page = await userPage(browser, a);
    const s = await screenImport(page, request, file, rec);
    rec.seen(`preview (${s.state}): ${s.preview?.totals.valid ?? 0} valid, ${s.preview?.totals.invalid ?? 0} in error${s.errorText ? ` — ${s.errorText}` : ''}`);
    let created = new Map<string, OrderView>();
    if (s.state === 'preview' && s.preview?.totals.valid && s.jobId) {
      const report = await screenCommit(page, request, s.jobId, rec);
      rec.seen(`report: ${report.created} created, ${report.skipped} ignored, ${report.failed.length} refused at import`);
      created = await ordersOf(request, report.orderIds);
    }
    const problems: string[] = [];
    for (const r of rows) {
      const row = rowOf(s.preview, r.name);
      const o = created.get(r.name);
      rec.seen(`${r.label}: ${outcome(row, row ? s.messages[row.row] : undefined)}${o ? ` → created ${short(o)}` : ' → no order'}`);
      const fee = r.want === 'OFFICE' ? FEES[16].office : FEES[16].home;
      if (!o) problems.push(`${r.label}: no order (${row ? (s.messages[row.row] ?? rowCodes(row)) : 'row not read'})`);
      else if (delivery(o) !== r.want || o.deliveryFee !== fee) problems.push(`${r.label}: created ${delivery(o)} with fee ${o.deliveryFee} DA (expected ${r.want}, ${fee} DA)`);
    }
    if (created.size && s.jobId) {
      await openScreen(page, `/fr/orders?importJobId=${s.jobId}`, () => page.locator('tr[data-row]').first());
      await rec.shot(page, 'imported-orders-list');
      const first = [...created.values()][0]!;
      await openScreen(page, `/fr/orders/${first.id}`, () => page.getByTestId('client-block'));
      rec.seen(`order page of ${first.number}: ${(await page.getByTestId('client-block').innerText()).replace(/\s+/g, ' ').slice(0, 220)}`);
      await rec.shot(page, 'order-page');
    }
    expect(problems, 'rows not created as the client expects').toEqual([]);
  }

  wfCase(
    {
      id: 'IMX-005', area: 'import-export', kind: 'bug', point: POINT_80,
      title: 'Row 80 (c) — hand-made file: the office written as a word in the address column (« bureau », « stop desk », « office », « مكتب »)',
      factors: { object: 'orders', format: 'csv', direction: 'import of a hand-made file, on the screens', content: 'office rows: the word bureau / Bureau / stop desk / Stopdesk / office / مكتب in « Adresse », wilaya Alger', outcome: 'rows accepted / refused, delivery type and fee of the created orders' },
      steps: ['Write a CSV of 6 orders for Alger whose « Adresse » cell is only the word a merchant uses for an office', 'Orders › Importer: drop the file', 'Read each row of the preview; import what is valid', 'Read the delivery type and the fee of each created order'],
      expected: 'Each of the 6 rows is recognised as an office delivery and creates an OFFICE order with the office fee of Alger (350 DA); no home address is asked.',
      spec: 'client point row 80 (00-known-points §1.2 « recognise an office row … create it as an office order with the office fee, and require no address »); fee: 04-business-rules.md §4',
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const words = ['bureau', 'Bureau', 'stop desk', 'Stopdesk', 'office', 'مكتب'];
      const rows = words.map((w, i) => ({ name: `Client Mot${i + 1} ${m}`, label: `« ${w} »`, want: 'OFFICE' as const, cells: [`Client Mot${i + 1} ${m}`, phone(), 'Alger', shop.commune16.nameFr, w, `${shop.perfume.sku}×1`] }));
      await officeFileCase({ browser, request, rec }, makeFile(`bureaux-mots-${m}`, ORDER_HEADERS, rows.map((r) => r.cells)), rows);
    },
  );

  wfCase(
    {
      id: 'IMX-006', area: 'import-export', kind: 'bug', point: POINT_80,
      title: 'Row 80 (c) — hand-made file: the office NAME written in the address column (« Bureau Yalidine Alger Centre », the exact name of the courier office…)',
      factors: { object: 'orders', format: 'csv', direction: 'import of a hand-made file, on the screens', content: 'office rows: an office name of 10 characters or more in « Adresse », wilaya Alger', outcome: 'delivery type and fee of the created orders' },
      steps: ['Write a CSV of 4 orders for Alger whose « Adresse » cell is an office name: « Bureau Yalidine Alger Centre », « Stop desk Bab Ezzouar », the name of an office of the connected courier, « Bureau » + that name (what our own export writes)', 'Orders › Importer: drop the file and import', 'Read the delivery type and the fee of each created order'],
      expected: 'Each row creates an OFFICE order with the office fee of Alger (350 DA). None becomes a home order billed 600 DA with the office name as its street address.',
      spec: 'client point row 80 (00-known-points §1.2); fee: 04-business-rules.md §4',
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const cells = ['Bureau Yalidine Alger Centre', 'Stop desk Bab Ezzouar', shop.office16.name.length >= 10 ? shop.office16.name : `Agence ${shop.office16.name}`, `Bureau ${shop.office16.name}`];
      const rows = cells.map((c, i) => ({ name: `Client Nom${i + 1} ${m}`, label: `« ${c} »`, want: 'OFFICE' as const, cells: [`Client Nom${i + 1} ${m}`, phone(), 'Alger', shop.commune16.nameFr, c, `${shop.perfume.sku}×1`] }));
      await officeFileCase({ browser, request, rec }, makeFile(`bureaux-noms-${m}`, ORDER_HEADERS, rows.map((r) => r.cells)), rows);
    },
  );

  wfCase(
    {
      id: 'IMX-007', area: 'import-export', kind: 'bug', point: POINT_80,
      title: 'Row 80 (c) — hand-made file with its own delivery-type column (« Type de livraison » = Bureau / Domicile, « Stop desk » = 1 / 0)',
      factors: { object: 'orders', format: 'csv', direction: 'import of a hand-made file, on the screens', content: 'a « Type de livraison » column and a « Stop desk » column; office rows with an empty address, one office row with a street address, one home row', outcome: 'rows accepted / refused, delivery type and fee' },
      steps: ['Write a CSV with the columns Client, Téléphone, Wilaya, Commune, Adresse, Type de livraison, Stop desk, Articles', 'Rows: « Bureau » (no address) · « Stop desk » (no address) · Stop desk = 1 (no address) · « Domicile » with an address · « Bureau » with a street address', 'Orders › Importer: drop the file, import what is valid', 'Read the delivery type and the fee of each created order'],
      expected: 'The 4 office rows create OFFICE orders with the office fee 350 DA (the empty address is not an error); the « Domicile » row creates a home order with the home fee 600 DA.',
      spec: 'client point row 80 (00-known-points §1.2 « recognise an office row (a column, or the word bureau / office / stop desk) »); fee: 04-business-rules.md §4',
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const def: { label: string; address: string; type: string; sd: string; want: 'OFFICE' | 'HOME' }[] = [
        { label: 'Type « Bureau », no address', address: '', type: 'Bureau', sd: '', want: 'OFFICE' },
        { label: 'Type « Stop desk », no address', address: '', type: 'Stop desk', sd: '', want: 'OFFICE' },
        { label: 'Stop desk = 1, no address', address: '', type: '', sd: '1', want: 'OFFICE' },
        { label: 'Type « Domicile », street address', address: HOME_ADDRESS, type: 'Domicile', sd: '0', want: 'HOME' },
        { label: 'Type « Bureau » + Stop desk = 1, street address', address: HOME_ADDRESS, type: 'Bureau', sd: '1', want: 'OFFICE' },
      ];
      const rows = def.map((d, i) => ({ name: `Client Col${i + 1} ${m}`, label: d.label, want: d.want, cells: [`Client Col${i + 1} ${m}`, phone(), '16', shop.commune16.nameFr, d.address, d.type, d.sd, `${shop.perfume.sku}×1`] }));
      await officeFileCase({ browser, request, rec }, makeFile(`bureaux-colonne-${m}`, ['Client', 'Téléphone', 'Wilaya', 'Commune', 'Adresse', 'Type de livraison', 'Stop desk', 'Articles'], rows.map((r) => r.cells)), rows);
    },
  );

  wfCase(
    {
      id: 'IMX-008', area: 'import-export', kind: 'workflow', point: POINT_80,
      title: 'Export in the « ZR Express » layout (it has a « Stop desk » column) imported back: home, office and service orders',
      factors: { object: 'orders', format: 'xlsx, ZR Express layout', direction: 'round trip (export → import unchanged)', content: 'home + office (office chosen) + service', outcome: 'rows accepted / refused, delivery type and fee' },
      steps: ['Create a home order, an office order and a service order', 'Export them with « Format transporteur ZR Express »', 'Orders › Importer: drop that same file, import what is valid', 'Compare the created orders with the originals'],
      expected: 'The 3 rows are accepted. Home ⇒ home order 600 DA; office (Stop desk = 1) ⇒ OFFICE order 350 DA; service ⇒ order without delivery.',
      spec: 'docs/specs/06-api.md §7 (« Orders exported here (standard or ZR Express layout, any language) are accepted back by the order import »)',
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const names = { home: `Amina Domicile ${m}`, office: `Karim Bureau ${m}`, service: `Lina Service ${m}` };
      await seedHome(request, names.home);
      await seedOffice(request, names.office, true);
      await seedService(request, names.service);
      const file = await exportOf(request, a, `/orders/export?scope=filter&q=${m}&courierFormat=zrexpress`, 'xlsx');
      rec.seen(`ZR Express file: columns ${file.table.headers.join(' | ')}`);
      for (const r of file.table.rows) rec.seen(`ZR row ${r['Client']!.replace(` ${m}`, '')}: Wilaya « ${r['Wilaya']} », Adresse « ${r['Adresse']} », Stop desk « ${r['Stop desk']} », Produit « ${r['Produit']} », Total ${r['Total']}`);
      const page = await userPage(browser, a);
      const s = await screenImport(page, request, { name: `zr-express-${m}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: file.body }, rec);
      let created = new Map<string, OrderView>();
      if (s.state === 'preview' && s.preview?.totals.valid && s.jobId) created = await ordersOf(request, (await screenCommit(page, request, s.jobId, rec)).orderIds);
      const want = { home: ['HOME', FEES[16].home], office: ['OFFICE', FEES[16].office], service: ['no delivery', 0] } as const;
      const problems: string[] = [];
      for (const kind of Object.keys(names) as (keyof typeof names)[]) {
        const row = rowOf(s.preview, names[kind]);
        const o = created.get(names[kind]);
        rec.seen(`${kind}: ${outcome(row, row ? s.messages[row.row] : undefined)}${o ? ` → created ${short(o)}` : ' → no order'}`);
        if (!o) problems.push(`${kind}: no order (${row ? (s.messages[row.row] ?? rowCodes(row)) : 'row not read'})`);
        else if (delivery(o) !== want[kind][0] || o.deliveryFee !== want[kind][1]) problems.push(`${kind}: created ${delivery(o)} with fee ${o.deliveryFee} DA (expected ${want[kind][0]}, ${want[kind][1]} DA)`);
      }
      expect(problems, 'rows of the ZR Express export not imported back as they went out').toEqual([]);
    },
  );

  wfCase(
    {
      id: 'IMX-009', area: 'import-export', kind: 'works', point: POINT_80,
      title: 'Row 80 (d) — fee applied to imported HOME rows against the fee grid (4 wilayas, the free-delivery threshold, wilaya written 4 ways)',
      factors: { object: 'orders', format: 'csv', direction: 'import of a hand-made file', content: 'home rows: Alger « 16 » · « Oran » under the threshold · « 31 » above the threshold (free from 10 000 DA) · « 09 - Blida » · « سطيف » (grid default)', outcome: 'fee of each created order vs the fee grid' },
      steps: ['Set the grid: Alger 600, Oran 800 (home free from 10 000 DA), Blida 700; Sétif keeps the default price', 'Import a CSV of 5 home orders, one per case', 'Read the fee of each created order and compare with the grid', 'Open the order page of the Alger order and of the free one'],
      expected: 'Each order carries the home price of its wilaya in the grid: Alger 600, Oran 800, Blida 700, Sétif the default home price; the Oran order of 14 100 DA is delivered free (0 DA).',
      spec: 'docs/specs/04-business-rules.md §4 (« deliveryFee = 0 if home delivery && threshold && (subtotal − discount) ≥ threshold else grid[wilaya][home|stopdesk] »); client point row 80 (d)',
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const grid = await api<{ wilayaId: number; nameFr: string; homePrice: number; stopdeskPrice: number; freeAbove: number | null }[]>(request, a, 'GET', '/delivery/fees');
      const rule = (w: number) => grid.find((g) => g.wilayaId === w)!;
      const def = [
        { label: 'Alger written « 16 », 2 500 DA', wilaya: '16', w: 16, items: `${shop.perfume.sku}×1`, subtotal: 2500 },
        { label: 'Oran written « Oran », 2 500 DA (under the threshold)', wilaya: 'Oran', w: 31, items: `${shop.perfume.sku}×1`, subtotal: 2500 },
        { label: 'Oran written « 31 », 14 100 DA (above the free threshold 10 000)', wilaya: '31', w: 31, items: `${shop.dress.variants[1]!.sku}×3`, subtotal: 14_100 },
        { label: 'Blida written « 09 - Blida », 5 000 DA', wilaya: '09 - Blida', w: 9, items: `${shop.perfume.sku}×2`, subtotal: 5000 },
        { label: 'Sétif written « سطيف » (default price of the grid), 2 500 DA', wilaya: 'سطيف', w: 19, items: `${shop.perfume.sku}×1`, subtotal: 2500 },
      ].map((d, i) => ({ ...d, name: `Client Frais${i + 1} ${m}` }));
      const file = makeFile(`frais-${m}`, ORDER_HEADERS, def.map((d) => [d.name, phone(), d.wilaya, '', HOME_ADDRESS, d.items]));
      const { jobId, preview } = await previewOrders(request, a, file);
      const done = preview?.totals.valid ? await commitOrders(request, a, jobId) : null;
      const created = await ordersOf(request, done?.report?.orderIds ?? []);
      rec.seen(`grid: ${[16, 31, 9, 19].map((w) => `${rule(w).nameFr} home ${rule(w).homePrice} / office ${rule(w).stopdeskPrice}${rule(w).freeAbove ? ` (home free from ${rule(w).freeAbove})` : ''}`).join(' · ')}`);
      const problems: string[] = [];
      for (const d of def) {
        const r = rule(d.w);
        const want = r.freeAbove && d.subtotal >= r.freeAbove ? 0 : r.homePrice;
        const o = created.get(d.name);
        const row = rowOf(preview, d.name);
        rec.seen(`${d.label}: ${o ? `${short(o)} — grid says ${want} DA; preview total ${row?.total} DA vs order total ${o.total} DA` : `no order (${row ? rowCodes(row) : 'row not read'})`}`);
        if (!o) problems.push(`${d.label}: no order`);
        else if (o.deliveryFee !== want || delivery(o) !== 'HOME') problems.push(`${d.label}: ${delivery(o)} fee ${o.deliveryFee} DA (grid: ${want} DA)`);
        if (o && row && row.total !== o.total) rec.note(`${d.label}: the preview data of the import computed a total of ${row.total} DA (grid price added without the free-delivery threshold; this total is not shown on the preview screen), the created order is ${o.total} DA.`);
      }
      const page = await userPage(browser, a);
      const alger = created.get(def[0]!.name);
      if (alger) {
        await openScreen(page, `/fr/orders/${alger.id}`, () => page.getByTestId('items-block'));
        rec.seen(`order page (Alger): ${(await page.getByTestId('items-block').innerText()).replace(/\s+/g, ' ').slice(-200)}`);
        await rec.shot(page, 'order-alger-fee');
      }
      const free = created.get(def[2]!.name);
      if (free) {
        await openScreen(page, `/fr/orders/${free.id}`, () => page.getByTestId('items-block'));
        await rec.shot(page, 'order-oran-free-delivery');
      }
      expect(problems, 'fees of the imported home orders that differ from the grid').toEqual([]);
      if (alger) expect(String(alger.feeExplanation ?? '')).toContain('DOMICILE');
    },
  );

  // =====================================================================================================================
  // Orders — hand-made files
  // =====================================================================================================================

  wfCase(
    {
      id: 'IMX-010', area: 'import-export', kind: 'workflow',
      title: 'Hand-made Excel file of valid orders through the screens: several items, a variant, a known client, a service, a note and a date — what the created orders contain',
      factors: { object: 'orders', format: 'xlsx', direction: 'import of a hand-made file, on the screens', content: 'home order with 2 products (one variant by SKU) + home order of a known client with the variant by name + service without delivery', outcome: 'rows created, order contents, source, stock reserved, import filter in the orders list' },
      steps: ['Write an XLSX of 3 orders: (1) new client, Alger, 2 perfumes + 1 dress S, note, date 18/12/2026 10:30; (2) a client who already has an order, Oran, 1 dress M written by its name; (3) a service, no wilaya, no address', 'Orders › Importer: drop the file, read the preview, click « Importer 3 commandes »', 'Click « Voir les commandes importées »', 'Read each created order and the stock of the products'],
      expected: 'Preview: 3 valid orders, 2 new clients. Report: 3 created. Each order is « Nouvelle », source « Import » with the file name; prices come from the catalogue (order 1 = 2 × 2 500 + 4 500 + 600 = 10 100 DA, dated 18/12/2026 10:30; order 2 = 4 700 + 800 = 5 500 DA on the existing client card; order 3 = 1 500 DA, no delivery, fee 0). The units are reserved, not taken out of the stock. The orders list opens filtered on this import with the chip « IMPORT : <file> ».',
      spec: 'docs/specs/04-business-rules.md §21 « Import orders » (source=import, status=new, importJobId, client find-or-create by phone, orderedAt), 03-functional-modules.md (02/12 row 103 « Voir les commandes importées »), 13-acceptance-tests.md AT-ORD-23',
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const [s1, m1] = [shop.dress.variants[0]!, shop.dress.variants[1]!];
      const known = await seedHome(request, `Client Connu ${m}`);
      const names = { one: `Client Nouveau ${m}`, two: `Client Connu ${m}`, three: `Client Service ${m}` };
      const stockBefore = { perfume: await api<{ stock: number; stockDetail: { reserved: number } }>(request, a, 'GET', `/products/${shop.perfume.id}`), dress: await api<{ stockDetail: { reserved: number }; variants: { id: string; stock: number }[] }>(request, a, 'GET', `/products/${shop.dress.id}`) };
      const file = makeFile(
        `commandes-main-${m}`,
        [...ORDER_HEADERS, 'Note', 'Date'],
        [
          [names.one, phone(), 'Alger', shop.commune16.nameFr, HOME_ADDRESS, `${shop.perfume.sku}×2;${s1.sku}×1`, 'Appeler avant de livrer', '18/12/2026 10:30'],
          [names.two, known.client.phone, '31', shop.commune31.nameFr, 'Rue Larbi Ben Mhidi, n° 14', `${shop.dress.name} · ${m1.name} × 1 × ${m1.price}`, '', ''],
          [names.three, phone(), '', '', '', `${shop.service.sku}×1`, '', ''],
        ],
        'xlsx',
      );
      const page = await userPage(browser, a);
      const s = await screenImport(page, request, file, rec);
      const tiles = (await page.getByTestId('order-import-tiles').innerText().catch(() => '')).replace(/\s+/g, ' ');
      rec.seen(`preview (${s.state}): ${tiles}`);
      for (const r of s.preview?.rows ?? []) rec.seen(`row ${r.row} ${r.values.clientName}: ${outcome(r, s.messages[r.row])}, client ${r.client}, total ${r.total} DA${r.noDelivery ? ', no delivery' : ''}`);
      expect(s.preview?.totals, 'preview totals').toMatchObject({ rows: 3, valid: 3, invalid: 0, newClients: 2 });
      const report = await screenCommit(page, request, s.jobId!, rec);
      rec.seen(`report on screen: ${(await page.getByTestId('order-import-done').innerText()).replace(/\s+/g, ' ').slice(0, 200)}`);
      await page.getByTestId('order-import-see').click();
      await expect(page).toHaveURL(/\/fr\/orders\?importJobId=/, { timeout: 60_000 });
      await expect(page.locator('tr[data-row]')).toHaveCount(3, { timeout: 60_000 });
      const listText = await mainText(page, 1500);
      rec.seen(`orders list after « Voir les commandes importées »: ${page.url().replace(/^.*\/fr/, '/fr')} — chip ${/IMPORT : [^ ]+/.exec(listText)?.[0] ?? '(none)'}; first row: ${(await page.locator('tr[data-row]').first().innerText()).replace(/\s+/g, ' ').slice(0, 200)}`);
      await rec.shot(page, 'imported-orders-list');

      const created = await ordersOf(request, report.orderIds);
      const [o1, o2, o3] = [created.get(names.one), created.get(names.two), created.get(names.three)];
      for (const o of [o1, o2, o3]) if (o) rec.seen(`${short(o)}; status ${o.status}; source ${JSON.stringify(o.source).slice(0, 140)}; items ${facts(o).items}; date ${o.orderedAt}; note ${o.notes ?? '—'}`);
      const stockAfter = { perfume: await api<{ stock: number; stockDetail: { reserved: number } }>(request, a, 'GET', `/products/${shop.perfume.id}`), dress: await api<{ stockDetail: { reserved: number }; variants: { id: string; stock: number }[] }>(request, a, 'GET', `/products/${shop.dress.id}`) };
      rec.seen(`perfume stock ${stockBefore.perfume.stock} → ${stockAfter.perfume.stock}, reserved ${stockBefore.perfume.stockDetail.reserved} → ${stockAfter.perfume.stockDetail.reserved}; dress S ${stockBefore.dress.variants[0]!.stock} → ${stockAfter.dress.variants[0]!.stock}; dress M ${stockBefore.dress.variants[1]!.stock} → ${stockAfter.dress.variants[1]!.stock}`);
      rec.seen(`dress (S + M) reserved ${stockBefore.dress.stockDetail.reserved} → ${stockAfter.dress.stockDetail.reserved}`);

      expect(report.created).toBe(3);
      for (const o of [o1!, o2!, o3!]) {
        expect(o.status).toBe('new');
        expect((o.source as { source: string; importFileName?: string }).source).toBe('import');
        expect((o.source as { importFileName?: string }).importFileName).toBe(file.name);
      }
      expect({ subtotal: o1!.subtotal, fee: o1!.deliveryFee, total: o1!.total, notes: o1!.notes, at: o1!.orderedAt }).toEqual({ subtotal: 9500, fee: 600, total: 10_100, notes: 'Appeler avant de livrer', at: '2026-12-18T09:30:00.000Z' });
      expect(facts(o1!).items).toBe(`${shop.perfume.name} × 2 × 2500 ; ${shop.dress.name} · S × 1 × 4500`);
      expect({ fee: o2!.deliveryFee, total: o2!.total, client: o2!.client.id, items: facts(o2!).items }).toEqual({ fee: 800, total: 5500, client: known.client.id, items: `${shop.dress.name} · M × 1 × 4700` });
      expect({ address: o3!.address, fee: o3!.deliveryFee, total: o3!.total }).toEqual({ address: null, fee: 0, total: 1500 });
      expect(stockAfter.perfume.stock, 'perfume: physical stock unchanged by « Nouvelle » orders').toBe(stockBefore.perfume.stock);
      expect(stockAfter.perfume.stockDetail.reserved - stockBefore.perfume.stockDetail.reserved, 'perfume units reserved').toBe(2);
      expect(stockAfter.dress.variants.map((v) => v.stock)).toEqual(stockBefore.dress.variants.map((v) => v.stock));
      expect(stockAfter.dress.stockDetail.reserved - stockBefore.dress.stockDetail.reserved, 'dress units reserved (1 S + 1 M)').toBe(2);
      await expect(page.getByText(`IMPORT : ${file.name}`).first()).toBeVisible();
      await expect(page.locator('tr[data-row]').first()).toContainText('IMPORT');
    },
  );

  wfCase(
    {
      id: 'IMX-011', area: 'import-export', kind: 'workflow',
      title: 'Hand-made CSV with bad rows through the screens: unknown SKU, bad phone, unknown wilaya, short address, variant missing, wilaya not served, quantity 0, name too short, date in the future',
      factors: { object: 'orders', format: 'csv', direction: 'import of a hand-made file, on the screens', content: '1 valid row + 9 rows each with one fault (+ 1 row with a commune that does not exist, recorded)', outcome: 'message of each refused row, rows created / ignored, the report' },
      steps: ['Write a CSV of 11 orders: one correct, nine with one fault each, one with an unknown commune', 'Orders › Importer: drop the file', 'Read the message of each row in the « Erreurs » tab', 'Import the valid rows and read the report'],
      expected: 'Each faulty row is refused with its own reason — « SKU inconnu : … », « Téléphone invalide », « Wilaya invalide », « Adresse invalide », « Choisissez une variante. », « Livraison non assurée dans cette wilaya. », « Articles invalide », « Nom client invalide », « Date de commande dans le futur : … ». Only the valid rows are imported; the report counts the others as ignored; the faulty rows create no order.',
      spec: 'docs/specs/04-business-rules.md §2 (name, phone, wilaya, address ≥ 10, quantity ≥ 1, dates) and §21 « Import orders » (per-row errors, other rows continue); 11-error-catalogue.md (VARIANT_REQUIRED, WILAYA_NOT_SERVED); 13-acceptance-tests.md AT-CAT-05 pattern',
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const ok = (i: number): [string, string, string, string] => [`Client Ligne${i} ${m}`, phone(), '16', shop.commune16.nameFr];
      const good = `${shop.perfume.sku}×1`;
      const def: { label: string; cells: (string | number)[]; text: string | null }[] = [
        { label: 'valid row', cells: [...ok(2), HOME_ADDRESS, good, ''], text: null },
        { label: 'unknown SKU', cells: [...ok(3), HOME_ADDRESS, 'INCONNU-9×1', ''], text: 'SKU inconnu : INCONNU-9' },
        { label: 'phone « 0123 »', cells: [`Client Ligne4 ${m}`, '0123', '16', shop.commune16.nameFr, HOME_ADDRESS, good, ''], text: 'Téléphone invalide' },
        { label: 'wilaya « Atlantide »', cells: [`Client Ligne5 ${m}`, phone(), 'Atlantide', '', HOME_ADDRESS, good, ''], text: 'Wilaya invalide' },
        { label: 'address « Rue 5 » (under 10 characters)', cells: [...ok(6), 'Rue 5', good, ''], text: 'Adresse invalide' },
        { label: 'product with variants, no variant named', cells: [...ok(7), HOME_ADDRESS, `${shop.dress.sku}×1`, ''], text: 'Choisissez une variante' },
        { label: 'wilaya 45 Naâma (not served in the grid)', cells: [`Client Ligne8 ${m}`, phone(), '45', '', HOME_ADDRESS, good, ''], text: 'Livraison non assurée dans cette wilaya' },
        { label: 'quantity 0', cells: [...ok(9), HOME_ADDRESS, `${shop.perfume.sku}×0`, ''], text: 'Articles invalide' },
        { label: 'name « A »', cells: ['A', phone(), '16', shop.commune16.nameFr, HOME_ADDRESS, good, ''], text: 'Nom client invalide' },
        { label: 'date 01/01/2030 (future)', cells: [...ok(11), HOME_ADDRESS, good, '01/01/2030 10:00'], text: 'Date de commande dans le futur : 01/01/2030 10:00' },
        { label: 'commune « Xyzville » (does not exist in Alger)', cells: [`Client Ligne12 ${m}`, phone(), '16', 'Xyzville', HOME_ADDRESS, good, ''], text: null },
      ];
      const file = makeFile(`commandes-erreurs-${m}`, [...ORDER_HEADERS, 'Date'], def.map((d) => d.cells));
      const page = await userPage(browser, a);
      const s = await screenImport(page, request, file, rec);
      rec.seen(`preview (${s.state}): ${(await page.getByTestId('order-import-tiles').innerText().catch(() => '')).replace(/\s+/g, ' ')}`);
      const problems: string[] = [];
      def.forEach((d, i) => {
        const row = s.preview?.rows.find((r) => r.row === i + 2);
        const msg = s.messages[i + 2];
        rec.seen(`row ${i + 2} — ${d.label}: ${outcome(row, msg)}`);
        if (d.text && (row?.ok || !msg?.includes(d.text))) problems.push(`row ${i + 2} (${d.label}): expected « ${d.text} », seen ${outcome(row, msg)}`);
      });
      const commune = s.preview?.rows.find((r) => r.row === 12);
      rec.note(`Unknown commune « Xyzville »: the row is ${commune?.ok ? 'ACCEPTED (kept as free text; such an order cannot be sent to a courier until the commune is corrected)' : 'refused'}. 04 §2 says « Commune: must belong to the wilaya (after seed) »; the order API also accepts a free-text commune, so this row is recorded, not judged.`);
      expect(s.preview?.rows.find((r) => r.row === 2)?.ok, 'the valid row is accepted').toBe(true);
      const report = await screenCommit(page, request, s.jobId!, rec);
      rec.seen(`report: ${report.created} created, ${report.skipped} ignored, ${report.failed.length} refused at import; « Télécharger les erreurs » ${(await page.getByTestId('order-import-errors').isVisible()) ? 'offered' : 'absent'}`);
      const created = await ordersOf(request, report.orderIds);
      rec.seen(`orders created for: ${[...created.keys()].map((n) => n.replace(` ${m}`, '')).join(', ')}`);
      expect(problems, 'faulty rows without the expected message').toEqual([]);
      expect(report.created).toBe(s.preview!.totals.valid);
      expect(report.skipped).toBe(s.preview!.totals.invalid);
      expect(report.skipped).toBeGreaterThanOrEqual(9);
      for (const n of [3, 4, 5, 6, 7, 8, 9, 11]) expect(created.has(`Client Ligne${n} ${m}`), `row ${n} created no order`).toBe(false);
      await expect(page.getByTestId('order-report-created')).toContainText(String(report.created));
    },
  );

  wfCase(
    {
      id: 'IMX-012', area: 'import-export', kind: 'workflow',
      title: 'Import and stock: rows beyond the stock of a normal product are refused, a product « sold out of stock » is imported with a warning, units are reserved',
      factors: { object: 'orders', format: 'csv', direction: 'import of a hand-made file, on the screens', content: 'product A: 3 in stock, rows of 2 then 2 · product B: 2 in stock, sold out of stock, row of 5', outcome: 'rows created / refused, warning, stock reserved' },
      steps: ['Create product A (3 in stock) and product B (2 in stock, « Accepter les commandes en rupture »)', 'Import a CSV: A × 2, A × 2, B × 5', 'Read the preview, import, read the stock of A and B'],
      expected: 'Row 1 (A × 2) accepted; row 2 (A × 2) refused « Stock insuffisant pour A (1). » because row 1 already holds 2 of the 3; row 3 (B × 5) accepted with the warning « B : 3 unités au-delà du stock ». After the import: A still 3 in stock with 2 reserved, B still 2 in stock with 5 reserved (orders are « Nouvelle »: nothing leaves the stock yet).',
      spec: 'docs/specs/04-business-rules.md §21 « Import orders » (stock checked per row against the stock left by the unconfirmed orders; ORDER_INSUFFICIENT_STOCK on the row, other rows continue; a product sold out of stock is imported with a warning); 03-functional-modules.md (02/12 row 80); 11-error-catalogue.md ORDER_INSUFFICIENT_STOCK',
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const A = await api<{ id: string; name: string; sku: string }>(request, a, 'POST', '/products', { name: `Sac Cuir ${m}`, sku: `IMX-SAC-${m}`, price: 7000, stock: 3 });
      const B = await api<{ id: string; name: string; sku: string }>(request, a, 'POST', '/products', { name: `Foulard Soie ${m}`, sku: `IMX-FOU-${m}`, price: 1800, stock: 2, sellOutOfStock: true });
      const file = makeFile(`commandes-stock-${m}`, ORDER_HEADERS, [
        [`Client Stock1 ${m}`, phone(), '16', shop.commune16.nameFr, HOME_ADDRESS, `${A.sku}×2`],
        [`Client Stock2 ${m}`, phone(), '16', shop.commune16.nameFr, HOME_ADDRESS, `${A.sku}×2`],
        [`Client Stock3 ${m}`, phone(), '16', shop.commune16.nameFr, HOME_ADDRESS, `${B.sku}×5`],
      ]);
      const page = await userPage(browser, a);
      const s = await screenImport(page, request, file, rec);
      for (const r of s.preview?.rows ?? []) rec.seen(`row ${r.row}: ${outcome(r, s.messages[r.row])}${r.warnings?.length ? ` · warning ${JSON.stringify(r.warnings.map((w) => w.params))}` : ''}`);
      const beyond = (await page.getByTestId('order-import-beyond').innerText().catch(() => '')).trim();
      rec.seen(`warning line of the preview: « ${beyond} »`);
      const report = await screenCommit(page, request, s.jobId!, rec);
      const stock = async (id: string) => api<{ stock: number; stockDetail: { reserved: number } }>(request, a, 'GET', `/products/${id}`);
      const [sa, sb] = [await stock(A.id), await stock(B.id)];
      rec.seen(`report: ${report.created} created, ${report.skipped} ignored; A: stock ${sa.stock}, reserved ${sa.stockDetail.reserved}; B: stock ${sb.stock}, reserved ${sb.stockDetail.reserved}`);
      await openScreen(page, `/fr/products/${A.id}`, () => page.getByText(A.name).first());
      await rec.shot(page, 'product-a-stock');
      const rows = s.preview!.rows;
      expect(rows.map((r) => r.ok)).toEqual([true, false, true]);
      expect(s.messages[3] ?? '').toContain(`Stock insuffisant pour ${A.name} (1)`);
      expect(rows[2]!.warnings?.[0]?.params).toMatchObject({ beyond: 3 });
      expect(beyond).toContain('1 commande dépasse');
      expect({ created: report.created, skipped: report.skipped }).toEqual({ created: 2, skipped: 1 });
      expect({ stock: sa.stock, reserved: sa.stockDetail.reserved }).toEqual({ stock: 3, reserved: 2 });
      // B is sold beyond its stock: nothing is held for a new order, the product page reads « RÉSERVÉ 0 » (rule of 21/12, ORD-004 / ORD-015)
      expect({ stock: sb.stock, reserved: sb.stockDetail.reserved }).toEqual({ stock: 2, reserved: 0 });
    },
  );

  wfCase(
    {
      id: 'IMX-013', area: 'import-export', kind: 'workflow',
      title: 'Service orders: a file with no wilaya / address columns, a service with and without an address, a row mixing a service and a product',
      factors: { object: 'orders', format: 'csv', direction: 'import of a hand-made file (screens for file 1)', content: 'file 1: only Client, Téléphone, Articles (2 services) · file 2: service without address, service with a full address, service + product without address', outcome: 'mapping step or not, delivery type, fee' },
      steps: ['File 1 (columns Client, Téléphone, Articles; 2 service orders): drop it on Orders › Importer and import', 'File 2 (all columns): service with empty address · service with wilaya Alger and a full address · service + perfume with empty address — import', 'Open the page of a service order'],
      expected: 'File 1 goes straight to the preview (no column to map): 2 orders « Service — sans livraison », fee 0, no address. File 2: the service without address is created without delivery (fee 0); the service with a complete address stays delivered at home (fee 600); the mixed row is refused — wilaya and address are required.',
      spec: 'docs/specs/03-functional-modules.md (02/12 client row 102 « Order import — orders of services only »); 04-business-rules.md §21 « Import orders » (services only ⇒ no wilaya / commune / address, noDelivery, fee 0)',
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const page = await userPage(browser, a);
      const file1 = makeFile(`services-${m}`, ['Client', 'Téléphone', 'Articles'], [
        [`Client Soin1 ${m}`, phone(), `${shop.service.sku}×1`],
        [`Client Soin2 ${m}`, phone(), `${shop.service.name} × 2`],
      ]);
      const s = await screenImport(page, request, file1, rec, 'services-file-preview');
      rec.seen(`file 1 (no wilaya / address column): ${s.state}; ${s.preview?.totals.valid ?? 0} valid; wilaya column shows: ${(await page.getByTestId('order-import-tiles').isVisible().catch(() => false)) ? 'preview' : 'no preview'}`);
      expect(s.state, 'file 1 reaches the preview without a mapping step').toBe('preview');
      await page.goto(`${page.url()}&tab=valid`);
      await expect(page.getByTestId('order-import-rows')).toBeVisible({ timeout: 30_000 });
      const validRows = (await page.getByTestId('order-import-rows').innerText()).replace(/\s+/g, ' ');
      rec.seen(`« Valides » tab: ${validRows.slice(0, 260)}`);
      await rec.shot(page, 'services-valid-rows');
      const report1 = await screenCommit(page, request, s.jobId!, rec);
      const made1 = await ordersOf(request, report1.orderIds);
      for (const o of made1.values()) rec.seen(`file 1 → ${short(o)}; noDelivery ${o.noDelivery}`);

      const file2 = makeFile(`services-mixte-${m}`, ORDER_HEADERS, [
        [`Client Soin3 ${m}`, phone(), '', '', '', `${shop.service.sku}×1`],
        [`Client Soin4 ${m}`, phone(), 'Alger', shop.commune16.nameFr, HOME_ADDRESS, `${shop.service.sku}×1`],
        [`Client Soin5 ${m}`, phone(), '', '', '', `${shop.service.sku}×1;${shop.perfume.sku}×1`],
      ]);
      const p2 = await previewOrders(request, a, file2);
      for (const r of p2.preview?.rows ?? []) rec.seen(`file 2 row ${r.row}: ${r.ok ? 'accepted' : `refused (${rowCodes(r)})`}${r.noDelivery ? ', no delivery' : ''}`);
      const done2 = await commitOrders(request, a, p2.jobId);
      const made2 = await ordersOf(request, done2.report?.orderIds ?? []);
      for (const o of made2.values()) rec.seen(`file 2 → ${o.client.name.replace(` ${m}`, '')}: ${short(o)}`);
      const first = [...made1.values()][0]!;
      await openScreen(page, `/fr/orders/${first.id}`, () => page.getByTestId('client-block'));
      rec.seen(`service order page: ${(await page.getByTestId('client-block').innerText()).replace(/\s+/g, ' ').slice(0, 200)}`);
      await rec.shot(page, 'service-order-page');

      expect(report1.created).toBe(2);
      expect(validRows).toContain('Service — sans livraison');
      for (const o of made1.values()) expect({ address: o.address, fee: o.deliveryFee, noDelivery: o.noDelivery }).toEqual({ address: null, fee: 0, noDelivery: true });
      expect(made1.get(`Client Soin2 ${m}`)!.total).toBe(3000);
      expect(p2.preview!.rows.map((r) => r.ok)).toEqual([true, true, false]);
      expect(rowCodes(p2.preview!.rows[2]!)).toContain('validation.wilaya');
      expect(rowCodes(p2.preview!.rows[2]!)).toContain('validation.address');
      expect({ d: delivery(made2.get(`Client Soin3 ${m}`)!), fee: made2.get(`Client Soin3 ${m}`)!.deliveryFee }).toEqual({ d: 'no delivery', fee: 0 });
      expect({ d: delivery(made2.get(`Client Soin4 ${m}`)!), fee: made2.get(`Client Soin4 ${m}`)!.deliveryFee }).toEqual({ d: 'HOME', fee: 600 });
      await expect(page.getByTestId('client-block')).toContainText('Service — sans livraison');
    },
  );

  wfCase(
    {
      id: 'IMX-014', area: 'import-export', kind: 'workflow',
      title: 'Duplicates: the same order twice in one file, the same import confirmed twice, the same file imported a second time',
      factors: { object: 'orders', format: 'csv', direction: 'import of a hand-made file', content: 'two identical rows (same client, phone, items) + one other row', outcome: 'orders created, client created once, second confirmation, second import of the file' },
      steps: ['Import a CSV of 3 rows where rows 1 and 2 are identical', 'Confirm the import, then send the same confirmation a second time', 'Read the orders and the client card', 'Import the same file again as a new import'],
      expected: 'One order per valid row: 3 orders, the two identical rows on ONE client card (found by phone, not created twice). Confirming the same import twice writes once (still 3 orders). (The specs give no rule that refuses a duplicate row or a file imported twice: what the second import does is recorded.)',
      spec: 'docs/specs/04-business-rules.md §21 « Import orders » (each valid row creates an order; client find-or-create by normalised phone; commit idempotent); 06-api.md (POST /orders/import/:jobId/commit idempotent)',
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const twin = [`Client Double ${m}`, phone(), '16', shop.commune16.nameFr, HOME_ADDRESS, `${shop.perfume.sku}×1`];
      const file = makeFile(`commandes-doublons-${m}`, ORDER_HEADERS, [twin, twin, [`Client Unique ${m}`, phone(), '16', shop.commune16.nameFr, HOME_ADDRESS, `${shop.perfume.sku}×1`]]);
      const p = await previewOrders(request, a, file);
      for (const r of p.preview?.rows ?? []) rec.seen(`row ${r.row} ${r.values.clientName?.replace(` ${m}`, '')}: ${r.ok ? 'accepted' : `refused (${rowCodes(r)})`}, client ${r.client}`);
      rec.seen(`preview: ${p.preview?.totals.valid} valid, ${p.preview?.totals.newClients} new clients`);
      const first = await commitOrders(request, a, p.jobId);
      const again = await tryApi(request, a, 'POST', `/orders/import/${p.jobId}/commit`, {}, { 'Idempotency-Key': randomUUID() });
      await new Promise((r) => setTimeout(r, 2500));
      const list = () => api<{ id: string; client: { id: string; name: string } }[]>(request, a, 'GET', `/orders?q=${m}&pageSize=100`);
      const afterTwice = await list();
      const clients = await api<{ id: string; name: string; orderCount: number }[]>(request, a, 'GET', `/clients?q=${m}`);
      rec.seen(`first confirmation: ${first.report?.created} created; second confirmation of the same import: HTTP ${again.status}; orders now: ${afterTwice.length}; client cards: ${clients.map((c) => `${c.name.replace(` ${m}`, '')} (${c.orderCount} orders)`).join(', ')}`);
      const p2 = await previewOrders(request, a, file);
      const second = p2.preview?.totals.valid ? await commitOrders(request, a, p2.jobId) : null;
      const afterSecondFile = await list();
      rec.seen(`same file imported again: preview ${p2.preview?.totals.valid} valid / ${p2.preview?.totals.invalid} in error, no duplicate warning in the preview rows (${p2.preview?.rows.filter((r) => r.warnings?.length).length} warnings); ${second?.report?.created ?? 0} more orders created; orders now: ${afterSecondFile.length}`);
      rec.note('Nothing in the import warns that a row repeats an order already in the file or already imported: importing the same file twice doubles the orders. The specs define no duplicate rule for the import — a point to decide with the client.');
      const page = await userPage(browser, a);
      await openScreen(page, `/fr/orders?q=${m}`, () => page.locator('tr[data-row]').first());
      await rec.shot(page, 'orders-after-two-imports');
      expect(first.report?.created).toBe(3);
      expect(again.status, 'second confirmation answered without error').toBeLessThan(300);
      expect(afterTwice.length, 'orders after confirming the same import twice').toBe(3);
      expect(clients.length, 'client cards').toBe(2);
      expect(clients.find((c) => c.name.startsWith('Client Double'))?.orderCount).toBe(2);
    },
  );

  wfCase(
    {
      id: 'IMX-024', area: 'import-export', kind: 'workflow',
      title: 'Items cell « SKU×qty » when the SKU itself ends with a size such as « 40X60 »',
      factors: { object: 'orders', format: 'csv', direction: 'import of a hand-made file', content: 'product whose SKU ends with « 40X60 »: written alone, with « ×2 », with « x2 », and by its name', outcome: 'rows accepted / refused, quantity of the created orders' },
      steps: ['Create a product « Cadre photo » whose SKU ends with 40X60', 'Import a CSV of 4 orders: the SKU alone · SKU×2 · SKU x2 · the product name × 2', 'Read the preview and the quantities of the created orders'],
      expected: 'The 4 rows are accepted: the SKU alone gives 1 unit, « SKU×2 », « SKU x2 » and « name × 2 » give 2 units of that product.',
      spec: 'docs/specs/04-business-rules.md §21 « Import orders » (items "SKU×qty;SKU×qty"); 06-api.md (POST /orders/import, items "SKU×qty;SKU×qty")',
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const P = await api<{ id: string; name: string; sku: string }>(request, a, 'POST', '/products', { name: `Cadre photo ${m}`, sku: `CADRE-${m}-40X60`, price: 1200, stock: 50 });
      const def = [
        { label: 'SKU alone', items: P.sku, qty: 1 },
        { label: 'SKU×2', items: `${P.sku}×2`, qty: 2 },
        { label: 'SKU x2', items: `${P.sku} x2`, qty: 2 },
        { label: 'name × 2', items: `${P.name} × 2`, qty: 2 },
      ].map((d, i) => ({ ...d, name: `Client Cadre${i + 1} ${m}` }));
      const file = makeFile(`commandes-sku-${m}`, ORDER_HEADERS, def.map((d) => [d.name, phone(), '16', shop.commune16.nameFr, HOME_ADDRESS, d.items]));
      const page = await userPage(browser, a);
      const s = await screenImport(page, request, file, rec);
      let created = new Map<string, OrderView>();
      if (s.state === 'preview' && s.preview?.totals.valid && s.jobId) created = await ordersOf(request, (await screenCommit(page, request, s.jobId, rec)).orderIds);
      const problems: string[] = [];
      for (const d of def) {
        const row = rowOf(s.preview, d.name);
        const o = created.get(d.name);
        const got = o?.items.find((i) => i.product?.id === P.id)?.quantity;
        rec.seen(`${d.label} — cell « ${d.items} »: ${outcome(row, row ? s.messages[row.row] : undefined)}; read as ${row?.values.items.map((i) => `« ${i.sku} » × ${i.quantity}`).join(', ')}${o ? ` → order of ${got ?? 0} unit(s)` : ' → no order'}`);
        if (got !== d.qty) problems.push(`${d.label}: ${o ? `${got} unit(s)` : `refused « ${row ? (s.messages[row.row] ?? rowCodes(row)) : 'row not read'} »`} (expected ${d.qty})`);
      }
      expect(problems, 'items cells not read as SKU × quantity').toEqual([]);
    },
  );

  // =====================================================================================================================
  // Orders — export contents, CSV round trip
  // =====================================================================================================================

  wfCase(
    {
      id: 'IMX-015', area: 'import-export', kind: 'workflow',
      title: 'Orders export: CSV and XLSX carry the same 23 columns and the figures of the screen; « one line per item » and « all columns (29) »',
      factors: { object: 'orders', format: 'csv + xlsx', direction: 'export (dialog of the orders list)', content: 'confirmed home order with 2 items and a deposit + new office order', outcome: 'columns, values vs the order, options of the dialog' },
      steps: ['Create a confirmed home order (2 perfumes + 1 dress M, deposit 1 000 DA) and a new office order', 'Orders list filtered on them › Exporter: read the dialog, export in CSV', 'Export the same filter in XLSX, with « une ligne par article », with « Toutes les colonnes (29) »', 'Compare each file with the orders'],
      expected: 'Both files have the 23 standard columns in the same order and the same values: number, client, phone, wilaya, commune, address (or « Bureau <office> »), items « name × qty × price », subtotal, discount, fee, total, paid, remaining, « COD », status as on screen (« CONFIRMÉE » / « NOUVELLE »). CSV date = Algiers time « dd/mm/yyyy hh:mm ». « Une ligne par article » gives one line per item (3 lines); « Toutes les colonnes » gives 29 columns.',
      spec: 'docs/specs/06-api.md §7 (orders export columns, dates and labels, standard = 23 / all = 29); 03-functional-modules.md ORD-09; 13-acceptance-tests.md AT-ORD-13, AT-DLG-08',
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const home = await seedHome(request, `Amina Domicile ${m}`, { items: [{ productId: shop.perfume.id, quantity: 2 }, { productId: shop.dress.id, variantId: shop.dress.variants[1]!.id, quantity: 1 }], status: 'confirmed', amountPaid: 1000 });
      const office = await seedOffice(request, `Karim Bureau ${m}`, true);
      const page = await userPage(browser, a);
      await openScreen(page, `/fr/orders?q=${m}`, () => page.locator(`tr[data-row="${home.id}"]`));
      await page.getByRole('button', { name: 'Exporter' }).first().click();
      await expect(page.getByTestId('export-dialog')).toBeVisible();
      rec.seen(`export dialog: ${(await page.getByTestId('export-dialog').innerText()).replace(/\s+/g, ' ').slice(0, 300)}`);
      await page.locator('#exp-format').selectOption('csv');
      await rec.shot(page, 'export-dialog-csv');
      const started = page.waitForResponse((r) => r.url().includes('/orders/export') && r.request().method() === 'GET');
      await page.getByTestId('export-submit').click();
      const { data } = (await (await started).json()) as { data: { jobId: string } };
      const toast = await page.getByText(/Export terminé/).first().waitFor({ timeout: 60_000 }).then(() => true, () => false);
      await rec.shot(page, 'export-done-toast');
      const csv = (await exportFile(request, a, data.jobId, 'csv')).table;
      rec.seen(`toast « Export terminé · fichier » ${toast ? 'shown' : 'NOT seen'}`);
      const xlsx = (await exportOf(request, a, `/orders/export?scope=filter&q=${m}`, 'xlsx')).table;
      const perItem = (await exportOf(request, a, `/orders/export?scope=filter&q=${m}&includeItems=true`, 'csv')).table;
      const all = (await exportOf(request, a, `/orders/export?scope=filter&q=${m}&columns=all`, 'xlsx')).table;
      const STANDARD = ['N°', 'Date', 'Heure', 'Canal', 'Source', 'Client', 'Téléphone', 'Wilaya', 'Commune', ADDRESS_COL, 'Articles (nom × qté × prix)', 'Sous-total', 'Remise', 'Livraison', 'Total', 'Payé', 'Reste', 'Mode de paiement', 'Statut', 'Confirmation', 'Livraison (statut)', 'Transporteur', 'Suivi'];
      rec.seen(`CSV: ${csv.headers.length} columns, ${csv.rows.length} rows; XLSX: ${xlsx.headers.length} columns, ${xlsx.rows.length} rows; one line per item: ${perItem.rows.length} rows; all columns: ${all.headers.length} (${all.headers.slice(23).join(', ')})`);
      const algiers = (iso: string) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Africa/Algiers', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(',', '').replace(/\s+/g, ' ');
      const problems: string[] = [];
      for (const o of [await getOrder(request, a, home.id), await getOrder(request, a, office.id)]) {
        const want: Record<string, string> = {
          'N°': o.number, Client: o.client.name, Téléphone: o.client.phone, Wilaya: 'Alger', Commune: shop.commune16.nameFr,
          [ADDRESS_COL]: o.address!.isStopdesk ? `Bureau ${shop.office16.name}` : HOME_ADDRESS,
          'Articles (nom × qté × prix)': facts(o).items, 'Sous-total': String(o.subtotal), Remise: String(o.discount), Livraison: String(o.deliveryFee), Total: String(o.total), Payé: String(o.amountPaid), Reste: String(o.total - o.amountPaid),
          'Mode de paiement': 'COD', Statut: o.status === 'confirmed' ? 'CONFIRMÉE' : 'NOUVELLE',
        };
        const c = csv.rows.find((r) => r['N°'] === o.number);
        const x = xlsx.rows.find((r) => r['N°'] === o.number);
        rec.seen(`${o.number} CSV: ${STANDARD.map((h) => c?.[h] ?? '∅').join(' | ')}`);
        for (const [h, v] of Object.entries(want)) {
          if (c?.[h] !== v) problems.push(`${o.number} CSV « ${h} »: « ${c?.[h]} » (order: « ${v} »)`);
          if (x?.[h] !== v) problems.push(`${o.number} XLSX « ${h} »: « ${x?.[h]} » (order: « ${v} »)`);
        }
        if (c?.['Date'] !== algiers(o.orderedAt)) problems.push(`${o.number} CSV date « ${c?.['Date']} » (order: ${algiers(o.orderedAt)})`);
        for (const h of STANDARD.filter((h) => h !== 'Date')) if ((c?.[h] ?? '') !== (x?.[h] ?? '')) problems.push(`${o.number} « ${h} »: CSV « ${c?.[h]} » ≠ XLSX « ${x?.[h]} »`);
      }
      expect(csv.headers).toEqual(STANDARD);
      expect(xlsx.headers).toEqual(STANDARD);
      expect(problems, 'export cells that differ from the orders').toEqual([]);
      expect(csv.rows.length).toBe(2);
      expect(perItem.rows.length, 'one line per item: 2 items + 1 item').toBe(3);
      expect(all.headers.length).toBe(29);
    },
  );

  wfCase(
    {
      id: 'IMX-016', area: 'import-export', kind: 'workflow',
      title: 'CSV round trip of home orders: a confirmed order with a deposit, and an order with a discount — what comes back',
      factors: { object: 'orders', format: 'csv', direction: 'round trip (export → import unchanged → commit)', content: 'home Alger, 2 items with a variant, confirmed, deposit 1 000 DA · home Oran with a discount of 500 DA', outcome: 'created orders compared field by field with the originals' },
      steps: ['Create a confirmed home order (Alger, 2 perfumes + 1 dress M, deposit 1 000 DA) and a home order for Oran with a discount of 500 DA', 'Export both in CSV', 'Import that same file, confirm the import', 'Compare each created order with its original, field by field', 'Open the imported orders list'],
      expected: 'Both rows are accepted and create one order each, status « Nouvelle », source Import. Client, phone, wilaya, commune, address, home delivery, fee, items (with the variant) and the date are those of the original. For the order without discount the totals are identical. (Status, deposit and discount are not columns of the import: their differences are listed, not judged.)',
      spec: `${SPEC_ROUND_TRIP}`,
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const names = { plain: `Amina Simple ${m}`, discount: `Samir Remise ${m}` };
      const originals = {
        plain: await seedHome(request, names.plain, { items: [{ productId: shop.perfume.id, quantity: 2 }, { productId: shop.dress.id, variantId: shop.dress.variants[1]!.id, quantity: 1 }], status: 'confirmed', amountPaid: 1000 }),
        discount: await newOrder(request, a, { client: { name: names.discount, phone: phone() }, items: [{ productId: shop.perfume.id, quantity: 1 }], discount: 500, delivery: { wilayaId: 31, communeId: shop.commune31.id, isStopdesk: false, address: 'Rue Larbi Ben Mhidi, n° 14' } }),
      };
      const file = await exportOf(request, a, `/orders/export?scope=filter&q=${m}`, 'csv');
      const { jobId, preview } = await previewOrders(request, a, { name: `commandes-${m}.csv`, mimeType: 'text/csv', buffer: file.body });
      const done = preview?.totals.valid ? await commitOrders(request, a, jobId) : null;
      const created = await ordersOf(request, done?.report?.orderIds ?? []);
      rec.seen(`import of the CSV export: ${preview?.totals.valid} valid / ${preview?.totals.invalid} in error; ${done?.report?.created ?? 0} created`);
      const problems: string[] = [];
      for (const kind of ['plain', 'discount'] as const) {
        const out = originals[kind];
        const back = created.get(names[kind]);
        if (!back) {
          const row = rowOf(preview, names[kind]);
          rec.seen(`${kind} — went out ${short(out)} · came back NOTHING (${row ? rowCodes(row) : 'row not read'})`);
          problems.push(`${kind}: not created`);
          continue;
        }
        const d = diff(facts(out), facts(back));
        rec.seen(`${kind} — went out ${short(out)} (status ${out.status}, paid ${out.amountPaid}, discount ${out.discount}) · came back ${short(back)} (status ${back.status}, paid ${back.amountPaid}, discount ${back.discount}, source ${(back.source as { source: string }).source}) · differences: ${d.length ? d.join(' ; ') : 'none'}`);
        const judged = kind === 'plain' ? /^(client|phone|wilaya|commune|address|delivery|fee|items|subtotal|total|orderedAt):/ : /^(client|phone|wilaya|commune|address|delivery|fee|items|subtotal|orderedAt):/;
        for (const line of d.filter((x) => judged.test(x))) problems.push(`${kind}: ${line}`);
        if (back.status !== 'new') problems.push(`${kind}: status ${back.status}`);
      }
      rec.note('Not carried by the import (no column for them): the status (every imported order is « Nouvelle »), the amount already paid (the deposit of 1 000 DA is lost: the copy shows the full total as remaining) and the discount (the copy of the discounted order is 500 DA dearer than the original).');
      const page = await userPage(browser, a);
      if (created.size) {
        await openScreen(page, `/fr/orders?importJobId=${jobId}`, () => page.locator('tr[data-row]').first());
        await rec.shot(page, 'imported-orders-list');
      }
      expect(problems, 'differences between the exported home orders and the re-imported ones').toEqual([]);
    },
  );

  // =====================================================================================================================
  // Products
  // =====================================================================================================================

  type Cat = Record<string, { name: string; price: number; oldPrice: number | null; costPrice: number | null; stock: number | null; minStock: number | null; trackStock: boolean; sellOutOfStock: boolean; isActive: boolean; category: string | null; variants: string }>;
  /** The catalogue of a shop, by SKU: what a round trip must give back. */
  async function catalogue(request: APIRequestContext, who: Account): Promise<Cat> {
    const list = await api<{ id: string }[]>(request, who, 'GET', '/products?pageSize=100');
    const out: Cat = {};
    for (const { id } of list) {
      const p = await api<{ sku: string; name: string; price: number; oldPrice: number | null; costPrice: number | null; stock: number | null; minStock: number | null; trackStock: boolean; sellOutOfStock: boolean; isActive: boolean; hasVariants: boolean; category: { name: string } | null; variants: { name: string; sku: string | null; price: number; stock: number; isActive: boolean }[] }>(request, who, 'GET', `/products/${id}`);
      out[p.sku] = {
        name: p.name, price: p.price, oldPrice: p.oldPrice, costPrice: p.costPrice, stock: p.trackStock ? p.stock : null, minStock: p.minStock, trackStock: p.trackStock, sellOutOfStock: p.sellOutOfStock, isActive: p.isActive, category: p.category?.name ?? null,
        variants: p.variants.map((v) => `${v.name}/${v.sku}/${v.price}/${v.stock}`).sort().join(' + '),
      };
    }
    return out;
  }
  const catDiff = (out: Cat, back: Cat): string[] => {
    const lines: string[] = [];
    for (const sku of Object.keys(out)) {
      if (!back[sku]) lines.push(`${sku}: missing after the import`);
      else for (const k of Object.keys(out[sku]!) as (keyof Cat[string])[]) if (String(out[sku]![k]) !== String(back[sku]![k])) lines.push(`${sku} ${k}: « ${out[sku]![k]} » → « ${back[sku]![k]} »`);
    }
    for (const sku of Object.keys(back)) if (!out[sku]) lines.push(`${sku}: created by the import (not in the original)`);
    return lines;
  };
  const productLines = (t: Table) => new Set(t.rows.map((r) => r['SKU'])).size;

  wfCase(
    {
      id: 'IMX-017', area: 'import-export', kind: 'workflow',
      title: 'Products: our own Excel export dropped back on « Importer des produits » in the same shop — refused rows with the hint, then « Mettre à jour les produits existants »',
      factors: { object: 'products', format: 'xlsx', direction: 'round trip in the same shop (export → import unchanged), on the screens', content: 'simple product with category and cost, product with 2 variants, service, product sold out of stock', outcome: 'rows refused / updated, no product created twice, stock and prices unchanged, no stock movement' },
      steps: ['Products › export the catalogue in XLSX', 'Products › Importer: drop that same file', 'Read the preview (every SKU exists already) and the hint', 'Click « Modifier le mappage », tick « Mettre à jour les produits existants », continue', 'Import, then compare the catalogue and the stock movements with before'],
      expected: 'First preview: no row to create, the rows are refused « SKU déjà utilisé. » and a hint offers « Mettre à jour les produits existants ». With the box ticked every product is a « MISE À JOUR », none is created; the report says 0 created and as many updated as there are products. The catalogue is identical afterwards (names, prices, costs, stock, variants, category, flags) and no stock movement is written.',
      spec: 'docs/specs/03-functional-modules.md CAT-06 « Round trip (client list L77 / L78) » and the L77 / L78 row of the client-list table (« the file’s stock replaces the current stock (no movement when identical), no product is created twice »); 06-api.md §7 (products export columns)',
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(300_000);
      const before = await catalogue(request, a);
      const moves = async () => (await api<unknown[]>(request, a, 'GET', '/stock/movements?pageSize=100')).length;
      const movesBefore = await moves();
      const file = await exportOf(request, a, '/products/export', 'xlsx');
      const n = productLines(file.table);
      rec.seen(`export: ${file.table.rows.length} lines for ${n} products; columns ${file.table.headers.join(' | ')}`);
      const page = await userPage(browser, a);
      await openScreen(page, '/fr/products/import', () => page.getByTestId('import-dropzone'));
      await page.getByTestId('import-file-input').setInputFiles({ name: `produits-${shop.tag}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: file.body });
      await expect(page.getByTestId('tile-valid')).toBeVisible({ timeout: 90_000 });
      const hint = (await page.getByTestId('import-existing-hint').innerText().catch(() => '')).replace(/\s+/g, ' ');
      const firstValid = (await page.getByTestId('tile-valid').innerText()).replace(/\s+/g, ' ');
      const firstCodes = await page.locator('[data-testid="row-errors"] [data-code]').evaluateAll((els) => [...new Set(els.map((e) => `${e.getAttribute('data-code')} « ${(e.textContent ?? '').trim()} »`))]);
      rec.seen(`first preview: ${firstValid} · ${(await page.getByTestId('tile-invalid').innerText()).replace(/\s+/g, ' ')} · row messages: ${firstCodes.join(' ; ')} · hint: « ${hint} »`);
      await rec.shot(page, 'products-first-preview', { fullPage: true });
      await page.getByTestId('import-existing-hint').getByRole('button', { name: 'Modifier le mappage' }).click();
      await page.getByRole('dialog').getByText('Mettre à jour les produits existants').click();
      await rec.shot(page, 'products-mapping-dialog');
      await page.getByTestId('mapping-submit').click();
      await expect(page.getByTestId('import-existing-hint')).toHaveCount(0, { timeout: 90_000 });
      await expect(page.getByTestId('import-commit')).toBeEnabled({ timeout: 90_000 });
      const jobId = jobIdOf(page)!;
      const second = (await api<{ result: ProductPreview }>(request, a, 'GET', `/jobs/${jobId}`)).result;
      rec.seen(`preview with « update existing »: ${JSON.stringify(second.totals)}; button « ${(await page.getByTestId('import-commit').innerText()).trim()} »`);
      await rec.shot(page, 'products-update-preview', { fullPage: true });
      await page.getByTestId('import-commit').click();
      await expect(page.getByTestId('import-done')).toBeVisible({ timeout: 120_000 });
      const doneText = (await page.getByTestId('import-done').innerText()).replace(/\s+/g, ' ');
      rec.seen(`report on screen: ${doneText.slice(0, 220)}`);
      await rec.shot(page, 'products-import-done');
      const report = (await until(() => api<{ result: ProductPreview }>(request, a, 'GET', `/jobs/${jobId}`), (j) => j.result.stage === 'committed', { timeoutMs: 60_000 })).result.report as { created: number; updated: number; skipped: number };
      const after = await catalogue(request, a);
      const d = catDiff(before, after);
      const movesAfter = await moves();
      rec.seen(`report: ${JSON.stringify(report)}; catalogue differences: ${d.length ? d.join(' ; ') : 'none'}; stock movements ${movesBefore} → ${movesAfter}`);
      expect(firstCodes.join(' ')).toContain('PRODUCT_SKU_ALREADY_EXISTS');
      expect(hint).toContain('Mettre à jour les produits existants');
      expect({ created: report.created, updated: report.updated, skipped: report.skipped }).toEqual({ created: 0, updated: n, skipped: 0 });
      expect(d, 'catalogue changed by importing its own export').toEqual([]);
      expect(movesAfter, 'stock movements written by an import that changes nothing').toBe(movesBefore);
    },
  );

  wfCase(
    {
      id: 'IMX-018', area: 'import-export', kind: 'workflow',
      title: 'Products: the CSV export of a shop imported into an empty shop gives the same catalogue (simple, variants, service, stock, prices, category)',
      factors: { object: 'products', format: 'csv', direction: 'round trip into another shop (export → import unchanged)', content: 'simple product with category, cost and threshold · product with 2 variants (own SKUs, prices, stocks) · service · every product the earlier cases added', outcome: 'rows created, catalogue compared field by field' },
      steps: ['Export the catalogue of the first shop in CSV', 'Create a second, empty shop and import that file there', 'Compare the two catalogues product by product: name, price, cost, stock, threshold, stock tracking, sold out of stock, category, variants (name, SKU, price, stock)', 'Open the products list of the second shop'],
      expected: 'Every line is accepted. The second shop holds the same products with the same SKU, name, price, cost, stock, threshold, flags and category (created on the way); the product with variants has its 2 variants with their own SKU, price and stock; the service is not stock-tracked.',
      spec: 'docs/specs/03-functional-modules.md CAT-06 (« the products export imports back as the same catalogue ») and L77 / L78; 06-api.md §7 (« every header is an alias of the product import, so the file imports back as the same catalogue »)',
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(300_000);
      const out = await catalogue(request, a);
      const file = await exportOf(request, a, '/products/export', 'csv');
      const b = await shopOwner(request, 'wfimx2');
      const p = await previewProducts(request, b, { name: `produits-${shop.tag}.csv`, mimeType: 'text/csv', buffer: file.body });
      rec.seen(`export: ${file.table.rows.length} lines for ${productLines(file.table)} products; import preview in the empty shop: ${JSON.stringify(p.preview?.totals)}${p.job.error ? ` — ${p.job.error.code}` : ''}`);
      for (const r of (p.preview?.rows ?? []).filter((r) => !r.ok)) rec.seen(`line ${r.row} refused: ${r.errors.map((e) => `${e.field}:${e.code}${e.params?.rule ? `(${e.params.rule})` : ''}`).join(' + ')} — ${JSON.stringify(r.values).slice(0, 160)}`);
      const done = p.preview?.totals.valid ? await commitProducts(request, b, p.jobId) : null;
      rec.seen(`report: ${JSON.stringify(done?.report ?? done?.status ?? 'nothing to import')}`);
      const back = await catalogue(request, b);
      const d = catDiff(out, back);
      rec.seen(`catalogue of the first shop: ${Object.keys(out).length} products; of the second: ${Object.keys(back).length}; differences: ${d.length ? d.join(' ; ') : 'none'}`);
      const sample = back[shop.dress.sku];
      rec.seen(`product with variants in the second shop: ${sample ? `${sample.name}, variants ${sample.variants}` : 'absent'}; service: ${JSON.stringify(back[shop.service.sku] ?? 'absent')}`);
      const page = await userPage(browser, b);
      await openScreen(page, '/fr/products', () => page.getByText(shop.perfume.name).first());
      await rec.shot(page, 'second-shop-products');
      expect(p.preview?.totals.invalid, 'lines of our own export refused in an empty shop').toBe(0);
      expect(d, 'differences between the exported catalogue and the imported one').toEqual([]);
    },
  );

  wfCase(
    {
      id: 'IMX-019', area: 'import-export', kind: 'workflow',
      title: 'Products: hand-made CSV through the screens — simple product, product with 2 variants, service, new categories, and 5 bad rows (duplicate SKU, « 12x », « 1999.5 », no price, negative stock)',
      factors: { object: 'products', format: 'csv', direction: 'import of a hand-made file, on the screens', content: 'simple + variants (« Variante » column) + service (« Suivi du stock » = non) + new categories; duplicate SKU in the file, price « 12x », price « 1999.5 », price empty, stock −4', outcome: 'message of each refused row, products created, their stock / prices / category / variants' },
      steps: ['Write a CSV: a soap (900 DA, 40 in stock, category), a gandoura with variants L (7) and XL (3, 5 400 DA), a service (300 DA, not tracked), then 5 faulty rows', 'Products › Importer: drop the file', 'Read the row errors, import the valid rows', 'Open the created products'],
      expected: 'The 5 faulty rows are refused: SKU twice in the file (« SKU en double dans le fichier »), « 12x » and « 1999.5 » (« Prix invalide : nombre entier en DA »), no price (« Prix de vente requis »), stock −4 (« Quantité invalide »). The report says 3 products created. The soap has 900 DA, cost 400, 40 in stock and its new category; the gandoura has variants L (7 in stock, 5 200 DA) and XL (3, 5 400 DA); the service is created without stock tracking.',
      spec: 'docs/specs/04-business-rules.md §2 (selling price integer > 0, « Import amounts » validation.price_integer, « Import variants and stock flags », quantity ≥ 0); 03-functional-modules.md CAT-06; 11-error-catalogue.md IMPORT_DUPLICATE_SKU_IN_FILE; 13-acceptance-tests.md AT-CAT-05',
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const H = ['SKU', 'Nom', 'Variante', 'SKU variante', 'Catégorie', 'Prix', 'Coût', 'Stock', 'Seuil', 'Suivi du stock', 'Vente en rupture'];
      const sku = { soap: `H-SAV-${m}`, gan: `H-GAN-${m}`, srv: `H-SRV-${m}` };
      const rows: (string | number)[][] = [
        [sku.soap, `Savon Alep ${m}`, '', '', `Cosmétiques ${m}`, 900, 400, 40, 5, 'oui', 'non'],
        [sku.gan, `Gandoura ${m}`, '', '', `Vêtements ${m}`, 5200, '', '', '', 'oui', 'non'],
        [sku.gan, `Gandoura ${m}`, 'L', `H-GAN-L-${m}`, `Vêtements ${m}`, 5200, '', 7, '', '', ''],
        [sku.gan, `Gandoura ${m}`, 'XL', `H-GAN-XL-${m}`, `Vêtements ${m}`, 5400, '', 3, '', '', ''],
        [sku.srv, `Livraison express ${m}`, '', '', '', 300, '', '', '', 'non', 'non'],
        [sku.soap, `Doublon ${m}`, '', '', '', 100, '', 1, '', 'oui', 'non'],
        [`H-B1-${m}`, `Prix lettres ${m}`, '', '', '', '12x', '', 1, '', 'oui', 'non'],
        [`H-B2-${m}`, `Prix décimal ${m}`, '', '', '', '1999.5', '', 1, '', 'oui', 'non'],
        [`H-B3-${m}`, `Sans prix ${m}`, '', '', '', '', '', 1, '', 'oui', 'non'],
        [`H-B4-${m}`, `Stock négatif ${m}`, '', '', '', 500, '', -4, '', 'oui', 'non'],
      ];
      const file = makeFile(`produits-main-${m}`, H, rows);
      const page = await userPage(browser, a);
      await openScreen(page, '/fr/products/import', () => page.getByTestId('import-dropzone'));
      await page.getByTestId('import-file-input').setInputFiles(file);
      await expect(page.getByTestId('import-commit')).toBeVisible({ timeout: 90_000 });
      const jobId = jobIdOf(page)!;
      const preview = (await api<{ result: ProductPreview }>(request, a, 'GET', `/jobs/${jobId}`)).result;
      rec.seen(`preview: ${JSON.stringify(preview.totals)}; tiles: ${(await page.getByTestId('tile-valid').innerText()).replace(/\s+/g, ' ')} · ${(await page.getByTestId('tile-invalid').innerText()).replace(/\s+/g, ' ')}`);
      const table = page.getByRole('table', { name: 'Erreurs' });
      const shown: Record<string, string> = {};
      for (const tr of await table.locator('tbody tr').all()) {
        const text = (await tr.innerText()).replace(/\s+/g, ' ');
        const codes = await tr.locator('[data-code]').evaluateAll((els) => els.map((e) => e.getAttribute('data-code')).join(','));
        const key = ['Doublon', 'Prix lettres', 'Prix décimal', 'Sans prix', 'Stock négatif'].find((k) => text.includes(k)) ?? text.slice(0, 30);
        shown[key] = `${codes} — ${text.slice(0, 170)}`;
      }
      for (const [k, v] of Object.entries(shown)) rec.seen(`row « ${k} »: ${v}`);
      await rec.shot(page, 'products-preview-errors', { fullPage: true });
      const commitText = (await page.getByTestId('import-commit').innerText()).trim();
      await page.getByTestId('import-commit').click();
      await expect(page.getByTestId('import-done')).toBeVisible({ timeout: 120_000 });
      rec.seen(`button « ${commitText} »; report on screen: ${(await page.getByTestId('import-done').innerText()).replace(/\s+/g, ' ').slice(0, 220)}`);
      await rec.shot(page, 'products-import-done');
      const report = (await until(() => api<{ result: ProductPreview }>(request, a, 'GET', `/jobs/${jobId}`), (j) => j.result.stage === 'committed', { timeoutMs: 60_000 })).result.report as { created: number; skipped: number; categoriesCreated: number };
      const cat = await catalogue(request, a);
      rec.seen(`report: ${JSON.stringify(report)}`);
      rec.seen(`soap: ${JSON.stringify(cat[sku.soap] ?? 'absent')}`);
      rec.seen(`gandoura: ${JSON.stringify(cat[sku.gan] ?? 'absent')}`);
      rec.seen(`service: ${JSON.stringify(cat[sku.srv] ?? 'absent')}`);
      const list = await api<{ id: string; sku: string }[]>(request, a, 'GET', `/products?q=${m}&pageSize=50`);
      const soapMoves = await api<{ type: string; quantity: number; reason: string }[]>(request, a, 'GET', `/stock/movements?productId=${list.find((p) => p.sku === sku.soap)?.id}`);
      rec.seen(`stock movements of the soap: ${soapMoves.map((x) => `${x.type} ${x.quantity} (${x.reason})`).join(', ') || 'none'}`);
      const gan = list.find((p) => p.sku === sku.gan);
      if (gan) {
        await openScreen(page, `/fr/products/${gan.id}`, () => page.getByText(`Gandoura ${m}`).first());
        await rec.shot(page, 'product-with-variants');
      }
      expect(shown['Doublon'] ?? '').toContain('IMPORT_DUPLICATE_SKU_IN_FILE');
      expect(shown['Prix lettres'] ?? '').toContain('validation.price_integer');
      expect(shown['Prix décimal'] ?? '').toContain('validation.price_integer');
      expect(shown['Sans prix'] ?? '').toContain('validation.price');
      expect(shown['Stock négatif'] ?? '').toContain('validation.quantity');
      expect(shown['Prix lettres'] ?? '').toContain('Prix invalide : nombre entier en DA');
      expect(report.created, 'products created').toBe(3);
      expect(cat[sku.soap]).toMatchObject({ price: 900, costPrice: 400, stock: 40, minStock: 5, trackStock: true, category: `Cosmétiques ${m}` });
      expect(cat[sku.gan]).toMatchObject({ price: 5200, category: `Vêtements ${m}`, variants: `L/H-GAN-L-${m}/5200/7 + XL/H-GAN-XL-${m}/5400/3` });
      expect(cat[sku.srv]).toMatchObject({ price: 300, trackStock: false });
      for (const bad of [`H-B1-${m}`, `H-B2-${m}`, `H-B3-${m}`, `H-B4-${m}`]) expect(cat[bad], `${bad} must not exist`).toBeUndefined();
      expect(soapMoves.some((x) => x.quantity === 40), 'an entry movement of 40 for the soap').toBe(true);
    },
  );

  wfCase(
    {
      id: 'IMX-020', area: 'import-export', kind: 'workflow',
      title: 'Products: a file that repeats an existing SKU with a new price and a new stock — refused without the option, updated with « Mettre à jour les produits existants »',
      factors: { object: 'products', format: 'xlsx', direction: 'import of a hand-made file', content: 'existing SKU (price 1 000 → 1 200, stock 10 → 25) + one new product', outcome: 'row refused / updated, no duplicate, stock movement' },
      steps: ['Create a product (1 000 DA, 10 in stock)', 'Import an XLSX with the same SKU at 1 200 DA and 25 in stock, plus a new product — option off: read the preview', 'Same import with « Mettre à jour les produits existants »: import', 'Open the product page and its stock movements'],
      expected: 'Option off: the existing SKU is refused « SKU déjà utilisé. », the new product is the only valid row. Option on: 1 product updated, 1 created; the existing product now costs 1 200 DA and has 25 in stock (the file’s stock replaces the current one, with a stock movement of +15); the SKU still exists once.',
      spec: 'docs/specs/03-functional-modules.md (client-list table L77 / L78: « With it on, existing products are updated: the file’s stock replaces the current stock (no movement when identical), no product is created twice »); 04-business-rules.md §2 (SKU unique)',
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const X = await api<{ id: string; sku: string; name: string }>(request, a, 'POST', '/products', { name: `Huile Argan ${m}`, sku: `UPD-ARG-${m}`, price: 1000, stock: 10 });
      const file = makeFile(`produits-maj-${m}`, ['SKU', 'Nom', 'Prix', 'Stock'], [[X.sku, X.name, 1200, 25], [`UPD-NEW-${m}`, `Khôl ${m}`, 650, 12]], 'xlsx');
      const off = await previewProducts(request, a, file);
      for (const r of off.preview?.rows ?? []) rec.seen(`option off — line ${r.row}: ${r.ok ? `valid (${r.action})` : `refused ${r.errors.map((e) => e.code).join(',')}`}`);
      const on = await previewProducts(request, a, file, { updateExisting: true });
      for (const r of on.preview?.rows ?? []) rec.seen(`option on — line ${r.row}: ${r.ok ? `valid (${r.action})` : `refused ${r.errors.map((e) => e.code).join(',')}`}`);
      const done = await commitProducts(request, a, on.jobId);
      const after = await api<{ price: number; stock: number }>(request, a, 'GET', `/products/${X.id}`);
      const sameSku = (await api<{ sku: string }[]>(request, a, 'GET', `/products?q=${m}&pageSize=50`)).filter((p) => p.sku === X.sku).length;
      const moves = await api<{ type: string; quantity: number; reason: string; before: number; after: number }[]>(request, a, 'GET', `/stock/movements?productId=${X.id}`);
      rec.seen(`report: ${JSON.stringify(done.report)}; product now ${after.price} DA, stock ${after.stock}; products with this SKU: ${sameSku}; movements: ${moves.map((x) => `${x.type} ${x.quantity} (${x.reason}) ${x.before}→${x.after}`).join(', ')}`);
      const page = await userPage(browser, a);
      await openScreen(page, `/fr/products/${X.id}`, () => page.getByText(X.name).first());
      await rec.shot(page, 'product-after-update');
      expect(off.preview!.rows.map((r) => r.ok)).toEqual([false, true]);
      expect(off.preview!.rows[0]!.errors[0]!.code).toBe('PRODUCT_SKU_ALREADY_EXISTS');
      expect(on.preview!.rows.map((r) => r.action)).toEqual(['update', 'create']);
      expect(done.report).toMatchObject({ created: 1, updated: 1 });
      expect(after).toMatchObject({ price: 1200, stock: 25 });
      expect(sameSku).toBe(1);
      expect(moves.some((x) => x.before === 10 && x.after === 25), 'a stock movement 10 → 25').toBe(true);
    },
  );

  // =====================================================================================================================
  // Clients, limits, roles
  // =====================================================================================================================

  wfCase(
    {
      id: 'IMX-021', area: 'import-export', kind: 'workflow',
      title: 'Clients export (XLSX and CSV): the columns and the figures of the clients list; there is no clients import',
      factors: { object: 'clients', format: 'xlsx + csv', direction: 'export', content: 'a client with one delivered order (5 600 DA) and one new order · a client with one new order', outcome: 'columns, orders count, amount spent' },
      steps: ['Create client 1 with a delivered order and a new order, client 2 with a new order', 'Clients list filtered on them: export in CSV and in XLSX', 'Compare the files with the clients list', 'Look for a clients import'],
      expected: 'Both files have the columns name, phone, e-mail, source, orders, spent, last order, risk, tags and one line per client; orders and spent equal the clients list (client 1: 2 orders, 5 600 DA spent; client 2: 1 order, 0 DA); CSV and XLSX agree.',
      spec: 'docs/specs/06-api.md §7 (« Clients: name, phone, email, source, orders, spent, last order, tags »); 03-functional-modules.md CLI-05 and UX-094 (column « Risque »)',
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const one = await seedHome(request, `Farida Fidèle ${m}`, { items: [{ productId: shop.perfume.id, quantity: 2 }], status: 'confirmed' });
      const r = await tryApi(request, a, 'POST', `/orders/${one.id}/deliver`, {}, { 'Idempotency-Key': randomUUID() });
      expect(r.status, `deliver: ${JSON.stringify(r.error)}`).toBeLessThan(300);
      await newOrder(request, a, { client: { name: `Farida Fidèle ${m}`, phone: one.client.phone }, items: [{ productId: shop.perfume.id, quantity: 1 }], delivery: { wilayaId: 16, communeId: shop.commune16.id, isStopdesk: false, address: HOME_ADDRESS } });
      await seedHome(request, `Yacine Nouveau ${m}`);
      const list = await until(() => api<{ name: string; phone: string; orderCount: number; totalSpent: number; source: string }[]>(request, a, 'GET', `/clients?q=${m}`), (l) => l.some((c) => c.totalSpent > 0), { timeoutMs: 20_000 });
      const csv = (await exportOf(request, a, `/clients/export?q=${m}`, 'csv')).table;
      const xlsx = (await exportOf(request, a, `/clients/export?q=${m}`, 'xlsx')).table;
      rec.seen(`clients list: ${list.map((c) => `${c.name.replace(` ${m}`, '')}: ${c.orderCount} orders, ${c.totalSpent} DA`).join(' · ')}`);
      rec.seen(`CSV columns: ${csv.headers.join(' | ')}`);
      for (const row of csv.rows) rec.seen(`CSV: ${csv.headers.map((h) => row[h]).join(' | ')}`);
      const noImport = await tryApi(request, a, 'POST', '/clients/import', {});
      const page = await userPage(browser, a);
      await openScreen(page, `/fr/clients?q=${m}`, () => page.getByText(`Farida Fidèle ${m}`).first());
      const importLink = await page.getByRole('link', { name: 'Importer' }).or(page.getByRole('button', { name: 'Importer' })).count();
      rec.seen(`clients import: API POST /clients/import → HTTP ${noImport.status}; « Importer » on the clients screen: ${importLink ? 'present' : 'absent'}; « Exporter »: ${(await page.getByRole('button', { name: 'Exporter' }).count()) ? 'present' : 'absent'}`);
      rec.note('There is no clients import in the product (no screen, no endpoint): clients come from orders, conversations or the client form. The assignment factor « clients » is therefore export only.');
      await rec.shot(page, 'clients-list');
      const problems: string[] = [];
      for (const c of list) {
        for (const [name, t] of [['CSV', csv], ['XLSX', xlsx]] as const) {
          const row = t.rows.find((x) => x['Téléphone'] === c.phone);
          if (!row) problems.push(`${name}: ${c.name} missing`);
          else if (row['Nom'] !== c.name || row['Commandes + ventes'] !== String(c.orderCount) || row['Dépensé (DA)'] !== String(c.totalSpent)) problems.push(`${name} ${c.name}: orders « ${row['Commandes + ventes']} », spent « ${row['Dépensé (DA)']} » (list: ${c.orderCount}, ${c.totalSpent})`);
        }
      }
      expect(csv.headers).toEqual(['Nom', 'Téléphone', 'E-mail', 'Source', 'Commandes + ventes', 'Dépensé (DA)', 'Dernière commande', 'Risque', 'Étiquettes']);
      expect(xlsx.headers).toEqual(csv.headers);
      expect(csv.rows.length).toBe(2);
      expect(problems, 'export lines that differ from the clients list').toEqual([]);
      const first = list.find((c) => c.name.startsWith('Farida'))!;
      expect({ orders: first.orderCount, spent: first.totalSpent }).toEqual({ orders: 2, spent: 5600 });
    },
  );

  wfCase(
    {
      id: 'IMX-022', area: 'import-export', kind: 'workflow',
      title: 'Import limits and unreadable files: wrong file type, columns not recognised, 2 001 product rows, 1 001 order rows, a file with headers only',
      factors: { object: 'orders + products', format: 'png · csv', direction: 'import, on the screens', content: 'picture renamed · unknown column names · 2 001 products · 1 001 orders · no data row', outcome: 'message shown, nothing imported' },
      steps: ['Orders › Importer: choose a PNG picture', 'Orders › Importer: drop a CSV whose columns are « a, b, c »', 'Products › Importer: drop a CSV of 2 001 products', 'Send a CSV of 1 001 orders and a CSV with only the header line'],
      expected: 'The picture is refused « Format non supporté. » before any upload. The unknown columns open the column-matching step with « Colonnes manquantes : … » and nothing can be imported until the required columns are matched. The 2 001-row products file is refused « Max 5 Mo et 2 000 lignes. ». (Orders: the screen announces 1 000 rows max — what a 1 001-row file and an empty file answer is recorded.)',
      spec: 'docs/specs/03-functional-modules.md CAT-06 (≤ 5 MB, ≤ 2000 rows); 11-error-catalogue.md UPLOAD_TYPE_INVALID, IMPORT_TOO_LARGE, IMPORT_COLUMNS_MISSING; 04-business-rules.md §21 « Import orders » (same wizard as CAT-06)',
    },
    async ({ browser, request, rec, info }) => {
      info.setTimeout(300_000);
      const m = mark();
      const page = await userPage(browser, a);
      await openScreen(page, '/fr/orders/import', () => page.getByTestId('order-import-dropzone'));
      rec.seen(`orders import screen: ${(await mainText(page, 400)).slice(0, 330)}`);
      await page.getByTestId('order-import-file').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('not a table') });
      await expect(page.getByTestId('order-import-error')).toBeVisible({ timeout: 30_000 });
      const png = { code: await page.getByTestId('order-import-error').getAttribute('data-code'), text: (await page.getByTestId('order-import-error').innerText()).trim() };
      rec.seen(`PNG picture: ${png.code} « ${png.text} »`);
      await rec.shot(page, 'wrong-file-type');

      const unknown = await importOrdersOnScreen(page, makeFile(`colonnes-${m}`, ['a', 'b', 'c'], [['x', 'y', 'z']]));
      const mappingText = (await page.getByTestId('order-import-mapping').innerText().catch(() => '')).replace(/\s+/g, ' ');
      const saveDisabled = await page.getByTestId('order-import-mapping-save').isDisabled().catch(() => null);
      rec.seen(`columns « a, b, c »: ${unknown}; ${mappingText.slice(0, 260)}; « Continuer » ${saveDisabled ? 'greyed' : 'active'}`);
      await rec.shot(page, 'columns-to-match');

      const big = makeFile(`produits-2001-${m}`, ['Nom', 'Prix'], Array.from({ length: 2001 }, (_, i) => [`Produit ${m} ${i + 1}`, 100]));
      await openScreen(page, '/fr/products/import', () => page.getByTestId('import-dropzone'));
      await page.getByTestId('import-file-input').setInputFiles(big);
      await expect(page.getByTestId('import-error')).toBeVisible({ timeout: 120_000 });
      const tooLarge = { code: await page.getByTestId('import-error').getAttribute('data-code'), text: (await page.getByTestId('import-error').innerText()).trim() };
      rec.seen(`2 001 product rows: ${tooLarge.code} « ${tooLarge.text} »`);
      await rec.shot(page, 'products-too-many-rows');

      const many = makeFile(`commandes-1001-${m}`, ORDER_HEADERS, Array.from({ length: 1001 }, (_, i) => [`Client Masse ${m}`, `05${String(50_000_000 + i).padStart(8, '0')}`, '16', '', HOME_ADDRESS, `${shop.service.sku}×1`]));
      const up = await uploadOrders(request, a, many);
      const job = up.jobId ? await waitJob(request, a, up.jobId) : null;
      rec.seen(`1 001 order rows: upload HTTP ${up.status}${up.error ? ` ${up.error.code}` : ''}; analysis ${job?.status ?? '—'}${job?.error ? ` ${job.error.code} « ${job.error.message} »` : ''}`);
      if (job?.error?.code === 'IMPORT_TOO_LARGE') rec.note(`Orders import: the screen says « 1000 lignes max » but a 1 001-row file is refused with « ${job.error.message} » — the message quotes the products limit (2 000 rows), not the orders limit (1 000).`);
      const empty = await uploadOrders(request, a, makeFile(`commandes-vides-${m}`, ORDER_HEADERS, []));
      const emptyJob = empty.jobId ? await waitJob<OrderPreview>(request, a, empty.jobId) : null;
      rec.seen(`header line only: upload HTTP ${empty.status}; analysis ${emptyJob?.status ?? '—'}${emptyJob?.error ? ` ${emptyJob.error.code} « ${emptyJob.error.message} »` : ''}; stage ${emptyJob?.result?.stage ?? '—'}`);
      const pOnly = await uploadProducts(request, a, { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('not a table') });
      rec.seen(`PNG sent straight to the products import API: HTTP ${pOnly.status} ${pOnly.error?.code ?? ''} « ${pOnly.error?.message ?? ''} »`);

      expect(png).toEqual({ code: 'UPLOAD_TYPE_INVALID', text: 'Format non supporté.' });
      expect(unknown).toBe('mapping');
      expect(mappingText).toContain('Colonnes manquantes');
      expect(saveDisabled, '« Continuer » is greyed while required columns are not matched').toBe(true);
      expect(tooLarge.code).toBe('IMPORT_TOO_LARGE');
      expect(tooLarge.text.replace(/\s/g, ' ')).toContain('Max 5 Mo et 2 000 lignes.'.replace(/\s/g, ' '));
      expect(pOnly.error?.code).toBe('UPLOAD_TYPE_INVALID');
    },
  );

  wfCase(
    {
      id: 'IMX-023', area: 'import-export', kind: 'workflow',
      title: 'Roles: an Operator can neither import nor export orders, products or clients; the Owner can',
      factors: { object: 'orders + products + clients', format: 'csv', direction: 'import and export', content: 'member with the role Operator vs the Owner', outcome: 'buttons shown, answers of the server' },
      steps: ['Invite a member with the role « Opérateur » and log in as that member', 'Open Orders: look for « Importer » and « Exporter »; open /orders/import directly', 'Ask the server for an orders export, an orders import, a products import and a clients export as the operator', 'Same requests as the Owner'],
      expected: 'The Operator sees neither « Importer » nor « Exporter » on the orders list, the import screen is not offered to him, and the server answers 403 to the four requests. The Owner gets the exports and the import.',
      spec: 'docs/specs/02-actors-roles.md (matrix: catalog import / export, clients export, orders export = Owner and Admin only); 04-business-rules.md §21 « Import orders » (permission orders.import, Admin+)',
    },
    async ({ browser, request, rec }) => {
      const m = mark();
      const team = await cached(request, 'operator', async () => ({ owner: await inviteMember(request, a, 'operator', 'Nadia') }));
      const op = team.owner;
      const file = makeFile(`commandes-role-${m}`, ORDER_HEADERS, [[`Client Role ${m}`, phone(), '16', '', HOME_ADDRESS, `${shop.perfume.sku}×1`]]);
      const asOp = {
        ordersExport: (await tryApi(request, op, 'GET', '/orders/export?format=csv')).status,
        ordersImport: (await uploadOrders(request, op, file)).status,
        productsImport: (await uploadProducts(request, op, makeFile(`produits-role-${m}`, ['Nom', 'Prix'], [[`Produit Role ${m}`, 100]]))).status,
        productsExport: (await tryApi(request, op, 'GET', '/products/export?format=csv')).status,
        clientsExport: (await tryApi(request, op, 'GET', '/clients/export?format=csv')).status,
      };
      const asOwner = {
        ordersExport: (await tryApi(request, a, 'GET', '/orders/export?format=csv')).status,
        ordersImport: (await uploadOrders(request, a, file)).status,
        productsExport: (await tryApi(request, a, 'GET', '/products/export?format=csv')).status,
        clientsExport: (await tryApi(request, a, 'GET', '/clients/export?format=csv')).status,
      };
      rec.seen(`operator: ${JSON.stringify(asOp)}`);
      rec.seen(`owner: ${JSON.stringify(asOwner)}`);
      const page = await userPage(browser, op);
      await openScreen(page, '/fr/orders', () => page.getByTestId('orders-kpis'));
      const buttons = { importer: await page.getByRole('link', { name: 'Importer', exact: true }).count(), exporter: await page.getByRole('button', { name: 'Exporter', exact: true }).count() };
      rec.seen(`operator on the orders list: « Importer » ${buttons.importer ? 'shown' : 'absent'}, « Exporter » ${buttons.exporter ? 'shown' : 'absent'}`);
      await rec.shot(page, 'operator-orders-list');
      await page.goto('/fr/orders/import');
      await page.waitForTimeout(3000);
      const dropzone = await page.getByTestId('order-import-dropzone').count();
      rec.seen(`operator on /orders/import: ${dropzone ? 'the drop zone is shown' : 'no drop zone'} — ${(await mainText(page, 240))}`);
      await rec.shot(page, 'operator-import-screen');
      expect(asOp).toEqual({ ordersExport: 403, ordersImport: 403, productsImport: 403, productsExport: 403, clientsExport: 403 });
      expect(asOwner).toEqual({ ordersExport: 202, ordersImport: 202, productsExport: 202, clientsExport: 202 });
      expect(buttons).toEqual({ importer: 0, exporter: 0 });
      expect(dropzone).toBe(0);
    },
  );
});
