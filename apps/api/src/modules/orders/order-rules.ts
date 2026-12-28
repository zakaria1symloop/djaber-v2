// 04 §1.2 (+ D14, §21) status machine, §1.3 call outcomes, §1.4 payment / COD, §3 side-effect plan — pure functions,
// no database. `OrderEffects` executes the plans; the unit tests (`order-rules.spec.ts`) cover every pair of the matrix.
import { canTransition, derivePaymentStatus, formatMoney, ORDER_ADDRESS_REQUIRED_FOR, ORDER_BACKDATE_MAX_DAYS, ORDER_TERMINAL_STATUSES, orderRemaining, parseStoredText, sendClosedCode, storedText, type CallResultName, type CancelReasonName, type OrderStatusName, type ShopOptions } from '@djaber/shared';
import type { ErrorCode } from '@djaber/shared';

export type Role = 'owner' | 'admin' | 'operator' | undefined;
export type Refusal = { code: ErrorCode; params?: Record<string, string | number>; fields?: Record<string, string> };
export type OrderState = {
  status: OrderStatusName;
  deliveryStatus: string;
  /** status of the active shipment (null when none) */
  shipmentStatus: string | null;
  /** an active shipment created at a courier (provider ≠ manual) */
  courierParcel: boolean;
  hasAddress: boolean;
  /** `Order.confirmationStatus` — journey J05v-1: a `new` order the customer was not reached for cannot skip its confirmation */
  confirmationStatus?: string;
};

const DAY = 86_400_000;
export const isTerminal = (s: OrderStatusName) => (ORDER_TERMINAL_STATUSES as readonly string[]).includes(s);
const ADMIN_UP: Role[] = ['owner', 'admin'];

/**
 * journey J05v-1 (04 §1.2): the confirmation states where the shop called and did not reach the customer (`no_answer`) or
 * waits to call them back (`callback`). From them, a `new` order cannot jump to preparing / shipped / delivered — the
 * merchant confirms it first (an answered call, or « Confirmer », logged in the history). A never-called order (`pending`)
 * keeps the direct path of the matrix (the customer confirmed outside the call log), logged as a confirmation.
 */
export const UNREACHED_CONFIRMATION: readonly string[] = ['no_answer', 'callback'];
const SKIPS_CONFIRMATION: readonly OrderStatusName[] = ['preparing', 'shipped', 'delivered'];

/**
 * Can `actor` move the order to `to`? `null` = allowed. `system` = courier sync / AI (no role check).
 * Order of the checks: shipping a closed order → terminal → matrix → pickup guard → unconfirmed guard → role → address.
 * UX-064: `→ shipped` (« Marquer expédiée (livraison propre) ») on a delivered / cancelled / returned order is refused with
 * the readable `DELIVERY_ORDER_<STATUS>` (same reason as the courier send), never « Passage delivered → shipped ».
 * `parcelCancelled` (shop option `shippedWhen = picked_up`, owner decision 21/12/2026): the delivery module cancelled the
 * courier parcel an order « En préparation » was waiting on — the only case where `preparing → confirmed` exists (the
 * order goes back where a cancelled parcel puts a shipped one). Never offered to a member (`allowedTargets`).
 */
export const checkTransition = (o: OrderState, to: OrderStatusName, actor: { role: Role; system?: boolean; parcelCancelled?: boolean }): Refusal | null => {
  const closed = to === 'shipped' ? sendClosedCode(o.status) : null;
  if (closed) return { code: closed };
  if (isTerminal(o.status)) return { code: 'ORDER_TERMINAL' };
  if (o.status === to) return { code: 'ORDER_INVALID_TRANSITION', params: { from: o.status, to } };
  // cancelling with a live courier parcel: cancel the parcel first or mark returned (04 §9, 06 §8.5)
  if (to === 'cancelled' && o.courierParcel) return { code: 'DELIVERY_ORDER_ALREADY_SENT' };
  const backFromPickupWait = !!actor.parcelCancelled && o.status === 'preparing' && to === 'confirmed';
  if (!canTransition(o.status, to) && !backFromPickupWait) return { code: 'ORDER_INVALID_TRANSITION', params: { from: o.status, to } };
  // 04 §21 "Confirmée (retour arrière)": only while the courier has not picked the parcel up
  if (o.status === 'shipped' && to === 'confirmed' && o.shipmentStatus && !['pending', 'sent'].includes(o.shipmentStatus)) {
    return { code: 'ORDER_INVALID_TRANSITION', params: { from: o.status, to } };
  }
  if (o.status === 'new' && SKIPS_CONFIRMATION.includes(to) && !actor.system && UNREACHED_CONFIRMATION.includes(o.confirmationStatus ?? '')) return { code: 'ORDER_CONFIRMATION_REQUIRED' };
  // `delivered → returned` is Admin+ (06 §9; courier sync may do it too)
  if (o.status === 'delivered' && to === 'returned' && !actor.system && !ADMIN_UP.includes(actor.role)) return { code: 'FORBIDDEN' };
  if ((ORDER_ADDRESS_REQUIRED_FOR as readonly string[]).includes(to) && !o.hasAddress) return { code: 'ORDER_ADDRESS_REQUIRED' };
  return null;
};

/**
 * 04 §1.4 money actions (UX-060, retest 12/11): why a payment, a payment link or a refund is refused — `null` = allowed.
 * `ORDER_PAYMENT_LOCKED` is the closed-order reason only; nothing paid yet ⇒ `ORDER_NOTHING_TO_REFUND`, fully paid ⇒
 * `ORDER_ALREADY_PAID`, refunded ⇒ `ORDER_ALREADY_REFUNDED`. Shared by the action descriptors and the services.
 */
type MoneyState = { status: OrderStatusName; paymentStatus: string; total: number; amountPaid: number };
export const recordPaymentRefusal = (o: MoneyState): Refusal | null =>
  isTerminal(o.status) ? { code: 'ORDER_PAYMENT_LOCKED' } : o.paymentStatus === 'paid' || o.total - o.amountPaid <= 0 ? { code: 'ORDER_ALREADY_PAID' } : null;
export const paymentLinkRefusal = (o: MoneyState): Refusal | null =>
  isTerminal(o.status) ? { code: 'ORDER_PAYMENT_LOCKED' } : o.paymentStatus === 'refunded' ? { code: 'ORDER_ALREADY_REFUNDED' } : o.total - o.amountPaid <= 0 ? { code: 'ORDER_ALREADY_PAID' } : null;
export const refundRefusal = (o: MoneyState): Refusal | null =>
  o.paymentStatus === 'refunded' ? { code: 'ORDER_ALREADY_REFUNDED' } : o.amountPaid <= 0 ? { code: 'ORDER_NOTHING_TO_REFUND' } : null;

/**
 * 04 §6 (workflow test 20/12, BIL-038): what an online payment leaves to give back to the customer. The amount received
 * is always recorded as a payment entry (money received is never lost) and `amountPaid` stays clamped to the total, so an
 * order is never paid twice: on a closed order (cancelled / returned) the whole amount is to refund, otherwise the part of
 * this payment that takes the order's payment entries (`entriesSum`, this payment included) above its total.
 */
export const linkPaymentSurplus = (o: { status: OrderStatusName; total: number }, entriesSum: number, amount: number): number =>
  isTerminal(o.status) ? Math.max(0, amount) : Math.max(0, Math.min(amount, entriesSum - o.total));

/**
 * DLV-048 — the part of the history line of a return without restock: a stored key, read in each reader's language by the
 * order presenter (`renderStoredTextIn`) — « marchandise non remise en stock ».
 */
export const NOT_RESTOCKED_REASON = storedText('orders.history.reason.not_restocked');
/**
 * Reason of a status history line: the reason, then (return « sans remise en stock » of an order that holds tracked units)
 * `NOT_RESTOCKED_REASON`, then the member's note — joined with « · » as the clients read it.
 */
export const statusHistoryReason = (p: { reason?: string | null; note?: string | null; stock: StockPlan; trackedLines: number }): string | null =>
  [p.reason, p.stock === 'not_restocked' && p.trackedLines > 0 ? NOT_RESTOCKED_REASON : null, p.note].filter(Boolean).join(' · ') || null;

/**
 * Shop option `autoSendScope` (04 §1.5, owner decision 21/12/2026) — with « Envoi automatique » on, does this event of an
 * order start the automatic send to the default courier (job `courier.auto-send`)? `from` = the status the order leaves,
 * `null` when it is being created.
 * - `confirm_action` (default): only the « Confirmer » action (`new → confirmed`).
 * - `all_confirmed`: also an order created directly « Confirmée » and a `new` order moved straight to « En préparation ».
 * One event per order whatever the choice: an order is created once and leaves `new` once (`confirmed → preparing` and
 * the way back to « Confirmée » never send).
 */
export const autoSendApplies = (scope: ShopOptions['autoSendScope'], from: OrderStatusName | null, to: OrderStatusName): boolean => {
  if (from === 'new' && to === 'confirmed') return true;
  if (scope !== 'all_confirmed') return false;
  return (from === null && to === 'confirmed') || (from === 'new' && to === 'preparing');
};

/**
 * « Restaurer la commande » (owner request 28/12/2026, 04 §1.2): a cancelled order — and only a cancelled one — comes back
 * as « Nouvelle ». Not a transition of the matrix: it has its own route and button, never « Changer le statut ».
 */
export const restoreRefusal = (o: { status: OrderStatusName }): Refusal | null => (o.status === 'cancelled' ? null : { code: 'ORDER_INVALID_TRANSITION', params: { from: o.status, to: 'new' } });

/** Targets offered in the "Changer le statut" dialog / row menu for this actor (feeds `actions`). */
export const allowedTargets = (o: OrderState, role: Role): OrderStatusName[] =>
  (['new', 'confirmed', 'preparing', 'shipped', 'delivered', 'cancelled', 'returned'] as OrderStatusName[]).filter((to) => {
    const r = checkTransition({ ...o, hasAddress: true }, to, { role });
    return !r;
  });

/**
 * `commit`: a `new` order leaves `new` — its reserved quantities become `out` movements (owner decision 2026-10-21).
 * `not_restocked` (DLV-048): a return « sans remise en stock » — the units the order took stay out and nothing is written
 * to the stock journal; the order history says it.
 */
export type StockPlan = 'commit' | 'restore_cancel' | 'restore_return' | 'not_restocked' | null;
export type CashPlan = 'cod' | 'clear' | 'clear_and_return_fee' | null;
export type ShipmentPlan = 'create_manual' | 'mark_delivered' | 'mark_returned' | 'cancel_manual' | null;
export type TransitionPlan = {
  stock: StockPlan;
  cash: CashPlan;
  shipment: ShipmentPlan;
  deliveryStatus: string | null;
  confirmationStatus: 'confirmed' | null;
  stamps: ('confirmedAt' | 'shippedAt' | 'deliveredAt' | 'cancelledAt')[];
  clearCallback: boolean;
  /** `customer.<key>` transactional text (sent when the order has a conversation and `notifyCustomer !== false`) */
  customerText: 'orderConfirmed' | 'orderCancelled' | 'orderDelivered' | 'orderShipped' | null;
  /** outbound webhook events (api-contract §6, 03-events §6) besides `order.status_changed` */
  webhooks: string[];
  /** client aggregates / risk recomputed */
  aggregates: boolean;
};

/**
 * 04 §3 — what a status change does. A `new` order only reserves its stock: leaving `new` for a live status takes it
 * (`commit`); cancel / return give back what was taken
 * (`restoreStock=false` on a return gives nothing back and writes no movement: the history line says « non remise en stock »). Cash: COD on delivery, auto rows removed on
 * cancel, removed + return fee (D27) on return.
 */
export const transitionPlan = (from: OrderStatusName, to: OrderStatusName, o: { restoreStock?: boolean; paymentStatus: string; hasActiveShipment: boolean }): TransitionPlan => {
  const plan: TransitionPlan = { stock: null, cash: null, shipment: null, deliveryStatus: null, confirmationStatus: null, stamps: [], clearCallback: false, customerText: null, webhooks: [], aggregates: false };
  switch (to) {
    case 'confirmed':
      plan.stamps.push('confirmedAt');
      plan.confirmationStatus = 'confirmed';
      plan.clearCallback = true;
      if (from === 'new') plan.customerText = 'orderConfirmed';
      // "Confirmée (retour arrière)": the manual parcel is withdrawn, the order is not sent any more — and the same for an
      // order that waited « En préparation » for a pickup (shop option `shippedWhen = picked_up`) whose parcel is cancelled
      if (from === 'shipped' || from === 'preparing') {
        plan.shipment = 'cancel_manual';
        plan.deliveryStatus = 'not_sent';
      }
      break;
    case 'preparing':
      plan.stamps.push('confirmedAt');
      plan.clearCallback = true;
      break;
    case 'shipped':
      plan.stamps.push('confirmedAt', 'shippedAt');
      plan.clearCallback = true;
      plan.deliveryStatus = 'sent';
      if (!o.hasActiveShipment) plan.shipment = 'create_manual';
      plan.customerText = 'orderShipped';
      plan.webhooks.push('order.shipped');
      break;
    case 'delivered':
      plan.stamps.push('deliveredAt');
      plan.clearCallback = true;
      plan.deliveryStatus = 'delivered';
      plan.shipment = o.hasActiveShipment ? 'mark_delivered' : null;
      plan.cash = o.paymentStatus === 'paid' ? null : 'cod';
      plan.customerText = 'orderDelivered';
      plan.webhooks.push('order.delivered');
      plan.aggregates = true;
      break;
    case 'cancelled':
      plan.stamps.push('cancelledAt');
      plan.clearCallback = true;
      plan.stock = 'restore_cancel';
      plan.cash = 'clear';
      plan.customerText = 'orderCancelled';
      plan.webhooks.push('order.cancelled');
      plan.aggregates = true;
      break;
    case 'returned':
      plan.clearCallback = true;
      plan.deliveryStatus = 'returned';
      plan.shipment = 'mark_returned';
      plan.stock = o.restoreStock === false ? 'not_restocked' : 'restore_return';
      plan.cash = 'clear_and_return_fee';
      plan.webhooks.push('order.returned');
      plan.aggregates = true;
      break;
    default:
      break;
  }
  // a new order confirmed (or prepared / shipped / delivered straight away) takes its reserved stock now; journey J05v-3: the
  // direct path is the merchant's confirmation too — a shipped / delivered order kept « À APPELER » (only preparing set it)
  if (from === 'new' && (to === 'confirmed' || to === 'preparing' || to === 'shipped' || to === 'delivered')) {
    plan.stock = 'commit';
    plan.confirmationStatus = 'confirmed';
  }
  return plan;
};

/** 04 §21: the effective date of a status change may be back-dated by ≤ 7 days, never in the future (+ 5 min clock skew). */
export const checkEffectiveAt = (effectiveAt: Date | null | undefined, now: Date = new Date()): Refusal | null => {
  if (!effectiveAt) return null;
  if (effectiveAt.getTime() > now.getTime() + 5 * 60_000 || now.getTime() - effectiveAt.getTime() > ORDER_BACKDATE_MAX_DAYS * DAY) {
    return { code: 'VALIDATION_ERROR', fields: { effectiveAt: 'validation.date' } };
  }
  return null;
};

/**
 * 04 §1.4 / §21 / §23 COD rule. `amountCollected` = the cash the courier / the merchant took AT DELIVERY (default = what
 * was still due, total − amountPaid); it is ADDED to what was already paid (a deposit) — full-test 15/11 ORDERS-05: it was
 * read as the new total paid, so a deposit of 1 200 + 4 200 cashed gave « payé 4 200 / reste 1 200 » and a 3 000 DA cash row.
 * More than what is due is refused; a different amount needs a reason.
 */
export const codPlan = (o: { total: number; amountPaid: number }, amountCollected: number | undefined, reason: string | null | undefined): { entry: number; finalPaid: number } | Refusal => {
  const due = Math.max(0, o.total - o.amountPaid);
  const collected = amountCollected ?? due;
  if (collected < 0 || collected > due) return { code: 'VALIDATION_ERROR', fields: { amountCollected: 'validation.range' } };
  if (collected !== due && !(reason ?? '').trim()) return { code: 'VALIDATION_ERROR', fields: { reason: 'validation.required' } };
  return { entry: collected, finalPaid: o.amountPaid + collected };
};

export type CallPlan = {
  confirmationStatus: 'confirmed' | 'no_answer' | 'rejected' | 'wrong_number' | 'callback' | null;
  /** status change caused by the call */
  statusTo: 'confirmed' | 'cancelled' | null;
  cancelReason: CancelReasonName | null;
  /** logged, order unchanged (`ORDER_CALL_ON_TERMINAL` warning) */
  warning: boolean;
  riskHigh: boolean;
  /** `callbackAt` kept (result `callback`) or cleared (any other logged call — 04 §21) */
  callback: 'set' | 'clear';
};

/**
 * 04 §1.3 + §21 call outcomes. `rejected` / `wrong_number` auto-cancel only when `status ∈ new|confirmed|preparing`
 * and nothing was sent; `picked_up` confirms a `new` order; any call on a terminal (or non-cancellable) order is logged
 * with a warning and changes nothing.
 */
export const callPlan = (o: { status: OrderStatusName; deliveryStatus: string }, result: CallResultName): CallPlan => {
  const base: CallPlan = { confirmationStatus: null, statusTo: null, cancelReason: null, warning: false, riskHigh: false, callback: result === 'callback' ? 'set' : 'clear' };
  const cancellable = ['new', 'confirmed', 'preparing'].includes(o.status) && o.deliveryStatus === 'not_sent';
  if (isTerminal(o.status)) return { ...base, warning: true, callback: 'clear' };
  switch (result) {
    case 'picked_up':
      return { ...base, confirmationStatus: 'confirmed', statusTo: o.status === 'new' ? 'confirmed' : null };
    case 'no_answer':
    case 'busy':
    case 'voicemail':
      return { ...base, confirmationStatus: 'no_answer' };
    case 'rejected':
      return cancellable ? { ...base, confirmationStatus: 'rejected', statusTo: 'cancelled', cancelReason: 'changed_mind' } : { ...base, warning: true };
    case 'wrong_number':
      return cancellable ? { ...base, confirmationStatus: 'wrong_number', statusTo: 'cancelled', cancelReason: 'fake', riskHigh: true } : { ...base, warning: true, riskHigh: true };
    case 'callback':
      return { ...base, confirmationStatus: 'callback' };
    default:
      return base;
  }
};

/**
 * journey 16/11 J05-5: the « Articles » history line says what changed — the lines whose quantity, price or discount moved,
 * before → after (« Robe kabyle ×2 → Robe kabyle ×3 »; a new line reads « ×0 → ×1 », a removed one « ×1 → ×0 »; the unit
 * price is shown when it changed). Null when the lines are the same.
 */
export type ItemSnapshot = { productId: string; variantId: string | null; productName: string; variantName: string | null; unitPrice: number; quantity: number; discount?: number };
export const itemsChange = (before: ItemSnapshot[], after: ItemSnapshot[]): { from: string; to: string } | null => {
  const group = (lines: ItemSnapshot[]) => {
    const m = new Map<string, ItemSnapshot>();
    for (const l of lines) {
      const k = `${l.productId}:${l.variantId ?? ''}`;
      const x = m.get(k);
      m.set(k, x ? { ...x, quantity: x.quantity + l.quantity, discount: (x.discount ?? 0) + (l.discount ?? 0) } : { ...l, discount: l.discount ?? 0 });
    }
    return m;
  };
  const b = group(before);
  const a = group(after);
  const from: string[] = [];
  const to: string[] = [];
  for (const k of new Set([...b.keys(), ...a.keys()])) {
    const x = b.get(k);
    const y = a.get(k);
    if (x && y && x.quantity === y.quantity && x.unitPrice === y.unitPrice && x.discount === y.discount) continue;
    const priced = !!x && !!y && x.unitPrice !== y.unitPrice;
    const show = (l: ItemSnapshot, qty: number) => `${l.variantName ? `${l.productName} (${l.variantName})` : l.productName} ×${qty}${priced ? ` · ${formatMoney(l.unitPrice)}` : ''}`;
    from.push(x ? show(x, x.quantity) : show(y!, 0));
    to.push(y ? show(y, y.quantity) : show(x!, 0));
  }
  return from.length ? { from: from.join(', '), to: to.join(', ') } : null;
};

/**
 * journey J05v-3: the readable form of a stored « Articles » value — a line that left the order is stored « Foulard ×0 » on
 * the `to` side (« Foulard ×1 → Foulard ×0 »), a new one « ×0 » on the `from` side; they read « Foulard (retiré) » /
 * « Foulard (ajouté) » in the reader's language (`word`). Rows already stored are read the same way.
 */
export const itemsHistoryText = (v: string | null, side: 'from' | 'to', word: (side: 'from' | 'to', name: string) => string): string | null =>
  v ? v.replace(/(^|, )([^,]+?) ×0(?=, |$)/g, (_m, sep: string, name: string) => `${sep}${word(side, name)}`) : v;

/**
 * 04 §21: what is left to collect — nothing on a cancelled / returned order (full-test ORDERS-11, journey 16/11 J05-10).
 * journey J08v-4: the shared `orderRemaining` (one rule for every screen, export and the AI).
 */
export const remainingOf = orderRemaining;

/** 04 §4: `lineTotal = unitPrice × qty − lineDiscount`, `subtotal = Σ`, `total = subtotal − discount + tax + deliveryFee`. */
export const orderTotals = (lines: { unitPrice: number; quantity: number; discount?: number }[], o: { discount?: number; tax?: number; deliveryFee: number }) => {
  const totals = lines.map((l) => l.unitPrice * l.quantity - (l.discount ?? 0));
  const subtotal = totals.reduce((n, t) => n + t, 0);
  const total = subtotal - (o.discount ?? 0) + (o.tax ?? 0) + o.deliveryFee;
  return { lineTotals: totals, subtotal, total };
};

/** 04 §1.4: `paymentStatus` sent without `amountPaid` is refused (V1 let them disagree — fix); with both they must agree. */
export const checkPaymentPatch = (p: { amountPaid?: number; paymentStatus?: string }, total: number): Refusal | null => {
  if (p.paymentStatus !== undefined && p.amountPaid === undefined) return { code: 'VALIDATION_ERROR', fields: { amountPaid: 'validation.required' } };
  if (p.amountPaid !== undefined && p.amountPaid > total) return { code: 'VALIDATION_ERROR', fields: { amountPaid: 'validation.range' } };
  if (p.paymentStatus !== undefined && p.amountPaid !== undefined && p.paymentStatus !== derivePaymentStatus(p.amountPaid, total)) {
    return { code: 'VALIDATION_ERROR', fields: { paymentStatus: 'validation.invalid' } };
  }
  return null;
};

/** 04 §2: business dates ≤ now + 1 day. */
export const checkOrderedAt = (orderedAt: Date | null | undefined, now: Date = new Date()): Refusal | null =>
  orderedAt && orderedAt.getTime() > now.getTime() + DAY ? { code: 'VALIDATION_ERROR', fields: { orderedAt: 'validation.date' } } : null;

/** Lines whose stock moves: tracked products only, at variant level for variant products (04 §3). */
export type StockLine = { productId: string; variantId: string | null; quantity: number; trackStock: boolean };
export const stockKey = (productId: string, variantId: string | null) => `${productId}:${variantId ?? ''}`;
/**
 * Moves needed to bring the order's net stock movements (`current`, per product/variant, ≤ 0) to the target given by
 * the lines (−qty per tracked line; 0 for cancel / delete). Positive = give back, negative = take.
 */
export const stockDeltas = (target: StockLine[], current: Map<string, number>): { productId: string; variantId: string | null; delta: number }[] => {
  const want = new Map<string, { productId: string; variantId: string | null; qty: number }>();
  for (const l of target) {
    if (!l.trackStock) continue;
    const k = stockKey(l.productId, l.variantId);
    const w = want.get(k) ?? { productId: l.productId, variantId: l.variantId, qty: 0 };
    w.qty += l.quantity;
    want.set(k, w);
  }
  const keys = new Set([...want.keys(), ...current.keys()]);
  const out: { productId: string; variantId: string | null; delta: number }[] = [];
  for (const k of keys) {
    const w = want.get(k);
    const [productId, variantId] = k.split(':') as [string, string];
    const delta = -(w?.qty ?? 0) - (current.get(k) ?? 0);
    if (delta !== 0) out.push({ productId: w?.productId ?? productId, variantId: w ? w.variantId : variantId || null, delta });
  }
  return out;
};

/**
 * Note of an order the AI cancelled (04 §5 "AI cancel"), stored as a key + values and rendered in the reader's language
 * (UX-056 leftovers, 14/11: « IA : demande du client » stayed French in the Arabic history). The model's own words (if
 * any) travel as a value; a note already stored as a key (« remplacée par #CMD-1010 », A9) is kept as it is.
 */
export const aiCancelNote = (reason: string | null | undefined): string => {
  const r = reason?.trim();
  if (!r) return storedText('stored.order.aiCustomerRequest');
  return parseStoredText(r) ? r : storedText('stored.order.aiNote', { note: r });
};
