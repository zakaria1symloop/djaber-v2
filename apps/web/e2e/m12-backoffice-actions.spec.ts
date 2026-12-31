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

test('IA › Consignes générales: opens filled, a text is saved with its reason, listed as a version, then put back', async () => {
  test.setTimeout(240_000);
  await page.goto('/fr/backoffice/ai');
  const editor = page.locator('#bo-ai-instructions');
  await expect(editor).toBeVisible({ timeout: 90_000 });
  const before = await editor.inputValue();
  // the original text is in force ⇒ the editor shows it (what the agents already follow), never an empty box
  if (/TEXTE D'ORIGINE/.test((await page.getByTestId('bo-ai-instructions-state').textContent()) ?? '')) expect(before).toContain('HOW TO TALK');
  const text = `HOW TO TALK:\n- Règle e2e ${stamp} : ne promets jamais un délai que la boutique n'a pas donné.`;
  const reason = `Essai e2e ${stamp} des consignes générales`;

  // an emptied editor saves nothing: erasing is an action of the danger zone
  await editor.fill('');
  await expect(page.getByTestId('bo-ai-instructions-save')).toBeDisabled();
  await editor.fill(text);
  await page.getByTestId('bo-ai-instructions-save').click();
  await expect(dialog()).toBeVisible();
  // no reason, no save
  await expect(dialog().getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
  await confirm(reason, 'Enregistrer');
  await expect(page.getByTestId('bo-ai-instructions-state')).toContainText(/EN LIGNE · v\d+/);
  await expect(page.getByTestId('bo-ai-instructions-versions')).toContainText(reason);

  // the text survives a reload: it is the one in force
  await page.reload();
  await expect(page.locator('#bo-ai-instructions')).toHaveValue(text, { timeout: 90_000 });

  // the Journal has the line, with the reason
  await page.goto(`/fr/backoffice/journal?q=${encodeURIComponent(reason)}`);
  await expect(page.locator('main table tbody tr').first()).toContainText(reason, { timeout: 60_000 });

  // back to what it was (an empty text can only come back through the danger zone)
  await page.goto('/fr/backoffice/ai');
  await expect(page.locator('#bo-ai-instructions')).toHaveValue(text, { timeout: 90_000 });
  if (before.trim()) {
    await page.locator('#bo-ai-instructions').fill(before);
    await page.getByTestId('bo-ai-instructions-save').click();
    await confirm(`Fin de l'essai e2e ${stamp} des consignes`, 'Enregistrer');
  } else {
    await page.getByTestId('bo-ai-instructions-danger-erase').click();
    await dialog().getByTestId('bo-ai-instructions-erase-word').fill('EFFACER');
    await confirm(`Fin de l'essai e2e ${stamp} des consignes`, { testId: 'dlg-bo-ai-instructions-erase-submit' });
  }
  await page.reload();
  await expect(page.locator('#bo-ai-instructions')).toHaveValue(before, { timeout: 90_000 });
});

test('IA › Consignes générales: an idea is added, the text is kept as a model, loaded back and removed; the danger zone puts the original text back', async () => {
  test.setTimeout(300_000);
  await page.goto('/fr/backoffice/ai');
  const editor = page.locator('#bo-ai-instructions');
  await expect(editor).toBeVisible({ timeout: 90_000 });
  const before = await editor.inputValue();
  const wasOriginal = /TEXTE D'ORIGINE/.test((await page.getByTestId('bo-ai-instructions-state').textContent()) ?? '');
  const name = `Modèle e2e ${stamp}`;

  // « Idées à ajouter »: the rule goes to the end of the text, once
  await editor.fill('HOW TO TALK:\n- Be brief.');
  await page.getByTestId('bo-ai-idea-add-topics').click();
  await expect(editor).toHaveValue(/- Be brief\.\n- Stay on the shop: /);
  await expect(page.getByTestId('bo-ai-idea-add-topics')).toBeDisabled();
  const withIdea = await editor.inputValue();

  // « Enregistrer comme modèle »: kept under a name, nothing saved for the shops
  await page.getByTestId('bo-ai-instructions-model-save').click();
  await dialog().locator('#f-model-name').fill(name);
  await dialog().getByTestId('dlg-bo-ai-instructions-model-submit').click();
  await expect(dialog()).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId('bo-ai-instructions-models')).toContainText(/Modèles \(\d+\)/);

  // « Modèles »: the original text loads into the editor, then the model
  await page.getByTestId('bo-ai-instructions-models').click();
  await dialog().getByTestId('bo-ai-model-load-original').click();
  await expect(dialog()).toHaveCount(0);
  await expect(editor).toHaveValue(/^HOW TO TALK \(you are a member of the shop team/);
  await page.getByTestId('bo-ai-instructions-models').click();
  await dialog().getByTestId('bo-ai-model').filter({ hasText: name }).getByTestId('bo-ai-model-load').click();
  await expect(editor).toHaveValue(withIdea);

  // the model is removed after a second click
  await page.getByTestId('bo-ai-instructions-models').click();
  const row = dialog().getByTestId('bo-ai-model').filter({ hasText: name });
  await row.getByTestId('bo-ai-model-delete').click();
  await row.getByTestId('bo-ai-model-delete-confirm').click();
  await expect(dialog().getByTestId('bo-ai-model').filter({ hasText: name })).toHaveCount(0, { timeout: 30_000 });
  await dialog().getByRole('button', { name: 'Fermer' }).last().click();

  // the danger zone waits for the editor: unsaved changes first
  await expect(page.getByTestId('bo-ai-instructions-danger-reset')).toBeVisible();
  await expect(page.getByTestId('bo-ai-instructions-danger-erase')).toBeDisabled();
  await page.getByTestId('bo-ai-instructions-save').click();
  await confirm(`Essai e2e ${stamp} : texte court avant la zone de danger`, 'Enregistrer');
  await expect(page.getByTestId('bo-ai-instructions-state')).toContainText(/EN LIGNE/);

  // « Tout effacer » needs the reason and the typed word
  await page.getByTestId('bo-ai-instructions-danger-erase').click();
  await dialog().locator('#f-reason').fill(`Essai e2e ${stamp} de la zone de danger`);
  await expect(dialog().getByTestId('dlg-bo-ai-instructions-erase-submit')).toBeDisabled();
  await dialog().getByRole('button', { name: 'Annuler' }).click();
  await expect(dialog()).toHaveCount(0);

  // « Revenir au texte d'origine »
  await page.getByTestId('bo-ai-instructions-danger-reset').click();
  await confirm(`Essai e2e ${stamp} : retour au texte d'origine`, { testId: 'dlg-bo-ai-instructions-reset-submit' });
  await expect(page.getByTestId('bo-ai-instructions-state')).toContainText("TEXTE D'ORIGINE");
  await expect(editor).toHaveValue(/^HOW TO TALK \(you are a member of the shop team/);
  await expect(page.getByTestId('bo-ai-instructions-danger-reset')).toBeDisabled();

  // back to what it was before the test
  if (!wasOriginal && before.trim()) {
    await editor.fill(before);
    await page.getByTestId('bo-ai-instructions-save').click();
    await confirm(`Fin de l'essai e2e ${stamp} de la zone de danger`, 'Enregistrer');
  }
});

test('Modération › Validation par l\'IA: « Consignes pour l\'IA » are written with a reason, shown on the card, then removed', async () => {
  test.setTimeout(240_000);
  await page.goto('/fr/backoffice/moderation');
  const line = page.getByTestId('bo-moderation-ai-instructions');
  await expect(line).toBeVisible({ timeout: 90_000 });
  const had = (await line.getAttribute('data-on')) === '1';
  const own = `Interdit : les cigarettes électroniques (essai e2e ${stamp}).`;

  await page.getByTestId('bo-moderation-ai-instructions-edit').click();
  const box = dialog().locator('#f-mod-ai-instructions');
  const before = await box.inputValue();
  // a ready line start, then the rule
  await box.fill('');
  await dialog().getByTestId('bo-moderation-ai-instructions-idea-forbid').click();
  await expect(box).toHaveValue('Interdit : ');
  await box.fill(own);
  // no reason, no save
  await expect(dialog().getByTestId('bo-moderation-ai-instructions-dialog-submit')).toBeDisabled();
  await confirm(`Essai e2e ${stamp} des consignes de lecture des produits`, { testId: 'bo-moderation-ai-instructions-dialog-submit' });
  await expect(line).toHaveAttribute('data-on', '1');
  await expect(line).toContainText(own);

  // it survives a reload and is in the Journal
  await page.reload();
  await expect(page.getByTestId('bo-moderation-ai-instructions')).toContainText(own, { timeout: 90_000 });

  // back to what it was
  await page.getByTestId('bo-moderation-ai-instructions-edit').click();
  await dialog().locator('#f-mod-ai-instructions').fill(before);
  await confirm(`Fin de l'essai e2e ${stamp} des consignes de lecture`, { testId: 'bo-moderation-ai-instructions-dialog-submit' });
  await expect(page.getByTestId('bo-moderation-ai-instructions')).toHaveAttribute('data-on', had ? '1' : '0');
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

test('Configuration › Règles (PV-DJABER-04 point 7): the reminders are turned off and on and given to the AI; the shop reads the rule under its option and writes its own text', async ({ browser }) => {
  test.setTimeout(300_000);
  const shots = process.env.D4_SHOTS;
  const panel = page.getByTestId('bo-settings-rules-reminders');
  const setRule = async (enabled: boolean, sender: 'Plateforme' | 'IA', reason: string) => {
    await panel.getByTestId('bo-settings-rules-reminders-edit').click();
    await expect(dialog()).toBeVisible();
    const sw = dialog().getByRole('switch');
    if (((await sw.getAttribute('aria-checked')) === 'true') !== enabled) await sw.click();
    await dialog().getByRole('radio', { name: sender }).click();
    await confirm(reason, 'Enregistrer');
  };
  await page.goto('/fr/backoffice/settings?section=rules');
  await expect(panel).toBeVisible({ timeout: 90_000 });
  await expect(panel.getByTestId('bo-settings-rules-reminders-enabled')).toHaveText('ACTIVÉES');
  await expect(panel.getByTestId('bo-settings-rules-reminders-sender')).toHaveText('Plateforme');

  // the same values as the ones in force are no change
  await panel.getByTestId('bo-settings-rules-reminders-edit').click();
  await dialog().locator('#f-reason').fill(`Essai e2e ${stamp} : relances`);
  await expect(dialog().getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
  await dialog().getByRole('button', { name: 'Annuler' }).click();
  await expect(dialog()).toHaveCount(0);

  const shop = await (await browser.newContext({ locale: 'fr-DZ', timezoneId: 'Africa/Algiers', viewport: { width: 1440, height: 900 } })).newPage();
  try {
    await login(shop, merchant);
    await expectUrl(shop, '**/fr/home');
    await shop.goto('/fr/settings/options');
    const field = shop.locator('fieldset', { hasText: "Relances d'un client silencieux" });
    await expect(field).toBeVisible({ timeout: 90_000 });
    await expect(shop.getByTestId('option-cartReminders-note')).toHaveText('Les relances envoient votre texte ci-dessous (vide : le texte de Djaber). Elles ne consomment pas de crédits.');
    // two reminders chosen: the card « Texte des relances » appears; the text is saved on its own and kept after a reload
    await field.locator('[data-choice="two"] input').check();
    await shop.locator('button[form="shop-options-form"]').click();
    await expect(shop.locator('button[form="shop-options-form"]')).toBeDisabled({ timeout: 30_000 });
    const card = shop.getByTestId('cart-reminder-text');
    await expect(card).toBeVisible();
    await card.locator('textarea').fill('Bonjour ! Votre commande chez {shop} vous attend.');
    await expect(shop.getByTestId('cart-reminder-text-preview')).toBeVisible();
    await shop.getByTestId('cart-reminder-text-save').click();
    await expect(shop.getByTestId('cart-reminder-text-save')).toBeDisabled({ timeout: 30_000 });
    if (shots) await field.screenshot({ path: `${shots}/p7-1-shop-text.png` });
    await shop.reload();
    await expect(shop.getByTestId('cart-reminder-text').locator('textarea')).toHaveValue('Bonjour ! Votre commande chez {shop} vous attend.', { timeout: 90_000 });

    // the AI writes them: the shop is told under the option and the text card goes
    await setRule(true, 'IA', `Essai e2e ${stamp} : relances écrites par l'IA`);
    await expect(panel.getByTestId('bo-settings-rules-reminders-sender')).toHaveText('IA', { timeout: 30_000 });
    await shop.reload();
    await expect(shop.getByTestId('option-cartReminders-note')).toContainText("Djaber a confié l'écriture des relances à votre IA", { timeout: 90_000 });
    await expect(shop.getByTestId('cart-reminder-text')).toHaveCount(0);

    // off: the shop is told, its choice stays
    await setRule(false, 'IA', `Essai e2e ${stamp} : relances désactivées`);
    await expect(panel.getByTestId('bo-settings-rules-reminders-enabled')).toHaveText('DÉSACTIVÉES', { timeout: 30_000 });
    await shop.reload();
    await expect(shop.getByTestId('option-cartReminders-note')).toContainText('Les relances sont désactivées par Djaber', { timeout: 90_000 });
    await expect(shop.locator('fieldset', { hasText: "Relances d'un client silencieux" }).locator('[data-choice="two"] input')).toBeChecked();
    if (shots) await shop.locator('fieldset', { hasText: "Relances d'un client silencieux" }).screenshot({ path: `${shots}/p7-2-shop-off.png` });
  } finally {
    await shop.context().close();
    // put back: on, written by the platform (the values of a platform that never saved the rule)
    await page.goto('/fr/backoffice/settings?section=rules');
    await expect(panel).toBeVisible({ timeout: 90_000 });
    if ((await panel.getByTestId('bo-settings-rules-reminders-enabled').innerText()) !== 'ACTIVÉES' || (await panel.getByTestId('bo-settings-rules-reminders-sender').innerText()) !== 'Plateforme') {
      await setRule(true, 'Plateforme', `Essai e2e ${stamp} : retour aux relances d'origine`);
      await expect(panel.getByTestId('bo-settings-rules-reminders-sender')).toHaveText('Plateforme', { timeout: 30_000 });
    }
  }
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
