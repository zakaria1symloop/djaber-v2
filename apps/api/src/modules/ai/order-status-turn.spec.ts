import { AiRunService, type TurnRequest } from './ai-run.service';
import { FakeAiGateway } from './provider/fake-ai.gateway';
import { buildGuardFacts, type GuardFacts } from './reply-guard';
import type { RoutedModel } from './routing.service';
import type { ToolRegistry } from './tools/tool-registry';

// Client row 100 (17/12) — workflow AIS-038 / AIS-039 / AIS-040, through a whole turn: « où est ma commande ? » ⇒ `lookup_order`, then
// the model's sentence. The customer reads the order's items by their real names and its dates with their year, never « 2026-12-20 ».

const product = (id: string, name: string, price: number) => ({ id, name, sku: id.toUpperCase(), price, oldPrice: null, hasVariants: false, variants: [], also: [], description: null, stock: 5, sellOutOfStock: false, imageUrl: null });
const ROBE = product('robe', 'Robe satin bordeaux', 4500);
const TSHIRT = product('tsh', 'T-shirt', 1500);

describe('AiRunService.turn — the order-status answer (client row 100)', () => {
  const model = { id: 'm1', providerId: 'p1', provider: 'anthropic', modelId: 'claude-haiku-4-5', label: 'Haiku', contextTokens: null, supportsTools: true, inputPricePerM: 1, outputPricePerM: 5, ref: { provider: 'anthropic', modelId: 'claude-haiku-4-5' } } as unknown as RoutedModel;
  const facts = (customerText: string, lang: GuardFacts['lang']): GuardFacts =>
    buildGuardFacts({ lang, products: [ROBE, TSHIRT], shopTexts: [], freeDeliveryThreshold: null, agentName: 'Amina', shopName: 'Boutique Lina', customerText, answeredBefore: true, freshStart: false });
  const order = (number: string, items: { name: string; quantity: number }[], orderedAt = '2026-12-20 14:05 (Algeria time)') => ({ number, status: 'new', deliveryStatus: 'not_sent', courier: null, trackingNumber: null, trackingUrl: null, lastEvent: null, total: 4500, leftToPay: 4500, items: items.map((i) => ({ productId: 'robe', ...i })), changeable: true, orderedAt });
  /** `earlier`: what the conversation already said (the order was placed in it: its product and price were told). */
  const turn = async (customerText: string, lang: GuardFacts['lang'], orders: unknown[], reply: string, earlier: { role: 'user' | 'assistant'; content: string }[] = []) => {
    const gateway = new FakeAiGateway();
    const routing = { call: async <T>(_c: unknown, fn: (m: RoutedModel, t: number) => Promise<T>) => ({ value: await fn(model, 20_000), model, usedFallback: false }) };
    const tools = { defsFor: async () => [{ name: 'lookup_order', description: '', parameters: {} }], forcedHandoff: () => null, execute: async () => ({ orders }) } as unknown as ToolRegistry;
    const svc = new AiRunService(gateway, routing as never, tools, {} as never, {} as never, {} as never);
    gateway.script('reply', { toolCalls: [{ name: 'lookup_order', args: {} }] }, { reply, intent: 'TRACKING' });
    const req: TurnRequest = {
      runId: 'r1',
      prompt: { system: 'SYSTEM', messages: [...earlier, { role: 'user', content: customerText }] },
      toolCtx: { workspaceId: 'w1', agent: { humanHandoffRules: null, handoffKeywords: [] } as never, conversationId: 'c1', clientId: null, channelId: 'ch1', runId: 'r1', dryRun: false, customerText },
      temperature: 0.5,
      maxTokens: 500,
      deadline: Date.now() + 30_000,
      persist: false,
      guard: facts(customerText, lang),
    };
    const t = await svc.turn(req);
    if (!t.ok) throw new Error('the turn failed');
    return t.output.reply;
  };
  const ONE = [order('CMD-1001', [{ name: 'Robe satin bordeaux', quantity: 1 }])];

  it('AIS-039 (French): « (1 × Robe satan bordo) » is sent as « (1 × Robe satin bordeaux) »', async () => {
    expect(await turn('où est ma commande ?', 'fr', ONE, 'Votre commande CMD-1001 (1 × Robe satan bordo) est en attente de confirmation.')).toBe('Votre commande CMD-1001 (1 × Robe satin bordeaux) est en attente de confirmation.');
  }, 20_000);

  it('darija in Arabic letters: the misspelt name and the short date are corrected, the sentence is the model’s', async () => {
    const reply = await turn('وين راهي الطلبية نتاعي؟', 'ar', ONE, 'الطلبية CMD-1001 تاع 20/12 فيها Robe satan bordo ومازالت تستنى التأكيد.');
    expect(reply).toContain('Robe satin bordeaux');
    expect(reply).not.toContain('satan');
    expect(reply).toContain('20/12/2026');
  }, 20_000);

  it('darija in Latin letters: « T-shirm » → « T-shirt », « 2026-12-20 14:05 (Algeria time) » → « 20/12/2026 14:05 »', async () => {
    const reply = await turn('win rahi la commande ta3i ?', 'arabizi', [order('CMD-1002', [{ name: 'T-shirt', quantity: 2 }])], 'La commande CMD-1002 ta3 2026-12-20 14:05 (Algeria time) fiha 2 T-shirm, mazal ma t2ekdetch.');
    expect(reply).toContain('2 T-shirt,');
    expect(reply).not.toContain('T-shirm');
    expect(reply).toContain('20/12/2026 14:05');
    expect(reply).not.toMatch(/2026-12-20|Algeria time/);
  }, 20_000);

  it('AIS-038: two open orders — the server’s list gives each date with its year', async () => {
    const two = [order('CMD-1002', [{ name: 'T-shirt', quantity: 1 }], '2026-12-20 16:10 (Algeria time)'), order('CMD-1001', [{ name: 'Robe satin bordeaux', quantity: 1 }], '2026-12-19 09:00 (Algeria time)')];
    expect(await turn('où est ma commande ?', 'fr', two, 'Votre commande CMD-1002 est en attente de confirmation.')).toBe('Voici vos commandes en cours :\n• CMD-1002 (20/12/2026) : en attente de confirmation\n• CMD-1001 (19/12/2026) : en attente de confirmation\nSur laquelle voulez-vous plus de détails ?');
  }, 20_000);

  it('a sentence that names the items right, with the full date, is sent as the model wrote it', async () => {
    const said = 'Votre commande CMD-1001 du 20/12/2026 (1 × Robe satin bordeaux) est en attente de confirmation.';
    const earlier = [{ role: 'user' as const, content: 'je veux la robe satin bordeaux' }, { role: 'assistant' as const, content: 'Robe satin bordeaux : 4 500 DA. Quel est votre nom complet ?' }];
    expect(await turn('où est ma commande ?', 'fr', ONE, said, earlier)).toBe(said);
  }, 20_000);
});
