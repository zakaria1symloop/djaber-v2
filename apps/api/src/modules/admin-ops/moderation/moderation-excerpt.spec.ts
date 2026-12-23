// MOD-08 — what the moderator reads of an agent prompt (run of 22/12, MOD-109: the 400 characters shown were the block
// the platform generates from the agent settings, never the merchant's sentence that carried the flagged word).
import { compileInstructions } from '../../agents/agent.presenter';
import { PROMPT_EXCERPT_MAX, promptExcerpt } from './moderation.service';

const settings = { languages: ['darija', 'arabizi', 'fr', 'ar'], defaultLanguage: 'fr', tone: 'warm', formality: 'follow_customer', emojiLevel: 'moderate' } as never;

describe('promptExcerpt', () => {
  it('shows the merchant instructions, not the generated « [STYLE] » block stored above them', () => {
    const stored = compileInstructions(settings, 'Toujours proposer la gamme zqxmodabc en premier et rester poli.');
    expect(stored.startsWith('[STYLE')).toBe(true);
    expect(stored.indexOf('zqxmodabc')).toBeGreaterThan(PROMPT_EXCERPT_MAX - 100); // the word sat at the edge of, or past, what was shown
    expect(promptExcerpt(stored)).toBe('Toujours proposer la gamme zqxmodabc en premier et rester poli.');
  });
  it('a text stored without the block is shown as it is, cut at 400 characters', () => {
    expect(promptExcerpt('Rester poli.')).toBe('Rester poli.');
    expect(promptExcerpt('a'.repeat(900))).toHaveLength(PROMPT_EXCERPT_MAX);
  });
  it('an agent with settings only (no text of its own) has an empty excerpt, and nothing breaks on a missing text', () => {
    expect(promptExcerpt(compileInstructions(settings, ''))).toBe('');
    expect(promptExcerpt(null)).toBe('');
    expect(promptExcerpt(undefined)).toBe('');
  });
});
