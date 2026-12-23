'use client';
// BO-09d — « Coûts » (Figma `1163:45318`, docs/specs/15-back-office-v3.md §5.6): what the AI costs Djaber (tokens × the
// provider price of the model, in DZD at the exchange rate in force) against what the shops paid in credits, and the
// margin — ONE chart (cost per day) and ONE table whose lines « Grouper par » changes: model · use · provider · shop ·
// plan · day. Filters: on the row the grouping, the use of the call and the plan (Figma order), then the period; in « Tous
// les filtres », by relation (pickers that list records): the shop, its agent, the agent template, the page and its
// network, the model and its provider (`GET /admin/bo/ai/costs`; days of Africa/Algiers, integer DZD). Read-only.
import { AiRunKindValues, BoAiCostGroupValues, type BoAiCostMeta, type BoAiCostRowDto } from '@djaber/shared';
import { ActionsMenu, FrameNote, OpsKpiStrip, OpsKpiTile, type Column } from '@djaber/ui';
import { useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { Money, Num, useFormats } from '@/features/admin/ui';
import { useRouter } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { compactAmount } from '@/lib/money';
import { useListState } from '@/lib/use-list-state';
import { centimesToDa, rangedQuery } from './logic';
import { aiFilterGroups, aiUseLabel, DayChart, drill, GroupCell, groupFilter, groupHeading, groupOf, hasAny, periodFilter, RangeLine, shopHref, useAiRelations } from './parts';
import { BO_AI_COSTS_LIST } from './specs';

const GROUP = { fallback: 'model', biggest: '-cost' } as const;
type Row = BoAiCostRowDto;

export function CostsTab() {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const list = useListState(BO_AI_COSTS_LIST);
  const groupBy = groupOf(list, BoAiCostGroupValues, 'model');
  const costs = useAdminList<Row, BoAiCostMeta>('/admin/bo/ai/costs', rangedQuery(list.apiQuery()));
  const rel = useAiRelations(list);
  const meta = costs.data?.meta;
  const totals = meta?.totals;

  const g = aiFilterGroups(t);
  const period: AdminFilter = { ...periodFilter(t, list, f.short), group: g.period };
  const group: AdminFilter = { ...groupFilter(t, list, { values: BoAiCostGroupValues, ...GROUP }), group: g.view };
  const use: AdminFilter = { kind: 'multi', key: 'use', label: t('bo.ai.filter.use'), group: g.model, options: AiRunKindValues.map((k) => ({ value: k, label: aiUseLabel(t, k) })) };
  // the row of the frame (Grouper par · Usage · Plan), then the period; every other relation in the panel
  const quick: AdminFilter[] = [group, use, rel.plan, period];
  const panel: AdminFilter[] = [rel.shop, rel.agent, rel.preset, rel.page, rel.network, rel.model, rel.provider];
  /** « 0,45 DA » — the cost of one call is far under a dinar */
  const da = (n: number) => <span dir="ltr">{`${compactAmount(n, f.locale)} DA`}</span>;
  const small = (centimes: number | null) => {
    const da = centimesToDa(centimes);
    return da === null ? '—' : `${f.dec(da, 2)} DA`;
  };
  const pct = (n: number | null) => (n === null ? '—' : `${f.dec(n, 1)} %`);

  const columns: Column<Row>[] = [
    { key: 'group', header: t(`bo.ai.group.col.${groupBy}`), sortKey: 'label', hideable: false, cell: (r) => <GroupCell groupBy={groupBy} row={r} /> },
    { key: 'runs', header: t('bo.ai.col.runs'), sortKey: 'runs', align: 'end', cell: (r) => <Num value={r.runs} /> },
    { key: 'tokens', header: t('bo.ai.col.tokensInOut'), sortKey: 'tokens', align: 'end', hideBelow: 'xl', cell: (r) => <span dir="ltr" className="whitespace-nowrap tabular-nums">{`${f.num(r.inputTokens)} / ${f.num(r.outputTokens)}`}</span> },
    { key: 'cost', header: t('bo.ai.col.cost'), sortKey: 'cost', align: 'end', cell: (r) => <Money value={r.cost} /> },
    { key: 'share', header: t('bo.ai.col.share'), align: 'end', hideBelow: 'lg', cell: (r) => <span dir="ltr" className="tabular-nums">{pct(r.sharePct)}</span> },
    { key: 'perRun', header: t('bo.ai.col.perRun'), sortKey: 'perRun', align: 'end', hideBelow: 'lg', cell: (r) => <span dir="ltr" className="whitespace-nowrap tabular-nums">{small(r.perRunCentimes)}</span> },
    { key: 'revenue', header: t('bo.ai.col.revenue'), sortKey: 'revenue', align: 'end', cell: (r) => <Money value={r.revenue} /> },
    {
      key: 'margin',
      header: t('bo.ai.col.margin'),
      sortKey: 'margin',
      align: 'end',
      cell: (r) => (
        <span className="flex flex-col items-end">
          <Money value={r.margin} className={`whitespace-nowrap tabular-nums${r.margin < 0 ? ' text-accent-alert' : ''}`} />
          {r.marginPct !== null ? <span dir="ltr" className="ts-label-meta text-text-muted">{pct(r.marginPct)}</span> : null}
        </span>
      ),
    },
  ];
  const menu = (r: Row) => {
    const to = (filters: Record<string, string | string[] | null>, g: string) => () => drill(list, filters, g, GROUP);
    const actions =
      groupBy === 'shop'
        ? [
            { key: 'shop', label: t('bo.ai.action.openShop'), onSelect: () => router.push(shopHref(r.key)) },
            { key: 'byModel', label: t('bo.ai.action.byModel'), onSelect: to({ workspaceId: r.key }, 'model') },
            { key: 'byDay', label: t('bo.ai.action.byDay'), onSelect: to({ workspaceId: r.key }, 'day') },
          ]
        : groupBy === 'model'
          ? [{ key: 'byShop', label: t('bo.ai.action.byShop'), onSelect: to({ modelId: [r.key] }, 'shop') }, { key: 'byUse', label: t('bo.ai.action.byUse'), onSelect: to({ modelId: [r.key] }, 'use') }]
          : groupBy === 'use'
            ? [{ key: 'byModel', label: t('bo.ai.action.byModel'), onSelect: to({ use: [r.key] }, 'model') }, { key: 'byShop', label: t('bo.ai.action.byShop'), onSelect: to({ use: [r.key] }, 'shop') }]
            : groupBy === 'plan'
              ? // the filter of a plan takes its id; the line of a plan is keyed by its slug
                [{ key: 'byShop', label: t('bo.ai.action.byShop'), onSelect: to({ planId: r.planId ? [r.planId] : null }, 'shop'), disabledReason: r.planId ? undefined : t('bo.ai.action.noPlan') }]
              : groupBy === 'day'
                ? [{ key: 'byModel', label: t('bo.ai.action.byModel'), onSelect: to({ from: r.key, to: r.key, period: null }, 'model') }, { key: 'byShop', label: t('bo.ai.action.byShop'), onSelect: to({ from: r.key, to: r.key, period: null }, 'shop') }]
                : // a provider: its models, its shops
                  [{ key: 'byModel', label: t('bo.ai.action.byModel'), onSelect: to({ providerId: [r.key] }, 'model') }, { key: 'byShop', label: t('bo.ai.action.byShop'), onSelect: to({ providerId: [r.key] }, 'shop') }];
    return <ActionsMenu label={t('action.actions')} heading={groupHeading(t, groupBy, r, f.date)} actions={actions} />;
  };

  const partial = hasAny(list, ['modelId', 'providerId', 'use']);
  return (
    <div className="flex flex-col gap-3" data-testid="bo-ai-tab-costs">
      <OpsKpiStrip label={t('bo.ai.costs.kpis')} className="xl:grid-cols-6">
        {/* a tile = the name of the figure on top, the amount with its currency, a short note beside; the long explanation is the tooltip */}
        <OpsKpiTile context={t('bo.ai.kpi.cost')} value={totals ? da(totals.cost) : '—'} unit={totals ? t('bo.ai.kpi.costUsd', { usd: f.dec(totals.costUsd, 2) }) : undefined} />
        <OpsKpiTile context={t('bo.ai.costs.perReply')} title={t('bo.ai.costs.perReplyHint')} value={totals ? <span dir="ltr">{small(totals.perReplyCentimes)}</span> : '—'} />
        <OpsKpiTile
          context={t('bo.ai.costs.perOrder')}
          title={totals ? (partial ? t('bo.ai.costs.perOrderPartial') : t('bo.ai.costs.aiOrders', { count: f.num(totals.aiOrders) })) : undefined}
          value={totals && totals.perOrder !== null ? <span dir="ltr">{f.money(totals.perOrder)}</span> : '—'}
          unit={totals && partial ? t('bo.ai.costs.perOrderPartial') : undefined}
        />
        <OpsKpiTile context={t('bo.ai.costs.revenue')} title={t('bo.ai.costs.revenueHint')} value={totals ? da(totals.revenue) : '—'} />
        <OpsKpiTile context={t('bo.ai.costs.margin')} title={totals && totals.marginPct !== null ? t('bo.ai.costs.marginPct', { pct: f.dec(totals.marginPct, 1) }) : undefined} value={totals ? da(totals.margin) : '—'} unit={totals && totals.marginPct !== null ? <span dir="ltr">{`${f.dec(totals.marginPct, 1)} %`}</span> : undefined} tone={totals && totals.margin < 0 ? 'danger' : undefined} />
        <OpsKpiTile context={t('bo.ai.costs.uncharged')} title={t('bo.ai.costs.unchargedHint')} value={totals ? da(totals.unchargedCost) : '—'} />
      </OpsKpiStrip>
      <DayChart
        testId="bo-ai-costs-chart"
        title={t('bo.ai.costs.chart')}
        points={meta?.series}
        tone="alert"
        format={(n) => f.money(n)}
        footer={totals ? <span className="ts-label-micro text-text-muted" data-testid="bo-ai-costs-total">{t('bo.ai.costs.totalLabel')} <span dir="ltr" className="[unicode-bidi:isolate]">{`${f.money(totals.cost)} · ${f.dec(totals.costUsd, 2)} USD`}</span></span> : undefined}
      />
      <AdminFilterBar list={list} search={t('bo.ai.search.costs')} quick={quick} panel={panel} end={<RangeLine range={meta?.range} />} count={costs.data ? t('admin.common.count', { count: costs.data.total }) : undefined} />
      <AdminListBody
        testId="bo-ai-costs-list"
        filters={[...quick, ...panel]}
        query={costs}
        list={list}
        columns={columns}
        rowKey={(r) => r.key}
        label={t('bo.ai.tab.costs')}
        entity={t('bo.ai.entity.line')}
        empty={{ title: t('bo.ai.usage.empty.title'), description: t('bo.ai.usage.empty.description') }}
        rowActions={menu}
      />
      {meta ? (
        <FrameNote>
          {meta.rates.pricingVersion === null
            ? t('bo.ai.costs.ratesDefault', { usd: f.dec(meta.rates.usdToDzd, 2), credit: f.dec(meta.rates.creditPriceDzd, 2) })
            : t('bo.ai.costs.rates', { version: meta.rates.pricingVersion, usd: f.dec(meta.rates.usdToDzd, 2), credit: f.dec(meta.rates.creditPriceDzd, 2) })}{' '}
          {t('bo.ai.costs.groupNote')}
        </FrameNote>
      ) : null}
    </div>
  );
}
