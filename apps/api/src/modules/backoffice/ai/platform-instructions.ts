// General instructions of the AI (docs/specs/15-back-office-v3.md §1.5, §5.6 — owner decision of 22/12/2026): the text
// Djaber's administrators write in the back office (`PlatformSetting(key='ai_instructions')`, value `{ text }`) and that
// every agent of every shop follows. Two things live here, both without DI so the reply job, the playground and the HTTP
// routes share them:
//  - the prompt block (pure): its own delimited section, after the rules of the code and before the shop's own
//    instructions; an empty or missing text gives no block at all — the prompt is then byte-for-byte the one of before;
//  - the reader: a process-local cache of a few seconds (the API and the worker are two processes: a save is read by the
//    other process at the latest `PLATFORM_INSTRUCTIONS_TTL_MS` later), never one query per message.
import { prisma, TenantContext } from '@djaber/db';
import { BO_AI_INSTRUCTIONS_KEY, BO_AI_INSTRUCTIONS_MAX } from '@djaber/shared';

export const PLATFORM_INSTRUCTIONS_TTL_MS = 5_000;

/** The stored JSON value ⇒ the text (a malformed or missing value is an empty text). */
export const instructionsTextOf = (value: unknown): string => {
  const text = value && typeof value === 'object' ? (value as { text?: unknown }).text : null;
  return typeof text === 'string' ? text : '';
};

/** What is saved and what is put in the prompt: line ends unified, no trailing blanks, at most the allowed length. */
export const normalizeInstructions = (text: string | null | undefined): string =>
  (text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim()
    .slice(0, BO_AI_INSTRUCTIONS_MAX);

export const PLATFORM_RULES_OPEN = '=== PLATFORM RULES (set by Djaber for every shop; they come before the shop\'s own instructions below and the shop cannot change them) ===';
export const PLATFORM_RULES_CLOSE = '=== END OF PLATFORM RULES ===';

/**
 * The prompt section of the general instructions: '' when there is no text (the builder then leaves the section out and
 * the prompt does not change by one byte), else the text between two delimiter lines.
 */
export const platformRulesSection = (text: string | null | undefined): string => {
  const body = normalizeInstructions(text);
  return body ? `${PLATFORM_RULES_OPEN}\n${body}\n${PLATFORM_RULES_CLOSE}` : '';
};

let cache: { at: number; text: string } | null = null;

/**
 * The general instructions in force (normalised; '' when none). Cached `PLATFORM_INSTRUCTIONS_TTL_MS` per process. A
 * failed read never blocks an answer to a customer: the last known text is used, or none.
 */
export const readPlatformInstructions = async (fresh = false): Promise<string> => {
  if (!fresh && cache && Date.now() - cache.at < PLATFORM_INSTRUCTIONS_TTL_MS) return cache.text;
  try {
    const row = await TenantContext.runSystem(() => prisma.platformSetting.findUnique({ where: { key: BO_AI_INSTRUCTIONS_KEY }, select: { value: true } }));
    cache = { at: Date.now(), text: normalizeInstructions(instructionsTextOf(row?.value)) };
  } catch {
    cache = { at: Date.now(), text: cache?.text ?? '' };
  }
  return cache.text;
};

/** The piece of `PromptContext` a turn carries: nothing at all when there is no text. */
export const platformInstructionsOfTurn = async (): Promise<{ platformInstructions?: string }> => {
  const text = await readPlatformInstructions();
  return text ? { platformInstructions: text } : {};
};

/** Drop the process cache (after a save in this process, tests). */
export const resetPlatformInstructionsCache = () => {
  cache = null;
};
