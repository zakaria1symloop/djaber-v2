'use client';
// Building blocks of the "DLG — Platform admin — dialogs catalogue": one dialog frame (title, grey context line, fields,
// mono rule note, inline server error, Annuler + primary / destructive action), the mandatory reason field (≥ 10 chars →
// AuditLog.reason, `ADMIN_REASON_REQUIRED`) and the mapping of the error envelope onto the fields (content preserved).
import { Button, Dialog, Field, FormAlert, FrameNote, Input, SubmitBlockedNote, Textarea } from '@djaber/ui';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { ApiError } from '@/lib/api';
import { errorMessage, fieldError } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { blockingFields, whyDisabled, type FieldProbe } from './dialog-why';

export const REASON_MIN = 10;
export const reasonOk = (r: string) => r.trim().length >= REASON_MIN;

export type ServerErrors = { form: string | null; fields: Record<string, string> };
export const NO_ERRORS: ServerErrors = { form: null, fields: {} };
/** The errors once a field was corrected: its message goes as soon as it is edited (QA 13/12), the others stay. */
export const without = (e: ServerErrors, field: string): ServerErrors => (e.fields[field] || e.form ? { form: null, fields: Object.fromEntries(Object.entries(e.fields).filter(([k]) => k !== field)) } : e);

/**
 * One field message. `validation.range` names its bounds only when the envelope carries them (`params.min` / `max`); without
 * them it reads « Valeur hors limites. », never « Valeur hors limites (–) » (full-test 15/11 ADMIN-08).
 */
const fieldText = (t: ReturnType<typeof useT>, key: string, params: Record<string, string | number> | undefined): string => {
  if (key === 'validation.range' && (params?.min === undefined || params?.max === undefined)) return t('admin.validation.range');
  return fieldError(t, key, params) ?? key;
};

/** Error envelope → per-field messages (translated) + a form-level message for the rest. */
export function toServerErrors(e: unknown, t: ReturnType<typeof useT>, known: readonly string[], codeToField: Record<string, string> = {}): ServerErrors {
  if (!(e instanceof ApiError)) return { form: errorMessage(e, t), fields: {} };
  const fields: Record<string, string> = {};
  let unknown = false;
  for (const [f, key] of Object.entries(e.body.fields ?? {})) {
    if (known.includes(f)) fields[f] = e.code !== 'VALIDATION_ERROR' && !key.startsWith('validation.') ? errorMessage(e, t) : fieldText(t, key, e.body.params ?? undefined);
    else unknown = true;
  }
  const direct = codeToField[e.code];
  // a `409 CONFLICT` that names its field (a key already used: `fields.key = validation.taken`) keeps that field's own
  // sentence — « Déjà utilisé : choisissez une autre valeur. », not « Modifié entre-temps, rechargez. » (run of 22/12, PRS-001)
  if (direct) return { form: null, fields: { ...fields, [direct]: (e.code === 'CONFLICT' && fields[direct]) || errorMessage(e, t) } };
  if (Object.keys(fields).length && !unknown) return { form: null, fields };
  return { form: errorMessage(e, t), fields };
}

/** The controls of a dialog's form as `dialog-why` judges them (radios, boxes, hidden and disabled controls are never « to fill »). */
const probeForm = (form: HTMLFormElement): FieldProbe[] =>
  [...form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select')]
    .filter((el) => !el.disabled && !['hidden', 'radio', 'checkbox', 'file', 'submit', 'button'].includes(el.type))
    .map((el) => {
      const label = el.id ? [...form.querySelectorAll('label')].find((l) => l.htmlFor === el.id) : null;
      const min = Number(el.dataset.reasonMin);
      return {
        label: (label?.textContent ?? el.getAttribute('aria-label') ?? '').replace(/\s*\*\s*$/, '').trim(),
        required: el.required || el.getAttribute('aria-required') === 'true',
        value: el.value,
        ...(Number.isFinite(min) && min > 0 ? { reasonMin: min } : {}),
      };
    });

export function AdminDialog({
  open,
  onClose,
  title,
  context,
  size = 'md',
  children,
  note,
  error,
  submitLabel,
  onSubmit,
  destructive,
  disabled,
  disabledReason,
  pending,
  extra,
  testId,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /** grey line under the title ("Espace Tech Store Alger · essai") */
  context?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  children: ReactNode;
  note?: ReactNode;
  error?: string | null;
  submitLabel: string;
  onSubmit: () => void;
  destructive?: boolean;
  disabled?: boolean;
  /**
   * Why the primary action is greyed, when the dialog knows better than its fields (« rien n'a changé », « déjà ce niveau »).
   * Without it the dialog reads its own form: a reason too short, a required field left empty (`dialog-why.ts`).
   */
  disabledReason?: string | null;
  pending?: boolean;
  /** extra footer button(s) before the primary ("Aperçu carte", "Tester") */
  extra?: ReactNode;
  testId?: string;
}) {
  const t = useT();
  // the form node as state: the dialog's content is mounted by a portal, after this component's first effects
  const [form, setForm] = useState<HTMLFormElement | null>(null);
  const whyId = useId();
  const [why, setWhy] = useState<string | null>(null);
  // the line follows what is typed (the fields are the caller's: read from the form itself) and what the caller says
  useEffect(() => {
    const read = () => setWhy(open && !pending ? whyDisabled(t, { disabled: !!disabled, explicit: disabledReason, blocking: form ? blockingFields(probeForm(form)) : [] }) : null);
    read();
    if (!form) return;
    form.addEventListener('input', read);
    form.addEventListener('change', read);
    return () => {
      form.removeEventListener('input', read);
      form.removeEventListener('change', read);
    };
  }, [open, pending, disabled, disabledReason, t, form]);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && !pending && onClose()}
      title={title}
      description={context}
      closeLabel={t('action.close')}
      size={size}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            {t('action.cancel')}
          </Button>
          {extra}
          <Button variant={destructive ? 'danger' : 'primary'} onClick={onSubmit} loading={pending} disabled={disabled} aria-describedby={why ? whyId : undefined} data-testid={testId ? `${testId}-submit` : undefined}>
            {submitLabel}
          </Button>
        </>
      }
    >
      <form
        ref={setForm}
        data-testid={testId}
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!disabled && !pending) onSubmit();
        }}
      >
        {children}
        {note ? <FrameNote>{note}</FrameNote> : null}
        {error ? <FormAlert>{error}</FormAlert> : null}
        {why ? (
          <SubmitBlockedNote id={whyId}>
            <span data-testid={testId ? `${testId}-why` : undefined}>{why}</span>
          </SubmitBlockedNote>
        ) : null}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Dialog>
  );
}

/** "RAISON *" — at least 10 characters, written to AuditLog.reason. */
export function ReasonField({ value, onChange, error, label, placeholder, multiline = false, name = 'reason' }: { value: string; onChange: (v: string) => void; error?: string; label?: string; placeholder?: string; multiline?: boolean; name?: string }) {
  const t = useT();
  const [touched, setTouched] = useState(false);
  const short = touched && value.trim().length > 0 && !reasonOk(value);
  return (
    <Field label={label ?? t('admin.common.reason')} required htmlFor={`f-${name}`} hint={error || short ? undefined : t('admin.common.reasonHint')} error={error ?? (short ? t('admin.common.reasonShort') : undefined)}>
      {multiline ? (
        <Textarea id={`f-${name}`} name={name} rows={3} value={value} placeholder={placeholder} data-reason-min={REASON_MIN} onChange={(e) => onChange(e.target.value)} onBlur={() => setTouched(true)} />
      ) : (
        <Input id={`f-${name}`} name={name} value={value} placeholder={placeholder} data-reason-min={REASON_MIN} onChange={(e) => onChange(e.target.value)} onBlur={() => setTouched(true)} />
      )}
    </Field>
  );
}

/** Resets a dialog's local state each time it opens. */
export function useOnOpen(open: boolean, reset: () => void) {
  useEffect(() => {
    if (open) reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}
