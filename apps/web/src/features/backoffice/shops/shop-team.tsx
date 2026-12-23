'use client';
// /backoffice/shops/[id]?tab=team — tab « Équipe & accès » (Figma BO-02g `1157:47401`): the people of the shop, on
// `GET /admin/users?workspaceId=` (so each row carries the account actions the API offers), with the same account dialogs
// as the « Comptes » tab. The platform never reads a password and does not invite or remove members: the owner does.
// Columns of the frame: PERSONNE (photo) · RÔLE · E-MAIL · 2FA · DERNIÈRE CONNEXION · APPAREILS · ÉTAT.
import type { AdminUserRowDto, AdminWorkspaceDetailDto, AdminWorkspaceMemberDto } from '@djaber/shared';
import { ActionsMenu, type Column } from '@djaber/ui';
import { useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { fullName, useFormats } from '@/features/admin/ui';
import { useUserActions } from '@/features/admin/users/actions';
import { UserSheet } from '@/features/admin/users/sheet';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { BoThumb } from '../kit';
import { accountMenu, accountStatus, useAccountColumns, useAccountFilters } from './accounts-tab';
import { roleIn } from './logic';
import { Line, Panel, Tiles } from './parts';
import { BO_SHOP_TEAM_LIST } from './specs';

export function ShopTeam({ ws }: { ws: AdminWorkspaceDetailDto }) {
  const t = useT();
  const f = useFormats();
  const list = useListState(BO_SHOP_TEAM_LIST);
  const query = useAdminList<AdminUserRowDto>('/admin/users', list.apiQuery({ workspaceId: ws.id }));
  // every member in one answer: the figures of the tiles do not follow the filters of the table
  const members = useAdminList<AdminWorkspaceMemberDto>(`/admin/workspaces/${ws.id}/members`);
  const actions = useUserActions({ openSheet: (id) => list.openSheet(id) });
  const filters = useAccountFilters();
  const cols = useAccountColumns();
  const all = members.data?.rows ?? null;
  const quick: AdminFilter[] = [filters.role, filters.verified, filters.totp, filters.status, filters.lastLogin];

  const columns: Column<AdminUserRowDto>[] = [
    cols.person,
    {
      key: 'role',
      header: t('bo.shops.col.role'),
      cell: (u) => {
        const role = roleIn(u.workspaces, ws.id);
        const readOnly = all?.find((m) => m.userId === u.id)?.readOnly;
        return role ? [t(`enum.Membership.role.${role}`), readOnly ? t('bo.shops.team.readOnly') : null].filter(Boolean).join(' · ') : '—';
      },
    },
    cols.verified,
    cols.totp,
    cols.lastLogin,
    cols.devices,
    cols.status,
  ];
  const items = (u: AdminUserRowDto, o: { sheet?: boolean } = {}) => accountMenu(actions.menu(u, o), t);
  const menu = (u: AdminUserRowDto) => {
    const role = roleIn(u.workspaces, ws.id);
    return <ActionsMenu label={t('action.actions')} heading={[fullName(u) || u.email, role ? t(`enum.Membership.role.${role}`) : null, t(`admin.users.status.${accountStatus(u)}`)].filter(Boolean).join(' · ')} actions={items(u)} />;
  };

  return (
    <div className="flex flex-col gap-4" data-testid="bo-shop-tab-team">
      <Tiles
        testId="bo-shop-team-tiles"
        tiles={[
          { key: 'members', label: t('bo.shops.tile.members'), value: f.num(ws.counts.members) },
          { key: 'totp', label: t('bo.shops.filter.totp'), value: all ? `${f.num(all.filter((m) => m.totpEnabled).length)} / ${f.num(all.length)}` : '—' },
        ]}
      />
      <AdminFilterBar list={list} search={t('bo.shops.accounts.search')} quick={quick} count={query.data ? t('bo.shops.accounts.count', { count: query.data.total }) : undefined} />
      <AdminListBody
        testId="bo-shop-team-list"
        filters={quick}
        query={query}
        list={list}
        columns={columns}
        rowKey={(u) => u.id}
        label={t('bo.shops.tab.team')}
        entity={t('bo.shops.accounts.entity')}
        empty={{ title: t('admin.ws.empty.members') }}
        rowActions={menu}
        onRowClick={(u) => list.openSheet(u.id)}
        card={(u) => (
          <div className="flex items-center gap-3 px-3 py-3">
            <BoThumb src={u.avatarUrl} name={fullName(u) || u.email} />
            <button type="button" onClick={() => list.openSheet(u.id)} className="min-w-0 flex-1 text-start">
              <span className="block truncate font-medium">{fullName(u) || '—'}</span>
              <span className="block truncate ts-label-meta text-text-muted" dir="ltr">
                {u.email}
              </span>
            </button>
            {menu(u)}
          </div>
        )}
      />
      <Panel title={t('bo.shops.team.rules.title')} testId="bo-shop-team-rules">
        <dl className="flex flex-col gap-3">
          <Line label={t('bo.shops.team.rules.passwords')}>{t('bo.shops.team.rules.passwordsText')}</Line>
          <Line label={t('bo.shops.team.rules.roles')}>{t('bo.shops.team.rules.rolesText')}</Line>
        </dl>
      </Panel>
      <UserSheet id={list.state.sheet} onClose={() => list.openSheet(null)} menu={(u) => items(u, { sheet: true })} onAction={(a, u) => actions.open(a, u)} />
      {actions.dialogs}
    </div>
  );
}
