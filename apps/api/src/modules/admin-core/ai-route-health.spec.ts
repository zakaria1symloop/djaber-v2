// full-test 15/11 ADMIN-01 retest (journeys 16/11 J13): state of an AI route from its models and their providers.
import { primaryIssueOf, routeHealth } from './ai-route-health';

const m = (isActive = true, providerActive = true) => ({ isActive, provider: { isActive: providerActive, displayName: 'P' } });

describe('routeHealth', () => {
  it('ok when the primary answers and the fallback (if any) too', () => {
    expect(routeHealth({ failoverActive: false, primaryModel: m(), fallbackModel: m() })).toEqual({ state: 'ok', issue: null });
    expect(routeHealth({ failoverActive: false, primaryModel: m(), fallbackModel: null })).toEqual({ state: 'ok', issue: null });
  });
  it('forced bascule ⇒ failover', () => {
    expect(routeHealth({ failoverActive: true, primaryModel: m(), fallbackModel: m() }).state).toBe('failover');
  });
  it('primary model or provider off, fallback on ⇒ failover / primary_off', () => {
    expect(routeHealth({ failoverActive: false, primaryModel: m(true, false), fallbackModel: m() })).toEqual({ state: 'failover', issue: 'primary_off' });
    expect(routeHealth({ failoverActive: false, primaryModel: m(), fallbackModel: m() }, true)).toEqual({ state: 'failover', issue: 'primary_off' });
  });
  it('nothing answers ⇒ degraded / no_model (voice route with Groq and OpenAI off)', () => {
    expect(routeHealth({ failoverActive: false, primaryModel: m(true, false), fallbackModel: m(true, false) })).toEqual({ state: 'degraded', issue: 'no_model' });
    expect(routeHealth({ failoverActive: false, primaryModel: m(false), fallbackModel: null })).toEqual({ state: 'degraded', issue: 'no_model' });
  });
  it('primary fine but its fallback off ⇒ degraded / no_fallback (the text route read « OK »)', () => {
    expect(routeHealth({ failoverActive: false, primaryModel: m(), fallbackModel: m(true, false) })).toEqual({ state: 'degraded', issue: 'no_fallback' });
  });
  // QA 21/12 (point 11): the runtime drops a fallback that cannot answer, so a forced bascule onto it changes nothing —
  // the table must not read « BASCULE » while the primary answers
  it('forced bascule whose fallback cannot answer ⇒ judged like an unforced route (the primary answers, or nothing does)', () => {
    expect(routeHealth({ failoverActive: true, primaryModel: m(), fallbackModel: m(false) })).toEqual({ state: 'degraded', issue: 'no_fallback' });
    expect(routeHealth({ failoverActive: true, primaryModel: m(), fallbackModel: m(true, false) })).toEqual({ state: 'degraded', issue: 'no_fallback' });
    expect(routeHealth({ failoverActive: true, primaryModel: m(false), fallbackModel: m(false) })).toEqual({ state: 'degraded', issue: 'no_model' });
    expect(routeHealth({ failoverActive: true, primaryModel: m(), fallbackModel: null })).toEqual({ state: 'ok', issue: null });
  });
  it('forced bascule with a usable fallback stays `failover`, whatever the primary does', () => {
    expect(routeHealth({ failoverActive: true, primaryModel: m(false), fallbackModel: m() })).toEqual({ state: 'failover', issue: null });
    expect(routeHealth({ failoverActive: true, primaryModel: m(), fallbackModel: m() }, true)).toEqual({ state: 'failover', issue: null });
  });
});

// QA 21/12 (point 11): « Lever la bascule » did nothing on an automatic bascule — the admin is told what holds the primary back
describe('primaryIssueOf', () => {
  it('null when the primary can answer', () => {
    expect(primaryIssueOf(m())).toBeNull();
    expect(primaryIssueOf(m(), false)).toBeNull();
  });
  it('model off, provider off, breaker open — in that order', () => {
    expect(primaryIssueOf(m(false))).toBe('model_off');
    expect(primaryIssueOf(m(false, false), true)).toBe('model_off');
    expect(primaryIssueOf(m(true, false))).toBe('provider_off');
    expect(primaryIssueOf(m(true, false), true)).toBe('provider_off');
    expect(primaryIssueOf(m(), true)).toBe('errors');
    expect(primaryIssueOf(null)).toBe('model_off');
  });
});

// journey J13r-9: every overview alert names its link — a new alert code without `admin.overview.alerts.link.<code>` showed
// the raw key (`i18n:check` cannot see the dynamic key)
describe('overview alert links', () => {
  it('every alert code of overview.service has a link label in fr / ar / en', () => {
    const { readFileSync } = require('node:fs') as typeof import('node:fs');
    const { getMessages } = require('@djaber/shared') as typeof import('@djaber/shared');
    const src = readFileSync(require.resolve('./overview.service.ts'), 'utf8');
    const codes = [...new Set([...src.matchAll(/out\.push\(\{ code: '([a-z_]+)'/g)].map((m) => m[1]!))];
    expect(codes.length).toBeGreaterThan(5);
    for (const l of ['fr', 'ar', 'en'] as const) for (const c of codes) expect([l, c, getMessages(l)[`admin.overview.alerts.link.${c}`]]).toEqual([l, c, expect.any(String)]);
  });
});
