import { describe, expect, it } from 'vitest';
import { completeShopOptions, DEFAULT_SHOP_OPTIONS, SHOP_OPTION_CHOICES, SHOP_OPTION_KEYS, SHOP_OPTION_SECTIONS, ShopOptionsPatchSchema } from './shop-options';

describe('shop options (owner decision 21/12/2026)', () => {
  it('defaults: corrected behaviour for the client rows 45, 86, 88, 95; the behaviour of before for the rest', () => {
    expect(DEFAULT_SHOP_OPTIONS).toEqual({
      reservedStockRemoval: 'warn', // row 95
      unfinishedOrderRows: 'per_request', // row 88
      delayNotice: 'off', // row 45
      suggestionCount: 'per_order', // row 86
      packOffer: 'per_draft',
      outOfStockInList: 'hidden',
      shippedWhen: 'parcel_created',
      autoSendScope: 'confirm_action',
      courierQuestion: 'office', // PV-03 D6 / D9
      cartReminders: 'off', // PV-01 D4 (owner decision 24/12): paid, so nothing is sent until the shop chooses
    });
  });

  it('a shop that never saved anything reads the defaults', () => {
    for (const stored of [undefined, null, {}, [], 'x', 3]) expect(completeShopOptions(stored)).toEqual(DEFAULT_SHOP_OPTIONS);
  });

  it('keeps a saved choice and reads an unknown one as the default', () => {
    expect(completeShopOptions({ reservedStockRemoval: 'refuse', shippedWhen: 'picked_up' })).toEqual({ ...DEFAULT_SHOP_OPTIONS, reservedStockRemoval: 'refuse', shippedWhen: 'picked_up' });
    expect(completeShopOptions({ reservedStockRemoval: 'maybe', delayNotice: true, other: 'x' })).toEqual(DEFAULT_SHOP_OPTIONS);
  });

  it('the patch accepts any subset and refuses an unknown key or choice', () => {
    expect(ShopOptionsPatchSchema.safeParse({}).success).toBe(true);
    expect(ShopOptionsPatchSchema.safeParse({ delayNotice: 'on', suggestionCount: 'per_day' }).success).toBe(true);
    expect(ShopOptionsPatchSchema.safeParse({ delayNotice: 'yes' }).success).toBe(false);
    expect(ShopOptionsPatchSchema.safeParse({ unknownOption: 'on' }).success).toBe(false);
  });

  it('every option is shown once on the settings screen and has at least two choices', () => {
    const shown = SHOP_OPTION_SECTIONS.flatMap((s) => s.keys);
    expect([...shown].sort()).toEqual([...SHOP_OPTION_KEYS].sort());
    for (const k of SHOP_OPTION_KEYS) expect(SHOP_OPTION_CHOICES[k].length).toBeGreaterThanOrEqual(2);
  });
});
