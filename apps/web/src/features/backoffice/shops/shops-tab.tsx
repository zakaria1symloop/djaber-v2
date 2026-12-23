'use client';
// /backoffice/shops — tab « Boutiques » (Figma BO-02 list `1131:46257`, BO-02c filters `1159:45318`, BO-00b list rules
// `1153:47200`). One list on `GET /admin/workspaces`: search, quick dropdown filters, « Tous les filtres » (every filter,
// in sections named after the record it belongs to: the shop, its subscription, its activity, its AI / pages / couriers,
// its follow-up; the owner is picked among the people), active chips, sortable headers, pagination — all in the URL. A row opens the record page of the shop; `Actions ⌄` = `row.actions`.
import { CourierProviderValues, type AdminWorkspaceRowDto, type PlanAdminDto } from '@djaber/shared';
import { ActionsMenu, Ltr, type Column } from '@djaber/ui';
import { useMemo } from 'react';
import { useAdminGet, useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { courierLabel, Num, ShortDate, shortName, useFormats } from '@/features/admin/ui';
import { creditsText, WorkspaceStateCell, WorkspaceSubscriptionCell } from '@/features/admin/workspaces/status';
import { useGeoWilayas } from '@/features/delivery/api';
import { wilayaLabel } from '@/features/delivery/geo';
import { useRouter } from '@/i18n/navigation';
import { useLocaleCode, useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { BoIdentity } from '../kit';
import { useBoRelationFilter } from '../relation-filter';
import { dueState } from './logic';
import type { ShopActions } from './shop-actions';
import { BO_SHOPS_LIST } from './specs';

export const shopHref = (id: string, tab?: string) => `/backoffice/shops/${id}${tab ? `?tab=${tab}` : ''}`;

export function ShopsTab({ actions, total, onCreate }: { actions: ShopActions; /** every shop of the platform, for « n sur total » */ total: number | null; onCreate?: () => void }) {
  const t = useT();
  const f = useFormats();
  const locale = useLocaleCode();
  const router = useRouter();
  const list = useListState(BO_SHOPS_LIST);
  const query = useAdminList<AdminWorkspaceRowDto>('/admin/workspaces', list.apiQuery());
  const plans = useAdminGet<PlanAdminDto[]>('/admin/plans');
  const wilayas = useGeoWilayas();
  const now = useMemo(() => new Date(), []);
  const openShop = (id: string) => router.push(shopHref(id));

  // the sections of « Tous les filtres » (Figma BO-02c): one per record the filter belongs to
  const g = useMemo(() => ({ shop: t('bo.shops.group.shop'), subscription: t('bo.shops.group.subscription'), activity: t('bo.shops.group.activity'), ai: t('bo.shops.group.ai'), follow: t('bo.shops.group.follow') }), [t]);
  const owner = useBoRelationFilter(list, { key: 'ownerId', label: t('bo.shops.filter.owner'), entity: 'owner' });
  const quick: AdminFilter[] = useMemo(
    () => [
      { kind: 'multi', key: 'planSlug', group: g.shop, label: t('bo.shops.filter.plan'), options: (plans.data ?? []).map((p) => ({ value: p.slug, label: p.name })) },
      { kind: 'multi', key: 'status', group: g.shop, label: t('bo.shops.col.state'), options: (['active', 'suspended', 'deletion_scheduled'] as const).map((v) => ({ value: v, label: t(`enum.Workspace.status.${v}`) })) },
      { kind: 'multi', key: 'subscriptionStatus', group: g.subscription, label: t('admin.ws.filter.subscription'), options: (['trial', 'active', 'dunning', 'expired', 'cancelled'] as const).map((v) => ({ value: v, label: t(`enum.Subscription.status.${v}`) })) },
      { kind: 'date', key: 'created', group: g.shop, label: t('bo.shops.filter.created'), from: 'createdFrom', to: 'createdTo' },
      { kind: 'single', key: 'wilayaId', group: g.shop, label: t('admin.ws.filter.wilaya'), options: (wilayas.data ?? []).map((w) => ({ value: String(w.id), label: wilayaLabel(w, locale) })) },
      { kind: 'single', key: 'agentState', group: g.ai, label: t('bo.shops.filter.agent'), options: (['active', 'paused', 'none'] as const).map((v) => ({ value: v, label: t(`bo.shops.filter.agent.${v}`) })) },
      { kind: 'multi', key: 'platform', group: g.ai, label: t('bo.shops.filter.network'), options: (['facebook', 'instagram'] as const).map((v) => ({ value: v, label: t(`bo.shops.network.${v}`) })) },
      { kind: 'multi', key: 'courier', group: g.ai, label: t('bo.shops.filter.courier'), options: CourierProviderValues.map((v) => ({ value: v, label: courierLabel(t, v) })) },
    ],
    [t, g, plans.data, wilayas.data, locale],
  );
  const rest: AdminFilter[] = useMemo(
    () => [
      { kind: 'multi', key: 'trustLevel', group: g.shop, label: t('admin.ws.filter.trust'), options: (['new', 'standard', 'trusted', 'watch'] as const).map((v) => ({ value: v, label: t(`enum.Workspace.trustLevel.${v}`) })) },
      { kind: 'single', key: 'renewal', group: g.subscription, label: t('bo.shops.filter.renewal'), options: (['today', '7d', '30d', 'overdue'] as const).map((v) => ({ value: v, label: t(`bo.shops.filter.renewal.${v}`) })) },
      { kind: 'range', key: 'orders', group: g.activity, label: t('bo.shops.filter.orders'), min: 'minOrders', max: 'maxOrders' },
      { kind: 'range', key: 'revenue', group: g.activity, label: t('bo.shops.filter.revenue'), min: 'minRevenue', max: 'maxRevenue', unit: 'DA' },
      { kind: 'single', key: 'credits', group: g.ai, label: t('bo.shops.filter.credits'), options: (['lt20', 'exhausted'] as const).map((v) => ({ value: v, label: t(`admin.ws.filter.credits.${v}`) })) },
      { kind: 'toggle', key: 'needsReconnect', group: g.ai, label: t('bo.shops.filter.reconnect') },
      { kind: 'single', key: 'inactiveDays', group: g.activity, label: t('admin.ws.filter.activity'), options: ['7', '30', '90'].map((v) => ({ value: v, label: t('admin.ws.filter.inactive', { days: Number(v) }) })) },
      { kind: 'range', key: 'pages', group: g.activity, label: t('admin.ws.col.pages'), min: 'minPages', max: 'maxPages' },
      { kind: 'range', key: 'products', group: g.activity, label: t('admin.ws.filter.products'), min: 'minProducts', max: 'maxProducts' },
      { kind: 'toggle', key: 'noOpenTicket', group: g.follow, label: t('bo.shops.filter.noTicket'), hint: t('bo.shops.filter.noTicket.hint') },
      { kind: 'toggle', key: 'reported', group: g.follow, label: t('bo.shops.filter.reported'), hint: t('bo.shops.filter.reported.hint') },
    ],
    [t, g],
  );
  // the owner is a person: picked among the owners, right after the shop's own filters
  const panel: AdminFilter[] = useMemo(() => [{ ...owner, group: g.shop }, ...rest], [owner, rest, g]);


  /** the line under the name: who owns the shop and how many people work in it */
  const under = (r: AdminWorkspaceRowDto) => {
    const owner = r.owner.id ? shortName(r.owner) || r.owner.email : '';
    const members = r.members !== undefined ? t('bo.shops.row.members', { count: r.members }) : '';
    if (!owner) return t('bo.shops.row.noOwner');
    return [owner, r.owner.emailVerified ? null : t('bo.shops.row.ownerUnverified'), members].filter(Boolean).join(' · ');
  };
  const due = (r: AdminWorkspaceRowDto) => {
    const state = dueState(r.periodEnd, now);
    if (state === 'none') return <span className="text-text-muted">—</span>;
    return (
      <span className={state === 'overdue' ? 'whitespace-nowrap text-accent-alert' : state === 'soon' ? 'whitespace-nowrap text-accent-starred' : 'whitespace-nowrap'} title={f.date(r.periodEnd)}>
        {f.short(r.periodEnd)}
      </span>
    );
  };
  const columns: Column<AdminWorkspaceRowDto>[] = [
    {
      key: 'name',
      header: t('bo.shops.col.shop'),
      sortKey: 'name',
      hideable: false,
      className: 'max-w-[260px]',
      cell: (r) => <BoIdentity name={r.name} sub={under(r)} src={r.logoUrl} title={`${r.name} · ${r.owner.email}`} />,
    },
    {
      key: 'plan',
      header: t('bo.shops.filter.plan'),
      sortKey: 'plan',
      cell: (r) => (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <span className="whitespace-nowrap">{r.plan.name}</span>
          {r.subscriptionStatus !== 'active' ? <WorkspaceSubscriptionCell ws={r} /> : null}
        </span>
      ),
    },
    { key: 'periodEnd', header: t('bo.shops.col.due'), sortKey: 'periodEnd', cell: due },
    {
      key: 'credits',
      header: t('admin.ws.col.credits'),
      sortKey: 'creditsUsed',
      cell: (r) => (
        <Ltr className={r.credits.exhausted ? 'whitespace-nowrap tabular-nums text-accent-alert' : 'whitespace-nowrap tabular-nums'}>
          {creditsText(r.credits, f.num, t)}
          {r.credits.exhausted ? ` · ${t('admin.ws.credits.exhausted')}` : ''}
        </Ltr>
      ),
    },
    {
      key: 'pages',
      header: t('admin.ws.col.pages'),
      sortKey: 'pages',
      hideBelow: 'lg',
      cell: (r) => (
        <span className="whitespace-nowrap">
          <Num value={r.pages.count} />
          {r.pages.platforms.length ? <span className="text-text-muted"> · {r.pages.platforms.map((p) => t(`bo.shops.network.${p === 'instagram' ? 'instagram' : 'facebook'}`)).join(', ')}</span> : null}
        </span>
      ),
    },
    { key: 'orders', header: t('bo.shops.col.orders30'), sortKey: 'orders', align: 'end', hideBelow: 'lg', cell: (r) => <Num value={r.orders30d} /> },
    { key: 'status', header: t('bo.shops.col.state'), sortKey: 'status', cell: (r) => <WorkspaceStateCell ws={r} /> },
    { key: 'created', header: t('bo.shops.col.created'), sortKey: 'createdAt', hideBelow: 'xl', cell: (r) => <ShortDate iso={r.createdAt} /> },
  ];
  const menu = (r: AdminWorkspaceRowDto) => (
    <ActionsMenu label={t('action.actions')} heading={[r.name, r.plan.name, t(`enum.Workspace.status.${r.status}`)].join(' · ')} actions={actions.menu(r)} />
  );
  const count = !query.data ? undefined : list.filtered && total !== null && total !== query.data.total ? t('bo.shops.list.countFiltered', { count: query.data.total, total }) : t('bo.shops.list.count', { count: query.data.total });

  return (
    <div className="flex flex-col gap-3" data-testid="bo-shops-tab-shops">
      <AdminFilterBar list={list} search={t('bo.shops.list.search')} quick={quick} panel={panel} count={count} />
      <AdminListBody
        testId="bo-shops-list"
        filters={[...quick, ...panel]}
        query={query}
        list={list}
        columns={columns}
        rowKey={(r) => r.id}
        label={t('nav.bo.shops')}
        entity={t('bo.shops.entity')}
        empty={{ title: t('bo.shops.list.empty.title'), description: t('bo.shops.list.empty.description'), action: onCreate ? { label: t('bo.shops.create'), onClick: onCreate } : undefined }}
        rowActions={menu}
        onRowClick={(r) => openShop(r.id)}
        card={(r) => (
          <div className="flex items-center gap-3 px-3 py-3">
            <button type="button" onClick={() => openShop(r.id)} className="min-w-0 flex-1 text-start">
              <span className="block truncate text-[14px] font-medium">{r.name}</span>
              <span className="flex flex-wrap items-center gap-2 ts-label-meta text-text-muted">
                {r.plan.name} {r.status !== 'active' ? <WorkspaceStateCell ws={r} /> : null} <WorkspaceSubscriptionCell ws={r} />
              </span>
            </button>
            {menu(r)}
          </div>
        )}
      />
    </div>
  );
}
