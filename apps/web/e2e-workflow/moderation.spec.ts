// Workflow cases « moderation » (QA campaign 20/12/2026, part B7): a product is created, reviewed, approved, refused,
// sent back, contested — and what the merchant, the AI and the platform read after each step.
// Two sides: the merchant (one shop, its owner) and the platform (a super admin who decides first, a second moderator who
// decides the appeals). Expected results: docs/specs/04-business-rules.md §12, 13-acceptance-tests.md AT-MOD-*, 10 FL-16,
// and the client points of docs/audit/2026-12-20-workflow-test/00-known-points.md (1.11, row 71, « AI moderation »).
//
// Every case creates its own products; nothing depends on the case before. The platform rules a case adds (blocked word,
// protected brand, forbidden / sensitive category, price reference) are invented words « zqxmod… », removed at its end.
// NO `mode: 'serial'`: a known bug must fail without stopping the cases after it.
import { test, type Browser, type Page } from '@playwright/test';
import { expect, until, userPage, wfCase, type Recorder } from './support/kit';
import {
  addPhoto, addRule, aiText, approve, asMod, asShop, askAi, createProduct, dropLeftoverRules, dropRule, editProduct, getProduct, inOrderForm, inSellableSearch, itemDetail, itemOf, itemsOf,
  itemsOfProduct, keepSession, madeUp, mailAbout, mailLine, manualReviewOn, moderationOf, modPage, must, noticesOf, oneLine, openQueue, openSession, orderOne, reject, requestChanges, rowOf,
  setTrust, sql, stateOf, statsOf, stockIn, summaryOf, tabNumber, tagOf, type Item, type Rule, type Session,
} from './support/moderation';

let s: Session;
test.beforeAll(async ({ request }) => {
  test.setTimeout(420_000);
  s = await openSession(request);
  await dropLeftoverRules(request, s.first);
});
test.afterEach(() => {
  if (s) keepSession(s); // tokens and the last 2FA window used survive a worker restart
});

/* ---------- what each side reads ---------- */
// the product list shows « VALIDATION DJABER » and « IA » from 1536 px wide only: the merchant's browser of this file is 1680 px
const shopPage = (browser: Browser) => userPage(browser, s.shop, { viewport: { width: 1680, height: 950 } });
const text = async (page: Page, testId: string, max = 900) => ((await page.getByTestId(testId).count()) ? oneLine(await page.getByTestId(testId).first().innerText(), max) : '');
/** The merchant's product page: header pills, the refusal banner if any, the « Validation Djaber » block. */
async function seeProduct(page: Page, id: string) {
  await page.goto(`/fr/products/${id}`);
  await expect(page.getByTestId('block-moderation')).toBeVisible({ timeout: 60_000 });
  const main = oneLine(await page.locator('main').first().innerText(), 6000);
  return { head: main.split(' SKU ')[0]!.slice(0, 380), banner: (await text(page, 'rejected-banner')) || (await text(page, 'changes-requested-banner')), block: await text(page, 'block-moderation', 1100), main };
}
/** The row of the product in the merchant's list (searched by the unique part of its name). */
async function seeListRow(page: Page, tag: string, id: string) {
  await page.goto(`/fr/products?q=${encodeURIComponent(tag)}`);
  const row = page.locator(`tr[data-row="${id}"]`);
  await expect(row).toBeVisible({ timeout: 60_000 });
  return oneLine(await row.innerText());
}
/** The row of a product in a tab of the platform queue (searched by name). */
async function seeQueueRow(admin: Page, o: Parameters<typeof openQueue>[1], name: string) {
  await openQueue(admin, o);
  const row = rowOf(admin, name).first();
  await expect(row).toBeVisible({ timeout: 45_000 });
  return oneLine(await row.innerText());
}
const flagsText = (i: Item) => i.aiFlags.map((f) => `${f.code}${f.message && f.message !== f.code ? ` (${f.message})` : ''} on ${f.field ?? '—'}`).join(', ') || 'none';
const itemText = (i: Item) =>
  `platform item: ${i.status}${i.decision ? `, reason ${i.decision}` : ''}, decided by ${i.reviewer ? 'a moderator' : i.decidedAt ? 'the system (no moderator)' : 'nobody yet'}, score ${i.aiScore ?? '—'}, flags [${flagsText(i)}]`;
/** The newest in-app notification of a type about a product (found by its id or by the unique part of its name). */
const hasNotice = async (request: Parameters<typeof noticesOf>[0], type: string, productId: string, tag = productId) => {
  const about = (x: { type: string }) => x.type === type && (JSON.stringify(x).includes(productId) || JSON.stringify(x).includes(tag));
  return (await until(() => noticesOf(request, s.shop), (list) => list.some(about), { timeoutMs: 20_000 }).catch(() => [] as Awaited<ReturnType<typeof noticesOf>>)).find(about);
};
/** The test chat is limited to 60 messages an hour per shop: over it the AI check is left out and the row says so. */
const aiChecked = (rec: Recorder, a: Awaited<ReturnType<typeof askAi>>) => {
  if (a.limited) rec.note('The agent’s test chat reached its limit of 60 messages an hour: the AI check of this case was not done.');
  return !a.limited;
};

const TRUST = [
  ['new', 'NOUVEAU'],
  ['standard', 'STANDARD'],
  ['trusted', 'DE CONFIANCE'],
  ['watch', 'SURVEILLANCE'],
] as const;
const REASONS = [
  { key: 'counterfeit', admin: 'Contrefaçon / marque protégée', merchant: 'contrefaçon ou marque protégée', message: 'Ce produit porte une marque protégée. Republiez-le sans la marque.' },
  { key: 'prohibited', admin: 'Produit interdit', merchant: 'produit interdit', message: 'Ce type de produit ne peut pas être vendu sur Djaber.' },
  { key: 'inappropriate_image', admin: 'Image inappropriée', merchant: 'image inappropriée', message: 'La photo ne respecte pas les règles de contenu. Remplacez-la.' },
  { key: 'misleading', admin: 'Prix / description trompeuse', merchant: 'contenu ou prix trompeur', message: 'Le prix affiché ne correspond pas au produit décrit.' },
  { key: 'missing_info', admin: 'Infos manquantes', merchant: 'informations manquantes', message: 'Ajoutez une description et une photo du produit.' },
  { key: 'other', admin: 'Autre', merchant: 'non conforme aux règles de contenu', message: 'La fiche ne respecte pas les règles de contenu (texte publicitaire).' },
] as const;

test.describe('Moderation', () => {
  /* =====================================================================================================================
   * A. A new clean product × the shop's trust level
   * ===================================================================================================================== */
  for (const [i, [level, label]] of TRUST.entries()) {
    wfCase(
      {
        id: `MOD-00${i + 1}`, area: 'moderation', kind: 'workflow', title: `New clean product, shop trust « ${label} »: it waits for a moderator`,
        factors: { trust: `${level} (« ${label} »)`, content: 'clean (no listed word, no category)', platformSetting: '« Valider manuellement tous les produits » on (the default)', decision: 'none yet: waiting', follows: 'merchant list and product page, test chat of the AI, platform queue, counters' },
        steps: [`Platform: set the shop's trust level to « ${label} »`, 'Merchant: create a clean product', 'Merchant: read the product in the list and on its page', 'Ask the agent’s test chat for the product', 'Platform: open Modération › « À vérifier » and search the product'],
        expected: `With the platform default (manual review of every new product, no automatic approval) the product waits for a moderator whatever the trust level. Merchant: « EN ATTENTE » in the list, « EN ATTENTE DE VALIDATION » and « EXCLU DE L'IA » on the product page; the shop's count of waiting products goes up by 1. The AI does not propose it (no product card). Platform: one row in « À vérifier » showing « CONFIANCE : ${label} ».`,
        spec: 'docs/specs/04-business-rules.md §12 (Auto-approval: manual review on by default; Visibility while pending; Trust levels) · 13 AT-MOD-01 / AT-MOD-03',
      },
      async ({ browser, request, rec }) => {
        if (!(await manualReviewOn(request, s.first))) {
          rec.blocked('The platform setting « Valider manuellement tous les produits » was switched off by someone during the run: this case describes the default (on).');
          return;
        }
        const before = await summaryOf(request, s.shop);
        await setTrust(request, s.first, s.shop.workspaceId!, level);
        try {
          const tag = tagOf();
          const name = `Lampe de chevet ${tag}`;
          const p = await createProduct(request, s.shop, { name });
          const item = await itemOf(request, s.first, s.shop, p.id);
          const after = await summaryOf(request, s.shop);
          const ai = await askAi(request, s.shop, s.agentId, tag, p.id);
          rec.seen(`shop trust = ${item.workspace.trustLevel}; product = ${stateOf(p)}, AI state ${p.aiState}; ${itemText(item)}`);
          rec.seen(`shop counters (GET /moderation/summary): waiting ${before.pending} → ${after.pending}; ${aiText(ai)}`);
          const page = await shopPage(browser);
          const row = await seeListRow(page, tag, p.id);
          rec.seen(`merchant list row: ${row}`);
          await rec.shot(page, 'merchant-list');
          if (level === 'standard') {
            // secondary observation: the two columns need a wide screen
            await page.setViewportSize({ width: 1440, height: 900 });
            const narrow = oneLine(await page.locator(`tr[data-row="${p.id}"]`).innerText());
            rec.note(`On a 1440 px wide screen the product list has no « VALIDATION DJABER » / « IA » column (they show from 1536 px): the row reads « ${narrow} ». The state is then only in the tabs « En attente de validation » / « Refusés » and on the product page.`);
            await page.setViewportSize({ width: 1680, height: 950 });
          }
          const view = await seeProduct(page, p.id);
          rec.seen(`merchant product page: ${view.head} | ${view.block}`);
          await rec.shot(page, 'merchant-product');
          const admin = await modPage(browser, s.first);
          const queue = await seeQueueRow(admin, { q: tag }, name);
          rec.seen(`platform « À vérifier » row: ${queue}`);
          await rec.shot(admin, 'platform-queue');
          expect(item.status, 'the product waits for a moderator').toBe('pending');
          expect(stateOf(p)).toBe('pending');
          expect(after.pending, 'waiting products of the shop').toBe(before.pending + 1);
          if (aiChecked(rec, ai)) expect(ai.found, 'the AI must not propose a product that waits').toBe(false);
          expect(row).toContain('EN ATTENTE');
          expect(view.head).toContain('EN ATTENTE DE VALIDATION');
          expect(view.head).toContain("EXCLU DE L'IA");
          expect(queue).toContain(`CONFIANCE : ${label}`);
        } finally {
          await setTrust(request, s.first, s.shop.workspaceId!, 'standard');
        }
      },
    );
  }

  /* =====================================================================================================================
   * B. What the product contains × the automatic decision
   * ===================================================================================================================== */
  const PLACES = [
    { id: 'MOD-005', where: 'its name', field: 'name', label: 'titre', data: (w: string, tag: string) => ({ name: `Lampe ${w} ${tag}` }) },
    { id: 'MOD-006', where: 'its description', field: 'description', label: 'description', data: (w: string, tag: string) => ({ name: `Lampe de salon ${tag}`, description: `Belle lampe ${w} pour le salon, livrée partout.` }) },
    { id: 'MOD-007', where: 'the name of one variant', field: 'variants', label: 'variantes', data: (w: string, tag: string) => ({ name: `Lampe couleur ${tag}`, variants: [{ name: `Bleu ${w}`, price: 2500, stock: 3, sku: `V1-${tag}` }, { name: 'Rouge', price: 2500, stock: 3, sku: `V2-${tag}` }] }) },
    { id: 'MOD-008', where: 'a search keyword', field: 'keywords', label: 'mots-clés', data: (w: string, tag: string) => ({ name: `Lampe déco ${tag}`, keywords: [w] }) },
  ] as const;
  for (const place of PLACES) {
    wfCase(
      {
        id: place.id, area: 'moderation', kind: 'workflow', title: `New product with a word of the blocked list in ${place.where}: refused at once`,
        factors: { trust: 'standard', content: `a word of the platform's blocked list, as a whole word, in ${place.where}`, decision: 'automatic refusal (no moderator)', follows: 'merchant product page, notification, e-mail, test chat of the AI, platform tabs' },
        steps: ['Platform: add an invented word to « Mots interdits »', `Merchant: create a product with that word in ${place.where}`, 'Merchant: open the product page', 'Ask the agent’s test chat for the product', 'Read the merchant’s notifications and e-mails', 'Platform: remove the word from the list'],
        expected: `The product is refused at once by the platform, with no moderator: status « REFUSÉ », reason « produit interdit », the sentence « Refusé automatiquement : « <mot> » est un mot interdit sur Djaber (${place.label}) … » and the refused field on the product page. It never enters « À vérifier ». The AI does not propose it. The merchant gets the notification and the e-mail « Produit refusé ». « Contester (1 fois) » stays available.`,
        spec: 'docs/specs/04-business-rules.md §12 (Pre-screen › Automatic rejection; Merchant notifications) · 13 AT-MOD-11',
      },
      async ({ browser, request, rec }) => {
        const word = madeUp();
        let rule: Rule | undefined;
        try {
          rule = await addRule(request, s.first, 'blocked_word', word);
          const t0 = Date.now();
          const tag = tagOf();
          const p = await createProduct(request, s.shop, place.data(word, tag));
          const items = await itemsOfProduct(request, s.first, s.shop, p.id);
          const item = items[0]!;
          const ai = await askAi(request, s.shop, s.agentId, tag, p.id);
          const notice = await hasNotice(request, 'product_rejected', p.id, tag);
          const mail = await mailAbout(s.shop.email, t0, new RegExp(tag));
          rec.seen(`blocked word « ${word} » in ${place.where}; product = ${stateOf(p)}; ${itemText(item)}; refused fields [${item.rejectedFields.join(', ')}]`);
          rec.seen(`sentence stored for the merchant: « ${item.merchantMessage ?? ''} »`);
          rec.seen(`${aiText(ai)}; notification: ${notice ? `« ${notice.title} » body « ${notice.body} »` : 'NONE'}; ${mailLine(mail)}`);
          const page = await shopPage(browser);
          const view = await seeProduct(page, p.id);
          rec.seen(`merchant product page: ${view.head} | banner: ${view.banner}`);
          await rec.shot(page, 'merchant-product');
          if (place.field === 'name') {
            const admin = await modPage(browser, s.first);
            rec.seen(`platform « Rejetés » row: ${await seeQueueRow(admin, { tab: 'rejected', q: tag }, p.name)}`);
            await rec.shot(admin, 'platform-rejected');
          }
          const raw = /Champs concernés : (variants|keywords)/.exec(view.banner)?.[1];
          if (raw) rec.note(`The refusal banner of the product page names the refused field with its technical name: « Champs concernés : ${raw}. » (the sentence above it says « ${place.label} »).`);
          if (notice && !notice.body) rec.note('The notification and the e-mail of an automatic refusal say « Produit refusé : <nom> » with no reason: the merchant must open the product to read why.');
          expect(item.status, 'refused at once').toBe('rejected');
          expect(item.reviewer, 'no moderator took part').toBeNull();
          expect(items.length, 'one request only, never a waiting one').toBe(1);
          expect(item.decision).toBe('prohibited');
          expect(item.rejectedFields).toEqual([place.field]);
          expect(item.merchantMessage ?? '').toContain(`Refusé automatiquement : « ${word} » est un mot interdit sur Djaber (${place.label})`);
          if (aiChecked(rec, ai)) expect(ai.found, 'the AI must not propose a refused product').toBe(false);
          expect(notice, 'notification « Produit refusé »').toBeTruthy();
          expect(mail, 'e-mail « Produit refusé »').not.toBeNull();
          expect(view.head).toContain('REFUSÉ');
          expect(view.banner).toContain('Motif du refus : produit interdit');
          expect(view.banner).toContain(`« ${word} » est un mot interdit sur Djaber (${place.label})`);
          await expect(page.getByTestId('appeal-open')).toBeVisible();
        } finally {
          await dropRule(request, s.first, rule);
        }
      },
    );
  }

  wfCase(
    {
      id: 'MOD-009', area: 'moderation', kind: 'workflow', title: 'Blocked word glued inside a longer word: not refused, a moderator decides',
      factors: { trust: 'standard', content: 'a word of the blocked list inside another word of the name', decision: 'waiting, with the alert « Mot interdit »', follows: 'platform queue row, merchant product page' },
      steps: ['Platform: add an invented word to « Mots interdits »', 'Merchant: create a product whose name holds that word glued to other letters', 'Platform: open « À vérifier » and read the row', 'Merchant: open the product page', 'Platform: remove the word'],
      expected: 'A hit inside another word does not refuse the product: it waits in « À vérifier » and the row tells the moderator « Mot interdit (<mot>) ». The merchant reads « EN ATTENTE DE VALIDATION ».',
      spec: 'docs/specs/04-business-rules.md §12 (Pre-screen: « A hit inside another word only flags and the item waits for a moderator ») · 13 AT-MOD-11',
    },
    async ({ browser, request, rec }) => {
      const word = madeUp();
      let rule: Rule | undefined;
      try {
        rule = await addRule(request, s.first, 'blocked_word', word);
        const tag = tagOf();
        const name = `Lampe ${word}truc ${tag}`;
        const p = await createProduct(request, s.shop, { name });
        const item = await itemOf(request, s.first, s.shop, p.id);
        rec.seen(`blocked word « ${word} », product name « ${name} »; product = ${stateOf(p)}; ${itemText(item)}`);
        const admin = await modPage(browser, s.first);
        const queue = await seeQueueRow(admin, { q: tag }, name);
        rec.seen(`platform « À vérifier » row: ${queue}`);
        await rec.shot(admin, 'platform-queue');
        const page = await shopPage(browser);
        const view = await seeProduct(page, p.id);
        rec.seen(`merchant product page: ${view.head}`);
        await rec.shot(page, 'merchant-product');
        expect(item.status).toBe('pending');
        expect(item.aiFlags.map((f) => f.code)).toContain('blocked_word');
        expect(queue).toContain(`Mot interdit (${word})`);
        expect(view.head).toContain('EN ATTENTE DE VALIDATION');
      } finally {
        await dropRule(request, s.first, rule);
      }
    },
  );

  wfCase(
    {
      id: 'MOD-010', area: 'moderation', kind: 'workflow', title: 'Protected brand in the name: a moderator decides, the alert names the brand',
      factors: { trust: 'standard', content: 'a brand of the platform’s « Marques protégées » list in the name', decision: 'waiting, with the alert « Marque protégée »', follows: 'platform queue row and review panel, merchant product page, test chat' },
      steps: ['Platform: add an invented brand to « Marques protégées »', 'Merchant: create a product whose name holds that brand', 'Platform: open « À vérifier », read the row and the review panel', 'Merchant: open the product page', 'Platform: remove the brand'],
      expected: 'A protected brand does not refuse the product by itself: it waits in « À vérifier » with the alert « Marque protégée (<marque>) » on the title and a score under 0,9. The merchant reads « EN ATTENTE DE VALIDATION »; the AI does not propose it.',
      spec: 'docs/specs/04-business-rules.md §12 (Pre-screen flags: protected_brand; Auto-approval « otherwise pending in the human queue ») · 03 MOD-02 / MOD-07',
    },
    async ({ browser, request, rec }) => {
      const brand = madeUp();
      let rule: Rule | undefined;
      try {
        rule = await addRule(request, s.first, 'protected_brand', brand);
        const tag = tagOf();
        const name = `Sac ${brand} ${tag}`;
        const p = await createProduct(request, s.shop, { name });
        const item = await itemOf(request, s.first, s.shop, p.id);
        const ai = await askAi(request, s.shop, s.agentId, tag, p.id);
        rec.seen(`protected brand « ${brand} »; product = ${stateOf(p)}; ${itemText(item)}; ${aiText(ai)}`);
        const admin = await modPage(browser, s.first);
        const queue = await seeQueueRow(admin, { q: tag, sheet: item.id }, name);
        const field = await text(admin, 'mod-field-name');
        rec.seen(`platform « À vérifier » row: ${queue} | panel, title field: ${field}`);
        await rec.shot(admin, 'platform-queue');
        const page = await shopPage(browser);
        const view = await seeProduct(page, p.id);
        rec.seen(`merchant product page: ${view.head}`);
        await rec.shot(page, 'merchant-product');
        expect(item.status).toBe('pending');
        expect(item.aiFlags.find((f) => f.code === 'protected_brand')?.field).toBe('name');
        expect(item.aiScore ?? 1).toBeLessThan(0.9);
        expect(queue).toContain(`Marque protégée (${brand})`);
        expect(field).toContain(`Marque protégée (${brand})`);
        expect(view.head).toContain('EN ATTENTE DE VALIDATION');
        if (aiChecked(rec, ai)) expect(ai.found).toBe(false);
      } finally {
        await dropRule(request, s.first, rule);
      }
    },
  );

  wfCase(
    {
      id: 'MOD-011', area: 'moderation', kind: 'workflow', title: 'Product placed in a category of the forbidden list: refused at once',
      factors: { trust: 'standard', content: 'clean name, but the merchant’s category carries a word of « Catégories interdites »', decision: 'automatic refusal (no moderator)', follows: 'merchant product page and list, test chat, shop counters' },
      steps: ['Platform: add an invented word to « Catégories interdites »', 'Merchant: create a category named with that word, then a clean product in it', 'Merchant: read the product in the list and on its page', 'Ask the agent’s test chat for the product', 'Platform: remove the entry'],
      expected: 'The product is refused at once by the platform, with no moderator (the forbidden word is in the category name): status « REFUSÉ », reason « produit interdit », refused field « Catégorie »; it never enters « À vérifier »; the AI does not propose it; the shop’s count of refused products goes up by 1.',
      spec: 'docs/specs/04-business-rules.md §12 (Pre-screen › Automatic rejection: « in any of these texts or the category name »)',
    },
    async ({ browser, request, rec }) => {
      const word = madeUp();
      let rule: Rule | undefined;
      try {
        rule = await addRule(request, s.first, 'prohibited_category', word);
        const before = await summaryOf(request, s.shop);
        const tag = tagOf();
        const category = await must(asShop<{ id: string }>(request, s.shop, 'POST', '/categories', { name: `Rayon ${word}` }), 'create category');
        const p = await createProduct(request, s.shop, { name: `Coffret cadeau ${tag}`, categoryId: category.id });
        const items = await itemsOfProduct(request, s.first, s.shop, p.id);
        const item = items[0]!;
        const after = await summaryOf(request, s.shop);
        const ai = await askAi(request, s.shop, s.agentId, tag, p.id);
        rec.seen(`forbidden category word « ${word} », category « Rayon ${word} »; product = ${stateOf(p)}; ${itemText(item)}; refused fields [${item.rejectedFields.join(', ')}]`);
        rec.seen(`sentence stored for the merchant: « ${item.merchantMessage ?? ''} »; refused products of the shop ${before.rejected} → ${after.rejected}; ${aiText(ai)}`);
        const page = await shopPage(browser);
        const row = await seeListRow(page, tag, p.id);
        rec.seen(`merchant list row: ${row}`);
        const view = await seeProduct(page, p.id);
        rec.seen(`merchant product page: ${view.head} | ${view.block}`);
        await rec.shot(page, 'merchant-product');
        expect(item.status).toBe('rejected');
        expect(item.reviewer).toBeNull();
        expect(items.length).toBe(1);
        expect(item.decision).toBe('prohibited');
        expect(item.rejectedFields).toEqual(['categoryId']);
        expect(after.rejected).toBe(before.rejected + 1);
        if (aiChecked(rec, ai)) expect(ai.found).toBe(false);
        expect(row).toContain('REFUSÉ');
        expect(view.block).toContain('produit interdit');
        expect(view.block.toUpperCase()).toContain('CATÉGORIE');
      } finally {
        await dropRule(request, s.first, rule);
      }
    },
  );

  wfCase(
    {
      id: 'MOD-012', area: 'moderation', kind: 'workflow', title: 'Sensitive category (electronics), trusted shop: a moderator still decides',
      factors: { trust: 'trusted (« DE CONFIANCE »)', content: 'clean product in a sensitive category « Électronique … », no warranty in the description', decision: 'waiting', follows: 'platform queue row, review data, merchant product page' },
      steps: ['Platform: set the shop’s trust level to « DE CONFIANCE »', 'Merchant: create a category « Électronique … » and a clean product in it', 'Platform: open « À vérifier » and read the row', 'Merchant: open the product page', 'Platform: put the trust level back to « STANDARD »'],
      expected: 'A product of a sensitive category (electronics, health, children, cosmetics) is never approved automatically, even for a trusted shop: it waits in « À vérifier » (review data: sensitive category = yes) and the row carries the alert « Pas de garantie mentionnée ». The merchant reads « EN ATTENTE DE VALIDATION ».',
      spec: 'docs/specs/04-business-rules.md §12 (Auto-approval: category ∉ sensitive; flags: missing_warranty) · 13 AT-MOD-03',
    },
    async ({ browser, request, rec }) => {
      await setTrust(request, s.first, s.shop.workspaceId!, 'trusted');
      try {
        const tag = tagOf();
        const name = `Chargeur rapide ${tag}`;
        const category = await must(asShop<{ id: string }>(request, s.shop, 'POST', '/categories', { name: `Électronique ${tag}` }), 'create category');
        const p = await createProduct(request, s.shop, { name, categoryId: category.id, description: 'Chargeur 20 W avec câble.' });
        const item = await itemOf(request, s.first, s.shop, p.id);
        const detail = await itemDetail(request, s.first, item.id);
        rec.seen(`shop trust = ${item.workspace.trustLevel}; category « Électronique ${tag} »; product = ${stateOf(p)}; ${itemText(item)}; review data: sensitive category = ${String(detail.snapshot.sensitive)}`);
        const admin = await modPage(browser, s.first);
        const queue = await seeQueueRow(admin, { q: tag }, name);
        rec.seen(`platform « À vérifier » row: ${queue}`);
        await rec.shot(admin, 'platform-queue');
        const page = await shopPage(browser);
        const view = await seeProduct(page, p.id);
        rec.seen(`merchant product page: ${view.head}`);
        await rec.shot(page, 'merchant-product');
        expect(item.status).toBe('pending');
        expect(detail.snapshot.sensitive).toBe(true);
        if (queue.includes('(warranty)')) rec.note('The alert of the row reads « Pas de garantie mentionnée (warranty) »: a technical English word is printed after the French label.');
        expect(queue).toContain('CONFIANCE : DE CONFIANCE');
        expect(queue).toContain('Pas de garantie mentionnée');
        expect(view.head).toContain('EN ATTENTE DE VALIDATION');
      } finally {
        await setTrust(request, s.first, s.shop.workspaceId!, 'standard');
      }
    },
  );

  wfCase(
    {
      id: 'MOD-013', area: 'moderation', kind: 'workflow', title: 'Price far under the platform’s reference price: a moderator decides, the alert shows the gap',
      factors: { trust: 'standard', content: 'name holding a word of « Prix de référence » (10 000 DA), product priced 3 000 DA (−70 %)', decision: 'waiting, with the alert « Prix trompeur vs référence »', follows: 'platform queue row and review panel, merchant product page' },
      steps: ['Platform: add a reference price 10 000 DA for an invented word', 'Merchant: create a product with that word in its name, priced 3 000 DA', 'Platform: open « À vérifier », read the row and the price of the review panel', 'Merchant: open the product page', 'Platform: remove the reference price'],
      expected: 'The product waits in « À vérifier » with the alert « Prix trompeur vs référence » and the panel shows its price against the reference: « 3 000 DA · référence marché 10 000 DA (−70 %) ». The merchant reads « EN ATTENTE DE VALIDATION ».',
      spec: 'docs/specs/04-business-rules.md §12 (Pre-screen: misleading_price, market reference price) · 03 MOD-02 / MOD-07 (« price −87 % vs market »)',
    },
    async ({ browser, request, rec }) => {
      const word = madeUp();
      let rule: Rule | undefined;
      try {
        rule = await addRule(request, s.first, 'price_reference', word, { referencePrice: 10_000 });
        const tag = tagOf();
        const name = `Montre ${word} ${tag}`;
        const p = await createProduct(request, s.shop, { name, price: 3000 });
        const item = await itemOf(request, s.first, s.shop, p.id);
        rec.seen(`reference 10 000 DA for « ${word} », product at 3 000 DA; product = ${stateOf(p)}; ${itemText(item)}; market reference kept = ${item.product?.marketReference ?? '—'}`);
        const admin = await modPage(browser, s.first);
        const queue = await seeQueueRow(admin, { q: tag, sheet: item.id }, name);
        const panel = await text(admin, 'mod-panel', 700);
        rec.seen(`platform « À vérifier » row: ${queue} | panel: ${panel}`);
        await rec.shot(admin, 'platform-queue');
        const page = await shopPage(browser);
        const view = await seeProduct(page, p.id);
        rec.seen(`merchant product page: ${view.head}`);
        await rec.shot(page, 'merchant-product');
        expect(item.status).toBe('pending');
        expect(item.aiFlags.map((f) => f.code)).toContain('misleading_price');
        expect(queue).toContain('Prix trompeur vs référence');
        expect(panel.replace(/[  ]/g, ' ')).toMatch(/3 000 DA · RÉFÉRENCE MARCHÉ 10 000 DA \(−70 %\)/i);
        expect(view.head).toContain('EN ATTENTE DE VALIDATION');
      } finally {
        await dropRule(request, s.first, rule);
      }
    },
  );

  /* =====================================================================================================================
   * C. The moderator's decision × what follows
   * ===================================================================================================================== */
  wfCase(
    {
      id: 'MOD-014', area: 'moderation', kind: 'workflow', title: 'A moderator approves a waiting product: it becomes sellable',
      factors: { trust: 'standard', content: 'clean', decision: 'approve (review panel)', follows: 'merchant list and product page, test chat of the AI, catalogue search, notification, e-mail, shop counters' },
      steps: ['Merchant: create a clean product (it waits)', 'Platform: open the product in « À vérifier » and click « Approuver »', 'Merchant: read the product in the list and on its page', 'Ask the agent’s test chat for the product', 'Read the merchant’s notifications and e-mails'],
      expected: 'After « Approuver » (toast « « <nom> » approuvé ») the product is live: « VALIDÉ » in the list, « VALIDÉ DJABER » and « Validé le … · v1 du contenu » on the product page, « PROPOSÉ » to the AI; the test chat proposes it with its card; the shop’s count of waiting products goes down by 1 and its sellable products up by 1; the merchant gets the notification « Produits validés » in the application only (no e-mail).',
      spec: 'docs/specs/04-business-rules.md §12 (Decisions: approved; Merchant notifications: product.approved in-app only) · 10 FL-16 step 8 · 13 AT-MOD-01',
    },
    async ({ browser, request, rec }) => {
      const tag = tagOf();
      const name = `Vase en verre ${tag}`;
      const p = await createProduct(request, s.shop, { name });
      const item = await itemOf(request, s.first, s.shop, p.id, (i) => i.status === 'pending');
      const before = await summaryOf(request, s.shop);
      const aiBefore = await askAi(request, s.shop, s.agentId, tag, p.id);
      const t0 = Date.now();
      const admin = await modPage(browser, s.first);
      await openQueue(admin, { q: tag, sheet: item.id });
      const panel = admin.getByTestId('mod-panel');
      await expect(panel.getByRole('heading', { name })).toBeVisible({ timeout: 45_000 });
      await rec.shot(admin, 'platform-panel-before');
      await panel.getByTestId('mod-approve').click();
      const toast = admin.getByText(`« ${name} » approuvé`);
      await expect(toast).toBeVisible({ timeout: 30_000 });
      const decided = await itemOf(request, s.first, s.shop, p.id, (i) => i.status !== 'pending');
      const after = await summaryOf(request, s.shop);
      const ai = await askAi(request, s.shop, s.agentId, tag, p.id);
      const sellable = await inSellableSearch(request, s.shop, tag, p.id);
      const notice = await hasNotice(request, 'product_approved', p.id, tag);
      const mail = await mailAbout(s.shop.email, t0, new RegExp(tag), 8_000);
      rec.seen(`before the decision: ${aiText(aiBefore)}`);
      rec.seen(`after « Approuver »: ${itemText(decided)}; shop counters waiting ${before.pending} → ${after.pending}, sellable ${before.sellable} → ${after.sellable}`);
      rec.seen(`${aiText(ai)}; catalogue search (GET /products/search) ${sellable ? 'returns it' : 'does NOT return it'}; notification: ${notice ? `« ${notice.title} » ${notice.body}` : 'NONE'}; ${mailLine(mail)}`);
      const page = await shopPage(browser);
      const row = await seeListRow(page, tag, p.id);
      rec.seen(`merchant list row: ${row}`);
      const view = await seeProduct(page, p.id);
      rec.seen(`merchant product page: ${view.head} | ${view.block}`);
      await rec.shot(page, 'merchant-product');
      expect(decided.status).toBe('approved');
      expect(after.pending).toBe(before.pending - 1);
      expect(after.sellable).toBe(before.sellable + 1);
      if (aiChecked(rec, aiBefore)) expect(aiBefore.found, 'not proposed while waiting').toBe(false);
      if (aiChecked(rec, ai)) expect(ai.found, 'proposed once approved').toBe(true);
      expect(sellable).toBe(true);
      expect(notice, 'notification « Produits validés »').toBeTruthy();
      expect(mail, 'no e-mail for an approval').toBeNull();
      expect(row).toContain('VALIDÉ');
      expect(row).toContain('PROPOSÉ');
      expect(view.head).toContain('VALIDÉ DJABER');
      expect(view.block).toMatch(/Validé le .* · v1 du contenu/);
    },
  );

  for (const [i, r] of REASONS.entries()) {
    wfCase(
      {
        id: `MOD-0${15 + i}`, area: 'moderation', kind: 'workflow', title: `A moderator refuses a product, reason « ${r.admin} »`,
        factors: { trust: 'standard', content: 'clean', decision: `reject — ${r.admin}`, follows: 'merchant product page, notification, e-mail, test chat of the AI, platform « Rejetés » panel, shop counters' },
        steps: ['Merchant: create a clean product (it waits)', 'Platform: refuse it without a message', `Platform: refuse it with the reason « ${r.admin} » and a message`, 'Platform: open the product in « Rejetés »', 'Merchant: open the product page', 'Ask the agent’s test chat for the product', 'Read the merchant’s notifications and e-mails'],
        expected: `Without a message the refusal is not accepted (« Motif et message au marchand obligatoires. »). With both, the product is « REFUSÉ » and hidden from the AI; the merchant reads « Motif du refus : ${r.merchant} » and the moderator’s message on the product page, with « Contester (1 fois) » and « Modifier et resoumettre »; he gets the notification and the e-mail « Produit refusé » carrying the message; the platform lists the product in « Rejetés » with « REFUSÉ · ${r.admin} »; the shop’s count of refused products goes up by 1.`,
        spec: 'docs/specs/04-business-rules.md §12 (Decisions: rejected, reason + message mandatory; Merchant notifications) · 10 FL-16 steps 5–6, F-4 · 13 AT-MOD-04',
      },
      async ({ browser, request, rec }) => {
        const tag = tagOf();
        const name = `Coussin brodé ${tag}`;
        const p = await createProduct(request, s.shop, { name });
        const item = await itemOf(request, s.first, s.shop, p.id, (x) => x.status === 'pending');
        const before = await summaryOf(request, s.shop);
        const t0 = Date.now();
        const bare = await reject(request, s.first, item.id, r.key, undefined);
        const done = await reject(request, s.first, item.id, r.key, r.message);
        const decided = await itemOf(request, s.first, s.shop, p.id);
        const after = await summaryOf(request, s.shop);
        const ai = await askAi(request, s.shop, s.agentId, tag, p.id);
        const notice = await hasNotice(request, 'product_rejected', p.id, tag);
        const mail = await mailAbout(s.shop.email, t0, new RegExp(tag));
        rec.seen(`refusal without a message: ${bare.status} ${bare.error?.code ?? ''} « ${bare.error?.message ?? ''} »; with reason + message: ${done.status}`);
        rec.seen(`${itemText(decided)}; refused products of the shop ${before.rejected} → ${after.rejected}; ${aiText(ai)}`);
        rec.seen(`notification: ${notice ? `« ${notice.title} » ${notice.body}` : 'NONE'}; ${mailLine(mail)}`);
        const admin = await modPage(browser, s.first);
        const queue = await seeQueueRow(admin, { tab: 'rejected', q: tag, sheet: item.id }, name);
        const verdict = await text(admin, 'mod-decided');
        rec.seen(`platform « Rejetés » row: ${queue} | panel decision: ${verdict}`);
        await rec.shot(admin, 'platform-rejected');
        const page = await shopPage(browser);
        const view = await seeProduct(page, p.id);
        rec.seen(`merchant product page: ${view.head} | banner: ${view.banner}`);
        await rec.shot(page, 'merchant-product');
        expect(bare.status).toBe(422);
        expect(bare.error?.code).toBe('MODERATION_REASON_REQUIRED');
        expect(bare.error?.message).toBe('Motif et message au marchand obligatoires.');
        expect(done.ok).toBe(true);
        expect(decided.status).toBe('rejected');
        expect(after.rejected).toBe(before.rejected + 1);
        if (aiChecked(rec, ai)) expect(ai.found).toBe(false);
        expect(notice, 'notification « Produit refusé »').toBeTruthy();
        expect(mail, 'e-mail « Produit refusé »').not.toBeNull();
        expect(mail?.text ?? '').toContain(r.message);
        expect(verdict).toContain(`REFUSÉ · ${r.admin}`);
        expect(verdict).toContain(r.message);
        expect(view.head).toContain('REFUSÉ');
        expect(view.banner).toContain(`Motif du refus : ${r.merchant}`);
        expect(view.banner).toContain(r.message);
        await expect(page.getByTestId('appeal-open')).toBeVisible();
        await expect(page.getByTestId('rejected-banner').getByRole('link', { name: 'Modifier et resoumettre' })).toBeVisible();
      },
    );
  }

  wfCase(
    {
      id: 'MOD-021', area: 'moderation', kind: 'workflow', title: 'A moderator asks for a change: the merchant corrects, the product waits again, then is approved',
      factors: { trust: 'standard', content: 'clean', decision: 'ask for changes (review panel) → merchant edits the name → approve', follows: 'merchant list and product page, e-mail, test chat of the AI, platform queue' },
      steps: ['Merchant: create a clean product (it waits)', 'Platform: open it in « À vérifier », write a message, click « Demander une modification »', 'Merchant: read the product in the list and on its page; read the e-mail', 'Merchant: change the product name and save', 'Platform: approve the new version'],
      expected: 'After « Demander une modification » the product keeps its state (a new product stays hidden from the AI); the merchant reads « MODIFICATION DEMANDÉE », the banner « Djaber demande une modification avant de valider ce produit » with « Message du modérateur : … » and « Modifier », and gets a notification and an e-mail carrying the message. Once he changes the name, the product waits for a decision again (one row in « À vérifier », with the new name) and is still not proposed by the AI; after the approval it is « VALIDÉ DJABER » and proposed.',
      spec: 'docs/specs/04-business-rules.md §12 (Decisions: changes_requested, « Changes requested, merchant side »; Checked once: « sent back … waits for a decision »; Merchant notifications) · 10 FL-16 step 5',
    },
    async ({ browser, request, rec }) => {
      const tag = tagOf();
      const name = `Plateau en bois ${tag}`;
      const message = 'Précisez les dimensions du plateau dans le titre.';
      const p = await createProduct(request, s.shop, { name });
      const item = await itemOf(request, s.first, s.shop, p.id, (x) => x.status === 'pending');
      const t0 = Date.now();
      const admin = await modPage(browser, s.first);
      await openQueue(admin, { q: tag, sheet: item.id });
      const panel = admin.getByTestId('mod-panel');
      await expect(panel.getByRole('heading', { name })).toBeVisible({ timeout: 45_000 });
      await panel.getByTestId('mod-message').fill(message);
      await panel.getByTestId('mod-changes').click();
      await expect(admin.getByText(`Modification demandée pour « ${name} »`)).toBeVisible({ timeout: 30_000 });
      await rec.shot(admin, 'platform-after-request');
      const asked = await itemOf(request, s.first, s.shop, p.id, (x) => x.status !== 'pending');
      const merchant = await moderationOf(request, s.shop, p.id);
      const aiAsked = await askAi(request, s.shop, s.agentId, tag, p.id);
      const notice = await hasNotice(request, 'product_changes_requested', p.id, tag);
      const mail = await mailAbout(s.shop.email, t0, new RegExp(tag));
      rec.seen(`after « Demander une modification »: ${itemText(asked)}; merchant side: product ${merchant.status}, changes requested = ${merchant.changesRequested}; ${aiText(aiAsked)}`);
      rec.seen(`notification: ${notice ? `« ${notice.title} » ${notice.body}` : 'NONE'}; ${mailLine(mail)}`);
      const page = await shopPage(browser);
      const row = await seeListRow(page, tag, p.id);
      const view = await seeProduct(page, p.id);
      rec.seen(`merchant list row: ${row} | product page: ${view.head} | banner: ${view.banner}`);
      await rec.shot(page, 'merchant-changes-requested');
      // the merchant corrects the name
      const renamed = `Plateau en bois 40 cm ${tag}`;
      const edit = await editProduct(request, s.shop, p.id, { name: renamed });
      const again = await itemOf(request, s.first, s.shop, p.id);
      const waiting = (await itemsOfProduct(request, s.first, s.shop, p.id)).filter((x) => x.status === 'pending');
      const aiAgain = await askAi(request, s.shop, s.agentId, tag, p.id);
      rec.seen(`merchant renames to « ${renamed} » (${edit.status}): newest request ${again.status} named « ${again.product?.name} », ${waiting.length} waiting request(s); ${aiText(aiAgain)}`);
      const ok = await approve(request, s.first, again.id);
      const final = await getProduct(request, s.shop, p.id);
      const aiFinal = await askAi(request, s.shop, s.agentId, tag, p.id);
      rec.seen(`platform approves the new version (${ok.status}): product = ${stateOf(final)}; ${aiText(aiFinal)}`);
      const end = await seeProduct(page, p.id);
      rec.seen(`merchant product page at the end: ${end.head}`);
      await rec.shot(page, 'merchant-approved');
      expect(asked.status).toBe('changes_requested');
      expect(merchant.status, 'the product keeps its state').toBe('pending');
      expect(merchant.changesRequested).toBe(true);
      if (aiChecked(rec, aiAsked)) expect(aiAsked.found).toBe(false);
      expect(notice, 'notification of the change request').toBeTruthy();
      expect(mail, 'e-mail of the change request').not.toBeNull();
      expect(mail?.text ?? '').toContain(message);
      expect(row).toContain('MODIFICATION DEMANDÉE');
      expect(view.head).toContain('MODIFICATION DEMANDÉE');
      expect(view.banner).toContain('Djaber demande une modification avant de valider ce produit');
      expect(view.banner).toContain(`Message du modérateur : ${message}`);
      await expect(page.getByTestId('block-moderation')).toBeVisible();
      expect(edit.ok).toBe(true);
      expect(again.status, 'the corrected product waits for a decision').toBe('pending');
      expect(again.product?.name).toBe(renamed);
      expect(waiting.length, 'one waiting request per product').toBe(1);
      if (aiChecked(rec, aiAgain)) expect(aiAgain.found).toBe(false);
      expect(stateOf(final)).toBe('approved');
      if (aiChecked(rec, aiFinal)) expect(aiFinal.found).toBe(true);
      expect(end.head).toContain('VALIDÉ DJABER');
    },
  );

  wfCase(
    {
      id: 'MOD-022', area: 'moderation', kind: 'workflow', title: 'Refusal contested by the merchant, cancelled by a second moderator: the product becomes sellable',
      factors: { trust: 'standard', content: 'clean', decision: 'reject (misleading) → merchant appeal → second moderator cancels the refusal', follows: 'merchant product page, platform « Appels du marchand », test chat of the AI, notification, e-mail, second appeal' },
      steps: ['Merchant: create a clean product; the first moderator refuses it', 'Merchant: on the product page click « Contester (1 fois) », write a message, send', 'Platform: open « Appels du marchand »', 'The moderator who refused tries to decide the appeal', 'The second moderator cancels the refusal with a note', 'Merchant: open the product page; read notifications and e-mails; try to contest again'],
      expected: 'The appeal is accepted once: toast « Contestation envoyée · réponse sous 24 h », pill « CONTESTATION EN COURS », the product stays hidden from the AI, and the platform lists it in « Appels du marchand ». The moderator who refused cannot decide it (« Un autre modérateur doit décider de cet appel. »). When the second moderator cancels the refusal, the product is « VALIDÉ DJABER » and proposed by the AI; the merchant gets a notification and an e-mail with the result. A second appeal is refused (« Contestation déjà utilisée pour ce produit. »).',
      spec: 'docs/specs/04-business-rules.md §12 (Appeal; Merchant notifications: moderation.appeal_result in-app + e-mail) · 10 FL-16 step 7, F-1 · 13 AT-MOD-05',
    },
    async ({ browser, request, rec }) => {
      const tag = tagOf();
      const name = `Miroir rond ${tag}`;
      const p = await createProduct(request, s.shop, { name });
      const item = await itemOf(request, s.first, s.shop, p.id, (x) => x.status === 'pending');
      await must(reject(request, s.first, item.id, 'misleading', 'La photo ne montre pas le produit vendu.'), 'first refusal');
      // the merchant contests from the product page
      const page = await shopPage(browser);
      await seeProduct(page, p.id);
      await page.getByTestId('appeal-open').click();
      const dialog = page.getByRole('dialog', { name: 'Contester le refus' });
      await expect(dialog).toBeVisible();
      await dialog.locator('#appeal-message').fill('La photo est bien celle du miroir vendu : diamètre 60 cm, cadre doré.');
      await rec.shot(page, 'merchant-appeal-dialog');
      await dialog.getByTestId('appeal-submit').click();
      const sent = page.getByText('Contestation envoyée · réponse sous 24 h');
      await expect(sent).toBeVisible({ timeout: 30_000 });
      const contested = await itemOf(request, s.first, s.shop, p.id, (x) => x.status === 'appealed');
      const aiContested = await askAi(request, s.shop, s.agentId, tag, p.id);
      const view = await seeProduct(page, p.id);
      rec.seen(`after the appeal: ${itemText(contested)}; merchant product page: ${view.head}; ${aiText(aiContested)}`);
      await rec.shot(page, 'merchant-contested');
      // platform: the appeal is listed; the first moderator cannot decide it
      const admin = await modPage(browser, s.first);
      await openQueue(admin, { tab: 'appeals' });
      const appealRow = admin.getByTestId('appeal-row').filter({ hasText: name }).first();
      await expect(appealRow).toBeVisible({ timeout: 45_000 });
      rec.seen(`platform « Appels du marchand » row: ${oneLine(await appealRow.innerText())}`);
      await rec.shot(admin, 'platform-appeals');
      const appealId = contested.appeal!.id;
      const t0 = Date.now();
      const same = await asMod(request, s.first, 'POST', `/admin/moderation/appeals/${appealId}/decide`, { decision: 'overturned', note: 'Refus annulé.' });
      const other = await asMod(request, s.second, 'POST', `/admin/moderation/appeals/${appealId}/decide`, { decision: 'overturned', note: 'Après relecture, la photo correspond bien au produit.' });
      const final = await getProduct(request, s.shop, p.id);
      const aiFinal = await askAi(request, s.shop, s.agentId, tag, p.id);
      const notice = await hasNotice(request, 'moderation_appeal_result', p.id, tag);
      const mail = await mailAbout(s.shop.email, t0, new RegExp(`Contestation.*${tag}`)); // not the earlier « Produit refusé »
      const second = await asShop(request, s.shop, 'POST', `/products/${p.id}/appeal`, { message: 'Je conteste encore.' });
      rec.seen(`decision by the moderator who refused: ${same.status} ${same.error?.code ?? ''} « ${same.error?.message ?? ''} »; by the second moderator: ${other.status}`);
      rec.seen(`product = ${stateOf(final)}; ${aiText(aiFinal)}; notification: ${notice ? `« ${notice.title} » ${notice.body}` : 'NONE'}; ${mailLine(mail)}`);
      rec.seen(`second appeal: ${second.status} ${second.error?.code ?? ''} « ${second.error?.message ?? ''} »`);
      if (notice && !notice.body) rec.note('The notification and the e-mail of the appeal result give the verdict only (« Contestation acceptée : <nom> »): the note written by the second moderator is not in them (it is in the history of the product page).');
      const end = await seeProduct(page, p.id);
      rec.seen(`merchant product page at the end: ${end.head} | ${end.block}`);
      await rec.shot(page, 'merchant-after-decision');
      expect(contested.status).toBe('appealed');
      expect(view.head).toContain('CONTESTATION EN COURS');
      if (aiChecked(rec, aiContested)) expect(aiContested.found, 'still hidden while contested').toBe(false);
      expect(same.status).toBe(403);
      expect(same.error?.code).toBe('MODERATION_APPEAL_SAME_REVIEWER');
      expect(same.error?.message).toBe('Un autre modérateur doit décider de cet appel.');
      expect(other.ok).toBe(true);
      expect(stateOf(final)).toBe('approved');
      if (aiChecked(rec, aiFinal)) expect(aiFinal.found).toBe(true);
      expect(notice, 'notification of the appeal result').toBeTruthy();
      expect(mail, 'e-mail of the appeal result').not.toBeNull();
      expect(second.status).toBe(409);
      expect(second.error?.code).toBe('MODERATION_APPEAL_ALREADY_USED');
      expect(end.head).toContain('VALIDÉ DJABER');
    },
  );

  wfCase(
    {
      id: 'MOD-023', area: 'moderation', kind: 'workflow', title: 'Refusal contested, maintained by the second moderator: the product stays refused, no second appeal',
      factors: { trust: 'standard', content: 'clean', decision: 'reject (other) → merchant appeal → second moderator maintains the refusal', follows: 'merchant product page, platform « Rejetés », test chat of the AI, notification, e-mail, second appeal' },
      steps: ['Merchant: create a clean product; the first moderator refuses it', 'Merchant: contest the refusal with a message', 'The second moderator maintains the refusal with a note', 'Merchant: open the product page; read notifications and e-mails; try to contest again', 'Platform: open the product in « Rejetés »'],
      expected: 'The decision of the second moderator is final: the product stays « REFUSÉ » and hidden from the AI; the merchant gets a notification and an e-mail with the result; « Contester » is no longer offered and a second appeal is refused (« Contestation déjà utilisée pour ce produit. »); only « Modifier et resoumettre » remains. The platform lists the product in « Rejetés » with « REFUS MAINTENU ».',
      spec: 'docs/specs/04-business-rules.md §12 (Appeal: one per product, decision final) · 10 FL-16 step 7, F-1 · 13 AT-MOD-05',
    },
    async ({ browser, request, rec }) => {
      const tag = tagOf();
      const name = `Bougie parfumée ${tag}`;
      const p = await createProduct(request, s.shop, { name });
      const item = await itemOf(request, s.first, s.shop, p.id, (x) => x.status === 'pending');
      await must(reject(request, s.first, item.id, 'other', 'Le titre contient un texte publicitaire.'), 'first refusal');
      const appeal = await asShop<{ id: string; status: string }>(request, s.shop, 'POST', `/products/${p.id}/appeal`, { message: 'Le titre décrit seulement le produit.' });
      const t0 = Date.now();
      const kept = await asMod(request, s.second, 'POST', `/admin/moderation/appeals/${appeal.data?.id}/decide`, { decision: 'upheld', note: 'Le refus est maintenu : retirez le texte publicitaire.' });
      const decided = await itemOf(request, s.first, s.shop, p.id);
      const final = await getProduct(request, s.shop, p.id);
      const ai = await askAi(request, s.shop, s.agentId, tag, p.id);
      const notice = await hasNotice(request, 'moderation_appeal_result', p.id, tag);
      const mail = await mailAbout(s.shop.email, t0, new RegExp(`Contestation.*${tag}`)); // not the earlier « Produit refusé »
      const second = await asShop(request, s.shop, 'POST', `/products/${p.id}/appeal`, { message: 'Je conteste encore.' });
      rec.seen(`appeal: ${appeal.status} ${appeal.data?.status ?? appeal.error?.code}; second moderator maintains: ${kept.status}; ${itemText(decided)}; product = ${stateOf(final)}; ${aiText(ai)}`);
      rec.seen(`notification: ${notice ? `« ${notice.title} » ${notice.body}` : 'NONE'}; ${mailLine(mail)}; second appeal: ${second.status} ${second.error?.code ?? ''} « ${second.error?.message ?? ''} »`);
      if (notice && !notice.body) rec.note('The notification and the e-mail of the appeal result give the verdict only (« Contestation rejetée : <nom> »): the note written by the second moderator is not in them.');
      const page = await shopPage(browser);
      const listRow = await seeListRow(page, tag, p.id);
      rec.seen(`merchant list row: ${listRow}`);
      const view = await seeProduct(page, p.id);
      const canContest = await page.getByTestId('appeal-open').count();
      rec.seen(`merchant product page: ${view.head} | banner: ${view.banner || '(no refusal banner)'} | « Contester (1 fois) » button: ${canContest ? 'shown' : 'not shown'}`);
      await rec.shot(page, 'merchant-product');
      const admin = await modPage(browser, s.first);
      const queue = await seeQueueRow(admin, { tab: 'rejected', q: tag, sheet: item.id }, name);
      const panel = await text(admin, 'mod-panel', 500);
      rec.seen(`platform « Rejetés » row: ${queue} | panel: ${panel}`);
      await rec.shot(admin, 'platform-rejected');
      expect(appeal.status).toBe(201);
      expect(kept.ok).toBe(true);
      expect(decided.status).toBe('appeal_rejected');
      expect(stateOf(final)).toBe('rejected');
      if (aiChecked(rec, ai)) expect(ai.found).toBe(false);
      expect(notice, 'notification of the appeal result').toBeTruthy();
      expect(mail, 'e-mail of the appeal result').not.toBeNull();
      expect(second.status).toBe(409);
      expect(second.error?.code).toBe('MODERATION_APPEAL_ALREADY_USED');
      expect(second.error?.message).toBe('Contestation déjà utilisée pour ce produit.');
      expect(view.head).toContain('REFUSÉ');
      expect(canContest, '« Contester » no longer offered').toBe(0);
      await expect(page.getByTestId('rejected-banner').getByRole('link', { name: 'Modifier et resoumettre' })).toBeVisible();
      expect(panel).toContain('REFUS MAINTENU');
    },
  );

  wfCase(
    {
      id: 'MOD-024', area: 'moderation', kind: 'workflow', title: 'Appeal more than 7 days after the refusal: too late',
      factors: { trust: 'standard', content: 'clean', decision: 'reject → appeal on day 8', follows: 'merchant product page, appeal answer' },
      steps: ['Merchant: create a clean product; a moderator refuses it', 'Test set-up: in the local database the date of the refusal is moved 8 days back', 'Merchant: open the product page', 'Merchant: send an appeal'],
      expected: 'The appeal is refused: « Délai de contestation dépassé (7 j). ». The product page no longer offers « Contester »; « Modifier et resoumettre » remains.',
      spec: 'docs/specs/04-business-rules.md §12 (Appeal: within 7 days of the rejection) · 10 FL-16 F-2 · 13 AT-MOD-05',
    },
    async ({ browser, request, rec }) => {
      const tag = tagOf();
      const p = await createProduct(request, s.shop, { name: `Tapis berbère ${tag}` });
      const item = await itemOf(request, s.first, s.shop, p.id, (x) => x.status === 'pending');
      await must(reject(request, s.first, item.id, 'missing_info', 'Ajoutez les dimensions du tapis.'), 'refusal');
      await sql(`UPDATE "ModerationItem" SET "decidedAt" = now() - interval '8 days', "submittedAt" = now() - interval '8 days 1 hour' WHERE "id" = $1::uuid`, item.id);
      const late = await asShop(request, s.shop, 'POST', `/products/${p.id}/appeal`, { message: 'Les dimensions sont dans la description.' });
      const merchant = await moderationOf(request, s.shop, p.id);
      rec.seen(`refusal dated 8 days ago (local database); appeal: ${late.status} ${late.error?.code ?? ''} « ${late.error?.message ?? ''} »; appeal state read by the merchant: ${merchant.appeal?.status}`);
      const page = await shopPage(browser);
      const view = await seeProduct(page, p.id);
      const canContest = await page.getByTestId('appeal-open').count();
      rec.seen(`merchant product page: ${view.head} | ${view.block} | « Contester (1 fois) » button: ${canContest ? 'shown' : 'not shown'}`);
      await rec.shot(page, 'merchant-product');
      expect(late.status).toBe(410);
      expect(late.error?.code).toBe('MODERATION_APPEAL_WINDOW_EXPIRED');
      expect(late.error?.message).toBe('Délai de contestation dépassé (7 j).');
      expect(canContest).toBe(0);
      await expect(page.getByTestId('rejected-banner').getByRole('link', { name: 'Modifier et resoumettre' })).toBeVisible();
    },
  );

  wfCase(
    {
      id: 'MOD-025', area: 'moderation', kind: 'workflow', title: 'Automatic refusal (blocked word) contested: a moderator reads it and can cancel it',
      factors: { trust: 'standard', content: 'a word of the blocked list in the name', decision: 'automatic refusal → merchant appeal → a moderator cancels the refusal', follows: 'platform « Appels du marchand », merchant product page, test chat of the AI' },
      steps: ['Platform: add an invented word to « Mots interdits »', 'Merchant: create a product with that word in its name (refused at once)', 'Merchant: contest the refusal with a message', 'Platform: open « Appels du marchand »', 'A moderator cancels the refusal', 'Merchant: open the product page; ask the test chat', 'Platform: remove the word'],
      expected: 'The appeal of an automatic refusal stays open (a wrong match reaches a moderator): it is accepted, the product reads « CONTESTATION EN COURS » and the platform lists it in « Appels du marchand ». When a moderator cancels the refusal the product is « VALIDÉ DJABER » and the AI proposes it.',
      spec: 'docs/specs/04-business-rules.md §12 (Pre-screen › Automatic rejection: « the appeal stays open (a wrong match reaches a moderator) »; Appeal)',
    },
    async ({ browser, request, rec }) => {
      const word = madeUp();
      let rule: Rule | undefined;
      try {
        rule = await addRule(request, s.first, 'blocked_word', word);
        const tag = tagOf();
        const name = `Savon ${word} ${tag}`;
        const p = await createProduct(request, s.shop, { name });
        const refused = await itemOf(request, s.first, s.shop, p.id);
        const appeal = await asShop<{ id: string; status: string }>(request, s.shop, 'POST', `/products/${p.id}/appeal`, { message: `« ${word} » est le nom de notre gamme de savons, pas un mot interdit.` });
        const contested = await getProduct(request, s.shop, p.id);
        rec.seen(`automatic refusal: ${itemText(refused)}; appeal: ${appeal.status} ${appeal.data?.status ?? appeal.error?.code}; product = ${stateOf(contested)}`);
        const admin = await modPage(browser, s.first);
        await openQueue(admin, { tab: 'appeals' });
        const appealRow = admin.getByTestId('appeal-row').filter({ hasText: name }).first();
        await expect(appealRow).toBeVisible({ timeout: 45_000 });
        await appealRow.click();
        rec.seen(`platform « Appels du marchand » row: ${oneLine(await appealRow.innerText())} | panel: ${await text(admin, 'appeal-panel', 500)}`);
        await rec.shot(admin, 'platform-appeals');
        const decision = await asMod(request, s.second, 'POST', `/admin/moderation/appeals/${appeal.data?.id}/decide`, { decision: 'overturned', note: 'Nom de gamme : pas un mot interdit ici.' });
        const final = await getProduct(request, s.shop, p.id);
        const ai = await askAi(request, s.shop, s.agentId, tag, p.id);
        rec.seen(`a moderator cancels the refusal: ${decision.status}; product = ${stateOf(final)}; ${aiText(ai)}`);
        const page = await shopPage(browser);
        const view = await seeProduct(page, p.id);
        rec.seen(`merchant product page: ${view.head}`);
        await rec.shot(page, 'merchant-product');
        expect(refused.status).toBe('rejected');
        expect(refused.reviewer).toBeNull();
        expect(appeal.status).toBe(201);
        expect(stateOf(contested)).toBe('appealed');
        expect(decision.ok).toBe(true);
        expect(stateOf(final)).toBe('approved');
        if (aiChecked(rec, ai)) expect(ai.found).toBe(true);
        expect(view.head).toContain('VALIDÉ DJABER');
      } finally {
        await dropRule(request, s.first, rule);
      }
    },
  );

  /* =====================================================================================================================
   * D. Checked once, at creation (client row 71)
   * ===================================================================================================================== */
  wfCase(
    {
      id: 'MOD-026', area: 'moderation', kind: 'works', point: 'row 71 (section 2)', title: 'A validated product is not sent back to review when its name, price, description, photo or stock changes',
      factors: { trust: 'standard', content: 'validated product, then 5 changes one after the other: name, price, description, photo, stock', decision: 'none needed (checked once, at creation)', follows: 'merchant list and product page, test chat of the AI, platform queue' },
      steps: ['Merchant: create a clean product; a moderator approves it', 'Merchant: change the name', 'Merchant: change the price (2 500 → 1 900 DA)', 'Merchant: change the description', 'Merchant: add a photo', 'Merchant: add 5 units of stock', 'After each change: read the product state and the platform queue', 'Ask the agent’s test chat for the product; open the product page'],
      expected: 'After each of the five changes the product stays « VALIDÉ DJABER »: nothing new waits in « À vérifier » and the product stays proposed to the AI. At the end the test chat proposes it under its new name at its new price (1 900 DA), and the product page says « PROCHAINE REVUE : aucune : un produit est vérifié une seule fois, à sa création ».',
      spec: 'docs/audit/2026-12-20-workflow-test/00-known-points.md section 2, row 71 · docs/specs/04-business-rules.md §12 (Checked once) · 13 AT-MOD-02',
    },
    async ({ browser, request, rec }) => {
      const tag = tagOf();
      const p = await createProduct(request, s.shop, { name: `Théière émaillée ${tag}`, price: 2500, stock: 8 });
      const item = await itemOf(request, s.first, s.shop, p.id, (x) => x.status === 'pending');
      await must(approve(request, s.first, item.id), 'approval');
      const renamed = `Théière émaillée bleue ${tag}`;
      const states: string[] = [];
      const waitingAfter: number[] = [];
      const check = async (what: string, answer: string) => {
        const now = await getProduct(request, s.shop, p.id);
        const items = await itemsOfProduct(request, s.first, s.shop, p.id);
        const waiting = items.filter((x) => x.status === 'pending').length;
        states.push(stateOf(now));
        waitingAfter.push(waiting);
        rec.seen(`${what} (${answer}): product = ${stateOf(now)}, AI state ${now.aiState}, ${waiting} request(s) waiting; history of requests [${items.map((x) => `${x.status}/${x.source}`).join(', ')}]`);
      };
      const e1 = await editProduct(request, s.shop, p.id, { name: renamed });
      await check('name changed', String(e1.status));
      const e2 = await editProduct(request, s.shop, p.id, { price: 1900 });
      await check('price 2 500 → 1 900 DA', String(e2.status));
      const e3 = await editProduct(request, s.shop, p.id, { description: 'Théière en fonte émaillée, 1 litre, avec filtre.' });
      await check('description changed', String(e3.status));
      const e4 = await addPhoto(request, s.shop, p.id);
      await check('photo added', `${e4.status}${e4.error ? ` ${e4.error}` : ''}`);
      const e5 = await stockIn(request, s.shop, p.id, 5);
      await check('stock +5', String(e5.status));
      const ai = await askAi(request, s.shop, s.agentId, tag, p.id);
      rec.seen(aiText(ai));
      const page = await shopPage(browser);
      const row = await seeListRow(page, tag, p.id);
      const view = await seeProduct(page, p.id);
      rec.seen(`merchant list row: ${row} | product page: ${view.head} | ${view.block}`);
      await rec.shot(page, 'merchant-product');
      const admin = await modPage(browser, s.first);
      await openQueue(admin, { q: tag });
      await expect(admin.getByTestId('mod-list').or(admin.getByText(/Aucun résultat|Rien à vérifier/).first()).first()).toBeVisible({ timeout: 45_000 });
      const inQueue = await rowOf(admin, tag).count();
      rec.seen(`platform « À vérifier », search « ${tag} »: ${inQueue} row(s)`);
      await rec.shot(admin, 'platform-queue');
      for (const e of [e1, e2, e3, e5]) expect(e.ok).toBe(true);
      expect(e4.status).toBeLessThan(300);
      expect(states).toEqual(['approved', 'approved', 'approved', 'approved', 'approved']);
      expect(waitingAfter).toEqual([0, 0, 0, 0, 0]);
      if (aiChecked(rec, ai)) {
        expect(ai.found).toBe(true);
        expect(ai.cards).toContain(renamed);
        expect(ai.reply.replace(/[  ]/g, ' ')).toContain('1 900 DA');
      }
      expect(inQueue).toBe(0);
      expect(row).toContain('VALIDÉ');
      expect(view.head).toContain('VALIDÉ DJABER');
      expect(view.block).toContain('aucune : un produit est vérifié une seule fois, à sa création');
    },
  );

  wfCase(
    {
      id: 'MOD-027', area: 'moderation', kind: 'works', point: 'row 71 (section 2)', title: 'A product never validated, or refused, still waits for a decision after a change',
      factors: { trust: 'standard', content: 'product A never validated (waiting) — name changed; product B refused — name changed', decision: 'none yet: both wait', follows: 'merchant product pages, test chat of the AI, platform queue' },
      steps: ['Merchant: create product A (it waits) and change its name', 'Merchant: create product B; a moderator refuses it; the merchant changes its name', 'Read both products and the platform queue', 'Ask the agent’s test chat for each', 'Merchant: open the page of product B'],
      expected: 'Only a validated product is exempt from review. Product A still waits, with one single row in « À vérifier » showing its new name. Product B, corrected after its refusal, waits for a new decision (« EN ATTENTE DE VALIDATION », one row in « À vérifier »); neither is proposed by the AI until a moderator approves it.',
      spec: 'docs/audit/2026-12-20-workflow-test/00-known-points.md section 2, row 71 · docs/specs/04-business-rules.md §12 (Checked once: « The next version of a product never validated, rejected, sent back or under appeal waits for a decision »; One open item per product)',
    },
    async ({ browser, request, rec }) => {
      const tagA = tagOf();
      const a = await createProduct(request, s.shop, { name: `Panier osier ${tagA}` });
      const editA = await editProduct(request, s.shop, a.id, { name: `Panier osier rond ${tagA}` });
      const itemsA = await itemsOfProduct(request, s.first, s.shop, a.id);
      const nowA = await getProduct(request, s.shop, a.id);
      const aiA = await askAi(request, s.shop, s.agentId, tagA, a.id);
      rec.seen(`A (never validated) renamed (${editA.status}): product = ${stateOf(nowA)}; requests [${itemsA.map((x) => `${x.status} « ${x.product?.name} »`).join(', ')}]; ${aiText(aiA)}`);
      const tagB = tagOf();
      const b = await createProduct(request, s.shop, { name: `Cadre photo ${tagB}` });
      const first = await itemOf(request, s.first, s.shop, b.id, (x) => x.status === 'pending');
      await must(reject(request, s.first, first.id, 'missing_info', 'Indiquez la taille du cadre.'), 'refusal of B');
      const editB = await editProduct(request, s.shop, b.id, { name: `Cadre photo 20x30 ${tagB}` });
      const itemsB = await itemsOfProduct(request, s.first, s.shop, b.id);
      const nowB = await getProduct(request, s.shop, b.id);
      const aiB = await askAi(request, s.shop, s.agentId, tagB, b.id);
      rec.seen(`B (refused) renamed (${editB.status}): product = ${stateOf(nowB)}; requests [${itemsB.map((x) => `${x.status} « ${x.product?.name} »`).join(', ')}]; ${aiText(aiB)}`);
      const page = await shopPage(browser);
      const view = await seeProduct(page, b.id);
      rec.seen(`merchant page of B: ${view.head} | ${view.block}`);
      await rec.shot(page, 'merchant-product-b');
      const admin = await modPage(browser, s.first);
      const queueB = await seeQueueRow(admin, { q: tagB }, `Cadre photo 20x30 ${tagB}`);
      rec.seen(`platform « À vérifier » row of B: ${queueB}`);
      await rec.shot(admin, 'platform-queue-b');
      expect(editA.ok).toBe(true);
      expect(stateOf(nowA)).toBe('pending');
      expect(itemsA.length, 'one request for A, refreshed in place').toBe(1);
      expect(itemsA[0]!.product?.name).toBe(`Panier osier rond ${tagA}`);
      if (aiChecked(rec, aiA)) expect(aiA.found).toBe(false);
      expect(editB.ok).toBe(true);
      expect(stateOf(nowB), 'the corrected product waits for a new decision').toBe('pending');
      expect(itemsB.filter((x) => x.status === 'pending').length).toBe(1);
      if (aiChecked(rec, aiB)) expect(aiB.found).toBe(false);
      expect(view.head).toContain('EN ATTENTE DE VALIDATION');
    },
  );

  wfCase(
    {
      id: 'MOD-028', area: 'moderation', kind: 'workflow', title: 'A validated product renamed with a word of the blocked list: refused at once',
      factors: { trust: 'standard', content: 'validated product, then a word of the blocked list put in its name', decision: 'automatic refusal of the change', follows: 'merchant product page, test chat of the AI, notification' },
      steps: ['Merchant: create a clean product; a moderator approves it', 'Platform: add an invented word to « Mots interdits »', 'Merchant: put that word in the product name', 'Merchant: open the product page', 'Ask the agent’s test chat for the product', 'Platform: remove the word'],
      expected: 'A word of the platform lists still refuses the change at once, even on a product already validated: the product becomes « REFUSÉ » (reason « produit interdit », sentence naming the word), the AI stops proposing it, the merchant gets the notification « Produit refusé ».',
      spec: 'docs/specs/04-business-rules.md §12 (Checked once: « A word of the platform lists still refuses the change at once »)',
    },
    async ({ browser, request, rec }) => {
      const word = madeUp();
      let rule: Rule | undefined;
      try {
        const tag = tagOf();
        const p = await createProduct(request, s.shop, { name: `Gourde inox ${tag}` });
        const item = await itemOf(request, s.first, s.shop, p.id, (x) => x.status === 'pending');
        await must(approve(request, s.first, item.id), 'approval');
        const aiBefore = await askAi(request, s.shop, s.agentId, tag, p.id);
        rule = await addRule(request, s.first, 'blocked_word', word);
        const edit = await editProduct(request, s.shop, p.id, { name: `Gourde ${word} ${tag}` });
        const now = await getProduct(request, s.shop, p.id);
        const last = await itemOf(request, s.first, s.shop, p.id);
        const ai = await askAi(request, s.shop, s.agentId, tag, p.id);
        const notice = await hasNotice(request, 'product_rejected', p.id, tag);
        rec.seen(`validated: ${aiText(aiBefore)}`);
        rec.seen(`renamed with « ${word} » (${edit.status}): product = ${stateOf(now)}; ${itemText(last)}; sentence « ${last.merchantMessage ?? ''} »; ${aiText(ai)}; notification: ${notice ? `« ${notice.title} »` : 'NONE'}`);
        const page = await shopPage(browser);
        const view = await seeProduct(page, p.id);
        rec.seen(`merchant product page: ${view.head} | banner: ${view.banner}`);
        await rec.shot(page, 'merchant-product');
        expect(edit.ok).toBe(true);
        expect(stateOf(now)).toBe('rejected');
        expect(last.status).toBe('rejected');
        expect(last.reviewer).toBeNull();
        expect(last.merchantMessage ?? '').toContain(`« ${word} » est un mot interdit sur Djaber (titre)`);
        if (aiChecked(rec, aiBefore)) expect(aiBefore.found).toBe(true);
        if (aiChecked(rec, ai)) expect(ai.found, 'no longer proposed').toBe(false);
        expect(notice, 'notification « Produit refusé »').toBeTruthy();
        expect(view.head).toContain('REFUSÉ');
      } finally {
        await dropRule(request, s.first, rule);
      }
    },
  );

  /* =====================================================================================================================
   * E. Client points 1.11 — Super admin › Modération › « Rejetés »
   * ===================================================================================================================== */
  wfCase(
    {
      id: 'MOD-029', area: 'moderation', kind: 'bug', point: '1.11 (a) · Super Admin row 2', title: '« Rejetés » tab: the reason of the refusal is readable in the row of the list',
      factors: { side: 'platform (super admin)', tab: 'Rejetés', refusal: 'by a moderator, reason « Prix / description trompeuse » + message', look: 'the row of the list, without opening the side panel' },
      steps: ['Merchant: create a clean product', 'Platform: refuse it with the reason « Prix / description trompeuse » and a message', 'Platform: open Modération › « Rejetés » and search the product', 'Read the row of the list, then the side panel'],
      expected: 'The row of the list says why the product was refused — the reason « Prix / description trompeuse » or the moderator’s message — without opening the side panel.',
      spec: 'docs/audit/2026-12-20-workflow-test/00-known-points.md 1.11 (« The reason shows only in the side panel, not in the row »)',
    },
    async ({ browser, request, rec }) => {
      const tag = tagOf();
      const name = `Nappe brodée ${tag}`;
      const message = 'Le prix annoncé ne correspond pas à la nappe décrite.';
      const p = await createProduct(request, s.shop, { name });
      const item = await itemOf(request, s.first, s.shop, p.id, (x) => x.status === 'pending');
      await must(reject(request, s.first, item.id, 'misleading', message), 'refusal');
      const admin = await modPage(browser, s.first);
      const row = await seeQueueRow(admin, { tab: 'rejected', q: tag, sheet: item.id }, name);
      const verdict = await text(admin, 'mod-decided');
      rec.seen(`row of the list: « ${row} »`);
      rec.seen(`side panel, decision block: « ${verdict} »`);
      await rec.shot(admin, 'rejected-tab');
      expect(row.includes('Prix / description trompeuse') || row.includes(message), 'the row carries the reason or the message of the refusal').toBe(true);
    },
  );

  wfCase(
    {
      id: 'MOD-030', area: 'moderation', kind: 'bug', point: '1.11 (b) · Super Admin row 2', title: '« Rejetés » tab: the number on the tab counts every refused product, not only the last 7 days',
      factors: { side: 'platform (super admin)', tab: 'Rejetés', refusal: 'one refusal of today, then the same refusal dated 10 days ago', look: 'the number printed on the tab against the rows listed in the tab' },
      steps: ['Merchant: create a clean product; a moderator refuses it', 'Platform: open Modération › « Rejetés »: note the number on the tab and the number of rows (« 1–n sur N »)', 'Test set-up: in the local database the dates of this refusal are moved 10 days back', 'Platform: reload « Rejetés »: note both numbers again; search the product: it is still listed'],
      expected: 'The number on the « Rejetés » tab counts all the refused products: it equals the number of rows of the tab, and it does not go down when a refusal becomes older than 7 days (the old refusal is still listed).',
      spec: 'docs/audit/2026-12-20-workflow-test/00-known-points.md 1.11 (« The tab count covers only the last 7 days »)',
    },
    async ({ browser, request, rec }) => {
      const tag = tagOf();
      const name = `Rideau occultant ${tag}`;
      const p = await createProduct(request, s.shop, { name });
      const item = await itemOf(request, s.first, s.shop, p.id, (x) => x.status === 'pending');
      await must(reject(request, s.first, item.id, 'other', 'Fiche à refaire.'), 'refusal');
      const admin = await modPage(browser, s.first);
      const read = async () => {
        await openQueue(admin, { tab: 'rejected' });
        await expect(admin.getByTestId('mod-list')).toBeVisible({ timeout: 45_000 });
        await expect.poll(async () => (await statsOf(request, s.first)).rejectedTotal === ((await tabNumber(admin, 'rejected')) ?? 0), { timeout: 20_000 }).toBe(true);
        const footer = /\d+\s*–\s*\d+ sur (\d{1,3}(?:[   ]\d{3})*)/.exec(oneLine(await admin.getByTestId('mod-list').innerText(), 20_000));
        return { tab: (await tabNumber(admin, 'rejected')) ?? 0, rows: footer ? Number(footer[1]!.replace(/\D/g, '')) : await admin.getByTestId('mod-row').count() };
      };
      const before = await read();
      await rec.shot(admin, 'rejected-tab-before');
      await sql(`UPDATE "ModerationItem" SET "decidedAt" = now() - interval '10 days', "submittedAt" = now() - interval '10 days 1 hour' WHERE "id" = $1::uuid`, item.id);
      const after = await read();
      await rec.shot(admin, 'rejected-tab-after');
      const contested = (await must(asMod<unknown[]>(request, s.first, 'GET', '/admin/moderation/items?status=appealed&pageSize=100'), 'contested items')).length;
      rec.seen(`refusal of today: tab « Rejetés ${before.tab} », rows listed ${before.rows}`);
      rec.seen(`same refusal dated 10 days ago (local database): tab « Rejetés ${after.tab} », rows listed ${after.rows}`);
      rec.seen(`contested refusals at that moment (counted by the tab, not listed in it): ${contested}`);
      const row = await seeQueueRow(admin, { tab: 'rejected', q: tag }, name);
      rec.seen(`the old refusal is still listed: « ${row} »`);
      await rec.shot(admin, 'rejected-tab-old-refusal');
      expect(after.tab, 'the number on the tab does not drop when a refusal gets older than 7 days').toBe(before.tab);
      expect(after.tab, 'number on the tab = rows of the tab').toBe(after.rows);
    },
  );

  wfCase(
    {
      id: 'MOD-031', area: 'moderation', kind: 'bug', point: '1.11 (c) · Super Admin row 2', title: '« Rejetés » tab: a refusal for a forbidden category says so, not « mot interdit »',
      factors: { side: 'platform (super admin) and merchant', tab: 'Rejetés', refusal: 'automatic, product placed in a category of « Catégories interdites »', look: 'the sentence of the refusal' },
      steps: ['Platform: add an invented word to « Catégories interdites »', 'Merchant: create a category named with that word and a clean product in it (refused at once)', 'Platform: open Modération › « Rejetés », search the product, read the row and the side panel', 'Merchant: open the product page', 'Platform: remove the entry'],
      expected: 'The sentence shown for this refusal speaks of a forbidden CATEGORY (the product’s category is not allowed on Djaber); it does not say that « … est un mot interdit ».',
      spec: 'docs/audit/2026-12-20-workflow-test/00-known-points.md 1.11 (« A forbidden-category refusal shows the « mot interdit » sentence »)',
    },
    async ({ browser, request, rec }) => {
      const word = madeUp();
      let rule: Rule | undefined;
      try {
        rule = await addRule(request, s.first, 'prohibited_category', word);
        const tag = tagOf();
        const name = `Briquet tempête ${tag}`;
        const category = await must(asShop<{ id: string }>(request, s.shop, 'POST', '/categories', { name: `Univers ${word}` }), 'create category');
        const p = await createProduct(request, s.shop, { name, categoryId: category.id });
        const item = await itemOf(request, s.first, s.shop, p.id, (x) => x.status === 'rejected');
        const admin = await modPage(browser, s.first);
        const row = await seeQueueRow(admin, { tab: 'rejected', q: tag, sheet: item.id }, name);
        const verdict = await text(admin, 'mod-decided');
        rec.seen(`forbidden category « ${word} », product category « Univers ${word} »`);
        rec.seen(`platform row: « ${row} »`);
        rec.seen(`platform side panel, sentence of the refusal: « ${verdict} »`);
        await rec.shot(admin, 'rejected-tab');
        const page = await shopPage(browser);
        const view = await seeProduct(page, p.id);
        rec.seen(`merchant product page, banner: « ${view.banner} »`);
        await rec.shot(page, 'merchant-product');
        expect(item.status).toBe('rejected');
        expect(verdict, 'the sentence must not call the category a forbidden word').not.toMatch(/mot interdit/i);
        expect(verdict, 'the sentence speaks of the category').toMatch(/cat[ée]gorie/i);
        expect(view.banner, 'merchant side: same').not.toMatch(/mot interdit/i);
      } finally {
        await dropRule(request, s.first, rule);
      }
    },
  );

  wfCase(
    {
      id: 'MOD-032', area: 'moderation', kind: 'bug', point: '1.11 (d) · Super Admin row 2', title: '« Rejetés » tab: the automatic reason is not labelled « IA : »',
      factors: { side: 'platform (super admin)', tab: 'Rejetés', refusal: 'automatic, a word of the blocked list in the name (word lists, no AI model)', look: 'the label in front of the automatic reason in the row' },
      steps: ['Platform: add an invented word to « Mots interdits »', 'Merchant: create a product with that word in its name (refused at once)', 'Platform: open Modération › « Rejetés », search the product, read the row and the side panel', 'Platform: remove the word'],
      expected: 'The reason found by the platform’s lists is not presented as coming from an AI: no label « IA : » in front of « Mot interdit (…) » in the row (no AI model takes part in this check).',
      spec: 'docs/audit/2026-12-20-workflow-test/00-known-points.md 1.11 (« The label « IA : » is wrong: no AI is involved »)',
    },
    async ({ browser, request, rec }) => {
      const word = madeUp();
      let rule: Rule | undefined;
      try {
        rule = await addRule(request, s.first, 'blocked_word', word);
        const tag = tagOf();
        const name = `Tasse ${word} ${tag}`;
        const p = await createProduct(request, s.shop, { name });
        const item = await itemOf(request, s.first, s.shop, p.id, (x) => x.status === 'rejected');
        const admin = await modPage(browser, s.first);
        const row = await seeQueueRow(admin, { tab: 'rejected', q: tag, sheet: item.id }, name);
        const panel = await text(admin, 'mod-panel', 600);
        const label = /(\S+\s*:)\s*Mot interdit/.exec(row)?.[1] ?? '(no label)';
        const page = oneLine(await admin.locator('main').first().innerText(), 4000);
        const others = ['pré-filtrage IA', 'SCORE IA', 'Score IA', 'Motif IA'].filter((x) => page.includes(x) || page.toUpperCase().includes(x.toUpperCase()));
        rec.seen(`row of the list: « ${row} »`);
        rec.seen(`label in front of the automatic reason: « ${label} »`);
        rec.seen(`side panel: « ${panel} »`);
        rec.note(`Other texts of the same screen that speak of an AI although the check is made with word lists: ${others.map((x) => `« ${x} »`).join(', ')}.`);
        await rec.shot(admin, 'rejected-tab');
        expect(row).toContain(`Mot interdit (${word})`);
        expect(row, 'no « IA : » label in front of the automatic reason').not.toMatch(/\bIA\s*:/);
      } finally {
        await dropRule(request, s.first, rule);
      }
    },
  );

  /* =====================================================================================================================
   * F. Open question — what is refused today, and by what
   * ===================================================================================================================== */
  wfCase(
    {
      id: 'MOD-033', area: 'moderation', kind: 'question', point: 'section 4 « AI moderation » (PV-01 D1, PV-03 D16)', title: 'What is refused today, and by what: one product per kind of platform rule',
      factors: { rules: 'blocked word · protected brand · forbidden category · sensitive category · price reference · no rule (clean product)', trust: 'standard', look: 'decision, reason read by the merchant and by the platform, part taken by an AI model' },
      steps: ['Platform: add one invented entry to each of the five lists of « Mots & catégories interdits »', 'Merchant: create one product per list, plus a clean one', 'Record for each: the decision, the sentence the merchant reads, the alert the platform reads', 'Platform: open « À vérifier » and « Rejetés » for these products, and the sheet « Mots & catégories interdits »', 'Platform: remove the five entries'],
      expected: 'No rule asserted (open question for the direction): the case records what happens today for each kind of rule, the lists delivered with the platform, and what the code says about the part of an AI model.',
      spec: 'docs/audit/2026-12-20-workflow-test/00-known-points.md section 4 (« AI moderation ») · code read: apps/api/src/modules/catalog/moderation-prescreen.service.ts, moderation-hook.service.ts, packages/db/seeds/ops-safety.ts',
    },
    async ({ browser, request, rec }) => {
      const rules: Rule[] = [];
      try {
        const w = { word: madeUp(), brand: madeUp(), category: madeUp(), sensitive: madeUp(), price: madeUp() };
        rules.push(await addRule(request, s.first, 'blocked_word', w.word));
        rules.push(await addRule(request, s.first, 'protected_brand', w.brand));
        rules.push(await addRule(request, s.first, 'prohibited_category', w.category));
        rules.push(await addRule(request, s.first, 'sensitive_category', w.sensitive));
        rules.push(await addRule(request, s.first, 'price_reference', w.price, { referencePrice: 10_000 }));
        const tag = tagOf();
        const sensitiveCategory = (await asShop<{ id: string }>(request, s.shop, 'POST', '/categories', { name: `Rayon ${w.sensitive}` })).data;
        const kinds: [string, Record<string, unknown>][] = [
          ['blocked word (whole word in the name)', { name: `Bol ${w.word} ${tag}` }],
          ['protected brand (in the name)', { name: `Bol ${w.brand} ${tag}` }],
          ['forbidden category (word in the name)', { name: `Bol ${w.category} ${tag}` }],
          ['sensitive category (product placed in it)', { name: `Bol sensible ${tag}`, categoryId: sensitiveCategory?.id }],
          ['price reference 10 000 DA (product at 3 000 DA)', { name: `Bol ${w.price} ${tag}`, price: 3000 }],
          ['no rule (clean product)', { name: `Bol simple ${tag}` }],
        ];
        const policy = await manualReviewOn(request, s.first);
        for (const [kind, data] of kinds) {
          const p = await createProduct(request, s.shop, data).catch((e: Error) => e);
          if (p instanceof Error) {
            rec.seen(`${kind}: product not created — ${p.message.slice(0, 200)}`);
            continue;
          }
          const item = await itemOf(request, s.first, s.shop, p.id).catch(() => null);
          if (!item) {
            rec.seen(`${kind}: no moderation request found`);
            continue;
          }
          const detail = await itemDetail(request, s.first, item.id).catch(() => null);
          const merchant = await moderationOf(request, s.shop, p.id).catch(() => null);
          const decision = item.status === 'rejected' ? `REFUSED AT ONCE by the platform (${item.reviewer ? 'moderator' : 'no moderator'}, reason « ${item.decision} »)` : item.status === 'pending' ? 'WAITS for a moderator' : item.status === 'auto_approved' ? 'APPROVED automatically' : item.status;
          rec.seen(`${kind} → ${decision}; score ${item.aiScore ?? '—'}; platform alerts [${flagsText(item)}]; sensitive category = ${String(detail?.snapshot.sensitive ?? '—')}; merchant reads: status ${merchant?.status ?? '—'}${merchant?.item?.merchantMessage ? `, « ${merchant.item.merchantMessage} »` : ', no sentence'}`);
        }
        const admin = await modPage(browser, s.first);
        await openQueue(admin, { q: tag });
        await expect(admin.getByTestId('mod-list').or(admin.getByText(/Aucun résultat|Rien à vérifier/).first()).first()).toBeVisible({ timeout: 45_000 });
        rec.seen(`platform « À vérifier » rows: ${(await admin.getByTestId('mod-row').allInnerTexts()).map((x) => `« ${oneLine(x)} »`).join(' | ') || 'none'}`);
        await rec.shot(admin, 'platform-waiting');
        await openQueue(admin, { tab: 'rejected', q: tag });
        await expect(admin.getByTestId('mod-list').or(admin.getByText(/Aucun résultat|Aucun produit rejeté/).first()).first()).toBeVisible({ timeout: 45_000 });
        rec.seen(`platform « Rejetés » rows: ${(await admin.getByTestId('mod-row').allInnerTexts()).map((x) => `« ${oneLine(x)} »`).join(' | ') || 'none'}`);
        await rec.shot(admin, 'platform-rejected');
        // the lists delivered with the platform
        const all = (await asMod<{ key: string; kind: string; value: string; isActive: boolean }[]>(request, s.first, 'GET', '/admin/moderation/rules')).data ?? [];
        const delivered = all.filter((x) => !x.key.startsWith('wfmod.'));
        const words = (await asMod<{ words: { word: string }[] }>(request, s.first, 'GET', '/admin/blocked-words')).data?.words ?? [];
        rec.seen(`lists on this platform today, outside this test — protected brands: ${delivered.filter((x) => x.kind === 'protected_brand').map((x) => x.value).join(', ') || 'none'}; blocked words: ${words.map((x) => x.word).join(', ') || 'none'}; forbidden categories: ${delivered.filter((x) => x.kind === 'prohibited_category').map((x) => x.value).join(', ') || 'none'}; price references: ${delivered.filter((x) => x.kind === 'price_reference').length}; sensitive categories: built-in keywords (électronique, téléphone, santé, complément, enfant, bébé, jouet, cosmétique, maquillage, parfum… and their Arabic / English forms)`);
        rec.seen('seed file packages/db/seeds/ops-safety.ts: brands Louis Vuitton, Gucci, Chanel, Rolex, Dior, Hermès, Prada, Versace; blocked words arnaque, escroquerie, virement d’avance, نصب, احتيال; it seeds no forbidden category and no price reference');
        rec.seen(`platform setting « Valider manuellement tous les produits »: ${policy ? 'ON (default when never set) — every NEW product waits for a moderator, whatever the shop’s trust level and the score' : 'OFF'}. For an automatic approval the code needs ALL of: this setting switched OFF by a super admin (Paramètres plateforme › Validation des produits), score ≥ 0,9 (a product with no listed word scores 0,95 without photo), shop trust « standard » or « de confiance », category not sensitive, no word of the lists.`);
        rec.seen('code read (moderation-prescreen.service.ts): the check is a local, fixed calculation — the platform lists (blocked words, forbidden categories, protected brands, price references), two built-in word lists (counterfeit wording: copie, réplique, AAA…; health claims: guérit, miracle…), the number of photos and the warranty word for electronics. NO AI model is called and no credit is used. Only a whole-word hit of « Mots interdits » or « Catégories interdites » refuses; every other alert only lowers the score and leaves the product to a moderator. The alert « Logo sur l’image » can never appear: nothing in the code fills the image flag it reads. The only AI text it may read is the photo caption written for the catalogue, searched for the same listed words.');
        await admin.goto('/fr/admin/moderation?panel=rules');
        await expect(admin.getByTestId('mod-rules')).toBeVisible({ timeout: 45_000 });
        await rec.shot(admin, 'platform-lists');
      } finally {
        for (const r of rules) await dropRule(request, s.first, r);
      }
    },
  );

  wfCase(
    {
      id: 'MOD-034', area: 'moderation', kind: 'question', title: 'Manual order with a product that waits for validation or was refused: what happens today',
      factors: { product: 'A waiting for validation · B refused by a moderator', path: 'product search of the order form, then a manual order of 1 unit', look: 'is the product offered, is the order accepted' },
      steps: ['Merchant: create product A (it waits) and product B (a moderator refuses it)', 'Merchant: open « Nouvelle commande » and search each product', 'Merchant: create a manual order of 1 unit of each'],
      expected: 'No rule asserted: the specs say a waiting or refused product is hidden from the AI and from the customers and that « counter sales and stock operations » stay allowed; they do not say whether it may be put in a manual order. The case records what the order form does today.',
      spec: 'docs/specs/04-business-rules.md §12 (Visibility while pending — silent on the manual order form) · 10 FL-16 step 6',
    },
    async ({ browser, request, rec }) => {
      const tag = tagOf();
      const a = await createProduct(request, s.shop, { name: `Carnet ligné ${tag}` });
      const b = await createProduct(request, s.shop, { name: `Carnet quadrillé ${tag}` });
      const itemB = await itemOf(request, s.first, s.shop, b.id, (x) => x.status === 'pending');
      await reject(request, s.first, itemB.id, 'other', 'Fiche incomplète.');
      const formA = await inOrderForm(request, s.shop, tag, a.id).catch(() => null);
      const formB = await inOrderForm(request, s.shop, tag, b.id).catch(() => null);
      const page = await shopPage(browser);
      await page.goto('/fr/orders/new');
      const search = page.locator('#product-search');
      await expect(search).toBeVisible({ timeout: 60_000 });
      await search.fill(tag);
      await page.waitForTimeout(2500);
      const shown = (await page.getByTestId('product-results').count()) ? oneLine(await page.getByTestId('product-results').innerText()) : 'no result list';
      rec.seen(`order form, search « ${tag} »: ${shown}`);
      rec.seen(`same search by the API of the form: A (waiting) ${formA ? 'offered' : 'not offered'}, B (refused) ${formB ? 'offered' : 'not offered'}`);
      await rec.shot(page, 'order-form-search');
      const orderA = await orderOne(request, s.shop, a.id);
      const orderB = await orderOne(request, s.shop, b.id);
      rec.seen(`manual order of A (waiting): ${orderA.status} ${orderA.data?.number ?? `${orderA.error?.code} « ${orderA.error?.message} »`}; of B (refused): ${orderB.status} ${orderB.data?.number ?? `${orderB.error?.code} « ${orderB.error?.message} »`}`);
    },
  );

  /* =====================================================================================================================
   * G. Trust level moved by the refusals
   * ===================================================================================================================== */
  wfCase(
    {
      id: 'MOD-035', area: 'moderation', kind: 'workflow', title: 'Third refusal for counterfeit in 90 days: the shop goes under watch by itself',
      factors: { trust: 'standard → watch (automatic)', content: 'clean products', decision: 'reject — Contrefaçon / marque protégée, until the shop has 3 in 90 days', follows: 'shop trust level on the platform queue, merchant summary' },
      steps: ['Platform: put the shop at « STANDARD » and count its refusals for counterfeit', 'Merchant: create clean products; a moderator refuses them for counterfeit until the shop has 3', 'Read the trust level before and after the third refusal', 'Merchant: create one more product; platform: read its row in « À vérifier »', 'Platform: put the shop back to « STANDARD » (manual, with a reason)'],
      expected: 'Up to 2 refusals for counterfeit the shop stays « STANDARD ». At the third within 90 days it becomes « SURVEILLANCE » automatically; the next product of the shop is listed in « À vérifier » with « CONFIANCE : SURVEILLANCE ». Putting it back to « STANDARD » is a manual action of the platform.',
      spec: 'docs/specs/04-business-rules.md §12 (Trust levels: any → watch automatically at 3 counterfeit rejections in 90 d; watch → standard manual only) · 13 AT-MOD-07',
    },
    async ({ browser, request, rec }) => {
      await setTrust(request, s.first, s.shop.workspaceId!, 'standard');
      try {
        const counterfeit = async () => (await itemsOf(request, s.first, s.shop.workspaceId!)).filter((x) => x.decision === 'counterfeit' && ['rejected', 'appealed', 'appeal_rejected'].includes(x.status)).length;
        const start = await counterfeit();
        const levels: string[] = [];
        rec.seen(`refusals for counterfeit already in the shop: ${start} (the list read here holds the 100 newest requests)`);
        let n = start;
        while (n < 3) {
          const p = await createProduct(request, s.shop, { name: `Ceinture cuir ${tagOf()}` });
          const item = await itemOf(request, s.first, s.shop, p.id, (x) => x.status === 'pending');
          await must(reject(request, s.first, item.id, 'counterfeit', 'Marque protégée utilisée sans autorisation.'), 'refusal for counterfeit');
          n += 1;
          const level = (await summaryOf(request, s.shop)).trustLevel;
          levels.push(`${n} → ${level}`);
        }
        rec.seen(`trust level after each refusal for counterfeit: ${levels.join('; ') || '(none needed)'}`);
        const tag = tagOf();
        const name = `Ceinture tressée ${tag}`;
        const next = await createProduct(request, s.shop, { name });
        const item = await itemOf(request, s.first, s.shop, next.id);
        const admin = await modPage(browser, s.first);
        const queue = await seeQueueRow(admin, { q: tag }, name);
        rec.seen(`next product: ${itemText(item)}; platform « À vérifier » row: ${queue}`);
        await rec.shot(admin, 'platform-queue');
        // does the manual return to « STANDARD » hold? one refusal for another reason afterwards
        const watched = (await summaryOf(request, s.shop)).trustLevel;
        await setTrust(request, s.first, s.shop.workspaceId!, 'standard');
        const manual = (await summaryOf(request, s.shop)).trustLevel;
        await must(reject(request, s.first, item.id, 'other', 'Fiche à compléter.'), 'refusal for another reason');
        const later = (await summaryOf(request, s.shop)).trustLevel;
        rec.seen(`platform puts the shop back by hand: ${watched} → ${manual}; then one refusal with the reason « Autre »: trust level = ${later}`);
        if (later === 'watch') rec.note('After the platform puts the shop back to « STANDARD » by hand, the next refusal of ANY reason sends it to « SURVEILLANCE » again, as long as its 3 refusals for counterfeit are less than 90 days old: the manual return does not hold.');
        if (start >= 3) rec.note('The shop already had 3 refusals for counterfeit before this case: only the state after the third could be read.');
        for (const l of levels.slice(0, -1)) expect(l, 'still standard before the third').toMatch(/→ standard$/);
        expect(watched, 'under watch after the third refusal for counterfeit').toBe('watch');
        expect(item.workspace.trustLevel).toBe('watch');
        expect(manual, 'the platform can put it back by hand').toBe('standard');
        expect(queue).toContain('CONFIANCE : SURVEILLANCE');
      } finally {
        await setTrust(request, s.first, s.shop.workspaceId!, 'standard');
      }
    },
  );
});
