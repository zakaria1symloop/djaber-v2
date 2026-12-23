import { describe, expect, it } from 'vitest';
import { assignableMembers, cannedLocales, deletionShopId, firstAnswerMinutes, shopProblems, ticketCan, ticketState, ticketStateMove } from './logic';

const member = (userId: string, firstName: string, platformRole: string) => ({ userId, firstName, lastName: 'K.', platformRole });
const actions = (enabled: string[], forbidden: string[] = []) => [...enabled.map((key) => ({ key, enabled: true })), ...forbidden.map((key) => ({ key, enabled: false, reasonCode: 'FORBIDDEN' }))];

describe('assignableMembers', () => {
  it('keeps support and super admins, the signed-in member first, the others by name', () => {
    const list = [member('1', 'Zina', 'support'), member('2', 'Amine', 'finance'), member('3', 'Badr', 'super_admin'), member('4', 'Mehdi', 'support'), member('5', 'Lina', 'read')];
    expect(assignableMembers(list, '4').map((m) => m.userId)).toEqual(['4', '3', '1']);
    expect(assignableMembers(list, null).map((m) => m.userId)).toEqual(['3', '4', '1']);
    expect(assignableMembers(undefined, '1')).toEqual([]);
  });
});

describe('ticketStateMove', () => {
  it('an open ticket: wait for the shop or resolve; choosing its own state sends nothing', () => {
    const t = { status: 'open' as const, actions: actions(['reply', 'wait_customer', 'resolve', 'assign']) };
    expect(ticketStateMove(t, 'open')).toEqual({ blocked: 'same' });
    expect(ticketStateMove(t, 'pending_customer')).toEqual({ action: 'wait-customer' });
    expect(ticketStateMove(t, 'resolved')).toEqual({ action: 'resolve' });
  });
  it('a ticket that waits for the shop cannot be put back to open by hand', () => {
    const t = { status: 'pending_customer' as const, actions: actions(['reply', 'resolve']) };
    expect(ticketStateMove(t, 'open')).toEqual({ blocked: 'waiting' });
    expect(ticketStateMove(t, 'resolved')).toEqual({ action: 'resolve' });
  });
  it('a resolved or closed ticket reopens; a closed one reads « resolved »', () => {
    expect(ticketStateMove({ status: 'resolved', actions: actions(['reopen']) }, 'open')).toEqual({ action: 'reopen' });
    expect(ticketStateMove({ status: 'resolved', actions: actions(['reopen']) }, 'pending_customer')).toEqual({ blocked: 'refused' });
    expect(ticketState('closed')).toBe('resolved');
    expect(ticketStateMove({ status: 'closed', actions: actions(['reopen']) }, 'open')).toEqual({ action: 'reopen' });
    expect(ticketStateMove({ status: 'closed', actions: actions(['reopen']) }, 'resolved')).toEqual({ blocked: 'refused' });
  });
  it('a role that only reads is told so', () => {
    const t = { status: 'open' as const, actions: actions([], ['reply', 'wait_customer', 'resolve']) };
    expect(ticketStateMove(t, 'resolved')).toEqual({ blocked: 'forbidden' });
    expect(ticketCan(t, 'resolve')).toBe(false);
    expect(ticketCan({ actions: actions(['priority']) }, 'priority')).toBe(true);
  });
});

describe('cannedLocales', () => {
  it('lists the languages that have a text', () => {
    expect(cannedLocales({ body: { fr: 'Bonjour', ar: ' ', en: 'Hello' } })).toEqual(['fr', 'en']);
  });
});

describe('deletionShopId', () => {
  const ws = (id: string, role: 'owner' | 'admin' | 'operator') => ({ id, name: id, role, status: 'active' });
  it('customer request: its shop, or none when it covers every shop', () => {
    expect(deletionShopId({ kind: 'customer_data', workspace: { id: 'w1', name: 'A' }, account: null })).toBe('w1');
    expect(deletionShopId({ kind: 'customer_data', workspace: null, account: null })).toBeNull();
  });
  it('merchant: the only shop, else the one owned, else none', () => {
    const account = (workspaces: ReturnType<typeof ws>[]) => ({ workspaces }) as never;
    expect(deletionShopId({ kind: 'account', workspace: null, account: account([ws('w1', 'operator')]) })).toBe('w1');
    expect(deletionShopId({ kind: 'account', workspace: null, account: account([ws('w1', 'admin'), ws('w2', 'owner')]) })).toBe('w2');
    expect(deletionShopId({ kind: 'account', workspace: null, account: account([ws('w1', 'admin'), ws('w2', 'operator')]) })).toBeNull();
    expect(deletionShopId({ kind: 'account', workspace: null, account: account([]) })).toBeNull();
  });
});

describe('shopProblems', () => {
  const shop = (over: Partial<Parameters<typeof shopProblems>[0]> = {}): Parameters<typeof shopProblems>[0] => ({
    status: 'active',
    credits: { exhausted: false },
    channels: [{ name: 'Page Amel', status: 'active' }],
    integrations: { couriers: [{ provider: 'yalidine', ok: true }], webhooksDisabled: 0 },
    ...over,
  });
  it('a healthy shop has nothing to check', () => expect(shopProblems(shop())).toEqual([]));
  it('lists the suspension, the credits, the pages that do not answer, the couriers and the webhooks — in that order', () => {
    const p = shopProblems(
      shop({
        status: 'suspended',
        credits: { exhausted: true },
        channels: [
          { name: 'Page Amel', status: 'active' },
          { name: 'Insta Amel', status: 'needs_reconnect' },
        ],
        integrations: { couriers: [{ provider: 'yalidine', ok: false }, { provider: 'zrexpress', ok: true }], webhooksDisabled: 2 },
      }),
    );
    expect(p).toEqual([{ kind: 'suspended' }, { kind: 'credits' }, { kind: 'channel', name: 'Insta Amel', status: 'needs_reconnect' }, { kind: 'courier', provider: 'yalidine' }, { kind: 'webhooks', count: 2 }]);
  });
});

describe('firstAnswerMinutes', () => {
  it('minutes between the opening and the first answer; null while nobody answered', () => {
    expect(firstAnswerMinutes({ createdAt: '2026-12-10T09:00:00Z', firstResponseAt: '2026-12-10T09:18:20Z' })).toBe(18);
    expect(firstAnswerMinutes({ createdAt: '2026-12-10T09:00:00Z', firstResponseAt: null })).toBeNull();
  });
});
