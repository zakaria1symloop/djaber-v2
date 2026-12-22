// UX-099 (Houssem live 25/11): the automatic refusal of « drogue » read in English on the French and the Arabic screens.
import { formatMessage, getMessages } from '@djaber/shared';
import { autoRejectedIn, autoRejectionOf, autoRuleOf } from './moderation-message';

const KEY = 'products.form.moderation.autoRejected';
const KEY_CATEGORY = 'products.form.moderation.autoRejectedCategory';
const KEY_CATEGORY_TERM = 'products.form.moderation.autoRejectedCategoryTerm';
type L = 'fr' | 'ar' | 'en';
const LOCALES: L[] = ['fr', 'ar', 'en'];
const stored = (locale: L, word: string, field: string) => formatMessage(getMessages(locale)[KEY]!, { word, field: getMessages(locale)[`products.form.moderation.field.${field}`]! });
const storedCategory = (locale: L, category: string) => formatMessage(getMessages(locale)[KEY_CATEGORY]!, { category });
const storedTerm = (locale: L, word: string, field: string) => formatMessage(getMessages(locale)[KEY_CATEGORY_TERM]!, { word, field: getMessages(locale)[`products.form.moderation.field.${field}`]! });

describe('autoRejectedIn', () => {
  it('writes the system refusal again in the reader language, the merchant word kept as typed', () => {
    const en = stored('en', 'drogues', 'name');
    expect(en).toContain('drogues');
    expect(autoRejectedIn(en, 'fr')).toBe(stored('fr', 'drogues', 'name'));
    expect(autoRejectedIn(en, 'ar')).toBe(stored('ar', 'drogues', 'name'));
    expect(autoRejectedIn(stored('fr', 'arme', 'description'), 'en')).toBe(stored('en', 'arme', 'description'));
    // same language: unchanged
    expect(autoRejectedIn(en, 'en')).toBe(en);
  });

  it('leaves any other message as it is (a moderator wrote it)', () => {
    expect(autoRejectedIn('Photo floue : merci de la remplacer.', 'en')).toBe('Photo floue : merci de la remplacer.');
    expect(autoRejectedIn(null, 'fr')).toBeNull();
    expect(autoRejectedIn('', 'fr')).toBe('');
  });
});

// MOD-031 (workflow test 20/12): a forbidden CATEGORY was refused with the banned-WORD sentence, on both sides
describe('automatic refusal for a forbidden category (MOD-031)', () => {
  it('a blocked word keeps its sentence and rule code', () => {
    expect(autoRejectionOf({ code: 'blocked_word', word: 'arnaque', field: 'name' })).toEqual({ key: KEY, rule: 'auto_banned_word', category: '' });
  });
  it('the product’s own category is forbidden: its own sentence, naming that category', () => {
    expect(autoRejectionOf({ code: 'prohibited_category', word: 'armes', field: 'categoryId' }, ' Armes de chasse ')).toEqual({ key: KEY_CATEGORY, rule: 'auto_banned_category', category: 'Armes de chasse' });
    // category name not found: the listed term names it
    expect(autoRejectionOf({ code: 'prohibited_category', word: 'armes', field: 'categoryId' }, null)).toMatchObject({ key: KEY_CATEGORY, category: 'armes' });
    expect(autoRejectionOf({ code: 'prohibited_category', word: 'armes', field: 'categoryId' }, '  ')).toMatchObject({ category: 'armes' });
  });
  it('a term of a forbidden category in a text of the product: the sentence of the term, with the field', () => {
    expect(autoRejectionOf({ code: 'prohibited_category', word: 'armes', field: 'description' }, 'Chasse')).toEqual({ key: KEY_CATEGORY_TERM, rule: 'auto_banned_category', category: '' });
  });
  it('the three sentences exist in fr / ar / en; the category ones speak of a category, name it and never say « mot interdit »', () => {
    for (const l of LOCALES) {
      const category = storedCategory(l, 'Armes de chasse');
      const term = storedTerm(l, 'armes', 'name');
      expect(category).toContain('Armes de chasse');
      expect(term).toContain('armes');
      expect(term).toContain(getMessages(l)['products.form.moderation.field.name']!);
      for (const text of [category, term]) {
        expect(text).not.toMatch(/\{\w+\}/); // every placeholder filled
        expect(text).not.toBe(stored(l, 'armes', 'name'));
      }
      expect(getMessages(l)['products.moderation.rule.auto_banned_category']).toBeTruthy();
    }
    expect(storedCategory('fr', 'Armes de chasse')).toMatch(/catégorie/i);
    expect(storedTerm('fr', 'armes', 'name')).toMatch(/catégorie/i);
    for (const text of [storedCategory('fr', 'Armes de chasse'), storedTerm('fr', 'armes', 'name')]) expect(text).not.toMatch(/mot interdit/i);
    for (const text of [storedCategory('en', 'Hunting'), storedTerm('en', 'weapons', 'name')]) expect(text).not.toMatch(/banned word/i);
    // what to do: change the category (fr / en checked by words, ar by the category placeholder being the only one)
    expect(storedCategory('fr', 'X')).toMatch(/autre catégorie/i);
    expect(storedCategory('en', 'X')).toMatch(/another category/i);
  });
  it('both category sentences are read again in the reader language', () => {
    for (const from of LOCALES) {
      for (const to of LOCALES) {
        expect(autoRejectedIn(storedCategory(from, 'Univers zqx'), to)).toBe(storedCategory(to, 'Univers zqx'));
        expect(autoRejectedIn(storedTerm(from, 'zqx', 'keywords'), to)).toBe(storedTerm(to, 'zqx', 'keywords'));
        // and the banned-word sentence is still read as itself
        expect(autoRejectedIn(stored(from, 'zqx', 'variants'), to)).toBe(stored(to, 'zqx', 'variants'));
      }
    }
  });
  it('a forbidden category refused before the fix (banned-word sentence « (catégorie) ») is shown with the category sentence', () => {
    for (const from of LOCALES) {
      const old = stored(from, 'zqxcat', 'categoryId');
      expect(autoRejectedIn(old, 'fr')).toBe(storedCategory('fr', 'zqxcat'));
      expect(autoRejectedIn(old, 'fr')).not.toMatch(/mot interdit/i);
      expect(autoRejectedIn(old, 'en')).toBe(storedCategory('en', 'zqxcat'));
    }
    expect(autoRuleOf('auto_banned_word', ['categoryId'])).toBe('auto_banned_category');
    expect(autoRuleOf('auto_banned_word', ['name'])).toBe('auto_banned_word');
    expect(autoRuleOf('auto_banned_category', ['categoryId'])).toBe('auto_banned_category');
    expect(autoRuleOf('counterfeit', ['categoryId'])).toBe('counterfeit');
    expect(autoRuleOf(null, [])).toBeNull();
  });
});
