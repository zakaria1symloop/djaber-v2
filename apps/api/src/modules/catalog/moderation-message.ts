// UX-099 (Houssem live 25/11): the sentence the system writes when it refuses a product for a banned word
// (`products.form.moderation.autoRejected`) is stored once, in the shop's language of that day — the French and the Arabic
// screens then showed « Rejected automatically: « drogues » is a banned word on Djaber (Title)… ». 07-architecture §4: a text the
// server stored is shown in the reader's language. The stored sentence is read back with the template of each language, and
// written again with the reader's one; the merchant's own word stays as typed. Anything else (a moderator's message) is returned
// as it is.
// MOD-031 (workflow test 20/12): a hit of « Catégories interdites » has its own sentences and rule code — it was told with the
// banned-WORD sentence (« « {word} » est un mot interdit … Retirez-le »), on the merchant's page and in the admin queue.
import { formatMessage, getMessages, type AppLocale } from '@djaber/shared';

const KEY = 'products.form.moderation.autoRejected';
/** the category chosen for the product is a forbidden one: `{category}` — what to do: choose another category */
const KEY_CATEGORY = 'products.form.moderation.autoRejectedCategory';
/** a term naming a forbidden category stands in a text of the product: `{word}`, `{field}` */
const KEY_CATEGORY_TERM = 'products.form.moderation.autoRejectedCategoryTerm';
const KEYS = [KEY, KEY_CATEGORY, KEY_CATEGORY_TERM];
const FIELD = 'products.form.moderation.field.';
const CATEGORY_FIELD = `${FIELD}categoryId`;
const LOCALES: AppLocale[] = ['fr', 'ar', 'en'];
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export type AutoRule = 'auto_banned_word' | 'auto_banned_category';
/** What the system writes for a hit of the platform lists: the sentence (i18n key), the rule code kept on the item, the category named. */
export type AutoRejection = { key: string; rule: AutoRule; category: string };

/**
 * 04 §12 « Automatic rejection »: a blocked word keeps its sentence; a forbidden category says so — by the name of the
 * product's own category when that category is the cause (the listed term when the name is unknown), by the term found
 * when it stands in a text of the product.
 */
export const autoRejectionOf = (hit: { code: string; word: string; field: string }, categoryName?: string | null): AutoRejection => {
  if (hit.code !== 'prohibited_category') return { key: KEY, rule: 'auto_banned_word', category: '' };
  if (hit.field === 'categoryId') return { key: KEY_CATEGORY, rule: 'auto_banned_category', category: categoryName?.trim() || hit.word };
  return { key: KEY_CATEGORY_TERM, rule: 'auto_banned_category', category: '' };
};

/**
 * The rule code shown for a system refusal. A refusal stored before MOD-031 kept `auto_banned_word` for a forbidden category:
 * its refused field tells them apart (a blocked word is never found « in the category »).
 */
export const autoRuleOf = (rule: string | null | undefined, rejectedFields: readonly string[]): string | null =>
  rule === 'auto_banned_word' && rejectedFields.includes('categoryId') ? 'auto_banned_category' : (rule ?? null);

export const autoRejectedIn = (message: string | null | undefined, locale: AppLocale): string | null => {
  if (!message) return message ?? null;
  const target = getMessages(locale);
  for (const key of KEYS) {
    for (const l of LOCALES) {
      const source = getMessages(l);
      const template = source[key];
      if (!template) continue;
      const names: string[] = [];
      const body = template
        .split(/(\{\w+\})/)
        .map((part) => {
          const m = /^\{(\w+)\}$/.exec(part);
          if (!m) return escape(part);
          names.push(m[1]!);
          return '(.+?)';
        })
        .join('');
      const hit = new RegExp(`^${body}$`).exec(message.trim());
      if (!hit) continue;
      const params: Record<string, string> = Object.fromEntries(names.map((n, i) => [n, hit[i + 1] ?? '']));
      // the field was stored as its label in the language of the sentence (« Title », « Titre »): its key gives the reader's label
      const fieldKey = params.field ? Object.keys(source).find((k) => k.startsWith(FIELD) && source[k] === params.field) : undefined;
      const field = (fieldKey && (target[fieldKey] ?? getMessages('fr')[fieldKey])) || params.field || '';
      // a forbidden category stored with the banned-word sentence (before MOD-031) is read as what it is; its category name
      // was not kept: the listed term names it
      const shown = key === KEY && fieldKey === CATEGORY_FIELD ? KEY_CATEGORY : key;
      const text = target[shown] ?? getMessages('fr')[shown] ?? (shown === key ? template : null);
      if (!text) return message;
      return formatMessage(text, { word: params.word ?? '', field, category: params.category ?? params.word ?? '' });
    }
  }
  return message;
};
