// Workflow test kit (QA campaign 20/12/2026, docs/audit/2026-12-20-workflow-test).
// One case = one row of the matrix: factors, steps, expected (from docs/specs, written BEFORE running), what was seen,
// verdict, screenshots. `wfCase` wraps a Playwright test and writes that row to `.local/qa/workflow-results/` whatever
// the outcome; `tools/qa/workflow-report.mjs` turns the rows into the Excel matrix and the report.
//
//   wfCase({ id: 'ORD-001', area: 'orders', kind: 'workflow', title: '…', factors: {…}, steps: ['…'], expected: '…', spec: '04 §1.2' },
//     async ({ page, request, rec }) => {
//       …                                    // act (API helpers of ../../e2e/support, or the page)
//       rec.seen(`status = ${order.status}`); // write what the app showed BEFORE asserting
//       await rec.shot(page, 'order-page');   // docs/audit/…/screenshots/ORD-001--order-page.png
//       expect(order.status).toBe('confirmed');
//     });
//
// Verdict (computed by the report): the case passed ⇒ OK; it failed on both attempts ⇒ KO (the app does not do what
// `expected` says); failed then passed ⇒ UNSTABLE. Kinds `question` and `baseline` never assert a rule: they only
// record today's behaviour (`rec.seen`) and read INFO.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect as pwExpect, test, type APIRequestContext, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';

export { expect } from '@playwright/test';

const ROOT = resolve(__dirname, '../../../..');
// another campaign keeps its own report and rows: WF_REPORT_DIR / WF_RESULT_DIR (paths from the repo root), read the same way by tools/qa/workflow-*.mjs
export const REPORT_DIR = resolve(ROOT, process.env.WF_REPORT_DIR || 'docs/audit/2026-12-20-workflow-test');
export const SHOT_DIR = resolve(REPORT_DIR, 'screenshots');
export const RESULT_DIR = resolve(ROOT, process.env.WF_RESULT_DIR || '.local/qa/workflow-results');
mkdirSync(SHOT_DIR, { recursive: true });
mkdirSync(RESULT_DIR, { recursive: true });

export type CaseKind =
  | 'bug' // Part A1: a known client point; `expected` is the RIGHT behaviour, KO = the bug is reproduced
  | 'works' // Part A2: a point said to work; OK = confirmed
  | 'question' // Part A3: an open question; records today's behaviour (INFO)
  | 'baseline' // Part A4: a new request of the client; records what exists today (INFO)
  | 'workflow'; // Part B: a combination of factors checked against the specs

export type CaseMeta = {
  /** Unique, stable: AREA-NNN (ORD-001, STK-004, A1-45-FR…). */
  id: string;
  /** orders | stock | ai | delivery | import-export | roles | moderation | billing | numbers | timed | screens */
  area: string;
  kind: CaseKind;
  title: string;
  /** Client row / PV reference when the case covers a known point (e.g. 'row 80 · PV-03 D3'). */
  point?: string;
  /** The factors combined by this case (source, delivery, product, stock, auto-send, path, role, language…). */
  factors: Record<string, string>;
  /** What a person would do, in order, in plain words. */
  steps: string[];
  /** The expected result, from the specs. */
  expected: string;
  /** Where `expected` comes from: 'docs/specs/04-business-rules.md §1.2', 'PV-03 D1', … */
  spec: string;
};

export type Recorder = {
  /** One line of what the app showed / returned. Call it before the assertions. */
  seen: (text: string) => void;
  /** Screenshot of the page into the report folder; `label` in kebab-case. */
  shot: (page: Page, label: string, o?: { fullPage?: boolean }) => Promise<string>;
  /** Free remark for the report (a doubt, a second defect seen on the way, why a factor could not be reached). */
  note: (text: string) => void;
  /** The case could not be run to the end for a reason that is NOT a product defect (e.g. the fake driver cannot do it). */
  blocked: (reason: string) => void;
};

type Ctx = { page: Page; request: APIRequestContext; context: BrowserContext; browser: Browser; rec: Recorder; info: TestInfo };

const clean = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, '').trim();

export function wfCase(meta: CaseMeta, run: (ctx: Ctx) => Promise<void>): void {
  // Owner's decision 20/12: the campaign covers what EXISTS in the platform. The « baseline » cases (what exists today for
  // a NEW request of the client) are kept in the files but only run on demand: WF_BASELINE=1.
  if (meta.kind === 'baseline' && process.env.WF_BASELINE !== '1') return;
  test(`${meta.id} · ${meta.title}`, async ({ page, request, context, browser }, info) => {
    let lastPage: Page = page; // the page of the last screenshot: the one kept at the end of the case
    const seen: string[] = [];
    const notes: string[] = [];
    const shots: string[] = [];
    let blocked: string | null = null;
    const rec: Recorder = {
      seen: (t) => void seen.push(t),
      note: (t) => void notes.push(t),
      blocked: (r) => {
        blocked = r;
      },
      shot: async (p, label, o = {}) => {
        lastPage = p;
        const file = `${meta.id}--${label}.png`;
        await p.screenshot({ path: resolve(SHOT_DIR, file), fullPage: o.fullPage ?? false }).catch(() => undefined);
        if (!shots.includes(file)) shots.push(file);
        return file;
      },
    };
    const started = Date.now();
    let error: string | null = null;
    try {
      await run({ page, request, context, browser, rec, info });
    } catch (e) {
      error = clean(e instanceof Error ? e.message : String(e)).slice(0, 1500);
      throw e;
    } finally {
      // the last state of the page is always kept (a case driven through the API only has a blank page: skipped)
      if (!lastPage.isClosed() && lastPage.url() !== 'about:blank') await rec.shot(lastPage, error ? `end-attempt${info.retry + 1}-ko` : 'end').catch(() => undefined);
      const row = { ...meta, attempt: info.retry + 1, passed: error === null, blocked, error, seen, notes, shots, ms: Date.now() - started, at: new Date().toISOString(), file: info.file.replace(/\\/g, '/').split('/apps/web/')[1] };
      writeFileSync(resolve(RESULT_DIR, `${meta.id}.attempt${info.retry + 1}.json`), JSON.stringify(row, null, 1));
    }
  });
}

/** Polls `read` until `ok` (the worker applies many writes after the HTTP answer). Returns the last value. */
export async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean, o: { timeoutMs?: number; everyMs?: number } = {}): Promise<T> {
  const end = Date.now() + (o.timeoutMs ?? 30_000);
  let v = await read();
  while (!ok(v) && Date.now() < end) {
    await new Promise((r) => setTimeout(r, o.everyMs ?? 500));
    v = await read();
  }
  return v;
}

/** The visible text of the page's main area, one line, for `rec.seen`. */
export const mainText = async (page: Page, max = 600) => (await page.locator('main').first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * One logged-in browser page per account, kept for the whole file (a real login through `/fr/login`, done once).
 * Cases of the same file share it: always navigate (`page.goto`) at the start of a case, never rely on where the
 * previous case left it. After a failure Playwright restarts the worker, so the login is simply done again.
 */
const sessions = new Map<string, Page>();
export async function userPage(browser: Browser, a: { email: string; password: string }, o: { viewport?: { width: number; height: number }; landing?: RegExp } = {}): Promise<Page> {
  const key = `${a.email}|${o.viewport?.width ?? 1440}`;
  const known = sessions.get(key);
  if (known && !known.isClosed()) return known;
  const context = await browser.newContext({ viewport: o.viewport ?? { width: 1440, height: 900 }, locale: 'fr-DZ', timezoneId: 'Africa/Algiers', baseURL: 'http://localhost:3010' });
  const page = await context.newPage();
  await pwExpect(async () => {
    await page.goto('/fr/login');
    await page.locator('#email').fill(a.email);
    await page.locator('#password').fill(a.password);
    await page.locator('form button[type=submit]').click();
    await pwExpect(page).toHaveURL(o.landing ?? /\/fr\/(home|onboarding|admin)/, { timeout: 45_000 });
  }).toPass({ timeout: 150_000 });
  sessions.set(key, page);
  return page;
}
