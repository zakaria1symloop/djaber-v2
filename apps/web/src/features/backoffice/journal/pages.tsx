'use client';
// /backoffice/journal — « Journal » of the new back office (docs/specs/15-back-office-v3.md §5.9; Figma BO-07
// `1133:46318`, BO-07b `1164:45580`, BO-07c `1164:46578`). ONE list on `GET /admin/audit-logs`: search, the filters of
// the frame on the row — the person who acted and the shop (both picked among the records), the action, the period, the
// switch « Dans une boutique par l'équipe » — and « Tous les filtres » in sections named after what a filter belongs to:
// who (person, role, origin), the shop, the action (action, object), the period. Sortable headers, everything in the URL.
// A row opens its detail in a side sheet (`?sheet=`). A line written by an administrator inside a shop (spec 15 §4)
// says so on the row and in its detail, with the reason of the session. The signed export is the existing job.
import type { AuditLogDto, BoJournalOptionsDto } from '@djaber/shared';
import { AUDIT_ACTOR_ROLES, AUDIT_ORIGINS } from '@djaber/shared';
import { Button, MonoChip, type Column } from '@djaber/ui';
import { useMemo, useState } from 'react';
import { useAdminGet, useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { useFormats } from '@/features/admin/ui';
import { BoIdentity, BoPage } from '@/features/backoffice/kit';
import { useBoRelationFilter } from '@/features/backoffice/relation-filter';
import { Link } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { filterList, filterText } from '@/lib/list-state';
import { useListState } from '@/lib/use-list-state';
import { actionLabel, actorName, JournalSheet, roleLabel } from './detail-sheet';
import { JournalExportDialog } from './export-dialog';
import { actionKey, actionTone, journalApiQuery, TEAM_ROLES } from './logic';
import { BO_JOURNAL_LIST, BO_JOURNAL_PERIODS } from './specs';

export function BoJournalPage() {
  const t = useT();
  const f = useFormats();
  const { can } = usePlatform();
  const list = useListState(BO_JOURNAL_LIST);
  const s = list.state;
  const query = useAdminList<AuditLogDto>('/admin/audit-logs', journalApiQuery(list.apiQuery()));
  const logged = useAdminGet<string[]>('/admin/audit-logs/actions');
  const options = useAdminGet<BoJournalOptionsDto>('/admin/bo/journal/options');
  const [exporting, setExporting] = useState(false);

  const wsId = filterText(s, 'workspaceId');
  const sessionId = filterText(s, 'impersonationSessionId');

  // the sections of « Tous les filtres »: who acted, in which shop, what was done, when
  const g = useMemo(() => ({ who: t('bo.journal.group.who'), shop: t('bo.journal.group.shop'), action: t('bo.journal.group.action'), period: t('bo.journal.group.period') }), [t]);
  // the two relations of a line, picked among the records: the person (an administrator or a member of a shop) and the shop
  const person = useBoRelationFilter(list, { key: 'actorId', label: t('bo.journal.filter.person'), entity: 'user' });
  const shop = useBoRelationFilter(list, { key: 'workspaceId', label: t('bo.journal.col.shop'), entity: 'workspace' });

  const actions = useMemo(
    () => [...(logged.data ?? [])].map((a) => ({ value: a, label: t.has(actionKey(a)) ? t(actionKey(a)) : a })).sort((a, b) => a.label.localeCompare(b.label, f.locale)),
    [t, f.locale, logged.data],
  );
  // the row of the frame (BO-07): Personne · Boutique · Action · Période · « Dans une boutique par l'équipe »
  const quick: AdminFilter[] = [
    { ...person, group: g.who },
    { ...shop, group: g.shop },
    { kind: 'multi', key: 'action', group: g.action, label: t('bo.journal.col.action'), options: actions },
    { kind: 'date', key: 'days', group: g.period, label: t('bo.journal.filter.period'), from: 'from', to: 'to' },
    { kind: 'toggle', key: 'inShop', group: g.who, label: t('bo.journal.filter.inShop'), hint: t('bo.journal.filter.inShop.hint') },
  ];

  const panel: AdminFilter[] = useMemo(
    () => [
      {
        kind: 'multi',
        key: 'actorRole',
        group: g.who,
        label: t('bo.journal.filter.role'),
        // a role of Djaber's team, or a role of a member in a shop: « Admin » exists in a shop only
        options: AUDIT_ACTOR_ROLES.map((r) => {
          const team = TEAM_ROLES.includes(r);
          return { value: r, label: `${t(team ? `enum.PlatformRole.${r}` : `enum.Membership.role.${r}`)} · ${t(team ? 'bo.journal.who.team' : 'bo.journal.who.shop')}` };
        }),
      },
      { kind: 'single', key: 'origin', group: g.who, label: t('bo.journal.filter.origin'), options: AUDIT_ORIGINS.map((o) => ({ value: o, label: t(`bo.journal.origin.${o}`) })) },
      { kind: 'multi', key: 'entity', group: g.action, label: t('bo.journal.filter.entity'), options: options.data?.entities ?? [] },
      { kind: 'single', key: 'period', group: g.period, label: t('bo.journal.filter.rolling'), options: BO_JOURNAL_PERIODS.map((p) => ({ value: p, label: t(`admin.audit.period.${p}`) })) },
      // « Les actions de cette session » narrowed the list: the chip says so and removes it
      ...(sessionId
        ? [
            {
              kind: 'custom' as const,
              key: 'impersonationSessionId',
              group: g.who,
              label: t('bo.journal.filter.session'),
              active: 1,
              chip: t('bo.journal.filter.sessionChip'),
              clear: () => list.setFilter('impersonationSessionId', null),
              render: () => <p className="max-w-xs ts-label-meta text-text-secondary">{t('bo.journal.filter.sessionHint')}</p>,
            },
          ]
        : []),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, g, options.data, sessionId],
  );

  const columns: Column<AuditLogDto>[] = [
    {
      key: 'at',
      header: t('bo.journal.col.when'),
      sortKey: 'at',
      hideable: false,
      cell: (r) => (
        <span className="whitespace-nowrap ts-label-meta text-text-secondary" dir="ltr">
          {f.shortTime(r.at)}
        </span>
      ),
    },
    {
      key: 'actor',
      header: t('bo.journal.col.who'),
      sortKey: 'actor',
      className: 'max-w-[200px]',
      cell: (r) => {
        const role = roleLabel(r, t);
        // a person: the photo, the name, the role held; the system, the AI and an API key have no picture
        return r.actor.id ? (
          <BoIdentity name={actorName(r, t)} sub={role ?? undefined} src={r.actor.avatarUrl} />
        ) : (
          <span className="flex min-w-0 flex-col">
            <span className="truncate">{actorName(r, t)}</span>
            {role ? <span className="truncate ts-label-micro uppercase text-text-muted">{role}</span> : null}
          </span>
        );
      },
    },
    {
      key: 'shop',
      header: t('bo.journal.col.shop'),
      hideBelow: 'lg',
      className: 'max-w-[200px]',
      cell: (r) =>
        r.target.workspace ? (
          <Link href={`/backoffice/shops/${r.target.workspace.id}`} className="block min-w-0 hover:underline" onClick={(e) => e.stopPropagation()}>
            <BoIdentity name={r.target.workspace.name} src={r.target.workspace.logoUrl} size={24} />
          </Link>
        ) : (
          <span className="text-text-muted">—</span>
        ),
    },
    {
      key: 'action',
      header: t('bo.journal.col.action'),
      sortKey: 'kind',
      className: 'max-w-[340px]',
      cell: (r) => {
        const session = r.context.impersonation ?? null;
        const inShop = !!r.context.impersonationSessionId;
        return (
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="flex min-w-0 flex-wrap items-center gap-1.5">
              {t.has(actionKey(r.action)) ? <span className="truncate">{actionLabel(r.action, t)}</span> : <MonoChip tone={actionTone(r.action)}>{r.action.toUpperCase()}</MonoChip>}
              {inShop ? (
                <span data-testid={`bo-journal-in-shop-${r.id}`} className="inline-flex">
                  <MonoChip tone="warning">{t('bo.journal.inShop.chip')}</MonoChip>
                </span>
              ) : null}
            </span>
            <span className="line-clamp-2 ts-label-micro uppercase text-text-muted" title={r.target.label}>
              {[inShop ? t(session ? `bo.journal.inShop.${session.mode}` : 'bo.journal.inShop.plain') : null, r.target.label].filter(Boolean).join(' · ')}
            </span>
          </span>
        );
      },
    },
    {
      key: 'reason',
      header: t('bo.journal.col.reason'),
      sortKey: 'reason',
      hideBelow: 'xl',
      className: 'max-w-[280px]',
      cell: (r) => {
        const own = r.reason;
        const ofSession = own ? null : (r.context.impersonation?.reason ?? null);
        return own || ofSession ? (
          <span className="flex min-w-0 flex-col">
            <span className="line-clamp-2" dir="auto" title={own ?? ofSession ?? undefined}>
              {own ?? ofSession}
            </span>
            {ofSession ? <span className="ts-label-micro uppercase text-text-muted">{t('bo.journal.reason.ofSession')}</span> : null}
          </span>
        ) : (
          <span className="text-text-muted">—</span>
        );
      },
    },
  ];

  const filters = [...quick, ...panel];
  return (
    <BoPage
      permission="admin.audit.read"
      eyebrow={t('bo.journal.eyebrow')}
      title={t('nav.bo.journal')}
      description={t('bo.journal.description')}
      testId="bo-journal"
      actions={
        can('admin.audit.export') ? (
          <Button onClick={() => setExporting(true)} data-testid="bo-journal-export-open">
            {t('admin.common.export')}
          </Button>
        ) : null
      }
    >
      <AdminFilterBar list={list} search={t('bo.journal.search')} quick={quick} panel={panel} count={query.data ? t('bo.journal.count', { count: query.data.total, countText: f.num(query.data.total) }) : undefined} />
      <AdminListBody
        testId="bo-journal-list"
        filters={filters}
        query={query}
        list={list}
        columns={columns}
        rowKey={(r) => r.id}
        label={t('nav.bo.journal')}
        entity={t('bo.journal.entity')}
        empty={{ title: t('bo.journal.empty.title'), description: t('bo.journal.empty.description') }}
        onRowClick={(r) => list.openSheet(r.id)}
        rowActions={(r) => (
          <Button
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              list.openSheet(r.id);
            }}
            data-testid={`bo-journal-view-${r.id}`}
          >
            {t('action.view')}
          </Button>
        )}
      />
      <JournalSheet id={s.sheet} onClose={() => list.openSheet(null)} onSession={(id) => list.set({ q: '', filters: { ...Object.fromEntries(Object.keys(s.filters).map((k) => [k, null])), impersonationSessionId: id }, sheet: null })} />
      <JournalExportDialog
        open={exporting}
        onClose={() => setExporting(false)}
        total={query.data?.total ?? null}
        filtered={s.q.trim().length >= 2 || Object.keys(s.filters).length > 0}
        filters={{
          from: filterText(s, 'from'),
          to: filterText(s, 'to'),
          period: filterText(s, 'period'),
          workspaceId: wsId,
          actorId: filterText(s, 'actorId'),
          origin: filterText(s, 'origin'),
          actorRole: filterList(s, 'actorRole'),
          inShop: s.filters.inShop === true,
          impersonationSessionId: sessionId,
          q: s.q.trim().length >= 2 ? s.q.trim() : '',
          action: filterList(s, 'action'),
          entity: filterList(s, 'entity'),
        }}
      />
    </BoPage>
  );
}
