// M12 back office V3 — area « moderation » (docs/specs/15-back-office-v3.md §5.3).
// `GET /admin/bo/moderation/{summary,products,decisions,appeals,shops,rules}` — the read lists of the page, with their
// filters by relation and their sorts — and the additive parameters of the old lists the page uses:
// `GET /admin/reports?reason=&sort=` and `GET /admin/blacklist?sort=`. Every route: happy path, 422, 403.
import { randomUUID } from 'node:crypto';
import { rawPrisma as db } from '@djaber/db';
import { anonymous, asOwner, asPlatform, type Actor } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { createProduct } from '../support/m2';
import { auditRows, PLATFORM_ROLES, platformUser, setTrust } from '../support/m10-ops';

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => app.close());

const BASE = '/admin/bo/moderation';
const uniq = () => randomUUID().slice(0, 8);
const ids = (body: { data: { id: string }[] }) => body.data.map((r) => r.id);
const itemOf = (productId: string) => db.moderationItem.findFirstOrThrow({ where: { productId }, orderBy: { contentVersion: 'desc' } });

/** A shop of the standard trust level: a clean product is validated without anybody, a counterfeit wording waits. */
const shop = async () => {
  const owner = await asOwner(app);
  await setTrust(owner.workspaceId, 'standard');
  return owner;
};
const cleanProduct = (owner: Actor, name = `Sac à main cuir ${uniq()}`) => createProduct(owner, { name, description: 'Cuir véritable, fait main.' });
const doubtfulProduct = (owner: Actor, name = `Montre copie qualité AAA ${uniq()}`) => createProduct(owner, { name, description: 'First copy, comme l’original' });
const refusal = { decision: 'counterfeit', reasonTemplateKey: 'counterfeit', merchantMessage: 'Marque protégée sans autorisation' };

/** The routes of the area are read with `admin.moderation.read`: every platform role holds it, nobody else. */
const readByStaffOnly = async (url: string) => {
  for (const role of PLATFORM_ROLES) await (await asPlatform(app, role)).get(url).expect(200);
  expect((await (await asOwner(app)).get(url).expect(403)).body.error.code).toBe('FORBIDDEN');
  await (await asPlatform(app, 'moderator', { totpEnabled: false })).get(url).expect(403);
  await anonymous(app).get(url).expect(401);
};

describe('GET /admin/bo/moderation/products — what waits for a decision', () => {
  it('lists the pending items with the filters by shop, type, AI opinion, plan, trust level and period, and sorts them', async () => {
    const owner = await shop();
    const other = await shop();
    const clean = await cleanProduct(owner);
    const b = await doubtfulProduct(owner, `Montre copie B ${uniq()}`);
    const a = await doubtfulProduct(owner, `Montre copie A ${uniq()}`);
    const foreign = await doubtfulProduct(other);
    const [itemA, itemB, itemForeign, itemClean] = [await itemOf(a.id), await itemOf(b.id), await itemOf(foreign.id), await itemOf(clean.id)];
    expect(itemA.status).toBe('pending');
    expect(itemClean.status).toBe('auto_approved');

    const mod = await asPlatform(app, 'moderator');
    const res = (await mod.get(`${BASE}/products?workspaceId=${owner.workspaceId}&sort=name`).expect(200)).body;
    expect(res.meta).toMatchObject({ page: 1, pageSize: 25, total: 2 });
    // only what waits, only this shop, by name
    expect(ids(res)).toEqual([itemA.id, itemB.id]);
    expect(res.data[0]).toMatchObject({ id: itemA.id, type: 'product', status: 'pending', workspace: { id: owner.workspaceId } });
    expect(ids((await mod.get(`${BASE}/products?workspaceId=${owner.workspaceId}&sort=-name`).expect(200)).body)).toEqual([itemB.id, itemA.id]);
    for (const sort of ['urgency', '-urgency', 'submittedAt', '-submittedAt', 'workspace', 'price', '-aiScore']) {
      expect((await mod.get(`${BASE}/products?workspaceId=${owner.workspaceId}&sort=${sort}`).expect(200)).body.meta.total).toBe(2);
    }
    // the search reads the product and the shop
    expect(ids((await mod.get(`${BASE}/products?q=${encodeURIComponent(a.name)}`).expect(200)).body)).toEqual([itemA.id]);
    // filters by relation
    expect((await mod.get(`${BASE}/products?workspaceId=${owner.workspaceId}&type=product`).expect(200)).body.meta.total).toBe(2);
    expect((await mod.get(`${BASE}/products?workspaceId=${owner.workspaceId}&type=agent_name`).expect(200)).body.meta.total).toBe(0);
    expect((await mod.get(`${BASE}/products?workspaceId=${owner.workspaceId}&aiFlag=counterfeit_wording`).expect(200)).body.meta.total).toBe(2);
    expect((await mod.get(`${BASE}/products?workspaceId=${owner.workspaceId}&trustLevel=standard`).expect(200)).body.meta.total).toBe(2);
    expect((await mod.get(`${BASE}/products?workspaceId=${owner.workspaceId}&trustLevel=watch`).expect(200)).body.meta.total).toBe(0);
    expect((await mod.get(`${BASE}/products?workspaceId=${owner.workspaceId}&from=2020-01-01&to=2020-01-31`).expect(200)).body.meta.total).toBe(0);
    expect((await mod.get(`${BASE}/products?workspaceId=${owner.workspaceId}&from=2020-01-01`).expect(200)).body.meta.total).toBe(2);
    // without the shop filter the other shop is there too
    const all = ids((await mod.get(`${BASE}/products?pageSize=100&sort=-submittedAt`).expect(200)).body);
    expect(all).toEqual(expect.arrayContaining([itemA.id, itemB.id, itemForeign.id]));
    expect(all).not.toContain(itemClean.id);
    // a role that only reads gets the same rows
    expect((await (await asPlatform(app, 'read')).get(`${BASE}/products?workspaceId=${owner.workspaceId}`).expect(200)).body.meta.total).toBe(2);
  });

  it('422 on a parameter it does not know; 403 without the key', async () => {
    const sa = await asPlatform(app);
    for (const bad of ['sort=nope', 'pageSize=1000', 'aiVerdict=nope', 'type=nope', 'trustLevel=nope', 'workspaceId=not-a-uuid', 'from=31-12-2026', 'q=a', 'unknown=1']) {
      expect((await sa.get(`${BASE}/products?${bad}`).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    }
    await readByStaffOnly(`${BASE}/products`);
  });
});

describe('GET /admin/bo/moderation/decisions — what was decided, and by whom', () => {
  it('a refusal by a moderator is a decision of a person; a product validated without anybody is not', async () => {
    const owner = await shop();
    const clean = await cleanProduct(owner);
    const fake = await doubtfulProduct(owner);
    const waiting = await doubtfulProduct(owner);
    const [itemClean, itemFake, itemWaiting] = [await itemOf(clean.id), await itemOf(fake.id), await itemOf(waiting.id)];
    const mod = await asPlatform(app, 'moderator');
    await mod.post(`/admin/moderation/items/${itemFake.id}/reject`, refusal).expect(200);

    const url = `${BASE}/decisions?workspaceId=${owner.workspaceId}`;
    const res = (await mod.get(url).expect(200)).body;
    expect(res.meta).toMatchObject({ page: 1, pageSize: 25, total: 2 });
    // newest decision first; what still waits is not a decision
    expect(ids(res)).toEqual([itemFake.id, itemClean.id]);
    expect(ids(res)).not.toContain(itemWaiting.id);
    const refused = res.data.find((r: any) => r.id === itemFake.id);
    expect(refused).toMatchObject({ status: 'rejected', decision: 'counterfeit', decidedBy: 'person', outcome: 'refused', reviewer: { id: mod.userId }, workspace: { id: owner.workspaceId } });
    const auto = res.data.find((r: any) => r.id === itemClean.id);
    expect(auto).toMatchObject({ status: 'auto_approved', outcome: 'approved', reviewer: null });
    expect(['ai', 'rules']).toContain(auto.decidedBy);

    // who decided
    expect(ids((await mod.get(`${url}&decidedBy=person`).expect(200)).body)).toEqual([itemFake.id]);
    expect(ids((await mod.get(`${url}&decidedBy=ai,rules`).expect(200)).body)).toEqual([itemClean.id]);
    expect(ids((await mod.get(`${url}&decidedBy=${auto.decidedBy}`).expect(200)).body)).toEqual([itemClean.id]);
    expect(ids((await mod.get(`${url}&reviewerId=${mod.userId}`).expect(200)).body)).toEqual([itemFake.id]);
    expect((await mod.get(`${url}&reviewerId=${randomUUID()}`).expect(200)).body.meta.total).toBe(0);
    // outcome, motif, type, period, search, sort
    expect(ids((await mod.get(`${url}&outcome=refused`).expect(200)).body)).toEqual([itemFake.id]);
    expect(ids((await mod.get(`${url}&outcome=approved`).expect(200)).body)).toEqual([itemClean.id]);
    expect((await mod.get(`${url}&outcome=changes_requested`).expect(200)).body.meta.total).toBe(0);
    expect(ids((await mod.get(`${url}&decision=counterfeit`).expect(200)).body)).toEqual([itemFake.id]);
    expect((await mod.get(`${url}&decision=misleading`).expect(200)).body.meta.total).toBe(0);
    expect((await mod.get(`${url}&type=product`).expect(200)).body.meta.total).toBe(2);
    expect((await mod.get(`${url}&from=2020-01-01&to=2020-01-31`).expect(200)).body.meta.total).toBe(0);
    expect(ids((await mod.get(`${BASE}/decisions?q=${encodeURIComponent(fake.name)}`).expect(200)).body)).toEqual([itemFake.id]);
    expect(ids((await mod.get(`${url}&sort=decidedAt`).expect(200)).body)).toEqual([itemClean.id, itemFake.id]);
    for (const sort of ['name', '-name', 'workspace', '-workspace']) expect((await mod.get(`${url}&sort=${sort}`).expect(200)).body.meta.total).toBe(2);
  });

  it('422 on a parameter it does not know; 403 without the key', async () => {
    const sa = await asPlatform(app);
    for (const bad of ['outcome=nope', 'decidedBy=nobody', 'sort=price', 'pageSize=7', 'reviewerId=me', 'decision=nope', 'unknown=1']) {
      expect((await sa.get(`${BASE}/decisions?${bad}`).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    }
    await readByStaffOnly(`${BASE}/decisions`);
  });
});

describe('GET /admin/bo/moderation/appeals — contested refusals', () => {
  it('lists the appeals waiting for an answer with who refused; the answered ones on demand', async () => {
    const owner = await shop();
    const fake = await doubtfulProduct(owner);
    const item = await itemOf(fake.id);
    const mod = await asPlatform(app, 'moderator');
    const mod2 = await asPlatform(app, 'moderator');
    await mod.post(`/admin/moderation/items/${item.id}/reject`, { decision: 'misleading', merchantMessage: 'Prix trompeur par rapport au marché' }).expect(200);
    const appeal = (await owner.post(`/products/${fake.id}/appeal`, { message: 'Ce prix est un déstockage, facture jointe.' }).expect(201)).body.data;
    const stored = await db.moderationAppeal.findFirstOrThrow({ where: { moderationItemId: item.id } });
    expect(appeal).toBeTruthy();

    const url = `${BASE}/appeals?workspaceId=${owner.workspaceId}`;
    const res = (await mod2.get(`${url}&status=pending`).expect(200)).body;
    expect(res.meta).toMatchObject({ page: 1, pageSize: 25, total: 1 });
    expect(res.data[0]).toMatchObject({ id: stored.id, refusedBy: 'person', decision: null, workspace: { id: owner.workspaceId }, item: { id: item.id, decision: 'misleading', reviewer: { id: mod.userId } } });
    expect((await mod2.get(`${url}&status=decided`).expect(200)).body.meta.total).toBe(0);
    // filters: who refused, motif of the refusal, search
    expect(ids((await mod2.get(`${url}&refusedBy=person`).expect(200)).body)).toEqual([stored.id]);
    expect((await mod2.get(`${url}&refusedBy=ai,rules`).expect(200)).body.meta.total).toBe(0);
    expect(ids((await mod2.get(`${url}&decision=misleading`).expect(200)).body)).toEqual([stored.id]);
    expect((await mod2.get(`${url}&decision=counterfeit`).expect(200)).body.meta.total).toBe(0);
    expect(ids((await mod2.get(`${BASE}/appeals?q=${encodeURIComponent(fake.name)}`).expect(200)).body)).toEqual([stored.id]);
    for (const sort of ['submittedAt', '-submittedAt', 'deadlineAt', '-deadlineAt', 'name', 'workspace']) {
      expect(ids((await mod2.get(`${url}&sort=${sort}`).expect(200)).body)).toEqual([stored.id]);
    }

    // answered on the old audited route by another moderator: it leaves the waiting list
    await mod2.post(`/admin/moderation/appeals/${stored.id}/decide`, { decision: 'upheld', note: 'Le prix reste trompeur après vérification.' }).expect(200);
    expect((await mod2.get(`${url}&status=pending`).expect(200)).body.meta.total).toBe(0);
    const decided = (await mod2.get(`${url}&status=decided`).expect(200)).body;
    expect(decided.data[0]).toMatchObject({ id: stored.id, decision: 'upheld', refusedBy: 'person' });
    // the first refusal keeps its author in « Décisions »
    const row = (await mod2.get(`${BASE}/decisions?workspaceId=${owner.workspaceId}`).expect(200)).body.data.find((r: any) => r.id === item.id);
    expect(row).toMatchObject({ status: 'appeal_rejected', outcome: 'refused', decidedBy: 'person' });
  });

  it('422 on a parameter it does not know; 403 without the key', async () => {
    const sa = await asPlatform(app);
    for (const bad of ['status=nope', 'refusedBy=nobody', 'sort=price', 'pageSize=1000', 'workspaceId=1', 'unknown=1']) {
      expect((await sa.get(`${BASE}/appeals?${bad}`).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    }
    await readByStaffOnly(`${BASE}/appeals`);
  });
});

describe('GET /admin/bo/moderation/shops — shops to watch', () => {
  it('counts the refusals and the reports of a shop, and proposes the suspension at 5 counterfeit refusals in 90 days', async () => {
    const owner = await shop();
    const quiet = await shop();
    const ws = await db.workspace.findUniqueOrThrow({ where: { id: owner.workspaceId } });
    const fake = await doubtfulProduct(owner);
    const item = await itemOf(fake.id);
    const sa = await asPlatform(app);
    await sa.post(`/admin/moderation/items/${item.id}/reject`, refusal).expect(200);

    const find = async (query: string, id = owner.workspaceId) => (await sa.get(`${BASE}/shops?${query}`).expect(200)).body.data.find((r: any) => r.id === id);
    const one = (await sa.get(`${BASE}/shops?q=${encodeURIComponent(ws.name)}`).expect(200)).body;
    expect(one.meta.total).toBeGreaterThanOrEqual(1);
    const row = one.data.find((r: any) => r.id === owner.workspaceId);
    expect(Object.keys(row).sort()).toEqual(['counterfeit90d', 'createdAt', 'id', 'logoUrl', 'name', 'owner', 'plan', 'proposal', 'refused30d', 'reports30d', 'status', 'trustChangedAt', 'trustLevel']);
    expect(row).toMatchObject({ name: ws.name, status: 'active', trustLevel: 'standard', refused30d: 1, counterfeit90d: 1, reports30d: 0, proposal: null });
    expect(row.plan.slug).toEqual(expect.any(String));
    // the owner is named (a merchant, not a customer); never an e-mail or a phone in this list
    expect(Object.keys(row.owner).sort()).toEqual(['firstName', 'lastName']);
    expect(await find('pageSize=100&proposal=suspend')).toBeUndefined();

    // four more counterfeit refusals inside 90 days: the suspension is proposed, never applied by the list
    for (let i = 0; i < 4; i++) {
      await db.moderationItem.create({
        data: { workspaceId: owner.workspaceId, type: 'product', productId: null, snapshot: {}, status: 'rejected', decision: 'counterfeit', slaDueAt: new Date(), decidedAt: new Date(Date.now() - (i + 40) * 86_400_000), reviewerId: sa.userId },
      });
    }
    const proposed = await find(`q=${encodeURIComponent(ws.name)}`);
    // the four older refusals are out of the 30 days, inside the 90 days
    expect(proposed).toMatchObject({ refused30d: 1, counterfeit90d: 5, proposal: 'suspend', status: 'active' });
    expect(await find('pageSize=100&proposal=suspend')).toMatchObject({ id: owner.workspaceId });
    expect(await find('pageSize=100&proposal=suspend', quiet.workspaceId)).toBeUndefined();
    expect((await db.workspace.findUniqueOrThrow({ where: { id: owner.workspaceId } })).status).toBe('active');

    // filters by relation and sorts
    expect(await find(`q=${encodeURIComponent(ws.name)}&trustLevel=standard`)).toBeTruthy();
    expect(await find(`q=${encodeURIComponent(ws.name)}&trustLevel=watch`)).toBeUndefined();
    expect(await find(`q=${encodeURIComponent(ws.name)}&status=active`)).toBeTruthy();
    expect(await find(`q=${encodeURIComponent(ws.name)}&status=suspended`)).toBeUndefined();
    expect(await find(`q=${encodeURIComponent(ws.name)}&planSlug=${row.plan.slug}`)).toBeTruthy();
    for (const sort of ['name', '-name', 'trustLevel', '-trustLevel', 'refused30d', '-refused30d', 'reports30d', '-reports30d', 'counterfeit90d', '-counterfeit90d']) {
      expect(await find(`q=${encodeURIComponent(ws.name)}&sort=${sort}`)).toBeTruthy();
    }
    const top = (await sa.get(`${BASE}/shops?sort=-counterfeit90d&pageSize=100`).expect(200)).body.data as { counterfeit90d: number }[];
    expect(top.map((r) => r.counterfeit90d)).toEqual([...top.map((r) => r.counterfeit90d)].sort((x, y) => y - x));

    // « Depuis »: the date of the last audited change of the trust level, null before any change
    expect(proposed.trustChangedAt).toBeNull();
    await sa.post(`/admin/workspaces/${owner.workspaceId}/trust-level`, { trustLevel: 'watch', reason: 'Cinq contrefaçons refusées en 90 jours' }).expect(200);
    const watched = await find(`q=${encodeURIComponent(ws.name)}`);
    expect(watched).toMatchObject({ trustLevel: 'watch' });
    expect(watched.trustChangedAt).toBe((await auditRows('workspace.trust_level', owner.workspaceId))[0]!.at.toISOString());

    // a suspended shop is no longer proposed for suspension
    await sa.post(`/admin/workspaces/${owner.workspaceId}/suspend`, { reason: 'fraud', note: 'Contrefaçons répétées, voir modération', notifyOwner: false }).expect(200);
    expect(await find(`q=${encodeURIComponent(ws.name)}`)).toMatchObject({ status: 'suspended', counterfeit90d: 5, proposal: null });
    expect(await find('pageSize=100&proposal=suspend')).toBeUndefined();
    await db.moderationItem.deleteMany({ where: { workspaceId: owner.workspaceId, productId: null } });
  });

  it('422 on a parameter it does not know; 403 without the key', async () => {
    const sa = await asPlatform(app);
    for (const bad of ['trustLevel=nope', 'status=nope', 'proposal=delete', 'sort=createdAt', 'pageSize=1000', 'wilayaId=abc', 'unknown=1']) {
      expect((await sa.get(`${BASE}/shops?${bad}`).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    }
    await readByStaffOnly(`${BASE}/shops`);
  });
});

describe('GET /admin/bo/moderation/rules — the lists the local rules read', () => {
  it('one page of a list, filtered by kind, language and state, sorted', async () => {
    const mod = await asPlatform(app, 'moderator');
    const tag = `zq${uniq()}`;
    const mk = async (kind: string, value: string, extra: Record<string, unknown> = {}) => (await mod.post('/admin/moderation/rules', { key: `bo.${tag}.${uniq()}`, kind, value, ...extra }).expect(201)).body.data as { id: string };
    const wordFr = await mk('blocked_word', `${tag} alpha`, { locale: 'fr' });
    const wordAr = await mk('blocked_word', `${tag} beta`, { locale: 'ar' });
    const brand = await mk('protected_brand', `${tag} gamma`);
    const price = await mk('price_reference', `${tag} delta`, { referencePrice: 4500 });
    await mod.patch(`/admin/moderation/rules/${wordAr.id}`, { isActive: false }).expect(200);

    const url = `${BASE}/rules?q=${tag}`;
    const res = (await mod.get(`${url}&sort=value`).expect(200)).body;
    expect(res.meta).toMatchObject({ page: 1, pageSize: 25, total: 4 });
    expect(ids(res)).toEqual([wordFr.id, wordAr.id, price.id, brand.id]);
    expect(res.data[0]).toMatchObject({ id: wordFr.id, kind: 'blocked_word', value: `${tag} alpha`, locale: 'fr', isActive: true, createdBy: { id: mod.userId } });
    expect(ids((await mod.get(`${url}&sort=-value`).expect(200)).body)).toEqual([brand.id, price.id, wordAr.id, wordFr.id]);
    // kind (one sub-list of the page), language, state
    expect(ids((await mod.get(`${url}&kind=blocked_word&sort=value`).expect(200)).body)).toEqual([wordFr.id, wordAr.id]);
    expect(ids((await mod.get(`${url}&kind=protected_brand,price_reference&sort=value`).expect(200)).body)).toEqual([price.id, brand.id]);
    expect(ids((await mod.get(`${url}&locale=ar`).expect(200)).body)).toEqual([wordAr.id]);
    expect(ids((await mod.get(`${url}&locale=none&sort=value`).expect(200)).body)).toEqual([price.id, brand.id]);
    expect(ids((await mod.get(`${url}&locale=fr,none&sort=value`).expect(200)).body)).toEqual([wordFr.id, price.id, brand.id]);
    expect(ids((await mod.get(`${url}&active=false`).expect(200)).body)).toEqual([wordAr.id]);
    expect((await mod.get(`${url}&active=true`).expect(200)).body.meta.total).toBe(3);
    expect((await mod.get(`${url}&kind=price_reference`).expect(200)).body.data[0]).toMatchObject({ id: price.id, referencePrice: 4500 });
    for (const sort of ['kind', '-kind', 'locale', 'isActive', '-updatedAt', 'referencePrice']) expect((await mod.get(`${url}&sort=${sort}`).expect(200)).body.meta.total).toBe(4);
    // the summary counts the entries of each list
    const before = (await mod.get(`${BASE}/summary`).expect(200)).body.data.rules;
    for (const r of [wordFr, wordAr, brand, price]) await mod.delete(`/admin/moderation/rules/${r.id}`).expect(200);
    const after = (await mod.get(`${BASE}/summary`).expect(200)).body.data.rules;
    expect((before.protected_brand ?? 0) - (after.protected_brand ?? 0)).toBe(1);
    expect((await mod.get(url).expect(200)).body.meta.total).toBe(0);
  });

  it('422 on a parameter it does not know; 403 without the key', async () => {
    const sa = await asPlatform(app);
    for (const bad of ['kind=nope', 'locale=de', 'active=maybe', 'sort=createdBy', 'pageSize=1000', 'unknown=1']) {
      expect((await sa.get(`${BASE}/rules?${bad}`).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    }
    await readByStaffOnly(`${BASE}/rules`);
  });
});

describe('GET /admin/bo/moderation/summary — the figures above the lists', () => {
  it('follows what waits, what is contested and what was decided; no identity of anybody', async () => {
    const sa = await asPlatform(app);
    const before = (await sa.get(`${BASE}/summary`).expect(200)).body.data;
    expect(Object.keys(before).sort()).toEqual(['aiApproved30d', 'aiDecisions30d', 'aiRefused30d', 'appealsPending', 'decisions30d', 'medianDelayMinutes30d', 'pending', 'rules', 'shops']);
    expect(Object.keys(before.shops).sort()).toEqual(['refused30d', 'suspendedThisMonth', 'suspensionProposed', 'trusted', 'watch']);

    const owner = await shop();
    const fake = await doubtfulProduct(owner);
    const item = await itemOf(fake.id);
    const waiting = (await sa.get(`${BASE}/summary`).expect(200)).body.data;
    expect(waiting.pending - before.pending).toBe(1);
    // the counter of the tab is the total of the list it opens
    expect((await sa.get(`${BASE}/products`).expect(200)).body.meta.total).toBe(waiting.pending);

    await sa.post(`/admin/moderation/items/${item.id}/reject`, refusal).expect(200);
    const refused = (await sa.get(`${BASE}/summary`).expect(200)).body.data;
    expect(refused.pending - waiting.pending).toBe(-1);
    expect(refused.decisions30d - waiting.decisions30d).toBe(1);
    expect(refused.shops.refused30d - waiting.shops.refused30d).toBe(1);
    // a decision of a person is not counted for the AI
    expect(refused.aiDecisions30d).toBe(waiting.aiDecisions30d);
    expect(refused.aiRefused30d).toBe(waiting.aiRefused30d);
    expect(refused.aiDecisions30d).toBeLessThanOrEqual(refused.decisions30d);

    await owner.post(`/products/${fake.id}/appeal`, { message: 'Produit authentique, facture du fournisseur jointe.' }).expect(201);
    const contested = (await sa.get(`${BASE}/summary`).expect(200)).body.data;
    expect(contested.appealsPending - refused.appealsPending).toBe(1);
    expect((await sa.get(`${BASE}/appeals?status=pending`).expect(200)).body.meta.total).toBe(contested.appealsPending);

    await setTrust(owner.workspaceId, 'watch');
    const watched = (await sa.get(`${BASE}/summary`).expect(200)).body.data;
    expect(watched.shops.watch - contested.shops.watch).toBe(1);
    expect((await sa.get(`${BASE}/shops?trustLevel=watch`).expect(200)).body.meta.total).toBe(watched.shops.watch);
  });

  it('403 without the key (the route takes no parameter)', async () => {
    await readByStaffOnly(`${BASE}/summary`);
  });
});

describe('GET /admin/moderation/items/:id — the whole product before a decision (owner\'s test of 23/12/2026)', () => {
  it('gives the reference, the stock, the variants, the photos, the key words, who created it and the last decisions on the shop', async () => {
    const owner = await shop();
    const mod = await asPlatform(app, 'moderator');
    // an earlier refusal on the same shop: it must show in the history of the shop, newest first
    const earlier = await doubtfulProduct(owner);
    await mod.post(`/admin/moderation/items/${(await itemOf(earlier.id)).id}/reject`, refusal).expect(200);

    const product = await doubtfulProduct(owner);
    await db.product.update({ where: { id: product.id }, data: { keywords: ['montre', 'ساعة'], oldPrice: 9900, weightGrams: 180, sellOutOfStock: true, hasVariants: true } });
    await db.productVariant.createMany({
      data: [
        { workspaceId: owner.workspaceId, productId: product.id, name: 'Noir', sku: `MN-${uniq()}`, price: 7500, stock: 4 },
        { workspaceId: owner.workspaceId, productId: product.id, name: 'Argent', price: 7900, stock: 0, isActive: false },
      ],
    });
    await db.productImage.createMany({
      data: [
        { productId: product.id, storageKey: `k/${uniq()}`, url: `http://files.test/${uniq()}.webp`, width: 1080, height: 1350, sortOrder: 0, isPrimary: true, aiCaption: 'Une montre noire sur fond blanc' },
        { productId: product.id, storageKey: `k/${uniq()}`, url: `http://files.test/${uniq()}.webp`, width: 800, height: 800, sortOrder: 1 },
      ],
    });
    const item = await itemOf(product.id);

    const detail = (await mod.get(`/admin/moderation/items/${item.id}`).expect(200)).body.data;
    const sheet = detail.productSheet;
    expect(sheet).toMatchObject({ sku: product.sku, active: true, oldPrice: 9900, weightGrams: 180, keywords: ['montre', 'ساعة'], trackStock: true, sellOutOfStock: true, stock: 4, orders: 0 });
    expect(typeof sheet.createdAt).toBe('string');
    expect(sheet.createdBy).toBeTruthy();
    expect(sheet.variants.map((v: { name: string; price: number; stock: number; active: boolean }) => [v.name, v.price, v.stock, v.active])).toEqual([
      ['Noir', 7500, 4, true],
      ['Argent', 7900, 0, false],
    ]);
    expect(sheet.images.map((i: { width: number; height: number; primary: boolean; caption: string | null }) => [i.width, i.height, i.primary, i.caption])).toEqual([
      [1080, 1350, true, 'Une montre noire sur fond blanc'],
      [800, 800, false, null],
    ]);
    // the cost price is the shop's own figure: never in the sheet
    expect(JSON.stringify(sheet)).not.toContain('costPrice');
    // the history of the shop: the earlier refusal, not the item itself
    expect(detail.shopHistory.map((h: { id: string }) => h.id)).not.toContain(item.id);
    expect(detail.shopHistory[0]).toMatchObject({ name: earlier.name, status: 'rejected', decision: 'counterfeit', byAi: false });

    // a deleted product keeps its review readable, without a sheet
    await db.product.update({ where: { id: product.id }, data: { deletedAt: new Date() } });
    expect((await mod.get(`/admin/moderation/items/${item.id}`).expect(200)).body.data.productSheet).toBeNull();
    // every platform role reads it; a shop owner does not
    await (await asPlatform(app, 'read')).get(`/admin/moderation/items/${item.id}`).expect(200);
    await owner.get(`/admin/moderation/items/${item.id}`).expect(403);
  });
});

describe('additive parameters of the old lists', () => {
  /** A conversation of the shop with a known customer, reported by the shop. */
  const reported = async (owner: Actor, reason: 'harassment' | 'fraud' | 'spam') => {
    const channel = await db.channel.create({ data: { workspaceId: owner.workspaceId, platform: 'facebook', externalId: `ext-${uniq()}`, name: `Page ${uniq()}`, connectedById: owner.userId, status: 'active' } });
    const client = await db.client.create({ data: { workspaceId: owner.workspaceId, name: 'Karim B.', phone: `06${String(Math.floor(10000000 + Math.random() * 89999999))}`, isPlaceholder: false, source: 'ai' } });
    const conversation = await db.conversation.create({ data: { workspaceId: owner.workspaceId, channelId: channel.id, externalSenderId: `s-${uniq()}`, clientId: client.id, lastMessageAt: new Date() } });
    await db.message.create({ data: { workspaceId: owner.workspaceId, conversationId: conversation.id, direction: 'in', author: 'customer', text: 'envoyez sans payer', sentAt: new Date() } });
    return (await owner.post('/safety/reports', { type: 'conversation', conversationId: conversation.id, reason }).expect(201)).body.data as { id: string };
  };

  it('GET /admin/reports: filter by motif, sort by a header; without `sort` the order of ADM-11 is kept', async () => {
    const owner = await asOwner(app);
    const spam = await reported(owner, 'spam');
    const fraud = await reported(owner, 'fraud');
    const harassment = await reported(owner, 'harassment');
    const mod = await asPlatform(app, 'moderator');
    const url = `/admin/reports?workspaceId=${owner.workspaceId}`;
    const all = (await mod.get(url).expect(200)).body;
    expect(all.meta.total).toBe(3);
    expect([...ids(all)].sort()).toEqual([spam.id, fraud.id, harassment.id].sort());
    // motif
    expect(ids((await mod.get(`${url}&reason=fraud`).expect(200)).body)).toEqual([fraud.id]);
    expect([...ids((await mod.get(`${url}&reason=fraud,spam`).expect(200)).body)].sort()).toEqual([spam.id, fraud.id].sort());
    expect((await mod.get(`${url}&reason=ai_incorrect`).expect(200)).body.meta.total).toBe(0);
    // sorts of the headers
    expect(ids((await mod.get(`${url}&sort=createdAt`).expect(200)).body)).toEqual([spam.id, fraud.id, harassment.id]);
    expect(ids((await mod.get(`${url}&sort=-createdAt`).expect(200)).body)).toEqual([harassment.id, fraud.id, spam.id]);
    for (const sort of ['severity', '-severity', 'reason', '-reason', 'status', '-status']) expect((await mod.get(`${url}&sort=${sort}`).expect(200)).body.meta.total).toBe(3);
    // the two tabs of the page: customers / conversations, and AI answers
    expect((await mod.get(`${url}&type=customer,conversation&status=open,reviewing&sort=-createdAt`).expect(200)).body.meta.total).toBe(3);
    expect((await mod.get(`${url}&type=ai_message&status=open,reviewing&sort=-createdAt`).expect(200)).body.meta.total).toBe(0);
    expect((await mod.get(`${url}&reason=nope`).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    expect((await mod.get(`${url}&sort=workspace`).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    expect((await owner.get(url).expect(403)).body.error.code).toBe('FORBIDDEN');
  });

  it('GET /admin/blacklist: sort by a header', async () => {
    const sa = await platformUser(app, 'super_admin');
    const tag = uniq();
    const phones = [`0550${String(Math.floor(100000 + Math.random() * 899999))}`, `0660${String(Math.floor(100000 + Math.random() * 899999))}`];
    const made: string[] = [];
    for (const phone of phones) made.push((await sa.post('/admin/blacklist', { phone, reason: `Fraude répétée ${tag}` }).expect(201)).body.data.id);
    const url = `/admin/blacklist?q=${encodeURIComponent(`Fraude répétée ${tag}`)}`;
    expect(ids((await sa.get(`${url}&sort=createdAt`).expect(200)).body)).toEqual(made);
    expect(ids((await sa.get(`${url}&sort=-createdAt`).expect(200)).body)).toEqual([...made].reverse());
    expect(ids((await sa.get(`${url}&sort=phone`).expect(200)).body)).toEqual(made);
    expect(ids((await sa.get(`${url}&sort=-phone`).expect(200)).body)).toEqual([...made].reverse());
    expect((await sa.get(`${url}&sort=workspaceCount`).expect(200)).body.meta.total).toBe(2);
    // without `sort`: newest first, as before
    expect(ids((await sa.get(url).expect(200)).body)).toEqual([...made].reverse());
    expect((await sa.get(`${url}&active=true`).expect(200)).body.meta.total).toBe(2);
    expect((await sa.get(`${url}&sort=reason`).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    expect((await (await asOwner(app)).get('/admin/blacklist').expect(403)).body.error.code).toBe('FORBIDDEN');
    for (const id of made) await sa.delete(`/admin/blacklist/${id}`, { reason: 'Fin du test de tri de la liste' }).expect(200);
    expect((await sa.get(`${url}&active=true`).expect(200)).body.meta.total).toBe(0);
    expect((await sa.get(`${url}&active=false`).expect(200)).body.meta.total).toBe(2);
  });
});
