'use client';
// New back office — « Modération », tab « Produits à valider » (Figma BO-04 list `1136:45318`, BO-04b side panel
// `1160:45318`; 15 §5.3). Above the list: the AI switches and the figures. ONE table: what waits for a decision
// (`GET /admin/bo/moderation/products`), filters by shop, category, alert, AI opinion, plan, date — all in the URL. The row
// in `?sheet=` opens the review panel of the old admin (product, « Avis de l'IA », history, decision with its reason).
// Decisions are the audited routes of `admin/moderation`; they need `admin.moderation.write`.
import { MODERATION_AI_FLAGS, MODERATION_AI_VERDICTS, TrustLevelValues, type ModerationItemDto, type PlanAdminDto } from '@djaber/shared';
import { ActionsMenu, buttonClass, MonoChip, OpsKpiStrip, OpsKpiTile, toast, type Column, type MenuAction } from '@djaber/ui';
import { useMemo, useState } from 'react';
import { useAdminGet, useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { AdminPill, Money, useFormats } from '@/features/admin/ui';
import { SuspendDialog, TrustLevelDialog } from '@/features/admin/workspaces/dialogs';
import { modApi, useModerationCategories, useModerationEvents, useModerationRefresh } from '@/features/admin-moderation/api';
import { AssignDialog, BulkRejectDialog } from '@/features/admin-moderation/dialogs';
import { decisionState, formatDelay, formatWaiting, MOD_TYPES } from '@/features/admin-moderation/logic';
import { ReviewPanel } from '@/features/admin-moderation/review-panel';
import { aiVerdictLabel, flagText, itemTitle, waitUnits } from '@/features/admin-moderation/ui';
import { Link, useRouter } from '@/i18n/navigation';
import { reasonText } from '@/lib/actions';
import { errorMessage } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { AiSwitchCard } from './ai-switches';
import { useBoModerationRefresh, useBoModerationSummary } from './api';
import { BO_MOD_PATH, PRODUCTS_SPEC } from './logic';
import { BoThumb } from '../kit';
import { dialogShop, Lead, RowSheet, useModGroups, useShopFilter } from './parts';
import { ProductSheet } from './product-sheet';

const VERDICT_TONE = { ok: 'success', doubt: 'warning', forbidden: 'danger' } as const;

export function ProductsTab() {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const { can } = usePlatform();
  const canWrite = can('admin.moderation.write');
  const canSuspend = can('admin.workspaces.write');
  const list = useListState(PRODUCTS_SPEC);
  const query = useAdminList<ModerationItemDto>(`${BO_MOD_PATH}/products`, list.apiQuery());
  const summary = useBoModerationSummary();
  const categories = useModerationCategories();
  const plans = useAdminGet<PlanAdminDto[]>('/admin/plans');
  const refresh = useModerationRefresh();
  const refreshPage = useBoModerationRefresh();
  useModerationEvents();
  const rows = useMemo(() => query.data?.rows ?? [], [query.data]);
  const [rejecting, setRejecting] = useState<ModerationItemDto | null>(null);
  const [assigning, setAssigning] = useState<ModerationItemDto | null>(null);
  const [trust, setTrust] = useState<ModerationItemDto['workspace'] | null>(null);
  const [suspending, setSuspending] = useState<ModerationItemDto['workspace'] | null>(null);
  const shopFilter = useShopFilter(list, rows.map((r) => r.workspace));
  const g = useModGroups();
  const units = waitUnits(t);

  const approve = async (item: ModerationItemDto) => {
    try {
      await modApi.decide(item.id, 'approve', {});
      toast({ tone: 'success', message: t('adminMod.toast.approve', { name: itemTitle(t, item) }) });
    } catch (e) {
      toast({ tone: 'danger', message: errorMessage(e, t) });
    }
    void refresh();
  };

  // built at every render: the filters write the list state they are given (a kept copy would write an old one)
  const quick: AdminFilter[] = [
    { ...shopFilter, group: g.shop },
    { kind: 'single', key: 'categoryId', group: g.product, label: t('adminMod.filter.category'), options: (categories.data ?? []).map((c) => ({ value: c.id, label: `${c.name} · ${c.workspaceName}` })) },
    { kind: 'multi', key: 'aiFlag', group: g.ai, label: t('bo.moderation.filter.flag'), options: MODERATION_AI_FLAGS.filter((c) => t.has(`adminMod.flag.${c}`)).map((c) => ({ value: c, label: t(`adminMod.flag.${c}`) })) },
    {
      kind: 'multi',
      key: 'aiVerdict', group: g.ai,
      label: t('adminMod.ai.title'),
      options: [...MODERATION_AI_VERDICTS.map((v) => ({ value: v as string, label: aiVerdictLabel(t, v) })), { value: 'none', label: t('bo.moderation.products.aiNone') }],
    },
    { kind: 'multi', key: 'planSlug', group: g.shop, label: t('admin.common.plan'), options: (plans.data ?? []).map((p) => ({ value: p.slug, label: p.name })) },
    { kind: 'date', key: 'received', group: g.product, label: t('bo.moderation.filter.received'), from: 'from', to: 'to' },
  ];
  const panel: AdminFilter[] = [
    { kind: 'multi', key: 'type', group: g.product, label: t('adminMod.filter.type'), options: MOD_TYPES.map((v) => ({ value: v, label: t(`adminMod.filter.type.${v}`) })) },
    { kind: 'multi', key: 'trustLevel', group: g.shop, label: t('admin.ws.filter.trust'), options: TrustLevelValues.map((v) => ({ value: v, label: t(`enum.Workspace.trustLevel.${v}`) })) },
  ];

  const menu = (item: ModerationItemDto): MenuAction[] => {
    const state = (key: string) => {
      const s = decisionState(item, key, canWrite);
      return s.enabled ? undefined : reasonText(t, s.reasonCode);
    };
    return [
      { key: 'open', label: t('bo.moderation.products.action.open'), description: item.type === 'product' ? t('bo.moderation.products.action.open.hint') : undefined, onSelect: () => list.openSheet(item.id), primary: true },
      ...(canWrite
        ? [
            { key: 'approve', label: t('adminMod.action.approve'), onSelect: state('approve') ? undefined : () => void approve(item), disabledReason: state('approve') },
            { key: 'reject', label: t('bo.moderation.products.action.reject'), onSelect: state('reject') ? undefined : () => setRejecting(item), disabledReason: state('reject') },
            { key: 'changes', label: t('adminMod.action.requestChanges'), onSelect: state('request-changes') ? undefined : () => list.openSheet(item.id), disabledReason: state('request-changes') },
            { key: 'assign', label: t('adminMod.action.assign'), onSelect: state('assign') ? undefined : () => setAssigning(item), disabledReason: state('assign') },
          ]
        : []),
      { key: 'shop', label: t('bo.moderation.action.openShop'), onSelect: () => router.push(`/backoffice/shops/${item.workspace.id}`), separated: true },
      ...(canWrite ? [{ key: 'trust', label: t('bo.moderation.action.trust'), onSelect: () => setTrust(item.workspace) }] : []),
      ...(canSuspend ? [{ key: 'suspend', label: t('bo.moderation.action.suspend'), onSelect: () => setSuspending(item.workspace), destructive: true }] : []),
    ];
  };

  const columns: Column<ModerationItemDto>[] = [
    {
      key: 'name',
      header: t('bo.moderation.products.col.item'),
      sortKey: 'name',
      hideable: false,
      className: 'max-w-[280px]',
      cell: (r) => (
        <div className="flex min-w-0 items-center gap-2.5">
          {/* the first photo of the product (Figma BO-04); a product without photo shows the « no picture » mark */}
          {r.type === 'product' ? <BoThumb src={r.product?.images[0]?.url} name={itemTitle(t, r)} size={40} product /> : null}
          <div className="min-w-0">
            <div className="truncate" dir="auto" title={itemTitle(t, r)}>
              {itemTitle(t, r)}
            </div>
            <div className="truncate ts-label-micro text-text-muted">
              {r.type === 'product' && r.product ? [r.product.category, t('bo.moderation.products.photos', { count: r.product.images.length })].filter(Boolean).join(' · ') : t(`adminMod.type.${r.type}`)}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'workspace',
      header: t('bo.moderation.col.shop'),
      sortKey: 'workspace',
      className: 'max-w-[240px]',
      cell: (r) => (
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate" dir="auto">
              {r.workspace.name}
            </span>
            {r.workspace.trustLevel === 'watch' ? <AdminPill group="Workspace.trustLevel" value="watch">{t('enum.Workspace.trustLevel.watch')}</AdminPill> : null}
          </div>
          <div className="truncate ts-label-micro text-text-muted">
            {(plans.data ?? []).find((p) => p.slug === r.workspace.plan)?.name ?? r.workspace.plan} · {t('bo.moderation.products.shopFacts', { approved: r.workspace.approvedProducts, refused: r.workspace.priorRejections })}
          </div>
        </div>
      ),
    },
    {
      key: 'price',
      header: t('bo.moderation.products.col.price'),
      sortKey: 'price',
      align: 'end',
      hideBelow: 'lg',
      cell: (r) =>
        !r.product ? (
          <span className="text-text-muted">—</span>
        ) : r.product.priceRange && r.product.priceRange.min !== r.product.priceRange.max ? (
          <span className="whitespace-nowrap">
            <Money value={r.product.priceRange.min} /> – <Money value={r.product.priceRange.max} />
          </span>
        ) : (
          <Money value={r.product.priceRange?.min ?? r.product.price} />
        ),
    },
    {
      key: 'flags',
      header: t('bo.moderation.col.reason'),
      hideBelow: 'lg',
      className: 'max-w-[240px]',
      cell: (r) =>
        r.aiFlags.length ? (
          <div className="flex flex-wrap gap-1">
            {r.aiFlags.slice(0, 3).map((flag, i) => (
              <MonoChip key={`${flag.code}:${i}`} tone="warning" title={flagText(t, flag)}>
                {flagText(t, flag)}
              </MonoChip>
            ))}
            {r.aiFlags.length > 3 ? <MonoChip>+{f.num(r.aiFlags.length - 3)}</MonoChip> : null}
          </div>
        ) : (
          <span className="text-text-muted">—</span>
        ),
    },
    {
      key: 'ai',
      header: t('adminMod.ai.title'),
      sortKey: 'aiScore',
      className: 'max-w-[300px]',
      cell: (r) =>
        r.aiOpinion ? (
          <div className="min-w-0">
            <MonoChip tone={VERDICT_TONE[r.aiOpinion.verdict]}>{aiVerdictLabel(t, r.aiOpinion.verdict)}</MonoChip>
            <div className="mt-0.5 line-clamp-2 ts-label-micro text-text-muted" dir="auto" title={r.aiOpinion.reason}>
              {r.aiOpinion.reason}
            </div>
          </div>
        ) : (
          <span className="text-text-muted">{t('bo.moderation.products.aiNone')}</span>
        ),
    },
    {
      key: 'waiting',
      header: t('bo.moderation.products.col.waiting'),
      sortKey: 'submittedAt',
      align: 'end',
      cell: (r) => (
        <span dir="ltr" className={r.slaBreached ? 'whitespace-nowrap tabular-nums text-accent-alert' : 'whitespace-nowrap tabular-nums'} title={f.dateTime(r.submittedAt)}>
          {formatWaiting(r.waitingMinutes, units)}
        </span>
      ),
    },
  ];

  const s = summary.data;
  const open = rows.find((r) => r.id === list.state.sheet);
  return (
    <div className="flex flex-col gap-4" data-testid="bo-moderation-tab-products">
      <AiSwitchCard />
      <OpsKpiStrip label={t('bo.moderation.products.kpi.label')} className="xl:grid-cols-5">
        <OpsKpiTile data-kpi="pending" value={f.num(s?.pending)} unit={t('bo.moderation.products.kpi.pending')} />
        <OpsKpiTile data-kpi="ai-approved" value={f.num(s?.aiApproved30d)} unit={t('bo.moderation.products.kpi.aiApproved')} />
        <OpsKpiTile data-kpi="ai-refused" value={f.num(s?.aiRefused30d)} unit={t('bo.moderation.products.kpi.aiRefused')} />
        <OpsKpiTile data-kpi="appeals" value={f.num(s?.appealsPending)} unit={t('bo.moderation.products.kpi.appeals')} />
        <OpsKpiTile data-kpi="delay" value={s ? formatDelay(s.medianDelayMinutes30d, units) : '—'} unit={t('bo.moderation.products.kpi.delay')} />
      </OpsKpiStrip>
      {s ? <Lead>{t('bo.moderation.products.lead', { pending: s.pending, approved: s.aiApproved30d })}</Lead> : null}
      <AdminFilterBar list={list} search={t('bo.moderation.products.search')} quick={quick} panel={panel} count={query.data ? t('admin.common.count', { count: query.data.total }) : undefined} />
      <AdminListBody<ModerationItemDto>
        query={query}
        list={list}
        columns={columns}
        rowKey={(r) => r.id}
        label={t('bo.moderation.tab.products')}
        entity={t('adminMod.entity')}
        empty={{ title: t('bo.moderation.products.empty.title'), description: t('bo.moderation.products.empty.description') }}
        filters={[...quick, ...panel]}
        onRowClick={(r) => list.openSheet(r.id)}
        rowActions={(r) => <ActionsMenu label={t('admin.common.actions')} actions={menu(r)} heading={itemTitle(t, r)} />}
        testId="bo-moderation-products-list"
      />
      <RowSheet
        list={list}
        ids={rows.map((r) => r.id)}
        title={open ? itemTitle(t, open) : t('bo.moderation.products.sheetTitle')}
        subtitle={open ? `${open.workspace.name} · ${t('bo.moderation.products.shopFacts', { approved: open.workspace.approvedProducts, refused: open.workspace.priorRejections })}` : undefined}
        headerAction={
          open ? (
            <Link href={`/backoffice/shops/${open.workspace.id}`} className={buttonClass({ size: 'sm', variant: 'ghost' })}>
              {t('bo.moderation.action.openShop')}
            </Link>
          ) : undefined
        }
        testId="bo-moderation-products-sheet"
        width={540}
      >
        {list.state.sheet ? <ReviewPanel key={list.state.sheet} id={list.state.sheet} fallback={open} canWrite={canWrite} onDecided={() => list.openSheet(null)} extra={(detail) => <ProductSheet detail={detail} />} /> : null}
      </RowSheet>
      <BulkRejectDialog single open={!!rejecting} onClose={() => setRejecting(null)} items={rejecting ? [{ id: rejecting.id, name: itemTitle(t, rejecting) }] : []} onDone={() => undefined} />
      <AssignDialog open={!!assigning} onClose={() => setAssigning(null)} items={assigning ? [{ id: assigning.id, name: itemTitle(t, assigning) }] : []} onDone={() => undefined} />
      <TrustLevelDialog
        ws={trust ? dialogShop(trust) : null}
        open={!!trust}
        onClose={() => {
          setTrust(null);
          void refreshPage();
        }}
      />
      <SuspendDialog
        ws={suspending ? dialogShop(suspending) : null}
        open={!!suspending}
        onClose={() => {
          setSuspending(null);
          void refreshPage();
        }}
      />
    </div>
  );
}
