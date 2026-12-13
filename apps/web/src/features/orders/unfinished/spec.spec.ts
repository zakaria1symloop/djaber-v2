import { describe, expect, it } from 'vitest';
import { parseListState } from '@/lib/list-state';
import { itemLabel, placeLabel, reasonFilter, UNFINISHED_LIST, unfinishedQuery } from './spec';

const state = (qs: string) => parseListState(UNFINISHED_LIST, new URLSearchParams(qs));

describe('unfinished orders list (ORD-13)', () => {
  it('the rows to handle first; the closed tab, the reason and the search follow the URL', () => {
    expect(unfinishedQuery(state(''))).toEqual({ page: 1, pageSize: 25, status: 'open' });
    expect(unfinishedQuery(state('tab=closed&reason=out_of_stock&q=Amina&page=2'))).toEqual({ page: 2, pageSize: 25, status: 'closed', reason: 'out_of_stock', q: 'Amina' });
  });
  it('an unknown reason in the URL is ignored', () => {
    expect(reasonFilter(state('reason=later'))).toBeNull();
    expect(unfinishedQuery(state('reason=later'))).not.toHaveProperty('reason');
  });
  it('labels', () => {
    expect(itemLabel({ name: 'Robe satin', variantName: 'M', quantity: 2 })).toBe('Robe satin — M ×2');
    expect(itemLabel({ name: 'Sac', variantName: null, quantity: 1 })).toBe('Sac');
    expect(placeLabel({ commune: 'Bab Ezzouar', wilaya: 'Alger' })).toBe('Bab Ezzouar, Alger');
    expect(placeLabel({ commune: null, wilaya: null })).toBeNull();
  });
});
