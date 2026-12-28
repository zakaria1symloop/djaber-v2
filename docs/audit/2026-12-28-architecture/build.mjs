// Djaber architecture document (A4 landscape, Symloop style): builds the HTML, checks the layout, prints the PDF.
// Run from apps/web:  node ../../docs/audit/2026-12-28-architecture/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { esc } from './draw.mjs';
import { PAGES } from './pages.mjs';
const here = dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(resolve(process.cwd(), 'package.json'))('@playwright/test');
const logo = `data:image/png;base64,${readFileSync(resolve(here, 'symloop-logo.png')).toString('base64')}`;
const DATE = '28 December 2026';
const parts = [...new Set(PAGES.map((p) => p.part))];
const toc = parts.map((part) => `<div><h3>${esc(part)}</h3><ol>${PAGES.map((p, i) => (p.part === part ? `<li><a href="#p${i + 3}"><span>${esc(p.title)}</span><b>${i + 3}</b></a></li>` : '')).join('')}</ol></div>`).join('');
const foot = (n) => `<footer><span>SYMLOOP</span><span>Djaber · Architecture · ${DATE}</span><span>${n} / ${PAGES.length + 2}</span></footer>`;
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Djaber · Architecture</title><style>
@page { size: 297mm 210mm; margin: 0 }
* { box-sizing: border-box } html { -webkit-print-color-adjust: exact; print-color-adjust: exact }
body { margin: 0; font: 9.6pt/1.45 "Segoe UI", Arial, sans-serif; color: #111 }
h1, h2, h3 { font-family: Montserrat, "Segoe UI", sans-serif; margin: 0 }
.page { width: 297mm; height: 210mm; padding: 13mm 15mm 16mm; position: relative; overflow: hidden; break-after: page; display: flex; flex-direction: column }
.page:last-child { break-after: auto }
.page > header { margin-bottom: 5mm }
.page h2 { font-size: 20pt; font-weight: 600; letter-spacing: -.01em; line-height: 1.15 }
.lead { margin: 1.6mm 0 0; font-size: 10.6pt; color: #444; max-width: 255mm }
.main { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 9mm }
svg { display: block; width: 100%; height: auto }
svg text { font-family: "Segoe UI", Arial, sans-serif }
svg .bt { font: 600 13.5px Montserrat, "Segoe UI" } svg .bl, svg .tx { font-size: 12.2px } svg .tx { fill: #222 }
svg .ll { font-size: 11.8px; fill: #333; paint-order: stroke; stroke: #fff; stroke-width: 4px } svg .bd { font: 600 10.5px Montserrat; letter-spacing: .06em; fill: #666 }
  .foot-note { margin: 0; font-size: 10pt; color: #444 }
footer { position: absolute; left: 15mm; right: 15mm; bottom: 7mm; display: flex; justify-content: space-between; font-size: 7.6pt; color: #666; border-top: .3mm solid #ccc; padding-top: 1.8mm }
footer span:first-child { font-family: Montserrat; font-weight: 600; letter-spacing: .1em; color: #111 }
.notes { display: grid; gap: 8mm } .n2 { grid-template-columns: 1fr 1fr } .n3 { grid-template-columns: 1fr 1fr 1fr }
.notes h3 { font-size: 10pt; font-weight: 600; margin-bottom: 1mm } .notes p { margin: 0; font-size: 9.8pt; color: #333 }
code { font-family: Consolas, monospace; font-size: .94em }
table { width: 100%; border-collapse: collapse; font-size: 10.2pt } th { text-align: left; font: 600 8.8pt Montserrat; border-bottom: .5mm solid #111; padding: 1.6mm 3mm 1.6mm 0 }
td { border-bottom: .25mm solid #ccc; padding: 2.1mm 3mm 2.1mm 0; vertical-align: top } td:first-child { font-weight: 600; width: 21% }
.dense td { padding-block: 1.5mm; font-size: 9.4pt } .two td:first-child { width: 14% }
.figs { display: grid; grid-template-columns: repeat(4, 1fr); border-top: .5mm solid #111 }
.figs div { padding: 6mm 4mm 6mm 0; border-bottom: .25mm solid #ccc } .figs b { display: block; font: 300 34pt/1 Montserrat; letter-spacing: -.02em } .figs span { font-size: 10.4pt; color: #444 }
.mods { display: grid; grid-template-columns: repeat(5, 1fr); gap: 4mm } .mod { border: .3mm solid #111; padding: 3mm 3.4mm } .mod h3 { font-size: 9.4pt; font-weight: 600; line-height: 1.2 } .mod p { margin: 1mm 0 2mm; font-size: 8.4pt; line-height: 1.3; color: #444 }
.mod ul { list-style: none; margin: 0; padding: 0 } .mod li { display: flex; justify-content: space-between; border-top: .2mm solid #ccc; padding: .7mm 0; font-size: 8.8pt } .mod li span { color: #444; font-variant-numeric: tabular-nums }
.core { background: #000; color: #fff; padding: 4mm 5mm } .core h3 { font-size: 10pt; font-weight: 600 } .core p { margin: 1mm 0 0; font-size: 9.2pt; color: #ddd }
.steps { display: grid; grid-template-columns: repeat(5, 1fr); gap: 4mm } .seven { grid-template-columns: repeat(7, 1fr); gap: 2.5mm }
.step { border: .3mm solid #111; padding: 3mm; min-height: 46mm; display: flex; flex-direction: column } .seven .step { min-height: 30mm }
.sn { font: 300 17pt/1 Montserrat } .step h3 { font-size: 10pt; font-weight: 600; margin: 2mm 0 1mm } .step p { margin: 0; font-size: 8.8pt; line-height: 1.35; color: #333 } .seven .sn { font-size: 13pt } .seven .step p { font-size: 8.2pt }
.ref { margin-top: auto; padding-top: 1.6mm; border-top: .2mm solid #ccc; font-size: 8.4pt; font-weight: 600 }
.cover { background: #000; color: #fff; padding: 16mm 18mm; justify-content: space-between } .cover img { width: 66mm; margin-left: -1mm }
.cover h1 { font-weight: 300; font-size: 44pt; line-height: 1.06; letter-spacing: -.02em } .cover h1 b { font-weight: 600 } .cover p { font-size: 13pt; color: #ccc; margin: 6mm 0 0; max-width: 170mm }
.meta { display: grid; grid-template-columns: repeat(4, 1fr); border-top: .3mm solid #777; padding-top: 5mm } .meta b { display: block; font: 600 12pt Montserrat } .meta span { color: #bbb; font-size: 9pt }
.toc { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 9mm 12mm } .toc h3 { font-size: 10.6pt; font-weight: 600; border-bottom: .5mm solid #111; padding-bottom: 1.4mm } .toc ol { list-style: none; margin: 0; padding: 0 } .toc a { display: flex; justify-content: space-between; gap: 4mm; color: inherit; text-decoration: none; padding: 1.7mm 0; border-bottom: .2mm solid #ccc } .toc b { font-weight: 600 }
</style></head><body>
<section class="page cover"><img src="${logo}" alt="Symloop"><div><h1>Djaber<br><b>Architecture</b></h1><p>How the platform is built: programs, data, artificial intelligence, background work, connections, security and operation.</p></div>
<div class="meta"><div><b>Djaber v2</b><span>project</span></div><div><b>Symloop</b><span>prepared by</span></div><div><b>${DATE}</b><span>state described</span></div><div><b>${PAGES.length + 2} pages</b><span>one subject per page</span></div></div></section>
<section class="page"><header><h2>Contents</h2><p class="lead">Every figure was measured on the code of the version online on ${DATE}.</p></header><div class="toc">${toc}</div>${foot(2)}</section>
${PAGES.map((p, i) => `<section class="page" id="p${i + 3}"><header><h2>${esc(p.title)}</h2><p class="lead">${esc(p.lead)}</p></header><div class="main">${p.body}${p.foot ? `<p class="foot-note">${esc(p.foot)}</p>` : ''}</div>${foot(i + 3)}</section>`).join('\n')}
</body></html>`;
writeFileSync(resolve(here, 'DJABER-ARCHITECTURE.html'), html);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1123, height: 794 } });
await page.goto(pathToFileURL(resolve(here, 'DJABER-ARCHITECTURE.html')).href);
await page.evaluate(() => document.fonts.ready);
const problems = await page.evaluate(() => {
  const out = [];
  document.querySelectorAll('.page').forEach((p, i) => {
    const main = p.querySelector('.main') ?? p.querySelector('.toc'); const f = p.querySelector('footer');
    if (main && f) { const last = Math.max(...[...main.children].map((c) => c.getBoundingClientRect().bottom)); if (last > f.getBoundingClientRect().top - 4) out.push(`page ${i + 1}: content passes the footer by ${Math.round(last - f.getBoundingClientRect().top + 4)} px`); }
    p.querySelectorAll('svg text[data-w]').forEach((t) => { const w = t.getBBox().width; if (w > Number(t.dataset.w)) out.push(`page ${i + 1}: « ${t.textContent} » ${Math.round(w)} > ${t.dataset.w}`); });
    const boxes = [...p.querySelectorAll('svg rect.b')].map((r) => r.getBBox());
    p.querySelectorAll('svg text.ll, svg text.tx').forEach((t) => { const a = t.getBBox(); if (boxes.some((b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y + 2 < b.y + b.height && a.y + a.height - 2 > b.y)) out.push(`page ${i + 1}: label « ${t.textContent} » over a box`); });
    p.querySelectorAll('.mod, .step, td, .notes div').forEach((e) => { if (e.scrollWidth > e.clientWidth + 1) out.push(`page ${i + 1}: « ${e.textContent.slice(0, 40)} » too wide`); });
  });
  return out;
});
console.log(problems.length ? problems.join('\n') : 'layout: no problem');
await page.pdf({ path: resolve(here, 'DJABER-ARCHITECTURE.pdf'), preferCSSPageSize: true, printBackground: true });
await browser.close();
console.log(PAGES.length + 2, 'pages');
