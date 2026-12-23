// Pure rules of the « Paiements » figures (back office V3, docs/specs/15-back-office-v3.md §5.5).

/** Africa/Algiers is UTC+01:00 all year (no daylight saving time). */
const ALGIERS_OFFSET_MS = 3_600_000;

/** The Africa/Algiers calendar month and year an instant falls in, with the instants they start at. */
export function algiersPeriods(now: Date): { year: number; monthStart: Date; yearStart: Date } {
  const local = new Date(now.getTime() + ALGIERS_OFFSET_MS);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth();
  return {
    year,
    monthStart: new Date(Date.UTC(year, month, 1) - ALGIERS_OFFSET_MS),
    yearStart: new Date(Date.UTC(year, 0, 1) - ALGIERS_OFFSET_MS),
  };
}

/**
 * A promo code that can still be used now: switched on, not past its end, uses left (the « ACTIF » pill of the list —
 * same rule as `AdminBillingCatalogService.promoState`).
 */
export const promoUsable = (p: { isActive: boolean; validTo: Date | null; maxUses: number | null; uses: number }, now: Date): boolean =>
  p.isActive && !(p.validTo && p.validTo < now) && !(p.maxUses !== null && p.uses >= p.maxUses);

/** What is left to receive on a set of open invoices: their amounts minus what was already paid on them, never negative. */
export const leftToReceive = (invoiced: number | null | undefined, alreadyPaid: number | null | undefined): number => Math.max(0, (invoiced ?? 0) - (alreadyPaid ?? 0));
