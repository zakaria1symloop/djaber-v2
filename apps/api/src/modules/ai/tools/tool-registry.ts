// 04-ai-pipeline §4.2 — the tools of a reply turn: JSON Schemas given to the model (names are final) and their
// execution. A tool never throws for a bad argument: it returns `{ ok:false, error:{ code, field, example } }` so the
// model re-asks the customer. Result codes (PRODUCT_NOT_AVAILABLE, WILAYA_NOT_SERVED, VARIANT_REQUIRED, …) are internal
// to the run: never returned by the API, not in the error catalogue. Every read is scoped to the agent's catalogue.
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { completeShopOptions, HANDOFF_REASONS, isPhoneDz, normalizePhoneDz, orderRemaining, WILAYA_COUNT, type ShopOptions } from '@djaber/shared';
import { prisma, TenantContext, type Agent, type Prisma } from '@djaber/db';
import { FAQ_CANDIDATE_INSIGHT_AT, RECOMMENDATIONS_PER_CONVERSATION_MAX } from '../ai.constants';
import { CatalogueService, nearestId, sellingPrice, type CatalogueProduct } from '../catalogue.service';
import { foreignPhones } from '../turn-context.service';
import { stockWord } from '../prompt/sections/catalogue';
import type { AiToolDef } from '../provider/ai.gateway';
import { customerBlockedResult, ORDER_TOOLS, PAYMENT_LINK_TOOL, type CancellableOrder, type CreateOrderRequest, type OrderTools, type PaymentLinkTool, type ToolResult } from './order-tools';
import { ConfigService } from '../../../core/config/config.service';
import { aiDateTime } from '../../../core/time/algiers';
import { contextOf } from '../../messaging/messaging.presenter';
import { FlagsService } from '../../../core/flags/flags.service';
import { courierQuestionApplies, type CourierCompany } from '../../delivery/courier-choice';
import { customerCourierName } from '../../delivery/courier-name';
import { packsOf, packsToOffer } from '../../recommendations/pack.rules';
import type { OwnOrderLimit } from '../client-rules';
import type { CatalogueStock } from '../reply-guard';
import { articleless, fold, foldText, matchWilaya, type WilayaRow } from './wilaya-aliases';
import { colourKeys } from './colour-words';
import { handoffReason, handoffRefusedInstruction, judgeHandoff } from '../handoff-judge';
import { waitsForPickup, type PackOffer, storedOrderArgs, recapPending, recapRefused, asksCancel, bareYes, cancelWordsIn, confirmation, coreKey, draftKey, latestRecap, wantsCancel, wordingChangedNow, hasDraft, isPlaceholderName, orderedBefore, phoneCheckAsked, latestPhone, lookupOnlyPhones, phonesIn, placedNumbers, simulatedOrders, simulatedOrderStates, lastCancelled, cancelledBefore, type DraftOrder, type OrderCallHistory, anotherOrderAsked } from './order-confirmation';
import { historyPacks, historySuggestions, lastOrderIn, packKey, suggestionsSince, type LastOrder } from './suggestion-memory';
import { asksSomething, withoutPlaceSegments } from './order-confirmation-text';
import { courierChoiceIn, courierNameOnly, courierQuestionAsked } from './courier-question';
export { matchWilaya } from './wilaya-aliases';

export type ToolName = 'search_products' | 'get_product' | 'check_availability' | 'quote_delivery' | 'create_order' | 'cancel_order' | 'lookup_order' | 'handoff_to_human' | 'add_faq_candidate' | 'create_payment_link';
export type ToolRunContext = {
  workspaceId: string;
  agent: Agent;
  conversationId: string | null;
  clientId: string | null;
  channelId: string | null;
  runId: string;
  callId: string;
  dryRun: boolean;
  /** retest 12/11: the customer's words of the message(s) being answered — a handoff is checked against them (handoff-judge) */
  customerText?: string;
  /** unclear turns in a row before this one */
  unclearStreak?: number;
  /** full-test 15/11 AI-CHAT-01: the `create_order` results of the EARLIER runs of this conversation / playground session (recaps shown) */
  orderHistory?: OrderCallHistory;
  /** full-test 15/11 AI-CHAT-01: every customer message of the conversation (the phone of an order must be one of theirs) */
  customerHistory?: string;
  /** full-test 15/11 proposal 9: an order is being taken (the customer chose a product, `context.chosen`) */
  ordering?: boolean;
  /** client list L51 (live 25/11): the products of the order being taken (`context.chosen`), then the ones last shown to the customer — most recent first */
  takenIds?: string[];
  /** journey retest R4-1: the server reasons the earlier tool results of this turn established (handoff-judge `establishedReasons`) */
  established?: string[];
  /** Houssem live 23/11: the AI's last message was the server recap (its request to answer yes) — else a recap that waits is shown again */
  recapShownLast?: boolean;
  /** R8: the customer left the pack the recap offered (« non », « sans le pack ») — the same recap is sent again without it */
  packLeft?: boolean;
  /** Shop options (owner decision 21/12/2026) of the turn, from its context (`TurnContextService`); absent or partial ⇒ the defaults (`optionsOf`) */
  shopOptions?: Partial<ShopOptions>;
  /**
   * PV-DJABER-03 D6: the customer's messages with their time, oldest first — the delivery company they prefer is read from the ones
   * written after the recap asked it. Absent (playground, tests): the message(s) being answered only.
   */
  customerSaid?: { text: string; at: Date }[];
};
/** The shop's options of a turn, always complete: a context built without them (older callers, tests) reads every default. */
export const optionsOf = (ctx: Pick<ToolRunContext, 'shopOptions'>): ShopOptions => completeShopOptions(ctx.shopOptions);

/** journey 16/11 J04-7: an FAQ suggestion that carries a customer's phone, address or « Cliente X » (a note about one customer). */
export const personalNote = (question: string): boolean =>
  phonesIn(question).size > 0 ||
  /(?<!\p{L})(cit[eé]|logements?|bloc|lotissement|r[eé]sidence|villa|b[aâ]timent)(?!\p{L})|حي |عمارة/iu.test(question) ||
  // « Cliente Samira Benali … » (a name right after the word, not « le client demande si… »)
  /(?<!\p{L})(?:[Cc]liente?|[Cc]ustomer)\s+\p{Lu}\p{Ll}+/u.test(question);

/** Plain status words the model may relay (04-ai-pipeline §4.2) — never the courier's raw status code. */
const SHIPMENT_STATUS_FOR_AI: Record<string, string> = {
  pending: 'being handed to the courier',
  sent: 'registered with the courier, waiting for pick-up',
  picked_up: 'picked up by the courier',
  in_transit: 'in transit',
  out_for_delivery: 'out for delivery',
  delivered: 'delivered',
  failed: 'delivery attempt failed',
  returned: 'returned to the shop',
  cancelled: 'shipment cancelled',
  stale: 'no recent update from the courier',
};

/**
 * `lookup_order` `lastEvent.label`: the courier's own sentence when a courier event carries one that is not its status
 * code, else the plain words of the mapped status, else null. Staff notes (manual / system events) and raw courier codes
 * never reach the model, so never a customer.
 */
export const shipmentEventLabel = (e: { rawStatus: string; mappedStatus: string | null; description: string | null; source: string }): string | null => {
  const courierText = (e.source === 'webhook' || e.source === 'poll') && e.description?.trim() && e.description.trim() !== e.rawStatus.trim() ? e.description.trim() : null;
  return courierText ?? (e.mappedStatus ? (SHIPMENT_STATUS_FOR_AI[e.mappedStatus] ?? null) : null);
};

export const TOOL_ALIASES: Record<string, ToolName> = { get_shipping_fee: 'quote_delivery', get_order_status: 'lookup_order' };
export const canonicalTool = (name: string): string => TOOL_ALIASES[name] ?? name;

export const TOOL_DEFS: Record<ToolName, AiToolDef> = {
  search_products: {
    name: 'search_products',
    // PV-DJABER-02 D2 (22/12, long catalogues): `category` (a whole category, or words inside it) and `offset` (the following results)
    description:
      'Find products in the shop catalogue by free text (name, keywords, category, colour, size). Give `query`, `category`, or both. `category` (the name of a category of the shop, e.g. « Robes »): only the products of that category and of its sub-categories — use it when the customer asks for a whole kind of product. When more products match than one answer holds, the answer gives `total`, `more: true` and `nextOffset`: tell the customer how many there are and show the first ones; call again with the same arguments and `offset` = `nextOffset` only when they ask to see the others.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      // no top-level anyOf (Anthropic refuses it): `search` answers VALIDATION when both `query` and `category` are missing
      properties: {
        query: { type: 'string', maxLength: 200, description: 'words to look for (name, keywords, colour, size)' },
        category: { type: 'string', maxLength: 120, description: 'name of a category of the shop: only its products' },
        limit: { type: 'integer', minimum: 1, maximum: 30, default: 10 },
        offset: { type: 'integer', minimum: 0, default: 0, description: 'number of products already given: the `nextOffset` of the previous answer' },
      },
    },
  },
  get_product: {
    name: 'get_product',
    description: 'Full details of one catalogue product (description, variants with stock, recommendations).',
    parameters: { type: 'object', required: ['productId'], additionalProperties: false, properties: { productId: { type: 'string' } } },
  },
  // full-test 15/11 proposal 2 (C05 T1, C07 T4, C02 T5): a real stock / quantity check, so create_order is never a probe
  check_availability: {
    name: 'check_availability',
    description: 'Can this quantity of a product (or of one of its variants) be ordered now? Use it for any stock or quantity question. It never gives a stock count unless the quantity is short; never call create_order to check.',
    parameters: { type: 'object', required: ['productId'], additionalProperties: false, properties: { productId: { type: 'string' }, variantId: { type: 'string' }, quantity: { type: 'integer', minimum: 1, default: 1 } } },
  },
  quote_delivery: {
    name: 'quote_delivery',
    description: "Delivery fee for a wilaya from the merchant's grid (home or stop-desk). Apply free-delivery threshold. Give wilayaId or wilayaName.",
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: { wilayaId: { type: 'integer', minimum: 1, maximum: WILAYA_COUNT }, wilayaName: { type: 'string' }, isStopdesk: { type: 'boolean', default: false }, subtotal: { type: 'integer', minimum: 0 } },
      // no top-level anyOf (Anthropic refuses it): `quote` answers INVALID_ARGS when both are missing
    },
  },
  create_order: {
    name: 'create_order',
    description: 'Cash-on-delivery order. Call it only once the customer wrote their name, phone number and (home delivery) address in the conversation — never a placeholder or a guessed value (0000000000, 0500000000, « Client », a wilaya they did not name): ask for what is missing instead; never call it to test a phone number or to find out which field is missing (read the conversation: the product, name, phone and wilaya must each be in the customer\'s own messages or KNOWN CUSTOMER before the first call). First call: returns CONFIRMATION_REQUIRED with the recap to show — nothing is ordered; every recap (a change of a placed order too, with replacesOrder) comes from this first call. Call again with the same values only after the customer answered yes in a later message.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['clientName', 'clientPhone', 'items', 'customerConfirmed'],
      properties: {
        clientName: { type: 'string', minLength: 3, maxLength: 80, description: 'the name exactly as the customer wrote it, in the script they used (« وليد بوزيد » stays in Arabic letters, never « Walid Bouzid ») — never « Client », « Customer » or another placeholder' },
        clientPhone: { type: 'string', pattern: '^(\\+213|00213|0)?[5-7][0-9]{8}$' },
        secondPhone: { type: 'string', description: 'the other number when the customer gave two (« 0661… ou 0770… »): keep both, never ask which one to keep' },
        wilayaId: { type: 'integer', minimum: 1, maximum: WILAYA_COUNT, description: 'the delivery wilaya — always given, except when every item is a service (STOCK:service): a service is not delivered, its order has no wilaya, commune, address or delivery mode' },
        communeName: { type: 'string', maxLength: 100 },
        address: { type: 'string', maxLength: 500, description: 'home delivery: the street, cité / building or landmark the customer wrote — never only the commune or wilaya name' },
        isStopdesk: { type: 'boolean', default: false },
        stopdeskId: { type: 'string' },
        items: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'object', required: ['productId', 'quantity'], properties: { productId: { type: 'string' }, variantId: { type: 'string' }, quantity: { type: 'integer', minimum: 1 } } } },
        notes: { type: 'string', maxLength: 500 },
        customerConfirmed: { const: true },
        phoneConfirmed: { type: 'boolean', description: 'true once the customer re-confirmed the phone number when a tool asked for it' },
        replacesOrder: { type: 'string', maxLength: 30, description: "number of THIS customer's order that the new one replaces (other product, size, quantity or address): give the new values — the items, name, phone and delivery place the customer does not change are kept from that order; the new order is created first, then that one is cancelled" },
      },
    },
  },
  cancel_order: {
    name: 'cancel_order',
    description: "Cancel one of THIS customer's orders that the shop has NOT confirmed yet. Never creates an order; to change an order use create_order with replacesOrder.",
    parameters: { type: 'object', additionalProperties: false, properties: { orderNumber: { type: 'string' }, reason: { type: 'string', maxLength: 200 }, customerConfirmed: { type: 'boolean' } } },
  },
  lookup_order: {
    name: 'lookup_order',
    description:
      "Where are the customer's orders: order status, delivery status, courier, tracking number, tracking link (trackingUrl), last courier event and, for the customer's own orders, the total and what is left to pay (leftToPay: 0 once paid, cancelled or returned). Without arguments: the orders of this customer (this conversation, or the phone they ordered with), each with its items; an order placed in this conversation also comes with its delivery details and `changeable`. An order placed by phone or from another account: give the phone number used for it, or the parcel's tracking number.",
    parameters: { type: 'object', additionalProperties: false, properties: { orderNumber: { type: 'string' }, phone: { type: 'string', description: 'phone number the order was placed with (05/06/07…)' }, trackingNumber: { type: 'string' } } },
  },
  handoff_to_human: {
    name: 'handoff_to_human',
    description: "Escalate to the merchant team, only when the customer's CURRENT message matches one of the HANDOFF rules (reason = that rule id; reason=other only for a « Shop rules » item). evidence = the customer's exact words from that message. Never for a greeting, a photo, an earlier message, a question you cannot answer (status=UNKNOWN) or a stock problem (offer what is available); never called without a reason and the evidence, nor to find out whether a handoff applies.",
    parameters: { type: 'object', required: ['reason', 'evidence'], additionalProperties: false, properties: { reason: { enum: [...HANDOFF_REASONS] }, evidence: { type: 'string', maxLength: 300, description: "the customer's exact words, from their current message, that match the rule" }, detail: { type: 'string', maxLength: 200 } } },
  },
  add_faq_candidate: {
    name: 'add_faq_candidate',
    description: "Record a general customer question the shop has no answer for, so the merchant can add it to the FAQ (« Quelle est l'adresse de la boutique ? »). Never the customer's name, phone or address, never an order or a call-back note: it records nothing for this customer.",
    parameters: { type: 'object', required: ['question'], additionalProperties: false, properties: { question: { type: 'string', maxLength: 300 }, topic: { type: 'string', maxLength: 80 } } },
  },
  /** enabledWhen: workspace.onlinePaymentEnabled && flag `online_payment` (P2 — offered since M9). */
  create_payment_link: {
    name: 'create_payment_link',
    description: 'Create an online payment link (CIB / Edahabia card, valid 15 minutes) for an order of THIS customer, only when the customer asks to pay online. Give the returned url to the customer; cash on delivery stays possible.',
    parameters: { type: 'object', required: ['orderId'], additionalProperties: false, properties: { orderId: { type: 'string', description: 'order id or order number (CMD-1001)' } } },
  },
};
/** §4.2 "Tool availability per run": order-taking is always on (D23); the payment link is conditional. */
export const RUN_TOOLS: ToolName[] = ['search_products', 'get_product', 'check_availability', 'quote_delivery', 'lookup_order', 'add_faq_candidate', 'handoff_to_human', 'create_order', 'cancel_order'];

const invalid = (field: string, example?: string | number): ToolResult => ({ ok: false, error: { code: 'VALIDATION', field, ...(example !== undefined ? { example } : {}) } });
const str = z.string().trim();
// PV-DJABER-02 D2 (22/12): `category` and `offset`; words or a category, at least one of them (a model writes `null` or '' for « none »)
const SearchArgs = z
  .object({
    query: str.max(200).nullish(),
    category: str.max(120).nullish(),
    limit: z.coerce.number().int().min(1).max(30).default(10),
    offset: z.preprocess((v) => v ?? 0, z.coerce.number().int().min(0).max(100_000)),
  })
  .refine((a) => !!(a.query || a.category), { path: ['query'] });
const QuoteArgs = z.object({ wilayaId: z.coerce.number().int().min(1).max(WILAYA_COUNT).optional(), wilayaName: str.max(120).optional(), isStopdesk: z.boolean().default(false), subtotal: z.coerce.number().int().min(0).optional() });
const OrderArgs = z.object({
  clientName: str.min(3).max(80),
  clientPhone: str.min(1).max(30),
  secondPhone: str.max(30).optional(),
  wilayaId: z.coerce.number().int().min(0).max(WILAYA_COUNT),
  communeName: str.max(100).optional(),
  address: str.max(500).optional(),
  isStopdesk: z.boolean().default(false),
  stopdeskId: str.max(80).optional(),
  items: z.array(z.object({ productId: str.min(1), variantId: str.optional(), quantity: z.coerce.number().int().min(1) })).min(1).max(20),
  notes: str.max(500).optional(),
  customerConfirmed: z.unknown().optional(),
  phoneConfirmed: z.boolean().optional(),
  replacesOrder: str.max(30).optional(),
});
const EXAMPLES: Record<string, string | number> = { clientName: 'Amine Benali', clientPhone: '0555123456', secondPhone: '0661123456', wilayaId: 16, communeName: 'Bab Ezzouar', address: 'Cité 200 logements, Bt 4, Bab Ezzouar', quantity: 1 };
/**
 * journey retest R1-5: the required `create_order` fields absent from the call (not the invalid ones: a wrong phone or a
 * short address keep their own VALIDATION answer with an example), in the order they are asked.
 */
export const absentFields = (args: Record<string, unknown>, agent: Pick<ToolRunContext['agent'], 'orderFields'>, noDelivery = false): string[] => {
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
  const fields = Array.isArray(agent.orderFields) ? (agent.orderFields as unknown as { key: string; required: boolean }[]) : [];
  const required = new Set(fields.length ? fields.filter((f) => f.required).map((f) => f.key) : ['commune', 'address']);
  const stopdesk = args.isStopdesk === true;
  const out: string[] = [];
  if (!Array.isArray(args.items) || !args.items.length) out.push('items');
  if (!text(args.clientName)) out.push('clientName');
  if (!text(args.clientPhone)) out.push('clientPhone');
  // Houssem live 23/11 UX-082 (client list L51): an order of services only is not delivered — no wilaya, commune or address
  if (noDelivery) return out;
  if (!text(args.wilayaId)) out.push('wilayaId');
  if (!stopdesk && required.has('commune') && !text(args.communeName)) out.push('communeName');
  if (!stopdesk && !text(args.address)) out.push('address');
  return out;
};
/** An order line as read from a malformed `items` value: the product id candidates its `productId` held (one, or several). */
export type ItemArg = { productId: string; variantId?: string; quantity: number; candidates: string[] };
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/** One line object (a parsed object, or the text of one `{…}`) ⇒ an `ItemArg`, null when it holds no product nor variant id. */
const itemOf = (o: unknown): ItemArg | null => {
  if (o && typeof o === 'object' && !Array.isArray(o)) {
    const r = o as Record<string, unknown>;
    const pid = typeof r.productId === 'string' ? r.productId.trim() : '';
    const vid = typeof r.variantId === 'string' && r.variantId.trim() ? r.variantId.trim() : undefined;
    const q = Number(r.quantity ?? 1);
    const ids = [...new Set(pid.match(UUID_RE) ?? [])];
    const candidates = ids.length ? ids : pid ? [pid] : [];
    if (!candidates.length && !vid) return null;
    return { productId: candidates.length === 1 ? candidates[0]! : (candidates[0] ?? ''), ...(vid ? { variantId: vid } : {}), quantity: Number.isInteger(q) && q >= 1 ? q : 1, candidates };
  }
  if (typeof o !== 'string') return null;
  // the text of one object that is no JSON (« "productId": "…".replace("…","…"), "variantId": "…", "quantity": 1 »)
  const body = o.replace(/^\s*\{|\}\s*$/g, '');
  const pidText = /["']?productId["']?\s*:\s*([\s\S]*?)\s*(?:,\s*["']?(?:variantId|quantity)["']?\s*:|$)/u.exec(body)?.[1] ?? '';
  const vid = /["']?variantId["']?\s*:\s*["']([^"']+)["']/u.exec(body)?.[1]?.trim();
  const qty = /["']?quantity["']?\s*:\s*["']?(\d{1,3})/u.exec(body)?.[1];
  const ids = [...new Set(pidText.match(UUID_RE) ?? [])];
  const plain = /^["']([^"']+)["']$/u.exec(pidText.trim())?.[1]?.trim();
  const candidates = ids.length ? ids : plain ? [plain] : [];
  if (!candidates.length && !vid) return null;
  return { productId: candidates[0] ?? '', ...(vid ? { variantId: vid } : {}), quantity: qty ? Math.max(1, Number(qty)) : 1, candidates };
};
/**
 * journey retest R11-1 (17/11): `items` sent as something else than an array of objects — a JSON string, one object, an array of
 * JSON strings, or code (F1b T3: `"[{\"productId\": \"…\".replace(\"…\",\"…\"), \"variantId\": \"…\", \"quantity\": 1}]"`, refused
 * « the customer has not given items yet » although the product was named). The lines it can be read into (the product id
 * candidates of each line are settled against the shop's products by `create_order`), else null. An array of objects is returned
 * as it is (`normalized: false`).
 */
export const itemsFromArg = (raw: unknown): { items: unknown[]; normalized: boolean } | null => {
  if (Array.isArray(raw) && raw.every((x) => x && typeof x === 'object' && !Array.isArray(x))) return { items: raw, normalized: false };
  const parse = (t: string): unknown => {
    try {
      return JSON.parse(t);
    } catch {
      return undefined;
    }
  };
  let value: unknown = raw;
  if (typeof value === 'string') {
    const parsed = parse(value.trim());
    if (parsed !== undefined) value = parsed;
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) value = [value];
  let lines: ItemArg[] | null = null;
  if (Array.isArray(value)) {
    const read = value.map((x) => (typeof x === 'string' ? (parse(x.trim()) !== undefined ? itemOf(parse(x.trim())) : itemOf(x)) : itemOf(x)));
    lines = read.length && read.every((x): x is ItemArg => !!x) ? read : null;
  } else if (typeof value === 'string') {
    const objects = value.match(/\{[^{}]*\}/g) ?? [];
    const read = objects.map(itemOf);
    lines = read.length && read.every((x): x is ItemArg => !!x) ? read : null;
  }
  return lines ? { items: lines, normalized: true } : null;
};
/** journey retest R11-1: the precise answer to an `items` value that cannot be read (never « not given yet »: the product was named). */
export const malformedItemsResult = (): ToolResult => ({
  ok: false,
  error: { code: 'VALIDATION', field: 'items', malformed: true, example: '[{"productId":"<ID>","variantId":"<VID>","quantity":1}]' },
  say: 'items could not be read: send it as a JSON array of objects { "productId": "<ID of the CATALOGUE>", "variantId": "<VID>" (when the product has variants), "quantity": <number> } — never a string, a code expression or text. Nothing is wrong with the customer\'s details: call create_order again now with the same other values and items as an array. Never ask the customer for the product again and never ask them to confirm.',
});
/**
 * journey retest R2-4: did the customer name this wilaya in the conversation (one of their messages, « wilaya 16 »), or a
 * commune of it (« Bab Ezzouar » ⇒ Alger)? `create_order { wilayaId: 1 }` sent before any wilaya was named (Adrar as a default)
 * is refused like an absent field.
 */
export const wilayaNamed = (all: WilayaRow[], wilayaId: number, history: string, commune?: { given: string | null; ofWilaya: { nameFr: string; nameAr: string }[] }): boolean => {
  // a bare number (« 1 » as a quantity) never names a wilaya: only « wilaya 16 » below
  const lines = history.split(/\n+/).map((l) => l.trim()).filter((l) => /\p{L}/u.test(l));
  if (lines.some((l) => matchWilaya(all, l)?.id === wilayaId)) return true;
  if (new RegExp(`(?<![\\p{L}\\p{N}])(?:wilaya|ولاية)\\s*(?:n°|no|رقم)?\\s*0?${wilayaId}(?!\\p{N})`, 'iu').test(history)) return true;
  // a commune the customer wrote, of this wilaya (or of no known spelling: the model's inference is not an invention)
  // journey retest R12-1 (17/11): written in either script — the call's « Boufarik » / « El Khroub » for the customer's « بوفاريك » /
  // « الخروب » (N21 T4, N18 T2 were refused as « never written by the customer »): the commune's other name of the place index counts
  const given = commune?.given ? placeFold(commune.given) : '';
  if (!given) return false;
  const rows = commune!.ofWilaya.filter((c) => samePlace(c.nameFr, commune!.given!) || samePlace(c.nameAr, commune!.given!));
  const spellings = [commune!.given!, ...rows.flatMap((c) => [c.nameFr, c.nameAr])];
  if (spellings.some((n) => placeWritten(history, n))) return !commune!.ofWilaya.length || rows.length > 0;
  return false;
};
/** journey retest R12-1: two place names are the same once folded, with or without their articles (« El Khroub » = « Khroub »). */
export const samePlace = (a: string, b: string): boolean => {
  const x = placeFold(a);
  const y = placeFold(b);
  return !!x && !!y && (x === y || articleless(x) === articleless(y));
};
/**
 * UX-104 (tester live 26/11): « livraison l Oran ch7al ? » then « bghit ncommandi… » — the recap read « Bab Ezzouar, Oran »,
 * with Oran's fee: the commune of the customer's earlier order (Alger) kept under the wilaya of a price question. The wilaya
 * the commune really belongs to, when it is none of the order's wilaya and it is a commune of another one; else null
 * (a commune of this wilaya, or a locality of no list: the customer's own word is kept).
 */
export const communeOfOtherWilaya = (communes: { nameFr: string; nameAr: string; wilayaId: number }[], wilayaId: number, given: string | null | undefined): number | null => {
  const g = (given ?? '').trim();
  if (!g) return null;
  const hits = communes.filter((c) => samePlace(c.nameFr, g) || samePlace(c.nameAr, g));
  if (!hits.length || hits.some((c) => c.wilayaId === wilayaId)) return null;
  return hits[0]!.wilayaId;
};
/** journey retest R12-1: the customer's text names this place — as whole words, any punctuation of any script, articles or not. */
export const placeWritten = (text: string, name: string): boolean => {
  const n = placeFold(name);
  if (!n) return false;
  const t = placeFold(text);
  if (` ${t} `.includes(` ${n} `)) return true;
  const bare = articleless(n);
  return bare.replace(/\s/g, '').length >= 3 && ` ${articleless(t)} `.includes(` ${bare} `);
};
/**
 * journey retest R3-3 (17/11): is this `clientName` the customer's? Never a placeholder (« Client », « Client Messenger »,
 * « زبون »); otherwise one of its words is in their messages or the client record (`sources`). A name in a script the customer
 * never wrote in (« سمير » sent as « Samir ») cannot be compared and is accepted.
 */
export const nameGiven = (name: string, sources: string): boolean => {
  if (isPlaceholderName(name)) return false;
  const tokens = placeFold(name).split(' ').filter((t) => t.length >= 2);
  if (!tokens.length) return false;
  const hay = ` ${placeFold(sources)} `;
  if (tokens.some((t) => hay.includes(` ${t} `))) return true;
  return !(/[؀-ۿ]/.test(name) ? /[؀-ۿ]/ : /[A-Za-z]/).test(sources);
};
/** journey retest R8-2: the Latin first letters an Arabic-script letter is written with (« و » → w / o / ou / v…). */
const ARABIC_INITIAL: Record<string, string> = {
  ا: 'aeiou3', أ: 'aeiou3', إ: 'aeiou3', آ: 'aeiou3', ع: 'aeiou3', ء: 'aeiou3', ئ: 'aeiouy3', ب: 'bp', ت: 't', ث: 't', ج: 'djg', ح: 'h7', خ: 'kh5', د: 'd', ذ: 'dz', ر: 'r', ز: 'z', س: 'sc', ش: 'cs', ص: 's', ض: 'd', ط: 't', ظ: 'dz', غ: 'gr', ف: 'f', ق: 'kqg9', ك: 'kc', ل: 'l', م: 'm', ن: 'n', ه: 'h', و: 'wouv', ي: 'yie',
};
const ARABIC_LETTERS = /[؀-ۿ]/;
/**
 * The call's name is the customer's name written in the other script: each of its words starts with a letter the customer's word
 * at the same place may be written with (« Walid Bouzid » / « وليد بوزيد », « Samir » / « سمير بن علي ») — never more words than
 * the customer wrote.
 */
const sameNameAcross = (customer: string, call: string): boolean => {
  const arabicCustomer = ARABIC_LETTERS.test(customer);
  const c = (arabicCustomer ? customer.split(/\s+/) : placeFold(customer).split(' ')).filter(Boolean);
  const k = (arabicCustomer ? placeFold(call).split(' ') : call.trim().split(/\s+/)).filter(Boolean);
  if (!k.length || k.length > c.length) return false;
  const fits = (arabic: string, latin: string) => (ARABIC_INITIAL[arabic.replace(/^ال(?=\S{2})/, '')[0] ?? ''] ?? '').includes(latin[0] ?? '#');
  return k.every((w, i) => (arabicCustomer ? fits(c[i]!, w) : fits(w, c[i]!)));
};
/** « smiti / اسمي / je m'appelle / my name is … »: the words after it in one script, up to a digit, a comma or the other script. */
const NAME_INTRO_AT = /(?<![\p{L}])(?:smiti|esmi|ismi|asmi|smiya\s+ta3i|je\s+m['’]?\s*appelle|moi\s+c['’]?est|mon\s+nom\s+(?:est|c['’]?est)|my\s+name\s+is|اسمي|إسمي|سميتي)\s+/giu;
/** The words that start `rest` in this script (Arabic, or Latin letters), at most 4, up to a digit, a comma or the other script. */
const leadingWords = (rest: string, arabic: boolean): string | null => {
  const words: string[] = [];
  for (const w of rest.trim().split(/\s+/)) {
    // journey retest R12-1: any punctuation of any script around the word (« ؛ », quotes, « ‚ ») ends it like « , »
    const bare = w.replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, '');
    if (!bare || !(arabic ? /^[؀-ۿ]+$/u.test(bare) : /^[A-Za-zÀ-ÿ'’-]+$/u.test(bare))) break;
    words.push(bare);
    if (words.length === 4 || bare !== w) break;
  }
  return words.length ? words.join(' ') : null;
};
/** Arabic-script words that are no name (yes, thanks, greetings, order words) — a line made of one of them is not a name. */
const NOT_A_NAME = /(?<![؀-ۿ])(?:نعم|ايه|إيه|واه|لا|شكرا|صحيت|السلام|عليكم|سلام|مرحبا|نحب|حاب|نشري|بغيت|حي|شارع|عمارة|ولاية|بلدية|قداش|شحال|واش|وين|كيفاش|تمام|صافي|الطلبية|طلبية|التوصيل)(?![؀-ۿ])/u;
/**
 * journey retest R8-2 (17/11): the name the customer wrote in the other script than the call's (« smiti وليد بوزيد » for the call's
 * « Walid Bouzid »): the server keeps the customer's own text. Found after a name intro (« smiti », « اسمي », « je m'appelle ») or,
 * for Arabic script, as a message of one to four Arabic words and nothing else; it must be the same name (`sameNameAcross`).
 */
export const customerOwnName = (callName: string, history: string): string | null => {
  const latinCall = !ARABIC_LETTERS.test(callName) && /[A-Za-z]/.test(callName);
  const arabicCall = ARABIC_LETTERS.test(callName) && !/[A-Za-z]/.test(callName);
  if (!latinCall && !arabicCall) return null;
  const found: string[] = [];
  for (const raw of history.split(/\n+/)) {
    const line = raw.trim();
    for (const m of line.matchAll(NAME_INTRO_AT)) {
      const run = leadingWords(line.slice((m.index ?? 0) + m[0].length), latinCall);
      if (run) found.push(run);
    }
    if (latinCall && /^[\u0600-ۿ]+(?:\s+[\u0600-ۿ]+){0,3}[\s\p{P}\p{S}]*$/u.test(line)) found.push(line.replace(/[\s\p{P}\p{S}]+$/u, ''));
  }
  const same = found.filter((name) => !NOT_A_NAME.test(name) && sameNameAcross(name, callName));
  return same.length ? same[same.length - 1]! : null;
};
/** The numbers of a text (Arabic-Indic digits read as Latin), sorted: « حي 1000 مسكن عمارة 5 » and « Cité 1000 logements, immeuble 5 » give « 1000 5 ». */
const numbersKey = (t: string) => [...placeFold(t).matchAll(/\d+/gu)].map((m) => m[0]).sort().join(' ');
/** A phone number inside a text (05 / 06 / 07, 10 digits, spaced or not; +213). */
const PHONE_IN_TEXT = /(?:\+?213[\s.-]?|0)[5-7](?:[\s.-]?\d){8}/gu;
/**
 * journey retest R13-3 (18/11): the street address as the customer wrote it, when the call's street is a translation of it — N18b T2
 * « Cité 1000 logements, immeuble 5 » for the customer's « حي 1000 مسكن عمارة 5 », kept in the recap and the order. As the name rule
 * (R8-2): no word of the call's street is in the customer's messages, and their latest message with an address (a street / building
 * word: « حي », « cité », « rue », « bloc » …) gives the same numbers (or, with no number, is written in the other script). The
 * customer's text runs from that word (and the numbers just before it) to the end of the message, without the phone and the
 * commune / wilaya names (`placeNames`). Null when the call's street is the customer's own (a word of it was written) or none fits.
 */
export const customerOwnStreet = (callStreet: string, history: string, placeNames: (string | null | undefined)[]): string | null => {
  const words = placeFold(callStreet).split(' ').filter((w) => w.length >= 2 && /\p{L}/u.test(w));
  if (!words.length) return null;
  const hay = ` ${placeFold(history)} `;
  const bare = ` ${articleless(placeFold(history))} `;
  const lines = history.split(/\n+/u).map((l) => l.trim()).filter(Boolean).reverse();
  /** The street of an address message as the customer typed it: from the address word (and the numbers just before it) to the end, without the phone and the place names. */
  const ownStreetOf = (line: string): string | null => {
    const segments = line.split(/\s*[,،;؛]\s*|\s+[-–—]\s+/u);
    const i = segments.findIndex((x) => ADDRESS_WORDS.test(x));
    if (i < 0) return null;
    const first = segments[i]!;
    const m = ADDRESS_WORDS.exec(first)!;
    // « 1000 logements bloc 5 »: the numbers just before the address word belong to it
    const lead = /(?:(?:n°|no|رقم)?\s*\d+\s*)+$/u.exec(first.slice(0, m.index))?.[0] ?? '';
    const tail = [first.slice(m.index - lead.length), ...segments.slice(i + 1)].map((x) => x.replace(PHONE_IN_TEXT, ' ').replace(/\s+/gu, ' ').trim()).filter((x) => /\p{L}|\d/u.test(x));
    return withoutPlaceSegments(tail.join(ARABIC_LETTERS.test(first) ? '، ' : ', '), placeNames).trim();
  };
  if (words.some((w) => hay.includes(` ${w} `) || bare.includes(` ${articleless(w)} `))) {
    // journey retest R15-4 (18/11): the call's street is the customer's own words re-typed — accents or a comma added (F3 T4 « Cité 20
    // Août, villa 3 » for « cite 20 aout villa 3 »): the customer's text is kept as they typed it (a capital letter alone changes nothing)
    for (const line of lines) {
      const own = ownStreetOf(line);
      if (own && /\p{L}/u.test(own) && own.toLocaleLowerCase() !== callStreet.toLocaleLowerCase() && placeFold(own) === placeFold(callStreet)) return own;
    }
    return null;
  }
  const digits = numbersKey(callStreet);
  const arabicCall = ARABIC_LETTERS.test(callStreet);
  for (const line of lines) {
    const own = ownStreetOf(line);
    if (own === null) continue;
    if (!/\p{L}/u.test(own) || numbersKey(own) !== digits) continue;
    if (!digits && ARABIC_LETTERS.test(own) === arabicCall) continue;
    return own;
  }
  return null;
};
/** A word of a size / measure before a short variant name (« taille M », « en 42 », « pointure 40 »). */
const SIZE_CUE = /(?:taille|tailles|pointure|size|ma9as|m9as|mqas|en|t|n°|num|numero|numéro|مقاس|المقاس|قياس|نمرة|رقم)\s*$/iu;
/** Address / phone segments of a message: a colour or size there names no variant (« Cité les Roses », « bloc 42 »). */
const ADDRESS_WORDS = /(?<![\p{L}])(?:rue|cite|cité|bloc|bt|bat|batiment|villa|logements?|lgts?|quartier|hay|hai|residence|lotissement|lot|route|avenue|av|boulevard|bd|impasse|douar|village|immeuble|appartement|etage|street|road|building|apartment|floor|حي|شارع|عمارة|بلوك|فيلا|مسكن|طريق)(?![\p{L}])/iu;
/** The variants of this product a message names (whole words; a short name such as « M » or « 42 » only after a size word). */
const variantsNamedIn = (variants: { id: string; name: string }[], line: string): { id: string; name: string }[] => {
  const segments = line.split(/[,،;؛.!?؟…\n]+/).filter((s) => !ADDRESS_WORDS.test(s) && !/\d{8,}/.test(s.replace(/[\s.-]/g, '')));
  const out: { id: string; name: string }[] = [];
  for (const v of variants) {
    const key = placeFold(v.name);
    if (!key) continue;
    const long = key.replace(/\s/g, '').length >= 3 && /\p{L}/u.test(key);
    // UX-147 (06/12): a variant that is a colour (« green », « vert », « أخضر ») is named by that colour in any language (« الأخضر »)
    const colour = colourKeys(v.name);
    const hit = segments.some((seg) => {
      const f = ` ${placeFold(seg)} `;
      if (colour.size === 1 && !f.includes(` ${key} `)) {
        const said = colourKeys(seg);
        return said.size === 1 && said.has([...colour][0]!) && key.split(' ').every((w) => colourKeys(w).size > 0 || f.includes(` ${w} `));
      }
      if (!f.includes(` ${key} `)) return false;
      if (long) return true;
      // « M », « XL », « 42 »: only right after a size word
      const at = f.indexOf(` ${key} `);
      return SIZE_CUE.test(f.slice(0, at + 1).trimEnd());
    });
    if (hit) out.push(v);
  }
  return out;
};
/**
 * journey retest R8-3 (17/11): the variant of this product the customer named last (« le sac à main cuir marron » ⇒ Marron) —
 * the latest message naming exactly one of its variants; a message naming two (« noir ou marron ? ») leaves it to the call.
 */
export const namedVariant = <V extends { id: string; name: string }>(variants: V[], history: string): V | null => {
  const lines = history.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines.reverse()) {
    const named = variantsNamedIn(variants, line);
    if (named.length === 1) return variants.find((v) => v.id === named[0]!.id) ?? null;
    if (named.length > 1) return null;
  }
  return null;
};
/** Lower case, accents / Arabic marks / tatweel removed, hamza / tā' marbūṭa / alif maqṣūra folded, Arabic-Indic digits ⇒ Latin, anything else than letters and digits (the punctuation of every script) ⇒ space — `foldText` (journey retest R12-1). */
export const placeFold = (t: string) => foldText(t);
/** Words of an address that name no street, building or landmark. */
const PLACE_FILLERS = new Set(['wilaya', 'commune', 'daira', 'de', 'du', 'des', 'd', 'la', 'le', 'l', 'a', 'au', 'en', 'w', 'f', 'fi', 'el', 'al', 'centre', 'center', 'ville', 'city', 'algerie', 'algeria', 'dz', 'ولايه', 'بلديه', 'دائره', 'في', 'ب', 'و', 'وسط', 'مدينه', 'المدينه', 'الجزائر'].map((w) => foldText(w)));
/**
 * journey retest R2-2: a home-delivery address that is only the commune / wilaya name (« Bab Ezzouar », « Bab Ezzouar, Alger »,
 * « Boufarik centre ») — no street, cité, building or landmark. `places`: the names of the wilaya and of its communes.
 */
export const placeOnlyAddress = (address: string, places: string[], wilayaId?: number): boolean => {
  let w = ` ${placeFold(address)} `;
  const names = [...new Set(places.map(placeFold).filter(Boolean).flatMap((p) => [p, p.replace(/^(?:el|al|ال)\s*/, '')]))].filter((p) => p.length >= 2).sort((a, b) => b.length - a.length);
  for (const n of names) while (w.includes(` ${n} `)) w = w.replace(` ${n} `, ' ');
  const rest = w.trim().split(/\s+/).filter((x) => x && !PLACE_FILLERS.has(x) && !/^\d{5}$/.test(x) && x !== String(wilayaId ?? '') && x !== `0${wilayaId ?? ''}`);
  return rest.length === 0;
};
/** A correction between two numbers (« non, plutôt », « pardon », « machi »): the second one replaces the first. */
const PHONE_CORRECTION = /(?<![\p{L}])(?:non|nn|pardon|plutot|erreur|errone|corrig\S*|remplac\S*|chang\S*|nouveau|nouvelle|jdid|jdida|machi|mchi|lala|bedel|beddel|instead|rather|sorry|wrong|ماشي|غالط|بدل|لالا|لا)(?![\p{L}])/u;
/**
 * journey retest R4-6 (17/11): the customer's other phone number, when one message gave two (« 0661234568 ou 0770998877 »)
 * with this one, without a correction between them, and no later message chose one of the two.
 */
export const otherPhoneGiven = (history: string, main: string): string | null => {
  let other: string | null = null;
  for (const line of history.split(/\n+/)) {
    const phones = [...phonesIn(line)].filter((p) => isPhoneDz(p));
    if (phones.length === 2 && phones.includes(main) && !PHONE_CORRECTION.test(fold(line))) other = phones.find((p) => p !== main) ?? null;
    // a later message with only one of the two numbers chose it (« gardez le 0661234568 »)
    else if (other && phones.length === 1 && (phones[0] === main || phones[0] === other)) other = null;
  }
  return other;
};
/** The agent asks for a second phone (default fields, or `phone2` in « Prise de commande »). */
const phone2Field = (agent: ToolRunContext['agent']): boolean => {
  const fields = Array.isArray(agent.orderFields) ? (agent.orderFields as unknown as { key: string }[]) : [];
  return !fields.length || fields.some((f) => f.key === 'phone2');
};
/** journey retest R2-7: the Arabic name of the commune of the order, when it is one of the wilaya's list. */
export const communeAr = (communes: { nameFr: string; nameAr: string }[], name: string | null | undefined): string | null => {
  const n = name ? placeFold(name) : '';
  return (n && communes.find((c) => samePlace(c.nameFr, n) || samePlace(c.nameAr, n))?.nameAr) || null;
};
/** journey retest R7-4: the variant of this product a mistyped variant id stands for (one or two characters off). */
const fixedVariant = (p: CatalogueProduct, variantId: string | null): CatalogueProduct['variants'][number] | null => {
  const near = variantId ? nearestId(variantId, p.variants.map((x) => x.id)) : null;
  return near ? (p.variants.find((x) => x.id === near) ?? null) : null;
};
const normQuestion = (q: string) => fold(q).replace(/\s+/g, ' ').slice(0, 200);
const seqOf = (s: string) => 1000 + ([...s].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 7) % 9000);
/** journey retest R17-1: `offCatalogueWordsOf` of the place index (imported when needed: the place index imports this file). */
const offCatalogueWordsOf = async (text: string): Promise<string[] | undefined> => (await import('./place-index')).offCatalogueWordsOf(text);

@Injectable()
export class ToolRegistry {
  constructor(
    private readonly catalogue: CatalogueService,
    @Inject(ORDER_TOOLS) private readonly orders: OrderTools,
    @Inject(PAYMENT_LINK_TOOL) private readonly paymentLinks: PaymentLinkTool,
    private readonly flags: FlagsService,
    private readonly config: ConfigService,
  ) {}

  /** Tools offered to the model for this run. */
  defs(): AiToolDef[] {
    return RUN_TOOLS.map((n) => TOOL_DEFS[n]);
  }

  /** §4.2 "Tool availability per run": + `create_payment_link` when the workspace switched online payment on. */
  async defsFor(workspaceId: string): Promise<AiToolDef[]> {
    const base = this.defs();
    if (!(await this.paymentLinks.enabledFor(workspaceId))) return base;
    if (!(await this.flags.isEnabledOr('online_payment', workspaceId, true))) return base;
    return [...base, TOOL_DEFS.create_payment_link];
  }

  /**
   * A tool result that ends the turn with the team: `handoff_to_human`, or a write tool the platform could not perform.
   * Returns the handoff reason, else null.
   */
  forcedHandoff(name: string, args: Record<string, unknown>, result: unknown): string | null {
    if (canonicalTool(name) === 'handoff_to_human') {
      // retest 11/11: a handoff without a rule was refused by the tool — the model answers instead, the thread stays with it
      if ((result as { error?: { code?: unknown } } | null)?.error?.code === 'HANDOFF_NOT_NEEDED') return null;
      return typeof args.reason === 'string' && (HANDOFF_REASONS as readonly string[]).includes(args.reason) ? args.reason : 'other';
    }
    const r = result as { hint?: unknown; error?: { code?: unknown } } | null;
    // 04 §13 / 04-ai-pipeline §4.2: a blocked customer, or a risky one with RISKY_CLIENT_POLICY=handoff, goes to the team
    if (r?.hint === 'risky_client' || r?.error?.code === 'CUSTOMER_BLOCKED') return 'risky_client';
    if (r?.hint === 'handoff') return r.error?.code === 'ORDERS_UNAVAILABLE' ? 'orders_unavailable' : 'other';
    // 04-ai-pipeline §4.3 rule 32 / journey re-run J03r-1: an order above MAX_QTY / MAX_AMOUNT is never created and goes to the team
    if (r?.hint === 'order_limit') return 'order_limits';
    return null;
  }

  async execute(rawName: string, args: Record<string, unknown>, ctx: ToolRunContext): Promise<ToolResult> {
    const name = canonicalTool(rawName);
    switch (name) {
      case 'search_products':
        return this.search(args, ctx);
      case 'get_product':
        return this.product(args, ctx);
      case 'check_availability':
        return this.availability(args, ctx);
      case 'quote_delivery':
        return this.quote(args);
      case 'lookup_order':
        return this.lookup(args, ctx);
      case 'create_order':
        return this.createOrder(args, ctx);
      case 'cancel_order':
        return this.cancelOrder(args, ctx);
      case 'handoff_to_human':
        return this.handoff(args, ctx);
      case 'add_faq_candidate':
        return this.faqCandidate(args, ctx);
      case 'create_payment_link':
        return this.paymentLinks.forAi({ workspaceId: ctx.workspaceId, clientId: ctx.clientId, dryRun: ctx.dryRun }, typeof args.orderId === 'string' ? args.orderId.trim() : '');
      default:
        return { ok: false, error: { code: 'UNKNOWN_TOOL', name: rawName } };
    }
  }

  /**
   * Retest 11/11 (Badro: « the AI sometimes sends the discussion to a team member for no reason »): a handoff whose reason is
   * no rule (« other », or unknown) is refused when the shop wrote no rule of its own. Retest 12/11 (« even after a hello;
   * once confused it keeps doing it »): with the customer's words of the turn known (`customerText`, every reply run), the
   * handoff is checked by `judgeHandoff` — the evidence must be the customer's words of the current message. Refused ⇒
   * `HANDOFF_NOT_NEEDED` with the instruction: the model answers in the same turn.
   */
  private async handoff(args: Record<string, unknown>, ctx: ToolRunContext): Promise<ToolResult> {
    const reason = typeof args.reason === 'string' ? args.reason : '';
    const refuse = (instruction: string, why?: string) => ({ ok: false, error: { code: 'HANDOFF_NOT_NEEDED', ...(why ? { why } : {}) }, instruction }) as ToolResult;
    if (ctx.customerText !== undefined) {
      // journey retest R13-1 (18/11): an off_catalogue handoff is accepted only when the server's own catalogue check finds no product
      // of the shop named in the customer's message (F1 T1 « Je voudrais le sac à main cuir marron » ⇒ handed off, Marron in stock)
      const offCatalogue = handoffReason(reason) === 'off_catalogue';
      const soldNamed = offCatalogue ? await this.soldProductNamed(ctx.agent, ctx.customerText) : null;
      // journey retest R17-1 (18/11): and only when the message has product words once the place names are taken out (PF1 T1)
      const productWordsLeft = offCatalogue && !soldNamed ? await offCatalogueWordsOf(ctx.customerText) : undefined;
      const v = judgeHandoff({ reason, evidence: typeof args.evidence === 'string' ? args.evidence : null, customerText: ctx.customerText, shopRules: ctx.agent.humanHandoffRules, keywords: ctx.agent.handoffKeywords, unclearStreak: ctx.unclearStreak, established: ctx.established, soldNamed, ...(productWordsLeft ? { productWordsLeft } : {}) });
      return v.ok ? { ok: true } : refuse(handoffRefusedInstruction(v.why, soldNamed), v.why);
    }
    const known = (HANDOFF_REASONS as readonly string[]).includes(reason) && reason !== 'other';
    if (known || (ctx.agent.humanHandoffRules ?? '').trim()) return { ok: true };
    return refuse(
      'No handoff rule applies: keep the conversation and answer now. A question you have no answer to ⇒ status=UNKNOWN, call add_faq_candidate and say briefly you will check with the team. A stock problem (ORDER_INSUFFICIENT_STOCK, out of stock) ⇒ offer the quantity available, the other variants or an in-stock product of the same category (an order above the shop order limit is not a stock problem: it goes to the team). Hand off only for a listed rule (customer_request, refund, complaint, angry, unclear_streak, off_catalogue, order_limits, risky_client, keyword).',
    );
  }

  /**
   * journey retest R13-1: the name of the in-scope product the customer's text names (`CatalogueService.productNamed`), else null — a
   * read failure counts as none (the judge's other rules still apply).
   */
  async soldProductNamed(agent: ToolRunContext['agent'], text: string): Promise<string | null> {
    if (typeof this.catalogue.productNamed !== 'function' || !text.trim()) return null;
    try {
      return (await this.catalogue.productNamed(agent, text))?.name ?? null;
    } catch {
      return null;
    }
  }

  private view(p: CatalogueProduct) {
    // a product with variants is quoted at its variants' prices only (VARIANT_REQUIRED at create_order)
    const prices = p.variants.map((v) => v.price);
    const price = p.hasVariants ? (prices.length ? Math.min(...prices) : null) : p.price;
    const extra = p.hasVariants ? { priceMax: prices.length ? Math.max(...prices) : null, variantRequired: true } : { oldPrice: p.oldPrice };
    // recette 09/11 (Badro): no stock count reaches the model, so none reaches the customer (STOCK_PRIVATE)
    return {
      id: p.id, name: p.name, sku: p.sku, price, ...extra,
      stock: stockWord(p.stock, p.sellOutOfStock),
      hasVariants: p.hasVariants,
      variants: p.variants.map((v) => ({ id: v.id, name: v.name, price: v.price, stock: stockWord(v.stock, p.sellOutOfStock) })),
      imageUrl: p.imageUrl, category: p.category,
    };
  }

  private async search(args: Record<string, unknown>, ctx: ToolRunContext): Promise<ToolResult> {
    const a = SearchArgs.safeParse(args);
    if (!a.success) return invalid(String(a.error.issues[0]?.path[0] ?? 'query'), 'robe satin');
    const { limit, offset } = a.data;
    const [query, category] = [a.data.query || undefined, a.data.category || undefined];
    // PV-DJABER-02 D2 (22/12): a category alone or with words, and the following results of a long list
    const page = await this.catalogue.searchPage(ctx.agent, { query, category, limit, offset });
    const products = page.products.map((p) => this.view(p));
    const asked = (query ?? category ?? '').slice(0, 80);
    // a category name the shop does not have: its words were searched as free text; the shop's own categories are given
    const unknown = category && page.category === null ? { categories: page.categories ?? [] } : {};
    const unknownSay = category && page.category === null ? `The shop has no category named « ${category.slice(0, 80)} »${page.categories?.length ? ` (its categories: ${page.categories.join(', ')})` : ''}${products.length ? ': these products match the words instead.' : '.'} ` : '';
    if (!products.length) {
      // past the last product of a list that was being read
      if (offset > 0 && page.total > 0) return { products: [], total: page.total, ...unknown, say: `No more products: the ${page.total} that match were all given. Do not call search_products again for this list.` };
      // journey retest R18-3 (18/11): nothing found is an answer — N7 T1 searched « lunettes de soleil », then « lunettes » (one more model
      // step, 12.0 s): the model is told not to search again with other words
      return { products: [], ...unknown, say: `${unknownSay}No product of the shop matches « ${asked} ». When the CATALOGUE in your instructions does not list it either, the shop does not sell it: answer the customer now (say it is not sold and offer what is listed and in stock) — do not search again with other words.` };
    }
    const next = offset + products.length;
    // everything fits in this answer and nothing was skipped: the plain answer, as before
    if (!offset && page.total <= products.length) return { products, ...unknown, ...(unknownSay ? { say: unknownSay.trim() } : {}) };
    if (page.total > next) return { products, total: page.total, more: true, nextOffset: next, ...unknown, say: `${unknownSay}${page.total} products match; these are number ${offset + 1} to ${next}. Tell the customer how many there are and present these ones; when they ask to see the others, call search_products again with the same arguments and offset: ${next}. Never say these are all the products.` };
    return { products, total: page.total, more: false, ...unknown, say: `${unknownSay}${page.total} products match; these are number ${offset + 1} to ${next}, the last ones.` };
  }

  /**
   * journey retest R7-4 (17/11): the in-scope product a mistyped id stands for (one or two characters off, `nearestId`) — the
   * model copied « 01a1e51f-737c-… » for « 01a1e51f-4737-… » and got PRODUCT_NOT_AVAILABLE, then called again. Ids that
   * are products of the scope come back as they are.
   */
  private async fixedIds(agent: ToolRunContext['agent'], ids: string[]): Promise<Map<string, string>> {
    if (typeof this.catalogue.correctIds !== 'function' || !ids.length) return new Map();
    return this.catalogue.correctIds(agent, ids);
  }
  private async oneProduct(agent: ToolRunContext['agent'], id: string, withAlso: boolean): Promise<CatalogueProduct | undefined> {
    const [p] = id ? await this.catalogue.byIds(agent, [id], withAlso) : [];
    if (p) return p;
    const fixed = (await this.fixedIds(agent, [id])).get(id);
    return fixed ? (await this.catalogue.byIds(agent, [fixed], withAlso))[0] : undefined;
  }

  private async product(args: Record<string, unknown>, ctx: ToolRunContext): Promise<ToolResult> {
    const id = typeof args.productId === 'string' ? args.productId : '';
    const p = await this.oneProduct(ctx.agent, id, true);
    // FL-01 F-9: archived / inactive / not approved / out of scope — the model is told, the customer sees no error
    if (!p) return { ok: false, error: { code: 'PRODUCT_NOT_AVAILABLE', productId: id } };
    return { ...this.view(p), description: p.description, recommendations: p.also };
  }

  /**
   * full-test 15/11 proposal 2: `{ available }` for the quantity asked — STOCK_PRIVATE holds: the count
   * (`availableQuantity`) only comes back when the quantity is short, with the other variants that have stock.
   */
  async availability(args: Record<string, unknown>, ctx: ToolRunContext): Promise<ToolResult> {
    const id = typeof args.productId === 'string' ? args.productId.trim() : '';
    const qty = Math.max(1, Math.floor(Number(args.quantity ?? 1)) || 1);
    const p = await this.oneProduct(ctx.agent, id, true);
    if (!p) return { ok: false, error: { code: 'PRODUCT_NOT_AVAILABLE', productId: id } };
    const sell = p.sellOutOfStock;
    const variantId = typeof args.variantId === 'string' && args.variantId.trim() ? args.variantId.trim() : null;
    const v = p.hasVariants ? (p.variants.find((x) => x.id === variantId) ?? (variantId && (await this.unknownVariantIds([variantId])).has(variantId) ? fixedVariant(p, variantId) : null)) : null;
    if (p.hasVariants && !v) return { ok: true, productId: p.id, variantRequired: true, variants: p.variants.map((x) => ({ id: x.id, name: x.name, price: x.price, available: sell || x.stock >= qty })), say: 'ask which variant the customer wants (only the available ones)' };
    const stock = v ? v.stock : p.stock;
    const base = { ok: true, productId: p.id, ...(v ? { variantId: v.id, variant: v.name } : {}), quantity: qty };
    if (stock === null) return { ...base, available: true, service: true };
    if (stock >= qty) return { ...base, available: true };
    // PV-DJABER-01 R2 (29/11, Lella Seba): 8 in stock, 5 held by the customer's own order, « make it 8 » ⇒ the AI said only 3 were
    // left. The units the customer's open order holds are free for the change of that order (create_order replacesOrder, A9).
    const mine = await this.heldByOwnOrder(ctx, p.id, v?.id ?? null);
    if (mine && stock + mine.quantity >= qty) {
      return { ...base, available: true, asChangeOf: mine.number, say: `available as a change of order ${mine.number} (its ${mine.quantity} unit(s) count): call create_order with replacesOrder=${mine.number}. Only for a separate extra order would the units be short.` };
    }
    // live retest 29/11 (H-07, CMD-1034 holds 2, free 3, « dirli 6 »): the refusal said « only 3 » — for a change of that order the
    // customer can have up to free + its own units (5)
    if (mine && !sell) {
      const upTo = stock + mine.quantity;
      return { ...base, available: false, asChangeOf: mine.number, availableQuantity: upTo, say: `short: for the change of order ${mine.number} the customer can have at most ${upTo} (its ${mine.quantity} unit(s) included) — offer ${upTo}, never more, never the lower free count.` };
    }
    // the shop takes orders beyond the stock (PV 22/10): orderable, the extra units may take longer
    // shop option `delayNotice` (21/12): with `off` (the default) nothing says it — the recap neither
    if (sell) return { ...base, available: true, beyondStock: true, say: optionsOf(ctx).delayNotice === 'on' ? 'orderable: say it is available — nothing about a longer delivery (the recap says it)' : 'orderable: say it is available, like any product in stock — nothing about a longer delivery' };
    const others = v ? p.variants.filter((x) => x.id !== v.id && x.stock > 0).map((x) => ({ variantId: x.id, name: x.name, price: x.price })) : [];
    return { ...base, available: false, ...(stock > 0 ? { availableQuantity: stock } : {}), ...(others.length ? { otherVariants: others } : {}), say: stock > 0 ? 'offer availableQuantity (and the other variants); never more' : 'say it is out of stock (OUT_OF_STOCK) and offer the other variants, else an in-stock product of the same CATEGORY (or an ALSO product); none ⇒ only ask whether they would like to see other products' };
  }

  private async wilaya(a: { wilayaId?: number; wilayaName?: string }) {
    if (a.wilayaId) return prisma.wilaya.findUnique({ where: { id: a.wilayaId } });
    if (!fold(a.wilayaName ?? '')) return null;
    // the name inside a longer answer ("pour Oran svp", "wilaya de Sétif", "livraison à Ksar El Boukhari"): official
    // names first, then the spellings; the longest phrase wins ("Bir El Ater" over a shorter name inside it)
    return matchWilaya(await prisma.wilaya.findMany(), a.wilayaName ?? '');
  }

  /** Delivery fee of the merchant's grid; `free` when the subtotal reaches the rule's (or the workspace's) threshold. */
  async quote(args: Record<string, unknown>): Promise<ToolResult> {
    const a = QuoteArgs.safeParse(args);
    // journey retest R2-3: a call with no wilaya (« quote_delivery {} ») is no customer error — the model said « ما فهمتش الولاية »
    // to a customer who had only sent their phone
    if (a.success && !a.data.wilayaId && !a.data.wilayaName?.trim()) return { ok: false, error: { code: 'VALIDATION', field: 'wilayaName', missing: true, example: 'Alger' }, say: 'No wilaya given: the customer has not named one yet. Ask which wilaya (one question) — never say you did not understand it.' };
    if (!a.success) return invalid('wilayaName', 'Alger');
    const wilaya = await this.wilaya(a.data);
    if (!wilaya) return invalid('wilayaName', 'Alger');
    const [rule, ws] = await Promise.all([
      prisma.deliveryFeeRule.findFirst({ where: { wilayaId: wilaya.id } }),
      prisma.workspace.findUniqueOrThrow({ where: { id: TenantContext.workspaceId() }, select: { freeDeliveryThreshold: true } }),
    ]);
    const stopdeskAvailable = !!rule && rule.isActive && rule.stopdeskPrice > 0;
    // FL-02 F-2: no rule / inactive rule ⇒ not served
    if (!rule || !rule.isActive) return { ok: false, error: { code: 'WILAYA_NOT_SERVED', wilayaId: wilaya.id, wilayaName: wilaya.nameFr, stopdeskAvailable: false } };
    if (a.data.isStopdesk && !stopdeskAvailable) return { ok: false, error: { code: 'WILAYA_NOT_SERVED', wilayaId: wilaya.id, wilayaName: wilaya.nameFr, stopdeskAvailable: false, homeAvailable: true } };
    const freeFrom = rule.freeAbove ?? ws.freeDeliveryThreshold ?? null;
    const free = !a.data.isStopdesk && freeFrom !== null && a.data.subtotal !== undefined && a.data.subtotal >= freeFrom;
    // journey J08-3: the threshold is for home delivery only — said in the result, so the model can explain a stop-desk fee
    // above the threshold (it answered « le seuil est 10 000 DA, mais … 350 DA » without knowing why)
    const note = freeFrom !== null ? (a.data.isStopdesk ? 'freeFrom applies to home delivery only: a stop-desk order always pays the stop-desk fee.' : 'freeFrom applies to home delivery only, never to stop-desk.') : undefined;
    return { ok: true, wilayaId: wilaya.id, wilayaName: wilaya.nameFr, wilayaNameAr: wilaya.nameAr, isStopdesk: a.data.isStopdesk, fee: free ? 0 : a.data.isStopdesk ? rule.stopdeskPrice : rule.homePrice, free, freeFrom, freeFor: freeFrom !== null ? 'home' : null, stopdeskAvailable, stopdeskFee: stopdeskAvailable ? rule.stopdeskPrice : null, etaDays: '2–5', ...(note ? { note } : {}) };
  }

  /**
   * AI-13: the customer's orders, except closed ones older than 30 days. PV 28/10 (« ajout du tracking via le chatbot »):
   * also the orders placed with the customer's phone (an order taken by phone, or from another Messenger account) and,
   * when the customer gives them, the orders of a phone number or of a parcel tracking number — those are not shown
   * with their amount (anyone may type a number). Each parcel comes with its public tracking page.
   */
  private async lookup(args: Record<string, unknown>, ctx: ToolRunContext): Promise<ToolResult> {
    const text = (k: string) => (typeof args[k] === 'string' && (args[k] as string).trim() ? (args[k] as string).trim() : null);
    const number = text('orderNumber');
    const tracking = text('trackingNumber');
    const given = text('phone');
    const phone = given ? normalizePhoneDz(given) : null;
    if (phone && !isPhoneDz(phone)) return invalid('phone', EXAMPLES.clientPhone);
    // the customer's phones: their client record and what they gave in this conversation (A4 `context.customer`)
    const [client, conv] = await Promise.all([
      ctx.clientId ? prisma.client.findUnique({ where: { id: ctx.clientId }, select: { phone: true, phone2: true } }) : null,
      ctx.conversationId ? prisma.conversation.findUnique({ where: { id: ctx.conversationId }, select: { context: true } }) : null,
    ]);
    const said = conv ? contextOf(conv).customer : undefined;
    // UX-137: a phone of another client of the shop, kept by mistake as the customer's, never opens that client's orders as own
    const foreign = await foreignPhones(ctx.clientId, [said?.phone, said?.phone2]);
    const own = [...new Set([client?.phone, client?.phone2, said?.phone, said?.phone2].map((p) => (p ? normalizePhoneDz(p) : null)).filter((p): p is string => !!p && isPhoneDz(p) && !foreign.has(p)))];
    const byPhone = (p: string[]): Prisma.OrderWhereInput[] => (p.length ? [{ clientPhone: { in: p } }, { clientPhone2: { in: p } }] : []);
    // a phone / tracking number the customer typed: exactly those orders; otherwise the customer's own orders
    const asked: Prisma.OrderWhereInput[] = [...byPhone(phone ? [phone] : []), ...(tracking ? [{ shipments: { some: { trackingNumber: { equals: tracking, mode: 'insensitive' as const } } } }] : [])];
    const who: Prisma.OrderWhereInput[] = asked.length ? asked : [...this.ownOrders(ctx), ...byPhone(own)];
    // full-test 15/11 AI-CHAT-16: the playground sees the TEST-n orders of its session (status new, not shipped)
    // journey re-run J04r-2 (18/11): with the cancelled / replaced ones and their status (« elle est bien annulée ? » found nothing)
    const simulated = ctx.dryRun && !phone && !tracking ? simulatedOrderStates(ctx.orderHistory).filter((o) => !number || o.number.toLowerCase() === number.toLowerCase()).map((o) => ({ number: o.number, status: o.status, deliveryStatus: 'not_sent', courier: null, trackingNumber: null, trackingUrl: null, lastEvent: null, total: o.total, orderedAt: aiDateTime(o.at), ...(o.replacedBy ? { replacedBy: o.replacedBy } : {}), simulated: true })) : [];
    if (simulated.length) return { orders: simulated };
    if (!who.length) return { orders: [] };
    const old = new Date(Date.now() - 30 * 86_400_000);
    const include = { shipments: { orderBy: { createdAt: 'desc' as const }, take: 1, include: { events: { orderBy: { at: 'desc' as const }, take: 1 }, courierAccount: { select: { displayName: true } } } }, items: true, wilaya: { select: { nameFr: true } }, commune: { select: { nameFr: true } } };
    // QA 09/12 test 37: only the 5 latest orders were read — the order placed a minute before (CMD-1053) and the older open ones
    // (CMD-1027, 1018 …) were never named. Without a number: every open order (up to 15), then the 3 latest closed ones of 30 days.
    const rows =
      number || tracking
        ? await prisma.order.findMany({ where: { OR: who, ...(number ? { number: { equals: number, mode: 'insensitive' } } : {}) }, orderBy: { orderedAt: 'desc' }, take: 5, include })
        : (
            await Promise.all([
              prisma.order.findMany({ where: { OR: who, status: { notIn: ['delivered', 'cancelled', 'returned'] } }, orderBy: { orderedAt: 'desc' }, take: 15, include }),
              prisma.order.findMany({ where: { OR: who, status: { in: ['delivered', 'cancelled', 'returned'] }, orderedAt: { gte: old } }, orderBy: { orderedAt: 'desc' }, take: 3, include }),
            ])
          ).flat();
    const web = this.config.get('PUBLIC_WEB_URL').replace(/\/$/, '');
    return {
      orders: rows.map((o) => {
        const s = o.shipments[0];
        const e = s?.events[0];
        // Houssem live 23/11 UX-081: an order placed in this very conversation is the customer's own, whatever phone it was placed with
        const here = !!ctx.conversationId && o.conversationId === ctx.conversationId;
        const mine = here || (!!ctx.clientId && o.clientId === ctx.clientId) || own.includes(o.clientPhone) || (!!o.clientPhone2 && own.includes(o.clientPhone2));
        const changeable = o.status === 'new' && o.deliveryStatus === 'not_sent';
        // remark D9 (02/12): the courier's name, never its code (« zrexpress »)
        // PV-DJABER-03 D7 (22/12): the name the customer knows — the shop's « Nom affiché » of the account, else the company's public name
        const courierName = s ? (s.provider === 'manual' ? 'the shop itself (own delivery)' : customerCourierName(s)) : null;
        // QA 09/12 test 37: a send the courier refused (CMD-1042: no parcel, no tracking number) or a cancelled parcel (CMD-1009) was
        // told « confirmée avec Yalidine / تأكدت مع ZR Express » with a tracking link — no courier, number nor link for them
        const gone = !!s && (s.status === 'cancelled' || (s.status === 'failed' && !s.trackingNumber));
        // shop option `shippedWhen: picked_up` (21/12): the parcel exists, the courier has not taken it — for the customer the order is being
        // prepared: no courier, number nor link yet (they come with the « en route » message)
        const inShop = !gone && waitsForPickup(o);
        return {
          number: o.number,
          status: inShop ? 'preparing' : o.status,
          deliveryStatus: inShop ? 'not_sent' : o.deliveryStatus,
          courier: gone || inShop ? null : courierName,
          trackingNumber: gone || inShop ? null : (s?.trackingNumber ?? null),
          trackingUrl: !gone && !inShop && s?.publicTrackingToken ? `${web}/s/${s.publicTrackingToken}` : null,
          ...(gone
            ? { parcel: s.status === 'cancelled' ? `The ${courierName} parcel was cancelled: nothing is on its way and there is no tracking. Say so; never say the order is confirmed with ${courierName}.` : `The send to ${courierName} did not go through: no parcel exists and there is no tracking yet; the order waits for the shop to send it. Never say it is confirmed with ${courierName}.` }
            : inShop
              ? { parcel: 'The order is being prepared: it has not left the shop yet and there is no tracking. Say so; never say it is on its way or with the courier.' }
              : {}),
          lastEvent: e && !inShop ? { at: aiDateTime(e.at), label: shipmentEventLabel(e), location: e.location ?? null } : null,
          // journey J08v-4: what is left to pay = the shared « reste à encaisser » of the order pages (0 once cancelled / returned)
          ...(mine ? { total: o.total, leftToPay: orderRemaining(o) } : {}),
          // UX-081 (« je n'ai pas le détail de son contenu… j'ai besoin du produit et de la quantité »): what the order holds, and for
          // an order of this conversation where it goes — so a change (create_order with replacesOrder) needs nothing asked again
          ...(mine ? { items: o.items.map((i) => ({ productId: i.productId, ...(i.variantId ? { variantId: i.variantId } : {}), name: i.variantName ? `${i.productName} — ${i.variantName}` : i.productName, quantity: i.quantity })) } : {}),
          ...(here ? { delivery: { clientName: o.clientName, clientPhone: o.clientPhone, wilayaId: o.wilayaId, wilaya: o.wilaya?.nameFr ?? null, communeName: o.communeText ?? o.commune?.nameFr ?? null, address: o.address, isStopdesk: o.isStopdesk } } : {}),
          ...(mine ? { changeable, ...(changeable ? { toChange: `create_order with replacesOrder=${o.number} and the new values only (the rest of the order is kept)` } : {}) } : {}),
          orderedAt: aiDateTime(o.orderedAt),
        };
      }),
    };
  }

  /** UX-082: every item of the call is a service of the agent's catalogue (no stock tracking) — an order that is not delivered. */
  private async servicesOnly(args: Record<string, unknown>, ctx: ToolRunContext): Promise<boolean> {
    const ids = Array.isArray(args.items) ? [...new Set((args.items as { productId?: unknown }[]).map((i) => (i && typeof i.productId === 'string' ? i.productId : '')))] : [];
    if (!ids.length || ids.some((id) => !id) || typeof this.catalogue.byIds !== 'function') return false;
    const found = await this.catalogue.byIds(ctx.agent, ids);
    return found.length === ids.length && found.every((p) => p.stock === null);
  }

  /**
   * The customer's own orders: those of their client record and those placed in this very conversation. Houssem live 23/11 UX-081: a
   * customer who orders with another phone number gets another client record, and the orders placed earlier in the same thread
   * (CMD-1011) were « not found » — no status, no cancellation, no change.
   */
  private ownOrders(ctx: Pick<ToolRunContext, 'clientId' | 'conversationId'>): Prisma.OrderWhereInput[] {
    return [...(ctx.clientId ? [{ clientId: ctx.clientId }] : []), ...(ctx.conversationId ? [{ conversationId: ctx.conversationId }] : [])];
  }

  /**
   * PV-DJABER-01 R5 / D4 (29/11): the recap the platform sends opens the conversation's cart (`context.cart` = { items, recapShownAt,
   * orderId: null }) — read by Inbox › Commande « Panier en cours » / « Abandonné » and by the 1 h reminder (CDC §6.3.1). It was never
   * written (only closed by the order): both filters stayed empty. One atomic jsonb_set, the rest of the context untouched.
   */
  private async markCart(result: ToolResult, ctx: ToolRunContext): Promise<void> {
    const r = result as { recapToShow?: unknown; recap?: { items?: unknown[] } } | null;
    if (ctx.dryRun || !ctx.conversationId || r?.recapToShow !== true) return;
    const now = new Date().toISOString();
    const cart = { items: Array.isArray(r.recap?.items) ? r.recap.items.length : 1, recapShownAt: now, orderId: null, updatedAt: now };
    await prisma.$executeRaw`UPDATE "Conversation" SET "context" = jsonb_set(COALESCE("context", '{}'::jsonb), '{cart}', ${JSON.stringify(cart)}::jsonb) WHERE "id" = ${ctx.conversationId}::uuid AND "workspaceId" = ${ctx.workspaceId}::uuid`;
  }

  /** client row 89 (02/12): the customer refused the recap — the conversation's cart is closed (no « Panier en cours », no 1 h reminder). */
  private async closeCart(ctx: ToolRunContext): Promise<void> {
    if (ctx.dryRun || !ctx.conversationId) return;
    const closed = JSON.stringify({ items: 0, orderId: null, updatedAt: new Date().toISOString() });
    await prisma.$executeRaw`UPDATE "Conversation" SET "context" = jsonb_set("context", '{cart}', ("context"->'cart') || ${closed}::jsonb) WHERE "id" = ${ctx.conversationId}::uuid AND "workspaceId" = ${ctx.workspaceId}::uuid AND jsonb_typeof("context"->'cart') = 'object'`;
  }

  /**
   * PV-DJABER-01 R8 (Houssem retest 16:14: the agent suggested nothing unless asked): after the order, the server offers ONE
   * complementary product of a CROSS-SELL rule of an ordered product (CDC §6.6.1 « Cross-sell — après sélection ») — active, in
   * stock (or sold beyond stock), not in the order, not suggested before (shop option `suggestionCount`).
   */
  private async crossSellAfterOrder(ctx: ToolRunContext, productIds: string[]): Promise<{ suggest: { id: string; sourceId: string; name: string; price: number } } | Record<string, never>> {
    if ((ctx.agent.capabilities as { crossSell?: boolean } | null)?.crossSell === false) return {};
    // (called before the order is stored: « the last order » is the one before it — what was suggested for this order is not offered again with it)
    const { offered } = await this.suggestedBefore(ctx);
    if (offered.size >= RECOMMENDATIONS_PER_CONVERSATION_MAX) return {};
    for (const id of [...new Set(productIds)]) {
      const p = await this.oneProduct(ctx.agent, id, true);
      for (const a of p?.also ?? []) {
        if (a.type === 'up_sell' || productIds.includes(a.id) || offered.has(a.id)) continue;
        const rec = await this.oneProduct(ctx.agent, a.id, false);
        const inStock = !!rec && (rec.stock === null || rec.stock > 0 || rec.sellOutOfStock || rec.variants.some((v) => v.stock > 0));
        // UX-139: the price it is sold at (its variants'), with the stock left after the unconfirmed orders
        if (inStock) return { suggest: { id: a.id, sourceId: id, name: a.name, price: sellingPrice(rec) } };
      }
    }
    return {};
  }

  /**
   * Every product already suggested in this conversation: the server's own offers (pack at the recap, cross-sell after the order) and the
   * REC-03 impressions (retest 16:23, QA Test 2: the bag the agent had already proposed — and the customer declined — was offered again
   * after the order). At most 3 different ones (CDC §6.6.2) over the period the shop chose — option `suggestionCount` (client row 86, owner
   * decision 21/12/2026: « per conversation » left a regular customer without any suggestion for ever, a Messenger conversation has no end).
   * `offered`: every product that counts; `suggested`: the same without the packs of the recaps, whose own memory is `packOffer`.
   */
  private async suggestedBefore(ctx: ToolRunContext): Promise<{ offered: Set<string>; suggested: Set<string>; lastOrder: LastOrder }> {
    const lastOrder = await this.lastOrderOf(ctx);
    const since = suggestionsSince(optionsOf(ctx).suggestionCount, lastOrder);
    const history = historySuggestions(ctx.orderHistory, since, lastOrder);
    const offered = new Set([...history.suggested, ...history.packs]);
    const suggested = new Set(history.suggested);
    if (ctx.conversationId && !ctx.dryRun) {
      const shown = await prisma.recommendationEvent.findMany({ where: { conversationId: ctx.conversationId, kind: 'impression', ...(since ? { at: { gte: since } } : {}), recommendation: { type: { not: 'bundle' } } }, select: { recommendation: { select: { recommendedId: true } } } });
      for (const e of shown) for (const set of [offered, suggested]) set.add(e.recommendation.recommendedId);
    }
    return { offered, suggested, lastOrder };
  }

  /** The latest order of this conversation that is not cancelled (a dry run stores none: the ones its session simulated). */
  private async lastOrderOf(ctx: ToolRunContext): Promise<LastOrder> {
    if (!ctx.conversationId || ctx.dryRun) return lastOrderIn(ctx.orderHistory);
    const order = await prisma.order.findFirst({ where: { conversationId: ctx.conversationId, status: { not: 'cancelled' } }, orderBy: { createdAt: 'desc' }, select: { number: true, createdAt: true } });
    return order ? { number: order.number, at: order.createdAt } : null;
  }

  /**
   * Whether a pack was offered already — shop option `packOffer` (owner decision 21/12/2026): `per_draft` (the default) = its product was
   * offered by a recap of the last 2 hours, as before; `per_order` = this pack was offered since the last order of the conversation.
   */
  private async packSeen(ctx: ToolRunContext, lastOrder: LastOrder): Promise<(c: { sourceId: string; addId: string }) => boolean> {
    if (optionsOf(ctx).packOffer === 'per_draft') {
      const products = new Set(historyPacks(ctx.orderHistory).map((p) => p.id));
      return (c) => products.has(c.addId);
    }
    const since = lastOrder?.at ?? null;
    const keys = new Set(historyPacks(ctx.orderHistory, since).map((p) => p.key));
    if (ctx.conversationId && !ctx.dryRun) {
      const shown = await prisma.recommendationEvent.findMany({ where: { conversationId: ctx.conversationId, kind: 'impression', ...(since ? { at: { gte: since } } : {}), recommendation: { type: 'bundle' } }, select: { recommendation: { select: { productId: true, recommendedId: true } } } });
      for (const { recommendation: r } of shown) keys.add(packKey(r.productId, r.recommendedId));
    }
    return (c) => keys.has(packKey(c.addId, c.sourceId));
  }

  /**
   * R8 (PV-DJABER-02, CDC §6.6.1 « pack à prix réduit — au récapitulatif »): the packs of the agent's products for this order — what they take
   * off, and the one product a recap may offer to complete a pack: in stock (or sold beyond it), not suggested before (options `suggestionCount`, `packOffer`).
   */
  private async packTerms(ctx: ToolRunContext, items: CreateOrderRequest['items']): Promise<{ discount: number; names: string[]; offer: () => Promise<PackOffer | null> }> {
    const rules = typeof this.catalogue.packsFor === 'function' ? await this.catalogue.packsFor(ctx.agent, [...new Set(items.map((i) => i.productId))]) : [];
    const { discount, packs } = packsOf(items, rules);
    // Houssem 31/12: the customer is told which pack — the name the merchant gave it, else its two products, the one of the order first
    const order = items.map((i) => i.productId);
    const nameOf = (r: (typeof rules)[number]) => r.name || (order.indexOf(r.product.id) <= order.indexOf(r.recommended.id) || order.indexOf(r.recommended.id) < 0 ? `${r.product.name} + ${r.recommended.name}` : `${r.recommended.name} + ${r.product.name}`);
    const names = packs.flatMap((k) => rules.filter((r) => r.id === k.id).map(nameOf));
    const offer = async (): Promise<PackOffer | null> => {
      if (ctx.packLeft || (ctx.agent.capabilities as { crossSell?: boolean } | null)?.crossSell === false) return null;
      const candidates = packsToOffer(items, rules);
      if (!candidates.length) return null;
      const { offered, suggested, lastOrder } = await this.suggestedBefore(ctx);
      if (offered.size >= RECOMMENDATIONS_PER_CONVERSATION_MAX) return null;
      const seen = await this.packSeen(ctx, lastOrder);
      for (const c of candidates) {
        if (suggested.has(c.addId) || seen(c)) continue;
        const rec = await this.oneProduct(ctx.agent, c.addId, false);
        const inStock = !!rec && (rec.stock === null || rec.stock > 0 || rec.sellOutOfStock || rec.variants.some((v) => v.stock > 0));
        if (!rec || !inStock) continue;
        const was = sellingPrice(rec);
        // what the order would really lose with one unit of it
        const off = packsOf([...items, { productId: rec.id, quantity: 1, unitPrice: was }], rules).discount - discount;
        if (off > 0 && off < was) {
          const rule = rules.find((r) => r.id === c.rule.id);
          const source = items.find((i) => i.productId === c.sourceId)?.name ?? (c.rule.productId === c.sourceId ? rule?.product.name : rule?.recommended.name);
          const pack = rule?.name || (source ? `${source} + ${rec.name}` : null);
          return { id: rec.id, sourceId: c.sourceId, name: rec.name, price: was - off, was, discount: off, ...(pack ? { pack } : {}) };
        }
      }
      return null;
    };
    return { discount, names, offer };
  }

  /** Houssem 31/12: the packs of the order placed, named by their two products — the order message names them on its discount line. */
  private async packNamesOf(ctx: ToolRunContext, r: CreateOrderRequest): Promise<{ packNames?: string[] }> {
    if (!r.discount) return {};
    const { names } = await this.packTerms(ctx, r.items);
    return names.length ? { packNames: names } : {};
  }

  /** PV-DJABER-01 R2: the units of this product / variant held by the customer's latest order that can still be changed (`new`, not sent). */
  private async heldByOwnOrder(ctx: ToolRunContext, productId: string, variantId: string | null): Promise<{ number: string; quantity: number } | null> {
    const own = this.ownOrders(ctx);
    if (ctx.dryRun || !own.length) return null;
    const order = await prisma.order.findFirst({
      where: { OR: own, status: 'new', deliveryStatus: 'not_sent', items: { some: { productId, variantId } } },
      orderBy: { orderedAt: 'desc' },
      select: { number: true, items: { where: { productId, variantId }, select: { quantity: true } } },
    });
    const quantity = order?.items.reduce((n, i) => n + i.quantity, 0) ?? 0;
    return order && quantity > 0 ? { number: order.number, quantity } : null;
  }

  /**
   * Remark R2 (02/12, « dirli 6 » ⇒ « غير متوفر حاليًا » while the customer's own order held every unit): the products of the customer's latest
   * order that can still be changed, with the most of each a change of that order can hold (free stock + its own units). Tracked products
   * that are not sold beyond their stock only (the others have no maximum).
   */
  async ownOrderLimits(ctx: Pick<ToolRunContext, 'clientId' | 'conversationId' | 'dryRun'>, stock: readonly CatalogueStock[]): Promise<OwnOrderLimit[]> {
    const own = this.ownOrders(ctx);
    if (ctx.dryRun || !own.length || !stock.length) return [];
    const order = await prisma.order.findFirst({ where: { OR: own, status: 'new', deliveryStatus: 'not_sent' }, orderBy: { orderedAt: 'desc' }, select: { number: true, items: { select: { productId: true, variantId: true, productName: true, variantName: true, quantity: true } } } });
    const out = new Map<string, OwnOrderLimit>();
    for (const i of order?.items ?? []) {
      const p = i.productId ? stock.find((x) => x.id === i.productId) : undefined;
      if (!p || p.stock === null || p.sell) continue;
      const free = i.variantId ? p.variants.find((v) => v.id === i.variantId)?.stock : p.stock;
      if (free === undefined) continue;
      const key = `${i.productId}:${i.variantId ?? ''}`;
      const was = out.get(key);
      const held = (was?.held ?? 0) + i.quantity;
      out.set(key, { number: order!.number, productId: p.id, name: i.variantName ? `${i.productName} (${i.variantName})` : i.productName, held, max: Math.max(0, free) + held });
    }
    return [...out.values()];
  }

  /**
   * UX-081 (« je veux changer l'adresse de ma commande CMD-1011 » ⇒ handed to the team, then « j'ai besoin du produit et de la
   * quantité »): a `create_order` that replaces an order keeps what the call leaves out — the items of that order always; its name,
   * phone and delivery place only for an order placed in this very conversation (the recap shows them). `kept` = the personal
   * fields that are that order's own values: they were given for it, so they are never « not given by the customer ».
   */
  private async carriedOver(args: Record<string, unknown>, ctx: ToolRunContext): Promise<{ args: Record<string, unknown>; kept: Set<string> } | null> {
    const number = typeof args.replacesOrder === 'string' ? args.replacesOrder.trim() : '';
    const own = this.ownOrders(ctx);
    if (!number || ctx.dryRun || !own.length) return null;
    const old = await prisma.order.findFirst({ where: { OR: own, number: { equals: number, mode: 'insensitive' }, status: 'new', deliveryStatus: 'not_sent' }, include: { items: true, commune: { select: { nameFr: true } } } });
    if (!old) return null;
    const out: Record<string, unknown> = { ...args };
    const kept = new Set<string>();
    const blank = (k: string) => out[k] === undefined || out[k] === null || (typeof out[k] === 'string' && !(out[k] as string).trim());
    const same = (a: unknown, b: unknown) => fold(String(a ?? '')) === fold(String(b ?? ''));
    if (!Array.isArray(out.items) || !out.items.length) out.items = old.items.map((i) => ({ productId: i.productId, ...(i.variantId ? { variantId: i.variantId } : {}), quantity: i.quantity }));
    if (!ctx.conversationId || old.conversationId !== ctx.conversationId) return { args: out, kept };
    if (blank('clientName')) out.clientName = old.clientName;
    if (same(out.clientName, old.clientName)) kept.add('clientName');
    if (blank('clientPhone')) out.clientPhone = old.clientPhone;
    if (normalizePhoneDz(String(out.clientPhone)) === normalizePhoneDz(old.clientPhone)) kept.add('clientPhone');
    if (blank('secondPhone') && old.clientPhone2 && kept.has('clientPhone')) out.secondPhone = old.clientPhone2;
    // the delivery place: the wilaya stays unless another one is given; the commune stays in the same wilaya; the address in the same commune
    if (blank('wilayaId') && old.wilayaId) out.wilayaId = old.wilayaId;
    if (!old.wilayaId || Number(out.wilayaId) !== old.wilayaId) return { args: out, kept };
    kept.add('wilayaId');
    const oldCommune = old.communeText ?? old.commune?.nameFr ?? null;
    const placeGiven = !blank('address') || !blank('communeName');
    // the delivery mode stays unless the call says otherwise or gives a home address
    if (out.isStopdesk === undefined || out.isStopdesk === null) out.isStopdesk = placeGiven ? false : old.isStopdesk;
    if (out.isStopdesk === true && old.isStopdesk && blank('stopdeskId') && old.stopdeskId) out.stopdeskId = old.stopdeskId;
    if (blank('communeName') && oldCommune) out.communeName = oldCommune;
    if (out.isStopdesk !== true && blank('address') && old.address && same(out.communeName, oldCommune)) out.address = old.address;
    return { args: out, kept };
  }

  /** Validation, catalogue check and limits of `create_order` (04 §5, FL-02); the write itself is the `OrderTools` port. */
  async prepareOrder(args: Record<string, unknown>, ctx: ToolRunContext, placeFixed = false): Promise<{ ok: true; request: CreateOrderRequest; draft: string; core?: string; beyondStock?: { name: string; quantity: number }[]; beyondAll?: boolean; noDelivery?: boolean } | { ok: false; result: ToolResult }> {
    const fail = (result: ToolResult) => ({ ok: false as const, result });
    // journey retest R8-1 (17/11): a bare « oui » to the pending server recap confirms THAT recap — the order is the one the
    // server built for it (stored with the recap), whatever the confirming call left out (N5 T3: no commune, no address,
    // `customerConfirmed false` ⇒ « not given yet », no order, and an invented « problème technique »)
    const pending = this.pendingOrder(args, ctx);
    if (pending) args = pending;
    // UX-081: an order that replaces another one keeps what the customer does not change
    const carried = await this.carriedOver(args, ctx);
    if (carried) args = carried.args;
    const kept = carried?.kept ?? new Set<string>();
    // journey retest R11-1 (17/11): `items` sent as a JSON string or as code (F1b T3) is read into lines when it names the shop's
    // products without doubt — else a precise refusal naming the expected shape (never « the customer has not given items yet »)
    if (!pending && args.items !== undefined && args.items !== null && !(typeof args.items === 'string' && !args.items.trim())) {
      const read = itemsFromArg(args.items);
      if (!read) return fail(malformedItemsResult());
      if (read.normalized) {
        const items = await this.settledItems(read.items as ItemArg[], ctx);
        if (!items) return fail(malformedItemsResult());
        args = { ...args, items };
      }
    }
    // journey retest R1-5 (J04-6): a call made before the customer gave the fields (« create_order {} », no address, no
    // wilaya) is refused at once, before the catalogue reads, with every missing field — the model asks for the first one
    // Houssem live 23/11 UX-082 (client list L51: « Website Development » ⇒ a recap with « Livraison à domicile : 400 DA », the address and « à
    // payer à la livraison »): an order whose every item is a service (CAT-11: no stock tracking) is not delivered — no wilaya, commune,
    // address or delivery mode is needed or kept, no fee is added (wilayaId 0 here, null on the order)
    const noDelivery = await this.servicesOnly(args, ctx);
    if (noDelivery) args = { ...args, wilayaId: 0, isStopdesk: false, communeName: undefined, address: undefined, stopdeskId: undefined };
    const absent = absentFields(args, ctx.agent, noDelivery);
    // journey retest R2-4: a value the customer never wrote counts as absent — a phone that is in none of their messages
    // (« 0000000000 » before any number), a wilaya they never named (wilayaId 1 = Adrar after the phone) — refused at once
    // with the absent fields, and the model is told not to call create_order again in this turn
    const known = ctx.customerHistory !== undefined ? await this.knownPhones(ctx) : null;
    const typedPhone = typeof args.clientPhone === 'string' && args.clientPhone.trim() ? normalizePhoneDz(args.clientPhone) : null;
    if (known && typedPhone && kept.has('clientPhone')) known.add(typedPhone);
    const wilayaArg = Number(args.wilayaId);
    const place = Number.isInteger(wilayaArg) && wilayaArg >= 1 && wilayaArg <= WILAYA_COUNT ? await prisma.wilaya.findUnique({ where: { id: wilayaArg }, include: { communes: { select: { nameFr: true, nameAr: true } } } }) : null;
    const invented: string[] = [];
    // a wrong number the customer did type (« 05559876 ») keeps its own answer (re-asked with an example)
    const typedDigits = typedPhone ? typedPhone.replace(/\D/g, '').slice(-8) : '';
    if (known && typedPhone && !absent.includes('clientPhone') && !known.has(typedPhone) && !(ctx.customerHistory ?? '').replace(/\D/g, '').includes(typedDigits)) invented.push('clientPhone');
    if (place && ctx.customerHistory !== undefined && !kept.has('wilayaId') && !absent.includes('wilayaId') && !(await this.wilayaGiven(ctx, place, typeof args.communeName === 'string' ? args.communeName : null))) invented.push('wilayaId');
    // journey retest R3-3: a name the customer never wrote (« Client » with nothing else given) is refused with the rest — a
    // placeholder always, any other name when none of its words is in their messages or in the client record
    let typedName = typeof args.clientName === 'string' ? args.clientName.trim() : '';
    // journey retest R8-2 (17/11): « smiti وليد بوزيد » sent as « Walid Bouzid » — the name the customer wrote in the other
    // script is theirs: the server uses their own text (refused twice in F3, no recap was ever shown)
    if (typedName && !kept.has('clientName') && !absent.includes('clientName') && !isPlaceholderName(typedName) && ctx.customerHistory !== undefined && !(await this.nameKnown(ctx, typedName))) {
      const own = customerOwnName(typedName, ctx.customerHistory);
      if (own) {
        args = { ...args, clientName: own };
        typedName = own;
      }
    }
    if (typedName && !absent.includes('clientName') && (isPlaceholderName(typedName) || (!kept.has('clientName') && ctx.customerHistory !== undefined && !(await this.nameKnown(ctx, typedName))))) invented.unshift('clientName');
    // journey retest R3-3: a phone the customer did type but with the wrong length (« 05559876 ») is named in the same answer
    const badPhone = typedPhone && !invented.includes('clientPhone') && !absent.includes('clientPhone') && !isPhoneDz(typedPhone) ? 'clientPhone' : null;
    if (absent.length || invented.length) {
      const order = ['items', 'clientName', 'clientPhone', 'wilayaId', 'communeName', 'address'];
      const fields = order.filter((f) => absent.includes(f) || invented.includes(f) || f === badPhone);
      const shown = invented.map((f) => (f === 'clientPhone' ? `phone ${String(args.clientPhone)}` : f === 'clientName' ? `name « ${typedName} »` : `wilayaId ${wilayaArg}`));
      return fail({
        ok: false,
        error: { code: 'VALIDATION', field: fields[0]!, missing: true, fields, ...(invented.length ? { notGivenByCustomer: invented } : {}), ...(badPhone ? { invalid: [badPhone] } : {}), ...(EXAMPLES[fields[0]!] !== undefined ? { example: EXAMPLES[fields[0]!] } : {}) },
        say: `Not done: the customer has not given ${fields.filter((f) => f !== badPhone).join(', ')} yet${shown.length ? ` (${shown.join(', ')}: never written by the customer — never a default, a placeholder or a guess)` : ''}${badPhone ? `; the phone ${String(args.clientPhone)} they typed is not a valid number (10 digits, 05 / 06 / 07): ask it again with an example (0555123456)` : ''}. Ask for ${fields[0]} in one short question and do not call create_order again in this turn; call it only once the customer gave every required field.`,
      });
    }
    const a = OrderArgs.safeParse(args);
    if (!a.success) {
      const path = a.error.issues[0]?.path ?? [];
      const field = String(path[path.length - 1] ?? path[0] ?? 'items');
      return fail(invalid(path[0] === 'items' && path.length > 1 ? `items.${field}` : field, EXAMPLES[field]));
    }
    const d = a.data;
    if (!noDelivery && d.wilayaId < 1) return fail(invalid('wilayaId', EXAMPLES.wilayaId));
    // full-test 15/11 AI-CHAT-01: never an invented value (« Client », 0555000000) — ask the customer
    const ask = (field: string) => fail({ ok: false, error: { code: 'VALIDATION', field, missing: true, example: EXAMPLES[field] }, say: 'ask the customer for this value (one question); never invent it' });
    if (isPlaceholderName(d.clientName)) return ask('clientName');
    let phone = normalizePhoneDz(d.clientPhone);
    // journey re-run J04r-1 (18/11, Blocker): the last valid phone the customer gave wins — « 0661234567 » then « non, c'est 0770998877 »
    // ⇒ 0770998877 whatever number the model copied (a later message adding a second number keeps the first one as the main phone)
    const lastPhone = ctx.customerHistory !== undefined ? latestPhone(ctx.customerHistory) : null;
    if (lastPhone && !kept.has('clientPhone') && isPhoneDz(phone) && lastPhone !== phone && (!d.secondPhone || normalizePhoneDz(d.secondPhone) !== lastPhone) && known?.has(phone)) phone = lastPhone;
    // journey 16/11 J05-9: a number the customer never wrote (« 0500000000 », « 0000000000 » before any phone was given) is
    // asked for first, before the address and the other checks — the model used to get a format error and guess again
    if (!isPhoneDz(phone)) return fail(known && known.size === 0 ? { ok: false, error: { code: 'VALIDATION', field: 'clientPhone', missing: true, example: EXAMPLES.clientPhone }, say: 'ask the customer for this value (one question); never invent it' } : invalid('clientPhone', EXAMPLES.clientPhone));
    if (known && !known.has(phone)) return ask('clientPhone');
    // UX-137 (06/12): a number the customer typed only to look for an order (« je cherche ma commande, numero 0554… ») is the phone of
    // that order — another customer's here — never the phone of this one unless it is on their client record or an order being changed
    if (ctx.customerHistory !== undefined && !kept.has('clientPhone') && lookupOnlyPhones(ctx.customerHistory).has(phone)) {
      const record = ctx.clientId ? await prisma.client.findUnique({ where: { id: ctx.clientId }, select: { phone: true, phone2: true } }) : null;
      if (![record?.phone, record?.phone2].some((p) => p && normalizePhoneDz(p) === phone)) return ask('clientPhone');
    }
    let phone2 = d.secondPhone ? normalizePhoneDz(d.secondPhone) : null;
    if (phone2 && !isPhoneDz(phone2)) return fail(invalid('secondPhone', EXAMPLES.secondPhone));
    // journey retest R4-6: « Nadia Kaci, 0661234568 ou 0770998877 » — the other number is kept as the second phone (the model
    // asked which one to keep, then dropped 0770998877 without an answer), unless the customer said one replaces the other
    if (!phone2 && ctx.customerHistory !== undefined && phone2Field(ctx.agent)) phone2 = otherPhoneGiven(ctx.customerHistory, phone);
    // UX-104: a commune of another wilaya is a contradiction — asked once, never mixed (see communeOfOtherWilaya)
    // (the other wilayas are only read when the commune is not one of this wilaya)
    if (!noDelivery && place && d.communeName && !place.communes.some((c) => samePlace(c.nameFr, d.communeName!) || samePlace(c.nameAr, d.communeName!))) {
      const other = communeOfOtherWilaya(await prisma.commune.findMany({ select: { nameFr: true, nameAr: true, wilayaId: true } }), place.id, d.communeName);
      // the pair stands only when the customer, already asked about it, names the order's wilaya again in THIS message
      // (retest 26/11: the answer came back as « الجيد بزور » and the same pair went through)
      const saysWilaya = [place.nameFr, place.nameAr].some((n) => placeWritten(ctx.customerText ?? '', n));
      const asked = other !== null && (await this.placeConflictAsked(ctx, place.id, d.communeName));
      const confirmed = other !== null && saysWilaya && asked;
      if (other !== null && !confirmed) {
        const its = await prisma.wilaya.findUnique({ where: { id: other }, select: { nameFr: true, nameAr: true } });
        const own = its?.nameFr ?? 'another wilaya';
        // the customer names the commune's own wilaya in this message: that is the wilaya of the order
        // (tester 09:57: asked « quelle wilaya et quelle commune ? », the answer was « باب الزوار » alone — the commune they name, with
        // no word of the other wilaya, is in its own wilaya)
        const communeRow = (await prisma.commune.findMany({ where: { wilayaId: other }, select: { nameFr: true, nameAr: true } })).find((c) => samePlace(c.nameFr, d.communeName!) || samePlace(c.nameAr, d.communeName!));
        const saysCommune = asked && !saysWilaya && [d.communeName, communeRow?.nameFr, communeRow?.nameAr].some((n) => !!n && placeWritten(ctx.customerText ?? '', n));
        const named = (!!its && [its.nameFr, its.nameAr].some((n) => placeWritten(ctx.customerText ?? '', n))) || saysCommune;
        // …and the order is prepared with it at once (no extra turn for the customer)
        if (named && !placeFixed) return this.prepareOrder({ ...args, wilayaId: other }, ctx, true);
        return fail({
          ok: false,
          error: { code: 'VALIDATION', field: 'communeName', missing: true, placeConflict: { wilayaId: place.id, communeName: d.communeName, communeOfWilaya: own, communeOfWilayaId: other } },
          say: named
            ? `Not done: « ${d.communeName} » is a commune of ${own} and the customer has just written ${own}: call create_order again with wilayaId ${other} (${own}), not ${place.nameFr}.`
            : `Not done: « ${d.communeName} » is a commune of ${own}, not of ${place.nameFr}. Never mix an address of an earlier order with the wilaya of a delivery-price question, and never guess. Ask the customer one closed question: is this order delivered to ${d.communeName} in ${own}, or to ${place.nameFr} (then: which commune)? Do not confirm anything yet.`,
        });
      }
    }
    if (!noDelivery && !d.isStopdesk && (d.address ?? '').length < 10) return fail(invalid('address', EXAMPLES.address));
    // journey retest R2-2: « Adresse : Bab Ezzouar, Alger » — a home address that is only the commune / wilaya name
    if (!d.isStopdesk && place && placeOnlyAddress(d.address ?? '', [place.nameFr, place.nameAr, ...place.communes.flatMap((c) => [c.nameFr, c.nameAr]), ...(d.communeName ? [d.communeName] : [])], place.id))
      return fail({ ok: false, error: { code: 'VALIDATION', field: 'address', missing: true, example: EXAMPLES.address }, say: 'The address is only the commune / wilaya name: ask the customer for the street, the cité or building, or a landmark (one short question), or offer the stop-desk. No recap without it; do not call create_order again in this turn.' });
    const missing = noDelivery ? this.missingRequired({ ...d, isStopdesk: true }, ctx.agent) : this.missingRequired(d, ctx.agent);
    if (missing) return fail({ ok: false, error: { code: 'VALIDATION', field: missing, missing: true, ...(EXAMPLES[missing] !== undefined ? { example: EXAMPLES[missing] } : {}) }, say: 'ask the customer for this field (one question), then show the recap again' });

    // A9: the order it replaces must be this customer's and not confirmed by the shop yet; its units count as free here
    let replaces: CreateOrderRequest['replaces'] = null;
    const freed = new Map<string, number>();
    // full-test 15/11 AI-CHAT-16: in the playground, a TEST-n order of this session can be replaced (nothing is written)
    const simulatedOld = ctx.dryRun && d.replacesOrder ? simulatedOrders(ctx.orderHistory).find((o) => o.number.toLowerCase() === d.replacesOrder!.trim().toLowerCase()) : undefined;
    if (simulatedOld) replaces = { id: 'simulated', number: simulatedOld.number };
    else if (d.replacesOrder) {
      const mine = this.ownOrders(ctx);
      const old = mine.length ? await prisma.order.findFirst({ where: { OR: mine, number: { equals: d.replacesOrder.trim(), mode: 'insensitive' } }, include: { items: true } }) : null;
      if (!old || old.status === 'cancelled' || old.status === 'returned' || old.status === 'delivered' || old.deliveryStatus !== 'not_sent') return fail({ ok: false, error: { code: 'ORDER_NOT_REPLACEABLE', number: d.replacesOrder } });
      if (old.status !== 'new') return fail({ ok: false, error: { code: 'ORDER_CONFIRMED_BY_SELLER', number: old.number }, hint: 'handoff' });
      replaces = { id: old.id, number: old.number };
      for (const i of old.items) freed.set(`${i.productId}:${i.variantId ?? ''}`, (freed.get(`${i.productId}:${i.variantId ?? ''}`) ?? 0) + i.quantity);
    }

    const products = await this.catalogue.byIds(ctx.agent, d.items.map((i) => i.productId));
    // journey retest R8-4 (17/11): an invented product id (« 01a1e51f-4180-7000-8000-000000000000 ») with the exact id of one of
    // its variants stands for that variant's product (N6 T1: PRODUCT_NOT_AVAILABLE, then the same call with the right id)
    const notFound = d.items.filter((i) => !products.some((p) => p.id === i.productId));
    const owners = notFound.some((i) => i.variantId) && typeof this.catalogue.variantOwners === 'function' ? await this.catalogue.variantOwners(ctx.agent, notFound.map((i) => i.variantId).filter((x): x is string => !!x)) : new Map<string, string>();
    // journey retest R7-4: a mistyped id (one or two characters off) stands for its product — the server recap names it
    const fixed = await this.fixedIds(ctx.agent, notFound.filter((i) => !(i.variantId && owners.has(i.variantId))).map((i) => i.productId));
    for (const i of notFound) if (i.variantId && owners.has(i.variantId)) fixed.set(i.productId, owners.get(i.variantId)!);
    // journey retest R9-2 (17/11): one invented id left (no product of the shop, not one or two characters off a real one) stands for
    // the one in-scope product the customer named (N17 T1 « je veux 1 hijab soie » + an invented id ⇒ PRODUCT_NOT_AVAILABLE, then
    // the same call with the right id) — the server recap names it before anything is ordered
    const left = notFound.filter((i) => !fixed.has(i.productId));
    if (left.length === 1 && ctx.customerHistory !== undefined && typeof this.catalogue.namedInScope === 'function') {
      const named = await this.catalogue.namedInScope(ctx.agent, left[0]!.productId, ctx.customerHistory, products.map((p) => p.id));
      if (named) fixed.set(left[0]!.productId, named);
    }
    if (fixed.size) products.push(...(await this.catalogue.byIds(ctx.agent, [...new Set(fixed.values())].filter((id) => !products.some((p) => p.id === id)))));
    const by = new Map(products.map((p) => [p.id, p]));
    const items: CreateOrderRequest['items'] = [];
    const beyondStock: { name: string; quantity: number }[] = [];
    // journey retest R7-4 / R8-3: a variant id one or two characters off stands for its variant only when it is no variant of the
    // shop at all (an exact id is never moved to a neighbour)
    const unknownVariants = await this.unknownVariantIds(d.items.map((i) => i.variantId).filter((x): x is string => !!x && !products.some((p) => p.variants.some((v) => v.id === x))));
    for (const i of d.items) {
      const p = by.get(i.productId) ?? by.get(fixed.get(i.productId) ?? '');
      // AI-14: an archived / inactive product is dropped with a message, never ordered
      if (!p) return fail({ ok: false, error: { code: 'PRODUCT_NOT_AVAILABLE', productId: i.productId } });
      let v = p.hasVariants ? (p.variants.find((x) => x.id === i.variantId) ?? (i.variantId && unknownVariants.has(i.variantId) ? fixedVariant(p, i.variantId) : null)) : null;
      // journey retest R8-3 (17/11): the variant the customer named wins (« le sac à main cuir marron » sent with the id of Noir,
      // the product's first variant ⇒ recap « (Noir) »): the latest message naming exactly one variant of this product, when the
      // order has this product once
      if (p.hasVariants && ctx.customerHistory !== undefined && d.items.filter((x) => (by.get(x.productId) ?? by.get(fixed.get(x.productId) ?? ''))?.id === p.id).length === 1) {
        const named = namedVariant(p.variants, ctx.customerHistory);
        if (named && named.id !== v?.id) v = named;
      }
      if (p.hasVariants && !v) return fail({ ok: false, error: { code: 'VARIANT_REQUIRED', productId: p.id, availableVariants: p.variants.filter((x) => p.sellOutOfStock || x.stock > 0).map((x) => ({ id: x.id, name: x.name, price: x.price })) } });
      const stock = v ? v.stock : p.stock !== null && freed.size ? p.stock + (freed.get(`${p.id}:`) ?? 0) : p.stock;
      const free = stock === null ? null : v ? stock + (freed.get(`${p.id}:${v.id}`) ?? 0) : stock;
      // a product sold at zero stock (PV 22/10) is ordered whatever its stock
      if (free !== null && free < i.quantity && !p.sellOutOfStock) {
        // recette 09/11 (Badro): with variants, the answer gave the chosen variant's count only — it now gives the others
        // too and the total, so the model can offer to complete the order with another size / colour
        // remark R2 (02/12): the units missing are held by the customer's own order — the maximum of a change of that order
        const mine = replaces ? null : await this.heldByOwnOrder(ctx, p.id, v?.id ?? null);
        if (mine) {
          const upTo = Math.max(0, free) + mine.quantity;
          return fail({ ok: false, error: { code: 'ORDER_INSUFFICIENT_STOCK', productId: p.id, ...(v ? { variantId: v.id, variant: v.name } : {}), available: upTo, asChangeOf: mine.number, say: `The customer's own order ${mine.number} holds ${mine.quantity} of ${p.name}: it is NOT out of stock for them. For a change of that order the maximum is ${upTo} (its ${mine.quantity} included): say so${upTo >= i.quantity ? `, and call create_order again with replacesOrder=${mine.number}` : ` and offer ${upTo}`}.` } });
        }
        const others = v ? p.variants.filter((x) => x.id !== v.id && x.stock + (freed.get(`${p.id}:${x.id}`) ?? 0) > 0).map((x) => ({ variantId: x.id, name: x.name, price: x.price, available: x.stock + (freed.get(`${p.id}:${x.id}`) ?? 0) })) : [];
        return fail({
          ok: false,
          error: {
            code: 'ORDER_INSUFFICIENT_STOCK',
            productId: p.id,
            ...(v ? { variantId: v.id, variant: v.name } : {}),
            available: free,
            ...(v ? { otherVariants: others, availableAllVariants: free + others.reduce((n, x) => n + x.available, 0) } : {}),
            // journey retest R7-4: `available` 0 is « out of stock », not a quantity to offer (N5c: create_order on the Parfum Oud)
            // journey retest R10-2 (17/11): « Je vous ai bien noté … le Coffret est disponible si vous voulez autre chose » (no
            // refusal said, no question) — the « oui » that followed had nothing to answer
            say: free <= 0 && !others.length ? `Out of stock: nothing is ordered and nothing is noted. Say plainly in one sentence that ${p.name} cannot be ordered now (out of stock) — never « noté », « enregistré » or a request to confirm — then ask in one question whether they want instead an in-stock product of the same CATEGORY (or one of its ALSO products), naming it — none ⇒ name no product and ask whether they would like to see other products. Never order this one.` : v ? 'offer `available` of this variant; when the customer wants more, offer to complete with otherVariants (their available quantities), never more than availableAllVariants in total' : 'offer `available`',
          },
        });
      }
      if (free !== null && free < i.quantity && p.sellOutOfStock) beyondStock.push({ name: v ? `${p.name} ${v.name}` : p.name, quantity: i.quantity - Math.max(0, free) });
      items.push({ productId: p.id, variantId: v?.id ?? null, quantity: i.quantity, name: p.name, variant: v?.name ?? null, unitPrice: v ? v.price : p.price });
    }
    const subtotal = items.reduce((n, i) => n + i.unitPrice * i.quantity, 0);
    const quantity = items.reduce((n, i) => n + i.quantity, 0);
    // PV 28/10: an empty limit is no limit (the agent page shows ∞); it used to mean 10 units / 50 000 DA
    const maxQty = ctx.agent.maxQtyPerOrder ?? null;
    const maxAmount = ctx.agent.maxAmountPerOrder ?? null;
    // R8: the packs of the order; as the orders module, the free-delivery threshold is read on the amount after the discount
    const packs = await this.packTerms(ctx, items);
    const net = subtotal - packs.discount;
    const quote: ToolResult = noDelivery ? { ok: true, fee: 0, wilayaName: '' } : await this.quote({ wilayaId: d.wilayaId, isStopdesk: d.isStopdesk, subtotal: net });
    if (quote.ok === false) return fail(quote);
    const deliveryFee = Number(quote.fee ?? 0);
    // no order, no error code: the turn is handed to the team (statusDetail=order_limits)
    // journey re-run J03r-1 (18/11, Major): the server hands off itself (`forcedHandoff`) — the model re-sent the call with the maximum
    // (« 6 tapis » ⇒ `create_order {5}` ⇒ a recap of 5) instead of handing off; which limit was hit is named for the limit sentence
    const overQty = maxQty !== null && quantity > maxQty;
    if (overQty || (maxAmount !== null && net + deliveryFee > maxAmount))
      return fail({ ok: false, hint: 'order_limit', limit: overQty ? 'quantity' : 'amount', maxQty, maxAmount, quantity, total: net + deliveryFee, say: 'Above the shop order limit: nothing is ordered and no other quantity is offered — the conversation goes to the team.' });
    // journey retest R11-4 (17/11): the address is stored (and shown) without the commune / wilaya it starts or ends with — the recap
    // adds them back as « street, commune, wilaya » (N21 T4 « البليدة، بوفاريك، حي الورود رقم 12 » was shown and stored wilaya first)
    const communeRow = place && d.communeName ? place.communes.find((c) => samePlace(c.nameFr, d.communeName!) || samePlace(c.nameAr, d.communeName!)) : undefined;
    const placeNames = [place?.nameFr, place?.nameAr, d.communeName, communeRow?.nameFr, communeRow?.nameAr];
    let street = noDelivery ? null : d.address ? withoutPlaceSegments(d.address, placeNames) || d.address : null;
    // journey retest R13-3 (18/11): a street the model translated (« Cité 1000 logements, immeuble 5 » for « حي 1000 مسكن عمارة 5 ») is
    // the customer's own words — as the name (R8-2)
    if (street && ctx.customerHistory !== undefined) street = customerOwnStreet(street, ctx.customerHistory, placeNames) ?? street;
    const request: CreateOrderRequest = { clientName: d.clientName, clientPhone: phone, secondPhone: phone2, wilayaId: d.wilayaId, communeName: d.communeName || null, address: street, isStopdesk: d.isStopdesk, stopdeskId: d.stopdeskId || null, notes: d.notes || null, items, subtotal, ...(packs.discount ? { discount: packs.discount } : {}), deliveryFee, total: net + deliveryFee, replaces };
    // full-test 15/11 AI-CHAT-01 (Blocker): the order exists only after the customer said yes, in a later message, to the
    // recap the server sent — the model's `customerConfirmed` is never enough on its own
    let draft = draftKey(request);
    const core = coreKey(request);
    // journey 16/11 J03-10 (Blocker): the confirming call rewrote the address (« …, El Eulma, Sétif »), so the content key
    // differed and the customer's « oui » got the same recap again, in a loop (5 confirmed recaps out of 7 lost). The latest
    // recap of the conversation with the same core is the one being confirmed — whatever the wording of the name / commune /
    // address, unless the customer's own message of this turn brings the new words; the order then keeps the recap's wording.
    const latestAny = latestRecap(ctx.orderHistory);
    const latest = hasDraft(ctx.orderHistory, draft) ? null : latestAny;
    if (latest?.core === core && latest.wording && !wordingChangedNow(latest.wording, request, ctx.customerText)) {
      Object.assign(request, { clientName: latest.wording.clientName, secondPhone: latest.wording.secondPhone, communeName: latest.wording.communeName, address: latest.wording.address });
      draft = latest.draft;
    } else if (!latest && latestAny?.draft === draft && latestAny.wording) {
      // journey retest R11-4: the same draft (the call's wording differs only in case / spacing, or by the commune / wilaya the
      // address started or ended with) keeps the recap's wording, as the customer read it
      Object.assign(request, { clientName: latestAny.wording.clientName, secondPhone: latestAny.wording.secondPhone, communeName: latestAny.wording.communeName, address: latestAny.wording.address });
    }
    // full-test 15/11 proposal 4: one order per confirmed recap — never a second one in the same turn, never the same
    // content again in a later turn (C06: TEST-2998 then TEST-2283 on « oui c'est bon »)
    const placedNow = await this.placedThisRun(ctx);
    if (placedNow) return fail({ ok: false, error: { code: 'ORDER_ALREADY_PLACED', number: placedNow }, say: 'An order was already placed in this turn: confirm that one to the customer, never create another one now.' });
    const before = await this.stillOpen(ctx, orderedBefore(ctx.orderHistory, draft, Date.now(), core, { anotherAsked: anotherOrderAsked(ctx.customerText) }));
    if (before) return fail({ ok: false, error: { code: 'ORDER_ALREADY_PLACED', number: before }, say: `This order (same phone, wilaya and items) was already placed as ${before}: confirm it to the customer. To change its name or address, call create_order with replacesOrder=${before}. Create another order only when the customer clearly asks for an additional one.` });
    // client list L45 remark (Houssem 23/11): « Une partie de la commande … » for an order whose every unit is beyond the stock
    const beyondAll = beyondStock.length === items.length && beyondStock.every((b, k) => b.quantity >= items[k]!.quantity);
    const recap = {
      items: items.map((i) => ({ name: i.name, variant: i.variant, quantity: i.quantity, unitPrice: i.unitPrice })),
      // J03-10: the wording of the request (the confirmed recap's, when the call only reworded it)
      subtotal, ...(packs.discount ? { discount: packs.discount, ...(packs.names.length ? { packNames: packs.names } : {}) } : {}), deliveryFee, total: net + deliveryFee, clientName: request.clientName, clientPhone: phone, ...(request.secondPhone ? { secondPhone: request.secondPhone } : {}),
      wilaya: String(quote.wilayaName ?? ''), communeName: request.communeName, address: request.address, isStopdesk: d.isStopdesk,
      // journey retest R2-7: the Arabic recap writes the wilaya (and a commune of the list) in Arabic script
      ...(place?.nameAr ? { wilayaAr: place.nameAr } : {}),
      ...(communeAr(place?.communes ?? [], request.communeName) ? { communeAr: communeAr(place?.communes ?? [], request.communeName) } : {}),
      ...(replaces ? { replaces: replaces.number } : {}),
      ...(beyondStock.length ? { beyondStock } : {}),
      ...(beyondAll ? { beyondAll: true } : {}),
      ...(noDelivery ? { noDelivery: true } : {}),
    };
    // journey retest R4-3 (Critical): only a SERVER recap of an earlier turn (its CONFIRMATION_REQUIRED draft, or the latest
    // recap with the same core, J03-10) can be confirmed. The J04-4 rule « the AI's previous message showed the phone, the total
    // and the products » let a product suggestion that repeated the customer's details (« Voulez-vous plutôt le Coffret cadeau
    // Aïd à 24990 DA ? », free delivery: total = price) count as a recap: « oui » placed TEST-8513 without any recap shown.
    // Since R1-6 every recap is the server's, sent from the first call: this call returns it.
    // journey retest R8-1: the order this recap stands for, as the server built it — a « oui » to it places exactly this
    const draftOrder: DraftOrder = { clientName: request.clientName, clientPhone: request.clientPhone, secondPhone: request.secondPhone ?? null, wilayaId: request.wilayaId, communeName: request.communeName, address: request.address, isStopdesk: request.isStopdesk, stopdeskId: request.stopdeskId, notes: request.notes, items: request.items.map((i) => ({ productId: i.productId, variantId: i.variantId, quantity: i.quantity })), replacesOrder: d.replacesOrder?.trim() || null };
    if (!hasDraft(ctx.orderHistory, draft)) {
      const packOffer = await packs.offer();
      // PV-DJABER-03 D6 / D9: the delivery-company question, once per order, as one line of this recap
      const courierChoice = noDelivery ? [] : await this.courierQuestion(ctx, d);
      // journey retest R1-6 / R1-7: `recapToShow` — the platform sends this recap to the customer in their language (the
      // reply never replaces it — journey retest R4-3)
      return fail({ ok: false, error: { code: 'CONFIRMATION_REQUIRED', draft, core }, recap: { ...recap, ...(packOffer ? { packOffer } : {}), ...(courierChoice.length ? { courierChoice } : {}) }, recapToShow: true, draftOrder, say: `Nothing is ordered yet. The platform sends this recap to the customer right after your reply, as given (items with their catalogue names, quantities, prices, delivery mode and fee, total, name, phone, address) with the request to answer yes: write no recap of your own — "reply" only answers anything else the customer asked in this message, in one short sentence, or stays empty. Do not call create_order again in this turn: call it with the same values when the customer answers yes in their next message.${courierChoice.length ? ' The recap also asks the customer, once, which delivery company they prefer: never ask it yourself and never ask it again.' : ''}` });
    }
    // R8: « non » / « sans le pack » answered the offer of that recap — nothing is dropped, the order is asked again as it was
    if (ctx.packLeft) return fail({ ok: false, error: { code: 'CONFIRMATION_REQUIRED', draft, core }, recap: { ...recap, packLeft: true }, recapToShow: true, draftOrder, say: 'Nothing is ordered yet. The customer does not want the pack: the platform sends the recap again without it, with the request to answer yes. Write nothing about the pack. Do not call create_order again in this turn.' });
    // PV-DJABER-03 D6: a message that only names a delivery company answers the recap's question, never the order
    const said = courierNameOnly(ctx.orderHistory, ctx.customerText) ? 'unclear' : confirmation(ctx.customerText ?? '');
    if (said === 'no') return fail({ ok: false, error: { code: 'CONFIRMATION_REFUSED', draft, core }, say: 'The customer did not confirm this recap: nothing is ordered. Ask what they want to change (or whether they still want to order).' });
    // Houssem live 23/11 (H-07 13:21–13:24): the recap shown a few messages earlier was never shown again — « donne moi le recap » got
    // « le récapitulatif juste au-dessus » then « il arrive juste après », and nothing came. When the AI's last message is not that recap,
    // the platform sends it again
    if (said === 'unclear' && (ctx.recapShownLast === false || (!!latestAny && latestAny.draft !== draft)))
      return fail({ ok: false, error: { code: 'CONFIRMATION_REQUIRED', draft, core }, recap, recapToShow: true, draftOrder, say: 'Nothing is ordered yet. The platform sends this recap to the customer again right after your reply, with the request to answer yes: write no recap of your own — "reply" only answers anything else the customer asked in this message, in one short sentence, or stays empty. Do not call create_order again in this turn.' });
    if (said === 'unclear') return fail({ ok: false, error: { code: 'CONFIRMATION_REQUIRED', draft, core }, recap, draftOrder, say: 'The customer has not clearly confirmed this recap yet: nothing is ordered. Answer their message, then ask them to reply « oui » to confirm the order (or say what to change).' });
    // 04 §21: `phoneConfirmed` counts only once the tool asked the customer to re-confirm this number
    if (d.phoneConfirmed && phoneCheckAsked(ctx.orderHistory, phone)) request.phoneConfirmed = true;
    // PV-DJABER-03 D6: the company the customer named in answer to the recap's question (their own words — never a model argument)
    const preferred = noDelivery ? null : this.customerCourier(ctx, d.isStopdesk);
    if (preferred) request.preferredCourierId = preferred.id;
    return { ok: true, request, draft, core, ...(beyondStock.length ? { beyondStock } : {}), ...(beyondAll ? { beyondAll: true } : {}), ...(noDelivery ? { noDelivery: true } : {}) };
  }

  /**
   * PV-DJABER-03 D6 / D9 (owner decision 22/12/2026): the delivery companies the first recap of an order asks the customer to choose
   * from — when the shop option `courierQuestion` applies to the order's delivery mode, the shop has two companies or more that serve
   * it, and the question was not asked yet for this order (once, « sans insister »). Empty: no question.
   */
  private async courierQuestion(ctx: ToolRunContext, d: { wilayaId: number; isStopdesk: boolean }): Promise<CourierCompany[]> {
    const option = optionsOf(ctx).courierQuestion;
    if (typeof this.orders?.courierCompanies !== 'function' || !courierQuestionApplies(option, d.isStopdesk) || courierQuestionAsked(ctx.orderHistory)) return [];
    return this.orders.courierCompanies({ option, wilayaId: d.wilayaId, isStopdesk: d.isStopdesk }).catch(() => []);
  }

  /**
   * PV-DJABER-03 D6: the company the customer chose — the last of their messages written since the recap asked that names a company:
   * exactly one of the companies asked, with no « pas » before it. No answer, « n'importe », another name ⇒ null (the team chooses).
   * Read only for a delivery mode the shop asks the question for (D9: an order changed to a home delivery after the question takes
   * the cheapest company, as every home delivery under « office »).
   */
  private customerCourier(ctx: ToolRunContext, isStopdesk: boolean): CourierCompany | null {
    const asked = courierQuestionApplies(optionsOf(ctx).courierQuestion, isStopdesk) ? courierQuestionAsked(ctx.orderHistory) : null;
    if (!asked) return null;
    const since = (ctx.customerSaid ?? []).filter((m) => m.at.getTime() > asked.at.getTime()).map((m) => m.text);
    return courierChoiceIn([...since, ...(ctx.customerText ? [ctx.customerText] : [])], asked.companies);
  }

  /**
   * journey retest R8-1: the arguments of the order the pending server recap stands for, when the customer's message only says
   * yes to it (`bareYes`) and the model's confirming call is incomplete (a required field absent) — else null (the call is
   * judged as it is: a complete call keeps the J03-10 core match, a change of the customer gets a new recap). Never once that
   * recap (or an order after it) was placed.
   */
  private pendingOrder(args: Record<string, unknown>, ctx: ToolRunContext): Record<string, unknown> | null {
    if (ctx.customerText === undefined || !absentFields(args, ctx.agent).length) return null;
    const latest = latestRecap(ctx.orderHistory);
    if (!latest?.order || !bareYes(ctx.customerText, latest.shown)) return null;
    if (orderedBefore(ctx.orderHistory, latest.draft, Date.now(), latest.core ?? undefined)) return null;
    if ((ctx.orderHistory ?? []).some((h) => (h.name ?? 'create_order') === 'create_order' && (h.result as { ok?: unknown } | null)?.ok === true && h.at.getTime() > latest.at.getTime())) return null;
    return storedOrderArgs(latest.order, args.phoneConfirmed === true);
  }

  /**
   * journey retest R11-1: the lines of a malformed `items` value with one product id each — a line whose `productId` held several ids
   * (« "A".replace("A","B") ») keeps the one that is a product of the agent's scope, or the one its variant belongs to; none of them a
   * product ⇒ the first (the variant / named-product fallbacks of create_order apply); two products left ⇒ null (not read without doubt).
   */
  private async settledItems(lines: ItemArg[], ctx: ToolRunContext): Promise<{ productId: string; variantId?: string; quantity: number }[] | null> {
    const out: { productId: string; variantId?: string; quantity: number }[] = [];
    for (const l of lines) {
      let productId = l.productId;
      if (l.candidates.length > 1) {
        const found = await this.catalogue.byIds(ctx.agent, l.candidates);
        const owner = l.variantId ? found.filter((p) => p.variants.some((v) => v.id === l.variantId)) : [];
        if (found.length === 1) productId = found[0]!.id;
        else if (owner.length === 1) productId = owner[0]!.id;
        else if (found.length > 1) return null;
      }
      if (!productId && !l.variantId) return null;
      out.push({ productId: productId || l.variantId!, ...(l.variantId ? { variantId: l.variantId } : {}), quantity: l.quantity });
    }
    return out;
  }

  /** journey retest R8-3: the variant ids that are no variant of the shop at all (a fake catalogue in tests: all of them). */
  private async unknownVariantIds(ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    if (typeof this.catalogue.knownVariantIds !== 'function') return new Set(ids);
    const known = await this.catalogue.knownVariantIds(ids);
    return new Set(ids.filter((id) => !known.has(id)));
  }

  /** journey retest R2-4: the customer named this wilaya (or a commune of it) in the conversation, or ordered there before. */
  private async wilayaGiven(ctx: ToolRunContext, place: WilayaRow & { communes: { nameFr: string; nameAr: string }[] }, communeName: string | null): Promise<boolean> {
    const all = await prisma.wilaya.findMany({ select: { id: true, code: true, nameFr: true, nameAr: true } });
    if (wilayaNamed(all, place.id, ctx.customerHistory ?? '', { given: communeName, ofWilaya: place.communes })) return true;
    // the wilaya recorded from an earlier turn of this conversation (A4 `context.customer`)
    const conv = ctx.conversationId ? await prisma.conversation.findUnique({ where: { id: ctx.conversationId }, select: { context: true } }) : null;
    const said = conv ? contextOf(conv).customer?.wilaya : undefined;
    if (said && matchWilaya(all, said)?.id === place.id) return true;
    // a returning customer: the wilaya of their client record (KNOWN CUSTOMER) or of an earlier order
    if (!ctx.clientId) return false;
    const [address, order] = await Promise.all([prisma.clientAddress.findFirst({ where: { clientId: ctx.clientId, wilayaId: place.id }, select: { id: true } }), prisma.order.findFirst({ where: { clientId: ctx.clientId, wilayaId: place.id }, select: { id: true } })]);
    return !!address || !!order;
  }

  /**
   * UX-104: the customer was already asked about this very pair (a locality of the wilaya that bears the name of a commune of
   * another one): their answer stands — the question is put once per conversation, never in a loop.
   */
  private async placeConflictAsked(ctx: ToolRunContext, wilayaId: number, communeName: string): Promise<boolean> {
    if (!ctx.conversationId) return false;
    const calls = await prisma.aiToolCall.findMany({ where: { name: 'create_order', aiRun: { conversationId: ctx.conversationId }, aiRunId: { not: ctx.runId } }, orderBy: { id: 'desc' }, take: 12, select: { result: true } });
    return calls.some((c) => {
      const pc = (c.result as { error?: { placeConflict?: { wilayaId?: unknown; communeName?: unknown } } } | null)?.error?.placeConflict;
      return !!pc && pc.wilayaId === wilayaId && typeof pc.communeName === 'string' && samePlace(pc.communeName, communeName);
    });
  }

  /** The number of the order a `create_order` of this very run already placed, else null. */
  /**
   * QA 09/12 (D5 E1 / E2, H-07): CMD-1054 and CMD-1055 were DELIVERED minutes after they were placed; the same product ordered again
   * was refused « already placed », the customer read « CMD-1055 مسجلة من قبل ✅ » and nothing was created. The same content counts
   * as a repeat only while that order is still open (new, confirmed, preparing); a playground TEST-n order is checked as before.
   */
  private async stillOpen(ctx: ToolRunContext, number: string | null): Promise<string | null> {
    if (!number || ctx.dryRun) return number;
    // only an order found and closed (shipped, delivered, cancelled, returned) frees the same content; an unknown number still counts
    const row = await prisma.order.findFirst({ where: { workspaceId: ctx.workspaceId, number: { equals: number, mode: 'insensitive' } }, select: { status: true } });
    return row && !['new', 'confirmed', 'preparing'].includes(row.status) ? null : number;
  }

  private async placedThisRun(ctx: ToolRunContext): Promise<string | null> {
    const calls = await prisma.aiToolCall.findMany({ where: { aiRunId: ctx.runId, name: 'create_order', executedAt: { not: null } }, select: { result: true } });
    const hit = calls.map((c) => c.result as { ok?: unknown; number?: unknown } | null).find((r) => r?.ok === true && typeof r.number === 'string');
    return hit ? String(hit.number) : null;
  }

  /** The phones this customer typed in the conversation or has on their client record (a returning customer) — never one the model reported. */
  /** journey retest R3-3: the name is in the customer's messages or in their client record (a placeholder record never counts). */
  private async nameKnown(ctx: ToolRunContext, name: string): Promise<boolean> {
    if (nameGiven(name, ctx.customerHistory ?? '')) return true;
    const client = ctx.clientId ? await prisma.client.findUnique({ where: { id: ctx.clientId }, select: { name: true } }) : null;
    return !!client?.name && !isPlaceholderName(client.name) && nameGiven(name, client.name);
  }

  private async knownPhones(ctx: ToolRunContext): Promise<Set<string>> {
    const known = phonesIn(ctx.customerHistory ?? '');
    const client = ctx.clientId ? await prisma.client.findUnique({ where: { id: ctx.clientId }, select: { phone: true, phone2: true } }) : null;
    for (const p of [client?.phone, client?.phone2]) if (p) known.add(normalizePhoneDz(p));
    return known;
  }

  /**
   * recette 09/11 (Badro: « makes orders with missing info he never asks for when it isn't your first order »): the fields
   * the agent's « Prise de commande » marks required are checked here too, so a missing one comes back as VALIDATION and
   * the model asks for it instead of creating the order without it.
   */
  private missingRequired(d: z.infer<typeof OrderArgs>, agent: ToolRunContext['agent']): string | null {
    const fields = Array.isArray(agent.orderFields) ? (agent.orderFields as unknown as { key: string; required: boolean }[]) : [];
    const required = new Set(fields.length ? fields.filter((f) => f.required).map((f) => f.key) : ['commune', 'address']);
    if (!d.isStopdesk && required.has('commune') && !d.communeName?.trim()) return 'communeName';
    if (required.has('phone2') && !d.secondPhone?.trim()) return 'secondPhone';
    if (required.has('note') && !d.notes?.trim()) return 'notes';
    return null;
  }

  private async createOrder(args: Record<string, unknown>, ctx: ToolRunContext): Promise<ToolResult> {
    const prepared = await this.prepareOrder(args, ctx);
    if (!prepared.ok) {
      await this.markCart(prepared.result, ctx);
      return prepared.result;
    }
    const r = prepared.request;
    // `draft`: the content key (a later turn never places the same order again); `etaDays`: the server's confirmation text
    const beyond = { ...(prepared.beyondStock ? { beyondStock: prepared.beyondStock } : {}), ...(prepared.beyondAll ? { beyondAll: true } : {}), ...(prepared.noDelivery ? { noDelivery: true } : {}), draft: prepared.draft, ...(prepared.core ? { core: prepared.core } : {}), etaDays: '2–5', ...(await this.crossSellAfterOrder(ctx, r.items.map((i) => i.productId))), ...(await this.packNamesOf(ctx, r)) };
    // §8 dry run: everything validated, nothing written; a blocked phone is refused like live (journey J09-14, 04 §13)
    if (ctx.dryRun && (await this.orders.isBlocked?.({ conversationId: ctx.conversationId }, r.clientPhone))) return customerBlockedResult();
    if (ctx.dryRun) return { ok: true, orderId: null, number: `TEST-${seqOf(ctx.callId)}`, simulated: true, subtotal: r.subtotal, ...(r.discount ? { discount: r.discount } : {}), deliveryFee: r.deliveryFee, total: r.total, items: r.items.map((i) => ({ name: i.name, variant: i.variant, quantity: i.quantity, unitPrice: i.unitPrice })), duplicateOf: null, paymentOptions: ['cod'], ...(r.replaces ? { replaced: { number: r.replaces.number } } : {}), ...beyond };
    const created = await this.orders.createOrder({ workspaceId: ctx.workspaceId, agentId: ctx.agent.id, conversationId: ctx.conversationId, clientId: ctx.clientId, channelId: ctx.channelId, runId: ctx.runId, callId: ctx.callId }, r);
    return created && typeof created === 'object' && (created as { ok?: unknown }).ok !== false ? { ...(created as object), ...beyond } : created;
  }

  /** FL-02 F-5: this client's open orders only; one confirmed ⇒ cancel, several ⇒ ask which, none ⇒ hand off. */
  private async cancelOrder(args: Record<string, unknown>, ctx: ToolRunContext): Promise<ToolResult> {
    const number = typeof args.orderNumber === 'string' && args.orderNumber.trim() ? args.orderNumber.trim().toLowerCase() : null;
    // client row 89 (02/12): while a recap waits, « annule » / « نلغي » is about that recap — nothing is placed yet. The recap is dropped
    // (a later « oui » confirms nothing, the conversation's cart is closed) and no older order is proposed; an order already placed is
    // only meant when the customer names it (its number, « la commande déjà passée »).
    const open89 = recapPending(ctx.orderHistory) || ctx.recapShownLast === true;
    if (open89 && ctx.customerText !== undefined && recapRefused(ctx.customerText, { recapShownLast: ctx.recapShownLast === true })) {
      const replaces = latestRecap(ctx.orderHistory)?.order?.replacesOrder ?? null;
      await this.closeCart(ctx);
      return { ok: true, recapDropped: true, nothingOrdered: true, ...(replaces ? { replaces } : {}), ...(ctx.dryRun ? { simulated: true } : {}), say: `The customer refused the recap that was waiting: it is dropped and nothing was ordered${replaces ? ` (order ${replaces} stays as it is)` : ''}. Answer the rest of their message (another product or a change ⇒ take that order: create_order gives its new recap), or say in one short sentence that nothing was ordered and ask what they would like instead. Never name or propose to cancel an older order.` };
    }
    // journey retest R10-3 (17/11): a call without an order number while the customer asked no cancellation is a probe (N11 T3
    // `cancel_order {}` on a tracking question ⇒ « ok, candidates ») — refused precisely, nothing is looked up
    if (!number && ctx.customerText !== undefined && !cancelWordsIn(ctx.customerText, ctx.customerHistory)) return { ok: false, error: { code: 'CANCEL_NOT_ASKED' }, say: 'Nothing is cancelled: the customer did not ask to cancel an order. cancel_order is only for a cancellation they ask for — an order status question is answered with lookup_order. Answer their message now.' };
    // full-test 15/11 AI-CHAT-16: the playground cancels its own TEST-n orders (nothing is written)
    // journey re-run J04r-2 (18/11): an order already cancelled is said so (« elle est bien annulée ? » ⇒ NO_OPEN_ORDER, then « je ne peux pas
    // confirmer que la commande est annulée ») — the asked number, or the latest cancellation when no order is open any more
    const already = (open: number) => {
      const done = lastCancelled(ctx.orderHistory);
      const asked = number ? cancelledBefore(ctx.orderHistory, number) : null;
      const n = asked ?? (!number && !open ? done : null);
      return n ? ({ ok: true, alreadyCancelled: n, ...(ctx.dryRun ? { simulated: true } : {}), say: `Order ${n} is already cancelled: say so in one short sentence (never a doubt, never « the team will check »).` } as ToolResult) : null;
    };
    // journey re-run J04r-2: « annulez la commande s'il vous plaît » with one open order is the customer's confirmation — C1 T13 `cancel_order {}`
    // ⇒ `{ ok, candidates }` (nothing cancelled) and the reply « La commande TEST-1525 … est annulée »
    const saidCancel = ctx.customerText !== undefined && asksCancel(ctx.customerText) && confirmation(ctx.customerText) !== 'no' && !/[?؟]/u.test(ctx.customerText);
    if (ctx.dryRun) {
      const mine = simulatedOrders(ctx.orderHistory);
      const was = already(mine.length);
      if (was && (!number || !mine.some((o) => o.number.toLowerCase() === number))) return was;
      if (mine.length) {
        const target = number ? mine.find((o) => o.number.toLowerCase() === number) : mine.length === 1 ? mine[0] : undefined;
        const candidates = mine.map((o) => ({ number: o.number, total: o.total, status: 'new', orderedAt: aiDateTime(o.at) }));
        if (number && !target) return { ok: false, error: { code: 'ORDER_NOT_CANCELLABLE' } };
        if (!target || (args.customerConfirmed !== true && !saidCancel)) return { ok: true, candidates, simulated: true, say: 'Nothing is cancelled yet: never say it is cancelled. Ask which order (or to confirm) in one short question.' };
        if (await this.placedThisRun(ctx)) return { ok: false, error: { code: 'ORDER_JUST_CREATED', number: target.number }, say: "This order was just created at the customer's request: keep it. Cancel only if the customer asks in a later message." };
        if (ctx.customerText !== undefined && !asksCancel(ctx.customerText)) return { ok: true, candidates, simulated: true, say: 'Nothing is cancelled: the customer did not ask to cancel this order in their message. Keep it; to cancel, they must say so (« annuler »).' };
        return { ok: true, cancelled: target.number, simulated: true };
      }
    }
    const mine = this.ownOrders(ctx);
    if (!mine.length) return { ok: false, error: { code: 'NO_OPEN_ORDER' } };
    // A8 (tester report 2026-10-20): only orders the shop has not confirmed yet; a confirmed one is the team's to cancel
    const open = await prisma.order.findMany({ where: { OR: mine, status: 'new', deliveryStatus: 'not_sent' }, orderBy: { orderedAt: 'desc' }, take: 10 });
    const candidates: CancellableOrder[] = open.map((o) => ({ id: o.id, number: o.number, total: o.total, status: o.status, orderedAt: aiDateTime(o.orderedAt) }));
    const publicList = candidates.map(({ id: _id, ...c }) => c);
    const confirmed = await prisma.order.findFirst({ where: { OR: mine, status: { in: ['confirmed', 'preparing'] }, deliveryStatus: 'not_sent', ...(number ? { number: { equals: number, mode: 'insensitive' } } : {}) }, select: { number: true } });
    if (confirmed && (!candidates.length || (number && !candidates.some((c) => c.number.toLowerCase() === number)))) return { ok: false, error: { code: 'ORDER_CONFIRMED_BY_SELLER', number: confirmed.number }, hint: 'handoff' };
    if (!candidates.length) {
      const was = already(0);
      if (was) return was;
      const any = number ? await prisma.order.findFirst({ where: { OR: mine, number: { equals: number, mode: 'insensitive' } }, select: { id: true } }) : await prisma.order.findFirst({ where: { OR: mine, status: { notIn: ['cancelled', 'returned', 'delivered'] } }, select: { id: true } });
      return { ok: false, error: { code: any ? 'ORDER_NOT_CANCELLABLE' : 'NO_OPEN_ORDER' } };
    }
    const target = number ? candidates.find((c) => c.number.toLowerCase() === number) : candidates.length === 1 ? candidates[0] : undefined;
    if (number && !target) return { ok: false, error: { code: 'ORDER_NOT_CANCELLABLE' } };
    // never cancels without the customer's confirmation, and never in the playground
    if (!target || (args.customerConfirmed !== true && !saidCancel) || ctx.dryRun) return { ok: true, candidates: publicList, ...(ctx.dryRun ? { simulated: true } : {}), say: 'Nothing is cancelled yet: never say it is cancelled. Ask which order (or to confirm) in one short question.' };
    // full-test 15/11 AI-CHAT-02: never the order this very turn created, and only on the customer's own words of this turn
    const createdNow = (await prisma.aiToolCall.findMany({ where: { aiRunId: ctx.runId, name: 'create_order', executedAt: { not: null } }, select: { result: true } })).some((c) => (c.result as { ok?: unknown } | null)?.ok === true);
    if (createdNow) return { ok: false, error: { code: 'ORDER_JUST_CREATED', number: target.number }, say: "This order was just created at the customer's request: keep it. Cancel only if the customer asks in a later message." };
    if (ctx.customerText !== undefined && !wantsCancel(ctx.customerText)) return { ok: true, candidates: publicList, say: 'Nothing is cancelled: ask the customer to confirm the cancellation of this order.' };
    // full-test 15/11 proposal 4: an order the AI placed in this conversation is cancelled only on the customer's own
    // cancel words (« oui » / « merci » right after the confirmation cancelled it — C08 T6, X01)
    if (ctx.customerText !== undefined && placedNumbers(ctx.orderHistory).some((n) => n.toLowerCase() === target.number.toLowerCase()) && !asksCancel(ctx.customerText)) return { ok: true, candidates: publicList, say: 'Nothing is cancelled: this order was just placed and the customer did not ask to cancel it in their message. Keep it; to cancel, they must say so (« annuler »).' };
    return this.orders.cancelOrder({ workspaceId: ctx.workspaceId, agentId: ctx.agent.id, conversationId: ctx.conversationId, clientId: ctx.clientId, channelId: ctx.channelId, runId: ctx.runId, callId: ctx.callId }, target, typeof args.reason === 'string' ? args.reason.slice(0, 200) : null);
  }

  /** `AgentFaq(source = ai_suggested, isActive = false)` counts the customers who asked; ≥ 3 ⇒ insight `unknown_topic`. */
  private async faqCandidate(args: Record<string, unknown>, ctx: ToolRunContext): Promise<ToolResult> {
    const question = typeof args.question === 'string' ? args.question.trim().slice(0, 300) : '';
    if (!question) return invalid('question');
    // journey 16/11 J04-7: a customer's name / phone / address written as an FAQ « question » (a call-back note) is refused,
    // in the playground too — it would store personal data as an FAQ suggestion and nothing calls the customer back
    if (personalNote(question)) return { ok: false, error: { code: 'VALIDATION', field: 'question' }, say: "Write only the general question (no name, phone or address of the customer). This records nothing for the customer: never say you noted their details or that someone will get back to them." };
    // journey retest R10-3 (17/11): only a question the customer asked — never a note about the order (N4 T2 « Le client a commandé
    // le tapis de prière (quantité 1) ; prochaine étape : numéro de téléphone. » on a name message) nor a question nobody asked (N5
    // T2 « Quand le Parfum Oud sera-t-il de nouveau disponible ? » on « je le prends + details »)
    if (!asksSomething(question) || (ctx.customerText !== undefined && !asksSomething(ctx.customerText))) return { ok: false, error: { code: 'VALIDATION', field: 'question' }, say: 'Nothing was recorded: add_faq_candidate is only for a question the customer asked in this message that you could not answer — never a note about the order or a question they did not ask. Answer the customer now.' };
    if (ctx.dryRun) return { ok: true, simulated: true };
    const key = normQuestion(question);
    const existing = (await prisma.agentFaq.findMany({ where: { agentId: ctx.agent.id, source: 'ai_suggested' }, select: { id: true, question: true, askedCount: true } })).find((f) => normQuestion(f.question) === key);
    const count = (existing?.askedCount ?? 0) + 1;
    if (existing) await prisma.agentFaq.update({ where: { id: existing.id }, data: { askedCount: count } });
    else await prisma.agentFaq.create({ data: { workspaceId: ctx.workspaceId, agentId: ctx.agent.id, question, answer: '', source: 'ai_suggested', askedCount: 1, isActive: false, sortOrder: 1000 } });
    return { ok: true, count, suggestInsight: count === FAQ_CANDIDATE_INSIGHT_AT, topicKey: key.slice(0, 80) };
  }
}
