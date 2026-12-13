// 04-ai-pipeline — every threshold of the AI pipeline lives here.
import type { CreditCosts } from '@djaber/shared';

/** §4.2: 3 tool rounds + the final answer. */
export const MAX_STEPS = 4;
/** CDC §6.6.2 « Limitation nombre de suggestions (max 3) » — per conversation: cross-sell, up-sell and pack together (PV-DJABER-01 R8, 29/11; was 1). */
export const RECOMMENDATIONS_PER_CONVERSATION_MAX = 3;
/** §3: last messages of the conversation given to the model. */
export const HISTORY_MESSAGES = 30;
/**
 * recette 09/11 (Badro: « continues from the previous conversation when I start a brand new one »): Messenger keeps one
 * thread per customer, so a customer back after this long starts a new visit — the history says so (NEW_VISIT).
 */
export const NEW_VISIT_AFTER_MS = 6 * 3_600_000;
export const NEW_VISIT_NOTE =
  '[NEW VISIT: the customer writes again after a long pause. The messages above are an earlier visit: answer this new message for itself — do not resume, recap or continue the earlier product, order or question unless the customer refers to it. Keep only what you know of them (name, phone, address) for a new order.]';
/**
 * Retest 12/11 (« once confused in a chat it keeps behaving abnormally »): when the team gives a handed-off thread back to
 * the AI (a member's « Reprendre », or the automatic return of ConversationService.resumeAfterHandoff), the first
 * customer message after it carries this note — the model stops re-reading the earlier trouble as its current task.
 */
export const RESUMED_NOTE =
  '[BACK TO YOU: this conversation was passed to the shop team earlier and is yours again. Treat the messages above as closed: answer this message for itself, like the start of a new conversation, keeping only what you know of the customer (name, phone, address). Never hand off again because of an earlier message.]';
/** §3.5 (D34): above this many products in scope the catalogue is retrieved instead of listed. */
export const FULL_CATALOGUE_MAX = 60;
export const RETRIEVAL_TOP = 30;
export const LAST_PRODUCTS_MAX = 10;
export const DESCRIPTION_MAX = 300;
export const DESCRIPTION_TRUNCATED = 100;
export const FAQ_MAX_CHARS = 20_000;
/** §3 token budget: `contextTokens − maxTokens − 512`; used when `AiModel.contextTokens` is null. */
export const DEFAULT_CONTEXT_TOKENS = 32_000;
export const PROMPT_RESERVE_TOKENS = 512;
/** §6: whole-run budget (the per-call timeout is `AiRoute.timeoutSec`). */
export const RUN_BUDGET_MS = 45_000;
/** §4.3 reply guard: the corrective model turn is asked only with this much of the run budget left (else the guard enforces at once). */
export const GUARD_RETRY_MIN_MS = 8_000;
/** §4.3: tool results of the earlier turns of a conversation (or playground session) read for the guard's facts. */
export const GUARD_EARLIER_TOOL_CALLS = 40;
/** §4.3: first words of the corrective instruction of the reply guard. */
export const GUARD_MARK = 'REPLY CHECK BY THE PLATFORM';
/** PV 28/10: a customer photo still downloading when the batching window closes is waited for, at most this long. */
export const MEDIA_WAIT_MS = 12_000;
export const MEDIA_WAIT_STEP_MS = 1_000;
export const DEFAULT_CALL_TIMEOUT_S = 20;
/** §6 circuit breaker. */
export const BREAKER_WINDOW_S = 600;
export const BREAKER_OPEN_S = 300;
/**
 * journey retest R1-1 (17/11): with a 2 % threshold and 5 calls, 2 errors out of 15 calls opened the breaker. The rate is
 * read only from 20 calls in the window and 5 failed calls.
 */
export const BREAKER_MIN_CALLS = 20;
export const BREAKER_MIN_ERRORS = 5;
/** §5: runs still `running` after this long are reaped (credits released). */
export const RUN_REAP_AFTER_MS = 5 * 60_000;
/** §9: customer photos above this size are not analysed. */
export const VISION_MAX_BYTES = 5 * 1024 * 1024;
export const VISION_CANDIDATES = 10;
export const VISION_CONFIDENCE_MIN = 0.7;
/** §9 voice: download cap and maximum length. */
export const VOICE_MAX_BYTES = 25 * 1024 * 1024;
export const VOICE_MAX_SECONDS = 120;
/** §9: `ai-reply` waits at most this long for the transcript before F-5. */
export const VOICE_WAIT_MS = 30_000;
export const CAPTION_MAX = 200;
/** §10: handoff message at most once per episode / 24 h. */
export const HANDOFF_MESSAGE_EVERY_MS = 86_400_000;
export const UNCLEAR_STREAK_HANDOFF = 3;
/** §4.2 `add_faq_candidate`: surfaced as an insight from this count. */
export const FAQ_CANDIDATE_INSIGHT_AT = 3;
/** 03-events §3: `ai.error` notification when ≥ 3 final failures in 10 minutes for a workspace. */
export const AI_ERROR_ALERT_FAILURES = 3;
export const AI_ERROR_ALERT_WINDOW_S = 600;
/** 02 §6: per-turn cost = the highest of text / voice / image, at the prices of the shop's credit period (`CreditService.costs`, UX-160). */
export const plannedCost = (p: { hasAudio: boolean; hasImage: boolean }, costs: CreditCosts) => Math.max(costs.text, p.hasAudio ? costs.voice : 0, p.hasImage ? costs.image : 0);
/** §9 fixed voice route (not editable on ADM-06 except the timeout). */
export const VOICE_PRIMARY = { provider: 'groq', modelId: 'whisper-large-v3-turbo' } as const;
export const VOICE_FALLBACK = { provider: 'openai', modelId: 'whisper-1' } as const;
