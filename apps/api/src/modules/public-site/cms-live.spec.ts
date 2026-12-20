// ADM-08 — the text readers see while a draft of a published entry is being written.
import { liveTexts, snapshotTexts } from './cms-live';

const row = (locale: 'fr' | 'ar' | 'en', status: 'published' | 'draft' | 'missing', title = `row ${locale}`) => ({ locale, title, body: 'corps', status });

describe('cms live text', () => {
  it('a published row is the live text; a row changed since is read from the snapshot of the current version', () => {
    const versions = [
      { version: 1, snapshot: { locales: [{ locale: 'fr', title: 'v1', body: 'b' }] } },
      { version: 2, snapshot: { locales: [{ locale: 'fr', title: 'v2 fr', body: 'b' }, { locale: 'ar', title: 'v2 ar', body: 'b' }] } },
    ];
    expect(liveTexts({ currentVersion: 2, versions, locales: [row('fr', 'draft', 'brouillon'), row('ar', 'published')] })).toEqual([
      { locale: 'ar', title: 'row ar', body: 'corps' },
      { locale: 'fr', title: 'v2 fr', body: 'b' },
    ]);
  });

  it('a locale never published has no live text', () => {
    const versions = [{ version: 1, snapshot: { locales: [{ locale: 'fr', title: 'a', body: 'b' }, { locale: 'ar', title: '', body: '' }] } }];
    expect(liveTexts({ currentVersion: 1, versions, locales: [row('fr', 'published'), row('ar', 'draft')] }).map((x) => x.locale)).toEqual(['fr']);
  });

  it('reads the seed format of a snapshot and survives an empty one', () => {
    expect(snapshotTexts({ title: { fr: 'T' }, body: { fr: 'B' } })).toEqual([{ locale: 'fr', title: 'T', body: 'B' }]);
    expect(snapshotTexts(null)).toEqual([]);
  });
});
