// Owner decision 22/12/2026 — `SlickPayGateway`: Slick-Pay « users » API v2 (developers.slick-pay.com), CIB / Edahabia
// through SATIM. Auth: `Authorization: Bearer <public key>` on every call.
//   createCheckout: POST {base}/users/invoices { amount, url, items, firstname, lastname, phone, email, address | contact,
//                   account?, webhook_url, webhook_signature, webhook_meta_data } → { success, id, url } (url = SATIM page)
//   verify:         GET  {base}/users/invoices/{id} → { success, completed, data: { completed, payment_status, amount, … } }
//                   paid ⇔ completed = 1 (or payment_status = 'paid'); anything else is still open — Slick-Pay invoices
//                   never expire on their side, so `expire` checks once more and deletes the unpaid invoice.
//   expire:         verify, then DELETE {base}/users/invoices/{id} (a paid invoice is never deleted: it is applied).
//   parseWebhook:   Slick-Pay calls `webhook_url` (POST, JSON or form) with { success, id, amount, meta_data } — the
//                   `webhook_meta_data` we sent — and documents no signature header. We send in the meta data our ref and
//                   `x_hash` = hex HMAC-SHA256(webhook secret, ref) (also as `webhook_signature`) and refuse a call
//                   without the matching hash (401). Even then the body is never trusted: the event is `recheck` — the
//                   job reads the invoice from Slick-Pay (`verify`) before anything moves.
// Base URLs: sandbox https://devapi.slick-pay.com/api/v2 (SLICKPAY_MODE=test), live https://prodapi.slick-pay.com/api/v2.
import { Logger } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { PayResponse, PayTransport } from './chargily.gateway';
import { PaymentProviderError, type CheckoutCreated, type CheckoutInput, type CheckoutPayer, type CheckoutVerified, type PaymentGateway, type WebhookEvent } from './payment-gateway';

export const SLICKPAY_SANDBOX_BASE = 'https://devapi.slick-pay.com/api/v2';
export const SLICKPAY_LIVE_BASE = 'https://prodapi.slick-pay.com/api/v2';

export type SlickPayOptions = {
  apiBase: string;
  publicKey: string;
  webhookUrl: string;
  /** HMAC key of the `x_hash` we put in each invoice's webhook meta data (never sent alone). */
  webhookSecret: string;
  /** UUID of the bank account that receives the money (empty ⇒ the account's default one). */
  accountUuid?: string;
  /** UUID of a Slick-Pay contact billed when the payer's name / phone / e-mail are not all known (empty ⇒ fallbacks). */
  contactUuid?: string;
  /** E-mail written on the invoice when the payer has none (the platform's address). */
  fallbackEmail: string;
};

const str = (v: unknown) => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));
const obj = (v: unknown): Record<string, unknown> => {
  if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  if (typeof v === 'string' && v.trim().startsWith('{')) {
    try {
      return obj(JSON.parse(v));
    } catch {
      return {};
    }
  }
  return {};
};
const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(str(v).replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n) : NaN;
};

export const slickPayHash = (secret: string, ref: string) => createHmac('sha256', secret).update(`slickpay:${ref}`).digest('hex');

/** 0XXXXXXXXX for an Algerian number written +213…, 00213… or with spaces / dots / dashes; '' when unusable. */
export const slickPayPhone = (raw: string | null | undefined) => {
  let d = str(raw).replace(/[^\d+]/g, '');
  if (d.startsWith('+213')) d = '0' + d.slice(4);
  else if (d.startsWith('00213')) d = '0' + d.slice(5);
  else if (d.startsWith('213') && d.length === 12) d = '0' + d.slice(3);
  return /^0\d{8,9}$/.test(d) ? d : '';
};

/**
 * Parses a webhook body: JSON, or a form (`a=1&meta_data[ref]=…`, one level of brackets). Returns {} when unreadable.
 */
export const parseSlickPayBody = (rawBody: Buffer): Record<string, unknown> => {
  const text = rawBody.toString('utf8').trim();
  if (!text) return {};
  if (text.startsWith('{')) return obj(text);
  const out: Record<string, unknown> = {};
  for (const [k, v] of new URLSearchParams(text)) {
    const m = /^([^[\]]+)\[([^[\]]*)\]$/.exec(k);
    if (m) {
      const parent = (out[m[1]!] = obj(out[m[1]!]));
      parent[m[2]!] = v;
    } else out[k] = v;
  }
  return out;
};

export class SlickPayGateway implements PaymentGateway {
  readonly provider = 'slickpay' as const;
  readonly label = 'Slick-Pay';
  readonly amountIncludesFees = true;
  private readonly log = new Logger('SlickPayGateway');

  constructor(
    readonly driver: 'slickpay',
    private readonly transport: PayTransport,
    private readonly o: SlickPayOptions,
  ) {}

  private headers() {
    return { Authorization: `Bearer ${this.o.publicKey}` };
  }

  private check(res: PayResponse, what: string) {
    if (res.status === 429 || res.status >= 500) throw new PaymentProviderError('unavailable', `${what}: HTTP ${res.status}`);
    if (res.status >= 400) {
      // the field names Slick-Pay refused (422 `errors`), never their values
      const errors = Object.keys(obj(obj(res.json).errors));
      throw new PaymentProviderError('rejected', `${what}: HTTP ${res.status}${errors.length ? ` (${errors.join(', ')})` : ''}`);
    }
    return obj(res.json);
  }

  /** Contact fields of the invoice: the payer's own when complete, else the configured contact, else fallbacks. */
  private contact(p: CheckoutPayer | undefined): Record<string, unknown> {
    const firstname = str(p?.firstName).trim();
    const lastname = str(p?.lastName).trim();
    const phone = slickPayPhone(p?.phone);
    const email = str(p?.email).trim();
    const address = str(p?.address).replace(/\s+/g, ' ').trim();
    if ((!firstname || !phone || !email) && this.o.contactUuid) return { contact: this.o.contactUuid };
    return {
      firstname: (firstname || 'Client').slice(0, 60),
      lastname: (lastname || firstname || 'Client').slice(0, 60),
      ...(phone ? { phone } : {}),
      email: email || this.o.fallbackEmail,
      address: (address || 'Algérie').slice(0, 190),
    };
  }

  async createCheckout(input: CheckoutInput): Promise<CheckoutCreated> {
    const hash = slickPayHash(this.o.webhookSecret, input.orderRef);
    const res = await this.transport({
      method: 'POST',
      url: `${this.o.apiBase}/users/invoices`,
      headers: this.headers(),
      body: {
        amount: input.amount,
        url: input.returnUrl,
        ...(this.o.accountUuid ? { account: this.o.accountUuid } : {}),
        ...this.contact(input.payer),
        items: [{ name: input.description.slice(0, 190), price: input.amount, quantity: 1 }],
        note: input.description.slice(0, 190),
        webhook_url: this.o.webhookUrl,
        webhook_signature: hash,
        webhook_meta_data: { ...input.metadata, ref: input.orderRef, x_hash: hash },
      },
    });
    const j = this.check(res, 'createCheckout');
    const d = obj(j.data);
    const id = str(j.id ?? d.id);
    const url = str(j.url ?? d.url);
    if (!id || !url || num(j.success ?? 1) === 0) throw new PaymentProviderError('rejected', 'createCheckout: malformed answer');
    return { checkoutId: id, url, expiresAt: new Date(Date.now() + input.expiresInMin * 60_000) };
  }

  async verify(checkoutId: string): Promise<CheckoutVerified> {
    const res = await this.transport({ method: 'GET', url: `${this.o.apiBase}/users/invoices/${encodeURIComponent(checkoutId)}`, headers: this.headers() });
    // an invoice Slick-Pay no longer knows (deleted when its window closed) can never be paid
    if (res.status === 404) return { status: 'expired', amount: 0, providerRef: checkoutId, method: null, raw: res.json };
    const j = this.check(res, 'verify');
    const inv = obj(j.data);
    const completed = num(inv.completed ?? j.completed);
    const paymentStatus = str(inv.payment_status ?? j.payment_status).toLowerCase();
    const paid = completed === 1 || paymentStatus === 'paid';
    const tx = obj(inv.transaction);
    const amount = num(inv.amount ?? j.amount ?? tx.amount);
    return { status: paid ? 'paid' : 'pending', amount: Number.isNaN(amount) ? 0 : amount, providerRef: str(inv.id ?? j.id) || checkoutId, method: null, raw: j };
  }

  async expire(checkoutId: string): Promise<CheckoutVerified> {
    const v = await this.verify(checkoutId);
    if (v.status !== 'pending') return v;
    const res = await this.transport({ method: 'DELETE', url: `${this.o.apiBase}/users/invoices/${encodeURIComponent(checkoutId)}`, headers: this.headers() });
    if (res.status === 429 || res.status >= 500) throw new PaymentProviderError('unavailable', `expire: HTTP ${res.status}`);
    if (res.status < 300 || res.status === 404) return { ...v, status: 'expired' };
    // refused (a paid invoice cannot be deleted): one more look — paid ⇒ applied, else it stays open at Slick-Pay
    const again = await this.verify(checkoutId);
    if (again.status === 'paid') return again;
    this.log.warn({ checkoutId, status: res.status }, 'slick-pay invoice could not be deleted at expiry: it stays payable at Slick-Pay');
    return { ...again, status: 'expired' };
  }

  parseWebhook(headers: Record<string, string | string[] | undefined>, rawBody: Buffer): WebhookEvent | null {
    if (!rawBody?.length) return null;
    const body = parseSlickPayBody(rawBody);
    const d = obj(body.data);
    const meta = { ...obj(d.meta_data ?? d.webhook_meta_data), ...obj(body.meta_data ?? body.webhook_meta_data) };
    const checkoutId = str(body.id ?? body.invoice_id ?? d.id);
    const ref = str(meta.ref);
    const header = (n: string) => {
      const v = headers[n];
      return Array.isArray(v) ? str(v[0]) : str(v);
    };
    const given = (str(meta.x_hash) || str(body.webhook_signature) || header('webhook-signature') || header('x-webhook-signature') || header('signature') || header('x-signature')).trim();
    if (!checkoutId || !ref || !given) return null;
    const a = Buffer.from(given, 'utf8');
    const b = Buffer.from(slickPayHash(this.o.webhookSecret, ref), 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const metadata = Object.fromEntries(Object.entries(meta).filter(([k]) => k !== 'x_hash').map(([k, v]) => [k, str(v)]));
    const eventId = `${checkoutId}:${createHash('sha256').update(rawBody).digest('hex').slice(0, 24)}`;
    const amount = num(body.amount ?? d.amount);
    return { eventId, checkoutId, status: 'pending', amount: Number.isNaN(amount) ? 0 : amount, method: null, metadata, raw: { success: body.success ?? d.success ?? null, id: checkoutId, amount: Number.isNaN(amount) ? null : amount, meta: metadata }, recheck: true };
  }
}
