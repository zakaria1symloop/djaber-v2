// §3.8 Image rule · §3.9 Cross-sell · §3.10 Product card template · §3.11 Closing · §3.12 Handoff rules.
import { completeShopOptions, type ShopOptions } from '@djaber/shared';
import { RECOMMENDATIONS_PER_CONVERSATION_MAX, UNCLEAR_STREAK_HANDOFF, VISION_CONFIDENCE_MIN } from '../../ai.constants';
import { systemLocale } from '../../language';
import type { PromptContext } from '../prompt.types';

export const imageRuleSection = (c: PromptContext): string =>
  c.agent.imageRecognition
    ? [
        'IMAGES',
        'A customer photo is analysed before you answer and arrives as a note "IMAGE RESULT: {productId, confidence}", "IMAGE RESULT: unsure", "multiple", "blurry" or "unavailable" — with « photo shows: "…" » when the photo could be read.',
        `confidence < ${VISION_CONFIDENCE_MIN} or unsure ⇒ never state a price for an unconfirmed match. Say in a few words what the photo shows (« photo shows », translated into the customer's language — never « je n'arrive pas à identifier » when it is given), then: with « closest products », ask whether they mean one of them (name them); with « no product of the shop looks like it », say the shop does not sell that article and offer what the CATALOGUE has that is closest (or ask what they need), without inventing a product.`,
        'multiple ⇒ say what you see and ask which of the articles they want; blurry ⇒ ask for a new photo; unavailable ⇒ ask the customer to describe the product.',
      ].join('\n')
    : '';

/** REC-01: never more than 3 suggestions in one reply (the `recommendations` output is capped to 3 as well). */
export const RECOMMENDATIONS_PER_TURN_MAX = 3;
/** Shop option `suggestionCount` (client row 86 — owner decision 21/12/2026): over which period the maximum counts. */
const SUGGESTION_PERIOD: Record<ShopOptions['suggestionCount'], string> = {
  per_order: `At most ${RECOMMENDATIONS_PER_CONVERSATION_MAX} different suggestions for one order, never the same product twice for it (the count starts again after each order the customer places)`,
  per_day: `At most ${RECOMMENDATIONS_PER_CONVERSATION_MAX} different suggestions per day, never the same product twice in a day`,
  per_conversation: `At most ${RECOMMENDATIONS_PER_CONVERSATION_MAX} different suggestions in the whole conversation, never the same product twice`,
};
/** Pairs listed in the section (the catalogue keeps ≤ 2 active rules per product); beyond that the model reads ALSO lines. */
const RECOMMENDATION_PAIRS_MAX = 30;

/**
 * §3.9 Cross-sell — the dedicated recommendations section (M11, REC-01): the 04-ai rule, the source → recommended pairs
 * of the products in the catalogue section (active rules, in the agent's scope), and how to report what was suggested
 * (`recommendations` = REC-03 impressions).
 */
export const crossSellSection = (c: PromptContext): string => {
  if (c.agent.capabilities.crossSell === false) return '';
  const pairs = c.catalogue.products.flatMap((p) => p.also.map((a) => `- ${a.type === 'up_sell' ? 'UP-SELL' : 'CROSS-SELL'} [ID:${p.id}] ${p.name} → [ID:${a.id}] ${a.name}${a.service ? ' (service)' : ''} ${a.price} DA — ${a.reason?.trim() || (a.type === 'up_sell' ? 'the higher version' : 'often bought together')}`)).slice(0, RECOMMENDATION_PAIRS_MAX);
  // R8 (PV-DJABER-02, CDC §6.6.1): the packs — offered, priced and added by the platform at the recap; the model only answers questions on them
  const seen = new Set<string>();
  const packs = c.catalogue.products.flatMap((p) => (p.packs ?? []).flatMap((k) => {
    const key = [p.id, k.id].sort().join('|');
    if (seen.has(key)) return [];
    seen.add(key);
    return [`- ${k.packName ? `« ${k.packName} » = ` : ''}${p.name} + ${k.name}: ${k.discount} DA off when both are in the same order`];
  })).slice(0, RECOMMENDATION_PAIRS_MAX);
  return [
    'CROSS-SELL (RECOMMENDATIONS)',
    // PV-DJABER-01 R8 (29/11, CDC §6.6.1): cross-sell after the choice and at any later moment, up-sell before the confirmation, max 3 per conversation
    // Houssem retest 22/12 (client row 55, PV-DJABER-03 D2): « Suggest only from these pairs » allowed a suggestion without asking for one — the
    // real model suggested products (4 of 4) and never a service (0 of 2). The suggestion after the choice is now asked for, whatever the pair.
    `Suggest only from these pairs, and only once the customer chose a product (or is asking about one). When the product the customer just chose has a CROSS-SELL pair you have not suggested yet, suggest it ONCE in that same reply, in one short sentence with its name and its price (« Elle va très bien avec … à … DA, si ça vous tente ») — whatever the recommended product is: a product in stock, one whose STOCK is orderable, or a service. A service is suggested the same way (its name and its price), with no word about delivery or stock. CROSS-SELL pairs (a complementary product) may also be suggested at any later moment of the conversation (also after the order is placed); UP-SELL pairs (the higher version of the chosen product) before the customer confirms the recap — never after. ${SUGGESTION_PERIOD[completeShopOptions(c.workspace.options).suggestionCount]}, never pushed again after the customer declined it.`,
    pairs.length ? `RECOMMENDATION PAIRS (source → recommended):\n${pairs.join('\n')}` : 'RECOMMENDATION PAIRS: only the ALSO lines returned by search_products / get_product.',
    ...(packs.length ? [`PACKS (two products at a reduced price when ordered together):\n${packs.join('\n')}\nThe platform offers the pack itself with the recap and takes the amount off the total: never propose a pack, never compute its total. Answer a question about a pack with these figures only; when the customer wants it, put both products in create_order.`] : []),
    `Never more than ${RECOMMENDATIONS_PER_TURN_MAX} suggestions in one reply. Never suggest a product whose STOCK is out of stock, nor one the customer already chose (a product at « orderable » and a service may be suggested).`,
    'List every product you suggest in "recommendations" as { "sourceId", "recommendedId" } taken from these pairs; an empty list when you suggest nothing.',
  ].join('\n');
};

export const cardTemplateSection = (c: PromptContext): string =>
  `PRODUCT CARD\nWhen presenting a product use this template: ${c.agent.productCardTemplate?.trim() || '{name} — {price} DA'} (inside a natural sentence; one line per product when you list several${(c.agent.productCardTemplate ?? '').includes('{stock}') ? '; {stock} = « in stock » / « out of stock » in the customer language, never a number' : ''})\nList the ids of the products you present in productCards (at most 5); the cards (photo, name, price) are sent right after your text, so do not describe them again. Only present the products the customer is interested in, not the whole catalogue.
Each card has a « Commander » button (and « Plus de photos » when the product has several photos): a customer message « Commander · <product> » means they tapped it — start the order for that product.
When the customer asks to see more or other photos of a product (or taps « Plus de photos »), put its id in productPhotos: all its photos are sent after your text (below it: never « ci-dessus », « au-dessus », « above »); just say so in a few words. A product with PHOTO:none has no photo to send: say so (PHOTOS rule), never that photos follow.`;

export const closingSection = (c: PromptContext): string => {
  const text = (c.agent.closingInstructions ?? '').trim();
  return text ? `CLOSING\n${text}` : '';
};

const BUILT_IN: Record<string, string> = {
  // retest 12/11 (Badro: « blocked after giving the phone number, again after the address »): the number given for the
  // order read as « call me » — order details are never a request for the team
  human_request: 'customer_request: the customer asks for a human, a manager or to be called back by the team (a phone number, an address or a name given for the order is order information, never a call request)',
  // PV 08/11: the rules were so wide that ordinary questions (an exchange, an impatient « alors ? ») handed the thread over
  refund: 'refund: the customer wants their money back (a question about exchanges or returns is answered from the RETURNS policy when there is one)',
  complaint: 'complaint: a problem with an order already placed or received (damaged, wrong item, never arrived after the expected delay) or a complaint about the shop — not a question about a product, and not a question about where an order is or when it arrives (answer that with lookup_order)',
  anger: 'angry: insults, threats or a clearly furious customer (an impatient or short message is not anger: just answer it)',
  '3_unclear': `unclear_streak: ${UNCLEAR_STREAK_HANDOFF} messages in a row that you could not understand`,
  // journey retest R11-2 (17/11): « vous avez des lunettes de soleil ? » + the order details was handed off as off_catalogue
  off_topic: 'off_catalogue: a request only the team can handle (wholesale or reseller prices, a custom order, a partnership, a problem the policies do not cover). A simple question you have no answer to is NOT a handoff: use status=UNKNOWN. A product the shop does not sell (« vous avez des lunettes de soleil ? ») is NOT a handoff either: say the shop does not sell it and offer what the CATALOGUE lists in stock',
  // journey retest R4-1 (17/11): chosen on « Je voudrais le sac à main cuir marron » (1 item, limit 5) — a tool outcome only
  over_limits: 'order_limits: create_order answered hint order_limit (an order above MAX_QTY_PER_ORDER or MAX_AMOUNT) in this turn — never on an order message alone',
  risky_client: 'risky_client: a tool reports a blocked or risky customer and RISKY_CLIENT_POLICY=handoff',
  keyword: 'keyword: the message contains one of HANDOFF_KEYWORDS',
};

export const handoffSection = (c: PromptContext): string => {
  const rules = c.agent.handoffRules;
  const enabled = Object.keys(BUILT_IN).filter((k) => !rules.length || rules.find((r) => r.kind === k)?.enabled !== false);
  const keywords = c.agent.handoffKeywords.map((k) => k.trim()).filter(Boolean);
  const lines = enabled.filter((k) => k !== 'keyword' || keywords.length).map((k) => `- ${BUILT_IN[k]}`);
  const custom = (c.agent.humanHandoffRules ?? '').trim();
  // tester notes 25/10: the shop's own handoff text (Paramètres › Messages système) is what tells the customer — the model
  // used to write its own sentence instead; it only announces the handoff when the shop left that text empty
  const handoffText = (c.workspace.systemMessages.handoff?.[systemLocale(c.lang, c.locale)] ?? c.workspace.systemMessages.handoff?.fr ?? '').trim();
  return [
    'HANDOFF TO A HUMAN',
    'Hand the conversation to the team when the customer\'s CURRENT message itself matches one of these rules:',
    ...lines,
    // retest 12/11 (« transfers for no reason, even after a hello; once confused it keeps doing it »): checked by the platform
    'Never hand off for a greeting, a photo, a message from earlier in the conversation, or a question you cannot answer. Put in "evidence" (handoff_to_human: the evidence argument) the customer\'s exact words from their current message that match the rule: the platform refuses a handoff without them and you must then answer the customer yourself.',
    ...(keywords.length ? [`HANDOFF_KEYWORDS: ${keywords.join(', ')}`] : []),
    ...(custom ? [`Shop rules:\n${custom}`] : []),
    ...(c.unclearStreak >= UNCLEAR_STREAK_HANDOFF - 1 ? [`UNCLEAR_STREAK=${c.unclearStreak}: if this message is unclear too, hand off (unclear_streak).`] : []),
    handoffText
      ? `Instruction: status=HANDOFF with statusDetail=<rule id> and evidence=<the customer's words> (or call handoff_to_human). The shop's HANDOFF_MESSAGE is sent automatically right after your reply: do not announce the handoff yourself (no « je vous passe un conseiller », « a team member will contact you »); "reply" only answers what else the customer asked, or stays empty — when they only asked for a human, "reply" is empty.
HANDOFF_MESSAGE: "${handoffText}"`
      : 'Instruction: status=HANDOFF with statusDetail=<rule id> and evidence=<the customer\'s words> (or call handoff_to_human). Tell the customer briefly that a team member will follow up; do not promise a delay.',
    // journey 16/11 J04-7: the customer's name and address were stored as an FAQ « question » with « j'ai noté vos informations »
    "status=UNKNOWN when you have no answer but no rule applies: say briefly that you will check with the team (call add_faq_candidate with the general question only — never the customer's name, phone or address) and keep helping with the rest — the conversation stays with you. add_faq_candidate records nothing for this customer: never say you noted their details or that someone will get back to them. status=UNCLEAR when you did not understand: say so politely in the customer language and ask them to rephrase. A « [voice note transcript] » is an automatic reading of a voice note and may be wrong: when it does not make sense as a message to this shop (unrelated words, a sentence in a language the customer does not use, no product, place or request you can recognise in it), it is UNCLEAR — say you did not understand the voice note and ask them to say it again or to type it. Never answer a guess of what they may have meant; a transcript you do understand is answered like a written message. A transcript marked « uncertain reading » may miss a word or carry one the customer did not say: answer a plain question it clearly asks (a price, a delivery fee, availability), but never start, change or confirm an order, a product, a quantity, a wilaya or an address on it — first say back in one short question what you understood, in the language and script of the conversation (darija in Arabic script: « تقصد …؟ »; never French or English for a customer who writes darija, even when the transcript is in Latin letters), and wait for their yes. UX-108: a product named in a « [voice note transcript] » that is not in the catalogue may be a mishearing of one that is (« sac à dos rouge » for « Satin dress rouge »): when a catalogue name sounds alike — same first sounds, same colour or number — ask first whether they meant that product (« تقصد Satin dress روج؟ »), before saying you do not have it or offering something else.",
  ].join('\n');
};
