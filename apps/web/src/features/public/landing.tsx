'use client';
// `/` landing and `/features` (Figma "PUB — Legal (CMS) · Landing & help · Meta data-deletion status", landing part;
// PUB-04; vitrine redesign: docs/specs/15-vitrine.md, section by section): hero from `CmsEntry(landing)` ("Votre vendeur IA sur Messenger & Instagram", Essai gratuit · Voir une démo),
// delivery, the plans of `GET /plans`, the page analysis, stock, the 6 feature blocks of `CmsEntry(features)` (one `## ` section each). States: published · locale fallback banner · section error (Réessayer).
import type { CmsEntryDto } from '@djaber/shared';
import type { HTMLAttributes, ReactNode } from 'react';
import { FeatureBlock, MarketingHeading, buttonClass } from '@djaber/ui';
import { Link } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { markdownSections, type PublicPlan } from './logic';
import { CmsBody, FallbackBanner, PreviewBanner } from './shared';
import { DaySection } from './vitrine/day-section';
import { Handover } from './vitrine/handover';
import { Hero } from './vitrine/hero';
import { PageSection } from './vitrine/page-section';
import { PriceSection } from './vitrine/price-section';
import { RoadScene } from './vitrine/road-scene';
import { StockSection } from './vitrine/stock-section';

import type { Read } from '@/lib/public-fetch';

const Section = ({ children, className = '', ...rest }: { children: ReactNode; className?: string } & HTMLAttributes<HTMLElement>) => (
  <section className={`w-full ${className}`} {...rest}>
    <div className="mx-auto flex w-full max-w-[1120px] flex-col items-center gap-8 px-4 py-14 md:py-20">{children}</div>
  </section>
);

export function FeatureGrid({ entry }: { entry: CmsEntryDto }) {
  const { sections } = markdownSections(entry.body);
  return (
    <div className="grid w-full grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3" data-testid="feature-blocks">
      {sections.map((s, i) => (
        <FeatureBlock key={s.title} index={String(i + 1).padStart(2, '0')} title={s.title} data-testid="feature-block">
          <CmsBody body={s.body} className="flex flex-col gap-2" headingLevel={3} />
        </FeatureBlock>
      ))}
    </div>
  );
}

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

/** `/features`: the 6 blocks in full, then the trial CTA. */
export function FeaturesView({ entry }: { entry: CmsEntryDto }) {
  const t = useT();
  const { intro } = markdownSections(entry.body);
  return (
    <div className="flex w-full flex-col" data-testid="features-page">
      <Section>
        {entry.preview || entry.fallback ? (
          <div className="flex w-full flex-col gap-2">
            {entry.preview ? <PreviewBanner /> : null}
            {entry.fallback ? <FallbackBanner requested={entry.requestedLocale} /> : null}
          </div>
        ) : null}
        <MarketingHeading title={entry.title} />
        {intro ? <CmsBody body={intro} className="max-w-[640px] text-center" /> : null}
        <FeatureGrid entry={entry} />
        <Link href="/signup" className={buttonClass({ variant: 'primary' })}>
          {t('public.features.cta')}
        </Link>
      </Section>
    </div>
  );
}
