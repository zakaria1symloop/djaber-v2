// 04-ai-pipeline §3 — prompt assembly. 14 sections in a fixed order (each one a pure function of `prompt/sections`,
// snapshot-tested), then the conversation: the last 30 messages and the current batch as the final `user` message.
// Token budget: `contextTokens − maxTokens − 512`; when exceeded the oldest history goes first, then the FAQ is
// truncated, then the catalogue descriptions are cut to 100 characters.
import type { AgentBusinessHours, AgentCapabilities, AgentHandoffRule, AgentOrderField, AgentPolicies } from '@djaber/shared';
import type { Agent } from '@djaber/db';
import { algiersClock } from '../../../core/time/algiers';
import { platformRulesSection } from '../../backoffice/ai/platform-instructions';
import { DEFAULT_CONTEXT_TOKENS, DESCRIPTION_MAX, DESCRIPTION_TRUNCATED, FAQ_MAX_CHARS, HISTORY_MESSAGES, PROMPT_RESERVE_TOKENS } from '../ai.constants';
import type { AiMessage } from '../provider/ai.gateway';
import type { PromptAgent, PromptContext, PromptSection } from './prompt.types';
import { cardTemplateSection, closingSection, crossSellSection, handoffSection, imageRuleSection } from './sections/behaviour';
import { catalogueSection } from './sections/catalogue';
import { languageSection, outputContractSection } from './sections/contract';
import { identitySection } from './sections/identity';
import { customInstructionsSection, faqSection, policiesSection } from './sections/knowledge';
import { deliverySection, orderRulesSection } from './sections/orders';

export type HistoryMessage = { author: 'customer' | 'ai' | 'human'; text: string; humanName?: string | null };
export type BuiltPrompt = {
  system: string;
  messages: AiMessage[];
  sections: PromptSection[];
  estimatedTokens: number;
  dropped: { history: number; faqChars: number; descriptions: boolean };
  /** full-test 15/11 proposal 13: the cacheable start of `system` (sections up to the catalogue) */
  cachePrefix: string;
  /**
   * QA 21/12 (Groq « 413 … request too large »): the prompt is sized for the model picked for the turn, but the route's other
   * model may answer (the primary failed, or its breaker is open) — and it may have a smaller window (`AiModel.contextTokens`).
   * `fitFor(model, request)` gives what to change in the request about to be sent to `model`: nothing (`{}`) when the model
   * has at least the room the prompt was built for or the request already fits; else the system prompt and the messages
   * trimmed for that model's own budget, in the order of the build (oldest history, then the FAQ, then the descriptions).
   * `request` is the run's current request: its system prompt (the built one + the run's notes) and its messages (the
   * built ones + the tool rounds of the turn), which are kept. Not enumerable: copies and snapshots of a prompt ignore it.
   */
  fitFor?: (model: { contextTokens: number | null }, request: FitRequest) => PromptFit;
};
export type FitRequest = { system: string; messages: AiMessage[]; maxTokens: number };
/** The fields of the provider request to replace — none (`{}`) when the request is sent as it is. */
export type PromptFit = Partial<{ system: string; messages: AiMessage[]; systemCachePrefix: string }>;
/** Sections that stay the same from one turn to the next (the provider caches them): everything up to the catalogue. */
const CACHED_UNTIL: SectionKey = 'catalogue';
export const cachePrefixOf = (sections: PromptSection[]): string => {
  const end = sections.findIndex((s) => s.key === CACHED_UNTIL);
  return end < 0 ? '' : sections.slice(0, end + 1).map((s) => s.text).join('\n\n');
};

/** The 14 sections of §3, in order — plus `platform_rules` (back office V3), present only when Djaber wrote general instructions. */
export const SECTION_ORDER = ['identity', 'platform_rules', 'policies', 'custom_instructions', 'faq', 'catalogue', 'delivery', 'order_rules', 'image_rule', 'cross_sell', 'card_template', 'closing', 'handoff', 'language', 'output_contract'] as const;
export type SectionKey = (typeof SECTION_ORDER)[number];

const obj = <T>(v: unknown, fallback: T): T => (v && typeof v === 'object' ? (v as T) : fallback);

/** `Agent` row → what the sections read (JSON columns typed, defaults applied). */
export const promptAgentOf = (a: Agent): PromptAgent => ({
  // owner request 11/11: the AI only uses names a moderator approved (none yet ⇒ no personal name)
  name: a.approvedName ?? '',
  displayName: a.approvedDisplayName,
  personality: a.personality,
  customInstructions: a.customInstructions,
  productCardTemplate: a.productCardTemplate,
  closingInstructions: a.closingInstructions,
  humanHandoffRules: a.humanHandoffRules,
  imageRecognition: a.imageRecognition,
  policies: obj<AgentPolicies>(a.policies, {}),
  capabilities: obj<Partial<AgentCapabilities>>(a.capabilities, {}),
  orderFields: Array.isArray(a.orderFields) ? (a.orderFields as unknown as AgentOrderField[]) : [],
  maxQtyPerOrder: a.maxQtyPerOrder,
  maxAmountPerOrder: a.maxAmountPerOrder,
  riskyClientBehavior: a.riskyClientBehavior,
  recapMode: a.recapMode,
  handoffRules: Array.isArray(a.handoffRules) ? (a.handoffRules as unknown as AgentHandoffRule[]) : [],
  handoffKeywords: a.handoffKeywords,
  businessHours: a.businessHours && typeof a.businessHours === 'object' ? (a.businessHours as unknown as AgentBusinessHours) : null,
  outOfStockBehavior: a.outOfStockBehavior,
  showMissingVariants: a.showMissingVariants,
});

/** §3.2: true when business hours are set and `now` (Africa/Algiers) is outside them. A `to` before `from` spans midnight. */
export const isOutOfHours = (hours: AgentBusinessHours | null, now: Date): boolean => {
  if (!hours || !Array.isArray(hours.days) || !hours.from || !hours.to) return false;
  const { weekday, hour, minute } = algiersClock(now);
  const at = hour * 60 + minute;
  const min = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  const from = min(hours.from);
  const to = min(hours.to);
  if (from === to) return !hours.days.includes(weekday);
  if (from < to) return !(hours.days.includes(weekday) && at >= from && at < to);
  // overnight: the evening part belongs to today, the morning part to yesterday's opening
  const yesterday = (weekday + 6) % 7;
  return !((hours.days.includes(weekday) && at >= from) || (hours.days.includes(yesterday) && at < to));
};

/** ~3 characters per token (Arabic script and digits tokenise worse than English prose). */
export const estimateTokens = (text: string) => Math.ceil(text.length / 3);

const sectionsOf = (c: PromptContext, faqChars: number): PromptSection[] =>
  (
    [
      ['identity', identitySection(c)],
      // back office V3 (spec 15 §5.6): Djaber's general instructions, their own delimited block after the rules of the code
      // and before everything the shop wrote; no text ⇒ '' ⇒ the section is filtered out and the prompt is unchanged
      ['platform_rules', platformRulesSection(c.platformInstructions)],
      ['policies', policiesSection(c)],
      ['custom_instructions', customInstructionsSection(c)],
      ['faq', faqSection(c, faqChars)],
      ['catalogue', catalogueSection(c)],
      ['delivery', deliverySection(c)],
      ['order_rules', orderRulesSection(c)],
      ['image_rule', imageRuleSection(c)],
      ['cross_sell', crossSellSection(c)],
      ['card_template', cardTemplateSection(c)],
      ['closing', closingSection(c)],
      ['handoff', handoffSection(c)],
      ['language', languageSection(c)],
      ['output_contract', outputContractSection(c)],
    ] as [SectionKey, string][]
  )
    .filter(([, text]) => text)
    .map(([key, text]) => ({ key, text }));

const toMessages = (history: HistoryMessage[], batch: string): AiMessage[] => {
  const out: AiMessage[] = [];
  const push = (role: 'user' | 'assistant', text: string) => {
    const last = out[out.length - 1];
    // providers expect alternating roles: neighbours of the same role are merged
    if (last && last.role === role && typeof last.content === 'string') last.content = `${last.content}\n${text}`;
    else out.push({ role, content: text });
  };
  for (const m of history) {
    if (!m.text.trim()) continue;
    if (m.author === 'customer') push('user', m.text);
    else push('assistant', m.author === 'human' ? `[human: ${m.humanName?.trim() || 'team'}] ${m.text}` : m.text);
  }
  push('user', batch);
  return out;
};

export class PromptBuilder {
  /**
   * `history` = earlier messages of the conversation (oldest first, the batch excluded); `batch` = the customer messages
   * being answered, joined by newlines (voice notes as transcripts, images as `[image]` + their vision note).
   */
  static build(ctx: Omit<PromptContext, 'descriptionMax'>, history: HistoryMessage[], batch: string, model: { contextTokens: number | null; maxTokens: number }): BuiltPrompt {
    const budget = promptBudget(model.contextTokens, model.maxTokens);
    // the prompt for a token budget: oldest history first, then the FAQ, then the descriptions (§3)
    const fit = (limit: number) => {
      let kept = history.slice(-HISTORY_MESSAGES);
      let faqChars = FAQ_MAX_CHARS;
      let descriptionMax = DESCRIPTION_MAX;
      const assemble = () => {
        const sections = sectionsOf({ ...ctx, firstReply: ctx.firstReply ?? !history.some((m) => m.author === 'ai' || m.author === 'human'), descriptionMax }, faqChars);
        const system = sections.map((s) => s.text).join('\n\n');
        const messages = toMessages(kept, batch);
        const tokens = estimateTokens(system) + messages.reduce((n, m) => n + estimateTokens(typeof (m as { content?: unknown }).content === 'string' ? (m as { content: string }).content : ''), 0);
        return { sections, system, messages, tokens };
      };
      let out = assemble();
      while (out.tokens > limit && kept.length) {
        kept = kept.slice(Math.max(1, Math.ceil(kept.length / 4)));
        out = assemble();
      }
      while (out.tokens > limit && faqChars > 0) {
        faqChars = faqChars > 1000 ? Math.floor(faqChars / 2) : 0;
        out = assemble();
      }
      if (out.tokens > limit) {
        descriptionMax = DESCRIPTION_TRUNCATED;
        out = assemble();
      }
      return { ...out, dropped: { history: Math.min(history.length, HISTORY_MESSAGES) - kept.length, faqChars: FAQ_MAX_CHARS - faqChars, descriptions: descriptionMax !== DESCRIPTION_MAX } };
    };
    const out = fit(budget);
    const built: BuiltPrompt = { system: out.system, cachePrefix: cachePrefixOf(out.sections), messages: out.messages, sections: out.sections, estimatedTokens: out.tokens, dropped: out.dropped };
    // QA 21/12 (Groq 413): the same prompt for the route's other model, when its window is smaller (see `BuiltPrompt.fitFor`)
    const fitFor: NonNullable<BuiltPrompt['fitFor']> = (other, request) => {
      // at least the window the prompt was built for (the turn's own model, always): the request is sent as it is
      if ((other.contextTokens ?? DEFAULT_CONTEXT_TOKENS) >= (model.contextTokens ?? DEFAULT_CONTEXT_TOKENS)) return {};
      const limit = promptBudget(other.contextTokens, request.maxTokens);
      const size = estimateTokens(request.system) + request.messages.reduce((n, m) => n + messageTokens(m), 0);
      // the request: [history…, batch, tool rounds of the turn…] under the built system prompt + the run's notes
      const at = request.messages.indexOf(out.messages[out.messages.length - 1]!);
      // it already fits, or the run changed it in a way this builder does not know (another system prompt, no batch): untouched
      if (size <= limit || at < 0 || !request.system.startsWith(out.system)) return {};
      // what the run added stays — its notes after the system prompt, its tool rounds after the batch —: the prompt gets the rest
      const notes = request.system.slice(out.system.length);
      const rounds = request.messages.slice(at + 1);
      const small = fit(Math.max(0, limit - estimateTokens(notes) - rounds.reduce((n, m) => n + messageTokens(m), 0)));
      // nothing left to drop (the fixed sections alone are over this model's limit): the request goes as it is
      if (small.tokens >= out.tokens) return {};
      // the history is the fitted one — or the run's own when it is already shorter (format retry)
      const head = request.messages.slice(0, at);
      const fitted = small.messages.slice(0, -1);
      return { system: `${small.system}${notes}`, messages: [...(fitted.length < head.length ? fitted : head), small.messages[small.messages.length - 1]!, ...rounds], systemCachePrefix: cachePrefixOf(small.sections) };
    };
    Object.defineProperty(built, 'fitFor', { value: fitFor, enumerable: false });
    return built;
  }
}

/** §3 token budget of a prompt for a model: `contextTokens − maxTokens − 512`, never under 2 000. */
export const promptBudget = (contextTokens: number | null, maxTokens: number) => Math.max(2000, (contextTokens ?? DEFAULT_CONTEXT_TOKENS) - maxTokens - PROMPT_RESERVE_TOKENS);

/** Estimated size of one message of a request: its text and, for a tool round, the JSON of the calls / of the result. */
const messageTokens = (m: AiMessage): number => {
  if (m.role === 'tool') return estimateTokens(JSON.stringify(m.result ?? null));
  if (m.role === 'assistant') return estimateTokens(m.content) + (m.toolCalls?.length ? estimateTokens(JSON.stringify(m.toolCalls)) : 0);
  return estimateTokens(typeof m.content === 'string' ? m.content : m.content.map((p) => (p.type === 'text' ? p.text : '')).join('\n'));
};
