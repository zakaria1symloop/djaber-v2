// Products list × agents (carry-over M2 → M4): agent filter chips and the outcome of "Ajouter à un agent".
import { describe, expect, it } from 'vitest';
import { parseListState } from '@/lib/list-state';
import { activeChips, addToAgentOutcome, agentCoverage, agentFilterOptions, agentFilterPatch, NO_AGENT, PRODUCTS_LIST, soldByScope, type ChipLabels } from './spec';

describe('agent filter', () => {
  it('options: "Aucun agent" first, then the agents', () => {
    expect(agentFilterOptions([{ id: 'a1', name: 'Vendeur Pro' }], 'Aucun agent')).toEqual([
      { value: NO_AGENT, label: 'Aucun agent' },
      { value: 'a1', label: 'Vendeur Pro' },
    ]);
  });
  it('"Aucun agent" and agents exclude each other, the last click wins', () => {
    expect(agentFilterPatch(['a1'], false)).toEqual({ noAgent: null, agentId: ['a1'] });
    expect(agentFilterPatch(['a1', 'a2'], false)).toEqual({ noAgent: null, agentId: ['a1', 'a2'] });
    // "Aucun agent" clicked while an agent was chosen
    expect(agentFilterPatch(['a1', NO_AGENT], false)).toEqual({ noAgent: true, agentId: null });
    // an agent clicked while "Aucun agent" was on
    expect(agentFilterPatch([NO_AGENT, 'a1'], true)).toEqual({ noAgent: null, agentId: ['a1'] });
    expect(agentFilterPatch([NO_AGENT], true)).toEqual({ noAgent: true, agentId: null });
    expect(agentFilterPatch([], true)).toEqual({ noAgent: null, agentId: null });
  });
  it('`agentId` lives in the URL and gives one chip', () => {
    const s = parseListState(PRODUCTS_LIST, new URLSearchParams('agentId=a1,a2'));
    const labels = { agent: (n: string) => `Agent : ${n}`, agentName: (id: string) => ({ a1: 'Vendeur Pro', a2: 'Service Client' })[id] ?? '…' } as unknown as ChipLabels;
    const chips = activeChips(s, labels);
    expect(chips).toEqual([{ key: 'agentId', label: 'Agent : Vendeur Pro, Service Client', clear: { agentId: null } }]);
  });
});

describe('already sold by an agent (rows 69 / 60, client list 29/11)', () => {
  const all = { sellAllProducts: true, wizard: { catalogScope: 'all' as const, scopeCategoryIds: [] } };
  const robes = { sellAllProducts: true, wizard: { catalogScope: 'categories' as const, scopeCategoryIds: ['c1'] } };
  const list = { sellAllProducts: false, wizard: { catalogScope: 'all' as const, scopeCategoryIds: [] } };
  const p = (id: string | null) => ({ category: id ? { id } : null });
  it('by the whole catalogue, by its category, or not by the scope', () => {
    expect(soldByScope(all, p(null))).toBe('all');
    expect(soldByScope(robes, p('c1'))).toBe('category');
    expect(soldByScope(robes, p('c2'))).toBeNull(); // a category agent does not sell the whole catalogue (the dialog said so)
    expect(soldByScope(robes, p(null))).toBeNull();
    expect(soldByScope(list, p('c1'))).toBeNull();
    expect(soldByScope({ sellAllProducts: true, wizard: null }, p(null))).toBe('all');
  });
  it('several products: how many are already sold', () => {
    expect(agentCoverage(robes, [p('c1'), p('c2')])).toEqual({ via: 'category', count: 1 });
    expect(agentCoverage(list, [p('c1')])).toEqual({ via: null, count: 0 });
  });
});

describe('addToAgentOutcome', () => {
  const ok = { id: 'p', ok: true };
  const ko = { id: 'q', ok: false, error: { code: 'PRODUCT_ARCHIVED', message: 'Produit archivé.' } };
  it('all added', () => expect(addToAgentOutcome({ ok: 3, failed: 0, results: [ok, ok, ok] })).toEqual({ kind: 'done', count: 3 }));
  it('some refused ⇒ per-item results', () => expect(addToAgentOutcome({ ok: 1, failed: 1, results: [ok, ko] })).toEqual({ kind: 'partial', ok: 1, failed: 1 }));
  it('all refused ⇒ the first reason', () => expect(addToAgentOutcome({ ok: 0, failed: 2, results: [ko, ko] })).toEqual({ kind: 'failed', code: 'PRODUCT_ARCHIVED', message: 'Produit archivé.', count: 2 }));
});
