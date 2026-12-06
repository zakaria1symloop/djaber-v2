// UX-145 (03/12): the shop panel said « Chargily (CIB / Edahabia) » (the shop's last payment, a card payment) for a subscription paid by
// hand — « Manual » in the subscriptions list, « paiement manuel » on the merchant's page.
import { subscriptionMethod } from './workspaces.service';

describe('subscriptionMethod (admin shop panel)', () => {
  it('the subscription says how it is paid', () => {
    expect(subscriptionMethod('manual', null)).toBe('manual');
    expect(subscriptionMethod('chargily', null)).toBe('chargily');
    expect(subscriptionMethod('none', { provider: 'chargily', raw: {} })).toBeNull();
  });
  it('a manual subscription names the manual method of its own last payment, never a card payment', () => {
    expect(subscriptionMethod('manual', { provider: 'manual', raw: { manual: { method: 'manual_ccp' } } })).toBe('manual_ccp');
    expect(subscriptionMethod('manual', { provider: 'chargily', raw: {} })).toBe('manual');
  });
});
