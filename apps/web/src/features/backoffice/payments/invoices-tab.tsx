'use client';
// BO-06b — « Factures » (Figma `1161:51439`, docs/specs/15-back-office-v3.md §5.5): ONE list of the invoices of every
// shop (`GET /admin/invoices`) with filters by relation (state, way of paying, kind, plan, shop, day issued) and sortable
// headers. A row opens the side sheet of the screen (`?sheet=<id>`): the invoice, its payments, « Enregistrer un paiement ».
import type { AdminInvoiceRowDto, PlanAdminDto } from '@djaber/shared';
import { ActionsMenu, type Column } from '@djaber/ui';
import { useMemo } from 'react';
import { useAdminGet, useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { Money, ShortDate, useFormats } from '@/features/admin/ui';
import { useRouter } from '@/i18n/navigation';
import { toMenuActions } from '@/lib/actions';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { partlyPaid } from './logic';
import { INVOICE_KINDS, INVOICE_STATUSES, InvoiceState, methodLabel, openInvoicePdf, PAYMENT_METHODS, rememberShop, shopFilter, shopHref } from './parts';
import { BO_INVOICES_LIST } from './specs';

export function InvoicesTab({ openInvoice }: { openInvoice: (invoiceId: string) => void }) {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const { can } = usePlatform();
  const write = can('admin.billing.write');
  const list = useListState(BO_INVOICES_LIST);
  const invoices = useAdminList<AdminInvoiceRowDto>('/admin/invoices', list.apiQuery());
  const plans = useAdminGet<PlanAdminDto[]>('/admin/plans');
  const rows = invoices.data?.rows ?? [];
  for (const i of rows) rememberShop(i.workspace.id, i.workspace.name);

  const shop = shopFilter(t, list);
  const quick: AdminFilter[] = useMemo(
    () => [
      { kind: 'multi', key: 'status', label: t('admin.subs.col.state'), options: INVOICE_STATUSES.map((v) => ({ value: v, label: t(`enum.Invoice.status.${v}`) })) },
      { kind: 'multi', key: 'method', label: t('bo.payments.col.method'), options: PAYMENT_METHODS.map((v) => ({ value: v, label: t(`bo.payments.method.${v}`) })) },
      shop,
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, shop.active, shop.chip],
  );
  const panel: AdminFilter[] = useMemo(
    () => [
      { kind: 'multi', key: 'kind', label: t('admin.subs.filter.kind'), options: INVOICE_KINDS.map((v) => ({ value: v, label: t(`admin.subs.kind.${v}`) })) },
      { kind: 'multi', key: 'planSlug', label: t('admin.common.plan'), options: (plans.data ?? []).map((p) => ({ value: p.slug, label: p.name })) },
      { kind: 'date', key: 'issued', label: t('bo.payments.col.issued'), from: 'from', to: 'to' },
    ],
    [t, plans.data],
  );

  const columns: Column<AdminInvoiceRowDto>[] = [
    {
      key: 'number',
      header: t('bo.payments.col.invoice'),
      sortKey: 'number',
      hideable: false,
      cell: (i) => (
        <span className="flex min-w-0 flex-col">
          <span dir="ltr" className="self-start font-mono text-[12px] font-medium">
            {i.number}
          </span>
          <span className="truncate ts-label-meta uppercase text-text-muted">{[i.workspace.name, i.subscription?.plan.name ?? t(`admin.subs.kind.${i.kind}`)].join(' · ')}</span>
        </span>
      ),
    },
    { key: 'label', header: t('bo.payments.col.for'), hideBelow: 'xl', cell: (i) => i.label },
    {
      key: 'amount',
      header: t('admin.subs.col.amount'),
      sortKey: 'amount',
      align: 'end',
      cell: (i) => (
        <>
          <Money value={i.amount} />
          {partlyPaid(i) ? <span className="block ts-label-meta text-text-muted">{t('admin.subs.paidSoFar', { paid: f.money(i.amount - i.remaining), remaining: f.money(i.remaining) })}</span> : null}
        </>
      ),
    },
    { key: 'due', header: t('bo.payments.col.due'), sortKey: 'dueAt', cell: (i) => (i.dueAt ? <ShortDate iso={i.dueAt} /> : <span className="text-text-muted">—</span>) },
    { key: 'state', header: t('admin.subs.col.state'), sortKey: 'status', cell: (i) => <InvoiceState invoice={i} t={t} /> },
    { key: 'method', header: t('bo.payments.col.method'), hideBelow: 'lg', cell: (i) => (i.method ? methodLabel(t, i.method) : <span className="text-text-muted">—</span>) },
    { key: 'issued', header: t('bo.payments.col.issued'), sortKey: 'date', hideBelow: 'lg', cell: (i) => <ShortDate iso={i.date} /> },
  ];
  const menu = (i: AdminInvoiceRowDto) => (
    <ActionsMenu
      label={t('action.actions')}
      heading={`${i.number} · ${i.workspace.name}`}
      actions={toMenuActions(
        i.actions,
        {
          mark_paid: { label: t('bo.payments.action.recordPayment'), onSelect: () => openInvoice(i.id), hidden: !write },
          open: { label: t('bo.payments.action.openInvoice'), onSelect: () => openInvoice(i.id), local: true },
          pdf: { label: t('bo.payments.action.pdf'), onSelect: () => openInvoicePdf(t, i) },
          shop: { label: t('bo.payments.action.shop'), onSelect: () => router.push(shopHref(i.workspace.id)), local: true },
        },
        t,
      )}
    />
  );

  return (
    <div className="flex flex-col gap-3" data-testid="bo-payments-tab-invoices">
      <AdminFilterBar list={list} search={t('bo.payments.invoices.search')} quick={quick} panel={panel} count={invoices.data ? t('admin.subs.count.invoices', { count: invoices.data.total }) : undefined} />
      <AdminListBody
        testId="bo-payments-invoices-list"
        filters={[...quick, ...panel]}
        query={invoices}
        list={list}
        columns={columns}
        rowKey={(i) => i.id}
        label={t('admin.subs.tab.invoices')}
        entity={t('admin.subs.entity.invoice')}
        empty={{ title: t('admin.subs.empty.invoices'), description: t('bo.payments.invoices.emptyHint') }}
        rowActions={menu}
        onRowClick={(i) => openInvoice(i.id)}
      />
    </div>
  );
}
