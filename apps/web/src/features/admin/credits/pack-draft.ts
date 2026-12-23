// ADM-15 pack window — the name of a pack in the three languages (`CreditPack.name` is a localized JSON, 03 §28 PCK-01).
import type { CreditPackAdminDto } from '@djaber/shared';

export type PackNames = { fr: string; ar: string; en: string };

/**
 * The names the window opens with: what is stored, language by language (a pack made when the window had one field has
 * French only). The French name is the stored one, never the name as displayed (« 500 crédits » reads « 500 credits » in
 * English without being stored so).
 */
export const packNamesOf = (pack: Pick<CreditPackAdminDto, 'name' | 'nameI18n'> | null): PackNames => ({
  fr: pack?.nameI18n?.fr || pack?.name || '',
  ar: pack?.nameI18n?.ar ?? '',
  en: pack?.nameI18n?.en ?? '',
});

/**
 * What is sent: French always; Arabic and English only when filled — an empty one is read in French by its readers
 * (fix 22/12, tester point 48: the window sent `{ fr }` alone, so saving a pack erased its Arabic and English names).
 */
export const toPackName = (n: PackNames): { fr: string; ar?: string; en?: string } => ({
  fr: n.fr.trim(),
  ...(n.ar.trim() ? { ar: n.ar.trim() } : {}),
  ...(n.en.trim() ? { en: n.en.trim() } : {}),
});
