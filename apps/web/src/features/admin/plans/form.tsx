'use client';
// ADM-04 plan form state shared by DLG "Créer un plan" and the inline editor "Modifier « … » (Plan.version n → n+1)".
// −1 = illimité; at least one limit > 0 (AT-BIL-09); yearly discount shown automatically.
import { PLAN_FEATURES } from '@djaber/shared';
import { Field, Input, NumberInput } from '@djaber/ui';
import { CheckChip } from '@djaber/ui';
import { useT } from '@/lib/i18n';

// the draft and its mapping to / from the API are pure (`./draft`, unit-tested): this file keeps the fields
export * from './draft';

/** Signed integer field (−1 = illimité). */
export function SignedField({ id, label, value, onChange, error, required, hint }: { id: string; label: string; value: string; onChange: (v: string) => void; error?: string; required?: boolean; hint?: string }) {
  return (
    <Field label={label} htmlFor={id} error={error} required={required} hint={hint}>
      <Input id={id} inputMode="numeric" dir="ltr" value={value} onChange={(e) => onChange(e.target.value.replace(/[^\d-]/g, '').replace(/(?!^)-/g, ''))} />
    </Field>
  );
}

export function MoneyField({ id, label, value, onChange, error, required, hint }: { id: string; label: string; value: string; onChange: (v: string) => void; error?: string; required?: boolean; hint?: string }) {
  return (
    <Field label={label} htmlFor={id} error={error} required={required} hint={hint}>
      <NumberInput id={id} value={value} onValueChange={onChange} />
    </Field>
  );
}

export function FeatureChips({ value, onChange, disabled }: { value: string[]; onChange: (v: string[]) => void; disabled?: boolean }) {
  const t = useT();
  return (
    <div role="group" aria-label={t('admin.plans.form.features')} className="flex flex-wrap gap-2">
      {PLAN_FEATURES.map((k) => (
        <CheckChip key={k} name={`feature-${k}`} checked={value.includes(k)} disabled={disabled} onChange={(on) => onChange(on ? [...value, k] : value.filter((x) => x !== k))}>
          {t(`admin.plans.feature.${k}`)}
        </CheckChip>
      ))}
    </div>
  );
}
