// The Odoo connector writes its orders in dinars whatever the price list of the customer (tools/qa/stores-lab tests the real Odoo).
import { OdooStoreGateway } from './odoo.gateway';
import type { OrderPush } from './store.gateway';

const push: OrderPush = {
  djaberId: 'd1', number: 'CMD-1', externalId: null, state: 'open', client: { name: 'Lina', phone: '0550123456', phone2: null, email: null },
  address: { wilaya: 'Alger', wilayaCode: 16, commune: 'Kouba', street: 'Cité 1', stopdesk: false }, shipping: 0, discount: 0, total: 1000, paid: false, note: '',
  lines: [{ productId: '5', variantId: null, sku: 'A', name: 'A', quantity: 1, total: 1000 }],
};
/** An Odoo that answers `currency` for the written order. */
const odoo = (lists: { id: number }[], currency: string) => {
  const calls: { model: string; method: string; args: unknown[] }[] = [];
  const real = global.fetch;
  global.fetch = (async (_u: string, init: { body: string }) => {
    const { service, method, args } = JSON.parse(init.body).params;
    const [, , , model, op, a] = args;
    if (service === 'object') calls.push({ model, method: op, args: a });
    const row = { id: 9, name: 'S1', state: 'sale', currency_id: [1, currency], company_id: [1, 'C'], lot_stock_id: [8, 'Stock'], product_variant_ids: [5], product_variant_id: [5, 'A'], product_tmpl_id: [5, 'A'] };
    const result =
      service === 'common' ? (method === 'version' ? { server_version_info: [18] } : 2)
      : model === 'product.pricelist' ? lists
      : model === 'sale.order' && op === 'search_read' && !calls.some((c) => c.model === 'sale.order' && c.method === 'create') ? []
      : model === 'stock.picking' || model === 'stock.move' ? []
      : op === 'create' ? 9 : op === 'read' || op === 'search_read' ? [row] : true;
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  }) as never;
  const g = new OdooStoreGateway({ isProd: false, allowLive: false }, { url: 'http://localhost:1', database: 'd', login: 'l', apiKey: 'k' });
  return { g, calls, done: () => (global.fetch = real), of: (m: string) => calls.filter((c) => c.model === 'sale.order' && c.method === m) };
};

it.each([[[{ id: 7 }], 7], [[], false]])('the order takes the price list in dinars, or none', async (lists, expected) => {
  const o = odoo(lists as { id: number }[], 'DZD');
  try {
    await o.g.pushOrder(push);
    expect((o.of('create')[0]!.args as [{ pricelist_id: unknown }])[0].pricelist_id).toBe(expected);
    expect(o.of('action_confirm')).toHaveLength(1);
  } finally {
    o.done();
  }
});

it('an order that Odoo would keep in another currency is never confirmed', async () => {
  const o = odoo([], 'USD');
  try {
    await expect(o.g.pushOrder(push)).rejects.toMatchObject({ kind: 'refused', reason: expect.stringContaining('USD') });
    expect(o.of('action_confirm')).toHaveLength(0);
  } finally {
    o.done();
  }
});
