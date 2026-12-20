// Helpers of the « ai » workflow cases (ai-chat.spec.ts): fake Messenger customers, what the AI did with each message
// (tool called, messages sent and in which order), the unfinished-order rows, and the timing kept on each AI run.
// The AI model of the local servers is the FAKE keyword brain: these helpers read what the SERVER did around it.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import type { APIRequestContext, Page } from '@playwright/test';
import { API, authHeaders, type Account } from '../../e2e/support/m1';
import { seedCategory, seedProduct, sku } from '../../e2e/support/m2';
import { activeAgent, inject, messagesOf, realGet, realPost, refreshToken, setupShop, type RealAgent, type RealMessage, type Shop } from '../../e2e/support/m4-real';
import { subscribe } from '../../e2e/support/m9';
import { adminHeaders, platformAdmin } from '../../e2e/support/m10-help';

/* ---------- a valid one-colour PNG (the API re-encodes real pictures only) ---------- */
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf: Buffer) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, sum]);
};
export const png = (side: number, shade: number) => {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(side, 0);
  head.writeUInt32BE(side, 4);
  head[8] = 8;
  head[9] = 2;
  const raw = Buffer.alloc((side * 3 + 1) * side, shade);
  for (let y = 0; y < side; y++) raw[y * (side * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};

/** `POST /products/:id/images` (one small PNG). */
export async function addImage(request: APIRequestContext, a: Account, productId: string, shade: number) {
  const send = () => request.post(`${API}/products/${productId}/images`, { headers: authHeaders(a), multipart: { file: { name: `photo-${shade}.png`, mimeType: 'image/png', buffer: png(320, shade) } } });
  let res = await send();
  if (res.status() === 401) {
    await refreshToken(request, a);
    res = await send();
  }
  if (!res.ok()) throw new Error(`POST /products/${productId}/images → ${res.status()} ${await res.text()}`);
}

/* ---------- the local development database (read; one documented write: ageing an exchange) ---------- */
export async function db<T = Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T[]> {
  const require = createRequire(resolve(__dirname, '../../package.json'));
  const { Client } = require('pg') as { Client: new (o: { connectionString: string }) => { connect(): Promise<void>; query(q: string, p: unknown[]): Promise<{ rows: T[] }>; end(): Promise<void> } };
  const client = new Client({ connectionString: process.env.E2E_DATABASE_URL ?? 'postgresql://djaber:djaber@localhost:54329/djaber' });
  await client.connect();
  try {
    return (await client.query(query, params)).rows;
  } finally {
    await client.end();
  }
}

/* ---------- one customer message and everything the shop sent back for it ---------- */
export type Sent = RealMessage & { deliveryStatus?: string };
export type Turn = { customer: Sent; out: Sent[]; ms: number };
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const conversations = new Map<string, string>();

/**
 * Sends one customer message on a fake Messenger page and waits for the answer: every message stored after it (AI text,
 * product cards, galleries, system texts), once all of them left for Messenger (`deliveryStatus` no longer `pending`)
 * and nothing new arrived for `quietMs`. `expectOut: 0` waits `quietMs` only (a message the AI must not answer).
 */
export async function say(request: APIRequestContext, a: Account, o: { channelId: string; sender: string; text?: string; image?: boolean; expectOut?: number; timeoutMs?: number; quietMs?: number }): Promise<Turn & { conversationId: string }> {
  const name = `Client ${o.sender.padStart(4, '0').slice(-4)}`;
  const find = async () => (await realGet<{ id: string; client: { name: string }; channel: { id: string } }[]>(request, a, '/conversations')).find((c) => c.client.name === name && c.channel.id === o.channelId)?.id ?? '';
  const sorted = async (id: string) => ((await messagesOf(request, a, id)) as Sent[]).slice().sort((x, y) => (x.id < y.id ? -1 : 1)); // uuid v7: creation order
  const cacheKey = `${a.workspaceId}:${o.channelId}:${o.sender}`;
  // an order created for the customer renames the client of the conversation: the id is remembered, not looked up by name again
  let conversationId = conversations.get(cacheKey) ?? (await find());
  const before = conversationId ? (await sorted(conversationId)).filter((m) => m.author === 'customer').length : 0;
  const started = Date.now();
  await inject(request, a, { channelId: o.channelId, sender: o.sender, text: o.text, image: o.image });
  const end = started + (o.timeoutMs ?? 90_000);
  while (!conversationId && Date.now() < end) {
    await sleep(300);
    conversationId = await find();
  }
  if (!conversationId) throw new Error(`conversation of ${name} not stored (is the worker running?)`);
  conversations.set(cacheKey, conversationId);
  const want = o.expectOut ?? 1;
  const quiet = o.quietMs ?? 1500;
  let customer: Sent | undefined;
  let out: Sent[] = [];
  let lastChange = Date.now();
  let lastKey = '';
  for (;;) {
    const all = await sorted(conversationId);
    const mine = all.filter((m) => m.author === 'customer');
    customer = mine.length > before ? mine[mine.length - 1] : undefined;
    out = customer ? all.slice(all.indexOf(customer) + 1).filter((m) => m.author !== 'customer') : [];
    const key = out.map((m) => `${m.id}:${m.deliveryStatus}`).join('|');
    if (key !== lastKey) {
      lastKey = key;
      lastChange = Date.now();
    }
    const settled = out.every((m) => m.deliveryStatus !== 'pending') && Date.now() - lastChange >= quiet;
    if (customer && settled && (out.length >= want || want === 0)) break;
    if (Date.now() > end) {
      if (customer && (want === 0 || out.length)) break;
      throw new Error(`no answer to « ${o.text ?? '[image]'} » of ${name} after ${Math.round((Date.now() - started) / 1000)} s (is the worker running?)`);
    }
    await sleep(350);
  }
  return { conversationId, customer: customer!, out, ms: Date.now() - started };
}

export type Card = { productId: string; name: string; price: number; priceMax?: number; imageUrl: string | null; variants?: string };
export const cardsOf = (m: Sent): Card[] => ((m.payload as { cards?: Card[] } | null)?.cards ?? []) as Card[];
export const isGallery = (m: Sent) => !!(m.payload as { gallery?: boolean } | null)?.gallery;
const hms = (iso: string) => new Date(iso).toISOString().slice(11, 23);
const kindOf = (m: Sent) => (m.type === 'product_cards' ? (isGallery(m) ? 'PHOTO GALLERY' : 'PRODUCT CARDS') : m.author === 'system' ? 'SYSTEM TEXT' : 'TEXT');

/** « 1) 10:02:03.120 TEXT « … » → 2) 10:02:03.410 PRODUCT CARDS [Robe satin 4900 DA, photo] » in the order Messenger got them. */
export function describe(t: Turn): string {
  const bySend = t.out.slice().sort((x, y) => (x.sentAt < y.sentAt ? -1 : x.sentAt > y.sentAt ? 1 : x.id < y.id ? -1 : 1));
  const parts = bySend.map((m, i) => {
    const cards = cardsOf(m);
    const body = cards.length ? `[${cards.map((c) => `${c.name} ${c.price}${c.priceMax ? `–${c.priceMax}` : ''} DA${c.variants ? ` (${c.variants})` : ''}, ${c.imageUrl ? 'with photo' : 'no photo'}`).join(' | ')}]` : `« ${(m.text ?? '').replace(/\s+/g, ' ').slice(0, 700)} »`;
    return `${i + 1}) ${hms(m.sentAt)} ${kindOf(m)} ${body}${m.deliveryStatus && m.deliveryStatus !== 'sent' ? ` (${m.deliveryStatus})` : ''}`;
  });
  return `customer ${hms(t.customer.sentAt)} « ${(t.customer.text ?? '[image]').slice(0, 120)} » ⇒ ${parts.length ? parts.join(' → ') : 'NOTHING SENT'}`;
}
/** The kinds in the order Messenger got them: ['TEXT', 'PRODUCT CARDS']. */
export const sendOrder = (t: Turn): string[] => t.out.slice().sort((x, y) => (x.sentAt < y.sentAt ? -1 : x.sentAt > y.sentAt ? 1 : x.id < y.id ? -1 : 1)).map(kindOf);
export const aiText = (t: Turn) => t.out.filter((m) => m.author === 'ai' && m.type === 'text').map((m) => m.text ?? '').join(' ');
export const allCards = (t: Turn) => t.out.flatMap(cardsOf);

/* ---------- what the AI did (GET /messages/:id/ai-run) ---------- */
export type Run = { id: string; status: string; intent: string | null; latencyMs: number | null; credits: number | null; toolCalls: { name: string; args: unknown; result: unknown }[]; startedAt: string };
export async function runOf(request: APIRequestContext, a: Account, t: Turn): Promise<Run | null> {
  const m = t.out.find((x) => x.aiRunId);
  if (!m) return null;
  return realGet<Run>(request, a, `/messages/${m.id}/ai-run`).catch(() => null);
}
export const toolsOf = (r: Run | null) => (r ? (r.toolCalls.length ? r.toolCalls.map((c) => c.name).join(' + ') : 'no tool') : 'no AI run');

/* ---------- « Commandes non finalisées » ---------- */
export type UnfinishedItem = { productId: string; name: string; quantity: number; missing: boolean; available: number | null };
export type Unfinished = { id: string; reason: 'contact' | 'cart' | 'out_of_stock'; status: string; conversationId: string; customer: { name: string; phone: string | null }; items: UnfinishedItem[]; recapShown: boolean; createdAt: string; order: { id: string; number: string } | null };
export const unfinished = (request: APIRequestContext, a: Account, status: 'open' | 'closed' = 'open') => realGet<Unfinished[]>(request, a, `/orders/unfinished?status=${status}&pageSize=100`);
export const rowText = (r: Unfinished | undefined) => (r ? `reason=${r.reason}, phone=${r.customer.phone ?? 'none'}, products=[${r.items.map((i) => `${i.name}×${i.quantity}${i.missing ? ` (missing, ${i.available ?? 0} left)` : ''}`).join(', ') || 'none'}]` : 'NO ROW');

/* ---------- numbers ---------- */
export const stats = (values: number[]) => {
  const s = values.slice().sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  return { n: s.length, min: s[0] ?? 0, median: s.length ? (s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2)) : 0, max: s[s.length - 1] ?? 0 };
};

/* ---------- the shop of the file: one owner, the fake pages, a small catalogue validated by a platform admin, one active agent ---------- */
export type AiProduct = { id: string; name: string; price: number; stock: number | null; variants: { id: string; name: string; stock: number }[] };
export type AiShop = Shop & {
  agent: RealAgent;
  /** « Mode femme » — in stock (7), 2 photos */ robe: AiProduct;
  /** « Mode femme » — stock 0, « vendre en rupture » ON, 2 photos */ montre: AiProduct;
  /** « Mode femme » — variants S (4) · M (6) · L (0) */ gandoura: AiProduct;
  /** « Mode femme » — Arabic name, in stock (12) */ abaya: AiProduct;
  /** « Mode femme » — in stock (400), no photo: the product of the orders the cases create */ foulard: AiProduct;
  /** « Mode femme » — in stock (400): the second product of the orders the cases create */ ceinture: AiProduct;
  /** « Sacs » — stock 0, « vendre en rupture » OFF, 2 photos */ sac: AiProduct;
  /** « Sacs » — control, in stock (9) */ pochette: AiProduct;
  /** « Bijoux » — control, in stock (9) */ collier: AiProduct;
  /** « Bijoux » — stock 0, « vendre en rupture » ON */ bague: AiProduct;
  /** « Chaussures » — control, in stock (9) */ basket: AiProduct;
  /** « Chaussures » — stock 3, « vendre en rupture » ON (a case reserves the 3) */ mocassin: AiProduct;
  /** « Formations » — control, in stock (9) */ kit: AiProduct;
  /** « Formations » — digital product, stock not tracked */ cours: AiProduct;
  /** « Tapis » — control, in stock (9) */ tapisSalon: AiProduct;
  /** « Tapis » — stock 0, « vendre en rupture » OFF: one of them is restocked by the « just restocked » case at each attempt */ tapisPool: AiProduct[];
  /** « Parfums » — stock 10, « vendre en rupture » OFF (a case reserves the 10) */ parfum: AiProduct;
  all: AiProduct[];
  /** how the catalogue became visible to the AI, for the steps of the cases */ approved: number;
};

/**
 * On this platform every product waits for a super admin before the AI may show it (`moderation_policy.manualReviewAll`,
 * the default): the catalogue is validated through the real admin route, by a platform admin created for this file.
 * Names are chosen so that no usual word of a customer message is a piece of a product name (the server's search matches
 * any word of 2 letters or more as a piece of a name: « mon » finds « Montre », « je » finds « Djellaba »).
 */
export async function makeAiShop(request: APIRequestContext, prefix: string): Promise<AiShop> {
  const shop = await setupShop(request, prefix, { products: false });
  const a = shop.owner;
  const cat: Record<string, string> = {};
  for (const name of ['Mode femme', 'Sacs', 'Bijoux', 'Chaussures', 'Formations', 'Tapis', 'Parfums']) cat[name] = (await seedCategory(request, a, name)).id;
  const mk = async (category: string, name: string, price: number, stock: number | null, extra: Record<string, unknown> = {}): Promise<AiProduct> => {
    const p = await seedProduct(request, a, { name, price, sku: sku('QZ'), categoryId: cat[category], ...(extra.variants || stock === null ? {} : { stock }), ...(stock === null ? { trackStock: false } : {}), ...extra });
    return { id: p.id, name, price, stock, variants: p.variants ?? [] };
  };
  const robe = await mk('Mode femme', 'Robe satin', 4900, 7);
  const montre = await mk('Mode femme', 'Montre dorée', 8900, 0, { sellOutOfStock: true });
  const gandoura = await mk('Mode femme', 'Gandoura kabyle', 3500, 10, {
    variants: [
      { name: 'S', price: 3500, stock: 4, sku: sku('QZV'), attributes: { Taille: 'S' } },
      { name: 'M', price: 3700, stock: 6, sku: sku('QZV'), attributes: { Taille: 'M' } },
      { name: 'L', price: 3900, stock: 0, sku: sku('QZV'), attributes: { Taille: 'L' } },
    ],
  });
  const abaya = await mk('Mode femme', 'عباية سوداء', 6900, 12);
  const foulard = await mk('Mode femme', 'Foulard soie', 2400, 400);
  const ceinture = await mk('Mode femme', 'Ceinture tressée', 1200, 400);
  const sac = await mk('Sacs', 'Sac cuir', 5200, 0, { sellOutOfStock: false });
  const pochette = await mk('Sacs', 'Pochette soirée', 1900, 9);
  const collier = await mk('Bijoux', 'Collier perles', 2600, 9);
  const bague = await mk('Bijoux', 'Bague argent', 3100, 0, { sellOutOfStock: true });
  const basket = await mk('Chaussures', 'Basket blanche', 5600, 9);
  const mocassin = await mk('Chaussures', 'Mocassin daim', 6400, 3, { sellOutOfStock: true });
  const kit = await mk('Formations', 'Kit couture', 1500, 9);
  const cours = await mk('Formations', 'Cours couture vidéo', 2000, null);
  const tapisSalon = await mk('Tapis', 'Tapis salon', 7800, 9);
  const tapisPool = [await mk('Tapis', 'Tapis kilim', 9500, 0, { sellOutOfStock: false }), await mk('Tapis', 'Tapis berbère', 9700, 0, { sellOutOfStock: false }), await mk('Tapis', 'Tapis touareg', 9900, 0, { sellOutOfStock: false })];
  const parfum = await mk('Parfums', 'Parfum oud', 4200, 10, { sellOutOfStock: false });
  let shade = 40;
  for (const p of [robe, sac, montre]) for (let i = 0; i < 2; i++) await addImage(request, a, p.id, (shade += 25));
  // the pictures are re-encoded by the worker before the moderator sees them
  const end = Date.now() + 60_000;
  for (;;) {
    const withPhotos = await Promise.all([robe, sac, montre].map((p) => realGet<{ images: { processed: boolean }[] }>(request, a, `/products/${p.id}`)));
    if (withPhotos.every((p) => p.images.length === 2 && p.images.every((i) => i.processed)) || Date.now() > end) break;
    await sleep(700);
  }
  const admin = await platformAdmin(request, 'super_admin', prefix);
  const pending = async () => ((await (await request.get(`${API}/admin/moderation/items?pageSize=100&status=pending&workspaceId=${a.workspaceId}`, { headers: adminHeaders(admin) })).json()) as { data: { id: string }[] }).data ?? [];
  let approved = 0;
  for (let round = 0; round < 4; round++) {
    const items = await pending();
    if (!items.length && round) break;
    for (const it of items) {
      const res = await request.post(`${API}/admin/moderation/items/${it.id}/approve`, { headers: adminHeaders(admin), data: {} });
      if (!res.ok()) throw new Error(`approve ${it.id} → ${res.status()} ${await res.text()}`);
      approved++;
    }
    await sleep(800);
  }
  const agent = await activeAgent(request, a, { name: 'Vendeur QA', channelId: shop.facebook.id });
  const all = [robe, montre, gandoura, abaya, foulard, ceinture, sac, pochette, collier, bague, basket, mocassin, kit, cours, tapisSalon, ...tapisPool, parfum];
  return { ...shop, agent, robe, montre, gandoura, abaya, foulard, ceinture, sac, pochette, collier, bague, basket, mocassin, kit, cours, tapisSalon, tapisPool, parfum, all, approved };
}

// One shop per RUN, not per worker: a case that stays KO makes Playwright start a new worker (and `beforeAll` again).
// The shop of the run is kept in a temp file keyed by the runner's process id, so a run signs up once; the number of
// the next fake customer is kept there too (a restarted worker must not reuse a customer of an earlier case).
const CACHE = join(tmpdir(), 'djaber-wfaic-shop.json');
type Saved = { runner: number; shop: AiShop; seq: number };
const saved = (): Saved | null => {
  if (!existsSync(CACHE)) return null;
  try {
    const s = JSON.parse(readFileSync(CACHE, 'utf8')) as Saved;
    return s.runner === process.ppid ? s : null;
  } catch {
    return null;
  }
};
export async function aiShop(request: APIRequestContext): Promise<AiShop> {
  const known = saved();
  if (known) return known.shop; // the token is renewed by the first API call that meets a 401
  const shop = await makeAiShop(request, 'wfaic');
  writeFileSync(CACHE, JSON.stringify({ runner: process.ppid, shop, seq: 1000 } satisfies Saved));
  return shop;
}
/** A fake Messenger customer nobody used yet in this run (« Client 1042 »): the counter lives in a temp file of the run, so a restarted worker goes on from it. */
export function newSender(): string {
  const n = Number(runNote('seq') ?? '1000') + 1;
  runNote('seq', String(n));
  return String(n);
}

/* ---------- products as the shop sees them ---------- */
export type ProductNow = { id: string; name: string; price: number; stock: number | null; trackStock: boolean; sellOutOfStock: boolean; hasVariants: boolean; stockDetail?: { total: number; reserved: number; availableForAi: number }; moderation?: unknown; moderationStatus?: unknown; variants?: { name: string; stock: number; price: number }[] };
export const productNow = (request: APIRequestContext, a: Account, id: string) => realGet<ProductNow>(request, a, `/products/${id}`);
/** Manual « Entrée » of the stock screen (`POST /stock/adjustments`, Idempotency-Key). */
export const stockIn = (request: APIRequestContext, a: Account, productId: string, quantity: number) => realPost<unknown>(request, a, '/stock/adjustments', { productId, type: 'in', quantity, reason: 'restock' }, { 'Idempotency-Key': randomUUID() });

/** `POST /orders` (Idempotency-Key): an order of the shop, home delivery in Alger — for a Messenger customer when `conversationId` is given. */
export type Placed = { id: string; number: string; status: string; version: number };
export async function placeOrder(request: APIRequestContext, a: Account, o: { productId: string; quantity?: number; phone: string; name?: string; conversationId?: string; status?: 'new' | 'confirmed' }): Promise<Placed> {
  const communes = ((await (await request.get(`${API}/geo/wilayas/16/communes`)).json()) as { data: { id: number }[] }).data;
  return realPost<Placed>(
    request,
    a,
    '/orders',
    { client: { name: o.name ?? 'Client QA', phone: o.phone }, items: [{ productId: o.productId, quantity: o.quantity ?? 1 }], delivery: { wilayaId: 16, communeId: communes[0]!.id, isStopdesk: false, address: 'Cité 500 logements, bât. 12, n° 4' }, paymentMethod: 'cash', status: o.status ?? 'new', ...(o.conversationId ? { conversationId: o.conversationId } : {}) },
    { 'Idempotency-Key': randomUUID() },
  );
}
export type OrderNow = { id: string; number: string; status: string; deliveryStatus: string; orderedAt: string; items: { name?: string; productName?: string; quantity: number }[]; source?: unknown };
export const orderNow = (request: APIRequestContext, a: Account, id: string) => realGet<OrderNow>(request, a, `/orders/${id}`);

/* ---------- search results as the AI got them ---------- */
export type Found = { id: string; name: string; price: number; stock: string; variants?: { name: string; stock: string; price?: number }[]; imageUrl?: string | null; category?: string };
/** The products of every `search_products` result of a run or of a test-chat turn. */
export const foundIn = (calls: { name: string; result: unknown }[] | undefined): Found[] => (calls ?? []).filter((c) => c.name === 'search_products').flatMap((c) => ((c.result as { products?: Found[] } | null)?.products ?? []) as Found[]);
export const foundText = (f: Found[]) => (f.length ? f.map((p) => `${p.name} = « ${p.stock} », ${p.price} DA`).join(' ; ') : 'nothing found');

/** Text without any kind of space, to look for « Robe satin à 4 900 DA » whatever the spaces used. */
export const squash = (s: string) => s.replace(/[\s   ]/g, '');
/** Does the text give this product with this price (« Robe satin — 4 900 DA », « Robe satin à 4 900 DA », « … à partir de 3 500 DA », « عباية سوداء — 6 900 دج ») ? */
export const namesWithPrice = (text: string, name: string, price: number) => {
  const t = squash(text);
  return ['—', 'à', 'àpartirde'].some((link) => ['DA', 'دج'].some((unit) => t.includes(`${squash(name)}${link}${price}${unit}`)));
};

/* ---------- the test chat (playground) screen ---------- */
export type PgTurn = { reply: string; status: string; language: string; toolCalls: { name: string; args: unknown; result: unknown; simulated: boolean }[]; cards: { productId: string; name: string; price: number; priceMax?: number; imageUrl: string | null }[]; systemMessages: { key: string; text: string }[]; creditsInProd: number; hourlyUsed?: number };
/**
 * Types one customer message in the test chat screen of the agent and waits for the answer shown there. Returns what the
 * screen received from the server for that turn (reply, tools, cards) and the text of the turn as displayed.
 */
export async function playgroundAsk(page: Page, agentId: string, o: { text?: string; image?: Buffer; fresh?: boolean }): Promise<{ turn: PgTurn; shown: string; inspector: string }> {
  if (o.fresh !== false || !page.url().includes(`/agents/${agentId}/playground`)) {
    await page.goto(`/fr/agents/${agentId}/playground`);
    await page.getByTestId('playground-send').waitFor({ timeout: 60_000 });
  }
  const turns = page.getByTestId('playground-turn');
  const before = await turns.count();
  if (o.image) {
    await page.locator('input[type=file]').first().setInputFiles({ name: 'photo-client.png', mimeType: 'image/png', buffer: o.image });
    await page.getByTestId('playground-attachment').waitFor({ timeout: 30_000 });
  }
  if (o.text) await page.getByRole('textbox', { name: /Écrire comme un client/ }).fill(o.text);
  const answered = page.waitForResponse((r) => r.url().includes(`/agents/${agentId}/test`) && r.request().method() === 'POST', { timeout: 90_000 });
  await page.getByTestId('playground-send').click();
  const res = await answered;
  const body = (await res.json().catch(() => ({}))) as { data?: PgTurn; error?: { code: string; message: string } };
  if (!body.data) throw new Error(`test chat: ${res.status()} ${JSON.stringify(body.error ?? body)}`);
  await turns.nth(before).waitFor({ timeout: 60_000 });
  await page.waitForTimeout(600);
  const shown = (await turns.nth(before).innerText()).replace(/\s+/g, ' ').trim();
  const inspector = (await page.getByTestId('inspector').innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
  return { turn: body.data, shown, inspector };
}

/* ---------- the conversation in the inbox screen ---------- */
/** Opens the conversation in the inbox and returns the text of its thread, as a member of the shop reads it. */
export async function openThread(page: Page, conversationId: string): Promise<string> {
  await page.goto(`/fr/inbox/${conversationId}`);
  await page.getByTestId('thread').waitFor({ timeout: 60_000 });
  await page.locator('[data-testid=messages] [data-message]').first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(500);
  return (await page.getByTestId('messages').innerText()).replace(/\s+/g, ' ').trim();
}
/** Opens « Commandes non finalisées » (tab « À traiter » or « Clôturées ») and returns the text of one row ('' when the row is not listed). */
export async function openUnfinished(page: Page, rowId: string | null, tab: 'open' | 'closed' = 'open'): Promise<string> {
  await page.goto('/fr/orders/unfinished');
  await page.locator('[data-tab="open"]').waitFor({ timeout: 60_000 });
  if (tab === 'closed') await page.locator('[data-tab="closed"]').click();
  if (!rowId) {
    await page.waitForTimeout(1500);
    return '';
  }
  const row = page.locator(`tr[data-row="${rowId}"]`);
  await row.waitFor({ timeout: 20_000 }).catch(() => undefined);
  return (await row.count()) ? (await row.innerText()).replace(/\s+/g, ' ').trim() : '';
}

/* ---------- a second shop with a LONG catalogue (PV-01 D2): 300 validated products in 10 categories ---------- */
export type BigItem = { id: string; name: string; price: number; category: string };
export type BigShop = { owner: Account; channelId: string; agentId: string; categories: string[]; items: BigItem[]; plan: string; approved: number; setupMs: number };
const BIG_CATEGORIES: [string, string][] = [['Robes', 'Robe'], ['Chemises', 'Chemise'], ['Pantalons', 'Pantalon'], ['Vestes', 'Veste'], ['Sacs', 'Sac'], ['Bijoux', 'Bijou'], ['Chaussures', 'Chaussure'], ['Tapis', 'Tapis'], ['Parfums', 'Parfum'], ['Jouets', 'Jouet']];
const BIG_WORDS = ['Alya', 'Bahia', 'Camelia', 'Dalia', 'Elya', 'Farah', 'Ghania', 'Hana', 'Ines', 'Jihane', 'Kenza', 'Lamia', 'Maya', 'Nadia', 'Ouarda', 'Rania', 'Salma', 'Tina', 'Wafa', 'Yasmine', 'Zahra', 'Assia', 'Bouchra', 'Chahra', 'Dounia', 'Fella', 'Hiba', 'Ikram', 'Lina', 'Meriem'];

/**
 * 10 categories × 30 products (« Robe Alya », « Robe Bahia »… each 20 in stock), created through the API. A new shop is on
 * the free plan (50 products at most): the shop first subscribes to the « Pro » plan through the fake payment page, like a
 * merchant would. Then every product is validated by a platform super admin made for this shop (real admin route).
 */
export async function makeBigShop(request: APIRequestContext, prefix: string): Promise<BigShop> {
  const t0 = Date.now();
  const shop = await setupShop(request, prefix, { products: false });
  const a = shop.owner;
  let plan: string;
  try {
    const sub = await subscribe(request, a, 'pro');
    plan = `${sub.plan.slug} (${sub.status})`;
  } catch (e) {
    plan = `the plan of a new shop (subscribing to Pro failed: ${String(e).slice(0, 160)})`;
  }
  const items: BigItem[] = [];
  let n = 0;
  for (const [category, noun] of BIG_CATEGORIES) {
    const categoryId = (await seedCategory(request, a, category)).id;
    for (let batch = 0; batch < 3; batch++) {
      const made = await Promise.all(
        BIG_WORDS.slice(batch * 10, batch * 10 + 10).map(async (word, k) => {
          const name = `${noun} ${word}`;
          const price = 1000 + (n + k) * 10;
          const p = await seedProduct(request, a, { name, price, stock: 20, sku: sku('QL'), categoryId });
          return { id: p.id, name, price, category };
        }),
      );
      n += made.length;
      items.push(...made);
    }
  }
  const admin = await platformAdmin(request, 'super_admin', prefix);
  const pending = async () => ((await (await request.get(`${API}/admin/moderation/items?pageSize=100&status=pending&workspaceId=${a.workspaceId}`, { headers: adminHeaders(admin) })).json()) as { data: { id: string }[] }).data ?? [];
  let approved = 0;
  for (let round = 0; round < 25 && approved < items.length; round++) {
    const waiting = await pending();
    for (let i = 0; i < waiting.length; i += 10) {
      await Promise.all(
        waiting.slice(i, i + 10).map(async (it) => {
          const res = await request.post(`${API}/admin/moderation/items/${it.id}/approve`, { headers: adminHeaders(admin), data: {} });
          if (!res.ok()) throw new Error(`approve ${it.id} → ${res.status()} ${await res.text()}`);
          approved++;
        }),
      );
    }
    if (!waiting.length) await sleep(700);
  }
  const agent = await activeAgent(request, a, { name: 'Vendeur QA long', channelId: shop.facebook.id });
  return { owner: a, channelId: shop.facebook.id, agentId: agent.id, categories: BIG_CATEGORIES.map((c) => c[0]), items, plan, approved, setupMs: Date.now() - t0 };
}
const BIG_CACHE = join(tmpdir(), 'djaber-wfaic-bigshop.json');
/** The long-catalogue shop of the run (made once per run, like the main shop). */
export async function bigShop(request: APIRequestContext): Promise<BigShop> {
  if (existsSync(BIG_CACHE)) {
    try {
      const s = JSON.parse(readFileSync(BIG_CACHE, 'utf8')) as { runner: number; shop: BigShop };
      if (s.runner === process.ppid) return s.shop;
    } catch {
      /* unreadable cache: a new shop */
    }
  }
  const shop = await makeBigShop(request, 'wfaicbig');
  writeFileSync(BIG_CACHE, JSON.stringify({ runner: process.ppid, shop }));
  return shop;
}

/** A short text one case leaves for another case of the same run (the table of the long catalogue, to print the two side by side). */
const NOTES = join(tmpdir(), 'djaber-wfaic-notes.json');
export function runNote(key: string, value?: string): string | null {
  let all: { runner: number; notes: Record<string, string> } = { runner: process.ppid, notes: {} };
  if (existsSync(NOTES)) {
    try {
      const s = JSON.parse(readFileSync(NOTES, 'utf8')) as typeof all;
      if (s.runner === process.ppid) all = s;
    } catch {
      /* unreadable: start again */
    }
  }
  if (value !== undefined) {
    all.notes[key] = value;
    writeFileSync(NOTES, JSON.stringify(all));
  }
  return all.notes[key] ?? null;
}
