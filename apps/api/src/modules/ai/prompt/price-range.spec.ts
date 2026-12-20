// Retest 03/12 (R3, Houssem): « Recette H-15 T-shirt من 1100 إلى 2 000 دج » — its 1 100 DA variant (M / Noir) was sold out. The price a
// customer is told is the range of the variants that can be sold.
import { productBlock, sellableVariants } from './sections/catalogue';
import type { CatalogueProduct } from '../catalogue.service';

const tshirt = (over: Partial<CatalogueProduct> = {}): CatalogueProduct =>
  ({
    id: 't',
    name: 'Recette H-15 T-shirt',
    sku: 'H15',
    price: 3000,
    oldPrice: null,
    stock: 4,
    sellOutOfStock: false,
    description: null,
    hasVariants: true,
    variants: [
      { id: 'sn', name: 'S / Noir', price: 2000, stock: 4 },
      { id: 'mn', name: 'M / Noir', price: 1100, stock: 0 },
    ],
    imageUrl: 'https://cdn/t.webp',
    imageKey: null,
    category: null,
    also: [],
    ...over,
  }) as CatalogueProduct;

describe('price range of a product with variants', () => {
  it('only the variants that can be sold', () => {
    expect(sellableVariants(tshirt()).map((v) => v.id)).toEqual(['sn']);
    expect(productBlock(tshirt(), 1, 200)).toContain('PRICE:2000 DA ');
  });
  it('sold beyond stock or not tracked: every variant; nothing in stock: every variant', () => {
    expect(productBlock(tshirt({ sellOutOfStock: true }), 1, 200)).toContain('PRICE:1100-2000 DA by variant');
    expect(productBlock(tshirt({ stock: null }), 1, 200)).toContain('PRICE:1100-2000 DA by variant');
    const none = tshirt({ stock: 0, variants: [{ id: 'sn', name: 'S / Noir', price: 2000, stock: 0 }, { id: 'mn', name: 'M / Noir', price: 1100, stock: 0 }] });
    expect(productBlock(none, 1, 200)).toContain('PRICE:1100-2000 DA by variant');
  });
});
