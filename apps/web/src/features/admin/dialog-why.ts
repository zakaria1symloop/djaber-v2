// Why the primary action of an admin dialog is greyed — one rule for every `AdminDialog` (super admin test 22/12, the four
// groups: « Suspendre », « Ajouter des crédits », « Enregistrer »… greyed with no word). The dialog reads its own fields:
// a reason shorter than its minimum, a required field left empty; a dialog that knows better (nothing changed, the same
// value picked) passes its own sentence (`disabledReason`). Pure: the DOM reading lives in `dialog-kit.tsx`.
import type { TFunction } from '@/lib/i18n';

/** One control of the dialog, as read from the form. */
export type FieldProbe = {
  /** the text of its label, without the « * » */
  label: string;
  /** marked required (`required` / `aria-required`, set by `Field required`) */
  required: boolean;
  value: string;
  /** minimum length of a reason field (`ReasonField`), undefined for the others */
  reasonMin?: number;
};
export type Blocking = { kind: 'reason'; label: string; min: number } | { kind: 'required'; label: string };

/** What still blocks, in the order of the form. A reason field is judged by its length only (never listed twice). */
export const blockingFields = (probes: readonly FieldProbe[]): Blocking[] => {
  const out: Blocking[] = [];
  for (const p of probes) {
    const value = p.value.trim();
    if (p.reasonMin !== undefined) {
      if (value.length < p.reasonMin) out.push({ kind: 'reason', label: p.label, min: p.reasonMin });
    } else if (p.required && !value) out.push({ kind: 'required', label: p.label });
  }
  return out;
};

/**
 * The sentence shown next to a greyed primary action; null when the action is not greyed. The dialog's own sentence wins;
 * then the fields; a dialog greyed for a cause the form cannot show still says something true.
 */
export const whyDisabled = (t: TFunction, o: { disabled: boolean; explicit?: string | null; blocking: readonly Blocking[] }): string | null => {
  if (!o.disabled) return null;
  if (o.explicit?.trim()) return o.explicit.trim();
  const parts: string[] = [];
  const required = [...new Set(o.blocking.filter((b) => b.kind === 'required').map((b) => b.label).filter(Boolean))];
  const unnamed = o.blocking.some((b) => b.kind === 'required' && !b.label);
  if (required.length) parts.push(t('admin.common.why.required', { fields: required.join(', ') }));
  else if (unnamed) parts.push(t('admin.common.why.requiredUnnamed'));
  const seen = new Set<string>();
  for (const b of o.blocking) {
    if (b.kind !== 'reason' || seen.has(b.label)) continue;
    seen.add(b.label);
    parts.push(b.label ? t('admin.common.why.reason', { label: b.label, min: b.min }) : t('admin.common.why.reasonUnnamed', { min: b.min }));
  }
  return parts.length ? parts.join(' ') : t('admin.common.why.generic');
};
