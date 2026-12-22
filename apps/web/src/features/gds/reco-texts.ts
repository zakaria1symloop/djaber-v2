// Computed sentences of /recommendations (GDS-10).
// - Client point 8 (21/12): the banner of a finished stock-advice generation has its own sentence. A card is never
//   « removed »: it is created, refreshed, or — when its rule no longer fires — expired and moved to the history (D18).
//   The banner printed the cross-sell sentence with `removed`, always 0 for the stock advice (« 0 paires obsolètes
//   retirées ») while cards expired. The cross-sell banner keeps its wording (pairs created / stale pairs removed).
// - PGR-014: the wait of the 10-minute cooldown (`RECO_RATE_LIMITED {retryAfter}`, seconds) is written with its unit, the
//   same way in the toast of a refused click and in the hint of the greyed button, on both views.
import type { TFunction } from '@/lib/i18n';
import type { RecoJobResult } from './contracts';

type Counts = Partial<Pick<RecoJobResult, 'created' | 'updated' | 'removed' | 'expired'>> | null | undefined;

/** « 3 recommandations générées · 5 mises à jour · 2 expirées, déplacées dans l'historique. » */
export const stockJobDoneText = (t: TFunction, r: Counts): string => t('recos.job.stockDoneText', { created: r?.created ?? 0, updated: r?.updated ?? 0, expired: r?.expired ?? 0 });

/** « 4 recommandations générées · 1 paires obsolètes retirées. » (cross-sell rules, wording unchanged). */
export const crossJobDoneText = (t: TFunction, r: Counts): string => t('recos.job.doneText', { created: r?.created ?? 0, removed: r?.removed ?? 0 });

/** A wait in seconds as the merchant reads it: « 10 min » (minutes rounded up), « 45 s » under a minute; « 10 د », « 45 ث » in Arabic. */
export const recoWaitText = (t: TFunction, seconds: number): string => {
  const s = Math.max(1, Math.ceil(Number.isFinite(seconds) ? seconds : 0));
  return s >= 60 ? t('recos.wait.minutes', { count: Math.ceil(s / 60) }) : t('recos.wait.seconds', { count: s });
};

/** « Régénération possible dans 10 min (1 fois / 10 min). » */
export const recoRateLimitedText = (t: TFunction, seconds: number): string => t('error.RECO_RATE_LIMITED', { retryAfter: recoWaitText(t, seconds) });
