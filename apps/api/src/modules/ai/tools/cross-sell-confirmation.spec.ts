// PV-DJABER-01 R8 (retest 29/11 16:14): the server writes the cross-sell offer after the order, in the customer's language.
import { orderConfirmationText } from './order-confirmation-text';
import { sellingPrice } from '../catalogue.service';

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

// UX-139 (03/12): « Recette H-15 T-shirt » was suggested at 3 000 DA (its own price field) — sold 2 000 DA as S / Noir
describe('sellingPrice (the price a suggestion quotes)', () => {
  const tshirt = { price: 3000, hasVariants: true, sellOutOfStock: false, stock: 4, variants: [{ price: 2000, stock: 4 }, { price: 1100, stock: 0 }] };
  it('a product with variants: the lowest price of the variants that can be sold', () => {
    expect(sellingPrice(tshirt)).toBe(2000);
    expect(sellingPrice({ ...tshirt, price: 2000, variants: [{ price: 20000, stock: 3 }] })).toBe(20000);
  });
  it('sold beyond stock or not tracked: every variant can be sold; nothing in stock: the lowest of all', () => {
    expect(sellingPrice({ ...tshirt, sellOutOfStock: true })).toBe(1100);
    expect(sellingPrice({ ...tshirt, stock: null })).toBe(1100);
    expect(sellingPrice({ ...tshirt, variants: [{ price: 2500, stock: 0 }, { price: 1800, stock: 0 }] })).toBe(1800);
  });
  it('a product without variants keeps its price', () => {
    expect(sellingPrice({ price: 4000, hasVariants: false, sellOutOfStock: false, stock: 2, variants: [] })).toBe(4000);
  });
});
