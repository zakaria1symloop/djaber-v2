// full-test 15/11 ORDERS-21: the « Import terminé » screen offers the error report of the skipped / refused rows.
import { describe, expect, it } from 'vitest';
import { describeOrderRowError, describeOrderRowWarning, importedOrdersHref, isOfficeWarning, ORDER_TEMPLATE_HEADERS, orderImportErrorsCsv, orderImportPhase, orderImportTemplateCsv, previewDeliveryText } from './order-import';

const row = (n: number, ok: boolean, errors: { field: null | 'phone'; code: string }[] = []) => ({
  row: n,
  ok,
  values: { clientName: `Client ${n}`, phone: '0550111222', wilayaId: 16, wilaya: 'Alger', commune: null, communeId: null, address: null, note: null, items: [{ sku: 'RB-1', quantity: 2, productId: null, variantId: null, name: null, unitPrice: null }] },
  total: null,
  client: null,
  errors,
});
const headers = { row: 'Ligne', client: 'Client', phone: 'Téléphone', wilaya: 'Wilaya', items: 'Articles', errors: 'Erreur', code: 'Code (support)' };

describe('order import error report', () => {
  it('lists the preview errors and the rows refused at the commit, with the support code', () => {
    const csv = orderImportErrorsCsv(
      { rows: [row(2, true), row(3, false, [{ field: 'phone', code: 'VALIDATION_ERROR' }]), row(4, true)], report: { created: 1, skipped: 1, failed: [{ row: 4, code: 'ORDER_INSUFFICIENT_STOCK' }], orderIds: [] } },
      { headers, describe: (e) => `msg:${e.code}` },
    );
    const lines = csv.replace(/^\ufeff/, '').trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('Ligne;Client;Téléphone;Wilaya;Articles;Erreur;Code (support)');
    expect(lines[1]).toBe('3;Client 3;0550111222;Alger;RB-1 × 2;msg:VALIDATION_ERROR;VALIDATION_ERROR');
    expect(lines[2]).toBe('4;Client 4;0550111222;Alger;RB-1 × 2;msg:ORDER_INSUFFICIENT_STOCK;ORDER_INSUFFICIENT_STOCK');
  });
});

describe('client list 29/11', () => {
  const t = Object.assign((key: string, p?: Record<string, unknown>) => `${key}${p ? JSON.stringify(p) : ''}`, { has: () => true }) as unknown as Parameters<typeof describeOrderRowError>[0];
  it('row 80: the units beyond the stock are a warning', () => {
    expect(describeOrderRowWarning(t, { field: 'items', code: 'ORDER_INSUFFICIENT_STOCK', params: { product: 'Sac', beyond: 26 } })).toBe('orderImport.warning.beyondStock{"product":"Sac","count":26}');
  });
  it('row 102: a file whose columns are missing opens the mapping step (the job is failed but keeps its headers)', () => {
    const result = { stage: 'mapping', fileName: 'a.csv', headers: ['Nom'], mapping: {}, missingColumns: ['phone'], totals: { rows: 1, valid: 0, invalid: 0, newClients: 0, units: 0 }, rows: [] };
    expect(orderImportPhase('j', { status: 'failed', result } as never, false)).toBe('mapping');
    expect(orderImportPhase('j', { status: 'failed', result: null } as never, false)).toBe('analysisFailed');
  });
  it('row 103: « Voir les commandes importées » opens the orders of this import', () => {
    expect(importedOrdersHref('j1')).toBe('/orders?importJobId=j1');
  });
});

describe('L80 (client list 22/11): order-date row errors', () => {
  const t = Object.assign((key: string, p?: Record<string, unknown>) => `${key}${p ? JSON.stringify(p) : ''}`, { has: () => true }) as unknown as Parameters<typeof describeOrderRowError>[0];
  it('says why the date is refused (unreadable form / still to come), other fields unchanged', () => {
    expect(describeOrderRowError(t, { field: 'orderedAt', code: 'VALIDATION_ERROR', params: { rule: 'validation.date', reason: 'format', value: '31/02/2026' } })).toBe('orderImport.error.dateFormat{"value":"31/02/2026"}');
    expect(describeOrderRowError(t, { field: 'orderedAt', code: 'VALIDATION_ERROR', params: { rule: 'validation.date', reason: 'future', value: '24/11/2026' } })).toBe('orderImport.error.dateFuture{"value":"24/11/2026"}');
    expect(describeOrderRowError(t, { field: 'phone', code: 'VALIDATION_ERROR', params: { rule: 'validation.phone' } })).toBe('orderImport.error.invalid{"field":"orderImport.field.phone"}');
  });
});

describe('row 80 / PV-03 D3 (21/12): orders delivered to a courier office', () => {
  const t = Object.assign((key: string, p?: Record<string, unknown>) => `${key}${p ? JSON.stringify(p) : ''}`, { has: () => true }) as unknown as Parameters<typeof describeOrderRowError>[0];
  const values = { clientName: 'Karim', phone: '0550111222', wilayaId: 16, wilaya: 'Alger', commune: null, communeId: null, address: null, note: null, items: [] };
  it('the preview says where the order goes: home, office (with the office found), or no delivery', () => {
    expect(previewDeliveryText(t, { values })).toBe('Alger');
    expect(previewDeliveryText(t, { values: { ...values, isStopdesk: true, stopdeskId: 'd1', stopdeskName: 'Yalidine Alger Centre' } })).toBe('Alger · common.stopdesk Yalidine Alger Centre');
    expect(previewDeliveryText(t, { values: { ...values, isStopdesk: true, stopdeskId: null, stopdeskName: null } })).toBe('Alger · common.stopdesk');
    expect(previewDeliveryText(t, { noDelivery: true, values: { ...values, wilaya: null } })).toBe('orders.page.noDelivery');
    expect(previewDeliveryText(t, { values: { ...values, wilaya: null } })).toBe('—');
  });
  it('an office that was not found is a warning that names it — a different sentence when no office is known at all', () => {
    const found = { field: 'stopdesk' as const, code: 'NOT_FOUND', params: { office: 'Bab Ezzouar', wilaya: 'Alger', offices: 12 } };
    expect(isOfficeWarning(found)).toBe(true);
    expect(describeOrderRowWarning(t, found)).toBe('orderImport.warning.officeNotFound{"office":"Bab Ezzouar","wilaya":"Alger"}');
    expect(describeOrderRowWarning(t, { ...found, params: { ...found.params, offices: 0 } })).toBe('orderImport.warning.officeNoList{"office":"Bab Ezzouar","wilaya":"Alger"}');
    // the stock warning keeps its sentence and is not counted as an office warning
    const stock = { field: 'items' as const, code: 'ORDER_INSUFFICIENT_STOCK', params: { product: 'Sac', beyond: 3 } };
    expect(isOfficeWarning(stock)).toBe(false);
    expect(describeOrderRowWarning(t, stock)).toBe('orderImport.warning.beyondStock{"product":"Sac","count":3}');
  });
  it('row errors of an office row say what is wrong: unreadable delivery type, no office price in the grid', () => {
    expect(describeOrderRowError(t, { field: 'deliveryType', code: 'VALIDATION_ERROR', params: { rule: 'validation.invalid', value: 'Express' } })).toBe('orderImport.error.deliveryType{"value":"Express"}');
    expect(describeOrderRowError(t, { field: 'wilaya', code: 'WILAYA_NOT_SERVED', params: { reason: 'stopdesk', wilaya: 'Oran' } })).toBe('orderImport.error.officeNotServed{"wilaya":"Oran"}');
    // a wilaya that is not served at all keeps the catalogue sentence
    expect(describeOrderRowError(t, { field: 'wilaya', code: 'WILAYA_NOT_SERVED' })).toContain('error.WILAYA_NOT_SERVED');
  });
  it('example file: the delivery-type and office columns, a home row, an office row without address, « Bureau » in the address', () => {
    const lines = orderImportTemplateCsv('fr').replace(/^\ufeff/, '').trim().split('\r\n');
    expect(lines[0]).toBe('Nom client;Téléphone;Wilaya;Commune;Adresse;Type de livraison;Bureau;Articles;Note;Date de commande');
    expect(lines).toHaveLength(4);
    expect(lines.slice(1).map((l) => l.split(';').slice(4, 7))).toEqual([['Cité 5 Juillet, bât. 12, n° 4', 'Domicile', ''], ['', 'Bureau', ''], ['Bureau', '', '']]);
    expect(orderImportTemplateCsv('fr').charCodeAt(0)).toBe(0xfeff);
    expect(orderImportTemplateCsv('en').split('\r\n')[0]).toContain('Customer name;Phone;Wilaya;Commune;Address;Delivery type;Office;Items;Note;Order date');
    expect(orderImportTemplateCsv('ar').split('\r\n')[0]).toContain('نوع التوصيل;المكتب');
    // an unknown language falls back to French; every language has the same 10 columns
    expect(orderImportTemplateCsv('de')).toBe(orderImportTemplateCsv('fr'));
    for (const l of ['fr', 'en', 'ar'] as const) expect(ORDER_TEMPLATE_HEADERS[l]).toHaveLength(10);
  });
});
