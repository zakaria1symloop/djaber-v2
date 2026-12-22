// ADM-16 account deletion requests — the reason a request is BLOQUÉE, in words (workflow test 22/12, PRL-010: the queue read
// « BLOQUÉE · ACCOUNT_OWNS_WORKSPACE » in the three languages).
import type { TFunction } from '@/lib/i18n';

/** The reasons the API stores (`AccountDeletionRequest.blockedReason`, DEL-02). */
export const BLOCKED_REASONS = ['ACCOUNT_OWNS_WORKSPACE', 'WORKSPACE_HAS_DEBT'] as const;

/** i18n key of a blocking reason; a code this build does not know reads « blocage à vérifier », never the code itself. */
export const blockedReasonKey = (code: string | null | undefined): string | null =>
  !code ? null : (BLOCKED_REASONS as readonly string[]).includes(code) ? `admin.team.del.reason.${code}` : 'admin.team.del.reason.other';

/** « possède encore une boutique + facture impayée » — every reason once, in the order the API gives them. */
export const blockedReasonsText = (t: TFunction, reasons: readonly (string | null | undefined)[]): string =>
  [...new Set(reasons.map(blockedReasonKey).filter((k): k is string => !!k))].map((k) => t(k)).join(' + ');
