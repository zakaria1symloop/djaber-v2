// PV-DJABER-02 D2 (22/12, long catalogues) — `search_products` reads a whole category and the following results of a long list:
// what the tool answers for each case (the catalogue is a stub here; the real search runs in test/m4/large-catalogue.int.spec.ts),
// and the run's shortcuts that must let such a call through.
import { listingSearch, placeholderCall, sameCallKey } from './ai-run.service';
import type { CataloguePage, CatalogueProduct } from './catalogue.service';
import { TOOL_DEFS, ToolRegistry, type ToolRunContext } from './tools/tool-registry';

const product = (n: number, category = 'Robes'): CatalogueProduct => ({ id: `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`, name: `Robe ${n}`, sku: `R-${n}`, price: 1000 + n, oldPrice: null, stock: 3, sellOutOfStock: false, description: null, hasVariants: false, variants: [], imageUrl: null, imageKey: null, category, also: [] });
const products = (from: number, count: number) => Array.from({ length: count }, (_, i) => product(from + i));
const ctx = { workspaceId: 'w', agent: { id: 'a' }, conversationId: null, clientId: null, channelId: null, runId: 'r', callId: 'c', dryRun: true } as unknown as ToolRunContext;
const run = async (page: CataloguePage, args: Record<string, unknown>) => {
  const searchPage = jest.fn(async () => page);
  const reg = new ToolRegistry({ searchPage } as never, {} as never, {} as never, {} as never, {} as never);
  const result = (await reg.execute('search_products', args, ctx)) as Record<string, any>;
  return { result, asked: (searchPage.mock.calls[0] as unknown[] | undefined)?.[1] as Record<string, unknown> | undefined };
};

describe('search_products — what the model may send', () => {
  it('the tool takes words, a category, or both, and an offset; nothing is required by the schema (the handler refuses a call with neither)', () => {
    const p = TOOL_DEFS.search_products.parameters as { required?: string[]; properties: Record<string, unknown> };
    expect(Object.keys(p.properties)).toEqual(['query', 'category', 'limit', 'offset']);
    expect(p.required).toBeUndefined();
    for (const word of ['category', 'sub-categories', 'total', 'nextOffset', 'offset']) expect(TOOL_DEFS.search_products.description).toContain(word);
  });

  it('words alone, a category alone, both; « none » written as null or an empty text; numbers written as text', async () => {
    expect((await run({ products: [], total: 0 }, { query: ' robe satin ' })).asked).toEqual({ query: 'robe satin', category: undefined, limit: 10, offset: 0 });
    expect((await run({ products: [], total: 0 }, { category: 'Robes', query: null, offset: null })).asked).toEqual({ query: undefined, category: 'Robes', limit: 10, offset: 0 });
    expect((await run({ products: [], total: 0 }, { category: 'Robes', query: '  ', limit: '30', offset: '60' })).asked).toEqual({ query: undefined, category: 'Robes', limit: 30, offset: 60 });
    expect((await run({ products: [], total: 0 }, { query: 'robe', category: '' })).asked).toEqual({ query: 'robe', category: undefined, limit: 10, offset: 0 });
  });

  it('neither words nor a category, a limit or an offset out of range ⇒ VALIDATION, nothing searched', async () => {
    for (const args of [{}, { query: '' }, { query: null, category: '  ' }, { limit: 5 }]) {
      const r = await run({ products: [], total: 0 }, args);
      expect(r.result).toEqual({ ok: false, error: { code: 'VALIDATION', field: 'query', example: 'robe satin' } });
      expect(r.asked).toBeUndefined();
    }
    expect((await run({ products: [], total: 0 }, { query: 'robe', limit: 31 })).result).toMatchObject({ ok: false, error: { code: 'VALIDATION', field: 'limit' } });
    expect((await run({ products: [], total: 0 }, { query: 'robe', offset: -1 })).result).toMatchObject({ ok: false, error: { code: 'VALIDATION', field: 'offset' } });
  });
});

describe('search_products — what the model reads back', () => {
  it('everything fits in one answer: the plain answer, as before (no total, no sentence)', async () => {
    const { result } = await run({ products: products(1, 3), total: 3 }, { query: 'robe' });
    expect(Object.keys(result)).toEqual(['products']);
    expect(result.products.map((p: { name: string }) => p.name)).toEqual(['Robe 1', 'Robe 2', 'Robe 3']);
    expect(Object.keys((await run({ products: products(1, 3), total: 3, category: ['Robes'] }, { category: 'robes' })).result)).toEqual(['products']);
  });

  it('more products than one answer: the total, « more », where the following ones start, and what to tell the customer', async () => {
    const { result } = await run({ products: products(1, 10), total: 632, category: ['Robes'] }, { category: 'Robes' });
    expect(result).toMatchObject({ total: 632, more: true, nextOffset: 10 });
    expect(result.products).toHaveLength(10);
    expect(result.say).toBe('632 products match; these are number 1 to 10. Tell the customer how many there are and present these ones; when they ask to see the others, call search_products again with the same arguments and offset: 10. Never say these are all the products.');
    const middle = (await run({ products: products(31, 30), total: 632 }, { category: 'Robes', limit: 30, offset: 30 })).result;
    expect(middle).toMatchObject({ total: 632, more: true, nextOffset: 60 });
    expect(middle.say).toContain('number 31 to 60');
  });

  it('the last page says it is the last; past the end says there is nothing more and not to call again', async () => {
    const last = (await run({ products: products(631, 2), total: 632 }, { category: 'Robes', limit: 30, offset: 630 })).result;
    expect(last).toMatchObject({ total: 632, more: false });
    expect(last.nextOffset).toBeUndefined();
    expect(last.say).toBe('632 products match; these are number 631 to 632, the last ones.');
    const past = (await run({ products: [], total: 632 }, { category: 'Robes', offset: 632 })).result;
    expect(past).toEqual({ products: [], total: 632, say: 'No more products: the 632 that match were all given. Do not call search_products again for this list.' });
  });

  it('nothing matches: the sentence that stops a second search (R18-3), with the words or the category asked', async () => {
    expect((await run({ products: [], total: 0 }, { query: 'lunettes de soleil' })).result).toEqual({ products: [], say: expect.stringMatching(/^No product of the shop matches « lunettes de soleil »\..*do not search again with other words\.$/u) });
    expect((await run({ products: [], total: 0, category: ['Robes'] }, { category: 'Robes', query: 'velours' })).result.say).toContain('« velours »');
  });

  it('a category the shop does not have: its own categories are given; the products that match the words instead, when there are some', async () => {
    const none = (await run({ products: [], total: 0, category: null, categories: ['Robes', 'Sacs'] }, { category: 'Électroménager' })).result;
    expect(none.products).toEqual([]);
    expect(none.categories).toEqual(['Robes', 'Sacs']);
    expect(none.say).toContain('The shop has no category named « Électroménager » (its categories: Robes, Sacs).');
    expect(none.say).toContain('No product of the shop matches « Électroménager »');
    const some = (await run({ products: products(1, 2), total: 2, category: null, categories: ['Robes', 'Sacs'] }, { category: 'tenues' })).result;
    expect(some).toMatchObject({ categories: ['Robes', 'Sacs'], say: 'The shop has no category named « tenues » (its categories: Robes, Sacs): these products match the words instead.' });
    expect(some.products).toHaveLength(2);
    // a shop with no category at all
    expect((await run({ products: [], total: 0, category: null, categories: [] }, { category: 'robes' })).result.say).toContain('The shop has no category named « robes ». No product');
  });
});

describe('the run lets a category search and the following results through', () => {
  it('a category with no words is a real search, a placeholder is not', () => {
    expect(placeholderCall({ name: 'search_products', args: { category: 'Robes' } })).toBe(false);
    expect(placeholderCall({ name: 'search_products', args: { category: 'Robes', query: '' } })).toBe(false);
    expect(placeholderCall({ name: 'search_products', args: { category: 'Robes', query: null } })).toBe(false);
    expect(placeholderCall({ name: 'search_products', args: { category: 'noop' } })).toBe(true);
    expect(placeholderCall({ name: 'search_products', args: { category: '  ' } })).toBe(true);
    // unchanged
    expect(placeholderCall({ name: 'search_products', args: {} })).toBe(true);
    expect(placeholderCall({ name: 'search_products', args: { query: 'noop' } })).toBe(true);
    expect(placeholderCall({ name: 'search_products', args: { query: 'noop', category: 'Robes' } })).toBe(true);
    expect(placeholderCall({ name: 'search_products', args: { query: 'tapis de prière' } })).toBe(false);
    expect(placeholderCall({ name: 'search_products', args: { query: '' } })).toBe(false);
    expect(placeholderCall({ name: 'get_product', args: {} })).toBe(false);
  });

  it('a whole category or the following results are a list being read: never answered from what the turn already found', () => {
    expect(listingSearch({ name: 'search_products', args: { category: 'Robes' } })).toBe(true);
    expect(listingSearch({ name: 'search_products', args: { query: 'robe', offset: 10 } })).toBe(true);
    expect(listingSearch({ name: 'search_products', args: { query: 'robe', offset: '10' } })).toBe(true);
    expect(listingSearch({ name: 'search_products', args: { query: 'robe' } })).toBe(false);
    expect(listingSearch({ name: 'search_products', args: { query: 'robe', offset: 0, category: ' ' } })).toBe(false);
    expect(listingSearch({ name: 'get_product', args: { offset: 10 } })).toBe(false);
  });

  it('the same search at another offset or in another category is another call; the limit alone is not', () => {
    const key = (args: Record<string, unknown>) => sameCallKey('search_products', args);
    expect(key({ query: 'robe', offset: 10 })).not.toBe(key({ query: 'robe' }));
    expect(key({ query: 'robe', offset: 10 })).not.toBe(key({ query: 'robe', offset: 20 }));
    expect(key({ category: 'Robes' })).not.toBe(key({ category: 'Sacs' }));
    expect(key({ category: 'Robes', limit: 10 })).toBe(key({ category: 'Robes', limit: 30 }));
    expect(key({ query: 'Robe', limit: 5 })).toBe(key({ query: 'robe' }));
  });
});
