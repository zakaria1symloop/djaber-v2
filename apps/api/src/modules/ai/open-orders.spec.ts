// Retest of 10/12 (71b8e0b), F6 / test 37: « وين راهي الطلبية نتاعي ? » from a customer with ten open orders named one « for example » and
// opened on a delivered one — the server writes the whole list; an ISO date and « ماكاش شي مازالت ما خرجتش » of question 2.
import { openOrdersReply, withOrderDateYears, withOrderItemNames, withOrderStatusWording, withShortDates } from './reply-fixes';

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
  // client row 100 (17/12): « CMD-1002 (20/12) » — each date of the list carries its year
  it('lists them all when the reply leaves some out, the newest closed one last — each date with its year', () => {
    const r = openOrdersReply(KO, ASK, lookup(ILYESS), 'ar')!;
    expect(r.split('\n')).toEqual([
      'هاذو الطلبيات تاعك اللي مازالت ما وصلتش:',
      '• CMD-1048 (08/12/2026): مؤكدة، مازالت ما خرجتش',
      '• CMD-1042 (07/12/2026): مؤكدة، مازالت ما خرجتش',
      '• CMD-1018 (02/12/2026): في الطريق: https://djaber.vercel.app/s/abc',
      'وآخر طلبية CMD-1061 (09/12/2026): وصلت.',
      'على أي وحدة تحب تفاصيل أكثر؟',
    ]);
  });
  it('in French, English and arabizi', () => {
    const two = [o('CMD-2', 'new'), o('CMD-1', 'preparing')];
    expect(openOrdersReply('Votre commande CMD-2 est enregistrée.', 'où est ma commande ?', lookup(two), 'fr')).toBe('Voici vos commandes en cours :\n• CMD-2 (01/12/2026) : en attente de confirmation\n• CMD-1 (01/12/2026) : en préparation\nSur laquelle voulez-vous plus de détails ?');
    expect(openOrdersReply('CMD-2 is registered.', 'where is my order?', lookup(two), 'en')).toContain('• CMD-1 (01/12/2026): being prepared');
    expect(openOrdersReply('CMD-2 tsajlet.', 'win rahi la commande ta3i', lookup(two), 'arabizi')).toContain('• CMD-1 (01/12/2026): rahi tet7adder');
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

// Client row 100 (17/12) — workflow AIS-038 / AIS-039: « CMD-1002 (20/12) » (no year), once « 2026-12-09 »; « T-shirm », « Robe satan bordo »
// (a product name the model misspells) reached the customer as written.
describe('client row 100 — the dates of the order-status answer carry their year', () => {
  const looked = [{ orders: [{ number: 'CMD-1002', orderedAt: '2026-12-20 14:05 (Algeria time)', lastEvent: { at: '2026-12-21 09:30 (Algeria time)', label: 'Picked up' } }, { number: 'CMD-0998', orderedAt: '2026-11-03 10:00 (Algeria time)', lastEvent: null }] }];
  it('French, Arabic, darija in Arabic letters, darija in Latin letters: « 20/12 » of a looked-up order becomes « 20/12/2026 »', () => {
    expect(withOrderDateYears('Votre commande CMD-1002 du 20/12 est en attente de confirmation.', looked)).toBe('Votre commande CMD-1002 du 20/12/2026 est en attente de confirmation.');
    expect(withOrderDateYears('طلبك CMD-1002 (20/12) في انتظار التأكيد.', looked)).toBe('طلبك CMD-1002 (20/12/2026) في انتظار التأكيد.');
    expect(withOrderDateYears('الطلبية CMD-1002 تاع 20/12 مازالت تستنى التأكيد، وآخر خبر كان 21/12.', looked)).toBe('الطلبية CMD-1002 تاع 20/12/2026 مازالت تستنى التأكيد، وآخر خبر كان 21/12/2026.');
    expect(withOrderDateYears('La commande CMD-1002 ta3 20/12 mazal ma t2ekdetch, w CMD-0998 ta3 03/11 wslet.', looked)).toBe('La commande CMD-1002 ta3 20/12/2026 mazal ma t2ekdetch, w CMD-0998 ta3 03/11/2026 wslet.');
  });
  it('a date that already has its year, a day that is no date of these orders, a fraction, a link: left as written', () => {
    for (const same of ['Commande du 20/12/2026 à 14:05.', 'Commande du 20/12/26.', 'Livraison prévue le 25/12.', 'Photo 1/3 de la robe.', 'Il reste 20/120 places.', 'https://x.dz/s/20/12 suivi', 'réf A20/12']) expect(withOrderDateYears(same, looked)).toBe(same);
  });
  it('two orders of the same day in two different years: the year is not guessed; no lookup, no order: nothing changes', () => {
    const twoYears = [{ orders: [{ number: 'CMD-1', orderedAt: '2026-01-02 10:00 (Algeria time)' }, { number: 'CMD-2', orderedAt: '2027-01-02 10:00 (Algeria time)' }] }];
    expect(withOrderDateYears('Votre commande du 02/01 est livrée.', twoYears)).toBe('Votre commande du 02/01 est livrée.');
    expect(withOrderDateYears('Votre commande du 20/12 est livrée.', [])).toBe('Votre commande du 20/12 est livrée.');
    expect(withOrderDateYears('Votre commande du 20/12 est livrée.', [{ orders: [] }, null, { ok: false }])).toBe('Votre commande du 20/12 est livrée.');
  });
  it('never the technical form: « 2026-12-09 », « 2026-12-09T14:05:00Z », « 2026-12-09T14:05:00.000+01:00 » read day/month/year', () => {
    expect(withShortDates('Commande passée le 2026-12-09.')).toBe('Commande passée le 09/12/2026.');
    expect(withShortDates('Commande passée le 2026-12-09T14:05:00Z.')).toBe('Commande passée le 09/12/2026 14:05.');
    expect(withShortDates('طلبيتك تاع 2026-12-09T14:05:00.000+01:00 راهي تتحضر')).toBe('طلبيتك تاع 09/12/2026 14:05 راهي تتحضر');
    expect(withShortDates('Talabiya ta3 2026-12-09T14:05 rahi tet7adder')).toBe('Talabiya ta3 09/12/2026 14:05 rahi tet7adder');
    // (a link is never rewritten)
    expect(withShortDates('https://x.dz/t/2026-12-09T14:05:00Z')).toBe('https://x.dz/t/2026-12-09T14:05:00Z');
  });
});

describe('client row 100 — the items of the order are named by their real names', () => {
  const order = (...names: string[]) => [{ orders: [{ number: 'CMD-1001', status: 'new', deliveryStatus: 'not_sent', items: names.map((name) => ({ productId: name, name, quantity: 1 })), orderedAt: '2026-12-20 14:05 (Algeria time)' }] }];
  const ROBE = order('Robe satin bordeaux');
  it('AIS-039 (French): « Robe satan bordo » → « Robe satin bordeaux »', () => {
    expect(withOrderItemNames('Votre commande CMD-1001 (1 × Robe satan bordo) est en attente de confirmation.', ROBE)).toBe('Votre commande CMD-1001 (1 × Robe satin bordeaux) est en attente de confirmation.');
  });
  it('live 17/12: « T-shirm » → « T-shirt », with or without its variant', () => {
    expect(withOrderItemNames('Votre commande CMD-1001 contient 2 T-shirm.', order('T-shirt'))).toBe('Votre commande CMD-1001 contient 2 T-shirt.');
    expect(withOrderItemNames('Votre commande CMD-1001 : 1 × t-shirm blanc (L), en préparation.', order('T-shirt blanc — L'))).toBe('Votre commande CMD-1001 : 1 × t-shirt blanc (L), en préparation.');
  });
  it('Arabic, darija in Arabic letters and in Latin letters around a Latin name', () => {
    expect(withOrderItemNames('طلبك CMD-1001 (Robe satan bordo) في انتظار التأكيد.', ROBE)).toBe('طلبك CMD-1001 (Robe satin bordeaux) في انتظار التأكيد.');
    expect(withOrderItemNames('الطلبية CMD-1001 فيها Robe satin bordo ومازالت تستنى التأكيد.', ROBE)).toBe('الطلبية CMD-1001 فيها Robe satin bordeaux ومازالت تستنى التأكيد.');
    expect(withOrderItemNames('La commande CMD-1001 fiha Robe satan bordeaux, mazal ma t2ekdetch.', ROBE)).toBe('La commande CMD-1001 fiha Robe satin bordeaux, mazal ma t2ekdetch.');
  });
  it('a product named in Arabic letters: one letter off is corrected, the article « ال » is no mistake', () => {
    const ar = order('فستان ساتان أحمر');
    expect(withOrderItemNames('الطلبية CMD-1001 فيها فستان ستان أحمر.', ar)).toBe('الطلبية CMD-1001 فيها فستان ساتان أحمر.');
    expect(withOrderItemNames('الطلبية CMD-1001 فيها الفستان ساتان.', ar)).toBe('الطلبية CMD-1001 فيها الفستان ساتان.');
  });
  it('a shortened name keeps its shortening, corrected: « Robe satan » → « Robe satin »', () => {
    expect(withOrderItemNames('Votre Robe satan est en préparation.', ROBE)).toBe('Votre Robe satin est en préparation.');
  });
  it('a name written right — any case, accents, plural, shortened — is not touched', () => {
    for (const same of ['Votre commande CMD-1001 (1 × Robe satin bordeaux) est confirmée.', 'votre robe satin bordeaux arrive demain.', 'Vos 2 robes satin bordeaux sont en route.', 'Votre robe satin est en préparation.', 'Votre ROBE SATIN BORDEAUX est livrée.']) expect(withOrderItemNames(same, ROBE)).toBe(same);
    expect(withOrderItemNames('Votre Crème hydratante est en route.', order('Creme hydratante'))).toBe('Votre Crème hydratante est en route.');
  });
  it('another real product of the shop, or another item of the order, one letter away is never rewritten', () => {
    // « Pack Lina » is a product of the catalogue: the customer's « Pack Mina » order does not rename it
    expect(withOrderItemNames('Votre Pack Mina est en route. Voulez-vous aussi le Pack Lina ?', order('Pack Mina'), ['pack lina', 'pack mina'])).toBe('Votre Pack Mina est en route. Voulez-vous aussi le Pack Lina ?');
    expect(withOrderItemNames('Votre commande : Pack Mina et Pack Lina.', order('Pack Mina', 'Pack Lina'))).toBe('Votre commande : Pack Mina et Pack Lina.');
    // without that product in the shop, « Pack Lina » is the order's « Pack Mina » misspelt
    expect(withOrderItemNames('Votre Pack Lina est en route.', order('Pack Mina'))).toBe('Votre Pack Mina est en route.');
  });
  it('numbers and short words are never « almost »: « Oud 50 » is not « Oud 100 », « Crème A » not « Crème B »', () => {
    expect(withOrderItemNames('Votre Parfum Oud 100 est en route.', order('Parfum Oud 50'))).toBe('Votre Parfum Oud 100 est en route.');
    expect(withOrderItemNames('Votre Crème B est en route.', order('Crème A'))).toBe('Votre Crème B est en route.');
    expect(withOrderItemNames('Votre Sac rose est en route.', order('Sac rouge'))).toBe('Votre Sac rose est en route.');
  });
  it('a one-word name is corrected only after its quantity; words of the sentence that look like it are left', () => {
    const montre = order('Montre');
    expect(withOrderItemNames('Votre commande CMD-1001 (2 × Montr) est confirmée.', montre)).toBe('Votre commande CMD-1001 (2 × Montre) est confirmée.');
    expect(withOrderItemNames('Je peux vous montrer le suivi de votre commande.', montre)).toBe('Je peux vous montrer le suivi de votre commande.');
  });
  it('the words of two sentences are not one name; a link is never rewritten; no item known: nothing changes', () => {
    expect(withOrderItemNames('Voici votre robe. Satan bordo ?', ROBE)).toBe('Voici votre robe. Satan bordo ?');
    expect(withOrderItemNames('Suivi : https://x.dz/s/robe-satan-bordo', ROBE)).toBe('Suivi : https://x.dz/s/robe-satan-bordo');
    expect(withOrderItemNames('Votre Robe satan bordo est en route.', [{ orders: [{ number: 'CMD-9', status: 'new' }] }])).toBe('Votre Robe satan bordo est en route.');
    expect(withOrderItemNames('Votre Robe satan bordo est en route.', [])).toBe('Votre Robe satan bordo est en route.');
  });
});
