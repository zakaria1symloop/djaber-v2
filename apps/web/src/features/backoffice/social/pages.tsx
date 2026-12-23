'use client';
// /backoffice/social — « Réseaux sociaux » of the new back office (docs/specs/15-back-office-v3.md §5.7; Figma BO-10
// `1135:47488`, BO-10b `1164:47226`): every Facebook page and Instagram account connected by a shop, on ONE list
// (`GET /admin/bo/social/pages`). Tabs « Toutes | Facebook | Instagram | À refaire » in `?tab=`, tiles from
// `GET /admin/bo/social/summary`. Filters: on the row, in the order of the frame, the shop, the network, the AI agent, the
// state, the plan and the last message; in « Tous les filtres », by section, also the owner of the shop, whether an
// agent answers and the period of the figures. The shop, its owner, its plan and the agent are pickers that list RECORDS
// (`useBoRelationFilter`). A row shows the picture of the page and the logo of its shop; sortable headers, one
// `Actions ⌄` per row; a row opens the record of the page in a side sheet (`?sheet=`).
// The figures are counts over the chosen period: never a customer's name, phone or message.
// /backoffice/social/meta (BO-10c) is `BoMetaPage` (`meta-page.tsx`).
import type { BoSocialPageRowDto, BoSocialPagesMeta, BoSocialSummaryDto } from '@djaber/shared';
import { BO_SOCIAL_AGENT_STATES, BO_SOCIAL_PERIODS, ChannelPlatformValues, ChannelStatusValues } from '@djaber/shared';
import { ActionsMenu, buttonClass, Ltr, MonoChip, OpsKpiStrip, OpsKpiTile, type Column, type MenuAction } from '@djaber/ui';
import { useState } from 'react';
import { useAdminGet, useAdminInvalidate, useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { useFormats } from '@/features/admin/ui';
import { ReleaseDialog } from '@/features/admin/workspaces/dialogs';
import { BoIdentity, BoPage, BoTabs, useBoTab } from '@/features/backoffice/kit';
import { useBoRelationFilter } from '@/features/backoffice/relation-filter';
import { Link, useRouter } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { filterText } from '@/lib/list-state';
import { useListState } from '@/lib/use-list-state';
import { PAGE_STATE_TONE, pageState, periodOf, releaseBlocker, shortExternalId, tabQuery } from './logic';
import { SocialPageSheet } from './page-sheet';
import { BO_SOCIAL_LIST, BO_SOCIAL_TABS } from './specs';

export { BoMetaPage } from './meta-page';

type Releasing = { id: string; name: string; workspaceName: string };

export function BoSocialPage() {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const { can } = usePlatform();
  const invalidate = useAdminInvalidate();
  const [tab, setTab] = useBoTab(BO_SOCIAL_TABS);
  const list = useListState(BO_SOCIAL_LIST);
  const s = list.state;
  const period = periodOf(filterText(s, 'period'));
  // the tab wins over a state filter left in the address
  const query = useAdminList<BoSocialPageRowDto, BoSocialPagesMeta>('/admin/bo/social/pages', { ...list.apiQuery(), ...tabQuery(tab) });
  const summary = useAdminGet<BoSocialSummaryDto>('/admin/bo/social/summary');
  const [releasing, setReleasing] = useState<Releasing | null>(null);

  const wsId = filterText(s, 'workspaceId') || null;
  const canRelease = can('admin.workspaces.write');
  const sum = summary.data;

  // the sections of « Tous les filtres », each named after the record its filters belong to
  const g = { shop: t('bo.social.filterGroup.shop'), page: t('bo.social.filterGroup.page'), agent: t('bo.social.filterGroup.agent'), figures: t('bo.social.filterGroup.figures') };
  // filters by relation: records searched on the server, their ids in the address
  const shop = useBoRelationFilter(list, { key: 'workspaceId', label: t('bo.social.col.shop'), entity: 'workspace' });
  const owner = useBoRelationFilter(list, { key: 'ownerId', label: t('bo.social.filter.owner'), entity: 'owner' });
  const plan = useBoRelationFilter(list, { key: 'planId', label: t('admin.common.plan'), entity: 'plan', multi: true });
  // « Agent IA » lists the agents of the chosen shop, of every shop when none is chosen
  const agent = useBoRelationFilter(list, { key: 'agentId', label: t('bo.social.col.agent'), entity: 'agent', workspaceId: wsId });

  // the row of the frame: Boutique · Réseau · Agent IA · État · Plan · Dernier message
  const quick: AdminFilter[] = [
    { ...shop, group: g.shop },
    // the tabs « Facebook » and « Instagram » are themselves a network
    ...(tab === 'facebook' || tab === 'instagram' ? [] : [{ kind: 'multi' as const, key: 'platform', label: t('bo.social.col.platform'), group: g.page, options: ChannelPlatformValues.map((v) => ({ value: v, label: t(`bo.social.platform.${v}`) })) }]),
    { ...agent, group: g.agent },
    // the tab « À refaire » is itself a state
    ...(tab === 'reconnect' ? [] : [{ kind: 'multi' as const, key: 'status', label: t('bo.social.col.state'), group: g.page, options: ChannelStatusValues.map((v) => ({ value: v, label: t(`bo.social.status.${v}`) })) }]),
    { ...plan, group: g.shop },
    { kind: 'date', key: 'lastMessage', label: t('bo.social.col.lastMessage'), group: g.page, from: 'lastMessageFrom', to: 'lastMessageTo' },
  ];
  const panel: AdminFilter[] = [
    { ...owner, group: g.shop },
    { kind: 'single', key: 'agent', label: t('bo.social.filter.agentState'), group: g.agent, options: BO_SOCIAL_AGENT_STATES.map((v) => ({ value: v, label: t(`bo.social.filter.agent.${v}`) })) },
    { kind: 'single', key: 'period', label: t('bo.social.filter.period'), chipLabel: t('bo.social.filter.periodChip'), group: g.figures, options: BO_SOCIAL_PERIODS.map((p) => ({ value: p, label: t(`bo.social.period.${p}`) })) },
  ];

  const actions = (r: BoSocialPageRowDto): MenuAction[] => {
    const blocker = releaseBlocker(r);
    return [
      { key: 'open', label: t('bo.social.action.open'), primary: true, onSelect: () => list.openSheet(r.id) },
      { key: 'shop', label: t('bo.social.action.shop'), onSelect: () => router.push(`/backoffice/shops/${r.workspace.id}`) },
      {
        key: 'release',
        label: t('bo.social.action.release'),
        hint: t('bo.social.action.releaseHint'),
        destructive: true,
        separated: true,
        disabledReason: !canRelease ? t('bo.social.release.blocked.role') : blocker ? t(`bo.social.release.blocked.${blocker}`) : undefined,
        onSelect: () => setReleasing({ id: r.id, name: r.name, workspaceName: r.workspace.name }),
      },
    ];
  };

  const figuresOf = t(`bo.social.period.${query.data?.meta?.period ?? period}`);
  const columns: Column<BoSocialPageRowDto>[] = [
    {
      key: 'name',
      header: t('bo.social.col.page'),
      sortKey: 'name',
      hideable: false,
      className: 'max-w-[240px]',
      // the picture Meta gave for the page at its connection; the initials when none is stored or it no longer loads
      cell: (r) => (
        <BoIdentity
          name={r.name}
          src={r.avatarUrl}
          title={`${r.name} · ${r.externalId}`}
          sub={
            <>
              {t('bo.social.col.id')} <Ltr>{shortExternalId(r.externalId)}</Ltr>
            </>
          }
        />
      ),
    },
    { key: 'platform', header: t('bo.social.col.platform'), sortKey: 'platform', hideBelow: 'lg', cell: (r) => t(`bo.social.platform.${r.platform}`) },
    {
      key: 'workspace',
      header: t('bo.social.col.shop'),
      sortKey: 'workspace',
      className: 'max-w-[190px]',
      cell: (r) => (
        <Link href={`/backoffice/shops/${r.workspace.id}`} className="block min-w-0 rounded-[8px] hover:opacity-80" onClick={(e) => e.stopPropagation()} data-testid={`bo-social-shop-${r.id}`}>
          <BoIdentity name={r.workspace.name} sub={r.workspace.plan.name} src={r.workspace.logoUrl} size={24} />
        </Link>
      ),
    },
    {
      key: 'agent',
      header: t('bo.social.col.agent'),
      sortKey: 'agent',
      hideBelow: 'xl',
      className: 'max-w-[130px]',
      cell: (r) => (r.agent ? <span className="block truncate">{r.agent.name}</span> : <span className="text-text-muted">{t('bo.social.agent.none')}</span>),
    },
    {
      key: 'status',
      header: t('bo.social.col.state'),
      sortKey: 'status',
      cell: (r) => {
        const state = pageState(r);
        return (
          <span data-testid={`bo-social-state-${r.id}`} className="inline-flex">
            <MonoChip tone={PAGE_STATE_TONE[state]}>{t(`bo.social.state.${state}`)}</MonoChip>
          </span>
        );
      },
    },
    { key: 'messages', header: t('bo.social.col.messages', { period: figuresOf }), sortKey: 'messages', align: 'end', ltr: true, cell: (r) => f.num(r.figures.received) },
    {
      key: 'aiRate',
      header: t('bo.social.col.aiRate'),
      sortKey: 'aiRate',
      align: 'end',
      ltr: true,
      hideBelow: 'lg',
      cell: (r) => (r.figures.aiRatePct === null ? '—' : `${r.figures.aiRatePct} %`),
    },
    { key: 'orders', header: t('bo.social.col.orders'), sortKey: 'orders', align: 'end', ltr: true, hideBelow: '2xl', cell: (r) => f.num(r.figures.orders) },
    {
      key: 'lastMessageAt',
      header: t('bo.social.col.lastMessage'),
      sortKey: 'lastMessageAt',
      hideBelow: 'xl',
      cell: (r) =>
        r.lastMessageAt ? (
          <span className="whitespace-nowrap ts-label-meta text-text-secondary" title={f.dateTime(r.lastMessageAt)}>
            {f.ago(r.lastMessageAt)}
          </span>
        ) : (
          <span className="text-text-muted">—</span>
        ),
    },
  ];

  const filters = [...quick, ...panel];
  return (
    <BoPage
      permission="admin.workspaces.read"
      eyebrow={t('nav.bo.social')}
      title={t('bo.social.title')}
      description={sum ? t('bo.social.description', { pages: sum.pages.total, pagesText: f.num(sum.pages.total), shops: sum.pages.shops, shopsText: f.num(sum.pages.shops), redo: sum.pages.needsReconnect, redoText: f.num(sum.pages.needsReconnect) }) : t('bo.social.descriptionLoading')}
      testId="bo-social"
      actions={
        can('admin.health.read') ? (
          <Link href="/backoffice/social/meta" className={buttonClass()} data-testid="bo-social-meta-link">
            {t('bo.social.action.meta')}
          </Link>
        ) : null
      }
      tabs={
        <BoTabs
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'all', label: t('bo.social.tab.all'), count: sum?.pages.total ?? null },
            { key: 'facebook', label: t('bo.social.tab.facebook'), count: sum?.pages.facebook ?? null },
            { key: 'instagram', label: t('bo.social.tab.instagram'), count: sum?.pages.instagram ?? null },
            { key: 'reconnect', label: t('bo.social.tab.reconnect'), count: sum?.pages.needsReconnect ?? null },
          ]}
        />
      }
    >
      <OpsKpiStrip label={t('bo.social.kpis')} className="xl:grid-cols-6">
        <OpsKpiTile context={t('bo.social.kpi.facebook')} value={sum ? f.num(sum.pages.facebook) : '—'} data-testid="bo-social-kpi-facebook" />
        <OpsKpiTile context={t('bo.social.kpi.instagram')} value={sum ? f.num(sum.pages.instagram) : '—'} data-testid="bo-social-kpi-instagram" />
        <OpsKpiTile context={t('bo.social.kpi.received')} value={sum ? f.num(sum.last24h.received) : '—'} data-testid="bo-social-kpi-received" />
        <OpsKpiTile context={t('bo.social.kpi.aiAnswered')} value={sum ? f.num(sum.last24h.aiAnswered) : '—'} data-testid="bo-social-kpi-ai" />
        <OpsKpiTile context={t('bo.social.kpi.reconnect')} value={sum ? f.num(sum.pages.needsReconnect) : '—'} tone={sum && sum.pages.needsReconnect > 0 ? 'danger' : undefined} data-testid="bo-social-kpi-reconnect" />
        <OpsKpiTile context={t('bo.social.kpi.pending')} value={sum ? f.num(sum.pages.pendingReview) : '—'} tone={sum && sum.pages.pendingReview > 0 ? 'warning' : undefined} data-testid="bo-social-kpi-pending" />
      </OpsKpiStrip>
      <div className="flex flex-col gap-3" data-testid={`bo-social-tab-${tab}`}>
        <AdminFilterBar list={list} search={t('bo.social.search')} quick={quick} panel={panel} count={query.data ? t('bo.social.count', { count: query.data.total, countText: f.num(query.data.total) }) : undefined} />
        <AdminListBody
          testId="bo-social-list"
          filters={filters}
          query={query}
          list={list}
          columns={columns}
          rowKey={(r) => r.id}
          label={t('bo.social.title')}
          entity={t('bo.social.entity')}
          empty={{ title: t(`bo.social.empty.${tab}.title`), description: t(`bo.social.empty.${tab}.description`) }}
          onRowClick={(r) => list.openSheet(r.id)}
          rowActions={(r) => <ActionsMenu label={t('action.actions')} heading={`${r.name} · ${r.workspace.name}`.toUpperCase()} actions={actions(r)} />}
        />
      </div>
      <SocialPageSheet id={s.sheet} period={period} onClose={() => list.openSheet(null)} canRelease={canRelease} onRelease={(p) => setReleasing({ id: p.id, name: p.name, workspaceName: p.workspace.name })} />
      <ReleaseDialog
        channel={releasing}
        workspaceName={releasing?.workspaceName ?? ''}
        open={!!releasing}
        onClose={() => {
          setReleasing(null);
          // the dialog refreshes the old admin lists; this screen reads its own routes
          void invalidate('/admin/bo/social');
        }}
      />
    </BoPage>
  );
}
