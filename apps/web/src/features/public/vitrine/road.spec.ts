// Vitrine, delivery section: the drive from Algiers to the door in Tamanrasset (15-vitrine §4).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultFeeFor } from '../../../../../../packages/db/src/defaults';
import { COLLECTED, LAST, OUT, PARCEL, PLACES, between, pictureAt } from './road';

const drive = (width: number) => Array.from({ length: 2001 }, (_, i) => pictureAt(i / 2000, width));

describe('vitrine section 2: the road from Algiers to the door (15-vitrine §4)', () => {
  for (const width of [5, 8, 20, 30])
    it(`starts and ends with the van out of the picture, ${width} m wide`, () => {
      const start = pictureAt(0, width);
      const end = pictureAt(1, width);
      expect(start.camera).toBe(0);
      expect(start.camera - start.van).toBeCloseTo(width / 2 + OUT);
      expect(end.camera).toBe(LAST);
      expect(end.van - end.camera).toBeCloseTo(width / 2 + OUT);
    });

  it('never goes back, and keeps the van in the middle on the road', () => {
    const all = drive(20);
    all.slice(1).forEach((now, i) => {
      expect(now.van).toBeGreaterThan(all[i]!.van);
      expect(now.camera).toBeGreaterThanOrEqual(all[i]!.camera);
      expect(now.step).toBeGreaterThanOrEqual(all[i]!.step);
      if (now.van > 2 && now.van < LAST - 2) expect(now.camera).toBeCloseTo(now.van);
    });
  });

  it('says « delivered » when the parcel is at the door, while the van hides it', () => {
    for (const width of [5, 8, 20]) {
      const all = drive(width);
      expect([...new Set(all.map((x) => x.step))]).toEqual([0, 1, 2]);
      expect(Math.abs(all.find((x) => x.step === 2)!.van - PARCEL)).toBeLessThan(0.1);
      // the first sentence stays long enough to be read
      expect(all.filter((x) => x.step === 0).length).toBeGreaterThan(400);
    }
  });

  it('moves softly between two points', () => {
    expect(between(-5, 0, 10)).toBe(0);
    expect(between(5, 0, 10)).toBe(5);
    expect(between(20, 0, 10)).toBe(10);
  });

  it('writes the real names of the wilayas and collects the real default price', () => {
    const wilayas = JSON.parse(readFileSync(resolve(__dirname, '../../../../../../packages/db/seeds/data/wilayas.json'), 'utf8')) as { id: number; nameFr: string; nameAr: string }[];
    for (const p of PLACES) expect(wilayas.find((w) => w.id === p.wilaya), p.id).toMatchObject({ nameFr: p.fr, nameAr: p.ar });
    expect(COLLECTED).toBe(6200 + defaultFeeFor(11).home);
  });
});
