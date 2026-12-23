'use client';
// Area « Boutiques » of the new back office (docs/specs/15-back-office-v3.md §5.2).
// `/backoffice/shops` → `BoShopsPage`: tabs « Boutiques | Comptes » (`?tab=accounts`), one list each.
// `/backoffice/shops/[id]` → `BoShopPage`: the record of one shop as a page with tabs (`./shop-page`).
import type { AdminUserRowDto, AdminWorkspaceRowDto } from '@djaber/shared';
import { Button } from '@djaber/ui';
import { useMemo, useState } from 'react';
import { useAdminList } from '@/features/admin/api';
import { usePlatform } from '@/features/admin/platform';
import { CreateWorkspaceDialog } from '@/features/admin/workspaces/dialogs';
import { useRouter } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { BoPage, BoTabs, useBoTab, type BoTab } from '../kit';
import { AccountsTab } from './accounts-tab';
import { monthStartDay } from './logic';
import { useShopActions } from './shop-actions';
import { ShopRecordPage } from './shop-page';
import { shopHref, ShopsTab } from './shops-tab';
import { SHOPS_TABS, type ShopsTab as ShopsTabKey } from './specs';

/** Totals of the header: each is the `meta.total` of the list itself, asked for one row. */
function useTotals(accounts: boolean) {
  const monthStart = useMemo(() => monthStartDay(new Date()), []);
  const one = { pageSize: 1 };
  const shops = useAdminList<AdminWorkspaceRowDto>('/admin/workspaces', one);
  const created = useAdminList<AdminWorkspaceRowDto>('/admin/workspaces', { ...one, createdFrom: monthStart });
  const users = useAdminList<AdminUserRowDto>('/admin/users', one, { enabled: accounts });
  const unverified = useAdminList<AdminUserRowDto>('/admin/users', { ...one, emailVerified: false }, { enabled: accounts });
  const blocked = useAdminList<AdminUserRowDto>('/admin/users', { ...one, status: 'blocked' }, { enabled: accounts });
  const total = (q: { data?: { total: number } }) => q.data?.total ?? null;
  return { shops: total(shops), created: total(created), accounts: total(users), unverified: total(unverified), blocked: total(blocked) };
}

export function BoShopsPage() {
  const t = useT();
  const router = useRouter();
  const { can } = usePlatform();
  const canAccounts = can('admin.users.read');
  const canCreate = can('admin.workspaces.write');
  const [tab, setTab] = useBoTab(SHOPS_TABS);
  const current: ShopsTabKey = tab === 'accounts' && canAccounts ? 'accounts' : 'shops';
  const totals = useTotals(canAccounts);
  const actions = useShopActions({ onOpen: (id) => router.push(shopHref(id)) });
  const [create, setCreate] = useState(false);

  const tabs: BoTab<ShopsTabKey>[] = [
    { key: 'shops', label: t('nav.bo.shops'), count: totals.shops },
    { key: 'accounts', label: t('bo.shops.tab.accounts'), count: totals.accounts, permission: 'admin.users.read' },
  ];
  const description =
    current === 'accounts'
      ? totals.accounts === null || totals.shops === null
        ? t('bo.shops.accounts.description')
        : [
            t('bo.shops.accounts.summary', { accounts: totals.accounts, shops: totals.shops }),
            totals.unverified ? t('bo.shops.accounts.summaryUnverified', { count: totals.unverified }) : null,
            totals.blocked ? t('bo.shops.accounts.summaryBlocked', { count: totals.blocked }) : null,
          ]
            .filter(Boolean)
            .join(' · ')
      : totals.shops === null
        ? t('bo.shops.list.description')
        : [t('bo.shops.list.count', { count: totals.shops }), totals.created !== null ? t('bo.shops.list.createdThisMonth', { count: totals.created }) : null].filter(Boolean).join(' · ');

  return (
    <BoPage
      testId="bo-shops"
      eyebrow={t('bo.shops.eyebrow')}
      title={t('nav.bo.shops')}
      description={description}
      permission="admin.workspaces.read"
      actions={
        canCreate ? (
          <Button variant="primary" onClick={() => setCreate(true)} data-testid="bo-shops-create">
            {t('bo.shops.create')}
          </Button>
        ) : null
      }
      tabs={<BoTabs tabs={tabs} value={current} onChange={setTab} label={t('bo.shops.tabs')} />}
    >
      {current === 'shops' ? <ShopsTab actions={actions} total={totals.shops} onCreate={canCreate ? () => setCreate(true) : undefined} /> : <AccountsTab />}
      <CreateWorkspaceDialog open={create} onClose={() => setCreate(false)} onCreated={(ws) => router.push(shopHref(ws.id))} />
      {actions.dialogs}
    </BoPage>
  );
}

export function BoShopPage() {
  return <ShopRecordPage />;
}
