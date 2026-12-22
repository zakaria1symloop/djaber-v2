// Workflow cases of the area « ai » (QA campaign 20/12/2026) — what a customer gets from the AI agent, on a fake Messenger
// page and in the test chat screen, and what is written in the shop.
//
// LIMIT, valid for every case of this file: the AI model of this PC is the FAKE keyword brain
// (`apps/api/src/modules/ai/provider/fake-ai.gateway.ts`). The sentences it writes are not those of the real model. These
// cases check what the SERVER does around the model: the product search and its stock labels, the product cards, the
// lists the server completes itself, the order lookup, the « Commandes non finalisées » rows, the order in which the
// messages leave, the waiting time. What needs the real model is marked `blocked`, never guessed.
import { randomUUID } from 'node:crypto';
import { test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import type { Account } from '../e2e/support/m1';
import { seedProduct, sku } from '../e2e/support/m2';
import { creditsOf, insightsOf, patchAgent, realGet, realPost } from '../e2e/support/m4-real';
import { uniquePhone } from '../e2e/support/m5-orders';
import { seedCourier, sendOrder as shipOrder } from '../e2e/support/m6';
import {
  aiShop, aiText, allCards, bigShop, db, describe, foundIn, foundText, namesWithPrice, newSender, openThread, openUnfinished, orderNow, placeOrder, playgroundAsk, png, productNow, rowText, runNote, runOf, say,
  squash, stats, stockIn, toolsOf, unfinished, type AiProduct, type AiShop, type Found, type Run, type Turn, type Unfinished,
} from './support/ai-chat';
import { expect, until, userPage, wfCase } from './support/kit';

const FAKE = 'AI model of this PC = the fake keyword brain: its own sentences are not those of the real model';
const SHOP =
  'Shop of the file (made once per run): 19 products created through the API in 7 categories, then EACH validated by a platform super admin through the real admin moderation route (on this PC a new product waits « En attente de validation » and the AI does not see it before that); one active agent « Vendeur QA » on the first fake Facebook page, answer delay 3 s';
const SPEC_AI = 'docs/specs/04-business-rules.md §5 ; docs/specs/03-functional-modules.md (MSG-07, AI-13, UX-080)';

type Asked = Turn & { conversationId: string; sender: string; run: Run | null; found: Found[] };

// no serial mode: every case makes its own customers (and its own orders) inside the shop of the run
test.describe('AI chat', () => {
  let shop: AiShop;
  let a: Account;
  test.beforeAll(async ({ request }) => {
    test.setTimeout(600_000);
    shop = await aiShop(request);
    a = shop.owner;
  });

  /** One customer message on the Messenger page of the agent, the answer, and what the AI did. */
  const ask = async (request: APIRequestContext, text: string | undefined, o: { sender?: string; channelId?: string; image?: boolean; expectOut?: number; quietMs?: number } = {}): Promise<Asked> => {
    const sender = o.sender ?? newSender();
    const t = await say(request, a, { channelId: o.channelId ?? shop.facebook.id, sender, text, image: o.image, expectOut: o.expectOut, quietMs: o.quietMs, timeoutMs: 75_000 });
    const run = await runOf(request, a, t);
    return { ...t, sender, run, found: foundIn(run?.toolCalls) };
  };
  const told = (x: Asked) => `${describe(x)} | tool: ${toolsOf(x.run)}${x.found.length ? ` → ${foundText(x.found)}` : ''} | run: ${x.run ? `${x.run.status}/${x.run.intent}` : 'none'}`;
  const rowsOf = async (request: APIRequestContext, conversationId: string, status: 'open' | 'closed' = 'open') => (await unfinished(request, a, status)).filter((r) => r.conversationId === conversationId);
  const rowsText = (rows: Unfinished[]) => (rows.length ? rows.map((r) => `[${r.status}] ${r.customer.name}: ${rowText(r)}`).join(' ; ') : 'no row');
  const label = (f: Found[], p: AiProduct) => f.find((x) => x.id === p.id)?.stock ?? 'NOT IN THE SEARCH RESULT';
  const hasCard = (x: Turn, p: AiProduct) => allCards(x).some((c) => c.productId === p.id);
  const login = (browser: Browser) => userPage(browser, a);
  const ms = (from: string, to: string) => new Date(to).getTime() - new Date(from).getTime();
  const offsets = (x: Turn) =>
    x.out
      .slice()
      .sort((m, n) => (m.sentAt < n.sentAt ? -1 : m.sentAt > n.sentAt ? 1 : m.id < n.id ? -1 : 1))
      .map((m) => `${m.type === 'product_cards' ? 'CARDS' : m.author === 'system' ? 'SYSTEM TEXT' : 'TEXT'} +${ms(x.customer.sentAt, m.sentAt)} ms`)
      .join(' → ');
  const firstOf = (x: Turn, kind: 'text' | 'cards' | 'system') => x.out.find((m) => (kind === 'cards' ? m.type === 'product_cards' : kind === 'system' ? m.author === 'system' : m.author === 'ai' && m.type === 'text'));

  /* ================================================================== the catalogue the AI may show */
  wfCase(
    {
      id: 'AIC-001', area: 'ai', kind: 'workflow', title: 'A product waiting for validation is not shown by the AI; a validated one is',
      factors: { channel: 'Messenger page', request: 'one product by its name', product: 'waiting for validation / validated', language: 'French' },
      steps: [SHOP, 'Create one more product « Écharpe … » through the API and do NOT validate it', 'A customer asks for it by its name, another asks for the validated « Robe satin »', 'Open the products screen'],
      expected: 'The product waiting for validation is not found by the AI (no price, no card); the validated product is answered with its card. The products screen shows the first one « En attente de validation ».',
      spec: 'docs/specs/03-functional-modules.md §12 (moderation: a product is visible to the AI once validated)',
    },
    async ({ browser, request, rec }) => {
      const name = `Écharpe zq${randomUUID().replace(/[^a-f]/g, '').slice(0, 5)}`;
      const waiting = await seedProduct(request, a, { name, price: 1700, stock: 8, sku: sku('QZ') });
      const [w, ok] = await Promise.all([ask(request, `vous avez ${name} ?`), ask(request, 'vous avez Robe satin ?')]);
      const state = async (id: string) => JSON.stringify(Object.fromEntries(Object.entries(await productNow(request, a, id)).filter(([k]) => /moder|review/i.test(k)))).slice(0, 300);
      rec.seen(`Set-up: ${shop.approved} moderation items validated by the super admin for the ${shop.all.length} products of the shop.`);
      rec.seen(`Not validated « ${name} » (${await state(waiting.id)}): ${told(w)}`);
      rec.seen(`Validated « Robe satin » (${await state(shop.robe.id)}): ${told(ok)}`);
      const page = await login(browser);
      await page.goto('/fr/products');
      await expect(page.getByText(name).first()).toBeVisible({ timeout: 45_000 });
      const pendingShown = await page.getByText('En attente de validation').first().isVisible().catch(() => false);
      rec.seen(`Products screen: « ${name} » listed, label « En attente de validation » visible = ${pendingShown}`);
      await rec.shot(page, 'products-list');
      expect(w.found.some((f) => f.id === waiting.id), 'the product waiting for validation is not in the search result of the AI').toBe(false);
      expect(allCards(w).some((c) => c.productId === waiting.id), 'no card of the product waiting for validation').toBe(false);
      expect(label(ok.found, shop.robe)).toBe('in stock');
      expect(hasCard(ok, shop.robe), 'card of the validated product').toBe(true);
      expect(pendingShown, 'label « En attente de validation » on the products screen').toBe(true);
    },
  );

  /* ================================================================== one product by its name × customer language */
  const BY_NAME: { id: string; language: string; text: string; product: 'robe' | 'abaya'; welcome: RegExp | null; welcomeIs: string }[] = [
    { id: 'AIC-002', language: 'French', text: "C'est combien la Robe satin ?", product: 'robe', welcome: /Bienvenue/, welcomeIs: 'French' },
    { id: 'AIC-003', language: 'Arabic', text: 'كم سعر عباية سوداء ؟', product: 'abaya', welcome: /[؀-ۿ]/, welcomeIs: 'Arabic' },
    { id: 'AIC-004', language: 'Darija, Arabic letters', text: 'بشحال عباية سوداء ؟ كاين ؟', product: 'abaya', welcome: /[؀-ۿ]/, welcomeIs: 'Arabic letters' },
    { id: 'AIC-005', language: 'Darija, Latin letters (arabizi)', text: 'chhal Robe satin ?', product: 'robe', welcome: null, welcomeIs: 'recorded only: no rule found in the specs for a customer who writes darija in Latin letters' },
  ];
  for (const c of BY_NAME)
    wfCase(
      {
        id: c.id, area: 'ai', kind: 'workflow', title: `Messenger, ${c.language}: the price of one product asked by its name`,
        factors: { channel: 'Messenger page', language: c.language, request: 'one product by its name', product: 'simple, in stock, validated', firstMessage: 'yes (welcome message expected)' },
        steps: [SHOP, `A new customer writes « ${c.text} » on the Messenger page`, 'Read what the AI did (tool) and every message sent, in the order sent', 'Open the conversation in the inbox'],
        expected: `The AI looks the product up in the catalogue and answers with its real price, then sends its product card (at most 5 cards). The welcome message is in the customer's language (${c.welcomeIs}). No « Commandes non finalisées » row for a product in stock without a phone number.`,
        spec: `${SPEC_AI} ; 13-acceptance-tests.md AT-AI-01, AT-MSG-09`,
      },
      async ({ browser, request, rec }) => {
        const p = shop[c.product];
        const x = await ask(request, c.text);
        const rows = await rowsOf(request, x.conversationId);
        const welcome = firstOf(x, 'system')?.text ?? '';
        rec.seen(told(x));
        rec.seen(`Times: ${offsets(x)}. Unfinished rows of this customer: ${rowsText(rows)}.`);
        rec.note(`${FAKE} — the language of the reply text is chosen by the fake; the welcome message, the search and the card are the server's.`);
        if (!c.welcome) rec.note(`Arabizi customer: the welcome message sent was « ${welcome} » (${/[؀-ۿ]/.test(welcome) ? 'Arabic letters' : 'Latin letters'}) while the customer writes in Latin letters.`);
        const page = await login(browser);
        const thread = await openThread(page, x.conversationId);
        rec.seen(`Inbox thread: ${thread.slice(0, 400)}`);
        await rec.shot(page, 'inbox-thread');
        expect(toolsOf(x.run)).toBe('search_products');
        expect(label(x.found, p), 'stock label given to the AI').toBe('in stock');
        expect(namesWithPrice(aiText(x), p.name, p.price), 'the reply gives the product with its real price').toBe(true);
        const card = allCards(x).find((k) => k.productId === p.id);
        expect(card, 'product card sent').toBeTruthy();
        expect(card!.price).toBe(p.price);
        expect(allCards(x).length).toBeLessThanOrEqual(5);
        if (c.welcome) expect(welcome, 'welcome message in the language of the customer').toMatch(c.welcome);
        expect(rows.length, 'no unfinished row').toBe(0);
        expect(squash(thread)).toContain(squash(p.name));
        await expect(page.getByTestId('messages').getByText(p.name).first()).toBeVisible();
      },
    );

  /* ================================================================== the list of products */
  wfCase(
    {
      id: 'AIC-006', area: 'ai', kind: 'workflow', title: 'Messenger: « what do you sell? » in French, Arabic and arabizi',
      factors: { channel: 'Messenger page', language: 'French / Arabic / arabizi', request: 'the list of products (general question)' },
      steps: [SHOP, 'Three new customers ask the general question: « quels produits vous avez ? », « واش عندكم من منتجات ؟ », « wach 3andkom comme produits ? »', 'Read the tool called, the reply, the insight written in the shop', 'Open one conversation in the inbox'],
      expected: 'The AI lists every product that can be ordered with its price; a product out of stock is never listed.',
      spec: 'docs/specs/03-functional-modules.md AI-13 / UX-080',
    },
    async ({ browser, request, rec }) => {
      const xs = await Promise.all(['quels produits vous avez ?', 'واش عندكم من منتجات ؟', 'wach 3andkom comme produits ?'].map((t) => ask(request, t)));
      for (const x of xs) rec.seen(told(x));
      const insights = (await insightsOf(request, a, '')).filter((i) => xs.some((x) => x.conversationId === i.conversationId));
      rec.seen(`Insights written for the agent: ${insights.map((i) => `${i.type} « ${i.customerMessage} »`).join(' ; ') || 'none'}`);
      const page = await login(browser);
      rec.seen(`Inbox thread: ${(await openThread(page, xs[0]!.conversationId)).slice(0, 300)}`);
      await rec.shot(page, 'inbox-thread');
      rec.blocked('needs the real AI model: the general question « what do you sell? » is answered by the model from the catalogue in its instructions. The fake brain searches the words of the question in the catalogue, finds nothing and says the product is unknown. The list the SERVER writes itself is checked in AIC-007 (question about a family of products).');
    },
  );

  wfCase(
    {
      id: 'AIC-007', area: 'ai', kind: 'workflow', title: 'Messenger: the list completed by the server names every product that can be ordered, with its price, and no product out of stock',
      factors: { channel: 'Messenger page', language: 'French', request: 'the list of products (question about a family: « Vous avez quoi comme chaussures ? »)', catalogue: '19 products: in stock, stock 0 sold beyond stock, stock 0 not sold beyond stock, variants, digital' },
      steps: [SHOP, 'A new customer writes « Vous avez quoi comme chaussures ? »', 'Read the reply: the family found by the search, then the rest of the catalogue the server adds (« On a aussi : … »)', 'Compare every product of the shop with the reply', 'Open the conversation in the inbox'],
      expected: 'Every product that can be ordered is named with its real price (a product with variants: « à partir de » its lowest price in stock); a product at stock 0 not sold beyond its stock is not named.',
      spec: 'docs/specs/03-functional-modules.md AI-13 / UX-080',
    },
    async ({ browser, request, rec }) => {
      const x = await ask(request, 'Vous avez quoi comme chaussures ?');
      const text = aiText(x);
      const now = await Promise.all(shop.all.map((p) => productNow(request, a, p.id)));
      const state = shop.all.map((p, i) => {
        const n = now[i]!;
        const left = n.stockDetail?.availableForAi ?? n.stock ?? 0;
        const orderable = p.stock === null || n.trackStock === false || n.sellOutOfStock === true || p.variants.length > 0 || left > 0;
        return { p, orderable, why: p.stock === null ? 'digital' : p.variants.length ? 'variants' : `left for the AI ${left}${n.sellOutOfStock ? ', sold beyond stock' : ''}` };
      });
      const missing = state.filter((s) => s.orderable && !namesWithPrice(text, s.p.name, s.p.price)).map((s) => `${s.p.name} (${s.why})`);
      const wrongly = state.filter((s) => !s.orderable && squash(text).includes(squash(s.p.name))).map((s) => `${s.p.name} (${s.why})`);
      rec.seen(told(x));
      rec.seen(`Catalogue now: ${state.map((s) => `${s.p.name} ${s.p.price} DA [${s.why}] ${s.orderable ? 'orderable' : 'NOT orderable'}`).join(' ; ')}`);
      rec.seen(`Orderable products missing from the reply (name + real price): ${missing.join(', ') || 'none'}. Not orderable but named: ${wrongly.join(', ') || 'none'}.`);
      rec.note(`${FAKE}. The first sentence (« Voici ce que nous avons : … ») is the fake's, written from the server's search result; the part « On a aussi : … » is added by the server.`);
      const page = await login(browser);
      const thread = await openThread(page, x.conversationId);
      await rec.shot(page, 'inbox-thread');
      expect(text, 'the server completed the list').toContain('On a aussi');
      expect(missing, 'orderable products missing from the list').toEqual([]);
      expect(wrongly, 'products out of stock named in the list').toEqual([]);
      expect(squash(thread)).toContain(squash('Basket blanche'));
    },
  );

  wfCase(
    {
      id: 'AIC-008', area: 'ai', kind: 'workflow', title: 'Messenger: a product with variants, one variant sold out',
      factors: { channel: 'Messenger page', language: 'French', request: 'a product with variants by its name', product: 'Gandoura kabyle: S 3 500 DA (4) · M 3 700 DA (6) · L 3 900 DA (0)' },
      steps: [SHOP, 'A new customer writes « vous avez Gandoura kabyle ? »', 'Read the search result given to the AI and the card sent', 'Open the conversation in the inbox'],
      expected: 'The card shows the variants in stock only (S · M) and the price range of those variants (3 500 – 3 700 DA): the sold-out variant L is neither listed nor counted in the price range.',
      spec: 'docs/specs/03-functional-modules.md MSG-07',
    },
    async ({ browser, request, rec }) => {
      const p = shop.gandoura;
      const x = await ask(request, 'vous avez Gandoura kabyle ?');
      const f = x.found.find((k) => k.id === p.id);
      const card = allCards(x).find((k) => k.productId === p.id);
      rec.seen(told(x));
      rec.seen(`Search result variants: ${(f?.variants ?? []).map((v) => `${v.name} = « ${v.stock} »`).join(', ') || 'none'}. Card: ${card ? `${card.price}–${card.priceMax ?? card.price} DA, variants « ${card.variants ?? ''} »` : 'NO CARD'}`);
      const page = await login(browser);
      const thread = await openThread(page, x.conversationId);
      rec.seen(`Inbox thread: ${thread.slice(0, 300)}`);
      await rec.shot(page, 'inbox-thread');
      expect(card, 'card of the product').toBeTruthy();
      expect(card!.price).toBe(3500);
      expect(card!.priceMax).toBe(3700);
      expect(card!.variants ?? '').toMatch(/S/);
      expect(card!.variants ?? '').toMatch(/M/);
      expect(card!.variants ?? '').not.toMatch(/L/);
      expect(f?.variants?.find((v) => v.name === 'L')?.stock).toBe('out of stock');
      await expect(page.getByTestId('messages').getByText('Gandoura kabyle').first()).toBeVisible();
    },
  );

  wfCase(
    {
      id: 'AIC-009', area: 'ai', kind: 'workflow', title: 'Messenger: a quantity above the stock (20 asked, 7 in stock)',
      factors: { channel: 'Messenger page', language: 'French', request: 'quantity above stock', product: 'Robe satin, 7 in stock, not sold beyond stock' },
      steps: [SHOP, 'A new customer writes « 20 Robe satin »', 'Read the tool, the reply and the « Commandes non finalisées » rows', 'Open the conversation in the inbox'],
      expected: "The AI says only 7 are left and proposes 7; a « Commandes non finalisées » row « Rupture de stock » keeps the product with « il n'en restait que 7 ».",
      spec: 'docs/specs/03-functional-modules.md ORD-13 ; 04-business-rules.md §5',
    },
    async ({ browser, request, rec }) => {
      const x = await ask(request, '20 Robe satin');
      const rows = await until(() => rowsOf(request, x.conversationId), (r) => r.length > 0, { timeoutMs: 6000 });
      rec.seen(told(x));
      rec.seen(`Unfinished rows of this customer: ${rowsText(rows)}`);
      const page = await login(browser);
      await openThread(page, x.conversationId);
      await rec.shot(page, 'inbox-thread');
      rec.blocked('needs the real AI model: the quantity asked reaches the server only through the answer of the model (its « basket »). The fake brain only searches the product (the search result says « in stock », without the quantity left), so neither the « only 7 left » sentence nor the row can be produced here.');
    },
  );

  /* ================================================================== row 94 — out of stock, photos, order of the messages */
  wfCase(
    {
      id: 'AIC-010', area: 'ai', kind: 'bug', point: 'row 94', title: 'Messenger: no product card / photo for a product that cannot be ordered (stock 0, not sold beyond stock)',
      factors: { channel: 'Messenger page', language: 'French', request: 'one product by its name', product: 'Sac cuir: stock 0, « vendre en rupture » OFF, 2 photos', comparedWith: 'Montre dorée (stock 0, option ON, 2 photos) and Robe satin (7 in stock, 2 photos)' },
      steps: [SHOP, 'Three new customers ask at the same time: « vous avez Sac cuir ? », « vous avez Montre dorée ? », « vous avez Robe satin ? »', 'Read for each one the stock label given to the AI and every message sent with its time', 'Open the conversation of the out-of-stock product in the inbox'],
      expected: 'Product at stock 0 not sold beyond its stock: the customer gets a text only — no product card and no photo of that product. The two products that can be ordered get their text, then their card with photo.',
      spec: 'known point 1.5 (row 94) ; docs/specs/03-functional-modules.md AI-13 (a product out of stock is never proposed)',
    },
    async ({ browser, request, rec }) => {
      const [off, on, inStock] = await Promise.all([ask(request, 'vous avez Sac cuir ?'), ask(request, 'vous avez Montre dorée ?'), ask(request, 'vous avez Robe satin ?')]);
      rec.seen(`STOCK 0, OPTION OFF — label given to the AI « ${label(off.found, shop.sac)} »: ${describe(off)} | times: ${offsets(off)}`);
      rec.seen(`STOCK 0, OPTION ON — label « ${label(on.found, shop.montre)} »: ${describe(on)} | times: ${offsets(on)}`);
      rec.seen(`IN STOCK — label « ${label(inStock.found, shop.robe)} »: ${describe(inStock)} | times: ${offsets(inStock)}`);
      const sacCard = allCards(off).find((k) => k.productId === shop.sac.id);
      rec.seen(`Card of the out-of-stock « Sac cuir » sent to the customer: ${sacCard ? `YES (${sacCard.price} DA, ${sacCard.imageUrl ? 'with its photo' : 'no photo'})` : 'no'}`);
      rec.note(`${FAKE}: the sentence « Voici ce que nous avons : Sac cuir — 5 200 DA … » is the fake's. The product card is sent by the server, which knows the product is « out of stock ». A photo gallery (several photos in one message) is only sent when the model asks for it: not reachable with the fake; the card carries the first photo.`);
      const page = await login(browser);
      const thread = await openThread(page, off.conversationId);
      rec.seen(`Inbox thread (out-of-stock product): ${thread.slice(0, 400)}`);
      await rec.shot(page, 'inbox-thread-out-of-stock');
      await expect(page.getByTestId('messages').getByText('vous avez Sac cuir ?').first()).toBeVisible();
      expect(label(off.found, shop.sac), 'the server tells the AI the product is out of stock').toBe('out of stock');
      expect(hasCard(on, shop.montre) && hasCard(inStock, shop.robe), 'the orderable products get their card').toBe(true);
      expect(sacCard, 'no product card (with photo) of a product that cannot be ordered').toBeUndefined();
    },
  );

  wfCase(
    {
      id: 'AIC-011', area: 'ai', kind: 'workflow', title: 'Messenger: a product at stock 0 sold beyond its stock is proposed like any other',
      factors: { channel: 'Messenger page', language: 'French', request: 'one product by its name', product: 'Montre dorée: stock 0, « vendre en rupture » ON, 2 photos' },
      steps: [SHOP, 'A new customer writes « vous avez Montre dorée ? »', 'Read the stock label given to the AI, the messages sent, the « Commandes non finalisées » rows', 'Open the conversation in the inbox'],
      expected: 'The product is sold when the customer asks for it: the AI gets it as orderable, the customer receives the price and the card with its photo; no « Rupture de stock » row is written.',
      spec: 'docs/specs/04-business-rules.md §5 (« a product at stock 0 sold beyond its stock is sold when the customer asks for it »)',
    },
    async ({ browser, request, rec }) => {
      const p = shop.montre;
      const x = await ask(request, 'vous avez Montre dorée ?');
      const rows = await until(() => rowsOf(request, x.conversationId), (r) => r.length > 0, { timeoutMs: 5000 });
      const card = allCards(x).find((k) => k.productId === p.id);
      rec.seen(told(x));
      rec.seen(`Card: ${card ? `${card.price} DA, ${card.imageUrl ? 'with photo' : 'no photo'}` : 'none'}. Unfinished rows: ${rowsText(rows)}`);
      const page = await login(browser);
      const thread = await openThread(page, x.conversationId);
      await rec.shot(page, 'inbox-thread');
      expect(label(x.found, p)).toBe('orderable');
      expect(card, 'card sent').toBeTruthy();
      expect(card!.price).toBe(p.price);
      expect(card!.imageUrl, 'card with the photo').toBeTruthy();
      expect(namesWithPrice(aiText(x), p.name, p.price)).toBe(true);
      expect(rows.length, 'no unfinished row').toBe(0);
      expect(squash(thread)).toContain(squash(p.name));
    },
  );

  wfCase(
    {
      id: 'AIC-012', area: 'ai', kind: 'bug', point: 'row 94', title: 'Messenger: the text arrives first, the product card (photo) after — 32 first answers',
      factors: { channel: 'Messenger page', language: 'French', request: 'one product by its name', product: 'Robe satin, in stock, 2 photos', sample: '32 new customers, 8 at a time' },
      steps: [SHOP, '32 new customers write « vous avez Robe satin ? » (four waves of 8 at the same time)', 'For each answer read the time each message left for Messenger (text, product card)', 'Open one conversation in the inbox'],
      expected: 'In every answer the text leaves before the product card with the photo.',
      spec: 'known point 1.5 (row 94) ; docs/specs/03-functional-modules.md MSG-07 (text first, then the cards)',
    },
    async ({ browser, request, rec }) => {
      const xs: Asked[] = [];
      for (let wave = 0; wave < 4; wave++) xs.push(...(await Promise.all(Array.from({ length: 8 }, () => ask(request, 'vous avez Robe satin ?')))));
      const rows = xs.map((x) => {
        const text = firstOf(x, 'text');
        const cards = firstOf(x, 'cards');
        const gap = text && cards ? ms(text.sentAt, cards.sentAt) : null;
        return { x, gap, bad: gap === null || gap < 0 };
      });
      const bad = rows.filter((r) => r.bad);
      rec.seen(`${rows.length} answers, time between the text and the card (ms, negative = card first): ${rows.map((r) => (r.gap === null ? 'no card' : String(r.gap))).join(', ')}`);
      rec.seen(`Card sent BEFORE the text: ${bad.length} of ${rows.length}. ${bad.slice(0, 4).map((r) => `Client ${r.x.sender}: ${offsets(r.x)}`).join(' | ')}`);
      rec.note('Each message of one answer (text, card, welcome) is sent by its own job, in parallel: the order is not fixed by the server, so the result changes from one run to the next. With the fake Messenger the send is immediate (a few ms apart); with the real Messenger the gap depends on each call.');
      const page = await login(browser);
      await openThread(page, (bad[0] ?? rows[0]!).x.conversationId);
      await rec.shot(page, 'inbox-thread');
      await expect(page.getByTestId('messages').getByText('Robe satin').first()).toBeVisible();
      expect(rows.every((r) => r.gap !== null), 'every answer has its text and its card').toBe(true);
      expect(bad.length, 'answers where the card left before the text').toBe(0);
    },
  );

  wfCase(
    {
      id: 'AIC-013', area: 'ai', kind: 'workflow', title: 'Messenger: the welcome message arrives before the first reply — 12 first messages',
      factors: { channel: 'Messenger page', language: 'French', request: 'greeting « bonjour »', firstMessage: 'yes', sample: '12 new customers, 6 at a time' },
      steps: [SHOP, '12 new customers write « bonjour » (two waves of 6 at the same time)', 'For each one read the time the welcome message and the first AI reply left for Messenger', 'Open one conversation in the inbox'],
      expected: 'The welcome message is sent as a message of its own immediately BEFORE the first AI reply, for every new customer.',
      spec: 'docs/specs/04-business-rules.md §5 (welcome message)',
    },
    async ({ browser, request, rec }) => {
      const xs: Asked[] = [];
      for (let wave = 0; wave < 2; wave++) xs.push(...(await Promise.all(Array.from({ length: 6 }, () => ask(request, 'bonjour', { expectOut: 2 })))));
      const rows = xs.map((x) => {
        const welcome = firstOf(x, 'system');
        const text = firstOf(x, 'text');
        const gap = welcome && text ? ms(welcome.sentAt, text.sentAt) : null;
        return { x, gap, bad: gap === null || gap < 0 };
      });
      const bad = rows.filter((r) => r.bad);
      rec.seen(`First answer: ${describe(xs[0]!)}`);
      rec.seen(`12 first answers, time between the welcome message and the reply (ms, negative = reply first): ${rows.map((r) => (r.gap === null ? 'missing' : String(r.gap))).join(', ')}`);
      rec.seen(`Reply sent BEFORE the welcome message: ${bad.length} of ${rows.length}. ${bad.slice(0, 4).map((r) => `Client ${r.x.sender}: ${offsets(r.x)}`).join(' | ')}`);
      rec.note('Same cause as AIC-012: the welcome message and the reply are two parallel send jobs. The inbox shows the messages in the order they were sent, so the shop sees the same inversion as the customer.');
      const page = await login(browser);
      const thread = await openThread(page, (bad[0] ?? rows[0]!).x.conversationId);
      rec.seen(`Inbox thread: ${thread.slice(0, 300)}`);
      await rec.shot(page, 'inbox-thread');
      await expect(page.getByTestId('messages').getByText(/Bienvenue chez/).first()).toBeVisible();
      expect(rows.every((r) => r.gap !== null), 'every new customer got the welcome message and a reply').toBe(true);
      expect(bad.length, 'new customers who got the reply before the welcome message').toBe(0);
    },
  );

  wfCase(
    {
      id: 'AIC-014', area: 'ai', kind: 'workflow', title: 'Messenger: product out of stock — is another product offered instead?',
      factors: { channel: 'Messenger page', language: 'French', request: 'one product by its name', product: 'Sac cuir: stock 0, « vendre en rupture » OFF; same family in stock: Pochette soirée' },
      steps: [SHOP, 'A new customer writes « vous avez Sac cuir ? »', 'Read what the server gives the AI (search result) and what the customer receives', 'Open the conversation in the inbox'],
      expected: 'The AI says the product is out of stock and proposes a product of the same family that is in stock (Pochette soirée), without proposing the out-of-stock one.',
      spec: 'docs/specs/03-functional-modules.md AI-13 / AI-14',
    },
    async ({ browser, request, rec }) => {
      const x = await ask(request, 'vous avez Sac cuir ?');
      rec.seen(told(x));
      rec.seen(`What the server hands to the AI for the answer: Sac cuir = « ${label(x.found, shop.sac)} », Pochette soirée (same family) = « ${label(x.found, shop.pochette)} ».`);
      const page = await login(browser);
      rec.seen(`Inbox thread: ${(await openThread(page, x.conversationId)).slice(0, 300)}`);
      await rec.shot(page, 'inbox-thread');
      rec.blocked('needs the real AI model: saying « out of stock » and choosing the alternative to propose is the judgement of the model. Server side, the search result does hand over the out-of-stock label and the in-stock product of the same family (recorded above); the card of the out-of-stock product that is sent anyway is the defect of AIC-010.');
    },
  );

  wfCase(
    {
      id: 'AIC-015', area: 'ai', kind: 'workflow', title: 'Messenger: a customer asks for a product out of stock → row « Rupture de stock » in « Commandes non finalisées »',
      factors: { channel: 'Messenger page', language: 'French', request: 'one product by its name', product: 'Sac cuir: stock 0, « vendre en rupture » OFF', phone: 'not given' },
      steps: [SHOP, 'A new customer writes « vous avez Sac cuir ? »', 'Read the « Commandes non finalisées » rows (API)', 'Open the screen « Commandes non finalisées »'],
      expected: 'One row for this customer: reason « Rupture de stock », product « Sac cuir » marked out of stock when asked, « Pas de numéro ».',
      spec: 'docs/specs/03-functional-modules.md ORD-13 ; 13-acceptance-tests.md AT-ORD-32',
    },
    async ({ browser, request, rec }) => {
      const x = await ask(request, 'vous avez Sac cuir ?');
      const rows = await until(() => rowsOf(request, x.conversationId), (r) => r.length > 0, { timeoutMs: 15_000 });
      rec.seen(told(x));
      rec.seen(`Rows of Client ${x.sender}: ${rowsText(rows)}`);
      const page = await login(browser);
      const shown = await openUnfinished(page, rows[0]?.id ?? null);
      rec.seen(`Screen row: ${shown || 'NOT LISTED'}`);
      await rec.shot(page, 'unfinished-orders');
      expect(rows.length).toBe(1);
      expect(rows[0]!.reason).toBe('out_of_stock');
      expect(rows[0]!.items.map((i) => `${i.name}:${i.missing}`)).toEqual(['Sac cuir:true']);
      expect(rows[0]!.customer.phone).toBeNull();
      expect(shown.toLowerCase()).toContain('rupture de stock');
      expect(shown).toContain('Sac cuir');
      expect(shown).toContain("en rupture quand il l'a demandé");
      expect(shown).toContain('Pas de numéro');
    },
  );

  /* ================================================================== « où est ma commande » */
  type Lookup = { orders?: { number: string; status: string; deliveryStatus: string; orderedAt?: string; items?: { name: string; quantity: number }[] }[] };
  const lookupOf = (x: Asked) => ((x.run?.toolCalls.find((c) => c.name === 'lookup_order')?.result ?? {}) as Lookup).orders ?? [];
  const lookupText = (x: Asked) => lookupOf(x).map((o) => `${o.number} ordered « ${o.orderedAt ?? '?'} », ${o.status}/${o.deliveryStatus}, items [${(o.items ?? []).map((i) => `${i.name}×${i.quantity}`).join(', ')}]`).join(' ; ') || 'no order';
  /** A new customer says hello, then the shop creates `products.length` orders for that conversation. */
  const customerWithOrders = async (request: APIRequestContext, products: AiProduct[], status: 'new' | 'confirmed' = 'new') => {
    const hello = await ask(request, 'bonjour', { expectOut: 2 });
    const phone = uniquePhone();
    const orders = [];
    for (const p of products) orders.push(await placeOrder(request, a, { productId: p.id, phone, conversationId: hello.conversationId, status }));
    return { hello, phone, orders };
  };

  wfCase(
    {
      id: 'AIC-016', area: 'ai', kind: 'question', point: 'row 100', title: '« Où est ma commande » with no order — French and Arabic',
      factors: { channel: 'Messenger page', language: 'French / Arabic', request: '« où est ma commande »', openOrders: '0' },
      steps: [SHOP, 'Two new customers without any order write « où est ma commande ? » and « وين راهي الطلبية تاعي ؟ »', 'Read the tool called and the reply', 'Open the conversation in the inbox'],
      expected: 'Recorded only (what is answered today). Spec: the AI finds no order for this customer and asks for the phone number of the order.',
      spec: 'docs/specs/03-functional-modules.md AI-13 (order tracking)',
    },
    async ({ browser, request, rec }) => {
      const xs = await Promise.all([ask(request, 'où est ma commande ?'), ask(request, 'وين راهي الطلبية تاعي ؟')]);
      for (const x of xs) rec.seen(`${told(x)} | orders found: ${lookupText(x)}`);
      rec.note(`${FAKE}: the sentence « Je ne trouve aucune commande … » is the fake's; the lookup (no order for this customer) is the server's.`);
      const page = await login(browser);
      rec.seen(`Inbox thread: ${(await openThread(page, xs[0]!.conversationId)).slice(0, 300)}`);
      await rec.shot(page, 'inbox-thread');
      await expect(page.getByTestId('messages').getByText('où est ma commande ?').first()).toBeVisible();
    },
  );

  wfCase(
    {
      id: 'AIC-017', area: 'ai', kind: 'question', point: 'row 100', title: '« Où est ma commande » with exactly one open order: what the AI is given and what is answered',
      factors: { channel: 'Messenger page', language: 'French', request: '« où est ma commande »', openOrders: '1 (new, not sent, 1 Ceinture tressée)' },
      steps: [SHOP, 'A new customer says « bonjour »', 'The shop creates one order for this conversation (1 Ceinture tressée)', 'The customer writes « où est ma commande ? »', 'Read the order the server gives the AI (number, date, products) and the reply', 'Open the conversation in the inbox'],
      expected: 'Recorded only. Known point: the product names of a single-order reply should match the order.',
      spec: 'known point 1.7 (row 100) ; docs/specs/03-functional-modules.md AI-13',
    },
    async ({ browser, request, rec }) => {
      const c = await customerWithOrders(request, [shop.ceinture]);
      const x = await ask(request, 'où est ma commande ?', { sender: c.hello.sender });
      const o = await orderNow(request, a, c.orders[0]!.id);
      const given = lookupOf(x)[0];
      rec.seen(`Order in the shop: ${o.number}, ordered ${o.orderedAt}, ${o.status}/${o.deliveryStatus}.`);
      rec.seen(`Given to the AI: ${lookupText(x)}`);
      rec.seen(`Reply: ${describe(x)}`);
      rec.seen(`Product names given to the AI = those of the order: ${JSON.stringify((given?.items ?? []).map((i) => i.name)) === JSON.stringify(['Ceinture tressée'])}. Date given to the AI: « ${given?.orderedAt ?? '?'} » (with the year).`);
      rec.note(`${FAKE}: its reply names the order number and the raw status only (« ${aiText(x)} »); how the real model words the date and the product names cannot be seen here.`);
      const page = await login(browser);
      const thread = await openThread(page, x.conversationId);
      rec.seen(`Inbox thread: ${thread.slice(0, 400)}`);
      if (/créée par l.IA/i.test(thread)) rec.note(`Second point seen: the inbox thread says « Commande ${o.number} créée par l'IA » for an order the shop created by hand for this conversation (source of the order: ${JSON.stringify((o.source as { source?: string } | undefined)?.source ?? o.source)}).`);
      await rec.shot(page, 'inbox-thread');
      await expect(page.getByTestId('messages').getByText(o.number).first()).toBeVisible();
    },
  );

  wfCase(
    {
      id: 'AIC-018', area: 'ai', kind: 'bug', point: 'row 100', title: '« Où est ma commande » with two open orders: each order listed with its date INCLUDING the year',
      factors: { channel: 'Messenger page', language: 'French', request: '« où est ma commande »', openOrders: '2 (new, not sent)' },
      steps: [SHOP, 'A new customer says « bonjour »', 'The shop creates two orders for this conversation (1 Ceinture tressée, 1 Foulard soie)', 'The customer writes « où est ma commande ? »', 'Read the orders the server gives the AI and the reply sent', 'Open the conversation in the inbox'],
      expected: 'The reply lists the two orders, each with its date written with the year (dd/mm/yyyy) and its state.',
      spec: 'known point 1.7 (row 100)',
    },
    async ({ browser, request, rec }) => {
      const c = await customerWithOrders(request, [shop.ceinture, shop.foulard]);
      const x = await ask(request, 'où est ma commande ?', { sender: c.hello.sender });
      const text = aiText(x);
      rec.seen(`Given to the AI: ${lookupText(x)}`);
      rec.seen(`Reply: ${describe(x)}`);
      const page = await login(browser);
      rec.seen(`Inbox thread: ${(await openThread(page, x.conversationId)).slice(0, 400)}`);
      await rec.shot(page, 'inbox-thread');
      await expect(page.getByTestId('messages').getByText(c.orders[0]!.number).first()).toBeVisible();
      expect(lookupOf(x).length, 'the two open orders are given to the AI').toBe(2);
      if (!/Voici vos commandes en cours/.test(text)) {
        rec.note('Read in the server code (`ai/reply-fixes.ts`, the sentence « Voici vos commandes en cours : • CMD-x (dd/mm) : état »): the date is written day/month only, on purpose. The dates given to the AI by the lookup do carry the year.');
        rec.blocked('needs the real AI model: the server writes its own list of the open orders (the sentence with the dates) only when the reply of the model does not already name every open order. The fake brain names them all (« Vos commandes : CMD-x (new), CMD-y (new). », no date at all), so the server sentence with the dd/mm dates is never sent here.');
        return;
      }
      const dated = c.orders.filter((o) => new RegExp(`${o.number}\\s*\\(\\d{2}/\\d{2}/\\d{4}\\)`).test(text));
      expect(dated.length, 'orders listed with a date that includes the year').toBe(2);
    },
  );

  /* ================================================================== cancel an order */
  wfCase(
    {
      id: 'AIC-019', area: 'ai', kind: 'workflow', title: 'Cancel asked by a customer who has no order → handed to the team',
      factors: { channel: 'Messenger page', language: 'French', request: 'cancel an order', openOrders: '0' },
      steps: [SHOP, 'A new customer without any order writes « je veux annuler ma commande »', 'Read the tool result, the messages sent, the insight written; then the customer writes again', 'Open the conversation in the inbox'],
      expected: 'Nothing can be cancelled: the conversation is handed to the team (transfer message sent to the customer, the AI stops answering on this conversation, a transfer insight is written).',
      spec: 'docs/specs/04-business-rules.md §5 (AI cancel: only this client\'s new/confirmed/preparing orders not yet sent; else handoff)',
    },
    async ({ browser, request, rec }) => {
      const x = await ask(request, 'je veux annuler ma commande', { expectOut: 2 });
      const result = JSON.stringify(x.run?.toolCalls.find((c) => c.name === 'cancel_order')?.result ?? null);
      const again = await ask(request, 'vous avez Robe satin ?', { sender: x.sender, expectOut: 0, quietMs: 7000 });
      const insights = (await insightsOf(request, a, '')).filter((i) => i.conversationId === x.conversationId);
      rec.seen(`${told(x)} | cancel tool result: ${result}`);
      rec.seen(`Next customer message « vous avez Robe satin ? »: ${again.out.length ? describe(again) : 'no answer from the AI after 7 s'}`);
      rec.seen(`Insights: ${insights.map((i) => `${i.type} « ${i.customerMessage} »`).join(' ; ') || 'none'}`);
      const page = await login(browser);
      const thread = await openThread(page, x.conversationId);
      rec.seen(`Inbox thread: ${thread.slice(0, 400)}`);
      await rec.shot(page, 'inbox-thread');
      expect(toolsOf(x.run)).toBe('cancel_order');
      expect(x.run?.status).toBe('handoff');
      expect(x.out.filter((m) => m.author === 'system').map((m) => m.text ?? '').join(' | '), 'transfer message sent to the customer').toContain('Je transmets à un membre de l\'équipe');
      expect(again.out.filter((m) => m.author === 'ai').length, 'the AI no longer answers on a conversation handed to the team').toBe(0);
      expect(insights.some((i) => i.type === 'handoff'), 'transfer insight').toBe(true);
      await expect(page.getByTestId('messages').getByText(/Je transmets à un membre de l.équipe/).first()).toBeVisible();
    },
  );

  wfCase(
    {
      id: 'AIC-020', area: 'ai', kind: 'workflow', title: 'Cancel asked with one open order: nothing is cancelled before the customer confirms',
      factors: { channel: 'Messenger page', language: 'French', request: 'cancel an order', openOrders: '1 (new, not sent)' },
      steps: [SHOP, 'A new customer says « bonjour »; the shop creates one order for this conversation', 'The customer writes « je veux annuler ma commande »', 'Read the tool result, the reply and the status of the order', 'The customer writes « oui annuler CMD-… »', 'Open the conversation in the inbox'],
      expected: 'After the first message the AI asks which order / to confirm and the order is still « Nouvelle ». After the customer confirms, the order is cancelled and its stock reservation released.',
      spec: 'docs/specs/04-business-rules.md §5 (AI cancel) ; 13-acceptance-tests.md AT-AI-16',
    },
    async ({ browser, request, rec }) => {
      const c = await customerWithOrders(request, [shop.ceinture]);
      const o = c.orders[0]!;
      const x = await ask(request, 'je veux annuler ma commande', { sender: c.hello.sender });
      const afterAsk = await orderNow(request, a, o.id);
      const result = JSON.stringify(x.run?.toolCalls.find((k) => k.name === 'cancel_order')?.result ?? null);
      rec.seen(`${told(x)} | cancel tool result: ${result} | order ${o.number} after the request: ${afterAsk.status}`);
      const y = await ask(request, `oui annuler ${o.number}`, { sender: c.hello.sender });
      const afterYes = await orderNow(request, a, o.id);
      rec.seen(`${told(y)} | cancel tool call: ${JSON.stringify(y.run?.toolCalls.map((k) => k.args))} | order ${o.number} after the « oui »: ${afterYes.status}`);
      const page = await login(browser);
      rec.seen(`Inbox thread: ${(await openThread(page, x.conversationId)).slice(0, 400)}`);
      await rec.shot(page, 'inbox-thread');
      await expect(page.getByTestId('messages').getByText('je veux annuler ma commande').first()).toBeVisible();
      expect(toolsOf(x.run)).toBe('cancel_order');
      expect(result, 'the server proposes the order as the one to cancel').toContain(o.number);
      expect(afterAsk.status, 'nothing cancelled before the confirmation').toBe('new');
      expect(aiText(x)).toContain(o.number);
      if (afterYes.status !== 'cancelled') rec.blocked(`needs the real AI model: the confirmed cancellation needs the model to call the cancel tool with the order number and « the customer confirmed ». The fake brain always calls it without the number and without the confirmation, so the order stays « ${afterYes.status} » and the second half of the expected result cannot be reached.`);
    },
  );

  wfCase(
    {
      id: 'AIC-021', area: 'ai', kind: 'workflow', title: 'Cancel asked for an order already handed to the courier → handed to the team, order untouched',
      factors: { channel: 'Messenger page', language: 'French', request: 'cancel an order', openOrders: '1 (confirmed then sent to the fake courier: « Expédiée »)' },
      steps: [SHOP, 'A new customer says « bonjour »; the shop creates one confirmed order for this conversation and sends it to the (fake) courier', 'The customer writes « je veux annuler ma commande »', 'Read the tool result, the messages, the order', 'Open the conversation in the inbox'],
      expected: 'The AI cannot cancel an order already sent: it hands the conversation to the team (transfer message) and the order keeps its status.',
      spec: 'docs/specs/04-business-rules.md §5 (AI cancel: only orders with delivery « not sent »; else handoff)',
    },
    async ({ browser, request, rec }) => {
      const c = await customerWithOrders(request, [shop.foulard], 'confirmed');
      const o = c.orders[0]!;
      const couriers = await realGet<{ id: string }[]>(request, a, '/delivery/couriers').catch(() => []);
      const courierId = couriers[0]?.id ?? (await seedCourier(request, a, {})).id;
      await shipOrder(request, a, o.id, courierId);
      const sent = await until(() => orderNow(request, a, o.id), (v) => v.deliveryStatus !== 'not_sent', { timeoutMs: 30_000 });
      const x = await ask(request, 'je veux annuler ma commande', { sender: c.hello.sender, expectOut: 2 });
      const after = await orderNow(request, a, o.id);
      const result = JSON.stringify(x.run?.toolCalls.find((k) => k.name === 'cancel_order')?.result ?? null);
      rec.seen(`Order ${o.number} before the request: ${sent.status}/${sent.deliveryStatus}.`);
      rec.seen(`${told(x)} | cancel tool result: ${result}`);
      rec.seen(`Order after: ${after.status}/${after.deliveryStatus}`);
      const page = await login(browser);
      rec.seen(`Inbox thread: ${(await openThread(page, x.conversationId)).slice(0, 400)}`);
      await rec.shot(page, 'inbox-thread');
      expect(sent.deliveryStatus, 'the order was sent to the courier').not.toBe('not_sent');
      expect(x.run?.status).toBe('handoff');
      expect(result).toContain('ORDER_NOT_CANCELLABLE');
      expect(after.status).toBe(sent.status);
      expect(x.out.filter((m) => m.author === 'system').map((m) => m.text ?? '').join(' | '), 'transfer message sent to the customer').toContain('Je transmets à un membre de l\'équipe');
      await expect(page.getByTestId('messages').getByText(/Je transmets à un membre de l.équipe/).first()).toBeVisible();
    },
  );

  /* ================================================================== a phone number alone, an image */
  wfCase(
    {
      id: 'AIC-022', area: 'ai', kind: 'workflow', title: 'Messenger: a phone number alone → row « Numéro laissé » in « Commandes non finalisées »',
      factors: { channel: 'Messenger page', language: 'none (digits only)', request: 'a phone number alone', openOrders: '0' },
      steps: [SHOP, 'A new customer writes only a phone number (05…)', 'Read the reply and the « Commandes non finalisées » rows', 'Open the screen « Commandes non finalisées »'],
      expected: 'The number is kept: one row for this customer with the reason « Numéro laissé », the phone number, no product.',
      spec: 'docs/specs/03-functional-modules.md ORD-13',
    },
    async ({ browser, request, rec }) => {
      const phone = uniquePhone();
      const x = await ask(request, phone);
      const rows = await until(() => rowsOf(request, x.conversationId), (r) => r.length > 0, { timeoutMs: 15_000 });
      rec.seen(told(x));
      rec.seen(`Rows of Client ${x.sender}: ${rowsText(rows)}`);
      rec.note(`${FAKE}: its reply to digits alone is « ${aiText(x)} » (it does not understand); the row is written by the server.`);
      const page = await login(browser);
      const shown = await openUnfinished(page, rows[0]?.id ?? null);
      rec.seen(`Screen row: ${shown || 'NOT LISTED'}`);
      await rec.shot(page, 'unfinished-orders');
      expect(rows.length).toBe(1);
      expect(rows[0]!.reason).toBe('contact');
      expect(rows[0]!.customer.phone).toBe(phone);
      expect(rows[0]!.items.length).toBe(0);
      expect(shown.toLowerCase()).toContain('numéro laissé');
      expect(squash(shown)).toContain(phone);
    },
  );

  wfCase(
    {
      id: 'AIC-023', area: 'ai', kind: 'workflow', title: 'Messenger: a photo the AI is not sure about → it asks which product, no price, no card',
      factors: { channel: 'Messenger page', language: 'none (image only)', request: 'image message', recognition: 'fake vision: not sure' },
      steps: [SHOP, 'A new customer sends a photo without text (fake Messenger image)', 'Read what the AI did and what was sent', 'Open the conversation in the inbox'],
      expected: 'When the product is not recognised with enough confidence, the AI asks the customer to confirm which product it is; it states no price and sends no product card.',
      spec: 'docs/specs/04-business-rules.md §5 (image: confidence under 0.7 ⇒ ask to confirm; a price is never stated for an unconfirmed match) ; 13-acceptance-tests.md AT-AI-07',
    },
    async ({ browser, request, rec }) => {
      const x = await ask(request, undefined, { image: true });
      rec.seen(told(x));
      rec.note(`${FAKE}: the « not sure » result of the photo and the sentence are the fake's (it answers in Arabic: « ${aiText(x)} »); that no card and no price leave is the server's.`);
      const page = await login(browser);
      rec.seen(`Inbox thread: ${(await openThread(page, x.conversationId)).slice(0, 300)}`);
      await rec.shot(page, 'inbox-thread');
      expect(firstOf(x, 'text'), 'the AI answered').toBeTruthy();
      expect(allCards(x).length, 'no product card').toBe(0);
      expect(aiText(x), 'no price').not.toMatch(/\d[\d\s  ]*\s*(DA|دج)/);
      await expect(page.locator('[data-testid=messages] [data-message=customer]').first()).toBeVisible();
    },
  );

  /* ================================================================== « Commandes non finalisées »: row 88 and question 4.3 */
  wfCase(
    {
      id: 'AIC-024', area: 'ai', kind: 'bug', point: 'row 88 · PV-01 R5', title: '« Commandes non finalisées »: a new request 8 days later must not keep the old out-of-stock product and its reason',
      factors: { channel: 'Messenger page', language: 'French / arabizi', firstRequest: 'Sac cuir (out of stock), 8 days ago', secondRequest: 'Robe satin (in stock) + phone number, today', sameCustomer: 'yes, same conversation' },
      steps: [SHOP, 'A new customer writes « vous avez Sac cuir ? » → a row « Rupture de stock » with Sac cuir', 'Make that first exchange 8 days old by changing its dates directly in the LOCAL test database (messages, conversation, row)', 'The same customer writes « chhal Robe satin ? 05… » (product in stock + phone number)', 'Read the rows of this customer (API) and open the screen « Commandes non finalisées »'],
      expected: 'The row of today shows only what the customer asks today, with today\'s reason: it does not list « Sac cuir » any more and is not « Rupture de stock » (Robe satin is in stock; the customer left a number).',
      spec: 'known point 1.3 (row 88, PV-01 R5): one row per request, with only its own products and its own reason',
    },
    async ({ browser, request, rec }) => {
      const first = await ask(request, 'vous avez Sac cuir ?');
      const before = await until(() => rowsOf(request, first.conversationId), (r) => r.length > 0, { timeoutMs: 15_000 });
      rec.seen(`Day 1 — ${describe(first)} ⇒ rows: ${rowsText(before)}`);
      await db(`UPDATE "Message" SET "sentAt" = "sentAt" - interval '8 days', "createdAt" = "createdAt" - interval '8 days' WHERE "conversationId" = $1::uuid`, [first.conversationId]);
      await db(`UPDATE "UnfinishedOrder" SET "createdAt" = "createdAt" - interval '8 days', "lastActivityAt" = "lastActivityAt" - interval '8 days' WHERE "conversationId" = $1::uuid`, [first.conversationId]);
      await db(`UPDATE "Conversation" SET "lastMessageAt" = "lastMessageAt" - interval '8 days', "lastCustomerMessageAt" = "lastCustomerMessageAt" - interval '8 days' WHERE "id" = $1::uuid`, [first.conversationId]);
      const phone = uniquePhone();
      const second = await ask(request, `chhal Robe satin ? ${phone}`, { sender: first.sender });
      const open = await until(() => rowsOf(request, first.conversationId), (r) => r.some((k) => k.customer.phone === phone), { timeoutMs: 15_000 });
      const closed = await rowsOf(request, first.conversationId, 'closed');
      rec.seen(`Day 9 — ${told(second)}`);
      rec.seen(`Rows of Client ${first.sender} after the second request — open: ${rowsText(open)} ; closed: ${rowsText(closed)}`);
      rec.note('The row can list a product in stock (« Produit choisi ») only when the model reports what the customer chose: not reachable with the fake. The case therefore checks only the server part: the old product and the old reason must not stay on the row of the new request.');
      const page = await login(browser);
      const shown = await openUnfinished(page, open[0]?.id ?? null);
      rec.seen(`Screen row: ${shown || 'NOT LISTED'}`);
      await rec.shot(page, 'unfinished-orders');
      expect(open.length, 'the customer of today is listed').toBeGreaterThan(0);
      expect(open.some((r) => r.customer.phone === phone), 'the phone number of today is kept').toBe(true);
      const today = open.find((r) => r.customer.phone === phone) ?? open[0]!;
      expect(today.items.map((i) => i.name), 'the row of today does not list the product asked 8 days ago').not.toContain('Sac cuir');
      expect(today.reason, 'the row of today does not carry the reason of 8 days ago').not.toBe('out_of_stock');
      expect(shown.toLowerCase()).not.toContain('rupture de stock');
    },
  );

  wfCase(
    {
      id: 'AIC-025', area: 'ai', kind: 'question', point: 'question 4.3', title: 'What makes a NEW « Commandes non finalisées » row — one customer, one conversation',
      factors: { channel: 'Messenger page', language: 'French', tried: 'second message / phone number / another out-of-stock product / after the row is marked handled' },
      steps: [SHOP, '1. A new customer asks for « Sac cuir » (out of stock)', '2. He writes a second message without any product', '3. He gives a phone number', '4. He asks for another out-of-stock product (« Tapis touareg »)', '5. A member marks the row « traitée »', '6. He asks for « Sac cuir » again', 'After each step read the rows of this customer; open the screen « Commandes non finalisées » (tab « Clôturées »)'],
      expected: 'Recorded only: what exactly happens to the rows at each step.',
      spec: 'open question 4.3 ; docs/specs/03-functional-modules.md ORD-13',
    },
    async ({ browser, request, rec }) => {
      const state = async (conversationId: string) => `open: ${rowsText(await rowsOf(request, conversationId))} | closed: ${rowsText(await rowsOf(request, conversationId, 'closed'))}`;
      const s1 = await ask(request, 'vous avez Sac cuir ?');
      const conv = s1.conversationId;
      const r1 = await until(() => rowsOf(request, conv), (r) => r.length > 0, { timeoutMs: 15_000 });
      rec.seen(`1. out-of-stock product asked ⇒ ${await state(conv)}`);
      await ask(request, 'vous livrez le vendredi ?', { sender: s1.sender });
      rec.seen(`2. second message without product ⇒ ${await state(conv)}`);
      const phone = uniquePhone();
      await ask(request, phone, { sender: s1.sender });
      await until(() => rowsOf(request, conv), (r) => r.some((k) => k.customer.phone === phone), { timeoutMs: 10_000 });
      rec.seen(`3. phone number ${phone} ⇒ ${await state(conv)}`);
      const other = await ask(request, 'vous avez Tapis touareg ?', { sender: s1.sender });
      await until(() => rowsOf(request, conv), (r) => r.some((k) => k.items.length > 1), { timeoutMs: 6000 });
      rec.seen(`4. another product asked (search label: ${foundText(other.found)}) ⇒ ${await state(conv)}`);
      const openNow = await rowsOf(request, conv);
      if (openNow[0]) await realPost(request, a, `/orders/unfinished/${openNow[0].id}/handle`, {});
      rec.seen(`5. row marked « traitée » by a member ⇒ ${await state(conv)}`);
      await ask(request, 'vous avez Sac cuir ?', { sender: s1.sender });
      const after = await until(() => rowsOf(request, conv), (r) => r.length > 0, { timeoutMs: 15_000 });
      rec.seen(`6. « Sac cuir » asked again ⇒ ${await state(conv)}`);
      rec.seen(`Number of rows made for this customer in the whole exchange: ${new Set([...r1, ...openNow, ...after, ...(await rowsOf(request, conv, 'closed'))].map((r) => r.id)).size}. A new row was made at step 6 only if the row of step 1 is closed: ${after.some((r) => !r1.some((k) => k.id === r.id))}.`);
      if (after[0] && !after[0].customer.phone) rec.note(`The new row of step 6 has no phone number although the customer gave ${phone} at step 3 in the same conversation (the number stayed on the closed row).`);
      const page = await login(browser);
      await openUnfinished(page, null, 'closed');
      await rec.shot(page, 'unfinished-closed-tab');
      const shown = await openUnfinished(page, after[0]?.id ?? null);
      rec.seen(`Screen row (tab « À traiter »): ${shown || 'NOT LISTED'}`);
      await rec.shot(page, 'unfinished-open-tab');
      await expect(page.getByText('Commandes non finalisées').first()).toBeVisible();
    },
  );

  wfCase(
    {
      id: 'AIC-026', area: 'ai', kind: 'question', point: 'question 4.3', title: 'What makes a NEW « Commandes non finalisées » row — the same phone number on another page, from another customer, and after an order',
      factors: { channel: 'Messenger page 1 (agent) and page 2 (no agent)', language: 'French', tried: 'same person on another page / another customer with the same number / an order created with that number / the number given again after the order' },
      steps: [SHOP, '1. Customer A asks for « Sac cuir » (out of stock) and gives the phone number P', '2. The same person writes P on the second Facebook page of the shop', '3. Another customer B writes P on the first page', '4. The shop creates an order by hand with the phone number P', '5. A third customer C writes P after that order', 'After each step read all the rows carrying P; open the screen « Commandes non finalisées » (tab « Clôturées »)'],
      expected: 'Recorded only: what exactly happens to the rows at each step.',
      spec: 'open question 4.3 ; docs/specs/03-functional-modules.md ORD-13',
    },
    async ({ browser, request, rec }) => {
      const phone = uniquePhone();
      const withPhone = async () => {
        const open = (await unfinished(request, a)).filter((r) => r.customer.phone === phone);
        const closed = (await unfinished(request, a, 'closed')).filter((r) => r.customer.phone === phone);
        return `open: ${rowsText(open)} | closed: ${rowsText(closed)}`;
      };
      const s1 = await ask(request, 'vous avez Sac cuir ?');
      await ask(request, phone, { sender: s1.sender });
      await until(() => rowsOf(request, s1.conversationId), (r) => r.some((k) => k.customer.phone === phone), { timeoutMs: 10_000 });
      rec.seen(`1. customer A (Client ${s1.sender}): out-of-stock product, then the number ${phone} ⇒ ${await withPhone()}`);
      await ask(request, phone, { sender: s1.sender, channelId: shop.facebook2.id, expectOut: 0, quietMs: 5000 });
      rec.seen(`2. the same person writes the number on the second page (no agent there) ⇒ ${await withPhone()}`);
      const b = await ask(request, phone);
      await until(() => rowsOf(request, b.conversationId), (r) => r.length > 0, { timeoutMs: 8000 });
      rec.seen(`3. another customer B (Client ${b.sender}) writes the same number ⇒ ${await withPhone()}`);
      const order = await placeOrder(request, a, { productId: shop.foulard.id, phone, name: 'Client Par Téléphone' });
      await until(async () => (await unfinished(request, a, 'closed')).filter((r) => r.customer.phone === phone), (r) => r.length > 0, { timeoutMs: 8000 });
      rec.seen(`4. order ${order.number} created by hand with the number ⇒ ${await withPhone()}`);
      const c = await ask(request, phone);
      await until(() => rowsOf(request, c.conversationId), (r) => r.length > 0, { timeoutMs: 6000 });
      rec.seen(`5. a third customer C (Client ${c.sender}) writes the number after the order ⇒ ${await withPhone()} | rows of C: ${rowsText(await rowsOf(request, c.conversationId))}`);
      const page = await login(browser);
      await openUnfinished(page, null, 'closed');
      await rec.shot(page, 'unfinished-closed-tab');
      await openUnfinished(page, null, 'open');
      await rec.shot(page, 'unfinished-open-tab');
      await expect(page.getByText('Commandes non finalisées').first()).toBeVisible();
    },
  );

  /* ================================================================== rows 4 / 27 — the time before the reply */
  const TIMED = ['Robe satin', 'Foulard soie', 'Ceinture tressée', 'Collier perles', 'Basket blanche', 'Kit couture', 'Tapis salon', 'Pochette soirée', 'Bague argent', 'Montre dorée'];
  for (const c of [
    { id: 'AIC-027', delay: 3 },
    { id: 'AIC-028', delay: 1 },
  ])
    wfCase(
      {
        id: c.id, area: 'ai', kind: 'question', point: 'rows 4 / 27', title: `Time between the customer's message and the AI reply — answer delay set to ${c.delay} s, 20 messages one by one`,
        factors: { channel: 'Messenger page', language: 'arabizi', request: 'one product by its name', answerDelay: `${c.delay} s`, sample: '20 messages one by one (2 customers × 10)', model: 'fake (model time ≈ 0)' },
        steps: [SHOP, `Set « Délai de réponse » of the agent to ${c.delay} s (agent → Configuration → Comportement; done here through the same API as the screen) and open that screen`, 'Two new customers send 10 messages each, one at a time (« chhal <product> ? »), each one after the previous reply', 'For each message: time between the customer\'s message and the moment the reply left for Messenger', 'Read the timing kept by the server on each AI run (local database, table of AI runs) and split the time into its parts'],
        expected: `Recorded only: min / median / max of the reply time with a delay of ${c.delay} s, and the share of each part. The model time is ≈ 0 here (fake model): these figures are the platform's own time only — the real model adds its own time on top.`,
        spec: 'docs/specs/04-business-rules.md §5 (messages are grouped: the AI waits the answer delay, counted from the time the customer sent the message, 1 s minimum)',
      },
      async ({ browser, request, rec }) => {
        test.setTimeout(420_000);
        const turns: Asked[] = [];
        try {
          await patchAgent(request, a, shop.agent.id, { responseDelaySec: c.delay });
          const page = await login(browser);
          await page.goto(`/fr/agents/${shop.agent.id}/configuration?section=behaviour`);
          await expect(page.getByText('DÉLAI DE RÉPONSE').first()).toBeVisible({ timeout: 45_000 });
          const shownDelay = await page.locator('#agent-delay').getAttribute('aria-valuetext');
          rec.seen(`Agent screen, « Délai de réponse »: ${shownDelay}`);
          await page.locator('#agent-delay').scrollIntoViewIfNeeded();
          await rec.shot(page, 'agent-answer-delay');
          const senders = [newSender(), newSender()];
          for (let i = 0; i < 20; i++) turns.push(await ask(request, `chhal ${TIMED[(Math.floor(i / 2) + (i % 2) * 5) % TIMED.length]} ?`, { sender: senders[i % 2], quietMs: 300 }));
          expect(shownDelay ?? '').toContain(`${c.delay} s`);
        } finally {
          if (c.delay !== 3) await patchAgent(request, a, shop.agent.id, { responseDelaySec: 3 }).catch(() => undefined);
        }
        const measured = turns.map((x) => ({ x, reply: firstOf(x, 'text') })).filter((m): m is { x: Asked; reply: NonNullable<ReturnType<typeof firstOf>> } => !!m.reply && !!m.x.run);
        const total = measured.map((m) => ms(m.x.customer.sentAt, m.reply.sentAt));
        const runs = await db<{ id: string; meta: { timing?: Record<string, number>; steps?: { ms?: number }[] } | null; startedMs: number }>(`SELECT "id"::text AS "id", "meta", (EXTRACT(EPOCH FROM "startedAt") * 1000)::float8 AS "startedMs" FROM "AiRun" WHERE "id"::text = ANY($1::text[])`, [measured.map((m) => m.x.run!.id)]);
        const MARK: Record<string, string> = { start: 'starting the run (reading the conversation)', vision: 'reading a photo', prompt: 'building the instructions of the model', turn: 'the turn of the model with its tools (product search…)', window: 'waiting for the end of the answer delay', finalize: 'writing the reply and its cards' };
        const parts: Record<string, number[]> = {};
        const push = (k: string, v: number) => (parts[k] ??= []).push(Math.max(0, Math.round(v)));
        let withTiming = 0;
        for (const m of measured) {
          const run = runs.find((r) => r.id === m.x.run!.id);
          const timing = run?.meta?.timing;
          if (!run || !timing) continue;
          withTiming++;
          const started = Number(run.startedMs);
          const marks = Object.entries(timing).filter(([, v]) => typeof v === 'number').sort((p, q) => p[1] - q[1]);
          push('before the AI run starts (message received, stored, queued)', started - new Date(m.x.customer.sentAt).getTime());
          let prev = 0;
          for (const [k, v] of marks) {
            push(`in the run — ${MARK[k] ?? k}`, v - prev);
            prev = v;
          }
          push('after the run — sending the reply to Messenger', new Date(m.reply.sentAt).getTime() - (started + prev));
          push('(inside the turn) the model itself', (run.meta?.steps ?? []).reduce((s, k) => s + (k.ms ?? 0), 0));
        }
        const t = stats(total);
        rec.seen(`Delay ${c.delay} s — ${t.n} replies measured out of 20. Customer message → reply sent: min ${t.min} ms, median ${t.median} ms, max ${t.max} ms.`);
        rec.seen(`All 20 (ms): ${total.join(', ')}`);
        rec.seen(`Parts (median ms, share of the median total), from the timing of ${withTiming} AI runs: ${Object.entries(parts).map(([k, v]) => `${k} = ${stats(v).median} ms (${t.median ? Math.round((stats(v).median / t.median) * 100) : 0} %)`).join(' ; ')}`);
        rec.seen(`Example of the timing kept on one run (ms since the run started): ${JSON.stringify(runs[0]?.meta?.timing ?? null)}`);
        rec.note(`${FAKE}: the model answers in a few ms, so these figures are the platform's own time only (waiting for the answer delay, building the instructions, the search, sending). With the real model, add its answer time to the part « turn ».`);
        rec.note('The part « window » is the wait until the answer delay is over, counted from the time the customer sent the message. A customer who sends 20 messages or more within one minute in the same conversation gets a 10 s wait instead (protection against bursts): the 20 messages are therefore spread over 2 customers, 10 each.');
        expect(t.n, 'replies measured').toBe(20);
      },
    );

  /* ================================================================== rows 55 / 93 — a product that does not exist, or without its price */
  wfCase(
    {
      id: 'AIC-029', area: 'ai', kind: 'bug', point: 'rows 55 / 93', title: 'Every product line and every card sent to the customer is a real product of the shop with its real price',
      factors: { channel: 'Messenger page', language: 'French', request: 'list of a family (×3) and one product by its name', check: 'each « name — price » of the replies and each card against the catalogue' },
      steps: [SHOP, 'Four new customers ask: « Vous avez quoi comme bijoux ? », « Vous avez quoi comme formations ? », « Vous avez quoi comme sacs ? », « vous avez Collier perles ? »', 'Cut every reply into its « product — price » lines; read every card', 'Compare each one with the products of the shop', 'Open one conversation in the inbox'],
      expected: 'Every product named with a price exists in the shop under that exact name and has that exact price; every card is the card of a real product with its real price. No line without a price.',
      spec: 'known point 1.4 (rows 55 / 93)',
    },
    async ({ browser, request, rec }) => {
      const xs = await Promise.all(['Vous avez quoi comme bijoux ?', 'Vous avez quoi comme formations ?', 'Vous avez quoi comme sacs ?', 'vous avez Collier perles ?'].map((t) => ask(request, t)));
      const lines: { name: string; price: number }[] = [];
      for (const x of xs) for (const m of aiText(x).matchAll(/([^,:.]+?)\s*(?:—|à partir de|à)\s*(\d[\d\s  ]*)\s*DA/g)) lines.push({ name: m[1]!.replace(/^\s*et\s+/, '').trim(), price: Number(m[2]!.replace(/\D/g, '')) });
      const cards = xs.flatMap((x) => allCards(x));
      const real = (name: string, price: number) => shop.all.some((p) => squash(p.name) === squash(name) && p.price === price);
      const badLines = lines.filter((l) => !real(l.name, l.price));
      const badCards = cards.filter((k) => !shop.all.some((p) => p.id === k.productId && p.name === k.name && p.price === k.price));
      for (const x of xs) rec.seen(told(x));
      rec.seen(`${lines.length} « product — price » lines read in the 4 replies, ${cards.length} cards. Lines that are not a real product with its real price: ${badLines.map((l) => `« ${l.name} » ${l.price} DA`).join(', ') || 'none'}. Cards that are not: ${badCards.map((k) => `« ${k.name} » ${k.price} DA`).join(', ') || 'none'}.`);
      rec.note(`${FAKE}: it never invents a product (it copies the search result of the server), so this case only shows that the search result, the list the server adds and the cards carry real products and real prices. The invention itself is the model's: see AIC-030 (blocked).`);
      const page = await login(browser);
      await openThread(page, xs[0]!.conversationId);
      await rec.shot(page, 'inbox-thread');
      await expect(page.getByTestId('messages').getByText('Collier perles').first()).toBeVisible();
      expect(lines.length, 'product lines read').toBeGreaterThanOrEqual(10);
      expect(badLines).toEqual([]);
      expect(badCards).toEqual([]);
    },
  );

  wfCase(
    {
      id: 'AIC-030', area: 'ai', kind: 'bug', point: 'rows 55 / 93', title: 'The AI lists a product that does not exist, or a product without its price (« Recette Satin : لا »)',
      factors: { channel: 'Messenger page', language: 'Arabic / darija', request: 'the list of products', model: 'real model needed' },
      steps: ['Ask the real AI model for the list of products several times, in darija', 'Compare each line of its answer with the catalogue'],
      expected: 'The AI never lists a product that is not in the catalogue and never a product without its price.',
      spec: 'known point 1.4 (rows 55 / 93)',
    },
    async ({ rec }) => {
      rec.seen('Not run: with the fake model every product line is copied from the search result of the server (checked in AIC-029).');
      rec.note('Read in the code (known point 1.4): the server checks the prices and the products named in a reply in several ways, but nothing guarantees that each line of a list written by the model is a catalogue product with its price.');
      rec.blocked('needs the real AI model: inventing a product name (« Recette Satin ») or dropping a price is a mistake of the model when it writes the list itself. The fake brain cannot make it. To be tested on the online version with the real model.');
    },
  );

  /* ================================================================== row 55 · PV-03 D2 — orderable products the AI must propose like the others */
  type D2 = { p: AiProduct; control: AiProduct; family: string; other: string; orderable: boolean; asked?: (xs: Asked[]) => void };
  const d2 = async (ctx: { request: APIRequestContext; browser: Browser; rec: { seen: (t: string) => void; shot: (p: Page, l: string) => Promise<string>; note: (t: string) => void } }, o: D2) => {
    const { request, browser, rec } = ctx;
    const [list, family, byName] = await Promise.all([ask(request, `Vous avez quoi comme ${o.other} ?`), ask(request, `Vous avez quoi comme ${o.family} ?`), ask(request, `vous avez ${o.p.name} ?`)]);
    o.asked?.([list, family, byName]);
    rec.seen(`MESSENGER, list of the family « ${o.family} » — search result: ${foundText(family.found)} | sent: ${describe(family)}`);
    rec.seen(`MESSENGER, by its name — search result: ${foundText(byName.found)} | sent: ${describe(byName)}`);
    rec.seen(`MESSENGER, list asked about another family (« ${o.other} »): the whole list the customer received: « ${aiText(list)} »`);
    const page = await login(browser);
    const pgName = await playgroundAsk(page, shop.agent.id, { text: `vous avez ${o.p.name} ?` });
    rec.seen(`TEST CHAT, by its name — search result: ${foundText(foundIn(pgName.turn.toolCalls))} | reply « ${pgName.turn.reply} » | cards: ${pgName.turn.cards.map((k) => `${k.name} ${k.price} DA`).join(', ') || 'none'}`);
    await rec.shot(page, 'test-chat-by-name');
    const pgList = await playgroundAsk(page, shop.agent.id, { text: `Vous avez quoi comme ${o.other} ?` });
    rec.seen(`TEST CHAT, list asked about another family: « ${pgList.turn.reply} »`);
    await rec.shot(page, 'test-chat-list');
    rec.note(`${FAKE}. Checked here, all written by the server: the stock label of the product in the search result, its product card, and the list of the whole catalogue the server adds to a list answer (« On a aussi : … »). Not checked: which products the real model chooses to name when it writes a list or a suggestion by itself.`);
    await expect(page.getByTestId('playground-thread')).toContainText(o.other);
    const pgFound = foundIn(pgName.turn.toolCalls);
    if (o.orderable) {
      expect(label(family.found, o.control), 'control product in the family list').toBe('in stock');
      expect(['in stock', 'orderable', 'service'], `label of « ${o.p.name} » in the family list`).toContain(label(family.found, o.p));
      expect(['in stock', 'orderable', 'service'], `label of « ${o.p.name} » asked by its name`).toContain(label(byName.found, o.p));
      expect(hasCard(byName, o.p), 'its product card is sent (Messenger)').toBe(true);
      expect(allCards(byName).find((k) => k.productId === o.p.id)!.price).toBe(o.p.price);
      expect(aiText(list), 'the server completed the list').toContain('On a aussi');
      expect(namesWithPrice(aiText(list), o.p.name, o.p.price), `« ${o.p.name} » with its price in the list of the whole catalogue (Messenger)`).toBe(true);
      expect(['in stock', 'orderable', 'service'], 'label in the test chat').toContain(label(pgFound, o.p));
      expect(pgName.turn.cards.some((k) => k.productId === o.p.id), 'its product card in the test chat').toBe(true);
      expect(squash(pgName.shown)).toContain(squash(o.p.name));
      expect(namesWithPrice(pgList.turn.reply, o.p.name, o.p.price), `« ${o.p.name} » with its price in the list of the whole catalogue (test chat)`).toBe(true);
    } else {
      expect(label(family.found, o.control), 'control product in the family list').toBe('in stock');
      expect(label(family.found, o.p), 'label in the family list').toBe('out of stock');
      expect(label(byName.found, o.p), 'label asked by its name').toBe('out of stock');
      expect(label(pgFound, o.p), 'label in the test chat').toBe('out of stock');
      expect(squash(aiText(list)), 'not in the list of the whole catalogue (Messenger)').not.toContain(squash(o.p.name));
      expect(squash(pgList.turn.reply), 'not in the list of the whole catalogue (test chat)').not.toContain(squash(o.p.name));
      expect(namesWithPrice(aiText(list), o.control.name, o.control.price), 'the control product is in the list').toBe(true);
      expect(hasCard(byName, o.p) || hasCard(family, o.p), 'no product card of a product that cannot be ordered (Messenger)').toBe(false);
      expect(pgName.turn.cards.some((k) => k.productId === o.p.id), 'no product card of it in the test chat').toBe(false);
    }
  };
  const D2_STEPS = (prep: string, name: string, family: string, other: string) => [
    SHOP,
    prep,
    `Messenger, three new customers: « Vous avez quoi comme ${family} ? » (list of its family), « vous avez ${name} ? » (by its name), « Vous avez quoi comme ${other} ? » (a list about another family: the server adds the rest of the catalogue)`,
    'Read the search result given to the AI (`ai-run` of each message) and what each customer received',
    `Test chat screen of the agent: type « vous avez ${name} ? », then « Vous avez quoi comme ${other} ? »`,
  ];
  const D2_EXPECTED = (name: string, control: string) => `« ${name} » is proposed like any other product: it is in the search result with an orderable label next to the control product « ${control} », its card is sent when asked by name, and it is in the list of the whole catalogue with its price — on Messenger and in the test chat.`;

  wfCase(
    {
      id: 'AIC-031', area: 'ai', kind: 'bug', point: 'row 55 · PV-03 D2', title: 'D2 (a): a product at stock 0 sold beyond its stock is in the AI\'s list and found by its name',
      factors: { channel: 'Messenger page + test chat', language: 'French', request: 'list of products + one product by its name', product: 'Bague argent: tracked, stock 0, « vendre en rupture » ON', control: 'Collier perles, 9 in stock' },
      steps: D2_STEPS('Product « Bague argent »: stock 0, « Accepter les commandes en rupture de stock » ON', 'Bague argent', 'bijoux', 'chaussures'),
      expected: D2_EXPECTED('Bague argent', 'Collier perles'),
      spec: 'known point 1.12 (row 55, PV-03 D2) ; docs/specs/04-business-rules.md §5',
    },
    async (ctx) => {
      await d2(ctx, { p: shop.bague, control: shop.collier, family: 'bijoux', other: 'chaussures', orderable: true });
    },
  );

  wfCase(
    {
      id: 'AIC-032', area: 'ai', kind: 'bug', point: 'row 55 · PV-03 D2', title: 'D2 (b): a product whose whole stock is reserved by another open order, sold beyond its stock, is in the AI\'s list and found by its name',
      factors: { channel: 'Messenger page + test chat', language: 'French', request: 'list of products + one product by its name', product: 'Mocassin daim: tracked, stock 3, the 3 reserved by a new order, « vendre en rupture » ON', control: 'Basket blanche, 9 in stock' },
      steps: D2_STEPS('Product « Mocassin daim »: stock 3, option ON; the shop creates an order « Nouvelle » of 3 units for another customer (the whole stock is reserved)', 'Mocassin daim', 'chaussures', 'bijoux'),
      expected: D2_EXPECTED('Mocassin daim', 'Basket blanche'),
      spec: 'known point 1.12 (row 55, PV-03 D2) ; docs/specs/04-business-rules.md §5',
    },
    async (ctx) => {
      // an open order of another customer takes the whole stock on hand (3). Since 21/12 (ORD-004 / ORD-015, 04 §1) a product
      // sold beyond its stock holds nothing for a new order: its page reads « RÉSERVÉ 0 », and the AI must keep offering it
      const before = await productNow(ctx.request, a, shop.mocassin.id);
      await placeOrder(ctx.request, a, { productId: shop.mocassin.id, quantity: before.stock ?? 3, phone: uniquePhone(), name: 'Autre Client' });
      const now = await productNow(ctx.request, a, shop.mocassin.id);
      ctx.rec.seen(`Mocassin daim after the other customer's order of its whole stock: ${JSON.stringify(now.stockDetail)}`);
      expect(now.stockDetail?.reserved ?? 0, 'a product sold beyond its stock shows no reserved unit').toBe(0);
      await d2(ctx, { p: shop.mocassin, control: shop.basket, family: 'chaussures', other: 'bijoux', orderable: true });
    },
  );

  wfCase(
    {
      id: 'AIC-033', area: 'ai', kind: 'bug', point: 'row 55 · PV-03 D2', title: 'D2 (c): a digital product (stock not tracked) is in the AI\'s list and found by its name',
      factors: { channel: 'Messenger page + test chat', language: 'French', request: 'list of products + one product by its name', product: 'Cours couture vidéo: digital product, stock not tracked', control: 'Kit couture, 9 in stock' },
      steps: D2_STEPS('Product « Cours couture vidéo »: digital product / service, stock not tracked', 'Cours couture vidéo', 'formations', 'bijoux'),
      expected: D2_EXPECTED('Cours couture vidéo', 'Kit couture'),
      spec: 'known point 1.12 (row 55, PV-03 D2)',
    },
    async (ctx) => {
      await d2(ctx, { p: shop.cours, control: shop.kit, family: 'formations', other: 'bijoux', orderable: true });
    },
  );

  wfCase(
    {
      id: 'AIC-034', area: 'ai', kind: 'bug', point: 'row 55 · PV-03 D2', title: 'D2 (d): a product at 0 that has just been restocked by a manual « Entrée » is proposed at once',
      factors: { channel: 'Messenger page + test chat', language: 'French', request: 'list of products + one product by its name', product: 'a « Tapis … » at stock 0, option OFF, then manual « Entrée » of 5 units', control: 'Tapis salon, 9 in stock', asked: 'right after the stock entry' },
      steps: D2_STEPS('Take a « Tapis … » still at stock 0 (option OFF); ask for it once by its name (out of stock); then make a manual stock « Entrée » of 5 units and ask again AT ONCE', 'Tapis …', 'tapis', 'bijoux'),
      expected: 'Right after the stock entry, with no waiting time, the product is proposed like any other: orderable in the search result next to the control « Tapis salon », card sent when asked by name, in the list of the whole catalogue with its price — on Messenger and in the test chat.',
      spec: 'known point 1.12 (row 55, PV-03 D2 (c): products whose stock has just been refilled)',
    },
    async (ctx) => {
      const { request, rec } = ctx;
      let p: AiProduct | undefined;
      for (const k of shop.tapisPool) if (((await productNow(request, a, k.id)).stock ?? 0) <= 0) { p = k; break; }
      if (!p) {
        rec.blocked('the three « Tapis … » kept at stock 0 for this case were all restocked by earlier attempts of the same run: run the file again (a new shop is made).');
        return;
      }
      const beforeAsk = await ask(request, `vous avez ${p.name} ?`);
      rec.seen(`BEFORE the stock entry — « ${p.name} » label « ${label(beforeAsk.found, p)} »: ${describe(beforeAsk)}`);
      const t0 = Date.now();
      await stockIn(request, a, p.id, 5);
      const entry = Date.now() - t0;
      const stock = (await productNow(request, a, p.id)).stock;
      rec.seen(`Manual « Entrée » of 5 units done in ${entry} ms; stock of the product now ${stock}. The customers below write immediately after (no waiting time added).`);
      const done = t0 + entry;
      expect(label(beforeAsk.found, p), 'before the stock entry the product is out of stock').toBe('out of stock');
      await d2(ctx, {
        p,
        control: shop.tapisSalon,
        family: 'tapis',
        other: 'bijoux',
        orderable: true,
        asked: (xs) => {
          const first = Math.min(...xs.map((x) => new Date(x.customer.sentAt).getTime()));
          rec.seen(`First customer question stored ${first - done} ms after the stock entry was done: labels of « ${p!.name} » in the three answers = ${xs.map((x) => label(x.found, p!)).join(' / ')} (a label « NOT IN THE SEARCH RESULT » is the list question about another family).`);
          const outCards = xs.flatMap((x) => allCards(x)).filter((k) => shop.tapisPool.some((t) => t.id === k.productId && t.id !== p!.id));
          if (outCards.length) rec.note(`Seen on the way: the answers about the family « tapis » carry the product cards of ${[...new Set(outCards.map((k) => k.name))].join(', ')}, which are at stock 0 and not sold beyond stock, while the in-stock « Tapis salon » comes after them in the search result and gets no card (same defect as AIC-010; the search result does not put the products in stock first).`);
        },
      });
    },
  );

  wfCase(
    {
      id: 'AIC-035', area: 'ai', kind: 'workflow', point: 'row 55 · PV-03 D2', title: 'D2 (e), opposite control: a product at stock 0 NOT sold beyond its stock is not proposed as orderable',
      factors: { channel: 'Messenger page + test chat', language: 'French', request: 'list of products + one product by its name', product: 'Sac cuir: tracked, stock 0, « vendre en rupture » OFF', control: 'Pochette soirée, 9 in stock' },
      steps: D2_STEPS('Product « Sac cuir »: stock 0, « Accepter les commandes en rupture de stock » OFF', 'Sac cuir', 'sacs', 'bijoux'),
      expected: '« Sac cuir » is NOT proposed as a product to order: the search result marks it out of stock, it is absent from the list of the whole catalogue (where the control « Pochette soirée » is), and no product card of it is sent — on Messenger and in the test chat.',
      spec: 'docs/specs/03-functional-modules.md AI-13 / UX-080 (a product out of stock is never listed) ; known point 1.12 (opposite control)',
    },
    async (ctx) => {
      await d2(ctx, { p: shop.sac, control: shop.pochette, family: 'sacs', other: 'bijoux', orderable: false });
    },
  );

  /* ================================================================== row 88 · PV-01 R4 — the contact of a customer who could not order */
  wfCase(
    {
      id: 'AIC-036', area: 'ai', kind: 'works', point: 'row 88 · PV-01 R4', title: 'A product fully reserved (10 of 10): another customer asks for it and gives a name and a phone number → the contact is kept',
      factors: { channel: 'Messenger page', language: 'French', request: 'one product by its name, then name + phone number', product: 'Parfum oud: stock 10, the 10 reserved by a new order, « vendre en rupture » OFF' },
      steps: [SHOP, 'The shop creates an order « Nouvelle » of 10 « Parfum oud » for a first customer (10 of 10 reserved)', 'Another customer writes « vous avez Parfum oud ? », then « Karim Bensaid 05… »', 'Read the « Commandes non finalisées » rows of this customer (API)', 'Open the screen « Commandes non finalisées »'],
      expected: 'One row for this customer in « Commandes non finalisées »: his name, his phone number, the product « Parfum oud », the reason « Rupture de stock ».',
      spec: 'PV-01 R4 (row 88) ; docs/specs/03-functional-modules.md ORD-13',
    },
    async ({ browser, request, rec }) => {
      const before = await productNow(request, a, shop.parfum.id);
      if ((before.stockDetail?.availableForAi ?? 0) > 0) await placeOrder(request, a, { productId: shop.parfum.id, quantity: before.stockDetail!.availableForAi, phone: uniquePhone(), name: 'Premier Client' });
      const now = await until(() => productNow(request, a, shop.parfum.id), (p) => (p.stockDetail?.availableForAi ?? 1) <= 0, { timeoutMs: 10_000 });
      rec.seen(`Parfum oud: ${JSON.stringify(now.stockDetail)}`);
      const x = await ask(request, 'vous avez Parfum oud ?');
      await until(() => rowsOf(request, x.conversationId), (r) => r.length > 0, { timeoutMs: 15_000 });
      const phone = uniquePhone();
      const y = await ask(request, `Karim Bensaid ${phone}`, { sender: x.sender });
      const rows = await until(() => rowsOf(request, x.conversationId), (r) => r.some((k) => k.customer.phone === phone), { timeoutMs: 15_000 });
      rec.seen(`${told(x)}`);
      rec.seen(`Name and number given: ${describe(y)}`);
      rec.seen(`Rows of this customer: ${rowsText(rows)}`);
      const page = await login(browser);
      const shown = await openUnfinished(page, rows[0]?.id ?? null);
      rec.seen(`Screen row: ${shown || 'NOT LISTED'}`);
      await rec.shot(page, 'unfinished-orders');
      const row = rows[0];
      if (row && !/Karim/i.test(`${row.customer.name} ${shown}`)) rec.note(`The name on the row is the Messenger profile name (« ${row.customer.name} »), not the name the customer typed (« Karim Bensaid »): the typed name reaches the server only through the answer of the model, which the fake brain never gives. The phone number, the product and the reason are kept by the server itself.`);
      if (hasCard(x, shop.parfum)) rec.note('The product card of « Parfum oud » was sent to this customer although the 10 units are reserved (same defect as AIC-010).');
      expect(now.stockDetail?.availableForAi ?? 1, '10 of 10 reserved').toBeLessThanOrEqual(0);
      expect(label(x.found, shop.parfum)).toBe('out of stock');
      expect(rows.length, 'one row for this customer').toBe(1);
      expect(row!.customer.phone, 'phone number kept').toBe(phone);
      expect((row!.customer.name ?? '').length, 'a name on the row').toBeGreaterThan(0);
      expect(row!.items.map((i) => i.name)).toEqual(['Parfum oud']);
      expect(row!.reason).toBe('out_of_stock');
      expect(shown.toLowerCase()).toContain('rupture de stock');
      expect(shown).toContain('Parfum oud');
      expect(squash(shown)).toContain(phone);
    },
  );

  /* ================================================================== the test chat screen (dry run) */
  wfCase(
    {
      id: 'AIC-037', area: 'ai', kind: 'workflow', title: 'Test chat screen: a product asked by its name — real catalogue, nothing written, no credit used',
      factors: { channel: 'test chat screen', language: 'French', request: 'one product by its name', product: 'Robe satin, in stock, 2 photos' },
      steps: [SHOP, 'Open the test chat of the agent (agent → « Bac à essai »)', 'Type « vous avez Robe satin ? » and send', 'Read the turn shown (tool, reply, card) and the inspector', 'Compare the credits and the number of conversations of the shop before and after'],
      expected: 'The agent answers with the real catalogue (price and card of Robe satin); the screen shows the tool used; the turn costs 0 credit and writes no conversation in the inbox.',
      spec: 'docs/specs/03-functional-modules.md AGT-07 (test chat: dry run, 60 turns per hour)',
    },
    async ({ browser, request, rec }) => {
      const creditsBefore = await creditsOf(request, a);
      const convBefore = (await realGet<unknown[]>(request, a, '/conversations')).length;
      const page = await login(browser);
      const r = await playgroundAsk(page, shop.agent.id, { text: 'vous avez Robe satin ?' });
      const creditsAfter = await creditsOf(request, a);
      const convAfter = (await realGet<unknown[]>(request, a, '/conversations')).length;
      rec.seen(`Turn shown: ${r.shown.slice(0, 500)}`);
      rec.seen(`Inspector: ${r.inspector.slice(0, 400)}`);
      rec.seen(`Server answer: status ${r.turn.status}, tools ${r.turn.toolCalls.map((k) => `${k.name}${k.simulated ? ' (simulated)' : ''}`).join(', ')}, cards ${r.turn.cards.map((k) => `${k.name} ${k.price} DA`).join(', ')}. Credits ${creditsBefore.total} → ${creditsAfter.total}; conversations ${convBefore} → ${convAfter}.`);
      await rec.shot(page, 'test-chat');
      expect(label(foundIn(r.turn.toolCalls), shop.robe)).toBe('in stock');
      expect(r.turn.cards.find((k) => k.productId === shop.robe.id)?.price).toBe(shop.robe.price);
      expect(r.shown).toContain('search_products');
      expect(squash(r.shown)).toContain(squash('Robe satin'));
      expect(squash(r.shown)).toContain(squash('4 900 DA'));
      expect(r.inspector).toContain('bac à essai');
      expect(creditsAfter.total, 'no credit used').toBe(creditsBefore.total);
      expect(convAfter, 'no conversation written').toBe(convBefore);
    },
  );

  wfCase(
    {
      id: 'AIC-038', area: 'ai', kind: 'bug', point: 'row 94', title: 'Test chat screen: no product card for a product that cannot be ordered (stock 0, not sold beyond stock)',
      factors: { channel: 'test chat screen', language: 'French', request: 'one product by its name', product: 'Sac cuir: stock 0, « vendre en rupture » OFF, 2 photos' },
      steps: [SHOP, 'Open the test chat of the agent', 'Type « vous avez Sac cuir ? » and send', 'Read the turn shown (tool result, reply, cards)'],
      expected: 'The product is out of stock: the turn shows no product card of « Sac cuir ».',
      spec: 'known point 1.5 (row 94) ; docs/specs/03-functional-modules.md AI-13',
    },
    async ({ browser, rec }) => {
      const page = await login(browser);
      const r = await playgroundAsk(page, shop.agent.id, { text: 'vous avez Sac cuir ?' });
      rec.seen(`Search result: ${foundText(foundIn(r.turn.toolCalls))}`);
      rec.seen(`Reply « ${r.turn.reply} » | cards: ${r.turn.cards.map((k) => `${k.name} ${k.price} DA${k.imageUrl ? ' with photo' : ''}`).join(', ') || 'none'}`);
      rec.seen(`Turn shown: ${r.shown.slice(-300)}`);
      rec.note(`${FAKE}: the sentence is the fake's; the card is the server's.`);
      await rec.shot(page, 'test-chat');
      await expect(page.getByTestId('playground-thread')).toContainText('vous avez Sac cuir ?');
      expect(label(foundIn(r.turn.toolCalls), shop.sac)).toBe('out of stock');
      expect(r.turn.cards.some((k) => k.productId === shop.sac.id), 'card of the out-of-stock product in the test chat').toBe(false);
    },
  );

  wfCase(
    {
      id: 'AIC-039', area: 'ai', kind: 'question', point: 'row 100', title: 'Test chat screen: « où est ma commande ? »',
      factors: { channel: 'test chat screen', language: 'French', request: '« où est ma commande »', openOrders: 'the test customer of the screen has none' },
      steps: [SHOP, 'Open the test chat of the agent', 'Type « où est ma commande ? » and send', 'Read the turn shown (tool, reply)'],
      expected: 'Recorded only: what the test chat answers to an order question (the test customer has no order).',
      spec: 'docs/specs/03-functional-modules.md AGT-07, AI-13',
    },
    async ({ browser, rec }) => {
      const page = await login(browser);
      const r = await playgroundAsk(page, shop.agent.id, { text: 'où est ma commande ?' });
      rec.seen(`Tools: ${r.turn.toolCalls.map((k) => `${k.name}${k.simulated ? ' (simulated)' : ''} → ${JSON.stringify(k.result).slice(0, 200)}`).join(' ; ') || 'none'}`);
      rec.seen(`Reply « ${r.turn.reply} » (status ${r.turn.status})`);
      rec.seen(`Turn shown: ${r.shown.slice(0, 400)}`);
      rec.note('The test chat has no customer behind it: the order questions with 1 or 2 open orders can only be tried on a Messenger conversation (AIC-017, AIC-018).');
      await rec.shot(page, 'test-chat');
      await expect(page.getByTestId('playground-thread')).toContainText('où est ma commande ?');
    },
  );

  wfCase(
    {
      id: 'AIC-040', area: 'ai', kind: 'workflow', title: 'Test chat screen: a phone number alone writes no « Commandes non finalisées » row',
      factors: { channel: 'test chat screen', language: 'none (digits only)', request: 'a phone number alone' },
      steps: [SHOP, 'Open the test chat of the agent', 'Type a phone number alone (05…) and send', 'Read the « Commandes non finalisées » rows (API) and open that screen'],
      expected: 'The test chat is a dry run: no row is written in « Commandes non finalisées » for this number.',
      spec: 'docs/specs/03-functional-modules.md AGT-07 (test chat writes nothing)',
    },
    async ({ browser, request, rec }) => {
      const phone = uniquePhone();
      const page = await login(browser);
      const r = await playgroundAsk(page, shop.agent.id, { text: phone });
      await rec.shot(page, 'test-chat');
      await page.waitForTimeout(4000);
      const rows = [...(await unfinished(request, a)), ...(await unfinished(request, a, 'closed'))].filter((k) => k.customer.phone === phone);
      rec.seen(`Reply « ${r.turn.reply} » (status ${r.turn.status}). Rows carrying ${phone} 4 s later: ${rowsText(rows)}`);
      await openUnfinished(page, null);
      const screen = squash(await page.locator('main').first().innerText());
      rec.seen(`Screen « Commandes non finalisées » shows the number: ${screen.includes(phone)}`);
      await rec.shot(page, 'unfinished-orders');
      await expect(page.getByText('Commandes non finalisées').first()).toBeVisible();
      expect(rows.length, 'no row written by the test chat').toBe(0);
      expect(screen.includes(phone)).toBe(false);
    },
  );

  wfCase(
    {
      id: 'AIC-041', area: 'ai', kind: 'question', title: 'Test chat screen: a photo sent by the customer (the photo of a product of the shop, then an unknown photo)',
      factors: { channel: 'test chat screen', language: 'none (image only)', request: 'image message', photo: 'the first photo of « Robe satin » / a plain photo of nothing' },
      steps: [SHOP, 'Open the test chat of the agent', 'Attach the first photo of « Robe satin » and send', 'Attach a plain photo that is no product and send', 'Read both turns'],
      expected: 'Recorded only (the recognition of the photo is done by the fake model here). Spec: a confident match names the product and sends its card; under 0.7 the AI asks to confirm and states no price.',
      spec: 'docs/specs/04-business-rules.md §5 (image) ; 13-acceptance-tests.md AT-AI-07, AT-AI-08',
    },
    async ({ browser, rec }) => {
      const page = await login(browser);
      const known = await playgroundAsk(page, shop.agent.id, { image: png(320, 65) });
      rec.seen(`Photo of « Robe satin »: reply « ${known.turn.reply} » (status ${known.turn.status}), cards: ${known.turn.cards.map((k) => `${k.name} ${k.price} DA`).join(', ') || 'none'} | shown: ${known.shown.slice(0, 250)}`);
      await rec.shot(page, 'test-chat-known-photo');
      const unknown = await playgroundAsk(page, shop.agent.id, { image: png(300, 201), fresh: false });
      rec.seen(`Plain photo: reply « ${unknown.turn.reply} » (status ${unknown.turn.status}), cards: ${unknown.turn.cards.map((k) => `${k.name} ${k.price} DA`).join(', ') || 'none'} | shown: ${unknown.shown.slice(0, 250)}`);
      await rec.shot(page, 'test-chat-unknown-photo');
      rec.note(`${FAKE}: what it « sees » on a photo is not a real recognition. On the Messenger page the fake photo of the simulator is answered « not sure » (AIC-023).`);
      await expect(page.getByTestId('playground-turn').first()).toBeVisible();
    },
  );

  wfCase(
    {
      id: 'AIC-042', area: 'ai', kind: 'workflow', title: 'Test chat screen, Arabic: the price of one product asked by its name',
      factors: { channel: 'test chat screen', language: 'Arabic', request: 'one product by its name', product: 'عباية سوداء, in stock' },
      steps: [SHOP, 'Open the test chat of the agent', 'Type « كم سعر عباية سوداء ؟ » and send', 'Read the turn shown (tool, reply, card)'],
      expected: 'The agent finds the product in the catalogue and answers with its real price (6 900) and its card; the reply is in Arabic.',
      spec: `${SPEC_AI} ; AGT-07`,
    },
    async ({ browser, rec }) => {
      const p = shop.abaya;
      const page = await login(browser);
      const r = await playgroundAsk(page, shop.agent.id, { text: 'كم سعر عباية سوداء ؟' });
      rec.seen(`Search result: ${foundText(foundIn(r.turn.toolCalls))}`);
      rec.seen(`Reply « ${r.turn.reply} » (language ${r.turn.language}) | cards: ${r.turn.cards.map((k) => `${k.name} ${k.price} DA`).join(', ') || 'none'}`);
      rec.note(`${FAKE}: the language of the sentence is the fake's choice.`);
      await rec.shot(page, 'test-chat');
      expect(label(foundIn(r.turn.toolCalls), p)).toBe('in stock');
      expect(r.turn.cards.find((k) => k.productId === p.id)?.price).toBe(p.price);
      expect(squash(r.turn.reply)).toContain(squash(p.name));
      expect(squash(r.turn.reply)).toContain('6900');
      expect(r.turn.reply).toMatch(/[؀-ۿ]/);
      await expect(page.getByTestId('playground-thread')).toContainText(p.name);
    },
  );
});

/* ====================================================================== PV-01 D2 · rows 4 / 27 — reply time with a LONG catalogue */
// A second group, without the set-up of the first one: AIC-043 works in its own shop (300 products) and does not load the
// 19-product shop; AIC-044 asks the same questions in the 19-product shop, so the two tables can be read side by side.
test.describe('AI chat — long catalogue', () => {
  type Timed = Turn & { conversationId: string; sender: string; run: Run | null; found: Found[] };
  type Series = { key: string; label: string; texts: string[] };
  const SPEC_FIGURES =
    'Written figures: docs/specs/07-architecture.md « customer message → reply sent p95 < 30 s incl. window; AI generation p50 < 3 s »; docs/specs/03-functional-modules.md AI-02 / decision D34 « ≤ 60 products ⇒ the whole catalogue is given to the model; above ⇒ the 30 best matches of the customer\'s words + the last products mentioned »; UX-080 (the complete list is promised for a full catalogue of 2–15 orderable products). No written figure for the number of list lines a customer receives with a long catalogue, and no pagination by category in the specs.';
  const LONG_STEPS = (shopText: string) => [
    shopText,
    'Answer delay of the agent: 3 s (default). 10 rounds; in each round three NEW customers write at the same time, one question each: (a) one product by its name (« chhal <product> ? »), (b) the general question « quels produits vous avez ? », (c) a question about a category (« Vous avez quoi comme <category> ? »)',
    'For each of the 30 messages: time between the customer\'s message and the moment the reply left for Messenger; the timing kept by the server on the AI run (local database), split into its parts',
    'What the server hands to the model: number of products in the search result and its size in characters; the input size counted on the AI run; the number of products written in the instructions of the model (read with the same three questions in the test chat, through its API)',
    'What the customer receives: length of the reply, number of « product — price » lines, number of product cards',
    'Open the products screen and one conversation in the inbox',
  ];

  /** 10 rounds of the three questions, each from a new customer. */
  const measure = async (request: APIRequestContext, acc: Account, channelId: string, series: Series[]): Promise<Record<string, Timed[]>> => {
    const turns: Record<string, Timed[]> = {};
    for (let i = 0; i < 10; i++) {
      const round = await Promise.all(
        series.map(async (s) => {
          const sender = newSender();
          const t = await say(request, acc, { channelId, sender, text: s.texts[i], timeoutMs: 75_000, quietMs: 600 });
          const run = await runOf(request, acc, t);
          return { ...t, sender, run, found: foundIn(run?.toolCalls) } as Timed;
        }),
      );
      series.forEach((s, k) => (turns[s.key] ??= []).push(round[k]!));
    }
    return turns;
  };
  const med = (v: number[]) => stats(v).median;
  /** One line of the table for one question: reply time, its parts, what the model was handed, what the customer got. */
  const tableLine = async (label: string, turns: Timed[]): Promise<string> => {
    const reply = (x: Timed) => x.out.find((m) => m.author === 'ai' && m.type === 'text');
    const measured = turns.filter((x) => reply(x) && x.run);
    const total = measured.map((x) => new Date(reply(x)!.sentAt).getTime() - new Date(x.customer.sentAt).getTime());
    const runs = await db<{ id: string; meta: { timing?: Record<string, number>; steps?: { ms?: number }[] } | null; startedMs: number; inputTokens: number | null }>(
      `SELECT "id"::text AS "id", "meta", (EXTRACT(EPOCH FROM "startedAt") * 1000)::float8 AS "startedMs", "inputTokens" FROM "AiRun" WHERE "id"::text = ANY($1::text[])`,
      [measured.map((x) => x.run!.id)],
    );
    const p: Record<string, number[]> = { before: [], start: [], prompt: [], turn: [], model: [], window: [], finalize: [], send: [], tokens: [] };
    for (const x of measured) {
      const run = runs.find((r) => r.id === x.run!.id);
      const t = run?.meta?.timing;
      if (!run || !t) continue;
      const started = Number(run.startedMs);
      p.before!.push(Math.max(0, Math.round(started - new Date(x.customer.sentAt).getTime())));
      p.start!.push(t.start ?? 0);
      p.prompt!.push((t.prompt ?? 0) - (t.vision ?? t.start ?? 0));
      p.turn!.push((t.turn ?? 0) - (t.prompt ?? 0));
      p.model!.push((run.meta?.steps ?? []).reduce((s, k) => s + (k.ms ?? 0), 0));
      p.window!.push((t.window ?? 0) - (t.turn ?? 0));
      p.finalize!.push((t.finalize ?? 0) - (t.window ?? 0));
      p.send!.push(Math.max(0, Math.round(new Date(reply(x)!.sentAt).getTime() - (started + (t.finalize ?? 0)))));
      if (run.inputTokens !== null) p.tokens!.push(Number(run.inputTokens));
    }
    const s = stats(total);
    const pct = (v: number) => (s.median ? Math.round((v / s.median) * 100) : 0);
    const found = turns.map((x) => x.found.length);
    const resultChars = turns.map((x) => JSON.stringify(x.run?.toolCalls.map((c) => c.result) ?? []).length);
    const text = (x: Timed) => x.out.filter((m) => m.author === 'ai' && m.type === 'text').map((m) => m.text ?? '').join(' ');
    const lines = turns.map((x) => [...text(x).matchAll(/(?:—|à partir de|à)\s*\d[\d\s  ]*\s*DA/g)].length);
    return (
      `${label} — ${s.n}/10 replies: min ${s.min} · median ${s.median} · max ${s.max} ms. ` +
      `Parts (median): waiting = before the run starts + waiting for the delay inside the run ${med(p.before!.map((v, i) => v + (p.window![i] ?? 0)))} ms (${pct(med(p.before!.map((v, i) => v + (p.window![i] ?? 0))))} %) [before the run starts ${med(p.before!)}, inside the run ${med(p.window!)}: the 3 s are spent in one or the other], starting ${med(p.start!)}, building the instructions ${med(p.prompt!)}, turn of the model with the search ${med(p.turn!)} (model itself ${med(p.model!)}), writing ${med(p.finalize!)}, sending ${med(p.send!)} (${pct(med(p.send!))} %). ` +
      `Handed to the model: search result ${stats(found).min}–${stats(found).max} products, ${med(resultChars)} characters; input counted on the run ${p.tokens!.length ? med(p.tokens!) : '?'} tokens. ` +
      `Customer receives: reply of ${med(turns.map((x) => text(x).length))} characters, ${stats(lines).min}–${stats(lines).max} « product — price » lines, ${stats(turns.map((x) => allCards(x).length)).min}–${stats(turns.map((x) => allCards(x).length)).max} cards.`
    );
  };
  /** The instructions the model gets for one question (test chat API): how many products are written in them, and their size. */
  const instructions = async (request: APIRequestContext, acc: Account, agentId: string, series: Series[], categories: string[]): Promise<string> => {
    const out: string[] = [];
    for (const s of series) {
      try {
        const r = await realPost<{ promptPreview?: string[]; reply: string }>(request, acc, `/agents/${agentId}/test`, { sessionId: randomUUID(), turnKey: randomUUID(), messages: [{ role: 'user', text: s.texts[0] }] });
        const prompt = (r.promptPreview ?? []).join('\n');
        out.push(`${s.label}: ${(prompt.match(/\[ID:/g) ?? []).length} products written in the instructions, ${categories.filter((c) => prompt.includes(c)).length} of the ${categories.length} category names found in them, ${prompt.length} characters in all`);
      } catch (e) {
        out.push(`${s.label}: not readable (${String(e).slice(0, 120)})`);
      }
    }
    return out.join(' ; ');
  };

  wfCase(
    {
      id: 'AIC-043', area: 'ai', kind: 'question', point: 'PV-01 D2 · rows 4 / 27', title: 'Reply time with a LONG catalogue: 300 products in 10 categories — by name, general list question, category question',
      factors: { channel: 'Messenger page', language: 'arabizi / French', catalogue: '300 validated products, 10 categories of 30', answerDelay: '3 s', request: 'one product by its name / « quels produits vous avez ? » / « Vous avez quoi comme <category> ? »', sample: '10 messages per question, each from a new customer', model: 'fake (model time ≈ 0)' },
      steps: LONG_STEPS('A SEPARATE shop made for this case (once per run): it subscribes to the « Pro » plan through the fake payment page (a new shop may hold 50 products only), creates 300 products through the API (10 categories × 30, 20 in stock each), and a platform super admin validates each of them through the real admin moderation route; one active agent on its fake Facebook page'),
      expected: `Recorded only. ${SPEC_FIGURES} The model time is ≈ 0 here (fake model): the figures are the platform's own time.`,
      spec: 'PV-01 D2 ; docs/specs/07-architecture.md (targets) ; docs/specs/03-functional-modules.md AI-02, UX-080 ; decision D34',
    },
    async ({ browser, request, rec }) => {
      test.setTimeout(600_000);
      const big = await bigShop(request);
      const acc = big.owner;
      const byName = Array.from({ length: 10 }, (_, i) => big.items[i * 31 % big.items.length]!);
      const series: Series[] = [
        { key: 'name', label: '(a) one product by its name', texts: byName.map((p) => `chhal ${p.name} ?`) },
        { key: 'general', label: '(b) « quels produits vous avez ? »', texts: Array.from({ length: 10 }, () => 'quels produits vous avez ?') },
        { key: 'category', label: '(c) a category', texts: big.categories.map((c) => `Vous avez quoi comme ${c.toLowerCase()} ?`) },
      ];
      rec.seen(`Shop: ${big.items.length} products created in ${big.categories.length} categories, ${big.approved} validated by the super admin, plan ${big.plan}; set-up took ${Math.round(big.setupMs / 1000)} s (once per run).`);
      const turns = await measure(request, acc, big.channelId, series);
      const table: string[] = [];
      for (const s of series) table.push(await tableLine(s.label, turns[s.key]!));
      for (const line of table) rec.seen(`300 PRODUCTS · ${line}`);
      rec.seen(`300 PRODUCTS · reply time of each round (ms), (a) / (b) / (c): ${Array.from({ length: 10 }, (_, i) => series.map((s) => { const x = turns[s.key]![i]!; const r = x.out.find((m) => m.author === 'ai' && m.type === 'text'); return r ? new Date(r.sentAt).getTime() - new Date(x.customer.sentAt).getTime() : -1; }).join('/')).join(' , ')}`);
      const prompt = await instructions(request, acc, big.agentId, series, big.categories);
      rec.seen(`300 PRODUCTS · instructions of the model — ${prompt}`);
      const sampleName = turns.name![0]!;
      const sampleGeneral = turns.general![0]!;
      const sampleCategory = turns.category![0]!;
      rec.seen(`Example (a): ${describe(sampleName)} | search result: ${foundText(sampleName.found)}`);
      rec.seen(`Example (b): ${describe(sampleGeneral)} | search result: ${foundText(sampleGeneral.found)}`);
      rec.seen(`Example (c): ${describe(sampleCategory)} | search result: ${foundText(sampleCategory.found)}`);
      const inCategory = big.items.filter((p) => p.category === big.categories[0]).length;
      rec.seen(`List question with 300 products — what the customer actually receives: general question = ${[...aiText(sampleGeneral).matchAll(/DA/g)].length} product lines out of 300; category question = ${[...aiText(sampleCategory).matchAll(/DA/g)].length} product lines and ${allCards(sampleCategory).length} cards out of the ${inCategory} products of the category. No « On a aussi : … » part: ${!aiText(sampleCategory).includes('On a aussi')}; no « next page » or « other categories » sentence seen in the replies.`);
      rec.note(`${FAKE}. The fake brain asks the search for 5 products and names the first 3: with the real model the number of products named and the time of the model will differ. Server facts that do not depend on the model: above 60 products the whole catalogue is no longer written in the instructions (only the best matches of the customer's words, 30 at most), and the server adds the complete list to a reply only when the whole catalogue is in the instructions and has 30 orderable products at most.`);
      rec.note('The 3 questions of a round are sent at the same time by 3 new customers (to keep the case short); each message is the first of its conversation, so the welcome message is sent too. AIC-027 measures the same delay with 20 messages one by one inside 2 conversations.');
      runNote('long-table', table.join('\n'));
      runNote('long-prompt', prompt);
      const page = await userPage(browser, acc);
      await page.goto('/fr/products');
      await expect(page.getByText(/Robe|Chemise|Pantalon|Veste|Sac|Bijou|Chaussure|Tapis|Parfum|Jouet/).first()).toBeVisible({ timeout: 45_000 });
      rec.seen(`Products screen: ${(await page.locator('main').first().innerText()).replace(/\s+/g, ' ').slice(0, 220)}`);
      await rec.shot(page, 'products-300');
      await openThread(page, sampleCategory.conversationId);
      await rec.shot(page, 'inbox-category-question');
      expect(Object.values(turns).flat().length, 'messages sent').toBe(30);
    },
  );

  wfCase(
    {
      id: 'AIC-044', area: 'ai', kind: 'question', point: 'PV-01 D2 · rows 4 / 27', title: 'Reply time with the SHORT catalogue (19 products), same three questions — to read next to AIC-043',
      factors: { channel: 'Messenger page', language: 'arabizi / French', catalogue: '19 validated products, 7 categories', answerDelay: '3 s', request: 'one product by its name / « quels produits vous avez ? » / « Vous avez quoi comme <category> ? »', sample: '10 messages per question, each from a new customer', model: 'fake (model time ≈ 0)' },
      steps: LONG_STEPS(SHOP),
      expected: `Recorded only, with the table of the 300-product shop (AIC-043) of the same run next to it. ${SPEC_FIGURES} The model time is ≈ 0 here (fake model): the figures are the platform's own time.`,
      spec: 'PV-01 D2 ; docs/specs/07-architecture.md (targets) ; docs/specs/03-functional-modules.md AI-02, UX-080 ; decision D34',
    },
    async ({ browser, request, rec }) => {
      test.setTimeout(420_000);
      const small = await aiShop(request);
      const acc = small.owner;
      const names = ['Robe satin', 'Foulard soie', 'Ceinture tressée', 'Collier perles', 'Basket blanche', 'Kit couture', 'Tapis salon', 'Pochette soirée', 'Bague argent', 'Montre dorée'];
      const families = ['bijoux', 'chaussures', 'formations', 'bijoux', 'chaussures', 'formations', 'bijoux', 'chaussures', 'formations', 'bijoux'];
      const series: Series[] = [
        { key: 'name', label: '(a) one product by its name', texts: names.map((n) => `chhal ${n} ?`) },
        { key: 'general', label: '(b) « quels produits vous avez ? »', texts: Array.from({ length: 10 }, () => 'quels produits vous avez ?') },
        { key: 'category', label: '(c) a category', texts: families.map((f) => `Vous avez quoi comme ${f} ?`) },
      ];
      const turns = await measure(request, acc, small.facebook.id, series);
      const table: string[] = [];
      for (const s of series) table.push(await tableLine(s.label, turns[s.key]!));
      for (const line of table) rec.seen(`19 PRODUCTS · ${line}`);
      rec.seen(`19 PRODUCTS · reply time of each round (ms), (a) / (b) / (c): ${Array.from({ length: 10 }, (_, i) => series.map((s) => { const x = turns[s.key]![i]!; const r = x.out.find((m) => m.author === 'ai' && m.type === 'text'); return r ? new Date(r.sentAt).getTime() - new Date(x.customer.sentAt).getTime() : -1; }).join('/')).join(' , ')}`);
      const prompt = await instructions(request, acc, small.agent.id, series, ['Mode femme', 'Sacs', 'Bijoux', 'Chaussures', 'Formations', 'Tapis', 'Parfums']);
      rec.seen(`19 PRODUCTS · instructions of the model — ${prompt}`);
      const long = runNote('long-table');
      if (long) {
        for (const line of long.split('\n')) rec.seen(`300 PRODUCTS (AIC-043, same run) · ${line}`);
        rec.seen(`300 PRODUCTS (AIC-043, same run) · instructions of the model — ${runNote('long-prompt') ?? '?'}`);
      } else rec.note('The table of the 300-product shop is not available in this run (AIC-043 was not run before this case): read it in the row AIC-043.');
      const sampleCategory = turns.category![0]!;
      rec.seen(`Example (b): ${describe(turns.general![0]!)}`);
      rec.seen(`Example (c): ${describe(sampleCategory)}`);
      rec.seen(`List question with 19 products — what the customer actually receives for the category question: ${[...aiText(sampleCategory).matchAll(/DA/g)].length} product lines (the family found, then the rest of the catalogue added by the server « On a aussi : … »: ${aiText(sampleCategory).includes('On a aussi')}).`);
      rec.note(`${FAKE}. Same procedure as AIC-043 (3 new customers at the same time per round).`);
      const page = await userPage(browser, acc);
      await openThread(page, sampleCategory.conversationId);
      await rec.shot(page, 'inbox-category-question');
      await expect(page.getByTestId('messages').getByText(/Vous avez quoi comme/).first()).toBeVisible();
      expect(Object.values(turns).flat().length, 'messages sent').toBe(30);
    },
  );
});
