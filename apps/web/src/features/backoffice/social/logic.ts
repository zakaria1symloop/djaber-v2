// Pure rules of the « Réseaux sociaux » screens (docs/specs/15-back-office-v3.md §5.7) — unit-tested in `logic.spec.ts`.
import { BO_SOCIAL_DEFAULT_PERIOD, BO_SOCIAL_PERIODS, type BoSocialPageDto, type BoSocialPageRowDto, type BoSocialPeriod } from '@djaber/shared';
import type { ApiQuery } from '@/lib/list-state';
import type { BoSocialTab } from './specs';

/**
 * The state of a page as the list says it, the most blocking first: the shop is stopped · the connection must be redone ·
 * Meta has not validated the account yet · the page is paused · switched off · detached · connected but its agent does not
 * answer · connected.
 */
export type PageState = 'shop_suspended' | 'reconnect' | 'pending_meta' | 'paused' | 'disabled' | 'disconnected' | 'ai_paused' | 'connected';
export const pageState = (r: Pick<BoSocialPageRowDto, 'status' | 'agent'> & { workspace: Pick<BoSocialPageRowDto['workspace'], 'status'> }): PageState => {
  if (r.status === 'disconnected') return 'disconnected';
  if (r.workspace.status !== 'active') return 'shop_suspended';
  if (r.status === 'needs_reconnect') return 'reconnect';
  if (r.status === 'pending_review') return 'pending_meta';
  if (r.status === 'paused') return 'paused';
  if (r.status === 'disabled') return 'disabled';
  if (r.agent && (!r.agent.isActive || r.agent.status !== 'active')) return 'ai_paused';
  return 'connected';
};
export const PAGE_STATE_TONE: Record<PageState, 'success' | 'danger' | 'warning' | 'neutral' | 'info'> = {
  connected: 'success',
  reconnect: 'danger',
  pending_meta: 'warning',
  paused: 'warning',
  ai_paused: 'neutral',
  disabled: 'neutral',
  disconnected: 'neutral',
  shop_suspended: 'neutral',
};

/** What a tab adds to the request: a network, or the pages whose connection must be redone. */
export const tabQuery = (tab: BoSocialTab): ApiQuery => (tab === 'facebook' || tab === 'instagram' ? { platform: tab } : tab === 'reconnect' ? { status: 'needs_reconnect' } : {});

/** The period of the figures read from the URL (24 h when absent or unknown). */
export const periodOf = (raw: string | null | undefined): BoSocialPeriod => ((BO_SOCIAL_PERIODS as readonly string[]).includes(raw ?? '') ? (raw as BoSocialPeriod) : BO_SOCIAL_DEFAULT_PERIOD);

/** « 1029…4471 »: a long Meta identifier shortened for a list cell (the record shows it whole). */
export const shortExternalId = (id: string): string => (id.length > 10 ? `${id.slice(0, 4)}…${id.slice(-4)}` : id);

/** State of the page's Meta token: no end date known · already over · ends within 7 days · valid. */
export type TokenState = 'none' | 'expired' | 'soon' | 'valid';
export const tokenState = (c: Pick<BoSocialPageDto['connection'], 'tokenExpiresAt' | 'tokenExpired'>, now: Date): TokenState => {
  if (!c.tokenExpiresAt) return 'none';
  if (c.tokenExpired || Date.parse(c.tokenExpiresAt) <= now.getTime()) return 'expired';
  return Date.parse(c.tokenExpiresAt) - now.getTime() <= 7 * 86_400_000 ? 'soon' : 'valid';
};

/** Why « Libérer la page » is not offered for a page; null when it can be released. */
export const releaseBlocker = (r: Pick<BoSocialPageRowDto, 'released'>): 'released' | null => (r.released ? 'released' : null);

/** Whole percentage of `part` in `total`; null when there is no total. */
export const pct = (part: number, total: number): number | null => (total > 0 ? Math.round((part / total) * 100) : null);

/** Milliseconds as seconds with one decimal (« 0,4 » is written by the screen's number format). */
export const seconds = (ms: number | null | undefined): number | null => (ms === null || ms === undefined ? null : Math.round(ms / 100) / 10);
