// Workflow test campaign — turns the rows written by the cases into the matrix and the result tables.
//
//   node tools/qa/workflow-report.mjs
//
// In : .local/qa/workflow-results/<ID>.attempt<N>.json   (one file per case and attempt; written by
//      apps/web/e2e-workflow/support/kit.ts and apps/api/test/workflow/kit.ts)
//      docs/audit/2026-12-20-workflow-test/triage.json   (optional, written by hand after reading the KO rows:
//      { "<ID>": { "bug": "BUG-03", "severity": "major", "comment": "…" } })
// Out: docs/audit/2026-12-20-workflow-test/results.json  (every case, consolidated)
//      docs/audit/2026-12-20-workflow-test/MATRICE-CAS.xlsx (sheets: Summary, All cases, Known points, Failures)
//      docs/audit/2026-12-20-workflow-test/RESULTATS.md  (totals + the same tables, readable in a browser / on GitHub)
//
// Verdict of a case:
//   NOT TESTED  the case said why it could not be run to the end (rec.blocked) — not a product defect
//   OK          passed at the first attempt
//   UNSTABLE    failed once, passed when run again (to watch: timing or a real intermittent defect)
//   KO          failed twice: the app does not do what « expected » says
//   INFO        a « question » or « baseline » case: it only records what the app does today
// For a known client bug (kind « bug »), KO reads « BUG REPRODUCED » and OK reads « NOT REPRODUCED ».
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const IN = resolve(ROOT, process.env.WF_RESULT_DIR || '.local/qa/workflow-results');
const OUT = resolve(ROOT, process.env.WF_REPORT_DIR || 'docs/audit/2026-12-20-workflow-test'); // another campaign: WF_REPORT_DIR + WF_RESULT_DIR
const { zipSync, strToU8 } = createRequire(resolve(ROOT, 'apps/api/package.json'))('fflate');

// ---------- read ----------
if (!existsSync(IN)) {
  console.error(`No result yet in ${IN}. Run the suite first: pnpm test:workflow`);
  process.exit(1);
}
const attempts = readdirSync(IN)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(resolve(IN, f), 'utf8')));
const triage = existsSync(resolve(OUT, 'triage.json')) ? JSON.parse(readFileSync(resolve(OUT, 'triage.json'), 'utf8')) : {};

const byId = new Map();
for (const a of attempts) byId.set(a.id, [...(byId.get(a.id) ?? []), a]);

const verdictOf = (kind, tries) => {
  const last = tries.at(-1);
  if (last.blocked) return 'NOT TESTED';
  const failed = tries.filter((t) => !t.passed).length;
  if (kind === 'question' || kind === 'baseline') return last.passed ? 'INFO' : 'KO';
  if (failed === 0) return kind === 'bug' ? 'NOT REPRODUCED' : 'OK';
  if (last.passed) return 'UNSTABLE';
  return kind === 'bug' ? 'BUG REPRODUCED' : 'KO';
};
const AREAS = ['orders', 'stock', 'ai', 'delivery', 'import-export', 'roles', 'moderation', 'billing', 'numbers', 'timed', 'screens', 'admin-core', 'admin-billing', 'admin-platform', 'admin-trust', 'smoke'];
const natural = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const cases = [...byId.entries()]
  .map(([id, list]) => {
    const tries = list.sort((a, b) => a.attempt - b.attempt);
    const last = tries.at(-1);
    const t = triage[id] ?? {};
    return {
      id,
      area: last.area,
      kind: last.kind,
      point: last.point ?? '',
      title: last.title,
      factors: last.factors ?? {},
      steps: last.steps ?? [],
      expected: last.expected,
      spec: last.spec,
      seen: last.seen ?? [],
      notes: last.notes ?? [],
      blocked: last.blocked ?? null,
      error: last.passed ? null : last.error,
      firstError: tries[0].passed ? null : tries[0].error,
      verdict: verdictOf(last.kind, tries),
      attempts: tries.length,
      shots: [...new Set(tries.flatMap((x) => x.shots ?? []))],
      seconds: Math.round(tries.reduce((s, x) => s + (x.ms ?? 0), 0) / 1000),
      file: last.file ?? '',
      lane: last.lane ?? 'browser',
      bug: t.bug ?? '',
      severity: t.severity ?? '',
      comment: t.comment ?? '',
    };
  })
  .filter((c) => c.area !== 'smoke')
  .sort((a, b) => (AREAS.indexOf(a.area) - AREAS.indexOf(b.area)) || natural(a.id, b.id));

mkdirSync(OUT, { recursive: true });
writeFileSync(resolve(OUT, 'results.json'), JSON.stringify({ generatedAt: new Date().toISOString(), cases }, null, 1));

// ---------- totals ----------
const VERDICTS = ['OK', 'KO', 'BUG REPRODUCED', 'NOT REPRODUCED', 'UNSTABLE', 'INFO', 'NOT TESTED'];
const count = (list) => Object.fromEntries(VERDICTS.map((v) => [v, list.filter((c) => c.verdict === v).length]));
const areas = [...new Set(cases.map((c) => c.area))];
const totalSeconds = cases.reduce((s, c) => s + c.seconds, 0);
const hm = (s) => `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, '0')} min`;

// ---------- xlsx (several sheets, colours, filters, frozen header) ----------
const esc = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .slice(0, 32000);
const col = (i) => {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};
// style ids: 0 text · 1 header · 2 green · 3 red · 4 amber · 5 blue · 6 grey · 7 bold
const STYLE_OF = { OK: 2, 'NOT REPRODUCED': 2, KO: 3, 'BUG REPRODUCED': 3, UNSTABLE: 4, INFO: 5, 'NOT TESTED': 6 };
const fill = (rgb) => `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor indexed="64"/></patternFill></fill>`;
const xf = (font, fillId, extra = '') => `<xf numFmtId="0" fontId="${font}" fillId="${fillId}" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"${extra}/></xf>`;
const STYLES =
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="3"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>' +
  `<fills count="8"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fill('FF1F2937')}${fill('FFD1FAE5')}${fill('FFFECACA')}${fill('FFFDE68A')}${fill('FFDBEAFE')}${fill('FFE5E7EB')}</fills>` +
  '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFD1D5DB"/></left><right style="thin"><color rgb="FFD1D5DB"/></right><top style="thin"><color rgb="FFD1D5DB"/></top><bottom style="thin"><color rgb="FFD1D5DB"/></bottom><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  `<cellXfs count="8">${xf(0, 0)}${xf(2, 2)}${xf(1, 3)}${xf(1, 4)}${xf(1, 5)}${xf(1, 6)}${xf(1, 7)}${xf(1, 0)}</cellXfs>` +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

/** rows: array of arrays; a cell is a value or { v, s } (s = style id). widths: characters per column. */
const sheetXml = (rows, widths, { filter = true } = {}) => {
  const body = rows
    .map((row, r) => {
      const cells = row
        .map((cell, c) => {
          const v = cell !== null && typeof cell === 'object' ? cell.v : cell;
          const s = cell !== null && typeof cell === 'object' ? cell.s : r === 0 ? 1 : 0;
          const ref = `${col(c)}${r + 1}`;
          if (v === null || v === undefined || v === '') return `<c r="${ref}" s="${s}"/>`;
          if (typeof v === 'number') return `<c r="${ref}" s="${s}"><v>${v}</v></c>`;
          return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
        })
        .join('');
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join('');
  const last = `${col(Math.max(0, (rows[0]?.length ?? 1) - 1))}${Math.max(1, rows.length)}`;
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` +
    `<sheetData>${body}</sheetData>` +
    (filter && rows.length > 1 ? `<autoFilter ref="A1:${last}"/>` : '') +
    '</worksheet>'
  );
};
const workbook = (sheets) => {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const files = {
    '[Content_Types].xml': strToU8(
      `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    ),
    '_rels/.rels': strToU8(`${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(
      `${head}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ),
    'xl/styles.xml': strToU8(`${head}${STYLES}`),
  };
  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(s.rows, s.widths, s));
  });
  return Buffer.from(zipSync(files, { level: 6 }));
};

const factorsText = (f) => Object.entries(f).map(([k, v]) => `${k}: ${v}`).join('\n');
const stepsText = (s) => s.map((x, i) => `${i + 1}. ${x}`).join('\n');
const seenText = (c) => [c.blocked ? `NOT TESTED: ${c.blocked}` : '', ...c.seen, c.error ? `— check that failed: ${c.error.split('\n').slice(0, 6).join(' ⏎ ')}` : ''].filter(Boolean).join('\n');
const KIND = { bug: 'A1 known bug', works: 'A2 said to work', question: 'A3 open question', baseline: 'A4 new request (baseline)', workflow: 'B workflow' };
const HEAD = ['ID', 'Area', 'Part', 'Client point', 'Case', 'Factors', 'Steps', 'Expected (from the specs)', 'Source of the expected result', 'Seen', 'Verdict', 'Bug', 'Severity', 'Attempts', 'Remarks', 'Screenshots (folder screenshots/)', 'Seconds', 'Test file'];
const WIDTHS = [11, 13, 16, 16, 44, 34, 48, 52, 28, 70, 16, 9, 10, 9, 40, 38, 8, 30];
const rowOf = (c) => [c.id, c.area, KIND[c.kind] ?? c.kind, c.point, c.title, factorsText(c.factors), stepsText(c.steps), c.expected, c.spec, seenText(c), { v: c.verdict, s: STYLE_OF[c.verdict] ?? 0 }, c.bug, c.severity, c.attempts, [...c.notes, c.comment].filter(Boolean).join('\n'), c.shots.join('\n'), c.seconds, c.file];

const summaryRows = [
  ['Area', 'Cases', ...VERDICTS, 'Minutes'],
  ...areas.map((a) => {
    const list = cases.filter((c) => c.area === a);
    const n = count(list);
    return [a, list.length, ...VERDICTS.map((v) => n[v]), Math.round(list.reduce((s, c) => s + c.seconds, 0) / 60)];
  }),
  [{ v: 'TOTAL', s: 7 }, { v: cases.length, s: 7 }, ...VERDICTS.map((v) => ({ v: count(cases)[v], s: 7 })), { v: Math.round(totalSeconds / 60), s: 7 }],
];
const failures = cases.filter((c) => ['KO', 'BUG REPRODUCED', 'UNSTABLE'].includes(c.verdict));
const known = cases.filter((c) => c.kind !== 'workflow');
writeFileSync(
  resolve(OUT, 'MATRICE-CAS.xlsx'),
  workbook([
    { name: 'Summary', rows: summaryRows, widths: [18, 8, 8, 8, 16, 16, 10, 8, 12, 9], filter: false },
    { name: 'All cases', rows: [HEAD, ...cases.map(rowOf)], widths: WIDTHS },
    { name: 'Known points (Part A)', rows: [HEAD, ...known.map(rowOf)], widths: WIDTHS },
    { name: 'Failures', rows: [HEAD, ...failures.map(rowOf)], widths: WIDTHS },
  ]),
);

// ---------- markdown ----------
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
const md = [];
md.push('# Workflow test — results', '', `Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC by \`node tools/qa/workflow-report.mjs\`. Full matrix: \`MATRICE-CAS.xlsx\`.`, '');
md.push(`**${cases.length} cases** · execution time ${hm(totalSeconds)} · ${Object.entries(count(cases)).filter(([, n]) => n).map(([v, n]) => `${v}: ${n}`).join(' · ')}`, '');
md.push(`| Area | Cases | ${VERDICTS.join(' | ')} | Minutes |`, `|---|---|${VERDICTS.map(() => '---').join('|')}|---|`);
for (const r of summaryRows.slice(1)) md.push(`| ${r.map((x) => (x !== null && typeof x === 'object' ? x.v : x)).join(' | ')} |`);
md.push('', '## Failures (KO, bug reproduced, unstable)', '');
if (!failures.length) md.push('None.');
else {
  md.push('| ID | Client point | Case | Expected | Seen | Verdict | Screenshots |', '|---|---|---|---|---|---|---|');
  for (const c of failures) md.push(`| ${c.id} | ${cell(c.point)} | ${cell(c.title)} | ${cell(c.expected)} | ${cell(seenText(c))} | ${c.verdict} | ${c.shots.map((s) => `[${s.replace(`${c.id}--`, '').replace('.png', '')}](screenshots/${s})`).join(' ')} |`);
}
md.push('', '## Every case', '');
for (const a of areas) {
  md.push(`### ${a}`, '', '| ID | Part | Client point | Case | Factors | Verdict | Seen |', '|---|---|---|---|---|---|---|');
  for (const c of cases.filter((x) => x.area === a)) md.push(`| ${c.id} | ${KIND[c.kind] ?? c.kind} | ${cell(c.point)} | ${cell(c.title)} | ${cell(Object.entries(c.factors).map(([k, v]) => `${k}: ${v}`).join(' · '))} | ${c.verdict} | ${cell(seenText(c)).slice(0, 700)} |`);
  md.push('');
}
writeFileSync(resolve(OUT, 'RESULTATS.md'), md.join('\n'));

console.log(`${cases.length} cases · ${hm(totalSeconds)} · ${JSON.stringify(count(cases))}`);
console.log(`→ ${resolve(OUT, 'MATRICE-CAS.xlsx')}\n→ ${resolve(OUT, 'RESULTATS.md')}\n→ ${resolve(OUT, 'results.json')}`);
