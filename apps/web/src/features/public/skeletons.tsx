'use client';
// Skeletons of the public pages while the server renders them (12 §27 [S]); same column widths and section rhythm as
// the content they stand for, so nothing moves when it arrives.
import { Skeleton } from '@djaber/ui';
import type { ReactNode } from 'react';
import { useT } from '@/lib/i18n';

const Busy = ({ children, testid = 'public-skeleton' }: { children: ReactNode; testid?: string }) => {
  const t = useT();
  return (
    // at least one screen tall: the footer stays below the fold until the content of unknown length replaces the skeleton
    <div role="status" aria-label={t('common.loading')} aria-busy="true" className="flex min-h-[calc(100dvh-72px)] w-full flex-col" data-testid={testid}>
      {children}
    </div>
  );
};
const Page = ({ children }: { children: ReactNode }) => <div className="mx-auto flex w-full max-w-[1344px] flex-col gap-9 px-4 pb-16 pt-8 md:gap-12 md:px-12 md:pb-24 md:pt-14">{children}</div>;

export function LandingSkeleton() {
  return (
    <Busy>
      {/* vitrine hero: same blocks as features/public/vitrine/hero.tsx */}
      <div className="w-full">
        <div className="mx-auto flex w-full max-w-[1344px] flex-col gap-8 px-4 pb-24 pt-9 md:px-12 md:pb-40 md:pt-10">
          <div className="grid gap-7 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-end xl:gap-12">
            <div className="flex flex-col gap-4 md:gap-5">
              <Skeleton className="h-6 w-[min(340px,90%)]" />
              <Skeleton className="h-[120px] w-[min(720px,95%)] md:h-[136px]" />
            </div>
            <div className="flex flex-col gap-5">
              <Skeleton className="h-14 w-full max-w-[560px]" />
              <div className="flex gap-2.5">
                <Skeleton className="h-12 w-32" />
                <Skeleton className="h-12 w-48" />
              </div>
            </div>
          </div>
          <Skeleton className="h-[1290px] w-full !rounded-[20px] md:h-[880px] lg:h-[540px] xl:h-[clamp(476px,calc(100dvh-430px),560px)]" />
        </div>
      </div>
      {/* vitrine section 2: the road (vitrine/road-scene.tsx) */}
      <div className="flex h-svh min-h-[540px] w-full flex-col items-center justify-center gap-6 px-4 pb-6 pt-[84px]">
        <Skeleton className="h-12 w-[min(860px,92%)]" />
        <Skeleton className="h-6 w-[min(620px,80%)]" />
        <Skeleton className="h-[60svh] w-full !rounded-[4px] md:w-[80vw]" />
      </div>
      {/* vitrine section 3: the hanging sign (vitrine/price-section.tsx) */}
      <div className="mx-auto flex w-full max-w-[1344px] flex-col items-center gap-[30px] px-4 pb-24 md:px-12 md:pb-40">
        <Skeleton className="mb-6 h-16 w-60 !rounded-[18px]" />
        <Skeleton className="h-[280px] w-full !rounded-[18px]" />
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-[470px] w-full !rounded-[18px] md:h-[240px]" />
        ))}
      </div>
      {/* vitrine section 4: title, scene (vitrine/page-stage.tsx) */}
      <div className="w-full">
        <div className="mx-auto flex w-full max-w-[1344px] flex-col gap-8 px-4 py-16 md:px-12 md:py-24">
          <Skeleton className="h-[104px] w-[min(520px,90%)]" />
          <Skeleton className="h-[926px] w-full !rounded-[24px] md:h-[961px] lg:h-[1036px] xl:h-[640px]" />
        </div>
      </div>
      {/* vitrine section 5: the shelves (vitrine/stock-section.tsx) */}
      <Skeleton className="mx-auto h-[1100px] w-full max-w-[1248px] !rounded-[4px] md:h-[600px]" />
    </Busy>
  );
}

export function FeaturesSkeleton() {
  return (
    <Busy>
      <Page>
        <Skeleton className="h-10 w-72 md:h-14 md:w-[420px]" />
        <div className="grid gap-3 lg:grid-cols-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className={`h-[520px] w-full !rounded-[18px] sm:h-[366px] ${i === 0 || i === 5 ? 'lg:col-span-2 lg:h-[456px]' : ''}`} />
          ))}
        </div>
        <Skeleton className="h-12 w-44" />
      </Page>
    </Busy>
  );
}

export function PricingSkeleton() {
  return (
    <Busy>
      <Page>
        <div className="flex flex-col gap-7 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex flex-col gap-4">
            <Skeleton className="h-[104px] w-[min(760px,92vw)] md:h-[120px]" />
            <Skeleton className="h-6 w-[min(560px,80vw)]" />
          </div>
          <Skeleton className="h-12 w-60" />
        </div>
        <div className="flex flex-col gap-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[470px] w-full !rounded-[18px] md:h-[250px]" />
          ))}
        </div>
        <Skeleton className="mx-auto h-[330px] w-full max-w-[820px]" />
      </Page>
    </Busy>
  );
}

export function HelpSkeleton() {
  return (
    <Busy>
      <Page>
        <div className="flex flex-col gap-7">
          <Skeleton className="h-10 w-64 md:h-14 md:w-[380px]" />
          <Skeleton className="h-6 w-[min(620px,90%)]" />
          <Skeleton className="h-12 w-full max-w-[720px]" />
        </div>
        <div className="grid gap-x-16 gap-y-9 lg:grid-cols-[340px_minmax(0,1fr)] xl:gap-x-24">
          <Skeleton className="h-[100px] w-full lg:h-[560px]" />
          <div className="flex flex-col gap-3">
            <Skeleton className="h-8 w-44" />
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-[84px] w-full" />
            ))}
          </div>
        </div>
      </Page>
    </Busy>
  );
}
