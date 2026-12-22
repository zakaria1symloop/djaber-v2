// QA 21/12, point 11: « Bascule levée » while the table still said the bascule was active.
import { describe, expect, it } from 'vitest';
import type { TFunction } from '@/lib/format-message';
import { failoverMenu, failoverToast } from './failover';

const t = Object.assign((key: string, params?: Record<string, unknown>) => `<${key}${params ? ` ${JSON.stringify(params)}` : ''}>`, { has: () => true }) as unknown as TFunction;
const route = (o: Partial<Parameters<typeof failoverMenu>[0]>) => ({ state: 'ok' as const, issue: null, failoverForced: false, primaryIssue: null, fallback: { modelId: 'fb' }, ...o });

describe('failoverMenu — the bascule item of the route menu', () => {
  it('a forced bascule can be lifted, whatever the computed state', () => {
    expect(failoverMenu(route({ state: 'failover', failoverForced: true }))).toEqual({ action: 'clear' });
    // forced onto a fallback that is switched off: nothing is switched, the flag can still be cleared
    expect(failoverMenu(route({ state: 'degraded', issue: 'no_fallback', failoverForced: true }))).toEqual({ action: 'clear' });
  });

  it('an automatic bascule cannot be lifted: the item is greyed with what to do', () => {
    expect(failoverMenu(route({ state: 'failover', issue: 'primary_off', primaryIssue: 'model_off' }))).toEqual({ action: 'clear', disabledKey: 'admin.ai.route.clearAuto.model_off' });
    expect(failoverMenu(route({ state: 'failover', issue: 'primary_off', primaryIssue: 'provider_off' }))).toEqual({ action: 'clear', disabledKey: 'admin.ai.route.clearAuto.provider_off' });
    expect(failoverMenu(route({ state: 'failover', issue: 'primary_off', primaryIssue: 'errors' }))).toEqual({ action: 'clear', disabledKey: 'admin.ai.route.clearAuto.errors' });
  });

  it('no bascule: « Forcer » — greyed when no fallback could take over', () => {
    expect(failoverMenu(route({}))).toEqual({ action: 'force' });
    expect(failoverMenu(route({ fallback: null }))).toEqual({ action: 'force', disabledKey: 'admin.ai.noFallback' });
    expect(failoverMenu(route({ state: 'degraded', issue: 'no_fallback' }))).toEqual({ action: 'force', disabledKey: 'admin.ai.route.issue.no_fallback' });
    expect(failoverMenu(route({ state: 'degraded', issue: 'no_model', primaryIssue: 'model_off' }))).toEqual({ action: 'force', disabledKey: 'admin.ai.route.issue.no_fallback' });
  });
});

describe('failoverToast — says what the route does after the change', () => {
  it('lifted and the primary answers again ⇒ « Bascule levée. »', () => {
    expect(failoverToast(t, false, { state: 'ok', primaryIssue: null })).toBe('<admin.ai.route.failoverOff>');
  });
  it('lifted but the primary still cannot answer ⇒ a warning with the cause, never « Bascule levée. »', () => {
    const r = failoverToast(t, false, { state: 'failover', primaryIssue: 'provider_off' });
    expect(r).toMatchObject({ tone: 'warning' });
    expect((r as { message: string }).message).toContain('admin.ai.route.failoverOffStill');
    expect((r as { message: string }).message).toContain('admin.ai.route.cause.provider_off');
  });
  it('forced and the fallback answers ⇒ « Bascule activée »; forced onto a fallback that cannot answer ⇒ a warning', () => {
    expect(failoverToast(t, true, { state: 'failover', primaryIssue: null })).toBe('<admin.ai.route.failoverOn>');
    expect(failoverToast(t, true, { state: 'degraded', primaryIssue: null })).toEqual({ tone: 'warning', message: '<admin.ai.route.failoverOnIdle>' });
  });
});
