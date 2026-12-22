// Run of 22/12 (workflow cases PFS-007, PFS-006): the refusal of a write during a maintenance read « Maintenance en cours
// jusqu'à 2026-12-22T14:11:00.000Z : lecture seule. » — in the toast of the web app and in the text sent to a phone.
// The message writes the end of the window as the screens do (day + hour, Africa/Algiers, Latin digits — CLAUDE.md rule 11);
// `params.until` of the envelope keeps the ISO instant for the clients (web banner, mobile `maintenanceProvider`).
import { ERROR_MESSAGES, formatMessage } from '@djaber/shared';
import { INSTANT_PARAMS, readableParams } from './app-exception.filter';

const until = '2026-12-22T14:11:00.000Z'; // 15:11 in Algiers (UTC+1, no daylight saving)

describe('MAINTENANCE_MODE: the end of the window in words', () => {
  it.each(['fr', 'ar', 'en'] as const)('%s: day and hour of Algiers, never the raw instant', (locale) => {
    const text = formatMessage(ERROR_MESSAGES[locale].MAINTENANCE_MODE!, readableParams({ until }, locale), locale);
    expect(text).not.toMatch(/T\d{2}:\d{2}:\d{2}|\.\d{3}Z/);
    expect(text).toContain('15:11');
    expect(text).toContain('2026');
    expect(text).toMatch(/22/);
    expect(text).not.toMatch(/[٠-٩]/); // Latin digits in Arabic too
  });

  it('French: the sentence of the catalogue with the readable date', () => {
    expect(formatMessage(ERROR_MESSAGES.fr.MAINTENANCE_MODE!, readableParams({ until }, 'fr'), 'fr')).toBe("Maintenance en cours jusqu'à 22 déc. 2026 15:11 : lecture seule.");
  });

  it('a window that crosses midnight in Algiers shows the day of Algiers', () => {
    expect(String(readableParams({ until: '2026-12-22T23:30:00.000Z' }, 'fr').until)).toBe('23 déc. 2026 00:30');
  });

  it('an empty or unreadable end is left as it is; other params are not touched', () => {
    expect(readableParams({ until: '' }, 'fr')).toEqual({ until: '' });
    expect(readableParams({ until: 'bientôt', count: 3 }, 'fr')).toEqual({ until: 'bientôt', count: 3 });
    expect([...INSTANT_PARAMS]).toEqual(['until']);
  });
});
