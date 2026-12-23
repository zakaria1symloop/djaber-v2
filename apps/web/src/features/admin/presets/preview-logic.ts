// ADM-07 « Aperçu onboarding » / row « Aperçu » — what a merchant is shown, computed from the admin list. The cards are built
// by the merchant's own function (`presetCards`, onboarding step 4) from the same rows the merchant route gives
// (`GET /agents/presets`: published, not archived, with a published version, by `sortOrder`), so the preview cannot drift.
import type { AgentPresetAdminDto } from '@djaber/shared';
import { presetCards, staticOf, type PresetCard } from '@/features/onboarding/presets';

export type PreviewLocale = 'fr' | 'ar' | 'en';
type Row = Pick<AgentPresetAdminDto, 'key' | 'name' | 'tagline' | 'badge' | 'status' | 'currentVersion' | 'sortOrder' | 'archivedAt'>;

/** The text of the reader's language, else the French one (`I18nService.pick` on the server). */
export const pickText = (v: Partial<Record<PreviewLocale, string | null>> | null | undefined, locale: PreviewLocale): string => {
  const own = v?.[locale]?.trim();
  return own || v?.fr?.trim() || '';
};

/** A preset the merchant route returns: published, not archived, with a published version. */
export const shownToMerchants = (p: Pick<Row, 'status' | 'currentVersion' | 'archivedAt'>): boolean => p.status === 'published' && !p.archivedAt && p.currentVersion > 0;

/** The cards of onboarding step 4 for a new merchant reading in `locale`; the four default cards when nothing is published. */
export function onboardingPreviewCards(rows: Row[], locale: PreviewLocale): { cards: PresetCard[]; fallback: boolean } {
  const served = rows
    .filter(shownToMerchants)
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((p) => ({ key: p.key, name: pickText(p.name, locale), tagline: pickText(p.tagline, locale) || null, badge: p.badge }));
  return { cards: presetCards(served), fallback: served.length === 0 };
}

/** The card of one preset, whatever its status (row « Aperçu »). */
export function presetPreviewCard(p: Row, locale: PreviewLocale): PresetCard {
  return { key: p.key, staticKey: staticOf(p.key), name: pickText(p.name, locale) || null, tagline: pickText(p.tagline, locale) || null, recommended: p.badge === 'recommended', live: true };
}

/** Which sentence says whether merchants are offered this preset. */
export const presetPreviewStatus = (p: Pick<Row, 'status' | 'currentVersion' | 'archivedAt'>): 'published' | 'draft' | 'archived' =>
  p.status === 'archived' || p.archivedAt ? 'archived' : shownToMerchants(p) ? 'published' : 'draft';
