// Read-only check of the card payments on the server: did the checkout open, did the gateway confirm it, was it applied?
// Prints the newest online payments (plans / packs), order payment links and gateway confirmations (webhooks) with
// times, states, amounts and the tail of ids only — never a name, phone, e-mail, card number or key.
// Usage, from the repo root on the server (the script may sit outside it):  node ~/diag-payments.cjs [how many, default 8]
const fs = require('fs');
const path = require('path');

const take = Math.min(Math.max(Number(process.argv[2]) || 8, 1), 50);
const root = process.env.APP_DIR || process.cwd();
const envFile = [path.join(root, '.env'), path.join(root, 'apps/api/.env')].find((f) => fs.existsSync(f));
const env = envFile ? fs.readFileSync(envFile, 'utf8').split(/\r?\n/) : [];
const val = (k) => {
  const l = env.find((x) => new RegExp(`^\\s*${k}\\s*=`).test(x));
  return l ? l.replace(new RegExp(`^\\s*${k}\\s*=\\s*`), '').replace(/^["']|["']$/g, '') : '';
};
const url = val('DATABASE_URL');
if (!url) {
  console.error('DATABASE_URL not found in .env');
  process.exit(1);
}
const { PrismaClient } = require(require.resolve('@prisma/client', { paths: [path.join(root, 'packages/db')] }));
const db = new PrismaClient({ datasources: { db: { url } } });

const t = (d) => (d ? new Date(d).toISOString().replace('T', ' ').slice(0, 19) + 'Z' : '—'.padEnd(20));
const tail = (s, n = 8) => (s ? `…${String(s).slice(-n)}` : '—');
const intent = (raw) => {
  const i = raw && typeof raw === 'object' ? raw.intent : null;
  if (!i || typeof i !== 'object') return '—';
  return [i.kind ?? i.type, i.planSlug ?? i.plan, i.cycle ?? i.billingCycle, i.packSlug ?? i.pack].filter(Boolean).join(' ') || Object.keys(i).join(',');
};

(async () => {
  const driver = val('PAYMENT_DRIVER') || '(not set)';
  const mode = driver === 'chargily' ? val('CHARGILY_MODE') || 'test' : driver === 'slickpay' ? val('SLICKPAY_MODE') || 'test' : '';
  console.log(`gateway in .env: ${driver}${mode ? ` (${mode})` : ''}   — the API reads it at start (pm2 restart after a change)`);

  console.log(`\n== online payments, plans and packs (newest ${take})`);
  console.log('created               provider  status    amount   paid at               checkout    workspace  what');
  const pays = await db.billingPayment.findMany({ where: { provider: { not: 'manual' } }, orderBy: { createdAt: 'desc' }, take });
  for (const p of pays) {
    console.log(`${t(p.createdAt)}  ${p.provider.padEnd(8)}  ${p.status.padEnd(8)}  ${String(p.amount).padStart(7)}  ${t(p.paidAt)}  ${tail(p.providerCheckoutId).padEnd(10)}  ${tail(p.workspaceId).padEnd(9)}  ${intent(p.raw)}`);
    const r = p.raw && typeof p.raw === 'object' ? p.raw : {};
    if (r.failureReason || r.flagged) console.log(`    ↳ ${r.failureReason ? `failure: ${String(r.failureReason).slice(0, 120)}` : ''}${r.flagged ? ` flagged: ${r.flagged.reason} (received ${r.flagged.amount})` : ''}`);
  }
  if (!pays.length) console.log('(none)');

  console.log(`\n== order payment links (newest ${take})`);
  const links = await db.orderPayment.findMany({ orderBy: { createdAt: 'desc' }, take });
  for (const l of links) console.log(`${t(l.createdAt)}  ${l.provider.padEnd(8)}  ${l.status.padEnd(8)}  ${String(l.amount).padStart(7)}  ${t(l.paidAt)}  ${tail(l.providerRef).padEnd(10)}  order ${tail(l.orderId)}`);
  if (!links.length) console.log('(none)');

  console.log(`\n== gateway confirmations received (webhooks, newest ${take})`);
  console.log('received              provider  processed             event                  result');
  const evs = await db.inboundEvent.findMany({ where: { OR: [{ externalId: { startsWith: 'chargily:' } }, { externalId: { startsWith: 'slickpay:' } }] }, orderBy: { receivedAt: 'desc' }, take });
  for (const e of evs) {
    const pl = e.payload && typeof e.payload === 'object' ? e.payload : {};
    console.log(`${t(e.receivedAt)}  ${e.provider.padEnd(8)}  ${t(e.processedAt)}  ${String(pl.status ?? pl.type ?? '?').padEnd(8)} ${tail(pl.checkoutId).padEnd(12)}  ${e.error ? `error: ${String(e.error).slice(0, 100)}` : e.processedAt ? 'applied' : 'waiting'}`);
  }
  if (!evs.length) console.log('(none — no confirmation from the gateway has reached the server)');

  const stuck = pays.filter((p) => p.status === 'pending' && Date.now() - new Date(p.createdAt).getTime() > 20 * 60_000);
  console.log('\n== reading');
  if (!pays.length && !links.length) console.log('- no online payment was started yet');
  for (const p of pays.filter((x) => x.status === 'paid').slice(0, 3)) console.log(`- ${tail(p.providerCheckoutId)} PAID ${p.amount} DA at ${t(p.paidAt)} → applied to the workspace (plan / credits)`);
  for (const p of stuck.slice(0, 3)) console.log(`- ${tail(p.providerCheckoutId)} still pending after 20 min: not paid, or the confirmation did not arrive (the 10-min reconcile asks the gateway)`);
  await db.$disconnect();
})().catch(async (e) => {
  console.error('diag failed:', e.message);
  await db.$disconnect();
  process.exit(1);
});
