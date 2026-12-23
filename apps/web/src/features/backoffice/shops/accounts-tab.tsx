'use client';
// /backoffice/shops?tab=accounts — tab « Comptes » (Figma BO-02d `1155:46380`): the accounts of the people who work in the
// shops, on `GET /admin/users`. Actions on an account: resend the verification e-mail, send a new-password link, disable
// 2FA, close the sessions, block / unblock, schedule the deletion. The platform role is NOT here (Configuration › Équipe).
// Filters (owner's test of 23/12/2026): the row of the frame — Boutique · Rôle · E-mail vérifié · Double authentification ·
// État · Dernière connexion — where « Boutique » picks a shop among the shops (`GET /admin/bo/lookup/workspace`);
// « Tous les filtres » lists them in sections. The first cell shows the photo of the person.
import type { AdminUserRowDto } from '@djaber/shared';
import { ActionsMenu, type Column, type MenuAction } from '@djaber/ui';
import { useMemo } from 'react';
import { useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { AdminPill, fullName, useFormats } from '@/features/admin/ui';
import { useUserActions } from '@/features/admin/users/actions';
import { UserSheet } from '@/features/admin/users/sheet';
import { Link, useRouter } from '@/i18n/navigation';
import { useT, type TFunction } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { BoThumb } from '../kit';
import { useBoRelationFilter } from '../relation-filter';
import { shopHref } from './shops-tab';
import { BO_ACCOUNTS_LIST } from './specs';

const STATUS = ['active', 'blocked', 'unverified', 'deletion_scheduled'] as const;
const LAST_LOGIN = ['7d', '30d', '90d', 'over90d', 'never'] as const;
const ROLES = ['owner', 'admin', 'operator'] as const;

/** Wording of the frame for the account actions (the keys and the dialogs are the existing ones). */
const LABELS: Record<string, string> = {
  open: 'bo.shops.accounts.action.open',
  reset_password: 'bo.shops.accounts.action.resetPassword',
  disable_2fa: 'bo.shops.accounts.action.disable2fa',
  revoke_sessions: 'bo.shops.accounts.action.revokeSessions',
  block: 'bo.shops.accounts.action.block',
  unblock: 'bo.shops.accounts.action.unblock',
  schedule_deletion: 'bo.shops.accounts.action.delete',
};

/**
 * The account menu of this area: the items of the existing account actions, without the platform role (it belongs to
 * Configuration › Équipe), in the words of the frame.
 */
export const accountMenu = (items: MenuAction[], t: TFunction): MenuAction[] =>
  items.filter((i) => i.key !== 'promote').map((i) => (LABELS[i.key] ? { ...i, label: t(LABELS[i.key]!) } : i));

/** The status shown for an account: an active account whose e-mail is not verified reads « non vérifié ». */
export const accountStatus = (u: Pick<AdminUserRowDto, 'status' | 'emailVerified'>) => (u.status === 'active' && !u.emailVerified ? 'unverified' : u.status);

/**
 * Filters shared by the accounts list and by the team list of one shop, each in its section of « Tous les filtres »:
 * « Boutique » (the role held in a shop), « Sécurité » (e-mail verified, two-step sign-in), « Compte » (state, last sign-in).
 */
export function useAccountFilters(): { role: AdminFilter; verified: AdminFilter; totp: AdminFilter; status: AdminFilter; lastLogin: AdminFilter } {
  const t = useT();
  return useMemo(() => {
    const g = { shop: t('bo.shops.group.shop'), security: t('bo.shops.group.security'), account: t('bo.shops.group.account') };
    const yesNo = [
      { value: 'true', label: t('admin.common.yes') },
      { value: 'false', label: t('admin.common.no') },
    ];
    return {
      role: { kind: 'multi', key: 'memberRole', group: g.shop, label: t('bo.shops.col.role'), options: ROLES.map((r) => ({ value: r, label: t(`enum.Membership.role.${r}`) })) },
      verified: { kind: 'single', key: 'emailVerified', group: g.security, label: t('admin.users.filter.verified'), options: yesNo },
      totp: { kind: 'single', key: 'totpEnabled', group: g.security, label: t('bo.shops.filter.totp'), options: yesNo },
      status: { kind: 'multi', key: 'status', group: g.account, label: t('bo.shops.col.state'), options: STATUS.map((v) => ({ value: v, label: t(`admin.users.status.${v}`) })) },
      lastLogin: { kind: 'single', key: 'lastLogin', group: g.account, label: t('admin.users.filter.lastLogin'), options: LAST_LOGIN.map((v) => ({ value: v, label: t(`admin.users.lastLogin.${v}`) })) },
    };
  }, [t]);
}

/** Columns shared by the accounts list and the team list: the person (photo, name, e-mail), e-mail verified, 2FA, last connection, devices, state. */
export function useAccountColumns(): { person: Column<AdminUserRowDto>; verified: Column<AdminUserRowDto>; totp: Column<AdminUserRowDto>; lastLogin: Column<AdminUserRowDto>; devices: Column<AdminUserRowDto>; status: Column<AdminUserRowDto> } {
  const t = useT();
  const f = useFormats();
  return {
    person: {
      key: 'name',
      header: t('bo.shops.col.person'),
      sortKey: 'name',
      hideable: false,
      className: 'max-w-[260px]',
      cell: (u) => (
        <span className="flex min-w-0 items-center gap-2.5" title={`${fullName(u)} · ${u.email}`}>
          <BoThumb src={u.avatarUrl} name={fullName(u) || u.email} />
          <span className="block min-w-0">
            <span className="block truncate text-[14px] font-medium">{fullName(u) || '—'}</span>
            <span className="block truncate ts-label-micro text-text-muted" dir="ltr">
              {u.email}
            </span>
          </span>
        </span>
      ),
    },
    verified: {
      key: 'emailVerified',
      header: t('admin.users.col.email'),
      sortKey: 'emailVerified',
      cell: (u) => (
        <AdminPill group="User.status" value={u.emailVerified ? 'active' : 'unverified'}>
          {u.emailVerified ? t('bo.shops.accounts.verified') : t('admin.users.status.unverified')}
        </AdminPill>
      ),
    },
    totp: {
      key: 'totpEnabled',
      header: t('bo.shops.col.totp'),
      sortKey: 'totpEnabled',
      hideBelow: 'lg',
      cell: (u) => (u.totpEnabled ? <AdminPill group="User.status" value="active">{t('bo.shops.accounts.totpOn')}</AdminPill> : <span className="ts-label-micro uppercase text-text-muted">{t('admin.common.no')}</span>),
    },
    lastLogin: {
      key: 'lastLoginAt',
      header: t('admin.users.col.lastLogin'),
      sortKey: 'lastLoginAt',
      hideBelow: 'lg',
      cell: (u) => (
        <span className="whitespace-nowrap text-text-secondary" title={u.lastLoginAt ? f.dateTime(u.lastLoginAt) : undefined}>
          {u.lastLoginAt ? `${f.ago(u.lastLoginAt)}${u.lastSeenPlatform ? ` · ${u.lastSeenPlatform}` : ''}` : t('admin.users.lastLogin.never')}
        </span>
      ),
    },
    // BO-02g « Appareils »: the sessions the person has open today — a browser or a phone each
    devices: {
      key: 'devices',
      header: t('bo.shops.col.devices'),
      align: 'end',
      hideBelow: 'xl',
      cell: (u) =>
        u.openSessions === undefined ? (
          <span className="text-text-muted">—</span>
        ) : (
          <span className="whitespace-nowrap tabular-nums" title={t('bo.shops.team.devicesHint')}>
            {f.num(u.openSessions)}
          </span>
        ),
    },
    status: {
      key: 'status',
      header: t('bo.shops.col.state'),
      sortKey: 'status',
      cell: (u) => (
        <AdminPill group="User.status" value={accountStatus(u)}>
          {t(`admin.users.status.${accountStatus(u)}`)}
        </AdminPill>
      ),
    },
  };
}

export function AccountsTab() {
  const t = useT();
  const router = useRouter();
  const list = useListState(BO_ACCOUNTS_LIST);
  const s = list.state;
  const query = useAdminList<AdminUserRowDto>('/admin/users', list.apiQuery());
  const actions = useUserActions({ openSheet: (id) => list.openSheet(id) });
  const filters = useAccountFilters();
  const cols = useAccountColumns();
  // « Boutique »: the shop the person works in, picked among the shops (its name is read back from its id)
  const shop = useBoRelationFilter(list, { key: 'workspaceId', label: t('bo.shops.col.shop'), entity: 'workspace' });

  const quick: AdminFilter[] = [
    { ...shop, group: t('bo.shops.group.shop') },
    filters.role,
    filters.verified,
    filters.totp,
    filters.status,
    filters.lastLogin,
  ];

  const columns: Column<AdminUserRowDto>[] = [
    cols.person,
    {
      key: 'shops',
      header: t('bo.shops.col.shop'),
      className: 'max-w-[220px]',
      cell: (u) =>
        u.workspaces.length ? (
          <span className="flex min-w-0 flex-col">
            {u.workspaces.map((w) => (
              <Link key={w.id} href={shopHref(w.id)} onClick={(e) => e.stopPropagation()} className="truncate hover:underline" title={w.name}>
                {w.name}
              </Link>
            ))}
          </span>
        ) : (
          <span className="text-text-muted">—</span>
        ),
    },
    {
      key: 'role',
      header: t('bo.shops.col.role'),
      cell: (u) => (u.workspaces.length ? <span className="flex flex-col">{u.workspaces.map((w) => <span key={w.id}>{t(`enum.Membership.role.${w.role}`)}</span>)}</span> : <span className="text-text-muted">—</span>),
    },
    cols.verified,
    cols.totp,
    cols.lastLogin,
    cols.status,
  ];

  const items = (u: AdminUserRowDto, o: { sheet?: boolean } = {}): MenuAction[] => [
    ...u.workspaces.map((w) => ({ key: `shop-${w.id}`, label: t('bo.shops.accounts.action.viewShop', { name: w.name }), onSelect: () => router.push(shopHref(w.id)) })),
    ...accountMenu(actions.menu(u, o), t),
  ];
  const menu = (u: AdminUserRowDto) => (
    <ActionsMenu label={t('action.actions')} heading={[fullName(u) || u.email, u.workspaces[0]?.name, t(`admin.users.status.${accountStatus(u)}`)].filter(Boolean).join(' · ')} actions={items(u)} />
  );

  return (
    <div className="flex flex-col gap-3" data-testid="bo-shops-tab-accounts">
      <AdminFilterBar list={list} search={t('bo.shops.accounts.search')} quick={quick} count={query.data ? t('bo.shops.accounts.count', { count: query.data.total }) : undefined} />
      <AdminListBody
        testId="bo-accounts-list"
        filters={quick}
        query={query}
        list={list}
        columns={columns}
        rowKey={(u) => u.id}
        label={t('bo.shops.tab.accounts')}
        entity={t('bo.shops.accounts.entity')}
        empty={{ title: t('bo.shops.accounts.empty') }}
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
      <UserSheet id={s.sheet} onClose={() => list.openSheet(null)} menu={(u) => items(u, { sheet: true })} onAction={(a, u) => actions.open(a, u)} />
      {actions.dialogs}
    </div>
  );
}
