'use client';
// Shared pieces of the order dialogs (Figma "DLG — Orders & delivery", "DLG — Orders, delivery & clients II"): the
// submit hook (server error inline inside the open dialog, content preserved, 409 → conflict), the footer, the
// vertical radio list and the context line "#CMD-1042 · Nouvelle · Amina B. · 9 400 DA".
import { formatMoney } from '@djaber/shared';
import { Button, cn, onRadioGroupKeyDown, radioTabIndex } from '@djaber/ui';
import { useEffect, useRef, useState } from 'react';
import { closedDayOf } from '@/components/closed-day-hint';
import { ApiError } from '@/lib/api';
import { conflictFieldKeys, conflictOf } from '@/lib/conflict';
import { errorMessage } from '@/lib/forms';
import { useT, type TFunction } from '@/lib/i18n';
import { docRef, iso, ltr } from '@/lib/format-message';
import { uuid } from '@/lib/uuid';
import type { Order } from '../contracts';
import { stockFigures } from '../logic';

export type DialogBaseProps = { order: Order; onClose: () => void; onDone: (order?: Order | null) => void | Promise<void> };

/** Message of a refused write: the localized server message + its code ("… (ORDER_PAYMENT_LOCKED)"). */
export const refusal = (e: unknown, t: TFunction): string => {
  const message = errorMessage(e, t);
  // row 95 (client list 29/11): « Stock insuffisant pour X » with the figures — in stock, held by the other orders, free
  const f = e instanceof ApiError && e.code === 'ORDER_INSUFFICIENT_STOCK' ? stockFigures(e.body.details) : null;
  return f ? `${message} ${t('orders.stock.figures', f)}` : message;
};

/** Row 106: the refusal says to choose the variant of a line — with the action that opens the items of the order. */
export function ChooseVariantButton({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <Button size="sm" onClick={onClick} data-testid="choose-variant">
      {t('orders.variant.choose')}
    </Button>
  );
}

/**
 * One submit of a dialog: busy flag, inline error, field errors of the envelope, conflict (409 CONFLICT) and the
 * Idempotency-Key created when the dialog opened (kept across retries, renewed after a success).
 */
export function useDialogSubmit<T>(run: (key: string) => Promise<T>) {
  const t = useT();
  const key = useRef(uuid());
  const [busy, setBusy] = useState(false);
  const [error, setErrorText] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const setError = (text: string | null) => {
    setErrorText(text);
    setCode(null);
  };
  const [fields, setFields] = useState<Record<string, string>>({});
  const [conflict, setConflict] = useState<ReturnType<typeof conflictOf<Order>>>(null);
  // journey J06r-3: the day of a `CASH_DAY_CLOSED` refusal — the dialog shows how to reopen it (`<ClosedDayHint>`)
  const [closedDay, setClosedDay] = useState<string | null>(null);
  const submit = async (): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    setClosedDay(null);
    setFields({});
    try {
      const r = await run(key.current);
      key.current = uuid();
      return r;
    } catch (e) {
      const c = conflictOf<Order>(e);
      if (c) setConflict(c);
      // A 409 is said inside the dialog too (run of 22/12, SUP-010): only the order dialogs open the « Modifié par quelqu'un
      // d'autre » window, every other dialog built on this hook stayed silent and open — a canned reply saved with a key
      // already used showed nothing. A conflict that names its field says that field's sentence (« Déjà utilisé… »).
      const taken = conflictFieldKeys(e);
      setError(taken.length ? taken.map((k) => (t.has(k) ? t(k) : k)).join(' ') : refusal(e, t));
      setClosedDay(closedDayOf(e));
      if (e instanceof ApiError) {
        setCode(e.code);
        setFields(e.body.fields ?? {});
      }
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  const fieldError = (name: string, limits?: Record<string, string | number>) => (fields[name] ? (t.has(fields[name]!) ? t(fields[name]!, { max: '', min: '', ...limits }) : fields[name]) : undefined);
  // closing the conflict window takes its inline sentence away with it (the dialog is reloaded or left as it was)
  const clearConflict = () => {
    setConflict(null);
    setError(null);
  };
  return { submit, busy, error, code, setError, closedDay, fieldError, conflict, clearConflict };
}

/** Resets a dialog's local state each time it opens on an order. */
export function useOnOpen(open: boolean, reset: () => void) {
  const ref = useRef(reset);
  ref.current = reset;
  useEffect(() => {
    if (open) ref.current();
  }, [open]);
}

export function DialogFooter({ onClose, busy, onSubmit, label, danger, disabled, disabledReason, closeLabel, note }: { onClose: () => void; busy: boolean; onSubmit: () => void; label: string; danger?: boolean; disabled?: boolean; disabledReason?: string; closeLabel?: string; note?: React.ReactNode }) {
  const t = useT();
  return (
    <>
      {note ? <p className="me-auto max-w-[55%] ts-label-micro !normal-case text-text-muted">{note}</p> : null}
      <Button variant="ghost" onClick={onClose} disabled={busy}>
        {closeLabel ?? t('action.cancel')}
      </Button>
      <Button variant={danger ? 'danger' : 'primary'} onClick={onSubmit} loading={busy} disabled={disabled} disabledReason={disabledReason} data-testid="dialog-submit">
        {label}
      </Button>
    </>
  );
}

/** Vertical radio list of the dialogs ("○ Client injoignable (3 appels)" + grey sub line). */
export function RadioList<V extends string>({ label, value, onChange, options, disabled }: { label: string; value: V | null; onChange: (v: V) => void; options: { value: V; label: string; description?: string; tone?: 'danger' }[]; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-col gap-0.5">
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            // journey re-run J14r-4 (18/11): one Tab stop for the group, the arrows move and choose (WAI-ARIA radio group) — « دخول / خروج »
            // of the Caisse manual row was two Tab stops and ↑ ↓ did nothing
            tabIndex={radioTabIndex(i, options.findIndex((x) => x.value === value))}
            onKeyDown={(e) => onRadioGroupKeyDown(e)}
            disabled={disabled}
            data-value={o.value}
            onClick={() => onChange(o.value)}
            className="flex items-start gap-2.5 rounded-[6px] px-1.5 py-1.5 text-start hover:bg-ink-raised disabled:opacity-50"
          >
            <span aria-hidden className={cn('mt-1 size-3 shrink-0 rounded-full border', on ? 'border-white bg-white' : 'border-text-muted')} />
            <span className="min-w-0">
              <span className={cn('block text-[13px]', o.tone === 'danger' && 'text-accent-alert')}>{o.label}</span>
              {o.description ? <span className="block ts-label-micro !normal-case text-text-muted">{o.description}</span> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * "#CMD-1042 · Nouvelle · Amina B. · 9 400 DA" — journey J14v-1: in Arabic the number, the name and the amount are isolates (the « # » moved to
 * the other end: « CMD-1003# · مؤكَّد · … »), as the page title and the payment / delivered dialogs
 */
export const orderContext = (t: TFunction, o: Pick<Order, 'number' | 'status' | 'clientName' | 'total'>): string =>
  [docRef(t, o.number), t(`enum.Order.status.${o.status}`), t.locale === 'ar' ? iso(o.clientName) : o.clientName, t.locale === 'ar' ? ltr(formatMoney(o.total)) : formatMoney(o.total)].join(' · ');
