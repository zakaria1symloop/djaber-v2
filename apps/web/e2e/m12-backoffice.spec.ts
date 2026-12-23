// M12 — the new back office (`/backoffice/*`, docs/specs/15-back-office-v3.md; Figma page « Back office V3 — proposition »)
// against the real API. One case per screen and per tab: the screen loads for a super admin with no failed request, no
// script error, no raw text key, and never two tables (15 §3 — owner rule « one page never has 2 tables »). Then the
// journeys the owner spot-checks: « Chercher partout » (Ctrl K) and entering a shop to act (15 §4).
import { expect, test, type Page } from '@playwright/test';
import { API, authHeaders, createAccount, type Account } from './support/m1';
import { createTicket } from './support/m10-help';
import { loginAdmin, modAdmin, type ModAdmin } from './support/m10-mod';

// The same screens in another language or at another width: BO_LOCALE=ar (right to left) · BO_WIDTH=390 (a phone).
// The journeys at the end read French labels on a desktop, so they run only in the default pass.
const LOCALE = process.env.BO_LOCALE ?? 'fr';
const WIDTH = Number(process.env.BO_WIDTH ?? 1440);
const VARIANT = LOCALE !== 'fr' || WIDTH !== 1440;
const loc = (path: string) => path.replace(/^\/fr\//, `/${LOCALE}/`);

// one page for the whole file, cases in order; a failing screen does not stop the next ones
test.describe.configure({ mode: 'default' });

let admin: ModAdmin;
let merchant: Account;
let page: Page;
let wsId: string;
let wsName: string;
let ticketId: string;

/** What went wrong on the screen since the last `watch()`. */
let failed: string[] = [];
let errors: string[] = [];
const watch = () => {
  failed = [];
  errors = [];
};

test.beforeAll(async ({ request, browser }) => {
  test.setTimeout(300_000);
  admin = await modAdmin(request, 'super_admin', 'm12bo');
  merchant = await createAccount(request, { prefix: 'm12bo-shop', finishOnboarding: true });
  wsName = `Boutique BO ${Date.now().toString(36)}`;
  const ws = await (await request.patch(`${API}/workspace`, { headers: authHeaders(merchant), data: { name: wsName } })).json();
  wsId = ws.data.id;
  ticketId = (await createTicket(request, merchant)).id;
  page = await (await browser.newContext({ locale: 'fr-DZ', timezoneId: 'Africa/Algiers', viewport: { width: WIDTH, height: 900 } })).newPage();
  page.on('response', (r) => {
    // 401 = the access token of 15 minutes ran out: the app renews it and asks again
    if (r.url().includes('/api/v1/') && r.status() >= 400 && r.status() !== 401) failed.push(`${r.status()} ${r.request().method()} ${r.url().replace(/^https?:\/\/[^/]+\/api\/v1/, '')}`);
  });
  page.on('requestfailed', (r) => {
    // a request the page itself gave up (navigation away, a filter typed again) is not a failure of the server
    if (r.url().includes('/api/v1/') && !/ERR_ABORTED|NS_BINDING_ABORTED/.test(r.failure()?.errorText ?? '')) failed.push(`no answer ${r.method()} ${r.url().replace(/^https?:\/\/[^/]+\/api\/v1/, '')}`);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 300)}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|favicon|Download the React DevTools/.test(m.text())) errors.push(`console: ${m.text().slice(0, 300)}`);
  });
  await loginAdmin(page, admin, loc('/fr/backoffice'));
});

test.afterAll(async () => {
  await page?.context().close();
});

/** A text key shown instead of its text (`bo.shops.title`, `enum.Order.status.new`…). */
const RAW_KEY = /\b(?:bo|admin|adminSafety|adminOps|enum|common|channels|errors)\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+\b/g;

async function check(path: string) {
  watch();
  await page.goto(loc(path));
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 90_000 });
  // every list and panel finished loading
  await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined);
  // every list and panel finished loading: no skeleton left (a list skeleton is a `status` named « Chargement… »)
  await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0, { timeout: 60_000 });
  await expect
    .poll(() => page.evaluate(() => [...document.querySelectorAll('main [role="status"][aria-label]')].filter((e) => /Chargement|Loading|تحميل/.test(e.getAttribute('aria-label') ?? '')).length), { timeout: 60_000 })
    .toBe(0);
  await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined);
  // BO_SHOTS=<folder>: one picture per screen, for the visual review
  if (process.env.BO_SHOTS) await page.screenshot({ path: `${process.env.BO_SHOTS}/${VARIANT ? `${LOCALE}${WIDTH}_` : ''}${path.replace('/fr/backoffice', 'bo').replace(/[^a-zA-Z0-9_-]+/g, '_')}.png`, fullPage: true });
  const main = page.locator('main').first();
  const text = await main.innerText();
  const raw = [...new Set(text.match(RAW_KEY) ?? [])].filter((k) => !/\.(com|dz|fr|org|net|app|json|png|jpg|pdf|csv)$/i.test(k));
  const tables = await main.locator('table').count();
  // layout at 1440: no table wider than its box, no cell whose content runs over its neighbour, no tile whose text is
  // cut by its box, no sideways scroll of the page (seen 23/12: the subject of a ticket written over the shop's name)
  const layout = await page.evaluate((phone) => {
    const out: string[] = [];
    const rtl = document.documentElement.dir === 'rtl';
    // content past the far edge of its box: the right edge when reading left to right, the left edge in Arabic
    const past = (el: Element, box: DOMRect) => (rtl ? el.getBoundingClientRect().left < box.left - 1 : el.getBoundingClientRect().right > box.right + 1);
    const short = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push(`page scrolls sideways (${document.documentElement.scrollWidth} > ${window.innerWidth})`);
    for (const t of document.querySelectorAll('main table')) {
      const box = t.parentElement!;
      // on a phone a table scrolls sideways inside its own frame, by design: only the page itself must not
      if (!phone && box.scrollWidth > box.clientWidth + 1)
        out.push(`table wider than its box (${box.scrollWidth} > ${box.clientWidth}) — columns: ${[...t.querySelectorAll('thead th')].map((th) => `${short(th) || '·'} ${Math.round(th.getBoundingClientRect().width)}`).join(' | ')}`);
      const seen = new Set<number>();
      for (const td of t.querySelectorAll<HTMLElement>('tbody td')) {
        if (seen.has(td.cellIndex) || getComputedStyle(td).display === 'none') continue;
        const edge = td.getBoundingClientRect();
        const over = [...td.querySelectorAll<HTMLElement>('*')].find((el) => past(el, edge) && getComputedStyle(el).position !== 'absolute');
        if (over) {
          seen.add(td.cellIndex);
          out.push(`column ${td.cellIndex + 1}: « ${short(over)} » runs over the next cell`);
        }
      }
    }
    for (const tile of document.querySelectorAll<HTMLElement>('main [data-kpi-tile], main [data-testid*="kpi"]')) {
      const edge = tile.getBoundingClientRect();
      const over = [...tile.querySelectorAll<HTMLElement>('*')].find((el) => past(el, edge));
      if (over) out.push(`tile « ${short(tile)} »: its text is wider than the tile`);
    }
    return out;
  }, WIDTH < 768);
  expect({ path, failed, errors, raw, layout, tables: tables <= 1 ? 'ok' : `${tables} tables` }).toEqual({ path, failed: [], errors: [], raw: [], layout: [], tables: 'ok' });
  expect(text.trim().length, `${path}: the screen has content`).toBeGreaterThan(40);
}

const tabs = (base: string, keys: string[], param = 'tab') => keys.map((k, i) => (i === 0 ? base : `${base}${base.includes('?') ? '&' : '?'}${param}=${k}`));

const SCREENS: string[] = [
  '/fr/backoffice',
  ...tabs('/fr/backoffice/shops', ['shops', 'accounts']),
  ...tabs('/fr/backoffice/moderation', ['products', 'shops', 'reported', 'customers', 'ai', 'appeals', 'decisions', 'rules']),
  ...tabs('/fr/backoffice/support', ['tickets', 'canned', 'deletions', 'incidents']),
  ...tabs('/fr/backoffice/payments', ['subscriptions', 'invoices', 'to-record', 'credits', 'promos']),
  ...tabs('/fr/backoffice/ai', ['instructions', 'models', 'usage', 'costs', 'calculator', 'quality', 'presets', 'learning']),
  ...tabs('/fr/backoffice/social', ['all', 'facebook', 'instagram', 'reconnect']),
  '/fr/backoffice/social/meta',
  '/fr/backoffice/journal',
  ...tabs('/fr/backoffice/settings', ['offers', 'packs', 'pricing']),
  ...tabs('/fr/backoffice/settings?section=contents', ['help', 'announcement', 'legal', 'email', 'plan_text', 'system_message_default', 'page']),
  '/fr/backoffice/settings?section=app',
  '/fr/backoffice/settings?section=rules',
  '/fr/backoffice/settings?section=team',
  ...tabs('/fr/backoffice/settings?section=jobs', ['failed', 'queues']),
  '/fr/backoffice/account',
];
SCREENS.push(...tabs('/fr/backoffice/reports', ['overview', 'shops', 'sales', 'ai', 'delivery', 'social', 'revenue', 'customers', 'exports']));

for (const path of SCREENS) {
  test(`screen ${path.replace('/fr/backoffice', '') || '/'} loads clean`, async () => {
    test.setTimeout(240_000);
    await check(path);
  });
}

test('the record of a shop: every tab loads clean', async () => {
  test.setTimeout(600_000);
  for (const path of tabs(`/fr/backoffice/shops/${wsId}`, ['summary', 'billing', 'team', 'ai', 'orders', 'journal'])) await check(path);
  if (!VARIANT) await expect(page.getByRole('heading', { level: 1 })).toContainText(wsName);
});

test('the page of a ticket loads clean', async () => {
  test.setTimeout(240_000);
  await check(`/fr/backoffice/support/${ticketId}`);
});

// the journeys: French labels, desktop width — defined only in the default pass
if (!VARIANT) {
test('the menu shows the ten areas and marks the current one', async () => {
  await page.goto('/fr/backoffice/shops');
  const nav = page.getByRole('navigation').first();
  for (const label of ['Accueil', 'Boutiques', 'Modération', 'Support', 'Paiements', 'IA', 'Réseaux sociaux', 'Rapports', 'Journal', 'Configuration'])
    await expect(nav.getByRole('link').filter({ has: page.getByText(label, { exact: true }) }).first()).toBeVisible();
  await expect(nav.getByRole('link').filter({ has: page.getByText('Boutiques', { exact: true }) }).first()).toHaveAttribute('aria-current', 'page');
});

test('« Chercher partout » (Ctrl K) finds the shop and opens its record', async () => {
  test.setTimeout(120_000);
  await page.goto('/fr/backoffice/journal');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 });
  await page.keyboard.press('Control+k');
  const dialog = page.getByTestId('bo-search');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('searchbox').or(dialog.getByRole('textbox')).first().fill(wsName);
  const hit = dialog.getByTestId('bo-search-shops').first();
  await expect(hit).toContainText(wsName, { timeout: 20_000 });
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/fr/backoffice/shops/${wsId}`), { timeout: 30_000 });
  await expect(page.getByRole('heading', { level: 1 })).toContainText(wsName, { timeout: 30_000 });
});

test('entering the shop to act: the rules are said, the bar says the mode, « Quitter » returns to the record, the journal keeps the session', async () => {
  test.setTimeout(300_000);
  await page.goto(`/fr/backoffice/shops/${wsId}`);
  await page.getByTestId('bo-shop-enter').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(`Entrer dans « ${wsName} »`);
  // a super admin enters to act by default; what stays closed is said before entering
  await expect(dialog.getByTestId('enter-shop-rules')).toContainText('enregistrée');
  await expect(dialog.getByTestId('enter-shop-closed')).toBeVisible();
  const go = dialog.getByRole('button', { name: 'Entrer et agir' });
  await expect(go).toBeDisabled();
  await dialog.locator('#f-reason').fill('Test E2E : vérifier la fiche produit de la boutique');
  await go.click();
  await expect(page).toHaveURL(/\/fr\/home/, { timeout: 90_000 });
  await expect(page.getByText(`Vous agissez dans ${wsName}`, { exact: false }).first()).toBeVisible({ timeout: 60_000 });
  // inside the shop, as its team sees it: the product list answers (no 403)
  watch();
  await page.getByRole('link', { name: 'Produits', exact: true }).first().click();
  await expect(page).toHaveURL(/\/fr\/products/, { timeout: 60_000 });
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 });
  await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined);
  expect(failed).toEqual([]);
  await page.getByTestId('impersonation-quit').click();
  await expect(page).toHaveURL(new RegExp(`/fr/backoffice/shops/${wsId}`), { timeout: 90_000 });
  await expect(page.getByTestId('impersonation-quit')).toHaveCount(0);
  // the session is in the journal of the shop, under the admin's name
  await page.goto(`/fr/backoffice/shops/${wsId}?tab=journal`);
  await expect(page.locator('main')).toContainText('Test E2E : vérifier la fiche produit', { timeout: 60_000 });
});
}
