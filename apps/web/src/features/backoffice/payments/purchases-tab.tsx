'use client';
// BO-06d — « Crédits achetés » (Figma `1161:53308`, docs/specs/15-back-office-v3.md §5.5): six tiles (the month in
// Africa/Algiers, from `GET /admin/bo/payments/summary`), then ONE list of the purchases of AI credit packs on the site
// and in the stores (`GET /admin/credit-packs/purchases`). The row of filters is the one of the frame as far as the data
// exists (Pack · Canal · État · Période — a purchase has no promo code); « Tous les filtres » adds the way of paying, the
// account that bought, the shop and its owner. The pack, the buyer, the shop and the owner are picked among the records.
// Sortable headers. Read-only: a purchase is credited by the payment webhook or the store receipt, never by hand.
import type { AdminPackPurchaseRowDto, BoPaymentsSummaryDto } from '@djaber/shared';
import { ActionsMenu, MonoChip, OpsKpiStrip, OpsKpiTile, type Column } from '@djaber/ui';
import { useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { Money, ShortDate, shortName, useFormats } from '@/features/admin/ui';
import { useRouter } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { compactAmount } from '@/lib/money';
import { useListState } from '@/lib/use-list-state';
import { useBoRelationFilter } from '../relation-filter';
import { sharePct } from './logic';
import { methodLabel, PAYMENT_METHODS, ShopCell, shopHref, usePaymentGroups } from './parts';
import { BO_PURCHASES_LIST } from './specs';

const CHANNELS = ['web', 'google_play', 'app_store'] as const;
const STATUSES = ['pending', 'validated', 'credited', 'failed', 'invalid', 'refunded'] as const;
const STATUS_TONE: Record<string, 'neutral' | 'success' | 'warning' | 'danger'> = { pending: 'warning', validated: 'warning', credited: 'success', failed: 'danger', invalid: 'danger', refunded: 'neutral' };

export function PurchasesTab({ summary, openInvoice }: { summary: BoPaymentsSummaryDto | undefined; openInvoice: (invoiceId: string) => void }) {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const list = useListState(BO_PURCHASES_LIST);
  const purchases = useAdminList<AdminPackPurchaseRowDto>('/admin/credit-packs/purchases', list.apiQuery());
  const month = summary?.packPurchases;
  const share = month ? sharePct(month.byChannel) : null;
  const pct = (k: (typeof CHANNELS)[number]) => (share && month && month.monthCount > 0 ? `${share[k]} %` : '—');

  // « Tous les filtres » (BO-00b): one section per record — the purchase, the payment, the shop
  const g = usePaymentGroups();
  const pack = useBoRelationFilter(list, { key: 'packId', label: t('admin.subs.col.pack'), entity: 'pack', multi: true });
  const buyer = useBoRelationFilter(list, { key: 'purchasedById', label: t('bo.payments.filter.buyer'), entity: 'user' });
  const shop = useBoRelationFilter(list, { key: 'workspaceId', label: t('bo.payments.col.shop'), entity: 'workspace' });
  const owner = useBoRelationFilter(list, { key: 'ownerId', label: t('bo.payments.filter.owner'), entity: 'owner' });
  // the row of the frame: Pack · Canal · État · Période (« Code promo »: a purchase of credits has none)
  const quick: AdminFilter[] = [
    { ...pack, group: g.purchase },
    { kind: 'multi', key: 'channel', group: g.purchase, label: t('admin.subs.filter.channel'), options: CHANNELS.map((v) => ({ value: v, label: t(`bo.payments.channel.${v}`) })) },
    { kind: 'multi', key: 'status', group: g.purchase, label: t('admin.subs.col.state'), options: STATUSES.map((v) => ({ value: v, label: t(`admin.subs.purchaseStatus.${v}`) })) },
    { kind: 'date', key: 'period', group: g.purchase, label: t('admin.subs.filter.period'), from: 'from', to: 'to' },
  ];
  const panel: AdminFilter[] = [
    { ...buyer, group: g.purchase },
    { kind: 'multi', key: 'method', group: g.payment, label: t('bo.payments.col.method'), options: PAYMENT_METHODS.map((v) => ({ value: v, label: t(`bo.payments.method.${v}`) })) },
    { ...shop, group: g.shop },
    { ...owner, group: g.shop },
  ];

  const columns: Column<AdminPackPurchaseRowDto>[] = [
    { key: 'date', header: t('admin.subs.col.date'), sortKey: 'createdAt', hideable: false, cell: (p) => <ShortDate iso={p.createdAt} /> },
    { key: 'shop', header: t('bo.payments.col.shop'), sortKey: 'workspace', cell: (p) => <ShopCell id={p.workspace.id} name={p.workspace.name} logoUrl={p.workspace.logoUrl} sub={p.purchasedBy ? shortName(p.purchasedBy) : undefined} /> },
    {
      key: 'pack',
      header: t('admin.subs.col.pack'),
      sortKey: 'pack',
      cell: (p) => (
        <span className="flex min-w-0 flex-col">
          <span>{t('bo.payments.credits.pack', { count: f.num(p.pack.credits), countN: p.pack.credits })}</span>
          <span className="truncate ts-label-meta text-text-muted">{p.pack.name}</span>
        </span>
      ),
    },
    { key: 'amount', header: t('admin.subs.col.amount'), sortKey: 'amount', align: 'end', cell: (p) => <Money value={p.amount} /> },
    {
      key: 'channel',
      header: t('admin.subs.filter.channel'),
      sortKey: 'channel',
      cell: (p) => <MonoChip>{[t.has(`bo.payments.channel.${p.channel}`) ? t(`bo.payments.channel.${p.channel}`) : p.channel, p.channel === 'web' && p.method ? methodLabel(t, p.method) : null].filter(Boolean).join(' · ')}</MonoChip>,
    },
    {
      key: 'ref',
      header: t('admin.subs.pay.reference'),
      hideBelow: 'xl',
      cell: (p) =>
        p.invoice?.number || p.storeTransactionId ? (
          <span dir="ltr" className="block max-w-[220px] truncate font-mono text-[12px]" title={p.invoice?.number ?? p.storeTransactionId ?? undefined}>
            {p.invoice?.number ?? p.storeTransactionId}
          </span>
        ) : (
          <span className="text-text-muted">—</span>
        ),
    },
    { key: 'state', header: t('admin.subs.col.state'), sortKey: 'status', cell: (p) => <MonoChip tone={STATUS_TONE[p.status] ?? 'neutral'}>{t.has(`admin.subs.purchaseStatus.${p.status}`) ? t(`admin.subs.purchaseStatus.${p.status}`) : p.status}</MonoChip> },
  ];
  const menu = (p: AdminPackPurchaseRowDto) => (
    <ActionsMenu
      label={t('action.actions')}
      heading={`${p.workspace.name} · ${p.pack.name}`}
      actions={[
        ...(p.invoice ? [{ key: 'invoice', label: t('bo.payments.action.openInvoice'), onSelect: () => openInvoice(p.invoice!.id) }] : []),
        { key: 'shop', label: t('bo.payments.action.shop'), onSelect: () => router.push(shopHref(p.workspace.id)) },
      ]}
    />
  );

  return (
    <div className="flex flex-col gap-3" data-testid="bo-payments-tab-credits">
      <OpsKpiStrip label={t('bo.payments.credits.kpis')} className="xl:grid-cols-6">
        <OpsKpiTile value={month ? f.num(month.monthCount) : '—'} unit={t('bo.payments.credits.kpi.count')} />
        <OpsKpiTile value={month ? <span dir="ltr">{`${compactAmount(month.monthAmount, f.locale)} DA`}</span> : '—'} unit={t('bo.payments.credits.kpi.amount')} />
        <OpsKpiTile value={month ? f.num(month.creditsSold) : '—'} unit={t('bo.payments.credits.kpi.credits')} />
        <OpsKpiTile context={month ? t('admin.subs.count.packs', { count: month.byChannel.web }) : undefined} value={pct('web')} unit={t('bo.payments.channel.web')} />
        <OpsKpiTile context={month ? t('admin.subs.count.packs', { count: month.byChannel.google_play }) : undefined} value={pct('google_play')} unit={t('bo.payments.channel.google_play')} />
        <OpsKpiTile context={month ? t('admin.subs.count.packs', { count: month.byChannel.app_store }) : undefined} value={pct('app_store')} unit={t('bo.payments.channel.app_store')} />
      </OpsKpiStrip>
      <AdminFilterBar list={list} search={t('bo.payments.credits.search')} quick={quick} panel={panel} count={purchases.data ? t('admin.subs.count.packs', { count: purchases.data.total }) : undefined} />
      <AdminListBody
        testId="bo-payments-credits-list"
        filters={[...quick, ...panel]}
        query={purchases}
        list={list}
        columns={columns}
        rowKey={(p) => p.id}
        label={t('bo.payments.tab.credits')}
        entity={t('admin.subs.entity.purchase')}
        empty={{ title: t('admin.subs.empty.packs'), description: t('bo.payments.credits.emptyHint') }}
        rowActions={menu}
      />
    </div>
  );
}
