// WooCommerce plugin and PrestaShop module (apps/store-plugins): one address, POST { action, … } signed with the
// connection's secret (`t=…,v1=hmac` over the raw body); answer { ok, data } or { ok: false, error: { code, message } }.
import { STORE_CONNECTION_HEADER, STORE_SIGNATURE_HEADER } from '@djaber/shared';
import { signWebhook } from '../webhook-signing';
import { storeFetch, type StoreHttp } from './store-http';
import { StoreApiError, type OrderPush, type OrderPushed, type ProductPush, type ProductPushed, type StockPush, type StoreChanges, type StoreGateway, type StoreIdentity, type StoreOrder, type StoreOrderState, type StoreProduct, type StoreSnapshot } from './store.gateway';

export class PluginStoreGateway implements StoreGateway {
  constructor(
    private readonly http: StoreHttp,
    private readonly conn: { id: string; url: string; secret: string },
  ) {}

  private async call<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
    const body = JSON.stringify({ action, ...payload });
    const res = await storeFetch(this.http, this.conn.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', [STORE_CONNECTION_HEADER]: this.conn.id, [STORE_SIGNATURE_HEADER]: signWebhook(this.conn.secret, body) },
      body,
    });
    let json: { ok?: boolean; data?: T; error?: { code?: string; message?: string } } | null = null;
    try {
      // a notice printed by another plugin before the answer must not break the sync
      const text = res.body.toString('utf8');
      json = JSON.parse(text.slice(Math.max(0, text.indexOf('{"ok"'))));
    } catch {
      json = null;
    }
    if (res.status === 401 || res.status === 403 || json?.error?.code === 'auth') throw new StoreApiError('auth', json?.error?.message ?? `HTTP ${res.status}`);
    if (!json || typeof json.ok !== 'boolean') throw new StoreApiError('unreachable', `HTTP ${res.status}`);
    if (!json.ok) throw new StoreApiError('refused', (json.error?.message ?? json.error?.code ?? `HTTP ${res.status}`).slice(0, 200));
    return json.data as T;
  }

  identify() {
    return this.call<StoreIdentity>('identify');
  }
  changes(cursor: string | null, want: { products: boolean; orders: boolean }) {
    return this.call<StoreChanges>('changes', { cursor, ...want });
  }
  async products(ids: string[]) {
    return ids.length ? (await this.call<{ products: StoreProduct[] }>('products', { ids })).products : [];
  }
  async orders(ids: string[]) {
    return ids.length ? (await this.call<{ orders: StoreOrder[] }>('orders', { ids })).orders : [];
  }
  async snapshot(cursor: string | null, units: string[], orderIds: string[]) {
    const s = await this.call<StoreSnapshot>('snapshot', { cursor, units, orders: orderIds });
    // PHP writes an empty map as []
    const map = <T>(v: T): T => (Array.isArray(v) ? ({} as T) : v);
    return { behind: !!s.behind, stock: map(s.stock ?? {}), taken: Object.fromEntries(Object.entries(map(s.taken ?? {})).map(([k, v]) => [k, map(v)])) };
  }
  async pushStock(moves: StockPush[]) {
    return (await this.call<{ results: { unit: string; ok: boolean; error?: string }[] }>('stock', { moves })).results;
  }
  pushOrder(order: OrderPush) {
    return this.call<OrderPushed>('order', { order });
  }
  pushState(externalId: string, state: StoreOrderState) {
    return this.call<{ state: StoreOrderState }>('state', { id: externalId, state });
  }
  async pushProduct(product: ProductPush) {
    const r = await this.call<ProductPushed>('product', { product });
    return { id: r.id, variants: Array.isArray(r.variants) ? {} : (r.variants ?? {}) };
  }
  async image(ref: string) {
    const res = await storeFetch(this.http, ref, { method: 'GET' });
    return res.status === 200 && res.body.length ? { body: res.body, mime: res.mime } : null;
  }
}
