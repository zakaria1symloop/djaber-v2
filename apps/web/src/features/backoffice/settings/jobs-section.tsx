'use client';
// « Tâches en échec » of Configuration (docs/specs/15-back-office-v3.md §5.10; Figma BO-08h `1165:48899`): what the
// platform does alone in the background, and what failed. Two sub-tabs, ONE list each:
// · « Échecs » — the failed jobs of every queue (`GET /admin/bo/settings/failed-jobs`: filter by queue, period and
//   shop — the shop the job worked for, picked among the records and shown with its picture; search, sort); a row opens
//   its error, payload and trace (`?sheet=<queue>:<id>`), « Relancer » puts it back in its queue
//   (`admin.health.replay`), « Abandonner » removes it for good (`admin.health.write`, confirmed).
// · « Tâches » — the queues of `GET /admin/health` with what waits, runs and failed, the last success, filters by state
//   and by day of the last failure; pause / resume, replay or drop all the failures of a queue, run a scheduled task
//   now: the actions of the old « Jobs & santé » screen.
import { formatDateTime, formatNumber, QUEUE_REPLAY_ALL_MAX, type BoSettingsDiscardJobDto, type BoSettingsFailedJobRowDto, type BoSettingsFailedJobsMeta, type QueueHealthDto } from '@djaber/shared';
import { ActionsMenu, Button, buttonClass, ConfirmDialog, FormAlert, FrameNote, Ltr, OpsKpiStrip, OpsKpiTile, SideSheet, Skeleton, StatePill, toast, type Column, type MenuAction } from '@djaber/ui';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useConfirmAction } from '@/components/confirm-action';
import { adminList, adminWrite } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { opsApi, opsKeys, useHealth } from '@/features/admin-ops/api';
import { SchedulersDialog } from '@/features/admin-ops/health-page';
import { queueState, replayDone, replayIsCapped } from '@/features/admin-ops/logic';
import { BoIdentity, BoPage, BoTabs } from '@/features/backoffice/kit';
import { Link } from '@/i18n/navigation';
import { useOffline } from '@/features/orders/offline';
import { errorMessage } from '@/lib/forms';
import { useLocaleCode, useT } from '@/lib/i18n';
import { filterList } from '@/lib/list-state';
import { useListState } from '@/lib/use-list-state';
import { useWsEvent } from '@/lib/ws';
import { useBoRelationFilter } from '../relation-filter';
import { jobSheetId, parseJobSheetId, queueTotals, QUEUES_LOCAL } from './logic';
import { useLocalList, useSectionEyebrow, type SettingsNav } from './parts';
import { BO_FAILED_JOBS_LIST, BO_JOB_TABS, BO_QUEUES_LIST, type BoJobTab } from './specs';

const MONITORING_URL = process.env.NEXT_PUBLIC_MONITORING_URL ?? '';
type QueueAction = 'pause' | 'resume' | 'drain-failed' | 'replay-failed' | 'run-now';
type Health = ReturnType<typeof useHealth>;

/** The name of a queue in words (« Paiements »), its technical name when the platform gains one this screen does not know. */
function useQueueLabel() {
  const t = useT();
  return (name: string) => (t.has(`bo.settings.jobs.queue.${name}`) ? t(`bo.settings.jobs.queue.${name}`) : name);
}

export function JobsSection({ nav }: { nav: SettingsNav }) {
  const t = useT();
  const qc = useQueryClient();
  const offline = useOffline();
  const { can } = usePlatform();
  const canWrite = can('admin.health.write');
  const eyebrow = useSectionEyebrow('jobs');
  const tab = (nav.tab ?? BO_JOB_TABS[0]) as BoJobTab;
  const health = useHealth();
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: opsKeys.health }), qc.invalidateQueries({ queryKey: opsKeys.failed() })]);
  useWsEvent('health.updated', () => void qc.invalidateQueries({ queryKey: opsKeys.health }));
  const queues = health.data?.queues ?? [];
  const totals = queueTotals(queues);
  const withFailures = queues.filter((q) => q.failed > 0);
  const [replayAll, setReplayAll] = useState(false);
  const [busy, setBusy] = useState(false);
  // « Relancer tous les échecs »: the existing action of each queue that has failures, one after the other
  const runReplayAll = async () => {
    setBusy(true);
    let replayed = 0;
    let remaining = 0;
    try {
      for (const q of withFailures) {
        const done = replayDone(await opsApi.queueAction(q.name, 'replay-failed'));
        replayed += done?.params.count ?? 0;
        remaining += done?.params.remaining ?? 0;
      }
      toast({ tone: 'success', message: t('bo.settings.jobs.replayAll.done', { count: replayed, remaining }) });
      setReplayAll(false);
    } catch (e) {
      toast({ tone: 'danger', message: errorMessage(e, t) });
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  return (
    <BoPage
      permission="admin.health.read"
      eyebrow={eyebrow}
      title={t('bo.settings.jobs.title')}
      description={t('bo.settings.jobs.description')}
      testId="bo-settings-jobs"
      actions={
        <>
          {MONITORING_URL ? (
            <a href={MONITORING_URL} target="_blank" rel="noreferrer" className={buttonClass({ variant: 'ghost' })} data-testid="bo-settings-jobs-monitoring">
              {t('bo.settings.jobs.monitoring')}
            </a>
          ) : (
            <Button variant="ghost" disabledReason={t('adminHealth.monitoring.unset')} data-testid="bo-settings-jobs-monitoring">
              {t('bo.settings.jobs.monitoring')}
            </Button>
          )}
          {canWrite ? (
            <Button onClick={() => setReplayAll(true)} disabledReason={offline ? t('banner.offline') : !health.data ? t('common.loading') : totals.failed === 0 ? t('bo.settings.jobs.replayAll.none') : undefined} data-testid="bo-settings-jobs-replay-all">
              {t('bo.settings.jobs.replayAll')}
            </Button>
          ) : null}
        </>
      }
      tabs={
        <BoTabs
          value={tab}
          onChange={(k) => nav.go('jobs', k)}
          tabs={[
            { key: 'failed', label: t('bo.settings.jobs.tab.failed'), count: health.data ? totals.failed : null },
            { key: 'queues', label: t('bo.settings.jobs.tab.queues'), count: health.data ? queues.length : null },
          ]}
        />
      }
    >
      {tab === 'failed' ? <FailedTab offline={offline} refresh={refresh} /> : null}
      {tab === 'queues' ? <QueuesTab health={health} offline={offline} refresh={refresh} onSeeFailures={(q) => nav.go('jobs', 'failed', { queue: q.name })} /> : null}
      <ConfirmDialog
        open={replayAll}
        onOpenChange={(o) => !o && !busy && setReplayAll(false)}
        title={t('bo.settings.jobs.replayAll.title')}
        description={t(withFailures.some((q) => replayIsCapped(q.failed)) ? 'bo.settings.jobs.replayAll.confirmCapped' : 'bo.settings.jobs.replayAll.confirm', { count: totals.failed, queues: withFailures.length, max: QUEUE_REPLAY_ALL_MAX })}
        confirmLabel={t('bo.settings.jobs.replayAll')}
        cancelLabel={t('action.cancel')}
        closeLabel={t('action.close')}
        loading={busy}
        onConfirm={() => void runReplayAll()}
      />
    </BoPage>
  );
}

/* ---------- Échecs: the failed jobs of every queue ---------- */
function FailedTab({ offline, refresh }: { offline: boolean; refresh: () => Promise<unknown> }) {
  const t = useT();
  const locale = useLocaleCode() as 'fr' | 'ar' | 'en';
  const confirm = useConfirmAction();
  const queueLabel = useQueueLabel();
  const { can } = usePlatform();
  const canReplay = can('admin.health.replay');
  const canDiscard = can('admin.health.write');
  const list = useListState(BO_FAILED_JOBS_LIST);
  const q = list.apiQuery();
  // under the health key: a replay, a discard or a queue action refreshes it with the rest
  const query = useQuery({
    queryKey: [...opsKeys.failed('bo-settings'), q],
    queryFn: () => adminList<BoSettingsFailedJobRowDto, Partial<BoSettingsFailedJobsMeta>>('/admin/bo/settings/failed-jobs', q),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
  const meta = query.data?.meta;
  const chosen = filterList(list.state, 'queue');
  // the queues that hold failures (and the ones already chosen), with their count
  // « Tous les filtres » (BO-00b): two sections — the failed job, the shop it worked for
  const g = { job: t('bo.settings.group.job'), shop: t('bo.settings.group.shop') };
  const shop = useBoRelationFilter(list, { key: 'workspaceId', label: t('bo.settings.jobs.col.shop'), entity: 'workspace' });
  const quick: AdminFilter[] = [
    { kind: 'multi', key: 'queue', group: g.job, label: t('bo.settings.jobs.filter.queue'), options: (meta?.queues ?? []).filter((x) => x.failed > 0 || chosen.includes(x.name)).map((x) => ({ value: x.name, label: `${queueLabel(x.name)} (${formatNumber(x.failed)})` })) },
    { kind: 'date', key: 'period', group: g.job, label: t('bo.settings.jobs.filter.period'), from: 'from', to: 'to' },
    { ...shop, group: g.shop },
  ];
  const [busy, setBusy] = useState<string | null>(null);
  const replay = async (j: { id: string; queue: string }, after?: () => void) => {
    setBusy(jobSheetId(j));
    try {
      await opsApi.replayJob(j.id, j.queue);
      toast({ tone: 'success', message: t('bo.settings.jobs.replayed') });
      after?.();
    } catch (e) {
      toast({ tone: 'danger', message: errorMessage(e, t) });
    } finally {
      setBusy(null);
      await refresh();
    }
  };
  const discard = (j: { id: string; queue: string; name: string }, after?: () => void) =>
    confirm.ask({
      title: t('bo.settings.jobs.discard.title', { name: j.name }),
      description: t('bo.settings.jobs.discard.description'),
      confirmLabel: t('bo.settings.jobs.discard'),
      destructive: true,
      run: () =>
        adminWrite<BoSettingsDiscardJobDto>(`/admin/bo/settings/failed-jobs/${encodeURIComponent(j.id)}/discard`, 'POST', { queue: j.queue })
          .then(() => {
            toast(t('bo.settings.jobs.discarded'));
            after?.();
          })
          .catch((e) => toast({ tone: 'danger', message: errorMessage(e, t) }))
          .then(() => refresh()),
    });
  const offlineReason = offline ? t('banner.offline') : undefined;
  const columns: Column<BoSettingsFailedJobRowDto>[] = [
    {
      key: 'job',
      header: t('bo.settings.jobs.col.job'),
      hideable: false,
      className: 'max-w-[420px]',
      cell: (j) => (
        <span className="flex min-w-0 flex-col">
          <span dir="ltr" className="self-start truncate font-mono text-[13px]">
            {j.name}
          </span>
          <span className="truncate ts-label-meta !normal-case text-accent-alert" dir="auto">
            {j.failedReason ?? '—'}
          </span>
        </span>
      ),
    },
    { key: 'queue', header: t('bo.settings.jobs.col.queue'), sortKey: 'queue', cell: (j) => queueLabel(j.queue) },
    {
      key: 'shop',
      header: t('bo.settings.jobs.col.shop'),
      hideBelow: 'lg',
      className: 'max-w-[220px]',
      // a job of the platform itself (reports, clean-ups, schedules) works for no shop
      cell: (j) =>
        j.workspace ? (
          <Link href={`/backoffice/shops/${j.workspace.id}`} className="block min-w-0 hover:underline" onClick={(e) => e.stopPropagation()}>
            <BoIdentity name={j.workspace.name} src={j.workspace.logoUrl} size={24} />
          </Link>
        ) : (
          <span className="text-text-muted">{t('bo.settings.jobs.noShop')}</span>
        ),
    },
    { key: 'attempts', header: t('bo.settings.jobs.col.attempts'), sortKey: 'attempts', hideBelow: 'lg', cell: (j) => <span dir="auto">{t('bo.settings.jobs.attempts', { attempts: j.attemptsMade, replays: j.replays })}</span> },
    { key: 'failedAt', header: t('bo.settings.jobs.col.failedAt'), sortKey: 'failedAt', ltr: true, cell: (j) => formatDateTime(j.finishedOn ?? j.timestamp, locale) },
  ];
  const menu = (j: BoSettingsFailedJobRowDto) => {
    const actions: MenuAction[] = [
      { key: 'open', label: t('bo.settings.jobs.action.open'), onSelect: () => list.openSheet(jobSheetId(j)) },
      ...(canReplay ? [{ key: 'replay', label: t('bo.settings.jobs.replay'), onSelect: offline || busy ? undefined : () => void replay(j), disabledReason: offlineReason }] : []),
      ...(canDiscard ? [{ key: 'discard', label: t('bo.settings.jobs.discard'), destructive: true, separated: true, onSelect: offline ? undefined : () => discard(j), disabledReason: offlineReason }] : []),
    ];
    return <ActionsMenu label={t('action.actions')} heading={j.name} actions={actions} />;
  };
  const open = parseJobSheetId(list.state.sheet);

  return (
    <div className="flex flex-col gap-3" data-testid="bo-settings-tab-failed">
      <AdminFilterBar list={list} search={t('bo.settings.jobs.search')} quick={quick} count={query.data ? t('bo.settings.jobs.count', { count: query.data.total }) : undefined} />
      <AdminListBody
        testId="bo-settings-failed-jobs-list"
        filters={quick}
        query={query}
        list={list}
        columns={columns}
        rowKey={jobSheetId}
        label={t('bo.settings.jobs.tab.failed')}
        entity={t('bo.settings.jobs.entity')}
        empty={{ title: t('bo.settings.jobs.empty'), description: t('bo.settings.jobs.emptyHint') }}
        rowActions={menu}
        onRowClick={(j) => list.openSheet(jobSheetId(j))}
      />
      {meta?.capped ? <FrameNote>{t('bo.settings.jobs.capped', { cap: formatNumber(meta.cap ?? 0) })}</FrameNote> : null}
      <FailedJobSheet
        job={open}
        onClose={() => list.openSheet(null)}
        busy={!!open && busy === jobSheetId(open)}
        offlineReason={offlineReason}
        onReplay={canReplay ? (j) => void replay(j, () => list.openSheet(null)) : undefined}
        onDiscard={canDiscard ? (j) => discard(j, () => list.openSheet(null)) : undefined}
      />
      {confirm.element}
    </div>
  );
}

/** The failed job of `?sheet=`: its error, then the payload and the trace (secrets and personal data are masked by the API). */
function FailedJobSheet({
  job: ref,
  onClose,
  busy,
  offlineReason,
  onReplay,
  onDiscard,
}: {
  job: { queue: string; id: string } | null;
  onClose: () => void;
  busy: boolean;
  offlineReason?: string;
  onReplay?: (j: { id: string; queue: string }) => void;
  onDiscard?: (j: { id: string; queue: string; name: string }) => void;
}) {
  const t = useT();
  const locale = useLocaleCode() as 'fr' | 'ar' | 'en';
  const queueLabel = useQueueLabel();
  const id = ref?.id ?? '';
  const queue = ref?.queue ?? '';
  const q = useQuery({ queryKey: opsKeys.failedJob(id, queue), queryFn: () => opsApi.failedJob(id, queue), enabled: !!ref, retry: false });
  const job = ref ? (q.data ?? null) : null;
  const wait = offlineReason ?? (!job ? t('common.loading') : undefined);
  return (
    <SideSheet
      open={!!ref}
      onClose={onClose}
      title={job ? job.name : t('bo.settings.jobs.sheet.title')}
      subtitle={ref ? queueLabel(queue) : undefined}
      width={460}
      closeLabel={t('action.close')}
      footer={
        onReplay || onDiscard ? (
          <>
            {onDiscard ? (
              <Button variant="danger" onClick={() => job && onDiscard(job)} disabledReason={wait} data-testid="bo-settings-job-discard">
                {t('bo.settings.jobs.discard')}
              </Button>
            ) : null}
            {onReplay ? (
              <Button variant="primary" onClick={() => job && onReplay(job)} loading={busy} disabledReason={wait} data-testid="bo-settings-job-replay">
                {t('bo.settings.jobs.replay')}
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4" data-testid="bo-settings-job-sheet">
        {q.isError ? <FormAlert>{errorMessage(q.error, t)}</FormAlert> : null}
        {!job && !q.isError ? <Skeleton className="h-48" /> : null}
        {job ? (
          <>
            <p className="text-[13px] text-text-muted" dir="auto">
              {t('bo.settings.jobs.sheet.meta', { attempts: job.attemptsMade, at: formatDateTime(job.finishedOn ?? job.timestamp, locale), replays: job.replays })}
            </p>
            <div>
              <div className="mb-1 ts-label-micro uppercase text-text-muted">{t('bo.settings.jobs.sheet.error')}</div>
              <p className="break-words text-[13px] text-accent-alert" dir="auto">
                {job.failedReason ?? '—'}
              </p>
            </div>
            <div>
              <div className="mb-1 ts-label-micro uppercase text-text-muted">{t('bo.settings.jobs.sheet.payload')}</div>
              <pre dir="ltr" className="max-h-64 overflow-auto rounded-card bg-ink-raised p-3 text-[12px] text-text-secondary">
                {JSON.stringify(job.data, null, 2)}
              </pre>
            </div>
            <div>
              <div className="mb-1 ts-label-micro uppercase text-text-muted">{t('bo.settings.jobs.sheet.trace')}</div>
              <pre dir="ltr" className="max-h-64 overflow-auto rounded-card bg-ink-raised p-3 text-[11px] text-text-muted">
                {job.stacktrace.length ? job.stacktrace.join('\n') : '—'}
              </pre>
            </div>
            <p className="ts-label-meta text-text-muted">
              <Ltr>{job.id}</Ltr>
            </p>
          </>
        ) : null}
      </div>
    </SideSheet>
  );
}

/* ---------- Tâches: the queues ---------- */
function QueuesTab({ health, offline, refresh, onSeeFailures }: { health: Health; offline: boolean; refresh: () => Promise<unknown>; onSeeFailures: (q: QueueHealthDto) => void }) {
  const t = useT();
  const queueLabel = useQueueLabel();
  const { can } = usePlatform();
  const canWrite = can('admin.health.write');
  const list = useListState(BO_QUEUES_LIST);
  const query = useLocalList(health, health.data?.queues, list, QUEUES_LOCAL);
  const [confirm, setConfirm] = useState<{ queue: QueueHealthDto; action: QueueAction } | null>(null);
  const [schedulers, setSchedulers] = useState(false);
  const [busy, setBusy] = useState(false);
  const totals = queueTotals(health.data?.queues ?? []);
  const writeReason = offline ? t('banner.offline') : undefined;

  const runQueue = async (queue: QueueHealthDto, action: QueueAction) => {
    setBusy(true);
    try {
      const result = await opsApi.queueAction(queue.name, action);
      // « Relancer les N »: the toast tells how many were really put back, and what is left when the action hit its maximum
      const replayed = action === 'replay-failed' ? replayDone(result) : null;
      toast({ tone: 'success', message: replayed ? t(replayed.key, { queue: queueLabel(queue.name), ...replayed.params }) : t(`adminHealth.queue.done.${action}`, { queue: queueLabel(queue.name) }) });
      setConfirm(null);
      await refresh();
    } catch (e) {
      toast({ tone: 'danger', message: errorMessage(e, t) });
    } finally {
      setBusy(false);
    }
  };
  const act = (q: QueueHealthDto, action: QueueAction) => (action === 'drain-failed' || action === 'replay-failed' || action === 'pause' ? setConfirm({ queue: q, action }) : action === 'run-now' ? setSchedulers(true) : void runQueue(q, action));

  const locale = useLocaleCode() as 'fr' | 'ar' | 'en';
  // the row of the frame: État · Dernier échec (« Famille »: a queue has no family)
  const group = t('bo.settings.group.task');
  const quick: AdminFilter[] = [
    { kind: 'multi', key: 'state', group, label: t('bo.settings.col.state'), options: (['ok', 'warning', 'incident', 'paused'] as const).map((v) => ({ value: v, label: t(`bo.settings.jobs.state.${v}`) })) },
    { kind: 'date', key: 'lastFailure', group, label: t('bo.settings.jobs.filter.lastFailure'), from: 'from', to: 'to' },
  ];
  const columns: Column<QueueHealthDto>[] = [
    {
      key: 'name',
      header: t('bo.settings.jobs.col.task'),
      sortKey: 'name',
      hideable: false,
      cell: (q) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium" dir="auto">
            {queueLabel(q.name)}
          </span>
          <span dir="ltr" className="self-start ts-label-meta text-text-muted">
            {q.name}
          </span>
        </span>
      ),
    },
    { key: 'waiting', header: t('bo.settings.jobs.col.waiting'), sortKey: 'waiting', ltr: true, cell: (q) => formatNumber(q.waiting) },
    { key: 'active', header: t('bo.settings.jobs.col.active'), sortKey: 'active', ltr: true, hideBelow: 'lg', cell: (q) => formatNumber(q.active) },
    { key: 'failed', header: t('bo.settings.jobs.col.failed'), sortKey: 'failed', ltr: true, cell: (q) => <span className={q.failed ? 'text-accent-alert' : undefined}>{formatNumber(q.failed)}</span> },
    { key: 'delayed', header: t('bo.settings.jobs.col.delayed'), sortKey: 'delayed', ltr: true, hideBelow: 'lg', cell: (q) => formatNumber(q.delayed) },
    {
      key: 'lastSuccess',
      header: t('bo.settings.jobs.col.lastSuccess'),
      sortKey: 'lastSuccess',
      // a success is kept for a short while only: no date means none is left, not that the task never worked
      cell: (q) => (q.lastCompletedAt ? <Ltr>{formatDateTime(q.lastCompletedAt, locale)}</Ltr> : <span className="text-text-muted" title={t('bo.settings.jobs.noRecentSuccess')}>—</span>),
    },
    {
      key: 'state',
      header: t('bo.settings.col.state'),
      sortKey: 'state',
      cell: (q) => (
        <StatePill state={queueState(q)}>
          {t(`bo.settings.jobs.state.${q.state}`)}
          {q.note ? ` · ${q.note}` : ''}
        </StatePill>
      ),
    },
  ];
  const menu = (q: QueueHealthDto) => {
    const noFailed = q.failed === 0 ? t('adminHealth.queue.noFailed') : undefined;
    const actions: MenuAction[] = [
      { key: 'failures', label: t('bo.settings.jobs.action.failures'), onSelect: q.failed ? () => onSeeFailures(q) : undefined, disabledReason: noFailed },
      ...(canWrite
        ? [
            q.state === 'paused'
              ? { key: 'resume', label: t('bo.settings.jobs.action.resume'), onSelect: () => act(q, 'resume'), disabledReason: writeReason, separated: true }
              : { key: 'pause', label: t('bo.settings.jobs.action.pause'), onSelect: () => act(q, 'pause'), disabledReason: writeReason ?? (q.pausable ? undefined : t('adminHealth.queue.notPausable')), separated: true },
            { key: 'replay-failed', label: t('bo.settings.jobs.action.replayFailed', { count: q.failed }), onSelect: () => act(q, 'replay-failed'), disabledReason: writeReason ?? noFailed },
            { key: 'drain-failed', label: t('bo.settings.jobs.action.drainFailed', { count: q.failed }), onSelect: () => act(q, 'drain-failed'), disabledReason: writeReason ?? noFailed, destructive: true },
            ...(q.name === 'scheduler' && health.data?.schedulers.length ? [{ key: 'run-now', label: t('adminHealth.queue.action.run-now'), onSelect: () => act(q, 'run-now'), disabledReason: writeReason, separated: true }] : []),
          ]
        : []),
    ];
    return <ActionsMenu label={t('action.actions')} heading={queueLabel(q.name)} actions={actions.map((a) => (a.disabledReason ? { ...a, onSelect: undefined } : a))} />;
  };

  return (
    <div className="flex flex-col gap-3" data-testid="bo-settings-tab-queues">
      {health.data ? (
        <OpsKpiStrip label={t('bo.settings.jobs.kpis')} className="xl:grid-cols-4">
          <OpsKpiTile data-testid="bo-settings-kpi-waiting" value={formatNumber(totals.waiting)} unit={t('bo.settings.jobs.kpi.waiting')} />
          <OpsKpiTile data-testid="bo-settings-kpi-active" value={formatNumber(totals.active)} unit={t('bo.settings.jobs.kpi.active')} />
          <OpsKpiTile data-testid="bo-settings-kpi-failed" value={formatNumber(totals.failed)} unit={t('bo.settings.jobs.kpi.failed')} tone={totals.failed ? 'danger' : undefined} />
          <OpsKpiTile data-testid="bo-settings-kpi-paused" value={formatNumber(totals.paused)} unit={t('bo.settings.jobs.kpi.paused')} tone={totals.paused ? 'warning' : undefined} />
        </OpsKpiStrip>
      ) : null}
      <AdminFilterBar list={list} search={t('bo.settings.jobs.searchTask')} quick={quick} count={query.data ? t('bo.settings.jobs.countTasks', { count: query.data.total }) : undefined} />
      <AdminListBody
        testId="bo-settings-queues-list"
        filters={quick}
        query={query}
        list={list}
        columns={columns}
        rowKey={(q) => q.name}
        label={t('bo.settings.jobs.tab.queues')}
        entity={t('bo.settings.jobs.entityTask')}
        empty={{ title: t('adminHealth.queues.empty') }}
        rowActions={menu}
      />
      {health.data ? <SchedulersDialog open={schedulers} data={health.data} onClose={() => setSchedulers(false)} offline={offline} /> : null}
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm ? t(`bo.settings.jobs.confirm.${confirm.action}.title`, { queue: queueLabel(confirm.queue.name) }) : ''}
        description={
          confirm
            ? confirm.action === 'replay-failed' && replayIsCapped(confirm.queue.failed)
              ? t('adminHealth.queue.confirm.replay-failed.descriptionCapped', { count: confirm.queue.failed, max: QUEUE_REPLAY_ALL_MAX })
              : t(`adminHealth.queue.confirm.${confirm.action}.description`, { count: confirm.queue.failed })
            : undefined
        }
        confirmLabel={confirm ? t(confirm.action === 'pause' ? 'bo.settings.jobs.action.pause' : confirm.action === 'replay-failed' ? 'bo.settings.jobs.action.replayFailed' : 'bo.settings.jobs.action.drainFailed', { count: confirm.queue.failed }) : ''}
        cancelLabel={t('action.cancel')}
        closeLabel={t('action.close')}
        destructive={confirm?.action === 'drain-failed'}
        loading={busy}
        onConfirm={() => confirm && void runQueue(confirm.queue, confirm.action)}
      />
    </div>
  );
}
