// QA check (on demand: QA_PVCHECK=1) of the PV-01 / PV-03 points built on 22/12/2026, seen in a real browser: each screen is
// opened on a fresh full test shop (and as a super admin), the new element is looked for by its text, and a screenshot is
// kept in .local/tmp/pv-shots/. Local test database only (fake Meta / AI / courier adapters).
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { API, login, type Account } from './support/m1';
import { seedCourier } from './support/m6';
import { loginAdmin, modAdmin } from './support/m10-mod';
import { fullShop } from './support/qa-full-shop';

test.skip(!process.env.QA_PVCHECK, 'on demand: QA_PVCHECK=1');
test.setTimeout(600_000);
const SHOTS = resolve(__dirname, '../../../.local/tmp/pv-shots');

const open = async (page: Page, route: string) => {
  await page.goto(`/fr${route}`);
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.waitForTimeout(600);
};
const has = async (page: Page, re: RegExp) => (await page.getByText(re).count()) > 0;
const shot = (page: Page, name: string) => page.screenshot({ path: resolve(SHOTS, `${name}.png`), fullPage: true });

test('PV points, merchant side: the new elements are on their screens', async ({ page, request }) => {
  mkdirSync(SHOTS, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|favicon|net::ERR/.test(m.text())) errors.push(m.text().slice(0, 160)); });
  page.on('response', (r) => { if (r.status() >= 500) errors.push(`${r.status()} ${r.url().slice(0, 120)}`); });
  const shop = await fullShop(request, 'pvcheck');
  const i = shop.ids;
  await login(page, shop.owner);
  await page.waitForURL(/\/fr\/(home|onboarding)/, { timeout: 60_000 });
  const seen: Record<string, unknown> = {};

  await open(page, '/settings/options');
  seen.d9_option = await has(page, /Société de livraison : demander au client/i);
  await shot(page, 'd9-options');

  // a second delivery company, so that there is something to choose (the block is hidden with one company only)
  const tok = ((await (await request.post(`${API}/auth/login`, { data: shop.owner })).json()) as { data: { accessToken: string } }).data.accessToken;
  const second = await seedCourier(request, { ...shop.owner, accessToken: tok, workspaceId: null } as unknown as Account, { provider: 'yalidine', isDefault: false }).catch((e) => String(e).slice(0, 200));
  seen.secondCourier = typeof second === 'string' ? second : second.id;

  await open(page, `/orders/${i.orderConfirmed}`);
  seen.d6_orderBlock = await has(page, /Société de livraison souhaitée/i);
  const sel = page.getByTestId('preferred-courier-select').first();
  if (await sel.isVisible().catch(() => false)) {
    const opts = await sel.locator('option').allInnerTexts();
    seen.d6_options = opts;
    await sel.selectOption({ index: opts.length - 1 });
    await page.waitForTimeout(1500);
    await open(page, `/orders/${i.orderConfirmed}`);
    seen.d6_saved = await has(page, /choisie par vous/i);
  }
  await shot(page, 'd6-order');

  await open(page, `/orders/${i.orderShipped}`);
  seen.d10_order = (await has(page, /De votre poche/i)) || (await has(page, /Vous gardez/i));
  await shot(page, 'd10-order-shipped');

  // the grid asks for the default company's own prices when it opens, then shows the difference per wilaya
  await open(page, '/delivery/fees');
  seen.d10_grid = await has(page, /De votre poche/i);
  const values = page.getByText(/(Domicile|Bureau) : (vous gardez )?[\d\s\u00a0\u202f]+DA/i);
  for (let k = 0; k < 20 && (await values.count()) === 0; k++) await page.waitForTimeout(2000);
  seen.d10_gridValues = await values.count();
  seen.d10_firstValues = (await values.allInnerTexts()).slice(0, 4);
  await shot(page, 'd10-fees');

  await open(page, '/analytics/delivery');
  seen.d10_stats = await has(page, /de votre poche/i);
  await shot(page, 'd10-analytics');

  await open(page, '/movements');
  seen.d11_column = await has(page, /^Valeur$/i);
  seen.d11_tile = await has(page, /pertes et casse/i);
  await shot(page, 'd11-movements');

  await open(page, '/delivery/couriers');
  await page.getByRole('button', { name: /Ajouter un transporteur/ }).first().click();
  await page.waitForTimeout(500);
  const eco = page.getByRole('dialog').last().getByText(/EcoTrack/i).first();
  if (await eco.isVisible().catch(() => false)) await eco.click().catch(() => undefined);
  await page.waitForTimeout(500);
  seen.d8_list = await has(page, /Société de livraison/i);
  await shot(page, 'd8-ecotrack');
  await page.keyboard.press('Escape');

  seen.errors = errors;
  console.log(`PVCHECK merchant ${JSON.stringify(seen, null, 1)}`);
  for (const k of ['d9_option', 'd6_orderBlock', 'd10_grid', 'd10_stats', 'd11_column', 'd11_tile', 'd8_list']) expect.soft(seen[k], k).toBe(true);
  expect.soft(errors, 'no console error and no 5xx').toEqual([]);
});

test('PV points, admin side: review links and the two AI switches are on the settings page', async ({ page, request }) => {
  mkdirSync(SHOTS, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on('response', (r) => { if (r.status() >= 500) errors.push(`${r.status()} ${r.url().slice(0, 120)}`); });
  const admin = await modAdmin(request, 'super_admin', 'qapv');
  await loginAdmin(page, admin, '/fr/admin');
  const seen: Record<string, unknown> = {};
  await open(page, '/admin/settings');
  seen.d12_panel = await has(page, /Avis sur Djaber/i);
  seen.d16_read = await has(page, /Faire lire les produits par l.IA/i);
  seen.d16_decide = await has(page, /Laisser l.IA décider seule/i);
  await shot(page, 'admin-settings');
  await open(page, '/admin/moderation');
  await shot(page, 'admin-moderation');
  seen.errors = errors;
  console.log(`PVCHECK admin ${JSON.stringify(seen, null, 1)}`);
  for (const k of ['d12_panel', 'd16_read', 'd16_decide']) expect.soft(seen[k], k).toBe(true);
  expect.soft(errors, 'no 5xx').toEqual([]);
});
