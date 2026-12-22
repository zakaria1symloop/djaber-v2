// 05-integrations §2.3b — EcoTrack › NOEST live driver (owner 22/12: « NOEST est sous EcoTrack »). NOEST Express runs on
// EcoTrack's platform but not on EcoTrack's API: app.noest-dz.com answers 404 on `/api/v1` (DHD, Conexlog, MSM Go answer
// 401 there) and 401 on its own `/api/public`. An EcoTrack account whose `baseUrl` is `NOEST_BASE_URL` uses this driver
// (the provider stays `ecotrack`; NOEST's event keys are in the `ecotrack` status table). Built from two maintained reference clients of « NOEST Public API v2.3 » (partner PDF in the merchant
// dashboard): dz-delivery (MIT, checked live 30/10 on reads and error bodies) and relaidz. To re-check against the PDF.
// - base `https://app.noest-dz.com/api/public`; `Authorization: Bearer <API token>` (account field `token`); the partner GUID goes as `user_guid`
//   in every POST body (the token is also sent there, as the legacy integrations did); GET endpoints need the token only;
// - `create/order` JSON body: client, phone, phone_2, adresse, wilaya_id (1–58), commune (NOEST spelling, from
//   `get/communes/{wilaya}`), montant (what the recipient pays, delivery included), produit, remarque, reference (≥ 5
//   chars, duplicates refused), type_id 1 (delivery), stop_desk 0/1 + station_code (« 16A », a desk of that wilaya),
//   poids (kg) → `{ success, tracking, reference, … }`;
// - an order is a draft (`upload`) until `valid/order { tracking }` hands it to NOEST: done right after the creation (a
//   failed validation never fails the send — the parcel exists; `raw.validated=false`, validate it on NOEST's dashboard);
//   `delete/order` only works before that validation;
// - tracking `get/trackings/info { trackings: [...] }` (≤ 50 per call): keyed by tracking, `activity[]` rows
//   `{ date, event_key, event }`; unknown trackings ⇒ 404 « Trackings non trouvés »;
// - errors: 401 `{"error":"Unauthenticated."}` (token), 404 « Partenaire introuvable » (GUID), 422
//   `{ success:false, errors: { <code>: "<message>" } }` (business, e.g. `account_suspended`, `duplicate_order`,
//   `inactive_commune`) or `{ message, errors: { field: [..] } }` (fields), 200 `{ success:false, message }`;
// - fees `GET fees` → `tarifs.delivery[wilaya] = { tarif, tarif_stopdesk }`; desks `GET desks` (all, keyed by code);
//   label `GET get/order/label?tracking=` (PDF, or JSON `{ url }`).
import { NOEST_BASE_URL, normalizePhoneDz } from '@djaber/shared';
import { checkStatus, courierDate, fieldOfMessage, num, str, type CourierTransport, type HttpResponse } from './http';
import { CourierError, NOEST_CAPABILITIES, type AnyCredentials, type CourierAdapter, type CourierField, type CreateShipmentInput, type Stopdesk, type TestResult, type TrackResult } from './courier-adapter';
import { mapCourierStatus, normalizeRaw } from './status-maps';

export const NOEST_BASE = `${NOEST_BASE_URL}/api/public`;
/** A NOEST station code (« 16A »): NOEST's desk ids; an EcoTrack instance's desk id is a postal code (« 16027 »). */
export const isNoestStation = (id: string | null | undefined) => /^\d{1,2}[a-z]$/i.test((id ?? '').trim());
/** Request fields and business codes → the dialog field the merchant has to fix. */
const FIELD: Record<string, CourierField> = {
  client: 'other',
  phone: 'phone',
  phone_2: 'phone',
  adresse: 'address',
  wilaya_id: 'wilaya',
  commune: 'commune',
  inactive_commune: 'commune',
  zip_code: 'commune',
  montant: 'cod',
  max_amount_exceeded: 'cod',
  stop_desk: 'stopdesk',
  station_code: 'stopdesk',
  stopdesk_disabled: 'stopdesk',
  poids: 'weight',
  produit: 'other',
  reference: 'other',
  duplicate_order: 'other',
};
/** Events that only annotate the parcel (edited info, price, extra fee): the status stays the previous one. */
const REMARK_EVENTS = new Set(['edited_informations', 'edit_price', 'edit_wilaya', 'extra_fee']);
const DESKS_TTL_MS = 10 * 60_000;
const COMMUNES_TTL_MS = 24 * 3_600_000;
/** placeholder tracking of the connection test (a GUID check: a bad GUID ⇒ 404 « Partenaire introuvable ») */
const PROBE_TRACKING = 'DJABER-TEST-0';

type Row = Record<string, unknown>;
const obj = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {});
/** Values of a list or of a keyed object (`{ "16A": {...} }`, `{ "0": {...} }`). */
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v as Row) : []).filter((x): x is Row => !!x && typeof x === 'object');
const localPhone = (raw: string | null | undefined) => (raw ? normalizePhoneDz(raw) : '');
const token = (c: AnyCredentials) => str(c.token).trim().replace(/^Bearer\s+/i, '');
const guid = (c: AnyCredentials) => str(c.userGuid).trim();
/** Name compared without accents, case, spaces or punctuation. */
const flat = (s: string) => normalizeRaw(s).replace(/ /g, '');
/** Consonant skeleton (« Bab Ezzouar » / « Bab Azzouar »): the last, spelling-tolerant match. */
const skeleton = (s: string) => flat(s).replace(/[aeiouy]/g, '');
/** NOEST wants a reference of at least 5 characters. */
const referenceOf = (orderNumber: string) => (orderNumber.length >= 5 ? orderNumber : `DJB-${orderNumber}`);
const positive = (v: unknown) => {
  const n = num(v);
  return n !== null && n > 0 ? n : null;
};

export class NoestAdapter implements CourierAdapter {
  readonly provider = 'ecotrack' as const;
  readonly driver = 'live' as const;
  readonly capabilities = NOEST_CAPABILITIES;
  private readonly communes = new Map<string, { at: number; value: Promise<{ name: string; code: string }[]> }>();
  private readonly desks = new Map<string, { at: number; value: Promise<Stopdesk[]> }>();
  constructor(private readonly http: CourierTransport) {}

  private headers(c: AnyCredentials) {
    return { Authorization: `Bearer ${token(c)}`, Accept: 'application/json' };
  }
  private get(c: AnyCredentials, path: string, query?: Record<string, string>) {
    const q = query ? new URLSearchParams(query).toString() : '';
    return this.http({ method: 'GET', url: `${NOEST_BASE}/${path}${q ? `?${q}` : ''}`, headers: this.headers(c) });
  }
  private post(c: AnyCredentials, path: string, body: Record<string, unknown>) {
    return this.http({ method: 'POST', url: `${NOEST_BASE}/${path}`, headers: this.headers(c), body: { api_token: token(c), user_guid: guid(c), ...body } });
  }

  /** 404 « Partenaire introuvable » (wrong GUID) and a suspended account ⇒ `auth`; the other statuses go on. */
  private checked(res: HttpResponse, opts: { notFound?: boolean } = {}) {
    const j = obj(res.json);
    if (res.status === 404 && /partenaire/i.test(str(j.message))) throw new CourierError('auth', 'NOEST : GUID du partenaire introuvable');
    if (obj(j.errors).account_suspended !== undefined) throw new CourierError('auth', str(obj(j.errors).account_suspended) || 'Compte NOEST suspendu');
    return checkStatus(res, { ...opts, said: true });
  }

  /** 422 `errors{code|field}`, 4xx or 200 `{ success:false }` ⇒ NOEST's refusal (its message + the dialog field), else null. */
  private refusal(res: HttpResponse): { message: string; field: CourierField | null } | null {
    const j = obj(res.json);
    const [key, said] = Object.entries(obj(j.errors))[0] ?? ['', null];
    if (key) {
      const message = (Array.isArray(said) ? str(said[0]) : str(said)) || str(j.message) || `HTTP ${res.status}`;
      return { message, field: FIELD[key] ?? fieldOfMessage(message) };
    }
    if (res.status >= 400 || j.success === false) {
      const message = str(j.message) || str(j.error) || `HTTP ${res.status}`;
      return { message, field: fieldOfMessage(message) };
    }
    return null;
  }

  async testCredentials(c: AnyCredentials): Promise<TestResult> {
    const t0 = Date.now();
    try {
      if (!token(c) || !guid(c)) return { ok: false, code: 'COURIER_CREDENTIALS_INVALID', message: 'API token et GUID requis', latencyMs: 0 };
      // the token: a GET; the GUID: a POST (a wrong GUID answers 404 « Partenaire introuvable », an unknown tracking does not)
      const w = this.checked(await this.get(c, 'get/wilayas'));
      const served = rows(w.json).filter((r) => r.is_active === undefined || Number(r.is_active) === 1 || r.is_active === true).length;
      if (w.status !== 200) return { ok: false, code: 'COURIER_CREDENTIALS_INVALID', message: `HTTP ${w.status}`, latencyMs: Date.now() - t0 };
      this.checked(await this.post(c, 'get/trackings/info', { trackings: [PROBE_TRACKING] }));
      return { ok: true, latencyMs: Date.now() - t0, wilayasServed: served || null };
    } catch (e) {
      if (e instanceof CourierError) return { ok: false, code: e.kind === 'auth' ? 'COURIER_CREDENTIALS_INVALID' : 'COURIER_UNAVAILABLE', message: e.message, latencyMs: Date.now() - t0 };
      throw e;
    }
  }

  /** NOEST's communes of a wilaya (its spelling), kept 24 h per account + wilaya; GET needs the token only. */
  private communesOf(c: AnyCredentials, wilayaId: number) {
    const key = `${guid(c)}:${wilayaId}`;
    const hit = this.communes.get(key);
    if (hit && Date.now() - hit.at < COMMUNES_TTL_MS) return hit.value;
    const value = (async () => {
      const res = this.checked(await this.get(c, `get/communes/${wilayaId}`));
      if (res.status >= 400) throw new CourierError('unavailable', `communes: HTTP ${res.status}`);
      return rows(obj(res.json).data ?? res.json)
        .filter((r) => str(r.nom).trim() && (r.is_active === undefined || Number(r.is_active) === 1 || r.is_active === true))
        .map((r) => ({ name: str(r.nom).trim(), code: str(r.code_postal).trim() }));
    })();
    this.communes.set(key, { at: Date.now(), value });
    value.catch(() => this.communes.delete(key));
    return value;
  }

  /** Every NOEST desk (one call for the 58 wilayas of a sync), kept 10 min per account; the id is the station code. */
  private allDesks(c: AnyCredentials) {
    const key = guid(c) || token(c).slice(-8);
    const hit = this.desks.get(key);
    if (hit && Date.now() - hit.at < DESKS_TTL_MS) return hit.value;
    const value = (async () => {
      const res = this.checked(await this.get(c, 'desks'));
      if (res.status >= 400) throw new CourierError('unavailable', `desks: HTTP ${res.status}`);
      const j = obj(res.json);
      return rows(j.data ?? j.desks ?? res.json).flatMap((r): Stopdesk[] => {
        const code = str(r.code).trim();
        const wilayaId = Number.parseInt(code, 10);
        if (!code || !Number.isInteger(wilayaId) || wilayaId < 1) return [];
        const commune = str(r.commune).trim();
        return [{ id: code, name: str(r.name).trim() || `Bureau ${commune || code}`, wilayaId, communeName: commune, address: str(r.address).trim() || null }];
      });
    })();
    this.desks.set(key, { at: Date.now(), value });
    value.catch(() => this.desks.delete(key));
    return value;
  }

  async listStopdesks(c: AnyCredentials, wilayaId: number): Promise<Stopdesk[]> {
    return (await this.allDesks(c)).filter((d) => d.wilayaId === wilayaId);
  }

  async createShipment(c: AnyCredentials, input: CreateShipmentInput) {
    // the commune in NOEST's spelling (the list is a hint: when it cannot be read, our own name is sent and NOEST says no)
    const list = await this.communesOf(c, input.wilayaId).catch(() => [] as { name: string; code: string }[]);
    const names = [input.communeCode ?? '', input.communeName].filter(Boolean);
    const wanted = new Set(names.map(flat));
    const skeletons = new Set(names.map(skeleton).filter((s) => s.length >= 3));
    const bySkeleton = list.filter((x) => skeletons.has(skeleton(x.name)));
    const commune = list.find((x) => wanted.has(flat(x.name))) ?? (bySkeleton.length === 1 ? bySkeleton[0] : undefined);
    const communeName = commune?.name ?? input.communeName;
    let station = input.isStopdesk ? str(input.stopdeskId).trim() : '';
    if (input.isStopdesk && !isNoestStation(station)) {
      // no NOEST station picked: the desk of the commune, else the only desk of the wilaya
      const desks = await this.listStopdesks(c, input.wilayaId).catch(() => [] as Stopdesk[]);
      const here = desks.filter((d) => flat(d.communeName) === flat(communeName));
      station = (here.length === 1 ? here[0] : desks.length === 1 ? desks[0] : undefined)?.id ?? '';
      if (!station) throw new CourierError('validation', desks.length ? 'Choisissez le bureau NOEST de cette wilaya' : 'Pas de bureau NOEST dans cette wilaya', 'stopdesk');
    }
    const body = {
      reference: referenceOf(input.orderNumber),
      client: input.recipient.name.slice(0, 255),
      phone: localPhone(input.recipient.phone),
      ...(input.recipient.phone2 ? { phone_2: localPhone(input.recipient.phone2) } : {}),
      adresse: (input.address || communeName).slice(0, 255),
      wilaya_id: input.wilayaId,
      commune: communeName,
      montant: Math.round(input.codAmount),
      produit: input.productSummary.slice(0, 255),
      remarque: (input.note ?? '').slice(0, 255),
      type_id: 1,
      stop_desk: input.isStopdesk ? 1 : 0,
      ...(input.isStopdesk ? { station_code: station } : {}),
      ...(input.weightGrams ? { poids: Math.max(1, Math.ceil(input.weightGrams / 1000)) } : {}),
    };
    const res = this.checked(await this.post(c, 'create/order', body));
    const refused = this.refusal(res);
    if (refused) throw new CourierError('validation', refused.message, refused.field);
    const j = obj(res.json);
    const tracking = str(j.tracking ?? obj(j.data).tracking).trim();
    if (!tracking) throw new CourierError('unavailable', str(j.message) || `HTTP ${res.status}: no tracking`);
    // hand the draft to NOEST (« valider »); the parcel exists whatever happens here — never a retry of the create
    let validated = false;
    try {
      const v = this.checked(await this.post(c, 'valid/order', { tracking }));
      validated = v.status < 400 && !this.refusal(v);
    } catch {
      validated = false;
    }
    const raw = { tracking, reference: str(j.reference) || null, regionalHub: str(j.regional_hub_name) || null, validated };
    return { trackingNumber: tracking, externalId: tracking, labelUrl: null, rawStatus: validated ? 'customer_validation' : 'upload', raw };
  }

  /** The newest event of one parcel (`activity[]`, remark events skipped); no event = the draft state. */
  private toTrack(tracking: string, info: Row): TrackResult {
    const events = rows(info.activity)
      .map((a, i) => ({ a, i, key: str(a.event_key).trim() || str(a.status).trim() || str(a.event).trim(), at: courierDate(a.date ?? a.created_at) }))
      .filter((e) => e.key && !REMARK_EVENTS.has(e.key))
      .sort((x, y) => (x.at ?? '').localeCompare(y.at ?? '') || x.i - y.i);
    const last = events[events.length - 1];
    const rawStatus = last?.key || str(obj(info.OrderInfo).status).trim() || 'upload';
    const m = mapCourierStatus('ecotrack', rawStatus);
    const label = str(last?.a.event).trim();
    const said = str(last?.a.causes ?? last?.a.remarque ?? last?.a.reason ?? last?.a.comment).trim();
    return {
      trackingNumber: tracking,
      rawStatus,
      mapped: m?.mapped ?? null,
      failureReason: m?.failureReason ?? null,
      at: last?.at ?? null,
      location: str(last?.a.station ?? last?.a.hub ?? last?.a.wilaya).trim() || null,
      description: [label && label !== rawStatus ? label : '', said].filter(Boolean).join(' — ').slice(0, 300) || null,
      raw: { tracking, event: last ? { key: last.key, event: label || null, date: str(last.a.date) || null } : null, deliveryAttempts: info.deliveryAttempts ?? null },
    };
  }

  async trackMany(c: AnyCredentials, trackingNumbers: string[]): Promise<TrackResult[]> {
    if (!trackingNumbers.length) return [];
    const res = this.checked(await this.post(c, 'get/trackings/info', { trackings: trackingNumbers }));
    if (res.status === 404) return []; // « Trackings non trouvés »: none of them is known
    if (res.status >= 400) throw new CourierError('unavailable', `trackings: HTTP ${res.status}`);
    const j = obj(res.json);
    const root = j.data && typeof j.data === 'object' && !trackingNumbers.includes('data') ? obj(j.data) : j;
    return trackingNumbers.flatMap((t) => (root[t] && typeof root[t] === 'object' ? [this.toTrack(t, root[t] as Row)] : []));
  }

  async track(c: AnyCredentials, trackingNumber: string): Promise<TrackResult> {
    const [r] = await this.trackMany(c, [trackingNumber]);
    if (!r) throw new CourierError('not_found', 'unknown tracking');
    return r;
  }

  async getAllRates(c: AnyCredentials) {
    const res = this.checked(await this.get(c, 'fees'));
    if (res.status >= 400) throw new CourierError('unavailable', `fees: HTTP ${res.status}`);
    const delivery = obj(obj(res.json).tarifs).delivery ?? obj(obj(obj(res.json).data).tarifs).delivery;
    // keyed by wilaya (`{ "16": { tarif, tarif_stopdesk } }`) or a list of `{ wilaya_id, tarif, tarif_stopdesk }`
    const entries: [string, Row][] = Array.isArray(delivery) ? rows(delivery).map((r) => [str(r.wilaya_id ?? r.wilaya), r]) : Object.entries(obj(delivery)).map(([k, v]) => [str(obj(v).wilaya_id) || k, obj(v)]);
    return entries.flatMap(([k, r]) => {
      const wilayaId = Number(k);
      return Number.isInteger(wilayaId) && wilayaId >= 1 ? [{ wilayaId, home: positive(r.tarif), stopdesk: positive(r.tarif_stopdesk) }] : [];
    });
  }

  async getRates(c: AnyCredentials, _fromWilayaId: number, toWilayaId: number) {
    const row = (await this.getAllRates(c)).find((r) => r.wilayaId === toWilayaId);
    return row ? { home: row.home, stopdesk: row.stopdesk } : null;
  }

  async getLabel(c: AnyCredentials, trackingNumber: string) {
    const res = this.checked(await this.http({ method: 'GET', url: `${NOEST_BASE}/get/order/label?${new URLSearchParams({ user_guid: guid(c), tracking: trackingNumber }).toString()}`, headers: { ...this.headers(c), Accept: 'application/pdf, application/json' } }), { notFound: true });
    if (res.status === 200 && res.bytes.subarray(0, 5).toString('latin1') === '%PDF-') return { pdf: res.bytes };
    const url = str(obj(res.json).url ?? obj(obj(res.json).data).url).trim();
    if (res.status === 200 && /^https:\/\//i.test(url)) return { url };
    throw new CourierError('label_unavailable', `HTTP ${res.status}`);
  }

  /** Only a draft can be deleted: once validated, NOEST refuses (cancel from NOEST's dashboard / ask a return). */
  async cancel(c: AnyCredentials, trackingNumber: string) {
    const res = this.checked(await this.post(c, 'delete/order', { tracking: trackingNumber }));
    const refused = this.refusal(res);
    if (refused) throw new CourierError('cancel_not_allowed', refused.message);
    return { ok: true, rawStatus: 'annule' };
  }

  portalUrl() {
    return null;
  }
}
