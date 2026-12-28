// Djaber technical document (A4 landscape, Symloop style): HTML, layout checks, PDF with page numbers in the contents.
// Run from apps/web:  node ../../docs/audit/2026-12-28-technical/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { esc } from '../2026-12-28-architecture/draw.mjs';
import { FIG } from '../2026-12-28-architecture/pages.mjs';
import doc from './content.mjs';
const here = dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(resolve(process.cwd(), 'package.json'))('@playwright/test');
const { PDFDocument } = createRequire(resolve(process.cwd(), '../api/package.json'))('pdf-lib');
const logo = `data:image/png;base64,${readFileSync(resolve(here, '../2026-12-28-architecture/symloop-logo.png')).toString('base64')}`;
const DATE = '28 December 2026';
const f = (s) => esc(s).replace(/«\s*([^»]+?)\s*»/g, '“$1”').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
const block = (b) => {
  if (b.type === 'p') return `<p>${f(b.text)}</p>`;
  if (b.type === 'h') return `<h3>${f(b.text)}</h3>`;
  if (b.type === 'list' && /^1\. /.test(b.items[0])) return `<ol>${b.items.filter((i) => /^\d\. /.test(i)).map((i) => `<li>${f(i.replace(/^\d\. /, ''))}</li>`).join('')}</ol>${b.items.filter((i) => !/^\d\. /.test(i)).map((i) => `<p>${f(i)}</p>`).join('')}`;
  if (b.type === 'list') return `<ul class="${b.items.length > 4 ? 'cols' : ''}">${b.items.map((i) => `<li>${f(i)}</li>`).join('')}</ul>`;
  if (b.type === 'note') return `<p class="note">${f(b.text)}</p>`;
  if (b.type === 'table') return `<table class="c${b.head.length}"><thead><tr>${b.head.map((h) => `<th>${f(h)}</th>`).join('')}</tr></thead><tbody>${b.rows.map((r) => `<tr>${r.map((c) => `<td>${f(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  if (b.type === 'figure') { if (!FIG[b.id]) throw new Error(`no drawing ${b.id}`); return `<figure class="f-${b.id}">${FIG[b.id]}<figcaption>${f(b.caption)}</figcaption></figure>`; }
  if (b.type === 'html') return FIG[b.id];
  throw new Error(`block ${b.type}`);
};
const css = `@page { size: 297mm 210mm }
* { box-sizing: border-box } html { -webkit-print-color-adjust: exact; print-color-adjust: exact } body { margin: 0; font: 10pt/1.5 "Segoe UI", Arial, sans-serif; color: #111 }
h1, h2, h3 { font-family: Montserrat, "Segoe UI", sans-serif; margin: 0 } a { color: inherit; text-decoration: none }
.chapter { break-before: page } .chapter > header { display: flex; gap: 9mm; align-items: baseline; border-bottom: .5mm solid #111; padding-bottom: 3.5mm; margin-bottom: 5mm } .no { font: 300 26pt/1 Montserrat }
.chapter h2 { font-size: 20pt; font-weight: 600; line-height: 1.15; letter-spacing: -.01em } .intro { margin: 2mm 0 0; color: #444; font-size: 10.6pt; max-width: 225mm }
.chapter > p { max-width: 245mm; margin: 0 0 4mm; orphans: 3; widows: 3 } ol { columns: 2; column-gap: 10mm; margin: 0 0 4mm; padding-left: 6mm } .chapter > p + table, .chapter > p + ul { margin-top: 0 } .chapter > p:has(+ table), .chapter > p:has(+ ul) { break-after: avoid }
.chapter > h3 { font-size: 12.5pt; font-weight: 600; margin: 7mm 0 3mm; break-after: avoid }
ul { margin: 0 0 5mm; padding-left: 4.5mm; max-width: 215mm } ul.cols { columns: 2; column-gap: 10mm; max-width: none } li { margin: 0 0 1.8mm; break-inside: avoid; padding-left: 1mm }
.note { border: .3mm solid #111; padding: 3.5mm 4.5mm; break-inside: avoid; margin: 0 0 6mm } code { font-family: Consolas, monospace; font-size: .94em; overflow-wrap: anywhere }
table { width: 100%; border-collapse: collapse; margin: 0 0 5.5mm; font-size: 9.3pt; line-height: 1.38 } th { text-align: left; font: 600 8.8pt Montserrat; border-bottom: .5mm solid #111; padding: 1.6mm 4mm 1.6mm 0; vertical-align: bottom } td { border-bottom: .25mm solid #ccc; padding: 1.45mm 4mm 1.45mm 0; vertical-align: top; overflow-wrap: break-word } td:first-child { font-weight: 600; width: 19% } tr { break-inside: avoid } thead { display: table-header-group }
figure { margin: 0 0 5mm; break-inside: avoid } figcaption { margin-top: 2.5mm; font-size: 9.2pt; color: #444 }
svg { display: block; width: 84%; height: auto } svg text { font-family: "Segoe UI", Arial, sans-serif } svg .bt { font: 600 13.5px Montserrat } svg .bl, svg .tx { font-size: 12.2px } svg .tx { fill: #222 } svg .ll { font-size: 11.8px; fill: #333; paint-order: stroke; stroke: #fff; stroke-width: 4px } svg .bd { font: 600 10.5px Montserrat; letter-spacing: .06em; fill: #666 }
.f-billing svg { width: 76% } .chapter > p:has(+ .mods) { break-after: avoid }
.mods { display: grid; grid-template-columns: repeat(5, 1fr); gap: 4mm; break-inside: avoid } .mod { border: .3mm solid #111; padding: 3mm 3.4mm } .mod h3 { font-size: 9.4pt; font-weight: 600; line-height: 1.2 } .mod p { margin: 1mm 0 2mm; font-size: 8.4pt; line-height: 1.3; color: #444 } .mod ul { list-style: none; margin: 0; padding: 0 } .mod li { display: flex; justify-content: space-between; border-top: .2mm solid #ccc; padding: .7mm 0; margin: 0; font-size: 8.8pt } .mod li span { color: #444 }
.core { background: #000; color: #fff; padding: 4mm 5mm; margin-top: 5mm; break-inside: avoid } .core h3 { font-size: 10pt; font-weight: 600 } .core p { margin: 1mm 0 0; font-size: 9.2pt; color: #ddd }
.front h2 { font-size: 20pt; font-weight: 600; margin-bottom: 4mm } .front { display: grid; grid-template-columns: 1fr 1fr; gap: 16mm } .front p { margin: 0 0 4mm } .toc a { display: flex; gap: 5mm; border-bottom: .2mm solid #ccc; padding: 1.9mm 0 } .toc span:first-child { width: 7mm; color: #666 } .toc b { margin-left: auto; font-weight: 600 }
.cover { height: 210mm; background: #000; color: #fff; padding: 16mm 18mm; display: flex; flex-direction: column; justify-content: space-between } .cover img { width: 66mm; margin-left: -1mm } .cover h1 { font-weight: 300; font-size: 44pt; line-height: 1.06; letter-spacing: -.02em } .cover h1 b { font-weight: 600 } .cover p { font-size: 13pt; color: #ccc; margin: 6mm 0 0; max-width: 175mm }
.meta { display: grid; grid-template-columns: repeat(4, 1fr); border-top: .3mm solid #777; padding-top: 5mm } .meta b { display: block; font: 600 12pt Montserrat } .meta span { color: #bbb; font-size: 9pt }`;
const chapters = doc.chapters.map((c, i) => `<section class="chapter" id="c${i}"><header><div class="no">${i + 1}</div><div><h2>${f(c.title)}</h2>${c.intro ? `<p class="intro">${f(c.intro)}</p>` : ''}</div></header>${c.blocks.map(block).join('\n')}</section>`);
const wrap = (body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Djaber · Technical document</title><style>${css}</style></head><body>${body}</body></html>`;
const front = (pages) => `<section class="front"><div><h2>About this document</h2>${doc.intro.map((p) => `<p>${f(p)}</p>`).join('')}</div><div class="toc"><h2>Contents</h2>${doc.chapters.map((c, i) => `<a href="#c${i}"><span>${i + 1}</span><span>${f(c.title)}</span><b>${pages[i] ?? ''}</b></a>`).join('')}</div></section>`;
const browser = await chromium.launch();
const print = async (html, cover = false) => {
  const page = await browser.newPage({ viewport: { width: 1009, height: 680 } });
  await page.setContent(html); await page.evaluate(() => document.fonts.ready);
  const bad = cover ? [] : await page.evaluate(() => [...document.querySelectorAll('svg text[data-w]')].filter((t) => t.getBBox().width > Number(t.dataset.w)).map((t) => t.textContent).concat([...document.querySelectorAll('td, th, li')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => `wide: ${e.textContent.slice(0, 50)}`)));
  if (bad.length) console.log('LAYOUT', bad);
  const pdf = await page.pdf(cover ? { width: '297mm', height: '210mm', printBackground: true, pageRanges: '1' } : { width: '297mm', height: '210mm', printBackground: true, displayHeaderFooter: true, headerTemplate: '<span></span>', margin: { top: '14mm', bottom: '17mm', left: '15mm', right: '15mm' },
    footerTemplate: `<div style="font:7.6pt 'Segoe UI';color:#666;width:100%;margin:0 15mm;padding-top:1.8mm;border-top:.3mm solid #ccc;display:flex;justify-content:space-between"><span style="font:600 7.6pt Montserrat;letter-spacing:.1em;color:#111">SYMLOOP</span><span>Djaber · Technical document · ${DATE}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>` });
  await page.close();
  return PDFDocument.load(pdf);
};
// the length of each chapter first, for the page numbers of the contents
const lengths = await Promise.all(chapters.map(async (c) => (await print(wrap(c))).getPageCount()));
const starts = lengths.map((_, i) => 3 + lengths.slice(0, i).reduce((a, n) => a + n, 0));
// page 1 is the cover: printed empty here, then replaced, so the numbers are those of the PDF viewer
const body = await print(wrap('<div style="break-after:page">&nbsp;</div>' + front(starts) + chapters.join('\n')));
if (body.getPageCount() !== 2 + lengths.reduce((a, n) => a + n, 0)) console.log('PAGE NUMBERS WRONG', body.getPageCount(), lengths);
writeFileSync(resolve(here, 'DJABER-TECHNICAL.html'), wrap(front(starts) + chapters.join('\n')));
const cover = await print(wrap(`<section class="cover"><img src="${logo}" alt="Symloop"><div><h1>Djaber<br><b>Technical document</b></h1><p>Technologies, data, artificial intelligence, background jobs, payments, integrations, security, API, web application, tests and operation.</p></div><div class="meta"><div><b>Djaber v2</b><span>project</span></div><div><b>Symloop</b><span>prepared by</span></div><div><b>${DATE}</b><span>version described</span></div><div><b>${doc.chapters.length} chapters</b><span>${body.getPageCount()} pages</span></div></div></section>`), true);
const [cp] = await body.copyPages(cover, [0]);
body.removePage(0); body.insertPage(0, cp); // keeps the links of the contents
body.setTitle('Djaber · Technical document'); body.setAuthor('Symloop');
writeFileSync(resolve(here, 'DJABER-TECHNICAL.pdf'), await body.save());
await browser.close();
console.log(doc.chapters.length, 'chapters', lengths.join(' '), '→', body.getPageCount(), 'pages');
