// Delivery — pure helpers of the overview, tracking panel, couriers page, send dialog, labels and the public page
// (unit tested in logic.spec.ts). The UI never decides a shipment transition: the server `actions` do.
import { ecotrackCompanyOf, isOrderSendClosed, parcelStatusKey, type ActionDescriptor, type OrderSendClosedStatus } from '@djaber/shared';
import type { Tone } from '@djaber/ui';
import { algiersTime } from '@/features/orders/logic';
import type { BulkSendRow, ShipmentStatus } from './contracts';

export const algiersClock = algiersTime;

/**
 * journey 16/11 J05-3: the geo pickers search without accents, case, hyphens or Arabic vowel marks — « Sétif » finds the
 * commune spelled « Setif », « bejaia » finds « Béjaïa », « bordj bou » finds « Bordj-Bou-Arreridj ».
 */
export const foldGeo = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f\u064b-\u065f\u0670]/g, '')
    .toLowerCase()
    .replace(/[-'’ʼ`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
/** journey J14-5: `keywords` = the other-language name (« Boufarik » finds « بوفاريك » in the Arabic UI) */
export const geoFilter = <T extends { label: string; hint?: string; keywords?: string }>(options: T[], q: string): T[] => {
  const needle = foldGeo(q);
  return needle ? options.filter((o) => foldGeo(`${o.label} ${o.hint ?? ''} ${o.keywords ?? ''}`).includes(needle)) : options;
};

/* ---------- parcel timeline order (journey 16/11 J05-17) ---------- */
const STAGE: Record<string, number> = { pending: 0, sent: 1, picked_up: 2, in_transit: 3, out_for_delivery: 4, stale: 4, failed: 5, delivered: 6, returned: 7, cancelled: 8 };
/**
 * Newest first. Events of the same minute follow the parcel's life (a « Livré » dated with the minute picked in the dialog
 * came after « Expédition créée » of the same minute, never before it): later stage first, then the exact time.
 */
export const timelineOrder = <T extends { at: string; mappedStatus?: string | null }>(events: readonly T[]): T[] =>
  [...events].sort((a, b) => {
    const ma = Math.floor(Date.parse(a.at) / 60_000);
    const mb = Math.floor(Date.parse(b.at) / 60_000);
    if (ma !== mb) return mb - ma;
    const sa = STAGE[a.mappedStatus ?? ''] ?? -1;
    const sb = STAGE[b.mappedStatus ?? ''] ?? -1;
    return sa !== sb ? sb - sa : Date.parse(b.at) - Date.parse(a.at);
  });

/* ---------- LIVRAISON block of the order page (UX-064) ---------- */
/**
 * What the order's LIVRAISON block shows for its current parcel. `handled` (server `failureHandled`): the order was
 * delivered / cancelled / returned while the parcel had failed — no open failure, no « Corriger et renvoyer ».
 * `showSend`: the send / self-delivery buttons, never on a delivered / cancelled / returned order (same shared rule as
 * the server, which greys `send_courier` / `ship_manual` with `DELIVERY_ORDER_<STATUS>` in the menus).
 */
export function deliveryBlockState(
  orderStatus: string,
  parcel: { status: ShipmentStatus; trackingNumber: string | null; provider?: string | null; failureHandled?: OrderSendClosedStatus | null } | null,
): { handled: OrderSendClosedStatus | null; openFailure: boolean; fixable: boolean; showSend: boolean } {
  const handled = parcel?.status === 'failed' ? (parcel.failureHandled ?? null) : null;
  const openFailure = parcel?.status === 'failed' && !handled;
  // journey J08-4: a self-delivered parcel without a tracking number that failed is a failed delivery attempt (the parcel
  // exists, the order is shipped) — only a courier parcel without tracking is a failed send (« rien n'a été créé »)
  const fixable = openFailure && !parcel?.trackingNumber && parcel?.provider !== 'manual';
  return { handled, openFailure, fixable, showSend: !isOrderSendClosed(orderStatus) && (!parcel || fixable) };
}

/**
 * i18n key of a parcel status pill. A self-delivered parcel (`provider=manual`, 04 §1.2) that is `sent` is on its way
 * with the merchant — « ENVOYÉE », not the courier wording « CRÉÉE » (parcel created, waiting for pickup; full-test ORDERS-23).
 */
export const shipmentStatusKey = (s: { status: ShipmentStatus; provider?: string | null }): string => parcelStatusKey(s.status, s.provider); // journey J08v-1: the shared mapping

/**
 * 12 §20 « Send dialog without courier » (full-test DELIVERY-04): a member who manages the couriers (`delivery.manage`)
 * opens « Envoyer au transporteur » even without an active courier — the dialog offers « Configurer un transporteur » there.
 * Every other refusal (and every other member) keeps the greyed item with its reason.
 */
/**
 * DLV-032 (workflow test 20/12) — the send is refused because the shop has no active courier. On the order page the button
 * « Envoyer au transporteur » is then greyed with this reason for every member (it was active for the members who manage the
 * couriers, and the send could only be refused); the way out is the link to the couriers under it.
 */
export const sendNeedsCourier = (actions: readonly ActionDescriptor[]): boolean => actions.some((a) => a.key === 'send_courier' && !a.enabled && a.reasonCode === 'DELIVERY_NO_COURIER');

export function withCourierSetup(actions: readonly ActionDescriptor[], canManage: boolean): ActionDescriptor[] {
  if (!canManage) return [...actions];
  return actions.map((a) => {
    if (a.key !== 'send_courier' || a.reasonCode !== 'DELIVERY_NO_COURIER') return a;
    const { reasonCode: _c, reasonParams: _r, ...rest } = a;
    return { ...rest, enabled: true };
  });
}

/**
 * DLV-031 (workflow test 20/12) — the sentence of the public tracking page. A parcel the shop delivers itself is with no
 * courier: it never reads « enregistré chez le transporteur » / « pas de nouvelle du transporteur ».
 */
export const publicSummaryKey = (status: ShipmentStatus, selfDelivery: boolean): string =>
  selfDelivery && (status === 'sent' || status === 'picked_up') ? 'tracking.public.summary.self.sent' : selfDelivery && status === 'stale' ? 'tracking.public.summary.self.stale' : `tracking.public.summary.${status}`;

/**
 * Workflow test 20/12 (delivery findings) — the courier account being saved already exists (same courier, same instance):
 * the API answers `409 CONFLICT` with `details.provider`. Nobody changed anything meanwhile: the dialog says the account
 * exists instead of « Modifié entre-temps, rechargez. ».
 */
export const isDuplicateCourier = (e: { code?: string | null; details?: unknown } | null | undefined): boolean =>
  !!e && e.code === 'CONFLICT' && typeof e.details === 'object' && e.details !== null && 'provider' in e.details;

/* ---------- public page steps: Créée → Ramassée → En transit → En livraison → Livrée ---------- */
const FLOW = ['sent', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered'] as const;
export type FlowKey = (typeof FLOW)[number] | 'failed' | 'returned' | 'cancelled';
export function parcelSteps(status: ShipmentStatus, o: { selfDelivery?: boolean } = {}): { key: FlowKey; state: 'done' | 'current' | 'upcoming' | 'failed' }[] {
  // journey J08-12 #9: a parcel the merchant delivers himself is never « Ramassée » by a courier
  const flow: readonly (typeof FLOW)[number][] = o.selfDelivery ? FLOW.filter((k) => k !== 'picked_up') : FLOW;
  if (status === 'failed' || status === 'returned' || status === 'cancelled') {
    // the last step of the bar becomes the end of the parcel; the steps before stay done
    return [...flow.slice(0, flow.length - 1).map((key) => ({ key, state: 'done' as const })), { key: status, state: 'failed' as const }];
  }
  const at = status === 'pending' ? -1 : status === 'stale' ? flow.indexOf('in_transit') : status === 'picked_up' && o.selfDelivery ? flow.indexOf('in_transit') : flow.indexOf(status as (typeof FLOW)[number]);
  return flow.map((key, i) => ({ key, state: i < at || (status === 'delivered' && i === at) ? 'done' : i === at ? 'current' : 'upcoming' }));
}
/** Dot / tone of a mapped status (timeline). */
/**
 * DLV-048 — the line under a returned parcel says what happened to the goods: « stock réintégré » only when the units came
 * back (`returnStock = restored`), « marchandise non remise en stock » for a return made without restock, « Retournée » alone
 * when the order held no tracked unit (or the server did not say). A return the courier reports and the shop has not
 * confirmed yet keeps its own sentence.
 */
export const returnedParcelKey = (s: { returnPending?: boolean; returnStock?: 'restored' | 'not_restored' | null }): string =>
  s.returnPending ? 'tracking.panel.returnPending' : s.returnStock === 'restored' ? 'tracking.panel.returned' : s.returnStock === 'not_restored' ? 'tracking.panel.returnedNotRestocked' : 'tracking.panel.returnedPlain';

export function shipmentTone(status: ShipmentStatus | null | undefined): Tone | undefined {
  switch (status) {
    case 'delivered':
      return 'success';
    case 'failed':
    case 'returned':
      return 'danger';
    case 'stale':
    case 'pending':
      return 'warning';
    case 'sent':
    case 'picked_up':
    case 'in_transit':
    case 'out_for_delivery':
      return 'info';
    default:
      return undefined;
  }
}

/* ---------- "Actualiser" (1 / 5 min / shipment, api-contract §1.9) ---------- */
/** Seconds before the next manual sync is allowed (0 = now). */
export function syncWait(syncAvailableAt: string | null | undefined, now = Date.now()): number {
  if (!syncAvailableAt) return 0;
  return Math.max(0, Math.ceil((Date.parse(syncAvailableAt) - now) / 1000));
}
/**
 * UX-056 leftovers (14/11): the « Actualiser » item of a parcel menu at this instant — greyed with the live wait
 * (`TRACKING_SYNC_RATE_LIMITED {retryAfter}`) while the 5-minute wait lasts, offered again once it is over. Only the wait is
 * applied here: any other refusal of the server (permission, parcel not created…) stays as it is.
 */
export function withSyncWait(actions: readonly ActionDescriptor[], wait: number): ActionDescriptor[] {
  return actions.map((a) => {
    if (a.key !== 'sync') return a;
    const limited = a.reasonCode === 'TRACKING_SYNC_RATE_LIMITED';
    if (wait > 0 && (a.enabled || limited)) {
      const { primary: _p, ...rest } = a;
      return { ...rest, enabled: false, reasonCode: 'TRACKING_SYNC_RATE_LIMITED', reasonParams: { retryAfter: wait } };
    }
    if (wait <= 0 && limited) {
      const { reasonCode: _c, reasonParams: _r, ...rest } = a;
      return { ...rest, enabled: true };
    }
    return a;
  });
}
/** End of the wait (epoch ms) from what the server said and what this tab learnt since (a refresh, a 429); null = none. */
export function syncUntil(serverIso: string | null | undefined, local: number | null | undefined): number | null {
  const server = serverIso ? Date.parse(serverIso) : NaN;
  const until = Math.max(Number.isNaN(server) ? 0 : server, local ?? 0);
  return until > 0 ? until : null;
}
/** "4 min" / "45 s" (shared with every disabled reason that carries a wait — lib/time). */
export { waitLabel } from '@/lib/time';

/** Days since an ISO instant (whole days, floor). */
export function daysSince(iso: string | null | undefined, now = Date.now()): number | null {
  if (!iso) return null;
  return Math.max(0, Math.floor((now - Date.parse(iso)) / 86_400_000));
}

/* ---------- couriers: per-provider credential fields (`GET /delivery/couriers/providers`, 05-integrations §2.1) ---------- */
export type CredentialField = { name: string; secret: boolean; url?: boolean };
/** `https://<instance>.ecotrack.dz` (HTTPS URL; the exact instance is validated by the API and the connection test). */
export const isHttpsUrl = (v: string): boolean => {
  try {
    const u = new URL(v.trim());
    return u.protocol === 'https:' && !!u.hostname && u.hostname.includes('.');
  } catch {
    return false;
  }
};
/**
 * Missing / invalid credential fields of the add / edit form. On edit, empty fields keep the stored credentials:
 * only a partially filled set is refused (the API replaces all the fields of a provider at once).
 */
export function credentialErrors(fields: CredentialField[], values: Record<string, string>, editing: boolean): Record<string, 'validation.required' | 'validation.url'> {
  const out: Record<string, 'validation.required' | 'validation.url'> = {};
  const filled = fields.filter((f) => (values[f.name] ?? '').trim() !== '');
  const keep = editing && filled.length === 0;
  for (const f of fields) {
    const v = (values[f.name] ?? '').trim();
    if (!v && !keep) out[f.name] = 'validation.required';
    else if (v && f.url && !isHttpsUrl(v)) out[f.name] = 'validation.url';
  }
  return out;
}

/* ---------- send dialog ---------- */
type Translate = (key: string, params?: Record<string, string | number>) => string;
/**
 * tester log 23/11 UX-074 (« Courier: "Phone_Number1 must be a valid international phone number. [Index: {CollectionIndex}]". Fix it
 * above then resend. » — the courier's English sentence, and no phone field in the dialog): a refusal that names a field is said in the
 * shop's words — which field, where to fix it — and the courier's own sentence is only the detail. `short` = one line for a row or a
 * block; `long` = the dialog banner.
 */
export function courierRefusalText(t: Translate, e: { code?: string | null; message?: string | null; field?: unknown } | null | undefined): { short: string; long: string; block: string } {
  const code = e?.code ?? 'COURIER_VALIDATION';
  const raw = (e?.message ?? '').trim();
  // 03/12 CMD-1044 (« Courier: "HTTP 401". Fix it above then resend. »): a refused account is not a parcel field to fix;
  // the courier's bare status is no sentence, its own sentence says why (Guepex: « Your account is disabled… »)
  if (code === 'COURIER_CREDENTIALS_INVALID') {
    const said = raw && !/^HTTP \d{3}$/.test(raw) ? raw : null;
    const saidLine = said ? t('send.courierSaid', { message: said }) : '';
    return { short: said ?? t('send.keysRefusedShort'), long: [t('send.keysRefused'), saidLine].filter(Boolean).join(' '), block: [t('send.keysRefusedShort'), saidLine].filter(Boolean).join(' ') };
  }
  const fallback = raw || t(`error.${code}`, { message: '' });
  if (code !== 'COURIER_VALIDATION') return { short: fallback, long: fallback, block: fallback };
  const f = courierErrorField(e?.field);
  if (!f) return { short: fallback, long: t('send.courierRefused', { message: fallback }), block: fallback };
  const short = t('send.refusedField', { field: t(`send.field.${f}`) });
  const fix = t(f === 'phone' ? 'send.refusedFixPhone' : 'send.refusedFix');
  // `block`: the order page's delivery block (it has its own « nothing was created at the courier » line)
  return { short, long: [short, fix, raw ? t('send.courierSaid', { message: raw }) : ''].filter(Boolean).join(' '), block: `${short} ${t(f === 'phone' ? 'send.refusedHintPhone' : 'send.refusedHint')}` };
}

/** Row 109: several couriers connected — the one proposed (the default of « Livraison › Transporteurs », else the first) and the choice. */
/**
 * 03/12: keys created on guepex.app are refused by Yalidine's host (and the other way round): a refused Yalidine account
 * names the other host; null for the other couriers.
 */
export const otherHostHint = (c: { provider: string; platform: string | null }, t: Translate): string | null =>
  c.provider === 'yalidine' ? t('couriers.test.otherHost', { name: t(`couriers.platform.${c.platform === 'guepex' ? 'yalidine' : 'guepex'}.name`) }) : null;

/** The courier, then the merchant's account label when it does not say it: « ZR Express · zr-api » (F8 10/12: the label alone was shown). */
/**
 * PV-DJABER-02 D8 (22/12): an EcoTrack account is ONE delivery company of the platform (the host of its address, `baseUrl`) —
 * the shop reads « EcoTrack · Anderson », not just « EcoTrack ». The company is said once: not again when the account label
 * already says it as a word of its own (« Rex » is not said by « Express »), and it stands for a label that is only « EcoTrack ».
 */
export const courierName = (t: Translate, c: { displayName: string; provider?: string; platform?: string | null; baseUrl?: string | null } | null | undefined): string => {
  if (!c) return '';
  const provider = c.platform === 'guepex' ? t('couriers.platform.guepex.name') : c.provider ? t(`couriers.provider.${c.provider}`) : '';
  const company = c.provider === 'ecotrack' ? (ecotrackCompanyOf(c.baseUrl)?.name ?? '') : '';
  const label = company && provider && c.displayName.trim().toLowerCase() === provider.toLowerCase() ? company : c.displayName;
  const saysCompany = !company || new RegExp(`(^|[^\\p{L}\\p{N}])${company.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}\\p{N}]|$)`, 'iu').test(label);
  const saysProvider = !provider || label.toLowerCase().includes(provider.toLowerCase());
  return [saysProvider ? '' : provider, saysCompany ? '' : company, label].filter(Boolean).join(' · ');
};
export const courierHint = (t: Translate, active: readonly { displayName: string; isDefault: boolean; provider?: string; platform?: string | null; baseUrl?: string | null }[]): string => {
  const def = active.find((c) => c.isDefault);
  // QA 09/12 test 31: the proposed courier read as its account label only (« "zr-api" is proposed ») — the courier first
  return t(def ? 'send.couriersHint' : 'send.couriersHintNoDefault', { count: active.length, name: courierName(t, def) });
};

/** Field of the dialog that a `COURIER_VALIDATION { field }` error points at (05-integrations §2.1 CourierError.field). */
export function courierErrorField(field: unknown): 'commune' | 'address' | 'wilaya' | 'phone' | 'weight' | 'cod' | 'stopdesk' | null {
  const f = typeof field === 'string' ? field : '';
  if (f === 'stopdeskId' || f === 'stopdesk') return 'stopdesk';
  if (f === 'communeId' || f === 'communeText' || f === 'commune') return 'commune';
  if (f === 'wilayaId' || f === 'wilaya') return 'wilaya';
  if (f === 'phone' || f === 'address' || f === 'weight' || f === 'cod') return f;
  if (f === 'weightKg') return 'weight';
  if (f === 'codAmount') return 'cod';
  return null;
}
/** "0,8" / "0.8" → 0.8; '' → undefined; anything else → NaN (validation). */
export function parseWeight(v: string): number | undefined {
  const s = v.trim().replace(',', '.');
  if (!s) return undefined;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return Number.NaN;
  return Number(s);
}
/** `3.8` days → "3,8 j" (fr/ar) / "3.8 d" (en). */
export function daysLabel(days: number | null | undefined, unit: string, locale: string): string | null {
  if (days === null || days === undefined) return null;
  const n = Math.round(days * 10) / 10;
  return `${locale === 'en' ? String(n) : String(n).replace('.', ',')} ${unit}`;
}

/* ---------- bulk send results (MECH): OK · queued (courier down, retries) · ignored (already sent) · failed ---------- */
export type BulkRowState = 'ok' | 'queued' | 'ignored' | 'failed';
export const bulkRowState = (r: Pick<BulkSendRow, 'ok' | 'data' | 'error'>): BulkRowState =>
  r.ok ? (r.data?.status === 'pending' ? 'queued' : 'ok') : r.error?.code === 'DELIVERY_ORDER_ALREADY_SENT' ? 'ignored' : r.error?.code === 'COURIER_UNAVAILABLE' ? 'queued' : 'failed';
