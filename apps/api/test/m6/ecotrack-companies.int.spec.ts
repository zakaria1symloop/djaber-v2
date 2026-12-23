// PV-DJABER-02 D8 (22/12) — EcoTrack groups many delivery companies; a courier account belongs to one of them (the host of
// its address). `POST /delivery/couriers` / `PATCH /delivery/couriers/:id`: an EcoTrack account saved without a « Nom affiché »
// takes the name of its company (« Anderson » — the name the customer knows), « EcoTrack » for an address outside the list;
// a name the shop typed always stays. Hosts are still limited to the EcoTrack ones (422), the routes to `delivery.manage`
// (403), an account to its workspace (404). Nothing here talks to a courier (fake driver + `forbidNetwork`).
import { ECOTRACK_COMPANIES } from '@djaber/shared';
import { asOperator, asOwner } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { forbidNetwork } from '../support/m3';
import { closeOutbox } from '../support/m4';
import { fakeCourier } from '../support/m6';

let app: TestApp;
let net: ReturnType<typeof forbidNetwork>;
beforeAll(async () => {
  app = await createTestApp();
  net = forbidNetwork();
});
afterAll(async () => {
  expect(net.spy).not.toHaveBeenCalled();
  net.restore();
  await closeOutbox();
  await app.close();
});
afterEach(() => fakeCourier(app).reset());

const TOKEN = 'eco-token-987654';
const eco = (baseUrl: string, over: Record<string, unknown> = {}) => ({ provider: 'ecotrack', credentials: { baseUrl, token: TOKEN }, ...over });

describe('EcoTrack companies (D8) — POST /delivery/couriers', () => {
  it('happy path: no name typed ⇒ the account is named after the company of its address; a typed name stays; an address outside the list ⇒ « EcoTrack »', async () => {
    const owner = await asOwner(app);
    const anderson = (await owner.post('/delivery/couriers', eco('https://anderson.ecotrack.dz')).expect(201)).body.data;
    expect(anderson).toMatchObject({ provider: 'ecotrack', displayName: 'Anderson', baseUrl: 'https://anderson.ecotrack.dz', platform: 'ecotrack', isActive: true, isDefault: true, credentialHints: { baseUrl: 'https://anderson.ecotrack.dz' } });
    expect(JSON.stringify(anderson)).not.toContain(TOKEN);
    // the address is read as typed: capitals, a pasted /api/v1, a final slash
    expect((await owner.post('/delivery/couriers', eco('https://Rex.EcoTrack.dz/api/v1/', { displayName: null })).expect(201)).body.data).toMatchObject({ displayName: 'Rex', baseUrl: 'https://rex.ecotrack.dz' });
    // the two companies on their own host
    expect((await owner.post('/delivery/couriers', eco('https://platform.dhd-dz.com')).expect(201)).body.data.displayName).toBe('DHD');
    expect((await owner.post('/delivery/couriers', eco('https://app.conexlog-dz.com', { displayName: '' })).expect(201)).body.data.displayName).toBe('Conexlog');
    // the shop's own name wins
    expect((await owner.post('/delivery/couriers', eco('https://golivri.ecotrack.dz', { displayName: 'Livraison rapide' })).expect(201)).body.data.displayName).toBe('Livraison rapide');
    // an EcoTrack address that is not in the list (« Autre ») is still accepted, named « EcoTrack » as before
    expect((await owner.post('/delivery/couriers', eco('https://boutique.ecotrack.dz')).expect(201)).body.data).toMatchObject({ displayName: 'EcoTrack', baseUrl: 'https://boutique.ecotrack.dz' });
    const list = (await owner.get('/delivery/couriers').expect(200)).body.data as { displayName: string }[];
    expect(list.map((c) => c.displayName).sort()).toEqual(['Anderson', 'Conexlog', 'DHD', 'EcoTrack', 'Livraison rapide', 'Rex']);
    // the same company twice in one shop: the account exists
    expect((await owner.post('/delivery/couriers', eco('https://anderson.ecotrack.dz/')).expect(409)).body.error).toMatchObject({ code: 'CONFLICT', details: { provider: 'ecotrack', baseUrl: 'https://anderson.ecotrack.dz' } });
  });

  it('every company of the list can be connected and gets its own name', async () => {
    const owner = await asOwner(app);
    for (const c of ECOTRACK_COMPANIES) expect((await owner.post('/delivery/couriers', eco(c.baseUrl)).expect(201)).body.data).toMatchObject({ displayName: c.name, baseUrl: c.baseUrl });
    expect((await owner.get('/delivery/couriers').expect(200)).body.data).toHaveLength(ECOTRACK_COMPANIES.length);
  });

  it('422: an address that is not an EcoTrack one, an http address, a missing token, a name of one letter', async () => {
    const owner = await asOwner(app);
    for (const bad of ['https://anderson.example.com', 'http://anderson.ecotrack.dz', 'https://anderson.ecotrack.dz.evil.com', 'https://dhd-dz.com', 'anderson'])
      expect([bad, (await owner.post('/delivery/couriers', eco(bad)).expect(422)).body.error.fields]).toEqual([bad, { 'credentials.baseUrl': 'validation.url_https' }]);
    expect((await owner.post('/delivery/couriers', { provider: 'ecotrack', credentials: { baseUrl: 'https://anderson.ecotrack.dz' } }).expect(422)).body.error.fields).toMatchObject({ 'credentials.token': 'validation.required' });
    expect((await owner.post('/delivery/couriers', eco('https://anderson.ecotrack.dz', { displayName: 'A' })).expect(422)).body.error.fields).toMatchObject({ displayName: 'validation.length' });
    expect((await owner.get('/delivery/couriers').expect(200)).body.data).toHaveLength(0);
  });

  it('403 without `delivery.manage`; 404 for the account of another workspace', async () => {
    const owner = await asOwner(app);
    const operator = await asOperator(app, owner.workspaceId);
    expect((await operator.post('/delivery/couriers', eco('https://anderson.ecotrack.dz')).expect(403)).body.error.code).toBe('FORBIDDEN');
    const account = (await owner.post('/delivery/couriers', eco('https://anderson.ecotrack.dz')).expect(201)).body.data;
    expect((await operator.patch(`/delivery/couriers/${account.id}`, { displayName: 'Autre nom' }).expect(403)).body.error.code).toBe('FORBIDDEN');
    const stranger = await asOwner(app);
    expect((await stranger.patch(`/delivery/couriers/${account.id}`, { displayName: 'Autre nom' }).expect(404)).body.error.code).toBe('NOT_FOUND');
    await stranger.delete(`/delivery/couriers/${account.id}`).expect(404);
    expect((await stranger.get('/delivery/couriers').expect(200)).body.data).toHaveLength(0);
    // the same company in another shop is that shop's own account
    expect((await stranger.post('/delivery/couriers', eco('https://anderson.ecotrack.dz')).expect(201)).body.data).toMatchObject({ displayName: 'Anderson' });
    expect((await owner.get(`/delivery/couriers`).expect(200)).body.data[0]).toMatchObject({ id: account.id, displayName: 'Anderson' });
  });
});

describe('EcoTrack companies (D8) — PATCH /delivery/couriers/:id', () => {
  it('the address moves to another company: a name that was the proposed one follows it, a name the shop typed stays', async () => {
    const owner = await asOwner(app);
    const a = (await owner.post('/delivery/couriers', eco('https://anderson.ecotrack.dz')).expect(201)).body.data;
    // the edit dialog sends the name it shows: unchanged ⇒ not typed ⇒ it follows the new company
    const moved = (await owner.patch(`/delivery/couriers/${a.id}`, { displayName: 'Anderson', credentials: { baseUrl: 'https://rocket.ecotrack.dz', token: TOKEN } }).expect(200)).body.data;
    expect(moved).toMatchObject({ displayName: 'Rocket', baseUrl: 'https://rocket.ecotrack.dz', lastTest: null });
    // to an address outside the list ⇒ « EcoTrack »; back to a listed one ⇒ the company again
    expect((await owner.patch(`/delivery/couriers/${a.id}`, { credentials: { baseUrl: 'https://boutique.ecotrack.dz', token: TOKEN } }).expect(200)).body.data.displayName).toBe('EcoTrack');
    expect((await owner.patch(`/delivery/couriers/${a.id}`, { credentials: { baseUrl: 'https://mono.ecotrack.dz', token: TOKEN } }).expect(200)).body.data.displayName).toBe('Mono');
    // a name the shop typed: kept when the address changes, and when only the token changes
    expect((await owner.patch(`/delivery/couriers/${a.id}`, { displayName: 'Mon livreur' }).expect(200)).body.data.displayName).toBe('Mon livreur');
    expect((await owner.patch(`/delivery/couriers/${a.id}`, { displayName: 'Mon livreur', credentials: { baseUrl: 'https://negmar.ecotrack.dz', token: TOKEN } }).expect(200)).body.data).toMatchObject({ displayName: 'Mon livreur', baseUrl: 'https://negmar.ecotrack.dz' });
    // a new name typed together with a new address is the typed one
    expect((await owner.patch(`/delivery/couriers/${a.id}`, { displayName: 'Packers Oran', credentials: { baseUrl: 'https://packers.ecotrack.dz', token: TOKEN } }).expect(200)).body.data.displayName).toBe('Packers Oran');
  });

  it('same address, new token: the name does not move; 422 for an address that is not an EcoTrack one; 409 onto a company the shop already has', async () => {
    const owner = await asOwner(app);
    const a = (await owner.post('/delivery/couriers', eco('https://tsl.ecotrack.dz')).expect(201)).body.data;
    const b = (await owner.post('/delivery/couriers', eco('https://fret.ecotrack.dz')).expect(201)).body.data;
    expect((await owner.patch(`/delivery/couriers/${a.id}`, { credentials: { baseUrl: 'https://tsl.ecotrack.dz', token: 'eco-token-000000' } }).expect(200)).body.data).toMatchObject({ displayName: 'Tsl', baseUrl: 'https://tsl.ecotrack.dz' });
    expect((await owner.patch(`/delivery/couriers/${a.id}`, { credentials: { baseUrl: 'https://tsl.example.com', token: TOKEN } }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    expect((await owner.patch(`/delivery/couriers/${a.id}`, { credentials: { baseUrl: 'https://fret.ecotrack.dz', token: TOKEN } }).expect(409)).body.error).toMatchObject({ code: 'CONFLICT', details: { provider: 'ecotrack' } });
    const list = (await owner.get('/delivery/couriers').expect(200)).body.data as { id: string; displayName: string }[];
    expect(list.find((c) => c.id === a.id)!.displayName).toBe('Tsl');
    expect(list.find((c) => c.id === b.id)!.displayName).toBe('Fret');
  });
});
