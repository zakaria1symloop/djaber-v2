import { localFileName } from './export-file-name';

describe('localFileName (UX-141)', () => {
  it('names the file in the language of the export', () => {
    expect(localFileName('commandes-2026-12-03', 'fr')).toBe('commandes-2026-12-03');
    expect(localFileName('commandes-2026-12-03', 'en')).toBe('orders-2026-12-03');
    expect(localFileName('commandes-2026-12-03', 'ar')).toBe('الطلبات-2026-12-03');
    expect(localFileName('mouvements-2026-12-03', 'en')).toBe('stock-movements-2026-12-03');
    expect(localFileName('caisse-debut-2026-12-03', 'en')).toBe('cash-start-2026-12-03');
  });
  it('keeps a stem it does not know (ZR file, report keys)', () => {
    expect(localFileName('zr-express-2026-12-03', 'en')).toBe('zr-express-2026-12-03');
    expect(localFileName('top-products-2026-12-01_2026-12-03', 'ar')).toBe('top-products-2026-12-01_2026-12-03');
  });
});
