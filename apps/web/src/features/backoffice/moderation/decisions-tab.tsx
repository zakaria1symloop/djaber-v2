'use client';
// New back office — « Modération », tab « Décisions déjà prises » (Figma BO-04g `1160:50143`; 15 §5.3). ONE table: every
// decision taken on a product, an agent name or a category (`GET /admin/bo/moderation/decisions`) — by a person, by the AI
// alone or by the local rules — with filters by outcome, who decided, motif, shop and period. The row in `?sheet=` opens
// the review panel of the old admin, read only once decided; a product the AI or the rules validated alone can still be
// removed there (« Rejeter », `admin.moderation.write`) while it is the current version.
import { BO_MODERATION_DECIDERS, BO_MODERATION_OUTCOMES, ModerationDecisionValues, type BoModerationDecisionRowDto } from '@djaber/shared';
import { ActionsMenu, MonoChip, type Column, type MenuAction } from '@djaber/ui';
import { useMemo, useState } from 'react';
import { useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { shortName, useFormats } from '@/features/admin/ui';
import { useAssignees, useModerationEvents } from '@/features/admin-moderation/api';
import { BulkRejectDialog } from '@/features/admin-moderation/dialogs';
import { decisionState, MOD_TYPES, shortMessage } from '@/features/admin-moderation/logic';
import { ReviewPanel } from '@/features/admin-moderation/review-panel';
import { decisionLabel, itemTitle } from '@/features/admin-moderation/ui';
import { useRouter } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { useBoModerationSummary } from './api';
import { aiSharePct, BO_MOD_PATH, DECISIONS_SPEC } from './logic';
import { Lead, RowSheet, useModGroups, useShopFilter } from './parts';

type Row = BoModerationDecisionRowDto;
const OUTCOME_TONE = { approved: 'success', refused: 'danger', changes_requested: 'warning' } as const;

export function DecisionsTab() {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const { can } = usePlatform();
  const canWrite = can('admin.moderation.write');
  const list = useListState(DECISIONS_SPEC);
  const query = useAdminList<Row>(`${BO_MOD_PATH}/decisions`, list.apiQuery());
  const summary = useBoModerationSummary();
  const team = useAssignees();
  useModerationEvents();
  const rows = useMemo(() => query.data?.rows ?? [], [query.data]);
  const [removing, setRemoving] = useState<Row | null>(null);
  const shopFilter = useShopFilter(list, rows.map((r) => r.workspace));
  const g = useModGroups();
  const decider = (r: Row) => (r.decidedBy === 'person' ? shortName(r.reviewer) || t('bo.moderation.by.person') : t(`bo.moderation.by.${r.decidedBy}`));

  const quick: AdminFilter[] = [
    { kind: 'multi', key: 'outcome', group: g.decision, label: t('bo.moderation.decisions.col.decision'), options: BO_MODERATION_OUTCOMES.map((v) => ({ value: v, label: t(`bo.moderation.outcome.${v}`) })) },
    { kind: 'multi', key: 'decidedBy', group: g.decision, label: t('bo.moderation.decisions.col.by'), options: BO_MODERATION_DECIDERS.map((v) => ({ value: v, label: t(`bo.moderation.by.${v}`) })) },
    { kind: 'single', key: 'reviewerId', group: g.decision, label: t('bo.moderation.decisions.filter.reviewer'), options: (team.data ?? []).map((m) => ({ value: m.id, label: m.name })) },
    { kind: 'multi', key: 'decision', group: g.decision, label: t('bo.moderation.col.reason'), options: ModerationDecisionValues.map((v) => ({ value: v, label: decisionLabel(t, v) })) },
    { ...shopFilter, group: g.shop },
    { kind: 'date', key: 'period', group: g.decision, label: t('bo.moderation.filter.period'), from: 'from', to: 'to' },
  ];
  const panel: AdminFilter[] = [{ kind: 'multi', key: 'type', group: g.product, label: t('adminMod.filter.type'), options: MOD_TYPES.map((v) => ({ value: v, label: t(`adminMod.filter.type.${v}`) })) }];

  const menu = (r: Row): MenuAction[] => {
    // offered only where the API allows it: the current version of a product validated without a person
    const remove = decisionState(r, 'reject', canWrite);
    const appeal = r.appeal;
    return [
      { key: 'open', label: t('bo.moderation.decisions.action.review'), onSelect: () => list.openSheet(r.id), primary: true },
      ...(canWrite && remove.enabled ? [{ key: 'remove', label: t('bo.moderation.decisions.action.remove'), onSelect: () => setRemoving(r), destructive: true }] : []),
      ...(appeal ? [{ key: 'appeal', label: t('bo.moderation.decisions.action.appeal'), onSelect: () => router.push(`/backoffice/moderation?tab=appeals${appeal.decision ? '&handled=1' : ''}&sheet=${appeal.id}`) }] : []),
      { key: 'shop', label: t('bo.moderation.action.openShop'), onSelect: () => router.push(`/backoffice/shops/${r.workspace.id}`), separated: true },
    ];
  };

  const columns: Column<Row>[] = [
    {
      key: 'name',
      header: t('bo.moderation.decisions.col.item'),
      sortKey: 'name',
      hideable: false,
      className: 'max-w-[300px]',
      cell: (r) => (
        <div className="min-w-0">
          <div className="truncate" dir="auto">
            {itemTitle(t, r)}
          </div>
          <div className="truncate ts-label-micro text-text-muted" dir="auto">
            {r.workspace.name}
            {r.type === 'product' ? '' : ` · ${t(`adminMod.type.${r.type}`)}`}
          </div>
        </div>
      ),
    },
    { key: 'status', header: t('bo.moderation.decisions.col.decision'), cell: (r) => <MonoChip tone={OUTCOME_TONE[r.outcome]}>{t(`adminMod.status.${r.status}`)}</MonoChip> },
    { key: 'by', header: t('bo.moderation.decisions.col.by'), cell: (r) => <MonoChip tone={r.decidedBy === 'person' ? 'neutral' : 'info'}>{decider(r)}</MonoChip> },
    {
      key: 'reason',
      header: t('bo.moderation.col.reason'),
      hideBelow: 'lg',
      className: 'max-w-[320px]',
      cell: (r) =>
        r.decision || r.merchantMessage ? (
          <div className="min-w-0">
            {r.decision ? <div className="truncate">{decisionLabel(t, r.decision, r.type)}</div> : null}
            {r.merchantMessage ? (
              <div className="line-clamp-1 ts-label-micro text-text-muted" dir="auto" title={r.merchantMessage}>
                {shortMessage(r.merchantMessage)}
              </div>
            ) : null}
          </div>
        ) : (
          <span className="text-text-muted">—</span>
        ),
    },
    { key: 'decidedAt', header: t('bo.moderation.decisions.col.date'), sortKey: 'decidedAt', align: 'end', cell: (r) => <span className="whitespace-nowrap">{f.shortTime(r.decidedAt)}</span> },
  ];

  const share = aiSharePct(summary.data);
  const open = rows.find((r) => r.id === list.state.sheet);
  return (
    <div className="flex flex-col gap-4" data-testid="bo-moderation-tab-decisions">
      {summary.data ? <Lead>{share === null ? t('bo.moderation.decisions.leadNone') : t('bo.moderation.decisions.lead', { count: summary.data.decisions30d, share })}</Lead> : null}
      <AdminFilterBar list={list} search={t('bo.moderation.decisions.search')} quick={quick} panel={panel} count={query.data ? t('bo.moderation.decisions.count', { count: query.data.total }) : undefined} />
      <AdminListBody<Row>
        query={query}
        list={list}
        columns={columns}
        rowKey={(r) => r.id}
        label={t('bo.moderation.tab.decisions')}
        entity={t('bo.moderation.decisions.entity')}
        empty={{ title: t('bo.moderation.decisions.empty.title'), description: t('bo.moderation.decisions.empty.description') }}
        filters={[...quick, ...panel]}
        onRowClick={(r) => list.openSheet(r.id)}
        rowActions={(r) => <ActionsMenu label={t('admin.common.actions')} actions={menu(r)} heading={itemTitle(t, r)} />}
        testId="bo-moderation-decisions-list"
      />
      <RowSheet list={list} ids={rows.map((r) => r.id)} title={open ? itemTitle(t, open) : t('bo.moderation.decisions.sheetTitle')} subtitle={open ? `${open.workspace.name} · ${decider(open)}` : undefined} testId="bo-moderation-decisions-sheet">
        {list.state.sheet ? <ReviewPanel key={list.state.sheet} id={list.state.sheet} fallback={open} canWrite={canWrite} onDecided={() => list.openSheet(null)} /> : null}
      </RowSheet>
      <BulkRejectDialog single open={!!removing} onClose={() => setRemoving(null)} items={removing ? [{ id: removing.id, name: itemTitle(t, removing) }] : []} onDone={() => undefined} />
    </div>
  );
}
