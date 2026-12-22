// QA 21/12 — routing: (point 10) the model that really answers a capability; (Groq « 413 … on_demand ») a request a provider
// finds too large for a model is its own reason, never an outage: the breaker does not count it, the admin screens read it.
import { RoutingService, TOO_LARGE_TTL_S, answeringModel, type Route, type RoutedModel } from './routing.service';
import { AiProviderError } from './provider/ai.gateway';

const row = (id: string, isActive = true, providerActive = true) => ({ id, isActive, provider: { isActive: providerActive } });

describe('answeringModel — the model that answers now (merchant badge)', () => {
  const primary = row('primary');
  const fallback = row('fallback');
  it('nothing forced, primary up ⇒ the primary', () => {
    expect(answeringModel({ failoverActive: false, primaryModel: primary, fallbackModel: fallback }, false)).toEqual({ model: primary, failover: false });
    expect(answeringModel({ failoverActive: false, primaryModel: primary, fallbackModel: null }, false)).toEqual({ model: primary, failover: false });
  });
  it('forced, primary off (model or provider) or breaker open ⇒ the fallback', () => {
    expect(answeringModel({ failoverActive: true, primaryModel: primary, fallbackModel: fallback }, false)).toEqual({ model: fallback, failover: true });
    expect(answeringModel({ failoverActive: false, primaryModel: row('primary', false), fallbackModel: fallback }, false)).toMatchObject({ model: fallback, failover: true });
    expect(answeringModel({ failoverActive: false, primaryModel: row('primary', true, false), fallbackModel: fallback }, false)).toMatchObject({ model: fallback, failover: true });
    expect(answeringModel({ failoverActive: false, primaryModel: primary, fallbackModel: fallback }, true)).toMatchObject({ model: fallback, failover: true });
  });
  it('point 10: a fallback that is switched off (or whose provider is) never answers — forced or not, the primary is shown', () => {
    for (const off of [row('fallback', false), row('fallback', true, false), null]) {
      expect(answeringModel({ failoverActive: true, primaryModel: primary, fallbackModel: off }, false)).toEqual({ model: primary, failover: false });
      expect(answeringModel({ failoverActive: false, primaryModel: primary, fallbackModel: off }, true)).toEqual({ model: primary, failover: false });
    }
  });
});

/** The Redis commands the breaker and the too-large marker use, in memory. */
class FakeRedis {
  readonly data = new Map<string, string>();
  readonly ttl = new Map<string, number>();
  incr = async (k: string) => {
    const n = Number(this.data.get(k) ?? 0) + 1;
    this.data.set(k, String(n));
    return n;
  };
  expire = async (k: string, s: number) => (this.ttl.set(k, s), 1);
  exists = async (k: string) => (this.data.has(k) ? 1 : 0);
  get = async (k: string) => this.data.get(k) ?? null;
  del = async (...keys: string[]) => keys.filter((k) => this.data.delete(k)).length;
  set = async (k: string, v: string, ...args: (string | number)[]) => {
    if (args.includes('NX') && this.data.has(k)) return null;
    this.data.set(k, v);
    const ex = args.indexOf('EX');
    if (ex >= 0) this.ttl.set(k, Number(args[ex + 1]));
    return 'OK';
  };
}

const model = (id: string, provider: 'anthropic' | 'groq'): RoutedModel => ({ id, providerId: `prov-${provider}`, provider, modelId: `${id}-model`, label: id, contextTokens: 128_000, supportsTools: true, inputPricePerM: 1, outputPricePerM: 1, ref: { provider, modelId: `${id}-model`, apiKey: 'k' } });
const PRIMARY = model('m-primary', 'anthropic');
const FALLBACK = model('m-fallback', 'groq');
const tooLarge = (provider: 'anthropic' | 'groq') => new AiProviderError('provider_error', provider, `${provider} 413`, 413, 'request_too_large · tokens', false, true);
const outage = (provider: 'anthropic' | 'groq') => new AiProviderError('provider_error', provider, `${provider} 500`, 500);

const setup = (route: Partial<Route> = {}) => {
  const redis = new FakeRedis();
  const ws = { emit: jest.fn() };
  const admins = { notify: jest.fn(async () => undefined) };
  const svc = new RoutingService({ driver: 'fake' } as never, {} as never, {} as never, { client: redis } as never, ws as never, admins as never);
  jest.spyOn(svc, 'route').mockResolvedValue({ capability: 'text', primary: PRIMARY, fallback: FALLBACK, timeoutMs: 20_000, creditCost: 1, errorThresholdPct: 5, failoverActive: false, ...route });
  jest.spyOn((svc as unknown as { log: { warn: () => void } }).log, 'warn').mockImplementation(() => undefined);
  return { svc, redis, ws, admins };
};

describe('RoutingService.call — « request too large for this model »', () => {
  it('the fallback refuses the request as too large: not a breaker error, remembered for the admin; the error keeps its class', async () => {
    const { svc, redis, ws, admins } = setup();
    const fn = jest.fn(async (m: RoutedModel) => {
      throw m.id === PRIMARY.id ? outage('anthropic') : tooLarge('groq');
    });
    await expect(svc.call('text', fn)).rejects.toMatchObject({ kind: 'provider_error', status: 413, tooLarge: true });
    expect(fn.mock.calls.map((c) => c[0].id)).toEqual([PRIMARY.id, FALLBACK.id]);
    // the primary's outage is counted; the fallback's « too large » is not (no call, no error in its window)
    expect(redis.data.get(`ai:cb:${PRIMARY.id}:total`)).toBe('1');
    expect(redis.data.get(`ai:cb:${PRIMARY.id}:err`)).toBe('1');
    expect(redis.data.has(`ai:cb:${FALLBACK.id}:total`)).toBe(false);
    expect(redis.data.has(`ai:cb:${FALLBACK.id}:err`)).toBe(false);
    // remembered 24 h, per model
    expect(redis.ttl.get(`ai:cb:${FALLBACK.id}:too_large`)).toBe(TOO_LARGE_TTL_S);
    const seen = await svc.tooLargeOf({ primaryModelId: PRIMARY.id, fallbackModelId: FALLBACK.id });
    expect(seen).toEqual([{ role: 'fallback', at: expect.any(String) }]);
    expect(Number.isNaN(Date.parse(seen[0]!.at))).toBe(false);
    expect(ws.emit).not.toHaveBeenCalled();
    expect(admins.notify).not.toHaveBeenCalled();
  });

  it('too large on the primary: the other model is still tried and answers', async () => {
    const { svc, redis } = setup();
    const fn = jest.fn(async (m: RoutedModel) => {
      if (m.id === PRIMARY.id) throw tooLarge('anthropic');
      return 'ok';
    });
    expect(await svc.call('text', fn)).toMatchObject({ value: 'ok', model: { id: FALLBACK.id }, usedFallback: true });
    expect(await svc.tooLargeOf({ primaryModelId: PRIMARY.id, fallbackModelId: FALLBACK.id })).toEqual([{ role: 'primary', at: expect.any(String) }]);
    expect(redis.data.has(`ai:cb:${PRIMARY.id}:err`)).toBe(false);
  });

  it('30 « too large » answers in a row never open the breaker — 30 outages do', async () => {
    const large = setup({ fallback: null });
    for (let i = 0; i < 30; i++) await expect(large.svc.call('text', async () => Promise.reject(tooLarge('anthropic')))).rejects.toMatchObject({ tooLarge: true });
    expect(await large.svc.isOpen(PRIMARY.id)).toBe(false);
    expect(large.ws.emit).not.toHaveBeenCalled();

    const down = setup({ fallback: null });
    for (let i = 0; i < 30; i++) await expect(down.svc.call('text', async () => Promise.reject(outage('anthropic')))).rejects.toMatchObject({ status: 500 });
    expect(await down.svc.isOpen(PRIMARY.id)).toBe(true);
    expect(down.ws.emit).toHaveBeenCalledWith('admin:platform', 'platform.alert', expect.objectContaining({ kind: 'ai_error_rate' }));
    expect(await down.svc.tooLargeOf({ primaryModelId: PRIMARY.id, fallbackModelId: null })).toEqual([]);
  });

  it('the remark is dropped when the admin changes the model’s size limit (clearTooLarge)', async () => {
    const { svc } = setup({ fallback: null });
    await expect(svc.call('text', async () => Promise.reject(tooLarge('anthropic')))).rejects.toBeInstanceOf(AiProviderError);
    expect(await svc.tooLargeAt(PRIMARY.id)).not.toBeNull();
    await svc.clearTooLarge(PRIMARY.id);
    expect(await svc.tooLargeAt(PRIMARY.id)).toBeNull();
  });
});
