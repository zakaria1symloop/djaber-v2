// QA — reads the results of the button sweep (apps/web/e2e/qa-buttons.spec.ts → .local/qa/buttons/<area>-<shard>.json) and
// prints the lists a person must read. Run from the repo root: node tools/qa/buttons-report.mjs [area] [--all]
//   DEAD      a click that changed nothing (no dialog, no request, no address, no change on the page)
//   ERROR     a click answered by an error status or a red toast
//   PAGE      a page that opens in an error / not-found state, or whose load got an error answer
//   LEAVES    a click or a link that leaves the area (merchant app ↔ admin ↔ public site)
//   CLOSE     a dialog whose « Annuler / Fermer » did not close it, or with no close button
//   --all     also the full table label → what it did (to compare each label with where it leads)
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = '.local/qa/buttons';
const area = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : null;
const all = process.argv.includes('--all');
if (!existsSync(dir)) {
  console.log('no sweep result yet');
  process.exit(0);
}
const files = readdirSync(dir).filter((f) => /^(merchant|admin|backoffice|public)-\w+\.json$/.test(f) && (!area || f.startsWith(`${area}-`)));
const pages = [];
const rows = [];
const links = [];
const errors = [];
const notes = [];
for (const f of files) {
  const j = JSON.parse(readFileSync(join(dir, f), 'utf8'));
  const a = j.area;
  pages.push(...j.pages.map((p) => ({ area: a, ...p })));
  rows.push(...j.rows.map((r) => ({ area: a, ...r })));
  links.push(...j.links.map((l) => ({ area: a, ...l })));
  errors.push(...j.errors.map((e) => ({ area: a, ...e })));
  notes.push(...(j.notes ?? []).map((n) => `${f}: ${n}`));
}
const isPublic = (p) => /^\/($|pricing|features|help-center|legal|status|login|signup|forgot-password|account|s\/|preview)/.test(p) || (/^\/help\//.test(p) && !/^\/help\/(contact|tickets)/.test(p));
const inArea = (a, path) => {
  const p = path.replace(/^https?:\/\/[^/]+/, '').replace(/^\/(fr|ar|en)(?=\/|$)/, '') || '/';
  if (/^https?:/.test(path) && !/localhost:3010/.test(path)) return 'external';
  const isAdmin = p.startsWith('/admin');
  const isBackoffice = p.startsWith('/backoffice');
  if (a === 'backoffice') return isBackoffice ? 'in' : isAdmin ? 'admin' : isPublic(p) ? 'public' : 'merchant';
  if (isBackoffice) return 'backoffice';
  if (a === 'admin') return isAdmin ? 'in' : isPublic(p) ? 'public' : 'merchant';
  if (a === 'merchant') return isAdmin ? 'admin' : isPublic(p) ? 'public' : 'in';
  return isAdmin ? 'admin' : isPublic(p) ? 'in' : 'merchant';
};
const line = (r) => `${r.area} ${r.route} · ${r.ctx} · « ${r.label} » (${r.via})`;
const out = [];
const say = (s = '') => out.push(s);

const clicked = rows.filter((r) => !['gone', 'greyed', 'not-clicked'].includes(r.effect[0]) && !r.effect[0]?.startsWith('tool-error'));
say(`SWEEP: ${files.length} result files · ${pages.length} pages opened · ${clicked.length} clicks (${rows.filter((r) => r.effect[0] === 'greyed').length} greyed items, ${rows.filter((r) => r.effect[0] === 'not-clicked').length} left unclicked on purpose, ${rows.filter((r) => r.effect[0] === 'gone').length} no longer there) · ${links.length} links`);
if (notes.length) say(`seed notes: ${notes.join(' | ')}`);

const dead = clicked.filter((r) => !r.effect.length && !r.note);
say(`\n== DEAD (${dead.length}) — a click that changed nothing`);
for (const r of dead) say(`  ${line(r)}`);
const active = clicked.filter((r) => !r.effect.length && r.note);
say(`\n== nothing happened, but it was already the active tab / choice (${active.length})`);

const bad = clicked.filter((r) => r.http?.length || r.toast || r.effect.some((e) => e.startsWith('click-error')));
say(`\n== ERROR (${bad.length}) — an error answer, a red toast, or a click that could not be made`);
for (const r of bad) say(`  ${line(r)} → ${[...(r.http ?? []), r.toast ? `toast « ${r.toast} »` : '', ...r.effect.filter((e) => e.startsWith('click-error'))].filter(Boolean).join(' · ')}`);

const badPages = pages.filter((p) => p.state || p.http.length || !p.final.startsWith(`/fr${p.route.split('?')[0]}`));
say(`\n== PAGE (${badPages.length}) — opens in an error state, with an error answer, or sends elsewhere`);
for (const p of badPages) say(`  ${p.area} ${p.route}${p.from ? ` (linked from ${p.from})` : ''} → ${p.final} · « ${p.heading} »${p.state ? ` · state « ${p.state} »` : ''}${p.http.length ? ` · ${p.http.join(' ; ')}` : ''}`);

const leaves = clicked.filter((r) => r.target && inArea(r.area, r.target) !== 'in');
say(`\n== LEAVES the area by a click (${leaves.length})`);
for (const r of leaves) say(`  ${line(r)} → ${r.target} [${inArea(r.area, r.target)}] « ${r.heading ?? ''} »`);
const linkOut = links.filter((l) => l.href && !l.href.startsWith('#') && !/^(mailto|tel):/.test(l.href) && inArea(l.area, l.href) !== 'in');
say(`\n== LEAVES the area by a link (${linkOut.length} distinct)`);
for (const l of [...new Map(linkOut.map((l) => [`${l.area}|${l.label}|${l.href}`, l])).values()]) say(`  ${l.area} ${l.route} · « ${l.label} » → ${l.href} [${inArea(l.area, l.href)}]`);

const close = rows.filter((r) => r.via === 'dialog-close' && (r.note || r.effect.includes('no-close-button')));
say(`\n== CLOSE (${close.length}) — a dialog that did not close, or has no close button`);
for (const r of close) say(`  ${line(r)} → ${r.effect.join(', ') || 'nothing'}`);

const tool = rows.filter((r) => r.effect[0]?.startsWith('tool-error'));
say(`\n== sweep stopped on a page (${tool.length})`);
for (const r of tool) say(`  ${r.area} ${r.route} → ${r.effect[0]}`);

say(`\n== console errors (${errors.length}, distinct messages)`);
for (const [m, n] of [...errors.reduce((acc, e) => acc.set(`${e.area} ${e.route} · ${e.message}`, (acc.get(`${e.area} ${e.route} · ${e.message}`) ?? 0) + 1), new Map())].slice(0, 60)) say(`  ${n}× ${m}`);

if (all) {
  say('\n== ALL — label → what it did');
  for (const r of rows) say(`  ${line(r)} → ${r.effect.join(', ') || 'NOTHING'}${r.opened ? ` · dialog « ${r.opened} »` : ''}${r.target ? ` · ${r.target} « ${r.heading ?? ''} »` : ''}${r.note ? ` · ${r.note}` : ''}`);
  say('\n== ALL LINKS — label → target');
  for (const l of links) say(`  ${l.area} ${l.route} · « ${l.label} » → ${l.href}`);
}
writeFileSync(join(dir, `report${area ? `-${area}` : ''}${all ? '-all' : ''}.txt`), out.join('\n'));
console.log(out.slice(0, all ? 40 : 400).join('\n'));
