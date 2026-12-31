// 04-ai-pipeline §3.5 / §16 — the catalogue an agent may talk about. One filter for the prompt, the tools, the cards and
// the vision candidates: products in the agent's scope that are active, not archived and approved by moderation (AI-14, D36).
import { Injectable } from '@nestjs/common';
import { prisma, Prisma, TenantContext, type Agent } from '@djaber/db';
import { approvedFields, approvedImages, approvedVariants } from '../catalog/approved-content';
import { reservedQuantities } from '../catalog/stock.service';
import type { PackRule } from '../recommendations/pack.rules';
import { FULL_CATALOGUE_MAX, RETRIEVAL_TOP } from './ai.constants';
import { foldText } from './tools/wilaya-aliases';
import { productNamedIn } from './product-named';

export type AgentScope = Pick<Agent, 'id' | 'sellAllProducts' | 'catalogScope' | 'scopeCategoryIds'>;
export type CatalogueVariant = { id: string; name: string; price: number; stock: number };

/**
 * UX-139 (03/12): the price a suggestion quotes. A product with variants is sold at its variants' prices — its own `price` field
 * can be an old or default value (« Recette H-15 T-shirt » suggested at 3 000 DA, sold 2 000 DA as S / Noir; « testing banned
 * words in variants 2 » suggested at 2 000 DA, listed at 20 000 DA): the lowest price of the variants that can be sold, else of
 * all its variants.
 */
export const sellingPrice = (p: { price: number; hasVariants: boolean; sellOutOfStock: boolean; stock: number | null; variants: Pick<CatalogueVariant, 'price' | 'stock'>[] }): number => {
  if (!p.hasVariants || !p.variants.length) return p.price;
  const sellable = p.variants.filter((v) => p.stock === null || p.sellOutOfStock || v.stock > 0);
  return Math.min(...(sellable.length ? sellable : p.variants).map((v) => v.price));
};
export type CatalogueProduct = {
  id: string;
  name: string;
  sku: string;
  price: number;
  oldPrice: number | null;
  /** null = service (no stock tracking) */
  stock: number | null;
  /** orders taken at zero stock (PV 22/10): STOCK 0 is not « out of stock » for this product */
  sellOutOfStock: boolean;
  description: string | null;
  hasVariants: boolean;
  variants: CatalogueVariant[];
  imageUrl: string | null;
  /** storage key of the primary image (vision pass 2 reads the file) */
  imageKey: string | null;
  /** storage keys of every approved picture, the primary first (client list L56: a customer photo is compared with all of them) */
  imageKeys?: string[];
  category: string | null;
  /** `service`: the recommended product is a service (no stock, no delivery) — the prompt says so, so that the model suggests it as one (client row 55, PV-DJABER-03 D2). */
  also: { id: string; name: string; price: number; reason: string | null; type?: 'cross_sell' | 'up_sell'; service?: boolean }[];
  /** R8 (CDC §6.6.1): the packs of this product — the other product, its price, and the amount off when both are in the order */
  packs?: { id: string; name: string; price: number; discount: number; /** the pack's own name (Houssem 31/12), absent ⇒ « A + B » */ packName?: string }[];
};
/** `awaitingReview` (journey 16/11 J04-1): the agent sells nothing yet, but this many of its products wait for Djaber's first review */
export type CatalogueSlice = { count: number; full: boolean; products: CatalogueProduct[]; awaitingReview?: number };

/**
 * PV-DJABER-02 D2 (22/12): one page of a search — `total` = every product that matches, `products` = the ones of this page.
 * `category`: the names of the shop's categories the asked name stands for (with their sub-categories); `null` when no category
 * of the shop carries that name — the words were then searched as free text and `categories` lists the shop's own.
 */
export type CataloguePage = { products: CatalogueProduct[]; total: number; category?: string[] | null; categories?: string[] };

/** 04 §12 "Visibility while pending": a changed product keeps selling its last approved snapshot until the decision. */
const VISIBLE: Prisma.ProductWhereInput = {
  isActive: true,
  deletedAt: null,
  OR: [{ moderationStatus: { in: ['approved', 'not_required'] } }, { moderationStatus: 'pending', approvedSnapshot: { not: Prisma.AnyNull } }],
};
const include = {
  variants: { where: { isActive: true, deletedAt: null }, orderBy: { createdAt: 'asc' } },
  // every picture (in order): the first approved one is shown (approvedImages)
  images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }] },
  category: { select: { name: true } },
} as const satisfies Prisma.ProductInclude;
type Row = Prisma.ProductGetPayload<{ include: typeof include }>;
/** Edit distance of two strings, stopping above `max` (then `max + 1`). */
const distance = (a: string, b: string, max: number): number => {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      low = Math.min(low, cur[j]!);
    }
    if (low > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
};
/**
 * journey retest R7-4: the one candidate id this mistyped id is at most 2 characters away from (hyphens ignored), when every
 * other candidate is at least 6 away — never a guess between two close ids. Two real ids of a shop differ by far more.
 */
export const nearestId = (id: string, candidates: string[]): string | null => {
  const key = id.toLowerCase().replace(/-/g, '');
  const scored = candidates.map((c) => ({ c, d: distance(key, c.toLowerCase().replace(/-/g, ''), 8) })).sort((x, y) => x.d - y.d);
  const [best, next] = scored;
  if (!best || best.d === 0 || best.d > 2) return null;
  return !next || next.d >= 6 ? best.c : null;
};
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** journey retest R18-3: words of no weight in a catalogue search (French, English, arabizi, Arabic script). */
const SEARCH_STOPWORDS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'un', 'une', 'en', 'et', 'au', 'aux', 'pour', 'avec', 'sur', 'dans', 'par', 'ou', 'the', 'of', 'and', 'for', 'with', 'an', 'in', 'on', 'or', 'ta3', 'في', 'من', 'على', 'مع']);
/**
 * The products an agent sells, before visibility: its own list; its categories PLUS the products added to it one by one (client
 * list L69, Boutique de Lalla 22/11: « Ajouter à un agent » on a product outside the agent's categories did nothing); or everything.
 */
export const agentProductScope = (agent: AgentScope): Prisma.ProductWhereInput =>
  !agent.sellAllProducts
    ? { agentProducts: { some: { agentId: agent.id } } }
    : agent.catalogScope === 'categories'
      ? { OR: [{ categoryId: { in: agent.scopeCategoryIds } }, { agentProducts: { some: { agentId: agent.id } } }] }
      : {};
/** The same scope read the other way round: the agents that sell a product (`GET /agents?productId=`, the product page). */
export const agentsSellingWhere = (p: { id: string; categoryId: string | null }): Prisma.AgentWhereInput[] => [
  { sellAllProducts: false, products: { some: { productId: p.id } } },
  { sellAllProducts: true, catalogScope: 'all' },
  { sellAllProducts: true, catalogScope: 'categories', products: { some: { productId: p.id } } },
  ...(p.categoryId ? [{ sellAllProducts: true, catalogScope: 'categories' as const, scopeCategoryIds: { has: p.categoryId } }] : []),
];

@Injectable()
export class CatalogueService {
  scopeWhere(agent: AgentScope): Prisma.ProductWhereInput {
    return { AND: [VISIBLE, agentProductScope(agent)] };
  }

  count(agent: AgentScope) {
    return prisma.product.count({ where: this.scopeWhere(agent) });
  }

  /** journey 16/11 J04-1: the agent's active products that wait for their first moderation decision (never shown yet). */
  awaitingReview(agent: AgentScope) {
    return prisma.product.count({ where: { AND: [agentProductScope(agent)], isActive: true, deletedAt: null, moderationStatus: 'pending', approvedSnapshot: { equals: Prisma.AnyNull } } });
  }

  /** R8: the active packs of these products, both products sold by this agent; names and prices as the customer sees them. */
  async packsFor(agent: AgentScope, productIds: string[]): Promise<(PackRule & { name: string | null; product: { id: string; name: string; price: number }; recommended: { id: string; name: string; price: number } })[]> {
    if (!productIds.length) return [];
    const select = { id: true, name: true, description: true, price: true, moderationStatus: true, approvedSnapshot: true, hasVariants: true, trackStock: true, sellOutOfStock: true, variants: { where: { isActive: true, deletedAt: null }, select: { id: true, name: true, price: true, stock: true } } } as const;
    const rules = await prisma.recommendation.findMany({
      where: { type: 'bundle', isActive: true, discount: { gt: 0 }, OR: [{ productId: { in: productIds } }, { recommendedId: { in: productIds } }], product: this.scopeWhere(agent), recommended: this.scopeWhere(agent) },
      orderBy: [{ discount: 'desc' }, { id: 'asc' }],
      include: { product: { select }, recommended: { select } },
    });
    const shown = (p: (typeof rules)[number]['product']) => {
      const f = approvedFields(p);
      return { id: p.id, name: f.name, price: sellingPrice({ price: f.price, hasVariants: p.hasVariants, sellOutOfStock: p.trackStock && p.sellOutOfStock, stock: p.trackStock ? 0 : null, variants: approvedVariants(p, p.variants) }) };
    };
    return rules.map((r) => ({ id: r.id, productId: r.productId, recommendedId: r.recommendedId, discount: r.discount!, name: r.name?.trim() || null, product: shown(r.product), recommended: shown(r.recommended) }));
  }

  private async present(rows: Row[], withAlso: boolean, agent?: AgentScope): Promise<CatalogueProduct[]> {
    const also = new Map<string, CatalogueProduct['also']>();
    const packs = withAlso && rows.length && agent ? await this.packsFor(agent, rows.map((r) => r.id)) : [];
    if (withAlso && rows.length) {
      const recos = await prisma.recommendation.findMany({
        where: { productId: { in: rows.map((r) => r.id) }, isActive: true, recommended: agent ? this.scopeWhere(agent) : VISIBLE },
        orderBy: { score: 'desc' },
        include: {
          recommended: {
            select: { id: true, name: true, description: true, price: true, moderationStatus: true, approvedSnapshot: true, hasVariants: true, trackStock: true, sellOutOfStock: true, variants: { where: { isActive: true, deletedAt: null }, select: { id: true, name: true, price: true, stock: true } } },
          },
        },
      });
      for (const r of recos) {
        // a pack (`packsFor`, read from both sides) wins over the other rules of its pair: it is offered at the recap, at its reduced price
        if (r.type === 'bundle' || packs.some((k) => (k.productId === r.productId && k.recommendedId === r.recommendedId) || (k.productId === r.recommendedId && k.recommendedId === r.productId))) continue;
        const list = also.get(r.productId) ?? [];
        // the approved name and price while a change of the recommended product waits for moderation (UX-038)
        const shown = approvedFields(r.recommended);
        // PV-DJABER-01 R8 / CDC §6.6.2 « max 3 suggestions »: up to 3 pairs per product, each with its type (cross-sell / up-sell)
        const rec = r.recommended;
        const price = sellingPrice({ price: shown.price, hasVariants: rec.hasVariants, sellOutOfStock: rec.trackStock && rec.sellOutOfStock, stock: rec.trackStock ? 0 : null, variants: approvedVariants(rec, rec.variants) });
        if (list.length < 3) list.push({ id: rec.id, name: shown.name, price, reason: r.reason, type: r.type, ...(rec.trackStock ? {} : { service: true }) });
        also.set(r.productId, list);
      }
    }
    // what the AI may sell: the stock less what the unconfirmed orders hold (owner decision 2026-10-21)
    const held = await reservedQuantities(prisma, rows.filter((r) => r.trackStock).map((r) => r.id));
    const free = (productId: string, variantId: string | null, stock: number) => Math.max(0, stock - (held.get(`${productId}:${variantId ?? ''}`) ?? 0));
    return rows.map((p) => {
      const image = approvedImages(p, p.images)[0];
      const variants = approvedVariants(p, p.variants);
      return {
        id: p.id,
        ...approvedFields(p),
        sku: p.sku,
        oldPrice: p.oldPrice,
        stock: !p.trackStock ? null : p.hasVariants ? variants.reduce((n, v) => n + free(p.id, v.id, v.stock), 0) : free(p.id, null, p.stock ?? 0),
        sellOutOfStock: p.trackStock && p.sellOutOfStock,
        hasVariants: p.hasVariants,
        variants: p.hasVariants ? variants.map((v) => ({ id: v.id, name: v.name, price: v.price, stock: p.trackStock ? free(p.id, v.id, v.stock) : v.stock })) : [],
        imageUrl: image?.url ?? null,
        imageKey: image?.storageKey ?? null,
        imageKeys: approvedImages(p, p.images).map((i) => i.storageKey).filter(Boolean),
        category: p.category?.name ?? null,
        also: also.get(p.id) ?? [],
        ...(packs.some((k) => k.productId === p.id || k.recommendedId === p.id)
          ? { packs: packs.filter((k) => k.productId === p.id || k.recommendedId === p.id).slice(0, 3).map((k) => ({ ...(k.productId === p.id ? k.recommended : k.product), discount: k.discount, ...(k.name ? { packName: k.name } : {}) })) }
          : {}),
      };
    });
  }

  /** In-scope products by id, in the order asked; anything out of scope / archived / inactive is silently absent. */
  async byIds(agent: AgentScope, ids: string[], withAlso = false): Promise<CatalogueProduct[]> {
    const valid = [...new Set(ids)].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
    if (!valid.length) return [];
    const rows = await prisma.product.findMany({ where: { AND: [this.scopeWhere(agent), { id: { in: valid } }] }, include });
    const by = new Map((await this.present(rows, withAlso, agent)).map((p) => [p.id, p]));
    return valid.map((id) => by.get(id)).filter((p): p is CatalogueProduct => !!p);
  }

  /**
   * journey retest R7-4 (17/11): ids the model mistyped (« 01a1e51f-737c-… » for « 01a1e51f-4737-… », « …-9ef5-… » for
   * « …-9fb5-… ») ⇒ the in-scope product each one is one or two characters away from (`nearestId`). Only ids that are not
   * products of the scope are looked at; the server recap then names the product to the customer before anything is ordered.
   */
  async correctIds(agent: AgentScope, ids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const wrong = [...new Set(ids)].filter((id) => typeof id === 'string' && /^[0-9a-f-]{28,40}$/i.test(id.trim()));
    if (!wrong.length) return out;
    const rows = await prisma.product.findMany({ where: this.scopeWhere(agent), select: { id: true }, take: 5000 });
    const all = rows.map((r) => r.id);
    // journey retest R8-3: an id that is a product of the shop (archived, out of the agent's scope…) is never moved to a neighbour
    const exact = new Set((await prisma.product.findMany({ where: { id: { in: wrong.filter((id) => /^[0-9a-f-]{36}$/i.test(id)) } }, select: { id: true } })).map((r) => r.id));
    for (const id of wrong) {
      if (all.includes(id) || exact.has(id)) continue;
      const near = nearestId(id, all);
      if (near) out.set(id, near);
    }
    return out;
  }

  /**
   * journey retest R9-2 (17/11): an invented product id (« 01a1e51f-450e-7c2d-8103-6bb5b0d8f0f2 » for the Hijab soie
   * « …-4737-…-25ba3e09450a », N17 T1: PRODUCT_NOT_AVAILABLE, then the same call with the right id) stands for the one in-scope
   * product the customer's messages name (its name as whole words; a name inside a longer named one does not count) — only an id
   * that is no product of the shop at all, and never a product in `exclude`. The server recap names it before anything is ordered.
   */
  async namedInScope(agent: AgentScope, id: string, customerText: string, exclude: string[] = []): Promise<string | null> {
    if (!/^[0-9a-f-]{28,40}$/i.test(id.trim()) || !customerText.trim()) return null;
    if (/^[0-9a-f-]{36}$/i.test(id) && (await prisma.product.findFirst({ where: { id }, select: { id: true } }))) return null;
    const rows = await prisma.product.findMany({ where: this.scopeWhere(agent), select: { id: true, name: true, description: true, price: true, moderationStatus: true, approvedSnapshot: true }, take: 2000 });
    // journey retest R12-1: the shared fold (tatweel, full-width forms, Arabic-Indic digits, the punctuation of every script)
    const fold = (t: string) => ` ${foldText(t)} `;
    const said = fold(customerText);
    const named = rows.map((r) => ({ id: r.id, key: fold(approvedFields(r).name) })).filter((r) => r.key.trim().length >= 3 && said.includes(r.key));
    const own = named.filter((r) => !named.some((o) => o !== r && o.key.length > r.key.length && o.key.includes(r.key)));
    return own.length === 1 && !exclude.includes(own[0]!.id) ? own[0]!.id : null;
  }

  /**
   * journey retest R13-1 (18/11): the in-scope product this customer text names (`productNamedIn`: the first word of its approved name,
   * two of its words, or one of its keywords) — the server's own catalogue check before an `off_catalogue` handoff is accepted
   * (« Je voudrais le sac à main cuir marron » was handed off while the Sac à main cuir was in stock). Null when none.
   */
  async productNamed(agent: AgentScope, text: string): Promise<{ id: string; name: string } | null> {
    if (!text.trim()) return null;
    const rows = await prisma.product.findMany({ where: this.scopeWhere(agent), select: { id: true, name: true, description: true, price: true, keywords: true, moderationStatus: true, approvedSnapshot: true }, take: 2000 });
    const hit = productNamedIn(text, rows.map((r) => ({ id: r.id, name: approvedFields(r).name, keywords: r.keywords })));
    return hit ? { id: hit.id, name: hit.name } : null;
  }

  /** journey retest R8-3: the ids among these that are variants of the shop (any product): never read as a mistyped id. */
  async knownVariantIds(ids: string[]): Promise<Set<string>> {
    const valid = [...new Set(ids)].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
    if (!valid.length) return new Set();
    return new Set((await prisma.productVariant.findMany({ where: { id: { in: valid } }, select: { id: true } })).map((r) => r.id));
  }

  /**
   * journey retest R8-4 (17/11): the in-scope product of each of these variant ids — an invented product id sent with the exact
   * id of its variant (« 01a1e51f-4180-7000-8000-000000000000 » + the Basket's « 42 ») stands for that product.
   */
  async variantOwners(agent: AgentScope, variantIds: string[]): Promise<Map<string, string>> {
    const valid = [...new Set(variantIds)].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
    if (!valid.length) return new Map();
    const rows = await prisma.productVariant.findMany({ where: { id: { in: valid }, deletedAt: null, product: this.scopeWhere(agent) }, select: { id: true, productId: true } });
    return new Map(rows.map((r) => [r.id, r.productId]));
  }

  /**
   * PV 28/10 (« l'agent IA ne reconnaît pas les photos ») — vision candidates beyond the text search: in-scope products
   * with an approved picture, most recently updated first (a shop of ≤ `limit` such products is compared in full).
   */
  async withImages(agent: AgentScope, limit: number, exclude: string[] = []): Promise<CatalogueProduct[]> {
    if (limit <= 0) return [];
    const rows = await prisma.product.findMany({ where: { AND: [this.scopeWhere(agent), { images: { some: {} } }, ...(exclude.length ? [{ id: { notIn: exclude } }] : [])] }, include, orderBy: { updatedAt: 'desc' }, take: limit * 2 });
    return (await this.present(rows, false, agent)).filter((p) => p.imageKey).slice(0, limit);
  }

  /**
   * Free-text search inside the scope (accent-insensitive substring on name / SKU / keywords / description words, plus
   * trigram word similarity on the name for typos), best match first. `maxWords`: words of the query used (default 8).
   */
  async search(agent: AgentScope, query: string, limit = 10, o: { maxWords?: number } = {}): Promise<CatalogueProduct[]> {
    const q = query.trim().slice(0, 200);
    if (!q) return [];
    // journey retest R18-3 (18/11): a function word is no search word — « lunettes de soleil » matched every product with « de » in its
    // name or keywords (« Tapis de prière », « Robe kabyle brodée »: 5 products, none a pair of glasses), so the model searched again
    // (« lunettes » → nothing): N7 T1 two searches, 12.0 s
    const words = this.searchWords(q, o.maxWords ?? 8);
    if (!words.length) return [];
    const { scope, hay, score } = this.matchSql(agent, q, words);
    const rows = await prisma.$queryRaw<{ id: string; score: number }[]>`
      SELECT t."id", (${score})::float AS score
      FROM (
        SELECT p."id", p."updatedAt", f_unaccent(p."name") AS "n", ${hay} AS "h", f_unaccent(coalesce(p."description", '')) AS "d"
        FROM "Product" p LEFT JOIN "Category" c ON c."id" = p."categoryId"
        WHERE p."workspaceId" = ${TenantContext.workspaceId()}::uuid AND ${Prisma.join(scope, ' AND ')}
        OFFSET 0
      ) t
      ORDER BY score DESC, t."updatedAt" DESC
      LIMIT ${Math.max(limit * 3, 30)}`;
    const ids = rows.filter((r) => r.score >= 0.9).slice(0, limit).map((r) => r.id);
    return this.byIds(agent, ids);
  }

  /** The SQL of a free-text match inside the agent's scope: the scope conditions, the text searched for each word, the score of a product. */
  private matchSql(agent: AgentScope, q: string, words: string[]): { scope: Prisma.Sql[]; hay: Prisma.Sql; score: Prisma.Sql } {
    const scope: Prisma.Sql[] = [Prisma.sql`p."isActive" = true`, Prisma.sql`p."deletedAt" IS NULL`, Prisma.sql`(p."moderationStatus" IN ('approved','not_required') OR (p."moderationStatus" = 'pending' AND p."approvedSnapshot" IS NOT NULL))`];
    if (!agent.sellAllProducts) scope.push(Prisma.sql`EXISTS (SELECT 1 FROM "AgentProduct" ap WHERE ap."productId" = p."id" AND ap."agentId" = ${agent.id}::uuid)`);
    else if (agent.catalogScope === 'categories') {
      // client list L69: the products added one by one count with the agent's categories
      const linked = Prisma.sql`EXISTS (SELECT 1 FROM "AgentProduct" ap WHERE ap."productId" = p."id" AND ap."agentId" = ${agent.id}::uuid)`;
      scope.push(agent.scopeCategoryIds.length ? Prisma.sql`(p."categoryId" IN (${Prisma.join(agent.scopeCategoryIds.map((c) => Prisma.sql`${c}::uuid`))}) OR ${linked})` : linked);
    }
    // PV-DJABER-02 D2 (large catalogues): the accents are taken off once per product, not once per word of the question (5 000 products: 0.5 s)
    const hay = Prisma.sql`f_unaccent(p."name" || ' ' || coalesce(p."sku", '') || ' ' || array_to_string(p."keywords", ' ') || ' ' || coalesce(c."name", ''))`;
    const score = Prisma.join(
      [
        Prisma.sql`(CASE WHEN t."n" ILIKE f_unaccent(${like(q)}) THEN 4 ELSE 0 END)`,
        Prisma.sql`word_similarity(f_unaccent(${q}::text), t."n") * 3`,
        ...words.map((w) => Prisma.sql`(CASE WHEN t."h" ILIKE f_unaccent(${like(w)}) THEN 1 ELSE 0 END)`),
        ...words.map((w) => Prisma.sql`(CASE WHEN t."d" ILIKE f_unaccent(${like(w)}) THEN 0.3 ELSE 0 END)`),
      ],
      ' + ',
    );
    return { scope, hay, score };
  }

  /** The words of a question that count in a search (R18-3: no function word), at most `max`. */
  private searchWords(q: string, max = 8): string[] {
    return [...new Set(q.split(/\s+/).filter((w) => w.length >= 2 && !SEARCH_STOPWORDS.has(w.toLowerCase())))].slice(0, max);
  }

  /**
   * PV-DJABER-02 D2 (22/12): the shop's categories a customer's word stands for — the category of that name (accents, case and
   * punctuation ignored), else the categories whose name holds the word or is held by it (« robe » ⇒ « Robes », « Robes d'été »),
   * each with its sub-categories. Empty when no category of the shop matches.
   */
  private async categoriesNamed(asked: string): Promise<{ ids: string[]; names: string[] }> {
    const key = foldText(asked);
    if (!key) return { ids: [], names: [] };
    const all = await prisma.category.findMany({ where: { deletedAt: null }, select: { id: true, name: true, parentId: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
    const folded = all.map((c) => ({ ...c, key: foldText(c.name) }));
    const exact = folded.filter((c) => c.key === key);
    const near = exact.length ? exact : folded.filter((c) => c.key.length >= 3 && key.length >= 3 && (c.key.includes(key) || key.includes(c.key)));
    const ids = new Set(near.map((c) => c.id));
    // the sub-categories, at any depth
    for (let grew = true; grew; ) {
      grew = false;
      for (const c of all) {
        if (!c.parentId || !ids.has(c.parentId) || ids.has(c.id)) continue;
        ids.add(c.id);
        grew = true;
      }
    }
    return { ids: [...ids], names: near.map((c) => c.name) };
  }

  /** The names of the categories that hold at least one product this agent sells (at most `max`, by name). */
  private async sellingCategories(agent: AgentScope, max = 40): Promise<string[]> {
    const used = await prisma.product.groupBy({ by: ['categoryId'], where: { AND: [this.scopeWhere(agent), { categoryId: { not: null } }] } });
    const ids = used.map((u) => u.categoryId).filter((id): id is string => !!id);
    if (!ids.length) return [];
    return (await prisma.category.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { name: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: max })).map((c) => c.name);
  }

  /**
   * PV-DJABER-02 D2 (22/12) — `search_products` for a long catalogue: the same free-text match as `search`, with two things it
   * lacked. **A category**: only the products of the shop's category of that name and of its sub-categories (alone ⇒ the whole
   * category, by name; with words ⇒ the words searched inside it). **The following results**: `offset` skips the products already
   * given, `total` says how many match — a category of 600 products is read 30 at a time, in a stable order (the id breaks ties),
   * never cut silently. A category name the shop does not have: its words are searched as free text and `categories` gives the
   * shop's categories.
   */
  async searchPage(agent: AgentScope, o: { query?: string; category?: string; limit?: number; offset?: number }): Promise<CataloguePage> {
    const limit = Math.min(Math.max(Math.trunc(o.limit ?? 10), 1), 30);
    const offset = Math.max(Math.trunc(o.offset ?? 0), 0);
    const asked = (o.category ?? '').trim().slice(0, 120);
    const named = asked ? await this.categoriesNamed(asked) : null;
    const unknown = !!named && !named.ids.length;
    // a category the shop does not have: its words are the question
    const q = (unknown ? [o.query ?? '', asked].join(' ') : (o.query ?? '')).trim().slice(0, 200);
    const tag = named ? (unknown ? { category: null, categories: await this.sellingCategories(agent) } : { category: named.names }) : {};
    const categoryIds = named && !unknown ? named.ids : null;
    const words = q ? this.searchWords(q) : [];
    if (!words.length) {
      if (!categoryIds) return { products: [], total: 0, ...tag };
      // the whole category, by name
      const where: Prisma.ProductWhereInput = { AND: [this.scopeWhere(agent), { categoryId: { in: categoryIds } }] };
      const [total, rows] = await Promise.all([prisma.product.count({ where }), prisma.product.findMany({ where, include, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: offset, take: limit })]);
      return { products: await this.present(rows, false, agent), total, ...tag };
    }
    const { scope, hay, score } = this.matchSql(agent, q, words);
    if (categoryIds) scope.push(Prisma.sql`p."categoryId" IN (${Prisma.join(categoryIds.map((c) => Prisma.sql`${c}::uuid`))})`);
    const rows = await prisma.$queryRaw<{ id: string | null; total: number }[]>`
      WITH m AS (
        SELECT t."id", t."updatedAt", (${score})::float AS score
        FROM (
          SELECT p."id", p."updatedAt", f_unaccent(p."name") AS "n", ${hay} AS "h", f_unaccent(coalesce(p."description", '')) AS "d"
          FROM "Product" p LEFT JOIN "Category" c ON c."id" = p."categoryId"
          WHERE p."workspaceId" = ${TenantContext.workspaceId()}::uuid AND ${Prisma.join(scope, ' AND ')}
          OFFSET 0
        ) t
      ), k AS (SELECT * FROM m WHERE score >= 0.9)
      SELECT x."id", n."total"
      FROM (SELECT count(*)::int AS "total" FROM k) n
      LEFT JOIN LATERAL (SELECT k."id", k.score, k."updatedAt" FROM k ORDER BY k.score DESC, k."updatedAt" DESC, k."id" ASC LIMIT ${limit} OFFSET ${offset}) x ON true
      ORDER BY x.score DESC, x."updatedAt" DESC, x."id" ASC`;
    const ids = rows.map((r) => r.id).filter((id): id is string => !!id);
    return { products: await this.byIds(agent, ids), total: rows[0]?.total ?? 0, ...tag };
  }

  /** §3.5: ≤ 60 products ⇒ the whole scope; above ⇒ the last-mentioned products + the best matches of the batch text. */
  async slice(agent: AgentScope, o: { text: string; lastProductIds: string[] }): Promise<CatalogueSlice> {
    const count = await this.count(agent);
    // journey 16/11 J04-1: a new shop's products wait for Djaber (04 §12, manual review by default): the prompt says so
    if (count === 0) {
      const awaitingReview = await this.awaitingReview(agent);
      return { count, full: true, products: [], ...(awaitingReview ? { awaitingReview } : {}) };
    }
    if (count <= FULL_CATALOGUE_MAX) {
      const rows = await prisma.product.findMany({ where: this.scopeWhere(agent), include, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
      return { count, full: true, products: await this.present(rows, true, agent) };
    }
    const last = await this.byIds(agent, o.lastProductIds, true);
    const found = o.text.trim() ? await this.search(agent, o.text, RETRIEVAL_TOP) : [];
    const seen = new Set(last.map((p) => p.id));
    return { count, full: false, products: [...last, ...found.filter((p) => !seen.has(p.id))] };
  }
}
