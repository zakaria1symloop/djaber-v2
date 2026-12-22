// 03 §37 ORD "Import orders" — column auto-mapping, "SKU×qty;SKU×qty" parsing and per-row validation.
import { autoMapOrders, buildOrderRow, findOffice, isServicesFile, itemReadings, lookupItem, missingOrderColumns, namedOffice, officeInAddress, parseItems, parseOrderDate, readDeliveryCell, resolveWilaya, type ImportCatalog, type ImportItem, type ImportOffice } from './order-import-rows';

const ROBE: ImportItem = { productId: 'p1', variantId: null, name: 'Robe', hasVariants: false, trackStock: true, available: 3, price: 4500 };
const KAB: ImportItem = { productId: 'p2', variantId: null, name: 'Kabyle', hasVariants: true, trackStock: true, available: null, price: 5000 };
const KAB_M: ImportItem = { productId: 'p2', variantId: 'v1', name: 'Kabyle · M', hasVariants: true, trackStock: true, available: 5, price: 5000 };
const cat = (): ImportCatalog => ({
  skus: new Map([
    ['ROBE-01', ROBE],
    ['KAB', KAB],
    ['KAB-M', KAB_M],
  ]),
  names: new Map([
    ['robe', ROBE],
    ['kabyle', KAB],
    ['kabyle m', KAB_M],
  ]),
  wilayas: new Map([
    [16, { id: 16, nameFr: 'Alger', nameAr: 'الجزائر', served: true, homePrice: 400 }],
    [19, { id: 19, nameFr: 'Sétif', served: false, homePrice: 600 }],
  ]),
  communes: new Map([[16, new Map([['bab ezzouar', 1601]])]]),
  existingPhones: new Set(['0555123456']),
});
const mapping = autoMapOrders(['Nom', 'Téléphone', 'Wilaya', 'Commune', 'Adresse', 'Articles', 'Note']);
const raw = (over: Record<string, string> = {}) => ({ Nom: 'Amine Benali', Téléphone: '0555 12 34 56', Wilaya: '16', Commune: 'Bab Ezzouar', Adresse: 'Cité 200 logements Bt 4', Articles: 'ROBE-01×2', Note: '', ...over });

describe('order import rows', () => {
  it('auto-maps French headers; required columns', () => {
    expect(mapping).toEqual({ clientName: 'Nom', phone: 'Téléphone', wilaya: 'Wilaya', commune: 'Commune', address: 'Adresse', items: 'Articles', note: 'Note' });
    expect(missingOrderColumns({ clientName: 'Nom' })).toEqual(['phone', 'wilaya', 'address', 'items']);
  });
  it('parses SKU×qty lists', () => {
    expect(parseItems('ROBE-01×2;KAB-M x 1;SAC')).toEqual([
      { sku: 'ROBE-01', quantity: 2, raw: 'ROBE-01×2' },
      { sku: 'KAB-M', quantity: 1, raw: 'KAB-M x 1' },
      { sku: 'SAC', quantity: 1, raw: 'SAC' },
    ]);
    // the Djaber export: « name · variant × quantity × unit price » ; ZR Express: « name variant x2, name x1 »
    expect(parseItems('Kabyle · M × 2 × 5000 ; Robe × 1 × 4500')).toEqual([
      { sku: 'Kabyle · M', quantity: 2, raw: 'Kabyle · M × 2 × 5000' },
      { sku: 'Robe', quantity: 1, raw: 'Robe × 1 × 4500' },
    ]);
    expect(parseItems('Kabyle M x2, Robe x1')!.map((i) => [i.sku, i.quantity])).toEqual([['Kabyle M', 2], ['Robe', 1]]);
    expect(parseItems('')).toBeNull();
  });
  describe('IMX-024 (21/12): a SKU or a name that itself ends with a size « 40X60 »', () => {
    const FRAME: ImportItem = { productId: 'p7', variantId: null, name: 'Cadre photo 40X60', hasVariants: false, trackStock: true, available: 50, price: 1200 };
    const withFrame = (): ImportCatalog => {
      const c = cat();
      c.skus.set('CADRE-AB12-40X60', FRAME);
      c.names.set('cadre photo 40x60', FRAME);
      return c;
    };
    const read = (cell: string) => buildOrderRow(2, raw({ Articles: cell }), mapping, withFrame(), new Map());
    it('« SKU×2 », « SKU x2 », « SKU * 2 »: the glued X of the size is not a quantity', () => {
      expect(parseItems('CADRE-AB12-40X60×2')).toEqual([{ sku: 'CADRE-AB12-40X60', quantity: 2, raw: 'CADRE-AB12-40X60×2' }]);
      expect(parseItems('CADRE-AB12-40X60 x2')).toEqual([{ sku: 'CADRE-AB12-40X60', quantity: 2, raw: 'CADRE-AB12-40X60 x2' }]);
      expect(parseItems('CADRE-AB12-40X60 * 2')).toEqual([{ sku: 'CADRE-AB12-40X60', quantity: 2, raw: 'CADRE-AB12-40X60 * 2' }]);
      for (const cell of ['CADRE-AB12-40X60×2', 'CADRE-AB12-40X60 x2', 'cadre-ab12-40x60x2']) expect([cell, read(cell).ok, read(cell).values.items.map((i) => [i.productId, i.quantity])]).toEqual([cell, true, [['p7', 2]]]);
    });
    it('the SKU alone is 1 unit; the name × 2 and the export line « name × 2 × 1200 » are 2 units', () => {
      expect(read('CADRE-AB12-40X60').values.items).toMatchObject([{ productId: 'p7', quantity: 1 }]);
      expect(read('Cadre photo 40X60 × 2').values.items).toMatchObject([{ productId: 'p7', quantity: 2 }]);
      expect(read('Cadre photo 40X60 × 2 × 1200').values.items).toMatchObject([{ productId: 'p7', quantity: 2 }]);
      expect(read('ROBE-01×1;CADRE-AB12-40X60×3').values.items.map((i) => [i.productId, i.quantity])).toEqual([['p1', 1], ['p7', 3]]);
    });
    it('the readings of a line, the preferred one first; the older reading is still tried by the catalogue lookup', () => {
      expect(itemReadings('A-40X60×2')).toEqual([{ sku: 'A-40X60', quantity: 2 }, { sku: 'A-40', quantity: 60 }]);
      expect(itemReadings('Robe × 1 × 4500')).toEqual([{ sku: 'Robe', quantity: 1 }]);
      expect(itemReadings('ROBE-01x2')).toEqual([{ sku: 'ROBE-01', quantity: 2 }]);
      expect(itemReadings('Robe × 1 × 4500,50')).toEqual([{ sku: 'Robe', quantity: 1 }]);
      expect(itemReadings('Robe × 1,5')).toEqual([{ sku: 'Robe × 1,5', quantity: 1 }]);
      // a glued « SKUx2x4500 » (quantity then price, no space): the reference « ROBE-01x2 » names nothing, « ROBE-01 » × 2 does
      expect(lookupItem(cat(), parseItems('ROBE-01x2x4500')![0]!)).toMatchObject({ hit: ROBE, quantity: 2, sku: 'ROBE-01' });
      // unknown either way: the error names the reference as written
      expect(read('NOPE-40X60×2').errors).toEqual([{ field: 'items', code: 'NOT_FOUND', params: { sku: 'NOPE-40X60' } }]);
    });
    it('quantities stay checked: 0 and beyond 10 000 are unreadable', () => {
      expect(parseItems('ROBE-01×0')).toBeNull();
      expect(parseItems('ROBE-01×10001')).toBeNull();
      expect(parseItems('Robe × 0 × 4500')).toBeNull();
    });
  });
  it('wilaya by code, "16 - Alger" or name', () => {
    const w = cat().wilayas;
    expect(resolveWilaya('16', w)).toBe(16);
    expect(resolveWilaya('16 - Alger', w)).toBe(16);
    expect(resolveWilaya('alger', w)).toBe(16);
    expect(resolveWilaya('الجزائر', w)).toBe(16); // an export viewed in Arabic
  });
  it('PV 08/11: a file exported by Djaber is read back — standard and ZR Express columns, articles by name, Arabic wilaya', () => {
    expect(autoMapOrders(['Client', 'Tel 1', 'Tel 2', 'Wilaya', 'Commune', 'Adresse', 'Produit', 'Total', 'Stop desk', 'Référence'])).toEqual({ clientName: 'Client', phone: 'Tel 1', wilaya: 'Wilaya', commune: 'Commune', address: 'Adresse', items: 'Produit', stopdesk: 'Stop desk' });
    expect(autoMapOrders(['N°', 'Date', 'Client', 'Téléphone', 'Wilaya', 'Commune', 'Adresse', 'Articles', 'Total'])).toMatchObject({ clientName: 'Client', phone: 'Téléphone', items: 'Articles' });
    const exported = buildOrderRow(2, raw({ Articles: 'Kabyle · M × 2 × 5000 ; Robe × 1 × 4500', Wilaya: 'الجزائر' }), mapping, cat(), new Map());
    expect(exported).toMatchObject({ ok: true, values: { wilayaId: 16, items: [{ productId: 'p2', variantId: 'v1', quantity: 2 }, { productId: 'p1', variantId: null, quantity: 1 }] } });
    const zr = buildOrderRow(3, raw({ Articles: 'Kabyle M x1, Robe x1' }), mapping, cat(), new Map());
    expect(zr.values.items.map((i) => [i.variantId ?? i.productId, i.quantity])).toEqual([['v1', 1], ['p1', 1]]);
    expect(zr.ok).toBe(true);
  });
  it('a valid row: existing client, commune resolved, informative total', () => {
    const r = buildOrderRow(2, raw(), mapping, cat(), new Map());
    expect(r).toMatchObject({ ok: true, client: 'existing', values: { phone: '0555123456', wilayaId: 16, communeId: 1601 }, total: 9400 });
  });
  it('errors: phone, unknown SKU, variant required, wilaya not served, stock taken by the rows above', () => {
    const c = cat();
    const taken = new Map<string, number>();
    expect(buildOrderRow(2, raw({ Téléphone: '123' }), mapping, c, taken).errors).toEqual([{ field: 'phone', code: 'VALIDATION_ERROR', params: { rule: 'validation.phone' } }]);
    expect(buildOrderRow(3, raw({ Articles: 'NOPE×1' }), mapping, c, taken).errors).toEqual([{ field: 'items', code: 'NOT_FOUND', params: { sku: 'NOPE' } }]);
    expect(buildOrderRow(4, raw({ Articles: 'KAB×1' }), mapping, c, taken).errors[0]).toMatchObject({ code: 'VARIANT_REQUIRED' });
    expect(buildOrderRow(5, raw({ Wilaya: 'Sétif' }), mapping, c, taken).errors[0]).toMatchObject({ code: 'WILAYA_NOT_SERVED' });
    expect(buildOrderRow(6, raw({ Articles: 'ROBE-01×2' }), mapping, c, taken).ok).toBe(true);
    expect(buildOrderRow(7, raw({ Articles: 'ROBE-01×2' }), mapping, c, taken).errors[0]).toEqual({ field: 'items', code: 'ORDER_INSUFFICIENT_STOCK', params: { product: 'Robe', available: 1 } });
  });

  describe('row 80 (client list 29/11): stock left by the unconfirmed orders', () => {
    const withItem = (over: Partial<ImportItem>): ImportCatalog => {
      const c = cat();
      c.skus.set('SAC', { productId: 'p9', variantId: null, name: 'Sac', hasVariants: false, trackStock: true, available: 14, price: 1000, ...over });
      return c;
    };
    it('refused beyond the free stock (more reserved than in stock ⇒ 0 available)', () => {
      expect(buildOrderRow(2, raw({ Articles: 'SAC×1' }), mapping, withItem({ available: -6 }), new Map()).errors).toEqual([{ field: 'items', code: 'ORDER_INSUFFICIENT_STOCK', params: { product: 'Sac', available: 0 } }]);
    });
    it('sold out of stock: imported, the units beyond the stock are a warning per row and the rows count together', () => {
      const c = withItem({ backorder: true });
      const taken = new Map<string, number>();
      const row = (n: number, qty: string) => buildOrderRow(n, raw({ Articles: qty }), mapping, c, taken);
      expect(row(2, 'SAC×10')).not.toHaveProperty('warnings');
      expect(row(3, 'SAC×30')).toMatchObject({ ok: true, errors: [], warnings: [{ field: 'items', code: 'ORDER_INSUFFICIENT_STOCK', params: { product: 'Sac', beyond: 26 } }] });
      expect(row(4, 'SAC×30').warnings).toEqual([{ field: 'items', code: 'ORDER_INSUFFICIENT_STOCK', params: { product: 'Sac', beyond: 30 } }]);
      // two lines of the same product in a row: one warning, the whole excess
      expect(row(5, 'SAC×2;SAC×3').warnings).toEqual([{ field: 'items', code: 'ORDER_INSUFFICIENT_STOCK', params: { product: 'Sac', beyond: 5 } }]);
    });
  });

  describe('row 80 / PV-03 D3 (21/12): orders delivered to a courier office (stop desk)', () => {
    const CENTRE: ImportOffice = { id: '0190a000-0000-7000-8000-000000000001', name: 'Yalidine Alger Centre', address: 'Rue Didouche Mourad', code: '160101', communeId: 1602 };
    const BAB: ImportOffice = { id: '0190a000-0000-7000-8000-000000000002', name: 'Bureau 16-1', address: null, code: '16-1', communeId: 1601 };
    const BAB_TWIN: ImportOffice = { id: '0190a000-0000-7000-8000-000000000003', name: 'Bureau 16-1', address: null, code: 'zr-16-1', communeId: 1609 };
    const officeCat = (offices: ImportOffice[] = [CENTRE, BAB_TWIN, BAB]): ImportCatalog => {
      const c = cat();
      c.wilayas.set(16, { id: 16, nameFr: 'Alger', nameAr: 'الجزائر', served: true, homePrice: 400, stopdeskPrice: 250, officeServed: true });
      c.wilayas.set(31, { id: 31, nameFr: 'Oran', served: true, homePrice: 800, stopdeskPrice: 0, officeServed: false });
      c.offices = new Map([[16, offices]]);
      return c;
    };
    const row = (over: Record<string, string>, c = officeCat(), m = mapping) => buildOrderRow(2, raw(over), m, c, new Map());
    const typed = autoMapOrders(['Nom', 'Téléphone', 'Wilaya', 'Commune', 'Adresse', 'Type de livraison', 'Stop desk', 'Articles']);

    it('auto-maps « Type de livraison » and « Stop desk » / « Bureau » (fr / en / ar), never the fee column « Livraison »', () => {
      expect(typed).toMatchObject({ deliveryType: 'Type de livraison', stopdesk: 'Stop desk', address: 'Adresse' });
      expect(autoMapOrders(['Customer name', 'Phone', 'Wilaya', 'Commune', 'Address', 'Delivery type', 'Office', 'Items', 'Note', 'Order date'])).toEqual({ clientName: 'Customer name', phone: 'Phone', wilaya: 'Wilaya', commune: 'Commune', address: 'Address', deliveryType: 'Delivery type', stopdesk: 'Office', items: 'Items', note: 'Note', orderedAt: 'Order date' });
      // the example file of the import screen (apps/web … order-import.tsx ORDER_TEMPLATE_HEADERS), in its three languages
      expect(Object.keys(autoMapOrders(['Nom client', 'Téléphone', 'Wilaya', 'Commune', 'Adresse', 'Type de livraison', 'Bureau', 'Articles', 'Note', 'Date de commande']))).toHaveLength(10);
      expect(Object.keys(autoMapOrders(['الاسم الكامل', 'الهاتف', 'الولاية', 'البلدية', 'العنوان', 'نوع التوصيل', 'المكتب', 'المنتجات', 'ملاحظة', 'تاريخ الطلب']))).toHaveLength(10);
      // our own export: « Adresse / bureau » is the address, « Livraison » (the fee) and « Livraison (statut) » are no delivery type
      expect(autoMapOrders(['N°', 'Date', 'Client', 'Téléphone', 'Wilaya', 'Commune', 'Adresse / bureau', 'Articles (nom × qté × prix)', 'Livraison', 'Livraison (statut)', 'Transporteur'])).toEqual({ orderedAt: 'Date', clientName: 'Client', phone: 'Téléphone', wilaya: 'Wilaya', commune: 'Commune', address: 'Adresse / bureau', items: 'Articles (nom × qté × prix)' });
    });
    it('a file that says the delivery type in a column needs no address column', () => {
      expect(missingOrderColumns({ clientName: 'a', phone: 'b', items: 'c', wilaya: 'd', stopdesk: 'e' })).toEqual([]);
      expect(missingOrderColumns({ clientName: 'a', phone: 'b', items: 'c', wilaya: 'd', deliveryType: 'e' })).toEqual([]);
      expect(missingOrderColumns({ clientName: 'a', phone: 'b', items: 'c', wilaya: 'd' })).toEqual(['address']);
      expect(missingOrderColumns({ clientName: 'a', phone: 'b', items: 'c', stopdesk: 'e' })).toEqual(['wilaya']);
    });
    it('reads a delivery cell: words, flags, an office named; an unknown word is unreadable in « Type de livraison » only', () => {
      for (const w of ['Bureau', 'bureau', 'Stop desk', 'stop-desk', 'Stopdesk', 'Office', 'Point relais', 'مكتب', 'المكتب']) expect([w, readDeliveryCell(w, false)]).toEqual([w, { kind: 'office', name: null }]);
      for (const w of ['Domicile', 'À domicile', 'Home', 'منزل', 'للمنزل']) expect([w, readDeliveryCell(w, false)]).toEqual([w, { kind: 'home' }]);
      expect(readDeliveryCell('', false)).toEqual({ kind: 'none' });
      expect(readDeliveryCell('Express', false)).toEqual({ kind: 'unknown' });
      expect(readDeliveryCell('1', false)).toEqual({ kind: 'unknown' });
      expect(readDeliveryCell('Bureau Yalidine Alger Centre', false)).toEqual({ kind: 'office', name: 'Bureau Yalidine Alger Centre' });
      // an office may itself be called « Bureau 16-1 »: the cell is kept as written, the lookup tries it whole, then what follows the word
      expect(readDeliveryCell('Bureau 16-1', true)).toEqual({ kind: 'office', name: 'Bureau 16-1' });
      expect(namedOffice([CENTRE, BAB], 'Bureau 16-1')).toBe(BAB);
      expect(namedOffice([CENTRE, BAB], 'Bureau Yalidine Alger Centre')).toBe(CENTRE);
      expect(namedOffice([CENTRE, BAB], 'Stop desk 160101')).toBe(CENTRE);
      expect(namedOffice([CENTRE, BAB], 'Bureau Inconnu')).toBeNull();
      for (const w of ['1', '1.0', 'oui', 'Yes', 'x', 'نعم']) expect([w, readDeliveryCell(w, true)]).toEqual([w, { kind: 'office', name: null }]);
      for (const w of ['0', 'non', 'No', 'لا']) expect([w, readDeliveryCell(w, true)]).toEqual([w, { kind: 'home' }]);
      expect(readDeliveryCell('Yalidine Alger Centre', true)).toEqual({ kind: 'office', name: 'Yalidine Alger Centre' });
      expect(readDeliveryCell('160101', true)).toEqual({ kind: 'office', name: '160101' });
    });
    it('finds an office by name, « name — address » (the export), code or id; the one of the row\'s commune first', () => {
      const all = [CENTRE, BAB_TWIN, BAB];
      expect(findOffice(all, 'yalidine alger centre', { codes: false })).toBe(CENTRE);
      expect(findOffice(all, 'Yalidine Alger Centre — Rue Didouche Mourad', { codes: false })).toBe(CENTRE);
      // the address of the office changed since the export: the name before « — » still finds it
      expect(findOffice(all, 'Yalidine Alger Centre — 12 rue Hassiba', { codes: false })).toBe(CENTRE);
      expect(findOffice(all, '160101', { codes: true })).toBe(CENTRE);
      expect(findOffice(all, '160101', { codes: false })).toBeNull();
      expect(findOffice(all, CENTRE.id, { codes: true })).toBe(CENTRE);
      expect(findOffice(all, 'Bureau 16-1', { codes: false })).toBe(BAB_TWIN);
      expect(findOffice(all, 'Bureau 16-1', { codes: false, communeId: 1601 })).toBe(BAB);
      expect(findOffice(all, 'Inconnu', { codes: true })).toBeNull();
      expect(findOffice([], 'Bureau 16-1', { codes: true })).toBeNull();
    });
    it('reads the address cell: the word alone, the word + a name, an exact office name, « Agence <name> »; a street address stays one', () => {
      const all = [CENTRE, BAB];
      expect(officeInAddress('Bureau', all)).toEqual({ desk: null, name: null });
      expect(officeInAddress('مكتب', all)).toEqual({ desk: null, name: null });
      expect(officeInAddress('Bureau Yalidine Alger Centre — Rue Didouche Mourad', all)).toEqual({ desk: CENTRE, name: null });
      expect(officeInAddress('Stop desk : Yalidine Alger Centre', all)).toEqual({ desk: CENTRE, name: null });
      expect(officeInAddress('Office 160101', all)).toEqual({ desk: CENTRE, name: null });
      expect(officeInAddress('Bureau 16-1', all)).toEqual({ desk: BAB, name: null });
      expect(officeInAddress('Bureau Bureau 16-1', all)).toEqual({ desk: BAB, name: null });
      expect(officeInAddress('Yalidine Alger Centre', all)).toEqual({ desk: CENTRE, name: null });
      expect(officeInAddress('Agence Yalidine Alger Centre', all)).toEqual({ desk: CENTRE, name: null });
      expect(officeInAddress('Stop desk Bab Ezzouar', all)).toEqual({ desk: null, name: 'Bab Ezzouar' });
      for (const street of ['Cité 200 logements Bt 4', 'Agence Mobilis, rue Hassiba', 'Bureau de poste, cité 20 Août', 'Bureautique Center, rue 5', 'مكتب البريد حي النصر', '160101', '']) expect([street, officeInAddress(street, all)]).toEqual([street, null]);
    });

    it('IMX-005: « bureau », « Stop desk », « office », « مكتب » in the address ⇒ office order at the office fee, no address asked', () => {
      for (const word of ['bureau', 'Bureau', 'stop desk', 'Stopdesk', 'office', 'مكتب']) {
        const r = row({ Adresse: word });
        expect([word, r.ok, r.errors, r.values.isStopdesk, r.values.stopdeskId, r.values.address, r.total]).toEqual([word, true, [], true, null, null, 9250]);
        expect(r).not.toHaveProperty('warnings');
      }
    });
    it('IMX-001 / 002: what Commandes › Exporter writes comes back — « Bureau <office> », « Bureau » alone, « Office … », « المكتب … »', () => {
      expect(row({ Adresse: 'Bureau Yalidine Alger Centre — Rue Didouche Mourad' })).toMatchObject({ ok: true, total: 9250, values: { isStopdesk: true, stopdeskId: CENTRE.id, stopdeskName: 'Yalidine Alger Centre', address: null, communeId: 1601 } });
      expect(row({ Adresse: 'Office Bureau 16-1' }).values).toMatchObject({ isStopdesk: true, stopdeskId: BAB.id });
      expect(row({ Adresse: 'المكتب Yalidine Alger Centre', Wilaya: 'الجزائر' }).values).toMatchObject({ isStopdesk: true, stopdeskId: CENTRE.id, wilayaId: 16 });
      // an office order saved without an office (CMD-1049): « Bureau » alone, the wilaya and the commune
      expect(row({ Adresse: 'Bureau' }).values).toMatchObject({ isStopdesk: true, stopdeskId: null, stopdeskName: null, communeId: 1601 });
      // an office row without a commune takes the commune of its office
      expect(row({ Adresse: 'Bureau Yalidine Alger Centre', Commune: '' }).values).toMatchObject({ stopdeskId: CENTRE.id, commune: null, communeId: 1602 });
      // a home row is unchanged and carries no office field
      const home = row({});
      expect(home).toMatchObject({ ok: true, total: 9400 });
      expect(home.values).not.toHaveProperty('isStopdesk');
    });
    it('IMX-006: an office named but not found ⇒ still an office order at the office fee, with a warning that names it', () => {
      const r = row({ Adresse: 'Stop desk Bab Ezzouar' });
      expect(r).toMatchObject({ ok: true, errors: [], total: 9250, values: { isStopdesk: true, stopdeskId: null, address: 'Stop desk Bab Ezzouar' } });
      expect(r.warnings).toEqual([{ field: 'stopdesk', code: 'NOT_FOUND', params: { office: 'Bab Ezzouar', wilaya: 'Alger', offices: 3 } }]);
      // no courier connected: no office is known at all — said by `offices: 0`
      const none = row({ Adresse: 'Bureau Yalidine Alger Centre' }, officeCat([]));
      expect(none).toMatchObject({ ok: true, total: 9250, values: { isStopdesk: true, stopdeskId: null } });
      expect(none.warnings).toEqual([{ field: 'stopdesk', code: 'NOT_FOUND', params: { office: 'Yalidine Alger Centre', wilaya: 'Alger', offices: 0 } }]);
      // the catalogue of an older caller (no office list, no office price): still an office row
      expect(row({ Adresse: 'Bureau' }, cat())).toMatchObject({ ok: true, total: 9000, values: { isStopdesk: true, stopdeskId: null } });
    });
    it('IMX-007 / 008: a « Type de livraison » column and a « Stop desk » column (ZR Express: 1 / 0) decide; the type column wins', () => {
      const t = (Adresse: string, type: string, sd: string) => buildOrderRow(2, { ...raw({ Adresse }), 'Type de livraison': type, 'Stop desk': sd }, typed, officeCat(), new Map());
      expect(t('', 'Bureau', '')).toMatchObject({ ok: true, total: 9250, values: { isStopdesk: true, address: null } });
      expect(t('', 'Stop desk', '')).toMatchObject({ ok: true, values: { isStopdesk: true } });
      expect(t('', '', '1')).toMatchObject({ ok: true, total: 9250, values: { isStopdesk: true, stopdeskId: null } });
      const home = t('Cité 200 logements Bt 4', 'Domicile', '0');
      expect(home).toMatchObject({ ok: true, total: 9400, values: { address: 'Cité 200 logements Bt 4' } });
      expect(home.values).not.toHaveProperty('isStopdesk');
      // an office row that also carries a street: office fee, the street is kept
      expect(t('Cité 200 logements Bt 4', 'Bureau', '1')).toMatchObject({ ok: true, total: 9250, values: { isStopdesk: true, address: 'Cité 200 logements Bt 4' } });
      // the office named in the « Stop desk » / « Bureau » column, by name or by the courier's code
      expect(t('', '', 'Yalidine Alger Centre').values).toMatchObject({ isStopdesk: true, stopdeskId: CENTRE.id });
      expect(t('', 'Bureau', '160101').values).toMatchObject({ isStopdesk: true, stopdeskId: CENTRE.id });
      expect(t('', '', 'Bureau 16-1').values).toMatchObject({ isStopdesk: true, stopdeskName: 'Bureau 16-1' });
      expect(t('', 'Bureau Yalidine Alger Centre', '').values).toMatchObject({ isStopdesk: true, stopdeskId: CENTRE.id });
      // named in a column but not found: the warning names it without the word « Bureau »
      expect(t('', '', 'Bureau Hydra').warnings).toEqual([{ field: 'stopdesk', code: 'NOT_FOUND', params: { office: 'Hydra', wilaya: 'Alger', offices: 3 } }]);
      expect(t('', '', 'Agence Hydra').warnings).toEqual([{ field: 'stopdesk', code: 'NOT_FOUND', params: { office: 'Agence Hydra', wilaya: 'Alger', offices: 3 } }]);
      // « Domicile » wins over a « Bureau … » address and over Stop desk = 1; the address is then checked as a street address
      expect(t('Bureau', 'Domicile', '1').errors).toEqual([{ field: 'address', code: 'VALIDATION_ERROR', params: { rule: 'validation.address' } }]);
      expect(t('Bureau de la wilaya, cité 5', '', '0')).toMatchObject({ ok: true, total: 9400 });
      // a home row with no address is still refused, and an unreadable type says so
      expect(t('', '', '0').errors).toEqual([{ field: 'address', code: 'VALIDATION_ERROR', params: { rule: 'validation.address' } }]);
      expect(t('Cité 200 logements Bt 4', 'Express', '').errors).toEqual([{ field: 'deliveryType', code: 'VALIDATION_ERROR', params: { rule: 'validation.invalid', value: 'Express' } }]);
    });
    it('an office row in a wilaya whose grid has no office price is refused with its reason; the wilaya stays required', () => {
      expect(row({ Wilaya: 'Oran', Commune: '', Adresse: 'Bureau' }).errors).toEqual([{ field: 'wilaya', code: 'WILAYA_NOT_SERVED', params: { reason: 'stopdesk', wilaya: 'Oran' } }]);
      expect(row({ Wilaya: '', Adresse: 'Bureau' }).errors).toEqual([{ field: 'wilaya', code: 'VALIDATION_ERROR', params: { rule: 'validation.wilaya' } }]);
      expect(row({ Wilaya: 'Sétif', Adresse: 'Bureau' }).errors).toEqual([{ field: 'wilaya', code: 'WILAYA_NOT_SERVED' }]);
    });
    it('a service delivered to an office keeps its delivery; a service with no wilaya has none', () => {
      const c = officeCat();
      c.skus.set('RET', { productId: 's1', variantId: null, name: 'Retouche', hasVariants: false, trackStock: false, available: null, price: 1500 });
      expect(row({ Articles: 'RET×1', Adresse: 'Bureau' }, c)).toMatchObject({ ok: true, total: 1750, values: { isStopdesk: true } });
      const none = row({ Articles: 'RET×1', Wilaya: '', Commune: '', Adresse: '' }, c);
      expect(none).toMatchObject({ ok: true, noDelivery: true, total: 1500 });
      expect(none.values).not.toHaveProperty('isStopdesk');
    });
  });

  describe('row 102 (client list 29/11): orders of services only', () => {
    const c = cat();
    c.skus.set('RET', { productId: 's1', variantId: null, name: 'Retouche', hasVariants: false, trackStock: false, available: null, price: 1500 });
    const empty = { Wilaya: '', Commune: '', Adresse: '' };
    it('no wilaya, commune nor address needed: no delivery, no fee', () => {
      expect(buildOrderRow(2, raw({ ...empty, Articles: 'RET×2' }), mapping, c, new Map())).toMatchObject({ ok: true, noDelivery: true, total: 3000, values: { wilayaId: null, wilaya: null, communeId: null, address: null } });
      // what cannot be a delivery address is left out
      expect(buildOrderRow(2, raw({ Wilaya: '-', Adresse: '-', Articles: 'RET×1' }), mapping, c, new Map())).toMatchObject({ ok: true, noDelivery: true, total: 1500, values: { wilaya: null, commune: null } });
    });
    it('a complete address of the file is kept (delivered as before)', () => {
      const r = buildOrderRow(2, raw({ Articles: 'RET×1' }), mapping, c, new Map());
      expect(r).toMatchObject({ ok: true, total: 1900, values: { wilayaId: 16, communeId: 1601 } });
      expect(r.noDelivery).toBeUndefined();
    });
    it('a mixed order still needs them', () => {
      expect(buildOrderRow(2, raw({ ...empty, Articles: 'RET×1;ROBE-01×1' }), mapping, c, new Map()).errors.map((e) => e.field)).toEqual(['wilaya', 'address']);
    });
    it('the wilaya / address columns are only missing when an order of the file is delivered', () => {
      const m = autoMapOrders(['Nom', 'Téléphone', 'Articles']);
      const line = (Articles: string) => ({ Nom: 'A', Téléphone: '0555123456', Articles });
      expect(missingOrderColumns(m)).toEqual(['wilaya', 'address']);
      expect(missingOrderColumns(m, { servicesFile: true })).toEqual([]);
      expect(isServicesFile([line('RET×1'), line('NOPE×1')], m, c)).toBe(true);
      expect(isServicesFile([line('RET×1'), line('ROBE-01×1')], m, c)).toBe(false);
      expect(isServicesFile([line('RET×1;ROBE-01×1')], m, c)).toBe(false);
      expect(isServicesFile([line('NOPE×1')], m, c)).toBe(false);
    });
  });

  describe('L80 (client list 22/11): the order date comes from the file', () => {
    const iso = (s: string) => parseOrderDate(s)?.toISOString() ?? null;
    it('auto-maps the « Date » column of our export (fr / ar / en) and the usual names', () => {
      expect(autoMapOrders(['N°', 'Date', 'Heure', 'Client', 'Téléphone', 'Wilaya', 'Adresse / stop-desk', 'Articles (nom × qté × prix)'])).toMatchObject({ orderedAt: 'Date', clientName: 'Client', address: 'Adresse / stop-desk' });
      // owner decision 25/11: the export header is now « Adresse / bureau » (« Address / office », « العنوان / المكتب »); older files keep importing
      expect(autoMapOrders(['N°', 'Date', 'Client', 'Téléphone', 'Wilaya', 'Adresse / bureau', 'Articles (nom × qté × prix)'])).toMatchObject({ clientName: 'Client', address: 'Adresse / bureau' });
      expect(autoMapOrders(['No.', 'Date', 'Client', 'Phone', 'Wilaya', 'Address / office'])).toMatchObject({ address: 'Address / office' });
      expect(autoMapOrders(['التاريخ', 'العميل', 'الهاتف', 'العنوان / المكتب'])).toMatchObject({ address: 'العنوان / المكتب' });
      expect(autoMapOrders(['التاريخ', 'العميل', 'الهاتف'])).toMatchObject({ orderedAt: 'التاريخ', clientName: 'العميل', phone: 'الهاتف' });
      expect(autoMapOrders(['Order date', 'Client'])).toMatchObject({ orderedAt: 'Order date' });
      expect(autoMapOrders(['Date de commande'])).toEqual({ orderedAt: 'Date de commande' });
      // a delivery date is not the order date
      expect(autoMapOrders(['Date livraison'])).toEqual({});
    });
    it('reads Algiers wall time (UTC+1) and stores UTC: dd/mm/yyyy [hh:mm], yyyy-mm-dd [hh:mm], Excel serial, ISO instant', () => {
      expect(iso('20/11/2026 15:38')).toBe('2026-11-20T14:38:00.000Z');
      expect(iso('20/11/2026')).toBe('2026-11-19T23:00:00.000Z');
      expect(iso('5/3/2026 9:05')).toBe('2026-03-05T08:05:00.000Z');
      expect(iso('20-11-2026 15h38')).toBe('2026-11-20T14:38:00.000Z');
      expect(iso('20.11.26')).toBe('2026-11-19T23:00:00.000Z');
      expect(iso('2026-11-20 15:38:20')).toBe('2026-11-20T14:38:20.000Z');
      expect(iso('2026-11-20T15:38')).toBe('2026-11-20T14:38:00.000Z');
      expect(iso('2026-11-20')).toBe('2026-11-19T23:00:00.000Z');
      expect(iso('2026-11-20T14:38:00.000Z')).toBe('2026-11-20T14:38:00.000Z');
      expect(iso('2026-11-20T15:38:00+01:00')).toBe('2026-11-20T14:38:00.000Z');
      // the XLSX date cell of our export (« 20/11/2026 15:38 » = serial 46346 + 15:38 / 24 h), float noise rounded to the minute
      expect(iso(String(46346 + (15 * 60 + 38) / 1440))).toBe('2026-11-20T14:38:00.000Z');
      expect(iso('46346')).toBe('2026-11-19T23:00:00.000Z');
    });
    it('unreadable: impossible days, text, bare numbers that are no date cell', () => {
      for (const bad of ['31/02/2026', '13/13/2026', '2026-13-01', '20/11/2026 25:00', 'hier', '12', '0555123456', '20/11']) expect([bad, iso(bad)]).toEqual([bad, null]);
    });
    it('row: date kept as an ISO instant; empty ⇒ null (dated at the import); unreadable / future ⇒ VALIDATION_ERROR on orderedAt', () => {
      const m = autoMapOrders(['Nom', 'Téléphone', 'Wilaya', 'Commune', 'Adresse', 'Articles', 'Note', 'Date']);
      const now = new Date('2026-11-23T10:00:00Z');
      const row = (Date: string) => buildOrderRow(2, { ...raw(), Date }, m, cat(), new Map(), now);
      expect(row('20/11/2026 15:38')).toMatchObject({ ok: true, values: { orderedAt: '2026-11-20T14:38:00.000Z' } });
      expect(row('')).toMatchObject({ ok: true, values: { orderedAt: null } });
      expect(row('31/02/2026').errors).toEqual([{ field: 'orderedAt', code: 'VALIDATION_ERROR', params: { rule: 'validation.date', reason: 'format', value: '31/02/2026' } }]);
      expect(row('24/11/2026').errors).toEqual([{ field: 'orderedAt', code: 'VALIDATION_ERROR', params: { rule: 'validation.date', reason: 'future', value: '24/11/2026' } }]);
      // later today (Algiers 11:00 = 10:00 UTC … 12:00 is still to come) is refused too; the minute of now is accepted
      expect(row('23/11/2026 12:00').ok).toBe(false);
      expect(row('23/11/2026 11:00').ok).toBe(true);
    });
  });
});
