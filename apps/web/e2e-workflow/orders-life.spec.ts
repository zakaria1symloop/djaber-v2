// Workflow test 20/12/2026 — area « orders », part B1 « Order life » + client point « row 37 » (what can be changed at
// each status). Every case combines factors (source × delivery × product × stock × automatic send × path) and checks the
// SIDE EFFECTS against docs/specs/04-business-rules.md §1 (status matrix, payment, required data), §3 (stock reserved /
// taken / given back, cash at delivery, return), §4 (totals, fee, discount) and §21 — then opens the order page a user
// sees. Set-up goes through the real API (fake couriers, fake Meta, fake AI); a few cases use the real order form.
//
// ONE shop for the whole file (`wford…`): fee grid Alger (16) = 400 DA home / 250 DA office / 200 DA return / home
// delivery free from 5 000 DA; one fake courier (Yalidine) set as default; automatic send OFF except in ORD-019…021.
// Every case creates its own products and its own client (a new phone number), so the cases do not depend on each other.
import { test, type Browser, type APIRequestContext, type Page } from '@playwright/test';
import { API, expectUrl, type Account } from '../e2e/support/m1';
import { adminHeaders, platformAdmin } from '../e2e/support/m10-help';
import { activeAgent, conversationOf, inject, messagesOf, nextSender, setupShop, type Shop } from '../e2e/support/m4-real';
import { addProduct, firstCommune, pickCombo, seedFeeGrid } from '../e2e/support/m5-order-form';
import { uniquePhone } from '../e2e/support/m5-orders';
import { seedCourier, sendOrder, type Courier } from '../e2e/support/m6';
import { expect, until, userPage, wfCase, type Recorder } from './support/kit';
import {
  actionOf,
  actionsText,
  addNote,
  api,
  banner,
  block,
  cancel,
  Checks,
  clientText,
  deliver,
  editLink,
  facts,
  getClient,
  getOrder,
  getProduct,
  giveBack,
  historyText,
  HOME_ADDRESS,
  linkText,
  logCall,
  menuItem,
  menuShort,
  mkOrder,
  mkProduct,
  move,
  movementsOf,
  movesText,
  must,
  openOrder,
  orderMoves,
  patch,
  readMenu,
  said,
  setAddress,
  shipManual,
  statusChoices,
  stockOf,
  tryOrder,
  walk,
  type DeliveryKind,
  type Line,
  type Order,
  type Product,
} from './support/orders-life';

// NOT `mode: 'serial'`: in serial mode Playwright skips every case after a failing one and retries the whole group, so one
// KO case (a product deviation that must stay red) would hide all the cases behind it. The config runs one worker, so the
// cases of this file still run one after the other, in the order written; none depends on a previous one.
test.describe.configure({ mode: 'default' });

const FEE = { home: 400, office: 250, back: 200, freeFrom: 5000 };
const SPEC = 'docs/specs/04-business-rules.md';
const GUARD_SENTENCE = "Le client n'a pas encore confirmé : confirmez d'abord la commande.";

test.describe('Orders — order life', () => {
  let shop: Shop;
  let owner: Account;
  let courier: Courier;
  let commune16: { id: number; nameFr: string };

  test.beforeAll(async ({ request }) => {
    test.setTimeout(300_000);
    shop = await setupShop(request, 'wford'); // owner + verified e-mail + 2 fake Facebook pages + 3 products
    owner = shop.owner;
    await seedFeeGrid(request, owner);
    commune16 = await firstCommune(request, owner, 16);
    courier = await seedCourier(request, owner, { provider: 'yalidine', isDefault: true });
  });

  /* ---------- small tools of this file ---------- */
  const screen = async (browser: Browser, orderId: string): Promise<Page> => {
    const page = await userPage(browser, owner);
    await openOrder(page, orderId);
    return page;
  };
  /** Writes every checked fact, then judges the case. */
  const judge = (rec: Recorder, c: Checks) => {
    rec.seen(`Checks — ${c.text()}`);
    expect(c.failed(), 'facts that differ from the expected result').toEqual([]);
  };
  /** First office (stop-desk) of the fake courier in Alger. */
  const courierOffice = async (request: APIRequestContext): Promise<{ id: string; name: string }> => {
    const r = await api<{ id: string | number; name?: string }[]>(request, owner, 'GET', '/delivery/stopdesks?provider=yalidine&wilayaId=16');
    const first = r.data?.[0];
    return { id: String(first?.id ?? '1601'), name: first?.name ?? '(name not given by the list)' };
  };
  const autoSend = (request: APIRequestContext, on: boolean) => must(request, owner, 'PATCH', '/workspace', { autoSendToCourier: on });
  const simple = (request: APIRequestContext, o: { name?: string; price?: number; stock?: number; sellOutOfStock?: boolean } = {}) => mkProduct(request, owner, { name: o.name ?? 'Parfum Oud', price: o.price ?? 2000, stock: o.stock ?? 10, sellOutOfStock: o.sellOutOfStock });

  type State = 'new' | 'confirmed' | 'preparing' | 'shipped-own' | 'shipped-courier' | 'delivered' | 'cancelled' | 'returned';
  const STATE_WORDS: Record<State, string> = {
    new: 'new',
    confirmed: 'confirmed',
    preparing: 'preparing',
    'shipped-own': 'shipped by the shop itself (own delivery, no courier)',
    'shipped-courier': 'shipped with a courier parcel',
    delivered: 'delivered',
    cancelled: 'cancelled',
    returned: 'returned',
  };
  /** A hand-made order brought to `state` through the API (fixture). */
  const orderIn = async (request: APIRequestContext, state: State, o: { items: Line[]; delivery?: DeliveryKind; amountPaid?: number }): Promise<Order> => {
    const created = await mkOrder(request, owner, { ...o, status: 'new' });
    const id = created.id;
    if (state === 'confirmed') await walk(request, owner, id, ['confirmed']);
    if (state === 'preparing') await walk(request, owner, id, ['confirmed', 'preparing']);
    if (state === 'shipped-own') await walk(request, owner, id, ['confirmed', 'shipped']);
    if (state === 'shipped-courier') {
      await walk(request, owner, id, ['confirmed']);
      await sendOrder(request, owner, id, courier.id);
      await until(
        () => getOrder(request, owner, id),
        (x) => x.status === 'shipped',
      );
    }
    if (state === 'delivered') await walk(request, owner, id, ['confirmed', 'shipped', 'delivered']);
    if (state === 'cancelled') expect((await cancel(request, owner, id)).status).toBeLessThan(300);
    if (state === 'returned') {
      await walk(request, owner, id, ['confirmed', 'shipped']);
      expect((await giveBack(request, owner, id)).status).toBeLessThan(300);
    }
    return getOrder(request, owner, id);
  };

  /* =====================================================================================================================
   * 1. Sources and creation: the real form, the import, the AI chat; stock at creation
   * ===================================================================================================================== */

  wfCase(
    {
      id: 'ORD-001', area: 'orders', kind: 'workflow', title: 'Order typed in the real form, home delivery, product in stock: saved « Nouvelle »',
      factors: { source: 'manual (order form in the browser)', delivery: 'home', product: 'simple', stock: 'in stock (10)', autoSend: 'off', path: 'created new' },
      steps: ['Open « Nouvelle commande »', 'Create the client (name + phone), add the product, quantity 2', 'Choose Alger, the commune, type the address', 'Click « Enregistrer pour plus tard » (status Nouvelle)', 'Read the order page and the stock'],
      expected: 'The order is « Nouvelle », source manual, fee 400 DA from the grid, total 4 400 DA, not paid. The stock on hand stays 10 and 2 units are reserved; no stock movement is written. The client has 1 order.',
      spec: `${SPEC} §1.6, §3 « Order created », §4`,
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request);
      const phone = uniquePhone();
      const page = await userPage(browser, owner);
      await page.goto('/fr/orders/new');
      await expect(page.getByRole('heading', { name: 'Nouvelle commande', level: 1 })).toBeVisible({ timeout: 60_000 });
      await page.locator('#client-search').fill('Samia');
      await page.getByTestId('client-create').click();
      await page.locator('#client-name').fill('Samia Haddad');
      await page.locator('#client-phone').fill(phone);
      await addProduct(page, p.name);
      await page.getByRole('button', { name: 'Augmenter la quantité' }).first().click();
      await pickCombo(page, 'wilayaId', '16 ·');
      await pickCombo(page, 'communeId', commune16.nameFr);
      await page.locator('#address').fill(HOME_ADDRESS);
      const feeTitle = await page.getByTestId('fee-title').innerText();
      await rec.shot(page, 'form-filled');
      await page.getByTestId('save-later').click();
      await expectUrl(page, /\/fr\/orders\/[0-9a-f-]{36}$/);
      const id = page.url().split('/').pop()!;
      await expect(page.getByTestId('client-block')).toBeVisible({ timeout: 30_000 });
      const o = await getOrder(request, owner, id);
      const st = await stockOf(request, owner, p.id);
      const mv = await movementsOf(request, owner, p.id);
      const cl = await getClient(request, owner, o.client.id);
      const head = await page.locator('main').first().innerText();
      rec.seen(`Form: « ${feeTitle} ». Saved order ${o.number}: ${facts(o)}; source ${o.source.source}; fee ${o.deliveryFee}; total ${o.total}.`);
      rec.seen(`Stock on hand ${st.stock}, reserved ${st.reserved}; movements: ${movesText(mv)}. ${clientText(cl)}.`);
      await rec.shot(page, 'order-page');
      const c = new Checks()
        .eq('status', o.status, 'new')
        .eq('source', o.source.source, 'manual')
        .eq('delivery fee', o.deliveryFee, FEE.home)
        .eq('total', o.total, 2 * 2000 + FEE.home)
        .eq('payment status', o.paymentStatus, 'unpaid')
        .eq('stock on hand', st.stock, 10)
        .eq('reserved', st.reserved, 2)
        .eq('stock movements of the order', orderMoves(mv).length, 0)
        .eq('orders of the client', cl.metrics.orders, 1)
        .has('page: status pill', head, 'NOUVELLE')
        .has('page: main button', head, 'Appeler & confirmer');
      judge(rec, c);
    },
  );

  wfCase(
    {
      id: 'ORD-002', area: 'orders', kind: 'workflow', title: 'Order typed in the real form, office (stop-desk), product with variants: saved directly « Confirmée »',
      factors: { source: 'manual (order form in the browser)', delivery: 'office (stop-desk)', product: 'with variants', stock: 'in stock (variant 4)', autoSend: 'off', path: 'created confirmed' },
      steps: ['Open « Nouvelle commande »', 'Create the client, add the product and choose the variant « Noir · M »', 'Choose Alger, the commune, « Bureau »', 'Choose the status « Confirmée » and save', 'Read the order page, the stock of the variant and the movements'],
      expected: 'The order is « Confirmée » at once, fee 250 DA (office price), total 3 250 DA. The unit leaves the stock of the variant (4 → 3; product 10 → 9) with one movement « Commande confirmée »; nothing stays reserved.',
      spec: `${SPEC} §1.2 (manual create may be confirmed), §3 « Created directly confirmed », §4`,
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Robe kabyle', price: 3000, variants: [{ name: 'Noir · M', stock: 4 }, { name: 'Blanc · S', stock: 6 }] });
      const noir = p.variants.find((v) => v.name === 'Noir · M')!;
      const page = await userPage(browser, owner);
      await page.goto('/fr/orders/new');
      await expect(page.getByRole('heading', { name: 'Nouvelle commande', level: 1 })).toBeVisible({ timeout: 60_000 });
      await page.locator('#client-search').fill('Nadia');
      await page.getByTestId('client-create').click();
      await page.locator('#client-name').fill('Nadia Ferhat');
      await page.locator('#client-phone').fill(uniquePhone());
      await addProduct(page, p.name);
      await page.locator('#line-0-variant').selectOption({ label: 'Noir · M (stock 4)' });
      await pickCombo(page, 'wilayaId', '16 ·');
      await pickCombo(page, 'communeId', commune16.nameFr);
      await page.getByRole('radio', { name: 'Bureau' }).click();
      await page.getByRole('radio', { name: /Confirmée/ }).click();
      const feeTitle = await page.getByTestId('fee-title').innerText();
      await rec.shot(page, 'form-filled');
      await page.getByTestId('form-save').click();
      await expectUrl(page, /\/fr\/orders\/[0-9a-f-]{36}$/);
      const id = page.url().split('/').pop()!;
      await expect(page.getByTestId('client-block')).toBeVisible({ timeout: 30_000 });
      const o = await getOrder(request, owner, id);
      const v = await stockOf(request, owner, p.id, noir.id);
      const all = await getProduct(request, owner, p.id);
      const mv = await movementsOf(request, owner, p.id);
      const text = await page.locator('main').first().innerText();
      rec.seen(`Form: « ${feeTitle} ». Saved order ${o.number}: ${facts(o)}; fee ${o.deliveryFee}; total ${o.total}; office=${o.address?.isStopdesk}.`);
      rec.seen(`Variant « Noir · M » stock ${v.stock}; product stock ${all.stock}, reserved ${all.stockDetail.reserved}; movements: ${movesText(mv)}.`);
      await rec.shot(page, 'order-page');
      const moves = orderMoves(mv);
      const c = new Checks()
        .eq('status', o.status, 'confirmed')
        .eq('office delivery', o.address?.isStopdesk, true)
        .eq('delivery fee', o.deliveryFee, FEE.office)
        .eq('total', o.total, 3000 + FEE.office)
        .eq('stock of the variant', v.stock, 3)
        .eq('stock of the product (sum of variants)', all.stock, 9)
        .eq('reserved', all.stockDetail.reserved, 0)
        .eq('movements of the order', moves.map((m) => `${m.type} ${m.quantity} ${m.reason} ${m.variant?.name ?? ''}`), ['out -1 order_created Noir · M'])
        .has('page: status pill', text, 'CONFIRMÉE')
        .has('page: office', text, 'BUREAU');
      judge(rec, c);
    },
  );

  wfCase(
    {
      id: 'ORD-003', area: 'orders', kind: 'workflow', title: 'Order form, product at stock 0 with « vendre en rupture » OFF: the order is refused',
      factors: { source: 'manual (order form in the browser)', delivery: 'home', product: 'simple', stock: '0, « vendre en rupture » off', autoSend: 'off', path: 'creation refused' },
      steps: ['Create a product with 0 in stock (option off)', 'Open « Nouvelle commande », fill the client, add this product, the address', 'Save', 'Read what the form says; ask the API the same thing'],
      expected: 'The order is refused with « Stock insuffisant … (0) » (422 ORDER_INSUFFICIENT_STOCK); the form stays open with what was typed; no order is created; the stock stays 0 with nothing reserved.',
      spec: `${SPEC} §3 « Order created » (available = stock − what the other new orders hold, else 422 ORDER_INSUFFICIENT_STOCK)`,
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request, { name: 'Sac cuir', stock: 0 });
      const phone = uniquePhone();
      const page = await userPage(browser, owner);
      await page.goto('/fr/orders/new');
      await expect(page.getByRole('heading', { name: 'Nouvelle commande', level: 1 })).toBeVisible({ timeout: 60_000 });
      await page.locator('#client-search').fill('Lynda');
      await page.getByTestId('client-create').click();
      await page.locator('#client-name').fill('Lynda Mansouri');
      await page.locator('#client-phone').fill(phone);
      await page.locator('#product-search').fill(p.name);
      const option = page.getByTestId('product-results').getByRole('option', { name: new RegExp(p.name) }).first();
      const offered = await option.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true, () => false);
      const optionText = offered ? (await option.innerText()).replace(/\s+/g, ' ') : '(product not offered by the search)';
      if (offered) await option.click();
      else await page.locator('#product-search').fill('');
      await expect(page.getByTestId('product-results')).toBeHidden();
      await pickCombo(page, 'wilayaId', '16 ·');
      await pickCombo(page, 'communeId', commune16.nameFr);
      await page.locator('#address').fill(HOME_ADDRESS);
      const linesBefore = offered ? (await page.getByTestId('order-lines').innerText({ timeout: 5000 }).catch(() => '')).replace(/\s+/g, ' ') : '';
      await page.getByTestId('save-later').click();
      await page.waitForTimeout(2500);
      const url = page.url();
      const itemsText = (await page.locator('[data-section="items"]').innerText({ timeout: 5000 }).catch(() => '')).replace(/\s+/g, ' ');
      await rec.shot(page, 'form-refused');
      const viaApi = await tryOrder(request, owner, { items: [{ productId: p.id, quantity: 1 }], phone: uniquePhone() });
      const st = await stockOf(request, owner, p.id);
      const created = await must<{ id: string }[]>(request, owner, 'GET', `/orders?q=${phone}&pageSize=25`);
      rec.seen(`Form: product in the search = « ${optionText} »; line before saving = « ${linesBefore.slice(0, 200)} »; after « Enregistrer » the address is ${url.replace(/^.*\/fr/, '/fr')} and the items section says « ${itemsText.slice(0, 300)} ».`);
      rec.seen(`API: ${said(viaApi)} params ${JSON.stringify(viaApi.error?.params ?? {})}. Orders found for the phone typed in the form: ${created.length}. Stock ${st.stock}, reserved ${st.reserved}.`);
      const c = new Checks()
        .ok('form: still on « Nouvelle commande »', /\/orders\/new/.test(url), url)
        .has('form: says the stock is insufficient', itemsText, /Stock insuffisant/)
        .eq('orders created from the form', created.length, 0)
        .eq('API answer', `${viaApi.status} ${viaApi.error?.code}`, '422 ORDER_INSUFFICIENT_STOCK')
        .eq('API: available', viaApi.error?.params?.available, 0)
        .eq('stock on hand', st.stock, 0)
        .eq('reserved', st.reserved, 0);
      judge(rec, c);
    },
  );

  wfCase(
    {
      id: 'ORD-004', area: 'orders', kind: 'workflow', title: 'Product at stock 0 with « vendre en rupture » ON: the order is taken and confirmed, the stock goes below zero',
      factors: { source: 'manual (API)', delivery: 'home', product: 'simple', stock: '0, « vendre en rupture » on', autoSend: 'off', path: 'new → confirmed' },
      steps: ['Create a product with 0 in stock and the option « Accepter les commandes en rupture de stock » on', 'Create an order of 2 units by hand', 'Confirm it', 'Open the order page'],
      expected: 'The order is accepted at stock 0 and nothing is held while it is « Nouvelle » (reserved 0, no movement). On confirmation the 2 units leave the stock, which goes to −2, with one movement « Commande confirmée »; no « Stock insuffisant ».',
      spec: `${SPEC} §3 « Accepter les commandes en rupture de stock »`,
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request, { name: 'Montre dorée', stock: 0, sellOutOfStock: true });
      const made = await tryOrder(request, owner, { items: [{ productId: p.id, quantity: 2 }] });
      rec.seen(`Creation at stock 0: ${said(made)}.`);
      expect(made.status, `creation refused: ${said(made)}`).toBeLessThan(300);
      const atNew = await stockOf(request, owner, p.id);
      const mvNew = await movementsOf(request, owner, p.id);
      const conf = await move(request, owner, made.data.id, 'confirmed');
      const o = await getOrder(request, owner, made.data.id);
      const after = await stockOf(request, owner, p.id);
      const mv = await movementsOf(request, owner, p.id);
      rec.seen(`While new: stock ${atNew.stock}, reserved ${atNew.reserved}, movements ${movesText(mvNew)}. Confirm: ${said(conf)} → ${facts(o)}. After: stock ${after.stock}, reserved ${after.reserved}, movements ${movesText(mv)}. Line warning: ${o.items[0]?.stockWarning}.`);
      const page = await screen(browser, o.id);
      const items = await block(page, 'items-block');
      rec.seen(`Order page, ARTICLES: « ${items.slice(0, 260)} ».`);
      await rec.shot(page, 'order-page');
      const c = new Checks()
        .eq('while new: stock on hand', atNew.stock, 0)
        .eq('while new: reserved', atNew.reserved, 0)
        .eq('while new: movements', orderMoves(mvNew).length, 0)
        .eq('confirmation', conf.status < 300 ? 'accepted' : said(conf), 'accepted')
        .eq('status', o.status, 'confirmed')
        .eq('stock after confirmation', after.stock, -2)
        .eq('movements', orderMoves(mv).map((m) => `${m.type} ${m.quantity} ${m.reason}`), ['out -2 order_created'])
        .has('page: status pill', await page.locator('main').first().innerText(), 'CONFIRMÉE');
      judge(rec, c);
    },
  );

  wfCase(
    {
      id: 'ORD-005', area: 'orders', kind: 'workflow', title: 'Stock fully reserved by another open order: the second order is refused, then accepted once the first is cancelled',
      factors: { source: 'manual (API)', delivery: 'home', product: 'simple', stock: '2, fully reserved by another « Nouvelle » order', autoSend: 'off', path: 'creation refused → first order cancelled → created' },
      steps: ['Create a product with 2 in stock', 'Order A takes the 2 units and stays « Nouvelle »', 'Try order B for 1 unit', 'Cancel order A', 'Try order B again', 'Open order B'],
      expected: 'While A is open the stock on hand is 2 with 2 reserved, and B is refused: « Stock insuffisant … (0) » (422, 2 in stock, 2 reserved, 0 free). Cancelling A (still new) only releases the reservation: no stock movement. B is then accepted and reserves 1.',
      spec: `${SPEC} §3 « Order created », « Order → cancelled » (a new order only releases its reservation)`,
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request, { name: 'Coffret thé', stock: 2 });
      const a = await mkOrder(request, owner, { items: [{ productId: p.id, quantity: 2 }], name: 'Client A Premier' });
      const held = await stockOf(request, owner, p.id);
      const refused = await tryOrder(request, owner, { items: [{ productId: p.id, quantity: 1 }], name: 'Client B Second' });
      const cancelled = await cancel(request, owner, a.id);
      const freed = await stockOf(request, owner, p.id);
      const mvAfterCancel = await movementsOf(request, owner, p.id);
      const b = await tryOrder(request, owner, { items: [{ productId: p.id, quantity: 1 }], name: 'Client B Second' });
      const end = await stockOf(request, owner, p.id);
      rec.seen(`A open: stock ${held.stock}, reserved ${held.reserved}. B refused: ${said(refused)} details ${JSON.stringify(refused.error?.details ?? {})}.`);
      rec.seen(`A cancelled: ${said(cancelled)} → stock ${freed.stock}, reserved ${freed.reserved}, movements ${movesText(mvAfterCancel)}. B again: ${said(b)} → stock ${end.stock}, reserved ${end.reserved}.`);
      const c = new Checks()
        .eq('A open: stock on hand', held.stock, 2)
        .eq('A open: reserved', held.reserved, 2)
        .eq('B while A is open', `${refused.status} ${refused.error?.code}`, '422 ORDER_INSUFFICIENT_STOCK')
        .eq('B refused: available', refused.error?.params?.available, 0)
        .eq('B refused: figures (in stock / reserved / free)', [refused.error?.details?.physical, refused.error?.details?.reserved, refused.error?.details?.free], [2, 2, 0])
        .eq('A cancelled: reserved', freed.reserved, 0)
        .eq('A cancelled: stock on hand', freed.stock, 2)
        .eq('A cancelled: movements', orderMoves(mvAfterCancel).length, 0)
        .eq('B after the cancellation', b.status < 300 ? 'accepted' : said(b), 'accepted')
        .eq('end: reserved', end.reserved, 1);
      if (b.status < 300) {
        const page = await screen(browser, b.data.id);
        rec.seen(`Order B page, ARTICLES: « ${(await block(page, 'items-block')).slice(0, 220)} ».`);
        await rec.shot(page, 'order-b');
      }
      judge(rec, c);
    },
  );

  /** The orders import screen: file → (mapping) → preview → « Importer ». Returns what the preview said. */
  const importFile = async (page: Page, csv: string): Promise<string> => {
    await expect(async () => {
      await page.goto('/fr/orders/import');
      await expect(page.getByTestId('order-import-dropzone')).toBeVisible({ timeout: 30_000 });
    }).toPass({ timeout: 120_000 });
    await page.getByTestId('order-import-file').setInputFiles({ name: 'commandes.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
    await expect(page.getByTestId('order-import-tiles').or(page.getByTestId('order-import-mapping'))).toBeVisible({ timeout: 90_000 });
    if (await page.getByTestId('order-import-mapping').isVisible()) await page.getByTestId('order-import-mapping-save').click();
    await expect(page.getByTestId('order-import-tiles')).toBeVisible({ timeout: 90_000 });
    const rowsText = async () => (await page.getByTestId('order-import-rows').innerText({ timeout: 5000 }).catch(() => '')).replace(/\s+/g, ' ');
    if (await page.getByTestId('order-import-commit').isDisabled()) throw new Error(`the import preview has no valid row (test file refused): « ${await rowsText()} »`);
    const valid = page.getByRole('radio', { name: /^Valides/ });
    if (await valid.count()) await valid.click();
    const preview = await rowsText();
    await page.getByTestId('order-import-commit').click();
    await expect(page.getByTestId('order-import-done')).toBeVisible({ timeout: 120_000 });
    return preview;
  };
  const importedOrder = async (request: APIRequestContext, phone: string): Promise<Order | null> => {
    const list = await must<{ id: string; client: { phone: string | null } }[]>(request, owner, 'GET', '/orders?source=import&pageSize=100');
    const row = list.find((x) => x.client.phone === phone);
    return row ? getOrder(request, owner, row.id) : null;
  };

  wfCase(
    {
      id: 'ORD-006', area: 'orders', kind: 'workflow', title: 'Imported order (CSV), home delivery, product in stock: created « Nouvelle », then confirmed',
      factors: { source: 'import (CSV file)', delivery: 'home', product: 'simple', stock: 'in stock (10)', autoSend: 'off', path: 'new → confirmed' },
      steps: ['Import a CSV file with one row: client, phone, wilaya 16, commune, address, « SKU×2 »', 'Open the imported order', 'Confirm it', 'Read the stock and the movements'],
      expected: 'The row becomes one order, source « import », status « Nouvelle », fee 400 DA; the 2 units are reserved with no movement. After the confirmation the 2 units leave the stock (10 → 8) with one movement « Commande confirmée ».',
      spec: `${SPEC} §21 « Import orders », §3`,
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request, { name: 'Foulard brodé' });
      const phone = uniquePhone();
      const page = await userPage(browser, owner);
      const preview = await importFile(page, ['clientName,phone,wilaya,commune,address,items,note', `Karima Ziani,${phone},16,${commune16.nameFr},Cité 200 logements Bab Ezzouar,${p.sku}×2,`].join('\n'));
      await rec.shot(page, 'import-done');
      const o = await importedOrder(request, phone);
      rec.seen(`Import preview: « ${preview.slice(0, 200)} ». Order found for the phone: ${o ? `${o.number} ${facts(o)} source ${o.source.source} fee ${o.deliveryFee} total ${o.total}` : 'none'}.`);
      expect(o, 'the imported order').not.toBeNull();
      const atNew = await stockOf(request, owner, p.id);
      const mvNew = await movementsOf(request, owner, p.id);
      const conf = await move(request, owner, o!.id, 'confirmed');
      const after = await stockOf(request, owner, p.id);
      const mv = await movementsOf(request, owner, p.id);
      const o2 = await getOrder(request, owner, o!.id);
      rec.seen(`While new: stock ${atNew.stock}, reserved ${atNew.reserved}, movements ${movesText(mvNew)}. Confirm: ${said(conf)} → ${facts(o2)}; stock ${after.stock}, reserved ${after.reserved}, movements ${movesText(mv)}.`);
      await openOrder(page, o!.id);
      const text = await page.locator('main').first().innerText();
      await rec.shot(page, 'order-page');
      const c = new Checks()
        .eq('source', o!.source.source, 'import')
        .eq('status after the import', o!.status, 'new')
        .eq('delivery fee', o!.deliveryFee, FEE.home)
        .eq('total', o!.total, 4000 + FEE.home)
        .eq('while new: stock on hand', atNew.stock, 10)
        .eq('while new: reserved', atNew.reserved, 2)
        .eq('while new: movements', orderMoves(mvNew).length, 0)
        .eq('status after confirming', o2.status, 'confirmed')
        .eq('stock after confirming', after.stock, 8)
        .eq('movements', orderMoves(mv).map((m) => `${m.type} ${m.quantity} ${m.reason}`), ['out -2 order_created'])
        .has('page: source pill', text, 'IMPORT')
        .has('page: status pill', text, 'CONFIRMÉE');
      judge(rec, c);
    },
  );

  wfCase(
    {
      id: 'ORD-007', area: 'orders', kind: 'workflow', title: 'Imported order of a service only, no address: an order without delivery, confirmed then « terminée »',
      factors: { source: 'import (CSV file)', delivery: 'none (a service)', product: 'service (stock not tracked)', stock: 'not tracked', autoSend: 'off', path: 'new → confirmed → delivered (« terminée »)' },
      steps: ['Import a CSV row with a service and no wilaya, commune or address', 'Open the imported order', 'Confirm it', 'Mark it done (delivered)', 'Read the order page'],
      expected: 'The row is imported as an order without delivery: no address, fee 0, total = the price of the service. It is confirmed without an address. No « Préparer », no courier send, no manual shipping: the next step reads « Marquer terminée (service rendu) ». Once done it is « Livrée » and paid in full (cash at delivery rule); no stock moves.',
      spec: `${SPEC} §3 « Order not delivered », §21 « Import orders » (a row of services only needs no address)`,
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Retouche couture', price: 1500, service: true });
      const phone = uniquePhone();
      const page = await userPage(browser, owner);
      const preview = await importFile(page, ['clientName,phone,wilaya,commune,address,items,note', `Meriem Saadi,${phone},,,,${p.sku}×1,`].join('\n'));
      await rec.shot(page, 'import-done');
      const o = await importedOrder(request, phone);
      rec.seen(`Import preview: « ${preview.slice(0, 200)} ». Order found: ${o ? `${o.number} ${facts(o)} noDelivery=${o.noDelivery} fee ${o.deliveryFee} total ${o.total} address=${JSON.stringify(o.address)}` : 'none'}.`);
      expect(o, 'the imported order').not.toBeNull();
      const conf = await move(request, owner, o!.id, 'confirmed');
      const o2 = await getOrder(request, owner, o!.id);
      await openOrder(page, o!.id);
      const menu = await readMenu(page);
      rec.seen(`Confirm without address: ${said(conf)} → ${facts(o2)}. Actions: ${actionsText(o2, ['prepare', 'send_courier', 'ship_manual', 'deliver', 'edit_address'])}. Menu on the page: ${menuShort(menu)}.`);
      await rec.shot(page, 'order-confirmed');
      const done = await deliver(request, owner, o!.id);
      const o3 = await getOrder(request, owner, o!.id);
      const mv = await movementsOf(request, owner, p.id);
      await openOrder(page, o!.id);
      const text = await page.locator('main').first().innerText();
      rec.seen(`Done: ${said(done)} → ${facts(o3)}; payments ${JSON.stringify(o3.payments.map((x) => x.amount))}; stock movements of the service: ${movesText(mv)}.`);
      await rec.shot(page, 'order-done');
      const c = new Checks()
        .eq('source', o!.source.source, 'import')
        .eq('order without delivery', o!.noDelivery, true)
        .eq('delivery fee', o!.deliveryFee, 0)
        .eq('total', o!.total, 1500)
        .eq('confirmation without address', conf.status < 300 ? 'accepted' : said(conf), 'accepted')
        .eq('« Préparer »', actionOf(o2, 'prepare'), 'not offered')
        .eq('« Envoyer au transporteur »', actionOf(o2, 'send_courier'), 'not offered')
        .eq('« Marquer expédiée »', actionOf(o2, 'ship_manual'), 'not offered')
        .eq('page: next step', menuItem(menu, 'deliver')?.label, 'Marquer terminée (service rendu)')
        .eq('status once done', o3.status, 'delivered')
        .eq('payment once done', `${o3.paymentStatus} ${o3.amountPaid}`, 'paid 1500')
        .eq('stock movements', mv.length, 0)
        .has('page: status pill', text, 'LIVRÉE');
      judge(rec, c);
    },
  );

  wfCase(
    {
      id: 'ORD-008', area: 'orders', kind: 'workflow', title: 'Order taken by the AI in a Messenger chat (fake page): created « Nouvelle », stock reserved, then confirmed by the shop',
      factors: { source: 'AI chat (fake Facebook page, fake AI)', delivery: 'home (as the AI collected it)', product: 'simple (« Robe satin »)', stock: 'in stock (7)', autoSend: 'off', path: 'new → confirmed' },
      steps: ['A platform admin approves the product « Robe satin » (on this platform the AI only shows approved products)', 'Activate an agent on the fake page', 'The customer writes « je veux la robe satin », then name + phone + wilaya, then « je confirme » (and « oui je confirme » once more if the AI asks)', 'Wait for the order created by the AI', 'Open it; complete the address if needed and confirm', 'Read the stock'],
      expected: 'The AI creates one order, source « IA », status « Nouvelle » (the AI never confirms), linked to the conversation; 1 unit is reserved and no movement is written. After the shop confirms, the unit leaves the stock (7 → 6).',
      spec: `${SPEC} §1.2 (AI creates new only), §21 (source ai), §3`,
    },
    async ({ browser, request, rec }) => {
      test.setTimeout(300_000);
      const robe = shop.products.find((x) => x.name === 'Robe satin')!;
      // every product of this platform waits for a moderator before the AI may show it: « Robe satin » (and only it) is
      // approved through the real admin route, by a platform admin created for this file
      const admin = await platformAdmin(request, 'super_admin', 'wford');
      type Item = { id: string; product: { id: string; name: string } | null };
      const waiting = ((await (await request.get(`${API}/admin/moderation/items?pageSize=100&status=pending&workspaceId=${owner.workspaceId}`, { headers: adminHeaders(admin) })).json()) as { data?: Item[] }).data ?? [];
      const mine = waiting.filter((it) => it.product?.id === robe.id);
      for (const it of mine) {
        const res = await request.post(`${API}/admin/moderation/items/${it.id}/approve`, { headers: adminHeaders(admin), data: {} });
        expect(res.ok(), `approve « Robe satin » → ${res.status()}`).toBe(true);
      }
      rec.seen(`Products of the shop waiting for moderation: ${waiting.length}; « Robe satin » approved by the platform admin: ${mine.length ? 'yes' : 'it was not waiting'}.`);
      await activeAgent(request, owner, { name: `Vendeur ${Date.now().toString(36)}`, channelId: shop.facebook.id });
      const sender = nextSender();
      const phone = uniquePhone();
      const spoken = `${phone.slice(0, 4)} ${phone.slice(4, 6)} ${phone.slice(6, 8)} ${phone.slice(8)}`;
      const aiCount = async (conversationId: string) => (await messagesOf(request, owner, conversationId)).filter((m) => m.author === 'ai' && !!m.text); // sentences of the AI (product cards left out)
      await inject(request, owner, { channelId: shop.facebook.id, sender, text: 'Bonjour, je veux la robe satin' });
      const conversation = await conversationOf(request, owner, sender, 60_000);
      await until(() => aiCount(conversation.id), (l) => l.length >= 1, { timeoutMs: 90_000 });
      await inject(request, owner, { channelId: shop.facebook.id, sender, text: `Amina Belkacem, ${spoken}, wilaya Alger` });
      await until(() => aiCount(conversation.id), (l) => l.length >= 2, { timeoutMs: 90_000 });
      await inject(request, owner, { channelId: shop.facebook.id, sender, text: 'je confirme' });
      type Row = { id: string; conversationId: string | null };
      const ordersOfChat = async () => (await must<Row[]>(request, owner, 'GET', '/orders?source=ai&pageSize=50')).filter((x) => x.conversationId === conversation.id);
      await until(() => aiCount(conversation.id), (l) => l.length >= 3, { timeoutMs: 60_000 });
      let rows = await until(ordersOfChat, (l) => l.length > 0, { timeoutMs: 15_000, everyMs: 1500 });
      if (rows.length === 0) {
        // the server shows its recap first and waits for the customer's yes: the customer says yes once more
        await inject(request, owner, { channelId: shop.facebook.id, sender, text: 'oui je confirme' });
        await until(() => aiCount(conversation.id), (l) => l.length >= 4, { timeoutMs: 60_000 });
        rows = await until(ordersOfChat, (l) => l.length > 0, { timeoutMs: 20_000, everyMs: 1500 });
      }
      const said2 = (await aiCount(conversation.id)).map((m) => (m.text ?? `[${m.type}]`).replace(/\s+/g, ' ').slice(0, 160));
      rec.seen(`AI replies in the chat: ${said2.map((s, i) => `(${i + 1}) « ${s} »`).join(' ')}`);
      if (rows.length === 0) {
        rec.blocked(
          `No order can be created by the AI on the local servers: their AI model is the fake keyword brain. With « Robe satin » approved, after « je confirme » and « oui je confirme » its last answer was « ${said2[said2.length - 1] ?? 'nothing'} » and no order of source « IA » appeared for the conversation. The server lets the AI create an order only after its own recap was confirmed by the customer, and the fake brain does not get through that recap over HTTP; AI-created orders are only reachable by the scripted integration tests of apps/api/test/m5.`,
        );
        return;
      }
      const o = await getOrder(request, owner, rows[0]!.id);
      const atNew = await stockOf(request, owner, robe.id);
      const mvNew = await movementsOf(request, owner, robe.id);
      rec.seen(`Order ${o.number}: ${facts(o)}; source ${o.source.source}; items ${o.items.map((i) => `${i.productName}×${i.quantity}`).join(', ')}; address ${JSON.stringify(o.address)}; fee ${o.deliveryFee}; total ${o.total}. Stock ${atNew.stock}, reserved ${atNew.reserved}, movements ${movesText(mvNew)}.`);
      const page = await screen(browser, o.id);
      const text = await page.locator('main').first().innerText();
      await rec.shot(page, 'order-new');
      let conf = await move(request, owner, o.id, 'confirmed');
      let note = `first try ${said(conf)}`;
      if (conf.status >= 300) {
        const ad = await setAddress(request, owner, o.id, 'home');
        conf = await move(request, owner, o.id, 'confirmed');
        note += `; address completed (${said(ad)}); second try ${said(conf)}`;
      }
      const o2 = await getOrder(request, owner, o.id);
      const after = await stockOf(request, owner, robe.id);
      rec.seen(`Confirmation by the shop: ${note} → ${facts(o2)}; stock ${after.stock}, movements ${movesText(await movementsOf(request, owner, robe.id))}.`);
      await openOrder(page, o.id);
      await rec.shot(page, 'order-confirmed');
      const c = new Checks()
        .eq('orders created for the conversation', rows.length, 1)
        .eq('source', o.source.source, 'ai')
        .eq('status', o.status, 'new')
        .eq('linked to the conversation', o.conversationId, conversation.id)
        .eq('while new: stock on hand', atNew.stock, 7)
        .eq('while new: reserved', atNew.reserved, o.items.reduce((n, i) => n + i.quantity, 0))
        .eq('while new: movements', orderMoves(mvNew).length, 0)
        .has('page: source pill', text, 'IA')
        .eq('status after the shop confirms', o2.status, 'confirmed')
        .eq('stock after confirming', after.stock, 7 - o.items.reduce((n, i) => n + i.quantity, 0));
      judge(rec, c);
    },
  );

  wfCase(
    {
      id: 'ORD-009', area: 'orders', kind: 'question', title: 'A service typed by hand with NO delivery: what the shop can do with it today',
      factors: { source: 'manual (API)', delivery: 'none (a service)', product: 'service (stock not tracked)', stock: 'not tracked', autoSend: 'off', path: 'new → confirmed ? → delivered ?' },
      steps: ['Create a service (stock not tracked)', 'Create an order by hand with this service and no delivery block', 'Try to confirm it', 'Try to mark it delivered', 'Read the order page and its Actions menu'],
      expected: 'Nothing asserted: the specs describe the order « without delivery » only for an AI order or an imported row made of services (ORD-007). This case records what a hand-made service order without address does today.',
      spec: `${SPEC} §3 « Order not delivered » (AI / import), §1.6 (confirm needs an address)`,
    },
    async ({ browser, request, rec }) => {
      const p = await mkProduct(request, owner, { name: 'Séance maquillage', price: 2500, service: true });
      const made = await tryOrder(request, owner, { items: [{ productId: p.id, quantity: 1 }], delivery: 'none' });
      rec.seen(`Creation without delivery: ${said(made)}${made.status < 300 ? ` → ${facts(made.data)} noDelivery=${made.data.noDelivery} fee ${made.data.deliveryFee} total ${made.data.total}` : ''}.`);
      if (made.status >= 300) return;
      const id = made.data.id;
      const conf = await move(request, owner, id, 'confirmed');
      const o1 = await getOrder(request, owner, id);
      const page = await screen(browser, id);
      const menu = await readMenu(page);
      rec.seen(`Confirm: ${said(conf)} → status ${o1.status}. Actions: ${actionsText(o1, ['confirm', 'prepare', 'ship_manual', 'deliver', 'edit_address'])}. Menu on the page: ${menuShort(menu)}.`);
      await rec.shot(page, 'order-new');
      const done = await move(request, owner, id, 'delivered');
      const o2 = await getOrder(request, owner, id);
      rec.seen(`Mark delivered straight from « ${o1.status} »: ${said(done)} → ${facts(o2)}.`);
      await openOrder(page, id);
      await rec.shot(page, 'order-end');
      rec.note('A service order typed by hand never gets the « sans livraison » flag (only AI orders and imported rows do): to confirm it the shop must type an address, or jump straight to « Livrée ».');
    },
  );

  wfCase(
    {
      id: 'ORD-010', area: 'orders', kind: 'question', title: 'Two products linked as a pack, ordered together by hand: is the pack amount taken off?',
      factors: { source: 'manual (API)', delivery: 'home', product: 'pack (two products linked by a « pack » rule, 500 DA off)', stock: 'in stock', autoSend: 'off', path: 'created new' },
      steps: ['Create two products (3 000 DA and 1 500 DA)', 'Link them as a pack with 500 DA off (Recommandations, type « pack »)', 'Create an order by hand with one of each', 'Read the discount and the total on the order page'],
      expected: 'Nothing asserted. What a pack is today: a recommendation rule of type « pack » between two products with an amount off; the AI offers it at the order recap in a chat. This case records whether an order typed by hand with both products gets the amount off.',
      spec: 'docs/specs/03-functional-modules.md REC-01 (pack), 13/12 « Packs at the order recap »',
    },
    async ({ browser, request, rec }) => {
      const a = await simple(request, { name: 'Parfum Musc', price: 3000 });
      const b = await simple(request, { name: 'Coffret cadeau', price: 1500 });
      const rule = await api(request, owner, 'POST', '/recommendations', { productId: a.id, recommendedId: b.id, type: 'bundle', discount: 500 });
      const made = await tryOrder(request, owner, { items: [{ productId: a.id, quantity: 1 }, { productId: b.id, quantity: 1 }] });
      rec.seen(`Pack rule: ${said(rule)}. Order with both products: ${said(made)}${made.status < 300 ? ` → subtotal ${made.data.subtotal}, discount ${made.data.discount}, fee ${made.data.deliveryFee}, total ${made.data.total}` : ''}.`);
      if (made.status >= 300) return;
      const page = await screen(browser, made.data.id);
      rec.seen(`Order page, ARTICLES: « ${(await block(page, 'items-block')).slice(0, 400)} ».`);
      await rec.shot(page, 'order-page');
      rec.note(made.data.discount === 500 ? 'The pack amount (500 DA) is taken off an order typed by hand.' : `On an order typed by hand the two products of a pack are two ordinary lines: the pack amount is not taken off (discount ${made.data.discount} DA); the member types the discount himself. The pack price only comes through the AI recap.`);
    },
  );

  /* =====================================================================================================================
   * 2. The whole life: new → confirmed → preparing → shipped (own delivery) → delivered, per product / delivery / stock
   * ===================================================================================================================== */

  type LifeCombo = { id: string; delivery: 'home' | 'office'; product: 'simple' | 'variants' | 'service' | 'pack'; stock: 'in stock' | '0 + rupture on'; qty: number };
  const LIFE: LifeCombo[] = [
    { id: 'ORD-011', delivery: 'home', product: 'simple', stock: 'in stock', qty: 2 },
    { id: 'ORD-012', delivery: 'office', product: 'variants', stock: 'in stock', qty: 1 },
    { id: 'ORD-013', delivery: 'home', product: 'service', stock: 'in stock', qty: 1 },
    { id: 'ORD-014', delivery: 'home', product: 'pack', stock: 'in stock', qty: 1 },
    { id: 'ORD-015', delivery: 'office', product: 'simple', stock: '0 + rupture on', qty: 1 },
  ];
  const PRODUCT_WORDS = { simple: 'simple', variants: 'with variants', service: 'service (stock not tracked)', pack: 'two products linked as a pack (a « pack » rule, 500 DA off — see ORD-010 for what a pack is today)' };

  for (const combo of LIFE) {
    const tracked = combo.product !== 'service';
    const start = combo.stock === 'in stock' ? 10 : 0;
    wfCase(
      {
        id: combo.id, area: 'orders', kind: 'workflow',
        title: `Whole life, ${combo.delivery} delivery, product ${combo.product}, ${combo.stock === 'in stock' ? 'in stock' : 'stock 0 sold « en rupture »'}: new → confirmed → preparing → shipped → delivered`,
        factors: { source: 'manual (API)', delivery: combo.delivery === 'home' ? 'home' : 'office (stop-desk)', product: PRODUCT_WORDS[combo.product], stock: tracked ? (combo.stock === 'in stock' ? 'in stock (10)' : '0, « vendre en rupture » on') : 'not tracked', autoSend: 'off', path: 'new → confirmed → preparing → shipped (own delivery) → delivered' },
        steps: ['Create the product(s)', `Create the order by hand (${combo.qty} unit${combo.qty > 1 ? 's' : ''} per product), ${combo.delivery} delivery`, 'Confirm, prepare, mark shipped (own delivery), mark delivered — one step at a time', 'After each step read the stock, the movements, the payment and the history', 'Open the order page'],
        expected: tracked
          ? `New: fee ${FEE[combo.delivery]} DA, not paid, stock on hand unchanged, ${combo.stock === 'in stock' ? 'the units reserved' : 'nothing reserved (sold « en rupture »)'}, no movement. Confirmed: the units leave the stock with ONE movement « Commande confirmée » per product, nothing reserved; the history says who confirmed. Preparing and shipped: no other stock movement; shipped = a parcel « Livraison propre ». Delivered: the total is collected (paid, one cash-at-delivery line), the client counts 1 delivered order worth the total; the page is read-only.`
          : `New: fee ${FEE[combo.delivery]} DA, not paid. A service never touches the stock: no reservation and no movement at any step. Shipped = a parcel « Livraison propre ». Delivered: the total is collected (paid, one cash-at-delivery line), the client counts 1 delivered order worth the total; the page is read-only.`,
        spec: `${SPEC} §1.2, §1.4 (COD rule), §3, §4`,
      },
      async ({ browser, request, rec }) => {
        // products of the combination
        const made: { p: Product; variantId?: string }[] = [];
        if (combo.product === 'simple') made.push({ p: await simple(request, { stock: start, sellOutOfStock: combo.stock !== 'in stock' }) });
        if (combo.product === 'variants') {
          const p = await mkProduct(request, owner, { name: 'Robe kabyle', price: 3000, variants: [{ name: 'Rouge · M', stock: start }, { name: 'Verte · L', stock: 5 }] });
          made.push({ p, variantId: p.variants.find((v) => v.name === 'Rouge · M')!.id });
        }
        if (combo.product === 'service') made.push({ p: await mkProduct(request, owner, { name: 'Gravure prénom', price: 1500, service: true }) });
        if (combo.product === 'pack') {
          const a = await simple(request, { name: 'Parfum Musc', price: 3000 });
          const b = await simple(request, { name: 'Coffret cadeau', price: 1000 });
          const rule = await api(request, owner, 'POST', '/recommendations', { productId: a.id, recommendedId: b.id, type: 'bundle', discount: 500 });
          rec.seen(`Pack rule between the two products: ${said(rule)}.`);
          made.push({ p: a }, { p: b });
        }
        const lines: Line[] = made.map((m) => ({ productId: m.p.id, ...(m.variantId ? { variantId: m.variantId } : {}), quantity: combo.qty }));
        const stocks = () => Promise.all(made.map((m) => stockOf(request, owner, m.p.id, m.variantId)));
        const moves = async () => (await Promise.all(made.map((m) => movementsOf(request, owner, m.p.id)))).flatMap(orderMoves);
        const c = new Checks();

        const o0 = await mkOrder(request, owner, { items: lines, delivery: combo.delivery });
        const subtotal = o0.subtotal;
        const s0 = await stocks();
        const m0 = await moves();
        const cl0 = await getClient(request, owner, o0.client.id);
        rec.seen(`NEW ${o0.number}: ${facts(o0)}; subtotal ${o0.subtotal}, discount ${o0.discount}, fee ${o0.deliveryFee}, total ${o0.total}; stock ${s0.map((s) => `${s.stock} (reserved ${s.reserved})`).join(' / ')}; movements ${movesText(m0)}; ${clientText(cl0)}.`);
        c.eq('new: status', o0.status, 'new')
          .eq('new: subtotal', subtotal, made.reduce((n, m) => n + combo.qty * (m.p as unknown as { price: number }).price, 0))
          .eq('new: fee', o0.deliveryFee, FEE[combo.delivery])
          .eq('new: total = subtotal − discount + fee', o0.total, subtotal - o0.discount + FEE[combo.delivery])
          .eq('new: payment', o0.paymentStatus, 'unpaid')
          .eq('new: movements', m0.length, 0)
          .eq('new: orders of the client', cl0.metrics.orders, 1);
        if (tracked) c.eq('new: stock on hand', s0.map((s) => s.stock), made.map(() => start)).eq('new: reserved', s0.map((s) => s.reserved), made.map(() => (combo.stock === 'in stock' ? combo.qty : 0)));
        else c.eq('new: stock of the service', s0[0]!.stock, null);

        const r1 = await move(request, owner, o0.id, 'confirmed');
        const o1 = await getOrder(request, owner, o0.id);
        const s1 = await stocks();
        const m1 = await moves();
        rec.seen(`CONFIRMED (${said(r1)}): ${facts(o1)}; stock ${s1.map((s) => `${s.stock} (reserved ${s.reserved})`).join(' / ')}; movements ${movesText(m1)}; history: ${historyText(o1)}.`);
        c.eq('confirmed: status', o1.status, 'confirmed').eq('confirmed: confirmation', o1.confirmationStatus, 'confirmed').has('confirmed: history line of the confirmation', historyText(o1), 'confirmationStatus pending → confirmed');
        if (tracked) c.eq('confirmed: stock on hand', s1.map((s) => s.stock), made.map(() => start - combo.qty)).eq('confirmed: reserved', s1.map((s) => s.reserved), made.map(() => 0)).eq('confirmed: movements', m1.map((m) => `${m.type} ${m.quantity} ${m.reason}`), made.map(() => `out -${combo.qty} order_created`));
        else c.eq('confirmed: movements', m1.length, 0);

        const r2 = await move(request, owner, o0.id, 'preparing');
        const o2 = await getOrder(request, owner, o0.id);
        const r3 = await move(request, owner, o0.id, 'shipped');
        const o3 = await getOrder(request, owner, o0.id);
        const m3 = await moves();
        rec.seen(`PREPARING (${said(r2)}): ${facts(o2)}. SHIPPED (${said(r3)}): ${facts(o3)}; parcel ${o3.shipments.map((s) => `${s.provider}/${s.status}`).join(', ') || 'none'}; movements ${movesText(m3)}.`);
        c.eq('preparing: status', o2.status, 'preparing')
          .eq('shipped: status', o3.status, 'shipped')
          .eq('shipped: delivery status', o3.deliveryStatus, 'sent')
          .eq('shipped: parcel', o3.shipments.map((s) => `${s.provider}/${s.status}`), ['manual/sent'])
          .eq('shipped: number of movements', m3.length, tracked ? made.length : 0);

        const r4 = await move(request, owner, o0.id, 'delivered');
        const o4 = await getOrder(request, owner, o0.id);
        const s4 = await stocks();
        const m4 = await moves();
        const cl4 = await getClient(request, owner, o0.client.id);
        rec.seen(`DELIVERED (${said(r4)}): ${facts(o4)}; remaining ${o4.remaining}; payments ${JSON.stringify(o4.payments.map((x) => ({ amount: x.amount, atDelivery: !!x.collectedAtDelivery })))}; stock ${s4.map((s) => s.stock).join(' / ')}; movements ${movesText(m4)}; ${clientText(cl4)}.`);
        c.eq('delivered: status', o4.status, 'delivered')
          .eq('delivered: delivery status', o4.deliveryStatus, 'delivered')
          .eq('delivered: payment', `${o4.paymentStatus} ${o4.amountPaid}`, `paid ${o4.total}`)
          .eq('delivered: payment lines', o4.payments.map((x) => `${x.amount}${x.collectedAtDelivery ? ' at delivery' : ''}`), [`${o4.total} at delivery`])
          .eq('delivered: number of movements', m4.length, tracked ? made.length : 0)
          .eq('delivered: client delivered orders', cl4.metrics.delivered, 1)
          .eq('delivered: client spent', cl4.metrics.spent, o4.total);
        if (tracked) c.eq('delivered: stock on hand', s4.map((s) => s.stock), made.map(() => start - combo.qty));

        const page = await screen(browser, o0.id);
        const text = (await page.locator('main').first().innerText()).replace(/\s+/g, ' ');
        const menu = await readMenu(page);
        rec.seen(`Order page: banner « ${await banner(page)} »; PAIEMENT « ${(await block(page, 'payment-block')).slice(0, 160)} »; menu ${menuShort(menu)}.`);
        await rec.shot(page, 'order-delivered');
        c.has('page: status pill', text, 'LIVRÉE').has('page: payment pill', await block(page, 'payment-block'), 'PAYÉE').has('page: read-only banner', text, 'lecture seule').has('page: history', await block(page, 'history-block'), 'EXPÉDIÉE → LIVRÉE').has('page: own delivery', text, 'Livraison propre');
        judge(rec, c);
      },
    );
  }

  wfCase(
    {
      id: 'ORD-016', area: 'orders', kind: 'workflow', title: 'A never-called new order marked « Livrée » directly (no parcel): stock taken, confirmation written, cash collected',
      factors: { source: 'manual (API)', delivery: 'home', product: 'simple', stock: 'in stock (10)', autoSend: 'off', path: 'new → delivered (direct)' },
      steps: ['Create an order of 2 units by hand (never called: « À appeler »)', 'Mark it delivered directly', 'Read the stock, the movements, the payment, the history', 'Open the order page'],
      expected: 'The direct move is allowed for an order never called. The 2 units leave the stock with one movement; the delivery status is « delivered » without a parcel being sent to a courier; the confirmation becomes « confirmed » with its own history line; the order is paid in full with one cash-at-delivery line.',
      spec: `${SPEC} §1.2 (matrix; manual → delivered; « Unconfirmed customer »), §1.4, §3`,
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request);
      const o0 = await mkOrder(request, owner, { items: [{ productId: p.id, quantity: 2 }] });
      const r = await move(request, owner, o0.id, 'delivered');
      const o = await getOrder(request, owner, o0.id);
      const st = await stockOf(request, owner, p.id);
      const mv = orderMoves(await movementsOf(request, owner, p.id));
      rec.seen(`new → delivered: ${said(r)} → ${facts(o)}; parcels ${o.shipments.map((s) => `${s.provider}/${s.status}`).join(', ') || 'none'}; stock ${st.stock} (reserved ${st.reserved}); movements ${movesText(mv)}; history: ${historyText(o)}.`);
      const page = await screen(browser, o.id);
      const text = (await page.locator('main').first().innerText()).replace(/\s+/g, ' ');
      await rec.shot(page, 'order-page');
      const c = new Checks()
        .eq('answer', r.status < 300 ? 'accepted' : said(r), 'accepted')
        .eq('status', o.status, 'delivered')
        .eq('delivery status', o.deliveryStatus, 'delivered')
        .eq('confirmation', o.confirmationStatus, 'confirmed')
        .has('history line of the confirmation', historyText(o), 'confirmationStatus pending → confirmed')
        .eq('stock on hand', st.stock, 8)
        .eq('reserved', st.reserved, 0)
        .eq('movements', mv.map((m) => `${m.type} ${m.quantity} ${m.reason}`), ['out -2 order_created'])
        .eq('payment', `${o.paymentStatus} ${o.amountPaid}`, `paid ${o.total}`)
        .eq('courier parcels', o.shipments.filter((s) => s.provider !== 'manual').length, 0)
        .has('page: status pill', text, 'LIVRÉE')
        .has('page: confirmation line in the history', await block(page, 'history-block'), 'Confirmation');
      judge(rec, c);
    },
  );

  wfCase(
    {
      id: 'ORD-017', area: 'orders', kind: 'workflow', title: 'Order with a 1 000 DA deposit, shipped directly by the shop, then delivered: only the rest is collected',
      factors: { source: 'manual (API)', delivery: 'home', product: 'simple', stock: 'in stock (10)', autoSend: 'off', path: 'new (deposit 1 000) → shipped (own delivery, direct) → delivered' },
      steps: ['Create an order of 2 units with 1 000 DA already paid', '« Marquer expédiée (manuel) » directly', '« Marquer livrée » without typing an amount', 'Read the payments', 'Open the order page'],
      expected: 'Created: « partielle », 1 000 paid, 3 400 left. Shipped directly: allowed (never called), stock taken, own-delivery parcel. Delivered: the cash taken is what was still due (3 400), the order is paid 4 400 with two lines: the deposit (1 000) and the cash at delivery (3 400).',
      spec: `${SPEC} §1.4, §3 « Order created » (+ income for amountPaid), §21 « Manual delivered »`,
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request);
      const o0 = await mkOrder(request, owner, { items: [{ productId: p.id, quantity: 2 }], amountPaid: 1000 });
      rec.seen(`Created ${o0.number}: ${facts(o0)}; remaining ${o0.remaining}; payments ${JSON.stringify(o0.payments.map((x) => x.amount))}.`);
      const sh = await shipManual(request, owner, o0.id);
      const o1 = await getOrder(request, owner, o0.id);
      const st = await stockOf(request, owner, p.id);
      const dl = await deliver(request, owner, o0.id);
      const o2 = await getOrder(request, owner, o0.id);
      rec.seen(`Shipped: ${said(sh)} → ${facts(o1)}; parcel ${o1.shipments.map((s) => `${s.provider}/${s.status}`).join(', ')}; stock ${st.stock}. Delivered: ${said(dl)} → ${facts(o2)}; payments ${JSON.stringify(o2.payments.map((x) => ({ amount: x.amount, atDelivery: !!x.collectedAtDelivery })))}.`);
      const page = await screen(browser, o0.id);
      const pay = await block(page, 'payment-block');
      rec.seen(`Order page, PAIEMENT: « ${pay.slice(0, 260)} ».`);
      await rec.shot(page, 'order-page');
      const c = new Checks()
        .eq('created: payment', `${o0.paymentStatus} ${o0.amountPaid}`, 'partial 1000')
        .eq('created: remaining', o0.remaining, 3400)
        .eq('shipped: answer', sh.status < 300 ? 'accepted' : said(sh), 'accepted')
        .eq('shipped: status', o1.status, 'shipped')
        .eq('shipped: parcel', o1.shipments.map((s) => `${s.provider}/${s.status}`), ['manual/sent'])
        .eq('shipped: stock on hand', st.stock, 8)
        .eq('delivered: payment', `${o2.paymentStatus} ${o2.amountPaid}`, 'paid 4400')
        .eq('delivered: payment lines (amounts)', o2.payments.map((x) => x.amount).sort((x, y) => x - y), [1000, 3400])
        .eq('delivered: the cash-at-delivery line', o2.payments.filter((x) => x.collectedAtDelivery).map((x) => x.amount), [3400])
        .has('page: payment pill', pay, 'PAYÉE')
        .has('page: status pill', await page.locator('main').first().innerText(), 'LIVRÉE');
      judge(rec, c);
    },
  );

  wfCase(
    {
      id: 'ORD-018', area: 'orders', kind: 'workflow', title: 'Money: free home delivery from 5 000 DA, read after the discount; an office order always pays the office price',
      factors: { source: 'manual (API)', delivery: 'home / home with a discount / office', product: 'simple (3 × 2 000 DA)', stock: 'in stock', autoSend: 'off', path: 'created new (three orders)' },
      steps: ['Order A: 3 units (6 000 DA), home', 'Order B: 3 units, home, discount 1 500 DA', 'Order C: 3 units, office', 'Read fee and total of each', 'Open order B'],
      expected: 'A: home delivery is free (6 000 ≥ 5 000): fee 0, total 6 000. B: 6 000 − 1 500 = 4 500, under the threshold: fee 400, total 4 900. C: free delivery is a home rule only: fee 250, total 6 250.',
      spec: `${SPEC} §4 (deliveryFee, threshold after the discount, total = subtotal − discount + tax + deliveryFee)`,
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request, { stock: 30 });
      const a = await mkOrder(request, owner, { items: [{ productId: p.id, quantity: 3 }], delivery: 'home' });
      const b = await mkOrder(request, owner, { items: [{ productId: p.id, quantity: 3 }], delivery: 'home', discount: 1500 });
      const cc = await mkOrder(request, owner, { items: [{ productId: p.id, quantity: 3 }], delivery: 'office' });
      const line = (o: Order) => `subtotal ${o.subtotal}, discount ${o.discount}, fee ${o.deliveryFee}, total ${o.total}`;
      rec.seen(`A (home): ${line(a)}. B (home, discount): ${line(b)}. C (office): ${line(cc)}.`);
      const page = await screen(browser, b.id);
      const items = await block(page, 'items-block');
      rec.seen(`Order B page, ARTICLES: « ${items.slice(0, 330)} ».`);
      await rec.shot(page, 'order-b');
      const c = new Checks()
        .eq('A: fee', a.deliveryFee, 0)
        .eq('A: total', a.total, 6000)
        .eq('B: fee', b.deliveryFee, FEE.home)
        .eq('B: total', b.total, 6000 - 1500 + FEE.home)
        .eq('C: fee', cc.deliveryFee, FEE.office)
        .eq('C: total', cc.total, 6000 + FEE.office)
        .has('page B: discount', items, /1\s?500\sDA/)
        .has('page B: total', items, /TOTAL\s4\s?900\sDA/i);
      judge(rec, c);
    },
  );

  /* =====================================================================================================================
   * 3. Automatic send to the courier ON (a few cases; the « Expédiée » question itself belongs to the delivery area)
   * ===================================================================================================================== */

  wfCase(
    {
      id: 'ORD-019', area: 'orders', kind: 'workflow', title: 'Automatic send ON, home delivery: confirming creates the courier parcel, the order is « Expédiée »; the courier delivers',
      factors: { source: 'manual (API)', delivery: 'home', product: 'simple', stock: 'in stock (10)', autoSend: 'on (fake default courier)', path: 'new → confirmed → (parcel) shipped → delivered by the courier' },
      steps: ['Switch « Envoi automatique au transporteur » on', 'Create an order of 1 unit by hand', 'Confirm it and wait', 'The courier parcel is marked delivered', 'Open the order page'],
      expected: 'After the confirmation a parcel is created at the default courier and the order becomes « Expédiée » (shipped = parcel created at a courier). The unit left the stock once (one movement). When the parcel is delivered the order is « Livrée » and paid in full (cash at delivery).',
      spec: `${SPEC} §1.2 (« shipped » = parcel created at a courier), §1.5, §1.4; client point row 110`,
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request);
      await autoSend(request, true);
      try {
        const o0 = await mkOrder(request, owner, { items: [{ productId: p.id, quantity: 1 }] });
        const conf = await move(request, owner, o0.id, 'confirmed');
        const o1 = await until(
          () => getOrder(request, owner, o0.id),
          (x) => x.status === 'shipped' && x.shipments.some((s) => s.provider !== 'manual' && s.status !== 'pending'),
          { timeoutMs: 60_000, everyMs: 1000 },
        );
        const st = await stockOf(request, owner, p.id);
        const mv = orderMoves(await movementsOf(request, owner, p.id));
        rec.seen(`Confirm: ${said(conf)}. After the wait: ${facts(o1)}; parcels ${o1.shipments.map((s) => `${s.provider}/${s.status}/${s.trackingNumber}`).join(', ') || 'none'}; stock ${st.stock}; movements ${movesText(mv)}.`);
        const page = await screen(browser, o0.id);
        await rec.shot(page, 'order-shipped');
        const parcel = o1.shipments.find((s) => s.provider !== 'manual');
        const c = new Checks()
          .eq('status after confirming', o1.status, 'shipped')
          .ok('a courier parcel exists', !!parcel, o1.shipments.map((s) => `${s.provider}/${s.status}`), 'one courier parcel')
          .eq('stock on hand', st.stock, 9)
          .eq('movements', mv.map((m) => `${m.type} ${m.quantity} ${m.reason}`), ['out -1 order_created'])
          .has('page: status pill', await page.locator('main').first().innerText(), 'EXPÉDIÉE');
        if (parcel) {
          const dl = await api(request, owner, 'POST', `/shipments/${parcel.id}/mark-delivered`, {});
          const o2 = await until(
            () => getOrder(request, owner, o0.id),
            (x) => x.status === 'delivered',
            { timeoutMs: 30_000 },
          );
          rec.seen(`Parcel marked delivered: ${said(dl)} → ${facts(o2)}; payments ${JSON.stringify(o2.payments.map((x) => ({ amount: x.amount, atDelivery: !!x.collectedAtDelivery })))}.`);
          await openOrder(page, o0.id);
          await rec.shot(page, 'order-delivered');
          c.eq('after the courier delivered: status', o2.status, 'delivered').eq('after the courier delivered: payment', `${o2.paymentStatus} ${o2.amountPaid}`, `paid ${o2.total}`).has('page: delivered', await page.locator('main').first().innerText(), 'LIVRÉE');
        }
        judge(rec, c);
      } finally {
        await autoSend(request, false);
      }
    },
  );

  wfCase(
    {
      id: 'ORD-020', area: 'orders', kind: 'workflow', title: 'Automatic send ON, office delivery: once the parcel exists the order cannot be cancelled; the parcel comes back and the stock returns',
      factors: { source: 'manual (API)', delivery: 'office (stop-desk)', product: 'simple', stock: 'in stock (10)', autoSend: 'on (fake default courier)', path: 'new → confirmed → (parcel) shipped → cancel refused → returned (restocked)' },
      steps: ['Switch « Envoi automatique au transporteur » on', 'Create an order of 2 units by hand, office delivery (an office of the courier is chosen)', 'Confirm it and wait for the parcel', 'Try to cancel the order', 'Mark the parcel returned, « remettre en stock » ticked', 'Open the order page'],
      expected: 'The parcel is created and the order is « Expédiée ». The cancellation is refused: « Déjà envoyée (colis actif). » and the stock stays out. After the return is received the order is « Retournée », the 2 units are back in stock (10) with one movement « Retour de commande », nothing is left to collect, the return fee of the grid (200 DA) is booked on the order, and the client counts 1 return.',
      spec: `${SPEC} §1.2, §3 « Order → returned » (courier parcel: return fee of the grid), §21 « Returned dialog »`,
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request);
      await autoSend(request, true);
      try {
        const desk = await courierOffice(request);
        const o0 = await mkOrder(request, owner, { items: [{ productId: p.id, quantity: 2 }], delivery: 'office', stopdeskId: desk.id });
        const conf = await move(request, owner, o0.id, 'confirmed');
        const o1 = await until(
          () => getOrder(request, owner, o0.id),
          (x) => x.status === 'shipped' && x.shipments.some((s) => s.provider !== 'manual' && s.status !== 'pending'),
          { timeoutMs: 60_000, everyMs: 1000 },
        );
        const parcel = o1.shipments.find((s) => s.provider !== 'manual');
        rec.seen(`Office of the courier chosen on the order: ${desk.id} « ${desk.name} ». Confirm: ${said(conf)}. After the wait: ${facts(o1)}; parcels ${o1.shipments.map((s) => `${s.provider}/${s.status}`).join(', ') || 'none'}.`);
        if (!parcel) {
          const page = await screen(browser, o0.id);
          await rec.shot(page, 'order-not-sent');
          judge(rec, new Checks().eq('status after confirming', o1.status, 'shipped').ok('a courier parcel exists', false, 'no parcel after 60 s', 'one courier parcel'));
          return;
        }
        const no = await cancel(request, owner, o0.id);
        const stHeld = await stockOf(request, owner, p.id);
        const page = await screen(browser, o0.id);
        const menu = await readMenu(page);
        rec.seen(`Cancel with the parcel: ${said(no)}; stock ${stHeld.stock}. Menu on the page: ${menuShort(menu)}.`);
        await rec.shot(page, 'order-shipped');
        const c = new Checks()
          .eq('status after confirming', o1.status, 'shipped')
          .ok('a courier parcel exists', !!parcel, o1.shipments.map((s) => `${s.provider}/${s.status}`), 'one courier parcel')
          .eq('cancellation', `${no.status} ${no.error?.code}`, '409 DELIVERY_ORDER_ALREADY_SENT')
          .eq('cancellation sentence', no.error?.message, 'Déjà envoyée (colis actif).')
          .eq('stock while shipped', stHeld.stock, 8)
          .ok('page: « Annuler la commande » greyed with the reason', menu.reasons.some((r) => r.startsWith('Annuler la commande') && r.includes('Déjà envoyée (colis actif).')), menu.reasons.filter((r) => r.startsWith('Annuler')).join(' / ') || 'no reason line');
        if (parcel) {
          const back = await api(request, owner, 'POST', `/shipments/${parcel.id}/mark-returned`, { restoreStock: true });
          const o2 = await until(
            () => getOrder(request, owner, o0.id),
            (x) => x.status === 'returned',
            { timeoutMs: 30_000 },
          );
          const st = await stockOf(request, owner, p.id);
          const mv = orderMoves(await movementsOf(request, owner, p.id));
          const cl = await getClient(request, owner, o0.client.id);
          rec.seen(`Parcel marked returned: ${said(back)} → ${facts(o2)}; remaining ${o2.remaining}; return fee ${o2.returnFee}; stock ${st.stock}; movements ${movesText(mv)}; ${clientText(cl)}.`);
          await openOrder(page, o0.id);
          await rec.shot(page, 'order-returned');
          c.eq('returned: status', o2.status, 'returned')
            .eq('returned: stock on hand', st.stock, 10)
            .eq('returned: movements', mv.map((m) => `${m.type} ${m.quantity} ${m.reason}`), ['out -2 order_created', 'return +2 order_returned'.replace('+', '')])
            .eq('returned: left to collect', o2.remaining, 0)
            .eq('returned: return fee', o2.returnFee, FEE.back)
            .eq('returned: client returns', cl.metrics.returns, 1)
            .has('page: status pill', await page.locator('main').first().innerText(), 'RETOURNÉE');
        }
        judge(rec, c);
      } finally {
        await autoSend(request, false);
      }
    },
  );

  wfCase(
    {
      id: 'ORD-021', area: 'orders', kind: 'question', title: 'Automatic send ON and the order goes new → « En préparation » directly (never « Confirmée »): is a parcel created?',
      factors: { source: 'manual (API)', delivery: 'home', product: 'simple', stock: 'in stock (10)', autoSend: 'on (fake default courier)', path: 'new → preparing (direct)' },
      steps: ['Switch « Envoi automatique au transporteur » on', 'Create an order by hand', 'Click « Préparer » directly (the order never shows « Confirmée »)', 'Wait 20 seconds', 'Read the status and the parcels; open the order page'],
      expected: 'Nothing asserted: the specs say the automatic send happens on the confirmation. This case records whether skipping « Confirmée » also sends the order to the courier.',
      spec: 'docs/specs/05-data-model.md Workspace.autoSendToCourier; client point row 110',
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request);
      await autoSend(request, true);
      try {
        const o0 = await mkOrder(request, owner, { items: [{ productId: p.id, quantity: 1 }] });
        const r = await move(request, owner, o0.id, 'preparing');
        const o1 = await until(
          () => getOrder(request, owner, o0.id),
          (x) => x.shipments.length > 0,
          { timeoutMs: 20_000, everyMs: 1000 },
        );
        rec.seen(`new → preparing: ${said(r)}. 20 s later: ${facts(o1)}; parcels ${o1.shipments.map((s) => `${s.provider}/${s.status}`).join(', ') || 'none'}.`);
        const page = await screen(browser, o0.id);
        await rec.shot(page, 'order-page');
        rec.note(o1.shipments.length ? 'Skipping « Confirmée » also sends the order to the courier.' : 'With automatic send on, an order moved straight to « En préparation » is NOT sent to the courier: only the move to « Confirmée » sends it. The member has to send it by hand.');
      } finally {
        await autoSend(request, false);
      }
    },
  );

  wfCase(
    {
      id: 'ORD-060', area: 'orders', kind: 'question', title: 'Automatic send ON, office order saved WITHOUT choosing an office of the courier: what happens at the confirmation?',
      factors: { source: 'manual (API)', delivery: 'office (stop-desk), no courier office chosen', product: 'simple', stock: 'in stock (10)', autoSend: 'on (fake default courier)', path: 'new → confirmed → ?' },
      steps: ['Switch « Envoi automatique au transporteur » on', 'Create an order by hand, office delivery, without an office of the courier', 'Confirm it', 'Wait 25 seconds', 'Read the status, the parcels, the history, the notifications; open the order page'],
      expected: 'Nothing asserted (the automatic send itself belongs to the delivery area). This case records what the member is told when the automatic send cannot create the parcel because the office is missing.',
      spec: 'docs/specs/05-data-model.md Workspace.autoSendToCourier; docs/specs/04-business-rules.md §1.6 (ship via courier: + courier account)',
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request);
      await autoSend(request, true);
      try {
        const o0 = await mkOrder(request, owner, { items: [{ productId: p.id, quantity: 1 }], delivery: 'office' });
        const conf = await move(request, owner, o0.id, 'confirmed');
        const o1 = await until(
          () => getOrder(request, owner, o0.id),
          (x) => x.shipments.length > 0,
          { timeoutMs: 25_000, everyMs: 1000 },
        );
        const notes = await api<{ type?: string; title?: string; body?: string }[]>(request, owner, 'GET', '/notifications?limit=10');
        rec.seen(`Confirm: ${said(conf)}. 25 s later: ${facts(o1)}; parcels ${o1.shipments.map((s) => `${s.provider}/${s.status}`).join(', ') || 'none'}; « send to courier » action: ${actionOf(o1, 'send_courier')}; history: ${historyText(o1)}.`);
        rec.seen(`Last notifications of the shop: ${(notes.data ?? []).slice(0, 5).map((n) => `${n.type ?? ''} « ${(n.title ?? '').slice(0, 80)} ${(n.body ?? '').slice(0, 120)} »`).join(' | ') || `none (${said(notes)})`}.`);
        const page = await screen(browser, o0.id);
        const text = (await page.locator('main').first().innerText()).replace(/\s+/g, ' ');
        const at = text.indexOf('LIVRAISON');
        rec.seen(`Order page, around LIVRAISON: « ${text.slice(Math.max(0, at), at + 320)} ».`);
        await rec.shot(page, 'order-page');
        rec.note(o1.shipments.length ? 'The parcel is created even without an office of the courier on the order.' : 'With automatic send on, an office order that names no office of the courier is confirmed but no parcel is created; see what the page and the notifications say above.');
      } finally {
        await autoSend(request, false);
      }
    },
  );

  /* =====================================================================================================================
   * 4. Cancelled at each step
   * ===================================================================================================================== */

  type CancelCombo = { id: string; at: State; product: 'simple' | 'variants'; deposit: number; allowed: boolean; refusal?: string };
  const CANCELS: CancelCombo[] = [
    { id: 'ORD-022', at: 'new', product: 'simple', deposit: 0, allowed: true },
    { id: 'ORD-023', at: 'confirmed', product: 'variants', deposit: 0, allowed: true },
    { id: 'ORD-024', at: 'preparing', product: 'simple', deposit: 1000, allowed: true },
    { id: 'ORD-025', at: 'shipped-own', product: 'simple', deposit: 0, allowed: false, refusal: '422 ORDER_INVALID_TRANSITION' },
    { id: 'ORD-026', at: 'shipped-courier', product: 'simple', deposit: 0, allowed: false, refusal: '409 DELIVERY_ORDER_ALREADY_SENT' },
    { id: 'ORD-027', at: 'delivered', product: 'simple', deposit: 0, allowed: false, refusal: '422 ORDER_INVALID_TRANSITION' },
  ];
  for (const combo of CANCELS) {
    const taken = combo.at !== 'new';
    wfCase(
      {
        id: combo.id, area: 'orders', kind: 'workflow',
        title: `Cancel an order that is ${STATE_WORDS[combo.at]}${combo.deposit ? ' with a deposit' : ''}: ${combo.allowed ? 'stock and money given back' : 'refused'}`,
        factors: { source: 'manual (API)', delivery: 'home', product: combo.product === 'simple' ? 'simple' : 'with variants', stock: 'in stock (10)', autoSend: 'off', path: `${combo.at === 'new' ? 'new' : `new → … → ${STATE_WORDS[combo.at]}`} → cancel` },
        steps: [`Create an order of 2 units by hand${combo.deposit ? ` with ${combo.deposit} DA paid` : ''} and bring it to « ${STATE_WORDS[combo.at]} »`, '« Annuler la commande » (reason: changed mind)', 'Read the stock, the movements, the payment, the client', 'Open the order page'],
        expected: combo.allowed
          ? taken
            ? `The order is « Annulée ». The 2 units taken at the confirmation come back (stock 10) with one movement « Commande annulée »${combo.deposit ? '; the deposit line is removed: paid 0, « non payée »' : ''}; nothing is left to collect; the client counts 1 cancellation; the page is read-only.`
            : 'The order is « Annulée ». It was only reserving: the reservation is released (stock 10, reserved 0) and NO stock movement is written; nothing is left to collect; the client counts 1 cancellation; the page is read-only.'
          : `The cancellation is refused (${combo.refusal}): ${combo.at === 'delivered' ? 'a delivered order can only be marked returned' : 'a shipped order cannot be cancelled — the parcel is cancelled first, or the order is marked returned'}. The order keeps its status and the stock stays out (8). On the page « Annuler » is not offered, or greyed with its reason.`,
        spec: `${SPEC} §1.2, §3 « Order → cancelled », §21 « Closing an order »`,
      },
      async ({ browser, request, rec }) => {
        const p = combo.product === 'simple' ? await simple(request) : await mkProduct(request, owner, { name: 'Robe kabyle', price: 2000, variants: [{ name: 'Rouge · M', stock: 10 }, { name: 'Verte · L', stock: 5 }] });
        const variantId = combo.product === 'variants' ? p.variants.find((v) => v.name === 'Rouge · M')!.id : undefined;
        const before = await orderIn(request, combo.at, { items: [{ productId: p.id, ...(variantId ? { variantId } : {}), quantity: 2 }], ...(combo.deposit ? { amountPaid: combo.deposit } : {}) });
        const s0 = await stockOf(request, owner, p.id, variantId);
        const r = await cancel(request, owner, before.id);
        const o = await getOrder(request, owner, before.id);
        const s1 = await stockOf(request, owner, p.id, variantId);
        const mv = orderMoves(await movementsOf(request, owner, p.id));
        const cl = await getClient(request, owner, o.client.id);
        rec.seen(`Before: ${facts(before)}; stock ${s0.stock} (reserved ${s0.reserved}). Cancel: ${said(r)}. After: ${facts(o)}; remaining ${o.remaining}; payments ${JSON.stringify(o.payments.map((x) => x.amount))}; stock ${s1.stock} (reserved ${s1.reserved}); movements ${movesText(mv)}; ${clientText(cl)}.`);
        const page = await screen(browser, o.id);
        const text = (await page.locator('main').first().innerText()).replace(/\s+/g, ' ');
        const menu = await readMenu(page);
        const cancelButton = await page.getByTestId('cancel-order').count();
        rec.seen(`Order page: banner « ${await banner(page)} »; header button « Annuler »: ${cancelButton ? 'shown' : 'not shown'}; menu ${menuShort(menu)}.`);
        await rec.shot(page, 'order-page');
        const c = new Checks();
        if (combo.allowed) {
          c.eq('answer', r.status < 300 ? 'accepted' : said(r), 'accepted')
            .eq('status', o.status, 'cancelled')
            .eq('stock on hand', s1.stock, 10)
            .eq('reserved', s1.reserved, 0)
            .eq('movements', mv.map((m) => `${m.type} ${m.quantity} ${m.reason}`), taken ? ['out -2 order_created', 'return 2 order_cancelled'] : [])
            .eq('payment', `${o.paymentStatus} ${o.amountPaid}`, 'unpaid 0')
            .eq('payment lines', o.payments.length, 0)
            .eq('left to collect', o.remaining, 0)
            .eq('client cancellations', cl.metrics.cancels, 1)
            .has('page: status pill', text, 'ANNULÉE')
            .has('page: read-only banner', text, 'Commande annulée — lecture seule');
        } else {
          const cancelItem = menuItem(menu, 'cancel');
          c.eq('answer', `${r.status} ${r.error?.code}`, combo.refusal)
            .eq('status unchanged', o.status, before.status)
            .eq('stock on hand unchanged', s1.stock, 8)
            .eq('movements', mv.map((m) => `${m.type} ${m.quantity} ${m.reason}`), ['out -2 order_created'])
            .ok('page: « Annuler la commande » not offered or greyed', !cancelItem || cancelItem.disabled, cancelItem ? (cancelItem.disabled ? 'greyed' : 'offered and enabled') : 'not offered', 'not offered or greyed');
        }
        judge(rec, c);
      },
    );
  }

  /* =====================================================================================================================
   * 5. Returned after shipped and after delivered
   * ===================================================================================================================== */

  type ReturnCombo = { id: string; from: 'shipped-own' | 'delivered'; restock: boolean };
  const RETURNS: ReturnCombo[] = [
    { id: 'ORD-028', from: 'shipped-own', restock: true },
    { id: 'ORD-029', from: 'delivered', restock: true },
    { id: 'ORD-030', from: 'shipped-own', restock: false },
  ];
  for (const combo of RETURNS) {
    wfCase(
      {
        id: combo.id, area: 'orders', kind: 'workflow',
        title: `Return of an order ${combo.from === 'delivered' ? 'already delivered and paid' : 'shipped by the shop itself'}, ${combo.restock ? 'units put back in stock' : 'units NOT put back in stock'}`,
        factors: { source: 'manual (API)', delivery: 'home', product: 'simple', stock: 'in stock (10)', autoSend: 'off', path: `new → confirmed → shipped (own delivery)${combo.from === 'delivered' ? ' → delivered' : ''} → returned (${combo.restock ? 'restock' : 'no restock'})` },
        steps: ['Create an order of 2 units by hand, confirm it, mark it shipped (own delivery)' + (combo.from === 'delivered' ? ', mark it delivered (cash collected)' : ''), `« Marquer retournée », reason « refus », « remettre en stock » ${combo.restock ? 'ticked' : 'NOT ticked'}`, 'Read the stock, the movements, the payment, the client', 'Open the order page'],
        expected: `The order is « Retournée », delivery « retournée ». ${combo.restock ? 'The 2 units are back (stock 10) with one movement « Retour de commande ».' : 'The stock stays 8: no return movement, and one trace line « Perte » (quantity 0) is written for the lost units.'} ${combo.from === 'delivered' ? 'The cash collected at delivery is removed: paid 0, no payment line. ' : ''}Nothing is left to collect. Own delivery: no courier return fee. The client counts 1 return${combo.from === 'delivered' ? ' and 0 DA spent' : ''}; the page is read-only.`,
        spec: `${SPEC} §1.2, §3 « Order → returned », §21 « Returned dialog », « Closing an order »`,
      },
      async ({ browser, request, rec }) => {
        const p = await simple(request);
        const before = await orderIn(request, combo.from, { items: [{ productId: p.id, quantity: 2 }] });
        const r = await giveBack(request, owner, before.id, { restoreStock: combo.restock });
        const o = await getOrder(request, owner, before.id);
        const st = await stockOf(request, owner, p.id);
        const all = await movementsOf(request, owner, p.id);
        const mv = orderMoves(all);
        const cl = await getClient(request, owner, o.client.id);
        rec.seen(`Before: ${facts(before)}. Return: ${said(r)}. After: ${facts(o)}; remaining ${o.remaining}; return fee ${o.returnFee}; payments ${JSON.stringify(o.payments.map((x) => x.amount))}; stock ${st.stock}; movements ${movesText(mv)}; ${clientText(cl)}.`);
        const page = await screen(browser, o.id);
        const text = (await page.locator('main').first().innerText()).replace(/\s+/g, ' ');
        const menu = await readMenu(page);
        rec.seen(`Order page: banner « ${await banner(page)} »; PAIEMENT « ${(await block(page, 'payment-block')).slice(0, 140)} »; menu ${menuShort(menu)}.`);
        await rec.shot(page, 'order-page');
        const c = new Checks()
          .eq('answer', r.status < 300 ? 'accepted' : said(r), 'accepted')
          .eq('status', o.status, 'returned')
          .eq('delivery status', o.deliveryStatus, 'returned')
          .eq('stock on hand', st.stock, combo.restock ? 10 : 8)
          .eq('movements', mv.map((m) => `${m.type} ${m.quantity} ${m.reason}`), combo.restock ? ['out -2 order_created', 'return 2 order_returned'] : ['out -2 order_created']) // no movement since 21/12 (DLV-048): the order history and the parcel say « marchandise non remise en stock »
          .eq('paid', o.amountPaid, 0)
          .eq('payment lines', o.payments.length, 0)
          .eq('left to collect', o.remaining, 0)
          .oneOf('courier return fee (own delivery)', o.returnFee, [0, null])
          .eq('client returns', cl.metrics.returns, 1)
          .has('page: status pill', text, 'RETOURNÉE')
          .has('page: read-only banner', text, 'Commande retournée — lecture seule');
        if (combo.from === 'delivered') c.eq('client spent', cl.metrics.spent, 0).eq('before the return: paid', before.amountPaid, before.total);
        judge(rec, c);
      },
    );
  }

  /* =====================================================================================================================
   * 6. Edited at each step (items, quantity, address, money)
   * ===================================================================================================================== */

  wfCase(
    {
      id: 'ORD-031', area: 'orders', kind: 'workflow', title: 'New order: quantity changed ON THE ORDER PAGE (1 → 3): reservation, fee and total follow; more than the stock is refused',
      factors: { source: 'manual (API), edited in the browser', delivery: 'home', product: 'simple (2 000 DA)', stock: 'in stock (5)', autoSend: 'off', path: 'new → edited (quantity) → edit refused (beyond the stock)' },
      steps: ['Create an order of 1 unit by hand (fee 400, total 2 400)', 'Open the order page, « Modifier » in ARTICLES, press « + » twice, « Enregistrer »', 'Read the order, the stock, the history', 'Ask for 6 units (stock 5) through the API'],
      expected: 'After the edit: 3 units, subtotal 6 000 so home delivery becomes free (fee 0), total 6 000; 3 units reserved, stock on hand still 5, no movement; the history has a line for the items, the fee and the total. Asking for 6 is refused « Stock insuffisant … (5) » and the order keeps 3 units.',
      spec: `${SPEC} §3 (item edits of a new order only re-check the reservation), §4 (fee re-quoted, history line)`,
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request, { stock: 5 });
      const o0 = await mkOrder(request, owner, { items: [{ productId: p.id, quantity: 1 }] });
      const page = await screen(browser, o0.id);
      await page.getByTestId('edit-items').click();
      const plus = page.getByTestId('items-block').getByRole('button', { name: 'Augmenter la quantité' }).first();
      await plus.click();
      await plus.click();
      const editing = await block(page, 'items-block');
      await rec.shot(page, 'items-editing');
      await page.getByTestId('save-items').click();
      await expect(page.getByTestId('save-items')).toHaveCount(0, { timeout: 30_000 });
      const o1 = await until(
        () => getOrder(request, owner, o0.id),
        (x) => x.items[0]?.quantity === 3,
        { timeoutMs: 15_000 },
      );
      const st = await stockOf(request, owner, p.id);
      const mv = orderMoves(await movementsOf(request, owner, p.id));
      const items = await block(page, 'items-block');
      const hist = await block(page, 'history-block');
      rec.seen(`Editor before saving: « ${editing.slice(0, 300)} ».`);
      rec.seen(`Saved: quantity ${o1.items[0]?.quantity}, subtotal ${o1.subtotal}, fee ${o1.deliveryFee}, total ${o1.total}; stock ${st.stock} (reserved ${st.reserved}); movements ${movesText(mv)}; history: ${historyText(o1)}.`);
      await rec.shot(page, 'order-saved');
      const tooMany = await patch(request, owner, o0.id, { items: [{ productId: p.id, quantity: 6 }] });
      const o2 = await getOrder(request, owner, o0.id);
      rec.seen(`6 units asked: ${said(tooMany)}; the order keeps ${o2.items[0]?.quantity} unit(s).`);
      const c = new Checks()
        .eq('quantity', o1.items[0]?.quantity, 3)
        .eq('fee after the edit', o1.deliveryFee, 0)
        .eq('total after the edit', o1.total, 6000)
        .eq('stock on hand', st.stock, 5)
        .eq('reserved', st.reserved, 3)
        .eq('movements', mv.length, 0)
        .has('history: items line', historyText(o1), /items .*×1 → .*×3/)
        .has('history: fee line', historyText(o1), 'deliveryFee 400 → 0')
        .has('history: total line', historyText(o1), 'total 2400 → 6000')
        .has('page: total', items, /TOTAL\s6\s?000\sDA/i)
        .has('page: history', hist, 'Articles')
        .eq('6 units', `${tooMany.status} ${tooMany.error?.code}`, '422 ORDER_INSUFFICIENT_STOCK')
        .eq('6 units: available', tooMany.error?.params?.available, 5)
        .eq('quantity kept', o2.items[0]?.quantity, 3);
      judge(rec, c);
    },
  );

  wfCase(
    {
      id: 'ORD-032', area: 'orders', kind: 'workflow', title: 'Confirmed order: quantity raised then lowered: the stock follows each edit',
      factors: { source: 'manual (API)', delivery: 'home', product: 'simple', stock: 'in stock (10)', autoSend: 'off', path: 'new → confirmed → edited (2 → 3 → 1)' },
      steps: ['Create an order of 2 units by hand and confirm it (stock 8)', 'Change the quantity to 3', 'Change the quantity to 1', 'Read the stock and the movements after each edit', 'Open the order page'],
      expected: 'Both edits are accepted (items can be edited while confirmed and not sent). The stock on hand follows the lines at once: 8 → 7 (one more unit out) → 9 (two units back); the total is recomputed each time (6 000 then 2 400 with the fee of the grid); each edit has its « Articles » line in the history.',
      spec: `${SPEC} §3, §4; PATCH /orders/:id (items editable while new / confirmed / preparing and nothing sent)`,
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request);
      const o0 = await orderIn(request, 'confirmed', { items: [{ productId: p.id, quantity: 2 }] });
      const s0 = await stockOf(request, owner, p.id);
      const up = await patch(request, owner, o0.id, { items: [{ productId: p.id, quantity: 3 }] });
      const o1 = await getOrder(request, owner, o0.id);
      const s1 = await stockOf(request, owner, p.id);
      const down = await patch(request, owner, o0.id, { items: [{ productId: p.id, quantity: 1 }] });
      const o2 = await getOrder(request, owner, o0.id);
      const s2 = await stockOf(request, owner, p.id);
      const mv = orderMoves(await movementsOf(request, owner, p.id));
      rec.seen(`Confirmed with 2: stock ${s0.stock}. → 3: ${said(up)}, stock ${s1.stock}, fee ${o1.deliveryFee}, total ${o1.total}. → 1: ${said(down)}, stock ${s2.stock}, fee ${o2.deliveryFee}, total ${o2.total}. Movements: ${movesText(mv)}. History: ${historyText(o2)}.`);
      const page = await screen(browser, o0.id);
      const hist = await block(page, 'history-block');
      rec.seen(`Order page, HISTORIQUE: « ${hist.slice(0, 420)} ».`);
      await rec.shot(page, 'order-page');
      const c = new Checks()
        .eq('stock after the confirmation', s0.stock, 8)
        .eq('edit to 3', up.status < 300 ? 'accepted' : said(up), 'accepted')
        .eq('stock with 3', s1.stock, 7)
        .eq('total with 3 (free delivery)', o1.total, 6000)
        .eq('edit to 1', down.status < 300 ? 'accepted' : said(down), 'accepted')
        .eq('stock with 1', s2.stock, 9)
        .eq('total with 1', o2.total, 2000 + FEE.home)
        .eq('net units out of stock for the order', -mv.reduce((n, m) => n + m.quantity, 0), 1)
        .eq('status', o2.status, 'confirmed')
        .has('page: history of the items', hist, 'Articles');
      judge(rec, c);
    },
  );

  wfCase(
    {
      id: 'ORD-033', area: 'orders', kind: 'workflow', title: 'Order in preparation: the product is replaced by another one: the first comes back to stock, the second leaves',
      factors: { source: 'manual (API)', delivery: 'home', product: 'simple → another simple product', stock: 'in stock (10 each)', autoSend: 'off', path: 'new → confirmed → preparing → edited (product replaced)' },
      steps: ['Create an order of 2 × product A by hand, confirm, prepare (A at 8)', 'Edit the items: remove A, add 1 × product B (3 500 DA)', 'Read both stocks, the total, the history', 'Open the order page'],
      expected: 'The edit is accepted in preparation. A is back to 10, B goes 10 → 9; the total becomes 3 500 + 400 = 3 900; the history says « A retiré, B ajouté »; the order stays « En préparation ».',
      spec: `${SPEC} §3, §4; PATCH /orders/:id (items editable while new / confirmed / preparing and nothing sent)`,
    },
    async ({ browser, request, rec }) => {
      const a = await simple(request, { name: 'Parfum Oud' });
      const b = await simple(request, { name: 'Sac cuir', price: 3500 });
      const o0 = await orderIn(request, 'preparing', { items: [{ productId: a.id, quantity: 2 }] });
      const r = await patch(request, owner, o0.id, { items: [{ productId: b.id, quantity: 1 }] });
      const o = await getOrder(request, owner, o0.id);
      const sa = await stockOf(request, owner, a.id);
      const sb = await stockOf(request, owner, b.id);
      rec.seen(`Edit: ${said(r)} → ${facts(o)}; items ${o.items.map((i) => `${i.productName}×${i.quantity}`).join(', ')}; total ${o.total}; stock A ${sa.stock}, B ${sb.stock}; movements A: ${movesText(await movementsOf(request, owner, a.id))}; B: ${movesText(await movementsOf(request, owner, b.id))}.`);
      const page = await screen(browser, o0.id);
      const hist = await block(page, 'history-block');
      rec.seen(`Order page, HISTORIQUE: « ${hist.slice(0, 300)} ».`);
      await rec.shot(page, 'order-page');
      const c = new Checks()
        .eq('answer', r.status < 300 ? 'accepted' : said(r), 'accepted')
        .eq('status', o.status, 'preparing')
        .eq('lines', o.items.map((i) => `${i.product.id === b.id ? 'B' : 'A'}×${i.quantity}`), ['B×1'])
        .eq('stock A', sa.stock, 10)
        .eq('stock B', sb.stock, 9)
        .eq('total', o.total, 3500 + FEE.home)
        .has('page: history says removed', hist, 'retiré')
        .has('page: history says added', hist, 'ajouté');
      judge(rec, c);
    },
  );

  wfCase(
    {
      id: 'ORD-034', area: 'orders', kind: 'workflow', title: 'Confirmed order: the address is changed from home to office: fee and total are recomputed',
      factors: { source: 'manual (API)', delivery: 'home → office (stop-desk)', product: 'simple', stock: 'in stock (10)', autoSend: 'off', path: 'new → confirmed → edited (address)' },
      steps: ['Create an order of 2 units by hand, home delivery (fee 400, total 4 400), confirm it', '« Modifier l’adresse »: same wilaya, « Bureau »', 'Read the fee, the total, the history', 'Open the order page'],
      expected: 'The change is accepted (no courier parcel yet). The fee is recomputed from the grid: 400 → 250, total 4 400 → 4 250; the history has a line for the address, the fee and the total; the stock does not move.',
      spec: `${SPEC} §21 « Address edit » (free before any courier shipment; fee recomputed), §4`,
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request);
      const o0 = await orderIn(request, 'confirmed', { items: [{ productId: p.id, quantity: 2 }] });
      const r = await setAddress(request, owner, o0.id, 'office');
      const o = await getOrder(request, owner, o0.id);
      const st = await stockOf(request, owner, p.id);
      rec.seen(`Before: fee ${o0.deliveryFee}, total ${o0.total}. Address → office: ${said(r)} → fee ${o.deliveryFee}, total ${o.total}, office=${o.address?.isStopdesk}; stock ${st.stock}; history: ${historyText(o)}.`);
      const page = await screen(browser, o0.id);
      const cb = await block(page, 'client-block');
      const hist = await block(page, 'history-block');
      rec.seen(`Order page, CLIENT/LIVRAISON: « ${cb.slice(0, 220)} »; HISTORIQUE: « ${hist.slice(0, 300)} ».`);
      await rec.shot(page, 'order-page');
      const c = new Checks()
        .eq('answer', r.status < 300 ? 'accepted' : said(r), 'accepted')
        .eq('office delivery', o.address?.isStopdesk, true)
        .eq('fee', o.deliveryFee, FEE.office)
        .eq('total', o.total, 4000 + FEE.office)
        .eq('stock on hand', st.stock, 8)
        .has('history: fee line', historyText(o), 'deliveryFee 400 → 250')
        .has('history: total line', historyText(o), 'total 4400 → 4250')
        .has('page: office', cb, 'BUREAU')
        .has('page: history of the address', hist, 'Adresse')
        .has('page: history of the fee', hist, /Frais de livraison : 400 DA → 250 DA/);
      judge(rec, c);
    },
  );

  wfCase(
    {
      id: 'ORD-035', area: 'orders', kind: 'workflow', title: 'Confirmed order with 4 000 DA already paid: lowering the quantity so the total falls under what was paid is refused',
      factors: { source: 'manual (API)', delivery: 'home', product: 'simple', stock: 'in stock (10)', autoSend: 'off', path: 'new (deposit 4 000) → confirmed → edit refused' },
      steps: ['Create an order of 2 units by hand (total 4 400) with 4 000 DA paid, confirm it', 'Edit the items: 1 unit (the total would be 2 400)', 'Read the answer, the order, the stock', 'Open the order page'],
      expected: 'The edit is refused (ORDER_TOTAL_BELOW_PAID): the amount already paid is never lowered silently. The order keeps 2 units, total 4 400, paid 4 000; the stock stays 8.',
      spec: `${SPEC} §1.4 (an edit that would bring the total below what was already paid is refused)`,
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request);
      const o0 = await orderIn(request, 'confirmed', { items: [{ productId: p.id, quantity: 2 }], amountPaid: 4000 });
      const r = await patch(request, owner, o0.id, { items: [{ productId: p.id, quantity: 1 }] });
      const o = await getOrder(request, owner, o0.id);
      const st = await stockOf(request, owner, p.id);
      rec.seen(`Before: ${facts(o0)}. Edit to 1 unit: ${said(r)}. After: ${facts(o)}; quantity ${o.items[0]?.quantity}; stock ${st.stock}.`);
      const page = await screen(browser, o0.id);
      rec.seen(`Order page, PAIEMENT: « ${(await block(page, 'payment-block')).slice(0, 200)} ».`);
      await rec.shot(page, 'order-page');
      const c = new Checks()
        .eq('answer', r.error?.code, 'ORDER_TOTAL_BELOW_PAID')
        .ok('answer is a refusal', r.status >= 400, r.status, '4xx')
        .eq('quantity kept', o.items[0]?.quantity, 2)
        .eq('total kept', o.total, 4400)
        .eq('paid kept', o.amountPaid, 4000)
        .eq('stock on hand', st.stock, 8)
        .has('page: payment pill', await block(page, 'payment-block'), 'PARTIELLE');
      judge(rec, c);
    },
  );

  wfCase(
    {
      id: 'ORD-036', area: 'orders', kind: 'workflow', title: 'Order shipped by the shop itself put back to « Confirmée (retour arrière) »: the parcel is withdrawn, the items can be edited again',
      factors: { source: 'manual (API)', delivery: 'home', product: 'simple', stock: 'in stock (10)', autoSend: 'off', path: 'new → confirmed → shipped (own delivery) → confirmed (back) → edited' },
      steps: ['Create an order of 2 units by hand, confirm it, mark it shipped (own delivery)', 'Try to change the quantity (refused: shipped)', '« Changer le statut » → « Confirmée (retour arrière) »', 'Change the quantity to 1', 'Open the order page'],
      expected: 'While shipped the items are locked. The way back to « Confirmée » is allowed while no courier picked the parcel up: the own-delivery parcel is cancelled, the delivery is « non envoyée » again, the stock stays out (8). The quantity can then be changed (stock 9).',
      spec: `${SPEC} §21 (« Confirmée (retour arrière) » from shipped), §1.2; client point row 37`,
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request);
      const o0 = await orderIn(request, 'shipped-own', { items: [{ productId: p.id, quantity: 2 }] });
      const locked = await patch(request, owner, o0.id, { items: [{ productId: p.id, quantity: 1 }] });
      const back = await move(request, owner, o0.id, 'confirmed');
      const o1 = await getOrder(request, owner, o0.id);
      const s1 = await stockOf(request, owner, p.id);
      const edit = await patch(request, owner, o0.id, { items: [{ productId: p.id, quantity: 1 }] });
      const o2 = await getOrder(request, owner, o0.id);
      const s2 = await stockOf(request, owner, p.id);
      rec.seen(`Shipped: items edit ${said(locked)}. Back to confirmed: ${said(back)} → ${facts(o1)}; parcels ${o1.shipments.map((s) => `${s.provider}/${s.status}`).join(', ')}; stock ${s1.stock}. Items edit again: ${said(edit)} → quantity ${o2.items[0]?.quantity}, stock ${s2.stock}.`);
      const page = await screen(browser, o0.id);
      const items = await editLink(page, 'edit-items');
      rec.seen(`Order page: ${linkText('« Modifier » of ARTICLES', items)}; history « ${(await block(page, 'history-block')).slice(0, 260)} ».`);
      await rec.shot(page, 'order-page');
      const c = new Checks()
        .ok('shipped: items edit refused', locked.status >= 400, said(locked), 'a refusal')
        .eq('back to confirmed', back.status < 300 ? 'accepted' : said(back), 'accepted')
        .eq('status', o1.status, 'confirmed')
        .eq('delivery status', o1.deliveryStatus, 'not_sent')
        .eq('own-delivery parcel', o1.shipments.map((s) => `${s.provider}/${s.status}`), ['manual/cancelled'])
        .eq('stock after the way back', s1.stock, 8)
        .eq('items edit after the way back', edit.status < 300 ? 'accepted' : said(edit), 'accepted')
        .eq('stock after the edit', s2.stock, 9)
        .eq('page: « Modifier » of ARTICLES', items.shown && items.enabled, true);
      judge(rec, c);
    },
  );

  /* =====================================================================================================================
   * 7. Forbidden moves: jumps that are not in the matrix, closed orders, the « no answer / callback » guard
   * ===================================================================================================================== */

  type Forbidden = { id: string; from: State; targets: string[]; codes: (to: string) => string[] };
  const transition = () => ['ORDER_INVALID_TRANSITION'];
  const FORBIDDEN: Forbidden[] = [
    { id: 'ORD-037', from: 'new', targets: ['returned', 'new'], codes: transition },
    { id: 'ORD-038', from: 'confirmed', targets: ['new', 'returned', 'confirmed'], codes: transition },
    { id: 'ORD-039', from: 'preparing', targets: ['new', 'confirmed', 'returned'], codes: transition },
    { id: 'ORD-040', from: 'shipped-own', targets: ['new', 'preparing', 'cancelled'], codes: transition },
    { id: 'ORD-041', from: 'delivered', targets: ['new', 'confirmed', 'preparing', 'shipped', 'cancelled'], codes: (to) => (to === 'shipped' ? ['DELIVERY_ORDER_DELIVERED', 'ORDER_INVALID_TRANSITION'] : ['ORDER_INVALID_TRANSITION']) },
    { id: 'ORD-042', from: 'cancelled', targets: ['new', 'confirmed', 'preparing', 'shipped', 'delivered', 'returned'], codes: (to) => (to === 'shipped' ? ['DELIVERY_ORDER_CANCELLED', 'ORDER_TERMINAL'] : ['ORDER_TERMINAL']) },
    { id: 'ORD-043', from: 'returned', targets: ['new', 'confirmed', 'preparing', 'shipped', 'delivered', 'cancelled'], codes: (to) => (to === 'shipped' ? ['DELIVERY_ORDER_RETURNED', 'ORDER_TERMINAL'] : ['ORDER_TERMINAL']) },
  ];
  for (const f of FORBIDDEN) {
    const closed = f.from === 'cancelled' || f.from === 'returned';
    wfCase(
      {
        id: f.id, area: 'orders', kind: 'workflow',
        title: `Forbidden moves from an order that is ${STATE_WORDS[f.from]}: ${f.targets.join(', ')}`,
        factors: { source: 'manual (API)', delivery: 'home', product: 'simple', stock: 'in stock (10)', autoSend: 'off', path: `${STATE_WORDS[f.from]} → ${f.targets.join(' / ')} (all forbidden)` },
        steps: [`Create an order of 1 unit by hand and bring it to « ${STATE_WORDS[f.from]} »`, `Ask for each of these statuses: ${f.targets.join(', ')}`, 'Read each answer; read the order and the stock again', 'Open the order page: « Changer le statut » and the menu'],
        expected: closed
          ? `Every move is refused with 422 « Commande clôturée. » (ORDER_TERMINAL; a readable « already ${f.from} » reason for the shipping move): a ${f.from} order is final. The order and the stock do not change. On the page « Changer le statut » is greyed with « Commande clôturée. ».`
          : `Every move is refused with 422 « Passage … impossible. » (ORDER_INVALID_TRANSITION${f.from === 'delivered' ? '; a readable « already delivered » reason for the shipping move' : ''}). The order and the stock do not change. On the page these statuses are not offered${f.from === 'delivered' ? ' (« Changer le statut » greyed; only « Marquer retournée » is left)' : ' by « Changer le statut »'}.`,
        spec: `${SPEC} §1.2 (matrix; other transitions ⇒ 422 ORDER_INVALID_TRANSITION; terminal ⇒ 422 ORDER_TERMINAL), §22 « Order closed »`,
      },
      async ({ browser, request, rec }) => {
        const p = await simple(request);
        const before = await orderIn(request, f.from, { items: [{ productId: p.id, quantity: 1 }] });
        const s0 = await stockOf(request, owner, p.id);
        const c = new Checks();
        const answers: string[] = [];
        for (const to of f.targets) {
          const r = await move(request, owner, before.id, to);
          answers.push(`→ ${to}: ${said(r)}`);
          c.eq(`→ ${to}: HTTP`, r.status, 422).oneOf(`→ ${to}: reason`, r.error?.code, f.codes(to));
        }
        const o = await getOrder(request, owner, before.id);
        const s1 = await stockOf(request, owner, p.id);
        rec.seen(`Order ${STATE_WORDS[f.from]} (${facts(before)}). ${answers.join(' ')}`);
        rec.seen(`After the tries: ${facts(o)}; stock ${s0.stock} → ${s1.stock}; history lines ${before.history.length} → ${o.history.length}.`);
        c.eq('status unchanged', o.status, before.status).eq('stock unchanged', s1.stock, s0.stock).eq('no new history line', o.history.length, before.history.length);
        const page = await screen(browser, before.id);
        const menu = await readMenu(page);
        const change = menuItem(menu, 'change_status');
        let offered: { value: string; label: string }[] = [];
        if (change && !change.disabled) offered = await statusChoices(page);
        rec.seen(`Order page: menu ${menuShort(menu)}. « Changer le statut » ${change ? (change.disabled ? 'greyed' : `offers: ${offered.map((x) => x.label).join(' | ')}`) : 'not in the menu'}.`);
        await rec.shot(page, 'order-page');
        const wrong = offered.filter((x) => f.targets.includes(x.value) && x.value !== before.status).map((x) => x.value);
        c.eq('page: forbidden statuses offered by « Changer le statut »', wrong, []);
        if (closed || f.from === 'delivered') c.ok('page: « Changer le statut » greyed or absent', !change || change.disabled, change ? (change.disabled ? 'greyed' : 'enabled') : 'absent', 'greyed or absent');
        if (closed) c.ok('page: reason « Commande clôturée. »', menu.reasons.some((r) => r.startsWith('Changer le statut') && r.includes('Commande clôturée.')), menu.reasons.filter((r) => r.startsWith('Changer le statut')).join(' / ') || 'no reason line');
        if (f.targets.includes('cancelled')) {
          const cancelItem = menuItem(menu, 'cancel');
          c.ok('page: « Annuler la commande » not offered or greyed', !cancelItem || cancelItem.disabled, cancelItem ? (cancelItem.disabled ? 'greyed' : 'enabled') : 'not offered', 'not offered or greyed');
        }
        judge(rec, c);
      },
    );
  }

  for (const guard of [
    { id: 'ORD-044', how: 'no answer', words: 'the shop called and nobody answered (« Sans réponse »)' },
    { id: 'ORD-045', how: 'callback', words: 'a call back is planned (« Rappel »)' },
  ] as const) {
    wfCase(
      {
        id: guard.id, area: 'orders', kind: 'workflow',
        title: `Confirmation guard « ${guard.how} »: a new order cannot jump to preparing / shipped / delivered before it is confirmed`,
        factors: { source: 'manual (API)', delivery: 'home', product: 'simple', stock: 'in stock (10)', autoSend: 'off', path: `new (${guard.how}) → preparing / shipped / delivered (forbidden) → confirmed → preparing` },
        steps: ['Create an order of 1 unit by hand', guard.how === 'no answer' ? 'Log a call « Sans réponse »' : 'Plan a call back in one hour', 'Ask for « En préparation », « Expédiée », « Livrée »', 'Open the order page and its menu', '« Confirmer », then « Préparer »'],
        expected: `While ${guard.words}, the three direct moves are refused: 422 « ${GUARD_SENTENCE} » (ORDER_CONFIRMATION_REQUIRED); the order stays « Nouvelle », the stock stays reserved. On the page « Préparer », « Marquer expédiée » and « Marquer livrée » are greyed with that sentence. « Confirmer » is allowed; after it « Préparer » works.`,
        spec: `${SPEC} §1.2 « Unconfirmed customer (journey J05v-1) », §1.3`,
      },
      async ({ browser, request, rec }) => {
        const p = await simple(request);
        const o0 = await mkOrder(request, owner, { items: [{ productId: p.id, quantity: 1 }] });
        const set = guard.how === 'no answer' ? await logCall(request, owner, o0.id, 'no_answer') : await api(request, owner, 'POST', `/orders/${o0.id}/callback`, { at: new Date(Date.now() + 3600_000).toISOString() });
        const o1 = await getOrder(request, owner, o0.id);
        const c = new Checks().eq('confirmation state', o1.confirmationStatus, guard.how === 'no answer' ? 'no_answer' : 'callback');
        const answers: string[] = [];
        for (const to of ['preparing', 'shipped', 'delivered']) {
          const r = await move(request, owner, o0.id, to);
          answers.push(`→ ${to}: ${said(r)}`);
          c.eq(`→ ${to}`, `${r.status} ${r.error?.code}`, '422 ORDER_CONFIRMATION_REQUIRED').eq(`→ ${to}: sentence`, r.error?.message, GUARD_SENTENCE);
        }
        const o2 = await getOrder(request, owner, o0.id);
        const st = await stockOf(request, owner, p.id);
        rec.seen(`${guard.how === 'no answer' ? 'Call « Sans réponse »' : 'Call back planned'}: ${said(set)} → confirmation ${o1.confirmationStatus}. ${answers.join(' ')} Order: ${facts(o2)}; stock ${st.stock} (reserved ${st.reserved}).`);
        const page = await screen(browser, o0.id);
        const menu = await readMenu(page);
        rec.seen(`Order page: menu ${menuShort(menu)}.`);
        await rec.shot(page, 'order-guarded');
        c.eq('status', o2.status, 'new').eq('stock on hand', st.stock, 10).eq('reserved', st.reserved, 1);
        for (const [key, label] of [['prepare', 'Préparer'], ['ship_manual', 'Marquer expédiée (manuel)'], ['deliver', 'Marquer livrée (auto-livraison)']] as const) {
          c.ok(`page: « ${label} » greyed with the sentence`, !!menuItem(menu, key)?.disabled && menu.reasons.some((r) => r.startsWith(label) && r.includes(GUARD_SENTENCE)), menu.reasons.find((r) => r.startsWith(label)) ?? (menuItem(menu, key) ? 'in the menu, not greyed' : 'not in the menu'));
        }
        const conf = await move(request, owner, o0.id, 'confirmed');
        const prep = await move(request, owner, o0.id, 'preparing');
        const o3 = await getOrder(request, owner, o0.id);
        rec.seen(`« Confirmer »: ${said(conf)}; then « Préparer »: ${said(prep)} → ${facts(o3)}.`);
        await openOrder(page, o0.id);
        await rec.shot(page, 'order-preparing');
        c.eq('« Confirmer »', conf.status < 300 ? 'accepted' : said(conf), 'accepted').eq('« Préparer » after the confirmation', prep.status < 300 ? 'accepted' : said(prep), 'accepted').eq('final status', o3.status, 'preparing').has('page: status pill', await page.locator('main').first().innerText(), 'EN PRÉPARATION');
        judge(rec, c);
      },
    );
  }

  /* =====================================================================================================================
   * 8. Client point « row 37 »: what can be changed at each status (items, client contact, address, note)
   * ===================================================================================================================== */

  type Row37 = { id: string; state: State; items: boolean; contact: boolean; address: boolean };
  const ROW37: Row37[] = [
    { id: 'ORD-046', state: 'new', items: true, contact: true, address: true },
    { id: 'ORD-047', state: 'confirmed', items: true, contact: true, address: true },
    { id: 'ORD-048', state: 'preparing', items: true, contact: true, address: true },
    { id: 'ORD-049', state: 'shipped-own', items: false, contact: true, address: true },
    { id: 'ORD-050', state: 'shipped-courier', items: false, contact: true, address: false },
    { id: 'ORD-051', state: 'delivered', items: false, contact: false, address: false },
    { id: 'ORD-052', state: 'cancelled', items: false, contact: false, address: false },
    { id: 'ORD-053', state: 'returned', items: false, contact: false, address: false },
  ];
  for (const row of ROW37) {
    const closed = ['delivered', 'cancelled', 'returned'].includes(row.state);
    const yes = (b: boolean) => (b ? 'can be changed' : 'locked');
    wfCase(
      {
        id: row.id, area: 'orders', kind: 'works', point: 'row 37',
        title: `What can be changed on an order that is ${STATE_WORDS[row.state]}: items, client contact, address, note`,
        factors: { source: 'manual (API)', delivery: 'home', product: 'simple', stock: 'in stock (10)', autoSend: 'off', path: STATE_WORDS[row.state], edit: 'items / client contact / address / note' },
        steps: [`Create an order of 1 unit by hand and bring it to « ${STATE_WORDS[row.state]} »`, 'Open the order page: read the three « Modifier » links (ARTICLES, contact, LIVRAISON), the sentence shown on a greyed one, the banner, the Actions menu', 'Through the API: change the quantity, the client name, the address (home → office), the note, and add a note', 'Read each answer'],
        expected: closed
          ? `The order is locked: items, client contact and address are refused (« Commande clôturée. ») and the page shows the banner « lecture seule » with no way to edit them (no link, or a greyed link that says why). Notes can still be written.`
          : `Items: ${yes(row.items)}. Client contact: ${yes(row.contact)}. Address: ${yes(row.address)}${row.state === 'shipped-own' ? ' (no courier parcel exists: the shop delivers itself)' : ''}${row.state === 'shipped-courier' ? ' (« Adresse verrouillée : annulez le colis d\'abord. »)' : ''}. Note: can be changed. On the page each « Modifier » link is enabled when the change is allowed${row.items ? '' : '; the greyed link of ARTICLES says in a sentence why the items are locked'}${row.address ? '' : ', and the greyed link of LIVRAISON says the address is locked by the parcel'}.`,
        spec: `client point row 37 (docs/audit/2026-12-20-workflow-test/00-known-points.md §2); ${SPEC} §21 « Address edit »; docs/specs/12-screen-states.md « Order page » ([RO] delivered / cancelled / returned, notes); docs/specs/11-error-catalogue.md`,
      },
      async ({ browser, request, rec }) => {
        const p = await simple(request);
        const o0 = await orderIn(request, row.state, { items: [{ productId: p.id, quantity: 1 }] });
        // 1. the page first (before anything is changed)
        const page = await screen(browser, o0.id);
        const lItems = await editLink(page, 'edit-items');
        const lContact = await editLink(page, 'edit-contact');
        const lAddress = await editLink(page, 'edit-address');
        const ban = await banner(page);
        const menu = await readMenu(page);
        rec.seen(`Order ${o0.number} ${STATE_WORDS[row.state]} (${facts(o0)}). Order page — ${linkText('« Modifier » of ARTICLES', lItems)}; ${linkText('« Modifier le contact »', lContact)}; ${linkText('« Modifier » of LIVRAISON', lAddress)}; banner « ${ban} ».`);
        rec.seen(`Actions menu: ${menuShort(menu)}.`);
        await rec.shot(page, 'order-page');
        // 2. the API
        const rItems = await patch(request, owner, o0.id, { items: [{ productId: p.id, quantity: 2 }] });
        const rContact = await patch(request, owner, o0.id, { clientName: 'Lina Saadi', clientPhone: uniquePhone() });
        const rAddress = await setAddress(request, owner, o0.id, 'office');
        const rNote = await patch(request, owner, o0.id, { notes: 'Livrer après 17 h' });
        const rAdd = await addNote(request, owner, o0.id, 'Cliente rappelée, d’accord');
        const o1 = await getOrder(request, owner, o0.id);
        rec.seen(`API — items: ${said(rItems)}; client contact: ${said(rContact)}; address: ${said(rAddress)}; note of the order: ${said(rNote)}; note added: ${said(rAdd)}.`);
        rec.seen(`Order after the tries: quantity ${o1.items[0]?.quantity}, client « ${o1.clientName} », office=${o1.address?.isStopdesk}, note « ${o1.notes ?? ''} », status ${o1.status}.`);
        await openOrder(page, o0.id);
        await rec.shot(page, 'order-after');
        const ok = (r: { status: number }) => r.status < 300;
        const c = new Checks()
          .eq('API: items', ok(rItems) ? 'changed' : 'refused', row.items ? 'changed' : 'refused')
          .eq('API: client contact', ok(rContact) ? 'changed' : 'refused', row.contact ? 'changed' : 'refused')
          .eq('API: address', ok(rAddress) ? 'changed' : 'refused', row.address ? 'changed' : 'refused')
          .eq('API: note of the order', ok(rNote) ? 'changed' : 'refused', 'changed')
          .eq('API: note added', ok(rAdd) ? 'added' : 'refused', 'added')
          .eq('order: quantity', o1.items[0]?.quantity, row.items ? 2 : 1)
          .eq('order: client name', o1.clientName, row.contact ? 'Lina Saadi' : o0.clientName)
          .eq('order: office delivery', o1.address?.isStopdesk, row.address)
          .eq('order: status unchanged', o1.status, o0.status);
        if (closed) {
          c.eq('API: reason for the items', rItems.error?.code, 'ORDER_TERMINAL')
            .eq('API: reason for the contact', rContact.error?.code, 'ORDER_TERMINAL')
            .eq('API: reason for the address', rAddress.error?.code, 'ORDER_TERMINAL')
            .has('page: banner', ban, 'lecture seule')
            .ok('page: items cannot be edited', !lItems.shown || !lItems.enabled, linkText('ARTICLES', lItems), 'no link or greyed')
            .ok('page: contact cannot be edited', !lContact.shown || !lContact.enabled, linkText('contact', lContact), 'no link or greyed')
            .ok('page: address cannot be edited', !lAddress.shown || !lAddress.enabled, linkText('LIVRAISON', lAddress), 'no link or greyed')
            .ok('page: a greyed link says why', [lItems, lContact, lAddress].filter((l) => l.shown && !l.enabled).every((l) => l.reason.length > 0), [lItems, lContact, lAddress].filter((l) => l.shown && !l.enabled).map((l) => `« ${l.reason} »`).join(' ') || 'no greyed link', 'a sentence on every greyed link');
        } else {
          c.eq('page: « Modifier » of ARTICLES enabled', lItems.shown && lItems.enabled, row.items)
            .eq('page: « Modifier le contact » enabled', lContact.shown && lContact.enabled, row.contact)
            .eq('page: « Modifier » of LIVRAISON enabled', lAddress.shown && lAddress.enabled, row.address);
          if (!row.items) c.ok('page: the greyed link of ARTICLES says why (items, shipping)', /rticles/.test(lItems.reason), `« ${lItems.reason} »`, 'a sentence about the items');
          if (!row.address) c.eq('API: reason for the address', `${rAddress.status} ${rAddress.error?.code}`, '409 COURIER_ADDRESS_LOCKED').eq('API: sentence for the address', rAddress.error?.message, "Adresse verrouillée : annulez le colis d'abord.").has('page: the greyed link of LIVRAISON says the address is locked', lAddress.reason, 'Adresse verrouillée');
        }
        if (!row.items && !closed) rec.note(`Items locked: the API sentence is « ${rItems.error?.message} » (${rItems.status} ${rItems.error?.code}) — status names in English and the same status twice; the page link says « ${lItems.reason} ».`);
        judge(rec, c);
      },
    );
  }

  wfCase(
    {
      id: 'ORD-054', area: 'orders', kind: 'question', point: 'row 37',
      title: 'Row 37, the odd message: the items editor is open on the page while the order gets shipped — what does « Enregistrer » say?',
      factors: { source: 'manual (API), edited in the browser', delivery: 'home', product: 'simple', stock: 'in stock (10)', autoSend: 'off', path: 'preparing (editor open) → shipped by a colleague → save the items', edit: 'items' },
      steps: ['Create an order of 1 unit by hand, confirm, prepare', 'Open the order page and click « Modifier » in ARTICLES (the editor is open)', 'Meanwhile a colleague marks the order shipped (API)', 'Press « + » and « Enregistrer »', 'Read the message shown in ARTICLES'],
      expected: 'Nothing asserted: the save must be refused (items are locked once shipped); this case records the exact sentence the member reads, because the client found one of these messages odd.',
      spec: 'client point row 37 (docs/audit/2026-12-20-workflow-test/00-known-points.md §2: « the message for locked items can read oddly »)',
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request);
      const o0 = await orderIn(request, 'preparing', { items: [{ productId: p.id, quantity: 1 }] });
      const page = await screen(browser, o0.id);
      await page.getByTestId('edit-items').click();
      await expect(page.getByTestId('save-items')).toBeVisible();
      const shipped = await move(request, owner, o0.id, 'shipped');
      await page.waitForTimeout(2500); // the page hears about the change (live refresh) or not: both are real situations
      const stillOpen = (await page.getByTestId('save-items').count()) > 0;
      let message = '';
      let conflict = '';
      if (stillOpen) {
        await page.getByTestId('items-block').getByRole('button', { name: 'Augmenter la quantité' }).first().click();
        await page.getByTestId('save-items').click();
        const alert = page.getByTestId('items-block').getByRole('alert').first();
        const dialog = page.getByRole('dialog').filter({ hasText: /Modifié par/ });
        await expect(alert.or(dialog)).toBeVisible({ timeout: 20_000 }).catch(() => undefined);
        if (await dialog.isVisible().catch(() => false)) {
          conflict = (await dialog.innerText()).replace(/\s+/g, ' ');
          await rec.shot(page, 'conflict-dialog');
          await page.getByRole('button', { name: 'Recharger' }).click();
          await page.waitForTimeout(1500);
          if ((await page.getByTestId('save-items').count()) > 0) {
            await page.getByTestId('save-items').click();
            await expect(alert).toBeVisible({ timeout: 20_000 }).catch(() => undefined);
          }
        }
        message = ((await alert.innerText({ timeout: 5000 }).catch(() => '')) ?? '').replace(/\s+/g, ' ');
      }
      const o1 = await getOrder(request, owner, o0.id);
      rec.seen(`Colleague ships the order: ${said(shipped)}. Editor still open afterwards: ${stillOpen ? 'yes' : 'no (the page closed it)'}.${conflict ? ` First « Enregistrer »: dialog « ${conflict.slice(0, 200)} », then « Recharger ».` : ''} Message in ARTICLES after « Enregistrer »: « ${message} ». Order: quantity ${o1.items[0]?.quantity}, ${facts(o1)}.`);
      await rec.shot(page, 'items-message');
      const direct = await patch(request, owner, o0.id, { items: [{ productId: p.id, quantity: 2 }] });
      rec.seen(`The same change through the API: ${said(direct)}.`);
      rec.note(`Sentence read by the member when saving items of a shipped order: « ${message || '(no message on the page)'} »; sentence of the API: « ${direct.error?.message ?? ''} ».`);
    },
  );

  /* =====================================================================================================================
   * 9. Client point « row 37 · PV-01 R2 »: the quantity of an open order against ITS OWN reservation
   * ===================================================================================================================== */

  /** On the order page: « Modifier » in ARTICLES, press « + » `times` times, « Enregistrer ». Returns what the page said. */
  const raiseOnPage = async (page: Page, times: number): Promise<{ saved: boolean; message: string; editor: string }> => {
    await page.getByTestId('edit-items').click();
    const plus = page.getByTestId('items-block').getByRole('button', { name: 'Augmenter la quantité' }).first();
    for (let i = 0; i < times; i++) await plus.click();
    const editor = await block(page, 'items-block');
    await page.getByTestId('save-items').click();
    const alert = page.getByTestId('items-block').getByRole('alert').first();
    await expect
      .poll(async () => (await page.getByTestId('save-items').count()) === 0 || (await alert.isVisible().catch(() => false)), { timeout: 30_000 })
      .toBe(true);
    const saved = (await page.getByTestId('save-items').count()) === 0;
    const message = saved ? '' : ((await alert.innerText({ timeout: 5000 }).catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
    return { saved, message, editor };
  };

  wfCase(
    {
      id: 'ORD-055', area: 'orders', kind: 'works', point: 'row 37 · PV-01 R2',
      title: 'Open order holding 5 of the 8 units in stock: raising ITS quantity from 5 to 8 is accepted (API, and « Modifier » on the order page)',
      factors: { source: 'manual (API), edited through the API and in the browser', delivery: 'home', product: 'simple (1 000 DA)', stock: '8, of which 5 reserved by this same order', autoSend: 'off', path: 'new (5 units) → edited to 8 units', edit: 'quantity' },
      steps: ['Create a product with 8 in stock and an order of 5 units by hand (it stays « Nouvelle »)', 'Change the quantity of THAT order from 5 to 8 through the API', 'Same set-up on a second product: open the order page, « Modifier » in ARTICLES, press « + » three times, « Enregistrer »', 'Read the answer, the message shown, the stock and the reservation'],
      expected: 'Both edits are accepted: the 5 units already reserved belong to the same order, so 8 units are available to it (no « only 3 left »). The order has 8 units, the stock on hand stays 8 with 8 reserved, no stock movement, the total follows (8 000 DA, home delivery free from 5 000 DA).',
      spec: `PV-01 R2 (client point row 37, case 1); ${SPEC} §3 « Order created » (available = stock − what the OTHER new orders hold; item edits of a new order only re-check the reservation)`,
    },
    async ({ browser, request, rec }) => {
      const c = new Checks();
      // through the API
      const p1 = await simple(request, { name: 'Savon noir', price: 1000, stock: 8 });
      const a = await mkOrder(request, owner, { items: [{ productId: p1.id, quantity: 5 }] });
      const held = await stockOf(request, owner, p1.id);
      const r = await patch(request, owner, a.id, { items: [{ productId: p1.id, quantity: 8 }] });
      const a1 = await getOrder(request, owner, a.id);
      const s1 = await stockOf(request, owner, p1.id);
      rec.seen(`API — order ${a.number} holds 5 of 8 (stock ${held.stock}, reserved ${held.reserved}); line figures shown to the order: ${JSON.stringify(a.items[0]?.stock)}. Quantity 5 → 8: ${said(r)} → quantity ${a1.items[0]?.quantity}, total ${a1.total}; stock ${s1.stock}, reserved ${s1.reserved}; movements ${movesText(await movementsOf(request, owner, p1.id))}.`);
      c.eq('API: answer', r.status < 300 ? 'accepted' : said(r), 'accepted').eq('API: quantity', a1.items[0]?.quantity, 8).eq('API: stock on hand', s1.stock, 8).eq('API: reserved', s1.reserved, 8).eq('API: total', a1.total, 8000);
      // through the order page
      const p2 = await simple(request, { name: 'Huile argan', price: 1000, stock: 8 });
      const b = await mkOrder(request, owner, { items: [{ productId: p2.id, quantity: 5 }] });
      const page = await screen(browser, b.id);
      const ui = await raiseOnPage(page, 3);
      await rec.shot(page, 'after-save');
      const b1 = await getOrder(request, owner, b.id);
      const s2 = await stockOf(request, owner, p2.id);
      rec.seen(`Order page — order ${b.number} holds 5 of 8. Editor with 8 units: « ${ui.editor.slice(0, 260)} ». « Enregistrer »: ${ui.saved ? 'saved, no message' : `refused, message shown « ${ui.message} »`}. Order: quantity ${b1.items[0]?.quantity}, total ${b1.total}; stock ${s2.stock}, reserved ${s2.reserved}.`);
      c.eq('page: saved', ui.saved ? 'saved' : `refused « ${ui.message} »`, 'saved').eq('page: quantity', b1.items[0]?.quantity, 8).eq('page: stock on hand', s2.stock, 8).eq('page: reserved', s2.reserved, 8).eq('page: movements', orderMoves(await movementsOf(request, owner, p2.id)).length, 0);
      judge(rec, c);
    },
  );

  wfCase(
    {
      id: 'ORD-056', area: 'orders', kind: 'workflow', point: 'row 37 · PV-01 R2',
      title: 'Open order holding 5 of the 8 units in stock: raising its quantity to 9 is refused (only 8 exist)',
      factors: { source: 'manual (API), edited through the API and in the browser', delivery: 'home', product: 'simple (1 000 DA)', stock: '8, of which 5 reserved by this same order', autoSend: 'off', path: 'new (5 units) → edit to 9 units refused', edit: 'quantity' },
      steps: ['Create a product with 8 in stock and an order of 5 units by hand', 'Change the quantity of that order to 9 through the API', 'On the order page: « Modifier », press « + » four times, « Enregistrer »', 'Read the answers and the message shown'],
      expected: 'Refused both ways: « Stock insuffisant pour … (8). » (422 ORDER_INSUFFICIENT_STOCK, available 8 — the 8 units that exist, the order\'s own 5 included). The order keeps 5 units and its reservation of 5; the page keeps the editor open with the message.',
      spec: `PV-01 R2 (neighbour case); ${SPEC} §3 « Order created » (else 422 ORDER_INSUFFICIENT_STOCK {available})`,
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request, { name: 'Savon noir', price: 1000, stock: 8 });
      const o = await mkOrder(request, owner, { items: [{ productId: p.id, quantity: 5 }] });
      const r = await patch(request, owner, o.id, { items: [{ productId: p.id, quantity: 9 }] });
      const page = await screen(browser, o.id);
      const ui = await raiseOnPage(page, 4);
      await rec.shot(page, 'after-save');
      const o1 = await getOrder(request, owner, o.id);
      const st = await stockOf(request, owner, p.id);
      rec.seen(`API — quantity 5 → 9: ${said(r)} params ${JSON.stringify(r.error?.params ?? {})} details ${JSON.stringify(r.error?.details ?? {})}.`);
      rec.seen(`Order page — « + » four times then « Enregistrer »: ${ui.saved ? 'saved, no message' : `refused, message shown « ${ui.message} »`}. Order: quantity ${o1.items[0]?.quantity}; stock ${st.stock}, reserved ${st.reserved}.`);
      const c = new Checks()
        .eq('API: answer', `${r.status} ${r.error?.code}`, '422 ORDER_INSUFFICIENT_STOCK')
        .eq('API: available', r.error?.params?.available, 8)
        .eq('page: saved', ui.saved, false)
        .has('page: message', ui.message, /Stock insuffisant .*\(8\)/)
        .eq('quantity kept', o1.items[0]?.quantity, 5)
        .eq('stock on hand', st.stock, 8)
        .eq('reserved', st.reserved, 5);
      judge(rec, c);
    },
  );

  wfCase(
    {
      id: 'ORD-057', area: 'orders', kind: 'workflow', point: 'row 37 · PV-01 R2',
      title: 'Open order holding 5 of the 8 units while ANOTHER open order holds 2: raising the first to 8 is refused (6 available to it)',
      factors: { source: 'manual (API), edited through the API and in the browser', delivery: 'home', product: 'simple (1 000 DA)', stock: '8: 5 reserved by this order, 2 by another open order', autoSend: 'off', path: 'new (5 units) → edit to 8 units refused → edit to 6 accepted', edit: 'quantity' },
      steps: ['Create a product with 8 in stock, order A of 5 units and order B of 2 units (both « Nouvelle »)', 'Change the quantity of A to 8 through the API', 'On the page of A: « Modifier », press « + » three times, « Enregistrer »', 'Change the quantity of A to 6 through the API', 'Read the answers, the message shown, the reservation'],
      expected: 'To 8: refused both ways, « Stock insuffisant pour … (6). » (422, 8 in stock, 2 reserved by the other order, 6 free for this one). A keeps 5 units. To 6: accepted — the stock on hand stays 8 with 8 reserved (6 + 2).',
      spec: `PV-01 R2 (neighbour case); ${SPEC} §3 « Order created » (available = stock − what the other new orders hold)`,
    },
    async ({ browser, request, rec }) => {
      const p = await simple(request, { name: 'Savon noir', price: 1000, stock: 8 });
      const a = await mkOrder(request, owner, { items: [{ productId: p.id, quantity: 5 }], name: 'Client A Premier' });
      const b = await mkOrder(request, owner, { items: [{ productId: p.id, quantity: 2 }], name: 'Client B Second' });
      const r = await patch(request, owner, a.id, { items: [{ productId: p.id, quantity: 8 }] });
      const page = await screen(browser, a.id);
      const itemsShown = await block(page, 'items-block');
      const ui = await raiseOnPage(page, 3);
      await rec.shot(page, 'after-save');
      const a1 = await getOrder(request, owner, a.id);
      const mid = await stockOf(request, owner, p.id);
      const six = await patch(request, owner, a.id, { items: [{ productId: p.id, quantity: 6 }] });
      const a2 = await getOrder(request, owner, a.id);
      const end = await stockOf(request, owner, p.id);
      rec.seen(`A (${a.number}) holds 5, B (${b.number}) holds 2, stock 8. API — A to 8: ${said(r)} details ${JSON.stringify(r.error?.details ?? {})}.`);
      rec.seen(`Page of A — ARTICLES before editing: « ${itemsShown.slice(0, 200)} ». « + » three times then « Enregistrer »: ${ui.saved ? 'saved, no message' : `refused, message shown « ${ui.message} »`}. A keeps ${a1.items[0]?.quantity}; stock ${mid.stock}, reserved ${mid.reserved}.`);
      rec.seen(`API — A to 6: ${said(six)} → quantity ${a2.items[0]?.quantity}; stock ${end.stock}, reserved ${end.reserved}.`);
      const c = new Checks()
        .eq('API to 8: answer', `${r.status} ${r.error?.code}`, '422 ORDER_INSUFFICIENT_STOCK')
        .eq('API to 8: available', r.error?.params?.available, 6)
        .eq('API to 8: figures (in stock / reserved by others / free)', [r.error?.details?.physical, r.error?.details?.reserved, r.error?.details?.free], [8, 2, 6])
        .eq('page to 8: saved', ui.saved, false)
        .has('page to 8: message', ui.message, /Stock insuffisant .*\(6\)/)
        .eq('A keeps', a1.items[0]?.quantity, 5)
        .eq('reserved after the refusals', mid.reserved, 7)
        .eq('API to 6: answer', six.status < 300 ? 'accepted' : said(six), 'accepted')
        .eq('A after', a2.items[0]?.quantity, 6)
        .eq('stock on hand', end.stock, 8)
        .eq('reserved at the end', end.reserved, 8);
      judge(rec, c);
    },
  );

  /* =====================================================================================================================
   * 10. Client point « row 80 · PV-01 R3 »: an imported order must behave like any other order
   * ===================================================================================================================== */

  /** What is compared between the imported order and its hand-made twin at one step (everything but ids, numbers and the source). */
  const twinFacts = (o: Order, st: { stock: number | null; reserved: number }, mv: string) => ({
    status: o.status,
    confirmation: o.confirmationStatus,
    payment: `${o.paymentStatus} ${o.amountPaid}/${o.total}`,
    delivery: o.deliveryStatus,
    fee: o.deliveryFee,
    stock: `${st.stock} on hand, ${st.reserved} reserved`,
    movements: mv,
    parcels: o.shipments.map((s) => `${s.provider === 'manual' ? 'own' : 'courier'}/${s.status}`).join(', ') || 'none',
    actions: o.actions.map((x) => `${x.key}${x.enabled ? '' : `(greyed ${x.reasonCode})`}`).join(' '),
  });
  type Twin = ReturnType<typeof twinFacts>;
  const differences = (step: string, imp: Twin, man: Twin) => (Object.keys(imp) as (keyof Twin)[]).filter((k) => String(imp[k]) !== String(man[k])).map((k) => `${step} · ${k}: imported « ${imp[k]} » / manual « ${man[k]} »`);
  const snapshot = async (request: APIRequestContext, id: string, productId: string) => {
    const o = await getOrder(request, owner, id);
    return { o, f: twinFacts(o, await stockOf(request, owner, productId), movesText(await movementsOf(request, owner, productId))) };
  };
  /** One imported order (home delivery, 2 units) and its hand-made twin on another product with the same stock and price. */
  const twins = async (request: APIRequestContext, page: Page, rec: Recorder) => {
    const pi = await simple(request, { name: 'Caftan brodé', price: 2000, stock: 10 });
    const pm = await simple(request, { name: 'Caftan brodé', price: 2000, stock: 10 });
    const phone = uniquePhone();
    const preview = await importFile(page, ['clientName,phone,wilaya,commune,address,items,note', `Karima Ziani,${phone},16,${commune16.nameFr},"${HOME_ADDRESS}",${pi.sku}×2,`].join('\n'));
    const imp = await importedOrder(request, phone);
    rec.seen(`Import preview: « ${preview.slice(0, 160)} ». Imported order: ${imp ? `${imp.number} (${facts(imp)})` : 'none'}.`);
    expect(imp, 'the imported order').not.toBeNull();
    const man = await mkOrder(request, owner, { items: [{ productId: pm.id, quantity: 2 }], delivery: 'home', name: 'Karima Ziani' });
    return { pi, pm, imp: imp!, man };
  };

  wfCase(
    {
      id: 'ORD-058', area: 'orders', kind: 'works', point: 'row 80 · PV-01 R3',
      title: 'An imported order lives like a hand-made one: reserved while new, confirmed, sent to the courier, delivered and paid',
      factors: { source: 'import (CSV file) compared with manual (API)', delivery: 'home', product: 'simple', stock: 'in stock (10)', autoSend: 'off', path: 'new → confirmed → sent to the fake courier (shipped) → delivered by the courier' },
      steps: ['Import a CSV row (2 units, home delivery); create the same order by hand on a twin product', 'For both: read the order while « Nouvelle », confirm, send to the fake courier, mark the parcel delivered', 'After each step compare the two orders: status, stock, reservation, movements, payment, actions offered', 'Open the imported order page'],
      expected: 'The imported order behaves like the hand-made one at every step: 2 units reserved while new (no movement), the units leave at the confirmation (10 → 8, one movement « Commande confirmée »), the courier parcel makes it « Expédiée », the delivery makes it « Livrée » and paid in full (cash at delivery). The same actions are offered at each step. The only differences are the source label (« IMPORT ») and, when the file gives one, the order date.',
      spec: `PV-01 R3 (client point row 80: « an imported order must behave like an order coming from Messenger »); ${SPEC} §21 « Import orders », §1.2, §3`,
    },
    async ({ browser, request, rec }) => {
      const page = await userPage(browser, owner);
      const { pi, pm, imp, man } = await twins(request, page, rec);
      const diffs: string[] = [];
      const c = new Checks();
      const step = async (name: string) => {
        const i = await snapshot(request, imp.id, pi.id);
        const m = await snapshot(request, man.id, pm.id);
        rec.seen(`${name} — imported: ${JSON.stringify(i.f)}`);
        diffs.push(...differences(name, i.f, m.f));
        return { i, m };
      };
      const s0 = await step('NEW');
      const minutes = Math.abs(new Date((s0.i.o as unknown as { orderedAt: string }).orderedAt).getTime() - new Date((s0.m.o as unknown as { orderedAt: string }).orderedAt).getTime()) / 60_000;
      rec.seen(`Order date: imported ${(s0.i.o as unknown as { orderedAt: string }).orderedAt}, manual ${(s0.m.o as unknown as { orderedAt: string }).orderedAt} (${minutes.toFixed(1)} min apart; the file had no date column). Source: imported « ${s0.i.o.source.source} », manual « ${s0.m.o.source.source} ».`);
      c.eq('new: status', s0.i.f.status, 'new').eq('new: stock', s0.i.f.stock, '10 on hand, 2 reserved').eq('new: movements', s0.i.f.movements, 'none').eq('new: fee', s0.i.f.fee, FEE.home).eq('source', s0.i.o.source.source, 'import').ok('order date = the import time (no date in the file)', minutes < 5, `${minutes.toFixed(1)} min from the twin`, 'within 5 minutes');
      for (const id of [imp.id, man.id]) await walk(request, owner, id, ['confirmed']);
      const s1 = await step('CONFIRMED');
      c.eq('confirmed: status', s1.i.f.status, 'confirmed').eq('confirmed: stock', s1.i.f.stock, '8 on hand, 0 reserved').eq('confirmed: movements', s1.i.f.movements, 'out -2 order_created');
      for (const id of [imp.id, man.id]) {
        await sendOrder(request, owner, id, courier.id);
        await until(() => getOrder(request, owner, id), (x) => x.status === 'shipped');
      }
      const s2 = await step('SENT TO THE COURIER');
      c.eq('sent: status', s2.i.f.status, 'shipped').eq('sent: parcel', s2.i.f.parcels, 'courier/sent');
      for (const o of [s2.i.o, s2.m.o]) {
        const parcel = o.shipments.find((s) => s.provider !== 'manual');
        if (parcel) await api(request, owner, 'POST', `/shipments/${parcel.id}/mark-delivered`, {});
        await until(() => getOrder(request, owner, o.id), (x) => x.status === 'delivered', { timeoutMs: 30_000 });
      }
      const s3 = await step('DELIVERED');
      c.eq('delivered: status', s3.i.f.status, 'delivered').eq('delivered: payment', s3.i.f.payment, 'paid 4400/4400').eq('delivered: stock', s3.i.f.stock, '8 on hand, 0 reserved');
      await openOrder(page, imp.id);
      const text = (await page.locator('main').first().innerText()).replace(/\s+/g, ' ');
      rec.seen(`Imported order page: « ${text.slice(0, 200)} ».`);
      await rec.shot(page, 'imported-order');
      rec.seen(`Differences with the hand-made twin (source label left out): ${diffs.length ? diffs.join(' ; ') : 'none at any step'}.`);
      c.eq('differences with the hand-made order', diffs, []).has('page: source pill', text, 'IMPORT').has('page: status pill', text, 'LIVRÉE');
      judge(rec, c);
    },
  );

  wfCase(
    {
      id: 'ORD-059', area: 'orders', kind: 'works', point: 'row 80 · PV-01 R3',
      title: 'An imported order cancelled while new, and another after confirmation: the stock is released like for a hand-made order',
      factors: { source: 'import (CSV file) compared with manual (API)', delivery: 'home', product: 'simple', stock: 'in stock (10)', autoSend: 'off', path: 'new → cancelled; new → confirmed → cancelled' },
      steps: ['Import a CSV row (2 units, home delivery); create the same order by hand on a twin product', 'Cancel both while « Nouvelle » and compare', 'Import a second row and create its twin, confirm both, cancel both and compare', 'Open the cancelled imported order'],
      expected: 'Cancelled while new: the reservation is released (stock 10, reserved 0), no movement, nothing to collect. Cancelled after the confirmation: the 2 units come back (10) with a movement « Commande annulée ». At every step the imported order and the hand-made one show the same status, stock, movements and actions.',
      spec: `PV-01 R3 (client point row 80); ${SPEC} §3 « Order → cancelled », §21 « Import orders »`,
    },
    async ({ browser, request, rec }) => {
      const page = await userPage(browser, owner);
      const diffs: string[] = [];
      const c = new Checks();
      // cancelled while new
      const t1 = await twins(request, page, rec);
      for (const id of [t1.imp.id, t1.man.id]) expect((await cancel(request, owner, id)).status).toBeLessThan(300);
      const i1 = await snapshot(request, t1.imp.id, t1.pi.id);
      const m1 = await snapshot(request, t1.man.id, t1.pm.id);
      rec.seen(`CANCELLED WHILE NEW — imported: ${JSON.stringify(i1.f)}`);
      diffs.push(...differences('CANCELLED WHILE NEW', i1.f, m1.f));
      c.eq('new → cancelled: status', i1.f.status, 'cancelled').eq('new → cancelled: stock', i1.f.stock, '10 on hand, 0 reserved').eq('new → cancelled: movements', i1.f.movements, 'none').eq('new → cancelled: left to collect', i1.o.remaining, 0);
      // cancelled after the confirmation
      const t2 = await twins(request, page, rec);
      for (const id of [t2.imp.id, t2.man.id]) await walk(request, owner, id, ['confirmed']);
      for (const id of [t2.imp.id, t2.man.id]) expect((await cancel(request, owner, id)).status).toBeLessThan(300);
      const i2 = await snapshot(request, t2.imp.id, t2.pi.id);
      const m2 = await snapshot(request, t2.man.id, t2.pm.id);
      rec.seen(`CANCELLED AFTER CONFIRMATION — imported: ${JSON.stringify(i2.f)}`);
      diffs.push(...differences('CANCELLED AFTER CONFIRMATION', i2.f, m2.f));
      c.eq('confirmed → cancelled: status', i2.f.status, 'cancelled').eq('confirmed → cancelled: stock', i2.f.stock, '10 on hand, 0 reserved').eq('confirmed → cancelled: movements', i2.f.movements, 'out -2 order_created, return +2 order_cancelled');
      await openOrder(page, t2.imp.id);
      const text = (await page.locator('main').first().innerText()).replace(/\s+/g, ' ');
      await rec.shot(page, 'imported-cancelled');
      rec.seen(`Differences with the hand-made twins: ${diffs.length ? diffs.join(' ; ') : 'none'}.`);
      c.eq('differences with the hand-made orders', diffs, []).has('page: status pill', text, 'ANNULÉE').has('page: source pill', text, 'IMPORT');
      judge(rec, c);
    },
  );
});
