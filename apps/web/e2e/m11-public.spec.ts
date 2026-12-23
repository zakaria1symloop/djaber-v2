// M11 — public site (web-public): PublicLayout (PUB-01), landing / features, pricing (AT-PUB-01), legal CMS pages
// (AT-PUB-02), public help centre, Meta data-deletion `?lang=` (AT-PUB-03 UI), public account deletion (AT-PUB-04), SEO.
// Real API (fake drivers). CMS entries are created through the platform admin API with unique keys. Every visitor
// context gets its own `X-Forwarded-For` address so the 3 / h / IP limits of the public forms stay per test.
import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Browser } from '@playwright/test';
import { expectNoA11yViolations } from './support/a11y';
import { API, apiReady, authHeaders, createAccount, mailLink, waitForMail } from './support/m1';
import { adminHeaders, platformAdmin, type Admin } from './support/m10-help';
import { inviteMember } from './support/m9';

test.describe.configure({ timeout: 180_000 });

const digits = (s: string) => s.replace(/\s/g, '');
const ip = () => `10.${1 + Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;
async function visitor(browser: Browser) {
  return browser.newContext({ locale: 'fr-DZ', timezoneId: 'Africa/Algiers', extraHTTPHeaders: { 'X-Forwarded-For': ip() } });
}
const data = async <T>(request: APIRequestContext, path: string): Promise<T> => ((await (await request.get(`${API}${path}`)).json()) as { data: T }).data;
// streamed pages: the skeleton is replaced once the server content is revealed (the hidden copy is gone by then)
const settled = (page: import('@playwright/test').Page) => expect(page.getByTestId('public-skeleton')).toHaveCount(0);
const noHorizontalScroll = async (page: import('@playwright/test').Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

type Plan = { slug: string; name: string; priceMonthly: number; priceYearly: number; yearlyDiscountPct?: number; trialDays: number };
const sections = (body: string) => body.split('\n').filter((l) => /^##\s/.test(l)).length;

test.beforeAll(async ({ request }) => {
  test.skip(!(await apiReady(request)), 'API not reachable');
});

test('PUB-01 — landing: header links, hero, 6 feature blocks, plans, footer, hreflang; axe', async ({ browser, request }) => {
  const [hero, features, plans] = await Promise.all([data<{ title: string }>(request, '/cms/landing?lang=fr'), data<{ body: string }>(request, '/cms/features?lang=fr'), data<Plan[]>(request, '/plans')]);
  const ctx = await visitor(browser);
  const page = await ctx.newPage();
  await page.goto('/fr');
  await expect(page).toHaveURL(/\/fr$/);
  await settled(page);
  await expect(page.locator('#main').getByTestId('landing')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(hero.title);
  const nav = page.getByRole('navigation', { name: 'Navigation principale' });
  for (const name of ['Fonctionnalités', 'Tarifs', 'Aide', 'Statut']) await expect(nav.getByRole('link', { name })).toBeVisible();
  // header: one line of plain text, no line under it, nothing moves; the same font for the links and the languages
  const header = page.getByTestId('public-header');
  await expect(header).toHaveCSS('border-bottom-width', '0px');
  await expect(header.getByRole('group').getByRole('button')).toHaveText(['fr', 'ar', 'en']);
  for (const el of [nav.getByRole('link').first(), header.getByRole('group').getByRole('button').first()]) {
    await expect(el).toHaveCSS('transition-duration', '0s');
    expect(await el.evaluate((e) => [getComputedStyle(e).fontFamily === getComputedStyle(document.body).fontFamily, (e as HTMLElement).offsetHeight >= 44])).toEqual([true, true]);
  }
  await expect(page.getByTestId('feature-block')).toHaveCount(sections(features.body));
  await expect(page.getByTestId('pricing-plan')).toHaveCount(plans.length);
  const footer = page.getByTestId('public-footer');
  const links = footer.getByRole('link');
  await expect(links).toHaveText(['Conditions', 'Confidentialité', 'Cookies', 'Règles de contenu', 'Suppression des données', 'Supprimer mon compte', 'Statut', 'Contact']);
  await expect(footer.getByRole('group', { name: 'Application mobile' }).locator('> span')).toHaveText(['Google Play · bientôt disponible', 'App Store · bientôt disponible']);
  await expect(footer).toContainText(`© Djaber.ai ${new Date().getFullYear()}`);
  // one line of links on a computer; on a phone two columns that a finger can hit
  const boxes = () => links.evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).map((r) => ({ x: Math.round(r.x), y: Math.round(r.y), h: Math.round(r.height) })));
  const size = page.viewportSize()!;
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    expect(new Set((await boxes()).map((r) => r.y)).size).toBe(1);
  }
  await page.setViewportSize({ width: 360, height: 740 });
  expect(new Set((await boxes()).map((r) => r.x)).size).toBe(2);
  expect(Math.min(...(await boxes()).map((r) => r.h))).toBeGreaterThanOrEqual(44);
  await noHorizontalScroll(page);
  await page.setViewportSize(size);
  // SEO: title, description, canonical + hreflang alternates
  await expect(page).toHaveTitle(/Djaber\.ai/);
  await expect(page.locator('link[rel="alternate"][hreflang="ar"]')).toHaveAttribute('href', /\/ar$/);
  await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveAttribute('href', /\/fr$/);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /.+/);
  await expectNoA11yViolations(page);
  await nav.getByRole('link', { name: 'Fonctionnalités' }).click();
  await expect(page).toHaveURL(/\/fr\/features$/);
  await expect(page.getByTestId('feature-block')).toHaveCount(sections(features.body));
  await expect(nav.getByRole('link', { name: 'Fonctionnalités' })).toHaveAttribute('aria-current', 'page');
  // Arabic mirrors without horizontal scroll
  await page.goto('/ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await settled(page);
  await expect(page.locator('#main').getByTestId('landing')).toBeVisible();
  await noHorizontalScroll(page);
  await ctx.close();
});

test('AT-PUB-06 — vitrine hero: the order of the chat fills the order sheet of the merchant, Messenger / Instagram, pause, reduced motion, 5 widths fr / ar, phone menu', async ({ browser }) => {
  const ctx = await visitor(browser);
  const page = await ctx.newPage();
  await page.goto('/fr');
  await settled(page);
  const stage = page.getByTestId('hero-stage');
  await expect(stage).toHaveAttribute('data-scene', 'fashion');
  // plays by itself, up to the complete order on the merchant's sheet; no order number before the customer's yes
  await expect(stage).toContainText('Commande en cours');
  await expect(stage).toHaveAttribute('data-step', '8', { timeout: 25_000 });
  await expect(stage).toContainText('Nouvelle commande');
  await expect(stage).toContainText('CMD-1042');
  await expect(stage).toContainText(/4\s850 DA/);
  await expect(page.getByTestId('hero-facts').getByRole('listitem')).toHaveCount(4);
  // pause: the step no longer moves; the other network can still be opened and shows its finished order
  await page.getByTestId('hero-play').click();
  await expect(stage).toHaveAttribute('data-playing', 'false');
  await page.getByTestId('hero-platform-instagram').click();
  await expect(stage).toHaveAttribute('data-scene', 'beauty');
  await expect(stage).toHaveAttribute('data-step', '8');
  await expect(page.getByTestId('hero-platform-instagram')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(1500);
  await expect(stage).toHaveAttribute('data-step', '8');
  await expectNoA11yViolations(page);
  for (const locale of ['fr', 'ar'])
    for (const width of [360, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`/${locale}`);
      await settled(page);
      // the streamed page is in the document twice for a few milliseconds: wait for the single one
      await expect(page.getByTestId('hero-stage')).toHaveCount(1);
      await expect(page.getByTestId('hero-stage')).toBeVisible();
      await noHorizontalScroll(page);
    }
  // phone menu: pages and languages
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await page.getByTestId('public-header').evaluate((e) => e.firstElementChild!.scrollWidth - e.firstElementChild!.clientWidth)).toBe(0);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByTestId('public-nav-menu').click();
  expect(Math.min(...(await page.getByRole('menuitem').evaluateAll((all) => (all as HTMLElement[]).map((e) => e.offsetHeight).filter(Boolean))))).toBeGreaterThanOrEqual(44);
  await page.getByRole('menuitem', { name: 'Français' }).click();
  await expect(page).toHaveURL(/\/fr$/);
  // status page on a phone: the long « S'abonner » action is in the menu and opens its dialog
  await page.goto('/fr/status');
  await settled(page);
  await expect(page.getByTestId('status-subscribe-open')).toBeHidden();
  await page.getByTestId('public-nav-menu').click();
  await page.getByRole('menuitem', { name: /S.abonner aux incidents/ }).click();
  await expect(page.getByTestId('status-subscribe-email')).toBeVisible();
  await ctx.close();

  // reduced motion: the finished order at once, nothing moves
  const calm = await browser.newContext({ locale: 'fr-DZ', reducedMotion: 'reduce', extraHTTPHeaders: { 'X-Forwarded-For': ip() } });
  const still = await calm.newPage();
  await still.goto('/fr');
  await settled(still);
  await expect(still.getByTestId('hero-stage')).toHaveAttribute('data-step', '8');
  await expect(still.getByTestId('hero-stage')).toHaveAttribute('data-playing', 'false');
  await calm.close();
});

test('AT-PUB-07 — vitrine section 4: the AI reads the page post by post and fills the catalogue, pause, reduced motion, 5 widths fr / ar', async ({ browser }) => {
  const ctx = await visitor(browser);
  const page = await ctx.newPage();
  await page.goto('/fr');
  await settled(page);
  const stage = page.getByTestId('page-stage');
  // waits for the visitor: nothing plays while it is below the screen
  await page.waitForTimeout(1200);
  await expect(stage).toHaveAttribute('data-step', '0');
  await stage.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await expect(stage).toContainText('L’IA lit la publication 2 sur 9', { timeout: 10_000 });
  await expect(stage).toContainText('1 produit');
  await page.getByTestId('page-play').click();
  await expect(stage).toHaveAttribute('data-playing', 'false');
  const held = await stage.getAttribute('data-step');
  await page.waitForTimeout(2800);
  await expect(stage).toHaveAttribute('data-step', held!);
  await page.getByTestId('page-play').click();
  await expect(stage).toHaveAttribute('data-step', '11', { timeout: 30_000 });
  for (const text of ['produits trouvés', '8 produits', '7 produits importés', 'À compléter']) await expect(stage).toContainText(text);
  await expect(page.getByTestId('page-panels').getByRole('heading', { level: 3 })).toHaveCount(2);
  await expectNoA11yViolations(page);
  await ctx.close();

  // reduced motion: the full catalogue at once, each photo in its place, no button
  const calm = await browser.newContext({ locale: 'fr-DZ', reducedMotion: 'reduce', extraHTTPHeaders: { 'X-Forwarded-For': ip() } });
  const still = await calm.newPage();
  for (const locale of ['fr', 'ar'])
    for (const width of [360, 390, 768, 1024, 1440]) {
      await still.setViewportSize({ width, height: 800 });
      await still.goto(`/${locale}`);
      await settled(still);
      await expect(still.getByTestId('page-stage')).toHaveAttribute('data-step', '11');
      await expect(still.getByTestId('page-play')).toBeHidden();
      await expect
        .poll(
          () =>
            still.getByTestId('page-stage').evaluate((el) => {
              const at = (q: string) => [...el.querySelectorAll(q)].map((x) => x.getBoundingClientRect());
              const photos = at('[data-flyer]:not([data-flyer=sale])');
              const slots = at('[data-slot]');
              return photos.length === 8 && photos.every((r, i) => Math.abs(r.left - slots[i]!.left) < 1.5 && Math.abs(r.top - slots[i]!.top) < 1.5 && Math.abs(r.width - slots[i]!.width) < 1.5);
            }),
          { message: `${locale} ${width}` },
        )
        .toBe(true);
      await noHorizontalScroll(still);
    }
  await calm.close();
});

test('AT-PUB-08 — vitrine section 2: the delivery companies turn and one is taken, the scroll drives its van from the shop to the door, the signs fill in, reduced motion, 5 widths fr / ar', async ({ browser }) => {
  const plain = (text: string | null) => (text ?? '').replace(/[\s\u00a0\u202f]+/g, ' ').replace(/[\u2066-\u2069]/g, '').trim();
  const ctx = await visitor(browser);
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/fr');
  await settled(page);
  // two neighbours never show the same subject
  expect(await page.locator('section[data-testid^=vitrine-]').evaluateAll((all) => all.map((x) => x.getAttribute('data-testid')))).toEqual(['vitrine-delivery', 'vitrine-prices', 'vitrine-page', 'vitrine-stock', 'vitrine-day']);
  // the same space between two sections, without a line
  expect(
    await page.locator('[data-testid=landing-hero], section[data-testid^=vitrine-]').evaluateAll((all) => all.map((e, i) => [getComputedStyle(e).borderBottomWidth, getComputedStyle(e).borderTopWidth, i ? Math.round(e.getBoundingClientRect().top - all[i - 1]!.getBoundingClientRect().bottom) : 160])),
  ).toEqual(Array.from({ length: 6 }, () => ['0px', '0px', 160]));
  const section = page.getByTestId('vitrine-delivery');
  const road = page.getByTestId('road');
  const sign = (i: number) => road.locator('ol > li').nth(i).locator('[data-on]');
  const flying = (id: string) => page.locator(`[data-handover=${id}]`);
  const parcelAt = (place: string) => road.locator(`[data-parcel=${place}]`);
  await expect(section.getByRole('heading', { level: 2, name: 'De la commande à la porte du client' })).toHaveCount(1);
  expect(await road.evaluate((e) => e.getBoundingClientRect().width / window.innerWidth)).toBeCloseTo(0.8, 2);
  // 0: the section has just stopped on the screen; 1: it is about to leave
  const go = (part: number) =>
    section.evaluate((e, x) => {
      const pinned = e.firstElementChild!;
      window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - parseFloat(getComputedStyle(pinned).top) + x * (e.clientHeight - pinned.clientHeight));
    }, part);
  const progress = async () => Number(await road.getAttribute('data-progress'));

  // the order of the hero becomes the parcel in front of the shop
  await expect(flying('parcel')).toHaveAttribute('data-state', 'waiting');
  await go(-0.2);
  await expect(flying('parcel')).toHaveAttribute('data-state', 'flying');
  await expect(parcelAt('shop')).toHaveCSS('opacity', '0');
  await go(0);
  await expect(flying('parcel')).toHaveAttribute('data-state', 'landed');
  await expect(parcelAt('shop')).toHaveCSS('opacity', '1');
  await expect(parcelAt('shop')).toBeVisible();
  await expect(road).toHaveAttribute('data-moment', '0');
  // the companies turn above the shop, one is taken, the visitor can take another one; its logo is on the van
  const couriers = page.getByTestId('couriers');
  await expect(couriers).toHaveAttribute('data-picked', 'false');
  await go(0.18);
  await expect(couriers).toHaveAttribute('data-picked', 'true');
  await expect(couriers.getByRole('button')).toHaveCount(3);
  await expect(couriers.getByRole('button', { name: 'ZR Express' })).toHaveAttribute('aria-pressed', 'true');
  const onVan = road.locator('[data-logo]').last();
  await expect(onVan).toHaveAttribute('data-logo', 'zrexpress');
  const yalidine = couriers.getByRole('button', { name: 'Yalidine' });
  const small = (await yalidine.boundingBox())!.width;
  await yalidine.click();
  await expect(yalidine).toHaveAttribute('aria-pressed', 'true');
  await expect(onVan).toHaveAttribute('data-logo', 'yalidine');
  await expect.poll(async () => (await yalidine.boundingBox())!.width).toBeGreaterThan(small * 1.4);
  await expect(road).toHaveAttribute('data-moment', '0');
  // the van takes the parcel; the signs fill in one after the other
  await go(0.47);
  await expect(road).toHaveAttribute('data-moment', '1');
  await expect(parcelAt('shop')).toBeHidden();
  await expect(sign(0)).toHaveAttribute('data-on', 'true');
  await expect(sign(1)).toHaveAttribute('data-on', 'false');
  await expect(sign(0)).toContainText(/Cliente appelée\s*Commande confirmée\s*Bordereau prêt/);
  await go(0.6);
  await expect(road).toHaveAttribute('data-moment', '2');
  await expect.poll(async () => plain(await sign(1).textContent())).toBe('Livraison ajoutée600 DA600 DA69 wilayas, un prix pour chacune');
  await go(0.72);
  await expect(road).toHaveAttribute('data-moment', '3');
  await expect(sign(2)).toContainText(/Votre client suit son colis\s*En livraison/);
  await expect(parcelAt('house')).toBeHidden();
  await go(1);
  await expect.poll(progress).toBe(1);
  await expect(parcelAt('house')).toBeVisible();
  await expect.poll(async () => plain(await page.getByTestId('delivery-end').textContent())).toBe('Livré.Encaissé à la porte : 6 800 DA6 800 DA');
  await expectNoA11yViolations(page);
  // the van drives back when the visitor scrolls up, and nothing moves by itself
  await go(0.47);
  await expect(road).toHaveAttribute('data-moment', '1');
  await expect(parcelAt('house')).toBeHidden();
  await expect.poll(async () => { const p = await progress(); await page.waitForTimeout(250); return (await progress()) === p; }).toBe(true);
  await ctx.close();

  // reduced motion: a long picture to push sideways, everything written, no flying object
  const calm = await browser.newContext({ locale: 'fr-DZ', reducedMotion: 'reduce', extraHTTPHeaders: { 'X-Forwarded-For': ip() } });
  const still = await calm.newPage();
  for (const locale of ['fr', 'ar'])
    for (const width of [360, 390, 768, 1024, 1440]) {
      await still.setViewportSize({ width, height: 800 });
      await still.goto(`/${locale}`);
      await settled(still);
      const street = still.getByTestId('road');
      await street.scrollIntoViewIfNeeded();
      await expect(street).toHaveAttribute('role', 'region');
      await expect(street.locator('ol [data-on=true]')).toHaveCount(3);
      expect(await street.evaluate((e) => Math.round((e.getBoundingClientRect().width / document.documentElement.clientWidth) * 100))).toBe(width < 768 ? 100 : 80);
      // no word of a sign is cut
      expect(await street.locator('ol [data-on] > div').evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).map((e) => e.textContent))).toEqual([]);
      await street.evaluate((e) => e.scrollTo({ left: (getComputedStyle(e).direction === 'rtl' ? -1 : 1) * e.scrollWidth }));
      await expect(still.getByTestId('delivery-end')).toBeInViewport();
      expect(await still.locator('[data-handover]').evaluateAll((all) => all.map((e) => getComputedStyle(e).opacity))).toEqual(['0', '0', '0', '0', '0']);
      // the sections after it: every plan, the shelves at the end of the day, every feature with its screen
      await expect(still.getByTestId('vitrine-prices').getByTestId('pricing-plan').first()).toBeVisible();
      expect(await still.locator('[data-shelf]').evaluateAll((all) => all.map((e) => [e.getAttribute('data-stock'), e.querySelectorAll('[data-here=true]').length]))).toEqual([['2', 2], ['3', 3], ['8', 8], ['9', 9]]);
      expect(await still.getByTestId('feature-block').evaluateAll((all) => all.map((e) => [getComputedStyle(e).opacity, e.querySelectorAll('[data-on=true]').length]))).toEqual(Array.from({ length: 6 }, () => ['1', 1]));
      await noHorizontalScroll(still);
    }
  await calm.close();
});

test('AT-PUB-09 — vitrine section 3: the plans of the API on a hanging sign that swings with the scroll; the sale comes from the parcel delivered', async ({ browser, request }) => {
  const plans = await data<Plan[]>(request, '/plans');
  const ctx = await visitor(browser);
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/fr');
  await settled(page);
  const section = page.getByTestId('vitrine-prices');
  await expect(section.getByRole('heading', { level: 2 })).toHaveText(/^Un vendeur IA pour votre page, à partir de\s+0\s+DA$/);
  const boards = section.getByTestId('pricing-plan');
  await expect(boards).toHaveCount(plans.length);
  const money = (n: number) => new RegExp(String(n).replace(/\B(?=(\d{3})+$)/g, '\\s'));
  for (const [i, p] of plans.entries()) {
    await expect(boards.nth(i).getByRole('heading', { level: 3 })).toContainText(p.name);
    await expect(boards.nth(i)).toContainText(money(p.priceMonthly));
    await expect(section.getByTestId(`pricing-cta-${p.slug}`)).toHaveAttribute('href', new RegExp(`/fr/signup\\?plan=${p.slug}&cycle=monthly$`));
  }
  await expect(section.getByRole('link', { name: 'Voir les tarifs' })).toHaveAttribute('href', /\/fr\/pricing$/);
  // the notification leaves the parcel and lands above the title
  const to = (part: number) => section.evaluate((e, x) => window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - window.innerHeight * x), part);
  const flying = page.locator('[data-handover=sale]');
  await to(0.7);
  await expect(flying).toHaveAttribute('data-state', 'flying');
  await expect(section.locator('[data-link=sale]')).toHaveCSS('opacity', '0');
  await to(0.1);
  await expect(flying).toHaveAttribute('data-state', 'landed');
  await expect(section.locator('[data-link=sale]')).toHaveCSS('opacity', '1');
  await expect(section.locator('[data-link=sale]')).toContainText(/Colis livré\s*CMD-1042 · 6\s800\sDA/);
  // the sign swings, then hangs straight again
  const turn = () => boards.last().evaluate((e) => Math.abs(Number(e.style.getPropertyValue('--turn'))));
  await expect.poll(turn, { intervals: [30] }).toBeGreaterThan(0.2);
  await expect.poll(turn, { timeout: 9000 }).toBe(0);
  await expectNoA11yViolations(page);
  // Instagram goes from the Pro plan into the phone of the next section
  await page.getByTestId('vitrine-page').evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - window.innerHeight * 0.6));
  await expect(page.locator('[data-handover=instagram]')).toHaveAttribute('data-state', 'flying');
  await expect(page.locator('[data-handover=instagram]')).toBeInViewport();
  await page.getByTestId('vitrine-page').evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - window.innerHeight * 0.1));
  await expect(page.locator('[data-handover=instagram]')).toHaveAttribute('data-state', 'landed');
  await ctx.close();
});

test('AT-PUB-10 — vitrine section 5: what stands on the shelves is what the labels say, after an order, a counter sale and a purchase', async ({ browser }) => {
  const ctx = await visitor(browser);
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/fr');
  await settled(page);
  const section = page.getByTestId('vitrine-stock');
  const stage = page.getByTestId('stock-stage');
  await expect(section.getByRole('heading', { level: 2, name: 'Un stock toujours juste' })).toHaveCount(1);
  await expect(stage).toHaveAttribute('data-step', '0');
  const to = (part: number) => section.evaluate((e, x) => window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - window.innerHeight * x), part);
  await to(0.6);
  await expect(page.locator('[data-handover=product]')).toHaveAttribute('data-state', 'flying');
  await to(0.1);
  await expect(page.locator('[data-handover=product]')).toHaveAttribute('data-state', 'landed');
  const shelves = () => page.locator('[data-shelf]').evaluateAll((all) => all.map((e) => [e.getAttribute('data-stock'), String(e.querySelectorAll('[data-here=true]').length), e.getAttribute('data-low')]));
  for (const [step, expected] of [
    ['1', [['2', '2', 'false'], ['5', '5', 'false'], ['2', '2', 'true'], ['9', '9', 'false']]],
    ['2', [['2', '2', 'false'], ['3', '3', 'true'], ['2', '2', 'true'], ['9', '9', 'false']]],
    ['4', [['2', '2', 'false'], ['3', '3', 'true'], ['8', '8', 'false'], ['9', '9', 'false']]],
  ] as const) {
    await expect(stage).toHaveAttribute('data-step', step, { timeout: 12_000 });
    expect(await shelves()).toEqual(expected);
  }
  await expect(page.locator('[data-link=stock-phone]')).toContainText(/Achat reçu.*Stock bas.*Vente au comptoir.*Commande en ligne/s);
  // the visitor can stop it
  await page.getByTestId('stock-play').click();
  await expect(stage).toHaveAttribute('data-playing', 'false');
  await expectNoA11yViolations(page);
  await ctx.close();
});

test('AT-PUB-11 — vitrine section 6: the blocks of the CMS pass around the phone, the clock goes from 02:14 to 22:30 with the scroll', async ({ browser, request }) => {
  const features = await data<{ title: string; body: string }>(request, '/cms/features?lang=fr');
  const titles = features.body.split('\n').filter((l) => /^##\s/.test(l)).map((l) => l.replace(/^##\s+/, '').trim());
  const ctx = await visitor(browser);
  const page = await ctx.newPage();
  for (const [width, height] of [[1440, 900], [390, 800], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('/fr');
    await settled(page);
    const section = page.getByTestId('vitrine-day');
    const day = page.getByTestId('day');
    await expect(section.getByRole('heading', { level: 2, name: features.title })).toHaveCount(1);
    expect(await section.getByRole('heading', { level: 3 }).allTextContents()).toEqual(titles);
    // the phone of the shelves becomes the phone of this section
    await section.evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - window.innerHeight * 0.5));
    await expect(page.locator('[data-handover=phone]')).toHaveAttribute('data-state', 'flying');
    await expect(page.locator('[data-link=stock-phone]')).toHaveCSS('opacity', '0');
    const go = (part: number) => day.evaluate((e, x) => window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY + x * (e.clientHeight - e.firstElementChild!.clientHeight)), part);
    for (const [i, time] of ['02:14', '09:30', '11:05', '15:40', '19:00', '22:30'].entries()) {
      await go(i / 5);
      await expect(day).toHaveAttribute('data-time', time);
      await expect(day).toHaveAttribute('data-block', String(i));
      const block = page.getByTestId('feature-block').nth(i);
      await expect(block).toHaveCSS('opacity', '1');
      await expect(block).toBeInViewport({ ratio: 1 });
      // the text is not on the phone, and no other block shows
      expect(await page.locator('[data-testid=feature-block][data-on=true]').count()).toBe(1);
    }
    await expect(page.locator('[data-handover=phone]')).toHaveAttribute('data-state', 'landed');
    await noHorizontalScroll(page);
  }
  await expectNoA11yViolations(page);
  await expect(page.getByTestId('landing-trial-end')).toHaveAttribute('href', /\/fr\/signup$/);
  await ctx.close();
});

test('AT-PUB-01 — pricing lists the visible plans only, yearly toggle −17 %, FAQ, CTA → sign-up with the trial', async ({ browser, request }) => {
  const [plans, faq, packs] = await Promise.all([data<Plan[]>(request, '/plans'), data<{ body: string }>(request, '/cms/pricing-faq?lang=fr'), data<{ priceWebDzd: number }[]>(request, '/credit-packs')]);
  const paid = plans.filter((p) => p.priceMonthly > 0);
  const pct = Math.max(...paid.map((p) => (p.yearlyDiscountPct && p.yearlyDiscountPct > 0 ? Math.round(p.yearlyDiscountPct) : Math.round(((p.priceMonthly * 12 - p.priceYearly) * 100) / (p.priceMonthly * 12)))));
  const ctx = await visitor(browser);
  const page = await ctx.newPage();
  await page.goto('/fr/pricing');
  await settled(page);
  const cards = page.getByTestId('pricing-plan');
  await expect(cards).toHaveCount(plans.length);
  expect(await cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-plan')))).toEqual(plans.map((p) => p.slug));
  await expect(page.getByTestId('pricing-cards')).not.toContainText('Agence');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Un vendeur IA pour votre page, à partir de');
  await expect(page.getByTestId('pricing-note')).toContainText(`packs de crédits à partir de`);
  expect(digits(await page.getByTestId('pricing-note').innerText())).toContain(`${Math.min(...packs.map((p) => p.priceWebDzd))}DA`);

  // monthly → yearly: −17 % label computed from the plans, monthly equivalent + "facturé … DA / an", URL keeps the cycle
  // « jusqu'à » when the plans do not all save the same (QA 13/12)
  const yearly = page.getByRole('radio', { name: new RegExp(`^Annuel(, jusqu’à)? −${pct} %$`) });
  await expect(page.getByRole('radio', { name: 'Mensuel' })).toHaveAttribute('aria-checked', 'true');
  await yearly.click();
  await expect(yearly).toHaveAttribute('aria-checked', 'true');
  await expect(page).toHaveURL(/\?cycle=yearly$/);
  const first = paid[0]!;
  const card = page.locator(`[data-testid="pricing-plan"][data-plan="${first.slug}"]`);
  // mono labels are upper-cased by CSS: compare without case
  expect(digits(await card.innerText()).toLowerCase()).toContain(`${Math.round(first.priceYearly / 12)}da/mois·annuel`);
  expect(digits(await card.innerText()).toLowerCase()).toContain(`facturé${first.priceYearly}da/an`);

  // FAQ: one accordion item per `## ` question of the CMS entry
  const items = page.getByTestId('faq-item');
  await expect(items).toHaveCount(sections(faq.body));
  await items.first().locator('summary').click();
  await expect(items.first()).toHaveAttribute('open', '');
  await expectNoA11yViolations(page);

  // CTA of a paid plan → sign-up (the 14-day trial starts there)
  const cta = page.getByTestId(`pricing-cta-${first.slug}`);
  await expect(cta).toHaveText(`Essai gratuit ${first.trialDays} j`);
  await cta.click();
  await expect(page).toHaveURL(new RegExp(`/fr/signup\\?plan=${first.slug}&cycle=yearly$`));
  await expect(page.locator('#email')).toBeVisible();

  await page.goto('/ar/pricing?cycle=yearly');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('radio').nth(1)).toHaveAttribute('aria-checked', 'true');
  await noHorizontalScroll(page);
  await ctx.close();
});

test.describe('CMS pages (platform admin entries)', () => {
  test.describe.configure({ mode: 'serial' });
  let admin: Admin;
  const suffix = Date.now().toString(36);
  const legalKey = `e2e-legal-${suffix}`;
  const draftKey = `e2e-draft-${suffix}`;
  const guideKey = `e2e-guide-pub-${suffix}`;
  let draftId = '';

  const cms = async (request: APIRequestContext, method: 'post' | 'put', path: string, body: unknown) => {
    const r = await request[method](`${API}${path}`, { headers: { ...adminHeaders(admin), 'Idempotency-Key': randomUUID() }, data: body });
    const j = (await r.json()) as { data: { id: string } };
    expect(r.ok(), `${path} → ${r.status()} ${JSON.stringify(j)}`).toBeTruthy();
    return j.data;
  };

  test.beforeAll(async ({ request }) => {
    test.setTimeout(180_000);
    admin = await platformAdmin(request, 'super_admin', 'm11pub');
    // a legal page published in French only, then edited: v1 → v2
    const legal = await cms(request, 'post', '/admin/cms', { key: legalKey, type: 'legal', locales: { fr: { title: `CGU e2e ${suffix}`, body: '## 1. Objet\n\nAncien texte de l’objet.\n\n## 2. Compte\n\nTexte commun.' } } });
    await cms(request, 'post', `/admin/cms/${legal.id}/publish`, { fallbackToFr: true, reason: 'Publication du test e2e vitrine' });
    await cms(request, 'put', `/admin/cms/${legal.id}/locales/fr`, { title: `CGU e2e ${suffix}`, body: '## 1. Objet\n\nNouveau texte de l’objet.\n\n## 2. Compte\n\nTexte commun.\n\n## 3. Résiliation\n\nAjout v2.' });
    await cms(request, 'post', `/admin/cms/${legal.id}/publish`, { fallbackToFr: true, reason: 'Publication du test e2e vitrine' });
    // a draft (never published) and a help guide of the "stock" category
    draftId = (await cms(request, 'post', '/admin/cms', { key: draftKey, type: 'legal', locales: { fr: { title: `Brouillon ${suffix}`, body: 'Texte non publié.' } } })).id;
    const guide = await cms(request, 'post', '/admin/cms', { key: guideKey, type: 'help', category: 'stock', locales: { fr: { title: `Inventaire tournant ${suffix}`, body: '## Étapes\n\n- Ouvrir Stock\n- Compter' } } });
    await cms(request, 'post', `/admin/cms/${guide.id}/publish`, { fallbackToFr: true, reason: 'Publication du test e2e vitrine' });
  });

  test('AT-PUB-02 — legal page: version + date, ?lang=ar ⇒ French text + banner, history v1 → v2 diff, unpublished ⇒ 404, signed preview', async ({ browser, request }) => {
    const ctx = await visitor(browser);
    const page = await ctx.newPage();
    await page.goto(`/fr/legal/${legalKey}`);
    const legal = page.getByTestId('legal-page');
    await expect(legal).toHaveAttribute('data-version', '2');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`CGU e2e ${suffix}`);
    await expect(page.getByTestId('legal-version')).toContainText('v2 · en vigueur depuis le');
    await expect(page.getByTestId('cms-fallback')).toHaveCount(0);
    // version history at the bottom with the diff v1 → v2
    await expect(page.getByTestId('legal-history')).toContainText('Historique des versions');
    await expect(page.getByTestId('legal-history')).toContainText('Modifications de la v1 à la v2');
    await expect(page.locator('[data-diff="del"]')).toContainText('Ancien texte de l’objet.');
    await expect(page.locator('[data-diff="add"]').first()).toContainText('Nouveau texte de l’objet.');
    await expectNoA11yViolations(page);

    // ?lang=ar without an Arabic version ⇒ French content + "non disponible en العربية" banner (French interface)
    await page.getByTestId('legal-lang-ar').click();
    await expect(page).toHaveURL(new RegExp(`/fr/legal/${legalKey}\\?lang=ar$`));
    await expect(page.getByTestId('cms-fallback')).toHaveText('Cette page n’est pas encore disponible en العربية — version française affichée.');
    await expect(legal).toHaveAttribute('data-lang', 'fr');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`CGU e2e ${suffix}`);

    // unpublished slug ⇒ HTTP 404 "Page introuvable" with search + links
    const res = await page.goto(`/fr/legal/${draftKey}`);
    expect(res?.status()).toBe(404);
    await expect(page.getByTestId('public-not-found')).toContainText('Page introuvable');
    await expect(page.getByTestId('public-not-found').getByRole('link', { name: 'Aide' })).toBeVisible();
    expect((await page.goto('/fr/legal/Bad..Key'))?.status()).toBe(404);

    // the admin signed preview link (24 h) shows the draft with the preview banner
    const link = ((await (await request.get(`${API}/admin/cms/${draftId}/preview-link`, { headers: adminHeaders(admin) })).json()) as { data: { url: string } }).data.url;
    const u = new URL(link);
    await page.goto(`/fr${u.pathname}${u.search}`);
    await expect(page.getByTestId('cms-preview')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Brouillon ${suffix}`);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await ctx.close();
  });

  test('public help centre: categories, search, guide page with FR fallback, unknown guide 404; anonymous /help → help centre', async ({ browser }) => {
    const ctx = await visitor(browser);
    const page = await ctx.newPage();
    await page.goto('/fr/help-center');
    await settled(page);
    await expect(page.getByTestId('public-help')).toBeVisible();
    await expect(page.getByTestId('help-categories').getByRole('link')).toHaveCount(8);
    await page.getByTestId('help-category-stock').click();
    await expect(page).toHaveURL(/\/fr\/help-center\?category=stock$/);
    await expect(page.getByTestId('help-results')).toContainText(`Inventaire tournant ${suffix}`);
    // search (≥ 2 characters), no match ⇒ filtered empty state
    await page.getByRole('searchbox').fill('x');
    await page.getByTestId('help-search-submit').click();
    await expect(page.getByText('Saisissez au moins 2 caractères.')).toBeVisible();
    await page.getByRole('searchbox').fill(`zzz-${suffix}`);
    await page.getByTestId('help-search-submit').click();
    await expect(page.getByText('Aucun guide ne correspond')).toBeVisible();
    await page.getByRole('searchbox').fill(`Inventaire tournant ${suffix}`);
    await page.getByTestId('help-search-submit').click();
    await page.getByTestId('help-results').getByTestId('help-guide').first().click();
    await expect(page).toHaveURL(new RegExp(`/fr/help/${guideKey}$`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Inventaire tournant ${suffix}`);
    await expect(page.getByTestId('cms-body').getByRole('listitem')).toHaveCount(2);
    await expectNoA11yViolations(page);
    // English interface, French-only guide ⇒ fallback banner
    await page.goto(`/en/help/${guideKey}`);
    await expect(page.getByTestId('cms-fallback')).toHaveText('This page is not available in English yet — showing the French version.');
    expect((await page.goto(`/fr/help/inconnu-${suffix}`))?.status()).toBe(404);
    await expect(page.getByTestId('public-not-found')).toBeVisible();
    // 12 §1b: the public help stays reachable at /help without login
    await page.goto(`/fr/help?article=${guideKey}`);
    await expect(page).toHaveURL(new RegExp(`/fr/help/${guideKey}$`));
    await page.goto('/fr/help');
    await expect(page).toHaveURL(/\/fr\/help-center$/);
    await ctx.close();
  });
});

test('AT-PUB-03 — Meta data-deletion status: ?lang=en opens the English page of the same code', async ({ browser }) => {
  const ctx = await visitor(browser);
  const page = await ctx.newPage();
  await page.goto('/fr/meta/data-deletion/zz-unknown-code?lang=en');
  await expect(page).toHaveURL(/\/en\/meta\/data-deletion\/zz-unknown-code$/);
  await expect(page.getByTestId('data-deletion')).toHaveAttribute('data-status', 'not_found');
  await ctx.close();
});

test.describe('AT-PUB-04 — public account deletion', () => {
  test('same neutral answer for an unknown e-mail and after the 3 / h / IP limit; validation; expired link', async ({ browser }) => {
    const ctx = await visitor(browser);
    const page = await ctx.newPage();
    await page.goto('/fr/account/deletion');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Supprimer mon compte Djaber');
    await expect(page.getByTestId('deletion-steps').getByRole('listitem')).toHaveCount(4);
    await expectNoA11yViolations(page);
    // client validation: e-mail + consent required
    await page.getByTestId('del-submit').click();
    await expect(page.getByTestId('deletion-form')).toContainText('Champ requis');
    for (let i = 1; i <= 4; i++) {
      const email = `inconnu.${i}.${Date.now().toString(36)}@example.com`;
      await page.locator('#del-email').fill(email);
      await page.getByTestId('del-consent').check();
      const answer = page.waitForResponse((r) => r.url().endsWith('/account-deletion/request') && r.request().method() === 'POST');
      await page.getByTestId('del-submit').click();
      expect((await answer).status()).toBe(i <= 3 ? 200 : 429);
      // the 4th request of the hour answers 429 RATE_LIMITED: the page shows the very same text
      await expect(page.getByTestId('deletion-sent')).toContainText(`Si un compte existe pour ${email}, un e-mail a été envoyé avec un lien de confirmation valable 24 h.`);
      await page.getByRole('button', { name: 'Utiliser une autre adresse' }).click();
    }
    // a complete link that the API does not know answers 410 ⇒ LIEN EXPIRÉ; a cut one ⇒ LIEN INVALIDE (full-test 15/11 PUBLIC-11) + "Refaire une demande"
    await page.goto(`/fr/account/deletion?token=${'x'.repeat(43)}`);
    await expect(page.getByTestId('deletion-state')).toHaveAttribute('data-state', 'expired');
    await page.goto(`/fr/account/deletion?token=${'x'.repeat(12)}`);
    await expect(page.getByTestId('deletion-state')).toHaveAttribute('data-state', 'invalid');
    await expect(page.getByTestId('deletion-state')).toContainText('Ce lien n’est pas valide.');
    await page.getByTestId('del-restart').click();
    await expect(page.getByTestId('deletion-form')).toBeVisible();
    await ctx.close();
  });

  test('e-mail link → confirm with export → deactivated + date + export link → cancel; owner ⇒ ACCOUNT_OWNS_WORKSPACE', async ({ browser, request }) => {
    // an invited member owns no workspace: the account can be deleted; the owner of a live workspace cannot
    const owner = await createAccount(request, { prefix: 'm11delown', finishOnboarding: true });
    const user = await inviteMember(request, owner, 'operator', 'Yacine');
    const me = (await (await request.get(`${API}/me`, { headers: authHeaders({ ...user, workspaceId: null }) })).json()) as { data: { ownedWorkspaceId: string | null } };
    expect(me.data.ownedWorkspaceId).toBeNull();
    const ctx = await visitor(browser);
    const page = await ctx.newPage();
    const t0 = Date.now();
    await page.goto('/fr/account/deletion');
    await page.locator('#del-email').fill(user.email);
    await page.getByTestId('del-consent').check();
    await page.getByTestId('del-submit').click();
    await expect(page.getByTestId('deletion-sent')).toBeVisible();
    const mail = await waitForMail(user.email, /account-deletion-request/, { after: t0 - 1000, timeoutMs: 60_000 });
    await page.goto(`/fr${mailLink(mail).replace(/^\/(fr|ar|en)/, '')}`);
    const state = page.getByTestId('deletion-state');
    await expect(state).toHaveAttribute('data-state', 'confirm');
    await expect(state).toContainText('Confirmer la suppression du compte');
    await page.getByTestId('del-export').check();
    await page.getByTestId('del-confirm').click();
    await expect(state).toHaveAttribute('data-state', 'grace');
    await expect(state).toContainText('Compte désactivé');
    await expect(state).toContainText('Suppression définitive le');
    // the page continues with the cancel token: a reload keeps the state, the export finishes (worker job)
    await expect(page).toHaveURL(/token=/);
    await page.reload();
    await expect(state).toHaveAttribute('data-state', 'grace');
    await expect(page.getByTestId('deletion-export')).toHaveAttribute('data-status', 'done', { timeout: 60_000 });
    await expect(page.getByTestId('deletion-export-link')).toHaveText('Télécharger mes données');
    await page.getByTestId('del-cancel').click();
    await expect(state).toHaveAttribute('data-state', 'cancelled');
    await expect(state).toContainText('Suppression annulée');

    // the owner of a live workspace is blocked at confirmation
    const t1 = Date.now();
    const ctx2 = await visitor(browser);
    const p2 = await ctx2.newPage();
    await p2.goto('/fr/account/deletion');
    await p2.locator('#del-email').fill(owner.email);
    await p2.getByTestId('del-consent').check();
    await p2.getByTestId('del-submit').click();
    await expect(p2.getByTestId('deletion-sent')).toBeVisible();
    const m2 = await waitForMail(owner.email, /account-deletion-request/, { after: t1 - 1000, timeoutMs: 60_000 });
    await p2.goto(`/fr${mailLink(m2).replace(/^\/(fr|ar|en)/, '')}`);
    await p2.getByTestId('del-confirm').click();
    const s2 = p2.getByTestId('deletion-state');
    await expect(s2).toHaveAttribute('data-state', 'blocked');
    await expect(s2).toHaveAttribute('data-code', 'ACCOUNT_OWNS_WORKSPACE');
    await expect(s2).toContainText('Vous êtes propriétaire d’une boutique active');
    await ctx.close();
    await ctx2.close();
  });
});

test('SEO — robots.txt and sitemap.xml list the public pages with their language alternates', async ({ page }) => {
  const robots = await (await page.goto('/robots.txt'))!.text();
  expect(robots).toContain('Sitemap:');
  expect(robots).toContain('Disallow: /fr/admin');
  const sitemap = await (await page.goto('/sitemap.xml'))!.text();
  expect(sitemap).toContain('/fr/pricing</loc>');
  expect(sitemap).toContain('hreflang="ar"');
});
