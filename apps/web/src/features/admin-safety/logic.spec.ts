import { describe, expect, it } from 'vitest';
import { decisionOffered, decisionOffKey, excerptTime, isOpenReport, periodRange, previousMonth, reportsApiQuery, reportTabCount, reportTabOf, reportTabQuery, systemReportDetails } from './logic';
import { blockedWordOfReport } from './logic';

const stats = { open: 4, over24h: 1, handled30d: 38, merchantBlocks7d: 12, merchantsReported30d: 3, blockedWords: 41, autoFiltered7d: 9, tabs: { todo: 4, customers: 2, merchants: 1, aiContent: 1, done: 38 } };

describe('ADM-11 tabs and query', () => {
  it('maps tabs and their presets', () => {
    expect(reportTabOf(null)).toBe('todo');
    expect(reportTabOf('ai')).toBe('ai');
    expect(reportTabQuery('todo')).toEqual({ status: ['open', 'reviewing'] });
    expect(reportTabQuery('customers')).toEqual({ type: ['customer', 'conversation'] });
    expect(reportTabQuery('done')).toEqual({ status: ['actioned', 'dismissed'] });
    expect(reportTabCount('ai', stats)).toBe(1);
    expect(reportTabCount('todo', undefined)).toBeNull();
  });
  it('turns the period into Algiers days and drops the non-API names', () => {
    const now = new Date('2026-10-13T10:00:00Z');
    expect(periodRange('7d', now)).toEqual({ from: '2026-10-07', to: '2026-10-13' });
    expect(periodRange('24h', now)).toEqual({ from: '2026-10-13', to: '2026-10-13' });
    expect(periodRange('x', now)).toBeNull();
    expect(reportsApiQuery({ q: 'walid', sort: '-createdAt', period: '30d', page: 2, pageSize: 25, severity: ['high'] }, 'merchants', now)).toEqual({
      q: 'walid',
      page: 2,
      pageSize: 25,
      severity: ['high'],
      from: '2026-09-14',
      to: '2026-10-13',
      type: ['merchant'],
    });
  });
});

describe('ADM-11 treatment panel', () => {
  it('offers block / blacklist only for customers and conversations without descriptors', () => {
    expect(decisionOffered({ type: 'conversation', actions: [] }, 'platform_blacklist')).toEqual({ offered: true, enabled: true });
    expect(decisionOffered({ type: 'ai_message', actions: [] }, 'platform_blacklist').offered).toBe(false);
    expect(decisionOffered({ type: 'merchant', actions: [] }, 'reported_to_meta').offered).toBe(true);
    expect(decisionOffered({ type: 'ai_message', actions: [] }, 'dismissed').offered).toBe(true);
  });
  it('follows the server descriptors', () => {
    expect(decisionOffered({ type: 'customer', actions: [{ key: 'platform_blacklist', enabled: false, reasonCode: 'FORBIDDEN' }] as never }, 'platform_blacklist')).toEqual({ offered: true, enabled: false, reasonCode: 'FORBIDDEN' });
  });
  it('21/12 a greyed decision carries the cause the server gives, shown as its own sentence', () => {
    const merchant = {
      type: 'merchant',
      actions: [
        { key: 'block_confirmed', enabled: false, reasonCode: 'VALIDATION_ERROR', reasonParams: { cause: 'report_about_merchant' } },
        { key: 'platform_blacklist', enabled: false, reasonCode: 'VALIDATION_ERROR', reasonParams: { cause: 'report_without_phone' } },
        { key: 'reported_to_meta', enabled: true },
      ],
    } as never;
    const block = decisionOffered(merchant, 'block_confirmed');
    expect(block).toEqual({ offered: true, enabled: false, reasonCode: 'VALIDATION_ERROR', cause: 'report_about_merchant' });
    expect(decisionOffKey(block)).toBe('adminSafety.decisionOff.report_about_merchant');
    expect(decisionOffKey(decisionOffered(merchant, 'platform_blacklist'))).toBe('adminSafety.decisionOff.report_without_phone');
    // an enabled decision, or one greyed for the role alone, has no sentence of its own
    expect(decisionOffKey(decisionOffered(merchant, 'reported_to_meta'))).toBeNull();
    expect(decisionOffKey(decisionOffered({ type: 'customer', actions: [{ key: 'dismissed', enabled: false, reasonCode: 'FORBIDDEN' }] } as never, 'dismissed'))).toBeNull();
  });
  it('knows open reports, excerpt times and the default export month', () => {
    expect(isOpenReport({ status: 'reviewing' })).toBe(true);
    expect(isOpenReport({ status: 'dismissed' })).toBe(false);
    expect(excerptTime('2026-10-13T09:41:00Z')).toBe('10:41');
    expect(previousMonth(new Date('2026-10-13T10:00:00Z'))).toBe('2026-09');
    expect(previousMonth(new Date('2026-01-05T10:00:00Z'))).toBe('2025-12');
  });
});

describe('system reports (04 §13 platform auto-rules): the stored line is said in words', () => {
  it('reads the rule, its count and its window from the line the auto-rule stores', () => {
    expect(systemReportDetails({ reporterKind: 'system', details: 'blocked_by_workspaces:3:7d — blacklist proposed' })).toEqual({ rule: 'blocked_by_workspaces', count: 3, days: 7 });
    expect(systemReportDetails({ reporterKind: 'system', details: 'merchant_reported_by_customers:12:30d — workspace review' })).toEqual({ rule: 'merchant_reported_by_customers', count: 12, days: 30 });
    expect(systemReportDetails({ reporterKind: 'system', details: ' blocked_by_workspaces:5:7d ' })).toEqual({ rule: 'blocked_by_workspaces', count: 5, days: 7 });
  });

  it('leaves everything else as written: a reporter’s own words, another line, no details', () => {
    // a merchant or a customer who types the same characters keeps their text
    expect(systemReportDetails({ reporterKind: 'merchant_user', details: 'blocked_by_workspaces:3:7d — blacklist proposed' })).toBeNull();
    expect(systemReportDetails({ reporterKind: 'end_customer', details: 'Ne livre jamais' })).toBeNull();
    expect(systemReportDetails({ reporterKind: 'system', details: 'unknown_rule:3:7d' })).toBeNull();
    expect(systemReportDetails({ reporterKind: 'system', details: 'blocked_by_workspaces:3:7days' })).toBeNull();
    expect(systemReportDetails({ reporterKind: 'system', details: null })).toBeNull();
  });

  it('reads the word of a report opened for a platform blocked word in an AI reply', () => {
    expect(blockedWordOfReport({ reporterKind: 'system', details: 'blocked_word:arnaque' })).toBe('arnaque');
    expect(blockedWordOfReport({ reporterKind: 'system', details: ' blocked_word: carte bancaire ' })).toBe('carte bancaire');
    // a person who types the same characters keeps their text; an empty word or another line is left as written
    expect(blockedWordOfReport({ reporterKind: 'merchant_user', details: 'blocked_word:arnaque' })).toBeNull();
    expect(blockedWordOfReport({ reporterKind: 'system', details: 'blocked_word:' })).toBeNull();
    expect(blockedWordOfReport({ reporterKind: 'system', details: 'blocked_by_workspaces:3:7d' })).toBeNull();
    expect(blockedWordOfReport({ reporterKind: 'system', details: null })).toBeNull();
  });
});
