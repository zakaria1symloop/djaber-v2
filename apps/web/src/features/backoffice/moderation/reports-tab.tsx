'use client';
// New back office — « Modération », tabs « Clients signalés » (Figma BO-04d `1160:47399`) and « Réponses de l'IA signalées »
// (BO-04e `1160:48316`); 15 §5.3. ONE table per tab: the abuse reports of the kind (`GET /admin/reports`, the list of the old
// « Signalements » page with a sort and a motif filter). The row in `?sheet=` opens the treatment panel of the old admin
// (masked extract, signals, decision with its note). Read: `admin.safety.read`; decisions: `admin.safety.write`.
import { ReporterKindValues, ReportReasonValues, SeverityValues, type ReportAdminDto } from '@djaber/shared';
import { ActionsMenu, MonoChip, Pill, toast, type Column, type MenuAction } from '@djaber/ui';
import { useMemo } from 'react';
import { useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { shortName, useFormats } from '@/features/admin/ui';
import { REPORTS_PATH, safetyApi, useBlacklist, useSafetyEvents, useSafetyRefresh } from '@/features/admin-safety/api';
import { reportConversationHref, reportDetails, reporterName, TreatmentPanel } from '@/features/admin-safety/treatment-panel';
import { useRouter } from '@/i18n/navigation';
import { errorMessage } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { useBoReportStats } from './api';
import { AI_ANSWERS_SPEC, CUSTOMERS_SPEC, MERCHANT_REPORTS_SPEC, REPORT_KIND_TAB, REPORT_KIND_TYPES, reportedText, type ReportKind, reportsQuery } from './logic';
import { Lead, RowSheet, useModGroups, useShopFilter } from './parts';

const SEVERITY_TONE = { high: 'danger', medium: 'warning', low: 'neutral' } as const;
const STATUS_TONE = { open: 'warning', reviewing: 'info', actioned: 'success', dismissed: 'neutral' } as const;

export function ReportsTab({ kind }: { kind: ReportKind }) {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const { can, userId } = usePlatform();
  const canWrite = can('admin.safety.write');
  const list = useListState(kind === 'customers' ? CUSTOMERS_SPEC : kind === 'ai' ? AI_ANSWERS_SPEC : MERCHANT_REPORTS_SPEC);
  const query = useAdminList<ReportAdminDto>(REPORTS_PATH, reportsQuery(kind, list.apiQuery()));
  const stats = useBoReportStats(true);
  // the count of the sentence (« 37 numéros bloqués sur la plateforme »): the total of the active entries of the blacklist
  const blocked = useBlacklist({ active: true, page: 1, pageSize: 25 }, kind === 'customers');
  const refresh = useSafetyRefresh();
  useSafetyEvents();
  const rows = useMemo(() => query.data?.rows ?? [], [query.data]);
  const handled = list.state.filters.handled === true;
  const shopFilter = useShopFilter(list, rows.map((r) => r.workspace));
  const g = useModGroups();

  const assign = async (r: ReportAdminDto, assigneeId: string | null) => {
    try {
      await safetyApi.assign(r.id, { assigneeId });
      if (assigneeId) toast({ tone: 'success', message: t('adminSafety.toast.assigned') });
    } catch (e) {
      toast({ tone: 'danger', message: errorMessage(e, t) });
    }
    void refresh();
  };

  const quick: AdminFilter[] = [
    ...(REPORT_KIND_TYPES[kind].length > 1 ? [{ kind: 'multi' as const, key: 'type', group: g.report, label: t('adminSafety.filter.type'), options: REPORT_KIND_TYPES[kind].map((v) => ({ value: v as string, label: t(`adminSafety.type.${v}`) })) }] : []),
    { kind: 'multi', key: 'reason', group: g.report, label: t('bo.moderation.col.reason'), options: ReportReasonValues.map((v) => ({ value: v, label: t(`adminSafety.reason.${v}`) })) },
    ...(kind !== 'ai' ? [{ kind: 'multi' as const, key: 'severity', group: g.report, label: t('adminSafety.filter.severity'), options: SeverityValues.map((v) => ({ value: v as string, label: t(`adminSafety.severity.${v}`) })) }] : []),
    { kind: 'multi', key: 'reporterKind', group: g.report, label: t('bo.moderation.reports.filter.reporter'), options: ReporterKindValues.map((v) => ({ value: v, label: t(`adminSafety.origin.${v}`) })) },
    { ...shopFilter, group: g.shop },
    { kind: 'toggle', key: 'handled', group: g.report, label: t('bo.moderation.filter.handled') },
  ];
  const panel: AdminFilter[] = [
    { kind: 'date', key: 'received', group: g.report, label: t('bo.moderation.filter.received'), from: 'from', to: 'to' },
    ...(kind === 'ai' ? [{ kind: 'multi' as const, key: 'severity', group: g.report, label: t('adminSafety.filter.severity'), options: SeverityValues.map((v) => ({ value: v as string, label: t(`adminSafety.severity.${v}`) })) }] : []),
  ];

  const menu = (r: ReportAdminDto): MenuAction[] => {
    const open = r.status === 'open' || r.status === 'reviewing';
    const conversation = reportConversationHref(r);
    const shop = r.workspace;
    return [
      { key: 'open', label: open && canWrite ? t('bo.moderation.reports.action.treat') : t('bo.moderation.reports.action.view'), onSelect: () => list.openSheet(r.id), primary: true },
      ...(canWrite && open
        ? [r.assignee?.id === userId ? { key: 'unassign', label: t('adminSafety.action.unassign'), onSelect: () => void assign(r, null) } : { key: 'assign', label: t('adminSafety.action.assignMe'), onSelect: () => void assign(r, userId) }]
        : []),
      ...(conversation ? [{ key: 'conversation', label: t('bo.moderation.reports.action.conversation'), onSelect: () => router.push(conversation), separated: true }] : []),
      ...(shop ? [{ key: 'shop', label: t('bo.moderation.action.openShop'), onSelect: () => router.push(`/backoffice/shops/${shop.id}`), separated: !conversation }] : []),
    ];
  };

  const subject: Column<ReportAdminDto> =
    kind === 'customers'
      ? {
          key: 'subject',
          header: t('bo.moderation.customers.col.customer'),
          hideable: false,
          className: 'max-w-[340px]',
          cell: (r) => (
            <div className="min-w-0">
              {/* the platform reads the masked number, never the customer's name (15 §5.2) */}
              <span dir="ltr" className="tabular-nums">
                {r.target.meta?.phone || t('bo.moderation.customers.noPhone')}
              </span>
              <div className="line-clamp-1 ts-label-micro text-text-muted" dir="auto">
                {[t(`adminSafety.type.${r.type}`), reportDetails(t, r)].filter(Boolean).join(' · ')}
              </div>
            </div>
          ),
        }
      : kind === 'merchants'
        ? {
            key: 'subject',
            header: t('bo.moderation.merchants.col.subject'),
            hideable: false,
            className: 'max-w-[380px]',
            cell: (r) => (
              <div className="min-w-0">
                <div className="truncate" dir="auto">
                  {r.target.label || r.workspace?.name || '—'}
                </div>
                <div className="line-clamp-1 ts-label-micro text-text-muted" dir="auto">
                  {[t(`adminSafety.type.${r.type}`), reportDetails(t, r)].filter(Boolean).join(' · ')}
                </div>
              </div>
            ),
          }
        : {
          key: 'subject',
          header: t('bo.moderation.answers.col.answer'),
          hideable: false,
          className: 'max-w-[380px]',
          cell: (r) => (
            <div className="min-w-0">
              <div className="line-clamp-2" dir="auto">
                {reportedText(r) ? `« ${reportedText(r)} »` : <span className="text-text-muted">{t('bo.moderation.answers.noText')}</span>}
              </div>
              <div className="line-clamp-1 ts-label-micro text-text-muted" dir="auto">
                {[t('bo.moderation.answers.reportedBy', { name: reporterName(t, r) }), reportDetails(t, r)].filter(Boolean).join(' · ')}
              </div>
            </div>
          ),
        };
  const columns: Column<ReportAdminDto>[] = [
    subject,
    {
      key: 'shop',
      header: kind === 'ai' ? t('bo.moderation.answers.col.shopAgent') : t('bo.moderation.col.shop'),
      className: 'max-w-[240px]',
      cell: (r) => (
        <div className="min-w-0">
          <div className="truncate" dir="auto">
            {r.workspace?.name ?? '—'}
          </div>
          <div className="truncate ts-label-micro text-text-muted" dir="auto">
            {kind === 'ai' ? r.target.label : t('bo.moderation.customers.reportedBy', { name: reporterName(t, r) })}
          </div>
        </div>
      ),
    },
    { key: 'reason', header: t('bo.moderation.col.reason'), sortKey: 'reason', cell: (r) => <MonoChip tone={r.reason === 'fraud' || r.reason === 'harassment' ? 'danger' : 'warning'}>{t(`adminSafety.reason.${r.reason}`)}</MonoChip> },
    { key: 'severity', header: t('adminSafety.col.severity'), sortKey: 'severity', hideBelow: kind === 'ai' ? 'xl' : undefined, cell: (r) => <Pill tone={SEVERITY_TONE[r.severity]}>{t(`adminSafety.severity.${r.severity}`)}</Pill> },
    ...(handled ? [{ key: 'status', header: t('admin.common.status'), sortKey: 'status', cell: (r: ReportAdminDto) => <Pill tone={STATUS_TONE[r.status]}>{t(`adminSafety.status.${r.status}`)}</Pill> }] : []),
    { key: 'assignee', header: t('adminSafety.col.assignee'), hideBelow: 'xl', cell: (r) => (r.assignee ? shortName(r.assignee) : <span className="text-text-muted">—</span>) },
    {
      key: 'createdAt',
      header: kind === 'ai' ? t('bo.moderation.answers.col.received') : kind === 'merchants' ? t('bo.moderation.merchants.col.received') : t('bo.moderation.customers.col.received'),
      sortKey: 'createdAt',
      align: 'end',
      cell: (r) => (
        <span className={r.slaBreached ? 'whitespace-nowrap text-accent-alert' : 'whitespace-nowrap'} title={f.dateTime(r.createdAt)}>
          {f.ago(r.createdAt)}
        </span>
      ),
    },
  ];

  const openCount = kind === 'customers' ? stats.data?.tabs.customers : kind === 'ai' ? stats.data?.tabs.aiContent : stats.data?.tabs.merchants;
  const open = rows.find((r) => r.id === list.state.sheet);
  return (
    <div className="flex flex-col gap-4" data-testid={`bo-moderation-tab-${kind}`}>
      {openCount === undefined ? null : kind === 'customers' ? (
        <Lead>{blocked.data ? t('bo.moderation.customers.lead', { open: openCount, blocked: blocked.data.total }) : t('bo.moderation.customers.leadOpen', { open: openCount })}</Lead>
      ) : kind === 'merchants' ? (
        <Lead>{t('bo.moderation.merchants.lead', { open: openCount })}</Lead>
      ) : (
        <Lead>{t('bo.moderation.answers.lead', { open: openCount })}</Lead>
      )}
      <AdminFilterBar
        list={list}
        search={kind === 'customers' ? t('bo.moderation.customers.search') : kind === 'merchants' ? t('bo.moderation.merchants.search') : t('bo.moderation.answers.search')}
        quick={quick}
        panel={panel}
        count={query.data ? t('bo.moderation.reports.count', { count: query.data.total }) : undefined}
      />
      <AdminListBody<ReportAdminDto>
        query={query}
        list={list}
        columns={columns}
        rowKey={(r) => r.id}
        label={t(`bo.moderation.tab.${REPORT_KIND_TAB[kind]}`)}
        entity={t('adminSafety.entity')}
        empty={kind === 'customers' ? { title: t('bo.moderation.customers.empty.title'), description: t('bo.moderation.customers.empty.description') } : kind === 'merchants' ? { title: t('bo.moderation.merchants.empty.title'), description: t('bo.moderation.merchants.empty.description') } : { title: t('bo.moderation.answers.empty.title'), description: t('bo.moderation.answers.empty.description') }}
        filters={[...quick, ...panel]}
        onRowClick={(r) => list.openSheet(r.id)}
        rowActions={(r) => <ActionsMenu label={t('admin.common.actions')} actions={menu(r)} />}
        testId={`bo-moderation-${kind}-list`}
      />
      <RowSheet
        list={list}
        ids={rows.map((r) => r.id)}
        title={kind === 'customers' ? t('bo.moderation.customers.sheetTitle') : kind === 'merchants' ? t('bo.moderation.merchants.sheetTitle') : t('bo.moderation.answers.sheetTitle')}
        subtitle={open ? [open.workspace?.name, t(`adminSafety.reason.${open.reason}`)].filter(Boolean).join(' · ') : undefined}
        testId={`bo-moderation-${kind}-sheet`}
      >
        {list.state.sheet ? <TreatmentPanel key={list.state.sheet} id={list.state.sheet} fallback={open} canWrite={canWrite} /> : null}
      </RowSheet>
    </div>
  );
}
