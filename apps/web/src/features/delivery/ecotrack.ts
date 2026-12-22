// PV-DJABER-02 D8 (22/12) — « Ajouter un transporteur », EcoTrack: the list of delivery companies (shared catalogue
// `ECOTRACK_COMPANIES`). Pure rules of the dialog (unit tested in ecotrack.spec.ts): what a pick does to the address and to the
// « Nom affiché », and which entry of the list an address stands for. The address always stays an editable field.
import { ecotrackCompanyBySlug, ecotrackCompanyOf } from '@djaber/shared';

/** The last entry of the list: a company that is not in it — the shop types its address. */
export const ECOTRACK_OTHER = 'other';

/** `proposed`: the name the last pick proposed ('' = none) — the dialog keeps it to know whether the shop typed its own since. */
export type EcotrackCompanyFields = { baseUrl: string; displayName: string; proposed: string };

/**
 * A pick in the company list. A company: its address fills the address field and its name is proposed as the displayed name —
 * only while that name is empty or still a proposed one (the name of the last pick, or of the company whose address is in the
 * field): a name the shop typed is never replaced. « Autre »: the address of a listed company is emptied so the shop types
 * its own (an address it typed stays), and a proposed name goes with it.
 */
export function pickEcotrackCompany(pick: string, form: EcotrackCompanyFields): EcotrackCompanyFields {
  const company = ecotrackCompanyBySlug(pick);
  const listed = ecotrackCompanyOf(form.baseUrl);
  const name = form.displayName.trim();
  const untouched = !name || name === form.proposed || (!!listed && name === listed.name);
  if (company) return { baseUrl: company.baseUrl, displayName: untouched ? company.name : form.displayName, proposed: company.name };
  return { baseUrl: listed ? '' : form.baseUrl, displayName: untouched ? '' : form.displayName, proposed: '' };
}

/**
 * The entry of the list the form shows: the company of the address; « Autre » for any other address, or when « Autre » was
 * picked and nothing is typed yet; '' (« Choisir la société ») while nothing is typed and nothing was picked.
 */
export const ecotrackPickOf = (baseUrl: string, otherPicked: boolean): string => ecotrackCompanyOf(baseUrl)?.slug ?? (baseUrl.trim() || otherPicked ? ECOTRACK_OTHER : '');
