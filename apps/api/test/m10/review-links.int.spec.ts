// PV-DJABER-02 D12 (22/12) — reviews of Djaber. The platform admin sets three links (Facebook page, Android app, iOS app) with
// `PUT /admin/settings/review_links` (existing endpoint: `admin.settings.write`, motive, version row, audit); a customer who
// rates a delivered order 4 or 5 is thanked and invited to review Djaber with each link that is set, in the conversation's
// language. A link left empty is left out; no link ⇒ the thank-you of before; 1 to 3 ⇒ unchanged.
// The platform-wide row touched here (`review_links`) is removed at the end.
import { rawPrisma as db } from '@djaber/db';
import { REVIEW_LINK_MAX } from '@djaber/shared';
import { asOperator, asOwner, type Actor } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { connectedPage, forbidNetwork, newSender, receive, work } from '../support/m3';
import { outMessages } from '../support/m4';
import { newOrder, seedFees } from '../support/m5';
import { auditRows, PLATFORM_ROLES, platformUser, type PlatformActorT } from '../support/m10-ops';

let app: TestApp;
let sa: PlatformActorT;
let net: ReturnType<typeof forbidNetwork>;
const REASON = 'Liens des avis validés par la direction';
const FB = 'https://www.facebook.com/djaber.ai/reviews';
const ANDROID = 'https://play.google.com/store/apps/details?id=ai.djaber.app';
const IOS = 'https://apps.apple.com/dz/app/djaber/id6471234567';
const NONE = { facebookUrl: '', androidUrl: '', iosUrl: '' };

beforeAll(async () => {
  app = await createTestApp();
  net = forbidNetwork();
  sa = await platformUser(app, 'super_admin');
});
afterAll(async () => {
  const row = await db.platformSetting.findUnique({ where: { key: 'review_links' } });
  if (row) {
    await db.platformSettingVersion.deleteMany({ where: { settingId: row.id } });
    await db.platformSetting.delete({ where: { key: 'review_links' } });
  }
  net.restore();
  await app.close();
});

const setLinks = async (value: Record<string, string>) => (await sa.put('/admin/settings/review_links', { value, reason: REASON }).expect(200)).body.data;
const templateOf = (m: { payload: unknown }) => (m.payload as { templateKey?: string } | null)?.templateKey;

describe('D12 `PUT /admin/settings/review_links`', () => {
  it('happy path: the three links saved as typed (spaces removed), versioned with the motive, audited, listed by GET /admin/settings', async () => {
    const before = await db.platformSetting.findUnique({ where: { key: 'review_links' } });
    const res = await sa.put('/admin/settings/review_links', { value: { facebookUrl: ` ${FB} `, androidUrl: ANDROID, iosUrl: IOS }, reason: REASON }).expect(200);
    const value = { facebookUrl: FB, androidUrl: ANDROID, iosUrl: IOS };
    expect(res.body.data).toMatchObject({ key: 'review_links', value, version: (before?.version ?? 0) + 1, updatedBy: { id: sa.userId } });
    expect((await db.platformSetting.findUniqueOrThrow({ where: { key: 'review_links' } })).value).toEqual(value);
    const versions = (await sa.get('/admin/settings/review_links/versions').expect(200)).body.data;
    expect(versions[0]).toMatchObject({ version: res.body.data.version, value, reason: REASON, changedBy: { id: sa.userId } });
    expect((await auditRows('setting.update', 'review_links'))[0]).toMatchObject({ actorId: sa.userId, actorType: 'admin', reason: REASON, after: value });
    const listed = ((await sa.get('/admin/settings').expect(200)).body.data.settings as { key: string; value: unknown; version: number }[]).find((s) => s.key === 'review_links');
    expect(listed).toMatchObject({ value, version: res.body.data.version });
  });

  it('an empty link is allowed: one, or the three (the invitation is then off); a link left out is stored empty', async () => {
    expect((await setLinks({ facebookUrl: FB, androidUrl: '', iosUrl: '' })).value).toEqual({ facebookUrl: FB, androidUrl: '', iosUrl: '' });
    expect((await setLinks({ androidUrl: ANDROID })).value).toEqual({ facebookUrl: '', androidUrl: ANDROID, iosUrl: '' });
    expect((await setLinks(NONE)).value).toEqual(NONE);
  });

  it('422: a link that is not an https address, a link too long, an unknown field, no motive — each named, nothing saved', async () => {
    await setLinks({ facebookUrl: FB, androidUrl: '', iosUrl: '' });
    const stored = await db.platformSetting.findUniqueOrThrow({ where: { key: 'review_links' } });
    const put = (value: unknown, reason: string | undefined = REASON) => sa.put('/admin/settings/review_links', { value, ...(reason ? { reason } : {}) });
    expect((await put({ facebookUrl: 'http://facebook.com/djaber', androidUrl: 'play.google.com/store', iosUrl: IOS }).expect(422)).body.error).toMatchObject({ code: 'VALIDATION_ERROR', fields: { 'value.facebookUrl': 'validation.url', 'value.androidUrl': 'validation.url' } });
    expect((await put({ ...NONE, iosUrl: 'javascript:alert(1)' }).expect(422)).body.error.fields).toEqual({ 'value.iosUrl': 'validation.url' });
    expect((await put({ ...NONE, androidUrl: `https://djaber.ai/${'a'.repeat(REVIEW_LINK_MAX)}` }).expect(422)).body.error.fields).toEqual({ 'value.androidUrl': 'validation.length' });
    expect((await put({ ...NONE, tiktokUrl: 'https://tiktok.com/@djaber' }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    expect((await put({ facebookUrl: FB, androidUrl: ANDROID, iosUrl: IOS }, '').expect(422)).body.error.code).toBe('ADMIN_REASON_REQUIRED');
    expect(await db.platformSetting.findUniqueOrThrow({ where: { key: 'review_links' } })).toMatchObject({ version: stored.version, value: { facebookUrl: FB, androidUrl: '', iosUrl: '' } });
  });

  it('403: only the super admin writes (the other platform roles read it), a shop member neither reads nor writes; 409 on an older reading', async () => {
    const current = await setLinks({ facebookUrl: FB, androidUrl: '', iosUrl: '' });
    for (const role of PLATFORM_ROLES.filter((r) => r !== 'super_admin')) {
      const a = await platformUser(app, role);
      expect((await a.put('/admin/settings/review_links', { value: NONE, reason: REASON }).expect(403)).body.error.code).toBe('FORBIDDEN');
      expect(((await a.get('/admin/settings').expect(200)).body.data.settings as { key: string }[]).some((s) => s.key === 'review_links')).toBe(true);
    }
    const owner = await asOwner(app);
    expect((await owner.put('/admin/settings/review_links', { value: NONE, reason: REASON }).expect(403)).body.error.code).toBe('FORBIDDEN');
    await owner.get('/admin/settings').expect(403);
    await (await asOperator(app, owner.workspaceId)).put('/admin/settings/review_links', { value: NONE, reason: REASON }).expect(403);
    // the save of a tab that read an older version is refused, nothing written (PFS-018)
    expect((await sa.put('/admin/settings/review_links', { value: NONE, reason: REASON, version: current.version - 1 }).expect(409)).body.error.code).toBe('CONFLICT');
    expect((await db.platformSetting.findUniqueOrThrow({ where: { key: 'review_links' } })).value).toEqual({ facebookUrl: FB, androidUrl: '', iosUrl: '' });
  });
});

describe('D12 the thank-you after a rating', () => {
  /** A shop with a connected page, a customer conversation in `language`, a delivered order of that conversation whose review question was asked. */
  const deliveredOrder = async (first = 'Bonjour, je veux commander') => {
    const owner: Actor = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    const page = await connectedPage(owner, app);
    const sender = newSender();
    const { conversation } = await receive(app, page, sender, { text: first });
    const { order } = await newOrder(owner, { conversationId: conversation.id });
    await owner.post(`/orders/${order.id}/deliver`, {}).expect(200);
    await work(app, [owner.workspaceId]);
    const asked = (await outMessages(conversation.id)).filter((m) => templateOf(m) === 'reviewAsk');
    expect(asked).toHaveLength(1);
    const rate = async (n: number) => {
      await receive(app, page, sender, { text: `${n} ⭐`, quick_reply: { payload: `REVIEW:${order.id}:${n}` } });
      expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).reviewRating).toBe(n);
      const thanks = (await outMessages(conversation.id)).filter((m) => /^reviewThanks/.test(templateOf(m) ?? ''));
      expect(thanks).toHaveLength(1);
      return thanks[0]!;
    };
    return { owner, rate };
  };

  it('rating 5, no link set: the thank-you is exactly the text of before', async () => {
    await setLinks(NONE);
    const m = await (await deliveredOrder()).rate(5);
    expect(templateOf(m)).toBe('reviewThanks');
    expect(m.text).toBe('Merci pour votre avis !');
  });

  it('rating 5, never configured (no stored setting): the thank-you is exactly the text of before', async () => {
    const row = await db.platformSetting.findUnique({ where: { key: 'review_links' } });
    if (row) {
      await db.platformSettingVersion.deleteMany({ where: { settingId: row.id } });
      await db.platformSetting.delete({ where: { key: 'review_links' } });
    }
    expect((await (await deliveredOrder()).rate(5)).text).toBe('Merci pour votre avis !');
  });

  it('rating 5, one link set: one sentence of invitation and that link only', async () => {
    await setLinks({ facebookUrl: '', androidUrl: ANDROID, iosUrl: '' });
    const m = await (await deliveredOrder()).rate(5);
    expect(m.text).toBe(`Merci pour votre avis !\n\nVous pouvez aussi donner votre avis sur Djaber :\nApplication Android : ${ANDROID}`);
    expect(m.text).not.toContain('Facebook');
    expect(m.text).not.toContain('iPhone');
  });

  it('rating 5 (and 4), the three links set: the invitation then the Facebook page, the Android app and the iOS app, each with its link', async () => {
    await setLinks({ facebookUrl: FB, androidUrl: ANDROID, iosUrl: IOS });
    const expected = `Merci pour votre avis !\n\nVous pouvez aussi donner votre avis sur Djaber :\nPage Facebook : ${FB}\nApplication Android : ${ANDROID}\nApplication iPhone : ${IOS}`;
    const five = await (await deliveredOrder()).rate(5);
    expect(five.text).toBe(expected);
    expect(five).toMatchObject({ author: 'system', direction: 'out', deliveryStatus: expect.stringMatching(/^(pending|sent)$/) });
    expect((await (await deliveredOrder()).rate(4)).text).toBe(expected);
  });

  it('rating 3 (and 1), the three links set: the low-rating text unchanged, no invitation, no link', async () => {
    await setLinks({ facebookUrl: FB, androidUrl: ANDROID, iosUrl: IOS });
    for (const n of [3, 1]) {
      const m = await (await deliveredOrder()).rate(n);
      expect(templateOf(m)).toBe('reviewThanksLow');
      expect(m.text).toBe('Merci pour votre avis. Nous sommes désolés que tout ne se soit pas bien passé : l’équipe de la boutique en tiendra compte.');
      expect(m.text).not.toContain('https://');
    }
  });

  it('a customer who writes Arabic gets the invitation in Arabic, each link alone on its line', async () => {
    await setLinks({ facebookUrl: FB, androidUrl: ANDROID, iosUrl: IOS });
    const m = await (await deliveredOrder('السلام عليكم، أريد أن أطلب هذا المنتج من فضلكم')).rate(5);
    expect(m.text).toBe(`شكرًا على رأيك!\n\nيمكنك أيضًا تقييم Djaber:\nصفحة فيسبوك:\n${FB}\nتطبيق أندرويد:\n${ANDROID}\nتطبيق آيفون:\n${IOS}`);
  });
});
