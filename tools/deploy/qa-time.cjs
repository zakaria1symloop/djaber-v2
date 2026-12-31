// QA only, TEST SHOPS only (direction's list 03/12, part B, blocked 06/12): moves the dates a night job reads so that a test of several
// days runs in one session, then puts them back. Never touches the code's timings (every merchant keeps 7 days / J0 / J+3 / J+7).
//   renewal <j-7|j0|j+3>  the paid subscription's end date ⇒ the night job `sched-dunning` sees that stage (then run it at once:
//                         Super admin › Tâches & santé › scheduler › Actions › « Lancer maintenant… » › sched-dunning)
//   expire-invite <email> the pending invitation of that e-mail is expired (as after 7 days)
//   restore               the end date before the first move, the subscription back to « active » with no renewal stage, the renewal
//                         invoices made during the test voided
//   status                what the shop has now (subscription, open renewal invoices, pending invitations)
//   window-close <id>     a conversation (or the conversation of an order) of a test shop: the customer's last message is moved to 25 h
//                         ago, so Djaber sees Meta's 24 h window as closed (review after delivery E4: marked « Livrée » now ⇒ the
//                         question waits for the customer's next message). The next customer message puts the window back by itself.
//                         Djaber only sends less: Meta's real window is not changed.
//   cart-silence <id>     a conversation of a test shop whose order recap waits for the customer (PV-04 point 7, Houssem 31/12): the
//                         customer's last message, the page's last message, the recap and the system texts of the conversation are moved
//                         61 min back, so the job `sched-cart-reminder` (every 5 min) sends the first reminder « after 1 h » at its next run.
//                         Meta's real 24 h window is not changed (the customer wrote 61 min ago). Several runs ⇒ the later reminders
//                         (6 h, before 24 h) are not reached: they need more than 3 h, the first one's window.
// Usage, from the repo root on the server (cd /opt/djaber/v2):
//   node ~/qa-time.cjs status <shop words…>
//   node ~/qa-time.cjs renewal j-7 <shop words…> [--yes]
//   node ~/qa-time.cjs expire-invite someone@example.com <shop words…> [--yes]
//   node ~/qa-time.cjs restore <shop words…> [--yes]
//   node ~/qa-time.cjs window-close <conversation or order id> [--yes]
//   node ~/qa-time.cjs cart-silence <conversation id> [--yes]
// Without --yes nothing changes: it says what would be done. Only the shops of QA_SHOPS (default « over 9000 » and « test's shop H-07 »)
// are accepted; every change is written in the audit log (action qa.time_shift / qa.invite_expired / qa.time_restore).
const fs = require('fs');
const path = require('path');

const DAY = 86_400_000;
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const YES = process.argv.includes('--yes');
const [cmd, ...rest] = args;
const usage = () => {
  console.error('usage (from the repo root): node ~/qa-time.cjs status|renewal <j-7|j0|j+3>|expire-invite <email>|restore <shop words…> [--yes]');
  console.error('                         node ~/qa-time.cjs window-close <conversation or order id> [--yes]');
  console.error('                         node ~/qa-time.cjs cart-silence <conversation id> [--yes]');
  process.exit(1);
};
if (!cmd) usage();
const step = cmd === 'renewal' ? rest.shift() : null;
const email = cmd === 'expire-invite' ? (rest.shift() ?? '').trim().toLowerCase() : null;
const BY_ID = ['window-close', 'cart-silence'];
const targetId = BY_ID.includes(cmd) ? (rest.shift() ?? '').trim().toLowerCase() : null;
if (cmd === 'renewal' && !['j-7', 'j0', 'j+3'].includes(step ?? '')) usage();
if (cmd === 'expire-invite' && !/^[^@\s]+@[^@\s]+$/.test(email ?? '')) usage();
if (BY_ID.includes(cmd) && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(targetId ?? '')) usage();
if (!['status', 'renewal', 'expire-invite', 'restore', ...BY_ID].includes(cmd)) usage();
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const terms = rest.map(norm).filter(Boolean);
if (!terms.length && !BY_ID.includes(cmd)) usage();
const ALLOWED = (process.env.QA_SHOPS || "over 9000|test's shop H-07").split('|').map(norm).filter(Boolean);

const root = process.env.APP_DIR || process.cwd();
const envFile = [path.join(root, '.env'), path.join(root, 'apps/api/.env')].find((f) => fs.existsSync(f));
const line = envFile && fs.readFileSync(envFile, 'utf8').split(/\r?\n/).find((l) => /^\s*DATABASE_URL\s*=/.test(l));
if (!line) {
  console.error('DATABASE_URL not found in .env — run it from the repo root (cd /opt/djaber/v2)');
  process.exit(1);
}
const url = line.replace(/^\s*DATABASE_URL\s*=\s*/, '').replace(/^["']|["']$/g, '');
const { PrismaClient } = require(require.resolve('@prisma/client', { paths: [path.join(root, 'packages/db')] }));
const db = new PrismaClient({ datasources: { db: { url } } });
const day = (d) => (d ? new Date(d).toLocaleString('fr-FR', { timeZone: 'Africa/Algiers', dateStyle: 'short', timeStyle: 'short' }) : '—');
const LIVE = ['active', 'dunning', 'trial'];

async function shop() {
  const all = await db.workspace.findMany({ where: { deletedAt: null }, select: { id: true, name: true, slug: true, owner: { select: { email: true } } } });
  const hits = all.filter((w) => terms.every((t) => norm([w.name, w.slug, w.owner?.email].join(' ')).includes(t)));
  if (hits.length !== 1) {
    console.log(hits.length ? `${hits.length} shops match: ${hits.map((w) => w.name).join(', ')} — add a word so only one is left.` : `No shop matches « ${rest.join(' ')} ».`);
    return null;
  }
  const w = hits[0];
  if (!ALLOWED.includes(norm(w.name))) {
    console.log(`« ${w.name} » is not a QA test shop (allowed: ${(process.env.QA_SHOPS || "over 9000|test's shop H-07").split('|').join(', ')}). Nothing changed.`);
    return null;
  }
  return w;
}
const subOf = (w) => db.subscription.findFirst({ where: { workspaceId: w.id, status: { in: LIVE } }, orderBy: { createdAt: 'desc' }, include: { plan: { select: { slug: true } } } });
const openInvoices = (subId) => db.invoice.findMany({ where: { subscriptionId: subId, kind: 'subscription', status: { in: ['upcoming', 'unpaid'] } }, orderBy: { createdAt: 'asc' }, select: { id: true, number: true, status: true, amount: true, dunningStage: true, createdAt: true } });

async function status(w) {
  const s = await subOf(w);
  console.log(`${w.name} (owner ${w.owner?.email ?? '—'})`);
  if (!s) return console.log('  no current subscription');
  console.log(`  subscription: ${s.plan.slug} · ${s.billingCycle} · status ${s.status} · provider ${s.provider} · stage ${s.dunningStage ?? '—'} · cancel at period end ${s.cancelAtPeriodEnd ? 'yes' : 'no'}`);
  console.log(`  period: ${day(s.currentPeriodStart)} → ${day(s.currentPeriodEnd)}`);
  if (s.billingCycle === 'none' || s.provider === 'none') console.log('  ⚠ the night job sched-dunning skips this subscription (free plan or no payment provider)');
  for (const i of await openInvoices(s.id)) console.log(`  open renewal invoice ${i.number}: ${i.status} · ${i.amount} DA · stage ${i.dunningStage ?? '—'} · made ${day(i.createdAt)}`);
  const inv = await db.invitation.findMany({ where: { workspaceId: w.id, acceptedAt: null, revokedAt: null }, orderBy: { createdAt: 'desc' }, take: 10, select: { email: true, role: true, expiresAt: true } });
  for (const i of inv) console.log(`  pending invitation ${i.email} (${i.role}): ${i.expiresAt < new Date() ? 'EXPIRED' : 'expires'} ${day(i.expiresAt)}`);
  const members = await db.membership.count({ where: { workspaceId: w.id } });
  console.log(`  members: ${members}`);
}

async function renewal(w) {
  const s = await subOf(w);
  if (!s) return console.log('No current subscription: nothing to move.');
  if (s.billingCycle === 'none' || s.provider === 'none') return console.log(`The subscription is ${s.plan.slug} with provider ${s.provider}: the night job sched-dunning never handles it. Nothing changed.`);
  const now = Date.now();
  const target = new Date(step === 'j-7' ? now + 6 * DAY : step === 'j0' ? now - 5 * 60_000 : now - 3 * DAY - 5 * 60_000);
  if (target.getTime() <= now - 6 * DAY) return console.log('Refused: 7 days or more after the end, the night job would end the plan.');
  console.log(`${w.name}: end of period ${day(s.currentPeriodEnd)} → ${day(target)} (${step.toUpperCase()}).`);
  if (!YES) return console.log('Run again with --yes to do it.');
  await db.$transaction(async (tx) => {
    await tx.subscription.update({ where: { id: s.id }, data: { currentPeriodEnd: target } });
    await tx.auditLog.create({ data: { workspaceId: w.id, actorType: 'system', action: 'qa.time_shift', entity: 'Subscription', entityId: s.id, before: { currentPeriodEnd: s.currentPeriodEnd.toISOString(), status: s.status, dunningStage: s.dunningStage }, after: { currentPeriodEnd: target.toISOString(), step, via: 'tools/deploy/qa-time.cjs' }, reason: 'QA test shop: renewal stages tested in one session (direction list 03/12 part B point 3)' } });
  });
  console.log('DONE. Now: Super admin › Tâches & santé › « scheduler » › Actions › « Lancer maintenant… » › sched-dunning. Then check the shop.');
}

async function expireInvite(w) {
  const inv = await db.invitation.findFirst({ where: { workspaceId: w.id, email: { equals: email, mode: 'insensitive' }, acceptedAt: null, revokedAt: null }, orderBy: { createdAt: 'desc' } });
  if (!inv) return console.log(`No pending invitation for ${email} in ${w.name}: send it from Équipe first.`);
  const past = new Date(Date.now() - 60 * 60_000);
  console.log(`${w.name}: invitation of ${email} expires ${day(inv.expiresAt)} → ${day(past)} (expired).`);
  if (!YES) return console.log('Run again with --yes to do it.');
  await db.$transaction(async (tx) => {
    await tx.invitation.update({ where: { id: inv.id }, data: { expiresAt: past } });
    await tx.auditLog.create({ data: { workspaceId: w.id, actorType: 'system', action: 'qa.invite_expired', entity: 'Invitation', entityId: inv.id, before: { expiresAt: inv.expiresAt.toISOString() }, after: { expiresAt: past.toISOString(), via: 'tools/deploy/qa-time.cjs' }, reason: 'QA test shop: expired invitation tested at once (direction list 03/12 part B point 4.2)' } });
  });
  console.log('DONE. Reload the Équipe page of the shop.');
}

async function restore(w) {
  const s = await subOf(w);
  if (!s) return console.log('No current subscription.');
  const shifts = await db.auditLog.findMany({ where: { entityId: s.id, action: { in: ['qa.time_shift', 'qa.time_restore'] } }, orderBy: { at: 'asc' } });
  const lastRestore = shifts.filter((r) => r.action === 'qa.time_restore').pop();
  const first = shifts.find((r) => r.action === 'qa.time_shift' && (!lastRestore || r.at > lastRestore.at));
  if (!first) return console.log('No date moved by this script since the last restore: nothing to put back.');
  const back = new Date(first.before.currentPeriodEnd);
  const made = (await openInvoices(s.id)).filter((i) => i.createdAt >= first.at);
  console.log(`${w.name}: end of period ${day(s.currentPeriodEnd)} → ${day(back)}; status ${s.status} → active; stage ${s.dunningStage ?? '—'} → none; renewal invoices made during the test voided: ${made.map((i) => i.number).join(', ') || 'none'}.`);
  if (!YES) return console.log('Run again with --yes to do it.');
  await db.$transaction(async (tx) => {
    for (const i of made) await tx.invoice.update({ where: { id: i.id }, data: { status: 'void' } });
    await tx.subscription.update({ where: { id: s.id }, data: { currentPeriodEnd: back, status: s.status === 'dunning' ? 'active' : s.status, dunningStage: null } });
    await tx.auditLog.create({ data: { workspaceId: w.id, actorType: 'system', action: 'qa.time_restore', entity: 'Subscription', entityId: s.id, before: { currentPeriodEnd: s.currentPeriodEnd.toISOString(), status: s.status, dunningStage: s.dunningStage }, after: { currentPeriodEnd: back.toISOString(), voided: made.map((i) => i.number), via: 'tools/deploy/qa-time.cjs' }, reason: 'QA test shop: dates put back after the one-session renewal test' } });
  });
  console.log('DONE: the shop is back to its normal dates.');
}

async function windowClose() {
  const order = await db.order.findFirst({ where: { id: targetId }, select: { number: true, conversationId: true } });
  const convId = order ? order.conversationId : targetId;
  if (order && !convId) return console.log(`Order #${order.number} has no conversation (made by hand or imported): nothing to move.`);
  const c = await db.conversation.findFirst({ where: { id: convId, deletedAt: null }, select: { id: true, workspaceId: true, lastCustomerMessageAt: true, client: { select: { name: true } }, workspace: { select: { name: true } } } });
  if (!c) return console.log(`No conversation or order with the id ${targetId}.`);
  if (!ALLOWED.includes(norm(c.workspace.name))) return console.log(`« ${c.workspace.name} » is not a QA test shop (allowed: ${(process.env.QA_SHOPS || "over 9000|test's shop H-07").split('|').join(', ')}). Nothing changed.`);
  const past = new Date(Date.now() - 25 * 3_600_000);
  console.log(`${c.workspace.name} · conversation of ${c.client?.name ?? 'the customer'}${order ? ` (order #${order.number})` : ''}: customer's last message ${day(c.lastCustomerMessageAt)} → ${day(past)} (window closed for Djaber).`);
  if (!YES) return console.log('Run again with --yes to do it.');
  await db.$transaction(async (tx) => {
    await tx.conversation.update({ where: { id: c.id }, data: { lastCustomerMessageAt: past } });
    await tx.auditLog.create({ data: { workspaceId: c.workspaceId, actorType: 'system', action: 'qa.window_closed', entity: 'Conversation', entityId: c.id, before: { lastCustomerMessageAt: c.lastCustomerMessageAt?.toISOString() ?? null }, after: { lastCustomerMessageAt: past.toISOString(), via: 'tools/deploy/qa-time.cjs' }, reason: 'QA test shop: customer silent > 24 h tested at once (review after delivery, test E4)' } });
  });
  console.log('DONE. Now mark the order « Livrée » in Djaber: no question goes out. Then the customer writes on Messenger: the agent answers, then the question with the 5 buttons.');
}

/** PV-04 point 7: the customer silent for 61 min after the recap ⇒ the first cart reminder at the next run of sched-cart-reminder. */
async function cartSilence() {
  const c = await db.conversation.findFirst({ where: { id: targetId, deletedAt: null }, select: { id: true, workspaceId: true, status: true, aiPaused: true, context: true, lastCustomerMessageAt: true, lastMessageAt: true, client: { select: { name: true } }, workspace: { select: { name: true } }, channel: { select: { status: true } } } });
  if (!c) return console.log(`No conversation with the id ${targetId}.`);
  if (!ALLOWED.includes(norm(c.workspace.name))) return console.log(`« ${c.workspace.name} » is not a QA test shop (allowed: ${(process.env.QA_SHOPS || "over 9000|test's shop H-07").split('|').join(', ')}). Nothing changed.`);
  const ctx = c.context && typeof c.context === 'object' ? c.context : {};
  const cart = ctx.cart && typeof ctx.cart === 'object' ? ctx.cart : null;
  const last = c.lastCustomerMessageAt ? c.lastCustomerMessageAt.getTime() : NaN;
  const shown = cart && typeof cart.recapShownAt === 'string' ? Date.parse(cart.recapShownAt) : NaN;
  // the job's own conditions (cart-reminder.service.ts cartReminderKey + its query), said before anything moves
  const why = [
    !(cart && Number(cart.items) > 0) && 'no product in the cart',
    cart && cart.orderId && 'the order is already placed',
    !Number.isFinite(shown) && 'the AI has not shown the order recap',
    Number.isFinite(shown) && Number.isFinite(last) && shown < last && 'the customer wrote after the recap (the recap must be the last step)',
    !(c.lastMessageAt && c.lastMessageAt.getTime() > last) && 'the customer wrote last (the page must answer last)',
    c.status !== 'active' && `the conversation is « ${c.status} »`,
    c.aiPaused && 'the AI is paused in this conversation',
    c.channel && c.channel.status !== 'active' && 'the page is not connected',
  ].filter(Boolean);
  if (why.length) return console.log(`${c.workspace.name} · conversation of ${c.client?.name ?? 'the customer'}: no reminder can go out — ${why.join('; ')}. Nothing changed.`);
  const MIN = 61 * 60_000;
  const back = (iso) => new Date(Date.parse(iso) - MIN).toISOString();
  const texts = ctx.lastSystemTextAt && typeof ctx.lastSystemTextAt === 'object' ? ctx.lastSystemTextAt : {};
  const nextCtx = { ...ctx, cart: { ...cart, recapShownAt: back(cart.recapShownAt) }, lastSystemTextAt: Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, Number.isFinite(Date.parse(v)) ? back(v) : v])) };
  const lastCustomer = new Date(last - MIN);
  const lastMessage = new Date(c.lastMessageAt.getTime() - MIN);
  console.log(`${c.workspace.name} · conversation of ${c.client?.name ?? 'the customer'}: moved 61 min back — customer's last message ${day(c.lastCustomerMessageAt)} → ${day(lastCustomer)}, page's last message ${day(c.lastMessageAt)} → ${day(lastMessage)}, recap ${day(cart.recapShownAt)} → ${day(nextCtx.cart.recapShownAt)}.`);
  if (!YES) return console.log('Run again with --yes to do it.');
  await db.$transaction(async (tx) => {
    await tx.conversation.update({ where: { id: c.id }, data: { lastCustomerMessageAt: lastCustomer, lastMessageAt: lastMessage, context: nextCtx } });
    await tx.auditLog.create({ data: { workspaceId: c.workspaceId, actorType: 'system', action: 'qa.cart_silence', entity: 'Conversation', entityId: c.id, before: { lastCustomerMessageAt: c.lastCustomerMessageAt.toISOString(), lastMessageAt: c.lastMessageAt.toISOString(), recapShownAt: cart.recapShownAt }, after: { lastCustomerMessageAt: lastCustomer.toISOString(), lastMessageAt: lastMessage.toISOString(), recapShownAt: nextCtx.cart.recapShownAt, via: 'tools/deploy/qa-time.cjs' }, reason: 'QA test shop: customer silent 1 h after the recap, cart reminder tested at once (PV-04 point 7)' } });
  });
  console.log('DONE. Within 5 minutes (job sched-cart-reminder) the first reminder arrives in Messenger — if reminders are on in Super admin and the shop chose them in Options.');
}

(async () => {
  if (cmd === 'window-close') return windowClose();
  if (cmd === 'cart-silence') return cartSilence();
  const w = await shop();
  if (!w) return;
  if (cmd === 'status') return status(w);
  if (cmd === 'renewal') return renewal(w);
  if (cmd === 'expire-invite') return expireInvite(w);
  return restore(w);
})()
  .catch((e) => {
    console.error('Failed:', e.message);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
