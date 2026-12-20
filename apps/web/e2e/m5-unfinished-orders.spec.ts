// ORD-13 — /orders/unfinished « Commandes non finalisées » / « طلبات معلقة » (PV-DJABER-02 R5, client rows 55 / 88). No Figma frame: parts of
// ORD-05 v2. Needs the API (:4010, fake Meta adapter) and the worker (:4011): the rows come from real customer messages sent through the dev
// simulator. `page.route` only for the answers the simulator cannot produce, each marked `// mock:`.
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { expectNoA11yViolations } from './support/a11y';
import { apiReady, expectUrl, type Account } from './support/m1';
import { verifyEmail } from './support/m3-channels';
import { connectFakePages, failWith, inboxReady, inject, patchAnswer, waitConversation } from './support/m3-inbox';
import { signIn } from './support/m4-agents';
import { apiCall, open, row, rowAction, seedProduct, shopOwner, uniquePhone } from './support/m5-orders';

test.describe.configure({ mode: 'serial', timeout: 240_000 });
test.use({ viewport: { width: 1440, height: 1000 } });

type Row = { id: string; reason: string; customer: { name: string; phone: string | null }; items: unknown[] };
let owner: Account;
let product: { id: string; name: string };
let amina: Row;
let yacine: Row;
const phones = { amina: uniquePhone(), yacine: uniquePhone() };
const LIST = /\/api\/v1\/orders\/unfinished(\?|$)/;

test.beforeAll(async ({ request }) => {
  test.setTimeout(360_000);
  test.skip(!(await apiReady(request)), 'API not reachable on :4010');
  owner = await shopOwner(request, 'm5unf');
  test.skip(!(await inboxReady(request, owner)), 'M3 inbox API not reachable');
  await verifyEmail(request, owner);
  product = await seedProduct(request, owner, 'Robe satin', 4500, 10);
  const facebook = (await connectFakePages(request, owner)).find((c) => c.platform === 'facebook')!;
  await inject(request, owner, { channelId: facebook.id, sender: '0101', text: `Envoyez-moi la liste svp ${phones.amina}` });
  await inject(request, owner, { channelId: facebook.id, sender: '0102', text: `Mon numéro ${phones.yacine}` });
  await inject(request, owner, { channelId: facebook.id, sender: '0103', text: 'Bonjour' });
  for (const name of ['Client 0101', 'Client 0102', 'Client 0103']) await waitConversation(request, owner, name);
  const rows = async () => (await apiCall<Row[]>(request, owner, 'GET', '/orders/unfinished')).data;
  await expect.poll(async () => (await rows()).length, { timeout: 30_000 }).toBe(2);
  const all = await rows();
  amina = all.find((r) => r.customer.phone === phones.amina)!;
  yacine = all.find((r) => r.customer.phone === phones.yacine)!;
});

test.beforeEach(async ({ page }) => {
  await signIn(page, owner);
});

test('AT-ORD-32 — the number left by a customer is one click away from the orders list; tabs, reason and search live in the URL; axe', async ({ page }) => {
  await open(page, '/fr/orders', () => page.locator('nav [data-view="unfinished"]'));
  await expect(page.locator('nav [data-view="unfinished"]')).toContainText('2');
  await page.locator('nav [data-view="unfinished"]').click();
  await expectUrl(page, /\/fr\/orders\/unfinished$/);
  await expect(row(page, amina.id)).toContainText('NUMÉRO LAISSÉ');
  await expect(row(page, amina.id)).toContainText('En discussion');
  await expect(row(page, amina.id)).toContainText('Aucun produit précisé');
  await expect(row(page, amina.id).locator(`a[href="tel:${phones.amina}"]`)).toBeVisible();
  await expectNoA11yViolations(page);

  await page.getByRole('searchbox', { name: 'Rechercher' }).fill(phones.yacine);
  await expectUrl(page, new RegExp(`q=${phones.yacine}`));
  await expect(row(page, yacine.id)).toBeVisible();
  await expect(row(page, amina.id)).toHaveCount(0);
  await page.reload();
  await expect(row(page, yacine.id)).toBeVisible();
  await page.getByRole('searchbox', { name: 'Rechercher' }).fill('personne');
  await expect(page.getByText('Aucun résultat pour « personne ».')).toBeVisible();
});

test('AT-ORD-32 — handled then put back; the tab counts follow', async ({ page }) => {
  await open(page, '/fr/orders/unfinished', () => row(page, yacine.id));
  await rowAction(page, yacine.id, 'Marquer comme traitée');
  await expect(page.locator('[data-toast]').filter({ hasText: 'marquée comme traitée' })).toBeVisible();
  await expect(row(page, yacine.id)).toHaveCount(0);
  await page.locator('[data-tab="closed"]').click();
  await expectUrl(page, /tab=closed/);
  await expect(row(page, yacine.id)).toContainText('Traitée par');
  await rowAction(page, yacine.id, 'Remettre à traiter');
  await expect(page.getByTestId('unfinished-empty')).toContainText('Aucune commande clôturée');
  await page.locator('[data-tab="open"]').click();
  await expect(row(page, yacine.id)).toBeVisible();
});

test('AT-ORD-32 — « Créer la commande » opens the form filled in; the order closes the row and is shown on it', async ({ page, request }) => {
  await open(page, '/fr/orders/unfinished', () => row(page, amina.id));
  await rowAction(page, amina.id, 'Créer la commande');
  await expectUrl(page, new RegExp(`/fr/orders/new\\?unfinished=${amina.id}`));
  await expect(page.getByRole('textbox', { name: 'Nom complet' })).toHaveValue('Client 0101');
  await expect(page.getByRole('textbox', { name: 'Téléphone' })).toHaveValue(phones.amina);
  const made = await apiCall<{ id: string; number: string }>(request, owner, 'POST', '/orders', {
    client: { name: 'Client 0101', phone: phones.amina },
    items: [{ productId: product.id, quantity: 1, unitPrice: 4500 }],
    status: 'new',
  }, { 'Idempotency-Key': randomUUID() });
  expect(made.status, JSON.stringify(made.error)).toBeLessThan(300);
  await open(page, '/fr/orders/unfinished?tab=closed', () => row(page, amina.id));
  await expect(row(page, amina.id)).toContainText(made.data.number);
});

test('AT-ORD-32 — missing products, recap not confirmed, no number; error with retry; Arabic', async ({ page }) => {
  // mock: without an agent no product is recognised in the simulator's messages
  await patchAnswer(page, LIST, (data: Record<string, unknown>[]) =>
    data.map((r) =>
      r.id === yacine.id
        ? {
            ...r,
            reason: 'out_of_stock',
            live: false,
            recapShown: true,
            customer: { ...(r.customer as object), phone: null, phone2: null },
            items: [
              { productId: product.id, variantId: null, name: 'Sac cuir noir', variantName: null, quantity: 1, missing: true, available: 0 },
              { productId: yacine.id, variantId: null, name: 'Robe satin', variantName: null, quantity: 5, missing: true, available: 2 },
            ],
          }
        : r,
    ),
  );
  await open(page, '/fr/orders/unfinished', () => row(page, yacine.id));
  const r = row(page, yacine.id);
  await expect(r).toContainText('RUPTURE DE STOCK');
  await expect(r).toContainText("en rupture quand il l'a demandé");
  await expect(r).toContainText("il n'en restait que 2");
  await expect(r).toContainText('Récapitulatif envoyé, pas confirmé');
  await expect(r).toContainText('Pas de numéro');
  await r.getByRole('button', { name: /Actions/ }).click();
  await expect(page.locator('[role="menu"] [data-action="call"]')).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await open(page, '/ar/orders/unfinished', () => row(page, yacine.id));
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('طلبات');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  // mock: a server failure
  await failWith(page, LIST, 'GET', 500, 'INTERNAL', 'boom');
  await page.goto('/fr/orders/unfinished');
  await expect(page.getByRole('button', { name: 'Réessayer' }).first()).toBeVisible({ timeout: 60_000 });
});
