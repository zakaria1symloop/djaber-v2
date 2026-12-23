// M12 back office V3 — « Réseaux sociaux » (docs/specs/15-back-office-v3.md §5.7, BO-10 / BO-10b / BO-10c): the list of
// every connected page with its figures (`GET /admin/bo/social/pages`), the record of one page (`…/pages/:id`), the tiles
// (`…/summary`) and the state of the link with Meta (`…/meta`). Figures are counts: no customer's name, phone or message.
import { randomUUID } from 'node:crypto';
import { rawPrisma as db } from '@djaber/db';
import { asOwner, asPlatform } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { forbidNetwork } from '../support/m3';
import { agents } from '../support/m9';

let app: TestApp;
let net: ReturnType<typeof forbidNetwork>;
beforeAll(async () => {
  app = await createTestApp();
  net = forbidNetwork();
});
afterAll(async () => {
  net.restore();
  await app.close();
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (msAgo: number) => new Date(Date.now() - msAgo);
const tag = () => randomUUID().slice(0, 8);
let seq = 0;
const metaId = () => `77${String(Date.now()).slice(-9)}${String(++seq).padStart(4, '0')}`;
const CUSTOMER_NAME = 'Yasmine Benali';
const CUSTOMER_PHONE = '0661234567';
const CUSTOMER_TEXT = 'Bonjour je veux le parfum';

type Platform = Awaited<ReturnType<typeof asPlatform>>;
type PageRow = {
  id: string;
  name: string;
  platform: string;
  externalId: string;
  status: string;
  released: boolean;
  workspace: { id: string; name: string; status: string; plan: { slug: string; name: string } };
  agent: { id: string; name: string; status: string; isActive: boolean } | null;
  figures: { received: number; aiAnswered: number; aiRatePct: number | null; orders: number };
  lastMessageAt: string | null;
};

/**
 * One shop (plan pro) with: « Alpha » (Facebook, connected, an active agent, messages and orders), « Beta » (its Instagram
 * account, connection to redo, a paused agent, token over), « Gamma » (Facebook, waiting for Meta, no agent, no message)
 * and « Delta » (released: disconnected, `<id>#<stamp>`).
 *
 * On Alpha, last 24 h: 3 messages of customers — one answered by the AI, one answered by a person, one whose AI answer
 * was refused by Meta (so: not answered) — and 2 orders. Three days ago: 1 message answered by the AI, 1 order.
 */
const scene = async () => {
  const t = tag();
  const owner = await asOwner(app);
  const ws = owner.workspaceId;
  const [agentOn, agentOff] = await agents(ws, 2);
  await db.agent.update({ where: { id: agentOn!.id }, data: { name: `Lina ${t}` } });
  await db.agent.update({ where: { id: agentOff!.id }, data: { name: `Sami ${t}`, status: 'paused', isActive: false } });
  const channel = (platform: 'facebook' | 'instagram', name: string, over: Record<string, unknown> = {}) =>
    db.channel.create({ data: { workspaceId: ws, platform, externalId: metaId(), name: `${name} ${t}`, connectedById: owner.userId, status: 'active', ...over } as never });
  const alpha = await channel('facebook', 'Alpha', { grantedScopes: ['pages_messaging', 'pages_show_list'], webhookSubscribed: true, tokenExpiresAt: at(-3 * DAY), lastTokenCheckAt: at(HOUR) });
  const beta = await channel('instagram', 'Beta', { status: 'needs_reconnect', parentChannelId: alpha.id, tokenExpiresAt: at(2 * DAY), webhookSubscribed: false });
  const gamma = await channel('facebook', 'Gamma', { status: 'pending_review' });
  const delta = await channel('facebook', 'Delta', { status: 'disconnected', externalId: `${metaId()}#${Date.now()}` });
  await db.agentChannel.create({ data: { agentId: agentOn!.id, channelId: alpha.id } });
  await db.agentChannel.create({ data: { agentId: agentOff!.id, channelId: beta.id } });
  await db.channelEvent.create({ data: { workspaceId: ws, channelId: alpha.id, kind: 'connected', actorType: 'user', actorId: owner.userId, at: at(5 * DAY) } });
  await db.channelEvent.create({ data: { workspaceId: ws, channelId: alpha.id, kind: 'token_checked', actorType: 'system', at: at(HOUR) } });

  const client = await db.client.create({ data: { workspaceId: ws, name: CUSTOMER_NAME, phone: CUSTOMER_PHONE } });
  const talk = async (channelId: string, last: Date) => db.conversation.create({ data: { workspaceId: ws, channelId, externalSenderId: `psid-${tag()}`, clientId: client.id, lastMessageAt: last, lastCustomerMessageAt: last } });
  const say = (conversationId: string, direction: 'in' | 'out', author: 'customer' | 'ai' | 'human', sentAt: Date, over: Record<string, unknown> = {}) =>
    db.message.create({ data: { workspaceId: ws, conversationId, direction, author, sentAt, text: CUSTOMER_TEXT, ...over } as never });
  // answered by the AI
  const c1 = await talk(alpha.id, at(3 * HOUR - 60_000));
  await say(c1.id, 'in', 'customer', at(3 * HOUR));
  await say(c1.id, 'out', 'ai', at(3 * HOUR - 60_000));
  // answered by a person of the shop
  const c2 = await talk(alpha.id, at(2 * HOUR - 60_000));
  await say(c2.id, 'in', 'customer', at(2 * HOUR));
  await say(c2.id, 'out', 'human', at(2 * HOUR - 60_000));
  // the AI answer was refused by Meta, the follow-up was outside the 24 h window: nobody answered
  const c3 = await talk(alpha.id, at(HOUR));
  await say(c3.id, 'in', 'customer', at(HOUR));
  await say(c3.id, 'out', 'ai', at(HOUR - 60_000), { deliveryStatus: 'failed', error: 'META_TOKEN_INVALID' });
  await say(c3.id, 'out', 'ai', at(HOUR - 120_000), { deliveryStatus: 'skipped_window' });
  // three days ago: answered by the AI
  const c4 = await talk(alpha.id, at(3 * DAY - 60_000));
  await say(c4.id, 'in', 'customer', at(3 * DAY));
  await say(c4.id, 'out', 'ai', at(3 * DAY - 60_000));
  const order = (n: number, createdAt: Date) =>
    db.order.create({ data: { workspaceId: ws, number: `CMD-${t}-${n}`, clientId: client.id, channelId: alpha.id, source: 'ai', clientName: CUSTOMER_NAME, clientPhone: CUSTOMER_PHONE, subtotal: 4500, total: 4900, status: 'new', createdAt } });
  await order(1, at(5 * HOUR));
  await order(2, at(6 * HOUR));
  await order(3, at(3 * DAY));
  return { t, owner, ws, alpha, beta, gamma, delta, agentOn: agentOn!, agentOff: agentOff! };
};
const pages = async (a: Platform, query: string): Promise<{ data: PageRow[]; meta: { total: number; period: string } }> => (await a.get(`/admin/bo/social/pages?${query}`).expect(200)).body;
const names = (rows: PageRow[]) => rows.map((r) => r.name.split(' ')[0]);

describe('GET /admin/bo/social/pages', () => {
  it('lists the connected pages of a shop with their real figures over the period; nothing of a customer', async () => {
    const s = await scene();
    const read = await asPlatform(app, 'read');
    const day = await pages(read, `workspaceId=${s.ws}&sort=name`);
    expect(names(day.data)).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(day.meta).toMatchObject({ total: 3, period: '24h' });
    const alpha = day.data[0]!;
    expect(alpha).toMatchObject({
      id: s.alpha.id,
      platform: 'facebook',
      externalId: s.alpha.externalId,
      status: 'active',
      released: false,
      workspace: { id: s.ws, status: 'active', plan: { slug: 'pro', name: expect.any(String) } },
      agent: { id: s.agentOn.id, name: `Lina ${s.t}`, status: 'active', isActive: true },
      figures: { received: 3, aiAnswered: 1, aiRatePct: 33, orders: 2 },
    });
    expect(Date.parse(alpha.lastMessageAt!)).toBeGreaterThan(Date.now() - 2 * HOUR);
    expect(day.data[1]).toMatchObject({ status: 'needs_reconnect', agent: { id: s.agentOff.id, status: 'paused', isActive: false }, figures: { received: 0, aiAnswered: 0, aiRatePct: null, orders: 0 }, lastMessageAt: null });
    expect(day.data[2]).toMatchObject({ status: 'pending_review', agent: null });

    const week = await pages(read, `workspaceId=${s.ws}&sort=name&period=7d`);
    expect(week.meta.period).toBe('7d');
    expect(week.data[0]!.figures).toEqual({ received: 4, aiAnswered: 2, aiRatePct: 50, orders: 3 });

    const raw = JSON.stringify([day, week]);
    for (const secret of [CUSTOMER_NAME, CUSTOMER_PHONE, CUSTOMER_TEXT]) expect(raw).not.toContain(secret);
  });

  it('a released page is listed only when its state is asked for, under its public identifier', async () => {
    const s = await scene();
    const read = await asPlatform(app, 'read');
    const gone = await pages(read, `workspaceId=${s.ws}&status=disconnected`);
    expect(gone.data).toHaveLength(1);
    expect(gone.data[0]).toMatchObject({ id: s.delta.id, released: true, externalId: s.delta.externalId.split('#')[0] });
    expect((await pages(read, `workspaceId=${s.ws}&status=disconnected,needs_reconnect&sort=name`)).data.map((r) => r.id)).toEqual([s.beta.id, s.delta.id]);
  });

  it('filters by network, state, plan, agent, last message and search', async () => {
    const s = await scene();
    const read = await asPlatform(app, 'read');
    const of = async (query: string) => names((await pages(read, `workspaceId=${s.ws}&sort=name&${query}`)).data);
    expect(await of('platform=instagram')).toEqual(['Beta']);
    expect(await of('platform=facebook')).toEqual(['Alpha', 'Gamma']);
    expect(await of('status=needs_reconnect')).toEqual(['Beta']);
    expect(await of('status=active,pending_review')).toEqual(['Alpha', 'Gamma']);
    expect(await of('planSlug=pro')).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(await of('planSlug=free')).toEqual([]);
    expect(await of('agent=with')).toEqual(['Alpha', 'Beta']);
    expect(await of('agent=without')).toEqual(['Gamma']);
    expect(await of('agent=paused')).toEqual(['Beta']);
    expect(await of(`agentId=${s.agentOn.id}`)).toEqual(['Alpha']);
    // Africa/Algiers days (UTC+1), both included: the last message of Alpha was written within the last two days
    const algiers = (msAgo: number) => new Date(Date.now() + HOUR - msAgo).toISOString().slice(0, 10);
    expect(await of(`lastMessageFrom=${algiers(DAY)}&lastMessageTo=${algiers(0)}`)).toEqual(['Alpha']);
    expect(await of('lastMessageFrom=2020-01-01&lastMessageTo=2020-01-31')).toEqual([]);
    expect(await of('lastMessageFrom=2020-01-01')).toEqual(['Alpha']);

    // search: name of the page, name of the shop, start of the Meta identifier — across every shop
    expect((await pages(read, `q=${encodeURIComponent(`Beta ${s.t}`)}`)).data.map((r) => r.id)).toEqual([s.beta.id]);
    expect((await pages(read, `q=${s.gamma.externalId.slice(0, 12)}`)).data.map((r) => r.id)).toContain(s.gamma.id);
    const shopName = (await db.workspace.findUniqueOrThrow({ where: { id: s.ws } })).name;
    expect((await pages(read, `q=${encodeURIComponent(shopName)}&pageSize=100`)).data.map((r) => r.id)).toEqual(expect.arrayContaining([s.alpha.id, s.beta.id, s.gamma.id]));
    // `%` is read as itself
    expect((await pages(read, `workspaceId=${s.ws}&q=${encodeURIComponent('%%')}`)).data).toEqual([]);
  });

  it('sorts by every header; pages without a value come last', async () => {
    const s = await scene();
    const read = await asPlatform(app, 'read');
    const of = async (sort: string) => names((await pages(read, `workspaceId=${s.ws}&sort=${sort}`)).data);
    expect(await of('-name')).toEqual(['Gamma', 'Beta', 'Alpha']);
    expect((await of('platform'))[2]).toBe('Beta');
    expect((await of('-messages'))[0]).toBe('Alpha');
    expect((await of('-orders'))[0]).toBe('Alpha');
    expect((await of('-aiRate'))[0]).toBe('Alpha');
    expect((await of('aiRate'))[0]).toBe('Alpha'); // the only page with a rate; the others have none
    expect((await of('-lastMessageAt'))[0]).toBe('Alpha');
    expect((await of('lastMessageAt'))[0]).toBe('Alpha');
    expect(await of('agent')).toEqual(['Alpha', 'Beta', 'Gamma']); // Lina, Sami, then no agent
    expect(await of('status')).toEqual(['Alpha', 'Beta', 'Gamma']); // active, needs_reconnect, pending_review
    expect(await of('connectedAt')).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect((await of('workspace')).sort()).toEqual(['Alpha', 'Beta', 'Gamma']);
    // default order = the last message first
    expect(names((await pages(read, `workspaceId=${s.ws}`)).data)[0]).toBe('Alpha');
  });

  it('pages: 25 by default, the size asked for otherwise', async () => {
    const s = await scene();
    const read = await asPlatform(app, 'read');
    const first = (await read.get(`/admin/bo/social/pages?workspaceId=${s.ws}&sort=name&pageSize=25&page=1`).expect(200)).body;
    expect(first.meta).toMatchObject({ total: 3, page: 1, pageSize: 25 });
    expect((await read.get(`/admin/bo/social/pages?workspaceId=${s.ws}&page=2`).expect(200)).body.data).toEqual([]);
  });

  it('refuses what it does not know: 422 with the field', async () => {
    const sa = await asPlatform(app, 'super_admin');
    // a list filter names the refused value by its place (`status.0`), a single one by its name
    const bad = async (query: string, field: string) => {
      const fields = Object.keys((await sa.get(`/admin/bo/social/pages?${query}`).expect(422)).body.error.fields ?? {});
      expect([query, fields.some((k) => k === field || k.startsWith(`${field}.`))]).toEqual([query, true]);
    };
    await bad('sort=-phone', 'sort');
    await bad('status=broken', 'status');
    await bad('platform=tiktok', 'platform');
    await bad('period=1y', 'period');
    await bad('agent=maybe', 'agent');
    await bad('workspaceId=42', 'workspaceId');
    await bad('pageSize=10', 'pageSize');
    await bad('q=a', 'q');
    await bad('lastMessageFrom=2026-02-30', 'lastMessageFrom');
    await bad('lastMessageFrom=2026-03-10&lastMessageTo=2026-03-01', 'lastMessageTo');
    expect((await sa.get('/admin/bo/social/pages?customer=1').expect(422)).body.error.code).toBe('VALIDATION_ERROR');
  });

  it('every platform role reads the list; a merchant never does, not even for the own shop', async () => {
    const s = await scene();
    for (const role of ['super_admin', 'support', 'moderator', 'finance', 'read']) await (await asPlatform(app, role)).get(`/admin/bo/social/pages?workspaceId=${s.ws}`).expect(200);
    expect((await s.owner.get(`/admin/bo/social/pages?workspaceId=${s.ws}`).expect(403)).body.error.code).toBe('FORBIDDEN');
    expect((await s.owner.get(`/admin/bo/social/pages/${s.alpha.id}`).expect(403)).body.error.code).toBe('FORBIDDEN');
    expect((await s.owner.get('/admin/bo/social/summary').expect(403)).body.error.code).toBe('FORBIDDEN');
    expect((await s.owner.get('/admin/bo/social/meta').expect(403)).body.error.code).toBe('FORBIDDEN');
  });

  it('the pages of a purged shop are not listed', async () => {
    const s = await scene();
    const read = await asPlatform(app, 'read');
    await db.workspace.update({ where: { id: s.ws }, data: { status: 'purged' } });
    expect((await pages(read, `workspaceId=${s.ws}`)).data).toEqual([]);
    expect((await read.get(`/admin/bo/social/pages/${s.alpha.id}`).expect(404)).body.error.code).toBe('NOT_FOUND');
  });
});

// Owner's test of 23/12/2026: the list is filtered by what a page is linked to — its shop, the owner and the plan of that
// shop, the agent that answers on it — by the ID of the record, and a row carries the picture of the page and the logo of
// its shop.
describe('GET /admin/bo/social/pages — filters by relation and pictures (BO-10)', () => {
  const LOGO = 'https://cdn.example.test/shop-logo.png';
  const AVATAR = 'https://cdn.example.test/page-alpha.jpg';

  it('filters by the owner of the shop, by the plan (id) and by the agent, across every shop', async () => {
    const s = await scene();
    const other = await asOwner(app, 'starter');
    const elsewhere = await db.channel.create({ data: { workspaceId: other.workspaceId, platform: 'facebook', externalId: metaId(), name: `Omega ${s.t}`, connectedById: other.userId, status: 'active' } });
    const read = await asPlatform(app, 'read');
    const [pro, starter] = await Promise.all([db.plan.findUniqueOrThrow({ where: { slug: 'pro' } }), db.plan.findUniqueOrThrow({ where: { slug: 'starter' } })]);
    const ids = async (query: string) => (await pages(read, `sort=name&pageSize=100&${query}`)).data.map((r) => r.id);

    // the owner: the pages of the shop that person owns, and no other
    expect(await ids(`ownerId=${s.owner.userId}`)).toEqual([s.alpha.id, s.beta.id, s.gamma.id]);
    expect(await ids(`ownerId=${other.userId}`)).toEqual([elsewhere.id]);
    expect(await ids(`ownerId=${randomUUID()}`)).toEqual([]);
    // a platform member owns no shop
    expect(await ids(`ownerId=${read.userId}`)).toEqual([]);

    // the plan the shop is on today, by its id — one or several
    expect(await ids(`workspaceId=${s.ws}&planId=${pro.id}`)).toEqual([s.alpha.id, s.beta.id, s.gamma.id]);
    expect(await ids(`workspaceId=${s.ws}&planId=${starter.id}`)).toEqual([]);
    expect(await ids(`workspaceId=${other.workspaceId}&planId=${starter.id}`)).toEqual([elsewhere.id]);
    expect(await ids(`q=${s.t}&planId=${starter.id},${pro.id}`)).toEqual([s.alpha.id, s.beta.id, s.gamma.id, elsewhere.id]);
    expect(await ids(`q=${s.t}&planId=${starter.id}`)).toEqual([elsewhere.id]);

    // the agent that answers, without naming the shop (the picker lists the agents of every shop)
    expect(await ids(`agentId=${s.agentOn.id}`)).toEqual([s.alpha.id]);
    expect(await ids(`agentId=${s.agentOff.id}&ownerId=${s.owner.userId}&planId=${pro.id}`)).toEqual([s.beta.id]);
    expect(await ids(`agentId=${s.agentOn.id}&ownerId=${other.userId}`)).toEqual([]);
  });

  it('a row carries the picture of the page and the logo of its shop, null when none is stored', async () => {
    const s = await scene();
    await db.channel.update({ where: { id: s.alpha.id }, data: { avatarUrl: AVATAR } });
    await db.workspace.update({ where: { id: s.ws }, data: { logoUrl: LOGO } });
    const read = await asPlatform(app, 'read');
    const rows = (await read.get(`/admin/bo/social/pages?workspaceId=${s.ws}&sort=name`).expect(200)).body.data;
    expect(rows.map((r: { avatarUrl: string | null; workspace: { logoUrl: string | null } }) => [r.avatarUrl, r.workspace.logoUrl])).toEqual([
      [AVATAR, LOGO],
      [null, LOGO],
      [null, LOGO],
    ]);
    const record = (await read.get(`/admin/bo/social/pages/${s.alpha.id}`).expect(200)).body.data;
    expect(record).toMatchObject({ avatarUrl: AVATAR, workspace: { id: s.ws, logoUrl: LOGO } });
  });

  it('422 on an id that is not one; the role is still asked for', async () => {
    const s = await scene();
    const sa = await asPlatform(app, 'super_admin');
    const bad = async (query: string, field: string) => {
      const fields = Object.keys((await sa.get(`/admin/bo/social/pages?${query}`).expect(422)).body.error.fields ?? {});
      expect([query, fields.some((k) => k === field || k.startsWith(`${field}.`))]).toEqual([query, true]);
    };
    await bad('ownerId=42', 'ownerId');
    await bad('planId=pro', 'planId');
    await bad(`planId=${randomUUID()},nope`, 'planId');
    await bad('agentId=lina', 'agentId');
    const plan = await db.plan.findUniqueOrThrow({ where: { slug: 'pro' } });
    expect((await s.owner.get(`/admin/bo/social/pages?ownerId=${s.owner.userId}&planId=${plan.id}`).expect(403)).body.error.code).toBe('FORBIDDEN');
  });
});

describe('GET /admin/bo/social/pages/:id', () => {
  it('gives the record of a page: connection, permissions, agent, figures, refused sends, last error, history', async () => {
    const s = await scene();
    const support = await asPlatform(app, 'support');
    const d = (await support.get(`/admin/bo/social/pages/${s.alpha.id}`).expect(200)).body.data;
    expect(d).toMatchObject({
      id: s.alpha.id,
      period: '24h',
      figures: { received: 3, aiAnswered: 1, aiRatePct: 33, orders: 2 },
      connection: { tokenExpired: false, webhookSubscribed: true },
      grantedScopes: ['pages_messaging', 'pages_show_list'],
      parent: null,
      children: [{ id: s.beta.id, status: 'needs_reconnect' }],
      sends: { sent: 2, failed: 1, skippedWindow: 1 },
      lastError: { code: 'META_TOKEN_INVALID' },
      agent: { id: s.agentOn.id },
    });
    expect(Date.parse(d.connection.tokenExpiresAt)).toBeGreaterThan(Date.now());
    expect(d.connection.lastInboundAt).not.toBeNull();
    expect(d.history.map((h: { kind: string }) => h.kind)).toEqual(['token_checked', 'connected']);
    expect(d.history[1]).toMatchObject({ actorType: 'user', actorName: expect.any(String) });

    const week = (await support.get(`/admin/bo/social/pages/${s.alpha.id}?period=7d`).expect(200)).body.data;
    expect(week).toMatchObject({ period: '7d', figures: { received: 4, aiAnswered: 2, aiRatePct: 50, orders: 3 }, sends: { sent: 3, failed: 1, skippedWindow: 1 } });

    const child = (await support.get(`/admin/bo/social/pages/${s.beta.id}`).expect(200)).body.data;
    expect(child).toMatchObject({ parent: { id: s.alpha.id }, children: [], connection: { tokenExpired: true, webhookSubscribed: false, lastInboundAt: null }, lastError: null, sends: { sent: 0, failed: 0, skippedWindow: 0 }, history: [] });

    const raw = JSON.stringify([d, week, child]);
    for (const secret of [CUSTOMER_NAME, CUSTOMER_PHONE, CUSTOMER_TEXT]) expect(raw).not.toContain(secret);
  });

  it('404 for an unknown page or an identifier that is not one; 422 for an unknown period', async () => {
    const s = await scene();
    const read = await asPlatform(app, 'read');
    expect((await read.get(`/admin/bo/social/pages/${randomUUID()}`).expect(404)).body.error.code).toBe('NOT_FOUND');
    expect((await read.get('/admin/bo/social/pages/not-an-id').expect(404)).body.error.code).toBe('NOT_FOUND');
    expect((await read.get(`/admin/bo/social/pages/${s.alpha.id}?period=1y`).expect(422)).body.error.fields.period).toBeDefined();
  });

  it('a released page says so and cannot be released again', async () => {
    const s = await scene();
    const sa = await asPlatform(app, 'super_admin');
    expect((await sa.get(`/admin/bo/social/pages/${s.delta.id}`).expect(200)).body.data).toMatchObject({ released: true, status: 'disconnected' });
    expect((await sa.post(`/admin/channels/${s.delta.id}/release`, { reason: 'La page appartient à une autre boutique' }).expect(409)).body.error.code).toBe('CONFLICT');
    // « Libérer la page » from the list: the page leaves the connected pages
    await sa.post(`/admin/channels/${s.gamma.id}/release`, { reason: 'La page appartient à une autre boutique' }).expect(200);
    expect(names((await pages(sa, `workspaceId=${s.ws}&sort=name`)).data)).toEqual(['Alpha', 'Beta']);
    expect((await sa.get(`/admin/bo/social/pages/${s.gamma.id}`).expect(200)).body.data).toMatchObject({ released: true, externalId: s.gamma.externalId });
  });
});

describe('GET /admin/bo/social/summary', () => {
  it('counts the connected pages by network and state, and the messages of the last 24 h', async () => {
    const read = await asPlatform(app, 'read');
    const get = async () => (await read.get('/admin/bo/social/summary').expect(200)).body.data;
    const before = await get();
    expect(before).toMatchObject({
      pages: { total: expect.any(Number), facebook: expect.any(Number), instagram: expect.any(Number), shops: expect.any(Number), needsReconnect: expect.any(Number), pendingReview: expect.any(Number) },
      last24h: { received: expect.any(Number), aiAnswered: expect.any(Number) },
    });
    await scene();
    const after = await get();
    expect(after.pages.total - before.pages.total).toBe(3);
    expect(after.pages.facebook - before.pages.facebook).toBe(2);
    expect(after.pages.instagram - before.pages.instagram).toBe(1);
    expect(after.pages.shops - before.pages.shops).toBe(1);
    expect(after.pages.needsReconnect - before.pages.needsReconnect).toBe(1);
    expect(after.pages.pendingReview - before.pages.pendingReview).toBe(1);
    expect(after.last24h.received - before.last24h.received).toBe(3);
    expect(after.last24h.aiAnswered - before.last24h.aiAnswered).toBe(1);
    expect(after.pages.facebook + after.pages.instagram).toBe(after.pages.total);
    expect((await read.get('/admin/bo/social/summary?period=7d').expect(422)).body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('GET /admin/bo/social/meta', () => {
  it('tells the state of the link with Meta from the platform own tables, without any content', async () => {
    const read = await asPlatform(app, 'read');
    const get = async () => (await read.get('/admin/bo/social/meta').expect(200)).body.data;
    const before = await get();
    expect(before).toMatchObject({
      app: { mode: expect.stringMatching(/^(live|development)$/), webhookUrl: expect.stringContaining('/webhooks/meta'), verifyTokenSet: expect.any(Boolean) },
      reception: { received24h: expect.any(Number), errors24h: expect.any(Number), waiting: expect.any(Number) },
      sends24h: { sent: expect.any(Number), failed: expect.any(Number), skippedWindow: expect.any(Number) },
      tokens: { expiring7d: expect.any(Number), expired: expect.any(Number) },
      pages: { needsReconnect: expect.any(Number), pendingReview: expect.any(Number), webhookOff: expect.any(Number) },
    });
    expect(before.hourly).toHaveLength(24);
    expect(before.hourly.map((h: { hour: number }) => h.hour)).toEqual(Array.from({ length: 24 }, (_, i) => i));

    await scene();
    // a word without digits: the screen hides every long run of digits of an error text
    const t = `bo${tag().replace(/\d/g, 'x')}`;
    const event = (kind: 'message' | 'postback' | 'read', over: Record<string, unknown> = {}) =>
      db.inboundEvent.create({ data: { provider: 'meta', externalId: `${t}-${randomUUID()}`, payload: { item: { sender: { id: '8001234567890' }, [kind]: { text: CUSTOMER_TEXT } } }, ...over } as never });
    await event('message', { processedAt: at(-1500) });
    await event('postback', { processedAt: at(-500) });
    await event('read');
    await event('message', { error: `Unexpected reply ${t} for sender 213661234567` });
    await event('message', { error: `Unexpected reply ${t} for sender 213770000111` });

    const after = await get();
    expect(after.reception.received24h - before.reception.received24h).toBe(5);
    expect(after.reception.errors24h - before.reception.errors24h).toBe(2);
    expect(after.reception.waiting - before.reception.waiting).toBe(1);
    expect(after.reception.meanHandlingMs).toEqual(expect.any(Number));
    expect(Date.parse(after.reception.lastEventAt)).toBeGreaterThan(Date.now() - 5 * 60_000);
    expect(after.sends24h.sent - before.sends24h.sent).toBe(2);
    expect(after.sends24h.failed - before.sends24h.failed).toBe(1);
    expect(after.sends24h.skippedWindow - before.sends24h.skippedWindow).toBe(1);
    expect(after.tokens.expiring7d - before.tokens.expiring7d).toBe(1);
    expect(after.tokens.expired - before.tokens.expired).toBe(1);
    expect(after.pages.needsReconnect - before.pages.needsReconnect).toBe(1);
    expect(after.pages.pendingReview - before.pages.pendingReview).toBe(1);
    const total = (d: { hourly: { received: number }[] }) => d.hourly.reduce((n, h) => n + h.received, 0);
    expect(total(after) - total(before)).toBeGreaterThanOrEqual(0);

    // the last deliveries: their kind and state, never their content
    expect(after.deliveries.length).toBeLessThanOrEqual(25);
    expect(after.deliveries.slice(0, 5).map((d: { kind: string }) => d.kind).sort()).toEqual(['message', 'message', 'message', 'postback', 'read']);
    expect(Object.keys(after.deliveries[0]).sort()).toEqual(['failed', 'id', 'kind', 'processedAt', 'receivedAt']);
    // the two errors read the same once the numbers are hidden: one line, counted twice
    const mine = after.errors.find((e: { error: string }) => e.error.includes(t));
    expect(mine).toMatchObject({ count: 2 });
    expect(mine.error).not.toMatch(/\d{9,}/);
    const raw = JSON.stringify(after);
    expect(raw).not.toContain(CUSTOMER_TEXT);
    expect(raw).not.toContain('8001234567890');
    expect(raw).not.toContain('213661234567');
  });

  it('lists the permissions of the Meta application with their state', async () => {
    const scope = `bo_test_scope_${tag()}`;
    await db.metaPermission.create({ data: { scope, feature: 'Messages', status: 'in_review', submittedAt: at(3 * DAY + HOUR) } });
    try {
      const read = await asPlatform(app, 'read');
      const d = (await read.get('/admin/bo/social/meta').expect(200)).body.data;
      expect(d.permissions.find((p: { scope: string }) => p.scope === scope)).toMatchObject({ status: 'in_review', feature: 'Messages', daysInReview: 3, decidedAt: null });
    } finally {
      await db.metaPermission.delete({ where: { scope } });
    }
  });

  it('every platform role reads it; an unknown parameter is refused', async () => {
    for (const role of ['super_admin', 'support', 'moderator', 'finance', 'read']) await (await asPlatform(app, role)).get('/admin/bo/social/meta').expect(200);
    const sa = await asPlatform(app, 'super_admin');
    expect((await sa.get('/admin/bo/social/meta?hours=48').expect(422)).body.error.code).toBe('VALIDATION_ERROR');
  });
});
