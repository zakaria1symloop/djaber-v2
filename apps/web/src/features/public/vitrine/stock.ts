// Vitrine, stock section (docs/specs/15-vitrine.md §6): four products on real shelves. What stands on a shelf is always the number
// written on its label. No React.
export type ShelfId = 'bag' | 'perfume' | 'cream' | 'lipstick';
/** `min`: the alert is given when the stock is not above it (CAT-09, `quantity ≤ minStock`). */
export const SHELVES: readonly { id: ShelfId; stock: number; min: number; price: number }[] = [
  { id: 'bag', stock: 3, min: 1, price: 6200 },
  { id: 'perfume', stock: 5, min: 3, price: 4900 },
  { id: 'cream', stock: 2, min: 2, price: 1800 },
  { id: 'lipstick', stock: 9, min: 3, price: 950 },
];
export type Move = { id: 'order' | 'counter' | 'alert' | 'purchase'; product: ShelfId; quantity: number };
/** An AI order (ORD-04), a counter sale (GDS-07, into the cash register GDS-08), the alert (CAT-09), a purchase received (GDS-06). */
export const MOVES: readonly Move[] = [
  { id: 'order', product: 'bag', quantity: -1 },
  { id: 'counter', product: 'perfume', quantity: -2 },
  { id: 'alert', product: 'perfume', quantity: 0 },
  { id: 'purchase', product: 'cream', quantity: 6 },
];
/** Earlier the same day, already in the list; so is what the cash register had. */
const BEFORE: readonly Move[] = [
  { id: 'order', product: 'lipstick', quantity: -1 },
  { id: 'purchase', product: 'bag', quantity: 3 },
];
const CASH = 12400;
/** How long each step stays, in ms: the full shelves, one step per movement, then the end. */
export const STOCK_STEPS = [2600, 2600, 1700, 2600, 2400, 4200] as const;

const shelf = (id: ShelfId) => SHELVES.find((x) => x.id === id)!;
/** The last movements first, as in the list of movements. */
export const movesAt = (step: number): (Move & { key: string })[] => [...MOVES.slice(0, step).reverse(), ...BEFORE].map((m) => ({ ...m, key: `${m.id}-${m.product}` }));
export const stockAt = (id: ShelfId, step: number) => MOVES.slice(0, step).reduce((n, m) => (m.product === id ? n + m.quantity : n), shelf(id).stock);
export const lowAt = (id: ShelfId, step: number) => stockAt(id, step) <= shelf(id).min;
/** Counter sales are paid at once. */
export const cashAt = (step: number) => MOVES.slice(0, step).reduce((sum, m) => (m.id === 'counter' ? sum - m.quantity * shelf(m.product).price : sum), CASH);
/** The most that ever stands on a shelf: places are kept for them. */
export const placesOf = (id: ShelfId) => Math.max(...Array.from({ length: MOVES.length + 1 }, (_, step) => stockAt(id, step)));
