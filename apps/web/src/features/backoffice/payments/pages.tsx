'use client';
// /backoffice/payments — « Paiements » of the new back office (docs/specs/15-back-office-v3.md §5.5; Figma BO-06
// `1133:45318`, BO-06b `1161:51439`, BO-06c `1161:52427`, BO-06d `1161:53308`, BO-06e `1161:54323`). One page, five tabs
// in `?tab=`, ONE list per tab: Abonnements · Factures · À enregistrer · Crédits achetés · Codes promo. The sentence
// under the title and the tab counters come from `GET /admin/bo/payments/summary`; the invoice sheet (`?sheet=`) and
// the header dialogs belong to the page, so every tab opens the same « Enregistrer un paiement ».
import type { BoPaymentsSummaryDto } from '@djaber/shared';
import { Button } from '@djaber/ui';
import { useState } from 'react';
import { useAdminGet, useAdminInvalidate } from '@/features/admin/api';
import { usePlatform } from '@/features/admin/platform';
import { AccountingExportDialog, RecordPaymentDialog } from '@/features/admin/subscriptions/dialogs';
import { deskHeaderActions } from '@/features/admin/subscriptions/logic';
import { useFormats } from '@/features/admin/ui';
import { BoPage, BoTabs, useBoTab } from '@/features/backoffice/kit';
import { usePathname, useRouter } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { BoInvoiceSheet } from './invoice-sheet';
import { InvoicesTab } from './invoices-tab';
import { useInvoiceSheet } from './parts';
import { PromosTab } from './promos-tab';
import { PurchasesTab } from './purchases-tab';
import { BO_PAYMENT_TABS, type BoPaymentTab } from './specs';
import { SubscriptionsTab } from './subscriptions-tab';
import { ToRecordTab } from './to-record-tab';

export function BoPaymentsPage() {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const pathname = usePathname();
  const { can } = usePlatform();
  const header = deskHeaderActions(can);
  const invalidate = useAdminInvalidate();
  const [tab, setTab] = useBoTab(BO_PAYMENT_TABS);
  const [sheet, openInvoice] = useInvoiceSheet();
  const summary = useAdminGet<BoPaymentsSummaryDto>(can('admin.billing.read') ? '/admin/bo/payments/summary' : null).data;
  const [picking, setPicking] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [creating, setCreating] = useState<'subscription' | 'promo' | null>(null);
  /** a create / edit dialog closed: the counters of the page may have moved */
  const created = () => {
    setCreating(null);
    void invalidate('/admin/bo/payments');
  };

  // the sentence of the tab, with the real figures once they are known (never a figure of the frame)
  const description = !summary
    ? t(`bo.payments.description.${tab === 'to-record' ? 'toRecord' : tab}`)
    : tab === 'subscriptions'
      ? t('bo.payments.sentence.subscriptions', { count: summary.counts.toRecord, amount: f.money(summary.collectedThisMonth) })
      : tab === 'invoices'
        ? t('bo.payments.sentence.invoices', { count: summary.invoices.yearCount, year: String(summary.invoices.year), unpaid: summary.invoices.unpaidCount, amount: f.money(summary.invoices.toReceive) })
        : tab === 'to-record'
          ? t('bo.payments.sentence.toRecord', { count: summary.toRecord.count, amount: f.money(summary.toRecord.amount) })
          : tab === 'credits'
            ? t('bo.payments.sentence.credits', { count: summary.packPurchases.monthCount, amount: f.money(summary.packPurchases.monthAmount) })
            : t('bo.payments.sentence.promos', { count: summary.promoCodes.total, active: summary.promoCodes.active, uses: summary.promoCodes.redemptionsThisMonth });

  const actions =
    tab === 'promos' ? (
      header.includes('create') ? (
        <Button variant="primary" onClick={() => setCreating('promo')} data-testid="bo-payments-new-promo">
          {t('admin.credits.promo.cta')}
        </Button>
      ) : null
    ) : (
      <>
        {header.includes('export') ? (
          <Button variant="ghost" onClick={() => setExporting(true)} data-testid="bo-payments-export">
            {t('bo.payments.action.export')}
          </Button>
        ) : null}
        {tab === 'subscriptions' && header.includes('create') ? (
          <Button onClick={() => setCreating('subscription')} data-testid="bo-payments-new-subscription">
            {t('admin.subs.edit.cta')}
          </Button>
        ) : null}
        {header.includes('pay') ? (
          <Button variant="primary" onClick={() => setPicking(true)} data-testid="bo-payments-record">
            {t('bo.payments.action.recordPaymentCta')}
          </Button>
        ) : null}
      </>
    );

  return (
    <BoPage
      permission="admin.billing.read"
      eyebrow={t('nav.bo.payments')}
      title={t('nav.bo.payments')}
      description={description}
      actions={actions}
      testId="bo-payments"
      tabs={
        <BoTabs<BoPaymentTab>
          label={t('bo.payments.tabs')}
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'subscriptions', label: t('admin.subs.tab.subscriptions'), count: summary?.counts.subscriptions },
            { key: 'invoices', label: t('admin.subs.tab.invoices') },
            { key: 'to-record', label: t('bo.payments.tab.toRecord'), count: summary?.counts.toRecord },
            { key: 'credits', label: t('bo.payments.tab.credits') },
            { key: 'promos', label: t('admin.credits.promos.title'), count: summary?.counts.promoCodes },
          ]}
        />
      }
    >
      {tab === 'subscriptions' ? (
        <SubscriptionsTab
          openInvoice={openInvoice}
          creating={creating === 'subscription'}
          onCreatingDone={created}
          // the name on the chip of the « Boutique » filter is read from the records (`useBoRelationFilter`)
          showInvoices={(ws) => router.replace(`${pathname}?tab=invoices&workspaceId=${encodeURIComponent(ws.id)}`, { scroll: false })}
        />
      ) : tab === 'invoices' ? (
        <InvoicesTab openInvoice={openInvoice} />
      ) : tab === 'to-record' ? (
        <ToRecordTab openInvoice={openInvoice} />
      ) : tab === 'credits' ? (
        <PurchasesTab summary={summary} openInvoice={openInvoice} />
      ) : (
        <PromosTab creating={creating === 'promo'} onCreatingDone={created} />
      )}
      <BoInvoiceSheet id={sheet} onClose={() => openInvoice(null)} />
      <RecordPaymentDialog
        open={picking}
        onClose={() => setPicking(false)}
        onPick={(inv) => {
          setPicking(false);
          openInvoice(inv.id);
        }}
      />
      <AccountingExportDialog open={exporting} onClose={() => setExporting(false)} />
    </BoPage>
  );
}
