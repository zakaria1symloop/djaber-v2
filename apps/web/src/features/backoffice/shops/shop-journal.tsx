'use client';
// /backoffice/shops/[id]?tab=journal — tab « Journal » (Figma BO-02k `1157:50386`): everything written in the audit log
// about this shop (`GET /admin/audit-logs?workspaceId=`): who, from where (the platform team, the shop, an automatic
// process), which action, on what. « Voir » opens the line in a side sheet (`?sheet=`) with the before / after.
// Filters (owner's test of 23/12/2026): the row of the frame — Qui · Type d'action · Administrateurs seulement ·
// 📅 Période — where « Qui » picks a person among the members of the shop and Djaber's team (searched on the server);
// « Tous les filtres » adds the origin of a line and the sessions inside the shop, in sections.
import { AUDIT_ORIGINS, type AdminWorkspaceDetailDto, type AuditLogDto, type BoLookupOptionDto } from '@djaber/shared';
import { CodeDiff, diffLines, FilterCheckList, FrameNote, ListSkeleton, Ltr, MonoChip, SideSheet, type Column } from '@djaber/ui';
import { useMemo, useState } from 'react';
import { AdminQueryError } from '@/features/admin/admin-page';
import { useAdminGet, useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { useFormats } from '@/features/admin/ui';
import { useT, type TFunction } from '@/lib/i18n';
import { filterText } from '@/lib/list-state';
import { useListState, type ListController } from '@/lib/use-list-state';
import { BoThumb } from '../kit';
import { journalOrigin, type JournalOrigin } from './logic';
import { Line } from './parts';
import { BO_SHOP_JOURNAL_LIST } from './specs';

const ORIGIN_TONE: Record<JournalOrigin, 'warning' | 'info' | 'neutral'> = { admin: 'warning', shop: 'info', system: 'neutral' };
/** Colour family of an action slug (REF — Component sheet): destructive red, money green, changes amber, the rest blue. */
const tone = (a: string): 'danger' | 'success' | 'warning' | 'info' =>
  /suspend|block|delete|impersonation|unmask|release/.test(a) ? 'danger' : /credits|mark_paid|grant|payment/.test(a) ? 'success' : /update|change|publish|version|plan/.test(a) ? 'warning' : 'info';
const actorName = (r: AuditLogDto, t: TFunction) => (r.actor.type === 'system' ? t('admin.audit.system') : r.actor.name || '—');

/**
 * The people who can have written in this shop's journal: its members (`member` lookup of the shop, with their role) and
 * the members of Djaber's team (`admin` lookup), searched together as the administrator types. One person at a time.
 */
function WhoBody({ list, workspaceId }: { list: ListController; workspaceId: string }) {
  const t = useT();
  const [q, setQ] = useState('');
  const chosen = filterText(list.state, 'actorId');
  const typed: Record<string, string> = q.trim() ? { q: q.trim() } : {};
  const members = useAdminGet<BoLookupOptionDto[]>('/admin/bo/lookup/member', { ...typed, workspaceId });
  const admins = useAdminGet<BoLookupOptionDto[]>('/admin/bo/lookup/admin', { ...typed, ...(chosen ? { ids: chosen } : {}) });
  const role = (hint: string | null) => (hint && t.has(`enum.Membership.role.${hint}`) ? t(`enum.Membership.role.${hint}`) : hint);
  const seen = new Set<string>();
  const options = [
    ...(members.data ?? []).map((o) => ({ value: o.id, label: [o.label, role(o.hint)].filter(Boolean).join(' · ') })),
    ...(admins.data ?? []).map((o) => ({ value: o.id, label: `${o.label} · ${t('bo.shops.journal.who.team')}` })),
  ].filter((o) => (seen.has(o.value) ? false : !!seen.add(o.value)));
  return (
    <div className="flex w-72 max-w-full flex-col gap-1.5" data-testid="bo-relation-actorId">
      <FilterCheckList
        options={options}
        value={chosen ? [chosen] : []}
        // one person: the last one ticked replaces the previous one
        onChange={(next) => list.setFilter('actorId', next.filter((v) => v !== chosen).slice(-1)[0] ?? null)}
        searchPlaceholder={t('bo.filter.relation.search', { what: t('bo.shops.journal.col.who') })}
        onSearch={setQ}
        emptyLabel={members.isPending || admins.isPending ? t('bo.filter.relation.loading') : t('bo.filter.relation.none')}
        maxHeight={260}
      />
    </div>
  );
}

/** « Qui » — a filter by relation on the person who wrote the line (`actorId`); its chip reads the person's name. */
function useWhoFilter(list: ListController, workspaceId: string): AdminFilter {
  const t = useT();
  const chosen = filterText(list.state, 'actorId');
  const named = useAdminGet<BoLookupOptionDto[]>(chosen ? '/admin/bo/lookup/user' : null, { ids: chosen });
  return {
    kind: 'custom',
    key: 'actorId',
    label: t('bo.shops.journal.col.who'),
    render: () => <WhoBody list={list} workspaceId={workspaceId} />,
    active: chosen ? 1 : 0,
    chip: chosen ? (named.data?.find((o) => o.id === chosen)?.label ?? '…') : undefined,
    clear: () => list.setFilter('actorId', null),
  };
}

export function ShopJournal({ ws }: { ws: AdminWorkspaceDetailDto }) {
  const t = useT();
  const f = useFormats();
  const list = useListState(BO_SHOP_JOURNAL_LIST);
  const s = list.state;
  const query = useAdminList<AuditLogDto>('/admin/audit-logs', list.apiQuery({ workspaceId: ws.id }));
  const who = useWhoFilter(list, ws.id);
  const logged = useAdminGet<string[]>('/admin/audit-logs/actions');
  const detail = useAdminGet<AuditLogDto>(s.sheet ? `/admin/audit-logs/${s.sheet}` : null);

  const g = useMemo(() => ({ who: t('bo.shops.journal.col.who'), action: t('admin.audit.col.action') }), [t]);
  const quick: AdminFilter[] = [
    { ...who, group: g.who },
    { kind: 'multi', key: 'action', group: g.action, label: t('bo.shops.journal.filter.action'), options: [...(logged.data ?? [])].sort().map((a) => ({ value: a, label: a })) },
    { kind: 'toggle', key: 'adminOnly', group: g.who, label: t('bo.shops.journal.filter.adminOnly'), hint: t('bo.shops.journal.filter.adminOnly.hint') },
    { kind: 'date', key: 'period', group: g.action, label: t('admin.subs.filter.period'), from: 'from', to: 'to' },
  ];
  const panel: AdminFilter[] = [
    { kind: 'single', key: 'origin', group: g.who, label: t('bo.shops.journal.col.origin'), options: AUDIT_ORIGINS.map((o) => ({ value: o, label: t(`bo.journal.origin.${o}`) })) },
    { kind: 'single', key: 'impersonation', group: g.who, label: t('bo.shops.journal.filter.inShop'), options: (['only', 'exclude'] as const).map((v) => ({ value: v, label: t(`bo.shops.journal.filter.inShop.${v}`) })) },
  ];

  const origin = (r: AuditLogDto) => {
    const o = journalOrigin(r.actor.type);
    return <MonoChip tone={ORIGIN_TONE[o]}>{t(`bo.shops.journal.origin.${o}`)}</MonoChip>;
  };
  const columns: Column<AuditLogDto>[] = [
    { key: 'at', header: t('admin.audit.col.at'), sortKey: 'at', hideable: false, cell: (r) => <span className="whitespace-nowrap">{f.shortTime(r.at)}</span> },
    {
      key: 'actor',
      header: t('bo.shops.journal.col.who'),
      className: 'max-w-[260px]',
      // a person shows with their photo (initials without one); the system, the AI and an API key have no picture
      cell: (r) => (
        <span className="flex min-w-0 items-center gap-2">
          {r.actor.id && (r.actor.type === 'user' || r.actor.type === 'admin') ? <BoThumb src={r.actor.avatarUrl} name={actorName(r, t)} size={24} /> : null}
          <span className="block min-w-0">
            <span className="block truncate">{actorName(r, t)}</span>
            {r.context.impersonationSessionId ? <span className="block ts-label-micro text-text-muted">{t('bo.shops.journal.inShop')}</span> : null}
          </span>
        </span>
      ),
    },
    { key: 'origin', header: t('bo.shops.journal.col.origin'), cell: origin },
    { key: 'action', header: t('admin.audit.col.action'), cell: (r) => <MonoChip tone={tone(r.action)}>{r.action.toUpperCase()}</MonoChip> },
    {
      key: 'detail',
      header: t('bo.shops.journal.col.detail'),
      hideBelow: 'lg',
      className: 'max-w-[360px]',
      cell: (r) => (
        <span className="line-clamp-2" title={[r.target.label, r.reason].filter(Boolean).join(' · ')}>
          {[r.target.label, r.reason].filter(Boolean).join(' · ') || '—'}
        </span>
      ),
    },
  ];
  const d = detail.data;

  return (
    <div className="flex flex-col gap-3" data-testid="bo-shop-tab-journal">
      <AdminFilterBar list={list} search={t('bo.shops.journal.search')} quick={quick} panel={panel} count={query.data ? t('admin.common.count', { count: query.data.total }) : undefined} />
      <AdminListBody
        testId="bo-shop-journal-list"
        filters={[...quick, ...panel]}
        query={query}
        list={list}
        columns={columns}
        rowKey={(r) => r.id}
        label={t('nav.bo.journal')}
        entity={t('admin.audit.entity')}
        empty={{ title: t('admin.ws.empty.audit') }}
        onRowClick={(r) => list.openSheet(r.id)}
        rowActions={(r) => (
          <button type="button" className="ts-label-meta text-accent-inbound hover:underline" onClick={(e) => { e.stopPropagation(); list.openSheet(r.id); }} data-testid={`bo-shop-journal-view-${r.id}`}>
            {t('action.view')}
          </button>
        )}
      />
      <SideSheet
        open={!!s.sheet}
        onClose={() => list.openSheet(null)}
        title={d ? d.action.toUpperCase() : detail.isError ? t('state.detail.notFound.title') : t('common.loading')}
        subtitle={d ? <span>{f.dateTime(d.at)}</span> : undefined}
        width={460}
        closeLabel={t('action.close')}
      >
        {!s.sheet ? null : detail.isPending ? (
          <ListSkeleton rows={4} columns={2} label={t('common.loading')} />
        ) : detail.isError || !d ? (
          <AdminQueryError error={detail.error} onRetry={() => void detail.refetch()} />
        ) : (
          <div className="flex flex-col gap-4" data-testid="bo-shop-journal-detail">
            <dl className="flex flex-col gap-3">
              <Line label={t('bo.shops.journal.col.who')}>
                {actorName(d, t)}
                {d.actor.role ? <span className="text-text-secondary"> · {t.has(`enum.PlatformRole.${d.actor.role}`) ? t(`enum.PlatformRole.${d.actor.role}`) : t.has(`enum.Membership.role.${d.actor.role}`) ? t(`enum.Membership.role.${d.actor.role}`) : d.actor.role}</span> : null}
              </Line>
              <Line label={t('bo.shops.journal.col.origin')}>{origin(d)}</Line>
              <Line label={t('admin.audit.col.target')}>{d.target.label || '—'}</Line>
              <Line label={t('admin.audit.col.reason')}>{d.reason ?? '—'}</Line>
              <Line label={t('admin.audit.col.context')}>
                <Ltr>{[d.context.ip, d.context.twoFactor ? t('admin.audit.detail.session2fa') : null].filter(Boolean).join(' · ') || '—'}</Ltr>
              </Line>
            </dl>
            <CodeDiff beforeLabel={t('admin.audit.detail.before')} afterLabel={t('admin.audit.detail.after')} empty={t('admin.audit.detail.noDiff')} lines={diffLines(d.before, d.after)} />
            <FrameNote>{t('bo.shops.journal.note')}</FrameNote>
          </div>
        )}
      </SideSheet>
    </div>
  );
}
