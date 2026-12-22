import { describe, expect, it } from 'vitest';
import { parseListState } from '@/lib/list-state';
import { foldGeo, geoFilter, isDuplicateCourier, publicSummaryKey, returnedParcelKey, sendNeedsCourier, timelineOrder } from './logic';
import { bulkRowState, courierErrorField, courierHint, courierName, otherHostHint, courierRefusalText, credentialErrors, daysLabel, daysSince, deliveryBlockState,isHttpsUrl, parcelSteps, parseWeight, shipmentStatusKey, shipmentTone, syncUntil, syncWait, waitLabel, withCourierSetup, withSyncWait } from './logic';
import { currentTab, DELIVERY_LIST, deliveryChips, panelFilterCount, shipmentsQuery, TAB_PRESETS } from './overview-spec';

const params = (q: string) => new URLSearchParams(q);

describe('UX-064 — LIVRAISON block of the order page', () => {
  const failedSend = { status: 'failed' as const, trackingNumber: null };
  it('confirmed order with a failed send: open failure, « Corriger et renvoyer » offered', () => {
    expect(deliveryBlockState('confirmed', { ...failedSend, failureHandled: null })).toEqual({ handled: null, openFailure: true, fixable: true, showSend: true });
  });
  it('order delivered by hand after the failed send (#CMD-1008): failure handled, no send / self-delivery buttons', () => {
    expect(deliveryBlockState('delivered', { ...failedSend, failureHandled: 'delivered' })).toEqual({ handled: 'delivered', openFailure: false, fixable: false, showSend: false });
  });
  it('cancelled / returned order: handled the same way', () => {
    expect(deliveryBlockState('cancelled', { ...failedSend, failureHandled: 'cancelled' }).handled).toBe('cancelled');
    expect(deliveryBlockState('returned', { ...failedSend, failureHandled: 'returned' }).showSend).toBe(false);
  });
  it('no parcel: the send buttons follow the order — shown while open, never on a delivered / cancelled / returned order', () => {
    expect(deliveryBlockState('confirmed', null).showSend).toBe(true);
    expect(deliveryBlockState('new', null).showSend).toBe(true);
    expect(deliveryBlockState('delivered', null).showSend).toBe(false);
    expect(deliveryBlockState('cancelled', null).showSend).toBe(false);
  });
  it('a courier failure (parcel created) is never « fixable » by a resend; a sent parcel hides the send buttons', () => {
    expect(deliveryBlockState('shipped', { status: 'failed', trackingNumber: 'ZR-1', failureHandled: null })).toEqual({ handled: null, openFailure: true, fixable: false, showSend: false });
    expect(deliveryBlockState('shipped', { status: 'sent', trackingNumber: 'ZR-1', failureHandled: null }).showSend).toBe(false);
  });
  it('journey J08-4: a self-delivered parcel without tracking that failed is a failed attempt, not a failed send', () => {
    expect(deliveryBlockState('shipped', { status: 'failed', trackingNumber: null, provider: 'manual', failureHandled: null })).toEqual({ handled: null, openFailure: true, fixable: false, showSend: false });
    expect(deliveryBlockState('confirmed', { status: 'failed', trackingNumber: null, provider: 'zrexpress', failureHandled: null }).fixable).toBe(true);
  });
});

describe('public parcel steps', () => {
  it('in transit: the first two are done, the third is current', () => {
    expect(parcelSteps('in_transit').map((s) => s.state)).toEqual(['done', 'done', 'current', 'upcoming', 'upcoming']);
  });
  it('pending: nothing done yet', () => {
    expect(parcelSteps('pending').every((s) => s.state === 'upcoming')).toBe(true);
  });
  it('delivered: every step done', () => {
    expect(parcelSteps('delivered').every((s) => s.state === 'done')).toBe(true);
  });
  it('failed / returned / cancelled end the bar with a failed step', () => {
    for (const st of ['failed', 'returned', 'cancelled'] as const) {
      const steps = parcelSteps(st);
      expect(steps.at(-1)).toEqual({ key: st, state: 'failed' });
      expect(steps).toHaveLength(5);
    }
  });
  it('journey J08-12 #9: a self-delivery has no « Ramassée » step', () => {
    expect(parcelSteps('sent', { selfDelivery: true }).map((s) => s.key)).toEqual(['sent', 'in_transit', 'out_for_delivery', 'delivered']);
    expect(parcelSteps('sent', { selfDelivery: true })[0]!.state).toBe('current');
    expect(parcelSteps('failed', { selfDelivery: true }).map((s) => s.key)).toEqual(['sent', 'in_transit', 'out_for_delivery', 'failed']);
    expect(parcelSteps('delivered', { selfDelivery: true }).every((s) => s.state === 'done')).toBe(true);
  });
  it('tones follow the status', () => {
    expect(shipmentTone('delivered')).toBe('success');
    expect(shipmentTone('failed')).toBe('danger');
    expect(shipmentTone('in_transit')).toBe('info');
    expect(shipmentTone(null)).toBeUndefined();
  });
});

describe('tracking sync (1 / 5 min)', () => {
  const now = Date.parse('2026-10-12T10:00:00Z');
  it('seconds left until the next manual sync', () => {
    expect(syncWait(null, now)).toBe(0);
    expect(syncWait('2026-10-12T10:04:00Z', now)).toBe(240);
    expect(syncWait('2026-10-12T09:00:00Z', now)).toBe(0);
  });
  it('wait label', () => {
    expect(waitLabel(240)).toBe('4 min');
    expect(waitLabel(61)).toBe('2 min');
    expect(waitLabel(45)).toBe('45 s');
  });
  it('days since the last event', () => {
    expect(daysSince('2026-10-05T09:00:00Z', now)).toBe(7);
    expect(daysSince(null, now)).toBeNull();
  });
});

// UX-056 leftovers (UX/UI test log 12/11): the list « Actions » offered « Actualiser le suivi » during the 5-minute wait
describe('« Actualiser » in every parcel menu follows the live wait', () => {
  const now = Date.parse('2026-10-12T10:00:00Z');
  const others = [{ key: 'label', enabled: true }, { key: 'cancel', enabled: false, reasonCode: 'COURIER_CANCEL_UNSUPPORTED' }];
  it('an enabled item is greyed with the seconds left while the wait lasts (a refresh done in this tab, a 429)', () => {
    expect(withSyncWait([{ key: 'sync', enabled: true, primary: true }, ...others], 54)).toEqual([{ key: 'sync', enabled: false, reasonCode: 'TRACKING_SYNC_RATE_LIMITED', reasonParams: { retryAfter: 54 } }, ...others]);
  });
  it('the countdown moves on; at 0 the item is offered again', () => {
    const limited = { key: 'sync', enabled: false, reasonCode: 'TRACKING_SYNC_RATE_LIMITED', reasonParams: { retryAfter: 240 } };
    expect(withSyncWait([limited], 12)[0]).toEqual({ ...limited, reasonParams: { retryAfter: 12 } });
    expect(withSyncWait([limited], 0)[0]).toEqual({ key: 'sync', enabled: true });
  });
  it('any other refusal of the server stays (permission, parcel not created)', () => {
    const forbidden = { key: 'sync', enabled: false, reasonCode: 'FORBIDDEN' };
    expect(withSyncWait([forbidden], 54)[0]).toBe(forbidden);
    expect(withSyncWait([forbidden], 0)[0]).toBe(forbidden);
  });
  it('end of the wait = the later of what the server said and what this tab learnt', () => {
    expect(syncUntil('2026-10-12T10:04:00Z', null)).toBe(Date.parse('2026-10-12T10:04:00Z'));
    expect(syncUntil(null, now + 60_000)).toBe(now + 60_000);
    expect(syncUntil('2026-10-12T10:04:00Z', now + 600_000)).toBe(now + 600_000);
    expect(syncUntil(null, null)).toBeNull();
    expect(syncUntil('nope', undefined)).toBeNull();
  });
});

describe('courier form', () => {
  const zr = [
    { name: 'token', secret: true },
    { name: 'key', secret: true },
  ];
  const eco = [
    { name: 'baseUrl', secret: false, url: true },
    { name: 'token', secret: true },
  ];
  it('every field is required on creation', () => {
    expect(credentialErrors(zr, {}, false)).toEqual({ token: 'validation.required', key: 'validation.required' });
    expect(credentialErrors(zr, { token: 'a', key: 'b' }, false)).toEqual({});
  });
  it('on edit, empty fields keep the stored credentials; a partial set is refused', () => {
    expect(credentialErrors(zr, {}, true)).toEqual({});
    expect(credentialErrors(zr, { token: 'new' }, true)).toEqual({ key: 'validation.required' });
  });
  it('EcoTrack instance must be an https URL', () => {
    expect(credentialErrors(eco, { baseUrl: 'http://x.ecotrack.dz', token: 't' }, false)).toEqual({ baseUrl: 'validation.url' });
    expect(credentialErrors(eco, { baseUrl: 'https://maystro.ecotrack.dz', token: 't' }, false)).toEqual({});
    expect(isHttpsUrl('nope')).toBe(false);
  });
});

describe('send dialog helpers', () => {
  it('maps courier / validation fields onto the dialog fields', () => {
    expect(courierErrorField('commune')).toBe('commune');
    expect(courierErrorField('communeId')).toBe('commune');
    expect(courierErrorField('stopdeskId')).toBe('stopdesk');
    expect(courierErrorField('weightKg')).toBe('weight');
    expect(courierErrorField('other')).toBeNull();
    expect(courierErrorField(undefined)).toBeNull();
  });
  it('weight accepts a comma or a dot', () => {
    expect(parseWeight('0,8')).toBe(0.8);
    expect(parseWeight('1.25')).toBe(1.25);
    expect(parseWeight('')).toBeUndefined();
    expect(Number.isNaN(parseWeight('abc') as number)).toBe(true);
  });
  it('average delay label', () => {
    expect(daysLabel(3.84, 'j', 'fr')).toBe('3,8 j');
    expect(daysLabel(4.9, 'd', 'en')).toBe('4.9 d');
    expect(daysLabel(null, 'j', 'fr')).toBeNull();
  });
  it('bulk send result rows', () => {
    expect(bulkRowState({ ok: true, data: { shipmentId: 's', status: 'sent', trackingNumber: 'ZR-1' } })).toBe('ok');
    expect(bulkRowState({ ok: true, data: { shipmentId: 's', status: 'pending', trackingNumber: null } })).toBe('queued');
    expect(bulkRowState({ ok: false, error: { code: 'DELIVERY_ORDER_ALREADY_SENT', message: '' } })).toBe('ignored');
    expect(bulkRowState({ ok: false, error: { code: 'COURIER_UNAVAILABLE', message: '' } })).toBe('queued');
    expect(bulkRowState({ ok: false, error: { code: 'COURIER_VALIDATION', message: '' } })).toBe('failed');
  });
});

describe('/delivery URL state', () => {
  it('no tab = Échecs; unknown tab = Échecs', () => {
    expect(currentTab(parseListState(DELIVERY_LIST, params('')))).toBe('failed');
    expect(currentTab(parseListState(DELIVERY_LIST, params('tab=to_send')))).toBe('to_send');
    expect(currentTab(parseListState(DELIVERY_LIST, params('tab=nope')))).toBe('failed');
  });
  it('row 107 (client list 29/11): no tab and no failure ⇒ « Toutes » (the parcel just created is listed); a chosen tab is kept', () => {
    const none = parseListState(DELIVERY_LIST, params(''));
    expect(currentTab(none, { failed: 0, all: 3 })).toBe('all');
    expect(currentTab(none, { failed: 2, all: 3 })).toBe('failed');
    expect(currentTab(none, { failed: 0, all: 0 })).toBe('failed');
    expect(currentTab(parseListState(DELIVERY_LIST, params('tab=failed')), { failed: 0, all: 3 })).toBe('failed');
  });
  it('row 109 (client list 29/11): several couriers — the hint names the default, or says there is none', () => {
    const tr = (key: string, p?: Record<string, string | number>) => `${key}:${p?.count}:${p?.name}`;
    expect(courierHint(tr, [{ displayName: 'ZR', isDefault: false }, { displayName: 'Yalidine', isDefault: true }])).toBe('send.couriersHint:2:Yalidine');
    expect(courierHint(tr, [{ displayName: 'ZR', isDefault: false }, { displayName: 'Yalidine', isDefault: false }])).toBe('send.couriersHintNoDefault:2:');
    // QA 09/12 test 31: an account label (« zr-api ») comes after the courier's name
    const named = ((k: string, p?: Record<string, unknown>) => (k === 'couriers.provider.zrexpress' ? 'ZR Express' : `${k}:${p?.count ?? ''}:${p?.name ?? ''}`)) as never;
    expect(courierHint(named, [{ displayName: 'zr-api', isDefault: true, provider: 'zrexpress' }, { displayName: 'Yalidine', isDefault: false, provider: 'yalidine' }])).toBe('send.couriersHint:2:ZR Express · zr-api');
  });
  it('F8 (10/12): the courier before the account label, said once; Guepex keeps its own name', () => {
    const tr = ((k: string) => ({ 'couriers.provider.zrexpress': 'ZR Express', 'couriers.provider.yalidine': 'Yalidine', 'couriers.platform.guepex.name': 'Guepex' })[k] ?? k) as never;
    expect(courierName(tr, { displayName: 'zr-api', provider: 'zrexpress' })).toBe('ZR Express · zr-api');
    expect(courierName(tr, { displayName: 'zr express', provider: 'zrexpress' })).toBe('zr express');
    expect(courierName(tr, { displayName: 'Guepex', provider: 'yalidine', platform: 'guepex' })).toBe('Guepex');
    expect(courierName(tr, { displayName: 'boutique', provider: 'yalidine', platform: 'guepex' })).toBe('Guepex · boutique');
    expect(courierName(tr, null)).toBe('');
  });
  it('the tab preset is merged into the panel filters (same keys of the shared DELIVERY_TABS)', () => {
    expect(shipmentsQuery({ q: 'amina', provider: ['zrexpress'] }, 'no_movement')).toEqual({ q: 'amina', provider: ['zrexpress'], lastEvent: 'gt5d_stale' });
    expect(shipmentsQuery({ shipmentStatus: ['delivered'] }, 'failed')).toEqual({ shipmentStatus: ['failed'] });
    expect(shipmentsQuery({ shipmentStatus: ['delivered'] }, 'all')).toEqual({ shipmentStatus: ['delivered'] });
    expect(TAB_PRESETS.to_send).toEqual({ shipmentStatus: ['not_sent'] });
  });
  it('drops malformed enum filters', () => {
    expect(shipmentsQuery({ deliveryType: 'boat', lastEvent: 'soon' }, 'all')).toEqual({});
  });
  it('chips: one per value, the tab is never a chip', () => {
    const s = parseListState(DELIVERY_LIST, params('tab=in_transit&q=0555&provider=zrexpress,ecotrack&failureReason=address&deliveryType=stopdesk&from=2026-10-01'));
    const chips = deliveryChips(s, {
      search: (q) => `« ${q} »`,
      status: {},
      provider: { zrexpress: 'ZR', ecotrack: 'ECO' },
      courier: () => '',
      deliveryType: { home: 'Domicile', stopdesk: 'Stop-desk' },
      wilaya: (n) => n,
      wilayaName: (id) => id,
      orderStatus: {},
      lastEvent: {},
      failureReason: { address: 'ADRESSE' },
      lastError: (c) => c,
      range: (f, t) => `${f}→${t}`,
      ids: (n) => `${n}`,
    });
    expect(chips.map((c) => c.label)).toEqual(['« 0555 »', 'ZR', 'ECO', 'Stop-desk', 'ADRESSE', '2026-10-01→']);
    expect(panelFilterCount(s)).toBe(5);
  });
});

describe('full-test 15/11 — parcel pill of a self-delivery, send without courier', () => {
  it('ORDERS-23: a manual parcel `sent` reads « ENVOYÉE », a courier one « CRÉÉE »', () => {
    expect(shipmentStatusKey({ status: 'sent', provider: 'manual' })).toBe('parcel.manual.sent');
    expect(shipmentStatusKey({ status: 'sent', provider: 'zrexpress' })).toBe('enum.Shipment.status.sent');
    expect(shipmentStatusKey({ status: 'delivered', provider: 'manual' })).toBe('enum.Shipment.status.delivered');
  });
  it('DELIVERY-04: « Envoyer au transporteur » opens for a courier manager without an active courier, stays greyed otherwise', () => {
    const acts = [{ key: 'send_courier', enabled: false, reasonCode: 'DELIVERY_NO_COURIER' }, { key: 'ship_manual', enabled: true }];
    expect(withCourierSetup(acts, true)[0]).toEqual({ key: 'send_courier', enabled: true });
    expect(withCourierSetup(acts, false)[0]).toMatchObject({ enabled: false, reasonCode: 'DELIVERY_NO_COURIER' });
    expect(withCourierSetup([{ key: 'send_courier', enabled: false, reasonCode: 'DELIVERY_ORDER_NOT_CONFIRMED' }], true)[0]).toMatchObject({ enabled: false });
  });
  it('DLV-032: the order page greys its button when the only obstacle is the missing courier, and knows it to show the link', () => {
    expect(sendNeedsCourier([{ key: 'send_courier', enabled: false, reasonCode: 'DELIVERY_NO_COURIER' }, { key: 'ship_manual', enabled: true }])).toBe(true);
    expect(sendNeedsCourier([{ key: 'send_courier', enabled: false, reasonCode: 'DELIVERY_ORDER_NOT_CONFIRMED' }])).toBe(false);
    expect(sendNeedsCourier([{ key: 'send_courier', enabled: true }])).toBe(false);
    expect(sendNeedsCourier([{ key: 'ship_manual', enabled: true }])).toBe(false);
  });
});

describe('journey 16/11 J05-3 / J05-17 — geo search and parcel timeline', () => {
  it('the geo pickers search without accents, case, hyphens or Arabic vowel marks', () => {
    const communes = [{ label: 'Setif' }, { label: 'El Eulma' }, { label: 'Bordj-Bou-Arreridj' }, { label: 'سَطِيف' }];
    expect(geoFilter(communes, 'Sétif').map((c) => c.label)).toEqual(['Setif']);
    expect(geoFilter(communes, 'sé').map((c) => c.label)).toEqual(['Setif']);
    expect(geoFilter(communes, 'bordj bou').map((c) => c.label)).toEqual(['Bordj-Bou-Arreridj']);
    expect(geoFilter(communes, 'سطيف').map((c) => c.label)).toEqual(['سَطِيف']);
    expect(geoFilter(communes, '  ')).toHaveLength(4);
    expect(foldGeo('Béjaïa')).toBe('bejaia');
    // journey J14-5: the Arabic UI finds a commune by its French name too (and the other way round)
    const ar = [{ label: 'بوفاريك', hint: '09001', keywords: 'Boufarik' }, { label: 'البليدة', keywords: 'Blida' }];
    expect(geoFilter(ar, 'Boufarik').map((c) => c.label)).toEqual(['بوفاريك']);
    expect(geoFilter(ar, 'بوفاريك').map((c) => c.label)).toEqual(['بوفاريك']);
  });
  it('newest first; events of the same minute follow the parcel life', () => {
    const e = (mappedStatus: string, at: string) => ({ mappedStatus, at });
    const rows = [e('returned', '2026-11-16T16:30:40.000Z'), e('sent', '2026-11-16T16:30:20.000Z'), e('delivered', '2026-11-16T16:30:00.000Z'), e('in_transit', '2026-11-16T16:10:00.000Z')];
    expect(timelineOrder(rows).map((x) => x.mappedStatus)).toEqual(['returned', 'delivered', 'sent', 'in_transit']);
  });
});

// tester log 23/11 UX-074: a courier refusal that names a field is said in the shop's words; the courier's sentence is the detail
describe('03/12 — Yalidine keys refused: the other host is named', () => {
  const t = (k: string, p?: Record<string, string | number>) => (p ? `${k}(${JSON.stringify(p)})` : k);
  it('Yalidine ⇒ Guepex, Guepex ⇒ Yalidine, other couriers ⇒ nothing', () => {
    expect(otherHostHint({ provider: 'yalidine', platform: 'yalidine' }, t)).toBe('couriers.test.otherHost({"name":"couriers.platform.guepex.name"})');
    expect(otherHostHint({ provider: 'yalidine', platform: null }, t)).toBe('couriers.test.otherHost({"name":"couriers.platform.guepex.name"})');
    expect(otherHostHint({ provider: 'yalidine', platform: 'guepex' }, t)).toBe('couriers.test.otherHost({"name":"couriers.platform.yalidine.name"})');
    expect(otherHostHint({ provider: 'zrexpress', platform: 'app' }, t)).toBeNull();
  });
});

describe('courierRefusalText', () => {
  const t = (key: string, p: Record<string, string | number> = {}) => `${key}${Object.keys(p).length ? `(${Object.values(p).join('|')})` : ''}`;
  it('a refused phone: which field, where to fix it (the order page: the dialog has no phone field), then the courier text', () => {
    const r = courierRefusalText(t, { code: 'COURIER_VALIDATION', message: 'must be a valid international phone number.', field: 'phone' });
    expect(r.short).toBe('send.refusedField(send.field.phone)');
    expect(r.block).toBe('send.refusedField(send.field.phone) send.refusedHintPhone');
    expect(r.long).toBe('send.refusedField(send.field.phone) send.refusedFixPhone send.courierSaid(must be a valid international phone number.)');
  });
  it('another field is fixed in the dialog; no field ⇒ the courier sentence as before; another error keeps its own text', () => {
    expect(courierRefusalText(t, { code: 'COURIER_VALIDATION', message: 'Unknown district', field: 'communeId' }).long).toBe('send.refusedField(send.field.commune) send.refusedFix send.courierSaid(Unknown district)');
    expect(courierRefusalText(t, { code: 'COURIER_VALIDATION', message: 'Refused', field: 'other' })).toEqual({ short: 'Refused', long: 'send.courierRefused(Refused)', block: 'Refused' });
    expect(courierRefusalText(t, { code: 'COURIER_UNAVAILABLE', message: null })).toEqual({ short: 'error.COURIER_UNAVAILABLE()', long: 'error.COURIER_UNAVAILABLE()', block: 'error.COURIER_UNAVAILABLE()' });
  });
  it('03/12 CMD-1044: refused keys are the account’s — never « Courier: "HTTP 401". Fix it above »', () => {
    expect(courierRefusalText(t, { code: 'COURIER_CREDENTIALS_INVALID', message: 'HTTP 401', field: null })).toEqual({ short: 'send.keysRefusedShort', long: 'send.keysRefused', block: 'send.keysRefusedShort' });
    // the courier's own sentence says why (Guepex, account disabled)
    const said = 'Your account is disabled and cannot create new parcels';
    expect(courierRefusalText(t, { code: 'COURIER_CREDENTIALS_INVALID', message: said, field: null })).toEqual({ short: said, long: `send.keysRefused send.courierSaid(${said})`, block: `send.keysRefusedShort send.courierSaid(${said})` });
  });
});

describe('courier account saved twice (workflow test 20/12)', () => {
  it('409 CONFLICT with the provider in its details = the account already exists, not « Modifié entre-temps »', () => {
    expect(isDuplicateCourier({ code: 'CONFLICT', details: { provider: 'ecotrack', baseUrl: 'https://noest.ecotrack.dz' } })).toBe(true);
    // a real edit conflict (someone changed the record) keeps the standard sentence
    expect(isDuplicateCourier({ code: 'CONFLICT', details: { changedBy: 'Sara', changedAt: '2026-12-20T10:00:00.000Z' } })).toBe(false);
    expect(isDuplicateCourier({ code: 'CONFLICT' })).toBe(false);
    expect(isDuplicateCourier({ code: 'COURIER_CREDENTIALS_INVALID', details: { provider: 'ecotrack' } })).toBe(false);
    expect(isDuplicateCourier(null)).toBe(false);
  });
});

describe('DLV-031 — public tracking page of a parcel the shop delivers itself', () => {
  it('never names a courier: « le vendeur vous la livre lui-même », « pas de nouvelle de la livraison »', () => {
    expect(publicSummaryKey('sent', true)).toBe('tracking.public.summary.self.sent');
    expect(publicSummaryKey('picked_up', true)).toBe('tracking.public.summary.self.sent');
    expect(publicSummaryKey('stale', true)).toBe('tracking.public.summary.self.stale');
    // the other sentences name no courier and stay
    for (const s of ['pending', 'in_transit', 'out_for_delivery', 'delivered', 'failed', 'returned', 'cancelled'] as const) expect(publicSummaryKey(s, true)).toBe(`tracking.public.summary.${s}`);
  });
  it('a courier parcel keeps its sentences', () => {
    expect(publicSummaryKey('sent', false)).toBe('tracking.public.summary.sent');
    expect(publicSummaryKey('stale', false)).toBe('tracking.public.summary.stale');
  });
});

describe('DLV-048 — the line under a returned parcel says what happened to the goods', () => {
  it('« stock réintégré » only when the units came back; a return without restock says so; nothing tracked ⇒ « Retournée » alone', () => {
    expect(returnedParcelKey({ returnPending: false, returnStock: 'restored' })).toBe('tracking.panel.returned');
    expect(returnedParcelKey({ returnPending: false, returnStock: 'not_restored' })).toBe('tracking.panel.returnedNotRestocked');
    expect(returnedParcelKey({ returnPending: false, returnStock: null })).toBe('tracking.panel.returnedPlain');
    // a view built before the field existed never claims the stock came back
    expect(returnedParcelKey({ returnPending: false })).toBe('tracking.panel.returnedPlain');
  });
  it('a return the courier reports and the shop has not confirmed keeps its own sentence', () => {
    expect(returnedParcelKey({ returnPending: true, returnStock: null })).toBe('tracking.panel.returnPending');
    expect(returnedParcelKey({ returnPending: true, returnStock: 'not_restored' })).toBe('tracking.panel.returnPending');
  });
});
