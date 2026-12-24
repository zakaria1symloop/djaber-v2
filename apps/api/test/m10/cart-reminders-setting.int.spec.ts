// PV-DJABER-01 D4 (owner decision 24/12/2026: « configurable for the client and paid », « the admin decides in the back office »).
// The platform admin sets how the shops pay for the reminders sent to a silent customer with the existing endpoint
// `PUT /admin/settings/cart_reminders` (`admin.settings.write`, motive, version row, audit): the credits taken for each
// reminder sent (0 to 50) and whether they are reserved to the plans that carry the feature `cart_reminders`. A shop reads
// what applies to it in `GET /workspace` (`cartReminders`). What the reminder job does with it is covered by the workflow
// cases AIS-060 … AIS-065 (test/workflow/ai-scripted.wf.spec.ts).
// The platform-wide row touched here (`cart_reminders`) is removed at the end.
import { rawPrisma as db } from '@djaber/db';
import { CART_REMINDER_CREDITS_MAX, PLAN_FEATURES } from '@djaber/shared';
import { asOperator, asOwner } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { auditRows, PLATFORM_ROLES, platformUser, type PlatformActorT } from '../support/m10-ops';

let app: TestApp;
let sa: PlatformActorT;
const REASON = 'Prix des relances validé par la direction';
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
  await app.close();
});

const setPolicy = async (value: { creditsPerReminder: number; planOnly: boolean }) => (await sa.put(`/admin/settings/${KEY}`, { value, reason: REASON }).expect(200)).body.data;

describe('D4 `PUT /admin/settings/cart_reminders`', () => {
  it('nothing saved: a shop reads 1 credit per reminder, every plan, and its reminders are off', async () => {
    const owner = await asOwner(app);
    const ws = (await owner.get('/workspace').expect(200)).body.data;
    expect(ws.cartReminders).toEqual({ creditsPerReminder: 1, planOnly: false, included: true });
    expect(ws.options.cartReminders).toBe('off');
  });

  it('happy path: saved, versioned with the motive, audited, listed by GET /admin/settings, and read by the shops at once', async () => {
    const owner = await asOwner(app);
    const before = await db.platformSetting.findUnique({ where: { key: KEY } });
    const value = { creditsPerReminder: 3, planOnly: false };
    const res = await sa.put(`/admin/settings/${KEY}`, { value, reason: REASON }).expect(200);
    expect(res.body.data).toMatchObject({ key: KEY, value, version: (before?.version ?? 0) + 1, updatedBy: { id: sa.userId } });
    const versions = (await sa.get(`/admin/settings/${KEY}/versions`).expect(200)).body.data;
    expect(versions[0]).toMatchObject({ version: res.body.data.version, value, reason: REASON, changedBy: { id: sa.userId } });
    expect((await auditRows('setting.update', KEY))[0]).toMatchObject({ actorId: sa.userId, actorType: 'admin', reason: REASON, after: value });
    const listed = ((await sa.get('/admin/settings').expect(200)).body.data.settings as { key: string; value: unknown; version: number }[]).find((s) => s.key === KEY);
    expect(listed).toMatchObject({ value, version: res.body.data.version });
    expect((await owner.get('/workspace').expect(200)).body.data.cartReminders).toEqual({ creditsPerReminder: 3, planOnly: false, included: true });
    // free reminders are a valid choice
    expect((await setPolicy({ creditsPerReminder: 0, planOnly: false })).value).toEqual({ creditsPerReminder: 0, planOnly: false });
    expect((await owner.get('/workspace').expect(200)).body.data.cartReminders).toEqual({ creditsPerReminder: 0, planOnly: false, included: true });
  });

  it('reserved to some plans: a shop whose plan lacks the feature is told so and cannot turn reminders on (403), turning them off stays possible', async () => {
    expect(PLAN_FEATURES).toContain('cart_reminders');
    const owner = await asOwner(app);
    const sub = await db.subscription.findFirstOrThrow({ where: { workspaceId: owner.workspaceId }, orderBy: { createdAt: 'desc' }, include: { plan: true } });
    expect(sub.plan.features).not.toContain('cart_reminders');
    // turned on while every plan could
    await setPolicy({ creditsPerReminder: 1, planOnly: false });
    expect((await owner.patch('/workspace', { options: { cartReminders: 'two' } }).expect(200)).body.data.options.cartReminders).toBe('two');
    await setPolicy({ creditsPerReminder: 1, planOnly: true });
    expect((await owner.get('/workspace').expect(200)).body.data.cartReminders).toEqual({ creditsPerReminder: 1, planOnly: true, included: false });
    // more reminders: refused; the same number with another option: accepted; fewer or none: accepted
    const refused = await owner.patch('/workspace', { options: { cartReminders: 'three' } }).expect(403);
    expect(refused.body.error).toMatchObject({ code: 'PLAN_FEATURE_REQUIRED', params: { feature: 'cart_reminders' } });
    expect((await owner.patch('/workspace', { options: { delayNotice: 'on' } }).expect(200)).body.data.options).toMatchObject({ cartReminders: 'two', delayNotice: 'on' });
    expect((await owner.patch('/workspace', { options: { cartReminders: 'off' } }).expect(200)).body.data.options.cartReminders).toBe('off');
    await owner.patch('/workspace', { options: { cartReminders: 'one' } }).expect(403);
    expect((await owner.get('/workspace').expect(200)).body.data.options.cartReminders).toBe('off');
  });

  it('422: credits that are negative, decimal, above the limit or missing, an unknown field, no motive — nothing saved', async () => {
    const current = await setPolicy({ creditsPerReminder: 2, planOnly: false });
    const put = (value: unknown, reason: string | undefined = REASON) => sa.put(`/admin/settings/${KEY}`, { value, ...(reason ? { reason } : {}) });
    expect((await put({ creditsPerReminder: -1, planOnly: false }).expect(422)).body.error).toMatchObject({ code: 'VALIDATION_ERROR', fields: { 'value.creditsPerReminder': 'validation.range' } });
    expect((await put({ creditsPerReminder: CART_REMINDER_CREDITS_MAX + 1, planOnly: false }).expect(422)).body.error.fields).toEqual({ 'value.creditsPerReminder': 'validation.range' });
    expect((await put({ creditsPerReminder: 1.5, planOnly: false }).expect(422)).body.error.fields).toEqual({ 'value.creditsPerReminder': 'validation.invalid' });
    expect((await put({ planOnly: true }).expect(422)).body.error.fields).toEqual({ 'value.creditsPerReminder': 'validation.required' });
    expect((await put({ creditsPerReminder: 1 }).expect(422)).body.error.fields).toEqual({ 'value.planOnly': 'validation.required' });
    expect((await put({ creditsPerReminder: 1, planOnly: false, hours: 30 }).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
    expect((await put({ creditsPerReminder: 1, planOnly: false }, '').expect(422)).body.error.code).toBe('ADMIN_REASON_REQUIRED');
    expect(await db.platformSetting.findUniqueOrThrow({ where: { key: KEY } })).toMatchObject({ version: current.version, value: { creditsPerReminder: 2, planOnly: false } });
  });

  it('403: only the super admin writes (the other platform roles read it), a shop member neither reads nor writes; 409 on an older reading', async () => {
    const current = await setPolicy({ creditsPerReminder: 1, planOnly: false });
    for (const role of PLATFORM_ROLES.filter((r) => r !== 'super_admin')) {
      const actor = await platformUser(app, role);
      await actor.put(`/admin/settings/${KEY}`, { value: { creditsPerReminder: 9, planOnly: false }, reason: REASON }).expect(403);
      const listed = ((await actor.get('/admin/settings').expect(200)).body.data.settings as { key: string }[]).some((s) => s.key === KEY);
      expect(listed).toBe(true);
    }
    const owner = await asOwner(app);
    const operator = await asOperator(app, owner.workspaceId);
    for (const member of [owner, operator]) {
      await member.put(`/admin/settings/${KEY}`, { value: { creditsPerReminder: 9, planOnly: false }, reason: REASON }).expect(403);
      await member.get('/admin/settings').expect(403);
    }
    const stale = await sa.put(`/admin/settings/${KEY}`, { value: { creditsPerReminder: 4, planOnly: false }, reason: REASON, version: current.version - 1 }).expect(409);
    expect(stale.body.error.code).toBe('CONFLICT');
    expect((await db.platformSetting.findUniqueOrThrow({ where: { key: KEY } })).value).toEqual({ creditsPerReminder: 1, planOnly: false });
  });
});
