// Vitrine, section 3 (docs/specs/15-vitrine.md §3): the example posts and the timeline of the scene. No React here.
// Same rules as the real page analysis (CHN-08): a post without product is skipped, a product without a price is kept
// « prix à compléter » and is not imported with the others.
export type PostId = 'bag' | 'watch' | 'cream' | 'sale' | 'glasses' | 'bracelet' | 'perfume' | 'wallet' | 'lipstick';
export type ProductId = Exclude<PostId, 'sale'>;
export type Post = { id: PostId; lang: 'fr' | 'ar'; price: number | null; product: boolean };
/** In the order of the profile grid (3 per row), which is also the order of reading. */
export const POSTS: readonly Post[] = [
  { id: 'bag', lang: 'fr', price: 6200, product: true },
  { id: 'watch', lang: 'ar', price: 8500, product: true },
  { id: 'cream', lang: 'ar', price: 1800, product: true },
  { id: 'sale', lang: 'fr', price: null, product: false },
  { id: 'glasses', lang: 'fr', price: 2500, product: true },
  { id: 'bracelet', lang: 'fr', price: null, product: true },
  { id: 'perfume', lang: 'fr', price: 4900, product: true },
  { id: 'wallet', lang: 'fr', price: 3400, product: true },
  { id: 'lipstick', lang: 'ar', price: 950, product: true },
];
export const PRODUCTS = POSTS.filter((p) => p.product);
export const READY = PRODUCTS.filter((p) => p.price !== null).length;

/** Figures of the example page, the ones Meta gives (CHN-07); impressions of the last 30 days for the curve. */
export const PAGE_FIGURES = { fans: 12480, impressions: 86300, engagements: 4120 } as const;
export const IMPRESSIONS = [1900, 2100, 1750, 2050, 2300, 2150, 2600, 2250, 2400, 2100, 2350, 2700, 2550, 2900, 2500, 2650, 3100, 2850, 2700, 3000, 3350, 3050, 3300, 3600, 3250, 3500, 3900, 4050, 4500, 4900] as const;

/** Step 0: the page alone · steps 1 to 9: one post is read at each step, faster and faster · the total · the import. */
export const TOTAL_STEP = POSTS.length + 1;
export const IMPORT_STEP = TOTAL_STEP + 1;
export const SCENE_STEPS: readonly number[] = [900, 2700, 2200, 1900, 1900, 1600, 1600, 1500, 1500, 1500, 1700, 7000];

/** Where a post is at a step: in the grid, in the hands of the AI, or done. */
export const postAt = (index: number, step: number): 'grid' | 'read' | 'done' => (step <= index ? 'grid' : step === index + 1 ? 'read' : 'done');
/** Products already in the catalogue at a step. */
export const foundAt = (step: number) => POSTS.filter((p, i) => p.product && postAt(i, step) === 'done').length;

/** « [Sac cuir noir] dispo, [6200 da] » → its parts; the ones in brackets are what the AI takes from the post. */
export const captionParts = (caption: string) =>
  caption
    .split(/[[\]]/)
    .map((text, i) => ({ text, found: i % 2 === 1 }))
    .filter((p) => p.text);
