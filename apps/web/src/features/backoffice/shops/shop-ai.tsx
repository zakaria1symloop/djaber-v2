'use client';
// /backoffice/shops/[id]?tab=ai — tab « Agents IA & pages » (Figma BO-02h `1157:48377`): ONE table, the pages of the shop
// (`GET /admin/bo/shops/:id/pages`) with the columns of the frame — PAGE (its picture) · RÉSEAU · AGENT IA · ÉTAT ·
// RÉPONSES 30 J · COMMANDES · TAUX · SIGNALÉES — « Voir » and « Libérer la page », then two panels: its AI agents
// (`…/agents`) and its couriers (keys are never shown).
// Filters (owner's test of 23/12/2026): Réseau · État · Agent IA (picked among the agents of the shop) · Sans agent,
// in sections inside « Tous les filtres ». The tiles count every page of the shop, whatever the filters.
import { ChannelPlatformValues, ChannelStatusValues, type AdminWorkspaceAgentDto, type AdminWorkspaceChannelDto, type AdminWorkspaceDetailDto, type BoShopsOrderRowDto, type BoShopsPageRowDto } from '@djaber/shared';
import { ActionsMenu, ListSkeleton, Ltr, StatusPill, type Column } from '@djaber/ui';
import { useRouter } from '@/i18n/navigation';
import { useState } from 'react';
import { AdminQueryError } from '@/features/admin/admin-page';
import { useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { courierLabel, ShortDate, useFormats } from '@/features/admin/ui';
import { ReleaseDialog } from '@/features/admin/workspaces/dialogs';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { BoThumb } from '../kit';
import { useBoRelationFilter } from '../relation-filter';
import { pctText } from './logic';
import { Line, Panel, Tiles } from './parts';
import { BO_SHOP_PAGES_LIST } from './specs';

const network = (platform: string) => (platform === 'instagram' ? 'instagram' : 'facebook');

export function ShopAi({ ws }: { ws: AdminWorkspaceDetailDto }) {
  const t = useT();
  const f = useFormats();
  const { can } = usePlatform();
  const router = useRouter();
  const list = useListState(BO_SHOP_PAGES_LIST);
  // the tiles: every page of the shop · the table: the pages the filters keep, with their figures of the last 30 days
  const channels = useAdminList<AdminWorkspaceChannelDto>(`/admin/workspaces/${ws.id}/channels`);
  const query = useAdminList<BoShopsPageRowDto>(`/admin/bo/shops/${ws.id}/pages`, list.apiQuery());
  const agents = useAdminList<AdminWorkspaceAgentDto>(`/admin/workspaces/${ws.id}/agents`);
  // orders the AI created over the last 30 days: the total of the shop's orders list narrowed to `source=ai`
  const aiOrders = useAdminList<BoShopsOrderRowDto>(`/admin/bo/shops/${ws.id}/orders`, { source: 'ai', pageSize: 1 });
  const [release, setRelease] = useState<Pick<BoShopsPageRowDto, 'id' | 'name'> | null>(null);
  const canRelease = can('admin.workspaces.write');

  const agent = useBoRelationFilter(list, { key: 'agentId', label: t('bo.shops.filter.agent'), entity: 'agent', workspaceId: ws.id });
  const g = { page: t('bo.shops.ai.col.page'), agent: t('bo.shops.filter.agent') };
  const quick: AdminFilter[] = [
    { kind: 'multi', key: 'platform', group: g.page, label: t('bo.shops.filter.network'), options: ChannelPlatformValues.map((v) => ({ value: v, label: t(`enum.Channel.platform.${v}`) })) },
    { kind: 'multi', key: 'status', group: g.page, label: t('bo.shops.col.state'), options: ChannelStatusValues.map((v) => ({ value: v, label: t(`enum.Channel.status.${v}`) })) },
    { ...agent, group: g.agent },
    { kind: 'toggle', key: 'noAgent', group: g.agent, label: t('bo.shops.ai.filter.noAgent'), hint: t('bo.shops.ai.filter.noAgent.hint') },
  ];

  const rows = channels.data?.rows ?? null;
  const agentRows = agents.data?.rows ?? null;
  const count = (n: number) => <span className="whitespace-nowrap tabular-nums">{f.num(n)}</span>;
  const columns: Column<BoShopsPageRowDto>[] = [
    {
      key: 'name',
      header: t('bo.shops.ai.col.page'),
      sortKey: 'name',
      hideable: false,
      className: 'max-w-[280px]',
      cell: (c) => (
        <span className="flex min-w-0 items-center gap-2.5" title={c.name}>
          <BoThumb src={c.avatarUrl} name={c.name} />
          <span className="block min-w-0">
            <span className="block truncate text-[14px] font-medium">{c.name}</span>
            <Ltr className="block truncate ts-label-micro text-text-muted">{c.externalId}</Ltr>
          </span>
        </span>
      ),
    },
    {
      key: 'platform',
      header: t('bo.shops.filter.network'),
      sortKey: 'platform',
      cell: (c) => (
        <StatusPill enumKey="Channel.platform" value={network(c.platform)}>
          {t(`enum.Channel.platform.${network(c.platform)}`)}
        </StatusPill>
      ),
    },
    {
      key: 'agent',
      header: t('bo.shops.filter.agent'),
      sortKey: 'agent',
      className: 'max-w-[200px]',
      // the agent that answers on the page; « en pause » when it is not answering
      cell: (c) =>
        c.agent ? (
          <span className="block min-w-0" title={c.agent.name}>
            <span className="block truncate">{c.agent.name}</span>
            {c.agent.status !== 'active' && t.has(`enum.Agent.status.${c.agent.status}`) ? <span className="block ts-label-micro text-text-muted">{t(`enum.Agent.status.${c.agent.status}`)}</span> : null}
          </span>
        ) : (
          <span className="text-text-muted">{t('bo.shops.ai.noAgent')}</span>
        ),
    },
    {
      key: 'status',
      header: t('bo.shops.col.state'),
      sortKey: 'status',
      cell: (c) => (
        <span className="inline-flex flex-col gap-0.5">
          <StatusPill enumKey="Channel.status" value={c.status}>
            {t(`enum.Channel.status.${c.status}`)}
          </StatusPill>
          {c.pausedReason && t.has(`bo.shops.ai.paused.${c.pausedReason}`) ? <span className="ts-label-micro text-text-muted">{t(`bo.shops.ai.paused.${c.pausedReason}`)}</span> : null}
        </span>
      ),
    },
    { key: 'replies', header: t('bo.shops.ai.col.replies'), sortKey: 'replies', align: 'end', cell: (c) => count(c.replies) },
    { key: 'orders', header: t('bo.shops.ai.col.orders'), sortKey: 'orders', align: 'end', hideBelow: 'lg', cell: (c) => count(c.orders) },
    { key: 'ratePct', header: t('bo.shops.ai.col.rate'), sortKey: 'ratePct', align: 'end', hideBelow: 'lg', cell: (c) => <span className="whitespace-nowrap tabular-nums">{pctText(c.ratePct)}</span> },
    {
      key: 'reported',
      header: t('bo.shops.ai.col.reported'),
      sortKey: 'reported',
      align: 'end',
      cell: (c) => <span className={`whitespace-nowrap tabular-nums ${c.reported ? 'font-medium text-accent-alert' : 'text-text-muted'}`}>{f.num(c.reported)}</span>,
    },
    { key: 'connectedAt', header: t('bo.shops.ai.col.connected'), sortKey: 'connectedAt', hideBelow: 'xl', cell: (c) => <ShortDate iso={c.connectedAt} /> },
    { key: 'lastMessageAt', header: t('bo.shops.ai.col.lastMessage'), sortKey: 'lastMessageAt', hideBelow: 'xl', cell: (c) => <span className="whitespace-nowrap text-text-secondary">{c.lastMessageAt ? f.ago(c.lastMessageAt) : '—'}</span> },
  ];
  const menu = (c: BoShopsPageRowDto) => (
    <ActionsMenu
      label={t('action.actions')}
      heading={`${c.name} · ${t(`enum.Channel.status.${c.status}`)}`}
      actions={[
        // « Voir »: the record of the page in « Réseaux sociaux »
        { key: 'open', label: t('bo.shops.ai.open'), onSelect: () => router.push(`/backoffice/social?sheet=${c.id}`) },
        ...(canRelease
          ? [
              {
                key: 'release',
                label: t('bo.shops.ai.release'),
                destructive: true,
                onSelect: c.status === 'disconnected' ? undefined : () => setRelease(c),
                disabledReason: c.status === 'disconnected' ? t('bo.shops.ai.releaseDone') : undefined,
              },
            ]
          : []),
      ]}
    />
  );

  return (
    <div className="flex flex-col gap-4" data-testid="bo-shop-tab-ai">
      <Tiles
        testId="bo-shop-ai-tiles"
        tiles={[
          { key: 'agents', label: t('admin.ws.row.agents'), value: agentRows ? f.num(agentRows.length) : '—', sub: agentRows ? t('bo.shops.ai.agentsActive', { count: agentRows.filter((a) => a.status === 'active').length }) : undefined },
          {
            key: 'pages',
            label: t('bo.shops.ai.tile.pages'),
            value: rows ? f.num(rows.filter((c) => c.status !== 'disconnected').length) : '—',
            sub: rows && rows.some((c) => c.status === 'needs_reconnect') ? t('bo.shops.ai.reconnect', { count: rows.filter((c) => c.status === 'needs_reconnect').length }) : undefined,
            tone: rows && rows.some((c) => c.status === 'needs_reconnect') ? 'danger' : undefined,
          },
          { key: 'conversations', label: t('bo.shops.tile.conversations30'), value: f.num(ws.kpis30d.conversations) },
          { key: 'aiOrders', label: t('bo.shops.ai.tile.aiOrders'), value: aiOrders.data ? f.num(aiOrders.data.total) : '—', sub: t('bo.shops.ai.tile.aiOrdersSub') },
          { key: 'credits', label: t('bo.shops.billing.tile.credits'), value: `${ws.kpis30d.creditsUsedPct} %`, sub: t('admin.ws.kpi.credits'), tone: ws.credits.exhausted ? 'danger' : undefined },
        ]}
      />
      <AdminFilterBar list={list} search={t('bo.shops.ai.search')} quick={quick} count={query.data ? t('bo.shops.ai.count', { count: query.data.total }) : undefined} />
      <AdminListBody
        testId="bo-shop-pages-list"
        filters={quick}
        query={query}
        list={list}
        columns={columns}
        rowKey={(c) => c.id}
        label={t('admin.ws.col.pages')}
        entity={t('bo.shops.ai.entity')}
        empty={{ title: t('admin.ws.empty.channels') }}
        rowActions={menu}
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel title={t('bo.shops.ai.agents')} testId="bo-shop-ai-agents">
          {agents.isPending ? (
            <ListSkeleton rows={2} columns={3} label={t('common.loading')} />
          ) : agents.isError ? (
            <AdminQueryError error={agents.error} onRetry={() => void agents.refetch()} />
          ) : !agents.data.rows.length ? (
            <p className="ts-label-meta text-text-muted">{t('admin.ws.empty.agents')}</p>
          ) : (
            <dl className="flex flex-col gap-3">
              {agents.data.rows.map((a) => (
                <Line
                  key={a.id}
                  label={a.name}
                  action={
                    <StatusPill enumKey="Agent.status" value={a.status}>
                      {t(`enum.Agent.status.${a.status}`)}
                    </StatusPill>
                  }
                >
                  {[a.presetKey ? t('bo.shops.ai.preset', { key: a.presetKey, version: a.presetVersion ?? '—' }) : t('bo.shops.ai.noPreset'), t('bo.shops.ai.updated', { date: f.short(a.updatedAt) })].join(' · ')}
                </Line>
              ))}
            </dl>
          )}
        </Panel>
        <Panel title={t('bo.shops.ai.couriers')} note={t('bo.shops.ai.couriersNote')} testId="bo-shop-ai-couriers">
          {ws.integrations.couriers.length ? (
            <dl className="flex flex-col gap-3">
              {ws.integrations.couriers.map((c, i) => (
                <Line key={`${c.provider}-${i}`} label={courierLabel(t, c.provider)}>
                  <span className={c.ok ? 'text-accent-money' : 'text-accent-alert'}>{c.ok ? t('bo.shops.ai.courierOk') : t('bo.shops.ai.courierKo')}</span>
                </Line>
              ))}
            </dl>
          ) : (
            <p className="ts-label-meta text-text-muted">{t('bo.shops.ai.noCourier')}</p>
          )}
        </Panel>
      </div>
      <ReleaseDialog channel={release} workspaceName={ws.name} open={!!release} onClose={() => setRelease(null)} />
    </div>
  );
}
