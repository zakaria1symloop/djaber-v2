import { MESSAGES } from '@djaber/shared';
import { describe, expect, it } from 'vitest';
import { POSTS, captionParts } from './posts';

describe('vitrine section 2: the page becomes the shop (15-vitrine §3)', () => {
  it('splits a caption into what the AI takes and the rest', () => {
    expect(captionParts('[Sac] dispo, [6200 da]')).toEqual([
      { text: 'Sac', found: true },
      { text: ' dispo, ', found: false },
      { text: '6200 da', found: true },
    ]);
    expect(captionParts('Bonjour')).toEqual([{ text: 'Bonjour', found: false }]);
  });

  it('the price of a product is the one marked in its post, in every language; no price in the post, no price on the card', () => {
    for (const locale of ['fr', 'ar', 'en'] as const) {
      const m = MESSAGES[locale] as Record<string, string>;
      for (const p of POSTS) {
        const found = captionParts(m[`public.vitrine.page.post.${p.id}`]!).filter((x) => x.found);
        expect(found, p.id).toHaveLength(p.price === null ? 1 : 2);
        if (p.price !== null) expect(found[1]!.text.replace(/\D/g, ''), p.id).toBe(String(p.price));
        expect(m[`public.vitrine.page.product.${p.id}`], p.id).toBeTruthy();
      }
    }
  });
});
