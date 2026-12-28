// Outgoing calls to a merchant's shop: time limit, no redirect, answer size limit, never a private address in production,
// and outside production only this machine unless STORES_ALLOW_LIVE=true (same rule as the webhooks).
import { isLocalHost } from '../webhook-signing';
import { StoreApiError } from './store.gateway';

export type StoreHttp = { isProd: boolean; allowLive: boolean };
const TIMEOUT_MS = 45_000;
const MAX_BYTES = 25 * 1024 * 1024;

export const storeUrlAllowed = (raw: string, production: boolean): boolean => {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  if (production) return u.protocol === 'https:' && !isLocalHost(u.hostname);
  return u.protocol === 'https:' || u.protocol === 'http:';
};

export async function storeFetch(http: StoreHttp, url: string, init: { method: 'GET' | 'POST'; headers?: Record<string, string>; body?: string }): Promise<{ status: number; body: Buffer; mime: string }> {
  if (!storeUrlAllowed(url, http.isProd)) throw new StoreApiError('unreachable', 'address not allowed');
  if (!http.isProd && !http.allowLive && !isLocalHost(new URL(url).hostname)) throw new StoreApiError('unreachable', 'blocked: STORES_ALLOW_LIVE=false');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { method: init.method, headers: { 'User-Agent': 'Djaber-Stores/1', ...init.headers }, body: init.body, signal: ctrl.signal, redirect: 'manual' });
    if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) throw new StoreApiError('refused', 'answer too large');
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (res.body) {
      for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
        size += c.length;
        if (size > MAX_BYTES) throw new StoreApiError('refused', 'answer too large');
        chunks.push(c);
      }
    }
    return { status: res.status, body: Buffer.concat(chunks), mime: (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase() };
  } catch (e) {
    if (e instanceof StoreApiError) throw e;
    throw new StoreApiError('unreachable', ctrl.signal.aborted ? `no answer after ${TIMEOUT_MS / 1000} s` : String((e as Error)?.message ?? e).slice(0, 200));
  } finally {
    clearTimeout(timer);
  }
}
