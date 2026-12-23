// Vitrine, delivery section: the map, the prices and the timeline (15-vitrine §4).
import { WILAYA_COUNT } from '@djaber/shared';
import { describe, expect, it } from 'vitest';
import { DEFAULT_FEES } from '../../../../../../packages/db/src/defaults';
import { AT_GHARDAIA, AT_IN_SALAH, LAND, ROUTE, WILAYAS, inside, project } from './algeria';
import { FEES, LAST, ORDER, STEPS, TRACKING, WILAYA_TOTAL, orderAt } from './parcel';

describe('vitrine section 2: from the order to the door (15-vitrine §4)', () => {
  it('draws the 69 wilayas inside the country and inside the frame', () => {
    expect(WILAYAS).toHaveLength(WILAYA_COUNT);
    expect(WILAYA_TOTAL).toBe(WILAYA_COUNT);
    for (const [i, w] of WILAYAS.entries()) {
      const { x, y } = project(w);
      expect(inside(x, y), `wilaya ${i + 1}`).toBe(true);
      expect(Math.min(x, y, 100 - x, 100 - y), `wilaya ${i + 1}`).toBeGreaterThan(0);
    }
    expect(LAND.split('M').length).toBeGreaterThan(500);
  });

  it('follows the road from Algiers through Ghardaïa and In Salah', () => {
    const alger = project(WILAYAS[15]!);
    expect(ROUTE.startsWith(`M${alger.x.toFixed(2).replace(/0$/, '')} `)).toBe(true);
    expect(AT_GHARDAIA).toBeGreaterThan(0.2);
    expect(AT_IN_SALAH).toBeGreaterThan(AT_GHARDAIA);
    expect(AT_IN_SALAH).toBeLessThan(1);
    const roads = STEPS.map((x) => x.road);
    expect(roads).toEqual([...roads].sort((a, b) => a - b));
    expect(roads.at(-1)).toBe(1);
  });

  it('shows the default prices of a new shop', () => {
    for (const f of FEES) expect({ home: f.home, desk: f.desk }, f.id).toEqual({ home: DEFAULT_FEES[f.wilaya]!.home, desk: DEFAULT_FEES[f.wilaya]!.stopdesk });
    expect(ORDER).toMatchObject({ item: 6200, delivery: 1400, total: 7600 });
  });

  it('writes each value once it is decided and collects at the delivery only', () => {
    expect(orderAt(0)).toEqual({ confirmed: false, delivery: null, total: null, collected: false });
    expect(orderAt(2)).toMatchObject({ confirmed: true, delivery: null });
    expect(orderAt(LAST - 1)).toEqual({ confirmed: true, delivery: 1400, total: 7600, collected: false });
    expect(orderAt(LAST).collected).toBe(true);
    expect(STEPS.map((x) => x.tracked)).toEqual([0, 0, 0, 0, 1, 2, 3, 4, TRACKING.length]);
  });
});
