// Vitrine, section 2 (docs/specs/15-vitrine.md §3): the example posts of the scene. No React here.
// Same rule as the real page analysis (CHN-08): the price comes from the post; without one, the merchant fills it in.
export type Network = 'facebook' | 'instagram';
export type PostId = 'bag' | 'watch' | 'cream' | 'bracelet' | 'glasses' | 'perfume';
export type Post = { id: PostId; network: Network; lang: 'fr' | 'ar'; price: number | null };
export const POSTS: readonly Post[] = [
  { id: 'bag', network: 'instagram', lang: 'fr', price: 6200 },
  { id: 'watch', network: 'facebook', lang: 'ar', price: 8500 },
  { id: 'cream', network: 'instagram', lang: 'ar', price: 1800 },
  { id: 'bracelet', network: 'facebook', lang: 'fr', price: null },
  { id: 'glasses', network: 'instagram', lang: 'fr', price: 2500 },
  { id: 'perfume', network: 'facebook', lang: 'fr', price: 4900 },
];

/** Figures of the example page, the ones Meta gives (CHN-07). */
export const PAGE_FIGURES = { fans: 12480, impressions: 86300, engagements: 4120 } as const;

/** « [Sac cuir noir] dispo, [6200 da] » → its parts; the ones in brackets are what the AI takes from the post. */
export const captionParts = (caption: string) =>
  caption
    .split(/[[\]]/)
    .map((text, i) => ({ text, found: i % 2 === 1 }))
    .filter((p) => p.text);
