'use client';
// PV-DJABER-03 D6 / D9 (owner decision 22/12/2026) — « Société de livraison souhaitée » of an order: the company the customer
// prefers and who named it (the customer, a member of the team, or the platform: the cheapest one for a home delivery). It is
// INFORMATION ONLY: the parcel is sent with the company the team picks in « Envoyer au transporteur » — nothing here preselects it.
//   - the block of the order page (see / set / change / clear, `PATCH /orders/:id { preferredCourierId }`);
//   - the field of the call step of « Appeler & confirmer » (sent with the call, `POST /orders/:id/calls`);
//   - the reminder line of « Envoyer au transporteur ».
import { Field, FormAlert, OrderBlock, Select } from '@djaber/ui';
import { useState } from 'react';
import { useCouriers } from '@/features/delivery/api';
import type { CourierAccount } from '@/features/delivery/contracts';
import { useT } from '@/lib/i18n';
import type { Order } from './contracts';

type Preferred = Order['preferredCourier'];
export type CourierOption = { id: string; name: string };

/**
 * The companies the team may pick: the shop's active courier accounts by their « Nom affiché », plus the one already recorded when
 * its account was switched off since (it stays readable and can only be replaced or cleared).
 */
export function preferredCourierOptions(couriers: Pick<CourierAccount, 'id' | 'displayName' | 'isActive'>[] | undefined, current: Preferred): CourierOption[] {
  const active = (couriers ?? []).filter((c) => c.isActive).map((c) => ({ id: c.id, name: c.displayName }));
  return current && !active.some((c) => c.id === current.id) ? [...active, { id: current.id, name: current.displayName }] : active;
}

/** Is there something to choose or to show? Two companies or more, or a company already recorded. */
export const preferredCourierShown = (options: CourierOption[], current: Preferred): boolean => options.length >= 2 || !!current;

/** « Yalidine · choisie par le client » — the recorded company and who named it; null when none. */
export function usePreferredCourierText(): (p: Preferred) => string | null {
  const t = useT();
  return (p) => (p ? `${p.displayName} · ${t(`orders.preferredCourier.by.${p.by}`)}` : null);
}

/** The select of both places: « Aucune préférence » + the companies. */
export function PreferredCourierSelect({ id, value, onChange, options, disabled }: { id: string; value: string | null; onChange: (id: string | null) => void; options: CourierOption[]; disabled?: boolean }) {
  const t = useT();
  return (
    <Select id={id} value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value || null)} data-testid="preferred-courier-select">
      <option value="">{t('orders.preferredCourier.none')}</option>
      {options.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </Select>
  );
}

/**
 * Order page — « SOCIÉTÉ DE LIVRAISON SOUHAITÉE ». Read-only when the order is closed or the member cannot edit orders; else the
 * change is saved as soon as it is picked (`onSave` answers the error text to show, or null).
 */
export function PreferredCourierBlock({ order, editable, onSave }: { order: Order; editable: boolean; onSave: (courierId: string | null) => Promise<string | null> }) {
  const t = useT();
  const couriers = useCouriers(editable);
  const text = usePreferredCourierText();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = order.preferredCourier;
  const options = preferredCourierOptions(couriers.data, current);
  const canChoose = editable && preferredCourierShown(options, current);
  // nothing recorded and nothing to choose from (one courier account, or none): the block would only say « aucune »
  if (!current && !canChoose) return null;
  const pick = async (courierId: string | null) => {
    if (courierId === (current?.id ?? null)) return;
    setSaving(true);
    setError(null);
    setError(await onSave(courierId));
    setSaving(false);
  };
  return (
    <OrderBlock label={t('orders.preferredCourier.title')} bodyClassName="flex flex-col gap-2 p-4" data-testid="preferred-courier-block">
      <p className="ts-body" data-testid="preferred-courier-current">
        {text(current) ?? t('orders.preferredCourier.empty')}
      </p>
      {canChoose ? (
        <Field label={t('orders.preferredCourier.change')} htmlFor="preferred-courier">
          <PreferredCourierSelect id="preferred-courier" value={current?.id ?? null} onChange={(v) => void pick(v)} options={options} disabled={saving} />
        </Field>
      ) : null}
      {error ? <FormAlert>{error}</FormAlert> : null}
      <p className="ts-label-micro !normal-case text-text-muted">{t('orders.preferredCourier.infoOnly')}</p>
    </OrderBlock>
  );
}

/** « Envoyer au transporteur » — the reminder of the customer's wish. It selects nothing: the team keeps its choice. */
export function PreferredCourierNote({ order }: { order: Pick<Order, 'preferredCourier'> }) {
  const t = useT();
  const text = usePreferredCourierText();
  if (!order.preferredCourier) return null;
  return (
    <FormAlert tone="info">
      <span data-testid="preferred-courier-note">{t('orders.preferredCourier.sendNote', { courier: text(order.preferredCourier) ?? '' })}</span>
    </FormAlert>
  );
}
