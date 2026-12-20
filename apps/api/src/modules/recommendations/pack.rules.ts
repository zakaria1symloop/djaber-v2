// R8 « pack au récapitulatif » (PV-DJABER-02, CDC §6.6.1): a pack rule = two products and the amount taken off when both are in the same order.
// Pure: the AI recap, the order and the offer read the same figures from here.
export type PackRule = { id: string; productId: string; recommendedId: string; discount: number };
export type PackLine = { productId: string; quantity: number; unitPrice: number };
export type PackTaken = { id: string; count: number; amount: number };

/**
 * The packs an order holds: one unit of each product per pack, a unit counts once, the best discount first. The amount never goes above the
 * price of the cheaper of the two products (a price lowered after the rule was written never makes an order negative).
 */
export const packsOf = (lines: readonly PackLine[], rules: readonly PackRule[]): { discount: number; packs: PackTaken[] } => {
  const left = new Map<string, number>();
  const price = new Map<string, number>();
  for (const l of lines) {
    left.set(l.productId, (left.get(l.productId) ?? 0) + l.quantity);
    price.set(l.productId, Math.min(price.get(l.productId) ?? Infinity, l.unitPrice));
  }
  const packs: PackTaken[] = [];
  for (const r of [...rules].sort((a, b) => b.discount - a.discount || a.id.localeCompare(b.id))) {
    const count = Math.min(left.get(r.productId) ?? 0, left.get(r.recommendedId) ?? 0);
    const each = Math.min(r.discount, price.get(r.productId) ?? 0, price.get(r.recommendedId) ?? 0);
    if (count < 1 || each <= 0 || r.productId === r.recommendedId) continue;
    left.set(r.productId, left.get(r.productId)! - count);
    left.set(r.recommendedId, left.get(r.recommendedId)! - count);
    packs.push({ id: r.id, count, amount: each * count });
  }
  return { discount: packs.reduce((n, p) => n + p.amount, 0), packs };
};

/** The other product of each pack the order could complete (one of its products is there, the other is not), best discount first. */
export const packsToOffer = (lines: readonly PackLine[], rules: readonly PackRule[]): { rule: PackRule; sourceId: string; addId: string }[] => {
  const has = new Set(lines.map((l) => l.productId));
  return [...rules]
    .sort((a, b) => b.discount - a.discount || a.id.localeCompare(b.id))
    .flatMap((r) => (has.has(r.productId) === has.has(r.recommendedId) ? [] : [has.has(r.productId) ? { rule: r, sourceId: r.productId, addId: r.recommendedId } : { rule: r, sourceId: r.recommendedId, addId: r.productId }]));
};
