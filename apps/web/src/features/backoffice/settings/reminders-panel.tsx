'use client';
// Configuration › Règles › « Relances des clients » (PV-DJABER-01 D4, owner decision 24/12/2026: the reminders to a silent
// customer are chosen by each shop and PAID; « the admin decides in the back office » how). One panel, its own dialog and
// its own audited save (`PUT /admin/settings/cart_reminders { value, reason, version }`): the credits taken for each reminder
// sent (0 = free) and whether the reminders are reserved to the plans that carry the feature « Relances » (ticked on each plan
// in Paiements › Offres). A version read before a colleague's change is refused (409) and the panel reads the setting again.
import { CART_REMINDER_CREDITS_MAX, cartRemindersPolicyOf, type AdminSettingsDto } from '@djaber/shared';
import { Button, Field, FormAlert, Input, MonoChip, OpsPanel, Switch } from '@djaber/ui';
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
            <div className="text-[14px]">{t('bo.settings.rules.reminders.credits')}</div>
            <div className="text-[12px] text-text-muted">{t('bo.settings.rules.reminders.creditsHint')}</div>
          </div>
          <MonoChip tone={policy.creditsPerReminder ? 'success' : 'neutral'}>
            <span data-testid="bo-settings-rules-reminders-credits">{policy.creditsPerReminder ? t('bo.settings.rules.reminders.creditsValue', { credits: policy.creditsPerReminder }) : t('bo.settings.rules.reminders.free')}</span>
          </MonoChip>
        </li>
        <li className="flex flex-wrap items-center gap-3 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="text-[14px]">{t('bo.settings.rules.reminders.planOnly')}</div>
            <div className="text-[12px] text-text-muted">{t('bo.settings.rules.reminders.planOnlyHint')}</div>
          </div>
          <MonoChip tone={policy.planOnly ? 'success' : 'neutral'}>
            <span data-testid="bo-settings-rules-reminders-plan">{t(policy.planOnly ? 'bo.settings.rules.reminders.planOnlyOn' : 'bo.settings.rules.reminders.planOnlyOff')}</span>
          </MonoChip>
        </li>
      </ul>
      <p className="mt-2 text-[12px] text-text-muted">{t('bo.settings.rules.reminders.note')}</p>
      <RemindersDialog open={editing} current={policy} version={row?.version} onClose={() => setEditing(false)} />
    </OpsPanel>
  );
}

function RemindersDialog({ open, current, version, onClose }: { open: boolean; current: { creditsPerReminder: number; planOnly: boolean }; version: number | undefined; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [form, setForm] = useState<RemindersForm>({ credits: '', planOnly: false });
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  useOnOpen(open, () => {
    setForm({ credits: String(current.creditsPerReminder), planOnly: current.planOnly });
    setReason('');
    setError(null);
  });
  const read = remindersForm(form, current);
  const send = useMutation({ mutationFn: () => opsApi.putSetting('cart_reminders', read.value, reason.trim(), version ?? 0) });
  const submit = async () => {
    if (!read.value) return;
    setError(null);
    try {
      await send.mutateAsync();
      await qc.invalidateQueries({ queryKey: opsKeys.settings });
      onClose();
    } catch (e) {
      setError(errorMessage(e, t));
      // a colleague saved meanwhile: the panel reads the setting again, what is typed here stays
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
      <Field label={t('bo.settings.rules.reminders.credits')} required htmlFor="f-reminder-credits" hint={t('bo.settings.rules.reminders.creditsRange', { max: CART_REMINDER_CREDITS_MAX })} error={read.blocked === 'invalid' ? t('bo.settings.rules.reminders.creditsRange', { max: CART_REMINDER_CREDITS_MAX }) : undefined}>
        <Input id="f-reminder-credits" name="credits" inputMode="numeric" dir="ltr" value={form.credits} onChange={(e) => setForm((v) => ({ ...v, credits: e.target.value }))} />
      </Field>
      <div className="flex items-start gap-3">
        <Switch checked={form.planOnly} onCheckedChange={(planOnly) => setForm((v) => ({ ...v, planOnly }))} label={t('bo.settings.rules.reminders.planOnly')} />
        <div className="min-w-0">
          <div className="text-[14px]">{t('bo.settings.rules.reminders.planOnly')}</div>
          <div className="text-[12px] text-text-muted">{t('bo.settings.rules.reminders.planOnlyHint')}</div>
        </div>
      </div>
      {form.planOnly && !current.planOnly ? <FormAlert tone="warning">{t('bo.settings.rules.reminders.planOnlyWarn')}</FormAlert> : null}
      <ReasonField value={reason} onChange={setReason} />
    </AdminDialog>
  );
}
