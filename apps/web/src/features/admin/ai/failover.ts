// ADM-06 « bascule » of an AI route (QA 21/12, point 11). Two different things were shown as one « BASCULE ACTIVE »:
//  - forced: an admin stored the flag (`failoverForced`) — « Lever la bascule » clears it;
//  - automatic: the primary cannot answer (`primaryIssue`: model off, its provider off, or its circuit open after too many
//    errors) while the fallback does — there is nothing to lift, only something to switch back on or to wait for.
// « Lever la bascule » was offered for both and answered « Bascule levée. » while the table did not move.
import type { AiRouteDto } from '@djaber/shared';
import type { TFunction } from '@/lib/format-message';

type RouteState = Pick<AiRouteDto, 'state' | 'issue' | 'failoverForced' | 'primaryIssue'> & { fallback: unknown };

/**
 * The bascule item of the route's `Actions ⌄` menu. `disabledKey`: i18n key of the reason shown in the menu footer.
 * « Forcer » is greyed too when the fallback could not take over (none, or switched off): the flag would change nothing.
 */
export const failoverMenu = (r: RouteState): { action: 'clear' | 'force'; disabledKey?: string } => {
  if (r.failoverForced) return { action: 'clear' };
  if (r.state === 'failover') return { action: 'clear', disabledKey: `admin.ai.route.clearAuto.${r.primaryIssue ?? 'errors'}` };
  if (!r.fallback) return { action: 'force', disabledKey: 'admin.ai.noFallback' };
  return r.issue === 'no_fallback' || r.issue === 'no_model' ? { action: 'force', disabledKey: 'admin.ai.route.issue.no_fallback' } : { action: 'force' };
};

/**
 * What the toast says after « Forcer la bascule » / « Lever la bascule », read from the route the API returned: never
 * « Bascule levée. » while the fallback still answers, never « Bascule activée » while the fallback cannot take over.
 */
export const failoverToast = (t: TFunction, on: boolean, saved: Pick<AiRouteDto, 'state' | 'primaryIssue'>): string | { tone: 'warning'; message: string } => {
  if (on) return saved.state === 'failover' ? t('admin.ai.route.failoverOn') : { tone: 'warning', message: t('admin.ai.route.failoverOnIdle') };
  return saved.state === 'failover' ? { tone: 'warning', message: t('admin.ai.route.failoverOffStill', { cause: t(`admin.ai.route.cause.${saved.primaryIssue ?? 'errors'}`) }) } : t('admin.ai.route.failoverOff');
};
