// CDC §8.4 — online shops and ERP connected to a workspace (docs/specs/16-store-connectors.md): WooCommerce plugin,
// PrestaShop module, Odoo (external API), Sage (files). Permission of every route: `integrations.manage`.
import { z } from 'zod';
import { StoreConnectionStatusValues, StoreKindValues } from '../enums';
import type { ActionDescriptor } from './common';

/** Connections of one workspace (every kind together). */
export const STORE_CONNECTIONS_MAX = 5;
export const STORE_SYNC_DEBOUNCE_MS = 3_000;
/** Header of the calls signed with the connection's secret, both ways (same scheme as the webhooks: `t=…,v1=…`). */
export const STORE_SIGNATURE_HEADER = 'x-djaber-signature';
export const STORE_CONNECTION_HEADER = 'x-djaber-connection';
/** Kinds with a plugin installed in the shop. */
export const PLUGIN_STORE_KINDS = ['woocommerce', 'prestashop'] as const;
export const isPluginStore = (k: string): k is (typeof PLUGIN_STORE_KINDS)[number] => (PLUGIN_STORE_KINDS as readonly string[]).includes(k);

export const StoreOptionsSchema = z
  .object({
    /** products of the shop → Djaber (created, then followed: name, price, description, pictures, variants) */
    productsIn: z.boolean(),
    /** products created in Djaber → shop */
    productsOut: z.boolean(),
    /** quantities, both ways */
    stock: z.boolean(),
    /** orders of the shop → Djaber */
    ordersIn: z.boolean(),
    /** orders of Djaber → shop */
    ordersOut: z.boolean(),
    /** when a Djaber order is sent: as soon as it is created, or once it is confirmed */
    orderMoment: z.enum(['new', 'confirmed']),
  })
  .strict();
export type StoreOptions = z.infer<typeof StoreOptionsSchema>;
export const defaultStoreOptions = (kind: (typeof StoreKindValues)[number]): StoreOptions => ({
  productsIn: true,
  productsOut: false,
  stock: true,
  // an ERP also holds invoices to companies: its orders come in only when the merchant asks for it
  ordersIn: isPluginStore(kind),
  ordersOut: true,
  orderMoment: kind === 'odoo' || kind === 'sage' ? 'confirmed' : 'new',
});
export const readStoreOptions = (kind: (typeof StoreKindValues)[number], raw: unknown): StoreOptions => {
  const r = StoreOptionsSchema.partial().safeParse(raw ?? {});
  return { ...defaultStoreOptions(kind), ...(r.success ? r.data : {}) };
};

const label = z.string({ required_error: 'validation.required' }).trim().min(1, 'validation.required').max(80, 'validation.length');
const required = (max: number) => z.string({ required_error: 'validation.required' }).trim().min(1, 'validation.required').max(max, 'validation.length');
const OdooLoginSchema = z.object({ url: required(300), database: required(120), login: required(200), apiKey: required(300) }).strict();
export type OdooLogin = z.infer<typeof OdooLoginSchema>;

/** `POST /store-connections` — a plugin shop answers with its connection key, shown once. */
export const CreateStoreConnectionSchema = z
  .object({ kind: z.enum(StoreKindValues), name: label, odoo: OdooLoginSchema.optional(), options: StoreOptionsSchema.partial().strict().optional() })
  .strict()
  .superRefine((v, ctx) => {
    if (v.kind === 'odoo' && !v.odoo) for (const f of ['url', 'database', 'login', 'apiKey']) ctx.addIssue({ code: 'custom', path: ['odoo', f], message: 'validation.required' });
    if (v.kind !== 'odoo' && v.odoo) ctx.addIssue({ code: 'custom', path: ['odoo'], message: 'validation.invalid' });
  });
export type CreateStoreConnectionInput = z.infer<typeof CreateStoreConnectionSchema>;
export const UpdateStoreConnectionSchema = z.object({ name: label.optional(), options: StoreOptionsSchema.partial().strict().optional(), odoo: OdooLoginSchema.optional() }).strict();
export type UpdateStoreConnectionInput = z.infer<typeof UpdateStoreConnectionSchema>;

/** `POST /store-sync/hello` — sent by the plugin, signed with the key. */
export const StoreHelloSchema = z
  .object({ url: required(500), name: z.string().trim().max(200).default(''), version: z.string().trim().max(60).default(''), currency: z.string().trim().max(10).default('') })
  .strict();
export type StoreHelloInput = z.infer<typeof StoreHelloSchema>;

/** `POST /store-connections/:id/sync` — `full`: the whole catalogue of the shop is read again. */
export const StoreSyncSchema = z.object({ full: z.boolean().optional() }).strict();
/** `POST /store-connections/:id/export-orders` (Sage) — `all`: the orders already given too. */
export const StoreExportSchema = z.object({ all: z.boolean().optional() }).strict();
export type StoreExportDto = { fileName: string; content: string; count: number };

export type StoreIssueDto = { id: string; kind: string; ref: string; label: string; code: string; message: string; attempts: number; updatedAt: string };
export type StoreSyncRunDto = { id: string; trigger: string; startedAt: string; finishedAt: string | null; counts: Record<string, number>; error: { code: string; message: string } | null };
export type StoreConnectionDto = {
  id: string;
  kind: (typeof StoreKindValues)[number];
  name: string;
  status: (typeof StoreConnectionStatusValues)[number];
  url: string | null;
  remoteName: string | null;
  remoteVersion: string | null;
  odoo: { database: string; login: string } | null;
  options: StoreOptions;
  syncing: boolean;
  activatedAt: string | null;
  lastSyncAt: string | null;
  lastError: { code: string; message: string } | null;
  counts: { products: number; orders: number; issues: number; waitingOrders: number };
  createdAt: string;
  /** `sync`, `edit`, `rotate_key`, `import_file`, `export_file`, `delete` */
  actions: ActionDescriptor[];
};
export type StoreConnectionDetailDto = StoreConnectionDto & { issues: StoreIssueDto[]; runs: StoreSyncRunDto[] };
/** `connectionKey` is in this response only. */
export type StoreConnectionCreatedDto = StoreConnectionDto & { connectionKey: string | null };
export type StoreConnectionsOverviewDto = { connections: StoreConnectionDto[]; featureEnabled: boolean; limit: number; used: number; actions: ActionDescriptor[] };
/** Order page: where the order also exists. */
export type OrderStoreRefDto = { kind: (typeof StoreKindValues)[number]; name: string; number: string; origin: 'djaber' | 'store' };
