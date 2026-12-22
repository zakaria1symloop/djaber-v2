import { describe, expect, it } from 'vitest';
import type { TFunction } from '@/lib/i18n';
import { insightDetail } from './insight-detail';

// the key and its params, so the mapping is checked without the catalogue
const t = Object.assign((key: string) => `<${key}>`, { has: (key: string) => key === 'error.AI_PROVIDER_TIMEOUT' || key === 'agents.insights.detail.reported' }) as unknown as TFunction;

describe('insight detail in words', () => {
  it('handoff codes of the pipeline get the inbox reason label', () => {
    expect(insightDetail(t, 'off_catalogue')).toBe('<inbox.handoff.reason.off_catalogue>');
    expect(insightDetail(t, 'customer_request')).toBe('<inbox.handoff.reason.human_request>');
    expect(insightDetail(t, 'refund')).toBe('<inbox.handoff.reason.refund>');
    expect(insightDetail(t, 'blocked_word:arnaque')).toBe('<inbox.handoff.reason.blocked_word> · arnaque');
  });
  it('an FAQ candidate has its own label; free text and empty values stay as they are', () => {
    expect(insightDetail(t, 'faq_candidate')).toBe('<agents.insights.detail.faqCandidate>');
    expect(insightDetail(t, 'fournisseur indisponible 18:40–19:05')).toBe('fournisseur indisponible 18:40–19:05');
    expect(insightDetail(t, '  ')).toBeNull();
    expect(insightDetail(t, null)).toBeNull();
  });
  it('UX-059: a code nobody mapped is never shown as such', () => {
    expect(insightDetail(t, 'unclear_streak')).toBe('<inbox.handoff.reason.unclear>');
    expect(insightDetail(t, 'some_new_reason')).toBe('<inbox.handoff.reason.transfer>');
    expect(insightDetail(t, 'other')).toBe('<inbox.handoff.reason.transfer>');
    expect(insightDetail(t, 'AI_PROVIDER_TIMEOUT')).toBe('<error.AI_PROVIDER_TIMEOUT>');
    expect(insightDetail(t, 'SOME_UNKNOWN_CODE')).toBeNull();
  });
  it('fix 22/12 (SAFE-03): the insight of an AI answer reported by the team says so, never its code', () => {
    expect(insightDetail(t, 'reported_by_team:ai_incorrect')).toBe('<agents.insights.detail.reported>');
    expect(insightDetail(t, 'reported_by_team:inappropriate_content')).toBe('<agents.insights.detail.reported>');
  });
  it('full-test 15/11 AGENTS-14: AI error causes are said in words', () => {
    expect(insightDetail(t, 'malformed_output:no_json')).toBe('<agents.insights.detail.malformed>');
    expect(insightDetail(t, 'provider_error:503 overloaded_error')).toBe('<agents.insights.detail.providerError>');
    expect(insightDetail(t, 'timeout')).toBe('<agents.insights.detail.providerError>');
  });
});
