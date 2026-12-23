// Vitrine, delivery section: the drive from the shop to the house (15-vitrine §4).
import { describe, expect, it } from 'vitest';
import { DEFAULT_FEES } from '../../../../../../packages/db/src/defaults';
import { COLLECTED, END, PARCEL, PRICES, START, STOPS, between, pictureAt } from './road';

describe('vitrine section 2: the road from the shop to the door (15-vitrine §4)', () => {
  for (const width of [5, 8, 17, 30])
    it(`starts with the front of the van in the picture and ends without it, ${width} m wide`, () => {
      const start = pictureAt(0, width);
      const end = pictureAt(1, width);
      expect(start.camera).toBe(STOPS.shop);
      expect(start.camera - start.van).toBeCloseTo(width / 2 + START);
      expect(end.camera).toBe(STOPS.house);
      expect(end.van - end.camera).toBeCloseTo(width / 2 + END);
    });

  it('never goes back, and keeps the van in the middle on the road', () => {
    let last = pictureAt(0, 17);
    for (let p = 0.005; p <= 1; p += 0.005) {
      const now = pictureAt(p, 17);
      expect(now.van).toBeGreaterThan(last.van);
      expect(now.camera).toBeGreaterThanOrEqual(last.camera);
      if (now.van > STOPS.shop + 2 && now.van < STOPS.house - 2) expect(now.camera).toBeCloseTo(now.van);
      last = now;
    }
  });

  it('changes the parcel only while the van hides it', () => {
    for (const width of [5, 17]) {
      const all = Array.from({ length: 2001 }, (_, i) => pictureAt(i / 2000, width));
      const loaded = all.find((x) => !x.atShop)!;
      const left = all.find((x) => x.atHouse)!;
      expect(Math.abs(loaded.van - PARCEL.shop)).toBeLessThan(0.1);
      expect(Math.abs(left.van - PARCEL.house)).toBeLessThan(0.1);
      expect(all.some((x) => x.atShop && x.atHouse)).toBe(false);
    }
  });

  it('moves softly between two points', () => {
    expect(between(-5, 0, 10)).toBe(0);
    expect(between(5, 0, 10)).toBe(5);
    expect(between(20, 0, 10)).toBe(10);
  });

  it('shows the default prices of a new shop', () => {
    for (const p of PRICES) expect(p.home, p.id).toBe(DEFAULT_FEES[p.wilaya]!.home);
    expect(COLLECTED).toBe(7600);
  });
});
