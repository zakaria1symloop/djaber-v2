'use client';
// The actions of a ticket in the new back office — one source for the row `Actions ⌄` of the list (BO-05) and for the
// header `Actions ⌄` and side panel of the ticket page (BO-05b). Every item comes from the server `actions` of the ticket
// (`AdminTicketDto.actions`): not offered ⇒ absent, refused ⇒ greyed with its reason; a role that only reads sees no write
// item. The writes are the existing ticket endpoints, plus the priority route of this area.
import type { AdminTicketDto } from '@djaber/shared';
import { ConfirmDialog, toast, type MenuAction } from '@djaber/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { opsApi, opsKeys } from '@/features/admin-ops/api';
import { useWrite } from '@/features/admin-ops/common';
import { EscalateDialog, LinkIncidentDialog } from '@/features/admin-ops/support-dialogs';
import { ticketConflictStatus } from '@/features/admin-ops/ticket-conflict';
import { usePlatform } from '@/features/admin/platform';
import { adminReason } from '@/features/admin/reasons';
import { useRouter } from '@/i18n/navigation';
import { ApiError } from '@/lib/api';
import { errorMessage } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { useSupportRefresh } from './api';
import { useEnterShopFromTicket } from './enter-shop';
import { shopHref, ticketHref } from './specs';
import { AssignTicketDialog, PriorityTicketDialog } from './ticket-dialogs';

type Dialog = { kind: 'assign' | 'priority' | 'resolve' | 'incident' | 'escalate'; ticket: AdminTicketDto };

export function useTicketActions(scope: 'list' | 'page') {
  const t = useT();
  const qc = useQueryClient();
  const router = useRouter();
  const { userId } = usePlatform();
  const write = useWrite('admin.support.write');
  const refresh = useSupportRefresh();
  const enterShop = useEnterShopFromTicket();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const close = () => setDialog(null);

  /** a ticket the server sent back after a write: shown at once, lists and counters read again */
  const apply = (r: AdminTicketDto) => {
    qc.setQueryData(opsKeys.ticket(r.id), r);
    void refresh();
  };
  /**
   * One write outside a dialog. A refusal is said in a toast; when a colleague changed the ticket meanwhile (409, closed)
   * the sentence names what happened and the ticket is read again.
   */
  const run = async (kind: string, ticket: AdminTicketDto, fn: () => Promise<AdminTicketDto>, done: string): Promise<AdminTicketDto | null> => {
    setBusy(kind);
    try {
      const r = await fn();
      apply(r);
      toast({ tone: 'success', message: done });
      return r;
    } catch (e) {
      const changed = e instanceof ApiError ? ticketConflictStatus({ status: e.status, code: e.code, details: e.body.details }) : null;
      toast({ tone: 'danger', message: changed ? t(`bo.support.conflict.${changed === 'resolved' || changed === 'closed' ? changed : 'changed'}`) : errorMessage(e, t) });
      if (e instanceof ApiError && (e.code === 'TICKET_CLOSED' || e.status === 409)) {
        void qc.invalidateQueries({ queryKey: opsKeys.ticket(ticket.id) });
        void refresh();
      }
      return null;
    } finally {
      setBusy(null);
    }
  };

  const assignMe = (r: AdminTicketDto) => userId && void run('assign', r, () => opsApi.assign(r.id, userId), t('adminSupport.toast.assigned', { number: r.number }));
  const unassign = (r: AdminTicketDto) => void run('assign', r, () => opsApi.assign(r.id, null), t('adminSupport.toast.unassigned', { number: r.number }));
  const waitShop = (r: AdminTicketDto) => void run('wait', r, () => opsApi.ticketAction(r.id, 'wait-customer'), t('bo.support.toast.waiting', { number: r.number }));
  const reopen = (r: AdminTicketDto) => void run('reopen', r, () => opsApi.ticketAction(r.id, 'reopen'), t('adminSupport.toast.reopened', { number: r.number }));
  const resolve = (r: AdminTicketDto) => run('resolve', r, () => opsApi.ticketAction(r.id, 'resolve'), t('adminSupport.toast.resolved', { number: r.number }));

  const menu = (r: AdminTicketDto): MenuAction[] => {
    const out: MenuAction[] = [];
    /** an item tied to a server action: left out when the role only reads or the server does not offer it */
    const add = (descriptor: string, key: string, label: string, onSelect: () => void, extra: Partial<MenuAction> = {}) => {
      const d = r.actions.find((a) => a.key === descriptor);
      if (!write.allowed || !d) return;
      const reason = write.offline ? t('banner.offline') : d.enabled ? undefined : adminReason(t, d);
      out.push({ key, label, onSelect: reason ? undefined : onSelect, disabledReason: reason, ...extra });
    };
    if (scope === 'list') {
      out.push({ key: 'open', label: t('bo.support.action.open'), onSelect: () => router.push(ticketHref(r.id)), primary: true });
      add('reply', 'reply', t('adminSupport.action.reply'), () => router.push(ticketHref(r.id)));
    }
    if (r.assignee?.id === userId) add('assign', 'unassign', t('adminSupport.action.unassign'), () => unassign(r));
    else add('assign', 'assign_me', t('adminSupport.action.assignMe'), () => assignMe(r));
    add('assign', 'assign_to', t('bo.support.action.assignTo'), () => setDialog({ kind: 'assign', ticket: r }));
    add('priority', 'priority', t('bo.support.action.priority'), () => setDialog({ kind: 'priority', ticket: r }));
    add('wait_customer', 'wait_customer', t('bo.support.action.waitShop'), () => waitShop(r));
    if (scope === 'list') add('resolve', 'resolve', t('adminSupport.action.resolve'), () => setDialog({ kind: 'resolve', ticket: r }));
    add('reopen', 'reopen', t('adminSupport.action.reopen'), () => reopen(r));
    if (scope === 'page') {
      add('link_incident', 'link_incident', t('bo.support.action.linkIncident'), () => setDialog({ kind: 'incident', ticket: r }), { separated: true });
      add('escalate', 'escalate', t('bo.support.action.escalate'), () => setDialog({ kind: 'escalate', ticket: r }));
    }
    const shop = r.workspace;
    if (shop) {
      out.push({ key: 'shop', label: t('bo.support.action.shopRecord'), onSelect: () => router.push(shopHref(shop.id)), separated: true });
      if (enterShop.allowed) out.push({ key: 'enter_shop', label: t('bo.support.action.enterShop'), onSelect: write.offline ? undefined : () => enterShop.enter(r), disabledReason: write.offline ? t('banner.offline') : undefined });
    }
    return out;
  };

  const target = dialog?.ticket ?? null;
  const dialogs: ReactNode = (
    <>
      <AssignTicketDialog ticket={dialog?.kind === 'assign' ? target : null} onClose={close} onDone={apply} />
      <PriorityTicketDialog ticket={dialog?.kind === 'priority' ? target : null} onClose={close} onDone={apply} />
      <LinkIncidentDialog ticket={dialog?.kind === 'incident' ? target : null} onClose={close} onDone={apply} />
      <EscalateDialog ticket={dialog?.kind === 'escalate' ? target : null} onClose={close} onDone={apply} />
      <ConfirmDialog
        open={dialog?.kind === 'resolve'}
        onOpenChange={(o) => !o && close()}
        title={t('adminSupport.resolve.title', { number: target?.number ?? '' })}
        description={t('bo.support.resolve.description')}
        confirmLabel={t('adminSupport.action.resolve')}
        cancelLabel={t('action.cancel')}
        closeLabel={t('action.close')}
        loading={busy === 'resolve'}
        onConfirm={() => {
          if (target) void resolve(target).then(close);
        }}
      />
      {enterShop.dialog}
    </>
  );

  return { write, busy, menu, apply, run, dialogs, enterShop, open: (kind: Dialog['kind'], ticket: AdminTicketDto) => setDialog({ kind, ticket }), waitShop, reopen, resolve, assignMe };
}
