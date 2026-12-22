// Houssem open point 50 (22/12): canned replies are inserted in the language of the ticket's shop owner.
import { describe, expect, it } from 'vitest';
import { cannedBody, ticketReplyLocale, ticketStoredLocale } from './ticket-locale';

const reply = { body: { fr: 'Reconnectez Google Sheets.', ar: 'أعد ربط Google Sheets.', en: 'Reconnect Google Sheets.' } };

describe('language of a ticket (ADM-12 composer)', () => {
  it('reads the language the API wrote into the context of the ticket', () => {
    expect(ticketReplyLocale({ page: '/channels', locale: 'en' })).toBe('en');
    expect(ticketReplyLocale({ locale: 'ar' })).toBe('ar');
    expect(ticketReplyLocale({ locale: 'fr' })).toBe('fr');
    expect(ticketStoredLocale({ locale: 'en' })).toBe('en');
  });

  it('falls back to French for a ticket without a language or with an unknown one', () => {
    expect(ticketReplyLocale({ page: '/channels' })).toBe('fr');
    expect(ticketReplyLocale({})).toBe('fr');
    expect(ticketReplyLocale(null)).toBe('fr');
    expect(ticketReplyLocale(undefined)).toBe('fr');
    expect(ticketReplyLocale({ locale: 'de' })).toBe('fr');
    expect(ticketReplyLocale({ locale: '' })).toBe('fr');
    // the screen can tell « stored » from « default »
    expect(ticketStoredLocale({ page: '/channels' })).toBeNull();
    expect(ticketStoredLocale({ locale: 'EN' })).toBeNull();
  });

  it('inserts the text of the canned reply in the language of the ticket', () => {
    expect(cannedBody(reply, 'en')).toBe('Reconnect Google Sheets.');
    expect(cannedBody(reply, 'ar')).toBe('أعد ربط Google Sheets.');
    expect(cannedBody(reply, 'fr')).toBe('Reconnectez Google Sheets.');
    expect(cannedBody(reply, ticketReplyLocale({ locale: 'en' }))).toBe('Reconnect Google Sheets.');
  });

  it('a canned reply left empty in that language is inserted in French, never as an empty text', () => {
    expect(cannedBody({ body: { fr: 'Bonjour', ar: '', en: '   ' } }, 'en')).toBe('Bonjour');
    expect(cannedBody({ body: { fr: 'Bonjour', ar: '', en: '' } }, 'ar')).toBe('Bonjour');
    expect(cannedBody({ body: { fr: 'Bonjour' } as never }, 'en')).toBe('Bonjour');
  });
});
