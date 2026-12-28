// Technical document of 28/12/2026 = the content of 23/12 (../2026-12-23-project-guides/content/technical.json) + the changes
// below. `set` fails when the old text is not the one expected, so a change can never land on the wrong line.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const doc = JSON.parse(readFileSync(resolve(here, '../2026-12-23-project-guides/content/technical.json'), 'utf8'));
const ch = (id) => doc.chapters.find((c) => c.id === id);
const set = (id, path, has, value) => {
  const keys = path.split('.');
  let o = ch(id);
  for (const k of keys.slice(0, -1)) o = o[k];
  const last = keys.at(-1);
  if (!String(o[last]).includes(has)) throw new Error(`${id}.${path}: expected « ${has} », found « ${String(o[last]).slice(0, 80)} »`);
  o[last] = typeof value === 'function' ? value(o[last]) : value;
};
const swap = (id, path, a, b) => set(id, path, a, (s) => s.replace(a, b));
const fig = (id, caption) => ({ type: 'figure', id, caption });

doc.intro = [
  'Djaber is one platform shared by many shops, each seeing only its own data. It gives a shop in Algeria an AI sales agent that answers its customers on Facebook Messenger and Instagram, takes cash-on-delivery orders, and brings together the catalogue, orders, delivery, customers, stock and cash, analytics and billing. A back office lets the platform team run the whole service.',
  'This document describes the version online on 28 December 2026. Statements come from the source code, the project specifications and the live configuration; the figures of chapter 1 were measured on the code.',
  'The web application, the API and the worker are built and live. The Flutter mobile application is specified and not built yet; the server already offers the routes it needs.',
];
// 1 · figures
set('figures', 'intro', '23 December', 'The size of the system, measured on the source code on 28 December 2026. Test results are those of the last full run, on 24 December.');
set('figures', 'blocks.0.rows.2.1', '49', '50');
set('figures', 'blocks.0.rows.4.1', '60', '112');
set('figures', 'blocks.0.rows.5.1', '751', '753');
set('figures', 'blocks.0.rows.7.1', '12 683', '12 805 in each of 3 languages');
set('figures', 'blocks.0.rows.8.1', '2 958', '193 files, 2 973 tests, all passing');
set('figures', 'blocks.0.rows.9.1', '99', '100 files, 918 tests');
set('figures', 'blocks.0.rows.9.2', 'Tests that call', (s) => `${s} In the last full run 916 passed, and the two others passed when run alone.`);
set('figures', 'blocks.0.rows.10.1', '83', '99');
set('figures', 'blocks.0.rows.11.1', '157', '157 files, 1 523 tests, all passing');
// 2 · architecture
const arch = ch('architecture');
arch.blocks = arch.blocks.flatMap((b) => (b.type === 'diagram' ? [fig('containers', 'The three programs, the data and the outside services.')] : [b]));
arch.blocks.splice(arch.blocks.findIndex((b) => b.id === 'containers') + 1, 0, fig('repo', 'What each application uses from the shared packages.'));
const pipe = arch.blocks.find((b) => b.type === 'table' && b.head[0] === 'Step');
const [r0, r1, limit, auth, tenant, perm, valid, idem, audit, handler] = pipe.rows;
if (limit[0] !== 'Rate limit' || idem[0] !== 'Idempotency') throw new Error('architecture: steps moved');
pipe.rows = [r0, r1, auth, limit, tenant, perm, ['Platform state', 'Legal text to accept again, minimum version of the mobile app, maintenance window, feature switched off.', '403 LEGAL_REACCEPT_REQUIRED or FEATURE_DISABLED, 426, 503'], idem, valid, audit, handler];
arch.blocks.push({ type: 'h', text: 'Modules' }, { type: 'p', text: 'The number beside a module is its count of API routes.' }, { type: 'html', id: 'modules' });
// 3 · stack
swap('stack', 'blocks.0.rows.7.2', 'Redis 7', 'Redis 7 (6 on the live server)');
// 4 · data model
const data = ch('data-model');
data.blocks = data.blocks.flatMap((b) => (b.type === 'diagram' ? [b.id === 'tenancy' ? fig('tenancy', 'How a request reaches only the data of its shop.') : fig('orders', 'The status of an order. Steps may be skipped forward.')] : [b]));
data.blocks.splice(2, 0, fig('erd', 'The main tables. An arrow goes from one record to its many.'));
// 5 · AI
swap('ai-pipeline', 'blocks.3.items.1', 'up to 8 000 characters', 'up to 12 000 characters, with saved models that can be loaded again');
swap('ai-pipeline', 'blocks.4.text', 'their keys are stored encrypted in the database.', 'a key is entered in the back office and stored encrypted, or read from the server configuration when none is stored.');
swap('ai-pipeline', 'blocks.5.items.4', 'Voice notes are transcribed by Groq Whisper, with OpenAI Whisper as fallback.', 'Voice notes are transcribed by a Whisper model, with a second one as fallback.');
const aip = ch('ai-pipeline');
const guards = aip.blocks[10].items;
if (!guards[3].startsWith('Product moderation')) throw new Error('ai: moderation line moved');
guards[3] += ' The platform’s administrators can add their own instructions to the AI reading, to say what must be refused (up to 4 000 characters).';
aip.blocks[11].rows.push(['Reminder to a customer who stopped answering', '1 by default, set in the back office (0 to 50)', 'When the reminder is sent.']);
aip.blocks.splice(13, 0, { type: 'p', text: '**Reminders.** A shop chooses none, one, two or three reminders for a customer who started an order and stopped answering: after 1 hour, 6 hours and about 23 hours, always inside Meta’s 24-hour window. They are off until the shop turns them on. The platform can charge credits, reserve them to some plans, or both.' });
aip.blocks = aip.blocks.map((b) => (b.type === 'diagram' ? fig('flow', 'From the buyer’s message to the reply.') : b));
const route = aip.blocks.findIndex((b) => b.text?.startsWith('Model routing'));
aip.blocks.splice(route + 2, 0, { type: 'h', text: 'Models on the live platform' }, { type: 'table', head: ['Task', 'Main model', 'Fallback'], rows: [['Text', 'Anthropic, Claude Sonnet 5.5', 'Groq, GPT-OSS 120B'], ['Pictures', 'Anthropic, Claude Haiku 5.5', 'Anthropic, Claude Haiku 4.5'], ['Voice', 'Groq, Whisper large v3', 'Groq, Whisper large v3 turbo']] });
aip.blocks.splice(2, 0, fig('ai', 'What the model receives, what it may do, and what is checked before sending.'));
// 6 · jobs
swap('events-jobs', 'blocks.4.rows.6.2', 'Reminds a customer who left a cart without ordering', 'Sends the reminders chosen by the shop to a customer who left an order unfinished');
swap('events-jobs', 'blocks.3.text', 'About thirty exist', 'Thirty exist');
ch('events-jobs').blocks.unshift(fig('outbox', 'From a business change to its side effects.'));
// 7 · subscription (new)
doc.chapters.splice(doc.chapters.findIndex((c) => c.id === 'events-jobs') + 1, 0, {
  id: 'subscription', title: 'Subscription, payments and credits', intro: 'A shop has one current subscription. Payments go through a hosted card page, so no card number ever reaches Djaber.',
  blocks: [fig('billing', 'Payment, renewal, and the credits of one AI reply.'), { type: 'table', head: ['Subject', 'Rule'], rows: [
    ['Plans', 'Each change of a plan creates a new version. A new price applies from the next renewal of the shops already on the plan, and they are told at once.'],
    ['Change of plan', 'A dearer plan starts at once with the unused days deducted. A cheaper one starts at the end of the period.'],
    ['Renewal', 'Invoice 7 days before, unpaid on the due day, reminder 3 days after, free plan 7 days after. The shop is never suspended and nothing is deleted: what exceeds the free plan is paused.'],
    ['Payments', 'The gateway’s signed message activates the purchase once. A job checks pending payments every 10 minutes. Transfers, CCP and cash are recorded by the finance role.'],
    ['Promo codes', 'A percentage, a fixed amount, extra credits or a longer trial. A discount is applied again at the renewals, for the number of periods set on the code.'],
    ['Credits', 'Plan credits are used first, then purchased packs, which do not expire. Every movement is a line that is never edited.'],
  ] }],
});
// 8 · integrations
set('integrations', 'blocks.0.rows.3.1', 'Whisper', 'Text replies with tools, image understanding, speech-to-text (Whisper models).');
swap('integrations', 'blocks.0.rows.3.2', 'keys stored encrypted in the database', 'keys stored encrypted or read from the server configuration,');
set('integrations', 'blocks.0.rows.4.2', '22 December 2026', (s) => s.replace('Slick-Pay (the gateway chosen on 22 December 2026) and Chargily Pay (the earlier gateway, kept)', 'Slick-Pay and Chargily Pay. The live platform uses Chargily Pay'));
swap('integrations', 'blocks.0.rows.14.2', 'or local files.', 'or local files. The live platform uses the files of the server.');
ch('integrations').blocks.push({ type: 'h', text: 'State on the live platform' }, { type: 'table', head: ['State', 'Services'], rows: [
  ['Connected', 'Messenger and Instagram, Anthropic, Groq, Chargily Pay, delivery companies, Google Sheets, e-mail (SMTP)'],
  ['Not connected yet', 'Push notifications, SMS and the captcha: the interface exists and a simulated version answers'],
  ['Waiting for the mobile app', 'Google Play and App Store purchases'],
] });
// web, quality
swap('web', 'blocks.6.text', '12 683', '12 805');
ch('web').blocks.unshift(fig('web', 'How the screens receive their data.'));
set('quality', 'blocks.0.rows.0.2', '2 958', '193 files, 2 973 tests, all passing');
set('quality', 'blocks.0.rows.1.2', '99', '100 files, 918 tests');
set('quality', 'blocks.0.rows.2.2', '157', '157 files, 1 523 tests, all passing');
set('quality', 'blocks.0.rows.3.2', '83', '99 files');
// operations
swap('operations', 'blocks.0.rows.2.1', 'Redis 7; S3-compatible object storage.', 'Redis 6; files on the server disk.');
set('operations', 'blocks.2.items.7', 'published by Vercel', 'The web app is sent to Vercel from the same version, built and put online there. Database changes are only ever made by migrations.');
set('operations', 'blocks.4.items.2', 'Backups', 'Backups: the update script takes a full database copy before every migration. The specification asks for continuous copies (recovery of the last hour, 30 days kept); they are not in place yet.');
const ops = ch('operations');
ops.blocks.splice(1, 0, fig('live', 'The live platform.'));
doc.chapters.splice(doc.chapters.findIndex((c) => c.id === 'glossary'), 0, {
  id: 'limits', title: 'Limits today, and next improvements', intro: 'State of the live platform on 28 December 2026.',
  blocks: [{ type: 'table', head: ['Subject', 'Today', 'Improvement'], rows: [
    ['One server', 'API, worker, database and files share one machine. If it stops, the service stops.', 'Move the database and the files to separate services when the number of shops grows.'],
    ['Database copies', 'A full copy before each update; no daily automatic copy was found on the server.', 'A daily copy kept outside the server, and a restore test.'],
    ['Files', 'Pictures, labels and exports are on the server disk.', 'S3-compatible storage. The code already supports it, by a setting.'],
    ['Fallback AI model for text', 'It accepts smaller requests than the main model, so it cannot take over when the shop’s context is large.', 'Choose a fallback with a larger limit, from another provider than the main model.'],
    ['Redis', 'Version 6 on the server, version 7 in development and tests.', 'Align the server with version 7.'],
    ['Mobile application', 'Specified, not built. The routes it needs exist.', 'Build with Flutter, then connect push notifications.'],
  ] }],
});
export default doc;
