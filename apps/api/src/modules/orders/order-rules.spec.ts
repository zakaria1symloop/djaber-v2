// AT-ORD-01 (table-driven over every (from, to) pair of 04 §1.2 + D14 + §21), AT-ORD-02 COD plan, AT-ORD-03 / 18 / 25
// call outcomes, AT-ORD-22 payment rules, the 04 §3 effects plan of every allowed transition, totals and stock deltas.
import { derivePaymentStatus, ORDER_STATUS_TRANSITIONS, type OrderStatusName } from '@djaber/shared';
import { allowedTargets, autoSendApplies, itemsChange, itemsHistoryText, remainingOf, restoreRefusal, statusHistoryReason } from './order-rules';
import { formatMessage, renderStoredTextIn } from '@djaber/shared';
import { callPlan, checkEffectiveAt, checkOrderedAt, checkPaymentPatch, checkTransition, codPlan, linkPaymentSurplus, orderTotals, paymentLinkRefusal, recordPaymentRefusal, refundRefusal, stockDeltas, transitionPlan, type OrderState } from './order-rules';

const ALL: OrderStatusName[] = ['new', 'confirmed', 'preparing', 'shipped', 'delivered', 'cancelled', 'returned'];
/** 04 §1.2 as written in the spec (the matrix the code must match), + "Confirmée (retour arrière)" from shipped (04 §21). */
const SPEC: Record<OrderStatusName, OrderStatusName[]> = {
  new: ['confirmed', 'preparing', 'shipped', 'delivered', 'cancelled'],
  confirmed: ['preparing', 'shipped', 'delivered', 'cancelled'],
  preparing: ['shipped', 'delivered', 'cancelled'],
  shipped: ['confirmed', 'delivered', 'returned'],
  delivered: ['returned'],
  cancelled: [],
  returned: [],
};
const state = (status: OrderStatusName, over: Partial<OrderState> = {}): OrderState => ({ status, deliveryStatus: status === 'shipped' ? 'sent' : status === 'delivered' ? 'delivered' : 'not_sent', shipmentStatus: status === 'shipped' ? 'sent' : null, courierParcel: false, hasAddress: true, ...over });
const pairs = ALL.flatMap((from) => ALL.map((to) => [from, to] as const));

describe('UX-064 — a closed order is never shipped again (04 §22 "Order closed")', () => {
  it('« Marquer expédiée (livraison propre) » on a delivered / cancelled / returned order: readable reason, never « delivered → shipped »', () => {
    expect(checkTransition(state('delivered'), 'shipped', { role: 'owner' })).toEqual({ code: 'DELIVERY_ORDER_DELIVERED' });
    expect(checkTransition(state('cancelled'), 'shipped', { role: 'owner' })).toEqual({ code: 'DELIVERY_ORDER_CANCELLED' });
    expect(checkTransition(state('returned'), 'shipped', { role: 'operator' })).toEqual({ code: 'DELIVERY_ORDER_RETURNED' });
  });
  it('other targets of a closed order keep their refusal; open orders still ship', () => {
    expect(checkTransition(state('cancelled'), 'delivered', { role: 'owner' })).toEqual({ code: 'ORDER_TERMINAL' });
    expect(checkTransition(state('delivered'), 'confirmed', { role: 'owner' })).toEqual({ code: 'ORDER_INVALID_TRANSITION', params: { from: 'delivered', to: 'confirmed' } });
    expect(checkTransition(state('confirmed'), 'shipped', { role: 'owner' })).toBeNull();
  });
});

describe('AT-ORD-01 status matrix (04 §1.2 + D14)', () => {
  it('the shared matrix is the spec matrix', () => {
    expect(ORDER_STATUS_TRANSITIONS).toEqual(SPEC);
  });

  it.each(pairs)('%s → %s', (from, to) => {
    const r = checkTransition(state(from), to, { role: 'owner' });
    // UX-064: shipping a delivered / cancelled / returned order is refused with the readable DELIVERY_ORDER_<STATUS>
    if (to === 'shipped' && ['delivered', 'cancelled', 'returned'].includes(from)) expect(r).toEqual({ code: `DELIVERY_ORDER_${from.toUpperCase()}` });
    else if (from === 'cancelled' || from === 'returned') expect(r).toEqual({ code: 'ORDER_TERMINAL' });
    else if (SPEC[from].includes(to)) expect(r).toBeNull();
    else expect(r).toEqual({ code: 'ORDER_INVALID_TRANSITION', params: { from, to } });
  });

  it('operator may run every allowed transition except delivered → returned (Admin+)', () => {
    for (const [from, to] of pairs.filter(([f, t]) => SPEC[f].includes(t))) {
      const r = checkTransition(state(from), to, { role: 'operator' });
      if (from === 'delivered' && to === 'returned') expect(r).toEqual({ code: 'FORBIDDEN' });
      else expect(r).toBeNull();
    }
    expect(checkTransition(state('delivered'), 'returned', { role: 'admin' })).toBeNull();
    expect(checkTransition(state('delivered'), 'returned', { role: 'operator', system: true })).toBeNull(); // courier sync
  });

  it('AT-ORD-17 / 04 §1.6: confirmed, preparing, shipped need the delivery address; delivered / cancelled do not', () => {
    const noAddress = state('new', { hasAddress: false });
    expect(checkTransition(noAddress, 'confirmed', { role: 'owner' })).toEqual({ code: 'ORDER_ADDRESS_REQUIRED' });
    expect(checkTransition(noAddress, 'preparing', { role: 'owner' })).toEqual({ code: 'ORDER_ADDRESS_REQUIRED' });
    expect(checkTransition(noAddress, 'shipped', { role: 'owner' })).toEqual({ code: 'ORDER_ADDRESS_REQUIRED' });
    expect(checkTransition(noAddress, 'delivered', { role: 'owner' })).toBeNull();
    expect(checkTransition(noAddress, 'cancelled', { role: 'owner' })).toBeNull();
  });

  it('AT-ORD-26 "Confirmée (retour arrière)" only before the courier picked the parcel up', () => {
    expect(checkTransition(state('shipped', { shipmentStatus: 'pending' }), 'confirmed', { role: 'owner' })).toBeNull();
    expect(checkTransition(state('shipped', { shipmentStatus: 'sent' }), 'confirmed', { role: 'owner' })).toBeNull();
    for (const s of ['picked_up', 'in_transit', 'out_for_delivery']) {
      expect(checkTransition(state('shipped', { shipmentStatus: s }), 'confirmed', { role: 'owner' })).toEqual({ code: 'ORDER_INVALID_TRANSITION', params: { from: 'shipped', to: 'confirmed' } });
    }
  });

  it('a live courier parcel blocks the cancellation (04 §9) — before the matrix check', () => {
    expect(checkTransition(state('confirmed', { courierParcel: true }), 'cancelled', { role: 'owner' })).toEqual({ code: 'DELIVERY_ORDER_ALREADY_SENT' });
    expect(checkTransition(state('shipped', { courierParcel: true }), 'cancelled', { role: 'owner' })).toEqual({ code: 'DELIVERY_ORDER_ALREADY_SENT' });
    expect(checkTransition(state('shipped'), 'cancelled', { role: 'owner' })).toEqual({ code: 'ORDER_INVALID_TRANSITION', params: { from: 'shipped', to: 'cancelled' } });
  });
});

describe('04 §3 effects plan of every allowed transition', () => {
  const allowed = pairs.filter(([f, t]) => SPEC[f].includes(t));
  it.each(allowed)('%s → %s', (from, to) => {
    const unpaid = transitionPlan(from, to, { paymentStatus: 'unpaid', hasActiveShipment: from === 'shipped' });
    // a new order only reserves: leaving `new` for a live status takes the stock (`commit`, owner decision 2026-10-21);
    // cancel / return give back what was taken
    expect(unpaid.stock).toBe(to === 'cancelled' ? 'restore_cancel' : to === 'returned' ? 'restore_return' : from === 'new' ? 'commit' : null);
    expect(unpaid.cash).toBe(to === 'delivered' ? 'cod' : to === 'cancelled' ? 'clear' : to === 'returned' ? 'clear_and_return_fee' : null);
    expect(unpaid.aggregates).toBe(['delivered', 'cancelled', 'returned'].includes(to));
    if (to === 'shipped') expect(unpaid.shipment).toBe(from === 'shipped' ? null : 'create_manual');
    if (to === 'delivered') expect(unpaid.deliveryStatus).toBe('delivered');
    if (to === 'returned') expect(unpaid.shipment).toBe('mark_returned');
    // COD is never applied twice
    if (to === 'delivered') expect(transitionPlan(from, to, { paymentStatus: 'paid', hasActiveShipment: false }).cash).toBeNull();
  });

  it('return without restock gives nothing back and writes no movement; the history line says it (AT-ORD-28, DLV-048)', () => {
    expect(transitionPlan('shipped', 'returned', { restoreStock: false, paymentStatus: 'unpaid', hasActiveShipment: true }).stock).toBe('not_restocked');
    expect(transitionPlan('shipped', 'returned', { restoreStock: true, paymentStatus: 'unpaid', hasActiveShipment: true }).stock).toBe('restore_return');
    // the status line of the history: reason · « non remise en stock » · the member's note
    expect(statusHistoryReason({ reason: 'damaged', note: 'carton écrasé', stock: 'not_restocked', trackedLines: 1 })).toBe('damaged · §orders.history.reason.not_restocked · carton écrasé');
    expect(statusHistoryReason({ reason: 'damaged', note: null, stock: 'not_restocked', trackedLines: 2 })).toBe('damaged · §orders.history.reason.not_restocked');
    // stored as a key, read in the reader's language by the presenter (web and mobile)
    expect(renderStoredTextIn(statusHistoryReason({ reason: 'damaged', note: 'carton écrasé', stock: 'not_restocked', trackedLines: 1 }), 'fr')).toBe('damaged · marchandise non remise en stock · carton écrasé');
    expect(renderStoredTextIn(statusHistoryReason({ reason: null, note: null, stock: 'not_restocked', trackedLines: 1 }), 'en')).toBe('goods not put back in stock');
    // nothing tracked on the order: there was nothing to put back, nothing is said
    expect(statusHistoryReason({ reason: 'damaged', note: null, stock: 'not_restocked', trackedLines: 0 })).toBe('damaged');
    expect(statusHistoryReason({ reason: 'refused', note: 'ok', stock: 'restore_return', trackedLines: 1 })).toBe('refused · ok');
    expect(statusHistoryReason({ reason: null, note: null, stock: null, trackedLines: 1 })).toBeNull();
    // full-test ORDERS-16: closing the order ends a pending callback
    expect(transitionPlan('delivered', 'returned', { restoreStock: true, paymentStatus: 'paid', hasActiveShipment: false }).clearCallback).toBe(true);
  });

  it('customer texts and webhooks', () => {
    expect(transitionPlan('new', 'confirmed', { paymentStatus: 'unpaid', hasActiveShipment: false }).customerText).toBe('orderConfirmed');
    expect(transitionPlan('new', 'cancelled', { paymentStatus: 'unpaid', hasActiveShipment: false })).toMatchObject({ customerText: 'orderCancelled', webhooks: ['order.cancelled'] });
    expect(transitionPlan('preparing', 'delivered', { paymentStatus: 'unpaid', hasActiveShipment: false })).toMatchObject({ customerText: 'orderDelivered', webhooks: ['order.delivered'] });
    expect(transitionPlan('shipped', 'confirmed', { paymentStatus: 'unpaid', hasActiveShipment: true })).toMatchObject({ shipment: 'cancel_manual', deliveryStatus: 'not_sent' });
  });
});

describe('AT-ORD-02 / AT-ORD-27 COD rule (04 §1.4, §21, §23)', () => {
  it('unpaid order delivered ⇒ one entry for the total', () => {
    expect(codPlan({ total: 8300, amountPaid: 0 }, undefined, null)).toEqual({ entry: 8300, finalPaid: 8300 });
  });
  it('partial before ⇒ the entry brings the paid amount up to the total', () => {
    expect(codPlan({ total: 1000, amountPaid: 300 }, undefined, null)).toEqual({ entry: 700, finalPaid: 1000 });
    // full-test 15/11 ORDERS-05: the cashed amount is added to the deposit (1 200 + 4 200 = 5 400), never taken as the total paid
    expect(codPlan({ total: 5400, amountPaid: 1200 }, 4200, null)).toEqual({ entry: 4200, finalPaid: 5400 });
    expect(codPlan({ total: 5400, amountPaid: 1200 }, 4000, 'remise')).toEqual({ entry: 4000, finalPaid: 5200 });
    expect(codPlan({ total: 5400, amountPaid: 1200 }, 5400, 'x')).toEqual({ code: 'VALIDATION_ERROR', fields: { amountCollected: 'validation.range' } });
    expect(codPlan({ total: 5400, amountPaid: 1200 }, 4000, null)).toEqual({ code: 'VALIDATION_ERROR', fields: { reason: 'validation.required' } });
  });
  it('a different amount needs a reason; with it the order ends partial', () => {
    expect(codPlan({ total: 8300, amountPaid: 0 }, 8000, null)).toEqual({ code: 'VALIDATION_ERROR', fields: { reason: 'validation.required' } });
    expect(codPlan({ total: 8300, amountPaid: 0 }, 8000, 'remise du livreur')).toEqual({ entry: 8000, finalPaid: 8000 });
    expect(derivePaymentStatus(8000, 8300)).toBe('partial');
    expect(codPlan({ total: 8300, amountPaid: 0 }, 9000, 'x')).toEqual({ code: 'VALIDATION_ERROR', fields: { amountCollected: 'validation.range' } });
  });
});

describe('04 §1.3 / §21 call outcomes (AT-ORD-03, 18, 25)', () => {
  const open = { status: 'new' as const, deliveryStatus: 'not_sent' };
  it.each(['no_answer', 'busy', 'voicemail'] as const)('%s ⇒ confirmationStatus no_answer, status unchanged', (result) => {
    expect(callPlan(open, result)).toMatchObject({ confirmationStatus: 'no_answer', statusTo: null, warning: false, callback: 'clear' });
  });
  it('picked_up confirms a new order; on a confirmed one only the confirmation status moves', () => {
    expect(callPlan(open, 'picked_up')).toMatchObject({ confirmationStatus: 'confirmed', statusTo: 'confirmed' });
    expect(callPlan({ status: 'confirmed', deliveryStatus: 'not_sent' }, 'picked_up')).toMatchObject({ confirmationStatus: 'confirmed', statusTo: null });
  });
  it('rejected auto-cancels only a new / confirmed / preparing order not sent', () => {
    for (const status of ['new', 'confirmed', 'preparing'] as const) expect(callPlan({ status, deliveryStatus: 'not_sent' }, 'rejected')).toMatchObject({ statusTo: 'cancelled', cancelReason: 'changed_mind', confirmationStatus: 'rejected' });
    expect(callPlan({ status: 'shipped', deliveryStatus: 'sent' }, 'rejected')).toMatchObject({ statusTo: null, warning: true });
    expect(callPlan({ status: 'confirmed', deliveryStatus: 'pending' }, 'rejected')).toMatchObject({ statusTo: null, warning: true });
  });
  it('wrong_number ⇒ cancelled "faux numéro" (fake) and client risk high', () => {
    expect(callPlan(open, 'wrong_number')).toEqual({ confirmationStatus: 'wrong_number', statusTo: 'cancelled', cancelReason: 'fake', warning: false, riskHigh: true, callback: 'clear' });
  });
  it('a call on a terminal order is logged with a warning and changes nothing', () => {
    for (const status of ['cancelled', 'returned'] as const) expect(callPlan({ status, deliveryStatus: 'not_sent' }, 'picked_up')).toMatchObject({ statusTo: null, confirmationStatus: null, warning: true });
  });
  it('callback keeps callbackAt, any other result clears it', () => {
    expect(callPlan(open, 'callback')).toMatchObject({ confirmationStatus: 'callback', callback: 'set' });
    expect(callPlan(open, 'no_answer').callback).toBe('clear');
  });
});

describe('AT-ORD-22 payment status (04 §1.4)', () => {
  it('derived from the amount paid', () => {
    expect(derivePaymentStatus(0, 1000)).toBe('unpaid');
    expect(derivePaymentStatus(300, 1000)).toBe('partial');
    expect(derivePaymentStatus(1000, 1000)).toBe('paid');
    expect(derivePaymentStatus(1500, 1000)).toBe('paid');
    expect(derivePaymentStatus(0, 0)).toBe('paid');
  });
  it('paymentStatus without amountPaid is refused; both must agree', () => {
    expect(checkPaymentPatch({ paymentStatus: 'paid' }, 1000)).toEqual({ code: 'VALIDATION_ERROR', fields: { amountPaid: 'validation.required' } });
    expect(checkPaymentPatch({ paymentStatus: 'paid', amountPaid: 300 }, 1000)).toEqual({ code: 'VALIDATION_ERROR', fields: { paymentStatus: 'validation.invalid' } });
    expect(checkPaymentPatch({ paymentStatus: 'partial', amountPaid: 300 }, 1000)).toBeNull();
    expect(checkPaymentPatch({ amountPaid: 1200 }, 1000)).toEqual({ code: 'VALIDATION_ERROR', fields: { amountPaid: 'validation.range' } });
  });
});

describe('dates, totals, stock deltas', () => {
  const now = new Date('2026-10-12T10:00:00Z');
  it('AT-ORD-16 orderedAt: back-dated accepted, more than +1 day refused', () => {
    expect(checkOrderedAt(new Date(now.getTime() - 2 * 86_400_000), now)).toBeNull();
    expect(checkOrderedAt(new Date(now.getTime() + 2 * 86_400_000), now)).toEqual({ code: 'VALIDATION_ERROR', fields: { orderedAt: 'validation.date' } });
  });
  it('effective date back-datable ≤ 7 days, never in the future', () => {
    expect(checkEffectiveAt(new Date(now.getTime() - 3 * 86_400_000), now)).toBeNull();
    expect(checkEffectiveAt(new Date(now.getTime() - 8 * 86_400_000), now)).not.toBeNull();
    expect(checkEffectiveAt(new Date(now.getTime() + 3600_000), now)).not.toBeNull();
  });
  it('04 §4 totals', () => {
    expect(orderTotals([{ unitPrice: 2500, quantity: 2, discount: 100 }, { unitPrice: 1000, quantity: 1 }], { discount: 400, tax: 0, deliveryFee: 600 })).toEqual({ lineTotals: [4900, 1000], subtotal: 5900, total: 6100 });
  });
  it('stock deltas: take on creation, give back to zero, untracked lines never move (AT-CAT-02)', () => {
    const lines = [
      { productId: 'p1', variantId: null, quantity: 2, trackStock: true },
      { productId: 'p2', variantId: 'v1', quantity: 1, trackStock: true },
      { productId: 'svc', variantId: null, quantity: 5, trackStock: false },
    ];
    expect(stockDeltas(lines, new Map())).toEqual([
      { productId: 'p1', variantId: null, delta: -2 },
      { productId: 'p2', variantId: 'v1', delta: -1 },
    ]);
    // recomputed from the net movements, never incremented: running it twice changes nothing
    const taken = new Map([['p1:', -2], ['p2:v1', -1]]);
    expect(stockDeltas(lines, taken)).toEqual([]);
    expect(stockDeltas([], taken)).toEqual([
      { productId: 'p1', variantId: null, delta: 2 },
      { productId: 'p2', variantId: 'v1', delta: 1 },
    ]);
    // an item edit 2 → 3 takes one more
    expect(stockDeltas([{ ...lines[0]!, quantity: 3 }, lines[1]!], taken)).toEqual([{ productId: 'p1', variantId: null, delta: -1 }]);
  });
});

describe('money actions: the reason fits the order (UX-060)', () => {
  const o = (status: OrderStatusName, paymentStatus: string, amountPaid: number, total = 5000) => ({ status, paymentStatus, amountPaid, total });
  it('refund: nothing paid ⇒ ORDER_NOTHING_TO_REFUND (not « commande clôturée »), refunded ⇒ ORDER_ALREADY_REFUNDED, paid ⇒ allowed', () => {
    expect(refundRefusal(o('new', 'unpaid', 0))).toEqual({ code: 'ORDER_NOTHING_TO_REFUND' });
    expect(refundRefusal(o('confirmed', 'unpaid', 0))).toEqual({ code: 'ORDER_NOTHING_TO_REFUND' });
    expect(refundRefusal(o('delivered', 'refunded', 2000))).toEqual({ code: 'ORDER_ALREADY_REFUNDED' });
    expect(refundRefusal(o('delivered', 'paid', 5000))).toBeNull();
    expect(refundRefusal(o('cancelled', 'partial', 1000))).toBeNull();
  });
  it('payment / payment link: ORDER_PAYMENT_LOCKED only for a closed order', () => {
    expect(recordPaymentRefusal(o('cancelled', 'unpaid', 0))).toEqual({ code: 'ORDER_PAYMENT_LOCKED' });
    expect(recordPaymentRefusal(o('confirmed', 'paid', 5000))).toEqual({ code: 'ORDER_ALREADY_PAID' });
    expect(recordPaymentRefusal(o('confirmed', 'partial', 1000))).toBeNull();
    expect(paymentLinkRefusal(o('returned', 'unpaid', 0))).toEqual({ code: 'ORDER_PAYMENT_LOCKED' });
    expect(paymentLinkRefusal(o('new', 'paid', 5000))).toEqual({ code: 'ORDER_ALREADY_PAID' });
    expect(paymentLinkRefusal(o('confirmed', 'refunded', 0))).toEqual({ code: 'ORDER_ALREADY_REFUNDED' });
    expect(paymentLinkRefusal(o('new', 'unpaid', 0))).toBeNull();
  });
  it('BIL-038 — an online payment never pays an order above its total: what is above it is to refund (04 §6)', () => {
    // the order still owed the amount: nothing to give back (entries after the payment = 5 000 of 5 000)
    expect(linkPaymentSurplus({ status: 'new', total: 5000 }, 5000, 5000)).toBe(0);
    expect(linkPaymentSurplus({ status: 'confirmed', total: 5000 }, 3000, 3000)).toBe(0);
    // already paid by the new link: the whole second payment
    expect(linkPaymentSurplus({ status: 'confirmed', total: 5000 }, 10_000, 5000)).toBe(5000);
    // a deposit was recorded between the two links: only what goes above the total
    expect(linkPaymentSurplus({ status: 'confirmed', total: 5000 }, 7000, 5000)).toBe(2000);
    // delivered and collected at the door, then the link is paid
    expect(linkPaymentSurplus({ status: 'delivered', total: 5000 }, 10_000, 5000)).toBe(5000);
    // never more than the payment itself, never negative
    expect(linkPaymentSurplus({ status: 'confirmed', total: 5000 }, 12_000, 3000)).toBe(3000);
    expect(linkPaymentSurplus({ status: 'confirmed', total: 5000 }, 1000, 3000)).toBe(0);
    // a closed order owes nothing: everything received is to refund
    expect(linkPaymentSurplus({ status: 'cancelled', total: 5000 }, 5000, 5000)).toBe(5000);
    expect(linkPaymentSurplus({ status: 'returned', total: 5000 }, 3000, 3000)).toBe(3000);
  });
});

describe('journey 16/11 J05-5 / J05-10 / J05-17 — history of the lines, remainder, amounts in errors', () => {
  const robe = { productId: 'p1', variantId: null, productName: 'Robe kabyle', variantName: null, unitPrice: 4500, quantity: 2 };
  const foulard = { productId: 'p2', variantId: 'v1', productName: 'Foulard', variantName: 'Bleu', unitPrice: 1200, quantity: 1 };
  it('the « Articles » line says what changed, before → after', () => {
    expect(itemsChange([robe, foulard], [{ ...robe, quantity: 3 }, foulard])).toEqual({ from: 'Robe kabyle ×2', to: 'Robe kabyle ×3' });
    expect(itemsChange([robe], [robe, { ...foulard, quantity: 2 }])).toEqual({ from: 'Foulard (Bleu) ×0', to: 'Foulard (Bleu) ×2' });
    expect(itemsChange([robe, foulard], [robe])).toEqual({ from: 'Foulard (Bleu) ×1', to: 'Foulard (Bleu) ×0' });
    expect(itemsChange([robe], [{ ...robe, unitPrice: 4000 }])).toEqual({ from: 'Robe kabyle ×2 · 4 500 DA', to: 'Robe kabyle ×2 · 4 000 DA' });
    expect(itemsChange([robe, foulard], [foulard, robe])).toBeNull();
  });
  it('nothing is left to collect on a cancelled / returned order', () => {
    expect(remainingOf({ status: 'returned', total: 12900, amountPaid: 0 })).toBe(0);
    expect(remainingOf({ status: 'cancelled', total: 2850, amountPaid: 0 })).toBe(0);
    expect(remainingOf({ status: 'shipped', total: 15000, amountPaid: 2000 })).toBe(13000);
    expect(remainingOf({ status: 'delivered', total: 15000, amountPaid: 16000 })).toBe(0);
  });
  it('an amount in an error message is grouped by thousands; other numbers are not', () => {
    expect(formatMessage('déjà payé ({paid} DA) :', { paid: 3000 })).toBe('déjà payé (3 000 DA) :');
    expect(formatMessage('({paid} دج)', { paid: 12500 })).toBe('(12 500 دج)');
    expect(formatMessage('{count} lignes en {year}', { count: 1500, year: 2026 })).toBe('1500 lignes en 2026');
  });
});

describe('journey J05v-1 — an order the customer was not reached for is confirmed before it moves on (04 §1.2)', () => {
  it.each(['no_answer', 'callback'])('new + %s ⇒ preparing / shipped / delivered refused ORDER_CONFIRMATION_REQUIRED; confirm and cancel stay open', (confirmationStatus) => {
    const o = state('new', { confirmationStatus });
    for (const to of ['preparing', 'shipped', 'delivered'] as const) expect(checkTransition(o, to, { role: 'owner' })).toEqual({ code: 'ORDER_CONFIRMATION_REQUIRED' });
    expect(checkTransition(o, 'confirmed', { role: 'operator' })).toBeNull();
    expect(checkTransition(o, 'cancelled', { role: 'operator' })).toBeNull();
    // courier sync / system moves are not the merchant skipping a call
    expect(checkTransition(o, 'delivered', { role: undefined, system: true })).toBeNull();
  });
  it('a never-called (pending) or confirmed new order keeps the direct path; a confirmed order with a later unanswered call prepares', () => {
    for (const confirmationStatus of ['pending', 'confirmed', undefined]) expect(checkTransition(state('new', { confirmationStatus }), 'preparing', { role: 'owner' })).toBeNull();
    expect(checkTransition(state('confirmed', { confirmationStatus: 'no_answer' }), 'preparing', { role: 'owner' })).toBeNull();
  });
  it('leaving new for a live status confirms the order (journey J05v-3: a shipped / delivered order kept « À APPELER »)', () => {
    for (const to of ['confirmed', 'preparing', 'shipped', 'delivered'] as const) expect(transitionPlan('new', to, { paymentStatus: 'unpaid', hasActiveShipment: false }).confirmationStatus).toBe('confirmed');
    expect(transitionPlan('new', 'cancelled', { paymentStatus: 'unpaid', hasActiveShipment: false }).confirmationStatus).toBeNull();
    expect(transitionPlan('confirmed', 'preparing', { paymentStatus: 'unpaid', hasActiveShipment: false }).confirmationStatus).toBeNull();
  });
});

describe('journey J05v-3 — « Articles » history: a removed line reads « retiré », a new one « ajouté »', () => {
  const word = (side: 'from' | 'to', name: string) => `${name} (${side === 'to' ? 'retiré' : 'ajouté'})`;
  it('stored « ×0 » segments are read in words; the other lines and prices are kept', () => {
    expect(itemsHistoryText('QA J05v Foulard soie ×0', 'to', word)).toBe('QA J05v Foulard soie (retiré)');
    expect(itemsHistoryText('Robe kabyle ×3, Foulard (Bleu) ×0', 'to', word)).toBe('Robe kabyle ×3, Foulard (Bleu) (retiré)');
    expect(itemsHistoryText('Foulard (Bleu) ×0, Robe kabyle ×2', 'from', word)).toBe('Foulard (Bleu) (ajouté), Robe kabyle ×2');
    expect(itemsHistoryText('Robe kabyle ×20 · 4 500 DA', 'to', word)).toBe('Robe kabyle ×20 · 4 500 DA');
    expect(itemsHistoryText(null, 'to', word)).toBeNull();
  });
});

describe('shop option autoSendScope — which event of an order starts the automatic send (04 §1.5, owner decision 21/12/2026)', () => {
  it('confirm_action (default, today): only the « Confirmer » action — DLV-006 (created « Confirmée ») and ORD-021 (new → preparing) are not sent', () => {
    expect(autoSendApplies('confirm_action', 'new', 'confirmed')).toBe(true);
    expect(autoSendApplies('confirm_action', null, 'confirmed')).toBe(false);
    expect(autoSendApplies('confirm_action', 'new', 'preparing')).toBe(false);
  });
  it('all_confirmed: also an order created directly « Confirmée » and a new order moved straight to « En préparation »', () => {
    expect(autoSendApplies('all_confirmed', 'new', 'confirmed')).toBe(true);
    expect(autoSendApplies('all_confirmed', null, 'confirmed')).toBe(true);
    expect(autoSendApplies('all_confirmed', 'new', 'preparing')).toBe(true);
  });
  it('once per order in both choices: no other event sends (a creation as « Nouvelle », confirmed → preparing, the way back to « Confirmée », shipped…)', () => {
    const sends: Record<'confirm_action' | 'all_confirmed', string[]> = { confirm_action: ['new>confirmed'], all_confirmed: ['null>confirmed', 'new>confirmed', 'new>preparing'] };
    for (const scope of ['confirm_action', 'all_confirmed'] as const) {
      const got = [null, ...ALL].flatMap((from) => ALL.filter((to) => autoSendApplies(scope, from, to)).map((to) => `${from}>${to}`));
      expect(got).toEqual(sends[scope]);
    }
  });
});

describe('shop option shippedWhen = picked_up — the parcel an order « En préparation » waited on is cancelled (04 §22)', () => {
  const invalid = { code: 'ORDER_INVALID_TRANSITION', params: { from: 'preparing', to: 'confirmed' } };
  it('preparing → confirmed exists for the delivery module only (`parcelCancelled`): a member and the other system moves are refused as before', () => {
    expect(checkTransition(state('preparing'), 'confirmed', { role: 'owner' })).toEqual(invalid);
    expect(checkTransition(state('preparing'), 'confirmed', { role: undefined, system: true })).toEqual(invalid);
    expect(checkTransition(state('preparing', { deliveryStatus: 'sent' }), 'confirmed', { role: undefined, system: true, parcelCancelled: true })).toBeNull();
    expect(allowedTargets(state('preparing'), 'owner')).toEqual(['shipped', 'delivered', 'cancelled']);
  });
  it('the flag opens nothing else: every other pair answers as without it', () => {
    for (const [from, to] of pairs) {
      if (from === 'preparing' && to === 'confirmed') continue;
      expect(checkTransition(state(from), to, { role: 'owner', parcelCancelled: true })).toEqual(checkTransition(state(from), to, { role: 'owner' }));
    }
  });
  it('its plan: the order is « not sent » again — no stock, no cash, no customer message (as the way back from « Expédiée »)', () => {
    const plan = transitionPlan('preparing', 'confirmed', { paymentStatus: 'unpaid', hasActiveShipment: false });
    expect(plan).toMatchObject({ deliveryStatus: 'not_sent', stock: null, cash: null, customerText: null, webhooks: [], aggregates: false, confirmationStatus: 'confirmed' });
    expect(transitionPlan('shipped', 'confirmed', { paymentStatus: 'unpaid', hasActiveShipment: true })).toMatchObject({ deliveryStatus: 'not_sent', shipment: 'cancel_manual', stock: null, cash: null, customerText: null });
  });
});

describe('AT-ORD-34 restore a cancelled order (owner request 28/12/2026)', () => {
  it.each(ALL)('%s', (from) => {
    expect(restoreRefusal({ status: from })).toEqual(from === 'cancelled' ? null : { code: 'ORDER_INVALID_TRANSITION', params: { from, to: 'new' } });
    // never through « Changer le statut »: the matrix keeps « Annulée » closed
    if (from === 'cancelled') expect(allowedTargets({ status: from, deliveryStatus: 'not_sent', shipmentStatus: null, courierParcel: false, hasAddress: true }, 'owner')).toEqual([]);
  });
});
