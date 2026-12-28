// Acts in the REAL Odoo of the lab (database `odoolab` on 127.0.0.1:8093), as its own user would.
const URL_ = 'http://127.0.0.1:8093';
const [DB, USER, KEY] = ['odoolab', 'admin', 'admin']; // default login of a fresh local Odoo, reachable from this PC only
let uid;
const rpc = async (service, method, args) => {
  const r = await (await fetch(`${URL_}/jsonrpc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'call', params: { service, method, args } }) })).json();
  if (r.error) throw new Error(`odoo ${args[3] ?? method}.${args[4] ?? ''}: ${r.error.data?.message ?? r.error.message}`);
  return r.result;
};
const kw = async (model, method, args, kwargs = {}) => rpc('object', 'execute_kw', [DB, (uid ??= await rpc('common', 'authenticate', [DB, USER, KEY, {}])), KEY, model, method, args, kwargs]);
const one = async (model, domain, fields) => (await kw(model, 'search_read', [domain], { fields, limit: 1 }))[0];

const setup = async () => {
  const [dz, dzd] = [await one('res.country', [['code', '=', 'DZ']], ['id']), (await kw('res.currency', 'search_read', [[['name', '=', 'DZD'], ['active', 'in', [true, false]]]], { fields: ['active'] }))[0]];
  if (!dzd.active) await kw('res.currency', 'write', [[dzd.id], { active: true }]);
  const c = await one('res.company', [], ['currency_id']);
  if (c.currency_id[1] !== 'DZD') await kw('res.company', 'write', [[c.id], { currency_id: dzd.id, country_id: dz.id, name: 'Société Test Odoo' }]);
  return dz.id;
};
const product = (sku) => one('product.product', [['default_code', '=', sku]], ['id', 'product_tmpl_id', 'name', 'lst_price', 'qty_available', 'outgoing_qty', 'image_128']);
const setStock = async (id, free) => {
  const p = await one('product.product', [['id', '=', id]], ['outgoing_qty']);
  const wh = await one('stock.warehouse', [], ['lot_stock_id']);
  const q = await one('stock.quant', [['product_id', '=', id], ['location_id', '=', wh.lot_stock_id[0]]], ['id']);
  const context = { inventory_mode: true };
  const qty = free + p.outgoing_qty;
  const quant = q ? (await kw('stock.quant', 'write', [[q.id], { inventory_quantity: qty }], { context }), q.id) : await kw('stock.quant', 'create', [{ product_id: id, location_id: wh.lot_stock_id[0], inventory_quantity: qty }], { context });
  await kw('stock.quant', 'action_apply_inventory', [[quant]], { context }).catch((e) => { if (!/marshal None/.test(e.message)) throw e; });
};
const quiet = (p) => p.catch((e) => { if (!/marshal None/.test(e.message)) throw e; });

const ops = {
  async disconnect() {
    await setup();
    return true;
  },
  /** Keeps the articles of earlier runs out of the way. */
  async only({ like }) {
    const ids = await kw('product.template', 'search', [[['default_code', '!=', false], ['default_code', 'not like', like]]]);
    if (ids.length) await kw('product.template', 'write', [ids, { active: false }]);
    return true;
  },
  async article({ sku, name, price, stock }) {
    let p = await product(sku);
    const values = { ...(name ? { name } : {}), ...(price ? { list_price: price } : {}) };
    if (!p) {
      const t = await kw('product.template', 'create', [{ ...values, default_code: sku, type: 'consu', is_storable: true, taxes_id: [[6, 0, []]] }]);
      p = await one('product.product', [['product_tmpl_id', '=', t]], ['id']);
    } else if (Object.keys(values).length) await kw('product.template', 'write', [[p.product_tmpl_id[0]], values]);
    if (stock !== undefined) await setStock(p.id, stock);
    return p.id;
  },
  async read({ skus }) {
    const out = {};
    for (const s of skus) {
      const p = await product(s);
      out[s] = p ? { id: p.id, name: p.name, price: Math.round(p.lst_price), stock: p.qty_available - p.outgoing_qty, images: p.image_128 ? 1 : 0 } : null;
    }
    return out;
  },
  /** `currency`: an order of another price list than the dinar one. ODOO_NO_DZD_LIST=1: the shop has no price list in dinars. */
  async order({ lines, name, phone, city, note, currency = 'DZD' }) {
    const cur = (await kw('res.currency', 'search_read', [[['name', '=', currency], ['active', 'in', [true, false]]]], { fields: ['active'] }))[0];
    if (!cur.active) await kw('res.currency', 'write', [[cur.id], { active: true }]);
    const list = (await one('product.pricelist', [['currency_id', '=', cur.id]], ['id']))?.id ?? (await kw('product.pricelist', 'create', [{ name: `Prix ${currency}`, currency_id: cur.id }]));
    const partner = await kw('res.partner', 'create', [{ name, phone, street: 'Cité 200 logements, bât. 4', city, country_id: await setup() }]);
    const rows = [];
    for (const l of lines) rows.push([0, 0, { product_id: (await product(l.sku)).id, product_uom_qty: l.qty }]);
    const id = await kw('sale.order', 'create', [{ partner_id: partner, pricelist_id: list, note: note ?? '', order_line: rows }]);
    await kw('sale.order', 'action_confirm', [[id]]);
    if (process.env.ODOO_NO_DZD_LIST && currency === 'DZD') await kw('product.pricelist', 'write', [[list], { active: false }]);
    return String(id);
  },
  async status({ id, to }) {
    if (to !== 'cancelled') throw new Error('only cancelled');
    await quiet(kw('sale.order', 'action_cancel', [[Number(id)]], { context: { disable_cancel_warning: true } }));
    return true;
  },
  async readOrder({ id }) {
    const o = await one('sale.order', [['id', '=', Number(id)]], ['state', 'amount_total', 'partner_id', 'order_line', 'currency_id']);
    const [partner, lines, pick] = [await one('res.partner', [['id', '=', o.partner_id[0]]], ['phone']), await kw('sale.order.line', 'read', [o.order_line], { fields: ['product_id', 'product_uom_qty', 'product_type'] }), await kw('stock.picking', 'search_read', [[['sale_id', '=', Number(id)], ['state', '!=', 'cancel']]], { fields: ['state'] })];
    return { state: o.state === 'cancel' ? 'cancelled' : pick.length && pick.every((p) => p.state === 'done') ? 'shipped' : 'open', total: Math.round(o.amount_total), currency: o.currency_id[1], phone: partner.phone, units: lines.filter((l) => l.product_type !== 'service').reduce((s, l) => s + l.product_uom_qty, 0) };
  },
};
export const shop = async () => ({ kind: 'odoo', login: { url: URL_, database: DB, login: USER, apiKey: KEY }, poll: true, act: (op, a = {}) => ops[op](a), states: ['open', 'shipped', 'cancelled'] });
