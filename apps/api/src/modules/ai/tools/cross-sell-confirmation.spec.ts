// PV-DJABER-01 R8 (retest 29/11 16:14): the server writes the cross-sell offer after the order, in the customer's language.
import { orderConfirmationText } from './order-confirmation-text';

const placed = (suggest?: { id: string; name: string; price: number }) => [{ name: 'create_order', result: { ok: true, number: 'CMD-1', items: [{ name: 'T-Shirt Noir Classique', quantity: 1, unitPrice: 1500 }], deliveryFee: 400, total: 1900, etaDays: '2–5', ...(suggest ? { suggest } : {}) } }];

describe('order confirmation + cross-sell (CDC §6.6.1)', () => {
  it('a suggestion ⇒ one last line offering it, in the conversation language', () => {
    const s = { id: 'p2', name: 'Recette Sac en cuir', price: 4000 };
    expect(orderConfirmationText(placed(s), 'fr')!.split('\n').pop()).toBe('Pour compléter votre commande : Recette Sac en cuir à 4 000 DA. Voulez-vous l’ajouter ?');
    expect(orderConfirmationText(placed(s), 'arabizi')!.split('\n').pop()).toContain('Ykemmel lek la commande: Recette Sac en cuir b 4 000');
    expect(orderConfirmationText(placed(s), 'ar')!.split('\n').pop()).toContain('يكمّل طلبيتك: Recette Sac en cuir');
  });
  it('no suggestion ⇒ the confirmation ends with the thanks as before', () => {
    expect(orderConfirmationText(placed(), 'fr')!.split('\n').pop()).toBe('Merci pour votre confiance !');
  });
});
