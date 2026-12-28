// CDC §8.4 — what Djaber needs from an online shop or an ERP (docs/specs/16-store-connectors.md §3). One interface, two
// drivers: `PluginStoreGateway` (WooCommerce plugin and PrestaShop module speak the same signed JSON protocol) and
// `OdooStoreGateway` (Odoo external API). Sage has none: files only (`sage-files.ts`).
import type { ErrorCode } from '@djaber/shared';

/** Status of an order in the shop, in words common to every platform. */
export const STORE_ORDER_STATES = ['open', 'preparing', 'shipped', 'delivered', 'cancelled', 'returned'] as const;
export type StoreOrderState = (typeof STORE_ORDER_STATES)[number];

export type StoreVariant = { id: string; sku: string; name: string; attributes: Record<string, string>; price: number; stock: number | null; active: boolean };
export type StoreProduct = {
  id: string;
  sku: string;
  name: string;
  description: string;
  price: number;
  oldPrice: number | null;
  /** null = the shop does not count this article (its variants may be counted) */
  stock: number | null;
  weightGrams: number | null;
  active: boolean;
  /** picture references, read one by one with `image()` */
  images: string[];
  variants: StoreVariant[];
};
export type StoreOrderLine = { productId: string; variantId: string | null; sku: string; name: string; quantity: number; /** line total, discount included, integer DA */ total: number; taken: number };
export type StoreOrder = {
  id: string;
  number: string;
  state: StoreOrderState;
  createdAt: string;
  /** an order in another currency than DZD is never imported */
  currency?: string;
  client: { name: string; phone: string; email: string };
  address: { wilaya: string; commune: string; street: string };
  shipping: number;
  paid: boolean;
  note: string;
  lines: StoreOrderLine[];
  /** the Djaber order this one was made from */
  djaberId: string | null;
};
export type StoreChanges = { cursor: string; more: boolean; products: StoreProduct[]; orders: StoreOrder[] };
/** A quantity unit of the shop: `productId` or `productId:variantId`. */
export const unitKey = (productId: string, variantId: string | null | undefined) => (variantId ? `${productId}:${variantId}` : productId);
export type TakenByUnit = Record<string, number>;
export type StoreSnapshot = {
  /** quantity free to sell per unit; null = not counted; a unit missing here no longer exists */
  stock: Record<string, number | null>;
  /** units each order took out of the shop's quantities */
  taken: Record<string, TakenByUnit>;
  /** orders changed since the cursor: read them first */
  behind: boolean;
};
export type StockPush = { unit: string; delta: number; /** the same key is never applied twice */ key: string };
export type OrderPush = {
  djaberId: string;
  number: string;
  externalId: string | null;
  state: StoreOrderState;
  client: { name: string; phone: string; phone2: string | null; email: string | null };
  address: { wilaya: string; wilayaCode: number | null; commune: string; street: string; stopdesk: boolean };
  shipping: number;
  discount: number;
  total: number;
  paid: boolean;
  note: string;
  lines: { productId: string; variantId: string | null; sku: string; name: string; quantity: number; total: number }[];
};
export type OrderPushed = { id: string; number: string; state: StoreOrderState };
export type ProductPush = {
  djaberId: string;
  /** null = to create; else name, description and prices are brought up to date */
  externalId: string | null;
  sku: string;
  name: string;
  description: string;
  price: number;
  oldPrice: number | null;
  stock: number | null;
  weightGrams: number | null;
  images: string[];
  variants: { djaberId: string; externalId: string | null; sku: string; name: string; attributes: Record<string, string>; price: number; stock: number | null }[];
};
export type ProductPushed = { id: string; variants: Record<string, string> };
export type StoreIdentity = { name: string; version: string; currency: string };

export interface StoreGateway {
  /** Who answers; throws when the login is refused. */
  identify(): Promise<StoreIdentity>;
  /** Products and orders changed since `cursor` (null = every product, no order from before now). */
  changes(cursor: string | null, want: { products: boolean; orders: boolean }): Promise<StoreChanges>;
  products(ids: string[]): Promise<StoreProduct[]>;
  orders(ids: string[]): Promise<StoreOrder[]>;
  snapshot(cursor: string | null, units: string[], orderIds: string[]): Promise<StoreSnapshot>;
  pushStock(moves: StockPush[]): Promise<{ unit: string; ok: boolean; error?: string }[]>;
  /** Creates the order, or brings the one made from the same Djaber order up to date (lines included). */
  pushOrder(order: OrderPush): Promise<OrderPushed>;
  pushState(externalId: string, state: StoreOrderState): Promise<{ state: StoreOrderState }>;
  pushProduct(product: ProductPush): Promise<ProductPushed>;
  image(ref: string): Promise<{ body: Buffer; mime: string } | null>;
}

/** `auth` / `unreachable` / `currency` stop the sync; `refused` concerns one product or order. */
export class StoreApiError extends Error {
  constructor(
    readonly kind: 'auth' | 'unreachable' | 'refused' | 'currency',
    readonly reason = '',
  ) {
    super(`${kind}${reason ? `: ${reason}` : ''}`);
  }
}
export const STORE_ERROR_CODE: Record<StoreApiError['kind'], ErrorCode> = { auth: 'STORE_AUTH_FAILED', unreachable: 'STORE_UNREACHABLE', refused: 'STORE_REFUSED', currency: 'STORE_CURRENCY_UNSUPPORTED' };
