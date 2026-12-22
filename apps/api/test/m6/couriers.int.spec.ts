// M6 — courier accounts (DLV-03): per-provider required fields, encrypted credentials (never returned), connection
// test, default account, active toggle, delete guard; courier rates + "copy into my grid" (DLV-07).
import { rawPrisma } from '@djaber/db';
import { asAdmin, asOperator, asOwner } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { forbidNetwork } from '../support/m3';
import { closeOutbox } from '../support/m4';
import { seedFees } from '../support/m5';
import { addCourier, confirmedOrder, CREDS, db, drain, fakeCourier, send } from '../support/m6';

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

describe('courier accounts (DLV-03)', () => {
  it('providers catalogue: required fields per provider, capabilities, Djaber label for ZR and "Livraison propre"', async () => {
    const owner = await asOwner(app);
    const res = await owner.get('/delivery/couriers/providers').expect(200);
    const by = Object.fromEntries(res.body.data.map((p: any) => [p.provider, p]));
    expect(by.zrexpress.fields.map((f: any) => f.key)).toEqual(['token', 'key']);
    expect(by.ecotrack.fields.map((f: any) => f.key)).toEqual(['baseUrl', 'token']);
    // tester report 25/10 UX-009: the simulated driver is said (nothing reaches the couriers)
    expect(by.zrexpress.simulated).toBe(true);
    expect(by.yalidine.fields.map((f: any) => f.key)).toEqual(['apiId', 'apiToken']);
    expect(by.zrexpress).toMatchObject({ labelSource: 'djaber', capabilities: { label: false, cancel: false, rates: true } });
    expect(by.ecotrack).toMatchObject({ labelSource: 'courier', capabilities: { label: true, cancel: true, retry: true } });
    expect(by.yalidine.capabilities).toMatchObject({ stopdesk: true, webhook: true });
    expect(by.manual).toMatchObject({ account: false, fields: [] });
  });

  it('create: per-provider required fields (422), credentials encrypted and never returned (masked hints), first account = default, 409 duplicate', async () => {
    const owner = await asOwner(app);
    const missing = await owner.post('/delivery/couriers', { provider: 'zrexpress', credentials: { token: 'abc' } }).expect(422);
    expect(missing.body.error).toMatchObject({ code: 'VALIDATION_ERROR', fields: { 'credentials.key': 'validation.required' } });
    const badUrl = await owner.post('/delivery/couriers', { provider: 'ecotrack', credentials: { baseUrl: 'http://evil.example.com', token: 'x' } }).expect(422);
    expect(badUrl.body.error.fields).toMatchObject({ 'credentials.baseUrl': 'validation.url_https' });
    await owner.post('/delivery/couriers', { provider: 'dhl', credentials: {} }).expect(422);

    const zr = await addCourier(owner, 'zrexpress');
    expect(zr).toMatchObject({ provider: 'zrexpress', displayName: 'ZR Express', isActive: true, isDefault: true, credentialsSet: true, credentialHints: { token: '••••3456', key: '••••cdef' }, lastTest: null, webhookUrl: null });
    expect(JSON.stringify(zr)).not.toContain(CREDS.zrexpress.token);
    const row = await rawPrisma.courierAccount.findUniqueOrThrow({ where: { id: zr.id } });
    expect(Buffer.from(row.credentials).toString('utf8')).not.toContain(CREDS.zrexpress.token);
    expect((await db.workspace.findUniqueOrThrow({ where: { id: owner.workspaceId } })).defaultCourierAccountId).toBe(zr.id);

    const yal = await addCourier(owner, 'yalidine', { displayName: 'Yalidine Alger' });
    expect(yal).toMatchObject({ isDefault: false, webhookSecretSet: true, webhookUrl: expect.stringContaining(`/api/v1/webhooks/couriers/${yal.id}`) });
    const dup = await owner.post('/delivery/couriers', { provider: 'zrexpress', credentials: CREDS.zrexpress }).expect(409);
    expect(dup.body.error.code).toBe('CONFLICT');
    const list = (await owner.get('/delivery/couriers').expect(200)).body.data;
    expect(list.map((a: any) => a.id)).toEqual([zr.id, yal.id]);
  });

  it('ZR Express new platform: API key + tenant id ⇒ platform `app` (label, cancel, stop-desks); a Procolis account can sit next to it; credentials stay on their platform', async () => {
    const owner = await asOwner(app);
    const catalogue = (await owner.get('/delivery/couriers/providers').expect(200)).body.data.find((p: any) => p.provider === 'zrexpress');
    expect(catalogue.platforms.map((p: any) => [p.key, p.fields.map((f: any) => f.key), p.labelSource])).toEqual([
      ['app', ['apiKey', 'tenantId'], 'courier'],
      ['procolis', ['token', 'key'], 'djaber'],
    ]);
    const half = await owner.post('/delivery/couriers', { provider: 'zrexpress', credentials: { apiKey: 'zr-app-key-123456' } }).expect(422);
    expect(half.body.error.fields).toMatchObject({ 'credentials.tenantId': 'validation.required' });

    const zrApp = (await owner.post('/delivery/couriers', { provider: 'zrexpress', credentials: { apiKey: 'zr-app-key-123456', tenantId: 'tenant-0001' } }).expect(201)).body.data;
    expect(zrApp).toMatchObject({ provider: 'zrexpress', platform: 'app', baseUrl: 'https://api.zrexpress.app', credentialHints: { apiKey: '••••3456' }, capabilities: { label: true, cancel: true, stopdesk: true, rates: true } });
    expect(JSON.stringify(zrApp)).not.toContain('zr-app-key-123456');
    expect((await owner.post(`/delivery/couriers/${zrApp.id}/test`).expect(200)).body.data).toMatchObject({ ok: true });
    const procolis = await addCourier(owner, 'zrexpress');
    expect(procolis).toMatchObject({ platform: 'procolis', baseUrl: '', capabilities: { label: false, cancel: false } });
    expect((await owner.post('/delivery/couriers', { provider: 'zrexpress', credentials: { apiKey: 'other-key-0000', tenantId: 'tenant-0002' } }).expect(409)).body.error.code).toBe('CONFLICT');
    // a ZR account keeps its platform: its parcels are tracked there
    expect((await owner.patch(`/delivery/couriers/${zrApp.id}`, { credentials: CREDS.zrexpress }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    await owner.patch(`/delivery/couriers/${zrApp.id}`, { credentials: { apiKey: 'zr-app-key-999999', tenantId: 'tenant-0001' } }).expect(200);
  });

  // 03/12: a shop's Yalidine keys were refused — they came from guepex.app, the same API on Guepex's host
  it('Yalidine on two hosts: platform `guepex` ⇒ api.guepex.app, named « Guepex », next to a Yalidine account; PATCH platform moves the host (keys kept, test and prices reset), never under parcels in flight; Yalidine accounts only', async () => {
    const owner = await asOwner(app);
    const catalogue = (await owner.get('/delivery/couriers/providers').expect(200)).body.data.find((p: any) => p.provider === 'yalidine');
    expect(catalogue.platforms.map((p: any) => [p.key, p.name, p.fields.map((f: any) => f.key), p.portalUrl, p.labelSource])).toEqual([
      ['yalidine', 'Yalidine', ['apiId', 'apiToken'], 'https://yalidine.app', 'courier'],
      ['guepex', 'Guepex', ['apiId', 'apiToken'], 'https://guepex.app', 'courier'],
    ]);
    expect((await owner.post('/delivery/couriers', { provider: 'yalidine', platform: 'speedmail', credentials: CREDS.yalidine }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    const guepex = (await owner.post('/delivery/couriers', { provider: 'yalidine', platform: 'guepex', credentials: CREDS.yalidine }).expect(201)).body.data;
    expect(guepex).toMatchObject({ provider: 'yalidine', platform: 'guepex', baseUrl: 'https://api.guepex.app', displayName: 'Guepex', credentialHints: { apiToken: '••••5566' }, capabilities: { label: true, cancel: true, stopdesk: true, rates: true } });
    expect((await owner.post(`/delivery/couriers/${guepex.id}/test`).expect(200)).body.data).toMatchObject({ ok: true, account: { lastTest: { ok: true } } });
    const yal = await addCourier(owner, 'yalidine');
    expect(yal).toMatchObject({ platform: 'yalidine', baseUrl: '', displayName: 'Yalidine' });
    expect((await owner.post('/delivery/couriers', { provider: 'yalidine', platform: 'guepex', credentials: CREDS.yalidine }).expect(409)).body.error.code).toBe('CONFLICT');
    // the other host is taken by an account of this shop
    expect((await owner.patch(`/delivery/couriers/${yal.id}`, { platform: 'guepex' }).expect(409)).body.error.code).toBe('CONFLICT');
    await owner.delete(`/delivery/couriers/${yal.id}`).expect(200);

    // keys saved on the wrong host: moved without typing them again; default name follows, prices of the other host dropped
    await db.courierRateCache.create({ data: { courierAccountId: guepex.id, wilayaId: 31, homePrice: 900, stopdeskPrice: 850 } });
    const moved = (await owner.patch(`/delivery/couriers/${guepex.id}`, { platform: 'yalidine' }).expect(200)).body.data;
    expect(moved).toMatchObject({ platform: 'yalidine', baseUrl: '', displayName: 'Yalidine', credentialHints: { apiToken: '••••5566' }, lastTest: null });
    expect(await db.courierRateCache.count({ where: { courierAccountId: guepex.id } })).toBe(0);
    expect(await db.auditLog.findFirst({ where: { workspaceId: owner.workspaceId, action: 'courier.update', entityId: guepex.id }, orderBy: { at: 'desc' }, select: { before: true, after: true } })).toMatchObject({ before: { platform: 'guepex' }, after: { platform: 'yalidine' } });
    // a name the merchant typed stays
    await owner.patch(`/delivery/couriers/${guepex.id}`, { displayName: 'Livraisons Guepex' }).expect(200);
    expect((await owner.patch(`/delivery/couriers/${guepex.id}`, { platform: 'guepex' }).expect(200)).body.data).toMatchObject({ platform: 'guepex', displayName: 'Livraisons Guepex' });

    // parcels in flight are tracked on the host that created them
    await seedFees(app, owner.workspaceId);
    const { order } = await confirmedOrder(owner);
    await send(owner, order, { courierAccountId: guepex.id }).expect(202);
    expect((await owner.patch(`/delivery/couriers/${guepex.id}`, { platform: 'yalidine' }).expect(409)).body.error).toMatchObject({ code: 'COURIER_HAS_ACTIVE_SHIPMENTS', params: { count: 1 } });
    expect((await owner.patch(`/delivery/couriers/${guepex.id}`, { platform: 'guepex', displayName: 'Guepex' }).expect(200)).body.data).toMatchObject({ platform: 'guepex', displayName: 'Guepex' });
    // ZR Express / EcoTrack have no such choice
    const zr = await addCourier(owner, 'zrexpress');
    expect((await owner.patch(`/delivery/couriers/${zr.id}`, { platform: 'guepex' }).expect(422)).body.error).toMatchObject({ code: 'VALIDATION_ERROR', fields: { platform: 'validation.invalid' } });
  });

  // 22/12 owner: « NOEST est sous EcoTrack » — NOEST Express runs on EcoTrack's platform with its own API (token + GUID)
  it('EcoTrack › NOEST: token + GUID ⇒ platform `noest` on app.noest-dz.com, named « NOEST », its capabilities, next to an EcoTrack instance; keys stay on their platform; NOEST stations only for a shop using NOEST', async () => {
    const owner = await asOwner(app);
    const catalogue = (await owner.get('/delivery/couriers/providers').expect(200)).body.data.find((p: any) => p.provider === 'ecotrack');
    expect(catalogue.platforms.map((p: any) => [p.key, p.fields.map((f: any) => f.key)])).toEqual([['ecotrack', ['baseUrl', 'token']], ['noest', ['token', 'userGuid']]]);
    expect(catalogue.platforms[1]).toMatchObject({ name: 'NOEST', portalUrl: 'https://app.noest-dz.com', labelSource: 'courier' });
    const missing = await owner.post('/delivery/couriers', { provider: 'ecotrack', credentials: { token: 'noest-token-123456', userGuid: '' } }).expect(422);
    expect(missing.body.error).toMatchObject({ code: 'VALIDATION_ERROR', fields: { 'credentials.userGuid': 'validation.required' } });

    const noest = (await owner.post('/delivery/couriers', { provider: 'ecotrack', credentials: { token: 'noest-token-123456', userGuid: 'GUID-7788-AABB' } }).expect(201)).body.data;
    expect(noest).toMatchObject({ provider: 'ecotrack', platform: 'noest', baseUrl: 'https://app.noest-dz.com', displayName: 'NOEST', credentialHints: { token: '••••3456', userGuid: '••••AABB' }, capabilities: { label: true, cancel: true, stopdesk: true, rates: true, retry: false } });
    expect(JSON.stringify(noest)).not.toContain('GUID-7788-AABB');
    expect((await owner.post(`/delivery/couriers/${noest.id}/test`).expect(200)).body.data).toMatchObject({ ok: true, account: { lastTest: { ok: true } } });
    const eco = await addCourier(owner, 'ecotrack');
    expect(eco).toMatchObject({ provider: 'ecotrack', platform: 'ecotrack', displayName: 'EcoTrack', capabilities: { retry: true } });
    // new keys: NOEST's two fields only (an instance URL + token is another platform)
    expect((await owner.patch(`/delivery/couriers/${noest.id}`, { credentials: CREDS.ecotrack }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    expect((await owner.patch(`/delivery/couriers/${noest.id}`, { credentials: { token: 'noest-token-999999', userGuid: 'GUID-NEW-0001' } }).expect(200)).body.data).toMatchObject({ platform: 'noest', baseUrl: 'https://app.noest-dz.com', credentialHints: { token: '••••9999', userGuid: '••••0001' } });

    // stop-desks: NOEST's stations (« 16A ») and an instance's desks (postal codes) are not mixed
    const commune = await db.commune.findFirst({ where: { wilayaId: 16 }, orderBy: { id: 'asc' } });
    await db.courierStopdesk.upsert({ where: { provider_externalId: { provider: 'ecotrack', externalId: '16Z' } }, create: { provider: 'ecotrack', externalId: '16Z', name: 'NOEST Test', communeId: commune!.id }, update: {} });
    await db.courierStopdesk.upsert({ where: { provider_externalId: { provider: 'ecotrack', externalId: '16999' } }, create: { provider: 'ecotrack', externalId: '16999', name: 'Bureau Test', communeId: commune!.id }, update: {} });
    const ids = async () => ((await owner.get('/delivery/stopdesks?provider=ecotrack&wilayaId=16').expect(200)).body.data as any[]).map((d) => d.externalId).filter((x) => x === '16Z' || x === '16999').sort();
    expect(await ids()).toEqual(['16999', '16Z']);
    await owner.patch(`/delivery/couriers/${eco.id}`, { isActive: false }).expect(200);
    expect(await ids()).toEqual(['16Z']);
    await owner.patch(`/delivery/couriers/${eco.id}`, { isActive: true }).expect(200);
    await owner.patch(`/delivery/couriers/${noest.id}`, { isActive: false }).expect(200);
    expect(await ids()).toEqual(['16999']);
  });

  // 03/12 CMD-1044 « Courier: "HTTP 401" »: the account had stayed on Yalidine while its keys came from guepex.app
  it('the test finds the host of the keys: Guepex keys saved as Yalidine are moved to Guepex (name follows); never onto a host the shop already uses, never under parcels in flight', async () => {
    const owner = await asOwner(app);
    const keys = { apiId: 'gpx-id-778899', apiToken: 'guepex-token-001122' };
    const a = (await owner.post('/delivery/couriers', { provider: 'yalidine', credentials: keys }).expect(201)).body.data;
    expect(a).toMatchObject({ platform: 'yalidine', displayName: 'Yalidine' });
    expect((await owner.post(`/delivery/couriers/${a.id}/test`).expect(200)).body.data).toMatchObject({
      ok: true,
      error: null,
      hostSwitched: 'guepex',
      wilayasServed: 58,
      account: { platform: 'guepex', baseUrl: 'https://api.guepex.app', displayName: 'Guepex', credentialHints: { apiToken: '••••1122' }, lastTest: { ok: true } },
    });
    expect(await db.auditLog.findFirst({ where: { workspaceId: owner.workspaceId, action: 'courier.test', entityId: a.id }, orderBy: { at: 'desc' }, select: { after: true } })).toMatchObject({ after: { ok: true, platform: 'guepex' } });
    // already on the right host: nothing moves
    expect((await owner.post(`/delivery/couriers/${a.id}/test`).expect(200)).body.data).toMatchObject({ ok: true, hostSwitched: null, account: { platform: 'guepex' } });

    // the shop already has its Guepex account: refused, stays on Yalidine
    const b = (await owner.post('/delivery/couriers', { provider: 'yalidine', credentials: keys }).expect(201)).body.data;
    expect((await owner.post(`/delivery/couriers/${b.id}/test`).expect(200)).body.data).toMatchObject({ ok: false, error: 'COURIER_CREDENTIALS_INVALID', message: null, hostSwitched: null, account: { platform: 'yalidine', lastTest: { ok: false } } });
    await owner.delete(`/delivery/couriers/${b.id}`).expect(200);

    // the edit dialog sends the name it shows: an unchanged default name still follows the host
    expect((await owner.patch(`/delivery/couriers/${a.id}`, { platform: 'yalidine', displayName: 'Guepex' }).expect(200)).body.data).toMatchObject({ platform: 'yalidine', displayName: 'Yalidine' });
    // parcels in flight on Yalidine: refused, not moved
    await seedFees(app, owner.workspaceId);
    const { order } = await confirmedOrder(owner);
    await send(owner, order, { courierAccountId: a.id }).expect(202);
    expect((await owner.post(`/delivery/couriers/${a.id}/test`).expect(200)).body.data).toMatchObject({ ok: false, error: 'COURIER_CREDENTIALS_INVALID', hostSwitched: null, account: { platform: 'yalidine' } });
  });

  it('test connection: ok + latency / rejected (COURIER_CREDENTIALS_INVALID) / unreachable (COURIER_UNAVAILABLE), stored on the account', async () => {
    const owner = await asOwner(app);
    const zr = await addCourier(owner, 'zrexpress');
    const ok = await owner.post(`/delivery/couriers/${zr.id}/test`).expect(200);
    expect(ok.body.data).toMatchObject({ ok: true, latencyMs: 42, error: null, account: { lastTest: { ok: true, latencyMs: 42, error: null } } });
    await owner.patch(`/delivery/couriers/${zr.id}`, { credentials: { token: 'invalid-token', key: 'k-123456' } }).expect(200);
    const rejected = await owner.post(`/delivery/couriers/${zr.id}/test`).expect(200);
    // the courier's own sentence is kept; a bare « HTTP 503 » is not shown on the shop screen (UX-059)
    expect(rejected.body.data).toMatchObject({ ok: false, error: 'COURIER_CREDENTIALS_INVALID', message: 'Accès refusé' });
    await owner.patch(`/delivery/couriers/${zr.id}`, { credentials: { token: 'down-token', key: 'k-123456' } }).expect(200);
    expect((await owner.post(`/delivery/couriers/${zr.id}/test`).expect(200)).body.data).toMatchObject({ ok: false, error: 'COURIER_UNAVAILABLE', message: null });
    // credentials of another provider shape are refused
    expect((await owner.patch(`/delivery/couriers/${zr.id}`, { credentials: { apiId: 'a', apiToken: 'b' } }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    expect(await db.auditLog.count({ where: { workspaceId: owner.workspaceId, action: 'courier.test' } })).toBe(3);
  });

  it('default + active toggle; delete blocked while parcels are in flight (COURIER_HAS_ACTIVE_SHIPMENTS {count}) then allowed', async () => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    const zr = await addCourier(owner, 'zrexpress');
    const eco = await addCourier(owner, 'ecotrack');
    await owner.patch(`/delivery/couriers/${eco.id}`, { isDefault: true }).expect(200);
    let list = (await owner.get('/delivery/couriers').expect(200)).body.data;
    expect(list.find((a: any) => a.id === eco.id).isDefault).toBe(true);
    expect(list.find((a: any) => a.id === zr.id).isDefault).toBe(false);
    // deactivating the default hands the default to the other active account
    await owner.patch(`/delivery/couriers/${eco.id}`, { isActive: false }).expect(200);
    list = (await owner.get('/delivery/couriers').expect(200)).body.data;
    expect(list.find((a: any) => a.id === zr.id).isDefault).toBe(true);
    expect((await owner.patch(`/delivery/couriers/${eco.id}`, { isDefault: true }).expect(422)).body.error.code).toBe('DELIVERY_NO_COURIER');

    const { order } = await confirmedOrder(owner);
    await send(owner, order, { courierAccountId: zr.id }).expect(202);
    await drain(app, owner.workspaceId);
    const blocked = await owner.delete(`/delivery/couriers/${zr.id}`).expect(409);
    expect(blocked.body.error).toMatchObject({ code: 'COURIER_HAS_ACTIVE_SHIPMENTS', params: { count: 1 } });
    expect((await owner.get(`/delivery/couriers/${zr.id}`).expect(200)).body.data.actions.find((a: any) => a.key === 'delete')).toMatchObject({ enabled: false, reasonCode: 'COURIER_HAS_ACTIVE_SHIPMENTS' });
    await owner.delete(`/delivery/couriers/${eco.id}`).expect(200);
    expect(await db.courierAccount.count({ where: { id: eco.id } })).toBe(0);
    expect(await db.auditLog.count({ where: { workspaceId: owner.workspaceId, action: { in: ['courier.create', 'courier.update', 'courier.delete'] } } })).toBeGreaterThanOrEqual(5);
  });

  it('roles: operator reads (send dialog) but cannot manage; cross-workspace 404', async () => {
    const owner = await asOwner(app);
    const zr = await addCourier(owner, 'zrexpress');
    const op = await asOperator(app, owner.workspaceId);
    // full-test ROLES-06: the operator reads names / capabilities only — no courier settings
    const opRows = (await op.get('/delivery/couriers').expect(200)).body.data;
    expect(opRows[0]).toMatchObject({ credentialHints: {}, sender: { name: null, phone: null, address: null, wilayaId: null }, lastTest: null, webhookUrl: null });
    await op.get('/delivery/couriers/providers').expect(200);
    await op.patch(`/delivery/couriers/${zr.id}`, { displayName: 'ZR' }).expect(403);
    await op.post(`/delivery/couriers/${zr.id}/test`).expect(403);
    await op.delete(`/delivery/couriers/${zr.id}`).expect(403);
    const admin = await asAdmin(app, owner.workspaceId);
    await admin.patch(`/delivery/couriers/${zr.id}`, { displayName: 'ZR Alger' }).expect(200);
    const other = await asOwner(app);
    await other.get(`/delivery/couriers/${zr.id}`).expect(404);
    await other.patch(`/delivery/couriers/${zr.id}`, { displayName: 'Autre nom' }).expect(404);
    await other.post(`/delivery/couriers/${zr.id}/test`).expect(404);
    await other.delete(`/delivery/couriers/${zr.id}`).expect(404);
    expect((await other.get('/delivery/couriers').expect(200)).body.data).toEqual([]);
  });
});

describe('courier rates (DLV-07)', () => {
  // UX-101 (courier audit 25/11): ZR refused its price list and « Copier depuis un transporteur » waited for ever
  it('UX-101 the courier refuses its price list ⇒ the screens stop waiting: failed, not refreshing', async () => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    const zr = await addCourier(owner, 'zrexpress');
    fakeCourier(app).failNext('rates', 'auth');
    expect((await owner.get(`/delivery/rates?courierAccountId=${zr.id}`).expect(200)).body.data).toMatchObject({ refreshing: true, rates: [] });
    await drain(app, owner.workspaceId);
    const after = (await owner.get(`/delivery/rates?courierAccountId=${zr.id}`).expect(200)).body.data;
    expect(after).toMatchObject({ refreshing: false, failed: true, rates: [] });
    const dry = (await owner.post('/delivery/fees/copy-from-courier', { courierAccountId: zr.id, dryRun: true }).expect(200)).body.data;
    expect(dry).toMatchObject({ refreshing: false, failed: true, written: 0 });
  });

  it('rates come from the worker (cache 1 h): refreshing first, then 69 rows (59–69 at the parent rate); copy into the grid with a dry-run diff', async () => {
    const owner = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    const zr = await addCourier(owner, 'zrexpress');
    const first = await owner.get(`/delivery/rates?courierAccountId=${zr.id}`).expect(200);
    expect(first.body.data).toMatchObject({ supported: true, refreshing: true, rates: [] });
    expect(fakeCourier(app).callsOf('rates')).toHaveLength(0); // no courier call from the HTTP handler
    await drain(app, owner.workspaceId);
    const rates = (await owner.get(`/delivery/rates?courierAccountId=${zr.id}`).expect(200)).body.data;
    expect(rates).toMatchObject({ refreshing: false, stale: false });
    expect(rates.rates).toHaveLength(69);
    // the courier prices 58 codes: 65 Aïn Oussera and 66 Messaad take the rate of 17 Djelfa
    const rateOf = (w: number) => rates.rates.find((r: any) => r.wilayaId === w);
    expect(rateOf(65)).toMatchObject({ homePrice: rateOf(17).homePrice, stopdeskPrice: rateOf(17).stopdeskPrice });
    expect(rateOf(66)).toMatchObject({ homePrice: rateOf(17).homePrice });
    expect(rates.rates.find((r: any) => r.wilayaId === 16)).toMatchObject({ homePrice: 700, stopdeskPrice: 550, price: 700 });
    const one = (await owner.get(`/delivery/rates?courierAccountId=${zr.id}&wilayaId=16&stopdesk=true`).expect(200)).body.data;
    expect(one.rates).toEqual([expect.objectContaining({ wilayaId: 16, price: 550 })]);

    const dry = (await owner.post('/delivery/fees/copy-from-courier', { courierAccountId: zr.id, wilayaIds: [16, 31], dryRun: true }).expect(200)).body.data;
    expect(dry).toMatchObject({ dryRun: true, written: 0, missing: [] });
    expect(dry.rows.find((r: any) => r.wilayaId === 16)).toMatchObject({ after: { homePrice: 700, stopdeskPrice: 550 }, changed: true });
    const done = (await owner.post('/delivery/fees/copy-from-courier', { courierAccountId: zr.id, wilayaIds: [16, 31] }).expect(200)).body.data;
    expect(done.written).toBe(2);
    const grid = (await owner.get('/delivery/fees').expect(200)).body.data;
    expect(grid.find((r: any) => r.wilayaId === 16)).toMatchObject({ homePrice: 700, stopdeskPrice: 550, source: 'custom', courierCost: 700 });
    // EcoTrack reads its fees too since 26/10 (get/fees): asked to the worker like ZR
    const eco = await addCourier(owner, 'ecotrack');
    expect((await owner.get(`/delivery/rates?courierAccountId=${eco.id}`).expect(200)).body.data).toMatchObject({ supported: true, refreshing: true, rates: [] });
    // operators read rates but cannot copy them
    const op = await asOperator(app, owner.workspaceId);
    await op.get(`/delivery/rates?courierAccountId=${zr.id}`).expect(200);
    await op.post('/delivery/fees/copy-from-courier', { courierAccountId: zr.id }).expect(403);
    const other = await asOwner(app);
    await other.get(`/delivery/rates?courierAccountId=${zr.id}`).expect(404);
  });
});
