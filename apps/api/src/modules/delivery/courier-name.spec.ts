// PV-DJABER-03 D7 — the name of a delivery company as the customer reads it: the shop's « Nom affiché », else the public name.
import { customerCourierAccountName, customerCourierName } from './courier-name';

describe('customerCourierName — the one rule of every text a customer reads', () => {
  it('the « Nom affiché » of the courier account wins (a Guepex account shown as « Yalidine »)', () => {
    expect(customerCourierName({ provider: 'yalidine', courierAccount: { displayName: 'Yalidine' } })).toBe('Yalidine');
    expect(customerCourierName({ provider: 'ecotrack', courierAccount: { displayName: '  DHD Livraison ' } })).toBe('DHD Livraison');
    expect(customerCourierAccountName({ provider: 'zrexpress', displayName: 'ZR Express Sétif' })).toBe('ZR Express Sétif');
  });
  it('no account, or an empty name ⇒ the company’s public name, never its code', () => {
    expect(customerCourierName({ provider: 'zrexpress' })).toBe('ZR Express');
    expect(customerCourierName({ provider: 'zrexpress', courierAccount: null })).toBe('ZR Express');
    expect(customerCourierName({ provider: 'ecotrack', courierAccount: { displayName: '   ' } })).toBe('EcoTrack');
    expect(customerCourierAccountName({ provider: 'yalidine', displayName: null })).toBe('Yalidine');
  });
  it('the shop’s own delivery is said in the reader’s language', () => {
    expect(customerCourierName({ provider: 'manual' }, 'fr')).toBe('Livraison propre');
    expect(customerCourierName({ provider: 'manual' }, 'ar')).not.toBe(customerCourierName({ provider: 'manual' }, 'fr'));
    expect(customerCourierName({ provider: 'manual' }, 'ar')).toMatch(/\p{Script=Arabic}/u);
  });
});
