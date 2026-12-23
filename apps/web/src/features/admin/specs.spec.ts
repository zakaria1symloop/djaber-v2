// /admin/cms (ADM-08): one tab per type that can be created (22/12 — « Pages » was offered by the create dialog and by the
// API, and listed under no tab). The tabs and the dialog read `CMS_TYPES`.
import { CmsTypeValues } from '@djaber/shared';
import { describe, expect, it } from 'vitest';
import { CMS_LIST, CMS_TYPES } from './specs';

describe('CMS types', () => {
  it('every type the API creates has its tab, « Pages » included', () => {
    expect([...CMS_TYPES].sort()).toEqual([...CmsTypeValues].sort());
    expect(CMS_TYPES).toContain('page');
  });
  it('the tabs the URL accepts are the same list (`?tab=page` is kept)', () => {
    expect(CMS_LIST.tabs).toEqual([...CMS_TYPES]);
  });
  it('« Annonces » stays the first tab (the default one)', () => {
    expect(CMS_TYPES[0]).toBe('announcement');
  });
});
