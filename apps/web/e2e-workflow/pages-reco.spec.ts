// Workflow test 20/12/2026 — area « screens »: known client points that live on screens.
//   PGR-001…012  row 104 · PV-03 D4   the page each order came from (orders list, « Page » filter, order page, export)
//   PGR-013…022  row 86               recommendations on the merchant side (cross-sell rules, stock advice, history)
//   PGR-023      PV-03 D2 · row 55    what the product screens say « pour l'IA » (question, no rule asserted)
//   PGR-024…026  PV-01 R6             amounts and phones in the Arabic interface read left to right (OUR screens only)
// Real API + worker, fake Meta / fake AI. Three shops per run (see support/pages-reco.ts) and one platform admin, who
// validates the products (on this platform every product waits for a super admin before the AI may show it).
import { test, type Page, type Route } from '@playwright/test';
import type { Account } from '../e2e/support/m1';
import { reply } from '../e2e/support/m3-inbox';
import { inject, messagesOf, waitAiMessages } from '../e2e/support/m4-real';
import { sql } from '../e2e/support/m10-help';
import { expect, mainText, until, userPage, wfCase } from './support/kit';
import {
  api,
  approve,
  customerWrites,
  emptyShop,
  keepJob,
  listWithTotal,
  mainShop,
  mkOrder,
  mkProduct,
  numbersOnScreen,
  numbersText,
  ok,
  openOrders,
  openScreen,
  orderFromPage,
  orderRow,
  ordersExport,
  originOrders,
  runJob,
  said,
  sideShop,
  textOf,
  tidy,
  waitJob,
  type Json,
  type MainShop,
  type Origin,
} from './support/pages-reco';

const ROW104 = 'row 104 · PV-03 D4';
const SPEC104 = 'docs/specs/03-functional-modules.md, row 02/12 « The page of each order » (client row 104); docs/audit/2026-12-20-workflow-test/00-known-points.md §2';
const SPEC86 = 'docs/specs/03-functional-modules.md §13 REC-01…03 and row 29/11 « Générer that finds nothing says why »';
const SPEC_ADVICE = 'docs/specs/08-web-screens.md GDS-10 (rule cards, job banner, applied state); docs/specs/04-business-rules.md §20 (regenerate ≤ 1 / 10 min)';
const platformShort = (p: string) => (p === 'instagram' ? 'IG' : 'FB');
const labelOf = (o: Origin) => (o.channel ? `${platformShort(o.channel.platform)} · ${o.channel.name}` : null);
const WIDE = { width: 1920, height: 1080 };
const LAPTOP = { width: 1440, height: 900 };

// no serial mode: cases are independent (each one builds or reads its own data inside the shops of the run)
test.describe('Screens: page of an order, recommendations, AI availability, Arabic numbers', () => {
  let shop: MainShop;
  let origins: Origin[];
  let pageNames: string[];
  test.beforeAll(async ({ request }) => {
    test.setTimeout(600_000);
    shop = await mainShop(request);
    origins = await originOrders(request);
    pageNames = [shop.fb1.name, shop.fb2.name, shop.ig.name];
  });
  const origin = (key: Origin['key']) => origins.find((o) => o.key === key)!;
  const fromPages = () => origins.filter((o) => o.channel && o.order);
  const noPage = () => origins.filter((o) => !o.channel);
  /** the page name written anywhere in the row of an order without page? (must be none) */
  const anyPageIn = (text: string) => pageNames.find((n) => text.includes(n)) ?? null;

  /* ================================================================ row 104 · PV-03 D4: the page of each order ==== */
  const WIDTHS = [
    { id: 'PGR-001', viewport: WIDE, screen: 'wide desktop screen (1920 px)', place: 'in the SOURCE column', where: /^source$/i },
    { id: 'PGR-002', viewport: LAPTOP, screen: 'laptop screen (1440 px)', place: 'in the « N° · DATE » cell, under the order number (the SOURCE column gives way below 1536 px)', where: /^n°/i },
    { id: 'PGR-003', viewport: { width: 1024, height: 768 }, screen: 'small laptop / tablet (1024 px)', place: 'in the « N° · DATE » cell, under the order number (the SOURCE column gives way below 1536 px)', where: /^n°/i },
    { id: 'PGR-004', viewport: { width: 390, height: 844 }, screen: 'phone (390 px)', place: 'on the card of the order', where: /^card$/ },
  ];
  for (const w of WIDTHS) {
    wfCase(
      {
        id: w.id, area: 'screens', kind: 'works', point: ROW104, title: `Orders list on a ${w.screen}: the page of each order, 2 Facebook pages + Instagram connected`,
        factors: { pagesConnected: '2 Facebook pages + 1 Instagram account', orderOrigin: 'conversation of page A / of page B / of Instagram / typed by hand without conversation / imported file', screenWidth: `${w.viewport.width} px`, whereItShows: 'orders list' },
        steps: ['Connect 2 Facebook pages and their Instagram account (fake pages)', 'Create one order from a conversation of each page, one order by hand with no conversation, one order by importing a file', `Open « Commandes » on a ${w.screen}`, 'Read the row of each of the 5 orders'],
        expected: `The three orders that come from a conversation show their page (« FB · <page name> », « IG · <account> ») ${w.place}. The order typed by hand and the imported order show no page.`,
        spec: SPEC104,
      },
      async ({ browser, rec }) => {
        const page = await userPage(browser, shop.owner, { viewport: w.viewport });
        await openOrders(page, '', origin('fb1').order!.id);
        const views = [];
        for (const o of origins) {
          if (!o.order) {
            rec.note(`${o.what}: not created (${o.why}) — this origin is not checked here`);
            continue;
          }
          const v = await orderRow(page, o.order.id, o.channel?.name ?? null);
          views.push({ o, v });
          rec.seen(`${o.key} #${o.order.number} (${o.what}): ${v.present ? `${v.layout}; page label ${v.label ? `« ${v.label} » in ${v.labelIn}${v.cut ? ' — CUT by its box' : ''}, ${v.fontPx} px` : 'NOT shown'}` : 'row not on screen'} — row: ${v.text.slice(0, 230)}`);
        }
        const first = views[0]?.v;
        if (first?.layout === 'table') rec.seen(`columns shown at ${w.viewport.width} px: ${first.columns.join(' · ')}`);
        if (w.viewport.width < 1536) rec.note('The known-points file says the label moves « under the customer\'s name » on a narrow screen; the spec row says « the N° cell below 1536 px … and the phone card ». The place seen is written above.');
        await page.locator(w.viewport.width < 768 ? `a[href$="/orders/${origin('fb1').order!.id}"]` : `tr[data-row="${origin('fb1').order!.id}"]`).first().scrollIntoViewIfNeeded();
        await rec.shot(page, `orders-list-${w.viewport.width}`);
        for (const { o, v } of views) {
          expect(v.present, `${o.key}: the order is in the list`).toBe(true);
          if (o.channel) {
            expect(v.label, `${o.key}: page label`).toBe(labelOf(o));
            expect(v.labelIn ?? 'nowhere', `${o.key}: where the label is`).toMatch(w.where);
          } else expect(anyPageIn(v.text), `${o.key}: no page name in the row`).toBeNull();
        }
      },
    );
  }

  wfCase(
    {
      id: 'PGR-005', area: 'screens', kind: 'works', point: ROW104, title: 'Orders list: the « Page » filter lists the 3 pages and keeps only the orders of the page chosen',
      factors: { pagesConnected: '2 Facebook pages + 1 Instagram account', orderOrigin: 'page A / page B / Instagram / by hand / import', screenWidth: '1440 px', whereItShows: '« Page » filter and its result count' },
      steps: ['Open « Commandes »', 'Open the « Page » filter of the bar and read its choices', 'Choose the first Facebook page: read the rows and the count', 'Choose the Instagram account instead: read the rows and the count'],
      expected: 'A « Page » filter is in the bar with the 2 Facebook pages and the Instagram account. With a page chosen, the list holds exactly the orders that came from a conversation of that page (same count as the orders really created from it); the orders of the other pages, the order typed by hand and the imported order are not listed.',
      spec: SPEC104,
    },
    async ({ browser, request, rec }) => {
      const page = await userPage(browser, shop.owner, { viewport: LAPTOP });
      const all = (await listWithTotal<{ id: string; number: string; channel: { id: string } | null }>(request, shop.owner, '/orders?pageSize=100')).rows;
      const results: { name: string; shown: string[]; wanted: string[]; total: number; summary: string }[] = [];
      let choices = '';
      for (const o of [origin('fb1'), origin('ig')]) {
        await openOrders(page, '', o.order!.id);
        const button = page.getByRole('button', { name: /^Page(\s*\d+)?$/ });
        rec.seen(`« Page » filter button in the bar: ${(await button.count()) ? 'present' : 'ABSENT'}`);
        await expect(button).toBeVisible();
        await button.click();
        const pop = page.locator('[data-radix-popper-content-wrapper]').last();
        await expect(pop.getByText(o.channel!.name)).toBeVisible();
        choices = await textOf(pop);
        if (o.key === 'fb1') await rec.shot(page, 'page-filter-open');
        await pop.getByText(o.channel!.name).click();
        await expect(page).toHaveURL(new RegExp(`channelId=${o.channel!.id}`));
        await page.keyboard.press('Escape');
        const wanted = all.filter((x) => x.channel?.id === o.channel!.id).map((x) => x.number).sort();
        const rows = page.locator('main table tbody tr[data-row]');
        await expect(rows).toHaveCount(wanted.length, { timeout: 30_000 });
        const api2 = await listWithTotal<{ number: string }>(request, shop.owner, `/orders?pageSize=100&channelId=${o.channel!.id}`);
        const ids = await rows.evaluateAll((trs) => trs.map((t) => t.getAttribute('data-row')!));
        const shown = all.filter((x) => ids.includes(x.id)).map((x) => x.number).sort();
        const summary = tidy((await page.locator('main').first().innerText()).split('\n').slice(0, 6).join(' ')).slice(0, 160);
        results.push({ name: o.channel!.name, shown, wanted, total: api2.total, summary });
        rec.seen(`filter « ${o.channel!.name} »: ${shown.length} row(s) on screen [${shown.join(', ')}]; orders really created from that page: ${wanted.length} [${wanted.join(', ')}]; count of the filter (API) ${api2.total}; top of the screen: « ${summary} »`);
        await rec.shot(page, `page-filter-${o.key}`);
      }
      rec.seen(`choices of the « Page » filter: « ${choices} »`);
      for (const n of pageNames) expect(choices, `the filter offers ${n}`).toContain(n);
      for (const r of results) {
        expect(r.shown, `orders listed for ${r.name}`).toEqual(r.wanted);
        expect(r.total, `count for ${r.name}`).toBe(r.wanted.length);
      }
      expect(results[0]!.shown).toContain(origin('fb1').order!.number);
      for (const o of [...noPage(), origin('fb2'), origin('ig')]) if (o.order) expect(results[0]!.shown, `${o.key} is not an order of page A`).not.toContain(o.order.number);
    },
  );

  wfCase(
    {
      id: 'PGR-006', area: 'screens', kind: 'works', point: ROW104, title: 'Orders export (Excel and CSV): the column « Canal » names the page of each order',
      factors: { pagesConnected: '2 Facebook pages + 1 Instagram account', orderOrigin: 'page A / page B / Instagram / by hand / import', screenWidth: '1440 px', whereItShows: 'xlsx export and csv export, column « Canal » (« Channel » in English)' },
      steps: ['Open « Commandes » › « Exporter » (the dialog)', 'Export every order in Excel, standard columns', 'Export every order in CSV', 'Read the column « Canal » of the 5 orders in both files'],
      expected: 'Both files have a column « Canal ». It holds the page name for the three orders that come from a conversation, and it is empty for the order typed by hand and for the imported order.',
      spec: SPEC104,
    },
    async ({ browser, request, rec }) => {
      const page = await userPage(browser, shop.owner, { viewport: LAPTOP });
      await openOrders(page, '', origin('fb1').order!.id);
      await page.getByRole('button', { name: 'Exporter', exact: true }).first().click();
      await expect(page.getByRole('dialog')).toBeVisible();
      rec.seen(`export dialog: « ${(await textOf(page.getByRole('dialog'))).slice(0, 260)} »`);
      await rec.shot(page, 'export-dialog');
      await page.keyboard.press('Escape');
      const found: { format: string; key: string; canal: string | undefined; want: string }[] = [];
      for (const format of ['xlsx', 'csv'] as const) {
        const t = await ordersExport(request, shop.owner, format);
        rec.seen(`${format}: ${t.rows.length} rows; columns: ${t.headers.join(' | ')}`);
        const numberCol = t.headers.find((h) => /^N°/.test(h)) ?? t.headers[0]!;
        for (const o of origins) {
          if (!o.order) continue;
          const row = t.rows.find((r) => (r[numberCol] ?? '').replace('#', '') === o.order!.number);
          found.push({ format, key: o.key, canal: row?.Canal, want: o.channel?.name ?? '' });
          rec.seen(`${format} · ${o.key} #${o.order.number}: Canal = ${row ? `« ${row.Canal ?? '(no such column)'} »` : 'ROW NOT FOUND'}, Source = « ${row?.Source ?? ''} »`);
        }
        expect(t.headers, `${format}: column « Canal »`).toContain('Canal');
      }
      rec.note('The cell holds the page name only (« Boutique Démo 1 »), without « FB » / « IG ».');
      if (found.some((f) => (f.canal ?? '').startsWith("'"))) rec.note("An Instagram account is named « @account »: the export writes it with an apostrophe in front (« '@account »), in the Excel file as well as in the CSV — the files protect every text that starts with = + - @ this way (apps/api/src/modules/jobs/table-file.ts, `safe`).");
      for (const f of found) expect(f.canal, `${f.format} · ${f.key}`).toBe(f.want);
    },
  );

  wfCase(
    {
      id: 'PGR-007', area: 'screens', kind: 'question', point: ROW104, title: 'Order page: what it says about the page the order came from, for each origin',
      factors: { pagesConnected: '2 Facebook pages + 1 Instagram account', orderOrigin: 'page A / page B / Instagram / by hand / import', screenWidth: '1440 px', whereItShows: 'order page' },
      steps: ['Open the page of each of the 5 orders', 'Read the header (status, source, page)'],
      expected: 'No rule asserted (the spec row names the list, the filter and the export). Records what the order page shows about the page of the order.',
      spec: SPEC104,
    },
    async ({ browser, rec }) => {
      const page = await userPage(browser, shop.owner, { viewport: LAPTOP });
      for (const o of origins) {
        if (!o.order) continue;
        await openScreen(page, `/fr/orders/${o.order.id}`, () => page.getByText(o.order!.number).first());
        const head = tidy((await page.locator('main').first().innerText()).split('\n').slice(0, 14).join(' · ')).slice(0, 300);
        const body = (await mainText(page, 4000)).toLowerCase();
        const named = pageNames.find((n) => body.includes(n.toLowerCase())) ?? null; // the pill is written in capitals
        rec.seen(`${o.key} #${o.order.number}: page named on the order page: ${named ? `yes, « ${named} »` : 'no'} — header: « ${head} »`);
        if (['fb1', 'ig', 'manual'].includes(o.key)) await rec.shot(page, `order-page-${o.key}`);
      }
    },
  );

  /** Serves the pages list of the shop reduced to `keep` (the fake Meta account always brings 2 pages + Instagram). */
  const onlyPages = async (page: Page, keep: string[]) => {
    const handler = async (route: Route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      try {
        const res = await route.fetch();
        const json = (await res.json()) as { data: { id: string }[]; meta?: Json };
        const data = json.data.filter((c) => keep.includes(c.id));
        await route.fulfill({ response: res, json: { ...json, data, meta: { ...(json.meta ?? {}), total: data.length } } });
      } catch {
        await route.abort().catch(() => undefined);
      }
    };
    await page.route(/\/api\/v1\/channels(\?[^/]*)?$/, handler);
    return () => page.unroute(/\/api\/v1\/channels(\?[^/]*)?$/, handler);
  };

  wfCase(
    {
      id: 'PGR-008', area: 'screens', kind: 'works', point: ROW104, title: 'Only 1 page connected: no page label in the orders list and no « Page » filter',
      factors: { pagesConnected: '1 Facebook page only (the answer of the pages list is reduced to one page in the browser: the fake Meta account always connects 2 pages + Instagram)', orderOrigin: 'conversation of that page', screenWidth: '1920 px and 1440 px', whereItShows: 'orders list, « Page » filter' },
      steps: ['The shop is shown with a single connected page (pages list reduced to the first Facebook page)', 'Open « Commandes » on a wide screen, then on a laptop screen', 'Read the row of the order that came from that page and the filter bar', 'Then the same with the Facebook page + its Instagram account only (recorded, not judged)'],
      expected: 'With a single page connected, the row of the order shows no page label (the page is obvious) and the bar has no « Page » filter.',
      spec: SPEC104,
    },
    async ({ browser, rec }) => {
      const o = origin('fb1');
      const seen: { width: number; label: string | null; filter: number }[] = [];
      for (const viewport of [WIDE, LAPTOP]) {
        const page = await userPage(browser, shop.owner, { viewport });
        const undo = await onlyPages(page, [shop.fb1.id]);
        try {
          await openOrders(page, '', o.order!.id);
          await page.waitForLoadState('networkidle').catch(() => undefined);
          const v = await orderRow(page, o.order!.id, o.channel!.name);
          const filter = await page.getByRole('button', { name: /^Page(\s*\d+)?$/ }).count();
          seen.push({ width: viewport.width, label: v.label, filter });
          rec.seen(`1 page, ${viewport.width} px: page label ${v.label ? `« ${v.label} » in ${v.labelIn}` : 'not shown'}; « Page » filter ${filter ? 'present' : 'absent'} — row: ${v.text.slice(0, 160)}`);
          await rec.shot(page, `one-page-${viewport.width}`);
        } finally {
          await undo();
        }
      }
      // recorded only: one Facebook page with its Instagram account (what a shop with « one page » often has)
      const page = await userPage(browser, shop.owner, { viewport: LAPTOP });
      const undo = await onlyPages(page, [shop.fb1.id, shop.ig.id]);
      try {
        await openOrders(page, '', o.order!.id);
        await page.waitForLoadState('networkidle').catch(() => undefined);
        const v = await orderRow(page, o.order!.id, o.channel!.name);
        rec.seen(`1 Facebook page + its Instagram account, 1440 px (not judged): page label ${v.label ? `« ${v.label} » in ${v.labelIn}` : 'not shown'}; « Page » filter ${(await page.getByRole('button', { name: /^Page(\s*\d+)?$/ }).count()) ? 'present' : 'absent'}`);
        rec.note('The Instagram account linked to a Facebook page counts as a second page: a shop with one Facebook page and its Instagram sees the label and the filter.');
      } finally {
        await undo();
      }
      for (const s of seen) {
        expect(s.label, `${s.width} px: no page label`).toBeNull();
        expect(s.filter, `${s.width} px: no « Page » filter`).toBe(0);
      }
    },
  );

  wfCase(
    {
      id: 'PGR-009', area: 'screens', kind: 'works', point: ROW104, title: 'The page label stays when the list is filtered, compacted, on a status tab or in Arabic',
      factors: { pagesConnected: '2 Facebook pages + 1 Instagram account', orderOrigin: 'conversation of page A (order typed by a member from the inbox)', screenWidth: '1920 px and 1440 px', whereItShows: 'orders list with: filter Source = Manuel · tab « Nouvelles » · compact density · Arabic interface' },
      steps: ['Open « Commandes » with the filter « Source : Manuel »', 'Then on the tab « Nouvelles »', 'Then with the compact density', 'Then in Arabic', 'Each time on a wide screen and on a laptop screen: read the row of the order that came from page A'],
      expected: 'In every one of these views the order still shows « FB · <page name> »: in the SOURCE column on the wide screen, in the « N° · DATE » cell on the laptop screen.',
      spec: SPEC104,
    },
    async ({ browser, rec }) => {
      const o = origin('fb1');
      const views = [
        { what: 'filter Source = Manuel', query: 'source=manual', locale: 'fr' },
        { what: 'tab « Nouvelles »', query: 'tab=new', locale: 'fr' },
        { what: 'compact density', query: 'density=compact', locale: 'fr' },
        { what: 'Arabic interface', query: '', locale: 'ar' },
      ];
      const out: { what: string; width: number; label: string | null; labelIn: string | null }[] = [];
      for (const viewport of [WIDE, LAPTOP]) {
        const page = await userPage(browser, shop.owner, { viewport });
        for (const v of views) {
          await openOrders(page, v.query, o.order!.id, v.locale);
          const r = await orderRow(page, o.order!.id, o.channel!.name);
          out.push({ what: v.what, width: viewport.width, label: r.label, labelIn: r.labelIn });
          rec.seen(`${v.what}, ${viewport.width} px: page label ${r.label ? `« ${r.label} » in « ${r.labelIn} »${r.cut ? ' — CUT' : ''}` : 'NOT shown'}`);
          if (v.query === 'source=manual' || v.locale === 'ar') await rec.shot(page, `label-${v.locale === 'ar' ? 'arabic' : 'source-manual'}-${viewport.width}`);
        }
      }
      for (const r of out) expect(r.label ?? '', `${r.what}, ${r.width} px`).toContain(o.channel!.name);
    },
  );

  wfCase(
    {
      id: 'PGR-010', area: 'screens', kind: 'question', point: ROW104, title: 'Wide screen with the SOURCE column switched off in « Affichage »: is the page of the order still written somewhere?',
      factors: { pagesConnected: '2 Facebook pages + 1 Instagram account', orderOrigin: 'conversation of page A', screenWidth: '1920 px', whereItShows: 'orders list, column « Source » hidden by the member' },
      steps: ['Open « Commandes » on a wide screen', 'Open « Affichage : densité et colonnes » and untick « Source »', 'Read the row of the order that came from page A'],
      expected: 'No rule asserted: the spec puts the label in the SOURCE column on a wide screen and says nothing of a hidden column. Records whether the page of the order is still visible.',
      spec: SPEC104,
    },
    async ({ browser, rec }) => {
      const o = origin('fb1');
      const page = await userPage(browser, shop.owner, { viewport: WIDE });
      await openOrders(page, '', o.order!.id);
      const before = await orderRow(page, o.order!.id, o.channel!.name);
      await page.getByRole('button', { name: 'Affichage : densité et colonnes' }).click();
      await page.getByRole('menuitemcheckbox', { name: /^Source$/i }).click();
      await page.keyboard.press('Escape');
      await expect(page).toHaveURL(/hide=source/);
      const after = await until(() => orderRow(page, o.order!.id, o.channel!.name), (v) => !v.columns.some((c) => /^source$/i.test(c)), { timeoutMs: 10_000 });
      rec.seen(`before: columns ${before.columns.join(' · ')}; label « ${before.label} » in « ${before.labelIn} »`);
      rec.seen(`after unticking « Source »: columns ${after.columns.join(' · ')}; page label ${after.label ? `« ${after.label} » in « ${after.labelIn} »` : 'NOT shown anywhere in the row'}; address of the view: ${new URL(page.url()).search}`);
      rec.note('A saved view keeps its hidden columns, so a view saved this way opens without the page of the orders.');
      await rec.shot(page, 'source-column-hidden-1920');
    },
  );

  wfCase(
    {
      id: 'PGR-011', area: 'screens', kind: 'question', point: ROW104, title: 'An order taken by the AI agent on page A: how its row names the page (order put in the AI state directly in the database)',
      factors: { pagesConnected: '2 Facebook pages + 1 Instagram account', orderOrigin: 'conversation of page A, source « IA » — simulated: the fake AI cannot place an order over HTTP, so an order typed from the conversation is switched to source IA + agent in the test database', screenWidth: '1920 px and 1440 px', whereItShows: 'orders list' },
      steps: ['Create an order from a conversation of page A', 'In the test database, mark it as taken by the AI agent of the page', 'Open « Commandes » on a wide screen and on a laptop screen', 'Read its row'],
      expected: 'No rule asserted (simulated state). Records how the row of an AI order names its page at both widths.',
      spec: SPEC104,
    },
    async ({ browser, request, rec }) => {
      const o = await orderFromPage(request, shop.owner, shop.fb1, shop.p.lin.id, 'Yacine IA');
      const n = await sql(`UPDATE "Order" SET "source" = 'ai'::"OrderSource", "agentId" = $1::uuid WHERE "id" = $2::uuid AND "workspaceId" = $3::uuid`, shop.agentId, o.id, shop.owner.workspaceId);
      rec.seen(`order #${o.number} switched to source IA in the database (${n} row)`);
      for (const viewport of [WIDE, LAPTOP]) {
        const page = await userPage(browser, shop.owner, { viewport });
        await openOrders(page, '', o.id);
        const v = await orderRow(page, o.id, shop.fb1.name);
        rec.seen(`${viewport.width} px: page label ${v.label ? `« ${v.label} » in « ${v.labelIn} »${v.cut ? ' — CUT by its box' : ''}` : 'NOT shown'} — row: ${v.text.slice(0, 220)}`);
        await page.locator(`tr[data-row="${o.id}"]`).scrollIntoViewIfNeeded();
        await rec.shot(page, `ai-order-${viewport.width}`);
      }
    },
  );

  wfCase(
    {
      id: 'PGR-012', area: 'screens', kind: 'question', point: ROW104, title: 'One page still connected, two disconnected afterwards: label and « Page » filter',
      factors: { pagesConnected: '3 connected, then the 2nd Facebook page and the Instagram account disconnected (1 page stays connected)', orderOrigin: 'conversation of the connected page / conversation of the page disconnected since', screenWidth: '1920 px and 1440 px', whereItShows: 'orders list, « Page » filter' },
      steps: ['In a second shop: connect the 3 pages, create one order from page A and one from page B', 'Disconnect page B and the Instagram account', 'Open « Commandes » on a wide screen and on a laptop screen', 'Read both rows and the filter bar'],
      expected: 'No rule asserted: the spec says « with several connected pages » and does not say whether a disconnected page counts. Records what is shown.',
      spec: SPEC104,
    },
    async ({ browser, request, rec }) => {
      test.setTimeout(420_000);
      const b = await sideShop(request);
      rec.seen(`pages of the shop after the disconnection: ${b.channelsAfter}`);
      for (const viewport of [WIDE, LAPTOP]) {
        const page = await userPage(browser, b.owner, { viewport });
        await openOrders(page, '', b.orderFb1.id);
        const a1 = await orderRow(page, b.orderFb1.id, b.fb1.name);
        const a2 = await orderRow(page, b.orderFb2.id, b.fb2.name);
        const button = page.getByRole('button', { name: /^Page(\s*\d+)?$/ });
        let choices = 'no « Page » filter';
        if (await button.count()) {
          await button.click();
          choices = `« Page » filter offers: ${await textOf(page.locator('[data-radix-popper-content-wrapper]').last())}`;
          await page.keyboard.press('Escape');
        }
        rec.seen(`${viewport.width} px — order of the connected page: ${a1.label ? `« ${a1.label} » in « ${a1.labelIn} »` : 'no label'}; order of the disconnected page: ${a2.label ? `« ${a2.label} » in « ${a2.labelIn} »` : 'no label'}; ${choices}`);
        await rec.shot(page, `one-connected-two-disconnected-${viewport.width}`);
      }
    },
  );

  /* ================================================================ row 86: recommendations, merchant side ==== */
  type Rule = { id: string; product: { id: string; name: string }; recommended: { id: string; name: string }; type: string; discount: number | null; score: number; reason: string | null; source: string; isActive: boolean };
  const rulesOf = async (request: Parameters<typeof api>[0], a: Account) => (await listWithTotal<Rule>(request, a, '/recommendations?pageSize=100')).rows;
  const ruleText = (r: Rule) => `${r.product.name} → ${r.recommended.name} [${r.type}${r.discount ? ` -${r.discount}` : ''}, score ${r.score}, ${r.source}, ${r.isActive ? 'active' : 'off'}${r.reason ? `, « ${r.reason} »` : ''}]`;
  const toast = (page: Page, text: string | RegExp) => page.locator('[data-toast]').filter({ hasText: text });
  /** Clicks « Générer » of « Ventes croisées » once per run and shop (1 / 10 min), then shows the job banner. */
  const crossGenerate = async (page: Page, name: string, rec: { note: (t: string) => void }) => {
    await openScreen(page, '/fr/recommendations?view=cross', () => page.getByTestId('cross-generate'));
    const known = runJob(name);
    if (known) {
      rec.note('« Générer » was already clicked for this shop earlier in this run (1 analysis per 10 minutes): the banner of that analysis is opened again.');
      await openScreen(page, `/fr/recommendations?view=cross&job=${known}`, () => page.getByTestId('cross-job'));
    } else {
      await page.getByTestId('cross-generate').click();
      await expect(page).toHaveURL(/job=/, { timeout: 30_000 });
      keepJob(name, new URL(page.url()).searchParams.get('job')!);
    }
    await expect(page.getByTestId('cross-job')).toContainText(/recommandations générées|échoué/i, { timeout: 120_000 });
    return textOf(page.getByTestId('cross-job'));
  };

  wfCase(
    {
      id: 'PGR-013', area: 'screens', kind: 'works', point: 'row 86', title: 'Recommandations › Ventes croisées › « Générer » on 10 products in 2 categories with orders that buy products together',
      factors: { catalogue: '10 validated products in 2 categories (5 robes 5 000–14 000 DA, 5 parfums 2 500–6 000 DA); 2 orders hold « Robe kabyle » + « Parfum musc »; 1 order holds « Robe satin » + « Parfum ambre »; « Parfum jasmin » and « Parfum rose » share 3 keywords', type: 'related product (vente croisée) and higher version (montée en gamme), generated', decision: 'generate' },
      steps: ['Open « Recommandations » › « Ventes croisées »', 'Click « Générer » and wait for the banner', 'Read the rules listed'],
      expected: 'The banner ends with « N recommandations générées ». Rules found: « Robe kabyle » ↔ « Parfum musc » as « Vente croisée » (bought together in 2 orders), « Robe lin » → « Robe été » as « Montée en gamme » (same category, 10 % to 2 times the price), « Parfum rose » → « Parfum jasmin » as « Vente croisée » (keywords in common). No rule for « Robe satin » ↔ « Parfum ambre » (together in 1 order only), none from « Robe lin » to « Robe soirée » or « Robe kabyle » (more than twice its price), no « Montée en gamme » between a robe and a parfum. Generated rules are « Automatique » and active.',
      spec: SPEC86,
    },
    async ({ browser, request, rec }) => {
      const page = await userPage(browser, shop.owner, { viewport: LAPTOP });
      const banner = await crossGenerate(page, 'cross-main', rec);
      rec.seen(`banner: « ${banner} »`);
      const rules = await rulesOf(request, shop.owner);
      const mine = new Set(Object.values(shop.p).map((x) => x.id));
      const gen = rules.filter((r) => mine.has(r.product.id) && mine.has(r.recommended.id) && r.source === 'rules');
      rec.seen(`${gen.length} generated rule(s): ${gen.map(ruleText).join(' ; ')}`);
      await expect(page.locator('main table tbody tr').first()).toBeVisible({ timeout: 30_000 });
      const rowsText = await page.locator('main table tbody tr').evaluateAll((trs) => trs.map((t) => (t as HTMLElement).innerText.replace(/\s+/g, ' ').trim()));
      rec.seen(`first rows on screen: ${rowsText.slice(0, 4).join(' ‖ ')}`);
      rec.seen(`tiles: « ${await textOf(page.getByTestId('cross-kpis'))} »`);
      const perSource = new Map<string, number>();
      for (const r of gen) perSource.set(r.product.name, (perSource.get(r.product.name) ?? 0) + 1);
      rec.seen(`rules per source product: ${[...perSource].map(([n, c]) => `${n} ${c}`).join(', ')}`);
      await rec.shot(page, 'cross-sell-generated', { fullPage: true });
      const has = (from: { id: string }, to: { id: string }, type?: string) => gen.find((r) => r.product.id === from.id && r.recommended.id === to.id && (!type || r.type === type));
      const p = shop.p;
      expect(banner).toMatch(/recommandations générées/);
      expect(has(p.kabyle, p.musc, 'cross_sell'), 'Robe kabyle → Parfum musc, vente croisée').toBeTruthy();
      expect(has(p.musc, p.kabyle, 'cross_sell'), 'Parfum musc → Robe kabyle, vente croisée').toBeTruthy();
      expect(has(p.kabyle, p.musc, 'cross_sell')?.reason ?? '').toMatch(/Achetés ensemble 2 fois/);
      expect(has(p.lin, p.ete, 'up_sell'), 'Robe lin → Robe été, montée en gamme').toBeTruthy();
      expect(has(p.rose, p.jasmin, 'cross_sell'), 'Parfum rose → Parfum jasmin, vente croisée (mots-clés)').toBeTruthy();
      expect(has(p.rose, p.jasmin, 'cross_sell')?.reason ?? '').toMatch(/mots-clés en commun/);
      expect(has(p.satin, p.ambre) ?? has(p.ambre, p.satin), 'no rule for a pair bought together once').toBeFalsy();
      expect(has(p.lin, p.soiree) ?? has(p.lin, p.kabyle), 'no higher version above twice the price').toBeFalsy();
      const robes = new Set([p.kabyle, p.satin, p.ete, p.soiree, p.lin].map((x) => x.id));
      expect(gen.filter((r) => r.type === 'up_sell' && robes.has(r.product.id) !== robes.has(r.recommended.id)).map(ruleText), 'no « montée en gamme » across categories').toEqual([]);
      expect(gen.filter((r) => !r.isActive).map(ruleText), 'generated rules are active').toEqual([]);
      expect(rowsText.some((t) => t.includes('Robe kabyle') && t.includes('Parfum musc') && /Vente croisée/i.test(t)), 'the pair is listed on screen as « Vente croisée »').toBe(true);
      expect(rowsText.filter((t) => /Automatique/i.test(t)).length, 'rows marked « Automatique »').toBeGreaterThan(0);
    },
  );

  wfCase(
    {
      id: 'PGR-014', area: 'screens', kind: 'works', point: 'row 86', title: '« Générer » on 2 unrelated products says why nothing was found; a second click within 10 minutes is refused',
      factors: { catalogue: '2 validated products, no category, no keyword, never ordered together', type: 'generated rules', decision: 'generate twice' },
      steps: ['In a shop with 2 products only, open « Recommandations » › « Ventes croisées »', 'Click « Générer » and wait for the banner', 'Click « Générer » again at once'],
      expected: 'The banner says « 0 recommandations générées » and explains: « Aucune paire trouvée. L\'analyse s\'appuie sur trois sources : … ». The list stays empty (« Aucune règle de vente croisée »). The second click is refused with « Régénération possible dans … (1 fois / 10 min) ».',
      spec: `${SPEC86}; docs/specs/04-business-rules.md §20 (RECO_RATE_LIMITED)`,
    },
    async ({ browser, request, rec }) => {
      test.setTimeout(420_000);
      const b = await sideShop(request);
      const page = await userPage(browser, b.owner, { viewport: LAPTOP });
      const banner = await crossGenerate(page, 'cross-side', rec);
      const none = (await page.getByTestId('cross-job-none').count()) ? await textOf(page.getByTestId('cross-job-none')) : '';
      rec.seen(`banner: « ${banner} »; explanation: « ${none} »`);
      const rules = await rulesOf(request, b.owner);
      rec.seen(`rules of the shop: ${rules.length ? rules.map(ruleText).join(' ; ') : 'none'}; list on screen: « ${(await mainText(page, 900)).slice(-260)} »`);
      await rec.shot(page, 'cross-sell-nothing-found');
      await page.getByTestId('cross-generate').click();
      const refusal = toast(page, /Régénération possible/);
      const refused = await refusal.first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
      rec.seen(`second click: ${refused ? `refused, « ${await textOf(refusal.first())} »` : `no refusal message; address ${new URL(page.url()).search}`}`);
      if (refused && /dans \d+ \(/.test(await textOf(refusal.first()))) rec.note('The refusal gives the waiting time as a bare number of seconds (« dans 598 (1 fois / 10 min) »), with no unit; the hint of the greyed button of the stock advice says « dans 10 min ».');
      await rec.shot(page, 'cross-sell-second-click');
      expect(banner).toMatch(/0 recommandations générées/);
      expect(none).toMatch(/Aucune paire trouvée\. L.analyse s.appuie sur trois sources/);
      expect(rules.filter((r) => r.source === 'rules')).toHaveLength(0);
      expect(refused, 'second click within 10 minutes refused with the waiting time').toBe(true);
    },
  );

  /** Opens « + Règle manuelle » and picks the two products. */
  const openRuleDialog = async (page: Page, a: { id: string; name: string }, b: { id: string; name: string }) => {
    await openScreen(page, '/fr/recommendations?view=cross&rule=new', () => page.getByTestId('rule-dialog'));
    const dlg = page.getByTestId('rule-dialog');
    for (const [field, p] of [['product', a], ['recommended', b]] as const) {
      await dlg.locator(`#rule-${field}`).fill(p.name);
      await page.getByTestId('gds-product-results').locator(`[data-product="${p.id}"]`).click();
    }
    return dlg;
  };
  const submitRule = (page: Page) => page.getByRole('dialog').getByTestId('dialog-submit').click();
  const ruleRow = (page: Page, name: string) => page.locator('main table tbody tr').filter({ hasText: name }).first();
  const pair = async (request: Parameters<typeof api>[0]) => [await mkProduct(request, shop.owner, { name: 'Sac cuir', price: 5_200 }), await mkProduct(request, shop.owner, { name: 'Pochette soirée', price: 1_900 })] as const;

  wfCase(
    {
      id: 'PGR-015', area: 'screens', kind: 'works', point: 'row 86', title: 'Manual rule « related product » (vente croisée), then switched off',
      factors: { catalogue: '2 products created for the case', type: 'related product (vente croisée), manual', decision: 'ignore: switch the rule off' },
      steps: ['Open « Recommandations » › « Ventes croisées » › « + Règle manuelle »', 'Choose the product and the recommended product, keep « Vente croisée », type a reason, save', 'Read the row', 'Switch the rule off with its switch'],
      expected: 'The rule is saved (« Règle ajoutée ») and listed « <product> → <recommended> », « Vente croisée », « Manuelle », active. Switched off, it stays in the list, inactive, and the tile « règles actives » counts one less.',
      spec: SPEC86,
    },
    async ({ browser, request, rec }) => {
      const [a, b] = await pair(request);
      const page = await userPage(browser, shop.owner, { viewport: LAPTOP });
      const dlg = await openRuleDialog(page, a, b);
      await dlg.getByLabel("Raison affichée à l'IA").fill('souvent achetés ensemble');
      await rec.shot(page, 'rule-dialog-cross-sell');
      await submitRule(page);
      const added = await toast(page, 'Règle ajoutée').first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
      const row = ruleRow(page, b.name);
      await expect(row).toBeVisible({ timeout: 20_000 });
      const before = await textOf(row);
      const activeBefore = ok(await api<{ active: number }>(request, shop.owner, 'GET', '/recommendations/stats'), 'stats').active;
      rec.seen(`saved: toast « Règle ajoutée » ${added ? 'shown' : 'NOT shown'}; row: « ${before} »; active rules ${activeBefore}`);
      await row.getByRole('switch').click();
      await expect(row.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
      const rule = (await rulesOf(request, shop.owner)).find((r) => r.product.id === a.id && r.recommended.id === b.id);
      const activeAfter = ok(await api<{ active: number }>(request, shop.owner, 'GET', '/recommendations/stats'), 'stats').active;
      rec.seen(`switched off: rule ${rule ? ruleText(rule) : 'NOT FOUND'}; active rules ${activeAfter}; row: « ${await textOf(row)} »`);
      await rec.shot(page, 'rule-cross-sell-off');
      expect(added).toBe(true);
      expect(before).toContain(a.name);
      expect(before).toMatch(/Vente croisée/i);
      expect(before).toMatch(/Manuelle/i);
      expect(rule?.type).toBe('cross_sell');
      expect(rule?.isActive).toBe(false);
      expect(activeAfter).toBe(activeBefore - 1);
    },
  );

  wfCase(
    {
      id: 'PGR-016', area: 'screens', kind: 'works', point: 'row 86', title: 'Manual rule « higher version » (montée en gamme), then edited',
      factors: { catalogue: '2 products created for the case', type: 'higher version (montée en gamme), manual', decision: 'edit: change the score and the reason' },
      steps: ['« + Règle manuelle »: choose the two products, choose « Montée en gamme (up-sell) », save', 'Open « Actions » › « Modifier » on its row', 'Type a score of 150, save: read the message', 'Type 65 and another reason, save'],
      expected: 'The rule is listed as « Montée en gamme », « Manuelle ». A score of 150 is not saved (the score goes from 0 to 100). With 65 the rule is saved (« Règle enregistrée ») and the row shows the score 65.',
      spec: SPEC86,
    },
    async ({ browser, request, rec }) => {
      const [a, b] = await pair(request);
      const page = await userPage(browser, shop.owner, { viewport: LAPTOP });
      const dlg = await openRuleDialog(page, b, a);
      await dlg.getByRole('radio', { name: /Montée en gamme/ }).click();
      await submitRule(page);
      await expect(toast(page, 'Règle ajoutée').first()).toBeVisible({ timeout: 15_000 });
      const row = ruleRow(page, a.name);
      await expect(row).toBeVisible({ timeout: 20_000 });
      const created = await textOf(row);
      rec.seen(`created: « ${created} »`);
      await row.getByRole('button', { name: /Actions/ }).click();
      await page.getByRole('menu').locator('[data-action="edit"]').click();
      await expect(dlg.locator('#rule-score')).toBeVisible();
      await dlg.locator('#rule-score').fill('150');
      await submitRule(page);
      await page.waitForTimeout(1_200);
      const refusal = await textOf(page.getByRole('dialog'));
      const mid = (await rulesOf(request, shop.owner)).find((r) => r.product.id === b.id && r.recommended.id === a.id);
      rec.seen(`score 150: dialog still open ${await dlg.isVisible()}; field invalid = ${await dlg.locator('#rule-score').getAttribute('aria-invalid')}; saved score ${mid?.score}; dialog text: « ${refusal.slice(0, 420)} »`);
      await rec.shot(page, 'rule-score-150');
      if (!(await dlg.isVisible())) {
        await row.getByRole('button', { name: /Actions/ }).click();
        await page.getByRole('menu').locator('[data-action="edit"]').click();
      }
      await dlg.locator('#rule-score').fill('65');
      await dlg.getByLabel("Raison affichée à l'IA").fill('gamme supérieure, même usage');
      await submitRule(page);
      const savedToast = await toast(page, 'Règle enregistrée').first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
      const rule = await until(async () => (await rulesOf(request, shop.owner)).find((r) => r.product.id === b.id && r.recommended.id === a.id), (r) => r?.score === 65, { timeoutMs: 10_000 });
      rec.seen(`score 65: toast « Règle enregistrée » ${savedToast ? 'shown' : 'NOT shown'}; rule ${rule ? ruleText(rule) : 'NOT FOUND'}; row: « ${await textOf(row)} »`);
      await rec.shot(page, 'rule-up-sell-edited');
      expect(created).toMatch(/Montée en gamme/i);
      expect(created).toMatch(/Manuelle/i);
      expect(mid?.score, 'a score of 150 is never saved').not.toBe(150);
      expect(rule?.score).toBe(65);
      expect(rule?.type).toBe('up_sell');
      expect(rule?.reason).toBe('gamme supérieure, même usage');
      expect(await textOf(row)).toContain(' 65 ');
    },
  );

  wfCase(
    {
      id: 'PGR-017', area: 'screens', kind: 'works', point: 'row 86', title: 'Manual rule « pack with discount »: the discount rules, the same pack the other way round, then deleted',
      factors: { catalogue: '2 products created for the case (5 200 DA and 1 900 DA)', type: 'pack with discount (prix réduit), manual', decision: 'apply with a wrong then a right discount; delete' },
      steps: ['« + Règle manuelle »: choose the two products, choose « Pack (prix réduit) », save with no discount', 'Type a discount of 1 900 DA (the price of the cheaper product), save', 'Type 300 DA, save: read the row', 'Create the same pack the other way round', 'Delete the pack from « Actions » › « Supprimer »'],
      expected: 'The discount is required for a pack and must be lower than the price of each product (« La remise doit être inférieure au prix de chacun des deux produits. »). With 300 DA the pack is listed « Pack -300 DA ». The same two products the other way round are refused as the same pack, with « Modifier la règle existante ». Deleted after a confirmation (« Règle supprimée »), the pack is no longer listed.',
      spec: SPEC86,
    },
    async ({ browser, request, rec }) => {
      const [a, b] = await pair(request);
      const page = await userPage(browser, shop.owner, { viewport: LAPTOP });
      let dlg = await openRuleDialog(page, a, b);
      await dlg.getByRole('radio', { name: /Pack/ }).click();
      await submitRule(page);
      const required = await dlg.locator('#rule-discount').getAttribute('aria-invalid');
      await dlg.locator('#rule-discount').fill('1900');
      await submitRule(page);
      const tooHigh = await dlg.getByText('La remise doit être inférieure au prix de chacun des deux produits.').waitFor({ timeout: 10_000 }).then(() => true, () => false);
      rec.seen(`no discount: field marked invalid = ${required}; discount 1 900 DA: message « La remise doit être inférieure… » ${tooHigh ? 'shown' : 'NOT shown'}`);
      await rec.shot(page, 'pack-discount-too-high');
      await dlg.locator('#rule-discount').fill('300');
      await submitRule(page);
      const added = await toast(page, 'Règle ajoutée').first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
      const row = ruleRow(page, b.name);
      await expect(row).toBeVisible({ timeout: 20_000 });
      const listed = await textOf(row);
      rec.seen(`discount 300 DA: toast ${added ? 'shown' : 'NOT shown'}; row « ${listed} »`);
      await rec.shot(page, 'pack-listed');
      dlg = await openRuleDialog(page, b, a);
      await dlg.getByRole('radio', { name: /Pack/ }).click();
      await dlg.locator('#rule-discount').fill('200');
      await submitRule(page);
      const dup = await page.getByTestId('rule-error').waitFor({ timeout: 10_000 }).then(() => true, () => false);
      rec.seen(`same pack the other way round: ${dup ? `refused, « ${await textOf(page.getByTestId('rule-error'))} »` : 'NOT refused'}; packs of the pair: ${(await rulesOf(request, shop.owner)).filter((r) => r.type === 'bundle' && [a.id, b.id].includes(r.product.id)).map(ruleText).join(' ; ')}`);
      await rec.shot(page, 'pack-reversed-refused');
      await openScreen(page, '/fr/recommendations?view=cross', () => ruleRow(page, b.name));
      await ruleRow(page, b.name).getByRole('button', { name: /Actions/ }).click();
      await page.getByRole('menu').locator('[data-action="delete"]').click();
      await page.getByRole('dialog').getByRole('button', { name: 'Supprimer' }).click();
      const deleted = await toast(page, 'Règle supprimée').first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
      const left = (await rulesOf(request, shop.owner)).filter((r) => [a.id, b.id].includes(r.product.id));
      rec.seen(`delete: toast « Règle supprimée » ${deleted ? 'shown' : 'NOT shown'}; rules left for the pair: ${left.length}`);
      expect(required, 'discount required for a pack').toBe('true');
      expect(tooHigh).toBe(true);
      expect(added).toBe(true);
      expect(listed).toMatch(/Pack/i);
      expect(listed.replace(/\s/g, '')).toContain('-300DA');
      expect(dup, 'the reversed pair is refused').toBe(true);
      expect(deleted).toBe(true);
      expect(left).toHaveLength(0);
    },
  );

  /* ---------- stock advice (« Recommandations » cards) ---------- */
  type Advice = { id: string; type: string; status: string; title: string; body: string; ruleLabel: string; suggestedAction: { kind: string; label: string; params: Json }; product: { id: string; name: string; price: number } | null; snoozedUntil: string | null; appliedAt: string | null };
  const adviceOf = async (request: Parameters<typeof api>[0], query = '') => ok(await api<Advice[]>(request, shop.owner, 'GET', `/stock-recommendations${query}`), 'GET /stock-recommendations');
  const adviceText = (r: Advice) => `${r.type} « ${r.title} » [${r.ruleLabel}; ${r.suggestedAction.label}; ${r.status}]`;
  /** The advice cards of shop A exist: generated once per run (1 / 10 min), by this call when no case clicked the button yet. */
  const ensureAdvice = async (request: Parameters<typeof api>[0], rec: { note: (t: string) => void }) => {
    if (runJob('stock-main')) return;
    const r = await api<{ jobId: string }>(request, shop.owner, 'POST', '/stock-recommendations/generate', {});
    if (r.status === 202) {
      keepJob('stock-main', r.data.jobId);
      await waitJob(request, shop.owner, r.data.jobId);
      rec.note('The advice cards were generated through the API for this case (the button « Régénérer maintenant » is the subject of PGR-018).');
    } else rec.note(`generation not started: ${said(r)}`);
  };
  /** An active « Prix » card that no other case uses (« Robe satin » is read by PGR-018). */
  const priceCard = async (request: Parameters<typeof api>[0]) => (await adviceOf(request, '?status=active')).find((r) => r.type === 'price' && r.product && r.product.id !== shop.p.satin.id);
  const historyRow = async (page: Page, title: string) => {
    await openScreen(page, '/fr/recommendations?view=history', () => page.locator('main table tbody tr, main h2, main h3').first());
    const row = page.locator('main table tbody tr').filter({ hasText: title }).first();
    return (await row.count()) ? textOf(row) : '';
  };

  wfCase(
    {
      id: 'PGR-018', area: 'screens', kind: 'works', point: 'row 86', title: 'Stock advice: « Régénérer maintenant » builds the cards (restock, price) with their rule; the button then waits 10 minutes',
      factors: { catalogue: '10 products: « Parfum oud » 1 left after 10 sold at the counter this month; 8 products with a margin under 35 % (e.g. « Robe satin » 9 000 DA, cost 8 000 DA)', type: 'stock advice: Réapprovisionner, Prix', decision: 'generate' },
      steps: ['Open « Recommandations »', 'Click « Régénérer maintenant » and wait for the banner', 'Read the cards', 'Reload the page and read the button'],
      expected: 'The banner ends with « N recommandations générées ». A card « Réapprovisionner » for « Parfum oud » proposes « + Créer l\'achat »; a card « Prix » for « Robe satin » says the margin (11,1 %) is under the 35 % target and proposes « Passer à 12 300 DA ». Every card names its rule (« Règle : … »). After that the button is greyed with « Régénération possible dans … ».',
      spec: SPEC_ADVICE,
    },
    async ({ browser, request, rec }) => {
      const page = await userPage(browser, shop.owner, { viewport: LAPTOP });
      await openScreen(page, '/fr/recommendations', () => page.getByTestId('reco-generate'));
      const known = runJob('stock-main');
      if (known) {
        rec.note('The cards were already generated for this shop earlier in this run (1 generation per 10 minutes): the banner of that generation is opened again.');
        await openScreen(page, `/fr/recommendations?job=${known}`, () => page.getByTestId('reco-job'));
      } else {
        await page.getByTestId('reco-generate').click();
        await expect(page).toHaveURL(/job=/, { timeout: 30_000 });
        keepJob('stock-main', new URL(page.url()).searchParams.get('job')!);
      }
      await expect(page.getByTestId('reco-job')).toContainText(/recommandations générées|échoué/i, { timeout: 120_000 });
      const banner = await textOf(page.getByTestId('reco-job'));
      await expect(page.getByTestId('reco-cards').locator('article').first()).toBeVisible({ timeout: 30_000 });
      const all = await adviceOf(request, '?status=active');
      rec.seen(`banner: « ${banner} »; ${all.length} active card(s): ${all.map(adviceText).join(' ; ')}`);
      const cards = await page.getByTestId('reco-cards').locator('article').evaluateAll((list) => list.map((c) => ({ type: c.getAttribute('data-type'), text: (c as HTMLElement).innerText.replace(/\s+/g, ' ').trim() })));
      const oud = cards.find((c) => c.text.includes('Parfum oud') && (c.type === 'restock' || c.type === 'stockout_imminent'));
      const satin = cards.find((c) => c.text.includes('Robe satin') && c.type === 'price');
      rec.seen(`card of « Parfum oud »: ${oud ? `« ${oud.text} »` : 'NONE'}`);
      rec.seen(`card of « Robe satin »: ${satin ? `« ${satin.text} »` : 'NONE (it may have been applied by an earlier attempt)'}`);
      rec.seen(`tiles: « ${await textOf(page.getByTestId('reco-kpis'))} »`);
      await rec.shot(page, 'stock-advice-cards', { fullPage: true });
      await page.reload();
      await expect(page.getByTestId('reco-generate')).toBeVisible({ timeout: 30_000 });
      const disabled = await until(() => page.getByTestId('reco-generate').isDisabled(), (d) => d, { timeoutMs: 15_000 });
      const title = (await page.getByTestId('reco-generate').getAttribute('title')) ?? '';
      rec.seen(`after reload: button « Régénérer maintenant » ${disabled ? 'greyed' : 'still active'}, hint « ${title} »`);
      expect(banner).toMatch(/recommandations générées/);
      expect(oud, 'a restock card for « Parfum oud »').toBeTruthy();
      expect(oud!.text).toMatch(/Créer l.achat/);
      expect(satin, 'a price card for « Robe satin »').toBeTruthy();
      expect(satin!.text).toMatch(/11,1 %/);
      expect(satin!.text.replace(/\s/g, '')).toContain('12300DA');
      expect(cards.filter((c) => !/Règle\s*:/i.test(c.text)).map((c) => c.text.slice(0, 40)), 'every card names its rule').toEqual([]);
      expect(disabled, 'the button waits 10 minutes').toBe(true);
      expect(title).toMatch(/Régénération possible dans/);
    },
  );

  wfCase(
    {
      id: 'PGR-019', area: 'screens', kind: 'works', point: 'row 86', title: 'Stock advice ignored: the card leaves the list and the history says « Ignorée »',
      factors: { catalogue: '10 products, cards generated', type: 'stock advice: Prix', decision: 'ignore (« Ignorer »)' },
      steps: ['Open « Recommandations »', 'Click « Ignorer » on a « Prix » card', 'Open « Historique »'],
      expected: 'Message « Recommandation ignorée »; the card is no longer among the active cards; « Historique » lists it with the state « Ignorée » and its rule.',
      spec: SPEC_ADVICE,
    },
    async ({ browser, request, rec }) => {
      await ensureAdvice(request, rec);
      const card = await priceCard(request);
      if (!card) {
        rec.blocked('no active « Prix » card left in the shop of this run (cards are generated once per 10 minutes and earlier attempts used them)');
        return;
      }
      const page = await userPage(browser, shop.owner, { viewport: LAPTOP });
      await openScreen(page, '/fr/recommendations', () => page.locator(`article[data-reco="${card.id}"]`));
      rec.seen(`card: « ${await textOf(page.locator(`article[data-reco="${card.id}"]`))} »`);
      await page.locator(`article[data-reco="${card.id}"]`).getByTestId('reco-dismiss').click();
      const told = await toast(page, 'Recommandation ignorée').first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
      await expect(page.locator(`article[data-reco="${card.id}"]`)).toHaveCount(0, { timeout: 15_000 });
      const after = (await adviceOf(request, '?status=dismissed')).find((r) => r.id === card.id);
      const hist = await historyRow(page, card.title);
      rec.seen(`« Ignorer »: message ${told ? 'shown' : 'NOT shown'}; state ${after?.status ?? 'not found among the ignored'}; history row: « ${hist || 'NOT LISTED'} »`);
      await rec.shot(page, 'advice-history-ignored');
      expect(told).toBe(true);
      expect(after?.status).toBe('dismissed');
      expect(hist).toContain(card.title);
      expect(hist).toMatch(/Ignorée/i);
    },
  );

  wfCase(
    {
      id: 'PGR-020', area: 'screens', kind: 'works', point: 'row 86', title: 'Stock advice postponed: « Rappeler dans 7 j » moves the card to « Rappel programmé » with its date',
      factors: { catalogue: '10 products, cards generated', type: 'stock advice: Prix', decision: 'snooze (« Rappeler dans 7 j »)' },
      steps: ['Open « Recommandations »', 'Click « Rappeler dans 7 j » on a « Prix » card', 'Choose the status « Rappel programmé »'],
      expected: 'Message « Recommandation reportée de 7 jours »; the card leaves the active cards; under the status « Rappel programmé » it is shown with « Rappel le <date in 7 days> ».',
      spec: SPEC_ADVICE,
    },
    async ({ browser, request, rec }) => {
      await ensureAdvice(request, rec);
      const card = await priceCard(request);
      if (!card) {
        rec.blocked('no active « Prix » card left in the shop of this run (cards are generated once per 10 minutes and earlier attempts used them)');
        return;
      }
      const page = await userPage(browser, shop.owner, { viewport: LAPTOP });
      await openScreen(page, '/fr/recommendations', () => page.locator(`article[data-reco="${card.id}"]`));
      await page.locator(`article[data-reco="${card.id}"]`).getByTestId('reco-snooze').click();
      const told = await toast(page, 'reportée de 7 jours').first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
      await expect(page.locator(`article[data-reco="${card.id}"]`)).toHaveCount(0, { timeout: 15_000 });
      const after = (await adviceOf(request, '?status=snoozed')).find((r) => r.id === card.id);
      const days = after?.snoozedUntil ? Math.round((Date.parse(after.snoozedUntil) - Date.now()) / 86_400_000) : null;
      await openScreen(page, '/fr/recommendations?status=snoozed', () => page.locator(`article[data-reco="${card.id}"]`));
      const shown = await textOf(page.locator(`article[data-reco="${card.id}"]`));
      rec.seen(`« Rappeler dans 7 j » on « ${card.title} »: message ${told ? 'shown' : 'NOT shown'}; state ${after?.status}, reminder in ${days} day(s); under « Rappel programmé »: « ${shown} »`);
      await rec.shot(page, 'advice-snoozed');
      expect(told).toBe(true);
      expect(after?.status).toBe('snoozed');
      expect(days).toBe(7);
      expect(shown).toMatch(/Rappel le/i);
    },
  );

  wfCase(
    {
      id: 'PGR-021', area: 'screens', kind: 'works', point: 'row 86', title: 'Stock advice applied: « Modifier le prix » opens the product form; the card is « Appliquée » once the new price is saved',
      factors: { catalogue: '10 products, cards generated', type: 'stock advice: Prix', decision: 'apply (« Modifier le prix », then save the price)' },
      steps: ['Open « Recommandations »', 'Click the button of a « Prix » card (« Passer à N DA »)', 'In the product form, type the advised price and save', 'Open « Recommandations » › « Historique »'],
      expected: 'The button opens the product form. The card is not « Appliquée » while nothing is saved. After the price is saved, the product has the new price, and « Historique » lists the advice as « Appliquée ».',
      spec: `${SPEC_ADVICE}; docs/specs/12-screen-states.md §21 (card state APPLIQUÉE)`,
    },
    async ({ browser, request, rec }) => {
      await ensureAdvice(request, rec);
      const card = await priceCard(request);
      if (!card) {
        rec.blocked('no active « Prix » card left in the shop of this run (cards are generated once per 10 minutes and earlier attempts used them)');
        return;
      }
      const target = Number((card.suggestedAction.params as { price?: number }).price);
      const page = await userPage(browser, shop.owner, { viewport: LAPTOP });
      await openScreen(page, '/fr/recommendations', () => page.locator(`article[data-reco="${card.id}"]`));
      const cardText = await textOf(page.locator(`article[data-reco="${card.id}"]`));
      await page.locator(`article[data-reco="${card.id}"]`).getByTestId('reco-apply').click();
      await expect(page).toHaveURL(new RegExp(`/fr/products/${card.product!.id}/edit`), { timeout: 30_000 });
      await expect(page.locator('#price')).toBeVisible({ timeout: 30_000 });
      const opened = (await adviceOf(request, '?status=active')).some((r) => r.id === card.id);
      rec.seen(`card « ${cardText} » → product form opened; advice still active before saving: ${opened}`);
      await page.locator('#price').fill(String(target));
      await rec.shot(page, 'advice-price-form');
      await page.getByTestId('form-save').click();
      // the product form stays open after « Enregistrer »: saved = the button is greyed again (nothing left to save)
      await expect(page.getByTestId('form-save')).toBeDisabled({ timeout: 30_000 });
      const applied = await until(async () => (await adviceOf(request, '?status=applied')).find((r) => r.id === card.id), (r) => !!r, { timeoutMs: 20_000 });
      const price = ok(await api<{ price: number }>(request, shop.owner, 'GET', `/products/${card.product!.id}`), 'product').price;
      const hist = await historyRow(page, card.title);
      rec.seen(`after saving ${target} DA: product price ${price} DA; advice state ${applied?.status ?? 'NOT applied'}; history row: « ${hist || 'NOT LISTED'} »`);
      await rec.shot(page, 'advice-history-applied');
      expect(opened, 'not applied before the price is saved').toBe(true);
      expect(price).toBe(target);
      expect(applied?.status).toBe('applied');
      expect(hist).toMatch(/Appliquée/i);
    },
  );

  wfCase(
    {
      id: 'PGR-022', area: 'screens', kind: 'question', point: 'row 86', title: 'A new shop (simple stock mode, no product): what « Recommandations » offers, and where the related-product rules are',
      factors: { catalogue: 'empty (shop just created, default « simple » stock mode)', type: 'stock advice and related-product rules', decision: 'generate' },
      steps: ['Sign up a new shop and keep the default settings', 'Look for « Recommandations » in the menu and open the screen', 'Read the tabs, click « Régénérer maintenant »', 'Open the address of « Ventes croisées » directly'],
      expected: 'No rule asserted. Records what a shop in the default mode sees: whether the screen is reachable, which tabs it has, what the generation says on an empty catalogue, and whether « Ventes croisées » (related product / higher version / pack) can be reached.',
      spec: 'docs/specs/03-functional-modules.md ONB-03 (simple mode hides recommendations), §13 REC',
    },
    async ({ browser, request, rec }) => {
      test.setTimeout(300_000);
      const c = await emptyShop(request);
      const ws = ok(await api<{ stockMode: string }>(request, c, 'GET', '/workspace'), 'workspace');
      const page = await userPage(browser, c, { viewport: LAPTOP });
      await openScreen(page, '/fr/home', () => page.locator('nav a').first());
      const menu = await page.locator('nav a[href*="/recommendations"]').count();
      rec.seen(`stock mode of the new shop: ${ws.stockMode}; « Recommandations » in the menu: ${menu ? 'yes' : 'no'}`);
      await page.goto('/fr/recommendations');
      await page.waitForLoadState('networkidle').catch(() => undefined);
      const reachable = await page.getByTestId('reco-generate').waitFor({ timeout: 30_000 }).then(() => true, () => false);
      rec.seen(`address /recommendations opened directly: ${reachable ? 'the screen shows' : 'no screen'} — « ${(await mainText(page, 500))} »`);
      if (reachable) {
        const tabs = await page.locator('nav [data-view]').evaluateAll((b) => b.map((x) => (x as HTMLElement).innerText.trim()));
        rec.seen(`tabs: ${tabs.join(' · ')}`);
        if (!(await page.getByTestId('reco-generate').isDisabled())) {
          await page.getByTestId('reco-generate').click();
          const banner = await page.getByTestId('reco-job').waitFor({ timeout: 30_000 }).then(() => true, () => false);
          if (banner) await expect(page.getByTestId('reco-job')).toContainText(/générées|échoué/i, { timeout: 90_000 }).catch(() => undefined);
          rec.seen(`« Régénérer maintenant » on an empty catalogue: ${banner ? `« ${await textOf(page.getByTestId('reco-job'))} »` : 'no banner'}; screen: « ${(await mainText(page, 900)).slice(0, 700)} »`);
        } else rec.seen(`« Régénérer maintenant » is greyed: « ${await page.getByTestId('reco-generate').getAttribute('title')} »`);
        await rec.shot(page, 'simple-mode-recommendations');
        await page.goto('/fr/recommendations?view=cross');
        await page.waitForLoadState('networkidle').catch(() => undefined);
        const head = { generate: await page.getByTestId('cross-generate').count(), manual: await page.getByTestId('cross-new').count(), tiles: await page.getByTestId('cross-kpis').count(), advice: await page.getByTestId('reco-kpis').count() };
        rec.seen(`address « ?view=cross » opened directly in simple mode: buttons « Générer » ${head.generate ? 'shown' : 'absent'} and « + Règle manuelle » ${head.manual ? 'shown' : 'absent'}; tiles and list of the rules ${head.tiles ? 'shown' : 'NOT shown'}; stock advice tiles ${head.advice ? 'shown' : 'not shown'} — « ${(await mainText(page, 600)).slice(0, 420)} »`);
        await rec.shot(page, 'simple-mode-cross-address');
        if (head.manual) {
          await page.getByTestId('cross-new').click();
          const dialog = await page.getByTestId('rule-dialog').waitFor({ timeout: 8_000 }).then(() => true, () => false);
          rec.seen(`« + Règle manuelle » clicked there: ${dialog ? 'the rule dialog opens' : `no dialog; address ${new URL(page.url()).search}`}`);
          await rec.shot(page, 'simple-mode-rule-dialog');
          await page.keyboard.press('Escape');
        }
      }
      const gen = await api(request, c, 'POST', '/recommendations/generate', {});
      rec.seen(`analysis of related products started through the API in simple mode: ${said(gen)}`);
      rec.note('New shops start in « simple » stock mode: the tab « Ventes croisées » (related product, higher version, pack) is offered only in « advanced » mode. What its address and the API do in simple mode is written above.');
    },
  );

  /* ================================================================ PV-03 D2: availability « pour l'IA » on screen ==== */
  wfCase(
    {
      id: 'PGR-023', area: 'screens', kind: 'question', point: 'PV-03 D2 · row 55', title: 'Product page and products list: what the screen says about availability « pour l\'IA » in 6 situations',
      factors: { product: 'stock 0, option off · stock 0, « Accepter les commandes en rupture de stock » on · stock 2 fully reserved, option on · service · stock 0 then restocked with 5 · waiting for Djaber validation', whereItShows: 'product page (block « Stock », IA pill) and products list (columns STOCK, IA)' },
      steps: ['Create the 6 products; a platform moderator validates the first five', 'Reserve the 2 units of the third with a new order; restock the fifth with 5 units', 'Open the page of each product: read the block « Stock » and the IA pill', 'Open « Produits » and read the rows'],
      expected: 'No rule asserted. Records what the merchant can read on screen when the AI does not propose a product: « DISPONIBLE POUR L\'IA », the stock pill, the IA pill and its reason.',
      spec: '00-known-points.md §1.12 (PV-03 D2); docs/specs/04-business-rules.md §12 (visibility while pending)',
    },
    async ({ browser, request, rec }) => {
      test.setTimeout(420_000);
      const a = shop.owner;
      const mark = Math.random().toString(36).slice(2, 6).toUpperCase();
      const mk = (name: string, extra: Json) => mkProduct(request, a, { name: `${name} ${mark}`, price: 3_000, unique: false, ...extra });
      const states = [
        { key: 'zero-off', what: 'stock 0, option off', p: await mk('Bougie rupture', { stock: 0 }) },
        { key: 'zero-on', what: 'stock 0, « vendre en rupture » on', p: await mk('Bougie précommande', { stock: 0, sellOutOfStock: true }) },
        { key: 'reserved-on', what: 'stock 2 fully reserved by a new order, option on', p: await mk('Bougie réservée', { stock: 2, sellOutOfStock: true }) },
        { key: 'service', what: 'service (no stock)', p: await mk('Atelier bougie', { trackStock: false }) },
        { key: 'restocked', what: 'stock 0 then restocked with 5', p: await mk('Bougie réassort', { stock: 0 }) },
        { key: 'pending', what: 'waiting for Djaber validation', p: await mk('Bougie attente', { stock: 5 }) },
      ];
      await approve(request, a, states.filter((s) => s.key !== 'pending').map((s) => s.p.id));
      await mkOrder(request, a, { name: 'Client Réserve', items: [{ productId: states[2]!.p.id, quantity: 2 }] });
      rec.seen(`restock of 5: ${said(await api(request, a, 'POST', '/stock/adjustments', { productId: states[4]!.p.id, type: 'in', quantity: 5, reason: 'restock' }, true))}`);
      const page = await userPage(browser, a, { viewport: LAPTOP });
      for (const s of states) {
        const p = ok(await api<Json>(request, a, 'GET', `/products/${s.p.id}`), 'product');
        const d = p.stockDetail as { total: number | null; reserved: number; availableForAi: number } | null;
        await openScreen(page, `/fr/products/${s.p.id}`, () => page.getByTestId('block-stock'));
        await page.waitForLoadState('networkidle').catch(() => undefined);
        const stock = await textOf(page.getByTestId('block-stock'));
        const available = (await page.getByTestId('stock-available').count()) ? await textOf(page.getByTestId('stock-available')) : 'no row « DISPONIBLE POUR L’IA »';
        const body = await mainText(page, 6000);
        const pill = /EXCLU DE L.IA/.test(body) ? 'EXCLU DE L\'IA' : /PROPOSÉ PAR L.IA/.test(body) ? 'PROPOSÉ PAR L\'IA' : 'no IA pill found';
        const why = (await page.getByTestId('ai-excluded-why').count()) ? await textOf(page.getByTestId('ai-excluded-why').first()) : '';
        const agents = (await page.getByTestId('block-agents').count()) ? await textOf(page.getByTestId('block-agents')) : '';
        rec.seen(
          `${s.what} — data: stock ${p.stock}, reserved ${d?.reserved}, availableForAi ${d?.availableForAi}, stock state ${p.stockState}, AI state ${p.aiState}, validation ${(p.moderation as { status?: string } | null)?.status ?? 'none'} — product page: ${available}; IA pill: ${pill}${why ? ` (« ${why} »)` : ''}; block Stock: « ${stock} »; block Agents IA: « ${agents.slice(0, 140)} »`,
        );
        await rec.shot(page, `product-${s.key}`);
      }
      await openScreen(page, `/fr/products?q=${mark}`, () => page.locator('main table tbody tr').first());
      await expect(page.locator('main table tbody tr')).toHaveCount(states.length, { timeout: 30_000 }).catch(() => undefined);
      const heads = await page.locator('main table thead th').evaluateAll((ths) => ths.filter((t) => t.getClientRects().length > 0).map((t) => (t as HTMLElement).innerText.trim()));
      rec.seen(`products list at 1440 px, columns: ${heads.join(' · ')}`);
      for (const s of states) {
        const row = page.locator('main table tbody tr').filter({ hasText: s.p.name }).first();
        rec.seen(`list at 1440 px · ${s.what}: « ${(await row.count()) ? await textOf(row) : 'row not found'} »`);
      }
      await rec.shot(page, 'products-list-ai-column', { fullPage: true });
      // the same list on a wide screen (columns give way on a laptop)
      const wide = await userPage(browser, a, { viewport: WIDE });
      await openScreen(wide, `/fr/products?q=${mark}`, () => wide.locator('main table tbody tr').first());
      await expect(wide.locator('main table tbody tr')).toHaveCount(states.length, { timeout: 30_000 }).catch(() => undefined);
      const wideHeads = await wide.locator('main table thead th').evaluateAll((ths) => ths.filter((t) => t.getClientRects().length > 0).map((t) => (t as HTMLElement).innerText.trim()));
      rec.seen(`products list at 1920 px, columns: ${wideHeads.join(' · ')}`);
      for (const s of states) {
        const row = wide.locator('main table tbody tr').filter({ hasText: s.p.name }).first();
        rec.seen(`list at 1920 px · ${s.what}: « ${(await row.count()) ? await textOf(row) : 'row not found'} »`);
      }
      await rec.shot(wide, 'products-list-1920');
      rec.note('What the AI itself answers for these products is the subject of the « ai » area; this case only documents the merchant\'s screens.');
    },
  );

  /* ================================================================ PV-01 R6: numbers in the Arabic interface ==== */
  const R6_NOTE = 'This checks OUR screens (the Djaber web app in Arabic). What Facebook Messenger itself draws on the customer\'s phone cannot be seen from here.';
  const SPEC_R6 = 'PV-01 R6 (00-known-points.md); CLAUDE.md rule 7 and docs/specs/04-business-rules.md (RTL: numbers, phones and SKUs stay left-to-right)';
  /** An order of 14 000 DA from a conversation of page A, with a readable phone. */
  const arabicOrder = async (request: Parameters<typeof api>[0]) => {
    const { conv } = await customerWrites(request, shop.owner, shop.fb1, 'chhal le prix de la robe kabyle ?');
    const o = await mkOrder(request, shop.owner, { name: 'سميرة بن علي', items: [{ productId: shop.p.kabyle.id, quantity: 1 }], conversationId: conv.id });
    return { ...o, conv };
  };
  const spaced = (phone: string) => phone.replace(/^(\d{4})(\d{2})(\d{2})(\d{2})$/, '$1 $2 $3 $4');

  wfCase(
    {
      id: 'PGR-024', area: 'screens', kind: 'works', point: 'PV-01 R6', title: 'Arabic interface, order page: amounts and the phone read left to right',
      factors: { language: 'Arabic (/ar)', screen: 'order page', numbers: 'amount 14 000 DA, delivery fee, total, phone 05xx xx xx xx' },
      steps: ['Create an order of one « Robe kabyle » at 14 000 DA for a customer with an Arabic name', 'Open the order page in Arabic', 'Compare, for every number on the page, the order of its digits on screen with the order in the text'],
      expected: 'Every amount and the phone are drawn left to right, digit after digit as written (« 14 000 », never « 000 14 »; « 0555 12 34 56 », never « 56 34 12 0555 »).',
      spec: SPEC_R6,
    },
    async ({ browser, request, rec }) => {
      const o = await arabicOrder(request);
      const page = await userPage(browser, shop.owner, { viewport: LAPTOP });
      await openScreen(page, `/ar/orders/${o.id}`, () => page.getByText(o.number).first());
      await expect(page.getByText(/14[\s  ]000/).first()).toBeVisible({ timeout: 30_000 });
      const nums = await numbersOnScreen(page, 'main');
      rec.seen(`direction of the page: ${await page.locator('html').getAttribute('dir')}; ${nums.length} numbers drawn: ${numbersText(nums)}`);
      const amount = nums.find((n) => /14[\s  ]000/.test(n.text));
      const phone = nums.find((n) => n.text.replace(/\D/g, '') === o.phone);
      rec.seen(`amount: ${amount ? `« ${amount.text} » in « ${amount.where} » — ${amount.ltr ? 'left to right' : 'REVERSED'}` : 'not found'}; phone: ${phone ? `« ${phone.text} » — ${phone.ltr ? 'left to right' : 'REVERSED'}` : `not found as one group (${spaced(o.phone)})`}`);
      rec.note(R6_NOTE);
      await rec.shot(page, 'arabic-order-page', { fullPage: true });
      expect(amount, 'the amount 14 000 is on the page').toBeTruthy();
      expect(phone, 'the phone is on the page').toBeTruthy();
      expect(nums.filter((n) => !n.ltr).map((n) => `${n.text} in « ${n.where} »`), 'numbers drawn reversed').toEqual([]);
    },
  );

  wfCase(
    {
      id: 'PGR-025', area: 'screens', kind: 'works', point: 'PV-01 R6', title: 'Arabic interface, orders list: amounts and phones read left to right',
      factors: { language: 'Arabic (/ar)', screen: 'orders list (1440 px)', numbers: 'totals, phones, order numbers, tiles' },
      steps: ['Create an order of 14 000 DA for a customer with an Arabic name', 'Open « Commandes » in Arabic', 'Compare, for every number on the page, the order of its digits on screen with the order in the text'],
      expected: 'Every total and every phone of the list are drawn left to right, digit after digit as written.',
      spec: SPEC_R6,
    },
    async ({ browser, request, rec }) => {
      const o = await arabicOrder(request);
      const page = await userPage(browser, shop.owner, { viewport: LAPTOP });
      await openOrders(page, '', o.id, 'ar');
      const nums = await numbersOnScreen(page, 'main');
      const row = await orderRow(page, o.id, null);
      rec.seen(`direction of the page: ${await page.locator('html').getAttribute('dir')}; row of the order: « ${row.text.slice(0, 260)} »`);
      rec.seen(`${nums.length} numbers drawn: ${numbersText(nums, 18)}`);
      const phone = nums.find((n) => n.text.replace(/\D/g, '') === o.phone);
      rec.note(R6_NOTE);
      await page.locator(`tr[data-row="${o.id}"]`).scrollIntoViewIfNeeded();
      await rec.shot(page, 'arabic-orders-list');
      expect(nums.some((n) => /14[\s  ]400|14[\s  ]000/.test(n.text)), 'the total of the order is in the list').toBe(true);
      expect(phone, 'the phone of the order is in the list').toBeTruthy();
      expect(nums.filter((n) => !n.ltr).map((n) => `${n.text} in « ${n.where} »`), 'numbers drawn reversed').toEqual([]);
    },
  );

  wfCase(
    {
      id: 'PGR-026', area: 'screens', kind: 'works', point: 'PV-01 R6', title: 'Arabic interface, conversation with a price: the amounts in the messages read left to right',
      factors: { language: 'Arabic (/ar)', screen: 'inbox conversation', numbers: '« 14 000 دج » and « 14000 » in an Arabic sentence of the customer, of a member and of the AI agent; a phone' },
      steps: ['A customer of page A asks the price of « Robe kabyle » (14 000 DA): the AI agent answers', 'The customer writes an Arabic sentence with « 14 000 دج », « 14000 » and a phone', 'A member answers in Arabic with « 14 000 دج » and the delivery fee', 'Open the conversation in Arabic and compare, for every number, the order of its digits on screen with the order in the text'],
      expected: 'In every bubble the amounts and the phone are drawn left to right, digit after digit as written (« 14 000 », « 14000 », « 0555 12 34 56 »), never reversed.',
      spec: SPEC_R6,
    },
    async ({ browser, request, rec }) => {
      const a = shop.owner;
      const { conv, sender } = await customerWrites(request, a, shop.fb1, 'chhal le prix de la robe kabyle ?');
      const ai = await waitAiMessages(request, a, conv.id, 1, 90_000).catch(() => []);
      rec.seen(`AI answer(s) to the price question: ${ai.length ? ai.map((m) => `« ${(m.text ?? `[${m.type}] ${JSON.stringify(m.payload ?? {}).slice(0, 160)}`).slice(0, 200)} »`).join(' ; ') : 'none within 90 s'}`);
      await inject(request, a, { channelId: shop.fb1.id, sender, text: 'سلام، قالولي السعر 14 000 دج يعني 14000 دينار؟ رقمي 0555 12 34 56' });
      await until(async () => (await messagesOf(request, a, conv.id)).filter((m) => m.author === 'customer').length, (n) => n >= 2, { timeoutMs: 30_000 });
      await reply(request, a, conv.id, 'نعم، السعر 14 000 دج والتوصيل 400 دج، المجموع 14 400 دج. نتصل بك على 0555 12 34 56');
      const all = await messagesOf(request, a, conv.id);
      rec.seen(`${all.length} messages in the conversation: ${all.map((m) => `${m.author}: ${(m.text ?? `[${m.type}]`).slice(0, 60)}`).join(' | ').slice(0, 700)}`);
      const page = await userPage(browser, a, { viewport: LAPTOP });
      await openScreen(page, `/ar/inbox/${conv.id}`, () => page.getByText('المجموع 14', { exact: false }).first());
      await expect(page.getByTestId('messages').getByText('14000', { exact: false }).first()).toBeVisible({ timeout: 30_000 });
      const nums = await numbersOnScreen(page, '[data-testid="messages"]');
      rec.seen(`direction of the page: ${await page.locator('html').getAttribute('dir')}; ${nums.length} numbers drawn in the messages: ${numbersText(nums, 20)}`);
      const inBubbles = nums.filter((n) => /[؀-ۿ]/.test(n.where));
      rec.seen(`numbers inside the Arabic messages: ${inBubbles.map((n) => `« ${n.text} » ${n.ltr ? 'left-to-right' : 'REVERSED'} (in « ${n.where.slice(0, 34)}… »)`).join(', ')}`);
      rec.note('A phone cut over two lines at the edge of a bubble is not measured (the customer bubble here); the same phone is measured in the member bubble.');
      // control of the measure itself: the same words put in the page WITHOUT the isolation must be seen reversed
      await page.evaluate(() => {
        const p = document.createElement('p');
        p.setAttribute('data-testid', 'wf-control');
        p.dir = 'rtl';
        p.textContent = 'السعر 14 000 دج';
        document.querySelector('[data-testid="messages"]')!.appendChild(p);
      });
      const control = await numbersOnScreen(page, '[data-testid="wf-control"]');
      await page.evaluate(() => document.querySelector('[data-testid="wf-control"]')?.remove());
      rec.seen(`control of the measure: the words « السعر 14 000 دج » added to the page by the test without isolation are drawn ${control[0] ? (control[0].ltr ? 'left to right (the control does not reverse in this browser)' : 'REVERSED (« 000 14 ») — so the measure does see a reversed number') : 'not measured'}`);
      rec.note(R6_NOTE);
      await rec.shot(page, 'arabic-conversation-price');
      expect(inBubbles.some((n) => /14[\s  ]000/.test(n.text)), '« 14 000 » is in a message').toBe(true);
      expect(inBubbles.some((n) => n.text === '14000'), '« 14000 » is in a message').toBe(true);
      expect(inBubbles.some((n) => n.text.replace(/\D/g, '') === '0555123456'), 'the phone is in a message').toBe(true);
      expect(nums.filter((n) => !n.ltr).map((n) => `${n.text} in « ${n.where} »`), 'numbers drawn reversed').toEqual([]);
    },
  );
});
