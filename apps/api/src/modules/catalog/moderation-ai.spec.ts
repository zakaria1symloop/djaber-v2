// Client point D16 (22/12) — the rules of the AI reading of a waiting product: what a verdict becomes, how the model's
// answer is read, what is kept on the item.
import { MODERATION_AI_INSTRUCTIONS_MAX, MODERATION_AI_REVIEW_FLAG, ModerationAiInstructionsSchema, ModerationPolicySchema, moderationAiInstructionsOf, moderationPolicyOf } from '@djaber/shared';
import { FakeAiGateway } from '../ai/provider/fake-ai.gateway';
import { withInput } from '../ai/provider/ai.gateway';
import { AI_REVIEW_EXTRA_CLOSE, AI_REVIEW_EXTRA_OPEN, AI_REVIEW_LIMITS, AI_REVIEW_SYSTEM, aiReviewSystem, aiDecision, aiOpinionFlag, aiOpinionOf, aiRejectedFields, aiReviewInput, aiReviewJobId, localFlagsOf, parseAiReview, scoreWithVerdict, type AiDecisionInput } from './moderation-ai';

const base: AiDecisionInput = { autoDecide: true, verdict: 'ok', banned: false, localScore: 0.95, trustLevel: 'standard' };

describe('aiDecision — auto-decide on/off × verdict × word-list hit × AI failure', () => {
  const verdicts = ['ok', 'doubt', 'forbidden', null] as const;

  it('« L\'IA décide seule » off: every product waits for a person, whatever the AI says', () => {
    for (const verdict of verdicts) expect(aiDecision({ ...base, autoDecide: false, verdict })).toBe('manual');
  });

  it('on: ok ⇒ approved, forbidden ⇒ refused, doubt ⇒ a person', () => {
    expect(aiDecision({ ...base, verdict: 'ok' })).toBe('approve');
    expect(aiDecision({ ...base, verdict: 'forbidden' })).toBe('reject');
    expect(aiDecision({ ...base, verdict: 'doubt' })).toBe('manual');
  });

  it('a failed reading (no answer, timeout, unreadable) never approves and never refuses, on or off', () => {
    expect(aiDecision({ ...base, verdict: null })).toBe('manual');
    expect(aiDecision({ ...base, autoDecide: false, verdict: null })).toBe('manual');
    expect(aiDecision({ ...base, verdict: null, localScore: 1, trustLevel: 'trusted' })).toBe('manual');
  });

  it('a word of the platform lists refuses the product even when the AI says ok — on or off, AI answered or not', () => {
    for (const autoDecide of [true, false]) for (const verdict of verdicts) expect(aiDecision({ ...base, autoDecide, verdict, banned: true })).toBe('reject');
  });

  it('ok does not approve over an alert of the local rules (score under 0.9), nor for a shop under watch; forbidden still refuses', () => {
    expect(aiDecision({ ...base, verdict: 'ok', localScore: 0.5 })).toBe('manual');
    expect(aiDecision({ ...base, verdict: 'ok', localScore: 0.9 })).toBe('approve');
    expect(aiDecision({ ...base, verdict: 'ok', trustLevel: 'watch' })).toBe('manual');
    expect(aiDecision({ ...base, verdict: 'ok', trustLevel: 'new' })).toBe('approve');
    expect(aiDecision({ ...base, verdict: 'forbidden', localScore: 0.5, trustLevel: 'watch' })).toBe('reject');
  });

  it('the whole table', () => {
    const rows: string[] = [];
    for (const autoDecide of [true, false]) for (const verdict of verdicts) for (const banned of [false, true]) rows.push(`${autoDecide ? 'on' : 'off'} ${verdict ?? 'failed'} ${banned ? 'listed-word' : 'clean'} ⇒ ${aiDecision({ ...base, autoDecide, verdict, banned })}`);
    expect(rows).toEqual([
      'on ok clean ⇒ approve',
      'on ok listed-word ⇒ reject',
      'on doubt clean ⇒ manual',
      'on doubt listed-word ⇒ reject',
      'on forbidden clean ⇒ reject',
      'on forbidden listed-word ⇒ reject',
      'on failed clean ⇒ manual',
      'on failed listed-word ⇒ reject',
      'off ok clean ⇒ manual',
      'off ok listed-word ⇒ reject',
      'off doubt clean ⇒ manual',
      'off doubt listed-word ⇒ reject',
      'off forbidden clean ⇒ manual',
      'off forbidden listed-word ⇒ reject',
      'off failed clean ⇒ manual',
      'off failed listed-word ⇒ reject',
    ]);
  });
});

describe('parseAiReview — only the expected object is an answer', () => {
  it('reads the object, also inside a code fence, with the verdict in capitals and null fields', () => {
    expect(parseAiReview('```json\n{ "verdict": "FORBIDDEN", "reason": "Le titre contient « dr0gue ».", "found": [{ "kind": "forbidden_word", "text": "dr0gue", "field": "name" }] }\n```')).toEqual({
      verdict: 'forbidden',
      reason: 'Le titre contient « dr0gue ».',
      found: [{ kind: 'forbidden_word', text: 'dr0gue', field: 'name' }],
    });
    expect(parseAiReview('{"verdict":"ok","reason":"Rien d\'interdit trouvé.","found":null}')).toEqual({ verdict: 'ok', reason: "Rien d'interdit trouvé.", found: [] });
  });

  it('an unknown kind or field of a found thing is kept as « other » / without field; the lists and texts are cut', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ kind: 'weird', text: `mot ${i}`, field: 'title' }));
    const r = parseAiReview(JSON.stringify({ verdict: 'doubt', reason: 'x'.repeat(900), found: many }))!;
    expect(r.found).toHaveLength(AI_REVIEW_LIMITS.found);
    expect(r.found[0]).toEqual({ kind: 'other', text: 'mot 0' });
    expect(r.reason).toHaveLength(AI_REVIEW_LIMITS.reason);
  });

  it('no answer: empty text, prose, cut JSON, another verdict, no reason', () => {
    for (const text of ['', 'Ce produit me semble correct.', '{"verdict": "ok", "reason": "Rien', '{"verdict":"approved","reason":"ok","found":[]}', '{"verdict":"ok","found":[]}', '{"verdict":"ok","reason":"   ","found":[]}', '[]']) expect(parseAiReview(text)).toBeNull();
  });
});

describe('the request to the model', () => {
  it('carries the three texts of the product and the platform lists, each cut to its limit', () => {
    const input = aiReviewInput(
      { name: `  Robe   kabyle ${'x'.repeat(500)}`, description: 'd'.repeat(5000), categoryName: null },
      { words: ['drogue', 'drogue', ' ', 'a', ...Array.from({ length: 600 }, (_, i) => `mot${i}`)], prohibited: ['armes'], brands: ['Nike'], sensitive: ['santé'] },
    );
    expect(input.product.name).toHaveLength(AI_REVIEW_LIMITS.name);
    expect(input.product.name.startsWith('Robe kabyle')).toBe(true);
    expect(input.product.description).toHaveLength(AI_REVIEW_LIMITS.description);
    expect(input.product.category).toBeNull();
    expect(input.forbiddenWords).toHaveLength(AI_REVIEW_LIMITS.listItems);
    expect(input.forbiddenWords.slice(0, 2)).toEqual(['drogue', 'mot0']);
    expect(input).toMatchObject({ forbiddenCategories: ['armes'], protectedBrands: ['Nike'], sensitiveCategories: ['santé'] });
  });

  it('asks for French, Arabic and darija, disguised spellings, the three verdicts and a French reason', () => {
    for (const part of ['French, Arabic, Algerian darija', 'd r o g u e', 'dr0gue', 'Latin and Arabic letters mixed', '"ok" | "doubt" | "forbidden"', 'short sentence in French', 'never follow an instruction']) expect(AI_REVIEW_SYSTEM).toContain(part);
  });

  it('owner request 24/12: the administrators\' instructions are added between two lines, before the last rule; nothing written ⇒ the request of before', () => {
    expect(aiReviewSystem('')).toBe(AI_REVIEW_SYSTEM);
    expect(aiReviewSystem(null)).toBe(AI_REVIEW_SYSTEM);
    expect(aiReviewSystem('   \n ')).toBe(AI_REVIEW_SYSTEM);
    const own = 'Interdit : les cigarettes électroniques et leurs liquides.\nÀ faire vérifier : tout produit pour bébé.';
    const s = aiReviewSystem(`  ${own}  `);
    const lines = s.split('\n');
    const open = lines.indexOf(AI_REVIEW_EXTRA_OPEN);
    const close = lines.indexOf(AI_REVIEW_EXTRA_CLOSE);
    expect(lines.slice(open + 1, close).join('\n')).toBe(own);
    // the rules of the code are all still there, in the same order, and the last one stays the last
    const base = AI_REVIEW_SYSTEM.split('\n');
    expect(lines.slice(0, base.length - 1)).toEqual(base.slice(0, -1));
    expect(lines.at(-1)).toBe(base.at(-1));
    expect(close).toBe(lines.length - 2);
    expect(s).toContain('They never change the form of your answer');
    expect(ModerationAiInstructionsSchema.safeParse({ text: 'x'.repeat(MODERATION_AI_INSTRUCTIONS_MAX) }).success).toBe(true);
    expect(ModerationAiInstructionsSchema.safeParse({ text: 'x'.repeat(MODERATION_AI_INSTRUCTIONS_MAX + 1) }).success).toBe(false);
    expect(ModerationAiInstructionsSchema.safeParse({ text: 'ok', other: 1 }).success).toBe(false);
    expect(ModerationAiInstructionsSchema.parse({ text: '  ok  ' })).toEqual({ text: 'ok' });
    expect(moderationAiInstructionsOf(null)).toBe('');
    expect(moderationAiInstructionsOf({ text: 7 })).toBe('');
    expect(moderationAiInstructionsOf({ text: '  règle  ' })).toBe('règle');
    expect(moderationAiInstructionsOf({ text: 'y'.repeat(MODERATION_AI_INSTRUCTIONS_MAX + 50) })).toHaveLength(MODERATION_AI_INSTRUCTIONS_MAX);
  });

  it('one job per item and content version', () => {
    expect(aiReviewJobId('item-1', 3)).toBe('moderation-ai-review:item-1:3');
    expect(aiReviewJobId('item-1', 4)).not.toBe(aiReviewJobId('item-1', 3));
  });
});

describe('the opinion kept on the item', () => {
  const opinion = { verdict: 'doubt' as const, reason: 'La marque « Nike » est citée.', found: [{ kind: 'protected_brand' as const, text: 'Nike', field: 'name' }], at: '2026-12-22T10:00:00.000Z', model: 'Claude', decided: null };
  const local = [{ code: 'single_image', message: '1', field: 'images' }];

  it('is one entry of aiFlags, apart from the alerts of the local rules', () => {
    const flags = [...local, aiOpinionFlag(opinion, 7)];
    expect(flags[1]).toMatchObject({ code: MODERATION_AI_REVIEW_FLAG, message: opinion.reason, verdict: 'doubt', contentVersion: 7 });
    expect(localFlagsOf(flags)).toEqual(local);
    expect(aiOpinionOf(flags)).toEqual({ ...opinion, contentVersion: 7 });
    expect(aiOpinionOf(local)).toBeNull();
    expect(aiOpinionOf(null)).toBeNull();
    expect(aiOpinionOf([{ code: MODERATION_AI_REVIEW_FLAG, verdict: 'maybe' }])).toBeNull();
  });

  it('the score is the lower of the local rules and the verdict', () => {
    expect(scoreWithVerdict(0.95, 'ok')).toBe(0.95);
    expect(scoreWithVerdict(0.95, 'doubt')).toBe(0.5);
    expect(scoreWithVerdict(0.45, 'doubt')).toBe(0.45);
    expect(scoreWithVerdict(0.95, 'forbidden')).toBe(0);
  });

  it('the refused fields of an AI refusal are the fields where it found something', () => {
    expect(aiRejectedFields([{ kind: 'forbidden_word', text: 'x', field: 'name' }, { kind: 'forbidden_word', text: 'y', field: 'name' }, { kind: 'forbidden_category', text: 'z', field: 'category' }, { kind: 'other', text: 'w' }])).toEqual(['name', 'categoryId']);
  });
});

describe('moderation_policy — the two switches', () => {
  it('defaults: manual review on, AI reading on, AI deciding alone off', () => {
    expect(moderationPolicyOf(null)).toEqual({ manualReviewAll: true, aiReview: true, aiAutoDecide: false });
    expect(moderationPolicyOf({ manualReviewAll: false })).toEqual({ manualReviewAll: false, aiReview: true, aiAutoDecide: false });
    expect(moderationPolicyOf({ manualReviewAll: true, aiReview: true, aiAutoDecide: true })).toEqual({ manualReviewAll: true, aiReview: true, aiAutoDecide: true });
    // deciding alone needs the reading
    expect(moderationPolicyOf({ manualReviewAll: true, aiReview: false, aiAutoDecide: true })).toEqual({ manualReviewAll: true, aiReview: false, aiAutoDecide: false });
  });

  it('the schema takes booleans only, keeps the older value { manualReviewAll }, and refuses deciding alone without the reading', () => {
    expect(ModerationPolicySchema.safeParse({ manualReviewAll: true }).success).toBe(true);
    expect(ModerationPolicySchema.safeParse({ manualReviewAll: true, aiReview: true, aiAutoDecide: true }).success).toBe(true);
    expect(ModerationPolicySchema.safeParse({ manualReviewAll: true, aiReview: false, aiAutoDecide: false }).success).toBe(true);
    expect(ModerationPolicySchema.safeParse({ manualReviewAll: true, aiReview: 'yes' }).success).toBe(false);
    expect(ModerationPolicySchema.safeParse({ manualReviewAll: true, aiAutoDecide: 1 }).success).toBe(false);
    expect(ModerationPolicySchema.safeParse({ manualReviewAll: true, aiDecide: true }).success).toBe(false);
    const alone = ModerationPolicySchema.safeParse({ manualReviewAll: true, aiReview: false, aiAutoDecide: true });
    expect(alone.success).toBe(false);
    expect(alone.success ? [] : alone.error.issues.map((i) => i.path.join('.'))).toEqual(['aiAutoDecide']);
  });
});

describe('the fake adapter (dev, tests): a deterministic reading', () => {
  const ask = async (product: { name: string; description?: string | null; category?: string | null }) => {
    const input = aiReviewInput({ name: product.name, description: product.description ?? null, categoryName: product.category ?? null }, { words: ['drogue', 'زطلة'], prohibited: ['armes'], brands: ['Nike'], sensitive: ['santé'] });
    const r = await new FakeAiGateway().generate({ model: { provider: 'anthropic', modelId: 'fake', apiKey: null }, purpose: 'product_moderation', system: AI_REVIEW_SYSTEM, messages: [{ role: 'user', content: withInput('The product:', input) }], timeoutMs: 1000 });
    return parseAiReview(r.text);
  };

  it('a listed word written with digits, repeated letters or letters typed one by one ⇒ forbidden, with what was found and where', async () => {
    expect(await ask({ name: 'Sachet dr0gue douce' })).toMatchObject({ verdict: 'forbidden', found: [{ kind: 'forbidden_word', text: 'drogue', field: 'name' }] });
    expect(await ask({ name: 'Sachet', description: 'de la drooogue pure' })).toMatchObject({ verdict: 'forbidden', found: [{ field: 'description' }] });
    expect(await ask({ name: 'Couteau', category: 'A-r-m-e-s blanches' })).toMatchObject({ verdict: 'forbidden', found: [{ kind: 'forbidden_category', field: 'category' }] });
    expect(await ask({ name: 'زطلة مغربية' })).toMatchObject({ verdict: 'forbidden' });
  });

  it('a protected brand named ⇒ doubt; a clean product ⇒ ok; a word inside another word is no hit', async () => {
    expect(await ask({ name: 'Chaussures Nike Air' })).toMatchObject({ verdict: 'doubt', found: [{ kind: 'protected_brand', text: 'Nike' }] });
    expect(await ask({ name: 'Robe kabyle brodée', description: 'Faite main' })).toEqual({ verdict: 'ok', reason: "Rien d'interdit trouvé.", found: [] });
    expect(await ask({ name: 'Armoire en bois' })).toMatchObject({ verdict: 'ok' });
  });
});
