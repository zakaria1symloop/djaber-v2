// CDC §8.4 — Boutiques & ERP on the REAL API and worker: Sage by files, Arabic, phone width, rights and plan
// (docs/specs/16-store-connectors.md §8–§9). AT-STORE-13, AT-STORE-14.
import { readFileSync } from 'node:fs';
import { expect as baseExpect, test, type Page } from '@playwright/test';
import { apiReady, createAccount, type Account } from './support/m1';
import { expectNoHorizontalOverflow, openPage, signIn, toastOf } from './support/m4-agents';
import { realGet } from './support/m4-real';
import { seedOrder, setStatus } from './support/m5-orders';
import { billingClock, inviteMember } from './support/m9';

test.describe.configure({ timeout: 120_000 });
const expect = baseExpect.configure({ timeout: 25_000 });
test.use({ viewport: { width: 1440, height: 1000 } });

const URL_ = '/fr/settings/integrations/stores';
const card = (page: Page) => page.getByTestId('stores-card');
const detail = (page: Page) => page.getByTestId('store-detail');
let owner: Account;
test.beforeAll(async ({ request }) => {
  test.skip(!(await apiReady(request)), 'API not reachable');
  owner = await createAccount(request, { prefix: 'm12sage', finishOnboarding: true });
});

test('AT-STORE-13 Sage: a wrong file is refused in place, articles arrive, confirmed orders are downloaded once', async ({ page, request }) => {
  await signIn(page, owner);
  await openPage(page, URL_, () => card(page));
  await page.getByTestId('store-create').click();
  await page.getByTestId('store-dialog').getByRole('radio', { name: 'Sage' }).click();
  await page.getByTestId('store-name').fill('Sage dépôt');
  await page.getByTestId('store-submit').click();
  await expect(detail(page)).toContainText('Échange par fichiers');
  const send = async (text: string) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('store-import').click()]);
    await chooser.setFiles({ name: 'articles.csv', mimeType: 'text/csv', buffer: Buffer.from(text, 'utf8') });
  };
  await send('Couleur;Taille\nRouge;M\n');
  await expect(detail(page).getByRole('alert')).toBeVisible();
  await send('Référence;Désignation;Prix;Stock\nSG-1;Robe dépôt;2500,00;10\n');
  await expect(toastOf(page, 'Fichier reçu')).toBeVisible();
  let id = '';
  await expect.poll(async () => (id = (await realGet<any[]>(request, owner, '/products')).find((p) => p.name === 'Robe dépôt')?.id ?? '')).not.toBe('');
  const o = await seedOrder(request, owner, { productId: id });
  await setStatus(request, owner, o.id, 'confirmed');
  await page.reload();
  await expect(detail(page)).toContainText('Commandes à saisir dans Sage');
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('store-export').click()]);
  const text = readFileSync((await file.path())!, 'utf8');
  expect(text).toContain('SG-1');
  expect(text).toContain(o.number);
  await page.getByTestId('store-export').click();
  await expect(toastOf(page, 'Aucune nouvelle commande')).toBeVisible();
});

test('AT-STORE-14 Arabic without overflow, phone width, Operator 403, plan without the feature', async ({ page, request, browser }) => {
  await signIn(page, owner);
  await openPage(page, '/ar/settings/integrations/stores', () => card(page));
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 390, height: 800 });
  await expectNoHorizontalOverflow(page);
  const op = await inviteMember(request, owner, 'operator');
  const c2 = await browser.newContext({ locale: 'fr-DZ' });
  const p2 = await c2.newPage();
  await signIn(p2, op);
  await p2.goto(URL_);
  await expect(p2.getByTestId('stores-card')).toHaveCount(0);
  await expect(p2.locator('main')).toContainText(/autoris|accès|réserv/i);
  await c2.close();
  const free = await createAccount(request, { prefix: 'm12free', finishOnboarding: true });
  await billingClock(request, free, 40); // the trial is over: free plan
  const c3 = await browser.newContext({ locale: 'fr-DZ' });
  const p3 = await c3.newPage();
  await signIn(p3, free);
  await openPage(p3, URL_, () => p3.getByTestId('stores-card'));
  await expect(p3.locator('[data-testid="plan-gate"][data-feature="store_connectors"]')).toBeVisible();
  await expect(p3.getByTestId('store-create')).toBeDisabled();
  await c3.close();
});
