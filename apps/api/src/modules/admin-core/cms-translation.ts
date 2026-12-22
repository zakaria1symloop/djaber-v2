// ADM-08 AI translation of a CMS entry (QA 21/12, point 32a). The model wrote free text (« Answer with the translation
// only ») and whatever came back was stored as the title and the body: on 26/10 its reasoning ended up in the English title
// of an announcement. The answer is now asked for as ONE JSON object and validated here before anything is stored:
//   { "locale": "<ar|en>", "title": "…", "body": "…" }
// - the fields of the target language only (`locale` echoes it; no other key);
// - the limits of the manual input (`AdminPutCmsLocaleSchema`: title ≤ 300, body ≤ 100 000) and a one-line title, like the
//   title field of the editor;
// - both fields present (the French source has both: `translate` refuses an entry without them);
// - an answer cut by the token limit is never read (half a text);
// - the text is in the target language's script (Arabic letters for `ar`, not mostly Arabic for `en`) and is not the
//   French source sent back.
// Anything else fails the job (`VALIDATION_ERROR`, `details.reason = translation_invalid`, `details.why`) and the entry
// keeps its texts.
import { z } from 'zod';
import { AdminPutCmsLocaleSchema } from '@djaber/shared';
import { withInput } from '../ai/provider/ai.gateway';
import { extractJson, parseJsonObject } from '../ai/structured-output';

export type TranslationLocale = 'ar' | 'en';
export type TranslationSource = { title: string; body: string };
/**
 * Why an answer is refused: `no_json` (no readable JSON object) · `truncated` (cut by the token limit) · `fields` (a key that
 * is not asked for) · `locale` (not the target language's object) · `title` / `body` (missing, empty or over the limit) ·
 * `language` (not written in the target language).
 */
export type TranslationFailure = 'no_json' | 'truncated' | 'fields' | 'locale' | 'title' | 'body' | 'language';
export type ParsedTranslation = { ok: true; value: TranslationSource } | { ok: false; why: TranslationFailure };

const TARGET: Record<TranslationLocale, string> = { ar: 'Arabic (Modern Standard, Algerian audience)', en: 'English' };

export const translationSystem = (loc: TranslationLocale) =>
  [
    `You translate one entry of a website (a title and a body) from French to ${TARGET[loc]}.`,
    'Keep Markdown, HTML tags, links and {placeholders} unchanged. Translate nothing else and add nothing.',
    `Answer with ONE JSON object and nothing around it — no explanation, no reasoning, no code fence: {"locale":"${loc}","title":"…","body":"…"}`,
    '"title": the translated title, on one line, 300 characters at most. "body": the translated body.',
  ].join('\n');
/** The French source as one JSON line (the project's convention for non-reply calls, `withInput`). */
export const translationMessage = (fr: TranslationSource) => withInput('Translate this entry.', { title: fr.title, body: fr.body });

const Answer = z.object({ locale: z.string(), title: z.string(), body: z.string() }).strict();
const Limits = AdminPutCmsLocaleSchema.pick({ title: true, body: true });
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;
/** Below this many letters in the French source the script of the answer proves nothing (« FAQ », a brand name). */
const LANGUAGE_MIN_LETTERS = 20;

const failureOf = (reason: string): TranslationFailure => (reason === 'schema:title' ? 'title' : reason === 'schema:body' ? 'body' : reason === 'schema:locale' ? 'locale' : reason.startsWith('schema:') ? 'fields' : 'no_json');

/** The answer object: the first `{…}` of the text that is the asked object (a model may write a note with braces before it). */
const answerOf = (text: string) => {
  const first = parseJsonObject(text, Answer);
  if (first.ok) return first;
  let rest = text;
  for (let i = 0; i < 5; i++) {
    const raw = extractJson(rest);
    if (!raw) break;
    rest = rest.slice(rest.indexOf(raw) + raw.length);
    const next = parseJsonObject(rest, Answer);
    if (next.ok) return next;
  }
  return first;
};

/**
 * `finishReason`: the provider's (`length` = cut by the token limit). `checkLanguage`: off for the fake adapter, whose text
 * is the French one marked « [AR] … ».
 */
export function parseTranslation(text: string, loc: TranslationLocale, fr: TranslationSource, o: { finishReason?: string; checkLanguage?: boolean } = {}): ParsedTranslation {
  if (o.finishReason === 'length') return { ok: false, why: 'truncated' };
  const answer = answerOf(text);
  if (!answer.ok) return { ok: false, why: failureOf(answer.reason) };
  if (answer.value.locale.trim().toLowerCase() !== loc) return { ok: false, why: 'locale' };
  const limits = Limits.safeParse({ title: answer.value.title, body: answer.value.body });
  if (!limits.success) return { ok: false, why: limits.error.issues[0]?.path[0] === 'body' ? 'body' : 'title' };
  const { title, body } = limits.data;
  if (!title || /[\r\n]/.test(title)) return { ok: false, why: 'title' };
  if (!body) return { ok: false, why: 'body' };
  if (o.checkLanguage !== false) {
    const source = `${fr.title}\n${fr.body}`;
    const out = `${title}\n${body}`;
    if (count(source, /\p{L}/gu) >= LANGUAGE_MIN_LETTERS) {
      const arabic = count(out, /\p{Script=Arabic}/gu) / Math.max(1, count(out, /\p{L}/gu));
      if (loc === 'ar' ? arabic < 0.1 : arabic > 0.5) return { ok: false, why: 'language' };
      if (out.trim() === source.trim()) return { ok: false, why: 'language' };
    }
  }
  return { ok: true, value: { title, body } };
}
