import { AiRunService, type TurnRequest } from './ai-run.service';
import { FakeAiGateway } from './provider/fake-ai.gateway';
import { buildGuardFacts, withoutInventedItems, type GuardFacts } from './reply-guard';
import type { RoutedModel } from './routing.service';
import { normalizeReplyObject, REPLY_MAX, salvageReply, shortenedReply } from './structured-output';
import type { ToolRegistry } from './tools/tool-registry';

// Client rows 55 / 93 (seen live 17/12): the list of the shop's products held the line « Recette Satin : ال » — a product that does not
// exist, its Arabic word cut after two letters. (a) A line of a product list whose name is no product of the shop is taken out, never
// turned into another product. (b) A reply that must be shortened ends on a whole line or sentence (it was cut at the 2 000th character).

/** The shop of the live case: products that share their first word, one named in Arabic letters, one with variants. */
const REAL = ['Recette Sac en cuir', 'Recette H-22 produit B', 'Recette T-shirt coton (تيشيرت قطن)', 'Recette Crème hydratante 50 ml', 'عباية سوداء', 'S', 'M', 'L', 'Recette T-shirt coton (تيشيرت قطن) M'];

describe('withoutInventedItems — a line of the product list that names no product of the shop (client rows 55 / 93)', () => {
  it('the live case, darija in Arabic letters: « Recette Satin : ال » is taken out, the real lines stay as written', () => {
    const reply = ['عندنا هاد المنتوجات:', '• Recette Sac en cuir : حقيبة جلد بـ 5200 دج', '• Recette H-22 produit B : بـ 1500 دج', '• Recette T-shirt coton : تيشيرت قطن بـ 1200 دج', '• Recette Satin : ال'].join('\n');
    expect(withoutInventedItems(reply, REAL)).toBe(['عندنا هاد المنتوجات:', '• Recette Sac en cuir : حقيبة جلد بـ 5200 دج', '• Recette H-22 produit B : بـ 1500 دج', '• Recette T-shirt coton : تيشيرت قطن بـ 1200 دج'].join('\n'));
  });
  it('the same list as the known-points file writes it (« Recette Satin : لا »), with a question after it', () => {
    const reply = ['Recette Sac en cuir : 5200 دج', 'Recette H-22 produit B : 1500 دج', 'Recette Satin : لا', 'واش من واحد يعجبك؟'].join('\n');
    expect(withoutInventedItems(reply, REAL)).toBe(['Recette Sac en cuir : 5200 دج', 'Recette H-22 produit B : 1500 دج', 'واش من واحد يعجبك؟'].join('\n'));
  });
  it('French, « - name : price »: the invented line goes, wherever it stands in the list', () => {
    const reply = ['Voici nos produits :', '- Recette Sac en cuir : 5 200 DA', '- Recette Satin : 3 000 DA', '- Recette H-22 produit B : 1 500 DA', 'Lequel vous intéresse ?'].join('\n');
    expect(withoutInventedItems(reply, REAL)).toBe(['Voici nos produits :', '- Recette Sac en cuir : 5 200 DA', '- Recette H-22 produit B : 1 500 DA', 'Lequel vous intéresse ?'].join('\n'));
  });
  it('standard Arabic with « — », and darija in Latin letters with a numbered list (the numbers follow on)', () => {
    const ar = ['لدينا المنتجات التالية:', '• Recette Sac en cuir — 5200 دج', '• Recette Satin — 3000 دج', '• عباية سوداء — 4000 دج'].join('\n');
    expect(withoutInventedItems(ar, REAL)).toBe(['لدينا المنتجات التالية:', '• Recette Sac en cuir — 5200 دج', '• عباية سوداء — 4000 دج'].join('\n'));
    const arabizi = ['3andna:', '1. Recette Sac en cuir : 5200 DA', '2. Recette Satin : 3000 DA', '3. Recette H-22 produit B : 1500 DA', '4. Recette T-shirt coton : 1200 DA', 'Wach men wa7ed t7ebb ?'].join('\n');
    expect(withoutInventedItems(arabizi, REAL)).toBe(['3andna:', '1. Recette Sac en cuir : 5200 DA', '2. Recette H-22 produit B : 1500 DA', '3. Recette T-shirt coton : 1200 DA', 'Wach men wa7ed t7ebb ?'].join('\n'));
  });

  it('a list of real names in mixed scripts is not touched: case, accents, Arabic letters, the part in brackets, a variant, a size left out, a shortened name', () => {
    const reply = [
      'Voici ce que nous avons :',
      '- RECETTE SAC EN CUIR : 5 200 DA',
      '- recette creme hydratante : 900 DA',
      '- Recette Crème hydratante 50 ml : 900 DA',
      '- تيشيرت قطن : 1 200 DA',
      '- Recette T-shirt coton (M) : 1 200 DA',
      '- عباية سوداء : 4 000 DA',
      '- العباية السوداء : 4 000 DA',
      '- Sac en cuir : 5 200 DA',
      '- Recette H-22 produit B — le dernier : 1 500 DA',
      '- T-shirt coton : 1 200 DA',
    ].join('\n');
    expect(withoutInventedItems(reply, REAL)).toBe(reply);
  });
  it('the lines of a list that are no product stay: delivery, total, payment, a question, an answer of the FAQ, the shop’s own sentences', () => {
    const reply = [
      'Voici votre sélection :',
      '- Recette Sac en cuir : 5 200 DA',
      '- Recette H-22 produit B : 1 500 DA',
      '- Recette T-shirt coton : 1 200 DA',
      '- Recette Crème hydratante : 900 DA',
      '- Livraison : 600 DA à domicile',
      '- Total : 9 400 DA',
      '- Paiement : à la livraison',
      '- Offre spéciale : livraison gratuite dès 10 000 DA',
      '- Échange : possible sous 7 jours',
      '- Horaires : du samedi au jeudi, 9 h – 18 h',
      '- Une question : quelle taille voulez-vous ?',
    ].join('\n');
    expect(withoutInventedItems(reply, REAL)).toBe(reply);
    const ar = ['• Recette Sac en cuir : 5200 دج', '• Recette H-22 produit B : 1500 دج', '• التوصيل : 600 دج للدار', '• المجموع : 7300 دج', '• الدفع : عند الاستلام'].join('\n');
    expect(withoutInventedItems(ar, REAL)).toBe(ar);
    const arabizi = ['Recette Sac en cuir : 5200 DA', 'Recette H-22 produit B : 1500 DA', 'Tawsil : 600 DA l dar', 'Total : 7300 DA'].join('\n');
    expect(withoutInventedItems(arabizi, REAL)).toBe(arabizi);
  });
  it('a name that cannot be checked stays: written in the other alphabet, two products in one line, already shown in the conversation, a link', () => {
    const latinOnly = ['Recette Sac en cuir', 'Recette H-22 produit B', 'Recette T-shirt coton'];
    // (no product is named in Arabic letters: « ريسات ساتان » may be a product's name written in Arabic letters)
    const other = ['- Recette Sac en cuir : 5 200 DA', '- Recette H-22 produit B : 1 500 DA', '- Recette ساتان : 3 000 DA'].join('\n');
    expect(withoutInventedItems(other, latinOnly)).toBe(other);
    const two = ['- Recette Sac en cuir : 5 200 DA', '- Recette H-22 produit B : 1 500 DA', '- Recette Sac + Satin : 6 000 DA'].join('\n');
    expect(withoutInventedItems(two, REAL)).toBe(two);
    const shown = ['- Recette Sac en cuir : 5 200 DA', '- Recette H-22 produit B : 1 500 DA', '- Recette Satin : 3 000 DA'].join('\n');
    expect(withoutInventedItems(shown, REAL, 'Hier : Recette Satin, encore disponible.')).toBe(shown);
    const link = ['- Recette Sac en cuir : 5 200 DA', '- Recette H-22 produit B : 1 500 DA', '- Recette Satin : https://boutique.dz/satin'].join('\n');
    expect(withoutInventedItems(link, REAL)).toBe(link);
  });
  it('not a list of the shop’s products: one real line only, as many unknown lines as real ones, a text of one line, an empty catalogue', () => {
    const one = ['- Recette Sac en cuir : 5 200 DA', '- Recette Satin : 3 000 DA'].join('\n');
    expect(withoutInventedItems(one, REAL)).toBe(one);
    const many = ['- Recette Sac en cuir : 5 200 DA', '- Recette H-22 produit B : 1 500 DA', '- Recette Satin : 3 000 DA', '- Recette Velours : 2 000 DA'].join('\n');
    expect(withoutInventedItems(many, REAL)).toBe(many);
    expect(withoutInventedItems('Recette Sac en cuir : 5 200 DA, Recette Satin : 3 000 DA.', REAL)).toBe('Recette Sac en cuir : 5 200 DA, Recette Satin : 3 000 DA.');
    expect(withoutInventedItems(one, [])).toBe(one);
  });
  it('the lines of another shape, or after other text, are not part of the list', () => {
    const reply = ['- Recette Sac en cuir : 5 200 DA', '- Recette H-22 produit B : 1 500 DA', '', 'Recette Satin : nous ne l’avons pas, désolé.', 'Recette du jour : commandez avant midi.'].join('\n');
    expect(withoutInventedItems(reply, REAL)).toBe(reply);
  });
  it('running it twice changes nothing more', () => {
    const reply = ['- Recette Sac en cuir : 5 200 DA', '- Recette Satin : 3 000 DA', '- Recette H-22 produit B : 1 500 DA'].join('\n');
    const once = withoutInventedItems(reply, REAL);
    expect(withoutInventedItems(once, REAL)).toBe(once);
  });
});

describe('shortenedReply — a reply too long for one message ends on a whole line or sentence (client rows 55 / 93)', () => {
  const item = (n: number) => `• Recette produit numéro ${n} : وصف المنتوج رقم ${n} بـ ${1000 + n} دج`;
  it('a reply that fits is left as it is', () => {
    expect(shortenedReply('Bonjour, voici la liste.')).toBe('Bonjour, voici la liste.');
    expect(shortenedReply('x'.repeat(REPLY_MAX))).toHaveLength(REPLY_MAX);
  });
  it('the live case: the cut falls inside a list item ⇒ the list ends with the item before, never « Recette Satin : ال »', () => {
    const lines = ['عندنا هاد المنتوجات:', ...Array.from({ length: 60 }, (_, i) => item(i + 1))];
    const long = lines.join('\n');
    expect(long.length).toBeGreaterThan(REPLY_MAX);
    const cut = shortenedReply(long);
    expect(cut.length).toBeLessThanOrEqual(REPLY_MAX);
    // every line of the result is a whole line of the reply
    expect(cut.split('\n')).toEqual(lines.slice(0, cut.split('\n').length));
    expect(long.slice(0, REPLY_MAX).split('\n').at(-1)).not.toBe(lines[long.slice(0, REPLY_MAX).split('\n').length - 1]); // the old cut was inside a line
  });
  it('« name : … » lines without a mark are list items too', () => {
    const lines = Array.from({ length: 80 }, (_, i) => `Recette produit ${i + 1} : ${1000 + i} DA, très bonne qualité`);
    const cut = shortenedReply(lines.join('\n'));
    expect(cut.split('\n')).toEqual(lines.slice(0, cut.split('\n').length));
  });
  it('a paragraph is cut after its last whole sentence — French, Arabic, darija in Latin letters', () => {
    for (const sentence of ['Nous livrons dans toutes les wilayas en 48 heures.', 'نوصلو لكامل الولايات في 48 ساعة، والدفع عند الاستلام؟', 'Nwasslou l ga3 les wilayas f 48 sa3a, w tkhalles ki tewsel !']) {
      const long = Array.from({ length: 60 }, () => sentence).join(' ');
      expect(long.length).toBeGreaterThan(REPLY_MAX);
      const cut = shortenedReply(long);
      expect(cut.length).toBeLessThanOrEqual(REPLY_MAX);
      expect(cut.endsWith(sentence)).toBe(true);
      expect(cut.length % (sentence.length + 1)).toBe(sentence.length); // whole sentences only
    }
  });
  it('the limit between two lines keeps them all; a last paragraph is cut at its last sentence, else at the line before', () => {
    const first = 'a'.repeat(REPLY_MAX);
    expect(shortenedReply(`${first}\nla suite`)).toBe(first);
    const head = `${'Phrase complète. '.repeat(100).trim()}\n`;
    expect(shortenedReply(`${head}Dernière phrase entière. ${'mot '.repeat(200)}`)).toBe(`${head}Dernière phrase entière.`);
    expect(shortenedReply(`${head}${'mot '.repeat(200)}`)).toBe(head.trimEnd());
  });
  it('one long piece with no sentence end: cut at a whole word, with « … », never longer than the limit', () => {
    const long = 'mot '.repeat(700).trim();
    const cut = shortenedReply(long);
    expect(cut.length).toBeLessThanOrEqual(REPLY_MAX);
    expect(cut.endsWith('mot …')).toBe(true);
  });
  it('the reply of the model’s answer and of a salvaged answer are shortened this way', () => {
    const lines = ['Voici nos produits :', ...Array.from({ length: 70 }, (_, i) => `- Recette produit ${i + 1} : ${1000 + i} DA, livraison rapide`)];
    const long = lines.join('\n');
    const normalized = normalizeReplyObject({ reply: long, status: 'OK', intent: 'INFO', productCards: [], recommendations: [], confidence: 0.9 }) as { reply: string };
    expect(normalized.reply.length).toBeLessThanOrEqual(REPLY_MAX);
    expect(normalized.reply.split('\n')).toEqual(lines.slice(0, normalized.reply.split('\n').length));
    const salvaged = salvageReply(long)!;
    expect(salvaged.reply.split('\n')).toEqual(lines.slice(0, salvaged.reply.split('\n').length));
  });
});

describe('AiRunService.turn — the invented line never reaches the customer (client rows 55 / 93)', () => {
  const product = (id: string, name: string, price: number) => ({ id, name, sku: id.toUpperCase(), price, oldPrice: null, hasVariants: false, variants: [], also: [], description: null, stock: 5, sellOutOfStock: false, imageUrl: null });
  const SHOP = [product('sac', 'Recette Sac en cuir', 5200), product('h22', 'Recette H-22 produit B', 1500), product('tsh', 'Recette T-shirt coton', 1200)];
  const model = { id: 'm1', providerId: 'p1', provider: 'anthropic', modelId: 'claude-haiku-4-5', label: 'Haiku', contextTokens: null, supportsTools: true, inputPricePerM: 1, outputPricePerM: 5, ref: { provider: 'anthropic', modelId: 'claude-haiku-4-5' } } as unknown as RoutedModel;
  const turn = async (customerText: string, lang: GuardFacts['lang'], reply: string) => {
    const gateway = new FakeAiGateway();
    const routing = { call: async <T>(_c: unknown, fn: (m: RoutedModel, t: number) => Promise<T>) => ({ value: await fn(model, 20_000), model, usedFallback: false }) };
    const tools = { defsFor: async () => [{ name: 'search_products', description: '', parameters: {} }], forcedHandoff: () => null, execute: async () => ({ ok: true }) } as unknown as ToolRegistry;
    const svc = new AiRunService(gateway, routing as never, tools, {} as never, {} as never, {} as never);
    gateway.script('reply', { reply, intent: 'INFO' });
    const req: TurnRequest = {
      runId: 'r1',
      prompt: { system: 'SYSTEM', messages: [{ role: 'user', content: customerText }] },
      toolCtx: { workspaceId: 'w1', agent: { humanHandoffRules: null, handoffKeywords: [] } as never, conversationId: 'c1', clientId: null, channelId: 'ch1', runId: 'r1', dryRun: false, customerText },
      temperature: 0.5,
      maxTokens: 500,
      deadline: Date.now() + 30_000,
      persist: false,
      guard: buildGuardFacts({ lang, products: SHOP, shopTexts: [], freeDeliveryThreshold: null, agentName: 'Amina', shopName: 'Boutique Lina', customerText, answeredBefore: true, freshStart: false }),
    };
    const t = await svc.turn(req);
    if (!t.ok) throw new Error('the turn failed');
    return t.output.reply;
  };

  it('darija in Arabic letters: the list is sent without « Recette Satin », its three real products stay', async () => {
    const reply = await turn('واش عندكم من منتوجات؟', 'ar', ['عندنا:', '• Recette Sac en cuir : 5200 دج', '• Recette H-22 produit B : 1500 دج', '• Recette T-shirt coton : 1200 دج', '• Recette Satin : ال'].join('\n'));
    expect(reply).not.toContain('Satin');
    for (const name of ['Recette Sac en cuir', 'Recette H-22 produit B', 'Recette T-shirt coton']) expect(reply).toContain(name);
  }, 20_000);

  it('French: the same list without the invented line; a list of real products only is sent as the model wrote it', async () => {
    const bad = await turn('quels sont vos produits ?', 'fr', ['Voici nos produits :', '- Recette Sac en cuir : 5 200 DA', '- Recette Satin : 3 000 DA', '- Recette H-22 produit B : 1 500 DA', '- Recette T-shirt coton : 1 200 DA'].join('\n'));
    expect(bad).not.toContain('Satin');
    const good = ['Voici nos produits :', '- Recette Sac en cuir : 5 200 DA', '- Recette H-22 produit B : 1 500 DA', '- Recette T-shirt coton : 1 200 DA'].join('\n');
    expect(await turn('quels sont vos produits ?', 'fr', good)).toBe(good);
  }, 30_000);
});
