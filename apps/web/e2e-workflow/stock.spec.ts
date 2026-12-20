// Workflow test — area « stock » (Part B2 of the campaign of 20/12/2026) + two known client points:
//   · row 95 / row 106 (00-known-points §1.6): a manual « Sortie » accepted on units reserved by an open order — STK-022 … STK-028
//   · new request 3.5 « value of losses and breakage » — baseline STK-029, STK-030
// Factors combined: product (simple / per variant / service / « vendre en rupture ») × event (order created, confirmed,
// cancelled before / after, returned with / without restock, manual in / out / set, reversal, purchase, inventory count)
// × level (plenty / exactly the quantity / under the alert threshold / 0 / negative).
// Every case creates its own products and orders: the cases do not depend on each other and can be run alone (-g "STK-0xx").
// NOT `mode: 'serial'`: a case that stays KO (a known bug) must not skip the cases after it. The file still runs in order
// (one worker); the shop is created once per run (support/stock.ts keeps it when Playwright restarts the worker).
import { test } from '@playwright/test';
import type { Account } from '../e2e/support/m1';
import { expect, mainText, until, userPage, wfCase } from './support/kit';
import {
  adjust,
  api,
  cancelOk,
  confirmOk,
  fillAdjust,
  getOrder,
  journal,
  lowLines,
  mkProduct,
  moveOrder,
  movements,
  movementsPage,
  openAdjustFromProduct,
  order,
  orderOk,
  overview,
  productPage,
  said,
  saveAdjust,
  shipAndReturn,
  snap,
  snapText,
  stockDashboard,
  stockNotifs,
  stockShop,
  textOf,
} from './support/stock';

const SPEC3 = 'docs/specs/04-business-rules.md §3 (side effects)';
/** The row of the movements page that holds every part (the page writes a true minus « − »). */
const rowWith = (rows: string[], ...parts: string[]) => rows.find((r) => parts.every((p) => r.includes(p)));
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test.describe('Stock', () => {
  let owner: Account;
  test.beforeAll(async ({ request }) => {
    owner = await stockShop(request);
  });

  // =================================================================================================================
  // Orders and the stock
  // =================================================================================================================
  wfCase(
    {
      id: 'STK-001', area: 'stock', kind: 'workflow', title: 'Simple product, plenty of stock: a new order only reserves',
      factors: { product: 'simple', event: 'order created (new)', level: 'plenty (30, threshold 5)', quantity: '2' },
      steps: ['Create a product with 30 in stock', 'Create an order of 2 units and leave it « Nouvelle »', 'Try a second order of 29 units', 'Open the product page'],
      expected: 'Stock on hand stays 30; 2 units are reserved, 28 available; no stock movement is written for the order; the second order of 29 is refused « Stock insuffisant » (28 available); no alert; the product page shows 30 u and RÉSERVÉ 2 u.',
      spec: `${SPEC3} row « Order created »; 03-functional-modules.md row 02/12 (row 95, figures)`,
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Parfum Oud', stock: 30, minStock: 5 });
      const o = await orderOk(request, owner, [{ productId: p.id, quantity: 2 }]);
      const s = await snap(request, owner, p.id);
      const moves = await movements(request, owner, p.id);
      const second = await order(request, owner, [{ productId: p.id, quantity: 29 }]);
      const low = (await lowLines(request, owner)).find((l) => l.productId === p.id);
      rec.seen(`order ${o.number} status=${o.status}; ${snapText(s)}; movements: ${journal(moves)}`);
      rec.seen(`second order of 29 → ${said(second)}; in the low-stock list: ${low ? 'yes' : 'no'}`);
      const page = await userPage(browser, owner);
      const shown = await productPage(page, p.id);
      rec.seen(`product page › Stock: TOTAL « ${shown.total} » · RÉSERVÉ « ${shown.reserved} » · DISPONIBLE POUR L’IA « ${shown.available} »`);
      if (s.availableForAi !== s.free) rec.note(`« DISPONIBLE POUR L’IA » shows ${s.availableForAi} (not ${s.free}): the product still waits for the moderation, so the AI does not sell it yet.`);
      await rec.shot(page, 'product-page');
      expect(o.status).toBe('new');
      expect(s.stock).toBe(30);
      expect(s.reserved).toBe(2);
      expect(s.state).toBe('ok');
      expect(moves.filter((m) => m.ref?.startsWith('order')), 'no movement for a new order').toHaveLength(0);
      expect(second.status).toBe(422);
      expect(second.error?.code).toBe('ORDER_INSUFFICIENT_STOCK');
      expect(second.error?.params?.available).toBe(28);
      expect(low).toBeUndefined();
      expect(shown.total).toContain('30 u');
      expect(shown.reserved).toContain('2 u');
    },
  );

  wfCase(
    {
      id: 'STK-002', area: 'stock', kind: 'workflow', title: 'Simple product, stock = the ordered quantity: confirming empties the stock (out of stock alert)',
      factors: { product: 'simple', event: 'order confirmed', level: 'exactly the ordered quantity (3, threshold 1)', quantity: '3' },
      steps: ['Create a product with 3 in stock', 'Create an order of 3 units', 'Confirm the order', 'Open the movements page of the product, then the product page'],
      expected: 'Order « Confirmée »; stock 3 → 0, nothing reserved; one movement SORTIE −3 (3 → 0), reason « Commande confirmée », reference = the order number; the product is out of stock (« RUPTURE »), listed in the low-stock list at 0; one notification « Rupture : <product> ».',
      spec: `${SPEC3} row « new → confirmed »; 03-functional-modules.md CAT-09 and notifications table (stock.out)`,
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Sac cuir', stock: 3, minStock: 1 });
      const o = await orderOk(request, owner, [{ productId: p.id, quantity: 3 }]);
      const held = await snap(request, owner, p.id);
      await confirmOk(request, owner, o.id);
      const status = (await getOrder(request, owner, o.id)).status;
      const s = await snap(request, owner, p.id);
      const moves = await movements(request, owner, p.id);
      const low = (await lowLines(request, owner)).find((l) => l.productId === p.id);
      const notifs = await until(() => stockNotifs(request, owner, p.id), (n) => n.some((x) => x.type === 'stock_out'));
      rec.seen(`while new: ${snapText(held)}`);
      rec.seen(`after confirming ${o.number} (status=${status}): ${snapText(s)}; movements: ${journal(moves)}`);
      rec.seen(`low-stock list: ${low ? `stock ${low.stock}, state ${low.state}` : 'absent'}; notifications: ${notifs.map((n) => `« ${n.title} »`).join(', ') || 'none'}`);
      const page = await userPage(browser, owner);
      const rows = await movementsPage(page, p.id, moves.length);
      rec.seen(`movements page: ${rows.join(' ║ ')}`);
      await rec.shot(page, 'movements');
      const shown = await productPage(page, p.id);
      rec.seen(`product page › Stock: TOTAL « ${shown.total} » · RÉSERVÉ « ${shown.reserved} »`);
      await rec.shot(page, 'product-page');
      expect(status).toBe('confirmed');
      expect(held.reserved).toBe(3);
      expect(s.stock).toBe(0);
      expect(s.reserved).toBe(0);
      expect(s.state).toBe('out');
      const out = moves.find((m) => m.type === 'out');
      expect(out, 'one « out » movement').toMatchObject({ quantity: -3, before: 3, after: 0, reason: 'order_created', ref: `order ${o.number}` });
      expect(moves.filter((m) => m.ref?.startsWith('order'))).toHaveLength(1);
      expect(low).toMatchObject({ stock: 0, state: 'out' });
      expect(notifs.filter((n) => n.type === 'stock_out')).toHaveLength(1);
      expect(notifs.find((n) => n.type === 'stock_out')?.title).toBe(`Rupture : ${p.name}`);
      expect(rowWith(rows, 'SORTIE', '−3', '3 → 0', 'Commande confirmée', o.number), 'movements page row of the order').toBeTruthy();
      expect(shown.total).toContain('0 u');
      expect(shown.total).toContain('RUPTURE');
    },
  );

  wfCase(
    {
      id: 'STK-003', area: 'stock', kind: 'workflow', title: 'Simple product: confirming takes the stock under the alert threshold (low-stock alert)',
      factors: { product: 'simple', event: 'order created then confirmed', level: 'falls under the threshold (10 → 4, threshold 5)', quantity: '6' },
      steps: ['Create a product with 10 in stock and an alert threshold of 5', 'Create an order of 6 units (new)', 'Confirm it', 'Open Produits filtered on « Stock faible », then the stock dashboard'],
      expected: 'While the order is new the stock on hand is still 10 (6 reserved): no alert yet. After confirmation: stock 4, movement SORTIE −6 (10 → 4); the product is « FAIBLE » in the products list, appears in the dashboard list « STOCK FAIBLE » with « seuil 5 », the Home low-stock counter goes up by 1; one notification « Stock faible : <product> (stock 4) ».',
      spec: `${SPEC3}; 03-functional-modules.md CAT-09 (low stock = quantity ≤ minStock), GDS-01, ANA-01, notifications table (stock.low)`,
    },
    async ({ browser, request, rec }) => {
      const home0 = (await api<{ kpis: { products: { lowStock: number; outOfStock: number } } }>(request, owner, 'GET', '/dashboard/home')).data.kpis.products;
      const p = await mkProduct(request, owner, { name: 'Montre acier', stock: 10, minStock: 5 });
      const o = await orderOk(request, owner, [{ productId: p.id, quantity: 6 }]);
      const held = await snap(request, owner, p.id);
      const lowWhileNew = (await lowLines(request, owner)).find((l) => l.productId === p.id);
      await confirmOk(request, owner, o.id);
      const s = await snap(request, owner, p.id);
      const moves = await movements(request, owner, p.id);
      const low = (await lowLines(request, owner)).find((l) => l.productId === p.id);
      const notifs = await until(() => stockNotifs(request, owner, p.id), (n) => n.length > 0);
      const home1 = (await api<{ kpis: { products: { lowStock: number; outOfStock: number } } }>(request, owner, 'GET', '/dashboard/home')).data.kpis.products;
      rec.seen(`while new: ${snapText(held)}; in the low-stock list: ${lowWhileNew ? 'yes' : 'no'}`);
      rec.seen(`after confirming ${o.number}: ${snapText(s)}; movements: ${journal(moves)}`);
      rec.seen(`low-stock list: ${low ? `stock ${low.stock} / threshold ${low.minStock}, state ${low.state}` : 'absent'}; notifications: ${notifs.map((n) => `« ${n.title} » — ${n.body}`).join(', ') || 'none'}; Home low-stock counter ${home0.lowStock} → ${home1.lowStock}`);
      const page = await userPage(browser, owner);
      await page.goto(`/fr/products?lowStock=1&q=${encodeURIComponent(p.name)}`);
      const row = page.locator(`tr[data-row="${p.id}"]`);
      await expect(row).toBeVisible({ timeout: 45_000 });
      const listRow = await textOf(row);
      rec.seen(`products list (« Stock faible » filter): ${listRow}`);
      await rec.shot(page, 'products-low-stock');
      const dash = await stockDashboard(page, p.id);
      rec.seen(`stock dashboard: tile « ${dash.tileLow} »; line « ${dash.line} »`);
      await rec.shot(page, 'stock-dashboard');
      expect(held).toMatchObject({ stock: 10, reserved: 6, state: 'ok' });
      expect(lowWhileNew).toBeUndefined();
      expect(s).toMatchObject({ stock: 4, reserved: 0, state: 'low' });
      expect(moves.find((m) => m.type === 'out')).toMatchObject({ quantity: -6, before: 10, after: 4, reason: 'order_created', ref: `order ${o.number}` });
      expect(low).toMatchObject({ stock: 4, minStock: 5, state: 'low' });
      expect(notifs.map((n) => n.title)).toEqual([`Stock faible : ${p.name} (stock 4)`]);
      expect(home1.lowStock - home0.lowStock).toBe(1);
      expect(listRow).toContain('FAIBLE');
      expect(dash.line).toContain(p.name);
      expect(dash.line).toContain('seuil 5');
    },
  );

  wfCase(
    {
      id: 'STK-004', area: 'stock', kind: 'workflow', title: 'Simple product: cancelling a new order releases the reservation, no movement',
      factors: { product: 'simple', event: 'cancel before confirmation', level: 'plenty (10)', quantity: '4' },
      steps: ['Create a product with 10 in stock', 'Create an order of 4 units (new)', 'Cancel the order', 'Open the product page and the movements page'],
      expected: 'Order « Annulée »; the 4 reserved units are released: stock on hand 10, reserved 0, available 10; no movement is written for this order (the journal only holds the opening entry).',
      spec: `${SPEC3} row « Order → cancelled » (« a new order only releases its reservation »)`,
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Bougie parfumée', stock: 10, minStock: 2 });
      const o = await orderOk(request, owner, [{ productId: p.id, quantity: 4 }]);
      const held = await snap(request, owner, p.id);
      const cancelled = await cancelOk(request, owner, o.id);
      const s = await snap(request, owner, p.id);
      const moves = await movements(request, owner, p.id);
      rec.seen(`while new: ${snapText(held)}`);
      rec.seen(`after cancelling ${o.number} (status=${cancelled.status}): ${snapText(s)}; movements: ${journal(moves)}`);
      const page = await userPage(browser, owner);
      const rows = await movementsPage(page, p.id, moves.length);
      rec.seen(`movements page: ${rows.join(' ║ ')}`);
      await rec.shot(page, 'movements');
      const shown = await productPage(page, p.id);
      rec.seen(`product page › Stock: TOTAL « ${shown.total} » · RÉSERVÉ « ${shown.reserved} »`);
      await rec.shot(page, 'product-page');
      expect(held).toMatchObject({ stock: 10, reserved: 4 });
      expect(cancelled.status).toBe('cancelled');
      expect(s).toMatchObject({ stock: 10, reserved: 0, free: 10, state: 'ok' });
      expect(moves.filter((m) => m.ref?.startsWith('order'))).toHaveLength(0);
      expect(rows).toHaveLength(1);
      expect(shown.total).toContain('10 u');
      expect(shown.reserved).toContain('0 u');
    },
  );

  wfCase(
    {
      id: 'STK-005', area: 'stock', kind: 'workflow', title: 'Simple product: cancelling a confirmed order gives the units back (out of stock → in stock)',
      factors: { product: 'simple', event: 'cancel after confirmation', level: '0 after the confirmation (4, threshold 1)', quantity: '4' },
      steps: ['Create a product with 4 in stock', 'Create an order of 4 units and confirm it (stock 0)', 'Cancel the order', 'Open the movements page of the product'],
      expected: 'After the confirmation the stock is 0 (out of stock). After the cancellation: stock 4 again, movement RETOUR +4 (0 → 4), reason « Commande annulée », reference = the order; the product is no longer in the low-stock list.',
      spec: `${SPEC3} row « Order → cancelled » (« + qty restored when it was taken, movement return reason order_cancelled »)`,
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Ceinture cuir', stock: 4, minStock: 1 });
      const o = await orderOk(request, owner, [{ productId: p.id, quantity: 4 }]);
      await confirmOk(request, owner, o.id);
      const confirmed = await snap(request, owner, p.id);
      const cancelled = await cancelOk(request, owner, o.id);
      const s = await snap(request, owner, p.id);
      const moves = await movements(request, owner, p.id);
      const low = (await lowLines(request, owner)).find((l) => l.productId === p.id);
      rec.seen(`after confirming ${o.number}: ${snapText(confirmed)}`);
      rec.seen(`after cancelling (status=${cancelled.status}): ${snapText(s)}; movements: ${journal(moves)}; in the low-stock list: ${low ? 'yes' : 'no'}`);
      const page = await userPage(browser, owner);
      const rows = await movementsPage(page, p.id, moves.length);
      rec.seen(`movements page: ${rows.join(' ║ ')}`);
      await rec.shot(page, 'movements');
      expect(confirmed).toMatchObject({ stock: 0, state: 'out' });
      expect(cancelled.status).toBe('cancelled');
      expect(s).toMatchObject({ stock: 4, reserved: 0, state: 'ok' });
      expect(moves[0]).toMatchObject({ type: 'return', quantity: 4, before: 0, after: 4, reason: 'order_cancelled', ref: `order ${o.number}` });
      expect(low).toBeUndefined();
      expect(rowWith(rows, 'RETOUR', '+4', '0 → 4', 'Commande annulée', o.number), 'movements page row of the cancellation').toBeTruthy();
      expect(rowWith(rows, 'SORTIE', '−4', '4 → 0', 'Commande confirmée', o.number), 'movements page row of the confirmation').toBeTruthy();
    },
  );

  for (const c of [
    {
      id: 'STK-006', restore: true, title: 'Simple product: order returned WITH « remettre en stock » puts the units back',
      expected: 'Order « Retournée »; the stock goes 10 → 8 at the confirmation and back to 10 at the return; movement RETOUR +2 (8 → 10), reason « Retour de commande », reference = the order.',
    },
    {
      id: 'STK-007', restore: false, title: 'Simple product: order returned WITHOUT « remettre en stock » leaves the stock and writes a loss line',
      expected: 'Order « Retournée »; the stock stays 8 (the 2 units do not come back); no RETOUR movement; one journal line AJUST. − with quantity 0, reason « Perte », referencing the order (trace of the units not put back).',
    },
  ]) {
    wfCase(
      {
        id: c.id, area: 'stock', kind: 'workflow', title: c.title,
        factors: { product: 'simple', event: `return ${c.restore ? 'with' : 'without'} « remettre en stock »`, level: 'plenty (10, threshold 2)', quantity: '2', delivery: 'self-delivery (marked shipped by hand)' },
        steps: ['Create a product with 10 in stock', 'Create an order of 2 units directly « Confirmée »', 'Mark it shipped (own delivery)', `Mark it returned, « remettre en stock » ${c.restore ? 'ticked' : 'unticked'}`, 'Open the movements page of the product'],
        expected: c.expected,
        spec: `${SPEC3} rows « Order created » (created confirmed: movement out) and « Order → returned »; 13-acceptance-tests.md AT-ORD-28`,
      },
      async ({ browser, request, rec }) => {
        const p = await mkProduct(request, owner, { name: c.restore ? 'Veste jean' : 'Veste lin', stock: 10, minStock: 2 });
        const o = await orderOk(request, owner, [{ productId: p.id, quantity: 2 }], 'confirmed');
        const taken = await snap(request, owner, p.id);
        const returned = await shipAndReturn(request, owner, o.id, c.restore);
        const s = await snap(request, owner, p.id);
        const moves = await movements(request, owner, p.id);
        rec.seen(`order ${o.number} created confirmed: ${snapText(taken)}`);
        rec.seen(`after the return (status=${returned.status}, restock=${c.restore}): ${snapText(s)}; movements: ${journal(moves)}`);
        const page = await userPage(browser, owner);
        const rows = await movementsPage(page, p.id, moves.length);
        rec.seen(`movements page: ${rows.join(' ║ ')}`);
        await rec.shot(page, 'movements');
        if (!c.restore) {
          // where does a person read HOW MANY units were lost? the journal line has quantity 0, the figure is in its note
          await page.goto('/fr/stock');
          const recent = page.getByTestId('recent-movements').locator(`li[data-movement="${moves[0]!.id}"]`);
          const onDashboard = await recent.waitFor({ state: 'visible', timeout: 30_000 }).then(() => textOf(recent), () => '');
          rec.seen(`stock dashboard › DERNIERS MOUVEMENTS, the loss line: « ${onDashboard || 'not found'} »`);
          if (!rows.some((r) => r.includes('non remis en stock'))) rec.note(`The movements page has no note column: the loss line of a return without restock reads quantity 0 and « Perte » — the number of units not put back (note « ${moves[0]!.note} ») is not shown on that page${onDashboard.includes('non remis en stock') ? '; the stock dashboard shows it' : ''}.`);
        }
        expect(taken).toMatchObject({ stock: 8, reserved: 0 });
        expect(moves.find((m) => m.type === 'out')).toMatchObject({ quantity: -2, before: 10, after: 8, reason: 'order_created', ref: `order ${o.number}` });
        expect(returned.status).toBe('returned');
        if (c.restore) {
          expect(s.stock).toBe(10);
          expect(moves[0]).toMatchObject({ type: 'return', quantity: 2, before: 8, after: 10, reason: 'order_returned', ref: `order ${o.number}` });
          expect(rowWith(rows, 'RETOUR', '+2', '8 → 10', 'Retour de commande', o.number), 'movements page row of the return').toBeTruthy();
        } else {
          expect(s.stock).toBe(8);
          expect(moves.filter((m) => m.type === 'return')).toHaveLength(0);
          expect(moves[0]).toMatchObject({ type: 'adjustment_out', quantity: 0, before: 8, after: 8, reason: 'loss', ref: `order ${o.number}` });
          expect(rowWith(rows, 'AJUST. −', '8 → 8', 'Perte', o.number), 'movements page loss line of the return').toBeTruthy();
        }
      },
    );
  }

  wfCase(
    {
      id: 'STK-008', area: 'stock', kind: 'workflow', title: 'Product with variants: reservation and exit are per variant, the product total is the sum, the alert is per variant',
      factors: { product: 'per variant (Noir · M 5 / threshold 2, Noir · L 6)', event: 'order created then confirmed', level: 'the variant reaches its threshold (5 → 2)', quantity: '3 × Noir · M' },
      steps: ['Create a product with two variants', 'Try an order line without choosing a variant', 'Create an order of 3 × « Noir · M » (new), then confirm it', 'Open the product page, the stock dashboard and the movements page'],
      expected: 'An order line without variant is refused (« Choisissez une variante »). New order: 3 reserved, total still 11. After confirmation: Noir · M = 2, Noir · L = 6, product total 8; movement SORTIE −3 (5 → 2) on « <product> · Noir · M » with the order as reference; the variant is at its threshold: the product shows 1 alert, the dashboard lists « <product> · Noir · M » with « seuil 2 », notification « Stock faible : <product> · Noir · M (stock 2) ».',
      spec: `${SPEC3} (« Variant products: stock changes at variant level only; product stock = Σ active variants »); 13-acceptance-tests.md AT-CAT-03; 03 CAT-09`,
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Robe satin', variants: [{ name: 'Noir · M', stock: 5, minStock: 2 }, { name: 'Noir · L', stock: 6 }] });
      const m = p.variants.find((v) => v.name === 'Noir · M')!;
      const noVariant = await order(request, owner, [{ productId: p.id, quantity: 1 }]);
      const o = await orderOk(request, owner, [{ productId: p.id, variantId: m.id, quantity: 3 }]);
      const held = await snap(request, owner, p.id);
      await confirmOk(request, owner, o.id);
      const s = await snap(request, owner, p.id);
      const moves = await movements(request, owner, p.id);
      const low = (await lowLines(request, owner)).filter((l) => l.productId === p.id);
      const notifs = await until(() => stockNotifs(request, owner, p.id), (n) => n.length > 0);
      rec.seen(`order line without variant → ${said(noVariant)}`);
      rec.seen(`while new: ${snapText(held)}`);
      rec.seen(`after confirming ${o.number}: ${snapText(s)}; movements: ${journal(moves)}`);
      rec.seen(`low-stock lines of the product: ${low.map((l) => `${l.variantId === m.id ? 'Noir · M' : (l.variantId ?? 'product')} ${l.stock}/${l.minStock} ${l.state}`).join(', ') || 'none'}; notifications: ${notifs.map((n) => `« ${n.title} »`).join(', ') || 'none'}`);
      const page = await userPage(browser, owner);
      const shown = await productPage(page, p.id);
      rec.seen(`product page › Stock: TOTAL « ${shown.total} » · RÉSERVÉ « ${shown.reserved} »`);
      await rec.shot(page, 'product-page');
      const dash = await stockDashboard(page, p.id, m.id);
      rec.seen(`stock dashboard line: « ${dash.line} »`);
      await rec.shot(page, 'stock-dashboard');
      const rows = await movementsPage(page, p.id, moves.length);
      rec.seen(`movements page: ${rows.join(' ║ ')}`);
      await rec.shot(page, 'movements');
      expect(noVariant.status).toBe(422);
      expect(noVariant.error?.code).toBe('VARIANT_REQUIRED');
      expect(held).toMatchObject({ stock: 11, reserved: 3 });
      expect(s.stock).toBe(8);
      expect(s.reserved).toBe(0);
      expect(s.variants.find((v) => v.name === 'Noir · M')).toMatchObject({ stock: 2, stockState: 'low' });
      expect(s.variants.find((v) => v.name === 'Noir · L')).toMatchObject({ stock: 6, stockState: 'ok' });
      expect(moves[0]).toMatchObject({ type: 'out', quantity: -3, before: 5, after: 2, reason: 'order_created', ref: `order ${o.number}`, variant: 'Noir · M' });
      expect(low).toHaveLength(1);
      expect(low[0]).toMatchObject({ variantId: m.id, stock: 2, minStock: 2, state: 'low' });
      expect(notifs.map((n) => n.title)).toEqual([`Stock faible : ${p.name} · Noir · M (stock 2)`]);
      expect(shown.total).toContain('8 u');
      expect(shown.total).toContain('2 variantes');
      expect(shown.total).toContain('1 en alerte');
      expect(dash.line).toContain(`${p.name} · Noir · M`);
      expect(dash.line).toContain('seuil 2');
      expect(rowWith(rows, `${p.name} · Noir · M`, 'SORTIE', '−3', '5 → 2', 'Commande confirmée', o.number), 'movements page row on the variant').toBeTruthy();
    },
  );

  wfCase(
    {
      id: 'STK-009', area: 'stock', kind: 'workflow', title: 'Product with variants: a cancellation after confirmation and a return with restock give the units back to the right variant',
      factors: { product: 'per variant (S 4 / threshold 1, M 3)', event: 'order confirmed then cancelled (S); order confirmed, shipped, returned with « remettre en stock » (M)', level: 'the variant S falls to 0 then comes back', quantity: '4 × S, 2 × M' },
      steps: ['Create a product with the variants S (4) and M (3)', 'Order 4 × S, confirm it (S = 0), then cancel it', 'Order 2 × M directly « Confirmée », mark it shipped then returned with « remettre en stock »', 'Open the movements page and the product page'],
      expected: 'Every movement is written on the variant of the order line: S SORTIE −4 (4 → 0) then RETOUR +4 (0 → 4) « Commande annulée »; M SORTIE −2 (3 → 1) then RETOUR +2 (1 → 3) « Retour de commande ». While S is at 0 it is out of stock (alert line at 0, notification « Rupture : <product> · S ») and the product total is 3; at the end S = 4, M = 3, total 7, no alert left.',
      spec: `${SPEC3} rows « Order → cancelled », « Order → returned » and « Variant products: stock changes at variant level only »; 03-functional-modules.md CAT-03, CAT-09`,
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Sandales cuir', variants: [{ name: 'S', stock: 4, minStock: 1 }, { name: 'M', stock: 3, minStock: 0 }] });
      const vs = p.variants.find((v) => v.name === 'S')!;
      const vm = p.variants.find((v) => v.name === 'M')!;
      const a = await orderOk(request, owner, [{ productId: p.id, variantId: vs.id, quantity: 4 }]);
      await confirmOk(request, owner, a.id);
      const atZero = await snap(request, owner, p.id);
      const lowAtZero = (await lowLines(request, owner)).filter((l) => l.productId === p.id);
      const notifs = await until(() => stockNotifs(request, owner, p.id), (n) => n.some((x) => x.type === 'stock_out'));
      await cancelOk(request, owner, a.id);
      const afterCancel = await snap(request, owner, p.id);
      const b = await orderOk(request, owner, [{ productId: p.id, variantId: vm.id, quantity: 2 }], 'confirmed');
      const taken = await snap(request, owner, p.id);
      const returned = await shipAndReturn(request, owner, b.id, true);
      const s = await snap(request, owner, p.id);
      const moves = await movements(request, owner, p.id);
      const lowEnd = (await lowLines(request, owner)).filter((l) => l.productId === p.id);
      rec.seen(`${a.number} (4 × S) confirmed: ${snapText(atZero)}; alert lines: ${lowAtZero.map((l) => `${l.variantId === vs.id ? 'S' : 'M'} ${l.stock}/${l.minStock} ${l.state}`).join(', ') || 'none'}; notifications: ${notifs.map((n) => `« ${n.title} »`).join(', ') || 'none'}`);
      rec.seen(`${a.number} cancelled: ${snapText(afterCancel)}`);
      rec.seen(`${b.number} (2 × M) created confirmed: ${snapText(taken)}; returned with restock (status=${returned.status}): ${snapText(s)}; alert lines at the end: ${lowEnd.length}`);
      rec.seen(`movements: ${journal(moves)}`);
      const page = await userPage(browser, owner);
      const rows = await movementsPage(page, p.id, moves.length);
      rec.seen(`movements page: ${rows.join(' ║ ')}`);
      await rec.shot(page, 'movements');
      const shown = await productPage(page, p.id);
      rec.seen(`product page › Stock: TOTAL « ${shown.total} »`);
      await rec.shot(page, 'product-page');
      expect(atZero.stock).toBe(3);
      expect(atZero.variants.find((v) => v.id === vs.id)).toMatchObject({ stock: 0, stockState: 'out' });
      expect(lowAtZero).toHaveLength(1);
      expect(lowAtZero[0]).toMatchObject({ variantId: vs.id, stock: 0, state: 'out' });
      expect(notifs.filter((n) => n.type === 'stock_out').map((n) => n.title)).toEqual([`Rupture : ${p.name} · S`]);
      expect(afterCancel.stock).toBe(7);
      expect(taken.variants.find((v) => v.id === vm.id)!.stock).toBe(1);
      expect(returned.status).toBe('returned');
      expect(s.stock).toBe(7);
      expect(s.variants.find((v) => v.id === vs.id)!.stock).toBe(4);
      expect(s.variants.find((v) => v.id === vm.id)!.stock).toBe(3);
      expect(lowEnd).toHaveLength(0);
      expect(moves.filter((m) => m.ref?.startsWith('order')).map((m) => [m.variant, m.type, m.quantity, m.before, m.after, m.reason])).toEqual([
        ['M', 'return', 2, 1, 3, 'order_returned'],
        ['M', 'out', -2, 3, 1, 'order_created'],
        ['S', 'return', 4, 0, 4, 'order_cancelled'],
        ['S', 'out', -4, 4, 0, 'order_created'],
      ]);
      expect(rowWith(rows, `${p.name} · S`, 'RETOUR', '+4', '0 → 4', 'Commande annulée', a.number), 'movements page: cancellation on S').toBeTruthy();
      expect(rowWith(rows, `${p.name} · M`, 'RETOUR', '+2', '1 → 3', 'Retour de commande', b.number), 'movements page: return on M').toBeTruthy();
      expect(shown.total).toContain('7 u');
    },
  );

  wfCase(
    {
      id: 'STK-010', area: 'stock', kind: 'workflow', title: 'Service (stock not tracked): orders never touch any stock, no adjustment possible',
      factors: { product: 'service (no stock tracking)', event: 'order created, confirmed; manual adjustment tried', level: 'no stock', quantity: '2' },
      steps: ['Create a service', 'Create an order of 2 units and confirm it', 'Try a manual stock entry on the service', 'Open the product page and the stock dashboard'],
      expected: 'The order is created and confirmed; the service has no stock, nothing reserved, no movement, no alert; the manual adjustment is refused (« produit sans suivi de stock »); the product page says SUIVI « Non — service, pas de stock »; the stock dashboard counts it as an excluded service.',
      spec: `${SPEC3} (« Untracked products never change stock »); 13-acceptance-tests.md AT-CAT-02; 03 CAT-05, CAT-11`,
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Retouche couture', service: true, price: 800 });
      const o = await orderOk(request, owner, [{ productId: p.id, quantity: 2 }]);
      const confirmed = await moveOrder(request, owner, o.id, 'confirmed');
      const s = await snap(request, owner, p.id);
      const moves = await movements(request, owner, p.id);
      const adj = await adjust(request, owner, { productId: p.id, type: 'in', quantity: 1, reason: 'correction' });
      const low = (await lowLines(request, owner)).find((l) => l.productId === p.id);
      const ov = await overview(request, owner);
      rec.seen(`order ${o.number} → confirm ${said(confirmed)}; ${snapText(s)}; movements: ${journal(moves)}; manual entry → ${said(adj)}; in the low-stock list: ${low ? 'yes' : 'no'}; dashboard services=${ov.services}`);
      const page = await userPage(browser, owner);
      const shown = await productPage(page, p.id);
      rec.seen(`product page › Stock: « ${shown.block} »; « Ajuster le stock » button shown: ${(await page.getByTestId('adjust-stock').count()) > 0}`);
      await rec.shot(page, 'product-page');
      const dash = await stockDashboard(page, p.id);
      rec.seen(`stock dashboard tiles: « ${dash.tiles} »`);
      await rec.shot(page, 'stock-dashboard');
      expect(confirmed.status).toBeLessThan(300);
      expect(s).toMatchObject({ stock: null, reserved: 0, state: 'untracked' });
      expect(moves).toHaveLength(0);
      expect(adj.status).toBe(422);
      expect(adj.error?.code).toBe('PRODUCT_NOT_STOCK_TRACKED');
      expect(low).toBeUndefined();
      expect(shown.block).toContain('Non — service, pas de stock');
      expect(dash.tiles).toMatch(/\d+ services? exclus?/);
    },
  );

  wfCase(
    {
      id: 'STK-011', area: 'stock', kind: 'workflow', title: '« Vendre en rupture » on: an order beyond the stock is taken, the stock goes negative, a cancellation gives it back',
      factors: { product: 'simple, « accepter les commandes en rupture » on', event: 'order created, confirmed, cancelled after confirmation', level: 'negative (1 → −2)', quantity: '3' },
      steps: ['Create a product with 1 in stock and « vendre en rupture » on', 'Create an order of 3 units (new)', 'Confirm it', 'Open the product page', 'Cancel the order'],
      expected: 'The order of 3 is accepted although only 1 is in stock (nothing is held for such a product). After confirmation: stock −2, movement SORTIE −3 (1 → −2), « Commande confirmée »; the product page shows the negative stock. After the cancellation: stock 1 again, movement RETOUR +3 (−2 → 1), « Commande annulée ».',
      spec: `${SPEC3} row « Accepter les commandes en rupture de stock » (PV 22/10)`,
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'T-shirt coton', stock: 1, minStock: 0, sellOutOfStock: true });
      const created = await order(request, owner, [{ productId: p.id, quantity: 3 }]);
      rec.seen(`order of 3 on a stock of 1 → ${said(created)}`);
      expect(created.status, 'the order beyond the stock is accepted').toBe(201);
      const o = created.data;
      const held = await snap(request, owner, p.id);
      const confirmed = await moveOrder(request, owner, o.id, 'confirmed');
      const s = await snap(request, owner, p.id);
      const moves = await movements(request, owner, p.id);
      rec.seen(`while new: ${snapText(held)}`);
      rec.seen(`confirm ${o.number} → ${said(confirmed)}; ${snapText(s)}; movements: ${journal(moves)}`);
      if (held.reserved > 0) rec.note(`The product page shows RÉSERVÉ ${held.reserved} u for the new order although the specification says nothing is held for a product sold out of stock (the order of 3 on a stock of 1 was accepted all the same).`);
      const page = await userPage(browser, owner);
      const shown = await productPage(page, p.id);
      rec.seen(`product page › Stock (order confirmed): TOTAL « ${shown.total} »`);
      await rec.shot(page, 'product-page-negative');
      const cancelled = await cancelOk(request, owner, o.id);
      const back = await snap(request, owner, p.id);
      const moves2 = await movements(request, owner, p.id);
      rec.seen(`after cancelling (status=${cancelled.status}): ${snapText(back)}; movements: ${journal(moves2)}`);
      const rows = await movementsPage(page, p.id, moves2.length);
      rec.seen(`movements page: ${rows.join(' ║ ')}`);
      await rec.shot(page, 'movements');
      expect(confirmed.status).toBeLessThan(300);
      expect(s.stock).toBe(-2);
      expect(moves[0]).toMatchObject({ type: 'out', quantity: -3, before: 1, after: -2, reason: 'order_created', ref: `order ${o.number}` });
      expect(shown.total).toMatch(/[-−]2 u/);
      expect(back.stock).toBe(1);
      expect(moves2[0]).toMatchObject({ type: 'return', quantity: 3, before: -2, after: 1, reason: 'order_cancelled', ref: `order ${o.number}` });
      expect(rowWith(rows, 'SORTIE', '−3', '1 → −2', 'Commande confirmée'), 'movements page row of the confirmation').toBeTruthy();
      expect(rowWith(rows, 'RETOUR', '+3', '−2 → 1', 'Commande annulée'), 'movements page row of the cancellation').toBeTruthy();
    },
  );

  wfCase(
    {
      id: 'STK-012', area: 'stock', kind: 'workflow', title: '« Vendre en rupture » on: a manual « Sortie » beyond the stock is accepted at once in the dialog (no « Forcer »)',
      factors: { product: 'simple, « accepter les commandes en rupture » on', event: 'manual movement out (reason Perte) through the dialog, then an entry', level: 'negative (2 → −3), then refilled', quantity: '5 out, 10 in' },
      steps: ['Create a product with 2 in stock and « vendre en rupture » on', 'Product page › « Ajuster le stock »: Sortie, 5, motif Perte', 'Read the dialog, save', 'Add 10 units (Entrée, Alimentation)'],
      expected: 'The dialog shows no « Stock insuffisant » and no « Forcer »; its result line says the stock goes below zero, accepted because the product is sold out of stock; saving writes AJUST. − −5 (2 → −3), reason « Perte »; the entry of 10 then brings the stock from −3 to 7.',
      spec: `${SPEC3} row « Accepter les commandes en rupture de stock » (client list L76, L75); 03-functional-modules.md row L74 / L75 / L76`,
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Casquette', stock: 2, minStock: 0, sellOutOfStock: true });
      const page = await userPage(browser, owner);
      const dialog = await openAdjustFromProduct(page, p.id);
      await fillAdjust(dialog, { type: 'Sortie', quantity: 5, reason: 'loss' });
      const preview = await textOf(dialog.getByTestId('adjust-preview'));
      const all = await textOf(dialog);
      const force = await dialog.getByText('Forcer (stock négatif)').count();
      rec.seen(`dialog (Sortie 5 on a stock of 2): result line « ${preview} »; « Stock insuffisant » shown: ${/Stock insuffisant/.test(all)}; « Forcer » shown: ${force > 0}`);
      await rec.shot(page, 'adjust-dialog');
      await saveAdjust(dialog);
      const closed = await dialog.waitFor({ state: 'hidden', timeout: 20_000 }).then(() => true, () => false);
      const s = await snap(request, owner, p.id);
      const moves = await movements(request, owner, p.id);
      rec.seen(`saved (dialog closed: ${closed}): ${snapText(s)}; movements: ${journal(moves)}`);
      const refill = await adjust(request, owner, { productId: p.id, type: 'in', quantity: 10, reason: 'restock' });
      const s2 = await snap(request, owner, p.id);
      rec.seen(`entry of 10 from a negative stock → ${said(refill)}; ${snapText(s2)}`);
      const shown = await productPage(page, p.id);
      rec.seen(`product page › Stock: TOTAL « ${shown.total} »`);
      await rec.shot(page, 'product-page');
      expect(all).not.toContain('Stock insuffisant');
      expect(force).toBe(0);
      expect(preview).toContain('sous zéro, accepté car ce produit se vend en rupture de stock');
      expect(closed).toBe(true);
      expect(s.stock).toBe(-3);
      expect(moves[0]).toMatchObject({ type: 'adjustment_out', quantity: -5, before: 2, after: -3, reason: 'loss' });
      expect(refill.status).toBe(201);
      expect(s2.stock).toBe(7);
      expect(shown.total).toContain('7 u');
    },
  );

  wfCase(
    {
      id: 'STK-013', area: 'stock', kind: 'workflow', title: 'Simple product without « vendre en rupture »: an order beyond the available stock is refused with the figures',
      factors: { product: 'simple (« vendre en rupture » off)', event: 'order created (new and directly confirmed)', level: '0, and everything already reserved by another new order', quantity: '1 / 3' },
      steps: ['Product A with 0 in stock: order 1 unit', 'Product B with 2 in stock: a first order takes the 2 units (new); a second order asks for 1', 'Product C with 2 in stock: create an order of 3 directly « Confirmée »', 'Open the page of product B'],
      expected: 'The three orders are refused « Stock insuffisant pour <product> (N) »: A available 0; B « 2 en stock, 2 réservés par d’autres commandes, aucun disponible »; C available 2. No stock changes, no movement. The page of product B shows 2 u and RÉSERVÉ 2 u.',
      spec: `${SPEC3} row « Order created » (422 ORDER_INSUFFICIENT_STOCK {available}); 03-functional-modules.md row 02/12 (row 95, figures)`,
    },
    async ({ browser, request, rec }) => {
      const a = await mkProduct(request, owner, { name: 'Écharpe A', stock: 0, minStock: 0 });
      const b = await mkProduct(request, owner, { name: 'Écharpe B', stock: 2, minStock: 0 });
      const c = await mkProduct(request, owner, { name: 'Écharpe C', stock: 2, minStock: 0 });
      const ra = await order(request, owner, [{ productId: a.id, quantity: 1 }]);
      const first = await orderOk(request, owner, [{ productId: b.id, quantity: 2 }]);
      const rb = await order(request, owner, [{ productId: b.id, quantity: 1 }]);
      const rc = await order(request, owner, [{ productId: c.id, quantity: 3 }], 'confirmed');
      const sb = await snap(request, owner, b.id);
      const sc = await snap(request, owner, c.id);
      rec.seen(`A (stock 0), order 1 → ${said(ra)}`);
      rec.seen(`B (stock 2, ${first.number} holds 2), order 1 → ${said(rb)}; ${snapText(sb)}`);
      rec.seen(`C (stock 2), order 3 created confirmed → ${said(rc)}; ${snapText(sc)}; movements: ${journal(await movements(request, owner, c.id))}`);
      const page = await userPage(browser, owner);
      const shown = await productPage(page, b.id);
      rec.seen(`product B page › Stock: TOTAL « ${shown.total} » · RÉSERVÉ « ${shown.reserved} » · DISPONIBLE POUR L’IA « ${shown.available} »`);
      await rec.shot(page, 'product-page');
      for (const r of [ra, rb, rc]) {
        expect(r.status).toBe(422);
        expect(r.error?.code).toBe('ORDER_INSUFFICIENT_STOCK');
      }
      expect(ra.error?.params?.available).toBe(0);
      expect(rb.error?.details).toMatchObject({ physical: 2, reserved: 2, free: 0 });
      expect(rb.error?.message).toBe(`Stock insuffisant pour ${b.name} (0).`);
      expect(rc.error?.params?.available).toBe(2);
      expect(sb).toMatchObject({ stock: 2, reserved: 2, free: 0 });
      expect(sc).toMatchObject({ stock: 2, reserved: 0 });
      expect(shown.total).toContain('2 u');
      expect(shown.reserved).toContain('2 u');
    },
  );

  // =================================================================================================================
  // Manual movements
  // =================================================================================================================
  wfCase(
    {
      id: 'STK-014', area: 'stock', kind: 'workflow', title: 'Manual « Entrée » with each of its reasons; a reason of the other direction is refused',
      factors: { product: 'simple', event: 'manual movement in × reason (Alimentation, Stock initial, Inventaire, Correction, Autre)', level: 'plenty (5 → 20)', quantity: '1, 2, 3, 4, 5' },
      steps: ['Create a product with 5 in stock', 'Add 1, 2, 3, 4 and 5 units, each with another entry reason', 'Try an entry with the reasons « Casse » and « Perte »', 'Open the movements page of the product'],
      expected: 'Five movements AJUST. + (+1 … +5) with before → after chained from 5 to 20 and the reasons « Alimentation (réception) », « Stock initial », « Inventaire », « Correction », « Autre »; stock 20. An entry with « Casse » or « Perte » is refused (invalid reason), nothing is written.',
      spec: '03-functional-modules.md CAT-05 and row 02/12 (row 105, reasons of the type); 04 §3 row « Manual adjustment »',
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Savon noir', stock: 5, minStock: 2 });
      const reasons: [string, string][] = [['restock', 'Alimentation (réception)'], ['initial', 'Stock initial'], ['inventory', 'Inventaire'], ['correction', 'Correction'], ['other', 'Autre']];
      const answers: string[] = [];
      for (const [i, [reason]] of reasons.entries()) answers.push(`${reason} +${i + 1} → ${said(await adjust(request, owner, { productId: p.id, type: 'in', quantity: i + 1, reason }))}`);
      const wrong = [await adjust(request, owner, { productId: p.id, type: 'in', quantity: 1, reason: 'breakage' }), await adjust(request, owner, { productId: p.id, type: 'in', quantity: 1, reason: 'loss' })];
      const s = await snap(request, owner, p.id);
      const moves = await movements(request, owner, p.id);
      rec.seen(`entries: ${answers.join(' ; ')}`);
      rec.seen(`entry with « Casse » → ${said(wrong[0]!)} ${JSON.stringify(wrong[0]!.error?.fields ?? {})}; with « Perte » → ${said(wrong[1]!)}`);
      rec.seen(`${snapText(s)}; movements: ${journal(moves)}`);
      const page = await userPage(browser, owner);
      const rows = await movementsPage(page, p.id, moves.length);
      rec.seen(`movements page: ${rows.join(' ║ ')}`);
      await rec.shot(page, 'movements');
      expect(s.stock).toBe(20);
      expect(moves).toHaveLength(6);
      let before = 5;
      for (const [i, [reason, label]] of reasons.entries()) {
        const q = i + 1;
        expect(moves.find((m) => m.reason === reason && m.type === 'adjustment_in'), `movement of the reason ${reason}`).toMatchObject({ quantity: q, before, after: before + q });
        expect(rowWith(rows, 'AJUST. +', `+${q}`, `${before} → ${before + q}`, label), `movements page row « ${label} »`).toBeTruthy();
        before += q;
      }
      for (const w of wrong) {
        expect(w.status).toBe(422);
        expect(w.error?.fields).toMatchObject({ reason: 'validation.invalid' });
      }
    },
  );

  wfCase(
    {
      id: 'STK-015', area: 'stock', kind: 'workflow', title: 'Manual « Sortie » with each of its reasons, down to the alert threshold; a reason of the other direction is refused',
      factors: { product: 'simple', event: 'manual movement out × reason (Casse, Perte, Inventaire, Correction, Autre)', level: 'reaches the threshold (20 → 5, threshold 5)', quantity: '1, 2, 3, 4, 5' },
      steps: ['Create a product with 20 in stock, alert threshold 5', 'Remove 1, 2, 3, 4 and 5 units, each with another exit reason', 'Try an exit with the reasons « Alimentation » and « Stock initial »', 'Open the movements page of the product'],
      expected: 'Five movements AJUST. − (−1 … −5) with before → after chained from 20 to 5 and the reasons « Casse », « Perte », « Inventaire », « Correction », « Autre »; stock 5 = the threshold: the product is in low stock and one notification « Stock faible : <product> (stock 5) » is sent. An exit with « Alimentation » or « Stock initial » is refused.',
      spec: '03-functional-modules.md CAT-05, CAT-09 and row 02/12 (row 105); 04 §3 row « Manual adjustment » (stock.low if crossed)',
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Huile argan', stock: 20, minStock: 5 });
      const reasons: [string, string][] = [['breakage', 'Casse'], ['loss', 'Perte'], ['inventory', 'Inventaire'], ['correction', 'Correction'], ['other', 'Autre']];
      const answers: string[] = [];
      for (const [i, [reason]] of reasons.entries()) answers.push(`${reason} −${i + 1} → ${said(await adjust(request, owner, { productId: p.id, type: 'out', quantity: i + 1, reason }))}`);
      const wrong = [await adjust(request, owner, { productId: p.id, type: 'out', quantity: 1, reason: 'restock' }), await adjust(request, owner, { productId: p.id, type: 'out', quantity: 1, reason: 'initial' })];
      const s = await snap(request, owner, p.id);
      const moves = await movements(request, owner, p.id);
      const notifs = await until(() => stockNotifs(request, owner, p.id), (n) => n.length > 0);
      rec.seen(`exits: ${answers.join(' ; ')}`);
      rec.seen(`exit with « Alimentation » → ${said(wrong[0]!)}; with « Stock initial » → ${said(wrong[1]!)}`);
      rec.seen(`${snapText(s)}; movements: ${journal(moves)}; notifications: ${notifs.map((n) => `« ${n.title} »`).join(', ') || 'none'}`);
      const page = await userPage(browser, owner);
      const rows = await movementsPage(page, p.id, moves.length);
      rec.seen(`movements page: ${rows.join(' ║ ')}`);
      await rec.shot(page, 'movements');
      expect(s).toMatchObject({ stock: 5, state: 'low' });
      expect(moves).toHaveLength(6);
      let before = 20;
      for (const [i, [reason, label]] of reasons.entries()) {
        const q = i + 1;
        expect(moves.find((m) => m.reason === reason && m.type === 'adjustment_out'), `movement of the reason ${reason}`).toMatchObject({ quantity: -q, before, after: before - q });
        expect(rowWith(rows, 'AJUST. −', `−${q}`, `${before} → ${before - q}`, label), `movements page row « ${label} »`).toBeTruthy();
        before -= q;
      }
      for (const w of wrong) {
        expect(w.status).toBe(422);
        expect(w.error?.fields).toMatchObject({ reason: 'validation.invalid' });
      }
      expect(notifs.map((n) => n.title)).toEqual([`Stock faible : ${p.name} (stock 5)`]);
    },
  );

  wfCase(
    {
      id: 'STK-016', area: 'stock', kind: 'workflow', title: '« Définir » (exact value): up, down, same value, zero',
      factors: { product: 'simple', event: 'manual movement « Définir » (dialog, then API)', level: '8 → 12 → 3 → 3 (no change) → 0', quantity: 'set 12, 3, 3, 0' },
      steps: ['Create a product with 8 in stock', 'Product page › « Ajuster le stock »: Définir 12, motif Inventaire — read the result line, save', 'Set 3, then 3 again, then 0', 'Open the movements page of the product'],
      expected: 'Définir 12: the dialog announces 8 → 12 and an entry; movement AJUST. + +4 (8 → 12). Définir 3: AJUST. − −9 (12 → 3). Définir 3 again: refused « Quantité nulle », nothing written. Définir 0: AJUST. − −3 (3 → 0), the product is out of stock. An « Entrée » or « Sortie » of 0 is refused too.',
      spec: '03-functional-modules.md CAT-05 (set-exact computes the delta); 13-acceptance-tests.md AT-CAT-09, AT-DLG-38 (qty 0 disabled)',
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Thé vert', stock: 8, minStock: 1 });
      const page = await userPage(browser, owner);
      const dialog = await openAdjustFromProduct(page, p.id);
      await fillAdjust(dialog, { type: 'Définir', quantity: 12, reason: 'inventory', note: 'Comptage du rayon' });
      const preview = await textOf(dialog.getByTestId('adjust-preview'));
      rec.seen(`dialog (Définir 12 on a stock of 8): result line « ${preview} »`);
      await rec.shot(page, 'adjust-dialog');
      await saveAdjust(dialog);
      const closed = await dialog.waitFor({ state: 'hidden', timeout: 20_000 }).then(() => true, () => false);
      const s1 = await snap(request, owner, p.id);
      const down = await adjust(request, owner, { productId: p.id, type: 'set', quantity: 3, reason: 'correction' });
      const same = await adjust(request, owner, { productId: p.id, type: 'set', quantity: 3, reason: 'correction' });
      const zeroIn = await adjust(request, owner, { productId: p.id, type: 'in', quantity: 0, reason: 'correction' });
      const zero = await adjust(request, owner, { productId: p.id, type: 'set', quantity: 0, reason: 'inventory' });
      const s = await snap(request, owner, p.id);
      const moves = await movements(request, owner, p.id);
      rec.seen(`Définir 12 saved (dialog closed: ${closed}): stock ${s1.stock}; Définir 3 → ${said(down)}; Définir 3 again → ${said(same)}; Entrée 0 → ${said(zeroIn)}; Définir 0 → ${said(zero)}`);
      rec.seen(`${snapText(s)}; movements: ${journal(moves)}`);
      const rows = await movementsPage(page, p.id, moves.length);
      rec.seen(`movements page: ${rows.join(' ║ ')}`);
      await rec.shot(page, 'movements');
      expect(preview).toContain('passe de 8 à 12');
      expect(closed).toBe(true);
      expect(s1.stock).toBe(12);
      expect(same.status).toBe(422);
      expect(same.error?.code).toBe('STOCK_QUANTITY_ZERO');
      expect(zeroIn.error?.code).toBe('STOCK_QUANTITY_ZERO');
      expect(s).toMatchObject({ stock: 0, state: 'out' });
      expect(moves.map((m) => [m.type, m.quantity, m.before, m.after])).toEqual([
        ['adjustment_out', -3, 3, 0],
        ['adjustment_out', -9, 12, 3],
        ['adjustment_in', 4, 8, 12],
        ['in', 8, 0, 8],
      ]);
      expect(rowWith(rows, 'AJUST. +', '+4', '8 → 12', 'Inventaire'), 'movements page row of « Définir 12 »').toBeTruthy();
      expect(rowWith(rows, 'AJUST. −', '−9', '12 → 3', 'Correction'), 'movements page row of « Définir 3 »').toBeTruthy();
    },
  );

  wfCase(
    {
      id: 'STK-017', area: 'stock', kind: 'workflow', title: 'Manual « Sortie » beyond the stock: refused, « Forcer (stock négatif) » lets it through, a negative stock can be refilled',
      factors: { product: 'simple (« vendre en rupture » off)', event: 'manual movement out beyond the stock (API, then the dialog with « Forcer »), then an entry', level: 'negative (6 → −2), then refilled to 3', quantity: '8 out, 5 in' },
      steps: ['Create a product with 6 in stock', 'Remove 8 units (API): refused', 'Product page › « Ajuster le stock »: Sortie 8, motif Perte — read the message, try to save, tick « Forcer (stock négatif) », save', 'Add 5 units'],
      expected: 'Without « Forcer » the exit of 8 is refused: « Stock insuffisant (disponible : 6) » from the API, and in the dialog « Stock insuffisant : <product> n’a que 6 unités. Réduisez la quantité ou choisissez « Définir ». » with the box « Forcer (stock négatif) »; nothing is saved until the box is ticked. With it: stock −2, movement AJUST. − −8 (6 → −2), product out of stock. The entry of 5 is accepted from the negative stock: −2 → 3.',
      spec: '13-acceptance-tests.md AT-GDS-14, AT-DLG-38; 03-functional-modules.md row L74 / L75 / L76',
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Miel de jujubier', stock: 6, minStock: 1 });
      const refused = await adjust(request, owner, { productId: p.id, type: 'out', quantity: 8, reason: 'loss' });
      rec.seen(`API, Sortie 8 on a stock of 6 without force → ${said(refused)}`);
      const page = await userPage(browser, owner);
      const dialog = await openAdjustFromProduct(page, p.id);
      await fillAdjust(dialog, { type: 'Sortie', quantity: 8, reason: 'loss' });
      const alert = await textOf(dialog);
      const preview = await textOf(dialog.getByTestId('adjust-preview'));
      await rec.shot(page, 'adjust-dialog-insufficient');
      await saveAdjust(dialog);
      await page.waitForTimeout(1_500);
      const stillOpen = await dialog.isVisible();
      const notSaved = await snap(request, owner, p.id);
      rec.seen(`dialog (Sortie 8 on a stock of 6): « ${alert.match(/Stock insuffisant[^»]*»\./)?.[0] ?? alert.slice(0, 300)} »; « Forcer (stock négatif) » offered: ${alert.includes('Forcer (stock négatif)')}; result line « ${preview} »; save without the box → dialog still open: ${stillOpen}, stock ${notSaved.stock}`);
      await dialog.getByRole('checkbox').check();
      await saveAdjust(dialog);
      const closed = await dialog.waitFor({ state: 'hidden', timeout: 20_000 }).then(() => true, () => false);
      const s = await snap(request, owner, p.id);
      const moves = await movements(request, owner, p.id);
      rec.seen(`with « Forcer » (dialog closed: ${closed}): ${snapText(s)}; movements: ${journal(moves)}`);
      const refill = await adjust(request, owner, { productId: p.id, type: 'in', quantity: 5, reason: 'restock' });
      const s2 = await snap(request, owner, p.id);
      rec.seen(`entry of 5 from −2 → ${said(refill)}; ${snapText(s2)}`);
      const shown = await productPage(page, p.id);
      rec.seen(`product page › Stock: TOTAL « ${shown.total} »`);
      await rec.shot(page, 'product-page');
      expect(refused.status).toBe(422);
      expect(refused.error?.code).toBe('STOCK_INSUFFICIENT');
      expect(refused.error?.message).toBe('Stock insuffisant (disponible : 6).');
      expect(alert).toContain(`Stock insuffisant : ${p.name} n’a que 6 unités. Réduisez la quantité ou choisissez « Définir ».`);
      expect(alert).toContain('Forcer (stock négatif)');
      expect(stillOpen).toBe(true);
      expect(notSaved.stock).toBe(6);
      expect(closed).toBe(true);
      expect(s).toMatchObject({ stock: -2, state: 'out' });
      expect(moves[0]).toMatchObject({ type: 'adjustment_out', quantity: -8, before: 6, after: -2, reason: 'loss' });
      expect(refill.status).toBe(201);
      expect(s2.stock).toBe(3);
      expect(shown.total).toContain('3 u');
    },
  );

  wfCase(
    {
      id: 'STK-018', area: 'stock', kind: 'workflow', title: 'Reversal (« Contre-passer ») of a manual movement from the movements page; documents and reversals cannot be reversed',
      factors: { product: 'simple', event: 'reversal of a manual movement (browser), second reversal and reversal of an order movement (API)', level: 'plenty (10 → 6 → 10)', quantity: '4' },
      steps: ['Create a product with 10 in stock; remove 4 units (Casse)', 'Movements page › row of the exit › Actions › « Contre-passer », note, confirm', 'Try to reverse the same movement again, then the reversal itself', 'Confirm an order of 1 unit and try to reverse its movement'],
      expected: 'The reversal writes a new movement AJUST. + +4 (6 → 10), reason « Correction », shown as « Contre-passation du mouvement du <date> »; the first line stays in the journal, marked « contre-passé le <date> »; stock 10. A second reversal, the reversal of the reversal, and the reversal of an order movement are refused: « Journal immuable : corrigez par un nouvel ajustement. ».',
      spec: '13-acceptance-tests.md AT-GDS-14; 03-functional-modules.md GDS-02 / GDS-03; 04 §3 row « Manual adjustment »',
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Vase céramique', stock: 10, minStock: 2 });
      const out = await adjust(request, owner, { productId: p.id, type: 'out', quantity: 4, reason: 'breakage', note: 'Carton tombé' });
      expect(out.status).toBe(201);
      const page = await userPage(browser, owner);
      await movementsPage(page, p.id, 2);
      const table = page.getByRole('table', { name: 'Mouvements de stock' });
      await table.locator('tbody tr').first().getByRole('button', { name: 'Actions' }).click();
      await page.getByRole('menuitem', { name: 'Contre-passer' }).click();
      const dlg = page.getByRole('dialog');
      await expect(dlg.locator('#reverse-note')).toBeVisible();
      rec.seen(`reversal dialog: « ${await textOf(dlg)} »`);
      await rec.shot(page, 'reverse-dialog');
      await dlg.locator('#reverse-note').fill('Erreur de saisie');
      await dlg.getByRole('button', { name: 'Contre-passer' }).click();
      const closed = await dlg.waitFor({ state: 'hidden', timeout: 20_000 }).then(() => true, () => false);
      await expect(table.locator('tbody tr')).toHaveCount(3, { timeout: 20_000 });
      const rows = await Promise.all((await table.locator('tbody tr').all()).map((r) => textOf(r)));
      const s = await snap(request, owner, p.id);
      const moves = await movements(request, owner, p.id);
      rec.seen(`after the reversal (dialog closed: ${closed}): ${snapText(s)}; movements: ${journal(moves)}`);
      rec.seen(`movements page: ${rows.join(' ║ ')}`);
      await rec.shot(page, 'movements');
      const again = await api(request, owner, 'POST', `/stock/movements/${out.data.id as string}/reverse`, {}, true);
      const ofReversal = await api(request, owner, 'POST', `/stock/movements/${moves[0]!.id}/reverse`, {}, true);
      const o = await orderOk(request, owner, [{ productId: p.id, quantity: 1 }], 'confirmed');
      const orderMove = (await movements(request, owner, p.id)).find((m) => m.type === 'out')!;
      const ofOrder = await api(request, owner, 'POST', `/stock/movements/${orderMove.id}/reverse`, {}, true);
      rec.seen(`second reversal → ${said(again)}; reversal of the reversal → ${said(ofReversal)}; reversal of the movement of ${o.number} → ${said(ofOrder)}`);
      expect(closed).toBe(true);
      expect(s.stock).toBe(10);
      expect(moves[0]).toMatchObject({ type: 'adjustment_in', quantity: 4, before: 6, after: 10, reason: 'correction', reversalOf: true });
      expect(moves[1]).toMatchObject({ type: 'adjustment_out', quantity: -4, reversed: true, reversible: false });
      expect(rowWith(rows, 'AJUST. +', '+4', '6 → 10', 'Correction', 'Contre-passation du mouvement du'), 'movements page row of the reversal').toBeTruthy();
      expect(rowWith(rows, 'AJUST. −', '−4', '10 → 6', 'Casse', 'contre-passé le'), 'movements page row of the reversed exit').toBeTruthy();
      for (const r of [again, ofReversal, ofOrder]) {
        expect(r.status).toBe(403);
        expect(r.error?.code).toBe('GDS_MOVEMENT_IMMUTABLE');
      }
    },
  );

  wfCase(
    {
      id: 'STK-019', area: 'stock', kind: 'workflow', title: 'Alert states by manual movements: in stock → low → back → low again → out; one notification per day per kind; dashboard counters',
      factors: { product: 'simple', event: 'manual out 1, in 1, out 2, out 4', level: 'threshold (6 → 5 → 6 → 4 → 0, threshold 5)', quantity: '1, 1, 2, 4' },
      steps: ['Create a product with 6 in stock, alert threshold 5', 'Remove 1 (stock 5 = the threshold)', 'Add 1 (stock 6), then remove 2 (stock 4)', 'Remove 4 (stock 0)', 'Open the notifications page and the stock dashboard'],
      expected: 'At 5 the product becomes « low »: the dashboard low-stock counter goes up by 1 and one notification « Stock faible : <product> (stock 5) » (body « Seuil : 5… ») is sent. Back at 6 it is in stock again. Falling to 4 the same day sends NO second low-stock notification (one per day per product). At 0 it is out of stock: the « rupture » counter goes up by 1, one notification « Rupture : <product> ». The dashboard tile « STOCK FAIBLE » counts it and says « dont n en rupture ».',
      spec: '03-functional-modules.md CAT-09, GDS-01 and notifications table (stock.low / stock.out, max 1 per day per product); 13-acceptance-tests.md AT-CAT-08',
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Lampe de chevet', stock: 6, minStock: 5 });
      const o0 = await overview(request, owner);
      await adjust(request, owner, { productId: p.id, type: 'out', quantity: 1, reason: 'loss' });
      const sLow = await snap(request, owner, p.id);
      const o1 = await overview(request, owner);
      const n1 = await until(() => stockNotifs(request, owner, p.id), (n) => n.length > 0);
      await adjust(request, owner, { productId: p.id, type: 'in', quantity: 1, reason: 'correction' });
      const sOk = await snap(request, owner, p.id);
      await adjust(request, owner, { productId: p.id, type: 'out', quantity: 2, reason: 'loss' });
      const sLow2 = await snap(request, owner, p.id);
      await adjust(request, owner, { productId: p.id, type: 'out', quantity: 4, reason: 'breakage' });
      const sOut = await snap(request, owner, p.id);
      const o2 = await overview(request, owner);
      const n2 = await until(() => stockNotifs(request, owner, p.id), (n) => n.some((x) => x.type === 'stock_out'));
      // give the worker time to write a (wrong) second low-stock notification before counting them
      await new Promise((r) => setTimeout(r, 3_000));
      const n3 = await stockNotifs(request, owner, p.id);
      rec.seen(`6 → 5: state ${sLow.state}; counters low ${o0.lowStockCount} → ${o1.lowStockCount}, out ${o0.outOfStockCount} → ${o1.outOfStockCount}; notifications: ${n1.map((n) => `« ${n.title} » — ${n.body}`).join(', ') || 'none'}`);
      rec.seen(`5 → 6: state ${sOk.state}; 6 → 4: state ${sLow2.state}; 4 → 0: state ${sOut.state}; counters now low ${o2.lowStockCount}, out ${o2.outOfStockCount}`);
      rec.seen(`notifications of the product at the end: ${n3.map((n) => `${n.type} « ${n.title} »`).join(', ') || 'none'} (after the out one arrived: ${n2.length})`);
      const page = await userPage(browser, owner);
      await page.goto('/fr/notifications');
      const item = page.getByTestId('notifications').locator('li').filter({ hasText: p.name });
      await expect(item.first()).toBeVisible({ timeout: 45_000 });
      const shownNotifs = await Promise.all((await item.all()).map((i) => textOf(i)));
      rec.seen(`notifications page: ${shownNotifs.join(' ║ ')}`);
      await rec.shot(page, 'notifications');
      const dash = await stockDashboard(page, p.id);
      rec.seen(`stock dashboard: tile « ${dash.tileLow} »; line « ${dash.line} »`);
      await rec.shot(page, 'stock-dashboard');
      expect(sLow.state).toBe('low');
      expect(o1.lowStockCount - o0.lowStockCount).toBe(1);
      expect(n1.map((n) => n.title)).toEqual([`Stock faible : ${p.name} (stock 5)`]);
      expect(n1[0]!.body).toContain('Seuil : 5');
      expect(sOk.state).toBe('ok');
      expect(sLow2.state).toBe('low');
      expect(sOut.state).toBe('out');
      expect(o2.outOfStockCount - o0.outOfStockCount).toBe(1);
      expect(o2.lowStockCount - o0.lowStockCount).toBe(0);
      expect(n3.filter((n) => n.type === 'stock_low'), 'one low-stock notification per day per product').toHaveLength(1);
      expect(n3.filter((n) => n.type === 'stock_out')).toHaveLength(1);
      expect(n3.find((n) => n.type === 'stock_out')?.title).toBe(`Rupture : ${p.name}`);
      expect(shownNotifs.some((t) => t.includes(`Rupture : ${p.name}`))).toBe(true);
      expect(shownNotifs.some((t) => t.includes(`Stock faible : ${p.name} (stock 5)`))).toBe(true);
      expect(dash.tileLow).toContain(String(o2.lowStockCount + o2.outOfStockCount));
      expect(dash.tileLow).toMatch(new RegExp(`dont ${o2.outOfStockCount} en rupture`));
      expect(dash.line).toContain(p.name);
    },
  );

  wfCase(
    {
      id: 'STK-020', area: 'stock', kind: 'workflow', title: 'Advanced mode: receiving a purchase adds the units, recomputes the average cost and ends the low-stock alert',
      factors: { product: 'simple, purchase price 100', event: 'restock by a purchase received in full (advanced stock mode)', level: 'under the threshold before (10, threshold 12), above after (15)', quantity: '5 at 160 DA' },
      steps: ['Create a product: 10 in stock, purchase price 100 DA, alert threshold 12', 'Create a supplier and a purchase of 5 units at 160 DA', 'Receive the purchase in full', 'Open the movements page and the product page'],
      expected: 'Before: the product is in the low-stock list (10 ≤ 12). After the receipt: stock 15; movement ENTRÉE +5 (10 → 15), reason « Achat reçu », reference = the purchase number (ACH-…); the purchase price becomes the weighted average (10 × 100 + 5 × 160) / 15 = 120 DA; the product leaves the low-stock list.',
      spec: `${SPEC3} row « Purchase received »; 13-acceptance-tests.md AT-GDS-16; 03-functional-modules.md GDS-06`,
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Tapis berbère', stock: 10, minStock: 12, cost: 100, price: 400 });
      const lowBefore = (await lowLines(request, owner)).find((l) => l.productId === p.id);
      const sup = await api<{ id: string }>(request, owner, 'POST', '/suppliers', { name: `Fournisseur ${p.name.split(' ').pop()}` });
      expect(sup.status, said(sup)).toBeLessThan(300);
      const pur = await api<{ id: string; number: string; status: string; items: { id: string; quantity: number }[] }>(request, owner, 'POST', '/purchases', { supplierId: sup.data.id, items: [{ productId: p.id, quantity: 5, unitCost: 160 }], status: 'pending' }, true);
      expect(pur.status, said(pur)).toBeLessThan(300);
      const pending = await snap(request, owner, p.id);
      const rcv = await api<{ status: string }>(request, owner, 'POST', `/purchases/${pur.data.id}/receive`, { items: pur.data.items.map((i) => ({ id: i.id, receivedQty: i.quantity })) }, true);
      const s = await snap(request, owner, p.id);
      const moves = await movements(request, owner, p.id);
      const lowAfter = (await lowLines(request, owner)).find((l) => l.productId === p.id);
      rec.seen(`before: ${snapText(pending)}, purchase price ${pending.costPrice}, in the low-stock list: ${lowBefore ? 'yes' : 'no'} (purchase ${pur.data.number} created, not received: stock unchanged)`);
      rec.seen(`receipt → ${said(rcv)} status=${rcv.data?.status}; ${snapText(s)}, purchase price ${s.costPrice}; movements: ${journal(moves)}; in the low-stock list: ${lowAfter ? 'yes' : 'no'}`);
      const page = await userPage(browser, owner);
      const rows = await movementsPage(page, p.id, moves.length);
      rec.seen(`movements page: ${rows.join(' ║ ')}`);
      await rec.shot(page, 'movements');
      const shown = await productPage(page, p.id);
      rec.seen(`product page › Stock: TOTAL « ${shown.total} »; prices block: « ${(await page.getByTestId('block-pricing').count()) ? await textOf(page.getByTestId('block-pricing')) : 'not shown'} »`);
      await rec.shot(page, 'product-page');
      expect(lowBefore).toMatchObject({ stock: 10, minStock: 12, state: 'low' });
      expect(pending.stock).toBe(10);
      expect(rcv.status).toBeLessThan(300);
      expect(rcv.data.status).toBe('received');
      expect(s).toMatchObject({ stock: 15, state: 'ok', costPrice: 120 });
      expect(moves[0]).toMatchObject({ type: 'in', quantity: 5, before: 10, after: 15, reason: 'purchase', ref: `purchase ${pur.data.number}` });
      expect(lowAfter).toBeUndefined();
      expect(rowWith(rows, 'ENTRÉE', '+5', '10 → 15', 'Achat reçu', pur.data.number), 'movements page row of the receipt').toBeTruthy();
      expect(shown.total).toContain('15 u');
    },
  );

  wfCase(
    {
      id: 'STK-021', area: 'stock', kind: 'workflow', title: 'Advanced mode: inventory count — the variance takes the movements made during the count into account',
      factors: { product: 'simple, purchase price 500', event: 'inventory count validated (advanced stock mode), a manual exit during the count', level: 'plenty (40 → 38 → counted 37)', quantity: 'counted 37' },
      steps: ['Create a product with 40 in stock', 'Start an inventory count of the whole stock (expected 40)', 'During the count remove 2 units by hand (stock 38)', 'Enter 37 counted for the product and validate the count', 'Open the movements page and the product page'],
      expected: 'The variance is the counted quantity minus the expected quantity brought up to date with the movements made since the start: 37 − (40 − 2) = −1. One movement INVENTAIRE −1 (38 → 37), reason « Inventaire », reference = the count number (INV-…); stock 37; the lines that were not counted get no movement; the product page shows the date of the last inventory.',
      spec: 'docs/specs/04-business-rules.md §19 (inventory counts); 03-functional-modules.md INV-01, INV-02',
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Coussin velours', stock: 40, minStock: 5, cost: 500, price: 1500 });
      const other = await mkProduct(request, owner, { name: 'Coussin lin', stock: 9, minStock: 1 });
      // one count at a time per shop: a count left open by an earlier attempt of this case is cancelled first
      const open = await api<{ id: string }[]>(request, owner, 'GET', '/inventories?status=draft,counting');
      for (const c of open.data ?? []) await api(request, owner, 'POST', `/inventories/${c.id}/cancel`, {}, true);
      const started = await api<{ id: string; number: string; lines: { productId: string; expectedQty: number }[] }>(request, owner, 'POST', '/inventories', { scope: 'all' }, true);
      expect(started.status, said(started)).toBeLessThan(300);
      const expectedQty = started.data.lines.find((l) => l.productId === p.id)?.expectedQty;
      const during = await adjust(request, owner, { productId: p.id, type: 'out', quantity: 2, reason: 'loss' });
      const put = await api<{ status: string }>(request, owner, 'PUT', `/inventories/${started.data.id}/lines`, { lines: [{ productId: p.id, variantId: null, countedQty: 37, note: 'Un coussin taché retiré' }] });
      const validated = await api<{ status: string; summary?: unknown }>(request, owner, 'POST', `/inventories/${started.data.id}/validate`, { note: null }, true);
      const s = await snap(request, owner, p.id);
      const moves = await movements(request, owner, p.id);
      const otherMoves = await movements(request, owner, other.id);
      rec.seen(`count ${started.data.number}: expected at start ${expectedQty}; exit of 2 during the count → ${said(during)}; counted 37 → ${said(put)}; validation → ${said(validated)} status=${validated.data?.status} ${JSON.stringify(validated.data?.summary ?? '')}`);
      rec.seen(`${snapText(s)}, last inventory ${s.lastInventoryAt}; movements: ${journal(moves)}; product not counted (${other.name}): ${journal(otherMoves)}`);
      const page = await userPage(browser, owner);
      const rows = await movementsPage(page, p.id, moves.length);
      rec.seen(`movements page: ${rows.join(' ║ ')}`);
      await rec.shot(page, 'movements');
      const shown = await productPage(page, p.id);
      const last = (await page.getByTestId('stock-last-inventory').count()) ? await textOf(page.getByTestId('stock-last-inventory')) : '';
      rec.seen(`product page › Stock: TOTAL « ${shown.total} » · DERNIER INVENTAIRE « ${last} »`);
      await rec.shot(page, 'product-page');
      expect(expectedQty).toBe(40);
      expect(validated.status).toBeLessThan(300);
      expect(validated.data.status).toBe('validated');
      expect(s.stock).toBe(37);
      expect(moves[0]).toMatchObject({ type: 'inventory', quantity: -1, before: 38, after: 37, reason: 'inventory', ref: `inventory ${started.data.number}` });
      expect(otherMoves.filter((m) => m.type === 'inventory')).toHaveLength(0);
      expect(s.lastInventoryAt).toBeTruthy();
      expect(rowWith(rows, 'INVENTAIRE', '−1', '38 → 37', 'Inventaire', started.data.number), 'movements page row of the count').toBeTruthy();
      expect(shown.total).toContain('37 u');
      expect(last).not.toContain('Aucun inventaire');
    },
  );

  // =================================================================================================================
  // Known client point — row 95 (00-known-points §1.6): manual removal on units reserved by an open order; row 106
  // =================================================================================================================
  const RESERVED_RULE =
    'The client’s point (row 95): a manual « Sortie » must not silently take units that an open (new) order has reserved — it is refused, or asks for an explicit « Forcer ».';
  for (const c of [
    { id: 'STK-022', variant: false, stock: 1, reserved: 1, out: 1 },
    { id: 'STK-023', variant: false, stock: 5, reserved: 3, out: 3 },
    { id: 'STK-024', variant: true, stock: 5, reserved: 3, out: 3 },
  ]) {
    wfCase(
      {
        id: c.id, area: 'stock', kind: 'bug', point: 'row 95 · 00-known-points §1.6',
        title: `Manual removal on reserved units (API${c.variant ? ', on a variant' : ''}): stock ${c.stock} / reserved ${c.reserved} / out ${c.out}`,
        factors: { product: c.variant ? 'per variant (Noir · M)' : 'simple', event: 'manual movement out (reason Perte) while a new order holds units', level: `stock ${c.stock}, reserved ${c.reserved}, available ${c.stock - c.reserved}`, quantity: `out ${c.out}`, through: 'API' },
        steps: [`Create a product${c.variant ? ' with variants; the variant « Noir · M »' : ''} with ${c.stock} in stock`, `Create an order of ${c.reserved} unit(s) and leave it « Nouvelle » (reserved ${c.reserved})`, `Remove ${c.out} unit(s) by a manual « Sortie », motif Perte, without « Forcer »`, 'Open the product page', 'Then try to confirm the order'],
        expected: `${RESERVED_RULE} Here only ${c.stock - c.reserved} unit(s) are free: the exit of ${c.out} is refused (or needs « Forcer »), the stock stays ${c.stock} with ${c.reserved} reserved, and the order can still be confirmed.`,
        spec: 'docs/audit/2026-12-20-workflow-test/00-known-points.md §1.6 and §4.5 (client row 95)',
      },
      async ({ browser, request, rec }) => {
        const p = c.variant ? await mkProduct(request, owner, { name: 'Pull laine', variants: [{ name: 'Noir · M', stock: c.stock, minStock: 0 }, { name: 'Noir · L', stock: 4 }] }) : await mkProduct(request, owner, { name: 'Pull coton', stock: c.stock, minStock: 0 });
        const v = c.variant ? p.variants.find((x) => x.name === 'Noir · M')! : undefined;
        const o = await orderOk(request, owner, [{ productId: p.id, ...(v ? { variantId: v.id } : {}), quantity: c.reserved }]);
        const before = await snap(request, owner, p.id);
        const removal = await adjust(request, owner, { productId: p.id, ...(v ? { variantId: v.id } : {}), type: 'out', quantity: c.out, reason: 'loss' });
        const after = await snap(request, owner, p.id);
        const moves = await movements(request, owner, p.id);
        rec.seen(`before: ${snapText(before)} (order ${o.number} is new)`);
        rec.seen(`manual Sortie ${c.out} without force → ${said(removal)}; after: ${snapText(after)}; movements: ${journal(moves)}`);
        const page = await userPage(browser, owner);
        const shown = await productPage(page, p.id);
        rec.seen(`product page › Stock: TOTAL « ${shown.total} » · RÉSERVÉ « ${shown.reserved} »`);
        await rec.shot(page, 'product-page');
        const confirm = await moveOrder(request, owner, o.id, 'confirmed');
        rec.seen(`then confirming ${o.number} → ${said(confirm)}`);
        const stockOf = (s: typeof before) => (v ? s.variants.find((x) => x.id === v.id)!.stock : s.stock);
        expect(before.reserved).toBe(c.reserved);
        expect(removal.status, 'the exit that takes reserved units is not accepted without « Forcer »').toBeGreaterThanOrEqual(400);
        expect(stockOf(after), 'stock on hand unchanged').toBe(c.stock);
        expect(confirm.status, 'the open order can still be confirmed').toBeLessThan(300);
      },
    );
  }

  wfCase(
    {
      id: 'STK-025', area: 'stock', kind: 'workflow', point: 'row 95 · control case', title: 'Manual removal that leaves the reserved units alone: stock 5 / reserved 3 / out 2 is accepted and the order stays confirmable',
      factors: { product: 'simple', event: 'manual movement out (reason Casse) while a new order holds units', level: 'stock 5, reserved 3, available 2', quantity: 'out 2 (exactly the free units)', through: 'API' },
      steps: ['Create a product with 5 in stock', 'Create an order of 3 units and leave it « Nouvelle »', 'Remove 2 units by a manual « Sortie », motif Casse', 'Open the product page', 'Confirm the order'],
      expected: 'The exit of 2 only takes free units: accepted, movement AJUST. − −2 (5 → 3); stock 3, still 3 reserved, 0 available. The order is then confirmed: movement SORTIE −3 (3 → 0), stock 0.',
      spec: `${SPEC3} rows « Manual adjustment » and « new → confirmed »; 00-known-points.md §1.6 (control)`,
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Gilet maille', stock: 5, minStock: 0 });
      const o = await orderOk(request, owner, [{ productId: p.id, quantity: 3 }]);
      const removal = await adjust(request, owner, { productId: p.id, type: 'out', quantity: 2, reason: 'breakage' });
      const s = await snap(request, owner, p.id);
      rec.seen(`manual Sortie 2 → ${said(removal)}; ${snapText(s)}`);
      const page = await userPage(browser, owner);
      const shown = await productPage(page, p.id);
      rec.seen(`product page › Stock: TOTAL « ${shown.total} » · RÉSERVÉ « ${shown.reserved} »`);
      await rec.shot(page, 'product-page');
      const confirm = await moveOrder(request, owner, o.id, 'confirmed');
      const s2 = await snap(request, owner, p.id);
      const moves = await movements(request, owner, p.id);
      rec.seen(`confirming ${o.number} → ${said(confirm)}; ${snapText(s2)}; movements: ${journal(moves)}`);
      expect(removal.status).toBe(201);
      expect(s).toMatchObject({ stock: 3, reserved: 3, free: 0 });
      expect(shown.total).toContain('3 u');
      expect(shown.reserved).toContain('3 u');
      expect(confirm.status).toBeLessThan(300);
      expect(s2).toMatchObject({ stock: 0, reserved: 0 });
      expect(moves[0]).toMatchObject({ type: 'out', quantity: -3, before: 3, after: 0, ref: `order ${o.number}` });
      expect(moves[1]).toMatchObject({ type: 'adjustment_out', quantity: -2, before: 5, after: 3, reason: 'breakage' });
    },
  );

  wfCase(
    {
      id: 'STK-026', area: 'stock', kind: 'bug', point: 'row 95 · 00-known-points §1.6', title: 'Manual removal on a reserved unit in the browser (product page › « Ajuster le stock »): stock 1 / reserved 1 / out 1',
      factors: { product: 'simple', event: 'manual movement out (reason Perte) while a new order holds the only unit', level: 'stock 1, reserved 1, available 0', quantity: 'out 1', through: 'the real dialog « Ajuster le stock » (product page)' },
      steps: ['Create a product with 1 in stock', 'Create an order of 1 unit and leave it « Nouvelle » (reserved 1)', 'Product page › « Ajuster le stock »: Sortie, 1, motif Perte', 'Read what the dialog says, then « Enregistrer l’ajustement » without ticking anything'],
      expected: `${RESERVED_RULE} The dialog says that the unit is reserved by an open order and does not save the exit as it is (refusal, or an explicit « Forcer » to tick): the stock stays 1 with 1 reserved.`,
      spec: 'docs/audit/2026-12-20-workflow-test/00-known-points.md §1.6 and §4.5 (client row 95)',
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Bonnet laine', stock: 1, minStock: 0 });
      const o = await orderOk(request, owner, [{ productId: p.id, quantity: 1 }]);
      const before = await snap(request, owner, p.id);
      const page = await userPage(browser, owner);
      const first = await productPage(page, p.id);
      rec.seen(`before: ${snapText(before)} (order ${o.number} is new); product page: TOTAL « ${first.total} » · RÉSERVÉ « ${first.reserved} »`);
      await page.getByTestId('adjust-stock').click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.locator('#adj-qty')).toBeVisible();
      await fillAdjust(dialog, { type: 'Sortie', quantity: 1, reason: 'loss' });
      const said1 = await textOf(dialog);
      const preview = await textOf(dialog.getByTestId('adjust-preview'));
      const warned = /réserv/i.test(said1);
      rec.seen(`the dialog says (Sortie 1, motif Perte): « ${preview} »; a word about the reserved unit: ${warned ? 'yes' : 'no'}; « Forcer » offered: ${said1.includes('Forcer')}`);
      await rec.shot(page, 'adjust-dialog');
      await saveAdjust(dialog);
      const closed = await dialog.waitFor({ state: 'hidden', timeout: 15_000 }).then(() => true, () => false);
      const toast = await page.locator('[data-toast]').allInnerTexts().catch(() => []);
      const after = await until(() => snap(request, owner, p.id), (s) => s.stock !== before.stock, { timeoutMs: 5_000 });
      const moves = await movements(request, owner, p.id);
      rec.seen(`« Enregistrer l’ajustement » → dialog closed: ${closed}; toast: ${toast.map((t) => `« ${t.replace(/\s+/g, ' ').trim()} »`).join(', ') || 'none'}${closed ? '' : `; the dialog now says: « ${(await textOf(dialog)).slice(0, 400)} »`}`);
      rec.seen(`after: ${snapText(after)}; movements: ${journal(moves)}`);
      const shown = await productPage(page, p.id);
      rec.seen(`product page after: TOTAL « ${shown.total} » · RÉSERVÉ « ${shown.reserved} »`);
      await rec.shot(page, 'product-page-after');
      expect(warned, 'the dialog names the reserved unit').toBe(true);
      expect(after.stock, 'the reserved unit is still in stock').toBe(1);
    },
  );

  wfCase(
    {
      id: 'STK-027', area: 'stock', kind: 'bug', point: 'row 95 · 00-known-points §1.6', title: 'Manual removal on reserved units of a variant in the browser (Mouvements › « + Ajuster le stock »): stock 5 / reserved 3 / out 3',
      factors: { product: 'per variant (Noir · M)', event: 'manual movement out (reason Casse) while a new order holds 3 units of the variant', level: 'variant stock 5, reserved 3, available 2', quantity: 'out 3', through: 'the real dialog « Ajuster le stock » (movements page, product picker)' },
      steps: ['Create a product with variants; « Noir · M » has 5 in stock', 'Create an order of 3 × « Noir · M » and leave it « Nouvelle »', 'Mouvements › « + Ajuster le stock »: pick the product, the variant « Noir · M », Sortie, 3, motif Casse', 'Read what the dialog says, then « Enregistrer l’ajustement » without ticking anything'],
      expected: `${RESERVED_RULE} Only 2 units of « Noir · M » are free: the dialog says that 3 are reserved and does not save the exit of 3 as it is; the variant stays at 5.`,
      spec: 'docs/audit/2026-12-20-workflow-test/00-known-points.md §1.6 and §4.5 (client row 95)',
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Chemise oxford', variants: [{ name: 'Noir · M', stock: 5, minStock: 0 }, { name: 'Noir · L', stock: 4 }] });
      const v = p.variants.find((x) => x.name === 'Noir · M')!;
      const o = await orderOk(request, owner, [{ productId: p.id, variantId: v.id, quantity: 3 }]);
      const before = await snap(request, owner, p.id);
      rec.seen(`before: ${snapText(before)} (order ${o.number} is new)`);
      const page = await userPage(browser, owner);
      await expect(async () => {
        await page.goto('/fr/movements');
        await expect(page.getByRole('button', { name: '+ Ajuster le stock' })).toBeVisible({ timeout: 30_000 });
      }).toPass({ timeout: 120_000 });
      await page.getByRole('button', { name: '+ Ajuster le stock' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.locator('#adj-product').click();
      await page.getByRole('textbox', { name: 'Rechercher par nom ou SKU…' }).fill(p.name);
      await page.getByRole('option', { name: new RegExp(escapeRe(p.name)) }).click();
      await expect(dialog.locator('#adj-variant')).toBeVisible({ timeout: 20_000 });
      const options = (await dialog.locator('#adj-variant option').allInnerTexts()).map((t) => t.trim()).filter(Boolean);
      await fillAdjust(dialog, { type: 'Sortie', quantity: 3, reason: 'breakage', variantId: v.id });
      const said1 = await textOf(dialog);
      const preview = await textOf(dialog.getByTestId('adjust-preview'));
      const warned = /réserv/i.test(said1);
      rec.seen(`variant list of the dialog: ${options.map((x) => `« ${x} »`).join(', ')}`);
      rec.seen(`the dialog says (Noir · M, Sortie 3, motif Casse): « ${preview} »; a word about the reserved units: ${warned ? 'yes' : 'no'}; « Forcer » offered: ${said1.includes('Forcer')}`);
      await rec.shot(page, 'adjust-dialog');
      await saveAdjust(dialog);
      const closed = await dialog.waitFor({ state: 'hidden', timeout: 15_000 }).then(() => true, () => false);
      const after = await until(() => snap(request, owner, p.id), (s) => s.stock !== before.stock, { timeoutMs: 5_000 });
      const moves = await movements(request, owner, p.id);
      rec.seen(`« Enregistrer l’ajustement » → dialog closed: ${closed}${closed ? '' : `; the dialog now says: « ${(await textOf(dialog)).slice(0, 400)} »`}; after: ${snapText(after)}; movements: ${journal(moves)}`);
      const rows = await movementsPage(page, p.id, moves.length);
      rec.seen(`movements page: ${rows.join(' ║ ')}`);
      await rec.shot(page, 'movements-after');
      expect(warned, 'the dialog names the reserved units').toBe(true);
      expect(after.variants.find((x) => x.id === v.id)!.stock, 'the variant still has its 5 units').toBe(5);
    },
  );

  wfCase(
    {
      id: 'STK-028', area: 'stock', kind: 'bug', point: 'row 106 (CMD-1006 « could not be confirmed ») · consequence of row 95', title: 'After a manual removal of its reserved unit, the open order can no longer be confirmed (order page › « Appeler & confirmer »)',
      factors: { product: 'simple', event: 'order created (new) → manual movement out of its reserved unit → confirmation in the browser → restock → confirmation', level: 'stock 1, reserved 1, then 0', quantity: '1', through: 'order page, dialog « Appeler & confirmer »' },
      steps: ['Create a product with 1 in stock and an order of 1 unit (« Nouvelle »: the unit is reserved)', 'Remove 1 unit by a manual « Sortie » (motif Perte)', 'Open the order page: read the line of the product', '« Appeler & confirmer » › Continuer › « Confirmée » › confirm: read the message', 'Put 1 unit back (Entrée) and confirm again'],
      expected: 'An order that holds a reserved unit can always be confirmed: its unit cannot have been taken by a manual exit (row 95), so the order becomes « Confirmée » and the unit leaves the stock with a movement « Commande confirmée ».',
      spec: 'docs/audit/2026-12-20-workflow-test/00-known-points.md §1.6, §7 (row 106); 04 §3 row « new → confirmed » (« the reserved qty leaves the stock »)',
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Foulard soie', stock: 1, minStock: 0 });
      const o = await orderOk(request, owner, [{ productId: p.id, quantity: 1 }]);
      const removal = await adjust(request, owner, { productId: p.id, type: 'out', quantity: 1, reason: 'loss' });
      const s = await snap(request, owner, p.id);
      rec.seen(`order ${o.number} is new (1 reserved); manual Sortie 1 → ${said(removal)}; ${snapText(s)}`);
      const page = await userPage(browser, owner);
      await expect(async () => {
        await page.goto(`/fr/orders/${o.id}`);
        await expect(page.getByTestId('client-block')).toBeVisible({ timeout: 30_000 });
      }).toPass({ timeout: 120_000 });
      const line = page.locator('main').getByText(/Stock insuffisant pour cette ligne/).first();
      rec.seen(`order page, product line: « ${(await line.count()) ? await textOf(line) : 'no stock warning on the line'} »`);
      await rec.shot(page, 'order-page');
      await page.getByTestId('call-confirm').click();
      const dlg = page.getByTestId('confirm-dialog');
      await expect(dlg).toHaveAttribute('data-step', 'review');
      const figures = page.getByTestId('confirm-stock-figures');
      rec.seen(`confirm dialog, step 1: ${(await figures.count()) ? `« ${await textOf(figures.first())} »` : 'no stock figure under the line'}`);
      await rec.shot(page, 'confirm-review');
      await page.getByTestId('confirm-next').click();
      await expect(dlg).toHaveAttribute('data-step', 'call');
      rec.seen(`confirm dialog, step 2 (before confirming): « ${(await textOf(dlg)).match(/Adresse complète.*$/)?.[0] ?? (await textOf(dlg)).slice(-300)} »`);
      await page.getByTestId('dialog-submit').click();
      const done = await page.getByTestId('confirm-result').waitFor({ state: 'visible', timeout: 15_000 }).then(() => true, () => false);
      const alerts = (await page.getByRole('dialog').getByRole('alert').allInnerTexts().catch(() => [])).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
      const statusAfterTry = (await getOrder(request, owner, o.id)).status;
      rec.seen(`« Confirmer » in the browser → ${done ? 'result step shown' : 'refused'}; messages of the dialog: ${alerts.map((a) => `« ${a} »`).join(' | ') || (await textOf(page.getByRole('dialog'))).slice(-300)}; order status = ${statusAfterTry}`);
      await rec.shot(page, 'confirm-refused');
      // the way out the app offers today (03 row L95: « passes after the restock ») — recorded, it does not change the verdict
      const viaApi = statusAfterTry === 'new' ? await moveOrder(request, owner, o.id, 'confirmed') : null;
      if (viaApi) rec.seen(`same confirmation through the API → ${said(viaApi)}`);
      if (statusAfterTry === 'new') {
        const refill = await adjust(request, owner, { productId: p.id, type: 'in', quantity: 1, reason: 'restock' });
        const retry = await moveOrder(request, owner, o.id, 'confirmed');
        rec.seen(`after an entry of 1 (${said(refill)}) the confirmation → ${said(retry)}; ${snapText(await snap(request, owner, p.id))}; movements: ${journal(await movements(request, owner, p.id))}`);
      }
      expect(statusAfterTry, 'the order that held the unit is confirmed').toBe('confirmed');
    },
  );

  // =================================================================================================================
  // New request 3.5 — value of losses and breakage: what exists today (baseline, nothing asserted on the product)
  // =================================================================================================================
  wfCase(
    {
      id: 'STK-029', area: 'stock', kind: 'baseline', point: 'new request 3.5 · PV-03 D11', title: 'Losses and breakage today: what the stock screens show (movements page, stock dashboard, product page)',
      factors: { product: 'simple, purchase price 1 200 DA, selling price 3 000 DA', event: 'manual out « Casse » 2 and « Perte » 3', level: 'plenty (20 → 15)', quantity: '2 + 3' },
      steps: ['Create a product: 20 in stock, purchase price 1 200 DA, selling price 3 000 DA', 'Remove 2 units « Casse » (note) and 3 units « Perte » (note)', 'Open the movements page of the product, the stock dashboard and the product page', 'Write down every quantity, reason and money value shown'],
      expected: 'Baseline (no rule checked): record what exists today about the value of losses and breakage — the client asks for their value (00-known-points §3.5; proposal §4.6: at purchase price, in Movements and in the profit).',
      spec: 'docs/audit/2026-12-20-workflow-test/00-known-points.md §3.5 and §4.6',
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Service à thé', stock: 20, minStock: 2, cost: 1200, price: 3000 });
      const o0 = await overview(request, owner);
      const breakage = await adjust(request, owner, { productId: p.id, type: 'out', quantity: 2, reason: 'breakage', note: 'Tombé du rayon' });
      const loss = await adjust(request, owner, { productId: p.id, type: 'out', quantity: 3, reason: 'loss', note: 'Introuvable au comptage' });
      const o1 = await overview(request, owner);
      const moves = await movements(request, owner, p.id);
      const stats = await api<{ unitsIn: number; unitsOut: number; net: number; netValue: number | null }>(request, owner, 'GET', `/stock/movements/stats?productId=${p.id}`);
      rec.seen(`Casse 2 → ${said(breakage)}; Perte 3 → ${said(loss)}; movements: ${journal(moves)}`);
      rec.seen(`a movement as the API gives it has these fields: ${Object.keys((breakage.data ?? {}) as object).join(', ')} — no money field`);
      rec.seen(`stock dashboard figures (API): value at cost ${o0.valueAtCost} → ${o1.valueAtCost} DA (${(o1.valueAtCost ?? 0) - (o0.valueAtCost ?? 0)}), value at selling price ${o0.valueAtRetail} → ${o1.valueAtRetail} DA (${o1.valueAtRetail - o0.valueAtRetail}), units ${o0.totalItems} → ${o1.totalItems}`);
      rec.seen(`movements statistics of the product (API): in +${stats.data.unitsIn}, out −${stats.data.unitsOut}, net ${stats.data.net}, net value at cost ${stats.data.netValue} DA (opening stock included)`);
      const page = await userPage(browser, owner);
      const rows = await movementsPage(page, p.id, moves.length);
      await expect(page.getByTestId('movement-kpis').locator('[data-kpi="in"]')).toBeVisible({ timeout: 30_000 }); // the tiles load after the table
      const kpis = await textOf(page.getByTestId('movement-kpis'));
      const headers = (await page.getByRole('table', { name: 'Mouvements de stock' }).locator('thead th').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
      rec.seen(`movements page, columns: ${headers.join(' | ')}`);
      rec.seen(`movements page, rows: ${rows.join(' ║ ')}`);
      rec.seen(`movements page, tiles above the table: « ${kpis} »`);
      rec.seen(`a DA amount on the two rows « Casse » / « Perte » of the movements page: ${rows.slice(0, 2).some((r) => /\d\s?DA/.test(r)) ? 'yes' : 'no'}; amounts in the tiles above the table: ${kpis.match(/VARIATION AU COÛT\s*:\s*[−-]?[\d\s]+DA/gi)?.map((x) => `« ${x.trim()} »`).join(', ') ?? 'none'} (for this filter: opening entry +20 and the two exits, 15 units × 1 200 DA)`);
      await rec.shot(page, 'movements');
      await expect(async () => {
        await page.goto('/fr/stock');
        await expect(page.getByTestId('stock-tiles')).toBeVisible({ timeout: 30_000 });
      }).toPass({ timeout: 120_000 });
      rec.seen(`stock dashboard, tiles: « ${await textOf(page.getByTestId('stock-tiles'))} »`);
      const recent = page.getByTestId('recent-movements');
      rec.seen(`stock dashboard, « DERNIERS MOUVEMENTS »: « ${(await recent.count()) ? (await textOf(recent)).slice(0, 500) : 'not shown'} »`);
      await rec.shot(page, 'stock-dashboard');
      await productPage(page, p.id);
      const block = page.getByTestId('block-movements');
      rec.seen(`product page, movements block: « ${(await block.count()) ? (await textOf(block)).slice(0, 500) : 'not shown'} »`);
      await rec.shot(page, 'product-page');
      expect(breakage.status).toBe(201);
      expect(loss.status).toBe(201);
    },
  );

  wfCase(
    {
      id: 'STK-030', area: 'stock', kind: 'baseline', point: 'new request 3.5 · PV-03 D11', title: 'Losses and breakage today: what the reports show (inventory variances, inventory valuation, profit & loss)',
      factors: { product: 'simple, purchase price 1 200 DA, selling price 3 000 DA', event: 'manual out « Casse » 2 and « Perte » 3, then the reports', level: 'plenty (20 → 15)', quantity: '2 + 3' },
      steps: ['Create a product: 20 in stock, purchase price 1 200 DA', 'Remove 2 units « Casse » and 3 units « Perte »', 'Open Rapports › Écarts d’inventaire (filtered on the product), Valorisation du stock, Compte de résultat', 'Write down every figure about the two removals'],
      expected: 'Baseline (no rule checked): record where a money value of the losses and breakage exists today in the reports, and whether the profit takes it into account (00-known-points §3.5, §4.6).',
      spec: 'docs/audit/2026-12-20-workflow-test/00-known-points.md §3.5 and §4.6; 03-functional-modules.md GDS-10',
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Plateau cuivre', stock: 20, minStock: 2, cost: 1200, price: 3000 });
      await adjust(request, owner, { productId: p.id, type: 'out', quantity: 2, reason: 'breakage', note: 'Tombé du rayon' });
      await adjust(request, owner, { productId: p.id, type: 'out', quantity: 3, reason: 'loss', note: 'Introuvable au comptage' });
      type Report = { kpis: { key: string; value: number | null }[]; rows: Record<string, unknown>[] };
      const variances = await api<Report>(request, owner, 'GET', `/reports/inventory_variances?period=30d&format=json&productId=${p.id}`);
      const valuation = await api<Report>(request, owner, 'GET', `/reports/inventory_valuation?format=json&q=${encodeURIComponent(p.name)}`);
      const pl = await api<Report>(request, owner, 'GET', '/reports/profit_loss?period=30d&format=json');
      rec.seen(`report « inventory variances » (API, this product): ${variances.status} — rows: ${(variances.data?.rows ?? []).map((r) => `${r.reason} qty ${r.quantity} value at cost ${r.valueAtCost} DA`).join(' ; ') || 'none'}; totals: ${(variances.data?.kpis ?? []).map((k) => `${k.key}=${k.value}`).join(', ')}`);
      rec.seen(`report « inventory valuation » (API, this product): ${valuation.status} — ${(valuation.data?.rows ?? []).map((r) => `stock ${r.stock} × ${r.costPrice} = ${r.valueAtCost} DA at cost, ${r.valueAtRetail} DA at selling price`).join(' ; ') || 'none'}`);
      rec.seen(`report « profit & loss » (API, 30 days): ${pl.status} — lines: ${(pl.data?.rows ?? []).map((r) => `${r.line}=${r.amount}`).join(', ')}`);
      const page = await userPage(browser, owner);
      for (const [key, label, query] of [
        ['inventory_variances', 'report-variances', `?productId=${p.id}`],
        ['inventory_valuation', 'report-valuation', ''],
        ['profit_loss', 'report-profit-loss', ''],
      ] as const) {
        await expect(async () => {
          await page.goto(`/fr/reports/${key}${query}`);
          await expect(page.getByTestId('report-kpis').or(page.getByTestId('report-skeleton')).first()).toBeVisible({ timeout: 30_000 });
          await expect(page.getByTestId('report-skeleton')).toHaveCount(0, { timeout: 30_000 });
        }).toPass({ timeout: 120_000 });
        if (query) await until(() => mainText(page, 400), (t) => !t.includes('Produit : 1 sélectionné'), { timeoutMs: 8_000 });
        const text = await mainText(page, 900);
        rec.seen(`screen /fr/reports/${key}${query ? ' (this product)' : ''}: « ${text} »`);
        if (query && text.includes('Produit : 1 sélectionné')) rec.note('Report « Écarts d’inventaire » opened with a product in its address: the filter reads « Produit : 1 sélectionné » instead of the product name (still so after 8 s).');
        await rec.shot(page, label, { fullPage: true });
      }
      const lossLine = (pl.data?.rows ?? []).find((r) => /loss|breakage|perte|casse|shrink/i.test(String(r.line)));
      const valued = (variances.data?.rows ?? []).reduce((n, r) => n + (Number(r.valueAtCost) || 0), 0);
      rec.seen(`a line for losses / breakage in the profit & loss: ${lossLine ? `yes (${lossLine.line})` : 'no'}; value of the two removals in the report « Écarts d’inventaire »: ${valued} DA at cost (5 units × 1 200 DA)`);
      expect(variances.status).toBe(200);
      expect(pl.status).toBe(200);
    },
  );
});
