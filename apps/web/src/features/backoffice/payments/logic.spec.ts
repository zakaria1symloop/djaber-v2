import { describe, expect, it } from 'vitest';
import { algiersToday, invoicePill, isOpenInvoice, partlyPaid, paymentIssue, sharePct } from './logic';

describe('bo payments — sharePct', () => {
  it('whole percents that add up to 100', () => {
    expect(sharePct({ web: 68, google_play: 20, app_store: 8 })).toEqual({ web: 71, google_play: 21, app_store: 8 });
    const thirds = sharePct({ a: 1, b: 1, c: 1 });
    expect(thirds).toEqual({ a: 34, b: 33, c: 33 });
    expect(Object.values(thirds).reduce((n, v) => n + v, 0)).toBe(100);
    expect(sharePct({ web: 5, google_play: 0, app_store: 0 })).toEqual({ web: 100, google_play: 0, app_store: 0 });
  });
  it('nothing counted ⇒ every share is 0', () => {
    expect(sharePct({ web: 0, google_play: 0, app_store: 0 })).toEqual({ web: 0, google_play: 0, app_store: 0 });
  });
});

describe('bo payments — invoices', () => {
  it('open = unpaid or to come; partly paid = open with something received', () => {
    expect(isOpenInvoice({ status: 'unpaid' })).toBe(true);
    expect(isOpenInvoice({ status: 'upcoming' })).toBe(true);
    expect(isOpenInvoice({ status: 'paid' })).toBe(false);
    expect(partlyPaid({ status: 'unpaid', amount: 1900, remaining: 1500 })).toBe(true);
    expect(partlyPaid({ status: 'unpaid', amount: 1900, remaining: 1900 })).toBe(false);
    expect(partlyPaid({ status: 'paid', amount: 1900, remaining: 0 })).toBe(false);
  });
  it('the pill is the dunning stage while the invoice is open, its status otherwise', () => {
    expect(invoicePill({ status: 'unpaid', dunningStage: 'd_plus_3' })).toEqual({ group: 'Subscription.dunningStage', value: 'd_plus_3' });
    expect(invoicePill({ status: 'upcoming', dunningStage: null })).toEqual({ group: 'Invoice.status', value: 'upcoming' });
    expect(invoicePill({ status: 'paid', dunningStage: 'd0' })).toEqual({ group: 'Invoice.status', value: 'paid' });
  });
});

describe('bo payments — record a payment', () => {
  const ok = { amount: '1900', reference: 'CCP 0021 4587 96', paidAt: '2026-12-23' };
  it('the day is the one of Africa/Algiers', () => {
    expect(algiersToday(new Date('2026-12-23T23:30:00Z'))).toBe('2026-12-24');
    expect(algiersToday(new Date('2026-12-23T10:00:00Z'))).toBe('2026-12-23');
  });
  it('says what stops the form, in the order of the fields', () => {
    expect(paymentIssue(ok, 1900)).toBeNull();
    expect(paymentIssue({ ...ok, amount: '500' }, 1900)).toBeNull();
    expect(paymentIssue({ ...ok, amount: '' }, 1900)).toBe('amount');
    expect(paymentIssue({ ...ok, amount: '0' }, 1900)).toBe('amount');
    expect(paymentIssue({ ...ok, amount: '1901' }, 1900)).toBe('tooMuch');
    expect(paymentIssue({ ...ok, reference: '   ' }, 1900)).toBe('reference');
    expect(paymentIssue({ ...ok, paidAt: '' }, 1900)).toBe('date');
  });
});
