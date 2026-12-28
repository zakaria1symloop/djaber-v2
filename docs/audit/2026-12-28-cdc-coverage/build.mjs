// The CDC line by line against the code online on 28/12/2026. Run from apps/web:
//   node ../../docs/audit/2026-12-28-cdc-coverage/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BEYOND, DECIDE, LIVE, PRIORITY, SECTIONS } from './rows.mjs';
const here = dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(resolve(process.cwd(), 'package.json'))('@playwright/test');
const { PDFDocument } = createRequire(resolve(process.cwd(), '../api/package.json'))('pdf-lib');
const logo = `data:image/png;base64,${readFileSync(resolve(here, '../2026-12-28-architecture/symloop-logo.png')).toString('base64')}`;
const DATE = '28 December 2026';
const t = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const table = (cls, head, rows) => `<table class="${cls}"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const NAME = { B: 'Built', D: 'Other way', P: 'Partly', N: 'Not built', M: 'Not measured' };
const MEANS = { B: 'Works as the CDC asks.', D: 'The need is covered, with another method or tool.', P: 'A part is missing, or it does not work for real yet.', N: 'Does not exist today.', M: 'A figure of the CDC that nobody has measured.' };
const K = Object.keys(NAME);
const st = (k) => `<span class="st ${k}">${NAME[k]}</span>`;
const every = SECTIONS.flatMap(([no, title, rows]) => rows.map((r) => ({ no, title, ask: r[0], k: r[1], now: r[2] })));
const n = (l, k) => l.filter((r) => (r.k ?? r[1]) === k).length;
const total = every.length;
const section = ([no, title, rows]) => `<section class="group"><h3>${t(title)} <i>CDC §${no}</i></h3>${table('rows', ['What the CDC asks', 'State', 'What exists today'], rows.map((r) => [t(r[0]), st(r[1]), t(r[2])]))}</section>`;
const pick = (...nos) => nos.map((x) => { const s = SECTIONS.find((y) => y[0] === x); if (!s) throw new Error(x); return section(s); }).join('');
const result = `<div class="bar">${K.map((k) => `<div class="${k}" style="flex:${n(every, k)}"></div>`).join('')}</div><div class="legend">${K.map((k) => `<div><b>${n(every, k)}</b>${st(k)}<p>${MEANS[k]}</p></div>`).join('')}</div>
<div class="two">${[SECTIONS.slice(0, 12), SECTIONS.slice(12)].map((l) => table('sum', ['CDC', 'Subject', ...K.map((k) => NAME[k])], l.map(([no, title, rows]) => [`§${no}`, t(title), ...K.map((k) => n(rows, k) || '')]))).join('')}</div>`;
const CH = [
  ['The result', `${total} requirements of the CDC compared with the code online today. ${n(every, 'B') + n(every, 'D')} are covered (${Math.round(((n(every, 'B') + n(every, 'D')) / total) * 100)} %). The lines do not all have the same weight.`, result],
  ['What to do first', 'Our proposed order.', table('prio', ['', 'Action', 'Asked by', 'Why'], PRIORITY.map((r) => r.map(t))) + `<section class="keep"><h3>Built, but not working for real on the live site</h3>${table('live', ['Connection', 'Seen on the live site today', 'What is needed'], LIVE.map((r) => r.map(t)))}</section>`],
  ['What is not built', 'Every requirement with no answer in the code or on the server.', table('nb', ['CDC', 'Requirement', 'Remark'], every.filter((r) => r.k === 'N').map((r) => [`§${r.no}`, `<b>${t(r.ask)}</b>`, t(r.now)])) + `<section class="keep"><h3>To decide with the client: build it, or remove it from the scope</h3>${table('dec', ['Subject', 'CDC'], DECIDE.map((r) => r.map(t)))}</section>`],
  ['The AI and the conversations', '', pick('5', '6.1', '6.2', '6.7', '7.4')],
  ['Orders, delivery and payments', '', pick('6.3', '6.4', '6.5', '6.6')],
  ['The shop’s screens', '', pick('7.1', '7.2', '7.3', '7.5', '12')],
  ['API and connections', '', pick('8.1', '8.2', '8.4', '8.5')],
  ['Technique, security, tests and delivery', '', pick('9', '10', '11', '2 · 13', '14', '15 · 17')],
  ['Outside the CDC', '', `<div class="three">${BEYOND.map(([h, l]) => `<div><h3>${t(h)}</h3><ul>${l.map((x) => `<li>${t(x)}</li>`).join('')}</ul></div>`).join('')}</div>`],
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
.meta { display: grid; grid-template-columns: repeat(4, 1fr); border-top: .3mm solid #777; padding-top: 5mm } .meta b { display: block; font: 600 12pt Montserrat } .meta span { color: #bbb; font-size: 9pt }
.rows th:nth-child(1) { width: 38% } .rows th:nth-child(2) { width: 13% } .rows td:first-child { font-weight: 600 } .rows tr { break-inside: avoid } .rows td, .nb td, .dec td { padding-top: 1.05mm; padding-bottom: 1.05mm } .group { margin-bottom: 7mm }
.st { display: inline-block; font: 600 7.6pt/1 Montserrat; padding: 1.1mm 2.2mm; border: .3mm solid #111; white-space: nowrap } .B { background: #111; color: #fff } .D { background: #fff } .P { background: #d9d9d9; border-color: #d9d9d9 } .N { border-width: .7mm; color: #111 } .M { border-style: dashed; border-color: #777; color: #555 }
.bar { display: flex; height: 13mm; margin: 2mm 0 4mm } .bar div { border: .3mm solid #111; border-left: 0 } .bar div:first-child { border-left: .3mm solid #111 } .bar .N { border-width: .7mm } .legend { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6mm } .legend b { display: block; font: 300 27pt/1 Montserrat; margin-bottom: 2mm } .legend p { margin: 2mm 0 0; font-size: 9pt; color: #444 }
.two { display: grid; grid-template-columns: 1fr 1fr; gap: 12mm; margin-top: 8mm; align-items: start } .sum { font-size: 8.4pt } .sum td, .sum th { padding: 1.3mm 1mm 1.3mm 0 } .sum th { font-size: 7.2pt } .sum th:first-child { width: 12% } .sum th:nth-child(2) { width: 36% } .sum td:nth-child(n+3), .sum th:nth-child(n+3) { text-align: center }
.prio th:nth-child(1) { width: 5% } .prio th:nth-child(2) { width: 35% } .prio th:nth-child(3) { width: 20% } .live th:nth-child(1) { width: 24% } .live th:nth-child(2) { width: 34% } .dec th:nth-child(2), .dec td:nth-child(2) { width: 16% } .nb th:nth-child(1) { width: 10% } .nb th:nth-child(2) { width: 42% }
.three { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12mm } .three h3 { font-size: 12.5pt; font-weight: 600; border-top: .5mm solid #111; padding-top: 3mm } .three ul { padding: 0; list-style: none; margin: 3mm 0 0 } .three li { border-bottom: .2mm solid #ccc; padding: 1.8mm 0 }`;
const chapters = CH.map(([title, intro, body], i) => `<section class="chapter" id="c${i}"><header><div class="no">${i + 1}</div><div><h2>${t(title)}</h2>${intro ? `<p class="intro">${t(intro)}</p>` : ''}</div></header>${body}</section>`);
if (CH.slice(3, 8).reduce((a, c) => a + c[2].split('class="st ').length - 1, 0) !== total) throw new Error('a section is missing');
const wrap = (body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Djaber · CDC check</title><style>${css}</style></head><body>${body}</body></html>`;
const ABOUT = ['This document compares the specification (CDC, version 2.0 of 9 December 2025) with the application that is online today.', 'Each requirement was looked up in the code. For the connections with other companies, we also counted what has really happened on the live site, because a function can be written and still never have worked.', 'Chapters 1 to 3 give the result, the actions and what is missing. Chapters 4 to 8 give the detail in the subjects of the CDC.', 'The visual screens were not tested again one by one for this document.'];
const front = (p) => `<section class="front"><div><h2>How this was checked</h2>${ABOUT.map((x) => `<p>${t(x)}</p>`).join('')}</div><div class="toc"><h2>Contents</h2>${CH.map(([title], i) => `<a href="#c${i}"><span>${i + 1}</span><span>${t(title)}</span><b>${p[i]}</b></a>`).join('')}</div></section>`;
const browser = await chromium.launch();
const print = async (html, cover = false) => {
  const page = await browser.newPage({ viewport: { width: 1009, height: 680 } });
  await page.setContent(html); await page.evaluate(() => document.fonts.ready);
  const bad = cover ? [] : await page.evaluate(() => [...document.querySelectorAll('td, th, li, .rt div, .index div, .gh')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.slice(0, 70)));
  if (bad.length) console.log('TOO WIDE', bad.length, bad.slice(0, 12));
  const pdf = await page.pdf(cover ? { width: '297mm', height: '210mm', printBackground: true, pageRanges: '1' } : { width: '297mm', height: '210mm', printBackground: true, displayHeaderFooter: true, headerTemplate: '<span></span>', margin: { top: '14mm', bottom: '17mm', left: '15mm', right: '15mm' },
    footerTemplate: `<div style="font:7.6pt 'Segoe UI';color:#666;width:100%;margin:0 15mm;padding-top:1.8mm;border-top:.3mm solid #ccc;display:flex;justify-content:space-between"><span style="font:600 7.6pt Montserrat;letter-spacing:.1em;color:#111">SYMLOOP</span><span>Djaber · CDC check · ${DATE}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>` });
  await page.close();
  return PDFDocument.load(pdf);
};
const lengths = await Promise.all(chapters.map(async (c) => (await print(wrap(c))).getPageCount()));
const starts = lengths.map((_, i) => 3 + lengths.slice(0, i).reduce((a, x) => a + x, 0));
const body = await print(wrap('<div style="break-after:page">&nbsp;</div>' + front(starts) + chapters.join('\n')));
if (body.getPageCount() !== 2 + lengths.reduce((a, x) => a + x, 0)) console.log('PAGE NUMBERS WRONG', body.getPageCount(), lengths);
const cover = await print(wrap(`<section class="cover"><img src="${logo}" alt="Symloop"><div><h1>Djaber<br><b>CDC check</b></h1><p>What was built, what was not, and what still has to work for real.</p></div><div class="meta"><div><b>Djaber v2</b><span>project</span></div><div><b>${total} requirements</b><span>checked</span></div><div><b>CDC version 2.0</b><span>9 December 2025</span></div><div><b>${DATE}</b><span>state of the online version</span></div></div></section>`), true);
const [cp] = await body.copyPages(cover, [0]);
body.removePage(0); body.insertPage(0, cp);
body.setTitle('Djaber · CDC check'); body.setAuthor('Symloop');
writeFileSync(resolve(here, 'DJABER-CDC-COVERAGE.pdf'), await body.save());
await browser.close();
console.log('chapters', lengths.join(' '), '→', body.getPageCount(), 'pages ·', total, K.map((k) => `${NAME[k]} ${n(every, k)}`).join(' · '));
