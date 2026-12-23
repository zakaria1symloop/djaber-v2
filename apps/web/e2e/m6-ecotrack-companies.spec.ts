// PV-DJABER-02 D8 (22/12) — /delivery/couriers, « Ajouter un transporteur », EcoTrack: the list of delivery companies. Picking
// one fills the address and proposes its name as the displayed name (both stay editable); « Autre » keeps the free address;
// the saved card names the company, not just « EcoTrack ». Real API + worker with the fake courier driver: nothing is mocked.
import { expect, test } from '@playwright/test';
import { apiReady, type Account } from './support/m1';
import { signIn } from './support/m4-agents';
import { open, shopOwner } from './support/m5-orders';
import { deliveryReady } from './support/m6';

test.describe.configure({ mode: 'serial', timeout: 240_000 });
test.use({ viewport: { width: 1440, height: 1000 } });

let owner: Account;

test.beforeAll(async ({ request }) => {
  test.setTimeout(300_000);
  test.skip(!(await apiReady(request)), 'API not reachable on :4010');
  owner = await shopOwner(request, 'm6eco');
  test.skip(!(await deliveryReady(request, owner)), 'delivery module (M6) not served');
});
test.beforeEach(async ({ page }) => {
  await signIn(page, owner);
});

test('PV-DJABER-02 D8 — EcoTrack: the company list fills the address and proposes the displayed name; « Autre » keeps the free address; the card names the company', async ({ page }) => {
  await open(page, '/fr/delivery/couriers', () => page.getByTestId('couriers-page'));
  await page.locator('[data-testid="courier-provider-card"][data-courier="ecotrack"]').getByRole('button').click();
  const d = page.getByTestId('courier-dialog');
  await expect(d).toHaveAttribute('data-provider', 'ecotrack');
  const list = d.getByTestId('ecotrack-company');
  // « Choisir la société » + the 22 companies + « Autre »
  await expect(list.locator('option')).toHaveCount(24);
  await expect(list).toHaveValue('');
  await expect(d.getByText('EcoTrack regroupe plusieurs sociétés de livraison.', { exact: false })).toBeVisible();

  await list.selectOption('dhd');
  await expect(page.locator('#cr-baseUrl')).toHaveValue('https://platform.dhd-dz.com');
  await expect(page.locator('#cr-name')).toHaveValue('DHD');
  // another company: the address and the proposed name follow
  await list.selectOption('anderson');
  await expect(page.locator('#cr-baseUrl')).toHaveValue('https://anderson.ecotrack.dz');
  await expect(page.locator('#cr-name')).toHaveValue('Anderson');
  // « Autre »: the free address field of before, empty; an address typed there is kept as « Autre »
  await list.selectOption('other');
  await expect(page.locator('#cr-baseUrl')).toHaveValue('');
  await expect(page.locator('#cr-name')).toHaveValue('');
  await page.locator('#cr-baseUrl').fill('https://maboutique.ecotrack.dz');
  await expect(list).toHaveValue('other');
  // the address stays editable: typing a listed address shows its company in the list
  await page.locator('#cr-baseUrl').fill('https://rocket.ecotrack.dz');
  await expect(list).toHaveValue('rocket');
  // a name the shop typed is not replaced by a pick
  await page.locator('#cr-name').fill('Mon livreur');
  await list.selectOption('anderson');
  await expect(page.locator('#cr-name')).toHaveValue('Mon livreur');
  await page.locator('#cr-name').fill('');
  await list.selectOption('anderson');
  await expect(page.locator('#cr-name')).toHaveValue('Anderson');

  await page.locator('#cr-token').fill('eco-token-987654');
  await page.getByTestId('dialog-submit').click();
  const card = page.locator('[data-testid="courier-card"][data-courier="ecotrack"]');
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText('EcoTrack · Anderson');
  await expect(card).toContainText('https://anderson.ecotrack.dz');

  // the edit dialog says the company; the list is for a new account
  await expect(d).toBeHidden({ timeout: 30_000 }); // the add dialog closes by itself once the account is saved
  await card.getByRole('button', { name: 'Modifier' }).click();
  await expect(page.getByTestId('ecotrack-company-current')).toHaveText('Société : Anderson');
  await expect(page.getByTestId('ecotrack-company')).toHaveCount(0);
});
