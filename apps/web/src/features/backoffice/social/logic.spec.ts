import { describe, expect, it } from 'vitest';
import { pageState, pct, periodOf, releaseBlocker, seconds, shortExternalId, tabQuery, tokenState } from './logic';

const page = (status: string, o: { shop?: string; agent?: { isActive: boolean; status: string } | null } = {}) =>
  ({ status, workspace: { status: o.shop ?? 'active' }, agent: o.agent === undefined ? null : o.agent ? { id: 'a', name: 'Lina', ...o.agent } : null }) as Parameters<typeof pageState>[0];

describe('bo social — state of a page', () => {
  it('connected, with or without an agent that answers', () => {
    expect(pageState(page('active'))).toBe('connected');
    expect(pageState(page('active', { agent: { isActive: true, status: 'active' } }))).toBe('connected');
    expect(pageState(page('active', { agent: { isActive: false, status: 'paused' } }))).toBe('ai_paused');
    expect(pageState(page('active', { agent: { isActive: true, status: 'draft' } }))).toBe('ai_paused');
  });
  it('the connection states of the page', () => {
    expect(pageState(page('needs_reconnect'))).toBe('reconnect');
    expect(pageState(page('pending_review'))).toBe('pending_meta');
    expect(pageState(page('paused'))).toBe('paused');
    expect(pageState(page('disabled'))).toBe('disabled');
  });
  it('a stopped shop wins over the state of its page; a detached page stays detached', () => {
    expect(pageState(page('active', { shop: 'suspended' }))).toBe('shop_suspended');
    expect(pageState(page('needs_reconnect', { shop: 'deletion_scheduled' }))).toBe('shop_suspended');
    expect(pageState(page('disconnected', { shop: 'suspended' }))).toBe('disconnected');
  });
});

describe('bo social — list', () => {
  it('a tab is a network or the connections to redo', () => {
    expect(tabQuery('all')).toEqual({});
    expect(tabQuery('facebook')).toEqual({ platform: 'facebook' });
    expect(tabQuery('instagram')).toEqual({ platform: 'instagram' });
    expect(tabQuery('reconnect')).toEqual({ status: 'needs_reconnect' });
  });
  it('the period of the figures is 24 h unless the address names another one', () => {
    expect(periodOf(null)).toBe('24h');
    expect(periodOf('7d')).toBe('7d');
    expect(periodOf('1y')).toBe('24h');
  });
  it('a long Meta identifier is shortened, a short one is not', () => {
    expect(shortExternalId('102944471123')).toBe('1029…1123');
    expect(shortExternalId('ext-42')).toBe('ext-42');
  });
  it('a page already detached cannot be released again', () => {
    expect(releaseBlocker({ released: true })).toBe('released');
    expect(releaseBlocker({ released: false })).toBeNull();
  });
});

describe('bo social — record and link with Meta', () => {
  const now = new Date('2026-12-23T10:00:00Z');
  it('state of the Meta token', () => {
    expect(tokenState({ tokenExpiresAt: null, tokenExpired: false }, now)).toBe('none');
    expect(tokenState({ tokenExpiresAt: '2026-12-21T21:12:00Z', tokenExpired: true }, now)).toBe('expired');
    expect(tokenState({ tokenExpiresAt: '2026-12-27T10:00:00Z', tokenExpired: false }, now)).toBe('soon');
    expect(tokenState({ tokenExpiresAt: '2027-02-01T10:00:00Z', tokenExpired: false }, now)).toBe('valid');
  });
  it('shares and delays', () => {
    expect(pct(31, 4137)).toBe(1);
    expect(pct(0, 0)).toBeNull();
    expect(seconds(420)).toBe(0.4);
    expect(seconds(null)).toBeNull();
  });
});
