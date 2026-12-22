// What an error message shows of its params (11-error-catalogue): days and instants as the screens write them, quantities
// with their thousands separator. The `params` of the envelope keep the stored values.
import { ERROR_MESSAGES, formatMessage } from '@djaber/shared';
import { NUMBER_PARAMS, readableDates, readableParams } from './app-exception.filter';

describe('error messages — readable params', () => {
  it('a day and an instant read as on the screens, in the reader\'s language (SALES-CASH-10; workflow test 22/12 ADW-013)', () => {
    expect(readableDates({ date: '2026-11-01' }, 'fr')).toEqual({ date: '01 nov. 2026' });
    const at = readableParams({ at: '2027-01-21T10:22:47.109Z' }, 'fr').at as string;
    expect(at).toBe('21 janv. 2027');
    expect(formatMessage(ERROR_MESSAGES.fr.WORKSPACE_DELETION_SCHEDULED!, readableParams({ at: '2027-01-21T10:22:47.109Z' }, 'fr'), 'fr')).toBe("Suppression programmée le 21 janv. 2027 : annulez-la d'abord.");
    expect(formatMessage(ERROR_MESSAGES.en.ACCOUNT_DELETION_PENDING!, readableParams({ scheduledAt: '2027-01-21T10:22:47.109Z' }, 'en'), 'en')).not.toMatch(/T\d{2}:\d{2}/);
    // an empty or unknown value is left as it is
    expect(readableParams({ at: '' }, 'fr')).toEqual({ at: '' });
  });

  it('a quantity of 1 000 or more carries its separator (workflow test 22/12 ADW-009)', () => {
    expect(formatMessage(ERROR_MESSAGES.fr.ADMIN_CREDIT_GRANT_LIMIT!, readableParams({ max: 1000 }, 'fr'), 'fr')).toMatch(/^Geste limité à 1\s000 crédits pour votre rôle\.$/u);
    expect(String(readableParams({ max: 1000 }, 'fr').max)).toMatch(/^1\s000$/u);
    expect(readableParams({ max: 999, limit: 3 }, 'fr')).toEqual({ max: 999, limit: 3 });
    // a text (« 10 Mo ») and a param that is no quantity are never touched
    expect(readableParams({ max: '10 Mo', row: 1250, count: 1200 }, 'fr')).toEqual({ max: '10 Mo', row: 1250, count: 1200 });
  });

  it('no message picks a plural form from a quantity that is formatted (the form would be lost)', () => {
    const bad: string[] = [];
    for (const [locale, messages] of Object.entries(ERROR_MESSAGES)) for (const [code, text] of Object.entries(messages)) for (const p of NUMBER_PARAMS) if (new RegExp(`\\{\\s*${p}\\s*,\\s*plural`).test(text)) bad.push(`${locale}.${code}.${p}`);
    expect(bad).toEqual([]);
  });
});
