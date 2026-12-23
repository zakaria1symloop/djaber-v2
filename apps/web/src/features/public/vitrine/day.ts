// Vitrine, features section (docs/specs/15-vitrine.md §7): a day with Djaber. Each block of `CmsEntry(features)` has its hour, in the
// order of the blocks; the scroll moves the clock from one to the next. No React.
export const HOURS = [2 * 60 + 14, 9 * 60 + 30, 11 * 60 + 5, 15 * 60 + 40, 19 * 60, 22 * 60 + 30] as const;
/** The hour of block `i`; a block added in the CMS after the sixth stays at the last hour. */
export const hourOf = (i: number) => HOURS[Math.min(i, HOURS.length - 1)]!;
/** Part of the way between two blocks where the clock stands still, on each side. */
const HOLD = 0.32;

/** The block shown and the time on the clock (minutes since midnight) at a moment of the scroll (0 to 1), for `n` blocks. */
export function dayAt(progress: number, n: number) {
  const at = Math.min(1, Math.max(0, progress)) * (n - 1);
  const from = Math.min(Math.floor(at), Math.max(0, n - 2));
  const p = Math.min(1, Math.max(0, (at - from - HOLD) / (1 - 2 * HOLD)));
  const eased = p * p * (3 - 2 * p);
  return { index: Math.min(n - 1, from + (p >= 0.5 ? 1 : 0)), minutes: Math.round(hourOf(from) + (hourOf(Math.min(n - 1, from + 1)) - hourOf(from)) * eased) };
}

/** The week of the figures screen (fictional shop): orders per day. */
export const WEEK = [5, 8, 6, 9, 7, 12, 10] as const;
export const FIGURES = { orders: WEEK.reduce((a, b) => a + b, 0), replies: 412, delivered: 44, revenue: 286400 } as const;
