import { describe, expect, it } from 'vitest';
import { accountsTile } from './overview-logic';

const num = (n: number) => new Intl.NumberFormat('fr-FR').format(n).replace(/[\u202f\u00a0]/g, ' ');

describe('admin overview — tile « comptes marchands » (ADM-01 users)', () => {
  it('draws the total of the answer and gives the new accounts of the period to the sub-line', () => {
    expect(accountsTile({ users: { total: 414, newInPeriod: 12 } }, num)).toEqual({ value: '414', newInPeriod: 12 });
  });

  it('writes thousands the French way and keeps a zero', () => {
    expect(accountsTile({ users: { total: 12500, newInPeriod: 0 } }, num)).toEqual({ value: '12 500', newInPeriod: 0 });
    expect(accountsTile({ users: { total: 0, newInPeriod: 0 } }, num)).toEqual({ value: '0', newInPeriod: 0 });
  });

  it('draws « — » and no sub-line while there is no answer (first load, or another period being read)', () => {
    expect(accountsTile(undefined, num)).toEqual({ value: '—', newInPeriod: null });
  });
});
