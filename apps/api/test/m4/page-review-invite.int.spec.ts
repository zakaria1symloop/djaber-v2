// PV-DJABER-04 point 3 (meeting 24/12, built 29/12) — the page's invitation to review it.
// - `PUT /channels/:id/review-invite { enabled, text }` (`channels.manage`, audited `channel.review_invite_set`): ≤ 500 characters; the
//   switch cannot be on without a text (422 on `text`); an empty text clears it; another workspace's page is a 404.
// - A customer who rates a delivered order 4 or 5 gets the thank-you, then the page's text with one link button (Meta button template):
//   « Noter la page » → the Facebook page's reviews tab, « Voir le profil » → the Instagram profile. 1 to 3, switched off ⇒ the thank-you
//   alone. Djaber's own review links (`review_links`, D12) are no longer sent: test/m10/review-links.int.spec.ts.
import { rawPrisma as db } from '@djaber/db';
import { REVIEW_INVITE_TEXT_MAX } from '@djaber/shared';
import { asAdmin, asOperator, asOwner, type Actor } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { connectedPage, fakeMeta, forbidNetwork, instagramChild, newSender, receive, work } from '../support/m3';
import { outMessages } from '../support/m4';
import { newOrder, seedFees } from '../support/m5';
import { auditRows } from '../support/m10-ops';

let app: TestApp;
let net: ReturnType<typeof forbidNetwork>;
const TEXT = 'Merci ! Votre avis compte beaucoup pour nous, laissez-nous une note sur notre page 🙏';

beforeAll(async () => {
  app = await createTestApp();
  net = forbidNetwork();
});
afterAll(async () => {
  net.restore();
  await app.close();
});

const templateOf = (m: { payload: unknown }) => (m.payload as { templateKey?: string } | null)?.templateKey;

describe('PUT /channels/:id/review-invite', () => {
  it('saves the switch and the text on the page, read back on the page view with the link of its button; audited', async () => {
    const owner = await asOwner(app);
    const page = await connectedPage(owner, app);
    const before = (await owner.get(`/channels/${page.id}`).expect(200)).body.data;
    // off by default, no text
    expect(before.reviewInvite).toEqual({ enabled: false, text: null, url: `https://www.facebook.com/profile.php?id=${page.externalId}&sk=reviews` });
    const res = await owner.put(`/channels/${page.id}/review-invite`, { enabled: true, text: `  ${TEXT}  ` }).expect(200);
    expect(res.body.data.reviewInvite).toEqual({ enabled: true, text: TEXT, url: `https://www.facebook.com/profile.php?id=${page.externalId}&sk=reviews` });
    expect(await db.channel.findUniqueOrThrow({ where: { id: page.id }, select: { reviewInviteEnabled: true, reviewInviteText: true } })).toEqual({ reviewInviteEnabled: true, reviewInviteText: TEXT });
    expect((await auditRows('channel.review_invite_set', page.id))[0]).toMatchObject({ actorId: owner.userId });
    // switched off, the text is kept; an empty text clears it
    expect((await owner.put(`/channels/${page.id}/review-invite`, { enabled: false, text: TEXT }).expect(200)).body.data.reviewInvite).toMatchObject({ enabled: false, text: TEXT });
    expect((await owner.put(`/channels/${page.id}/review-invite`, { enabled: false, text: '   ' }).expect(200)).body.data.reviewInvite).toMatchObject({ enabled: false, text: null });
  });

  it('the Instagram account of the page: the button opens its profile, read from its « @username » name', async () => {
    const owner = await asOwner(app);
    const page = await connectedPage(owner, app);
    const ig = (await instagramChild(page.id))!;
    expect(ig.name).toMatch(/^@[a-z0-9._]+$/);
    const view = (await owner.put(`/channels/${ig.id}/review-invite`, { enabled: true, text: TEXT }).expect(200)).body.data;
    expect(view.reviewInvite).toEqual({ enabled: true, text: TEXT, url: `https://www.instagram.com/${ig.name.slice(1)}/` });
  });

  it('422: on without a text, more than 500 characters, a missing or wrong field; nothing is saved', async () => {
    const owner = await asOwner(app);
    const page = await connectedPage(owner, app);
    const fields = async (body: object) => (await owner.put(`/channels/${page.id}/review-invite`, body).expect(422)).body.error;
    expect((await fields({ enabled: true, text: '' })).fields).toMatchObject({ text: expect.any(String) });
    expect((await fields({ enabled: true, text: '   ' })).fields).toMatchObject({ text: expect.any(String) });
    expect((await fields({ enabled: false, text: 'x'.repeat(REVIEW_INVITE_TEXT_MAX + 1) })).fields).toMatchObject({ text: expect.any(String) });
    await fields({ text: TEXT });
    await fields({ enabled: 'yes', text: TEXT });
    await fields({ enabled: true, text: TEXT, other: 1 });
    // 500 exactly is accepted
    await owner.put(`/channels/${page.id}/review-invite`, { enabled: true, text: 'x'.repeat(REVIEW_INVITE_TEXT_MAX) }).expect(200);
    expect((await db.channel.findUniqueOrThrow({ where: { id: page.id } })).reviewInviteText).toHaveLength(REVIEW_INVITE_TEXT_MAX);
  });

  it('403 for an operator (an admin may); 404 for the page of another workspace', async () => {
    const owner = await asOwner(app);
    const page = await connectedPage(owner, app);
    const operator = await asOperator(app, owner.workspaceId);
    expect((await operator.put(`/channels/${page.id}/review-invite`, { enabled: true, text: TEXT }).expect(403)).body.error.code).toBe('FORBIDDEN');
    await (await asAdmin(app, owner.workspaceId)).put(`/channels/${page.id}/review-invite`, { enabled: true, text: TEXT }).expect(200);
    const other = await asOwner(app);
    expect((await other.put(`/channels/${page.id}/review-invite`, { enabled: true, text: 'Pas chez moi' }).expect(404)).body.error.code).toBe('NOT_FOUND');
    expect((await db.channel.findUniqueOrThrow({ where: { id: page.id } })).reviewInviteText).toBe(TEXT);
  });
});

describe('after a rating: the thank-you, then the page invitation', () => {
  /** A shop with a connected page (or its Instagram account), a delivered order of a customer conversation whose review question was asked. */
  const deliveredOrder = async (o: { instagram?: boolean; first?: string } = {}) => {
    const owner: Actor = await asOwner(app);
    await seedFees(app, owner.workspaceId);
    const fb = await connectedPage(owner, app);
    const page = o.instagram ? (await instagramChild(fb.id))! : fb;
    const sender = newSender();
    const { conversation } = await receive(app, page, sender, { text: o.first ?? 'Bonjour, je veux commander' });
    const { order } = await newOrder(owner, { conversationId: conversation.id });
    await owner.post(`/orders/${order.id}/deliver`, {}).expect(200);
    await work(app, [owner.workspaceId]);
    expect((await outMessages(conversation.id)).filter((m) => templateOf(m) === 'reviewAsk')).toHaveLength(1);
    const rate = async (n: number) => {
      const sent = fakeMeta(app).callsOf('send').length;
      await receive(app, page, sender, { text: `${n} ⭐`, quick_reply: { payload: `REVIEW:${order.id}:${n}` } });
      await work(app, [owner.workspaceId]);
      expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).reviewRating).toBe(n);
      const after = (await outMessages(conversation.id)).filter((m) => /^reviewThanks|^pageReviewInvite$/.test(templateOf(m) ?? ''));
      const toMeta = fakeMeta(app).callsOf('send').slice(sent).filter((c) => c.args.recipientId === sender).map((c) => c.args.message as { kind: string; text?: string; buttons?: unknown });
      return { messages: after, toMeta };
    };
    return { owner, page, rate };
  };

  it('5 ⭐ on a Facebook page with the invitation on: the thank-you, then the text with « Noter la page » → the reviews tab, in that order', async () => {
    const { owner, page, rate } = await deliveredOrder();
    await owner.put(`/channels/${page.id}/review-invite`, { enabled: true, text: TEXT }).expect(200);
    const { messages, toMeta } = await rate(5);
    expect(messages.map((m) => [templateOf(m), m.text])).toEqual([
      ['reviewThanks', 'Merci pour votre avis !'],
      ['pageReviewInvite', TEXT],
    ]);
    const url = `https://www.facebook.com/profile.php?id=${page.externalId}&sk=reviews`;
    expect(messages[1]).toMatchObject({ author: 'system', direction: 'out', deliveryStatus: 'sent', payload: expect.objectContaining({ linkButtons: [{ title: 'Noter la page', url }], waitFor: [messages[0]!.id] }) });
    // Djaber's own links are not added to the thank-you any more
    expect(messages[0]!.text).not.toContain('Djaber');
    expect(toMeta).toEqual([
      { kind: 'text', text: 'Merci pour votre avis !' },
      { kind: 'button', text: TEXT, buttons: [{ title: 'Noter la page', url }] },
    ]);
  });

  it('4 ⭐ on the Instagram account: « Voir le profil » → the profile', async () => {
    const { owner, page, rate } = await deliveredOrder({ instagram: true });
    await owner.put(`/channels/${page.id}/review-invite`, { enabled: true, text: TEXT }).expect(200);
    const { toMeta } = await rate(4);
    expect(toMeta[1]).toEqual({ kind: 'button', text: TEXT, buttons: [{ title: 'Voir le profil', url: `https://www.instagram.com/${page.name.slice(1)}/` }] });
  });

  it('a customer who writes Arabic: the button speaks Arabic, the merchant’s text is sent as written', async () => {
    const { owner, page, rate } = await deliveredOrder({ first: 'السلام عليكم، أريد أن أطلب هذا المنتج من فضلكم' });
    await owner.put(`/channels/${page.id}/review-invite`, { enabled: true, text: TEXT }).expect(200);
    const { messages } = await rate(5);
    expect(messages.map((m) => m.text)).toEqual(['شكرًا على رأيك!', TEXT]);
    expect((messages[1]!.payload as { linkButtons: { title: string }[] }).linkButtons[0]!.title).toBe('قيّم الصفحة');
  });

  it('3 ⭐ (and 1): the low-rating thank-you alone, no invitation', async () => {
    for (const n of [3, 1]) {
      const { owner, page, rate } = await deliveredOrder();
      await owner.put(`/channels/${page.id}/review-invite`, { enabled: true, text: TEXT }).expect(200);
      const { messages, toMeta } = await rate(n);
      expect(messages.map(templateOf)).toEqual(['reviewThanksLow']);
      expect(toMeta.map((m) => m.kind)).toEqual(['text']);
    }
  });

  it('switched off (the default, or off with a text kept): the thank-you alone', async () => {
    const never = await deliveredOrder();
    expect((await never.rate(5)).messages.map(templateOf)).toEqual(['reviewThanks']);
    const off = await deliveredOrder();
    await off.owner.put(`/channels/${off.page.id}/review-invite`, { enabled: false, text: TEXT }).expect(200);
    const { messages, toMeta } = await off.rate(5);
    expect(messages.map(templateOf)).toEqual(['reviewThanks']);
    expect(toMeta.map((m) => m.kind)).toEqual(['text']);
  });
});
