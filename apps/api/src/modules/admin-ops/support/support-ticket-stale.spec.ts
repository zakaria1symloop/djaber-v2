// Fix 22/12 (run of 22/12, SUP-013 / SUP-001): the rule that refuses an answer written on a stale sheet, and the
// acknowledgement e-mail « #T-n reçu » of a new ticket (10 FL-18 step 2) in the three languages.
import { renderMail } from '../../../core/mail/templates';
import { isStaleAnswer, ticketRetryAfter, TICKETS_PER_HOUR_MAX } from './support-ticket.service';

describe('isStaleAnswer (04 §11: the second member is told, nothing is posted)', () => {
  it('a public answer is stale when the ticket is resolved and the sheet does not show it', () => {
    expect(isStaleAnswer({ expectedStatus: 'open' }, 'resolved')).toBe(true);
    expect(isStaleAnswer({ expectedStatus: 'pending_customer', isInternal: false }, 'resolved')).toBe(true);
  });
  it('it is not stale when the member sees the ticket resolved and chooses to answer it', () => {
    expect(isStaleAnswer({ expectedStatus: 'resolved' }, 'resolved')).toBe(false);
    expect(isStaleAnswer({ expectedStatus: 'open' }, 'open')).toBe(false);
  });
  it('another change of status refuses nothing: the merchant answered, or a colleague answered first (two answers at once are both kept)', () => {
    expect(isStaleAnswer({ expectedStatus: 'pending_customer' }, 'open')).toBe(false);
    expect(isStaleAnswer({ expectedStatus: 'open' }, 'pending_customer')).toBe(false);
    expect(isStaleAnswer({ expectedStatus: 'resolved' }, 'open')).toBe(false);
  });
  it('an internal note is never stale, and an answer sent without the status seen is not checked', () => {
    expect(isStaleAnswer({ expectedStatus: 'open', isInternal: true }, 'resolved')).toBe(false);
    expect(isStaleAnswer({}, 'resolved')).toBe(false);
    expect(isStaleAnswer({ isInternal: false }, 'closed')).toBe(false);
  });
});

describe('ticketRetryAfter (10 FL-18 F-5: more than 10 tickets an hour from one shop)', () => {
  const now = new Date('2026-12-22T12:00:00.000Z');
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  it('the limit is ten', () => expect(TICKETS_PER_HOUR_MAX).toBe(10));
  it('up to nine tickets in the hour: the shop may open one more', () => {
    expect(ticketRetryAfter([], now)).toBeNull();
    expect(ticketRetryAfter(Array.from({ length: 9 }, (_, i) => ago(i + 1)), now)).toBeNull();
  });
  it('ten in the hour: refused, with the seconds until the oldest of the ten is an hour old', () => {
    const ten = Array.from({ length: 10 }, (_, i) => ago(i + 1)); // the oldest was opened 10 minutes ago
    expect(ticketRetryAfter(ten, now)).toBe(50 * 60);
  });
  it('tickets older than an hour do not count', () => {
    expect(ticketRetryAfter([...Array.from({ length: 9 }, (_, i) => ago(i + 1)), ago(61), ago(90)], now)).toBeNull();
  });
  it('more than ten: the wait follows the tenth most recent, and is never zero', () => {
    const many = [...Array.from({ length: 10 }, () => ago(59.999)), ago(59.9999)];
    expect(ticketRetryAfter(many, now)).toBe(1);
    const twelve = Array.from({ length: 12 }, (_, i) => ago(i * 2)); // 0, 2, … 22 minutes ago: the tenth is 18 minutes old
    expect(ticketRetryAfter(twelve, now)).toBe(42 * 60);
  });
});

describe('mail « support/ticket-received »', () => {
  const params = { number: 'T-2026-00042', subject: 'Page Facebook muette', dueAt: '2026-12-22T10:30:00.000Z', url: 'https://app.example/help/tickets/abc' };
  it('French: « #T-n reçu », the subject of the ticket, the date of the first answer in Algiers time, the link', () => {
    const m = renderMail('support/ticket-received', 'fr', params);
    expect(m.subject).toBe('#T-2026-00042 reçu — Page Facebook muette');
    expect(m.text).toContain('« Page Facebook muette » (n° T-2026-00042)');
    expect(m.text).toMatch(/Première réponse prévue avant le 22 déc\. 2026.{1,3}11:30/);
    expect(m.text).toContain('Suivre ma demande: https://app.example/help/tickets/abc');
    expect(m.html).toContain('dir="ltr"');
  });
  it('Arabic is right to left, English is English; no placeholder is left in any of the three', () => {
    const ar = renderMail('support/ticket-received', 'ar', params);
    expect(ar.html).toContain('dir="rtl"');
    expect(ar.subject).toContain('#T-2026-00042');
    const en = renderMail('support/ticket-received', 'en', params);
    expect(en.subject).toBe('#T-2026-00042 received — Page Facebook muette');
    for (const m of [ar, en, renderMail('support/ticket-received', 'fr', params)]) expect(`${m.subject} ${m.text}`).not.toMatch(/[{}]/);
  });
  it('a subject with HTML is escaped in the page', () => {
    expect(renderMail('support/ticket-received', 'fr', { ...params, subject: '<b>x</b>' }).html).toContain('&lt;b&gt;x&lt;/b&gt;');
  });
});
