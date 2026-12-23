'use client';
// /backoffice/shops/[id]?tab=journal — tab « Journal » (Figma BO-02k `1157:50386`): everything written in the audit log
// about this shop (`GET /admin/audit-logs?workspaceId=`): who, from where (the platform team, the shop, an automatic
// process), which action, on what. « Voir » opens the line in a side sheet (`?sheet=`) with the before / after.
import type { AdminWorkspaceDetailDto, AdminWorkspaceMemberDto, AuditLogDto, PlatformTeamDto } from '@djaber/shared';
import { CodeDiff, diffLines, FrameNote, ListSkeleton, Ltr, MonoChip, SideSheet, type Column } from '@djaber/ui';
import { useMemo } from 'react';
import { AdminQueryError } from '@/features/admin/admin-page';
import { useAdminGet, useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { fullName, useFormats } from '@/features/admin/ui';
import { useT, type TFunction } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { journalOrigin, type JournalOrigin } from './logic';
import { Line } from './parts';
import { BO_SHOP_JOURNAL_LIST } from './specs';

const ORIGIN_TONE: Record<JournalOrigin, 'warning' | 'info' | 'neutral'> = { admin: 'warning', shop: 'info', system: 'neutral' };
/** Colour family of an action slug (REF — Component sheet): destructive red, money green, changes amber, the rest blue. */
const tone = (a: string): 'danger' | 'success' | 'warning' | 'info' =>
  /suspend|block|delete|impersonation|unmask|release/.test(a) ? 'danger' : /credits|mark_paid|grant|payment/.test(a) ? 'success' : /update|change|publish|version|plan/.test(a) ? 'warning' : 'info';
const actorName = (r: AuditLogDto, t: TFunction) => (r.actor.type === 'system' ? t('admin.audit.system') : r.actor.name || '—');

export function ShopJournal({ ws }: { ws: AdminWorkspaceDetailDto }) {
  const t = useT();
  const f = useFormats();
  const list = useListState(BO_SHOP_JOURNAL_LIST);
  const s = list.state;
  const query = useAdminList<AuditLogDto>('/admin/audit-logs', list.apiQuery({ workspaceId: ws.id }));
  const members = useAdminList<AdminWorkspaceMemberDto>(`/admin/workspaces/${ws.id}/members`);
  const team = useAdminGet<PlatformTeamDto>('/admin/platform-members');
  const logged = useAdminGet<string[]>('/admin/audit-logs/actions');
  const detail = useAdminGet<AuditLogDto>(s.sheet ? `/admin/audit-logs/${s.sheet}` : null);

  const quick: AdminFilter[] = useMemo(() => {
    // who can have written in this shop's journal: its members and the platform team
    const people = new Map<string, string>();
    for (const m of members.data?.rows ?? []) people.set(m.userId, fullName(m) || m.email);
    for (const m of team.data?.members ?? []) if (!people.has(m.userId)) people.set(m.userId, `${fullName(m) || m.email} · ${t('bo.shops.journal.origin.admin')}`);
    return [
      { kind: 'single', key: 'actorId', label: t('bo.shops.journal.col.who'), options: [...people.entries()].map(([value, label]) => ({ value, label })) },
      { kind: 'multi', key: 'action', label: t('bo.shops.journal.filter.action'), options: [...(logged.data ?? [])].sort().map((a) => ({ value: a, label: a })) },
      { kind: 'single', key: 'impersonation', label: t('bo.shops.journal.filter.inShop'), options: (['only', 'exclude'] as const).map((v) => ({ value: v, label: t(`bo.shops.journal.filter.inShop.${v}`) })) },
      { kind: 'date', key: 'period', label: t('admin.subs.filter.period'), from: 'from', to: 'to' },
    ];
  }, [t, members.data, team.data, logged.data]);

  const origin = (r: AuditLogDto) => {
    const o = journalOrigin(r.actor.type);
    return <MonoChip tone={ORIGIN_TONE[o]}>{t(`bo.shops.journal.origin.${o}`)}</MonoChip>;
  };
  const columns: Column<AuditLogDto>[] = [
    { key: 'at', header: t('admin.audit.col.at'), sortKey: 'at', hideable: false, cell: (r) => <span className="whitespace-nowrap">{f.shortTime(r.at)}</span> },
    {
      key: 'actor',
      header: t('bo.shops.journal.col.who'),
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate">{actorName(r, t)}</span>
          {r.context.impersonationSessionId ? <span className="block ts-label-micro text-text-muted">{t('bo.shops.journal.inShop')}</span> : null}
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
      <AdminFilterBar list={list} search={t('bo.shops.journal.search')} quick={quick} count={query.data ? t('admin.common.count', { count: query.data.total }) : undefined} />
      <AdminListBody
        testId="bo-shop-journal-list"
        filters={quick}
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
