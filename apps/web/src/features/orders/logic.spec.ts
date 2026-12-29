import { describe, expect, it } from 'vitest';
import { parseListState, serializeListState } from '@/lib/list-state';
import type { BulkResponse, OrderListItem } from './contracts';
import { activeChips, ORDERS_LIST, ordersQuery, periodOf, tabCountsQuery } from './list/spec';
import { historyParams, algiersTime, isIsoInstant, draftChanged, orderAnchor, actorKind, addressMissing, algiersInstant, callbackPresets, confirmationPillParams, confirmChecks, deliveryPill, effectiveDateError, historyReason, historyValue, isoToLocalInput, isReadOnly, itemsSummary, localInputToIso, mergeRetry, paymentError, shortName, sourceDetail, sourceSplit, unansweredCalls, shortStockNames, linesWithoutVariant, pageLabel, stockFigures, withVariant } from './logic';
import { statusTargets } from './use-order-actions';

const params = (qs: string) => new URLSearchParams(qs);

describe('orders list spec (URL state)', () => {
  it('the tab is the status filter (AT-ORD-15)', () => {
    const s = parseListState(ORDERS_LIST, params('tab=new&q=amina&source=ai'));
    expect(s.tab).toBe('new');
    expect(ordersQuery({ q: 'amina', source: ['ai'] }, s.tab)).toEqual({ q: 'amina', source: ['ai'], status: ['new'] });
    expect(ordersQuery({}, 'bogus')).toEqual({});
  });
  it('unknown tab and sort fall back to the defaults', () => {
    const s = parseListState(ORDERS_LIST, params('tab=lost&sort=-hack'));
    expect(s.tab).toBeNull();
    expect(s.sort).toBe('-orderedAt');
  });
  it('round-trips every filter kind in a stable order', () => {
    const s = parseListState(ORDERS_LIST, params('wilayaId=19,16&minTotal=1000&maxTotal=20000&neverCalled=1&isStopdesk=true&from=2026-10-01&to=2026-10-07&assigneeId=me'));
    expect(serializeListState(ORDERS_LIST, s)).toEqual([
      ['wilayaId', '19,16'],
      ['assigneeId', 'me'],
      ['neverCalled', '1'],
      ['isStopdesk', 'true'],
      ['minTotal', '1000'],
      ['maxTotal', '20000'],
      ['from', '2026-10-01'],
      ['to', '2026-10-07'],
    ].sort((a, b) => Object.keys(ORDERS_LIST.filters).indexOf(a[0]!) - Object.keys(ORDERS_LIST.filters).indexOf(b[0]!)));
  });
  it('a custom range replaces the preset and isStopdesk only travels as true / false', () => {
    expect(ordersQuery({ period: '7d', from: '2026-10-01' }, null)).toEqual({ from: '2026-10-01' });
    expect(ordersQuery({ isStopdesk: 'maybe' }, null)).toEqual({});
  });
  it('tab counts drop the status only', () => {
    expect(tabCountsQuery({ status: ['new'], source: ['ai'] })).toEqual({ source: ['ai'] });
  });
  it('period of the screen', () => {
    expect(periodOf(parseListState(ORDERS_LIST, params('period=7d')))).toBe('7d');
    expect(periodOf(parseListState(ORDERS_LIST, params('from=2026-10-01')))).toBe('custom');
    expect(periodOf(parseListState(ORDERS_LIST, params('')))).toBeNull();
  });
  it('one chip per active value, removable', () => {
    const s = parseListState(ORDERS_LIST, params('q=x&confirmationStatus=no_answer,callback&minCalls=2&hasRemaining=1&paymentMethod=cash&period=7d&importJobId=j1'));
    const dict = new Proxy({}, { get: (_t, k) => String(k).toUpperCase() }) as Record<string, string>;
    const chips = activeChips(s, {
      search: (q) => `«${q}»`, confirmation: dict, minCalls: (n) => `≥ ${n}`, neverCalled: 'NEVER', payment: dict, method: dict, hasRemaining: 'RESTE', delivery: dict, provider: dict, source: dict, rating: dict,
      channel: (n) => n, channelName: (id) => id, importJob: 'IMPORT : a.csv', agent: (n) => n, agentName: (id) => id, assignee: (n) => n, assigneeName: (id) => id, wilaya: (n) => n, wilayaName: (id) => id,
      stopdesk: { true: 'SD', false: 'HOME' }, total: (r) => r, period: dict, range: (a, b) => `${a}→${b}`, product: 'P', client: 'C', risk: dict, callbackDue: 'CB', ids: (n) => `${n}`,
    });
    expect(chips.map((c) => c.label)).toEqual(['«x»', 'NO_ANSWER', 'CALLBACK', '≥ 2', 'CASH', 'RESTE', 'IMPORT : a.csv', '7D']);
    // row 103 (client list 29/11): the orders of one import
    expect(chips.find((c) => c.key === 'importJobId')?.clear).toEqual({ importJobId: null });
    expect(chips.find((c) => c.key === 'period')?.clear).toEqual({ period: null });
  });
  it('PV-DJABER-04 point 5: one chip per chosen rating (stars and « Sans note »), each removable alone', () => {
    const s = parseListState(ORDERS_LIST, params('reviewRating=4,5,none'));
    const dict = new Proxy({}, { get: (_t, k) => String(k).toUpperCase() }) as Record<string, string>;
    const fn = (n: unknown) => String(n);
    const chips = activeChips(s, {
      search: fn, confirmation: dict, minCalls: fn, neverCalled: '', payment: dict, method: dict, hasRemaining: '', delivery: dict, provider: dict, source: dict,
      rating: { '4': '4 ★', '5': '5 ★', none: 'SANS NOTE' },
      channel: fn, channelName: fn, importJob: '', agent: fn, agentName: fn, assignee: fn, assigneeName: fn, wilaya: fn, wilayaName: fn,
      stopdesk: { true: '', false: '' }, total: fn, period: dict, range: fn, product: '', client: '', risk: dict, callbackDue: '', ids: fn,
    });
    expect(chips.map((c) => [c.key, c.label])).toEqual([['reviewRating:4', '4 ★'], ['reviewRating:5', '5 ★'], ['reviewRating:none', 'SANS NOTE']]);
    expect(ordersQuery({ reviewRating: ['4', '5'] }, null)).toEqual({ reviewRating: ['4', '5'] });
  });
});

describe('pills', () => {
  it('RAPPEL hh:mm today, with the day otherwise; SANS RÉPONSE n/3', () => {
    const now = new Date('2026-10-12T09:00:00Z');
    expect(confirmationPillParams({ confirmationStatus: 'callback', callAttempts: 1, callbackAt: '2026-10-12T15:00:00Z' }, now).params).toEqual({ time: '16:00' });
    expect(confirmationPillParams({ confirmationStatus: 'callback', callAttempts: 1, callbackAt: '2026-10-13T09:00:00Z' }, now).params).toEqual({ time: '13/10 10:00' });
    expect(confirmationPillParams({ confirmationStatus: 'no_answer', callAttempts: 2, callbackAt: null }, now)).toEqual({ key: 'enum.Order.confirmationStatus.no_answer', params: { attempts: 2 } });
    expect(confirmationPillParams({ confirmationStatus: 'wrong_number', callAttempts: 0, callbackAt: null }, now).key).toBe('enum.Order.confirmationStatus.wrong_number');
  });
  it('delivery pill: parcel status first (stale wins), order delivery status otherwise; DLV-005: the status alone at every step, no provider name', () => {
    expect(deliveryPill({ status: 'shipped', deliveryStatus: 'in_transit', shipment: { provider: 'zrexpress', trackingNumber: null, status: 'in_transit', stale: false } })).toEqual({ value: 'in_transit', enumKey: 'Shipment.status', labelKey: 'enum.Shipment.status.in_transit' });
    expect(deliveryPill({ status: 'shipped', deliveryStatus: 'in_transit', shipment: { provider: 'zrexpress', trackingNumber: null, status: 'in_transit', stale: true } }).value).toBe('stale');
    expect(deliveryPill({ status: 'confirmed', deliveryStatus: 'pending', shipment: null })).toEqual({ enumKey: 'Order.deliveryStatus', value: 'pending', labelKey: 'enum.Order.deliveryStatus.pending' });
    // the same shape for every parcel status of a courier parcel (it was « · ECOTRACK » in transit / out for delivery only)
    for (const status of ['sent', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered', 'failed', 'returned'] as const) {
      expect(Object.keys(deliveryPill({ status: 'shipped', deliveryStatus: 'sent', shipment: { provider: 'ecotrack', trackingNumber: 'E-1', status, stale: false } })).sort()).toEqual(['enumKey', 'labelKey', 'value']);
    }
  });
  it('source detail per source (AT-ORD-23)', () => {
    const o = { member: shortName, platform: (p: string) => (p === 'facebook' ? 'FB' : 'IG'), date: () => '04 oct.' };
    expect(sourceDetail({ source: 'ai', agent: { id: 'a', name: 'Vendeur Pro', status: 'active' }, channel: { id: 'c', platform: 'facebook', name: 'B', avatarUrl: null, status: 'active' } } as never, o)).toBe('Vendeur Pro · FB');
    expect(sourceDetail({ source: 'manual', user: { id: 'u', firstName: 'Nadia', lastName: 'Ferhat', avatarUrl: null } }, o)).toBe('Nadia F.');
    expect(sourceDetail({ source: 'api', apiKeyName: 'ERP interne' }, o)).toBe('ERP interne');
    expect(sourceDetail({ source: 'import', importFileName: 'CSV', importedAt: '2026-10-04T10:00:00Z' }, o)).toBe('CSV · 04 oct.');
  });
  it('items summary', () => {
    expect(itemsSummary([{ name: 'Parfum Oud', variant: null, qty: 2 }])).toEqual({ first: '\u2068Parfum Oud\u2069 \u2066×2\u2069', more: 0 });
    expect(itemsSummary([{ name: 'Parfum Oud', variant: null, qty: 2 }, { name: 'Sac', variant: null, qty: 1 }])).toEqual({ first: '\u2068Parfum Oud\u2069 \u2066×2\u2069', more: 1 });
    expect(itemsSummary([])).toEqual({ first: '', more: 0 });
  });
});

describe('order page rules', () => {
  const base = { address: { wilayaId: 19, wilayaName: 'Sétif', communeId: 1, communeText: 'El Eulma', address: 'Cité 500 logements', isStopdesk: false, stopdeskId: null }, clientPhone: '0555123456' };
  it('address required to confirm (AT-ORD-04 / AT-ORD-17)', () => {
    expect(addressMissing(base)).toBe(false);
    expect(addressMissing({ address: null })).toBe(true);
    expect(addressMissing({ address: { ...base.address, address: 'court' } })).toBe(true);
    expect(addressMissing({ address: { ...base.address, address: null, isStopdesk: true } })).toBe(false);
    expect(addressMissing({ address: { ...base.address, communeId: null, communeText: null } })).toBe(true);
    expect(confirmChecks(base)).toEqual({ address: true, wilaya: true, phone: true });
  });
  it('read-only statuses (AT-ORD-19)', () => {
    expect(isReadOnly('delivered')).toBe(true);
    expect(isReadOnly('returned')).toBe(true);
    expect(isReadOnly('confirmed')).toBe(false);
  });
  it('status targets follow 04 §1.2 without cancel (own dialog)', () => {
    expect(statusTargets('new')).toEqual(['confirmed', 'preparing', 'shipped', 'delivered']);
    expect(statusTargets('shipped')).toEqual(['confirmed', 'delivered', 'returned']);
    expect(statusTargets('delivered')).toEqual(['returned']);
    expect(statusTargets('cancelled')).toEqual([]);
  });
  it('unanswered calls count no_answer / busy / voicemail', () => {
    const c = (result: string) => ({ result }) as never;
    expect(unansweredCalls({ calls: [c('no_answer'), c('busy'), c('picked_up'), c('voicemail')] })).toBe(3);
  });
  it('history values read through the enum catalogue', () => {
    const has = (k: string) => k === 'enum.Order.status.confirmed' || k === 'enum.Shipment.status.in_transit';
    expect(historyValue('status', 'confirmed', has)).toEqual({ key: 'enum.Order.status.confirmed', raw: null });
    expect(historyValue('deliveryStatus', 'in_transit', has)).toEqual({ key: 'enum.Shipment.status.in_transit', raw: null });
    expect(historyValue('clientName', 'Amina', has)).toEqual({ key: null, raw: 'Amina' });
    expect(historyValue('status', null, has)).toEqual({ key: null, raw: null });
    expect(actorKind({ actor: { type: 'ai', name: 'x' } } as never)).toBe('ai');
    expect(actorKind({ actor: { type: 'system', name: 'x' } } as never)).toBe('system');
    expect(actorKind({ actor: { type: 'user', name: 'x' } } as never)).toBe('user');
  });
  it('journey J08v-1: a delivery status of a self-delivered parcel reads « ENVOYÉE » in the history and the orders list, a courier one « CRÉÉE »', async () => {
    const { parcelProviderAt } = await import('@djaber/shared');
    const has = (k: string) => k === 'parcel.manual.sent' || k.startsWith('enum.Shipment.status.');
    expect(historyValue('deliveryStatus', 'sent', has, 'manual')).toEqual({ key: 'parcel.manual.sent', raw: null });
    expect(historyValue('deliveryStatus', 'sent', has, 'zrexpress')).toEqual({ key: 'enum.Shipment.status.sent', raw: null });
    expect(historyValue('deliveryStatus', 'failed', has, 'manual')).toEqual({ key: 'enum.Shipment.status.failed', raw: null });
    // the parcel of the line's moment: a courier parcel cancelled, then a self-delivery
    const parcels = [{ provider: 'zrexpress', createdAt: '2026-11-19T09:00:00.000Z' }, { provider: 'manual', createdAt: '2026-11-19T10:00:00.000Z' }];
    expect(parcelProviderAt(parcels, '2026-11-19T09:30:00.000Z')).toBe('zrexpress');
    expect(parcelProviderAt(parcels, '2026-11-19T09:59:58.000Z')).toBe('manual'); // written in the same transaction
    expect(parcelProviderAt(parcels, '2026-11-19T11:00:00.000Z')).toBe('manual');
    expect(parcelProviderAt(parcels, '2026-11-19T08:00:00.000Z')).toBeNull();
    expect(deliveryPill({ status: 'shipped', deliveryStatus: 'sent', shipment: { provider: 'manual', trackingNumber: null, status: 'sent', stale: false } }).labelKey).toBe('parcel.manual.sent');
    expect(deliveryPill({ status: 'shipped', deliveryStatus: 'sent', shipment: { provider: 'zrexpress', trackingNumber: 'ZR-1', status: 'sent', stale: false } }).labelKey).toBe('enum.Shipment.status.sent');
  });
  it('UX-059: history reasons in words, never a code', () => {
    const L: Record<string, string> = { 'enum.Order.cancelReason.changed_mind': 'Le client a changé d’avis', 'delivery.lastError.COURIER_VALIDATION': 'Refusée par le transporteur (données)', 'orders.history.reason.parcel_cancelled': 'colis annulé' };
    const t = Object.assign((k: string) => L[k] ?? k, { has: (k: string) => k in L });
    expect(historyReason('changed_mind', t)).toBe('Le client a changé d’avis');
    expect(historyReason('changed_mind · rappelle demain', t)).toBe('Le client a changé d’avis · rappelle demain');
    expect(historyReason('COURIER_VALIDATION', t)).toBe('Refusée par le transporteur (données)');
    expect(historyReason('parcel_cancelled', t)).toBe('colis annulé');
    expect(historyReason('SOME_CODE', t)).toBe('');
    expect(historyReason('some_unknown_code', t)).toBe('');
    expect(historyReason('ZR Express', t)).toBe('ZR Express');
    expect(historyReason(null, t)).toBe('');
  });
  it('payment amount: integer > 0 and ≤ remaining (AT-ORD-22)', () => {
    expect(paymentError(null, 1000)).toBe('validation.required');
    expect(paymentError(0, 1000)).toBe('orders.payment.amountPositive');
    expect(paymentError(1200, 1000)).toBe('orders.payment.overRemaining');
    expect(paymentError(300, 1000)).toBeNull();
  });
  it('effective date: not in the future, ≤ 7 days back (AT-ORD-26)', () => {
    const now = new Date('2026-10-12T10:00:00Z');
    expect(effectiveDateError(null, now)).toBeNull();
    expect(effectiveDateError('2026-10-09T10:00:00Z', now)).toBeNull();
    expect(effectiveDateError('2026-10-01T10:00:00Z', now)).toBe('validation.date');
    expect(effectiveDateError('2026-10-13T10:00:00Z', now)).toBe('validation.date');
  });
});

describe('time (Africa/Algiers, AT-DAT-01)', () => {
  it('callback presets: in 1 h, 16:00 while far enough, tomorrow 10:00', () => {
    const morning = callbackPresets(new Date('2026-10-12T08:00:00Z'));
    expect(morning.map((p) => p.key)).toEqual(['in1h', 'today16', 'tomorrow10']);
    expect(morning[1]!.at.toISOString()).toBe('2026-10-12T15:00:00.000Z');
    expect(morning[2]!.at.toISOString()).toBe('2026-10-13T09:00:00.000Z');
    expect(callbackPresets(new Date('2026-10-12T14:45:00Z')).map((p) => p.key)).toEqual(['in1h', 'tomorrow10']);
  });
  it('datetime-local values are Algiers wall-clock time', () => {
    expect(localInputToIso('2026-10-12T16:00')).toBe('2026-10-12T15:00:00.000Z');
    expect(isoToLocalInput('2026-10-12T15:00:00Z')).toBe('2026-10-12T16:00');
    expect(localInputToIso('')).toBeNull();
    expect(algiersInstant('2026-12-31', '23:30').toISOString()).toBe('2026-12-31T22:30:00.000Z');
  });
});

describe('KPIs and bulk', () => {
  it('source split rounds the AI share', () => {
    expect(sourceSplit({ sourceMix: { ai: 142, manual: 40, mobile: 2, api: 1, import: 1 } })).toEqual({ aiPct: 76, manualPct: 24 });
    expect(sourceSplit({ sourceMix: { ai: 0, manual: 0, mobile: 0, api: 0, import: 0 } })).toEqual({ aiPct: 0, manualPct: 0 });
  });
  it('a retry keeps the rows that were OK (AT-ORD-12 / AT-ORD-30)', () => {
    const first: BulkResponse = { results: [{ id: 'a', ok: true }, { id: 'b', ok: false, error: { code: 'ORDER_ADDRESS_REQUIRED', message: '' } }, { id: 'c', ok: false, error: { code: 'X', message: '' } }], ok: 1, failed: 2 };
    const retry: BulkResponse = { results: [{ id: 'b', ok: true }, { id: 'c', ok: false, error: { code: 'X', message: '' } }], ok: 1, failed: 1 };
    expect(mergeRetry(first, retry)).toMatchObject({ ok: 2, failed: 1 });
  });
  it('row shape stays assignable to the shared list item', () => {
    const r: Pick<OrderListItem, 'confirmationStatus'> = { confirmationStatus: 'callback' };
    expect(r.confirmationStatus).toBe('callback');
  });
});

describe('order page: inline edits and anchors', () => {
  it('draftChanged: opening an edit is not a change, a typed difference is', () => {
    const base = { clientName: 'Amina', clientPhone: '0550123456', clientPhone2: '' };
    expect(draftChanged(null, base)).toBe(false);
    expect(draftChanged({ ...base }, base)).toBe(false);
    expect(draftChanged({ ...base, clientName: 'Amina B.' }, base)).toBe(true);
    expect(draftChanged([{ id: 'i1', quantity: 1 }], [{ id: 'i1', quantity: 1 }])).toBe(false);
    expect(draftChanged([{ id: 'i1', quantity: 2 }], [{ id: 'i1', quantity: 1 }])).toBe(true);
    // no order loaded: an open draft counts
    expect(draftChanged(base, null)).toBe(true);
  });
  it('orderAnchor accepts the blocks linked by notifications and the Home queue only', () => {
    expect(orderAnchor('#delivery')).toBe('delivery');
    expect(orderAnchor('#payment')).toBe('payment');
    expect(orderAnchor('calls')).toBe('calls');
    expect(orderAnchor('#items')).toBe('items'); // row 106: opens the items editor
    expect(orderAnchor('#history')).toBeNull();
    expect(orderAnchor('')).toBeNull();
  });
});

describe('journey 16/11 J05-2 — history counts of their own moment', () => {
  const call = (result: string, calledAt: string, callbackAt: string | null = null) => ({ id: calledAt, user: null, result, callbackAt, notes: null, calledAt }) as never;
  const o = {
    calls: [call('no_answer', '2026-11-16T16:00:00.000Z'), call('no_answer', '2026-11-16T16:05:00.000Z'), call('no_answer', '2026-11-16T16:10:00.000Z'), call('callback', '2026-11-16T16:15:00.000Z', '2026-11-16T17:15:00.000Z'), call('picked_up', '2026-11-16T16:20:00.000Z')],
    history: [{ id: 'h', field: 'callbackAt', from: null, to: '2026-11-16T17:30:00.000Z', at: '2026-11-16T16:25:00.000Z' }] as never,
  };
  const h = (at: string, from: string | null, to: string) => ({ at, from, to });
  it('« no answer n/3 » counts the unanswered calls up to the line, not today', () => {
    expect(historyParams(o, h('2026-11-16T16:00:00.000Z', 'pending', 'no_answer'), 'to').attempts).toBe(1);
    expect(historyParams(o, h('2026-11-16T16:05:00.000Z', 'no_answer', 'no_answer'), 'from').attempts).toBe(1);
    expect(historyParams(o, h('2026-11-16T16:05:00.000Z', 'no_answer', 'no_answer'), 'to').attempts).toBe(2);
    expect(historyParams(o, h('2026-11-16T16:15:00.000Z', 'no_answer', 'callback'), 'from').attempts).toBe(3);
  });
  it('« callback hh:mm » is the callback set up to the line (a later one or a cleared one does not rewrite it)', () => {
    expect(historyParams(o, h('2026-11-16T16:15:00.000Z', 'no_answer', 'callback'), 'to').time).toBe('18:15');
    expect(historyParams(o, h('2026-11-16T16:20:00.000Z', 'callback', 'confirmed'), 'from').time).toBe('18:15');
    expect(historyParams(o, h('2026-11-16T16:00:00.000Z', 'pending', 'no_answer'), 'to').time).toBe('');
  });
});

describe('journey J05r-5 — a localized date is never parsed', () => {
  it('isIsoInstant accepts the API instants only', () => {
    expect(isIsoInstant('2026-11-18T13:38:00.000Z')).toBe(true);
    expect(isIsoInstant('2026-11-18T14:38:00+01:00')).toBe(true);
    for (const v of ['18 نوفمبر، 02:38 م', '18 nov., 14:38', '2026-11-18', '', null, undefined]) expect(isIsoInstant(v)).toBe(false);
  });
  it('algiersTime never throws', () => {
    expect(algiersTime('18 نوفمبر، 02:38 م')).toBe('');
    expect(algiersTime(new Date(Number.NaN))).toBe('');
    expect(algiersTime('2026-11-18T13:38:00.000Z')).toBe('14:38');
  });
  it('a « Rappel » line written as text by an older server is skipped, not read as a date', () => {
    const o = { calls: [], history: [{ id: 'h', field: 'callbackAt', from: null, to: '18 نوفمبر، 02:38 م', at: '2026-11-18T12:38:00.000Z' }] as never };
    expect(() => historyParams(o, { at: '2026-11-18T12:40:00.000Z', from: 'pending', to: 'callback' }, 'to')).not.toThrow();
    expect(historyParams(o, { at: '2026-11-18T12:40:00.000Z', from: 'pending', to: 'callback' }, 'to').time).toBe('');
  });
});

describe('journey J08r-5 — items editor fee follows the grid like the server', () => {
  const q = (fee: number) => ({ fee, wilayaServed: true });
  it('grid fee re-quoted for the new subtotal; an Admin override or a typed fee kept; loading ⇒ saved fee', async () => {
    const { itemsEditorFee } = await import('./logic');
    expect(itemsEditorFee(0, { deliveryFee: 0 }, q(0), q(500))).toEqual({ fee: 500, requoted: true });
    expect(itemsEditorFee(500, { deliveryFee: 500 }, q(500), q(500))).toEqual({ fee: 500, requoted: false });
    expect(itemsEditorFee(300, { deliveryFee: 300 }, q(500), q(0))).toEqual({ fee: 300, requoted: false });
    expect(itemsEditorFee(0, { deliveryFee: 0, feeTouched: true }, q(0), q(500))).toEqual({ fee: 0, requoted: false });
    expect(itemsEditorFee(0, { deliveryFee: 0 }, undefined, q(500))).toEqual({ fee: 0, requoted: false });
  });
});

// client list L95 (Houssem live 24/11): the confirm dialog said « le stock est déjà réservé » above « Stock insuffisant »
describe('client list 29/11', () => {
  const line = (variantId: string | null, hasVariants = true) => ({ variantId, product: { hasVariants, trackStock: true } });
  it('row 106: lines without variant of a product that now has variants', () => {
    expect(linesWithoutVariant([line(null), line('v1'), line(null, false), { variantId: null, product: { hasVariants: true, trackStock: false } }])).toEqual([line(null)]);
  });
  it('row 106: the agreed price is kept when the line had no variant, the variant price otherwise', () => {
    expect(withVariant({ id: 'l1', variantId: null, unitPrice: 4000 }, { id: 'v2', price: 4500 })).toEqual({ id: 'l1', variantId: 'v2', unitPrice: 4000 });
    expect(withVariant({ id: 'l1', variantId: 'v1', unitPrice: 4000 }, { id: 'v2', price: 4500 })).toEqual({ id: 'l1', variantId: 'v2', unitPrice: 4500 });
  });
  it('row 104: the page of an order, only when the shop has several', () => {
    const fb = { platform: 'facebook', name: 'Boutique Amel' };
    const short = (p: string) => (p === 'facebook' ? 'FB' : 'IG');
    expect(pageLabel(fb, 2, short)).toBe('FB · \u2068Boutique Amel\u2069');
    expect(pageLabel(fb, 1, short)).toBeNull();
    expect(pageLabel(fb, undefined, short)).toBeNull();
    expect(pageLabel(null, 3, short)).toBeNull();
  });
  it('row 95: figures of a stock refusal', () => {
    expect(stockFigures({ physical: 14, reserved: 406, free: 0, productId: 'p' })).toEqual({ physical: 14, reserved: 406, free: 0 });
    expect(stockFigures({ available: 3 })).toBeNull();
    expect(stockFigures(undefined)).toBeNull();
  });
});

describe('shortStockNames', () => {
  it('names the lines the stock no longer covers, with their variant', () => {
    const items = [
      { productName: 'Satin dress', variantName: 'red', stockWarning: 'insufficient' },
      { productName: 'Sac', variantName: null, stockWarning: 'last_unit' },
      { productName: 'Bougie', variantName: null, stockWarning: 'insufficient' },
      { productName: 'Robe', variantName: 'M', stockWarning: 'backorder' },
      { productName: 'Savon', variantName: null, stockWarning: null },
    ];
    expect(shortStockNames(items)).toEqual(['Satin dress · red', 'Bougie']);
    expect(shortStockNames([])).toEqual([]);
  });
});
