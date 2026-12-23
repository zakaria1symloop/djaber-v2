// Prints PLAN-TEST-CDC.html to PDF (A4) with the Playwright of apps/web. Run from apps/web: node ../../docs/audit/2026-12-22-plan-test-cdc/plan-test-cdc.pdf.mjs
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(resolve(process.cwd(), 'package.json'));
const { chromium } = require('@playwright/test');
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(pathToFileURL(resolve(here, 'PLAN-TEST-CDC.html')).href);
await page.pdf({
  path: resolve(here, 'PLAN-TEST-CDC.pdf'), format: 'A4', printBackground: true, displayHeaderFooter: true,
  headerTemplate: '<span></span>',
  footerTemplate: '<div style="font-size:7pt;color:#777;width:100%;text-align:center;font-family:Segoe UI,Arial">Djaber — test plan by CDC module · 22/12/2026 · page <span class="pageNumber"></span> / <span class="totalPages"></span></div>',
  margin: { top: '15mm', bottom: '15mm', left: '14mm', right: '14mm' },
});
const n = await page.evaluate(() => document.querySelectorAll('section.module').length);
await browser.close();
console.log('sections', n);
