// Health of one AI route for the admin (12 §26 AI providers « ÉTAT », ADM-01 alerts) — full-test 15/11 ADMIN-01, retested
// 16/11 (J13): a model answers only when it AND its provider are switched on (the runtime router skips the others,
// routing.service.ts ⇒ AGENT_MODEL_UNAVAILABLE when nothing is left).
type M = { isActive: boolean; provider: { isActive: boolean; displayName: string } } | null | undefined;

export type RouteIssue = 'no_model' | 'primary_off' | 'no_fallback' | null;
/**
 * QA 21/12 (point 11): why the primary model cannot answer right now, whatever the forced flag says — the model is
 * switched off, its provider is switched off, or its circuit breaker is open (too many errors; retried after 5 min).
 * This is what makes a bascule « automatic »: nothing the admin can lift, only something to switch back on or wait for.
 */
export type PrimaryIssue = 'model_off' | 'provider_off' | 'errors' | null;

export const modelUsable = (m: M): boolean => !!m && m.isActive && m.provider.isActive;

export const primaryIssueOf = (primary: M, breakerOpen = false): PrimaryIssue => (!primary || !primary.isActive ? 'model_off' : !primary.provider.isActive ? 'provider_off' : breakerOpen ? 'errors' : null);

/**
 * - forced bascule (`failoverActive`) with a fallback that can answer ⇒ `failover`; a forced bascule whose fallback is off
 *   changes nothing at run time (routing.service `route()` drops an unusable fallback: the primary answers) — the route
 *   is then judged like any other (QA 21/12: the table read « BASCULE ACTIVE » while the primary was answering);
 * - primary unusable (off, or its breaker open) ⇒ `failover` when the fallback answers, else `degraded` / `no_model`;
 * - primary fine but the configured fallback is off ⇒ `degraded` / `no_fallback` (no safety net — the text route read « OK »).
 */
export function routeHealth(r: { failoverActive: boolean; primaryModel: M; fallbackModel: M }, breakerOpen = false): { state: 'ok' | 'failover' | 'degraded'; issue: RouteIssue } {
  const fb = modelUsable(r.fallbackModel);
  if (r.failoverActive && fb) return { state: 'failover', issue: null };
  if (!modelUsable(r.primaryModel) || breakerOpen) return fb ? { state: 'failover', issue: 'primary_off' } : { state: 'degraded', issue: 'no_model' };
  if (r.fallbackModel && !fb) return { state: 'degraded', issue: 'no_fallback' };
  return { state: 'ok', issue: null };
}
