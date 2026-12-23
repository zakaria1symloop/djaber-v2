import { MESSAGES } from '@djaber/shared';
import { describe, expect, it } from 'vitest';
import { IMPORT_STEP, IMPRESSIONS, PAGE_FIGURES, POSTS, PRODUCTS, READY, SCENE_STEPS, TOTAL_STEP, captionParts, foundAt, postAt } from './posts';

describe('vitrine section 3: the page becomes the shop (15-vitrine §3)', () => {
  it('reads the posts one at a time and fills the catalogue as it goes', () => {
    expect(SCENE_STEPS).toHaveLength(IMPORT_STEP + 1);
    for (let step = 1; step <= POSTS.length; step++) expect(POSTS.filter((_, i) => postAt(i, step) === 'read')).toHaveLength(1);
    expect(foundAt(0)).toBe(0);
    expect(foundAt(TOTAL_STEP)).toBe(PRODUCTS.length);
  });

  it('counts like the real analysis: a post without product is skipped, a product without a price is not imported', () => {
    expect([POSTS.length, PRODUCTS.length, READY]).toEqual([9, 8, 7]);
  });

  it('the price of a product is the one marked in its post, in every language; no price in the post, no price on the card', () => {
    for (const locale of ['fr', 'ar', 'en'] as const) {
      const m = MESSAGES[locale] as Record<string, string>;
      for (const p of POSTS) {
        const found = captionParts(m[`public.vitrine.page.post.${p.id}`]!).filter((x) => x.found);
        expect(found, p.id).toHaveLength(!p.product ? 0 : p.price === null ? 1 : 2);
        if (p.price !== null) expect(found[1]!.text.replace(/\D/g, ''), p.id).toBe(String(p.price));
        if (p.product) expect(m[`public.vitrine.page.product.${p.id}`], p.id).toBeTruthy();
      }
    }
  });

  it('the curve of the impressions adds up to the figure beside it', () => {
    expect(IMPRESSIONS).toHaveLength(30);
    expect(IMPRESSIONS.reduce((a, b) => a + b, 0)).toBe(PAGE_FIGURES.impressions);
  });
});
