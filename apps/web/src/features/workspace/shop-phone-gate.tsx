'use client';
// PV Djaber 28/12/2026 point 3 — « la plateforme oblige le marchand à saisir son numéro de téléphone pour chaque espace »: a
// shop without a phone (created before the rule, or by the back office) is asked for it as soon as a member who may change
// the shop settings (`workspace.settings`: owner, admin) opens the app. The window cannot be closed without a valid number.
// The other members (operators, read-only) and a super admin acting as the shop are not stopped.
import { zodResolver } from '@hookform/resolvers/zod';
import { normalizePhoneDz, ShopPhoneSchema, type ShopPhoneInput } from '@djaber/shared';
import { Button, Dialog, Field, FormAlert, PhoneInput, toast } from '@djaber/ui';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { applyServerErrors, fieldError } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { formatPhoneOnBlur, phonePreviewLine } from '@/lib/phone';
import { useSession } from '@/lib/session';
import { usePatchWorkspace } from './api';

/** The rule of the window, kept pure for the tests: a shop without a phone, seen by a member who may set it. */
export const shopPhoneMissing = (s: { workspace: { phone: string | null } | null; canSettings: boolean; readOnly: boolean; impersonating: boolean }): boolean =>
  !!s.workspace && !s.workspace.phone?.trim() && s.canSettings && !s.readOnly && !s.impersonating;

export function ShopPhoneGate() {
  const t = useT();
  const { workspace, can, readOnly, impersonating } = useSession();
  const patch = usePatchWorkspace();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<ShopPhoneInput>({ resolver: zodResolver(ShopPhoneSchema), defaultValues: { phone: '' } });
  const open = shopPhoneMissing({ workspace, canSettings: can('workspace.settings'), readOnly, impersonating });
  if (!open) return null;
  const submit = form.handleSubmit(async (v) => {
    setFormError(null);
    try {
      await patch.mutateAsync({ phone: normalizePhoneDz(v.phone) });
      toast(t('workspace.phone.saved'));
    } catch (e) {
      setFormError(applyServerErrors(form, e, t, { fields: ['phone'] }));
    }
  });
  const errors = form.formState.errors;
  return (
    <Dialog
      open
      onOpenChange={() => undefined}
      title={t('workspace.phone.gate.title')}
      description={t('workspace.phone.gate.description', { shop: workspace?.name ?? '' })}
      closeLabel={t('action.close')}
      hideClose
      footer={
        <Button variant="primary" onClick={() => void submit()} loading={patch.isPending} data-testid="shop-phone-save">
          {t('action.save')}
        </Button>
      }
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-3" data-testid="shop-phone-gate">
        <Field label={t('workspace.phone.label')} htmlFor="shop-phone" required hint={t('workspace.phone.hint')} error={fieldError(t, errors.phone?.message)}>
          <PhoneInput id="shop-phone" autoFocus format={formatPhoneOnBlur} disabled={patch.isPending} aria-invalid={!!errors.phone} preview={phonePreviewLine(t, form.watch('phone'))} {...form.register('phone')} />
        </Field>
        {formError ? <FormAlert>{formError}</FormAlert> : null}
      </form>
    </Dialog>
  );
}
