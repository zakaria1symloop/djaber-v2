// M12 back office V3 — « IA » (docs/specs/15-back-office-v3.md §5.6, BO-09 to BO-09i): the routes `admin/bo/ai/…`.
//  - the general instructions of every agent: read, save (versioned, reason, 409 on an older version), restore, audit,
//    and their effect on the prompt context of a shop's agent (`TurnContextService.load` → `PromptBuilder`);
//  - the pricing versions as a list;
//  - the figures of Consommation, Coûts, Qualité des réponses and Apprentissage (before / after deltas on rows created here).
import { randomUUID } from 'node:crypto';
import { rawPrisma as db, TenantContext } from '@djaber/db';
import { PLATFORM_RULES_CLOSE, PLATFORM_RULES_OPEN, resetPlatformInstructionsCache } from '../../src/modules/backoffice/ai/platform-instructions';
import { PromptBuilder } from '../../src/modules/ai/prompt/prompt-builder';
import { TurnContextService } from '../../src/modules/ai/turn-context.service';
import { asOwner, asPlatform, type Actor } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { forbidNetwork } from '../support/m3';
import { agents } from '../support/m9';

let app: TestApp;
let net: ReturnType<typeof forbidNetwork>;
const KEY = 'ai_instructions';
const REASON = 'Mise à jour des consignes générales';
/** The platform row is shared by every suite: it is removed before and after this file (no block in the other suites' prompts). */
const wipe = async () => {
  await db.platformSetting.deleteMany({ where: { key: KEY } });
  resetPlatformInstructionsCache();
};
beforeAll(async () => {
  app = await createTestApp();
  net = forbidNetwork();
  await wipe();
});
afterAll(async () => {
  await wipe();
  net.restore();
  await app.close();
});

const data = async (a: Actor, url: string) => (await a.get(url).expect(200)).body.data;
const full = async (a: Actor, url: string) => (await a.get(url).expect(200)).body;
const route = () => db.aiRoute.findUniqueOrThrow({ where: { capability: 'text' }, include: { primaryModel: true } });
/** A shop with one agent and AI runs of today: 2 charged answers (one handed to a human, one on the backup model), 1 failed, 1 agent test. */
const shopWithRuns = async () => {
  const owner = await asOwner(app, 'pro');
  const [agent] = await agents(owner.workspaceId, 1);
  const r = await route();
  const base = { workspaceId: owner.workspaceId, agentId: agent!.id, modelId: r.primaryModelId, providerId: r.primaryModel.providerId };
  const conversationId = null;
  const ok = await db.aiRun.create({ data: { ...base, conversationId, kind: 'reply', status: 'ok', inputTokens: 1000, outputTokens: 200, creditsCharged: 1, latencyMs: 1000 } });
  await db.aiRun.create({ data: { ...base, kind: 'reply', status: 'handoff', inputTokens: 2000, outputTokens: 100, creditsCharged: 1, latencyMs: 3000, usedFallback: true } });
  await db.aiRun.create({ data: { ...base, kind: 'reply', status: 'error', error: 'provider_error' } });
  await db.aiRun.create({ data: { ...base, kind: 'test', status: 'ok', inputTokens: 500, outputTokens: 50 } });
  return { owner, agent: agent!, model: r.primaryModel, ok };
};

describe('admin/bo/ai/instructions — the general instructions of every agent', () => {
  it('reads empty, saves a version with its reason, lists who / when / why, audits; 422 without a reason or over 8 000 characters', async () => {
    const sa = await asPlatform(app, 'super_admin');
    const empty = await data(sa, '/admin/bo/ai/instructions');
    expect(empty).toMatchObject({ text: '', version: 0, updatedBy: null, updatedAt: null, maxChars: 8000, versions: [], versionsTotal: 0 });

    expect((await sa.put('/admin/bo/ai/instructions', { text: 'Reste poli.', version: 0 }).expect(422)).body.error.fields).toMatchObject({ reason: 'validation.required' });
    expect((await sa.put('/admin/bo/ai/instructions', { text: 'Reste poli.', reason: 'court', version: 0 }).expect(422)).body.error).toMatchObject({ code: 'ADMIN_REASON_REQUIRED', fields: { reason: 'validation.length' } });
    expect((await sa.put('/admin/bo/ai/instructions', { text: 'x'.repeat(8001), reason: REASON, version: 0 }).expect(422)).body.error.fields).toMatchObject({ text: 'validation.length' });
    expect((await sa.put('/admin/bo/ai/instructions', { text: 'Reste poli.', reason: REASON }).expect(422)).body.error.fields).toMatchObject({ version: 'validation.required' });
    expect(await db.platformSetting.findUnique({ where: { key: KEY } })).toBeNull();

    const v1 = (await sa.put('/admin/bo/ai/instructions', { text: '  Reste poli. \r\nNe promets aucun délai.  ', reason: REASON, version: 0 }).expect(200)).body.data;
    expect(v1).toMatchObject({ text: 'Reste poli.\nNe promets aucun délai.', version: 1, updatedBy: { id: sa.userId }, versionsTotal: 1 });
    expect(v1.versions).toEqual([expect.objectContaining({ version: 1, text: 'Reste poli.\nNe promets aucun délai.', chars: 35, reason: REASON, current: true, changedBy: expect.objectContaining({ id: sa.userId }) })]);
    expect(await db.platformSetting.findUnique({ where: { key: KEY } })).toMatchObject({ version: 1, value: { text: 'Reste poli.\nNe promets aucun délai.' }, updatedById: sa.userId });
    const log = await db.auditLog.findFirst({ where: { action: 'setting.update', entity: 'PlatformSetting', entityId: KEY }, orderBy: { at: 'desc' } });
    expect(log).toMatchObject({ actorId: sa.userId, actorType: 'admin', reason: REASON });

    // an empty text is a version too: no platform block any more
    const v2 = (await sa.put('/admin/bo/ai/instructions', { text: '', reason: 'Retrait des consignes le temps du test', version: 1 }).expect(200)).body.data;
    expect(v2).toMatchObject({ text: '', version: 2, versionsTotal: 2 });
    expect(v2.versions.map((v: { version: number; current: boolean }) => [v.version, v.current])).toEqual([[2, true], [1, false]]);
  });

  it('a save made on an older version ⇒ 409 CONFLICT with who saved meanwhile and the stored text; nothing is written', async () => {
    const sa = await asPlatform(app, 'super_admin');
    const other = await asPlatform(app, 'super_admin');
    const read = await data(sa, '/admin/bo/ai/instructions');
    const saved = (await other.put('/admin/bo/ai/instructions', { text: 'Texte du collègue.', reason: REASON, version: read.version }).expect(200)).body.data;
    const stale = (await sa.put('/admin/bo/ai/instructions', { text: 'Mon texte.', reason: REASON, version: read.version }).expect(409)).body.error;
    expect(stale).toMatchObject({ code: 'CONFLICT', details: { changedBy: { id: other.userId }, current: { text: 'Texte du collègue.', version: saved.version } } });
    expect((await data(sa, '/admin/bo/ai/instructions')).text).toBe('Texte du collègue.');
    // the fresh reading passes
    await sa.put('/admin/bo/ai/instructions', { text: 'Mon texte.', reason: REASON, version: saved.version }).expect(200);
  });

  it('restores an older version as a new one; unknown version ⇒ 404; reason required; an older reading ⇒ 409', async () => {
    const sa = await asPlatform(app, 'super_admin');
    const first = (await sa.put('/admin/bo/ai/instructions', { text: 'Version à retrouver.', reason: REASON, version: (await data(sa, '/admin/bo/ai/instructions')).version }).expect(200)).body.data;
    const second = (await sa.put('/admin/bo/ai/instructions', { text: 'Version suivante.', reason: REASON, version: first.version }).expect(200)).body.data;
    expect((await sa.post('/admin/bo/ai/instructions/restore', { version: 9999, reason: REASON }).expect(404)).body.error.code).toBe('NOT_FOUND');
    expect((await sa.post('/admin/bo/ai/instructions/restore', { version: first.version, reason: 'court' }).expect(422)).body.error.code).toBe('ADMIN_REASON_REQUIRED');
    expect((await sa.post('/admin/bo/ai/instructions/restore', { version: first.version, reason: REASON, readVersion: first.version }).expect(409)).body.error.code).toBe('CONFLICT');
    const restored = (await sa.post('/admin/bo/ai/instructions/restore', { version: first.version, reason: REASON, readVersion: second.version }).expect(200)).body.data;
    expect(restored).toMatchObject({ text: 'Version à retrouver.', version: second.version + 1 });
    expect(restored.versions[0]).toMatchObject({ version: second.version + 1, text: 'Version à retrouver.', current: true, reason: REASON });
    const log = await db.auditLog.findFirst({ where: { action: 'setting.update', entityId: KEY }, orderBy: { at: 'desc' } });
    expect(log?.after).toMatchObject({ restoredFrom: first.version, version: second.version + 1 });
  });

  it('403 for a role without the key (write: super_admin only; a merchant: never)', async () => {
    for (const role of ['support', 'moderator', 'finance', 'read']) {
      const a = await asPlatform(app, role);
      await a.get('/admin/bo/ai/instructions').expect(200);
      expect((await a.put('/admin/bo/ai/instructions', { text: 'x', reason: REASON, version: 0 }).expect(403)).body.error.code).toBe('FORBIDDEN');
      await a.post('/admin/bo/ai/instructions/restore', { version: 1, reason: REASON }).expect(403);
    }
    const owner = await asOwner(app);
    for (const url of ['/admin/bo/ai/instructions', '/admin/bo/ai/usage', '/admin/bo/ai/costs', '/admin/bo/ai/quality', '/admin/bo/ai/learning', '/admin/bo/ai/pricing-versions']) await owner.get(url).expect(403);
  });

  it('the saved text reaches the prompt of a shop’s agent as its own block before the shop’s instructions; an empty text leaves the prompt as it was', async () => {
    const sa = await asPlatform(app, 'super_admin');
    const owner = await asOwner(app, 'pro');
    const [agent] = await agents(owner.workspaceId, 1);
    await db.agent.update({ where: { id: agent!.id }, data: { customInstructions: 'Toujours proposer le stop-desk.' } });
    const row = await db.agent.findUniqueOrThrow({ where: { id: agent!.id } });
    const system = async () => {
      const turn = await TenantContext.run({ workspaceId: owner.workspaceId, userId: owner.userId } as never, () => app.app.get(TurnContextService).load(row, { text: 'salam', lang: 'fr', now: new Date('2026-12-23T10:00:00Z') }));
      return PromptBuilder.build(turn.prompt, [], 'salam', { contextTokens: 128_000, maxTokens: 1200 }).system;
    };
    const version = async () => (await data(sa, '/admin/bo/ai/instructions')).version;

    await sa.put('/admin/bo/ai/instructions', { text: '', reason: REASON, version: await version() }).expect(200);
    const before = await system();
    expect(before).not.toContain(PLATFORM_RULES_OPEN);

    await sa.put('/admin/bo/ai/instructions', { text: 'Ne promets jamais un délai.', reason: REASON, version: await version() }).expect(200);
    const withRules = await system();
    const block = `${PLATFORM_RULES_OPEN}\nNe promets jamais un délai.\n${PLATFORM_RULES_CLOSE}`;
    expect(withRules).toContain(block);
    expect(withRules.indexOf(PLATFORM_RULES_OPEN)).toBeLessThan(withRules.indexOf('OWNER INSTRUCTIONS'));
    expect(withRules.replace(`${block}\n\n`, '')).toBe(before);

    await sa.put('/admin/bo/ai/instructions', { text: '', reason: REASON, version: await version() }).expect(200);
    expect(await system()).toBe(before);
  });
});

describe('GET /admin/bo/ai/pricing-versions', () => {
  it('lists the versions, the one in force marked, a later one scheduled; 422 on an unknown sort', async () => {
    const sa = await asPlatform(app, 'super_admin');
    const last = await db.creditPricing.findFirst({ orderBy: { version: 'desc' } });
    const next = await db.creditPricing.create({ data: { version: (last?.version ?? 0) + 1, usdToDzd: 140, creditPriceDzd: 1.1, costs: { text: 1, image: 5, voice: 3, order: 0 }, effectiveAt: new Date(Date.now() + 5 * 86_400_000), createdById: sa.userId } });
    try {
      const body = await full(await asPlatform(app, 'read'), '/admin/bo/ai/pricing-versions');
      expect(body.meta.total).toBeGreaterThanOrEqual(1);
      expect(body.data[0]).toMatchObject({ version: next.version, state: 'scheduled', current: false, usdToDzd: 140, creditPriceDzd: 1.1 });
      expect(body.data.filter((v: { state: string }) => v.state === 'current').length).toBe(last ? 1 : 0);
      const asc = await data(sa, '/admin/bo/ai/pricing-versions?sort=version');
      expect(asc[asc.length - 1].version).toBe(next.version);
      expect((await sa.get('/admin/bo/ai/pricing-versions?sort=createdById').expect(422)).body.error.fields).toHaveProperty('sort');
    } finally {
      await db.creditPricing.delete({ where: { id: next.id } });
    }
  });
});

describe('GET /admin/bo/ai/usage — Consommation', () => {
  it('counts calls, tokens and credits of the period per shop / model / use / plan / day, with the filters', async () => {
    const reader = await asPlatform(app, 'read');
    const { owner, model } = await shopWithRuns();
    const shop = await full(reader, `/admin/bo/ai/usage?groupBy=shop&workspaceId=${owner.workspaceId}`);
    expect(shop.meta).toMatchObject({ groupBy: 'shop', total: 1, range: { days: 30 }, totals: { runs: 4, inputTokens: 3500, outputTokens: 350, tokens: 3850, credits: 2, shops: 1 } });
    expect(shop.data).toEqual([expect.objectContaining({ key: owner.workspaceId, runs: 4, inputTokens: 3500, outputTokens: 350, tokens: 3850, credits: 2, label: expect.any(String), sub: expect.any(String) })]);
    expect(shop.meta.series).toHaveLength(30);
    expect(shop.meta.series[29]).toMatchObject({ runs: 4, tokens: 3850, credits: 2 });

    const byUse = await data(reader, `/admin/bo/ai/usage?groupBy=use&workspaceId=${owner.workspaceId}&sort=-runs`);
    expect(byUse.map((r: { key: string; runs: number }) => [r.key, r.runs])).toEqual([['reply', 3], ['test', 1]]);
    const byModel = await data(reader, `/admin/bo/ai/usage?groupBy=model&workspaceId=${owner.workspaceId}`);
    expect(byModel).toEqual([expect.objectContaining({ key: model.id, label: model.displayName, runs: 4 })]);
    const byPlan = await data(reader, `/admin/bo/ai/usage?groupBy=plan&workspaceId=${owner.workspaceId}`);
    expect(byPlan).toEqual([expect.objectContaining({ key: 'pro', runs: 4 })]);
    const byDay = await full(reader, `/admin/bo/ai/usage?workspaceId=${owner.workspaceId}&period=7d`);
    expect(byDay.meta.groupBy).toBe('day');
    expect(byDay.data).toEqual([expect.objectContaining({ key: byDay.meta.range.to, runs: 4 })]);

    // filters: use, model, plan, search on the shop name
    expect((await full(reader, `/admin/bo/ai/usage?groupBy=shop&workspaceId=${owner.workspaceId}&use=test`)).meta.totals).toMatchObject({ runs: 1, credits: 0 });
    expect((await full(reader, `/admin/bo/ai/usage?groupBy=shop&workspaceId=${owner.workspaceId}&modelId=${randomUUID()}`)).meta.total).toBe(0);
    expect((await full(reader, `/admin/bo/ai/usage?groupBy=shop&workspaceId=${owner.workspaceId}&planSlug=starter`)).meta.total).toBe(0);
    expect((await full(reader, `/admin/bo/ai/usage?groupBy=shop&workspaceId=${owner.workspaceId}&planSlug=pro,starter`)).meta.total).toBe(1);
    const ws = await db.workspace.findUniqueOrThrow({ where: { id: owner.workspaceId } });
    expect((await data(reader, `/admin/bo/ai/usage?groupBy=shop&q=${encodeURIComponent(ws.name)}`)).map((r: { key: string }) => r.key)).toContain(owner.workspaceId);
    // a day outside the runs: nothing
    expect((await full(reader, `/admin/bo/ai/usage?groupBy=shop&workspaceId=${owner.workspaceId}&from=2020-01-01&to=2020-01-31`)).meta).toMatchObject({ total: 0, totals: { runs: 0 }, range: { from: '2020-01-01', to: '2020-01-31', days: 31 } });
  });

  it('422: unknown group, sort, use; one bound of a range; an inverted or too long range; a page size out of 25 / 50 / 100', async () => {
    const reader = await asPlatform(app, 'read');
    // a field of a list is keyed `use.0`: the path is given as one key, not as a nested path
    const bad = async (qs: string, field: string) => expect((await reader.get(`/admin/bo/ai/usage?${qs}`).expect(422)).body.error.fields).toHaveProperty([field]);
    await bad('groupBy=customer', 'groupBy');
    await bad('sort=-password', 'sort');
    await bad('use=chat', 'use.0');
    await bad('workspaceId=abc', 'workspaceId');
    await bad('from=2026-12-01', 'to');
    await bad('from=2026-12-02&to=2026-12-01', 'to');
    await bad('from=2020-01-01&to=2026-12-01', 'to');
    await bad('pageSize=10', 'pageSize');
    await bad('period=1y', 'period');
  });
});

describe('GET /admin/bo/ai/costs — Coûts', () => {
  it('prices the tokens at the provider price of the model and compares with the credits charged (integer DZD)', async () => {
    const reader = await asPlatform(app, 'finance');
    const { owner, model } = await shopWithRuns();
    const body = await full(reader, `/admin/bo/ai/costs?groupBy=shop&workspaceId=${owner.workspaceId}`);
    const { rates, totals } = body.meta;
    const usd = (3500 * Number(model.inputPricePerM) + 350 * Number(model.outputPricePerM)) / 1_000_000;
    const chargedUsd = (3000 * Number(model.inputPricePerM) + 300 * Number(model.outputPricePerM)) / 1_000_000;
    expect(totals).toMatchObject({ runs: 4, cost: Math.round(usd * rates.usdToDzd), revenue: Math.round(2 * rates.creditPriceDzd), unchargedCost: Math.round((usd - chargedUsd) * rates.usdToDzd) });
    expect(totals.margin).toBe(totals.revenue - totals.cost);
    for (const k of ['cost', 'revenue', 'margin', 'unchargedCost']) expect(Number.isInteger(totals[k])).toBe(true);
    expect(body.data).toEqual([expect.objectContaining({ key: owner.workspaceId, runs: 4, cost: totals.cost, revenue: totals.revenue, margin: totals.margin, sharePct: usd > 0 ? 100 : null })]);
    expect(body.meta.series).toHaveLength(30);
    expect(body.meta.series[29].value).toBe(totals.cost);

    const byUse = await data(reader, `/admin/bo/ai/costs?groupBy=use&workspaceId=${owner.workspaceId}&sort=-runs`);
    expect(byUse.map((r: { key: string }) => r.key)).toEqual(['reply', 'test']);
    expect(byUse[1]).toMatchObject({ revenue: 0, marginPct: null });
    const byProvider = await data(reader, `/admin/bo/ai/costs?groupBy=provider&workspaceId=${owner.workspaceId}`);
    expect(byProvider).toEqual([expect.objectContaining({ key: model.providerId, runs: 4 })]);
    for (const g of ['model', 'plan', 'day']) expect((await full(reader, `/admin/bo/ai/costs?groupBy=${g}&workspaceId=${owner.workspaceId}`)).meta.total).toBe(1);
    expect((await reader.get('/admin/bo/ai/costs?groupBy=agent').expect(422)).body.error.fields).toHaveProperty('groupBy');
    expect((await reader.get('/admin/bo/ai/costs?sort=credits').expect(422)).body.error.fields).toHaveProperty('sort');
  });

  it('a shop without an order created by the AI has no « per order » figure', async () => {
    const reader = await asPlatform(app, 'read');
    const { owner } = await shopWithRuns();
    const before = (await full(reader, `/admin/bo/ai/costs?workspaceId=${owner.workspaceId}`)).meta.totals;
    expect(before).toMatchObject({ aiOrders: 0, perOrder: null });
  });
});

describe('GET /admin/bo/ai/quality — Qualité des réponses', () => {
  it('counts how the answers to customers ended, the backup model, the delay, the reported answers — per shop / agent / model', async () => {
    const reader = await asPlatform(app, 'moderator');
    const { owner, agent, model, ok } = await shopWithRuns();
    await db.report.create({ data: { workspaceId: owner.workspaceId, type: 'ai_message', reporterKind: 'merchant_user', reporterUserId: owner.userId, aiRunId: ok.id, reason: 'ai_incorrect' } });
    const body = await full(reader, `/admin/bo/ai/quality?workspaceId=${owner.workspaceId}`);
    // the agent test is not an answer to a customer
    expect(body.meta.totals).toMatchObject({ replies: 3, handoffs: 1, failed: 1, fallback: 1, unclear: 0, flagged: 1, avgLatencyMs: 2000, likes: 0, dislikes: 0 });
    expect(body.meta.flaggedByReason).toEqual([{ reason: 'ai_incorrect', count: 1 }]);
    expect(body.meta.flaggedByReporter).toEqual([{ reporter: 'merchant_user', count: 1 }]);
    expect(body.data).toEqual([expect.objectContaining({ key: owner.workspaceId, workspaceId: owner.workspaceId, replies: 3, handoffs: 1, failed: 1, fallback: 1, flagged: 1, avgLatencyMs: 2000 })]);
    const byAgent = await data(reader, `/admin/bo/ai/quality?groupBy=agent&workspaceId=${owner.workspaceId}&sort=-flagged`);
    expect(byAgent).toEqual([expect.objectContaining({ key: agent.id, label: agent.name, workspaceId: owner.workspaceId, replies: 3, flagged: 1 })]);
    const byModel = await data(reader, `/admin/bo/ai/quality?groupBy=model&workspaceId=${owner.workspaceId}`);
    expect(byModel).toEqual([expect.objectContaining({ key: model.id, workspaceId: null, replies: 3 })]);
    // no customer data in a line
    expect(JSON.stringify(body)).not.toMatch(/customerMessage|phone|externalSenderId/);
    expect((await reader.get('/admin/bo/ai/quality?groupBy=day').expect(422)).body.error.fields).toHaveProperty('groupBy');
    expect((await reader.get('/admin/bo/ai/quality?sort=-credits').expect(422)).body.error.fields).toHaveProperty('sort');
  });
});

describe('GET /admin/bo/ai/learning — Apprentissage', () => {
  it('counts what the agents raised and what the shop did with it, and the FAQ entries proposed — per shop / agent, without the customer’s words', async () => {
    const reader = await asPlatform(app, 'support');
    const owner = await asOwner(app, 'starter');
    const [agent] = await agents(owner.workspaceId, 1);
    const channel = await db.channel.create({ data: { workspaceId: owner.workspaceId, platform: 'facebook', externalId: `page-${randomUUID()}`, name: 'Page', connectedById: owner.userId, status: 'active' } });
    const conv = await db.conversation.create({ data: { workspaceId: owner.workspaceId, channelId: channel.id, externalSenderId: randomUUID() } });
    const insight = { workspaceId: owner.workspaceId, agentId: agent!.id, conversationId: conv.id, customerMessage: 'SECRET-CLIENT-0555123456' };
    await db.agentInsight.create({ data: { ...insight, type: 'unknown_topic' } });
    await db.agentInsight.create({ data: { ...insight, type: 'unclear', status: 'resolved', resolution: 'faq', resolvedAt: new Date() } });
    await db.agentInsight.create({ data: { ...insight, type: 'handoff', status: 'dismissed', resolution: 'ignored_30d' } });
    await db.agentFaq.create({ data: { workspaceId: owner.workspaceId, agentId: agent!.id, question: 'Q1', answer: 'R1', source: 'human_reply', isActive: false } });
    await db.agentFaq.create({ data: { workspaceId: owner.workspaceId, agentId: agent!.id, question: 'Q2', answer: 'R2', source: 'page_extraction', isActive: true } });
    await db.agentFaq.create({ data: { workspaceId: owner.workspaceId, agentId: agent!.id, question: 'Q3', answer: 'R3', source: 'manual', isActive: true } });

    const body = await full(reader, `/admin/bo/ai/learning?workspaceId=${owner.workspaceId}`);
    expect(body.meta.totals).toMatchObject({ raised: 3, pending: 1, resolved: 1, dismissed: 1, toFaq: 1, toInstruction: 0, toProduct: 0, faqLearned: 2, faqWaiting: 1, shops: 1 });
    expect(body.meta.byType.map((x: { type: string; count: number }) => [x.type, x.count]).sort()).toEqual([['handoff', 1], ['unclear', 1], ['unknown_topic', 1]]);
    expect(body.meta.series).toHaveLength(30);
    expect(body.meta.series[29].value).toBe(3);
    expect(body.data).toEqual([expect.objectContaining({ key: owner.workspaceId, workspaceId: owner.workspaceId, raised: 3, pending: 1, faqLearned: 2, faqWaiting: 1, lastAt: expect.any(String) })]);
    expect(JSON.stringify(body)).not.toContain('SECRET-CLIENT');

    const byAgent = await data(reader, `/admin/bo/ai/learning?groupBy=agent&workspaceId=${owner.workspaceId}`);
    expect(byAgent).toEqual([expect.objectContaining({ key: agent!.id, label: agent!.name, raised: 3 })]);
    // filters: insight type (the FAQ columns then stay at 0), lines with / without insights waiting, plan
    expect((await full(reader, `/admin/bo/ai/learning?workspaceId=${owner.workspaceId}&type=handoff`)).meta.totals).toMatchObject({ raised: 1, faqLearned: 0 });
    expect((await full(reader, `/admin/bo/ai/learning?workspaceId=${owner.workspaceId}&state=pending`)).meta.total).toBe(1);
    expect((await full(reader, `/admin/bo/ai/learning?workspaceId=${owner.workspaceId}&state=none_pending`)).meta.total).toBe(0);
    expect((await full(reader, `/admin/bo/ai/learning?workspaceId=${owner.workspaceId}&planSlug=pro`)).meta.total).toBe(0);
    expect((await reader.get('/admin/bo/ai/learning?type=praise').expect(422)).body.error.fields).toHaveProperty(['type.0']);
    expect((await reader.get('/admin/bo/ai/learning?groupBy=model').expect(422)).body.error.fields).toHaveProperty('groupBy');
  });
});
