import { describe, expect, it } from 'vitest';
import type { TFunction } from '@/lib/i18n';
import { blockedReasonKey, blockedReasonsText } from './deletion-logic';

const t = ((key: string) => `«${key}»`) as unknown as TFunction;

describe('account deletion queue — the blocking reason in words (PRL-010, 22/12)', () => {
  it('each stored code has its sentence', () => {
    expect(blockedReasonKey('ACCOUNT_OWNS_WORKSPACE')).toBe('admin.team.del.reason.ACCOUNT_OWNS_WORKSPACE');
    expect(blockedReasonKey('WORKSPACE_HAS_DEBT')).toBe('admin.team.del.reason.WORKSPACE_HAS_DEBT');
  });
  it('an unknown code never reaches the screen as it is stored', () => {
    expect(blockedReasonKey('SOME_NEW_CODE')).toBe('admin.team.del.reason.other');
    expect(blockedReasonsText(t, ['SOME_NEW_CODE'])).not.toContain('SOME_NEW_CODE');
  });
  it('no reason, no text', () => {
    expect(blockedReasonKey(null)).toBeNull();
    expect(blockedReasonsText(t, [null, undefined])).toBe('');
  });
  it('several reasons are joined, each once', () => {
    expect(blockedReasonsText(t, ['ACCOUNT_OWNS_WORKSPACE', 'WORKSPACE_HAS_DEBT', 'ACCOUNT_OWNS_WORKSPACE'])).toBe('«admin.team.del.reason.ACCOUNT_OWNS_WORKSPACE» + «admin.team.del.reason.WORKSPACE_HAS_DEBT»');
  });
});
