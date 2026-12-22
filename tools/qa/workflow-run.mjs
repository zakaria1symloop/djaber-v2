// Workflow test campaign — the one command:  pnpm test:workflow   (= node tools/qa/workflow-run.mjs)
//
// 1. checks that the local servers answer (API :4010, worker :4011, web :3010) — it starts nothing itself;
// 2. empties the previous rows (.local/qa/workflow-results);
// 3. browser lane: every spec of apps/web/e2e-workflow with Playwright, Chrome VISIBLE (WF_HEADLESS=1 hides it);
// 4. server lane: apps/api/test/workflow/*.wf.spec.ts (scripted AI conversations, jest);
// 5. builds the matrix and the result tables (tools/qa/workflow-report.mjs).
// A failing case does not stop the run: the report is always written. Every failure is run a second time.
//
// Options:  --only <text>     only the browser spec files whose path contains <text> (e.g. --only stock)
//           --skip <text>     leave out the browser spec files whose path contains <text> (e.g. --skip admin-)
//           --grep <text>     only the cases whose title contains <text> (e.g. --grep ORD-012), both lanes
//           --lane browser|server
//           --keep            do not empty the previous rows (to re-run one area and rebuild the whole report)
//           --headless        same as WF_HEADLESS=1
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const flag = (name) => args.includes(name);
const lane = opt('--lane');
const grep = opt('--grep');
const only = opt('--only');
const skip = opt('--skip');

const up = async (url) => {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(8000) })).status < 500;
  } catch {
    return false;
  }
};
const servers = [
  ['API', 'http://localhost:4010/health'],
  ['worker', 'http://localhost:4011'],
  ['web', 'http://localhost:3010/fr/login'],
];
const down = [];
for (const [name, url] of servers) if (!(await up(url))) down.push(`${name} (${url})`);
if (down.length && lane !== 'server') {
  console.error(`\nThese local servers do not answer: ${down.join(', ')}.\nStart them first (see docs/audit/2026-12-20-workflow-test/GUIDE-DEVELOPERS.md, « Start the local app »).\n`);
  process.exit(1);
}

const RESULTS = resolve(ROOT, process.env.WF_RESULT_DIR || '.local/qa/workflow-results');
if (!flag('--keep') && !grep && !only && !lane && existsSync(RESULTS)) rmSync(RESULTS, { recursive: true, force: true });
mkdirSync(RESULTS, { recursive: true });

const run = (label, cmd, cwd, env = {}) => {
  console.log(`\n━━ ${label} ━━\n${cmd}\n`);
  const started = Date.now();
  const r = spawnSync(cmd, { cwd, shell: true, stdio: 'inherit', env: { ...process.env, ...env } });
  console.log(`\n${label}: finished in ${Math.round((Date.now() - started) / 60000)} min (exit ${r.status})`);
  return r.status ?? 1;
};

if (lane !== 'server') {
  // One Playwright run per spec file: each run starts with the global setup, which clears the per-IP limiters of the
  // local Redis (sign-up is 20 per hour; the whole suite signs up more shops than that), and each area gets new shops.
  const files = readdirSync(resolve(ROOT, 'apps/web/e2e-workflow')).filter((f) => f.endsWith('.spec.ts') && (!only || f.includes(only)) && (!skip || !f.includes(skip))).sort();
  for (const [i, f] of files.entries()) {
    run(`Browser lane ${i + 1}/${files.length} · ${f} (Playwright, Chrome)`, `npx playwright test -c playwright.workflow.config.ts e2e-workflow/${f} --pass-with-no-tests ${grep ? `-g "${grep}"` : ''}`, resolve(ROOT, 'apps/web'), flag('--headless') ? { WF_HEADLESS: '1' } : {});
  }
}
if (lane !== 'browser' && !only) {
  run('Server lane (scripted AI conversations, jest)', `npx jest --config jest.workflow.config.cjs --runInBand ${grep ? `-t "${grep}"` : ''}`, resolve(ROOT, 'apps/api'));
}
run('Report', 'node tools/qa/workflow-report.mjs', ROOT);
