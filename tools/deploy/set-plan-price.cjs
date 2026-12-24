// New price of a plan, from the server, through the SAME rule as the back office (« Offres › Modifier », `PATCH /admin/plans/:id`,
// D63): version n+1 of the plan, the shops already on it pay the new price from their next renewal and are told at once (in the
// app and by e-mail), the renewal invoice already made follows, one audit row with the reason. Nothing is written by hand: the
// script starts the application without its web server and without its jobs, and calls the plan service.
// Owner request 24/12/2026 (Starter 1 900 → 2 200 DA per month), done here because nobody signs in on the live site for the owner.
// Usage, from the repo root on the server (cd /opt/djaber/v2), the API being built (`apps/api/dist`):
//   node tools/deploy/set-plan-price.cjs <plan slug> --monthly <DA> [--yearly <DA>] --reason "<10 characters or more>"
//        shows the plan, who is on it and what the change would do — nothing is saved
//   … --yes [--admin <e-mail of a super admin>]
//        saves it; the audit row and the plan version carry that super admin (default: the oldest active super admin)
const fs = require('fs');
const path = require('path');

const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null;
};
const VALUE_FLAGS = ['monthly', 'yearly', 'reason', 'admin'];
const slug = argv.find((a, i) => !a.startsWith('--') && !VALUE_FLAGS.includes((argv[i - 1] ?? '').replace(/^--/, '')));
const YES = argv.includes('--yes');
const amount = (name) => {
  const raw = opt(name);
  if (raw === null) return undefined;
  if (!/^\d{1,8}$/.test(raw)) {
    console.error(`--${name} must be a whole number of dinars (e.g. 2200)`);
    process.exit(1);
  }
  return Number(raw);
};
const monthly = amount('monthly');
const yearly = amount('yearly');
const reason = opt('reason');
const adminEmail = opt('admin');
if (!slug || (monthly === undefined && yearly === undefined) || !reason) {
  console.error('usage (from the repo root): node tools/deploy/set-plan-price.cjs <plan slug> --monthly <DA> [--yearly <DA>] --reason "<why>" [--yes] [--admin <e-mail>]');
  process.exit(1);
}

const root = process.env.APP_DIR || process.cwd();
const api = path.join(root, 'apps/api');
if (!fs.existsSync(path.join(api, 'dist/worker/worker.module.js'))) {
  console.error('apps/api/dist not found — run it from the repo root (cd /opt/djaber/v2) after the build');
  process.exit(1);
}
process.env.SVC_NAME = 'script';
if (!process.env.LOG_LEVEL) process.env.LOG_LEVEL = 'warn';
const fromApi = (name) => require(require.resolve(name, { paths: [api] }));
fromApi('reflect-metadata');
const { NestFactory } = fromApi('@nestjs/core');
const { prisma, TenantContext, NO_LIMITS } = fromApi('@djaber/db');
const { WorkerModule } = require(path.join(api, 'dist/worker/worker.module.js'));
const { AdminBillingCatalogService } = require(path.join(api, 'dist/modules/admin-core/billing-admin.service.js'));

const da = (v) => `${new Intl.NumberFormat('fr-FR').format(v).replace(/[\u202f\u00a0]/g, ' ')} DA`;
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '—');

(async () => {
  // the modules of the application, without `WorkerRunner.start()` / `OutboxRelay.start()`: no job, no schedule, no web server
  const app = await NestFactory.createApplicationContext(WorkerModule, { logger: ['error', 'warn'] });
  // the context of an administrator's request (`TenantResolver.forAccount`): no shop, the models of every shop readable
  const asPlatform = (fn, admin) =>
    TenantContext.run({ workspaceId: '', readOnly: false, locale: admin?.locale ?? 'fr', stockMode: 'simple', suspended: false, limits: NO_LIMITS, bypass: true, ...(admin ? { userId: admin.id, platformRole: admin.platformRole, userLocale: admin.locale, emailVerified: true, totpEnabled: admin.totpEnabled } : {}) }, fn);
  try {
   await asPlatform(async () => {
    const plan = await prisma.plan.findUnique({ where: { slug } });
    if (!plan) return console.error(`No plan with the slug « ${slug} ». Plans: ${(await prisma.plan.findMany({ select: { slug: true }, orderBy: { sortOrder: 'asc' } })).map((p) => p.slug).join(', ')}`);
    const fields = { ...(monthly !== undefined ? { priceMonthly: monthly } : {}), ...(yearly !== undefined ? { priceYearly: yearly } : {}) };
    const next = { priceMonthly: monthly ?? plan.priceMonthly, priceYearly: yearly ?? plan.priceYearly };
    console.log(`plan ${plan.slug} (version ${plan.version}): ${da(plan.priceMonthly)} / month · ${da(plan.priceYearly)} / year`);
    console.log(`  →  ${da(next.priceMonthly)} / month · ${da(next.priceYearly)} / year`);
    if (next.priceMonthly === plan.priceMonthly && next.priceYearly === plan.priceYearly) return console.log('Same prices: nothing to do.');
    // the gap a typing mistake leaves: a year cheaper than two months, or dearer than twelve
    if (next.priceMonthly > 0 && (next.priceYearly < 2 * next.priceMonthly || next.priceYearly > 12 * next.priceMonthly)) {
      return console.error(`Refused: ${da(next.priceYearly)} for a year does not go with ${da(next.priceMonthly)} for a month (expected between 2 and 12 months). Give both --monthly and --yearly.`);
    }

    const subs = await prisma.subscription.findMany({ where: { planId: plan.id, status: { in: ['trial', 'active', 'dunning'] } }, include: { workspace: { select: { name: true } } }, orderBy: { currentPeriodEnd: 'asc' } });
    console.log(`\n${subs.length} shop(s) on this plan:`);
    for (const s of subs) console.log(`  ${s.status} ${s.billingCycle} · pays ${da(s.appliedPrice)} · period ends ${day(s.currentPeriodEnd)} · « ${s.workspace.name} »`);

    const where = { platformRole: 'super_admin', status: 'active', deletedAt: null };
    const admin = adminEmail ? await prisma.user.findFirst({ where: { ...where, email: adminEmail.trim().toLowerCase() } }) : await prisma.user.findFirst({ where, orderBy: { createdAt: 'asc' } });
    if (!admin) return console.error(adminEmail ? `« ${adminEmail} » is not an active super admin.` : 'No active super admin found.');
    console.log(`\nsaved in the name of the super admin ${admin.email.slice(0, 2)}…@${admin.email.split('@')[1]}`);
    const actor = { userId: admin.id, platformRole: admin.platformRole, ip: null, userAgent: 'tools/deploy/set-plan-price.cjs' };
    const catalog = app.get(AdminBillingCatalogService, { strict: false });

    const dry = await asPlatform(() => catalog.updatePlan(plan.id, { ...fields, dryRun: true }, actor), admin);
    console.log(`\nwhat it does: ${dry.impact.subscribers} shop(s) on the plan; first renewal at the new price: ${day(dry.impact.priceChangeAt)}; shops told at once: ${dry.impact.emailDueBy ? 'yes' : 'no'}`);
    if (!YES) return console.log('\nNothing saved. Add --yes to save it.');

    const done = await asPlatform(() => catalog.updatePlan(plan.id, { ...fields, reason }, actor), admin);
    const after = await prisma.plan.findUnique({ where: { id: plan.id } });
    // the notices leave through the outbox (the worker writes the notification and its e-mail)
    const told = await prisma.outbox.count({ where: { topic: 'notification', key: { endsWith: `:price:${plan.id}:${after.version}` } } }).catch(() => null);
    console.log(`\nSAVED: plan ${after.slug} version ${after.version}: ${da(after.priceMonthly)} / month · ${da(after.priceYearly)} / year (${done.impact.subscribers} shop(s) on it${told === null ? '' : `, ${told} notice(s) on their way`}).`);
   });
  } finally {
    await app.close().catch(() => undefined);
  }
})()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((err) => {
    console.error(String(err?.stack ?? err).slice(0, 1500));
    process.exit(1);
  });
