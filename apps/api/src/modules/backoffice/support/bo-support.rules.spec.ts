// Back office V3 — area « support » (spec 15 §5.4): one state and one origin for the two kinds of deletion requests, the
// filters of the merged list, and the sort the lists share (empty values last, French order).
import { boSupportCannedLocales, boSupportDeletionOrigin, boSupportDeletionState, boSupportDeletionValues, boSupportFilterCanned, boSupportFilterDeletions, boSupportPage, boSupportSort, type BoSupportDeletionLite } from './bo-support.rules';

const row = (over: Partial<BoSupportDeletionLite> & { key: string }): BoSupportDeletionLite => ({
  id: over.key,
  kind: 'customer_data',
  requestedAt: new Date('2026-12-10T09:00:00Z'),
  origin: 'meta',
  state: 'in_progress',
  code: null,
  person: null,
  email: null,
  workspaces: [],
  ...over,
});

describe('boSupportDeletionState', () => {
  it('account requests: waiting or in grace = in progress, blocked, anonymised = done, cancelled', () => {
    expect(['pending_confirmation', 'grace', 'blocked', 'anonymised', 'cancelled'].map((s) => boSupportDeletionState('account', s))).toEqual(['in_progress', 'in_progress', 'blocked', 'done', 'cancelled']);
  });
  it('customer data: pending = in progress, done, nothing found = no data', () => {
    expect(['pending', 'done', 'no_data', 'not_found'].map((s) => boSupportDeletionState('customer_data', s))).toEqual(['in_progress', 'done', 'no_data', 'no_data']);
  });
});

describe('boSupportDeletionOrigin', () => {
  it('customer data: the callback is Meta, a request entered by support came by e-mail', () => {
    expect(boSupportDeletionOrigin('customer_data', 'callback')).toBe('meta');
    expect(boSupportDeletionOrigin('customer_data', 'admin')).toBe('email');
  });
  it('accounts keep their own source', () => {
    expect(['app', 'public_page', 'admin'].map((s) => boSupportDeletionOrigin('account', s))).toEqual(['app', 'public_page', 'admin']);
  });
});

describe('boSupportFilterDeletions', () => {
  const rows = [
    row({ key: 'a', kind: 'account', origin: 'app', state: 'blocked', person: 'Amel Haddad', email: 'amel@shop.dz', workspaces: [{ id: 'w1', name: 'Boutique Amel' }] }),
    row({ key: 'b', code: 'DD-7K2M', workspaces: [{ id: 'w2', name: 'Maison Nour' }], requestedAt: new Date('2026-12-01T10:00:00Z') }),
    row({ key: 'c', origin: 'email', state: 'done', code: 'DD-9XQ4', requestedAt: new Date('2026-12-20T23:30:00Z') }),
  ];
  const keys = (q: Parameters<typeof boSupportFilterDeletions>[1]) => boSupportFilterDeletions(rows, q).map((r) => r.key);

  it('no filter keeps everything', () => expect(keys({})).toEqual(['a', 'b', 'c']));
  it('by kind, origin and state', () => {
    expect(keys({ kind: 'account' })).toEqual(['a']);
    expect(keys({ origin: ['email', 'app'] })).toEqual(['a', 'c']);
    expect(keys({ state: ['in_progress'] })).toEqual(['b']);
  });
  it('by shop: the shop of a customer request, a shop the merchant belongs to', () => {
    expect(keys({ workspaceId: 'w1' })).toEqual(['a']);
    expect(keys({ workspaceId: 'w2' })).toEqual(['b']);
  });
  it('the period is read in Algiers days, both ends included', () => {
    // 20 Dec 23:30 UTC is already 21 Dec in Algiers
    expect(keys({ requestedFrom: '2026-12-21', requestedTo: '2026-12-21' })).toEqual(['c']);
    expect(keys({ requestedTo: '2026-12-10' })).toEqual(['a', 'b']);
  });
  it('search: code, merchant name or e-mail, shop name — without case', () => {
    expect(keys({ q: 'dd-9' })).toEqual(['c']);
    expect(keys({ q: 'HADDAD' })).toEqual(['a']);
    expect(keys({ q: 'shop.dz' })).toEqual(['a']);
    expect(keys({ q: 'nour' })).toEqual(['b']);
  });
});

describe('boSupportSort', () => {
  const rows = [row({ key: 'a', code: 'DD-10' }), row({ key: 'b', code: null }), row({ key: 'c', code: 'DD-2' }), row({ key: 'd', code: 'dd-2' })];
  const sorted = (sort?: string) => boSupportSort(rows, sort, boSupportDeletionValues, '-requestedAt').map((r) => r.key);

  it('ascending: numbers inside a text count as numbers, ties keep the given order, an empty value is last', () => {
    expect(sorted('code')).toEqual(['c', 'd', 'a', 'b']);
  });
  it('descending: the empty value stays last', () => {
    expect(sorted('-code')).toEqual(['a', 'c', 'd', 'b']);
  });
  it('an unknown field falls back on the default sort', () => {
    expect(sorted('nope')).toEqual(['a', 'b', 'c', 'd']);
  });
  it('the customer requests come before the account requests when sorted by kind', () => {
    const mixed = [row({ key: 'x', kind: 'account' }), row({ key: 'y' })];
    expect(boSupportSort(mixed, 'kind', boSupportDeletionValues, '-requestedAt').map((r) => r.key)).toEqual(['y', 'x']);
  });
});

describe('boSupportCannedLocales', () => {
  it('keeps the languages that have a text, in the order fr · ar · en', () => {
    expect(boSupportCannedLocales({ en: 'Hello', fr: 'Bonjour', ar: '  ' })).toEqual(['fr', 'en']);
    expect(boSupportCannedLocales(null)).toEqual([]);
  });
});

describe('boSupportPage', () => {
  it('cuts the page asked', () => {
    expect(boSupportPage([1, 2, 3, 4, 5], { page: 2, pageSize: 2 })).toEqual([3, 4]);
    expect(boSupportPage([1, 2, 3], { page: 3, pageSize: 2 })).toEqual([]);
  });
});

describe('filters by relation (owner\'s test of 23/12)', () => {
  it('deletions: by the merchant who asks and by the administrator behind the request', () => {
    const rows = [
      row({ key: 'a', kind: 'account', userId: 'u1', adminId: 'adm1' }),
      row({ key: 'b', kind: 'account', userId: 'u2', adminId: null }),
      row({ key: 'c', adminId: 'adm2' }),
      row({ key: 'd' }),
    ];
    const keys = (q: Parameters<typeof boSupportFilterDeletions>[1]) => boSupportFilterDeletions(rows, q).map((r) => r.key);
    expect(keys({ userId: 'u1' })).toEqual(['a']);
    expect(keys({ userId: 'nobody' })).toEqual([]);
    expect(keys({ adminId: 'adm2' })).toEqual(['c']);
    expect(keys({ adminId: 'adm1', kind: 'customer_data' })).toEqual([]);
  });

  it('canned replies: category, language written or missing, never used, author, last change in Algiers days', () => {
    const reply = (key: string, over: Partial<{ category: string | null; body: unknown; used30d: number; updatedAt: string; createdBy: { id: string } }> = {}) => ({ key, category: null, body: { fr: 'Bonjour' }, used30d: 0, updatedAt: '2026-12-10T09:00:00.000Z', createdBy: { id: 'adm1' }, ...over });
    const rows = [
      reply('a', { category: 'billing', body: { fr: 'Bonjour', ar: 'مرحبا' }, used30d: 3 }),
      reply('b', { createdBy: { id: 'adm2' }, body: { fr: 'Bonjour', en: '  ' } }),
      reply('c', { category: 'delivery', updatedAt: '2026-12-20T23:30:00.000Z' }),
    ];
    const keys = (q: Parameters<typeof boSupportFilterCanned>[1]) => boSupportFilterCanned(rows, q).map((r) => r.key);
    expect(keys({})).toEqual(['a', 'b', 'c']);
    expect(keys({ category: ['billing', 'delivery'] })).toEqual(['a', 'c']);
    expect(keys({ locale: 'ar' })).toEqual(['a']);
    expect(keys({ missingLocale: 'ar' })).toEqual(['b', 'c']);
    // a blank text is a missing language
    expect(keys({ missingLocale: 'en' })).toEqual(['a', 'b', 'c']);
    expect(keys({ unused: true })).toEqual(['b', 'c']);
    expect(keys({ createdById: 'adm2' })).toEqual(['b']);
    // 20 Dec 23:30 UTC is already 21 Dec in Algiers
    expect(keys({ updatedFrom: '2026-12-21', updatedTo: '2026-12-21' })).toEqual(['c']);
    expect(keys({ updatedTo: '2026-12-10', unused: true })).toEqual(['b']);
  });
});
