import { describe, expect, it } from 'vitest';
import { reportDecisionShown, reportsPageOf, reportStatusTone, REPORTS_ANCHOR } from './reports-logic';

describe('Settings › Sécurité — the shop\'s reports (21/12)', () => {
  it('the notification anchor is the block id', () => {
    expect(REPORTS_ANCHOR).toBe('reports');
  });
  it('words the platform decision only once the report is handled', () => {
    expect(reportDecisionShown({ status: 'actioned', decision: 'platform_blacklist' })).toBe('platform_blacklist');
    expect(reportDecisionShown({ status: 'actioned', decision: 'reported_to_meta' })).toBe('reported_to_meta');
    // still open / being examined: nothing decided for the shop (« plus d'infos » sends it nothing)
    expect(reportDecisionShown({ status: 'open', decision: null })).toBeNull();
    expect(reportDecisionShown({ status: 'reviewing', decision: 'more_info' })).toBeNull();
    // dismissed: the pill says it
    expect(reportDecisionShown({ status: 'dismissed', decision: 'dismissed' })).toBeNull();
    expect(reportDecisionShown({ status: 'actioned', decision: null })).toBeNull();
  });
  it('colours the status, an unknown one stays neutral', () => {
    expect(reportStatusTone('open')).toBe('warning');
    expect(reportStatusTone('reviewing')).toBe('info');
    expect(reportStatusTone('actioned')).toBe('success');
    expect(reportStatusTone('dismissed')).toBe('neutral');
    expect(reportStatusTone('later')).toBe('neutral');
  });
  it('reads the page from the URL', () => {
    expect(reportsPageOf(null)).toBe(1);
    expect(reportsPageOf('3')).toBe(3);
    expect(reportsPageOf('0')).toBe(1);
    expect(reportsPageOf('abc')).toBe(1);
    expect(reportsPageOf('1.5')).toBe(1);
  });
});
