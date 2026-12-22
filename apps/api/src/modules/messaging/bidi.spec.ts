import { arabicAmount, bidiSafeAmounts, bidiSafeNumbers, hasArabic } from './bidi';

describe('bidiSafeNumbers (UX-109 / PV-DJABER-01 R6: « 2 000 دج » shown « 0002 » on Messenger)', () => {
  it('an Arabic text has no space inside a number (one digit run the right-to-left layout cannot split)', () => {
    expect(bidiSafeNumbers('إيه متوفر بـ 2 000 دج.')).toBe('إيه متوفر بـ 2000 دج.');
    expect(bidiSafeNumbers('المجموع: 2 400 دج\n- 1 × Satin dress (red) : 1 214 000 دج')).toBe('المجموع: 2400 دج\n- 1 × Satin dress (red) : 1214000 دج');
    expect(bidiSafeNumbers('الهاتف 0661 23 45 67')).toBe('الهاتف 0661234567');
    expect(bidiSafeNumbers('- 2 × T-Shirt')).toBe('- 2 × T-Shirt');
  });
  it('a French or Latin-script text is unchanged; running twice changes nothing more', () => {
    expect(bidiSafeNumbers('Total : 14 000 DA')).toBe('Total : 14 000 DA');
    expect(bidiSafeNumbers('Mlih, 2 T-Shirt b 1 500 DA')).toBe('Mlih, 2 T-Shirt b 1 500 DA');
    const once = bidiSafeNumbers('بـ 2 000 دج');
    expect(bidiSafeNumbers(once)).toBe(once);
  });
});

describe('amounts of a product card (06/12, PV-DJABER-01 R6: the price line reversed on Messenger in an Arabic conversation)', () => {
  it('arabicAmount: the digits without inner space, a no-break space, « دج » — as the texts of an Arabic conversation are sent', () => {
    expect(arabicAmount(5200)).toBe('5200\u00a0دج');
    expect(arabicAmount(1214000)).toBe('1214000\u00a0دج');
    expect(arabicAmount(0)).toBe('0\u00a0دج');
    // the same form as a text: « 5 200 دج » once its number spaces are removed
    expect(bidiSafeNumbers('5\u00a0200\u00a0دج')).toBe(arabicAmount(5200));
  });
  it('hasArabic: Arabic letters anywhere in the line', () => {
    expect(hasArabic('صورة 1/3')).toBe(true);
    expect(hasArabic('S · M · أحمر')).toBe(true);
    expect(hasArabic('Photo 1/3 · S · M')).toBe(false);
    expect(hasArabic('')).toBe(false);
  });
  it('bidiSafeAmounts: in a text with Arabic letters, a number followed by its currency becomes « N دج »', () => {
    expect(bidiSafeAmounts('عرض 2 000 DA')).toBe('عرض 2000\u00a0دج');
    expect(bidiSafeAmounts('عرض 2\u00a0000\u00a0DA فقط')).toBe('عرض 2000\u00a0دج فقط');
    expect(bidiSafeAmounts('باك 1 214 000 دج')).toBe('باك 1214000\u00a0دج');
    expect(bidiSafeAmounts('باك 500DA')).toBe('باك 500\u00a0دج');
  });
  it('bidiSafeAmounts: the other numbers of the text, and a text in Latin letters, are not touched; twice changes nothing more', () => {
    expect(bidiSafeAmounts('ايفون 12 256 جيغا')).toBe('ايفون 12 256 جيغا');
    expect(bidiSafeAmounts('قميص DAKAR 12')).toBe('قميص DAKAR 12');
    expect(bidiSafeAmounts('Pack promo 2 000 DA')).toBe('Pack promo 2 000 DA');
    const once = bidiSafeAmounts('عرض 2 000 DA');
    expect(bidiSafeAmounts(once)).toBe(once);
  });
});
