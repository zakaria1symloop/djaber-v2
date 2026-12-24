import { describe, expect, it } from 'vitest';
import type { AgentPresetAdminDto, AiRouteDto } from '@djaber/shared';
import type { ListState } from '@/lib/list-state';
import { appendRule, canRestore, centimesToDa, dayTick, delayParts, firstLine, groupSort, hasRule, instructionsDraft, localList, modelBlocked, normalizeInstructions, presetKey, presetList, presetSectors, presetState, rangedQuery, rate, routeList, routeProviders } from './logic';

const state = (over: Partial<ListState> = {}): ListState => ({ q: '', filters: {}, sort: 'name', page: 1, pageSize: 25, density: null, tab: null, sheet: null, layout: null, hide: [], ...over });

describe('general instructions — the editor', () => {
  it('counts what would be saved, not what is typed (line ends, trailing blanks)', () => {
    expect(normalizeInstructions('  a \r\nb\t\n\n')).toBe('a\nb');
    expect(instructionsDraft(' Reste poli. \n', '', 8000)).toMatchObject({ chars: 11, left: 7989, over: false, near: false, dirty: true, clears: false, blocked: null });
  });

  it('nothing changed ⇒ « Enregistrer » is greyed with its reason', () => {
    expect(instructionsDraft('Reste poli.  ', 'Reste poli.', 8000)).toMatchObject({ dirty: false, blocked: 'unchanged' });
    expect(instructionsDraft('', '', 8000)).toMatchObject({ dirty: false, clears: false, blocked: 'unchanged' });
  });

  it('too long ⇒ refused before the API; the last tenth is announced', () => {
    expect(instructionsDraft('x'.repeat(8001), '', 8000)).toMatchObject({ over: true, left: -1, blocked: 'tooLong' });
    expect(instructionsDraft('x'.repeat(7200), '', 8000)).toMatchObject({ over: false, near: true, blocked: null });
    expect(instructionsDraft('x'.repeat(7199), '', 8000).near).toBe(false);
  });

  it('emptying a text in force is a change, and it is said', () => {
    // an emptied editor saves nothing: erasing every rule is an action of the danger zone
    expect(instructionsDraft('   ', 'Reste poli.', 8000)).toMatchObject({ dirty: true, clears: true, blocked: 'empty' });
  });

  it('a ready rule: added as the last line, once; a model needs a text that fits', () => {
    expect(appendRule('HOW TO TALK:\n- Be brief.\n\n', '- Never talk about politics. ')).toBe('HOW TO TALK:\n- Be brief.\n- Never talk about politics.');
    expect(appendRule('  ', '- Never talk about politics.')).toBe('- Never talk about politics.');
    expect(hasRule('- Be brief.\n-  never talk about   Politics.', '- Never talk about politics.')).toBe(true);
    expect(hasRule('- Be brief.', '- Never talk about politics.')).toBe(false);
    expect(modelBlocked('  \n', 100)).toBe('empty');
    expect(modelBlocked('x'.repeat(101), 100)).toBe('tooLong');
    expect(modelBlocked(' x ', 100)).toBeNull();
  });

  it('a version is restored only when it would change the text in force', () => {
    expect(canRestore({ current: true, text: 'a' }, 'a')).toBe('current');
    expect(canRestore({ current: false, text: 'a ' }, 'a')).toBe('same');
    expect(canRestore({ current: false, text: 'b' }, 'a')).toBeNull();
  });

  it('first line of a version for the table', () => {
    expect(firstLine('\n\n  Reste poli.\nJamais de délai.')).toBe('Reste poli.');
    expect(firstLine('x'.repeat(200), 20)).toHaveLength(20);
    expect(firstLine('')).toBe('');
  });
});

describe('figures', () => {
  it('a rate needs something to divide by', () => {
    expect(rate(1, 3)).toBe(33.3);
    expect(rate(0, 10)).toBe(0);
    expect(rate(4, 0)).toBeNull();
  });

  it('a delay in ms under a second, in seconds above', () => {
    expect(delayParts(850.4)).toEqual({ value: 850, unit: 'ms' });
    expect(delayParts(2449)).toEqual({ value: 2.4, unit: 's' });
    expect(delayParts(null)).toBeNull();
  });

  it('cost of one call, day under a bar', () => {
    expect(centimesToDa(45)).toBe(0.45);
    expect(centimesToDa(null)).toBeNull();
    expect(dayTick('2026-12-03')).toBe('03/12');
  });

  it('a custom range is sent whole or not at all, and replaces the period', () => {
    expect(rangedQuery({ period: '7d', from: '2026-12-01', page: 1 })).toEqual({ period: '7d', page: 1 });
    expect(rangedQuery({ to: '2026-12-01' })).toEqual({});
    expect(rangedQuery({ period: '7d', from: '2026-12-01', to: '2026-12-05' })).toEqual({ from: '2026-12-01', to: '2026-12-05' });
  });

  it('days open from the newest, the other groupings from the biggest', () => {
    expect(groupSort('day', '-cost')).toBe('-label');
    expect(groupSort('model', '-cost')).toBe('-cost');
  });
});

describe('localList — a whole array filtered, sorted and paged like a server list', () => {
  const rows = [
    { name: 'Éclair', kind: 'a', n: 3 },
    { name: 'Baklawa', kind: 'b', n: 10 },
    { name: 'eclipse', kind: 'a', n: 1 },
  ];
  const o = { text: (r: (typeof rows)[number]) => r.name, values: { kind: (r: (typeof rows)[number]) => r.kind }, sortValue: { name: (r: (typeof rows)[number]) => r.name, n: (r: (typeof rows)[number]) => r.n } };

  it('searches without accents or case', () => {
    expect(localList(rows, state({ q: 'ecl' }), o).rows.map((r) => r.name)).toEqual(['Éclair', 'eclipse']);
  });

  it('filters on the URL values, ignores a filter it does not know', () => {
    expect(localList(rows, state({ filters: { kind: ['b'], other: 'x' } }), o)).toMatchObject({ total: 1, rows: [{ name: 'Baklawa' }] });
  });

  it('sorts numbers as numbers, both ways; an unknown sort keeps the order of the route', () => {
    expect(localList(rows, state({ sort: '-n' }), o).rows.map((r) => r.n)).toEqual([10, 3, 1]);
    expect(localList(rows, state({ sort: 'n' }), o).rows.map((r) => r.n)).toEqual([1, 3, 10]);
    expect(localList(rows, state({ sort: 'zzz' }), o).rows.map((r) => r.n)).toEqual([3, 10, 1]);
  });

  it('pages after filtering; the total is the filtered count', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ name: `n${i}`, kind: 'a', n: i }));
    const p2 = localList(many, state({ sort: 'n', page: 3 }), o);
    expect(p2.total).toBe(60);
    expect(p2.rows.map((r) => r.n)).toEqual([50, 51, 52, 53, 54, 55, 56, 57, 58, 59]);
  });
});

describe('routes and agent templates', () => {
  const route = (over: Partial<AiRouteDto>): AiRouteDto => ({ capability: 'text', primary: { modelId: 'm1', label: 'GPT', provider: 'OpenAI' }, fallback: { modelId: 'm2', label: 'Gemini', provider: 'Google' }, realCostUsdPer1k: 1, credits: 1, priced: true, marginPct: 40, state: 'ok', ...over }) as AiRouteDto;
  const routes = [route({}), route({ capability: 'vision', primary: { modelId: 'm3', label: 'Llama', provider: 'Groq' }, fallback: null, state: 'degraded', marginPct: null, credits: 5 })];

  it('lists the providers the routes name and filters on either model', () => {
    expect(routeProviders(routes)).toEqual(['Google', 'Groq', 'OpenAI']);
    const cap = (c: string) => c;
    expect(routeList(routes, state({ sort: 'capability', filters: { provider: ['Google'] } }), cap).rows.map((r) => r.capability)).toEqual(['text']);
    expect(routeList(routes, state({ sort: 'capability', filters: { state: ['degraded'] } }), cap).rows.map((r) => r.capability)).toEqual(['vision']);
    expect(routeList(routes, state({ sort: 'capability', q: 'llama' }), cap).total).toBe(1);
    expect(routeList(routes, state({ sort: '-margin' }), cap).rows.map((r) => r.capability)).toEqual(['text', 'vision']);
  });

  const preset = (over: Partial<AgentPresetAdminDto>): AgentPresetAdminDto => ({ id: '1', key: 'vendeur', name: { fr: 'Vendeur', ar: '', en: '' }, sectors: ['mode'], status: 'published', badge: null, currentVersion: 2, draftVersion: null, sortOrder: 1, agents: 4, ...over }) as AgentPresetAdminDto;

  it('names the state of a template', () => {
    expect(presetState(preset({ badge: 'recommended' }))).toBe('recommended');
    expect(presetState(preset({}))).toBe('published');
    expect(presetState(preset({ status: 'draft', badge: 'recommended' }))).toBe('draft');
    expect(presetState(preset({ status: 'archived' }))).toBe('archived');
  });

  it('filters by sector and state, sorts by the number of shops', () => {
    const all = [preset({}), preset({ id: '2', key: 'resto', name: { fr: 'Restaurant', ar: '', en: '' }, sectors: ['food', 'mode'], status: 'draft', agents: 9, sortOrder: 0 })];
    expect(presetSectors(all)).toEqual(['food', 'mode']);
    expect(presetList(all, state({ sort: 'order', filters: { sector: ['food'] } }), 'fr').rows.map((p) => p.key)).toEqual(['resto']);
    expect(presetList(all, state({ sort: 'order', filters: { status: ['published'] } }), 'fr').rows.map((p) => p.key)).toEqual(['vendeur']);
    expect(presetList(all, state({ sort: '-agents' }), 'fr').rows.map((p) => p.key)).toEqual(['resto', 'vendeur']);
    expect(presetList(all, state({ sort: 'order' }), 'fr').rows.map((p) => p.key)).toEqual(['resto', 'vendeur']);
  });

  it('filters the routes by the records chosen in the pickers: a provider (id) or a model (id), main or backup', () => {
    const cap = (c: string) => c;
    const ids = { OpenAI: 'p-openai', Google: 'p-google', Groq: 'p-groq' };
    const caps = (filters: Record<string, string[]>) => routeList(routes, state({ sort: 'capability', filters }), cap, ids).rows.map((r) => r.capability);
    expect(caps({ providerId: ['p-google'] })).toEqual(['text']);
    expect(caps({ providerId: ['p-groq', 'p-openai'] })).toEqual(['text', 'vision']);
    expect(caps({ providerId: ['p-unknown'] })).toEqual([]);
    expect(caps({ modelId: ['m2'] })).toEqual(['text']);
    expect(caps({ modelId: ['m3'] })).toEqual(['vision']);
    expect(caps({ modelId: ['m1'], providerId: ['p-groq'] })).toEqual([]);
    // the names of the providers not read yet: no route is kept for a chosen provider, none is lost without one
    expect(routeList(routes, state({ sort: 'capability', filters: { providerId: ['p-google'] } }), cap).total).toBe(0);
    expect(routeList(routes, state({ sort: 'capability' }), cap).total).toBe(2);
  });

  it('sorts the templates by the number of shops that use them', () => {
    const all = [preset({ shops: 1 }), preset({ id: '2', key: 'resto', shops: 3 }), preset({ id: '3', key: 'neuf', shops: undefined })];
    expect(presetList(all, state({ sort: '-shops' }), 'fr').rows.map((p) => p.key)).toEqual(['resto', 'vendeur', 'neuf']);
  });

  it('builds the key of a new template from its name', () => {
    expect(presetKey('Vendeur prêt-à-porter !')).toBe('vendeur_pret_a_porter');
    expect(presetKey('')).toBe('');
  });
});
