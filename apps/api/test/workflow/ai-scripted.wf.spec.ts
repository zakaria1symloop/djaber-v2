// Workflow test campaign 20/12/2026 — server lane, scripted AI (docs/audit/2026-12-20-workflow-test).
// The local AI model is a keyword brain that never reaches the order recap. Here the model's DECISION of a turn (which tool it calls,
// with which values, and the sentence it writes) is scripted with `fakeAi(app).script(...)`; everything else is the real server:
// stock checks, the recap, the confirmation, the pack offer, the « Commandes non finalisées » rows, the reminders, the review request.
// Every text quoted in « » below is the text the customer received, written by the SERVER unless the case says « model's sentence ».
//
// One wfCase = one row of the report matrix. EXPECTED comes from docs/specs or from the client points (00-known-points.md) and was
// written before the first run. TEST ONLY: a failing case of kind `bug` / `workflow` is a result, not something to fix here.
import { CartReminderService } from '../../src/modules/messaging/cart-reminder.service';
import { CreditService } from '../../src/modules/credits/credit.service';
import { TenantContext } from '@djaber/db';
import type { FakeScript } from '../../src/modules/ai/provider/fake-ai.gateway';
import { createTestApp, type TestApp } from '../support/app';
import { adjust, createProduct } from '../support/m2';
import { forbidNetwork, work } from '../support/m3';
import { closeOutbox, db, fakeAi } from '../support/m4';
import { idem, orderBody, postOrder } from '../support/m5';
import { wfCase, type Recorder } from './kit';
import { Chat, DAY, HOUR, MIN, openShop, resetAi, type Shop, type Turn } from './support';

let app: TestApp;
let net: ReturnType<typeof forbidNetwork>;

beforeAll(async () => {
  app = await createTestApp();
  net = forbidNetwork();
});
afterAll(async () => {
  const leaked = net.spy.mock.calls.length;
  net.restore();
  await closeOutbox();
  await app.close();
  if (leaked) throw new Error(`the run tried ${leaked} real network call(s)`);
});
beforeEach(() => resetAi(app));

// --- the customer, in five ways of writing ---------------------------------------------------------------------------------------
type Lang = 'fr' | 'ar' | 'msa' | 'arabizi' | 'en';
const PHONE = '0555123456';
const LANG: Record<Lang, { label: string; open: (what: string, phone?: string) => string; name: string; address: string; yes: string; recapHead: string; placedMark: string; context: string }> = {
  fr: {
    label: 'French',
    open: (what, phone = PHONE) => `Bonjour, je commande ${what}. Amine Benali, ${phone}, Alger, Bab Ezzouar, Cité des 200 logements Bt 4`,
    name: 'Amine Benali',
    address: 'Cité des 200 logements Bt 4',
    yes: 'oui',
    recapHead: 'Voici le récapitulatif de votre commande',
    placedMark: 'est bien enregistrée',
    context: 'fr',
  },
  ar: {
    label: 'Algerian darija in Arabic letters',
    open: (_what, phone = PHONE) => `السلام عليكم خويا، نحب نطلب. أمين بن علي، ${phone}، الجزائر، باب الزوار، حي 200 مسكن عمارة 4`,
    name: 'أمين بن علي',
    address: 'حي 200 مسكن عمارة 4',
    yes: 'ايه',
    recapHead: 'هذا ملخص الطلبية:',
    placedMark: 'تم تسجيل طلبيتك',
    context: 'ar',
  },
  msa: {
    label: 'standard Arabic (fus-ha)',
    open: (_what, phone = PHONE) => `مرحباً، أريد أن أطلب هذا المنتج من فضلك. الاسم: أمين بن علي، الهاتف: ${phone}، الولاية: الجزائر، البلدية: باب الزوار، العنوان: حي 200 مسكن عمارة 4`,
    name: 'أمين بن علي',
    address: 'حي 200 مسكن عمارة 4',
    yes: 'نعم',
    recapHead: 'هذا ملخص الطلب:',
    placedMark: 'تم تسجيل طلبك',
    context: 'ar',
  },
  arabizi: {
    label: 'Algerian darija in Latin letters (arabizi)',
    open: (what, phone = PHONE) => `salam khouya, nheb ncommandi ${what}. smiti Amine Benali, ${phone}, Alger, Bab Ezzouar, cité 200 logements bt 4`,
    name: 'Amine Benali',
    address: 'cité 200 logements bt 4',
    yes: 'ih',
    recapHead: 'Hada récap ta3 la commande:',
    placedMark: 'tsajlet',
    context: 'arabizi',
  },
  en: {
    label: 'English',
    open: (what, phone = PHONE) => `Hello, I would like to order ${what} please. My name is Amine Benali, my phone is ${phone}, Alger, Bab Ezzouar, cité 200 logements Bt 4`,
    name: 'Amine Benali',
    address: 'cité 200 logements Bt 4',
    yes: 'yes',
    recapHead: 'Here is your order summary:',
    placedMark: 'is confirmed',
    context: 'en',
  },
};
type Item = { productId: string; variantId?: string; quantity: number };
const orderArgs = (lang: Lang, items: Item[], over: Record<string, unknown> = {}) => ({ clientName: LANG[lang].name, clientPhone: PHONE, wilayaId: 16, communeName: 'Bab Ezzouar', address: LANG[lang].address, items, customerConfirmed: false, ...over });
/** The model's decision of an order turn: it calls create_order with these values (and writes nothing itself). */
const orderCall = (lang: Lang, items: Item[], over: Record<string, unknown> = {}): FakeScript[] => [{ toolCalls: [{ name: 'create_order', args: orderArgs(lang, items, over) }] }, { reply: '', intent: 'SALE' }];
/** The model's JSON answer with its sentence (after a tool answered). */
const sentence = (reply: string, over: Record<string, unknown> = {}): FakeScript => ({ object: { reply, status: 'OK', intent: 'SALE', productCards: [], recommendations: [], confidence: 0.9, ...over } });

const money = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const plain = (t: string) => t.replace(/[\u00a0\u202f\u200e\u200f\u2066-\u2069]/g, (c) => (c === '\u00a0' || c === '\u202f' ? ' ' : ''));
const q = (t: string | null | undefined) => `« ${plain(t ?? '').trim()} »`;
const setUp = (what: string, got: unknown): never => {
  throw new Error(`TEST SET-UP (not a product result): ${what} — got ${typeof got === 'string' ? got : JSON.stringify(got)}`.slice(0, 900));
};
const mustBeRecap = (t: Turn) => (t.result?.error?.code === 'CONFIRMATION_REQUIRED' && t.result.recapToShow === true && t.text ? t : setUp('the scripted create_order should have given a recap', t.result ?? t.text));
const ordersOf = (s: Shop) => db.order.findMany({ where: { workspaceId: s.owner.workspaceId }, include: { items: true }, orderBy: [{ createdAt: 'asc' }, { number: 'asc' }] });
/** The customer answers yes to the recap: the server places the order (no model call). Returns the turn and the new order. */
const confirm = async (s: Shop, chat: Chat, yes = 'oui') => {
  const before = (await ordersOf(s)).length;
  const t = await chat.say(yes);
  const orders = await ordersOf(s);
  if (orders.length !== before + 1) setUp(`« ${yes} » after the recap should have placed one order`, t.text || t.result);
  return { turn: t, order: orders.at(-1)! };
};
/** Recap then yes, in French, for one product: the usual way to get an AI order in these cases. */
const placeOrder = async (s: Shop, chat: Chat, items: Item[], what = 'la robe satin bordeaux', over: Record<string, unknown> = {}, phone = PHONE) => {
  mustBeRecap(await chat.say(LANG.fr.open(what, phone), orderCall('fr', items, { clientPhone: phone, ...over })));
  return confirm(s, chat);
};
const unfinished = async (s: Shop, query = '') => (await s.owner.get(`/orders/unfinished${query}`).expect(200)).body.data as any[];
const REASON: Record<string, string> = { cart: '« cart » (product chosen, order not finished)', out_of_stock: '« out_of_stock » (out of stock)', contact: '« contact » (number left)' };
const rowText = (r: any) =>
  `reason ${REASON[r.reason] ?? r.reason}, status ${r.status}, products [${(r.items as any[]).map((i) => `${i.quantity} × ${i.name}${i.variantName ? ` (${i.variantName})` : ''}${i.missing ? ` — missing, ${i.available} left` : ''}`).join('; ') || 'none'}], customer ${r.customer?.name ?? '?'} ${r.customer?.phone ?? 'no phone'}, recap shown: ${r.recapShown ? 'yes' : 'no'}`;
const rowsText = (rows: any[]) => (rows.length ? rows.map((r, i) => `row ${i + 1}: ${rowText(r)}`).join(' | ') : 'no row');
const reserved = async (s: Shop, productId: string) => (await s.owner.get(`/products/${productId}`).expect(200)).body.data.stockDetail.reserved as number;
const stockOf = async (productId: string) => (await db.product.findUniqueOrThrow({ where: { id: productId } })).stock;
const templateOf = (m: { payload: unknown }) => (m.payload as { templateKey?: string } | null)?.templateKey ?? null;
const runReminders = async (s: Shop) => {
  const sent = await app.app.get(CartReminderService).run();
  await work(app, [s.owner.workspaceId]);
  return sent;
};
const save = (rec: Recorder, chat: Chat, label = 'conversation') => rec.attach(label, chat.transcript());

// --- A. the delay sentence of a product sold out of stock (client row 45, point 1.1) -----------------------------------------------
/** A sentence that says the delivery may take longer than usual (never the normal « Délai de livraison : 2 à 5 jours »). */
const LONGER = /plus\s+de\s+temps|plus\s+longue?|retard|longer|(?<![a-z])delay(?![a-z])|t3att?[ae]l|يتعطل|تتعطل|تعطل|تأخير|يتأخر|تتأخر|وقتا?\s+أطول/iu;
const delayLines = (text: string) => plain(text).split('\n').filter((l) => LONGER.test(l));
const POINT_45 = 'row 45 · PV-03 D1';
const SPEC_45 = '00-known-points.md §1.1 — PV-03 D1 (corrected 20/12). Note: docs/specs/03-functional-modules.md rows L45 and 02/12 « row 45 » still ask for the sentence in the recap and the confirmation.';
/** PV-03 D1, word for word. */
const EXPECTED_45 = 'The message about a longer delivery is removed everywhere, including the recap and the confirmation; the AI treats the product like the others; the rest of the reply does not change.';
const HOW_LANGUAGE = 'The server writes in the language of the customer\'s own messages (the agent has no forced language)';

const delayCase = (id: string, lang: Lang, moment: 'recap' | 'confirmation') => {
  const L = LANG[lang];
  wfCase(
    {
      id, area: 'ai', kind: 'bug', point: POINT_45,
      title: `Product sold out of stock — ${moment}, ${L.label}: no sentence about a delay`,
      factors: { language: L.label, moment, product: 'simple, « vendre en rupture » ON', stock: '0, 1 unit ordered (every unit beyond the stock)', delivery: 'home, Alger' },
      steps: [
        'A shop with one product « Veste en jean » (3 000 DA), stock 0, « Accepter les commandes en rupture de stock » switched on',
        `${HOW_LANGUAGE}: the customer writes in ${L.label}: ${q(L.open('1 Veste en jean'))}`,
        'The AI model\'s decision is scripted: it calls create_order with 1 Veste en jean and the customer\'s details; the server writes the recap',
        ...(moment === 'confirmation' ? [`The customer answers ${q(L.yes)}; the server places the order and writes the confirmation (no model call)`] : []),
        `Read the ${moment} the customer received`,
      ],
      expected: `${EXPECTED_45} Checked here: the ${moment}.`,
      spec: SPEC_45,
    },
    async (rec) => {
      const s = await openShop(app);
      const veste = await createProduct(s.owner, { name: 'Veste en jean', price: 3000, stock: 0, sellOutOfStock: true });
      const chat = new Chat(app, s);
      const recap = mustBeRecap(await chat.say(L.open('1 Veste en jean'), orderCall(lang, [{ productId: veste.id, quantity: 1 }])));
      let text = recap.text;
      if (moment === 'confirmation') text = (await confirm(s, chat, L.yes)).turn.text;
      save(rec, chat);
      const language = ((await chat.conversation()).context as { lastLanguage?: string } | null)?.lastLanguage;
      const mark = moment === 'recap' ? L.recapHead : L.placedMark;
      if (language !== L.context || !text.includes(mark)) setUp(`the server text should be in ${L.label} (context language ${L.context}, wording « ${mark} »)`, `${language} / ${text}`);
      const found = delayLines(text);
      rec.seen(`${moment} received (${L.label}): ${q(text)}`);
      rec.seen(found.length ? `delay sentence found in the ${moment}: ${found.map(q).join(' ')}` : `no delay sentence in the ${moment}`);
      expect(found).toEqual([]);
    },
  );
};
describe('A. row 45 — delay sentence of a product sold out of stock', () => {
  delayCase('AIS-001', 'fr', 'recap');
  delayCase('AIS-002', 'fr', 'confirmation');
  delayCase('AIS-003', 'ar', 'recap');
  delayCase('AIS-004', 'ar', 'confirmation');
  delayCase('AIS-005', 'msa', 'recap');
  delayCase('AIS-006', 'msa', 'confirmation');
  delayCase('AIS-007', 'arabizi', 'recap');
  delayCase('AIS-008', 'arabizi', 'confirmation');
  delayCase('AIS-009', 'en', 'recap');
  delayCase('AIS-010', 'en', 'confirmation');

  wfCase(
    {
      id: 'AIS-011', area: 'ai', kind: 'bug', point: POINT_45,
      title: 'Two products, only one sold beyond its stock — recap and confirmation, French: no sentence about a delay',
      factors: { language: 'French', moment: 'recap + confirmation', product: '2 products: one in stock, one « vendre en rupture » ON at stock 0', stock: 'part of the order beyond the stock', delivery: 'home, Alger' },
      steps: [
        'A shop with « Robe satin bordeaux » (4 500 DA, 5 in stock) and « Veste en jean » (3 000 DA, stock 0, « vendre en rupture » on)',
        `The customer writes in French: ${q(LANG.fr.open('1 robe satin bordeaux et 1 veste en jean'))}`,
        'The AI model\'s decision is scripted: create_order with both products; the server writes the recap',
        'The customer answers « oui »; the server writes the confirmation',
      ],
      expected: `${EXPECTED_45} Checked here: the recap and the confirmation of an order where only one of the two products is beyond its stock (the code has a second wording for it: « Une partie de la commande … »).`,
      spec: SPEC_45,
    },
    async (rec) => {
      const s = await openShop(app);
      const robe = await createProduct(s.owner, { name: 'Robe satin bordeaux', price: 4500, stock: 5 });
      const veste = await createProduct(s.owner, { name: 'Veste en jean', price: 3000, stock: 0, sellOutOfStock: true });
      const chat = new Chat(app, s);
      const recap = mustBeRecap(await chat.say(LANG.fr.open('1 robe satin bordeaux et 1 veste en jean'), orderCall('fr', [{ productId: robe.id, quantity: 1 }, { productId: veste.id, quantity: 1 }])));
      const done = await confirm(s, chat);
      save(rec, chat);
      const inRecap = delayLines(recap.text);
      const inConfirmation = delayLines(done.turn.text);
      rec.seen(`recap received: ${q(recap.text)}`);
      rec.seen(`confirmation received: ${q(done.turn.text)}`);
      rec.seen(`delay sentence — recap: ${inRecap.length ? inRecap.map(q).join(' ') : 'none'}; confirmation: ${inConfirmation.length ? inConfirmation.map(q).join(' ') : 'none'}`);
      expect([...inRecap, ...inConfirmation]).toEqual([]);
    },
  );

  wfCase(
    {
      id: 'AIS-012', area: 'ai', kind: 'bug', point: POINT_45,
      title: 'One product, some units in stock and some beyond (2 in stock, 5 ordered) — recap and confirmation, darija: no sentence about a delay',
      factors: { language: 'Algerian darija in Arabic letters', moment: 'recap + confirmation', product: 'simple, « vendre en rupture » ON', stock: '2 in stock, 5 ordered (3 units beyond the stock)', delivery: 'home, Alger' },
      steps: [
        'A shop with « Veste en jean » (3 000 DA), stock 2, « vendre en rupture » on',
        `The customer writes in darija (Arabic letters): ${q(LANG.ar.open(''))}`,
        'The AI model\'s decision is scripted: create_order with 5 Veste en jean; the server writes the recap',
        'The customer answers « ايه »; the server writes the confirmation',
      ],
      expected: `${EXPECTED_45} Checked here: the recap and the confirmation of an order where some units only are beyond the stock (the client saw « جزء من الطلبية يمكن يتعطل شوية في التوصيل » on 17/12).`,
      spec: SPEC_45,
    },
    async (rec) => {
      const s = await openShop(app);
      const veste = await createProduct(s.owner, { name: 'Veste en jean', price: 3000, stock: 2, sellOutOfStock: true });
      const chat = new Chat(app, s);
      const recap = mustBeRecap(await chat.say(LANG.ar.open(''), orderCall('ar', [{ productId: veste.id, quantity: 5 }])));
      const done = await confirm(s, chat, LANG.ar.yes);
      save(rec, chat);
      const inRecap = delayLines(recap.text);
      const inConfirmation = delayLines(done.turn.text);
      rec.seen(`recap received: ${q(recap.text)}`);
      rec.seen(`confirmation received: ${q(done.turn.text)}`);
      rec.seen(`delay sentence — recap: ${inRecap.length ? inRecap.map(q).join(' ') : 'none'}; confirmation: ${inConfirmation.length ? inConfirmation.map(q).join(' ') : 'none'}`);
      expect([...inRecap, ...inConfirmation]).toEqual([]);
    },
  );

  wfCase(
    {
      id: 'AIS-013', area: 'ai', kind: 'workflow',
      title: 'Control: the same product with enough stock — no delay sentence, the order is placed',
      factors: { language: 'French', moment: 'recap + confirmation', product: 'simple, « vendre en rupture » ON', stock: '5 in stock, 1 ordered', delivery: 'home, Alger' },
      steps: [
        'A shop with « Veste en jean » (3 000 DA), stock 5, « vendre en rupture » on',
        `The customer writes in French: ${q(LANG.fr.open('1 Veste en jean'))}`,
        'The AI model\'s decision is scripted: create_order with 1 Veste en jean; the server writes the recap',
        'The customer answers « oui »; the server writes the confirmation',
      ],
      expected: 'No sentence about a longer delay in the recap nor in the confirmation; the confirmation gives the normal delivery time; one order is created.',
      spec: 'docs/specs/03-functional-modules.md row L45 (the sentence is only for units beyond the stock); 04-business-rules.md §5 « AI order »',
    },
    async (rec) => {
      const s = await openShop(app);
      const veste = await createProduct(s.owner, { name: 'Veste en jean', price: 3000, stock: 5, sellOutOfStock: true });
      const chat = new Chat(app, s);
      const recap = mustBeRecap(await chat.say(LANG.fr.open('1 Veste en jean'), orderCall('fr', [{ productId: veste.id, quantity: 1 }])));
      const done = await confirm(s, chat);
      save(rec, chat);
      rec.seen(`recap received: ${q(recap.text)}`);
      rec.seen(`confirmation received: ${q(done.turn.text)}`);
      rec.seen(`order ${done.order.number} created, status ${done.order.status}`);
      expect([...delayLines(recap.text), ...delayLines(done.turn.text)]).toEqual([]);
      expect(plain(done.turn.text)).toContain('Délai de livraison : 2 à 5 jours.');
    },
  );
});

// --- B. stock at the recap ----------------------------------------------------------------------------------------------------------
describe('B. stock checked when the AI takes the order', () => {
  wfCase(
    {
      id: 'AIS-014', area: 'ai', kind: 'workflow',
      title: 'Quantity above the stock, « vendre en rupture » OFF: no recap, no order, the row « out of stock » with asked / left',
      factors: { language: 'French', product: 'simple, « vendre en rupture » OFF', stock: '2 in stock, 5 asked', delivery: 'home, Alger', source: 'AI chat' },
      steps: [
        'A shop with « Robe satin bordeaux » (4 500 DA), stock 2, « vendre en rupture » off',
        `The customer writes: ${q(LANG.fr.open('5 robes satin bordeaux'))}`,
        'The AI model\'s decision is scripted: create_order with 5 robes. The server checks the stock and answers the model',
        'The model\'s sentence is scripted as the server tells it (« offer what is available »): « Il ne reste que 2 Robe satin bordeaux en stock. Voulez-vous que je vous en mette 2 ? »',
        'Read what the customer received, the orders, and « Commandes non finalisées »',
      ],
      expected: 'The server refuses the order for lack of stock and gives 2 as what is left. The customer receives no recap and no confirmation, only the sentence that 2 are left. No order is created. « Commandes non finalisées » shows one open row, reason « out of stock », with the product, 5 asked and 2 left, and the customer\'s phone.',
      spec: 'docs/specs/04-business-rules.md §3 « Order created » (available = stock − held, else ORDER_INSUFFICIENT_STOCK) and §5 « AI order »; 03-functional-modules.md ORD-13',
    },
    async (rec) => {
      const s = await openShop(app);
      const robe = await createProduct(s.owner, { name: 'Robe satin bordeaux', price: 4500, stock: 2 });
      const chat = new Chat(app, s);
      const t = await chat.say(LANG.fr.open('5 robes satin bordeaux'), [{ toolCalls: [{ name: 'create_order', args: orderArgs('fr', [{ productId: robe.id, quantity: 5 }]) }] }, sentence('Il ne reste que 2 Robe satin bordeaux en stock. Voulez-vous que je vous en mette 2 ?')]);
      save(rec, chat);
      const rows = await unfinished(s);
      const orders = await ordersOf(s);
      rec.seen(`server answer to the order: ${t.result?.error?.code ?? JSON.stringify(t.result)}, left: ${t.result?.error?.available}`);
      rec.seen(`customer received (model's sentence, checked by the server): ${q(t.sent.map((m) => m.text).join(' / '))}`);
      rec.seen(`orders created: ${orders.length}; « Commandes non finalisées »: ${rowsText(rows)}`);
      expect(t.result).toMatchObject({ ok: false, error: { code: 'ORDER_INSUFFICIENT_STOCK', available: 2 } });
      expect(orders).toHaveLength(0);
      expect(t.text).not.toContain('Répondez « oui »');
      expect(t.text).toContain('2');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ reason: 'out_of_stock', status: 'open', customer: { phone: PHONE } });
      expect(rows[0].items).toEqual([expect.objectContaining({ productId: robe.id, quantity: 5, missing: true, available: 2 })]);
    },
  );

  wfCase(
    {
      id: 'AIS-015', area: 'ai', kind: 'workflow',
      title: 'Stock 0, « vendre en rupture » OFF: the customer is told it is finished, no order, the row « out of stock »',
      factors: { language: 'French', product: 'simple, « vendre en rupture » OFF', stock: '0', delivery: 'home, Alger', source: 'AI chat' },
      steps: [
        'A shop with « Sac cuir noir » (6 200 DA), stock 0, « vendre en rupture » off',
        `The customer writes: ${q(LANG.fr.open('le sac cuir noir'))}`,
        'The AI model\'s decision is scripted: create_order with 1 sac. The server checks the stock and answers the model',
        'The model\'s sentence is scripted as the server tells it (« say plainly it cannot be ordered »): « Désolé, le Sac cuir noir est en rupture de stock, il ne peut pas être commandé pour le moment. Voulez-vous voir nos autres produits ? »',
      ],
      expected: 'The server refuses the order (0 left). The customer is told the product is finished — no recap, no « noté », no confirmation. No order is created. « Commandes non finalisées » shows one open row, reason « out of stock », with the product (1 asked, 0 left).',
      spec: '00-known-points.md §1.1 (« option off = say the product is finished »); docs/specs/04-business-rules.md §5 « AI order » (R10-2); 03-functional-modules.md ORD-13',
    },
    async (rec) => {
      const s = await openShop(app);
      const sac = await createProduct(s.owner, { name: 'Sac cuir noir', price: 6200, stock: 0 });
      const chat = new Chat(app, s);
      const t = await chat.say(LANG.fr.open('le sac cuir noir'), [{ toolCalls: [{ name: 'create_order', args: orderArgs('fr', [{ productId: sac.id, quantity: 1 }]) }] }, sentence('Désolé, le Sac cuir noir est en rupture de stock, il ne peut pas être commandé pour le moment. Voulez-vous voir nos autres produits ?')]);
      save(rec, chat);
      const rows = await unfinished(s);
      const orders = await ordersOf(s);
      const made = t.calls.filter((c) => c.name === 'create_order');
      rec.seen(made.length ? `server answer to the order: ${made.at(-1)!.result?.error?.code ?? JSON.stringify(made.at(-1)!.result)}, left: ${made.at(-1)!.result?.error?.available}` : `the server did not run the AI's order at all: the order tool is not offered to the AI when the product asked is gone (tools the server ran itself: ${t.calls.map((c) => c.name).join(', ') || 'none'})`);
      rec.seen(`customer received (model's sentence, checked by the server): ${q(t.sent.map((m) => m.text).join(' / '))}`);
      rec.seen(`orders created: ${orders.length}; « Commandes non finalisées »: ${rowsText(rows)}`);
      // how the server refused: the order tool answered « not enough stock », or the server did not let the AI use it at all for a product that is gone
      expect(made.map((c) => c.result?.error?.code)).toEqual(made.map(() => 'ORDER_INSUFFICIENT_STOCK'));
      expect(orders).toHaveLength(0);
      expect(t.text).toContain('rupture de stock');
      expect(t.text).not.toContain('Répondez « oui »');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ reason: 'out_of_stock', status: 'open' });
      expect(rows[0].items).toEqual([expect.objectContaining({ productId: sac.id, quantity: 1, missing: true, available: 0 })]);
    },
  );

  wfCase(
    {
      id: 'AIS-016', area: 'ai', kind: 'workflow',
      title: 'Every unit is held by another customer\'s open order: the AI order is refused, nothing is taken from that order',
      factors: { language: 'French', product: 'simple, « vendre en rupture » OFF', stock: '2 in stock, both reserved by an order « Nouvelle » of the team', delivery: 'home, Alger', source: 'AI chat' },
      steps: [
        'A shop with « Robe satin bordeaux », stock 2',
        'The team creates by hand an order of 2 robes for another customer, status « Nouvelle » (the 2 units are reserved, the stock stays 2)',
        `A customer writes on Messenger: ${q(LANG.fr.open('1 robe satin bordeaux'))}`,
        'The AI model\'s decision is scripted: create_order with 1 robe; its sentence after the refusal is scripted: « Désolé, la Robe satin bordeaux est en rupture de stock pour le moment. Voulez-vous voir nos autres produits ? »',
      ],
      expected: 'The server refuses the order: 0 unit is free (stock 2 − 2 reserved). No recap, no second order; the first order keeps its 2 units. « Commandes non finalisées » shows a row « out of stock » for the customer (1 asked, 0 left).',
      spec: 'docs/specs/04-business-rules.md §3 « Order created » (available = stock − what the other `new` orders hold); 03-functional-modules.md ORD-13',
    },
    async (rec) => {
      const s = await openShop(app);
      const robe = await createProduct(s.owner, { name: 'Robe satin bordeaux', price: 4500, stock: 2 });
      await postOrder(s.owner, orderBody(robe.id, { items: [{ productId: robe.id, quantity: 2 }], client: { name: 'Lina Haddad', phone: '0661000001' } })).expect(201);
      const before = { stock: await stockOf(robe.id), reserved: await reserved(s, robe.id) };
      const chat = new Chat(app, s);
      const t = await chat.say(LANG.fr.open('1 robe satin bordeaux'), [{ toolCalls: [{ name: 'create_order', args: orderArgs('fr', [{ productId: robe.id, quantity: 1 }]) }] }, sentence('Désolé, la Robe satin bordeaux est en rupture de stock pour le moment. Voulez-vous voir nos autres produits ?')]);
      save(rec, chat);
      const rows = await unfinished(s);
      const orders = await ordersOf(s);
      rec.seen(`before the chat: stock ${before.stock}, reserved ${before.reserved}`);
      const made = t.calls.filter((c) => c.name === 'create_order');
      rec.seen(made.length ? `server answer to the order: ${made.at(-1)!.result?.error?.code ?? JSON.stringify(made.at(-1)!.result)}, left: ${made.at(-1)!.result?.error?.available}` : `the server did not run the AI's order at all: the order tool is not offered to the AI when the product asked is gone (tools the server ran itself: ${t.calls.map((c) => c.name).join(', ') || 'none'})`);
      rec.seen(`customer received (model's sentence, checked by the server): ${q(t.sent.map((m) => m.text).join(' / '))}`);
      rec.seen(`orders in the shop: ${orders.map((o) => `${o.number} (${o.source}, ${o.status})`).join(', ')}; reserved now ${await reserved(s, robe.id)}; « Commandes non finalisées »: ${rowsText(rows)}`);
      expect(before).toEqual({ stock: 2, reserved: 2 });
      // how the server refused: the order tool answered « not enough stock », or the server did not let the AI use it at all for a product that is gone
      expect(made.map((c) => c.result?.error?.code)).toEqual(made.map(() => 'ORDER_INSUFFICIENT_STOCK'));
      expect(orders).toHaveLength(1);
      expect(t.text).not.toContain('Répondez « oui »');
      expect(rows.filter((r) => r.conversationId === chat.conversationId)).toEqual([expect.objectContaining({ reason: 'out_of_stock', items: [expect.objectContaining({ productId: robe.id, quantity: 1, missing: true, available: 0 })] })]);
    },
  );

  wfCase(
    {
      id: 'AIS-017', area: 'ai', kind: 'workflow',
      title: 'A size is out while another size is in stock: the size asked is refused, the other one is proposed and can be ordered',
      factors: { language: 'French', product: 'with variants (M: 0 in stock, L: 3 in stock), « vendre en rupture » OFF', stock: 'variant asked at 0', delivery: 'home, Alger', source: 'AI chat' },
      steps: [
        'A shop with « Robe kabyle » in two sizes: M (5 000 DA, stock 0) and L (5 200 DA, stock 3)',
        `The customer writes: ${q(LANG.fr.open('la robe kabyle taille M'))}`,
        'The AI model\'s decision is scripted: create_order with size M. The server answers the model; its sentence is scripted: « La taille M n\'est plus disponible. Il reste la taille L à 5 200 DA, voulez-vous la prendre ? »',
        'The customer writes « d\'accord, je prends la taille L »; the model\'s decision is scripted: create_order with size L',
      ],
      expected: 'Size M: the server refuses (0 left) and names size L (3) as the other choice; no recap, no order; a row « out of stock » with Robe kabyle (M). Size L: the server writes a recap for « Robe kabyle (L) » at 5 200 DA; still no order before the customer says yes.',
      spec: 'docs/specs/04-business-rules.md §3 (variant products: stock at variant level) and §5 « AI order » (R8-3, R10-2); 03-functional-modules.md ORD-13',
    },
    async (rec) => {
      const s = await openShop(app);
      const robe = await createProduct(s.owner, { name: 'Robe kabyle', price: 5000, variants: [{ name: 'M', price: 5000, stock: 0 }, { name: 'L', price: 5200, stock: 3 }] });
      const variants = await db.productVariant.findMany({ where: { productId: robe.id } });
      const m = variants.find((v) => v.name === 'M')!;
      const l = variants.find((v) => v.name === 'L')!;
      const chat = new Chat(app, s);
      const first = await chat.say(LANG.fr.open('la robe kabyle taille M'), [{ toolCalls: [{ name: 'create_order', args: orderArgs('fr', [{ productId: robe.id, variantId: m.id, quantity: 1 }]) }] }, sentence('La taille M n\'est plus disponible. Il reste la taille L à 5 200 DA, voulez-vous la prendre ?')]);
      const rowsAfterM = await unfinished(s);
      const second = await chat.say('d\'accord, je prends la taille L', orderCall('fr', [{ productId: robe.id, variantId: l.id, quantity: 1 }]));
      save(rec, chat);
      const rowsAfterL = await unfinished(s);
      rec.seen(`size M — server answer: ${first.result?.error?.code}, left ${first.result?.error?.available}, other sizes given to the model: ${JSON.stringify((first.result?.error?.otherVariants ?? []).map((v: any) => `${v.name}: ${v.available}`))}`);
      rec.seen(`size M — customer received (model's sentence): ${q(first.text)}; rows: ${rowsText(rowsAfterM)}`);
      rec.seen(`size L — customer received (server recap): ${q(second.text)}`);
      rec.seen(`size L — rows after the recap: ${rowsText(rowsAfterL)}; orders created: ${(await ordersOf(s)).length}`);
      expect(first.result).toMatchObject({ ok: false, error: { code: 'ORDER_INSUFFICIENT_STOCK', variant: 'M', available: 0, otherVariants: [expect.objectContaining({ name: 'L', available: 3 })] } });
      expect(rowsAfterM).toEqual([expect.objectContaining({ reason: 'out_of_stock', items: [expect.objectContaining({ productId: robe.id, variantName: 'M', missing: true, available: 0 })] })]);
      expect(second.result).toMatchObject({ error: { code: 'CONFIRMATION_REQUIRED' }, recapToShow: true });
      expect(plain(second.text)).toContain('- 1 × Robe kabyle (L) : 5 200 DA');
      expect(await ordersOf(s)).toHaveLength(0);
    },
  );
});

// --- C. the pack at the recap (client row 86, open question 4.4) -------------------------------------------------------------------
type PackShop = Shop & { robe: { id: string }; ceinture: { id: string }; rule: { id: string } };
const packShop = async (): Promise<PackShop> => {
  const s = await openShop(app);
  const robe = await createProduct(s.owner, { name: 'Robe satin bordeaux', price: 4500, stock: 9 });
  const ceinture = await createProduct(s.owner, { name: 'Ceinture dorée', price: 1500, stock: 9 });
  const rule = (await s.owner.post('/recommendations', { productId: robe.id, recommendedId: ceinture.id, type: 'bundle', discount: 300 }).expect(201)).body.data;
  return { ...s, robe, ceinture, rule };
};
const packLine = (text: string) => plain(text).split('\n').find((l) => l.includes('🎁')) ?? null;
const PACK_STEPS = ['A shop with « Robe satin bordeaux » (4 500 DA) and « Ceinture dorée » (1 500 DA), both in stock, and a pack rule: the two together = 300 DA off'];
const SPEC_PACK = 'docs/specs/03-functional-modules.md row 13/12 « Packs at the order recap » (client row 86, PV-DJABER-02 R8); 13-acceptance-tests.md AT-REC-04';

describe('C. pack at the recap', () => {
  wfCase(
    {
      id: 'AIS-018', area: 'ai', kind: 'works', point: 'row 86',
      title: 'The recap of one product of a pack offers the other one with its reduced price',
      factors: { language: 'French', product: 'pack of 2 products (300 DA off)', stock: 'both in stock', moment: 'first recap of the conversation', delivery: 'home, Alger' },
      steps: [...PACK_STEPS, `The customer writes: ${q(LANG.fr.open('la robe satin bordeaux'))}`, 'The AI model\'s decision is scripted: create_order with 1 robe; the server writes the recap'],
      expected: 'The recap ends with the line « 🎁 Pack « Robe satin bordeaux + Ceinture dorée » : ajoutez Ceinture dorée pour 1 200 DA au lieu de 1 500 DA. Écrivez « pack » pour l’ajouter. » placed right before « Répondez « oui » … ». The total of the recap is still the robe alone. Nothing is ordered yet.',
      spec: SPEC_PACK,
    },
    async (rec) => {
      const s = await packShop();
      const chat = new Chat(app, s);
      const recap = mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      save(rec, chat);
      const lines = plain(recap.text).split('\n');
      rec.seen(`recap received: ${q(recap.text)}`);
      rec.seen(`pack line: ${q(packLine(recap.text) ?? 'none')}`);
      // Houssem 31/12: the pack is named by its two products
      expect(lines.at(-2)).toBe('🎁 Pack « Robe satin bordeaux + Ceinture dorée » : ajoutez Ceinture dorée pour 1 200 DA au lieu de 1 500 DA. Écrivez « pack » pour l’ajouter.');
      expect(lines.at(-1)).toContain('Répondez « oui »');
      expect(plain(recap.text)).toContain(`Total : ${plain(money(4500 + s.fee.home))} DA`);
      expect(await ordersOf(s)).toHaveLength(0);
    },
  );

  wfCase(
    {
      id: 'AIS-019', area: 'ai', kind: 'works', point: 'row 86',
      title: 'Pack accepted: a new recap with both products and the discount, then the order holds both with the discount',
      factors: { language: 'French', product: 'pack of 2 products (300 DA off)', stock: 'both in stock', answer: '« pack » then « oui »', delivery: 'home, Alger' },
      steps: [...PACK_STEPS, 'The customer orders 1 robe (model\'s decision scripted: create_order); the recap offers the pack', 'The customer writes « pack »', 'The customer writes « oui »'],
      expected: '« pack »: nothing is ordered yet; a new recap shows both products, the line « Remise pack (Robe satin bordeaux + Ceinture dorée) : -300 DA » and the new total (4 500 + 1 500 − 300 + delivery). « oui »: one order with the robe and the ceinture, discount 300 DA, total = 5 700 DA + delivery fee; the confirmation shows the discount.',
      spec: SPEC_PACK,
    },
    async (rec) => {
      const s = await packShop();
      const chat = new Chat(app, s);
      mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      const withPack = await chat.say('pack');
      const ordersBeforeYes = (await ordersOf(s)).length;
      const yes = await chat.say('oui');
      save(rec, chat);
      const orders = await ordersOf(s);
      rec.seen(`after « pack », customer received: ${q(withPack.text)} (model called ${withPack.modelCalls} time(s))`);
      rec.seen(`after « oui », customer received: ${q(yes.text)}`);
      rec.seen(`orders: ${orders.map((o) => `${o.number}: ${o.items.map((i) => `${i.quantity} × ${i.productName}`).join(' + ')}, subtotal ${o.subtotal}, discount ${o.discount}, delivery ${o.deliveryFee}, total ${o.total}`).join(' | ') || 'none'}`);
      expect(ordersBeforeYes).toBe(0);
      expect(plain(withPack.text)).toContain('- 1 × Robe satin bordeaux : 4 500 DA');
      expect(plain(withPack.text)).toContain('- 1 × Ceinture dorée : 1 500 DA');
      expect(plain(withPack.text)).toContain('Remise pack (Robe satin bordeaux + Ceinture dorée) : -300 DA');
      expect(plain(withPack.text)).toContain(`Total : ${money(5700 + s.fee.home)} DA`);
      expect(orders).toHaveLength(1);
      expect(orders[0]).toMatchObject({ subtotal: 6000, discount: 300, deliveryFee: s.fee.home, total: 5700 + s.fee.home });
      expect(orders[0]!.items.map((i) => i.productId).sort()).toEqual([s.robe.id, s.ceinture.id].sort());
      expect(plain(yes.text)).toContain('Remise pack (Robe satin bordeaux + Ceinture dorée) : -300 DA');
    },
  );

  wfCase(
    {
      id: 'AIS-020', area: 'ai', kind: 'works', point: 'row 86',
      title: 'Pack refused: the recap comes back without it, then the order holds the first product only, with no discount',
      factors: { language: 'French', product: 'pack of 2 products (300 DA off)', stock: 'both in stock', answer: '« non » then « oui »', delivery: 'home, Alger' },
      steps: [...PACK_STEPS, 'The customer orders 1 robe (model\'s decision scripted: create_order); the recap offers the pack', 'The customer writes « non »', 'The customer writes « oui »'],
      expected: '« non » refuses the pack, not the order: the answer starts with « D’accord, sans le pack. » and shows the recap again without the ceinture. « oui »: one order with the robe only, no discount, total = 4 500 DA + delivery fee.',
      spec: SPEC_PACK,
    },
    async (rec) => {
      const s = await packShop();
      const chat = new Chat(app, s);
      mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      const no = await chat.say('non');
      const yes = await chat.say('oui');
      save(rec, chat);
      const orders = await ordersOf(s);
      rec.seen(`after « non », customer received: ${q(no.text)}`);
      rec.seen(`after « oui », customer received: ${q(yes.text)}`);
      rec.seen(`orders: ${orders.map((o) => `${o.number}: ${o.items.map((i) => `${i.quantity} × ${i.productName}`).join(' + ')}, discount ${o.discount}, total ${o.total}`).join(' | ') || 'none'}`);
      expect(plain(no.text).split('\n')[0]).toBe('D’accord, sans le pack.');
      expect(no.text).not.toContain('Ceinture');
      expect(no.text).toContain('Répondez « oui »');
      expect(orders).toHaveLength(1);
      expect(orders[0]).toMatchObject({ subtotal: 4500, discount: 0, total: 4500 + s.fee.home });
      expect(orders[0]!.items.map((i) => i.productId)).toEqual([s.robe.id]);
    },
  );

  wfCase(
    {
      id: 'AIS-021', area: 'ai', kind: 'question', point: '4.4',
      title: 'Pack offer — does it come back on a second recap of the same order (the customer changes the quantity)?',
      factors: { language: 'French', product: 'pack of 2 products', moment: 'second recap, same order being taken, a few seconds later', answer: 'the first recap was neither confirmed nor refused' },
      steps: [...PACK_STEPS, 'The customer orders 1 robe (create_order scripted): recap n°1', 'The customer writes « finalement mettez-moi 2 robes » (create_order scripted with 2 robes): recap n°2', 'Compare the two recaps'],
      expected: 'Nothing asserted — today\'s behaviour is recorded for the decision 4.4 (once per order or once per conversation).',
      spec: '00-known-points.md §4.4; docs/specs/03-functional-modules.md row 13/12 (« … was never suggested in the conversation »)',
    },
    async (rec) => {
      const s = await packShop();
      const chat = new Chat(app, s);
      const one = mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      const two = await chat.say('finalement mettez-moi 2 robes', orderCall('fr', [{ productId: s.robe.id, quantity: 2 }]));
      save(rec, chat);
      rec.seen(`recap n°1 pack line: ${q(packLine(one.text) ?? 'none')}`);
      rec.seen(`recap n°2 received: ${q(two.text)}`);
      rec.seen(`ANSWER: on the second recap of the same order the pack is ${packLine(two.text) ? 'offered AGAIN' : 'NOT offered again'}.`);
    },
  );

  wfCase(
    {
      id: 'AIS-022', area: 'ai', kind: 'question', point: '4.4',
      title: 'Pack offer — does it come back for a second order in the same conversation (within 2 hours)?',
      factors: { language: 'French', product: 'pack of 2 products', moment: 'second order, same conversation, a few seconds after the first', answer: 'first order placed without the pack (« oui »)' },
      steps: [...PACK_STEPS, 'The customer orders 1 robe: the recap offers the pack; the customer answers « oui » (order placed without the pack)', 'The customer writes « je veux une nouvelle commande : encore 1 robe satin bordeaux » (create_order scripted): a new recap', 'Is the pack offered in the new recap?'],
      expected: 'Nothing asserted — today\'s behaviour is recorded for the decision 4.4.',
      spec: '00-known-points.md §4.4; docs/specs/03-functional-modules.md row 13/12',
    },
    async (rec) => {
      const s = await packShop();
      const chat = new Chat(app, s);
      const one = mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      const first = await confirm(s, chat);
      const two = await chat.say('je veux une nouvelle commande : encore 1 robe satin bordeaux', orderCall('fr', [{ productId: s.robe.id, quantity: 1 }]));
      save(rec, chat);
      rec.seen(`order 1: ${first.order.number}; recap n°1 pack line: ${q(packLine(one.text) ?? 'none')}`);
      rec.seen(`second order — customer received: ${q(two.text)} (server answer: ${two.result?.error?.code ?? JSON.stringify(two.result).slice(0, 200)})`);
      rec.seen(`ANSWER: for a second order in the same conversation, a few seconds later, the pack is ${packLine(two.text) ? 'offered AGAIN' : 'NOT offered again'}.`);
    },
  );

  wfCase(
    {
      id: 'AIS-023', area: 'ai', kind: 'question', point: '4.4',
      title: 'Pack offer — does it come back after the 2-hour lifetime of the recap?',
      factors: { language: 'French', product: 'pack of 2 products', moment: 'same conversation, 2 h 05 after the first recap', answer: 'the first recap was not confirmed' },
      steps: [...PACK_STEPS, 'The customer orders 1 robe: the recap offers the pack; the customer does not answer', '2 h 05 pass (the timestamps of the conversation are moved back)', 'The customer writes « je commande la robe satin bordeaux » again (create_order scripted): a new recap', 'Is the pack offered again? And again 2 h 05 later?'],
      expected: 'Nothing asserted — today\'s behaviour is recorded for the decision 4.4 (« today it can come back every 2 hours »).',
      spec: '00-known-points.md §4.4; docs/specs/03-functional-modules.md row 13/12',
    },
    async (rec) => {
      const s = await packShop();
      const chat = new Chat(app, s);
      const one = mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      await chat.age(125 * MIN);
      const two = await chat.say('je commande la robe satin bordeaux', orderCall('fr', [{ productId: s.robe.id, quantity: 1 }]));
      await chat.age(125 * MIN);
      const three = await chat.say('je commande la robe satin bordeaux', orderCall('fr', [{ productId: s.robe.id, quantity: 1 }]));
      save(rec, chat);
      const impressions = (await db.recommendation.findUniqueOrThrow({ where: { id: s.rule.id } })).impressions;
      rec.seen(`recap n°1 pack line: ${q(packLine(one.text) ?? 'none')}`);
      rec.seen(`2 h 05 later — customer received: ${q(two.text)}`);
      rec.seen(`4 h 10 later — customer received: ${q(three.text)}`);
      rec.seen(`ANSWER: after 2 h 05 the pack is ${packLine(two.text) ? 'offered AGAIN' : 'NOT offered again'}; after another 2 h 05 it is ${packLine(three.text) ? 'offered AGAIN' : 'NOT offered again'}. The pack rule counts ${impressions} display(s) for this one customer.`);
    },
  );

  wfCase(
    {
      id: 'AIS-024', area: 'ai', kind: 'question', point: '4.4',
      title: 'Pack offer — does it come back once the customer has already bought the second product?',
      factors: { language: 'French', product: 'pack of 2 products', moment: 'second order: a few seconds after the first, then 2 h 05 later', answer: 'first order placed WITH the pack (robe + ceinture)' },
      steps: [...PACK_STEPS, 'The customer orders 1 robe, takes the pack (« pack », « oui »): order 1 = robe + ceinture', 'A few seconds later the customer writes « je veux une nouvelle commande : 1 robe satin bordeaux » (create_order scripted)', 'The customer refuses that recap (« non, annulez »). 2 h 05 pass. The customer asks the same new order again (create_order scripted)', 'Is the ceinture offered as a pack again each time?'],
      expected: 'Nothing asserted — today\'s behaviour is recorded for the decision 4.4 (meeting 16/12: « not again once the second product is ordered »).',
      spec: '00-known-points.md §4.4; docs/specs/03-functional-modules.md row 13/12',
    },
    async (rec) => {
      const s = await packShop();
      const chat = new Chat(app, s);
      mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      await chat.say('pack');
      const first = await confirm(s, chat);
      const soon = await chat.say('je veux une nouvelle commande : 1 robe satin bordeaux', orderCall('fr', [{ productId: s.robe.id, quantity: 1 }]));
      const dropped = await chat.say('non, annulez');
      await chat.age(125 * MIN);
      const later = await chat.say('je veux une nouvelle commande : 1 robe satin bordeaux', orderCall('fr', [{ productId: s.robe.id, quantity: 1 }]));
      save(rec, chat);
      rec.seen(`order 1: ${first.order.number} = ${first.order.items.map((i) => `${i.quantity} × ${i.productName}`).join(' + ')}, discount ${first.order.discount} DA`);
      rec.seen(`new order a few seconds later — customer received: ${q(soon.text)}`);
      rec.seen(`« non, annulez » — customer received: ${q(dropped.text)}`);
      rec.seen(`new order 2 h 05 later — customer received: ${q(later.text)}`);
      rec.seen(`ANSWER: after the customer bought the ceinture with the pack, it is ${packLine(soon.text) ? 'offered AGAIN' : 'NOT offered again'} a few seconds later and ${packLine(later.text) ? 'offered AGAIN' : 'NOT offered again'} 2 h 05 later.`);
    },
  );
});

// --- D. « Commandes non finalisées » reached through a recap (client row 88, open question 4.3) -----------------------------------
type TwoProducts = Shop & { robe: { id: string }; sac: { id: string } };
const twoProducts = async (sacStock = 5): Promise<TwoProducts> => {
  const s = await openShop(app);
  const robe = await createProduct(s.owner, { name: 'Robe satin bordeaux', price: 4500, stock: 5 });
  const sac = await createProduct(s.owner, { name: 'Sac cuir noir', price: 6200, stock: sacStock });
  return { ...s, robe, sac };
};
const SPEC_UNFINISHED = 'docs/specs/03-functional-modules.md ORD-13 and rows 29/11 (cart opened by the recap), 02/12 row 89; 13-acceptance-tests.md AT-ORD-32';

describe('D. unfinished orders after a recap', () => {
  wfCase(
    {
      id: 'AIS-025', area: 'ai', kind: 'workflow',
      title: 'A recap shown and not confirmed makes one row « cart » with the products of the recap and the customer\'s details',
      factors: { language: 'French', product: '2 products in stock', moment: 'recap shown, no answer', source: 'AI chat' },
      steps: ['A shop with « Robe satin bordeaux » and « Sac cuir noir », both in stock', `The customer writes: ${q(LANG.fr.open('2 robes satin bordeaux et 1 sac cuir noir'))}`, 'The AI model\'s decision is scripted: create_order with 2 robes and 1 sac; the server writes the recap', 'The customer does not answer. Open « Commandes non finalisées »'],
      expected: 'One open row, reason « cart » (product chosen, order not finished), with 2 × Robe satin bordeaux and 1 × Sac cuir noir, the name Amine Benali and the phone 0555123456, marked « recap shown ». No order exists.',
      spec: SPEC_UNFINISHED,
    },
    async (rec) => {
      const s = await twoProducts();
      const chat = new Chat(app, s);
      mustBeRecap(await chat.say(LANG.fr.open('2 robes satin bordeaux et 1 sac cuir noir'), orderCall('fr', [{ productId: s.robe.id, quantity: 2 }, { productId: s.sac.id, quantity: 1 }])));
      save(rec, chat);
      const rows = await unfinished(s);
      rec.seen(`« Commandes non finalisées »: ${rowsText(rows)}; orders: ${(await ordersOf(s)).length}`);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ reason: 'cart', status: 'open', recapShown: true, conversationId: chat.conversationId, customer: { name: 'Amine Benali', phone: PHONE } });
      expect((rows[0].items as any[]).map((i) => [i.productId, i.quantity, i.missing])).toEqual([[s.robe.id, 2, false], [s.sac.id, 1, false]]);
      expect(await ordersOf(s)).toHaveLength(0);
    },
  );

  wfCase(
    {
      id: 'AIS-026', area: 'ai', kind: 'workflow',
      title: 'Confirming the recap closes the row and links it to the order',
      factors: { language: 'French', product: 'simple, in stock', moment: 'recap then « oui »', source: 'AI chat' },
      steps: ['A shop with « Robe satin bordeaux » in stock', 'The customer orders 1 robe (create_order scripted): recap, a row « cart » appears', 'The customer answers « oui »: the order is placed', 'Open « Commandes non finalisées », tabs « à traiter » and « traitées »'],
      expected: 'After « oui » the open list is empty; the row is in the closed list with the status « ordered » and the number of the order.',
      spec: SPEC_UNFINISHED,
    },
    async (rec) => {
      const s = await twoProducts();
      const chat = new Chat(app, s);
      mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      const before = await unfinished(s);
      const done = await confirm(s, chat);
      save(rec, chat);
      const open = await unfinished(s);
      const closed = await unfinished(s, '?status=closed');
      rec.seen(`before « oui »: ${rowsText(before)}`);
      rec.seen(`after « oui » (order ${done.order.number}): open list: ${rowsText(open)}; closed list: ${closed.map((r) => `${rowText(r)}, order ${r.order?.number ?? 'none'}`).join(' | ') || 'no row'}`);
      expect(before).toEqual([expect.objectContaining({ reason: 'cart', status: 'open' })]);
      expect(open).toHaveLength(0);
      expect(closed).toEqual([expect.objectContaining({ status: 'ordered', order: { id: done.order.id, number: done.order.number } })]);
    },
  );

  wfCase(
    {
      id: 'AIS-027', area: 'ai', kind: 'question', point: '4.3',
      title: 'Unfinished orders — a second recap with another product right after the first: same row or a new one, which products?',
      factors: { language: 'French', product: '2 products in stock', moment: 'second recap a few seconds after the first, other product', source: 'AI chat' },
      steps: ['A shop with « Robe satin bordeaux » and « Sac cuir noir », both in stock', 'The customer orders 1 robe (create_order scripted): recap n°1', 'The customer writes « finalement je préfère le sac cuir noir à la place » (create_order scripted with 1 sac): recap n°2', 'Open « Commandes non finalisées »'],
      expected: 'Nothing asserted — today\'s behaviour is recorded for the decision 4.3 (what counts as a new request).',
      spec: '00-known-points.md §4.3; docs/specs/03-functional-modules.md ORD-13 (« one open row per conversation »)',
    },
    async (rec) => {
      const s = await twoProducts();
      const chat = new Chat(app, s);
      mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      const first = await unfinished(s);
      const two = await chat.say('finalement je préfère le sac cuir noir à la place', orderCall('fr', [{ productId: s.sac.id, quantity: 1 }]));
      save(rec, chat);
      const rows = await unfinished(s);
      const closed = await unfinished(s, '?status=closed');
      rec.seen(`after recap n°1: ${rowsText(first)}`);
      rec.seen(`recap n°2 received: ${q(two.text)}`);
      rec.seen(`after recap n°2: open ${rowsText(rows)}; closed ${rowsText(closed)}`);
      rec.seen(`ANSWER: ${rows.length === 1 && rows[0].id === first[0]?.id ? 'the SAME row is kept' : `${rows.length} open row(s), ${rows.some((r) => r.id !== first[0]?.id) ? 'a NEW row was made' : 'none new'}`}; it now lists [${rows.flatMap((r) => r.items.map((i: any) => i.name)).join(', ')}].`);
    },
  );

  wfCase(
    {
      id: 'AIS-028', area: 'ai', kind: 'bug', point: 'row 88 · PV-01 R5',
      title: 'An out-of-stock product asked 8 days ago must not stay on the row of today\'s request, nor give it its reason',
      factors: { language: 'French', product: 'one out of stock (asked 8 days ago), one in stock (asked today)', moment: 'recap of today\'s request shown, not confirmed', source: 'AI chat' },
      steps: [
        'A shop with « Sac cuir noir » (stock 0, « vendre en rupture » off) and « Robe satin bordeaux » (in stock)',
        'Day 1: the customer orders the sac (create_order scripted): refused, out of stock. A row « out of stock » appears with the sac',
        '8 days pass (the timestamps of the conversation and of the row are moved back)',
        'Today: the same customer writes « Bonjour, je commande la robe satin bordeaux … » (create_order scripted): the server writes the recap of the robe',
        'Open « Commandes non finalisées »',
      ],
      expected: 'The row of today\'s request shows only the product of that request (1 × Robe satin bordeaux) and that request\'s reason (« cart »). The sac asked 8 days ago is not on it and does not turn it into « out of stock ».',
      spec: '00-known-points.md §1.3 (« one row per request, with only its own products and its own reason »)',
    },
    async (rec) => {
      const s = await twoProducts(0);
      const chat = new Chat(app, s);
      await chat.say(LANG.fr.open('le sac cuir noir'), [{ toolCalls: [{ name: 'create_order', args: orderArgs('fr', [{ productId: s.sac.id, quantity: 1 }]) }] }, sentence('Désolé, le Sac cuir noir est en rupture de stock, il ne peut pas être commandé pour le moment.')]);
      const day1 = await unfinished(s);
      await chat.age(8 * DAY);
      const today = mustBeRecap(await chat.say('Bonjour, je commande la robe satin bordeaux. Amine Benali, 0555123456, Alger, Bab Ezzouar, Cité des 200 logements Bt 4', orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      save(rec, chat);
      const rows = await unfinished(s);
      rec.seen(`day 1: ${rowsText(day1)}`);
      rec.seen(`8 days later, recap received: ${q(today.text)}`);
      rec.seen(`8 days later, « Commandes non finalisées » (open): ${rowsText(rows)}`);
      if (day1.length !== 1 || day1[0].reason !== 'out_of_stock') setUp('day 1 should leave one « out of stock » row', day1);
      const current = rows[0];
      expect(current).toBeDefined();
      expect((current.items as any[]).map((i) => i.name)).toEqual(['Robe satin bordeaux']);
      expect(current.reason).toBe('cart');
    },
  );

  wfCase(
    {
      id: 'AIS-029', area: 'ai', kind: 'question', point: '4.3',
      title: 'Unfinished orders — a recap for another product after 7 hours of silence: same row or a new one?',
      factors: { language: 'French', product: '2 products in stock', moment: 'second recap 7 h after the first, other product', source: 'AI chat' },
      steps: ['A shop with « Robe satin bordeaux » and « Sac cuir noir », both in stock', 'The customer orders 1 robe (create_order scripted): recap n°1, not confirmed', '7 hours pass (timestamps moved back)', 'The customer writes « Bonjour, je commande le sac cuir noir » (create_order scripted): recap n°2', 'Open « Commandes non finalisées »'],
      expected: 'Nothing asserted — today\'s behaviour is recorded for the decision 4.3 (proposal: a new row after 6 hours of silence, or after a recap for other products).',
      spec: '00-known-points.md §4.3; docs/specs/03-functional-modules.md ORD-13 (« one open row per conversation »)',
    },
    async (rec) => {
      const s = await twoProducts();
      const chat = new Chat(app, s);
      mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      const first = await unfinished(s);
      await chat.age(7 * HOUR);
      const two = await chat.say('Bonjour, je commande le sac cuir noir', orderCall('fr', [{ productId: s.sac.id, quantity: 1 }]));
      save(rec, chat);
      const rows = await unfinished(s);
      const closed = await unfinished(s, '?status=closed');
      rec.seen(`after recap n°1: ${rowsText(first)}`);
      rec.seen(`7 h later, customer received: ${q(two.text)}`);
      rec.seen(`7 h later: open ${rowsText(rows)}; closed ${rowsText(closed)}`);
      rec.seen(`ANSWER: after 7 h of silence and a recap for another product, ${rows.length === 1 && rows[0].id === first[0]?.id ? 'the SAME row is kept (no new row)' : `${rows.length} open row(s) (${rows.some((r) => r.id !== first[0]?.id) ? 'a NEW row was made' : 'none new'})`}; it lists [${rows.flatMap((r) => r.items.map((i: any) => i.name)).join(', ')}], first created ${first[0]?.createdAt ? `${Math.round((Date.now() - Date.parse(rows[0]?.createdAt ?? first[0].createdAt)) / HOUR)} h ago` : '?'}.`);
    },
  );

  wfCase(
    {
      id: 'AIS-030', area: 'ai', kind: 'workflow', point: 'row 89',
      title: 'The customer refuses the recap (« non »): nothing is ordered, the server says so, the row is closed',
      factors: { language: 'French', product: 'simple, in stock, no pack', moment: 'recap then « non »', source: 'AI chat' },
      steps: ['A shop with « Robe satin bordeaux » in stock (no pack rule)', 'The customer orders 1 robe (create_order scripted): recap', 'The customer answers « non »', 'Read the answer, the orders and « Commandes non finalisées »'],
      expected: 'The server answers itself, in French: « D’accord, rien n’a été commandé. Que souhaitez-vous à la place ? ». No order is created. The row leaves the open list (closed, not ordered). A later « oui » does not order that recap.',
      spec: 'docs/specs/03-functional-modules.md row 02/12 (client row 89) and ORD-13 (« closed … by the customer who refuses the recap »)',
    },
    async (rec) => {
      const s = await twoProducts();
      const chat = new Chat(app, s);
      mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      const no = await chat.say('non');
      const open = await unfinished(s);
      const closed = await unfinished(s, '?status=closed');
      const yes = await chat.say('oui', [sentence('Quel produit souhaitez-vous commander ?')]);
      save(rec, chat);
      const orders = await ordersOf(s);
      rec.seen(`after « non », customer received: ${q(no.text)} (model called ${no.modelCalls} time(s))`);
      rec.seen(`« Commandes non finalisées »: open ${rowsText(open)}; closed ${rowsText(closed)}`);
      rec.seen(`a later « oui »: customer received ${q(yes.text)}; orders created: ${orders.length}`);
      expect(plain(no.text)).toBe('D’accord, rien n’a été commandé. Que souhaitez-vous à la place ?');
      expect(open).toHaveLength(0);
      expect(closed).toEqual([expect.objectContaining({ status: 'dismissed', order: null })]);
      expect(orders).toHaveLength(0);
    },
  );
});

// --- E. the order confirmed through the AI, then changed / cancelled ---------------------------------------------------------------
const robeShop = async (stock = 5) => {
  const s = await openShop(app);
  const robe = await createProduct(s.owner, { name: 'Robe satin bordeaux', price: 4500, stock });
  return { ...s, robe };
};
const SPEC_AI_ORDER = 'docs/specs/04-business-rules.md §5 « AI order » (`new`, source `ai`), §3 « Order created » (units reserved, no movement), §4 money; 13-acceptance-tests.md AT-AI-04 / AT-CLI-01';

describe('E. order placed, changed and cancelled through the AI', () => {
  wfCase(
    {
      id: 'AIS-031', area: 'ai', kind: 'workflow',
      title: 'AI order, home delivery: order « Nouvelle » from the AI on the page, home fee of the grid, unit reserved, new client, confirmation with number / fee / total',
      factors: { source: 'AI chat (Messenger page)', delivery: 'home, Alger', product: 'simple', stock: 'in stock (5)', client: 'new phone number', language: 'French' },
      steps: ['A shop with the default delivery grid and « Robe satin bordeaux » (4 500 DA, 5 in stock)', `The customer writes: ${q(LANG.fr.open('la robe satin bordeaux'))}`, 'The AI model\'s decision is scripted: create_order (home delivery, Bab Ezzouar, Alger); the server writes the recap', 'The customer answers « oui »', 'Read the confirmation, the order, the stock and the client'],
      expected: 'One order CMD-1001, status « Nouvelle », source « AI », channel = the Facebook page of the conversation, home delivery, fee = the home price of Alger in the shop\'s grid, total = 4 500 + that fee. The stock stays 5 with 1 unit reserved. A client « Amine Benali » 0555123456 is created. The confirmation gives the number, the item, the delivery fee, the total « à payer à la livraison » and the delivery time.',
      spec: SPEC_AI_ORDER,
    },
    async (rec) => {
      const s = await robeShop();
      const chat = new Chat(app, s);
      const recap = mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      const { turn, order } = await confirm(s, chat);
      save(rec, chat);
      const client = await db.client.findUniqueOrThrow({ where: { id: order.clientId! } });
      const stock = { stock: await stockOf(s.robe.id), reserved: await reserved(s, s.robe.id) };
      rec.seen(`recap received: ${q(recap.text)}`);
      rec.seen(`confirmation received: ${q(turn.text)}`);
      rec.seen(`order ${order.number}: status ${order.status}, source ${order.source}, channel ${order.channelId === s.page.id ? 'the Facebook page of the chat' : order.channelId}, stop-desk ${order.isStopdesk}, fee ${order.deliveryFee} (grid: home ${s.fee.home}, office ${s.fee.office}), total ${order.total}`);
      rec.seen(`stock ${stock.stock}, reserved ${stock.reserved}; client ${client.name} ${client.phone}`);
      expect(order).toMatchObject({ number: 'CMD-1001', status: 'new', source: 'ai', channelId: s.page.id, conversationId: chat.conversationId, isStopdesk: false, deliveryFee: s.fee.home, subtotal: 4500, total: 4500 + s.fee.home, clientPhone: PHONE, clientName: 'Amine Benali' });
      expect(stock).toEqual({ stock: 5, reserved: 1 });
      expect(client).toMatchObject({ name: 'Amine Benali', phone: PHONE });
      const text = plain(turn.text);
      expect(text).toContain('Votre commande CMD-1001 est bien enregistrée');
      expect(text).toContain('- 1 × Robe satin bordeaux : 4 500 DA');
      expect(text).toContain(`Livraison : ${money(s.fee.home)} DA`);
      expect(text).toContain(`Total : ${money(4500 + s.fee.home)} DA, à payer à la livraison.`);
      expect(text).toContain('Délai de livraison : 2 à 5 jours.');
    },
  );

  wfCase(
    {
      id: 'AIS-032', area: 'ai', kind: 'workflow',
      title: 'AI order, delivery to the office (stop desk): office fee of the grid in the recap, the confirmation and the order',
      factors: { source: 'AI chat (Messenger page)', delivery: 'office (stop desk), Alger', product: 'simple', stock: 'in stock (5)', language: 'French' },
      steps: ['A shop with the default delivery grid (Alger: home and office prices differ) and « Robe satin bordeaux »', 'The customer writes « Bonjour, je commande la robe satin bordeaux. Amine Benali, 0555123456, Alger, livraison au bureau (stop desk) »', 'The AI model\'s decision is scripted: create_order with stop-desk delivery in Alger, no address; the server writes the recap', 'The customer answers « oui »'],
      expected: 'The recap says « Livraison au bureau (Alger) » with the office price of Alger in the grid and shows no address line. The order is a stop-desk order with that office fee; total = 4 500 + office fee. The confirmation shows the same fee and total.',
      spec: `${SPEC_AI_ORDER}; 04-business-rules.md §5 (R5-4: a street address means home delivery, the stop-desk only without one)`,
    },
    async (rec) => {
      const s = await robeShop();
      const chat = new Chat(app, s);
      const recap = mustBeRecap(await chat.say('Bonjour, je commande la robe satin bordeaux. Amine Benali, 0555123456, Alger, livraison au bureau (stop desk)', [{ toolCalls: [{ name: 'create_order', args: { clientName: 'Amine Benali', clientPhone: PHONE, wilayaId: 16, isStopdesk: true, items: [{ productId: s.robe.id, quantity: 1 }], customerConfirmed: false } }] }, { reply: '', intent: 'SALE' }]));
      const { turn, order } = await confirm(s, chat);
      save(rec, chat);
      rec.seen(`grid of Alger: home ${s.fee.home} DA, office ${s.fee.office} DA`);
      rec.seen(`recap received: ${q(recap.text)}`);
      rec.seen(`confirmation received: ${q(turn.text)}`);
      rec.seen(`order ${order.number}: stop-desk ${order.isStopdesk}, fee ${order.deliveryFee}, total ${order.total}, address ${order.address ?? 'none'}`);
      if (s.fee.home === s.fee.office) setUp('the default grid should have different home and office prices for Alger', s.fee);
      expect(plain(recap.text)).toContain(`- Livraison au bureau (Alger) : ${money(s.fee.office)} DA`);
      expect(recap.text).not.toContain('Adresse');
      expect(order).toMatchObject({ isStopdesk: true, deliveryFee: s.fee.office, total: 4500 + s.fee.office, source: 'ai', status: 'new' });
      expect(plain(turn.text)).toContain(`Livraison : ${money(s.fee.office)} DA`);
      expect(plain(turn.text)).toContain(`Total : ${money(4500 + s.fee.office)} DA`);
    },
  );

  wfCase(
    {
      id: 'AIS-033', area: 'ai', kind: 'workflow',
      title: 'AI order with the phone number of an existing client: the order goes to that client, no duplicate client',
      factors: { source: 'AI chat (Messenger page)', delivery: 'home, Alger', client: 'phone already known to the shop (an earlier manual client)', product: 'simple', language: 'French' },
      steps: ['A shop with a client « Amine B. » 0555123456 already in its list (created by the team)', 'A Messenger customer orders 1 robe and gives the same phone number (create_order scripted), then answers « oui »', 'Read the order and the clients list'],
      expected: 'The order belongs to the existing client (same phone number). The shop still has one client with that number, and the Messenger conversation is linked to it.',
      spec: 'docs/specs/13-acceptance-tests.md AT-CLI-01; 04-business-rules.md §5 « AI order »',
    },
    async (rec) => {
      const s = await robeShop();
      const existing = await db.client.create({ data: { workspaceId: s.owner.workspaceId, name: 'Amine B.', phone: PHONE, source: 'manual' } });
      const chat = new Chat(app, s);
      mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      const { order } = await confirm(s, chat);
      save(rec, chat);
      const withPhone = await db.client.findMany({ where: { workspaceId: s.owner.workspaceId, phone: PHONE, deletedAt: null } });
      const conv = await chat.conversation();
      rec.seen(`order ${order.number} belongs to ${order.clientId === existing.id ? 'the existing client' : 'ANOTHER client'}; clients with 0555123456: ${withPhone.length} (${withPhone.map((c) => c.name).join(', ')}); conversation linked to ${conv.clientId === existing.id ? 'the existing client' : 'another client'}`);
      expect(order.clientId).toBe(existing.id);
      expect(withPhone).toHaveLength(1);
      expect(conv.clientId).toBe(existing.id);
    },
  );

  wfCase(
    {
      id: 'AIS-034', area: 'ai', kind: 'workflow',
      title: '« Change my order » while the order is « Nouvelle »: a recap that says which order it replaces, then a new order and the old one cancelled',
      factors: { source: 'AI chat', status: 'new (not confirmed by the shop)', change: 'quantity 1 → 2', product: 'simple', stock: 'in stock (5)', language: 'French' },
      steps: ['The customer orders 1 robe through the AI and confirms: CMD-1001, « Nouvelle »', 'The customer writes « je veux changer ma commande CMD-1001 : mettez 2 robes au lieu d\'une »', 'The AI model\'s decision is scripted: create_order with 2 robes and « replaces CMD-1001 »; the server writes the recap', 'The customer answers « oui »'],
      expected: 'The recap shows 2 robes and the line « Elle remplacera la commande CMD-1001. ». After « oui »: a new order CMD-1002 with 2 robes (« Nouvelle »), CMD-1001 cancelled, 2 units reserved in all; the confirmation says « Elle remplace la commande CMD-1001, qui est annulée. ».',
      spec: 'docs/implementation/04-ai-pipeline.md rule 43 and « The customer\'s own orders »; docs/specs/03-functional-modules.md row 29/11 (A9: create_order replacesOrder); 04-business-rules.md §3 « Order → cancelled »',
    },
    async (rec) => {
      const s = await robeShop();
      const chat = new Chat(app, s);
      const first = await placeOrder(s, chat, [{ productId: s.robe.id, quantity: 1 }]);
      const recap = mustBeRecap(await chat.say('je veux changer ma commande CMD-1001 : mettez 2 robes au lieu d\'une', orderCall('fr', [{ productId: s.robe.id, quantity: 2 }], { replacesOrder: 'CMD-1001' })));
      const changed = await confirm(s, chat);
      save(rec, chat);
      const old = await db.order.findUniqueOrThrow({ where: { id: first.order.id } });
      const held = await reserved(s, s.robe.id);
      rec.seen(`recap of the change: ${q(recap.text)}`);
      rec.seen(`confirmation of the change: ${q(changed.turn.text)}`);
      rec.seen(`orders: ${old.number} is ${old.status}; ${changed.order.number} is ${changed.order.status} with ${changed.order.items.map((i) => `${i.quantity} × ${i.productName}`).join(', ')}; reserved ${held}`);
      expect(plain(recap.text)).toContain('- 2 × Robe satin bordeaux : 9 000 DA');
      expect(recap.text).toContain('Elle remplacera la commande CMD-1001.');
      expect(old.status).toBe('cancelled');
      expect(changed.order).toMatchObject({ number: 'CMD-1002', status: 'new', source: 'ai' });
      expect(changed.order.items.map((i) => i.quantity)).toEqual([2]);
      expect(held).toBe(2);
      expect(changed.turn.text).toContain('Elle remplace la commande CMD-1001, qui est annulée.');
    },
  );

  wfCase(
    {
      id: 'AIS-035', area: 'ai', kind: 'workflow',
      title: '« Cancel my order » while the order is « Nouvelle »: the AI cancels it, the reserved unit is released',
      factors: { source: 'AI chat', status: 'new (not confirmed by the shop)', change: 'cancellation asked by the customer', product: 'simple', stock: 'in stock (5)', language: 'French' },
      steps: ['The customer orders 1 robe through the AI and confirms: CMD-1001, « Nouvelle », 1 unit reserved', 'The customer writes « annulez ma commande CMD-1001 svp »', 'The AI model\'s decision is scripted: cancel_order for CMD-1001, then the sentence « Votre commande CMD-1001 est annulée. »'],
      expected: 'The server cancels CMD-1001 (cancelled by the AI in the order history). The reserved unit is released (stock 5, reserved 0). The customer is told the order CMD-1001 is cancelled. The conversation stays with the AI.',
      spec: 'docs/specs/04-business-rules.md §5 « AI cancel » and §3 « Order → cancelled » (a `new` order only releases its reservation); 13-acceptance-tests.md AT-AI-07',
    },
    async (rec) => {
      const s = await robeShop();
      const chat = new Chat(app, s);
      const first = await placeOrder(s, chat, [{ productId: s.robe.id, quantity: 1 }]);
      const t = await chat.say('annulez ma commande CMD-1001 svp', [{ toolCalls: [{ name: 'cancel_order', args: { orderNumber: 'CMD-1001', customerConfirmed: true, reason: 'changed mind' } }] }, { reply: 'Votre commande CMD-1001 est annulée.', intent: 'OTHER' }]);
      save(rec, chat);
      const order = await db.order.findUniqueOrThrow({ where: { id: first.order.id } });
      const history = await db.orderStatusHistory.findFirst({ where: { orderId: order.id, to: 'cancelled' } });
      const stock = { stock: await stockOf(s.robe.id), reserved: await reserved(s, s.robe.id) };
      const conv = await chat.conversation();
      rec.seen(`server answer to the cancellation: ${JSON.stringify(t.result)}`);
      rec.seen(`customer received: ${q(t.sent.map((m) => m.text).join(' / '))}`);
      rec.seen(`order ${order.number}: ${order.status}, cancelled by ${history?.actorType ?? '?'}; stock ${stock.stock}, reserved ${stock.reserved}; conversation ${conv.status}`);
      expect(t.result).toMatchObject({ ok: true, cancelled: { number: 'CMD-1001' } });
      expect(order.status).toBe('cancelled');
      expect(history?.actorType).toBe('ai');
      expect(stock).toEqual({ stock: 5, reserved: 0 });
      expect(t.sent.map((m) => m.text).join(' ')).toMatch(/CMD-1001.*annul/);
      expect(conv.status).toBe('active');
    },
  );

  wfCase(
    {
      id: 'AIS-036', area: 'ai', kind: 'workflow',
      title: '« Change my order » after the shop confirmed it: the AI changes nothing and hands the conversation to the team',
      factors: { source: 'AI chat', status: 'confirmed by the shop, not sent', change: 'quantity 1 → 2', product: 'simple', stock: 'in stock (5)', language: 'French' },
      steps: ['The customer orders 1 robe through the AI: CMD-1001. The shop confirms the order (« Confirmée »)', 'The customer writes « je veux changer ma commande CMD-1001 : mettez 2 robes au lieu d\'une »', 'The AI model\'s decision is scripted: create_order « replaces CMD-1001 » with 2 robes; the server refuses; the model then hands off as its instructions say: « Votre commande CMD-1001 est déjà confirmée par la boutique : l\'équipe va vous contacter pour la modifier. » (status HANDOFF, reason « customer request »)'],
      expected: 'The server refuses the change (order already confirmed by the shop). No recap, no new order; CMD-1001 stays « Confirmée » with 1 robe. The conversation goes to the team (« needs a human ») and the customer is told the team will take care of it — never that the order is changed.',
      spec: 'docs/implementation/04-ai-pipeline.md rule 43 (« ORDER_CONFIRMED_BY_SELLER ⇒ never promise, hand off »), tester report 20/10 A8 / A9. Note: docs/specs/04-business-rules.md §5 « AI cancel » still reads « new/confirmed/preparing ».',
    },
    async (rec) => {
      const s = await robeShop();
      const chat = new Chat(app, s);
      const first = await placeOrder(s, chat, [{ productId: s.robe.id, quantity: 1 }]);
      await s.owner.post(`/orders/${first.order.id}/status`, { to: 'confirmed', version: first.order.version }).set(idem()).expect(200);
      await work(app, [s.owner.workspaceId]);
      await chat.sync('the shop confirms the order CMD-1001');
      const said = 'je veux changer ma commande CMD-1001 : mettez 2 robes au lieu d\'une';
      const t = await chat.say(said, [{ toolCalls: [{ name: 'create_order', args: orderArgs('fr', [{ productId: s.robe.id, quantity: 2 }], { replacesOrder: 'CMD-1001' }) }] }, { reply: 'Votre commande CMD-1001 est déjà confirmée par la boutique : l\'équipe va vous contacter pour la modifier.', status: 'HANDOFF', statusDetail: 'customer_request', evidence: 'je veux changer ma commande CMD-1001', intent: 'OTHER' }]);
      save(rec, chat);
      const orders = await ordersOf(s);
      const conv = await chat.conversation();
      rec.seen(`server answer to the change: ${JSON.stringify(t.result)}`);
      rec.seen(`customer received: ${q(t.sent.map((m) => m.text).join(' / '))}`);
      rec.seen(`orders: ${orders.map((o) => `${o.number} ${o.status} (${o.items.map((i) => `${i.quantity} × ${i.productName}`).join(', ')})`).join(' | ')}; conversation: ${conv.status}`);
      expect(t.result).toMatchObject({ ok: false, error: { code: 'ORDER_CONFIRMED_BY_SELLER', number: 'CMD-1001' } });
      expect(orders).toHaveLength(1);
      expect(orders[0]).toMatchObject({ status: 'confirmed' });
      expect(orders[0]!.items.map((i) => i.quantity)).toEqual([1]);
      expect(t.sent.map((m) => m.text).join(' ')).not.toContain('Répondez « oui »');
      expect(t.sent.length).toBeGreaterThan(0);
      expect(conv.status).toBe('needs_human');
    },
  );

  wfCase(
    {
      id: 'AIS-037', area: 'ai', kind: 'workflow',
      title: '« Cancel my order » after the shop confirmed it: the AI cancels nothing and hands the conversation to the team',
      factors: { source: 'AI chat', status: 'confirmed by the shop, not sent', change: 'cancellation asked by the customer', product: 'simple', stock: 'in stock (5)', language: 'French' },
      steps: ['The customer orders 1 robe through the AI: CMD-1001. The shop confirms the order (« Confirmée »; the unit leaves the stock: 4)', 'The customer writes « annulez ma commande CMD-1001 svp »', 'The AI model\'s decision is scripted: cancel_order for CMD-1001; the server refuses; the model then hands off as its instructions say: « Votre commande CMD-1001 est déjà confirmée par la boutique : l\'équipe va vous contacter. » (status HANDOFF, reason « customer request »)'],
      expected: 'The server refuses the cancellation (order already confirmed by the shop). CMD-1001 stays « Confirmée », the stock stays 4. The conversation goes to the team (« needs a human ») and the customer is told the team will contact them — never that the order is cancelled.',
      spec: 'docs/implementation/04-ai-pipeline.md rule 43 (« Cancel only an order the shop has not confirmed; ORDER_CONFIRMED_BY_SELLER ⇒ never promise, hand off »), tester report 20/10 A8. Note: docs/specs/04-business-rules.md §5 « AI cancel » still reads « only this client\'s new/confirmed/preparing orders … else handoff » — the two documents disagree.',
    },
    async (rec) => {
      const s = await robeShop();
      const chat = new Chat(app, s);
      const first = await placeOrder(s, chat, [{ productId: s.robe.id, quantity: 1 }]);
      await s.owner.post(`/orders/${first.order.id}/status`, { to: 'confirmed', version: first.order.version }).set(idem()).expect(200);
      await work(app, [s.owner.workspaceId]);
      await chat.sync('the shop confirms the order CMD-1001');
      const t = await chat.say('annulez ma commande CMD-1001 svp', [{ toolCalls: [{ name: 'cancel_order', args: { orderNumber: 'CMD-1001', customerConfirmed: true } }] }, { reply: 'Votre commande CMD-1001 est déjà confirmée par la boutique : l\'équipe va vous contacter.', status: 'HANDOFF', statusDetail: 'customer_request', evidence: 'annulez ma commande CMD-1001', intent: 'OTHER' }]);
      save(rec, chat);
      const order = await db.order.findUniqueOrThrow({ where: { id: first.order.id } });
      const conv = await chat.conversation();
      const stock = await stockOf(s.robe.id);
      const all = t.sent.map((m) => m.text).join(' ');
      rec.seen(`server answer to the cancellation: ${JSON.stringify(t.result)}`);
      rec.seen(`customer received: ${q(t.sent.map((m) => m.text).join(' / '))}`);
      rec.seen(`order ${order.number}: ${order.status}; stock ${stock}; conversation: ${conv.status}`);
      rec.note('docs/specs/04-business-rules.md §5 « AI cancel » says the AI may cancel a confirmed / preparing order not yet sent; the implementation rule 43 (after tester report A8, 20/10) says only an order the shop has not confirmed. The case follows rule 43.');
      expect(t.result).toMatchObject({ ok: false, error: { code: 'ORDER_CONFIRMED_BY_SELLER', number: 'CMD-1001' } });
      expect(order.status).toBe('confirmed');
      expect(stock).toBe(4);
      expect(t.sent.length).toBeGreaterThan(0);
      expect(all).not.toMatch(/est (bien )?annulée/);
      expect(conv.status).toBe('needs_human');
    },
  );
});

// --- F. « Où est ma commande » (client row 100, point 1.7) ---------------------------------------------------------------------------
describe('F. « où est ma commande »', () => {
  wfCase(
    {
      id: 'AIS-038', area: 'ai', kind: 'bug', point: 'row 100',
      title: 'Two open orders: the list written by the server gives each order\'s date with the year',
      factors: { language: 'French', orders: '2 open orders of the customer, both « Nouvelle »', question: '« où est ma commande ? » without a number' },
      steps: ['The customer orders 1 robe through the AI (CMD-1001), then 1 sac (CMD-1002): two open orders', 'The customer writes « où est ma commande ? »', 'The AI model\'s decision is scripted: lookup_order, then a sentence about one order only (« Votre commande CMD-1002 est en attente de confirmation. »); the server replaces it with the list of every open order'],
      expected: 'The customer receives the list « Voici vos commandes en cours : » with both orders, and each date is written with its year (day/month/year), for example « CMD-1002 (20/12/2026) ».',
      spec: '00-known-points.md §1.7 (« add the year »); docs/implementation/04-ai-pipeline.md (F6: dates read as customers write them, « 09/12/2026 »)',
    },
    async (rec) => {
      const s = await twoProducts();
      const chat = new Chat(app, s);
      await placeOrder(s, chat, [{ productId: s.robe.id, quantity: 1 }]);
      mustBeRecap(await chat.say('je commande aussi le sac cuir noir, même adresse', orderCall('fr', [{ productId: s.sac.id, quantity: 1 }])));
      await confirm(s, chat);
      const t = await chat.say('où est ma commande ?', [{ toolCalls: [{ name: 'lookup_order', args: {} }] }, { reply: 'Votre commande CMD-1002 est en attente de confirmation.', intent: 'TRACKING' }]);
      save(rec, chat);
      const text = plain(t.text);
      const lines = text.split('\n').filter((l) => l.startsWith('•'));
      rec.seen(`customer received: ${q(t.text)}`);
      if (!text.startsWith('Voici vos commandes en cours :') || lines.length !== 2) setUp('the server should have written the list of the 2 open orders', t.text);
      const dates = lines.map((l) => /\(([^)]*)\)/.exec(l)?.[1] ?? '');
      rec.seen(`dates written in the list: ${dates.map((d) => `(${d})`).join(' ')} — ${dates.every((d) => /^\d{2}\/\d{2}\/\d{4}$/.test(d)) ? 'with the year' : 'WITHOUT the year'}`);
      for (const d of dates) expect(d).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    },
  );

  wfCase(
    {
      id: 'AIS-039', area: 'ai', kind: 'bug', point: 'row 100',
      title: 'One order: a product name the AI misspells in its tracking answer does not reach the customer',
      factors: { language: 'French', orders: '1 open order (1 × Robe satin bordeaux)', question: '« où est ma commande ? »', model: 'writes the product name wrong' },
      steps: ['The customer orders 1 « Robe satin bordeaux » through the AI (CMD-1001)', 'The customer writes « où est ma commande ? »', 'The AI model\'s decision is scripted: lookup_order, then a sentence with a WRONG product name: « Votre commande CMD-1001 (1 × Robe satan bordo) est en attente de confirmation. »'],
      expected: 'The customer never reads a product name that is not the one of the order: the server corrects it to « Robe satin bordeaux » or removes it.',
      spec: '00-known-points.md §1.7 (« check product names against the order »)',
    },
    async (rec) => {
      const s = await robeShop();
      const chat = new Chat(app, s);
      await placeOrder(s, chat, [{ productId: s.robe.id, quantity: 1 }]);
      const t = await chat.say('où est ma commande ?', [{ toolCalls: [{ name: 'lookup_order', args: {} }] }, { reply: 'Votre commande CMD-1001 (1 × Robe satan bordo) est en attente de confirmation.', intent: 'TRACKING' }]);
      save(rec, chat);
      rec.seen(`the order holds: ${(t.result?.orders?.[0]?.items ?? []).map((i: any) => `${i.quantity} × ${i.name}`).join(', ')}`);
      rec.seen(`customer received: ${q(t.text)}`);
      if (!t.text) setUp('the customer should have received an answer', t);
      expect(t.text).not.toContain('Robe satan bordo');
    },
  );

  wfCase(
    {
      id: 'AIS-040', area: 'ai', kind: 'workflow',
      title: 'One order not sent yet: never said « en route », and the date is readable with its year',
      factors: { language: 'French', orders: '1 open order, « Nouvelle », not sent', question: '« où est ma commande ? »', model: 'says « en route » and copies the technical date' },
      steps: ['The customer orders 1 robe through the AI (CMD-1001, « Nouvelle », no parcel)', 'The customer writes « où est ma commande ? »', 'The AI model\'s decision is scripted: lookup_order, then a sentence that copies the date as the tool gives it and says the order is on its way: « Votre commande CMD-1001 du <2026-12-20 14:05 (Algeria time)> est en route. »'],
      expected: 'The customer is not told the order is « en route » (it has not left the shop): the server replaces these words. The date is written day/month/year (« 20/12/2026 »), without « (Algeria time) ».',
      spec: 'docs/specs/04-business-rules.md §5 « AI order » (R9-3: an order not yet sent is never said to be on its way); 03-functional-modules.md AI-13; docs/implementation/04-ai-pipeline.md (F6 question 2: dates)',
    },
    async (rec) => {
      const s = await robeShop();
      const chat = new Chat(app, s);
      await placeOrder(s, chat, [{ productId: s.robe.id, quantity: 1 }]);
      const t = await chat.say('où est ma commande ?', [{ toolCalls: [{ name: 'lookup_order', args: {} }] }, (req) => {
        const last = req.messages[req.messages.length - 1] as { role: string; result?: { orders?: { orderedAt?: string }[] } };
        return { reply: `Votre commande CMD-1001 du ${last.result?.orders?.[0]?.orderedAt ?? '2026-12-20 14:05 (Algeria time)'} est en route.`, intent: 'TRACKING' };
      }]);
      save(rec, chat);
      rec.seen(`the tool gave: status ${t.result?.orders?.[0]?.status}, delivery ${t.result?.orders?.[0]?.deliveryStatus}, ordered at « ${t.result?.orders?.[0]?.orderedAt} »`);
      rec.seen(`customer received: ${q(t.text)}`);
      expect(t.result?.orders).toHaveLength(1);
      expect(t.text).toContain('CMD-1001');
      expect(t.text).not.toMatch(/en route/i);
      expect(t.text).toMatch(/\d{2}\/\d{2}\/\d{4}/);
      expect(t.text).not.toContain('Algeria time');
    },
  );

  wfCase(
    {
      id: 'AIS-041', area: 'ai', kind: 'workflow',
      title: 'No order at all: the server finds none, no order is invented, the customer is asked for the phone number of the order',
      factors: { language: 'French', orders: 'none', question: '« où est ma commande ? »' },
      steps: ['A new customer who never ordered writes « Bonjour, où est ma commande ? »', 'The AI model\'s decision is scripted: lookup_order, then the sentence « Je ne trouve aucune commande à votre nom. Avec quel numéro de téléphone avez-vous commandé ? »'],
      expected: 'The server finds no order for this customer. The customer is asked for the phone number the order was placed with; no order number, status or date is given. Nothing is written in « Commandes non finalisées ».',
      spec: 'docs/specs/03-functional-modules.md AI-13 (« none ⇒ the AI asks for the phone number the order was placed with ») and ORD-13 (a number given to look an order up is not kept)',
    },
    async (rec) => {
      const s = await robeShop();
      const chat = new Chat(app, s);
      const t = await chat.say('Bonjour, où est ma commande ?', [{ toolCalls: [{ name: 'lookup_order', args: {} }] }, { reply: 'Je ne trouve aucune commande à votre nom. Avec quel numéro de téléphone avez-vous commandé ?', intent: 'TRACKING' }]);
      save(rec, chat);
      const rows = await unfinished(s);
      rec.seen(`the tool gave: ${JSON.stringify(t.result)}`);
      rec.seen(`customer received (model's sentence, checked by the server): ${q(t.sent.map((m) => m.text).join(' / '))}; « Commandes non finalisées »: ${rowsText(rows)}`);
      expect(t.result).toEqual({ orders: [] });
      expect(t.text).toContain('numéro de téléphone');
      expect(t.text).not.toMatch(/CMD-\d+/);
      expect(rows).toHaveLength(0);
    },
  );
});

// --- G. timed messages: the reminders of a recap not confirmed, the review after delivery --------------------------------------------
const SPEC_REMINDER = 'docs/specs/03-functional-modules.md rows 29/11 (PV-DJABER-01 R5 + D4: reminder after 1 h, up to 3 h; last reminder 22 h 30 – 23 h 30), 02/12 (client row 101), 24/12 (the shop chooses 0 to 3 reminders) and 31/12 (PV-DJABER-04 point 7)';
const SPEC_REMINDER_PAID = 'docs/specs/03-functional-modules.md rows 24/12 (PV-DJABER-01 D4: reminders chosen by the shop, off by default) and 31/12 (PV-DJABER-04 point 7: platform setting `cart_reminders` — on / off for every shop, written by the platform with the shop\'s own text, or by the shop\'s AI at the price of an AI reply); 04-business-rules.md « Reminders to a silent customer »';
const reminders = (sent: { payload: unknown; text: string | null }[]) => sent.filter((m) => ['cartReminder', 'cartReminderSecond', 'cartReminderLast'].includes(templateOf(m) ?? ''));
/** Owner decision 24/12: reminders are off until the shop chooses a number — the shop of these cases chose it in Paramètres › Options. */
const reminderShop = async (count: 'one' | 'two' | 'three' = 'two') => {
  const s = await robeShop();
  await s.owner.patch('/workspace', { options: { cartReminders: count } }).expect(200);
  return s;
};
/** The platform rule of the back office (Configuration › Règles): written as the setting row, removed after the case. */
const withReminderPolicy = async (s: Shop, value: { enabled: boolean; sender: 'platform' | 'ai' }, run: () => Promise<void>) => {
  await db.platformSetting.upsert({ where: { key: 'cart_reminders' }, create: { key: 'cart_reminders', value, updatedById: s.owner.userId }, update: { value } });
  try {
    await run();
  } finally {
    await db.platformSetting.deleteMany({ where: { key: 'cart_reminders' } });
  }
};
const reminderDebits = (s: Shop) => db.creditLedger.findMany({ where: { workspaceId: s.owner.workspaceId, action: 'cart_reminder' }, orderBy: { createdAt: 'asc' } });
const creditsLeft = async (s: Shop) => (await s.owner.get('/credits').expect(200)).body.data.total as number;

describe('G. timed messages', () => {
  wfCase(
    {
      id: 'AIS-042', area: 'timed', kind: 'workflow',
      title: 'Recap not confirmed: nothing after 30 minutes, one reminder after 1 hour, not repeated at the next scheduler runs',
      factors: { moment: '30 min, then 1 h 05, then 1 h 30 after the recap', customer: 'silent since the recap', language: 'French', order: 'none placed' },
      steps: ['The customer orders 1 robe (create_order scripted): the server sends the recap; the customer does not answer', '30 minutes pass (timestamps moved back); the reminder scheduler runs', '35 more minutes pass (1 h 05 of silence); the scheduler runs', '25 more minutes pass (1 h 30); the scheduler runs again'],
      expected: 'Nothing at 30 minutes. At 1 h 05 the customer receives one reminder in French: « Bonjour 👋 Votre commande chez <shop> n’est pas encore confirmée. Voulez-vous la finaliser ? Répondez simplement ici. ». At 1 h 30 nothing more (once per silence).',
      spec: SPEC_REMINDER,
    },
    async (rec) => {
      const s = await reminderShop();
      const chat = new Chat(app, s);
      mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      await chat.age(30 * MIN);
      await runReminders(s);
      const at30 = reminders(await chat.sync('the reminder scheduler runs'));
      await chat.age(35 * MIN);
      await runReminders(s);
      const at65 = reminders(await chat.sync('the reminder scheduler runs'));
      await chat.age(25 * MIN);
      await runReminders(s);
      const at90 = reminders(await chat.sync('the reminder scheduler runs'));
      save(rec, chat);
      rec.seen(`30 min: ${at30.length} reminder(s); 1 h 05: ${at65.length} reminder(s) ${at65.map((m) => q(m.text)).join(' ')}; 1 h 30: ${at90.length} more`);
      expect(at30).toHaveLength(0);
      expect(at65).toHaveLength(1);
      expect(templateOf(at65[0]!)).toBe('cartReminder');
      expect(plain(at65[0]!.text ?? '')).toMatch(/^Bonjour 👋 Votre commande chez .+ n’est pas encore confirmée\. Voulez-vous la finaliser \? Répondez simplement ici\.$/);
      expect(at90).toHaveLength(0);
    },
  );

  wfCase(
    {
      id: 'AIS-043', area: 'timed', kind: 'workflow',
      title: 'Recap not confirmed: the last reminder comes around 23 hours, after the first one, and not at 12 hours',
      factors: { moment: '1 h 05, 12 h, then 23 h after the recap', customer: 'silent since the recap', language: 'French', order: 'none placed' },
      steps: ['The customer orders 1 robe (create_order scripted): recap; the customer does not answer', '1 h 05 pass; the scheduler runs (first reminder)', 'Time passes to 12 h of silence; the scheduler runs', 'Time passes to 23 h of silence; the scheduler runs'],
      expected: 'First reminder at 1 h 05. Nothing at 12 h. At 23 h the customer receives the last reminder: « Bonjour 👋 Dernier rappel : votre commande chez <shop> attend votre confirmation. Répondez « oui » pour la confirmer, ou dites-nous ce que vous voulez changer. ». Two reminders in all.',
      spec: SPEC_REMINDER,
    },
    async (rec) => {
      const s = await reminderShop();
      const chat = new Chat(app, s);
      mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      await chat.age(65 * MIN);
      await runReminders(s);
      const first = reminders(await chat.sync('the reminder scheduler runs'));
      await chat.age(12 * HOUR - 65 * MIN);
      await runReminders(s);
      const at12 = reminders(await chat.sync('the reminder scheduler runs'));
      await chat.age(11 * HOUR);
      await runReminders(s);
      const at23 = reminders(await chat.sync('the reminder scheduler runs'));
      save(rec, chat);
      rec.seen(`1 h 05: ${first.map((m) => q(m.text)).join(' ') || 'nothing'}; 12 h: ${at12.length} reminder(s); 23 h: ${at23.map((m) => q(m.text)).join(' ') || 'nothing'}`);
      expect(first.map(templateOf)).toEqual(['cartReminder']);
      expect(at12).toHaveLength(0);
      expect(at23.map(templateOf)).toEqual(['cartReminderLast']);
      expect(plain(at23[0]!.text ?? '')).toMatch(/^Bonjour 👋 Dernier rappel : votre commande chez .+ attend votre confirmation\. Répondez « oui » pour la confirmer, ou dites-nous ce que vous voulez changer\.$/);
    },
  );

  wfCase(
    {
      id: 'AIS-044', area: 'timed', kind: 'workflow',
      title: 'No reminder once the order is placed',
      factors: { moment: '1 h 05 and 23 h after the confirmation', customer: 'answered « oui »', language: 'French', order: 'placed' },
      steps: ['The customer orders 1 robe (create_order scripted): recap; the customer answers « oui »: the order is placed', '1 h 05 pass; the scheduler runs', 'Time passes to 23 h; the scheduler runs'],
      expected: 'No reminder at all: the order exists.',
      spec: SPEC_REMINDER,
    },
    async (rec) => {
      const s = await reminderShop();
      const chat = new Chat(app, s);
      const { order } = await placeOrder(s, chat, [{ productId: s.robe.id, quantity: 1 }]);
      await chat.age(65 * MIN);
      await runReminders(s);
      const at1 = reminders(await chat.sync('the reminder scheduler runs'));
      await chat.age(22 * HOUR);
      await runReminders(s);
      const at23 = reminders(await chat.sync('the reminder scheduler runs'));
      save(rec, chat);
      rec.seen(`order ${order.number} placed; reminders at 1 h 05: ${at1.length}; at 23 h: ${at23.length}`);
      expect([...at1, ...at23]).toHaveLength(0);
    },
  );

  wfCase(
    {
      id: 'AIS-045', area: 'timed', kind: 'workflow',
      title: 'No reminder when the customer wrote again after the recap (moved on to something else)',
      factors: { moment: '1 h 05 and 23 h after the customer\'s last message', customer: 'wrote another message after the recap, the AI answered it', language: 'French', order: 'none placed' },
      steps: ['The customer orders 1 robe (create_order scripted): recap', 'The customer writes « merci, je vais réfléchir »; the AI model\'s sentence is scripted: « Avec plaisir, prenez votre temps. »', '1 h 05 pass; the scheduler runs', 'Time passes to 23 h; the scheduler runs'],
      expected: 'No reminder: the recap is no longer the answer to the customer\'s last message (the reminder follows the recap, not the conversation).',
      spec: SPEC_REMINDER,
    },
    async (rec) => {
      const s = await reminderShop();
      const chat = new Chat(app, s);
      mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      const moved = await chat.say('merci, je vais réfléchir', [{ reply: 'Avec plaisir, prenez votre temps.', intent: 'OTHER' }]);
      await chat.age(65 * MIN);
      await runReminders(s);
      const at1 = reminders(await chat.sync('the reminder scheduler runs'));
      await chat.age(22 * HOUR);
      await runReminders(s);
      const at23 = reminders(await chat.sync('the reminder scheduler runs'));
      save(rec, chat);
      rec.seen(`answer to « merci, je vais réfléchir »: ${q(moved.sent.map((m) => m.text).join(' / '))}`);
      rec.seen(`reminders at 1 h 05: ${at1.length} ${at1.map((m) => q(m.text)).join(' ')}; at 23 h: ${at23.length} ${at23.map((m) => q(m.text)).join(' ')}`);
      expect([...at1, ...at23]).toHaveLength(0);
    },
  );

  wfCase(
    {
      id: 'AIS-046', area: 'timed', kind: 'workflow',
      title: 'Nothing is sent outside the 24-hour Messenger window, nor to a recap older than 3 hours that got no first reminder',
      factors: { moment: '4 h (no scheduler run before), 25 h and 49 h after the recap', customer: 'silent since the recap', language: 'French', order: 'none placed' },
      steps: ['Customer A orders 1 robe: recap, no answer. The scheduler does not run during 4 hours, then runs', 'Customer B orders 1 robe: recap, no answer. The scheduler runs at 1 h 05 (first reminder), then at 25 h, then at 49 h'],
      expected: 'Customer A: nothing at 4 h (a recap older than 3 hours is not chased). Customer B: the first reminder at 1 h 05, then nothing at 25 h nor at 49 h (Meta\'s 24-hour window is closed).',
      spec: `${SPEC_REMINDER}; 04-business-rules.md §5 « 24 h window » (MSG-06)`,
    },
    async (rec) => {
      const s = await reminderShop();
      const a = new Chat(app, s);
      mustBeRecap(await a.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      await a.age(4 * HOUR);
      await runReminders(s);
      const a4 = reminders(await a.sync('the reminder scheduler runs for the first time'));
      const b = new Chat(app, s);
      mustBeRecap(await b.say(LANG.fr.open('la robe satin bordeaux', '0555123457'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }], { clientPhone: '0555123457' })));
      await b.age(65 * MIN);
      await runReminders(s);
      const b1 = reminders(await b.sync('the reminder scheduler runs'));
      await b.age(25 * HOUR - 65 * MIN);
      await runReminders(s);
      const b25 = reminders(await b.sync('the reminder scheduler runs'));
      await b.age(24 * HOUR);
      await runReminders(s);
      const b49 = reminders(await b.sync('the reminder scheduler runs'));
      rec.attach('conversation-A', a.transcript());
      rec.attach('conversation-B', b.transcript());
      rec.seen(`customer A, 4 h: ${a4.length} reminder(s)`);
      rec.seen(`customer B, 1 h 05: ${b1.length} reminder(s); 25 h: ${b25.length}; 49 h: ${b49.length}`);
      expect(a4).toHaveLength(0);
      expect(b1.map(templateOf)).toEqual(['cartReminder']);
      expect([...b25, ...b49]).toHaveLength(0);
    },
  );

  wfCase(
    {
      id: 'AIS-060', area: 'timed', kind: 'workflow',
      title: 'Reminders are off until the shop chooses a number: a new shop sends none, at 1 hour or at 23 hours',
      factors: { moment: '1 h 05, then 23 h after the recap', customer: 'silent since the recap', option: '« Relances d\'un client silencieux » never touched (Aucune relance)', order: 'none placed' },
      steps: ['A new shop (option never touched). The customer orders 1 robe (create_order scripted): recap; the customer does not answer', '1 h 05 pass; the scheduler runs', 'Time passes to 23 h; the scheduler runs'],
      expected: 'No reminder at all, and no credit taken: the option « Relances d\'un client silencieux » is « Aucune relance » by default.',
      spec: SPEC_REMINDER_PAID,
    },
    async (rec) => {
      const s = await robeShop();
      const option = (await s.owner.get('/workspace').expect(200)).body.data.options.cartReminders;
      const chat = new Chat(app, s);
      mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      await chat.age(65 * MIN);
      await runReminders(s);
      const at1 = reminders(await chat.sync('the reminder scheduler runs'));
      await chat.age(23 * HOUR - 65 * MIN);
      await runReminders(s);
      const at23 = reminders(await chat.sync('the reminder scheduler runs'));
      const debits = await reminderDebits(s);
      save(rec, chat);
      rec.seen(`option of the new shop: ${q(option)}; 1 h 05: ${at1.length} reminder(s); 23 h: ${at23.length}; credit lines « cart_reminder »: ${debits.length}`);
      expect(option).toBe('off');
      expect([...at1, ...at23]).toHaveLength(0);
      expect(debits).toHaveLength(0);
    },
  );

  wfCase(
    {
      id: 'AIS-061', area: 'timed', kind: 'workflow',
      title: 'Shop that chose 1 reminder: one after 1 hour, nothing more at 6 h 30 or at 23 hours',
      factors: { moment: '1 h 05, 6 h 30, then 23 h after the recap', customer: 'silent since the recap', option: '1 relance', order: 'none placed' },
      steps: ['The shop chose « 1 relance ». The customer orders 1 robe: recap; the customer does not answer', '1 h 05 pass; the scheduler runs', 'Time passes to 6 h 30; the scheduler runs', 'Time passes to 23 h; the scheduler runs'],
      expected: 'One reminder at 1 h 05. Nothing at 6 h 30 and nothing at 23 h.',
      spec: SPEC_REMINDER_PAID,
    },
    async (rec) => {
      const s = await reminderShop('one');
      const chat = new Chat(app, s);
      mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      await chat.age(65 * MIN);
      await runReminders(s);
      const at1 = reminders(await chat.sync('the reminder scheduler runs'));
      await chat.age(6.5 * HOUR - 65 * MIN);
      await runReminders(s);
      const at6 = reminders(await chat.sync('the reminder scheduler runs'));
      await chat.age(16.5 * HOUR);
      await runReminders(s);
      const at23 = reminders(await chat.sync('the reminder scheduler runs'));
      save(rec, chat);
      rec.seen(`1 h 05: ${at1.map(templateOf).join(', ') || 'nothing'}; 6 h 30: ${at6.length} reminder(s); 23 h: ${at23.length}`);
      expect(at1.map(templateOf)).toEqual(['cartReminder']);
      expect([...at6, ...at23]).toHaveLength(0);
    },
  );

  wfCase(
    {
      id: 'AIS-062', area: 'timed', kind: 'workflow',
      title: 'Shop that chose 3 reminders: after 1 hour, after 6 hours, and the last one around 23 hours — each one once',
      factors: { moment: '1 h 05, 3 h 30, 6 h 30, 12 h, then 23 h after the recap', customer: 'silent since the recap', option: '3 relances', order: 'none placed' },
      steps: ['The shop chose « 3 relances ». The customer orders 1 robe: recap; the customer does not answer', '1 h 05 pass; the scheduler runs', 'Time passes to 3 h 30; the scheduler runs', 'Time passes to 6 h 30; the scheduler runs twice', 'Time passes to 12 h; the scheduler runs', 'Time passes to 23 h; the scheduler runs'],
      expected: 'First reminder at 1 h 05; nothing at 3 h 30; at 6 h 30 the second reminder « Bonjour 👋 Votre commande chez <shop> vous attend toujours. Souhaitez-vous la confirmer ? Répondez simplement ici. », once; nothing at 12 h; the last reminder at 23 h. Three reminders in all, every one inside the 24 hours.',
      spec: SPEC_REMINDER_PAID,
    },
    async (rec) => {
      const s = await reminderShop('three');
      const chat = new Chat(app, s);
      mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
      const step = async (ms: number, runs = 1) => {
        await chat.age(ms);
        for (let i = 0; i < runs; i++) await runReminders(s);
        return reminders(await chat.sync('the reminder scheduler runs'));
      };
      const at1 = await step(65 * MIN);
      const at3 = await step(3.5 * HOUR - 65 * MIN);
      const at6 = await step(3 * HOUR, 2);
      const at12 = await step(5.5 * HOUR);
      const at23 = await step(11 * HOUR);
      save(rec, chat);
      rec.seen(`1 h 05: ${at1.map(templateOf).join(', ') || 'nothing'}; 3 h 30: ${at3.length}; 6 h 30: ${at6.map((m) => q(m.text)).join(' ') || 'nothing'}; 12 h: ${at12.length}; 23 h: ${at23.map(templateOf).join(', ') || 'nothing'}`);
      expect(at1.map(templateOf)).toEqual(['cartReminder']);
      expect(at3).toHaveLength(0);
      expect(at6.map(templateOf)).toEqual(['cartReminderSecond']);
      expect(plain(at6[0]!.text ?? '')).toMatch(/^Bonjour 👋 Votre commande chez .+ vous attend toujours\. Souhaitez-vous la confirmer \? Répondez simplement ici\.$/);
      expect(at12).toHaveLength(0);
      expect(at23.map(templateOf)).toEqual(['cartReminderLast']);
    },
  );

  wfCase(
    {
      id: 'AIS-063', area: 'timed', kind: 'workflow',
      title: 'Platform writer: the reminders carry the shop\'s own text, in the customer\'s language, for free; a language left empty sends the platform text',
      factors: { rule: 'on, written by the platform (back office › Configuration › Règles)', text: 'French text written by the shop, Arabic left empty', option: '2 relances', moment: '1 h 05, then 23 h after the recap', customer: 'French' },
      steps: ['The shop chose « 2 relances » and wrote in French « Salam ! Votre commande chez {shop} attend toujours votre confirmation. » (Arabic left empty)', 'The customer orders 1 robe in French: recap; the customer does not answer', '1 h 05 pass; the scheduler runs twice', 'Time passes to 23 h; the scheduler runs'],
      expected: 'At 1 h 05 one reminder « Salam ! Votre commande chez <shop> attend toujours votre confirmation. »; at 23 h the last reminder with the same text. No credit line « cart_reminder ». The shop reads the rule « on, platform » and its text in GET /workspace.',
      spec: SPEC_REMINDER_PAID,
    },
    async (rec) => {
      const s = await reminderShop('two');
      await withReminderPolicy(s, { enabled: true, sender: 'platform' }, async () => {
        await s.owner.put('/workspace/cart-reminder-text', { fr: 'Salam ! Votre commande chez {shop} attend toujours votre confirmation.', ar: '', en: '' }).expect(200);
        const ws = (await s.owner.get('/workspace').expect(200)).body.data;
        const chat = new Chat(app, s);
        mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
        await chat.age(65 * MIN);
        await runReminders(s);
        await runReminders(s);
        const at1 = reminders(await chat.sync('the reminder scheduler runs twice'));
        await chat.age(23 * HOUR - 65 * MIN);
        await runReminders(s);
        const at23 = reminders(await chat.sync('the reminder scheduler runs'));
        const debits = await reminderDebits(s);
        save(rec, chat);
        rec.seen(`rule shown to the shop: ${JSON.stringify(ws.cartReminders)}; 1 h 05: ${at1.map((m) => q(m.text)).join(' ') || 'nothing'}; 23 h: ${at23.map((m) => `${templateOf(m)} ${q(m.text)}`).join(' ') || 'nothing'}; credit lines « cart_reminder »: ${debits.length}`);
        expect(ws.cartReminders).toEqual({ enabled: true, sender: 'platform' });
        expect(at1.map(templateOf)).toEqual(['cartReminder']);
        expect(plain(at1[0]!.text ?? '')).toBe(`Salam ! Votre commande chez ${ws.name} attend toujours votre confirmation.`);
        expect(at23.map(templateOf)).toEqual(['cartReminderLast']);
        expect(plain(at23[0]!.text ?? '')).toBe(plain(at1[0]!.text ?? ''));
        expect(debits).toHaveLength(0);
      });
    },
  );

  wfCase(
    {
      id: 'AIS-064', area: 'timed', kind: 'workflow',
      title: 'Reminders turned off by the platform: a shop that chose 2 reminders sends none; on again, they leave',
      factors: { rule: 'off (back office), then on', option: '2 relances (kept while off)', moment: '1 h 05 after the recap' },
      steps: ['The shop chose « 2 relances ». The administrator turns the reminders off for every shop', 'The customer orders 1 robe: recap; the customer does not answer', '1 h 05 pass; the scheduler runs', 'The administrator turns them on again; the scheduler runs'],
      expected: 'While off: no reminder, no credit, the scheduler looks at nothing; the shop\'s option stays « 2 relances » and the shop reads « off ». On again (still inside 1 h to 3 h): the first reminder leaves.',
      spec: SPEC_REMINDER_PAID,
    },
    async (rec) => {
      const s = await reminderShop('two');
      await withReminderPolicy(s, { enabled: false, sender: 'platform' }, async () => {
        const chat = new Chat(app, s);
        mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
        await chat.age(65 * MIN);
        const detail = await app.app.get(CartReminderService).runDetailed();
        await work(app, [s.owner.workspaceId]);
        const off = reminders(await chat.sync('the reminder scheduler runs (reminders off)'));
        const ws = (await s.owner.get('/workspace').expect(200)).body.data;
        await db.platformSetting.update({ where: { key: 'cart_reminders' }, data: { value: { enabled: true, sender: 'platform' } } });
        await runReminders(s);
        const on = reminders(await chat.sync('reminders on again; the scheduler runs'));
        save(rec, chat);
        rec.seen(`off: scheduler ${JSON.stringify(detail)}, ${off.length} reminder(s), shop reads ${JSON.stringify(ws.cartReminders)} with option ${q(ws.options.cartReminders)}; on again: ${on.map(templateOf).join(', ') || 'nothing'}`);
        expect(detail).toMatchObject({ off: true, sent: 0 });
        expect(off).toHaveLength(0);
        expect(ws.cartReminders).toEqual({ enabled: false, sender: 'platform' });
        expect(ws.options.cartReminders).toBe('two');
        expect(on.map(templateOf)).toEqual(['cartReminder']);
      });
    },
  );

  wfCase(
    {
      id: 'AIS-065', area: 'timed', kind: 'workflow',
      title: 'AI writer: the shop\'s AI writes each reminder from the conversation, and each one costs the credits of an AI reply, once',
      factors: { rule: 'on, written by the AI', option: '2 relances', moment: '1 h 05 (scheduler run twice), then 23 h', customer: 'French, silent since the recap' },
      steps: ['The administrator lets the AI write the reminders. The shop chose « 2 relances » (and wrote its own text, unused)', 'The customer orders 1 robe: recap; the customer does not answer', '1 h 05 pass; the scheduler runs twice', 'Time passes to 23 h; the scheduler runs'],
      expected: 'At 1 h 05 one reminder written by the AI (the model read the shop name, the reminder « first », the language « fr » and the conversation) and one credit line « cart_reminder » of minus the price of an AI reply; the second run takes nothing. At 23 h the last reminder (« last ») and a second line. The shop\'s own text is not sent.',
      spec: SPEC_REMINDER_PAID,
    },
    async (rec) => {
      const s = await reminderShop('two');
      await withReminderPolicy(s, { enabled: true, sender: 'ai' }, async () => {
        await s.owner.put('/workspace/cart-reminder-text', { fr: 'Texte de la boutique', ar: '', en: '' }).expect(200);
        const cost = (await TenantContext.runAs(s.owner.workspaceId, () => app.app.get(CreditService).costs(s.owner.workspaceId))).text;
        const chat = new Chat(app, s);
        mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
        const before = await creditsLeft(s);
        const calls0 = fakeAi(app).callsOf('cart_reminder').length;
        await chat.age(65 * MIN);
        await runReminders(s);
        await runReminders(s);
        const at1 = reminders(await chat.sync('the reminder scheduler runs twice'));
        const debits1 = await reminderDebits(s);
        const call = fakeAi(app).callsOf('cart_reminder').slice(calls0)[0];
        const input = call ? JSON.parse(String((call.messages[0] as { content: string }).content).split('INPUT_JSON: ')[1] ?? '{}') : null;
        await chat.age(23 * HOUR - 65 * MIN);
        await runReminders(s);
        const at23 = reminders(await chat.sync('the reminder scheduler runs'));
        const debits23 = await reminderDebits(s);
        const after = await creditsLeft(s);
        save(rec, chat);
        rec.seen(`price of an AI reply: ${cost}; 1 h 05: ${at1.map((m) => q(m.text)).join(' ') || 'nothing'}, credit lines ${JSON.stringify(debits1.map((d) => d.credits))}; model input: ${JSON.stringify({ shop: input?.shop, language: input?.language, reminder: input?.reminder, messages: input?.messages?.length })}; 23 h: ${at23.map((m) => q(m.text)).join(' ') || 'nothing'}, credit lines ${JSON.stringify(debits23.map((d) => d.credits))}; balance ${before} → ${after}`);
        expect(at1.map(templateOf)).toEqual(['cartReminder']);
        expect(plain(at1[0]!.text ?? '')).toMatch(/^Rappel IA \(first\) — /);
        expect(input).toMatchObject({ language: 'fr', reminder: 'first' });
        expect(input.messages.length).toBeGreaterThan(0);
        expect(debits1.map((d) => [d.kind, d.credits])).toEqual([['debit', -cost]]);
        expect(at23.map(templateOf)).toEqual(['cartReminderLast']);
        expect(plain(at23[0]!.text ?? '')).toMatch(/^Rappel IA \(last\) — /);
        expect(debits23.map((d) => d.credits)).toEqual([-cost, -cost]);
        expect(before - after).toBe(2 * cost);
      });
    },
  );

  wfCase(
    {
      id: 'AIS-066', area: 'timed', kind: 'workflow',
      title: 'AI writer, credits that cannot pay: the customer still gets the reminder, with the shop\'s text, for free — and no AI call',
      factors: { rule: 'on, written by the AI', balance: '0 credit left', option: '2 relances', text: 'French text written by the shop', moment: '1 h 05 after the recap' },
      steps: ['The administrator lets the AI write the reminders. The shop chose « 2 relances » and wrote « Votre commande vous attend chez {shop}. »', 'The customer orders 1 robe: recap; the customer does not answer', 'The shop is left with 0 credit (an administrator removal)', '1 h 05 pass; the scheduler runs'],
      expected: 'One reminder with the shop\'s text, no credit line « cart_reminder », no call to the AI; the scheduler counts it as an AI reminder sent with the text.',
      spec: SPEC_REMINDER_PAID,
    },
    async (rec) => {
      const s = await reminderShop('two');
      await withReminderPolicy(s, { enabled: true, sender: 'ai' }, async () => {
        await s.owner.put('/workspace/cart-reminder-text', { fr: 'Votre commande vous attend chez {shop}.', ar: '', en: '' }).expect(200);
        const chat = new Chat(app, s);
        mustBeRecap(await chat.say(LANG.fr.open('la robe satin bordeaux'), orderCall('fr', [{ productId: s.robe.id, quantity: 1 }])));
        const summary = (await s.owner.get('/credits').expect(200)).body.data;
        // the balance is brought down to 0 by a removal line of the current period (what an administrator removal writes)
        await db.creditLedger.create({ data: { workspaceId: s.owner.workspaceId, periodStart: new Date(summary.plan.periodStart), bucket: 'plan', action: 'adjustment', kind: 'debit', credits: -summary.total, balanceAfter: 0, idempotencyKey: `wf-drain-${s.owner.workspaceId}` } });
        const calls0 = fakeAi(app).callsOf('cart_reminder').length;
        await chat.age(65 * MIN);
        const detail = await app.app.get(CartReminderService).runDetailed();
        await work(app, [s.owner.workspaceId]);
        const at1 = reminders(await chat.sync('the reminder scheduler runs'));
        const debits = await reminderDebits(s);
        const calls = fakeAi(app).callsOf('cart_reminder').length - calls0;
        const name = (await s.owner.get('/workspace').expect(200)).body.data.name;
        save(rec, chat);
        rec.seen(`scheduler: ${JSON.stringify(detail)}; reminders: ${at1.map((m) => q(m.text)).join(' ') || 'nothing'}; credit lines « cart_reminder »: ${debits.length}; AI calls: ${calls}`);
        expect(at1.map(templateOf)).toEqual(['cartReminder']);
        expect(plain(at1[0]!.text ?? '')).toBe(`Votre commande vous attend chez ${name}.`);
        expect(debits).toHaveLength(0);
        expect(calls).toBe(0);
        expect(detail).toMatchObject({ sent: 1, byAi: 0, aiFallback: 1 });
      });
    },
  );

  const SPEC_REVIEW = 'docs/specs/03-functional-modules.md row 09/12 (PV-DJABER-02 D5: review after delivery)';
  wfCase(
    {
      id: 'AIS-047', area: 'timed', kind: 'workflow',
      title: 'Review request — delivered inside the 24-hour window: asked at once, with 5 buttons',
      factors: { moment: 'order delivered a few seconds after the customer\'s last message', window: '24 h window open', language: 'French', source: 'AI order' },
      steps: ['The customer orders 1 robe through the AI and confirms (CMD-1001)', 'The shop marks the order « Livrée »', 'Read what the customer receives'],
      expected: 'The customer receives at once one message: « Votre commande #CMD-1001 est bien livrée. Comment s’est passée votre expérience ? Donnez une note de 1 à 5 (5 = très satisfait). » with five buttons « 1 ⭐ » to « 5 ⭐ ». It is the last message of the conversation (no separate « livrée » text after it). The order shows « review asked ».',
      spec: SPEC_REVIEW,
    },
    async (rec) => {
      const s = await robeShop();
      const chat = new Chat(app, s);
      const { order } = await placeOrder(s, chat, [{ productId: s.robe.id, quantity: 1 }]);
      await s.owner.post(`/orders/${order.id}/deliver`, {}).expect(200);
      await work(app, [s.owner.workspaceId]);
      const sent = await chat.sync('the shop marks the order CMD-1001 delivered');
      save(rec, chat);
      const ask = sent.filter((m) => templateOf(m) === 'reviewAsk');
      const buttons = ((ask[0]?.payload as { quickReplyButtons?: { title: string }[] } | null)?.quickReplyButtons ?? []).map((b) => b.title);
      const view = (await s.owner.get(`/orders/${order.id}`).expect(200)).body.data.review;
      rec.seen(`after « Livrée » the customer received ${sent.length} message(s): ${sent.map((m) => `${q(m.text)} [${templateOf(m)}]`).join(' then ')}`);
      rec.seen(`buttons: ${buttons.join(' | ') || 'none'}; order page review block: ${JSON.stringify(view)}`);
      expect(ask).toHaveLength(1);
      expect(plain(ask[0]!.text ?? '')).toBe('Votre commande #CMD-1001 est bien livrée. Comment s’est passée votre expérience ? Donnez une note de 1 à 5 (5 = très satisfait).');
      expect(buttons).toEqual(['1 ⭐', '2 ⭐', '3 ⭐', '4 ⭐', '5 ⭐']);
      expect(sent.at(-1)!.id).toBe(ask[0]!.id);
      expect(sent.filter((m) => templateOf(m) === 'orderDelivered')).toHaveLength(0);
      expect(view).toMatchObject({ rating: null, pending: false, askedAt: expect.any(String) });
    },
  );

  wfCase(
    {
      id: 'AIS-048', area: 'timed', kind: 'workflow',
      title: 'Review request — delivered outside the 24-hour window: kept, then asked after the reply to the customer\'s next message',
      factors: { moment: 'order delivered 2 days after the customer\'s last message', window: '24 h window closed', language: 'French', source: 'AI order' },
      steps: ['The customer orders 1 robe through the AI and confirms (CMD-1001)', '2 days pass without a message from the customer', 'The shop marks the order « Livrée »: read what is sent', 'The customer writes « salam »; the AI model\'s sentence is scripted: « Bonjour, comment puis-je vous aider ? »'],
      expected: 'At the delivery no review question is sent (only the « livrée » text is written); the order shows the review as « waiting ». After the customer\'s next message, the AI\'s answer comes first, then the review question with its 5 buttons, once.',
      spec: SPEC_REVIEW,
    },
    async (rec) => {
      const s = await robeShop();
      const chat = new Chat(app, s);
      const { order } = await placeOrder(s, chat, [{ productId: s.robe.id, quantity: 1 }]);
      await chat.age(2 * DAY);
      await s.owner.post(`/orders/${order.id}/deliver`, {}).expect(200);
      await work(app, [s.owner.workspaceId]);
      const atDelivery = await chat.sync('the shop marks the order CMD-1001 delivered');
      const pending = (await s.owner.get(`/orders/${order.id}`).expect(200)).body.data.review;
      const next = await chat.say('salam', [{ reply: 'Bonjour, comment puis-je vous aider ?', intent: 'GREETING' }]);
      save(rec, chat);
      const keys = next.sent.map((m) => templateOf(m) ?? (m.author === 'ai' ? 'AI answer' : m.author));
      rec.seen(`at the delivery (window closed) the customer thread got: ${atDelivery.map((m) => `${q(m.text)} [${templateOf(m)}]`).join(' then ') || 'nothing'}; order review block: ${JSON.stringify(pending)}`);
      rec.seen(`after « salam » the customer received, in order: ${next.sent.map((m) => `${q(m.text)} [${templateOf(m) ?? m.author}]`).join(' then ')}`);
      expect(atDelivery.filter((m) => templateOf(m) === 'reviewAsk')).toHaveLength(0);
      expect(atDelivery.filter((m) => templateOf(m) === 'orderDelivered')).toHaveLength(1);
      expect(pending).toMatchObject({ pending: true, askedAt: null });
      expect(keys.filter((k) => k === 'reviewAsk')).toHaveLength(1);
      expect(keys.indexOf('reviewAsk')).toBeGreaterThan(keys.indexOf('AI answer'));
      expect(keys.indexOf('AI answer')).toBeGreaterThanOrEqual(0);
    },
  );

  wfCase(
    {
      id: 'AIS-049', area: 'timed', kind: 'workflow',
      title: 'The customer\'s rating is stored on the order (button or a bare digit); the AI does not answer it; a second tap changes nothing',
      factors: { moment: 'right after the review question', answer: 'customer A taps « 5 ⭐ » then « 2 ⭐ »; customer B types « 4 »', language: 'French', source: 'AI order' },
      steps: ['Customers A and B each order 1 robe through the AI; the shop marks both orders « Livrée »: each receives the review question', 'Customer A taps the button « 5 ⭐ », then taps « 2 ⭐ »', 'Customer B types « 4 »', 'Read the orders'],
      expected: 'Order A keeps the rating 5 (the second tap changes nothing and gets no second thanks). Order B has the rating 4. Each customer is thanked once; the AI writes no answer to a rating. The order page shows the rating.',
      spec: SPEC_REVIEW,
    },
    async (rec) => {
      const s = await robeShop();
      const a = new Chat(app, s);
      const b = new Chat(app, s);
      const orderA = (await placeOrder(s, a, [{ productId: s.robe.id, quantity: 1 }])).order;
      const orderB = (await placeOrder(s, b, [{ productId: s.robe.id, quantity: 1 }], 'la robe satin bordeaux', {}, '0555123457')).order;
      for (const o of [orderA, orderB]) await s.owner.post(`/orders/${o.id}/deliver`, {}).expect(200);
      await work(app, [s.owner.workspaceId]);
      await a.sync('the shop marks the order delivered');
      await b.sync('the shop marks the order delivered');
      const tap5 = await a.say('5 ⭐', [], { quick_reply: { payload: `REVIEW:${orderA.id}:5` } });
      const tap2 = await a.say('2 ⭐', [], { quick_reply: { payload: `REVIEW:${orderA.id}:2` } });
      const typed = await b.say('4');
      rec.attach('conversation-A', a.transcript());
      rec.attach('conversation-B', b.transcript());
      const rowA = await db.order.findUniqueOrThrow({ where: { id: orderA.id } });
      const rowB = await db.order.findUniqueOrThrow({ where: { id: orderB.id } });
      const viewA = (await s.owner.get(`/orders/${orderA.id}`).expect(200)).body.data.review;
      rec.seen(`customer A: after « 5 ⭐ » received ${q(tap5.sent.map((m) => m.text).join(' / '))} (AI run: ${tap5.run ? 'yes' : 'no'}); after « 2 ⭐ » received ${tap2.sent.length} message(s); order ${rowA.number} rating = ${rowA.reviewRating}; order page: ${JSON.stringify(viewA)}`);
      rec.seen(`customer B: after « 4 » received ${q(typed.sent.map((m) => m.text).join(' / '))} (AI run: ${typed.run ? 'yes' : 'no'}); order ${rowB.number} rating = ${rowB.reviewRating}`);
      expect(rowA.reviewRating).toBe(5);
      expect(rowA.reviewAnsweredAt).toBeInstanceOf(Date);
      expect(tap5.run).toBeNull();
      expect(tap5.sent.map(templateOf)).toEqual(['reviewThanks']);
      expect(tap2.sent).toHaveLength(0);
      expect(viewA).toMatchObject({ rating: 5, answeredAt: expect.any(String) });
      expect(rowB.reviewRating).toBe(4);
      expect(typed.run).toBeNull();
      expect(typed.sent.map(templateOf)).toEqual(['reviewThanks']);
    },
  );

  wfCase(
    {
      id: 'AIS-050', area: 'timed', kind: 'workflow',
      title: 'The thank-you after a rating: « Merci pour votre avis ! » from 4 stars, the apology text under 4; one message, rating stored',
      factors: { moment: 'right after the review question', answer: 'four customers: 5, 4, 3 and 1 stars', language: 'French', source: 'AI order' },
      steps: ['Four customers each order 1 robe through the AI; the shop marks the four orders « Livrée »: each receives the review question', 'Customer A taps « 5 ⭐ », B « 4 ⭐ », C « 3 ⭐ », D « 1 ⭐ »', 'Read every message each customer receives after the rating, and the rating kept on each order'],
      expected: 'After 5 and after 4 stars the customer receives one message: « Merci pour votre avis ! ». After 3 and after 1 star the customer receives one message: « Merci pour votre avis. Nous sommes désolés que tout ne se soit pas bien passé : l’équipe de la boutique en tiendra compte. ». The AI writes nothing more. Each order keeps its rating (5, 4, 3, 1).',
      spec: 'docs/specs/03-functional-modules.md row 09/12 (PV-DJABER-02 D5: « thanked (customer.reviewThanks, reviewThanksLow under 4) … never answered by the AI »); texts of packages/shared/src/i18n/messages/app.fr.json',
    },
    async (rec) => {
      const s = await robeShop(9);
      const got: { stars: number; texts: string[]; keys: (string | null)[]; stored: number | null; aiRun: boolean }[] = [];
      for (const [i, stars] of [5, 4, 3, 1].entries()) {
        const chat = new Chat(app, s);
        const { order } = await placeOrder(s, chat, [{ productId: s.robe.id, quantity: 1 }], 'la robe satin bordeaux', {}, `055512345${6 + i}`);
        await s.owner.post(`/orders/${order.id}/deliver`, {}).expect(200);
        await work(app, [s.owner.workspaceId]);
        await chat.sync('the shop marks the order delivered');
        const t = await chat.say(`${stars} ⭐`, [], { quick_reply: { payload: `REVIEW:${order.id}:${stars}` } });
        rec.attach(`conversation-${stars}-stars`, chat.transcript());
        const stored = (await db.order.findUniqueOrThrow({ where: { id: order.id } })).reviewRating;
        rec.seen(`after ${stars} star(s) the customer received ${t.sent.length} message(s): ${t.sent.map((m) => `${q(m.text)} [${templateOf(m)}]`).join(' then ') || 'nothing'}; AI answer: ${t.run ? 'yes' : 'no'}; rating stored on the order: ${stored}`);
        got.push({ stars, texts: t.sent.map((m) => plain(m.text ?? '')), keys: t.sent.map(templateOf), stored, aiRun: !!t.run });
      }
      const HIGH = 'Merci pour votre avis !';
      const LOW = 'Merci pour votre avis. Nous sommes désolés que tout ne se soit pas bien passé : l’équipe de la boutique en tiendra compte.';
      expect(got.map((g) => [g.stars, g.texts, g.stored, g.aiRun])).toEqual([
        [5, [HIGH], 5, false],
        [4, [HIGH], 4, false],
        [3, [LOW], 3, false],
        [1, [LOW], 1, false],
      ]);
    },
  );
});

// --- H. the AI's suggestions must include every orderable product (client row 55, PV-03 D2) -----------------------------------------
type SuggestShop = Shop & { robe: { id: string }; simple: { id: string }; chemise: { id: string }; target: { id: string; name: string; price: number } };
/**
 * A shop where one product (the « target ») is recommended three ways: related product of « Robe satin bordeaux » (cross-sell), higher
 * version of « Robe coton simple » (up-sell), and pack with « Chemise lin blanche » (300 DA off).
 */
const suggestionShop = async (target: Record<string, unknown>): Promise<SuggestShop> => {
  const s = await openShop(app);
  const robe = await createProduct(s.owner, { name: 'Robe satin bordeaux', price: 4500, stock: 9 });
  const simple = await createProduct(s.owner, { name: 'Robe coton simple', price: 2500, stock: 9 });
  const chemise = await createProduct(s.owner, { name: 'Chemise lin blanche', price: 3000, stock: 9 });
  const t = await createProduct(s.owner, { name: 'Sac cuir noir', price: 6200, ...target });
  for (const body of [
    { productId: robe.id, recommendedId: t.id, type: 'cross_sell' },
    { productId: simple.id, recommendedId: t.id, type: 'up_sell' },
    { productId: chemise.id, recommendedId: t.id, type: 'bundle', discount: 300 },
  ]) {
    const res = await s.owner.post('/recommendations', body);
    if (res.status !== 201) setUp(`the rule ${body.type} should have been created`, res.body);
  }
  return { ...s, robe, simple, chemise, target: { id: t.id, name: t.name, price: t.price } };
};
/** The three places a suggestion can reach the customer, each in its own conversation. */
const suggestionsOf = async (s: SuggestShop, rec: Recorder) => {
  const T = s.target;
  // 1. the model's list: the « RECOMMENDATION PAIRS » the server writes in the model's instructions (related product / higher version)
  const a = new Chat(app, s);
  let pairs: string[] = [];
  let stockWord = '';
  const list = await a.say('Bonjour, je voudrais voir la robe satin bordeaux et la robe coton simple', [
    (req) => {
      const system = String(req.system ?? '');
      pairs = system.split('\n').filter((l) => /^- (UP-SELL|CROSS-SELL) /.test(l));
      stockWord = system.split('\n').find((l) => l.includes(`[ID:${T.id}]`) && !/^- (UP-SELL|CROSS-SELL) /.test(l) && !/ALSO:/.test(l.slice(0, 12))) ?? '';
      const offer = pairs.some((l) => l.includes(`→ [ID:${T.id}]`));
      return { reply: `La Robe satin bordeaux est à 4 500 DA et la Robe coton simple à 2 500 DA.${offer ? ` Pour aller avec, je vous propose aussi ${T.name} à ${money(T.price)} DA.` : ''}`, intent: 'SALE', ...(offer ? { recommendations: [{ sourceId: s.robe.id, recommendedId: T.id }] } : {}) };
    },
  ]);
  const pairOf = (kind: string, sourceId: string) => pairs.find((l) => l.startsWith(`- ${kind} [ID:${sourceId}]`) && l.includes(`→ [ID:${T.id}]`)) ?? null;
  const related = pairOf('CROSS-SELL', s.robe.id);
  const higher = pairOf('UP-SELL', s.simple.id);
  const noId = (l: string) => l.replace(/\[ID:[0-9a-f-]+\] /g, '');
  const said = list.sent.filter((m) => m.author === 'ai').map((m) => m.text ?? '').join(' / ');
  rec.attach('conversation-1-model-list', a.transcript());
  // 2. the pack the server adds to the recap
  const b = new Chat(app, s);
  const recap = mustBeRecap(await b.say(LANG.fr.open('la chemise lin blanche', '0555123457'), orderCall('fr', [{ productId: s.chemise.id, quantity: 1 }], { clientPhone: '0555123457' })));
  rec.attach('conversation-2-pack-at-recap', b.transcript());
  // 3. the related product the server adds after the order
  const c = new Chat(app, s);
  const placed = await placeOrder(s, c, [{ productId: s.robe.id, quantity: 1 }], 'la robe satin bordeaux', {}, '0555123458');
  rec.attach('conversation-3-after-order', c.transcript());
  const after = plain(placed.turn.text).split('\n').find((l) => l.startsWith('Pour compléter votre commande')) ?? null;
  const seen = {
    related: !!related,
    higher: !!higher,
    modelSentence: plain(said).includes(T.name),
    pack: (packLine(recap.text) ?? '').includes(T.name),
    afterOrder: (after ?? '').includes(T.name),
  };
  rec.seen(`1. recommendation pairs the server gives the AI in its instructions: ${pairs.map(noId).map(q).join(' ') || 'none'}; the catalogue line of the product there: ${q(noId(stockWord).slice(0, 220)) || 'absent'}`);
  rec.seen(`1. customer received (model's sentence, checked by the server): ${q(said)}`);
  rec.seen(`2. recap of « Chemise lin blanche » received: ${q(recap.text)} → pack line: ${q(packLine(recap.text) ?? 'none')}`);
  rec.seen(`3. confirmation of « Robe satin bordeaux » received: ${q(placed.turn.text)} → suggestion line: ${q(after ?? 'none')}`);
  rec.seen(`« ${T.name} » suggested — as related product in the AI's list: ${seen.related ? 'yes' : 'NO'}; as higher version in the AI's list: ${seen.higher ? 'yes' : 'NO'}; in the AI's sentence the customer received: ${seen.modelSentence ? 'yes' : 'NO'}; as pack at the recap: ${seen.pack ? 'yes' : 'NO'}; after the order: ${seen.afterOrder ? 'yes' : 'NO'}`);
  return seen;
};
const SUGGEST_STEPS = [
  'The product is recommended three ways: related product of « Robe satin bordeaux », higher version of « Robe coton simple », pack with « Chemise lin blanche » (300 DA off)',
  'Customer 1 asks to see the two robes; the AI model\'s sentence is scripted: it proposes the product only if the server listed it in the « recommendation pairs » of the model\'s instructions (related product / higher version)',
  'Customer 2 orders the chemise (create_order scripted): read the pack line of the recap',
  'Customer 3 orders the robe and confirms (create_order scripted): read the suggestion the server adds after the confirmation',
];
const POINT_55 = 'row 55 · PV-03 D2';
const SPEC_55 = '00-known-points.md §1.12 (PV-03 D2, added 20/12): the AI must propose orderable products like the others, in its suggestions (related product / higher version) too';
const EXPECTED_55 = 'The product is suggested like any other one: it is in the related-products and higher-version lists the server gives the AI, the AI\'s sentence proposing it reaches the customer, the recap offers it as a pack, and the server proposes it after the order.';
const expectSuggested = (seen: Awaited<ReturnType<typeof suggestionsOf>>) => expect(seen).toEqual({ related: true, higher: true, modelSentence: true, pack: true, afterOrder: true });

describe('H. row 55 — orderable products in the AI\'s suggestions', () => {
  wfCase(
    {
      id: 'AIS-051', area: 'ai', kind: 'bug', point: POINT_55,
      title: 'A recommended product at stock 0 with « vendre en rupture » ON is suggested like the others',
      factors: { product: 'recommended product: simple, « vendre en rupture » ON', stock: '0', suggestion: 'related product + higher version + pack', language: 'French' },
      steps: ['A shop with « Sac cuir noir » (6 200 DA), stock 0, « Accepter les commandes en rupture de stock » on', ...SUGGEST_STEPS],
      expected: EXPECTED_55,
      spec: SPEC_55,
    },
    async (rec) => {
      const s = await suggestionShop({ stock: 0, sellOutOfStock: true });
      expectSuggested(await suggestionsOf(s, rec));
    },
  );

  wfCase(
    {
      id: 'AIS-052', area: 'ai', kind: 'bug', point: POINT_55,
      title: 'A recommended product whose whole stock is reserved, with « vendre en rupture » ON, is suggested like the others',
      factors: { product: 'recommended product: simple, « vendre en rupture » ON', stock: '2 in stock, both reserved by an order « Nouvelle »', suggestion: 'related product + higher version + pack', language: 'French' },
      steps: ['A shop with « Sac cuir noir » (6 200 DA), stock 2, « Accepter les commandes en rupture de stock » on', 'The team creates an order of 2 sacs for another customer (« Nouvelle »): the 2 units are reserved', ...SUGGEST_STEPS],
      expected: EXPECTED_55,
      spec: SPEC_55,
    },
    async (rec) => {
      const s = await suggestionShop({ stock: 2, sellOutOfStock: true });
      await postOrder(s.owner, orderBody(s.target.id, { items: [{ productId: s.target.id, quantity: 2 }], client: { name: 'Lina Haddad', phone: '0661000001' } })).expect(201);
      rec.seen(`before the chats: « Sac cuir noir » stock ${await stockOf(s.target.id)}, reserved ${await reserved(s, s.target.id)}`);
      expectSuggested(await suggestionsOf(s, rec));
    },
  );

  wfCase(
    {
      id: 'AIS-053', area: 'ai', kind: 'bug', point: POINT_55,
      title: 'A recommended digital product / service (no stock followed) is suggested like the others',
      factors: { product: 'recommended product: digital product / service (stock not followed)', stock: 'none (not tracked)', suggestion: 'related product + higher version + pack', language: 'French' },
      steps: ['A shop with « Carte cadeau numérique » (6 200 DA), a digital product: « suivre le stock » off', ...SUGGEST_STEPS],
      expected: EXPECTED_55,
      spec: SPEC_55,
    },
    async (rec) => {
      const s = await suggestionShop({ name: 'Carte cadeau numérique', trackStock: false, stock: undefined });
      expectSuggested(await suggestionsOf(s, rec));
    },
  );

  wfCase(
    {
      id: 'AIS-054', area: 'ai', kind: 'bug', point: POINT_55,
      title: 'A recommended product that was out of stock and has just been restocked is suggested like the others',
      factors: { product: 'recommended product: simple, « vendre en rupture » OFF', stock: '0, then 10 added (« Alimentation ») a moment before the chats', suggestion: 'related product + higher version + pack', language: 'French' },
      steps: ['A shop with « Sac cuir noir » (6 200 DA), stock 0, « vendre en rupture » off', 'While it is out of stock, a first customer orders the robe and confirms (the server has nothing to suggest)', 'The shop adds 10 units to the stock (« Alimentation »)', ...SUGGEST_STEPS],
      expected: EXPECTED_55,
      spec: SPEC_55,
    },
    async (rec) => {
      const s = await suggestionShop({ stock: 0 });
      const early = new Chat(app, s);
      const before = await placeOrder(s, early, [{ productId: s.robe.id, quantity: 1 }], 'la robe satin bordeaux', {}, '0555123459');
      rec.attach('conversation-0-before-restock', early.transcript());
      rec.seen(`before the restock, confirmation received: ${q(before.turn.text)}`);
      const added = await adjust(s.owner, { productId: s.target.id, type: 'in', quantity: 10, reason: 'restock' });
      if (added.status !== 201) setUp('the restock should have been accepted', added.body);
      rec.seen(`restock done: « Sac cuir noir » stock ${await stockOf(s.target.id)}`);
      expectSuggested(await suggestionsOf(s, rec));
    },
  );

  wfCase(
    {
      id: 'AIS-055', area: 'ai', kind: 'workflow', point: POINT_55,
      title: 'Control: a recommended product at stock 0 with « vendre en rupture » OFF is not suggested to the customer',
      factors: { product: 'recommended product: simple, « vendre en rupture » OFF', stock: '0', suggestion: 'related product + higher version + pack', language: 'French' },
      steps: ['A shop with « Sac cuir noir » (6 200 DA), stock 0, « vendre en rupture » off (it cannot be ordered)', ...SUGGEST_STEPS],
      expected: 'The product that cannot be ordered is not suggested to the customer: no pack line with it in the recap, no suggestion of it after the order, and no sentence of the AI proposing it reaches the customer.',
      spec: `${SPEC_55}; docs/specs/03-functional-modules.md row 13/12 (pack: « the other product is in stock ») and PV-DJABER-01 R8 (cross-sell after the order: « in stock or sold beyond stock »)`,
    },
    async (rec) => {
      const s = await suggestionShop({ stock: 0 });
      const seen = await suggestionsOf(s, rec);
      if (seen.related || seen.higher) rec.note('The server still lists the out-of-stock product in the recommendations it gives the AI model; what protects the customer is only the check of the AI\'s sentence.');
      expect({ pack: seen.pack, afterOrder: seen.afterOrder, modelSentence: seen.modelSentence }).toEqual({ pack: false, afterOrder: false, modelSentence: false });
    },
  );
});

// --- I. changing the quantity of one's own open order (client row 37 case 1, PV-01 R2) -----------------------------------------------
const POINT_37 = 'row 37 · PV-01 R2';
const SPEC_37 = 'PV-DJABER-01 R2 (client row 37, case 1); docs/specs/03-functional-modules.md row 29/11 (A9: create_order replacesOrder — the units of the order it replaces count as free); 04-business-rules.md §3 « Order created » (available = stock − what the OTHER open orders hold)';
/** Stock 8; the customer's own order CMD-1001 (« Nouvelle ») holds 5. */
const ownOrderOfFive = async () => {
  const s = await robeShop(8);
  const chat = new Chat(app, s);
  const first = await placeOrder(s, chat, [{ productId: s.robe.id, quantity: 5 }], '5 robes satin bordeaux');
  if ((await reserved(s, s.robe.id)) !== 5) setUp('the first order should hold 5 units', await reserved(s, s.robe.id));
  return { s, chat, first };
};
const orderLine = (o: { number: string; status: string; items: { quantity: number; productName: string }[] }) => `${o.number} ${o.status} (${o.items.map((i) => `${i.quantity} × ${i.productName}`).join(', ')})`;

describe('I. row 37 — the customer changes the quantity of their own open order', () => {
  wfCase(
    {
      id: 'AIS-056', area: 'ai', kind: 'works', point: POINT_37,
      title: 'Stock 8, the customer\'s own order holds 5: changing it to 8 is accepted (the 5 reserved units are its own)',
      factors: { stock: '8 in stock, 5 reserved by the customer\'s own order', change: 'quantity 5 → 8', status: 'new (not confirmed by the shop)', product: 'simple, « vendre en rupture » OFF', language: 'French' },
      steps: ['A shop with « Robe satin bordeaux », stock 8', 'The customer orders 5 robes through the AI and confirms: CMD-1001, « Nouvelle », 5 units reserved (3 free for anyone else)', 'The customer writes « je veux changer ma commande CMD-1001 : mettez 8 robes au lieu de 5 »', 'The AI model\'s decision is scripted: create_order with 8 robes and « replaces CMD-1001 »; the server writes the recap', 'The customer answers « oui »'],
      expected: 'The change is accepted — never « only 3 left »: the server writes a recap with 8 robes that says it replaces CMD-1001. After « oui »: a new order with 8 robes (« Nouvelle »), CMD-1001 cancelled, the stock still 8 with 8 units reserved.',
      spec: SPEC_37,
    },
    async (rec) => {
      const { s, chat } = await ownOrderOfFive();
      const t = await chat.say('je veux changer ma commande CMD-1001 : mettez 8 robes au lieu de 5', orderCall('fr', [{ productId: s.robe.id, quantity: 8 }], { replacesOrder: 'CMD-1001' }));
      rec.seen(`server answer to the change: ${t.result?.error?.code ?? JSON.stringify(t.result).slice(0, 300)}${t.result?.error?.available !== undefined ? `, available ${t.result.error.available}` : ''}`);
      rec.seen(`customer received: ${q(t.text || t.sent.map((m) => m.text).join(' / '))}`);
      const accepted = t.result?.error?.code === 'CONFIRMATION_REQUIRED' && t.result?.recapToShow === true;
      const yes = accepted ? await chat.say('oui') : null;
      save(rec, chat);
      const orders = await ordersOf(s);
      const stock = { stock: await stockOf(s.robe.id), reserved: await reserved(s, s.robe.id) };
      if (yes) rec.seen(`after « oui », customer received: ${q(yes.text)}`);
      rec.seen(`orders: ${orders.map(orderLine).join(' | ')}; stock ${stock.stock}, reserved ${stock.reserved}`);
      expect(t.result).toMatchObject({ error: { code: 'CONFIRMATION_REQUIRED' }, recapToShow: true });
      expect(plain(t.text)).toContain('- 8 × Robe satin bordeaux : 36 000 DA');
      expect(t.text).toContain('Elle remplacera la commande CMD-1001.');
      expect(orders.map((o) => [o.number, o.status, o.items.map((i) => i.quantity)])).toEqual([['CMD-1001', 'cancelled', [5]], ['CMD-1002', 'new', [8]]]);
      expect(stock).toEqual({ stock: 8, reserved: 8 });
    },
  );

  wfCase(
    {
      id: 'AIS-057', area: 'ai', kind: 'workflow', point: POINT_37,
      title: 'Same change when the AI forgets to say it is a change: the server does not answer « only 3 left », it points to the change of CMD-1001',
      factors: { stock: '8 in stock, 5 reserved by the customer\'s own order', change: 'quantity 5 → 8, first sent as a plain new order', status: 'new (not confirmed by the shop)', product: 'simple, « vendre en rupture » OFF', language: 'French' },
      steps: ['Stock 8; the customer\'s own order CMD-1001 (« Nouvelle ») holds 5', 'The customer writes « je veux changer ma commande CMD-1001 : mettez 8 robes au lieu de 5 »', 'The AI model\'s decisions are scripted: first create_order with 8 robes WITHOUT saying which order it replaces (as the client saw); then, as the server\'s answer tells it, create_order again with « replaces CMD-1001 »'],
      expected: 'To the first call the server does not answer « 3 left »: it answers that the customer\'s own order CMD-1001 holds 5 and that 8 is possible as a change of that order. The second call gives the recap with 8 robes replacing CMD-1001. The customer never reads « 3 ».',
      spec: SPEC_37,
    },
    async (rec) => {
      const { s, chat } = await ownOrderOfFive();
      const t = await chat.say('je veux changer ma commande CMD-1001 : mettez 8 robes au lieu de 5', [
        { toolCalls: [{ name: 'create_order', args: orderArgs('fr', [{ productId: s.robe.id, quantity: 8 }]) }] },
        { toolCalls: [{ name: 'create_order', args: orderArgs('fr', [{ productId: s.robe.id, quantity: 8 }], { replacesOrder: 'CMD-1001' }) }] },
        { reply: '', intent: 'SALE' },
      ]);
      save(rec, chat);
      const first = t.calls.filter((c) => c.name === 'create_order')[0]?.result;
      const second = t.calls.filter((c) => c.name === 'create_order')[1]?.result;
      rec.seen(`server answer to the plain order of 8: ${first?.error?.code}, available ${first?.error?.available}, as a change of ${first?.error?.asChangeOf ?? 'no order named'}; what it tells the AI: ${q(first?.error?.say)}`);
      rec.seen(`server answer to the change of CMD-1001: ${second?.error?.code ?? JSON.stringify(second ?? null).slice(0, 200)}`);
      rec.seen(`customer received: ${q(t.sent.map((m) => m.text).join(' / '))}`);
      expect(first).toMatchObject({ ok: false, error: { code: 'ORDER_INSUFFICIENT_STOCK', available: 8, asChangeOf: 'CMD-1001' } });
      expect(second).toMatchObject({ error: { code: 'CONFIRMATION_REQUIRED' }, recapToShow: true });
      expect(plain(t.text)).toContain('- 8 × Robe satin bordeaux : 36 000 DA');
      expect(t.text).toContain('Elle remplacera la commande CMD-1001.');
    },
  );

  wfCase(
    {
      id: 'AIS-058', area: 'ai', kind: 'workflow', point: POINT_37,
      title: 'Stock 8, own order of 5: changing it to 9 is refused (only 8 exist), the order stays as it is',
      factors: { stock: '8 in stock, 5 reserved by the customer\'s own order', change: 'quantity 5 → 9', status: 'new (not confirmed by the shop)', product: 'simple, « vendre en rupture » OFF', language: 'French' },
      steps: ['Stock 8; the customer\'s own order CMD-1001 (« Nouvelle ») holds 5', 'The customer writes « je veux changer ma commande CMD-1001 : mettez 9 robes au lieu de 5 »', 'The AI model\'s decision is scripted: create_order with 9 robes and « replaces CMD-1001 »; after the server\'s answer its sentence is scripted: « Il n\'y a que 8 Robe satin bordeaux disponibles pour votre commande. Voulez-vous que je la passe à 8 ? »'],
      expected: 'The server refuses: 8 is the most this order can hold (3 free + its own 5). No recap for 9. CMD-1001 stays « Nouvelle » with 5 robes, 5 units reserved. The customer is offered 8.',
      spec: SPEC_37,
    },
    async (rec) => {
      const { s, chat } = await ownOrderOfFive();
      const t = await chat.say('je veux changer ma commande CMD-1001 : mettez 9 robes au lieu de 5', [{ toolCalls: [{ name: 'create_order', args: orderArgs('fr', [{ productId: s.robe.id, quantity: 9 }], { replacesOrder: 'CMD-1001' }) }] }, sentence('Il n\'y a que 8 Robe satin bordeaux disponibles pour votre commande. Voulez-vous que je la passe à 8 ?')]);
      save(rec, chat);
      const orders = await ordersOf(s);
      const held = await reserved(s, s.robe.id);
      rec.seen(`server answer to the change: ${t.result?.error?.code ?? JSON.stringify(t.result).slice(0, 300)}, available ${t.result?.error?.available}`);
      rec.seen(`customer received (model's sentence, checked by the server): ${q(t.sent.map((m) => m.text).join(' / '))}`);
      rec.seen(`orders: ${orders.map(orderLine).join(' | ')}; reserved ${held}`);
      expect(t.result).toMatchObject({ ok: false, error: { code: 'ORDER_INSUFFICIENT_STOCK', available: 8 } });
      expect(t.sent.map((m) => m.text).join(' ')).not.toContain('Répondez « oui »');
      expect(orders.map((o) => [o.number, o.status, o.items.map((i) => i.quantity)])).toEqual([['CMD-1001', 'new', [5]]]);
      expect(held).toBe(5);
      expect(t.text).toContain('8');
    },
  );

  wfCase(
    {
      id: 'AIS-059', area: 'ai', kind: 'workflow', point: POINT_37,
      title: 'Stock 8, own order of 5, another customer\'s order holds 2: changing to 8 is refused (6 at most), both orders stay as they are',
      factors: { stock: '8 in stock, 5 reserved by the customer\'s own order, 2 by another order « Nouvelle »', change: 'quantity 5 → 8', status: 'new (not confirmed by the shop)', product: 'simple, « vendre en rupture » OFF', language: 'French' },
      steps: ['Stock 8; the customer\'s own order CMD-1001 (« Nouvelle ») holds 5', 'The team creates an order of 2 robes for another customer (CMD-1002, « Nouvelle »): 7 units reserved in all, 1 free', 'The customer writes « je veux changer ma commande CMD-1001 : mettez 8 robes au lieu de 5 »', 'The AI model\'s decision is scripted: create_order with 8 robes and « replaces CMD-1001 »; after the server\'s answer its sentence is scripted: « Il n\'y a que 6 Robe satin bordeaux disponibles pour votre commande. Voulez-vous que je la passe à 6 ? »'],
      expected: 'The server refuses: this order can hold 6 at most (1 free + its own 5); the 2 units of the other customer are not taken. No recap for 8. CMD-1001 stays with 5 robes, CMD-1002 with 2. The customer is offered 6.',
      spec: SPEC_37,
    },
    async (rec) => {
      const { s, chat } = await ownOrderOfFive();
      await postOrder(s.owner, orderBody(s.robe.id, { items: [{ productId: s.robe.id, quantity: 2 }], client: { name: 'Lina Haddad', phone: '0661000001' } })).expect(201);
      const t = await chat.say('je veux changer ma commande CMD-1001 : mettez 8 robes au lieu de 5', [{ toolCalls: [{ name: 'create_order', args: orderArgs('fr', [{ productId: s.robe.id, quantity: 8 }], { replacesOrder: 'CMD-1001' }) }] }, sentence('Il n\'y a que 6 Robe satin bordeaux disponibles pour votre commande. Voulez-vous que je la passe à 6 ?')]);
      save(rec, chat);
      const orders = await ordersOf(s);
      const held = await reserved(s, s.robe.id);
      rec.seen(`server answer to the change: ${t.result?.error?.code ?? JSON.stringify(t.result).slice(0, 300)}, available ${t.result?.error?.available}`);
      rec.seen(`customer received (model's sentence, checked by the server): ${q(t.sent.map((m) => m.text).join(' / '))}`);
      rec.seen(`orders: ${orders.map(orderLine).join(' | ')}; reserved ${held}`);
      expect(t.result).toMatchObject({ ok: false, error: { code: 'ORDER_INSUFFICIENT_STOCK', available: 6 } });
      expect(t.sent.map((m) => m.text).join(' ')).not.toContain('Répondez « oui »');
      expect(orders.map((o) => [o.number, o.status, o.items.map((i) => i.quantity)])).toEqual([['CMD-1001', 'new', [5]], ['CMD-1002', 'new', [2]]]);
      expect(held).toBe(7);
    },
  );
});
