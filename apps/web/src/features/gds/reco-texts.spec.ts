// /recommendations — the sentence of a finished generation (client point 8, 21/12) and the wait of the 10-minute
// cooldown (PGR-014), read from the real catalogues in French, Arabic and English.
import { getMessages } from '@djaber/shared';
import { describe, expect, it } from 'vitest';
import { makeT } from '@/lib/format-message';
import { crossJobDoneText, recoRateLimitedText, recoWaitText, stockJobDoneText } from './reco-texts';

const fr = makeT('fr', getMessages('fr'));
const ar = makeT('ar', getMessages('ar'));
const en = makeT('en', getMessages('en'));

describe('client point 8: the banner of a finished stock-advice generation', () => {
  it('says how many cards were created, updated and expired — never « paires obsolètes retirées »', () => {
    const text = stockJobDoneText(fr, { created: 3, updated: 5, removed: 0, expired: 2 });
    expect(text).toBe("3 recommandations générées · 5 mises à jour · 2 expirées, déplacées dans l'historique.");
    expect(text).not.toMatch(/paires|retirées/);
    expect(stockJobDoneText(fr, { created: 0, updated: 1, removed: 0, expired: 1 })).toBe("0 recommandations générées · 1 mise à jour · 1 expirée, déplacée dans l'historique.");
    expect(stockJobDoneText(fr, { created: 2, updated: 0, removed: 0, expired: 0 })).toBe('2 recommandations générées · 0 mise à jour · aucune expirée.');
  });
  it('a result without counts (job of an older version, result not loaded) reads as zeros', () => {
    expect(stockJobDoneText(fr, null)).toBe('0 recommandations générées · 0 mise à jour · aucune expirée.');
    expect(stockJobDoneText(fr, { created: 4, updated: 1, removed: 0 })).toBe('4 recommandations générées · 1 mise à jour · aucune expirée.');
  });
  it('English and Arabic carry the same three figures', () => {
    expect(stockJobDoneText(en, { created: 3, updated: 5, expired: 2 })).toBe('3 recommendations generated · 5 updated · 2 expired, moved to the history.');
    expect(stockJobDoneText(en, { created: 3, updated: 5, expired: 0 })).toBe('3 recommendations generated · 5 updated · none expired.');
    expect(stockJobDoneText(ar, { created: 3, updated: 5, expired: 2 })).toBe('وُلّدت 3 توصية · حُدّثت 5 · انتهت صلاحية 2 ونُقلت إلى السجلّ.');
    expect(stockJobDoneText(ar, { created: 3, updated: 5, expired: 0 })).toBe('وُلّدت 3 توصية · حُدّثت 5 · لم تنتهِ صلاحية أي توصية.');
  });
  it('the cross-sell banner keeps its wording (pairs created / stale pairs removed)', () => {
    expect(crossJobDoneText(fr, { created: 4, updated: 2, removed: 1 })).toBe('4 recommandations générées · 1 paires obsolètes retirées.');
    expect(crossJobDoneText(fr, null)).toBe('0 recommandations générées · 0 paires obsolètes retirées.');
    expect(crossJobDoneText(en, { created: 4, removed: 1 })).toBe('4 recommendations generated · 1 stale pairs removed.');
  });
});

describe('PGR-014: the wait of the regeneration cooldown has its unit', () => {
  it('minutes rounded up from one minute, seconds under it', () => {
    expect(recoWaitText(fr, 599)).toBe('10 min');
    expect(recoWaitText(fr, 600)).toBe('10 min');
    expect(recoWaitText(fr, 61)).toBe('2 min');
    expect(recoWaitText(fr, 60)).toBe('1 min');
    expect(recoWaitText(fr, 59)).toBe('59 s');
    expect(recoWaitText(fr, 0.4)).toBe('1 s');
    expect(recoWaitText(fr, Number.NaN)).toBe('1 s');
  });
  it('the unit follows the language, digits stay Latin', () => {
    expect(recoWaitText(en, 599)).toBe('10 min');
    expect(recoWaitText(en, 45)).toBe('45 s');
    expect(recoWaitText(ar, 599)).toBe('10 د');
    expect(recoWaitText(ar, 45)).toBe('45 ث');
  });
  it('the refusal sentence never shows bare seconds: toast and greyed button read the same on both views', () => {
    expect(recoRateLimitedText(fr, 599)).toBe('Régénération possible dans 10 min (1 fois / 10 min).');
    expect(recoRateLimitedText(fr, 45)).toBe('Régénération possible dans 45 s (1 fois / 10 min).');
    expect(recoRateLimitedText(en, 599)).toBe('Regeneration possible in 10 min (1 per 10 min).');
    expect(recoRateLimitedText(ar, 599)).toBe('إعادة التوليد ممكنة بعد 10 د (مرة كل 10 د).');
    for (const t of [fr, en, ar]) expect(recoRateLimitedText(t, 599)).not.toMatch(/599/);
    // the form the workflow case PGR-014 notes as the defect: « dans 598 (1 fois / 10 min) »
    expect(recoRateLimitedText(fr, 598)).not.toMatch(/dans \d+ \(/);
  });
});
