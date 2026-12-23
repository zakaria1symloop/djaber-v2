// Agent presets (ADM-07): the languages a version needs to be published — French AND Arabic, English may stay empty
// (03 AGV-08, 04 §18, AT-AGV-09). Before 22/12 the code asked French only.
import { describe, expect, it } from 'vitest';
import { PRESET_REQUIRED_LOCALES, presetBlockingLocales } from './admin';

describe('preset publication: required languages', () => {
  it('French and Arabic are required', () => {
    expect([...PRESET_REQUIRED_LOCALES]).toEqual(['fr', 'ar']);
  });
  it('names the required languages that are empty, French first', () => {
    expect(presetBlockingLocales(['fr', 'ar', 'en'])).toEqual(['fr', 'ar']);
    expect(presetBlockingLocales(['en', 'ar'])).toEqual(['ar']);
    expect(presetBlockingLocales(['fr'])).toEqual(['fr']);
  });
  it('a missing English prompt alone does not block (it falls back to French)', () => {
    expect(presetBlockingLocales(['en'])).toEqual([]);
    expect(presetBlockingLocales([])).toEqual([]);
  });
});
