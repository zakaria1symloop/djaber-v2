import { describe, expect, it } from 'vitest';
import type { QueueHealthDto } from '@djaber/shared';
import { aiPolicyOf, withAiAutoDecide, withAiReview, backlogQueue, badAppVersions, cannedQuery, compareVersions, durationParams, durationParts, flagOn, flagTarget, insertCanned, isForceUpdate, minAboveUnpublished, p95, queueState, replayDone, replayIsCapped, settingRefusal, ticketSla, ticketTabQuery } from './logic';

const queue = (o: Partial<QueueHealthDto>): QueueHealthDto => ({ name: 'q', waiting: 0, active: 0, failed: 0, delayed: 0, completedLastHour: 10, p95Ms: 400, state: 'ok', note: null, pausable: true, ...o });

describe('durations (SLA pills "DÉPASSÉ DE 20 MIN", "3 H 25 RESTANTES")', () => {
  it('minutes under one hour, whole hours, hours + zero-padded minutes', () => {
    expect(durationParts(20)).toEqual({ kind: 'min', m: 20 });
    expect(durationParts(-120)).toEqual({ kind: 'h', h: 2 });
    expect(durationParts(205)).toEqual({ kind: 'hm', h: 3, m: 25 });
    expect(durationParams(durationParts(65))).toEqual({ h: 1, m: '05' });
  });
});

describe('ticket tabs and SLA (HELP-05, AT-HELP-04)', () => {
  it('maps every tab to the API query', () => {
    expect(ticketTabQuery('open')).toEqual({ status: 'open' });
    expect(ticketTabQuery('mine')).toEqual({ assigneeId: 'me', status: 'open,pending_customer' });
    expect(ticketTabQuery('pending')).toEqual({ status: 'pending_customer' });
    expect(ticketTabQuery('resolved')).toEqual({ status: 'resolved,closed' });
    expect(ticketTabQuery('all')).toEqual({});
  });
  it('breached / remaining / waiting / done', () => {
    expect(ticketSla({ status: 'open', slaBreached: true, slaRemainingMin: -20 })).toEqual({ kind: 'breached', minutes: 20 });
    expect(ticketSla({ status: 'open', slaBreached: false, slaRemainingMin: 205 })).toEqual({ kind: 'remaining', minutes: 205 });
    expect(ticketSla({ status: 'pending_customer', slaBreached: true, slaRemainingMin: -5 }).kind).toBe('waiting');
    expect(ticketSla({ status: 'resolved', slaBreached: false, slaRemainingMin: 0 }).kind).toBe('done');
  });
});

describe('canned replies in the composer', () => {
  it('finds the "/partial" before the caret', () => {
    expect(cannedQuery('Bonjour /she')).toBe('/she');
    expect(cannedQuery('/meta')).toBe('/meta');
    expect(cannedQuery('a/b')).toBeNull();
    expect(cannedQuery('Bonjour')).toBeNull();
  });
  it('replaces the partial key by the body and keeps the rest', () => {
    expect(insertCanned('Bonjour /she', 12, 'Reconnectez Google.')).toBe('Bonjour Reconnectez Google.');
    expect(insertCanned('/me fin', 3, 'X')).toBe('X fin');
  });
});

describe('queues (OPS-01)', () => {
  it('state pill and p95 cell', () => {
    expect(queueState(queue({ state: 'paused' }))).toBe('paused');
    expect(queueState(queue({ state: 'warning' }))).toBe('warning');
    expect(p95(queue({ p95Ms: 400 }))).toEqual({ kind: 's', value: 0.4 });
    expect(p95(queue({ p95Ms: 48_000 }))).toEqual({ kind: 's', value: 48 });
    expect(p95(queue({ p95Ms: 840_000 }))).toEqual({ kind: 'min', value: 14 });
    expect(p95(queue({ p95Ms: 0, completedLastHour: 0 }))).toEqual({ kind: 'none' });
  });
  it('backlog KPI = the non-OK queue with the largest backlog', () => {
    const q = [queue({ name: 'ai-reply', waiting: 41 }), queue({ name: 'sheets-sync', waiting: 1240, state: 'incident' }), queue({ name: 'order-courier-sync', waiting: 3, state: 'warning' })];
    expect(backlogQueue(q)?.name).toBe('sheets-sync');
    expect(backlogQueue([queue({ name: 'a', waiting: 2 }), queue({ name: 'b', waiting: 5 })])?.name).toBe('b');
    expect(backlogQueue([])).toBeNull();
  });
});

describe('« Rejouer les N » (ADM-14, 21/12)', () => {
  it('the toast says how many jobs were really put back', () => {
    expect(replayDone({ queue: 'payments', replayed: 37, remaining: 0, max: 1000, jobIds: [] })).toEqual({ key: 'adminHealth.queue.done.replay-failed.count', params: { count: 37, remaining: 0, max: 1000 } });
    expect(replayDone({ replayed: 0, remaining: 0, max: 1000 })?.key).toBe('adminHealth.queue.done.replay-failed.count');
  });
  it('2 500 failed jobs: 1 000 replayed, the toast says 1 500 remain', () => {
    expect(replayDone({ replayed: 1000, remaining: 1500, max: 1000 })).toEqual({ key: 'adminHealth.queue.done.replay-failed.capped', params: { count: 1000, remaining: 1500, max: 1000 } });
    expect(replayIsCapped(2500)).toBe(true);
    expect(replayIsCapped(1000)).toBe(false);
  });
  it('failed jobs left under the maximum (failed again meanwhile) are not blamed on the maximum', () => {
    expect(replayDone({ replayed: 12, remaining: 3, max: 1000 })?.key).toBe('adminHealth.queue.done.replay-failed.count');
  });
  it('an answer without the count keeps the plain sentence', () => {
    expect(replayDone({ queue: 'payments' })).toBeNull();
    expect(replayDone(null)).toBeNull();
    // the maximum of the shared constant when the answer does not give it
    expect(replayDone({ replayed: 1000, remaining: 4 })?.key).toBe('adminHealth.queue.done.replay-failed.capped');
  });
});

describe('« Enregistrer » of the platform settings: where a refusal is written (ADM-13, 21/12)', () => {
  it('a motive too short or too long goes under the « Motif » field', () => {
    expect(settingRefusal('ADMIN_REASON_REQUIRED', { reason: 'validation.length' })).toEqual({ reason: 'short', fields: {} });
    expect(settingRefusal('VALIDATION_ERROR', { reason: 'validation.length' })).toEqual({ reason: 'long', fields: {} });
  });
  it('a refused legal contact is named by its own field', () => {
    expect(settingRefusal('VALIDATION_ERROR', { 'value.accountDeletionUrl': 'validation.url', 'value.dpoEmail': 'validation.email' })).toEqual({ fields: { accountDeletionUrl: 'validation.url', dpoEmail: 'validation.email' } });
  });
  it('any other refusal names nothing (the sentence stays under the panel)', () => {
    expect(settingRefusal('FORBIDDEN', undefined)).toEqual({ fields: {} });
    expect(settingRefusal(null, {})).toEqual({ fields: {} });
  });
});

describe('app versions & flags (PFS-01/02, AT-PFS-02)', () => {
  it('compares versions numerically', () => {
    expect(compareVersions('2.10.0', '2.9.9')).toBe(1);
    expect(compareVersions('2.1', '2.1.0')).toBe(0);
    expect(compareVersions('2.0.9', '2.1.0')).toBe(-1);
  });
  it('raising minVersion is a force update; above an unpublished store version is blocked', () => {
    expect(isForceUpdate({ minVersion: '2.1.0' }, '2.2.0')).toBe(true);
    expect(isForceUpdate({ minVersion: '2.1.0' }, '2.1.0')).toBe(false);
    expect(isForceUpdate({ minVersion: '2.1.0' }, '2.x')).toBe(false);
    // 22/12: a version is « x.y.z » — a two-number one is not a version, so it never opens the force-update block
    expect(isForceUpdate({ minVersion: '2.1.0' }, '2.2')).toBe(false);
    expect(minAboveUnpublished({ storeStatus: 'in_review', latestVersion: '2.3.1' }, '2.4.0')).toBe(true);
    expect(minAboveUnpublished({ storeStatus: 'published', latestVersion: '2.3.1' }, '2.4.0')).toBe(false);
  });
  it('the version fields that are not written « x.y.z » are named before « Enregistrer » (22/12)', () => {
    const v = { minVersion: '2.1.0', recommendedVersion: '2.3.0', latestVersion: '2.3.1' };
    expect(badAppVersions(v)).toEqual([]);
    expect(badAppVersions({ ...v, minVersion: ' 2.1.0 ' })).toEqual([]);
    expect(badAppVersions({ ...v, latestVersion: 'abc' })).toEqual(['latestVersion']);
    expect(badAppVersions({ minVersion: '1.2', recommendedVersion: '1.2.3.4', latestVersion: '' })).toEqual(['minVersion', 'recommendedVersion', 'latestVersion']);
    expect(badAppVersions({ ...v, recommendedVersion: 'v2.3.0' })).toEqual(['recommendedVersion']);
  });
  it('flag target and switches', () => {
    expect(flagTarget({ webPct: 20, mobilePct: 0, targeting: { planSlugs: ['pro'] } })).toEqual({ pct: 20, plans: ['pro'], workspaces: 0, abTest: false });
    expect(flagTarget({ webPct: 0, mobilePct: 0, targeting: { workspaceIds: ['a', 'b', 'c'] } }).workspaces).toBe(3);
    expect(flagOn({ isActive: true }, 50)).toBe(true);
    expect(flagOn({ isActive: false }, 100)).toBe(false);
    expect(flagOn({ isActive: true }, 0)).toBe(false);
  });
});

describe('ADM-13 « Validation des produits »: the two AI switches (D16)', () => {
  it('reads the setting as the API does: reading on by default, deciding alone off by default and never without the reading', () => {
    expect(aiPolicyOf(null)).toEqual({ aiReview: true, aiAutoDecide: false });
    expect(aiPolicyOf({ manualReviewAll: false })).toEqual({ aiReview: true, aiAutoDecide: false });
    expect(aiPolicyOf({ manualReviewAll: true, aiReview: true, aiAutoDecide: true })).toEqual({ aiReview: true, aiAutoDecide: true });
    expect(aiPolicyOf({ manualReviewAll: true, aiReview: false, aiAutoDecide: true })).toEqual({ aiReview: false, aiAutoDecide: false });
  });
  it('turning the reading off turns « décider seule » off; « décider seule » cannot be turned on without the reading', () => {
    expect(withAiReview({ aiReview: true, aiAutoDecide: true }, false)).toEqual({ aiReview: false, aiAutoDecide: false });
    expect(withAiReview({ aiReview: false, aiAutoDecide: false }, true)).toEqual({ aiReview: true, aiAutoDecide: false });
    expect(withAiReview({ aiReview: true, aiAutoDecide: true }, true)).toEqual({ aiReview: true, aiAutoDecide: true });
    expect(withAiAutoDecide({ aiReview: true, aiAutoDecide: false }, true)).toEqual({ aiReview: true, aiAutoDecide: true });
    expect(withAiAutoDecide({ aiReview: false, aiAutoDecide: false }, true)).toEqual({ aiReview: false, aiAutoDecide: false });
    expect(withAiAutoDecide({ aiReview: true, aiAutoDecide: true }, false)).toEqual({ aiReview: true, aiAutoDecide: false });
  });
});
