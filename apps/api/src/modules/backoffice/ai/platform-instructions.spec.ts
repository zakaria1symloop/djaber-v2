// Back office V3 (docs/specs/15-back-office-v3.md §5.6) — the general instructions of the AI in the system prompt of a shop's
// agent. Two cases are proven on the real builder (`PromptBuilder.build`, the one the reply job and the playground share):
//  1. no text (absent, null, empty, blanks) ⇒ the prompt is byte-for-byte the one assembled from the sections of before;
//  2. a text ⇒ one delimited PLATFORM RULES block, after the rules of the code and before everything the shop wrote.
import { BO_AI_INSTRUCTIONS_MAX } from '@djaber/shared';
import { PromptBuilder, SECTION_ORDER, type HistoryMessage } from '../../ai/prompt/prompt-builder';
import type { PromptContext } from '../../ai/prompt/prompt.types';
import { cardTemplateSection, closingSection, crossSellSection, handoffSection, imageRuleSection } from '../../ai/prompt/sections/behaviour';
import { catalogueSection } from '../../ai/prompt/sections/catalogue';
import { languageSection, outputContractSection } from '../../ai/prompt/sections/contract';
import { DEFAULT_GENERAL_RULES, identitySection } from '../../ai/prompt/sections/identity';
import { customInstructionsSection, faqSection, policiesSection } from '../../ai/prompt/sections/knowledge';
import { deliverySection, orderRulesSection } from '../../ai/prompt/sections/orders';
import { editorTextOf, instructionsTextOf, isFullInstructions, normalizeInstructions, PLATFORM_RULES_CLOSE, PLATFORM_RULES_OPEN, platformInstructionsOf, platformRulesSection } from './platform-instructions';

const P1 = '11111111-1111-7111-8111-111111111111';
const ctx = (over: Partial<PromptContext> = {}): Omit<PromptContext, 'descriptionMax'> => ({
  agent: {
    name: 'Vendeur Pro',
    displayName: 'Lina',
    personality: 'friendly',
    customInstructions: '- Toujours proposer la livraison stop-desk.',
    productCardTemplate: null,
    closingInstructions: null,
    humanHandoffRules: null,
    imageRecognition: true,
    policies: { delivery: 'Livraison 58 wilayas, 48 h.' },
    capabilities: {},
    orderFields: [],
    maxQtyPerOrder: null,
    maxAmountPerOrder: null,
    riskyClientBehavior: null,
    recapMode: null,
    handoffRules: [],
    handoffKeywords: [],
    businessHours: null,
    outOfStockBehavior: 'suggest_alternative',
    showMissingVariants: true,
  },
  workspace: { name: 'Boutique Yasmine', freeDeliveryThreshold: 8000, senderWilaya: 'Alger', systemMessages: {} },
  faqs: [{ question: 'Livrez-vous le vendredi ?', answer: 'Non, du samedi au jeudi.' }],
  catalogue: { count: 1, full: true, products: [{ id: P1, name: 'Robe satin bordeaux', sku: 'ROB-001', price: 4500, oldPrice: null, stock: 7, description: 'Robe longue en satin.', hasVariants: false, variants: [], imageUrl: null, imageKey: null, sellOutOfStock: false, category: 'Robes', also: [] }] },
  lang: 'fr',
  locale: 'fr',
  now: new Date('2026-12-23T10:00:00Z'),
  outOfHours: false,
  unclearStreak: 0,
  ...over,
});
const HISTORY: HistoryMessage[] = [
  { author: 'customer', text: 'Salam' },
  { author: 'ai', text: 'Salam ! Que cherchez-vous ?' },
];
const MODEL = { contextTokens: 128_000, maxTokens: 1200 };
const build = (over: Partial<PromptContext> = {}) => PromptBuilder.build(ctx(over), HISTORY, 'Vous avez la robe bordeaux ?', MODEL);

/** The system prompt as it was assembled before the platform block existed: the 14 sections of 04-ai-pipeline §3, in order. */
const promptOfBefore = (): string => {
  const c: PromptContext = { ...ctx(), firstReply: false, descriptionMax: 300 };
  return [
    identitySection(c),
    policiesSection(c),
    customInstructionsSection(c),
    faqSection(c),
    catalogueSection(c),
    deliverySection(c),
    orderRulesSection(c),
    imageRuleSection(c),
    crossSellSection(c),
    cardTemplateSection(c),
    closingSection(c),
    handoffSection(c),
    languageSection(c),
    outputContractSection(c),
  ]
    .filter(Boolean)
    .join('\n\n');
};

describe('general instructions of the AI — prompt block', () => {
  it('no text: the system prompt is byte-for-byte the prompt of before (absent, null, empty, blanks only)', () => {
    const before = promptOfBefore();
    const plain = build();
    expect(plain.system).toBe(before);
    expect(plain.sections.map((s) => s.key)).not.toContain('platform_rules');
    for (const none of [undefined, null, '', '   ', '\n\n \t\n']) {
      const b = build({ platformInstructions: none });
      expect(b.system).toBe(before);
      expect(b.cachePrefix).toBe(plain.cachePrefix);
      expect(b.messages).toEqual(plain.messages);
      expect(b.sections).toEqual(plain.sections);
      expect(b.estimatedTokens).toBe(plain.estimatedTokens);
    }
  });

  it('a text: one delimited block, after the rules of the code and before the shop policies and the owner instructions', () => {
    const text = 'Tu ne promets jamais un délai que la boutique n’a pas donné.\nTu ne parles ni de politique ni de religion.';
    const b = build({ platformInstructions: text });
    const block = `${PLATFORM_RULES_OPEN}\n${text}\n${PLATFORM_RULES_CLOSE}`;
    expect(b.system.split(PLATFORM_RULES_OPEN)).toHaveLength(2);
    expect(b.system).toContain(block);
    // everything else is the prompt of before, untouched
    expect(b.system.replace(`${block}\n\n`, '')).toBe(promptOfBefore());
    const at = b.system.indexOf(PLATFORM_RULES_OPEN);
    expect(at).toBeGreaterThan(b.system.indexOf('Never invent anything'));
    expect(at).toBeLessThan(b.system.indexOf('SHOP POLICIES'));
    expect(at).toBeLessThan(b.system.indexOf('OWNER INSTRUCTIONS'));
    expect(b.system.indexOf(PLATFORM_RULES_CLOSE)).toBeLessThan(b.system.indexOf('SHOP POLICIES'));
    // its own section, second in the fixed order, inside the part the provider caches
    const keys = b.sections.map((s) => s.key);
    expect(keys.slice(0, 3)).toEqual(['identity', 'platform_rules', 'policies']);
    expect(keys).toEqual(SECTION_ORDER.filter((k) => keys.includes(k)));
    expect(b.cachePrefix).toContain(block);
    // the conversation is not touched
    expect(b.messages).toEqual(build().messages);
  });

  it('the block is the same for a shop without policies or instructions of its own', () => {
    const b = PromptBuilder.build({ ...ctx(), agent: { ...ctx().agent, customInstructions: '', policies: {} }, platformInstructions: 'Reste poli.' }, [], 'salam', MODEL);
    expect(b.system).toContain(`${PLATFORM_RULES_OPEN}\nReste poli.\n${PLATFORM_RULES_CLOSE}`);
    expect(b.system).not.toContain('OWNER INSTRUCTIONS');
  });
});

describe('general instructions of the AI — the original text and the text that replaces it (24/12/2026)', () => {
  const SUGGEST = '- When it fits, suggest one product that goes with what they chose (from the CATALOGUE or the recommendations), in one sentence, never more than once';

  it('the original text is the conversation rules of the code, minus the one rule that reads a shop option; it is saved as it is', () => {
    expect(DEFAULT_GENERAL_RULES.startsWith('HOW TO TALK')).toBe(true);
    expect(DEFAULT_GENERAL_RULES).toContain('- Never invent anything');
    expect(DEFAULT_GENERAL_RULES).not.toContain('{SUGGEST_ONCE}');
    expect(DEFAULT_GENERAL_RULES).not.toContain('When it fits, suggest one product');
    // what the editor shows can be saved untouched: normalising changes nothing and the length is under the limit
    expect(normalizeInstructions(DEFAULT_GENERAL_RULES)).toBe(DEFAULT_GENERAL_RULES);
    expect(DEFAULT_GENERAL_RULES.length).toBeLessThan(BO_AI_INSTRUCTIONS_MAX - 2000);
    // every line of the original text is in the prompt of a shop today
    const system = build().system;
    for (const line of DEFAULT_GENERAL_RULES.split('\n')) expect(system).toContain(line);
  });

  it('no text of their own (absent, null): the prompt is the one of before, byte for byte', () => {
    const before = promptOfBefore();
    for (const none of [undefined, null]) expect(build({ generalRules: none }).system).toBe(before);
  });

  it('a text of their own takes the place of the conversation rules; the suggestion rule of the shop option follows it; nothing else moves', () => {
    const own = 'HOW TO TALK:\n- Always answer in one sentence.\n- Never talk about politics.';
    const b = build({ generalRules: own });
    expect(b.system).toContain(`${own}\n${SUGGEST}`);
    expect(b.system).not.toContain('- Read the whole conversation before answering');
    expect(b.system).not.toContain(PLATFORM_RULES_OPEN);
    // identity (who + personality) before, the shop's own sections after, all untouched
    const plain = build();
    expect(b.sections.map((x) => x.key)).toEqual(plain.sections.map((x) => x.key));
    expect(b.sections.slice(1)).toEqual(plain.sections.slice(1));
    expect(b.system.indexOf('You are "Lina"')).toBe(0);
    expect(b.system.indexOf(own)).toBeLessThan(b.system.indexOf('SHOP POLICIES'));
    expect(b.messages).toEqual(plain.messages);
  });

  it('the suggestion rule keeps the option of each shop', () => {
    const own = 'Be brief.';
    const perDay = PromptBuilder.build({ ...ctx(), workspace: { ...ctx().workspace, options: { suggestionCount: 'per_day' } as never }, generalRules: own }, HISTORY, 'salam', MODEL).system;
    expect(perDay).toContain(`${own}\n${SUGGEST} a day.`);
  });

  it('an erased text (danger zone): no conversation rule at all, the rest of the prompt stays', () => {
    const b = build({ generalRules: '  \n ' });
    expect(b.system).not.toContain('HOW TO TALK');
    expect(b.system).not.toContain('When it fits, suggest one product');
    expect(b.system.indexOf('You are "Lina"')).toBe(0);
    expect(b.sections.slice(1)).toEqual(build().sections.slice(1));
  });

  it('stored value ⇒ what the prompt gets and what the editor shows', () => {
    // nothing saved: the rules of the code, the editor on the original text
    expect(platformInstructionsOf(undefined, false)).toEqual({ rules: null, extra: '' });
    expect(editorTextOf(undefined, false)).toBe(DEFAULT_GENERAL_RULES);
    // a value saved before 24/12 (no mode): an extra block after the rules of the code; the editor shows both, in one piece
    expect(isFullInstructions({ text: 'Reste poli.' })).toBe(false);
    expect(platformInstructionsOf({ text: ' Reste poli. ' })).toEqual({ rules: null, extra: 'Reste poli.' });
    expect(editorTextOf({ text: 'Reste poli.' })).toBe(`${DEFAULT_GENERAL_RULES}\n\nReste poli.`);
    expect(platformInstructionsOf({ text: '' })).toEqual({ rules: null, extra: '' });
    expect(editorTextOf({ text: '' })).toBe(DEFAULT_GENERAL_RULES);
    // a value saved since: the text replaces the rules — the original text saved as it is leaves the prompt alone
    expect(platformInstructionsOf({ text: DEFAULT_GENERAL_RULES, mode: 'full' })).toEqual({ rules: null, extra: '' });
    expect(platformInstructionsOf({ text: 'Be brief. ', mode: 'full' })).toEqual({ rules: 'Be brief.', extra: '' });
    expect(platformInstructionsOf({ text: '', mode: 'full' })).toEqual({ rules: '', extra: '' });
    expect(editorTextOf({ text: 'Be brief.', mode: 'full' })).toBe('Be brief.');
    expect(editorTextOf({ text: '', mode: 'full' })).toBe('');
  });
});

describe('general instructions of the AI — text rules', () => {
  it('normalises what is saved: line ends, trailing blanks, outer blank lines, the maximum length', () => {
    expect(normalizeInstructions('  a \r\nb\t\r\n\r\n')).toBe('a\nb');
    expect(normalizeInstructions(null)).toBe('');
    expect(normalizeInstructions(undefined)).toBe('');
    expect(normalizeInstructions('x'.repeat(BO_AI_INSTRUCTIONS_MAX + 50))).toHaveLength(BO_AI_INSTRUCTIONS_MAX);
  });

  it('reads the stored value; anything malformed is an empty text', () => {
    expect(instructionsTextOf({ text: 'abc' })).toBe('abc');
    for (const bad of [null, undefined, 'abc', 12, {}, { text: 12 }, []]) expect(instructionsTextOf(bad)).toBe('');
  });

  it('no block without a text', () => {
    for (const none of [undefined, null, '', ' \n ']) expect(platformRulesSection(none)).toBe('');
    expect(platformRulesSection(' Reste poli. ')).toBe(`${PLATFORM_RULES_OPEN}\nReste poli.\n${PLATFORM_RULES_CLOSE}`);
  });
});
