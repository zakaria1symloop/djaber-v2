// « Configuration » of the new back office (15 §5.10): the pure rules of the screen — the address (section, sub-tab), the
// lists read whole and filtered here, the words of the columns, the role chips, the switches of an administrator session.
import { IMPERSONATION_POLICY_DEFAULTS, PLATFORM_PERMISSIONS, type CreditPackAdminDto, type PlanAdminDto, type PlatformPermission, type PlatformTeamDto, type QueueHealthDto } from '@djaber/shared';
import { describe, expect, it } from 'vitest';
import { listQueryString, parseListState, type ListState } from '@/lib/list-state';
import { remindersForm } from './logic';
import {
  OFFERS_LOCAL,
  PACKS_LOCAL,
  QUEUES_LOCAL,
  ROLE_CAPABILITIES,
  TEAM_LOCAL,
  algiersDay,
  dayFilters,
  jobSheetId,
  localList,
  offerState,
  packChannels,
  packState,
  parseJobSheetId,
  queueTotals,
  roleCapabilities,
  sectionOf,
  settingsHref,
  tabOf,
  teamRows,
  visibleSections,
  withImpersonationSwitch,
} from './logic';
import { BO_CONTENTS_LIST, BO_FAILED_JOBS_LIST, BO_OFFERS_LIST, BO_PACKS_LIST, BO_PRICING_LIST, BO_QUEUES_LIST, BO_SETTINGS_READ, BO_SETTINGS_SECTIONS, BO_SETTINGS_TABS, BO_TEAM_LIST } from './specs';

const state = (o: Partial<ListState> = {}): ListState => ({ q: '', filters: {}, sort: 'name', page: 1, pageSize: 25, density: null, tab: null, sheet: null, layout: null, hide: [], ...o });
const all = () => true;

describe('the address of the page', () => {
  it('every section has a read key the role table knows, held by every platform role', () => {
    for (const s of BO_SETTINGS_SECTIONS) expect(PLATFORM_PERMISSIONS[BO_SETTINGS_READ[s]]).toEqual(expect.arrayContaining(['super_admin', 'support', 'moderator', 'finance', 'read']));
  });

  it('a section the role cannot read is left out of the rail; the first readable one is the default', () => {
    expect(visibleSections(all)).toEqual(['offers', 'contents', 'app', 'rules', 'team', 'jobs']);
    const noBilling = (k: PlatformPermission) => k !== 'admin.billing.read' && k !== 'admin.team.read';
    const visible = visibleSections(noBilling);
    expect(visible).toEqual(['contents', 'app', 'rules', 'jobs']);
    expect(sectionOf(null, visible)).toBe('contents');
    expect(sectionOf('offers', visible)).toBe('contents');
    expect(sectionOf('jobs', visible)).toBe('jobs');
    expect(sectionOf('nope', visibleSections(all))).toBe('offers');
    expect(sectionOf('team', [])).toBeNull();
  });

  it('the sub-tab falls back to the first one; a section without sub-tabs has none', () => {
    expect(tabOf('offers', null)).toBe('offers');
    expect(tabOf('offers', 'packs')).toBe('packs');
    expect(tabOf('offers', 'legal')).toBe('offers');
    expect(tabOf('contents', 'legal')).toBe('legal');
    expect(tabOf('jobs', 'queues')).toBe('queues');
    expect(tabOf('rules', 'packs')).toBeNull();
  });

  it('the first section and the first sub-tab carry no parameter; a deep link adds its filter', () => {
    expect(settingsHref('/backoffice/settings', 'offers', null, 'offers')).toBe('/backoffice/settings');
    expect(settingsHref('/backoffice/settings', 'offers', 'offers', 'offers')).toBe('/backoffice/settings');
    expect(settingsHref('/backoffice/settings', 'offers', 'pricing', 'offers')).toBe('/backoffice/settings?tab=pricing');
    expect(settingsHref('/backoffice/settings', 'contents', 'help', 'offers')).toBe('/backoffice/settings?section=contents');
    expect(settingsHref('/backoffice/settings', 'contents', 'legal', 'offers')).toBe('/backoffice/settings?section=contents&tab=legal');
    // a role that does not read « Offres »: « Contenus » is its first section
    expect(settingsHref('/backoffice/settings', 'contents', null, 'contents')).toBe('/backoffice/settings');
    // a sub-tab of another section is dropped
    expect(settingsHref('/backoffice/settings', 'team', 'legal', 'offers')).toBe('/backoffice/settings?section=team');
    expect(settingsHref('/backoffice/settings', 'jobs', 'failed', 'offers', { queue: 'payments' })).toBe('/backoffice/settings?section=jobs&queue=payments');
  });

  it('every list keeps the section and the sub-tab when a filter, a sort or a page is written', () => {
    for (const [section, spec] of [['offers', BO_PACKS_LIST], ['offers', BO_PRICING_LIST], ['contents', BO_CONTENTS_LIST], ['jobs', BO_QUEUES_LIST]] as const) {
      const tab = BO_SETTINGS_TABS[section][1]!;
      const url = new URLSearchParams({ section, tab });
      const next = { ...parseListState(spec, url), page: 2 };
      const qs = new URLSearchParams(listQueryString(spec, next, url.entries()));
      expect(qs.get('section')).toBe(section);
      expect(qs.get('tab')).toBe(tab);
      expect(qs.get('page')).toBe('2');
    }
    // lists of a section without sub-tabs, or of the first sub-tab: the section alone
    for (const spec of [BO_OFFERS_LIST, BO_TEAM_LIST, BO_FAILED_JOBS_LIST]) {
      const url = new URLSearchParams({ section: 'team' });
      expect(new URLSearchParams(listQueryString(spec, { ...parseListState(spec, url), q: 'amel' }, url.entries())).get('section')).toBe('team');
    }
  });
});

describe('localList', () => {
  type Row = { name: string; n: number | null; kind: string };
  const rows: Row[] = [
    { name: 'Pro', n: 3, kind: 'a' },
    { name: 'Essai', n: null, kind: 'b' },
    { name: 'Business', n: 12, kind: 'a' },
    { name: 'Starter', n: 3, kind: 'b' },
  ];
  const cfg = { text: (r: Row) => r.name, filters: { kind: (r: Row, v: string[]) => v.includes(r.kind) }, sorts: { name: (r: Row) => r.name, n: (r: Row) => r.n } };

  it('sorts both ways, values missing last, ties in the order received', () => {
    expect(localList(rows, state({ sort: 'name' }), cfg).rows.map((r) => r.name)).toEqual(['Business', 'Essai', 'Pro', 'Starter']);
    expect(localList(rows, state({ sort: '-n' }), cfg).rows.map((r) => r.name)).toEqual(['Business', 'Pro', 'Starter', 'Essai']);
    expect(localList(rows, state({ sort: 'n' }), cfg).rows.map((r) => r.name)).toEqual(['Pro', 'Starter', 'Business', 'Essai']);
  });

  it('searches without case, filters by the chosen values, counts before the page', () => {
    expect(localList(rows, state({ q: ' PRO ' }), cfg)).toEqual({ rows: [rows[0]], total: 1 });
    expect(localList(rows, state({ filters: { kind: ['b'] } }), cfg).rows.map((r) => r.name)).toEqual(['Essai', 'Starter']);
    expect(localList(rows, state({ filters: { kind: 'a' } }), cfg).total).toBe(2);
    // a filter the list does not know is ignored, never an empty list
    expect(localList(rows, state({ filters: { other: ['x'] } }), cfg).total).toBe(4);
    expect(localList(rows, state({ sort: 'name', page: 2, pageSize: 25 }), cfg)).toEqual({ rows: [], total: 4 });
  });

  it('an unknown sort leaves the order received', () => {
    expect(localList(rows, state({ sort: 'nope' }), cfg).rows).toEqual(rows);
  });
});

describe('offers and packs', () => {
  const plan = (o: Partial<PlanAdminDto>) => ({ name: 'Pro', slug: 'pro', archivedAt: null, isActive: true, isVisible: true, subscribers: 0, priceMonthly: 0, priceYearly: 0, limits: { monthlyCredits: 100, maxPages: 1, maxAgents: 1, maxMembers: 1, maxProducts: 10 }, ...o }) as PlanAdminDto;

  it('the state of an offer: archived wins, then closed to new shops, then hidden from the pricing page', () => {
    expect(offerState({ archivedAt: '2026-12-01T00:00:00.000Z', isActive: true, isVisible: true })).toBe('archived');
    expect(offerState({ archivedAt: null, isActive: false, isVisible: true })).toBe('inactive');
    expect(offerState({ archivedAt: null, isActive: true, isVisible: false })).toBe('hidden');
    expect(offerState({ archivedAt: null, isActive: true, isVisible: true })).toBe('on_sale');
  });

  it('« illimité » sorts above every number; the state filter reads the same state as the pill', () => {
    const plans = [plan({ name: 'A', limits: { monthlyCredits: 500 } as never }), plan({ name: 'B', limits: { monthlyCredits: -1 } as never }), plan({ name: 'C', limits: { monthlyCredits: 2000 } as never, isVisible: false })];
    expect(localList(plans, state({ sort: '-credits' }), OFFERS_LOCAL).rows.map((p) => p.name)).toEqual(['B', 'C', 'A']);
    expect(localList(plans, state({ filters: { state: ['hidden'] } }), OFFERS_LOCAL).rows.map((p) => p.name)).toEqual(['C']);
  });

  it('a pack: its state and where it is sold', () => {
    const pack = (o: Partial<CreditPackAdminDto>) => ({ name: 'Pack', slug: 'pack', isActive: true, visibleWeb: true, visibleMobile: true, googleProductId: 'g.1', appleProductId: null, sales30d: 0, credits: 100, priceWebDzd: 1000, pricePerCreditDzd: 10, ...o }) as CreditPackAdminDto;
    expect(packState(pack({}))).toBe('active');
    expect(packState(pack({ visibleMobile: false }))).toBe('hiddenMobile');
    expect(packState(pack({ isActive: false, visibleMobile: false }))).toBe('inactive');
    expect(packChannels(pack({}))).toEqual(['web', 'google']);
    // a store id without « visible sur mobile » is not a place of sale
    expect(packChannels(pack({ visibleMobile: false, appleProductId: 'a.1' }))).toEqual(['web']);
    expect(packChannels(pack({ visibleWeb: false, appleProductId: 'a.1' }))).toEqual(['google', 'apple']);
    const packs = [pack({ name: 'S' }), pack({ name: 'W', visibleMobile: false })];
    expect(localList(packs, state({ filters: { channel: ['google'] } }), PACKS_LOCAL).rows.map((p) => p.name)).toEqual(['S']);
    expect(localList(packs, state({ q: 'g.1' }), PACKS_LOCAL).total).toBe(2);
  });
});

describe('team', () => {
  const team: PlatformTeamDto = {
    members: [
      { userId: 'u1', firstName: 'Amel', lastName: 'B.', email: 'amel@djaber.ai', platformRole: 'super_admin', totpEnabled: true, accessBlocked: false, lastAction: null, lastLoginAt: '2026-12-22T09:00:00.000Z', actions: [] },
      { userId: 'u2', firstName: 'Samir', lastName: 'K.', email: 'samir@djaber.ai', platformRole: 'support', totpEnabled: false, accessBlocked: true, lastAction: null, lastLoginAt: null, actions: [] },
    ],
    invitations: [
      { id: 'i1', email: 'nour@djaber.ai', platformRole: 'finance', invitedBy: null, expiresAt: '2026-12-30T00:00:00.000Z', createdAt: '2026-12-22T00:00:00.000Z', acceptedAt: null },
      { id: 'i2', email: 'old@djaber.ai', platformRole: 'read', invitedBy: null, expiresAt: '2026-12-30T00:00:00.000Z', createdAt: '2026-12-01T00:00:00.000Z', acceptedAt: '2026-12-02T00:00:00.000Z' },
    ],
  };

  it('members and the invitations still waiting make ONE list; an accepted invitation is a member already', () => {
    const rows = teamRows(team, new Map([['u1', 14]]));
    expect(rows.map((r) => [r.id, r.state, r.actions])).toEqual([
      ['m:u1', 'active', 14],
      ['m:u2', 'blocked', 0],
      ['i:i1', 'invited', null],
    ]);
    // the activity not read yet: unknown, never a zero
    expect(teamRows(team, null).map((r) => r.actions)).toEqual([null, null, null]);
  });

  it('filters by role, double authentication and state; sorts with the unknown values last', () => {
    const rows = teamRows(team, new Map([['u1', 14]]));
    expect(localList(rows, state({ filters: { twoFa: 'off' } }), TEAM_LOCAL).rows.map((r) => r.id)).toEqual(['m:u2']);
    expect(localList(rows, state({ filters: { state: ['invited', 'blocked'] } }), TEAM_LOCAL).total).toBe(2);
    expect(localList(rows, state({ filters: { role: ['finance'] } }), TEAM_LOCAL).rows.map((r) => r.id)).toEqual(['i:i1']);
    expect(localList(rows, state({ q: 'NOUR' }), TEAM_LOCAL).rows.map((r) => r.id)).toEqual(['i:i1']);
    expect(localList(rows, state({ sort: 'person' }), TEAM_LOCAL).rows.map((r) => r.id)).toEqual(['m:u1', 'i:i1', 'm:u2']);
    expect(localList(rows, state({ sort: '-lastLogin' }), TEAM_LOCAL).rows.map((r) => r.id)).toEqual(['m:u1', 'm:u2', 'i:i1']);
    expect(localList(rows, state({ sort: '-role' }), TEAM_LOCAL).rows.map((r) => r.id)).toEqual(['m:u1', 'i:i1', 'm:u2']);
  });

  it('the chips of a role come from the permission table of the API', () => {
    for (const c of ROLE_CAPABILITIES) expect(PLATFORM_PERMISSIONS[c.permission]).toBeDefined();
    expect(roleCapabilities('read')).toEqual(['view']);
    expect(roleCapabilities('super_admin')).toEqual(ROLE_CAPABILITIES.map((c) => c.key));
    expect(roleCapabilities('support')).toEqual(expect.arrayContaining(['view', 'enter', 'support']));
    expect(roleCapabilities('support')).not.toContain('team');
    expect(roleCapabilities('finance')).toContain('payments');
    expect(roleCapabilities('moderator')).toContain('moderation');
    expect(roleCapabilities('none')).toEqual([]);
  });
});

describe('team — the administrator who invited', () => {
  it('« Invité par » keeps the invitations that administrator sent; a member\'s account does not say who invited it', () => {
    const who = { id: 'a1', firstName: 'Amel', lastName: 'B.', email: 'amel@djaber.ai', avatarUrl: null };
    const team: PlatformTeamDto = {
      members: [{ userId: 'u1', firstName: 'Amel', lastName: 'B.', email: 'amel@djaber.ai', avatarUrl: 'https://cdn.test/a.png', platformRole: 'super_admin', totpEnabled: true, accessBlocked: false, lastAction: null, lastLoginAt: null, actions: [] }],
      invitations: [
        { id: 'i1', email: 'nour@djaber.ai', platformRole: 'finance', invitedBy: who, expiresAt: '2026-12-30T00:00:00.000Z', createdAt: '2026-12-22T00:00:00.000Z', acceptedAt: null },
        { id: 'i2', email: 'sami@djaber.ai', platformRole: 'read', invitedBy: { ...who, id: 'a2' }, expiresAt: '2026-12-30T00:00:00.000Z', createdAt: '2026-12-22T00:00:00.000Z', acceptedAt: null },
        { id: 'i3', email: 'lina@djaber.ai', platformRole: 'read', invitedBy: null, expiresAt: '2026-12-30T00:00:00.000Z', createdAt: '2026-12-22T00:00:00.000Z', acceptedAt: null },
      ],
    };
    const rows = teamRows(team, null);
    expect(localList(rows, state({ sort: 'person', filters: { invitedById: 'a1' } }), TEAM_LOCAL).rows.map((r) => r.id)).toEqual(['i:i1']);
    expect(localList(rows, state({ sort: 'person', filters: { invitedById: 'nobody' } }), TEAM_LOCAL).total).toBe(0);
    // the photo of a member travels with the row
    expect(rows[0]!.member?.avatarUrl).toBe('https://cdn.test/a.png');
    expect(BO_TEAM_LIST.filters).toHaveProperty('invitedById', 'text');
  });
});

describe('administrator inside a shop', () => {
  it('moving one switch keeps the other three', () => {
    const next = withImpersonationSwitch({ ...IMPERSONATION_POLICY_DEFAULTS, members: true }, 'secrets', true);
    expect(next).toEqual({ messageCustomers: false, secrets: true, members: true, exportCustomers: false });
    expect(withImpersonationSwitch(next, 'members', false)).toEqual({ messageCustomers: false, secrets: true, members: false, exportCustomers: false });
  });
});

describe('failed jobs and queues', () => {
  it('the sheet id carries the queue and the job id', () => {
    expect(jobSheetId({ queue: 'payments', id: 'charge_42' })).toBe('payments:charge_42');
    expect(parseJobSheetId('payments:charge_42')).toEqual({ queue: 'payments', id: 'charge_42' });
    expect(parseJobSheetId('meta-inbound:a:b')).toEqual({ queue: 'meta-inbound', id: 'a:b' });
    for (const bad of [null, '', 'payments', ':42', 'payments:']) expect(parseJobSheetId(bad)).toBeNull();
  });

  it('the figures above the queues, and the queues that need a look first', () => {
    const q = (o: Partial<QueueHealthDto>) => ({ name: 'q', waiting: 0, active: 0, failed: 0, delayed: 0, completedLastHour: 0, p95Ms: 0, state: 'ok', note: null, pausable: true, ...o }) as QueueHealthDto;
    const queues = [q({ name: 'payments', waiting: 4, delayed: 1, failed: 2, state: 'warning' }), q({ name: 'media', active: 3, state: 'paused' }), q({ name: 'outbox', failed: 9, state: 'incident' }), q({ name: 'jobs' })];
    expect(queueTotals(queues)).toEqual({ waiting: 5, active: 3, failed: 11, paused: 1, unhealthy: 2 });
    expect(queueTotals([])).toEqual({ waiting: 0, active: 0, failed: 0, paused: 0, unhealthy: 0 });
    expect(localList(queues, state({ sort: '-failed' }), QUEUES_LOCAL).rows.map((x) => x.name)).toEqual(['outbox', 'payments', 'media', 'jobs']);
    expect(localList(queues, state({ sort: 'state' }), QUEUES_LOCAL).rows.map((x) => x.name)).toEqual(['outbox', 'payments', 'media', 'jobs']);
    expect(localList(queues, state({ filters: { state: ['paused'] } }), QUEUES_LOCAL).rows.map((x) => x.name)).toEqual(['media']);
  });

  it('a day is read in Africa/Algiers: 23:30 UTC is already the next day', () => {
    expect(algiersDay('2026-12-22T23:30:00.000Z')).toBe('2026-12-23');
    expect(algiersDay('2026-12-22T22:59:59.000Z')).toBe('2026-12-22');
    const f = dayFilters<{ at: string | null }>((r) => r.at);
    expect(f.from({ at: '2026-12-22T23:30:00.000Z' }, ['2026-12-23'])).toBe(true);
    expect(f.to({ at: '2026-12-22T23:30:00.000Z' }, ['2026-12-22'])).toBe(false);
    // a row without the date is never inside a period
    expect(f.from({ at: null }, ['2000-01-01'])).toBe(false);
    expect(f.to({ at: null }, ['2999-01-01'])).toBe(false);
  });

  it('queues: « Dernier échec » between two days, « Dernière réussite » sortable with the unknown last', () => {
    const q = (o: Partial<QueueHealthDto>) => ({ name: 'q', waiting: 0, active: 0, failed: 0, delayed: 0, completedLastHour: 0, p95Ms: 0, state: 'ok', note: null, pausable: true, lastCompletedAt: null, lastFailedAt: null, ...o }) as QueueHealthDto;
    const queues = [
      q({ name: 'payments', lastFailedAt: '2026-12-21T10:00:00.000Z', lastCompletedAt: '2026-12-23T08:00:00.000Z' }),
      q({ name: 'courier', lastFailedAt: '2026-12-22T23:30:00.000Z', lastCompletedAt: '2026-12-23T09:00:00.000Z' }),
      q({ name: 'media' }),
    ];
    const names = (s: Partial<ListState>) => localList(queues, state(s), QUEUES_LOCAL).rows.map((x) => x.name);
    expect(names({ filters: { from: '2026-12-23', to: '2026-12-23' } })).toEqual(['courier']);
    expect(names({ filters: { to: '2026-12-21' } })).toEqual(['payments']);
    expect(names({ filters: { from: '2026-12-21' } })).toEqual(['courier', 'payments']);
    // a queue that kept no failure is in no period
    expect(names({ filters: { from: '2000-01-01' } })).not.toContain('media');
    expect(names({ sort: '-lastSuccess' })).toEqual(['courier', 'payments', 'media']);
    expect(names({ sort: 'lastSuccess' })).toEqual(['payments', 'courier', 'media']);
    expect(BO_QUEUES_LIST.sorts).toContain('lastSuccess');
    expect(BO_QUEUES_LIST.filters).toMatchObject({ from: 'date', to: 'date' });
  });
});

describe('Règles & limites — « Relances des clients silencieux » (PV-01 D4, 24/12/2026)', () => {
  const current = { creditsPerReminder: 1, planOnly: false };
  it('reads a whole number of credits from 0 to 50', () => {
    expect(remindersForm({ credits: '3', planOnly: false }, current)).toEqual({ value: { creditsPerReminder: 3, planOnly: false }, blocked: null });
    expect(remindersForm({ credits: ' 0 ', planOnly: true }, current)).toEqual({ value: { creditsPerReminder: 0, planOnly: true }, blocked: null });
    expect(remindersForm({ credits: '50', planOnly: false }, current).blocked).toBeNull();
  });
  it('refuses nothing, a decimal, a negative, letters, or more than the limit', () => {
    for (const credits of ['', '1,5', '1.5', '-1', 'abc', '51', '1000']) expect(remindersForm({ credits, planOnly: false }, current)).toEqual({ value: null, blocked: 'invalid' });
  });
  it('the values in force are no change', () => {
    expect(remindersForm({ credits: '1', planOnly: false }, current).blocked).toBe('unchanged');
    expect(remindersForm({ credits: '1', planOnly: true }, current).blocked).toBeNull();
  });
});
