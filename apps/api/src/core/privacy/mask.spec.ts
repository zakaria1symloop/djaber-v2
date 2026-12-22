// Recette 11/11 (Badro): the merchant inbox read through « Se connecter en tant que » masks the customer like the admin
// viewers (04 §17 « Viewers »).
import { NO_LIMITS, TenantContext } from '@djaber/db';
import { presentConversation, presentMessage, type ConversationRow, type MessageRow } from '../../modules/messaging/messaging.presenter';
import { NotificationService } from '../../modules/notifications/notification.service';
import { impersonating, impersonationAllows, jobFileReadable, maskIp, maskName, maskPhone, maskText, viewerUserId } from './mask';

const conversation = {
  id: 'c1',
  externalSenderId: '1234567890',
  context: { displayName: 'Amina Benali' },
  channel: { id: 'ch1', platform: 'facebook', name: 'Page', externalId: 'p1', status: 'active', agentChannels: [] },
  client: { id: 'cl1', name: 'Mehdi Hadj', phone: '0661987654', riskLevel: 'normal', isPlaceholder: false, orderCount: 2 },
  status: 'active',
  aiPaused: false,
  agent: null,
  assignee: null,
  unreadCount: 0,
  lastMessageAt: new Date('2026-11-11T10:00:00Z'),
  createdAt: new Date('2026-11-10T10:00:00Z'),
  lastMessagePreview: 'Mon numéro 0661 98 76 54',
  lastCustomerMessageAt: null,
  lastAiIntent: null,
  version: 1,
} as unknown as ConversationRow;
const message = { id: 'm1', conversationId: 'c1', direction: 'in', type: 'text', author: 'customer', authorUser: null, text: 'Appelez-moi au 0661987654', attachments: [], transcript: null, transcriptStatus: null, payload: null, sentAt: new Date(), deliveryStatus: null, error: null, aiRunId: null, customerReaction: null, containsBlockedWord: false } as unknown as MessageRow;
const asAdmin = <T>(fn: () => T) => TenantContext.run({ workspaceId: 'w1', readOnly: true, impersonation: { sessionId: 's1', adminId: 'a1' } } as never, fn);
const asMember = <T>(fn: () => T) => TenantContext.run({ workspaceId: 'w1', readOnly: false } as never, fn);

describe('PII masking', () => {
  it('name, phone and phone numbers inside a text', () => {
    expect(maskName('Mehdi Hadj')).toBe('Mehdi H.');
    expect(maskPhone('0661987654')).toBe('06•• •• •• 54');
    expect(maskText('Appelez-moi au 0661987654')).toBe('Appelez-moi au 06•• •• •• 54');
  });

  it('only a read-only impersonation session counts as « impersonating »', () => {
    expect(asAdmin(impersonating)).toBe(true);
    expect(asMember(impersonating)).toBe(false);
    expect(impersonating()).toBe(false);
  });

  it('inbox read as the merchant by a platform admin: customer name, phone and texts masked', () => {
    const row = asAdmin(() => presentConversation(conversation, false));
    expect(row.client).toMatchObject({ name: 'Mehdi H.', phone: '06•• •• •• 54' });
    expect(row.lastMessagePreview).toBe('Mon numéro 06•• •• •• 54');
    expect(asAdmin(() => presentMessage(message)).text).toBe('Appelez-moi au 06•• •• •• 54');
    const anonymous = asAdmin(() => presentConversation({ ...conversation, client: null } as unknown as ConversationRow, false));
    expect(anonymous.client.name).toBe('Amina B.');
  });

  it('the merchant team sees everything', () => {
    const row = asMember(() => presentConversation(conversation, false));
    expect(row.client).toMatchObject({ name: 'Mehdi Hadj', phone: '0661987654' });
    expect(asMember(() => presentMessage(message)).text).toBe('Appelez-moi au 0661987654');
  });
});

// journey J13r-1: « Se connecter en tant que » shows the shop owner's per-user rows, never the admin's own
describe('viewerUserId / impersonation scope', () => {
  const base = { workspaceId: 'w1', readOnly: true, locale: 'fr' as const, stockMode: 'simple' as const, suspended: false, limits: NO_LIMITS };
  it('is the signed-in user, or the shop owner during an impersonation', () => {
    expect(TenantContext.run({ ...base, userId: 'u1' }, () => viewerUserId())).toBe('u1');
    expect(TenantContext.run({ ...base, userId: 'admin', impersonation: { sessionId: 's', adminId: 'admin', ownerUserId: 'owner' } }, () => viewerUserId())).toBe('owner');
  });
  it('the notification centre reads the owner rows of the shop only (no platform rows of the admin)', () => {
    const svc = new NotificationService({} as never) as unknown as { scope: () => unknown };
    expect(TenantContext.run({ ...base, userId: 'u1' }, () => svc.scope())).toEqual({ userId: 'u1', OR: [{ workspaceId: 'w1' }, { workspaceId: null }] });
    expect(TenantContext.run({ ...base, userId: 'admin', impersonation: { sessionId: 's', adminId: 'admin', ownerUserId: 'owner' } }, () => svc.scope())).toEqual({ userId: 'owner', workspaceId: 'w1' });
  });
  it('masks the end of an IPv4 address', () => {
    expect(maskIp('154.246.12.34')).toBe('154.246.x.x');
    expect(maskIp(null)).toBeNull();
  });
});

// workflow test 22/12 (ADW-022, tester point 31): under « Se connecter en tant que » 5 exports of 5 downloaded, names and phones in clear
describe('impersonationAllows (04 §17: reads only, no export)', () => {
  it('lets the reads through', () => {
    for (const path of ['/api/v1/clients', '/api/v1/orders/123', '/api/v1/workspace', '/api/v1/jobs/42', '/api/v1/me/data-export/42', '/api/v1/reports/exports']) expect([path, impersonationAllows('GET', path)]).toEqual([path, true]);
    expect(impersonationAllows('HEAD', '/api/v1/products')).toBe(true);
  });
  it('refuses every write', () => {
    for (const m of ['POST', 'PATCH', 'PUT', 'DELETE']) expect([m, impersonationAllows(m, '/api/v1/products')]).toEqual([m, false]);
  });
  it('gives no link to an export file the shop made earlier', () => {
    const base = { workspaceId: 'w1', readOnly: true, locale: 'fr' as const, stockMode: 'simple' as const, suspended: false, limits: NO_LIMITS };
    const asAdminSession = <T>(fn: () => T) => TenantContext.run({ ...base, userId: 'admin', impersonation: { sessionId: 's', adminId: 'admin', ownerUserId: 'owner' } }, fn);
    expect(asAdminSession(() => jobFileReadable('export'))).toBe(false);
    expect(asAdminSession(() => jobFileReadable('import'))).toBe(true);
    expect(TenantContext.run({ ...base, userId: 'u1' }, () => jobFileReadable('export'))).toBe(true);
  });
  it('refuses the exports although they are GET requests', () => {
    for (const path of ['/api/v1/clients/export', '/api/v1/orders/export', '/api/v1/products/export', '/api/v1/credits/ledger/export', '/api/v1/stock/movements/export', '/api/v1/delivery/export', '/api/v1/purchases/export', '/api/v1/me/data-export', '/api/v1/clients/export/'])
      expect([path, impersonationAllows('GET', path)]).toEqual([path, false]);
  });
});

