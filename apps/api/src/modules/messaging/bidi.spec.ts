import { bidiSafeNumbers } from './bidi';

describe('bidiSafeNumbers (UX-109 / PV-DJABER-01 R6: « 2 000 دج » shown « 0002 » on Messenger)', () => {
  it('an Arabic text gets a left-to-right mark before every space inside a number', () => {
    expect(bidiSafeNumbers('إيه متوفر بـ 2 000 دج.')).toBe('إيه متوفر بـ 2‎ 000 دج.');
    expect(bidiSafeNumbers('المجموع 1 214 000 دج')).toBe('المجموع 1‎ 214‎ 000 دج');
    expect(bidiSafeNumbers('الهاتف 0661 23 45 67')).toBe('الهاتف 0661‎ 23‎ 45‎ 67');
  });
  it('a French or Latin-script text is unchanged; running twice adds nothing', () => {
    expect(bidiSafeNumbers('Total : 14 000 DA')).toBe('Total : 14 000 DA');
    expect(bidiSafeNumbers('Mlih, 2 T-Shirt b 1 500 DA')).toBe('Mlih, 2 T-Shirt b 1 500 DA');
    const once = bidiSafeNumbers('بـ 2 000 دج');
    expect(bidiSafeNumbers(once)).toBe(once);
  });
});
