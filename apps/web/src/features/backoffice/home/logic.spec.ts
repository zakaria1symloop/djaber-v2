import type { BoHomeSearchDto, BoHomeTodoDto } from '@djaber/shared';
import { describe, expect, it } from 'vitest';
import { alertHref, isTodoKind, kindHref, moveChoice, parseTodoSort, searchItems, todoHref, todoRows, TODO_KINDS } from './logic';

const row = (p: Partial<BoHomeTodoDto> & Pick<BoHomeTodoDto, 'kind' | 'id'>): BoHomeTodoDto => ({ workspace: { id: 'w1', name: 'Dar El Oud' }, since: '2026-12-20T10:00:00.000Z', late: false, ref: null, label: null, amount: null, code: null, detail: null, ...p });

describe('Accueil — where a line leads', () => {
  it('opens the record of each kind', () => {
    expect(todoHref(row({ kind: 'ticket', id: 't1' }))).toBe('/backoffice/support/t1');
    expect(todoHref(row({ kind: 'payment', id: 'i1' }))).toBe('/backoffice/payments?tab=to-record&sheet=i1');
    expect(todoHref(row({ kind: 'product', id: 'm1' }))).toBe('/backoffice/moderation?sheet=m1');
    expect(todoHref(row({ kind: 'appeal', id: 'm2' }))).toBe('/backoffice/moderation?tab=appeals&sheet=m2');
    expect(todoHref(row({ kind: 'trial', id: 'w9' }))).toBe('/backoffice/shops/w9?tab=billing');
    expect(todoHref(row({ kind: 'channel', id: 'c1' }))).toBe('/backoffice/social?sheet=c1');
  });

  it('sends a report to the tab of what is reported', () => {
    expect(todoHref(row({ kind: 'report', id: 'r1', detail: 'ai_message' }))).toBe('/backoffice/moderation?tab=ai&sheet=r1');
    expect(todoHref(row({ kind: 'report', id: 'r1', detail: 'merchant' }))).toBe('/backoffice/moderation?tab=reported&sheet=r1');
    expect(todoHref(row({ kind: 'report', id: 'r1', detail: 'customer' }))).toBe('/backoffice/moderation?tab=customers&sheet=r1');
    expect(todoHref(row({ kind: 'report', id: 'r1', detail: null }))).toBe('/backoffice/moderation?tab=customers&sheet=r1');
  });

  it('has a list for every counter and a place for every alert, all inside the new back office', () => {
    for (const k of TODO_KINDS) expect(kindHref(k)).toMatch(/^\/backoffice\//);
    for (const code of ['ai_error_rate', 'ai_route_degraded', 'ai_request_too_large', 'ig_review_backlog', 'credits_exhausted', 'queue_delay', 'courier_key_expired', 'moderation_sla', 'ticket_sla', 'dunning_overdue'] as const)
      expect(alertHref(code)).toMatch(/^\/backoffice\//);
  });
});

describe('Accueil — the list', () => {
  const rows = [
    row({ kind: 'ticket', id: 'a', since: '2026-12-22T08:00:00.000Z', workspace: { id: 'w2', name: 'boutique Amel' } }),
    row({ kind: 'payment', id: 'b', since: '2026-12-21T08:00:00.000Z' }),
    row({ kind: 'ticket', id: 'c', since: '2026-12-19T08:00:00.000Z', workspace: null }),
  ];

  it('keeps the order of the server when no sort is asked, and filters by kind', () => {
    expect(todoRows(rows, null, null).map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(todoRows(rows, 'ticket', null).map((r) => r.id)).toEqual(['a', 'c']);
    expect(todoRows(rows, 'trial', null)).toEqual([]);
  });

  it('sorts by date, by shop (no shop first, case ignored) and by kind', () => {
    expect(todoRows(rows, null, { key: 'since', dir: 'asc' }).map((r) => r.id)).toEqual(['c', 'b', 'a']);
    expect(todoRows(rows, null, { key: 'since', dir: 'desc' }).map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(todoRows(rows, null, { key: 'shop', dir: 'asc' }).map((r) => r.id)).toEqual(['c', 'a', 'b']);
    expect(todoRows(rows, null, { key: 'what', dir: 'desc' }).map((r) => r.id)).toEqual(['b', 'a', 'c']);
  });

  it('reads the sort and the kind of the address, and ignores anything else', () => {
    expect(parseTodoSort('since:desc')).toEqual({ key: 'since', dir: 'desc' });
    expect(parseTodoSort('amount:desc')).toBeNull();
    expect(parseTodoSort('since')).toBeNull();
    expect(parseTodoSort(null)).toBeNull();
    expect(isTodoKind('appeal')).toBe(true);
    expect(isTodoKind('orders')).toBe(false);
    expect(isTodoKind(null)).toBe(false);
  });
});

describe('Chercher partout', () => {
  const dto: BoHomeSearchDto = {
    shops: [{ id: 'w1', name: 'Maison Lina', status: 'active', planName: 'Starter', subscriptionStatus: 'active' }],
    accounts: [{ id: 'u1', name: 'Lina Saadi', email: 'lina@example.test', blocked: false, shop: { id: 'w1', name: 'Maison Lina', role: 'owner' } }],
    pages: [{ id: 'c1', name: 'Maison Lina', platform: 'facebook', status: 'needs_reconnect', workspace: { id: 'w1', name: 'Maison Lina' } }],
    tickets: [{ id: 't1', number: 'T-2026-00107', subject: 'Page', status: 'open', workspace: null }],
    invoices: [{ id: 'i1', number: 'F-2026-0412', amount: 1900, status: 'unpaid', workspace: { id: 'w1', name: 'Maison Lina' } }],
  };

  it('lists the results in the drawn order, each with its place', () => {
    expect(searchItems(dto).map((x) => [x.group, x.href])).toEqual([
      ['shops', '/backoffice/shops/w1'],
      ['accounts', '/backoffice/shops?tab=accounts&sheet=u1'],
      ['pages', '/backoffice/social?sheet=c1'],
      ['tickets', '/backoffice/support/t1'],
      ['invoices', '/backoffice/payments?tab=invoices&sheet=i1'],
    ]);
    expect(searchItems(undefined)).toEqual([]);
  });

  it('walks the results with the arrows and wraps around', () => {
    expect(moveChoice(-1, 1, 3)).toBe(0);
    expect(moveChoice(-1, -1, 3)).toBe(2);
    expect(moveChoice(2, 1, 3)).toBe(0);
    expect(moveChoice(0, -1, 3)).toBe(2);
    expect(moveChoice(0, 1, 0)).toBe(-1);
  });
});
