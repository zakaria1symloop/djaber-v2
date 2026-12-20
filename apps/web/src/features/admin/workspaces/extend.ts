// UX-122: what « Prolonger l'essai / la période » is about to do — old end, new end, days — and whether it is allowed (one year at
// most; a correction goes back, never before today). Days are Africa/Algiers days, like the server's (UTC+1, no DST).
const DAY = 86_400_000;
const algiersDay = (at: Date) => new Date(at.getTime() + 3_600_000).toISOString().slice(0, 10);

export type ExtendPlan = { from: string; to: string; max: string; days: number; ok: boolean };

export const extendPlan = (end: string, mode: '7' | '30' | 'date' | 'correction', until: string, maxDays: number, now = new Date()): ExtendPlan => {
  const from = new Date(end);
  const max = new Date(from.getTime() + maxDays * DAY).toISOString();
  if (mode === '7' || mode === '30') return { from: end, to: new Date(from.getTime() + Number(mode) * DAY).toISOString(), max, days: Number(mode), ok: true };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) return { from: end, to: end, max, days: 0, ok: false };
  const to = new Date(`${until}T23:59:59+01:00`);
  const days = Math.round((Date.parse(until) - Date.parse(algiersDay(from))) / DAY);
  const ok = mode === 'correction' ? days < 0 && until >= algiersDay(now) : days > 0 && days <= maxDays;
  return { from: end, to: to.toISOString(), max, days, ok };
};
