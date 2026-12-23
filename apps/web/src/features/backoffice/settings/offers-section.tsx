'use client';
// « Offres » of Configuration (docs/specs/15-back-office-v3.md §5.10; Figma BO-08b `1165:45318`, BO-08c `1165:46021`).
// Three sub-tabs, ONE list each: the offers (`GET /admin/plans`), the AI credit packs (`GET /admin/credit-packs`) and
// the versions of the credit price list (`GET /admin/credit-pricing/versions`). The three routes answer the whole list,
// so search, filters, sort and page are applied here — still in the URL. Create / edit / versions / archive / migrate /
// delete are the dialogs and the editor of the old « Plans » and « Crédits » screens.
import type { AdminPacksKpis, CreditPackAdminDto, CreditPricingDto, PlanAdminDto } from '@djaber/shared';
import { ActionsMenu, Button, buttonClass, FrameNote, MonoChip, toast, type Column, type MenuAction } from '@djaber/ui';
import { useMutation, type UseQueryResult } from '@tanstack/react-query';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useConfirmAction } from '@/components/confirm-action';
import { adminWrite, useAdminGet, useAdminInvalidate, useAdminList, type AdminList } from '@/features/admin/api';
import { PackDialog } from '@/features/admin/credits/parts';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { CreatePlanDialog, DeletePlanDialog, MigratePlanDialog, PlanStateDialog } from '@/features/admin/plans/dialogs';
import { PlanEditor } from '@/features/admin/plans/editor';
import { duplicateDraft, type PlanDraft } from '@/features/admin/plans/form';
import { usePlatform } from '@/features/admin/platform';
import { useFormats, useLimit } from '@/features/admin/ui';
import { BoPage, BoTabs } from '@/features/backoffice/kit';
import { Link } from '@/i18n/navigation';
import { toMenuActions } from '@/lib/actions';
import { errorMessage } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { useBoRelationFilter } from '../relation-filter';
import { OFFERS_LOCAL, OFFER_STATES, PACKS_LOCAL, PACK_CHANNELS, PACK_STATES, dayFilters, offerState, packChannels, packState, type LocalListConfig } from './logic';
import { PersonCell, useLocalList, useSectionEyebrow, type SettingsNav } from './parts';
import { BO_OFFERS_LIST, BO_OFFER_TABS, BO_PACKS_LIST, BO_PRICING_LIST, type BoOfferTab } from './specs';

type PacksQuery = UseQueryResult<AdminList<CreditPackAdminDto, { kpis?: AdminPacksKpis }>>;

export function OffersSection({ nav }: { nav: SettingsNav }) {
  const t = useT();
  const { can } = usePlatform();
  const write = can('admin.billing.write');
  const eyebrow = useSectionEyebrow('offers');
  const tab = (nav.tab ?? BO_OFFER_TABS[0]) as BoOfferTab;
  // the three lists are short and whole: read once, they also give the counters of the tabs
  const plans = useAdminGet<PlanAdminDto[]>('/admin/plans');
  const packs: PacksQuery = useAdminList<CreditPackAdminDto, { kpis?: AdminPacksKpis }>('/admin/credit-packs');
  const pricing = useAdminGet<CreditPricingDto[]>('/admin/credit-pricing/versions');
  const [createPlan, setCreatePlan] = useState<{ initial: PlanDraft | null } | null>(null);
  const [pack, setPack] = useState<{ pack: CreditPackAdminDto | null } | null>(null);

  const calculator = can('admin.ai.read') ? (
    <Link href="/backoffice/ai" className={buttonClass({ variant: 'ghost' })} data-testid="bo-settings-ai-calculator">
      {t('bo.settings.offers.calculator')}
    </Link>
  ) : null;
  const actions = (
    <>
      {calculator}
      {write && tab === 'offers' ? (
        <Button variant="primary" onClick={() => setCreatePlan({ initial: null })} data-testid="bo-settings-new-offer">
          {t('bo.settings.offers.new')}
        </Button>
      ) : null}
      {write && tab === 'packs' ? (
        <Button variant="primary" onClick={() => setPack({ pack: null })} data-testid="bo-settings-new-pack">
          {t('admin.credits.pack.cta')}
        </Button>
      ) : null}
    </>
  );

  return (
    <BoPage
      permission="admin.billing.read"
      eyebrow={eyebrow}
      title={t('bo.settings.offers.title')}
      description={t(`bo.settings.offers.description.${tab}`)}
      actions={actions}
      testId="bo-settings-offers"
      tabs={
        <BoTabs
          value={tab}
          onChange={(k) => nav.go('offers', k)}
          tabs={[
            { key: 'offers', label: t('bo.settings.offers.tab.offers'), count: plans.data?.length ?? null },
            { key: 'packs', label: t('bo.settings.offers.tab.packs'), count: packs.data?.total ?? null },
            { key: 'pricing', label: t('bo.settings.offers.tab.pricing'), count: pricing.data?.length ?? null },
          ]}
        />
      }
    >
      {tab === 'offers' ? <OffersTab plans={plans} write={write} onCreate={(initial) => setCreatePlan({ initial })} /> : null}
      {tab === 'packs' ? <PacksTab packs={packs} write={write} onEdit={(p) => setPack({ pack: p })} /> : null}
      {tab === 'pricing' ? <PricingTab pricing={pricing} /> : null}
      <CreatePlanDialog open={!!createPlan} initial={createPlan?.initial} onClose={() => setCreatePlan(null)} />
      <PackDialog pack={pack?.pack ?? null} open={!!pack} onClose={() => setPack(null)} />
    </BoPage>
  );
}

/* ---------- Offres (BO-08b) ---------- */
function OffersTab({ plans, write, onCreate }: { plans: UseQueryResult<PlanAdminDto[]>; write: boolean; onCreate: (initial: PlanDraft | null) => void }) {
  const t = useT();
  const f = useFormats();
  const limit = useLimit();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const list = useListState(BO_OFFERS_LIST);
  const query = useLocalList(plans, plans.data, list, OFFERS_LOCAL);
  const [del, setDel] = useState<PlanAdminDto | null>(null);
  const [migrate, setMigrate] = useState<PlanAdminDto | null>(null);
  const [state, setState] = useState<{ plan: PlanAdminDto; action: 'archive' | 'restore' } | null>(null);
  // the offer being edited lives in the address (`?edit=<id>`), under the list — as on the old « Plans » screen
  const editId = params.get('edit');
  const setEdit = (id: string | null) => {
    const p = new URLSearchParams(params.toString());
    if (id) p.set('edit', id);
    else p.delete('edit');
    router.replace(p.toString() ? `${pathname}?${p}` : pathname, { scroll: false });
  };
  const all = plans.data ?? [];
  const editing = all.find((p) => p.id === editId) ?? null;

  const quick: AdminFilter[] = useMemo(() => [{ kind: 'multi', key: 'state', group: t('bo.settings.group.offer'), label: t('bo.settings.col.state'), options: OFFER_STATES.map((v) => ({ value: v, label: t(`bo.settings.offers.state.${v}`) })) }], [t]);
  const pill = (p: PlanAdminDto) => {
    const s = offerState(p);
    // the short word in the list (the number of shops has its own column); the whole sentence on hover and in the filter
    return (
      <span title={t(`bo.settings.offers.state.${s}`)}>
        <MonoChip tone={s === 'on_sale' ? 'success' : s === 'hidden' ? 'neutral' : 'warning'}>{t(s === 'inactive' ? 'bo.settings.offers.state.inactiveShort' : `bo.settings.offers.state.${s}`)}</MonoChip>
      </span>
    );
  };
  const columns: Column<PlanAdminDto>[] = [
    {
      key: 'name',
      header: t('bo.settings.offers.col.offer'),
      sortKey: 'name',
      hideable: false,
      cell: (p) => (
        <span className="flex min-w-0 flex-col">
          <span className="flex items-center gap-2">
            <span className="truncate font-medium" dir="auto">
              {p.name}
            </span>
            {p.isFeatured ? <MonoChip tone="info">{t('admin.plans.pill.popular')}</MonoChip> : null}
          </span>
          <span dir="ltr" className="self-start ts-label-meta text-text-muted">
            {p.slug} · v{p.version}
          </span>
        </span>
      ),
    },
    { key: 'priceMonthly', header: t('bo.settings.offers.col.monthly'), sortKey: 'priceMonthly', ltr: true, cell: (p) => f.money(p.priceMonthly) },
    { key: 'priceYearly', header: t('bo.settings.offers.col.yearly'), sortKey: 'priceYearly', ltr: true, hideBelow: '2xl', cell: (p) => f.money(p.priceYearly) },
    { key: 'credits', header: t('bo.settings.offers.col.credits'), sortKey: 'credits', cell: (p) => <span dir="auto">{limit(p.limits.monthlyCredits)}</span> },
    {
      // the four limits of an offer in one cell: four columns of small numbers made the table wider than the section
      key: 'limits',
      header: t('bo.settings.offers.col.limits'),
      hideBelow: 'lg',
      cell: (p) => (
        <span className="flex min-w-36 flex-col ts-label-meta text-text-secondary" dir="auto">
          <span>{`${t('bo.settings.offers.col.pages')} ${limit(p.limits.maxPages)} · ${t('bo.settings.offers.col.agents')} ${limit(p.limits.maxAgents)}`}</span>
          <span>{`${t('bo.settings.offers.col.members')} ${limit(p.limits.maxMembers)} · ${t('bo.settings.offers.col.products')} ${limit(p.limits.maxProducts)}`}</span>
        </span>
      ),
    },
    { key: 'subscribers', header: t('bo.settings.offers.col.shops'), sortKey: 'subscribers', ltr: true, cell: (p) => f.num(p.subscribers) },
    { key: 'state', header: t('bo.settings.col.state'), sortKey: 'state', cell: pill },
  ];
  const menu = (p: PlanAdminDto) => {
    const items = toMenuActions(
      p.actions,
      {
        edit: { label: t('admin.plans.action.edit'), onSelect: () => setEdit(p.id), hidden: !write },
        duplicate: { label: t('admin.plans.action.duplicate'), onSelect: () => onCreate(duplicateDraft(p)), hidden: !write },
        migrate: { label: t('bo.settings.offers.migrate'), onSelect: () => setMigrate(p), hidden: !write },
        archive: { label: t('admin.plans.action.archive'), onSelect: () => setState({ plan: p, action: 'archive' }), hidden: !write },
        restore: { label: t('admin.plans.action.restore'), onSelect: () => setState({ plan: p, action: 'restore' }), hidden: !write },
        delete: { label: t('admin.plans.action.delete'), onSelect: () => setDel(p), destructive: true, hidden: !write, separated: true },
      },
      t,
    );
    return items.length ? <ActionsMenu label={t('action.actions')} heading={p.name} actions={items} /> : null;
  };

  return (
    <div className="flex flex-col gap-3" data-testid="bo-settings-tab-offers">
      <AdminFilterBar list={list} search={t('bo.settings.offers.search')} quick={quick} count={query.data ? t('bo.settings.offers.count', { count: query.data.total }) : undefined} />
      <AdminListBody
        testId="bo-settings-offers-list"
        filters={quick}
        query={query}
        list={list}
        columns={columns}
        rowKey={(p) => p.id}
        label={t('bo.settings.offers.tab.offers')}
        entity={t('bo.settings.offers.entity')}
        empty={{ title: t('bo.settings.offers.empty'), action: write ? { label: t('bo.settings.offers.new'), onClick: () => onCreate(null) } : undefined }}
        rowActions={write ? menu : undefined}
        onRowClick={write ? (p) => setEdit(p.id) : undefined}
      />
      {editing ? <PlanEditor key={`${editing.id}:${editing.version}`} plan={editing} canWrite={write} onClose={() => setEdit(null)} onArchive={() => setState({ plan: editing, action: 'archive' })} /> : null}
      <DeletePlanDialog plan={del} plans={all} open={!!del} onClose={() => setDel(null)} />
      <PlanStateDialog plan={state?.plan ?? null} action={state?.action ?? null} onClose={() => setState(null)} onDone={() => state?.plan.id === editId && setEdit(null)} />
      <MigratePlanDialog plan={migrate} plans={all} open={!!migrate} onClose={() => setMigrate(null)} />
    </div>
  );
}

/* ---------- Packs de crédits (BO-08c) ---------- */
function PacksTab({ packs, write, onEdit }: { packs: PacksQuery; write: boolean; onEdit: (p: CreditPackAdminDto | null) => void }) {
  const t = useT();
  const f = useFormats();
  const confirm = useConfirmAction();
  const invalidate = useAdminInvalidate();
  const list = useListState(BO_PACKS_LIST);
  const query = useLocalList(packs, packs.data?.rows, list, PACKS_LOCAL);
  const removePack = useMutation({ mutationFn: (id: string) => adminWrite(`/admin/credit-packs/${id}`, 'DELETE') });
  const togglePack = useMutation({ mutationFn: (p: CreditPackAdminDto) => adminWrite(`/admin/credit-packs/${p.id}`, 'PATCH', { isActive: !p.isActive }) });

  const quick: AdminFilter[] = useMemo(
    () => [
      { kind: 'multi', key: 'state', group: t('bo.settings.group.pack'), label: t('bo.settings.col.state'), options: PACK_STATES.map((v) => ({ value: v, label: t(`bo.settings.packs.state.${v}`) })) },
      { kind: 'multi', key: 'channel', group: t('bo.settings.group.pack'), label: t('bo.settings.packs.soldOn'), options: PACK_CHANNELS.map((v) => ({ value: v, label: t(`bo.settings.packs.channel.${v}`) })) },
    ],
    [t],
  );
  const state = (p: CreditPackAdminDto) => {
    const s = packState(p);
    return s === 'active' ? <MonoChip tone="success">{p.isFeatured ? t('admin.credits.state.activePopular') : t('admin.credits.state.active')}</MonoChip> : <MonoChip>{t(`admin.credits.state.${s}`)}</MonoChip>;
  };
  const columns: Column<CreditPackAdminDto>[] = [
    {
      key: 'name',
      header: t('admin.credits.col.pack'),
      sortKey: 'name',
      hideable: false,
      className: 'max-w-[200px]',
      cell: (p) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium" dir="auto">
            {p.name}
          </span>
          <span className="truncate ts-label-meta text-text-muted">{packChannels(p).map((c) => t(`bo.settings.packs.channel.${c}`)).join(' · ') || t('bo.settings.packs.channel.none')}</span>
        </span>
      ),
    },
    { key: 'credits', header: t('admin.credits.col.credits'), sortKey: 'credits', ltr: true, cell: (p) => f.num(p.credits) },
    { key: 'price', header: t('bo.settings.packs.col.price'), sortKey: 'price', ltr: true, cell: (p) => f.money(p.priceWebDzd) },
    { key: 'perCredit', header: t('bo.settings.packs.col.perCredit'), sortKey: 'perCredit', ltr: true, hideBelow: 'lg', cell: (p) => t('bo.settings.packs.perCreditValue', { price: f.dec(p.pricePerCreditDzd) }) },
    { key: 'google', header: t('bo.settings.packs.col.google'), sortKey: 'google', ltr: true, hideBelow: '2xl', cell: (p) => p.googleProductId ?? '—' },
    { key: 'apple', header: t('bo.settings.packs.col.apple'), sortKey: 'apple', ltr: true, hideBelow: '2xl', cell: (p) => p.appleProductId ?? '—' },
    { key: 'sales', header: t('bo.settings.packs.col.sold'), sortKey: 'sales', ltr: true, cell: (p) => f.num(p.sales30d) },
    { key: 'state', header: t('bo.settings.col.state'), sortKey: 'state', cell: state },
  ];
  // delete: only a pack never bought (server descriptor); once bought the item stays, greyed, and says why — switch it off instead
  const menu = (p: CreditPackAdminDto) => {
    const del = p.actions?.find((a) => a.key === 'delete');
    const actions: MenuAction[] = [
      { key: 'edit', label: t('admin.credits.pack.edit'), onSelect: () => onEdit(p) },
      {
        key: 'toggle',
        label: t(p.isActive ? 'admin.credits.pack.deactivate' : 'admin.credits.pack.activate'),
        onSelect: () =>
          confirm.ask({
            title: t(p.isActive ? 'admin.credits.pack.deactivateConfirm' : 'admin.credits.pack.activateConfirm', { name: p.name }),
            description: t(p.isActive ? 'admin.credits.pack.deactivateNote' : 'admin.credits.pack.activateNote'),
            confirmLabel: t(p.isActive ? 'admin.credits.pack.deactivate' : 'admin.credits.pack.activate'),
            run: () =>
              togglePack
                .mutateAsync(p)
                .then(() => {
                  void invalidate('/admin/credit-packs');
                  toast(t(p.isActive ? 'admin.credits.pack.deactivated' : 'admin.credits.pack.activated', { name: p.name }));
                })
                .catch((e) => toast({ tone: 'danger', message: errorMessage(e, t) })),
          }),
      },
      ...(del
        ? [
            {
              key: 'delete',
              label: t('admin.credits.pack.delete'),
              destructive: true,
              separated: true,
              disabledReason: del.enabled ? undefined : t(`error.${del.reasonCode}`, { count: p.purchases }),
              onSelect: del.enabled
                ? () =>
                    confirm.ask({
                      title: t('admin.credits.pack.deleteConfirm', { name: p.name }),
                      confirmLabel: t('action.delete'),
                      destructive: true,
                      run: () =>
                        removePack
                          .mutateAsync(p.id)
                          .then(() => {
                            void invalidate('/admin/credit-packs');
                            toast(t('admin.credits.pack.deleted', { name: p.name }));
                          })
                          .catch((e) => toast({ tone: 'danger', message: errorMessage(e, t) })),
                    })
                : undefined,
            },
          ]
        : []),
    ];
    return <ActionsMenu label={t('action.actions')} heading={p.name} actions={actions} />;
  };

  return (
    <div className="flex flex-col gap-3" data-testid="bo-settings-tab-packs">
      <AdminFilterBar list={list} search={t('bo.settings.packs.search')} quick={quick} count={query.data ? t('bo.settings.packs.count', { count: query.data.total }) : undefined} />
      <AdminListBody
        testId="bo-settings-packs-list"
        filters={quick}
        query={query}
        list={list}
        columns={columns}
        rowKey={(p) => p.id}
        label={t('admin.credits.packs.title')}
        entity={t('bo.settings.packs.entity')}
        empty={{ title: t('admin.credits.packs.empty'), action: write ? { label: t('admin.credits.pack.cta'), onClick: () => onEdit(null) } : undefined }}
        rowActions={write ? menu : undefined}
        onRowClick={write ? onEdit : undefined}
      />
      <FrameNote>{t('bo.settings.packs.storeIds')}</FrameNote>
      <FrameNote>{t('admin.credits.packs.rules')}</FrameNote>
      {confirm.element}
    </div>
  );
}

/* ---------- Versions de tarification (BO-08c) ---------- */
const PRICING_LOCAL: LocalListConfig<CreditPricingDto> = {
  filters: {
    // the administrator who saved the version, and the day it applies from (Africa/Algiers)
    createdById: (v, ids) => !!v.createdBy && ids.includes(v.createdBy.id),
    ...dayFilters<CreditPricingDto>((v) => v.effectiveAt),
  },
  sorts: {
    version: (v) => v.version,
    effectiveAt: (v) => Date.parse(v.effectiveAt) || 0,
    creditPrice: (v) => v.creditPriceDzd,
    usdToDzd: (v) => v.usdToDzd,
    margin: (v) => v.targetMarginPct,
  },
};
function PricingTab({ pricing }: { pricing: UseQueryResult<CreditPricingDto[]> }) {
  const t = useT();
  const f = useFormats();
  const list = useListState(BO_PRICING_LIST);
  const query = useLocalList(pricing, pricing.data, list, PRICING_LOCAL);
  const group = t('bo.settings.group.pricing');
  const createdBy = useBoRelationFilter(list, { key: 'createdById', label: t('bo.settings.pricing.filter.createdBy'), entity: 'admin' });
  const quick: AdminFilter[] = [
    { ...createdBy, group },
    { kind: 'date', key: 'effective', group, label: t('bo.settings.pricing.col.effectiveAt'), from: 'from', to: 'to' },
  ];
  const columns: Column<CreditPricingDto>[] = [
    {
      key: 'version',
      header: t('bo.settings.pricing.col.version'),
      sortKey: 'version',
      hideable: false,
      cell: (v) => (
        <span className="flex items-center gap-2">
          <span dir="ltr" className="font-mono text-[13px]">
            v{v.version}
          </span>
          {v.current ? <MonoChip tone="success">{t('admin.credits.history.current')}</MonoChip> : null}
        </span>
      ),
    },
    { key: 'effectiveAt', header: t('bo.settings.pricing.col.effectiveAt'), sortKey: 'effectiveAt', cell: (v) => f.date(v.effectiveAt) },
    { key: 'creditPrice', header: t('bo.settings.pricing.col.creditPrice'), sortKey: 'creditPrice', ltr: true, cell: (v) => t('bo.settings.packs.perCreditValue', { price: f.dec(v.creditPriceDzd) }) },
    { key: 'costs', header: t('bo.settings.pricing.col.costs'), hideBelow: 'lg', cell: (v) => <span dir="auto">{t('bo.settings.pricing.costs', { text: f.dec(v.costs.text), image: f.dec(v.costs.image), voice: f.dec(v.costs.voice), order: f.dec(v.costs.order) })}</span> },
    { key: 'usdToDzd', header: t('bo.settings.pricing.col.usd'), sortKey: 'usdToDzd', ltr: true, hideBelow: 'xl', cell: (v) => t('bo.settings.packs.perCreditValue', { price: f.dec(v.usdToDzd) }) },
    { key: 'margin', header: t('bo.settings.pricing.col.margin'), sortKey: 'margin', ltr: true, hideBelow: 'xl', cell: (v) => (v.targetMarginPct === null ? '—' : `${f.dec(v.targetMarginPct, 1)} %`) },
    { key: 'by', header: t('bo.settings.col.by'), hideBelow: 'lg', cell: (v) => <PersonCell person={v.createdBy} /> },
  ];
  return (
    <div className="flex flex-col gap-3" data-testid="bo-settings-tab-pricing">
      <AdminFilterBar list={list} quick={quick} count={query.data ? t('bo.settings.pricing.count', { count: query.data.total }) : undefined} />
      <AdminListBody
        testId="bo-settings-pricing-list"
        filters={quick}
        query={query}
        list={list}
        columns={columns}
        rowKey={(v) => v.id}
        label={t('bo.settings.offers.tab.pricing')}
        entity={t('bo.settings.pricing.entity')}
        empty={{ title: t('bo.settings.pricing.empty'), description: t('bo.settings.pricing.emptyHint') }}
      />
      <FrameNote>{t('bo.settings.pricing.note')}</FrameNote>
    </div>
  );
}
