// Djaber code guide (A4 landscape, Symloop style): where each file is, what it contains, which one to edit.
// Run from apps/web:  node ../../docs/audit/2026-12-28-code-guide/build.mjs
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, all, read } from './extract.mjs';
import { describe, problems, weak } from './describe.mjs';
import { HOWTO, RECIPES } from './howto.mjs';
import { FEATURES, FOLDERS, MODULES, PAGE_SCREEN, PAGE_TEXT, TEXT_FILES } from './parts.mjs';
const here = dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(resolve(process.cwd(), 'package.json'))('@playwright/test');
const { PDFDocument } = createRequire(resolve(process.cwd(), '../api/package.json'))('pdf-lib');
const logo = `data:image/png;base64,${readFileSync(resolve(here, '../2026-12-28-architecture/symloop-logo.png')).toString('base64')}`;
const DATE = '28 December 2026';
const fail = [...problems, ...weak.map((w) => `unclear: ${w.f}`)];
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const t = (s) => esc(s).replace(/"([^"]+)"/g, '“$1”').replace(/`([^`]+)`/g, '<code>$1</code>');
const path = (s) => esc(s).replace(/([/.\-_])(?=\w)/g, '$1<wbr>');
const num = (n) => n.toLocaleString('en-US').replace(/,/g, ' ');
const table = (cls, head, rows) => `<table class="${cls}"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

// ---- what is inside a file: its routes, else its main functions
const HIDE = /^(?:Get|Post|onModule\w*|toString|default|dynamic|generateMetadata|metadata|revalidate)$|Dto$/;
const inside = (d) => {
  if (d.routes.length) { const r = d.routes.slice(0, 3).join(' · '); return `<code>${path(r)}</code>${d.routes.length > 3 ? ` <i>+ ${d.routes.length - 3} routes</i>` : ''}`; }
  if (/^tools\/gen-/.test(d.f)) return ''; // the names found there are those of the file it writes
  const cls = d.names.filter((n) => /(Service|Processor|Gateway|Adapter|Guard|Interceptor|Controller|Effects|Resolver|Producer|Registry|Runner|Relay)$/.test(n));
  const list = [...new Set((cls.length && d.methods.length ? [...d.methods, ...d.names.filter((n) => !cls.includes(n))] : [...d.names, ...d.methods]).filter((n) => !HIDE.test(n)))];
  const caps = (n) => /^[A-Z][A-Z0-9_]+$/.test(n); list.sort((a, b) => caps(a) - caps(b)); // functions before constants
  const out = []; let len = 0;
  for (const n of list) { if (len + n.length > 88 || out.length >= 7) break; out.push(n); len += n.length + 2; }
  return out.length ? `<code>${out.join(', ')}</code>${list.length > out.length ? ` <i>+ ${list.length - out.length}</i>` : ''}` : '';
};
const byFile = new Map(describe.map((d) => [d.f, d]));
const used = new Set();
const fileTable = (list, base) => table('files', ['File', 'Lines', 'What it contains', 'Main functions or routes inside'], list.map((d) => { used.add(d.f); return [path(d.f.slice(base.length)), num(d.lines), t(d.text), inside(d)]; }));
const under = (p) => describe.filter((d) => d.f.startsWith(p));
const order = (l) => [...l].sort((a, b) => (a.f.split('/').length - b.f.split('/').length) || a.f.localeCompare(b.f));
const group = (title, text, base, list) => `<section class="group"><div class="gh"><h3>${t(title)}</h3><code>${path(base)}</code></div>${text ? `<p>${t(text)}</p>` : ''}${fileTable(list, base)}</section>`;

// ---- 1 folders
const count = (p) => describe.filter((d) => d.f.startsWith(p));
const folders = table('folders', ['Folder', 'What is inside', 'Files', 'Lines'], FOLDERS.map(([p, text]) => { const l = count(p); if (!existsSync(resolve(ROOT, p))) fail.push(`no folder ${p}`); return [`<code>${p}</code>`, t(text), l.length ? num(l.length) : '', l.length ? num(l.reduce((a, d) => a + d.lines, 0)) : '']; }));

// ---- 2 « I want to change … »
const SHORT = [['apps/api/src/modules/', 'modules/'], ['apps/api/src/core/', 'core/'], ['apps/web/src/features/', 'features/'], ['apps/web/src/components/', 'components/'], ['apps/web/src/app/', 'app/'], ['packages/shared/src/', 'shared/'], ['packages/ui/src/', 'ui/'], ['packages/db/', 'db/']];
const lineOf = (f, sym) => read(f).split('\n').findIndex((l) => l.includes(sym) && !/^\s*(\/\/|\*|import)/.test(l)) + 1;
const howto = HOWTO.map(([title, rows]) => `<section class="group"><h3>${t(title)}</h3>${table('howto', ['I want to change…', 'File to edit', 'Good to know'], rows.map(([what, f, sym, note]) => {
  if (!f) return [t(what), '<i>no code to edit</i>', t(note)];
  if (!existsSync(resolve(ROOT, f))) { fail.push(`howto: no file ${f}`); return ['', '', '']; }
  const n = sym ? lineOf(f, sym) : 0; if (sym && !n) fail.push(`howto: ${sym} not in ${f}`);
  return [t(what), `<code>${path(f)}</code>${n ? ` <i>line ${num(n)}</i>` : ''}`, t(note)];
}))}</section>`).join('');

// ---- 3 recipes
const recipes = `<div class="recipes">${RECIPES.map(([title, steps]) => `<div class="recipe"><h3>${t(title)}</h3><ol>${steps.map((s) => `<li>${t(s)}</li>`).join('')}</ol></div>`).join('')}</div>`;

// ---- 4 pages: address → page file → file of the screen
const pages = describe.filter((d) => /^apps\/web\/src\/app\/\[locale\]\/.*page\.tsx$/.test(d.f)).map((d) => {
  used.add(d.f);
  const url = d.f.replace('apps/web/src/app/[locale]', '').replace(/\/page\.tsx$/, '').replace(/\/\([^)]+\)/g, '') || '/';
  const area = /\((app|admin|auth|backoffice|onboarding|public)\)/.exec(d.f)?.[1] ?? 'public';
  const imports = [...read(d.f).matchAll(/import (?:type )?\{([^}]*)\} from '@\/features\/([^']+)'/g)].filter((m) => !/\/(logic|api|specs?|shared|contracts|tabs)$/.test(m[2]));
  let screen = d.f; let comp = '';
  if (d.lines <= 60 && imports.length) { const f = ['tsx', 'ts'].map((x) => `apps/web/src/features/${imports[0][2]}.${x}`).find((x) => byFile.has(x)); if (f) { screen = f; comp = imports[0][1].split(',')[0].trim(); } }
  if (PAGE_SCREEN[url]) { [screen, comp] = PAGE_SCREEN[url]; if (!byFile.get(screen)?.names.includes(comp)) fail.push(`${comp} not in ${screen}`); }
  const text = PAGE_TEXT[url] ?? (screen !== d.f ? byFile.get(screen).text : '');
  if (!text) fail.push(`no text for the page ${url}`);
  return { url, area, lines: d.lines, screen, comp, text, file: d.f };
});
for (const u of Object.keys(PAGE_TEXT)) if (!pages.some((p) => p.url === u)) fail.push(`text for a page that does not exist ${u}`);
const AREAS = [['app', 'The shop', '(app)'], ['backoffice', 'The back office', '(backoffice)'], ['auth', 'Accounts', '(auth)'], ['onboarding', 'First setup', '(onboarding)'], ['public', 'Public site', '(public) and next to it'], ['admin', 'The earlier administration', '(admin)']];
const pageMap = AREAS.map(([k, title, dir]) => { const l = pages.filter((p) => p.area === k); return `<section class="group"><div class="gh"><h3>${title}</h3><code>apps/web/src/app/[locale]/${dir}</code></div>${table('pages', ['Address', 'File of the screen', 'What it shows'], l.map((p) => [path(p.url), `<code>${path(p.screen.replace('apps/web/src/', ''))}</code>${p.comp ? ` <i>${p.comp}</i>` : ''}`, t(p.text)]))}</section>`; }).join('');

// ---- 5-6 server
const core = [['core', 'apps/api/src/core/', 'Used by every module: sign-in, rights, shop, errors, queues, files, e-mails.'], ['worker', 'apps/api/src/worker/', 'The program that runs the background jobs.']].map(([n, p, x]) => group(n === 'core' ? 'Core' : 'Worker', x, p, order(under(p)))).join('') +
  group('Start and settings', '', 'apps/', order(describe.filter((d) => /^apps\/api\/[^/]+$|^apps\/api\/src\/[^/]+$|^apps\/worker\//.test(d.f))));
const moduleDirs = [...new Set(under('apps/api/src/modules/').map((d) => d.f.split('/')[4]))];
for (const m of moduleDirs) if (!MODULES[m]) fail.push(`no text for module ${m}`);
const modules = Object.entries(MODULES).map(([m, [title, x]]) => group(title, x, `apps/api/src/modules/${m}/`, order(under(`apps/api/src/modules/${m}/`)))).join('');
// ---- 7-8 web
const featureDirs = [...new Set(under('apps/web/src/features/').map((d) => d.f.split('/')[4]))];
for (const m of featureDirs) if (!FEATURES[m]) fail.push(`no text for feature ${m}`);
const features = Object.entries(FEATURES).map(([m, [title, x]]) => group(title, x, `apps/web/src/features/${m}/`, order(under(`apps/web/src/features/${m}/`)))).join('');
const webRest = group('Common components', 'Parts used by several screens, and the frames of the application.', 'apps/web/src/components/', order(under('apps/web/src/components/'))) + group('Common functions', 'Calls to the server, session, texts, forms, live updates.', 'apps/web/src/lib/', order(under('apps/web/src/lib/'))) + group('Languages', '', 'apps/web/src/i18n/', order(under('apps/web/src/i18n/'))) +
  group('Frames, styles and settings', '', 'apps/web/', order(describe.filter((d) => d.f.startsWith('apps/web/') && !used.has(d.f))));
// ---- 9 packages, 10 texts and database, 11 tools
const pk = group('Shared rules', 'Forms, checks, statuses, errors and formats used by both the server and the screens.', 'packages/shared/', order(under('packages/shared/'))) + group('Design components', 'Every visual part of the application.', 'packages/ui/', order(under('packages/ui/'))) + group('Database', 'The schema and the starting data.', 'packages/db/', order(under('packages/db/')));
const M = 'packages/shared/src/i18n/messages/';
const texts = table('folders', ['File', 'Texts of', 'Number of texts'], TEXT_FILES.map(([f, x]) => { if (!all.includes(`${M}${f}.fr.json`)) fail.push(`no text file ${f}`); return [`<code>${f}.<b>fr</b>.json</code>`, t(x), num(Object.keys(JSON.parse(read(`${M}${f}.fr.json`))).length)]; }));
for (const f of all.filter((x) => x.startsWith(M) && x.endsWith('.fr.json'))) if (!TEXT_FILES.some(([n]) => f === `${M}${n}.fr.json`)) fail.push(`text file not described ${f}`);
const schema = read('packages/db/prisma/schema.prisma').split('\n');
const models = schema.map((l, i) => [/^model (\w+)/.exec(l)?.[1], i]).filter(([n]) => n).map(([n, i]) => { let c = 0; for (let j = i + 1; !/^\}/.test(schema[j]); j++) if (/^\s+\w+\s+(String|Int|BigInt|Boolean|DateTime|Json|Float|Decimal|Bytes|[A-Z]\w+)/.test(schema[j])) c++; return [n, i + 1, c]; }).sort((a, b) => a[0].localeCompare(b[0]));
const tables = `<div class="index">${models.map(([n, l]) => `<div><b>${n}</b><span>${num(l)}</span></div>`).join('')}</div>`;
const tools = group('Tools', 'Run by hand from the main folder of the project.', 'tools/', order(under('tools/')));
// ---- 12 routes
const routed = describe.filter((d) => d.routes.length); const total = routed.reduce((a, d) => a + d.routes.length, 0);
const routes = `<div class="routes">${routed.map((d) => `<div class="rt"><h4>${path(d.f.replace('apps/api/src/', ''))}</h4>${d.routes.map((r) => { const [v, u] = r.split(' '); return `<div><span>${v}</span>${path(u)}</div>`; }).join('')}</div>`).join('')}</div>`;

const left = describe.filter((d) => !used.has(d.f)); for (const d of left) fail.push(`not in the guide: ${d.f}`);
const lines = describe.reduce((a, d) => a + d.lines, 0);
const CH = [
  ['Where things are', 'The project is one folder with two applications, three shared packages and tools. Tests are kept beside the code and are not listed here.', folders + `<section class="keep"><h3>How a screen reaches the database</h3>${table('howto', ['Step', 'Where', 'Example with the orders'], [['1. The page', '<code>apps/web/src/app</code>', '<code>(app)/orders/page.tsx</code> gives the address /orders'], ['2. The screen', '<code>apps/web/src/features</code>', '<code>orders/list/orders-list.tsx</code> draws the list'], ['3. The request', '<code>features/&lt;subject&gt;/api.ts</code>', '<code>orders/api.ts</code> asks GET /orders'], ['4. The route', '<code>&lt;module&gt;/*.controller.ts</code>', '<code>orders/orders.controller.ts</code> checks the right to read'], ['5. The rule', '<code>&lt;module&gt;/*.service.ts</code>', '<code>orders/order.service.ts</code> does the work'], ['6. The table', '<code>packages/db/prisma/schema.prisma</code>', 'the table Order']])}</section><section class="keep"><h3>Endings of the file names</h3>${table('howto', ['Ending', 'Meaning', 'Edit it to'], [['<code>.controller.ts</code>', 'The routes of a module', 'add or protect a route'], ['<code>.service.ts</code>', 'The rules of a module', 'change what the application does'], ['<code>.presenter.ts</code>', 'The data returned to the screens', 'add a field or an action button'], ['<code>.processor.ts</code>', 'A background job', 'change what runs in the background'], ['<code>.adapter.ts</code>, <code>.gateway.ts</code>', 'The connection with another company', 'adapt to their changes'], ['<code>-rules.ts</code>, <code>logic.ts</code>', 'Calculations without database', 'change a rule or a limit'], ['<code>spec.ts</code> or <code>specs.ts</code> in features', 'Filters and sorting of a list', 'add a filter'], ['<code>.spec.ts</code>', 'The tests of the file beside it', 'keep them up to date']])}</section>`],
  ['I want to change…', 'Find the change on the left and open the file in the middle. When a line is given, it is the exact place on the date of this guide.', howto],
  ['Usual changes, step by step', '', recipes],
  ['Every page of the site', 'From the address in the browser to the file that draws the screen. Every address starts with the language, for example /fr/orders. The file of the page itself, page.tsx, has the same path as the address.', pageMap],
  ['Server: common part', 'Everything the modules rely on.', core],
  ['Server: the modules', `One folder per subject. The largest files are the ones to open with care.`, modules],
  ['Web: the screens', 'One folder per subject, with the same names as the server modules where possible.', features],
  ['Web: common part', '', webRest],
  ['Shared packages', '', pk],
  ['Texts and tables', '', `<h3>Text files</h3><p>In <code>${M}</code>. Each file also exists in <code>.ar.json</code> and <code>.en.json</code>.</p>${texts}<h3>Tables of the database</h3><p>The ${models.length} tables with their line in <code>packages/db/prisma/schema.prisma</code>.</p>${tables}`],
  ['Tools', '', tools],
  ['Index of the API addresses', `The ${num(total)} addresses of the server, under the file that answers. All start with /api/v1, except the technical checks.`, routes],
];
const css = `@page { size: 297mm 210mm }
* { box-sizing: border-box } html { -webkit-print-color-adjust: exact; print-color-adjust: exact } body { margin: 0; font: 9.6pt/1.45 "Segoe UI", Arial, sans-serif; color: #111 }
h1, h2, h3, h4 { font-family: Montserrat, "Segoe UI", sans-serif; margin: 0 } a { color: inherit; text-decoration: none } code { font-family: Consolas, monospace; font-size: .94em; overflow-wrap: anywhere } i { font-style: normal; color: #666; font-size: .92em }
.chapter { break-before: page } .chapter > header { display: flex; gap: 9mm; align-items: baseline; border-bottom: .5mm solid #111; padding-bottom: 3.5mm; margin-bottom: 5mm } .no { font: 300 26pt/1 Montserrat } .chapter h2 { font-size: 20pt; font-weight: 600; line-height: 1.15; letter-spacing: -.01em } .intro { margin: 2mm 0 0; color: #444; font-size: 10.6pt; max-width: 225mm }
.chapter > h3 { font-size: 12.5pt; font-weight: 600; margin: 7mm 0 3mm; break-after: avoid } .chapter > p { margin: 0 0 4mm; max-width: 245mm }
.keep { break-inside: avoid; margin-top: 7mm } .keep h3 { font-size: 12.5pt; font-weight: 600; margin-bottom: 3mm } .group { margin: 0 0 8mm } .gh { display: flex; align-items: baseline; gap: 5mm; break-after: avoid } .group h3 { font-size: 12.5pt; font-weight: 600; break-after: avoid; margin-bottom: 1.5mm } .gh code { color: #666; font-size: 8.6pt } .group > p { margin: 0 0 2mm; color: #444; break-after: avoid }
table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 8.8pt; line-height: 1.34 } th { text-align: left; font: 600 8.4pt Montserrat; border-bottom: .5mm solid #111; padding: 1.4mm 4mm 1.4mm 0; vertical-align: bottom } td { border-bottom: .25mm solid #ccc; padding: 1.15mm 4mm 1.15mm 0; vertical-align: top; overflow-wrap: break-word } td:first-child { font-weight: 600 } tr { break-inside: avoid } thead { display: table-header-group }
.files th:nth-child(1) { width: 23% } .files th:nth-child(2) { width: 6% } .files th:nth-child(3) { width: 36% } .files td:nth-child(2), .files th:nth-child(2) { text-align: right; padding-right: 6mm; color: #444 } .files td:nth-child(4) { font-size: 8.2pt; color: #333 }
.howto th:nth-child(1) { width: 27% } .howto th:nth-child(2) { width: 40% } .pages th:nth-child(1) { width: 26% } .pages th:nth-child(2) { width: 40% } .folders th:nth-child(1) { width: 26% } .folders th:nth-child(3), .folders th:nth-child(4) { width: 13% } .folders td b { font-weight: 700 }
.recipes { display: grid; grid-template-columns: 1fr 1fr; gap: 4.5mm 12mm } .recipe { border-top: .5mm solid #111; padding-top: 2.4mm; break-inside: avoid } .recipe h3 { font-size: 11.4pt; font-weight: 600 } .recipe ol { margin: 1.2mm 0 0; padding-left: 5mm; font-size: 9.2pt; line-height: 1.36 } .recipe li { margin-bottom: .5mm; padding-left: 1mm }
.index { columns: 5; column-gap: 8mm; font-size: 8.6pt } .index div { display: flex; justify-content: space-between; border-bottom: .2mm solid #ddd; padding: .7mm 0; break-inside: avoid } .index b { font-weight: 600 } .index span { color: #666 }
.routes { columns: 3; column-gap: 9mm; font: 7.7pt/1.34 Consolas, monospace } .rt { margin-bottom: 3.2mm } .rt h4 { font: 600 7.9pt/1.3 Montserrat; break-after: avoid; border-bottom: .3mm solid #111; padding-bottom: .6mm; margin-bottom: .8mm } .rt div { display: flex; break-inside: avoid; overflow-wrap: anywhere } .rt span { flex: 0 0 13mm; color: #666 }
.front { display: grid; grid-template-columns: 1fr 1fr; gap: 16mm } .front h2 { font-size: 20pt; font-weight: 600; margin-bottom: 4mm } .front p { margin: 0 0 4mm; font-size: 10.4pt } .toc a { display: flex; gap: 5mm; border-bottom: .2mm solid #ccc; padding: 2.2mm 0; font-size: 10.4pt } .toc span:first-child { width: 7mm; color: #666 } .toc b { margin-left: auto; font-weight: 600 }
.cover { height: 210mm; background: #000; color: #fff; padding: 16mm 18mm; display: flex; flex-direction: column; justify-content: space-between } .cover img { width: 66mm; margin-left: -1mm } .cover h1 { font-weight: 300; font-size: 44pt; line-height: 1.06; letter-spacing: -.02em } .cover h1 b { font-weight: 600 } .cover p { font-size: 13pt; color: #ccc; margin: 6mm 0 0; max-width: 175mm }
.meta { display: grid; grid-template-columns: repeat(4, 1fr); border-top: .3mm solid #777; padding-top: 5mm } .meta b { display: block; font: 600 12pt Montserrat } .meta span { color: #bbb; font-size: 9pt }`;
if (fail.length) { console.log(fail.join('\n')); process.exit(1); }
const chapters = CH.map(([title, intro, body], i) => `<section class="chapter" id="c${i}"><header><div class="no">${i + 1}</div><div><h2>${t(title)}</h2>${intro ? `<p class="intro">${t(intro)}</p>` : ''}</div></header>${body}</section>`);
const wrap = (body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Djaber · Code guide</title><style>${css}</style></head><body>${body}</body></html>`;
const ABOUT = [`This guide says where each part of Djaber is in the code, what each file contains and which file to edit for a given change.`, `To make a change, start with chapter 2. To understand a file you have open, look for its folder in chapters 5 to 9. In the PDF viewer, Ctrl F finds a file, a function or a word at once.`, `In the lists of files, the second column gives the number of lines, and the last one the main functions or routes, to search for once the file is open.`, `It covers ${num(describe.length)} files and ${num(lines)} lines, read from the code on ${DATE}. File names do not change often. Line numbers move with each change.`];
const front = (p) => `<section class="front"><div><h2>How to use this guide</h2>${ABOUT.map((x) => `<p>${t(x)}</p>`).join('')}</div><div class="toc"><h2>Contents</h2>${CH.map(([title], i) => `<a href="#c${i}"><span>${i + 1}</span><span>${t(title)}</span><b>${p[i] ?? ''}</b></a>`).join('')}</div></section>`;
const browser = await chromium.launch();
const print = async (html, cover = false) => {
  const page = await browser.newPage({ viewport: { width: 1009, height: 680 } });
  await page.setContent(html); await page.evaluate(() => document.fonts.ready);
  const bad = cover ? [] : await page.evaluate(() => [...document.querySelectorAll('td, th, li, .rt div, .index div, .gh')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.slice(0, 70)));
  if (bad.length) console.log('TOO WIDE', bad.length, bad.slice(0, 12));
  const pdf = await page.pdf(cover ? { width: '297mm', height: '210mm', printBackground: true, pageRanges: '1' } : { width: '297mm', height: '210mm', printBackground: true, displayHeaderFooter: true, headerTemplate: '<span></span>', margin: { top: '14mm', bottom: '17mm', left: '15mm', right: '15mm' },
    footerTemplate: `<div style="font:7.6pt 'Segoe UI';color:#666;width:100%;margin:0 15mm;padding-top:1.8mm;border-top:.3mm solid #ccc;display:flex;justify-content:space-between"><span style="font:600 7.6pt Montserrat;letter-spacing:.1em;color:#111">SYMLOOP</span><span>Djaber · Code guide · ${DATE}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>` });
  await page.close();
  return PDFDocument.load(pdf);
};
const lengths = await Promise.all(chapters.map(async (c) => (await print(wrap(c))).getPageCount()));
const starts = lengths.map((_, i) => 3 + lengths.slice(0, i).reduce((a, n) => a + n, 0));
const body = await print(wrap('<div style="break-after:page">&nbsp;</div>' + front(starts) + chapters.join('\n')));
if (body.getPageCount() !== 2 + lengths.reduce((a, n) => a + n, 0)) console.log('PAGE NUMBERS WRONG', body.getPageCount(), lengths);
const cover = await print(wrap(`<section class="cover"><img src="${logo}" alt="Symloop"><div><h1>Djaber<br><b>Code guide</b></h1><p>Where each file is, what it contains, and which one to edit.</p></div><div class="meta"><div><b>Djaber v2</b><span>project</span></div><div><b>Symloop</b><span>prepared by</span></div><div><b>${DATE}</b><span>version described</span></div><div><b>${num(describe.length)} files</b><span>${body.getPageCount()} pages</span></div></div></section>`), true);
const [cp] = await body.copyPages(cover, [0]);
body.removePage(0); body.insertPage(0, cp);
body.setTitle('Djaber · Code guide'); body.setAuthor('Symloop');
writeFileSync(resolve(here, 'DJABER-CODE-GUIDE.pdf'), await body.save());
await browser.close();
console.log('chapters', lengths.join(' '), '→', body.getPageCount(), 'pages ·', describe.length, 'files ·', pages.length, 'pages of the site ·', total, 'routes ·', models.length, 'tables');
