// Workflow test kit, server lane (see apps/web/e2e-workflow/support/kit.ts for the browser lane and the meaning of each
// field). One case = one row of the matrix, written to `.local/qa/workflow-results/<ID>.attempt<N>.json` whatever the
// outcome. Every failure is run a second time (`jest.retryTimes(1)` below) before it counts.
//
//   wfCase({ id: 'AIS-001', area: 'ai', kind: 'bug', point: 'row 45', title: '…', factors: {…}, steps: ['…'], expected: '…', spec: '…' },
//     async (rec) => {
//       …                                   // scripted conversation through the real reply path
//       rec.seen(`recap: « ${text} »`);     // write what the customer received BEFORE asserting
//       rec.attach('conversation', lines);  // docs/audit/…/transcripts/AIS-001--conversation.txt
//       expect(text).not.toContain('…');
//     });
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '../../../..');
const RESULT_DIR = resolve(ROOT, process.env.WF_RESULT_DIR || '.local/qa/workflow-results'); // another campaign: WF_RESULT_DIR / WF_REPORT_DIR, like the browser lane
const TRANSCRIPT_DIR = resolve(ROOT, process.env.WF_REPORT_DIR || 'docs/audit/2026-12-20-workflow-test', 'transcripts');
mkdirSync(RESULT_DIR, { recursive: true });
mkdirSync(TRANSCRIPT_DIR, { recursive: true });

jest.retryTimes(1);

export type CaseKind = 'bug' | 'works' | 'question' | 'baseline' | 'workflow';
export type CaseMeta = { id: string; area: string; kind: CaseKind; title: string; point?: string; factors: Record<string, string>; steps: string[]; expected: string; spec: string };
export type Recorder = {
  /** One line of what the app sent / stored. Call it before the assertions. */
  seen: (text: string) => void;
  /** Free remark for the report. */
  note: (text: string) => void;
  /** The case could not be run to the end for a reason that is not a product defect. */
  blocked: (reason: string) => void;
  /** Saves a text (the conversation as the customer saw it…) next to the report; listed with the screenshots. */
  attach: (label: string, text: string) => void;
};

const tries = new Map<string, number>();

export function wfCase(meta: CaseMeta, run: (rec: Recorder) => Promise<void>): void {
  // Owner's decision 20/12: only what EXISTS in the platform is tested; « baseline » cases (new requests) run on demand.
  if (meta.kind === 'baseline' && process.env.WF_BASELINE !== '1') return;
  it(`${meta.id} · ${meta.title}`, async () => {
    const attempt = (tries.get(meta.id) ?? 0) + 1;
    tries.set(meta.id, attempt);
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
      attach: (label, text) => {
        const file = `${meta.id}--${label}.txt`;
        writeFileSync(resolve(TRANSCRIPT_DIR, file), text);
        if (!shots.includes(`../transcripts/${file}`)) shots.push(`../transcripts/${file}`);
      },
    };
    const started = Date.now();
    let error: string | null = null;
    try {
      await run(rec);
    } catch (e) {
      // eslint-disable-next-line no-control-regex
      error = (e instanceof Error ? e.message : String(e)).replace(/\u001b\[[0-9;]*m/g, '').trim().slice(0, 1500);
      throw e;
    } finally {
      const row = { ...meta, lane: 'server', attempt, passed: error === null, blocked, error, seen, notes, shots, ms: Date.now() - started, at: new Date().toISOString(), file: `apps/api/test/workflow/${(expect.getState().testPath ?? '').replace(/\\/g, '/').split('/').pop()}` };
      writeFileSync(resolve(RESULT_DIR, `${meta.id}.attempt${attempt}.json`), JSON.stringify(row, null, 1));
    }
  });
}
