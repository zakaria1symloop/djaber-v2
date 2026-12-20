// ADM-06 calculator fields (tester log UX-125): the same limits as `AiPricingSimulateSchema`, told on the field itself; a value is
// never changed silently (a minus sign kept as typed, tokens and margin are whole numbers).
// UX-160 (QA 10/12): the credits of an action (text, photo, voice note) are typed here too — a pricing version is the only way to change
// what shops pay, and no screen let anyone type them.
export type CalcForm = { usdToDzd: string; creditPriceDzd: string; avgTokensPerMessage: string; targetMarginPct: string; text: string; image: string; voice: string };
export type CalcError = { key: 'validation.required' | 'validation.invalid' | 'validation.range' | 'admin.ai.calc.wholeNumber'; min?: string; max?: string };

const LIMITS: Record<keyof CalcForm, { min: number; max: number; minLabel: string; int: boolean; aboveZero?: boolean }> = {
  usdToDzd: { min: 0, max: 10_000, minLabel: '0,01', int: false, aboveZero: true },
  creditPriceDzd: { min: 0, max: 10_000, minLabel: '0,01', int: false, aboveZero: true },
  avgTokensPerMessage: { min: 1, max: 1_000_000, minLabel: '1', int: true },
  targetMarginPct: { min: 0, max: 99, minLabel: '0', int: true },
  text: { min: 0, max: 100, minLabel: '0', int: true },
  image: { min: 0, max: 100, minLabel: '0', int: true },
  voice: { min: 0, max: 100, minLabel: '0', int: true },
};

/** `1 800`, `0,9`, `0.9` ⇒ number; anything else (empty, two separators, a letter) ⇒ null. */
export const calcNumber = (v: string): number | null => {
  const s = v.replace(/[\s  ]/g, '').replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
};

export const calcErrors = (form: CalcForm): Partial<Record<keyof CalcForm, CalcError>> => {
  const out: Partial<Record<keyof CalcForm, CalcError>> = {};
  for (const k of Object.keys(LIMITS) as (keyof CalcForm)[]) {
    const l = LIMITS[k];
    if (!form[k].trim()) {
      out[k] = { key: 'validation.required' };
      continue;
    }
    const n = calcNumber(form[k]);
    // U125 (09/12): a decimal where a whole number is expected says so (« Invalid value » did not)
    if (n !== null && l.int && !Number.isInteger(n)) out[k] = { key: 'admin.ai.calc.wholeNumber' };
    else if (n === null) out[k] = { key: 'validation.invalid' };
    else if (n < l.min || n > l.max || (l.aboveZero && n === 0)) out[k] = { key: 'validation.range', min: l.minLabel, max: String(l.max).replace(/\B(?=(\d{3})+$)/g, ' ') };
  }
  return out;
};
