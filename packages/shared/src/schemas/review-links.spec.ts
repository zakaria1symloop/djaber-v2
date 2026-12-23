// PV-DJABER-02 D12 (22/12) — the three links of « review Djaber » (platform setting `review_links`): an https address or empty.
import { describe, expect, it } from 'vitest';
import { REVIEW_LINK_MAX, ReviewLinksSchema, SETTING_KEYS, SETTING_SCHEMAS, isHttpsLink, reviewLinksSet } from './admin-ops';

const fieldsOf = (input: unknown) => {
  const r = ReviewLinksSchema.safeParse(input);
  return r.success ? {} : Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message]));
};
const FB = 'https://www.facebook.com/djaber.ai/reviews';
const ANDROID = 'https://play.google.com/store/apps/details?id=ai.djaber.app';
const IOS = 'https://apps.apple.com/dz/app/djaber/id6471234567';

describe('review links of Djaber (D12)', () => {
  it('is one of the settings the admin saves with `PUT /admin/settings/:key`', () => {
    expect(SETTING_KEYS).toContain('review_links');
    expect(SETTING_SCHEMAS.review_links).toBe(ReviewLinksSchema);
  });

  it('three https links are kept as typed, spaces around them removed', () => {
    expect(ReviewLinksSchema.parse({ facebookUrl: ` ${FB} `, androidUrl: ANDROID, iosUrl: IOS })).toEqual({ facebookUrl: FB, androidUrl: ANDROID, iosUrl: IOS });
  });

  it('an empty link is allowed — one, two or the three; a link left out is empty', () => {
    expect(ReviewLinksSchema.parse({ facebookUrl: '', androidUrl: '', iosUrl: '' })).toEqual({ facebookUrl: '', androidUrl: '', iosUrl: '' });
    expect(ReviewLinksSchema.parse({ facebookUrl: FB, androidUrl: '   ', iosUrl: '' })).toEqual({ facebookUrl: FB, androidUrl: '', iosUrl: '' });
    expect(ReviewLinksSchema.parse({})).toEqual({ facebookUrl: '', androidUrl: '', iosUrl: '' });
  });

  it('anything that is not an https address is refused under its own field', () => {
    expect(fieldsOf({ facebookUrl: 'http://facebook.com/djaber', androidUrl: ANDROID, iosUrl: IOS })).toEqual({ facebookUrl: 'validation.url' });
    expect(fieldsOf({ facebookUrl: FB, androidUrl: 'play.google.com/store', iosUrl: 'pas un lien' })).toEqual({ androidUrl: 'validation.url', iosUrl: 'validation.url' });
    expect(fieldsOf({ facebookUrl: 'https://', androidUrl: 'https://localhost', iosUrl: 'javascript:alert(1)' })).toEqual({ facebookUrl: 'validation.url', androidUrl: 'validation.url', iosUrl: 'validation.url' });
    expect(fieldsOf({ facebookUrl: 'https://facebook.com/a b', androidUrl: 'https://user:pass@play.google.com/x', iosUrl: 42 })).toEqual({ facebookUrl: 'validation.url', androidUrl: 'validation.url', iosUrl: 'validation.url' });
  });

  it(`a link stops at ${REVIEW_LINK_MAX} characters; an unknown field is refused`, () => {
    const at = `https://djaber.ai/${'a'.repeat(REVIEW_LINK_MAX - 'https://djaber.ai/'.length)}`;
    expect(at).toHaveLength(REVIEW_LINK_MAX);
    expect(fieldsOf({ facebookUrl: at })).toEqual({});
    expect(fieldsOf({ facebookUrl: `${at}a` })).toEqual({ facebookUrl: 'validation.length' });
    expect(ReviewLinksSchema.safeParse({ facebookUrl: FB, tiktokUrl: 'https://tiktok.com/@djaber' }).success).toBe(false);
  });

  it('isHttpsLink', () => {
    for (const ok of [FB, ANDROID, IOS, 'HTTPS://Djaber.ai']) expect([ok, isHttpsLink(ok)]).toEqual([ok, true]);
    for (const bad of ['', 'https://', 'http://djaber.ai', 'ftp://djaber.ai', 'djaber.ai', 'https://djaber', 'https://djaber.ai/a b', ' https://djaber.ai']) expect([bad, isHttpsLink(bad)]).toEqual([bad, false]);
  });

  it('reviewLinksSet: the links that are set, Facebook page then Android app then iOS app; an empty or unreadable one is left out', () => {
    expect(reviewLinksSet({ facebookUrl: FB, androidUrl: ANDROID, iosUrl: IOS })).toEqual([{ key: 'facebookUrl', url: FB }, { key: 'androidUrl', url: ANDROID }, { key: 'iosUrl', url: IOS }]);
    expect(reviewLinksSet({ iosUrl: IOS, facebookUrl: '', androidUrl: ' ' })).toEqual([{ key: 'iosUrl', url: IOS }]);
    expect(reviewLinksSet({ facebookUrl: '', androidUrl: '', iosUrl: '' })).toEqual([]);
    for (const nothing of [null, undefined, 'x', 3, [], {}]) expect(reviewLinksSet(nothing)).toEqual([]);
    // a value written by hand in the store (not through the form) never reaches a customer unless it is an https link
    expect(reviewLinksSet({ facebookUrl: 'http://facebook.com/djaber', androidUrl: 12, iosUrl: `https://djaber.ai/${'a'.repeat(REVIEW_LINK_MAX)}` })).toEqual([]);
  });
});
