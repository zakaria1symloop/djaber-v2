// General instructions of the AI (docs/specs/15-back-office-v3.md §1.5, §5.6 — owner decisions of 22/12 and 24/12/2026): the
// text Djaber's administrators edit in the back office (`PlatformSetting(key='ai_instructions')`) and that every agent of
// every shop follows. Its ORIGINAL TEXT is the conversation rules written in the code (`DEFAULT_GENERAL_RULES`): the editor
// opens on it, and as long as nothing else was saved the prompt is the one of before, byte for byte.
//  - value `{ text, mode: 'full' }` (every save since 24/12/2026): the text takes the place of the conversation rules;
//  - value `{ text }` (saved before): an extra delimited block after the rules of the code — kept as it is in the prompts
//    until the next save, and shown in the editor as « original text + that block ».
// Two things live here, both without DI so the reply job, the playground and the HTTP routes share them: the pure text
// rules, and the reader — a process-local cache of a few seconds (the API and the worker are two processes: a save is read
// by the other process at the latest `PLATFORM_INSTRUCTIONS_TTL_MS` later), never one query per message.
import { prisma, TenantContext } from '@djaber/db';
import { BO_AI_INSTRUCTIONS_KEY, BO_AI_INSTRUCTIONS_MAX } from '@djaber/shared';
import { DEFAULT_GENERAL_RULES } from '../../ai/prompt/sections/identity';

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

/** A value saved since 24/12/2026: its text takes the place of the conversation rules of the code. */
export const isFullInstructions = (value: unknown): boolean => !!value && typeof value === 'object' && (value as { mode?: unknown }).mode === 'full';

/**
 * The text the editor shows for a stored value — what the agents follow, in one piece: no row ⇒ the original text; a
 * `full` value ⇒ its text (possibly empty: everything was erased); an older value ⇒ the original text followed by its block.
 */
export const editorTextOf = (value: unknown, stored = true): string => {
  if (!stored) return DEFAULT_GENERAL_RULES;
  const text = normalizeInstructions(instructionsTextOf(value));
  if (isFullInstructions(value)) return text;
  return text ? `${DEFAULT_GENERAL_RULES}\n\n${text}` : DEFAULT_GENERAL_RULES;
};

/** What a turn carries: `rules` = the text that replaces the conversation rules (null ⇒ those of the code); `extra` = the older extra block. */
export type PlatformInstructions = { rules: string | null; extra: string };
const NONE: PlatformInstructions = { rules: null, extra: '' };

/** Stored value ⇒ what the prompt gets. The original text saved as it is ⇒ the rules of the code (same prompt, byte for byte). */
export const platformInstructionsOf = (value: unknown, stored = true): PlatformInstructions => {
  if (!stored) return NONE;
  const text = normalizeInstructions(instructionsTextOf(value));
  if (!isFullInstructions(value)) return { rules: null, extra: text };
  return { rules: text === DEFAULT_GENERAL_RULES ? null : text, extra: '' };
};

let cache: { at: number; value: PlatformInstructions } | null = null;

/**
 * The general instructions in force. Cached `PLATFORM_INSTRUCTIONS_TTL_MS` per process. A failed read never blocks an
 * answer to a customer: the last known text is used, or the rules of the code.
 */
export const readPlatformInstructions = async (fresh = false): Promise<PlatformInstructions> => {
  if (!fresh && cache && Date.now() - cache.at < PLATFORM_INSTRUCTIONS_TTL_MS) return cache.value;
  try {
    const row = await TenantContext.runSystem(() => prisma.platformSetting.findUnique({ where: { key: BO_AI_INSTRUCTIONS_KEY }, select: { value: true } }));
    cache = { at: Date.now(), value: platformInstructionsOf(row?.value, !!row) };
  } catch {
    cache = { at: Date.now(), value: cache?.value ?? NONE };
  }
  return cache.value;
};

/** The piece of `PromptContext` a turn carries: nothing at all while the original text is in force. */
export const platformInstructionsOfTurn = async (): Promise<{ platformInstructions?: string; generalRules?: string }> => {
  const { rules, extra } = await readPlatformInstructions();
  return { ...(extra ? { platformInstructions: extra } : {}), ...(rules !== null ? { generalRules: rules } : {}) };
};

/** Drop the process cache (after a save in this process, tests). */
export const resetPlatformInstructionsCache = () => {
  cache = null;
};
