// ADM-05 « Accorder une remise » (fix 22/12, tester point 38): the window names the limit of the value before sending.
import { AdminDiscountSchema } from '@djaber/shared';
import { describe, expect, it } from 'vitest';
import { DISCOUNT_FIXED_MAX, DISCOUNT_PERCENT_MAX, discountValueIssue } from './logic';

describe('discountValueIssue', () => {
  it('says nothing while the value is empty or inside its limits', () => {
    expect(discountValueIssue('percent', '')).toBeUndefined();
    expect(discountValueIssue('percent', '1')).toBeUndefined();
    expect(discountValueIssue('percent', '100')).toBeUndefined();
    expect(discountValueIssue('fixed', '5000')).toBeUndefined();
    expect(discountValueIssue('fixed', String(DISCOUNT_FIXED_MAX))).toBeUndefined();
  });

  it('a discount in % above 100 names its limits (« Entre 1 et 100 %. »)', () => {
    expect(discountValueIssue('percent', '101')).toEqual({ key: 'admin.validation.percentRange' });
    expect(discountValueIssue('percent', '150')).toEqual({ key: 'admin.validation.percentRange' });
  });

  it('a discount in DA above the largest amount names its limits', () => {
    const issue = discountValueIssue('fixed', '10000001');
    expect(issue?.key).toBe('validation.range');
    expect(issue?.params?.min).toBe(1);
    // grouped by thousands as every amount of the app (the separator is a no-break space)
    expect(String(issue?.params?.max).replace(/\s/g, ' ')).toBe('10 000 000');
    // 150 DA is a valid amount: the % limit is not applied to it
    expect(discountValueIssue('fixed', '150')).toBeUndefined();
  });

  it('the limits are those the server applies', () => {
    const body = (kind: 'percent' | 'fixed', value: number) => AdminDiscountSchema.safeParse({ kind, value, periods: 1, reason: 'remise de test du contrôle' }).success;
    expect(body('percent', DISCOUNT_PERCENT_MAX)).toBe(true);
    expect(body('percent', DISCOUNT_PERCENT_MAX + 1)).toBe(false);
    expect(body('fixed', DISCOUNT_FIXED_MAX)).toBe(true);
    expect(body('fixed', DISCOUNT_FIXED_MAX + 1)).toBe(false);
  });
});
