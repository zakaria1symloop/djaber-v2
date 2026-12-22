import { cardElement, cardSubtitle } from './product-card';

const labels = { order: 'Commander', photos: 'Plus de photos', photo: 'Photo {n}/{total}' };
const id = '01a1e537-beb6-7b43-8512-5aebb3314683';

describe('cardSubtitle (journey J02-1: the price is never the part that gets cut)', () => {
  it('a short line is kept whole', () => {
    const s = cardSubtitle({ productId: id, name: 'T-shirt', price: 1500, priceMax: 1900, imageUrl: null, variants: 'S · M · L · XL' }, labels);
    expect(s).toMatch(/^S · M · L · XL · 1\s500\sDA – 1\s900\sDA$/);
  });
  it('six variants: the variant list is shortened, the full price range stays', () => {
    const variants = '40 · Noir · 40 · Blanc · 41 · Noir · 41 · Blanc · 42 · Noir · 42 · Blanc';
    const s = cardSubtitle({ productId: id, name: 'Chaussures', price: 4500, priceMax: 4800, imageUrl: null, variants }, labels);
    expect(s.length).toBeLessThanOrEqual(80);
    expect(s).toMatch(/4\s500\sDA – 4\s800\sDA$/);
    expect(s).toContain('…');
    expect(s.startsWith('40 · Noir')).toBe(true);
  });
  it('a gallery card keeps « Photo n/total » and the price', () => {
    const variants = Array.from({ length: 8 }, (_, i) => `Variante très longue numéro ${i + 1}`).join(' · ');
    const s = cardSubtitle({ productId: id, name: 'X', price: 125000, imageUrl: 'u', variants, photo: { n: 2, total: 5 } }, labels);
    expect(s.length).toBeLessThanOrEqual(80);
    expect(s.startsWith('Photo 2/5 · ')).toBe(true);
    expect(s).toMatch(/125\s000\sDA$/);
  });
  it('the element uses the same subtitle', () => {
    const c = { productId: id, name: 'Robe', price: 4900, oldPrice: 5900, imageUrl: null, photos: 2 };
    const e = cardElement(c, labels);
    expect(e.subtitle).toBe(cardSubtitle(c, labels));
    expect(e.buttons.map((b) => b.payload)).toEqual([`ORDER:${id}`, `PHOTOS:${id}`]);
  });
});

// 06/12 (PV-DJABER-01 R6 on the card): the price line of a card showed reversed on Messenger in an Arabic conversation. The 29/11 fix
// (`bidiSafeNumbers`) covers the text of a message only. A card line with Arabic letters, and every card of an Arabic conversation,
// carries its amount as the Arabic texts do: the digits without inner space, then « دج ».
describe('cardSubtitle / cardElement — the amount of a card in an Arabic conversation (06/12, PV-DJABER-01 R6)', () => {
  const fr = labels;
  const ar = { order: 'اطلب الآن', photos: 'صور أخرى', photo: 'صورة {n}/{total}' };
  it('French conversation: « Photo 1/3 · 5 200 DA », the variants and the range as before', () => {
    expect(cardSubtitle({ productId: id, name: 'Sac cuir', price: 5200, imageUrl: 'u', photo: { n: 1, total: 3 } }, fr)).toBe('Photo 1/3 · 5\u00a0200\u00a0DA');
    expect(cardSubtitle({ productId: id, name: 'T-shirt', price: 1500, priceMax: 1900, imageUrl: null, variants: 'S · M' }, fr)).toBe('S · M · 1\u00a0500\u00a0DA – 1\u00a0900\u00a0DA');
    expect(cardSubtitle({ productId: id, name: 'Robe', price: 4900, oldPrice: 5900, imageUrl: null }, fr)).toBe('4\u00a0900\u00a0DA (5\u00a0900\u00a0DA)');
  });
  it('Arabic conversation, a gallery card: « صورة 1/3 · 5200 دج » — no space inside the number, the Arabic currency after it, no « DA »', () => {
    const s = cardSubtitle({ productId: id, name: 'Sac cuir', price: 5200, imageUrl: 'u', photo: { n: 1, total: 3 } }, ar);
    expect(s).toBe('صورة 1/3 · 5200\u00a0دج');
    expect(s).not.toMatch(/DA|\d[ \u00a0\u202f]\d|[\u200e\u200f\u202a-\u202e\u2066-\u2069]/u);
  });
  it('Arabic conversation: the plain card, the variants, the price range and the old price', () => {
    expect(cardSubtitle({ productId: id, name: 'Sac cuir', price: 5200, imageUrl: 'u', photos: 3 }, ar)).toBe('5200\u00a0دج');
    expect(cardSubtitle({ productId: id, name: 'T-shirt', price: 1500, priceMax: 1900, imageUrl: null, variants: 'S · M · L' }, ar)).toBe('S · M · L · 1500\u00a0دج – 1900\u00a0دج');
    expect(cardSubtitle({ productId: id, name: 'Robe', price: 124900, oldPrice: 150000, imageUrl: 'u', photo: { n: 2, total: 2 } }, ar)).toBe('صورة 2/2 · 124900\u00a0دج (150000\u00a0دج)');
  });
  it('variants named in Arabic letters make the line right-to-left in a French conversation too: the Arabic amount', () => {
    expect(cardSubtitle({ productId: id, name: 'Robe', price: 4500, imageUrl: null, variants: 'أحمر · أزرق' }, fr)).toBe('أحمر · أزرق · 4500\u00a0دج');
    // (variants dropped because the line is too long: nothing Arabic is left before the price, it stays « 4 500 DA »)
    const long = Array.from({ length: 3 }, () => 'لون طويل جدا جدا جدا جدا جدا جدا جدا جدا جدا جدا جدا جدا جدا جدا جدا جدا جدا جدا').join(' · ');
    expect(cardSubtitle({ productId: id, name: 'Robe', price: 4500, imageUrl: null, variants: long }, fr)).toBe('4\u00a0500\u00a0DA');
  });
  it('Arabic conversation, a long variant list: shortened, the whole price stays and the line fits Meta’s 80 characters', () => {
    const variants = '40 · Noir · 40 · Blanc · 41 · Noir · 41 · Blanc · 42 · Noir · 42 · Blanc · 43 · Noir · 43 · Blanc';
    const s = cardSubtitle({ productId: id, name: 'Chaussures', price: 4500, priceMax: 4800, imageUrl: 'u', variants, photo: { n: 1, total: 4 } }, ar);
    expect(s.length).toBeLessThanOrEqual(80);
    expect(s.startsWith('صورة 1/4 · 40 · Noir')).toBe(true);
    expect(s.endsWith('… · 4500\u00a0دج – 4800\u00a0دج')).toBe(true);
  });
  it('the title: an amount written in a name with Arabic letters is carried the same way; no other number of a name is touched', () => {
    const e = (name: string, l = ar) => cardElement({ productId: id, name, price: 2000, imageUrl: null }, l).title;
    expect(e('عرض خاص 2 000 DA')).toBe('عرض خاص 2000\u00a0دج');
    expect(e('عرض 2\u00a0000\u00a0DA', fr)).toBe('عرض 2000\u00a0دج');
    expect(e('ايفون 12 256 جيغا')).toBe('ايفون 12 256 جيغا');
    expect(e('Pack promo 2 000 DA')).toBe('Pack promo 2 000 DA');
    expect(e('Robe satin bordeaux', fr)).toBe('Robe satin bordeaux');
  });
  it('the element of an Arabic conversation: Arabic buttons, the Arabic amount', () => {
    const e = cardElement({ productId: id, name: 'Sac cuir', price: 5200, imageUrl: 'u', photos: 3 }, ar);
    expect(e).toMatchObject({ title: 'Sac cuir', subtitle: '5200\u00a0دج', buttons: [{ title: 'اطلب الآن' }, { title: 'صور أخرى' }] });
  });
});

describe('productCards (journey re-run J03r-4: a sold-out variant is never offered on the card)', () => {
  const robe = (o: { sellOutOfStock?: boolean; trackStock?: boolean } = {}) => ({
    id,
    name: 'Robe kabyle brodée',
    description: null,
    price: 4900,
    oldPrice: null,
    hasVariants: true,
    trackStock: o.trackStock ?? true,
    sellOutOfStock: o.sellOutOfStock ?? false,
    moderationStatus: 'approved',
    approvedSnapshot: null,
    variants: [
      { id: 'v-s', name: 'S', price: 4900, stock: 5 },
      { id: 'v-m', name: 'M', price: 4900, stock: 5 },
      { id: 'v-l', name: 'L', price: 4600, stock: 0 },
      { id: 'v-xl', name: 'XL', price: 5200, stock: 2 },
    ],
  });
  const db = (row: ReturnType<typeof robe>, reserved: { productId: string; variantId: string | null; reserved: number }[] = []) =>
    ({ product: { findMany: async () => [row] }, productImage: { findMany: async () => [] }, $queryRaw: async () => reserved }) as never;
  it('« S · M · XL », the range of the offered variants (L at 0 and its lower price left out)', async () => {
    const { productCards } = await import('./product-card');
    const [c] = await productCards(db(robe()), [id], { ai: true });
    expect(c).toMatchObject({ variants: 'S · M · XL', price: 4900, priceMax: 5200 });
  });
  it('sold beyond stock, or stock not tracked: every variant stays', async () => {
    const { productCards } = await import('./product-card');
    expect((await productCards(db(robe({ sellOutOfStock: true })), [id], { ai: true }))[0]!.variants).toBe('S · M · L · XL');
    expect((await productCards(db(robe({ trackStock: false })), [id], { ai: true }))[0]!.variants).toBe('S · M · L · XL');
  });
});
