// Builds the two files a merchant installs in their shop (docs/specs/16-store-connectors.md §2):
//   node tools/store-plugins/build.mjs          writes apps/web/public/plugins/djaber-<shop>.zip
//   node tools/store-plugins/build.mjs --check  fails when a zip is older than its source
// The bytes depend only on the sources (fixed date, sorted names), so a rebuild without a change leaves git clean.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const files = (dir, at = '') => readdirSync(join(dir, at), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap((e) => (e.isDirectory() ? files(dir, `${at}${e.name}/`) : [`${at}${e.name}`]));
const DATE = ((2026 - 1980) << 9) | (12 << 5) | 28;

const zip = (entries) => {
  const body = [];
  const index = [];
  let at = 0;
  for (const [name, data] of entries) {
    const n = Buffer.from(name);
    const z = deflateRawSync(data, { level: 9 });
    const h = Buffer.alloc(26);
    h.writeUInt16LE(20, 0);
    h.writeUInt16LE(0x0800, 2);
    h.writeUInt16LE(8, 4);
    h.writeUInt16LE(0, 6);
    h.writeUInt16LE(DATE, 8);
    h.writeUInt32LE(crc32(data), 10);
    h.writeUInt32LE(z.length, 14);
    h.writeUInt32LE(data.length, 18);
    h.writeUInt16LE(n.length, 22);
    body.push(Buffer.from('PK\x03\x04', 'latin1'), h, n, z);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE((0o100644 << 16) >>> 0, 6);
    tail.writeUInt32LE(at, 10);
    index.push(Buffer.from('PK\x01\x02', 'latin1'), Buffer.from([20, 3]), h, tail.subarray(0, 14), n);
    at += 30 + n.length + z.length;
  }
  const dir = Buffer.concat(index);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(entries.length, 4);
  end.writeUInt16LE(entries.length, 6);
  end.writeUInt32LE(dir.length, 8);
  end.writeUInt32LE(at, 12);
  return Buffer.concat([...body, dir, Buffer.from('PK\x05\x06', 'latin1'), end]);
};

let stale = 0;
for (const shop of ['woocommerce', 'prestashop']) {
  const src = join(root, 'apps/store-plugins', shop);
  const out = join(root, 'apps/web/public/plugins', `djaber-${shop}.zip`);
  // same bytes on Windows and Linux whatever git does to the line ends
  const data = zip(files(src).map((f) => [f, Buffer.from(readFileSync(join(src, f), 'utf8').replace(/\r\n/g, '\n'))]));
  if (process.argv.includes('--check')) {
    const same = existsSync(out) && readFileSync(out).equals(data);
    if (!same) stale++;
    console.log(`${same ? 'up to date' : 'OUT OF DATE'}  ${shop}`);
  } else {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, data);
    console.log(`${out} (${data.length} bytes)`);
  }
}
process.exit(stale ? 1 : 0);
