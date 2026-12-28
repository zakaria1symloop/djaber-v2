// CDC §8.4 — end-to-end check of a connector against the REAL program (WooCommerce, PrestaShop or Odoo) and a local Djaber.
//   node tools/qa/stores-lab/run.mjs woo|presta|odoo
// Needs: the lab shops on :8091 / :8092 / :8093 (LAB folder), a local API + worker (API env). Never run against a live shop.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const kind = process.argv[2];
const API = process.env.API ?? 'http://localhost:4110/api/v1';
const LAB = process.env.LAB ?? 'D:/djaber-connect-lab';
const PHP = process.env.PHP ?? 'C:/Program Files/Ampps/php82/php.exe';
const { PrismaClient } = createRequire(join(here, '../../../packages/db/package.json'))('@prisma/client');
const db = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL ?? 'postgresql://djaber:djaber@localhost:54329/djaber' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = Date.now().toString(36).slice(-5).toUpperCase();

// --- the shop --------------------------------------------------------------------------------------------------------------
const php = (file, root) => async (op, a = {}) => {
  const env = { ...process.env, TEMP: `${LAB}/tmp`, TMP: `${LAB}/tmp`, OPENSSL_CONF: `${LAB}/run/openssl.cnf` };
  const text = execFileSync(PHP, ['-n', '-c', `${LAB}/run/php.ini`, join(here, file), root, op, JSON.stringify(a)], { env, timeout: 60_000, encoding: 'utf8' });
  const { out } = JSON.parse(text.slice(text.indexOf('{"out"')));
  if (out?.error) throw new Error(`${op}: ${out.error}`);
  return out;
};
const shops = {
  woo: async () => ({ kind: 'woocommerce', act: php('woo.php', `${LAB}/site-wp/wordpress`), states: ['open', 'delivered', 'cancelled'] }),
  presta: async () => ({ kind: 'prestashop', act: php('presta.php', `${LAB}/site-ps`), states: ['open', 'preparing', 'shipped', 'delivered', 'cancelled'] }),
  odoo: async () => (await import('./odoo.mjs')).shop(LAB),
};
if (!shops[kind]) throw new Error('usage: run.mjs woo|presta|odoo');
const shop = await shops[kind]();
let connId = null;
const act = shop.act;
shop.act = async (op, a) => {
  const out = await act(op, a);
  // Odoo does not announce its changes (Djaber reads it every 5 minutes): « Synchroniser » is pressed instead of waiting
  if (shop.poll && connId && ['article', 'order', 'status'].includes(op)) await api('POST', `/store-connections/${connId}/sync`, {});
  return out;
};

// --- Djaber -----------------------------------------------------------------------------------------------------------------
let token = '';
let ws = '';
const api = async (method, path, body, ok = true) => {
  const send = () => fetch(`${API}${path}`, { method, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID(), ...(token ? { Authorization: `Bearer ${token}`, 'X-Workspace-Id': ws } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  // the shop's script blocks this process: a kept connection may have been closed meanwhile
  const r = await send().catch(() => sleep(300).then(send));
  const j = r.status === 204 ? {} : await r.json();
  if (ok && !r.ok) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(j.error)}`);
  return ok ? j.data : { status: r.status, ...j };
};
const order = (id) => api('GET', `/orders/${id}`);
const move = async (id, to, extra = {}) => api('POST', `/orders/${id}/status`, { to, version: (await order(id)).version, ...extra });
const unit = async (sku) => {
  const [r] = await db.$queryRaw`
    SELECT p.id, v.id AS vid, p.name, COALESCE(v.price, p.price) AS price, COALESCE(v.stock, p.stock) AS stock,
      (SELECT COALESCE(SUM(i.quantity), 0)::int FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId" WHERE i."productId" = p.id AND i."variantId" IS NOT DISTINCT FROM v.id AND o.status = 'new' AND o."workspaceId" = ${ws}::uuid) AS held,
      (SELECT COUNT(*)::int FROM "ProductImage" g WHERE g."productId" = p.id) AS images
    FROM "Product" p LEFT JOIN "ProductVariant" v ON v."productId" = p.id AND v."deletedAt" IS NULL AND v.sku = ${sku}
    WHERE p."workspaceId" = ${ws}::uuid AND p."deletedAt" IS NULL AND (p.sku = ${sku} OR v.sku = ${sku}) LIMIT 1`;
  return r ? { ...r, free: (r.stock ?? 0) - r.held } : null;
};
const extOf = async (orderId) => {
  let r;
  await until(async () => !!(r = (await db.$queryRaw`SELECT "externalId" FROM "StoreLink" WHERE "connectionId" = ${connId}::uuid AND "orderId" = ${orderId}::uuid`)[0]));
  return r?.externalId;
};
const linkOf = async (orderId) => (await api('GET', `/orders/${orderId}/stores`))[0] ?? null;

// --- checks -----------------------------------------------------------------------------------------------------------------
const results = [];
const until = async (fn, ms = 25_000) => {
  const end = Date.now() + ms;
  let last;
  do {
    try {
      last = await fn();
      if (last === true) return true;
    } catch (e) {
      last = e.message;
    }
    await sleep(500);
  } while (Date.now() < end);
  return last;
};
const check = async (name, fn, ms) => {
  const t = Date.now();
  const r = await until(fn, ms);
  results.push({ name, ok: r === true, ms: Date.now() - t, got: r === true ? undefined : r });
  console.log(`${r === true ? 'OK ' : 'KO '} ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)${r === true ? '' : ` → ${JSON.stringify(r)}`}`);
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b) || { got: a, expected: b };
const SKU = { a: `LAB-${run}-A`, b: `LAB-${run}-B`, own: `DJ-${run}` };
/** Both sides show the same quantity to sell. */
const same = (free, sku = SKU.a) => async () => {
  const [d, s] = [await unit(sku), (await shop.act('read', { skus: [sku] }))[sku]];
  return eq([d?.free, s?.stock], [free, free]);
};

try {
  // account on a plan with the feature
  const reg = await api('POST', '/auth/register', { firstName: 'Lab', lastName: 'Boutique', email: `lab.${kind}.${run.toLowerCase()}@example.com`, password: 'Passw0rd123', locale: 'fr' });
  token = reg.accessToken;
  ws = reg.user.ownedWorkspaceId;
  await db.$executeRaw`UPDATE "Workspace" SET "trustLevel" = 'standard' WHERE id = ${ws}::uuid`;
  const starter = (await api('GET', '/plans')).find((p) => p.slug === 'starter');
  await db.$executeRaw`UPDATE "Subscription" SET "planId" = ${starter.id}::uuid, status = 'active' WHERE "workspaceId" = ${ws}::uuid`;
  await api('PATCH', '/workspace/onboarding', { step: 99 });

  // connections left by earlier runs would call the same shop
  await db.$executeRaw`DELETE FROM "StoreConnection" WHERE name LIKE 'Ma boutique %' AND kind = ${shop.kind}::"StoreKind"`;
  await shop.act('disconnect');
  await shop.act('article', { sku: SKU.a, name: `Montre ${run}`, price: 3500, stock: 20 });
  await shop.act('article', { sku: SKU.b, name: `Sac ${run}`, price: 6000, stock: 8 });
  if (shop.kind === 'prestashop') await shop.act('only', { like: `LAB-${run}%` });

  const conn = await api('POST', '/store-connections', { kind: shop.kind, name: `Ma boutique ${run}`, ...(shop.login ? { odoo: shop.login } : {}), options: { productsOut: true, ordersIn: true, orderMoment: 'new' } });
  connId = conn.id;
  if (!shop.login) {
    const hello = await shop.act('connect', { key: conn.connectionKey });
    results.push({ name: 'plugin connected', ok: hello === true, got: hello });
    if (hello !== true) throw new Error(`hello: ${JSON.stringify(hello)}`);
  }
  const state = () => api('GET', `/store-connections/${conn.id}`);

  await check('1. products of the shop arrive: name, price, quantity', async () => {
    const [a, b] = [await unit(SKU.a), await unit(SKU.b)];
    return eq([a?.name, a?.price, a?.free, b?.price, b?.free], [`Montre ${run}`, 3500, 20, 6000, 8]);
  }, 90_000);
  await check('2. the connection is active, nothing in error', async () => {
    const s = await state();
    return eq([s.status, s.lastError, s.syncing, s.issues.map((i) => `${i.label}: ${i.message}`)], ['active', null, false, []]);
  }, 60_000);

  const shopOrder = await shop.act('order', { lines: [{ sku: SKU.a, qty: 2 }], name: 'Amina Belkacem', phone: '+213 555 10 20 30', city: 'Kouba', note: 'Appeler le soir' });
  let mine = null;
  await check('3. an order of the shop arrives with client, phone, article', async () => {
    const [l] = await db.$queryRaw`SELECT "orderId" FROM "StoreLink" WHERE "connectionId" = ${conn.id}::uuid AND kind = 'order' AND "externalId" = ${shopOrder} AND "orderId" IS NOT NULL`;
    if (!l) return 'not imported';
    mine = await order(l.orderId);
    return eq([mine.status, mine.clientPhone, mine.items.length, mine.items[0].quantity, mine.items[0].unitPrice], ['new', '0555102030', 1, 2, 3500]);
  });
  await check('4. … counted once on both sides (20 − 2)', same(18));

  const p = await unit(SKU.a);
  const [commune] = await api('GET', '/geo/wilayas/16/communes');
  const djOrder = await api('POST', '/orders', { client: { name: 'Yacine Merabet', phone: '0661223344' }, items: [{ productId: p.id, quantity: 3 }], delivery: { wilayaId: 16, communeId: commune.id, isStopdesk: false, address: 'Cité 500 logements, bât. 12, n° 4', deliveryFee: 400 }, paymentMethod: 'cash', confirm: true });
  await check('5. an order of Djaber is written in the shop: total in dinars, units, phone', async () => {
    const l = await linkOf(djOrder.id);
    if (!l) return 'not sent';
    const o = await shop.act('readOrder', { id: (await db.$queryRaw`SELECT "externalId" FROM "StoreLink" WHERE "connectionId" = ${conn.id}::uuid AND "orderId" = ${djOrder.id}::uuid`)[0].externalId });
    return eq([o.total, o.currency, o.units, o.state, o.phone.replace(/\D/g, '').slice(-9)], [djOrder.total, 'DZD', 3, 'open', '661223344']);
  });
  await check('6. … and lowers its quantity (18 − 3)', same(15));
  const ext = await extOf(djOrder.id);

  await api('PATCH', `/orders/${djOrder.id}`, { version: (await order(djOrder.id)).version, items: [{ productId: p.id, quantity: 5 }] });
  await check('7. quantity changed in Djaber (3 → 5): lines and stock follow', async () => ((await shop.act('readOrder', { id: ext })).units === 5 ? same(13)() : 'lines not updated'));

  for (const [to, there] of [['confirmed', 'open'], ['preparing', 'preparing'], ['shipped', 'shipped'], ['delivered', 'delivered']]) {
    await move(djOrder.id, to);
    if (shop.states.includes(there)) await check(`8. status « ${to} » is written in the shop`, async () => eq((await shop.act('readOrder', { id: ext })).state, there));
  }
  await check('9. a delivered order leaves the quantities as they were', same(13));

  await shop.act('status', { id: shopOrder, to: 'cancelled' });
  await check('10. order cancelled in the shop → cancelled in Djaber, units back', async () => ((await order(mine.id)).status === 'cancelled' ? same(15)() : (await order(mine.id)).status));

  const c = await api('POST', '/orders', { client: { name: 'Sara Haddad', phone: '0770112233' }, items: [{ productId: p.id, quantity: 4 }], paymentMethod: 'cash', confirm: true });
  await check('11. another order of Djaber (15 − 4)', same(11));
  const cx = await extOf(c.id);
  await api('POST', `/orders/${c.id}/cancel`, { reason: 'changed_mind' });
  await check('12. cancelled in Djaber → cancelled in the shop, units back', async () => ((await shop.act('readOrder', { id: cx })).state === 'cancelled' ? same(15)() : 'still open'));
  await api('POST', `/orders/${c.id}/restore`, {});
  await check('13. restored in Djaber → open again in the shop, units taken', async () => ((await shop.act('readOrder', { id: cx })).state === 'open' ? same(11)() : 'still cancelled'));

  await shop.act('article', { sku: SKU.a, stock: 31 });
  await check('14. 20 units received in the shop (11 → 31) reach Djaber', same(31));
  await api('POST', '/stock/adjustments', { productId: p.id, type: 'out', quantity: 6, reason: 'breakage' });
  await check('15. 6 units taken out in Djaber leave the shop (31 → 25)', same(25));

  await shop.act('article', { sku: SKU.a, price: 3900, name: `Montre or ${run}` });
  await check('16. price and name changed in the shop reach Djaber', async () => {
    const u = await unit(SKU.a);
    return eq([u.price, u.name], [3900, `Montre or ${run}`]);
  });
  const own = await api('POST', '/products', { name: `Ceinture ${run}`, sku: SKU.own, price: 1500, stock: 9, description: 'Cuir véritable' });
  await check('17. a product created in Djaber appears in the shop', async () => {
    const s = (await shop.act('read', { skus: [SKU.own] }))[SKU.own];
    return eq([s?.name, s?.price, s?.stock], [`Ceinture ${run}`, 1500, 9]);
  });
  const now = await api('GET', `/products/${own.id}`);
  await api('PATCH', `/products/${own.id}`, { version: now.version, price: 1700 });
  await check('18. its price changed in Djaber follows', async () => eq((await shop.act('read', { skus: [SKU.own] }))[SKU.own]?.price, 1700));

  // both sides sell at the same moment
  const [so, dj] = await Promise.all([shop.act('order', { lines: [{ sku: SKU.b, qty: 1 }], name: 'Karim Ziani', phone: '0550998877', city: 'Oran' }), unit(SKU.b).then((u) => api('POST', '/orders', { client: { name: 'Nadia Slimani', phone: '0699001122' }, items: [{ productId: u.id, quantity: 2 }], paymentMethod: 'cash', confirm: true }))]);
  await check('19. sold on both sides at the same moment (8 − 1 − 2)', same(5, SKU.b));
  await check('20. … still right after another full sync', async () => {
    const s = await state();
    return s.syncing ? 'syncing' : same(5, SKU.b)();
  });

  const bad = await shop.act('order', { lines: [{ sku: SKU.b, qty: 1 }], name: 'Sans Numero', phone: '12345', city: 'Alger' });
  await check('21. an order with a wrong phone is shown as a problem', async () => {
    const i = (await state()).issues.find((x) => x.ref === bad);
    return i ? (/12345/.test(i.message) ? true : i.message) : 'no problem shown';
  });
  await check('22. … its unit is still counted as sold', same(4, SKU.b));
  const foreign = await shop.act('order', { lines: [{ sku: SKU.b, qty: 1 }], name: 'Client Etranger', phone: '0550111222', city: 'Alger', currency: 'USD' });
  await check('22a. an order in dollars is not taken: shown as a problem', async () => {
    const i = (await state()).issues.find((x) => x.ref === foreign);
    return i ? (/USD/.test(i.message) ? true : i.message) : 'no problem shown';
  });
  await check('22b. … its unit is still counted as sold', same(3, SKU.b));
  const issue = (await state()).issues.find((x) => x.ref === bad);
  const issue2 = (await state()).issues.find((x) => x.ref === foreign);
  if (issue2) await api('POST', `/store-connections/${conn.id}/issues/${issue2.id}/ignore`, {});
  if (issue) await api('POST', `/store-connections/${conn.id}/issues/${issue.id}/ignore`, {});
  await api('POST', `/store-connections/${conn.id}/sync`, { full: true });
  await sleep(6000);
  await check('23. a full sync changes nothing', async () => {
    const s = await state();
    if (s.syncing) return 'syncing';
    if (s.issues.length) return s.issues.map((i) => `${i.kind} ${i.label}: ${i.message}`);
    return (await same(25)()) === true ? same(3, SKU.b)() : same(25)();
  }, 40_000);
  const n = await db.$queryRaw`SELECT COUNT(DISTINCT i."orderId")::int AS n FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId" WHERE o."workspaceId" = ${ws}::uuid AND i.sku LIKE ${`%${run}%`}`;
  await check('24. no order was doubled', async () => eq(n[0].n, 5));
  void so, dj;
  writeFileSync(join(LAB, `run/last-${kind}.json`), JSON.stringify({ email: `lab.${kind}.${run.toLowerCase()}@example.com`, ws, connectionId: conn.id, run }, null, 1));
} catch (e) {
  results.push({ name: 'the run stopped', ok: false, got: e.message });
  console.log(`KO  the run stopped → ${e.stack}`);
} finally {
  await db.$disconnect();
}
const ko = results.filter((r) => !r.ok).length;
console.log(`\n${kind}: ${results.length - ko}/${results.length} OK`);
process.exit(ko ? 1 : 0);
