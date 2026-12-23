// Pure rules of the « Paiements » screen of the back office (docs/specs/15-back-office-v3.md §5.5). No React, no I/O.

/**
 * Shares of a total as whole percents that add up to 100 (largest remainder: 71 / 21 / 8, never 71 / 21 / 9). Every share
 * is 0 when nothing was counted — the tiles then read « — », not « 0 % of nothing ».
 */
export function sharePct<K extends string>(counts: Record<K, number>): Record<K, number> {
  const keys = Object.keys(counts) as K[];
  const total = keys.reduce((n, k) => n + Math.max(0, counts[k]), 0);
  const out = Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
  if (total <= 0) return out;
  const exact = keys.map((k) => ({ k, v: (Math.max(0, counts[k]) * 100) / total }));
  let left = 100;
  for (const e of exact) {
    out[e.k] = Math.floor(e.v);
    left -= out[e.k];
  }
  // the points lost by rounding down go to the largest remainders (ties: the order of the keys)
  for (const e of [...exact].sort((a, b) => b.v - Math.floor(b.v) - (a.v - Math.floor(a.v)))) {
    if (left <= 0) break;
    out[e.k] += 1;
    left -= 1;
  }
  return out;
}

type OpenInvoice = { status: string; amount: number; remaining: number };
/** An invoice that still waits for money (unpaid, or a renewal to come). */
export const isOpenInvoice = (i: Pick<OpenInvoice, 'status'>): boolean => i.status === 'unpaid' || i.status === 'upcoming';
/** An open invoice a payment already covered in part (remaining between 0 and the amount). */
export const partlyPaid = (i: OpenInvoice): boolean => isOpenInvoice(i) && i.remaining > 0 && i.remaining < i.amount;

/**
 * The pill of an invoice: its dunning stage (« RELANCE J+3 ») while it is open and a reminder was sent, its status otherwise.
 * `group` is the tone table of `AdminPill` and the prefix of the label key (`enum.<group>.<value>`).
 */
export const invoicePill = (i: { status: string; dunningStage: string | null }): { group: 'Subscription.dunningStage' | 'Invoice.status'; value: string } =>
  isOpenInvoice(i) && i.dunningStage ? { group: 'Subscription.dunningStage', value: i.dunningStage } : { group: 'Invoice.status', value: i.status };

/** Today in Africa/Algiers (UTC+1 all year), `YYYY-MM-DD` — the default « Reçu le ». */
export const algiersToday = (now: Date = new Date()): string => new Date(now.getTime() + 3_600_000).toISOString().slice(0, 10);

/**
 * What stops « Enregistrer le paiement » before anything is sent (the server applies the same rules again:
 * `AdminMarkPaidSchema`, `AdminBillingService.markPaid`): no amount, more than what is left to pay, no reference of the
 * receipt, no day. null = the form can be sent.
 */
export type PaymentIssue = 'amount' | 'tooMuch' | 'reference' | 'date';
export function paymentIssue(v: { amount: string; reference: string; paidAt: string }, remaining: number): PaymentIssue | null {
  const n = Number(v.amount || 0);
  if (!Number.isFinite(n) || n <= 0) return 'amount';
  if (n > remaining) return 'tooMuch';
  if (!v.reference.trim()) return 'reference';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.paidAt)) return 'date';
  return null;
}
