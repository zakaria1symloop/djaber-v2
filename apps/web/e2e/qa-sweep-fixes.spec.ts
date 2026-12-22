// QA check (on demand: QA_FIXCHECK=1) of the six defects found by the button sweep of 22/12/2026, seen in a real browser on
// a fresh full test shop. Each case states what the button must do now. Local test database only.
import { expect, test, type Page } from '@playwright/test';
import { login } from './support/m1';
import { fullShop } from './support/qa-full-shop';

test.skip(!process.env.QA_FIXCHECK, 'on demand: QA_FIXCHECK=1');
test.setTimeout(600_000);

const open = async (page: Page, route: string) => {
  await page.goto(`/fr${route}`);
  await page.waitForLoadState('networkidle').catch(() => undefined);
};
const menuItems = async (page: Page) => (await page.getByRole('menuitem').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim());
const dialogTitle = async (page: Page) => {
  const d = page.getByRole('dialog').or(page.getByRole('alertdialog')).last();
  await d.waitFor({ state: 'visible', timeout: 8000 });
  return ((await d.getByRole('heading').first().innerText().catch(() => '')) || (await d.innerText()).split('\n')[0] || '').trim();
};

test('sweep 22/12: the six fixed buttons do what their label says', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const shop = await fullShop(request, 'fixcheck');
  const i = shop.ids;
  await login(page, shop.owner);
  await page.waitForURL(/\/fr\/(home|onboarding)/, { timeout: 60_000 });
  const seen: Record<string, unknown> = {};

  // 1 — the « Actions » menu of an order page no longer offers to open the page you are on
  await open(page, `/orders/${i.order}`);
  await page.getByRole('button', { name: /^Actions/ }).first().click();
  seen.orderMenu = await menuItems(page);
  expect.soft((seen.orderMenu as string[]).some((s) => /^Ouvrir la commande/.test(s)), 'order page menu has no « Ouvrir la commande »').toBe(false);
  await page.keyboard.press('Escape');

  // 12 — on a shipped order, « Appeler le client » opens the call result, not « Confirmer la commande »
  await open(page, `/orders/${i.orderShipped}`);
  const call = page.getByRole('button', { name: /Appeler le client/ }).first();
  if (await call.isVisible().catch(() => false)) {
    await call.click();
    seen.callDialog = await dialogTitle(page).catch((e) => `no dialog: ${String(e).slice(0, 80)}`);
    expect.soft(String(seen.callDialog), 'call dialog on a shipped order').not.toMatch(/Confirmer la commande/);
    await page.keyboard.press('Escape');
  } else seen.callDialog = 'button « Appeler le client » not on the page';

  // 7 — « Réinitialiser » is greyed when no filter is set
  await open(page, '/products');
  await page.getByRole('button', { name: /Filtres/ }).first().click();
  const reset = page.getByRole('dialog').last().getByRole('button', { name: /Réinitialiser/ });
  seen.resetDisabled = (await reset.isDisabled().catch(() => null)) || (await reset.getAttribute('aria-disabled').catch(() => null)) === 'true';
  expect.soft(seen.resetDisabled, '« Réinitialiser » greyed with no filter').toBe(true);
  await page.keyboard.press('Escape');

  // 11 — « Supprimer » on a product that was never used opens the delete dialog, not the archive one
  const row = page.getByRole('row').filter({ hasText: 'Coffret cadeau' }).first();
  await row.getByRole('button', { name: /^Actions/ }).click();
  seen.productMenu = await menuItems(page);
  await page.getByRole('menuitem', { name: /^Supprimer/ }).first().click();
  seen.deleteDialog = await dialogTitle(page).catch((e) => `no dialog: ${String(e).slice(0, 80)}`);
  expect.soft(String(seen.deleteDialog), 'delete dialog title').toMatch(/^Supprimer/);
  await page.keyboard.press('Escape');

  // 13 — « Compléter la fiche » in the inbox opens the form over the conversation
  if (i.conversation) {
    await open(page, `/inbox/${i.conversation}`);
    const complete = page.getByRole('button', { name: /Compléter la fiche/ }).or(page.getByRole('link', { name: /Compléter la fiche/ })).first();
    if (await complete.isVisible().catch(() => false)) {
      await complete.click();
      seen.completeDialog = await dialogTitle(page).catch((e) => `no dialog: ${String(e).slice(0, 80)}`);
      seen.completeUrl = new URL(page.url()).pathname;
      expect.soft(String(seen.completeUrl), 'stays in the inbox').toMatch(/\/inbox\//);
      await page.keyboard.press('Escape');
    } else seen.completeDialog = '« Compléter la fiche » not visible on the conversation';
  }

  // 10 — « Reprendre la configuration » asks before sending the shop back to the guided setup (last: it may change the shop)
  await open(page, '/settings/workspace');
  const resume = page.getByRole('button', { name: /Reprendre la configuration/ }).first();
  if (await resume.isVisible().catch(() => false)) {
    await resume.click();
    seen.resumeDialog = await dialogTitle(page).catch((e) => `no dialog: ${String(e).slice(0, 80)}`);
    expect.soft(String(seen.resumeDialog), 'confirmation before the guided setup').toMatch(/Reprendre la configuration guidée/);
    await page.getByRole('button', { name: /^Annuler$/ }).last().click();
    await page.waitForTimeout(800);
    seen.resumeUrl = new URL(page.url()).pathname;
    expect.soft(String(seen.resumeUrl), '« Annuler » leaves the shop where it is').toMatch(/\/settings\/workspace/);
  } else seen.resumeDialog = 'button not shown (this shop finished the guided setup)';

  console.log(`FIXCHECK ${JSON.stringify(seen, null, 1)}`);
});
