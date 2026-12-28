// M12 (back office V3, docs/specs/15-back-office-v3.md §5.1) — Accueil: `GET /admin/bo/home` (what waits for a decision,
// the platform in four figures) and `GET /admin/bo/home/search` (shops, people, pages, tickets, invoices).
import { randomUUID } from 'node:crypto';
import { rawPrisma as db } from '@djaber/db';
import { BO_HOME_TODO_KINDS, type BoHomeDto, type BoHomeSearchDto } from '@djaber/shared';
import { anonymous, asOwner, asPlatform } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});

const HOUR = 3_600_000;
const tag = () => randomUUID().slice(0, 8);
const home = async (actor: Awaited<ReturnType<typeof asPlatform>>): Promise<BoHomeDto> => (await actor.get('/admin/bo/home').expect(200)).body.data;

describe('specs 15 §5.1 — Accueil', () => {
  it('counts what waits and lists it: late first, each line with its shop', async () => {
    const sa = await asPlatform(app);
    // the list holds 8 lines per kind: what the earlier files of the run left waiting must not push this test's lines out
    await db.supportTicket.updateMany({ where: { status: 'open' }, data: { status: 'closed' } });
    await db.report.updateMany({ where: { status: { in: ['open', 'reviewing'] } }, data: { status: 'dismissed' } });
    await db.moderationItem.updateMany({ where: { status: 'pending' }, data: { status: 'approved' } });
    const before = await home(sa);
    expect(Object.keys(before.counters).sort()).toEqual([...BO_HOME_TODO_KINDS, 'ticketsLate'].sort());

    const owner = await asOwner(app);
    const k = tag();
    const now = Date.now();
    await db.workspace.update({ where: { id: owner.workspaceId }, data: { name: `Maison ${k}` } });
    const late = await db.supportTicket.create({ data: { number: `T-${k}-1`, workspaceId: owner.workspaceId, userId: owner.userId, category: 'billing', channel: 'web', subject: `Paiement ${k}`, slaDueAt: new Date(now - 2 * HOUR), slaHours: 4 } });
    const fresh = await db.supportTicket.create({ data: { number: `T-${k}-2`, workspaceId: owner.workspaceId, userId: owner.userId, category: 'other', channel: 'web', subject: `Question ${k}`, slaDueAt: new Date(now + 6 * HOUR), slaHours: 8 } });
    // a ticket that waits for the merchant is not Djaber's to handle
    await db.supportTicket.create({ data: { number: `T-${k}-3`, workspaceId: owner.workspaceId, userId: owner.userId, category: 'other', channel: 'web', subject: `Attente ${k}`, status: 'pending_customer', slaDueAt: new Date(now - HOUR), slaHours: 8 } });
    const invoice = await db.invoice.create({ data: { workspaceId: owner.workspaceId, number: `F-${k}`, kind: 'manual', amount: 4900, status: 'unpaid', method: 'manual_transfer', dueAt: new Date(now - 24 * HOUR), lines: [] } });
    await db.invoice.create({ data: { workspaceId: owner.workspaceId, number: `F-${k}-P`, kind: 'manual', amount: 100, status: 'paid', lines: [] } });
    const item = await db.moderationItem.create({ data: { workspaceId: owner.workspaceId, type: 'product', snapshot: { name: `Parfum ${k}` }, slaDueAt: new Date(now + 3 * HOUR) } });
    const refused = await db.moderationItem.create({ data: { workspaceId: owner.workspaceId, type: 'product', snapshot: { name: `Montre ${k}` }, status: 'appealed', reasonTemplateKey: 'counterfeit', slaDueAt: new Date(now - HOUR), contentVersion: 2 } });
    const appeal = await db.moderationAppeal.create({ data: { workspaceId: owner.workspaceId, moderationItemId: refused.id, message: 'Ce produit est authentique.', submittedById: owner.userId, deadlineAt: new Date(now + 48 * HOUR) } });
    const report = await db.report.create({ data: { workspaceId: owner.workspaceId, type: 'ai_message', reporterKind: 'merchant_user', reporterUserId: owner.userId, reason: 'ai_incorrect' } });
    await db.report.create({ data: { workspaceId: owner.workspaceId, type: 'customer', reporterKind: 'merchant_user', reason: 'spam', status: 'dismissed' } });
    const page = await db.channel.create({ data: { workspaceId: owner.workspaceId, platform: 'facebook', externalId: `fb-${k}`, name: `Page ${k}`, connectedById: owner.userId, status: 'needs_reconnect', updatedAt: new Date('2020-01-01T00:00:00Z') } }); // the oldest of the database: the list shows 8 per kind and other suites leave pages to reconnect
    await db.subscription.updateMany({ where: { workspaceId: owner.workspaceId }, data: { status: 'trial', trialEndsAt: new Date(now + 48 * HOUR) } });

    const after = await home(sa);
    const delta = (key: keyof BoHomeDto['counters']) => after.counters[key] - before.counters[key];
    expect({ ticket: delta('ticket'), ticketsLate: delta('ticketsLate'), payment: delta('payment'), product: delta('product'), appeal: delta('appeal'), report: delta('report'), trial: delta('trial'), channel: delta('channel') }).toEqual({
      ticket: 2,
      ticketsLate: 1,
      payment: 1,
      product: 1,
      appeal: 1,
      report: 1,
      trial: 1,
      channel: 1,
    });

    const mine = after.todo.filter((r) => r.workspace?.id === owner.workspaceId);
    const of = (kind: string) => mine.filter((r) => r.kind === kind);
    expect(of('ticket').map((r) => [r.id, r.late, r.ref, r.label])).toEqual([
      [late.id, true, `T-${k}-1`, `Paiement ${k}`],
      [fresh.id, false, `T-${k}-2`, `Question ${k}`],
    ]);
    expect(of('payment')).toEqual([expect.objectContaining({ id: invoice.id, late: true, ref: `F-${k}`, amount: 4900, code: 'manual_transfer', workspace: { id: owner.workspaceId, name: `Maison ${k}` } })]);
    expect(of('product')).toEqual([expect.objectContaining({ id: item.id, late: false, label: `Parfum ${k}`, code: 'product' })]);
    expect(of('appeal')).toEqual([expect.objectContaining({ id: appeal.id, late: false, label: `Montre ${k}`, code: 'counterfeit' })]);
    expect(of('report')).toEqual([expect.objectContaining({ id: report.id, code: 'ai_incorrect', detail: 'ai_message' })]);
    expect(of('trial')).toEqual([expect.objectContaining({ id: owner.workspaceId, code: 'pro' })]);
    expect(of('channel')).toEqual([expect.objectContaining({ id: page.id, label: `Page ${k}`, code: 'facebook' })]);
    // what is late comes before what is not, then the oldest first
    const lateFlags = after.todo.map((r) => r.late);
    expect(lateFlags.indexOf(false) === -1 || !lateFlags.slice(lateFlags.indexOf(false)).includes(true)).toBe(true);
    // never a customer's name or phone, never an e-mail
    expect(JSON.stringify(after.todo)).not.toMatch(/[\w.]@\w|\+213|0[567]\d{8}/);

    // the shop is deleted: nothing of it waits any more
    await db.workspace.update({ where: { id: owner.workspaceId }, data: { deletedAt: new Date() } });
    const gone = await home(sa);
    expect(gone.todo.filter((r) => r.workspace?.id === owner.workspaceId && r.kind !== 'report')).toEqual([]);
    expect(gone.counters.ticket).toBe(after.counters.ticket - 2);
    expect(gone.counters.payment).toBe(after.counters.payment - 1);
  });

  it('gives the platform in four figures over 30 days', async () => {
    const sa = await asPlatform(app);
    const before = (await home(sa)).platform;
    const owner = await asOwner(app);
    await db.billingPayment.create({ data: { workspaceId: owner.workspaceId, amount: 2900, status: 'paid', provider: 'manual', providerCheckoutId: `manual-${tag()}`, paidAt: new Date() } });
    // a payment of last quarter, and one that failed, are not this month's revenue
    await db.billingPayment.create({ data: { workspaceId: owner.workspaceId, amount: 9000, status: 'paid', provider: 'manual', providerCheckoutId: `manual-${tag()}`, paidAt: new Date(Date.now() - 90 * 24 * HOUR) } });
    await db.billingPayment.create({ data: { workspaceId: owner.workspaceId, amount: 7000, status: 'failed', provider: 'manual', providerCheckoutId: `manual-${tag()}` } });
    const after = (await home(sa)).platform;
    expect(after.days).toBe(30);
    expect(after.revenue - before.revenue).toBe(2900);
    expect(after.newShops - before.newShops).toBe(1);
    expect(after.activeShops - before.activeShops).toBe(1);
    expect(after.aiReplies).toBeGreaterThanOrEqual(0);
  });

  it('every platform role reads it; a merchant and a visitor do not', async () => {
    for (const role of ['support', 'moderator', 'finance', 'read']) await (await asPlatform(app, role)).get('/admin/bo/home').expect(200);
    const owner = await asOwner(app);
    expect((await owner.get('/admin/bo/home').expect(403)).body.error.code).toBe('FORBIDDEN');
    await owner.get('/admin/bo/home/search?q=maison').expect(403);
    await anonymous(app).get('/admin/bo/home').expect(401);
    await anonymous(app).get('/admin/bo/home/search?q=maison').expect(401);
  });
});

describe('specs 15 §5.1 — Chercher partout', () => {
  it('finds a shop, its owner, its page, its ticket and its invoice by a piece of their name or number', async () => {
    const sa = await asPlatform(app);
    const owner = await asOwner(app);
    const k = tag();
    await db.workspace.update({ where: { id: owner.workspaceId }, data: { name: `Atelier ${k}` } });
    await db.user.update({ where: { id: owner.userId }, data: { firstName: `Lina${k}`, lastName: 'Saadi' } });
    const page = await db.channel.create({ data: { workspaceId: owner.workspaceId, platform: 'instagram', externalId: `ig-${k}`, name: `atelier.${k}`, connectedById: owner.userId, status: 'pending_review' } });
    const ticket = await db.supportTicket.create({ data: { number: `T-${k}`, workspaceId: owner.workspaceId, userId: owner.userId, category: 'other', channel: 'web', subject: `Page ${k} déconnectée`, slaDueAt: new Date(Date.now() + HOUR), slaHours: 8 } });
    const invoice = await db.invoice.create({ data: { workspaceId: owner.workspaceId, number: `FAC-${k}`, kind: 'manual', amount: 1900, status: 'unpaid', lines: [] } });

    const found: BoHomeSearchDto = (await sa.get(`/admin/bo/home/search?q=${k.toUpperCase()}`).expect(200)).body.data;
    expect(found.shops).toEqual([{ id: owner.workspaceId, name: `Atelier ${k}`, status: 'active', planName: expect.any(String), subscriptionStatus: expect.any(String) }]);
    expect(found.accounts).toEqual([{ id: owner.userId, name: `Lina${k} Saadi`, email: expect.stringContaining('@'), blocked: false, shop: { id: owner.workspaceId, name: `Atelier ${k}`, role: 'owner' } }]);
    expect(found.pages).toEqual([{ id: page.id, name: `atelier.${k}`, platform: 'instagram', status: 'pending_review', workspace: { id: owner.workspaceId, name: `Atelier ${k}` } }]);
    expect(found.tickets).toEqual([{ id: ticket.id, number: `T-${k}`, subject: `Page ${k} déconnectée`, status: 'open', workspace: { id: owner.workspaceId, name: `Atelier ${k}` } }]);
    expect(found.invoices).toEqual([{ id: invoice.id, number: `FAC-${k}`, amount: 1900, status: 'unpaid', workspace: { id: owner.workspaceId, name: `Atelier ${k}` } }]);

    // an administrator is not a « person » of the search; a deleted shop and its pages and invoices are gone
    const admin = await db.user.findUniqueOrThrow({ where: { id: sa.userId } });
    const byMail = (await sa.get(`/admin/bo/home/search?q=${encodeURIComponent(admin.email)}`).expect(200)).body.data as BoHomeSearchDto;
    expect(byMail.accounts).toEqual([]);
    await db.workspace.update({ where: { id: owner.workspaceId }, data: { deletedAt: new Date() } });
    const after: BoHomeSearchDto = (await sa.get(`/admin/bo/home/search?q=${k}`).expect(200)).body.data;
    expect([after.shops, after.pages, after.invoices]).toEqual([[], [], []]);
  });

  it('lists at most 5 results per group and refuses a search of less than 2 characters', async () => {
    const sa = await asPlatform(app);
    const k = tag();
    for (let i = 0; i < 7; i++) {
      const o = await asOwner(app);
      await db.workspace.update({ where: { id: o.workspaceId }, data: { name: `Série ${k} ${i}` } });
    }
    const found: BoHomeSearchDto = (await sa.get(`/admin/bo/home/search?q=${encodeURIComponent(`Série ${k}`)}`).expect(200)).body.data;
    expect(found.shops.map((s) => s.name)).toEqual([0, 1, 2, 3, 4].map((i) => `Série ${k} ${i}`));
    for (const q of ['', 'a', '%20%20a%20']) expect((await sa.get(`/admin/bo/home/search?q=${q}`).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    await sa.get('/admin/bo/home/search').expect(422);
    await sa.get(`/admin/bo/home/search?q=${'x'.repeat(81)}`).expect(422);
    // a search that matches nothing answers five empty groups
    expect((await sa.get(`/admin/bo/home/search?q=zz${k}zz`).expect(200)).body.data).toEqual({ shops: [], accounts: [], pages: [], tickets: [], invoices: [] });
    // % and _ are searched as written, not as jokers
    expect(((await sa.get('/admin/bo/home/search?q=%25%25').expect(200)).body.data as BoHomeSearchDto).shops).toEqual([]);
    expect(((await sa.get(`/admin/bo/home/search?q=${encodeURIComponent(`S_rie ${k}`)}`).expect(200)).body.data as BoHomeSearchDto).shops).toEqual([]);
    const literal = await asOwner(app);
    await db.workspace.update({ where: { id: literal.workspaceId }, data: { name: `100%_${k}` } });
    expect(((await sa.get(`/admin/bo/home/search?q=${encodeURIComponent(`0%_${k}`)}`).expect(200)).body.data as BoHomeSearchDto).shops.map((x) => x.id)).toEqual([literal.workspaceId]);
  });
});
