import { describe, expect, it } from 'vitest';
import { calcErrors, calcNumber } from './calculator';

const ok = { usdToDzd: '135', creditPriceDzd: '0,9', avgTokensPerMessage: '1 800', targetMarginPct: '60', text: '1', image: '5', voice: '3' };

describe('credit price calculator fields (UX-125)', () => {
  it('reads what people type, refuses the rest', () => {
    expect(['0,9', '0.9', '1 800', '-5', '', '1,2,3', '12a', '.5'].map(calcNumber)).toEqual([0.9, 0.9, 1800, -5, null, null, null, null]);
  });
  it('good values ⇒ no error; limits included', () => {
    expect(calcErrors(ok)).toEqual({});
    expect(calcErrors({ ...ok, usdToDzd: '10000', avgTokensPerMessage: '1', targetMarginPct: '0' })).toEqual({});
    expect(calcErrors({ ...ok, targetMarginPct: '99' })).toEqual({});
  });
  it.each([
    ['usdToDzd', '0', 'validation.range'],
    ['usdToDzd', '999999999999', 'validation.range'],
    ['usdToDzd', '-135', 'validation.range'],
    ['creditPriceDzd', '0', 'validation.range'],
    ['avgTokensPerMessage', '0', 'validation.range'],
    ['avgTokensPerMessage', '1800,5', 'admin.ai.calc.wholeNumber'],
    ['avgTokensPerMessage', '12abc', 'validation.invalid'],
    ['targetMarginPct', '100', 'validation.range'],
    ['targetMarginPct', '150', 'validation.range'],
    ['targetMarginPct', '', 'validation.required'],
    ['targetMarginPct', '60,7', 'admin.ai.calc.wholeNumber'],
    // UX-160: the credits charged per action are typed here
    ['text', '1,5', 'admin.ai.calc.wholeNumber'],
    ['image', '101', 'validation.range'],
    ['voice', '', 'validation.required'],
  ] as const)('%s = « %s » ⇒ %s on that field only', (k, v, key) => {
    const e = calcErrors({ ...ok, [k]: v });
    expect(Object.keys(e)).toEqual([k]);
    expect(e[k]?.key).toBe(key);
  });
});
