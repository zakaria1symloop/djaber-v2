'use client';
// BO-11i — « Exports » (docs/specs/15-back-office-v3.md §5.8): the files prepared from the platform's figures — the tables
// of this screen, the signed journal and the accounting file — with who asked for each (`GET /admin/bo/reports/exports`).
// ONE list; « Nouvel export » (`?sheet=new`) books the table of a report as a CSV file
// (`POST /admin/bo/reports/exports` → a job followed in a toast). A file is kept 7 days; its link is valid 24 h and is
// given to the person who asked for it or to a role that may export that report.
import {
  BO_REPORTS_RANGE_MAX_DAYS,
  BoReportsExportKindValues,
  BoReportsExportStatusValues,
  BoReportsPeriodValues,
  BoReportsReportValues,
  type BoReportsExportCreatedDto,
  type BoReportsExportRowDto,
  type BoReportsExportsMeta,
  type BoReportsPeriod,
  type BoReportsReport,
} from '@djaber/shared';
import { ActionsMenu, Field, FrameNote, Input, Ltr, MonoChip, Select, type Column } from '@djaber/ui';
import { useEffect, useState } from 'react';
import { adminWrite, useAdminInvalidate, useAdminJobToast, useAdminList } from '@/features/admin/api';
import { AdminDialog, NO_ERRORS, toServerErrors, useOnOpen, without, type ServerErrors } from '@/features/admin/dialog-kit';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { useFormats } from '@/features/admin/ui';
import { useT, type TFunction } from '@/lib/i18n';
import type { ListController } from '@/lib/use-list-state';
import { BoIdentity } from '../kit';
import { useBoRelationFilter } from '../relation-filter';
import { BO_REPORTS_DEFAULT_PERIOD, canExport, exportRangeProblem, exportState, type ExportState } from './logic';

const PATH = '/admin/bo/reports/exports';
/** `?sheet=new` — « Nouvel export » is open. */
export const BO_REPORTS_NEW_EXPORT = 'new';
const TONE: Record<ExportState, 'success' | 'info' | 'neutral' | 'danger'> = { ready: 'success', preparing: 'info', restricted: 'neutral', expired: 'neutral', failed: 'danger' };

/** What an export is, in words: a report of this screen (the name of its tab), the signed journal or the accounting file. */
export const exportKindLabel = (t: TFunction, kind: string): string => ((BoReportsReportValues as readonly string[]).includes(kind) ? t(`bo.reports.tab.${kind}`) : t.has(`bo.reports.exports.kind.${kind}`) ? t(`bo.reports.exports.kind.${kind}`) : kind);

export function ExportsTab({ list }: { list: ListController }) {
  const t = useT();
  const f = useFormats();
  const { can } = usePlatform();
  const query = useAdminList<BoReportsExportRowDto, BoReportsExportsMeta>(PATH, list.apiQuery());
  const now = new Date();
  // a file being prepared becomes ready without a reload
  const preparing = (query.data?.rows ?? []).some((r) => exportState(r, now) === 'preparing');
  const refetch = query.refetch;
  useEffect(() => {
    if (!preparing) return;
    const h = window.setInterval(() => void refetch(), 4000);
    return () => window.clearInterval(h);
  }, [preparing, refetch]);

  // BO-11i: Rapport · Demandé par · DU → AU; the state of the file is in « Tous les filtres ». « Demandé par » is a member
  // of the platform team, picked among them (filters by relation, owner's test of 23/12/2026).
  const g = { file: t('bo.reports.section.export'), who: t('bo.reports.section.requester') };
  const requester = useBoRelationFilter(list, { key: 'requestedById', label: t('bo.reports.exports.filter.requestedBy'), entity: 'admin' });
  const quick: AdminFilter[] = [
    { kind: 'multi', key: 'report', label: t('bo.reports.exports.filter.report'), group: g.file, options: BoReportsExportKindValues.map((k) => ({ value: k, label: exportKindLabel(t, k) })) },
    { ...requester, group: g.who },
    { kind: 'date', key: 'created', label: t('bo.reports.exports.filter.date'), group: g.file, from: 'from', to: 'to' },
  ];
  const panel: AdminFilter[] = [{ kind: 'multi', key: 'status', label: t('bo.reports.exports.filter.status'), group: g.file, options: BoReportsExportStatusValues.map((s) => ({ value: s, label: t(`bo.reports.exports.status.${s}`) })) }];
  const columns: Column<BoReportsExportRowDto>[] = [
    {
      key: 'export',
      header: t('bo.reports.exports.col.export'),
      hideable: false,
      cell: (r) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium">{r.from && r.to ? t('bo.reports.exports.name', { report: exportKindLabel(t, r.report), from: f.short(r.from), to: f.short(r.to) }) : exportKindLabel(t, r.report)}</span>
          <span className="truncate ts-label-meta uppercase text-text-muted">
            <Ltr>{r.format.replace('_', ' ')}</Ltr>
            {r.rows !== null ? ` · ${t('bo.reports.exports.rows', { count: r.rows })}` : ''}
          </span>
        </span>
      ),
    },
    { key: 'requestedBy', header: t('bo.reports.exports.col.requestedBy'), sortKey: 'requestedBy', cell: (r) => (r.requestedBy ? <BoIdentity name={`${r.requestedBy.firstName} ${r.requestedBy.lastName}`.trim() || '—'} src={r.requestedBy.avatarUrl} size={28} /> : <span className="text-text-muted">—</span>) },
    { key: 'createdAt', header: t('bo.reports.exports.col.date'), sortKey: 'createdAt', cell: (r) => <span className="whitespace-nowrap">{f.shortTime(r.createdAt)}</span> },
    {
      key: 'status',
      header: t('bo.reports.exports.col.state'),
      sortKey: 'status',
      cell: (r) => {
        const s = exportState(r, now);
        return (
          <span data-pill={`ReportExport.state:${s}`} className="inline-flex max-w-full">
            <MonoChip tone={TONE[s]}>{t(`bo.reports.exports.state.${s}`)}</MonoChip>
          </span>
        );
      },
    },
  ];
  const menu = (r: BoReportsExportRowDto) => {
    const s = exportState(r, now);
    const url = r.resultUrl;
    return (
      <ActionsMenu
        label={t('action.actions')}
        heading={exportKindLabel(t, r.report)}
        actions={[{ key: 'download', label: t('action.download'), primary: true, onSelect: url ? () => window.open(url, '_blank', 'noopener') : undefined, disabledReason: s === 'ready' ? undefined : t(`bo.reports.exports.blocked.${s}`) }]}
      />
    );
  };
  const mayCreate = BoReportsReportValues.some((r) => canExport(can, r));
  return (
    <div className="flex flex-col gap-3" data-testid="bo-reports-tab-exports">
      <AdminFilterBar list={list} quick={quick} panel={panel} count={query.data ? t('admin.common.count', { count: query.data.total }) : undefined} />
      <AdminListBody
        testId="bo-reports-list-exports"
        filters={[...quick, ...panel]}
        query={query}
        list={list}
        columns={columns}
        rowKey={(r) => r.id}
        label={t('bo.reports.tab.exports')}
        entity={t('bo.reports.exports.entity')}
        empty={{ title: t('bo.reports.exports.empty.title'), description: t('bo.reports.exports.empty.description'), action: mayCreate ? { label: t('bo.reports.exports.new'), onClick: () => list.openSheet(BO_REPORTS_NEW_EXPORT) } : undefined }}
        rowActions={menu}
      />
      <FrameNote>{t('bo.reports.exports.note')}</FrameNote>
      <NewExportDialog open={list.state.sheet === BO_REPORTS_NEW_EXPORT} onClose={() => list.openSheet(null)} />
    </div>
  );
}

type Span = BoReportsPeriod | 'custom';

/** « Nouvel export »: a report the role may export, its period, one CSV file. Errors stay in the dialog. */
function NewExportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const { can } = usePlatform();
  const track = useAdminJobToast();
  const invalidate = useAdminInvalidate();
  const reports = BoReportsReportValues.filter((r) => canExport(can, r));
  const [report, setReport] = useState<BoReportsReport>(reports[0] ?? 'overview');
  const [span, setSpan] = useState<Span>(BO_REPORTS_DEFAULT_PERIOD);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [errors, setErrors] = useState<ServerErrors>(NO_ERRORS);
  const [pending, setPending] = useState(false);
  useOnOpen(open, () => {
    setReport(reports[0] ?? 'overview');
    setSpan(BO_REPORTS_DEFAULT_PERIOD);
    setFrom('');
    setTo('');
    setErrors(NO_ERRORS);
  });
  const problem = span === 'custom' ? exportRangeProblem(from, to, BO_REPORTS_RANGE_MAX_DAYS) : null;

  const submit = async () => {
    setErrors(NO_ERRORS);
    setPending(true);
    try {
      const job = await adminWrite<BoReportsExportCreatedDto>(PATH, 'POST', { report, query: span === 'custom' ? { from, to } : { period: span } }, true);
      onClose();
      void invalidate(PATH);
      void track(() => Promise.resolve(job), { running: t('bo.reports.export.running'), done: t('bo.reports.export.done') }).then(() => void invalidate(PATH));
    } catch (e) {
      setErrors(toServerErrors(e, t, ['report', 'query.period', 'query.from', 'query.to']));
    } finally {
      setPending(false);
    }
  };

  return (
    <AdminDialog
      open={open}
      onClose={onClose}
      testId="bo-reports-export-dialog"
      title={t('bo.reports.exports.new')}
      context={t('bo.reports.exports.dialog.context')}
      submitLabel={t('bo.reports.exports.dialog.submit')}
      disabled={reports.length === 0 || problem !== null}
      disabledReason={reports.length === 0 ? t('bo.reports.export.forbidden') : problem ? t(`bo.reports.exports.problem.${problem}`) : null}
      pending={pending}
      error={errors.form}
      note={t('bo.reports.exports.dialog.note')}
      onSubmit={() => void submit()}
    >
      <Field label={t('bo.reports.exports.dialog.report')} htmlFor="bo-reports-export-report" error={errors.fields.report}>
        <Select id="bo-reports-export-report" value={report} onChange={(e) => setReport(e.target.value as BoReportsReport)}>
          {reports.map((r) => (
            <option key={r} value={r}>
              {t(`bo.reports.tab.${r}`)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('bo.reports.filter.period')} htmlFor="bo-reports-export-period" error={errors.fields['query.period']}>
        <Select id="bo-reports-export-period" value={span} onChange={(e) => setSpan(e.target.value as Span)}>
          {BoReportsPeriodValues.map((p) => (
            <option key={p} value={p}>
              {t(`bo.reports.period.${p}`)}
            </option>
          ))}
          <option value="custom">{t('bo.reports.exports.dialog.custom')}</option>
        </Select>
      </Field>
      {span === 'custom' ? (
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('common.from')} htmlFor="bo-reports-export-from" error={errors.fields['query.from']}>
            <Input
              id="bo-reports-export-from"
              type="date"
              value={from}
              max={to || undefined}
              onChange={(e) => {
                setFrom(e.target.value);
                setErrors((x) => without(x, 'query.from'));
              }}
              className="[color-scheme:dark]"
            />
          </Field>
          <Field label={t('common.to')} htmlFor="bo-reports-export-to" error={errors.fields['query.to']}>
            <Input
              id="bo-reports-export-to"
              type="date"
              value={to}
              min={from || undefined}
              onChange={(e) => {
                setTo(e.target.value);
                setErrors((x) => without(x, 'query.to'));
              }}
              className="[color-scheme:dark]"
            />
          </Field>
        </div>
      ) : null}
      <Field label={t('bo.reports.exports.dialog.format')}>
        <span className="text-[14px]">{t('bo.reports.exports.dialog.csv')}</span>
      </Field>
    </AdminDialog>
  );
}
