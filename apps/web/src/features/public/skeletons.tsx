'use client';
// Skeletons of the public pages while the server renders them (12 §27 [S]); same column widths and section rhythm as
// the content they stand for, so nothing moves when it arrives.
import { PlanCardsSkeleton, Skeleton } from '@djaber/ui';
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
const Band = ({ children }: { children: ReactNode }) => (
  <div className="w-full border-b border-line-hairline">
    <div className="mx-auto flex w-full max-w-[1120px] flex-col items-center gap-8 px-4 py-14 md:py-20">{children}</div>
  </div>
);
const Blocks = () => (
  <div className="grid w-full grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
    {Array.from({ length: 6 }).map((_, i) => (
      <Skeleton key={i} className="h-[150px] w-full" />
    ))}
  </div>
);

export function LandingSkeleton() {
  const t = useT();
  return (
    <Busy>
      {/* vitrine hero: same blocks as features/public/vitrine/hero.tsx */}
      <div className="w-full border-b border-line-hairline">
        <div className="mx-auto flex w-full max-w-[1344px] flex-col gap-8 px-4 pb-14 pt-9 md:px-12 md:pb-16 md:pt-10">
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
      {/* vitrine section 2: the departures board (vitrine/board-scene.tsx) */}
      <div className="w-full border-b border-line-hairline">
        <div className="mx-auto flex h-[1010px] w-[calc(100%-32px)] max-w-[1520px] flex-col gap-4 pt-10 md:h-[780px] md:w-[calc(100%-96px)] md:pt-12 xl:h-[924px]">
          <Skeleton className="h-[116px] w-full !rounded-[4px] md:h-[clamp(80px,13vw,190px)]" />
          <Skeleton className="h-[72px] w-[min(860px,92%)] md:h-6" />
          <Skeleton className="h-[330px] w-full !rounded-[4px] md:h-[clamp(170px,18vw,270px)]" />
          <Skeleton className="h-12 w-[260px]" />
        </div>
      </div>
      {/* vitrine section 3: title, scene (vitrine/page-stage.tsx) */}
      <div className="w-full border-b border-line-hairline">
        <div className="mx-auto flex w-full max-w-[1344px] flex-col gap-8 px-4 py-16 md:px-12 md:py-24">
          <Skeleton className="h-[104px] w-[min(520px,90%)]" />
          <Skeleton className="h-[926px] w-full !rounded-[24px] md:h-[961px] lg:h-[1036px] xl:h-[640px]" />
        </div>
      </div>
      <Band>
        <Skeleton className="h-8 w-48" />
        <Blocks />
      </Band>
      <Band>
        <Skeleton className="h-8 w-[min(520px,90%)]" />
        <div className="w-full">
          <PlanCardsSkeleton label={t('common.loading')} />
        </div>
      </Band>
    </Busy>
  );
}

export function FeaturesSkeleton() {
  return (
    <Busy>
      <Band>
        <Skeleton className="h-9 w-56" />
        <Blocks />
        <Skeleton className="h-10 w-36" />
      </Band>
    </Busy>
  );
}

export function PricingSkeleton() {
  const t = useT();
  return (
    <Busy>
      <div className="mx-auto flex w-full max-w-[1120px] flex-col items-center gap-5 px-4 py-12">
        <Skeleton className="h-9 w-[min(620px,90%)]" />
        <Skeleton className="h-3 w-[min(520px,80%)]" />
        <div className="flex gap-1.5">
          <Skeleton className="h-8 w-24" />
          <Skeleton className="h-8 w-28" />
        </div>
        <div className="w-full">
          <PlanCardsSkeleton label={t('common.loading')} />
        </div>
        <Skeleton className="h-3 w-[min(520px,80%)]" />
        <Skeleton className="h-[230px] w-full max-w-[760px]" />
      </div>
    </Busy>
  );
}

export function HelpSkeleton() {
  return (
    <Busy>
      <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-6 px-4 py-10 md:py-12">
        <Skeleton className="mx-auto h-9 w-56" />
        <Skeleton className="mx-auto h-3 w-[min(480px,80%)]" />
        <Skeleton className="mx-auto h-10 w-full max-w-[640px]" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-[70px]" />
          ))}
        </div>
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    </Busy>
  );
}
