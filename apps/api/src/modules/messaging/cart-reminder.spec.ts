// PV-DJABER-01 D4 / CDC §6.3.1: the 1 h reminder rule.
import { cartReminderDue } from './cart-reminder.service';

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
});
