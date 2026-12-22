// QA sweep (run on demand: QA_BUTTONS=1) — every visible button and every row-menu item of each platform admin page is clicked
// once, and what it does is recorded: a dialog or a menu opens, the address changes, a request leaves, a file downloads, a
// tab opens. It flags the ones that do NOTHING and the ones that leave the admin area for the merchant app (22/12:
// « Aperçu onboarding » opened the admin's own shop). Dialog contents are not explored (the workflow cases cover them).
// Result: .local/qa/admin-buttons.json. Local test database only: some items act at once (assign, mark read).
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, type BrowserContext, type Page } from '@playwright/test';
import { loginAdmin, modAdmin } from './support/m10-mod';

const ROUTES = ['/admin', '/admin/workspaces', '/admin/users', '/admin/moderation', '/admin/reports', '/admin/support', '/admin/support/canned-replies', '/admin/plans', '/admin/subscriptions', '/admin/credits', '/admin/ai', '/admin/presets', '/admin/cms', '/admin/audit', '/admin/health', '/admin/settings', '/admin/team', '/admin/viewers/products'];
const SCOPE = ':is(main, header)';
const SKIP = /Déconnexion|Se déconnecter|Retour à mon espace|^FR$|^AR$|^EN$|Français|العربية|English/;
const MAX_PER_ROUTE = 28;
/** never clicked: they end the session or leave the admin area on purpose */
const SKIP_ITEM = /Déconnexion|Déconnecter|Se déconnecter/;
type Row = { route: string; label: string; via: string; effect: string[]; target?: string; note?: string };

const snap = (page: Page) =>
  page.evaluate(() => {
    const html = (document.querySelector('main') ?? document.body).innerHTML;
    let h = 0;
    for (let i = 0; i < html.length; i += 7) h = (h * 31 + html.charCodeAt(i)) | 0;
    return { url: location.pathname + location.search, dialogs: document.querySelectorAll('[role=dialog],[role=alertdialog]').length, menus: document.querySelectorAll('[role=menu],[role=listbox]').length, text: document.body.innerText.length, hash: h };
  });

async function observe(page: Page, context: BrowserContext, act: () => Promise<void>): Promise<{ effect: string[]; target?: string }> {
  const before = await snap(page);
  const reqs: string[] = [];
  const onReq = (r: { url(): string; method(): string }) => {
    if (r.url().includes(':4010') && r.method() !== 'OPTIONS') reqs.push(`${r.method()} ${new URL(r.url()).pathname.replace('/api/v1', '')}`);
  };
  let popup: Page | null = null;
  let download = false;
  const onPopup = (p: Page) => (popup = p);
  const onDl = () => (download = true);
  page.on('request', onReq);
  page.on('download', onDl);
  context.on('page', onPopup);
  const effect: string[] = [];
  try {
    await act();
  } catch (e) {
    effect.push(`click-error: ${String(e).split('\n')[0]?.slice(0, 90)}`);
  }
  await page.waitForTimeout(1200);
  page.off('request', onReq);
  page.off('download', onDl);
  context.off('page', onPopup);
  const after = await snap(page).catch(() => before);
  let target: string | undefined;
  if (popup) {
    const p = popup as Page;
    await p.waitForLoadState('domcontentloaded').catch(() => {});
    await p.waitForTimeout(2500);
    target = p.url().replace(/[?#].*$/, '');
    effect.push('new-tab');
    await p.close().catch(() => {});
  }
  if (after.url !== before.url) {
    effect.push('address');
    target ??= after.url;
  }
  // counted apart: a menu item that opens a dialog closes its menu at the same time
  if (after.dialogs > before.dialogs) effect.push('opens-dialog');
  else if (after.menus > before.menus) effect.push('opens-menu');
  if (download) effect.push('download');
  if (reqs.length) effect.push(`request ${reqs[0]}`);
  if (!effect.length && (after.text !== before.text || after.hash !== before.hash)) effect.push('page-changed');
  return { effect, target };
}

async function reset(page: Page, route: string) {
  for (let i = 0; i < 3; i++) {
    if (!(await page.locator('[role=dialog],[role=alertdialog],[role=menu],[role=listbox]').count())) break;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    // a leave guard asks before closing: leave
    const quit = page.getByRole('button', { name: /^Quitter/ });
    if (await quit.count()) await quit.first().click().catch(() => {});
  }
  const here = new URL(page.url());
  if (!here.pathname.endsWith(`/fr${route}`) || here.search || (await page.locator('[role=dialog],[role=alertdialog]').count())) {
    await page.goto(`/fr${route}`);
    await page.waitForLoadState('networkidle').catch(() => {});
  }
}

const labelsOf = (page: Page) =>
  page.locator(`${SCOPE} button:visible`).evaluateAll((els) =>
    els
      .filter((e) => !(e as HTMLButtonElement).disabled && e.getAttribute('aria-disabled') !== 'true' && !['switch', 'checkbox', 'radio'].includes(e.getAttribute('role') ?? '') && !e.closest('[role=dialog],[role=menu]'))
      .map((e) => (e.getAttribute('aria-label') || (e as HTMLElement).innerText || e.getAttribute('title') || '').trim().replace(/\s+/g, ' ').slice(0, 70))
      .filter(Boolean),
  );

/** Marks the first visible button carrying this label so it can be clicked again after the page re-rendered. */
const mark = (page: Page, label: string) =>
  page.evaluate(
    ([scope, wanted]) => {
      document.querySelectorAll('[data-qa-probe]').forEach((e) => e.removeAttribute('data-qa-probe'));
      const el = [...document.querySelectorAll(`${scope} button`)].find((e) => {
        const r = (e as HTMLElement).getBoundingClientRect();
        const l = (e.getAttribute('aria-label') || (e as HTMLElement).innerText || e.getAttribute('title') || '').trim().replace(/\s+/g, ' ').slice(0, 70);
        return l === wanted && r.width > 0 && !(e as HTMLButtonElement).disabled && !e.closest('[role=dialog],[role=menu]');
      });
      el?.setAttribute('data-qa-probe', '1');
      return !!el;
    },
    [SCOPE, label] as const,
  );

test('QA sweep: every button and row-menu item of the platform admin pages does something, and stays in the admin area', async ({ page, request, context }) => {
  test.skip(!process.env.QA_BUTTONS, 'on demand: QA_BUTTONS=1');
  test.setTimeout(45 * 60_000);
  page.on('dialog', (d) => void d.accept().catch(() => {}));
  const admin = await modAdmin(request, 'super_admin', 'qabtn');
  await loginAdmin(page, admin, '/fr/admin');
  const rows: Row[] = [];
  const topBar = new Set<string>();
  for (const route of ROUTES) {
    await page.goto(`/fr${route}`);
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(800);
    if (!new URL(page.url()).pathname.includes('/admin')) throw new Error(`the sweep left the admin area before ${route}: ${page.url()}`);
    // one click per distinct label; row-specific labels (names, numbers) are folded so one row stands for the list. The top bar
    // (notifications, user menu) is the same on every page: probed on the first one only
    const seen = new Set<string>(topBar);
    const labels = (await labelsOf(page)).filter((l) => {
      const k = l.replace(/\d+/g, '#').slice(0, 24);
      if (SKIP.test(l) || seen.has(k)) return false;
      seen.add(k);
      if (/^Notifications|^Menu utilisateur/.test(l)) topBar.add(k);
      return true;
    });
    for (const label of labels.slice(0, MAX_PER_ROUTE)) {
      if (!(await mark(page, label))) {
        rows.push({ route, label, via: 'button', effect: ['gone'], note: 'not on the page any more after the previous click' });
        continue;
      }
      const r = await observe(page, context, () => page.locator('[data-qa-probe="1"]').click({ timeout: 5000 }));
      rows.push({ route, label, via: 'button', ...r });
      // a menu: each enabled item is clicked once
      const items = await page.locator('[role=menu] [role=menuitem]:visible').evaluateAll((els) => els.map((e) => ({ text: (e as HTMLElement).innerText.trim().replace(/\s+/g, ' ').slice(0, 70), off: e.getAttribute('aria-disabled') === 'true' || e.hasAttribute('data-disabled') })));
      if (items.length) {
        for (const it of items) {
          if (it.off) {
            rows.push({ route, label: `${label} › ${it.text}`, via: 'menu', effect: ['greyed'] });
            continue;
          }
          if (SKIP_ITEM.test(it.text)) {
            rows.push({ route, label: `${label} › ${it.text}`, via: 'menu', effect: ['not-clicked'], note: 'ends the session' });
            continue;
          }
          await reset(page, route);
          if (!(await mark(page, label))) break;
          await page.locator('[data-qa-probe="1"]').click({ timeout: 5000 }).catch(() => {});
          const item = page.locator('[role=menu] [role=menuitem]:visible').filter({ hasText: it.text.split(' — ')[0]! }).first();
          if (!(await item.count())) {
            rows.push({ route, label: `${label} › ${it.text}`, via: 'menu', effect: ['gone'] });
            continue;
          }
          const m = await observe(page, context, () => item.click({ timeout: 5000 }));
          // the menu closing is not an effect by itself: only what follows counts
          rows.push({ route, label: `${label} › ${it.text}`, via: 'menu', effect: m.effect.filter((e) => e !== 'page-changed' || m.effect.length > 1), target: m.target });
        }
      }
      await reset(page, route);
    }
  }
  const dead = rows.filter((r) => r.effect.length === 0);
  const outside = rows.filter((r) => r.target && !/\/admin(\/|$|\?)/.test(r.target));
  writeFileSync(resolve(__dirname, '../../../.local/qa/admin-buttons.json'), JSON.stringify({ at: new Date().toISOString(), clicked: rows.length, dead, outside, rows }, null, 1));
  console.log(`SWEEP clicked=${rows.length} dead=${dead.length} outside=${outside.length}`);
  for (const r of dead) console.log(`SWEEP DEAD ${r.route} · ${r.label} (${r.via})`);
  for (const r of outside) console.log(`SWEEP OUTSIDE ${r.route} · ${r.label} → ${r.target} [${r.effect.join(', ')}]`);
});
