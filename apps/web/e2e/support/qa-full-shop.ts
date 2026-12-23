// QA button sweep — one shop that has a row on every merchant screen (products, orders in several states, a parcel, a
// purchase, a counter sale, a cash entry, a supplier, a connected page with a conversation, an agent, a support ticket, an
// inventory count). Built through the real API with the fake Meta / AI / courier adapters. Kept in `.local/qa/buttons/` so
// a rerun of the same shard reuses it (QA_RESEED=1 builds a new one).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { APIRequestContext } from '@playwright/test';
import { deliverByHand, feeGrid, move, must, placeOrder, sendToCourier } from '../../e2e-workflow/support/numbers';
import { approve } from '../../e2e-workflow/support/pages-reco';
import type { Account } from './m1';
import { verifyEmail } from './m3-channels';
import { connectFakePages } from './m3-inbox';
import { activeAgent, conversationOf, inject } from './m4-real';
import { uniquePhone } from './m5-orders';
import { seedCourier } from './m6';
import { cashEntry, gdsOwner, purchase, receiveAll, sale, supplier } from './m7';
import { createTicket } from './m10-help';

export const QA_DIR = resolve(__dirname, '../../../../.local/qa/buttons');
export type FullShop = { owner: { email: string; password: string }; ids: Record<string, string> };

const soft = async <T>(what: string, notes: string[], run: () => Promise<T>): Promise<T | null> => {
  try {
    return await run();
  } catch (e) {
    notes.push(`${what}: ${String(e).split('\n')[0]?.slice(0, 160)}`);
    return null;
  }
};

export async function fullShop(request: APIRequestContext, shard: string): Promise<FullShop & { notes: string[] }> {
  mkdirSync(QA_DIR, { recursive: true });
  const file = resolve(QA_DIR, `shop-${shard}.json`);
  if (existsSync(file) && !process.env.QA_RESEED) return JSON.parse(readFileSync(file, 'utf8'));
  const notes: string[] = [];
  const a: Account = await gdsOwner(request, `qabtn${shard}`);
  await verifyEmail(request, a);
  const channels = (await connectFakePages(request, a)) as unknown as { id: string; platform: string; name: string }[];
  const fb = channels.find((c) => c.platform === 'facebook')!;
  await feeGrid(request, a);
  const courier = await seedCourier(request, a, { provider: 'zrexpress', isDefault: true });
  const cat = await must<{ id: string }>(request, a, 'POST', '/categories', { name: 'Parfums' });
  const mk = (name: string, price: number, stock: number, extra: Record<string, unknown> = {}) =>
    must<{ id: string }>(request, a, 'POST', '/products', { name, sku: `QA-${shard}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`, price, costPrice: Math.round(price / 2), stock, minStock: 3, categoryId: cat.id, ...extra });
  const p1 = await mk('Parfum oud', 4500, 60);
  const p2 = await mk('Parfum musc', 2500, 60);
  const p3 = await mk('Coffret cadeau', 9000, 2);
  await soft('approve products', notes, () => approve(request, a, [p1.id, p2.id, p3.id]));
  await soft('service', notes, () => must(request, a, 'POST', '/products', { name: 'Emballage cadeau', price: 300, trackStock: false }));
  const line = (id: string) => [{ productId: id, quantity: 1 }];
  const who = (name: string) => ({ name, phone: uniquePhone() });
  const oNew = await placeOrder(request, a, { lines: line(p1.id), to: 'home', client: who('Amina Nouvelle') });
  for (let i = 0; i < 3; i++) await placeOrder(request, a, { lines: line(p2.id), to: 'home', client: who(`Client Neuf ${i + 1}`) });
  const oConf = await placeOrder(request, a, { lines: line(p1.id), to: 'home', client: who('Karim Confirmé') });
  await move(request, a, oConf.id, 'confirmed');
  for (let i = 0; i < 2; i++) await move(request, a, (await placeOrder(request, a, { lines: line(p2.id), to: 'office', client: who(`Client Confirmé ${i + 1}`) })).id, 'confirmed');
  const oShip = await placeOrder(request, a, { lines: line(p2.id), to: 'home', client: who('Lina Expédiée') });
  await move(request, a, oShip.id, 'confirmed');
  const parcel = await soft('parcel', notes, () => sendToCourier(request, a, oShip.id, courier.id));
  const oShip2 = await placeOrder(request, a, { lines: line(p1.id), to: 'home', client: who('Samir Expédié') });
  await move(request, a, oShip2.id, 'confirmed');
  await soft('parcel 2', notes, () => sendToCourier(request, a, oShip2.id, courier.id));
  const oDone = await placeOrder(request, a, { lines: line(p1.id), to: 'home', client: who('Nadia Livrée') });
  await move(request, a, oDone.id, 'confirmed');
  await deliverByHand(request, a, oDone.id);
  const oCancel = await placeOrder(request, a, { lines: line(p2.id), to: 'home', client: who('Omar Annulé') });
  await soft('cancel', notes, () => must(request, a, 'POST', `/orders/${oCancel.id}/cancel`, { reason: 'changed_mind' }));
  const sup = await supplier(request, a, 'Grossiste El Hamiz', { phone: uniquePhone() });
  const pur = await purchase(request, a, { supplierId: sup.id, lines: [{ productId: p1.id, quantity: 10, unitCost: 2000 }] });
  const pur2 = await purchase(request, a, { supplierId: sup.id, lines: [{ productId: p2.id, quantity: 5, unitCost: 1200 }] });
  await soft('receive purchase', notes, () => receiveAll(request, a, pur2));
  const draft = await soft('draft purchase', notes, () => purchase(request, a, { supplierId: sup.id, lines: [{ productId: p2.id, quantity: 3, unitCost: 1200 }], status: 'draft' }));
  const sl = await sale(request, a, { lines: [{ productId: p1.id, quantity: 2 }], amountPaid: 9000 });
  await soft('sale with debt', notes, () => sale(request, a, { lines: [{ productId: p2.id, quantity: 2 }], amountPaid: 1000, client: who('Yacine Crédit') }));
  await soft('cash entry', notes, () => cashEntry(request, a, { type: 'expense', amount: 1500, category: 'other', description: 'Sacs et emballages' }));
  const agent = await soft('agent', notes, () => activeAgent(request, a, { name: 'Vendeur QA', channelId: fb.id }));
  let conversationId = '';
  await soft('conversation', notes, async () => {
    await inject(request, a, { channelId: fb.id, sender: '4242', text: 'Bonjour, le parfum oud est disponible ?' });
    conversationId = (await conversationOf(request, a, '4242')).id;
    await inject(request, a, { channelId: fb.id, sender: '4343', text: 'Salam, prix du coffret ?' });
  });
  const ticket = await soft('ticket', notes, () => createTicket(request, a));
  const inv = await soft('inventory', notes, () => must<{ id: string }>(request, a, 'POST', '/inventories', { scope: 'all' }));
  await soft('quick reply', notes, () => must(request, a, 'POST', '/workspace/quick-replies', { title: 'Livraison', body: 'La livraison prend 24 à 48 h.', shortcut: '/liv', locale: 'fr' }));
  const shop = {
    owner: { email: a.email, password: a.password },
    ids: {
      product: p1.id,
      productLow: p3.id,
      order: oNew.id,
      orderConfirmed: oConf.id,
      orderShipped: oShip.id,
      orderDelivered: oDone.id,
      orderCancelled: oCancel.id,
      client: oDone.client.id,
      parcel: parcel?.id ?? '',
      supplier: sup.id,
      purchase: pur.id,
      purchaseReceived: pur2.id,
      purchaseDraft: draft?.id ?? '',
      sale: sl.id,
      agent: agent?.id ?? '',
      channel: fb.id,
      conversation: conversationId,
      ticket: ticket?.id ?? '',
      inventory: inv?.id ?? '',
    },
    notes,
  };
  writeFileSync(file, JSON.stringify(shop, null, 1));
  return shop;
}
