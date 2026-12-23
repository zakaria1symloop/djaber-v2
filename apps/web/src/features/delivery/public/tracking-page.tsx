'use client';
// /s/[code] — public parcel tracking (QR of the label; Figma "DLV-06 / ORD-09 — Labels viewer" QR target + the public
// page chrome of "PUB — …"). `GET /track/:publicToken` (api-contract §3.14 `TrackingPublicDto`), no session.
// States: skeleton · in progress (steps + timeline) · delivered · failed / returned / cancelled · not found (404) ·
// error (ref + Réessayer) · "Signaler ce vendeur" (`POST /track/:publicToken/report`) → report sent.
import { formatDate, type AppLocale } from '@djaber/shared';
import { ErrorState, Ltr, ParcelSteps, Skeleton, cn, type ParcelStep } from '@djaber/ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { PublicFooter } from '@/components/public-footer';
import { PublicHeader } from '@/components/public-header';
import { PageTitle, WHITE_BOARD, calm, sentence } from '@/features/public/page';
import { ApiError } from '@/lib/api';
import { useDocumentTitle } from '@/lib/document-title';
import { useLocaleCode, useT } from '@/lib/i18n';
import { deliveryApi } from '../api';
import type { TrackingPublic } from '../contracts';
import { algiersClock, parcelSteps } from '../logic';
import { ReportMerchantDialog } from './report-dialog';

export function PublicTrackingPage({ code, notFound = false }: { code: string; notFound?: boolean }) {
  const t = useT();
  const locale = useLocaleCode() as AppLocale;
  useDocumentTitle(t('tracking.public.title'));
  const q = useQuery({
    // `notFound`: the server already got the API's 404 (route not-found.tsx) — no browser request, the state is drawn at once
    enabled: !notFound,
    queryKey: ['public', 'track', code],
    queryFn: async (): Promise<TrackingPublic | null> => {
      try {
        return await deliveryApi.publicTracking(code);
      } catch (e) {
        // an unknown code answers 404: a state of the page, not an error
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }
    },
    retry: 1,
    refetchInterval: 5 * 60_000,
  });
  const d = q.data;
  const [reporting, setReporting] = useState(false);
  const [reported, setReported] = useState(false);
  const steps: ParcelStep[] = d ? parcelSteps(d.status, { selfDelivery: d.selfDelivery }).map((s) => ({ key: s.key, state: s.state, label: t(`tracking.public.step.${s.key}`) })) : [];

  const missing = (
    <div data-testid="tracking-public" data-state="not_found">
      <PageTitle document title={t('tracking.public.notFound.title')} sub={t('tracking.public.notFound.description')} />
    </div>
  );
  return (
    <div className="flex min-h-dvh flex-col">
      <PublicHeader />
      <main id="main" className={cn(calm, 'mx-auto flex w-full max-w-[672px] flex-1 flex-col gap-8 px-4 pb-12 pt-6 md:pb-20 md:pt-14')}>
        {notFound ? (
          missing
        ) : q.isPending ? (
          <div data-testid="tracking-public" data-state="loading">
            <div role="status" aria-label={t('common.loading')} className="flex flex-col gap-8">
              <Skeleton className="h-[340px] w-full !rounded-[18px] sm:h-[280px]" />
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-5 w-3/4" />
              ))}
            </div>
          </div>
        ) : q.isError ? (
          <div data-testid="tracking-public" data-state="error">
            <ErrorState
              title={t('state.list.error.title')}
              description={t('state.list.error.description', { ref: q.error instanceof ApiError ? q.error.body.ref || '—' : '—' })}
              action={{ label: t('action.retry'), onClick: () => void q.refetch() }}
            />
          </div>
        ) : !d ? (
          missing
        ) : (
          <div className="flex flex-col gap-9" data-testid="tracking-public" data-state={d.status}>
            {/* what the customer came for, on the white board: where the parcel is, in one sentence, then its steps */}
            <div className={cn(WHITE_BOARD, 'flex flex-col gap-7 px-5 py-6 sm:px-8 sm:py-8')}>
              <header className="flex flex-col gap-1 text-[15px] leading-snug text-ink-base/70">
                <p className="[overflow-wrap:anywhere]">{d.shopName}</p>
                <h1 className="font-medium text-ink-base">
                  {t('tracking.public.order')} <Ltr className="!inline">#{d.orderNumber.replace(/^#/, '')}</Ltr>
                </h1>
              </header>
              <p className="text-balance text-[clamp(1.6rem,1.35rem+1.2vw,2.1rem)] font-semibold leading-[1.2] tracking-[-0.02em] rtl:tracking-normal" data-testid="tracking-public-summary">
                {t(`tracking.public.summary.${d.status}`)}
              </p>
              <ParcelSteps steps={steps} label={t('tracking.public.steps')} />
            </div>
            <div className="flex flex-col items-start gap-2 text-[16px] leading-relaxed text-text-secondary">
              <p className={cn(sentence, 'rounded-full border border-line-lit px-3.5 py-1 text-[15px] leading-snug text-text-primary')}>{d.statusLabel || t(`enum.Shipment.status.${d.status}`)}</p>
              {/* full-test 15/11 PUBLIC-07: long desk names / references wrap (the page scrolled sideways at 390 px) */}
              <p className="min-w-0 max-w-full pt-1 [overflow-wrap:anywhere]">
                {[d.courier, d.wilayaName, d.isStopdesk ? t('common.stopdesk') : null].filter(Boolean).join(' · ')}
                {d.trackingNumber ? (
                  <>
                    {' · '}
                    {/* journey J08r-7 #7: the tracking number as typed, never in capitals */}
                    <Ltr className="!inline text-text-primary [overflow-wrap:anywhere]">{d.trackingNumber}</Ltr>
                  </>
                ) : null}
              </p>
            </div>
            <section aria-label={t('tracking.public.history')} className="flex flex-col gap-5 border-t border-line-edge pt-7">
              <h2 className="text-[20px] font-semibold leading-snug">{t('tracking.public.history')}</h2>
              {d.events.length ? (
                <ol aria-label={t('tracking.public.history')} className="m-0 flex list-none flex-col gap-5 p-0" data-testid="tracking-timeline">
                  {d.events.map((e, i) => (
                    <li key={`${e.at}-${i}`} className="flex gap-4">
                      <span aria-hidden className={cn('mt-[9px] size-2 shrink-0 rounded-full', i === 0 ? 'bg-text-primary' : 'bg-text-muted/50')} />
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className={cn('text-[16px] leading-relaxed [overflow-wrap:anywhere]', i === 0 ? 'font-medium text-text-primary' : 'text-text-secondary')}>{e.label}</span>
                        <span className="text-[14px] text-text-muted [overflow-wrap:anywhere]">{[`${formatDate(e.at, locale)} ${algiersClock(e.at)}`, e.location].filter(Boolean).join(' · ')}</span>
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-[16px] text-text-secondary">{t('tracking.public.noEvents')}</p>
              )}
            </section>
          </div>
        )}
        <div className="flex flex-col items-start gap-3 border-t border-line-edge pt-5 text-[14px] leading-relaxed text-text-muted">
          {d ? (
            reported ? (
              <p role="status" className="py-2.5 text-[15px] text-text-primary" data-testid="report-sent">
                {t('tracking.report.sent')}
              </p>
            ) : (
              <button type="button" onClick={() => setReporting(true)} className="py-2.5 text-[15px] text-text-secondary underline decoration-line-lit underline-offset-4 hover:text-text-primary" data-testid="report-merchant">
                {t('tracking.public.report')}
              </button>
            )
          ) : null}
          <p>{t('tracking.public.footer')}</p>
        </div>
        <ReportMerchantDialog code={code} open={reporting} onClose={() => setReporting(false)} onSent={() => (setReporting(false), setReported(true))} />
      </main>
      {/* PUBLIC-07: the customer who opens the SMS / QR link can switch the language on a phone too (footer FR · AR · EN) */}
      <PublicFooter />
    </div>
  );
}
