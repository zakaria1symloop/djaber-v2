'use client';
// /backoffice/support — tab « Tickets » (Figma BO-05 `1132:46535`, list rules BO-00b). The figures of the support desk,
// then ONE list on `GET /admin/support/tickets`: search, the filters of the frame on the row (state, category, delay
// passed), « Tous les filtres » in sections named after the record a filter belongs to — the ticket (priority, channel,
// period), its shop (the shop, its offer), the people (who opened it, who it is assigned to), its incident. Every relation
// is picked among the records (`useBoRelationFilter`), never typed. Sortable headers, pagination — all in the URL. A row
// opens the ticket on its own page; `Actions ⌄` = the server actions of the ticket.
import { TicketCategoryValues, TicketChannelValues, TicketPriorityValues, TicketStatusValues, type AdminTicketDto } from '@djaber/shared';
import { ActionsMenu, FilterChips, Ltr, OpsKpiStrip, OpsKpiTile, Pill, SlaPill, type Column, type Tone } from '@djaber/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { opsKeys, useSupportStats, useTickets } from '@/features/admin-ops/api';
import { useDuration, userName } from '@/features/admin-ops/common';
import { ticketSla } from '@/features/admin-ops/logic';
import { NewTicketDialog } from '@/features/admin-ops/support-dialogs';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { ShortDate } from '@/features/admin/ui';
import { BoIdentity } from '@/features/backoffice/kit';
import { useBoRelationFilter } from '@/features/backoffice/relation-filter';
import { useRouter } from '@/i18n/navigation';
import { docRef } from '@/lib/format-message';
import { useT } from '@/lib/i18n';
import { filterText } from '@/lib/list-state';
import { useListState } from '@/lib/use-list-state';
import { useWsEvent } from '@/lib/ws';
import { useSupportRefresh } from './api';
import { BO_TICKETS_LIST, ticketHref } from './specs';
import { useTicketActions } from './ticket-actions';

export const TICKET_STATUS_TONE: Record<AdminTicketDto['status'], Tone> = { open: 'info', pending_customer: 'warning', resolved: 'success', closed: 'neutral' };
export const TICKET_PRIORITY_TONE: Record<AdminTicketDto['priority'], Tone> = { low: 'neutral', normal: 'neutral', high: 'warning', urgent: 'danger' };

/** « 2 H DE RETARD » / « RESTE 3 H » while the shop waits for an answer; nothing once answered or solved. */
export function TicketDelay({ ticket }: { ticket: AdminTicketDto }) {
  const t = useT();
  const duration = useDuration();
  const v = ticketSla(ticket);
  if (v.kind === 'done' || v.kind === 'waiting') return <span className="text-text-muted">—</span>;
  return <SlaPill kind={v.kind}>{t(v.kind === 'breached' ? 'bo.support.sla.late' : 'bo.support.sla.left', { duration: duration(v.minutes) })}</SlaPill>;
}

export function TicketsTab({ create, onCloseCreate }: { /** the header « + Nouveau ticket » was pressed */ create: boolean; onCloseCreate: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const router = useRouter();
  const duration = useDuration();
  const list = useListState(BO_TICKETS_LIST);
  const tickets = useTickets(list.apiQuery());
  const stats = useSupportStats();
  const refresh = useSupportRefresh();
  const actions = useTicketActions('list');
  const open = (id: string) => router.push(ticketHref(id));
  useWsEvent('tickets.queue', () => void refresh());
  useWsEvent<{ id: string }>('ticket.updated', (p) => {
    void qc.invalidateQueries({ queryKey: opsKeys.ticket(p.id) });
    void refresh();
  });

  // the sections of « Tous les filtres »: one per record a filter belongs to
  const g = useMemo(() => ({ ticket: t('bo.support.group.ticket'), shop: t('bo.support.group.shop'), people: t('bo.support.group.people'), incident: t('bo.support.group.incident') }), [t]);
  // the relations of a ticket, picked among the records
  const shop = useBoRelationFilter(list, { key: 'workspaceId', label: t('bo.support.col.shop'), entity: 'workspace' });
  const plan = useBoRelationFilter(list, { key: 'planId', label: t('bo.support.filter.plan'), entity: 'plan', multi: true });
  const openedBy = useBoRelationFilter(list, { key: 'userId', label: t('bo.support.filter.openedBy'), entity: 'user' });
  const assignedTo = useBoRelationFilter(list, { key: 'assigneeId', label: t('bo.support.ticket.assignee'), entity: 'admin' });
  const incident = useBoRelationFilter(list, { key: 'incidentId', label: t('bo.support.filter.incident'), entity: 'incident' });
  // « Assigné à »: a member of the team, or one of the two answers that name nobody — « Moi », « Non assigné »
  const assigneeId = filterText(list.state, 'assigneeId');
  const special = assigneeId === 'me' || assigneeId === 'none' ? assigneeId : null;
  const assignee: AdminFilter =
    assignedTo.kind !== 'custom'
      ? assignedTo
      : {
          ...assignedTo,
          chip: special ? t(`adminSupport.filter.assignee.${special}`) : assignedTo.chip,
          render: () => (
            <div className="flex flex-col gap-2" data-testid="bo-support-filter-assignee">
              <FilterChips
                label={t('bo.support.ticket.assignee')}
                options={(['me', 'none'] as const).map((v) => ({ value: v, label: t(`adminSupport.filter.assignee.${v}`) }))}
                value={special ? [special] : []}
                onChange={(v) => list.setFilter('assigneeId', v[0] ?? null)}
              />
              {assignedTo.render()}
            </div>
          ),
        };

  const quick: AdminFilter[] = useMemo(
    () => [
      { kind: 'multi', key: 'status', group: g.ticket, label: t('bo.support.col.state'), options: TicketStatusValues.map((v) => ({ value: v, label: t(`bo.support.status.${v}`) })) },
      { kind: 'multi', key: 'category', group: g.ticket, label: t('adminSupport.filter.category'), options: TicketCategoryValues.map((v) => ({ value: v, label: t(`adminSupport.category.${v}`) })) },
      { kind: 'toggle', key: 'slaBreached', group: g.ticket, label: t('bo.support.filter.late'), hint: t('bo.support.filter.late.hint') },
    ],
    [t, g],
  );
  const panel: AdminFilter[] = [
    { kind: 'multi', key: 'priority', group: g.ticket, label: t('adminSupport.filter.priority'), options: TicketPriorityValues.map((v) => ({ value: v, label: t(`adminSupport.priority.${v}`) })) },
    { kind: 'multi', key: 'channel', group: g.ticket, label: t('adminSupport.filter.channel'), options: TicketChannelValues.map((v) => ({ value: v, label: t(`adminSupport.channel.${v}`) })) },
    { kind: 'date', key: 'created', group: g.ticket, label: t('bo.support.filter.opened'), from: 'createdFrom', to: 'createdTo' },
    { ...shop, group: g.shop },
    { ...plan, group: g.shop },
    { ...openedBy, group: g.people },
    { ...assignee, group: g.people },
    { ...incident, group: g.incident },
  ];

  const columns: Column<AdminTicketDto>[] = [
    { key: 'number', header: t('adminSupport.col.number'), sortKey: 'number', hideable: false, cell: (r) => <Ltr className="whitespace-nowrap tabular-nums">{docRef(t, r.number)}</Ltr> },
    {
      key: 'subject',
      header: t('adminSupport.col.subject'),
      sortKey: 'subject',
      hideable: false,
      // the subject takes the width the other columns leave and truncates inside it
      className: 'w-full min-w-56 max-w-0',
      cell: (r) => (
        <span className="block" title={r.subject}>
          <span className="block truncate text-[14px] font-medium">{r.subject}</span>
          <span className="block truncate ts-label-micro uppercase text-text-muted">{[t(`adminSupport.category.${r.category}`), r.messages.length ? t('adminSupport.messages', { count: r.messages.length }) : null].filter(Boolean).join(' · ')}</span>
        </span>
      ),
    },
    {
      key: 'workspace',
      header: t('bo.support.col.shop'),
      sortKey: 'workspace',
      className: 'max-w-[240px]',
      // the logo of the shop, its name, then its offer and the person who opened the ticket
      cell: (r) =>
        r.workspace ? (
          <BoIdentity name={r.workspace.name} sub={[r.workspace.plan, userName(r.user)].filter(Boolean).join(' · ')} src={r.workspace.logoUrl} title={[r.workspace.name, r.workspace.plan, r.user.email].join(' · ')} />
        ) : (
          <BoIdentity name={userName(r.user) || r.user.email} sub={r.user.email} src={r.user.avatarUrl} />
        ),
    },
    { key: 'priority', header: t('bo.support.ticket.priority'), sortKey: 'priority', hideBelow: 'lg', cell: (r) => <Pill className="whitespace-nowrap" tone={TICKET_PRIORITY_TONE[r.priority]}>{t(`adminSupport.priority.${r.priority}`)}</Pill> },
    {
      key: 'assignee',
      header: t('bo.support.ticket.assignee'),
      hideBelow: '2xl',
      className: 'max-w-[180px]',
      cell: (r) => (r.assignee ? <BoIdentity name={userName(r.assignee)} src={r.assignee.avatarUrl} size={24} /> : <span className="text-text-muted">{t('adminSupport.filter.assignee.none')}</span>),
    },
    { key: 'sla', header: t('bo.support.col.delay'), sortKey: 'sla', cell: (r) => <TicketDelay ticket={r} /> },
    { key: 'status', header: t('bo.support.col.state'), sortKey: 'status', cell: (r) => <Pill className="whitespace-nowrap" tone={TICKET_STATUS_TONE[r.status]}>{t(`bo.support.status.${r.status}`)}</Pill> },
    { key: 'created', header: t('bo.support.col.opened'), sortKey: 'createdAt', hideBelow: '2xl', cell: (r) => <ShortDate iso={r.createdAt} /> },
  ];
  const menu = (r: AdminTicketDto) => <ActionsMenu label={t('action.actions')} heading={[docRef(t, r.number), r.workspace?.name].filter(Boolean).join(' · ')} actions={actions.menu(r)} />;

  const st = stats.data;
  const top = st?.topCategories.slice(0, 2) ?? [];
  const filtered = list.activeCount > 0 || list.state.q.trim().length >= 2;

  return (
    <div className="flex flex-col gap-3" data-testid="bo-support-tab-tickets">
      {stats.isError && !st ? null : (
        <OpsKpiStrip label={t('adminSupport.kpi.label')}>
          <OpsKpiTile data-testid="bo-support-kpi-open" context={st ? t('bo.support.kpi.late', { count: st.overSla }) : '…'} value={st ? st.open : '—'} unit={t('bo.support.kpi.open')} tone={st && st.overSla ? 'danger' : undefined} />
          <OpsKpiTile context={t('bo.support.kpi.firstAnswer.context')} value={st && st.medianFirstResponseMin !== null ? duration(st.medianFirstResponseMin) : '—'} unit={t('bo.support.kpi.firstAnswer')} />
          <OpsKpiTile context={t('bo.support.kpi.days30')} value={st ? `${st.solvedFirstExchangePct} %` : '—'} unit={t('bo.support.kpi.firstExchange')} />
          <OpsKpiTile context={t('bo.support.kpi.days30')} value={st && st.satisfactionAvg !== null ? `${(Math.round(st.satisfactionAvg * 10) / 10).toLocaleString('fr-FR')} / 5` : '—'} unit={t('adminSupport.kpi.satisfaction.unit')} />
          <OpsKpiTile context={t('bo.support.kpi.top')} value={top[0] ? t(`adminSupport.category.${top[0].category}`) : '—'} unit={top[0] ? [String(top[0].count), top[1] ? `${t(`adminSupport.category.${top[1].category}`)} ${top[1].count}` : null].filter(Boolean).join(' · ') : undefined} />
        </OpsKpiStrip>
      )}
      <AdminFilterBar list={list} search={t('bo.support.tickets.search')} quick={quick} panel={panel} count={tickets.data ? t('adminSupport.count', { count: tickets.data.total }) : undefined} />
      <AdminListBody<AdminTicketDto>
        testId="bo-support-tickets"
        filters={[...quick, ...panel]}
        query={tickets}
        list={{ ...list, filtered }}
        columns={columns}
        rowKey={(r) => r.id}
        label={t('bo.support.tab.tickets')}
        entity={t('adminSupport.entity')}
        empty={{ title: t('adminSupport.empty.all'), description: t('bo.support.tickets.empty.description') }}
        rowActions={menu}
        onRowClick={(r) => open(r.id)}
        card={(r) => (
          <button type="button" onClick={() => open(r.id)} className="flex w-full flex-col gap-1 px-3 py-3 text-start">
            <span className="flex items-center justify-between gap-2">
              <Ltr className="ts-label-meta text-text-muted">{docRef(t, r.number)}</Ltr>
              <span className="flex items-center gap-1.5">
                <TicketDelay ticket={r} />
                <Pill className="whitespace-nowrap" tone={TICKET_STATUS_TONE[r.status]}>{t(`bo.support.status.${r.status}`)}</Pill>
              </span>
            </span>
            <span className="truncate text-[14px]">{r.subject}</span>
            {r.workspace ? <BoIdentity name={r.workspace.name} src={r.workspace.logoUrl} size={20} /> : <span className="truncate ts-label-micro uppercase text-text-muted">—</span>}
          </button>
        )}
      />
      {actions.write.allowed ? <NewTicketDialog open={create} onClose={onCloseCreate} onCreated={(r) => open(r.id)} /> : null}
      {actions.dialogs}
    </div>
  );
}
