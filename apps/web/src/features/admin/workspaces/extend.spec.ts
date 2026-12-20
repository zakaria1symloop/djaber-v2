import { describe, expect, it } from 'vitest';
import { extendPlan } from './extend';

const now = new Date('2026-12-02T14:00:00Z');
const end = '2027-01-05T22:59:59.000Z';
const plan = (mode: '7' | '30' | 'date' | 'correction', until = '') => extendPlan(end, mode, until, 366, now);

describe('extension of a trial / paid period (UX-122)', () => {
  it('+7 / +30 days from the current end', () => {
    expect(plan('7')).toMatchObject({ days: 7, ok: true, to: '2027-01-12T22:59:59.000Z' });
    expect(plan('30')).toMatchObject({ days: 30, ok: true });
  });
  it('a date: after the current end, one year at most', () => {
    expect(plan('date', '2027-01-06')).toMatchObject({ days: 1, ok: true });
    expect(plan('date', '2028-01-06')).toMatchObject({ days: 366, ok: true });
    expect(plan('date', '2028-01-07').ok).toBe(false);
    expect(plan('date', '2028-02-12').ok).toBe(false);
    expect(plan('date', '2027-01-05').ok).toBe(false);
    expect(plan('date').ok).toBe(false);
  });
  it('a correction: before the current end, today or later', () => {
    expect(plan('correction', '2026-12-31')).toMatchObject({ days: -5, ok: true });
    expect(plan('correction', '2026-12-02').ok).toBe(true);
    expect(plan('correction', '2026-12-01').ok).toBe(false);
    expect(plan('correction', '2027-01-05').ok).toBe(false);
  });
});
