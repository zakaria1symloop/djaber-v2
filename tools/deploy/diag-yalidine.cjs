// Read-only check of the Yalidine connection from the server (03/12: « Yalidine: connecting the account and the test do
// not work at all »). For each Yalidine account it prints:
//   - the stored last test (ok / error code);
//   - the shape of the stored keys: length, digits only, spaces, invisible or non-ASCII characters, whether API ID and
//     token look swapped. NEVER a value: a key that appears in Yalidine's answer is masked;
//   - the answer to ONE `GET /v1/wilayas/?page_size=1` with the stored keys, the same call as the « Tester » button.
//     It creates nothing at Yalidine. Printed: status, time, content type, server, quota headers, the start of the body,
//     and for a network failure its real cause (the API turns every one into « injoignable »).
// When that call fails, two comparison calls follow, both read-only: the same GET without keys (Yalidine's answer to
// missing keys), and, after a 403 page that is not JSON, the same GET with a browser User-Agent (a firewall in front
// of Yalidine refusing the server, not the keys).
// Usage on the server, from the repo root (the script may sit outside it):  node ~/diag-yalidine.cjs ["shop name"]
const fs = require('fs');
const path = require('path');
const dns = require('dns').promises;
const crypto = require('crypto');

// the account's host: Yalidine, or Guepex (same API, account baseUrl https://api.guepex.app — 03/12)
const hostOf = (a) => (a.baseUrl === 'https://api.guepex.app' ? 'https://api.guepex.app/v1' : 'https://api.yalidine.app/v1');
const root = process.env.APP_DIR || process.cwd();
const envFile = [path.join(root, '.env'), path.join(root, 'apps/api/.env')].find((f) => fs.existsSync(f));
if (!envFile) {
  console.error('.env not found (run it from the repo root, or set APP_DIR)');
  process.exit(1);
}
const env = Object.fromEntries(
  fs
    .readFileSync(envFile, 'utf8')
    .split(/\r?\n/)
    .map((l) => /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(l))
    .filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^["']|["']$/g, '')]),
);
const { PrismaClient } = require(require.resolve('@prisma/client', { paths: [path.join(root, 'packages/db')] }));
const db = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });

// same format as apps/api/src/core/crypto/crypto.service.ts: `<id>:<base64 32 bytes>,…` → `<id>.<iv>.<tag>.<data>`
const keys = new Map();
for (const part of (env.ENCRYPTION_KEYS || '').split(',').filter((p) => p.trim())) {
  const i = part.indexOf(':');
  keys.set(part.slice(0, i).trim(), Buffer.from(part.slice(i + 1).trim(), 'base64'));
}
const decryptJson = (stored) => {
  const [id, iv, tag, data] = Buffer.from(stored).toString('utf8').split('.');
  const key = keys.get(id);
  if (!key) throw new Error(`no encryption key « ${id} » in ENCRYPTION_KEYS`);
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8'));
};

const t = (d) => (d ? new Date(d).toISOString().replace('T', ' ').slice(0, 16) + 'Z' : '—');
/** Shape of a key, never its value. */
const shape = (v) => {
  const s = typeof v === 'string' ? v : '';
  const odd = [...s].filter((ch) => ch.charCodeAt(0) < 0x21 || ch.charCodeAt(0) > 0x7e).map((ch) => `U+${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`);
  return {
    present: s.length > 0,
    length: s.length,
    digitsOnly: /^\d+$/.test(s),
    lettersAndDigitsOnly: /^[A-Za-z0-9]+$/.test(s),
    spacesOrInvisible: odd.length ? [...new Set(odd)].join(' ') : 'none',
  };
};

(async () => {
  console.log('== driver', { COURIER_DRIVER: env.COURIER_DRIVER || 'fake (default)', ENCRYPTION_KEYS: keys.size ? `${keys.size} key(s)` : 'MISSING' });
  if (!/^live$/i.test(env.COURIER_DRIVER ?? '')) console.log('!! COURIER_DRIVER is not "live": the « Tester » button is simulated, Yalidine is never called.');
  for (const host of ['api.yalidine.app', 'api.guepex.app']) {
    try {
      const ips = await dns.lookup(host, { all: true });
      console.log(`== DNS ${host} →`, ips.map((a) => a.address).join(', '));
    } catch (e) {
      console.log(`!! DNS ${host} failed:`, e.code || e.message);
    }
  }

  const shop = process.argv[2];
  const accounts = await db.courierAccount.findMany({
    where: { provider: 'yalidine', ...(shop ? { workspace: { name: { contains: shop, mode: 'insensitive' } } } : {}) },
    orderBy: { createdAt: 'asc' },
    include: { workspace: { select: { name: true } } },
  });
  console.log(`== Yalidine accounts (${accounts.length})${shop ? ` for « ${shop} »` : ''}`);
  if (!accounts.length) console.log('   none: the account was never saved (the dialog refused it before any test). Note the message the dialog shows.');

  for (const a of accounts) {
    const BASE = hostOf(a);
    console.log(`\n-- ${a.workspace?.name ?? a.workspaceId} · « ${a.displayName} » · ${BASE} · created ${t(a.createdAt)} · ${a.isActive ? 'active' : 'inactive'}${a.isDefault ? ' · default' : ''}`);
    console.log(`   last test ${t(a.lastTestedAt)} ${a.lastTestOk === null ? '(never)' : a.lastTestOk ? `ok ${a.lastTestLatencyMs ?? ''} ms` : `FAILED ${a.lastTestError ?? ''}`}`);
    let creds;
    try {
      creds = decryptJson(a.credentials);
    } catch (e) {
      console.log('!! stored keys unreadable:', e.message);
      continue;
    }
    const id = String(creds.apiId ?? '');
    const token = String(creds.apiToken ?? '');
    console.log('   API ID   ', shape(id));
    console.log('   API TOKEN', shape(token));
    if (id && token && id.length > token.length) console.log('!! the API ID is longer than the token: the two fields may be swapped');
    const mask = (s) => [id, token].filter((k) => k.length >= 4).reduce((acc, k) => acc.split(k).join('••••'), s);

    const call = async (label, headers) => {
      const t0 = Date.now();
      try {
        const res = await fetch(`${BASE}/wilayas/?page_size=1`, { headers, signal: AbortSignal.timeout(10_000) });
        const body = await res.text();
        const h = (k) => res.headers.get(k);
        const quota = ['x-second-quota-left', 'x-minute-quota-left', 'x-hour-quota-left', 'x-day-quota-left'].map((k) => (h(k) !== null ? `${k.split('-')[1]} ${h(k)}` : null)).filter(Boolean);
        console.log(`   [${label}] HTTP ${res.status} in ${Date.now() - t0} ms · type ${h('content-type') || '—'} · server ${h('server') || '—'}${h('cf-ray') ? ' · cloudflare' : ''}${quota.length ? ` · quota left ${quota.join(', ')}` : ''}`);
        console.log(`   [${label}] body: ${mask(body.replace(/\s+/g, ' ')).slice(0, 300) || '(empty)'}`);
        return { status: res.status, json: /json/i.test(h('content-type') || '') || /^\s*[{[]/.test(body) };
      } catch (e) {
        const cause = e.cause ? `${e.cause.code || ''} ${e.cause.message || ''}`.trim() : '';
        console.log(`   [${label}] FAILED after ${Date.now() - t0} ms: ${e.name} ${mask(e.message)}${cause ? ` · cause ${mask(cause)}` : ''}`);
        return { status: 0, json: false };
      }
    };

    const base = { Accept: 'application/json' };
    const r = await call('stored keys', { ...base, 'X-API-ID': id, 'X-API-TOKEN': token });
    if (r.status === 200) {
      console.log('   => Yalidine accepts these keys from this server. If the screen still fails, note its exact message.');
      continue;
    }
    await call('without keys', base);
    if (r.status === 403 && !r.json) await call('browser user-agent', { ...base, 'X-API-ID': id, 'X-API-TOKEN': token, 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' });
  }
})()
  .catch((e) => console.error('diag failed:', e.message))
  .finally(() => db.$disconnect());
