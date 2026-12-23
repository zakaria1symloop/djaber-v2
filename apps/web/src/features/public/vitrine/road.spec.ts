// Vitrine, delivery section: the drive from the shop to the customer's door (15-vitrine §4).
import { describe, expect, it } from 'vitest';
import { defaultFeeFor } from '../../../../../../packages/db/src/defaults';
import { COURIERS } from './couriers';
import { APPROACH, COLLECTED, DELIVERY, DONE, LAMPS, OUT, PALMS, PARCEL, PICK, PICKED, STOPS, between, lampsAt, momentsAt, pictureAt, plateAt, turnTo, turnsAt } from './road';

// from the moment a delivery company is taken
const drive = (width: number) => Array.from({ length: 2001 }, (_, i) => pictureAt(PICK + (i / 2000) * (1 - PICK), width));

describe('vitrine section 2: the street from the shop to the door (15-vitrine §4)', () => {
  for (const width of [5, 6.6, 17, 30])
    it(`starts and ends with the van out of the picture, ${width} m wide`, () => {
      const start = pictureAt(0, width);
      const end = pictureAt(1, width);
      expect(start.camera).toBe(STOPS.shop);
      expect(start.camera - start.van).toBeCloseTo(width / 2 + OUT);
      expect(end.camera).toBe(STOPS.house);
      expect(end.van - end.camera).toBeCloseTo(width / 2 + OUT);
      expect([momentsAt(start.van), momentsAt(end.van)]).toEqual([0, DONE]);
    });

  it('never goes back, and keeps the van in the middle of the street', () => {
    const all = drive(17);
    all.slice(1).forEach((now, i) => {
      expect(now.van).toBeGreaterThan(all[i]!.van);
      expect(now.camera).toBeGreaterThanOrEqual(all[i]!.camera);
      expect(momentsAt(now.van)).toBeGreaterThanOrEqual(momentsAt(all[i]!.van));
      if (now.van > 2 && now.van < STOPS.house - 2) expect(now.camera).toBeCloseTo(now.van);
    });
  });

  it('turns the delivery companies, takes one, and only then lets the van in', () => {
    expect(COURIERS.map((c) => c.name)).toEqual(['ZR Express', 'Yalidine', 'EcoTrack']);
    const turns = Array.from({ length: 200 }, (_, i) => turnsAt(-APPROACH + (i / 199) * (PICKED + APPROACH)));
    turns.slice(1).forEach((t, i) => expect(t).toBeLessThan(turns[i]!));
    expect([turnsAt(-1), turnsAt(PICKED), turnsAt(1)]).toEqual([2, 0, 0]);
    expect(PICKED).toBeLessThan(PICK);
    for (const width of [6.6, 17]) expect(pictureAt(PICK, width)).toEqual(pictureAt(0, width));
    // at the end one company is in front, the two others stand behind it on both sides
    const [front, left, right] = [0, 1, 2].map((i) => plateAt(i, 3, 0));
    expect([front!.across, front!.near]).toEqual([0, 1]);
    expect(left!.across).toBeCloseTo(-right!.across);
    expect(left!.near).toBeCloseTo(0.25);
    expect([turnTo(0, 2, 3), turnTo(-1, 1, 3), turnTo(2, 0, 3)]).toEqual([-1, -2, 3]);
  });

  it('fills in every sign while it can be read, on a phone too', () => {
    const all = drive(6.6);
    [STOPS.order, STOPS.price, STOPS.track].forEach((at, i) => {
      const filled = all.find((x) => momentsAt(x.van) === i + 1)!;
      expect(filled.camera).toBeLessThan(at);
      // nothing else changes before the sign has gone through the middle of the picture
      expect(all.filter((x) => momentsAt(x.van) === i + 1).at(-1)!.camera).toBeGreaterThan(at);
    });
    // the parcel jumps out once the van has driven past it
    expect(all.find((x) => momentsAt(x.van) === DONE)!.van - PARCEL.house).toBeGreaterThan(2.7);
  });

  it('lights the lamps one after the other', () => {
    expect(lampsAt(-20)).toBe(0);
    expect(lampsAt(60)).toBe(LAMPS.length);
    expect([...LAMPS].sort((a, b) => a - b)).toEqual([...LAMPS]);
  });

  it('puts no tree and no lamp in front of a sign', () => {
    for (const x of [...PALMS, ...LAMPS]) for (const at of [STOPS.order, STOPS.price, STOPS.track]) expect(Math.abs(x - at), `${x} / ${at}`).toBeGreaterThan(3.2);
  });

  it('moves softly between two points', () => {
    expect([between(-5, 0, 10), between(5, 0, 10), between(20, 0, 10)]).toEqual([0, 5, 10]);
  });

  it('collects the real default price', () => {
    expect(DELIVERY).toBe(defaultFeeFor(31).home);
    expect(COLLECTED).toBe(6800);
  });
});
