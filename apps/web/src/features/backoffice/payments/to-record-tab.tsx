'use client';
// BO-06c — « À enregistrer » (Figma `1161:52427`, docs/specs/15-back-office-v3.md §5.5). The frame draws payment proofs
// sent by the shops; the platform has no such thing (a proof is a file an administrator attaches when recording a manual
// payment — `payment_proof` uploads are platform files, the merchant billing API has no « declare a transfer » route).
// So the tab lists what waits for a manual payment record today (`GET /admin/invoices?toRecord=true`): every unpaid
// invoice (its shop is in dunning) and the renewals to come of the shops that pay by transfer, CCP or cash. ONE list,
// the oldest term first; « Enregistrer un paiement » opens the invoice sheet of the screen.
import type { AdminInvoiceRowDto, AdminSubscriptionRowDto, PlanAdminDto } from '@djaber/shared';
import { ActionsMenu, FrameNote, toast, type Column } from '@djaber/ui';
import { useMemo, useState } from 'react';
import { adminList, useAdminGet, useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { SubscriptionActionDialog } from '@/features/admin/subscriptions/dialogs';
import { Money, ShortDate, useFormats } from '@/features/admin/ui';
import { useRouter } from '@/i18n/navigation';
import { descriptorReason, toMenuActions } from '@/lib/actions';
import { errorMessage } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { partlyPaid } from './logic';
import { INVOICE_KINDS, InvoiceState, openInvoicePdf, rememberShop, ShopCell, shopFilter, shopHref } from './parts';
import { BO_TO_RECORD_LIST } from './specs';

export function ToRecordTab({ openInvoice }: { openInvoice: (invoiceId: string) => void }) {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const { can } = usePlatform();
  const write = can('admin.billing.write');
  const list = useListState(BO_TO_RECORD_LIST);
  const invoices = useAdminList<AdminInvoiceRowDto>('/admin/invoices', list.apiQuery({ toRecord: true }));
  const plans = useAdminGet<PlanAdminDto[]>('/admin/plans');
  const [dunning, setDunning] = useState<AdminSubscriptionRowDto | null>(null);
  const rows = invoices.data?.rows ?? [];
  for (const i of rows) rememberShop(i.workspace.id, i.workspace.name);

  const shop = shopFilter(t, list);
  const quick: AdminFilter[] = useMemo(
    () => [
      { kind: 'multi', key: 'planSlug', label: t('admin.common.plan'), options: (plans.data ?? []).map((p) => ({ value: p.slug, label: p.name })) },
      { kind: 'multi', key: 'kind', label: t('admin.subs.filter.kind'), options: INVOICE_KINDS.map((v) => ({ value: v, label: t(`admin.subs.kind.${v}`) })) },
      shop,
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, plans.data, shop.active, shop.chip],
  );

  /** « Renvoyer la relance » acts on the subscription of the shop: it is read when asked (one row per shop). */
  const resend = async (i: AdminInvoiceRowDto) => {
    try {
      const r = await adminList<AdminSubscriptionRowDto>('/admin/subscriptions', { workspaceId: i.workspace.id, pageSize: 5 });
      const sub = r.rows.find((s) => s.id === i.subscription?.id) ?? r.rows[0];
      const d = sub?.actions.find((a) => a.key === 'resend_dunning');
      if (sub && d?.enabled) setDunning(sub);
      else toast({ tone: 'warning', message: d ? descriptorReason(t, d) : t('bo.payments.toRecord.noDunning') });
    } catch (e) {
      toast({ tone: 'danger', message: errorMessage(e, t) });
    }
  };

  const columns: Column<AdminInvoiceRowDto>[] = [
    { key: 'shop', header: t('bo.payments.col.shop'), sortKey: 'workspace', hideable: false, cell: (i) => <ShopCell id={i.workspace.id} name={i.workspace.name} sub={i.subscription?.plan.name} /> },
    {
      key: 'for',
      header: t('bo.payments.col.for'),
      cell: (i) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{i.label}</span>
          <span dir="ltr" className="self-start font-mono text-[12px] text-text-muted">
            {i.number}
          </span>
        </span>
      ),
    },
    {
      key: 'amount',
      header: t('bo.payments.col.toReceive'),
      sortKey: 'amount',
      align: 'end',
      cell: (i) => (
        <>
          <Money value={i.remaining} />
          {partlyPaid(i) ? <span className="block ts-label-meta text-text-muted">{t('bo.payments.toRecord.of', { amount: f.money(i.amount) })}</span> : null}
        </>
      ),
    },
    {
      key: 'pays',
      header: t('bo.payments.col.pays'),
      hideBelow: 'lg',
      cell: (i) => (i.subscription && i.subscription.provider !== 'none' ? t(`bo.payments.method.${i.subscription.provider}`) : <span className="text-text-muted">—</span>),
    },
    { key: 'due', header: t('bo.payments.col.due'), sortKey: 'dueAt', cell: (i) => (i.dueAt ? <ShortDate iso={i.dueAt} /> : <span className="text-text-muted">—</span>) },
    { key: 'state', header: t('admin.subs.col.state'), sortKey: 'status', cell: (i) => <InvoiceState invoice={i} t={t} /> },
  ];
  const menu = (i: AdminInvoiceRowDto) => (
    <ActionsMenu
      label={t('action.actions')}
      heading={`${i.workspace.name} · ${i.number}`}
      actions={toMenuActions(
        i.actions,
        {
          mark_paid: { label: t('bo.payments.action.recordPayment'), onSelect: () => openInvoice(i.id), hidden: !write },
          resend: { label: t('admin.subs.action.resend_dunning'), onSelect: () => void resend(i), local: true, hidden: !write || i.status !== 'unpaid' || i.subscription?.status !== 'dunning' },
          open: { label: t('bo.payments.action.openInvoice'), onSelect: () => openInvoice(i.id), local: true },
          pdf: { label: t('bo.payments.action.pdf'), onSelect: () => openInvoicePdf(t, i) },
          shop: { label: t('bo.payments.action.shop'), onSelect: () => router.push(shopHref(i.workspace.id)), local: true },
        },
        t,
      )}
    />
  );

  return (
    <div className="flex flex-col gap-3" data-testid="bo-payments-tab-to-record">
      <FrameNote>{t('bo.payments.toRecord.note')}</FrameNote>
      <AdminFilterBar list={list} search={t('bo.payments.toRecord.search')} quick={quick} count={invoices.data ? t('admin.subs.count.invoices', { count: invoices.data.total }) : undefined} />
      <AdminListBody
        testId="bo-payments-to-record-list"
        filters={quick}
        query={invoices}
        list={list}
        columns={columns}
        rowKey={(i) => i.id}
        label={t('bo.payments.tab.toRecord')}
        entity={t('admin.subs.entity.invoice')}
        empty={{ title: t('bo.payments.toRecord.empty'), description: t('bo.payments.toRecord.emptyHint') }}
        rowActions={menu}
        onRowClick={(i) => openInvoice(i.id)}
      />
      <SubscriptionActionDialog sub={dunning} action={dunning ? 'resend_dunning' : null} onClose={() => setDunning(null)} />
    </div>
  );
}
