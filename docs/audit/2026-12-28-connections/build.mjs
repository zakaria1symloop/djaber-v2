// « Connections: how they work » — WooCommerce, PrestaShop, Odoo, Sage (docs/specs/16-store-connectors.md). Run from apps/web:
//   node ../../docs/audit/2026-12-28-connections/build.mjs
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(resolve(process.cwd(), 'package.json'))('@playwright/test');
const { PDFDocument } = createRequire(resolve(process.cwd(), '../api/package.json'))('pdf-lib');
const logo = `data:image/png;base64,${readFileSync(resolve(here, '../2026-12-28-architecture/symloop-logo.png')).toString('base64')}`;
const DATE = '28 December 2026';
const NAME = 'Shops and ERP';
const t = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
const table = (cls, head, rows) => `<table class="${cls}"><thead><tr>${head.map((h) => `<th>${t(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${t(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const pic = (name) => { const f = resolve(here, 'shots', `${name}.png`); if (!existsSync(f)) { console.log('NO PICTURE', name); return ''; } return `<div class="pic"><img src="data:image/png;base64,${readFileSync(f).toString('base64')}"></div>`; };
/** Numbered steps, each with its picture. */
const steps = (list, from = 1) => `<div class="steps">${list.map(([title, text, shot], i) => `<div class="step"><div class="tx"><b>${i + from}</b><div><h4>${t(title)}</h4><p>${t(text)}</p></div></div>${shot ? pic(shot) : ''}</div>`).join('')}</div>`;
const list = (title, l) => `<div><h3>${t(title)}</h3><ul>${l.map((x) => `<li>${t(x)}</li>`).join('')}</ul></div>`;
const three = (...l) => `<div class="three">${l.map(([h, x]) => list(h, x)).join('')}</div>`;

const CH = [
  ['What is connected', 'Djaber now exchanges products, quantities and orders with the shop’s website or management software. A shop can have up to 5 connections, in Paramètres › Intégrations › Boutiques & ERP.',
    table('glance', ['Software', 'How it is connected', 'Products', 'Quantities', 'Orders of the website', 'Orders made in Djaber', 'Speed'], [
      ['WooCommerce', 'A plugin installed in WordPress, and one key to paste', 'Both ways', 'Both ways', 'Arrive in Djaber', 'Sent to the website', 'A few seconds'],
      ['PrestaShop', 'A module installed in PrestaShop, and one key to paste', 'Both ways', 'Both ways', 'Arrive in Djaber', 'Sent to the website', 'A few seconds'],
      ['Odoo', 'Nothing to install: address, database, login and API key', 'Both ways', 'Both ways', 'Off at the start, can be switched on', 'Sent once confirmed', 'Djaber → Odoo: seconds. Odoo → Djaber: 5 minutes at most'],
      ['Sage', 'By files: Sage has no access open to other software over the internet', 'File → Djaber', 'File → Djaber', 'No', 'File to import in Sage, once confirmed', 'When the files are exchanged'],
    ]) + '<h3>Each shop chooses</h3>' + three(
      ['Five switches', ['Products of the website → Djaber', 'Products created in Djaber → website (off at the start)', 'Quantities, both ways', 'Orders of the website → Djaber', 'Orders of Djaber → website']],
      ['When an order leaves', ['**As soon as it is created**: the quantity is held on the website at once', '**Once confirmed**: only sure orders are sent', 'The choice can be changed at any time']],
      ['What does not change', ['Courier, confirmation calls and AI replies stay in Djaber', 'Disconnecting deletes nothing: products and orders stay on both sides', 'It is included in the plans that have Google Sheets']])],
  ['Quantities: how both sides stay equal', 'Djaber never copies one number over the other. It reads what moved on each side and adds the movements together, so a sale is never lost.',
    table('qty', ['What happens', 'Website', 'Djaber', 'Explanation'], [
      ['Start', '10', '10', 'At the first meeting, the quantity of the website is taken.'],
      ['A customer buys 1 on Messenger', '9', '9', 'The order is held in Djaber, the website goes down by 1.'],
      ['A customer buys 2 on the website', '7', '7', 'The order arrives in Djaber and holds 2 units.'],
      ['One sale on each side at the same moment', '5', '5', 'Both sales count. Copying the last number would have shown 6 and sold one item twice.'],
      ['The shop receives 20 pieces and types them on the website', '25', '25', 'Djaber adds 20 to its stock, with the name of the website in the history.'],
      ['An order is cancelled in Djaber', '26', '26', 'The unit comes back on both sides. « Restaurer » takes it again.'],
      ['An order of the website is refused (wrong phone, other currency)', '25', '25', 'The sale exists: its unit is not sold again while the shop corrects the order.'],
    ]) + '<h3>Protections</h3>' + three(
      ['Internet cut', ['Each change carries a number: sent twice, it counts once', 'Everything waiting leaves when the website answers again']],
      ['Two connections', ['The same product can be on WooCommerce and in Odoo', 'A sale on one changes the other through Djaber']],
      ['Same product', ['Recognised by its reference (SKU), then linked for good', 'Sizes and colours each keep their own quantity']])],
  ['WooCommerce', 'For the shop owner. No developer is needed.',
    steps([
      ['Create the connection', 'Paramètres › Intégrations › Boutiques & ERP › « Connecter une boutique ». Choose WooCommerce, give a name, choose what is exchanged.', 'dj-create'],
      ['Copy the key, download the plugin', 'The key is shown once. If it is lost, « Nouvelle clé » gives another and stops the old one.', 'dj-key'],
      ['Install and paste', 'WordPress › Extensions › Ajouter › Téléverser › Activer. Then WooCommerce › Djaber: paste the key, « Connecter ».', 'woo-before'],
      ['Connected', 'The page of the plugin turns green, and so does the line in Djaber. The products arrive by themselves.', 'woo-connected'],
      ['In Djaber', 'Linked products and orders, and the problems to solve, each with its reason.', 'dj-connected'],
      ['The products', 'Name, price, pictures, sizes, colours and quantity. The AI can sell them at once.', 'dj-products'],
      ['An order of the website', 'It is a normal Djaber order: confirm, deliver. A label shows the website and its order number.', 'dj-order'],
      ['An order of Djaber, seen in WooCommerce', 'With the customer, the address, the articles and the delivery price. The website sends no e-mail for it.', 'woo-order'],
    ])],
  ['PrestaShop', 'Same principle as WooCommerce, with a module.',
    steps([
      ['Install the module', 'Modules › Gestionnaire de modules › Installer un module: drop the file downloaded from Djaber, then « Configurer ».', 'ps-before'],
      ['Paste the key', 'The page says « connected » and gives the time of the last exchange.', 'ps-connected'],
      ['Orders of Djaber in PrestaShop', 'They are real PrestaShop orders, with their status and their stock movement.', 'ps-orders'],
      ['Statuses', 'PrestaShop has all the steps: preparation, sent, delivered, cancelled and refunded follow both ways.', null],
    ])],
  ['Odoo', 'Nothing is installed in Odoo. The Sales and Inventory apps must be there.',
    steps([
      ['Give the access', 'In Odoo: your profile › Account security › New API key. In Djaber: the address, the database, the login and this key.', 'dj-odoo-form'],
      ['Connected', 'Articles and quantities arrive. Djaber looks at Odoo every 5 minutes; « Synchroniser maintenant » does it at once.', 'dj-odoo'],
      ['Confirmed orders become sales orders', 'With the customer, the lines and the delivery price. Odoo reserves the stock itself.', 'odoo-orders'],
      ['Shipping', 'When the order leaves in Djaber, the delivery is validated in Odoo and its stock goes down. A return brings the units back.', 'odoo-order'],
    ])],
  ['Sage', 'Sage keeps its data on the shop’s computer. The exchange is made with two files.',
    steps([
      ['Sage → Djaber: the articles', 'Export the list of articles from Sage (CSV, TXT or Excel) and import it on this page. Djaber recognises the columns by their titles: reference and name are required; price, quantity and family are read when present.', 'dj-sage'],
      ['Djaber → Sage: the orders', '« Télécharger les commandes » gives a CSV file of the confirmed orders not given yet. Import it in Sage with its import format.', null],
    ]) + '<h3>What is in the orders file</h3>' + table('sage', ['Column', 'Meaning'], [
      ['Type', 'BC = order to enter. ANNULATION = order already given, cancelled since.'],
      ['N° pièce, Date', 'Number and date of the order in Djaber.'],
      ['Client, Téléphone, Adresse, Commune, Wilaya', 'The customer.'],
      ['Référence article, name, quantity, prices', 'One line per article, with the reference used in Sage.'],
    ]) + '<p style="margin-top:4mm">An order already given does not come out again, and its units are not taken twice at the next import of articles.</p>'],
  ['Orders and statuses', 'What the other software shows when the order moves in Djaber. The same steps come back the other way when they are made there.',
    table('state', ['In Djaber', 'WooCommerce', 'PrestaShop', 'Odoo', 'Sage'], [
      ['New, to confirm, confirmed', 'En cours', 'Waiting for cash-on-delivery', 'Sales order (once confirmed)', 'Line « BC » (once confirmed)'],
      ['In preparation', 'En cours + a note', 'Preparation in progress', 'Sales order', '—'],
      ['Shipped', 'En cours + a note', 'Shipped', 'Delivery validated', '—'],
      ['Delivered', 'Terminée', 'Delivered', 'Delivery validated', '—'],
      ['Cancelled', 'Annulée, units back', 'Cancelled, units back', 'Cancelled, units released', 'Line « ANNULATION »'],
      ['Returned', 'Remboursée, units back', 'Refunded, units back', 'Return received', '—'],
      ['« Restaurer »', 'En cours again', 'Open again', 'Sales order again', 'Line « BC » again'],
    ]) + '<h3>Good to know</h3>' + three(
      ['Only new orders', ['Orders placed before the connection are not taken', 'An order never comes twice']],
      ['Phone and wilaya', ['Checked like any Djaber order', 'If one is wrong, the order waits in « Problèmes » with its reason']],
      ['Lines changed in Djaber', ['The website’s order is brought up to date until it is shipped']])],
  ['When something goes wrong', 'Everything is shown on the connection’s page. If the whole exchange stops, the owner and the administrators receive one notification.',
    table('wrong', ['Message shown', 'Why', 'What to do'], [
      ['La boutique ne répond pas. Nouvel essai automatique.', 'The website or Odoo is down.', 'Nothing: Djaber tries again alone and catches up. The alert comes after 30 minutes.'],
      ['Connexion refusée : vérifiez la clé ou les identifiants.', 'The key was changed, or the plugin was disconnected.', '« Actions › Nouvelle clé », and paste it. For Odoo: change the access.'],
      ['La boutique n’est pas en dinars (DZD).', 'The website sells in another currency.', 'Put the website in DZD: Djaber only counts in dinars.'],
      ['« Commande en USD… »', 'One order was made in another currency.', 'It is never copied at a wrong price. Make it again in dinars, or « Ignorer ».'],
      ['An order in « Problèmes »', 'Wrong phone, unknown wilaya or article.', 'Correct the order on the website: it arrives by itself. Or « Ignorer ».'],
      ['A product in « Problèmes »', 'Price or name missing, or refused by the product check.', 'Correct it on the website; the next exchange takes it.'],
      ['Fichier illisible (Sage)', 'The reference or name column was not found.', 'Export again with the titles on the first line.'],
    ])],
  ['What was tested, and the limits', 'The three programs were really installed, and the same story was played on each one through Djaber.',
    table('tests', ['Software', 'Tested on', 'Checks', 'Result'], [
      ['WooCommerce', 'Real WordPress and WooCommerce', '%WOO%', 'All passed'],
      ['PrestaShop', 'Real PrestaShop 8.2.9', '%PS%', 'All passed'],
      ['Odoo', 'Real Odoo 18.0', '%ODOO%', 'All passed'],
      ['Sage', 'Files written like a Sage export, **not a real Sage** (paid software)', 'Automatic tests on the server and in the browser', 'All passed'],
    ]) + '<p style="margin:4mm 0 0">Products, prices and quantities both ways, orders both ways, changed lines, every status, cancel and restore, stock received, sales at the same moment, refused orders, and a complete new reading that must change nothing.</p><h3>Limits</h3>' + three(
      ['To check with a first real shop', ['Sage: one import of our orders file in the shop’s own Sage', 'A website on a public hosting: all tests ran on our computer', 'PrestaShop 1.7 and Odoo 16, 17 and 19: planned in the code, not tested']],
      ['What it does not do', ['PrestaShop 9 is not supported', 'Currencies other than the dinar', 'Payments, invoices and customer accounts are not exchanged']],
      ['Odoo Online', ['Odoo opens its API only on its « Custom » plan', 'Odoo installed on a server has no such limit']])],
];

const css = readFileSync(resolve(here, '../2026-12-28-cdc-coverage/build.mjs'), 'utf8').match(/const css = `([\s\S]*?)`;/)[1] + `
.steps { display: grid; grid-template-columns: 1fr 1fr; gap: 6mm 11mm } .step { break-inside: avoid } .tx { display: flex; gap: 4mm; min-height: 17mm } .tx > b { font: 300 20pt/1 Montserrat; min-width: 7mm } .tx h4 { font-size: 11pt; font-weight: 600 } .tx p { margin: .8mm 0 2mm; font-size: 9pt; line-height: 1.36; color: #333 }
.pic { height: 56mm; border: .3mm solid #bbb; overflow: hidden; background: #000 } .pic img { width: 100%; display: block }
.glance th:nth-child(1) { width: 11% } .glance th:nth-child(2) { width: 22% } .qty th:nth-child(1) { width: 32% } .qty th:nth-child(2), .qty th:nth-child(3) { width: 10% } .qty td:nth-child(2), .qty td:nth-child(3) { font: 600 11pt Montserrat } .qty td { padding-top: 1.8mm; padding-bottom: 1.8mm }
.sage th:nth-child(1) { width: 38% } .wrong th:nth-child(1) { width: 32% } .wrong td, .state td, .glance td { padding-top: 2mm; padding-bottom: 2mm } .tests th:nth-child(1) { width: 14% } .tests th:nth-child(2) { width: 38% } .three { margin-top: 2mm } .three h3 { font-size: 11pt } .three li { font-size: 9pt; padding: 1.4mm 0 }`;
const count = (kind) => { const m = /: (\d+)\/(\d+) OK/.exec(readFileSync(`D:/djaber-connect-lab/run/out/${kind}.log`, 'utf8')); if (!m || m[1] !== m[2]) throw new Error(`${kind}: a check failed`); return `${m[2]} checks`; };
const fill = (s) => s.replace('%WOO%', count('woo')).replace('%PS%', count('presta')).replace('%ODOO%', count('odoo'));
const chapters = CH.map(([title, intro, body], i) => `<section class="chapter" id="c${i}"><header><div class="no">${i + 1}</div><div><h2>${t(title)}</h2><p class="intro">${t(intro)}</p></div></header>${fill(body)}</section>`);
const wrap = (body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Djaber · ${NAME}</title><style>${css}</style></head><body>${body}</body></html>`;
const ABOUT = ['Djaber sells on Messenger. Many shops also have a website or a management software. Before, each sale had to be typed twice, and the quantities were different on each side.', 'This document explains, for each software, how to connect it, what is exchanged and what happens when something goes wrong.', 'The pictures come from test shops with invented customers.'];
const front = (p) => `<section class="front"><div><h2>What this is for</h2>${ABOUT.map((x) => `<p>${t(x)}</p>`).join('')}</div><div class="toc"><h2>Contents</h2>${CH.map(([title], i) => `<a href="#c${i}"><span>${i + 1}</span><span>${t(title)}</span><b>${p[i]}</b></a>`).join('')}</div></section>`;
const browser = await chromium.launch();
const print = async (html, cover = false) => {
  const page = await browser.newPage({ viewport: { width: 1009, height: 680 } });
  await page.setContent(html); await page.evaluate(() => document.fonts.ready);
  const bad = cover ? [] : await page.evaluate(() => [...document.querySelectorAll('td, th, li')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.slice(0, 70)));
  if (bad.length) console.log('TOO WIDE', bad.length, bad.slice(0, 12));
  const pdf = await page.pdf(cover ? { width: '297mm', height: '210mm', printBackground: true, pageRanges: '1' } : { width: '297mm', height: '210mm', printBackground: true, displayHeaderFooter: true, headerTemplate: '<span></span>', margin: { top: '14mm', bottom: '17mm', left: '15mm', right: '15mm' },
    footerTemplate: `<div style="font:7.6pt 'Segoe UI';color:#666;width:100%;margin:0 15mm;padding-top:1.8mm;border-top:.3mm solid #ccc;display:flex;justify-content:space-between"><span style="font:600 7.6pt Montserrat;letter-spacing:.1em;color:#111">SYMLOOP</span><span>Djaber · ${NAME} · ${DATE}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>` });
  await page.close();
  return PDFDocument.load(pdf);
};
const lengths = await Promise.all(chapters.map(async (c) => (await print(wrap(c))).getPageCount()));
const starts = lengths.map((_, i) => 3 + lengths.slice(0, i).reduce((a, x) => a + x, 0));
const body = await print(wrap('<div style="break-after:page">&nbsp;</div>' + front(starts) + chapters.join('\n')));
if (body.getPageCount() !== 2 + lengths.reduce((a, x) => a + x, 0)) console.log('PAGE NUMBERS WRONG', body.getPageCount(), lengths);
const cover = await print(wrap(`<section class="cover"><img src="${logo}" alt="Symloop"><div><h1>Djaber<br><b>Shops and ERP</b></h1><p>How Djaber works with WooCommerce, PrestaShop, Odoo and Sage.</p></div><div class="meta"><div><b>Djaber v2</b><span>project</span></div><div><b>4 connections</b><span>explained step by step</span></div><div><b>CDC §8.4</b><span>connections with other software</span></div><div><b>${DATE}</b><span>date</span></div></div></section>`), true);
const [cp] = await body.copyPages(cover, [0]);
body.removePage(0); body.insertPage(0, cp);
body.setTitle(`Djaber · ${NAME}`); body.setAuthor('Symloop');
writeFileSync(resolve(here, 'DJABER-SHOPS-AND-ERP.pdf'), await body.save());
await browser.close();
console.log('chapters', lengths.join(' '), '→', body.getPageCount(), 'pages');
