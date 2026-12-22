// Rules of the unfinished orders list (03 ORD-13, PV-DJABER-02 R5, client rows 55 / 88) — pure, unit-tested.
import { UNFINISHED_ITEMS_MAX, UNFINISHED_ORDER_NEW_REQUEST_HOURS, type UnfinishedOrderItem, type UnfinishedOrderReason } from '@djaber/shared';
import { looksForOrder, phonesIn, type ChosenItem } from '../ai/tools/order-confirmation';
import { productsNamedIn } from '../ai/product-named';
import { articleless, foldText } from '../ai/tools/wilaya-aliases';

/** A product line before its names are read from the catalogue. */
export type RawItem = Pick<UnfinishedOrderItem, 'productId' | 'variantId' | 'quantity' | 'missing' | 'available'>;
/** Free stock the AI answers with (null: not tracked) — `sell`: sold beyond its stock. */
export type FreeStock = { id: string; stock: number | null; sell: boolean; variants: { id: string; stock: number }[] };
type Tool = { name: string; args?: Record<string, unknown>; result: unknown };

const keyOf = (i: Pick<RawItem, 'productId' | 'variantId'>) => `${i.productId}:${i.variantId ?? ''}`;

/** The customer's own number in a message: the number of a message looking for an order (« où est ma commande 0555… ») is not one. */
export const numberLeft = (text: string | null | undefined): string | null => {
  for (const line of (text ?? '').split(/\n+/)) {
    if (looksForOrder(line)) continue;
    const [phone] = phonesIn(line);
    if (phone) return phone;
  }
  return null;
};

/**
 * The products a customer text names. QA 14/12 G1: « qa 02/12 Nike C » was read as « QA 02/12 Nike A » too — the words of 2 letters or
 * less are not compared, so both names were « nike » and the first of the list won. A name written in full (short words included) is
 * that product; names told apart only by such words are ambiguous: none of them is kept (`productsNamedIn`). A whole name inside
 * another whole name the text holds (« Robe » in « Robe satin ») gives way to the longer one.
 */
export const productsNamedInText = <P extends { id: string; name: string }>(text: string, products: readonly P[]): P[] => {
  const padded = ` ${articleless(foldText(text))} `;
  const full = (p: P) => articleless(foldText(p.name)).trim();
  const whole = products.filter((p) => full(p).length >= 3 && padded.includes(` ${full(p)} `));
  const longest = whole.filter((p) => !whole.some((o) => o !== p && full(o).length > full(p).length && ` ${full(o)} `.includes(` ${full(p)} `)));
  const out = new Map(productsNamedIn(text, products).map((p) => [p.id, p]));
  for (const p of longest) out.set(p.id, p);
  return [...out.values()];
};

/** What the shop could not serve in this turn: refused by a tool, or chosen / named by the customer while the catalogue says it is short. */
export const missingItems = (i: { tools: Tool[]; chosen: ChosenItem[]; text: string; stock?: readonly FreeStock[]; products?: readonly { id: string; name: string }[] }): RawItem[] => {
  const out = new Map<string, RawItem>();
  const add = (x: RawItem) => out.set(keyOf(x), x);
  const free = (productId: string, variantId: string | null): number | null => {
    const p = i.stock?.find((s) => s.id === productId);
    if (!p || p.sell || p.stock === null) return null;
    if (variantId) return p.variants.find((v) => v.id === variantId)?.stock ?? null;
    return p.variants.length ? p.variants.reduce((n, v) => n + Math.max(0, v.stock), 0) : p.stock;
  };
  // « Vous avez la robe X ? » with X out of stock — the answer is « non », nothing is chosen
  for (const named of i.products?.length ? productsNamedInText(i.text, i.products) : []) {
    if ((free(named.id, null) ?? 1) <= 0) add({ productId: named.id, variantId: null, quantity: 1, missing: true, available: 0 });
  }
  for (const c of i.chosen) {
    const f = free(c.productId, c.variantId);
    const quantity = c.quantity ?? 1;
    if (f !== null && f < quantity) add({ productId: c.productId, variantId: c.variantId, quantity, missing: true, available: Math.max(0, f) });
  }
  for (const t of i.tools) {
    const r = (t.result ?? null) as { available?: unknown; productId?: unknown; variantId?: unknown; quantity?: unknown; availableQuantity?: unknown; asChangeOf?: unknown; error?: { code?: unknown; productId?: unknown; variantId?: unknown; available?: unknown; asChangeOf?: unknown } } | null;
    if (t.name === 'check_availability' && r?.available === false && typeof r.productId === 'string' && !r.asChangeOf) {
      add({ productId: r.productId, variantId: typeof r.variantId === 'string' ? r.variantId : null, quantity: Number(r.quantity) || 1, missing: true, available: Number(r.availableQuantity) || 0 });
    }
    if (t.name === 'create_order' && r?.error?.code === 'ORDER_INSUFFICIENT_STOCK' && typeof r.error.productId === 'string' && !r.error.asChangeOf) {
      const variantId = typeof r.error.variantId === 'string' ? r.error.variantId : null;
      const lines = Array.isArray(t.args?.items) ? (t.args.items as { productId?: unknown; quantity?: unknown }[]) : [];
      const asked = Number(lines.find((l) => l?.productId === r.error!.productId)?.quantity) || 1;
      add({ productId: r.error.productId, variantId, quantity: asked, missing: true, available: Math.max(0, Number(r.error.available) || 0) });
    }
  }
  // a product named without its variant gives way to the line that names the variant
  const withVariant = new Set([...out.values()].filter((x) => x.variantId).map((x) => x.productId));
  return [...out.values()].filter((x) => x.variantId || !withVariant.has(x.productId));
};

/**
 * The lines of the open row after a turn: what is chosen now replaces what was chosen before; a missing product stays on the row
 * until it is ordered, or until the customer takes a quantity the shop has.
 */
export const mergeItems = <T extends RawItem>(before: T[], chosen: T[], missing: T[]): T[] => {
  const short = new Map<string, T>();
  for (const x of [...before.filter((b) => b.missing), ...missing]) short.set(keyOf(x), x);
  const now = chosen.length ? chosen : before.filter((b) => !b.missing);
  const fresh = new Set(missing.map(keyOf));
  const served = now.filter((c) => !fresh.has(keyOf(c)));
  for (const c of chosen.length ? served : []) short.delete(keyOf(c));
  return [...served.filter((c) => !short.has(keyOf(c))), ...short.values()].slice(-UNFINISHED_ITEMS_MAX);
};

export const reasonOf = (items: Pick<RawItem, 'missing'>[], recapShown: boolean): UnfinishedOrderReason => (items.some((i) => i.missing) ? 'out_of_stock' : items.length || recapShown ? 'cart' : 'contact');

/** What an order leaves on the row: the missing products it does not hold (the shop can still call the customer back for them). */
export const leftAfterOrder = <T extends RawItem>(items: T[], ordered: readonly string[]): T[] => items.filter((i) => i.missing && !ordered.includes(i.productId));

// --- shop option `unfinishedOrderRows` « per_request » (client row 88, PV-01 R4 / R5, owner decision 21/12/2026) --------------------------
// One row per request of the customer: the row of 8 days ago kept the product asked then and gave its « Rupture de stock » to what the
// customer asks today. With « per_conversation » none of the three rules below is used (one open row per conversation, as before).
type Listed = Pick<RawItem, 'productId'>;

/** The customer wrote nothing on the row for `UNFINISHED_ORDER_NEW_REQUEST_HOURS` (6 h): the row takes nothing more. */
export const silentTooLong = (lastActivityAt: Date, at: Date): boolean => at.getTime() - lastActivityAt.getTime() >= UNFINISHED_ORDER_NEW_REQUEST_HOURS * 3_600_000;

/**
 * Is what the customer does now another request than the open row's? (a) They come back after 6 h of silence on it; or (b) its
 * recap was already shown and none of the products they ask now is on it (another size of a product of the row is the same request).
 * Within one request the row keeps accumulating (`mergeItems`).
 */
export const startsNewRequest = (row: { lastActivityAt: Date; recapShown: boolean; items: Listed[] }, now: { at: Date; asked: Listed[] }): boolean =>
  silentTooLong(row.lastActivityAt, now.at) || (row.recapShown && row.items.length > 0 && now.asked.length > 0 && !now.asked.some((a) => row.items.some((i) => i.productId === a.productId)));

/**
 * The open rows of a customer that an order answers. A row that lists one of the products ordered is that request, and so is a row
 * without any product (a number left); when no row of the conversation lists one (an order typed by the team for something
 * else), the newest one is — so a conversation with a single row behaves as it always did. The other rows are requests for other
 * products: they stay as they are.
 */
export const answeredByOrder = <R extends { conversationId: string; createdAt: Date; items: Listed[] }>(rows: R[], ordered: readonly string[]): R[] => {
  const holds = (r: R) => r.items.some((i) => ordered.includes(i.productId));
  return rows.filter((r) => {
    if (!r.items.length || holds(r)) return true;
    const same = rows.filter((o) => o.conversationId === r.conversationId);
    return !same.some(holds) && !same.some((o) => o.createdAt > r.createdAt);
  });
};
