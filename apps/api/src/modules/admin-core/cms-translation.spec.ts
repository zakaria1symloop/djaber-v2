// QA 21/12 (point 32a): the AI translation of a CMS entry was stored as the model wrote it — on 26/10 its reasoning became
// the English title of an announcement. The answer is one JSON object, validated before anything is stored.
import { parseTranslation, translationMessage, translationSystem } from './cms-translation';
import { jobFailure } from './admin-jobs.service';
import { readInput } from '../ai/provider/ai.gateway';

const fr = { title: 'Nouvelle grille tarifaire', body: 'À partir du 1er novembre, les crédits changent : **1 crédit** par message. Voir {lien}.' };
const en = { locale: 'en', title: 'New pricing grid', body: 'From 1 November, credits change: **1 credit** per message. See {lien}.' };
const ar = { locale: 'ar', title: 'شبكة أسعار جديدة', body: 'ابتداءً من 1 نوفمبر تتغير الأرصدة: **رصيد واحد** لكل رسالة. انظر {lien}.' };
const json = (o: unknown) => JSON.stringify(o);

describe('parseTranslation — a valid answer', () => {
  it('the asked object ⇒ its title and body, trimmed', () => {
    expect(parseTranslation(json(en), 'en', fr)).toEqual({ ok: true, value: { title: en.title, body: en.body } });
    expect(parseTranslation(json({ ...ar, title: `  ${ar.title} ` }), 'ar', fr)).toEqual({ ok: true, value: { title: ar.title, body: ar.body } });
  });
  it('a code fence or a sentence around the object is ignored; so is a note with braces before it', () => {
    expect(parseTranslation(`\`\`\`json\n${json(en)}\n\`\`\``, 'en', fr)).toMatchObject({ ok: true, value: { title: 'New pricing grid' } });
    expect(parseTranslation(`I keep {lien} as it is.\n${json(en)}`, 'en', fr)).toMatchObject({ ok: true, value: { title: 'New pricing grid' } });
  });
  it('a title of exactly 300 characters passes (the limit of the manual input)', () => {
    const title = 'New pricing '.repeat(25);
    expect(title.trim().length).toBe(299);
    expect(parseTranslation(json({ ...en, title: `${title.trim()}s` }), 'en', fr)).toMatchObject({ ok: true });
  });
});

describe('parseTranslation — an answer that is refused (nothing is stored)', () => {
  it('26/10: free text — the reasoning of the model, no object ⇒ no_json', () => {
    expect(parseTranslation('The user wants me to translate the title. "Nouvelle grille" means "New grid". New pricing grid', 'en', fr)).toEqual({ ok: false, why: 'no_json' });
    expect(parseTranslation('', 'en', fr)).toEqual({ ok: false, why: 'no_json' });
    expect(parseTranslation('{"locale":"en","title":"New pricing grid","body":"From 1 Nov', 'en', fr)).toEqual({ ok: false, why: 'no_json' });
  });
  it('the reasoning written INTO the title: over 300 characters, or on several lines ⇒ title', () => {
    const reasoning = `Let me think about the best translation of this French title. ${'It could be rendered in several ways. '.repeat(8)}New pricing grid`;
    expect(reasoning.length).toBeGreaterThan(300);
    expect(parseTranslation(json({ ...en, title: reasoning }), 'en', fr)).toEqual({ ok: false, why: 'title' });
    expect(parseTranslation(json({ ...en, title: 'Here is the translation:\nNew pricing grid' }), 'en', fr)).toEqual({ ok: false, why: 'title' });
  });
  it('a missing or empty field ⇒ title / body', () => {
    expect(parseTranslation(json({ locale: 'en', body: en.body }), 'en', fr)).toEqual({ ok: false, why: 'title' });
    expect(parseTranslation(json({ locale: 'en', title: en.title }), 'en', fr)).toEqual({ ok: false, why: 'body' });
    expect(parseTranslation(json({ ...en, title: '   ' }), 'en', fr)).toEqual({ ok: false, why: 'title' });
    expect(parseTranslation(json({ ...en, body: '' }), 'en', fr)).toEqual({ ok: false, why: 'body' });
    expect(parseTranslation(json({ ...en, body: null }), 'en', fr)).toEqual({ ok: false, why: 'body' });
  });
  it('a body over the manual limit (100 000) ⇒ body', () => {
    expect(parseTranslation(json({ ...en, body: 'word '.repeat(20_001) }), 'en', fr)).toEqual({ ok: false, why: 'body' });
  });
  it('not the fields of the target language: another locale, no locale, or extra keys ⇒ locale / fields', () => {
    expect(parseTranslation(json({ ...ar }), 'en', fr)).toEqual({ ok: false, why: 'locale' });
    expect(parseTranslation(json({ title: en.title, body: en.body }), 'en', fr)).toEqual({ ok: false, why: 'locale' });
    expect(parseTranslation(json({ ...en, notes: 'I kept the placeholder' }), 'en', fr)).toEqual({ ok: false, why: 'fields' });
    expect(parseTranslation(json({ en: { title: en.title, body: en.body } }), 'en', fr)).toMatchObject({ ok: false });
  });
  it('the right fields in the wrong language ⇒ language', () => {
    // Arabic asked, English (or the French source) written
    expect(parseTranslation(json({ ...en, locale: 'ar' }), 'ar', fr)).toEqual({ ok: false, why: 'language' });
    expect(parseTranslation(json({ locale: 'ar', ...fr }), 'ar', fr)).toEqual({ ok: false, why: 'language' });
    // English asked, Arabic written; or the French source sent back untouched
    expect(parseTranslation(json({ ...ar, locale: 'en' }), 'en', fr)).toEqual({ ok: false, why: 'language' });
    expect(parseTranslation(json({ locale: 'en', ...fr }), 'en', fr)).toEqual({ ok: false, why: 'language' });
  });
  it('an answer cut by the token limit is never read ⇒ truncated', () => {
    expect(parseTranslation(json(en), 'en', fr, { finishReason: 'length' })).toEqual({ ok: false, why: 'truncated' });
  });
});

describe('parseTranslation — language check limits', () => {
  it('a source too short to judge (a brand name) is not refused for its script', () => {
    expect(parseTranslation(json({ locale: 'ar', title: 'Djaber', body: 'FAQ' }), 'ar', { title: 'Djaber', body: 'FAQ' })).toMatchObject({ ok: true });
  });
  it('an Arabic text that keeps Latin names and a link is Arabic', () => {
    const body = 'يمكنكم الآن الدفع عبر Chargily Pay (CIB / Edahabia). التفاصيل على https://djaber.ai/pricing';
    expect(parseTranslation(json({ locale: 'ar', title: 'الدفع عبر Chargily Pay', body }), 'ar', fr)).toMatchObject({ ok: true });
  });
  it('the fake adapter (French text marked « [AR] … ») is validated without the language check', () => {
    const fake = { locale: 'ar', title: `[AR] ${fr.title}`, body: `[AR] ${fr.body}` };
    expect(parseTranslation(json(fake), 'ar', fr, { checkLanguage: false })).toEqual({ ok: true, value: { title: fake.title, body: fake.body } });
    expect(parseTranslation(json(fake), 'ar', fr)).toEqual({ ok: false, why: 'language' });
  });
});

describe('the request', () => {
  it('asks for one JSON object of the target language and carries the French source as data', () => {
    expect(translationSystem('ar')).toContain('{"locale":"ar","title":"…","body":"…"}');
    expect(translationSystem('en')).toContain('English');
    expect(translationSystem('en')).not.toContain('translation only');
    expect(readInput({ messages: [{ role: 'user', content: translationMessage(fr) }] })).toEqual(fr);
  });
});

describe('jobFailure — what a failed admin job keeps of its error', () => {
  it('code, params and details of an AppException-like error; flat short values only', () => {
    expect(jobFailure({ code: 'VALIDATION_ERROR', params: {}, fields: {}, details: { reason: 'translation_invalid', locale: 'en', why: 'title' } })).toEqual({ code: 'VALIDATION_ERROR', details: { reason: 'translation_invalid', locale: 'en', why: 'title' } });
    expect(jobFailure({ code: 'CMS_LOCALE_MISSING', params: { locales: 'fr' } })).toEqual({ code: 'CMS_LOCALE_MISSING', params: { locales: 'fr' } });
    expect(jobFailure({ code: 'CONFLICT', details: { current: { id: 1 }, text: 'x'.repeat(201), n: 3 } })).toEqual({ code: 'CONFLICT', details: { n: 3 } });
  });
  it('anything else ⇒ INTERNAL', () => {
    expect(jobFailure(new Error('boom'))).toEqual({ code: 'INTERNAL' });
    expect(jobFailure(null)).toEqual({ code: 'INTERNAL' });
  });
});
