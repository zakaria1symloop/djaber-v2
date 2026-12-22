// Contract tests of `SlickPayGateway` (owner decision 22/12/2026) — no network, no real key, no real money: request shapes
// of the Slick-Pay « users » API v2, the paid / open mapping, the webhook check (our HMAC `x_hash` in the meta data, JSON
// or form body), the close of an unpaid invoice at expiry, and the safety guard of the live driver.
import type { PayRequest, PayResponse } from './chargily.gateway';
import { createPaymentGateway, slickPayWebhookSecret } from './gateway.provider';
import { PaymentProviderError } from './payment-gateway';
import { amountWrong } from '../payment.service';
import { parseSlickPayBody, SlickPayGateway, slickPayHash, slickPayPhone, SLICKPAY_LIVE_BASE, SLICKPAY_SANDBOX_BASE, type SlickPayOptions } from './slickpay.gateway';

const recording = (answers: PayResponse[]) => {
  const seen: PayRequest[] = [];
  return { seen, transport: async (req: PayRequest) => (seen.push(req), answers.shift() ?? { status: 500, json: null }) };
};
const opts: SlickPayOptions = { apiBase: SLICKPAY_SANDBOX_BASE, publicKey: 'pk_test_x', webhookUrl: 'https://api.djaber.ai/api/v1/webhooks/slickpay', webhookSecret: 'whsec_test', fallbackEmail: 'no-reply@djaber.ai' };
const input = { amount: 4900, currency: 'DZD' as const, orderRef: '0193c0de-0000-7000-8000-000000000001', description: 'Plan Pro — mensuel', returnUrl: 'https://djaber.ai/fr/settings/billing/return?ref=r1', failUrl: 'https://djaber.ai/fr/settings/billing/return?ref=r1', metadata: { workspaceId: 'w1', kind: 'subscription', targetId: 'p1' }, expiresInMin: 15, locale: 'fr' as const };

describe('SlickPayGateway (Slick-Pay users API v2)', () => {
  it('creates an invoice: bearer public key, amount, return url, payer, item, webhook url + our hash in the meta data', async () => {
    const r = recording([{ status: 200, json: { success: 1, message: 'Invoice created successfully.', id: 1723, url: 'https://devapi.slick-pay.com/api/v2/users/invoices/satim/payment/191612HE2P1T' } }]);
    const gw = new SlickPayGateway('slickpay', r.transport, { ...opts, accountUuid: 'acc-1' });
    const c = await gw.createCheckout({ ...input, payer: { firstName: 'Lina', lastName: 'Haddad', phone: '+213 550 12 34 56', email: 'lina@example.com', address: 'Alger' } });
    expect(c.checkoutId).toBe('1723');
    expect(c.url).toContain('/satim/payment/');
    expect(c.expiresAt.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    const req = r.seen[0]!;
    expect(req).toMatchObject({ method: 'POST', url: `${SLICKPAY_SANDBOX_BASE}/users/invoices`, headers: { Authorization: 'Bearer pk_test_x' } });
    const hash = slickPayHash('whsec_test', input.orderRef);
    expect(req.body).toMatchObject({
      amount: 4900,
      url: input.returnUrl,
      account: 'acc-1',
      firstname: 'Lina',
      lastname: 'Haddad',
      phone: '0550123456',
      email: 'lina@example.com',
      address: 'Alger',
      items: [{ name: 'Plan Pro — mensuel', price: 4900, quantity: 1 }],
      webhook_url: opts.webhookUrl,
      webhook_signature: hash,
      webhook_meta_data: { ref: input.orderRef, x_hash: hash, workspaceId: 'w1', kind: 'subscription', targetId: 'p1' },
    });
  });

  it('bills the configured contact when the payer is not fully known, else writes fallbacks (never an empty name or e-mail)', async () => {
    const a = recording([{ status: 200, json: { success: 1, id: 1, url: 'https://x/pay' } }]);
    await new SlickPayGateway('slickpay', a.transport, { ...opts, contactUuid: 'contact-uuid' }).createCheckout({ ...input, payer: { firstName: 'Lina', phone: null, email: null } });
    expect(a.seen[0]!.body).toMatchObject({ contact: 'contact-uuid' });
    expect(a.seen[0]!.body).not.toHaveProperty('firstname');
    const b = recording([{ status: 200, json: { success: 1, id: 2, url: 'https://x/pay' } }]);
    await new SlickPayGateway('slickpay', b.transport, opts).createCheckout({ ...input, payer: { firstName: 'Lina', phone: 'n/a' } });
    expect(b.seen[0]!.body).toMatchObject({ firstname: 'Lina', lastname: 'Lina', email: 'no-reply@djaber.ai', address: 'Algérie' });
    expect(b.seen[0]!.body).not.toHaveProperty('phone');
  });

  it('a refused or broken answer is an error: 422 rejected (field names only), 5xx / 429 unavailable, no url ⇒ rejected', async () => {
    const gw = (res: PayResponse) => new SlickPayGateway('slickpay', recording([res]).transport, opts);
    await expect(gw({ status: 422, json: { message: 'invalid', errors: { amount: ['required'], email: ['invalid'] } } }).createCheckout(input)).rejects.toMatchObject({ kind: 'rejected', message: expect.stringContaining('amount, email') });
    await expect(gw({ status: 503, json: null }).createCheckout(input)).rejects.toMatchObject({ kind: 'unavailable' });
    await expect(gw({ status: 429, json: null }).createCheckout(input)).rejects.toBeInstanceOf(PaymentProviderError);
    await expect(gw({ status: 200, json: { success: 1, id: 5 } }).createCheckout(input)).rejects.toMatchObject({ kind: 'rejected' });
  });

  it('verify: completed = 1 (or payment_status paid) ⇒ paid with the invoice amount; anything else stays open; 404 ⇒ expired', async () => {
    const gw = (res: PayResponse) => new SlickPayGateway('slickpay', recording([res]).transport, opts);
    expect(await gw({ status: 200, json: { success: 1, completed: 1, data: { id: 1723, amount: '4900.00', completed: 1, payment_status: 'paid' } } }).verify('1723')).toMatchObject({ status: 'paid', amount: 4900, providerRef: '1723' });
    expect((await gw({ status: 200, json: { success: 1, completed: 0, data: { id: 1723, amount: 4900, payment_status: 'paid' } } }).verify('1723')).status).toBe('paid');
    expect((await gw({ status: 200, json: { success: 1, completed: 0, data: { id: 1723, amount: 4900, payment_status: 'unpaid' } } }).verify('1723')).status).toBe('pending');
    expect((await gw({ status: 404, json: { message: 'Not found' } }).verify('1723')).status).toBe('expired');
    const r = recording([{ status: 200, json: { success: 1, completed: 0, data: {} } }]);
    await new SlickPayGateway('slickpay', r.transport, opts).verify('17/23');
    expect(r.seen[0]).toMatchObject({ method: 'GET', url: `${SLICKPAY_SANDBOX_BASE}/users/invoices/17%2F23` });
  });

  it('expire: paid meanwhile ⇒ the paid verdict and no delete; open ⇒ DELETE then expired; unreachable ⇒ error (next run)', async () => {
    const paid = recording([{ status: 200, json: { completed: 1, data: { amount: 4900 } } }]);
    expect((await new SlickPayGateway('slickpay', paid.transport, opts).expire('9')).status).toBe('paid');
    expect(paid.seen.map((s) => s.method)).toEqual(['GET']);
    const open = recording([{ status: 200, json: { completed: 0, data: { amount: 4900 } } }, { status: 200, json: { success: 1, message: 'Invoice deleted successfully.' } }]);
    expect((await new SlickPayGateway('slickpay', open.transport, opts).expire('9')).status).toBe('expired');
    expect(open.seen.map((s) => `${s.method} ${s.url}`)).toEqual([`GET ${SLICKPAY_SANDBOX_BASE}/users/invoices/9`, `DELETE ${SLICKPAY_SANDBOX_BASE}/users/invoices/9`]);
    // the delete is refused because it was paid in between: the second look applies the payment
    const race = recording([{ status: 200, json: { completed: 0, data: { amount: 4900 } } }, { status: 400, json: { message: 'paid' } }, { status: 200, json: { completed: 1, data: { amount: 4900 } } }]);
    expect((await new SlickPayGateway('slickpay', race.transport, opts).expire('9')).status).toBe('paid');
    const down = recording([{ status: 200, json: { completed: 0, data: {} } }, { status: 502, json: null }]);
    await expect(new SlickPayGateway('slickpay', down.transport, opts).expire('9')).rejects.toMatchObject({ kind: 'unavailable' });
  });

  it('webhook: accepted only with our hash of the ref (JSON or form body), always to be re-checked, no customer data kept', () => {
    const gw = new SlickPayGateway('slickpay', recording([]).transport, opts);
    const ref = '0193c0de-0000-7000-8000-000000000001';
    const hash = slickPayHash('whsec_test', ref);
    const json = Buffer.from(JSON.stringify({ success: 1, id: 1723, amount: 5096, meta_data: { ref, x_hash: hash, workspaceId: 'w1', kind: 'subscription' }, firstname: 'Lina', phone: '0550123456' }));
    const ev = gw.parseWebhook({ 'content-type': 'application/json' }, json)!;
    expect(ev).toMatchObject({ checkoutId: '1723', status: 'pending', recheck: true, metadata: { ref, workspaceId: 'w1', kind: 'subscription' } });
    expect(ev.metadata).not.toHaveProperty('x_hash');
    expect(JSON.stringify(ev.raw)).not.toMatch(/Lina|0550123456/);
    expect(ev.eventId).toMatch(/^1723:[0-9a-f]{24}$/);
    const form = Buffer.from(`success=1&id=1723&amount=5096&meta_data%5Bref%5D=${ref}&meta_data%5Bx_hash%5D=${hash}`);
    expect(gw.parseWebhook({ 'content-type': 'application/x-www-form-urlencoded' }, form)?.checkoutId).toBe('1723');
    // the hash may also come back as the webhook_signature we gave
    expect(gw.parseWebhook({}, Buffer.from(JSON.stringify({ id: 1723, webhook_signature: hash, webhook_meta_data: { ref } })))?.checkoutId).toBe('1723');
    // refused: no hash, a hash of another ref, a hash made with another key, no invoice id, empty body
    expect(gw.parseWebhook({}, Buffer.from(JSON.stringify({ id: 1723, meta_data: { ref } })))).toBeNull();
    expect(gw.parseWebhook({}, Buffer.from(JSON.stringify({ id: 1723, meta_data: { ref: 'other', x_hash: hash } })))).toBeNull();
    expect(gw.parseWebhook({}, Buffer.from(JSON.stringify({ id: 1723, meta_data: { ref, x_hash: slickPayHash('other-key', ref) } })))).toBeNull();
    expect(gw.parseWebhook({}, Buffer.from(JSON.stringify({ meta_data: { ref, x_hash: hash } })))).toBeNull();
    expect(gw.parseWebhook({}, Buffer.alloc(0))).toBeNull();
  });

  it('amount check: Slick-Pay counts its 4 % commission in the paid amount — short only below the expected amount; Chargily exact', () => {
    expect(amountWrong({ amountIncludesFees: true }, 1040, 1000)).toBe(false);
    expect(amountWrong({ amountIncludesFees: true }, 1000, 1000)).toBe(false);
    expect(amountWrong({ amountIncludesFees: true }, 999, 1000)).toBe(true);
    expect(amountWrong({ amountIncludesFees: true }, 0, 1000)).toBe(true);
    expect(amountWrong({}, 1040, 1000)).toBe(true);
    expect(amountWrong({}, 1000, 1000)).toBe(false);
  });

  it('helpers: Algerian phone numbers, form bodies with brackets, meta data sent as a JSON string', () => {
    expect(slickPayPhone('+213 5 50-12.34.56')).toBe('0550123456');
    expect(slickPayPhone('00213661234567')).toBe('0661234567');
    expect(slickPayPhone('0770 12 34 56')).toBe('0770123456');
    expect(slickPayPhone('12')).toBe('');
    expect(parseSlickPayBody(Buffer.from('a=1&meta_data%5Bref%5D=r&meta_data%5Bkind%5D=pack'))).toEqual({ a: '1', meta_data: { ref: 'r', kind: 'pack' } });
    const gw = new SlickPayGateway('slickpay', recording([]).transport, opts);
    const hash = slickPayHash('whsec_test', 'r9');
    expect(gw.parseWebhook({}, Buffer.from(JSON.stringify({ id: 7, meta_data: JSON.stringify({ ref: 'r9', x_hash: hash }) })))?.checkoutId).toBe('7');
  });

  it('SAFETY: PAYMENT_DRIVER=slickpay refused in development / test without PAYMENT_ALLOW_LIVE; needs the key; test mode = sandbox', () => {
    const memoryRedis = { get: async () => null, set: async () => 'OK' } as never;
    const base = { CHARGILY_SECRET: undefined, CHARGILY_API_KEY: undefined, CHARGILY_MODE: 'test' as const, PUBLIC_API_URL: 'https://api.djaber.ai', SLICKPAY_PUBLIC_KEY: 'pk_x', SLICKPAY_MODE: 'test' as const, SLICKPAY_ACCOUNT_UUID: '', SLICKPAY_CONTACT_UUID: '', SLICKPAY_WEBHOOK_SECRET: '', ENCRYPTION_KEYS: 'k1', MAIL_FROM: 'Djaber <no-reply@djaber.ai>', PAYMENT_ALLOW_LIVE: false };
    expect(() => createPaymentGateway({ ...base, NODE_ENV: 'development', PAYMENT_DRIVER: 'slickpay' }, memoryRedis)).toThrow(/refused in development/);
    expect(() => createPaymentGateway({ ...base, NODE_ENV: 'production', PAYMENT_DRIVER: 'slickpay', SLICKPAY_PUBLIC_KEY: '' }, memoryRedis)).toThrow(/needs SLICKPAY_PUBLIC_KEY/);
    expect(() => createPaymentGateway({ ...base, NODE_ENV: 'production', PAYMENT_DRIVER: 'fake' }, memoryRedis)).toThrow(/PAYMENT_DRIVER=slickpay/);
    const r = recording([{ status: 200, json: { completed: 0, data: {} } }]);
    const live = createPaymentGateway({ ...base, NODE_ENV: 'production', PAYMENT_DRIVER: 'slickpay', SLICKPAY_MODE: 'live' }, memoryRedis, r.transport);
    expect(live.gateway).toBeInstanceOf(SlickPayGateway);
    expect(live.gateway.provider).toBe('slickpay');
    expect(live.fake).toBeNull();
    return live.gateway.verify('1').then(() => {
      expect(r.seen[0]!.url.startsWith(SLICKPAY_LIVE_BASE)).toBe(true);
      // the webhook key: the explicit secret, else derived from ENCRYPTION_KEYS (never the public key when that exists)
      expect(slickPayWebhookSecret({ ...base, SLICKPAY_WEBHOOK_SECRET: 's' })).toBe('s');
      expect(slickPayWebhookSecret(base)).toMatch(/^[0-9a-f]{64}$/);
      expect(slickPayWebhookSecret(base)).not.toBe(slickPayWebhookSecret({ ...base, ENCRYPTION_KEYS: 'k2' }));
    });
  });
});
