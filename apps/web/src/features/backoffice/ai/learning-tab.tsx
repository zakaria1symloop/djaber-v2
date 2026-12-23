'use client';
// BO-09h — « Apprentissage » (Figma `1163:49734`, docs/specs/15-back-office-v3.md §5.6): what the platform stores about
// what the agents learn — the points each agent raised to its shop (a question it did not understand, a topic it does not
// know, a hand-off, an error), what the shop did with them (an instruction, a FAQ entry, a product, ignored), and the FAQ
// entries the platform proposed from the team's replies, the AI or the page. ONE chart (points raised per day) and ONE
// table per shop · agent (`GET /admin/bo/ai/learning`). Counts only: no customer name, phone or message.
import { BoAiLearningGroupValues, BoAiLearningStateValues, InsightTypeValues, type BoAiLearningMeta, type BoAiLearningRowDto } from '@djaber/shared';
import { ActionsMenu, FrameNote, MonoChip, OpsKpiStrip, OpsKpiTile, type Column } from '@djaber/ui';
import { useMemo } from 'react';
import { useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { Num, useFormats } from '@/features/admin/ui';
import { useRouter } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { rangedQuery } from './logic';
import { DayChart, drill, GroupCell, groupFilter, groupHeading, groupOf, periodFilter, RangeLine, rememberShop, shopFilter, shopHref, useCatalogFilters } from './parts';
import { BO_AI_LEARNING_LIST } from './specs';

const GROUP = { fallback: 'shop', biggest: '-raised' } as const;
type Row = BoAiLearningRowDto;

export function LearningTab() {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const list = useListState(BO_AI_LEARNING_LIST);
  const groupBy = groupOf(list, BoAiLearningGroupValues, 'shop');
  const learning = useAdminList<Row, BoAiLearningMeta>('/admin/bo/ai/learning', rangedQuery(list.apiQuery()));
  const catalog = useCatalogFilters({ model: false });
  const meta = learning.data?.meta;
  const totals = meta?.totals;
  if (groupBy === 'shop') for (const r of learning.data?.rows ?? []) rememberShop(r.key, r.label);
  const typeLabel = (k: string) => (t.has(`bo.ai.learning.type.${k}`) ? t(`bo.ai.learning.type.${k}`) : k);

  const period = periodFilter(t, list, f.short);
  const group = groupFilter(t, list, { values: BoAiLearningGroupValues, ...GROUP });
  const shop = shopFilter(t, list);
  const quick: AdminFilter[] = useMemo(
    () => [
      period,
      group,
      shop,
      catalog.plan,
      { kind: 'multi', key: 'type', label: t('bo.ai.learning.filter.type'), options: InsightTypeValues.map((k) => ({ value: k, label: typeLabel(k) })) },
      { kind: 'single', key: 'state', label: t('admin.common.status'), options: BoAiLearningStateValues.map((k) => ({ value: k, label: t(`bo.ai.learning.state.${k}`) })) },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, period.chip, period.active, group.chip, shop.active, shop.chip, catalog.plan],
  );

  const columns: Column<Row>[] = [
    { key: 'group', header: t(`bo.ai.group.col.${groupBy}`), sortKey: 'label', hideable: false, cell: (r) => <GroupCell groupBy={groupBy} row={r} /> },
    { key: 'raised', header: t('bo.ai.learning.col.raised'), sortKey: 'raised', align: 'end', cell: (r) => <Num value={r.raised} /> },
    { key: 'pending', header: t('bo.ai.learning.col.pending'), sortKey: 'pending', align: 'end', cell: (r) => <Num value={r.pending} className={`tabular-nums${r.pending > 0 ? ' text-accent-starred' : ''}`} /> },
    {
      key: 'resolved',
      header: t('bo.ai.learning.col.resolved'),
      sortKey: 'resolved',
      align: 'end',
      cell: (r) => (
        <span className="flex flex-col items-end">
          <Num value={r.resolved} />
          {r.resolved > 0 ? <span className="whitespace-nowrap ts-label-meta text-text-muted">{t('bo.ai.learning.resolvedHow', { instruction: f.num(r.toInstruction), faq: f.num(r.toFaq), product: f.num(r.toProduct) })}</span> : null}
        </span>
      ),
    },
    { key: 'dismissed', header: t('bo.ai.learning.col.dismissed'), sortKey: 'dismissed', align: 'end', hideBelow: 'lg', cell: (r) => <Num value={r.dismissed} /> },
    { key: 'faqLearned', header: t('bo.ai.learning.col.faqLearned'), sortKey: 'faqLearned', align: 'end', cell: (r) => <Num value={r.faqLearned} /> },
    { key: 'faqWaiting', header: t('bo.ai.learning.col.faqWaiting'), sortKey: 'faqWaiting', align: 'end', hideBelow: 'lg', cell: (r) => <Num value={r.faqWaiting} /> },
    { key: 'last', header: t('bo.ai.learning.col.last'), sortKey: 'lastAt', hideBelow: '2xl', cell: (r) => <span className="whitespace-nowrap text-text-secondary" title={f.dateTime(r.lastAt)}>{r.lastAt ? f.ago(r.lastAt) : '—'}</span> },
    { key: 'state', header: t('admin.common.status'), cell: (r) => <MonoChip tone={r.pending > 0 ? 'warning' : 'success'}>{t(r.pending > 0 ? 'bo.ai.learning.state.pending' : 'bo.ai.learning.state.none_pending')}</MonoChip> },
  ];
  const menu = (r: Row) => (
    <ActionsMenu
      label={t('action.actions')}
      heading={groupHeading(t, groupBy, r, f.date)}
      actions={[
        ...(r.workspaceId ? [{ key: 'shop', label: t('bo.ai.action.openShop'), onSelect: () => router.push(shopHref(r.workspaceId!)) }] : []),
        ...(groupBy === 'shop' ? [{ key: 'byAgent', label: t('bo.ai.action.byAgent'), onSelect: () => drill(list, { workspaceId: r.key }, 'agent', GROUP) }] : []),
      ]}
    />
  );

  const byType = (meta?.byType ?? []).map((x) => `${typeLabel(x.type)} ${f.num(x.count)}`).join(' · ');
  return (
    <div className="flex flex-col gap-3" data-testid="bo-ai-tab-learning">
      <OpsKpiStrip label={t('bo.ai.learning.kpis')} className="xl:grid-cols-6">
        <OpsKpiTile context={totals ? t('bo.ai.learning.shops', { count: f.num(totals.shops) }) : undefined} value={totals ? f.num(totals.raised) : '—'} unit={t('bo.ai.learning.kpi.raised')} />
        <OpsKpiTile context={t('bo.ai.learning.pendingHint')} value={totals ? f.num(totals.pending) : '—'} unit={t('bo.ai.learning.kpi.pending')} tone={totals && totals.pending > 0 ? 'warning' : undefined} />
        <OpsKpiTile context={totals ? t('bo.ai.learning.resolvedHow', { instruction: f.num(totals.toInstruction), faq: f.num(totals.toFaq), product: f.num(totals.toProduct) }) : undefined} value={totals ? f.num(totals.resolved) : '—'} unit={t('bo.ai.learning.kpi.resolved')} />
        <OpsKpiTile context={t('bo.ai.learning.dismissedHint')} value={totals ? f.num(totals.dismissed) : '—'} unit={t('bo.ai.learning.kpi.dismissed')} />
        <OpsKpiTile context={t('bo.ai.learning.faqHint')} value={totals ? f.num(totals.faqLearned) : '—'} unit={t('bo.ai.learning.kpi.faqLearned')} />
        <OpsKpiTile context={t('bo.ai.learning.faqWaitingHint')} value={totals ? f.num(totals.faqWaiting) : '—'} unit={t('bo.ai.learning.kpi.faqWaiting')} />
      </OpsKpiStrip>
      <DayChart testId="bo-ai-learning-chart" title={t('bo.ai.learning.chart')} points={meta?.series} tone="starred" format={(n) => f.num(n)} footer={byType ? <span className="ts-label-micro text-text-muted">{byType}</span> : undefined} />
      <AdminFilterBar list={list} search={t('bo.ai.search.shop')} quick={quick} end={<RangeLine range={meta?.range} />} count={learning.data ? t('admin.common.count', { count: learning.data.total }) : undefined} />
      <AdminListBody
        testId="bo-ai-learning-list"
        filters={quick}
        query={learning}
        list={list}
        columns={columns}
        rowKey={(r) => r.key}
        label={t('bo.ai.tab.learning')}
        entity={t('bo.ai.entity.line')}
        empty={{ title: t('bo.ai.learning.empty.title'), description: t('bo.ai.learning.empty.description') }}
        rowActions={menu}
      />
      <FrameNote>{t('bo.ai.learning.note')}</FrameNote>
    </div>
  );
}

