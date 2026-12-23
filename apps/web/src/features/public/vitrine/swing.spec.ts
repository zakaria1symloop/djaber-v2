// Vitrine, prices section: the hanging sign (15-vitrine §5).
import { describe, expect, it } from 'vitest';
import { MOST, atRest, still, swing, tap, type Board } from './swing';

const run = (from: Board[], scroll: number, seconds: number, dt = 1 / 60) => {
  const all: Board[][] = [];
  let now = from;
  for (let t = 0; t < seconds; t += dt) all.push((now = swing(now, scroll, dt)));
  return all;
};

describe('vitrine section 3: the hanging sign (15-vitrine §5)', () => {
  it('stays still when nothing moves it', () => {
    expect(run(still(4), 0, 1).at(-1)).toEqual(still(4));
    expect(atRest(still(4))).toBe(true);
  });
  it('swings with the scroll, both ways, and never too far to be read', () => {
    for (const scroll of [600, 3000, 40000, -40000])
      for (const boards of run(still(4), scroll, 3))
        for (const b of boards) {
          expect(Math.abs(b.angle)).toBeLessThanOrEqual(MOST);
          if (Math.abs(b.angle) > 1) expect(Math.sign(b.angle)).toBe(Math.sign(scroll));
        }
    expect(run(still(4), 3000, 0.5).at(-1)!.every((b) => b.angle > 2)).toBe(true);
  });
  it('comes back to rest in a few seconds, on a slow screen too', () => {
    for (const dt of [1 / 144, 1 / 60, 0.03]) {
      const pushed = run(still(4), 3000, 1, dt).at(-1)!;
      expect(atRest(pushed)).toBe(false);
      expect(atRest(run(pushed, 0, 5, dt).at(-1)!)).toBe(true);
    }
  });
  it('moves a little when the notification lands on it', () => {
    const angles = run(tap(still(4)), 0, 1).flat().map((b) => Math.abs(b.angle));
    expect(Math.max(...angles)).toBeGreaterThan(1.5);
    expect(Math.max(...angles)).toBeLessThan(MOST / 2);
  });
});
