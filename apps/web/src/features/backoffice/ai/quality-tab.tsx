'use client';
// BO-09f — « Qualité des réponses » (Figma `1163:47620`, docs/specs/15-back-office-v3.md §5.6): only what the platform
// stores about the answers given to customers — answers reported (by a shop, a customer or Djaber's own filter), answers
// that ended by handing the conversation to a human, answers in error, answers given by the backup model, answers the agent
// marked as not understood, the time the model took, the customers' reactions. ONE chart (reported answers by reason) and
// ONE table per shop · agent · model · page, with the conversations, the orders the AI created and their rate. Filters by
// relation (pickers that list records): on the row the shop, the agent template, the model, the network (Figma order),
// then the grouping and the period; in « Tous les filtres » also the plan, the agent, the page and the provider
// (`GET /admin/bo/ai/quality`). No score is computed and no language is filtered: neither is stored.
import { BoAiQualityGroupValues, type BoAiQualityMeta, type BoAiQualityRowDto } from '@djaber/shared';
import { ActionsMenu, BarChart, ChartPanel, OpsKpiStrip, OpsKpiTile, type Column } from '@djaber/ui';
import { useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { Num, useFormats } from '@/features/admin/ui';
import { useRouter } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { delayParts, rangedQuery, rate } from './logic';
import { aiFilterGroups, drill, GroupCell, groupFilter, groupHeading, groupOf, periodFilter, RangeLine, shopHref, useAiRelations } from './parts';
import { BO_AI_QUALITY_LIST } from './specs';

const GROUP = { fallback: 'shop', biggest: '-replies' } as const;
type Row = BoAiQualityRowDto;

export function QualityTab() {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const list = useListState(BO_AI_QUALITY_LIST);
  const groupBy = groupOf(list, BoAiQualityGroupValues, 'shop');
  const quality = useAdminList<Row, BoAiQualityMeta>('/admin/bo/ai/quality', rangedQuery(list.apiQuery()));
  const rel = useAiRelations(list);
  const meta = quality.data?.meta;
  const totals = meta?.totals;

  const g = aiFilterGroups(t);
  const period: AdminFilter = { ...periodFilter(t, list, f.short), group: g.period };
  const group: AdminFilter = { ...groupFilter(t, list, { values: BoAiQualityGroupValues, ...GROUP }), group: g.view };
  // the row of the frame (Boutique · Agent type · Modèle · Réseau), then what shapes the table; the rest in the panel
  const quick: AdminFilter[] = [rel.shop, rel.preset, rel.model, rel.network, group, period];
  const panel: AdminFilter[] = [rel.plan, rel.agent, rel.page, rel.provider];
  const delay = (ms: number | null | undefined) => {
    const d = delayParts(ms);
    return d ? `${f.dec(d.value, 1)} ${d.unit}` : '—';
  };
  const share = (part: number, whole: number) => {
    const r = rate(part, whole);
    return r === null ? undefined : t('bo.ai.quality.ofReplies', { pct: f.dec(r, 1) });
  };
  /** a count with its part of the answers of the line under it */
  const counted = (n: number, of: number, warn = false) => (
    <span className="flex flex-col items-end">
      <Num value={n} className={`tabular-nums${warn && n > 0 ? ' text-accent-starred' : ''}`} />
      {n > 0 && rate(n, of) !== null ? <span dir="ltr" className="ts-label-meta text-text-muted">{`${f.dec(rate(n, of), 1)} %`}</span> : null}
    </span>
  );

  const columns: Column<Row>[] = [
    { key: 'group', header: t(`bo.ai.group.col.${groupBy}`), sortKey: 'label', hideable: false, cell: (r) => <GroupCell groupBy={groupBy} row={r} /> },
    { key: 'replies', header: t('bo.ai.kpi.replies'), sortKey: 'replies', align: 'end', cell: (r) => <Num value={r.replies} /> },
    { key: 'conversations', header: t('bo.ai.col.conversations'), sortKey: 'conversations', align: 'end', hideBelow: '2xl', cell: (r) => <Num value={r.conversations} /> },
    { key: 'flagged', header: t('bo.ai.quality.col.flagged'), sortKey: 'flagged', align: 'end', cell: (r) => counted(r.flagged, r.replies, true) },
    { key: 'handoffs', header: t('bo.ai.quality.col.handoffs'), sortKey: 'handoffs', align: 'end', cell: (r) => counted(r.handoffs, r.replies) },
    // the orders the AI created belong to a shop, an agent or a page: no figure on a line of a model
    { key: 'orders', header: t('bo.ai.col.orders'), align: 'end', cell: (r) => (r.orders === null ? <span className="text-text-muted">—</span> : <Num value={r.orders} />) },
    { key: 'orderRate', header: t('bo.ai.col.orderRate'), align: 'end', cell: (r) => <span dir="ltr" className="whitespace-nowrap tabular-nums" title={t('bo.ai.col.orderRateHint')}>{r.orderRatePct === null ? '—' : `${f.dec(r.orderRatePct, 1)} %`}</span> },
    { key: 'failed', header: t('bo.ai.quality.col.failed'), sortKey: 'failed', align: 'end', hideBelow: 'lg', cell: (r) => counted(r.failed, r.replies, true) },
    { key: 'fallback', header: t('bo.ai.quality.col.fallback'), sortKey: 'fallback', align: 'end', hideBelow: '2xl', cell: (r) => counted(r.fallback, r.replies) },
    { key: 'unclear', header: t('bo.ai.quality.col.unclear'), sortKey: 'unclear', align: 'end', hideBelow: '2xl', cell: (r) => counted(r.unclear, r.replies) },
    { key: 'latency', header: t('bo.ai.kpi.delay'), sortKey: 'latency', align: 'end', hideBelow: 'xl', cell: (r) => <span dir="ltr" className="whitespace-nowrap tabular-nums">{delay(r.avgLatencyMs)}</span> },
    { key: 'reactions', header: t('bo.ai.quality.col.reactions'), sortKey: 'dislikes', align: 'end', hideBelow: '2xl', cell: (r) => (r.likes || r.dislikes ? <span className="whitespace-nowrap">{t('bo.ai.quality.reactions', { likes: f.num(r.likes), dislikes: f.num(r.dislikes) })}</span> : <span className="text-text-muted">—</span>) },
  ];
  const menu = (r: Row) => {
    const actions =
      groupBy === 'model'
        ? [{ key: 'byShop', label: t('bo.ai.action.byShop'), onSelect: () => drill(list, { modelId: [r.key] }, 'shop', GROUP) }]
        : [
            ...(r.workspaceId ? [{ key: 'shop', label: t('bo.ai.action.openShop'), onSelect: () => router.push(shopHref(r.workspaceId!)) }] : []),
            ...(groupBy === 'shop'
              ? [
                  { key: 'byAgent', label: t('bo.ai.action.byAgent'), onSelect: () => drill(list, { workspaceId: r.key }, 'agent', GROUP) },
                  { key: 'byPage', label: t('bo.ai.action.byPage'), onSelect: () => drill(list, { workspaceId: r.key }, 'page', GROUP) },
                  { key: 'byModel', label: t('bo.ai.action.byModel'), onSelect: () => drill(list, { workspaceId: r.key }, 'model', GROUP) },
                ]
              : groupBy === 'agent'
                ? [{ key: 'byPage', label: t('bo.ai.action.byPage'), onSelect: () => drill(list, { agentId: [r.key] }, 'page', GROUP) }, { key: 'byModel', label: t('bo.ai.action.byModel'), onSelect: () => drill(list, { agentId: [r.key] }, 'model', GROUP) }]
                : [{ key: 'byAgent', label: t('bo.ai.action.byAgent'), onSelect: () => drill(list, { channelId: [r.key] }, 'agent', GROUP) }, { key: 'byModel', label: t('bo.ai.action.byModel'), onSelect: () => drill(list, { channelId: [r.key] }, 'model', GROUP) }]),
          ];
    return actions.length ? <ActionsMenu label={t('action.actions')} heading={groupHeading(t, groupBy, r, f.date)} actions={actions} /> : null;
  };

  const reasons = meta?.flaggedByReason ?? [];
  const reasonLabel = (r: string) => (t.has(`bo.ai.quality.reason.${r}`) ? t(`bo.ai.quality.reason.${r}`) : r);
  const reporters = (meta?.flaggedByReporter ?? []).map((x) => `${t.has(`bo.ai.quality.reporter.${x.reporter}`) ? t(`bo.ai.quality.reporter.${x.reporter}`) : x.reporter} ${f.num(x.count)}`).join(' · ');
  return (
    <div className="flex flex-col gap-3" data-testid="bo-ai-tab-quality">
      <OpsKpiStrip label={t('bo.ai.quality.kpis')} className="xl:grid-cols-6">
        <OpsKpiTile context={totals ? t('bo.ai.quality.conversations', { count: f.num(totals.conversations) }) : undefined} value={totals ? f.num(totals.replies) : '—'} unit={t('bo.ai.kpi.replies')} />
        <OpsKpiTile context={totals ? share(totals.flagged, totals.replies) : undefined} value={totals ? f.num(totals.flagged) : '—'} unit={t('bo.ai.kpi.flagged')} tone={totals && totals.flagged > 0 ? 'warning' : undefined} />
        <OpsKpiTile context={totals ? t('bo.ai.quality.handoffConversations', { count: f.num(totals.handoffConversations) }) : undefined} value={totals ? f.num(totals.handoffs) : '—'} unit={t('bo.ai.quality.kpi.handoffs')} />
        <OpsKpiTile context={totals ? share(totals.failed, totals.replies) : undefined} value={totals ? f.num(totals.failed) : '—'} unit={t('bo.ai.quality.kpi.failed')} tone={totals && totals.failed > 0 ? 'danger' : undefined} />
        <OpsKpiTile context={totals ? share(totals.fallback, totals.replies) : undefined} value={totals ? f.num(totals.fallback) : '—'} unit={t('bo.ai.kpi.fallback')} tone={totals && totals.fallback > 0 ? 'warning' : undefined} />
        <OpsKpiTile context={totals && totals.p95LatencyMs !== null ? t('bo.ai.quality.p95', { value: delay(totals.p95LatencyMs) }) : t('bo.ai.kpi.delayHint')} value={<span dir="ltr">{delay(totals?.avgLatencyMs)}</span>} unit={t('bo.ai.kpi.delay')} />
      </OpsKpiStrip>
      <ChartPanel title={t('bo.ai.quality.chart')} footer={reporters ? <span className="ts-label-micro text-text-muted">{t('bo.ai.quality.reportedBy', { list: reporters })}</span> : undefined} data-testid="bo-ai-quality-chart">
        <BarChart
          label={t('bo.ai.quality.chart')}
          buckets={reasons.map((r) => ({ key: r.reason, label: reasonLabel(r.reason), values: [r.count] }))}
          series={[{ key: 'count', label: t('bo.ai.kpi.flagged'), tone: 'starred' }]}
          format={(n) => f.num(n)}
          height={148}
          startLabel={reasons[0] ? reasonLabel(reasons[0].reason) : undefined}
          endLabel={reasons.length > 1 ? reasonLabel(reasons[reasons.length - 1]!.reason) : undefined}
          empty={meta ? t('bo.ai.quality.chartEmpty') : t('common.loading')}
        />
      </ChartPanel>
      <AdminFilterBar list={list} search={t('bo.ai.search.quality')} quick={quick} panel={panel} end={<RangeLine range={meta?.range} />} count={quality.data ? t('admin.common.count', { count: quality.data.total }) : undefined} />
      <AdminListBody
        testId="bo-ai-quality-list"
        filters={[...quick, ...panel]}
        query={quality}
        list={list}
        columns={columns}
        rowKey={(r) => r.key}
        label={t('bo.ai.tab.quality')}
        entity={t('bo.ai.entity.line')}
        empty={{ title: t('bo.ai.quality.empty.title'), description: t('bo.ai.quality.empty.description') }}
        rowActions={menu}
      />
    </div>
  );
}
