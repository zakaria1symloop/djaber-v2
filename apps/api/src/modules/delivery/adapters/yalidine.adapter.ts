// 05-integrations §2.4 — Yalidine live driver [V1 delivery.service.ts]: parcels, batch tracking ≤ 50, label (URL fetched
// and returned as PDF bytes), stop-desks (`centers`), rates (`fees`, first row), cancel before pickup, webhooks
// (`parcel_status_updated`, `X-Yalidine-Secret` equality).
// Checked on 26/10 against two maintained reference clients (dz-delivery, CourierDZ; tester request « intégrer
// Yalidine »): `firstname` + `familyname` both filled; phones in the local form; `price` = what the recipient pays
// (delivery included) with `freeshipping: true` (else Yalidine adds its fee on top); a stop-desk parcel carries the
// desk's own commune / wilaya names with a numeric `stopdesk_id`; `product_list` ≤ 150 characters, price ≤ 150 000 DA;
// `fees/?from_wilaya_id&to_wilaya_id` answers `per_commune` rows (`express_home` / `express_desk`); a DELETE answered
// `deleted: false` is a refusal.
// Checked again on 29/11 against the official API docs (Guepex = the same API on its own host, docs given by the
// developer): `declared_value` ≤ 150 000 and `address` are required, the reason of a failed attempt is only in the parcel's
// history (`histories/?tracking=…&status=…`, read in one call per batch), quotas 5 / s, 50 / min, 1 000 / h, 10 000 / day
// (429 ⇒ unavailable, retried later). The docs have no webhook section: the parser stays, unused until Yalidine offers one.
// 03/12, first real calls (read-only, a shop's Guepex keys): `wilayas` (58 rows), `centers` (center_id, name, address,
// commune_name, wilaya_name), `fees` (top-level `per_commune` with express_home / express_desk) and `parcels` (tracking,
// last_status, date_last_status, label https…) answer as read here; wrong keys ⇒ 401 `{ error: { message: « API ID and/or
// Token are wrong » } }`. Guepex = the same API on api.guepex.app: one adapter per host (`base`).
import { timingSafeEqual } from 'node:crypto';
import { GUEPEX_BASE_URL, normalizePhoneDz } from '@djaber/shared';
import { courierDate, checkStatus, fieldOfMessage, num, str, type CourierTransport } from './http';
import { CourierError, PROVIDER_CAPABILITIES, type AnyCredentials, type CourierAdapter, type CreateShipmentInput, type Stopdesk, type TestResult, type TrackResult, type WebhookEvent } from './courier-adapter';
import { mapCourierStatus, yalidineReason } from './status-maps';

export const YALIDINE_BASE = 'https://api.yalidine.app/v1';
/** Guepex: the same API on its own host (03/12: a shop's Guepex keys are refused by api.yalidine.app « API ID and/or Token are wrong »). */
export const GUEPEX_BASE = `${GUEPEX_BASE_URL}/v1`;
export const YALIDINE_MAX_PRICE = 150_000;
/** The `last_status` values of a failed attempt, whose reason sits in the history. */
const FAILED_STATUSES = ['Tentative échouée', 'Echèc livraison'];
const PRODUCT_LIST_MAX = 150;
type Row = Record<string, unknown>;
const obj = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {});
/** « Amine Benali » ⇒ Amine / Benali; one word ⇒ the same word twice (Yalidine refuses an empty family name). */
export const splitName = (full: string) => {
  const [first = '', ...rest] = full.trim().split(/\s+/);
  return { firstname: first, familyname: rest.join(' ') || first };
};

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Pure webhook parser (shared by the live and the fake driver). `null` = signature invalid. */
export const parseYalidineWebhook = (headers: Record<string, string | string[] | undefined>, rawBody: Buffer, secret: string | null): WebhookEvent[] | null => {
  const given = headers['x-yalidine-secret'];
  const value = Array.isArray(given) ? given[0] : given;
  if (!secret || !value || !safeEqual(String(value), secret)) return null;
  let body: unknown;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return [];
  }
  const events = (body as { events?: unknown[] } | null)?.events;
  if (!Array.isArray(events)) return [];
  return events
    .map((e) => {
      const d = ((e as { data?: unknown })?.data ?? e) as Record<string, unknown>;
      return { trackingNumber: str(d.tracking), rawStatus: str(d.status ?? d.last_status), at: courierDate(d.date_status ?? (e as Record<string, unknown>).occurred_at) };
    })
    .filter((e) => e.trackingNumber && e.rawStatus);
};

export class YalidineAdapter implements CourierAdapter {
  readonly provider = 'yalidine' as const;
  readonly driver = 'live' as const;
  readonly capabilities = PROVIDER_CAPABILITIES.yalidine;
  /** `base` = the API root of the account's host: Yalidine (default) or Guepex */
  constructor(
    private readonly http: CourierTransport,
    private readonly base: string = YALIDINE_BASE,
  ) {}

  private headers(c: AnyCredentials) {
    return { 'X-API-ID': str(c.apiId), 'X-API-TOKEN': str(c.apiToken), Accept: 'application/json' };
  }

  async testCredentials(c: AnyCredentials): Promise<TestResult> {
    const t0 = Date.now();
    try {
      const res = checkStatus(await this.http({ method: 'GET', url: `${this.base}/wilayas/`, headers: this.headers(c) }));
      const data = (res.json as { data?: unknown[] } | null)?.data;
      if (res.status === 200 && Array.isArray(data)) return { ok: true, latencyMs: Date.now() - t0, wilayasServed: data.length };
      return { ok: false, code: 'COURIER_CREDENTIALS_INVALID', message: `HTTP ${res.status}`, latencyMs: Date.now() - t0 };
    } catch (e) {
      if (e instanceof CourierError) return { ok: false, code: e.kind === 'auth' ? 'COURIER_CREDENTIALS_INVALID' : 'COURIER_UNAVAILABLE', message: e.message, latencyMs: Date.now() - t0 };
      throw e;
    }
  }

  async createShipment(c: AnyCredentials, input: CreateShipmentInput) {
    if (input.codAmount > YALIDINE_MAX_PRICE) throw new CourierError('validation', `Montant supérieur à ${YALIDINE_MAX_PRICE} DA (limite Yalidine)`, 'cod');
    // a stop-desk parcel takes the desk's own commune / wilaya names (Yalidine refuses a mismatch)
    let toCommune = input.communeCode && !/^\d+$/.test(input.communeCode) ? input.communeCode : input.communeName;
    let toWilaya = input.wilayaName;
    if (input.isStopdesk) {
      if (!input.stopdeskId) throw new CourierError('validation', 'stopdesk_id requis', 'stopdesk');
      const center = (await this.centers(c, input.wilayaId).catch(() => [] as Row[])).find((r) => str(r.center_id) === String(input.stopdeskId));
      if (center && str(center.commune_name)) toCommune = str(center.commune_name);
      if (center && str(center.wilaya_name)) toWilaya = str(center.wilaya_name);
    }
    const phones = [input.recipient.phone, input.recipient.phone2].filter((p): p is string => !!p?.trim()).map(normalizePhoneDz);
    const body = [
      {
        order_id: input.orderNumber,
        from_wilaya_name: input.sender.wilayaName,
        ...splitName(input.recipient.name),
        contact_phone: phones.join(','),
        // required by Yalidine: a stop-desk order may come without a street
        address: input.address.trim() || toCommune,
        to_commune_name: toCommune,
        to_wilaya_name: toWilaya,
        product_list: input.productSummary.slice(0, PRODUCT_LIST_MAX),
        price: input.codAmount,
        do_insurance: false,
        declared_value: Math.min(YALIDINE_MAX_PRICE, Math.max(0, input.declaredValue ?? input.codAmount)),
        length: 0,
        width: 0,
        height: 0,
        weight: Math.max(1, Math.ceil((input.weightGrams ?? 500) / 1000)),
        // `price` already includes the delivery fee: Yalidine must not add it on top
        freeshipping: true,
        is_stopdesk: input.isStopdesk,
        ...(input.isStopdesk ? { stopdesk_id: /^\d+$/.test(String(input.stopdeskId)) ? Number(input.stopdeskId) : input.stopdeskId } : {}),
        has_exchange: false,
      },
    ];
    // 03/12: Guepex answers 401 « Your account is disabled and cannot create new parcels » to good keys of a disabled account
    const res = checkStatus(await this.http({ method: 'POST', url: `${this.base}/parcels/`, headers: this.headers(c), body }), { said: true });
    const j = (res.json ?? {}) as Record<string, unknown>;
    const holder = (j.data && typeof j.data === 'object' ? j.data : j) as Record<string, Record<string, unknown>>;
    const row = holder[input.orderNumber] ?? Object.values(holder)[0];
    if (!row) throw new CourierError('unavailable', 'empty answer');
    if (!(row.success === true || row.success === 'true')) {
      const message = str(row.message) || 'refused';
      throw new CourierError('validation', message, fieldOfMessage(message));
    }
    return { trackingNumber: str(row.tracking), externalId: str(row.import_id) || null, labelUrl: str(row.label) || null, rawStatus: 'En préparation', raw: row };
  }

  private toTrack(row: Record<string, unknown>): TrackResult {
    const rawStatus = str(row.last_status);
    const m = mapCourierStatus('yalidine', rawStatus);
    return { trackingNumber: str(row.tracking), rawStatus, mapped: m?.mapped ?? null, failureReason: m?.failureReason ?? null, at: courierDate(row.date_last_status), location: str(row.current_center_name ?? row.to_commune_name) || null, description: m?.failureReason === 'other' ? rawStatus : null, raw: row };
  }

  async track(c: AnyCredentials, trackingNumber: string): Promise<TrackResult> {
    const res = checkStatus(await this.http({ method: 'GET', url: `${this.base}/parcels/${encodeURIComponent(trackingNumber)}`, headers: this.headers(c) }), { notFound: true });
    const row = ((res.json as { data?: Record<string, unknown>[] } | null)?.data ?? [])[0];
    if (!row) throw new CourierError('not_found', 'unknown tracking');
    return (await this.withReasons(c, [this.toTrack(row)]))[0]!;
  }

  async trackMany(c: AnyCredentials, trackingNumbers: string[]): Promise<TrackResult[]> {
    const res = checkStatus(await this.http({ method: 'GET', url: `${this.base}/parcels/?tracking=${trackingNumbers.map(encodeURIComponent).join(',')}`, headers: this.headers(c) }));
    return this.withReasons(c, ((res.json as { data?: Record<string, unknown>[] } | null)?.data ?? []).filter((r) => str(r.tracking) && str(r.last_status)).map((r) => this.toTrack(r)));
  }

  /**
   * A failed attempt gets the reason of its history (« Client ne répond pas » ⇒ unreachable, « Commune erronée » ⇒ address,
   * « Annulé par le client » ⇒ refused…), written as its description: one `histories` call for all the failed parcels of
   * the batch, newest first. Any failure there leaves the statuses as they are.
   */
  private async withReasons(c: AnyCredentials, list: TrackResult[]): Promise<TrackResult[]> {
    const failed = list.filter((t) => t.mapped === 'failed').map((t) => t.trackingNumber);
    if (!failed.length) return list;
    const why = new Map<string, string>();
    try {
      const url = `${this.base}/histories/?tracking=${failed.map(encodeURIComponent).join(',')}&status=${FAILED_STATUSES.map(encodeURIComponent).join(',')}&fields=tracking,status,reason,date_status&page_size=1000`;
      const res = checkStatus(await this.http({ method: 'GET', url, headers: this.headers(c) }));
      for (const r of (res.json as { data?: Row[] } | null)?.data ?? []) {
        const t = str(obj(r).tracking);
        const reason = str(obj(r).reason).trim();
        if (t && reason && !why.has(t)) why.set(t, reason);
      }
    } catch {
      return list;
    }
    return list.map((t) => {
      const reason = why.get(t.trackingNumber);
      return reason ? { ...t, failureReason: yalidineReason(reason) ?? t.failureReason, description: reason } : t;
    });
  }

  async getLabel(c: AnyCredentials, trackingNumber: string, labelUrl?: string | null) {
    let url = labelUrl ?? null;
    if (!url) {
      const res = checkStatus(await this.http({ method: 'GET', url: `${this.base}/parcels/${encodeURIComponent(trackingNumber)}`, headers: this.headers(c) }), { notFound: true });
      url = str(((res.json as { data?: Record<string, unknown>[] } | null)?.data ?? [])[0]?.label) || null;
    }
    if (!url || !/^https:\/\//.test(url)) throw new CourierError('label_unavailable', 'no label');
    const pdf = checkStatus(await this.http({ method: 'GET', url, headers: { Accept: 'application/pdf' } }));
    if (pdf.status !== 200 || pdf.bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new CourierError('label_unavailable', `HTTP ${pdf.status}`);
    return { pdf: pdf.bytes };
  }

  private async centers(c: AnyCredentials, wilayaId: number): Promise<Row[]> {
    const res = checkStatus(await this.http({ method: 'GET', url: `${this.base}/centers/?wilaya_id=${wilayaId}`, headers: this.headers(c) }));
    return ((res.json as { data?: Row[] } | null)?.data ?? []).filter((r) => r && typeof r === 'object');
  }

  async listStopdesks(c: AnyCredentials, wilayaId: number): Promise<Stopdesk[]> {
    return (await this.centers(c, wilayaId)).map((r) => ({ id: str(r.center_id), name: str(r.name), wilayaId, communeName: str(r.commune_name), address: str(r.address) || null }));
  }

  /**
   * `fees/?from_wilaya_id&to_wilaya_id`: per-commune prices (`per_commune` → `express_home` / `express_desk`); the wilaya
   * rate is the lowest commune price (the courier's « à partir de »). An older answer (`data[0].home_fee`) is read too.
   */
  async getRates(c: AnyCredentials, fromWilayaId: number, toWilayaId: number) {
    const res = checkStatus(await this.http({ method: 'GET', url: `${this.base}/fees/?from_wilaya_id=${fromWilayaId}&to_wilaya_id=${toWilayaId}`, headers: this.headers(c) }));
    const j = obj(res.json);
    const perCommune = Object.values(obj(j.per_commune ?? obj(j.data).per_commune)).map(obj);
    const low = (k: string, alt?: string) => {
      const v = perCommune.map((r) => num(r[k] ?? (alt ? r[alt] : undefined))).filter((n): n is number => n !== null && n > 0);
      return v.length ? Math.min(...v) : null;
    };
    if (perCommune.length) return { home: low('express_home'), stopdesk: low('express_desk', 'express_stopdesk') };
    const row = obj((Array.isArray(j.data) ? j.data : [])[0]);
    return Object.keys(row).length ? { home: num(row.home_fee), stopdesk: num(row.desk_fee) } : null;
  }

  async cancel(c: AnyCredentials, trackingNumber: string) {
    const res = checkStatus(await this.http({ method: 'DELETE', url: `${this.base}/parcels/${encodeURIComponent(trackingNumber)}`, headers: this.headers(c) }));
    const list = Array.isArray(res.json) ? res.json : ((obj(res.json).data as unknown[] | undefined) ?? []);
    const row = obj(list.find((r) => str(obj(r).tracking) === trackingNumber) ?? list[0]);
    // only a parcel still « En préparation » can be deleted
    if (res.status >= 400 || row.deleted === false || row.deleted === 'false') throw new CourierError('cancel_not_allowed', str(row.message) || `HTTP ${res.status}`);
    return { ok: true, rawStatus: 'Supprimé' };
  }

  parseWebhook(headers: Record<string, string | string[] | undefined>, rawBody: Buffer, secret: string | null) {
    return parseYalidineWebhook(headers, rawBody, secret);
  }
}
