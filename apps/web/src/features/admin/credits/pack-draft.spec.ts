// ADM-15 pack window (fix 22/12, tester point 48): the three names of a pack are read, kept and sent.
import type { CreditPackAdminDto } from '@djaber/shared';
import { describe, expect, it } from 'vitest';
import { packNamesOf, toPackName } from './pack-draft';

const pack = (name: string, nameI18n: { fr: string; ar: string; en: string }) => ({ name, nameI18n }) as Pick<CreditPackAdminDto, 'name' | 'nameI18n'>;

describe('pack names', () => {
  it('a new pack opens with three empty names', () => {
    expect(packNamesOf(null)).toEqual({ fr: '', ar: '', en: '' });
  });

  it('an existing pack opens with what is stored in each language', () => {
    expect(packNamesOf(pack('Pack Boutique', { fr: 'Pack Boutique', ar: 'باقة المتجر', en: 'Shop pack' }))).toEqual({ fr: 'Pack Boutique', ar: 'باقة المتجر', en: 'Shop pack' });
  });

  it('the French field holds the stored name, not the name as displayed to an English-speaking admin', () => {
    expect(packNamesOf(pack('500 credits', { fr: '500 crédits', ar: '', en: '' }))).toEqual({ fr: '500 crédits', ar: '', en: '' });
  });

  it('saving without touching the names sends the three of them back: nothing is erased', () => {
    const stored = { fr: 'Pack Boutique', ar: 'باقة المتجر', en: 'Shop pack' };
    expect(toPackName(packNamesOf(pack('Pack Boutique', stored)))).toEqual(stored);
  });

  it('an empty Arabic or English name is not sent (its readers get the French name); spaces are trimmed', () => {
    expect(toPackName({ fr: '  Pack Boutique ', ar: '   ', en: '' })).toEqual({ fr: 'Pack Boutique' });
    expect(toPackName({ fr: 'Pack Boutique', ar: ' باقة المتجر ', en: '' })).toEqual({ fr: 'Pack Boutique', ar: 'باقة المتجر' });
  });
});
