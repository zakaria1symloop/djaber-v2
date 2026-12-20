import { CREDIT_COST } from '@djaber/shared';
import { plannedCost } from '../ai/ai.constants';
import { gridCosts, pricingOfPeriod } from './credit.service';

// UX-160 (QA 10/12): the charges used fixed values (1 / 5 / 3) whatever the pricing versions said
describe('credit costs of a period (04 §14, D63)', () => {
  const v1 = { version: 1, effectiveAt: new Date('2026-10-12T00:00:00Z'), costs: { text: 1, image: 5, voice: 3, order: 0 } };
  const v2 = { version: 2, effectiveAt: new Date('2026-12-10T09:00:00Z'), costs: { text: 2, image: 8, voice: 4, order: 0 } };

  it('a version created in the middle of a period applies from the next one', () => {
    expect(pricingOfPeriod([v1, v2], new Date('2026-12-01T00:00:00Z'))?.version).toBe(1);
    expect(pricingOfPeriod([v2, v1], new Date('2027-01-01T00:00:00Z'))?.version).toBe(2);
  });
  it('a version with a later date waits for it; the newest one in force wins', () => {
    const v3 = { version: 3, effectiveAt: new Date('2027-02-15T00:00:00Z'), costs: {} };
    expect(pricingOfPeriod([v1, v2, v3], new Date('2027-02-01T00:00:00Z'))?.version).toBe(2);
    expect(pricingOfPeriod([v1, v2, v3], new Date('2027-03-01T00:00:00Z'))?.version).toBe(3);
  });
  it('a period older than the first version takes it; without any version the first grid', () => {
    expect(pricingOfPeriod([v2, v1], new Date('2026-09-01T00:00:00Z'))?.version).toBe(1);
    expect(pricingOfPeriod([], new Date())).toBeNull();
    expect(gridCosts(undefined)).toEqual(CREDIT_COST);
    expect(gridCosts({ text: 2, image: 'x', voice: -1 })).toEqual({ text: 2, image: 5, voice: 3, order: 0 });
  });
  it('a turn costs the highest of text / voice / image at these prices', () => {
    expect(plannedCost({ hasAudio: false, hasImage: false }, gridCosts(v2.costs))).toBe(2);
    expect(plannedCost({ hasAudio: true, hasImage: false }, gridCosts(v2.costs))).toBe(4);
    expect(plannedCost({ hasAudio: true, hasImage: true }, gridCosts(v2.costs))).toBe(8);
  });
});
