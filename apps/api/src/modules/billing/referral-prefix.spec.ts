// Retest of 10/12, F15: a « −10 % » code named PARRAIN-QA1012 discounted the price and announced « 10 credits for you and your sponsor ».
import { AdminCreatePromoSchema } from '@djaber/shared';
import { PromoService } from './promo.service';

const code = (more: object) => AdminCreatePromoSchema.safeParse({ code: 'PARRAIN-TEST', kind: 'credits', value: 300, target: 'all', ...more });

describe('PARRAIN- is the referral prefix', () => {
  it('refuses another kind under that name, on the code field', () => {
    const r = code({ kind: 'percent_discount', value: 10 });
    expect(r.success ? [] : r.error.issues.map((i) => [i.path.join('.'), i.message])).toEqual([['code', 'validation.referralPrefix']]);
    expect((code({}).error?.issues ?? []).map((i) => i.message)).not.toContain('validation.referralPrefix');
  });
  it('a discount code made before stays a plain discount', () => {
    expect(PromoService.isReferral('PARRAIN-QA1012', 'percent_discount')).toBe(false);
    expect(PromoService.isReferral('PARRAIN-QA10122', 'credits')).toBe(true);
    expect(PromoService.isReferral('QA2911', 'credits')).toBe(false);
  });
});
