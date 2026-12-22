// M10 (api-a) — ADM-06 AI providers / models / routes / pricing, ADM-07 presets (publish ⇒ merchant "mise à jour disponible"),
// ADM-08 CMS, ADM-09 audit log + signed export (AT-AUD-01), ADM-17 viewers, ADM-01 overview + platform totals.
import { createHash, randomUUID } from 'node:crypto';
import { rawPrisma as db, TenantContext } from '@djaber/db';
import { CryptoService } from '../../src/core/crypto/crypto.service';
import { StorageService } from '../../src/core/storage/storage.service';
import { AgentService } from '../../src/modules/agents/agent.service';
import { AdminOverviewService } from '../../src/modules/admin-core/overview.service';
import { CmsAdminService } from '../../src/modules/admin-core/cms.service';
import { asOwner, asPlatform } from '../support/actors';
import { createTestApp, type TestApp } from '../support/app';
import { mailsTo } from '../support/m1';
import { forbidNetwork } from '../support/m3';
import { drainAll } from '../support/m10-ops';
import { pub } from '../support/m11';

let app: TestApp;
let net: ReturnType<typeof forbidNetwork>;
beforeAll(async () => {
  app = await createTestApp();
  net = forbidNetwork();
});
// global rows created here (presets, CMS entries) are removed so other suites keep their seed counts (same test database)
const createdPresets: string[] = [];
const createdCms: string[] = [];
afterAll(async () => {
  await db.agent.updateMany({ where: { preset: { key: { in: createdPresets } } }, data: { presetId: null } });
  await db.agentPreset.deleteMany({ where: { key: { in: createdPresets } } });
  await db.cmsEntry.deleteMany({ where: { key: { in: createdCms } } });
  net.restore();
  await app.close();
});

const REASON = 'Mise à jour validée en comité produit';
const lastAudit = (action: string, entityId: string) => db.auditLog.findFirst({ where: { action, entityId }, orderBy: { at: 'desc' } });

describe('ADM-06 AI providers, models, routes, pricing', () => {
  it('providers: key sealed (never returned, hint only), test states (ok / rejected / unreachable / no key), primary switch; support 403', async () => {
    const sa = await asPlatform(app);
    const list = (await sa.get('/admin/ai-providers').expect(200)).body.data;
    expect(list.map((p: any) => p.key)).toEqual(expect.arrayContaining(['openai', 'anthropic']));
    expect(JSON.stringify(list)).not.toMatch(/apiKey"/);
    expect((await (await asPlatform(app, 'support')).patch('/admin/ai-providers/openai', { isActive: true }).expect(403)).body.error.code).toBe('FORBIDDEN');
    await sa.patch('/admin/ai-providers/nope', { isActive: true }).expect(404);
    await sa.patch('/admin/ai-providers/openai', { apiKey: 'short' }).expect(422);
    const secret = `sk-test-${randomUUID()}`;
    const p = (await sa.patch('/admin/ai-providers/openai', { apiKey: secret }).expect(200)).body.data;
    expect(p).toMatchObject({ key: 'openai', keySource: 'stored', keyHint: `sk-…${secret.slice(-4)}` });
    expect(JSON.stringify(p)).not.toContain(secret);
    const row = await db.aiProvider.findUniqueOrThrow({ where: { key: 'openai' } });
    expect(Buffer.from(row.apiKey!).toString('utf8')).not.toContain(secret);
    expect(app.app.get(CryptoService).decrypt(Buffer.from(row.apiKey!).toString('utf8'))).toBe(secret);
    const audit = await lastAudit('ai_provider.key_update', row.id);
    expect(JSON.stringify(audit)).not.toContain(secret);
    expect((await sa.post('/admin/ai-providers/openai/test', {}).expect(200)).body.data).toMatchObject({ ok: true, latencyMs: expect.any(Number), missingModels: [] });
    expect((await db.aiProvider.findUniqueOrThrow({ where: { key: 'openai' } })).lastTestOk).toBe(true);
    expect((await sa.post('/admin/ai-providers/openai/test', { apiKey: 'sk-reject-123456' }).expect(401)).body.error).toMatchObject({ code: 'AI_PROVIDER_KEY_REJECTED', params: { provider: 'OpenAI' } });
    // UX-013: the failure says why (provider down / timeout…), not one « injoignable » for everything
    expect((await sa.post('/admin/ai-providers/openai/test', { apiKey: 'sk-unreachable-1234' }).expect(503)).body.error).toMatchObject({ code: 'AI_PROVIDER_UNREACHABLE', details: { reason: 'provider_down', status: 503 } });
    expect((await sa.post('/admin/ai-providers/openai/test', { apiKey: 'sk-timeout-123456' }).expect(503)).body.error.details).toEqual({ reason: 'timeout' });
    await db.aiProvider.update({ where: { key: 'google' }, data: { apiKey: null } });
    const saved = process.env.GOOGLE_AI_API_KEY;
    delete process.env.GOOGLE_AI_API_KEY;
    const g = await sa.post('/admin/ai-providers/google/test', {});
    if (saved !== undefined) process.env.GOOGLE_AI_API_KEY = saved;
    if (!saved) expect(g.body.error.code).toBe('AI_PROVIDER_NO_KEY');
    // recette 11/11 (Badro): no key ⇒ the provider cannot be switched on
    if (!saved) expect((await sa.patch('/admin/ai-providers/google', { isActive: true }).expect(422)).body.error.code).toBe('AI_PROVIDER_NO_KEY');
    // remove the stored key again (env bootstrap)
    await sa.patch('/admin/ai-providers/openai', { apiKey: null }).expect(200);
  });

  it('models CRUD + routes (validation, forced failover ⇒ merchant badge failover; deactivated primary ⇒ fallback used), pricing calculator + new version', async () => {
    const sa = await asPlatform(app);
    const models = (await sa.get('/admin/ai-models').expect(200)).body.data;
    expect(models.length).toBeGreaterThan(0);
    await sa.post('/admin/ai-models', { providerKey: 'openai', modelId: 'm', displayName: 'M', capabilities: [], inputPricePerM: 1, outputPricePerM: 1 }).expect(422);
    const mid = `gpt-test-${randomUUID().slice(0, 4)}`;
    const m = (await sa.post('/admin/ai-models', { providerKey: 'openai', modelId: mid, displayName: 'GPT test', capabilities: ['text'], inputPricePerM: 0.15, outputPricePerM: 0.6 }).expect(201)).body.data;
    expect(m).toMatchObject({ modelId: mid, providerKey: 'openai', usedBy: [] });
    expect((await sa.post('/admin/ai-models', { providerKey: 'openai', modelId: mid, displayName: 'dup', capabilities: ['text'], inputPricePerM: 1, outputPricePerM: 1 }).expect(409)).body.error.code).toBe('CONFLICT');
    // journey J13r (J13-7): a Whisper model only transcribes
    expect((await sa.post('/admin/ai-models', { providerKey: 'openai', modelId: `whisper-${mid}`, displayName: 'Whisper test', capabilities: ['text', 'transcription'], inputPricePerM: 0, outputPricePerM: 0 }).expect(422)).body.error.fields).toMatchObject({ capabilities: 'validation.invalid' });
    const routes = (await sa.get('/admin/ai-routes').expect(200)).body.data;
    const text = routes.find((r: any) => r.capability === 'text');
    expect(text).toMatchObject({ state: expect.any(String), credits: expect.any(Number) });
    await sa.put('/admin/ai-routes/nope', { primaryModelId: m.id, creditCost: 1 }).expect(404);
    const vision = models.find((x: any) => x.capabilities.includes('vision') && !x.capabilities.includes('text'));
    if (vision) await sa.put('/admin/ai-routes/text', { primaryModelId: vision.id, creditCost: 1 }).expect(422);
    await sa.put('/admin/ai-routes/text', { primaryModelId: text.primary.modelId, creditCost: 1, failoverActive: true }).expect(422); // no fallback
    const put = (await sa.put('/admin/ai-routes/text', { primaryModelId: text.primary.modelId, fallbackModelId: m.id, creditCost: text.credits, failoverActive: true, reason: REASON }).expect(200)).body.data;
    expect(put).toMatchObject({ state: 'failover', fallback: { modelId: m.id } });
    expect(put.failoverSince).not.toBeNull();
    const owner = await asOwner(app);
    const badge = (await owner.get('/ai/routes').expect(200)).body.data.find((b: any) => b.capability === 'text');
    expect(badge).toMatchObject({ failover: true, model: { id: m.id } });
    // routed ⇒ refused with the route count (UX-032)
    expect((await sa.delete(`/admin/ai-models/${m.id}`).expect(409)).body.error).toMatchObject({ code: 'AI_MODEL_IN_ROUTE', params: { count: 1 } });
    // journeys 16/11 J13-7: a routed model keeps the capability of its route
    expect((await sa.patch(`/admin/ai-models/${m.id}`, { capabilities: ['vision'] }).expect(422)).body.error.fields).toMatchObject({ capabilities: 'validation.invalid' });
    // PV3-1 (QA 10/12): the price of a model is saved (500 « Internal error » at the audit row) and logged before / after
    expect((await sa.patch(`/admin/ai-models/${m.id}`, { inputPricePerM: 0.2, outputPricePerM: 0.8 }).expect(200)).body.data).toMatchObject({ inputPricePerM: 0.2, outputPricePerM: 0.8 });
    expect(JSON.stringify((await lastAudit('ai_model.update', m.id))!.before)).toContain('0.15');
    // UX-160: the credits of a route are the pricing version's, never typed there
    expect((await sa.put('/admin/ai-routes/text', { primaryModelId: text.primary.modelId, fallbackModelId: m.id, creditCost: text.credits + 1, reason: REASON }).expect(422)).body.error.fields).toEqual({ creditCost: 'validation.pricingVersion' });
    // deactivate the primary ⇒ routing serves the fallback
    await sa.put('/admin/ai-routes/text', { primaryModelId: text.primary.modelId, fallbackModelId: m.id, creditCost: text.credits, failoverActive: false }).expect(422); // J13r: reason required
    await sa.put('/admin/ai-routes/text', { primaryModelId: text.primary.modelId, fallbackModelId: m.id, creditCost: text.credits, failoverActive: false, reason: REASON }).expect(200);
    const { RoutingService } = await import('../../src/modules/ai/routing.service');
    await sa.patch(`/admin/ai-models/${text.primary.modelId}`, { isActive: false }).expect(200);
    // PV3-2: it stays on its provider's card, switched off
    expect((await sa.get('/admin/ai-providers').expect(200)).body.data.flatMap((p: any) => p.models).find((x: any) => x.id === text.primary.modelId)).toMatchObject({ isActive: false });
    expect((await app.app.get(RoutingService).route('text')).primary.id).toBe(m.id);
    await sa.patch(`/admin/ai-models/${m.id}`, { isActive: false }).expect(200);
    await expect(app.app.get(RoutingService).route('text')).rejects.toMatchObject({ code: 'AGENT_MODEL_UNAVAILABLE' });
    // restore
    await sa.patch(`/admin/ai-models/${text.primary.modelId}`, { isActive: true }).expect(200);
    await sa.put('/admin/ai-routes/text', { primaryModelId: text.primary.modelId, fallbackModelId: text.fallback?.modelId ?? null, creditCost: text.credits, failoverActive: false, reason: REASON }).expect(200);
    // never served ⇒ deleted
    expect((await sa.delete(`/admin/ai-models/${m.id}`).expect(200)).body.data).toEqual({ outcome: 'deleted' });
    expect(await db.aiModel.findUnique({ where: { id: m.id } })).toBeNull();
    // already served (an AI run points to it) ⇒ switched off, kept for the history
    const used = (await sa.post('/admin/ai-models', { providerKey: 'openai', modelId: `${mid}-used`, displayName: 'GPT used', capabilities: ['text'], inputPricePerM: 0.15, outputPricePerM: 0.6 }).expect(201)).body.data;
    const ws = await db.workspace.findFirstOrThrow();
    const provider = await db.aiProvider.findUniqueOrThrow({ where: { key: 'openai' } });
    await db.aiRun.create({ data: { workspaceId: ws.id, kind: 'test', modelId: used.id, providerId: provider.id, status: 'ok' } });
    expect((await sa.delete(`/admin/ai-models/${used.id}`).expect(200)).body.data).toEqual({ outcome: 'deactivated' });
    expect(await db.aiModel.findUnique({ where: { id: used.id } })).toMatchObject({ isActive: false });
    await sa.delete(`/admin/ai-models/${randomUUID()}`).expect(404);
    expect(await lastAudit('ai_route.update', 'text')).toBeTruthy();

    const pricing = (await sa.get('/admin/ai-pricing').expect(200)).body.data;
    expect(pricing.simulation.rows.map((r: any) => r.capability)).toEqual(['text', 'vision', 'transcription']);
    const sim = (await sa.post('/admin/ai-pricing/simulate', { usdToDzd: 240, creditPriceDzd: 0.5, avgTokensPerMessage: 1850, targetMarginPct: 65 }).expect(200)).body.data;
    expect(sim.rows[0]).toMatchObject({ capability: 'text', unit: 'message', credits: expect.any(Number), belowTarget: expect.any(Boolean) });
    expect(sim.creditPriceForTargetDzd).toBeGreaterThan(0);
    await sa.post('/admin/ai-pricing/simulate', { usdToDzd: -1, creditPriceDzd: 0.5, avgTokensPerMessage: 1850, targetMarginPct: 65 }).expect(422);
    const body = { usdToDzd: 240, creditPriceDzd: 0.8, avgTokensPerMessage: 1850, targetMarginPct: 65, costs: { text: 2, image: 5, voice: 3, order: 0 } };
    await sa.post('/admin/ai-pricing/versions', body).expect(422);
    expect((await sa.post('/admin/ai-pricing/versions', { ...body, reason: 'court' }).expect(422)).body.error.code).toBe('ADMIN_REASON_REQUIRED');
    expect((await sa.post('/admin/ai-pricing/versions', { ...body, effectiveAt: '2026-01-01', reason: REASON }).expect(422)).body.error.fields).toEqual({ effectiveAt: 'validation.todayOrLater' });
    const v = (await sa.post('/admin/ai-pricing/versions', { ...body, effectiveAt: '2030-11-01', reason: REASON }).expect(201)).body.data;
    expect(v).toMatchObject({ costs: { text: 2 }, current: false });
    expect((await lastAudit('pricing.version', v.id))!.reason).toBe(REASON);
    await db.creditPricing.delete({ where: { id: v.id } });
  });

  it('UX-160 (QA 10/12): a new version is charged from each shop’s next credit period; the route and `GET /credits` say what is charged', async () => {
    const sa = await asPlatform(app);
    const owner = await asOwner(app);
    const { CreditService } = await import('../../src/modules/credits/credit.service');
    const credits = app.app.get(CreditService);
    const now = (await owner.get('/credits').expect(200)).body.data;
    const body = { usdToDzd: 240, creditPriceDzd: 0.8, avgTokensPerMessage: 1850, targetMarginPct: 65, costs: { text: 2, image: 9, voice: 4, order: 0 } };
    const v = (await sa.post('/admin/ai-pricing/versions', { ...body, reason: REASON }).expect(201)).body.data;
    try {
      // the running period keeps its price, the next one has the new one
      expect((await owner.get('/credits').expect(200)).body.data.costs).toEqual(now.costs);
      const costsAt = (at: Date) => TenantContext.runAs(owner.workspaceId, () => credits.costs(owner.workspaceId, at));
      expect(await costsAt(new Date())).toEqual(now.costs);
      expect(await costsAt(new Date(Date.now() + 40 * 86_400_000))).toEqual(body.costs);
      expect((await sa.get('/admin/ai-routes').expect(200)).body.data.find((r: any) => r.capability === 'vision').credits).toBe(9);
    } finally {
      await db.creditPricing.delete({ where: { id: v.id } });
    }
  });

  it('QA 21/12 (point 11): forced vs automatic bascule — the route says which, « lever » clears the forced flag only, the merchant badge shows the model that answers', async () => {
    const sa = await asPlatform(app);
    const owner = await asOwner(app);
    const { RoutingService } = await import('../../src/modules/ai/routing.service');
    const routing = app.app.get(RoutingService);
    const route = async () => (await sa.get('/admin/ai-routes').expect(200)).body.data.find((r: any) => r.capability === 'text');
    const badge = async () => (await owner.get('/ai/routes').expect(200)).body.data.find((b: any) => b.capability === 'text');
    const text = await route();
    // the card of the primary model's provider: « → bascule active » = the fallback answers now instead of it
    const cardSwitched = async () => (await sa.get('/admin/ai-providers').expect(200)).body.data.find((p: any) => p.models.some((m: any) => m.id === text.primary.modelId)).health.failoverActive;
    const fb = (await sa.post('/admin/ai-models', { providerKey: 'openai', modelId: `gpt-bascule-${randomUUID().slice(0, 4)}`, displayName: 'GPT bascule', capabilities: ['text'], inputPricePerM: 0.15, outputPricePerM: 0.6 }).expect(201)).body.data;
    const put = async (failoverActive: boolean) => (await sa.put('/admin/ai-routes/text', { primaryModelId: text.primary.modelId, fallbackModelId: fb.id, creditCost: text.credits, failoverActive, reason: REASON }).expect(200)).body.data;
    try {
      // forced: the stored flag, with its date
      const forced = await put(true);
      expect(forced).toMatchObject({ state: 'failover', issue: null, failoverForced: true, primaryIssue: null });
      expect(forced.failoverSince).not.toBeNull();
      expect(await badge()).toMatchObject({ failover: true, model: { id: fb.id } });
      expect(await cardSwitched()).toBe(true);
      // forced onto a fallback that is switched off: the runtime keeps answering with the primary — badge and table say so
      await sa.patch(`/admin/ai-models/${fb.id}`, { isActive: false }).expect(200);
      expect((await routing.route('text')).primary.id).toBe(text.primary.modelId);
      expect(await badge()).toMatchObject({ failover: false, model: { id: text.primary.modelId } });
      expect(await route()).toMatchObject({ state: 'degraded', issue: 'no_fallback', failoverForced: true });
      expect(await cardSwitched()).toBe(false);
      await sa.patch(`/admin/ai-models/${fb.id}`, { isActive: true }).expect(200);
      // « Lever la bascule »: the forced flag is cleared, the primary answers again
      expect(await put(false)).toMatchObject({ state: 'ok', failoverForced: false, failoverSince: null, primaryIssue: null });
      expect(await badge()).toMatchObject({ failover: false, model: { id: text.primary.modelId } });
      // automatic: the primary model is switched off — nothing is forced, the reason is named, and « lever » changes nothing
      await sa.patch(`/admin/ai-models/${text.primary.modelId}`, { isActive: false }).expect(200);
      expect(await route()).toMatchObject({ state: 'failover', issue: 'primary_off', failoverForced: false, failoverSince: null, primaryIssue: 'model_off' });
      expect(await put(false)).toMatchObject({ state: 'failover', failoverForced: false, primaryIssue: 'model_off' });
      expect(await badge()).toMatchObject({ failover: true, model: { id: fb.id } });
      expect(await cardSwitched()).toBe(true);
      await sa.patch(`/admin/ai-models/${text.primary.modelId}`, { isActive: true }).expect(200);
      expect(await route()).toMatchObject({ state: 'ok', primaryIssue: null });
      expect(await cardSwitched()).toBe(false);
      // automatic by errors: the primary's circuit is open (retried by itself after 5 min)
      const { RedisService } = await import('../../src/core/redis/redis.provider');
      await app.app.get(RedisService).client.set(`ai:cb:${text.primary.modelId}:open`, '1', 'EX', 60);
      expect(await route()).toMatchObject({ state: 'failover', issue: 'primary_off', failoverForced: false, primaryIssue: 'errors' });
      expect(await badge()).toMatchObject({ failover: true, model: { id: fb.id } });
      expect(await cardSwitched()).toBe(true);
    } finally {
      await sa.patch(`/admin/ai-models/${text.primary.modelId}`, { isActive: true });
      await sa.patch(`/admin/ai-models/${fb.id}`, { isActive: true });
      await sa.put('/admin/ai-routes/text', { primaryModelId: text.primary.modelId, fallbackModelId: text.fallback?.modelId ?? null, creditCost: text.credits, failoverActive: false, reason: REASON });
      await routing.resetBreaker(text.primary.modelId);
      await sa.delete(`/admin/ai-models/${fb.id}`);
    }
  });

  it('QA 21/12 (Groq « 413 … on_demand »): a request too large for a model is not an outage — no breaker, the routing table and the overview name the model; a new « Contexte (tokens) » drops the remark', async () => {
    const sa = await asPlatform(app);
    const { RoutingService } = await import('../../src/modules/ai/routing.service');
    const { AiProviderError } = await import('../../src/modules/ai/provider/ai.gateway');
    const routing = app.app.get(RoutingService);
    const route = async () => (await sa.get('/admin/ai-routes').expect(200)).body.data.find((r: any) => r.capability === 'text');
    const text = await route();
    expect(text.tooLarge).toEqual([]);
    const fb = (await sa.post('/admin/ai-models', { providerKey: 'openai', modelId: `llama-413-${randomUUID().slice(0, 4)}`, displayName: 'Llama 413', capabilities: ['text'], inputPricePerM: 0.15, outputPricePerM: 0.6, contextTokens: 128_000 }).expect(201)).body.data;
    // the fallback is asked first (forced bascule) and refuses every request as too large; the primary then answers
    await sa.put('/admin/ai-routes/text', { primaryModelId: text.primary.modelId, fallbackModelId: fb.id, creditCost: text.credits, failoverActive: true, reason: REASON }).expect(200);
    try {
      await routing.resetBreaker(fb.id);
      const asked: string[] = [];
      for (let i = 0; i < 25; i++) {
        const r = await routing.call('text', async (m) => {
          asked.push(m.id);
          if (m.id === fb.id) throw new AiProviderError('provider_error', 'groq', 'groq 413', 413, 'request_too_large · tokens', false, true);
          return 'ok';
        });
        expect(r).toMatchObject({ value: 'ok', model: { id: text.primary.modelId }, usedFallback: false });
      }
      // 25 refusals (over the 20 calls / 5 errors the breaker reads from): it stays closed — the fallback is still asked first
      expect(await routing.isOpen(fb.id)).toBe(false);
      expect(asked.slice(-2)).toEqual([fb.id, text.primary.modelId]);
      const seen = await route();
      expect(seen.tooLarge).toEqual([{ role: 'fallback', at: expect.any(String) }]);
      expect(seen).toMatchObject({ state: 'failover', failoverForced: true });
      const alerts = (await (await asPlatform(app, 'read')).get('/admin/alerts').expect(200)).body.data;
      expect(alerts).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'ai_request_too_large', severity: 'warning', link: '/admin/ai', since: seen.tooLarge[0].at, params: expect.objectContaining({ capability: 'text', role: 'fallback', model: 'Llama 413' }) })]));
      // the admin enters the model's real limit: the remark leaves both screens until the provider says it again
      await sa.patch(`/admin/ai-models/${fb.id}`, { contextTokens: 8000 }).expect(200);
      expect((await route()).tooLarge).toEqual([]);
      expect((await sa.get('/admin/alerts').expect(200)).body.data.map((a: any) => a.code)).not.toContain('ai_request_too_large');
    } finally {
      await sa.put('/admin/ai-routes/text', { primaryModelId: text.primary.modelId, fallbackModelId: text.fallback?.modelId ?? null, creditCost: text.credits, failoverActive: false, reason: REASON });
      await routing.resetBreaker(text.primary.modelId);
      await routing.clearTooLarge(fb.id);
      await sa.delete(`/admin/ai-models/${fb.id}`);
    }
  });
});

describe('ADM-07 presets', () => {
  it('create ⇒ draft v1, locale completeness, publish (PRESET_LOCALE_INCOMPLETE without FR or AR — AT-AGV-09), published immutable, new version ⇒ merchant agent shows the update + sched-preset-updates notification; archive / delete rules', async () => {
    const sa = await asPlatform(app);
    const key = `preset-${randomUUID().slice(0, 6)}`;
    createdPresets.push(key, `${key}-tmp`);
    await sa.post('/admin/agent-presets', { key: 'Bad Key', name: { fr: 'X' } }).expect(422);
    const p = (await sa.post('/admin/agent-presets', { key, name: { fr: 'Vendeur test', ar: 'بائع', en: 'Test seller' }, tagline: { fr: 'Transforme les conversations' }, badge: 'recommended' }).expect(201)).body.data;
    expect(p).toMatchObject({ key, status: 'draft', currentVersion: 0, draftVersion: 1, versions: [{ version: 1, status: 'draft', missingLocales: ['fr', 'ar', 'en'] }] });
    expect((await sa.post('/admin/agent-presets', { key, name: { fr: 'dup' } }).expect(409)).body.error.code).toBe('CONFLICT');
    expect((await sa.post(`/admin/agent-presets/${p.id}/versions/1/publish`, {}).expect(422)).body.error).toMatchObject({ code: 'PRESET_LOCALE_INCOMPLETE', params: { locales: 'fr, ar' } });
    // 04 §18, AT-AGV-09 (22/12): French alone is not enough — Arabic is required too, English may stay empty
    await sa.patch(`/admin/agent-presets/${p.id}/versions/1`, { locales: { fr: { systemPrompt: 'Tu es le vendeur de {{shop_name}}.' } } }).expect(200);
    expect((await sa.post(`/admin/agent-presets/${p.id}/versions/1/test`, {}).expect(200)).body.data.testResults.checks.find((c: any) => c.key === 'locales')).toMatchObject({ ok: false, params: { missing: 'ar,en', required: 'ar' } });
    expect((await sa.post(`/admin/agent-presets/${p.id}/versions/1/publish`, {}).expect(422)).body.error).toMatchObject({ code: 'PRESET_LOCALE_INCOMPLETE', params: { locales: 'ar' } });
    expect((await sa.get(`/admin/agent-presets/${p.id}`).expect(200)).body.data).toMatchObject({ status: 'draft', currentVersion: 0 });
    await sa.patch(`/admin/agent-presets/${p.id}/versions/1`, { locales: { fr: { systemPrompt: 'Tu es le vendeur de {{shop_name}}. Prix depuis {{catalog}}.' }, ar: { systemPrompt: 'أنت بائع {{shop_name}}' } }, config: { tone: 'friendly', temperature: 0.5 } }).expect(200);
    const tested = (await sa.post(`/admin/agent-presets/${p.id}/versions/1/test`, {}).expect(200)).body.data;
    expect(tested.testResults.checks.find((c: any) => c.key === 'locales')).toMatchObject({ ok: true, params: { missing: 'en', required: '' } });
    expect(tested.missingLocales).toEqual(['en']);
    await sa.patch(`/admin/agent-presets/${p.id}/versions/1`, { locales: { fr: { systemPrompt: 'Bonjour {{unknown_var}}' } } }).expect(200);
    expect((await sa.post(`/admin/agent-presets/${p.id}/versions/1/test`, {}).expect(200)).body.data.testResults.checks.find((c: any) => c.key === 'variables')).toMatchObject({ ok: false, params: { unknown: 'unknown_var' } });
    await sa.post(`/admin/agent-presets/${p.id}/versions/1/publish`, {}).expect(422);
    await sa.patch(`/admin/agent-presets/${p.id}/versions/1`, { locales: { fr: { systemPrompt: 'Tu es le vendeur de {{shop_name}}.' } } }).expect(200);
    const pub = (await sa.post(`/admin/agent-presets/${p.id}/versions/1/publish`, {}).expect(200)).body.data;
    expect(pub).toMatchObject({ status: 'published', currentVersion: 1, draftVersion: null });
    expect((await sa.patch(`/admin/agent-presets/${p.id}/versions/1`, { changelog: 'x' }).expect(409)).body.error.code).toBe('PRESET_PUBLISHED_IMMUTABLE');
    expect((await sa.delete(`/admin/agent-presets/${p.id}`).expect(409)).body.error.code).toBe('PRESET_PUBLISHED_IMMUTABLE');
    expect((await (await asPlatform(app, 'moderator')).post(`/admin/agent-presets/${p.id}/versions`, {}).expect(403)).body.error.code).toBe('FORBIDDEN');

    // merchant agent on v1
    const owner = await asOwner(app);
    const agent = (await owner.post('/agents', { presetKey: key }).expect(201)).body.data;
    expect(agent.preset).toMatchObject({ key, version: 1, updateAvailable: null });
    // UX-008: the version has no English prompt — an agent created in English gets the French one, not an empty text
    const en = (await owner.post('/agents', { presetKey: key }).set('Accept-Language', 'en').expect(201)).body.data;
    expect(en.customInstructions).toBe('Tu es le vendeur de {{shop_name}}.');
    await db.agent.update({ where: { id: en.id }, data: { deletedAt: new Date() } });
    await db.agent.update({ where: { id: agent.id }, data: { status: 'active' } });
    const v2 = (await sa.post(`/admin/agent-presets/${p.id}/versions`, { changelog: '+ règle délais' }).expect(201)).body.data;
    expect(v2).toMatchObject({ version: 2, status: 'draft' });
    expect((await sa.post(`/admin/agent-presets/${p.id}/versions`, {}).expect(409)).body.error.code).toBe('CONFLICT');
    await sa.patch(`/admin/agent-presets/${p.id}/versions/2`, { locales: { fr: { systemPrompt: 'Tu es le vendeur de {{shop_name}}. Ne promets jamais de délai.' } } }).expect(200);
    // UX-158: the diff counts the three languages and the settings
    await sa.patch(`/admin/agent-presets/${p.id}/versions/2`, { locales: { ar: { systemPrompt: 'أنت بائع {{shop_name}} الجديد' } } }).expect(200);
    expect((await sa.post(`/admin/agent-presets/${p.id}/versions/2/test`, {}).expect(200)).body.data.testResults.checks.find((c: any) => c.key === 'diff').params).toMatchObject({ from: 1, to: 2, changedSettings: 0, changedChars: expect.any(Number) });
    await sa.post(`/admin/agent-presets/${p.id}/versions/2/publish`, {}).expect(200);
    const after = (await owner.get(`/agents/${agent.id}`).expect(200)).body.data;
    expect(after.preset).toMatchObject({ version: 1, updateAvailable: 2 });
    expect(await app.app.get(AgentService).announcePresetUpdates()).toBeGreaterThanOrEqual(1);
    await drainAll(app, ['notification']);
    expect(await db.notification.count({ where: { workspaceId: owner.workspaceId, type: 'agent_preset_update_available' } })).toBe(1);
    expect((await owner.post(`/agents/${agent.id}/apply-preset-update`, { presetVersion: 2 }).expect(200)).body.data.preset).toMatchObject({ version: 2 });
    const detail = (await sa.get(`/admin/agent-presets/${p.id}`).expect(200)).body.data;
    expect(detail.versions.map((v: any) => [v.version, v.status])).toEqual([[2, 'published'], [1, 'archived']]);
    expect(detail.agents).toBe(1);
    // archive ⇒ hidden from merchants, existing agents intact
    // fix 22/12 (PRS-004): the reason of the dialog is a rule of the server — under 10 characters or absent ⇒ 422, nothing archived
    for (const body of [{ reason: 'court' }, { reason: '         ' }, {}]) {
      const refused = (await sa.post(`/admin/agent-presets/${p.id}/archive`, body).expect(422)).body.error;
      expect(refused.code).toBe('ADMIN_REASON_REQUIRED');
      expect(refused.fields).toEqual({ reason: 'validation.length' });
    }
    expect((await sa.get(`/admin/agent-presets/${p.id}`).expect(200)).body.data.status).toBe('published');
    expect(await lastAudit('preset.archive', p.id)).toBeFalsy();
    expect((await sa.post(`/admin/agent-presets/${p.id}/archive`, { reason: REASON }).expect(200)).body.data.status).toBe('archived');
    expect((await lastAudit('preset.archive', p.id))!.reason).toBe(REASON); // J13-4: the reason sent is kept
    expect((await owner.get('/agents/presets').expect(200)).body.data.map((x: any) => x.key)).not.toContain(key);
    expect((await sa.post(`/admin/agent-presets/${p.id}/archive`, { reason: REASON }).expect(409)).body.error.code).toBe('PRESET_ARCHIVED');
    expect((await sa.patch(`/admin/agent-presets/${p.id}`, { sortOrder: 2 }).expect(409)).body.error.code).toBe('PRESET_ARCHIVED');
    expect((await sa.post(`/admin/agent-presets/${p.id}/restore`, { reason: 'court' }).expect(422)).body.error.code).toBe('ADMIN_REASON_REQUIRED');
    expect((await sa.get(`/admin/agent-presets/${p.id}`).expect(200)).body.data.status).toBe('archived');
    await sa.post(`/admin/agent-presets/${p.id}/restore`, { reason: REASON }).expect(200);
    expect((await lastAudit('preset.restore', p.id))!.reason).toBe(REASON);
    await sa.post(`/admin/agent-presets/${p.id}/explode`, {}).expect(404);
    expect(await lastAudit('preset.publish', p.id)).toBeTruthy();
    // a never-published preset can be deleted
    const tmp = (await sa.post('/admin/agent-presets', { key: `${key}-tmp`, name: { fr: 'Tmp' } }).expect(201)).body.data;
    await sa.delete(`/admin/agent-presets/${tmp.id}`).expect(204);
  });
});

describe('ADM-08 CMS — announcements reach the merchant app and the public site (tester report 2026-10-21 UX-005)', () => {
  it('banner for the targeted workspaces (dismissible, per user), public site for « web » + everyone, notification opens it; other targets stay out', async () => {
    const sa = await asPlatform(app);
    const owner = await asOwner(app);
    const make = async (target: Record<string, unknown>, channels: string[]) => {
      const key = `ux005-${randomUUID().slice(0, 8)}`;
      createdCms.push(key);
      const e = (await sa.post('/admin/cms', { key, type: 'announcement', target, channels, link: '/settings/billing', locales: { fr: { title: `Annonce ${key}`, body: 'Nouvelle grille\nDétails…' } } }).expect(201)).body.data;
      await sa.post(`/admin/cms/${e.id}/publish`, { fallbackToFr: true, reason: REASON }).expect(200);
      return e.id as string;
    };
    const forAll = await make({ scope: 'all' }, ['banner', 'web', 'in_app']);
    const elsewhere = await make({ workspaceIds: [randomUUID()] }, ['banner', 'in_app']);
    const notWeb = await make({ scope: 'all' }, ['in_app']);

    const mine = (await owner.get('/announcements').expect(200)).body.data.map((a: any) => a.id);
    expect(mine).toContain(forAll);
    expect(mine).not.toContain(elsewhere);
    expect(mine).not.toContain(notWeb); // no banner channel
    const one = (await owner.get(`/announcements/${forAll}?lang=en`).expect(200)).body.data;
    expect(one).toMatchObject({ title: expect.stringContaining('Annonce'), link: '/settings/billing', state: 'live', locale: 'fr', fallback: true, dismissed: false });
    await owner.get(`/announcements/${elsewhere}`).expect(404);

    // the publication notification of the owner opens the announcement
    await drainAll(app, ['notification']);
    const n = (await owner.get('/notifications').expect(200)).body.data.find((x: any) => x.type === 'platform_announcement' && x.deepLink?.web?.includes(forAll));
    expect(n?.deepLink.web).toBe(`/notifications?announcement=${forAll}`);

    await owner.post(`/announcements/${forAll}/dismiss`).expect(204);
    await owner.post(`/announcements/${forAll}/dismiss`).expect(204);
    expect((await owner.get('/announcements').expect(200)).body.data.map((a: any) => a.id)).not.toContain(forAll);
    expect((await owner.get(`/announcements/${forAll}`).expect(200)).body.data.dismissed).toBe(true);

    const site = (await pub(app).get('/api/v1/cms/announcements?lang=fr').expect(200)).body.data.map((a: any) => a.id);
    expect(site).toContain(forAll);
    expect(site).not.toContain(elsewhere);

    // withdrawn ⇒ out of the banner and the site; the notification still opens it with the reason
    await sa.post(`/admin/cms/${forAll}/unpublish`, { reason: REASON }).expect(200);
    expect((await pub(app).get('/api/v1/cms/announcements').expect(200)).body.data.map((a: any) => a.id)).not.toContain(forAll);
    expect((await owner.get(`/announcements/${forAll}`).expect(200)).body.data.state).toBe('withdrawn');
  });
});

describe('ADM-08 CMS — a draft never takes the published text offline', () => {
  it('« Enregistrer le brouillon » on a published page keeps the last published text in every locale until the next publication; announcements too', async () => {
    const sa = await asPlatform(app);
    const make = async (type: string, extra: Record<string, unknown> = {}) => {
      const key = `live-${type}-${randomUUID().slice(0, 8)}`;
      createdCms.push(key);
      const e = (await sa.post('/admin/cms', { key, type, ...extra, locales: { fr: { title: 'Texte en ligne', body: 'Corps en ligne' }, ar: { title: 'نص منشور', body: 'متن' } } }).expect(201)).body.data;
      await sa.post(`/admin/cms/${e.id}/publish`, { fallbackToFr: true, reason: REASON }).expect(200);
      return e as { id: string; key: string };
    };
    const legal = await make('legal');
    const page = (locale = 'fr') => pub(app).get(`/api/v1/cms/${legal.key}?lang=${locale}`);
    expect((await page().expect(200)).body.data).toMatchObject({ title: 'Texte en ligne' });
    const draft = (await sa.put(`/admin/cms/${legal.id}/locales/fr`, { title: 'Texte brouillon', body: 'Corps brouillon' }).expect(200)).body.data;
    expect(draft.status).toBe('published');
    expect(draft.actions.find((a: any) => a.key === 'publish')).toMatchObject({ enabled: true });
    expect((await page().expect(200)).body.data).toMatchObject({ title: 'Texte en ligne' });
    expect((await page('ar').expect(200)).body.data).toMatchObject({ title: 'نص منشور' });
    // a second draft keeps the same live text; the publication replaces it
    await sa.put(`/admin/cms/${legal.id}/locales/fr`, { title: 'Texte final', body: 'Corps final' }).expect(200);
    expect((await page().expect(200)).body.data).toMatchObject({ title: 'Texte en ligne' });
    await sa.post(`/admin/cms/${legal.id}/publish`, { fallbackToFr: true, reason: REASON }).expect(200);
    expect((await page().expect(200)).body.data).toMatchObject({ title: 'Texte final' });

    const ann = await make('announcement', { target: { scope: 'all' }, channels: ['banner', 'web', 'in_app'] });
    const owner = await asOwner(app);
    await sa.put(`/admin/cms/${ann.id}/locales/fr`, { title: 'Annonce brouillon', body: 'x' }).expect(200);
    expect((await owner.get('/announcements').expect(200)).body.data.find((a: any) => a.id === ann.id)).toMatchObject({ title: 'Texte en ligne' });
    expect((await pub(app).get('/api/v1/cms/announcements?lang=fr').expect(200)).body.data.find((a: any) => a.id === ann.id)).toMatchObject({ title: 'Texte en ligne' });
  });

  it('the publication notification carries the title of each locale and shows the one of the reader', async () => {
    const sa = await asPlatform(app);
    const owner = await asOwner(app);
    const key = `titles-${randomUUID().slice(0, 8)}`;
    createdCms.push(key);
    const e = (await sa.post('/admin/cms', { key, type: 'announcement', target: { scope: 'all' }, channels: ['in_app'], locales: { fr: { title: 'Titre FR', body: 'b' }, ar: { title: 'عنوان', body: 'م' }, en: { title: 'Title EN', body: 'b' } } }).expect(201)).body.data;
    await sa.post(`/admin/cms/${e.id}/publish`, { reason: REASON }).expect(200);
    await drainAll(app, ['notification']);
    const shown = async (lang: string) => JSON.stringify((await owner.get('/notifications').set('Accept-Language', lang).expect(200)).body.data.find((x: any) => x.deepLink?.web?.includes(e.id)));
    expect(await shown('fr')).toContain('Titre FR');
    expect(await shown('ar')).toContain('عنوان');
    expect(await shown('en')).toContain('Title EN');
  });
});

describe('ADM-08 CMS', () => {
  // fix 22/12 (workflow case CMS-006): an announcement published for « in-app + bandeau » still sent an e-mail
  it('channels of an announcement are a ceiling: e-mail not ticked ⇒ no e-mail whatever the owner accepts; ticked ⇒ the owner’s preference still decides', async () => {
    const sa = await asPlatform(app);
    const [accepts, refuses] = [await asOwner(app), await asOwner(app)];
    const emailOf = async (userId: string) => (await db.user.findUniqueOrThrow({ where: { id: userId } })).email;
    // `refuses` turned the e-mail of platform announcements off; `accepts` has no stored preference (default on)
    await refuses.put('/notification-preferences', { preferences: [{ type: 'platform_announcement', email: false }] }).expect(200);
    const publish = async (channels: string[]) => {
      const key = `chan-${randomUUID().slice(0, 8)}`;
      createdCms.push(key);
      const e = (await sa.post('/admin/cms', { key, type: 'announcement', target: { workspaceIds: [accepts.workspaceId, refuses.workspaceId] }, channels, locales: { fr: { title: `Annonce ${key}`, body: 'b' } } }).expect(201)).body.data;
      await sa.post(`/admin/cms/${e.id}/publish`, { fallbackToFr: true, reason: REASON }).expect(200);
      await drainAll(app, ['notification']);
      const mails = async (a: typeof accepts) => (await mailsTo(app, await emailOf(a.userId), 'notification')).filter((m) => m.subject.includes(key) || m.html.includes(key)).length;
      const bell = async (a: typeof accepts) => ((await a.get('/notifications').expect(200)).body.data as any[]).filter((x) => x.type === 'platform_announcement' && x.deepLink?.web?.includes(e.id)).length;
      return { accepts: { mails: await mails(accepts), bell: await bell(accepts) }, refuses: { mails: await mails(refuses), bell: await bell(refuses) } };
    };
    // e-mail NOT ticked: the bell notification is there, no e-mail for anyone
    expect(await publish(['in_app', 'banner'])).toEqual({ accepts: { mails: 0, bell: 1 }, refuses: { mails: 0, bell: 1 } });
    // e-mail ticked: sent to the owner who accepts it, never to the one who turned it off
    expect(await publish(['in_app', 'banner', 'email'])).toEqual({ accepts: { mails: 1, bell: 1 }, refuses: { mails: 0, bell: 1 } });
    // no channel stored at all (entries older than the boxes): as before, the preference alone decides
    expect(await publish([])).toEqual({ accepts: { mails: 1, bell: 1 }, refuses: { mails: 0, bell: 1 } });
  });

  it('create (slug rules), locales, publish blocked CMS_LOCALE_MISSING unless fallback, versions, schedule ⇒ sched-cms-publish, unpublish, preview link, AI translation job; counts per type', async () => {
    const sa = await asPlatform(app);
    expect((await sa.post('/admin/cms', { key: 'Bad slug!', type: 'announcement' }).expect(422)).body.error.code).toBe('CMS_SLUG_INVALID');
    const key = `credits-2026-${randomUUID().slice(0, 4)}`;
    createdCms.push(key);
    const e = (await sa.post('/admin/cms', { key, type: 'announcement', target: { scope: 'all' }, channels: ['banner', 'email'], locales: { fr: { title: 'Nouvelle grille', body: 'À partir du 1er novembre…' } } }).expect(201)).body.data;
    expect(e.locales.map((l: any) => [l.locale, l.status])).toEqual([['fr', 'draft'], ['ar', 'missing'], ['en', 'missing']]);
    expect((await sa.post('/admin/cms', { key, type: 'help' }).expect(409)).body.error.code).toBe('CMS_SLUG_TAKEN');
    expect((await sa.post(`/admin/cms/${e.id}/publish`, {}).expect(422)).body.error).toMatchObject({ code: 'CMS_LOCALE_MISSING', params: { locales: 'ar, en' } });
    await sa.put(`/admin/cms/${e.id}/locales/ar`, { title: 'شبكة جديدة', body: 'ابتداءً من 1 نوفمبر' }).expect(200);
    await sa.put(`/admin/cms/${e.id}/locales/xx`, { title: 'x', body: 'y' }).expect(404);
    const owner = await asOwner(app);
    // journey J13r (J13-4): a publication needs its reason
    expect((await sa.post(`/admin/cms/${e.id}/publish`, { fallbackToFr: true }).expect(422)).body.error).toMatchObject({ code: 'ADMIN_REASON_REQUIRED', fields: { reason: 'validation.length' } });
    const pub = (await sa.post(`/admin/cms/${e.id}/publish`, { fallbackToFr: true, reason: REASON }).expect(200)).body.data;
    expect(pub).toMatchObject({ status: 'published', currentVersion: 1 });
    expect(pub.locales.find((l: any) => l.locale === 'en')).toMatchObject({ status: 'missing', fallbackToFr: true });
    await drainAll(app, ['notification']);
    expect(await db.notification.count({ where: { workspaceId: owner.workspaceId, type: 'platform_announcement' } })).toBe(1);
    expect((await sa.get(`/admin/cms/${e.id}/versions`).expect(200)).body.data[0]).toMatchObject({ version: 1 });
    // journeys 16/11 J13-4: the unpublish asks a reason (≥ 10 chars) and logs it — the body was dropped
    expect((await sa.post(`/admin/cms/${e.id}/unpublish`, {}).expect(422)).body.error).toMatchObject({ code: 'ADMIN_REASON_REQUIRED', fields: { reason: 'validation.length' } });
    expect((await sa.post(`/admin/cms/${e.id}/unpublish`, { reason: REASON }).expect(200)).body.data.status).toBe('draft');
    expect((await lastAudit('cms.unpublish', e.id))!.reason).toBe(REASON);
    await sa.post(`/admin/cms/${e.id}/schedule`, { startsAt: new Date(Date.now() - 1000).toISOString() }).expect(422);
    const sch = (await sa.post(`/admin/cms/${e.id}/schedule`, { startsAt: new Date(Date.now() + 3600_000).toISOString() }).expect(200)).body.data;
    expect(sch.status).toBe('scheduled');
    expect(await app.app.get(CmsAdminService).publishDue(new Date(Date.now() + 2 * 3600_000))).toBe(1);
    expect((await sa.get(`/admin/cms/${e.id}`).expect(200)).body.data).toMatchObject({ status: 'published', currentVersion: 2 });
    // tester report 22/10 UX-025: an announcement has no public page — no signed link; tester log 26/10 UX-035: its row still
    // offers « Aperçu », shown in the admin as the clients see it (banner, notification, public site)
    expect((await sa.get(`/admin/cms/${e.id}`).expect(200)).body.data.actions).toEqual(expect.arrayContaining([{ key: 'preview', enabled: true }]));
    await sa.get(`/admin/cms/${e.id}/preview-link`).expect(404);
    const mail = (await sa.post('/admin/cms', { key: `mail-${Date.now()}`, type: 'email', locales: { fr: { title: 'Bienvenue', body: 'Bonjour' } } }).expect(201)).body.data;
    expect(mail.actions.map((x: any) => x.key)).not.toContain('preview');
    const legal = (await sa.post('/admin/cms', { key: `cgu-${Date.now()}`, type: 'legal', locales: { fr: { title: 'CGU', body: 'Conditions' } } }).expect(201)).body.data;
    expect(legal.actions.map((x: any) => x.key)).toContain('preview');
    const link = (await sa.get(`/admin/cms/${legal.id}/preview-link`).expect(200)).body.data;
    expect(link.url).toContain(`/legal/${legal.key}?preview=`);
    // tester report 22/10 UX-026: a link to a page that does not exist is refused; an app page or an https address is kept
    expect((await sa.patch(`/admin/cms/${e.id}`, { link: '/billing' }).expect(422)).body.error.fields).toEqual({ link: 'validation.announcementLink' });
    await sa.patch(`/admin/cms/${e.id}`, { link: 'https://djaber.ai/nouveautes' }).expect(200);
    await sa.patch(`/admin/cms/${e.id}`, { link: '/settings/billing' }).expect(200);
    const job = (await sa.post(`/admin/cms/${e.id}/translate`, { to: ['en'] }).expect(202)).body.data;
    await drainAll(app, ['job']);
    expect((await sa.get(`/admin/jobs/${job.jobId}`).expect(200)).body.data).toMatchObject({ status: 'done', result: { locales: ['en'] } });
    const en = (await sa.get(`/admin/cms/${e.id}`).expect(200)).body.data.locales.find((l: any) => l.locale === 'en');
    expect(en).toMatchObject({ status: 'draft', title: expect.stringContaining('Nouvelle grille') });
    // QA 21/12 (point 32a): the answer is one validated JSON object per language — an answer that does not validate fails the
    // job with its reason and leaves the entry as it was, even the language whose answer was fine
    const answer = jest.spyOn(app.app.get(CmsAdminService) as any, 'translationAnswer');
    try {
      const stored = async () => (await sa.get(`/admin/cms/${e.id}`).expect(200)).body.data.locales;
      const before = await stored();
      const failed = async (to: string[]) => {
        const j = (await sa.post(`/admin/cms/${e.id}/translate`, { to }).expect(202)).body.data;
        await drainAll(app, ['job']);
        return (await sa.get(`/admin/jobs/${j.jobId}`).expect(200)).body.data;
      };
      // 26/10: the model's reasoning as free text (it became the English title)
      answer.mockResolvedValueOnce({ text: JSON.stringify({ locale: 'ar', title: 'شبكة جديدة للأسعار', body: 'ابتداءً من 1 نوفمبر…' }), live: false }).mockResolvedValueOnce({ text: 'The user wants the title in English. "Nouvelle grille" is "New grid".', live: false });
      expect(await failed(['ar', 'en'])).toMatchObject({ status: 'failed', error: { code: 'VALIDATION_ERROR', details: { reason: 'translation_invalid', locale: 'en', why: 'no_json' } } });
      expect(await stored()).toEqual(before);
      // a title over the 300 characters of the manual input
      answer.mockResolvedValueOnce({ text: JSON.stringify({ locale: 'en', title: `Let me think. ${'New grid. '.repeat(40)}`, body: 'From 1 November…' }), live: false });
      expect(await failed(['en'])).toMatchObject({ status: 'failed', error: { code: 'VALIDATION_ERROR', details: { reason: 'translation_invalid', locale: 'en', why: 'title' } } });
      // the fields of another language
      answer.mockResolvedValueOnce({ text: JSON.stringify({ locale: 'ar', title: 'New grid', body: 'From 1 November…' }), live: false });
      expect((await failed(['en'])).error.details).toMatchObject({ why: 'locale' });
      expect(await stored()).toEqual(before);
      // a valid answer is stored as a draft, title and body from the object
      answer.mockResolvedValueOnce({ text: `\`\`\`json\n${JSON.stringify({ locale: 'en', title: ' New grid ', body: 'From 1 November…' })}\n\`\`\``, live: false });
      expect(await failed(['en'])).toMatchObject({ status: 'done', error: null, result: { locales: ['en'] } });
      expect((await stored()).find((l: any) => l.locale === 'en')).toMatchObject({ status: 'draft', title: 'New grid', body: 'From 1 November…' });
    } finally {
      answer.mockRestore();
    }
    const list = (await sa.get('/admin/cms?type=announcement&missingLocale=en&pageSize=100').expect(200)).body;
    expect(list.meta.counts.announcement).toBeGreaterThanOrEqual(1);
    expect(list.data.map((x: any) => x.id)).not.toContain(e.id);
    expect((await (await asPlatform(app, 'moderator')).patch(`/admin/cms/${e.id}`, { sortOrder: 1 }).expect(403)).body.error.code).toBe('FORBIDDEN');
    await sa.get(`/admin/cms/${randomUUID()}`).expect(404);
    expect(await lastAudit('cms.publish', e.id)).toBeTruthy();
  });
});

describe('ADM-09 audit · ADM-17 viewers · ADM-01 overview', () => {
  it('AT-AUD-01 viewer opens a conversation ⇒ viewer.open with reason, phone masked; unmask support 403, super admin ⇒ unmasked + viewer.unmask; audit export CSV signed (SHA-256 header matches) and itself logged', async () => {
    const owner = await asOwner(app);
    const ch = await db.channel.create({ data: { workspaceId: owner.workspaceId, platform: 'facebook', externalId: `v${Date.now()}`, name: 'Page', status: 'active', connectedById: owner.userId } });
    const client = await db.client.create({ data: { workspaceId: owner.workspaceId, name: 'Mehdi Hadj', phone: '0661987654', addresses: { create: [{ wilayaId: 16, address: 'cité 500 logements bâtiment 2' }] } } });
    const conv = await db.conversation.create({ data: { workspaceId: owner.workspaceId, channelId: ch.id, externalSenderId: `s${Date.now()}`, clientId: client.id, status: 'active', lastMessageAt: new Date(), lastMessagePreview: 'mon numéro 0661987654' } });
    await db.message.create({ data: { workspaceId: owner.workspaceId, conversationId: conv.id, direction: 'in', type: 'text', author: 'customer', text: 'Appelez-moi au 0661987654, Mehdi Hadj, cité 500 logements bâtiment 2, Bab Ezzouar', sentAt: new Date() } });
    const support = await asPlatform(app, 'support');
    const rows = (await support.get(`/admin/conversations?workspaceId=${owner.workspaceId}`).expect(200)).body.data;
    expect(rows[0]).toMatchObject({ id: conv.id, customer: { name: 'Mehdi H.', phone: '06•• •• •• 54' } });
    expect(rows[0].lastMessagePreview).not.toContain('0661987654');
    await support.get(`/admin/conversations/${conv.id}`).expect(422);
    expect((await support.get(`/admin/conversations/${conv.id}?reason=court`).expect(422)).body.error.code).toBe('ADMIN_REASON_REQUIRED');
    const reason = 'Signalement #88 : vérifier la réponse IA';
    const opened = (await support.get(`/admin/conversations/${conv.id}?reason=${encodeURIComponent(reason)}`).expect(200)).body.data;
    expect(opened.masked).toBe(true);
    expect(opened.messages[0].text).not.toContain('0661987654');
    // UX-117: name and street inside the messages too; the commune stays
    expect(opened.messages[0].text).toContain('Mehdi H., ••••, Bab Ezzouar');
    expect((await lastAudit('viewer.open', conv.id))).toMatchObject({ reason, actorId: support.userId, workspaceId: owner.workspaceId });
    expect((await support.post(`/admin/conversations/${conv.id}/unmask`, { reason }).expect(403)).body.error.code).toBe('FORBIDDEN');
    const sa = await asPlatform(app);
    const un = (await sa.post(`/admin/conversations/${conv.id}/unmask`, { reason }).expect(200)).body.data;
    expect(un).toMatchObject({ masked: false, customer: { name: 'Mehdi Hadj', phone: '0661987654' } });
    expect(un.messages[0].text).toContain('0661987654');
    expect(await lastAudit('viewer.unmask', conv.id)).toMatchObject({ reason, actorId: sa.userId });
    await sa.get(`/admin/conversations/${randomUUID()}?reason=${encodeURIComponent(reason)}`).expect(404);
    // products viewer
    const prod = await db.product.create({ data: { workspaceId: owner.workspaceId, sku: `V-${randomUUID().slice(0, 6)}`, name: 'Parfum Oud', price: 4500, moderationStatus: 'approved' } });
    expect((await support.get(`/admin/products?workspaceId=${owner.workspaceId}`).expect(200)).body.data[0]).toMatchObject({ id: prod.id, moderationStatus: 'approved', aiStatus: 'proposed' });
    // UX-118: every open is logged with a reason, products too
    expect((await support.get(`/admin/products/${prod.id}`).expect(422)).body.error.code).toBe('ADMIN_REASON_REQUIRED');
    expect((await support.get(`/admin/products/${prod.id}?reason=${encodeURIComponent(reason)}`).expect(200)).body.data).toMatchObject({ id: prod.id, variants: [], images: [] });
    expect(await lastAudit('viewer.open', prod.id)).toMatchObject({ reason });
    // journey J13r-8: a new product still pending is EXCLU (the AI does not offer it); a variant product shows its range
    const pending = await db.product.create({ data: { workspaceId: owner.workspaceId, sku: `V-${randomUUID().slice(0, 6)}`, name: 'Coque silicone', price: 2200, moderationStatus: 'pending' } });
    await db.productVariant.createMany({ data: [{ workspaceId: owner.workspaceId, productId: pending.id, name: 'S', price: 1650 }, { workspaceId: owner.workspaceId, productId: pending.id, name: 'L', price: 2090 }] });
    const productRows = (await support.get(`/admin/products?workspaceId=${owner.workspaceId}&pageSize=100`).expect(200)).body.data;
    expect(productRows.find((r: any) => r.id === pending.id)).toMatchObject({ aiStatus: 'excluded', priceRange: { min: 1650, max: 2090 } });
    expect(productRows.find((r: any) => r.id === prod.id)).toMatchObject({ aiStatus: 'proposed', priceRange: null });

    // audit list filters + detail
    const audit = (await sa.get(`/admin/audit-logs?workspaceId=${owner.workspaceId}&action=viewer.open`).expect(200)).body.data;
    expect(audit.length).toBeGreaterThanOrEqual(2);
    expect(audit[0]).toMatchObject({ action: 'viewer.open', target: { workspace: { id: owner.workspaceId } }, actor: { type: 'admin' } });
    expect((await sa.get(`/admin/audit-logs/${audit[0].id}`).expect(200)).body.data.id).toBe(audit[0].id);
    // journey J13r-10 / J13-6: a stored reason token is read in words; a merchant record is named, never « Supplier 01a1… »
    const supplier = await db.supplier.create({ data: { workspaceId: owner.workspaceId, name: 'Fournisseur QA J13r' } });
    const stored = await db.auditLog.create({ data: { workspaceId: owner.workspaceId, actorType: 'user', action: 'supplier.update', entity: 'Supplier', entityId: supplier.id, reason: '§sales.cancel.reason.entry_error' } });
    const storedRow = (await sa.get(`/admin/audit-logs/${stored.id}`).set('Accept-Language', 'fr').expect(200)).body.data;
    expect(storedRow.reason).toBe('Erreur de saisie');
    expect(storedRow.target.label).toContain('Fournisseur QA J13r');
    // full-test 15/11 ADMIN-14: the « Action » filter lists every slug present in the log
    expect((await sa.get('/admin/audit-logs/actions').expect(200)).body.data).toContain('viewer.open');
    await sa.get(`/admin/audit-logs?impersonation=nope`).expect(422);
    expect((await sa.get('/admin/audit-logs?impersonation=only&pageSize=100').expect(200)).body.data.every((r: any) => r.context.impersonationSessionId)).toBe(true);
    // export (super_admin + finance); support 403
    expect((await support.post('/admin/audit-logs/export', { format: 'csv_signed', from: '2026-01-01', to: '2030-12-31' }).expect(403)).body.error.code).toBe('FORBIDDEN');
    const fin = await asPlatform(app, 'finance');
    const job = (await fin.post('/admin/audit-logs/export', { format: 'csv_signed', from: '2026-01-01', to: '2030-12-31', workspaceId: owner.workspaceId }).expect(202)).body.data;
    expect(await lastAudit('audit.export', job.jobId)).toMatchObject({ actorId: fin.userId });
    await drainAll(app, ['job']);
    const done = (await fin.get(`/admin/jobs/${job.jobId}`).expect(200)).body.data;
    expect(done).toMatchObject({ status: 'done', result: { format: 'csv_signed', rows: expect.any(Number) } });
    const up = await db.job.findUniqueOrThrow({ where: { id: job.jobId }, include: { resultUpload: true } });
    const file = await app.app.get(StorageService).get(up.resultUpload!.storageKey);
    const text = file.body.toString('utf8');
    const [first, ...rest] = text.split('\n');
    const hash = createHash('sha256').update(rest.join('\n')).digest('hex');
    expect(first).toBe(`# sha256=${hash}`);
    expect(done.result.sha256).toBe(hash);
    expect(rest.join('\n')).toContain('viewer.open');

    // journeys 16/11 J13-1: the export holds the list's filters (action, target type, search) — not the whole period
    const range = 'from=2026-01-01&to=2030-12-31';
    const listed = (await sa.get(`/admin/audit-logs?workspaceId=${owner.workspaceId}&action=viewer.open&entity=product&q=viewer&${range}&pageSize=100`).expect(200)).body;
    expect(listed.meta.total).toBeGreaterThan(0);
    // the « Type de cible » slug (product) matches the stored model name (Product); J13-6: a readable target with its shop
    expect(listed.data.every((r: any) => r.action === 'viewer.open' && r.target.entity === 'Product')).toBe(true);
    expect(listed.data.find((r: any) => r.target.id === prod.id).target.label).toMatch(/^Produit · Parfum Oud — /);
    const filtered = (await fin.post('/admin/audit-logs/export', { format: 'json', from: '2026-01-01', to: '2030-12-31', workspaceId: owner.workspaceId, action: ['viewer.open'], entity: ['product'], q: 'viewer' }).expect(202)).body.data;
    await drainAll(app, ['job']);
    const fj = await db.job.findUniqueOrThrow({ where: { id: filtered.jobId }, include: { resultUpload: true } });
    const json = JSON.parse((await app.app.get(StorageService).get(fj.resultUpload!.storageKey)).body.toString('utf8'));
    expect(json.count).toBe(listed.meta.total);
    expect(json.entries.every((e: any) => e.action === 'viewer.open' && e.target.entity === 'Product')).toBe(true);
    await fin.post('/admin/audit-logs/export', { format: 'json', from: '2026-01-01', to: '2030-12-31', entity: ['x'.repeat(61)] }).expect(422);
  });

  it('ADM-01 overview KPIs + series + platform totals rollup (sched-daily-stats step) + alerts (forced failover ⇒ ai_error_rate)', async () => {
    const sa = await asPlatform(app, 'read');
    const n = await app.app.get(AdminOverviewService).rollupPlatform();
    expect(n).toBe(8);
    expect(await db.platformDailyStat.count()).toBeGreaterThanOrEqual(8);
    const o = (await sa.get('/admin/analytics?period=7d').expect(200)).body.data;
    expect(o.series).toHaveLength(7);
    expect(o.kpis.workspaces.active).toBeGreaterThan(0);
    expect(o.kpis.mrr).toMatchObject({ amount: expect.any(Number), byPlan: expect.any(Array) });
    expect(o.series[6].signups).toBeGreaterThan(0); // today, live (test users)
    // tester report 22/10 UX-007: the shops of the period and how many connected a page (activation rate)
    expect(o.cohort.created).toBeGreaterThan(0);
    expect(o.cohort.activated).toBeLessThanOrEqual(o.cohort.created);
    // workflow test 22/12 (admin-core): ADM-01 « users » = the chart's sign-ups, the trials of a plan said apart, the trials total, « Suspension proposée »
    expect(o.kpis.users.total).toBeGreaterThan(0);
    expect(o.kpis.users.newInPeriod).toBe(o.series.reduce((s: number, d: { signups: number }) => s + d.signups, 0));
    for (const p of o.kpis.mrr.byPlan) expect(p.trial).toBeLessThanOrEqual(p.count);
    expect(o.trialsExpiringTotal).toBeGreaterThanOrEqual(o.trialsExpiring.length);
    expect(Array.isArray(o.suspensionProposed)).toBe(true);
    await sa.get('/admin/analytics?period=1y').expect(422);
    const route = await db.aiRoute.findUniqueOrThrow({ where: { capability: 'text' } });
    if (route.fallbackModelId) {
      await db.aiRoute.update({ where: { id: route.id }, data: { failoverActive: true, failoverSince: new Date() } });
      const alerts = (await sa.get('/admin/alerts').expect(200)).body.data;
      expect(alerts[0]).toMatchObject({ code: 'ai_error_rate', severity: 'critical', link: '/admin/ai' });
      await db.aiRoute.update({ where: { id: route.id }, data: { failoverActive: false, failoverSince: null } });
    }
    // overview alert links open screens that read them: moderation "urgent" tab (MOD_SPEC tabs), not `?priority=`
    const ws = await db.workspace.findFirstOrThrow({ select: { id: true } });
    const late = await db.moderationItem.create({ data: { workspaceId: ws.id, type: 'agent_prompt', snapshot: {}, slaDueAt: new Date(Date.now() - 3_600_000) } });
    const withSla = (await sa.get('/admin/alerts').expect(200)).body.data;
    expect(withSla).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'moderation_sla', link: '/admin/moderation?tab=urgent' })]));
    await db.moderationItem.delete({ where: { id: late.id } });
  });

  it('journey J13v-2: one margin basis — cost of the charged runs vs charged credits, free runs apart; stored days of the old definition recomputed', async () => {
    const sa = await asPlatform(app, 'read');
    const owner = await asOwner(app);
    const model = await db.aiModel.findFirstOrThrow({ where: { inputPricePerM: { gt: 0 } }, include: { provider: true } });
    const base = (await sa.get('/admin/analytics?period=7d').expect(200)).body.data.kpis.credits;
    // a playground run nobody pays for (1 M input tokens) and a charged reply
    const free = await db.aiRun.create({ data: { workspaceId: owner.workspaceId, kind: 'test', modelId: model.id, providerId: model.providerId, status: 'ok', inputTokens: 1_000_000, outputTokens: 0, creditsCharged: 0 } });
    const paid = await db.aiRun.create({ data: { workspaceId: owner.workspaceId, kind: 'reply', modelId: model.id, providerId: model.providerId, status: 'ok', inputTokens: 1000, outputTokens: 100, creditsCharged: 1 } });
    const after = (await sa.get('/admin/analytics?period=7d').expect(200)).body.data.kpis.credits;
    // the free run is shown apart, never in the margin's cost; the charged reply is in the margin's cost
    expect(after.unchargedCostUsd - base.unchargedCostUsd).toBeCloseTo(Number(model.inputPricePerM), 1);
    expect(after.aiCostUsd - base.aiCostUsd).toBeLessThan(0.05);
    // a stored day of the old definition (admin removals counted as consumption, no charged-run cost) is recomputed once read
    const day = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
    const at = new Date(`${day}T00:00:00Z`);
    const old = { signups: 0, workspacesCreated: 0, activations: 0, churned: 0, activeWorkspaces: 1, suspended: 0, mrr: 0, creditsConsumed: 3000, aiCostUsd: 50, conversations: 0, aiReplies: 0, byModel: [] };
    await db.platformDailyStat.upsert({ where: { day: at }, create: { day: at, metrics: old }, update: { metrics: old } });
    await sa.get('/admin/analytics?period=7d').expect(200);
    const stored = (await db.platformDailyStat.findUniqueOrThrow({ where: { day: at } })).metrics as Record<string, unknown>;
    expect(stored).toMatchObject({ v: 2, activeWorkspaces: 1 });
    expect(stored.creditsConsumed).not.toBe(3000);
    // the worker recompute is idempotent: nothing left to recompute
    const n = await app.app.get(AdminOverviewService).rollupPlatform();
    expect(n).toBe(8);
    await db.aiRun.deleteMany({ where: { id: { in: [free.id, paid.id] } } });
  });
});
