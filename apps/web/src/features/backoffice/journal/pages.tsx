'use client';
// /backoffice/journal — « Journal » of the new back office (docs/specs/15-back-office-v3.md §5.9; Figma BO-07
// `1133:46318`, BO-07b `1164:45580`, BO-07c `1164:46578`). ONE list on `GET /admin/audit-logs`: search, quick filters by
// relation (who, shop, action, origin, period), the « Filtres » panel (object, days), sortable headers, everything in the
// URL. A row opens its detail in a side sheet (`?sheet=`). A line written by an administrator inside a shop (spec 15 §4)
// says so on the row and in its detail, with the reason of the session. The signed export is the existing job.
import type { AdminWorkspaceMemberDto, AuditLogDto, BoJournalOptionsDto, PlatformTeamDto } from '@djaber/shared';
import { AUDIT_ORIGINS } from '@djaber/shared';
import { Button, MonoChip, type Column } from '@djaber/ui';
import { useMemo, useState } from 'react';
import { useAdminGet, useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { WorkspacePicker } from '@/features/admin/pickers';
import { usePlatform } from '@/features/admin/platform';
import { fullName, useFormats } from '@/features/admin/ui';
import { BoPage } from '@/features/backoffice/kit';
import { Link } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { filterList, filterText } from '@/lib/list-state';
import { useListState } from '@/lib/use-list-state';
import { actionLabel, actorName, JournalSheet, roleLabel } from './detail-sheet';
import { JournalExportDialog } from './export-dialog';
import { actionKey, actionTone } from './logic';
import { BO_JOURNAL_LIST, BO_JOURNAL_PERIODS } from './specs';

/** Names of the shops met on the screen: the chip of the « Boutique » filter reads a name, not an identifier. */
const shopNames = new Map<string, string>();

export function BoJournalPage() {
  const t = useT();
  const f = useFormats();
  const { can } = usePlatform();
  const list = useListState(BO_JOURNAL_LIST);
  const s = list.state;
  const query = useAdminList<AuditLogDto>('/admin/audit-logs', list.apiQuery());
  const team = useAdminGet<PlatformTeamDto>('/admin/platform-members');
  const logged = useAdminGet<string[]>('/admin/audit-logs/actions');
  const options = useAdminGet<BoJournalOptionsDto>('/admin/bo/journal/options');
  const [exporting, setExporting] = useState(false);

  const rows = query.data?.rows ?? [];
  for (const r of rows) if (r.target.workspace) shopNames.set(r.target.workspace.id, r.target.workspace.name);
  const wsId = filterText(s, 'workspaceId');
  const wsName = wsId ? shopNames.get(wsId) : undefined;
  const sessionId = filterText(s, 'impersonationSessionId');
  // « Qui » offers Djaber's team, and the members of the shop once a shop is chosen
  const members = useAdminList<AdminWorkspaceMemberDto>(`/admin/workspaces/${wsId}/members`, undefined, { enabled: !!wsId && can('admin.workspaces.read') });

  const quick: AdminFilter[] = useMemo(() => {
    const people = new Map<string, string>();
    for (const m of team.data?.members ?? []) people.set(m.userId, `${fullName(m) || m.email} · ${t('bo.journal.who.team')}`);
    for (const m of wsId ? (members.data?.rows ?? []) : []) if (!people.has(m.userId)) people.set(m.userId, `${fullName(m) || m.email} · ${t('bo.journal.who.shop')}`);
    const actions = [...(logged.data ?? [])].map((a) => ({ value: a, label: t.has(actionKey(a)) ? t(actionKey(a)) : a })).sort((a, b) => a.label.localeCompare(b.label, f.locale));
    return [
      { kind: 'single', key: 'actorId', label: t('bo.journal.col.who'), options: [...people.entries()].map(([value, label]) => ({ value, label })) },
      {
        kind: 'custom',
        key: 'workspaceId',
        label: t('bo.journal.col.shop'),
        active: wsId ? 1 : 0,
        chip: wsName ?? wsId.slice(0, 8),
        // a person of the shop that is left is no longer an option
        clear: () => list.setFilters({ workspaceId: null }),
        render: () => (
          <WorkspacePicker
            value={wsId || null}
            initialLabel={wsName}
            onChange={(id, w) => {
              if (w) shopNames.set(w.id, w.name);
              list.setFilter('workspaceId', id);
            }}
          />
        ),
      },
      { kind: 'multi', key: 'action', label: t('bo.journal.col.action'), options: actions },
      { kind: 'single', key: 'origin', label: t('bo.journal.filter.origin'), options: AUDIT_ORIGINS.map((o) => ({ value: o, label: t(`bo.journal.origin.${o}`) })) },
      { kind: 'single', key: 'period', label: t('bo.journal.filter.period'), options: BO_JOURNAL_PERIODS.map((p) => ({ value: p, label: t(`admin.audit.period.${p}`) })) },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, f.locale, team.data, members.data, logged.data, wsId, wsName]);

  const panel: AdminFilter[] = useMemo(
    () => [
      { kind: 'multi', key: 'entity', label: t('bo.journal.filter.entity'), options: options.data?.entities ?? [] },
      { kind: 'date', key: 'days', label: t('bo.journal.filter.days'), from: 'from', to: 'to' },
      // « Les actions de cette session » narrowed the list: the chip says so and removes it
      ...(sessionId
        ? [
            {
              kind: 'custom' as const,
              key: 'impersonationSessionId',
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
    [t, options.data, sessionId],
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
        return (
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
          <Link href={`/backoffice/shops/${r.target.workspace.id}`} className="block truncate hover:underline" onClick={(e) => e.stopPropagation()}>
            {r.target.workspace.name}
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
          impersonationSessionId: sessionId,
          q: s.q.trim().length >= 2 ? s.q.trim() : '',
          action: filterList(s, 'action'),
          entity: filterList(s, 'entity'),
        }}
      />
    </BoPage>
  );
}
