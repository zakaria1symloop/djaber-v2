'use client';
// /backoffice/support?tab=incidents — tab « Incidents » (Figma BO-05e `1161:50491`): the incidents shown on the public
// status page. ONE list on `GET /admin/bo/support/incidents`: search on the title, the filters of the frame on the row
// (state, service, period), « Tous les filtres » adds the severity, « with linked tickets » and the member of the team who
// declared the incident (picked among the people). Sortable headers, pagination — all in the URL. A row opens the existing
// incident dialog (`?sheet=<id>`: timeline, new update, resolution); « Voir les tickets liés » opens the tickets filtered
// on the incident; « Déclarer un incident » is the existing declaration dialog. Reads `admin.health.read`, writes
// `admin.health.write`.
import { IncidentSeverityValues, IncidentStatusValues, STATUS_COMPONENTS, type IncidentDto } from '@djaber/shared';
import { ActionsMenu, Pill, StatePill, type Column, type MenuAction, type Tone } from '@djaber/ui';
import { useMemo } from 'react';
import { useLocalized, userName, useWrite } from '@/features/admin-ops/common';
import { DeclareIncidentDialog, IncidentDialog } from '@/features/admin-ops/incident-dialogs';
import { useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { Num, useFormats } from '@/features/admin/ui';
import { BoIdentity } from '@/features/backoffice/kit';
import { useBoRelationFilter } from '@/features/backoffice/relation-filter';
import { useRouter } from '@/i18n/navigation';
import { useLocaleCode, useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { BO_SUPPORT, useSupportRefresh } from './api';
import { BO_INCIDENTS_LIST, incidentTicketsHref } from './specs';

const SEVERITY_TONE: Record<IncidentDto['severity'], Tone> = { minor: 'neutral', major: 'warning', critical: 'danger' };

export function IncidentsTab({ create, onCreate, onCloseCreate }: { /** the header « + Déclarer un incident » was pressed */ create: boolean; onCreate: () => void; onCloseCreate: () => void }) {
  const t = useT();
  const f = useFormats();
  const locale = useLocaleCode();
  const router = useRouter();
  const pick = useLocalized();
  const write = useWrite('admin.health.write');
  const refresh = useSupportRefresh();
  const list = useListState(BO_INCIDENTS_LIST);
  const query = useAdminList<IncidentDto, { open?: number; linkedTickets?: number }>(`${BO_SUPPORT}/incidents`, list.apiQuery());
  const sheetId = list.state.sheet;
  const shown = sheetId ? (query.data?.rows.find((i) => i.id === sheetId) ?? null) : null;
  const component = (c: string) => (t.has(`adminHealth.component.${c}`) ? t(`adminHealth.component.${c}`) : c);

  const g = useMemo(() => ({ incident: t('bo.support.group.incident'), tickets: t('bo.support.group.tickets'), team: t('bo.support.group.team') }), [t]);
  const declaredBy = useBoRelationFilter(list, { key: 'createdById', label: t('bo.support.incidents.filter.author'), entity: 'admin' });
  const quick: AdminFilter[] = [
    { kind: 'multi', key: 'status', group: g.incident, label: t('bo.support.col.state'), options: IncidentStatusValues.map((v) => ({ value: v, label: t(`adminHealth.incidentStatus.${v}`) })) },
    { kind: 'multi', key: 'component', group: g.incident, label: t('bo.support.incidents.filter.service'), options: STATUS_COMPONENTS.map((v) => ({ value: v, label: component(v) })) },
    { kind: 'date', key: 'started', group: g.incident, label: t('bo.support.filter.period'), from: 'startedFrom', to: 'startedTo' },
  ];
  const panel: AdminFilter[] = [
    { kind: 'multi', key: 'severity', group: g.incident, label: t('bo.support.incidents.col.severity'), options: IncidentSeverityValues.map((v) => ({ value: v, label: t(`adminHealth.severity.${v}`) })) },
    { kind: 'toggle', key: 'withTickets', group: g.tickets, label: t('bo.support.incidents.filter.withTickets'), hint: t('bo.support.incidents.filter.withTickets.hint') },
    { ...declaredBy, group: g.team },
  ];
  const filters = [...quick, ...panel];
  const columns: Column<IncidentDto>[] = [
    {
      key: 'title',
      header: t('bo.support.incidents.col.incident'),
      sortKey: 'title',
      hideable: false,
      className: 'w-full min-w-56 max-w-0',
      cell: (r) => (
        <span className="block" title={pick(r.title)}>
          <span className="block truncate text-[14px] font-medium">{pick(r.title)}</span>
          <span className="block truncate ts-label-micro uppercase text-text-muted">{[r.components.map(component).join(', '), r.bannerVisible ? t('adminHealth.incident.bannerOn') : null].filter(Boolean).join(' · ') || '—'}</span>
        </span>
      ),
    },
    { key: 'status', header: t('bo.support.col.state'), sortKey: 'status', cell: (r) => <StatePill state={r.status === 'resolved' ? 'ok' : 'incident'}>{t(`adminHealth.incidentStatus.${r.status}`)}</StatePill> },
    { key: 'severity', header: t('bo.support.incidents.col.severity'), sortKey: 'severity', hideBelow: 'lg', cell: (r) => <Pill className="whitespace-nowrap" tone={SEVERITY_TONE[r.severity]}>{t(`adminHealth.severity.${r.severity}`)}</Pill> },
    { key: 'tickets', header: t('bo.support.incidents.col.tickets'), sortKey: 'tickets', align: 'end', cell: (r) => <Num value={r.tickets} /> },
    {
      key: 'started',
      header: t('bo.support.incidents.col.started'),
      sortKey: 'startedAt',
      cell: (r) => (
        <span className="block whitespace-nowrap">
          <span className="block">{f.dateTime(r.startedAt)}</span>
          {r.resolvedAt ? <span className="block ts-label-micro text-text-muted">{t('bo.support.incidents.resolvedAt', { date: f.dateTime(r.resolvedAt) })}</span> : null}
        </span>
      ),
    },
    { key: 'author', header: t('bo.support.incidents.filter.author'), hideBelow: '2xl', className: 'max-w-[180px]', cell: (r) => <BoIdentity name={userName(r.createdBy)} src={r.createdBy.avatarUrl} size={24} /> },
  ];
  const menu = (r: IncidentDto) => {
    const items: MenuAction[] = [{ key: 'open', label: t('bo.support.incidents.action.open'), onSelect: () => list.openSheet(r.id), primary: true }];
    // publishing an update and resolving live in the incident dialog; a resolved incident only reads
    if (write.allowed && r.status !== 'resolved') items.push({ key: 'update', label: t('adminHealth.incident.update.submit'), onSelect: write.offline ? undefined : () => list.openSheet(r.id), disabledReason: write.disabledReason });
    // the tickets support linked to this incident: the ticket list, filtered on its relation to the incident
    if (r.tickets > 0) items.push({ key: 'tickets', label: t('bo.support.incidents.action.tickets', { count: r.tickets }), onSelect: () => router.push(incidentTicketsHref(r.id)) });
    items.push({ key: 'status_page', label: t('bo.support.incidents.action.statusPage'), onSelect: () => window.open(`/${locale}/status`, '_blank', 'noopener'), separated: true });
    return <ActionsMenu label={t('action.actions')} heading={pick(r.title)} actions={items} />;
  };
  const total = query.data?.total;

  return (
    <div className="flex flex-col gap-3" data-testid="bo-support-tab-incidents">
      <AdminFilterBar list={list} search={t('bo.support.incidents.search')} quick={quick} panel={panel} count={total === undefined ? undefined : t('bo.support.incidents.count', { count: total })} />
      <AdminListBody<IncidentDto>
        testId="bo-support-incidents"
        filters={filters}
        query={query}
        list={list}
        columns={columns}
        rowKey={(r) => r.id}
        label={t('adminHealth.incidents.title')}
        entity={t('bo.support.incidents.entity')}
        empty={{ title: t('adminHealth.incidents.empty'), description: t('bo.support.incidents.empty.description'), action: write.allowed ? { label: t('adminHealth.incident.declare'), onClick: onCreate } : undefined }}
        rowActions={menu}
        onRowClick={(r) => list.openSheet(r.id)}
        card={(r) => (
          <button type="button" onClick={() => list.openSheet(r.id)} className="flex w-full flex-col gap-1 px-3 py-3 text-start">
            <span className="flex items-center justify-between gap-2">
              <span className="ts-label-meta text-text-muted">{f.dateTime(r.startedAt)}</span>
              <StatePill state={r.status === 'resolved' ? 'ok' : 'incident'}>{t(`adminHealth.incidentStatus.${r.status}`)}</StatePill>
            </span>
            <span className="truncate text-[14px]">{pick(r.title)}</span>
          </button>
        )}
      />
      <IncidentDialog
        id={sheetId}
        incident={shown}
        onChanged={() => void refresh()}
        onClose={() => list.openSheet(null)}
      />
      {write.allowed ? (
        <DeclareIncidentDialog
          open={create}
          onClose={onCloseCreate}
          onDone={(i) => {
            void refresh();
            list.openSheet(i.id);
          }}
        />
      ) : null}
    </div>
  );
}
