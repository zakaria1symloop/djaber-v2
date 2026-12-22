// PV-DJABER-03 D6 / D9 — when the delivery-company question is asked, which companies are named, and the cheapest one of a home delivery.
import { cachedPrice, cheapestApplies, cheapestCourier, courierCompanies, courierQuestionApplies, courierQuestionFor, type ChoiceAccount } from './courier-choice';

const account = (id: string, displayName: string, over: Partial<ChoiceAccount> = {}): ChoiceAccount => ({ id, provider: 'ecotrack', displayName, isDefault: false, createdAt: new Date(`2026-01-0${id.length}T00:00:00Z`), ...over });
const yal = account('a', 'Yalidine', { provider: 'yalidine' });
const zr = account('bb', 'ZR Express', { provider: 'zrexpress' });
const dhd = account('ccc', 'DHD');
const rate = (courierAccountId: string, homePrice: number | null, stopdeskPrice: number | null) => ({ courierAccountId, homePrice, stopdeskPrice });

describe('the shop option `courierQuestion` by delivery mode (D9)', () => {
  it('« office » (the default): asked for a delivery to an office, a home delivery takes the cheapest company', () => {
    expect(courierQuestionApplies('office', true)).toBe(true);
    expect(courierQuestionApplies('office', false)).toBe(false);
    expect(cheapestApplies('office', false)).toBe(true);
    expect(cheapestApplies('office', true)).toBe(false);
  });
  it('« always »: asked for every order, nothing is taken for the customer', () => {
    expect(courierQuestionApplies('always', true)).toBe(true);
    expect(courierQuestionApplies('always', false)).toBe(true);
    expect(cheapestApplies('always', false)).toBe(false);
  });
  it('« off »: never asked, nothing recorded', () => {
    expect(courierQuestionApplies('off', true)).toBe(false);
    expect(courierQuestionApplies('off', false)).toBe(false);
    expect(cheapestApplies('off', false)).toBe(false);
  });
});

describe('the companies the customer is asked to choose from', () => {
  it('the question needs two companies or more that serve the mode', () => {
    expect(courierQuestionFor('office', true, courierCompanies([yal, zr], [], true))).toEqual([{ id: 'a', name: 'Yalidine' }, { id: 'bb', name: 'ZR Express' }]);
    expect(courierQuestionFor('office', true, courierCompanies([yal], [], true))).toEqual([]);
    expect(courierQuestionFor('office', false, courierCompanies([yal, zr], [], false))).toEqual([]);
    expect(courierQuestionFor('off', true, courierCompanies([yal, zr], [], true))).toEqual([]);
    expect(courierQuestionFor('always', false, courierCompanies([yal, zr], [], false))).toHaveLength(2);
  });
  it('named by the « Nom affiché » (D7), the default account first, then the oldest', () => {
    expect(courierCompanies([dhd, zr, yal], [], true).map((c) => c.name)).toEqual(['Yalidine', 'ZR Express', 'DHD']);
    expect(courierCompanies([yal, zr, { ...dhd, isDefault: true }], [], true).map((c) => c.name)).toEqual(['DHD', 'Yalidine', 'ZR Express']);
  });
  it('a company whose price list has no price for the mode in this wilaya is left out; one without a price list is kept', () => {
    const rates = [rate('a', 600, null), rate('bb', 700, 400)];
    expect(courierCompanies([yal, zr, dhd], rates, true).map((c) => c.name)).toEqual(['ZR Express', 'DHD']);
    expect(courierCompanies([yal, zr, dhd], rates, false).map((c) => c.name)).toEqual(['Yalidine', 'ZR Express', 'DHD']);
    // « home 0 DA, pickup 10 DA » is the courier's way of writing a wilaya it does not serve
    expect(courierCompanies([yal, zr], [rate('a', 0, 10)], true).map((c) => c.name)).toEqual(['ZR Express']);
    expect(cachedPrice(rate('a', 0, 10), true)).toBeNull();
    expect(cachedPrice(rate('a', 500, 0), true)).toBeNull();
    expect(cachedPrice(rate('a', 500, 350), true)).toBe(350);
  });
  it('two accounts shown under the same name are one company for the customer', () => {
    const second = account('dddd', ' yalidine ', { provider: 'yalidine' });
    expect(courierCompanies([yal, second, zr], [], true)).toEqual([{ id: 'a', name: 'Yalidine' }, { id: 'bb', name: 'ZR Express' }]);
    expect(courierQuestionFor('always', true, courierCompanies([yal, second], [], true))).toEqual([]);
  });
});

describe('cheapestCourier — the company of a home delivery (D9), from the couriers’ own prices only', () => {
  it('the lowest home price of the wilaya', () => {
    expect(cheapestCourier([yal, zr, dhd], [rate('a', 650, 400), rate('bb', 500, 450), rate('ccc', 700, 300)])?.id).toBe('bb');
  });
  it('equal prices ⇒ the default account, else the oldest', () => {
    expect(cheapestCourier([yal, zr], [rate('a', 500, null), rate('bb', 500, null)])?.id).toBe('a');
    expect(cheapestCourier([yal, { ...zr, isDefault: true }], [rate('a', 500, null), rate('bb', 500, null)])?.id).toBe('bb');
  });
  it('a company that does not serve the wilaya is not compared', () => {
    expect(cheapestCourier([yal, zr, dhd], [rate('a', null, null), rate('bb', 800, 450), rate('ccc', 700, 300)])?.id).toBe('ccc');
  });
  it('nothing is recorded when it is not certain: one account, a price list never fetched, one company left', () => {
    expect(cheapestCourier([yal], [rate('a', 500, 300)])).toBeNull();
    expect(cheapestCourier([yal, zr], [rate('a', 500, 300)])).toBeNull();
    expect(cheapestCourier([yal, zr], [])).toBeNull();
    expect(cheapestCourier([yal, zr], [rate('a', 500, 300), rate('bb', 0, 10)])).toBeNull();
  });
});
