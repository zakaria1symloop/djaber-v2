'use client';
// `/backoffice/reports` — « Rapports & statistiques » of the new back office (docs/specs/15-back-office-v3.md §5.8; Figma
// page « Back office V3 — proposition », frames BO-11 … BO-11i). One screen, nine tabs in the URL (`?tab=`): the platform
// at a glance, the shops, sales and orders, the AI, delivery, the social networks, what Djaber receives, the buyers of the
// shops (counts only — never a name or a phone) and the export files. Each figure tab = the period picker, tiles, ONE
// chart, filters and ONE table, all read from one route (`GET /admin/bo/reports/<tab>`) and all in the address.
// The header holds what belongs to the whole screen: the period, « Comparer à la période d'avant » and « Exporter » (the
// table on screen, with its filters, as a CSV file). `admin.overview.read` opens the screen; « IA » asks for
// `admin.ai.read`, « Revenus Djaber » for `admin.billing.read`; leaving with a file asks for a write key.
import type { BoReportsExportCreatedDto, BoReportsReport, BoReportsTab, PlatformPermission } from '@djaber/shared';
import { Button } from '@djaber/ui';
import { Download, Plus } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { adminWrite, useAdminInvalidate, useAdminJobToast } from '@/features/admin/api';
import { usePlatform } from '@/features/admin/platform';
import { usePathname, useRouter } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { BoPage, BoTabs, useBoTab, type BoTab } from '../kit';
import { BO_REPORTS_NEW_EXPORT, ExportsTab } from './exports-tab';
import { canExport, exportQuery, tabHref } from './logic';
import { PeriodButton, useCompare } from './parts';
import { BO_REPORTS_CARRIED, BO_REPORTS_EXPORTS_LIST, BO_REPORTS_LISTS, BO_REPORTS_TABS } from './specs';
import { AiTab, CustomersTab, DeliveryTab, OverviewTab, RevenueTab, SalesTab, ShopsTab, SocialTab } from './tabs';

/** The read key a tab asks for beyond the one of the screen. */
const TAB_KEY: Partial<Record<BoReportsTab, PlatformPermission>> = { ai: 'admin.ai.read', revenue: 'admin.billing.read' };

export function BoReportsPage() {
  const t = useT();
  const { can } = usePlatform();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [raw] = useBoTab(BO_REPORTS_TABS);
  // a role without the key of a tab does not see it; its link falls back on the first tab
  const tab: BoReportsTab = TAB_KEY[raw] && !can(TAB_KEY[raw]!) ? 'overview' : raw;
  const report: BoReportsReport | null = tab === 'exports' ? null : tab;
  const list = useListState(report ? BO_REPORTS_LISTS[report] : BO_REPORTS_EXPORTS_LIST);
  const [compare, setCompare] = useCompare();
  const track = useAdminJobToast();
  const invalidate = useAdminInvalidate();

  /** Another tab keeps the period and the comparison of the screen; the filters, the sort and the page stay with the tab left. */
  const setTab = (next: BoReportsTab) =>
    router.replace(tabHref(pathname, next, {}, next === 'exports' || tab === 'exports' ? {} : Object.fromEntries(BO_REPORTS_CARRIED.map((k) => [k, params.get(k)]))), { scroll: false });

  const tabs: BoTab<BoReportsTab>[] = BO_REPORTS_TABS.map((key) => ({ key, label: t(`bo.reports.tab.${key}`), ...(TAB_KEY[key] ? { permission: TAB_KEY[key] } : {}) }));
  const mayExport = report ? canExport(can, report) : BO_REPORTS_TABS.some((r) => r !== 'exports' && canExport(can, r));

  /** The table on screen — its period, filters, grouping and sort — as one CSV file; the job is followed in a toast. */
  const exportNow = (r: BoReportsReport) =>
    void track(
      async () => {
        const job = await adminWrite<BoReportsExportCreatedDto>('/admin/bo/reports/exports', 'POST', { report: r, query: exportQuery(list.apiQuery()) }, true);
        void invalidate('/admin/bo/reports/exports');
        return job;
      },
      { running: t('bo.reports.export.running'), done: t('bo.reports.export.done') },
    );

  const actions = report ? (
    <>
      <PeriodButton list={list} />
      <Button aria-pressed={compare} className={compare ? 'border-line-lit' : undefined} onClick={() => setCompare(!compare)} data-testid="bo-reports-compare">
        {t('bo.reports.compare')}
      </Button>
      <Button onClick={() => exportNow(report)} disabledReason={mayExport ? undefined : t('bo.reports.export.forbidden')} data-testid="bo-reports-export">
        <Download className="size-4" aria-hidden />
        {t('action.export')}
      </Button>
    </>
  ) : (
    <Button variant="primary" onClick={() => list.openSheet(BO_REPORTS_NEW_EXPORT)} disabledReason={mayExport ? undefined : t('bo.reports.export.forbidden')} data-testid="bo-reports-new-export">
      <Plus className="size-4" aria-hidden />
      {t('bo.reports.exports.new')}
    </Button>
  );

  return (
    <BoPage eyebrow={t('nav.bo.reports')} title={t('bo.reports.title')} description={t(`bo.reports.description.${tab}`)} permission="admin.overview.read" actions={actions} tabs={<BoTabs tabs={tabs} value={tab} onChange={setTab} label={t('bo.reports.tabs')} />} testId="bo-reports">
      {tab === 'overview' ? <OverviewTab list={list} /> : null}
      {tab === 'shops' ? <ShopsTab list={list} /> : null}
      {tab === 'sales' ? <SalesTab list={list} /> : null}
      {tab === 'ai' ? <AiTab list={list} /> : null}
      {tab === 'delivery' ? <DeliveryTab list={list} /> : null}
      {tab === 'social' ? <SocialTab list={list} /> : null}
      {tab === 'revenue' ? <RevenueTab list={list} /> : null}
      {tab === 'customers' ? <CustomersTab list={list} /> : null}
      {tab === 'exports' ? <ExportsTab list={list} /> : null}
    </BoPage>
  );
}
