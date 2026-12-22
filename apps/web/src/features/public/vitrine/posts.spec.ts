import { MESSAGES } from '@djaber/shared';
import { describe, expect, it } from 'vitest';
import { IMPORT_STEP, POSTS, POST_STEPS, SUMMARY_STEP, postAt, summary } from './posts';

describe('vitrine section 2: the page becomes the shop (15-vitrine §3)', () => {
  it('reads the posts one by one, all of them before the summary', () => {
    expect(POST_STEPS).toHaveLength(IMPORT_STEP + 1);
    for (let step = 1; step <= POSTS.length; step++) expect(POSTS.filter((_, i) => postAt(i, step) === 'reading')).toHaveLength(1);
    expect(POSTS.every((_, i) => postAt(i, 0) === 'waiting')).toBe(true);
    expect(POSTS.every((_, i) => postAt(i, SUMMARY_STEP) === 'read')).toBe(true);
  });

  it('counts like the real analysis: a post without product is not detected, only complete new products are imported', () => {
    expect(summary()).toEqual({ posts: 8, detected: 7, ready: 5, noPrice: 1, exists: 1 });
    for (const p of POSTS) expect(p.price === null, p.id).toBe(p.result === 'noPrice' || p.result === 'skipped');
  });

  it('the price of a card is the one written in the post, in every language', () => {
    for (const locale of ['fr', 'ar', 'en'] as const) {
      const m = MESSAGES[locale] as Record<string, string>;
      for (const p of POSTS) {
        const caption = m[`public.vitrine.page.post.${p.id}`]!;
        const amount = /([\d\s\u00a0]+)[\s\u00a0\u2069]*(?:DA|da|دج)/.exec(caption)?.[1]?.replace(/\D/g, '');
        if (p.result === 'new') expect(amount, p.id).toBe(String(p.price));
        else expect(amount, p.id).toBeUndefined();
        if (p.result !== 'skipped') expect(m[`public.vitrine.page.product.${p.id}`], p.id).toBeTruthy();
      }
    }
  });
});
