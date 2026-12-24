// PV-DJABER-01 D4 / CDC §6.3.1: the 1 h reminder rule.
import { cartRemindersPolicyOf } from '@djaber/shared';
import { cartRemindersInfoOf } from './cart-reminder.policy';
import { cartReminderDue, cartReminderKey } from './cart-reminder.service';

const now = new Date('2026-11-29T14:00:00Z');
const ago = (min: number) => new Date(now.getTime() - min * 60_000);
const row = (o: { cart?: unknown; customerMin?: number; lastMin?: number; reminded?: Date } = {}) => ({
  id: 'c',
  workspaceId: 'w',
  context: { cart: o.cart === undefined ? { items: 1, recapShownAt: ago(70).toISOString(), orderId: null } : o.cart, ...(o.reminded ? { lastSystemTextAt: { cartReminder: o.reminded.toISOString() } } : {}) },
  lastCustomerMessageAt: ago(o.customerMin ?? 75),
  lastMessageAt: ago(o.lastMin ?? 70),
});

describe('cart reminder (CDC §6.3.1 « rappel si > 1h »)', () => {
  it('recap shown, customer silent 75 min, the page spoke last ⇒ due', () => {
    expect(cartReminderDue(row(), now)).toBe(true);
  });
  it('less than 1 h, or more than 3 h of silence ⇒ not due', () => {
    expect(cartReminderDue(row({ customerMin: 50, lastMin: 45 }), now)).toBe(false);
    expect(cartReminderDue(row({ customerMin: 200, lastMin: 190, cart: { items: 1, recapShownAt: ago(195).toISOString() } }), now)).toBe(false);
  });
  it('no cart, empty cart, or the cart closed by an order ⇒ not due', () => {
    expect(cartReminderDue(row({ cart: null }), now)).toBe(false);
    expect(cartReminderDue(row({ cart: { items: [], recapShownAt: ago(70).toISOString(), orderId: 'o1' } }), now)).toBe(false);
    expect(cartReminderDue(row({ cart: { items: 2, recapShownAt: ago(70).toISOString(), orderId: 'o1' } }), now)).toBe(false);
  });
  it('the customer wrote last (no answer of the page) ⇒ not due', () => {
    expect(cartReminderDue(row({ customerMin: 75, lastMin: 75 }), now)).toBe(false);
  });
  it('client row 101: the customer wrote again after the recap (other products) ⇒ not due; the recap answered their last message ⇒ due', () => {
    expect(cartReminderDue(row({ customerMin: 63, lastMin: 62, cart: { items: 1, recapShownAt: ago(81).toISOString(), orderId: null } }), now)).toBe(false);
    expect(cartReminderDue(row({ customerMin: 61, lastMin: 40, cart: { items: 1, recapShownAt: ago(60.5).toISOString(), orderId: null } }), now)).toBe(true);
  });
  it('a recap of an older exchange ⇒ not due; already reminded since the last message ⇒ not again', () => {
    expect(cartReminderDue(row({ cart: { items: 1, recapShownAt: ago(400).toISOString() } }), now)).toBe(false);
    expect(cartReminderDue(row({ reminded: ago(5) }), now)).toBe(false);
  });
  it('PV-DJABER-01 D4: the last reminder, 22 h 30 to 23 h 30 after the last message, only after a first one of the same silence', () => {
    const day = (customerH: number, o: { first?: number; last?: number } = {}) => ({
      ...row({ customerMin: customerH * 60, lastMin: 60, cart: { items: 1, recapShownAt: ago(customerH * 60 - 1).toISOString(), orderId: null } }),
      context: { cart: { items: 1, recapShownAt: ago(customerH * 60 - 1).toISOString(), orderId: null }, lastSystemTextAt: { ...(o.first ? { cartReminder: ago(o.first * 60).toISOString() } : {}), ...(o.last ? { cartReminderLast: ago(o.last * 60).toISOString() } : {}) } },
    });
    expect(cartReminderKey(day(23, { first: 21.9 }), now)).toBe('cartReminderLast');
    expect(cartReminderKey(day(23), now)).toBeNull(); // never reminded (an old cart after a deploy)
    expect(cartReminderKey(day(23, { first: 21.9, last: 0.1 }), now)).toBeNull();
    expect(cartReminderKey(day(23.8, { first: 22 }), now)).toBeNull(); // too close to the end of Meta's window
    expect(cartReminderKey(day(10, { first: 9 }), now)).toBeNull();
    expect(cartReminderKey(row(), now)).toBe('cartReminder');
  });
  describe('owner decision 24/12/2026: the shop chooses how many reminders a silence gets', () => {
    const silent = (customerH: number, sent: { first?: number; second?: number; last?: number } = {}) => ({
      ...row({ customerMin: customerH * 60, lastMin: 60 }),
      context: {
        cart: { items: 1, recapShownAt: ago(customerH * 60 - 1).toISOString(), orderId: null },
        lastSystemTextAt: {
          ...(sent.first ? { cartReminder: ago(sent.first * 60).toISOString() } : {}),
          ...(sent.second ? { cartReminderSecond: ago(sent.second * 60).toISOString() } : {}),
          ...(sent.last ? { cartReminderLast: ago(sent.last * 60).toISOString() } : {}),
        },
      },
    });
    it('none (0): never due, at 1 h, 6 h or 23 h', () => {
      expect(cartReminderKey(row(), now, 0)).toBeNull();
      expect(cartReminderKey(silent(6.5, { first: 5 }), now, 0)).toBeNull();
      expect(cartReminderKey(silent(23, { first: 21.9 }), now, 0)).toBeNull();
      expect(cartReminderDue(row(), now, 0)).toBe(false);
    });
    it('one: the first only — nothing at 6 h or 23 h', () => {
      expect(cartReminderKey(row(), now, 1)).toBe('cartReminder');
      expect(cartReminderKey(silent(6.5, { first: 5 }), now, 1)).toBeNull();
      expect(cartReminderKey(silent(23, { first: 21.9 }), now, 1)).toBeNull();
    });
    it('two: the first and the last — nothing at 6 h', () => {
      expect(cartReminderKey(row(), now, 2)).toBe('cartReminder');
      expect(cartReminderKey(silent(6.5, { first: 5 }), now, 2)).toBeNull();
      expect(cartReminderKey(silent(23, { first: 21.9 }), now, 2)).toBe('cartReminderLast');
    });
    it('three: the one in between, 6 h to 8 h after the last message, once, only after the first', () => {
      expect(cartReminderKey(silent(6.5, { first: 5 }), now, 3)).toBe('cartReminderSecond');
      expect(cartReminderKey(silent(7.9, { first: 6 }), now, 3)).toBe('cartReminderSecond');
      expect(cartReminderKey(silent(6.5), now, 3)).toBeNull(); // no first reminder of this silence
      expect(cartReminderKey(silent(6.5, { first: 5, second: 0.2 }), now, 3)).toBeNull(); // already sent
      expect(cartReminderKey(silent(5.5, { first: 4 }), now, 3)).toBeNull(); // too early
      expect(cartReminderKey(silent(9, { first: 8 }), now, 3)).toBeNull(); // too late
      expect(cartReminderKey(silent(23, { first: 21.9, second: 16 }), now, 3)).toBe('cartReminderLast');
      // the last one still leaves when the one in between could not (the shop had no credits at 6 h)
      expect(cartReminderKey(silent(23, { first: 21.9 }), now, 3)).toBe('cartReminderLast');
    });
    it('no reminder is ever due at or after 24 h, whatever the number', () => {
      for (const count of [1, 2, 3]) {
        expect(cartReminderKey(silent(23.6, { first: 22 }), now, count)).toBeNull();
        expect(cartReminderKey(silent(24, { first: 22.5 }), now, count)).toBeNull();
        expect(cartReminderKey(silent(30, { first: 28 }), now, count)).toBeNull();
      }
    });
  });

  describe('owner decision 24/12/2026: how the shops pay (platform setting `cart_reminders`)', () => {
    it('no row or a broken value ⇒ 1 credit per reminder, every plan', () => {
      expect(cartRemindersPolicyOf(undefined)).toEqual({ creditsPerReminder: 1, planOnly: false });
      expect(cartRemindersPolicyOf({ creditsPerReminder: -1, planOnly: false })).toEqual({ creditsPerReminder: 1, planOnly: false });
      expect(cartRemindersPolicyOf({ creditsPerReminder: 1.5, planOnly: false })).toEqual({ creditsPerReminder: 1, planOnly: false });
      expect(cartRemindersPolicyOf({ creditsPerReminder: 0, planOnly: true })).toEqual({ creditsPerReminder: 0, planOnly: true });
    });
    it('what a shop is held to: included on every plan unless reserved, then only with the feature', () => {
      expect(cartRemindersInfoOf({ creditsPerReminder: 2, planOnly: false }, [])).toEqual({ creditsPerReminder: 2, planOnly: false, included: true });
      expect(cartRemindersInfoOf({ creditsPerReminder: 2, planOnly: true }, ['couriers'])).toEqual({ creditsPerReminder: 2, planOnly: true, included: false });
      expect(cartRemindersInfoOf({ creditsPerReminder: 0, planOnly: true }, ['couriers', 'cart_reminders'])).toEqual({ creditsPerReminder: 0, planOnly: true, included: true });
    });
  });
});
