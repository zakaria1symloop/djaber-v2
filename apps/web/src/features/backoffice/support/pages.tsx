'use client';
// Screens of the « Support » area of the new back office (docs/specs/15-back-office-v3.md §5.4).
// `/backoffice/support` — Figma BO-05 `1132:46535`: four tabs kept in `?tab=`, each with exactly one list —
// Tickets · Réponses types (BO-05c) · Suppressions de données (BO-05d) · Incidents (BO-05e). The header sentence and the
// header action follow the tab. `/backoffice/support/[id]` — BO-05b: the ticket on its own page.
import { Button } from '@djaber/ui';
import { Plus } from 'lucide-react';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useWrite } from '@/features/admin-ops/common';
import { usePlatform } from '@/features/admin/platform';
import { BoPage, BoTabs, useBoTab, type BoTab } from '@/features/backoffice/kit';
import { useT } from '@/lib/i18n';
import { useSupportSummary } from './api';
import { CannedTab } from './canned-tab';
import { DeletionsTab } from './deletions-tab';
import { IncidentsTab } from './incidents-tab';
import { SUPPORT_TABS, type SupportTab } from './specs';
import { TicketPage } from './ticket-page';
import { TicketsTab } from './tickets-tab';

export function BoSupportPage() {
  const t = useT();
  const { can } = usePlatform();
  const [tab, setTab] = useBoTab(SUPPORT_TABS);
  const summary = useSupportSummary();
  const s = summary.data;
  // « + … » of the header opens the dialog of the tab shown
  const [create, setCreate] = useState<SupportTab | null>(null);
  const support = useWrite('admin.support.write');
  const offline = support.disabledReason;

  const tabs: BoTab<SupportTab>[] = [
    { key: 'tickets', label: t('bo.support.tab.tickets'), count: s?.tickets.total ?? null },
    { key: 'canned', label: t('bo.support.tab.canned'), count: s?.cannedReplies.total ?? null },
    { key: 'deletions', label: t('bo.support.tab.deletions'), count: s?.deletions?.total ?? null, permission: 'admin.deletion.read' },
    { key: 'incidents', label: t('bo.support.tab.incidents'), count: s?.incidents?.open ?? null, permission: 'admin.health.read' },
  ];
  // a tab the role cannot read (typed in the address) falls back on the tickets
  const shown: SupportTab = (tab === 'deletions' && !can('admin.deletion.read')) || (tab === 'incidents' && !can('admin.health.read')) ? 'tickets' : tab;

  const description = !s
    ? t('bo.support.description')
    : shown === 'tickets'
      ? t('bo.support.sentence.tickets', { open: s.tickets.open, late: s.tickets.overSla })
      : shown === 'canned'
        ? t('bo.support.sentence.canned', { count: s.cannedReplies.total, used: s.cannedReplies.used30d })
        : shown === 'deletions'
          ? s.deletions
            ? t('bo.support.sentence.deletions', { count: s.deletions.total, open: s.deletions.inProgress + s.deletions.blocked, days: s.deletions.graceDays })
            : t('bo.support.description')
          : s.incidents
            ? t('bo.support.sentence.incidents', { open: s.incidents.open, tickets: s.incidents.linkedTickets })
            : t('bo.support.description');

  const action =
    shown === 'tickets' && support.allowed
      ? { label: t('bo.support.tickets.new'), testId: 'bo-support-new-ticket' }
      : shown === 'canned' && support.allowed
        ? { label: t('bo.support.canned.new'), testId: 'bo-support-new-canned' }
        : shown === 'deletions' && can('admin.deletion.write')
          ? { label: t('bo.support.deletions.new'), testId: 'bo-support-new-deletion' }
          : shown === 'incidents' && can('admin.health.write')
            ? { label: t('adminHealth.incident.declare'), testId: 'bo-support-new-incident' }
            : null;
  const close = () => {
    setCreate(null);
    void summary.refetch();
  };

  return (
    <BoPage
      eyebrow={t('nav.bo.support')}
      title={t('nav.bo.support')}
      description={description}
      permission="admin.support.read"
      testId="bo-support"
      tabs={<BoTabs tabs={tabs} value={shown} onChange={setTab} label={t('bo.support.tabs')} />}
      actions={
        action ? (
          <Button variant="primary" onClick={() => setCreate(shown)} disabledReason={offline} data-testid={action.testId}>
            <Plus className="size-4" aria-hidden />
            {action.label}
          </Button>
        ) : undefined
      }
    >
      {shown === 'tickets' ? <TicketsTab create={create === 'tickets'} onCloseCreate={close} /> : null}
      {shown === 'canned' ? <CannedTab create={create === 'canned'} onCreate={() => setCreate('canned')} onCloseCreate={close} /> : null}
      {shown === 'deletions' ? <DeletionsTab create={create === 'deletions'} onCreate={() => setCreate('deletions')} onCloseCreate={close} /> : null}
      {shown === 'incidents' ? <IncidentsTab create={create === 'incidents'} onCreate={() => setCreate('incidents')} onCloseCreate={close} /> : null}
    </BoPage>
  );
}

export function BoTicketPage() {
  const { id } = useParams<{ id: string }>();
  return <TicketPage id={id} />;
}
