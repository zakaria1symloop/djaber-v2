// OPS-06 / 06 §8 `GET /status/unsubscribe/:token` (fix 22/12, workflow case OPS-006): every e-mail sent to a subscriber of the
// status page carries its unsubscribe link, in the text part and in the HTML part, in the three languages.
import { renderMail } from './index';

const base = { title: 'Réponses IA retardées', status: 'En cours', body: 'Nous enquêtons.', url: 'https://djaber.ai/fr/status' };
const unsubscribeUrl = 'https://djaber.ai/fr/status/unsubscribe/01a2.abcdef0123456789abcdef0123456789';

describe('mail template status/incident', () => {
  it.each([
    ['fr', 'se désabonner'],
    ['ar', 'إلغاء الاشتراك'],
    ['en', 'unsubscribe'],
  ])('%s: the unsubscribe link is in the text and in the HTML', (locale, word) => {
    const mail = renderMail('status/incident', locale, { ...base, unsubscribeUrl });
    expect(mail.text).toContain(unsubscribeUrl);
    expect(mail.text.toLowerCase()).toContain(word);
    expect(mail.text.trim().split('\n').pop()).toContain(unsubscribeUrl); // last line of the text part
    expect(mail.html).toContain(`href="${unsubscribeUrl}"`);
    expect(mail.html.toLowerCase()).toContain(word);
    // the link to the status page stays the main button
    expect(mail.html).toContain(`href="${base.url}"`);
  });

  it('Arabic is drawn right-to-left', () => {
    expect(renderMail('status/incident', 'ar', { ...base, unsubscribeUrl }).html).toContain('dir="rtl"');
  });

  it('no link given ⇒ no empty line and no dead link', () => {
    const mail = renderMail('status/incident', 'fr', base);
    expect(mail.text).not.toMatch(/désabonner/i);
    expect(mail.html).not.toMatch(/désabonner/i);
  });

  it('a template without a list footer ignores the parameter', () => {
    const mail = renderMail('status/subscribe-confirm', 'fr', { url: 'https://djaber.ai/fr/status/confirm/x', unsubscribeUrl });
    expect(mail.html).not.toContain(unsubscribeUrl);
    expect(mail.text).not.toContain(unsubscribeUrl);
  });
});
