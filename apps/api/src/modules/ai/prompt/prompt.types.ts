// Input of the prompt sections (04-ai-pipeline §3). Plain data: the sections are pure functions.
import type { AgentBusinessHours, AgentCapabilities, AgentHandoffRule, AgentOrderField, AgentPolicies, AppLocale, ShopOptions } from '@djaber/shared';
import type { Personality } from '@djaber/db';
import type { CatalogueSlice } from '../catalogue.service';
import type { AiLanguage } from '../language';

export type PromptAgent = {
  name: string;
  displayName: string | null;
  personality: Personality;
  customInstructions: string;
  productCardTemplate: string | null;
  closingInstructions: string | null;
  humanHandoffRules: string | null;
  imageRecognition: boolean;
  policies: AgentPolicies;
  capabilities: Partial<AgentCapabilities>;
  orderFields: AgentOrderField[];
  maxQtyPerOrder: number | null;
  maxAmountPerOrder: number | null;
  riskyClientBehavior: 'take_and_flag' | 'handoff' | null;
  recapMode: 'always' | 'when_unsure' | null;
  handoffRules: AgentHandoffRule[];
  handoffKeywords: string[];
  businessHours: AgentBusinessHours | null;
  outOfStockBehavior: 'say_unavailable' | 'suggest_alternative';
  showMissingVariants: boolean;
};
export type PromptFaq = { question: string; answer: string };
export type PromptContext = {
  agent: PromptAgent;
  /** `options`: the shop's options (owner decision 21/12/2026), complete; absent (older callers, tests) ⇒ every option at its default */
  workspace: { name: string; freeDeliveryThreshold: number | null; senderWilaya: string | null; systemMessages: Record<string, Record<string, string>>; options?: ShopOptions };
  faqs: PromptFaq[];
  catalogue: CatalogueSlice;
  lang: AiLanguage;
  /** journey 16/11 J04-3: the customer's message is formal Arabic (MSA), not darija */
  formalArabic?: boolean;
  /** owner 26/11: the customer writes a language the shop did not tick — `lang` is the shop's language, not theirs */
  forcedLanguage?: boolean;
  locale: AppLocale;
  now: Date;
  outOfHours: boolean;
  unclearStreak: number;
  /** no AI / team message yet in the conversation: the shop's welcome goes out right before this reply */
  firstReply?: boolean;
  /** catalogue descriptions cut to this many characters (token budget step 3) */
  descriptionMax: number;
  /** A4: what is already known of the customer (client record + details given in the conversation) */
  customer?: { name?: string; phone?: string; phone2?: string; wilaya?: string; commune?: string; address?: string } | null;
  /** full-test 15/11 AI-CHAT-05: what the customer chose for the order being taken (CURRENT ORDER line) */
  chosen?: { productId: string; variantId: string | null; quantity: number | null }[] | null;
  /**
   * Back office V3 (spec 15 §5.6): the general instructions Djaber's administrators wrote for every shop
   * (`PlatformSetting ai_instructions`). Absent or empty ⇒ no PLATFORM RULES block: the prompt is unchanged.
   */
  platformInstructions?: string | null;
  /**
   * Back office V3 (spec 15 §5.6, 24/12/2026): the general instructions as Djaber's administrators edited them — they take
   * the place of the conversation rules of the code (`DEFAULT_GENERAL_RULES`). Absent ⇒ the rules of the code; '' ⇒ none.
   */
  generalRules?: string | null;
};
export type PromptSection = { key: string; text: string };
