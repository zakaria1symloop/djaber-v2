// Super admin test 22/12 — the product defects of the billing desk (docs/audit/2026-12-22-admin-test):
// PLN-005 a limit lowered below what a shop holds ⇒ `PLAN_LIMIT_GRANDFATHERED` for every resource (04 §14, AT-BIL-08),
// in the reader's words; SUB-006 the manual payment replays its stored answer on the same `Idempotency-Key`
// (api-contract §1.7); SUB-014 the accounting export needs `admin.billing.write` (01-nest-module-map §3.2).
import { randomUUID } from 'node:crypto';
import { rawPrisma as db } from '@djaber/db';
import { asOwner, asPlatform } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { createProduct, productBody } from '../support/m2';
import { forbidNetwork } from '../support/m3';
import { agents, makePaid, members } from '../support/m9';

let app: TestApp;
let net: ReturnType<typeof forbidNetwork>;
beforeAll(async () => {
  app = await createTestApp();
  net = forbidNetwork();
});
// global catalogue rows created here are removed so the seed counts of other suites stay exact (same test database)
const createdPlans: string[] = [];
afterAll(async () => {
  await db.subscription.deleteMany({ where: { plan: { slug: { in: createdPlans } } } });
  await db.planVersion.deleteMany({ where: { plan: { slug: { in: createdPlans } } } });
  await db.plan.deleteMany({ where: { slug: { in: createdPlans } } });
  net.restore();
  await app.close();
});

const REASON = 'Geste commercial validé par la direction';
const planBody = (slug: string) => (createdPlans.push(slug), { slug, name: { fr: `Plan ${slug}`, ar: 'خطة', en: `Plan ${slug}` }, priceMonthly: 2900, priceYearly: 29000, maxPages: 3, maxAgents: 3, maxProducts: 800, maxConversationsPerMonth: 3000, maxMembers: 4, monthlyCredits: 2500, features: ['voice_notes', 'instagram'] });
const unpaidInvoice = async (amount: number) => {
  const owner = await asOwner(app);
  await makePaid(app, owner.workspaceId, 'starter');
  const sub = await db.subscription.findFirstOrThrow({ where: { workspaceId: owner.workspaceId, status: 'active', billingCycle: 'monthly' } });
  const inv = await db.invoice.create({ data: { workspaceId: owner.workspaceId, number: `T-${randomUUID().slice(0, 8)}`, kind: 'subscription', status: 'unpaid', amount, lines: [], subscriptionId: sub.id } });
  return { owner, inv };
};

describe('PLN-005 — a plan limit lowered below what a shop already holds', () => {
  it('one more product, variant, member or agent ⇒ 403 PLAN_LIMIT_GRANDFATHERED { resource, limit, current }; nothing is removed; the sentence names the resource in the reader’s language; at the limit ⇒ PLAN_LIMIT', async () => {
    const sa = await asPlatform(app);
    const slug = `l-${randomUUID().slice(0, 6)}`;
    const plan = (await sa.post('/admin/plans', planBody(slug)).expect(201)).body.data;
    const owner = await asOwner(app, slug);
    const first = await createProduct(owner);
    await createProduct(owner);
    await members(owner.workspaceId, 2); // the owner + 2
    const three = await agents(owner.workspaceId, 3);
    const waiting = three[2]!; // paused by the plan: holds no slot, « Reprendre » asks for one
    await db.agent.update({ where: { id: waiting.id }, data: { status: 'paused', isActive: false, pausedReason: 'plan' } });

    // the dry run names each limit that puts the shop above it (the editor has one label per name)
    const lower = { maxProducts: 1, maxMembers: 2, maxAgents: 1 };
    const dry = (await sa.patch(`/admin/plans/${plan.id}`, { ...lower, dryRun: true }).expect(200)).body.data;
    expect(dry.impact.overLimit).toEqual([{ limit: 'agents', count: 1 }, { limit: 'products', count: 1 }, { limit: 'members', count: 1 }]);
    await sa.patch(`/admin/plans/${plan.id}`, { ...lower, reason: REASON }).expect(200);

    // products: creation and a new variant
    const refusal = async (lang: string) => (await owner.post('/products', productBody()).set('Accept-Language', lang).expect(403)).body.error;
    const fr = await refusal('fr');
    expect(fr).toMatchObject({ code: 'PLAN_LIMIT_GRANDFATHERED', params: { resource: 'products', limit: 1, current: 2 } });
    expect(fr.message).toBe("Vous dépassez la nouvelle limite (2/1 produits) : ajout impossible, l'existant est conservé.");
    const ar = (await refusal('ar')).message as string;
    expect(ar).toContain('2/1 منتجات');
    expect(ar).not.toMatch(/products/);
    expect((await refusal('en')).message).toContain('2/1 products');
    expect((await owner.post(`/products/${first.id}/variants`, { name: 'S', price: 100 }).expect(403)).body.error).toMatchObject({ code: 'PLAN_LIMIT_GRANDFATHERED', params: { resource: 'products', limit: 1, current: 2 } });

    // members: an invitation
    const invite = (await owner.post('/workspace/invitations', { email: `inv-${randomUUID().slice(0, 8)}@test.dz`, role: 'operator' }).set('Accept-Language', 'fr').expect(403)).body.error;
    expect(invite).toMatchObject({ code: 'PLAN_LIMIT_GRANDFATHERED', params: { resource: 'members', limit: 2, current: 3 } });
    expect(invite.message).toContain('3/2 membres');

    // agents: the one paused by the plan cannot come back
    const resume = (await owner.post(`/agents/${waiting.id}/resume`, {}).set('Accept-Language', 'fr').expect(403)).body.error;
    expect(resume).toMatchObject({ code: 'PLAN_LIMIT_GRANDFATHERED', params: { resource: 'agents', limit: 1, current: 2 } });
    expect(resume.message).toContain('2/1 agents');

    // nothing the shop had was removed or paused (04 §14: existing resources untouched)
    expect(await db.product.count({ where: { workspaceId: owner.workspaceId, deletedAt: null } })).toBe(2);
    expect(await db.membership.count({ where: { workspaceId: owner.workspaceId } })).toBe(3);
    expect(await db.agent.count({ where: { workspaceId: owner.workspaceId, status: 'active' } })).toBe(2);

    // exactly at the limit, the plain refusal
    await sa.patch(`/admin/plans/${plan.id}`, { maxProducts: 2, reason: REASON }).expect(200);
    const at = (await owner.post('/products', productBody()).set('Accept-Language', 'fr').expect(403)).body.error;
    expect(at).toMatchObject({ code: 'PLAN_LIMIT', params: { resource: 'products', limit: 2, current: 2 } });
    expect(at.message).toBe('Limite du plan atteinte (2/2 produits).');
  });
});

describe('SUB-006 — `Idempotency-Key` on the manual payment and the credit moves (api-contract §1.7)', () => {
  it('the same key answers the stored payment again (`Idempotent-Replayed`, the partial warning included) and records nothing; another body ⇒ 422 IDEMPOTENCY_MISMATCH; without a key each call is a payment', async () => {
    const fin = await asPlatform(app, 'finance');
    const { owner, inv } = await unpaidInvoice(1900);
    const payments = () => db.billingPayment.count({ where: { workspaceId: owner.workspaceId, provider: 'manual' } });
    const url = `/admin/invoices/${inv.id}/mark-paid`;
    const partial = { method: 'manual_ccp', amount: 900, reference: 'CCP-IDEM-1', paidAt: '2026-10-05', reason: REASON };
    const key = randomUUID();
    const first = await fin.post(url, partial).set('Idempotency-Key', key).expect(200);
    expect(first.headers['idempotent-replayed']).toBeUndefined();
    expect(first.body.data).toMatchObject({ remaining: 1000, paymentId: expect.any(String) });
    expect(first.body.meta.warnings).toEqual([expect.objectContaining({ code: 'INVOICE_PARTIAL_PAYMENT', params: { remaining: 1000 } })]);
    const replay = await fin.post(url, partial).set('Idempotency-Key', key).expect(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual(first.body);
    expect(await payments()).toBe(1);
    expect(await db.auditLog.count({ where: { action: 'invoice.mark_paid', entityId: inv.id } })).toBe(1); // a replay writes no audit line
    // the same key with another amount is not a retry
    expect((await fin.post(url, { ...partial, amount: 901 }).set('Idempotency-Key', key).expect(422)).body.error.code).toBe('IDEMPOTENCY_MISMATCH');
    expect(await payments()).toBe(1);

    // the payment that settles the invoice, sent twice with its key: once paid, the retry reads « paid » — not « trop perçu »
    const rest = { ...partial, amount: 1000, reference: 'CCP-IDEM-2' };
    const settleKey = randomUUID();
    const settled = await fin.post(url, rest).set('Idempotency-Key', settleKey).expect(200);
    expect(settled.body.data).toMatchObject({ remaining: 0, invoice: { status: 'paid' } });
    const again = await fin.post(url, rest).set('Idempotency-Key', settleKey).expect(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body).toEqual(settled.body);
    expect(await payments()).toBe(2);
    // without a key the same body is a new attempt, judged as such: the invoice is paid ⇒ 409 CONFLICT
    expect((await fin.post(url, rest).expect(409)).body.error.code).toBe('CONFLICT');
    expect(await payments()).toBe(2);
  });

  it('the same manual payment fired twice at once with one key (double click): one runs, the other answers 409 CONFLICT or the stored answer — one payment, one audit line, then the key replays', async () => {
    const fin = await asPlatform(app, 'finance');
    const { owner, inv } = await unpaidInvoice(1900);
    const url = `/admin/invoices/${inv.id}/mark-paid`;
    const body = { method: 'manual_cash', amount: 1900, reference: 'CASH-IDEM-PAIR', paidAt: '2026-10-05', reason: REASON };
    const key = randomUUID();
    const pair = await Promise.all([fin.post(url, body).set('Idempotency-Key', key), fin.post(url, body).set('Idempotency-Key', key)]);
    const ran = pair.filter((r) => r.status === 200 && r.headers['idempotent-replayed'] !== 'true');
    const other = pair.filter((r) => !ran.includes(r));
    expect(ran).toHaveLength(1);
    expect(other).toHaveLength(1);
    // the second met the first still running (409, the client retries — 01-nest-module-map §3.3) or already answered (replay)
    if (other[0]!.status === 409) expect(other[0]!.body.error.code).toBe('CONFLICT');
    else expect([other[0]!.status, other[0]!.headers['idempotent-replayed'], other[0]!.body]).toEqual([200, 'true', ran[0]!.body]);
    expect(await db.billingPayment.count({ where: { workspaceId: owner.workspaceId, provider: 'manual' } })).toBe(1);
    expect(await db.auditLog.count({ where: { action: 'invoice.mark_paid', entityId: inv.id } })).toBe(1);
    // the retry after the conflict reads the stored answer, and still writes nothing
    const retry = await fin.post(url, body).set('Idempotency-Key', key).expect(200);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.body).toEqual(ran[0]!.body);
    expect(await db.billingPayment.count({ where: { workspaceId: owner.workspaceId, provider: 'manual' } })).toBe(1);
    expect(await db.auditLog.count({ where: { action: 'invoice.mark_paid', entityId: inv.id } })).toBe(1);
  });

  it('a credit grant and a credit removal sent twice with their key move the credits once', async () => {
    const fin = await asPlatform(app, 'finance');
    const owner = await asOwner(app);
    const ledger = () => db.creditLedger.count({ where: { workspaceId: owner.workspaceId } });
    const grantKey = randomUUID();
    const grant = await fin.post(`/admin/workspaces/${owner.workspaceId}/credits`, { credits: 120, reason: REASON }).set('Idempotency-Key', grantKey).expect(200);
    const granted = await ledger();
    const grantAgain = await fin.post(`/admin/workspaces/${owner.workspaceId}/credits`, { credits: 120, reason: REASON }).set('Idempotency-Key', grantKey).expect(200);
    expect(grantAgain.headers['idempotent-replayed']).toBe('true');
    expect(grantAgain.body).toEqual(grant.body);
    expect(grantAgain.body.data.ledgerEntryId).toEqual(expect.any(String));
    expect(await ledger()).toBe(granted); // the retry wrote no second line
    const removeKey = randomUUID();
    const remove = await fin.post(`/admin/workspaces/${owner.workspaceId}/credits/remove`, { credits: 20, reason: REASON }).set('Idempotency-Key', removeKey).expect(200);
    const removed = await ledger();
    expect(removed).toBeGreaterThan(granted);
    const removeAgain = await fin.post(`/admin/workspaces/${owner.workspaceId}/credits/remove`, { credits: 20, reason: REASON }).set('Idempotency-Key', removeKey).expect(200);
    expect(removeAgain.headers['idempotent-replayed']).toBe('true');
    expect(removeAgain.body).toEqual(remove.body);
    expect(await ledger()).toBe(removed);
    expect(removeAgain.body.data.balance.total).toBe(grant.body.data.balance.total - 20);
  });
});

describe('SUB-014 — the accounting export is a finance write (01-nest-module-map §3.2)', () => {
  const EXPORT = '/admin/invoices/export?from=2026-01-01&to=2026-12-31';

  it.each(['support', 'moderator', 'read'])('%s reads the invoices and is refused the export: 403 FORBIDDEN, no job', async (role) => {
    const actor = await asPlatform(app, role);
    await actor.get('/admin/invoices').expect(200);
    const jobs = await db.job.count({ where: { createdById: actor.userId } });
    expect((await actor.get(EXPORT).expect(403)).body.error.code).toBe('FORBIDDEN');
    expect(await db.job.count({ where: { createdById: actor.userId } })).toBe(jobs);
  });

  it.each(['finance', 'super_admin'])('%s gets the export job (202)', async (role) => {
    const actor = await asPlatform(app, role);
    expect((await actor.get(EXPORT).expect(202)).body.data.jobId).toEqual(expect.any(String));
  });
});
