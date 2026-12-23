// PV-DJABER-02 D8 (22/12) — the company list of « Ajouter un transporteur » (EcoTrack) and the name of an EcoTrack account on the shop's screens.
import { describe, expect, it } from 'vitest';
import { ECOTRACK_OTHER, ecotrackPickOf, pickEcotrackCompany } from './ecotrack';
import { courierHint, courierName } from './logic';

const ANDERSON = 'https://anderson.ecotrack.dz';
const REX = 'https://rex.ecotrack.dz';
const OWN = 'https://boutique.ecotrack.dz';

describe('D8 — picking a company in the list', () => {
  it('fills the address and proposes the company name as the displayed name', () => {
    expect(pickEcotrackCompany('anderson', { baseUrl: '', displayName: '', proposed: '' })).toEqual({ baseUrl: ANDERSON, displayName: 'Anderson', proposed: 'Anderson' });
    expect(pickEcotrackCompany('dhd', { baseUrl: '', displayName: '  ', proposed: '' })).toEqual({ baseUrl: 'https://platform.dhd-dz.com', displayName: 'DHD', proposed: 'DHD' });
    expect(pickEcotrackCompany('conexlog', { baseUrl: OWN, displayName: '', proposed: '' })).toEqual({ baseUrl: 'https://app.conexlog-dz.com', displayName: 'Conexlog', proposed: 'Conexlog' });
  });
  it('another company picked after the first: the address and the proposed name follow — also when the address was retyped in between', () => {
    expect(pickEcotrackCompany('rex', { baseUrl: ANDERSON, displayName: 'Anderson', proposed: 'Anderson' })).toEqual({ baseUrl: REX, displayName: 'Rex', proposed: 'Rex' });
    expect(pickEcotrackCompany('rex', { baseUrl: OWN, displayName: 'Anderson', proposed: 'Anderson' })).toEqual({ baseUrl: REX, displayName: 'Rex', proposed: 'Rex' });
    // the address was typed by hand and the name is that company's own: still a proposed name
    expect(pickEcotrackCompany('rex', { baseUrl: ANDERSON, displayName: 'Anderson', proposed: '' })).toEqual({ baseUrl: REX, displayName: 'Rex', proposed: 'Rex' });
  });
  it('a name the shop typed is never replaced', () => {
    expect(pickEcotrackCompany('rex', { baseUrl: ANDERSON, displayName: 'Mon livreur', proposed: 'Anderson' })).toEqual({ baseUrl: REX, displayName: 'Mon livreur', proposed: 'Rex' });
    expect(pickEcotrackCompany('anderson', { baseUrl: '', displayName: 'Livraison Oran', proposed: '' })).toEqual({ baseUrl: ANDERSON, displayName: 'Livraison Oran', proposed: 'Anderson' });
  });
  it('« Autre »: the address of a listed company is emptied with its proposed name; an address or a name the shop typed stays', () => {
    expect(pickEcotrackCompany(ECOTRACK_OTHER, { baseUrl: ANDERSON, displayName: 'Anderson', proposed: 'Anderson' })).toEqual({ baseUrl: '', displayName: '', proposed: '' });
    expect(pickEcotrackCompany(ECOTRACK_OTHER, { baseUrl: ANDERSON, displayName: 'Mon livreur', proposed: 'Anderson' })).toEqual({ baseUrl: '', displayName: 'Mon livreur', proposed: '' });
    expect(pickEcotrackCompany(ECOTRACK_OTHER, { baseUrl: OWN, displayName: 'Boutique', proposed: '' })).toEqual({ baseUrl: OWN, displayName: 'Boutique', proposed: '' });
    expect(pickEcotrackCompany(ECOTRACK_OTHER, { baseUrl: '', displayName: '', proposed: '' })).toEqual({ baseUrl: '', displayName: '', proposed: '' });
  });
  it('the list follows the address field: a listed address shows its company, any other one « Autre », nothing typed « Choisir la société »', () => {
    expect(ecotrackPickOf('', false)).toBe('');
    expect(ecotrackPickOf('', true)).toBe(ECOTRACK_OTHER);
    expect(ecotrackPickOf(ANDERSON, false)).toBe('anderson');
    expect(ecotrackPickOf('https://Anderson.ecotrack.dz/api/v1/', true)).toBe('anderson');
    expect(ecotrackPickOf('https://boutique.ecotrack.dz', false)).toBe(ECOTRACK_OTHER);
    expect(ecotrackPickOf('https://ander', false)).toBe(ECOTRACK_OTHER);
  });
});

describe('D8 — the name of an EcoTrack account on the shop screens (list, send dialog)', () => {
  const tr = ((k: string, p?: Record<string, unknown>) => ({ 'couriers.provider.ecotrack': 'EcoTrack', 'couriers.provider.zrexpress': 'ZR Express', 'couriers.provider.yalidine': 'Yalidine' })[k] ?? `${k}:${p?.count ?? ''}:${p?.name ?? ''}`) as never;
  const eco = (displayName: string, baseUrl: string | null = ANDERSON) => ({ displayName, provider: 'ecotrack', platform: null, baseUrl });

  it('the company is shown, not just « EcoTrack »', () => {
    expect(courierName(tr, eco('Anderson'))).toBe('EcoTrack · Anderson');
    // the name given before the companies were listed
    expect(courierName(tr, eco('EcoTrack'))).toBe('EcoTrack · Anderson');
    expect(courierName(tr, eco('ecotrack ', 'https://platform.dhd-dz.com'))).toBe('EcoTrack · DHD');
    expect(courierName(tr, eco('Mon livreur'))).toBe('EcoTrack · Anderson · Mon livreur');
  });
  it('said once: a label that names the company, or the platform, does not repeat it', () => {
    expect(courierName(tr, eco('Anderson Oran'))).toBe('EcoTrack · Anderson Oran');
    expect(courierName(tr, eco('EcoTrack Anderson'))).toBe('EcoTrack Anderson');
    expect(courierName(tr, eco('anderson (ecotrack)'))).toBe('anderson (ecotrack)');
  });
  it('a company name is a word of its own: « Rex » is not said by « Express »', () => {
    expect(courierName(tr, eco('Mon Express', REX))).toBe('EcoTrack · Rex · Mon Express');
    expect(courierName(tr, eco('Rex Express', REX))).toBe('EcoTrack · Rex Express');
  });
  it('an address outside the list, or no address: as before', () => {
    expect(courierName(tr, eco('EcoTrack', 'https://boutique.ecotrack.dz'))).toBe('EcoTrack');
    expect(courierName(tr, eco('Boutique', 'https://boutique.ecotrack.dz'))).toBe('EcoTrack · Boutique');
    expect(courierName(tr, eco('Boutique', null))).toBe('EcoTrack · Boutique');
    expect(courierName(tr, { displayName: 'eco-1', provider: 'ecotrack' })).toBe('EcoTrack · eco-1');
  });
  it('the other couriers are not touched, even on an address that looks like a company', () => {
    expect(courierName(tr, { displayName: 'zr-api', provider: 'zrexpress', baseUrl: ANDERSON })).toBe('ZR Express · zr-api');
    expect(courierName(tr, { displayName: 'Yalidine', provider: 'yalidine', platform: 'yalidine', baseUrl: '' })).toBe('Yalidine');
  });
  it('the send dialog proposes the default courier with its company', () => {
    expect(courierHint(tr, [{ ...eco('EcoTrack'), isDefault: true }, { displayName: 'zr-api', provider: 'zrexpress', isDefault: false }])).toBe('send.couriersHint:2:EcoTrack · Anderson');
  });
});
