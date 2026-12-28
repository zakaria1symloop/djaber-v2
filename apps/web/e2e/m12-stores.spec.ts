// CDC §8.4 — Settings › Intégrations › Boutiques & ERP on the REAL API and worker. The shop is a small HTTP server of this
// test that speaks the plugins' signed protocol (docs/specs/16-store-connectors.md §3); the real WooCommerce, PrestaShop and
// Odoo are driven by `tools/qa/stores-lab/run.mjs`. AT-STORE-10…12 (Sage, languages and rights: `m12-stores-files.spec.ts`).
import { createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect as baseExpect, test, type APIRequestContext, type Page } from '@playwright/test';
import { expectNoA11yViolations } from './support/a11y';
import { API, apiReady, createAccount, type Account } from './support/m1';
import { expectNoHorizontalOverflow, openPage, signIn, toastOf } from './support/m4-agents';
import { realGet } from './support/m4-real';
import { uniquePhone } from './support/m5-orders';

test.describe.configure({ mode: 'serial', timeout: 120_000 });
const expect = baseExpect.configure({ timeout: 25_000 });
test.use({ viewport: { width: 1440, height: 1000 } });

const URL_ = '/fr/settings/integrations/stores';
const sign = (secret: string, raw: string) => {
  const t = Math.floor(Date.now() / 1000);
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;
};
const card = (page: Page) => page.getByTestId('stores-card');
const detail = (page: Page) => page.getByTestId('store-detail');
const rowAction = async (page: Page, name: string, action: string) => {
  await page.getByTestId('store-row').filter({ hasText: name }).getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('menuitem', { name: action }).click();
};

let owner: Account;
let server: Server;
let shopUrl = '';
let key: { u: string; c: string; s: string };
const orders: Record<string, any>[] = [];
let announced = false;

test.beforeAll(async ({ request }) => {
  test.skip(!(await apiReady(request)), 'API not reachable');
  owner = await createAccount(request, { prefix: 'm12stores', finishOnboarding: true });
  const product = { id: '7', sku: 'WEB-7', name: 'Montre du site', description: '', price: 4200, oldPrice: null, stock: 12, weightGrams: null, active: true, images: [], variants: [] };
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const b = JSON.parse(raw || '{}');
      const [t, v1] = String(req.headers['x-djaber-signature']).split(',').map((x) => x.split('=')[1]!);
      const good = createHmac('sha256', key.s).update(`${t}.${raw}`).digest('hex') === v1;
      const taken = Object.fromEntries(orders.map((o) => [o.id, { 7: 1 }]));
      const data =
        b.action === 'identify' ? { name: 'Montres DZ', version: 'WooCommerce 9.4', currency: 'DZD' }
        : b.action === 'changes' ? { cursor: `c${Date.now()}`, more: false, products: b.cursor ? [] : [product], orders: announced ? orders : [] }
        : b.action === 'snapshot' ? { stock: { 7: product.stock }, taken, behind: false }
        : b.action === 'stock' ? { results: b.moves.map((m: any) => ((product.stock += m.delta), { unit: m.unit, ok: true })) }
        : b.action === 'products' ? { products: [product] }
        : b.action === 'orders' ? { orders }
        : b.action === 'order' ? { id: '900', number: '900', state: b.order.state }
        : { state: b.state };
      res.writeHead(good ? 200 : 401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(good ? { ok: true, data } : { ok: false, error: { code: 'auth' } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  shopUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
test.afterAll(async () => {
  await new Promise((r) => (server ? server.close(r) : r(null)));
});

/** What the plugin does when the key is pasted. */
const hello = async (request: APIRequestContext) => {
  const raw = JSON.stringify({ url: shopUrl, name: 'Montres DZ', version: 'WooCommerce 9.4', currency: 'DZD' });
  const r = await request.post(`${API}/store-sync/hello`, { headers: { 'Content-Type': 'application/json', 'x-djaber-connection': key.c, 'x-djaber-signature': sign(key.s, raw) }, data: Buffer.from(raw) });
  expect(r.ok(), await r.text()).toBeTruthy();
};

test('AT-STORE-10 connect a WooCommerce shop: empty state, checks of the form, key once with its steps and file, waiting, then connected with its product', async ({ page, request }) => {
  await signIn(page, owner);
  await openPage(page, URL_, () => card(page));
  await expect(card(page)).toContainText('Aucune boutique connectée');
  await expectNoA11yViolations(page);
  await page.getByTestId('store-create').click();
  const dlg = page.getByTestId('store-dialog');
  await expect(dlg).toBeVisible();
  for (const k of ['WooCommerce', 'PrestaShop', 'Odoo', 'Sage']) await expect(dlg.getByRole('radio', { name: k })).toBeVisible();
  await page.getByTestId('store-submit').click();
  await expect(dlg.getByRole('alert').first()).toBeVisible();
  await dlg.getByRole('radio', { name: 'Odoo' }).click();
  await expect(page.getByTestId('store-odoo')).toBeVisible();
  await dlg.getByRole('radio', { name: 'WooCommerce' }).click();
  await expect(page.getByTestId('store-odoo')).toHaveCount(0);
  await page.getByTestId('store-name').fill('Site montres');
  await expectNoA11yViolations(page);
  await page.getByTestId('store-submit').click();
  const text = await page.getByTestId('store-key').locator('[data-secret]').innerText();
  expect(text).toMatch(/^DJ1\./);
  key = JSON.parse(Buffer.from(text.slice(4), 'base64url').toString());
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('store-key-plugin').click()]);
  expect(file.suggestedFilename()).toBe('djaber-woocommerce.zip');
  await page.getByTestId('store-key-done').click();
  await expect(page.getByTestId('store-row')).toHaveAttribute('data-status', 'pending');
  await expect(detail(page)).toContainText('À terminer dans la boutique');
  await expect(page.getByTestId('store-plugin-file')).toBeVisible();
  await hello(request);
  await expect(page.getByTestId('store-row')).toHaveAttribute('data-status', 'active');
  await expect(detail(page)).toContainText('Montres DZ');
  await expect.poll(async () => (await realGet<any[]>(request, owner, '/products')).map((p) => p.name)).toEqual(['Montre du site']);
  await expect(detail(page)).toContainText('Aucun problème');
  await detail(page).getByRole('radio', { name: 'Historique' }).or(detail(page).getByRole('button', { name: 'Historique' })).or(detail(page).getByRole('tab', { name: 'Historique' })).first().click();
  await expect(page).toHaveURL(/view=runs/);
  await expect(page.getByTestId('store-runs')).toContainText('1 produit(s) créé(s)');
  await expectNoHorizontalOverflow(page);
});

test('AT-STORE-11 a refused order is shown with its reason and can be ignored; a good one arrives and its page names the shop', async ({ page, request }) => {
  const base = { state: 'open', createdAt: new Date().toISOString(), address: { wilaya: 'Alger', commune: 'Bab Ezzouar', street: 'Rue 1' }, shipping: 400, paid: false, note: '', lines: [{ productId: '7', variantId: null, sku: 'WEB-7', name: 'Montre du site', quantity: 1, total: 4200, taken: 1 }], djaberId: null };
  orders.push({ ...base, id: '51', number: '51', client: { name: 'Sans numéro', phone: '12', email: '' } }, { ...base, id: '52', number: '52', client: { name: 'Lina Cherif', phone: uniquePhone(), email: '' } });
  announced = true;
  await signIn(page, owner);
  await openPage(page, URL_, () => card(page));
  await rowAction(page, 'Site montres', 'Synchroniser maintenant');
  await expect(toastOf(page, 'Synchronisation demandée')).toBeVisible();
  const issue = page.getByTestId('store-issue');
  await expect(issue).toHaveCount(1);
  await expect(issue).toContainText('51');
  await expect(issue).not.toContainText('validation.');
  await expectNoA11yViolations(page);
  await page.getByTestId('store-issue-ignore').click();
  await expect(issue).toHaveCount(0);
  await expect.poll(async () => (await realGet<any[]>(request, owner, '/orders')).length).toBe(1);
  const [o] = await realGet<{ id: string }[]>(request, owner, '/orders');
  await openPage(page, `/fr/orders/${o!.id}`, () => page.getByTestId('order-store'));
  await expect(page.getByTestId('order-store')).toContainText('Site montres · n° 52');
});

test('AT-STORE-12 rename, choices kept, new key stops the old one, disconnect keeps the products', async ({ page, request }) => {
  await signIn(page, owner);
  await openPage(page, URL_, () => card(page));
  await rowAction(page, 'Site montres', 'Modifier');
  await page.getByTestId('store-name').fill('Boutique web');
  const products = page.getByTestId('store-dialog').getByRole('switch', { name: 'Produits créés dans Djaber → boutique' });
  await expect(products).toHaveAttribute('aria-checked', 'false');
  await products.click();
  await page.getByTestId('store-submit').click();
  await expect(page.getByTestId('store-row')).toContainText('Boutique web');
  await rowAction(page, 'Boutique web', 'Modifier');
  await expect(products).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await rowAction(page, 'Boutique web', 'Nouvelle clé');
  await page.getByRole('button', { name: 'Créer la nouvelle clé' }).click();
  await expect(page.getByTestId('store-key').locator('[data-secret]')).toContainText('DJ1.');
  await page.getByTestId('store-key-done').click();
  const raw = '{}';
  const old = await request.post(`${API}/store-sync/ring`, { headers: { 'Content-Type': 'application/json', 'x-djaber-connection': key.c, 'x-djaber-signature': sign(key.s, raw) }, data: Buffer.from(raw) });
  expect(old.status()).toBe(401);
  await rowAction(page, 'Boutique web', 'Déconnecter');
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: 'Déconnecter' }).click();
  await expect(card(page)).toContainText('Aucune boutique connectée');
  expect(await realGet<any[]>(request, owner, '/products')).toHaveLength(1);
});
