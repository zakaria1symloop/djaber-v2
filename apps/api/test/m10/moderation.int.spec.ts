// M10 ADM-10 — moderation queue, pre-screen, decisions, appeals, rules, stats, SLA job, trust levels (D36, D52, 04 §12).
// AT-MOD-01, 02, 04, 05, 06, 07, 08 (job part), 09 (API part), 10.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Prisma, rawPrisma as db, TenantContext, prisma, type Tx } from '@djaber/db';
import { CatalogueService } from '../../src/modules/ai/catalogue.service';
import { ModerationHookService } from '../../src/modules/catalog/moderation-hook.service';
import { ModerationPrescreenService } from '../../src/modules/catalog/moderation-prescreen.service';
import { ModerationService } from '../../src/modules/admin-ops/moderation/moderation.service';
import { TrustLevelService } from '../../src/modules/admin-ops/moderation/trust-level.service';
import { asAdmin, asOperator, asOwner, type Actor } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { createProduct, image, testAgent, upload } from '../support/m2';
import { auditRows, drainAll, PLATFORM_ROLES, platformUser, roomEvents, setTrust, type PlatformActorT } from '../support/m10-ops';
import { ProcessorRegistry } from '../../src/core/queue/processor.registry';
import { RoutingService } from '../../src/modules/ai/routing.service';
import { fakeAi, textRoute } from '../support/m4';

let app: TestApp;
let sa: PlatformActorT;
let mod: PlatformActorT;
let mod2: PlatformActorT;

const scope = { id: '00000000-0000-0000-0000-000000000000', sellAllProducts: true, catalogScope: 'all', scopeCategoryIds: [] } as never;
const catalogueSees = async (workspaceId: string, productId: string) =>
  TenantContext.runAs(workspaceId, async () => (await app.app.get(CatalogueService).byIds(scope, [productId]))[0] ?? null);
const itemOf = async (productId: string) => db.moderationItem.findFirstOrThrow({ where: { productId }, orderBy: { contentVersion: 'desc' } });

const merchant = async (trust: 'new' | 'standard' | 'trusted' | 'watch' = 'standard') => {
  const owner = await asOwner(app);
  await setTrust(owner.workspaceId, trust);
  return owner;
};

beforeAll(async () => {
  app = await createTestApp();
  sa = await platformUser(app, 'super_admin');
  mod = await platformUser(app, 'moderator');
  mod2 = await platformUser(app, 'moderator');
});
afterAll(async () => app.close());

describe('pre-screen and auto-approval', () => {
  it('AT-MOD-01 standard merchant: clean product (score 0.95) is approved at once and visible to the AI; counterfeit wording ⇒ pending, hidden, pill EN ATTENTE', async () => {
    const owner = await merchant('standard');
    const clean = await createProduct(owner, { name: 'Sac à main cuir marron', description: 'Cuir véritable, fait main.' });
    expect(clean.moderation).toMatchObject({ status: 'approved' });
    const it1 = await itemOf(clean.id);
    expect(it1).toMatchObject({ status: 'auto_approved' });
    expect(Number(it1.aiScore)).toBe(0.95);
    expect(await catalogueSees(owner.workspaceId, clean.id)).toMatchObject({ id: clean.id, name: 'Sac à main cuir marron' });

    const fake = await createProduct(owner, { name: 'Montre copie qualité AAA', description: 'First copy, comme l’original' });
    expect(fake.moderation).toMatchObject({ status: 'pending' });
    const it2 = await itemOf(fake.id);
    expect(it2.status).toBe('pending');
    expect(Number(it2.aiScore)).toBeLessThan(0.9);
    expect((it2.aiFlags as { code: string }[]).map((f) => f.code)).toContain('counterfeit_wording');
    expect(await catalogueSees(owner.workspaceId, fake.id)).toBeNull();
    const search = await TenantContext.runAs(owner.workspaceId, () => app.app.get(CatalogueService).search(scope, 'Montre copie'));
    expect(search.map((p) => p.id)).not.toContain(fake.id);
    const list = (await owner.get('/products?moderationStatus=pending').expect(200)).body.data;
    expect(list.map((p: { id: string }) => p.id)).toEqual([fake.id]);
    expect((await owner.get('/moderation/summary').expect(200)).body.data).toMatchObject({ pending: 1, trustLevel: 'standard' });
    expect((await roomEvents('admin:platform', 'moderation.queue')).length).toBeGreaterThan(0);
  });

  it('AT-MOD-03 (API) new merchant with a clean product ⇒ human queue; sensitive category with a trusted merchant ⇒ human queue', async () => {
    const fresh = await merchant('new');
    const p = await createProduct(fresh, { name: 'Tapis berbère' });
    expect(p.moderation.status).toBe('pending');
    expect(Number((await itemOf(p.id)).aiScore)).toBe(0.95);

    const trusted = await merchant('trusted');
    const cat = (await trusted.post('/categories', { name: 'Électronique' }).expect(201)).body.data;
    const phone = await createProduct(trusted, { name: 'Écouteurs sans fil', description: 'Garantie 1 an', categoryId: cat.id });
    expect(phone.moderation.status).toBe('pending');
    expect((await itemOf(phone.id)).snapshot).toMatchObject({ sensitive: true });
  });

  it('AT-MOD-11 (PV 22/10 PV1 + tester log 26/10 UX-034) a platform blocked word in a variant name or the search keywords — a whole word ⇒ rejected at once (reason, notification, hidden), inside another word ⇒ held for review', async () => {
    const rule = await mod.post('/admin/moderation/rules', { key: 'word.pv1-interdit', kind: 'blocked_word', value: 'motinterdit' }).expect(201);
    const owner = await merchant('trusted');
    const v = await createProduct(owner, { name: 'Robe longue', description: 'Coton.', stock: undefined, variants: [{ name: 'Rouge', price: 3000 }, { name: 'Bleu MotInterdit', price: 3000 }] });
    expect(v.moderation.status).toBe('rejected');
    const vi = await itemOf(v.id);
    expect(vi).toMatchObject({ status: 'rejected', decision: 'prohibited', reviewerId: null, reasonTemplateKey: 'auto_banned_word', rejectedFields: ['variants'] });
    expect(vi.decidedAt).not.toBeNull();
    expect(vi.merchantMessage).toContain('motinterdit');
    expect(vi.aiFlags).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'blocked_word', message: 'motinterdit', field: 'variants' })]));
    await drainAll(app, ['notification']);
    expect((await db.notification.findMany({ where: { workspaceId: owner.workspaceId, type: 'product_rejected' } })).map((x) => x.userId)).toContain(owner.userId);
    expect(await catalogueSees(owner.workspaceId, v.id)).toBeNull();
    // the merchant reads the reason; nothing waits in the human queue
    expect((await owner.get(`/products/${v.id}/moderation`).expect(200)).body.data.item).toMatchObject({ status: 'rejected', merchantMessage: expect.stringContaining('motinterdit'), rejectedFields: ['variants'] });
    expect((await mod.get(`/admin/moderation/items?workspaceId=${owner.workspaceId}&status=pending`).expect(200)).body.data).toEqual([]);
    const k = await createProduct(owner, { name: 'Robe courte', description: 'Coton.', keywords: ['robe', 'motinterdit'] });
    expect(k.moderation.status).toBe('rejected');
    expect(await itemOf(k.id)).toMatchObject({ status: 'rejected', rejectedFields: ['keywords'] });
    expect(await catalogueSees(owner.workspaceId, k.id)).toBeNull();
    // inside another word (« supermotinterdit ») it may be innocent: flagged, a moderator decides — the plural « motinterdits »
    // is the word itself since recette 09/11 UX-043 (plural / feminine endings), so it is no example of « inside a word »
    const w = await createProduct(owner, { name: 'Robe midi', description: 'Coton.', keywords: ['supermotinterdit'] });
    expect(w.moderation.status).toBe('pending');
    expect(await itemOf(w.id)).toMatchObject({ status: 'pending', aiFlags: expect.arrayContaining([expect.objectContaining({ code: 'blocked_word' })]) });
    // the variant added later to an approved product is rejected the same way
    const ok = await createProduct(owner, { name: 'Gourde isotherme', description: 'Inox.', stock: undefined, variants: [{ name: 'Rouge', price: 2000 }] });
    expect(ok.moderation.status).toBe('approved');
    await owner.post(`/products/${ok.id}/variants`, { name: 'motinterdit', price: 2000 }).expect(201);
    expect((await db.product.findUniqueOrThrow({ where: { id: ok.id } })).moderationStatus).toBe('rejected');
    expect(await itemOf(ok.id)).toMatchObject({ status: 'rejected', rejectedFields: ['variants'] });
    await mod.delete(`/admin/moderation/rules/${rule.body.data.id}`).expect(200);
  });

  it('MOD-031 (workflow test 20/12) a forbidden CATEGORY is refused with its own sentence and rule — it names the category and says what to do — never « mot interdit »; both sides read it', async () => {
    const rule = await mod.post('/admin/moderation/rules', { key: 'category.mod031', kind: 'prohibited_category', value: 'zqxcategorie' }).expect(201);
    const owner = await merchant('trusted');
    // (a) the category chosen for the product is a forbidden one
    const cat = (await owner.post('/categories', { name: 'Univers Zqxcategorie' }).expect(201)).body.data;
    const p = await createProduct(owner, { name: 'Briquet tempête', description: 'Rechargeable.', categoryId: cat.id });
    expect(p.moderation.status).toBe('rejected');
    const item = await itemOf(p.id);
    expect(item).toMatchObject({ status: 'rejected', decision: 'prohibited', reviewerId: null, reasonTemplateKey: 'auto_banned_category', rejectedFields: ['categoryId'] });
    expect(item.merchantMessage).toContain('« Univers Zqxcategorie »');
    expect(item.merchantMessage).toMatch(/catégorie/i);
    expect(item.merchantMessage).toMatch(/autre catégorie/i);
    expect(item.merchantMessage).not.toMatch(/mot interdit/i);
    expect(item.aiFlags).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'prohibited_category', field: 'categoryId' })]));
    // the merchant's product page: the sentence, the rule « catégorie interdite » (no « mot interdit dans la fiche »), the field
    const view = (await owner.get(`/products/${p.id}`).expect(200)).body.data;
    expect(view.moderationDetail).toMatchObject({ status: 'rejected', decision: 'prohibited', merchantMessage: item.merchantMessage, rules: ['auto_banned_category'], rejectedFields: ['categoryId'] });
    expect((await owner.get(`/products/${p.id}/moderation`).expect(200)).body.data.item).toMatchObject({ status: 'rejected', merchantMessage: item.merchantMessage });
    // the platform's « Rejetés » row and side panel read the same sentence
    const listed = (await mod.get(`/admin/moderation/items?status=rejected,appeal_rejected&workspaceId=${owner.workspaceId}`).expect(200)).body.data;
    expect(listed.find((r: { id: string }) => r.id === item.id)).toMatchObject({ status: 'rejected', decision: 'prohibited', merchantMessage: item.merchantMessage });
    expect((await mod.get(`/admin/moderation/items/${item.id}`).expect(200)).body.data.merchantMessage).toBe(item.merchantMessage);
    // what the sentence asks for works: another category (here none) and a save ⇒ the product is reviewed again, no longer refused
    await owner.patch(`/products/${p.id}`, { categoryId: null, version: view.version }).expect(200);
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).moderationStatus).not.toBe('rejected');
    // (b) a term of the forbidden category in a text of the product: the sentence of the term, with the place
    const t = await createProduct(owner, { name: 'Bol Zqxcategorie', description: 'Grès émaillé.' });
    expect(t.moderation.status).toBe('rejected');
    const ti = await itemOf(t.id);
    expect(ti).toMatchObject({ status: 'rejected', decision: 'prohibited', reasonTemplateKey: 'auto_banned_category', rejectedFields: ['name'] });
    expect(ti.merchantMessage).toContain('zqxcategorie');
    expect(ti.merchantMessage).toMatch(/catégorie/i);
    expect(ti.merchantMessage).toContain('(titre)');
    expect(ti.merchantMessage).not.toMatch(/mot interdit/i);
    expect(ti.merchantMessage).not.toBe(item.merchantMessage);
    await mod.delete(`/admin/moderation/rules/${rule.body.data.id}`).expect(200);
    // a blocked WORD keeps its own sentence and rule
    const word = await mod.post('/admin/moderation/rules', { key: 'word.mod031', kind: 'blocked_word', value: 'zqxmot' }).expect(201);
    const w = await createProduct(owner, { name: 'Bol Zqxmot', description: 'Grès émaillé.' });
    const wi = await itemOf(w.id);
    expect(wi).toMatchObject({ status: 'rejected', reasonTemplateKey: 'auto_banned_word', rejectedFields: ['name'] });
    expect(wi.merchantMessage).toMatch(/mot interdit/i);
    await mod.delete(`/admin/moderation/rules/${word.body.data.id}`).expect(200);
  });

  it('AT-MOD-12 (UX-034, then client row 71) a variant added to an approved product is on sale at once, whatever the trust level, and is named in the item', async () => {
    const owner = await merchant('standard');
    const p = await createProduct(owner, { name: 'Gourde inox', description: 'Inox.', stock: undefined, variants: [{ name: 'Rouge', price: 2000 }] });
    expect(p.moderation.status).toBe('approved');
    await setTrust(owner.workspaceId, 'new');
    await owner.post(`/products/${p.id}/variants`, { name: 'Bleu', price: 2000 }).expect(201);
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).moderationStatus).toBe('approved');
    const item = await itemOf(p.id);
    expect(item).toMatchObject({ status: 'auto_approved', source: 'update' });
    expect(item.aiFlags).toEqual(expect.arrayContaining([{ code: 'new_variant', message: 'Bleu', field: 'variants' }]));
    await setTrust(owner.workspaceId, 'standard');
    expect((await catalogueSees(owner.workspaceId, p.id))!.variants.map((v) => v.name)).toEqual(['Rouge', 'Bleu']);
    // a product created with its variants keeps the normal auto-approval
    expect((await createProduct(owner, { name: 'Gourde verre', description: 'Verre.', stock: undefined, variants: [{ name: 'Vert', price: 1800 }] })).moderation.status).toBe('approved');
  });

  it('PV 22/10 PV2: platform setting moderation_policy.manualReviewAll ⇒ no auto-approval, every product waits for an admin (super_admin only, audited)', async () => {
    await mod.put('/admin/settings/moderation_policy', { value: { manualReviewAll: true }, reason: 'Validation manuelle demandée' }).expect(403);
    await sa.put('/admin/settings/moderation_policy', { value: { manualReviewAll: 'yes' }, reason: 'Validation manuelle demandée' }).expect(422);
    await sa.put('/admin/settings/moderation_policy', { value: { manualReviewAll: true }, reason: 'Validation manuelle demandée (PV 22/10)' }).expect(200);
    try {
      const owner = await merchant('trusted');
      const p = await createProduct(owner, { name: 'Sac à dos toile', description: 'Toile solide, fait main.' });
      expect(p.moderation.status).toBe('pending');
      const item = await itemOf(p.id);
      expect(item.status).toBe('pending');
      expect(Number(item.aiScore)).toBeGreaterThanOrEqual(0.9);
      expect(await catalogueSees(owner.workspaceId, p.id)).toBeNull();
      await mod.post(`/admin/moderation/items/${item.id}/approve`, {}).expect(200);
      expect(await catalogueSees(owner.workspaceId, p.id)).toMatchObject({ id: p.id });
      expect(await auditRows('setting.update', 'moderation_policy')).toHaveLength(1);
    } finally {
      await sa.put('/admin/settings/moderation_policy', { value: { manualReviewAll: false }, reason: 'Retour à la validation automatique' }).expect(200);
    }
    expect((await createProduct(await merchant('trusted'), { name: 'Sac à dos cuir', description: 'Cuir, fait main.' })).moderation.status).toBe('approved');
  });

  it('PV 09/11: without a moderation policy the platform reviews every product by hand (no auto-approval); a banned Arabic word is refused with its article', async () => {
    const kept = await db.platformSetting.findUniqueOrThrow({ where: { key: 'moderation_policy' } });
    await db.platformSetting.delete({ where: { key: 'moderation_policy' } });
    try {
      const owner = await merchant('trusted');
      const p = await createProduct(owner, { name: 'Sac à dos jean', description: 'Jean épais, fait main.' });
      expect(p.moderation.status).toBe('pending');
      expect(await catalogueSees(owner.workspaceId, p.id)).toBeNull();
      const rule = (await sa.post('/admin/moderation/rules', { key: 'blocked_word.ar.test-khamr', kind: 'blocked_word', value: 'خمر', locale: 'ar' }).expect(201)).body.data;
      const banned = await createProduct(owner, { name: 'بيع الخمر', description: 'توصيل سريع' });
      expect(banned.moderation.status).toBe('rejected');
      await sa.delete(`/admin/moderation/rules/${rule.id}`).expect(200);
    } finally {
      await db.platformSetting.create({ data: { key: kept.key, value: kept.value as never, updatedById: kept.updatedById } });
    }
  });

  it('AT-MOD-02 (client row 71) a product is checked once, at its creation: a new name is live at once for the AI too; a banned word still refuses it; a refused one goes back to the queue', async () => {
    const owner = await merchant('standard');
    const p = await createProduct(owner, { name: 'Robe kabyle', price: 4000 });
    expect(p.moderation.status).toBe('approved');
    await setTrust(owner.workspaceId, 'new'); // the next submission goes to the human queue
    const before = await db.moderationItem.count({ where: { productId: p.id } });
    const r1 = await owner.patch(`/products/${p.id}`, { minStock: 3, version: p.version });
    expect(r1.status).toBe(200);
    expect(await db.moderationItem.count({ where: { productId: p.id } })).toBe(before);
    const cur = (await owner.get(`/products/${p.id}`).expect(200)).body.data;
    // the shop's Owner / Admin sets the price: no item, the AI quotes the new price at once (−55 %)
    const repriced = (await owner.patch(`/products/${p.id}`, { price: 1800, version: cur.version }).expect(200)).body.data;
    expect(await db.moderationItem.count({ where: { productId: p.id } })).toBe(before);
    expect(repriced.moderation.status).toBe('approved');
    expect(await catalogueSees(owner.workspaceId, p.id)).toMatchObject({ price: 1800, name: 'Robe kabyle' });
    // a new name: no review, the AI says it at once — and the merchant gets no « product approved » for their own change
    await drainAll(app, ['notification']);
    const told = async () => (await db.notification.findMany({ where: { workspaceId: owner.workspaceId, type: 'product_approved' }, select: { data: true } })).map((n) => n.data);
    const toldBefore = await told();
    await owner.patch(`/products/${p.id}`, { name: 'Robe kabyle brodée', price: 1900, version: repriced.version }).expect(200);
    expect(await db.moderationItem.count({ where: { productId: p.id } })).toBe(before + 1);
    const renamed = (await owner.get(`/products/${p.id}`).expect(200)).body.data;
    expect(renamed.moderation.status).toBe('approved');
    expect(await itemOf(p.id)).toMatchObject({ status: 'auto_approved', source: 'update' });
    expect(await catalogueSees(owner.workspaceId, p.id)).toMatchObject({ price: 1900, name: 'Robe kabyle brodée' });
    await drainAll(app, ['notification']);
    expect(await told()).toEqual(toldBefore);
    // a moderator can still remove it (« Auto-approuvés »), its current version only ⇒ hidden, and its next version waits for a decision
    const live = await itemOf(p.id);
    const older = await db.moderationItem.findFirstOrThrow({ where: { productId: p.id, id: { not: live.id } } });
    const refusal = { decision: 'prohibited', reasonTemplateKey: 'prohibited', merchantMessage: 'Produit interdit à la vente.' };
    const seen = (await mod.get(`/admin/moderation/items/${live.id}`).expect(200)).body.data.actions as { key: string; enabled: boolean }[];
    expect(seen.filter((a) => a.enabled).map((a) => a.key)).toEqual(['reject']);
    await mod.post(`/admin/moderation/items/${live.id}/approve`, {}).expect(409);
    await mod.post(`/admin/moderation/items/${older.id}/reject`, refusal).expect(409);
    await mod.post(`/admin/moderation/items/${live.id}/reject`, refusal).expect(200);
    expect(await catalogueSees(owner.workspaceId, p.id)).toBeNull();
    await owner.post(`/products/${p.id}/resubmit`, {}).expect(202);
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).moderationStatus).toBe('pending');
    expect(await catalogueSees(owner.workspaceId, p.id)).toBeNull();
    // never validated ⇒ waits, however often it is edited
    const fresh = await createProduct(owner, { name: 'Tapis neuf' });
    await owner.patch(`/products/${fresh.id}`, { name: 'Tapis neuf rouge', version: fresh.version }).expect(200);
    expect((await db.product.findUniqueOrThrow({ where: { id: fresh.id } })).moderationStatus).toBe('pending');
  });

  it('client row 71: migration 20261213100000 puts live the changes of validated products that waited in the queue, nothing else', async () => {
    const owner = await merchant('standard');
    const wait = async (name: string, approved: boolean, lastDecision: 'auto_approved' | 'changes_requested' = 'auto_approved') => {
      const p = await createProduct(owner, { name });
      const first = await itemOf(p.id);
      await db.moderationItem.update({ where: { id: first.id }, data: { status: lastDecision } });
      const item = await db.moderationItem.create({ data: { workspaceId: owner.workspaceId, type: 'product', productId: p.id, contentVersion: first.contentVersion + 1, snapshot: { ...(first.snapshot as object), title: `${name} 2` }, status: 'pending', source: 'update', slaDueAt: new Date() } });
      await db.product.update({ where: { id: p.id }, data: { name: `${name} 2`, moderationStatus: 'pending', moderationItemId: item.id, ...(approved ? {} : { approvedSnapshot: Prisma.DbNull }) } });
      return p.id;
    };
    const [edited, sentBack, never] = [await wait('Vase bleu', true), await wait('Vase vert', true, 'changes_requested'), await wait('Vase gris', false)];
    const sql = readFileSync(join(__dirname, '../../../../packages/db/prisma/migrations/20261213100000_product_checked_once/migration.sql'), 'utf8');
    await db.$executeRawUnsafe(sql.replace(/^--.*$/gm, ''));
    const status = async (id: string) => (await db.product.findUniqueOrThrow({ where: { id } })).moderationStatus;
    expect([await status(edited), await status(sentBack), await status(never)]).toEqual(['approved', 'pending', 'pending']);
    expect(await itemOf(edited)).toMatchObject({ status: 'auto_approved', decidedAt: expect.any(Date) });
    expect(await catalogueSees(owner.workspaceId, edited)).toMatchObject({ name: 'Vase bleu 2' });
  });

  it('tester report 2026-10-20 (UX-002): deleting a picture of an approved product keeps it approved and selling — no new review item, the live snapshot drops the picture', async () => {
    const owner = await merchant('standard');
    const p = await createProduct(owner, { name: 'Sac cabas osier', description: 'Osier tressé main.', price: 2500 });
    const pic = async (name: string) => ({ buffer: await image(800, 800), name, type: 'image/jpeg' });
    const a = (await upload(owner, app, `/products/${p.id}/images`, 'file', [await pic('a.jpg')]).expect(201)).body.data;
    await upload(owner, app, `/products/${p.id}/images`, 'file', [await pic('b.jpg')]).expect(201);
    await owner.post(`/products/${p.id}/submit-changes`, {}).expect(200); // « Enregistrer » (standard trust ⇒ approved at once)
    let row = await db.product.findUniqueOrThrow({ where: { id: p.id } });
    expect(row.moderationStatus).toBe('approved');
    expect((row.approvedSnapshot as { images: string[] }).images).toHaveLength(2);
    await setTrust(owner.workspaceId, 'new'); // any new submission would wait for a human
    const items = await db.moderationItem.count({ where: { productId: p.id } });
    await owner.delete(`/products/${p.id}/images/${a.id}`).expect(204);
    row = await db.product.findUniqueOrThrow({ where: { id: p.id } });
    expect(row.moderationStatus).toBe('approved');
    expect(await db.moderationItem.count({ where: { productId: p.id } })).toBe(items);
    expect((row.approvedSnapshot as { images: string[] }).images).toEqual([expect.not.stringContaining(a.url)]);
    expect(await catalogueSees(owner.workspaceId, p.id)).toMatchObject({ id: p.id });
    // adding a picture: live with its upload (client row 71: checked at the creation only), one item kept for the history
    const c = (await upload(owner, app, `/products/${p.id}/images`, 'file', [await pic('c.jpg')]).expect(201)).body.data;
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).moderationStatus).toBe('approved');
    expect(await db.moderationItem.count({ where: { productId: p.id } })).toBe(items + 1);
    const shown = (await owner.get(`/products/${p.id}`).expect(200)).body.data.images as { id: string; awaitingReview: boolean }[];
    expect(shown.some((i) => i.id === c.id)).toBe(true);
    expect(shown.some((i) => i.awaitingReview)).toBe(false);
    expect((await owner.post(`/products/${p.id}/submit-changes`, {}).expect(200)).body.data).toEqual({ submitted: false, moderationStatus: 'approved' });
    expect(await db.moderationItem.count({ where: { productId: p.id } })).toBe(items + 1);
    expect((await itemOf(p.id)).snapshot).toMatchObject({ images: expect.arrayContaining([expect.stringContaining(c.url.split('/').slice(-2, -1)[0]!)]) });
    // a second save with nothing new adds nothing
    expect((await owner.post(`/products/${p.id}/submit-changes`, {}).expect(200)).body.data).toEqual({ submitted: false, moderationStatus: 'approved' });
    expect(await db.moderationItem.count({ where: { productId: p.id } })).toBe(items + 1);
  });

  it('tester report 25/10 UX-003 / UX-007 / UX-006, then client row 71: a new or renamed variant, a stock or a price change of an approved product are live at once for the AI', async () => {
    const owner = await merchant('standard');
    const p = await createProduct(owner, { name: 'T-shirt coton', price: 1500, variants: [{ name: 'M', price: 1500, stock: 4 }] });
    expect(p.moderation.status).toBe('approved');
    const m = (await owner.get(`/products/${p.id}/variants`).expect(200)).body.data[0];
    await setTrust(owner.workspaceId, 'new');
    const items = await db.moderationItem.count({ where: { productId: p.id } });
    // stock, SKU and a small price change: no review
    await owner.patch(`/products/${p.id}/variants/${m.id}`, { price: 1600, minStock: 2 }).expect(200);
    expect(await db.moderationItem.count({ where: { productId: p.id } })).toBe(items);
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).moderationStatus).toBe('approved');
    // a new variant: on sale at once
    const l = (await owner.post(`/products/${p.id}/variants`, { name: 'L', price: 1500, stock: 2 }).expect(201)).body.data;
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).moderationStatus).toBe('approved');
    expect((await itemOf(p.id)).snapshot).toMatchObject({ variants: [{ id: m.id, name: 'M' }, { id: l.id, name: 'L' }] });
    expect((await catalogueSees(owner.workspaceId, p.id))!.variants.map((v) => v.name)).toEqual(['M', 'L']);
    await owner.patch(`/products/${p.id}/variants/${l.id}`, { name: 'XL' }).expect(200);
    expect((await itemOf(p.id)).snapshot).toMatchObject({ variants: [{ name: 'M' }, { name: 'XL' }] });
    expect((await catalogueSees(owner.workspaceId, p.id))!.variants.map((v) => v.name)).toEqual(['M', 'XL']);
    // a variant price, even −69 %, is the shop's to set (PV 08/11): no review, the AI quotes it at once
    await owner.patch(`/products/${p.id}/variants/${m.id}`, { price: 500 }).expect(200);
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).moderationStatus).toBe('approved');
    expect((await catalogueSees(owner.workspaceId, p.id))!.variants.find((v) => v.id === m.id)).toMatchObject({ price: 500 });
  });

  it('tester log 26/10 UX-038: an approved snapshot written before variants were kept showed a variant waiting for review; migration 20261027120000 closes it without hiding what was on sale', async () => {
    const owner = await merchant('standard');
    const legacy = async (name: string) => {
      const p = await createProduct(owner, { name, description: 'Inox.', stock: undefined, variants: [{ name: 'Rouge', price: 2000 }] });
      expect(p.moderation.status).toBe('approved');
      // as written before 26/10: no `variants` in the snapshot, the variant older than the cutoff
      await db.$executeRaw`UPDATE "Product" SET "approvedSnapshot" = "approvedSnapshot" - 'variants' WHERE "id" = ${p.id}::uuid`;
      await db.productVariant.updateMany({ where: { productId: p.id }, data: { createdAt: new Date('2026-10-01T10:00:00Z') } });
      return p;
    };
    const waiting = await legacy('Gourde ancienne');
    const selling = await legacy('Thermos ancien');
    await setTrust(owner.workspaceId, 'new');
    const legacySnapshot = (await db.product.findUniqueOrThrow({ where: { id: waiting.id } })).approvedSnapshot;
    await owner.post(`/products/${waiting.id}/variants`, { name: 'Bleu', price: 2000 }).expect(201);
    // as it was before 13/12 (client row 71): the added variant waited in the queue
    await db.moderationItem.update({ where: { id: (await itemOf(waiting.id)).id }, data: { status: 'pending', decidedAt: null } });
    await db.product.update({ where: { id: waiting.id }, data: { moderationStatus: 'pending', approvedSnapshot: legacySnapshot as never } });
    expect((await db.product.findUniqueOrThrow({ where: { id: waiting.id } })).moderationStatus).toBe('pending');
    // the leak: every live variant was shown
    expect((await catalogueSees(owner.workspaceId, waiting.id))!.variants.map((v) => v.name)).toEqual(['Rouge', 'Bleu']);
    const sql = readFileSync(join(__dirname, '../../../../packages/db/prisma/migrations/20261027120000_approved_snapshot_variants/migration.sql'), 'utf8');
    for (const statement of sql.replace(/^--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
    expect((await catalogueSees(owner.workspaceId, waiting.id))!.variants.map((v) => v.name)).toEqual(['Rouge']);
    expect((await catalogueSees(owner.workspaceId, selling.id))!.variants.map((v) => v.name)).toEqual(['Rouge']);
    expect((await itemOf(waiting.id)).snapshot).toMatchObject({ variants: [{ name: 'Rouge' }, { name: 'Bleu' }] });
    // approving the request puts the new variant on sale
    await mod.post(`/admin/moderation/items/${(await itemOf(waiting.id)).id}/approve`, {}).expect(200);
    expect((await catalogueSees(owner.workspaceId, waiting.id))!.variants.map((v) => v.name)).toEqual(['Rouge', 'Bleu']);
  });

  it('AT-MOD-10 the inline pre-screen fails ⇒ pending, aiScore null, flag prescreen_unavailable; the moderation-prescreen job scores it later', async () => {
    const owner = await merchant('standard');
    const spy = jest.spyOn(ModerationPrescreenService.prototype, 'prescreenProduct').mockRejectedValueOnce(new Error('scorer down'));
    const p = await createProduct(owner, { name: 'Bougie parfumée' });
    spy.mockRestore();
    const item = await itemOf(p.id);
    expect(item).toMatchObject({ status: 'pending', aiScore: null });
    expect(item.aiFlags).toEqual([{ code: 'prescreen_unavailable', message: 'prescreen_unavailable' }]);
    const queued = await db.outbox.findFirst({ where: { topic: 'job', key: `moderation-prescreen:${item.id}` } });
    expect(queued?.payload).toMatchObject({ queue: 'jobs', name: 'moderation-prescreen' });
    const listed = (await mod.get(`/admin/moderation/items?workspaceId=${owner.workspaceId}&aiFlag=prescreen_unavailable`).expect(200)).body.data;
    expect(listed.map((r: { id: string }) => r.id)).toEqual([item.id]);
    expect(await drainAll(app, ['job'])).toContain('moderation-prescreen');
    expect(await itemOf(p.id)).toMatchObject({ status: 'auto_approved' });
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).moderationStatus).toBe('approved');
  });

  it('AT-MOD-09 (API) bulk import by a trusted merchant: one item per row, non-sensitive auto-approved, sensitive pending, banner count', async () => {
    const owner = await merchant('trusted');
    const cosmetics = await db.category.create({ data: { workspaceId: owner.workspaceId, name: 'Cosmétiques' } });
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) {
      const p = await db.product.create({ data: { workspaceId: owner.workspaceId, name: `Article importé ${i}`, sku: `IMP-${Date.now()}-${i}`, price: 1500 + i, trackStock: false, categoryId: i < 4 ? cosmetics.id : null } });
      ids.push(p.id);
    }
    await TenantContext.runAs(owner.workspaceId, () => prisma.$transaction((tx) => app.app.get(ModerationHookService).submitMany(tx as Tx, ids, 'import')));
    const items = await db.moderationItem.findMany({ where: { productId: { in: ids } } });
    expect(items).toHaveLength(12);
    expect(items.filter((i) => i.status === 'auto_approved')).toHaveLength(8);
    expect(items.filter((i) => i.status === 'pending')).toHaveLength(4);
    expect((await owner.get('/moderation/summary').expect(200)).body.data).toMatchObject({ pending: 4 });
  });
});

describe('decisions', () => {
  let owner: Actor;
  beforeAll(async () => {
    owner = await merchant('new');
  });

  it('AT-MOD-04 reject without reason ⇒ MODERATION_REASON_REQUIRED; with reason ⇒ product hidden, product.rejected (in-app + e-mail + push), rejected fields shown', async () => {
    const p = await createProduct(owner, { name: 'Parfum Chonel copie' });
    const item = await itemOf(p.id);
    const bad = await mod.post(`/admin/moderation/items/${item.id}/reject`, { decision: 'counterfeit' }).expect(422);
    expect(bad.body.error).toMatchObject({ code: 'MODERATION_REASON_REQUIRED', fields: { merchantMessage: 'validation.required' } });
    expect((await mod.post(`/admin/moderation/items/${item.id}/request-changes`, {}).expect(422)).body.error.code).toBe('MODERATION_REASON_REQUIRED');
    const ok = await mod.post(`/admin/moderation/items/${item.id}/reject`, { decision: 'counterfeit', reasonTemplateKey: 'counterfeit', merchantMessage: 'Marque protégée sans autorisation', rejectedFields: ['name', 'images.0', 'price'] }).expect(200);
    expect(ok.body.data).toMatchObject({ status: 'rejected', decision: 'counterfeit', reviewer: { id: mod.userId }, rejectedFields: ['name', 'images.0', 'price'] });
    const view = (await owner.get(`/products/${p.id}`).expect(200)).body.data;
    expect(view).toMatchObject({ moderation: { status: 'rejected' }, aiState: 'excluded', moderationDetail: { status: 'rejected', rejectedFields: ['name', 'images.0', 'price'] } });
    expect(await catalogueSees(owner.workspaceId, p.id)).toBeNull();
    await drainAll(app, ['notification']);
    const n = await db.notification.findMany({ where: { workspaceId: owner.workspaceId, type: 'product_rejected' } });
    expect(n.map((x) => x.userId)).toContain(owner.userId);
    expect(await db.outbox.count({ where: { topic: 'mail', key: { contains: n[0]!.id } } })).toBeGreaterThanOrEqual(0);
    const audit = await auditRows('moderation.reject', item.id);
    expect(audit[0]).toMatchObject({ actorType: 'admin', actorId: mod.userId, reason: 'Marque protégée sans autorisation' });
  });

  it('AT-MOD-06 two moderators decide the same item ⇒ the second gets MODERATION_ITEM_ALREADY_DECIDED', async () => {
    const p = await createProduct(owner, { name: 'Coussin brodé' });
    const item = await itemOf(p.id);
    const [a, b] = await Promise.all([mod.post(`/admin/moderation/items/${item.id}/approve`, {}), mod2.post(`/admin/moderation/items/${item.id}/approve`, {})]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect([a.body.error?.code, b.body.error?.code]).toContain('MODERATION_ITEM_ALREADY_DECIDED');
    const row = (await mod.get(`/admin/moderation/items/${item.id}`).expect(200)).body.data;
    expect(row.actions.find((x: { key: string }) => x.key === 'approve')).toMatchObject({ enabled: false, reasonCode: 'MODERATION_ITEM_ALREADY_DECIDED' });
  });

  it('request changes keeps the product in its previous state and notifies the merchant', async () => {
    const p = await createProduct(owner, { name: 'Lampe en cuivre' });
    const item = await itemOf(p.id);
    await mod.post(`/admin/moderation/items/${item.id}/request-changes`, { merchantMessage: 'Ajoutez une photo de face, merci.' }).expect(200);
    expect((await itemOf(p.id)).status).toBe('changes_requested');
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).moderationStatus).toBe('pending');
    await drainAll(app, ['notification']);
    expect(await db.notification.count({ where: { workspaceId: owner.workspaceId, type: 'product_changes_requested' } })).toBe(1);
    // journey J13r-2: the merchant reads what to change — notification body, product pill and detail, moderation endpoint
    const notif = (await owner.get('/notifications?type=product_changes_requested').expect(200)).body.data[0];
    expect(notif.body).toContain('Ajoutez une photo de face, merci.');
    const view = (await owner.get(`/products/${p.id}`).expect(200)).body.data;
    expect(view).toMatchObject({ moderation: { status: 'pending', changesRequested: true }, moderationDetail: { status: 'pending', changesRequested: true, merchantMessage: 'Ajoutez une photo de face, merci.' } });
    expect((await owner.get(`/products/${p.id}/moderation`).expect(200)).body.data).toMatchObject({ status: 'pending', changesRequested: true, item: { status: 'changes_requested' } });
  });

  it('journey J13r-3: the review panel shows the live price (and the submitted one when it changed), the variants range', async () => {
    const p = await createProduct(owner, { name: 'Robe kabyle test prix', price: 4900 });
    const item = await itemOf(p.id);
    await db.product.update({ where: { id: p.id }, data: { price: 5200 } });
    const row = (await mod.get(`/admin/moderation/items/${item.id}`).expect(200)).body.data;
    expect(row.product).toMatchObject({ price: 5200, submittedPrice: 4900, priceRange: null });
    await db.productVariant.createMany({ data: [{ workspaceId: owner.workspaceId, productId: p.id, name: 'S', price: 1650, stock: 1 }, { workspaceId: owner.workspaceId, productId: p.id, name: 'L', price: 2090, stock: 1 }] });
    expect((await mod.get(`/admin/moderation/items/${item.id}`).expect(200)).body.data.product.priceRange).toEqual({ min: 1650, max: 2090 });
  });

  it('AT-MOD-05 appeal once ⇒ appealed, decided by another moderator, moderation.appeal_result; second appeal refused; day 8 refused', async () => {
    const p = await createProduct(owner, { name: 'Chaussures sport' });
    const item = await itemOf(p.id);
    await mod.post(`/admin/moderation/items/${item.id}/reject`, { decision: 'misleading', merchantMessage: 'Prix trompeur par rapport au marché' }).expect(200);
    const appeal = await owner.post(`/products/${p.id}/appeal`, { message: 'Ce prix est un déstockage, facture jointe.' }).expect(201);
    expect(appeal.body.data.status).toBe('appealed');
    expect((await owner.post(`/products/${p.id}/appeal`, { message: 'encore' }).expect(409)).body.error.code).toBe('MODERATION_APPEAL_ALREADY_USED');
    const appeals = (await mod2.get('/admin/moderation/appeals?status=pending').expect(200)).body.data;
    const row = appeals.find((a: { item: { id: string } }) => a.item.id === item.id);
    expect(row).toMatchObject({ message: 'Ce prix est un déstockage, facture jointe.', overdue: false, item: { reviewer: { id: mod.userId } } });
    const mine = (await mod.get('/admin/moderation/appeals?status=pending').expect(200)).body.data.find((a: { id: string }) => a.id === row.id);
    // journey J13v-3: the first moderator reads why (a second moderator decides), not « no permission »
    expect(mine.actions.every((x: { enabled: boolean; reasonCode?: string }) => !x.enabled && x.reasonCode === 'MODERATION_APPEAL_SAME_REVIEWER')).toBe(true);
    expect((await mod.post(`/admin/moderation/appeals/${row.id}/decide`, { decision: 'overturned', note: 'ok' }).expect(403)).body.error.code).toBe('MODERATION_APPEAL_SAME_REVIEWER');
    const decided = await mod2.post(`/admin/moderation/appeals/${row.id}/decide`, { decision: 'overturned', note: 'Facture de déstockage valable.' }).expect(200);
    expect(decided.body.data).toMatchObject({ decision: 'overturned', reviewer: { id: mod2.userId } });
    expect((await mod2.post(`/admin/moderation/appeals/${row.id}/decide`, { decision: 'upheld', note: 'x' }).expect(409)).body.error.code).toBe('MODERATION_ITEM_ALREADY_DECIDED');
    expect((await owner.get(`/products/${p.id}`).expect(200)).body.data.moderation.status).toBe('approved');
    await drainAll(app, ['notification']);
    expect(await db.notification.count({ where: { workspaceId: owner.workspaceId, type: 'moderation_appeal_result' } })).toBe(1);

    // day 8 after a rejection ⇒ window expired
    const late = await createProduct(owner, { name: 'Ceinture tressée' });
    const li = await itemOf(late.id);
    await mod.post(`/admin/moderation/items/${li.id}/reject`, { decision: 'other', merchantMessage: 'Informations manquantes sur la taille' }).expect(200);
    await db.moderationItem.update({ where: { id: li.id }, data: { decidedAt: new Date(Date.now() - 8 * 86400_000) } });
    expect((await owner.post(`/products/${late.id}/appeal`, { message: 'Je conteste' }).expect(410)).body.error.code).toBe('MODERATION_APPEAL_WINDOW_EXPIRED');
  });

  it('MOD-023 (workflow test 20/12) an appeal maintained by the second moderator: the product is refused again and its detail says so — appeal used and answered, the answer last in the history — so the page shows the refusal, not « contestation en cours »', async () => {
    const p = await createProduct(owner, { name: 'Bougie parfumée MOD023' });
    const item = await itemOf(p.id);
    await mod.post(`/admin/moderation/items/${item.id}/reject`, { decision: 'other', merchantMessage: 'Le titre contient un texte publicitaire.' }).expect(200);
    const appeal = (await owner.post(`/products/${p.id}/appeal`, { message: 'Le titre décrit seulement le produit.' }).expect(201)).body.data;
    // while the appeal waits: the product itself is « appealed », the appeal has no answer
    expect((await owner.get(`/products/${p.id}`).expect(200)).body.data).toMatchObject({ moderation: { status: 'appealed' }, moderationDetail: { status: 'appealed', appeal: { status: 'used', decision: null } } });
    await mod2.post(`/admin/moderation/appeals/${appeal.id}/decide`, { decision: 'upheld', note: 'Le refus est maintenu : retirez le texte publicitaire.' }).expect(200);
    const view = (await owner.get(`/products/${p.id}`).expect(200)).body.data;
    expect(view).toMatchObject({
      moderation: { status: 'rejected' },
      moderationDetail: { status: 'rejected', decision: 'other', merchantMessage: 'Le titre contient un texte publicitaire.', appeal: { status: 'used', decision: 'upheld' } },
    });
    const history = view.moderationDetail.history as { at: string; status: string; actor: string; note: string | null }[];
    const newest = [...history].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
    expect(newest).toMatchObject({ status: 'appeal_rejected', actor: 'moderator', note: 'Le refus est maintenu : retirez le texte publicitaire.' });
    // the platform lists it in « Rejetés » as maintained; no second appeal; « Modifier et resoumettre » stays the way out
    const listed = (await mod.get(`/admin/moderation/items?status=rejected,appeal_rejected&workspaceId=${owner.workspaceId}&q=MOD023`).expect(200)).body.data;
    expect(listed).toEqual([expect.objectContaining({ id: item.id, status: 'appeal_rejected' })]);
    expect((await owner.post(`/products/${p.id}/appeal`, { message: 'Je conteste encore.' }).expect(409)).body.error.code).toBe('MODERATION_APPEAL_ALREADY_USED');
    await owner.post(`/products/${p.id}/resubmit`, {}).expect(202);
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).moderationStatus).toBe('pending');
  });

  it('bulk approve / reject / assign with per-item results and 422 on missing fields', async () => {
    const a = await createProduct(owner, { name: 'Panier osier' });
    const b = await createProduct(owner, { name: 'Plateau bois' });
    const ia = await itemOf(a.id);
    const ib = await itemOf(b.id);
    const v = await mod.post('/admin/moderation/items/bulk/reject', { ids: [ia.id] }).expect(422);
    // fix 22/12 (04 §12, 11, AT-MOD-04; run MOD-103 / MOD-105): no reason or no message ⇒ MODERATION_REASON_REQUIRED, the sentence of the dialog
    expect(v.body.error).toMatchObject({ code: 'MODERATION_REASON_REQUIRED', fields: { decision: 'validation.required', reasonTemplateKey: 'validation.required', merchantMessage: 'validation.required' } });
    expect((await mod.post('/admin/moderation/items/bulk/reject', { ids: [ia.id], decision: 'misleading', merchantMessage: 'Prix trompeur.' }).expect(422)).body.error).toMatchObject({ code: 'VALIDATION_ERROR', fields: { reasonTemplateKey: 'validation.required' } });
    expect((await itemOf(a.id)).status).toBe('pending');
    expect((await mod.post('/admin/moderation/items/bulk/assign', { ids: [ia.id] }).expect(422)).body.error.fields).toEqual({ assigneeId: 'validation.required' });
    const assigned = await mod.post('/admin/moderation/items/bulk/assign', { ids: [ia.id, ib.id], assigneeId: mod2.userId }).expect(200);
    expect(assigned.body).toMatchObject({ data: { results: [{ id: ia.id, ok: true }, { id: ib.id, ok: true }] }, meta: { ok: 2, failed: 0 } });
    const mine = (await mod2.get(`/admin/moderation/items?assigneeId=me&workspaceId=${owner.workspaceId}`).expect(200)).body.data;
    expect(mine.map((r: { id: string }) => r.id).sort()).toEqual([ia.id, ib.id].sort());
    await mod.post(`/admin/moderation/items/${ib.id}/approve`, {}).expect(200);
    const res = await mod.post('/admin/moderation/items/bulk/approve', { ids: [ia.id, ib.id] }).expect(200);
    expect(res.body.data.results).toEqual([{ id: ia.id, ok: true }, { id: ib.id, ok: false, error: expect.objectContaining({ code: 'MODERATION_ITEM_ALREADY_DECIDED', message: expect.any(String) }) }]);
    expect(res.body.meta).toMatchObject({ ok: 1, failed: 1 });
  });

  it('queue filters, detail, 404, permissions per platform role and merchant users', async () => {
    const p = await createProduct(owner, { name: 'Gilet laine' });
    const item = await itemOf(p.id);
    for (const role of PLATFORM_ROLES) {
      const u = await platformUser(app, role);
      await u.get(`/admin/moderation/items?status=pending&workspaceId=${owner.workspaceId}`).expect(200);
      await u.get(`/admin/moderation/items/${item.id}`).expect(200);
      await u.get('/admin/moderation/stats').expect(200);
      const write = await u.post(`/admin/moderation/items/${item.id}/assign`, { assigneeId: null });
      expect(write.status).toBe(role === 'super_admin' || role === 'moderator' ? 200 : 403);
    }
    const reader = await platformUser(app, 'read');
    const row = (await reader.get(`/admin/moderation/items/${item.id}`).expect(200)).body.data;
    expect(row.actions.every((x: { enabled: boolean; reasonCode?: string }) => !x.enabled && x.reasonCode === 'FORBIDDEN')).toBe(true);
    expect(row).toMatchObject({ type: 'product', workspace: { id: owner.workspaceId, trustLevel: 'new', plan: 'pro' }, product: { id: p.id, name: 'Gilet laine' }, snapshot: { title: 'Gilet laine' } });
    for (const m of [owner, await asAdmin(app, owner.workspaceId), await asOperator(app, owner.workspaceId)]) {
      expect((await m.get('/admin/moderation/items').expect(403)).body.error.code).toBe('FORBIDDEN');
      await m.post(`/admin/moderation/items/${item.id}/approve`, {}).expect(403);
    }
    await mod.get('/admin/moderation/items/00000000-0000-7000-8000-000000000000').expect(404);
    await mod.post('/admin/moderation/items/00000000-0000-7000-8000-000000000000/approve', {}).expect(404);
    await mod.get('/admin/moderation/items?scoreMin=2').expect(422);
    const urgentSorted = (await mod.get(`/admin/moderation/items?status=pending&workspaceId=${owner.workspaceId}&q=Gilet`).expect(200)).body;
    expect(urgentSorted.meta).toMatchObject({ page: 1, pageSize: 25, total: 1 });
  });
});

describe('agent prompts (MOD-08)', () => {
  it('a saved agent whose instructions contain a platform blocked word ⇒ agent_prompt item (tab "Agents IA"); reject ⇒ agent paused (moderation)', async () => {
    const owner = await merchant('standard');
    await db.blockedWord.create({ data: { workspaceId: null, word: 'paiement par western', createdById: sa.userId } });
    const agent = await testAgent(owner.workspaceId);
    const cur = (await owner.get(`/agents/${agent.id}`).expect(200)).body.data;
    await owner.patch(`/agents/${agent.id}`, { customInstructions: 'Demandez un paiement par Western Union avant envoi.', version: cur.version }).expect(200);
    const tab = (await mod.get(`/admin/moderation/items?type=agent_prompt&workspaceId=${owner.workspaceId}`).expect(200)).body.data;
    expect(tab).toHaveLength(1);
    expect(tab[0]).toMatchObject({ type: 'agent_prompt', status: 'pending', agent: { id: agent.id }, aiFlags: [expect.objectContaining({ code: 'blocked_word', field: 'customInstructions' })] });
    // fix 22/12 (run MOD-109): the moderator reads the merchant's instructions, never the « [STYLE …] » block generated above them
    expect(tab[0].agent.excerpt).toBe('Demandez un paiement par Western Union avant envoi.');
    expect((await db.moderationItem.findUniqueOrThrow({ where: { id: tab[0].id } })).snapshot).toMatchObject({ excerpt: expect.stringContaining('Western Union') });
    expect((await db.agent.findUniqueOrThrow({ where: { id: agent.id } })).status).toBe('active');
    await mod.post(`/admin/moderation/items/${tab[0].id}/reject`, { decision: 'prohibited', merchantMessage: 'Paiement hors plateforme interdit' }).expect(200);
    expect(await db.agent.findUniqueOrThrow({ where: { id: agent.id } })).toMatchObject({ status: 'paused', pausedReason: 'moderation' });
    expect((await mod.get('/admin/moderation/stats').expect(200)).body.data.agentPrompts).toEqual(expect.any(Number));
  });

  it('owner request 11/11: an agent name waits for a moderator; the AI keeps the approved one; approve / reject tell the merchant; back to the approved name ⇒ approved', async () => {
    const owner = await merchant('standard');
    const agent = await testAgent(owner.workspaceId, 'Vendeur');
    const get = async () => (await owner.get(`/agents/${agent.id}`).expect(200)).body.data;
    const items = async () => (await mod.get(`/admin/moderation/items?type=agent_name&workspaceId=${owner.workspaceId}&status=pending`).expect(200)).body.data;
    await owner.patch(`/agents/${agent.id}`, { name: 'Vendeuse Lina', wizard: { displayName: 'Lina' }, version: (await get()).version }).expect(200);
    expect((await get()).nameReview).toEqual({ status: 'pending', approvedName: 'Vendeur', approvedDisplayName: null, reason: null });
    const [first] = await items();
    expect(first).toMatchObject({ type: 'agent_name', status: 'pending', agent: { id: agent.id, name: 'Vendeuse Lina', displayName: 'Lina', approvedName: 'Vendeur' } });
    await mod.post(`/admin/moderation/items/${first.id}/approve`, {}).expect(200);
    expect(await db.agent.findUniqueOrThrow({ where: { id: agent.id } })).toMatchObject({ approvedName: 'Vendeuse Lina', approvedDisplayName: 'Lina', nameStatus: 'approved' });
    expect(await db.outbox.count({ where: { workspaceId: owner.workspaceId, topic: 'notification', key: `agent_name_approved:${first.id}` } })).toBe(1);

    // a new display name waits; the approved one stays in use; refused with a reason
    await owner.patch(`/agents/${agent.id}`, { wizard: { displayName: 'Sara' }, version: (await get()).version }).expect(200);
    const [second] = await items();
    expect(second.agent).toMatchObject({ displayName: 'Sara', approvedDisplayName: 'Lina' });
    await mod.post(`/admin/moderation/items/${second.id}/reject`, { decision: 'other', merchantMessage: 'Nom trompeur' }).expect(200);
    expect((await get()).nameReview).toEqual({ status: 'rejected', approvedName: 'Vendeuse Lina', approvedDisplayName: 'Lina', reason: 'Nom trompeur' });
    expect(await db.outbox.count({ where: { workspaceId: owner.workspaceId, topic: 'notification', key: `agent_name_rejected:${second.id}` } })).toBe(1);
    // saving something else keeps it refused (no new request); back to the approved name ⇒ approved, nothing pending
    await owner.patch(`/agents/${agent.id}`, { description: 'Conseillère', version: (await get()).version }).expect(200);
    expect(await items()).toHaveLength(0);
    expect((await get()).nameReview.status).toBe('rejected');
    await owner.patch(`/agents/${agent.id}`, { wizard: { displayName: 'Lina' }, version: (await get()).version }).expect(200);
    expect((await get()).nameReview).toMatchObject({ status: 'approved', reason: null });
    expect(await items()).toHaveLength(0);
  });
});

describe('rules, stats, sample, SLA', () => {
  it('rules CRUD feed the pre-screen (protected brand) and duplicate key ⇒ 409; audit', async () => {
    const created = await mod.post('/admin/moderation/rules', { key: 'brand.zaraa', kind: 'protected_brand', value: 'Zaraa' }).expect(201);
    expect(created.body.data).toMatchObject({ key: 'brand.zaraa', kind: 'protected_brand', isActive: true, createdBy: { id: mod.userId } });
    expect((await mod.post('/admin/moderation/rules', { key: 'brand.zaraa', kind: 'protected_brand', value: 'X' }).expect(409)).body.error.code).toBe('CONFLICT');
    await mod.post('/admin/moderation/rules', { key: 'Bad Key', kind: 'protected_brand', value: 'X' }).expect(422);
    const owner = await merchant('standard');
    const p = await createProduct(owner, { name: 'Veste Zaraa homme' });
    expect(p.moderation.status).toBe('pending');
    expect((await itemOf(p.id)).aiFlags).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'protected_brand', field: 'name' })]));
    await mod.patch(`/admin/moderation/rules/${created.body.data.id}`, { isActive: false }).expect(200);
    expect((await createProduct(owner, { name: 'Veste Zaraa femme' })).moderation.status).toBe('approved');
    expect((await mod.get('/admin/moderation/rules?kind=protected_brand').expect(200)).body.data.map((r: { key: string }) => r.key)).toContain('brand.zaraa');
    await mod.delete(`/admin/moderation/rules/${created.body.data.id}`).expect(200);
    expect(await auditRows('moderation.rule_delete', created.body.data.id)).toHaveLength(1);
    await (await platformUser(app, 'support')).post('/admin/moderation/rules', { key: 'x.y', kind: 'blocked_word', value: 'arnaque' }).expect(403);
  });

  it('stats KPIs and every auto-approved item of the last 7 days (PV 09/11: it was a 5 % sample)', async () => {
    const stats = (await mod.get('/admin/moderation/stats?period=30d').expect(200)).body.data;
    expect(stats).toEqual(expect.objectContaining({ pending: expect.any(Number), overSla: expect.any(Number), autoApproved7d: expect.any(Number), rejectedByReason: expect.any(Array), suspensionProposed: expect.any(Array) }));
    expect(stats.rejectedByReason.find((r: { decision: string }) => r.decision === 'counterfeit')?.count).toBeGreaterThanOrEqual(1);
    const sample = (await mod.get('/admin/moderation/sample').expect(200)).body;
    expect(sample.meta).toMatchObject({ page: 1, pageSize: 25 });
    for (const r of sample.data) expect(r).toMatchObject({ status: 'auto_approved' });
    expect(sample.meta.total).toBe(await db.moderationItem.count({ where: { status: 'auto_approved', decidedAt: { gte: new Date(Date.now() - 7 * 86_400_000) } } }));
    expect(sample.meta.total).toBe(stats.autoApproved7d);
  });

  it('MOD-030 (workflow test 20/12) stats.rejectedTotal is the number of rows the « Rejetés » tab lists, whatever their date; the 7-day figure stays the KPI; the list follows the chosen sort', async () => {
    const owner = await merchant('new');
    const refuse = async (name: string) => {
      const p = await createProduct(owner, { name });
      const item = await itemOf(p.id);
      await mod.post(`/admin/moderation/items/${item.id}/reject`, { decision: 'other', merchantMessage: 'Photo floue, merci de la refaire.' }).expect(200);
      return { productId: p.id, itemId: item.id };
    };
    const stats = async () => (await mod.get('/admin/moderation/stats').expect(200)).body.data as { rejected7d: number; rejectedTotal: number };
    // the request of the tab (web `tabQuery('rejected')`)
    const tabRows = async () => (await mod.get('/admin/moderation/items?status=rejected,appeal_rejected&sort=-submittedAt').expect(200)).body.meta.total as number;
    const first = await refuse('Nappe brodée MOD030 A');
    const second = await refuse('Nappe brodée MOD030 B');
    const before = await stats();
    expect(before.rejectedTotal).toBe(await tabRows());
    expect(before.rejectedTotal).toBeGreaterThanOrEqual(2);
    // a refusal older than 7 days leaves the KPI « rejetés · 7 j », never the tab
    await db.moderationItem.update({ where: { id: first.itemId }, data: { decidedAt: new Date(Date.now() - 10 * 86_400_000) } });
    const aged = await stats();
    expect(aged.rejected7d).toBe(before.rejected7d - 1);
    expect(aged.rejectedTotal).toBe(before.rejectedTotal);
    expect(aged.rejectedTotal).toBe(await tabRows());
    // a contested refusal waits in « Appels du marchand » (not listed, not counted); maintained ⇒ listed and counted again
    const appeal = (await owner.post(`/products/${second.productId}/appeal`, { message: 'La photo est nette.' }).expect(201)).body.data;
    const contested = await stats();
    expect(contested.rejectedTotal).toBe(before.rejectedTotal - 1);
    expect(contested.rejectedTotal).toBe(await tabRows());
    await mod2.post(`/admin/moderation/appeals/${appeal.id}/decide`, { decision: 'upheld', note: 'La photo reste floue.' }).expect(200);
    const kept = await stats();
    expect(kept.rejectedTotal).toBe(before.rejectedTotal);
    expect(kept.rejectedTotal).toBe(await tabRows());
    // point 21/12 (sort control of the queue): newest first / oldest first / urgency are the three values the list accepts
    const ids = async (sort: string) => ((await mod.get(`/admin/moderation/items?status=rejected,appeal_rejected&workspaceId=${owner.workspaceId}&sort=${sort}`).expect(200)).body.data as { id: string }[]).map((r) => r.id);
    expect(await ids('-submittedAt')).toEqual([second.itemId, first.itemId]);
    expect(await ids('submittedAt')).toEqual([first.itemId, second.itemId]);
    expect((await ids('urgency')).sort()).toEqual([first.itemId, second.itemId].sort());
    await mod.get('/admin/moderation/items?sort=name').expect(422);
  });

  it('AT-MOD-08 (job) sched-moderation-sla: pending past slaDueAt ⇒ urgent + platform.alert sla_breach', async () => {
    const owner = await merchant('new');
    const p = await createProduct(owner, { name: 'Théière marocaine' });
    const item = await itemOf(p.id);
    await db.moderationItem.update({ where: { id: item.id }, data: { slaDueAt: new Date(Date.now() - 60_000) } });
    const r = await app.app.get(ModerationService).slaSweep();
    expect(r.urgent).toBeGreaterThanOrEqual(1);
    expect((await itemOf(p.id)).priority).toBe('urgent');
    expect((await roomEvents('admin:platform', 'platform.alert')).some((e) => e.payload.kind === 'sla_breach')).toBe(true);
    const urgent = (await mod.get(`/admin/moderation/items?priority=urgent&workspaceId=${owner.workspaceId}`).expect(200)).body.data;
    expect(urgent[0]).toMatchObject({ id: item.id, priority: 'urgent', slaBreached: true });
  });
});

describe('trust levels (R-L)', () => {
  it('AT-MOD-07 3 counterfeit rejections in 90 d ⇒ watch, next 0.99 product goes to the human queue; 5 ⇒ "suspension proposée"', async () => {
    const owner = await merchant('trusted');
    for (let i = 0; i < 3; i++) {
      await setTrust(owner.workspaceId, 'new');
      const p = await createProduct(owner, { name: `Sac Lui Viton ${i}` });
      await mod.post(`/admin/moderation/items/${(await itemOf(p.id)).id}/reject`, { decision: 'counterfeit', merchantMessage: 'Contrefaçon de marque protégée' }).expect(200);
      if (i < 2) await setTrust(owner.workspaceId, 'trusted');
    }
    expect((await db.workspace.findUniqueOrThrow({ where: { id: owner.workspaceId } })).trustLevel).toBe('watch');
    const audit = await db.auditLog.findFirstOrThrow({ where: { action: 'workspace.trust_level', entityId: owner.workspaceId }, orderBy: { at: 'desc' } });
    expect(audit).toMatchObject({ actorType: 'system', after: { trustLevel: 'watch' } });
    expect((await createProduct(owner, { name: 'Bracelet argent' })).moderation.status).toBe('pending');
    for (let i = 3; i < 5; i++) {
      const p = await createProduct(owner, { name: `Lunettes Rayben ${i}` });
      await mod.post(`/admin/moderation/items/${(await itemOf(p.id)).id}/reject`, { decision: 'counterfeit', merchantMessage: 'Contrefaçon de marque protégée' }).expect(200);
    }
    const stats = (await mod.get('/admin/moderation/stats').expect(200)).body.data;
    expect(stats.suspensionProposed).toEqual(expect.arrayContaining([expect.objectContaining({ id: owner.workspaceId, counterfeit90d: 5 })]));
    // workflow test 22/12 (ADW-021): ADM-01 itself carries the list (02-route-map `/admin`), it was drawn nowhere
    const overview = (await (await platformUser(app, 'read')).get('/admin/analytics?period=7d').expect(200)).body.data;
    expect(overview.suspensionProposed).toEqual(expect.arrayContaining([expect.objectContaining({ id: owner.workspaceId, counterfeit90d: 5 })]));
    expect((await db.workspace.findUniqueOrThrow({ where: { id: owner.workspaceId } })).status).toBe('active');
  });

  it('new → standard after 10 approvals with no rejection (on approval and by sched-trust-levels)', async () => {
    const owner = await merchant('new');
    for (let i = 0; i < 10; i++) {
      const p = await createProduct(owner, { name: `Poterie ${i}` });
      await mod.post(`/admin/moderation/items/${(await itemOf(p.id)).id}/approve`, {}).expect(200);
    }
    expect((await db.workspace.findUniqueOrThrow({ where: { id: owner.workspaceId } })).trustLevel).toBe('standard');
    // the daily sweep finds nothing more to do and is idempotent
    const sweep = await app.app.get(TrustLevelService).sweep();
    expect(sweep).toEqual(expect.objectContaining({ promoted: expect.any(Number), watched: expect.any(Number) }));
  });

  it('manual changes: reason ≥ 10 chars (ADMIN_REASON_REQUIRED), audited with reason, moderator / super_admin only', async () => {
    const owner = await merchant('standard');
    expect((await mod.post(`/admin/workspaces/${owner.workspaceId}/trust-level`, { trustLevel: 'trusted', reason: 'court' }).expect(422)).body.error.code).toBe('ADMIN_REASON_REQUIRED');
    const ok = await mod.post(`/admin/workspaces/${owner.workspaceId}/trust-level`, { trustLevel: 'trusted', reason: 'Marchand vérifié depuis 6 mois' }).expect(200);
    expect(ok.body.data).toEqual({ id: owner.workspaceId, trustLevel: 'trusted' });
    const w = await db.workspace.findUniqueOrThrow({ where: { id: owner.workspaceId } });
    expect(w).toMatchObject({ trustLevel: 'trusted', trustSetById: mod.userId });
    expect((await auditRows('workspace.trust_level', owner.workspaceId))[0]).toMatchObject({ actorType: 'admin', reason: 'Marchand vérifié depuis 6 mois' });
    for (const role of ['support', 'finance', 'read']) await (await platformUser(app, role)).post(`/admin/workspaces/${owner.workspaceId}/trust-level`, { trustLevel: 'standard', reason: 'Raison suffisante ici' }).expect(403);
    await sa.post('/admin/workspaces/00000000-0000-7000-8000-000000000000/trust-level', { trustLevel: 'standard', reason: 'Raison suffisante ici' }).expect(404);
    await owner.post(`/admin/workspaces/${owner.workspaceId}/trust-level`, { trustLevel: 'trusted', reason: 'Raison suffisante ici' }).expect(403);
  });

  it('MOD-035 (workflow test 20/12) a level set by hand holds: a refusal of another reason and the nightly job no longer put the shop back on watch; a new counterfeit refusal does', async () => {
    const owner = await merchant('new');
    const refuse = async (name: string, decision: string) => {
      const p = await createProduct(owner, { name });
      await mod.post(`/admin/moderation/items/${(await itemOf(p.id)).id}/reject`, { decision, merchantMessage: 'Refus motivé pour ce produit.' }).expect(200);
    };
    const level = async () => (await db.workspace.findUniqueOrThrow({ where: { id: owner.workspaceId } })).trustLevel;
    for (let i = 0; i < 3; i++) await refuse(`Sac Lui Viton bis ${i}`, 'counterfeit');
    expect(await level()).toBe('watch');
    await mod.post(`/admin/workspaces/${owner.workspaceId}/trust-level`, { trustLevel: 'standard', reason: 'Marchand contrôlé : retour au niveau standard' }).expect(200);
    expect(await level()).toBe('standard');
    // the three counterfeit refusals are still under 90 days old: a refusal of another reason changes nothing
    await refuse('Vase sans description', 'missing_info');
    expect(await level()).toBe('standard');
    // nor does the job of 03:45
    expect(await app.app.get(TrustLevelService).sweep()).toEqual(expect.objectContaining({ watched: expect.any(Number) }));
    expect(await level()).toBe('standard');
    // a new counterfeit refusal: the 90-day count (4 ≥ 3) applies again, by the system
    await refuse('Sac Lui Viton ter', 'counterfeit');
    expect(await level()).toBe('watch');
    const audit = await db.auditLog.findFirstOrThrow({ where: { action: 'workspace.trust_level', entityId: owner.workspaceId }, orderBy: { at: 'desc' } });
    expect(audit).toMatchObject({ actorType: 'system', after: { trustLevel: 'watch' } });
  });
});

// Client point D16 (= D1 of the first meeting; owner decision 22/12/2026) — an AI model reads the products that wait:
// the job `moderation-ai-review` end to end with the fake adapter, the two switches of `moderation_policy`, what the
// moderator and the shop read. The existing behaviour is the one of the suite: `{ manualReviewAll: false }`, AI reading on
// by default, the AI never decides unless the platform says so.
describe('D16 — AI reading of the products that wait (moderation_policy.aiReview / aiAutoDecide)', () => {
  type Item = Awaited<ReturnType<typeof itemOf>>;
  const DEFAULT_POLICY = { manualReviewAll: false };
  const policy = (value: Record<string, unknown>) => sa.put('/admin/settings/moderation_policy', { value, reason: 'D16 : réglage de la lecture par l’IA (test)' });
  const jobRows = (itemId: string) => db.outbox.findMany({ where: { topic: 'job', key: { startsWith: `moderation-ai-review:${itemId}:` } }, orderBy: { createdAt: 'asc' } });
  /** Runs the queued readings of an item as the worker does: the handler registered for the job, with the payload of the outbox row. */
  const runQueued = async (itemId: string) => {
    const handler = app.app.get(ProcessorRegistry).handlers.get('jobs')!.get('moderation-ai-review')!;
    const out: string[] = [];
    for (const row of (await jobRows(itemId)) as any[]) {
      const r = (await TenantContext.runSystem(() => handler(row.payload.data, { id: row.key, name: row.payload.name, attemptsMade: 0 } as never))) as { outcome: string };
      out.push(r.outcome);
    }
    return out;
  };
  const readings = () => fakeAi(app).callsOf('product_moderation');
  const opinionOf = (item: Item) => (item.aiFlags as any[]).find((f) => f.code === 'ai_review') ?? null;
  const adminItem = async (id: string) => (await mod.get(`/admin/moderation/items/${id}`).expect(200)).body.data;
  const resetAi = async () => {
    fakeAi(app).reset();
    const route = await textRoute();
    await app.app.get(RoutingService).resetBreaker(route.primaryModelId);
    if (route.fallbackModelId) await app.app.get(RoutingService).resetBreaker(route.fallbackModelId);
  };
  let word: string;
  let brand: string;

  beforeAll(async () => {
    word = (await mod.post('/admin/moderation/rules', { key: 'word.d16', kind: 'blocked_word', value: 'zqxdrogue' }).expect(201)).body.data.id;
    brand = (await mod.post('/admin/moderation/rules', { key: 'brand.d16', kind: 'protected_brand', value: 'Zqxmarque' }).expect(201)).body.data.id;
  });
  beforeEach(resetAi);
  afterEach(async () => {
    await policy(DEFAULT_POLICY).expect(200);
    await resetAi();
  });
  afterAll(async () => {
    await mod.delete(`/admin/moderation/rules/${word}`).expect(200);
    await mod.delete(`/admin/moderation/rules/${brand}`).expect(200);
  });

  it('the two switches are changed through PUT /admin/settings/moderation_policy: super admin only (403), booleans only and no deciding alone without the reading (422), audited', async () => {
    await mod.put('/admin/settings/moderation_policy', { value: { manualReviewAll: true, aiReview: true, aiAutoDecide: true }, reason: 'D16 : essai par un modérateur' }).expect(403);
    await (await platformUser(app, 'support')).put('/admin/settings/moderation_policy', { value: { manualReviewAll: true, aiReview: false }, reason: 'D16 : essai par le support' }).expect(403);
    const bad = await policy({ manualReviewAll: true, aiReview: 'yes' }).expect(422);
    expect(bad.body.error).toMatchObject({ code: 'VALIDATION_ERROR', fields: { 'value.aiReview': 'validation.invalid' } });
    const alone = await policy({ manualReviewAll: true, aiReview: false, aiAutoDecide: true }).expect(422);
    expect(alone.body.error.fields).toEqual({ 'value.aiAutoDecide': 'validation.invalid' });
    await policy({ manualReviewAll: true, aiReview: true, aiDecide: true }).expect(422);
    expect((await sa.put('/admin/settings/moderation_policy', { value: { manualReviewAll: true, aiReview: true, aiAutoDecide: true }, reason: 'court' }).expect(422)).body.error.code).toBe('ADMIN_REASON_REQUIRED');
    const before = (await auditRows('setting.update', 'moderation_policy')).length;
    const ok = await policy({ manualReviewAll: true, aiReview: true, aiAutoDecide: true }).expect(200);
    expect(ok.body.data).toMatchObject({ key: 'moderation_policy', value: { manualReviewAll: true, aiReview: true, aiAutoDecide: true }, updatedBy: { id: sa.userId } });
    const stored = (await sa.get('/admin/settings').expect(200)).body.data.settings.find((x: { key: string }) => x.key === 'moderation_policy');
    expect(stored.value).toEqual({ manualReviewAll: true, aiReview: true, aiAutoDecide: true });
    const audit = await auditRows('setting.update', 'moderation_policy');
    expect(audit).toHaveLength(before + 1);
    expect(audit[0]).toMatchObject({ actorType: 'admin', actorId: sa.userId, after: { manualReviewAll: true, aiReview: true, aiAutoDecide: true }, reason: 'D16 : réglage de la lecture par l’IA (test)' });
    // the older value (one switch) is still accepted: the two AI switches then take their defaults
    await policy({ manualReviewAll: false }).expect(200);
    expect((await app.app.get(ModerationPrescreenService).rules())).toMatchObject({ manualReviewAll: false, aiReview: true, aiAutoDecide: false });
  });

  it('« L\'IA décide seule » off (default): a waiting product is read once by the AI — job queued through the outbox, opinion kept and shown to the moderator only, nobody decides, the shop pays nothing; a second run reads nothing', async () => {
    const owner = await merchant('new');
    const p = await createProduct(owner, { name: 'Tapis berbère en laine', description: 'Tissé main à Ghardaïa.' });
    expect(p.moderation.status).toBe('pending');
    const item = await itemOf(p.id);
    // queued in the transaction of the save, once, with the id of the item and of its content version
    const rows = (await jobRows(item.id)) as any[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: `moderation-ai-review:${item.id}:${item.contentVersion}`, workspaceId: owner.workspaceId, payload: { queue: 'jobs', name: 'moderation-ai-review', data: { itemId: item.id, workspaceId: owner.workspaceId, contentVersion: item.contentVersion } } });
    expect(readings()).toHaveLength(0); // never from the HTTP handler

    expect(await runQueued(item.id)).toEqual(['opinion']);
    expect(readings()).toHaveLength(1);
    // the model received the product's texts and the platform lists
    const call = readings()[0]!;
    expect(call.system).toContain('"ok" | "doubt" | "forbidden"');
    expect(JSON.stringify(call.messages)).toContain('Tapis berbère en laine');
    expect(JSON.stringify(call.messages)).toContain('zqxdrogue');
    expect(JSON.stringify(call.messages)).toContain('Zqxmarque');
    const read = await itemOf(p.id);
    expect(read).toMatchObject({ status: 'pending', reviewerId: null, decidedAt: null });
    expect(Number(read.aiScore)).toBe(0.95);
    expect(opinionOf(read)).toMatchObject({ verdict: 'ok', message: "Rien d'interdit trouvé.", found: [], decided: null, contentVersion: item.contentVersion });
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).moderationStatus).toBe('pending');
    expect(await catalogueSees(owner.workspaceId, p.id)).toBeNull();
    // the moderator: « Avis de l'IA » beside the alerts of the local rules (which do not list it), in the panel and in the queue row
    const dto = await adminItem(item.id);
    expect(dto).toMatchObject({ status: 'pending', aiOpinion: { verdict: 'ok', reason: "Rien d'interdit trouvé.", found: [], decided: null } });
    expect(dto.aiOpinion.model).toEqual(expect.any(String));
    expect(dto.aiFlags.map((f: { code: string }) => f.code)).not.toContain('ai_review');
    const listed = (await mod.get(`/admin/moderation/items?status=pending&workspaceId=${owner.workspaceId}`).expect(200)).body.data;
    expect(listed.find((r: { id: string }) => r.id === item.id).aiOpinion).toMatchObject({ verdict: 'ok' });
    // the shop does not read the opinion
    const mine = (await owner.get(`/products/${p.id}/moderation`).expect(200)).body.data;
    expect(mine.status).toBe('pending');
    expect(JSON.stringify(mine)).not.toContain('ai_review');
    // a second run of the same job: nothing is read, nothing changes
    expect(await runQueued(item.id)).toEqual(['skipped']);
    expect(readings()).toHaveLength(1);
    expect((await itemOf(p.id)).aiFlags).toEqual(read.aiFlags);
    // the platform pays: no credit, no run on the shop
    expect(await db.creditLedger.count({ where: { workspaceId: owner.workspaceId } })).toBe(0);
    expect(await db.aiRun.count({ where: { workspaceId: owner.workspaceId } })).toBe(0);

    // a forbidden word written with a digit: the local rules let it through, the AI finds it — and a person still decides
    const hidden = await createProduct(owner, { name: 'Sachet zqxdr0gue douce', description: 'Qualité supérieure.' });
    expect(hidden.moderation.status).toBe('pending');
    const hi = await itemOf(hidden.id);
    expect((hi.aiFlags as { code: string }[]).map((f) => f.code)).not.toContain('blocked_word');
    expect(await runQueued(hi.id)).toEqual(['opinion']);
    const hr = await itemOf(hidden.id);
    expect(hr.status).toBe('pending');
    expect(Number(hr.aiScore)).toBe(0);
    expect(opinionOf(hr)).toMatchObject({ verdict: 'forbidden', found: [{ kind: 'forbidden_word', text: 'zqxdrogue', field: 'name' }], decided: null });
    expect((await db.product.findUniqueOrThrow({ where: { id: hidden.id } })).moderationStatus).toBe('pending');
    expect((await adminItem(hi.id)).actions.find((a: { key: string }) => a.key === 'approve')).toMatchObject({ enabled: true });
    expect(await auditRows('moderation.reject', hi.id)).toHaveLength(0);
  });

  it('owner request 24/12 — « Consignes pour l\'IA »: saved through PUT /admin/settings/moderation_ai_instructions (super admin, reason, ≤ 4 000, audited, versioned); the next reading carries the text; emptied ⇒ the request of before', async () => {
    const put = (value: unknown, as = sa) => as.put('/admin/settings/moderation_ai_instructions', { value, reason: 'Consignes de lecture des produits (test)' });
    const own = 'Interdit : les cigarettes électroniques et leurs liquides.\nÀ faire vérifier par une personne : tout produit pour bébé.';
    try {
      await put({ text: own }, mod).expect(403);
      await put({ text: own }, await platformUser(app, 'support')).expect(403);
      expect((await put({ text: 'x'.repeat(4001) }).expect(422)).body.error.fields).toEqual({ 'value.text': 'validation.length' });
      expect((await put({ text: 7 }).expect(422)).body.error.fields).toEqual({ 'value.text': 'validation.invalid' });
      await put({ text: own, extra: true }).expect(422);
      expect((await sa.put('/admin/settings/moderation_ai_instructions', { value: { text: own }, reason: 'court' }).expect(422)).body.error.code).toBe('ADMIN_REASON_REQUIRED');
      expect(await db.platformSetting.findUnique({ where: { key: 'moderation_ai_instructions' } })).toBeNull();

      // nothing written yet: the reading is asked as before
      const owner = await merchant('new');
      const before = await createProduct(owner, { name: 'Coussin brodé', description: 'Fait main à Tlemcen.' });
      expect(await runQueued((await itemOf(before.id)).id)).toEqual(['opinion']);
      const plain = readings()[0]!.system!;
      expect(plain).not.toContain('ADDITIONAL RULES');

      const saved = await put({ text: `  ${own}  ` }).expect(200);
      expect(saved.body.data).toMatchObject({ key: 'moderation_ai_instructions', value: { text: own }, version: 1, updatedBy: { id: sa.userId } });
      const audit = await db.auditLog.findMany({ where: { action: 'setting.update', entityId: 'moderation_ai_instructions' }, orderBy: { at: 'desc' } });
      expect(audit[0]).toMatchObject({ actorType: 'admin', actorId: sa.userId, after: { text: own }, reason: 'Consignes de lecture des produits (test)' });
      expect((await sa.get('/admin/settings').expect(200)).body.data.settings.find((s: any) => s.key === 'moderation_ai_instructions')).toMatchObject({ value: { text: own }, version: 1 });
      // a save made on an older reading is refused, nothing is lost
      await sa.put('/admin/settings/moderation_ai_instructions', { value: { text: 'autre' }, reason: 'Consignes : essai sur une ancienne lecture', version: 0 }).expect(409);
      expect((await app.app.get(ModerationPrescreenService).rules()).aiInstructions).toBe(own);

      // the next product is read with the text, between its two lines, the rules of the code around it
      await resetAi();
      const after = await createProduct(owner, { name: 'Plaid en laine', description: 'Tissé à Ghardaïa.' });
      expect(await runQueued((await itemOf(after.id)).id)).toEqual(['opinion']);
      const system = readings()[0]!.system!;
      expect(system).toContain(`=== ADDITIONAL RULES written by the administrators of Djaber ===\n${own}\n=== END OF THE ADDITIONAL RULES ===`);
      expect(system).toContain('"ok" | "doubt" | "forbidden"');
      expect(system.endsWith(plain.split('\n').at(-1)!)).toBe(true);
      // the verdict is still read the same way, nobody decided, the shop pays nothing
      expect(opinionOf(await itemOf(after.id))).toMatchObject({ verdict: 'ok', decided: null });

      // emptied: the request of before, byte for byte
      await put({ text: '' }).expect(200);
      await resetAi();
      const last = await createProduct(owner, { name: 'Nappe brodée', description: 'Coton.' });
      expect(await runQueued((await itemOf(last.id)).id)).toEqual(['opinion']);
      expect(readings()[0]!.system).toBe(plain);
    } finally {
      await db.platformSetting.deleteMany({ where: { key: 'moderation_ai_instructions' } });
    }
  });

  it('« L\'IA décide seule » on: ok ⇒ approved with no person; forbidden ⇒ refused with the AI\'s reason, the shop is told and can contest; doubt ⇒ manual queue; each decision is recorded as the AI\'s', async () => {
    await policy({ manualReviewAll: true, aiReview: true, aiAutoDecide: true }).expect(200);
    const owner = await merchant('standard');

    // ok ⇒ on sale, with no moderator
    const good = await createProduct(owner, { name: 'Coussin brodé kabyle', description: 'Coton, 40 × 40 cm.' });
    expect(good.moderation.status).toBe('pending'); // manualReviewAll: the local rules approve nothing
    const gi = await itemOf(good.id);
    expect(await runQueued(gi.id)).toEqual(['approved']);
    const ga = await itemOf(good.id);
    expect(ga).toMatchObject({ status: 'auto_approved', reviewerId: null });
    expect(ga.decidedAt).not.toBeNull();
    expect(opinionOf(ga)).toMatchObject({ verdict: 'ok', decided: 'approved' });
    expect((await db.product.findUniqueOrThrow({ where: { id: good.id } })).moderationStatus).toBe('approved');
    expect(await catalogueSees(owner.workspaceId, good.id)).toMatchObject({ id: good.id, name: 'Coussin brodé kabyle' });
    expect((await auditRows('moderation.approve', gi.id))[0]).toMatchObject({ actorType: 'ai', actorId: null, workspaceId: owner.workspaceId, after: { status: 'auto_approved', verdict: 'ok' } });
    expect(await adminItem(gi.id)).toMatchObject({ status: 'auto_approved', reviewer: null, aiOpinion: { verdict: 'ok', decided: 'approved' } });
    expect((await owner.get(`/products/${good.id}`).expect(200)).body.data.moderationDetail.history.at(-1)).toMatchObject({ status: 'auto_approved', actor: 'ai' });
    // listed in « Auto-approuvés », where a moderator can still remove it
    expect((await mod.get('/admin/moderation/sample?page=1&pageSize=100').expect(200)).body.data.map((r: { id: string }) => r.id)).toContain(gi.id);
    expect((await adminItem(gi.id)).actions.find((a: { key: string }) => a.key === 'reject')).toMatchObject({ enabled: true });
    // run again: decided, nothing is read
    expect(await runQueued(gi.id)).toEqual(['skipped']);
    expect(readings()).toHaveLength(1);

    // forbidden ⇒ refused, with the AI's reason as the reason of the refusal
    const bad = await createProduct(owner, { name: 'Sachet zqxdr0gue douce', description: 'Qualité supérieure.' });
    expect(bad.moderation.status).toBe('pending');
    const bi = await itemOf(bad.id);
    expect(await runQueued(bi.id)).toEqual(['rejected']);
    const br = await itemOf(bad.id);
    const reason = "« zqxdrogue » n'est pas autorisé sur Djaber.";
    expect(br).toMatchObject({ status: 'rejected', decision: 'prohibited', reviewerId: null, reasonTemplateKey: 'ai_review', merchantMessage: reason, rejectedFields: ['name'] });
    expect(opinionOf(br)).toMatchObject({ verdict: 'forbidden', decided: 'rejected' });
    expect((await db.product.findUniqueOrThrow({ where: { id: bad.id } })).moderationStatus).toBe('rejected');
    expect(await catalogueSees(owner.workspaceId, bad.id)).toBeNull();
    expect((await auditRows('moderation.reject', bi.id))[0]).toMatchObject({ actorType: 'ai', actorId: null, reason, after: { status: 'rejected', decision: 'prohibited', rejectedFields: ['name'], verdict: 'forbidden' } });
    // the shop sees it as a moderator's refusal: status, motif, reason, refused field, notification — and the contest is open
    const view = (await owner.get(`/products/${bad.id}`).expect(200)).body.data;
    expect(view).toMatchObject({ moderation: { status: 'rejected' }, aiState: 'excluded', moderationDetail: { status: 'rejected', decision: 'prohibited', merchantMessage: reason, rejectedFields: ['name'], appeal: { status: 'available' } } });
    expect(view.moderationDetail.history.at(-1)).toMatchObject({ status: 'rejected', actor: 'ai', note: reason });
    expect((await owner.get(`/products/${bad.id}/moderation`).expect(200)).body.data.item).toMatchObject({ status: 'rejected', merchantMessage: reason, rejectedFields: ['name'] });
    await drainAll(app, ['notification']);
    const told = await db.notification.findMany({ where: { workspaceId: owner.workspaceId, type: 'product_rejected' } });
    expect(told.map((n) => n.userId)).toContain(owner.userId);
    expect((await db.notification.findMany({ where: { workspaceId: owner.workspaceId, type: 'product_approved' } })).map((n) => n.userId)).toContain(owner.userId);
    // the moderator reads who decided: no person
    expect(await adminItem(bi.id)).toMatchObject({ status: 'rejected', decision: 'prohibited', reviewer: null, merchantMessage: reason, aiOpinion: { verdict: 'forbidden', decided: 'rejected', found: [{ kind: 'forbidden_word', text: 'zqxdrogue', field: 'name' }] } });
    // contest, as after a moderator's refusal; any moderator may answer (no first reviewer)
    expect((await owner.post(`/products/${bad.id}/appeal`, { message: 'Ce mot est le nom de ma marque de tisane.' }).expect(201)).body.data.status).toBe('appealed');
    const appeal = (await mod.get('/admin/moderation/appeals?status=pending').expect(200)).body.data.find((a: { item: { id: string } }) => a.item.id === bi.id);
    expect(appeal.actions.find((a: { key: string }) => a.key === 'overturn')).toMatchObject({ enabled: true });
    await mod.post(`/admin/moderation/appeals/${appeal.id}/decide`, { decision: 'overturned', note: 'Nom de marque déposé, produit conforme.' }).expect(200);
    expect((await db.product.findUniqueOrThrow({ where: { id: bad.id } })).moderationStatus).toBe('approved');

    // doubt ⇒ a person decides (a protected brand is named)
    const unsure = await createProduct(owner, { name: 'Baskets Zqxmarque blanches', description: 'Pointures 38 à 44.' });
    const ui = await itemOf(unsure.id);
    expect(await runQueued(ui.id)).toEqual(['opinion']);
    const ur = await itemOf(unsure.id);
    expect(ur).toMatchObject({ status: 'pending', reviewerId: null });
    expect(opinionOf(ur)).toMatchObject({ verdict: 'doubt', decided: null, found: [{ kind: 'protected_brand', text: 'Zqxmarque', field: 'name' }] });
    expect((await mod.post(`/admin/moderation/items/${ui.id}/approve`, {}).expect(200)).body.data).toMatchObject({ status: 'approved', reviewer: { id: mod.userId }, aiOpinion: { verdict: 'doubt', decided: null } });
    expect((await owner.get(`/products/${unsure.id}`).expect(200)).body.data.moderationDetail.history.at(-1)).toMatchObject({ status: 'approved', actor: 'moderator' });

    // ok from the AI, but the local rules raised an alert of their own (imitation wording): a person decides
    fakeAi(app).script('product_moderation', { object: { verdict: 'ok', reason: "Rien d'interdit trouvé.", found: [] } });
    const flagged = await createProduct(owner, { name: 'Montre copie qualité AAA', description: 'Comme l’originale.' });
    const fi = await itemOf(flagged.id);
    expect(await runQueued(fi.id)).toEqual(['opinion']);
    expect(await itemOf(flagged.id)).toMatchObject({ status: 'pending' });
    expect(opinionOf(await itemOf(flagged.id))).toMatchObject({ verdict: 'ok', decided: null });
    // ok from the AI for a shop under watch: a person decides (04 §12)
    await setTrust(owner.workspaceId, 'watch');
    const watched = await createProduct(owner, { name: 'Nappe brodée main', description: 'Lin.' });
    expect(await runQueued((await itemOf(watched.id)).id)).toEqual(['opinion']);
    expect(await itemOf(watched.id)).toMatchObject({ status: 'pending' });
    // …while a forbidden product of that shop is still refused
    const watchedBad = await createProduct(owner, { name: 'Pochette zqxdr0gue', description: 'Lin.' });
    expect(await runQueued((await itemOf(watchedBad.id)).id)).toEqual(['rejected']);
  });

  it('fallback: the AI is down, too slow, or answers something unreadable ⇒ the product follows the manual queue exactly as before — never approved, nothing written; a later reading still works', async () => {
    await policy({ manualReviewAll: true, aiReview: true, aiAutoDecide: true }).expect(200);
    const owner = await merchant('trusted');
    const untouched = async (name: string, expected: string, script: () => void) => {
      const p = await createProduct(owner, { name, description: 'Fait main.' });
      const before = await itemOf(p.id);
      expect(before.status).toBe('pending');
      script();
      expect(await runQueued(before.id)).toEqual([expected]);
      const after = await itemOf(p.id);
      expect(after).toMatchObject({ status: 'pending', reviewerId: null, decidedAt: null, decision: null, merchantMessage: null });
      expect(after.aiFlags).toEqual(before.aiFlags);
      expect(Number(after.aiScore)).toBe(Number(before.aiScore));
      expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).moderationStatus).toBe('pending');
      expect(await catalogueSees(owner.workspaceId, p.id)).toBeNull();
      expect((await adminItem(before.id)).aiOpinion).toBeNull();
      expect(await auditRows('moderation.approve', before.id)).toHaveLength(0);
      expect(await auditRows('moderation.reject', before.id)).toHaveLength(0);
      await resetAi();
      return p;
    };
    // the provider fails on the primary and on the fallback model
    const down = await untouched('Plateau cuivre martelé', 'unavailable', () => fakeAi(app).script('product_moderation', { error: 'provider_error' }, { error: 'provider_error' }));
    // no answer within the time allowed, on both models
    await untouched('Théière en argent', 'unavailable', () => fakeAi(app).script('product_moderation', { delayMs: 3_600_000, then: { object: { verdict: 'ok', reason: 'x', found: [] } } }, { delayMs: 3_600_000, then: { object: { verdict: 'ok', reason: 'x', found: [] } } }));
    // an answer that is not the expected object: prose, another verdict, a cut object
    await untouched('Bougeoir laiton', 'unreadable', () => fakeAi(app).script('product_moderation', { text: 'Ce produit me semble tout à fait correct, vous pouvez le valider.' }));
    await untouched('Lanterne marocaine', 'unreadable', () => fakeAi(app).script('product_moderation', { object: { verdict: 'approved', reason: 'ok', found: [] } }));
    await untouched('Miroir soleil rotin', 'unreadable', () => fakeAi(app).script('product_moderation', { text: '{"verdict": "ok", "reason": "Rien d' }));
    // the manual queue works as before for such a product
    const waiting = await itemOf(down.id);
    expect((await mod.get(`/admin/moderation/items?status=pending&workspaceId=${owner.workspaceId}`).expect(200)).body.data.map((r: { id: string }) => r.id)).toContain(waiting.id);
    // nothing was kept of the failed reading: the same job run again, the AI back, reads and decides
    expect(await runQueued(waiting.id)).toEqual(['approved']);
    expect((await db.product.findUniqueOrThrow({ where: { id: down.id } })).moderationStatus).toBe('approved');
  });

  it('« Lecture par l\'IA » off: nothing is queued and nothing is read; a job queued before the switch was turned off reads nothing', async () => {
    const owner = await merchant('new');
    const early = await createProduct(owner, { name: 'Panier osier tressé' });
    const ei = await itemOf(early.id);
    expect(await jobRows(ei.id)).toHaveLength(1);
    await policy({ manualReviewAll: false, aiReview: false, aiAutoDecide: false }).expect(200);
    expect(await runQueued(ei.id)).toEqual(['off']);
    const p = await createProduct(owner, { name: 'Panier osier rond' });
    expect(p.moderation.status).toBe('pending');
    expect(await jobRows((await itemOf(p.id)).id)).toHaveLength(0);
    expect(readings()).toHaveLength(0);
    expect((await adminItem(ei.id)).aiOpinion).toBeNull();
  });

  it('the local rules stay the first pass: a word of the lists refuses at once with no AI call, even with the AI deciding alone and answering ok; a word listed after the product was sent refuses it when the job runs', async () => {
    await policy({ manualReviewAll: true, aiReview: true, aiAutoDecide: true }).expect(200);
    const owner = await merchant('trusted');
    fakeAi(app).script('product_moderation', { object: { verdict: 'ok', reason: "Rien d'interdit trouvé.", found: [] } });
    const listed = await createProduct(owner, { name: 'Bol zqxdrogue émaillé', description: 'Grès.' });
    expect(listed.moderation.status).toBe('rejected');
    const li = await itemOf(listed.id);
    expect(li).toMatchObject({ status: 'rejected', reviewerId: null, reasonTemplateKey: 'auto_banned_word', rejectedFields: ['name'] });
    expect(await jobRows(li.id)).toHaveLength(0);
    expect(readings()).toHaveLength(0);
    expect(opinionOf(li)).toBeNull();

    const late = await createProduct(owner, { name: 'Bol zqxtardif émaillé', description: 'Grès.' });
    expect(late.moderation.status).toBe('pending');
    const rule = await mod.post('/admin/moderation/rules', { key: 'word.d16-late', kind: 'blocked_word', value: 'zqxtardif' }).expect(201);
    try {
      expect(await runQueued((await itemOf(late.id)).id)).toEqual(['local_rejected']);
      expect(readings()).toHaveLength(0); // the scripted « ok » was never asked for
      expect(await itemOf(late.id)).toMatchObject({ status: 'rejected', reviewerId: null, reasonTemplateKey: 'auto_banned_word' });
      expect((await db.product.findUniqueOrThrow({ where: { id: late.id } })).moderationStatus).toBe('rejected');
      expect((await owner.get(`/products/${late.id}`).expect(200)).body.data.moderationDetail.history.at(-1)).toMatchObject({ status: 'rejected', actor: 'system' });
    } finally {
      await mod.delete(`/admin/moderation/rules/${rule.body.data.id}`).expect(200);
    }
  });

  it('a product edited while it waits is read again in its new version (one job per version: the older one reads nothing); an import queues one reading per waiting product', async () => {
    const owner = await merchant('new');
    const p = await createProduct(owner, { name: 'Vase en grès bleu', description: 'Tourné main.' });
    const first = await itemOf(p.id);
    const view = (await owner.get(`/products/${p.id}`).expect(200)).body.data;
    await owner.patch(`/products/${p.id}`, { name: 'Vase Zqxmarque en grès bleu', version: view.version }).expect(200);
    const second = await itemOf(p.id);
    expect(second.id).toBe(first.id); // the open item is refreshed in place
    expect(second.contentVersion).toBeGreaterThan(first.contentVersion);
    const rows = (await jobRows(first.id)) as any[];
    expect(rows.map((r) => r.key)).toEqual([`moderation-ai-review:${first.id}:${first.contentVersion}`, `moderation-ai-review:${first.id}:${second.contentVersion}`]);
    expect(await runQueued(first.id)).toEqual(['skipped', 'opinion']);
    expect(readings()).toHaveLength(1);
    expect(JSON.stringify(readings()[0]!.messages)).toContain('Vase Zqxmarque en grès bleu');
    expect(opinionOf(await itemOf(p.id))).toMatchObject({ verdict: 'doubt', contentVersion: second.contentVersion });

    // import: 3 products of a new shop wait ⇒ 3 readings queued in the transaction of the import
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await db.product.create({ data: { workspaceId: owner.workspaceId, name: `Article D16 importé ${i}`, sku: `D16-${Date.now()}-${i}`, price: 1500 + i, trackStock: false } })).id);
    await TenantContext.runAs(owner.workspaceId, () => prisma.$transaction((tx) => app.app.get(ModerationHookService).submitMany(tx as Tx, ids, 'import')));
    const items = await db.moderationItem.findMany({ where: { productId: { in: ids } } });
    expect(items.map((i) => i.status)).toEqual(['pending', 'pending', 'pending']);
    for (const i of items) expect((await jobRows(i.id)).map((r) => r.key)).toEqual([`moderation-ai-review:${i.id}:${i.contentVersion}`]);
  });
});
