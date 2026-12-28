// The same article in the REAL WooCommerce and the REAL Odoo of the lab, both connected to one Djaber shop: a sale anywhere is seen everywhere.
//   node tools/qa/stores-lab/both.mjs   (API 4110, worker 4111, shops 8091 / 8093 running)
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shop as odooShop } from './odoo.mjs';
const here = dirname(fileURLToPath(import.meta.url));
const API = process.env.API ?? 'http://localhost:4110/api/v1';
const LAB = process.env.LAB ?? 'D:/djaber-connect-lab';
const PHP = process.env.PHP ?? 'C:/Program Files/Ampps/php82/php.exe';
const { PrismaClient } = createRequire(join(here, '../../../packages/db/package.json'))('@prisma/client');
const db = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL ?? 'postgresql://djaber:djaber@localhost:54329/djaber' });
const run = Date.now().toString(36).slice(-5).toUpperCase();
const SKU = `BOTH-${run}`;
const woo = (op, a = {}) => {
  const env = { ...process.env, TEMP: `${LAB}/tmp`, TMP: `${LAB}/tmp`, OPENSSL_CONF: `${LAB}/run/openssl.cnf` };
  const text = execFileSync(PHP, ['-n', '-c', `${LAB}/run/php.ini`, join(here, 'woo.php'), `${LAB}/site-wp/wordpress`, op, JSON.stringify(a)], { env, encoding: 'utf8' });
  return JSON.parse(text.slice(text.indexOf('{"out"'))).out;
};
let token = '';
let ws = '';
const api = async (method, path, body) => {
  const r = await fetch(`${API}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}`, 'X-Workspace-Id': ws } : {}), 'Idempotency-Key': crypto.randomUUID() }, body: body ? JSON.stringify(body) : undefined });
  const j = r.status === 204 ? {} : await r.json();
  if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${JSON.stringify(j.error)}`);
  return j.data;
};
const odoo = await odooShop();
const reg = await api('POST', '/auth/register', { firstName: 'Lab', lastName: 'Deux', email: `lab.both.${run.toLowerCase()}@example.com`, password: 'Passw0rd123', locale: 'fr' });
token = reg.accessToken; ws = reg.user.ownedWorkspaceId;
await db.$executeRaw`UPDATE "Workspace" SET "trustLevel" = 'standard' WHERE id = ${ws}::uuid`;
await api('PATCH', '/workspace/onboarding', { step: 99 });
await db.$executeRaw`DELETE FROM "StoreConnection" WHERE name LIKE 'Ma boutique %' AND kind IN ('woocommerce', 'odoo')`;
await odoo.act('disconnect'); woo('disconnect'); woo('only', { like: SKU }); await odoo.act('only', { like: `${SKU}%` });
await odoo.act('article', { sku: SKU, name: `Article ${run}`, price: 2500, stock: 14 }); // another number there: Djaber's count must win
woo('article', { sku: SKU, name: `Article ${run}`, price: 2500, stock: 10 });
const w = await api('POST', '/store-connections', { kind: 'woocommerce', name: `Ma boutique ${run}` });
woo('connect', { key: w.connectionKey });
const unit = async (sku) => {
  const [r] = await db.$queryRaw`
    SELECT p.id, v.id AS vid, p.name, COALESCE(v.price, p.price) AS price, COALESCE(v.stock, p.stock) AS stock,
      (SELECT COALESCE(SUM(i.quantity), 0)::int FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId" WHERE i."productId" = p.id AND i."variantId" IS NOT DISTINCT FROM v.id AND o.status = 'new' AND o."workspaceId" = ${ws}::uuid) AS held,
      (SELECT COUNT(*)::int FROM "ProductImage" g WHERE g."productId" = p.id) AS images
    FROM "Product" p LEFT JOIN "ProductVariant" v ON v."productId" = p.id AND v."deletedAt" IS NULL AND v.sku = ${sku}
    WHERE p."workspaceId" = ${ws}::uuid AND p."deletedAt" IS NULL AND (p.sku = ${sku} OR v.sku = ${sku}) LIMIT 1`;
  return r ? { ...r, free: (r.stock ?? 0) - r.held } : null;
};
const until = async (name, want, erp = want) => {
  const t = Date.now(); let got;
  do {
    const [d, a, b] = [await unit(SKU), woo('read', { skus: [SKU] })[SKU]?.stock, (await odoo.act('read', { skus: [SKU] }))[SKU]?.stock];
    got = { djaber: d?.free ?? null, woo: a, odoo: b };
    if (got.djaber === want && got.woo === want && got.odoo === erp) { console.log(`OK  ${name} → ${want}, Odoo ${erp} (${((Date.now() - t) / 1000).toFixed(1)} s)`); return; }
    await new Promise((r) => setTimeout(r, 700));
  } while (Date.now() - t < 45_000);
  console.log(`KO  ${name} → expected ${want} (Odoo ${erp}), got ${JSON.stringify(got)}`); process.exitCode = 1;
};
await until('WooCommerce connected', 10, 14);
const o = await api('POST', '/store-connections', { kind: 'odoo', name: `Ma boutique ${run} odoo`, odoo: odoo.login });
await until('Odoo connected with the same reference', 10);
const { id } = (await api('GET', '/products?pageSize=50')).find((p) => p.sku === SKU);
await api('POST', '/orders', { client: { name: 'Amina Belkacem', phone: '0661234567' }, items: [{ productId: id, quantity: 1 }], delivery: { wilayaId: 16, communeId: (await api('GET', '/geo/wilayas/16/communes'))[0].id, isStopdesk: false, address: 'Cité 200, bât. 4' }, paymentMethod: 'cash', status: 'confirmed' });
await until('1 sold in Djaber', 9);
woo('order', { lines: [{ sku: SKU, qty: 2 }], name: 'Yacine Meziane', phone: '0550123456' });
await until('2 sold on the website, to confirm', 7, 9); // the ERP only counts confirmed orders
const web = (await api('GET', '/orders?pageSize=50')).find((x) => x.status === 'new');
await api('POST', `/orders/${web.id}/status`, { to: 'confirmed', version: (await api('GET', `/orders/${web.id}`)).version });
await until('confirmed in Djaber', 7);
await odoo.act('article', { sku: SKU, stock: 27 });
await api('POST', `/store-connections/${o.id}/sync`, {});
await until('20 received in Odoo', 27);
const n = (await db.$queryRaw`SELECT count(*)::int AS n FROM "Order" WHERE "workspaceId" = ${ws}::uuid`)[0].n;
console.log(n === 2 ? 'OK  2 orders in Djaber, none twice' : `KO  ${n} orders in Djaber`); if (n !== 2) process.exitCode = 1;
await db.$disconnect();
