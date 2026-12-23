'use client';
// New back office — « Modération », tab « Boutiques à surveiller » (Figma BO-04c `1160:46364`; 15 §5.3). ONE table: every
// shop as moderation sees it (`GET /admin/bo/moderation/shops`) — trust level, refusals of the last 30 days, reports about
// the shop, and whether its suspension is proposed (5 counterfeit refusals in 90 days; a person decides, never the system).
// Writes are the dialogs of the old admin: trust level (`admin.moderation.write`), suspend / reactivate
// (`admin.workspaces.write`) — each asks a reason and is kept in the journal.
import { TrustLevelValues, type BoModerationShopRowDto, type PlanAdminDto } from '@djaber/shared';
import { ActionsMenu, MonoChip, OpsKpiStrip, OpsKpiTile, type Column, type MenuAction } from '@djaber/ui';
import { useState } from 'react';
import { useAdminGet, useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { AdminPill, Num, shortName, useFormats } from '@/features/admin/ui';
import { ReasonOnlyDialog, SuspendDialog, TrustLevelDialog } from '@/features/admin/workspaces/dialogs';
import { useGeoWilayas } from '@/features/delivery/api';
import { wilayaLabel } from '@/features/delivery/geo';
import { useRouter } from '@/i18n/navigation';
import { useLocaleCode, useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { useBoModerationRefresh, useBoModerationSummary } from './api';
import { BO_MOD_PATH, SHOPS_SPEC } from './logic';
import { BoThumb } from '../kit';
import { useBoRelationFilter } from '../relation-filter';
import { dialogShop, Lead, useModGroups } from './parts';

const STATUSES = ['active', 'suspended', 'deletion_scheduled'] as const;
type Shop = BoModerationShopRowDto;

export function ShopsTab() {
  const t = useT();
  const f = useFormats();
  const locale = useLocaleCode();
  const router = useRouter();
  const { can } = usePlatform();
  const canTrust = can('admin.moderation.write');
  const canSuspend = can('admin.workspaces.write');
  const list = useListState(SHOPS_SPEC);
  const query = useAdminList<Shop>(`${BO_MOD_PATH}/shops`, list.apiQuery());
  const summary = useBoModerationSummary();
  const plans = useAdminGet<PlanAdminDto[]>('/admin/plans');
  const wilayas = useGeoWilayas();
  const refresh = useBoModerationRefresh();
  const [dialog, setDialog] = useState<{ kind: 'trust' | 'suspend' | 'reactivate'; shop: Shop } | null>(null);
  const close = () => {
    setDialog(null);
    void refresh();
  };

  const g = useModGroups();
  const owner = useBoRelationFilter(list, { key: 'ownerId', label: t('bo.moderation.shops.filter.owner'), entity: 'owner' });
  const quick: AdminFilter[] = [
    { kind: 'multi', key: 'trustLevel', group: g.follow, label: t('admin.ws.filter.trust'), options: TrustLevelValues.map((v) => ({ value: v, label: t(`enum.Workspace.trustLevel.${v}`) })) },
    { kind: 'multi', key: 'planSlug', group: g.shop, label: t('admin.common.plan'), options: (plans.data ?? []).map((p) => ({ value: p.slug, label: p.name })) },
    { kind: 'single', key: 'proposal', group: g.follow, label: t('bo.moderation.shops.col.proposal'), options: [{ value: 'suspend', label: t('bo.moderation.shops.filter.proposed') }] },
    { kind: 'single', key: 'wilayaId', group: g.shop, label: t('admin.ws.filter.wilaya'), options: (wilayas.data ?? []).map((w) => ({ value: String(w.id), label: wilayaLabel(w, locale) })) },
  ];
  const panel: AdminFilter[] = [{ ...owner, group: g.shop }, { kind: 'multi', key: 'status', group: g.shop, label: t('admin.common.status'), options: STATUSES.map((v) => ({ value: v, label: t(`enum.Workspace.status.${v}`) })) }];

  const menu = (shop: Shop): MenuAction[] => [
    { key: 'open', label: t('bo.moderation.action.openShop'), onSelect: () => router.push(`/backoffice/shops/${shop.id}`), primary: true },
    { key: 'pending', label: t('bo.moderation.shops.action.pending'), onSelect: () => router.push(`/backoffice/moderation?workspaceId=${shop.id}`) },
    { key: 'decisions', label: t('bo.moderation.shops.action.decisions'), onSelect: () => router.push(`/backoffice/moderation?tab=decisions&workspaceId=${shop.id}`) },
    ...(canTrust ? [{ key: 'trust', label: t('bo.moderation.action.trust'), onSelect: () => setDialog({ kind: 'trust', shop }), separated: true }] : []),
    ...(canSuspend
      ? shop.status === 'suspended'
        ? [{ key: 'reactivate', label: t('bo.moderation.shops.action.reactivate'), onSelect: () => setDialog({ kind: 'reactivate', shop }), separated: !canTrust }]
        : [{ key: 'suspend', label: t('bo.moderation.action.suspend'), onSelect: () => setDialog({ kind: 'suspend', shop }), destructive: true, separated: !canTrust }]
      : []),
  ];

  const columns: Column<Shop>[] = [
    {
      key: 'name',
      header: t('bo.moderation.col.shop'),
      sortKey: 'name',
      hideable: false,
      className: 'max-w-[280px]',
      cell: (r) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <BoThumb src={r.logoUrl} name={r.name} />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate" dir="auto">
                {r.name}
              </span>
              {r.status !== 'active' ? <AdminPill group="Workspace.status" value={r.status}>{t(`enum.Workspace.status.${r.status}`)}</AdminPill> : null}
            </div>
            <div className="truncate ts-label-micro text-text-muted" dir="auto">
              {r.owner ? shortName(r.owner) : '—'}
            </div>
          </div>
        </div>
      ),
    },
    { key: 'plan', header: t('admin.common.plan'), hideBelow: 'lg', cell: (r) => r.plan.name },
    { key: 'trustLevel', header: t('bo.moderation.shops.col.level'), sortKey: 'trustLevel', cell: (r) => <AdminPill group="Workspace.trustLevel" value={r.trustLevel}>{t(`enum.Workspace.trustLevel.${r.trustLevel}`)}</AdminPill> },
    { key: 'refused30d', header: t('bo.moderation.shops.col.refused'), sortKey: 'refused30d', align: 'end', cell: (r) => <Num value={r.refused30d} /> },
    { key: 'reports30d', header: t('bo.moderation.shops.col.reports'), sortKey: 'reports30d', align: 'end', cell: (r) => <Num value={r.reports30d} /> },
    {
      key: 'proposal',
      header: t('bo.moderation.shops.col.proposal'),
      sortKey: 'counterfeit90d',
      cell: (r) => (r.proposal === 'suspend' ? <MonoChip tone="danger">{t('bo.moderation.shops.proposal.suspend', { count: r.counterfeit90d })}</MonoChip> : <span className="text-text-muted">{t('bo.moderation.shops.proposal.none')}</span>),
    },
    {
      key: 'since',
      header: t('bo.moderation.shops.col.since'),
      hideBelow: 'xl',
      cell: (r) => (
        <span className="whitespace-nowrap" title={r.trustChangedAt ? t('bo.moderation.shops.since.changed') : t('bo.moderation.shops.since.created')}>
          {f.short(r.trustChangedAt ?? r.createdAt)}
        </span>
      ),
    },
  ];

  const s = summary.data?.shops;
  return (
    <div className="flex flex-col gap-4" data-testid="bo-moderation-tab-shops">
      {s ? <Lead>{t('bo.moderation.shops.lead', { proposed: s.suspensionProposed, watch: s.watch })}</Lead> : null}
      <OpsKpiStrip label={t('bo.moderation.shops.kpi.label')}>
        <OpsKpiTile data-kpi="watch" value={f.num(s?.watch)} unit={t('bo.moderation.shops.kpi.watch')} tone={s?.watch ? 'warning' : undefined} />
        <OpsKpiTile data-kpi="proposed" value={f.num(s?.suspensionProposed)} unit={t('bo.moderation.shops.kpi.proposed')} tone={s?.suspensionProposed ? 'danger' : undefined} />
        <OpsKpiTile data-kpi="suspended" value={f.num(s?.suspendedThisMonth)} unit={t('bo.moderation.shops.kpi.suspended')} />
        <OpsKpiTile data-kpi="refused" value={f.num(s?.refused30d)} unit={t('bo.moderation.shops.kpi.refused')} />
        <OpsKpiTile data-kpi="trusted" value={f.num(s?.trusted)} unit={t('bo.moderation.shops.kpi.trusted')} />
      </OpsKpiStrip>
      <AdminFilterBar list={list} search={t('bo.moderation.shops.search')} quick={quick} panel={panel} count={query.data ? t('bo.moderation.shops.count', { count: query.data.total }) : undefined} />
      <AdminListBody<Shop>
        query={query}
        list={list}
        columns={columns}
        rowKey={(r) => r.id}
        label={t('bo.moderation.tab.shops')}
        entity={t('bo.moderation.shops.entity')}
        empty={{ title: t('bo.moderation.shops.empty.title'), description: t('bo.moderation.shops.empty.description') }}
        filters={[...quick, ...panel]}
        rowActions={(r) => <ActionsMenu label={t('admin.common.actions')} actions={menu(r)} heading={r.name} />}
        testId="bo-moderation-shops-list"
      />
      <TrustLevelDialog ws={dialog?.kind === 'trust' ? dialogShop(dialog.shop) : null} open={dialog?.kind === 'trust'} onClose={close} />
      <SuspendDialog ws={dialog?.kind === 'suspend' ? dialogShop(dialog.shop) : null} open={dialog?.kind === 'suspend'} onClose={close} />
      <ReasonOnlyDialog kind="reactivate" ws={dialog?.kind === 'reactivate' ? dialogShop(dialog.shop) : null} open={dialog?.kind === 'reactivate'} onClose={close} />
    </div>
  );
}
