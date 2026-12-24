// Prints PV-POINTS-SOLVED.html to PDF (A4 landscape) with the Playwright of apps/web.
// Run from apps/web: node ../../docs/audit/2026-12-23-pv-points-solved/pv-points-solved.pdf.mjs
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(resolve(process.cwd(), 'package.json'));
const { chromium } = require('@playwright/test');
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(pathToFileURL(resolve(here, 'PV-POINTS-SOLVED.html')).href);
await page.pdf({
  path: resolve(here, 'PV-POINTS-SOLVED.pdf'), format: 'A4', landscape: true, printBackground: true, displayHeaderFooter: true,
  headerTemplate: '<span></span>',
  footerTemplate: '<div style="font-size:7pt;color:#777;width:100%;padding:0 12mm;display:flex;justify-content:space-between;font-family:Segoe UI,Arial"><span>SYMLOOP — Sétif, Algeria</span><span>Djaber — points of PV-DJABER-01 and PV-DJABER-03, solved · updated 24/12/2026 · page <span class="pageNumber"></span> / <span class="totalPages"></span></span></div>',
  margin: { top: '12mm', bottom: '14mm', left: '12mm', right: '12mm' },
});
// Page pictures for a visual check (not committed: see .gitignore of the folder).
await page.setViewportSize({ width: 1400, height: 990 });
const h = await page.evaluate(() => document.documentElement.scrollHeight);
for (let i = 0, y = 0; y < h && i < 12; i++, y += 990) await page.screenshot({ path: resolve(here, `check-${String(i + 1).padStart(2, '0')}.png`), clip: { x: 0, y, width: 1400, height: Math.min(990, h - y) }, fullPage: true });
await browser.close();
console.log('height', h);
