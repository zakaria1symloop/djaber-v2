/**
 * UX-141 (03/12): the downloaded file is named in the language of the person who asked for it — an English screen saved
 * « commandes-2026-12-03.csv ». The export sources keep their French stem (`commandes-…`, `produits-…`); the job names
 * the file in the job's locale here, in one place. A stem without a translation stays as it is.
 */
const WORDS: Record<string, { en: string; ar: string }> = {
  commandes: { en: 'orders', ar: 'الطلبات' },
  produits: { en: 'products', ar: 'المنتجات' },
  mouvements: { en: 'stock-movements', ar: 'حركات-المخزون' },
  clients: { en: 'clients', ar: 'الزبائن' },
  livraisons: { en: 'deliveries', ar: 'التوصيلات' },
  caisse: { en: 'cash', ar: 'الصندوق' },
  achats: { en: 'purchases', ar: 'المشتريات' },
  ventes: { en: 'sales', ar: 'المبيعات' },
  credits: { en: 'credits', ar: 'الأرصدة' },
  debut: { en: 'start', ar: 'البداية' },
};

export const localFileName = (stem: string, locale: 'fr' | 'ar' | 'en'): string => {
  if (locale === 'fr') return stem;
  return stem
    .split('-')
    .map((part) => WORDS[part]?.[locale] ?? part)
    .join('-');
};
