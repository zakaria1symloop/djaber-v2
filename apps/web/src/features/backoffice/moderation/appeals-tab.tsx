'use client';
// New back office — « Modération », tab « Contestations » (Figma BO-04f `1160:49268`; 15 §5.3). ONE table: the refusals a
// shop contests (`GET /admin/bo/moderation/appeals`), filters by motif of the refusal, who refused, shop. The row in
// `?sheet=` opens the appeal panel of the old admin (the shop's message, its attachment, the first refusal, the answer:
// cancel the refusal or maintain it). Answering needs `admin.moderation.write`; the API refuses the moderator who took the
// first decision.
import { BO_MODERATION_DECIDERS, ModerationDecisionValues, type BoModerationAppealRowDto } from '@djaber/shared';
import { ActionsMenu, EmptyState, MonoChip, type Column, type MenuAction } from '@djaber/ui';
import { useMemo } from 'react';
import { useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { shortName, useFormats } from '@/features/admin/ui';
import { useModerationEvents } from '@/features/admin-moderation/api';
import { AppealPanel } from '@/features/admin-moderation/appeal-panel';
import { decisionLabel } from '@/features/admin-moderation/ui';
import { useRouter } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { useBoModerationSummary } from './api';
import { APPEALS_SPEC, appealsQuery, BO_MOD_PATH } from './logic';
import { Lead, RowSheet, useModGroups, useShopFilter } from './parts';

type Appeal = BoModerationAppealRowDto;

export function AppealsTab() {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const { can } = usePlatform();
  const canWrite = can('admin.moderation.write');
  const list = useListState(APPEALS_SPEC);
  const query = useAdminList<Appeal>(`${BO_MOD_PATH}/appeals`, appealsQuery(list.apiQuery()));
  const summary = useBoModerationSummary();
  useModerationEvents();
  const rows = useMemo(() => query.data?.rows ?? [], [query.data]);
  const handled = list.state.filters.handled === true;
  const shopFilter = useShopFilter(list, rows.map((r) => r.workspace));
  const g = useModGroups();
  const name = (a: Appeal) => a.item.productName ?? t(`adminMod.type.${a.item.type}`);
  const refuser = (a: Appeal) => (a.refusedBy === 'person' ? shortName(a.item.reviewer) || t('bo.moderation.by.person') : t(`bo.moderation.by.${a.refusedBy}`));

  const quick: AdminFilter[] = [
    { kind: 'multi', key: 'decision', group: g.appeal, label: t('bo.moderation.appeals.filter.reason'), options: ModerationDecisionValues.map((v) => ({ value: v, label: decisionLabel(t, v) })) },
    { kind: 'multi', key: 'refusedBy', group: g.appeal, label: t('bo.moderation.appeals.col.refusedBy'), options: BO_MODERATION_DECIDERS.map((v) => ({ value: v, label: t(`bo.moderation.by.${v}`) })) },
    { ...shopFilter, group: g.shop },
    { kind: 'toggle', key: 'handled', group: g.appeal, label: t('bo.moderation.appeals.filter.handled') },
  ];

  const menu = (a: Appeal): MenuAction[] => [
    { key: 'open', label: a.decision || !canWrite ? t('bo.moderation.appeals.action.view') : t('bo.moderation.appeals.action.answer'), onSelect: () => list.openSheet(a.id), primary: true },
    { key: 'refusal', label: t('bo.moderation.appeals.action.refusal'), onSelect: () => router.push(`/backoffice/moderation?tab=decisions&sheet=${a.item.id}`) },
    { key: 'shop', label: t('bo.moderation.action.openShop'), onSelect: () => router.push(`/backoffice/shops/${a.workspace.id}`), separated: true },
  ];

  const columns: Column<Appeal>[] = [
    {
      key: 'name',
      header: t('bo.moderation.products.col.item'),
      sortKey: 'name',
      hideable: false,
      className: 'max-w-[300px]',
      cell: (a) => (
        <div className="min-w-0">
          <div className="truncate" dir="auto">
            {name(a)}
          </div>
          <div className="line-clamp-1 ts-label-micro text-text-muted" dir="auto" title={a.message}>
            « {a.message} »
          </div>
        </div>
      ),
    },
    { key: 'workspace', header: t('bo.moderation.col.shop'), sortKey: 'workspace', className: 'max-w-[220px]', cell: (a) => <span dir="auto">{a.workspace.name}</span> },
    { key: 'refusedBy', header: t('bo.moderation.appeals.col.refusedBy'), cell: (a) => <MonoChip tone={a.refusedBy === 'person' ? 'neutral' : 'info'}>{refuser(a)}</MonoChip> },
    { key: 'decision', header: t('bo.moderation.col.reason'), hideBelow: 'lg', cell: (a) => decisionLabel(t, a.item.decision, a.item.type) },
    ...(handled
      ? [{ key: 'answer', header: t('bo.moderation.appeals.col.answer'), cell: (a: Appeal) => (a.decision ? <MonoChip tone={a.decision === 'overturned' ? 'success' : 'danger'}>{t(`adminMod.appeal.decision.${a.decision}`)}</MonoChip> : <span className="text-text-muted">—</span>) }]
      : [
          {
            key: 'deadlineAt',
            header: t('bo.moderation.appeals.col.deadline'),
            sortKey: 'deadlineAt',
            hideBelow: 'lg' as const,
            cell: (a: Appeal) => (
              <span className={a.overdue ? 'whitespace-nowrap text-accent-alert' : 'whitespace-nowrap'} title={f.dateTime(a.deadlineAt)}>
                {f.short(a.deadlineAt)}
              </span>
            ),
          },
        ]),
    {
      key: 'submittedAt',
      header: t('bo.moderation.answers.col.received'),
      sortKey: 'submittedAt',
      align: 'end',
      cell: (a) => (
        <span className="whitespace-nowrap" title={f.dateTime(a.submittedAt)}>
          {f.ago(a.submittedAt)}
        </span>
      ),
    },
  ];

  const open = rows.find((a) => a.id === list.state.sheet);
  return (
    <div className="flex flex-col gap-4" data-testid="bo-moderation-tab-appeals">
      {summary.data ? <Lead>{t('bo.moderation.appeals.lead', { count: summary.data.appealsPending })}</Lead> : null}
      <AdminFilterBar list={list} search={t('bo.moderation.appeals.search')} quick={quick} count={query.data ? t('bo.moderation.appeals.count', { count: query.data.total }) : undefined} />
      <AdminListBody<Appeal>
        query={query}
        list={list}
        columns={columns}
        rowKey={(a) => a.id}
        label={t('bo.moderation.tab.appeals')}
        entity={t('bo.moderation.appeals.entity')}
        empty={{ title: t('bo.moderation.appeals.empty.title'), description: t('bo.moderation.appeals.empty.description') }}
        filters={quick}
        onRowClick={(a) => list.openSheet(a.id)}
        rowActions={(a) => <ActionsMenu label={t('admin.common.actions')} actions={menu(a)} heading={name(a)} />}
        testId="bo-moderation-appeals-list"
      />
      <RowSheet list={list} ids={rows.map((a) => a.id)} title={open ? name(open) : t('bo.moderation.appeals.sheetTitle')} subtitle={open ? `${open.workspace.name} · ${refuser(open)}` : undefined} testId="bo-moderation-appeals-sheet">
        {open ? (
          <AppealPanel key={`${open.id}:${open.decision ?? ''}`} appeal={open} canWrite={canWrite} />
        ) : query.isPending ? null : (
          // the appeal of the address is not on this page of the list (answered meanwhile, or another filter)
          <EmptyState title={t('bo.moderation.appeals.gone.title')} description={t('bo.moderation.appeals.gone.description')} />
        )}
      </RowSheet>
    </div>
  );
}
