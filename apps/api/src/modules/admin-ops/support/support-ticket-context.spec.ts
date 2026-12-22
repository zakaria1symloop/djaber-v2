// Houssem open point 50 (22/12): the language of the shop owner is written into the ticket's context at its creation
// (contact form and « Nouveau ticket » of support); the ADM-12 composer inserts canned replies in it.
import { contextText, ticketContext } from './support-ticket.service';

describe('ticket context (HELP-03 / ADM-12)', () => {
  it('keeps what the contact form sent and adds the language of the shop owner', () => {
    expect(ticketContext({ workspace: 'Dar El Kendil', plan: 'pro', page: '/channels' }, 'en')).toEqual({ workspace: 'Dar El Kendil', plan: 'pro', page: '/channels', locale: 'en' });
    expect(ticketContext({}, 'ar')).toEqual({ locale: 'ar' });
    // a ticket opened by support has no form context
    expect(ticketContext(undefined, 'en')).toEqual({ locale: 'en' });
  });

  it('falls back to French when the owner has no known language', () => {
    expect(ticketContext({ page: '/help' }, null)).toEqual({ page: '/help', locale: 'fr' });
    expect(ticketContext({}, undefined).locale).toBe('fr');
    expect(ticketContext({}, 'de').locale).toBe('fr');
    expect(ticketContext({}, '').locale).toBe('fr');
  });

  it('the language is the server’s: a value sent by the form is replaced', () => {
    expect(ticketContext({ locale: 'en', page: '/help' }, 'ar')).toEqual({ locale: 'ar', page: '/help' });
    expect(ticketContext({ locale: 'xx' }, null)).toEqual({ locale: 'fr' });
  });

  it('the context message of the thread lists what the merchant attached, never the language nor an empty line', () => {
    expect(contextText({ workspace: 'Dar El Kendil', plan: '', page: '/channels', locale: 'en' })).toBe('workspace: Dar El Kendil\npage: /channels');
    expect(contextText(ticketContext({}, 'en'))).toBe('');
  });
});
