// New back office (m12, docs/specs/15-back-office-v3.md §3 « Filters by relation ») — `GET /admin/bo/lookup/:entity`:
// the records a filter can be set to. Every list of the back office filters on its real relations (the shop, its owner,
// the plan, the wilaya, the page, the agent, the product…): the dropdown of such a filter lists records, searched on the
// server as the administrator types, and `ids` gives back the names of the records already chosen (a link someone shared).
import { z } from 'zod';

/**
 * `workspace` a shop · `owner` the owner of a shop · `user` any account · `admin` a member of the platform team ·
 * `member` a member of one shop (`workspaceId`) · `plan` an offer · `pack` a credit pack · `promo` a promo code ·
 * `wilaya` · `commune` (`wilayaId`) · `category` a product category · `product` · `channel` a connected page ·
 * `agent` an AI agent · `preset` an agent template · `aiProvider` · `aiModel` · `incident` an incident of the status page.
 */
export const BoLookupEntityValues = ['workspace', 'owner', 'user', 'admin', 'member', 'plan', 'pack', 'promo', 'wilaya', 'commune', 'category', 'product', 'channel', 'agent', 'preset', 'aiProvider', 'aiModel', 'incident'] as const;
export type BoLookupEntity = (typeof BoLookupEntityValues)[number];
export const BoLookupEntitySchema = z.enum(BoLookupEntityValues);

/** Options returned for one search (the dropdown says « affinez la recherche » beyond). */
export const BO_LOOKUP_LIMIT = 20;
/** Names asked back at once (`ids`). */
export const BO_LOOKUP_MAX_IDS = 50;

const idList = z.preprocess(
  (v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : v),
  z.array(z.string().min(1).max(64)).max(BO_LOOKUP_MAX_IDS).optional(),
);
export const BoLookupQuerySchema = z.object({
  /** searched text; absent = the first options in their usual order */
  q: z.string().trim().max(80).optional(),
  /** the records already chosen: their names are returned whatever `q` says */
  ids: idList,
  /** narrows `member`, `category`, `product`, `channel` and `agent` to one shop */
  workspaceId: z.string().uuid().optional(),
  /** narrows `commune` to one wilaya */
  wilayaId: z.coerce.number().int().min(1).max(99).optional(),
});
export type BoLookupQuery = z.infer<typeof BoLookupQuerySchema>;

export type BoLookupOptionDto = {
  /** the value the list filters on (a uuid; the number of a wilaya or commune; the slug of nothing — always the id) */
  id: string;
  label: string;
  /** what tells two records of the same name apart: the owner's e-mail, the shop of a product or a page, the slug of an offer… */
  hint: string | null;
};
