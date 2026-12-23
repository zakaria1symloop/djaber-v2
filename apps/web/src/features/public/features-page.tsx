'use client';
// `/features` (PUB-04; 15-vitrine §9): title and blocks of `CmsEntry(features)`, word for word and in their order, then the trial.
// Each block stands on a board with its screen of the merchant's phone, the ones of the landing (vitrine/day-screens.tsx), still.
import type { CmsEntryDto } from '@djaber/shared';
import { buttonClass, cn } from '@djaber/ui';
import { Link } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { markdownSections, tied } from './logic';
import { BOARD, LARGE_BUTTON, PageTitle, PublicPage, WHITE_BOARD } from './page';
import { CmsBody, FallbackBanner, PreviewBanner } from './shared';
import { hourOf } from './vitrine/day';
import { SCREENS } from './vitrine/day-screens';
import { Phone } from './vitrine/phone';

function Still({ index }: { index: number }) {
  const at = Math.min(index, SCREENS.length - 1);
  const Screen = SCREENS[at]!;
  return (
    <Phone minutes={hourOf(at)}>
      <div className="flex min-h-0 flex-1 flex-col">
        <Screen />
      </div>
    </Phone>
  );
}

export function FeaturesView({ entry }: { entry: CmsEntryDto }) {
  const t = useT();
  const { intro, sections } = markdownSections(entry.body);
  const n = sections.length;
  return (
    <PublicPage data-testid="features-page">
      {entry.preview ? <PreviewBanner /> : null}
      {entry.fallback ? <FallbackBanner requested={entry.requestedLocale} /> : null}
      <PageTitle title={entry.title} />
      {intro ? <CmsBody body={intro} className="flex max-w-[62ch] flex-col gap-3" /> : null}
      <div className="grid gap-3 lg:grid-cols-2" data-testid="feature-blocks">
        {sections.map((b, i) => {
          // the first board takes the whole width, the last one too when it would stand alone
          const wide = i === 0 || (i === n - 1 && n % 2 === 0);
          const light = i === 0;
          return (
            <article
              key={b.title}
              className={cn(light ? WHITE_BOARD : BOARD, 'grid gap-x-8 gap-y-7 overflow-hidden px-5 pt-7 sm:grid-cols-[minmax(0,1fr)_auto] sm:px-8 sm:pt-9 lg:px-10', wide && 'lg:col-span-2 lg:pe-[9%]')}
              data-testid="feature-block"
            >
              <div className={cn('flex flex-col gap-3 sm:pb-9', wide && 'lg:max-w-[560px] lg:self-center')}>
                <h2 className={cn('text-balance text-[22px] font-semibold leading-[1.2] tracking-[-0.015em] rtl:tracking-normal', wide && 'lg:text-[32px]')}>{tied(b.title)}</h2>
                <CmsBody body={b.body} className={cn('flex flex-col gap-2', light && '[&_p]:text-ink-base/70')} headingLevel={3} />
              </div>
              <div aria-hidden className={cn('mx-auto h-[300px] overflow-hidden text-[14px] sm:text-[12.5px]', wide ? 'sm:h-[330px] lg:h-[420px] lg:text-[16px]' : 'sm:h-[330px]')}>
                <Still index={i} />
              </div>
            </article>
          );
        })}
      </div>
      <div className="flex flex-col items-start gap-6">
        <p className="text-[14px] text-text-muted">{t('public.vitrine.example')}</p>
        <Link href="/signup" className={buttonClass({ variant: 'primary', className: LARGE_BUTTON })}>
          {t('public.features.cta')}
        </Link>
      </div>
    </PublicPage>
  );
}
