'use client';
// Dialogs of a ticket in the new back office (frames BO-05 row menu and BO-05b side panel): « Assigner à… » (the existing
// `POST /admin/support/tickets/:id/assign`) and « Changer la priorité » (`POST /admin/bo/support/tickets/:id/priority`).
// Both keep the form and say the refusal inside the dialog; a ticket changed meanwhile is read again by the caller (`onDone`).
import { TicketPriorityValues, type AdminTicketDto } from '@djaber/shared';
import { Dialog, Field, FormAlert, Select, toast } from '@djaber/ui';
import { useState } from 'react';
import { opsApi } from '@/features/admin-ops/api';
import { usePlatform } from '@/features/admin/platform';
import { fullName } from '@/features/admin/ui';
import { DialogFooter, RadioList, useDialogSubmit, useOnOpen } from '@/features/orders/dialogs/common';
import { docRef } from '@/lib/format-message';
import { useT } from '@/lib/i18n';
import { setTicketPriority, usePlatformTeam } from './api';
import { assignableMembers } from './logic';

type Props = { ticket: AdminTicketDto | null; onClose: () => void; onDone: (t: AdminTicketDto) => void };
const NONE = '';

export function AssignTicketDialog({ ticket, onClose, onDone }: Props) {
  const t = useT();
  const { userId } = usePlatform();
  const team = usePlatformTeam(!!ticket);
  const members = assignableMembers(team.data?.members, userId);
  const [assignee, setAssignee] = useState<string>(NONE);
  const s = useDialogSubmit(() => opsApi.assign(ticket!.id, assignee || null));
  useOnOpen(!!ticket, () => {
    setAssignee(ticket?.assignee?.id ?? NONE);
    s.setError(null);
  });
  const unchanged = (ticket?.assignee?.id ?? NONE) === assignee;
  const submit = async () => {
    const r = await s.submit();
    if (!r) return;
    const who = members.find((m) => m.userId === assignee);
    toast({ tone: 'success', message: who ? t('bo.support.assign.done', { number: r.number, name: fullName(who) }) : t('adminSupport.toast.unassigned', { number: r.number }) });
    onDone(r);
    onClose();
  };
  return (
    <Dialog
      open={!!ticket}
      onOpenChange={(o) => !o && onClose()}
      title={t('bo.support.assign.title')}
      description={ticket ? `${docRef(t, ticket.number)} · ${ticket.subject}` : undefined}
      closeLabel={t('action.close')}
      size="sm"
      footer={<DialogFooter onClose={onClose} busy={s.busy} onSubmit={() => void submit()} label={t('bo.support.assign.submit')} disabledReason={team.isPending ? t('common.loading') : unchanged ? t('bo.support.dialog.unchanged') : undefined} />}
    >
      <div className="flex flex-col gap-3" data-testid="bo-support-assign">
        <Field label={t('bo.support.ticket.assignee')} htmlFor="bo-assign" error={s.fieldError('assigneeId')} hint={t('bo.support.assign.hint')}>
          <Select id="bo-assign" value={assignee} onChange={(e) => setAssignee(e.target.value)} disabled={team.isPending}>
            <option value={NONE}>{t('adminSupport.filter.assignee.none')}</option>
            {/* the current assignee stays selectable while the team loads, or when their role changed since */}
            {ticket?.assignee && !members.some((m) => m.userId === ticket.assignee!.id) ? <option value={ticket.assignee.id}>{fullName(ticket.assignee)}</option> : null}
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.userId === userId ? t('bo.support.assign.me', { name: fullName(m) }) : fullName(m)}
              </option>
            ))}
          </Select>
        </Field>
        {team.isError ? <FormAlert>{t('bo.support.assign.teamError')}</FormAlert> : null}
        {s.error ? <FormAlert>{s.error}</FormAlert> : null}
      </div>
    </Dialog>
  );
}

export function PriorityTicketDialog({ ticket, onClose, onDone }: Props) {
  const t = useT();
  const [priority, setPriority] = useState<AdminTicketDto['priority']>('normal');
  const s = useDialogSubmit(() => setTicketPriority(ticket!.id, priority));
  useOnOpen(!!ticket, () => {
    setPriority(ticket?.priority ?? 'normal');
    s.setError(null);
  });
  const submit = async () => {
    const r = await s.submit();
    if (!r) return;
    toast({ tone: 'success', message: t('bo.support.priority.done', { number: r.number, priority: t(`adminSupport.priority.${r.priority}`) }) });
    onDone(r);
    onClose();
  };
  return (
    <Dialog
      open={!!ticket}
      onOpenChange={(o) => !o && onClose()}
      title={t('bo.support.priority.title')}
      description={ticket ? `${docRef(t, ticket.number)} · ${ticket.subject}` : undefined}
      closeLabel={t('action.close')}
      size="sm"
      footer={<DialogFooter onClose={onClose} busy={s.busy} onSubmit={() => void submit()} label={t('action.save')} disabledReason={ticket?.priority === priority ? t('bo.support.dialog.unchanged') : undefined} />}
    >
      <div className="flex flex-col gap-3" data-testid="bo-support-priority">
        <RadioList label={t('bo.support.ticket.priority')} value={priority} onChange={setPriority} options={TicketPriorityValues.map((v) => ({ value: v, label: t(`adminSupport.priority.${v}`) }))} disabled={s.busy} />
        {s.error ? <FormAlert>{s.error}</FormAlert> : null}
      </div>
    </Dialog>
  );
}
