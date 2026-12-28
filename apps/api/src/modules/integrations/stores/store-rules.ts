// CDC §8.4 — pure rules of the shop / ERP sync (docs/specs/16-store-connectors.md §4–§6), unit-tested.
import { createHash } from 'node:crypto';
import { isPhoneDz, normalizePhoneDz, type CreateProductInput } from '@djaber/shared';
import { fold } from '../../ai/tools/wilaya-aliases';
import { resolveWilaya, type ImportCatalog } from '../../orders/order-import-rows';
import type { StoreOrder, StoreOrderState, StoreProduct, TakenByUnit } from './store.gateway';

export type OrderStatus = 'new' | 'confirmed' | 'preparing' | 'shipped' | 'delivered' | 'cancelled' | 'returned';

/** Same content, same hash: Postgres gives the keys of a `jsonb` back in another order. */
const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v);
export const contentHash = (v: unknown) => createHash('sha1').update(JSON.stringify(sorted(v))).digest('hex');

// --- quantities (§4) -------------------------------------------------------------------------------------------------------
/**
 * What changed in the shop for a reason Djaber does not know (a sale at the counter, a delivery received, a correction):
 * the difference with the quantity expected there, minus what the known orders took since. An order never counts twice:
 * Djaber counts it through its own order, the shop through its own, and `taken` links the two.
 */
export const unexplained = (now: number, expected: number, takenBefore: number, takenNow: number) => now - expected + (takenNow - takenBefore);
/** Quantity the shop must show: never below zero, except where the shop itself already is. */
export const shopTarget = (available: number, now: number) => (available >= 0 || now < 0 ? available : 0);

export const sumTaken = (list: TakenByUnit[]): Map<string, number> => {
  const m = new Map<string, number>();
  for (const t of list) for (const [u, q] of Object.entries(t)) m.set(u, (m.get(u) ?? 0) + q);
  return m;
};
export const sameTaken = (a: TakenByUnit, b: TakenByUnit) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) => (a[k] ?? 0) === (b[k] ?? 0));
};

// --- products (§5) ---------------------------------------------------------------------------------------------------------
export type ProductFacts = { name: string; description: string; price: number; oldPrice: number | null; active: boolean; variants: Record<string, { name: string; price: number; active: boolean }> };
export const factsOf = (p: StoreProduct): ProductFacts => ({
  name: p.name,
  description: p.description,
  price: p.price,
  oldPrice: p.oldPrice,
  active: p.active,
  variants: Object.fromEntries(p.variants.map((v) => [v.id, { name: v.name, price: v.price, active: v.active }])),
});
const cut = (s: string, max: number) => s.replace(/\s+/g, ' ').trim().slice(0, max);
export const skuOf = (s: string) => cut(s, 255);

/** A product of the shop as a Djaber product. Quantities are written afterwards, with the stock step. */
export const toCreateProduct = (p: StoreProduct, freeSku: (sku: string) => string | undefined): { input: CreateProductInput; order: string[] } => {
  const names = new Set<string>();
  const variants = p.variants
    .filter((v) => v.active)
    .slice(0, 100)
    .map((v) => {
      let name = cut(v.name, 110) || `#${v.id}`;
      if (names.has(name.toLowerCase())) name = `${name.slice(0, 95)} ${v.sku || `#${v.id}`}`.slice(0, 120);
      names.add(name.toLowerCase());
      const attributes = Object.fromEntries(Object.entries(v.attributes).map(([k, x]) => [cut(k, 50), cut(x, 80)]).filter(([k, x]) => k && x));
      return { id: v.id, input: { name, sku: freeSku(skuOf(v.sku)) ?? null, attributes, price: v.price, stock: 0 } };
    });
  const counted = p.variants.length ? p.variants.some((v) => v.stock !== null) : p.stock !== null;
  return {
    order: variants.map((v) => v.id),
    input: {
      name: cut(p.name, 255),
      sku: freeSku(skuOf(p.sku)) ?? null,
      description: p.description.trim().slice(0, 5000) || null,
      price: p.price || Math.min(...p.variants.map((v) => v.price).filter((x) => x > 0), Number.MAX_SAFE_INTEGER),
      oldPrice: p.oldPrice && p.oldPrice > p.price ? p.oldPrice : null,
      weightGrams: p.weightGrams && p.weightGrams > 0 ? p.weightGrams : null,
      // an article the shop does not count but sells by variant is orderable without quantity
      trackStock: counted || variants.length > 0,
      ...(variants.length && !counted ? { sellOutOfStock: true } : {}),
      ...(variants.length ? { variants: variants.map((v) => v.input) } : counted ? { stock: 0 } : {}),
    } as CreateProductInput,
  };
};

// --- orders (§6) -----------------------------------------------------------------------------------------------------------
export const stateFor = (s: OrderStatus): StoreOrderState => (s === 'new' || s === 'confirmed' ? 'open' : s);
const RANK: Record<OrderStatus, number> = { new: 0, confirmed: 1, preparing: 2, shipped: 3, delivered: 4, cancelled: 9, returned: 9 };
/** What a change of status in the shop asks of the Djaber order (null = nothing). */
export const statusFromStore = (from: OrderStatus, state: StoreOrderState): OrderStatus | 'restore' | null => {
  if (stateFor(from) === state) return null;
  if (state === 'open') return from === 'cancelled' ? 'restore' : null;
  if (state === 'cancelled') return from === 'returned' ? null : 'cancelled';
  if (state === 'returned') return from === 'shipped' || from === 'delivered' ? 'returned' : from === 'cancelled' ? null : 'cancelled';
  return RANK[state] > RANK[from] ? state : null;
};

export const phoneOf = (raw: string): string | null => {
  // « +213 (0) 555 … » is written by many address forms
  const p = normalizePhoneDz(normalizePhoneDz(raw).replace(/[^\d+]/g, '')).replace(/^00(?=[5-7]\d{8}$|[2-4]\d{7}$)/, '0');
  return isPhoneDz(p) ? p : null;
};
export const clientNameOf = (raw: string): string => {
  const n = raw.replace(/[^\p{L}\p{N} '\-.]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return n.length >= 3 && (n.match(/\p{L}/gu) ?? []).length >= 2 ? n : `Client ${n}`.trim().slice(0, 80);
};

/** The wilaya and commune a shop's free text names; `null` wilaya = to complete by hand. */
export const placeOf = (a: StoreOrder['address'], geo: Pick<ImportCatalog, 'wilayas' | 'communes'>): { wilayaId: number | null; communeId: number | null } => {
  const text = a.wilaya.replace(/^DZ[-\s]?/i, '').trim();
  let wilayaId = text ? resolveWilaya(text, geo.wilayas) : null;
  const c = fold(a.commune);
  if (!wilayaId && c) {
    const hits = [...geo.communes].filter(([, m]) => m.has(c)).map(([id]) => id);
    wilayaId = hits.length === 1 ? hits[0]! : resolveWilaya(a.commune, geo.wilayas);
  }
  return { wilayaId, communeId: wilayaId && c ? (geo.communes.get(wilayaId)?.get(c) ?? null) : null };
};

/** Unit price and line discount giving exactly the line total of the shop (integer DA). */
export const linePrice = (total: number, quantity: number): { unitPrice: number; discount: number } => {
  const unitPrice = Math.ceil(total / quantity);
  return { unitPrice, discount: unitPrice * quantity - total };
};
