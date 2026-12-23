import { describe, expect, it } from 'vitest';
import { backofficeLink, backofficePathOf } from './backoffice-routes';

const SHOP = '01a2a2a3-72ab-7b0a-b2d0-291cf5999ece';
const TICKET = '01a2a2a3-7552-7472-b48f-895ace0c613a';

describe('specs 15 §6 — an old /admin address opens its place in the new back office', () => {
  it('maps every page of the old menu', () => {
    const pairs: [string, string][] = [
      ['/admin', '/backoffice'],
      ['/admin/', '/backoffice'],
      ['/admin/workspaces', '/backoffice/shops'],
      ['/admin/users', '/backoffice/shops?tab=accounts'],
      ['/admin/moderation', '/backoffice/moderation'],
      ['/admin/reports', '/backoffice/moderation?tab=reported'],
      ['/admin/support', '/backoffice/support'],
      ['/admin/support/canned-replies', '/backoffice/support?tab=canned'],
      ['/admin/plans', '/backoffice/settings'],
      ['/admin/subscriptions', '/backoffice/payments'],
      ['/admin/credits', '/backoffice/payments?tab=credits'],
      ['/admin/ai', '/backoffice/ai?tab=models'],
      ['/admin/presets', '/backoffice/ai?tab=presets'],
      ['/admin/cms', '/backoffice/settings?section=contents'],
      ['/admin/audit', '/backoffice/journal'],
      ['/admin/health', '/backoffice/settings?section=jobs'],
      ['/admin/settings', '/backoffice/settings?section=app'],
      ['/admin/team', '/backoffice/settings?section=team'],
      ['/admin/account', '/backoffice/account'],
      ['/admin/viewers/products', '/backoffice/shops'],
      ['/admin/anything-else', '/backoffice'],
    ];
    for (const [from, to] of pairs) expect(backofficePathOf(from), from).toBe(to);
  });

  it('a record keeps its identity: the page of a shop or a ticket, the side sheet elsewhere', () => {
    expect(backofficePathOf(`/admin/workspaces/${SHOP}`)).toBe(`/backoffice/shops/${SHOP}`);
    expect(backofficePathOf('/admin/workspaces', `?sheet=${SHOP}`)).toBe(`/backoffice/shops/${SHOP}`);
    expect(backofficePathOf(`/admin/support/${TICKET}`)).toBe(`/backoffice/support/${TICKET}`);
    expect(backofficePathOf('/admin/support', `sheet=${TICKET}`)).toBe(`/backoffice/support/${TICKET}`);
    expect(backofficePathOf('/admin/users', `?sheet=${SHOP}`)).toBe(`/backoffice/shops?tab=accounts&sheet=${SHOP}`);
    expect(backofficePathOf('/admin/moderation', `?sheet=${SHOP}`)).toBe(`/backoffice/moderation?sheet=${SHOP}`);
    expect(backofficePathOf('/admin/moderation', `?tab=appeals&sheet=${SHOP}`)).toBe(`/backoffice/moderation?tab=appeals&sheet=${SHOP}`);
    expect(backofficePathOf('/admin/moderation', '?tab=urgent')).toBe('/backoffice/moderation');
    expect(backofficePathOf('/admin/reports', `?sheet=${SHOP}`)).toBe(`/backoffice/moderation?tab=reported&sheet=${SHOP}`);
    expect(backofficePathOf('/admin/viewers/products', `?workspaceId=${SHOP}`)).toBe(`/backoffice/shops/${SHOP}`);
    expect(backofficePathOf(`/admin/viewers/conversations/${TICKET}`, `?workspaceId=${SHOP}`)).toBe(`/backoffice/shops/${SHOP}`);
  });

  it('the tabs and filters that still exist follow', () => {
    expect(backofficePathOf('/admin/subscriptions', '?tab=invoices')).toBe('/backoffice/payments?tab=invoices');
    expect(backofficePathOf('/admin/subscriptions', '?tab=packs')).toBe('/backoffice/payments?tab=credits');
    expect(backofficePathOf('/admin/subscriptions', '?status=dunning')).toBe('/backoffice/payments?status=dunning');
    expect(backofficePathOf('/admin/workspaces', '?q=bahdja&credits=exhausted')).toBe('/backoffice/shops?q=bahdja');
    expect(backofficePathOf('/admin/account', '?tab=security')).toBe('/backoffice/account?tab=security');
  });

  it('never takes a value that is not an identifier into the address of a record', () => {
    expect(backofficePathOf('/admin/workspaces', '?sheet=../../login')).toBe('/backoffice/shops');
    expect(backofficePathOf('/admin/support/not-an-id')).toBe('/backoffice/support');
  });

  it('leaves every other address alone', () => {
    expect(backofficePathOf('/home')).toBeNull();
    expect(backofficePathOf('/administration')).toBeNull();
    expect(backofficeLink('/orders?status=new')).toBe('/orders?status=new');
    expect(backofficeLink(`/admin/support?sheet=${TICKET}`)).toBe(`/backoffice/support/${TICKET}`);
    expect(backofficeLink('/admin/settings#meta')).toBe('/backoffice/social/meta');
  });
});
