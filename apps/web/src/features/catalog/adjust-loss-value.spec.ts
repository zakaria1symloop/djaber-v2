// PV-DJABER-03 D11 — « Ajuster le stock »: the value a loss / a breakage takes out of the stock, said before saving.
import { describe, expect, it } from 'vitest';
import { getMessages } from '@djaber/shared';
import { makeT } from '@/lib/format-message';
import { adjustedStock, lossValuePreview } from './adjust-stock-dialog';

describe('lossValuePreview (D11)', () => {
  it('units that leave × the purchase price: 3 units lost at 500 DA ⇒ 1 500 DA', () => {
    expect(lossValuePreview({ reason: 'loss', current: 10, after: adjustedStock(10, 'out', 3), productCost: 500 })).toEqual({ units: 3, unitCost: 500, value: 1500 });
    expect(lossValuePreview({ reason: 'breakage', current: 10, after: adjustedStock(10, 'set', 4), productCost: 500 })).toEqual({ units: 6, unitCost: 500, value: 3000 });
  });
  it('a variant is valued at its own cost price, else at the product’s (the rule of the API)', () => {
    expect(lossValuePreview({ reason: 'loss', current: 5, after: 3, productCost: 500, variantCost: 650 })?.value).toBe(1300);
    expect(lossValuePreview({ reason: 'loss', current: 5, after: 3, productCost: 500, variantCost: null })?.value).toBe(1000);
  });
  it('nothing is said without a purchase price, for another reason, or when no unit leaves', () => {
    expect(lossValuePreview({ reason: 'loss', current: 10, after: 7, productCost: null })).toBeNull();
    expect(lossValuePreview({ reason: 'correction', current: 10, after: 7, productCost: 500 })).toBeNull();
    expect(lossValuePreview({ reason: 'loss', current: 10, after: 12, productCost: 500 })).toBeNull(); // « Définir » that raises the stock
    expect(lossValuePreview({ reason: 'loss', current: 10, after: null, productCost: 500 })).toBeNull(); // quantity not typed yet
    expect(lossValuePreview({ reason: 'loss', current: null, after: null, productCost: 500 })).toBeNull(); // variant not chosen
  });
  it('the sentence of the dialog in the three languages', () => {
    const say = (l: 'fr' | 'ar' | 'en') => makeT(l, getMessages(l))('stock.adjust.lossValue', { amount: '1 500 DA', units: '3', unit: '500 DA' });
    expect(say('fr')).toBe("Valeur qui sort du stock : 1 500 DA (3 × 500 DA, prix d'achat).");
    expect(say('en')).toBe('Value leaving the stock: 1 500 DA (3 × 500 DA, purchase price).');
    expect(say('ar')).toContain('1 500 DA');
  });
});
