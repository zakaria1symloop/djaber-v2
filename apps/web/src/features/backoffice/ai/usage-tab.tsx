'use client';
// BO-09c — « Consommation » (Figma `1140:25857`, docs/specs/15-back-office-v3.md §5.6): what the platform's shops consume —
// calls to the AI, tokens read and written, credits charged — over a period, on ONE chart (per day) and ONE table whose
// lines « Grouper par » changes: day · model · use · shop · plan · agent · page. Filters by relation, as pickers that list
// records: on the row the shop, its agent, its page, its plan, the model (Figma order), then the grouping and the period;
// in « Tous les filtres » also the agent template, the network of the page, the provider, the use of the call. A line of
// a shop, an agent or a page shows its picture, its answers, the orders the AI created and its reported answers
// (`GET /admin/bo/ai/usage`; days of Africa/Algiers). Read-only.
import { AiRunKindValues, BoAiUsageGroupValues, type BoAiUsageMeta, type BoAiUsageRowDto } from '@djaber/shared';
import { ActionsMenu, LegendChip, OpsKpiStrip, OpsKpiTile, type Column } from '@djaber/ui';
import { useState } from 'react';
import { useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { Num, useFormats } from '@/features/admin/ui';
import { useRouter } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { rangedQuery } from './logic';
import { aiFilterGroups, aiUseLabel, DayChart, drill, GroupCell, groupFilter, groupHeading, groupOf, periodFilter, RangeLine, shopHref, useAiRelations } from './parts';
import { BO_AI_USAGE_LIST } from './specs';

const GROUP = { fallback: 'day', biggest: '-credits' } as const;
const MEASURES = ['tokens', 'credits', 'runs'] as const;
type Row = BoAiUsageRowDto;

export function UsageTab() {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const list = useListState(BO_AI_USAGE_LIST);
  const groupBy = groupOf(list, BoAiUsageGroupValues, 'day');
  const usage = useAdminList<Row, BoAiUsageMeta>('/admin/bo/ai/usage', rangedQuery(list.apiQuery()));
  const rel = useAiRelations(list);
  const [measure, setMeasure] = useState<(typeof MEASURES)[number]>('tokens');
  const meta = usage.data?.meta;
  const totals = meta?.totals;

  const g = aiFilterGroups(t);
  const period: AdminFilter = { ...periodFilter(t, list, f.short), group: g.period };
  const group: AdminFilter = { ...groupFilter(t, list, { values: BoAiUsageGroupValues, ...GROUP }), group: g.view };
  const use: AdminFilter = { kind: 'multi', key: 'use', label: t('bo.ai.filter.use'), group: g.model, options: AiRunKindValues.map((k) => ({ value: k, label: aiUseLabel(t, k) })) };
  // the row of the frame (Boutique · Agent · Page · Plan · Modèle), then what shapes the table; the rest in the panel
  const quick: AdminFilter[] = [rel.shop, rel.agent, rel.page, rel.plan, rel.model, group, period];
  const panel: AdminFilter[] = [rel.preset, rel.network, rel.provider, use];

  const columns: Column<Row>[] = [
    { key: 'group', header: t(`bo.ai.group.col.${groupBy}`), sortKey: 'label', hideable: false, cell: (r) => <GroupCell groupBy={groupBy} row={r} /> },
    { key: 'runs', header: t('bo.ai.col.runs'), sortKey: 'runs', align: 'end', cell: (r) => <Num value={r.runs} /> },
    { key: 'replies', header: t('bo.ai.kpi.replies'), sortKey: 'replies', align: 'end', cell: (r) => <Num value={r.replies} /> },
    // the orders the AI created belong to a shop, an agent or a page: no figure on a line of another kind
    { key: 'orders', header: t('bo.ai.col.orders'), align: 'end', cell: (r) => (r.orders === null ? <span className="text-text-muted">—</span> : <Num value={r.orders} />) },
    { key: 'in', header: t('bo.ai.col.inputTokens'), sortKey: 'inputTokens', align: 'end', hideBelow: '2xl', cell: (r) => <Num value={r.inputTokens} /> },
    { key: 'out', header: t('bo.ai.col.outputTokens'), sortKey: 'outputTokens', align: 'end', hideBelow: '2xl', cell: (r) => <Num value={r.outputTokens} /> },
    { key: 'tokens', header: t('bo.ai.col.tokens'), sortKey: 'tokens', align: 'end', hideBelow: 'lg', cell: (r) => <Num value={r.tokens} /> },
    { key: 'credits', header: t('bo.ai.col.credits'), sortKey: 'credits', align: 'end', cell: (r) => <Num value={r.credits} /> },
    { key: 'flagged', header: t('bo.ai.quality.col.flagged'), align: 'end', cell: (r) => <Num value={r.flagged} className={`tabular-nums${r.flagged > 0 ? ' text-accent-starred' : ''}`} /> },
  ];
  const menu = (r: Row) => {
    const to = (filters: Record<string, string | string[] | null>, g: string) => () => drill(list, filters, g, GROUP);
    const actions =
      groupBy === 'shop'
        ? [
            { key: 'shop', label: t('bo.ai.action.openShop'), onSelect: () => router.push(shopHref(r.key)) },
            { key: 'byAgent', label: t('bo.ai.action.byAgent'), onSelect: to({ workspaceId: r.key }, 'agent') },
            { key: 'byPage', label: t('bo.ai.action.byPage'), onSelect: to({ workspaceId: r.key }, 'page') },
            { key: 'byModel', label: t('bo.ai.action.byModel'), onSelect: to({ workspaceId: r.key }, 'model') },
            { key: 'byDay', label: t('bo.ai.action.byDay'), onSelect: to({ workspaceId: r.key }, 'day') },
          ]
        : groupBy === 'agent' || groupBy === 'page'
          ? [
              ...(r.workspaceId ? [{ key: 'shop', label: t('bo.ai.action.openShop'), onSelect: () => router.push(shopHref(r.workspaceId!)) }] : []),
              groupBy === 'agent' ? { key: 'byPage', label: t('bo.ai.action.byPage'), onSelect: to({ agentId: [r.key] }, 'page') } : { key: 'byAgent', label: t('bo.ai.action.byAgent'), onSelect: to({ channelId: [r.key] }, 'agent') },
              { key: 'byModel', label: t('bo.ai.action.byModel'), onSelect: to(groupBy === 'agent' ? { agentId: [r.key] } : { channelId: [r.key] }, 'model') },
              { key: 'byDay', label: t('bo.ai.action.byDay'), onSelect: to(groupBy === 'agent' ? { agentId: [r.key] } : { channelId: [r.key] }, 'day') },
            ]
          : groupBy === 'model'
          ? [{ key: 'byShop', label: t('bo.ai.action.byShop'), onSelect: to({ modelId: [r.key] }, 'shop') }, { key: 'byUse', label: t('bo.ai.action.byUse'), onSelect: to({ modelId: [r.key] }, 'use') }]
          : groupBy === 'use'
            ? [{ key: 'byModel', label: t('bo.ai.action.byModel'), onSelect: to({ use: [r.key] }, 'model') }, { key: 'byShop', label: t('bo.ai.action.byShop'), onSelect: to({ use: [r.key] }, 'shop') }]
            : groupBy === 'plan'
              ? // the filter of a plan takes its id; the line of a plan is keyed by its slug
                [{ key: 'byShop', label: t('bo.ai.action.byShop'), onSelect: to({ planId: r.planId ? [r.planId] : null }, 'shop'), disabledReason: r.planId ? undefined : t('bo.ai.action.noPlan') }]
              : [{ key: 'byModel', label: t('bo.ai.action.byModel'), onSelect: to({ from: r.key, to: r.key, period: null }, 'model') }, { key: 'byShop', label: t('bo.ai.action.byShop'), onSelect: to({ from: r.key, to: r.key, period: null }, 'shop') }];
    return <ActionsMenu label={t('action.actions')} heading={groupHeading(t, groupBy, r, f.date)} actions={actions} />;
  };

  return (
    <div className="flex flex-col gap-3" data-testid="bo-ai-tab-usage">
      <OpsKpiStrip label={t('bo.ai.usage.kpis')}>
        <OpsKpiTile value={totals ? f.num(totals.runs) : '—'} unit={t('bo.ai.kpi.runs')} />
        <OpsKpiTile value={totals ? f.num(totals.inputTokens) : '—'} unit={t('bo.ai.kpi.inputTokens')} />
        <OpsKpiTile value={totals ? f.num(totals.outputTokens) : '—'} unit={t('bo.ai.kpi.outputTokens')} />
        <OpsKpiTile value={totals ? f.num(totals.credits) : '—'} unit={t('bo.ai.kpi.credits')} />
        <OpsKpiTile value={totals ? f.num(totals.shops) : '—'} unit={t('bo.ai.kpi.shops')} />
      </OpsKpiStrip>
      <DayChart
        testId="bo-ai-usage-chart"
        title={t(`bo.ai.usage.chart.${measure}`)}
        points={meta?.series.map((p) => ({ day: p.day, value: p[measure] }))}
        tone={measure === 'credits' ? 'money' : measure === 'runs' ? 'orders' : 'inbound'}
        format={(n) => f.num(n)}
        end={
          <span className="flex flex-wrap gap-1.5">
            {MEASURES.map((m) => (
              <LegendChip key={m} tone={m === 'credits' ? 'money' : m === 'runs' ? 'orders' : 'inbound'} pressed={measure === m} onToggle={() => setMeasure(m)}>
                {t(`bo.ai.usage.measure.${m}`)}
              </LegendChip>
            ))}
          </span>
        }
      />
      <AdminFilterBar list={list} search={t('bo.ai.search.usage')} quick={quick} panel={panel} end={<RangeLine range={meta?.range} />} count={usage.data ? t('admin.common.count', { count: usage.data.total }) : undefined} />
      <AdminListBody
        testId="bo-ai-usage-list"
        filters={[...quick, ...panel]}
        query={usage}
        list={list}
        columns={columns}
        rowKey={(r) => r.key}
        label={t('bo.ai.tab.usage')}
        entity={t('bo.ai.entity.line')}
        empty={{ title: t('bo.ai.usage.empty.title'), description: t('bo.ai.usage.empty.description') }}
        rowActions={menu}
      />
    </div>
  );
}
