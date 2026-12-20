// Workflow test — area « numbers » (Part B9): after the workflows, reports, cash and dashboard match the orders.
//
// Method. ONE shop receives a known book of 16 orders with every outcome (`BOOK` in support/numbers.ts: new, confirmed,
// preparing, shipped, delivered by the shop at home and at an office, delivered through the courier, cancelled before and
// after confirmation, returned by the courier with a return fee, delivered then returned, discount, free delivery, deposit,
// one order 3 days old, one order just after midnight). The expected figures are computed in the test FROM THAT BOOK
// (`expected()`), never read from the app. Each case reads one family of figures on its screen, its API and — where it
// exists — its report, and writes « expected X · screen Y · API Z » so that a mismatch between two screens is visible.
//
// Rule used for « revenue » (docs/specs/04-business-rules.md §4, « Named figures »):
//   « Revenue = Σ Sale.total (soldAt) + Σ Order.total (delivered, deliveredAt); Net revenue = Revenue − delivery fees;
//     Pipeline = Σ Order.total status ∈ new/confirmed/preparing/shipped; Cash collected = Σ Order.amountPaid (orders placed in
//     the period) + Σ Sale.amountPaid — the same money as Caisse and the « Paiements » report »
// so only DELIVERED orders count in the revenue, on the day they were delivered; a returned or cancelled order counts nowhere.
//
// NUM-001…021 and NUM-028…030 read the numbers shop and never change it. NUM-022…027, NUM-031 and NUM-032 use a second shop
// (« playground ») and compare before / after, so they can run in any order and be run again.
import { test } from '@playwright/test';
import type { Account } from '../e2e/support/m1';
import { uniquePhone } from '../e2e/support/m5-orders';
import { expect, until, userPage, wfCase } from './support/kit';
import {
  BOOK,
  CATALOGUE,
  GRID,
  LOYAL,
  STATUS_OF,
  algiersDay,
  amounts,
  analytics,
  api,
  deliverByHand,
  download,
  expected,
  flat,
  fmt,
  get,
  has,
  home,
  jobDone,
  kpiOf,
  mkProduct,
  move,
  must,
  numbersOf,
  numbersShop,
  open,
  orderOf,
  parseCsv,
  placeOrder,
  playground,
  readXlsx,
  report,
  reportTable,
  sendToCourier,
  textOf,
  tile,
  type Json,
  type Playground,
  type ProductKey,
  type Shop,
} from './support/numbers';

const round1 = (v: number) => Math.round(v * 10) / 10;
type OverviewKpis = Record<string, { value: number | null; hint?: Record<string, number | null> }>;
const SPEC_MONEY = 'docs/specs/04-business-rules.md §4 « Named figures » (Revenue = delivered orders on their delivery day; Net revenue; Pipeline; Cash collected)';

test.describe('Numbers — reports, cash and dashboard match the orders', () => {
  let shop: Shop;
  let play: Playground;
  let a: Account; // owner of the numbers shop
  let b: Account; // owner of the playground
  const E = expected('all'); // 30 days and 7 days: the whole book
  const T = expected('today'); // today in Africa/Algiers: the book without the order of 3 days ago
  const D3 = expected('threeDaysAgo'); // the day of the old order only

  test.beforeAll(async ({ request }) => {
    test.setTimeout(900_000);
    shop = await numbersShop(request);
    play = await playground(request);
    a = shop.owner;
    b = play.owner;
  });

  /* ================================================================== the book itself ==== */
  wfCase(
    {
      id: 'NUM-001', area: 'numbers', kind: 'workflow', title: 'The book of 16 orders: every total and delivery fee equals the hand calculation',
      factors: { shop: 'numbers shop', orders: '16, every outcome', delivery: 'home 600 / office 350 / free at home from 8 000', screen: 'orders list' },
      steps: ['Create the 16 orders of the book through the API and walk each one to its outcome', 'Read each order back', 'Open the orders list'],
      expected: 'Each order has the status of its outcome, the delivery fee of the grid (600 home, 350 office, 0 at home from 8 000 DA of products after discount) and total = products − discount + fee, as typed by hand in the book.',
      spec: 'docs/specs/04-business-rules.md §4 (lineTotal, deliveryFee, total = subtotal − discount + tax + deliveryFee), §1.2 (status matrix)',
    },
    async ({ browser, request, rec }) => {
      const wrong: string[] = [];
      const lines: string[] = [];
      for (const e of BOOK) {
        const made = shop.orders.find((m) => m.key === e.key)!;
        const o = await orderOf(request, a, made.id);
        lines.push(`${e.key} ${o.number} ${e.what}: status ${o.status} · fee ${o.deliveryFee} · total ${o.total} (hand: ${STATUS_OF[e.end]} · ${e.fee} · ${e.total})`);
        if (o.status !== STATUS_OF[e.end] || o.deliveryFee !== e.fee || o.total !== e.total) wrong.push(`${e.key} ${o.number}`);
      }
      rec.seen(lines.join(' | '));
      if (!shop.midnight) rec.note('Run between 00:00 and 00:40 (Algiers): the order « just after midnight » could not be back-dated to 00:10, it is dated now.');
      const page = await userPage(browser, a);
      const free = shop.orders.find((m) => m.key === 'O12')!;
      await open(page, '/fr/orders', `tr[data-row="${free.id}"]`);
      const row = await textOf(page, `tr[data-row="${free.id}"]`);
      rec.seen(`orders list, free-delivery order: « ${row} »`);
      await rec.shot(page, 'orders-list');
      expect(wrong, 'orders whose status, fee or total differs from the hand calculation').toEqual([]);
      expect(has(row, 9000), 'the list shows 9 000 DA for the free-delivery order').toBe(true);
    },
  );

  /* ================================================================== home dashboard ==== */
  wfCase(
    {
      id: 'NUM-002', area: 'numbers', kind: 'workflow', title: 'Home dashboard: revenue (30 d), delivered orders, orders, to confirm, pipeline, cash collected',
      factors: { shop: 'numbers shop', screen: 'Home', period: '30 days', figures: 'revenue · orders · to confirm · pipeline · cash collected' },
      steps: ['Open Home', 'Read the tile « Revenus (30 j) » and its line', 'Read the Home data (orders, to confirm, pipeline, cash collected)'],
      expected: `Revenue ${fmt(E.revenue)} DA = the ${E.deliveredOrders} delivered orders (the returned, cancelled and open ones count for nothing); ${E.orders} orders placed; ${E.toConfirm} to confirm; pipeline ${fmt(E.pipeline)} DA (new + confirmed + preparing + shipped); cash collected ${fmt(E.cashCollected)} DA (delivered orders + the 1 000 DA deposit).`,
      spec: SPEC_MONEY,
    },
    async ({ browser, request, rec }) => {
      const k = await home(request, a);
      const page = await userPage(browser, a);
      await open(page, '/fr/home', '[data-testid="home-kpis"] [data-kpi="revenue"]');
      const revenueTile = await tile(page, '[data-testid="home-kpis"]', 'revenue');
      const all = await textOf(page, '[data-testid="home-kpis"]', 600);
      rec.seen(`revenue: expected ${E.revenue} (${E.deliveredOrders} delivered) · Home tile « ${revenueTile} » · Home data ${k.revenue30d?.value} (${k.revenueSources30d?.deliveredOrders} delivered)`);
      rec.seen(`orders: expected ${E.orders} · Home data ${k.orders30d?.value} | to confirm: expected ${E.toConfirm} · Home data ${k.ordersToConfirm} | pipeline: expected ${E.pipeline} · Home data ${k.pipeline} | cash collected: expected ${E.cashCollected} · Home data ${k.cashCollected30d}`);
      rec.seen(`Home tiles on screen: « ${all} »`);
      rec.note('The web Home shows 4 tiles (pages, products, revenue 30 d, stock value). Orders, to confirm, pipeline and cash collected are in the Home data but have no tile on the web Home: a merchant reads them in Commandes and Statistiques (cases NUM-004, NUM-017).');
      await rec.shot(page, 'home');
      expect(k.revenue30d?.value, 'Home data: revenue 30 d').toBe(E.revenue);
      expect(k.revenueSources30d?.deliveredOrders, 'Home data: delivered orders behind the revenue').toBe(E.deliveredOrders);
      expect(k.orders30d?.value, 'Home data: orders 30 d').toBe(E.orders);
      expect(k.ordersToConfirm, 'Home data: orders to confirm').toBe(E.toConfirm);
      expect(k.pipeline, 'Home data: pipeline').toBe(E.pipeline);
      expect(k.cashCollected30d, 'Home data: cash collected').toBe(E.cashCollected);
      expect(has(revenueTile, E.revenue), `the tile shows ${fmt(E.revenue)} DA`).toBe(true);
      expect(revenueTile).toMatch(new RegExp(`${E.deliveredOrders} COMMANDES LIVRÉES`, 'i'));
    },
  );

  wfCase(
    {
      id: 'NUM-003', area: 'numbers', kind: 'workflow', title: 'Stock after the orders: units, value at cost and at retail, low stock and out of stock — Home, Stock, Products, « Valorisation du stock »',
      factors: { shop: 'numbers shop', screens: 'Home · Stock dashboard · Products · report Valorisation du stock', figures: 'units · value at cost · value at retail · low · out' },
      steps: ['Open Home, the stock dashboard, the products list and the report « Valorisation du stock »', 'Read units, values and alerts on each'],
      expected: `Units left = typed stock − units of the orders confirmed / preparing / shipped / delivered (a new order only holds its units; cancelled and returned orders gave theirs back): ${E.products.map((p) => `${p.name} ${p.stock}`).join(', ')} = ${E.stockUnits} units; value at cost ${fmt(E.stockAtCost)} DA, at retail ${fmt(E.stockAtRetail)} DA; ${E.lowStock} product low (at or under its threshold), ${E.outOfStock} out of stock — the same on the four screens.`,
      spec: 'docs/specs/04-business-rules.md §3 (stock side effects of each status), 03-functional-modules.md GDS-01 (stock value at cost and at retail)',
    },
    async ({ browser, request, rec }) => {
      const k = await home(request, a);
      const ov = await get<{ lowStockCount: number; outOfStockCount: number; totalItems: number; valueAtCost: number | null; valueAtRetail: number }>(request, a, '/stock/overview');
      const val = await report(request, a, 'inventory_valuation', '');
      const perProduct = E.products.map((p) => {
        const row = val.rows.find((r) => r.product === p.name);
        return { name: p.name, want: p.stock, got: row ? Number(row.stock) : null };
      });
      rec.seen(`units per product: ${perProduct.map((p) => `${p.name} expected ${p.want} · report ${p.got}`).join(' | ')}`);
      rec.seen(`units: expected ${E.stockUnits} · Stock ${ov.totalItems} · report ${kpiOf(val, 'units')} | value at cost: expected ${E.stockAtCost} · Home ${k.stockValue?.cost} · Stock ${ov.valueAtCost} · report ${kpiOf(val, 'valueAtCost')} | value at retail: expected ${E.stockAtRetail} · Home ${k.stockValue?.retail} · Stock ${ov.valueAtRetail} · report ${kpiOf(val, 'valueAtRetail')}`);
      rec.seen(`alerts: expected ${E.lowStock} low + ${E.outOfStock} out · Home ${k.products?.lowStock} low + ${k.products?.outOfStock} out · Stock ${ov.lowStockCount} low + ${ov.outOfStockCount} out`);
      const page = await userPage(browser, a);
      await open(page, '/fr/home', '[data-testid="home-kpis"] [data-kpi="stock"]');
      const homeStock = await tile(page, '[data-testid="home-kpis"]', 'stock');
      const homeProducts = await tile(page, '[data-testid="home-kpis"]', 'products');
      await open(page, '/fr/stock', '[data-testid="stock-tiles"]');
      const stockTiles = await textOf(page, '[data-testid="stock-tiles"]', 400);
      await rec.shot(page, 'stock-dashboard');
      await open(page, '/fr/products', 'main table tbody tr');
      const productsHead = flat((await page.locator('main').first().innerText()).split('Importer')[0] ?? '', 200);
      await open(page, '/fr/reports/inventory_valuation', '[data-testid="report-kpis"]');
      const reportTiles = await textOf(page, '[data-testid="report-kpis"]', 400);
      await rec.shot(page, 'report-valuation');
      rec.seen(`screens — Home: « ${homeProducts} » « ${homeStock} » · Stock: « ${stockTiles} » · Products: « ${productsHead} » · report: « ${reportTiles} »`);
      expect(perProduct.filter((p) => p.got !== p.want).map((p) => p.name), 'products whose units differ from the book').toEqual([]);
      expect([k.stockValue?.cost, ov.valueAtCost, kpiOf(val, 'valueAtCost')], 'value at cost: Home, Stock, report').toEqual([E.stockAtCost, E.stockAtCost, E.stockAtCost]);
      expect([k.stockValue?.retail, ov.valueAtRetail, kpiOf(val, 'valueAtRetail')], 'value at retail: Home, Stock, report').toEqual([E.stockAtRetail, E.stockAtRetail, E.stockAtRetail]);
      expect([ov.totalItems, kpiOf(val, 'units')], 'units: Stock, report').toEqual([E.stockUnits, E.stockUnits]);
      expect([k.products?.lowStock, k.products?.outOfStock, ov.lowStockCount, ov.outOfStockCount], 'low / out: Home then Stock').toEqual([E.lowStock, E.outOfStock, E.lowStock, E.outOfStock]);
      expect(has(homeStock, E.stockAtCost), 'Home tile shows the value at cost').toBe(true);
      expect(has(stockTiles, E.stockAtCost) && has(stockTiles, E.stockAtRetail) && has(stockTiles, E.stockUnits), 'Stock tiles show cost, retail and units').toBe(true);
      expect(has(reportTiles, E.stockAtCost) && has(reportTiles, E.stockAtRetail), 'report tiles show cost and retail').toBe(true);
      // the screens write one alert count: low + out together (« 2 stock faible », « 2 dont 1 en rupture »)
      expect(has(homeProducts, E.lowStock + E.outOfStock), 'Home: products in alert').toBe(true);
    },
  );

  /* ================================================================== statistics ==== */
  wfCase(
    {
      id: 'NUM-004', area: 'numbers', kind: 'workflow', title: 'Statistics › overview: revenue, net revenue, pipeline, cash collected, orders — same as Home and « Ventes par période »',
      factors: { shop: 'numbers shop', screens: 'Statistiques › Vue d’ensemble · Home · report Ventes par période', period: '30 days' },
      steps: ['Open Statistiques (30 j)', 'Read the tiles and the block « Chiffres d’argent »', 'Compare with Home and with the report « Ventes par période »'],
      expected: `Revenue ${fmt(E.revenue)} DA (${E.deliveredOrders} delivered orders), net revenue ${fmt(E.netRevenue)} DA (revenue − ${fmt(E.deliveryFees)} DA of delivery fees), pipeline ${fmt(E.pipeline)} DA, cash collected ${fmt(E.cashCollected)} DA, ${E.orders} orders — one figure per name on the three screens.`,
      spec: `${SPEC_MONEY}; « One name, one figure » (same §)`,
    },
    async ({ browser, request, rec }) => {
      const ov = (await analytics(request, a, 'overview')).kpis as unknown as OverviewKpis;
      const k = await home(request, a);
      const rep = await report(request, a, 'sales_by_period');
      const page = await userPage(browser, a);
      await open(page, '/fr/analytics?period=30d', '[data-testid="analytics-kpis"] [data-kpi="revenue"]');
      const tiles = {
        revenue: await tile(page, '[data-testid="analytics-kpis"]', 'revenue'),
        orders: await tile(page, '[data-testid="analytics-kpis"]', 'orders'),
        net: await tile(page, '[data-testid="money-figures"]', 'netRevenue'),
        pipeline: await tile(page, '[data-testid="money-figures"]', 'pipeline'),
        cash: await tile(page, '[data-testid="money-figures"]', 'cashCollected'),
      };
      rec.seen(`revenue: expected ${E.revenue} · dashboard ${k.revenue30d?.value} · statistics ${ov.revenue?.value} (screen « ${tiles.revenue} ») · report ${kpiOf(rep, 'revenue')}`);
      rec.seen(`net revenue: expected ${E.netRevenue} · statistics ${ov.netRevenue?.value} (screen « ${tiles.net} ») · report ${kpiOf(rep, 'netRevenue')}`);
      rec.seen(`pipeline: expected ${E.pipeline} · dashboard ${k.pipeline} · statistics ${ov.pipeline?.value} (screen « ${tiles.pipeline} »)`);
      rec.seen(`cash collected: expected ${E.cashCollected} · dashboard ${k.cashCollected30d} · statistics ${ov.cashCollected?.value} (screen « ${tiles.cash} »)`);
      rec.seen(`orders: expected ${E.orders} · dashboard ${k.orders30d?.value} · statistics ${ov.orders?.value} (screen « ${tiles.orders} »)`);
      await rec.shot(page, 'statistics-overview');
      expect([ov.revenue?.value, k.revenue30d?.value, kpiOf(rep, 'revenue')], 'revenue: statistics, dashboard, report').toEqual([E.revenue, E.revenue, E.revenue]);
      expect([ov.netRevenue?.value, kpiOf(rep, 'netRevenue')], 'net revenue: statistics, report').toEqual([E.netRevenue, E.netRevenue]);
      expect([ov.pipeline?.value, k.pipeline], 'pipeline: statistics, dashboard').toEqual([E.pipeline, E.pipeline]);
      expect([ov.cashCollected?.value, k.cashCollected30d], 'cash collected: statistics, dashboard').toEqual([E.cashCollected, E.cashCollected]);
      expect([ov.orders?.value, k.orders30d?.value], 'orders: statistics, dashboard').toEqual([E.orders, E.orders]);
      expect(has(tiles.revenue, E.revenue) && has(tiles.net, E.netRevenue) && has(tiles.pipeline, E.pipeline) && has(tiles.cash, E.cashCollected) && has(tiles.orders, E.orders), 'the Statistics screen writes the five figures').toBe(true);
    },
  );

  wfCase(
    {
      id: 'NUM-005', area: 'numbers', kind: 'workflow', title: 'Statistics › « Taux de livraison »: a rate of the orders shipped, never above 100 %',
      factors: { shop: 'numbers shop', screen: 'Statistiques › Vue d’ensemble and › Commandes', figure: 'delivery rate', mix: '5 orders delivered by the shop itself, 1 through the courier, 1 old' },
      steps: ['Open Statistiques (30 j)', 'Read the tile « Taux de livraison » and its line « sur N expédiées »', 'Open the tab Commandes and read « Livrées · x % des expédiées »'],
      expected: `The delivery rate is delivered ÷ shipped orders of the period. Every delivered order left the shop first (by courier or delivered by the shop), so the ${E.deliveredOrders} delivered orders are at most 100 % of the shipped ones: the tile shows a rate between 0 and 100 %.`,
      spec: 'docs/implementation/assumptions-log.md 2026-10-13 M8 (« delivery rate = delivered ÷ shipped orders of the period »); docs/specs/04-business-rules.md §22 « Delivery figures » (J08-7)',
    },
    async ({ browser, request, rec }) => {
      const ov = (await analytics(request, a, 'overview')).kpis as unknown as OverviewKpis;
      const page = await userPage(browser, a);
      await open(page, '/fr/analytics?period=30d', '[data-testid="analytics-kpis"] [data-kpi="deliveryRate"]');
      const t1 = await tile(page, '[data-testid="analytics-kpis"]', 'deliveryRate');
      await rec.shot(page, 'delivery-rate');
      await open(page, '/fr/analytics/orders?period=30d', '[data-testid="analytics-kpis"] [data-kpi="delivered"]');
      const t2 = await tile(page, '[data-testid="analytics-kpis"]', 'delivered');
      rec.seen(`expected ≤ 100 % (${E.deliveredOrders} delivered) · statistics data ${ov.deliveryRate?.value} % with ${JSON.stringify(ov.deliveryRate?.hint)} · overview tile « ${t1} » · Commandes tile « ${t2} »`);
      rec.note('The base « expédiées » counts only the orders that got a parcel (courier or « marquer expédiée »); an order marked delivered by the shop without a parcel is in « livrées » but not in « expédiées ».');
      await rec.shot(page, 'orders-tab-delivered');
      expect(ov.deliveryRate?.value ?? 0, 'delivery rate in %').toBeLessThanOrEqual(100);
    },
  );

  wfCase(
    {
      id: 'NUM-006', area: 'numbers', kind: 'workflow', title: 'Statistics › Commandes: orders by status and by source, cancelled %, returned %',
      factors: { shop: 'numbers shop', screen: 'Statistiques › Commandes', period: '30 days', figures: 'by status · by source · cancelled % · returned %' },
      steps: ['Open Statistiques › Commandes (30 j)', 'Read the tiles, « Entonnoir & par source » and the status counts'],
      expected: `${E.orders} orders, all typed by hand (source « Manuel »). By status: ${Object.entries(E.byStatus).map(([s, n]) => `${s} ${n}`).join(', ')}. Cancelled ${round1((E.cancelledOrders * 100) / E.orders)} % (cancelled ÷ orders placed); returned ${round1((E.returnedOrders * 100) / (E.deliveredOrders + E.returnedOrders))} % (returned ÷ delivered + returned); revenue ${fmt(E.revenue)} DA.`,
      spec: 'docs/specs/04-business-rules.md §22 « Delivery figures » (one return rate: returned ÷ (delivered + returned)); docs/implementation/assumptions-log.md 2026-10-13 M8 (cancelled % = cancelled ÷ placed); 03-functional-modules.md ANA-02',
    },
    async ({ browser, request, rec }) => {
      const tab = await analytics(request, a, 'orders');
      const k = tab.kpis as unknown as OverviewKpis;
      const byStatus = Object.fromEntries((tab.byStatus as { status: string; count: number }[]).map((r) => [r.status, r.count]));
      const bySource = Object.fromEntries((tab.bySource as { source: string; orders: number; delivered: number; revenue: number }[]).map((r) => [r.source, r.orders]));
      const wantCancelled = round1((E.cancelledOrders * 100) / E.orders);
      const wantReturned = round1((E.returnedOrders * 100) / (E.deliveredOrders + E.returnedOrders));
      const page = await userPage(browser, a);
      await open(page, '/fr/analytics/orders?period=30d', '[data-testid="analytics-kpis"] [data-kpi="orders"]');
      const tiles = await textOf(page, '[data-testid="analytics-kpis"]', 700);
      const source = await textOf(page, '[data-testid="by-source"]', 300);
      rec.seen(`by status: expected ${JSON.stringify(E.byStatus)} · statistics ${JSON.stringify(byStatus)}`);
      rec.seen(`by source: expected manual ${E.orders} · statistics ${JSON.stringify(bySource)} · screen « ${source} »`);
      rec.seen(`cancelled: expected ${wantCancelled} % · statistics ${k.cancelledPct?.value} % | returned: expected ${wantReturned} % · statistics ${k.returnedPct?.value} % | delivered: expected ${E.deliveredOrders} · statistics ${k.delivered?.value} | revenue: expected ${E.revenue} · statistics ${k.revenue?.value}`);
      rec.seen(`tiles on screen: « ${tiles} »`);
      await rec.shot(page, 'statistics-orders');
      expect(byStatus, 'orders by status').toEqual(E.byStatus);
      expect(bySource, 'orders by source').toEqual({ manual: E.orders });
      expect([k.orders?.value, k.delivered?.value, k.revenue?.value], 'orders, delivered, revenue').toEqual([E.orders, E.deliveredOrders, E.revenue]);
      expect([k.cancelledPct?.value, k.returnedPct?.value], 'cancelled %, returned %').toEqual([wantCancelled, wantReturned]);
      expect(has(tiles, E.orders) && has(tiles, wantCancelled) && has(tiles, wantReturned), 'the tiles write orders, cancelled % and returned %').toBe(true);
    },
  );

  wfCase(
    {
      id: 'NUM-007', area: 'numbers', kind: 'workflow', title: 'Statistics › Livraison, per courier: parcels, delivered, returned, cash collected by the courier, courier fees',
      factors: { shop: 'numbers shop', screen: 'Statistiques › Livraison, table « Par transporteur »', courier: 'ZR Express (fake)', parcels: '1 on the way, 1 delivered, 1 returned' },
      steps: ['Open Statistiques › Livraison (30 j)', 'Read the line of the courier in « Par transporteur » and the tile « Frais transporteur »'],
      expected: `ZR Express: ${E.parcels} parcels, ${E.parcelsDelivered} delivered, ${E.parcelsReturned} returned (return rate ${round1((E.parcelsReturned * 100) / (E.parcelsDelivered + E.parcelsReturned))} % of the parcels delivered or returned), cash collected ${fmt(E.codByCourier)} DA (the order delivered through the courier), courier fees = ${E.parcels} × the courier's home price for Alger.`,
      spec: 'docs/specs/04-business-rules.md §22 « Delivery figures » (COD encaissé = the Caisse figure; return rate = returned ÷ (delivered + returned) parcels)',
    },
    async ({ browser, request, rec }) => {
      const tab = await analytics(request, a, 'delivery');
      const couriers = tab.couriers as { provider: string; name: string; parcels: number; delivered: number; returned: number; returnedPct: number | null; codCollected: number; courierFees: number }[];
      const zr = couriers.find((c) => c.provider === 'zrexpress');
      const wantFees = shop.courierHomeCost === null ? null : shop.courierHomeCost * E.parcels;
      const page = await userPage(browser, a);
      await open(page, '/fr/analytics/delivery?period=30d', '[data-testid="tab-table"]');
      const table = await textOf(page, '[data-testid="tab-table"]', 500);
      const feesTile = await tile(page, '[data-testid="analytics-kpis"]', 'courierFees');
      rec.seen(`ZR Express: expected ${E.parcels} parcels · ${E.parcelsDelivered} delivered · ${E.parcelsReturned} returned · COD ${E.codByCourier} — statistics ${zr?.parcels} parcels · ${zr?.delivered} delivered · ${zr?.returned} returned (${zr?.returnedPct} %) · COD ${zr?.codCollected}`);
      rec.seen(`courier fees: expected ${wantFees} (${E.parcels} × ${shop.courierHomeCost}) · statistics ${zr?.courierFees} · tile « ${feesTile} »`);
      rec.seen(`table on screen: « ${table} »`);
      await rec.shot(page, 'statistics-delivery');
      expect([zr?.parcels, zr?.delivered, zr?.returned], 'ZR Express: parcels, delivered, returned').toEqual([E.parcels, E.parcelsDelivered, E.parcelsReturned]);
      expect(zr?.codCollected, 'cash collected by the courier').toBe(E.codByCourier);
      expect(zr?.returnedPct, 'return rate of the courier').toBe(round1((E.parcelsReturned * 100) / (E.parcelsDelivered + E.parcelsReturned)));
      if (wantFees !== null) expect(zr?.courierFees, 'courier fees of the 3 parcels').toBe(wantFees);
      else rec.note('The fake courier gave no price list: courier fees not checked.');
      expect(has(table, E.codByCourier), 'the table writes the cash collected by the courier').toBe(true);
    },
  );

  wfCase(
    {
      id: 'NUM-008', area: 'numbers', kind: 'question', title: 'Parcel figures and the shop’s own deliveries: which orders count as parcels in Statistics › Livraison and in Livraison & suivi?',
      factors: { shop: 'numbers shop', screens: 'Statistiques › Livraison · Livraison & suivi', mix: '3 courier parcels (1 on the way, 1 delivered, 1 returned); 6 orders delivered by the shop itself; 1 delivered by the shop, then returned' },
      steps: ['Open Statistiques › Livraison (30 j): tile « Expédiées », the line under « Frais transporteur », the line « Livraison propre »', 'Open Livraison & suivi: tiles « Livrées · 30 j » and « Retournées · 30 j »'],
      expected: `Record only (the specs give the parcel figures for parcels; they do not say whether an order the shop delivers itself with « Marquer livrée », without a parcel, is one). Reference of the book: ${E.parcels} courier parcels — ${E.parcelsDelivered} delivered, ${E.parcelsReturned} returned, ${fmt(E.customerFeesOnParcels)} DA of delivery fees charged on them; ${E.deliveredOrders} orders delivered in all and ${E.returnedOrders} returned. To read: do the own deliveries count as parcels all the time, never, or only in some outcomes?`,
      spec: 'docs/specs/04-business-rules.md §1.2 (« Manual → delivered without shipment sets deliveryStatus=delivered »), §22 « Delivery figures » (« Livrées · 30 j » = delivered ÷ (delivered + returned) parcels; « customer fees of the parcels shipped in the period, next to their courier cost »)',
    },
    async ({ browser, request, rec }) => {
      const tab = await analytics(request, a, 'delivery');
      const k = tab.kpis as unknown as OverviewKpis;
      const couriers = tab.couriers as { provider: string; name: string; parcels: number; delivered: number; returned: number }[];
      const own = couriers.find((c) => c.provider === 'manual');
      const page = await userPage(browser, a);
      await open(page, '/fr/analytics/delivery?period=30d', '[data-testid="analytics-kpis"] [data-kpi="shipped"]');
      const shippedTile = await tile(page, '[data-testid="analytics-kpis"]', 'shipped');
      const feesTile = await tile(page, '[data-testid="analytics-kpis"]', 'courierFees');
      await rec.shot(page, 'statistics-delivery-tiles');
      await open(page, '/fr/delivery', '[data-testid="delivery-kpis"]');
      const deliveredTile = await tile(page, '[data-testid="delivery-kpis"]', 'delivered');
      const returnedTile = await tile(page, '[data-testid="delivery-kpis"]', 'returned');
      await rec.shot(page, 'delivery-screen');
      const byHand = BOOK.filter((e) => e.end === 'delivered-hand').length;
      rec.seen(`parcels shipped: book ${E.parcels} courier parcels · statistics ${k.shipped?.value} ${JSON.stringify(k.shipped?.hint)} · tile « ${shippedTile} »`);
      rec.seen(`customer fees « sur ces colis »: book ${E.customerFeesOnParcels} on the courier parcels · statistics ${k.courierFees?.hint?.customerFees} · tile « ${feesTile} »`);
      rec.seen(`line « Livraison propre »: ${own ? `${own.parcels} parcel(s), ${own.delivered} delivered, ${own.returned} returned` : 'no line'} — the book has ${byHand} orders delivered by the shop itself and 1 delivered by the shop then returned`);
      rec.seen(`Livraison & suivi: book ${E.parcelsDelivered} courier parcel delivered / ${E.parcelsReturned} returned (${E.deliveredOrders} orders delivered / ${E.returnedOrders} returned in all) · tiles « ${deliveredTile} » / « ${returnedTile} »`);
      const ownCounted = own?.parcels ?? 0;
      rec.note(
        ownCounted === 0
          ? 'Today: an order the shop delivers itself without a parcel is in no parcel figure.'
          : ownCounted >= byHand + 1
            ? 'Today: every order the shop delivers itself counts as a parcel « Livraison propre ».'
            : `Today: of the ${byHand + 1} orders the shop delivered itself, only ${ownCounted} is a parcel « Livraison propre » — the one returned afterwards (the return creates the parcel). So the own deliveries show 0 % delivered and 100 % returned, « Expédiées » and « facturés aux clients sur ces colis » include that order but not the ${byHand} delivered ones, and « Retournées · 30 j » of Livraison & suivi counts it while « Livrées · 30 j » counts none of the ${byHand}.`,
      );
      expect(shippedTile, 'the tile « Expédiées » is on screen').toMatch(/EXPÉDIÉES/i);
      expect(deliveredTile, 'the tile « Livrées · 30 j » is on screen').toMatch(/LIVRÉES/i);
    },
  );

  wfCase(
    {
      id: 'NUM-009', area: 'numbers', kind: 'workflow', title: 'Products sold: quantities, gross sales and margin — Statistics › Produits, « Produits les plus vendus », « Ventes par produit »',
      factors: { shop: 'numbers shop', screens: 'Statistiques › Produits · report Produits les plus vendus · report Ventes par produit', period: '30 days' },
      steps: ['Open Statistiques › Produits (30 j)', 'Open the reports « Produits les plus vendus » and « Ventes par produit »', 'Read quantity and gross sales per product, and the average margin'],
      expected: `Only the delivered orders sell: ${E.products.map((p) => `${p.name} ${p.soldQty} unit(s) = ${fmt(p.grossSales)} DA`).join(', ')}; ${E.unitsSold} units and ${fmt(E.grossSales)} DA of gross sales (line amounts before the 500 DA discount, without delivery fees); cost of the units sold ${fmt(E.cogs)} DA; average margin ${round1(((E.grossSales - E.cogs) * 100) / E.grossSales)} %.`,
      spec: 'docs/specs/04-business-rules.md §4 (« Ventes brutes = line amounts before document discounts and without delivery fees »; « Marge moyenne = (Ventes brutes − COGS) ÷ Ventes brutes », the same number in Ventes par produit and Statistiques › Produits)',
    },
    async ({ browser, request, rec }) => {
      const tab = await analytics(request, a, 'products');
      const k = tab.kpis as unknown as OverviewKpis;
      const statRows = tab.products as { name: string; sold: number; revenue: number }[];
      const top = await report(request, a, 'top_products');
      const byProduct = await report(request, a, 'sales_by_product');
      const wantMargin = round1(((E.grossSales - E.cogs) * 100) / E.grossSales);
      const wrong: string[] = [];
      const lines = E.products.map((p) => {
        const s = statRows.find((r) => r.name === p.name);
        const t = top.rows.find((r) => r.product === p.name);
        const v = byProduct.rows.find((r) => r.product === p.name);
        const got = [s?.sold, s?.revenue, t?.quantity, t?.grossSales, v?.quantity, v?.grossSales, v?.cogs];
        if (JSON.stringify(got) !== JSON.stringify([p.soldQty, p.grossSales, p.soldQty, p.grossSales, p.soldQty, p.grossSales, p.cogs])) wrong.push(p.name);
        return `${p.name}: expected ${p.soldQty} · ${p.grossSales} (cost ${p.cogs}) — statistics ${s?.sold} · ${s?.revenue} — top products ${t?.quantity} · ${t?.grossSales} — sales by product ${v?.quantity} · ${v?.grossSales} (cost ${v?.cogs})`;
      });
      rec.seen(lines.join(' | '));
      rec.seen(`units: expected ${E.unitsSold} · statistics ${k.unitsSold?.value} · top products ${kpiOf(top, 'quantity')} · sales by product ${kpiOf(byProduct, 'quantity')} | gross sales: expected ${E.grossSales} · top products ${kpiOf(top, 'grossSales')} · sales by product ${kpiOf(byProduct, 'grossSales')} | margin: expected ${wantMargin} % · statistics ${k.avgMarginPct?.value} % · sales by product ${kpiOf(byProduct, 'marginPct')} %`);
      const page = await userPage(browser, a);
      await open(page, '/fr/analytics/products?period=30d', '[data-testid="tab-table"]');
      const statScreen = await textOf(page, '[data-testid="analytics-kpis"]', 400);
      await rec.shot(page, 'statistics-products');
      await open(page, '/fr/reports/top_products?period=30d', '[data-testid="report-totals"]');
      const table = await reportTable(page);
      await rec.shot(page, 'report-top-products');
      rec.seen(`screens — statistics tiles « ${statScreen} » · report totals row « ${table.totals.join(' | ')} »`);
      expect(wrong, 'products whose quantity, gross sales or cost differ from the book').toEqual([]);
      expect([k.unitsSold?.value, kpiOf(top, 'quantity'), kpiOf(byProduct, 'quantity')], 'units sold: statistics, top products, sales by product').toEqual([E.unitsSold, E.unitsSold, E.unitsSold]);
      expect([kpiOf(top, 'grossSales'), kpiOf(byProduct, 'grossSales')], 'gross sales: top products, sales by product').toEqual([E.grossSales, E.grossSales]);
      expect([k.avgMarginPct?.value, kpiOf(byProduct, 'marginPct')], 'average margin: statistics, sales by product').toEqual([wantMargin, wantMargin]);
      expect(numbersOf(table.totals), 'totals row on screen holds units and gross sales').toEqual(expect.arrayContaining([E.unitsSold, E.grossSales]));
    },
  );

  /* ================================================================== reports ==== */
  wfCase(
    {
      id: 'NUM-010', area: 'numbers', kind: 'workflow', title: 'Report « Ventes par période »: revenue per day, delivered orders, delivery fees, net revenue, discount, average basket',
      factors: { shop: 'numbers shop', screen: 'report Ventes par période', period: '30 days', days: 'today and 3 days ago' },
      steps: ['Open Rapports › Ventes par période (30 j)', 'Read the tiles, the line of today, the line of 3 days ago and the TOTAL row'],
      expected: `Today: ${T.deliveredOrders} delivered orders, ${fmt(T.revenue)} DA, fees ${fmt(T.deliveryFees)}, net ${fmt(T.netRevenue)}, discount ${fmt(T.discounts)}. Three days ago: ${D3.deliveredOrders} order, ${fmt(D3.revenue)} DA, fees ${fmt(D3.deliveryFees)}, net ${fmt(D3.netRevenue)}. TOTAL: ${E.deliveredOrders} orders, ${fmt(E.revenue)} DA, fees ${fmt(E.deliveryFees)}, net ${fmt(E.netRevenue)}, discount ${fmt(E.discounts)}; average basket ${fmt(E.avgBasket)} DA (revenue ÷ delivered orders).`,
      spec: `${SPEC_MONEY}; « Panier moyen = Revenue ÷ (completed counter sales + delivered orders) of the period »`,
    },
    async ({ browser, request, rec }) => {
      const rep = await report(request, a, 'sales_by_period');
      const row = (day: string) => rep.rows.find((r) => r.day === day) ?? {};
      const pick = (r: Json) => [r.deliveredOrders, r.ordersRevenue, r.revenue, r.deliveryFees, r.netRevenue, r.discount];
      const today = pick(row(shop.day));
      const old = pick(row(algiersDay(3)));
      const totals = pick(rep.totals ?? {});
      const page = await userPage(browser, a);
      await open(page, '/fr/reports/sales_by_period?period=30d', '[data-testid="report-totals"]');
      const tiles = await textOf(page, '[data-testid="report-kpis"]', 400);
      const table = await reportTable(page);
      rec.seen(`today: expected ${[T.deliveredOrders, T.revenue, T.revenue, T.deliveryFees, T.netRevenue, T.discounts].join(' · ')} — report ${today.join(' · ')} — screen first row « ${(table.rows[0] ?? []).join(' | ')} »`);
      rec.seen(`3 days ago: expected ${[D3.deliveredOrders, D3.revenue, D3.revenue, D3.deliveryFees, D3.netRevenue, D3.discounts].join(' · ')} — report ${old.join(' · ')}`);
      rec.seen(`total: expected ${[E.deliveredOrders, E.revenue, E.revenue, E.deliveryFees, E.netRevenue, E.discounts].join(' · ')} — report ${totals.join(' · ')} — screen TOTAL « ${table.totals.join(' | ')} »`);
      rec.seen(`average basket: expected ${E.avgBasket} · report ${kpiOf(rep, 'avgBasket')} · tiles « ${tiles} »`);
      await rec.shot(page, 'report-sales-by-period');
      expect(today, 'line of today').toEqual([T.deliveredOrders, T.revenue, T.revenue, T.deliveryFees, T.netRevenue, T.discounts]);
      expect(old, 'line of 3 days ago').toEqual([D3.deliveredOrders, D3.revenue, D3.revenue, D3.deliveryFees, D3.netRevenue, D3.discounts]);
      expect(totals, 'TOTAL row').toEqual([E.deliveredOrders, E.revenue, E.revenue, E.deliveryFees, E.netRevenue, E.discounts]);
      expect(kpiOf(rep, 'avgBasket'), 'average basket').toBe(E.avgBasket);
      expect(numbersOf(table.totals), 'TOTAL row on screen').toEqual(expect.arrayContaining([E.deliveredOrders, E.revenue, E.deliveryFees, E.netRevenue, E.discounts]));
      expect(has(tiles, E.revenue) && has(tiles, E.netRevenue) && has(tiles, E.avgBasket), 'tiles: revenue, net revenue, average basket').toBe(true);
    },
  );

  wfCase(
    {
      id: 'NUM-011', area: 'numbers', kind: 'workflow', title: 'Report « Marges & rentabilité » (profit & loss): revenue, cost of the units sold, gross margin, return fee, net result',
      factors: { shop: 'numbers shop', screen: 'report Marges & rentabilité', period: '30 days', costs: 'every product has a purchase price' },
      steps: ['Open Rapports › Marges & rentabilité (30 j)', 'Read each line of the table'],
      expected: `Revenue ${fmt(E.revenue)} DA (delivered orders); cost of sales ${fmt(E.cogs)} DA (purchase price × units of the delivered orders); gross margin ${fmt(E.revenue - E.cogs)} DA; expenses ${fmt(E.returnCosts)} DA (the return fee of the parcel returned by the courier; the order returned without a courier costs nothing); net result ${fmt(E.revenue - E.cogs - E.returnCosts)} DA.`,
      spec: 'docs/specs/04-business-rules.md §4 (« P&L: COGS = Σ lines × cost price snapshot … expenses = manual cash expenses + product expenses + return costs; purchases are not subtracted again »), §3 (Order → returned: expense « shipping » = grid returnPrice for a courier parcel only)',
    },
    async ({ browser, request, rec }) => {
      const rep = await report(request, a, 'profit_loss');
      const line = (key: string) => (rep.rows.find((r) => r.line === key)?.amount as number | undefined) ?? null;
      const want = { revenue: E.revenue, cogs: E.cogs, grossMargin: E.revenue - E.cogs, returnCosts: E.returnCosts, expenses: E.returnCosts, net: E.revenue - E.cogs - E.returnCosts };
      const got = Object.fromEntries(Object.keys(want).map((key) => [key, line(key)]));
      const page = await userPage(browser, a);
      await open(page, '/fr/reports/profit_loss?period=30d', '[data-testid="report-table"]');
      const tiles = await textOf(page, '[data-testid="report-kpis"]', 500);
      const table = await reportTable(page);
      rec.seen(`expected ${JSON.stringify(want)} · report ${JSON.stringify(got)}`);
      rec.seen(`dashboard revenue ${(await home(request, a)).revenue30d?.value} · report revenue ${got.revenue}`);
      rec.seen(`screen: tiles « ${tiles} » · lines « ${table.rows.map((r) => r.join(' ')).join(' | ')} »`);
      await rec.shot(page, 'report-profit-loss');
      expect(got, 'profit & loss lines').toEqual(want);
      expect(has(tiles, want.revenue) && has(tiles, want.cogs) && has(tiles, want.grossMargin) && has(tiles, want.net), 'tiles: revenue, cost, margin, net').toBe(true);
    },
  );

  wfCase(
    {
      id: 'NUM-012', area: 'numbers', kind: 'workflow', title: 'Money collected: report « Paiements », « Encaissés » of Statistics and Home, and the cash register entries are one amount',
      factors: { shop: 'numbers shop', screens: 'report Paiements · Statistiques · Home data · Caisse', period: '30 days', payments: '7 cash on delivery + 1 deposit' },
      steps: ['Open Rapports › Paiements (30 j)', 'Read « Encaissé », the number of payments and the split by mode', 'Compare with « Encaissés » of Statistics and with the entries of the cash register'],
      expected: `Collected ${fmt(E.cashCollected)} DA in ${E.deliveredOrders + 1} payments: ${E.deliveredOrders} cash-on-delivery payments (${fmt(E.revenue)} DA, mode « COD ») and the deposit of 1 000 DA (mode « Espèces »); nothing paid out to suppliers. The same ${fmt(E.cashCollected)} DA is « Encaissés » in Statistics and Home and the entries of the cash register.`,
      spec: `${SPEC_MONEY}; « Mode COD = cash collected at delivery; a cash deposit recorded before delivery is Espèces »`,
    },
    async ({ browser, request, rec }) => {
      const rep = await report(request, a, 'payments');
      const ov = (await analytics(request, a, 'overview')).kpis as unknown as OverviewKpis;
      const k = await home(request, a);
      const reg = await report(request, a, 'cash_register');
      const byMode: Record<string, number> = {};
      for (const r of rep.rows) byMode[String(r.method)] = (byMode[String(r.method)] ?? 0) + Number(r.received ?? 0);
      const page = await userPage(browser, a);
      await open(page, '/fr/reports/payments?period=30d', '[data-testid="report-totals"]');
      const tiles = await textOf(page, '[data-testid="report-kpis"]', 300);
      const table = await reportTable(page);
      rec.seen(`collected: expected ${E.cashCollected} · report Paiements ${kpiOf(rep, 'received')} (${kpiOf(rep, 'count')} payments, paid out ${kpiOf(rep, 'paid')}) · statistics ${ov.cashCollected?.value} · dashboard ${k.cashCollected30d} · cash register entries ${kpiOf(reg, 'income')}`);
      rec.seen(`by mode: expected cod ${E.revenue} + cash 1000 · report ${JSON.stringify(byMode)}`);
      rec.seen(`screen: tiles « ${tiles} » · TOTAL « ${table.totals.join(' | ')} »`);
      await rec.shot(page, 'report-payments');
      expect([kpiOf(rep, 'received'), ov.cashCollected?.value, k.cashCollected30d, kpiOf(reg, 'income')], 'collected: report, statistics, dashboard, cash register').toEqual([E.cashCollected, E.cashCollected, E.cashCollected, E.cashIn]);
      expect([kpiOf(rep, 'count'), kpiOf(rep, 'paid')], 'payments, paid out').toEqual([E.deliveredOrders + 1, 0]);
      expect(byMode, 'split by mode').toEqual({ cod: E.revenue, cash: 1000 });
      expect(has(tiles, E.cashCollected), 'tile « Encaissé »').toBe(true);
    },
  );

  wfCase(
    {
      id: 'NUM-013', area: 'numbers', kind: 'workflow', title: 'Returns: report « Retours & motifs », « Retournées » of Statistics › Commandes and the return fee — one return rate',
      factors: { shop: 'numbers shop', screens: 'report Retours & motifs · Statistiques › Commandes', period: '30 days', returns: '1 parcel returned by the courier (fee 250), 1 order returned after a delivery by the shop' },
      steps: ['Open Rapports › Retours & motifs (30 j)', 'Read the tiles and the line of each product', 'Compare the rate with Statistiques › Commandes'],
      expected: `${E.returnedOrders} returned orders; return rate ${round1((E.returnedOrders * 100) / (E.deliveredOrders + E.returnedOrders))} % = returned ÷ (delivered + returned) orders, the same in the report and in Statistics; return fees ${fmt(E.returnCosts)} DA; 1 unit of « ${CATALOGUE.parfum.name} » and 1 unit of « ${CATALOGUE.foulard.name} » returned.`,
      spec: 'docs/specs/04-business-rules.md §22 « Delivery figures » (J08r-6: « one return rate in the app — returned ÷ (delivered + returned) parcels / orders … Analytics › Commandes, reports »), §3 (return fee D27)',
    },
    async ({ browser, request, rec }) => {
      const rep = await report(request, a, 'return_ratio');
      const st = (await analytics(request, a, 'orders')).kpis as unknown as OverviewKpis;
      const wantRate = round1((E.returnedOrders * 100) / (E.deliveredOrders + E.returnedOrders));
      const returned = Object.fromEntries(rep.rows.map((r) => [String(r.product), Number(r.returned)]));
      const wantReturned = Object.fromEntries((Object.keys(CATALOGUE) as ProductKey[]).map((key) => [CATALOGUE[key].name, key === 'parfum' || key === 'foulard' ? 1 : 0]));
      const page = await userPage(browser, a);
      await open(page, '/fr/reports/return_ratio?period=30d', '[data-testid="report-totals"]');
      const tiles = await textOf(page, '[data-testid="report-kpis"]', 300);
      rec.seen(`returned orders: expected ${E.returnedOrders} · report ${kpiOf(rep, 'returnedOrders')} · statistics ${st.returnedPct?.hint?.returned} | rate: expected ${wantRate} % · report ${kpiOf(rep, 'returnRate')} % · statistics ${st.returnedPct?.value} % | return fees: expected ${E.returnCosts} · report ${kpiOf(rep, 'returnCosts')}`);
      rec.seen(`units returned per product: expected ${JSON.stringify(wantReturned)} · report ${JSON.stringify(returned)}`);
      rec.seen(`screen tiles « ${tiles} »`);
      await rec.shot(page, 'report-returns');
      expect([kpiOf(rep, 'returnedOrders'), kpiOf(rep, 'returnRate'), kpiOf(rep, 'returnCosts')], 'report: returned orders, rate, fees').toEqual([E.returnedOrders, wantRate, E.returnCosts]);
      expect(st.returnedPct?.value, 'Statistics › Commandes: returned %').toBe(wantRate);
      expect(returned, 'units returned per product').toEqual(wantReturned);
      expect(has(tiles, wantRate) && has(tiles, E.returnCosts), 'tiles: rate and fees').toBe(true);
    },
  );

  wfCase(
    {
      id: 'NUM-014', area: 'numbers', kind: 'workflow', title: 'Report « Meilleurs clients »: revenue per client, the loyal client first, total = revenue',
      factors: { shop: 'numbers shop', screen: 'report Meilleurs clients', period: '30 days', client: `${LOYAL}: 2 delivered orders and 1 cancelled` },
      steps: ['Open Rapports › Meilleurs clients (30 j)', 'Read the first line and the TOTAL row'],
      expected: `${E.deliveredOrders - 1} clients bought (one of them twice). First: ${LOYAL}, ${E.loyal.delivered} delivered orders, ${fmt(E.loyal.spent)} DA (his cancelled order counts for nothing). TOTAL: ${E.deliveredOrders} delivered orders, ${fmt(E.revenue)} DA = the revenue, because every order has an identified client.`,
      spec: 'docs/specs/04-business-rules.md §4 (Meilleurs clients: « Revenus des clients identifiés », count column « Commandes livrées »)',
    },
    async ({ browser, request, rec }) => {
      const rep = await report(request, a, 'top_customers');
      const first = rep.rows[0] ?? {};
      const page = await userPage(browser, a);
      await open(page, '/fr/reports/top_customers?period=30d', '[data-testid="report-totals"]');
      const table = await reportTable(page);
      rec.seen(`first: expected ${LOYAL} · ${E.loyal.delivered} · ${E.loyal.spent} — report ${first.client} · ${first.deliveredOrders} · ${first.revenue} — screen « ${(table.rows[0] ?? []).join(' | ')} »`);
      rec.seen(`total: expected ${E.deliveredOrders} orders · ${E.revenue} — report ${rep.totals?.deliveredOrders} · ${rep.totals?.revenue} (tile ${kpiOf(rep, 'identifiedRevenue')}, ${kpiOf(rep, 'clients')} clients) — screen TOTAL « ${table.totals.join(' | ')} »`);
      await rec.shot(page, 'report-top-customers');
      expect([first.client, first.deliveredOrders, first.revenue], 'first client').toEqual([LOYAL, E.loyal.delivered, E.loyal.spent]);
      expect([rep.totals?.deliveredOrders, rep.totals?.revenue, kpiOf(rep, 'identifiedRevenue'), kpiOf(rep, 'clients')], 'total orders, revenue, tile, clients').toEqual([E.deliveredOrders, E.revenue, E.revenue, E.deliveredOrders - 1]);
      expect(numbersOf(table.rows[0] ?? []), 'first line on screen').toEqual(expect.arrayContaining([E.loyal.delivered, E.loyal.spent]));
    },
  );

  wfCase(
    {
      id: 'NUM-015', area: 'numbers', kind: 'workflow', title: 'Reports « Journal de caisse » and « Encaissements vs décaissements »: entries, exits, closing balance',
      factors: { shop: 'numbers shop', screens: 'report Journal de caisse · report Encaissements vs décaissements', period: '30 days' },
      steps: ['Open Rapports › Journal de caisse (30 j)', 'Read the tiles and the lines', 'Open Rapports › Encaissements vs décaissements'],
      expected: `Entries ${fmt(E.cashIn)} DA (one line per delivered order + the deposit: ${E.deliveredOrders + 1} lines), exits ${fmt(E.cashOut)} DA (the return fee: 1 line), closing balance ${fmt(E.cashBalance)} DA — the same in the two reports. No line for a cancelled order or for the order returned after its delivery.`,
      spec: 'docs/specs/04-business-rules.md §3 (cash register column: delivered COD = income; returned = auto income rows removed + expense « shipping »; cancelled = auto rows removed), 03-functional-modules.md GDS-08',
    },
    async ({ browser, request, rec }) => {
      const reg = await report(request, a, 'cash_register');
      const flow = await report(request, a, 'cash_flow');
      const incomeLines = reg.rows.filter((r) => Number(r.income) > 0).length;
      const expenseLines = reg.rows.filter((r) => Number(r.expense) > 0).length;
      const noMoney = shop.orders.filter((m) => ['O08', 'O09', 'O14'].includes(m.key)).map((m) => m.number);
      const strangers = reg.rows.filter((r) => noMoney.includes(String(r.reference))).map((r) => `${r.reference} ${r.description}`);
      const page = await userPage(browser, a);
      await open(page, '/fr/reports/cash_register?period=30d', '[data-testid="report-totals"]');
      const tiles = await textOf(page, '[data-testid="report-kpis"]', 300);
      await rec.shot(page, 'report-cash-register');
      await open(page, '/fr/reports/cash_flow?period=30d', '[data-testid="report-totals"]');
      const flowTiles = await textOf(page, '[data-testid="report-kpis"]', 300);
      rec.seen(`entries: expected ${E.cashIn} in ${E.deliveredOrders + 1} lines · journal ${kpiOf(reg, 'income')} in ${incomeLines} lines · cash flow ${kpiOf(flow, 'income')}`);
      rec.seen(`exits: expected ${E.cashOut} in 1 line · journal ${kpiOf(reg, 'expense')} in ${expenseLines} line(s) · cash flow ${kpiOf(flow, 'expense')}`);
      rec.seen(`closing balance: expected ${E.cashBalance} · journal ${kpiOf(reg, 'closingBalance')} · cash flow ${kpiOf(flow, 'closingBalance')}`);
      rec.seen(`lines of cancelled / returned-after-delivery orders: ${strangers.length ? strangers.join(' ; ') : 'none'}`);
      rec.seen(`screens: journal « ${tiles} » · cash flow « ${flowTiles} »`);
      await rec.shot(page, 'report-cash-flow');
      expect([kpiOf(reg, 'income'), kpiOf(flow, 'income')], 'entries').toEqual([E.cashIn, E.cashIn]);
      expect([kpiOf(reg, 'expense'), kpiOf(flow, 'expense')], 'exits').toEqual([E.cashOut, E.cashOut]);
      expect([kpiOf(reg, 'closingBalance'), kpiOf(flow, 'closingBalance')], 'closing balance').toEqual([E.cashBalance, E.cashBalance]);
      expect([incomeLines, expenseLines], 'income lines, expense lines').toEqual([E.deliveredOrders + 1, 1]);
      expect(strangers, 'no cash line for a cancelled or returned order').toEqual([]);
      expect(has(tiles, E.cashIn) && has(tiles, E.cashBalance) && has(flowTiles, E.cashIn), 'tiles write entries and balance').toBe(true);
    },
  );

  /* ================================================================== cash screen, orders list, client ==== */
  wfCase(
    {
      id: 'NUM-016', area: 'numbers', kind: 'workflow', title: 'Cash screen: one entry per order delivered with cash on delivery, the deposit, one exit for the return fee, the balance',
      factors: { shop: 'numbers shop', screen: 'Caisse', period: 'today, then 30 days', mode: 'advanced stock mode' },
      steps: ['Open Caisse (today)', 'Read the tiles and the lines', 'Switch to 30 days'],
      expected: `Today: entries ${fmt(T.cashIn)} DA, exits ${fmt(T.cashOut)} DA, opening ${fmt(D3.cashIn)} DA (the order of 3 days ago), balance ${fmt(E.cashBalance)} DA, ${T.deliveredOrders + 2} lines. Each delivered order has one line « Commande #… livrée (COD) » of its total; the deposit one line of 1 000 DA; the parcel returned by the courier one exit of ${GRID.returnFee} DA. 30 days: entries ${fmt(E.cashIn)} DA.`,
      spec: 'docs/specs/04-business-rules.md §1.4 (COD rule: « → delivered while unpaid ⇒ amountPaid = total … income cash row = total (COD - delivered) »), §3 (cash register column), §4 (Caisse tiles = the journal’s Entrées / Sorties)',
    },
    async ({ browser, request, rec }) => {
      type Row = { type: string; amount: number; category: string; reference: { label: string } | null; description: string };
      const rows = await get<Row[]>(request, a, `/cash?pageSize=50&from=${algiersDay(29)}&to=${shop.day}`);
      const stats = await get<{ openingBalance: number; income: number; expense: number; currentBalance: number; counts: { rows: number } }>(request, a, '/cash/stats');
      const missing: string[] = [];
      for (const e of BOOK) {
        const number = shop.orders.find((m) => m.key === e.key)!.number;
        const mine = rows.filter((r) => r.reference?.label === number);
        const want = e.end === 'delivered-hand' || e.end === 'delivered-courier' ? [`income ${e.total}`] : e.deposit ? [`income ${e.deposit}`] : e.end === 'returned-courier' ? [`expense ${GRID.returnFee}`] : [];
        const got = mine.map((r) => `${r.type} ${r.amount}`);
        if (JSON.stringify(got) !== JSON.stringify(want)) missing.push(`${e.key} ${number} (${e.what}): expected [${want.join(', ')}] seen [${got.join(', ')}]`);
      }
      const page = await userPage(browser, a);
      await open(page, '/fr/cash', '[data-testid="cash-kpis"] [data-kpi="income"]');
      const today = { income: await tile(page, '[data-testid="cash-kpis"]', 'income'), expense: await tile(page, '[data-testid="cash-kpis"]', 'expense'), current: await tile(page, '[data-testid="cash-kpis"]', 'current'), count: await textOf(page, '[data-testid="cash-count"]') };
      await rec.shot(page, 'cash-today');
      await open(page, '/fr/cash?period=30d', '[data-testid="cash-kpis"] [data-kpi="income"]');
      const month = { income: await tile(page, '[data-testid="cash-kpis"]', 'income'), count: await textOf(page, '[data-testid="cash-count"]') };
      rec.seen(`today — entries: expected ${T.cashIn} · data ${stats.income} · tile « ${today.income} » | exits: expected ${T.cashOut} · data ${stats.expense} · tile « ${today.expense} » | opening: expected ${D3.cashIn} · data ${stats.openingBalance} | balance: expected ${E.cashBalance} · data ${stats.currentBalance} · tile « ${today.current} » | lines: expected ${T.deliveredOrders + 2} · « ${today.count} »`);
      rec.seen(`30 days — entries: expected ${E.cashIn} · tile « ${month.income} » · « ${month.count} »`);
      rec.seen(`order by order: ${missing.length ? missing.join(' ; ') : 'every order has exactly the cash lines the rule gives'}`);
      await rec.shot(page, 'cash-30-days');
      expect(missing, 'orders whose cash lines differ from the rule').toEqual([]);
      expect([stats.income, stats.expense, stats.openingBalance, stats.currentBalance], 'today: entries, exits, opening, balance').toEqual([T.cashIn, T.cashOut, D3.cashIn, E.cashBalance]);
      expect(has(today.income, T.cashIn) && has(today.expense, T.cashOut) && has(today.current, E.cashBalance), 'tiles of today').toBe(true);
      expect(amounts(today.count)[0], 'lines of today').toBe(T.deliveredOrders + 2);
      expect(has(month.income, E.cashIn), 'tile of 30 days').toBe(true);
    },
  );

  wfCase(
    {
      id: 'NUM-017', area: 'numbers', kind: 'workflow', title: 'Orders list: the stats line and the status tabs count the book',
      factors: { shop: 'numbers shop', screen: 'Commandes', figures: 'to confirm · to ship · in transit · delivered % · revenue 30 d · tabs' },
      steps: ['Open Commandes', 'Read the five tiles above the list and the counts of the status tabs'],
      expected: `${E.orders} orders; to confirm ${E.toConfirm}; to ship 3 (confirmed or in preparation, not sent); in transit 1; delivered ${round1((E.deliveredOrders * 100) / E.orders)} % of the orders placed (${E.deliveredOrders} of ${E.orders}); ${E.returnedOrders} returns; revenue ${fmt(E.revenue)} DA over 30 days. Tabs: ${Object.entries(E.byStatus).map(([s, n]) => `${s} ${n}`).join(', ')}.`,
      spec: 'docs/specs/04-business-rules.md §22 « Delivery figures » (« on Commandes = delivered ÷ orders placed, said in its label »), §4 (Revenue), 08-web-screens.md (orders list)',
    },
    async ({ browser, request, rec }) => {
      const s = await get<{ total: number; toConfirm: number; confirmedNotSent: number; inTransit: number; delivered30d: number; deliveredPct30d: number; returns: number; revenue30d: number; pipeline: number; byStatus: Record<string, number>; sourceMix: Record<string, number> }>(request, a, '/orders/stats');
      const toShip = BOOK.filter((e) => e.end === 'confirmed' || e.end === 'preparing').length;
      const wantPct = round1((E.deliveredOrders * 100) / E.orders);
      const page = await userPage(browser, a);
      await open(page, '/fr/orders', '[data-testid="orders-kpis"] [data-kpi="revenue"]');
      const tiles = await textOf(page, '[data-testid="orders-kpis"]', 500);
      const tabs = flat((await page.locator('main').first().innerText()).match(/Toutes[\s\S]{0,160}?Annulées\s*\d+/)?.[0] ?? '', 250);
      rec.seen(`expected: total ${E.orders} · to confirm ${E.toConfirm} · to ship ${toShip} · in transit 1 · delivered ${E.deliveredOrders} (${wantPct} %) · returns ${E.returnedOrders} · revenue ${E.revenue} · pipeline ${E.pipeline}`);
      rec.seen(`list data: total ${s.total} · to confirm ${s.toConfirm} · to ship ${s.confirmedNotSent} · in transit ${s.inTransit} · delivered ${s.delivered30d} (${s.deliveredPct30d} %) · returns ${s.returns} · revenue ${s.revenue30d} · pipeline ${s.pipeline} · by status ${JSON.stringify(s.byStatus)} · source ${JSON.stringify(s.sourceMix)}`);
      rec.seen(`screen: tiles « ${tiles} » · tabs « ${tabs} »`);
      await rec.shot(page, 'orders-stats');
      expect([s.total, s.toConfirm, s.confirmedNotSent, s.inTransit, s.delivered30d, s.deliveredPct30d, s.returns, s.revenue30d, s.pipeline], 'stats line').toEqual([E.orders, E.toConfirm, toShip, 1, E.deliveredOrders, wantPct, E.returnedOrders, E.revenue, E.pipeline]);
      expect(Object.fromEntries(Object.entries(s.byStatus).filter(([, n]) => n > 0)), 'tabs').toEqual(E.byStatus);
      expect(has(tiles, E.revenue) && has(tiles, wantPct), 'tiles write the revenue and the delivered %').toBe(true);
      expect(tabs).toMatch(new RegExp(`Toutes ${E.orders} .*Livrées ${E.deliveredOrders} .*Retournées ${E.returnedOrders} .*Annulées ${E.cancelledOrders}`));
    },
  );

  wfCase(
    {
      id: 'NUM-018', area: 'numbers', kind: 'workflow', title: 'Client page: number of orders and amount spent of a client with 2 delivered orders and 1 cancelled',
      factors: { shop: 'numbers shop', screens: 'client page · clients list', client: `${LOYAL}: 6 000 + 4 600 delivered, 1 800 cancelled` },
      steps: [`Open the page of ${LOYAL}`, 'Read « Commandes + ventes », « Dépensé » and the note under the tiles', 'Read his line in the clients list'],
      expected: `Spent ${fmt(E.loyal.spent)} DA = the totals of his ${E.loyal.delivered} delivered orders; ${E.loyal.delivered} orders counted; the cancelled order is listed in his orders but adds nothing to the amount spent.`,
      spec: 'docs/specs/03-functional-modules.md CLI-04 (« Aggregates recomputed from data (delivered orders + sales), never incremented »), 04-business-rules.md §3 (Client aggregates: recompute on delivered / cancelled / returned)',
    },
    async ({ browser, request, rec }) => {
      type ClientView = { orderCount: number; totalSpent: number; deliveredCount: number; cancelCount: number; metrics: { orders: number; delivered: number; spent: number; cancels: number } };
      const c = await get<ClientView>(request, a, `/clients/${shop.loyalId}`);
      const returnedClient = shop.orders.find((m) => m.key === 'O14')!.clientId;
      const r = await get<ClientView>(request, a, `/clients/${returnedClient}`);
      const page = await userPage(browser, a);
      await open(page, `/fr/clients/${shop.loyalId}`, '[data-metric="spent"]');
      const ordersTile = await textOf(page, '[data-metric="orders"]');
      const spentTile = await textOf(page, '[data-metric="spent"]');
      const note = await textOf(page, '[data-testid="client-cancels-note"]');
      await rec.shot(page, 'client-page');
      await open(page, `/fr/clients?q=${encodeURIComponent(LOYAL)}`, `tr[data-row="${shop.loyalId}"]`);
      const row = await textOf(page, `tr[data-row="${shop.loyalId}"]`);
      rec.seen(`orders: expected ${E.loyal.delivered} delivered (+ ${E.loyal.cancelled} cancelled, ${E.loyal.orders} placed) · client data: counted ${c.orderCount}, delivered ${c.deliveredCount}, cancelled ${c.cancelCount}, placed ${c.metrics.orders} · tile « ${ordersTile} » · note « ${note} »`);
      rec.seen(`spent: expected ${E.loyal.spent} · client data ${c.totalSpent} · tile « ${spentTile} » · list row « ${row} »`);
      rec.seen(`the client whose only order was delivered then returned: counted ${r.orderCount} order, spent ${r.totalSpent} DA (expected 0 DA)`);
      await rec.shot(page, 'clients-list');
      expect([c.totalSpent, c.metrics.spent], 'amount spent').toEqual([E.loyal.spent, E.loyal.spent]);
      expect([c.deliveredCount, c.cancelCount], 'delivered, cancelled').toEqual([E.loyal.delivered, E.loyal.cancelled]);
      expect(r.totalSpent, 'a returned order is not money spent').toBe(0);
      expect(has(spentTile, E.loyal.spent), 'tile « Dépensé »').toBe(true);
      expect(has(ordersTile, E.loyal.delivered), 'tile « Commandes + ventes »').toBe(true);
      expect(has(row, E.loyal.spent), 'clients list row').toBe(true);
    },
  );

  /* ================================================================== periods ==== */
  wfCase(
    {
      id: 'NUM-019', area: 'numbers', kind: 'workflow', title: 'Period filter in Algiers time: today, 7 days, one past day, yesterday — an order delivered at 00:20 belongs to today',
      factors: { shop: 'numbers shop', screens: 'Statistiques · report Ventes par période · report Journal de caisse', periods: 'today · 7 days · custom (3 days ago) · custom (yesterday)', clock: 'Africa/Algiers = UTC+1' },
      steps: ['Open Statistiques with « Aujourd’hui », « 7 j », then « Personnalisé » on the day of the old order, then on yesterday', 'Read revenue, orders and cash collected each time', 'Read the same periods in the reports'],
      expected: `Today: revenue ${fmt(T.revenue)} DA, ${T.orders} orders, collected ${fmt(T.cashCollected)} DA — it includes the order placed at 00:10 and delivered at 00:20 Algiers time (23:10 / 23:20 of the day before in UTC). 7 days: ${fmt(E.revenue)} DA, ${E.orders} orders. The day 3 days ago alone: ${fmt(D3.revenue)} DA, ${D3.orders} order. Yesterday alone: 0 DA, 0 order.`,
      spec: 'docs/specs/04-business-rules.md §8 (dates & time: periods in Africa/Algiers, UTC stored), §4 (Revenue on deliveredAt; Cash collected on the orders placed in the period); 03-functional-modules.md ANA-02 (presets + custom, Africa/Algiers)',
    },
    async ({ browser, request, rec }) => {
      const old = algiersDay(3);
      const yesterday = algiersDay(1);
      const periods = [
        { name: 'today', q: 'period=today', want: [T.revenue, T.orders, T.cashCollected] },
        { name: '7 days', q: 'period=7d', want: [E.revenue, E.orders, E.cashCollected] },
        { name: `custom ${old}`, q: `period=custom&from=${old}&to=${old}`, want: [D3.revenue, D3.orders, D3.cashCollected] },
        { name: `custom ${yesterday} (yesterday)`, q: `period=custom&from=${yesterday}&to=${yesterday}`, want: [0, 0, 0] },
      ];
      const page = await userPage(browser, a);
      const wrong: string[] = [];
      for (const p of periods) {
        const ov = (await analytics(request, a, 'overview', p.q)).kpis as unknown as OverviewKpis;
        const rep = await report(request, a, 'sales_by_period', p.q);
        const reg = await report(request, a, 'cash_register', p.q);
        const got = [ov.revenue?.value, ov.orders?.value, ov.cashCollected?.value];
        await page.goto(`/fr/analytics?${p.q}`);
        const ready = page.locator('[data-testid="analytics-kpis"] [data-kpi="revenue"], [data-testid="analytics-empty"]').first();
        await expect(ready).toBeVisible({ timeout: 60_000 });
        const empty = await page.getByTestId('analytics-empty').isVisible().catch(() => false);
        const screen = empty ? await textOf(page, '[data-testid="analytics-empty"]', 80) : `${await tile(page, '[data-testid="analytics-kpis"]', 'revenue')} / ${await tile(page, '[data-testid="analytics-kpis"]', 'orders')}`;
        const chip = await textOf(page, '[data-testid="range-chip"]', 80);
        rec.seen(`${p.name}: expected revenue ${p.want[0]} · orders ${p.want[1]} · collected ${p.want[2]} — statistics ${got.join(' · ')} — report Ventes par période ${kpiOf(rep, 'revenue')} — cash journal entries ${kpiOf(reg, 'income')} — screen (${chip}) « ${screen} »`);
        await rec.shot(page, `statistics-${p.name.replace(/[^a-z0-9]+/gi, '-').replace(/-$/, '')}`);
        if (JSON.stringify(got) !== JSON.stringify(p.want) || kpiOf(rep, 'revenue') !== p.want[0]) wrong.push(p.name);
        if (!empty && !has(screen, p.want[0]!)) wrong.push(`${p.name} (screen)`);
      }
      if (!shop.midnight) rec.note('Run before 00:40 Algiers: the order « just after midnight » is dated now, the midnight boundary is not exercised.');
      expect(wrong, 'periods whose figures differ from the book').toEqual([]);
    },
  );

  /* ================================================================== exported files ==== */
  wfCase(
    {
      id: 'NUM-020', area: 'numbers', kind: 'workflow', title: 'Export CSV of « Ventes par période » (7 days): the file equals the screen',
      factors: { shop: 'numbers shop', screen: 'report Ventes par période', period: '7 days', file: 'CSV (immediate)' },
      steps: ['Open Rapports › Ventes par période (7 j)', 'Exporter › CSV', 'Open the file and compare each line and the totals with the table on screen'],
      expected: `The file holds the same 7 day lines as the screen with the same numbers (today: ${T.deliveredOrders} orders · ${fmt(T.revenue)} DA; 3 days ago: ${fmt(D3.revenue)} DA) and the same totals (${fmt(E.revenue)} DA of revenue, ${fmt(E.netRevenue)} DA net).`,
      spec: 'docs/specs/03-functional-modules.md GDS-10 (reports: period picker, export), 13-acceptance-tests.md AT-RPT-01 (CSV ≤ 5 000 rows immediate)',
    },
    async ({ browser, request, rec }) => {
      const page = await userPage(browser, a);
      await open(page, '/fr/reports/sales_by_period?period=7d', '[data-testid="report-totals"]');
      const table = await reportTable(page);
      const answer = page.waitForResponse((r) => /\/reports\/sales_by_period\?.*format=csv/.test(r.url()), { timeout: 60_000 });
      await page.getByTestId('report-export').click();
      await page.locator('[data-export="csv"]').click();
      const body = (await (await answer).json()) as { data: { url: string; fileName: string; rows: number } };
      const file = parseCsv((await download(request, body.data.url)).toString('utf8'));
      await rec.shot(page, 'export-csv');
      const screenRows = table.rows.map((r) => numbersOf(r.slice(1)).join(' '));
      const fileRows = file.slice(1).map((r) => numbersOf(r.slice(1)).join(' '));
      const fileDayRows = fileRows.slice(0, screenRows.length);
      const fileTotals = file.length - 1 > screenRows.length ? numbersOf(file[file.length - 1]!.slice(1)) : null;
      rec.seen(`file ${body.data.fileName}: header « ${(file[0] ?? []).join(' ; ')} » · ${file.length - 1} line(s) after the header`);
      rec.seen(`screen: ${screenRows.length} day lines, first « ${screenRows[0]} », TOTAL « ${numbersOf(table.totals).join(' ')} » — file: first « ${fileRows[0]} », last line « ${(file[file.length - 1] ?? []).join(' ; ')} »`);
      rec.seen(`expected today ${[0, 0, T.deliveredOrders, T.revenue, T.revenue, T.deliveryFees, T.netRevenue, T.discounts].join(' ')} · totals revenue ${E.revenue} net ${E.netRevenue}`);
      if (!fileTotals) rec.note('The CSV file has no totals line: the totals of the screen are checked against the sum of its lines.');
      const sumCol = (i: number) => fileDayRows.reduce((s, r) => s + Number(r.split(' ')[i] ?? 0), 0);
      expect(screenRows.length, '7 day lines on screen').toBe(7);
      expect(fileDayRows, 'the day lines of the file = the day lines of the screen').toEqual(screenRows);
      expect(fileRows[0], 'line of today in the file').toBe([0, 0, T.deliveredOrders, T.revenue, T.revenue, T.deliveryFees, T.netRevenue, T.discounts].join(' '));
      expect([sumCol(4), sumCol(6)], 'revenue and net revenue summed over the file').toEqual([E.revenue, E.netRevenue]);
      if (fileTotals) expect(fileTotals, 'totals line of the file = TOTAL of the screen').toEqual(numbersOf(table.totals));
    },
  );

  wfCase(
    {
      id: 'NUM-021', area: 'numbers', kind: 'workflow', title: 'Export Excel of « Produits les plus vendus » (30 days): the file equals the screen',
      factors: { shop: 'numbers shop', screen: 'report Produits les plus vendus', period: '30 days', file: 'XLSX (background job)' },
      steps: ['Open Rapports › Produits les plus vendus (30 j)', 'Exporter › Excel', 'Wait for the file, open it and compare each product line with the table on screen'],
      expected: `The Excel file holds the 5 products with the quantity and gross sales shown on screen (${E.products.map((p) => `${p.name} ${p.soldQty} · ${fmt(p.grossSales)}`).join(', ')}), ${E.unitsSold} units and ${fmt(E.grossSales)} DA in all.`,
      spec: 'docs/specs/03-functional-modules.md GDS-10 (export XLSX), 13-acceptance-tests.md AT-RPT-01 (XLSX always a job)',
    },
    async ({ browser, request, rec }) => {
      const page = await userPage(browser, a);
      await open(page, '/fr/reports/top_products?period=30d', '[data-testid="report-totals"]');
      const table = await reportTable(page);
      const answer = page.waitForResponse((r) => /\/reports\/top_products\?.*format=xlsx/.test(r.url()), { timeout: 60_000 });
      await page.getByTestId('report-export').click();
      await page.locator('[data-export="xlsx"]').click();
      const started = (await (await answer).json()) as { data: { jobId: string } };
      const job = await jobDone(request, a, started.data.jobId);
      rec.seen(`export job: ${job.status}`);
      expect(job.status, 'the Excel export ends').toBe('done');
      const file = readXlsx(await download(request, job.resultUrl!));
      await rec.shot(page, 'export-xlsx');
      const wrong: string[] = [];
      const lines = E.products.map((p) => {
        const onScreen = table.rows.find((r) => r.includes(p.name));
        const inFile = file.find((r) => r.map(String).includes(p.name));
        const s = onScreen ? numbersOf(onScreen) : [];
        const f = inFile ? numbersOf(inFile) : [];
        const ok = [p.soldQty, p.grossSales].every((n) => s.includes(n) && f.includes(n));
        if (!ok) wrong.push(p.name);
        return `${p.name}: expected ${p.soldQty} · ${p.grossSales} — screen « ${(onScreen ?? []).join(' | ')} » — file « ${(inFile ?? []).join(' | ')} »`;
      });
      rec.seen(`file: header « ${(file.find((r) => r.length > 3) ?? []).join(' ; ')} » · ${file.length} line(s)`);
      rec.seen(lines.join(' || '));
      const fileUnits = file.filter((r) => E.products.some((p) => r.map(String).includes(p.name))).length;
      rec.seen(`screen TOTAL « ${table.totals.join(' | ')} » · file last line « ${(file[file.length - 1] ?? []).join(' | ')} »`);
      expect(wrong, 'products whose line differs between the book, the screen and the file').toEqual([]);
      expect(fileUnits, 'the 5 products are in the file').toBe(E.products.length);
      expect(numbersOf(table.totals), 'TOTAL on screen').toEqual(expect.arrayContaining([E.unitsSold, E.grossSales]));
    },
  );

  /* ================================================================== figures after a change (playground) ==== */
  type Figures = { revenue: number; delivered: number; pipeline: number; cash: number; orders: number; statRevenue: number; statReturned: number; caisseIn: number; caisseOut: number; balance: number; pnlRevenue: number; pnlReturnCosts: number };
  async function figures(request: Parameters<typeof home>[0]): Promise<Figures> {
    const k = await home(request, b);
    const ov = (await analytics(request, b, 'orders', 'period=today')).kpis as unknown as OverviewKpis;
    const cash = await get<{ income: number; expense: number; currentBalance: number }>(request, b, '/cash/stats');
    const pnl = await report(request, b, 'profit_loss', 'period=today');
    const line = (key: string) => Number(pnl.rows.find((r) => r.line === key)?.amount ?? 0);
    return { revenue: k.revenue30d?.value ?? 0, delivered: k.revenueSources30d?.deliveredOrders ?? 0, pipeline: k.pipeline ?? 0, cash: k.cashCollected30d ?? 0, orders: k.orders30d?.value ?? 0, statRevenue: ov.revenue?.value ?? 0, statReturned: Number(ov.returnedPct?.hint?.returned ?? 0), caisseIn: cash.income, caisseOut: cash.expense, balance: cash.currentBalance, pnlRevenue: line('revenue'), pnlReturnCosts: line('returnCosts') };
  }
  const delta = (after: Figures, before: Figures) => Object.fromEntries((Object.keys(after) as (keyof Figures)[]).map((key) => [key, after[key] - before[key]])) as Figures;
  const stockOf = async (request: Parameters<typeof home>[0], productId: string) => (await get<{ stock: number }>(request, b, `/products/${productId}`)).stock;

  wfCase(
    {
      id: 'NUM-022', area: 'numbers', kind: 'workflow', title: 'After a change: an order delivered by the shop, then returned — revenue, cash, stock and client totals come back',
      factors: { shop: 'playground', order: '2 units × 2 500 + 600 delivery = 5 600 DA', path: 'confirmed → delivered by the shop → returned (units put back)', courier: 'none' },
      steps: ['Note the figures', 'Create the order, confirm it, mark it delivered: read the figures', 'Mark it returned with the units put back in stock: read the figures again', 'Open Statistiques (today) and the order page'],
      expected: 'After the delivery: revenue, cash collected and the cash register entries each + 5 600 DA, stock − 2, the client has spent 5 600 DA. After the return: revenue, cash collected and cash entries are back to their value before the order (the income line is removed), no return fee (no courier), stock back to its start, the client has spent 0 DA and has 1 return; the order still counts among the orders placed.',
      spec: 'docs/specs/04-business-rules.md §3 (« Order → returned: + qty restored … auto income rows removed; + expense shipping = grid returnPrice for a courier parcel only — a self-delivered parcel … books no return fee »; client aggregates recomputed), §4 (Revenue = delivered orders)',
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, b, { name: 'Parfum Retour', price: 2500, cost: 1500, stock: 10 });
      const before = await figures(request);
      const o = await placeOrder(request, b, { lines: [{ productId: p.id, quantity: 2 }], to: 'home', client: { name: 'Salim Retour', phone: uniquePhone() } });
      await move(request, b, o.id, 'confirmed');
      await deliverByHand(request, b, o.id);
      const mid = await until(() => figures(request), (f) => f.statRevenue - before.statRevenue === 5600 && f.pnlRevenue - before.pnlRevenue === 5600, { timeoutMs: 45_000 });
      const stockMid = await stockOf(request, p.id);
      const clientMid = await get<{ totalSpent: number }>(request, b, `/clients/${o.client.id}`);
      const dMid = delta(mid, before);
      rec.seen(`after the delivery (expected +5600 revenue / cash / entries, stock 8, spent 5600): dashboard revenue +${dMid.revenue} · statistics +${dMid.statRevenue} · P&L +${dMid.pnlRevenue} · collected +${dMid.cash} · cash entries +${dMid.caisseIn} · stock ${stockMid} · client spent ${clientMid.totalSpent}`);
      await must(request, b, 'POST', `/orders/${o.id}/return`, { reason: 'refused', restoreStock: true });
      const end = await until(() => figures(request), (f) => f.statRevenue === before.statRevenue && f.pnlRevenue === before.pnlRevenue, { timeoutMs: 45_000 });
      const stockEnd = await stockOf(request, p.id);
      const clientEnd = await get<{ totalSpent: number; returnCount: number; orderCount: number }>(request, b, `/clients/${o.client.id}`);
      const dEnd = delta(end, before);
      const after = await orderOf(request, b, o.id);
      rec.seen(`after the return (expected 0 everywhere, stock 10, spent 0, 1 return, orders +1): dashboard revenue ${dEnd.revenue} · statistics ${dEnd.statRevenue} · P&L ${dEnd.pnlRevenue} · collected ${dEnd.cash} · cash entries ${dEnd.caisseIn} · cash exits ${dEnd.caisseOut} · P&L return fees ${dEnd.pnlReturnCosts} · orders +${dEnd.orders} · returned +${dEnd.statReturned} · stock ${stockEnd} · client spent ${clientEnd.totalSpent}, returns ${clientEnd.returnCount} · order: ${after.status}, paid ${after.amountPaid}`);
      const page = await userPage(browser, b);
      await open(page, `/fr/orders/${o.id}`, 'main');
      await expect(page.getByText(after.number).first()).toBeVisible({ timeout: 30_000 });
      const head = flat(await page.locator('main').first().innerText(), 260);
      rec.seen(`order page: « ${head} »`);
      await rec.shot(page, 'order-returned');
      expect([dMid.revenue, dMid.statRevenue, dMid.pnlRevenue, dMid.cash, dMid.caisseIn], 'after the delivery: revenue (dashboard, statistics, P&L), collected, cash entries').toEqual([5600, 5600, 5600, 5600, 5600]);
      expect([stockMid, clientMid.totalSpent], 'after the delivery: stock, client spent').toEqual([8, 5600]);
      expect([dEnd.revenue, dEnd.statRevenue, dEnd.pnlRevenue, dEnd.cash, dEnd.caisseIn, dEnd.caisseOut, dEnd.pnlReturnCosts], 'after the return: revenue ×3, collected, entries, exits, return fees').toEqual([0, 0, 0, 0, 0, 0, 0]);
      expect([dEnd.orders, dEnd.statReturned], 'after the return: orders placed, returned').toEqual([1, 1]);
      expect([stockEnd, clientEnd.totalSpent, clientEnd.returnCount], 'after the return: stock, client spent, returns').toEqual([10, 0, 1]);
      expect(after.status).toBe('returned');
      await expect(page.getByText('Retournée').first()).toBeVisible();
    },
  );

  wfCase(
    {
      id: 'NUM-023', area: 'numbers', kind: 'workflow', title: 'After a change: a confirmed order with a deposit, then cancelled — pipeline, cash and stock come back',
      factors: { shop: 'playground', order: '1 unit × 2 500 + 600 delivery = 3 100 DA, deposit 1 000 DA', path: 'created confirmed with a deposit → cancelled' },
      steps: ['Note the figures', 'Create the order as confirmed with a deposit of 1 000 DA: read the figures', 'Cancel it: read the figures again', 'Open the cash screen and the order page'],
      expected: 'After the order: pipeline + 3 100 DA, cash collected and cash entries + 1 000 DA (the deposit), revenue unchanged, stock − 1. After the cancellation: pipeline, cash collected and cash entries are back to their value before the order (the deposit line is removed, the order shows 0 DA paid), stock back to its start, revenue still unchanged; the order still counts among the orders placed.',
      spec: 'docs/specs/04-business-rules.md §3 (« Order created … + income order for amountPaid if > 0 »; « Order → cancelled (any path): + qty restored …; auto rows removed; amountPaid=0, unpaid »), §4 (Pipeline)',
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, b, { name: 'Parfum Annule', price: 2500, cost: 1500, stock: 10 });
      const before = await figures(request);
      const o = await placeOrder(request, b, { lines: [{ productId: p.id, quantity: 1 }], to: 'home', client: { name: 'Nassim Annule', phone: uniquePhone() }, status: 'confirmed', amountPaid: 1000 });
      const mid = await until(() => figures(request), (f) => f.pipeline - before.pipeline === 3100, { timeoutMs: 30_000 });
      const dMid = delta(mid, before);
      const stockMid = await stockOf(request, p.id);
      rec.seen(`after the order (expected pipeline +3100, collected +1000, entries +1000, revenue 0, stock 9): pipeline +${dMid.pipeline} · collected +${dMid.cash} · cash entries +${dMid.caisseIn} · revenue ${dMid.revenue} · stock ${stockMid}`);
      await must(request, b, 'POST', `/orders/${o.id}/cancel`, { reason: 'changed_mind' });
      const end = await until(() => figures(request), (f) => f.pipeline === before.pipeline && f.caisseIn === before.caisseIn, { timeoutMs: 30_000 });
      const dEnd = delta(end, before);
      const stockEnd = await stockOf(request, p.id);
      const after = await orderOf(request, b, o.id);
      const cashRows = await get<{ reference: { label: string } | null }[]>(request, b, '/cash?pageSize=100');
      const left = cashRows.filter((r) => r.reference?.label === after.number).length;
      rec.seen(`after the cancellation (expected 0 everywhere, stock 10, order unpaid, orders +1): pipeline ${dEnd.pipeline} · collected ${dEnd.cash} · cash entries ${dEnd.caisseIn} · balance ${dEnd.balance} · revenue ${dEnd.revenue} · orders +${dEnd.orders} · stock ${stockEnd} · order: ${after.status}, paid ${after.amountPaid} (${after.paymentStatus}) · cash lines left for it: ${left}`);
      const page = await userPage(browser, b);
      await open(page, '/fr/cash', '[data-testid="cash-kpis"] [data-kpi="income"]');
      rec.seen(`cash screen: « ${await textOf(page, '[data-testid="cash-kpis"]', 300)} »`);
      await rec.shot(page, 'cash-after-cancel');
      await open(page, `/fr/orders/${o.id}`, 'main');
      await expect(page.getByText(after.number).first()).toBeVisible({ timeout: 30_000 });
      await rec.shot(page, 'order-cancelled');
      expect([dMid.pipeline, dMid.cash, dMid.caisseIn, dMid.revenue, stockMid], 'after the order: pipeline, collected, entries, revenue, stock').toEqual([3100, 1000, 1000, 0, 9]);
      expect([dEnd.pipeline, dEnd.cash, dEnd.caisseIn, dEnd.balance, dEnd.revenue], 'after the cancellation: pipeline, collected, entries, balance, revenue').toEqual([0, 0, 0, 0, 0]);
      expect([dEnd.orders, stockEnd, after.status, after.amountPaid, left], 'orders placed, stock, status, paid, cash lines left').toEqual([1, 10, 'cancelled', 0, 0]);
      await expect(page.getByText('Annulée').first()).toBeVisible();
    },
  );

  /* ================================================================== known client points ==== */
  wfCase(
    {
      id: 'NUM-024', area: 'numbers', kind: 'bug', point: 'row 87 · 00-known-points §1.8', title: 'Report filter « Client »: the chosen client is named in the filter, also after a reload',
      factors: { shop: 'playground', screen: 'report Remises', filter: 'Client', action: 'choose one client, then reload the page' },
      steps: ['Give one client a delivered order with a discount', 'Open Rapports › Remises', 'Open the filter « Client », type the name, choose the client', 'Read the filter button', 'Reload the page and read the filter button again'],
      expected: 'The filter button shows the name of the chosen client (« Client : <name> ») — right after choosing and after reloading the page — not « 1 sélectionné ».',
      spec: '00-known-points.md §1.8 (row 87: « The client filter still shows « 1 sélectionné » instead of the name »)',
    },
    async ({ browser, request, rec }) => {
      const name = `Rania Filtre ${Math.random().toString(36).slice(2, 6).replace(/[0-9]/g, 'a')}`;
      const p = await mkProduct(request, b, { name: 'Parfum Remise', price: 3000, cost: 1800, stock: 10 });
      const o = await placeOrder(request, b, { lines: [{ productId: p.id, quantity: 1 }], to: 'home', client: { name, phone: uniquePhone() }, discount: 300 });
      await move(request, b, o.id, 'confirmed');
      await deliverByHand(request, b, o.id);
      const page = await userPage(browser, b);
      await open(page, '/fr/reports/discounts?period=30d', '[data-testid="report-filters"]');
      const filters = page.getByTestId('report-filters');
      const button = filters.getByRole('button', { name: /^Client/ });
      rec.seen(`filter before choosing: « ${flat(await button.innerText())} »`);
      await button.click();
      await page.locator('#report-client').fill(name);
      const option = page.getByTestId('client-results').getByRole('option', { name: new RegExp(name) }).first();
      await expect(option).toBeVisible({ timeout: 30_000 });
      await option.click();
      await expect(page).toHaveURL(/clientId=/, { timeout: 15_000 });
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('report-table').getByText(name).first()).toBeVisible({ timeout: 30_000 });
      const chosen = flat(await button.innerText());
      await rec.shot(page, 'client-filter-before-reload');
      await page.reload();
      await expect(page.getByTestId('report-filters')).toBeVisible({ timeout: 60_000 });
      await expect(page.getByTestId('report-table').getByText(name).first()).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(1500); // the name of a filter is read after the page (the product filter does so)
      const reloaded = flat(await page.getByTestId('report-filters').getByRole('button', { name: /^Client/ }).innerText());
      await rec.shot(page, 'client-filter-after-reload');
      rec.seen(`client chosen: ${name} · filter right after choosing: « ${chosen} » · filter after reload: « ${reloaded} » · the table is filtered on the client: yes`);
      expect(reloaded, 'after reload the filter names the client').toContain(name);
      expect(chosen, 'right after choosing the filter names the client').toContain(name);
    },
  );

  wfCase(
    {
      id: 'NUM-025', area: 'numbers', kind: 'works', point: 'row 87 · 00-known-points §2', title: 'Report filter « Produit »: the chosen product is named in the filter, also after a reload',
      factors: { shop: 'playground', screen: 'report Ventes par produit', filter: 'Produit', action: 'choose one product, then reload the page' },
      steps: ['Sell one product (a delivered order)', 'Open Rapports › Ventes par produit', 'Open the filter « Produit », type the name, choose the product', 'Read the filter button', 'Reload the page and read the filter button again'],
      expected: 'The filter button shows « Produit : <name of the product> » right after choosing and after reloading the page.',
      spec: '00-known-points.md §2 (row 87: « product filter — the name comes back after reload »)',
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, b, { name: 'Robe Filtre', price: 4000, cost: 2000, stock: 10 });
      const o = await placeOrder(request, b, { lines: [{ productId: p.id, quantity: 1 }], to: 'home', client: { name: 'Meriem Filtre', phone: uniquePhone() } });
      await move(request, b, o.id, 'confirmed');
      await deliverByHand(request, b, o.id);
      const page = await userPage(browser, b);
      await open(page, '/fr/reports/sales_by_product?period=30d', '[data-testid="report-filters"]');
      const button = page.getByTestId('report-filters').getByRole('button', { name: /^Produit/ });
      rec.seen(`filter before choosing: « ${flat(await button.innerText())} »`);
      await button.click();
      await page.locator('#report-product').fill(p.name);
      const option = page.locator(`[data-testid="gds-product-results"] [data-product="${p.id}"]`);
      await expect(option).toBeVisible({ timeout: 30_000 });
      await option.click();
      await expect(page).toHaveURL(/productId=/, { timeout: 15_000 });
      await page.keyboard.press('Escape');
      const chosen = flat(await button.innerText());
      await rec.shot(page, 'product-filter-before-reload');
      await page.reload();
      await expect(page.getByTestId('report-filters')).toBeVisible({ timeout: 60_000 });
      const again = page.getByTestId('report-filters').getByRole('button', { name: /^Produit/ });
      await expect(again).toContainText(p.name, { timeout: 20_000 }).catch(() => undefined);
      const reloaded = flat(await again.innerText());
      await rec.shot(page, 'product-filter-after-reload');
      rec.seen(`product chosen: ${p.name} · filter right after choosing: « ${chosen} » · filter after reload: « ${reloaded} »`);
      expect(chosen, 'right after choosing the filter names the product').toContain(p.name);
      expect(reloaded, 'after reload the filter names the product').toContain(p.name);
    },
  );

  wfCase(
    {
      id: 'NUM-026', area: 'numbers', kind: 'bug', point: 'row 85 · 00-known-points §1.9', title: 'Report filter « Fournisseur » with 105 suppliers: every supplier can be reached, or a hint says that more exist',
      factors: { shop: 'playground', screen: 'report Achats par fournisseur', filter: 'Fournisseur', suppliers: '105' },
      steps: ['Create 105 suppliers', 'Open Rapports › Achats par fournisseur', 'Open the filter « Fournisseur »', 'Count the suppliers listed and look for a hint or a search field'],
      expected: 'The 105 suppliers can be chosen in the filter; if the list is cut (at 100), a hint says so and tells how to find the others (as the product picker does: « … tapez un nom ou un SKU pour trouver les autres ») or a search field finds them.',
      spec: '00-known-points.md §1.9 (row 85: « The supplier list stops at 100 with no hint »)',
    },
    async ({ browser, request, rec }) => {
      const first = await api<unknown[]>(request, b, 'GET', '/suppliers?pageSize=25');
      const have = Number((first.meta as { total?: number } | undefined)?.total ?? first.data?.length ?? 0);
      for (let i = have; i < 105; i++) await must(request, b, 'POST', '/suppliers', { name: `Fournisseur ${String(i + 1).padStart(3, '0')} Numbers` });
      const total = Number(((await api<unknown[]>(request, b, 'GET', '/suppliers?pageSize=25')).meta as { total?: number } | undefined)?.total ?? 0);
      const page = await userPage(browser, b);
      await open(page, '/fr/reports/purchases_by_supplier?period=30d', '[data-testid="report-filters"]');
      await page.getByTestId('report-filters').getByRole('button', { name: /^Fournisseur/ }).click();
      const select = page.getByRole('combobox', { name: 'Fournisseur' }).or(page.locator('select[aria-label="Fournisseur"]')).first();
      await expect(select).toBeVisible({ timeout: 30_000 });
      await expect.poll(async () => select.locator('option').count(), { timeout: 30_000 }).toBeGreaterThan(50);
      const options = (await select.locator('option').allInnerTexts()).filter((t) => t.trim() !== 'tous');
      const popover = flat(await page.locator('[data-radix-popper-content-wrapper]').first().evaluate((el) => [...el.querySelectorAll('*')].filter((n) => n.tagName !== 'OPTION' && n.tagName !== 'SELECT' && n.children.length === 0).map((n) => (n as HTMLElement).innerText ?? '').join(' ')), 300);
      const search = await page.locator('[data-radix-popper-content-wrapper] input').count();
      const lastInApp = options[options.length - 1];
      rec.seen(`suppliers in the shop: ${total} · listed in the filter: ${options.length} (last one « ${lastInApp} ») · search field in the filter: ${search ? 'yes' : 'no'} · other text in the filter: « ${popover || 'none'} »`);
      await rec.shot(page, 'supplier-filter');
      const hint = /affich|tapez|rechercher|autres|plus de/i.test(popover);
      expect(total, '105 suppliers exist').toBeGreaterThanOrEqual(105);
      expect(options.length >= total || hint || search > 0, `every supplier is listed (${options.length} of ${total}), or a hint / a search field says how to reach the others`).toBe(true);
    },
  );

  /** More than 105 products in the playground (created once): « Article 001 Numbers » … with a SKU « NUMB-BULK-001-XXXX ». */
  async function manyProducts(request: Parameters<typeof home>[0]): Promise<{ total: number; refused: string }> {
    const count = async () => Number(((await api<unknown[]>(request, b, 'GET', '/products?pageSize=25')).meta as { total?: number } | undefined)?.total ?? 0);
    const total = await count();
    let refused = '';
    for (let i = total; i < 106 && !refused; i++) {
      const r = await api(request, b, 'POST', '/products', { name: `Article ${String(i + 1).padStart(3, '0')} Numbers`, sku: `NUMB-BULK-${String(i + 1).padStart(3, '0')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`, price: 1000 + i, stock: 5 });
      if (r.status >= 300) refused = `${r.status} ${r.error?.code} « ${r.error?.message ?? ''} »`;
    }
    return { total: await count(), refused };
  }
  /** Opens the « Produit » filter of a report and returns its list. */
  async function productFilter(page: Awaited<ReturnType<typeof userPage>>) {
    await open(page, '/fr/reports/sales_by_product?period=30d', '[data-testid="report-filters"]');
    await page.getByTestId('report-filters').getByRole('button', { name: /^Produit/ }).click();
    await page.locator('#report-product').click();
    const results = page.getByTestId('gds-product-results');
    await expect(results.locator('[data-product]').first()).toBeVisible({ timeout: 30_000 });
    return results;
  }

  wfCase(
    {
      id: 'NUM-027', area: 'numbers', kind: 'works', point: 'row 85 · 00-known-points §2', title: 'Report filter « Produit » with more than 100 products: the list says how many are shown and to type a name or a SKU',
      factors: { shop: 'playground', screen: 'report Ventes par produit', filter: 'Produit', products: 'more than 105' },
      steps: ['Create products until the shop has more than 105', 'Open Rapports › Ventes par produit', 'Open the filter « Produit » and click in the search field', 'Read the end of the list'],
      expected: 'The list shows a first page of products and ends with « N produits affichés sur M : tapez un nom ou un SKU pour trouver les autres », M being the number of products of the shop.',
      spec: '00-known-points.md §2 (row 85: product picker — hint « tapez un nom ou un SKU » since 10/12)',
    },
    async ({ browser, request, rec }) => {
      const { total, refused } = await manyProducts(request);
      if (total <= 100) {
        rec.blocked(`The shop could not hold more than 100 products (${total} created; refusal: ${refused || 'none'}): the list cannot be made longer than its first page.`);
        return;
      }
      const page = await userPage(browser, b);
      const results = await productFilter(page);
      const listed = await results.locator('[data-product]').count();
      const more = flat(await page.getByTestId('gds-product-more').innerText({ timeout: 10_000 }).catch(() => ''));
      await rec.shot(page, 'product-picker-hint');
      rec.seen(`products in the shop: ${total} · listed when the filter opens: ${listed} · end of the list: « ${more || 'no hint'} »`);
      expect(more, 'the hint says how many are shown and to type a name or a SKU').toMatch(/produits affichés sur .*tapez un nom ou un SKU/);
      expect(amounts(more), 'the hint gives the number listed and the number of products').toEqual([listed, total]);
    },
  );

  wfCase(
    {
      id: 'NUM-032', area: 'numbers', kind: 'workflow', title: 'Report filter « Produit », following its hint: typing the full name of a product that is not listed brings it into the list',
      factors: { shop: 'playground', screen: 'report Ventes par produit', filter: 'Produit', products: 'more than 105, with names that differ by a number (« Article 081 Numbers »)', typed: 'full name · the number alone · the SKU' },
      steps: ['Open Rapports › Ventes par produit and the filter « Produit »', 'Note a product that is not in the first list', 'Type its full name and read the list', 'Type only the number of its name, then its SKU'],
      expected: 'The hint says « tapez un nom ou un SKU pour trouver les autres »: after typing the full name of a product, that product is in the list (first, or at least among the rows shown); typing its SKU also brings it.',
      spec: 'the picker’s own hint (product-picker: « {shown} produits affichés sur {total} : tapez un nom ou un SKU pour trouver les autres »); docs/implementation/api-contract.md §1 (search: « q= server-side (ILIKE / trigram), min 2 chars »)',
    },
    async ({ browser, request, rec }) => {
      const { total, refused } = await manyProducts(request);
      if (total <= 100) {
        rec.blocked(`The shop could not hold more than 100 products (${total} created; refusal: ${refused || 'none'}): no product is outside the first list.`);
        return;
      }
      const page = await userPage(browser, b);
      const results = await productFilter(page);
      const first = await results.locator('[data-product]').allInnerTexts();
      const all = await get<{ name: string; sku: string }[]>(request, b, '/products?pageSize=100');
      // one of the oldest products: far from the first page, which lists the newest ones
      const target = [...all].reverse().find((x) => /^Article \d+ Numbers$/.test(x.name) && !first.some((l) => l.includes(x.name)));
      if (!target) {
        rec.blocked('Every product read through the API is already in the first list: no hidden product to look for.');
        return;
      }
      const type = async (text: string) => {
        await page.locator('#report-product').fill(text);
        const found = await expect(results.locator('[data-product]', { hasText: target.name }).first()).toBeVisible({ timeout: 12_000 }).then(() => true).catch(() => false);
        const rows = await results.locator('[data-product]').allInnerTexts();
        const more = flat(await page.getByTestId('gds-product-more').innerText({ timeout: 2_000 }).catch(() => ''));
        return { found, rows: rows.length, firstRow: flat(rows[0] ?? '', 60), more };
      };
      const byName = await type(target.name);
      await rec.shot(page, 'typed-full-name');
      const matches = Number(((await api<unknown[]>(request, b, 'GET', `/products?pageSize=25&q=${encodeURIComponent(target.name)}`)).meta as { total?: number } | undefined)?.total ?? 0);
      const number = target.name.match(/\d+/)![0];
      const byNumber = await type(number);
      const bySku = await type(target.sku);
      await rec.shot(page, 'typed-sku');
      rec.seen(`product looked for: « ${target.name} » (SKU ${target.sku}), not in the first list of ${first.length}`);
      rec.seen(`typed the full name: found ${byName.found ? 'yes' : 'no'} · ${byName.rows} rows shown, first « ${byName.firstRow} » · end of the list « ${byName.more || 'no hint'} » · the search answers ${matches} products for this name`);
      rec.seen(`typed « ${number} »: found ${byNumber.found ? 'yes' : 'no'} (${byNumber.rows} row(s)) · typed the SKU: found ${bySku.found ? 'yes' : 'no'} (${bySku.rows} row(s))`);
      if (!byName.found) rec.note(`The search keeps every product whose name looks like the text typed (${matches} of ${total} here) and lists them newest first, 25 at a time: the product whose name is exactly the text typed is not put first, so it stays out of the list until the merchant types the part that only this product has (« ${number} ») or its SKU.`);
      expect(bySku.found, 'typing the SKU brings the product').toBe(true);
      expect(byName.found, 'typing the full name brings the product into the list').toBe(true);
    },
  );

  /* ================================================================== more reports on the same book ==== */
  wfCase(
    {
      id: 'NUM-028', area: 'numbers', kind: 'workflow', title: 'Report « Remises »: the one discounted order, its discount and its total — same discount as « Ventes par période »',
      factors: { shop: 'numbers shop', screens: 'report Remises · report Ventes par période · order page', period: '30 days', order: 'products 4 500 − discount 500 + delivery 600 = 4 600 DA, delivered' },
      steps: ['Open Rapports › Remises (30 j)', 'Read the tiles and the line of the order', 'Compare the discount with the column « Remise » of Ventes par période and with the order page'],
      expected: `One document with a discount: the order of ${LOYAL}, sub-total 4 500 DA, discount ${fmt(E.discounts)} DA (11,1 %), total 4 600 DA. Total of the discounts ${fmt(E.discounts)} DA — the same as the column « Remise » of « Ventes par période » and as the order page.`,
      spec: 'docs/specs/04-business-rules.md §4 (total = subtotal − discount + tax + deliveryFee; discount on the document), 03-functional-modules.md GDS-10 (report Remises)',
    },
    async ({ browser, request, rec }) => {
      const rep = await report(request, a, 'discounts');
      const sales = await report(request, a, 'sales_by_period');
      const made = shop.orders.find((m) => m.key === 'O11')!;
      const o = await orderOf(request, a, made.id);
      const row = rep.rows[0] ?? {};
      const page = await userPage(browser, a);
      await open(page, '/fr/reports/discounts?period=30d', '[data-testid="report-totals"]');
      const tiles = await textOf(page, '[data-testid="report-kpis"]', 300);
      const table = await reportTable(page);
      await rec.shot(page, 'report-discounts');
      await open(page, `/fr/orders/${made.id}`, 'main');
      await expect(page.getByText(made.number).first()).toBeVisible({ timeout: 30_000 });
      const orderPage = flat(await page.locator('main').first().innerText(), 6000);
      await rec.shot(page, 'order-with-discount');
      rec.seen(`discount: expected ${E.discounts} in 1 document · report Remises ${kpiOf(rep, 'discount')} in ${kpiOf(rep, 'documents')} document(s) · report Ventes par période ${sales.totals?.discount} · order ${o.discount}`);
      rec.seen(`line: expected ${made.number} · ${LOYAL} · 4500 · 500 · 11.1 % · 4600 — report ${row.number} · ${row.client} · ${row.subtotal} · ${row.discount} · ${row.discountPct} % · ${row.total} — screen « ${(table.rows[0] ?? []).join(' | ')} »`);
      rec.seen(`screen tiles « ${tiles} » · order page writes 500: ${has(orderPage, 500) ? 'yes' : 'no'}, 4 600: ${has(orderPage, 4600) ? 'yes' : 'no'}`);
      expect([kpiOf(rep, 'discount'), kpiOf(rep, 'documents'), sales.totals?.discount, o.discount], 'discount: report, documents, sales by period, order').toEqual([E.discounts, 1, E.discounts, E.discounts]);
      expect([row.number, row.client, row.subtotal, row.discount, row.discountPct, row.total], 'line of the discounted order').toEqual([made.number, LOYAL, 4500, 500, 11.1, 4600]);
      expect(rep.rows.length, 'only the discounted order is listed').toBe(1);
      expect(numbersOf(table.rows[0] ?? []), 'line on screen').toEqual(expect.arrayContaining([4500, 500, 4600]));
      expect(has(tiles, E.discounts), 'tile of the discounts').toBe(true);
      expect(has(orderPage, 500) && has(orderPage, 4600), 'the order page writes the discount and the total').toBe(true);
    },
  );

  wfCase(
    {
      id: 'NUM-029', area: 'numbers', kind: 'workflow', title: 'Report « Dépenses »: the return fee is the only expense — same amount as the cash exits and the expenses of « Marges & rentabilité »',
      factors: { shop: 'numbers shop', screens: 'report Dépenses · Caisse · report Marges & rentabilité', period: '30 days', expense: 'return fee 250 DA of the parcel returned by the courier' },
      steps: ['Open Rapports › Dépenses (30 j)', 'Read the tiles and the lines', 'Compare with the exits of the cash register and the line « Total dépenses » of Marges & rentabilité'],
      expected: `Expenses ${fmt(E.returnCosts)} DA, all « Retour » (no manual expense, no product expense): one line, the return fee of the order returned by the courier. The same ${fmt(E.returnCosts)} DA is the exits of the cash register and « Total dépenses » of the profit & loss.`,
      spec: 'docs/specs/04-business-rules.md §4 (« expenses = manual cash expenses + product expenses + return costs »), §3 (Order → returned: expense « shipping » = grid returnPrice for a courier parcel only)',
    },
    async ({ browser, request, rec }) => {
      const rep = await report(request, a, 'expenses');
      const pnl = await report(request, a, 'profit_loss');
      const reg = await report(request, a, 'cash_register');
      const pnlExpenses = (pnl.rows.find((r) => r.line === 'expenses')?.amount as number | undefined) ?? null;
      const returned = shop.orders.find((m) => m.key === 'O10')!;
      const got = Object.fromEntries(rep.kpis.map((k) => [k.key, k.value]));
      const page = await userPage(browser, a);
      await open(page, '/fr/reports/expenses?period=30d', '[data-testid="report-totals"]');
      const tiles = await textOf(page, '[data-testid="report-kpis"]', 300);
      const table = await reportTable(page);
      await rec.shot(page, 'report-expenses');
      rec.seen(`expenses: expected ${E.returnCosts} (manual 0, product 0, returns ${E.returnCosts}) · report Dépenses ${JSON.stringify(got)} · cash exits ${kpiOf(reg, 'expense')} · profit & loss « Total dépenses » ${pnlExpenses}`);
      rec.seen(`lines: expected 1 line for ${returned.number} — report ${rep.rows.map((r) => `${r.kind} · ${r.description} · ${r.amount}`).join(' ; ') || 'none'} — screen « ${table.rows.map((r) => r.join(' | ')).join(' ; ')} »`);
      rec.seen(`screen tiles « ${tiles} »`);
      expect(got, 'tiles of the report').toEqual({ total: E.returnCosts, manual: 0, product: 0, returns: E.returnCosts });
      expect([kpiOf(reg, 'expense'), pnlExpenses], 'cash exits, P&L expenses').toEqual([E.cashOut, E.returnCosts]);
      expect(rep.rows.map((r) => [r.kind, r.amount, String(r.description).includes(returned.number)]), 'one line: the return fee of the returned order').toEqual([['return', GRID.returnFee, true]]);
      expect(has(tiles, E.returnCosts), 'tile of the expenses').toBe(true);
      expect((table.rows[0] ?? []).join(' '), 'line on screen names the order').toContain(returned.number);
    },
  );

  wfCase(
    {
      id: 'NUM-030', area: 'numbers', kind: 'workflow', title: 'Report « Alertes de stock »: the product sold out and the product under its threshold — same count as Home and the stock dashboard',
      factors: { shop: 'numbers shop', screens: 'report Alertes de stock · Stock dashboard · Home', products: `« ${CATALOGUE.savon.name} » 2 in stock, 2 sold · « ${CATALOGUE.foulard.name} » 6 in stock, threshold 5, 2 sold` },
      steps: ['Open Rapports › Alertes de stock', 'Read the tiles and the two lines', 'Compare with the alerts of Home and of the stock dashboard'],
      expected: `${E.outOfStock} product out of stock (« ${CATALOGUE.savon.name} », 0 left) and ${E.lowStock} low (« ${CATALOGUE.foulard.name} », 4 left for a threshold of 5); the 3 other products are not listed. Home and the stock dashboard count the same ${E.lowStock + E.outOfStock} products in alert.`,
      spec: 'docs/specs/04-business-rules.md §3 (stock side effects of each status; alerts when stock ≤ minStock), 03-functional-modules.md GDS-10 (report Alertes de stock)',
    },
    async ({ browser, request, rec }) => {
      const rep = await report(request, a, 'stock_alerts', '');
      const k = await home(request, a);
      const ov = await get<{ lowStockCount: number; outOfStockCount: number }>(request, a, '/stock/overview');
      const want = E.products.filter((p) => p.state !== 'ok').map((p) => `${p.name} ${p.stock} ${p.state}`).sort();
      const got = rep.rows.map((r) => `${r.product} ${r.stock} ${r.state}`).sort();
      const page = await userPage(browser, a);
      await open(page, '/fr/reports/stock_alerts', '[data-testid="report-table"]');
      const tiles = await textOf(page, '[data-testid="report-kpis"]', 300);
      const table = await reportTable(page);
      await rec.shot(page, 'report-stock-alerts');
      rec.seen(`out / low: expected ${E.outOfStock} / ${E.lowStock} · report ${kpiOf(rep, 'outCount')} / ${kpiOf(rep, 'lowCount')} · dashboard ${k.products?.outOfStock} / ${k.products?.lowStock} · stock dashboard ${ov.outOfStockCount} / ${ov.lowStockCount}`);
      rec.seen(`lines: expected ${want.join(' ; ')} — report ${got.join(' ; ')} — screen « ${table.rows.map((r) => r.join(' | ')).join(' ; ')} »`);
      rec.seen(`screen tiles « ${tiles} »`);
      expect([kpiOf(rep, 'outCount'), kpiOf(rep, 'lowCount')], 'report: out, low').toEqual([E.outOfStock, E.lowStock]);
      expect([k.products?.outOfStock, k.products?.lowStock, ov.outOfStockCount, ov.lowStockCount], 'Home then stock dashboard: out, low').toEqual([E.outOfStock, E.lowStock, E.outOfStock, E.lowStock]);
      expect(got, 'products listed with their units and state').toEqual(want);
      expect(table.rows.length, 'two lines on screen').toBe(2);
      expect(table.rows.map((r) => r.join(' ')).join(' '), 'the screen names the two products').toContain(CATALOGUE.savon.name);
    },
  );

  wfCase(
    {
      id: 'NUM-031', area: 'numbers', kind: 'workflow', title: 'After a change: a parcel delivered by the courier, then returned — the revenue comes back and the return fee becomes an expense',
      factors: { shop: 'playground', order: '1 unit × 2 500 + 600 delivery = 3 100 DA', path: 'confirmed → sent with the courier → delivered → returned (unit put back)', courier: 'ZR Express (fake)', grid: `return fee ${GRID.returnFee} DA` },
      steps: ['Note the figures', 'Create the order, confirm it, send it with the courier, mark the parcel delivered: read the figures', 'Mark the parcel returned with the unit put back in stock: read the figures again', 'Open the cash screen'],
      expected: `After the delivery: revenue, cash collected and cash entries each + 3 100 DA, stock − 1. After the return: revenue, cash collected and cash entries are back to their value before the order; one cash exit of ${GRID.returnFee} DA (the return fee of the grid) which is also « Frais de retour » of the profit & loss; the balance of the cash register is ${GRID.returnFee} DA lower than before the order; stock back to its start.`,
      spec: 'docs/specs/04-business-rules.md §1.2 (delivered → returned allowed), §3 (« Order → returned: + qty restored …; auto income rows removed; + expense shipping = grid returnPrice (D27) for a courier parcel »), §4 (Revenue = delivered orders; P&L return costs)',
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, b, { name: 'Parfum Colis', price: 2500, cost: 1500, stock: 10 });
      const before = await figures(request);
      const o = await placeOrder(request, b, { lines: [{ productId: p.id, quantity: 1 }], to: 'home', client: { name: 'Hakim Colis', phone: uniquePhone() } });
      await move(request, b, o.id, 'confirmed');
      const parcel = await sendToCourier(request, b, o.id, play.courierId);
      await must(request, b, 'POST', `/shipments/${parcel.id}/mark-delivered`, {});
      const mid = await until(() => figures(request), (f) => f.statRevenue - before.statRevenue === 3100 && f.pnlRevenue - before.pnlRevenue === 3100, { timeoutMs: 45_000 });
      const dMid = delta(mid, before);
      const stockMid = await stockOf(request, p.id);
      rec.seen(`after the delivery (expected +3100 revenue / collected / entries, stock 9): dashboard revenue +${dMid.revenue} · statistics +${dMid.statRevenue} · P&L +${dMid.pnlRevenue} · collected +${dMid.cash} · cash entries +${dMid.caisseIn} · stock ${stockMid}`);
      const back = await api(request, b, 'POST', `/shipments/${parcel.id}/mark-returned`, { restoreStock: true });
      rec.seen(`« retour reçu » on the delivered parcel: ${back.status}${back.error ? ` ${back.error.code} « ${back.error.message ?? ''} »` : ''}`);
      const end = await until(() => figures(request), (f) => f.statRevenue === before.statRevenue && f.pnlReturnCosts - before.pnlReturnCosts === GRID.returnFee, { timeoutMs: 45_000 });
      const dEnd = delta(end, before);
      const stockEnd = await stockOf(request, p.id);
      const after = await orderOf(request, b, o.id);
      const cashRows = await get<{ type: string; amount: number; reference: { label: string } | null; description: string }[]>(request, b, '/cash?pageSize=100');
      const mine = cashRows.filter((r) => r.reference?.label === after.number).map((r) => `${r.type} ${r.amount}`);
      rec.seen(`after the return (expected revenue / collected / entries 0, exits +${GRID.returnFee}, P&L return fees +${GRID.returnFee}, balance −${GRID.returnFee}, stock 10): dashboard revenue ${dEnd.revenue} · statistics ${dEnd.statRevenue} · P&L ${dEnd.pnlRevenue} · collected ${dEnd.cash} · cash entries ${dEnd.caisseIn} · cash exits +${dEnd.caisseOut} · P&L return fees +${dEnd.pnlReturnCosts} · balance ${dEnd.balance} · stock ${stockEnd} · order: ${after.status}, paid ${after.amountPaid} · cash lines of the order: [${mine.join(', ')}]`);
      const page = await userPage(browser, b);
      await open(page, '/fr/cash', '[data-testid="cash-kpis"] [data-kpi="expense"]');
      const expenseTile = await tile(page, '[data-testid="cash-kpis"]', 'expense');
      rec.seen(`cash screen: « ${await textOf(page, '[data-testid="cash-kpis"]', 300)} »`);
      await expect(page.getByText(new RegExp(`${after.number.replace('#', '')} retournée`)).first()).toBeVisible({ timeout: 30_000 });
      await rec.shot(page, 'cash-after-courier-return');
      expect([dMid.revenue, dMid.statRevenue, dMid.pnlRevenue, dMid.cash, dMid.caisseIn, stockMid], 'after the delivery: revenue ×3, collected, entries, stock').toEqual([3100, 3100, 3100, 3100, 3100, 9]);
      expect(back.status, 'the return of a delivered parcel is accepted').toBeLessThan(300);
      expect([dEnd.revenue, dEnd.statRevenue, dEnd.pnlRevenue, dEnd.cash, dEnd.caisseIn], 'after the return: revenue ×3, collected, entries').toEqual([0, 0, 0, 0, 0]);
      expect([dEnd.caisseOut, dEnd.pnlReturnCosts, dEnd.balance], 'after the return: cash exits, P&L return fees, balance').toEqual([GRID.returnFee, GRID.returnFee, -GRID.returnFee]);
      expect([stockEnd, after.status, mine], 'stock, status, cash lines of the order').toEqual([10, 'returned', [`expense ${GRID.returnFee}`]]);
      expect(has(expenseTile, end.caisseOut), 'the cash screen writes the exits of today').toBe(true);
    },
  );
});
