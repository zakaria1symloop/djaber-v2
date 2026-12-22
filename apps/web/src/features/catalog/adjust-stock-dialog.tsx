'use client';
// "Ajuster le stock" — Figma "GDS-01 — Stock dashboard (advanced) + adjust dialog" and DLG GDS II "Ajuster le stock — cas":
// variant required on a variant product (PRODUCT_HAS_VARIANTS), Entrée / Sortie / Définir, reason required, note,
// result preview, STOCK_INSUFFICIENT inline with "Forcer (stock négatif)", zero quantity disabled (STOCK_QUANTITY_ZERO).
// `POST /stock/adjustments` with an Idempotency-Key created when the dialog opens and reused on retry.
// Client row 95 (shop option `reservedStockRemoval`, owner decision 21/12/2026): a « Sortie » / « Définir » that would take
// units held by open orders says how many are reserved and how many are free before saving — `warn` (default): saved only
// with « Forcer »; `refuse`: never saved, no « Forcer »; `allow`: nothing said, as before 21/12. Same rule as the API.
import { completeShopOptions, formatMoney, formatNumber, LOSS_REASONS, movementUnitCost, movementValue, reservedRemovalRefusal, stockAdjustmentReasons, type StockAdjustmentInput } from '@djaber/shared';
import { Button, Checkbox, Combobox, Dialog, Field, FormAlert, Input, NumberInput, RadioCards, Select, Skeleton, toast, type ComboOption } from '@djaber/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { ApiError } from '@/lib/api';
import { errorMessage } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { useCan, useSession, useWorkspaceId } from '@/lib/session';
import { catalogApi, useCatalogRefresh, useProduct } from './api';
import type { ProductListItem, Variant } from './contracts';
import { uuid } from '@/lib/uuid';

export type AdjustTarget = Pick<ProductListItem, 'id' | 'name' | 'trackStock' | 'hasVariants' | 'stock'> & { variants?: Variant[] };
type Kind = StockAdjustmentInput['type'];

/** Quantity after the adjustment (`set` = exact value). */
export const adjustedStock = (current: number, type: Kind, quantity: number): number => (type === 'in' ? current + quantity : type === 'out' ? current - quantity : quantity);

/**
 * What the dialog does with « Forcer » (client row 95 + L76): `needed` — the adjustment is not saved without the box (it goes
 * below zero, or takes reserved units under `warn`); `refused` — the box cannot pass it (reserved units under `refuse`), so
 * it is not offered; `label` — the wording of the box for what it forces.
 */
export const forceBox = (o: { insufficient: boolean; reserved: { forceable: boolean } | null }): { needed: boolean; refused: boolean; label: 'stock.adjust.force' | 'stock.adjust.forceReserved' | 'stock.adjust.forceBoth' } => ({
  needed: o.insufficient || !!o.reserved,
  refused: !!o.reserved && !o.reserved.forceable,
  label: o.reserved ? (o.insufficient ? 'stock.adjust.forceBoth' : 'stock.adjust.forceReserved') : 'stock.adjust.force',
});

/**
 * PV-DJABER-03 D11 — what a « Perte » / « Casse » takes out of the stock in money, said before saving: the units that leave ×
 * the purchase price the movement will keep (variant's cost price, else the product's — `movementUnitCost`, the rule of the
 * API). `null` = nothing to say: another reason, no unit leaves, or no purchase price is known.
 */
export const lossValuePreview = (o: { reason: string; current: number | null; after: number | null; productCost: number | null | undefined; variantCost?: number | null }): { units: number; unitCost: number; value: number } | null => {
  if (!(LOSS_REASONS as readonly string[]).includes(o.reason) || o.current === null || o.after === null || o.after >= o.current) return null;
  const unitCost = movementUnitCost(o.productCost, o.variantCost);
  const units = o.current - o.after;
  const value = movementValue(units, unitCost);
  return unitCost === null || value === null ? null : { units, unitCost, value };
};

export function AdjustStockDialog({
  open,
  onClose,
  product,
  variantId,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  /** null ⇒ the dialog starts with a product picker ("Ajuster un stock" on the dashboard / movements) */
  product: AdjustTarget | null;
  /** preselected variant */
  variantId?: string | null;
  onDone?: () => void;
}) {
  const t = useT();
  const ws = useWorkspaceId();
  const canForce = useCan('stock.adjust');
  const { workspace } = useSession();
  const refresh = useCatalogRefresh();
  const [picked, setPicked] = useState<AdjustTarget | null>(null);
  const [search, setSearch] = useState('');
  const [variant, setVariant] = useState('');
  const [type, setType] = useState<Kind>('in');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [force, setForce] = useState(false);
  const [key, setKey] = useState('');
  const [error, setError] = useState<{ message: string; code: string | null } | null>(null);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPicked(null);
    setSearch('');
    setVariant(variantId ?? '');
    setType('in');
    setQuantity('');
    setReason('');
    setNote('');
    setForce(false);
    setError(null);
    setTouched(false);
    setKey(uuid());
  }, [open, variantId, product?.id]);

  const target = product ?? picked;
  // the variants (and the fresh quantity) come from the product itself
  const detail = useProduct(open && target ? target.id : null);
  const variants = useMemo(() => (detail.data?.variants ?? target?.variants ?? []).filter((v) => v.isActive), [detail.data, target]);
  const hasVariants = detail.data?.hasVariants ?? target?.hasVariants ?? false;
  const selected = variants.find((v) => v.id === variant) ?? null;
  const current = hasVariants ? (selected?.stock ?? null) : (detail.data?.stock ?? target?.stock ?? 0);
  const targetName = target ? (selected ? `${target.name} · ${selected.name}` : target.name) : '';

  const candidates = useQuery({
    queryKey: [ws, 'products', 'picker', search],
    queryFn: () => catalogApi.products({ q: search.trim().length >= 2 ? search.trim() : '', type: ['stock'], status: ['active'], pageSize: 25, page: 1, sort: 'name' }),
    enabled: open && !product && !!ws,
  });
  const options: ComboOption[] = (candidates.data?.rows ?? []).map((p) => ({ value: p.id, label: p.name, hint: p.sku }));

  const qty = quantity === '' ? null : Number(quantity);
  const after = current !== null && qty !== null ? adjustedStock(current, type, qty) : null;
  const zero = qty !== null && (type === 'set' ? current !== null && qty === current : qty === 0);
  // client list L76 (02/12): a product sold at zero stock goes below 0 on an adjustment too — no « Stock insuffisant », no « Forcer »
  const backorder = (detail.data?.sellOutOfStock ?? false) && (detail.data?.trackStock ?? true);
  const insufficient = type === 'out' && after !== null && after < 0 && !backorder;
  const missingVariant = hasVariants && !selected;
  // client row 95: the units the open orders hold on what is adjusted (`GET /products/:id`; a product sold beyond its stock
  // holds none) and, when this adjustment would take some of them, the figures the dialog says before saving
  const reserved = hasVariants ? (selected?.reserved ?? 0) : (detail.data?.stockDetail.reserved ?? 0);
  const takesReserved = current !== null && after !== null ? reservedRemovalRefusal({ choice: completeShopOptions(workspace?.options).reservedStockRemoval, before: current, after, reserved }) : null;
  const box = forceBox({ insufficient, reserved: takesReserved });
  // « Forcer » counts only while its box is shown (never sent for an adjustment that needs no force, or that the shop refuses)
  const forced = force && canForce && box.needed && !box.refused;
  const blocked = box.needed && !forced;
  const invalid = !target || missingVariant || qty === null || zero || !reason || blocked;
  // D11: the value a loss / a breakage takes out (advanced stock mode: the simple mode keeps no purchase price)
  const lossValue = workspace?.stockMode === 'advanced' && detail.data && !missingVariant ? lossValuePreview({ reason, current, after, productCost: detail.data.costPrice, variantCost: selected?.costPrice }) : null;

  const save = useMutation({
    mutationFn: () =>
      catalogApi.adjust(
        { productId: target!.id, variantId: hasVariants ? variant : null, type, quantity: qty!, reason: reason as StockAdjustmentInput['reason'], note: note.trim() || null, ...(forced ? { force: true } : {}) },
        key,
      ),
  });
  const submit = async () => {
    setTouched(true);
    if (invalid || !target) return;
    setError(null);
    try {
      await save.mutateAsync();
      toast(t('stock.adjust.done', { name: targetName }));
      onDone?.();
      // closed before the refetch: the fresh (possibly forced negative) stock never flashes « Stock insuffisant » (STOCK-12)
      onClose();
      void refresh({ productId: target.id });
    } catch (e) {
      // the same key replays the stored answer; a refused request needs a new key for the corrected attempt
      setKey(uuid());
      setError({ message: errorMessage(e, t), code: e instanceof ApiError ? e.code : null });
      if (e instanceof ApiError && e.code === 'STOCK_INSUFFICIENT') void detail.refetch();
    }
  };

  const busy = save.isPending;
  const service = !!target && (detail.data?.trackStock ?? target.trackStock) === false;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && !busy && onClose()}
      title={t('dialog.adjustStock.title')}
      description={target ? `${target.name}${hasVariants ? ` · ${t('stock.adjust.variantProduct')}` : ''}` : undefined}
      closeLabel={t('action.close')}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('action.cancel')}
          </Button>
          <Button variant="primary" onClick={submit} loading={busy} disabled={service} disabledReason={zero ? t('error.STOCK_QUANTITY_ZERO') : !reason ? t('stock.adjust.reasonMissing') : undefined}>
            {t('stock.adjust.submit')}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {!product ? (
          <Field label={t('stock.adjust.product')} htmlFor="adj-product" required error={touched && !target ? t('validation.required') : undefined}>
            <Combobox
              id="adj-product"
              value={picked?.id ?? null}
              onChange={(id) => {
                const row = candidates.data?.rows.find((p) => p.id === id) ?? null;
                setPicked(row);
                setVariant('');
              }}
              options={picked && !options.some((o) => o.value === picked.id) ? [{ value: picked.id, label: picked.name }, ...options] : options}
              onSearch={setSearch}
              loading={candidates.isFetching}
              placeholder={t('stock.adjust.productPlaceholder')}
              searchPlaceholder={t('stock.adjust.productSearch')}
              emptyLabel={t('state.list.filteredEmpty.title')}
              disabled={busy}
              invalid={touched && !target}
            />
          </Field>
        ) : null}

        {service ? <FormAlert tone="warning">{t('error.PRODUCT_NOT_STOCK_TRACKED')}</FormAlert> : null}

        {target && hasVariants ? (
          detail.isPending && !variants.length ? (
            <Skeleton className="h-10" />
          ) : (
            <Field label={t('stock.adjust.variant')} htmlFor="adj-variant" required hint={t('stock.adjust.variantHint')} error={(touched && missingVariant) || error?.code === 'PRODUCT_HAS_VARIANTS' || error?.code === 'VARIANT_REQUIRED' ? t('error.PRODUCT_HAS_VARIANTS') : undefined}>
              <Select id="adj-variant" value={variant} disabled={busy} aria-invalid={touched && missingVariant} onChange={(e) => setVariant(e.target.value)}>
                <option value="">{t('stock.adjust.variantPlaceholder')}</option>
                {variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {t('stock.adjust.variantOption', { name: v.name, stock: formatNumber(v.stock) })}
                  </option>
                ))}
              </Select>
            </Field>
          )
        ) : null}

        <RadioCards<Kind>
          label={t('stock.adjust.type')}
          value={type}
          onChange={(v) => {
            setType(v);
            setForce(false);
            // row 105 (client list 29/11): a reason of the other direction is not kept (« Perte » then « Entrée »)
            if (reason && !(stockAdjustmentReasons(v) as readonly string[]).includes(reason)) setReason('');
          }}
          options={[
            { value: 'in', label: t('stock.adjust.in'), description: t('stock.adjust.inHint') },
            { value: 'out', label: t('stock.adjust.out'), description: t('stock.adjust.outHint') },
            { value: 'set', label: t('stock.adjust.set'), description: t('stock.adjust.setHint') },
          ]}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('common.quantity')} htmlFor="adj-qty" required error={touched && qty === null ? t('validation.quantity') : zero ? t('error.STOCK_QUANTITY_ZERO') : undefined}>
            <NumberInput id="adj-qty" value={quantity} onValueChange={setQuantity} disabled={busy || service} maxDigits={7} aria-invalid={(touched && qty === null) || zero} />
          </Field>
          <Field label={t('common.reason')} htmlFor="adj-reason" required error={touched && !reason ? t('validation.required') : undefined}>
            <Select id="adj-reason" value={reason} disabled={busy || service} aria-invalid={touched && !reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">{t('stock.adjust.reasonPlaceholder')}</option>
              {stockAdjustmentReasons(type).map((r) => (
                <option key={r} value={r}>
                  {t(`enum.StockMovement.reason.${r}`)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label={t('common.note')} htmlFor="adj-note">
          <Input id="adj-note" value={note} maxLength={255} disabled={busy || service} onChange={(e) => setNote(e.target.value)} />
        </Field>

        {box.needed && current !== null ? (
          <FormAlert>
            {insufficient ? t('stock.adjust.insufficient', { name: selected?.name ?? target?.name ?? '', count: current }) : null}
            {takesReserved ? (
              <span className={insufficient ? 'mt-2 block' : 'block'} data-testid="adjust-reserved">
                {t('stock.adjust.reserved', { name: targetName, reserved: takesReserved.reserved, free: takesReserved.free, stock: formatNumber(current) })} {t(box.refused ? 'stock.adjust.reservedRefused' : 'stock.adjust.reservedForce')}
              </span>
            ) : null}
            {canForce && !box.refused ? (
              <label className="mt-2 flex cursor-pointer items-center gap-2 normal-case text-text-primary">
                <Checkbox checked={force} disabled={busy} onChange={(e) => setForce(e.target.checked)} />
                {t(box.label)}
              </label>
            ) : null}
          </FormAlert>
        ) : null}
        {error && !(error.code === 'PRODUCT_HAS_VARIANTS' || error.code === 'VARIANT_REQUIRED') ? <FormAlert>{error.message}</FormAlert> : null}

        {target && current !== null && after !== null && !zero ? (
          <p className="ts-label-meta text-text-muted" data-testid="adjust-preview">
            {t(blocked ? 'stock.adjust.previewBlocked' : backorder && after < 0 && after < current ? 'stock.adjust.previewBackorder' : 'stock.adjust.preview', {
              // J07-11: a variant is named with its product (« Pull laine · S passe de 9 à 8 »)
              name: selected ? `${target.name} · ${selected.name}` : target.name,
              from: formatNumber(current),
              to: `${after < 0 ? '−' : ''}${formatNumber(Math.abs(after))}`,
              // the type the journal shows for the row written (`adjustment_in` / `adjustment_out`, 04 §20) — STOCK-12
              type: t(`enum.StockMovement.type.${type === 'in' || (type === 'set' && after > current) ? 'adjustment_in' : 'adjustment_out'}`),
            })}
          </p>
        ) : null}
        {lossValue && !zero ? (
          <p className="text-[13px] text-text-secondary" data-testid="adjust-loss-value">
            {t('stock.adjust.lossValue', { amount: formatMoney(lossValue.value), units: formatNumber(lossValue.units), unit: formatMoney(lossValue.unitCost) })}
          </p>
        ) : null}
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden>
          {t('stock.adjust.submit')}
        </button>
      </form>
    </Dialog>
  );
}
