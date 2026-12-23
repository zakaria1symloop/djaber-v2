'use client';
// /backoffice/shops/[id]?tab=orders — tab « Commandes & livraison » (Figma BO-02i `1157:49357`): the figures of the shop
// over the period and ONE table, its orders, on `GET /admin/bo/shops/:id/orders`. Read-only, and WITHOUT the customer's
// name or phone: platform staff do not read customers' identities here (spec 15 §5.2). To change an order, the
// administrator opens the shop and acts as its owner — written in the journal.
import { OrderSourceValues, OrderStatusValues, ShipmentProviderValues, type AdminWorkspaceChannelDto, type AdminWorkspaceDetailDto, type BoShopsOrderRowDto, type BoShopsOrdersStatsDto } from '@djaber/shared';
import { FrameNote, Ltr, StatusPill, type Column } from '@djaber/ui';
import { useMemo } from 'react';
import { useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { courierLabel, Money, useFormats } from '@/features/admin/ui';
import { useGeoWilayas } from '@/features/delivery/api';
import { wilayaLabel } from '@/features/delivery/geo';
import { useLocaleCode, useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { pctText } from './logic';
import { Panel, Tiles } from './parts';
import { BO_SHOP_ORDERS_LIST } from './specs';

export function ShopOrders({ ws }: { ws: AdminWorkspaceDetailDto }) {
  const t = useT();
  const f = useFormats();
  const locale = useLocaleCode();
  const list = useListState(BO_SHOP_ORDERS_LIST);
  const query = useAdminList<BoShopsOrderRowDto, { stats?: BoShopsOrdersStatsDto }>(`/admin/bo/shops/${ws.id}/orders`, list.apiQuery());
  const pages = useAdminList<AdminWorkspaceChannelDto>(`/admin/workspaces/${ws.id}/channels`);
  const wilayas = useGeoWilayas();
  const stats = query.data?.meta?.stats ?? null;
  const wilayaName = (id: number | null) => {
    if (id === null) return null;
    const w = (wilayas.data ?? []).find((x) => x.id === id);
    return w ? wilayaLabel(w, locale) : String(id);
  };

  const quick: AdminFilter[] = useMemo(
    () => [
      { kind: 'multi', key: 'status', label: t('bo.shops.col.state'), options: OrderStatusValues.map((v) => ({ value: v, label: t(`enum.Order.status.${v}`) })) },
      { kind: 'multi', key: 'source', label: t('bo.shops.orders.col.source'), options: OrderSourceValues.map((v) => ({ value: v, label: t(`enum.Order.source.${v}`) })) },
      { kind: 'multi', key: 'provider', label: t('bo.shops.filter.courier'), options: ShipmentProviderValues.map((v) => ({ value: v, label: courierLabel(t, v) })) },
      { kind: 'single', key: 'channelId', label: t('bo.shops.ai.col.page'), options: (pages.data?.rows ?? []).map((c) => ({ value: c.id, label: c.name })) },
      { kind: 'single', key: 'wilayaId', label: t('admin.ws.filter.wilaya'), options: (wilayas.data ?? []).map((w) => ({ value: String(w.id), label: wilayaLabel(w, locale) })) },
      { kind: 'date', key: 'period', label: t('admin.subs.filter.period'), from: 'from', to: 'to' },
    ],
    [t, pages.data, wilayas.data, locale],
  );
  const columns: Column<BoShopsOrderRowDto>[] = [
    { key: 'number', header: t('admin.subs.col.number'), sortKey: 'number', hideable: false, cell: (o) => <Ltr className="font-mono text-[12px]">{o.number}</Ltr> },
    { key: 'orderedAt', header: t('admin.subs.col.date'), sortKey: 'orderedAt', cell: (o) => <span className="whitespace-nowrap">{f.shortTime(o.orderedAt)}</span> },
    { key: 'wilaya', header: t('admin.ws.filter.wilaya'), hideBelow: 'lg', cell: (o) => wilayaName(o.wilayaId) ?? <span className="text-text-muted">—</span> },
    { key: 'total', header: t('bo.shops.orders.col.total'), sortKey: 'total', align: 'end', cell: (o) => <Money value={o.total} /> },
    {
      key: 'source',
      header: t('bo.shops.orders.col.source'),
      hideBelow: 'lg',
      cell: (o) => (
        <StatusPill enumKey="Order.source" value={o.source}>
          {t(`enum.Order.source.${o.source}`)}
        </StatusPill>
      ),
    },
    { key: 'courier', header: t('bo.shops.filter.courier'), cell: (o) => (o.courier ? courierLabel(t, o.courier) : <span className="text-text-muted">—</span>) },
    { key: 'page', header: t('bo.shops.ai.col.page'), hideBelow: 'xl', className: 'max-w-[200px]', cell: (o) => (o.page ? <span className="block truncate" title={o.page.name}>{o.page.name}</span> : <span className="text-text-muted">—</span>) },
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
      <AdminFilterBar list={list} search={t('bo.shops.orders.search')} quick={quick} count={query.data ? t('bo.shops.orders.count', { count: query.data.total }) : undefined} />
      <AdminListBody
        testId="bo-shop-orders-list"
        filters={quick}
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
