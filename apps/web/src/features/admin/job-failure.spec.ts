// QA 21/12, point 32a: a refused AI translation tells the admin why, instead of the bare text of an error code.
import { describe, expect, it } from 'vitest';
import type { TFunction } from '@/lib/format-message';
import { jobFailureMessage } from './job-failure';

const KNOWN = new Set(['admin.job.failed.translation_invalid', 'admin.job.failed.translation_provider', 'error.VALIDATION_ERROR', 'error.INTERNAL', 'error.CMS_LOCALE_MISSING']);
const t = Object.assign((key: string, params?: Record<string, unknown>) => `<${key}${params ? ` ${JSON.stringify(params)}` : ''}>`, { has: (key: string) => KNOWN.has(key) }) as unknown as TFunction;

describe('jobFailureMessage', () => {
  it('a job that says why ⇒ the sentence of its reason, with the language and the cause', () => {
    const r = jobFailureMessage(t, { code: 'VALIDATION_ERROR', details: { reason: 'translation_invalid', locale: 'en', why: 'title' } });
    expect(r.detailed).toBe(true);
    expect(r.message).toContain('admin.job.failed.translation_invalid');
    expect(r.message).toContain('"locale":"en"');
    expect(r.message).toContain('"why":"title"');
  });
  it('a reason without `why` still fills the placeholders', () => {
    expect(jobFailureMessage(t, { code: 'AI_PROVIDER_ERROR', details: { reason: 'translation_provider', locale: 'ar' } }).message).toBe('<admin.job.failed.translation_provider {"locale":"ar","why":"","reason":"translation_provider"}>');
  });
  it('no reason, or one without a sentence ⇒ the message of the code, with its placeholders', () => {
    expect(jobFailureMessage(t, { code: 'CMS_LOCALE_MISSING', params: { locales: 'fr' } })).toEqual({ message: '<error.CMS_LOCALE_MISSING {"locales":"fr"}>', detailed: false });
    expect(jobFailureMessage(t, { code: 'VALIDATION_ERROR', details: { reason: 'something_else' } })).toEqual({ message: '<error.VALIDATION_ERROR>', detailed: false });
  });
  it('an unknown code or no error at all ⇒ « Erreur interne »', () => {
    expect(jobFailureMessage(t, { code: 'P2002' }).message).toBe('<error.INTERNAL>');
    expect(jobFailureMessage(t, null).message).toBe('<error.INTERNAL>');
  });
});
