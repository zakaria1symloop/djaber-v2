'use client';
// Settings › Sécurité — « Vos signalements à Djaber » (21/12): the read-only list of the reports this shop sent to Djaber
// and what the platform decided (`GET /safety/reports?scope=workspace`, 03 SAFE-02). The notification « Signalement
// traité » opens the page here (`/settings/security#reports`): it used to open a page that showed no report at all.
import { formatDate, type AppLocale, type SafetyReportView } from '@djaber/shared';
import { Card, Pagination, Pill } from '@djaber/ui';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { ListLoading, QueryError } from '@/components/global-states';
import { Section } from '@/features/settings/common';
import { usePathname, useRouter } from '@/i18n/navigation';
import { apiRaw } from '@/lib/api';
import { useLocaleCode, useT } from '@/lib/i18n';
import { useSession, useWorkspaceId } from '@/lib/session';
import { useWsEvent } from '@/lib/ws';
import { reportDecisionShown, reportsPageOf, reportStatusTone, REPORTS_ANCHOR, REPORTS_PAGE_PARAM, REPORTS_PAGE_SIZE } from './reports-logic';

type ReportsPage = { rows: SafetyReportView[]; total: number; page: number; pageSize: number };
const listReports = async (page: number): Promise<ReportsPage> => {
  const r = await apiRaw<SafetyReportView[]>('/safety/reports', { query: { scope: 'workspace', page, pageSize: REPORTS_PAGE_SIZE } });
  const rows = r.data ?? [];
  return { rows, total: r.meta?.total ?? rows.length, page: r.meta?.page ?? page, pageSize: r.meta?.pageSize ?? REPORTS_PAGE_SIZE };
};
const reportsKey = (ws: string) => [ws, 'safety', 'reports'] as const;

/** Rendered for the members who may report (`safety.block`, Operator+): the others never sent one and the API refuses them. */
export function SafetyReports() {
  const { can } = useSession();
  return can('safety.block') ? <ReportsBlock /> : null;
}

function ReportsBlock() {
  const t = useT();
  const locale = useLocaleCode() as AppLocale;
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  // list state in the URL: ?reportPage=
  const page = reportsPageOf(params.get(REPORTS_PAGE_PARAM));
  const setPage = (next: number) => {
    const p = new URLSearchParams(params.toString());
    if (next > 1) p.set(REPORTS_PAGE_PARAM, String(next));
    else p.delete(REPORTS_PAGE_PARAM);
    const qs = p.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  const reports = useQuery({ queryKey: [...reportsKey(ws), page], queryFn: () => listReports(page), enabled: !!ws, placeholderData: keepPreviousData });
  // Djaber decided while the page is open: the row follows (`report.updated { id, status }` in the shop's room)
  useWsEvent('report.updated', () => void qc.invalidateQueries({ queryKey: reportsKey(ws) }));
  // opened from the notification: the block is brought into view once its rows are there (the lists above it load too)
  const settled = !reports.isPending;
  useEffect(() => {
    if (settled && window.location.hash === `#${REPORTS_ANCHOR}`) window.requestAnimationFrame(() => document.getElementById(REPORTS_ANCHOR)?.scrollIntoView({ block: 'start' }));
  }, [settled]);

  const rows = reports.data?.rows ?? [];
  return (
    <div id={REPORTS_ANCHOR} className="scroll-mt-4" data-testid="safety-reports">
      <Section title={t('safety.reports.title')} description={t('safety.reports.description')}>
        {reports.isPending ? (
          <Card>
            <ListLoading rows={3} columns={3} />
          </Card>
        ) : reports.isError ? (
          <QueryError error={reports.error} onRetry={() => void reports.refetch()} />
        ) : rows.length === 0 && (reports.data?.total ?? 0) === 0 ? (
          <p className="rounded-card border border-line-edge px-3 py-6 text-center text-[13px] text-text-muted" data-testid="safety-reports-empty">
            {t('safety.reports.empty')}
          </p>
        ) : (
          <Card>
            <ul className="divide-y divide-line-hairline" data-testid="safety-reports-list">
              {rows.map((r) => {
                const decision = reportDecisionShown(r);
                const decisionKey = `notification.value.decision.${decision}`;
                const typeKey = `safety.reports.type.${r.type}`;
                const reporter = r.reporter ? `${r.reporter.firstName} ${r.reporter.lastName}`.trim() : '';
                return (
                  <li key={r.id} className="flex flex-wrap items-center gap-3 px-3 py-3" data-report={r.id} data-status={r.status}>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-[13px]">
                        <span className="text-text-secondary">{t.has(typeKey) ? t(typeKey) : r.type}</span>
                        {r.targetLabel ? <bdi className="truncate font-medium">{r.targetLabel}</bdi> : null}
                      </div>
                      <div className="mt-1 ts-label-meta text-text-muted">
                        {[
                          t.has(`safety.reportReason.${r.reason}`) ? t(`safety.reportReason.${r.reason}`) : null,
                          reporter ? t('safety.reports.sentBy', { date: formatDate(r.createdAt, locale), name: reporter }) : t('safety.reports.sentOn', { date: formatDate(r.createdAt, locale) }),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                      {decision && t.has(decisionKey) ? (
                        <div className="mt-1 text-[13px]" data-testid="safety-report-decision">
                          {t('safety.reports.decision', { decision: t(decisionKey) })}
                        </div>
                      ) : null}
                      {r.resolvedAt && (r.status === 'actioned' || r.status === 'dismissed') ? <div className="mt-1 ts-label-meta text-text-muted">{t('safety.reports.decidedOn', { date: formatDate(r.resolvedAt, locale) })}</div> : null}
                    </div>
                    <Pill tone={reportStatusTone(r.status)} className="!rounded-[4px]">
                      {t.has(`safety.reports.status.${r.status}`) ? t(`safety.reports.status.${r.status}`) : r.status}
                    </Pill>
                  </li>
                );
              })}
            </ul>
            {(reports.data?.total ?? 0) > (reports.data?.pageSize ?? REPORTS_PAGE_SIZE) ? (
              <Pagination
                page={reports.data!.page}
                pageSize={reports.data!.pageSize}
                total={reports.data!.total}
                onPageChange={setPage}
                labels={{ previous: t('action.previousPage'), next: t('action.nextPage'), perPage: (n) => t('common.perPage', { count: n }), range: (from, to, total) => t('common.rangeOf', { from, to, total }) }}
              />
            ) : null}
          </Card>
        )}
      </Section>
    </div>
  );
}
