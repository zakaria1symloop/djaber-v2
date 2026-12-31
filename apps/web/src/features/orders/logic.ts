// Orders — pure helpers of the list, the order page and the dialogs (unit tested in logic.spec.ts).
// The UI never decides a status transition (04 §1: the server `actions` do); these helpers only format and derive.
import { parcelStatusKey, TIMEZONE } from '@djaber/shared';
import type { BulkResponse, ConfirmationStatus, DeliveryStatus, Order, OrderHistoryRow, OrderListItem, OrderStats, OrderStatus, ShipmentStatus, SourceBadge } from './contracts';
import { ORDER_READ_ONLY_STATUSES } from './contracts';
import { qtyLabel } from '@/lib/format-message';

/* ---------- time (Africa/Algiers, UTC+1 all year) ---------- */
const ALGIERS_OFFSET = '+01:00';
/** `YYYY-MM-DD` of an instant in Africa/Algiers. */
export const algiersDay = (d: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
/**
 * Journey J05r-5: an ISO instant (`2026-11-18T13:38:00.000Z`, with `Z` or an offset). Only these are read as dates — a
 * localized text (« 18 نوفمبر، 02:38 م ») is never handed to `new Date()` (Invalid Date made `Intl.format` throw and the whole
 * Arabic order page crash).
 */
export const isIsoInstant = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(v) && !Number.isNaN(Date.parse(v));
/** `16:00` in Africa/Algiers ('' for anything that is not an instant — never throws). */
export const algiersTime = (iso: string | Date): string => {
  const d = typeof iso === 'string' ? (isIsoInstant(iso) ? new Date(iso) : null) : iso;
  if (!d || Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
};
const shiftDay = (day: string, delta: number): string => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
};
/** Instant of a wall-clock time in Algiers (`2026-10-12`, `16:00`). */
export const algiersInstant = (day: string, time: string): Date => new Date(`${day}T${time}:00${ALGIERS_OFFSET}`);
/** Value of an `<input type="datetime-local">` read as Algiers time → ISO with offset; '' → null. */
export const localInputToIso = (value: string): string | null => (value ? new Date(`${value}:00${ALGIERS_OFFSET}`).toISOString() : null);
/** ISO → `YYYY-MM-DDTHH:mm` (Algiers) for a datetime-local input. */
export const isoToLocalInput = (iso: string | Date): string => {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return `${algiersDay(d)}T${algiersTime(d)}`;
};

/* ---------- callback presets (DLG "Programmer un rappel": Dans 1 h · Cet après-midi 16:00 · Demain 10:00 · choisir) ---------- */
export type CallbackPreset = { key: 'in1h' | 'today16' | 'tomorrow10'; at: Date };
export function callbackPresets(now = new Date()): CallbackPreset[] {
  const today = algiersDay(now);
  const inOneHour = new Date(now.getTime() + 3_600_000);
  inOneHour.setSeconds(0, 0);
  const out: CallbackPreset[] = [{ key: 'in1h', at: inOneHour }];
  // "cet après-midi 16:00" only while 16:00 is still more than 30 min away
  if (algiersInstant(today, '16:00').getTime() - now.getTime() > 30 * 60_000) out.push({ key: 'today16', at: algiersInstant(today, '16:00') });
  out.push({ key: 'tomorrow10', at: algiersInstant(shiftDay(today, 1), '10:00') });
  return out;
}

/* ---------- pills ---------- */
/** "RAPPEL 16:00" (another day: "RAPPEL 13/10 10:00"), "SANS RÉPONSE 2/3", the plain label otherwise. */
export function confirmationPillParams(row: Pick<OrderListItem, 'confirmationStatus' | 'callAttempts' | 'callbackAt'>, now = new Date()): { key: string; params: Record<string, string | number> } {
  const key = `enum.Order.confirmationStatus.${row.confirmationStatus}`;
  if (row.confirmationStatus === 'callback' && row.callbackAt) {
    const at = new Date(row.callbackAt);
    const sameDay = algiersDay(at) === algiersDay(now);
    const day = algiersDay(at);
    return { key, params: { time: sameDay ? algiersTime(at) : `${day.slice(8, 10)}/${day.slice(5, 7)} ${algiersTime(at)}` } };
  }
  if (row.confirmationStatus === 'no_answer') return { key, params: { attempts: Math.max(1, row.callAttempts) } };
  return { key, params: {} };
}

/**
 * LIVRAISON column: the parcel status when a shipment exists (`ShipmentStatus`), else the order delivery status
 * (NON ENVOYÉE / À ENVOYER …). `stale` parcels read "SANS MOUVEMENT". Workflow test 20/12 (DLV-005): the pill is the
 * status alone at every step — it added the provider's technical name (« EN TRANSIT · ECOTRACK », never the account's
 * name « Noest Express ») in transit and out for delivery only; the courier is named on the order page and in
 * « Livraison & suivi ».
 */
export function deliveryPill(row: Pick<OrderListItem, 'deliveryStatus' | 'shipment' | 'status'>): { enumKey: 'Shipment.status' | 'Order.deliveryStatus'; value: string; labelKey: string } {
  if (row.shipment) {
    const value: ShipmentStatus = row.shipment.stale ? 'stale' : row.shipment.status;
    // journey J08v-1: the shared parcel label (a sent self-delivery reads « ENVOYÉE », as on the delivery screens)
    return { enumKey: 'Shipment.status', value, labelKey: parcelStatusKey(value, row.shipment.provider) };
  }
  const value: DeliveryStatus = row.deliveryStatus;
  const labelKey = value === 'not_sent' || value === 'pending' ? `enum.Order.deliveryStatus.${value}` : `enum.Shipment.status.${value === 'sent' ? 'sent' : value}`;
  return { enumKey: 'Order.deliveryStatus', value, labelKey };
}

/** Second line of the SOURCE cell: agent · canal (IA), member (manual / mobile), key name (API), file (import). */
export function sourceDetail(s: SourceBadge, o: { member: (u: { firstName: string; lastName: string }) => string; platform: (p: string) => string; date: (iso: string) => string }): string {
  switch (s.source) {
    case 'ai':
      return [s.agent?.name, s.channel ? o.platform(s.channel.platform) : null].filter(Boolean).join(' · ');
    case 'manual':
    case 'mobile':
      return s.user ? o.member(s.user) : '';
    case 'api':
      return s.apiKeyName ?? '';
    case 'import':
      return [s.importFileName, s.importedAt ? o.date(s.importedAt) : null].filter(Boolean).join(' · ');
    default:
      return '';
  }
}

/**
 * Row 104 (client list 29/11): the page an order comes from (« FB · Boutique Amel »), shown when the shop has several pages. The name
 * keeps its own direction (isolate) in an Arabic line. Null: one page only, or an order without a page (manual, API, import).
 */
export const pageLabel = (channel: { platform: string; name: string } | null | undefined, pages: number | undefined, platform: (p: string) => string): string | null => (channel && (pages ?? 0) > 1 ? `${platform(channel.platform)} · \u2068${channel.name}\u2069` : null);

/** "Sara K." */
export const shortName = (u: { firstName: string; lastName: string } | null | undefined): string => (u ? `${u.firstName}${u.lastName ? ` ${u.lastName.slice(0, 1)}.` : ''}` : '');

/** "Parfum Oud ×2" + "+ 1 article" */
/** « 6,7 » in fr / ar, « 6.7 » in en — percentages with one decimal (full-test ORDERS-24; same rule as the agents screens). */
export const decimalLabel = (n: number, locale: string): string => (locale === 'en' ? String(n) : String(n).replace('.', ','));

/** First line + the number of OTHER lines (not units: a single line ×2 has nothing more; full-test ORDERS-09). */
export function itemsSummary(items: OrderListItem['items']): { first: string; more: number } {
  const first = items[0];
  if (!first) return { first: '', more: 0 };
  // journey J06r-4: name and quantity isolated apart (a mixed Latin / Arabic name kept « ×2 » inside its Arabic run)
  const name = `${first.name}${first.variant ? ` ${first.variant}` : ''}`;
  const label = first.qty > 1 ? qtyLabel(name, first.qty) : name;
  return { first: label, more: Math.max(0, items.length - 1) };
}

/* ---------- order page ---------- */
export const isReadOnly = (status: OrderStatus): boolean => ORDER_READ_ONLY_STATUSES.includes(status);

/**
 * Button sweep 22/12: « Appeler le client » of an order already confirmed / shipped opened « Confirmer la commande #… »
 * (Vérifier → Appel → Résultat) — a confirmation of an order that is confirmed. The call is confirmed only while the order
 * is `new`; afterwards the same item logs the call (« Résultat de l'appel »: the contact with its number, the outcome,
 * the note). One rule for the page button, the row menu and its shortcut.
 */
export const callDialogKind = (status: OrderStatus): 'confirm' | 'log_call' => (status === 'new' ? 'confirm' : 'log_call');

/** 04 §1.6: confirming needs the wilaya, the commune and an address (or a stop-desk). */
export function addressMissing(o: Pick<Order, 'address'> & { noDelivery?: boolean }): boolean {
  // UX-084: an order that is not delivered (services only) has no address to give
  if (o.noDelivery) return false;
  const a = o.address;
  if (!a || !a.wilayaId) return true;
  if (!a.communeId && !a.communeText) return true;
  if (a.isStopdesk) return false;
  return (a.address ?? '').trim().length < 10;
}
export type AddressCheck = { address: boolean; wilaya: boolean; phone: boolean };
export function confirmChecks(o: Pick<Order, 'address' | 'clientPhone'>): AddressCheck {
  return { address: !addressMissing(o), wilaya: !!o.address?.wilayaId, phone: /^0\d{8,9}$/.test(o.clientPhone ?? '') };
}

/** Calls without answer before this one (confirm dialog "2 appels précédents sans réponse"). */
export const unansweredCalls = (o: Pick<Order, 'calls'>): number => o.calls.filter((c) => c.result === 'no_answer' || c.result === 'busy' || c.result === 'voicemail').length;

/**
 * journey 16/11 J05-2: the « SANS RÉPONSE n/3 » count and the « RAPPEL hh:mm » time of a confirmation history line as they
 * were when the line was written — never today's `callAttempts` / `callbackAt` (a line read 3/3, then 5/3 on reload). The
 * count is the unanswered calls logged up to the line (1 s of slack: the call and its line are one transaction), minus the
 * call of the line itself on the « from » side of a « no answer → no answer » line; the time is the last callback set up
 * to the line (a call « rappeler » or « Programmer un rappel »).
 */
export function historyParams(o: Pick<Order, 'calls' | 'history'>, h: Pick<OrderHistoryRow, 'at' | 'from' | 'to'>, side: 'from' | 'to'): { attempts: number; time: string } {
  const until = Date.parse(h.at) + 1000;
  const unanswered = o.calls.filter((c) => (c.result === 'no_answer' || c.result === 'busy' || c.result === 'voicemail') && Date.parse(c.calledAt) <= until).length;
  const attempts = Math.max(1, side === 'from' && h.from === 'no_answer' && h.to === 'no_answer' ? unanswered - 1 : unanswered);
  const set: { at: number; callbackAt: string }[] = [
    ...o.calls.filter((c) => c.callbackAt && Date.parse(c.calledAt) <= until).map((c) => ({ at: Date.parse(c.calledAt), callbackAt: c.callbackAt! })),
    ...o.history.filter((x) => x.field === 'callbackAt' && isIsoInstant(x.to) && Date.parse(x.at) <= until).map((x) => ({ at: Date.parse(x.at), callbackAt: x.to! })),
  ].sort((a, b) => a.at - b.at);
  const last = set[set.length - 1];
  return { attempts, time: last ? algiersTime(last.callbackAt) : '' };
}

/** Value labels of a history row: status-like fields read through the enum catalogue. */
const ENUM_FIELDS: Record<string, string> = {
  status: 'enum.Order.status',
  confirmationStatus: 'enum.Order.confirmationStatus',
  paymentStatus: 'enum.Order.paymentStatus',
  deliveryStatus: 'enum.Order.deliveryStatus',
  paymentMethod: 'enum.Order.paymentMethod',
  cancelReason: 'enum.Order.cancelReason',
};
/**
 * journey J08v-1: `provider` = the provider of the order's parcel at the line's moment (`parcelProviderAt`) — a delivery status reads as
 * the parcel did on the screens (« Livraison : ENVOYÉE → ÉCHEC » for a self-delivered parcel, not « CRÉÉE → ÉCHEC »).
 */
export function historyValue(field: string, value: string | null, has: (key: string) => boolean, provider: string | null = null): { key: string | null; raw: string | null } {
  if (value === null || value === '') return { key: null, raw: null };
  const prefix = ENUM_FIELDS[field];
  if (prefix) {
    const key = `${prefix}.${value}`;
    if (has(key)) return { key, raw: null };
    const parcel = parcelStatusKey(value, provider);
    if (field === 'deliveryStatus' && has(parcel)) return { key: parcel, raw: null };
  }
  return { key: null, raw: value };
}
/**
 * UX-059 (retest 12/11): the reason of a history line in words — « changed_mind » → « Le client a changé d'avis »,
 * « COURIER_VALIDATION » → « Refusée par le transporteur (données) », « parcel_cancelled » → « colis annulé ». A member's
 * note stays as typed; a code nobody can name is left out. The server joins reason and note with « · ».
 */
// full-test 15/11 MOBILE-A11Y-08: the return reasons of the « Retournée » dialog (« refused » read raw in Arabic)
const REASON_KEYS = ['enum.Order.cancelReason', 'enum.Order.returnReason', 'orders.history.reason', 'orders.return.reason'];
export function historyReason(reason: string | null | undefined, t: { (key: string): string; has: (key: string) => boolean }): string {
  return (reason ?? '')
    .split(' · ')
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((part) => {
      if (/^[A-Z0-9]+(?:_[A-Z0-9]+)+$/.test(part)) {
        const key = [`delivery.lastError.${part}`, `error.${part}`].find((k) => t.has(k));
        return key ? t(key) : null;
      }
      if (/^[a-z0-9]+(?:_[a-z0-9]+)*$/.test(part)) {
        const key = REASON_KEYS.map((p) => `${p}.${part}`).find((k) => t.has(k));
        // a single lowercase word may be a name (a courier account): kept; a snake_case code is not
        return key ? t(key) : part.includes('_') ? null : part;
      }
      return part;
    })
    .filter((x): x is string => !!x)
    .join(' · ');
}

/** IA / Système / member (history actor types of ORD-06). */
export const actorKind = (h: Pick<OrderHistoryRow, 'actor'>): 'ai' | 'system' | 'user' => (h.actor.type === 'ai' || h.actor.type === 'agent' ? 'ai' : h.actor.type === 'system' || h.actor.type === 'courier' ? 'system' : 'user');

/** Newest first (history, calls, notes). */
export const newestFirst = <T>(rows: readonly T[], at: (r: T) => string): T[] => [...rows].sort((a, b) => Date.parse(at(b)) - Date.parse(at(a)));

/* ---------- KPIs (ORD-05 v2 strip) ---------- */
export function sourceSplit(stats: Pick<OrderStats, 'sourceMix'>): { aiPct: number; manualPct: number } {
  const m = stats.sourceMix;
  const all = Object.values(m).reduce((a, b) => a + b, 0);
  if (!all) return { aiPct: 0, manualPct: 0 };
  const aiPct = Math.round((m.ai * 100) / all);
  return { aiPct, manualPct: 100 - aiPct };
}

/* ---------- bulk ---------- */
/** Rows of a retry merged into the first answer: rows that were OK stay OK. */
export function mergeRetry(first: BulkResponse, retry: BulkResponse): BulkResponse {
  const byId = new Map(retry.results.map((r) => [r.id, r]));
  const results = first.results.map((r) => byId.get(r.id) ?? r);
  return { results, ok: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length };
}

/** Amount check of the payment dialog: integer > 0 and ≤ remaining. */
export function paymentError(amount: number | null, remaining: number): 'validation.required' | 'orders.payment.amountPositive' | 'orders.payment.overRemaining' | null {
  if (amount === null) return 'validation.required';
  // a payment message, not the product « selling price » one (full-test ORDERS-10)
  if (!Number.isInteger(amount) || amount <= 0) return 'orders.payment.amountPositive';
  if (amount > remaining) return 'orders.payment.overRemaining';
  return null;
}

/** Effective date of the status dialog: not in the future, at most 7 days back (04 §21). */
export function effectiveDateError(iso: string | null, now = new Date(), maxDays = 7): 'validation.date' | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return 'validation.date';
  if (t > now.getTime() + 60_000) return 'validation.date';
  if (now.getTime() - t > maxDays * 86_400_000) return 'validation.date';
  return null;
}

/**
 * An inline edit of the order page (contact, items) counts as a change only once its draft differs from the values
 * it was opened with: "Modifier" alone arms no leave guard.
 */
export const draftChanged = <T>(draft: T | null, base: T | null | undefined): boolean => draft !== null && (base === null || base === undefined || JSON.stringify(draft) !== JSON.stringify(base));

/** Blocks of the order page reachable from a link (`/orders/:id#delivery`, notifications and the Home queue). */
export const ORDER_PAGE_ANCHORS = ['items', 'delivery', 'payment', 'calls'] as const;
export const orderAnchor = (hash: string): (typeof ORDER_PAGE_ANCHORS)[number] | null => {
  const id = hash.replace(/^#/, '');
  return (ORDER_PAGE_ANCHORS as readonly string[]).includes(id) ? (id as (typeof ORDER_PAGE_ANCHORS)[number]) : null;
};

export type { ConfirmationStatus };

/**
 * Journey J08r-5 (04 §4): the fee the order page's items editor shows. The server re-quotes the grid for the new subtotal
 * (after the discount) unless the fee was an Admin override (≠ what the grid gave for the saved subtotal) or the Admin typed
 * a fee in the editor — the editor kept the old fee (« 0 DA », total 9 800) and saved 500 / 10 300. `before` / `after`: the
 * grid quotes for the saved and the edited subtotal (undefined while loading ⇒ the saved fee).
 */
export function itemsEditorFee(saved: number, draft: { deliveryFee: number; feeTouched?: boolean }, before?: { fee: number; wilayaServed: boolean } | null, after?: { fee: number; wilayaServed: boolean } | null): { fee: number; requoted: boolean } {
  if (draft.feeTouched) return { fee: draft.deliveryFee, requoted: false };
  if (!before || !after || !before.wilayaServed || !after.wilayaServed || before.fee !== saved) return { fee: saved, requoted: false };
  return { fee: after.fee, requoted: after.fee !== saved };
}

/**
 * Row 106 (client list 29/11, Boutique de Lalla CMD-1006): lines that name no variant while their product now has some — the
 * order cannot be confirmed until each one gets its variant (`ORDER_LINE_VARIANT_MISSING`).
 */
export const linesWithoutVariant = <T extends { variantId: string | null; product: { hasVariants: boolean; trackStock: boolean } }>(items: readonly T[]): T[] => items.filter((i) => i.product.hasVariants && i.product.trackStock && !i.variantId);

/**
 * Row 106: the line once a variant is chosen in the items editor. A line that had a variant takes the new one's price; a line
 * taken before the product had variants keeps the price agreed with the customer.
 */
export const withVariant = <L extends { variantId: string | null; unitPrice: number }>(line: L, variant: { id: string; price: number }): L => ({ ...line, variantId: variant.id, unitPrice: line.variantId ? variant.price : line.unitPrice });

/** Figures of a stock refusal (row 95): `details` of `ORDER_INSUFFICIENT_STOCK`; null when the server sent none. */
export const stockFigures = (details: unknown): { physical: number; reserved: number; free: number } | null => {
  const d = (details ?? {}) as Record<string, unknown>;
  return typeof d.physical === 'number' && typeof d.reserved === 'number' && typeof d.free === 'number' ? { physical: d.physical, reserved: d.reserved, free: d.free } : null;
};

/** Names of the order lines the current stock no longer covers (« Robe · rouge ») — the confirmation will be refused for them (L95). */
export const shortStockNames = (items: readonly { productName: string; variantName: string | null; stockWarning: string | null }[]): string[] =>
  items.filter((i) => i.stockWarning === 'insufficient').map((i) => (i.variantName ? `${i.productName} · ${i.variantName}` : i.productName));

/* ---------- PV Djaber 28/12/2026 point 4 — price reduction at the confirmation call ---------- */
export type CallReductionKind = 'amount' | 'percent';
export type CallReduction = { kind: CallReductionKind; value: string };
export type ReductionPreview = {
  /** DA taken off the products (0 = no reduction) */
  amount: number;
  /** what the customer pays after it (the delivery fee does not move) */
  total: number;
  error: 'validation.range' | null;
  /** products after the discounts minus their cost — null when a line has no cost price */
  marginBefore: number | null;
  marginAfter: number | null;
};
/**
 * The reduction typed during the call: a fixed amount (DA) or a percentage of the products (after the discount already given).
 * It is added to the order's discount; the delivery fee stays as it is (a gesture never makes the customer pay more). Refused
 * above the products' amount or above 100 %. The margin shows the merchant what the gesture costs him.
 */
export function reductionPreview(o: Pick<Order, 'subtotal' | 'discount' | 'total' | 'items'>, r: CallReduction): ReductionPreview {
  const base = Math.max(0, o.subtotal - o.discount);
  const cost = o.items.every((i) => i.costPrice !== null) ? o.items.reduce((s, i) => s + (i.costPrice ?? 0) * i.quantity, 0) : null;
  const marginBefore = cost === null ? null : base - cost;
  const n = /^\d+$/.test(r.value.trim()) ? Number(r.value.trim()) : r.value.trim() === '' ? 0 : NaN;
  const amount = Number.isNaN(n) ? 0 : r.kind === 'amount' ? n : Math.round((base * n) / 100);
  const error = Number.isNaN(n) || (r.kind === 'percent' && n > 100) || amount > base ? 'validation.range' : null;
  const taken = error ? 0 : amount;
  return { amount: taken, total: o.total - taken, error, marginBefore, marginAfter: marginBefore === null ? null : marginBefore - taken };
}
