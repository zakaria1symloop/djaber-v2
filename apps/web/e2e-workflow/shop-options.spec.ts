// Workflow cases « shop options » (owner decision 21/12/2026): Settings › Options de la boutique.
// Each shop chooses its own behaviour on 9 points (the 9th since 22/12: the delivery-company question, PV-DJABER-03 D6 / D9); the first choice of each is the default (docs/specs/03-functional-modules.md §20).
import { test } from '@playwright/test';
import type { Account } from '../e2e/support/m1';
import { seedOrder, seedProduct, shopOwner } from '../e2e/support/m5-orders';
import { expect, userPage, wfCase } from './support/kit';
import { adjust, api, said } from './support/stock';

const DEFAULTS: Record<string, string> = {
  reservedStockRemoval: 'warn', unfinishedOrderRows: 'per_request', shippedWhen: 'parcel_created', autoSendScope: 'confirm_action',
  delayNotice: 'off', suggestionCount: 'per_order', packOffer: 'per_draft', outOfStockInList: 'hidden', courierQuestion: 'office', cartReminders: 'off',
};

test.describe('Shop options', () => {
  let owner: Account;
  let other: Account;
  test.beforeAll(async ({ request }) => {
    owner = await shopOwner(request, 'wfopt');
    other = await shopOwner(request, 'wfopt2');
  });

  wfCase(
    {
      id: 'OPT-001', area: 'screens', kind: 'workflow', title: 'Settings › Options: 10 options with their defaults; a change is saved, kept after a reload, and stays in this shop',
      factors: { role: 'owner', screen: '/settings/options', change: 'delayNotice off → on, shippedWhen → picked_up', otherShop: 'untouched' },
      steps: ['Open Paramètres › Options', 'Read the 10 options and the choice ticked in each', 'Choose « Prévenir le client » and « Au ramassage par le transporteur »', 'Save, reload', 'Read the options of another shop'],
      expected: '10 options, each on its default (first choice, tagged « Par défaut »); the save button is off until a choice changes; after saving and reloading the two new choices are ticked; the other shop still has the defaults.',
      spec: 'docs/specs/03-functional-modules.md §20 « Options de la boutique »',
    },
    async ({ browser, request, rec }) => {
      const page = await userPage(browser, owner);
      await page.goto('/fr/settings/options');
      await expect(page.locator('fieldset[data-option]').first()).toBeVisible({ timeout: 45_000 });
      const read = () => page.locator('fieldset[data-option]').evaluateAll((list) => Object.fromEntries(list.map((f) => [f.getAttribute('data-option'), (f.querySelector('input:checked') as HTMLInputElement | null)?.value ?? ''])));
      const first = await read();
      const save = page.getByTestId('shop-options-save');
      const offBefore = await save.isDisabled();
      const text = await page.locator('main').first().innerText();
      await rec.shot(page, 'options-defaults');
      await page.locator('fieldset[data-option="delayNotice"] label[data-choice="on"]').click();
      await page.locator('fieldset[data-option="shippedWhen"] label[data-choice="picked_up"]').click();
      await save.click();
      await expect(save).toBeDisabled({ timeout: 20_000 });
      await page.reload();
      await expect(page.locator('fieldset[data-option]').first()).toBeVisible({ timeout: 45_000 });
      const after = await read();
      await rec.shot(page, 'options-saved');
      const ws = async (a: Account) => (await api<{ options: Record<string, string> }>(request, a, 'GET', '/workspace')).data.options;
      const mine = await ws(owner);
      const theirs = await ws(other);
      rec.seen(`first: ${JSON.stringify(first)}; save disabled before a change: ${offBefore}; after: delayNotice=${after.delayNotice}, shippedWhen=${after.shippedWhen}; API mine: ${mine.delayNotice}/${mine.shippedWhen}; other shop: ${theirs.delayNotice}/${theirs.shippedWhen}; raw keys on screen: ${/settings\.options\.|undefined|\{\w+\}/.test(text)}`);
      expect(first).toEqual(DEFAULTS);
      expect(offBefore).toBe(true);
      expect(text).not.toMatch(/settings\.options\.|undefined|\{\w+\}/);
      expect((text.match(/par défaut/gi) ?? []).length).toBe(10); // the tag is shown in capitals — 10 since 24/12/2026 (« Relances d'un client silencieux », PV-01 D4)
      expect(after).toEqual({ ...DEFAULTS, delayNotice: 'on', shippedWhen: 'picked_up' });
      expect([mine.delayNotice, mine.shippedWhen, theirs.delayNotice, theirs.shippedWhen]).toEqual(['on', 'picked_up', 'off', 'parcel_created']);
    },
  );

  wfCase(
    {
      id: 'OPT-002', area: 'screens', kind: 'workflow', title: 'Options in Arabic and English: every text translated, right-to-left layout without overflow',
      factors: { role: 'owner', locale: 'ar, en', width: '1280 and 390 px' },
      steps: ['Open /ar/settings/options', 'Open /en/settings/options', 'Open /ar/settings/options at 390 px wide'],
      expected: 'No French sentence left in Arabic or English, no raw key; the page is right-to-left in Arabic and nothing is wider than the screen on a phone.',
      spec: 'docs/specs/03-functional-modules.md §20; CLAUDE.md rule 7 (i18n fr/ar/en, RTL-safe)',
    },
    async ({ browser, rec }) => {
      const page = await userPage(browser, other);
      const open = async (locale: string) => {
        await page.goto(`/${locale}/settings/options`);
        await expect(page.locator('fieldset[data-option]').first()).toBeVisible({ timeout: 45_000 });
        return page.locator('#shop-options-form').innerText();
      };
      const ar = await open('ar');
      const dir = await page.evaluate(() => document.documentElement.dir);
      await rec.shot(page, 'options-ar');
      const en = await open('en');
      await page.setViewportSize({ width: 390, height: 844 });
      await open('ar');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      await rec.shot(page, 'options-ar-phone');
      const french = /par défaut|avertir|refuser|commande|transporteur|rupture/i;
      rec.seen(`ar: dir=${dir}, French left: ${french.test(ar)}, raw key: ${/settings\.options\./.test(ar)}; en: French left: ${french.test(en)}, raw key: ${/settings\.options\./.test(en)}; phone overflow: ${overflow}px`);
      expect(dir).toBe('rtl');
      expect(ar).not.toMatch(french);
      expect(en).not.toMatch(french);
      expect(`${ar}${en}`).not.toMatch(/settings\.options\.|undefined/);
      expect(overflow).toBeLessThanOrEqual(1);
    },
  );

  wfCase(
    {
      id: 'OPT-003', area: 'screens', kind: 'workflow', title: 'Stock exit on reserved units follows the shop option: warned with « Forcer » by default, refused, or accepted',
      factors: { product: 'simple, stock 5', order: '4 units, new (reserved)', exit: '3 units', option: 'warn → refuse → allow' },
      steps: ['Create a product with 5 in stock and an order of 4', 'Ask an exit of 3 by the API under each choice of the option'],
      expected: 'warn: refused with the numbers unless forced; refuse: refused even when forced; allow: saved.',
      spec: 'docs/specs/04-business-rules.md §3 « Manual adjustment », 03 §20',
    },
    async ({ request, rec }) => {
      const product = await seedProduct(request, owner, 'Option stock', 2000, 5);
      await seedOrder(request, owner, { productId: product.id, quantity: 4 });
      const set = async (choice: string) => {
        const ws = await api<{ version: number }>(request, owner, 'GET', '/workspace');
        const r = await api(request, owner, 'PATCH', '/workspace', { options: { reservedStockRemoval: choice }, version: ws.data.version });
        expect(r.status, JSON.stringify(r.error)).toBe(200);
      };
      const exit = async (force?: boolean) => said(await adjust(request, owner, { productId: product.id, type: 'out', quantity: 3, reason: 'loss', ...(force ? { force: true } : {}) }));
      await set('warn');
      const warned = await exit();
      await set('refuse');
      const refused = await exit(true);
      await set('allow');
      const allowed = await exit();
      rec.seen(`warn, no force: ${warned}; refuse, forced: ${refused}; allow: ${allowed}`);
      expect(warned).toMatch(/^4\d\d /);
      expect(refused).toMatch(/^4\d\d /);
      expect(allowed).toMatch(/^20\d$/);
    },
  );
});
