import { Prisma } from '@djaber/db';
import { redact } from './audit.service';

describe('redact (audit values)', () => {
  it('PV3-1 (10/12): a Prisma Decimal is stored as its number text — walked into, its functions made the audit write fail', () => {
    const out = redact({ inputPricePerM: new Prisma.Decimal('0.15'), nested: { outputPricePerM: new Prisma.Decimal(5) } });
    expect(out).toEqual({ inputPricePerM: '0.15', nested: { outputPricePerM: '5' } });
    expect(() => JSON.stringify(out)).not.toThrow();
  });
  it('leaves out functions and undefined values, writes a bigint as text and a date as ISO', () => {
    expect(redact({ a: 1, gone: undefined, fn: () => 1, big: 12n, at: new Date('2026-12-10T10:00:00.000Z'), nothing: null })).toEqual({ a: 1, big: '12', at: '2026-12-10T10:00:00.000Z', nothing: null });
  });
  it('still hides secret-looking keys and cuts long lists', () => {
    expect(redact({ apiToken: 'x', password: 'y', list: Array.from({ length: 60 }, (_, i) => i) })).toMatchObject({ apiToken: '[redacted]', password: '[redacted]' });
    expect((redact(Array.from({ length: 60 }, (_, i) => i)) as unknown[]).length).toBe(50);
  });
});
