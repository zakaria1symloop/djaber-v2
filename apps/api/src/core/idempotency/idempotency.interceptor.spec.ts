// api-contract §1.7 — replay ⇒ stored status + body + `Idempotent-Replayed: true`; same key + another body ⇒
// IDEMPOTENCY_MISMATCH. Super admin test 22/12 SUB-006: the stored answer is the whole answer, its `meta.warnings` too
// (« paiement partiel, reste … » of a manual payment), on a platform route (no workspace) as on a shop route.
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { from, lastValueFrom, of, throwError, type Observable } from 'rxjs';
import { NO_LIMITS, TenantContext, type TenantInfo } from '@djaber/db';
import { addWarning } from '../http/envelope.interceptor';
import type { RedisService } from '../redis/redis.provider';
import { IdempotencyInterceptor } from './idempotency.interceptor';

const platform: TenantInfo = { workspaceId: '', userId: 'admin-1', readOnly: false, locale: 'fr', stockMode: 'simple', suspended: false, limits: NO_LIMITS, bypass: true };

const setup = (opt: { required: boolean } | null = { required: false }) => {
  const store = new Map<string, string>();
  const client = {
    get: async (k: string) => store.get(k) ?? null,
    set: async (k: string, v: string, ...rest: unknown[]) => {
      if (rest.includes('NX') && store.has(k)) return null;
      store.set(k, v);
      return 'OK';
    },
    del: async (k: string) => Number(store.delete(k)),
  };
  const interceptor = new IdempotencyInterceptor({ getAllAndOverride: () => opt ?? undefined } as unknown as Reflector, { client } as unknown as RedisService);
  let handled = 0;
  const call = async (o: { key?: string; body?: unknown; path?: string; fail?: boolean; warn?: number; hold?: Promise<void> }) => {
    const req: { method: string; path: string; body: unknown; headers: Record<string, string>; warnings?: Parameters<typeof addWarning>[0]['warnings'] } = { method: 'POST', path: o.path ?? '/admin/invoices/i1/mark-paid', body: o.body ?? { amount: 950 }, headers: o.key ? { 'idempotency-key': o.key } : {} };
    const res = { statusCode: 200, headers: {} as Record<string, string>, setHeader(k: string, v: string) { this.headers[k] = v; }, status(c: number) { this.statusCode = c; return this; } };
    const ctx = { getType: () => 'http', getHandler: () => call, getClass: () => Object, switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }) } as unknown as ExecutionContext;
    const next: CallHandler = {
      handle: (): Observable<unknown> => {
        handled++;
        if (o.fail) return throwError(() => new Error('boom'));
        if (o.warn !== undefined) addWarning(req, 'INVOICE_PARTIAL_PAYMENT', { remaining: o.warn });
        const answer = { paymentId: `pay-${handled}`, remaining: o.warn ?? 0 };
        return o.hold ? from(o.hold.then(() => answer)) : of(answer);
      },
    };
    const body = await TenantContext.run(platform, () => lastValueFrom(interceptor.intercept(ctx, next)));
    return { body, res, req };
  };
  return { call, store, handled: () => handled };
};

describe('IdempotencyInterceptor — §1.7 on a platform route', () => {
  it('the same key and body: the stored answer comes back, the handler does not run again', async () => {
    const s = setup();
    const first = await s.call({ key: 'k1' });
    const replay = await s.call({ key: 'k1' });
    expect(s.handled()).toBe(1);
    expect(replay.body).toEqual(first.body);
    expect(replay.res.statusCode).toBe(200);
    expect(first.res.headers['Idempotent-Replayed']).toBeUndefined();
    expect(replay.res.headers['Idempotent-Replayed']).toBe('true');
  });

  it('a replayed partial payment keeps its warning (`meta.warnings` is read from the request)', async () => {
    const s = setup();
    const first = await s.call({ key: 'k2', warn: 950 });
    const replay = await s.call({ key: 'k2', warn: 950 });
    expect(s.handled()).toBe(1);
    expect(first.req.warnings).toEqual([{ code: 'INVOICE_PARTIAL_PAYMENT', params: { remaining: 950 } }]);
    expect(replay.req.warnings).toEqual(first.req.warnings);
    // an answer without a warning stores none, and a replay invents none
    await s.call({ key: 'k3' });
    expect((await s.call({ key: 'k3' })).req.warnings).toBeUndefined();
  });

  it('the same key with another body, or on another route ⇒ IDEMPOTENCY_MISMATCH, nothing run', async () => {
    const s = setup();
    await s.call({ key: 'k4', body: { amount: 950 } });
    await expect(s.call({ key: 'k4', body: { amount: 951 } })).rejects.toMatchObject({ code: 'IDEMPOTENCY_MISMATCH' });
    await expect(s.call({ key: 'k4', path: '/admin/invoices/i2/mark-paid' })).rejects.toMatchObject({ code: 'IDEMPOTENCY_MISMATCH' });
    expect(s.handled()).toBe(1);
  });

  it('a failed attempt frees its key: the retry runs; without a key every call runs; a required key that is missing is refused', async () => {
    const s = setup();
    await expect(s.call({ key: 'k5', fail: true })).rejects.toThrow('boom');
    await s.call({ key: 'k5' });
    expect(s.handled()).toBe(2);
    await s.call({});
    await s.call({});
    expect(s.handled()).toBe(4);
    await expect(setup({ required: true }).call({})).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_MISSING' });
  });

  it('a route without the decorator ignores the key', async () => {
    const s = setup(null);
    await s.call({ key: 'k6' });
    await s.call({ key: 'k6' });
    expect(s.handled()).toBe(2);
  });

  it('two requests with the same key at once: one runs, the other answers 409 CONFLICT and runs nothing; once the first has answered, the key replays it', async () => {
    const s = setup();
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    const first = s.call({ key: 'k7', hold });
    // the first is still in its handler: the same key, same body
    await new Promise((r) => setImmediate(r));
    await expect(s.call({ key: 'k7' })).rejects.toMatchObject({ code: 'CONFLICT' });
    // and two that start in the same instant: the marker is taken by one of them only (SET NX)
    const pair = await Promise.allSettled([s.call({ key: 'k8' }), s.call({ key: 'k8' })]);
    expect(pair.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(pair.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'CONFLICT' } });
    release();
    const done = await first;
    expect(s.handled()).toBe(2); // k7 once, k8 once
    const replay = await s.call({ key: 'k7' });
    expect(replay.body).toEqual(done.body);
    expect(replay.res.headers['Idempotent-Replayed']).toBe('true');
    expect(s.handled()).toBe(2);
  });
});
