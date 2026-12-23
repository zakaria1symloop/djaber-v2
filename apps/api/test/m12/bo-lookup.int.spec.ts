// M12 (back office V3, docs/specs/15-back-office-v3.md §3 « Filters by relation ») — `GET /admin/bo/lookup/:entity`:
// the records a filter of a list can be set to, searched on the server, and the names of the records already chosen.
import { randomUUID } from 'node:crypto';
import { rawPrisma as db } from '@djaber/db';
import { BO_LOOKUP_LIMIT, BoLookupEntityValues, type BoLookupOptionDto } from '@djaber/shared';
import { anonymous, asOwner, asPlatform } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});

const tag = () => randomUUID().slice(0, 8);
type Platform = Awaited<ReturnType<typeof asPlatform>>;
const options = async (actor: Platform, entity: string, query = ''): Promise<BoLookupOptionDto[]> => (await actor.get(`/admin/bo/lookup/${entity}${query}`).expect(200)).body.data;

describe('specs 15 §3 — the records a filter lists', () => {
  it('finds a shop by its name or by its owner e-mail, and tells two shops apart by the owner', async () => {
    const sa = await asPlatform(app);
    const owner = await asOwner(app);
    const k = tag();
    await db.workspace.update({ where: { id: owner.workspaceId }, data: { name: `Atelier ${k}` } });
    const me = await db.user.findUniqueOrThrow({ where: { id: owner.userId } });

    const byName = await options(sa, 'workspace', `?q=atelier ${k}`);
    expect(byName).toEqual([{ id: owner.workspaceId, label: `Atelier ${k}`, hint: me.email }]);
    const byMail = await options(sa, 'workspace', `?q=${encodeURIComponent(me.email)}`);
    expect(byMail.map((o) => o.id)).toEqual([owner.workspaceId]);
    // the owner of that shop, as a person
    const people = await options(sa, 'owner', `?q=${encodeURIComponent(me.email)}`);
    expect(people).toEqual([{ id: owner.userId, label: `${me.firstName} ${me.lastName}`.trim(), hint: me.email }]);
    // a platform member is not an owner, and an owner is not a platform member
    expect((await options(sa, 'admin', `?q=${encodeURIComponent(me.email)}`)).length).toBe(0);
  });

  it('gives back the names of the records already chosen, whatever is searched', async () => {
    const sa = await asPlatform(app);
    const a = await asOwner(app);
    const b = await asOwner(app);
    const k = tag();
    await db.workspace.update({ where: { id: a.workspaceId }, data: { name: `Choisie ${k}` } });
    await db.workspace.update({ where: { id: b.workspaceId }, data: { name: `Cherchée ${k}` } });
    const got = await options(sa, 'workspace', `?ids=${a.workspaceId},pas-un-id&q=cherchée ${k}`);
    expect(got.map((o) => o.label)).toEqual([`Choisie ${k}`, `Cherchée ${k}`]);
    // the chosen record is not listed twice when the search finds it too
    const twice = await options(sa, 'workspace', `?ids=${a.workspaceId}&q=choisie ${k}`);
    expect(twice.map((o) => o.id)).toEqual([a.workspaceId]);
  });

  it('lists the products, categories, pages, agents and members of one shop only when the shop is given', async () => {
    const sa = await asPlatform(app);
    const a = await asOwner(app);
    const b = await asOwner(app);
    const k = tag();
    const cat = await db.category.create({ data: { workspaceId: a.workspaceId, name: `Parfums ${k}` } });
    await db.category.create({ data: { workspaceId: b.workspaceId, name: `Parfums ${k}` } });
    const p = await db.product.create({ data: { workspaceId: a.workspaceId, name: `Oud ${k}`, sku: `OUD-${k}`, price: 4900, categoryId: cat.id } });
    await db.product.create({ data: { workspaceId: b.workspaceId, name: `Oud ${k}`, sku: `OUD-${k}`, price: 5100 } });

    expect((await options(sa, 'category', `?q=parfums ${k}`)).length).toBe(2);
    expect((await options(sa, 'category', `?q=parfums ${k}&workspaceId=${a.workspaceId}`)).map((o) => o.id)).toEqual([cat.id]);
    const products = await options(sa, 'product', `?q=OUD-${k}&workspaceId=${a.workspaceId}`);
    expect(products.map((o) => o.id)).toEqual([p.id]);
    expect(products[0]!.hint).toContain(`OUD-${k}`);
    // the members of a shop: the owner; none without the shop
    expect((await options(sa, 'member', `?workspaceId=${a.workspaceId}`)).map((o) => [o.id, o.hint])).toEqual([[a.userId, 'owner']]);
    expect(await options(sa, 'member')).toEqual([]);
  });

  it('lists the wilayas whole, the communes of a wilaya, the offers and the platform team', async () => {
    const sa = await asPlatform(app);
    const wilayas = await options(sa, 'wilaya');
    expect(wilayas.length).toBeGreaterThanOrEqual(58);
    expect(wilayas.find((w) => w.id === '16')).toMatchObject({ label: 'Alger', hint: '16' });
    expect((await options(sa, 'wilaya', '?q=alg')).map((w) => w.id)).toContain('16');
    const communes = await options(sa, 'commune', '?wilayaId=16');
    expect(communes.length).toBeGreaterThan(0);
    expect(communes.length).toBeLessThanOrEqual(BO_LOOKUP_LIMIT);
    expect(new Set(communes.map((c) => c.hint))).toEqual(new Set(['Alger']));
    const plans = await options(sa, 'plan');
    expect(plans.map((p) => p.hint)).toEqual(expect.arrayContaining(['pro']));
    const team = await options(sa, 'admin', '?q=pf-');
    expect(team.length).toBeGreaterThan(0);
  });

  it('finds an incident by its title in any language, tells two apart by the day they started, and names a chosen one', async () => {
    const sa = await asPlatform(app);
    const k = tag();
    const a = await db.incident.create({ data: { title: { fr: `Messenger en retard ${k}`, en: `Messenger delayed ${k}` }, createdById: sa.userId, startedAt: new Date('2026-11-04T23:30:00Z') } });
    const b = await db.incident.create({ data: { title: { fr: `Paiement refusé ${k}` }, createdById: sa.userId, startedAt: new Date('2026-11-09T09:00:00Z') } });
    // 4 Nov 23:30 UTC is already 5 Nov in Algiers
    expect(await options(sa, 'incident', `?q=messenger en retard ${k}`)).toEqual([{ id: a.id, label: `Messenger en retard ${k}`, hint: '2026-11-05' }]);
    expect((await options(sa, 'incident', `?q=delayed ${k}`)).map((o) => o.id)).toEqual([a.id]);
    // newest first; the chosen one stays whatever is searched
    expect((await options(sa, 'incident', `?q=${k}`)).map((o) => o.id)).toEqual([b.id, a.id]);
    expect((await options(sa, 'incident', `?ids=${a.id}&q=paiement refusé ${k}`)).map((o) => o.id)).toEqual([a.id, b.id]);
    await (await asPlatform(app, 'support')).get('/admin/bo/lookup/incident').expect(200);
    await (await asOwner(app)).get('/admin/bo/lookup/incident').expect(403);
  });

  it('answers every entity of the list, at most the limit of options, and 404 for another word', async () => {
    const sa = await asPlatform(app);
    for (const entity of BoLookupEntityValues) {
      const got = await options(sa, entity);
      expect(Array.isArray(got)).toBe(true);
      if (entity !== 'wilaya' && entity !== 'aiProvider') expect(got.length).toBeLessThanOrEqual(BO_LOOKUP_LIMIT);
      for (const o of got) expect(typeof o.id === 'string' && typeof o.label === 'string' && o.label.length > 0).toBe(true);
    }
    await sa.get('/admin/bo/lookup/customer').expect(404);
    await sa.get('/admin/bo/lookup/workspace?workspaceId=nope').expect(422);
  });

  it('is read by every platform role and by nobody else', async () => {
    for (const role of ['support', 'moderator', 'finance', 'read']) await (await asPlatform(app, role)).get('/admin/bo/lookup/plan').expect(200);
    await (await asOwner(app)).get('/admin/bo/lookup/workspace').expect(403);
    await anonymous(app).get('/admin/bo/lookup/workspace').expect(401);
    const res = await (await asPlatform(app, 'support', { totpEnabled: false })).get('/admin/bo/lookup/workspace').expect(403);
    expect(res.body.error.code).toBe('TWO_FA_REQUIRED_FOR_ROLE');
  });
});
