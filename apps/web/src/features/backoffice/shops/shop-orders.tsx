'use client';
// /backoffice/shops/[id]?tab=orders — tab « Commandes & livraison » (Figma BO-02i `1157:49357`): the figures of the shop
// over the period and ONE table, its orders, on `GET /admin/bo/shops/:id/orders`. Read-only, and WITHOUT the customer's
// name or phone: platform staff do not read customers' identities here (spec 15 §5.2). To change an order, the
// administrator opens the shop and acts as its owner — written in the journal.
// Filters (owner's test of 23/12/2026): the row of the frame — État · Créée par · Transporteur · Wilaya · 📅 Période —
// where « Créée par » picks a member of the shop and « Wilaya » a wilaya; « Tous les filtres » adds the origin of the
// order, the AI agent that took it and the page it came from, in sections. The frame's column « CLIENT » is not drawn.
import { OrderSourceValues, OrderStatusValues, ShipmentProviderValues, type AdminWorkspaceDetailDto, type BoShopsOrderRowDto, type BoShopsOrdersStatsDto } from '@djaber/shared';
import { FrameNote, Ltr, StatusPill, type Column } from '@djaber/ui';
import { useMemo } from 'react';
import { useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { courierLabel, Money, useFormats } from '@/features/admin/ui';
import { useGeoWilayas } from '@/features/delivery/api';
import { wilayaLabel } from '@/features/delivery/geo';
import { useLocaleCode, useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { BoThumb } from '../kit';
import { useBoRelationFilter } from '../relation-filter';
import { pctText } from './logic';
import { Panel, Tiles } from './parts';
import { BO_SHOP_ORDERS_LIST } from './specs';

export function ShopOrders({ ws }: { ws: AdminWorkspaceDetailDto }) {
  const t = useT();
  const f = useFormats();
  const locale = useLocaleCode();
  const list = useListState(BO_SHOP_ORDERS_LIST);
  const query = useAdminList<BoShopsOrderRowDto, { stats?: BoShopsOrdersStatsDto }>(`/admin/bo/shops/${ws.id}/orders`, list.apiQuery());
  const wilayas = useGeoWilayas();
  const stats = query.data?.meta?.stats ?? null;
  const wilayaName = (id: number | null) => {
    if (id === null) return null;
    const w = (wilayas.data ?? []).find((x) => x.id === id);
    return w ? wilayaLabel(w, locale) : String(id);
  };

  // the records an order is linked to, each picked in a list of the shop's own records
  const member = useBoRelationFilter(list, { key: 'createdById', label: t('bo.shops.orders.col.source'), entity: 'member', workspaceId: ws.id });
  const wilaya = useBoRelationFilter(list, { key: 'wilayaId', label: t('admin.ws.filter.wilaya'), entity: 'wilaya' });
  const agent = useBoRelationFilter(list, { key: 'agentId', label: t('bo.shops.filter.agent'), entity: 'agent', workspaceId: ws.id });
  const page = useBoRelationFilter(list, { key: 'channelId', label: t('bo.shops.ai.col.page'), entity: 'channel', workspaceId: ws.id });
  const g = useMemo(() => ({ order: t('bo.shops.group.order'), origin: t('bo.shops.group.origin'), delivery: t('bo.shops.group.delivery') }), [t]);
  const quick: AdminFilter[] = [
    { kind: 'multi', key: 'status', group: g.order, label: t('bo.shops.col.state'), options: OrderStatusValues.map((v) => ({ value: v, label: t(`enum.Order.status.${v}`) })) },
    { ...member, group: g.origin },
    { kind: 'multi', key: 'provider', group: g.delivery, label: t('bo.shops.filter.courier'), options: ShipmentProviderValues.map((v) => ({ value: v, label: courierLabel(t, v) })) },
    { ...wilaya, group: g.delivery },
    { kind: 'date', key: 'period', group: g.order, label: t('admin.subs.filter.period'), from: 'from', to: 'to' },
  ];
  const panel: AdminFilter[] = [
    { kind: 'multi', key: 'source', group: g.origin, label: t('bo.shops.orders.filter.source'), options: OrderSourceValues.map((v) => ({ value: v, label: t(`enum.Order.source.${v}`) })) },
    { ...agent, group: g.origin },
    { ...page, group: g.origin },
  ];
  const columns: Column<BoShopsOrderRowDto>[] = [
    { key: 'number', header: t('admin.subs.col.number'), sortKey: 'number', hideable: false, cell: (o) => <Ltr className="font-mono text-[12px]">{o.number}</Ltr> },
    { key: 'orderedAt', header: t('admin.subs.col.date'), sortKey: 'orderedAt', cell: (o) => <span className="whitespace-nowrap">{f.shortTime(o.orderedAt)}</span> },
    { key: 'wilaya', header: t('admin.ws.filter.wilaya'), hideBelow: 'lg', cell: (o) => wilayaName(o.wilayaId) ?? <span className="text-text-muted">—</span> },
    { key: 'total', header: t('bo.shops.orders.col.total'), sortKey: 'total', align: 'end', cell: (o) => <Money value={o.total} /> },
    {
      key: 'source',
      header: t('bo.shops.orders.col.source'),
      hideBelow: 'lg',
      className: 'max-w-[220px]',
      // « Créée par »: the member of the shop who typed it (photo and name), the AI agent that took it, else where it came from
      cell: (o) =>
        o.createdBy?.kind === 'member' ? (
          <span className="flex min-w-0 items-center gap-2" title={o.createdBy.name}>
            <BoThumb src={o.createdBy.avatarUrl} name={o.createdBy.name} size={24} />
            <span className="truncate">{o.createdBy.name}</span>
          </span>
        ) : (
          <span className="flex min-w-0 items-center gap-2" title={o.createdBy?.name}>
            <StatusPill enumKey="Order.source" value={o.source}>
              {t(`enum.Order.source.${o.source}`)}
            </StatusPill>
            {o.createdBy ? <span className="truncate text-text-secondary">{o.createdBy.name}</span> : null}
          </span>
        ),
    },
    { key: 'courier', header: t('bo.shops.filter.courier'), cell: (o) => (o.courier ? courierLabel(t, o.courier) : <span className="text-text-muted">—</span>) },
    { key: 'page', header: t('bo.shops.ai.col.page'), hideBelow: 'xl', className: 'max-w-[200px]', cell: (o) =>
        o.page ? (
          <span className="flex min-w-0 items-center gap-2" title={o.page.name}>
            <BoThumb src={o.page.avatarUrl} name={o.page.name} size={24} />
            <span className="truncate">{o.page.name}</span>
          </span>
        ) : (
          <span className="text-text-muted">—</span>
        ),
    },
    {
      key: 'status',
      header: t('bo.shops.col.state'),
      sortKey: 'status',
      cell: (o) => (
        <StatusPill enumKey="Order.status" value={o.status}>
          {t(`enum.Order.status.${o.status}`)}
        </StatusPill>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4" data-testid="bo-shop-tab-orders">
      <Tiles
        testId="bo-shop-orders-tiles"
        tiles={[
          { key: 'orders', label: t('bo.shops.orders.tile.orders'), value: stats ? f.num(stats.orders) : '—', sub: stats ? t('bo.shops.orders.period', { from: f.short(stats.period.from), to: f.short(stats.period.to) }) : undefined },
          { key: 'confirmed', label: t('bo.shops.orders.tile.confirmed'), value: stats ? pctText(stats.confirmedPct) : '—' },
          { key: 'delivered', label: t('bo.shops.orders.tile.delivered'), value: stats ? pctText(stats.deliveredPct) : '—', sub: stats ? t('bo.shops.orders.shipped', { count: stats.shipped }) : undefined },
          { key: 'returned', label: t('bo.shops.orders.tile.returned'), value: stats ? pctText(stats.returnedPct) : '—' },
          { key: 'revenue', label: t('bo.shops.orders.tile.revenue'), value: stats ? f.money(stats.revenue) : '—', sub: t('bo.shops.orders.revenueSub') },
          { key: 'basket', label: t('bo.shops.orders.tile.basket'), value: stats ? f.money(stats.averageBasket) : '—' },
        ]}
      />
      {stats ? (
        <Panel title={t('bo.shops.orders.breakdown')} testId="bo-shop-orders-breakdown">
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-[13px]" data-testid="bo-shop-orders-by-status">
            {OrderStatusValues.map((v) => (
              <span key={v} className="inline-flex items-center gap-1.5">
                <StatusPill enumKey="Order.status" value={v}>
                  {t(`enum.Order.status.${v}`)}
                </StatusPill>
                <Ltr className="tabular-nums">{f.num(stats.byStatus[v])}</Ltr>
              </span>
            ))}
          </div>
          {stats.byCourier.length ? (
            <ul className="flex flex-col gap-1 border-t border-line-hairline pt-3 text-[13px]" data-testid="bo-shop-orders-by-courier">
              {stats.byCourier.map((c) => (
                <li key={c.provider} className="flex flex-wrap gap-x-3">
                  <span className="min-w-[140px] font-medium">{courierLabel(t, c.provider)}</span>
                  <span className="text-text-secondary">{t('bo.shops.orders.courierLine', { parcels: c.parcels, delivered: c.delivered, returned: c.returned })}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="border-t border-line-hairline pt-3 ts-label-meta text-text-muted">{t('bo.shops.orders.noParcel')}</p>
          )}
        </Panel>
      ) : null}
      <AdminFilterBar list={list} search={t('bo.shops.orders.search')} quick={quick} panel={panel} count={query.data ? t('bo.shops.orders.count', { count: query.data.total }) : undefined} />
      <AdminListBody
        testId="bo-shop-orders-list"
        filters={[...quick, ...panel]}
        query={query}
        list={list}
        columns={columns}
        rowKey={(o) => o.id}
        label={t('bo.shops.tab.orders')}
        entity={t('bo.shops.orders.entity')}
        empty={{ title: t('bo.shops.orders.empty.title'), description: t('bo.shops.orders.empty.description') }}
      />
      <FrameNote>{t('bo.shops.orders.note')}</FrameNote>
    </div>
  );
}
