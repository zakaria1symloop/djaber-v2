'use client';
// /backoffice/shops/[id]?tab=billing — tab « Abonnement & paiements » (Figma BO-02f `1157:46346`): the subscription of the
// shop (`GET /admin/workspaces/:id/subscription`) with one action per line, then ONE table: its invoices
// (`GET /admin/invoices?workspaceId=`) with their PDF and « Marquer payée ».
// Filters: the row of the frame — Type · État · Moyen · 📅 Période; « Tous les filtres » adds the records an invoice is
// linked to (the offer it bills, the credit pack, the administrator who recorded a payment on it), in sections.
import { PaymentMethodBillingValues, type AdminInvoiceRowDto, type AdminSubscriptionRowDto, type AdminWorkspaceDetailDto } from '@djaber/shared';
import { ActionsMenu, ListSkeleton, Ltr, Pill, toast, type Column } from '@djaber/ui';
import { useMemo, useState } from 'react';
import { AdminQueryError } from '@/features/admin/admin-page';
import { useAdminGet, useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { adminReason } from '@/features/admin/reasons';
import { ManualPaymentDialog, SubscriptionActionDialog, type InvoiceRef, type SubAction } from '@/features/admin/subscriptions/dialogs';
import { AdminPill, Money, paymentMethodLabel, ShortDate, useFormats } from '@/features/admin/ui';
import { creditsText } from '@/features/admin/workspaces/status';
import { openPdf } from '@/features/billing/api';
import { toMenuActions } from '@/lib/actions';
import { apiBlob } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { useBoRelationFilter } from '../relation-filter';
import { dueState } from './logic';
import { ActionButton, Line, Panel, Tiles } from './parts';
import type { ShopActions } from './shop-actions';
import { BO_SHOP_INVOICES_LIST } from './specs';

/** An open invoice a manual payment already covered in part. */
const partlyPaid = (i: Pick<AdminInvoiceRowDto, 'status' | 'amount' | 'remaining'>) => (i.status === 'upcoming' || i.status === 'unpaid') && i.remaining > 0 && i.remaining < i.amount;

export function ShopBilling({ ws, actions }: { ws: AdminWorkspaceDetailDto; actions: ShopActions }) {
  const t = useT();
  const f = useFormats();
  const { can } = usePlatform();
  const billingWrite = can('admin.billing.write');
  const subQ = useAdminGet<AdminSubscriptionRowDto | null>(`/admin/workspaces/${ws.id}/subscription`);
  const sub = subQ.data ?? null;
  const list = useListState(BO_SHOP_INVOICES_LIST);
  const invoices = useAdminList<AdminInvoiceRowDto>('/admin/invoices', list.apiQuery({ workspaceId: ws.id }));
  const [subAction, setSubAction] = useState<SubAction | null>(null);
  const [pay, setPay] = useState<InvoiceRef | null>(null);
  // filters by relation (owner's test of 23/12/2026): the offer and the pack an invoice bills, who recorded its payment
  const plan = useBoRelationFilter(list, { key: 'planId', label: t('bo.shops.billing.filter.plan'), entity: 'plan', multi: true });
  const pack = useBoRelationFilter(list, { key: 'packId', label: t('bo.shops.billing.filter.pack'), entity: 'pack', multi: true });
  const recordedBy = useBoRelationFilter(list, { key: 'recordedById', label: t('bo.shops.billing.filter.recordedBy'), entity: 'admin' });
  const panel: AdminFilter[] = [
    { ...plan, group: t('bo.shops.group.invoice') },
    { ...pack, group: t('bo.shops.group.invoice') },
    { ...recordedBy, group: t('bo.shops.group.payment') },
  ];
  const now = useMemo(() => new Date(), []);

  /** an action of the subscription row (`sub.actions`), for a button of the panel */
  const subButton = (key: SubAction) => {
    const d = sub?.actions.find((a) => a.key === key);
    if (!sub || !d || !billingWrite) return null;
    return { onClick: () => setSubAction(key), disabledReason: d.enabled ? undefined : adminReason(t, d) };
  };
  // the free plan has no end: no due date, nothing to extend towards
  const free = (sub?.plan.slug ?? ws.plan.slug) === 'free';
  const end = !sub || free ? null : sub.status === 'trial' ? sub.trialEndsAt ?? sub.currentPeriodEnd : sub.currentPeriodEnd;
  const due = dueState(end, now);
  const unpaid = sub?.unpaidInvoice ?? null;
  const ended = sub ? sub.status === 'expired' || sub.status === 'cancelled' : false;

  const quick: AdminFilter[] = useMemo(
    () => [
      { kind: 'multi', key: 'kind', group: t('bo.shops.group.invoice'), label: t('admin.subs.filter.kind'), options: (['subscription', 'credit_pack', 'manual'] as const).map((v) => ({ value: v, label: t(`admin.subs.kind.${v}`) })) },
      { kind: 'multi', key: 'status', group: t('bo.shops.group.invoice'), label: t('bo.shops.col.state'), options: (['upcoming', 'unpaid', 'paid', 'void', 'refunded'] as const).map((v) => ({ value: v, label: t(`enum.Invoice.status.${v}`) })) },
      { kind: 'multi', key: 'method', group: t('bo.shops.group.payment'), label: t('bo.shops.billing.method'), options: PaymentMethodBillingValues.map((v) => ({ value: v, label: paymentMethodLabel(t, v) })) },
      { kind: 'date', key: 'period', group: t('bo.shops.group.invoice'), label: t('admin.subs.filter.period'), from: 'from', to: 'to' },
    ],
    [t],
  );
  const columns: Column<AdminInvoiceRowDto>[] = [
    { key: 'number', header: t('admin.subs.col.number'), sortKey: 'number', hideable: false, cell: (i) => <Ltr className="font-mono text-[12px]">{i.number}</Ltr> },
    { key: 'date', header: t('admin.subs.col.date'), sortKey: 'date', cell: (i) => <ShortDate iso={i.date} /> },
    { key: 'label', header: t('bo.shops.billing.col.object'), className: 'max-w-[280px]', cell: (i) => <span className="line-clamp-2" title={i.label}>{i.label}</span> },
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
    { key: 'method', header: t('bo.shops.billing.method'), hideBelow: 'lg', cell: (i) => paymentMethodLabel(t, i.method) },
    {
      key: 'status',
      header: t('bo.shops.col.state'),
      sortKey: 'status',
      cell: (i) => (
        <span className="inline-flex flex-wrap items-center gap-1">
          <AdminPill group="Invoice.status" value={i.status}>
            {t(`enum.Invoice.status.${i.status}`)}
          </AdminPill>
          {partlyPaid(i) ? <Pill tone="warning">{t('admin.subs.partial')}</Pill> : null}
        </span>
      ),
    },
  ];
  const menu = (i: AdminInvoiceRowDto) => (
    <ActionsMenu
      label={t('action.actions')}
      heading={i.number}
      actions={toMenuActions(
        i.actions,
        {
          pdf: { label: t('admin.subs.action.pdf'), local: true, onSelect: () => void openPdf(() => apiBlob(`/admin/invoices/${i.id}/pdf`), `${i.number}.pdf`).catch(() => toast({ tone: 'danger', message: t('admin.subs.pdfError') })) },
          mark_paid: { label: t('bo.shops.billing.markPaid'), onSelect: () => setPay({ id: i.id, number: i.number, amount: i.amount, remaining: i.remaining, workspace: i.workspace }), hidden: !billingWrite },
        },
        t,
      )}
    />
  );

  return (
    <div className="flex flex-col gap-4" data-testid="bo-shop-tab-billing">
      {subQ.isPending ? (
        <ListSkeleton rows={3} columns={4} label={t('common.loading')} />
      ) : subQ.isError ? (
        <AdminQueryError error={subQ.error} onRetry={() => void subQ.refetch()} />
      ) : (
        <>
          <Tiles
            testId="bo-shop-billing-tiles"
            tiles={[
              { key: 'plan', label: t('bo.shops.billing.tile.plan'), value: sub?.plan.name ?? ws.plan.name, sub: sub && sub.cycle !== 'none' ? t(`admin.common.cycleOpt.${sub.cycle}`) : undefined },
              {
                key: 'due',
                label: t('bo.shops.billing.tile.due'),
                value: end && !ended ? f.short(end) : '—',
                sub: sub && !ended && sub.nextAmount !== undefined && sub.status !== 'trial' ? f.money(sub.nextAmount) : sub?.status === 'trial' ? t('enum.Subscription.status.trial') : undefined,
                tone: due === 'overdue' ? 'danger' : due === 'soon' ? 'warning' : undefined,
              },
              { key: 'unpaid', label: t('bo.shops.billing.tile.unpaid'), value: unpaid ? f.money(unpaid.remaining) : f.money(0), sub: unpaid ? unpaid.number : undefined, tone: unpaid ? 'danger' : undefined },
              { key: 'credits', label: t('bo.shops.billing.tile.credits'), value: creditsText(ws.credits, f.num, t), tone: ws.credits.exhausted ? 'danger' : undefined },
              { key: 'dunning', label: t('bo.shops.billing.tile.dunning'), value: sub?.dunningStage ? t(`enum.Subscription.dunningStage.${sub.dunningStage}`) : t('bo.shops.billing.noDunning'), tone: sub?.dunningStage ? 'warning' : undefined },
            ]}
          />
          <Panel title={t('admin.ws.row.subscription')} testId="bo-shop-billing-panel">
            <dl className="flex flex-col gap-3">
              <Line label={t('bo.shops.billing.row.plan')} action={<ActionButton action={actions.button('change_plan', ws)} label={t('bo.shops.action.changePlan')} size="sm" testId="bo-shop-billing-plan" />}>
                {sub ? (
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <span>{[sub.plan.name, sub.cycle === 'none' ? null : t(`admin.common.cycleOpt.${sub.cycle}`).toLowerCase()].filter(Boolean).join(' · ')}</span>
                    <AdminPill group="Subscription.status" value={sub.status}>
                      {t(`enum.Subscription.status.${sub.status}`)}
                    </AdminPill>
                    {sub.nextPlan || sub.nextCycle ? (
                      <span className="text-text-secondary">
                        {t('bo.shops.billing.booked', { plan: sub.nextPlan?.name ?? sub.plan.name, cycle: t(`admin.common.cycleOpt.${sub.nextCycle ?? (sub.cycle === 'none' ? 'monthly' : sub.cycle)}`).toLowerCase(), date: f.short(sub.currentPeriodEnd) })}
                      </span>
                    ) : null}
                  </span>
                ) : (
                  ws.plan.name
                )}
              </Line>
              {sub ? (
                <>
                  <Line label={t('admin.ws.row.price')} action={<ActionButton action={subButton('discount')} label={t('bo.shops.billing.discount')} size="sm" testId="bo-shop-billing-discount" />}>
                    <Money value={sub.appliedPrice} />
                    {sub.discountPct ? <span className="text-text-secondary"> · {t('bo.shops.billing.discountPct', { pct: sub.discountPct })}</span> : null}
                  </Line>
                  <Line
                    label={t('bo.shops.col.due')}
                    action={
                      <span className="inline-flex flex-wrap gap-2">
                        <ActionButton action={actions.button('extend_trial', ws)} label={t('admin.ws.extend.submit')} size="sm" testId="bo-shop-billing-extend" />
                        <ActionButton action={billingWrite && unpaid ? { onClick: () => setPay({ ...unpaid, workspace: { id: ws.id, name: ws.name } }) } : null} label={t('bo.shops.billing.markPaid')} size="sm" testId="bo-shop-billing-mark-paid" />
                      </span>
                    }
                  >
                    {free
                      ? '—'
                      : ended
                      ? t('admin.subs.next.ended', { date: f.short(sub.endedAt ?? sub.currentPeriodEnd) })
                      : sub.status === 'trial'
                        ? t('admin.ws.trialEnds', { date: f.date(sub.trialEndsAt ?? sub.currentPeriodEnd) })
                        : sub.cancelAtPeriodEnd
                          ? t('admin.subs.next.ends', { date: f.short(sub.currentPeriodEnd) })
                          : t('admin.ws.renews', { date: f.date(sub.currentPeriodEnd) })}
                    {unpaid ? <span className="block text-accent-alert">{t('admin.subs.next.overdue', { date: f.short(unpaid.dueAt), amount: f.money(unpaid.remaining) })}</span> : null}
                  </Line>
                  <Line label={t('bo.shops.billing.row.method')}>{sub.lastPayment?.label ?? (sub.provider === 'none' ? '—' : t(`admin.subs.provider.${sub.provider}`))}</Line>
                </>
              ) : null}
              <Line
                label={t('bo.shops.billing.tile.credits')}
                action={
                  <span className="inline-flex flex-wrap gap-2">
                    <ActionButton action={actions.button('add_credits', ws)} label={t('admin.ws.action.add_credits')} size="sm" testId="bo-shop-billing-add-credits" />
                    <ActionButton action={actions.button('remove_credits', ws)} label={t('admin.ws.action.remove_credits')} size="sm" testId="bo-shop-billing-remove-credits" />
                  </span>
                }
              >
                <Ltr className="tabular-nums">{creditsText(ws.credits, f.num, t)}</Ltr>
                <span className="text-text-secondary"> · {t('admin.ws.packsBought', { count: ws.creditsDetail.packsBought })}</span>
              </Line>
              {sub ? (
                <Line
                  label={t('bo.shops.billing.row.stop')}
                  action={
                    <span className="inline-flex flex-wrap gap-2">
                      <ActionButton action={subButton('resend_dunning')} label={t('admin.subs.action.resend_dunning')} size="sm" testId="bo-shop-billing-dunning" />
                      <ActionButton action={subButton('cancel')} label={t('bo.shops.billing.stop')} size="sm" testId="bo-shop-billing-cancel" />
                      <ActionButton action={subButton('cancel_now')} label={t('admin.subs.action.cancel_now')} variant="danger" size="sm" testId="bo-shop-billing-cancel-now" />
                    </span>
                  }
                >
                  {sub.cancelAtPeriodEnd ? t('admin.subs.next.ends', { date: f.short(sub.currentPeriodEnd) }) : ended ? t('admin.subs.next.ended', { date: f.short(sub.endedAt ?? sub.currentPeriodEnd) }) : t('bo.shops.billing.stopNone')}
                </Line>
              ) : null}
            </dl>
          </Panel>
        </>
      )}
      <AdminFilterBar list={list} search={t('bo.shops.billing.search')} quick={quick} panel={panel} count={invoices.data ? t('bo.shops.billing.count', { count: invoices.data.total }) : undefined} />
      <AdminListBody
        testId="bo-shop-invoices-list"
        filters={[...quick, ...panel]}
        query={invoices}
        list={list}
        columns={columns}
        rowKey={(i) => i.id}
        label={t('bo.shops.billing.invoices')}
        entity={t('admin.subs.entity.invoice')}
        empty={{ title: t('admin.subs.empty.invoices') }}
        rowActions={menu}
      />
      <SubscriptionActionDialog sub={subAction ? sub : null} action={subAction} onClose={() => setSubAction(null)} />
      <ManualPaymentDialog invoice={pay} open={!!pay} onClose={() => setPay(null)} />
    </div>
  );
}
