'use client';
// `/` landing (Figma "PUB — Legal (CMS) · Landing & help · Meta data-deletion status", landing part;
// PUB-04; vitrine redesign: docs/specs/15-vitrine.md, section by section): hero from `CmsEntry(landing)` ("Votre vendeur IA sur Messenger & Instagram", Essai gratuit · Voir une démo),
// delivery, the plans of `GET /plans`, the page analysis, stock, the 6 feature blocks of `CmsEntry(features)` (one `## ` section each). States: published · locale fallback banner · section error (Réessayer).
import type { CmsEntryDto } from '@djaber/shared';
import type { Read } from '@/lib/public-fetch';
import type { PublicPlan } from './logic';
import { FallbackBanner, PreviewBanner } from './shared';
import { DaySection } from './vitrine/day-section';
import { Handover } from './vitrine/handover';
import { Hero } from './vitrine/hero';
import { PageSection } from './vitrine/page-section';
import { PriceSection } from './vitrine/price-section';
import { RoadScene } from './vitrine/road-scene';
import { StockSection } from './vitrine/stock-section';

export function LandingView({ hero, features, plans }: { hero: CmsEntryDto | null; features: Read<CmsEntryDto | null>; plans: Read<PublicPlan[]> }) {
  const fallbackFrom = [hero, features.ok ? features.data : null].find((e) => e?.fallback)?.requestedLocale;
  return (
    <div className="flex w-full flex-col" data-testid="landing">
      {fallbackFrom || hero?.preview ? (
        <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-2 px-4 pt-6">
          {hero?.preview ? <PreviewBanner /> : null}
          {fallbackFrom ? <FallbackBanner requested={fallbackFrom} /> : null}
        </div>
      ) : null}
      {/* the space between two sections, that an object crosses (vitrine/handover.tsx) */}
      <div className="flex w-full flex-col gap-24 pb-24 md:gap-40 md:pb-32">
        <Hero hero={hero} />
        <RoadScene />
        <PriceSection plans={plans} />
        <PageSection />
        <StockSection />
        <DaySection features={features} />
      </div>
      <Handover />
    </div>
  );
}
