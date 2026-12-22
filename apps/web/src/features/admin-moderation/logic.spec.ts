import { describe, expect, it } from 'vitest';
import { toAssignees } from './api';
import { decisionState, flaggedFields, formatDelay, formatScore, formatWaiting, isRefusal, MOD_SPEC, normaliseField, priceGapPct, queueQuery, refusableFields, refusalSummary, rejectReady, scoreBucketOf, scoreTone, shortMessage, SORT_LABEL, sortOf, sortOptions, tabCount, tabOf, tabQuery, typeOptions } from './logic';
import { ruleKey } from './rules-logic';
import { listApiQuery, parseListState, serializeListState } from '@/lib/list-state';

const stats = { pending: 23, overSla: 6, urgent: 2, appealsPending: 3, autoApproved7d: 412, rejected7d: 31, rejectedTotal: 57, rejectedByReason: [], rejectionRatePct: 4.2, medianDelayMinutes: 38, agentPrompts: 1, suspensionProposed: [] };

describe('ADM-10 tabs', () => {
  it('maps the URL tab, todo being the default', () => {
    expect(tabOf(null)).toBe('todo');
    expect(tabOf('urgent')).toBe('urgent');
    expect(tabOf('nope')).toBe('todo');
  });
  it('gives each tab its API preset', () => {
    expect(tabQuery('todo')).toEqual({ status: ['pending'] });
    expect(tabQuery('urgent')).toMatchObject({ status: ['pending'], priority: 'urgent' });
    // owner request 11/11: agent names too; fix 21/12 (family of MOD-030): the agent items still waiting, which is what the tab counts
    expect(tabQuery('prompts')).toEqual({ status: ['pending'], type: ['agent_prompt', 'agent_name'] });
    expect(tabQuery('rejected')).toMatchObject({ status: ['rejected', 'appeal_rejected'], sort: '-submittedAt' });
  });
  it('point 21/12: the sort is a choice kept in the URL — urgency (default), newest first, oldest first', () => {
    const urlOf = (qs: string) => parseListState(MOD_SPEC, new URLSearchParams(qs));
    const sortParam = (qs: string) => serializeListState(MOD_SPEC, urlOf(qs)).find(([k]) => k === 'sort')?.[1];
    expect(sortOptions('todo')).toEqual(['urgency', '-submittedAt', 'submittedAt']);
    expect(SORT_LABEL).toEqual({ urgency: 'urgency', '-submittedAt': 'newest', submittedAt: 'oldest' });
    // the URL carries the API values; the default leaves it clean, an unknown value falls back on the default
    expect(urlOf('').sort).toBe('urgency');
    expect(sortParam('')).toBeUndefined();
    expect(sortParam('sort=-submittedAt')).toBe('-submittedAt');
    expect(sortParam('sort=submittedAt')).toBe('submittedAt');
    expect(urlOf('sort=name').sort).toBe('urgency');
    // the request of the queue follows the choice
    expect(queueQuery('todo', listApiQuery(urlOf(''))).sort).toBe('urgency');
    expect(queueQuery('todo', listApiQuery(urlOf('sort=-submittedAt'))).sort).toBe('-submittedAt');
    expect(queueQuery('urgent', listApiQuery(urlOf('sort=submittedAt')))).toMatchObject({ status: ['pending'], priority: 'urgent', sort: 'submittedAt' });
    expect(queueQuery('prompts', listApiQuery(urlOf('sort=-submittedAt')))).toMatchObject({ status: ['pending'], type: ['agent_prompt', 'agent_name'], sort: '-submittedAt' });
    expect(queueQuery('todo', listApiQuery(urlOf('sort=-urgency'))).sort).toBe('urgency');
  });
  it('« Rejetés » offers the two dates only: newest first unless « oldest first » is chosen (the tab preset no longer overrides the choice)', () => {
    const urlOf = (qs: string) => parseListState(MOD_SPEC, new URLSearchParams(qs));
    expect(sortOptions('rejected')).toEqual(['-submittedAt', 'submittedAt']);
    expect(sortOf('rejected', 'urgency')).toBe('-submittedAt');
    expect(sortOf('rejected', 'submittedAt')).toBe('submittedAt');
    expect(sortOf('todo', null)).toBe('urgency');
    expect(queueQuery('rejected', listApiQuery(urlOf('tab=rejected'))).sort).toBe('-submittedAt');
    expect(queueQuery('rejected', listApiQuery(urlOf('tab=rejected&sort=-submittedAt'))).sort).toBe('-submittedAt');
    expect(queueQuery('rejected', listApiQuery(urlOf('tab=rejected&sort=submittedAt')))).toMatchObject({ status: ['rejected', 'appeal_rejected'], sort: 'submittedAt' });
  });
  it('retest 12/11: the « Type » filter tells products from agent names; « Agents IA » narrows to the agent types', () => {
    expect(typeOptions('todo')).toEqual(['product', 'product_image', 'category', 'agent_name', 'agent_prompt']);
    expect(typeOptions('prompts')).toEqual(['agent_name', 'agent_prompt']);
    expect(queueQuery('todo', { q: 'robe', type: ['agent_name'] })).toEqual({ q: 'robe', type: ['agent_name'], status: ['pending'] });
    expect(queueQuery('urgent', { type: ['product'] })).toMatchObject({ type: ['product'], status: ['pending'], priority: 'urgent' });
    expect(queueQuery('prompts', { type: ['agent_name'] })).toEqual({ status: ['pending'], type: ['agent_name'] });
    expect(queueQuery('prompts', { type: ['product'] })).toEqual({ status: ['pending'], type: ['agent_prompt', 'agent_name'] });
    expect(queueQuery('prompts', {})).toEqual({ status: ['pending'], type: ['agent_prompt', 'agent_name'] });
  });
  it('reads the tab counts from the KPIs (« Auto-approuvés » = the 7-day KPI, PV 09/11)', () => {
    expect(tabCount('todo', stats)).toBe(23);
    expect(tabCount('appeals', stats)).toBe(3);
    expect(tabCount('sample', stats)).toBe(stats.autoApproved7d);
    expect(tabCount('prompts', stats)).toBe(1);
    expect(tabCount('todo', undefined)).toBeNull();
  });
  it('MOD-030: « Rejetés » counts every refused item it lists, never the 7-day figure of the KPI tile', () => {
    expect(tabCount('rejected', stats)).toBe(57);
    expect(tabCount('rejected', stats)).not.toBe(stats.rejected7d);
    // an API that does not send the figure yet: no number rather than a wrong one
    const { rejectedTotal: _omitted, ...older } = stats;
    expect(tabCount('rejected', older as never)).toBeNull();
  });
});

describe('ADM-10 refused rows (MOD-029)', () => {
  it('tells a refusal from the other statuses', () => {
    expect(['rejected', 'appealed', 'appeal_rejected'].map(isRefusal)).toEqual([true, true, true]);
    expect(['pending', 'approved', 'auto_approved', 'changes_requested'].map(isRefusal)).toEqual([false, false, false, false]);
  });
  it('gives the row the status, the motif and a short form of the message sent to the merchant', () => {
    expect(refusalSummary({ status: 'rejected', decision: 'misleading', merchantMessage: 'Le prix annoncé ne correspond pas au produit.' })).toEqual({ status: 'rejected', decision: 'misleading', message: 'Le prix annoncé ne correspond pas au produit.' });
    expect(refusalSummary({ status: 'appeal_rejected', decision: 'counterfeit', merchantMessage: null })).toEqual({ status: 'appeal_rejected', decision: 'counterfeit', message: null });
    expect(refusalSummary({ status: 'pending', decision: null, merchantMessage: null })).toBeNull();
    expect(refusalSummary({ status: 'approved', decision: null, merchantMessage: 'ok' })).toBeNull();
  });
  it('shortens a long message at a word, on one line', () => {
    expect(shortMessage('  Marque protégée :\n retirez   le logo.  ')).toBe('Marque protégée : retirez le logo.');
    expect(shortMessage('')).toBeNull();
    expect(shortMessage(null)).toBeNull();
    const long = 'Le prix annoncé ne correspond pas au produit montré sur les photos, merci de corriger la fiche avant de la resoumettre à la validation.';
    const short = shortMessage(long)!;
    expect(short.length).toBeLessThanOrEqual(90);
    expect(short.endsWith('…')).toBe(true);
    expect(long.startsWith(short.slice(0, -1))).toBe(true);
    expect(short.slice(0, -1).endsWith(' ')).toBe(false);
    // one long word is cut where the room ends
    expect(shortMessage('x'.repeat(200), 20)).toBe(`${'x'.repeat(19)}…`);
  });
});

describe('ADM-10 formatting', () => {
  it('formats the AI score with the locale decimal mark', () => {
    expect(formatScore(0.31, 'fr')).toBe('0,31');
    expect(formatScore(0.88, 'en')).toBe('0.88');
    expect(formatScore(null, 'fr')).toBe('—');
  });
  it('draws scores under 0.9 red, the others green', () => {
    expect(scoreTone(0.88)).toBe('danger');
    expect(scoreTone(0.9)).toBe('success');
    expect(scoreTone(null)).toBeUndefined();
  });
  it('formats waiting times and median delays', () => {
    expect(formatWaiting(160)).toBe('2 h 40');
    expect(formatWaiting(20)).toBe('0 h 20');
    expect(formatDelay(38)).toBe('38 min');
    expect(formatDelay(65)).toBe('1 h 05');
    expect(formatDelay(null)).toBe('—');
    // journeys 16/11 J13-12: the units of the viewer's language
    expect(formatDelay(32, { min: 'د', h: 'سا' })).toBe('32 د');
    expect(formatWaiting(65, { min: 'د', h: 'سا' })).toBe('1 سا 05');
  });
  it('computes the gap with the market reference', () => {
    expect(priceGapPct(1800, 14000)).toBe(-87);
    expect(priceGapPct(1800, null)).toBeNull();
  });
  it('recognises a score bucket from the URL bounds', () => {
    expect(scoreBucketOf('0', '0.3')).toBe('low');
    expect(scoreBucketOf('0.9', '1')).toBe('auto');
    expect(scoreBucketOf('', '')).toBeNull();
  });
});

describe('ADM-10 decisions', () => {
  const pending = { status: 'pending' as const, actions: [] };
  it('follows the server descriptor when there is one', () => {
    expect(decisionState({ status: 'pending', actions: [{ key: 'approve', enabled: false, reasonCode: 'MODERATION_ITEM_ALREADY_DECIDED' }] as never }, 'approve', true)).toEqual({ enabled: false, reasonCode: 'MODERATION_ITEM_ALREADY_DECIDED' });
    expect(decisionState({ status: 'pending', actions: [{ key: 'request_changes', enabled: true }] as never }, 'request-changes', true)).toEqual({ enabled: true, reasonCode: undefined });
  });
  it('falls back on the role and the status', () => {
    expect(decisionState(pending, 'approve', false)).toEqual({ enabled: false, reasonCode: 'FORBIDDEN' });
    expect(decisionState(pending, 'reject', true)).toEqual({ enabled: true });
    expect(decisionState({ status: 'approved', actions: [] }, 'reject', true)).toEqual({ enabled: false, reasonCode: 'MODERATION_ITEM_ALREADY_DECIDED' });
  });
  it('uses the merchant vocabulary for refused fields', () => {
    expect(normaliseField('title')).toBe('name');
    expect(normaliseField('images.0')).toBe('image:1');
    expect(normaliseField('image:2')).toBe('image:2');
    expect(normaliseField('categoryId')).toBe('category');
    const item = { product: { images: [{ url: 'a', flag: 'LOGO' }, { url: 'b', flag: null }] } as never, aiFlags: [{ code: 'protected_brand', field: 'title', message: 'm' }, { code: 'misleading_price', field: 'price', message: 'm' }] };
    expect(flaggedFields(item)).toEqual(['name', 'price', 'image:1']);
    expect(refusableFields(item)).toEqual(['name', 'description', 'price', 'category', 'image:1', 'image:2']);
    expect(refusableFields({ product: null })).toEqual([]);
  });
  it('pre-ticks no picture for a flag on the images as a whole (single_image)', () => {
    const item = { product: { images: [{ url: 'a', flag: null }, { url: 'b', flag: null }] } as never, aiFlags: [{ code: 'counterfeit_wording', field: 'name', message: 'm' }, { code: 'single_image', field: 'images', message: '1' }] };
    expect(flaggedFields(item)).toEqual(['name']);
  });
  it('needs a reason and a message before a reject', () => {
    expect(rejectReady({ decision: 'counterfeit', message: 'Marque protégée', fields: [] })).toBe(true);
    expect(rejectReady({ decision: null, message: 'x', fields: [] })).toBe(false);
    expect(rejectReady({ decision: 'other', message: '  ', fields: [] })).toBe(false);
  });
});

describe('ADM-10 helpers', () => {
  it('keeps only the members who may decide', () => {
    expect(
      toAssignees([
        { userId: 'u1', firstName: 'Sofiane', lastName: 'B.', platformRole: 'moderator' },
        { id: 'u2', name: 'Lina', role: 'finance' },
        { user: { id: 'u3', firstName: 'Ali', lastName: 'K.' }, platformRole: 'super_admin' },
      ]),
    ).toEqual([
      { id: 'u1', name: 'Sofiane B.', role: 'moderator' },
      { id: 'u3', name: 'Ali K.', role: 'super_admin' },
    ]);
    expect(toAssignees({ members: [] })).toEqual([]);
    expect(toAssignees(null)).toEqual([]);
  });
  it('builds a rule key in the allowed alphabet', () => {
    expect(ruleKey('protected_brand', 'Dior Sauvage')).toBe('protected_brand.dior-sauvage');
    expect(ruleKey('blocked_word', 'arnaque !')).toBe('blocked_word.arnaque');
    expect(ruleKey('blocked_word', 'éàç')).toBe('blocked_word.eac');
  });
});
