// Odoo (16 to 19) through its external API (JSON-RPC, `common.authenticate` + `object.execute_kw`) — nothing to install.
// Quantities: free to sell = on hand − outgoing. A confirmed quotation adds its outgoing move, so what an order « took » is
// the demand of its own customer moves; nothing is counted twice whether the parcel left or not.
import type { OdooLogin } from '@djaber/shared';
import { storeFetch, type StoreHttp } from './store-http';
import { StoreApiError, unitKey, type OrderPush, type OrderPushed, type ProductPush, type StockPush, type StoreChanges, type StoreGateway, type StoreOrder, type StoreOrderState, type StoreProduct, type StoreSnapshot, type StoreVariant, type TakenByUnit } from './store.gateway';

type Row = Record<string, any>;
const PAGE = 50;
const FEE_SKU = 'DJABER-LIVRAISON';
const m2o = (v: unknown): number | null => (Array.isArray(v) ? Number(v[0]) : null);
const name = (v: unknown): string => (Array.isArray(v) ? String(v[1] ?? '') : '');
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const int = (v: unknown): number => Math.trunc(Number(v) || 0);
/** Odoo texts are HTML or plain. */
const plain = (v: unknown): string =>
  str(v)
    .replace(/<(br|\/p|\/div|\/li)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
/** `2026-12-28 10:00:00` (UTC) → ISO */
const iso = (v: unknown): string => `${str(v).replace(' ', 'T').slice(0, 19)}Z`;
type Cursor = { p: string; o: string };
const readCursor = (raw: string | null): Cursor | null => {
  try {
    const c = raw ? (JSON.parse(raw) as Cursor) : null;
    return c && typeof c.p === 'string' && typeof c.o === 'string' ? c : null;
  } catch {
    return null;
  }
};

export class OdooStoreGateway implements StoreGateway {
  private uid: number | null = null;
  private major = 0;
  private place: { warehouse: number; location: number; company: number; pricelist: number | false } | null = null;

  constructor(
    private readonly http: StoreHttp,
    private readonly login: OdooLogin,
    private readonly now: () => Date = () => new Date(),
  ) {}

  // --- transport ---------------------------------------------------------------------------------------------------------
  private async rpc<T>(service: 'common' | 'object', method: string, args: unknown[]): Promise<T> {
    const res = await storeFetch(this.http, `${this.login.url.replace(/\/+$/, '')}/jsonrpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'call', params: { service, method, args } }),
    });
    let json: { result?: T; error?: { data?: { name?: string; message?: string }; message?: string } };
    try {
      json = JSON.parse(res.body.toString('utf8'));
    } catch {
      throw new StoreApiError('unreachable', `HTTP ${res.status}`);
    }
    if (json.error) {
      const kind = json.error.data?.name ?? '';
      const text = (json.error.data?.message ?? json.error.message ?? 'Odoo error').slice(0, 200);
      if (kind.endsWith('AccessDenied') || /does not exist/.test(text) && kind.endsWith('OperationalError')) throw new StoreApiError('auth', text);
      throw new StoreApiError('refused', text);
    }
    return json.result as T;
  }
  private async user(): Promise<number> {
    if (this.uid) return this.uid;
    const uid = await this.rpc<number | false>('common', 'authenticate', [this.login.database, this.login.login, this.login.apiKey, {}]);
    if (!uid) throw new StoreApiError('auth', 'login or key refused');
    return (this.uid = uid);
  }
  private async kw<T>(model: string, method: string, args: unknown[], kwargs: Row = {}): Promise<T> {
    const uid = await this.user();
    try {
      return await this.rpc<T>('object', 'execute_kw', [this.login.database, uid, this.login.apiKey, model, method, args, kwargs]);
    } catch (e) {
      // a method that returns nothing cannot be written by older servers: it did run
      if (e instanceof StoreApiError && /cannot marshal None/i.test(e.reason)) return null as T;
      throw e;
    }
  }
  private search(model: string, domain: unknown[], fields: string[], o: Row = {}): Promise<Row[]> {
    return this.kw<Row[]>(model, 'search_read', [domain], { fields, ...o });
  }

  private async setup() {
    if (this.place) return this.place;
    if (!this.major) this.major = int((await this.rpc<Row>('common', 'version', [])).server_version_info?.[0]) || 18;
    const [me] = await this.kw<Row[]>('res.users', 'read', [[await this.user()]], { fields: ['company_id'] });
    const company = m2o(me?.company_id)!;
    const [wh] = await this.search('stock.warehouse', [['company_id', '=', company]], ['lot_stock_id'], { limit: 1, order: 'sequence,id' });
    if (!wh) throw new StoreApiError('refused', 'no warehouse: install the Inventory app');
    // the orders of Djaber are in dinars: a customer's default price list may be in another currency (no price list = the company's currency)
    const [list] = await this.search('product.pricelist', [['currency_id.name', '=', 'DZD'], ['company_id', 'in', [false, company]]], ['id'], { limit: 1 });
    return (this.place = { warehouse: wh.id, location: m2o(wh.lot_stock_id)!, company, pricelist: list?.id ?? false });
  }

  async identify() {
    const v = await this.rpc<Row>('common', 'version', []);
    this.major = int(v.server_version_info?.[0]);
    const place = await this.setup();
    const [c] = await this.kw<Row[]>('res.company', 'read', [[place.company]], { fields: ['name', 'currency_id'] });
    // refuses early when Sales is missing or the user may not read it
    await this.kw('sale.order', 'search_count', [[]]);
    return { name: str(c?.name), version: `Odoo ${str(v.server_version)}`, currency: name(c?.currency_id) };
  }

  // --- reading -----------------------------------------------------------------------------------------------------------
  private get tracked() {
    return this.major >= 18 ? 'is_storable' : 'type';
  }
  private isTracked = (t: Row) => (this.major >= 18 ? !!t.is_storable : t.type === 'product' || t.detailed_type === 'product');

  private async readTemplates(ids: number[]): Promise<StoreProduct[]> {
    if (!ids.length) return [];
    const templates = await this.kw<Row[]>('product.template', 'search_read', [[['id', 'in', ids], ['active', 'in', [true, false]]]], {
      fields: ['name', 'default_code', 'description_sale', 'list_price', 'weight', 'active', 'sale_ok', 'product_variant_ids', 'attribute_line_ids', this.tracked, 'write_date'],
    });
    const variantIds = templates.flatMap((t) => t.product_variant_ids as number[]);
    const variants = variantIds.length ? await this.kw<Row[]>('product.product', 'read', [variantIds], { fields: ['default_code', 'barcode', 'lst_price', 'qty_available', 'outgoing_qty', 'active', 'product_template_attribute_value_ids', 'product_tmpl_id'] }) : [];
    const valueIds = [...new Set(variants.flatMap((v) => v.product_template_attribute_value_ids as number[]))];
    const values = new Map((valueIds.length ? await this.kw<Row[]>('product.template.attribute.value', 'read', [valueIds], { fields: ['name', 'attribute_id'] }) : []).map((v) => [v.id as number, v]));
    const pictured = new Set((await this.search('product.template', [['id', 'in', ids], ['image_1920', '!=', false], ['active', 'in', [true, false]]], ['id'])).map((r) => r.id as number));
    return templates.map((t) => {
      const mine = variants.filter((v) => m2o(v.product_tmpl_id) === t.id);
      const counted = this.isTracked(t);
      const free = (v: Row) => (counted ? int(v.qty_available) - int(v.outgoing_qty) : null);
      const many = (t.attribute_line_ids as number[]).length > 0 && mine.some((v) => (v.product_template_attribute_value_ids as number[]).length > 0);
      const list: StoreVariant[] = many
        ? mine.map((v) => {
            const attrs = (v.product_template_attribute_value_ids as number[]).map((id) => values.get(id)).filter((x): x is Row => !!x);
            return { id: String(v.id), sku: str(v.default_code), name: attrs.map((a) => a.name).join(' / ') || `#${v.id}`, attributes: Object.fromEntries(attrs.map((a) => [name(a.attribute_id), str(a.name)])), price: Math.round(v.lst_price), stock: free(v), active: !!v.active };
          })
        : [];
      return {
        id: String(t.id),
        sku: str(t.default_code) || (many ? '' : str(mine[0]?.default_code)),
        name: str(t.name),
        description: plain(t.description_sale),
        price: Math.round(many ? Math.min(...mine.map((v) => Number(v.lst_price))) : Number(t.list_price)),
        oldPrice: null,
        stock: many || !mine[0] ? null : free(mine[0]),
        weightGrams: t.weight ? Math.round(Number(t.weight) * 1000) : null,
        active: !!t.active && !!t.sale_ok,
        images: pictured.has(t.id) ? [`odoo:${t.id}`] : [],
        variants: list,
      };
    });
  }

  /** `{ orderId: units its customer moves take }`; returned goods give the units back. */
  private async takenOf(orderIds: number[]): Promise<Map<number, TakenByUnit>> {
    const out = new Map<number, TakenByUnit>(orderIds.map((id) => [id, {}]));
    if (!orderIds.length) return out;
    const moves = await this.search('stock.move', [['sale_line_id.order_id', 'in', orderIds], ['state', '!=', 'cancel'], '|', ['location_dest_id.usage', '=', 'customer'], ['location_id.usage', '=', 'customer']], ['product_id', 'product_uom_qty', 'quantity', 'state', 'sale_line_id', 'location_dest_id', 'location_id'], { limit: 5000 });
    if (!moves.length) return out;
    const lines = await this.kw<Row[]>('sale.order.line', 'read', [[...new Set(moves.map((m) => m2o(m.sale_line_id)!))]], { fields: ['order_id'] });
    const orderOf = new Map(lines.map((l) => [l.id as number, m2o(l.order_id)!]));
    const dest = new Map((await this.kw<Row[]>('stock.location', 'read', [[...new Set(moves.map((m) => m2o(m.location_dest_id)!))]], { fields: ['usage'] })).map((l) => [l.id as number, l.usage]));
    const units = await this.unitsOf(moves.map((m) => m2o(m.product_id)!));
    for (const m of moves) {
      const out1 = dest.get(m2o(m.location_dest_id)!) === 'customer';
      // a return still on its way has not come back yet
      if (!out1 && m.state !== 'done') continue;
      const q = int(m.state === 'done' ? m.quantity : m.product_uom_qty);
      const t = out.get(orderOf.get(m2o(m.sale_line_id)!)!);
      const u = units.get(m2o(m.product_id)!);
      if (t && u) t[u] = (t[u] ?? 0) + (out1 ? q : -q);
    }
    return out;
  }
  /** product.product id → unit key (template, or template:variant when the article has variants) */
  private async unitsOf(productIds: number[]): Promise<Map<number, string>> {
    const ids = [...new Set(productIds)];
    if (!ids.length) return new Map();
    const rows = await this.kw<Row[]>('product.product', 'read', [ids], { fields: ['product_tmpl_id', 'product_template_attribute_value_ids'] });
    return new Map(rows.map((r) => [r.id as number, unitKey(String(m2o(r.product_tmpl_id)), (r.product_template_attribute_value_ids as number[]).length ? String(r.id) : null)]));
  }
  /** unit key → product.product id */
  private async productOf(unit: string): Promise<number> {
    const [tmpl, variant] = unit.split(':');
    if (variant) return Number(variant);
    const [t] = await this.search('product.template', [['id', '=', Number(tmpl)], ['active', 'in', [true, false]]], ['product_variant_id']);
    const id = m2o(t?.product_variant_id);
    if (!id) throw new StoreApiError('refused', `article ${tmpl} not found`);
    return id;
  }

  private async stateOf(rows: Row[]): Promise<Map<number, StoreOrderState>> {
    const pick = rows.length ? await this.search('stock.picking', [['sale_id', 'in', rows.map((r) => r.id)], ['state', '!=', 'cancel']], ['sale_id', 'state', 'picking_type_code']) : [];
    return new Map(
      rows.map((r) => {
        const mine = pick.filter((p) => m2o(p.sale_id) === r.id);
        const out = mine.filter((p) => p.picking_type_code === 'outgoing');
        const back = mine.some((p) => p.picking_type_code === 'incoming' && p.state === 'done');
        const s: StoreOrderState = r.state === 'cancel' ? 'cancelled' : back ? 'returned' : out.length && out.every((p) => p.state === 'done') ? 'shipped' : 'open';
        return [r.id as number, s];
      }),
    );
  }

  private async readOrders(rows: Row[]): Promise<StoreOrder[]> {
    if (!rows.length) return [];
    const [partners, lines, states, taken] = await Promise.all([
      this.kw<Row[]>('res.partner', 'read', [[...new Set(rows.flatMap((r) => [m2o(r.partner_id)!, m2o(r.partner_shipping_id)!]).filter(Boolean))]], { fields: ['name', 'phone', 'email', 'street', 'street2', 'city', 'state_id'] }),
      this.search('sale.order.line', [['order_id', 'in', rows.map((r) => r.id)], ['display_type', '=', false]], ['order_id', 'product_id', 'name', 'product_uom_qty', 'price_total', ...(this.major >= 14 ? [] : [])], { limit: 5000 }),
      this.stateOf(rows),
      this.takenOf(rows.map((r) => r.id)),
    ]);
    const products = lines.map((l) => m2o(l.product_id)!).filter(Boolean);
    const units = await this.unitsOf(products);
    const info = new Map((products.length ? await this.kw<Row[]>('product.product', 'read', [[...new Set(products)]], { fields: ['default_code', 'type'] }) : []).map((p) => [p.id as number, p]));
    const partner = new Map(partners.map((p) => [p.id as number, p]));
    return rows.map((r) => {
      const c = partner.get(m2o(r.partner_id)!) ?? {};
      const ship = partner.get(m2o(r.partner_shipping_id)!) ?? c;
      const mine = lines.filter((l) => m2o(l.order_id) === r.id && m2o(l.product_id));
      // delivery, fees: a service line is part of the shipping price
      const service = (l: Row) => info.get(m2o(l.product_id)!)?.type === 'service';
      const t = taken.get(r.id) ?? {};
      return {
        id: String(r.id),
        number: str(r.name),
        state: states.get(r.id) ?? 'open',
        createdAt: iso(r.date_order),
        currency: name(r.currency_id),
        client: { name: str(c.name), phone: str(ship.phone) || str(c.phone), email: str(c.email) },
        address: { wilaya: name(ship.state_id).replace(/\s*\([A-Z]{2}\)$/, ''), commune: str(ship.city), street: [str(ship.street), str(ship.street2)].filter(Boolean).join(', ') },
        shipping: Math.round(mine.filter(service).reduce((s, l) => s + Number(l.price_total), 0)),
        paid: false,
        note: plain(r.note),
        lines: mine
          .filter((l) => !service(l))
          .map((l) => {
            const pid = m2o(l.product_id)!;
            const [p, v] = (units.get(pid) ?? String(pid)).split(':');
            return { productId: p!, variantId: v ?? null, sku: str(info.get(pid)?.default_code), name: name(l.product_id), quantity: int(l.product_uom_qty), total: Math.round(l.price_total), taken: t[units.get(pid) ?? ''] ?? 0 };
          }),
        djaberId: /^djaber:/.test(str(r.client_order_ref)) ? str(r.client_order_ref).split(':')[2] ?? null : null,
      };
    });
  }

  private readonly orderFields = ['name', 'state', 'partner_id', 'partner_shipping_id', 'date_order', 'note', 'client_order_ref', 'write_date', 'currency_id'];

  async changes(raw: string | null, want: { products: boolean; orders: boolean }): Promise<StoreChanges> {
    await this.setup();
    const start = this.now().toISOString().slice(0, 19).replace('T', ' ');
    const c = readCursor(raw) ?? { p: '', o: start };
    // `p` / `o` = « last write date|last id »: rows of the same second are not read again nor skipped
    const after = (at: string): unknown[] => {
      const [d, id] = at.split('|');
      return d ? ['|', ['write_date', '>', `${d}.999999`], '&', ['write_date', '>=', d], ['id', '>', Number(id ?? 0)]] : [];
    };
    const mark = (rows: Row[], before: string) => (rows.length ? `${str(rows[rows.length - 1]!.write_date).slice(0, 19)}|${rows[rows.length - 1]!.id}` : before);
    const [templates, orders] = await Promise.all([
      want.products ? this.search('product.template', [['sale_ok', '=', true], ['active', 'in', [true, false]], ['default_code', '!=', FEE_SKU], ...(this.major >= 18 ? [['type', '!=', 'service']] : []), ...after(c.p)], ['write_date'], { limit: PAGE, order: 'write_date,id' }) : Promise.resolve([]),
      // a quotation still being written is not an order
      want.orders ? this.search('sale.order', [['state', 'in', ['sale', 'done', 'cancel']], ...after(c.o)], this.orderFields, { limit: PAGE, order: 'write_date,id' }) : Promise.resolve([]),
    ]);
    const [products, list] = await Promise.all([this.readTemplates(templates.map((t) => t.id)), this.readOrders(orders)]);
    return { cursor: JSON.stringify({ p: want.products ? mark(templates, c.p) : c.p, o: want.orders ? mark(orders, c.o) : c.o }), more: templates.length === PAGE || orders.length === PAGE, products, orders: list };
  }
  async products(ids: string[]) {
    await this.setup();
    return this.readTemplates(ids.map(Number).filter(Boolean));
  }
  async orders(ids: string[]) {
    await this.setup();
    return ids.length ? this.readOrders(await this.search('sale.order', [['id', 'in', ids.map(Number)]], this.orderFields)) : [];
  }

  async snapshot(_cursor: string | null, units: string[], orderIds: string[]): Promise<StoreSnapshot> {
    await this.setup();
    const templates = [...new Set(units.map((u) => Number(u.split(':')[0])))];
    const rows = templates.length ? await this.search('product.product', [['product_tmpl_id', 'in', templates], ['active', 'in', [true, false]]], ['qty_available', 'outgoing_qty', 'product_tmpl_id', 'product_template_attribute_value_ids', this.major >= 18 ? 'is_storable' : 'type'], { limit: 20000 }) : [];
    const stock: Record<string, number | null> = {};
    const wanted = new Set(units);
    for (const r of rows) {
      const u = unitKey(String(m2o(r.product_tmpl_id)), (r.product_template_attribute_value_ids as number[]).length ? String(r.id) : null);
      if (wanted.has(u)) stock[u] = this.isTracked(r) ? int(r.qty_available) - int(r.outgoing_qty) : null;
    }
    const taken = await this.takenOf(orderIds.map(Number));
    return { stock, taken: Object.fromEntries([...taken].map(([k, v]) => [String(k), v])), behind: false };
  }

  // --- writing -----------------------------------------------------------------------------------------------------------
  /** Inventory adjustment named after the key: the name is looked for first, so the same change is never made twice. */
  async pushStock(moves: StockPush[]) {
    const { location } = await this.setup();
    const out: { unit: string; ok: boolean; error?: string }[] = [];
    for (const m of moves) {
      try {
        const label = `Djaber ${m.key}`;
        if (!(await this.kw<number>('stock.move', 'search_count', [['|', ['name', '=', label], ['reference', '=', label], ['state', '=', 'done']]]).catch(() => this.kw<number>('stock.move', 'search_count', [[['reference', '=', label], ['state', '=', 'done']]])))) {
          const product = await this.productOf(m.unit);
          const [q] = await this.search('stock.quant', [['product_id', '=', product], ['location_id', '=', location], ['lot_id', '=', false], ['package_id', '=', false], ['owner_id', '=', false]], ['quantity'], { limit: 1 });
          const context = { inventory_mode: true, inventory_name: label };
          const quantity = Number(q?.quantity ?? 0) + m.delta;
          const id = q ? (await this.kw('stock.quant', 'write', [[q.id], { inventory_quantity: quantity }], { context }), q.id as number) : await this.kw<number>('stock.quant', 'create', [{ product_id: product, location_id: location, inventory_quantity: quantity }], { context });
          await this.kw('stock.quant', 'action_apply_inventory', [[id]], { context });
        }
        out.push({ unit: m.unit, ok: true });
      } catch (e) {
        if (e instanceof StoreApiError && e.kind !== 'refused') throw e;
        out.push({ unit: m.unit, ok: false, error: e instanceof StoreApiError ? e.reason : 'error' });
      }
    }
    return out;
  }

  private async partnerFor(o: OrderPush): Promise<number> {
    const [dz] = await this.search('res.country', [['code', '=', 'DZ']], ['id'], { limit: 1 });
    const code = o.address.wilayaCode ? String(o.address.wilayaCode).padStart(2, '0') : '';
    const [state] = dz && (code || o.address.wilaya) ? await this.search('res.country.state', [['country_id', '=', dz.id], '|', ['code', 'in', [code, String(o.address.wilayaCode ?? '')]], ['name', '=ilike', o.address.wilaya]], ['id'], { limit: 1 }) : [];
    const values: Row = { name: o.client.name, phone: o.client.phone, street: o.address.stopdesk ? `Bureau : ${o.address.street}` : o.address.street, city: [o.address.commune, state ? '' : o.address.wilaya].filter(Boolean).join(', '), country_id: dz?.id ?? false, state_id: state?.id ?? false, ...(o.client.email ? { email: o.client.email } : {}) };
    const [found] = await this.search('res.partner', [['phone', '=', o.client.phone]], ['id'], { limit: 1, order: 'id' });
    if (found) {
      await this.kw('res.partner', 'write', [[found.id], values]);
      return found.id;
    }
    return this.kw<number>('res.partner', 'create', [{ ...values, customer_rank: 1 }]).catch(() => this.kw<number>('res.partner', 'create', [values]));
  }
  private async feeProduct(): Promise<number> {
    const [p] = await this.search('product.product', [['default_code', '=', FEE_SKU]], ['id'], { limit: 1 });
    return p?.id ?? this.kw<number>('product.product', 'create', [{ name: 'Livraison (Djaber)', default_code: FEE_SKU, type: 'service', list_price: 0, taxes_id: [[6, 0, []]], sale_ok: false, purchase_ok: false }]);
  }

  async pushOrder(o: OrderPush): Promise<OrderPushed> {
    const { pricelist } = await this.setup();
    const ref = `djaber:${o.number}:${o.djaberId}`;
    // prices of Djaber are what the customer pays: no tax is added on top
    const none = [[6, 0, []]];
    const tax = this.major >= 19 ? 'tax_ids' : 'tax_id';
    const lines: unknown[] = [];
    for (const l of o.lines) lines.push([0, 0, { product_id: await this.productOf(unitKey(l.productId, l.variantId)), name: l.name, product_uom_qty: l.quantity, price_unit: l.total / l.quantity, [tax]: none }]);
    if (o.shipping || o.discount) {
      const fee = await this.feeProduct();
      if (o.shipping) lines.push([0, 0, { product_id: fee, name: 'Livraison', product_uom_qty: 1, price_unit: o.shipping, [tax]: none }]);
      if (o.discount) lines.push([0, 0, { product_id: fee, name: 'Remise', product_uom_qty: 1, price_unit: -o.discount, [tax]: none }]);
    }
    const partner = await this.partnerFor(o);
    const [found] = await this.search('sale.order', [['client_order_ref', '=', ref]], this.orderFields, { limit: 1 });
    let id: number;
    if (found) {
      id = found.id;
      const state = (await this.stateOf([found])).get(id);
      if (state === 'shipped' || state === 'returned') return { id: String(id), number: str(found.name), state };
      if (found.state === 'sale' || found.state === 'done') await this.cancelOrder(id);
      if (found.state !== 'draft' && found.state !== 'sent') await this.kw('sale.order', 'action_draft', [[id]]);
      await this.kw('sale.order', 'write', [[id], { partner_id: partner, partner_shipping_id: partner, partner_invoice_id: partner, pricelist_id: pricelist, note: o.note, order_line: [[5, 0, 0], ...lines] }]);
    } else {
      id = await this.kw<number>('sale.order', 'create', [{ partner_id: partner, pricelist_id: pricelist, client_order_ref: ref, origin: `Djaber ${o.number}`, note: o.note, order_line: lines }]);
    }
    const [money] = await this.kw<Row[]>('sale.order', 'read', [[id]], { fields: ['currency_id'] });
    if (name(money?.currency_id) !== 'DZD') throw new StoreApiError('refused', `the sales order would be in ${name(money?.currency_id)}: add a price list in DZD`);
    if (o.state !== 'cancelled') await this.kw('sale.order', 'action_confirm', [[id]]);
    const [row] = await this.search('sale.order', [['id', '=', id]], this.orderFields);
    return { id: String(id), number: str(row?.name), state: (await this.stateOf([row!])).get(id) ?? 'open' };
  }

  private async cancelOrder(id: number) {
    await this.kw('sale.order', 'action_cancel', [[id]], { context: { disable_cancel_warning: true } });
    const [r] = await this.kw<Row[]>('sale.order', 'read', [[id]], { fields: ['state'] });
    if (r?.state !== 'cancel') throw new StoreApiError('refused', 'the sales order could not be cancelled');
  }

  async pushState(externalId: string, to: StoreOrderState) {
    await this.setup();
    const id = Number(externalId);
    const read = async () => {
      const [row] = await this.search('sale.order', [['id', '=', id]], this.orderFields);
      if (!row) throw new StoreApiError('refused', 'sales order not found');
      return { row, state: (await this.stateOf([row])).get(id)! };
    };
    const { row, state } = await read();
    if (state === to) return { state };
    if (to === 'cancelled') {
      if (state === 'open') await this.cancelOrder(id);
      else await this.giveBack(id);
    } else if (to === 'returned') {
      if (state === 'shipped') await this.giveBack(id);
      else if (state === 'open') await this.cancelOrder(id);
    } else {
      if (row.state === 'cancel') {
        await this.kw('sale.order', 'action_draft', [[id]]);
        await this.kw('sale.order', 'action_confirm', [[id]]);
      } else if (row.state === 'draft' || row.state === 'sent') await this.kw('sale.order', 'action_confirm', [[id]]);
      if (to === 'shipped' || to === 'delivered') await this.ship(id);
    }
    return { state: (await read()).state };
  }
  /** Validates the delivery orders still open (Odoo closes them when the parcel leaves). */
  private async ship(id: number) {
    const open = await this.search('stock.picking', [['sale_id', '=', id], ['picking_type_code', '=', 'outgoing'], ['state', 'not in', ['done', 'cancel']]], ['id']);
    for (const p of open) {
      const moves = await this.search('stock.move', [['picking_id', '=', p.id], ['state', 'not in', ['done', 'cancel']]], ['product_uom_qty']);
      const field = this.major >= 17 ? 'quantity' : 'quantity_done';
      for (const m of moves) await this.kw('stock.move', 'write', [[m.id], { [field]: m.product_uom_qty, ...(this.major >= 17 ? { picked: true } : {}) }]);
      await this.kw('stock.picking', 'button_validate', [[p.id]], { context: { skip_backorder: true, skip_immediate: true, skip_sms: true, picking_ids_not_to_backorder: [p.id] } });
    }
  }
  /** Return of every shipped delivery order, received at once. */
  private async giveBack(id: number) {
    const done = await this.search('stock.picking', [['sale_id', '=', id], ['picking_type_code', '=', 'outgoing'], ['state', '=', 'done']], ['id']);
    for (const p of done) {
      const context = { active_id: p.id, active_ids: [p.id], active_model: 'stock.picking' };
      const wizard = await this.kw<number>('stock.return.picking', 'create', [{ picking_id: p.id }], { context });
      const lines = await this.search('stock.return.picking.line', [['wizard_id', '=', wizard]], ['move_id', 'quantity']);
      const moves = new Map((await this.kw<Row[]>('stock.move', 'read', [lines.map((l) => m2o(l.move_id)!).filter(Boolean)], { fields: ['quantity', 'product_uom_qty'] })).map((m) => [m.id as number, m]));
      for (const l of lines) await this.kw('stock.return.picking.line', 'write', [[l.id], { quantity: moves.get(m2o(l.move_id)!)?.quantity ?? l.quantity }]);
      const action = await this.kw<Row>('stock.return.picking', this.major >= 18 ? 'action_create_returns' : 'create_returns', [[wizard]], { context });
      const back = Number(action?.res_id);
      if (!back) throw new StoreApiError('refused', 'the return could not be created');
      for (const m of await this.search('stock.move', [['picking_id', '=', back]], ['product_uom_qty'])) await this.kw('stock.move', 'write', [[m.id], this.major >= 17 ? { quantity: m.product_uom_qty, picked: true } : { quantity_done: m.product_uom_qty }]);
      await this.kw('stock.picking', 'button_validate', [[back]], { context: { skip_backorder: true, skip_immediate: true, skip_sms: true } });
    }
  }

  async pushProduct(p: ProductPush) {
    await this.setup();
    if (p.externalId) {
      const id = Number(p.externalId);
      await this.kw('product.template', 'write', [[id], { name: p.name, description_sale: p.description, ...(p.variants.length ? {} : { list_price: p.price }) }]);
      const [t] = p.variants.length ? await this.kw<Row[]>('product.template', 'read', [[id]], { fields: ['list_price'] }) : [];
      for (const v of p.variants) {
        const [r] = await this.kw<Row[]>('product.product', 'read', [[Number(v.externalId)]], { fields: ['product_template_attribute_value_ids', 'lst_price'] });
        const ptav = (r?.product_template_attribute_value_ids as number[] | undefined) ?? [];
        // the price of a variant is its template's price plus its extra; made of several attributes, the extras are shared
        if (ptav.length === 1 && Math.round(r!.lst_price) !== v.price) await this.kw('product.template.attribute.value', 'write', [[ptav[0]], { price_extra: v.price - Number(t!.list_price) }]);
      }
      return { id: p.externalId, variants: {} };
    }
    const counted = p.stock !== null || p.variants.some((v) => v.stock !== null);
    const kind: Row = this.major >= 18 ? { type: 'consu', is_storable: counted } : { [this.major >= 15 ? 'detailed_type' : 'type']: counted ? 'product' : 'consu' };
    const [found] = p.sku ? await this.search('product.template', [['default_code', '=', p.sku]], ['id'], { limit: 1 }) : [];
    const id: number = found?.id ?? (await this.kw<number>('product.template', 'create', [{ name: p.name, default_code: p.variants.length ? false : p.sku, description_sale: p.description, list_price: p.price, weight: (p.weightGrams ?? 0) / 1000, sale_ok: true, ...kind }]));
    const variants: Record<string, string> = {};
    if (p.variants.length && !found) {
      // one attribute « Variante »: the names of Djaber stay readable whatever they are made of
      const attr = 'Variante';
      const [a] = await this.search('product.attribute', [['name', '=', attr]], ['id'], { limit: 1 });
      const attribute = a?.id ?? (await this.kw<number>('product.attribute', 'create', [{ name: attr, create_variant: 'always' }]));
      const values: number[] = [];
      for (const v of p.variants) {
        const [x] = await this.search('product.attribute.value', [['attribute_id', '=', attribute], ['name', '=', v.name]], ['id'], { limit: 1 });
        values.push(x?.id ?? (await this.kw<number>('product.attribute.value', 'create', [{ attribute_id: attribute, name: v.name }])));
      }
      await this.kw('product.template', 'write', [[id], { attribute_line_ids: [[0, 0, { attribute_id: attribute, value_ids: [[6, 0, values]] }]] }]);
    }
    if (p.variants.length) {
      const rows = await this.search('product.product', [['product_tmpl_id', '=', id]], ['product_template_attribute_value_ids', 'default_code']);
      const ptav = new Map((await this.kw<Row[]>('product.template.attribute.value', 'read', [[...new Set(rows.flatMap((r) => r.product_template_attribute_value_ids as number[]))]], { fields: ['name'] })).map((v) => [v.id as number, str(v.name)]));
      for (const v of p.variants) {
        const r = rows.find((x) => (v.sku && x.default_code === v.sku) || (x.product_template_attribute_value_ids as number[]).some((y) => ptav.get(y) === v.name));
        if (!r) continue;
        variants[v.djaberId] = String(r.id);
        if (!found) {
          const extra = (r.product_template_attribute_value_ids as number[])[0];
          if (extra && v.price !== p.price) await this.kw('product.template.attribute.value', 'write', [[extra], { price_extra: v.price - p.price }]);
          await this.kw('product.product', 'write', [[r.id], { default_code: v.sku || false }]);
        }
      }
    }
    if (!found && p.images[0]) {
      const img = await storeFetch({ isProd: this.http.isProd, allowLive: this.http.allowLive }, p.images[0], { method: 'GET' }).catch(() => null);
      if (img?.status === 200) await this.kw('product.template', 'write', [[id], { image_1920: img.body.toString('base64') }]).catch(() => undefined);
    }
    return { id: String(id), variants };
  }

  async image(ref: string) {
    const [r] = await this.kw<Row[]>('product.template', 'read', [[Number(ref.replace('odoo:', ''))]], { fields: ['image_1920'] });
    if (!r?.image_1920) return null;
    const body = Buffer.from(r.image_1920, 'base64');
    const mime = body[0] === 0x89 ? 'image/png' : body[0] === 0xff ? 'image/jpeg' : body.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : '';
    return mime ? { body, mime } : null;
  }
}
