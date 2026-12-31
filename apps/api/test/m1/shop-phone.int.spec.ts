// PV Djaber 28/12/2026 point 3 — the shop's phone number is required for every workspace (it goes in the SMS sent to the
// customer, point 2): given when the shop is created (the web form requires it), changeable, never removed.
import { asOperator, asOwner } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { db } from '../support/m4';

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});

describe('PV Djaber 28/12 point 3: the shop phone', () => {
  it('PATCH /workspace: set and changed (normalised), never removed — null ⇒ 422 validation.required; an invalid number ⇒ 422 validation.phone', async () => {
    const owner = await asOwner(app);
    const set = await owner.patch('/workspace', { phone: '0555 12 34 56' }).expect(200);
    expect(set.body.data.phone).toBe('0555123456');
    const removed = await owner.patch('/workspace', { phone: null }).expect(422);
    expect(removed.body.error.fields).toMatchObject({ phone: 'validation.required' });
    const bad = await owner.patch('/workspace', { phone: '12' }).expect(422);
    expect(bad.body.error.fields).toMatchObject({ phone: 'validation.phone' });
    expect((await db.workspace.findUniqueOrThrow({ where: { id: owner.workspaceId } })).phone).toBe('0555123456');
    // the other fields still save without touching the phone
    await owner.patch('/workspace', { address: 'Cité test' }).expect(200);
    expect((await owner.get('/workspace').expect(200)).body.data.phone).toBe('0555123456');
  });

  it('403: an operator (no workspace.settings) cannot set it', async () => {
    const owner = await asOwner(app);
    const op = await asOperator(app, owner.workspaceId);
    await op.patch('/workspace', { phone: '0661 00 00 00' }).expect(403);
  });
});
