import { describe, expect, it } from 'vitest';
import { onboardingPreviewCards, pickText, presetPreviewCard, presetPreviewStatus, shownToMerchants } from './preview-logic';

const row = (key: string, o: Partial<{ fr: string; ar: string; en: string; badge: 'recommended' | 'popular' | 'beta' | null; status: 'draft' | 'published' | 'archived'; currentVersion: number; sortOrder: number; archivedAt: string | null }> = {}) => ({
  key,
  name: { fr: o.fr ?? key, ar: o.ar ?? '', en: o.en ?? '' },
  tagline: { fr: `accroche ${key}`, ar: '', en: '' },
  badge: o.badge ?? null,
  status: o.status ?? ('published' as const),
  currentVersion: o.currentVersion ?? 1,
  sortOrder: o.sortOrder ?? 0,
  archivedAt: o.archivedAt ?? null,
});

describe('ADM-07 « Aperçu onboarding »: the cards a new merchant is shown', () => {
  it('keeps only what the merchant route serves: published, not archived, with a published version', () => {
    expect(shownToMerchants(row('a'))).toBe(true);
    expect(shownToMerchants(row('a', { status: 'draft', currentVersion: 0 }))).toBe(false);
    expect(shownToMerchants(row('a', { status: 'archived', archivedAt: '2026-12-01T00:00:00Z' }))).toBe(false);
    expect(shownToMerchants(row('a', { currentVersion: 0 }))).toBe(false);
  });

  it('shows the four official presets first, then the list order, four cards at most, with the merchant’s own rule for « recommandé »', () => {
    const rows = [row('test-interne', { sortOrder: 0 }), row('reponse-express', { sortOrder: 1 }), row('vendeur-pro', { sortOrder: 2, badge: 'recommended' }), row('brouillon', { status: 'draft', currentVersion: 0, sortOrder: 3 }), row('service-client', { sortOrder: 4 }), row('conseiller-produit', { sortOrder: 5 })];
    const { cards, fallback } = onboardingPreviewCards(rows, 'fr');
    expect(fallback).toBe(false);
    expect(cards.map((c) => c.key)).toEqual(['vendeur-pro', 'service-client', 'conseiller-produit', 'reponse-express']);
    expect(cards.filter((c) => c.recommended).map((c) => c.key)).toEqual(['vendeur-pro']);
    expect(cards.every((c) => c.live)).toBe(true);
  });

  it('reads the names in the reader’s language and falls back to French', () => {
    const { cards } = onboardingPreviewCards([row('vendeur-pro', { fr: 'Vendeur Pro', ar: 'بائع محترف' })], 'ar');
    expect(cards[0]?.name).toBe('بائع محترف');
    expect(cards[0]?.tagline).toBe('accroche vendeur-pro');
    expect(pickText({ fr: 'Bonjour', en: '  ' }, 'en')).toBe('Bonjour');
    expect(pickText(null, 'fr')).toBe('');
  });

  it('falls back to the four default cards when nothing is published, and says so', () => {
    const { cards, fallback } = onboardingPreviewCards([row('a', { status: 'draft', currentVersion: 0 })], 'fr');
    expect(fallback).toBe(true);
    expect(cards).toHaveLength(4);
    expect(cards.every((c) => !c.live)).toBe(true);
  });

  it('builds the card of one preset whatever its status, with the sentence that says whether merchants are offered it', () => {
    const draft = row('nouveau', { fr: 'Nouveau', status: 'draft', currentVersion: 0, badge: 'recommended' });
    expect(presetPreviewCard(draft, 'fr')).toMatchObject({ key: 'nouveau', name: 'Nouveau', recommended: true, staticKey: null });
    expect(presetPreviewStatus(draft)).toBe('draft');
    expect(presetPreviewStatus(row('a'))).toBe('published');
    expect(presetPreviewStatus(row('a', { status: 'archived', archivedAt: '2026-12-01T00:00:00Z' }))).toBe('archived');
  });
});
