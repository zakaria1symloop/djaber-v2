// R8 « pack au récapitulatif » (PV-DJABER-02, CDC §6.6.1): the customer's answer to the offer, and the server's texts.
import { packAnswer, recapYesArgs } from './order-confirmation';
import { orderConfirmationText, orderRecapText, serverRecapAsked } from './order-confirmation-text';
import { withMsaWording } from '../msa';

describe('packAnswer — the answer to the pack a recap offered', () => {
  it.each(['pack', 'Pack', 'PACK svp', 'le pack', 'oui avec le pack', 'ok pack', 'je prends le pack', 'ajoutez le pack svp', 'el pack', 'zidli el pack', 'ih m3a el pack', 'nheb el pack', 'الباك', 'باك', 'زيدلي الباك', 'إيه مع الباك', 'نحب الباك', 'with the pack please', 'yes add the pack', 'pack 👍'])('« %s » takes it', (t) => {
    expect(packAnswer(t)).toBe('take');
  });
  it.each(['non', 'Non merci', 'no', 'لا', 'لا شكرا', 'sans le pack', 'pas de pack', 'non pas le pack', 'bla pack', 'بلا الباك'])('« %s » leaves it, the order stays', (t) => {
    expect(packAnswer(t)).toBe('leave');
  });
  it.each(['oui sans le pack', 'oui, sans pack svp', 'ok bla pack', 'yes without the pack', 'إيه بلا الباك'])('« %s » is the yes to the order shown', (t) => {
    expect(packAnswer(t)).toBe('leave_yes');
  });
  it.each([undefined, '', 'oui', 'ih', 'ok', 'c’est quoi le pack ?', 'combien avec le pack ?', 'non annulez la commande', 'non changez l’adresse', 'le pack mais 2 robes', 'je veux un autre pack de 3 savons', 'annule'])('« %s » is no such answer (as before)', (t) => {
    expect(packAnswer(t)).toBeNull();
  });
  it('« oui avec le pack » is never read as the yes to the recap without it', () => {
    const order = { clientName: 'Amine', clientPhone: '0555123456', secondPhone: null, wilayaId: 16, communeName: null, address: 'Cité 5', isStopdesk: false, stopdeskId: null, notes: null, items: [{ productId: 'p1', variantId: null, quantity: 1 }], replacesOrder: null };
    const recap = { items: [{ name: 'Robe', quantity: 1, unitPrice: 4500 }], deliveryFee: 500, total: 5000, clientName: 'Amine', clientPhone: '0555123456', wilaya: 'Alger', packOffer: { id: 'p2', sourceId: 'p1', name: 'Pack de 3 savons', price: 700, was: 900, discount: 200 } };
    const history = [{ name: 'create_order', at: new Date(), result: { ok: false, error: { code: 'CONFIRMATION_REQUIRED', draft: 'd1', core: 'c1' }, recap, recapToShow: true, draftOrder: order } }];
    expect(recapYesArgs(history, 'oui', true)).toMatchObject({ items: [{ productId: 'p1', quantity: 1 }] });
    expect(recapYesArgs(history, 'oui avec le pack', true)).toBeNull();
  });
});

describe('the recap and the confirmation of a pack', () => {
  const offer = { id: 'p2', sourceId: 'p1', name: 'Ceinture dorée', price: 1200, was: 1500, discount: 300 };
  const recap = (over: object = {}) => ({ items: [{ name: 'Robe satin', quantity: 1, unitPrice: 4500 }], deliveryFee: 500, total: 5000, clientName: 'Amine', clientPhone: '0555123456', secondPhone: null, wilaya: 'Alger', communeName: null, address: 'Cité 5', isStopdesk: false, replaces: null, ...over });
  const plain = (t: string) => t.replace(/[\u00a0\u202f]/g, ' ');
  it('the offer stands right before the request to answer yes, in the customer’s language — still the server’s recap', () => {
    for (const [lang, line] of [
      ['fr', '🎁 Pack : ajoutez Ceinture dorée pour 1 200 DA au lieu de 1 500 DA. Écrivez « pack » pour l’ajouter.'],
      ['en', '🎁 Pack: add Ceinture dorée for 1 200 DA instead of 1 500 DA. Reply “pack” to add it.'],
      ['arabizi', '🎁 Pack: zid Ceinture dorée b 1 200 DA f blaset 1 500 DA. Ktb « pack » bach nzidouh.'],
      ['ar', '🎁 باك: زيد Ceinture dorée بـ 1 200 دج بدل 1 500 دج. اكتب «باك» باش نزيدوه.'],
    ] as const) {
      const text = plain(orderRecapText(recap({ packOffer: offer }), lang));
      expect(text.split('\n').at(-2)).toBe(line);
      expect(serverRecapAsked(orderRecapText(recap({ packOffer: offer }), lang))).toBe(true);
    }
    const msa = withMsaWording(orderRecapText(recap({ packOffer: offer }), 'ar'));
    expect(msa).toContain('🎁 باقة: أضف Ceinture dorée');
    expect(msa).toContain('اكتب «باك» لإضافته.');
  });
  it('the discount has its line before the total, in the recap and in the confirmation; none without a pack', () => {
    const text = plain(orderRecapText(recap({ discount: 300, total: 5900 }), 'fr')).split('\n');
    const at = text.indexOf('Remise pack : -300 DA');
    expect(at).toBeGreaterThan(0);
    expect(text[at + 1]).toContain('5 900 DA');
    expect(orderRecapText(recap(), 'fr')).not.toMatch(/pack/iu);
    expect(plain(orderRecapText(recap({ packLeft: true }), 'fr')).split('\n')[0]).toBe('D’accord, sans le pack.');
    const placed = (discount?: number) => [{ name: 'create_order', result: { ok: true, number: 'CMD-1', items: [{ name: 'Robe satin', quantity: 1, unitPrice: 4500 }], deliveryFee: 500, ...(discount ? { discount } : {}), total: 4700, etaDays: '2–5' } }];
    expect(plain(orderConfirmationText(placed(300), 'fr')!)).toContain('Remise pack : -300 DA');
    expect(orderConfirmationText(placed(), 'fr')).not.toContain('pack');
  });
  // Houssem 31/12: the customer is told WHICH pack — named by its two products (a pack has no name of its own)
  it('the pack is named by its two products: in the offer, on the discount line of the recap and of the order', () => {
    const named = { ...offer, pack: 'Robe satin + Ceinture dorée' };
    for (const [lang, line] of [
      ['fr', '🎁 Pack « Robe satin + Ceinture dorée » : ajoutez Ceinture dorée pour 1 200 DA au lieu de 1 500 DA. Écrivez « pack » pour l’ajouter.'],
      ['en', '🎁 Pack “Robe satin + Ceinture dorée”: add Ceinture dorée for 1 200 DA instead of 1 500 DA. Reply “pack” to add it.'],
      ['arabizi', '🎁 Pack « Robe satin + Ceinture dorée »: zid Ceinture dorée b 1 200 DA f blaset 1 500 DA. Ktb « pack » bach nzidouh.'],
      ['ar', '🎁 باك: زيد Ceinture dorée بـ 1 200 دج بدل 1 500 دج («Robe satin + Ceinture dorée»). اكتب «باك» باش نزيدوه.'],
    ] as const) {
      expect(plain(orderRecapText(recap({ packOffer: named }), lang)).split('\n').at(-2)).toBe(line);
      expect(serverRecapAsked(orderRecapText(recap({ packOffer: named }), lang))).toBe(true);
    }
    // the formal Arabic rewrite still applies around the name
    const msa = withMsaWording(orderRecapText(recap({ packOffer: named }), 'ar'));
    expect(msa).toContain('🎁 باقة: أضف Ceinture dorée');
    expect(msa).toContain('(«Robe satin + Ceinture dorée»). اكتب «باك» لإضافته.');
    const packNames = ['Robe satin + Ceinture dorée'];
    expect(plain(orderRecapText(recap({ discount: 300, total: 5900, packNames }), 'fr'))).toContain('Remise pack (Robe satin + Ceinture dorée) : -300 DA');
    expect(withMsaWording(plain(orderRecapText(recap({ discount: 300, total: 5900, packNames }), 'ar')))).toContain('خصم الباقة: 300 دج (Robe satin + Ceinture dorée)');
    const placed = [{ name: 'create_order', result: { ok: true, number: 'CMD-1', items: [{ name: 'Robe satin', quantity: 1, unitPrice: 4500 }], deliveryFee: 500, discount: 300, packNames, total: 4700, etaDays: '2–5' } }];
    expect(plain(orderConfirmationText(placed, 'fr')!)).toContain('Remise pack (Robe satin + Ceinture dorée) : -300 DA');
    expect(plain(orderConfirmationText(placed, 'en')!)).toContain('Pack discount (Robe satin + Ceinture dorée): -300 DA');
    // two packs in one order
    expect(plain(orderRecapText(recap({ discount: 500, total: 5700, packNames: ['A + B', 'C + D'] }), 'fr'))).toContain('Remise pack (A + B · C + D) : -500 DA');
  });
});
