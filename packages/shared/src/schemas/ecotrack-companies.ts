// PV-DJABER-02 D8 (22/12) — the delivery companies that work through EcoTrack. An EcoTrack courier account belongs to ONE of
// them: the company is the host of the account's address (`https://<company>.ecotrack.dz`, or the company's own host for DHD
// and Conexlog). The customer knows the company (« Anderson »), not the platform behind it: the « add a courier » dialog
// lists the companies, picking one fills the address and proposes the company's name as the account's « Nom affiché » (the
// name the customer reads on the tracking page and the label).
//
// The list comes from third-party lists of EcoTrack companies; it was NOT checked by us host by host (assumptions-log
// 2026-12-22). That is why the address stays an editable field, why « Autre » keeps the free address, and why the server
// still accepts any `*.ecotrack.dz` host (`ECOTRACK_URL_RE`) — a company missing here can still be connected. The names are
// the slug of the host with a capital letter (no brand spelling is guessed), except the two read from their own host.
import { ECOTRACK_URL_RE } from './delivery';

export type EcotrackCompany = { slug: string; name: string; baseUrl: string };

const SUBDOMAINS = ['anderson', 'areex', 'bacexpress', 'coyoteexpressdz', 'distazero', '48hr', 'fret', 'golivri', 'mono', 'msmgo', 'negmar', 'packers', 'prest', 'rblivraison', 'rex', 'rocket', 'salvadelivery', 'speeddelivery', 'tsl', 'worldexpress'] as const;
const readable = (slug: string) => slug.charAt(0).toUpperCase() + slug.slice(1);

/** In the order of the dialog's list: by name, digits first. */
export const ECOTRACK_COMPANIES: readonly EcotrackCompany[] = [
  ...SUBDOMAINS.map((slug) => ({ slug, name: readable(slug), baseUrl: `https://${slug}.ecotrack.dz` })),
  { slug: 'dhd', name: 'DHD', baseUrl: 'https://platform.dhd-dz.com' },
  { slug: 'conexlog', name: 'Conexlog', baseUrl: 'https://app.conexlog-dz.com' },
].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }));

/** The address as the server stores it: no `/api/v1`, no final slash, lower case (same steps as `EcotrackCredentialsSchema`). */
const normalised = (url: string) => url.trim().replace(/\/$/, '').replace(/\/api\/v1$/i, '').toLowerCase();

/**
 * The company of an EcoTrack address, or null: an address the server would refuse, an `*.ecotrack.dz` host that is not in the
 * list (« Autre »), or no address. A pasted `/api/v1`, a final slash and capital letters are read as the server reads them.
 */
export const ecotrackCompanyOf = (baseUrl: string | null | undefined): EcotrackCompany | null => {
  const url = (baseUrl ?? '').trim();
  if (!url || !ECOTRACK_URL_RE.test(url)) return null;
  const n = normalised(url);
  return ECOTRACK_COMPANIES.find((c) => c.baseUrl === n) ?? null;
};
/** The company picked in the dialog's list, by its slug. */
export const ecotrackCompanyBySlug = (slug: string | null | undefined): EcotrackCompany | null => ECOTRACK_COMPANIES.find((c) => c.slug === slug) ?? null;
