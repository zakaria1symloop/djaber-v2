'use client';
// Public status of a Meta data-deletion request — `GET /data-deletion/:code` (api-contract §3.14):
// EN COURS (received, handled within 30 days) · TERMINÉ (data deleted) · AUCUNE DONNÉE (processed, nothing matched: the
// page says so and gives the e-mail path, MSG-08) · INTROUVABLE (unknown code, 404).
import { useDocumentTitle } from '@/lib/document-title';
import type { DataDeletionStatusView } from '@djaber/shared';
import { formatDate, type AppLocale } from '@djaber/shared';
import { ErrorState, Ltr, Skeleton, cn } from '@djaber/ui';
import { useQuery } from '@tanstack/react-query';
import { LocaleSwitch } from '@/components/auth/auth-card';
import { Logo } from '@/components/shell/sidebar';
import { ApiError } from '@/lib/api';
import { SUPPORT_EMAIL } from '@/features/public/logic';
import { TITLE, calm, sentence } from '@/features/public/page';
import { useLocaleCode, useT } from '@/lib/i18n';
import { notificationsApi } from './api';

type Status = DataDeletionStatusView['status'];

export function DataDeletionStatus({ code }: { code: string }) {
  useDocumentTitle(useT()('dataDeletion.title'));
  const t = useT();
  const locale = useLocaleCode() as AppLocale;
  const q = useQuery({
    queryKey: ['public', 'data-deletion', code],
    queryFn: async (): Promise<DataDeletionStatusView> => {
      try {
        return await notificationsApi.dataDeletion(code);
      } catch (e) {
        // an unknown code answers 404: it is a state of the page, not an error
        if (e instanceof ApiError && e.status === 404) return { code, status: 'not_found', requestedAt: null, completedAt: null };
        throw e;
      }
    },
    retry: 1,
  });

  const status: Status | null = q.data?.status ?? null;
  const date = (iso: string | null | undefined) => (iso ? formatDate(iso, locale) : '—');
  return (
    <div className={cn(calm, 'flex w-full max-w-[520px] flex-col gap-10')}>
      <div data-testid="data-deletion" data-status={status ?? (q.isError ? 'error' : 'loading')}>
        <Logo />
        <h1 className={cn(TITLE, 'mt-10 text-[clamp(1.6rem,1.3rem+1.4vw,2.1rem)] leading-[1.15] rtl:leading-[1.35]')}>
          {t('dataDeletion.title')} <Ltr className="break-all font-sans">{code}</Ltr>
        </h1>
        {q.isPending ? (
          <div role="status" aria-label={t('common.loading')} className="mt-5 flex flex-col gap-2.5">
            <Skeleton className="h-5 w-24" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ) : q.isError || !status ? (
          <ErrorState
            className="mt-5 border-0 !p-0"
            title={t('state.list.error.title')}
            description={t('state.list.error.description', { ref: q.error instanceof ApiError ? q.error.body.ref || '—' : '—' })}
            action={{ label: t('action.retry'), onClick: () => void q.refetch() }}
          />
        ) : (
          <>
            <p className={cn(sentence, 'mt-6 w-fit rounded-full bg-text-primary px-3.5 py-1 text-[15px] font-medium text-ink-base')}>{t(`dataDeletion.status.${status}`)}</p>
            <p className="mt-5 text-pretty text-[17px] leading-relaxed text-text-secondary [overflow-wrap:anywhere]" data-testid="data-deletion-text">
              {status === 'pending'
                ? t('dataDeletion.pending', { date: date(q.data?.requestedAt) })
                : status === 'done'
                  ? t('dataDeletion.done', { date: date(q.data?.completedAt) })
                  : status === 'no_data'
                    ? t('dataDeletion.noData', { date: date(q.data?.completedAt), email: SUPPORT_EMAIL })
                    : t('dataDeletion.notFound')}
            </p>
            {status === 'not_found' || status === 'no_data' ? null : <p className="mt-4 text-[15px] leading-relaxed text-text-muted">{t('dataDeletion.legalNote')}</p>}
          </>
        )}
      </div>
      <LocaleSwitch plain className="!justify-start gap-6" />
    </div>
  );
}
