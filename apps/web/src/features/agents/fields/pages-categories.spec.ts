// ROL-027 (workflow test 20/12; client rows 60 / 61 / 69, PV-01 R7): the agent screens say « one page = one agent » AND
// what the agent sells on its pages — its catalogue, so its categories. Texts only; this guards their wording.
import { getMessages } from '@djaber/shared';
import { describe, expect, it } from 'vitest';

const KEYS = ['agents.catalog.pages', 'agents.channels.categories'];

describe('ROL-027 — pages and categories explained on the agent screens', () => {
  it.each(KEYS)('%s: one sentence speaks of pages AND categories, and says what to do for several categories on one page', (key) => {
    const fr = getMessages('fr')[key]!;
    // a sentence as a reader takes it: up to the next full stop, colon, question or exclamation mark
    const sentences = fr.split(/(?<=[.!?:])\s+/);
    expect(sentences.some((s) => /\bpages?\b/i.test(s) && /catégor/i.test(s))).toBe(true);
    expect(fr).toContain("donnez-les toutes à l'agent de cette page");
  });

  it.each(KEYS)('%s exists in Arabic and English, different from the French', (key) => {
    const fr = getMessages('fr')[key];
    for (const locale of ['ar', 'en'] as const) {
      const text = getMessages(locale)[key];
      expect(text).toBeTruthy();
      expect(text).not.toBe(fr);
    }
    expect(getMessages('en')[key]).toMatch(/categories/);
    expect(getMessages('ar')[key]).toMatch(/فئات/);
  });
});
