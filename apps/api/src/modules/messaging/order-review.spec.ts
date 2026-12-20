// PV-DJABER-02 D5 (CDC §12.1, §2.3): the review question after delivery — the rating a customer message gives, the buttons sent to Meta.
import { ratingOf, reviewButtons } from './order-review.service';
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
