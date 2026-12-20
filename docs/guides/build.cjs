// Builds the printable HTML of a Djaber guide from its Markdown chapters (docs/guides/<guide>/NN-*.md), sorted by file name.
// Usage: node docs/guides/build.cjs <utilisateur|admin|formation> <out.html> [version date dd/mm/yyyy]
// Then print with Edge or Chrome: msedge --headless=new --no-pdf-header-footer --generate-pdf-document-outline --print-to-pdf=<out.pdf> file:///<out.html>
// Markdown subset: # chapter, ## / ### headings, paragraphs, - / 1. lists (two-space indent = nested), > « À savoir » box,
// | pipe | tables |, **bold**. Everything else is escaped text.
const fs = require('fs');
const path = require('path');

const [, , guide, out, version = new Date().toLocaleDateString('fr-FR')] = process.argv;
const GUIDES = {
  utilisateur: { title: 'Guide utilisateur', audience: 'Pour les marchands et leur équipe', footer: 'Djaber — Guide utilisateur' },
  admin: { title: 'Guide administrateur', audience: "Pour l'équipe qui exploite la plateforme Djaber", footer: 'Djaber — Guide administrateur' },
  formation: { title: 'Programme de formation', audience: '6 heures en 3 séances de 2 heures', footer: 'Djaber — Programme de formation' },
};
const meta = GUIDES[guide];
if (!meta || !out) throw new Error('usage: node docs/guides/build.cjs <utilisateur|admin|formation> <out.html> [dd/mm/yyyy]');
const dir = process.env.GUIDE_SRC || path.join(__dirname, guide);
const files = fs.readdirSync(dir).filter((f) => /^\d+-.*\.md$/.test(f)).sort();

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// French typography: no line break inside « … », before : ; ? !, inside 12 500 nor between a number and its unit (15 min, 500 DA)
const nbsp = (s) => s.replace(/(\d) (?=\d{3}\b)/g, '$1 ').replace(/(\d) (min|h|DA|%|Mo)(?![\p{L}])/gu, '$1 $2').replace(/«\s+/g, '« ').replace(/\s+»/g, ' »').replace(/\s+([:;?!])(?=\s|$)/g, ' $1');
const inline = (s) => nbsp(esc(s)).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');
const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function render(md, chapterNo, chapterId) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const html = [];
  const toc = { title: '', sections: [] };
  let i = 0;
  const isList = (l) => /^\s*(?:[-*]|\d+[.)])\s+/.test(l);
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m;
    if ((m = /^#\s+(.*)$/.exec(line))) {
      toc.title = m[1].trim();
      html.push(`<header class="chap-head" id="${chapterId}">${files.length === 1 ? '' : `<span class="chap-no">Chapitre ${chapterNo}</span>`}<h1>${inline(toc.title)}</h1></header>`);
      i++;
    } else if ((m = /^##\s+(.*)$/.exec(line))) {
      const id = `${chapterId}-${slug(m[1])}-${i}`;
      toc.sections.push({ id, title: m[1].trim() });
      html.push(`<h2 id="${id}">${inline(m[1].trim())}</h2>`);
      i++;
    } else if ((m = /^###\s+(.*)$/.exec(line))) {
      html.push(`<h3>${inline(m[1].trim())}</h3>`);
      i++;
    } else if (/^>/.test(line)) {
      const box = [];
      while (i < lines.length && /^>/.test(lines[i])) box.push(lines[i++].replace(/^>\s?/, ''));
      html.push(`<aside class="box"><span class="box-label">À savoir</span>${paragraphs(box)}</aside>`);
    } else if (/^\|/.test(line)) {
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
      const cells = (r) => r.replace(/^\||\|\s*$/g, '').split('|').map((c) => c.trim());
      const body = rows.filter((r, k) => !(k === 1 && /^\|?\s*:?-{2,}/.test(r)));
      const [head, ...rest] = body;
      // an empty header row (`| | |`) = a table without header
      const thead = cells(head).some(Boolean) ? `<thead><tr>${cells(head).map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead>` : '';
      html.push(`<table>${thead}<tbody>${rest.map((r) => `<tr>${cells(r).map((c, n) => (n === 0 && !thead ? `<th>${inline(c)}</th>` : `<td>${inline(c)}</td>`)).join('')}</tr>`).join('')}</tbody></table>`);
    } else if (isList(line)) {
      const block = [];
      while (i < lines.length && (isList(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && block.length))) block.push(lines[i++]);
      html.push(list(block));
    } else {
      const para = [];
      while (i < lines.length && lines[i].trim() && !/^(#|>|\|)/.test(lines[i]) && !isList(lines[i])) para.push(lines[i++].trim());
      html.push(`<p>${inline(para.join(' '))}</p>`);
    }
  }
  return { html: html.join('\n'), toc };
}
function paragraphs(ls) {
  const out = [];
  let cur = [];
  const flush = () => { if (cur.length) out.push(`<p>${inline(cur.join(' '))}</p>`); cur = []; };
  for (const l of ls) {
    if (!l.trim()) flush();
    else if (/^\s*[-*]\s+/.test(l)) { flush(); out.push(`<ul><li>${inline(l.replace(/^\s*[-*]\s+/, ''))}</li></ul>`); }
    else cur.push(l.trim());
  }
  flush();
  return out.join('').replace(/<\/ul><ul>/g, '');
}
// nested lists by indentation (2+ spaces deeper = child of the previous item); a continuation line joins the previous item
function list(block) {
  const items = [];
  for (const l of block) {
    const m = /^(\s*)(?:([-*])|(\d+)[.)])\s+(.*)$/.exec(l);
    if (m) items.push({ depth: Math.floor(m[1].length / 2), ordered: !m[2], text: m[4] });
    else if (items.length) items[items.length - 1].text += ' ' + l.trim();
  }
  let pos = 0;
  const build = (depth) => {
    const ordered = items[pos].ordered;
    let s = ordered ? '<ol>' : '<ul>';
    while (pos < items.length && items[pos].depth >= depth) {
      if (items[pos].depth > depth) { s = s.replace(/<\/li>$/, '') + build(items[pos].depth) + '</li>'; continue; }
      s += `<li>${inline(items[pos].text)}</li>`;
      pos++;
    }
    return s + (ordered ? '</ol>' : '</ul>');
  };
  let html = '';
  while (pos < items.length) html += build(items[pos].depth);
  return html;
}

const single = files.length === 1;
const chapters = files.map((f, k) => render(fs.readFileSync(path.join(dir, f), 'utf8'), k + 1, `ch${k + 1}`));
// the user guide's parts follow the tens of the file numbers (0x, 1x, 2x, 3x)
const PARTS = guide === 'utilisateur' ? { 0: 'Démarrage et compte', 1: 'Agent IA et conversations', 2: 'Catalogue, stock et ventes', 3: 'Commandes, livraison et rapports' } : {};
const partOf = (f) => PARTS[Math.floor(Number(/^(\d+)/.exec(f)[1]) / 10)] ?? null;
// sections every chapter has: not repeated in the contents
const COMMON = /^(Où le trouver|Questions fréquentes)$/i;
let lastPart = null;
const tocHtml = chapters
  .map((c, k) => {
    const part = partOf(files[k]);
    const head = part && part !== lastPart ? `<li class="toc-part">${esc(part)}</li>` : '';
    lastPart = part ?? lastPart;
    const secs = c.toc.sections.filter((s) => !COMMON.test(s.title));
    return `${head}<li><a href="#ch${k + 1}"><span class="toc-no">${k + 1}</span>${inline(c.toc.title)}</a>${secs.length ? `<ul>${secs.map((s) => `<li><a href="#${s.id}">${inline(s.title)}</a></li>`).join('')}</ul>` : ''}</li>`;
  })
  .join('');

const css = `
@page { size: A4; margin: 22mm 18mm 20mm; @bottom-left { content: "${meta.footer}"; font: 8pt Segoe UI, Arial, sans-serif; color: #6b7280; } @bottom-right { content: "Page " counter(page) " / " counter(pages); font: 8pt Segoe UI, Arial, sans-serif; color: #6b7280; } }
@page cover { margin: 0; @bottom-left { content: none; } @bottom-right { content: none; } }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font: 10.5pt/1.55 "Segoe UI", Arial, sans-serif; color: #111827; background: #fff; }
.cover { page: cover; height: 297mm; background: #0a0a0a; color: #fff; padding: 38mm 24mm 24mm; display: flex; flex-direction: column; break-after: page; }
.cover .brand { font: 700 34pt "Segoe UI", Arial, sans-serif; letter-spacing: -0.5pt; }
.cover .brand span { color: #34d399; }
.cover .rule { width: 46mm; height: 3px; background: #34d399; margin: 12mm 0 10mm; }
.cover h1 { font: 600 30pt/1.15 "Segoe UI", Arial, sans-serif; margin: 0 0 6mm; }
.cover .aud { font-size: 13pt; color: #d1d5db; margin: 0; }
.cover .meta { margin-top: auto; font-size: 10pt; color: #9ca3af; line-height: 1.8; }
.cover .meta b { color: #fff; font-weight: 600; }
.toc { break-after: page; }
.toc h1 { font: 600 20pt "Segoe UI", Arial, sans-serif; margin: 0 0 8mm; }
.toc ol { list-style: none; padding: 0; margin: 0; }
.toc > ol > li { margin: 0 0 4mm; break-inside: avoid; }
.toc > ol > li > a { font-weight: 600; font-size: 11.5pt; color: #111827; text-decoration: none; display: flex; gap: 4mm; }
.toc-no { display: inline-block; min-width: 7mm; color: #059669; }
.toc .toc-part { font-size: 8.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 1.2pt; color: #6b7280; margin: 6mm 0 3mm; padding-bottom: 1mm; border-bottom: 1px solid #e5e7eb; break-after: avoid; }
.toc .toc-part:first-child { margin-top: 0; }
.toc .intro { color: #4b5563; margin: -4mm 0 7mm; font-size: 10pt; }
.toc ul { list-style: none; margin: 1.5mm 0 0 11mm; padding: 0; columns: 2; column-gap: 8mm; }
.toc ul li { font-size: 9.5pt; margin: 0 0 0.8mm; break-inside: avoid; }
.toc ul a { color: #4b5563; text-decoration: none; }
.chapter { break-before: page; }
.chap-head { border-bottom: 2px solid #34d399; padding-bottom: 4mm; margin-bottom: 6mm; }
.chap-no { display: block; font-size: 9pt; font-weight: 600; text-transform: uppercase; letter-spacing: 1.2pt; color: #059669; margin-bottom: 1.5mm; }
.chap-head h1 { font: 600 21pt/1.2 "Segoe UI", Arial, sans-serif; margin: 0; }
h2 { font: 600 13.5pt/1.3 "Segoe UI", Arial, sans-serif; margin: 7mm 0 2.5mm; break-after: avoid; color: #111827; }
h3 { font: 600 11pt/1.35 "Segoe UI", Arial, sans-serif; margin: 4.5mm 0 1.5mm; break-after: avoid; color: #1f2937; }
p { margin: 0 0 2.6mm; orphans: 3; widows: 3; }
ul, ol { margin: 0 0 3mm; padding-left: 6mm; }
li { margin: 0 0 1.2mm; }
li > ul, li > ol { margin: 1.2mm 0 0; }
ol > li::marker { color: #059669; font-weight: 600; }
ul > li::marker { color: #059669; }
strong { font-weight: 600; }
code { font: 9.5pt Consolas, monospace; background: #f3f4f6; padding: 0 1mm; border-radius: 2px; }
.box { border-left: 3px solid #34d399; background: #ecfdf5; padding: 3mm 4mm 1mm; margin: 3mm 0 4mm; break-inside: avoid; border-radius: 0 3px 3px 0; }
.box-label { display: block; font-size: 8.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 1pt; color: #047857; margin-bottom: 1mm; }
table { width: 100%; border-collapse: collapse; margin: 2mm 0 4mm; font-size: 9.5pt; break-inside: auto; }
th { text-align: start; background: #f3f4f6; font-weight: 600; }
th, td { border: 1px solid #e5e7eb; padding: 1.6mm 2.2mm; vertical-align: top; }
tr { break-inside: avoid; }
`;

const doc = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Djaber — ${meta.title}</title><style>${css}</style></head><body>
<section class="cover">
  <div class="brand">Djaber<span>.</span></div>
  <div class="rule"></div>
  <h1>${meta.title}</h1>
  <p class="aud">${meta.audience}</p>
  <div class="meta"><b>Version du ${esc(version)}</b><br>Plateforme web Djaber<br>Réalisé par SYMLOOP — Sétif, Algérie</div>
</section>
${single ? '' : `<nav class="toc"><h1>Sommaire</h1><p class="intro">Chaque chapitre explique où trouver la fonction, comment l'utiliser pas à pas, puis ses règles de fonctionnement. Les noms entre « » sont ceux affichés à l'écran.</p><ol>${tocHtml}</ol></nav>`}
${chapters.map((c) => `<article class="chapter">${c.html}</article>`).join('\n')}
</body></html>`;
fs.writeFileSync(out, doc);
console.log(`${files.length} chapters → ${out}`);
