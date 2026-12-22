// PV-DJABER-02 D2 (« réponses lentes avec un long catalogue », 22/12) — a shop of 500 and of 5 000 products, the AI adapter is
// the fake one. Proved here, following AT-AI-02 (202 products, pipeline.int.spec):
//  · the prompt stays bounded whatever the size of the catalogue (number of products listed, size in characters);
//  · a product is found by its name and by its category through `search_products`;
//  · a customer who asks for a whole category that holds more products than one answer gets the first ones, the total,
//    and the following ones on demand (`category`, `offset`) — never a silent cut;
//  · the time to build the context of a turn (catalogue slice + the rest of the context + the prompt) is measured and
//    printed, with a generous upper bound.
import type { Agent } from '@djaber/db';
import { FULL_CATALOGUE_MAX, LAST_PRODUCTS_MAX, RETRIEVAL_TOP } from '../../src/modules/ai/ai.constants';
import { CatalogueService } from '../../src/modules/ai/catalogue.service';
import { PromptBuilder } from '../../src/modules/ai/prompt/prompt-builder';
import { RoutingService } from '../../src/modules/ai/routing.service';
import { ToolRegistry } from '../../src/modules/ai/tools/tool-registry';
import { TurnContextService } from '../../src/modules/ai/turn-context.service';
import { asOwner, type Actor } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { connectedPage, forbidNetwork, newSender, receive } from '../support/m3';
import { answer, closeOutbox, db, fakeAi, inTenant, linkedAgent, outMessages, runsOf, textRoute } from '../support/m4';

let app: TestApp;
let net: ReturnType<typeof forbidNetwork>;

const CATEGORIES = ['Robes', 'Sacs', 'Chaussures', 'Montres', 'Parfums', 'Bijoux', 'Maison', 'Enfants'] as const;
const NOUNS = ['Robe', 'Sac', 'Chaussure', 'Montre', 'Parfum', 'Bracelet', 'Coussin', 'Jouet'] as const;
const STYLES = ['classique', 'moderne', 'brodé', 'uni', 'rayé', 'fleuri', 'satiné', 'léger', 'épais', 'souple', 'élégant'] as const;
const DESCRIPTION = 'Fabriqué en Algérie avec des matières choisies, finitions soignées, plusieurs tailles et coloris disponibles sur demande. Livraison dans les 58 wilayas, paiement à la livraison. Entretien facile, lavage à 30 °C. Échange possible sous 7 jours si la taille ne convient pas.';
/** One answer of `search_products` holds at most this many products (the tool's `limit` maximum). */
const ANSWER_MAX = 30;

type BigShop = { owner: Actor; page: Awaited<ReturnType<typeof connectedPage>>; agent: Agent; total: number; robes: number; needle: { id: string; name: string }; decoy: { id: string }; soiree: string[] };

/** A shop of `n` products spread over 8 categories (+ one sub-category of « Robes »), created in bulk as AT-AI-02 does. */
const bigShop = async (n: number): Promise<BigShop> => {
  const owner = await asOwner(app);
  const page = await connectedPage(owner, app);
  const agent = await linkedAgent(owner.workspaceId, [page.id]);
  const workspaceId = owner.workspaceId;
  const cats: Record<string, string> = {};
  for (const name of CATEGORIES) cats[name] = (await db.category.create({ data: { workspaceId, name } })).id;
  const soireeCat = (await db.category.create({ data: { workspaceId, name: 'Soirée', parentId: cats.Robes! } })).id;
  const bulk = Array.from({ length: n }, (_, i) => ({
    workspaceId,
    sku: `BIG-${n}-${i}`,
    name: `${NOUNS[i % 8]} ${STYLES[i % STYLES.length]} réf ${i}`,
    description: DESCRIPTION,
    keywords: [NOUNS[i % 8]!.toLowerCase(), 'promo'],
    categoryId: cats[CATEGORIES[i % 8]!]!,
    price: 1000 + i,
    stock: 5,
  }));
  for (let i = 0; i < bulk.length; i += 1000) await db.product.createMany({ data: bulk.slice(i, i + 1000) });
  // 5 products of the sub-category: their names do not say « robe », only their category tree does
  await db.product.createMany({ data: Array.from({ length: 5 }, (_, i) => ({ workspaceId, sku: `SOIR-${n}-${i}`, name: `Tenue longue pailletée ${i}`, categoryId: soireeCat, price: 9000 + i, stock: 2 })) });
  const needle = await db.product.create({ data: { workspaceId, sku: `NEEDLE-${n}`, name: 'Caftan émeraude brodé main', description: 'Caftan de cérémonie, velours.', categoryId: cats.Robes!, price: 18_000, stock: 1 } });
  // in « Robes », but its name says « maison »: a free-text search finds it, the category « Maison » does not hold it
  const decoy = await db.product.create({ data: { workspaceId, sku: `DECOY-${n}`, name: 'Robe de maison coton', categoryId: cats.Robes!, price: 2500, stock: 3 } });
  const soiree = (await db.product.findMany({ where: { workspaceId, categoryId: soireeCat }, select: { id: true } })).map((p) => p.id);
  return { owner, page, agent: await db.agent.findUniqueOrThrow({ where: { id: agent.id } }), total: n + 7, robes: Math.ceil(n / 8) + 7, needle, decoy, soiree };
};
const resetAi = async () => {
  fakeAi(app).reset();
  const route = await textRoute();
  await app.app.get(RoutingService).resetBreaker(route.primaryModelId);
  if (route.fallbackModelId) await app.app.get(RoutingService).resetBreaker(route.fallbackModelId);
};
const turn = async (s: BigShop, text: string) => {
  const { conversation } = await receive(app, s.page, newSender(), { text });
  const r = await answer(app, s.owner.workspaceId, conversation.id);
  return { outcome: r?.outcome ?? null, out: await outMessages(conversation.id), runs: await runsOf(conversation.id) };
};
type Found = { products: { id: string; name: string; category: string | null }[]; total?: number; more?: boolean; nextOffset?: number; say?: string; categories?: string[]; ok?: boolean; error?: unknown };
const search = (s: BigShop, args: Record<string, unknown>) =>
  inTenant(app, s.owner.workspaceId, () => app.app.get(ToolRegistry).execute('search_products', args, { workspaceId: s.owner.workspaceId, agent: s.agent, conversationId: null, clientId: null, channelId: null, runId: 'd2', callId: 'd2', dryRun: true })) as Promise<Found>;
const timed = async <T>(fn: () => Promise<T>): Promise<[T, number]> => {
  const t0 = performance.now();
  const r = await fn();
  return [r, Math.round(performance.now() - t0)];
};
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
/** The lines of the report (also printed at the end): what was measured, per catalogue size. */
const measured: string[] = [];
const promptChars: Record<number, number> = {};
const note = (line: string) => {
  measured.push(line);
  process.stdout.write(`[D2] ${line}\n`);
};
/** The product blocks of a system prompt (`#3 Robe … [ID:…]`). */
const listedIn = (system: string) => system.match(/^#\d+ .*\[ID:[0-9a-f-]{36}\]/gm) ?? [];

beforeAll(async () => {
  app = await createTestApp();
  net = forbidNetwork();
});
afterAll(async () => {
  expect(net.spy).not.toHaveBeenCalled();
  net.restore();
  await closeOutbox();
  await app.close();
  process.stdout.write(`\n[D2] measures\n${measured.map((m) => `[D2]   ${m}`).join('\n')}\n`);
});
beforeEach(resetAi);

describe.each([500, 5000])('PV-DJABER-02 D2 — a catalogue of %i products', (n) => {
  let s: BigShop;
  beforeAll(async () => {
    const [shop, ms] = await timed(() => bigShop(n));
    s = shop;
    note(`${n} products: shop created in ${ms} ms (${s.total} products, ${s.robes} in « Robes » with its sub-category)`);
  });

  it('the prompt stays bounded: retrieval mode, at most the matches of the message + the products last talked about, a size that does not follow the catalogue', async () => {
    expect(s.total).toBeGreaterThan(FULL_CATALOGUE_MAX);
    // a real turn: the product the customer names is in the prompt, the rest of the catalogue is not
    const t = await turn(s, 'vous avez le caftan émeraude ?');
    expect(t.outcome).toBe('sent');
    const call = fakeAi(app).callsOf('reply')[0]!;
    expect(call.system).toContain(`CATALOGUE: ${s.total} products. Use search_products before naming any product.`);
    expect(call.system).toContain(`[ID:${s.needle.id}]`);
    expect(listedIn(call.system).length).toBeLessThanOrEqual(RETRIEVAL_TOP);
    const timing = (t.runs[0]!.meta as { timing?: Record<string, number> }).timing ?? {};
    note(`${n} products: real turn « vous avez le caftan émeraude ? » — prompt ${call.system.length} chars, ${listedIn(call.system).length} products listed; context + prompt built in ${(timing.prompt ?? 0) - (timing.vision ?? 0)} ms (AiRun.meta.timing)`);

    // the worst case: a message that matches hundreds of products, in a conversation that already talked about 10 others
    const others = (await db.product.findMany({ where: { workspaceId: s.owner.workspaceId, name: { startsWith: 'Montre' } }, select: { id: true }, take: LAST_PRODUCTS_MAX })).map((p) => p.id);
    const text = 'vous avez des robes ? je cherche une robe classique ou une robe moderne';
    const build = async () => {
      const ctx = await inTenant(app, s.owner.workspaceId, () => app.app.get(TurnContextService).load(s.agent, { text, lastProductIds: others, lang: 'fr' }));
      return { ctx, prompt: PromptBuilder.build(ctx.prompt, [], text, { contextTokens: ctx.model.contextTokens, maxTokens: ctx.maxTokens }) };
    };
    const { ctx, prompt } = await build();
    expect(ctx.prompt.catalogue).toMatchObject({ count: s.total, full: false });
    expect(ctx.prompt.catalogue.products).toHaveLength(RETRIEVAL_TOP + LAST_PRODUCTS_MAX);
    expect(listedIn(prompt.system)).toHaveLength(RETRIEVAL_TOP + LAST_PRODUCTS_MAX);
    expect(new Set(ctx.prompt.catalogue.products.map((p) => p.id)).size).toBe(RETRIEVAL_TOP + LAST_PRODUCTS_MAX);
    // 40 products at ~450 characters each + the fixed rules of the prompt: far under the smallest model window (the
    // prompt builder would otherwise start to cut the history, the FAQ and the descriptions)
    expect(prompt.system.length).toBeLessThan(60_000);
    expect(prompt.dropped).toEqual({ history: 0, faqChars: 0, descriptions: false });
    promptChars[n] = prompt.system.length;
    note(`${n} products: worst case (message matching ${s.robes}+ products, 10 products already talked about) — ${ctx.prompt.catalogue.products.length} products in the prompt, ${prompt.system.length} chars, ~${prompt.estimatedTokens} tokens`);
  });

  it('the time to build the context of a turn is measured (printed) and stays under a generous bound', async () => {
    const text = 'vous avez des robes ? je cherche une robe classique ou une robe moderne';
    const catalogue = app.app.get(CatalogueService);
    const slice: number[] = [];
    const whole: number[] = [];
    for (let i = 0; i < 5; i++) {
      slice.push((await timed(() => inTenant(app, s.owner.workspaceId, () => catalogue.slice(s.agent, { text, lastProductIds: [] }))))[1]);
      whole.push(
        (
          await timed(async () => {
            const ctx = await inTenant(app, s.owner.workspaceId, () => app.app.get(TurnContextService).load(s.agent, { text, lang: 'fr' }));
            return PromptBuilder.build(ctx.prompt, [], text, { contextTokens: ctx.model.contextTokens, maxTokens: ctx.maxTokens });
          })
        )[1],
      );
    }
    note(`${n} products: catalogue slice ${median(slice)} ms median (runs: ${slice.join(', ')}); whole context + prompt ${median(whole)} ms median (runs: ${whole.join(', ')})`);
    // generous: the reply itself has a budget of several seconds; 5 000 products must not eat it
    expect(median(whole)).toBeLessThan(3000);
    expect(median(slice)).toBeLessThan(3000);
  });

  it('search_products finds a product by its name — typed with or without its accents, in the middle of a sentence — and the answer that fits in one page keeps its plain shape', async () => {
    const [byName, ms] = await timed(() => search(s, { query: 'caftan émeraude' }));
    expect(byName.products[0]).toMatchObject({ id: s.needle.id, name: 'Caftan émeraude brodé main', category: 'Robes' });
    // everything fits: no total, no « more », no sentence — exactly what the tool answered before
    expect(Object.keys(byName)).toEqual(['products']);
    expect((await search(s, { query: 'caftan emeraude brode' })).products[0]?.id).toBe(s.needle.id);
    expect((await search(s, { query: 'bonjour, vous avez le caftan emeraude ?' })).products[0]?.id).toBe(s.needle.id);
    const [byRef, ms2] = await timed(() => search(s, { query: `réf ${n - 3}`, limit: 5 }));
    expect(byRef.products.map((p) => p.name)).toContain(`${NOUNS[(n - 3) % 8]} ${STYLES[(n - 3) % STYLES.length]} réf ${n - 3}`);
    const none = await search(s, { query: 'trottinette électrique' });
    expect(none.products).toEqual([]);
    expect(none.say).toContain('No product of the shop matches');
    note(`${n} products: search_products by name ${ms} ms (« caftan émeraude »), ${ms2} ms (« réf ${n - 3} »)`);
  });

  it('search_products by category: only the products of the category (its sub-categories with it), the total, and the following products on demand until the last one', async () => {
    const [first, ms] = await timed(() => search(s, { category: 'Robes' }));
    expect(first.products).toHaveLength(10);
    expect(first.products.every((p) => p.category === 'Robes' || p.category === 'Soirée')).toBe(true);
    expect(first).toMatchObject({ total: s.robes, more: true, nextOffset: 10 });
    expect(first.say).toContain(`${s.robes}`);
    expect(first.say).toContain('offset');
    // the whole category, page after page — as many calls as it takes, no product twice, none missing
    const all: Found['products'] = [];
    let calls = 0;
    for (let offset: number | undefined = 0; offset !== undefined; ) {
      const page: Found = await search(s, { category: 'robes', limit: ANSWER_MAX, offset });
      calls++;
      all.push(...page.products);
      expect(page.total).toBe(s.robes);
      offset = page.more ? page.nextOffset : undefined;
      if (calls > 1000) throw new Error('the pages never end');
    }
    expect(calls).toBe(Math.ceil(s.robes / ANSWER_MAX));
    expect(all).toHaveLength(s.robes);
    expect(new Set(all.map((p) => p.id)).size).toBe(s.robes);
    expect(all.map((p) => p.id)).toEqual(expect.arrayContaining([s.needle.id, s.decoy.id, ...s.soiree]));
    expect(all.some((p) => p.category !== 'Robes' && p.category !== 'Soirée')).toBe(false);
    // the same page asked twice is the same page (a stable order)
    const again = await search(s, { category: 'robes', limit: ANSWER_MAX, offset: ANSWER_MAX });
    expect(again.products.map((p) => p.id)).toEqual(all.slice(ANSWER_MAX, ANSWER_MAX * 2).map((p) => p.id));
    // past the last product: nothing, said plainly
    const past = await search(s, { category: 'Robes', offset: s.robes });
    expect(past).toMatchObject({ products: [], total: s.robes });
    expect(past.say).toContain('No more');
    // a sub-category on its own
    expect((await search(s, { category: 'Soirée' })).products.map((p) => p.id).sort()).toEqual([...s.soiree].sort());

    // a category is not a word of the name: « Robe de maison » is a dress, not a product of « Maison »
    const maison = await search(s, { category: 'Maison', limit: ANSWER_MAX });
    expect(maison.products.every((p) => p.category === 'Maison')).toBe(true);
    expect(maison.total).toBe(Math.floor((n + 1) / 8));
    expect((await search(s, { query: 'robe de maison' })).products[0]?.id).toBe(s.decoy.id);
    // a category and words together: the words are searched inside the category
    const both = await search(s, { category: 'Robes', query: 'émeraude' });
    expect(both.products.map((p) => p.id)).toEqual([s.needle.id]);
    expect((await search(s, { category: 'Sacs', query: 'émeraude' })).products).toEqual([]);
    // a name no category of the shop carries: the shop's categories are given, with what the words match
    const unknown = await search(s, { category: 'Électroménager' });
    expect(unknown.products).toEqual([]);
    expect(unknown.categories).toEqual(expect.arrayContaining([...CATEGORIES, 'Soirée']));
    expect(unknown.say).toContain('no category');
    // neither words nor a category: refused as before
    expect(await search(s, {})).toMatchObject({ ok: false, error: { code: 'VALIDATION', field: 'query' } });
    note(`${n} products: search_products by category ${ms} ms (first 10 of ${s.robes}); the whole category read in ${calls} calls of ${ANSWER_MAX}`);
  });

  it('a free-text search that matches more than one answer says so and gives the following ones the same way', async () => {
    const first = await search(s, { query: 'robe', limit: 10 });
    expect(first.products).toHaveLength(10);
    expect(first.more).toBe(true);
    expect(first.total).toBeGreaterThanOrEqual(Math.ceil(n / 8));
    const second = await search(s, { query: 'robe', limit: 10, offset: first.nextOffset });
    expect(second.products).toHaveLength(10);
    expect(second.products.some((p) => first.products.some((q) => q.id === p.id))).toBe(false);
  });

  it('end to end: the customer asks for a whole category — the run keeps the tool answer (first products, total, « more »), the reply names real products only', async () => {
    fakeAi(app).script('reply', { toolCalls: [{ name: 'search_products', args: { category: 'Robes' } }] });
    const t = await turn(s, 'montrez-moi toutes vos robes');
    expect(t.outcome).toBe('sent');
    const call = t.runs[0]!.toolCalls[0]!;
    expect(call).toMatchObject({ name: 'search_products', args: { category: 'Robes' } });
    const result = call.result as unknown as Found;
    expect(result).toMatchObject({ total: s.robes, more: true, nextOffset: 10 });
    expect(result.products).toHaveLength(10);
    // the next page, asked by the model in the following turn of the same kind
    fakeAi(app).script('reply', { toolCalls: [{ name: 'search_products', args: { category: 'Robes', offset: 10 } }] });
    const next = await turn(s, 'et les autres robes ?');
    const more = next.runs[0]!.toolCalls[0]!.result as unknown as Found;
    expect(more.products).toHaveLength(10);
    expect(more.products.some((p) => result.products.some((q) => q.id === p.id))).toBe(false);
  });
});

it('the size of the prompt does not follow the size of the catalogue (5 000 products ≈ 500 products)', () => {
  expect(promptChars[500]).toBeGreaterThan(0);
  expect(promptChars[5000]).toBeGreaterThan(0);
  note(`prompt of the worst case: ${promptChars[500]} chars with 500 products, ${promptChars[5000]} chars with 5 000`);
  expect(Math.abs(promptChars[5000]! - promptChars[500]!)).toBeLessThan(promptChars[500]! * 0.1);
});
