// M12 — the new back office (`/backoffice/*`, docs/specs/15-back-office-v3.md): the actions the owner spot-checks, played
// to the end against the real API — the general AI instructions are saved, restored and written in the Journal; a switch
// of « what an administrator may do inside a shop » is opened then closed again; the list of shops searches, sorts and
// opens its Actions menu; an export of a report is asked and shows in « Exports ». Each case leaves the platform as it
// found it (instructions emptied again, switch closed again).
import { expect, test, type Page } from '@playwright/test';
import { API, authHeaders, createAccount, expectUrl, login, type Account } from './support/m1';
import { loginAdmin, modAdmin, sql, type ModAdmin } from './support/m10-mod';

test.describe.configure({ mode: 'default' });

let admin: ModAdmin;
let merchant: Account;
let page: Page;
let wsName: string;
const stamp = Date.now().toString(36);

test.beforeAll(async ({ request, browser }) => {
  test.setTimeout(300_000);
  admin = await modAdmin(request, 'super_admin', 'm12act');
  merchant = await createAccount(request, { prefix: 'm12act-shop', finishOnboarding: true });
  wsName = `Boutique ACT ${stamp}`;
  await request.patch(`${API}/workspace`, { headers: authHeaders(merchant), data: { name: wsName } });
  page = await (await browser.newContext({ locale: 'fr-DZ', timezoneId: 'Africa/Algiers', viewport: { width: 1440, height: 900 } })).newPage();
  await loginAdmin(page, admin, '/fr/backoffice');
});

test.afterAll(async () => {
  await page?.context().close();
});

const dialog = () => page.getByRole('dialog');

/** Types the reason of a dialog and confirms it; the dialog closes when the server accepted. */
async function confirm(reason: string, submit: string | { testId: string }) {
  await dialog().locator('#f-reason').fill(reason);
  await (typeof submit === 'string' ? dialog().getByRole('button', { name: submit }) : dialog().getByTestId(submit.testId)).click();
  await expect(dialog()).toHaveCount(0, { timeout: 30_000 });
}

test('IA › Consignes générales: a text is saved with its reason, listed as a version, then removed again', async () => {
  test.setTimeout(240_000);
  await page.goto('/fr/backoffice/ai');
  const editor = page.locator('#bo-ai-instructions');
  await expect(editor).toBeVisible({ timeout: 90_000 });
  const before = await editor.inputValue();
  const text = `Règle e2e ${stamp} : ne promets jamais un délai que la boutique n'a pas donné.`;
  const reason = `Essai e2e ${stamp} des consignes générales`;

  await editor.fill(text);
  await page.getByTestId('bo-ai-instructions-save').click();
  await expect(dialog()).toBeVisible();
  // no reason, no save
  await expect(dialog().getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
  await confirm(reason, 'Enregistrer');
  await expect(page.getByTestId('bo-ai-instructions-editor')).toContainText(/Version \d+ en vigueur|v\d+/i);
  await expect(page.getByTestId('bo-ai-instructions-versions')).toContainText(reason);

  // the text survives a reload: it is the one in force
  await page.reload();
  await expect(page.locator('#bo-ai-instructions')).toHaveValue(text, { timeout: 90_000 });

  // the Journal has the line, with the reason
  await page.goto(`/fr/backoffice/journal?q=${encodeURIComponent(reason)}`);
  await expect(page.locator('main table tbody tr').first()).toContainText(reason, { timeout: 60_000 });

  // back to what it was
  await page.goto('/fr/backoffice/ai');
  await expect(page.locator('#bo-ai-instructions')).toHaveValue(text, { timeout: 90_000 });
  await page.locator('#bo-ai-instructions').fill(before);
  await page.getByTestId('bo-ai-instructions-save').click();
  await confirm(`Fin de l'essai e2e ${stamp} des consignes`, 'Enregistrer');
  await page.reload();
  await expect(page.locator('#bo-ai-instructions')).toHaveValue(before, { timeout: 90_000 });
});

test('Configuration › Règles: a switch of « inside a shop » opens with a reason and closes again', async () => {
  test.setTimeout(240_000);
  await page.goto('/fr/backoffice/settings?section=rules');
  const row = page.locator('[data-testid="bo-settings-rules-enter"] [data-switch="exportCustomers"]');
  await expect(row).toBeVisible({ timeout: 90_000 });
  await expect(row).toHaveAttribute('data-open', 'false');

  await row.getByRole('switch').click();
  await expect(dialog()).toBeVisible();
  await confirm(`Essai e2e ${stamp} : ouverture de l'export`, { testId: 'bo-settings-dlg-enter-switch-submit' });
  await expect(row).toHaveAttribute('data-open', 'true', { timeout: 30_000 });

  await row.getByRole('switch').click();
  await confirm(`Essai e2e ${stamp} : fermeture de l'export`, { testId: 'bo-settings-dlg-enter-switch-submit' });
  await expect(row).toHaveAttribute('data-open', 'false', { timeout: 30_000 });
});

test('Boutiques: the search finds the shop, a header sorts, the row has its Actions', async () => {
  test.setTimeout(240_000);
  await page.goto('/fr/backoffice/shops');
  await page.getByPlaceholder(/Boutique, propriétaire/).fill(wsName);
  const rows = page.locator('main table tbody tr');
  await expect(rows).toHaveCount(1, { timeout: 60_000 });
  await expect(rows.first()).toContainText(wsName);
  await expect(page).toHaveURL(/[?&]q=/);

  await page.locator('main table thead').getByRole('button', { name: /Crédits/ }).click();
  await expect(page).toHaveURL(/[?&]sort=/);
  await expect(rows).toHaveCount(1);

  await rows.first().getByRole('button', { name: 'Actions' }).click();
  await expect(page.getByRole('menuitem').first()).toBeVisible();
  expect(await page.getByRole('menuitem').count()).toBeGreaterThan(2);
  await page.keyboard.press('Escape');
});

test('Rapports: an export is asked and shows in « Exports »', async () => {
  test.setTimeout(240_000);
  await page.goto('/fr/backoffice/reports?tab=exports');
  const list = page.getByTestId('bo-reports-tab-exports');
  await expect(list).toBeVisible({ timeout: 90_000 });
  await page.getByRole('button', { name: 'Nouvel export' }).click();
  await expect(dialog()).toBeVisible();
  await dialog().getByRole('button', { name: "Créer l'export" }).click();
  await expect(dialog()).toHaveCount(0, { timeout: 30_000 });
  // the newest line is the one just asked: being prepared, or already ready
  await expect(list.locator('table tbody tr').first()).toContainText(/En préparation|Prêt|Réservé/, { timeout: 60_000 });
});

// Owner's test of 23/12/2026 on the local build: the super admin of the seed (no shop, 2FA not set up yet) was told
// « 2FA obligatoire », and « Activer la 2FA » led to the shop settings, then to « Créer mon espace ».
test('specs 15 §2 — a platform account with no shop and no 2FA lands on the back office and sets up 2FA inside it', async ({ browser, request }) => {
  test.setTimeout(120_000);
  const donor = await createAccount(request, { prefix: 'm12act-noshop' });
  const email = `m12act-noshop-${stamp}-${Date.now().toString(36)}@example.test`;
  // a member of the platform team who belongs to no shop (same password as the donor account: the hash is copied)
  await sql(
    `INSERT INTO "User" ("email", "passwordHash", "firstName", "lastName", "emailVerifiedAt", "platformRole", "updatedAt")
     SELECT $1, "passwordHash", 'Nadia', 'Sans Boutique', now(), 'support'::"PlatformRole", now() FROM "User" WHERE "email" = $2`,
    email,
    donor.email,
  );
  const ctx = await browser.newContext({ locale: 'fr-DZ', timezoneId: 'Africa/Algiers' });
  const p = await ctx.newPage();
  try {
    await login(p, { email, password: donor.password });
    // after the login: the back office, never « Créer mon espace »
    await expectUrl(p, /\/fr\/backoffice(\?|$)/);
    await expect(p.getByText('2FA obligatoire pour les rôles plateforme')).toBeVisible({ timeout: 30_000 });
    await p.getByRole('link', { name: 'Activer la 2FA' }).click();
    await expectUrl(p, /\/fr\/backoffice\/account\?tab=security/);
    await expect(p.getByTestId('admin-account')).toBeVisible();
    await expect(p.getByText('Créer mon espace')).toHaveCount(0);
    // a page of the merchant app sends back to the back office too
    await p.goto('/fr/orders');
    await expectUrl(p, /\/fr\/backoffice(\?|$)/);
  } finally {
    await ctx.close();
  }
});
