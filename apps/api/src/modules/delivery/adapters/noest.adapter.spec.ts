// EcoTrack › NOEST live driver (05-integrations §2.3b): scripted answers through a fake transport — no network. Each test
// checks the request the driver builds (method, path, Bearer token, `user_guid` in the body) and how NOEST's answer is read.
// Answers written from the reference clients of « NOEST Public API v2.3 » (dz-delivery, relaidz) and the live error bodies.
import { PDFDocument } from 'pdf-lib';
import { NOEST_BASE_URL } from '@djaber/shared';
import type { ConfigService } from '../../../core/config/config.service';
import { capabilitiesOf, ecotrackPlatformOf, NOEST_CAPABILITIES, platformOf, PROVIDER_CAPABILITIES, type CreateShipmentInput } from './courier-adapter';
import { CourierAdapters, createCourierAdapters } from './courier-registry';
import { EcotrackAdapter } from './ecotrack.adapter';
import type { CourierTransport } from './http';
import { NOEST_BASE, NoestAdapter } from './noest.adapter';
import { mapCourierStatus } from './status-maps';

const creds = { token: 'noest-token-123456', userGuid: 'GUID-7788-AABB' };
type Answer = { status?: number; json?: unknown; pdf?: boolean };

let pdfBytes: Buffer;
beforeAll(async () => {
  const doc = await PDFDocument.create();
  doc.addPage([297, 420]);
  pdfBytes = Buffer.from(await doc.save());
});

/** Scripted answers by `METHOD path` (path under `/api/public/`, query ignored); every request recorded. */
const script = (answers: Record<string, Answer[]>) => {
  const seen: { method: string; path: string; query: Record<string, string>; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const transport: CourierTransport = async (req) => {
    const u = new URL(req.url);
    expect(u.origin).toBe('https://app.noest-dz.com');
    const path = u.pathname.replace('/api/public/', '');
    seen.push({ method: req.method, path, query: Object.fromEntries(u.searchParams), headers: req.headers, body: (req.body ?? {}) as Record<string, unknown> });
    const a = answers[`${req.method} ${path}`]?.shift();
    if (!a) throw new Error(`unexpected ${req.method} ${req.url}`);
    const bytes = a.pdf ? pdfBytes : Buffer.from(JSON.stringify(a.json ?? null));
    return { status: a.status ?? 200, json: a.pdf ? null : (a.json ?? null), bytes, contentType: a.pdf ? 'application/pdf' : 'application/json' };
  };
  return { transport, seen };
};

const input = (over: Partial<CreateShipmentInput> = {}): CreateShipmentInput => ({
  shipmentId: 'shp-1',
  orderNumber: 'CMD-1042',
  recipient: { name: 'Amine Benali', phone: '+213 555 12 34 56', phone2: null },
  wilayaId: 16,
  wilayaName: 'Alger',
  communeName: 'BAB-EZZOUAR',
  communeCode: null,
  address: 'Cité 200 logements, Bt 4',
  isStopdesk: false,
  stopdeskId: null,
  codAmount: 4900,
  weightGrams: null,
  productSummary: 'Robe kabyle ×1',
  note: null,
  declaredValue: 4500,
  sender: { name: 'Boutique', phone: '0555000000', wilayaId: 16, wilayaName: 'Alger', address: 'Alger centre' },
  ...over,
});
const communes = [
  { id: 1, nom: 'Bab Ezzouar', wilaya_id: 16, code_postal: '16027', is_active: 1 },
  { id: 2, nom: 'Hydra', wilaya_id: 16, code_postal: '16012', is_active: 1 },
  { id: 3, nom: 'Ain Benian', wilaya_id: 16, code_postal: '16030', is_active: 0 },
];
const desks = {
  '16A': { code: '16A', name: 'NOEST Bab Ezzouar', address: 'Cité 5 juillet', commune: 'Bab Ezzouar', phones: { '0': '0550000000' } },
  '16B': { code: '16B', name: 'NOEST Hydra', address: 'Rue des frères', commune: 'Hydra' },
  '31A': { code: '31A', name: 'NOEST Oran', address: 'Bd Millénium', commune: 'Oran' },
};

describe('EcoTrack › NOEST (05-integrations §2.3b)', () => {
  it('testCredentials: Bearer token on a GET, the GUID checked by a POST; 401 token / 404 « Partenaire introuvable » ⇒ COURIER_CREDENTIALS_INVALID', async () => {
    const r = script({
      'GET get/wilayas': [{ json: [{ code: 1, nom: 'Adrar', is_active: 1 }, { code: 16, nom: 'Alger', is_active: 1 }, { code: 33, nom: 'Illizi', is_active: 0 }] }, { status: 401, json: { error: 'Unauthenticated.' } }, { json: [{ code: 16, is_active: 1 }] }],
      'POST get/trackings/info': [{ status: 404, json: { message: 'Trackings non trouvés' } }, { status: 404, json: { success: false, message: 'Partenaire introuvable' } }],
    });
    const noest = new NoestAdapter(r.transport);
    expect(await noest.testCredentials(creds)).toMatchObject({ ok: true, wilayasServed: 2 });
    expect(r.seen[0]!.headers.Authorization).toBe('Bearer noest-token-123456');
    expect(r.seen[1]!.body).toEqual({ api_token: 'noest-token-123456', user_guid: 'GUID-7788-AABB', trackings: ['DJABER-TEST-0'] });
    expect(await noest.testCredentials(creds)).toMatchObject({ ok: false, code: 'COURIER_CREDENTIALS_INVALID' });
    expect(await noest.testCredentials(creds)).toMatchObject({ ok: false, code: 'COURIER_CREDENTIALS_INVALID', message: 'NOEST : GUID du partenaire introuvable' });
    // a token pasted with its « Bearer » prefix is cleaned; a missing GUID never calls NOEST
    expect(await noest.testCredentials({ token: 'x', userGuid: '  ' })).toMatchObject({ ok: false, code: 'COURIER_CREDENTIALS_INVALID' });
    expect(r.seen).toHaveLength(5);
  });

  it('createShipment: JSON body with the GUID, NOEST spelling of the commune, local phones, reference ≥ 5 chars, weight in kg; then valid/order', async () => {
    const r = script({ 'GET get/communes/16': [{ json: communes }], 'POST create/order': [{ json: { success: true, tracking: 'NOE-16-000123', reference: 'CMD-1042', regional_hub_name: 'Hub Alger' } }, { json: { success: true, tracking: 'NOE-16-000124' } }], 'POST valid/order': [{ json: { success: true } }, { status: 422, json: { success: false, errors: { already_validated: 'Commande déjà validée' } } }] });
    const noest = new NoestAdapter(r.transport);
    const res = await noest.createShipment({ ...creds, token: 'Bearer noest-token-123456' }, input({ recipient: { name: 'Amine Benali', phone: '+213 555 12 34 56', phone2: '0661223344' }, weightGrams: 1200 }));
    expect(res).toEqual({ trackingNumber: 'NOE-16-000123', externalId: 'NOE-16-000123', labelUrl: null, rawStatus: 'customer_validation', raw: { tracking: 'NOE-16-000123', reference: 'CMD-1042', regionalHub: 'Hub Alger', validated: true } });
    const create = r.seen.find((x) => x.path === 'create/order')!;
    expect(create.headers.Authorization).toBe('Bearer noest-token-123456');
    expect(create.body).toEqual({ api_token: 'noest-token-123456', user_guid: 'GUID-7788-AABB', reference: 'CMD-1042', client: 'Amine Benali', phone: '0555123456', phone_2: '0661223344', adresse: 'Cité 200 logements, Bt 4', wilaya_id: 16, commune: 'Bab Ezzouar', montant: 4900, produit: 'Robe kabyle ×1', remarque: '', type_id: 1, stop_desk: 0, poids: 2 });
    expect(r.seen.find((x) => x.path === 'valid/order')!.body).toMatchObject({ tracking: 'NOE-16-000123', user_guid: 'GUID-7788-AABB' });
    // a short order number gets a prefix; a refused validation keeps the parcel (draft, to validate on NOEST)
    expect(await noest.createShipment(creds, input({ orderNumber: '42' }))).toMatchObject({ trackingNumber: 'NOE-16-000124', rawStatus: 'upload', raw: { validated: false } });
    expect(r.seen.filter((x) => x.path === 'create/order')[1]!.body.reference).toBe('DJB-42');
    expect(r.seen.filter((x) => x.path === 'get/communes/16')).toHaveLength(1); // communes kept for the next parcel
  });

  it('stop-desk: the picked station code, else the desk of the commune, else the only desk of the wilaya; none ⇒ validation on « stopdesk »', async () => {
    const r = script({
      'GET get/communes/16': [{ json: communes }],
      'GET get/communes/31': [{ json: [{ nom: 'Oran', is_active: 1 }] }],
      'GET get/communes/1': [{ json: [{ nom: 'Adrar', is_active: 1 }] }],
      'GET desks': [{ json: desks }],
      'POST create/order': [{ json: { success: true, tracking: 'NOE-A' } }, { json: { success: true, tracking: 'NOE-B' } }, { json: { success: true, tracking: 'NOE-C' } }],
      'POST valid/order': [{ json: { success: true } }, { json: { success: true } }, { json: { success: true } }],
    });
    const noest = new NoestAdapter(r.transport);
    await noest.createShipment(creds, input({ isStopdesk: true, stopdeskId: '16B' }));
    await noest.createShipment(creds, input({ isStopdesk: true, stopdeskId: null }));
    await noest.createShipment(creds, input({ isStopdesk: true, wilayaId: 31, communeName: 'Oran', stopdeskId: 'old-zr-id' }));
    const bodies = r.seen.filter((x) => x.path === 'create/order').map((x) => [x.body.stop_desk, x.body.station_code]);
    expect(bodies).toEqual([[1, '16B'], [1, '16A'], [1, '31A']]);
    await expect(noest.createShipment(creds, input({ isStopdesk: true, wilayaId: 1, communeName: 'Adrar' }))).rejects.toMatchObject({ kind: 'validation', field: 'stopdesk', message: 'Pas de bureau NOEST dans cette wilaya' });
    expect(r.seen.filter((x) => x.path === 'desks')).toHaveLength(1); // one call for all the desks, kept 10 min
  });

  it('refusals: 422 business code and field errors, 200 success:false ⇒ validation with the dialog field; suspended ⇒ auth; 5xx ⇒ unavailable', async () => {
    const r = script({
      'GET get/communes/16': [{ json: communes }],
      'POST create/order': [
        { status: 422, json: { success: false, errors: { inactive_commune: 'La commune est inactive' } } },
        { status: 422, json: { message: 'The given data was invalid.', errors: { phone: ['Le numéro de téléphone est invalide.'] } } },
        { json: { success: false, message: 'Montant maximum dépassé' } },
        { status: 422, json: { success: false, errors: { duplicate_order: 'Référence déjà utilisée' } } },
        { status: 422, json: { success: false, errors: { account_suspended: 'Votre compte est suspendu' } } },
        { status: 503, json: null },
      ],
    });
    const noest = new NoestAdapter(r.transport);
    await expect(noest.createShipment(creds, input())).rejects.toMatchObject({ kind: 'validation', field: 'commune', message: 'La commune est inactive' });
    await expect(noest.createShipment(creds, input())).rejects.toMatchObject({ kind: 'validation', field: 'phone', message: 'Le numéro de téléphone est invalide.' });
    await expect(noest.createShipment(creds, input())).rejects.toMatchObject({ kind: 'validation', message: 'Montant maximum dépassé' });
    await expect(noest.createShipment(creds, input())).rejects.toMatchObject({ kind: 'validation', field: 'other', message: 'Référence déjà utilisée' });
    await expect(noest.createShipment(creds, input())).rejects.toMatchObject({ kind: 'auth', message: 'Votre compte est suspendu' });
    await expect(noest.createShipment(creds, input())).rejects.toMatchObject({ kind: 'unavailable' });
  });

  it('trackMany: keyed by tracking, newest event_key mapped through the EcoTrack table, remark events skipped; 404 « Trackings non trouvés » ⇒ none', async () => {
    const r = script({
      'POST get/trackings/info': [
        {
          json: {
            'NOE-1': { OrderInfo: { tracking: 'NOE-1' }, activity: [{ event_key: 'upload', event: 'Uploadé sur le système', date: '2026-12-20 09:00:00' }, { event_key: 'validation_collect_colis', event: 'Colis ramassé', date: '2026-12-20 15:00:00' }, { event_key: 'extra_fee', event: 'Frais supplémentaires', date: '2026-12-21 08:00:00' }], deliveryAttempts: [] },
            'NOE-2': { activity: [{ event_key: 'en_livraison', event: 'En livraison', date: '2026-12-21 08:00:00' }, { event_key: 'tentative_echouee', event: 'Tentative échouée', causes: 'Client injoignable', date: '2026-12-21 11:30:00' }] },
            'NOE-3': { activity: [{ event_key: 'livre', event: 'Livré', date: '2026-12-21 12:00:00' }] },
          },
        },
        { status: 404, json: { message: 'Trackings non trouvés' } },
      ],
    });
    const noest = new NoestAdapter(r.transport);
    const res = await noest.trackMany(creds, ['NOE-1', 'NOE-2', 'NOE-3', 'NOE-404']);
    expect(r.seen[0]!.body).toEqual({ api_token: 'noest-token-123456', user_guid: 'GUID-7788-AABB', trackings: ['NOE-1', 'NOE-2', 'NOE-3', 'NOE-404'] });
    expect(res.map((t) => [t.trackingNumber, t.rawStatus, t.mapped])).toEqual([['NOE-1', 'validation_collect_colis', 'picked_up'], ['NOE-2', 'tentative_echouee', 'failed'], ['NOE-3', 'livre', 'delivered']]);
    expect(res[1]).toMatchObject({ description: 'Tentative échouée — Client injoignable', at: '2026-12-21T10:30:00.000Z' });
    await expect(noest.track(creds, 'NOE-9')).rejects.toMatchObject({ kind: 'not_found' });
    expect(await noest.trackMany(creds, [])).toEqual([]);
  });

  it('desks (station codes by wilaya), fees (home / stop-desk by wilaya), label (PDF or https url), cancel (draft only)', async () => {
    const r = script({
      'GET desks': [{ json: desks }],
      'GET fees': [{ json: { tarifs: { delivery: { '16': { wilaya_id: 16, tarif: '400', tarif_stopdesk: '300' }, '31': { tarif: 700, tarif_stopdesk: 0 } } } } }, { json: { tarifs: { delivery: [{ wilaya_id: 31, tarif: 700, tarif_stopdesk: 500 }] } } }],
      'GET get/order/label': [{ pdf: true }, { json: { url: 'https://app.noest-dz.com/labels/NOE-1.pdf' } }, { status: 404, json: { message: 'Not found' } }],
      'POST delete/order': [{ json: { success: true } }, { status: 422, json: { success: false, errors: { already_validated: 'Commande déjà validée, suppression impossible' } } }],
    });
    const noest = new NoestAdapter(r.transport);
    expect(await noest.listStopdesks(creds, 16)).toEqual([
      { id: '16A', name: 'NOEST Bab Ezzouar', wilayaId: 16, communeName: 'Bab Ezzouar', address: 'Cité 5 juillet' },
      { id: '16B', name: 'NOEST Hydra', wilayaId: 16, communeName: 'Hydra', address: 'Rue des frères' },
    ]);
    expect((await noest.listStopdesks(creds, 31)).map((d) => d.id)).toEqual(['31A']);
    expect(await noest.getAllRates(creds)).toEqual([{ wilayaId: 16, home: 400, stopdesk: 300 }, { wilayaId: 31, home: 700, stopdesk: null }]);
    expect(await noest.getRates(creds, 16, 31)).toEqual({ home: 700, stopdesk: 500 });
    expect(await noest.getLabel(creds, 'NOE-1')).toEqual({ pdf: pdfBytes });
    expect(r.seen.find((x) => x.path === 'get/order/label')!.query).toEqual({ user_guid: 'GUID-7788-AABB', tracking: 'NOE-1' });
    expect(await noest.getLabel(creds, 'NOE-1')).toEqual({ url: 'https://app.noest-dz.com/labels/NOE-1.pdf' });
    await expect(noest.getLabel(creds, 'NOE-1')).rejects.toMatchObject({ kind: 'not_found' });
    expect(await noest.cancel(creds, 'NOE-1')).toEqual({ ok: true, rawStatus: 'annule' });
    expect(r.seen.find((x) => x.path === 'delete/order')!.body).toMatchObject({ tracking: 'NOE-1', user_guid: 'GUID-7788-AABB' });
    await expect(noest.cancel(creds, 'NOE-2')).rejects.toMatchObject({ kind: 'cancel_not_allowed', message: 'Commande déjà validée, suppression impossible' });
  });

  it('an EcoTrack account on NOEST: platform « noest », NOEST capabilities, the NOEST driver; any other EcoTrack account keeps the EcoTrack driver', async () => {
    expect([ecotrackPlatformOf('ecotrack', NOEST_BASE_URL), ecotrackPlatformOf('ecotrack', 'https://dhd.ecotrack.dz'), ecotrackPlatformOf('yalidine', NOEST_BASE_URL)]).toEqual(['noest', 'ecotrack', null]);
    expect(platformOf('ecotrack', NOEST_BASE_URL)).toBe('noest');
    expect(capabilitiesOf('ecotrack', NOEST_BASE_URL)).toBe(NOEST_CAPABILITIES);
    expect(capabilitiesOf('ecotrack', 'https://dhd.ecotrack.dz')).toBe(PROVIDER_CAPABILITIES.ecotrack);
    expect(NOEST_BASE).toBe('https://app.noest-dz.com/api/public');
    const registry = new CourierAdapters({ all: { NODE_ENV: 'production', COURIER_DRIVER: 'live', COURIER_ALLOW_LIVE: false } } as unknown as ConfigService);
    expect(registry.get('ecotrack', NOEST_BASE_URL)).toBeInstanceOf(NoestAdapter);
    expect(registry.get('ecotrack', 'https://dhd.ecotrack.dz')).toBeInstanceOf(EcotrackAdapter);
    // the simulated courier of dev / tests: NOEST capabilities, never a network call
    const fake = createCourierAdapters({ NODE_ENV: 'test', COURIER_DRIVER: 'fake', COURIER_ALLOW_LIVE: false });
    expect(fake.noest.capabilities).toBe(NOEST_CAPABILITIES);
    expect(await fake.noest.testCredentials(creds)).toMatchObject({ ok: true });
  });

  it('an EcoTrack instance never sends a NOEST station code (« 16A »): the desk of the commune (its postal code) goes instead', async () => {
    const sent: Record<string, string>[] = [];
    const transport: CourierTransport = async (req) => {
      const u = new URL(req.url);
      if (u.pathname.endsWith('/create/order')) sent.push(Object.fromEntries(u.searchParams));
      const json = u.pathname.endsWith('/get/communes') ? { '0': { nom: 'Bab Ezzouar', wilaya_id: 16, code_postal: '16027', has_stop_desk: 1 } } : u.pathname.endsWith('/create/order') ? { success: true, tracking: 'ECO-1' } : { success: true };
      return { status: 200, json, bytes: Buffer.from(JSON.stringify(json)), contentType: 'application/json' };
    };
    const eco = new EcotrackAdapter(transport);
    await eco.createShipment({ baseUrl: 'https://boutique.ecotrack.dz', token: 't' }, input({ isStopdesk: true, stopdeskId: '16A' }));
    expect(sent[0]).toMatchObject({ stop_desk: '1', code_postal: '16027' });
  });

  it('NOEST event keys share the EcoTrack status table without changing what an EcoTrack instance says', () => {
    const map = (raw: string) => mapCourierStatus('ecotrack', raw)?.mapped ?? null;
    expect(['upload', 'customer_validation', 'validation_collect_colis', 'vers_hub', 'fdr_activated', 'tentative_echouee', 'livre', 'verssement_admin_cust', 'return_asked_by_customer', 'ask_to_delete_by_admin'].map(map)).toEqual(['sent', 'sent', 'picked_up', 'in_transit', 'out_for_delivery', 'failed', 'delivered', 'delivered', 'returned', 'cancelled']);
    // annotations and the generic update stay unmapped (the event is stored, the status does not move)
    expect(map('mise_a_jour')).toBeNull();
    // EcoTrack's own statuses are unchanged
    expect(['livred', 'en_livraison', 'annule'].map(map)).toEqual(['delivered', 'out_for_delivery', 'cancelled']);
  });
});
