// Picks the payment gateway and its transport. SAFETY: `PAYMENT_DRIVER=slickpay` / `chargily` are refused in development /
// test unless `PAYMENT_ALLOW_LIVE=true` — no real payment can be created from a developer machine or a test run. Even then
// the provider's test mode is used unless `SLICKPAY_MODE=live` / `CHARGILY_MODE=live`. Tests always run on the simulated
// Chargily API (`PAYMENT_DRIVER=fake`).
import { Logger } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import type { AppConfig } from '../../../core/config/config.schema';
import { ChargilyGateway, fetchPayTransport, type PayTransport } from './chargily.gateway';
import { FAKE_CHARGILY_BASE, FakeChargilyBackend } from './fake-chargily';
import { SLICKPAY_LIVE_BASE, SLICKPAY_SANDBOX_BASE, SlickPayGateway } from './slickpay.gateway';
import type Redis from 'ioredis';

type PayEnv = Pick<
  AppConfig,
  | 'NODE_ENV'
  | 'PAYMENT_DRIVER'
  | 'PAYMENT_ALLOW_LIVE'
  | 'CHARGILY_SECRET'
  | 'CHARGILY_API_KEY'
  | 'CHARGILY_MODE'
  | 'PUBLIC_API_URL'
  | 'SLICKPAY_PUBLIC_KEY'
  | 'SLICKPAY_MODE'
  | 'SLICKPAY_ACCOUNT_UUID'
  | 'SLICKPAY_CONTACT_UUID'
  | 'SLICKPAY_WEBHOOK_SECRET'
  | 'ENCRYPTION_KEYS'
  | 'MAIL_FROM'
>;
/** HMAC key of the simulated Chargily (never a real key). */
export const FAKE_CHARGILY_SECRET = 'fake-chargily-secret-not-a-real-key';

/** The address of `MAIL_FROM` (« Djaber <no-reply@djaber.ai> » → no-reply@djaber.ai). */
const mailAddress = (from: string) => /<([^>]+)>/.exec(from)?.[1]?.trim() || from.trim();

/** SLICKPAY_WEBHOOK_SECRET, else a key derived from the server's ENCRYPTION_KEYS (stable, never sent), else the public key. */
export const slickPayWebhookSecret = (env: Pick<PayEnv, 'SLICKPAY_WEBHOOK_SECRET' | 'ENCRYPTION_KEYS' | 'SLICKPAY_PUBLIC_KEY'>) =>
  env.SLICKPAY_WEBHOOK_SECRET || createHmac('sha256', env.ENCRYPTION_KEYS || env.SLICKPAY_PUBLIC_KEY || 'slickpay').update('djaber:slickpay-webhook:v1').digest('hex');

export const createPaymentGateway = (env: PayEnv, redis: Redis, transport?: PayTransport) => {
  const api = env.PUBLIC_API_URL.replace(/\/$/, '');
  if (env.PAYMENT_DRIVER === 'fake') {
    // production must take real payments: the simulated checkout is served nowhere there (it would be a dead end)
    if (env.NODE_ENV === 'production') throw new Error('PAYMENT_DRIVER=fake is refused in production: set PAYMENT_DRIVER=slickpay and SLICKPAY_PUBLIC_KEY');
    const fake = new FakeChargilyBackend(redis, { pageBase: `${api}/api/v1/dev-payments`, secret: FAKE_CHARGILY_SECRET });
    return { gateway: new ChargilyGateway('fake', fake.transport, { apiBase: FAKE_CHARGILY_BASE, secret: FAKE_CHARGILY_SECRET, webhookUrl: `${api}/api/v1/webhooks/chargily` }), fake };
  }
  const local = env.NODE_ENV === 'development' || env.NODE_ENV === 'test';
  if (local && !env.PAYMENT_ALLOW_LIVE) {
    throw new Error(`PAYMENT_DRIVER=${env.PAYMENT_DRIVER} is refused in development / test: set PAYMENT_DRIVER=fake (or PAYMENT_ALLOW_LIVE=true if you really mean to create ${env.PAYMENT_DRIVER} payments)`);
  }
  if (env.PAYMENT_DRIVER === 'slickpay') {
    const publicKey = env.SLICKPAY_PUBLIC_KEY?.trim();
    if (!publicKey) throw new Error('PAYMENT_DRIVER=slickpay needs SLICKPAY_PUBLIC_KEY');
    const apiBase = env.SLICKPAY_MODE === 'live' ? SLICKPAY_LIVE_BASE : SLICKPAY_SANDBOX_BASE;
    new Logger('PaymentGateway').log(`payment gateway: slickpay (${env.SLICKPAY_MODE})`);
    const gateway = new SlickPayGateway('slickpay', transport ?? fetchPayTransport(20_000), {
      apiBase,
      publicKey,
      webhookUrl: `${api}/api/v1/webhooks/slickpay`,
      webhookSecret: slickPayWebhookSecret(env),
      accountUuid: env.SLICKPAY_ACCOUNT_UUID.trim(),
      contactUuid: env.SLICKPAY_CONTACT_UUID.trim(),
      fallbackEmail: mailAddress(env.MAIL_FROM),
    });
    return { gateway, fake: null };
  }
  const secret = env.CHARGILY_SECRET || env.CHARGILY_API_KEY;
  if (!secret) throw new Error('PAYMENT_DRIVER=chargily needs CHARGILY_SECRET');
  const apiBase = env.CHARGILY_MODE === 'live' ? 'https://pay.chargily.net/api/v2' : 'https://pay.chargily.net/test/api/v2';
  new Logger('PaymentGateway').log(`payment gateway: chargily (${env.CHARGILY_MODE})`);
  return { gateway: new ChargilyGateway('chargily', transport ?? fetchPayTransport(), { apiBase, secret, webhookUrl: `${api}/api/v1/webhooks/chargily` }), fake: null };
};
