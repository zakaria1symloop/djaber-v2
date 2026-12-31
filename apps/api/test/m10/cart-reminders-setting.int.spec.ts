// PV-DJABER-04 point 7 (meeting 24/12/2026, choices of Houssem 31/12; replaces the paid reminders of PV-DJABER-01 D4 — « no
// payment part »). The platform admin rules the reminders sent to a silent customer, for every shop, with the existing endpoint
// `PUT /admin/settings/cart_reminders` (`admin.settings.write`, motive, version row, audit): on / off, and who writes them —
// the platform (each shop's own text, else the platform text) or each shop's AI. A shop reads the rule in `GET /workspace`
// (`cartReminders`) and is told of each change (job `cart-reminders-fanout`: bell + e-mail to the owner and the admins); it
// writes its own text with `PUT /workspace/cart-reminder-text`. What the reminder job does with them is covered by the workflow
// cases AIS-060 … AIS-068 (test/workflow/ai-scripted.wf.spec.ts).
// The platform-wide row touched here (`cart_reminders`) is removed at the end.
import { rawPrisma as db } from '@djaber/db';
import { CART_REMINDER_TEXT_MAX } from '@djaber/shared';
import { PlatformSettingsService } from '../../src/modules/admin-ops/settings/platform-settings.service';
import { asOperator, asOwner } from '../support/actors';
import { work } from '../support/m3';
import { createTestApp, type TestApp } from '../support/app';
import { auditRows, PLATFORM_ROLES, platformUser, type PlatformActorT } from '../support/m10-ops';

let app: TestApp;
let sa: PlatformActorT;
const REASON = 'Relances validées par la direction';
const KEY = 'cart_reminders';

beforeAll(async () => {
  app = await createTestApp();
  sa = await platformUser(app, 'super_admin');
});
afterAll(async () => {
  const row = await db.platformSetting.findUnique({ where: { key: KEY } });
  if (row) {
    await db.platformSettingVersion.deleteMany({ where: { settingId: row.id } });
    await db.platformSetting.delete({ where: { key: KEY } });
  }
  await db.outbox.deleteMany({ where: { OR: [{ key: { startsWith: 'cart-reminders-fanout:' } }, { key: { startsWith: 'cart_reminders:' } }] } });
  await app.close();
});

type Policy = { enabled: boolean; sender: 'platform' | 'ai' };
const setPolicy = async (value: Policy) => (await sa.put(`/admin/settings/${KEY}`, { value, reason: REASON }).expect(200)).body.data;
const fanoutQueued = (version: number) => db.outbox.count({ where: { key: `cart-reminders-fanout:${version}` } });

describe('PV-04 point 7 `PUT /admin/settings/cart_reminders`', () => {
  it('nothing saved: a shop reads « on, written by the platform », no own text, and its reminders are off', async () => {
    const owner = await asOwner(app);
    const ws = (await owner.get('/workspace').expect(200)).body.data;
    expect(ws.cartReminders).toEqual({ enabled: true, sender: 'platform' });
    expect(ws.cartReminderText).toEqual({ fr: '', ar: '', en: '' });
    expect(ws.options.cartReminders).toBe('off');
  });

  it('happy path: saved, versioned with the motive, audited, listed, read by the shops at once — and the shops are told', async () => {
    const owner = await asOwner(app);
    const before = await db.platformSetting.findUnique({ where: { key: KEY } });
    const value = { enabled: true, sender: 'ai' };
    const res = await sa.put(`/admin/settings/${KEY}`, { value, reason: REASON }).expect(200);
    expect(res.body.data).toMatchObject({ key: KEY, value, version: (before?.version ?? 0) + 1, updatedBy: { id: sa.userId } });
    const versions = (await sa.get(`/admin/settings/${KEY}/versions`).expect(200)).body.data;
    expect(versions[0]).toMatchObject({ version: res.body.data.version, value, reason: REASON, changedBy: { id: sa.userId } });
    expect((await auditRows('setting.update', KEY))[0]).toMatchObject({ actorId: sa.userId, actorType: 'admin', reason: REASON, after: value });
    const listed = ((await sa.get('/admin/settings').expect(200)).body.data.settings as { key: string; value: unknown; version: number }[]).find((s) => s.key === KEY);
    expect(listed).toMatchObject({ value, version: res.body.data.version });
    expect((await owner.get('/workspace').expect(200)).body.data.cartReminders).toEqual(value);
    // the change is queued for the shops with the save (one job per saved version)
    expect(await fanoutQueued(res.body.data.version)).toBe(1);
    // off: the shops read it at once; the shop's own choice stays as it was
    await owner.patch('/workspace', { options: { cartReminders: 'two' } }).expect(200);
    const off = await setPolicy({ enabled: false, sender: 'ai' });
    expect(await fanoutQueued(off.version)).toBe(1);
    expect((await owner.get('/workspace').expect(200)).body.data).toMatchObject({ cartReminders: { enabled: false, sender: 'ai' }, options: { cartReminders: 'two' } });
    // the writer changed while off: still « off » for the shops, nothing new to tell them
    const same = await setPolicy({ enabled: false, sender: 'platform' });
    expect(await fanoutQueued(same.version)).toBe(0);
  });

  it('the shops are told: owner and admins (who may change the option), not the operators; bell row opening the options; once per version', async () => {
    const owner = await asOwner(app);
    const operator = await asOperator(app, owner.workspaceId);
    const admin = await asOperator(app, owner.workspaceId);
    await db.membership.updateMany({ where: { workspaceId: owner.workspaceId, userId: admin.userId }, data: { role: 'admin' } });
    const saved = await setPolicy({ enabled: true, sender: 'platform' });
    const fanout = app.app.get(PlatformSettingsService);
    const first = await fanout.cartRemindersFanout(saved.version, 'on_platform');
    expect(first.notified).toBeGreaterThan(0);
    // safe to run twice (a retried job): no second notice
    await fanout.cartRemindersFanout(saved.version, 'on_platform');
    await work(app, [owner.workspaceId]);
    const rows = await db.notification.findMany({ where: { workspaceId: owner.workspaceId, type: 'platform_announcement', data: { path: ['kind'], equals: 'cart_reminders' } } });
    const to = rows.filter((r) => (r.data as { change?: string }).change === 'on_platform').map((r) => r.userId);
    expect(to).toContain(owner.userId);
    expect(to).toContain(admin.userId);
    expect(to).not.toContain(operator.userId);
    expect(to.filter((u) => u === owner.userId)).toHaveLength(1);
    // the bell reads it in words, and it opens « Options de la boutique »
    const list = (await owner.get('/notifications').expect(200)).body.data as { type: string; title: string; deepLink: { web: string } }[];
    const notice = list.find((n) => n.type === 'platform.announcement' || n.type === 'platform_announcement');
    expect(notice).toMatchObject({ deepLink: { web: '/settings/options' } });
    expect(notice!.title).not.toMatch(/[{}]|^notification\./);
    expect(notice!.title.length).toBeGreaterThan(0);
  });

  it('422: an unknown writer, a missing field, an unknown field, no motive — nothing saved', async () => {
    const current = await setPolicy({ enabled: true, sender: 'platform' });
    const put = (value: unknown, reason: string | undefined = REASON) => sa.put(`/admin/settings/${KEY}`, { value, ...(reason ? { reason } : {}) });
    expect((await put({ enabled: true, sender: 'robot' }).expect(422)).body.error).toMatchObject({ code: 'VALIDATION_ERROR', fields: { 'value.sender': 'validation.invalid' } });
    expect((await put({ sender: 'ai' }).expect(422)).body.error.fields).toEqual({ 'value.enabled': 'validation.required' });
    expect((await put({ enabled: 'yes', sender: 'ai' }).expect(422)).body.error.fields).toEqual({ 'value.enabled': 'validation.invalid' });
    // the paid shape of 24/12 is refused
    expect((await put({ creditsPerReminder: 1, planOnly: false }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    expect((await put({ enabled: true, sender: 'ai', hours: 30 }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    expect((await put({ enabled: false, sender: 'ai' }, '').expect(422)).body.error.code).toBe('ADMIN_REASON_REQUIRED');
    expect(await db.platformSetting.findUniqueOrThrow({ where: { key: KEY } })).toMatchObject({ version: current.version, value: { enabled: true, sender: 'platform' } });
  });

  it('403: only the super admin writes (the other platform roles read it), a shop member neither reads nor writes; 409 on an older reading', async () => {
    const current = await setPolicy({ enabled: true, sender: 'platform' });
    for (const role of PLATFORM_ROLES.filter((r) => r !== 'super_admin')) {
      const actor = await platformUser(app, role);
      await actor.put(`/admin/settings/${KEY}`, { value: { enabled: false, sender: 'platform' }, reason: REASON }).expect(403);
      const listed = ((await actor.get('/admin/settings').expect(200)).body.data.settings as { key: string }[]).some((s) => s.key === KEY);
      expect(listed).toBe(true);
    }
    const owner = await asOwner(app);
    const operator = await asOperator(app, owner.workspaceId);
    for (const member of [owner, operator]) {
      await member.put(`/admin/settings/${KEY}`, { value: { enabled: false, sender: 'platform' }, reason: REASON }).expect(403);
      await member.get('/admin/settings').expect(403);
    }
    const stale = await sa.put(`/admin/settings/${KEY}`, { value: { enabled: false, sender: 'ai' }, reason: REASON, version: current.version - 1 }).expect(409);
    expect(stale.body.error.code).toBe('CONFLICT');
    expect((await db.platformSetting.findUniqueOrThrow({ where: { key: KEY } })).value).toEqual({ enabled: true, sender: 'platform' });
  });
});

describe('PV-04 point 7 `PUT /workspace/cart-reminder-text` — the shop writes its reminder text', () => {
  it('happy path: saved per language (trimmed, « {SHOP} » read as « {shop} »), audited, read back by GET /workspace; the same text again changes nothing', async () => {
    const owner = await asOwner(app);
    const body = { fr: '  Bonjour, votre commande chez {SHOP} vous attend. Répondez « oui » pour la confirmer.  ', ar: 'مرحبا، طلبك عند { shop } في انتظار تأكيدك.', en: '' };
    const res = await owner.put('/workspace/cart-reminder-text', body).expect(200);
    expect(res.body.data.cartReminderText).toEqual({ fr: 'Bonjour, votre commande chez {shop} vous attend. Répondez « oui » pour la confirmer.', ar: 'مرحبا، طلبك عند {shop} في انتظار تأكيدك.', en: '' });
    expect((await owner.get('/workspace').expect(200)).body.data.cartReminderText).toEqual(res.body.data.cartReminderText);
    const audits = await db.auditLog.findMany({ where: { workspaceId: owner.workspaceId, action: 'workspace.cart_reminder_text' } });
    expect(audits).toHaveLength(1);
    await owner.put('/workspace/cart-reminder-text', res.body.data.cartReminderText).expect(200);
    expect(await db.auditLog.count({ where: { workspaceId: owner.workspaceId, action: 'workspace.cart_reminder_text' } })).toBe(1);
    // emptied: back to the platform text
    expect((await owner.put('/workspace/cart-reminder-text', { fr: '', ar: '', en: '' }).expect(200)).body.data.cartReminderText).toEqual({ fr: '', ar: '', en: '' });
  });

  it('422: another variable, a text over the limit, a missing language, an unknown field — nothing saved', async () => {
    const owner = await asOwner(app);
    await owner.put('/workspace/cart-reminder-text', { fr: 'Avant', ar: '', en: '' }).expect(200);
    expect((await owner.put('/workspace/cart-reminder-text', { fr: 'Bonjour {client}', ar: '', en: 'Hi {total}' }).expect(422)).body.error).toMatchObject({ code: 'VALIDATION_ERROR', fields: { fr: 'validation.invalid', en: 'validation.invalid' } });
    expect((await owner.put('/workspace/cart-reminder-text', { fr: 'x'.repeat(CART_REMINDER_TEXT_MAX + 1), ar: '', en: '' }).expect(422)).body.error.fields).toEqual({ fr: 'validation.length' });
    expect((await owner.put('/workspace/cart-reminder-text', { fr: 'Bonjour' }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    expect((await owner.put('/workspace/cart-reminder-text', { fr: '', ar: '', en: '', kab: 'x' }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    expect((await owner.get('/workspace').expect(200)).body.data.cartReminderText).toEqual({ fr: 'Avant', ar: '', en: '' });
  });

  it('403: an operator (no `workspace.settings`) cannot write it; each shop has its own text', async () => {
    const owner = await asOwner(app);
    const operator = await asOperator(app, owner.workspaceId);
    await operator.put('/workspace/cart-reminder-text', { fr: 'Non', ar: '', en: '' }).expect(403);
    await owner.put('/workspace/cart-reminder-text', { fr: 'Texte A', ar: '', en: '' }).expect(200);
    const other = await asOwner(app);
    expect((await other.get('/workspace').expect(200)).body.data.cartReminderText).toEqual({ fr: '', ar: '', en: '' });
  });
});
