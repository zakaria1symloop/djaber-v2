// Button sweep 22/12 (1 589 clicks on the merchant app): the rules that came out of the buttons « that did nothing or did
// the wrong thing ». One test per rule; the screens only wire these functions.
import { describe, expect, it } from 'vitest';
import type { ActionDescriptor } from '@djaber/shared';
import { deleteDialogStart, hardDeleteAllowed } from '@/features/catalog/delete-mode';
import { canResetFilters, clientEntry, DEFAULT_FILTERS, resetAllFilters } from '@/features/inbox/logic';
import { callDialogKind } from '@/features/orders/logic';
import { opensCurrentPage, toMenuActions } from './actions';
import { clearListFilters, hasActiveFilters, parseListState, type ListSpec } from './list-state';
import { makeT } from './format-message';

const t = makeT('fr', { 'error.FORBIDDEN': 'Action non autorisée.', 'actions.reason.unavailable': 'Action indisponible pour le moment.' });
const noop = () => {};

describe('an item that only opens the page the reader is on is not offered there', () => {
  it('same path ⇒ current page; another tab, a query or a section is another view', () => {
    expect(opensCurrentPage('/inventory/42', '/inventory/42')).toBe(true);
    expect(opensCurrentPage('/inventory/42', '/inventory/42/')).toBe(true);
    expect(opensCurrentPage('/agents/7/playground', '/agents/7')).toBe(false);
    expect(opensCurrentPage('/agents/7/configuration', '/agents/7/insights')).toBe(false);
    expect(opensCurrentPage('/agents/7/configuration?section=channels', '/agents/7/configuration')).toBe(false);
    expect(opensCurrentPage('/products/9#variants', '/products/9')).toBe(false);
    // no path known (older caller, server render): nothing is hidden
    expect(opensCurrentPage('/sales/1', undefined)).toBe(false);
    expect(opensCurrentPage(undefined, '/sales/1')).toBe(false);
  });

  const descriptors: ActionDescriptor[] = [
    { key: 'count', enabled: true, primary: true },
    { key: 'sheet', enabled: true },
    { key: 'cancel', enabled: true },
  ];
  const handlers = (id: string) => ({
    count: { label: 'Compter', onSelect: noop, to: `/inventory/${id}` },
    open: { label: 'Ouvrir', onSelect: noop, to: `/inventory/${id}`, local: true },
    sheet: { label: 'Feuille de comptage', onSelect: noop },
    cancel: { label: 'Annuler le comptage', onSelect: noop, destructive: true },
  });

  it('the list keeps « Compter » / « Ouvrir »; the count page itself does not offer them', () => {
    expect(toMenuActions(descriptors, handlers('42'), t, { pathname: '/inventory' }).map((a) => a.key)).toEqual(['count', 'open', 'sheet', 'cancel']);
    expect(toMenuActions(descriptors, handlers('42'), t, { pathname: '/inventory/42' }).map((a) => a.key)).toEqual(['sheet', 'cancel']);
    // the row of ANOTHER count seen from a count page still opens it
    expect(toMenuActions(descriptors, handlers('43'), t, { pathname: '/inventory/42' }).map((a) => a.key)).toEqual(['count', 'open', 'sheet', 'cancel']);
  });

  it('a caller that gives no path behaves as before', () => {
    expect(toMenuActions(descriptors, handlers('42'), t).map((a) => a.key)).toEqual(['count', 'open', 'sheet', 'cancel']);
  });

  it('agent tabs: each tab drops its own item only', () => {
    const agent = (pathname: string) =>
      toMenuActions(
        [{ key: 'test', enabled: true }, { key: 'edit', enabled: true, primary: true }],
        {
          test: { label: 'Tester dans le bac à essai', onSelect: noop, to: '/agents/7/playground' },
          edit: { label: 'Modifier (assistant 5 étapes)', onSelect: noop, to: '/agents/7/configuration' },
          insights: { label: 'Voir les insights (0)', onSelect: noop, to: '/agents/7/insights', local: true },
        },
        t,
        { pathname },
      ).map((a) => a.key);
    expect(agent('/agents/7')).toEqual(['edit', 'test', 'insights']);
    expect(agent('/agents/7/playground')).toEqual(['edit', 'insights']);
    expect(agent('/agents/7/configuration')).toEqual(['test', 'insights']);
    expect(agent('/agents/7/insights')).toEqual(['edit', 'test']);
  });
});

describe('« Réinitialiser » of the « Filtres » panel is offered only when there is something to reset', () => {
  const SPEC: ListSpec = { filters: { status: 'list' }, sorts: ['createdAt'], defaultSort: '-createdAt', tabs: ['to_confirm'] };
  const state = (q: string) => parseListState(SPEC, new URLSearchParams(q));

  it('lists (orders, clients, products, movements): `filtered` is exactly « clear would change something »', () => {
    for (const q of ['', 'page=3', 'sort=createdAt']) {
      const s = state(q);
      expect(hasActiveFilters(s)).toBe(false);
      expect(clearListFilters(s)).toEqual({ ...s, page: 1 });
    }
    for (const q of ['q=amina', 'status=new', 'tab=to_confirm']) expect(hasActiveFilters(state(q))).toBe(true);
  });

  it('inbox: nothing set ⇒ nothing to reset; the page of the channel selector is not a filter of the panel', () => {
    expect(canResetFilters(DEFAULT_FILTERS)).toBe(false);
    expect(canResetFilters({ ...DEFAULT_FILTERS, channel: 'ch-1' })).toBe(false);
    expect(canResetFilters({ ...DEFAULT_FILTERS, unread: true })).toBe(true);
    expect(canResetFilters({ ...DEFAULT_FILTERS, tab: 'needs_human' })).toBe(true);
    expect(canResetFilters({ ...DEFAULT_FILTERS, q: 'oud' })).toBe(true);
    expect(canResetFilters({ ...DEFAULT_FILTERS, sort: 'unreadFirst' })).toBe(true);
    // after the reset there is nothing left to reset, and the chosen page is kept
    const after = resetAllFilters({ ...DEFAULT_FILTERS, channel: 'ch-1', unread: true, intent: ['sale'] });
    expect(after.channel).toBe('ch-1');
    expect(canResetFilters(after)).toBe(false);
  });
});

describe('products: « Archiver » and « Supprimer » open the dialog on what was clicked', () => {
  const free: ActionDescriptor[] = [{ key: 'archive', enabled: true }, { key: 'delete', enabled: true }];
  const used: ActionDescriptor[] = [{ key: 'archive', enabled: true }, { key: 'delete', enabled: false, reasonCode: 'PRODUCT_HAS_ORDERS' }];

  it('« Archiver » ⇒ archive chosen, both choices offered', () => {
    expect(deleteDialogStart('archive', { actions: free })).toEqual({ mode: 'archive', modes: ['archive', 'hard'] });
  });
  it('« Supprimer » ⇒ « Supprimer définitivement » chosen (title and red button follow the mode)', () => {
    expect(deleteDialogStart('delete', { actions: free })).toEqual({ mode: 'hard', modes: ['archive', 'hard'] });
  });
  it('a product an order or a sale refers to cannot be deleted: the dialog never opens on the deletion', () => {
    expect(hardDeleteAllowed(used)).toBe(false);
    expect(deleteDialogStart('delete', { actions: used }).mode).toBe('archive');
  });
  it('an archived product is not offered « Archiver » again', () => {
    expect(deleteDialogStart('delete', { archived: true, actions: free })).toEqual({ mode: 'hard', modes: ['hard'] });
    expect(deleteDialogStart('archive', { archived: true })).toEqual({ mode: 'hard', modes: ['hard'] });
  });
  it('no descriptor (older payload): the API decides, the click is honoured', () => {
    expect(deleteDialogStart('delete', {}).mode).toBe('hard');
  });
});

describe('orders: « Appeler » confirms a new order only; afterwards it logs the call', () => {
  it('new ⇒ « Confirmer la commande » (Vérifier → Appel → Résultat)', () => {
    expect(callDialogKind('new')).toBe('confirm');
  });
  it('confirmed, preparing, shipped… ⇒ « Résultat de l’appel »', () => {
    for (const s of ['confirmed', 'preparing', 'shipped', 'delivered', 'returned', 'cancelled'] as const) expect(callDialogKind(s)).toBe('log_call');
  });
});

describe('inbox: « Compléter la fiche » opens its dialog in place', () => {
  const all = { read: true, write: true };
  it('placeholder client + right to write ⇒ the dialog, over the conversation', () => {
    expect(clientEntry({ isPlaceholder: true }, all)).toBe('complete');
  });
  it('known client ⇒ « Fiche client » (the sheet)', () => {
    expect(clientEntry({ isPlaceholder: false }, all)).toBe('sheet');
    expect(clientEntry({}, all)).toBe('sheet');
  });
  it('a member who cannot write clients is not promised a completion', () => {
    expect(clientEntry({ isPlaceholder: true }, { read: true, write: false })).toBe('sheet');
  });
  it('no client, or no right to read clients ⇒ no entry', () => {
    expect(clientEntry(null, all)).toBeNull();
    expect(clientEntry({ isPlaceholder: true }, { read: false, write: false })).toBeNull();
  });
});
