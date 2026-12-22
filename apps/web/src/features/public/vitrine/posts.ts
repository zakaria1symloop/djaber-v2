// Vitrine, section 2 (docs/specs/15-vitrine.md §3): the example posts and the timeline of the scene. No React here.
// Same rules as the real page analysis (CHN-08): a post that is no product is skipped, a product without a price is
// « prix manquant », one that is already in the catalogue is « existe déjà »; only the complete new ones are imported.
export type Network = 'facebook' | 'instagram';

export type PostId = 'dress' | 'bag' | 'greeting' | 'sneakers' | 'scarf' | 'leila' | 'glasses' | 'tracksuit';
/** `new` ready to import · `noPrice` · `exists` already in the catalogue · `skipped` no product in the post */
export type PostResult = 'new' | 'noPrice' | 'exists' | 'skipped';
export type Post = { id: PostId; network: Network; lang: 'fr' | 'ar'; result: PostResult; price: number | null };
export const POSTS: readonly Post[] = [
  { id: 'dress', network: 'facebook', lang: 'fr', result: 'new', price: 4500 },
  { id: 'bag', network: 'instagram', lang: 'fr', result: 'new', price: 6200 },
  { id: 'greeting', network: 'facebook', lang: 'ar', result: 'skipped', price: null },
  { id: 'sneakers', network: 'instagram', lang: 'fr', result: 'new', price: 5800 },
  { id: 'scarf', network: 'facebook', lang: 'ar', result: 'new', price: 1200 },
  { id: 'leila', network: 'instagram', lang: 'fr', result: 'exists', price: 4500 },
  { id: 'glasses', network: 'facebook', lang: 'fr', result: 'new', price: 2500 },
  { id: 'tracksuit', network: 'instagram', lang: 'fr', result: 'noPrice', price: null },
];
/** Figures of the example page, the ones Meta gives (CHN-07). */
export const PAGE_FIGURES = [
  { key: 'fans', value: 12480 },
  { key: 'impressions', value: 86300 },
  { key: 'engagements', value: 4120 },
] as const;

/** Step 0: the page as it is · steps 1 to 8: one post is read at each step · then the summary · then the import. */
export const SUMMARY_STEP = POSTS.length + 1;
export const IMPORT_STEP = SUMMARY_STEP + 1;
export const POST_STEPS: readonly number[] = [900, ...POSTS.map(() => 1050), 2200, 0];

/** Where a post is at a step. */
export const postAt = (index: number, step: number): 'waiting' | 'reading' | 'read' => (step <= index ? 'waiting' : step === index + 1 ? 'reading' : 'read');

export const summary = () => {
  const count = (r: PostResult) => POSTS.filter((p) => p.result === r).length;
  return { posts: POSTS.length, detected: POSTS.length - count('skipped'), ready: count('new'), noPrice: count('noPrice'), exists: count('exists') };
};
