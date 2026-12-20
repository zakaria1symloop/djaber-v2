// QA 10/12 (super admin), UX-158 / UX-159: the « Diff » check read « 0 characters changed » for an Arabic text or a tone; « {{prix}} » and
// « {{Prénom}} » passed the variables check.
import { unknownPresetVariables } from '@djaber/shared';
import { presetDiff } from './presets.service';

const loc = (systemPrompt = '', name = '', tagline = '') => ({ name, tagline, systemPrompt });
const version = (fr: string, ar = '', config: Record<string, unknown> = {}) => ({ locales: { fr: loc(fr), ar: loc(ar), en: loc() }, config });

describe('presetDiff', () => {
  it('counts the changed characters of every language, not a difference of length', () => {
    expect(presetDiff(version('Tu es poli'), version('Tu es poli'))).toEqual({ changedChars: 0, changedSettings: 0 });
    expect(presetDiff(version('Tu es doux'), version('Tu es poli')).changedChars).toBe(4);
    expect(presetDiff(version('Tu es poli', 'أنت بائع'), version('Tu es poli')).changedChars).toBe(8);
  });
  it('counts the settings that change', () => {
    expect(presetDiff(version('x', '', { tone: 'friendly', emojis: 'none' }), version('x', '', { tone: 'formal', emojis: 'none' }))).toEqual({ changedChars: 0, changedSettings: 1 });
    expect(presetDiff(version('x', '', { tone: 'friendly' }), version('x')).changedSettings).toBe(1);
  });
});

describe('unknownPresetVariables', () => {
  it('names what Djaber does not know, as typed', () => {
    expect(unknownPresetVariables('Bonjour {{shop_name}}, {{ catalog }} {{prix}} {{Prénom}} {{prix}}')).toEqual(['prix', 'Prénom']);
    expect(unknownPresetVariables('Rien')).toEqual([]);
  });
});
