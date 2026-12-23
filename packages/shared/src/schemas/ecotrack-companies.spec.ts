// PV-DJABER-02 D8 (22/12) — the companies grouped by EcoTrack: the list of the « add a courier » dialog and its lookup by address.
import { describe, expect, it } from 'vitest';
import { ECOTRACK_URL_RE, EcotrackCredentialsSchema } from './delivery';
import { ECOTRACK_COMPANIES, ecotrackCompanyBySlug, ecotrackCompanyOf } from './ecotrack-companies';

describe('EcoTrack companies (D8)', () => {
  it('the 22 companies of the owner decision, each with a name and an https address — none added', () => {
    expect(ECOTRACK_COMPANIES.map((c) => c.slug).sort()).toEqual(
      ['48hr', 'anderson', 'areex', 'bacexpress', 'conexlog', 'coyoteexpressdz', 'dhd', 'distazero', 'fret', 'golivri', 'mono', 'msmgo', 'negmar', 'packers', 'prest', 'rblivraison', 'rex', 'rocket', 'salvadelivery', 'speeddelivery', 'tsl', 'worldexpress'].sort(),
    );
    expect(new Set(ECOTRACK_COMPANIES.map((c) => c.baseUrl)).size).toBe(22);
    expect(new Set(ECOTRACK_COMPANIES.map((c) => c.name)).size).toBe(22);
  });

  it('every address is one the server accepts and stores unchanged', () => {
    for (const c of ECOTRACK_COMPANIES) {
      expect([c.slug, ECOTRACK_URL_RE.test(c.baseUrl)]).toEqual([c.slug, true]);
      expect(EcotrackCredentialsSchema.parse({ baseUrl: c.baseUrl, token: 'eco-token-987654' }).baseUrl).toBe(c.baseUrl);
    }
    expect(ecotrackCompanyBySlug('anderson')).toEqual({ slug: 'anderson', name: 'Anderson', baseUrl: 'https://anderson.ecotrack.dz' });
    expect(ecotrackCompanyBySlug('dhd')).toEqual({ slug: 'dhd', name: 'DHD', baseUrl: 'https://platform.dhd-dz.com' });
    expect(ecotrackCompanyBySlug('conexlog')).toEqual({ slug: 'conexlog', name: 'Conexlog', baseUrl: 'https://app.conexlog-dz.com' });
  });

  it('the names are the host slug with a capital letter — no brand spelling is guessed — except DHD and Conexlog', () => {
    const names = Object.fromEntries(ECOTRACK_COMPANIES.map((c) => [c.slug, c.name]));
    expect(names).toMatchObject({ bacexpress: 'Bacexpress', coyoteexpressdz: 'Coyoteexpressdz', '48hr': '48hr', rblivraison: 'Rblivraison', tsl: 'Tsl', worldexpress: 'Worldexpress', dhd: 'DHD', conexlog: 'Conexlog' });
    for (const c of ECOTRACK_COMPANIES) if (c.slug !== 'dhd') expect(c.name.toLowerCase()).toBe(c.slug);
  });

  it('the list reads in alphabetical order, the name starting with a digit first', () => {
    expect(ECOTRACK_COMPANIES.map((c) => c.name).slice(0, 7)).toEqual(['48hr', 'Anderson', 'Areex', 'Bacexpress', 'Conexlog', 'Coyoteexpressdz', 'DHD']);
    expect(ECOTRACK_COMPANIES.at(-1)!.name).toBe('Worldexpress');
  });

  it('ecotrackCompanyOf: the company of an address, read as the server reads it (final slash, pasted /api/v1, capitals)', () => {
    expect(ecotrackCompanyOf('https://anderson.ecotrack.dz')?.name).toBe('Anderson');
    expect(ecotrackCompanyOf(' https://Anderson.EcoTrack.dz/ ')?.slug).toBe('anderson');
    expect(ecotrackCompanyOf('https://48hr.ecotrack.dz/api/v1')?.name).toBe('48hr');
    expect(ecotrackCompanyOf('https://platform.dhd-dz.com/api/v1/')?.name).toBe('DHD');
    expect(ecotrackCompanyOf('https://app.conexlog-dz.com')?.name).toBe('Conexlog');
  });

  it('ecotrackCompanyOf: null for a host outside the list (« Autre »), an address the server refuses, or nothing', () => {
    // a real EcoTrack host that is not in the list: still accepted by the server, shown as « Autre »
    expect(ECOTRACK_URL_RE.test('https://boutique.ecotrack.dz')).toBe(true);
    expect(ecotrackCompanyOf('https://boutique.ecotrack.dz')).toBeNull();
    expect(ecotrackCompanyOf('https://api.anderson.ecotrack.dz')).toBeNull();
    for (const bad of ['http://anderson.ecotrack.dz', 'https://anderson.ecotrack.dz.evil.com', 'https://anderson.ecotrack.dz/autre', 'anderson.ecotrack.dz', 'https://dhd-dz.com', 'anderson', '', null, undefined]) expect([bad, ecotrackCompanyOf(bad)]).toEqual([bad, null]);
    expect(ecotrackCompanyBySlug('other')).toBeNull();
    expect(ecotrackCompanyBySlug(null)).toBeNull();
  });
});
