// Vitrine, features section: the clock and the block shown (15-vitrine §7).
import { describe, expect, it } from 'vitest';
import { HOURS, dayAt, hourOf } from './day';
import { SCREENS } from './day-screens';
import { clock } from './phone';

const day = (n: number) => Array.from({ length: 1201 }, (_, i) => dayAt(i / 1200, n));

describe('vitrine section 6: a day with Djaber (15-vitrine §7)', () => {
  it('has one screen and one hour for each of the six blocks', () => {
    expect(SCREENS).toHaveLength(HOURS.length);
    expect([...HOURS].sort((a, b) => a - b)).toEqual([...HOURS]);
    expect(HOURS.map((h) => clock(h).join(':'))).toEqual(['02:14', '09:30', '11:05', '15:40', '19:00', '22:30']);
  });
  for (const n of [1, 3, 6, 8])
    it(`shows ${n} block(s) one after the other, each at its hour`, () => {
      const all = day(n);
      expect([...new Set(all.map((x) => x.index))]).toEqual(Array.from({ length: n }, (_, i) => i));
      all.slice(1).forEach((x, i) => expect(x.minutes).toBeGreaterThanOrEqual(all[i]!.minutes));
      for (let i = 0; i < n; i++) expect(all.some((x) => x.index === i && x.minutes === hourOf(i))).toBe(true);
    });
  it('stays at both ends when the section is off the screen', () => {
    expect([dayAt(-3, 6), dayAt(4, 6)]).toEqual([{ index: 0, minutes: HOURS[0] }, { index: 5, minutes: HOURS[5] }]);
  });
});
