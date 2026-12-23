import { describe, expect, it } from 'vitest';
import { IMPERSONATION_POLICY_DEFAULTS, ImpersonationPolicySchema, impersonationDenied, impersonationPolicyOf, impersonationRule } from './impersonation';

const all = { messageCustomers: true, secrets: true, members: true, exportCustomers: true };
const rule = (mode: 'read' | 'write', method: string, path: string, extra: { permission?: string; accountRoute?: boolean } = {}, policy = IMPERSONATION_POLICY_DEFAULTS) =>
  impersonationRule(mode, { method, path, ...extra }, policy);

describe('administrator session inside a shop — spec 15 §4', () => {
  it('read session: reads pass, every write and every export is refused', () => {
    expect(rule('read', 'GET', '/api/v1/orders')).toBeNull();
    expect(rule('read', 'HEAD', '/api/v1/orders')).toBeNull();
    expect(rule('read', 'POST', '/api/v1/orders', { permission: 'orders.write' })).toBe('read_only');
    expect(rule('read', 'PATCH', '/api/v1/me', { accountRoute: true })).toBe('read_only');
    expect(rule('read', 'GET', '/api/v1/orders/export')).toBe('export');
    expect(rule('read', 'GET', '/api/v1/me/data-export')).toBe('export');
    // the switches open nothing in a read session
    expect(rule('read', 'POST', '/api/v1/conversations/abc/messages', { permission: 'inbox.read' }, all)).toBe('read_only');
    expect(rule('read', 'GET', '/api/v1/clients/export?format=xlsx', {}, all)).toBe('export');
  });

  it('write session: the work of the shop passes', () => {
    for (const [method, path, permission] of [
      ['POST', '/api/v1/products', 'catalog.write'],
      ['PATCH', '/api/v1/orders/1', 'orders.write'],
      ['POST', '/api/v1/orders/1/status', 'orders.write'],
      ['DELETE', '/api/v1/orders/1', 'orders.money'],
      ['PATCH', '/api/v1/agents/1', 'agents.manage'],
      ['PATCH', '/api/v1/workspace', 'workspace.settings'],
      ['PUT', '/api/v1/delivery/fees/16', 'delivery.manage'],
      ['POST', '/api/v1/orders/1/shipments', 'delivery.send'],
      ['POST', '/api/v1/stock/adjustments', 'stock.adjust'],
      ['POST', '/api/v1/conversations/1/notes', 'inbox.read'],
      ['POST', '/api/v1/conversations/1/read', 'inbox.read'],
      ['POST', '/api/v1/jobs/1/retry', 'workspace.read'],
    ] as const) {
      expect([path, rule('write', method, path, { permission })]).toEqual([path, null]);
    }
    expect(rule('write', 'GET', '/api/v1/billing')).toBeNull();
    expect(rule('write', 'POST', '/api/v1/uploads', { accountRoute: true })).toBeNull();
  });

  it('write session: the owner’s own account is never touched', () => {
    for (const path of ['/api/v1/me', '/api/v1/me/password', '/api/v1/me/prefs', '/api/v1/me/sessions/1', '/api/v1/me/deletion-request', '/api/v1/me/devices', '/api/v1/auth/2fa/disable', '/api/v1/legal/accept', '/api/v1/workspaces']) {
      expect([path, rule('write', 'POST', path, { accountRoute: true }, all)]).toEqual([path, 'account']);
    }
    // per-user rows shown as the owner's: saved views, notifications
    expect(rule('write', 'POST', '/api/v1/me/saved-views', { permission: 'workspace.read' }, all)).toBe('account');
    expect(rule('write', 'POST', '/api/v1/me/saved-views/1/share', { permission: 'views.share' }, all)).toBe('account');
    expect(rule('write', 'POST', '/api/v1/notifications/read-all', { permission: 'notifications.own' }, all)).toBe('account');
    expect(rule('write', 'PUT', '/api/v1/notification-preferences', { permission: 'notifications.own' }, all)).toBe('account');
    // « Exporter mes données » stays the owner's, even with the export switch on; reading the state of a job is a read
    expect(rule('write', 'GET', '/api/v1/me/data-export', { accountRoute: true }, all)).toBe('account');
    expect(rule('write', 'GET', '/api/v1/me/data-export/abc', { accountRoute: true }, all)).toBeNull();
  });

  it('write session: the money and the existence of the shop are never touched', () => {
    expect(rule('write', 'POST', '/api/v1/billing/checkout', { permission: 'billing.plan' }, all)).toBe('money');
    expect(rule('write', 'POST', '/api/v1/billing/invoices/1/pay', { permission: 'billing.write' }, all)).toBe('money');
    expect(rule('write', 'POST', '/api/v1/credits/packs/checkout', { permission: 'billing.write' }, all)).toBe('money');
    expect(rule('write', 'DELETE', '/api/v1/workspace', { permission: 'workspace.delete' }, all)).toBe('shop');
    expect(rule('write', 'POST', '/api/v1/workspaces/1/transfer-ownership', { permission: 'workspace.transfer' }, all)).toBe('shop');
  });

  it('write session: four things wait for a switch of Djaber', () => {
    const cases = [
      ['messages', 'messageCustomers', 'POST', '/api/v1/conversations/1/messages', 'inbox.read'],
      ['secrets', 'secrets', 'POST', '/api/v1/api-keys', 'integrations.manage'],
      ['secrets', 'secrets', 'POST', '/api/v1/webhooks/1/rotate-secret', 'integrations.manage'],
      ['secrets', 'secrets', 'PUT', '/api/v1/integrations/google-sheets', 'integrations.manage'],
      ['secrets', 'secrets', 'PATCH', '/api/v1/delivery/couriers/1', 'delivery.manage'],
      ['members', 'members', 'POST', '/api/v1/workspace/invitations', 'members.write'],
      ['members', 'members', 'DELETE', '/api/v1/workspace/members/1', 'members.write'],
      ['export', 'exportCustomers', 'POST', '/api/v1/clients/bulk/export', 'clients.delete'],
      ['export', 'exportCustomers', 'GET', '/api/v1/orders/export', 'orders.read'],
    ] as const;
    for (const [refused, key, method, path, permission] of cases) {
      expect([path, rule('write', method, path, { permission })]).toEqual([path, refused]);
      expect([path, rule('write', method, path, { permission }, { ...IMPERSONATION_POLICY_DEFAULTS, [key]: true })]).toEqual([path, null]);
    }
    // one switch opens only its own door
    expect(rule('write', 'POST', '/api/v1/api-keys', { permission: 'integrations.manage' }, { ...IMPERSONATION_POLICY_DEFAULTS, members: true })).toBe('secrets');
  });

  it('the screens hide what the rule refuses', () => {
    expect([...impersonationDenied()].sort()).toEqual(['billing.plan', 'billing.write', 'integrations.manage', 'members.write', 'workspace.delete', 'workspace.transfer']);
    expect([...impersonationDenied(all)].sort()).toEqual(['billing.plan', 'billing.write', 'workspace.delete', 'workspace.transfer']);
  });

  it('the stored policy: anything missing or malformed is forbidden', () => {
    expect(impersonationPolicyOf(null)).toEqual(IMPERSONATION_POLICY_DEFAULTS);
    expect(impersonationPolicyOf({ members: true, secrets: 'yes', other: true })).toEqual({ ...IMPERSONATION_POLICY_DEFAULTS, members: true });
    expect(ImpersonationPolicySchema.safeParse({ ...IMPERSONATION_POLICY_DEFAULTS, extra: true }).success).toBe(false);
    expect(ImpersonationPolicySchema.safeParse({ members: true }).success).toBe(false);
    expect(ImpersonationPolicySchema.safeParse(all).success).toBe(true);
  });
});
