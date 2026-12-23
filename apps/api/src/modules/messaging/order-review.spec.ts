// PV-DJABER-02 D5 (CDC §12.1, §2.3): the review question after delivery — the rating a customer message gives, the buttons sent to Meta.
import { getMessages } from '@djaber/shared';
import { ratingOf, reviewButtons, reviewInvite } from './order-review.service';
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

// PV-DJABER-02 D12 (22/12): after 4 or 5 stars the thank-you also invites the customer to review Djaber, with the links the admin set
describe('invitation to review Djaber (D12)', () => {
  const FB = 'https://www.facebook.com/djaber.ai/reviews';
  const ANDROID = 'https://play.google.com/store/apps/details?id=ai.djaber.app';
  const IOS = 'https://apps.apple.com/dz/app/djaber/id6471234567';
  const all = { facebookUrl: FB, androidUrl: ANDROID, iosUrl: IOS };

  it('ratings 4 and 5 get the invitation; 1, 2 and 3 never do', () => {
    for (const rating of [4, 5]) expect([rating, reviewInvite(rating, all, 'fr')]).toEqual([rating, `Vous pouvez aussi donner votre avis sur Djaber :\nPage Facebook : ${FB}\nApplication Android : ${ANDROID}\nApplication iPhone : ${IOS}`]);
    for (const rating of [1, 2, 3, 0, Number.NaN]) expect([rating, reviewInvite(rating, all, 'fr')]).toEqual([rating, null]);
  });
  it('a link left empty is left out; the three empty, or nothing stored ⇒ no invitation at all', () => {
    expect(reviewInvite(5, { facebookUrl: '', androidUrl: ANDROID, iosUrl: '' }, 'fr')).toBe(`Vous pouvez aussi donner votre avis sur Djaber :\nApplication Android : ${ANDROID}`);
    expect(reviewInvite(5, { facebookUrl: FB, androidUrl: '  ', iosUrl: IOS }, 'en')).toBe(`You can also review Djaber:\nFacebook page: ${FB}\niPhone app: ${IOS}`);
    for (const none of [{ facebookUrl: '', androidUrl: '', iosUrl: '' }, {}, null, undefined, 'x']) expect(reviewInvite(5, none, 'fr')).toBeNull();
  });
  it('a stored value that is not an https link never reaches the customer', () => {
    expect(reviewInvite(5, { facebookUrl: 'http://facebook.com/djaber', androidUrl: 'javascript:alert(1)', iosUrl: 7 }, 'fr')).toBeNull();
    expect(reviewInvite(4, { facebookUrl: 'facebook.com/djaber', androidUrl: ANDROID }, 'fr')).toBe(`Vous pouvez aussi donner votre avis sur Djaber :\nApplication Android : ${ANDROID}`);
  });
  it('written in the language of the thank-you; in Arabic each link stands alone on its line (it reads left to right)', () => {
    expect(reviewInvite(5, all, 'ar')).toBe(`يمكنك أيضًا تقييم Djaber:\nصفحة فيسبوك:\n${FB}\nتطبيق أندرويد:\n${ANDROID}\nتطبيق آيفون:\n${IOS}`);
    expect(reviewInvite(5, all, 'ar')!.split('\n').filter((l) => l.startsWith('https://'))).toEqual([FB, ANDROID, IOS]);
  });
  it('the texts exist in the three languages and each link line carries its address', () => {
    for (const locale of ['fr', 'ar', 'en'] as const) {
      const m = getMessages(locale);
      expect(m['customer.reviewInvite']).toBeTruthy();
      for (const k of ['facebookUrl', 'androidUrl', 'iosUrl']) expect([locale, k, m[`customer.reviewInvite.${k}`]?.includes('{url}')]).toEqual([locale, k, true]);
    }
  });
  it('an address keeps its digits in an Arabic message (the rule that joins « 2 000 » leaves a link alone)', () => {
    const text = `شكرًا على رأيك!\n\n${reviewInvite(5, all, 'ar')}`;
    expect(OutboundSendService.partsOf({ text, attachments: [], type: 'text', payload: { templateKey: 'reviewThanks' } } as never)).toEqual([{ kind: 'text', text }]);
  });
});
