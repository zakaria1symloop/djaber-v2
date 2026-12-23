// « Modération » of the new back office (15 §5.3): the pure rules of the screen — what each tab asks the API, the sub-lists
// of « Mots, marques et numéros interdits », the small readers.
import { describe, expect, it } from 'vitest';
import {
  AI_ANSWERS_SPEC,
  aiModeOf,
  aiSharePct,
  APPEALS_SPEC,
  appealsQuery,
  BO_MOD_TABS,
  CUSTOMERS_SPEC,
  DECISIONS_SPEC,
  NUMBERS_SPEC,
  PRODUCTS_SPEC,
  reportedText,
  reportsQuery,
  RULE_LIST_KINDS,
  RULE_LISTS,
  ruleListCount,
  ruleListHref,
  ruleListOf,
  RULES_SPEC,
  rulesQuery,
  sheetNeighbours,
  SHOPS_SPEC,
  TAB_PERMISSION,
  MERCHANT_REPORTS_SPEC,
  REPORT_KIND_TAB,
  REPORT_KIND_TYPES,
  reportKindOf,
} from './logic';

describe('tabs', () => {
  it('keeps the read key of the old pages: products with moderation, reports with safety', () => {
    expect(BO_MOD_TABS[0]).toBe('products');
    expect(TAB_PERMISSION.products).toBe('admin.moderation.read');
    expect(TAB_PERMISSION.customers).toBe('admin.safety.read');
    expect(TAB_PERMISSION.ai).toBe('admin.safety.read');
    expect(Object.keys(TAB_PERMISSION).sort()).toEqual([...BO_MOD_TABS].sort());
  });

  it('every list that is not on the first tab keeps its `?tab=` when a filter changes', () => {
    expect(PRODUCTS_SPEC.tabs).toBeUndefined();
    expect(SHOPS_SPEC.tabs).toEqual(['shops']);
    expect(CUSTOMERS_SPEC.tabs).toEqual(['customers']);
    expect(AI_ANSWERS_SPEC.tabs).toEqual(['ai']);
    expect(MERCHANT_REPORTS_SPEC.tabs).toEqual(['reported']);
    expect(APPEALS_SPEC.tabs).toEqual(['appeals']);
    expect(DECISIONS_SPEC.tabs).toEqual(['decisions']);
    expect(RULES_SPEC.tabs).toEqual(['rules']);
    expect(NUMBERS_SPEC.tabs).toEqual(['rules']);
  });

  it('the default sort of a list is one of its sorts', () => {
    for (const spec of [PRODUCTS_SPEC, SHOPS_SPEC, CUSTOMERS_SPEC, AI_ANSWERS_SPEC, APPEALS_SPEC, DECISIONS_SPEC, RULES_SPEC, NUMBERS_SPEC]) {
      expect(spec.sorts).toContain((spec.defaultSort ?? '').replace(/^-/, ''));
    }
  });
});

describe('reportsQuery', () => {
  const base = { sort: '-createdAt', page: 1, pageSize: 25 };

  it('gives every type of report a tab — none waits where nobody looks', () => {
    const listed = Object.values(REPORT_KIND_TYPES).flat().sort();
    expect(listed).toEqual(['ai_message', 'conversation', 'customer', 'merchant', 'product']);
    expect(reportsQuery('merchants', base)).toEqual({ ...base, type: ['merchant', 'product'], status: ['open', 'reviewing'] });
    expect(TAB_PERMISSION.reported).toBe('admin.safety.read');
    expect((['customers', 'ai', 'merchants'] as const).map((k) => reportKindOf(REPORT_KIND_TAB[k]))).toEqual(['customers', 'ai', 'merchants']);
    expect(reportKindOf('products')).toBeNull();
  });

  it('lists the reports to treat of the tab', () => {
    expect(reportsQuery('customers', base)).toEqual({ ...base, type: ['customer', 'conversation'], status: ['open', 'reviewing'] });
    expect(reportsQuery('ai', base)).toEqual({ ...base, type: ['ai_message'], status: ['open', 'reviewing'] });
  });

  it('« Déjà traités » shows the closed reports and is never sent to the API', () => {
    const q = reportsQuery('customers', { ...base, handled: true });
    expect(q.status).toEqual(['actioned', 'dismissed']);
    expect(q).not.toHaveProperty('handled');
  });

  it('the « Type » filter narrows the types of the tab, never widens them', () => {
    expect(reportsQuery('customers', { ...base, type: ['conversation'] }).type).toEqual(['conversation']);
    expect(reportsQuery('customers', { ...base, type: 'customer' }).type).toEqual(['customer']);
    // a type of another tab written in the address is ignored
    expect(reportsQuery('customers', { ...base, type: ['ai_message'] }).type).toEqual(['customer', 'conversation']);
    expect(reportsQuery('ai', { ...base, type: ['customer'] }).type).toEqual(['ai_message']);
  });

  it('keeps the other filters as they are', () => {
    const q = reportsQuery('ai', { ...base, reason: ['ai_incorrect'], workspaceId: 'ws1', q: 'prix' });
    expect(q).toMatchObject({ reason: ['ai_incorrect'], workspaceId: 'ws1', q: 'prix' });
  });
});

describe('appealsQuery', () => {
  it('asks the appeals waiting for an answer, or the answered ones', () => {
    expect(appealsQuery({ page: 1 })).toEqual({ page: 1, status: 'pending' });
    expect(appealsQuery({ page: 1, handled: true, refusedBy: ['ai'] })).toEqual({ page: 1, status: 'decided', refusedBy: ['ai'] });
  });
});

describe('reportedText', () => {
  it('reads the message marked in the extract', () => {
    const at = '2026-12-01T10:00:00.000Z';
    expect(reportedText({ excerpt: [{ author: 'customer', text: 'Bonjour', at }, { author: 'ai', text: '  Livraison gratuite  ', at, reported: true }] } as never)).toBe('Livraison gratuite');
    expect(reportedText({ excerpt: [{ author: 'customer', text: 'Bonjour', at }] } as never)).toBeNull();
    expect(reportedText({ excerpt: [] } as never)).toBeNull();
  });
});

describe('sub-lists of « Mots, marques et numéros interdits »', () => {
  it('reads `?list=`; an unknown value falls back on the first list', () => {
    expect(ruleListOf(null)).toBe('words');
    expect(ruleListOf('brands')).toBe('brands');
    expect(ruleListOf('numbers')).toBe('numbers');
    expect(ruleListOf('nope')).toBe('words');
  });

  it('the address of a sub-list keeps only the tab and the list', () => {
    expect(ruleListHref('/backoffice/moderation', 'words')).toBe('/backoffice/moderation?tab=rules');
    expect(ruleListHref('/backoffice/moderation', 'numbers')).toBe('/backoffice/moderation?tab=rules&list=numbers');
  });

  it('every kind of rule belongs to exactly one sub-list', () => {
    const kinds = RULE_LISTS.flatMap((l) => RULE_LIST_KINDS[l]);
    expect([...kinds].sort()).toEqual(['blocked_word', 'price_reference', 'prohibited_category', 'protected_brand', 'sensitive_category']);
    expect(new Set(kinds).size).toBe(kinds.length);
  });

  it('counts the entries of a sub-list from the summary; the two lists of other records have no count there', () => {
    const rules = { blocked_word: 12, protected_brand: 3, prohibited_category: 4, sensitive_category: 2, price_reference: 0 };
    expect(ruleListCount('words', { rules })).toBe(12);
    expect(ruleListCount('categories', { rules })).toBe(6);
    expect(ruleListCount('prices', { rules })).toBe(0);
    expect(ruleListCount('numbers', { rules })).toBeNull();
    expect(ruleListCount('auto', { rules })).toBeNull();
    expect(ruleListCount('words', undefined)).toBeNull();
  });

  it('asks the kinds of the sub-list; the « Liste » filter narrows them, never widens', () => {
    expect(rulesQuery('words', { page: 1 })).toEqual({ page: 1, kind: ['blocked_word'] });
    expect(rulesQuery('categories', { page: 1 }).kind).toEqual(['prohibited_category', 'sensitive_category']);
    expect(rulesQuery('categories', { page: 1, kind: ['sensitive_category'] }).kind).toEqual(['sensitive_category']);
    expect(rulesQuery('words', { page: 1, kind: ['protected_brand'] }).kind).toEqual(['blocked_word']);
    expect(rulesQuery('brands', { page: 1, active: 'true', locale: ['fr'] })).toEqual({ page: 1, active: 'true', locale: ['fr'], kind: ['protected_brand'] });
  });
});

describe('small readers', () => {
  it('aiSharePct: whole percent of the decisions the AI took alone, null when nothing was decided', () => {
    expect(aiSharePct(undefined)).toBeNull();
    expect(aiSharePct({ decisions30d: 0, aiDecisions30d: 0 })).toBeNull();
    expect(aiSharePct({ decisions30d: 200, aiDecisions30d: 150 })).toBe(75);
    expect(aiSharePct({ decisions30d: 3, aiDecisions30d: 1 })).toBe(33);
    // never above 100 %
    expect(aiSharePct({ decisions30d: 2, aiDecisions30d: 5 })).toBe(100);
  });

  it('sheetNeighbours: previous / next row of the page around the open one', () => {
    expect(sheetNeighbours(['a', 'b', 'c'], 'b')).toEqual({ prev: 'a', next: 'c', position: '2 / 3' });
    expect(sheetNeighbours(['a', 'b', 'c'], 'a')).toEqual({ prev: null, next: 'b', position: '1 / 3' });
    expect(sheetNeighbours(['a', 'b', 'c'], 'c')).toEqual({ prev: 'b', next: null, position: '3 / 3' });
    // the open row is not on this page of the list
    expect(sheetNeighbours(['a', 'b'], 'z')).toEqual({ prev: null, next: null, position: null });
    expect(sheetNeighbours(['a', 'b'], null)).toEqual({ prev: null, next: null, position: null });
  });

  it('aiModeOf: the AI cannot decide without reading', () => {
    expect(aiModeOf({ aiReview: false, aiAutoDecide: false })).toBe('off');
    expect(aiModeOf({ aiReview: false, aiAutoDecide: true })).toBe('off');
    expect(aiModeOf({ aiReview: true, aiAutoDecide: false })).toBe('opinion');
    expect(aiModeOf({ aiReview: true, aiAutoDecide: true })).toBe('decides');
  });
});
