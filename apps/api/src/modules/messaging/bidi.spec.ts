import { bidiSafeNumbers } from './bidi';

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
