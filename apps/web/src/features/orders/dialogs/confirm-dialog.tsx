'use client';
// "Confirmer la commande #CMD-1042" (Figma ORD-07 — Confirm order dialog — outcome step; 12 §5 "Confirm dialog"):
// 1 · VÉRIFIER (contact, region, items, totals, last calls; address missing ⇒ blocked ORDER_ADDRESS_REQUIRED) →
// 2 · APPEL (CallResult + note; `picked_up` confirms the order server-side) → 3 · RÉSULTAT (status result, Préparer,
// Envoyer au transporteur enabled only with a courier — server descriptor — , Fermer). Also "Résultat de l'appel".
// PV Djaber 28/12/2026 point 4: on « Client a répondu » an Admin+ (`orders.money`) may lower the price — a fixed amount or a
// percentage of the products — and sees the new total, what he gives and the margin left; saved as the order's discount.
import { formatMoney, formatPhoneDz, isWilayaSeat } from '@djaber/shared';
import { Button, ChecksNote, Dialog, Field, FormAlert, Ltr, MoneyInput, NumberInput, SegmentedControl, StepChips, toast, Tooltip, type StepChip } from '@djaber/ui';
import { Phone } from 'lucide-react';
import { useState } from 'react';
import { actionState } from '@/lib/actions';
import { useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { ORDER_ACTION } from '../action-keys';
import { ordersApi } from '../api';
import { ORDER_NO_ANSWER_PROPOSAL_AT, type Order } from '../contracts';
import { useCouriers } from '@/features/delivery/api';
import { PreferredCourierSelect, preferredCourierOptions, preferredCourierShown, usePreferredCourierText } from '../preferred-courier';
import { addressMissing, algiersTime, confirmChecks, linesWithoutVariant, newestFirst, reductionPreview, shortStockNames, unansweredCalls, type CallReduction } from '../logic';
import { CallResultPill } from '../ui';
import { ChooseVariantButton, useDialogSubmit, useOnOpen, type DialogBaseProps } from './common';
import { emptyOutcome, OutcomeFields, outcomeErrors, type OutcomeValue } from './outcome';
import { docRef } from '@/lib/format-message';

type Step = 'review' | 'call' | 'result';

/** Contact card shared by the steps: name, phone (tel: link), region · address, total and the items line. */
function ContactCard({ order }: { order: Order }) {
  const t = useT();
  const misses = unansweredCalls(order);
  const a = order.address;
  const region = a ? [a.wilayaName, isWilayaSeat(a.communeText, a.wilayaName) ? null : a.communeText, a.isStopdesk ? (a.stopdeskName ?? t('common.stopdesk')) : a.address].filter(Boolean).join(' · ') : t('orders.confirm.noAddress');
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 rounded-card bg-ink-raised px-4 py-3" data-testid="confirm-contact">
      <div className="min-w-0">
        <div className="text-[14px] font-medium">{order.clientName}</div>
        <a href={`tel:${order.clientPhone}`} className="inline-flex items-center gap-1.5 text-[13px] text-accent-inbound hover:underline">
          <Ltr>{formatPhoneDz(order.clientPhone)}</Ltr>
          <Phone className="size-3.5" aria-hidden />
          {t('orders.confirm.call')}
        </a>
        <div className={a ? 'text-[13px] text-text-secondary' : 'text-[13px] text-accent-alert'}>{region}</div>
      </div>
      <div className="text-end">
        <Ltr className="ts-numeral-l">{formatMoney(order.total)}</Ltr>
        <div className="ts-label-micro text-text-muted">
          {[t('orders.confirm.items', { count: order.itemCount }), !order.address?.wilayaId ? t('orders.confirm.feeUnknown') : order.deliveryFee === 0 ? t('orders.confirm.freeDelivery') : t('orders.confirm.delivery', { amount: formatMoney(order.deliveryFee) }), t(`enum.Order.paymentMethod.${order.paymentMethod}`)].join(' · ')}
        </div>
        {misses ? <div className="ts-label-micro text-accent-starred">{t('orders.confirm.previousMisses', { count: misses })}</div> : null}
      </div>
    </div>
  );
}

export function ConfirmOrderDialog({ order, open, onClose, onDone, onAddress, onPrepare, onSendToCourier, onChooseVariant, mode = 'confirm' }: DialogBaseProps & { open: boolean; onAddress: () => void; /** opens the items of the order (row 106) */ onChooseVariant: () => void; onPrepare: (o: Order) => void; onSendToCourier: (o: Order) => void; mode?: 'confirm' | 'log' }) {
  const t = useT();
  const [step, setStep] = useState<Step>(mode === 'log' ? 'call' : 'review');
  const [outcome, setOutcome] = useState<OutcomeValue>(emptyOutcome());
  const [touched, setTouched] = useState(false);
  const [fresh, setFresh] = useState<Order | null>(null);
  const [statusAtOpen, setStatusAtOpen] = useState(order.status);
  // PV-DJABER-03 D6: on the call the team records or changes the delivery company the customer prefers (information only)
  const [courier, setCourier] = useState<string | null>(order.preferredCourier?.id ?? null);
  const [reduction, setReduction] = useState<CallReduction>({ kind: 'amount', value: '' });
  const { can } = useSession();
  // the reduction saved by a first try whose call log then failed: a retry does not take it off twice
  const [reductionSaved, setReductionSaved] = useState<number | null>(null);
  const callOpen = ['new', 'confirmed', 'preparing'].includes(order.status) && !order.noDelivery;
  const couriers = useCouriers(open && callOpen);
  const courierOptions = preferredCourierOptions(couriers.data, order.preferredCourier);
  const courierText = usePreferredCourierText();
  useOnOpen(open, () => {
    setCourier(order.preferredCourier?.id ?? null);
    setReduction({ kind: 'amount', value: '' });
    setReductionSaved(null);
    setStep(mode === 'log' ? 'call' : 'review');
    setOutcome(mode === 'confirm' ? { ...emptyOutcome(), result: 'picked_up' } : emptyOutcome());
    setTouched(false);
    setFresh(null);
    setStatusAtOpen(order.status);
  });
  const missing = addressMissing(order);
  const checks = confirmChecks(order);
  // client list L95 (Houssem live 24/11): « la commande peut être confirmée. Le stock est déjà réservé. » above the refusal « Stock
  // insuffisant pour … » — a line the stock no longer covers is said before the confirmation, with the way out
  const short = order.status === 'new' ? shortStockNames(order.items) : [];
  // row 106 (client list 29/11): a line without variant of a product that now has some — said before the call, with the way out
  const noVariant = order.status === 'new' ? linesWithoutVariant(order.items) : [];
  const errors = touched ? outcomeErrors(outcome) : {};
  // point 4: the reduction is offered when the customer answered, the order can still be edited and the member may change prices
  const reductionShown = outcome.result === 'picked_up' && can('orders.money') && !!actionState(order.actions, ORDER_ACTION.edit, t).enabled;
  const preview = reductionPreview(order, reduction);
  const s = useDialogSubmit(async () => {
    const giving = reductionShown && preview.amount > 0;
    const wanted = giving ? preview.amount : 0;
    const already = reductionSaved ?? 0;
    if (wanted !== already) {
      // added to the discount already given; the delivery fee is kept (a gesture never adds a fee)
      const base = reductionSaved === null ? order : await ordersApi.order(order.id);
      await ordersApi.update(order.id, { version: base.version, discount: base.discount - already + wanted, deliveryFee: base.deliveryFee });
      setReductionSaved(wanted);
    }
    // the company is sent only when the member changed it (absent = unchanged; null = cleared)
    const preferred = callOpen && courier !== (order.preferredCourier?.id ?? null) ? { preferredCourierId: courier } : {};
    const given = giving ? t('orders.reduction.callNote', { amount: formatMoney(preview.amount) }) : '';
    const notes = [outcome.notes.trim(), given].filter(Boolean).join(' — ');
    await ordersApi.logCall(order.id, { result: outcome.result!, callbackAt: outcome.callbackAt ?? undefined, notes: notes || undefined, ...preferred });
    // the call answer is the order (or the call row): the result step needs the new state and its actions
    const next = await ordersApi.order(order.id);
    await onDone(next);
    return next;
  });
  const logCall = async () => {
    setTouched(true);
    if (Object.keys(outcomeErrors(outcome)).length) return;
    if (outcome.result === 'picked_up' && missing) return s.setError(t('error.ORDER_ADDRESS_REQUIRED'));
    if (reductionShown && preview.error) return;
    const next = await s.submit();
    if (!next) return;
    setFresh(next);
    if (mode === 'log') {
      toast(t('orders.call.saved'));
      return onClose();
    }
    setStep('result');
  };

  const title = mode === 'log' ? t('dialog.callResult.title') : t('orders.confirm.title', { number: order.number });
  const stepIndex = step === 'review' ? 1 : step === 'call' ? 2 : 3;
  const chips: StepChip[] = (['review', 'call', 'result'] as Step[]).map((k, i) => ({ key: k, label: t(`orders.confirm.step.${k}`), state: i + 1 < stepIndex ? 'done' : i + 1 === stepIndex ? 'active' : 'upcoming' }));
  const description = mode === 'log' ? `${docRef(t, order.number)} · ${order.clientName} · ${t('orders.call.attempt', { count: order.callAttempts + 1 })}` : t('orders.confirm.stepOf', { step: stepIndex, label: t(`orders.confirm.stepTitle.${step}`) });

  const result = fresh ?? order;
  const prepare = actionState(result.actions, ORDER_ACTION.prepare, t);
  const send = actionState(result.actions, ORDER_ACTION.sendToCourier, t);
  // full-test 15/11 ORDERS-06: with « envoi automatique au transporteur » on, confirming queues the parcel — said here, and no
  // second manual send is offered
  const { workspace } = useSession();
  const autoSent = !!workspace?.autoSendToCourier && fresh?.status === 'confirmed' && statusAtOpen === 'new';
  const resultText = (() => {
    if (!fresh) return '';
    if (fresh.status === 'cancelled') return t('orders.confirm.result.cancelled', { number: fresh.number });
    // `order` is already the refreshed order here (the page re-renders after `onDone`): read the outcome, not the old status
    if (outcome.result === 'picked_up' && fresh.confirmationStatus === 'confirmed' && fresh.status === 'confirmed') return t('toast.order.confirmed', { number: fresh.number });
    if (fresh.confirmationStatus === 'callback' && fresh.callbackAt) return t('orders.confirm.result.callback', { time: algiersTime(fresh.callbackAt) });
    if (fresh.confirmationStatus === 'no_answer') return t('orders.confirm.result.noAnswer', { count: fresh.callAttempts });
    return t('orders.call.saved');
  })();

  const footer =
    step === 'review' ? (
      <>
        <Button variant="ghost" onClick={onClose}>
          {t('action.close')}
        </Button>
        <Button variant="primary" onClick={() => setStep('call')} data-testid="confirm-next">
          {t('action.continue')}
        </Button>
      </>
    ) : step === 'call' ? (
      <>
        {mode === 'confirm' ? (
          <Button variant="ghost" onClick={() => setStep('review')} disabled={s.busy}>
            {t('action.back')}
          </Button>
        ) : (
          <Button variant="ghost" onClick={onClose} disabled={s.busy}>
            {t('action.cancel')}
          </Button>
        )}
        <Button variant="primary" onClick={() => void logCall()} loading={s.busy} data-testid="dialog-submit">
          {outcome.result === 'picked_up' && order.status === 'new' ? t('orders.confirm.submit') : t('orders.call.submit')}
        </Button>
      </>
    ) : (
      <>
        {prepare.present ? (
          <Button onClick={() => onPrepare(result)} disabledReason={prepare.enabled ? undefined : prepare.reason}>
            {t('action.prepare')}
          </Button>
        ) : null}
        {send.present && !autoSent ? (
          <Tooltip content={send.reason ?? t('action.sendToCourier')}>
            <span>
              <Button onClick={() => onSendToCourier(result)} disabled={!send.enabled} data-testid="confirm-send">
                {t('action.sendToCourier')}
              </Button>
            </span>
          </Tooltip>
        ) : null}
        <Button variant="primary" onClick={onClose}>
          {t('action.close')}
        </Button>
      </>
    );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !s.busy && onClose()} title={title} description={description} closeLabel={t('action.close')} size="lg" footer={footer}>
      <div className="flex flex-col gap-4" data-testid="confirm-dialog" data-step={step}>
        {mode === 'confirm' ? <StepChips steps={chips} label={t('orders.confirm.steps')} /> : null}
        <ContactCard order={result} />
        {step === 'review' ? (
          <>
            {missing ? (
              <FormAlert>
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span>{t('orders.confirm.addressMissing')}</span>
                  <Button size="sm" onClick={onAddress} data-testid="confirm-address">
                    {t('orders.confirm.completeAddress')}
                  </Button>
                </span>
              </FormAlert>
            ) : null}
            {noVariant.length ? (
              <FormAlert>
                <span className="flex flex-wrap items-center justify-between gap-2" data-testid="confirm-variant-missing">
                  <span>{t('error.ORDER_LINE_VARIANT_MISSING', { product: noVariant.map((i) => i.productName).join(', ') })}</span>
                  <ChooseVariantButton onClick={onChooseVariant} />
                </span>
              </FormAlert>
            ) : null}
            <ul className="divide-y divide-line-hairline rounded-card border border-line-edge" aria-label={t('common.items')}>
              {order.items.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-3 px-3 py-2 text-[13px]">
                  <span className="min-w-0 truncate">
                    {/* journey J06r-4: name and quantity isolated apart (a mixed Latin / Arabic name swallowed « ×2 ») */}
                    <bdi>{i.productName}</bdi>
                    {i.variantName ? (
                      <span className="text-text-muted">
                        {' · '}
                        <bdi>{i.variantName}</bdi>
                      </span>
                    ) : null}{' '}
                    <Ltr className="text-text-muted">{`×${i.quantity}`}</Ltr>
                    {i.stockWarning === 'insufficient' && i.stock ? (
                      <span className="block text-[12px] text-accent-alert" data-testid="confirm-stock-figures">
                        {t('orders.stock.figures', i.stock)}
                      </span>
                    ) : null}
                  </span>
                  <Ltr className="tabular-nums">{formatMoney(i.total)}</Ltr>
                </li>
              ))}
            </ul>
            {order.calls.length ? (
              <div className="flex flex-col gap-1.5">
                <span className="ts-label-section text-text-muted">{t('orders.confirm.lastCalls')}</span>
                {newestFirst(order.calls, (c) => c.calledAt)
                  .slice(0, 3)
                  .map((c) => (
                    <div key={c.id} className="flex flex-wrap items-center gap-2 text-[13px]">
                      <CallResultPill result={c.result} />
                      <span className="ts-label-micro text-text-muted">
                        {c.user.firstName} · <Ltr>{algiersTime(c.calledAt)}</Ltr>
                      </span>
                      {c.notes ? <span className="text-text-secondary">{c.notes}</span> : null}
                    </div>
                  ))}
              </div>
            ) : null}
          </>
        ) : null}
        {step === 'call' ? (
          <>
            {order.status === 'cancelled' || order.status === 'returned' ? <FormAlert tone="warning">{t('orders.call.terminalWarning')}</FormAlert> : null}
            <OutcomeFields value={outcome} onChange={setOutcome} disabled={s.busy} errors={{ result: errors.result && t(errors.result), callbackAt: errors.callbackAt && t(errors.callbackAt, { min: '', max: '' }) }} />
            {/* sweep 22/12: « la commande peut être confirmée » is said of a `new` order only (a shipped one is not confirmed again) */}
            {outcome.result === 'picked_up' && order.status === 'new' ? (
              <ChecksNote
                tone={missing || short.length || noVariant.length ? 'danger' : 'success'}
                items={[
                  { label: t('orders.confirm.check.address'), ok: checks.address },
                  { label: t('orders.confirm.check.wilaya'), ok: checks.wilaya },
                  { label: t('orders.confirm.check.phone'), ok: checks.phone },
                  { label: t('orders.confirm.check.stock'), ok: short.length === 0 },
                  ...(noVariant.length ? [{ label: t('orders.confirm.check.variant'), ok: false }] : []),
                ]}
                text={missing ? t('orders.confirm.checksMissing') : noVariant.length ? t('error.ORDER_LINE_VARIANT_MISSING', { product: noVariant.map((i) => i.productName).join(', ') }) : short.length ? t('orders.confirm.checksStock', { products: short.join(', ') }) : t('orders.confirm.checksOk')}
              />
            ) : null}
            {reductionShown ? (
              <div className="flex flex-col gap-2 rounded-card border border-line-edge px-3 py-3" data-testid="call-reduction">
                <Field
                  label={t('orders.reduction.label')}
                  htmlFor="call-reduction-value"
                  hint={t('orders.reduction.hint')}
                  error={touched || reduction.value ? (preview.error ? t('orders.reduction.tooMuch', { max: formatMoney(Math.max(0, order.subtotal - order.discount)) }) : undefined) : undefined}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <SegmentedControl
                      label={t('orders.reduction.kind')}
                      value={reduction.kind}
                      onChange={(kind) => setReduction({ kind, value: '' })}
                      options={[
                        { value: 'amount', label: t('orders.reduction.amount') },
                        { value: 'percent', label: t('orders.reduction.percent') },
                      ]}
                      disabled={s.busy}
                    />
                    {reduction.kind === 'amount' ? (
                      <MoneyInput id="call-reduction-value" className="w-36" value={reduction.value} onValueChange={(v) => setReduction({ kind: 'amount', value: v })} disabled={s.busy} aria-invalid={!!preview.error} data-testid="call-reduction-value" />
                    ) : (
                      <NumberInput id="call-reduction-value" className="w-28" suffix="%" maxDigits={3} value={reduction.value} onValueChange={(v) => setReduction({ kind: 'percent', value: v })} disabled={s.busy} aria-invalid={!!preview.error} data-testid="call-reduction-value" />
                    )}
                  </div>
                </Field>
                {preview.amount > 0 ? (
                  <div className="flex flex-col gap-0.5 text-[13px]" data-testid="call-reduction-summary">
                    <span>{t('orders.reduction.newTotal', { total: formatMoney(preview.total), before: formatMoney(order.total) })}</span>
                    <span className="text-accent-starred">{t('orders.reduction.given', { amount: formatMoney(preview.amount) })}</span>
                    {preview.marginAfter !== null && preview.marginBefore !== null ? (
                      <span className={preview.marginAfter < 0 ? 'text-accent-alert' : 'text-text-secondary'} data-testid="call-reduction-margin">
                        {preview.marginAfter < 0 ? t('orders.reduction.loss', { amount: formatMoney(-preview.marginAfter) }) : t('orders.reduction.margin', { after: formatMoney(preview.marginAfter), before: formatMoney(preview.marginBefore) })}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
            {outcome.result === 'no_answer' && order.callAttempts + 1 >= ORDER_NO_ANSWER_PROPOSAL_AT ? <FormAlert tone="warning">{t('orders.call.thirdNoAnswer')}</FormAlert> : null}
            {callOpen && preferredCourierShown(courierOptions, order.preferredCourier) ? (
              <Field
                label={t('orders.preferredCourier.callLabel')}
                htmlFor="call-preferred-courier"
                hint={[order.preferredCourier && courier === order.preferredCourier.id ? courierText(order.preferredCourier) : null, t('orders.preferredCourier.infoOnly')].filter(Boolean).join(' — ')}
              >
                <PreferredCourierSelect id="call-preferred-courier" value={courier} onChange={setCourier} options={courierOptions} disabled={s.busy} />
              </Field>
            ) : null}
            {s.error ? (
              <FormAlert>
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span>{s.error}</span>
                  {s.code === 'ORDER_LINE_VARIANT_MISSING' ? <ChooseVariantButton onClick={onChooseVariant} /> : null}
                </span>
              </FormAlert>
            ) : noVariant.length && outcome.result === 'picked_up' ? (
              <div>
                <ChooseVariantButton onClick={onChooseVariant} />
              </div>
            ) : null}
          </>
        ) : null}
        {step === 'result' ? (
          <div className="flex flex-col gap-2" data-testid="confirm-result">
            <p className="text-[14px] font-medium">{resultText}</p>
            {fresh?.status === 'confirmed' ? <p className="ts-label-meta text-text-muted" data-testid="confirm-next-step">{t(autoSent ? 'orders.confirm.result.autoSend' : 'orders.confirm.result.next')}</p> : null}
            {/* journey J05v-1: after « Sans réponse » the order is still to confirm — « Préparer » is greyed and says why */}
            {prepare.present && !prepare.enabled && prepare.reason ? (
              <p className="ts-label-micro !normal-case text-text-muted" data-testid="confirm-prepare-reason">
                {t('action.prepare')} : {prepare.reason}
              </p>
            ) : null}
            {send.present && !autoSent && !send.enabled && send.reason ? <p className="ts-label-micro !normal-case text-text-muted">{t('action.sendToCourier')} : {send.reason}</p> : null}
            {fresh?.confirmationStatus === 'no_answer' && fresh.callAttempts >= ORDER_NO_ANSWER_PROPOSAL_AT ? <p className="ts-label-meta text-accent-starred">{t('orders.call.thirdNoAnswer')}</p> : null}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

