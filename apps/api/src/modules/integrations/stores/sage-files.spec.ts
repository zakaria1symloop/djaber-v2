// CDC §8.4 — docs/specs/16-store-connectors.md §8
import { AppException } from '../../../core/errors/app.exception';
import { numberOf, readArticles, toUtf8, writeSageOrders, type SageLine } from './sage-files';

const read = (s: string | Buffer, name = 'articles.csv') => readArticles(Buffer.isBuffer(s) ? s : Buffer.from(s, 'utf8'), name, 'text/csv');

describe('Sage article file', () => {
  it('reads the columns by their usual names', () => {
    const [a, b] = read('Référence;Désignation;Prix de vente;Stock réel\nA1;Chaise;1 250,00;12\nA2;Table;8.500,50;-2\n');
    expect(a).toMatchObject({ id: 'A1', sku: 'A1', name: 'Chaise', price: 1250, stock: 12 });
    expect(b).toMatchObject({ price: 8501, stock: -2 });
  });
  it('reads the Windows code page and a .txt with tabs', () => {
    const buf = Buffer.from('Référence\tDésignation\tQté\nA1\tCafé moulu\t3\n', 'latin1');
    expect(toUtf8(buf).toString('utf8')).toContain('Café');
    expect(read(buf, 'export.TXT')[0]).toMatchObject({ name: 'Café moulu', stock: 3, price: 0 });
  });
  it('without a quantity column the stock is left alone', () => expect(read('ref;designation\nA;B\n')[0]!.stock).toBeNull());
  it('the last line of a repeated reference wins, a line without one is skipped', () => {
    const list = read('ref;designation;stock\nA;Un;1\n;Vide;4\nA;Deux;2\n');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'Deux', stock: 2 });
  });
  it.each([['no reference column', 'nom;stock\nA;1\n'], ['no line', 'reference;designation\n'], ['nothing', '']])('refuses %s', (_n, s) => {
    expect(() => read(s)).toThrow(AppException);
  });
  it.each([['1 250,00', 1250], ['1,250.5', 1250.5], ['12 500 DA', 12500], ['-3', -3], ['abc', null], ['', null]])('number %s → %s', (raw, n) => expect(numberOf(raw as string)).toBe(n));
});

it('orders file: BOM, semicolons, quotes, no formula', () => {
  const line: SageLine = { type: 'BC', number: 'CMD-1', date: '2026-12-28', client: '=cmd()', phone: '0555123456', address: 'Rue 1; "B"', commune: 'Kouba', wilaya: 'Alger', sku: 'A1', name: 'Chaise', quantity: 2, unitPrice: 100, total: 200, shipping: 400, orderTotal: 600, status: 'Confirmée' };
  const out = writeSageOrders([line]);
  expect(out.startsWith('\ufeffType;N° pièce;')).toBe(true);
  expect(out).toContain('"Rue 1; ""B"""');
  expect(out).not.toMatch(/;=cmd/);
  expect(out.trim().split('\r\n')).toHaveLength(2);
});
