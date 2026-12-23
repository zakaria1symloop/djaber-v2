'use client';
// Small pieces shared by the tabs of « Rapports »: the comparison kept in the URL, the period picker of the header, the
// filters the reports share (period, « Grouper par », and the records a report is linked to: shop, owner, offer, wilaya,
// AI agent, agent template, model, page), the tiles drawn from `meta.kpis`, the one chart drawn from `meta.chart`, the
// line that names the days a table was computed on and the cells of a figure.
import { BoReportsAgentStateValues, BoReportsPeriodValues, type BoReportsChartDto, type BoReportsKpiDto, type BoReportsMeta, type BoReportsRangeDto, type PlanAdminDto } from '@djaber/shared';
import { BarChart, ChartPanel, FilterChips, FilterDateRange, FilterDropdown, LegendChip, Ltr, OpsKpiStrip, OpsKpiTile, type ChartTone } from '@djaber/ui';
import { CalendarDays } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, type ReactNode } from 'react';
import { useAdminGet } from '@/features/admin/api';
import type { AdminFilter } from '@/features/admin/list-kit';
import { courierLabel, useFormats } from '@/features/admin/ui';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import { useT, type TFunction } from '@/lib/i18n';
import { filterList, filterText } from '@/lib/list-state';
import { compactAmount } from '@/lib/money';
import type { ListController } from '@/lib/use-list-state';
import { BoThumb } from '../kit';
import { useBoRelationFilter } from '../relation-filter';
import { BO_REPORTS_DEFAULT_PERIOD, chartBars, dayTick, hourTick, isoWeek, kpiDelta, monthTick, periodOf, signed } from './logic';

type Custom = Extract<AdminFilter, { kind: 'custom' }>;
type Formats = ReturnType<typeof useFormats>;

/** The record of a shop in the back office (Boutiques › the shop). */
export const shopHref = (workspaceId: string) => `/backoffice/shops/${workspaceId}`;

// --- « Comparer à la période d'avant » -------------------------------------------------------------------------------------
/**
 * The comparison lives in the URL (`?compare=1`) beside the list: it is a way of reading the page, not a filter — clearing
 * the filters leaves it as it is. Every other parameter of the address is kept.
 */
export function useCompare(): [boolean, (on: boolean) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const on = params.get('compare') === '1';
  const set = useCallback(
    (next: boolean) => {
      const p = new URLSearchParams(params.toString());
      if (next) p.set('compare', '1');
      else p.delete('compare');
      const qs = p.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [params, router, pathname],
  );
  return [on, set];
}

// --- period ---------------------------------------------------------------------------------------------------------------
type PeriodState = { from: string; to: string; ranged: boolean; period: string; chosen: boolean; label: string };
/** What the address says about the period, and its words: « 30 derniers jours » or « 01 déc. → 10 déc. ». */
export function periodState(t: TFunction, list: ListController, short: (iso: string) => string): PeriodState {
  const s = list.state;
  const from = filterText(s, 'from');
  const to = filterText(s, 'to');
  const ranged = !!(from && to);
  const period = periodOf(filterText(s, 'period'));
  return { from, to, ranged, period, chosen: ranged || !!from || !!to || filterText(s, 'period') !== '', label: ranged ? t('bo.reports.filter.range', { from: short(from), to: short(to) }) : t(`bo.reports.period.${period}`) };
}
/**
 * The picker itself: the last 7 / 30 / 90 / 365 days (30 when nothing is chosen) or two days of the calendar. Choosing one
 * clears the other: the API reads the range first. Days are those of Africa/Algiers; a range is 366 days at most.
 */
export function PeriodPicker({ list }: { list: ListController }) {
  const t = useT();
  const f = useFormats();
  const p = periodState(t, list, f.short);
  return (
    <FilterDateRange
      from={p.from}
      to={p.to}
      onChange={(r) => list.setFilters({ from: r.from || null, to: r.to || null, ...(r.from && r.to ? { period: null } : {}) })}
      presets={BoReportsPeriodValues.map((v) => ({ value: v, label: t(`bo.reports.period.${v}`) }))}
      activePreset={p.ranged ? null : p.period}
      onPreset={(v) => list.setFilters({ period: v === BO_REPORTS_DEFAULT_PERIOD ? null : v, from: null, to: null })}
      labels={{ from: t('common.from'), to: t('common.to'), presets: t('bo.reports.filter.period'), invalid: t('bo.reports.filter.rangeInvalid') }}
    />
  );
}
/** Header of the screen: « 📅 30 derniers jours ⌄ » — the period every figure of the tab is computed on. */
export function PeriodButton({ list }: { list: ListController }) {
  const t = useT();
  const f = useFormats();
  return (
    <span className="inline-flex items-center gap-1.5" data-testid="bo-reports-period">
      <CalendarDays className="size-4 text-text-muted" aria-hidden />
      <FilterDropdown label={periodState(t, list, f.short).label} align="end">
        <PeriodPicker list={list} />
      </FilterDropdown>
    </span>
  );
}
/** « Période » of the filter row (the same value as the header picker; its chip names it when it is not the default). */
export function periodFilter(t: TFunction, list: ListController, short: (iso: string) => string): Custom {
  const p = periodState(t, list, short);
  return { kind: 'custom', key: 'period', label: t('bo.reports.filter.period'), active: p.chosen ? 1 : 0, chip: p.label, clear: () => list.setFilters({ period: null, from: null, to: null }), render: () => <PeriodPicker list={list} /> };
}

// --- filters --------------------------------------------------------------------------------------------------------------
/**
 * « Grouper par » — changes the lines of the one table of the tab (never a second table) and goes back to the sort the
 * tab opens with. `values[0]` is the grouping shown when the address names none.
 */
export function groupFilter(t: TFunction, list: ListController, values: readonly string[], sort: string): Custom {
  const raw = filterText(list.state, 'groupBy');
  const current = values.includes(raw) ? raw : values[0]!;
  const set = (v: string | null) => list.set({ filters: { groupBy: !v || v === values[0] ? null : v }, sort });
  return {
    kind: 'custom',
    key: 'groupBy',
    label: t('bo.reports.filter.groupByValue', { value: t(`bo.reports.group.${current}`) }),
    active: current !== values[0] ? 1 : 0,
    chip: t(`bo.reports.group.${current}`),
    clear: () => set(null),
    render: () => <FilterChips label={t('bo.reports.filter.groupBy')} options={values.map((v) => ({ value: v, label: t(`bo.reports.group.${v}`) }))} value={[current]} onChange={(v) => set(v.find((x) => x !== current) ?? current)} />,
  };
}

const multi = (key: string, label: string, options: { value: string; label: string }[]): AdminFilter => ({ kind: 'multi', key, label, options });
/** Puts a filter in a section of « Tous les filtres » (the section is named after what the filter narrows). */
export const at = (group: string, f: AdminFilter): AdminFilter => ({ ...f, group });

/**
 * The filters of the reports (owner's test of 23/12/2026: « filters built on the models and their relations »).
 * A report is filtered by the RECORDS it is linked to — the shop, its owner, the offer, the wilaya, the AI agent, the
 * agent template, the AI model, the page — each picked in a list searched on the server (`GET /admin/bo/lookup/…`),
 * its id kept in the address. The fixed lists (network, delivery company, origin of an order, delivery mode, way of
 * paying, mark, state of the agent) are the values the API accepts, named in the reader's language. Once a shop is
 * chosen, the agents and the pages offered are those of that shop.
 */
export function useReportFilters(list: ListController) {
  const t = useT();
  const plans = useAdminGet<PlanAdminDto[]>('/admin/plans');
  const shopId = filterText(list.state, 'workspaceId') || null;
  const shop = useBoRelationFilter(list, { key: 'workspaceId', label: t('bo.reports.filter.shop'), entity: 'workspace' });
  const owner = useBoRelationFilter(list, { key: 'ownerId', label: t('bo.reports.filter.owner'), entity: 'owner' });
  const plan = useBoRelationFilter(list, { key: 'planId', label: t('bo.reports.filter.plan'), entity: 'plan', multi: true });
  const wilaya = useBoRelationFilter(list, { key: 'wilayaId', label: t('bo.reports.filter.wilaya'), entity: 'wilaya', multi: true });
  const agent = useBoRelationFilter(list, { key: 'agentId', label: t('bo.reports.filter.agent'), entity: 'agent', multi: true, workspaceId: shopId });
  const preset = useBoRelationFilter(list, { key: 'presetId', label: t('bo.reports.filter.preset'), entity: 'preset', multi: true });
  const model = useBoRelationFilter(list, { key: 'modelId', label: t('bo.reports.filter.model'), entity: 'aiModel', multi: true });
  const page = useBoRelationFilter(list, { key: 'channelId', label: t('bo.reports.filter.page'), entity: 'channel', multi: true, workspaceId: shopId });

  // a link written before the offers were picked by their id (`planSlug=pro`) reads as the same offers, picked
  const slugs = filterList(list.state, 'planSlug').join(',');
  const known = plans.data;
  useEffect(() => {
    if (!slugs || !known) return;
    const ids = slugs.split(',').flatMap((slug) => known.filter((p) => p.slug === slug).map((p) => p.id));
    const next = [...new Set([...filterList(list.state, 'planId'), ...ids])];
    list.setFilters({ planSlug: null, planId: next.length ? next : null });
  }, [slugs, known, list]);

  const section = useMemo(
    () => ({
      shop: t('bo.reports.section.shop'),
      orders: t('bo.reports.section.orders'),
      delivery: t('bo.reports.section.delivery'),
      ai: t('bo.reports.section.ai'),
      pages: t('bo.reports.section.pages'),
      money: t('bo.reports.section.money'),
      customers: t('bo.reports.section.customers'),
      period: t('bo.reports.section.period'),
    }),
    [t],
  );
  return {
    section,
    shop,
    owner,
    plan,
    wilaya,
    agent,
    preset,
    model,
    page,
    /** the id of an offer from its slug (the key of a line « par offre »); undefined while the offers load */
    planId: (slug: string): string | undefined => known?.find((p) => p.slug === slug)?.id,
    agentState: { kind: 'single', key: 'agentState', label: t('bo.reports.filter.agentState'), options: BoReportsAgentStateValues.map((v) => ({ value: v, label: t(`bo.reports.agentState.${v}`) })) } satisfies AdminFilter as AdminFilter,
    courier: (values: readonly string[]) => multi('courier', t('bo.reports.filter.courier'), values.map((v) => ({ value: v, label: courierLabel(t, v) }))),
    platform: multi('platform', t('bo.reports.filter.platform'), ['facebook', 'instagram'].map((v) => ({ value: v, label: t(`channels.platform.${v}`) }))),
    source: (values: readonly string[]) => multi('source', t('bo.reports.filter.source'), values.map((v) => ({ value: v, label: t(`bo.reports.source.${v}`) }))),
    mode: (values: readonly string[]) => multi('mode', t('bo.reports.filter.mode'), values.map((v) => ({ value: v, label: t(`bo.reports.mode.${v}`) }))),
    method: (values: readonly string[]) => multi('method', t('bo.reports.filter.method'), values.map((v) => ({ value: v, label: t(`bo.payments.method.${v}`) }))),
    rating: multi('rating', t('bo.reports.filter.rating'), ['5', '4', '3', '2', '1'].map((v) => ({ value: v, label: t('bo.reports.mark', { n: v }) }))),
  };
}

// --- tiles ----------------------------------------------------------------------------------------------------------------
/** A figure in the words of its unit: « 1 284 », « 1,24 M DA », « 86,4 % », « 4,6 / 5 », « 2,3 j »; « — » when there is none. */
export function kpiText(t: TFunction, f: Formats, k: Pick<BoReportsKpiDto, 'unit'>, value: number | null): string {
  if (value === null) return '—';
  if (k.unit === 'money') return `${compactAmount(value, f.locale)} DA`;
  if (k.unit === 'pct') return `${f.dec(value, 1)} %`;
  if (k.unit === 'rating') return t('bo.reports.mark', { n: f.dec(value, 1) });
  if (k.unit === 'days') return t('bo.reports.unit.days', { n: f.dec(value, 1) });
  return f.num(value);
}

/** Under the value of a tile, when a comparison is asked: how the figure moved, with the figure before on hover. */
function Delta({ k }: { k: BoReportsKpiDto }) {
  const t = useT();
  const f = useFormats();
  const d = kpiDelta(k);
  if (!d) return null;
  const text = d.kind === 'same' ? t('bo.reports.delta.same') : d.kind === 'new' ? t('bo.reports.delta.new') : d.kind === 'pct' ? t('bo.reports.delta.pct', { value: signed(d.value, f.num(Math.abs(d.value))) }) : t('bo.reports.delta.points', { value: signed(d.value, f.dec(Math.abs(d.value), 1)) });
  return (
    <span title={t('bo.reports.delta.previous', { value: kpiText(t, f, k, k.previous) })} data-delta={d.kind}>
      {text}
    </span>
  );
}

/** The tiles of a tab, in the order the API gives them. A figure the API could not compute reads « — », never 0. */
export function KpiStrip({ meta, label, keys }: { meta: BoReportsMeta | undefined; label: string; keys: readonly string[] }) {
  const t = useT();
  const f = useFormats();
  const byKey = new Map((meta?.kpis ?? []).map((k) => [k.key, k]));
  return (
    <OpsKpiStrip label={label} className={keys.length === 4 ? 'xl:grid-cols-4' : 'xl:grid-cols-6'}>
      {keys.map((key) => {
        const k = byKey.get(key);
        return <OpsKpiTile key={key} data-kpi={key} context={t(`bo.reports.kpi.${key}`)} value={k ? kpiText(t, f, k, k.value) : '—'} unit={k ? <Delta k={k} /> : undefined} />;
      })}
    </OpsKpiStrip>
  );
}

// --- chart ----------------------------------------------------------------------------------------------------------------
/**
 * The one chart of a tab, drawn from `meta.chart`: bars per day, week, month, hour or category; the days before as a
 * dashed line when the answer carries them. `category` = how a category key is named (a delivery company, a mark).
 */
export function ReportChart({ title, chart, tone, sub, category, testId }: { title: string; chart: BoReportsChartDto | undefined; tone: ChartTone; sub?: ReactNode; category?: (key: string) => string; testId?: string }) {
  const t = useT();
  const f = useFormats();
  const label = (key: string): string =>
    !chart ? key : chart.bucket === 'day' ? dayTick(key) : chart.bucket === 'week' ? t('bo.reports.chart.week', { n: isoWeek(key) }) : chart.bucket === 'month' ? monthTick(key, f.locale) : chart.bucket === 'hour' ? hourTick(key) : (category?.(key) ?? key);
  const bars = chartBars(chart, label);
  return (
    <ChartPanel
      title={title}
      data-testid={testId}
      end={bars.previous ? <LegendChip tone="muted" dashed>{t('bo.reports.chart.previous')}</LegendChip> : undefined}
      footer={sub ? <span className="ts-label-micro text-text-muted">{sub}</span> : undefined}
    >
      <BarChart
        label={title}
        buckets={bars.buckets}
        series={[{ key: 'value', label: title, tone }]}
        previous={bars.previous}
        previousLabel={t('bo.reports.chart.previous')}
        format={(n) => (chart?.unit === 'money' ? f.money(n) : f.num(n))}
        axis
        height={168}
        empty={chart ? t('bo.reports.chart.empty') : t('common.loading')}
      />
    </ChartPanel>
  );
}

/** « Du 24 nov. au 23 déc. · 30 jours » — the days the figures were computed on (Africa/Algiers). */
export function RangeLine({ range, previous }: { range: BoReportsRangeDto | undefined; previous?: BoReportsRangeDto | null }) {
  const t = useT();
  const f = useFormats();
  if (!range) return null;
  return (
    <span className="ts-label-micro text-text-muted" data-testid="bo-reports-range">
      {t('bo.reports.range', { from: f.short(range.from), to: f.short(range.to), days: range.days })}
      {previous ? ` · ${t('bo.reports.rangePrevious', { from: f.short(previous.from), to: f.short(previous.to) })}` : ''}
    </span>
  );
}

// --- cells ----------------------------------------------------------------------------------------------------------------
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
/** The first cell of a line that is a shop or a page: its picture (the initials when it has none), its name, a line under it. */
export function PictureCell({ label, sub, src, href }: { label: string; sub?: ReactNode; src?: string | null; href?: string | null }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <BoThumb src={src} name={label} />
      <NameCell label={label} sub={sub} href={href} />
    </span>
  );
}
/** « 86,4 % » — a rate with one decimal; « — » when there was nothing to divide by. */
export function Pct({ value }: { value: number | null }) {
  const f = useFormats();
  return value === null ? <span className="text-text-muted">—</span> : <Ltr className="whitespace-nowrap tabular-nums">{`${f.dec(value, 1)} %`}</Ltr>;
}
/** « 4,6 / 5 » — a mark given after delivery. */
export function Mark({ value }: { value: number | null }) {
  const t = useT();
  const f = useFormats();
  return value === null ? <span className="text-text-muted">—</span> : <Ltr className="whitespace-nowrap tabular-nums">{t('bo.reports.mark', { n: f.dec(value, 1) })}</Ltr>;
}
