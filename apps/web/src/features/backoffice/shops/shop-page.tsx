'use client';
// /backoffice/shops/[id] — the record of one shop as a page (docs/specs/15-back-office-v3.md §5.2; Figma BO-02b / BO-02f…k).
// Header: the shop's name, one sentence (plan · state · wilaya · created · owner), its state pills, « ← Liste »,
// `Actions ⌄` (the actions the API offers for the shop) and « Ouvrir la boutique ». Tabs in the URL (`?tab=`):
// Résumé · Abonnement & paiements · Équipe & accès · Agents IA & pages · Commandes & livraison · Journal — one table each.
import type { AdminWorkspaceDetailDto } from '@djaber/shared';
import { ActionsMenu, Button, Card, ListSkeleton } from '@djaber/ui';
import { useParams } from 'next/navigation';
import { AdminQueryError } from '@/features/admin/admin-page';
import { useAdminGet } from '@/features/admin/api';
import { usePlatform } from '@/features/admin/platform';
import { AdminPill, fullName, useFormats } from '@/features/admin/ui';
import { WorkspaceStateCell, WorkspaceSubscriptionCell } from '@/features/admin/workspaces/status';
import { useRouter } from '@/i18n/navigation';
import { useLocaleCode, useT } from '@/lib/i18n';
import { BoPage, BoTabs, useBoTab, type BoTab } from '../kit';
import { ActionButton } from './parts';
import { useShopActions } from './shop-actions';
import { ShopAi } from './shop-ai';
import { ShopBilling } from './shop-billing';
import { ShopJournal } from './shop-journal';
import { ShopOrders } from './shop-orders';
import { ShopSummary } from './shop-summary';
import { ShopTeam } from './shop-team';
import { SHOP_TABS, type ShopTab } from './specs';

const LIST_HREF = '/backoffice/shops';

export function ShopRecordPage() {
  const t = useT();
  const f = useFormats();
  const locale = useLocaleCode();
  const router = useRouter();
  const { can } = usePlatform();
  const { id } = useParams<{ id: string }>();
  const [tab, setTab] = useBoTab(SHOP_TABS);
  const q = useAdminGet<AdminWorkspaceDetailDto>(id ? `/admin/workspaces/${id}` : null);
  const actions = useShopActions();
  const ws = q.data;

  const tabs: BoTab<ShopTab>[] = [
    { key: 'summary', label: t('admin.ws.tab.summary') },
    { key: 'billing', label: t('bo.shops.tab.billing'), permission: 'admin.billing.read' },
    { key: 'team', label: t('bo.shops.tab.team'), count: ws?.counts.members, permission: 'admin.users.read' },
    { key: 'ai', label: t('bo.shops.tab.ai'), count: ws?.channels.length },
    { key: 'orders', label: t('bo.shops.tab.orders') },
    { key: 'journal', label: t('nav.bo.journal'), permission: 'admin.audit.read' },
  ];
  // a tab of the URL the role cannot read falls back to the summary
  const current: ShopTab = tabs.some((x) => x.key === tab && (!x.permission || can(x.permission))) ? tab : 'summary';
  const back = (
    <Button onClick={() => router.push(LIST_HREF)} data-testid="bo-shop-back">
      <span aria-hidden className="rtl:-scale-x-100">
        ←
      </span>
      {t('bo.shops.record.back')}
    </Button>
  );

  if (!ws) {
    return (
      <BoPage testId="bo-shop" eyebrow={t('nav.bo.shops')} title={t('bo.shops.record.title')} permission="admin.workspaces.read" actions={back}>
        {q.isError ? (
          <AdminQueryError error={q.error} onRetry={() => void q.refetch()} backHref={`/${locale}${LIST_HREF}`} />
        ) : (
          <Card>
            <ListSkeleton rows={6} columns={4} label={t('common.loading')} />
          </Card>
        )}
      </BoPage>
    );
  }

  const description = [
    ws.plan.name,
    t(`enum.Workspace.status.${ws.status}`).toLowerCase(),
    ws.wilaya,
    t('bo.shops.record.created', { date: f.date(ws.createdAt) }),
    ws.owner.id ? t('bo.shops.record.owner', { name: fullName(ws.owner) || ws.owner.email }) : t('bo.shops.row.noOwner'),
  ]
    .filter(Boolean)
    .join(' · ');
  const menu = actions.menu(ws).filter((a) => a.key !== 'impersonate');

  return (
    <BoPage
      testId="bo-shop"
      eyebrow={t('nav.bo.shops')}
      title={ws.name}
      description={description}
      permission="admin.workspaces.read"
      actions={
        <>
          {back}
          {menu.length ? <ActionsMenu label={t('action.actions')} size="md" heading={[ws.name, ws.plan.name, t(`enum.Workspace.status.${ws.status}`)].join(' · ')} actions={menu} /> : null}
          <ActionButton action={actions.button('impersonate', ws)} label={t('bo.shops.action.enter')} variant="primary" testId="bo-shop-enter" />
        </>
      }
      tabs={
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2" data-testid="bo-shop-pills">
            <WorkspaceStateCell ws={ws} />
            <WorkspaceSubscriptionCell ws={ws} />
            <AdminPill group="Workspace.trustLevel" value={ws.trustLevel}>
              {t(`enum.Workspace.trustLevel.${ws.trustLevel}`)}
            </AdminPill>
            {ws.owner.blocked ? (
              <AdminPill group="User.status" value="blocked">
                {t('admin.ws.ownerBlocked')}
              </AdminPill>
            ) : null}
            {ws.assistedOnboarding ? <AdminPill group="Workspace.trustLevel" value="standard">{t('bo.shops.record.assisted')}</AdminPill> : null}
          </div>
          <BoTabs tabs={tabs} value={current} onChange={setTab} label={t('bo.shops.record.tabs')} />
        </div>
      }
    >
      {current === 'summary' ? <ShopSummary ws={ws} actions={actions} onTab={setTab} /> : null}
      {current === 'billing' ? <ShopBilling ws={ws} actions={actions} /> : null}
      {current === 'team' ? <ShopTeam ws={ws} /> : null}
      {current === 'ai' ? <ShopAi ws={ws} /> : null}
      {current === 'orders' ? <ShopOrders ws={ws} /> : null}
      {current === 'journal' ? <ShopJournal ws={ws} /> : null}
      {actions.dialogs}
    </BoPage>
  );
}
