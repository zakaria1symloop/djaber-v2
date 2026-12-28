// CDC §8.4 — docs/specs/16-store-connectors.md §4–§6
import { storeUrlAllowed } from './store-http';
import { clientNameOf, contentHash, linePrice, phoneOf, placeOf, sameTaken, shopTarget, stateFor, statusFromStore, sumTaken, toCreateProduct, unexplained } from './store-rules';
import type { StoreProduct } from './store.gateway';

/** Two shelves and one stock: the rules are played as the sync plays them, whatever the order of the events. */
class World {
  shop = 10;
  djaber = 10;
  expected = 10;
  shopTaken: Record<string, number> = {};
  known: Record<string, number> = {};
  sum = (t: Record<string, number>) => Object.values(t).reduce((a, b) => a + b, 0);
  shopOrder(id: string, q: number) {
    this.shop -= q;
    this.shopTaken[id] = q;
  }
  shopCancel(id: string) {
    this.shop += this.shopTaken[id]!;
    this.shopTaken[id] = 0;
  }
  /** Djaber has imported (`reserves`) every order of `shopTaken`. */
  sync(reservedInDjaber: number) {
    const diff = unexplained(this.shop, this.expected, this.sum(this.known), this.sum(this.shopTaken));
    this.djaber += diff;
    this.known = { ...this.shopTaken };
    this.expected = this.shop;
    const target = shopTarget(this.djaber - reservedInDjaber, this.shop);
    this.shop = target;
    this.expected = target;
    return diff;
  }
}

describe('quantities of a connected shop (CDC §8.4)', () => {
  it('an order of the shop is counted once', () => {
    const w = new World();
    w.shopOrder('1', 3);
    expect(w.sync(3)).toBe(0);
    expect([w.djaber, w.shop]).toEqual([10, 7]);
    expect(w.sync(3)).toBe(0);
    expect([w.djaber, w.shop]).toEqual([10, 7]);
  });
  it('a cancelled one gives its units back once', () => {
    const w = new World();
    w.shopOrder('1', 3);
    w.sync(3);
    w.shopCancel('1');
    expect(w.sync(0)).toBe(0);
    expect([w.djaber, w.shop]).toEqual([10, 10]);
  });
  it('a sale of Djaber lowers the shop', () => {
    const w = new World();
    expect(w.sync(4)).toBe(0);
    expect(w.shop).toBe(6);
  });
  it('both at the same moment', () => {
    const w = new World();
    w.shopOrder('1', 2);
    expect(w.sync(2 + 4)).toBe(0);
    expect([w.djaber, w.shop]).toEqual([10, 4]);
  });
  it('a sale at the counter or a delivery received there moves Djaber', () => {
    const w = new World();
    w.shop -= 1;
    expect(w.sync(0)).toBe(-1);
    w.shop += 20;
    w.shopOrder('1', 5);
    expect(w.sync(5)).toBe(20);
    expect([w.djaber, w.shop]).toEqual([29, 24]);
  });
  it('the shop never shows less than zero, unless it already does', () => {
    expect(shopTarget(-3, 2)).toBe(0);
    expect(shopTarget(-3, -1)).toBe(-3);
    expect(shopTarget(4, 0)).toBe(4);
  });
  it('sums and compares what the orders took', () => {
    expect([...sumTaken([{ a: 1, b: 2 }, { a: 3 }])]).toEqual([['a', 4], ['b', 2]]);
    expect(sameTaken({ a: 1, b: 0 }, { a: 1 })).toBe(true);
    expect(sameTaken({ a: 1 }, { a: 2 })).toBe(false);
  });
});

describe('statuses', () => {
  it.each([
    ['new', 'open', null], ['confirmed', 'open', null], ['cancelled', 'open', 'restore'], ['shipped', 'open', null],
    ['new', 'cancelled', 'cancelled'], ['returned', 'cancelled', null], ['shipped', 'returned', 'returned'], ['new', 'returned', 'cancelled'],
    ['new', 'delivered', 'delivered'], ['delivered', 'shipped', null], ['confirmed', 'preparing', 'preparing'],
  ] as const)('%s + shop « %s » → %s', (from, state, to) => expect(statusFromStore(from, state)).toBe(to));
  it('new and confirmed are one step for a shop', () => expect([stateFor('new'), stateFor('confirmed'), stateFor('shipped')]).toEqual(['open', 'open', 'shipped']));
});

describe('customer and amounts', () => {
  it.each([['0555123456', '0555123456'], ['+213 555 12 34 56', '0555123456'], ['+213 (0) 555-12-34-56', '0555123456'], ['00213555123456', '0555123456'], ['0555.12.34.56', '0555123456'], ['12345', null], ['', null]])('phone %s → %s', (raw, out) => expect(phoneOf(raw)).toBe(out));
  it('names a client whatever the form gave', () => {
    expect(clientNameOf('  Amine   B. ')).toBe('Amine B.');
    expect(clientNameOf('A')).toBe('Client A');
    expect(clientNameOf('محمد علي')).toBe('محمد علي');
  });
  it('keeps the exact line total', () => {
    for (const [t, q] of [[1000, 3], [4500, 1], [999, 2], [0, 2]] as const) {
      const { unitPrice, discount } = linePrice(t, q);
      expect(unitPrice * q - discount).toBe(t);
      expect(Number.isInteger(unitPrice) && discount >= 0 && discount < q).toBe(true);
    }
  });
  it('finds the wilaya from its name, its code or its commune', () => {
    const w = (id: number, nameFr: string) => [id, { id, nameFr, nameAr: '', served: true, homePrice: 0 }] as const;
    const geo = { wilayas: new Map([w(16, 'Alger'), w(31, 'Oran')]), communes: new Map([[16, new Map([['kouba', 1]])], [31, new Map([['es senia', 2]])]]) } as never;
    const at = (wilaya: string, commune: string) => placeOf({ wilaya, commune, street: '' }, geo);
    expect(at('Alger', 'Kouba')).toEqual({ wilayaId: 16, communeId: 1 });
    expect(at('DZ-31', 'inconnue')).toEqual({ wilayaId: 31, communeId: null });
    expect(at('', 'Kouba')).toEqual({ wilayaId: 16, communeId: 1 });
    expect(at('Paris', 'Paris')).toEqual({ wilayaId: null, communeId: null });
  });
});

describe('products', () => {
  const base: StoreProduct = { id: '1', sku: 'A', name: 'Robe', description: '', price: 4500, oldPrice: null, stock: null, weightGrams: null, active: true, images: [], variants: [] };
  const free = (s: string) => s || undefined;
  it('keeps two variants of the same name apart', () => {
    const v = (id: string, sku: string) => ({ id, sku, name: 'Rouge', attributes: {}, price: 4500, stock: 1, active: true });
    const { input, order } = toCreateProduct({ ...base, variants: [v('7', 'R1'), v('8', 'R2')] }, free);
    expect(input.variants!.map((x) => x.name)).toEqual(['Rouge', 'Rouge R2']);
    expect(order).toEqual(['7', '8']);
    expect(input.trackStock).toBe(true);
  });
  it('an article the shop does not count has no quantity', () => expect(toCreateProduct(base, free).input.trackStock).toBe(false));
  it('drops an old price that is not higher', () => expect(toCreateProduct({ ...base, oldPrice: 4000 }, free).input.oldPrice).toBeNull());
});

it('the fingerprint of a content does not depend on the order of its keys (jsonb reorders them)', () => {
  expect(contentHash({ name: 'A', price: 1, variants: { b: 1, a: { y: 2, x: 1 } } })).toBe(contentHash({ price: 1, variants: { a: { x: 1, y: 2 }, b: 1 }, name: 'A', old: undefined }));
  expect(contentHash(['a', 'b'])).not.toBe(contentHash(['b', 'a']));
});

it('in production only a public https shop is called; a name starting with « fc » or « fd » is a shop like another', () => {
  for (const ok of ['https://fdmode.com/', 'https://fcshop.dz/?wc-api=djaber', 'https://fe80store.com', 'https://boutique.dz']) expect([ok, storeUrlAllowed(ok, true)]).toEqual([ok, true]);
  for (const no of ['http://boutique.dz', 'https://localhost', 'https://127.0.0.1', 'https://192.168.1.4', 'https://[::1]', 'https://[fd12:3456::1]', 'https://[fe80::1]', 'https://a:b@boutique.dz', 'x']) expect([no, storeUrlAllowed(no, true)]).toEqual([no, false]);
});
