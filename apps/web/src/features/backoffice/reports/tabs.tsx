'use client';
// The eight figure tabs of « Rapports » (docs/specs/15-back-office-v3.md §5.8; Figma BO-11 … BO-11h). Each tab reads ONE
// route (`GET /admin/bo/reports/<tab>`) and draws, from that one answer: the tiles (`meta.kpis`), ONE chart
// (`meta.chart`), the filters (in the URL) and ONE table whose headers sort it — « Grouper par » changes its lines where
// the frame draws one. Platform-wide aggregates: a line is a shop, a wilaya, a plan, a page, a delivery company or an
// offer — never a customer. Read-only: the only way out is the record of a shop or another tab narrowed to the line.
// Filters (owner's test of 23/12/2026): the row carries the filters of the frame, in its order; « Tous les filtres » lists
// them all in sections named after what they narrow, and every relation of a report (shop, owner, offer, wilaya, AI agent,
// agent template, model, page) is a picker of records. A filter moves the tiles, the chart and the table together.
import {
  BoReportsAiGroupValues,
  BoReportsCourierValues,
  BoReportsDeliveryModeValues,
  BoReportsOrderSourceValues,
  BoReportsPaymentMethodValues,
  BoReportsSalesGroupValues,
  type BoReportsAiMeta,
  type BoReportsAiRowDto,
  type BoReportsCustomersRowDto,
  type BoReportsDeliveryRowDto,
  type BoReportsMeta,
  type BoReportsOverviewRowDto,
  type BoReportsReport,
  type BoReportsRevenueRowDto,
  type BoReportsSalesRowDto,
  type BoReportsShopRowDto,
  type BoReportsSocialRowDto,
  type BoReportsTab,
} from '@djaber/shared';
import { ActionsMenu, FrameNote, Ltr, type ChartTone, type Column, type MenuAction } from '@djaber/ui';
import type { UseQueryResult } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { useAdminList, type AdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { AdminPill, courierLabel, Money, Num, ShortDate, useFormats } from '@/features/admin/ui';
import { usePathname, useRouter } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { filterText } from '@/lib/list-state';
import type { ListController } from '@/lib/use-list-state';
import { groupOf, reportQuery, tabHref } from './logic';
import { at, groupFilter, KpiStrip, Mark, NameCell, Pct, periodFilter, PictureCell, RangeLine, ReportChart, shopHref, useCompare, useReportFilters } from './parts';
import { BO_REPORTS_CARRIED, BO_REPORTS_LISTS } from './specs';

type TabProps = { list: ListController };
type Query<Row, M = BoReportsMeta> = UseQueryResult<AdminList<Row, M>>;

/** The one request of a tab: the list state of the URL, the period as the API reads it, the comparison when it is on. */
function useReport<Row, M = BoReportsMeta>(report: BoReportsReport, list: ListController): Query<Row, M> {
  const [compare] = useCompare();
  return useAdminList<Row, M>(`/admin/bo/reports/${report}`, reportQuery(list.apiQuery(), compare));
}

/** Opens another tab narrowed to a line, keeping the period and the comparison of the page. */
function useTabLink() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  return (tab: BoReportsTab, filters: Record<string, string | string[] | null> = {}) => router.push(tabHref(pathname, tab, filters, Object.fromEntries(BO_REPORTS_CARRIED.map((k) => [k, params.get(k)]))), { scroll: false });
}

/** Tiles, chart, filter row and table of a tab — always in that order, always one of each. */
function ReportBody<Row, M extends BoReportsMeta = BoReportsMeta>({
  report,
  list,
  query,
  kpis,
  chartTone,
  category,
  quick,
  panel = [],
  search,
  columns,
  rowKey,
  rowActions,
  note,
}: {
  report: BoReportsReport;
  list: ListController;
  query: Query<Row, M>;
  kpis: readonly string[];
  chartTone: ChartTone;
  category?: (key: string) => string;
  /** the filters of the row, in the order of the frame */
  quick: AdminFilter[];
  /** the other filters of the report: only in « Tous les filtres » */
  panel?: AdminFilter[];
  /** placeholder of the search box; none = a table with a handful of lines, or lines the filters already name */
  search?: string;
  columns: Column<Row>[];
  rowKey: (r: Row) => string;
  rowActions?: (r: Row) => ReactNode;
  note?: ReactNode;
}) {
  const t = useT();
  const meta = query.data?.meta;
  return (
    <div className="flex flex-col gap-3" data-testid={`bo-reports-tab-${report}`}>
      <KpiStrip meta={meta} label={t('bo.reports.kpis')} keys={kpis} />
      <ReportChart testId={`bo-reports-chart-${report}`} title={t(`bo.reports.chart.title.${report}`)} chart={meta?.chart} tone={chartTone} category={category} sub={<RangeLine range={meta?.range} previous={meta?.previous} />} />
      <AdminFilterBar list={list} search={search} quick={quick} panel={panel} count={query.data ? t('admin.common.count', { count: query.data.total }) : undefined} />
      <AdminListBody
        testId={`bo-reports-list-${report}`}
        filters={[...quick, ...panel]}
        query={query}
        list={list}
        columns={columns}
        rowKey={rowKey}
        label={t(`bo.reports.tab.${report}`)}
        entity={t('bo.reports.entity.line')}
        empty={{ title: t('bo.reports.empty.title'), description: t('bo.reports.empty.description') }}
        rowActions={rowActions}
      />
      <FrameNote>
        {t(`bo.reports.note.${report}`)}
        {note ? <> {note}</> : null}
      </FrameNote>
    </div>
  );
}

const end = 'end' as const;

// === BO-11 — Vue d'ensemble ==================================================================================================
export function OverviewTab({ list }: TabProps) {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const go = useTabLink();
  const query = useReport<BoReportsOverviewRowDto>('overview', list);
  const opts = useReportFilters(list);
  const g = opts.section;
  // BO-11: Boutique · Plan · Wilaya · Transporteur · Agent IA · Réseau (a shop has no category: not drawn)
  const quick: AdminFilter[] = [at(g.shop, opts.shop), at(g.shop, opts.plan), at(g.shop, opts.wilaya), at(g.delivery, opts.courier(BoReportsCourierValues.filter((c) => c !== 'manual'))), at(g.ai, opts.agentState), at(g.pages, opts.platform)];
  const panel: AdminFilter[] = [at(g.shop, opts.owner), at(g.ai, opts.preset), at(g.period, periodFilter(t, list, f.short))];
  const columns: Column<BoReportsOverviewRowDto>[] = [
    { key: 'name', header: t('bo.reports.col.shop'), sortKey: 'name', hideable: false, cell: (r) => <PictureCell label={r.name} sub={[r.planName, r.wilaya?.name].filter(Boolean).join(' · ')} src={r.logoUrl} href={shopHref(r.id)} /> },
    { key: 'orders', header: t('bo.reports.col.orders'), sortKey: 'orders', align: end, cell: (r) => <Num value={r.orders} /> },
    { key: 'delivered', header: t('bo.reports.col.delivered'), sortKey: 'deliveredPct', align: end, cell: (r) => <Pct value={r.deliveredPct} /> },
    { key: 'returned', header: t('bo.reports.col.returned'), sortKey: 'returnedPct', align: end, hideBelow: 'lg', cell: (r) => <Pct value={r.returnedPct} /> },
    { key: 'revenue', header: t('bo.reports.col.revenue'), sortKey: 'revenue', align: end, cell: (r) => <Money value={r.revenue} /> },
    {
      key: 'aiOrders',
      header: t('bo.reports.col.byAi'),
      sortKey: 'aiOrders',
      align: end,
      hideBelow: 'lg',
      cell: (r) => <Ltr className="whitespace-nowrap tabular-nums">{r.aiPct === null ? f.num(r.aiOrders) : `${f.num(r.aiOrders)} · ${f.dec(r.aiPct, 0)} %`}</Ltr>,
    },
    { key: 'credits', header: t('bo.reports.col.credits'), sortKey: 'credits', align: end, hideBelow: 'xl', cell: (r) => <Num value={r.credits} /> },
    { key: 'rating', header: t('bo.reports.col.rating'), sortKey: 'rating', align: end, hideBelow: 'xl', cell: (r) => <Mark value={r.rating} /> },
  ];
  const menu = (r: BoReportsOverviewRowDto) => {
    const actions: MenuAction[] = [
      { key: 'shop', label: t('bo.reports.action.openShop'), primary: true, onSelect: () => router.push(shopHref(r.id)) },
      { key: 'sales', label: t('bo.reports.action.shopSales'), onSelect: () => go('sales', { workspaceId: r.id }) },
      { key: 'delivery', label: t('bo.reports.action.shopDelivery'), onSelect: () => go('delivery', { workspaceId: r.id }) },
      { key: 'social', label: t('bo.reports.action.shopSocial'), onSelect: () => go('social', { workspaceId: r.id }) },
    ];
    return <ActionsMenu label={t('action.actions')} heading={r.name} actions={actions} />;
  };
  return (
    <ReportBody
      report="overview"
      list={list}
      query={query}
      kpis={['activeShops', 'orders', 'shopRevenue', 'aiOrders', 'deliveryRate', 'djaberRevenue', 'newShops', 'lostShops', 'avgBasket', 'returnRate', 'messagesIn', 'rating']}
      chartTone="orders"
      quick={quick}
      panel={panel}
      search={t('bo.reports.search.shop')}
      columns={columns}
      rowKey={(r) => r.id}
      rowActions={menu}
    />
  );
}

// === BO-11b — Boutiques ======================================================================================================
export function ShopsTab({ list }: TabProps) {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const go = useTabLink();
  const query = useReport<BoReportsShopRowDto>('shops', list);
  const opts = useReportFilters(list);
  const g = opts.section;
  // BO-11b: Plan · Wilaya · 📅 Créée (a shop has neither a category nor an origin: not drawn)
  const quick: AdminFilter[] = [at(g.shop, opts.plan), at(g.shop, opts.wilaya), { kind: 'date', key: 'created', label: t('bo.reports.filter.created'), from: 'createdFrom', to: 'createdTo', group: g.shop }];
  const panel: AdminFilter[] = [
    at(g.shop, opts.owner),
    at(g.delivery, opts.courier(BoReportsCourierValues.filter((c) => c !== 'manual'))),
    at(g.ai, opts.agentState),
    at(g.ai, opts.preset),
    at(g.pages, opts.platform),
    at(g.period, periodFilter(t, list, f.short)),
  ];
  const columns: Column<BoReportsShopRowDto>[] = [
    { key: 'name', header: t('bo.reports.col.shop'), sortKey: 'name', hideable: false, cell: (r) => <PictureCell label={r.name} src={r.logoUrl} href={shopHref(r.id)} /> },
    { key: 'plan', header: t('bo.reports.col.plan'), sortKey: 'plan', cell: (r) => <AdminPill group="Plan" value={r.planSlug}>{r.planName}</AdminPill> },
    { key: 'createdAt', header: t('bo.reports.col.createdAt'), sortKey: 'createdAt', hideBelow: 'lg', cell: (r) => <ShortDate iso={r.createdAt} /> },
    { key: 'orders', header: t('bo.reports.col.orders'), sortKey: 'orders', align: end, cell: (r) => <Num value={r.orders} /> },
    { key: 'revenue', header: t('bo.reports.col.turnover'), sortKey: 'revenue', align: end, cell: (r) => <Money value={r.revenue} /> },
    { key: 'aiReplies', header: t('bo.reports.col.aiReplies'), sortKey: 'aiReplies', align: end, hideBelow: 'lg', cell: (r) => <Num value={r.aiReplies} /> },
    { key: 'lastActivityAt', header: t('bo.reports.col.lastActivity'), sortKey: 'lastActivityAt', hideBelow: 'xl', cell: (r) => (r.lastActivityAt ? <span className="whitespace-nowrap text-text-secondary">{f.ago(r.lastActivityAt)}</span> : <span className="text-text-muted">—</span>) },
  ];
  const menu = (r: BoReportsShopRowDto) => (
    <ActionsMenu
      label={t('action.actions')}
      heading={r.name}
      actions={[
        { key: 'shop', label: t('bo.reports.action.openShop'), primary: true, onSelect: () => router.push(shopHref(r.id)) },
        { key: 'sales', label: t('bo.reports.action.shopSales'), onSelect: () => go('sales', { workspaceId: r.id }) },
      ]}
    />
  );
  return <ReportBody report="shops" list={list} query={query} kpis={['newShops', 'departures', 'active7d', 'noOrders']} chartTone="clients" quick={quick} panel={panel} search={t('bo.reports.search.shop')} columns={columns} rowKey={(r) => r.id} rowActions={menu} />;
}

// === BO-11c — Ventes & commandes =============================================================================================
export function SalesTab({ list }: TabProps) {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const query = useReport<BoReportsSalesRowDto>('sales', list);
  const opts = useReportFilters(list);
  const g = opts.section;
  const groupBy = groupOf(filterText(list.state, 'groupBy'), BoReportsSalesGroupValues);
  const sort = BO_REPORTS_LISTS.sales.defaultSort;
  // BO-11c: Grouper par · Boutique · Plan · Créée par · Transporteur · 📅 Période
  const quick: AdminFilter[] = [
    at(g.period, groupFilter(t, list, BoReportsSalesGroupValues, sort)),
    at(g.shop, opts.shop),
    at(g.shop, opts.plan),
    at(g.orders, opts.source(BoReportsOrderSourceValues)),
    at(g.delivery, opts.courier(BoReportsCourierValues)),
    at(g.period, periodFilter(t, list, f.short)),
  ];
  const panel: AdminFilter[] = [at(g.orders, opts.wilaya), at(g.ai, opts.agent), at(g.pages, opts.platform), at(g.pages, opts.page)];
  /** the name of a line: a wilaya with its code, a shop (link), a plan or where the order came from */
  const name = (r: BoReportsSalesRowDto): string => (groupBy === 'source' ? t(`bo.reports.source.${r.key}`) : groupBy === 'wilaya' ? (r.key === 'none' ? t('bo.reports.noWilaya') : `${r.sub ?? r.key} · ${r.label ?? ''}`) : (r.label ?? r.key));
  const columns: Column<BoReportsSalesRowDto>[] = [
    { key: 'group', header: t(`bo.reports.groupCol.${groupBy}`), sortKey: 'label', hideable: false, cell: (r) => (groupBy === 'shop' ? <PictureCell label={name(r)} sub={r.sub} src={r.logoUrl} href={shopHref(r.key)} /> : groupBy === 'wilaya' ? <Ltr className="font-medium">{name(r)}</Ltr> : <span className="font-medium">{name(r)}</span>) },
    { key: 'orders', header: t('bo.reports.col.orders'), sortKey: 'orders', align: end, cell: (r) => <Num value={r.orders} /> },
    { key: 'confirmed', header: t('bo.reports.col.confirmed'), sortKey: 'confirmedPct', align: end, hideBelow: 'lg', cell: (r) => <Pct value={r.confirmedPct} /> },
    { key: 'delivered', header: t('bo.reports.col.delivered'), sortKey: 'deliveredPct', align: end, cell: (r) => <Pct value={r.deliveredPct} /> },
    { key: 'returned', header: t('bo.reports.col.returned'), sortKey: 'returnedPct', align: end, hideBelow: 'lg', cell: (r) => <Pct value={r.returnedPct} /> },
    { key: 'sales', header: t('bo.reports.col.sales'), sortKey: 'sales', align: end, cell: (r) => <Money value={r.sales} /> },
    { key: 'basket', header: t('bo.reports.col.basket'), sortKey: 'basket', align: end, hideBelow: 'xl', cell: (r) => <Money value={r.basket} /> },
  ];
  // a line « par offre » is keyed by the slug of the offer: the filter it sets is the offer itself, picked by its id
  const ofPlan = (slug: string): Record<string, string[]> => (opts.planId(slug) ? { planId: [opts.planId(slug)!] } : { planSlug: [slug] });
  const menu = (r: BoReportsSalesRowDto) => {
    const drill = (filters: Record<string, string | string[] | null>, by: string) => () => list.set({ filters: { ...filters, groupBy: by === BoReportsSalesGroupValues[0] ? null : by }, sort });
    const actions: MenuAction[] =
      groupBy === 'shop'
        ? [
            { key: 'shop', label: t('bo.reports.action.openShop'), primary: true, onSelect: () => router.push(shopHref(r.key)) },
            { key: 'byWilaya', label: t('bo.reports.action.byWilaya'), onSelect: drill({ workspaceId: r.key }, 'wilaya') },
            { key: 'bySource', label: t('bo.reports.action.bySource'), onSelect: drill({ workspaceId: r.key }, 'source') },
          ]
        : groupBy === 'wilaya'
          ? [{ key: 'byShop', label: t('bo.reports.action.byShop'), onSelect: drill({ wilayaId: [r.key] }, 'shop'), disabledReason: r.key === 'none' ? t('bo.reports.action.noWilayaReason') : undefined }]
          : groupBy === 'plan'
            ? [{ key: 'byShop', label: t('bo.reports.action.byShop'), onSelect: drill(ofPlan(r.key), 'shop') }, { key: 'byWilaya', label: t('bo.reports.action.byWilaya'), onSelect: drill(ofPlan(r.key), 'wilaya') }]
            : [{ key: 'byShop', label: t('bo.reports.action.byShop'), onSelect: drill({ source: [r.key] }, 'shop') }, { key: 'byWilaya', label: t('bo.reports.action.byWilaya'), onSelect: drill({ source: [r.key] }, 'wilaya') }];
    return <ActionsMenu label={t('action.actions')} heading={name(r)} actions={actions} />;
  };
  return <ReportBody report="sales" list={list} query={query} kpis={['orders', 'confirmedPct', 'deliveredPct', 'returnedPct', 'shopRevenue', 'avgBasket']} chartTone="orders" quick={quick} panel={panel} columns={columns} rowKey={(r) => r.key} rowActions={menu} />;
}

// === BO-11d — IA =============================================================================================================
export function AiTab({ list }: TabProps) {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const query = useReport<BoReportsAiRowDto, BoReportsAiMeta>('ai', list);
  const opts = useReportFilters(list);
  const g = opts.section;
  const groupBy = groupOf(filterText(list.state, 'groupBy'), BoReportsAiGroupValues);
  const sort = BO_REPORTS_LISTS.ai.defaultSort;
  // BO-11d: Grouper par · Modèle · Agent type · Réseau · 📅 Période
  const quick: AdminFilter[] = [at(g.period, groupFilter(t, list, BoReportsAiGroupValues, sort)), at(g.ai, opts.model), at(g.ai, opts.preset), at(g.pages, opts.platform), at(g.period, periodFilter(t, list, f.short))];
  const panel: AdminFilter[] = [at(g.shop, opts.shop), at(g.shop, opts.plan), at(g.ai, opts.agent), at(g.pages, opts.page)];
  const name = (r: BoReportsAiRowDto): string => r.label ?? r.key;
  const none = <span className="text-text-muted" title={t('bo.reports.ai.notAttributed')}>—</span>;
  const columns: Column<BoReportsAiRowDto>[] = [
    { key: 'group', header: t(`bo.reports.groupCol.${groupBy}`), sortKey: 'label', hideable: false, cell: (r) => (groupBy === 'shop' ? <PictureCell label={name(r)} sub={r.sub} src={r.logoUrl} href={shopHref(r.key)} /> : <NameCell label={name(r)} sub={groupBy === 'plan' ? undefined : r.sub} />) },
    { key: 'shops', header: t('bo.reports.col.shops'), sortKey: 'shops', align: end, hideBelow: 'lg', cell: (r) => <Num value={r.shops} /> },
    { key: 'replies', header: t('bo.reports.col.replies'), sortKey: 'replies', align: end, cell: (r) => <Num value={r.replies} /> },
    { key: 'aiOrders', header: t('bo.reports.col.orders'), sortKey: 'aiOrders', align: end, cell: (r) => (r.aiOrders === null ? none : <Num value={r.aiOrders} />) },
    { key: 'rate', header: t('bo.reports.col.rate'), sortKey: 'ratePct', align: end, hideBelow: 'lg', cell: (r) => (r.aiOrders === null ? none : <Pct value={r.ratePct} />) },
    { key: 'credits', header: t('bo.reports.col.credits'), sortKey: 'credits', align: end, hideBelow: 'xl', cell: (r) => <Num value={r.credits} /> },
    { key: 'cost', header: t('bo.reports.col.aiCost'), sortKey: 'cost', align: end, cell: (r) => <Money value={r.costDzd} /> },
    { key: 'creditsValue', header: t('bo.reports.col.creditsValue'), sortKey: 'creditsValue', align: end, hideBelow: 'xl', cell: (r) => <Money value={r.creditsValue} /> },
    { key: 'margin', header: t('bo.reports.col.margin'), sortKey: 'marginPct', align: end, cell: (r) => (r.marginPct === null ? <span className="text-text-muted">—</span> : <Ltr className={`whitespace-nowrap tabular-nums${r.marginPct < 0 ? ' text-accent-alert' : ''}`}>{`${f.dec(r.marginPct, 0)} %`}</Ltr>) },
  ];
  const ofPlan = (slug: string): Record<string, string[]> => (opts.planId(slug) ? { planId: [opts.planId(slug)!] } : { planSlug: [slug] });
  const menu = (r: BoReportsAiRowDto) => {
    const drill = (filters: Record<string, string | string[] | null>, by: string) => () => list.set({ filters: { ...filters, groupBy: by === BoReportsAiGroupValues[0] ? null : by }, sort });
    const actions: MenuAction[] =
      groupBy === 'shop'
        ? [{ key: 'shop', label: t('bo.reports.action.openShop'), primary: true, onSelect: () => router.push(shopHref(r.key)) }, { key: 'byModel', label: t('bo.reports.action.byModel'), onSelect: drill({ workspaceId: r.key }, 'model') }]
        : groupBy === 'plan'
          ? [{ key: 'byShop', label: t('bo.reports.action.byShop'), onSelect: drill(ofPlan(r.key), 'shop') }, { key: 'byModel', label: t('bo.reports.action.byModel'), onSelect: drill(ofPlan(r.key), 'model') }]
          : [{ key: 'byShop', label: t('bo.reports.action.byShop'), onSelect: drill({ modelId: [r.key] }, 'shop') }, { key: 'byPlan', label: t('bo.reports.action.byPlan'), onSelect: drill({ modelId: [r.key] }, 'plan') }];
    return <ActionsMenu label={t('action.actions')} heading={name(r)} actions={actions} />;
  };
  const meta = query.data?.meta;
  return (
    <ReportBody
      report="ai"
      list={list}
      query={query}
      kpis={['aiReplies', 'aiOrders', 'aiRate', 'aiRating', 'aiCost', 'aiCostPerOrder']}
      chartTone="inbound"
      quick={quick}
      panel={panel}
      columns={columns}
      rowKey={(r) => r.key}
      rowActions={menu}
      note={
        meta
          ? meta.rates.pricingVersion === null
            ? t('bo.reports.ai.ratesDefault', { usd: f.dec(meta.rates.usdToDzd, 2), credit: f.dec(meta.rates.creditPriceDzd, 2), cost: f.dec(meta.costUsd, 2) })
            : t('bo.reports.ai.rates', { version: meta.rates.pricingVersion, usd: f.dec(meta.rates.usdToDzd, 2), credit: f.dec(meta.rates.creditPriceDzd, 2), cost: f.dec(meta.costUsd, 2) })
          : undefined
      }
    />
  );
}

// === BO-11e — Livraison ======================================================================================================
export function DeliveryTab({ list }: TabProps) {
  const t = useT();
  const f = useFormats();
  const go = useTabLink();
  const query = useReport<BoReportsDeliveryRowDto>('delivery', list);
  const opts = useReportFilters(list);
  const g = opts.section;
  // BO-11e: Transporteur · Wilaya · Mode · Boutique · 📅 Période
  const quick: AdminFilter[] = [at(g.delivery, opts.courier(BoReportsCourierValues)), at(g.delivery, opts.wilaya), at(g.delivery, opts.mode(BoReportsDeliveryModeValues)), at(g.shop, opts.shop), at(g.period, periodFilter(t, list, f.short))];
  const panel: AdminFilter[] = [at(g.shop, opts.plan)];
  const columns: Column<BoReportsDeliveryRowDto>[] = [
    { key: 'courier', header: t('bo.reports.col.courier'), sortKey: 'label', hideable: false, cell: (r) => <span className="font-medium">{courierLabel(t, r.key)}</span> },
    { key: 'shops', header: t('bo.reports.col.shops'), sortKey: 'shops', align: end, hideBelow: 'lg', cell: (r) => <Num value={r.shops} /> },
    { key: 'parcels', header: t('bo.reports.col.parcels'), sortKey: 'parcels', align: end, cell: (r) => <Num value={r.parcels} /> },
    { key: 'delivered', header: t('bo.reports.col.parcelsDelivered'), sortKey: 'deliveredPct', align: end, cell: (r) => <Pct value={r.deliveredPct} /> },
    { key: 'returned', header: t('bo.reports.col.returned'), sortKey: 'returnedPct', align: end, cell: (r) => <Pct value={r.returnedPct} /> },
    { key: 'avgDays', header: t('bo.reports.col.delay'), sortKey: 'avgDays', align: end, hideBelow: 'lg', cell: (r) => (r.avgDays === null ? <span className="text-text-muted">—</span> : <Ltr className="whitespace-nowrap tabular-nums">{t('bo.reports.unit.days', { n: f.dec(r.avgDays, 1) })}</Ltr>) },
    { key: 'failed', header: t('bo.reports.col.failed'), sortKey: 'failed', align: end, hideBelow: 'lg', cell: (r) => <Num value={r.failed} className={r.failed > 0 ? 'tabular-nums text-accent-alert' : 'tabular-nums'} /> },
    { key: 'outOfPocket', header: t('bo.reports.col.outOfPocket'), sortKey: 'outOfPocket', align: end, hideBelow: 'xl', cell: (r) => <Money value={r.outOfPocket} /> },
  ];
  const menu = (r: BoReportsDeliveryRowDto) => (
    <ActionsMenu label={t('action.actions')} heading={courierLabel(t, r.key)} actions={[{ key: 'sales', label: t('bo.reports.action.courierSales'), onSelect: () => go('sales', { courier: [r.key], groupBy: 'shop', workspaceId: filterText(list.state, 'workspaceId') || null }) }]} />
  );
  return (
    <ReportBody report="delivery" list={list} query={query} kpis={['parcels', 'parcelsDeliveredPct', 'parcelsReturnedPct', 'avgDays', 'customerFees', 'outOfPocket']} chartTone="clients" category={(k) => courierLabel(t, k)} quick={quick} panel={panel} columns={columns} rowKey={(r) => r.key} rowActions={menu} />
  );
}

// === BO-11f — Réseaux sociaux ================================================================================================
export function SocialTab({ list }: TabProps) {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const go = useTabLink();
  const query = useReport<BoReportsSocialRowDto>('social', list);
  const opts = useReportFilters(list);
  const g = opts.section;
  // BO-11f: Réseau · Boutique · Agent IA · Plan · 📅 Période
  const quick: AdminFilter[] = [at(g.pages, opts.platform), at(g.shop, opts.shop), at(g.ai, opts.agent), at(g.shop, opts.plan), at(g.period, periodFilter(t, list, f.short))];
  const panel: AdminFilter[] = [at(g.pages, opts.page)];
  const columns: Column<BoReportsSocialRowDto>[] = [
    { key: 'name', header: t('bo.reports.col.page'), sortKey: 'name', hideable: false, cell: (r) => <PictureCell label={r.name} sub={r.shop.name} src={r.avatarUrl} /> },
    { key: 'platform', header: t('bo.reports.col.platform'), sortKey: 'platform', cell: (r) => <AdminPill group="Channel.platform" value={r.platform}>{t.has(`channels.platform.${r.platform}`) ? t(`channels.platform.${r.platform}`) : r.platform}</AdminPill> },
    { key: 'messages', header: t('bo.reports.col.messages'), sortKey: 'messages', align: end, cell: (r) => <Num value={r.messages} /> },
    { key: 'aiPct', header: t('bo.reports.col.aiAnswered'), sortKey: 'aiPct', align: end, cell: (r) => <Pct value={r.aiPct} /> },
    { key: 'conversations', header: t('bo.reports.col.conversations'), sortKey: 'conversations', align: end, hideBelow: 'lg', cell: (r) => <Num value={r.conversations} /> },
    { key: 'orders', header: t('bo.reports.col.orders'), sortKey: 'orders', align: end, cell: (r) => <Num value={r.orders} /> },
    { key: 'rate', header: t('bo.reports.col.rate'), sortKey: 'ratePct', align: end, hideBelow: 'lg', cell: (r) => <Pct value={r.ratePct} /> },
  ];
  const menu = (r: BoReportsSocialRowDto) => (
    <ActionsMenu
      label={t('action.actions')}
      heading={r.name}
      actions={[
        { key: 'shop', label: t('bo.reports.action.openShop'), primary: true, onSelect: () => router.push(shopHref(r.shop.id)) },
        { key: 'sales', label: t('bo.reports.action.shopSales'), onSelect: () => go('sales', { workspaceId: r.shop.id }) },
      ]}
    />
  );
  return <ReportBody report="social" list={list} query={query} kpis={['messagesIn', 'aiAnsweredPct', 'conversations', 'facebookPct', 'instagramPct', 'outsideWindowPct']} chartTone="inbound" quick={quick} panel={panel} search={t('bo.reports.search.page')} columns={columns} rowKey={(r) => r.id} rowActions={menu} />;
}

// === BO-11g — Revenus Djaber =================================================================================================
export function RevenueTab({ list }: TabProps) {
  const t = useT();
  const f = useFormats();
  const query = useReport<BoReportsRevenueRowDto>('revenue', list);
  const opts = useReportFilters(list);
  const g = opts.section;
  // BO-11g: Offre · Moyen de paiement · Wilaya · 📅 Période
  const quick: AdminFilter[] = [at(g.money, { ...opts.plan, label: t('bo.reports.filter.offer') }), at(g.money, opts.method(BoReportsPaymentMethodValues)), at(g.shop, opts.wilaya), at(g.period, periodFilter(t, list, f.short))];
  const panel: AdminFilter[] = [at(g.shop, opts.shop)];
  const cycle = (c: string | null) => (c && t.has(`bo.reports.cycle.${c}`) ? t(`bo.reports.cycle.${c}`) : undefined);
  const columns: Column<BoReportsRevenueRowDto>[] = [
    { key: 'offer', header: t('bo.reports.col.offer'), sortKey: 'label', hideable: false, cell: (r) => <NameCell label={r.kind === 'plan' ? (r.label ?? r.planSlug ?? r.key) : t(`bo.reports.offer.${r.kind}`)} sub={r.kind === 'plan' ? cycle(r.cycle) : undefined} /> },
    { key: 'shops', header: t('bo.reports.col.shops'), sortKey: 'shops', align: end, cell: (r) => <Num value={r.shops} /> },
    { key: 'revenue', header: t('bo.reports.col.income'), sortKey: 'revenue', align: end, cell: (r) => <Money value={r.revenue} /> },
    { key: 'share', header: t('bo.reports.col.share'), sortKey: 'sharePct', align: end, hideBelow: 'lg', cell: (r) => <Pct value={r.sharePct} /> },
    { key: 'unpaid', header: t('bo.reports.col.unpaid'), sortKey: 'unpaid', align: end, cell: (r) => <Money value={r.unpaid} className={r.unpaid ? 'whitespace-nowrap tabular-nums text-accent-alert' : 'whitespace-nowrap tabular-nums'} /> },
    { key: 'newSubs', header: t('bo.reports.col.newSubs'), sortKey: 'newSubs', align: end, hideBelow: 'lg', cell: (r) => <Num value={r.newSubs} /> },
    { key: 'departures', header: t('bo.reports.col.departures'), sortKey: 'departures', align: end, hideBelow: 'lg', cell: (r) => <Num value={r.departures} /> },
  ];
  return <ReportBody report="revenue" list={list} query={query} kpis={['djaberRevenue', 'subscriptionsRevenue', 'packsRevenue', 'unpaid', 'mrr', 'aiCost']} chartTone="money" quick={quick} panel={panel} columns={columns} rowKey={(r) => r.key} />;
}

// === BO-11h — Clients finaux =================================================================================================
export function CustomersTab({ list }: TabProps) {
  const t = useT();
  const f = useFormats();
  const go = useTabLink();
  const query = useReport<BoReportsCustomersRowDto>('customers', list);
  const opts = useReportFilters(list);
  const g = opts.section;
  // BO-11h: Wilaya · Boutique · Réseau · Note · 📅 Période
  const quick: AdminFilter[] = [at(g.customers, opts.wilaya), at(g.shop, opts.shop), at(g.pages, opts.platform), at(g.customers, opts.rating), at(g.period, periodFilter(t, list, f.short))];
  const panel: AdminFilter[] = [at(g.shop, opts.plan)];
  const name = (r: BoReportsCustomersRowDto) => `${r.code ?? r.key} · ${r.label ?? ''}`;
  const columns: Column<BoReportsCustomersRowDto>[] = [
    { key: 'wilaya', header: t('bo.reports.col.wilaya'), sortKey: 'label', hideable: false, cell: (r) => <Ltr className="font-medium">{name(r)}</Ltr> },
    { key: 'clients', header: t('bo.reports.col.clients'), sortKey: 'clients', align: end, cell: (r) => <Num value={r.clients} /> },
    { key: 'orders', header: t('bo.reports.col.orders'), sortKey: 'orders', align: end, cell: (r) => <Num value={r.orders} /> },
    { key: 'delivered', header: t('bo.reports.col.delivered'), sortKey: 'deliveredPct', align: end, cell: (r) => <Pct value={r.deliveredPct} /> },
    { key: 'returned', header: t('bo.reports.col.returned'), sortKey: 'returnedPct', align: end, hideBelow: 'lg', cell: (r) => <Pct value={r.returnedPct} /> },
    { key: 'returning', header: t('bo.reports.col.returning'), sortKey: 'returningPct', align: end, hideBelow: 'lg', cell: (r) => <Pct value={r.returningPct} /> },
    { key: 'rating', header: t('bo.reports.col.mark'), sortKey: 'rating', align: end, cell: (r) => <Mark value={r.rating} /> },
  ];
  const menu = (r: BoReportsCustomersRowDto) => (
    <ActionsMenu label={t('action.actions')} heading={name(r)} actions={[{ key: 'sales', label: t('bo.reports.action.wilayaSales'), onSelect: () => go('sales', { wilayaId: [r.key], groupBy: 'shop', workspaceId: filterText(list.state, 'workspaceId') || null }) }]} />
  );
  return (
    <ReportBody report="customers" list={list} query={query} kpis={['clients', 'newClients', 'returningPct', 'rating', 'blocked', 'deletionRequests']} chartTone="starred" category={(k) => t('bo.reports.mark', { n: k })} quick={quick} panel={panel} columns={columns} rowKey={(r) => r.key} rowActions={menu} />
  );
}
