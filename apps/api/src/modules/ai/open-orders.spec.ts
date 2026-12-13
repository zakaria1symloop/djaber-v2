// Retest of 10/12 (71b8e0b), F6 / test 37: « وين راهي الطلبية نتاعي ? » from a customer with ten open orders named one « for example » and
// opened on a delivered one — the server writes the whole list; an ISO date and « ماكاش شي مازالت ما خرجتش » of question 2.
import { openOrdersReply, withOrderStatusWording, withShortDates } from './reply-fixes';

const o = (number: string, status: string, deliveryStatus = 'not_sent', orderedAt = '2026-12-01 10:00 (Algeria time)', more: object = {}) => ({ number, status, deliveryStatus, trackingUrl: null, orderedAt, ...more });
const lookup = (orders: unknown[], args: Record<string, unknown> = {}) => [{ name: 'lookup_order', args, result: { orders } }];
const ILYESS = [
  o('CMD-1048', 'confirmed', 'not_sent', '2026-12-08 11:20 (Algeria time)'),
  o('CMD-1042', 'confirmed', 'not_sent', '2026-12-07 09:00 (Algeria time)', { parcel: 'The send to Yalidine did not go through' }),
  o('CMD-1018', 'shipped', 'in_transit', '2026-12-02 09:00 (Algeria time)', { trackingUrl: 'https://djaber.vercel.app/s/abc' }),
  o('CMD-1061', 'delivered', 'delivered', '2026-12-09 14:00 (Algeria time)'),
];
const ASK = 'وين راهي الطلبية نتاعي ?';

describe('openOrdersReply — every open order, the newest first (F6 question 1)', () => {
  const KO = 'آخر طلبية CMD-1061 تسلّمت، وهذا رابط المتابعة: https://djaber.vercel.app/s/x\nعندك زادة طلبيات مازال ما خرجتش، مثلا CMD-1042 مازالت تستنى الفريق باش يبعثها. أي طلبية تحب نشوفلك عليها؟';
  it('lists them all when the reply leaves some out, the newest closed one last', () => {
    const r = openOrdersReply(KO, ASK, lookup(ILYESS), 'ar')!;
    expect(r.split('\n')).toEqual([
      'هاذو الطلبيات تاعك اللي مازالت ما وصلتش:',
      '• CMD-1048 (08/12): مؤكدة، مازالت ما خرجتش',
      '• CMD-1042 (07/12): مؤكدة، مازالت ما خرجتش',
      '• CMD-1018 (02/12): في الطريق: https://djaber.vercel.app/s/abc',
      'وآخر طلبية CMD-1061 (09/12): وصلت.',
      'على أي وحدة تحب تفاصيل أكثر؟',
    ]);
  });
  it('in French, English and arabizi', () => {
    const two = [o('CMD-2', 'new'), o('CMD-1', 'preparing')];
    expect(openOrdersReply('Votre commande CMD-2 est enregistrée.', 'où est ma commande ?', lookup(two), 'fr')).toBe('Voici vos commandes en cours :\n• CMD-2 (01/12) : en attente de confirmation\n• CMD-1 (01/12) : en préparation\nSur laquelle voulez-vous plus de détails ?');
    expect(openOrdersReply('CMD-2 is registered.', 'where is my order?', lookup(two), 'en')).toContain('• CMD-1 (01/12): being prepared');
    expect(openOrdersReply('CMD-2 tsajlet.', 'win rahi la commande ta3i', lookup(two), 'arabizi')).toContain('• CMD-1 (01/12): rahi tet7adder');
  });
  it('keeps the reply: one open order, every one named, a number asked, another question, no status question', () => {
    expect(openOrdersReply(KO, ASK, lookup([ILYESS[0]!, ILYESS[3]!]), 'ar')).toBeNull();
    expect(openOrdersReply('CMD-1048, CMD-1042, CMD-1018 …', ASK, lookup(ILYESS), 'ar')).toBeNull();
    expect(openOrdersReply(KO, 'وين راهي CMD-1042 ?', lookup(ILYESS), 'ar')).toBeNull();
    expect(openOrdersReply(KO, ASK, lookup(ILYESS, { orderNumber: 'CMD-1042' }), 'ar')).toBeNull();
    expect(openOrdersReply(KO, ASK, lookup(ILYESS, { phone: '0550000000' }), 'ar')).toBeNull();
    expect(openOrdersReply(KO, 'je veux commander une robe', lookup(ILYESS), 'fr')).toBeNull();
    expect(openOrdersReply(KO, undefined, lookup(ILYESS), 'fr')).toBeNull();
  });
  it('a name that only starts like another one is not « named »', () => {
    expect(openOrdersReply('CMD-10 …', 'où est ma commande ?', lookup([o('CMD-10', 'new'), o('CMD-1', 'new')]), 'fr')).not.toBeNull();
  });
  it('names ten at most and says how many are left', () => {
    const many = Array.from({ length: 13 }, (_, i) => o(`CMD-${100 - i}`, 'new'));
    const r = openOrdersReply('…', 'où est ma commande ?', lookup(many), 'fr')!;
    expect(r.match(/•/g)).toHaveLength(10);
    expect(r).toContain('… et 3 autres plus anciennes');
  });
});

describe('question 2: the wording and the date', () => {
  it('« ماكاش شي في الطريق » is already a « not sent »: left as it is', () => {
    const s = [{ orders: [{ deliveryStatus: 'not_sent' }] }];
    const ar = 'الشحنة تلغات: ماكاش شي في الطريق وما عندهاش رقم متابعة.';
    expect(withOrderStatusWording(ar, s)).toBe(ar);
    expect(withOrderStatusWording("Rien n'est en route pour CMD-1009.", s)).toBe("Rien n'est en route pour CMD-1009.");
    expect(withOrderStatusWording('CMD-1009 is not on its way.', s)).toBe('CMD-1009 is not on its way.');
  });
  it('an ISO date reads as the customer writes it, never inside a link', () => {
    expect(withShortDates('آخر حدث كان "إلغاء الشحنة" في 2026-12-09.')).toBe('آخر حدث كان "إلغاء الشحنة" في 09/12/2026.');
    expect(withShortDates('le 2026-12-09 15:38 (Algeria time)')).toBe('le 09/12/2026 15:38');
    expect(withShortDates('https://x.dz/2026-12-09/a réf 12026-12-091')).toBe('https://x.dz/2026-12-09/a réf 12026-12-091');
  });
});
