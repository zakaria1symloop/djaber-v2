// PV-DJABER-02 D5 (CDC §12.1, §2.3): the review question after delivery — the rating a customer message gives, the buttons sent to Meta.
import { getMessages, pageReviewUrl } from '@djaber/shared';
import { pageReviewInvite, ratingOf, reviewButtons } from './order-review.service';
import { OutboundSendService } from './outbound-send.service';

const ORDER = '01a1c5a8-9952-730e-8521-40c9e3c81a52';
const msg = (text: string | null, quickReply?: string) => ({ text, payload: quickReply ? { quickReply } : null }) as never;

describe('order review (D5)', () => {
  it('five buttons « 1 ⭐ » … « 5 ⭐ », each with the order and its rating', () => {
    expect(reviewButtons(ORDER).map((b) => b.title)).toEqual(['1 ⭐', '2 ⭐', '3 ⭐', '4 ⭐', '5 ⭐']);
    expect(reviewButtons(ORDER)[3]!.payload).toBe(`REVIEW:${ORDER}:4`);
  });
  it('a tap on a button, or a bare 1–5 (Latin or Arabic digit), is a rating', () => {
    expect(ratingOf(msg('4 ⭐', `REVIEW:${ORDER}:4`))).toEqual({ orderId: ORDER, rating: 4 });
    expect(ratingOf(msg('5'))).toEqual({ orderId: null, rating: 5 });
    expect(ratingOf(msg(' ٣ '))).toEqual({ orderId: null, rating: 3 });
    expect(ratingOf(msg('4/5'))).toEqual({ orderId: null, rating: 4 });
    expect(ratingOf(msg('2 sur 5'))).toEqual({ orderId: null, rating: 2 });
  });
  it('QA 09/12 E1: a rating word before the digit, stars alone, « 4 نجوم » are ratings too', () => {
    for (const [t, r] of [['تقييم ٤', 4], ['تقييمي 5', 5], ['note 3', 3], ['Note : 4/5', 4], ['je donne 5', 5], ['rating 2', 2], ['4 نجوم', 4], ['5 étoiles', 5], ['⭐⭐⭐⭐', 4], ['★★', 2], ['3.', 3]] as const)
      expect([t, ratingOf(msg(t))]).toEqual([t, { orderId: null, rating: r }]);
  });
  it('anything else is no rating (a quantity, a phone, 0 or 6, a sentence)', () => {
    for (const t of ['6', '0', '10', '0555123456', 'ندي 4', 'je veux 4 pièces', 'merci', '', 'تقييم 6', '⭐⭐⭐⭐⭐⭐', 'note 4 pièces']) expect([t, ratingOf(msg(t))]).toEqual([t, null]);
    expect(ratingOf(msg('4', 'ORDER:' + ORDER))).toEqual({ orderId: null, rating: 4 });
  });
  it('the stored buttons go to Meta as quick replies under the text', () => {
    const parts = OutboundSendService.partsOf({ text: 'Notez de 1 à 5', attachments: [], type: 'text', payload: { templateKey: 'reviewAsk', quickReplyButtons: reviewButtons(ORDER) } } as never);
    expect(parts).toEqual([{ kind: 'text', text: 'Notez de 1 à 5', quickReplies: reviewButtons(ORDER) }]);
    expect(OutboundSendService.partsOf({ text: 'Bonjour', attachments: [], type: 'text', payload: null } as never)).toEqual([{ kind: 'text', text: 'Bonjour' }]);
  });
});

// PV-DJABER-04 point 3 (24/12, built 29/12) — replaces D12 (Djaber's own review links): after 4 or 5 stars the thank-you is followed by
// the page's own invitation, the text the merchant wrote for that page with one link button (Facebook reviews tab / Instagram profile)
describe('invitation to review the page (PV-DJABER-04 point 3)', () => {
  const FB_URL = 'https://www.facebook.com/profile.php?id=104455667788990&sk=reviews';
  const IG_URL = 'https://www.instagram.com/boutique.yasmine/';
  const TEXT = 'Merci ! Laissez-nous une note sur notre page 🙏';
  const FB_PAGE = { platform: 'facebook' as const, externalId: '104455667788990', name: 'Boutique Yasmine', reviewInviteEnabled: true, reviewInviteText: `  ${TEXT}  ` };
  const IG_PAGE = { ...FB_PAGE, platform: 'instagram' as const, externalId: '17841400000000001', name: '@boutique.yasmine' };

  it('the page link: the Facebook reviews tab, the Instagram profile from the « @username » name, else none', () => {
    expect(pageReviewUrl(FB_PAGE)).toBe(FB_URL);
    expect(pageReviewUrl({ ...FB_PAGE, externalId: '104455667788990#legacy' })).toBe(FB_URL);
    expect(pageReviewUrl(IG_PAGE)).toBe(IG_URL);
    for (const name of ['Boutique Yasmine', '@', '@boutique yasmine', '@a/b', '@' + 'x'.repeat(31)]) expect([name, pageReviewUrl({ ...IG_PAGE, name })]).toEqual([name, null]);
    expect(pageReviewUrl({ ...FB_PAGE, externalId: 'abc' })).toBeNull();
  });
  it('the text as the merchant wrote it (trimmed) and one button: « Noter la page » on Facebook, « Voir le profil » on Instagram, in the language of the thank-you', () => {
    expect(pageReviewInvite(FB_PAGE, 'fr')).toEqual({ text: TEXT, button: { title: 'Noter la page', url: FB_URL } });
    expect(pageReviewInvite(IG_PAGE, 'fr')!.button).toEqual({ title: 'Voir le profil', url: IG_URL });
    expect(pageReviewInvite(FB_PAGE, 'en')!.button.title).toBe('Rate the page');
    expect(pageReviewInvite(IG_PAGE, 'ar')!.button.title).toBe('عرض الملف الشخصي');
    // the merchant's text is never translated
    expect(pageReviewInvite(FB_PAGE, 'ar')!.text).toBe(TEXT);
  });
  it('switched off, no text, or no link ⇒ nothing is sent', () => {
    expect(pageReviewInvite({ ...FB_PAGE, reviewInviteEnabled: false }, 'fr')).toBeNull();
    for (const reviewInviteText of [null, '', '   ']) expect(pageReviewInvite({ ...FB_PAGE, reviewInviteText }, 'fr')).toBeNull();
    expect(pageReviewInvite({ ...IG_PAGE, name: 'Boutique Yasmine' }, 'fr')).toBeNull();
  });
  it('the button labels exist in the three languages and fit Meta (20 characters)', () => {
    for (const locale of ['fr', 'ar', 'en'] as const)
      for (const k of ['facebook', 'instagram']) {
        const title = getMessages(locale)[`customer.pageReviewInvite.${k}`];
        expect([locale, k, !!title && title.length <= 20]).toEqual([locale, k, true]);
      }
  });
  it('the stored invitation goes to Meta as one button template; an Arabic text keeps its numbers as a plain text does', () => {
    const linkButtons = [{ title: 'Noter la page', url: FB_URL }];
    expect(OutboundSendService.partsOf({ text: TEXT, attachments: [], type: 'text', payload: { templateKey: 'pageReviewInvite', linkButtons } } as never)).toEqual([{ kind: 'button', text: TEXT, buttons: linkButtons }]);
    const ar = 'خصم 2 000 دج';
    const [plain] = OutboundSendService.partsOf({ text: ar, attachments: [], type: 'text', payload: null } as never);
    expect(OutboundSendService.partsOf({ text: ar, attachments: [], type: 'text', payload: { linkButtons } } as never)).toEqual([{ kind: 'button', text: (plain as { text: string }).text, buttons: linkButtons }]);
  });
});
