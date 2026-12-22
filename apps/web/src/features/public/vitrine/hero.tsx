'use client';
// Vitrine, section 1 — hero of `/` (15-vitrine §2). Title and text come from `CmsEntry(landing)` (editable in the admin);
// the question above the title, the note under the buttons and the scene are catalogue texts.
import type { CmsEntryDto } from '@djaber/shared';
import { buttonClass } from '@djaber/ui';
import { Link } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { CmsBody } from '../shared';
import { PlatformGlyph } from './glyphs';
import { HeroStage } from './hero-stage';

export function Hero({ hero }: { hero: CmsEntryDto | null }) {
  const t = useT();
  return (
    <section className="relative isolate w-full overflow-hidden border-b border-line-hairline" data-testid="landing-hero">
      <div className="mx-auto flex w-full max-w-[1344px] flex-col gap-10 px-4 pb-14 pt-10 md:px-12 md:pb-20 md:pt-14 xl:gap-12">
        <div className="grid gap-7 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-end xl:gap-12">
          <div className="flex min-w-0 flex-col gap-4 md:gap-5">
            <p className="flex items-center gap-2.5 text-balance text-[15px] text-text-secondary md:gap-3 md:text-[18px]">
              <span className="flex shrink-0 items-center gap-1.5" aria-hidden>
                <PlatformGlyph platform="messenger" className="size-5 text-accent-inbound" />
                <PlatformGlyph platform="instagram" className="size-5 text-accent-orders" />
              </span>
              {t('public.hero.question')}
            </p>
            <h1 className="font-display text-[clamp(2.25rem,9.6vw,3.5rem)] font-bold leading-[1.04] tracking-[-0.02em] xl:text-[min(4.25vw,62px)] rtl:leading-[1.25] rtl:tracking-normal">
              {hero?.title || t('public.meta.landing')}
            </h1>
          </div>
          <div className="flex max-w-[560px] flex-col gap-5">
            {hero?.body ? (
              <CmsBody body={hero.body} className="flex flex-col gap-2 [&_p]:text-[17px] [&_p]:leading-relaxed" />
            ) : (
              <p className="text-[17px] leading-relaxed text-text-secondary">{t('public.meta.landing.description')}</p>
            )}
            <div className="flex flex-wrap gap-2.5">
              <Link href="/signup" className={buttonClass({ variant: 'primary', className: '!h-12 !px-6 !text-[15px] max-[380px]:w-full' })} data-testid="landing-trial">
                {t('public.landing.cta.trial')}
              </Link>
              {/* no demo exists: the second CTA says where it leads (assumptions-log 2026-10-15) */}
              <Link href="/features" className={buttonClass({ className: '!h-12 !px-6 !text-[15px] max-[380px]:w-full' })} data-testid="landing-features">
                {t('public.landing.cta.features')}
              </Link>
            </div>
            <p className="text-[13.5px] leading-relaxed text-text-muted">{t('public.hero.trialNote')}</p>
          </div>
        </div>
        <HeroStage />
      </div>
    </section>
  );
}
