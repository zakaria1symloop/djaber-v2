// ADM-05 row windows — the rules a window applies before sending (the server applies them again: `AdminDiscountSchema`).
import { formatNumber } from '@djaber/shared';

/** « Accorder une remise »: a discount in % is 1–100, a discount in DA 1–10 000 000 (`AdminDiscountSchema`). */
export const DISCOUNT_PERCENT_MAX = 100;
export const DISCOUNT_FIXED_MAX = 10_000_000;

export type FieldIssue = { key: string; params?: Record<string, string | number> };

/**
 * What the « Valeur » field of « Accorder une remise » says before anything is sent (QA 13/12, fix 22/12: the refusal of
 * 150 % read « Valeur hors limites. », without the limit). Nothing typed yet, or a value inside its limits ⇒ no message.
 */
export const discountValueIssue = (kind: 'percent' | 'fixed', value: string): FieldIssue | undefined => {
  const n = Number(value);
  if (value.trim() === '' || !Number.isFinite(n)) return undefined;
  if (kind === 'percent') return n > DISCOUNT_PERCENT_MAX ? { key: 'admin.validation.percentRange' } : undefined;
  return n > DISCOUNT_FIXED_MAX ? { key: 'validation.range', params: { min: 1, max: formatNumber(DISCOUNT_FIXED_MAX) } } : undefined;
};

/**
 * ADM-05 header of « Abonnements »: what each button needs (01-nest-module-map §3.2 `admin.billing.write` = « plans,
 * subscriptions, invoices `mark-paid` + export, … »). Super admin test 22/12 SUB-014: « Exporter comptabilité » was shown
 * to every role that reads the desk, and the server answered them 202 — the accounting file is a finance write.
 */
export const DESK_HEADER_PERMISSION = { export: 'admin.billing.write', create: 'admin.billing.write', pay: 'admin.billing.write' } as const;
export type DeskHeaderAction = keyof typeof DESK_HEADER_PERMISSION;

/** The header buttons a reader gets, in their order on the screen; a role without the permission sees no button. */
export const deskHeaderActions = (can: (key: (typeof DESK_HEADER_PERMISSION)[DeskHeaderAction]) => boolean): DeskHeaderAction[] =>
  (Object.keys(DESK_HEADER_PERMISSION) as DeskHeaderAction[]).filter((a) => can(DESK_HEADER_PERMISSION[a]));
