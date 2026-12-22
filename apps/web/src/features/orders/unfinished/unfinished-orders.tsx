'use client';
// /orders/unfinished — ORD-13 « Commandes non finalisées » / « طلبات معلقة » (PV-DJABER-02 R5, CDC §2.3 / §6.3.1, client rows 55 / 88): the
// customers who wanted something on Messenger / Instagram and have no order, with what they left. One row per request of the customer
// (shop option `unfinishedOrderRows`, 21/12 — « per_conversation »: one row per conversation); an order closes it by itself. Tabs « À traiter » / « Clôturées », reason filter, search, one `Actions ⌄` per row; all of it in the URL.
import { formatDate, formatNumber, formatPhoneDz, UnfinishedOrderReasonValues, type AppLocale, type UnfinishedOrderView } from '@djaber/shared';
import { ActionsMenu, Card, cn, DataTable, FilterChips, Ltr, SearchInput, StatusPill, toast, type Column, type MenuAction } from '@djaber/ui';
import { Inbox } from 'lucide-react';
import { useState } from 'react';
import { AppPage } from '@/components/app-page';
import { ListFilteredEmpty, ListLoading, OfflineBanner, QueryError } from '@/components/global-states';
import { ListPagination } from '@/features/catalog/ui';
import { useChannels } from '@/features/channels/api';
import { Link, useRouter } from '@/i18n/navigation';
import { docRef } from '@/lib/format-message';
import { useLocaleCode, useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useListState } from '@/lib/use-list-state';
import { refusal } from '../dialogs/common';
import { algiersDay, algiersTime, pageLabel } from '../logic';
import { useOffline } from '../offline';
import { unfinishedApi, useUnfinishedOrders, useUnfinishedRefresh, useUnfinishedStats } from './api';
import { itemLabel, placeLabel, reasonFilter, UNFINISHED_LIST, unfinishedQuery } from './spec';
import { OrdersSwitch } from './switch';

const PILL = '!rounded-[4px] whitespace-nowrap';
type Row = UnfinishedOrderView;

export function UnfinishedOrders() {
  const t = useT();
  const locale = useLocaleCode() as AppLocale;
  const router = useRouter();
  const { can } = useSession();
  const canWrite = can('orders.write');
  const list = useListState(UNFINISHED_LIST);
  const s = list.state;
  const closed = s.tab === 'closed';
  const reason = reasonFilter(s);
  const data = useUnfinishedOrders(unfinishedQuery(s));
  const stats = useUnfinishedStats().data;
  const refresh = useUnfinishedRefresh();
  const offline = useOffline();
  const channels = useChannels();
  const [busy, setBusy] = useState<string | null>(null);
  const rows = data.data?.rows ?? [];
  const total = data.data?.total ?? 0;
  const narrowed = !!reason || !!s.q.trim();

  const when = (iso: string) => {
    const now = new Date();
    const day = algiersDay(new Date(iso));
    if (day === algiersDay(now)) return algiersTime(iso);
    if (day === algiersDay(new Date(now.getTime() - 86_400_000))) return `${t('common.yesterday').toLowerCase()} · ${algiersTime(iso)}`;
    return `${formatDate(iso, locale).replace(day.slice(0, 4) === algiersDay(now).slice(0, 4) ? / \d{4}$/ : /$^/, '')} · ${algiersTime(iso)}`;
  };
  const pageOf = (r: Row) => pageLabel(r.channel, channels.data?.rows.length, (p) => t(`orders.source.platform.${p}`));

  const mark = async (r: Row, done: boolean) => {
    if (busy) return;
    setBusy(r.id);
    try {
      await (done ? unfinishedApi.handle(r.id) : unfinishedApi.reopen(r.id));
      toast({ message: t(done ? 'orders.unfinished.handled' : 'orders.unfinished.reopened', { name: r.customer.name }), ...(done ? { action: { label: t('orders.unfinished.action.reopen'), onClick: () => void mark(r, false) } } : {}) });
    } catch (e) {
      toast({ tone: 'danger', message: refusal(e, t) });
    } finally {
      setBusy(null);
      void refresh();
    }
  };
  const menu = (r: Row) => {
    const reading = !canWrite ? t('error.READ_ONLY_MEMBER') : undefined;
    const actions: MenuAction[] = [
      ...(r.status === 'ordered' && r.order ? [{ key: 'order', label: t('orders.unfinished.action.order', { number: r.order.number }), onSelect: () => router.push(`/orders/${r.order!.id}`), primary: true }] : []),
      ...(r.status !== 'ordered' ? [{ key: 'create', label: t('orders.unfinished.action.create'), onSelect: () => router.push(`/orders/new?unfinished=${r.id}`), primary: true, disabledReason: reading }] : []),
      { key: 'conversation', label: t('action.openConversation').replace(/^💬\s*/, ''), onSelect: () => router.push(`/inbox/${r.conversationId}`), hint: t('orders.menu.hint.inbox') },
      { key: 'call', label: t('orders.unfinished.action.call'), onSelect: () => (window.location.href = `tel:${r.customer.phone}`), disabledReason: r.customer.phone ? undefined : t('orders.unfinished.noPhone') },
      ...(r.status === 'open' ? [{ key: 'handle', label: t('orders.unfinished.action.handle'), onSelect: () => void mark(r, true), separated: true, disabledReason: reading }] : []),
      ...(r.status === 'dismissed' ? [{ key: 'reopen', label: t('orders.unfinished.action.reopen'), onSelect: () => void mark(r, false), separated: true, disabledReason: reading }] : []),
    ];
    return <ActionsMenu label={t('action.actions')} heading={[r.customer.name, t(`enum.UnfinishedOrder.reason.${r.reason}`)].join(' · ')} actions={actions} />;
  };

  const reasonPill = (r: Row) => (
    <StatusPill enumKey="UnfinishedOrder.reason" value={r.reason} className={PILL}>
      {t(`enum.UnfinishedOrder.reason.${r.reason}`)}
    </StatusPill>
  );
  const tags = (r: Row) =>
    r.status === 'open' && (r.live || r.recapShown) ? (
      <span className="flex flex-wrap gap-x-2 ts-label-micro !normal-case text-text-muted">
        {r.live ? <span className="text-accent-inbound" data-live>{t('orders.unfinished.live')}</span> : null}
        {r.recapShown ? <span>{t('orders.unfinished.recapShown')}</span> : null}
      </span>
    ) : null;
  const items = (r: Row, max = 3) =>
    r.items.length ? (
      <ul className="flex min-w-0 flex-col gap-0.5">
        {r.items.slice(0, max).map((i) => (
          <li key={`${i.productId}:${i.variantId ?? ''}`} className="min-w-0 text-[13px]">
            <span className="block truncate" title={itemLabel(i)}>{itemLabel(i)}</span>
            {i.missing ? <span className="ts-label-micro !normal-case text-accent-starred">{i.available ? t('orders.unfinished.onlyLeft', { count: i.available }) : t('orders.unfinished.noStock')}</span> : null}
          </li>
        ))}
        {r.items.length > max ? <li className="ts-label-micro text-text-muted">{t('orders.list.itemsMore', { count: r.items.length - max })}</li> : null}
      </ul>
    ) : (
      <span className="text-[13px] text-text-muted">{t('orders.unfinished.noItem')}</span>
    );
  const phones = (r: Row) =>
    r.customer.phone ? (
      <span className="flex flex-wrap gap-x-2 ts-label-micro">
        {[r.customer.phone, r.customer.phone2].flatMap((p) => (p ? [<a key={p} href={`tel:${p}`} onClick={(e) => e.stopPropagation()} className="text-accent-inbound hover:underline"><Ltr>{formatPhoneDz(p)}</Ltr></a>] : []))}
      </span>
    ) : (
      <span className="ts-label-micro !normal-case text-text-muted">{t('orders.unfinished.noPhone')}</span>
    );
  const outcome = (r: Row) =>
    r.order ? (
      <Link href={`/orders/${r.order.id}`} onClick={(e) => e.stopPropagation()} className="text-[13px] text-accent-inbound hover:underline">
        {docRef(t, r.order.number)}
      </Link>
    ) : (
      <span className="text-[13px] text-text-secondary">{r.closedBy ? t('orders.unfinished.closedBy', { name: [r.closedBy.firstName, r.closedBy.lastName].filter(Boolean).join(' ') }) : t('orders.unfinished.dropped')}</span>
    );

  const columns: Column<Row>[] = [
    { key: 'client', header: t('common.client'), hideable: false, className: 'max-w-[220px]', cell: (r) => <div className="min-w-0"><span className="block truncate text-[14px] font-medium">{r.customer.name}</span>{phones(r)}</div> },
    { key: 'reason', header: t('orders.unfinished.col.reason'), cell: (r) => <div className="flex flex-col items-start gap-1">{reasonPill(r)}{tags(r)}</div> },
    { key: 'items', header: t('orders.unfinished.col.items'), className: 'max-w-[280px]', cell: (r) => items(r) },
    { key: 'place', header: t('common.wilaya'), hideBelow: 'xl', className: 'max-w-[180px]', cell: (r) => <span className="block truncate text-[13px] text-text-secondary" title={[placeLabel(r.customer), r.customer.address].filter(Boolean).join(' · ') || undefined}>{placeLabel(r.customer) ?? '—'}</span> },
    {
      key: 'last',
      header: t('orders.unfinished.col.last'),
      hideBelow: 'lg',
      className: 'max-w-[180px]',
      cell: (r) => (
        <div className="min-w-0">
          <span className="block whitespace-nowrap text-[13px]">{when(r.lastActivityAt)}</span>
          {pageOf(r) ? <span className="ts-label-micro block truncate !normal-case text-text-muted" title={pageOf(r)!}>{pageOf(r)}</span> : null}
        </div>
      ),
    },
    ...(closed ? [{ key: 'outcome', header: t('orders.unfinished.col.outcome'), cell: outcome } satisfies Column<Row>] : []),
  ];
  const since = data.dataUpdatedAt ? `${formatDate(new Date(data.dataUpdatedAt), locale)} ${algiersTime(new Date(data.dataUpdatedAt))}` : '—';
  const tabs = [
    { key: null, label: t('orders.unfinished.tab.open'), n: stats?.open },
    { key: 'closed', label: t('orders.unfinished.tab.closed'), n: stats?.closed },
  ];

  return (
    <AppPage title={t('orders.unfinished.title')} description={t('orders.unfinished.description')} permission="orders.read">
      {offline ? <OfflineBanner since={since} onRetry={() => void data.refetch()} /> : null}
      <OrdersSwitch current="unfinished" />
      <nav aria-label={t('orders.unfinished.tab.label')} className="flex gap-1.5 overflow-x-auto">
        {tabs.map((tab) => {
          const on = (closed ? 'closed' : null) === tab.key;
          return (
            <button
              key={tab.key ?? 'open'}
              type="button"
              aria-current={on ? 'page' : undefined}
              data-tab={tab.key ?? 'open'}
              onClick={() => list.set({ tab: tab.key })}
              className={cn('inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-card border px-3 text-[13px]', on ? 'border-white bg-white font-medium text-black' : 'border-line-edge bg-ink-surface text-text-secondary hover:text-text-primary')}
            >
              {tab.label}
              {tab.n !== undefined ? <Ltr className="tabular-nums">{formatNumber(tab.n)}</Ltr> : null}
            </button>
          );
        })}
      </nav>
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={s.q} onChange={(q) => list.set({ q })} label={t('action.search')} placeholder={t('orders.unfinished.search')} clearLabel={t('list.clearSearch')} className="min-w-56" />
        <FilterChips
          label={t('orders.unfinished.col.reason')}
          allLabel={t('common.all')}
          options={UnfinishedOrderReasonValues.map((v) => ({ value: v, label: `${t(`orders.unfinished.reason.${v}`)}${!closed && stats ? ` · ${formatNumber(stats[v])}` : ''}` }))}
          value={reason ? [reason] : []}
          onChange={(v) => list.setFilter('reason', v[0] ?? null)}
        />
      </div>

      {data.isPending ? (
        <Card>
          <ListLoading rows={5} columns={5} />
        </Card>
      ) : data.isError && !data.data ? (
        <QueryError error={data.error} onRetry={() => data.refetch()} />
      ) : rows.length === 0 && narrowed ? (
        <ListFilteredEmpty entity={t('orders.unfinished.entity')} filters={s.q} onClear={() => list.set({ q: '', filters: { reason: null } })} />
      ) : rows.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 px-6 py-12 text-center" data-testid="unfinished-empty">
          <Inbox className="size-5 text-text-secondary" aria-hidden />
          <h2 className="ts-title">{t(closed ? 'orders.unfinished.emptyClosed.title' : 'orders.unfinished.empty.title')}</h2>
          <p className="ts-label-meta max-w-md !normal-case text-text-muted">{t(closed ? 'orders.unfinished.emptyClosed.description' : 'orders.unfinished.empty.description')}</p>
        </Card>
      ) : (
        <DataTable<Row>
          label={t('orders.unfinished.title')}
          className={cn(data.isPlaceholderData && 'opacity-60')}
          columns={columns}
          rows={rows}
          rowKey={(r) => r.id}
          density={list.density}
          onRowClick={(r) => router.push(`/inbox/${r.conversationId}`)}
          actionsLabel={t('action.actions')}
          rowActions={menu}
          card={(r) => (
            <div className="flex items-start gap-3 px-3 py-3" data-unfinished={r.id}>
              <div className="min-w-0 flex-1 space-y-1.5">
                <Link href={`/inbox/${r.conversationId}`} className="block truncate text-[14px] font-medium">
                  {r.customer.name}
                </Link>
                {phones(r)}
                <div className="flex flex-wrap items-center gap-1.5">
                  {reasonPill(r)}
                  <span className="ts-label-micro text-text-muted">{when(r.lastActivityAt)}</span>
                </div>
                {tags(r)}
                {items(r, 2)}
                {closed ? outcome(r) : null}
              </div>
              {menu(r)}
            </div>
          )}
          footer={<ListPagination page={s.page} pageSize={s.pageSize} total={total} onChange={(p) => list.set(p)} />}
        />
      )}
    </AppPage>
  );
}
