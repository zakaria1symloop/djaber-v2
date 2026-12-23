'use client';
// Small pieces shared by the tabs of « IA »: the name cell (a shop, an agent or a page shows its picture and links to the
// record of the shop), the filters every figure tab has (period, « Grouper par ») and its filters by relation (the shop,
// its plan, the agent, the agent template, the page, its network, the model, its provider — pickers that list records),
// a list read as a whole array shown through the list kit, the chart of a series per day and the line that names the days
// a table was computed on.
import { ChannelPlatformValues, type BoAiDayPoint, type BoAiRangeDto } from '@djaber/shared';
import { BarChart, ChartPanel, FilterChips, FilterDateRange, type ChartTone } from '@djaber/ui';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { adminKey, type AdminList } from '@/features/admin/api';
import type { AdminFilter } from '@/features/admin/list-kit';
import { useFormats } from '@/features/admin/ui';
import { Link } from '@/i18n/navigation';
import { api } from '@/lib/api';
import { useT, type TFunction } from '@/lib/i18n';
import { filterList, filterText } from '@/lib/list-state';
import type { ListController } from '@/lib/use-list-state';
import { BoIdentity } from '../kit';
import { useBoRelationFilter } from '../relation-filter';
import { dayTick, groupSort } from './logic';

type Custom = Extract<AdminFilter, { kind: 'custom' }>;

/** The record of a shop in the back office (Boutiques › the shop). */
export const shopHref = (workspaceId: string) => `/backoffice/shops/${workspaceId}`;

/** A name over a small grey line; `href` makes the name a link (a shop opens its record). */
export function NameCell({ label, sub, href }: { label: ReactNode; sub?: ReactNode; href?: string | null }) {
  return (
    <span className="flex min-w-0 flex-col">
      {href ? (
        <Link href={href} className="truncate font-medium hover:underline" onClick={(e) => e.stopPropagation()}>
          {label}
        </Link>
      ) : (
        <span className="truncate font-medium">{label}</span>
      )}
      {sub ? <span className="truncate ts-label-meta text-text-muted">{sub}</span> : null}
    </span>
  );
}

/**
 * The sections of « Tous les filtres » on the tabs of « IA », each named after the record its filters belong to: the
 * period and the grouping of the table, the shop (and its plan), the AI agent (and its template), the page (and its
 * network), the model (its provider, the use of the call), what the agents learn, the agent template, the versions of a
 * text or of a pricing grid.
 */
export const aiFilterGroups = (t: TFunction) => ({
  period: t('bo.ai.filterGroup.period'),
  view: t('bo.ai.filterGroup.view'),
  shop: t('bo.ai.filterGroup.shop'),
  agent: t('bo.ai.filterGroup.agent'),
  page: t('bo.ai.filterGroup.page'),
  model: t('bo.ai.filterGroup.model'),
  learning: t('bo.ai.filterGroup.learning'),
  preset: t('bo.ai.filterGroup.preset'),
  version: t('bo.ai.filterGroup.version'),
});

/**
 * The filters by relation of a figure tab (docs/specs/15-back-office-v3.md §3): each one lists RECORDS searched on the
 * server and keeps their ids in the address — the shop (`workspaceId`), the plan it is on (`planId`), the AI agent
 * (`agentId`) and the page (`channelId`), both narrowed to the chosen shop, the agent template (`presetId`), the model
 * (`modelId`) and its provider (`providerId`). A tab puts the ones its route takes on its row or in its panel. A hook:
 * every picker is declared at each render, in the same order.
 */
export function useAiRelations(list: ListController) {
  const t = useT();
  const shopId = filterText(list.state, 'workspaceId') || null;
  const g = aiFilterGroups(t);
  const shop = useBoRelationFilter(list, { key: 'workspaceId', label: t('bo.ai.filter.shop'), entity: 'workspace' });
  const plan = useBoRelationFilter(list, { key: 'planId', label: t('bo.ai.filter.plan'), entity: 'plan', multi: true });
  const agent = useBoRelationFilter(list, { key: 'agentId', label: t('bo.ai.filter.agent'), entity: 'agent', multi: true, workspaceId: shopId });
  const preset = useBoRelationFilter(list, { key: 'presetId', label: t('bo.ai.filter.preset'), entity: 'preset', multi: true });
  const page = useBoRelationFilter(list, { key: 'channelId', label: t('bo.ai.filter.page'), entity: 'channel', multi: true, workspaceId: shopId });
  const model = useBoRelationFilter(list, { key: 'modelId', label: t('bo.ai.filter.model'), entity: 'aiModel', multi: true });
  const provider = useBoRelationFilter(list, { key: 'providerId', label: t('bo.ai.filter.provider'), entity: 'aiProvider', multi: true });
  const network: AdminFilter = { kind: 'multi', key: 'platform', label: t('bo.ai.filter.network'), options: ChannelPlatformValues.map((v) => ({ value: v, label: t(`bo.ai.network.${v}`) })) };
  return {
    shop: { ...shop, group: g.shop },
    plan: { ...plan, group: g.shop },
    agent: { ...agent, group: g.agent },
    preset: { ...preset, group: g.agent },
    page: { ...page, group: g.page },
    network: { ...network, group: g.page },
    model: { ...model, group: g.model },
    provider: { ...provider, group: g.model },
  } satisfies Record<string, AdminFilter>;
}

export const BO_AI_PERIODS = ['7d', '30d', '90d'] as const;
/**
 * « Période » — the last 7 / 30 / 90 days (30 when nothing is chosen) or two days of the calendar. Choosing one clears the
 * other: the API reads the range first. Days are those of Africa/Algiers.
 */
export function periodFilter(t: TFunction, list: ListController, short: (iso: string) => string): Custom {
  const s = list.state;
  const from = filterText(s, 'from');
  const to = filterText(s, 'to');
  const ranged = !!(from && to);
  const period = (BO_AI_PERIODS as readonly string[]).includes(filterText(s, 'period')) ? filterText(s, 'period') : '30d';
  const chosen = ranged || !!from || !!to || filterText(s, 'period') !== '';
  return {
    kind: 'custom',
    key: 'period',
    label: t('bo.ai.filter.period'),
    active: chosen ? 1 : 0,
    chip: ranged ? t('bo.ai.filter.range', { from: short(from), to: short(to) }) : t(`bo.ai.period.${period}`),
    clear: () => list.setFilters({ period: null, from: null, to: null }),
    render: () => (
      <FilterDateRange
        from={from}
        to={to}
        onChange={(r) => list.setFilters({ from: r.from || null, to: r.to || null, ...(r.from && r.to ? { period: null } : {}) })}
        presets={BO_AI_PERIODS.map((p) => ({ value: p, label: t(`bo.ai.period.${p}`) }))}
        activePreset={ranged ? null : period}
        onPreset={(p) => list.setFilters({ period: p === '30d' ? null : p, from: null, to: null })}
        labels={{ from: t('common.from'), to: t('common.to'), presets: t('bo.ai.filter.period'), invalid: t('bo.ai.filter.rangeInvalid') }}
      />
    ),
  };
}

/**
 * « Grouper par » — changes the lines of the one table of the tab (never a second table). The sort follows: days from the
 * newest, anything else from the biggest figure. `words` = key prefix of the options (`bo.ai.group.<value>`).
 */
export function groupFilter(t: TFunction, list: ListController, o: { values: readonly string[]; fallback: string; biggest: string }): Custom {
  const raw = filterText(list.state, 'groupBy');
  const current = o.values.includes(raw) ? raw : o.fallback;
  const set = (v: string | null) => list.set({ filters: { groupBy: !v || v === o.fallback ? null : v }, sort: groupSort(v ?? o.fallback, o.biggest) });
  return {
    kind: 'custom',
    key: 'groupBy',
    label: t('bo.ai.filter.groupBy'),
    active: current !== o.fallback ? 1 : 0,
    chip: t(`bo.ai.group.${current}`),
    clear: () => set(null),
    render: () => <FilterChips label={t('bo.ai.filter.groupBy')} options={o.values.map((v) => ({ value: v, label: t(`bo.ai.group.${v}`) }))} value={[current]} onChange={(v) => set(v.find((x) => x !== current) ?? current)} />,
  };
}
/** The grouping the tab shows (the URL value when it is one of the tab's, else its default). */
export const groupOf = <G extends string>(list: ListController, values: readonly G[], fallback: G): G => {
  const raw = filterText(list.state, 'groupBy');
  return (values as readonly string[]).includes(raw) ? (raw as G) : fallback;
};

/** True when the list state carries one of the filters of `names` (a figure tab: is the table narrowed to some shops?). */
export const hasAny = (list: ListController, names: readonly string[]) => names.some((k) => filterText(list.state, k) !== '' || filterList(list.state, k).length > 0);

/**
 * A route that returns every row, shown through the list kit: the same query (and cache) as `useAdminGet(path)`, the rows
 * narrowed by `pick` (search, filters, sort, page of the URL — `localList`).
 */
export function useLocalList<T>(path: string, pick: (all: T[]) => { rows: T[]; total: number }): UseQueryResult<AdminList<T, unknown>> {
  return useQuery({ queryKey: adminKey(path, {}), queryFn: () => api<T[]>(path), select: (all): AdminList<T, unknown> => ({ ...pick(all ?? []), meta: {} }) });
}

/** « Du 24 nov. au 23 déc. · 30 jours » — the days the figures were computed on (Africa/Algiers). */
export function RangeLine({ range }: { range: BoAiRangeDto | undefined }) {
  const t = useT();
  const f = useFormats();
  if (!range) return null;
  return (
    <span className="ts-label-micro text-text-muted" data-testid="bo-ai-range">
      {t('bo.ai.range', { from: f.short(range.from), to: f.short(range.to), days: range.days })}
    </span>
  );
}

/** One series per day as bars (the one chart of a figure tab). */
export function DayChart({ title, points, tone, format, end, footer, testId }: { title: string; points: readonly BoAiDayPoint[] | undefined; tone: ChartTone; format: (n: number) => string; end?: ReactNode; footer?: ReactNode; testId?: string }) {
  const t = useT();
  const rows = points ?? [];
  const any = rows.some((p) => p.value > 0);
  return (
    <ChartPanel title={title} end={end} footer={footer} data-testid={testId}>
      <BarChart
        label={title}
        buckets={any ? rows.map((p) => ({ key: p.day, label: dayTick(p.day), values: [p.value] })) : []}
        series={[{ key: 'value', label: title, tone }]}
        format={format}
        axis
        height={168}
        empty={points ? t('bo.ai.chart.empty') : t('common.loading')}
      />
    </ChartPanel>
  );
}

/** A line of a grouped table as the API keys it; `imageUrl` = the logo of its shop or the picture of its page. */
export type GroupRow = { key: string; label: string | null; sub: string | null; workspaceId?: string | null; imageUrl?: string | null };
/** The groupings whose line is a record with a picture: the shop, the agent of a shop, the page of a shop. */
const PICTURED = ['shop', 'agent', 'page'];

/**
 * First cell of a grouped table: a day, a use, a model, a provider, a plan — or a shop, an agent, a page, shown with the
 * picture before the name (Figma BO-09c / BO-09f / BO-09h; the initials when none is stored) and linked to the record of
 * the shop.
 */
export function GroupCell({ groupBy, row }: { groupBy: string; row: GroupRow }) {
  const t = useT();
  const f = useFormats();
  if (groupBy === 'day') return <span className="whitespace-nowrap font-medium">{f.date(row.key)}</span>;
  if (groupBy === 'use') return <span className="font-medium">{aiUseLabel(t, row.key)}</span>;
  const label = row.label ?? t('bo.ai.unnamed');
  if (!PICTURED.includes(groupBy)) return <NameCell label={label} sub={row.sub} />;
  const shopId = groupBy === 'shop' ? row.key : row.workspaceId;
  const identity = <BoIdentity name={label} sub={row.sub} src={row.imageUrl} title={row.sub ? `${label} · ${row.sub}` : label} />;
  return shopId ? (
    <Link href={shopHref(shopId)} className="block min-w-0 max-w-[280px] rounded-[8px] hover:opacity-80" onClick={(e) => e.stopPropagation()} data-testid="bo-ai-line-shop">
      {identity}
    </Link>
  ) : (
    <span className="block min-w-0 max-w-[280px]">{identity}</span>
  );
}
/** What a call was for (`AiRun.kind`) in words; an unknown code is shown as it is. */
export const aiUseLabel = (t: TFunction, kind: string): string => (t.has(`bo.ai.use.${kind}`) ? t(`bo.ai.use.${kind}`) : kind);
/** Heading of the row menu of a grouped line. */
export const groupHeading = (t: TFunction, groupBy: string, row: GroupRow, date: (iso: string) => string): string => (groupBy === 'day' ? date(row.key) : groupBy === 'use' ? aiUseLabel(t, row.key) : (row.label ?? t('bo.ai.unnamed')));

/** Narrows the table to one line and regroups it (« Voir par modèle », « Voir par boutique »…): filters, grouping and sort in one URL write. */
export const drill = (list: ListController, filters: Record<string, string | string[] | null>, groupBy: string, o: { fallback: string; biggest: string }) =>
  list.set({ filters: { ...filters, groupBy: groupBy === o.fallback ? null : groupBy }, sort: groupSort(groupBy, o.biggest) });
