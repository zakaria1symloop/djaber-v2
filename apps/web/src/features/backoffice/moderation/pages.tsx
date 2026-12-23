'use client';
// New back office — « Modération » (`/backoffice/moderation`; docs/specs/15-back-office-v3.md §5.3; Figma page « Back office
// V3 — proposition », frames BO-04 `1136:45318`, BO-04b `1160:45318`, BO-04c `1160:46364`, BO-04d `1160:47399`, BO-04e
// `1160:48316`, BO-04f `1160:49268`, BO-04g `1160:50143`, BO-04h `1160:51063`). One page, seven tabs in `?tab=`, ONE table
// per tab; everything that asks for a decision: products, shops, reported customers and AI answers, contested refusals —
// then what was decided and the lists the automatic rules read.
// Permissions: the page and the product tabs read with `admin.moderation.read`, the two report tabs with
// `admin.safety.read` (the keys of the old `/admin/moderation` and `/admin/reports`). Every write keeps its own key and
// its audited route (see each tab).
import { Button, Dialog } from '@djaber/ui';
import { useState } from 'react';
import { AdminForbidden } from '@/features/admin/admin-page';
import { usePlatform } from '@/features/admin/platform';
import { ComplianceExport } from '@/features/admin-safety/sheets';
import { BoPage, BoTabs, useBoTab } from '@/features/backoffice/kit';
import { useT } from '@/lib/i18n';
import { useBoModerationSummary, useBoReportStats } from './api';
import { AppealsTab } from './appeals-tab';
import { DecisionsTab } from './decisions-tab';
import { BO_MOD_TABS, TAB_PERMISSION, type BoModTab, reportKindOf } from './logic';
import { ProductsTab } from './products-tab';
import { ReportsTab } from './reports-tab';
import { RulesTab } from './rules-tab';
import { ShopsTab } from './shops-tab';

export function BoModerationPage() {
  const t = useT();
  const { can } = usePlatform();
  return (
    // the gate first: a role without the read key asks the API nothing
    can('admin.moderation.read') ? <Screen /> : <BoPage permission="admin.moderation.read" eyebrow={t('nav.bo.moderation')} title={t('nav.bo.moderation')} testId="bo-moderation">{null}</BoPage>
  );
}

function Screen() {
  const t = useT();
  const { can, role } = usePlatform();
  const [tab, setTab] = useBoTab(BO_MOD_TABS);
  const canSafety = can('admin.safety.read');
  const summary = useBoModerationSummary();
  const reports = useBoReportStats(canSafety);
  const [exporting, setExporting] = useState(false);
  const counts: Partial<Record<BoModTab, number | undefined>> = {
    products: summary.data?.pending,
    shops: summary.data?.shops.suspensionProposed,
    reported: reports.data?.tabs.merchants,
    customers: reports.data?.tabs.customers,
    ai: reports.data?.tabs.aiContent,
    appeals: summary.data?.appealsPending,
  };
  return (
    <BoPage
      permission="admin.moderation.read"
      eyebrow={t('nav.bo.moderation')}
      title={t('nav.bo.moderation')}
      description={t('bo.moderation.description')}
      testId="bo-moderation"
      actions={
        <>
          {tab === 'rules' ? null : (
            <Button variant="ghost" onClick={() => setTab('rules')} data-testid="bo-moderation-open-rules">
              {t('bo.moderation.header.rules')}
            </Button>
          )}
          {/* the monthly export of the reports is a write of the reports area: a role that only reads does not see it */}
          {can('admin.safety.write') ? (
            <Button onClick={() => setExporting(true)} data-testid="bo-moderation-export">
              {t('action.export')}
            </Button>
          ) : null}
        </>
      }
      tabs={<BoTabs tabs={BO_MOD_TABS.map((k) => ({ key: k, label: t(`bo.moderation.tab.${k}`), count: counts[k], permission: TAB_PERMISSION[k] }))} value={tab} onChange={setTab} label={t('bo.moderation.tabs')} />}
    >
      {!can(TAB_PERMISSION[tab]) ? (
        <AdminForbidden role={role} />
      ) : tab === 'products' ? (
        <ProductsTab />
      ) : tab === 'shops' ? (
        <ShopsTab />
      ) : tab === 'reported' || tab === 'customers' || tab === 'ai' ? (
        <ReportsTab key={tab} kind={reportKindOf(tab) ?? 'customers'} />
      ) : tab === 'appeals' ? (
        <AppealsTab />
      ) : tab === 'decisions' ? (
        <DecisionsTab />
      ) : (
        <RulesTab />
      )}
      <Dialog open={exporting} onOpenChange={setExporting} title={t('bo.moderation.export.title')} description={t('bo.moderation.export.description')} closeLabel={t('action.close')} size="sm">
        <div data-testid="bo-moderation-export-dialog">
          <ComplianceExport canWrite={can('admin.safety.write')} />
        </div>
      </Dialog>
    </BoPage>
  );
}
