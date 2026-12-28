// One sentence per file: the hand-written text when there is one, else the cleaned opening comment, else a rule by file type.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { files, info } from './extract.mjs';
import { doubtful } from './clean.mjs';
const here = dirname(fileURLToPath(import.meta.url));
export const problems = [];
const texts = new Map();
const scope = { 'texts-server.txt': (f) => /^apps\/(api|worker)\//.test(f), 'texts-web.txt': (f) => f.startsWith('apps/web/'), 'texts-shared.txt': (f) => /^(packages|tools)\//.test(f) };
for (const [file, ok] of Object.entries(scope)) for (const line of readFileSync(resolve(here, file), 'utf8').split('\n')) {
  const m = /^(\S+) \| (.+)$/.exec(line.trim()); if (!m) { if (line.trim()) problems.push(`bad line ${line}`); continue; }
  const key = m[1].replace(/^A\//, 'apps/api/src/');
  const hit = files.filter((f) => ok(f) && (f === key || f.endsWith(`/${key}`)));
  if (hit.length !== 1) { problems.push(`${hit.length ? 'several files' : 'no file'} for ${m[1]}: ${hit.join(' ')}`); continue; }
  if (texts.has(hit[0])) problems.push(`twice ${hit[0]}`);
  texts.set(hit[0], m[2]);
}
const byType = (f) => {
  if (/\.module\.ts$/.test(f)) return 'Declares the routes and services of the module.';
  if (/\/dto\.ts$|\.dto\.ts$/.test(f)) return 'Shape of the requests accepted by the routes.';
  if (/loading\.tsx$/.test(f)) return 'Shown while the page loads.';
  if (/layout\.tsx$/.test(f)) return 'Frame common to the pages of the folder.';
  if (/not-found\.tsx$/.test(f)) return 'Page not found.';
  if (/contracts\.ts$/.test(f)) return 'Names of the data exchanged with the server.';
  if (/\/index\.ts$/.test(f)) return 'Entry file: gives access to the other files of the folder.';
  if (/\.storybook\//.test(f)) return 'Settings of Storybook.';
  return '';
};
export const describe = files.map((f) => { const i = info(f); const own = texts.get(f); const text = own ?? (byType(f) || i.desc); return { ...i, text, own: !!own }; });
export const weak = describe.filter((d) => !d.own && doubtful(d.text) && !byType(d.f) && !/page\.tsx$/.test(d.f));
