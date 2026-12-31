'use client';
// Configuration › Règles › « Relances des clients » (PV-DJABER-04 point 7, meeting 24/12/2026, choices of Houssem 31/12; replaces
// the paid reminders of 24/12 — « no payment part »). One rule for every shop, its own dialog and its own audited save
// (`PUT /admin/settings/cart_reminders { value, reason, version }`): the reminders to a silent customer on or off (off ⇒ no shop
// sends any, whatever it chose), and who writes them — the platform (each shop's own text, else the platform text; free) or each
// shop's AI (from the conversation; the credits of an AI reply). Each change is told to the shops (bell + e-mail). A version read
// before a colleague's change is refused (409) and the panel reads the setting again.
import { CART_REMINDER_SENDERS, cartRemindersPolicyOf, type AdminSettingsDto, type CartReminderSender } from '@djaber/shared';
import { Button, FormAlert, MonoChip, OpsPanel, SegmentedControl, Switch } from '@djaber/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { AdminDialog, ReasonField, reasonOk, useOnOpen } from '@/features/admin/dialog-kit';
import { opsApi, opsKeys } from '@/features/admin-ops/api';
import { ApiError } from '@/lib/api';
import { errorMessage } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { remindersForm, type RemindersForm } from './logic';

export function CartRemindersPanel({ settings, write }: { settings: AdminSettingsDto; write: boolean }) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const row = settings.settings.find((s) => s.key === 'cart_reminders');
  const policy = cartRemindersPolicyOf(row?.value);
  return (
    <OpsPanel
      title={t('bo.settings.rules.reminders.title')}
      sub={t('bo.settings.rules.reminders.sub')}
      data-testid="bo-settings-rules-reminders"
      end={
        write ? (
          <Button size="sm" onClick={() => setEditing(true)} data-testid="bo-settings-rules-reminders-edit">
            {t('action.edit')}
          </Button>
        ) : null
      }
    >
      <ul className="flex flex-col divide-y divide-line-hairline">
        <li className="flex flex-wrap items-center gap-3 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="text-[14px]">{t('bo.settings.rules.reminders.enabled')}</div>
            <div className="text-[12px] text-text-muted">{t('bo.settings.rules.reminders.enabledHint')}</div>
          </div>
          <MonoChip tone={policy.enabled ? 'success' : 'neutral'}>
            <span data-testid="bo-settings-rules-reminders-enabled">{t(policy.enabled ? 'bo.settings.rules.reminders.on' : 'bo.settings.rules.reminders.off')}</span>
          </MonoChip>
        </li>
        <li className="flex flex-wrap items-center gap-3 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="text-[14px]">{t('bo.settings.rules.reminders.sender')}</div>
            <div className="text-[12px] text-text-muted">{t(`bo.settings.rules.reminders.sender.${policy.sender}.hint`)}</div>
          </div>
          <MonoChip tone={policy.enabled ? 'success' : 'neutral'}>
            <span data-testid="bo-settings-rules-reminders-sender">{t(`bo.settings.rules.reminders.sender.${policy.sender}`)}</span>
          </MonoChip>
        </li>
      </ul>
      <p className="mt-2 text-[12px] text-text-muted">{t('bo.settings.rules.reminders.note')}</p>
      <RemindersDialog open={editing} current={policy} version={row?.version} onClose={() => setEditing(false)} />
    </OpsPanel>
  );
}

function RemindersDialog({ open, current, version, onClose }: { open: boolean; current: RemindersForm; version: number | undefined; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [form, setForm] = useState<RemindersForm>(current);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  useOnOpen(open, () => {
    setForm(current);
    setReason('');
    setError(null);
  });
  const read = remindersForm(form, current);
  const send = useMutation({ mutationFn: () => opsApi.putSetting('cart_reminders', read.value, reason.trim(), version ?? 0) });
  const submit = async () => {
    setError(null);
    try {
      await send.mutateAsync();
      await qc.invalidateQueries({ queryKey: opsKeys.settings });
      onClose();
    } catch (e) {
      setError(errorMessage(e, t));
      // a colleague saved meanwhile: the panel reads the setting again, what is chosen here stays
      if (e instanceof ApiError && e.status === 409) void qc.invalidateQueries({ queryKey: opsKeys.settings });
    }
  };
  return (
    <AdminDialog
      open={open}
      onClose={onClose}
      testId="bo-settings-rules-reminders-dialog"
      title={t('bo.settings.rules.reminders.title')}
      context={t('bo.settings.rules.reminders.context')}
      note={t('bo.settings.rules.reminders.applies')}
      error={error}
      submitLabel={t('action.save')}
      onSubmit={() => void submit()}
      pending={send.isPending}
      disabled={!!read.blocked || !reasonOk(reason)}
      disabledReason={read.blocked === 'unchanged' ? t('bo.settings.rules.reminders.unchanged') : undefined}
    >
      <div className="flex items-start gap-3">
        <Switch checked={form.enabled} onCheckedChange={(enabled) => setForm((v) => ({ ...v, enabled }))} label={t('bo.settings.rules.reminders.enabled')} />
        <div className="min-w-0">
          <div className="text-[14px]">{t('bo.settings.rules.reminders.enabled')}</div>
          <div className="text-[12px] text-text-muted">{t('bo.settings.rules.reminders.enabledHint')}</div>
        </div>
      </div>
      <div className={form.enabled ? undefined : 'opacity-60'}>
        <SegmentedControl
          label={t('bo.settings.rules.reminders.sender')}
          value={form.sender}
          onChange={(sender: CartReminderSender) => setForm((v) => ({ ...v, sender }))}
          options={CART_REMINDER_SENDERS.map((s) => ({ value: s, label: t(`bo.settings.rules.reminders.sender.${s}`) }))}
        />
        <p className="mt-1.5 text-[12px] text-text-muted">{t(`bo.settings.rules.reminders.sender.${form.sender}.hint`)}</p>
      </div>
      {!form.enabled && current.enabled ? <FormAlert tone="warning">{t('bo.settings.rules.reminders.offWarn')}</FormAlert> : null}
      {form.enabled && form.sender === 'ai' && current.sender !== 'ai' ? <FormAlert tone="warning">{t('bo.settings.rules.reminders.aiWarn')}</FormAlert> : null}
      <ReasonField value={reason} onChange={setReason} />
    </AdminDialog>
  );
}
