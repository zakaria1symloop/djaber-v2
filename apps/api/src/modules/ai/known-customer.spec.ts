// A4 (tester report 2026-10-20: the bot asked again for details given before the conversation resumed).
import { mergeCustomer, withoutLookupPhones } from './reply.processor';
import { knownCustomer, withoutForeignPhones } from './turn-context.service';

describe('known customer', () => {
  it('a turn adds or corrects, an empty value never erases', () => {
    expect(mergeCustomer({ name: 'Amina', phone: '0555123456' }, { phone: ' 0661 22 33 44 ', wilaya: 'Blida', address: '' })).toEqual({ name: 'Amina', phone: '0661 22 33 44', wilaya: 'Blida' });
    expect(mergeCustomer(undefined, {})).toBeUndefined();
  });
  it('client record + what was said (newest wins); the generic placeholder name is left out', () => {
    const client = { name: 'FB User ·123456', phone: null, phone2: null, isPlaceholder: true, addresses: [] };
    expect(knownCustomer(client, { name: 'Amina B.', commune: 'Blida' })).toEqual({ name: 'Amina B.', commune: 'Blida' });
    const known = { name: 'Amina Benali', phone: '0555123456', phone2: null, isPlaceholder: false, addresses: [{ address: 'Cité 200 logts', communeText: null, wilaya: { nameFr: 'Alger' }, commune: { nameFr: 'Bab Ezzouar' } }] };
    expect(knownCustomer(known, { address: 'Cité 300 logts' })).toEqual({ name: 'Amina Benali', phone: '0555123456', wilaya: 'Alger', commune: 'Bab Ezzouar', address: 'Cité 300 logts' });
    expect(knownCustomer(null, undefined)).toBeNull();
  });
});

// UX-137 (03/12): Ilyess typed Midou's number to look for CMD-1039 (01/12); two days later his own recap read « الهاتف: 0554… »
describe('a phone typed to look for an order is not the customer’s', () => {
  it('a lookup_order phone of this turn is not kept in customer (spacing does not matter)', () => {
    const tools = [{ name: 'lookup_order', args: { phone: '0554 12 34 56' } }];
    expect(withoutLookupPhones({ phone: '0554123456', name: 'Ilyess' }, tools)).toEqual({ name: 'Ilyess' });
    expect(withoutLookupPhones({ phone: '0554123456' }, tools)).toBeUndefined();
    expect(withoutLookupPhones({ phone: '0512345678' }, tools)).toEqual({ phone: '0512345678' });
    expect(withoutLookupPhones({ phone: '0554123456' }, [{ name: 'create_order', args: { clientPhone: '0554123456' } }])).toEqual({ phone: '0554123456' });
  });
  it('a phone of another client of the shop is left out of what the customer said', () => {
    expect(withoutForeignPhones({ phone: '0554 123 456', name: 'Ilyess' }, new Set(['0554123456']))).toEqual({ name: 'Ilyess' });
    expect(withoutForeignPhones({ phone: '0554123456' }, new Set())).toEqual({ phone: '0554123456' });
    expect(withoutForeignPhones(undefined, new Set(['0554123456']))).toBeUndefined();
  });
});
