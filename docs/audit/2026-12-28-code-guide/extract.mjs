// Reads the code: for each file its lines, its opening comment (cleaned of the internal references) and what it holds
// (routes of a controller, methods of a service, exported components and functions). Used by build.mjs.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clean } from './clean.mjs';
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const list = execSync('git ls-files apps packages tools', { cwd: ROOT, maxBuffer: 1e8 }).toString().trim().split('\n');
export const all = list;
const isTest = (f) => /\.(spec|test|stories)\.|\/test\/|\/e2e\/|\/e2e-workflow\/|__tests__|\/migrations\//.test(f);
export const files = list.filter((f) => /\.(ts|tsx|mjs|cjs|js|sh|css|prisma)$/.test(f) && !isTest(f) && !/next-env/.test(f));

const header = (s) => {
  const t = s.replace(/^#!.*\n/, '').replace(/^\s*(['"]use (client|server)['"];?\s*)/, '');
  const lines = t.split('\n'); const out = []; let block = false;
  for (const l of lines.slice(0, 60)) {
    const x = l.trim();
    if (!out.length && (x === '' || /^import\b|^\} from|^['"]use |^set -/.test(x))) continue;
    if (block || x.startsWith('/*')) { out.push(x.replace(/^\/\*+/, '').replace(/\*\/.*$/, '').replace(/^\*\s?/, '')); block = !x.includes('*/'); if (!block) break; continue; }
    if (/^\/\//.test(x)) { out.push(x.replace(/^\/\/+\s?/, '')); continue; }
    if (/^#/.test(x)) { out.push(x.replace(/^#+\s?/, '')); continue; }
    break;
  }
  return out.join(' ');
};
export const read = (f) => readFileSync(resolve(ROOT, f), 'utf8');
export const info = (f) => {
  const s = read(f);
  const names = new Set();
  const routes = [];
  if (/@Controller\(/.test(s)) {
    for (const part of s.split(/(?=@Controller\()/).slice(1)) {
      const base = (/@Controller\(\s*(?:\{[^}]*path:\s*)?['"`]?([^'"`)},]*)/.exec(part)?.[1] ?? '').trim();
      for (const m of part.matchAll(/^\s*@(Get|Post|Put|Patch|Delete)\(\s*(?:['"`]([^'"`]*)['"`])?/gm)) routes.push(`${m[1].toUpperCase()} /${[base, m[2]].filter(Boolean).join('/')}`.replace(/\/+/g, '/'));
    }
  }
  for (const m of s.matchAll(/^export (?:default )?(?:abstract )?(?:async )?(?:function|const|class|let) \*?(\w+)/gm)) names.add(m[1]);
  const methods = [];
  if (/^export (?:abstract )?class /m.test(s)) for (const m of s.matchAll(/^  (?:public )?(?:static )?(?:async )?(\w+)(?:<[^>]*>)?\(/gm)) if (!/^(constructor|if|for|while|switch|return|catch|onModuleInit|super|await)$/.test(m[1])) methods.push(m[1]);
  return { f, lines: s.split('\n').length, raw: header(s), desc: clean(header(s)), names: [...names], routes, methods: [...new Set(methods)] };
};
