// Products list — URL state definition (06 §10 "Produits [CAT-08 filter panel]"), moderation tabs, date presets,
// active filter chips. Pure functions (unit tested); the page wires them to `useListState`.
import { formatMoney, formatNumber, PRODUCT_SORTS, TIMEZONE } from '@djaber/shared';
import type { ApiQuery, ListSpec, ListState } from '@/lib/list-state';
import { filterBool, filterList, filterText } from '@/lib/list-state';

export const PRODUCT_TABS = ['active', 'pending', 'rejected', 'hidden'] as const;
export type ProductTab = (typeof PRODUCT_TABS)[number];

export const PRODUCTS_LIST: ListSpec = {
  filters: {
    categoryIds: 'list',
    status: 'list',
    type: 'list',
    stockState: 'list',
    lowStock: 'bool',
    minQty: 'int',
    maxQty: 'int',
    minPrice: 'int',
    maxPrice: 'int',
    minCost: 'int',
    maxCost: 'int',
    minMargin: 'int',
    maxMargin: 'int',
    agentId: 'list',
    noAgent: 'bool',
    moderationStatus: 'list',
    // PV-DJABER-04 point 6: « Évaluation » (4plus · 3plus · under3 · none)
    rating: 'list',
    createdFrom: 'date',
    createdTo: 'date',
    updatedFrom: 'date',
    updatedTo: 'date',
    // M11 — supplier sheet "Voir les produits (n)": products bought from this supplier (purchases not cancelled)
    supplierId: 'text',
  },
  sorts: PRODUCT_SORTS,
  defaultSort: 'name',
  tabs: PRODUCT_TABS,
  layouts: ['grid'],
};

/** A status tab is a filter preset (12 §21 "list tabs Tous / Actifs / En attente de validation / Refusés / Masqués"). */
export const tabQuery = (tab: string | null): ApiQuery => {
  switch (tab) {
    case 'active':
      return { status: ['active'] };
    case 'hidden':
      return { status: ['inactive'] };
    case 'pending':
      return { moderationStatus: ['pending'] };
    case 'rejected':
      return { moderationStatus: ['rejected', 'appealed'] };
    default:
      return {};
  }
};

/** Query of `GET /products`: the explicit filters win over the tab preset for the same parameter. */
export const productsQuery = (base: ApiQuery, tab: string | null): ApiQuery => ({ ...tabQuery(tab), ...base });

/* ---------- date presets (Africa/Algiers days, `to` inclusive) ---------- */
export const DATE_PRESETS = ['7d', '30d', 'month'] as const;
export type DatePreset = (typeof DATE_PRESETS)[number];

/** `YYYY-MM-DD` of an instant in Africa/Algiers. */
export const algiersDay = (d: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const shiftDay = (day: string, delta: number): string => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
};
/** `7d` = today and the 6 days before; `month` = from the 1st of the current month. */
export function presetRange(preset: DatePreset, now = new Date()): { from: string; to: string } {
  const to = algiersDay(now);
  if (preset === 'month') return { from: `${to.slice(0, 8)}01`, to };
  return { from: shiftDay(to, preset === '7d' ? -6 : -29), to };
}
/** Which preset (if any) a range matches today; `custom` for any other range, null when empty. */
export function matchPreset(from: string, to: string, now = new Date()): DatePreset | 'custom' | null {
  if (!from && !to) return null;
  for (const p of DATE_PRESETS) {
    const r = presetRange(p, now);
    if (r.from === from && r.to === to) return p;
  }
  return 'custom';
}

/* ---------- active chips ---------- */
export type ChipLabels = {
  category: (names: string) => string;
  status: Record<string, string>;
  type: Record<string, string>;
  stockState: Record<string, string>;
  lowStock: string;
  noAgent: string;
  agent: (names: string) => string;
  agentName: (id: string) => string;
  moderation: Record<string, string>;
  /** PV-DJABER-04 point 6: « Évaluation : 4 ★ et plus » … */
  rating: Record<string, string>;
  qty: (range: string) => string;
  price: (range: string) => string;
  cost: (range: string) => string;
  margin: (range: string) => string;
  created: (range: string) => string;
  updated: (range: string) => string;
  search: (q: string) => string;
  categoryName: (id: string) => string;
  date: (day: string) => string;
  /** "Fournisseur : {name}" (supplier sheet link) */
  supplier?: (name: string) => string;
  supplierName?: (id: string) => string;
};
export type Chip = { key: string; label: string; clear: Record<string, null> | 'q' };

const range = (min: string, max: string, fmt: (n: number) => string): string | null => {
  if (!min && !max) return null;
  if (min && max) return `${fmt(Number(min))} – ${fmt(Number(max))}`;
  return min ? `≥ ${fmt(Number(min))}` : `≤ ${fmt(Number(max))}`;
};

/** One chip per active filter group, in the order of the panel. */
export function activeChips(s: ListState, l: ChipLabels): Chip[] {
  const chips: Chip[] = [];
  if (s.q.trim()) chips.push({ key: 'q', label: l.search(s.q.trim()), clear: 'q' });
  const cats = filterList(s, 'categoryIds');
  if (cats.length) chips.push({ key: 'categoryIds', label: l.category(cats.map(l.categoryName).join(', ')), clear: { categoryIds: null } });
  for (const v of filterList(s, 'status')) chips.push({ key: `status:${v}`, label: l.status[v] ?? v, clear: { status: null } });
  for (const v of filterList(s, 'type')) chips.push({ key: `type:${v}`, label: l.type[v] ?? v, clear: { type: null } });
  if (filterBool(s, 'lowStock')) chips.push({ key: 'lowStock', label: l.lowStock, clear: { lowStock: null } });
  for (const v of filterList(s, 'stockState')) chips.push({ key: `stockState:${v}`, label: l.stockState[v] ?? v, clear: { stockState: null } });
  const pairs: [string, string, (r: string) => string, (n: number) => string][] = [
    ['minQty', 'maxQty', l.qty, formatNumber],
    ['minPrice', 'maxPrice', l.price, formatMoney],
    ['minCost', 'maxCost', l.cost, formatMoney],
    ['minMargin', 'maxMargin', l.margin, (n) => `${n} %`],
  ];
  for (const [min, max, label, fmt] of pairs) {
    const r = range(filterText(s, min), filterText(s, max), fmt);
    if (r) chips.push({ key: min, label: label(r), clear: { [min]: null, [max]: null } });
  }
  const agents = filterList(s, 'agentId');
  if (agents.length) chips.push({ key: 'agentId', label: l.agent(agents.map(l.agentName).join(', ')), clear: { agentId: null } });
  if (filterBool(s, 'noAgent')) chips.push({ key: 'noAgent', label: l.noAgent, clear: { noAgent: null } });
  for (const v of filterList(s, 'moderationStatus')) chips.push({ key: `moderationStatus:${v}`, label: l.moderation[v] ?? v, clear: { moderationStatus: null } });
  for (const v of filterList(s, 'rating')) chips.push({ key: `rating:${v}`, label: l.rating[v] ?? v, clear: { rating: null } });
  const supplier = filterText(s, 'supplierId');
  if (supplier) {
    const name = l.supplierName?.(supplier) ?? supplier;
    chips.push({ key: 'supplierId', label: l.supplier ? l.supplier(name) : name, clear: { supplierId: null } });
  }
  const dates: [string, string, (r: string) => string][] = [
    ['createdFrom', 'createdTo', l.created],
    ['updatedFrom', 'updatedTo', l.updated],
  ];
  for (const [from, to, label] of dates) {
    const a = filterText(s, from);
    const b = filterText(s, to);
    if (a || b) chips.push({ key: from, label: label([a ? l.date(a) : '…', b ? l.date(b) : '…'].join(' → ')), clear: { [from]: null, [to]: null } });
  }
  return chips;
}

/** PV-DJABER-04 point 6: the average of an « Évaluation », one decimal — « 4,3 » (« 4.3 » in English), Latin digits (rule 11). */
export const ratingAverage = (n: number, locale: string): string => n.toFixed(1).replace('.', locale === 'en' ? '.' : ',');

/** Removing one value of a multi filter keeps the others. */
export const withoutValue = (s: ListState, name: string, value: string): string[] => filterList(s, name).filter((v) => v !== value);

/* ---------- agent filter (06 §10 "Produits": `agentId[]` · `noAgent`) ---------- */
export const NO_AGENT = 'none';
/** "Aucun agent" first, then the agents that can sell (drafts sell nothing yet but may already hold products). */
export const agentFilterOptions = (agents: { id: string; name: string }[], noAgentLabel: string): { value: string; label: string }[] => [{ value: NO_AGENT, label: noAgentLabel }, ...agents.map((a) => ({ value: a.id, label: a.name }))];
/**
 * Chips of the "UTILISÉ PAR UN AGENT" group → filters. "Aucun agent" and agent chips exclude each other: the one
 * clicked last wins.
 */
export const agentFilterPatch = (picked: string[], noAgentWasOn: boolean): { noAgent: boolean | null; agentId: string[] | null } => {
  const ids = picked.filter((v) => v !== NO_AGENT);
  const none = picked.includes(NO_AGENT);
  if (none && (!noAgentWasOn || ids.length === 0)) return { noAgent: true, agentId: null };
  return { noAgent: null, agentId: ids.length ? ids : null };
};

/* ---------- "Ajouter à un agent": outcome of `POST /products/bulk/agent` (per-item results) ---------- */
export type AddToAgentOutcome = { kind: 'done'; count: number } | { kind: 'partial'; ok: number; failed: number } | { kind: 'failed'; code: string; message: string; count: number };
/**
 * Rows 69 / 60 (client list 29/11): how an agent already sells a product by its scope — the whole catalogue, or the product's
 * category (same rule as the filter « Utilisé par un agent » and the server's `agentProductScope`). Null: only by a one-by-one link.
 */
type ScopedAgent = { sellAllProducts: boolean; wizard?: { catalogScope: 'all' | 'categories'; scopeCategoryIds: readonly string[] } | null };
export const soldByScope = (a: ScopedAgent, product: { category: { id: string } | null }): 'all' | 'category' | null =>
  !a.sellAllProducts ? null : a.wizard?.catalogScope !== 'categories' ? 'all' : product.category && a.wizard.scopeCategoryIds.includes(product.category.id) ? 'category' : null;
/** What the dialog says of the agent chosen: every product is sold by its scope, some of them, or none. */
export const agentCoverage = (a: ScopedAgent, products: readonly { category: { id: string } | null }[]): { via: 'all' | 'category' | null; count: number } => {
  const vias = products.map((p) => soldByScope(a, p));
  return { via: vias.find((v) => v !== null) ?? null, count: vias.filter((v) => v !== null).length };
};
export const addToAgentOutcome = (r: { ok: number; failed: number; results: { ok: boolean; error?: { code: string; message: string } }[] }): AddToAgentOutcome => {
  if (r.failed === 0) return { kind: 'done', count: r.ok };
  const first = r.results.find((x) => !x.ok)?.error;
  if (r.ok === 0) return { kind: 'failed', code: first?.code ?? 'INTERNAL', message: first?.message ?? '', count: r.failed };
  return { kind: 'partial', ok: r.ok, failed: r.failed };
};
