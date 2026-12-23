import { describe, expect, it } from 'vitest';
import { AUDIT_ACTOR_ROLES, MemberRoleValues, PlatformRoleValues } from '@djaber/shared';
import { actionKey, actionTone, algiersDay, changedFields, deviceOf, exportRange, exportRangeProblem, journalApiQuery, journalOrigin, roleKey, sessionMinutes, sessionOpen, shownValue, TEAM_ROLES } from './logic';

const line = (type: string, impersonationSessionId: string | null = null, role: string | null = null) => ({ actor: { type, role }, context: { impersonationSessionId } });

describe('bo journal — origin of a line', () => {
  it('a line written during a session is « administrateur dans une boutique », whatever its actor type', () => {
    expect(journalOrigin(line('admin', 'sess-1'))).toBe('in_shop');
    expect(journalOrigin(line('user', 'sess-1'))).toBe('in_shop');
  });
  it('team, shop member, AI, API key, automatic process', () => {
    expect(journalOrigin(line('admin'))).toBe('team');
    expect(journalOrigin(line('user'))).toBe('shop');
    expect(journalOrigin(line('ai'))).toBe('ai');
    expect(journalOrigin(line('api'))).toBe('api');
    expect(journalOrigin(line('api_key'))).toBe('api');
    expect(journalOrigin(line('system'))).toBe('system');
    expect(journalOrigin(line('courier'))).toBe('system');
  });
});

describe('bo journal — action and role', () => {
  it('the sentence of an action is looked up by its slug', () => {
    expect(actionKey('workspace.suspend')).toBe('bo.journal.action.workspace.suspend');
  });
  it('colour family of an action', () => {
    expect(actionTone('workspace.suspend')).toBe('danger');
    expect(actionTone('credits.grant')).toBe('success');
    expect(actionTone('setting.update')).toBe('warning');
    expect(actionTone('agent.create')).toBe('info');
  });
  it('the role is read as a platform role for the team, as a membership role for a shop member', () => {
    const has = (k: string) => ['enum.PlatformRole.support', 'enum.Membership.role.admin', 'enum.Membership.role.owner'].includes(k);
    expect(roleKey(line('admin', null, 'support'), has)).toBe('enum.PlatformRole.support');
    expect(roleKey(line('user', null, 'admin'), has)).toBe('enum.Membership.role.admin');
    // an administrator acting as the owner of a shop
    expect(roleKey(line('admin', 's', 'owner'), has)).toBe('enum.Membership.role.owner');
    expect(roleKey(line('system'), has)).toBeNull();
    expect(roleKey(line('user', null, 'unknown'), has)).toBeNull();
  });
});

describe('bo journal — what changed', () => {
  it('only the fields that differ, the newer snapshot first', () => {
    expect(changedFields({ price: 400, active: false, name: 'Sétif' }, { price: 350, active: true, name: 'Sétif' })).toEqual([
      { key: 'price', before: 400, after: 350 },
      { key: 'active', before: false, after: true },
    ]);
  });
  it('a creation lists what was written, a deletion what was there', () => {
    expect(changedFields(null, { code: 'BO10' })).toEqual([{ key: 'code', before: null, after: 'BO10' }]);
    expect(changedFields({ code: 'BO10' }, null)).toEqual([{ key: 'code', before: 'BO10', after: null }]);
  });
  it('nothing differs: nothing listed (nested values are compared by content)', () => {
    expect(changedFields({ a: { x: 1 }, b: null }, { a: { x: 1 } })).toEqual([]);
    expect(changedFields(null, null)).toEqual([]);
  });
  it('a value as the screen writes it', () => {
    expect(shownValue(null)).toBeNull();
    expect(shownValue('')).toBeNull();
    expect(shownValue(true)).toBe(true);
    expect(shownValue(350)).toBe('350');
    expect(shownValue('Sétif')).toBe('Sétif');
    expect(shownValue({ fr: 'Pro' })).toBe('{"fr":"Pro"}');
  });
});

describe('bo journal — context of a line', () => {
  it('browser and system of a user agent', () => {
    expect(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36')).toEqual({ browser: 'Chrome', os: 'Windows', mobile: false });
    expect(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0')).toEqual({ browser: 'Edge', os: 'Windows', mobile: false });
    expect(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1')).toEqual({ browser: 'Safari', os: 'iOS', mobile: true });
    expect(deviceOf('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36')).toEqual({ browser: 'Chrome', os: 'Android', mobile: true });
    expect(deviceOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0')).toEqual({ browser: 'Firefox', os: 'macOS', mobile: false });
  });
  it('a header that names nothing', () => {
    expect(deviceOf(null)).toBeNull();
    expect(deviceOf('  ')).toBeNull();
    expect(deviceOf('curl/8.4.0')).toBeNull();
  });
  it('length of a session: until it was left, else until now or its end', () => {
    const now = new Date('2026-12-23T10:40:00Z');
    expect(sessionMinutes({ startedAt: '2026-12-23T09:20:00Z', endedAt: '2026-12-23T09:31:00Z', expiresAt: '2026-12-23T09:50:00Z' }, now)).toBe(11);
    expect(sessionMinutes({ startedAt: '2026-12-23T10:30:00Z', endedAt: null, expiresAt: '2026-12-23T11:00:00Z' }, now)).toBe(10);
    expect(sessionMinutes({ startedAt: '2026-12-23T09:00:00Z', endedAt: null, expiresAt: '2026-12-23T09:30:00Z' }, now)).toBe(30);
    expect(sessionMinutes({ startedAt: '2026-12-23T10:39:50Z', endedAt: '2026-12-23T10:39:55Z', expiresAt: '2026-12-23T11:09:50Z' }, now)).toBe(1);
  });
  it('a session is open until it is left or its time is over', () => {
    const now = new Date('2026-12-23T10:40:00Z');
    expect(sessionOpen({ endedAt: null, expiresAt: '2026-12-23T11:00:00Z' }, now)).toBe(true);
    expect(sessionOpen({ endedAt: null, expiresAt: '2026-12-23T10:00:00Z' }, now)).toBe(false);
    expect(sessionOpen({ endedAt: '2026-12-23T10:35:00Z', expiresAt: '2026-12-23T11:00:00Z' }, now)).toBe(false);
  });
});

describe('bo journal — export', () => {
  const now = new Date('2026-12-23T23:30:00Z'); // 24/12 00:30 in Algiers
  it('the day is the Africa/Algiers day', () => {
    expect(algiersDay(now)).toBe('2026-12-24');
  });
  it('opens on the days of the list, else on its rolling period, else on 7 days', () => {
    expect(exportRange({ from: '2026-12-01', to: '2026-12-10' }, now)).toEqual({ from: '2026-12-01', to: '2026-12-10' });
    expect(exportRange({ period: '30d' }, now)).toEqual({ from: '2026-11-24', to: '2026-12-24' });
    expect(exportRange({}, now)).toEqual({ from: '2026-12-17', to: '2026-12-24' });
    expect(exportRange({ from: '2026-12-20' }, now)).toEqual({ from: '2026-12-20', to: '2026-12-24' });
  });
  it('a missing day or an end before the start blocks the export', () => {
    expect(exportRangeProblem('', '2026-12-24')).toBe('missing');
    expect(exportRangeProblem('2026-12-24', '2026-12-01')).toBe('inverted');
    expect(exportRangeProblem('2026-12-01', '2026-12-24')).toBeNull();
  });
});

describe('bo journal — the filters sent to the API', () => {
  it('the switch « Dans une boutique par l\'équipe » is sent as `impersonation=only`, never as `inShop`', () => {
    expect(journalApiQuery({ inShop: true, actorId: 'u1', page: 1 })).toEqual({ impersonation: 'only', actorId: 'u1', page: 1 });
    expect(journalApiQuery({ actorRole: ['owner'], sort: '-at' })).toEqual({ actorRole: ['owner'], sort: '-at' });
  });
  it('every role of the « Rôle » filter is a role of the team or a role in a shop', () => {
    const team = AUDIT_ACTOR_ROLES.filter((r) => TEAM_ROLES.includes(r));
    const shop = AUDIT_ACTOR_ROLES.filter((r) => !TEAM_ROLES.includes(r));
    expect([...team].sort()).toEqual(PlatformRoleValues.filter((r) => r !== 'none').sort());
    expect([...shop].sort()).toEqual([...MemberRoleValues].sort());
  });
});
