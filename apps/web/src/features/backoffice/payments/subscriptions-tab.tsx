'use client';
// BO-06 — « Abonnements » (Figma `1133:45318`, docs/specs/15-back-office-v3.md §5.5): KPI tiles, then ONE list of the
// subscriptions (`GET /admin/subscriptions`, one row per shop). The row of filters is the one of the frame (État · Plan ·
// Période · Boutique · Moyen de paiement); « Tous les filtres » holds them all in sections (the subscription, the shop,
// the payment). The plan, the shop, its owner and the promo code are picked among the records (`useBoRelationFilter`).
// Sortable headers, one `Actions ⌄` per row built from the server descriptors. The writes are the tested dialogs of the
// old desk; « Enregistrer un paiement » opens the invoice sheet of the screen.
import type { AdminSubscriptionKpis, AdminSubscriptionRowDto } from '@djaber/shared';
import { ActionsMenu, OpsKpiStrip, OpsKpiTile, type Column } from '@djaber/ui';
import { useState } from 'react';
import { useAdminInvalidate, useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { SubscriptionActionDialog, SubscriptionDialog, type SubAction } from '@/features/admin/subscriptions/dialogs';
import { AdminPill, Money, shortName, useFormats } from '@/features/admin/ui';
import { ChangePlanDialog } from '@/features/admin/workspaces/dialogs';
import { useRouter } from '@/i18n/navigation';
import { toMenuActions } from '@/lib/actions';
import { useT } from '@/lib/i18n';
import { compactAmount } from '@/lib/money';
import { useListState } from '@/lib/use-list-state';
import { useBoRelationFilter } from '../relation-filter';
import { methodLabel, PlanChip, ShopCell, shopHref, SUBSCRIPTION_PROVIDERS, usePaymentGroups } from './parts';
import { BO_SUBSCRIPTIONS_LIST } from './specs';

const STATUSES = ['trial', 'active', 'dunning', 'expired', 'cancelled'] as const;

export function SubscriptionsTab({
  openInvoice,
  showInvoices,
  creating,
  onCreatingDone,
}: {
  /** opens the invoice sheet of the screen (« Enregistrer un paiement ») */
  openInvoice: (invoiceId: string) => void;
  /** « Voir les factures »: the Factures tab, filtered on this shop */
  showInvoices: (workspace: { id: string; name: string }) => void;
  /** the header action « Créer un abonnement » was pressed */
  creating: boolean;
  onCreatingDone: () => void;
}) {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const { can } = usePlatform();
  const write = can('admin.billing.write');
  const invalidate = useAdminInvalidate();
  const list = useListState(BO_SUBSCRIPTIONS_LIST);
  const subs = useAdminList<AdminSubscriptionRowDto, { kpis?: AdminSubscriptionKpis }>('/admin/subscriptions', list.apiQuery());
  const kpis = subs.data?.meta?.kpis;
  const [editing, setEditing] = useState<AdminSubscriptionRowDto | null>(null);
  const [action, setAction] = useState<{ sub: AdminSubscriptionRowDto; action: SubAction } | null>(null);
  const [planFor, setPlanFor] = useState<AdminSubscriptionRowDto | null>(null);
  const rows = subs.data?.rows ?? [];

  // « Tous les filtres » (BO-00b): one section per record — the subscription, the shop, the payment
  const g = usePaymentGroups();
  const plan = useBoRelationFilter(list, { key: 'planId', label: t('admin.common.plan'), entity: 'plan', multi: true });
  const shop = useBoRelationFilter(list, { key: 'workspaceId', label: t('bo.payments.col.shop'), entity: 'workspace' });
  const owner = useBoRelationFilter(list, { key: 'ownerId', label: t('bo.payments.filter.owner'), entity: 'owner' });
  const promo = useBoRelationFilter(list, { key: 'promoId', label: t('bo.payments.filter.promo'), entity: 'promo', multi: true });
  // the row of the frame: État · Plan · Période · Boutique · Moyen de paiement
  const quick: AdminFilter[] = [
    { kind: 'multi', key: 'status', group: g.subscription, label: t('admin.subs.col.state'), options: STATUSES.map((v) => ({ value: v, label: t(`enum.Subscription.status.${v}`) })) },
    { ...plan, group: g.subscription },
    { kind: 'date', key: 'term', group: g.subscription, label: t('admin.subs.filter.period'), from: 'from', to: 'to' },
    { ...shop, group: g.shop },
    { kind: 'multi', key: 'method', group: g.payment, label: t('bo.payments.filter.method'), options: SUBSCRIPTION_PROVIDERS.map((v) => ({ value: v, label: t(`bo.payments.method.${v}`) })) },
  ];
  const panel: AdminFilter[] = [
    { kind: 'multi', key: 'cycle', group: g.subscription, label: t('admin.common.cycle'), options: (['monthly', 'yearly'] as const).map((v) => ({ value: v, label: t(`admin.common.cycleOpt.${v}`) })) },
    { kind: 'single', key: 'renewal', group: g.subscription, label: t('admin.subs.filter.renewal'), options: (['lt7d', 'overdue'] as const).map((v) => ({ value: v, label: t(`admin.subs.renewal.${v}`) })) },
    { ...promo, group: g.subscription },
    { ...owner, group: g.shop },
  ];

  const statePill = (s: AdminSubscriptionRowDto) =>
    s.status === 'dunning' && s.dunningStage ? (
      <AdminPill group="Subscription.dunningStage" value={s.dunningStage}>
        {t(`enum.Subscription.dunningStage.${s.dunningStage}`)}
      </AdminPill>
    ) : (
      <AdminPill group="Subscription.status" value={s.status}>
        {t(`enum.Subscription.status.${s.status}`)}
      </AdminPill>
    );
  /** The term of the row and what it means: end of the trial, an invoice past its term, a plan that stops, a renewal. */
  const term = (s: AdminSubscriptionRowDto): { date: string | null | undefined; note?: string } => {
    if (s.status === 'trial') return { date: s.trialEndsAt ?? s.currentPeriodEnd, note: t('bo.payments.subs.term.trial') };
    if (s.unpaidInvoice) return { date: s.unpaidInvoice.dueAt ?? s.currentPeriodEnd, note: t('bo.payments.subs.term.overdue', { amount: f.money(s.unpaidInvoice.remaining) }) };
    if (s.status === 'expired' || s.status === 'cancelled') return { date: s.endedAt ?? s.currentPeriodEnd, note: t('bo.payments.subs.term.ended') };
    if (s.cancelAtPeriodEnd) return { date: s.currentPeriodEnd, note: t('bo.payments.subs.term.ends') };
    return { date: s.currentPeriodEnd };
  };
  const columns: Column<AdminSubscriptionRowDto>[] = [
    { key: 'shop', header: t('bo.payments.col.shop'), sortKey: 'workspace', hideable: false, cell: (s) => <ShopCell id={s.workspace.id} name={s.workspace.name} logoUrl={s.workspace.logoUrl} sub={s.owner ? shortName(s.owner) : undefined} /> },
    {
      key: 'plan',
      header: t('admin.common.plan'),
      sortKey: 'plan',
      cell: (s) => (
        <span className="flex flex-col items-start gap-0.5" title={s.nextPlan ? t('admin.subs.bookedHint', { date: f.short(s.currentPeriodEnd) }) : undefined}>
          <PlanChip name={s.plan.name} />
          {s.nextPlan ? <span className="ts-label-meta text-text-muted">{t('admin.subs.booked', { from: s.plan.name, to: s.nextPlan.name })}</span> : null}
          {s.promo ? (
            <span className="ts-label-meta text-text-muted" data-testid="bo-payments-sub-promo">
              {t('bo.payments.subs.promo')} <span dir="ltr" className="font-mono">{s.promo.code}</span>
            </span>
          ) : null}
        </span>
      ),
    },
    { key: 'state', header: t('admin.subs.col.state'), sortKey: 'status', cell: statePill },
    {
      key: 'term',
      header: t('bo.payments.col.due'),
      sortKey: 'currentPeriodEnd',
      cell: (s) => {
        const x = term(s);
        return (
          <span className="flex flex-col">
            <span className="whitespace-nowrap">{f.short(x.date)}</span>
            {x.note ? <span className="ts-label-meta text-text-muted">{x.note}</span> : null}
          </span>
        );
      },
    },
    {
      key: 'amount',
      header: t('admin.subs.col.amount'),
      sortKey: 'amount',
      align: 'end',
      cell: (s) =>
        s.status === 'trial' || s.cycle === 'none' ? (
          <span className="text-text-muted">—</span>
        ) : (
          <span className="flex flex-col items-end">
            <Money value={s.nextAmount ?? s.appliedPrice} />
            <span className="ts-label-meta text-text-muted">{s.nextCycle ? t('admin.subs.booked', { from: t(`admin.common.cycleOpt.${s.cycle}`), to: t(`admin.common.cycleOpt.${s.nextCycle}`) }) : t(`admin.common.cycleOpt.${s.cycle}`)}</span>
          </span>
        ),
    },
    {
      key: 'lastPayment',
      header: t('bo.payments.col.lastPayment'),
      hideBelow: 'lg',
      cell: (s) => (s.lastPayment ? <span dir="auto">{`${f.short(s.lastPayment.at)} · ${s.lastPayment.label ?? methodLabel(t, s.lastPayment.method)}`}</span> : <span className="text-text-muted">—</span>),
    },
  ];
  const menu = (s: AdminSubscriptionRowDto) => {
    const inv = s.unpaidInvoice;
    return (
      <ActionsMenu
        label={t('action.actions')}
        heading={`${s.workspace.name} · ${s.plan.name}`}
        actions={toMenuActions(
          s.actions,
          {
            mark_paid: { label: t('bo.payments.action.recordPayment'), onSelect: () => inv && openInvoice(inv.id), hidden: !write || !inv },
            invoices: { label: t('admin.subs.action.invoices'), onSelect: () => showInvoices(s.workspace) },
            change_plan: { label: t('bo.payments.action.changePlan'), onSelect: () => setPlanFor(s), hidden: !can('admin.workspaces.write') },
            resend_dunning: { label: t('admin.subs.action.resend_dunning'), onSelect: () => setAction({ sub: s, action: 'resend_dunning' }), hidden: !write },
            extend: { label: t('admin.subs.action.extend'), onSelect: () => setAction({ sub: s, action: 'extend' }), hidden: !write },
            edit: { label: t('admin.subs.action.edit'), onSelect: () => setEditing(s), hidden: !write },
            discount: { label: t('admin.subs.action.discount'), onSelect: () => setAction({ sub: s, action: 'discount' }), hidden: !write },
            shop: { label: t('bo.payments.action.shop'), onSelect: () => router.push(shopHref(s.workspace.id)), local: true },
            cancel: { label: t('admin.subs.action.cancel'), onSelect: () => setAction({ sub: s, action: 'cancel' }), destructive: true, hidden: !write, separated: true },
            cancel_now: { label: t('admin.subs.action.cancel_now'), onSelect: () => setAction({ sub: s, action: 'cancel_now' }), destructive: true, hidden: !write },
          },
          t,
        )}
      />
    );
  };
  return (
    <div className="flex flex-col gap-3" data-testid="bo-payments-tab-subscriptions">
      <OpsKpiStrip label={t('admin.subs.kpis')}>
        <OpsKpiTile context={typeof kpis?.mrrDeltaPct === 'number' ? `${kpis.mrrDeltaPct > 0 ? '+' : ''}${kpis.mrrDeltaPct} %` : undefined} value={kpis ? compactAmount(kpis.mrr, f.locale) : '—'} unit={t('admin.subs.kpi.mrr')} />
        <OpsKpiTile context={kpis ? t('admin.subs.kpi.expected', { amount: f.money(kpis.renewals7d.amount) }) : undefined} value={kpis ? f.num(kpis.renewals7d.count) : '—'} unit={t('admin.subs.kpi.renewals')} />
        <OpsKpiTile context={kpis ? t('admin.subs.kpi.tomorrow', { count: kpis.dunning.expiringTomorrow }) : undefined} value={kpis ? f.num(kpis.dunning.count) : '—'} unit={t('admin.subs.kpi.dunning')} tone={kpis?.dunning.count ? 'warning' : undefined} />
        <OpsKpiTile context={typeof kpis?.trialConversionPct === 'number' ? t('admin.subs.kpi.rate', { pct: kpis.trialConversionPct }) : undefined} value={kpis ? f.num(kpis.trialsConverted) : '—'} unit={t('admin.subs.kpi.trials')} />
        <OpsKpiTile context={t('admin.subs.kpi.manualContext')} value={kpis ? f.num(kpis.manualToConfirm) : '—'} unit={t('admin.subs.kpi.manual')} />
      </OpsKpiStrip>
      <AdminFilterBar list={list} search={t('bo.payments.subs.search')} quick={quick} panel={panel} count={subs.data ? t('admin.subs.count.subscriptions', { count: subs.data.total }) : undefined} />
      <AdminListBody
        testId="bo-payments-subscriptions-list"
        filters={[...quick, ...panel]}
        query={subs}
        list={list}
        columns={columns}
        rowKey={(s) => s.id}
        label={t('admin.subs.tab.subscriptions')}
        entity={t('admin.subs.entity.subscription')}
        empty={{ title: t('admin.subs.empty.subscriptions'), description: t('bo.payments.subs.emptyHint') }}
        rowActions={menu}
      />
      <SubscriptionDialog
        key={editing?.id ?? 'new'}
        open={!!editing || creating}
        editing={editing}
        onClose={() => {
          setEditing(null);
          onCreatingDone();
        }}
        onEditExisting={(wsId) => {
          // the shop already has a subscription: its row is edited when it is on the page, searched otherwise
          const existing = rows.find((s) => s.workspace.id === wsId) ?? null;
          onCreatingDone();
          setEditing(existing);
          if (!existing) list.setFilter('workspaceId', wsId);
        }}
      />
      <SubscriptionActionDialog
        sub={action?.sub ?? null}
        action={action?.action ?? null}
        onClose={() => {
          setAction(null);
          // a cancelled or extended subscription moves the counters of the page
          void invalidate('/admin/bo/payments');
        }}
      />
      <ChangePlanDialog
        ws={planFor ? { id: planFor.workspace.id, name: planFor.workspace.name, plan: { slug: planFor.plan.slug, name: planFor.plan.name }, credits: { used: 0, limit: 0, exhausted: false, pack: 0 }, subscriptionStatus: planFor.status, trustLevel: 'standard' } : null}
        open={!!planFor}
        onClose={() => {
          setPlanFor(null);
          void invalidate('/admin/bo/payments');
        }}
      />
    </div>
  );
}
