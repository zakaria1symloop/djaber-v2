// Client row 89 (02/12): « لا لا نلغي الطلبية ديالي » after the recap ⇒ « أما طلباتك السابقة (CMD-1026 وCMD-1025 وغيرها)، قولي رقم الطلبية اللي تحب
// نلغيها » — refusing a recap that waits drops only that recap: nothing is placed yet, no older order is proposed, a later « oui » confirms
// nothing and the conversation's cart is closed.
import { prisma } from '@djaber/db';
import { AiRunService, type TurnRequest } from './ai-run.service';
import { FakeAiGateway } from './provider/fake-ai.gateway';
import { buildGuardFacts } from './reply-guard';
import type { RoutedModel } from './routing.service';
import { orderRecapText, pendingRecap, recapDroppedText, yesAfterDropText } from './tools/order-confirmation-text';
import { hasDraft, latestRecap, placedOrderNamed, recapPending, recapRefused, recapYesArgs, type OrderCallHistory } from './tools/order-confirmation';
import { TOOL_DEFS, ToolRegistry, type ToolRunContext } from './tools/tool-registry';

afterEach(() => jest.restoreAllMocks());

const model = { id: 'm1', providerId: 'p1', supportsTools: true, inputPricePerM: 1, outputPricePerM: 5, label: 'Haiku', ref: { provider: 'anthropic', modelId: 'claude-haiku-5-5' } } as unknown as RoutedModel;
const routing = {
  call: async <T>(_c: unknown, fn: (m: RoutedModel, t: number) => Promise<T>) => ({ value: await fn(model, 20_000), model, usedFallback: false }),
  route: async () => ({ capability: 'text', primary: model, fallback: null, failoverActive: false }),
};
const AGENT = { id: 'a', humanHandoffRules: '', handoffKeywords: [], orderFields: [], maxQtyPerOrder: null, maxAmountPerOrder: null, sellAllProducts: true } as never;
const recapResult = (replacesOrder: string | null = null) => ({
  ok: false,
  error: { code: 'CONFIRMATION_REQUIRED', draft: 'd1', core: 'c1' },
  recap: { items: [{ name: 'T-shirt coton Bio', variant: null, quantity: 1, unitPrice: 1800 }], subtotal: 1800, deliveryFee: 400, total: 2200, clientName: 'Lella Seba', clientPhone: '0661234567', wilaya: 'Alger', communeName: 'Bab Ezzouar', address: 'cité 200, bt 4', isStopdesk: false, ...(replacesOrder ? { replaces: replacesOrder } : {}) },
  recapToShow: true,
  draftOrder: { clientName: 'Lella Seba', clientPhone: '0661234567', secondPhone: null, wilayaId: 16, communeName: 'Bab Ezzouar', address: 'cité 200, bt 4', isStopdesk: false, stopdeskId: null, notes: null, items: [{ productId: 'p1', variantId: null, quantity: 1 }], replacesOrder },
});
const ago = (min: number) => new Date(Date.now() - min * 60_000);
const HISTORY: OrderCallHistory = [{ name: 'create_order', result: recapResult(), at: ago(3) }];
const recapMessage = (lang: string) => orderRecapText(pendingRecap([{ name: 'create_order', result: recapResult() }])!, lang);

const turnOf = async (said: string, lang: 'fr' | 'ar' | 'arabizi' | 'en', o: { lastAi?: string; orderHistory?: OrderCallHistory; answers?: Parameters<FakeAiGateway['script']>[1][]; conversationId?: string | null; dryRun?: boolean } = {}) => {
  const gateway = new FakeAiGateway();
  gateway.script('reply', ...(o.answers ?? [{ reply: 'أما طلباتك السابقة (CMD-1026 وCMD-1025 وغيرها)، قولي رقم الطلبية اللي تحب نلغيها', intent: 'TRACKING' }]));
  const registry = Object.create(ToolRegistry.prototype) as ToolRegistry;
  const execute = jest.fn((name: string, args: Record<string, unknown>, ctx: ToolRunContext) => registry.execute(name, args, ctx));
  const defs = (['search_products', 'create_order', 'cancel_order', 'lookup_order', 'handoff_to_human'] as const).map((d) => TOOL_DEFS[d]);
  const tools = { defsFor: async () => defs, execute, forcedHandoff: () => null, soldProductNamed: async () => null } as unknown as ToolRegistry;
  const lastAi = o.lastAi ?? recapMessage(lang);
  const req: TurnRequest = {
    runId: 'r',
    prompt: { system: 'S', messages: [{ role: 'user', content: 'نحب T-shirt' }, { role: 'assistant', content: lastAi }, { role: 'user', content: said }] } as never,
    toolCtx: { workspaceId: 'w', agent: AGENT, conversationId: o.conversationId ?? null, clientId: 'cl', channelId: null, runId: 'r', dryRun: o.dryRun ?? true, customerText: said, customerHistory: `نحب T-shirt\n0661234567 Alger cité 200\n${said}`, orderHistory: o.orderHistory ?? HISTORY, ordering: true },
    temperature: 0.5,
    maxTokens: 500,
    deadline: Date.now() + 30_000,
    persist: false,
    guard: buildGuardFacts({ lang, products: [{ id: 'p1', name: 'T-shirt coton Bio', sku: 'S', price: 1800, oldPrice: null, hasVariants: false, variants: [], also: [], description: null, stock: 34, sellOutOfStock: false, imageUrl: null }] as never, shopTexts: [], freeDeliveryThreshold: null, agentName: null, shopName: 'S', customerText: said, answeredBefore: true, freshStart: false }),
  };
  const r = await new AiRunService(gateway, routing as never, tools, {} as never, {} as never, {} as never).turn(req);
  if (!r.ok) throw new Error('turn failed');
  return { r, execute, gateway };
};

describe('client row 89 — a refused recap is dropped, nothing else', () => {
  it('reproduction: « لا لا نلغي الطلبية ديالي » ⇒ no model call, no older order, nothing was ordered', async () => {
    const { r, gateway, execute } = await turnOf('لا لا نلغي الطلبية ديالي', 'ar');
    expect(gateway.calls).toHaveLength(0);
    expect(r.output.reply).toBe('ماشي مشكل، ما تطلب والو. واش تحب في بلاصتها؟');
    expect(r.output.reply).not.toMatch(/CMD|السابق/u);
    expect(execute.mock.calls.map((c) => c[0])).toEqual(['cancel_order']);
    expect(r.tools[0]!.result).toMatchObject({ ok: true, recapDropped: true, nothingOrdered: true });
    expect(r.tools[0]!.result).not.toHaveProperty('candidates');
  });

  it.each([
    ['non annulez', 'fr', 'D’accord, rien n’a été commandé. Que souhaitez-vous à la place ?'],
    ['Non je veux annuler ma commande', 'fr', 'D’accord, rien n’a été commandé. Que souhaitez-vous à la place ?'],
    ['annule la commande svp', 'fr', 'D’accord, rien n’a été commandé. Que souhaitez-vous à la place ?'],
    ['finalement non, laissez tomber', 'fr', 'D’accord, rien n’a été commandé. Que souhaitez-vous à la place ?'],
    ['non', 'fr', 'D’accord, rien n’a été commandé. Que souhaitez-vous à la place ?'],
    ['vous pouvez annuler ?', 'fr', 'D’accord, rien n’a été commandé. Que souhaitez-vous à la place ?'],
    ['lala nbatel la commande', 'arabizi', 'Machi mochkil, ma ttleb walou. Wach t7ebb f blasetha?'],
    ['nannuli la commande', 'arabizi', 'Machi mochkil, ma ttleb walou. Wach t7ebb f blasetha?'],
    ['ma n7ebch khlas', 'arabizi', 'Machi mochkil, ma ttleb walou. Wach t7ebb f blasetha?'],
    ['lla nelghi la commande ta3i', 'arabizi', 'Machi mochkil, ma ttleb walou. Wach t7ebb f blasetha?'],
    ['ألغي الطلب من فضلك', 'ar', 'ماشي مشكل، ما تطلب والو. واش تحب في بلاصتها؟'],
    ['لا ما نحبش', 'ar', 'ماشي مشكل، ما تطلب والو. واش تحب في بلاصتها؟'],
    ['نبطل الطلبية', 'ar', 'ماشي مشكل، ما تطلب والو. واش تحب في بلاصتها؟'],
    ['No, cancel my order please', 'en', 'No problem, nothing has been ordered. What would you like instead?'],
    ['never mind', 'en', 'No problem, nothing has been ordered. What would you like instead?'],
  ] as const)('« %s » (%s)', async (said, lang, text) => {
    const { r, gateway } = await turnOf(said, lang);
    expect(gateway.calls).toHaveLength(0);
    expect(r.output.reply).toBe(text);
  });

  it('a refusal with another request: the recap is dropped, the model answers the rest with no tool of an older order', async () => {
    const { r, gateway } = await turnOf('annule, je préfère voir les vestes', 'fr', { answers: [{ reply: 'D’accord, rien n’est commandé. Quelle veste vous plaît ?', intent: 'SALE' }] });
    expect(r.tools[0]!.result).toMatchObject({ recapDropped: true });
    expect(gateway.calls).toHaveLength(1);
    expect((gateway.calls[0]!.tools ?? []).map((t) => t.name)).not.toEqual(expect.arrayContaining(['cancel_order', 'lookup_order']));
    expect(r.output.reply).toContain('rien n’est commandé');
  });

  it('a recap that would replace a placed order: that order is said unchanged', async () => {
    const { r } = await turnOf('non annule', 'fr', { orderHistory: [{ name: 'create_order', result: recapResult('CMD-1030'), at: ago(2) }] });
    expect(r.output.reply).toBe('D’accord, rien n’a changé : votre commande CMD-1030 reste comme elle est. Que souhaitez-vous ?');
  });

  it('an order already placed is only meant when it is named', () => {
    for (const t of ['annule la commande CMD-1026', 'annulez la commande 1026', 'نلغي الطلبية CMD-1026', 'annule la commande déjà passée', 'annulez la commande que j’ai passée hier', 'nbatel la commande li fatet', 'نلغي الطلبية اللي فاتت', 'cancel my previous order']) {
      expect([t, placedOrderNamed(t)]).toEqual([t, true]);
      expect([t, recapRefused(t, { recapShownLast: true })]).toEqual([t, null]);
    }
    for (const t of ['annule ma commande', 'لا لا نلغي الطلبية ديالي', 'cancel my order']) expect([t, placedOrderNamed(t)]).toEqual([t, false]);
  });

  it('no refusal: a yes, a change, a question, « ne l’annulez pas », « الغد », « batel » (free), a no to a suggestion made after the recap', () => {
    for (const t of ['oui', 'non plutôt 2', 'changez l’adresse', 'elle est annulée ?', 'je peux annuler après ?', 'ne l’annulez pas', 'ما تلغيهاش', 'توصلني الغد', 'livraison batel ?', 'je veux pas la livraison à domicile', 'ch7al tawsil']) expect([t, recapRefused(t, { recapShownLast: true })]).toEqual([t, null]);
    for (const t of ['non merci', 'non', 'لا']) expect([t, recapRefused(t, { recapShownLast: false })]).toEqual([t, null]);
    // a cancellation stays one even when another message of the page came after the recap
    expect(recapRefused('annule ma commande', { recapShownLast: false })).toEqual({ only: true });
  });

  it('the dropped recap can no longer be confirmed, by the server or by a create_order of the model', () => {
    const dropped: OrderCallHistory = [...HISTORY, { name: 'cancel_order', result: { ok: true, recapDropped: true, nothingOrdered: true }, at: ago(2) }];
    expect(recapPending(HISTORY)).toBe(true);
    expect(recapPending(dropped)).toBe(false);
    expect(latestRecap(dropped)).toBeNull();
    expect(hasDraft(HISTORY, 'd1')).toBe(true);
    expect(hasDraft(dropped, 'd1')).toBe(false);
    expect(recapYesArgs(HISTORY, 'oui', true)).not.toBeNull();
    expect(recapYesArgs(dropped, 'oui', true)).toBeNull();
    // a recap shown after the refusal waits again
    const again: OrderCallHistory = [...dropped, { name: 'create_order', result: recapResult(), at: ago(1) }];
    expect(recapPending(again)).toBe(true);
    expect(hasDraft(again, 'd1')).toBe(true);
  });

  it('live: the cart of the conversation is closed (items 0); nothing is written in the playground', async () => {
    const raw = jest.spyOn(prisma, '$executeRaw').mockResolvedValue(1 as never);
    await turnOf('لا لا نلغي الطلبية ديالي', 'ar', { conversationId: '01a1e51f-4180-7000-8000-000000000001', dryRun: false });
    expect(raw).toHaveBeenCalledTimes(1);
    const [sql, ...values] = raw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
    expect(sql.join('?')).toContain("jsonb_set(\"context\", '{cart}'");
    expect(JSON.parse(String(values[0]))).toMatchObject({ items: 0, orderId: null });
    raw.mockClear();
    await turnOf('لا لا نلغي الطلبية ديالي', 'ar');
    expect(raw).not.toHaveBeenCalled();
  });

  it('the model calling cancel_order itself on that message gets the dropped recap, never the older orders', async () => {
    const registry = Object.create(ToolRegistry.prototype) as ToolRegistry;
    const ctx = { workspaceId: 'w', agent: AGENT, conversationId: null, clientId: 'cl', channelId: null, runId: 'r', callId: 'c', dryRun: true, customerText: 'annule ma commande', customerHistory: 'annule ma commande', orderHistory: HISTORY } as ToolRunContext;
    expect(await registry.execute('cancel_order', {}, ctx)).toMatchObject({ ok: true, recapDropped: true });
    // named ⇒ the order itself (here a TEST order of the session)
    const placed: OrderCallHistory = [{ name: 'create_order', result: { ok: true, number: 'TEST-8354', simulated: true, total: 7300, items: [] }, at: ago(30) }, ...HISTORY];
    expect(await registry.execute('cancel_order', { orderNumber: 'TEST-8354' }, { ...ctx, customerText: 'annule la commande TEST-8354', customerHistory: 'annule la commande TEST-8354', orderHistory: placed })).toMatchObject({ ok: true, candidates: [{ number: 'TEST-8354' }] });
  });

  // UX-134 (03/12, Lella test 1): « ايه » to « واش تحب في بلاصتها؟ » ⇒ « تحب نلغي طلبية Satin dress لي سجلناها (TEST-4178)… ؟ »
  it.each([
    ['ايه', 'ar'],
    ['oui', 'fr'],
    ['wah', 'arabizi'],
    ['yes', 'en'],
  ] as const)('a plain yes to the answer of the refused recap (« %s ») chooses nothing and names no older order', async (said, lang) => {
    const dropped: OrderCallHistory = [{ name: 'create_order', result: { ok: true, number: 'TEST-4178', simulated: true, total: 2400, items: [] }, at: ago(10) }, ...HISTORY, { name: 'cancel_order', result: { ok: true, recapDropped: true, nothingOrdered: true }, at: ago(1) }];
    const { r, gateway, execute } = await turnOf(said, lang, { lastAi: recapDroppedText(lang, null), orderHistory: dropped, answers: [{ reply: 'ما فهمتش مليح. تحب نلغي طلبية Satin dress لي سجلناها (TEST-4178)؟', intent: 'TRACKING' }] });
    expect(gateway.calls).toHaveLength(0);
    expect(execute).not.toHaveBeenCalled();
    expect(r.output.reply).toBe(yesAfterDropText(lang));
    expect(r.output.reply).not.toMatch(/TEST-|CMD-/);
  });
  it('a yes to anything else is not that case', async () => {
    const { gateway } = await turnOf('ايه', 'ar', { lastAi: 'واش تحب المقاس S ؟', orderHistory: [...HISTORY, { name: 'cancel_order', result: { ok: true, recapDropped: true, nothingOrdered: true }, at: ago(1) }], answers: [{ reply: 'مليح', intent: 'SALE' }] });
    expect(gateway.calls).toHaveLength(1);
  });
});
