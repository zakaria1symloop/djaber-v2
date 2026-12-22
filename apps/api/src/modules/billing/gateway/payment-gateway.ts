// 05-integrations §4 — the payment port. Owner decision 22/12/2026: Slick-Pay (`SlickPayGateway`, CIB / Edahabia through
// SATIM) replaces Chargily Pay as the platform's gateway (`PAYMENT_DRIVER=slickpay`); `ChargilyGateway` stays as the
// fallback (`PAYMENT_DRIVER=chargily`) and, in development / tests, talks to a simulated Chargily API
// (`FakeChargilyBackend`) through the same transport seam (`PAYMENT_DRIVER=fake`).
export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');

/** Providers of the online card payments (BillingPayment / OrderPayment / InboundEvent `provider`). */
export const ONLINE_PAYMENT_PROVIDERS = ['chargily', 'slickpay'] as const;
export type OnlinePaymentProvider = (typeof ONLINE_PAYMENT_PROVIDERS)[number];
export const isOnlinePaymentProvider = (p: string | null | undefined): p is OnlinePaymentProvider => !!p && (ONLINE_PAYMENT_PROVIDERS as readonly string[]).includes(p);

export type CheckoutStatus = 'paid' | 'pending' | 'failed' | 'expired';
/** Who pays (Slick-Pay bills a contact: name, phone, e-mail, address); every field may be missing. */
export type CheckoutPayer = { firstName?: string | null; lastName?: string | null; phone?: string | null; email?: string | null; address?: string | null };
export type CheckoutInput = {
  amount: number;
  currency: 'DZD';
  /** our reference (BillingPayment / OrderPayment id) */
  orderRef: string;
  description: string;
  returnUrl: string;
  failUrl: string;
  metadata: Record<string, string>;
  expiresInMin: number;
  locale: 'fr' | 'ar' | 'en';
  payer?: CheckoutPayer;
};
export type CheckoutCreated = { checkoutId: string; url: string; expiresAt: Date };
export type CheckoutVerified = { status: CheckoutStatus; amount: number; providerRef: string; method: 'cib' | 'edahabia' | null; raw: unknown; failureReason?: string };
/**
 * `recheck`: the webhook only says « look at this checkout » (Slick-Pay: no documented signature, no status we trust) —
 * the `payment-webhook` job asks the gateway (`verify`) before anything moves.
 */
export type WebhookEvent = { eventId: string; checkoutId: string; status: CheckoutStatus; amount: number; method: 'cib' | 'edahabia' | null; metadata: Record<string, string>; raw: unknown; failureReason?: string; recheck?: boolean };

export interface PaymentGateway {
  readonly provider: OnlinePaymentProvider;
  /** `fake` = the simulated Chargily API (dev / tests), `chargily` = pay.chargily.net, `slickpay` = Slick-Pay (sandbox or live) */
  readonly driver: 'fake' | 'chargily' | 'slickpay';
  /** Name shown in messages (« Slick-Pay », « Chargily »). */
  readonly label: string;
  /**
   * The paid amount the provider reports may include its commission (Slick-Pay: 4 %, paid by the payer — 1 000 DA ⇒ 1 040 DA):
   * a payment is then short only below the expected amount (else it must be equal).
   */
  readonly amountIncludesFees?: boolean;
  createCheckout(input: CheckoutInput): Promise<CheckoutCreated>;
  verify(checkoutId: string): Promise<CheckoutVerified>;
  /** null = bad signature (⇒ 401 WEBHOOK_SIGNATURE_INVALID) */
  parseWebhook(headers: Record<string, string | string[] | undefined>, rawBody: Buffer): WebhookEvent | null;
  /**
   * Gateways whose checkouts never expire on their side (Slick-Pay invoices stay payable): last check, then the checkout
   * is closed at the provider so nobody pays it late. Returns the verdict to apply — `paid` when it was paid meanwhile,
   * else `expired`. Throws `PaymentProviderError` when the provider cannot be reached (try again at the next run).
   * Absent ⇒ the provider expires its checkouts itself (Chargily: 15 min).
   */
  expire?: (checkoutId: string) => Promise<CheckoutVerified>;
  /** Neither Chargily nor Slick-Pay has a refund API (05 §4.2): refunds are recorded manually. */
  refund?: (providerRef: string, amount: number, reason: string) => Promise<{ ok: boolean; refundRef?: string }>;
}

/** Network / 5xx / 429 / timeout: the caller may retry (503 `PROVIDER_UNAVAILABLE {provider}`). */
export class PaymentProviderError extends Error {
  constructor(
    public readonly kind: 'unavailable' | 'rejected',
    message: string,
  ) {
    super(message);
  }
}
