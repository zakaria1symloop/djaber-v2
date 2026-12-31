// PV-DJABER-04 point 8 — the clients for the merchant's own campaigns: the client's « Évaluation » (average of the ratings it
// gave its delivered orders, D5) as a filter of the list (chips like the products) and on the client page; its names on
// Facebook / Instagram on the client page; the export carries Wilaya, Commune, the two names, a link to the latest conversation
// on each network (the Djaber inbox) and the rating. The « Créé le » date filter stays as it is.
import request from 'supertest';
import { readXlsx } from '../../src/modules/jobs/xlsx';
import { asOperator, asOwner, type Actor } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { db, drain, jobOf } from '../support/m2';
import { channel, conversation } from '../support/m8';

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});

let seq = 0;
const phone = () => `05${Math.floor(10000000 + Math.random() * 89999999)}`;
/** A delivered order of the client, rated or not (the rating is what the customer answered — D5). */
const ratedOrder = (workspaceId: string, client: { id: string; name: string; phone: string | null }, rating: number | null, over: Record<string, unknown> = {}) =>
  db.order.create({
    data: {
      workspaceId,
      number: `CMD-CR-${Date.now()}-${++seq}`,
      clientId: client.id,
      source: 'manual',
      clientName: client.name,
      clientPhone: client.phone ?? '0550000000',
      subtotal: 1000,
      total: 1000,
      status: 'delivered',
      deliveredAt: new Date(),
      reviewRating: rating,
      reviewAnsweredAt: rating === null ? null : new Date(),
      ...over,
    },
  });

/**
 * Amina (5, 4, 4 ⇒ 4.3; Facebook + Instagram names and conversations; default address in Oran), Bilal (2 ⇒ 2.0; address only on an
 * order), Chahra (never rated), Dalia (3 ⇒ 3.0).
 */
const shop = async (owner: Actor) => {
  const ws = owner.workspaceId;
  const make = (name: string) => db.client.create({ data: { workspaceId: ws, name, phone: phone() } });
  const amina = await make('Amina Rating');
  const bilal = await make('Bilal Rating');
  const chahra = await make('Chahra Rating');
  const dalia = await make('Dalia Rating');
  for (const r of [5, 4, 4]) await ratedOrder(ws, amina, r);
  await ratedOrder(ws, amina, null); // not rated: left out
  const algiers = await db.commune.findFirstOrThrow({ where: { wilayaId: 16 }, orderBy: { id: 'asc' } });
  await ratedOrder(ws, bilal, 2, { wilayaId: 16, communeId: algiers.id });
  await ratedOrder(ws, dalia, 3);
  const oran = await db.commune.findFirstOrThrow({ where: { wilayaId: 31 }, orderBy: { id: 'asc' } });
  await db.clientAddress.create({ data: { clientId: amina.id, wilayaId: 31, communeId: oran.id, address: 'Rue test', isDefault: true } as never });
  const fb = await channel(ws, owner.userId, 'facebook');
  const ig = await channel(ws, owner.userId, 'instagram');
  await db.clientIdentity.create({ data: { clientId: amina.id, channelId: fb.id, externalSenderId: `fb-${Date.now()}-${++seq}`, displayName: 'Amina Fb' } });
  await db.clientIdentity.create({ data: { clientId: amina.id, channelId: ig.id, externalSenderId: `ig-${Date.now()}-${++seq}`, displayName: 'amina.ig' } });
  const old = await conversation(ws, fb.id, new Date(Date.now() - 86_400_000), { clientId: amina.id });
  const fbConv = await conversation(ws, fb.id, new Date(), { clientId: amina.id });
  const igConv = await conversation(ws, ig.id, new Date(), { clientId: amina.id });
  return { amina, bilal, chahra, dalia, oran, algiers, fbConv, igConv, old };
};

const names = async (actor: Actor, qs: string) => (await actor.get(`/clients?${qs}&q=Rating&sort=name`).expect(200)).body.data.map((r: any) => r.name.split(' ')[0]);

describe('PV-DJABER-04 point 8: the clients for the merchant’s campaigns', () => {
  it('filter « Évaluation »: each chip, several at once (any of them), with the other filters; an unknown chip ⇒ 422', async () => {
    const owner = await asOwner(app);
    await shop(owner);
    expect(await names(owner, 'rating=4plus')).toEqual(['Amina']);
    expect(await names(owner, 'rating=3plus')).toEqual(['Amina', 'Dalia']);
    expect(await names(owner, 'rating=under3')).toEqual(['Bilal']);
    expect(await names(owner, 'rating=none')).toEqual(['Chahra']);
    expect(await names(owner, 'rating=4plus,none')).toEqual(['Amina', 'Chahra']);
    expect(await names(owner, 'rating=4plus,3plus,under3,none')).toEqual(['Amina', 'Bilal', 'Chahra', 'Dalia']);
    // with the existing date filter « Créé le » (untouched): all of them were created today
    const today = new Date(Date.now() + 3600_000).toISOString().slice(0, 10);
    expect(await names(owner, `rating=3plus&createdFrom=${today}&createdTo=${today}`)).toEqual(['Amina', 'Dalia']);
    expect(await names(owner, 'rating=3plus&createdTo=2020-01-01')).toEqual([]);
    const bad = await owner.get('/clients?rating=5plus');
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('list column « Évaluation » (31/12): each row carries its rating; sort=rating / -rating, the clients without one always last', async () => {
    const owner = await asOwner(app);
    await shop(owner);
    const rows = (await owner.get('/clients?q=Rating&sort=name').expect(200)).body.data;
    expect(Object.fromEntries(rows.map((r: any) => [r.name.split(' ')[0], r.rating]))).toEqual({ Amina: { average: 4.3, count: 3 }, Bilal: { average: 2, count: 1 }, Chahra: null, Dalia: { average: 3, count: 1 } });
    const sorted = async (sort: string) => (await owner.get(`/clients?q=Rating&sort=${sort}`).expect(200)).body.data.map((r: any) => r.name.split(' ')[0]);
    expect(await sorted('-rating')).toEqual(['Amina', 'Dalia', 'Bilal', 'Chahra']);
    expect(await sorted('rating')).toEqual(['Bilal', 'Dalia', 'Amina', 'Chahra']);
    // paged from the sorted ids, total kept
    const p2 = (await owner.get('/clients?q=Rating&sort=-rating&pageSize=25&page=1').expect(200)).body;
    expect(p2.meta.total).toBe(4);
  });

  it('client page: the rating {average, count} (null without a rated order) and the names on Facebook / Instagram', async () => {
    const owner = await asOwner(app);
    const { amina, chahra } = await shop(owner);
    const a = (await owner.get(`/clients/${amina.id}`).expect(200)).body.data;
    expect(a.rating).toEqual({ average: 4.3, count: 3 });
    expect(a.socialNames).toEqual({ facebook: 'Amina Fb', instagram: 'amina.ig' });
    const c = (await owner.get(`/clients/${chahra.id}`).expect(200)).body.data;
    expect(c.rating).toBeNull();
    expect(c.socialNames).toEqual({ facebook: null, instagram: null });
    // an operator reads the client page too (clients.read)
    const op = await asOperator(app, owner.workspaceId);
    expect((await op.get(`/clients/${amina.id}`).expect(200)).body.data.rating).toEqual({ average: 4.3, count: 3 });
    // another shop does not see this client
    const other = await asOwner(app);
    await other.get(`/clients/${amina.id}`).expect(404);
  });

  it('export: Wilaya, Commune, Facebook / Instagram names, the latest conversation on each (inbox link), Évaluation — filters and sort kept', async () => {
    const owner = await asOwner(app);
    const { amina, fbConv, igConv, oran, algiers } = await shop(owner);
    const jobId = (await owner.get('/clients/export?q=Rating&sort=name&rating=4plus,under3,none').expect(202)).body.data.jobId;
    await drain(app, owner.workspaceId);
    const url = (await jobOf(owner, jobId)).resultUrl as string;
    const file = await request(app.http())
      .get(new URL(url).pathname + new URL(url).search)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const sheet = readXlsx(file.body as Buffer);
    const header = sheet[0]!;
    const at = (name: string) => header.indexOf(name);
    const added = ['Wilaya', 'Commune', 'Nom Facebook', 'Nom Instagram', 'Conversation Facebook', 'Conversation Instagram', 'Évaluation'];
    expect(header.slice(-7)).toEqual(added);
    const rows = sheet.slice(1).map((r) => Object.fromEntries(['Nom', ...added].map((h) => [h, r[at(h)] ?? ''])));
    expect(rows.map((r) => r.Nom)).toEqual(['Amina Rating', 'Bilal Rating', 'Chahra Rating']);
    const [a, b, c] = rows;
    expect(a).toMatchObject({ Wilaya: 'Oran', Commune: oran.nameFr, 'Nom Facebook': 'Amina Fb', 'Nom Instagram': 'amina.ig', Évaluation: '4.3' });
    expect(a!['Conversation Facebook']).toMatch(new RegExp(`/fr/inbox/${fbConv.id}$`));
    expect(a!['Conversation Instagram']).toMatch(new RegExp(`/fr/inbox/${igConv.id}$`));
    // no saved address: the wilaya and commune of the client's last order (what the client page shows)
    expect(b).toMatchObject({ Wilaya: 'Alger', Commune: algiers.nameFr, 'Nom Facebook': '', 'Conversation Facebook': '', Évaluation: '2' });
    expect(c).toMatchObject({ Wilaya: '', Commune: '', Évaluation: '' });
    expect(amina.id).toBeTruthy();
  });
});
