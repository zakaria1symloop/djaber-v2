import { describe, expect, it } from 'vitest';
import { listQueryString, parseListState } from '@/lib/list-state';
import { algiersDay, dueState, journalOrigin, monthStartDay, pctText, roleIn, sortRows } from './logic';
import { BO_ACCOUNTS_LIST, BO_SHOP_ORDERS_LIST, BO_SHOP_TEAM_LIST } from './specs';

describe('days in Africa/Algiers', () => {
  it('an instant after 23:00 UTC belongs to the next day', () => {
    expect(algiersDay(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01');
    expect(algiersDay(new Date('2026-12-31T22:30:00Z'))).toBe('2026-12-31');
  });
  it('the month starts on its first Algiers day', () => {
    expect(monthStartDay(new Date('2026-12-23T10:00:00Z'))).toBe('2026-12-01');
    expect(monthStartDay(new Date('2026-11-30T23:10:00Z'))).toBe('2026-12-01');
  });
});

describe('dueState', () => {
  const now = new Date('2026-12-23T10:00:00Z');
  it('no end on the free plan', () => {
    expect(dueState(null, now)).toBe('none');
    expect(dueState(undefined, now)).toBe('none');
    expect(dueState('not a date', now)).toBe('none');
  });
  it('overdue once the day has passed, soon within 7 days, later after', () => {
    expect(dueState('2026-12-22T09:00:00Z', now)).toBe('overdue');
    expect(dueState('2026-12-23T22:00:00Z', now)).toBe('soon');
    expect(dueState('2026-12-30T08:00:00Z', now)).toBe('soon');
    expect(dueState('2026-12-31T08:00:00Z', now)).toBe('later');
  });
});

describe('journalOrigin', () => {
  it('the platform team, the shop (members and its API keys), everything automatic', () => {
    expect(journalOrigin('admin')).toBe('admin');
    expect(['user', 'api', 'api_key'].map(journalOrigin)).toEqual(['shop', 'shop', 'shop']);
    expect(['system', 'ai', 'courier', 'unknown'].map(journalOrigin)).toEqual(['system', 'system', 'system', 'system']);
  });
});

describe('roleIn', () => {
  it('the role in this shop, not in another one', () => {
    const ws = [
      { id: 'a', role: 'owner' as const },
      { id: 'b', role: 'operator' as const },
    ];
    expect(roleIn(ws, 'b')).toBe('operator');
    expect(roleIn(ws, 'c')).toBeNull();
  });
});

describe('sortRows', () => {
  const rows = [
    { name: 'beta', at: '2026-03-01', n: 2 },
    { name: 'Alpha', at: null, n: 10 },
    { name: 'gamma', at: '2026-01-01', n: 2 },
  ];
  const value = (r: (typeof rows)[number], key: string) => r[key as keyof typeof r];
  it('text without case, numbers as numbers, both directions', () => {
    expect(sortRows(rows, { key: 'name', dir: 'asc' }, value).map((r) => r.name)).toEqual(['Alpha', 'beta', 'gamma']);
    expect(sortRows(rows, { key: 'name', dir: 'desc' }, value).map((r) => r.name)).toEqual(['gamma', 'beta', 'Alpha']);
    expect(sortRows(rows, { key: 'n', dir: 'desc' }, value).map((r) => r.name)).toEqual(['Alpha', 'beta', 'gamma']);
  });
  it('empty values last in both directions; ties keep the order received; the input is not changed', () => {
    expect(sortRows(rows, { key: 'at', dir: 'asc' }, value).map((r) => r.name)).toEqual(['gamma', 'beta', 'Alpha']);
    expect(sortRows(rows, { key: 'at', dir: 'desc' }, value).map((r) => r.name)).toEqual(['beta', 'gamma', 'Alpha']);
    expect(sortRows(rows, { key: 'n', dir: 'asc' }, value).map((r) => r.name)).toEqual(['beta', 'gamma', 'Alpha']);
    expect(sortRows(rows, null, value)).toEqual(rows);
    expect(rows.map((r) => r.name)).toEqual(['beta', 'Alpha', 'gamma']);
  });
});

describe('pctText', () => {
  it('a rate without a base is a dash', () => {
    expect(pctText(null)).toBe('—');
    expect(pctText(0)).toBe('0 %');
    expect(pctText(67)).toBe('67 %');
  });
});

describe('lists under a tab keep the tab in the URL', () => {
  const roundTrip = (spec: typeof BO_ACCOUNTS_LIST, url: string, patch: (s: ReturnType<typeof parseListState>) => ReturnType<typeof parseListState>) => {
    const params = new URLSearchParams(url);
    return new URLSearchParams(listQueryString(spec, patch(parseListState(spec, params)), params.entries()));
  };
  it('accounts: a filter change keeps ?tab=accounts; the platform role is not a filter of this list', () => {
    const out = roundTrip(BO_ACCOUNTS_LIST, 'tab=accounts', (s) => ({ ...s, filters: { status: ['blocked'] } }));
    expect(out.get('tab')).toBe('accounts');
    expect(out.get('status')).toBe('blocked');
    expect(Object.keys(BO_ACCOUNTS_LIST.filters)).not.toContain('platformRole');
    expect(Object.keys(BO_ACCOUNTS_LIST.filters)).toContain('workspaceId');
  });
  it('orders of a shop: sort and page keep ?tab=orders; the team list has no shop filter (the page fixes it)', () => {
    const out = roundTrip(BO_SHOP_ORDERS_LIST, 'tab=orders', (s) => ({ ...s, sort: 'total', page: 2 }));
    expect(out.get('tab')).toBe('orders');
    expect(out.get('sort')).toBe('total');
    expect(out.get('page')).toBe('2');
    expect(Object.keys(BO_SHOP_TEAM_LIST.filters)).not.toContain('workspaceId');
  });
});
