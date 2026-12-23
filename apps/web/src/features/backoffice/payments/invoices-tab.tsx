'use client';
// BO-06b — « Factures » (Figma `1161:51439`, docs/specs/15-back-office-v3.md §5.5): ONE list of the invoices of every
// shop (`GET /admin/invoices`). The row of filters is the one of the frame (État · Moyen); « Tous les filtres » holds them
// all in sections: the invoice (kind, day issued, term, pack), the payment (way of paying, the administrator who recorded
// it), the subscription (plan, how the shop pays) and the shop (the shop, its owner) — the pack, the administrator, the
// plan, the shop and the owner are picked among the records. Sortable headers. A row opens the side sheet of the screen
// (`?sheet=<id>`): the invoice, its payments, « Enregistrer un paiement ».
import type { AdminInvoiceRowDto } from '@djaber/shared';
import { ActionsMenu, type Column } from '@djaber/ui';
import { useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { Money, ShortDate, useFormats } from '@/features/admin/ui';
import { useRouter } from '@/i18n/navigation';
import { toMenuActions } from '@/lib/actions';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { BoThumb } from '../kit';
import { useBoRelationFilter } from '../relation-filter';
import { partlyPaid } from './logic';
import { INVOICE_KINDS, INVOICE_STATUSES, InvoiceState, methodLabel, openInvoicePdf, PAYMENT_METHODS, shopHref, SUBSCRIPTION_PROVIDERS, usePaymentGroups } from './parts';
import { BO_INVOICES_LIST } from './specs';

export function InvoicesTab({ openInvoice }: { openInvoice: (invoiceId: string) => void }) {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const { can } = usePlatform();
  const write = can('admin.billing.write');
  const list = useListState(BO_INVOICES_LIST);
  const invoices = useAdminList<AdminInvoiceRowDto>('/admin/invoices', list.apiQuery());
  // « Tous les filtres » (BO-00b): one section per record — the invoice, the payment, the subscription, the shop
  const g = usePaymentGroups();
  const pack = useBoRelationFilter(list, { key: 'packId', label: t('bo.payments.filter.pack'), entity: 'pack', multi: true });
  const recordedBy = useBoRelationFilter(list, { key: 'recordedById', label: t('bo.payments.filter.recordedBy'), entity: 'admin' });
  const plan = useBoRelationFilter(list, { key: 'planId', label: t('admin.common.plan'), entity: 'plan', multi: true });
  const shop = useBoRelationFilter(list, { key: 'workspaceId', label: t('bo.payments.col.shop'), entity: 'workspace' });
  const owner = useBoRelationFilter(list, { key: 'ownerId', label: t('bo.payments.filter.owner'), entity: 'owner' });
  // the row of the frame: État · Moyen
  const quick: AdminFilter[] = [
    { kind: 'multi', key: 'status', group: g.invoice, label: t('admin.subs.col.state'), options: INVOICE_STATUSES.map((v) => ({ value: v, label: t(`enum.Invoice.status.${v}`) })) },
    { kind: 'multi', key: 'method', group: g.payment, label: t('bo.payments.col.method'), options: PAYMENT_METHODS.map((v) => ({ value: v, label: t(`bo.payments.method.${v}`) })) },
  ];
  const panel: AdminFilter[] = [
    { kind: 'multi', key: 'kind', group: g.invoice, label: t('admin.subs.filter.kind'), options: INVOICE_KINDS.map((v) => ({ value: v, label: t(`admin.subs.kind.${v}`) })) },
    { kind: 'date', key: 'issued', group: g.invoice, label: t('bo.payments.col.issued'), from: 'from', to: 'to' },
    { kind: 'date', key: 'due', group: g.invoice, label: t('bo.payments.col.due'), from: 'dueFrom', to: 'dueTo' },
    { ...pack, group: g.invoice },
    { ...recordedBy, group: g.payment },
    { ...plan, group: g.subscription },
    { kind: 'multi', key: 'provider', group: g.subscription, label: t('bo.payments.col.pays'), options: SUBSCRIPTION_PROVIDERS.map((v) => ({ value: v, label: t(`bo.payments.method.${v}`) })) },
    { ...shop, group: g.shop },
    { ...owner, group: g.shop },
  ];

  const columns: Column<AdminInvoiceRowDto>[] = [
    {
      key: 'number',
      header: t('bo.payments.col.invoice'),
      sortKey: 'number',
      hideable: false,
      className: 'max-w-[320px]',
      // the picture is the shop's: the invoice belongs to it (its name is on the line under the number)
      cell: (i) => (
        <span className="flex min-w-0 items-center gap-2.5" title={`${i.number} · ${i.workspace.name}`}>
          <BoThumb src={i.workspace.logoUrl} name={i.workspace.name} />
          <span className="flex min-w-0 flex-col">
            <span dir="ltr" className="self-start font-mono text-[12px] font-medium">
              {i.number}
            </span>
            <span className="truncate ts-label-meta uppercase text-text-muted">{[i.workspace.name, i.subscription?.plan.name ?? t(`admin.subs.kind.${i.kind}`)].join(' · ')}</span>
          </span>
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
