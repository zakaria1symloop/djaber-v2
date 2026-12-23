'use client';
// `Actions ⌄` of a shop (frames BO-02 row menu, BO-02j « every action on a shop, one dialog each »): the items are the
// descriptors the API returns for the row (`row.actions`, D42) in the order of the frame; an item the state refuses stays
// visible, greyed, with its reason; an item whose key the role does not hold is not rendered. Each write opens its
// existing dialog (reason asked, audited by the endpoint).
import type { AdminWorkspaceRowDto } from '@djaber/shared';
import type { MenuAction } from '@djaber/ui';
import { useState } from 'react';
import { usePlatform } from '@/features/admin/platform';
import { adminReason, withAdminReasons } from '@/features/admin/reasons';
import { ChangePlanDialog, CreditsDialog, ExtendDialog, ReasonOnlyDialog, RemoveCreditsDialog, ScheduleDeletionDialog, SuspendDialog, TrustLevelDialog } from '@/features/admin/workspaces/dialogs';
import { toMenuActions } from '@/lib/actions';
import { useT } from '@/lib/i18n';
import { useEnterShop } from './enter-shop';

export type ShopDialog = 'change_plan' | 'add_credits' | 'remove_credits' | 'extend_trial' | 'suspend' | 'reactivate' | 'schedule_deletion' | 'cancel_deletion' | 'trust_level';
export type ShopActionKey = ShopDialog | 'impersonate';

export function useShopActions({ onOpen }: { /** opens the record page of the shop; absent on the record page itself */ onOpen?: (id: string) => void } = {}) {
  const t = useT();
  const { can } = usePlatform();
  const enter = useEnterShop();
  const [state, setState] = useState<{ kind: ShopDialog; ws: AdminWorkspaceRowDto } | null>(null);
  const close = () => setState(null);
  const write = can('admin.workspaces.write');
  /** the key each action needs (01-nest-module-map §3.2) */
  const allowed: Record<ShopActionKey, boolean> = {
    impersonate: enter.allowed,
    change_plan: write,
    extend_trial: write,
    add_credits: can('admin.workspaces.credits'),
    remove_credits: can('admin.billing.write'),
    trust_level: can('admin.moderation.write'),
    suspend: write,
    reactivate: write,
    schedule_deletion: write,
    cancel_deletion: write,
  };
  const open = (kind: ShopActionKey, ws: AdminWorkspaceRowDto) => (kind === 'impersonate' ? enter.enter(ws) : setState({ kind, ws }));

  const menu = (ws: AdminWorkspaceRowDto): MenuAction[] =>
    withAdminReasons(
      toMenuActions(
        ws.actions,
        {
          open: { label: t('bo.shops.action.record'), onSelect: () => onOpen?.(ws.id), hidden: !onOpen, local: true },
          impersonate: { label: t('bo.shops.action.enter'), onSelect: () => open('impersonate', ws), hidden: !allowed.impersonate },
          change_plan: { label: t('bo.shops.action.changePlan'), onSelect: () => open('change_plan', ws), hidden: !allowed.change_plan, separated: true },
          extend_trial: { label: t('bo.shops.action.extend'), onSelect: () => open('extend_trial', ws), hidden: !allowed.extend_trial },
          add_credits: { label: t('admin.ws.action.add_credits'), onSelect: () => open('add_credits', ws), hidden: !allowed.add_credits },
          remove_credits: { label: t('admin.ws.action.remove_credits'), onSelect: () => open('remove_credits', ws), hidden: !allowed.remove_credits },
          trust_level: { label: t('admin.ws.action.trust_level'), onSelect: () => open('trust_level', ws), hidden: !allowed.trust_level },
          suspend: { label: t('admin.ws.action.suspend'), onSelect: () => open('suspend', ws), destructive: true, hidden: !allowed.suspend, separated: true },
          reactivate: { label: t('admin.ws.action.reactivate'), onSelect: () => open('reactivate', ws), hidden: !allowed.reactivate, separated: true },
          schedule_deletion: { label: t('bo.shops.action.delete'), onSelect: () => open('schedule_deletion', ws), destructive: true, hidden: !allowed.schedule_deletion },
          cancel_deletion: { label: t('admin.ws.action.cancel_deletion'), onSelect: () => open('cancel_deletion', ws), hidden: !allowed.cancel_deletion },
        },
        t,
      ),
      ws.actions,
      t,
    );

  /**
   * One action for a button outside the menu (header, panels): `null` when the API does not offer it for this shop or the
   * role does not hold its key; `reason` = why it is greyed.
   */
  const button = (kind: ShopActionKey, ws: AdminWorkspaceRowDto): { onClick: () => void; disabledReason?: string } | null => {
    const d = ws.actions.find((a) => a.key === kind);
    if (!d || !allowed[kind]) return null;
    return { onClick: () => open(kind, ws), disabledReason: d.enabled ? undefined : adminReason(t, d) };
  };

  const ws = state?.ws ?? null;
  const is = (k: ShopDialog) => state?.kind === k;
  const dialogs = (
    <>
      {enter.dialog}
      <ChangePlanDialog ws={ws} open={is('change_plan')} onClose={close} />
      <CreditsDialog ws={ws} open={is('add_credits')} onClose={close} />
      <RemoveCreditsDialog ws={ws} open={is('remove_credits')} onClose={close} />
      <ExtendDialog ws={ws} open={is('extend_trial')} onClose={close} />
      <TrustLevelDialog ws={ws} open={is('trust_level')} onClose={close} />
      <SuspendDialog ws={ws} open={is('suspend')} onClose={close} />
      <ReasonOnlyDialog ws={ws} open={is('reactivate')} onClose={close} kind="reactivate" />
      <ReasonOnlyDialog ws={ws} open={is('cancel_deletion')} onClose={close} kind="cancel_deletion" />
      <ScheduleDeletionDialog ws={ws} open={is('schedule_deletion')} onClose={close} />
    </>
  );
  return { menu, open, button, dialogs };
}

export type ShopActions = ReturnType<typeof useShopActions>;
