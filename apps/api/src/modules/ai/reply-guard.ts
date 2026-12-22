// 04-ai-pipeline §4.3 — the reply guard (weak-points audit 12/11, pattern 1; owner go-ahead 14/11).
//
// About fifty « never / always » sentences of the prompt were held by the model alone: the server checked the JSON shape,
// ≤ 5 cards and (since 12/11) handoffs, nothing of the reply TEXT. This module checks the text before it is stored or
// sent, against what the server knows this turn (the facts):
//   unknown_amount   an amount written as money that is no catalogue price, tool price / fee / total, shop-text amount,
//                    price × quantity (1–50), sum of such lines (+ a delivery fee) or sum of the other amounts of the reply
//   technical_leak   UUID, tool name, CODE_IN_CAPS, output-contract key, raw JSON, prompt marker
//   stock_count      how many units are in stock / left (STOCK_PRIVATE), except the number a tool gave
//   repeat_greeting  a greeting / self-introduction at the start of a reply when the AI already answered this visit
//   self_name        a personal name other than the moderated agent name (none approved ⇒ no personal name at all)
//   language_switch  full-test 15/11 AI-CHAT-04: a clear switch away from the customer's language (arabizi → French…)
//   moroccan_darija  Moroccan words (« chno », « dyal », « walakin ») in an arabizi / Arabic-script reply
//   script_mix       a Latin letter glued inside an Arabic word (« وnعاونك »): fixed by the server, no model turn
//   false_confession full-test 15/11 AI-CHAT-02: « coordonnées inventées », « commande enregistrée par erreur », « la
//                    commande n'existe pas » while an order of this conversation was placed
//   fee_missing      journey 16/11 J03-2: quote_delivery answered this turn but the reply gives none of its fees (« Merci
//                    3la sbr ! … » to « ch7al tawsil l setif ? »): the server adds the fee itself (journey retest R18-3: no
//                    corrective model turn for it alone — AUTO_FIX_RULES)
//   contradicts_customer journey retest R2-3: « rani nestanna numéro ta3ek » right after the number, « ما فهمتش الولاية » after
//                    a phone — a field said not understood / awaited while the customer's message just gave it (or gave
//                    another field and nothing else): one corrective turn, then the sentence is dropped
//   unavailable_offer journey retest R5-1: a sentence names a catalogue product that is out of stock (not orderable beyond
//                    stock) without saying so, and the customer's message did not ask about it (« Je peux vous proposer … notre
//                    parfum Oud 50 ml »): one corrective turn, then the sentence is dropped
//   photo_claim      journey retest R6-2: « Hak tsawer ta3 … », « voici les photos » while this answer sends no photo (no card
//                    nor gallery of a product that has one): one corrective turn, then the sentence is dropped
//   invented_problem journey retest R8-1: « la commande n'est pas encore enregistrée à cause d'un problème technique de notre
//                    côté » while no tool failed (a refused call is an answer, not a breakdown): one corrective turn, then dropped
//   confirm_without_recap journey retest R8-1 / R8-2: « Pouvez-vous répondre « oui » une nouvelle fois ? », « Le récapitulatif …
//                    va venir », « tu confirmes la commande ? » on a turn whose create_order was refused (no recap is shown):
//                    one corrective turn, then dropped (nothing left ⇒ the question for the field create_order asked)
//   family_missing   client row 93 (02/12): « et les vest? » answered with no product — the orderable products of that family / category are
//                    added by the server (no model turn)
//   unrelated_offer  client row 94 (02/12): the asked product is out of stock and the reply offers one of another category (no ALSO pair): the
//                    server drops the offer and asks whether they want to see other products (no model turn)
//   order_claim      journey retest R12-2: « ممتاز، سجلتلك الطلب », « votre commande est bien enregistrée », « tsajlet » on a turn that
//                    created no order (the server writes the confirmation of a placed order itself): one corrective turn, then dropped
// Pure: no I/O. Conservative by design — a false positive costs one corrective model turn and, at worst, a dropped sentence.
import { formatMoney, type ShopOptions } from '@djaber/shared';
import { GUARD_MARK } from './ai.constants';
import { detectLanguage, fixGluedWords, gluedWordIn, fixMoroccan, frenchSentenceIn, languageSwitched, moroccanIn, replyLanguage, SCRIPT_GLUE, serverTextLanguage, withoutArabicValues, withoutFieldWords, withoutLatinValues, wrongDarijaIn, type AiLanguage } from './language';
import type { CatalogueProduct } from './catalogue.service';
import type { PromptContext } from './prompt/prompt.types';
import { sellableVariants } from './prompt/sections/catalogue';
import { offCatalogueWords, productNamedIn, productWanted, productWords } from './product-named';
import { TOOL_ALIASES, TOOL_DEFS } from './tools/tool-registry';
import { confirmation, phonesIn } from './tools/order-confirmation';
import { confirmRequest, money, notedClaim, orderClaim, recapClaim } from './tools/order-confirmation-text';
import { articleless, fold as foldPlace, WILAYA_ALIASES } from './tools/wilaya-aliases';

export type GuardRule = 'unknown_amount' | 'technical_leak' | 'stock_count' | 'repeat_greeting' | 'self_name' | 'language_switch' | 'moroccan_darija' | 'script_mix' | 'false_confession' | 'fee_missing' | 'contradicts_customer' | 'unavailable_offer' | 'photo_claim' | 'invented_problem' | 'confirm_without_recap' | 'order_claim' | 'list_incomplete' | 'greeting_push' | 'family_missing' | 'unrelated_offer';
/** Rules the server fixes itself: no corrective model turn for them alone. */
// journey retest R18-3 (18/11): and a missing fee — the server writes the fee sentence of every owed quote (`enforceReply`) instead of a corrective
// model turn that only re-wrote the reply with the fee (F1b T2 7.8 s, R16 F9)
// Houssem live 23/11 UX-080: and a product list that leaves products out — the server adds them (`enforceReply`)
// UX-079: and an offer pushed on a plain greeting — its sentences are dropped (a short greeting is left)
export const AUTO_FIX_RULES: readonly GuardRule[] = ['script_mix', 'fee_missing', 'list_incomplete', 'greeting_push', 'family_missing', 'unrelated_offer'];
export type LeakKind = 'uuid' | 'tool' | 'code' | 'key' | 'json' | 'marker';
/** `sentence` = index in `splitSentences(reply)`; `value` = the amount / count (never message text) */
export type GuardViolation = { rule: GuardRule; sentence: number; value?: number; kind?: LeakKind };
/** What is kept on `AiRun.meta.guard` (no message text). */
export type GuardOutcome = {
  violations: { rule: GuardRule; value?: number; kind?: LeakKind }[];
  /** the corrective model turn was asked */
  retried: boolean;
  /** violations of the answer finally checked (after the corrective turn) */
  remaining: { rule: GuardRule; value?: number; kind?: LeakKind }[];
  /** rewritten: the corrective answer passed · stripped: sentences / greeting removed · safe_sentence: nothing usable was left · kept: only a greeting / name remained, the reply was sent as is */
  action: 'rewritten' | 'stripped' | 'safe_sentence' | 'kept';
};

export type GuardFacts = {
  lang: AiLanguage;
  /** journey retest R9-1: the shop's locale (`PromptContext.locale`) — the server texts of a `mixed` turn (`serverTextLanguage`) */
  shopLocale?: 'fr' | 'ar' | 'en';
  /** journey 16/11 J04-2: the language of the customer's current message read alone, when it has a clue (none ⇒ undefined) */
  messageLang?: AiLanguage;
  /** unit prices (catalogue products without variants, variants, ALSO lines, tool prices) — multiplied by a quantity 1–50 */
  prices: number[];
  /** amounts allowed as written (prices, tool numbers, shop-text numbers, free-delivery thresholds, discounts, the customer's amounts) */
  amounts: number[];
  /** delivery fees that may be added to a subtotal */
  fees: number[];
  /** free-delivery thresholds (« il vous manque X DA ») */
  thresholds: number[];
  /** unit counts a tool gave (ORDER_INSUFFICIENT_STOCK `available`…): the only counts the reply may state */
  stockCounts: number[];
  /** SKUs, order / tracking numbers, product and variant names (folded): never a technical code */
  tokens: string[];
  /** the moderated agent name (displayName, else name); null ⇒ the AI has no personal name */
  agentName: string | null;
  shopName: string;
  /** the AI (or the team) already answered in this conversation */
  answeredBefore: boolean;
  /** this message opens a new visit (NEW_VISIT) or the first one after the team gave the thread back (RESUMED) */
  freshStart: boolean;
  /** the customer's current message starts with a greeting: greeting back is fine */
  customerGreets: boolean;
  /** « name — price DA » lines for the corrective instruction */
  priceList: string[];
  /** numbers of the orders a tool placed in this conversation (this turn or earlier turns) */
  ordersPlaced?: string[];
  /** journey 16/11 J03-2: the successful quote_delivery answers of THIS turn (not set on a handoff answer) */
  quotes?: QuoteFact[];
  /** journey retest R2-3: the customer's words of the message(s) being answered */
  customerText?: string;
  /** journey retest R2-3: the order fields the answer reports as given (its `customer`) — compared with `customerText` */
  customerFields?: Partial<Record<OrderField, string>>;
  /** journey retest R5-1: the folded names of the catalogue products that are out of stock (and not sold beyond it) */
  unavailable?: string[];
  /** the catalogue names of those products (for the corrective instruction) */
  unavailableNames?: string[];
  /** journey retest R5-1: the folded names of the other catalogue products (an in-stock « Montre connectée » hides « montre ») */
  available?: string[];
  /**
   * journey retest R17-3 (18/11): the folded names of the catalogue products at stock 0 that are sold beyond their stock — orderable when
   * the customer asks for them, never offered as an alternative (N7 « Montre connectée » listed twice for « lunettes de soleil ? »)
   */
  zeroStock?: string[];
  /** their catalogue names (the corrective instruction) */
  zeroStockNames?: string[];
  /**
   * Houssem live 23/11 UX-080 (client list L55 / L93 « la liste des produits oublie des produits »): what the shop sells, when the whole
   * catalogue is in the prompt and it is short — every product that can be ordered (in stock, a service, or sold beyond its stock),
   * with its folded names and its price (`from` = the lowest of several variant prices).
   */
  listable?: { keys: string[]; name: string; price: number; from: boolean }[];
  /** Shop option `outOfStockInList: mentioned` (owner decision 21/12/2026): the out-of-stock products the server adds, marked, to that list; absent with `hidden` */
  soldOut?: { id?: string; keys: string[]; name: string; price: number; from: boolean }[];
  /** client rows 93 / 94 (02/12): the products of the prompt with their family words, category and ALSO pairs */
  shelf?: ShelfProduct[];
  /** client row 93: ids of the products this answer shows as cards */
  shownIds?: string[];
  /** journey retest R17-3: every customer message of the conversation (a product they asked for earlier is no offer) */
  customerHistory?: string;
  /** journey retest R6-2: ids of the products known to have no photo (catalogue / tool imageUrl null) */
  noPhoto?: string[];
  /** journey retest R6-2: this answer sends a photo (a card or a gallery of a product not known to have none); unset ⇒ not checked */
  photoSent?: boolean;
  /** journey retest R6-2: products whose gallery is sent whatever the answer (the customer tapped « Plus de photos ») */
  galleries?: string[];
  /** journey retest R8-1: a tool of this turn really failed (orders module / payment link unavailable): a « problem » may be said */
  systemFailure?: boolean;
  /** journey retest R8-1 / R8-2: a create_order of this turn was refused (no recap, no order): no confirmation may be asked */
  orderRefused?: boolean;
  /** journey retest R8-2: the first field that refusal asked for (clientName, clientPhone, wilayaId, communeName, address, items) */
  missingField?: string;
  /** journey retest R10-2: that refusal was of the product itself (out of stock, not available): nothing is noted */
  productRefused?: boolean;
  /** journey retest R10-2: no server recap waits for a « oui » (none this turn, none of an earlier turn still open, no order placed now) */
  noRecapPending?: boolean;
  /** journey retest R11-3: the folded names (with their variant names) of the products the prompt's CATALOGUE lists, ids included */
  catalogueNames?: string[];
  /** journey retest R14-3: the ids of those products (their description, variants and stock are in the prompt) */
  catalogueIds?: string[];
  /** journey retest R12-2: a server recap of an earlier turn waits for the customer's « oui » */
  recapWaiting?: boolean;
  /** journey retest R12-2: a lookup_order of this turn found the customer's orders (their status may be told) */
  orderLookedUp?: boolean;
  /** journey retest R15-2: the shop is outside its opening hours this turn (`PromptContext.outOfHours`) */
  outOfHours?: boolean;
  /** journey J02r-6: no product sold yet, the shop's products wait for Djaber's first review (`CatalogueSlice.awaitingReview`) */
  awaitingReview?: boolean;
  /** journey retest R15-1: the wilayas an earlier turn of the conversation already quoted (quote_delivery, served or not) */
  quotedWilayas?: number[];
  /** journey retest R15-1 / R15-4: the price of each catalogue product of the prompt (and of its variants) */
  cataloguePrices?: CataloguePrice[];
  /** journey retest R16-1: the wilayas THIS turn's quote_delivery gave as not served at all (their names) */
  notServed?: string[];
  /** journey retest R16-3: the quote_delivery answers of earlier turns of the conversation (latest first), with when they were made */
  earlierQuotes?: { result: unknown; at: string | null }[];
  /** journey retest R16-3: the search_products of earlier turns (latest first): their arguments and the products found */
  earlierSearches?: { args: Record<string, unknown>; products: { id: string; name: string }[] }[];
  /** journey retest R16-3: the free stock of each catalogue product of the prompt and of its variants (null: not tracked) */
  catalogueStock?: CatalogueStock[];
  /** journey retest R16-3: the shop's own free-delivery threshold (a wilaya rule without its own uses it) */
  shopFreeThreshold?: number | null;
  /** Shop options (owner decision 21/12/2026) of the turn; absent ⇒ every option at its default */
  shopOptions?: ShopOptions;
};
/** client rows 93 / 94: a catalogue product as a customer may name its kind — `category` undefined: not known (older callers). */
export type ShelfProduct = { id: string; name: string; keys: string[]; family: string[]; category: string | null | undefined; also: string[]; /** out of stock and not sold beyond it */ out: boolean; price: number; from: boolean };
/** journey retest R16-3: a catalogue product's free stock (null: not tracked) and its variants', sold beyond stock or not. */
export type CatalogueStock = { id: string; stock: number | null; sell: boolean; variants: { id: string; stock: number }[] };
/** journey retest R15-1 / R15-4: a catalogue product's price and its variants' prices. */
export type CataloguePrice = { id: string; name: string; price: number; variants: { id: string; name: string; price: number }[] };
export type OrderField = 'name' | 'phone' | 'wilaya' | 'commune' | 'address';
/** What a successful quote_delivery answered: the reply must give one of its fees (or say it is free). */
export type QuoteFact = { wilaya: string; isStopdesk: boolean; fee: number; free: boolean; stopdeskFee: number | null; /** journey retest R16-1: its Arabic name */ wilayaAr?: string; /** journey retest R18-1: the home-delivery free threshold */ freeFrom?: number };

// --- text helpers -------------------------------------------------------------------------------------------------------------
/** Lower case, Latin accents and Arabic vowel marks removed, hamza / tā' marbūṭa folded, Arabic-Indic digits → Latin. */
export const foldGuard = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f\u064b-\u0655\u0670\u0640]/g, '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/\u066c/g, ',')
    .replace(/\u066b/g, '.')
    .replace(/[\u00a0\u2007\u2009\u202f]/g, ' ')
    .replace(/[\u2019`\u00b4\u02bc]/g, "'")
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase();
/** Same length as the input (positions map 1:1): for the greeting strip. */
const lightFold = (s: string) => s.toLowerCase().replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[’`´ʼ]/g, "'");

/** Sentences with their trailing punctuation and spaces: `splitSentences(t).join('') === t`. « 4.500 DA » is not split. */
export const splitSentences = (text: string): string[] => {
  const out: string[] = [];
  let start = 0;
  for (const m of text.matchAll(/[.!?؟…]+(?=\s|$)\s*|\n+/g)) {
    const end = m.index! + m[0].length;
    if (end > start) out.push(text.slice(start, end));
    start = end;
  }
  if (start < text.length) out.push(text.slice(start));
  return out;
};

const B = String.raw`(?<![\p{L}\p{N}_])`;
const E = String.raw`(?![\p{L}\p{N}_])`;

// --- money ----------------------------------------------------------------------------------------------------------------------
const CURRENCY = String.raw`(?:dzd|da|dinars?|دج|د\.ج|د ج|دينارا?|دنانير)`;
const MONEY = new RegExp(String.raw`(?<![\p{L}\p{N}.,])(\d{1,3}(?:[ .,]\d{3})+|\d+)(?:[.,](\d{1,2}))?\s?-?\s*${CURRENCY}(?![\p{L}])`, 'gu');
/** Amounts written as money in a (folded) text: « 4500da », « 4 500 DA », « 4.500 DA », « ٤٥٠٠ دج », « 4500 dinars ». */
export const moneyAmounts = (folded: string): number[] =>
  [...folded.matchAll(MONEY)].map((m) => Number(m[1]!.replace(/[ .,]/g, '')) + (m[2] ? Number(m[2]) / 10 ** m[2].length : 0));
/** Every number of a text (digits, any grouping), for shop texts and the customer's words. */
export const numbersIn = (folded: string): number[] => [...folded.matchAll(/(?<![\p{N}])(\d{1,3}(?:[ .,]\d{3})+|\d+)(?![\p{N}])/gu)].map((m) => Number(m[1]!.replace(/[ .,]/g, ''))).filter((n) => Number.isFinite(n));

const QTY_MAX = 50;
type Compiled = { amounts: Set<number>; lines: Set<number>; lineList: number[]; fees: number[]; thresholds: number[] };
const cache = new WeakMap<GuardFacts, Compiled>();
const compile = (f: GuardFacts): Compiled => {
  const hit = cache.get(f);
  if (hit) return hit;
  const prices = [...new Set(f.prices.filter((p) => p > 0 && Number.isInteger(p)))];
  const lines = new Set<number>();
  for (const p of prices) for (let q = 1; q <= QTY_MAX; q++) lines.add(p * q);
  const c = { amounts: new Set(f.amounts), lines, lineList: [...lines], fees: [...new Set([0, ...f.fees.filter((x) => x > 0)])].slice(0, 80), thresholds: [...new Set(f.thresholds.filter((x) => x > 0))] };
  cache.set(f, c);
  return c;
};

/** Does some subset (≥ 2 values, or ≥ 1 value + a fee) of `others` sum to `a`? (≤ 12 values) */
const subsetSum = (a: number, others: number[], fees: number[]): boolean => {
  const vals = others.filter((v) => v > 0 && v < a).slice(0, 12);
  const n = vals.length;
  for (let mask = 1; mask < 1 << n; mask++) {
    let sum = 0;
    let count = 0;
    for (let i = 0; i < n; i++) if (mask & (1 << i)) {
      sum += vals[i]!;
      count++;
    }
    if (count >= 2 && sum === a) return true;
    if (fees.some((fee) => fee > 0 && sum + fee === a)) return true;
  }
  return false;
};

/** The reply speaks of free delivery: « il vous manque X DA » against the threshold is then plausible. */
const FREE_WORDS = /gratuit|offert|free|مجان|batel|bla\s*mk?ass/u;

export const amountAllowed = (a: number, facts: GuardFacts, others: number[] = [], o: { freeDelivery?: boolean } = {}): boolean => {
  if (a === 0) return true;
  const c = compile(facts);
  if (c.amounts.has(a) || c.lines.has(a)) return true;
  for (const fee of c.fees) if (fee && a > fee && c.lines.has(a - fee)) return true;
  // « il vous manque 1 500 DA pour la livraison gratuite » (only when the reply speaks of it: it would allow too much)
  if (o.freeDelivery) for (const t of c.thresholds) if (t > a && (c.lines.has(t - a) || c.amounts.has(t - a))) return true;
  // two order lines (+ a fee) not written separately
  for (const s of c.lineList) {
    if (s >= a) continue;
    for (const fee of c.fees) if (a - s - fee > 0 && c.lines.has(a - s - fee)) return true;
  }
  // a total of the amounts written in the same reply (recap lines + fee)
  return subsetSum(a, others, c.fees);
};

// --- technical leaks ------------------------------------------------------------------------------------------------------------
const TOOL_NAMES = [...Object.keys(TOOL_DEFS), ...Object.keys(TOOL_ALIASES)];
const TOOL_RE = new RegExp(`${B}(?:${TOOL_NAMES.join('|')})${E}`, 'u');
const UUID_RE = /(?<![\p{L}\p{N}])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![\p{L}\p{N}])/iu;
const CODE_RE = /(?<![\p{L}\p{N}_-])[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+(?![\p{L}\p{N}_-])/gu;
/** Output-contract and tool-result keys (camelCase: never a word of a customer reply). */
const CONTRACT_KEYS = ['productCards', 'productPhotos', 'statusDetail', 'handoffWords', 'recommendedId', 'sourceId', 'customerConfirmed', 'replacesOrder', 'wilayaId', 'communeId', 'productId', 'variantId', 'orderId', 'isStopdesk', 'stopdeskId', 'stopdeskFee', 'deliveryFee', 'freeFrom', 'trackingUrl', 'trackingNumber', 'duplicateOf', 'beyondStock', 'availableAllVariants', 'availableQuantity', 'otherVariants', 'availableVariants', 'suggestInsight', 'clientPhone', 'clientName', 'secondPhone', 'hasVariants', 'unitPrice', 'orderNumber', 'lastEvent', 'paymentOptions'];
const KEY_RE = new RegExp(`${B}(?:${CONTRACT_KEYS.join('|')})${E}`, 'u');
const JSON_RE = /\{\s*"[A-Za-z_]+"\s*:|"(?:reply|status|intent|confidence|language|evidence|productCards)"\s*:/;
const MARKER_RE = /\[(?:ID|VID):|(?<![\p{L}])VID:|\[tool (?:call|result)|\bIMAGE RESULT\b|\[NEW VISIT|\[BACK TO YOU|\[human:|\bstatus\s*=\s*[A-Z]{3,}|\bstatusDetail\b/u;

export const leakIn = (sentence: string, tokens: Set<string> = new Set()): LeakKind | null => {
  // a link (the tracking page `/s/<token>`) is sent as it is
  const s = sentence.replace(/https?:\/\/\S+/g, ' ');
  if (UUID_RE.test(s)) return 'uuid';
  if (TOOL_RE.test(s)) return 'tool';
  if (KEY_RE.test(s)) return 'key';
  if (JSON_RE.test(s)) return 'json';
  if (MARKER_RE.test(s)) return 'marker';
  for (const m of s.matchAll(CODE_RE)) if (!tokens.has(foldGuard(m[0])) && ![...tokens].some((t) => t.includes(foldGuard(m[0])))) return 'code';
  return null;
};

// --- stock counts ---------------------------------------------------------------------------------------------------------------
const N = String.raw`(\d{1,4})(?![\p{N}])`;
const UNIT = String.raw`(?:pieces?|pcs|unites?|exemplaires?|paires?|units?|pairs?|قطع|قطعه|حبات|حبه|وحدات|وحده|7abat|habat|7aba|haba|7bat)`;
const ONLY_FR = String.raw`(?:plus\s+)?(?:que\s+|seulement\s+|encore\s+|juste\s+|uniquement\s+)?`;
/** A word right after the number that makes it no stock count (time, variety, money, percentage). */
const NOT_STOCK = new RegExp(
  String.raw`^\s*(?:%|h${E}|j${E}|min${E}|jours?|heures?|semaines?|mois|minutes?|ans?|days?|hours?|weeks?|months?|years?|tailles?|pointures?|couleurs?|coloris|modeles?|styles?|sizes?|colou?rs?|models?|designs?|wilayas?|${CURRENCY}${E}|ايام|يوم|ساعات|ساعه|اسابيع|اسبوع|شهر|الوان|لون|مقاسات|قياسات|مقاس|احجام|موديلات|ayam|iyam|ayyam|sa3at|sa3a|swaye3|jma3|chhar|couleur|taille)`,
  'u',
);
/** After « we have N » / « عندنا N » / « kayen N »: only a unit, a stock word or the end make it a count. */
const COUNT_TAIL = new RegExp(String.raw`^\s*(?:$|[.!?؟،,;:)…]|${UNIT}${E}|left|in\s+stock|en\s+stock|disponibles?|dispo${E}|برك|فقط|bark|berk|متوفر|باقي|ba9yin)`, 'u');
/** The number right after these words is a size / model, not a count (« taille 38 en stock »). */
const SIZE_BEFORE = /(?<![\p{L}\p{N}])(?:taille|pointure|size|mesure|numero|n°|no|modele|model|ref|reference|la|le|en|مقاس|قياس|المقاس|القياس|نمره|رقم|t)\s*$/u;

const STOCK_WORD = /^\s*(?:left|remaining|available|in\s+stock)(?![\p{L}])/u;
const PRICE_TAIL = new RegExp(String.raw`^(?:[\s.,\u00a0\u202f]\d{3})*\s*${CURRENCY}${E}`, 'u');
type StockPattern ={ re: RegExp; tail: 'free' | 'not_stock' | 'count' };
const P = (src: string, tail: StockPattern['tail']): StockPattern => ({ re: new RegExp(src, 'gu'), tail });
const STOCK_PATTERNS: StockPattern[] = [
  // fr
  P(String.raw`${B}il\s+(?:ne\s+)?(?:nous\s+)?en\s+reste\s+${ONLY_FR}${N}`, 'not_stock'),
  P(String.raw`${B}il\s+(?:ne\s+)?(?:nous\s+)?reste\s+${ONLY_FR}${N}`, 'count'),
  P(String.raw`${B}(?:nous\s+|on\s+)?en\s+(?:avons|a)\s+${ONLY_FR}${N}`, 'not_stock'),
  P(String.raw`${B}il\s+y\s+en\s+a\s+${ONLY_FR}${N}`, 'not_stock'),
  P(String.raw`${B}${N}\s+${UNIT}\s+(?:sont\s+)?(?:encore\s+|toujours\s+)?(?:disponibles?|dispo|en\s+stock|restante?s?|qui\s+restent|de\s+dispo)${E}`, 'free'),
  P(String.raw`${B}${N}\s+(?:${UNIT}\s+)?en\s+stock${E}`, 'free'),
  P(String.raw`${B}stock\s*(?::|=|de|restant\s*:?|disponible\s*:?)\s*${N}`, 'free'),
  P(String.raw`${B}${N}\s+derniere?s?\s+${UNIT}`, 'free'),
  P(String.raw`${B}quantites?\s+(?:disponibles?|en\s+stock|restantes?)\s*:?\s*${N}`, 'free'),
  // en
  P(String.raw`${B}only\s+${N}\s+(?:[a-z]+\s+)?(?:left|remaining|in\s+stock)${E}`, 'not_stock'),
  P(String.raw`${B}${N}\s+(?:[a-z]+\s+)?(?:left\s+in\s+stock|in\s+stock|left|remaining)${E}`, 'not_stock'),
  P(String.raw`${B}we\s+(?:still\s+|only\s+|just\s+)*have\s+(?:only\s+|just\s+|still\s+)?${N}`, 'count'),
  P(String.raw`${B}there\s+(?:are|is)\s+(?:only\s+|just\s+|still\s+)?${N}\s+(?:[a-z]+\s+)?(?:left|remaining|in\s+stock|available)${E}`, 'not_stock'),
  P(String.raw`${B}stock\s*(?::|=|of)\s*${N}`, 'free'),
  // ar / darija (folded)
  P(String.raw`${B}(?:باقي|باقيين|باقيه|بقاو|بقات|بقا|بقي|يبقي|تبقي|متبقي|متبقيه|مازال|مازالو|مازالوا|مازالت|مزال)\s+(?:غير\s+|برك\s+|فقط\s+|حتي\s+|عندنا\s+)?${N}`, 'not_stock'),
  P(String.raw`${B}(?:كاين|كاينين|كاينه|عندنا|متوفر|متوفره|متوفرين|متاح|متاحه|موجود|موجوده|موجودين)\s+(?:غير\s+|برك\s+|فقط\s+|حتي\s+)?${N}`, 'count'),
  P(String.raw`${B}${N}\s+${UNIT}\s+(?:برك\s+|فقط\s+|غير\s+)?(?:باقي|باقيين|باقيه|بقاو|متوفره|متوفرين|متوفر|متاحه|متاحين|موجودين|موجوده|في\s+المخزون|فالستوك|في\s+الستوك|ف\s+الستوك|برك|فقط)`, 'free'),
  P(String.raw`${B}(?:المخزون|الستوك|ستوك)\s*:?\s*${N}`, 'free'),
  P(String.raw`${B}${N}\s+(?:${UNIT}\s+)?(?:في\s+المخزون|فالستوك|في\s+الستوك)`, 'free'),
  // arabizi
  P(String.raw`${B}(?:ba9i|baqi|ba9yin|baqyin|ba9ya|b9aw|bqaw|b9at|bqat|b9a|mazal|mazalou|mazalo|mazalet|mazel|mzal)\s+(?:ghir\s+|gher\s+|bark\s+|berk\s+|ghi\s+)?${N}`, 'not_stock'),
  P(String.raw`${B}(?:kayen|kayn|kaynin|kaynine|3andna|3endna|andna)\s+(?:ghir\s+|gher\s+|bark\s+|berk\s+)?${N}`, 'count'),
  P(String.raw`${B}${N}\s+${UNIT}\s+(?:ba9yin|baqyin|b9aw|bqaw|bark|berk|kaynin|disponibles?|dispo)${E}`, 'free'),
];

/** Unit counts stated in a (folded) sentence. */
export const stockCounts = (folded: string): number[] => {
  const out: number[] = [];
  for (const p of STOCK_PATTERNS) {
    for (const m of folded.matchAll(p.re)) {
      const n = Number(m[1]);
      const at = m.index! + m[0].lastIndexOf(m[1]!);
      const tail = folded.slice(at + m[1]!.length);
      if (SIZE_BEFORE.test(folded.slice(0, at))) continue;
      // UX-136 retest (06/12, server diag 10:33:46Z « stock_count=2000 »): « service product with no stock: 2 000 دج » — a number followed by a
      // currency is a price, never a stock count (the product's own name holds « stock »)
      if (PRICE_TAIL.test(tail)) continue;
      // « only 2 days left », « the 2 remaining colours »: the word after « left / remaining » counts too
      const after = STOCK_WORD.exec(tail);
      if (p.tail === 'not_stock' && (NOT_STOCK.test(tail) || (after && NOT_STOCK.test(tail.slice(after[0].length))))) continue;
      if (p.tail === 'count' && !COUNT_TAIL.test(tail)) continue;
      if (p.tail === 'count' && NOT_STOCK.test(tail)) continue;
      out.push(n);
    }
  }
  return out;
};

// --- greetings ------------------------------------------------------------------------------------------------------------------
const GREETINGS = [
  're\\s*bonjour', 'bonjour', 'bonsoir', 'salut', 'coucou', 'slt', 'cc', 'bjr', 'bsr', 'bienvenue', 'hello', 'hi', 'hey', 'good\\s+(?:morning|afternoon|evening)', 'welcome', 'greetings',
  'و?عليكم\\s+السلام', 'السلام\\s+عليكم', 'سلام\\s+عليكم', 'سلام', 'مرحبا\\s+بيك', 'مرحبتين', 'مرحبا', 'اهلا\\s+و\\s*سهلا', 'اهلا', 'اهلين', 'هلا', 'صباح\\s+الخير', 'مساء\\s+الخير', 'صباح\\s+النور', 'مساء\\s+النور',
  'wa?\\s*(?:3|a)?l[ia]?[iy]?k[ou]u?m\\s+(?:e?s+)?salam', 'salam(?:ou?|u)?\\s+(?:3|a)?l[ia]?[iy]?k[ou]u?m', 'assalam(?:ou|u)?', 'salam', 'slm', 'salem', 'ahlan', 'ahla', 'ahlin', 'marhba', 'marhaba', 'mar7ba', 'sba[7h]\\s*(?:el|l)\\s*khir', 'msa\\s*(?:el|l)\\s*khir',
];
const GREETING_RE = new RegExp(`^(?:${GREETINGS.join('|')})(?=$|[\\s,!.?؟،:;)\\-—👋🙏😊🌸])`, 'u');
const INTRO_RE = /^(?:je suis|moi c'est|ici|i am|i'm|this is|ana|انا|معاك|m3ak)(?=\s)/u;
const ASSISTANT_RE = /assistant|conseill|vendeu|مساعد|البائع|mosa3id|virtual|virtuel/u;
const LEAD = /^[\s\p{P}\p{S}\p{Emoji_Presentation}]*/u;

// Houssem live 23/11 UX-079 (H-07 16:06 « slt » ⇒ « Je peux te réserver 1 QA 23/11 photos à 5 000 DA, livraison à Alger possible. Tu veux que
// je la réserve ? »; 16:09 « hello » ⇒ « … I can reserve 1 QA 23/11 photos at 5 000 DA for you »): a message that is only a greeting
const SHORT_GREETINGS = new Set(['slt', 'cc', 'bjr', 'bsr', 'yo', 'wesh', 'wech', 'azul', 'saha', 'sa7a', 'sa7it', 'salamo', 'salamou', 'slm', 'hola']);
const SMALL_TALK = new Set(
  ['ca', 'va', 'cv', 'cava', 'bien', 'labas', 'labes', 'la', 'bas', 'wach', 'rak', 'raki', 'rakom', 'kirak', 'kiraki', 'kifach', 'how', 'are', 'you', 'doing', 'tout', 'le', 'monde', 'كيراك', 'كيفاش', 'راك', 'راكي', 'واش', 'لاباس', 'لباس', 'الحال', 'وراك'].map((w) => foldGuard(w)),
);
/** UX-079: the message is only a greeting (« slt », « salam », « hello », « bonjour ça va ? », « السلام عليكم ») — nothing asked, nothing named. */
export const greetingOnly = (text: string | undefined): boolean => {
  let t = lightFold((text ?? '').trim()).replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.split(' ').length > 8) return false;
  let greeted = false;
  while (t) {
    const m = GREETING_RE.exec(t);
    const first = t.split(' ')[0]!;
    if (m) {
      greeted = true;
      t = t.slice(m[0].length).trim();
    }
    else if (SHORT_GREETINGS.has(first)) {
      greeted = true;
      t = t.slice(first.length).trim();
    }
    else if (GREETING_COMPANIONS.has(foldGuard(first)) || SMALL_TALK.has(foldGuard(first))) t = t.slice(first.length).trim();
    else return false;
  }
  return greeted;
};
// Houssem live 25/11 UX-095 (voice note « شحال السوم تاع Recette Sac en cuir » ⇒ a full order recap with the customer's saved name,
// phone and address): a message that only asks a price starts no order
const PRICE_ASK = /(?<![\p{L}\p{N}])(?:ch7al|chhal|ch7el|chehal|chhel|bch7al|bchhal|combien(?!\s+d(?:e\b|'))|prix|tarif|tarifs|soum|souma|essouma|thaman|taman|price|cost|costs|how much)(?![\p{L}\p{N}])|شحال|بشحال|قداش|بقداش|السوم|السومه|سومه|الثمن|ثمن|السعر|سعر|بكم/u;
const ORDER_INTENT = /(?<![\p{L}\p{N}])(?:commande|commander|commandez|ncommandi|ncomandi|nkomandi|nkoumandi|veux|voudrais|prends|prendre|bghit|nbghi|n7eb|nheb|7ab|7abit|habit|nechri|nchri|nachri|nachrih|nediha|reserve|reserver|reservez|order|buy|want|take|confirme|confirmer|valide)(?![\p{L}\p{N}])|نطلب|نكوموندي|نكمندي|بغيت|نحب|حاب|حابه|نشري|نديها|اطلب|احجز|نحجز|طلبيه|طلبيتي|أكد|اكد/u;
/** UX-095: the message only asks how much something costs — no word of ordering, no phone number, no « oui ». */
export const priceQuestionOnly = (text: string | undefined): boolean => {
  const t = lightFold((text ?? '').trim()).normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');
  if (!t || t.split(/\s+/).length > 14) return false;
  // a « oui … » answers the recap that waits, whatever it asks next (« oui merci, c'est livré en combien de jours ? »)
  if (/^(?:oui|ouais|ok|okay|d'accord|daccord|yes|ih|iyh|wah|نعم|ايه|واه)(?![\p{L}\p{N}])/u.test(t)) return false;
  if (!PRICE_ASK.test(t) || ORDER_INTENT.test(t)) return false;
  return !/\d{8,}/.test(t.replace(/[\s.-]/g, ''));
};
/** UX-079: a sentence that offers to sell — an amount, or a word of ordering / reserving / delivering. */
const PUSH_RE = /r[eé]serv|commande|commander|order|livraison|deliver|shipping|tawsil|twassel|nreserv|n7ajz|na7jez|n7jz|ncommand|توصيل|طلبي|الطلب|كوموند|نحجز|احجز|حجز/u;
export const greetingPushes = (parts: string[]): number[] => parts.map((s, i) => (moneyAmounts(foldGuard(s)).length || PUSH_RE.test(foldGuard(s)) || PUSH_RE.test(s.toLowerCase()) ? i : -1)).filter((i) => i >= 0);

/** Length (in the original text) of a greeting / self-introduction opening `text`, 0 when none. */
export const greetingAt = (text: string, agentName?: string | null): number => {
  const lead = LEAD.exec(text)?.[0].length ?? 0;
  const t = lightFold(text.slice(lead));
  const g = GREETING_RE.exec(t);
  if (g) return lead + g[0].length;
  if (INTRO_RE.test(t)) {
    const first = splitSentences(text.slice(lead))[0] ?? '';
    const f = foldGuard(first);
    const name = agentName ? foldGuard(agentName).split(/\s+/)[0] : null;
    if (ASSISTANT_RE.test(f) || (name && name.length > 1 && f.includes(name))) return lead + first.length;
  }
  return 0;
};

// --- self name ------------------------------------------------------------------------------------------------------------------
const NAME = String.raw`([\p{L}][\p{L}'-]*)`;
const CAP_NAME = String.raw`(\p{Lu}[\p{L}'-]*)`;
const SELF_NAME_RES: RegExp[] = [
  new RegExp(String.raw`${B}[Jj]e\s+m'?\s*appelle\s+${NAME}`, 'u'),
  new RegExp(String.raw`${B}[Mm]on\s+(?:pr[eé])?nom\s+(?:est|c'est)\s+${NAME}`, 'u'),
  new RegExp(String.raw`${B}[Mm]oi\s*,?\s*c'est\s+${NAME}`, 'u'),
  new RegExp(String.raw`${B}[Jj]e\s+suis\s+${CAP_NAME}`, 'u'),
  new RegExp(String.raw`${B}(?:[Cc]'est|[Ii]ci)\s+${CAP_NAME}\s*,?\s+(?:de|du|d'|from)\s+(?:la\s+|l'\s*)?(?:boutique|magasin|shop|store|[eé]quipe|team)`, 'u'),
  new RegExp(String.raw`${B}[Mm]y\s+name\s+is\s+${NAME}`, 'u'),
  new RegExp(String.raw`${B}(?:I'm|I\s+am|i'm)\s+${CAP_NAME}`, 'u'),
  new RegExp(String.raw`${B}[Tt]his\s+is\s+${CAP_NAME}\s+(?:from|at|of)${E}`, 'u'),
  new RegExp(String.raw`(?:اسمي|إسمي|سميتي|اسمى)\s+(\p{L}+)`, 'u'),
  new RegExp(String.raw`${B}(?:معاك|معاكم|معك)\s+(\p{L}+)\s+(?:من|م)(?=\s)`, 'u'),
  new RegExp(String.raw`${B}(?:أنا|انا)\s+(\p{L}+)\s*[،,]?\s*(?:مساعد|المساعد|مساعدة|المساعدة|البائع|البائعة)`, 'u'),
  new RegExp(String.raw`${B}(?:smiti|esmi|ismi|asmi)\s+${NAME}`, 'iu'),
  new RegExp(String.raw`${B}m3ak(?:om)?\s+${NAME}\s+(?:men|mn|ta3|de)${E}`, 'iu'),
  new RegExp(String.raw`${B}ana\s+${NAME}\s*,?\s*(?:l'?assistant|assistante|mosa3id)`, 'iu'),
];
/** Words after « je suis / I'm / ana… » that are no personal name. */
const NOT_A_NAME = new Set(
  [
    'assistant', 'assistante', "l'assistant", "l'assistante", 'votre', 'ton', 'ta', 'la', 'le', 'un', 'une', 'ici', 'the', 'your', 'a', 'an', 'virtual', 'virtuel', 'virtuelle', 'conseiller', 'conseillere', 'vendeur', 'vendeuse',
    'here', 'sorry', 'happy', 'glad', 'afraid', 'not', 'sure', 'back', 'available', 'desole', 'desolee', 'ravi', 'ravie', 'heureux', 'heureuse', 'content', 'contente', 'disponible', 'en', 'a', 'la', 'robot', 'bot', 'chatbot',
    'ia', 'ai', "l'ia", 'mosa3id', 'مساعد', 'المساعد', 'مساعده', 'المساعده', 'البائع', 'البائعه', 'روبو', 'روبوت', 'هنا', 'the', 'shop', 'store', 'boutique', 'equipe', 'team', 'still', 'just', 'only', 'also', 'always', 'currently',
  ].map((w) => foldGuard(w)),
);

/** The personal names the reply gives the AI that are not the approved one (folded). */
export const selfNames = (sentence: string, facts: Pick<GuardFacts, 'agentName' | 'shopName' | 'tokens'>): string[] => {
  const allowed = new Set([...(facts.agentName ? foldGuard(facts.agentName).split(/[^\p{L}\p{N}']+/u) : []), ...foldGuard(facts.shopName).split(/[^\p{L}\p{N}']+/u)].filter(Boolean));
  const out: string[] = [];
  const text = sentence.replace(/[’`´ʼ]/g, "'");
  const arabic = (s: string) => /[\u0600-\u06ff]/.test(s);
  for (const re of SELF_NAME_RES) {
    const m = re.exec(text);
    if (!m) continue;
    const name = foldGuard(m[1]!).replace(/^l'/, '');
    if (!name || NOT_A_NAME.has(name) || NOT_A_NAME.has(foldGuard(m[1]!)) || allowed.has(name) || facts.tokens.some((t) => t.split(/\s+/).includes(name))) continue;
    // the approved name written in the other script (« Sara » / « سارة ») cannot be compared: not counted
    if (facts.agentName && arabic(facts.agentName) !== arabic(name)) continue;
    out.push(name);
  }
  return out;
};

/** journey 16/11 J03-2: the quote_delivery answers of this turn (`tools` with their canonical names). */
export const quoteFacts = (tools: { name: string; result: unknown }[]): QuoteFact[] =>
  tools.flatMap((t) => {
    const r = t.result as { ok?: unknown; fee?: unknown; free?: unknown; wilayaName?: unknown; wilayaNameAr?: unknown; isStopdesk?: unknown; stopdeskFee?: unknown; stopdeskAvailable?: unknown; freeFrom?: unknown } | null;
    if (t.name !== 'quote_delivery' || r?.ok !== true || typeof r.fee !== 'number') return [];
    return [{ wilaya: typeof r.wilayaName === 'string' ? r.wilayaName : '', isStopdesk: r.isStopdesk === true, fee: r.fee, free: r.free === true, stopdeskFee: typeof r.stopdeskFee === 'number' && r.stopdeskAvailable !== false ? r.stopdeskFee : null, ...(typeof r.wilayaNameAr === 'string' ? { wilayaAr: r.wilayaNameAr } : {}), ...(typeof r.freeFrom === 'number' && r.freeFrom > 0 && r.free !== true && r.isStopdesk !== true ? { freeFrom: r.freeFrom } : {}) }];
  });
/** The reply gives a fee of one of the quotes (the number with or without « DA », Arabic digits too) or says the delivery is free. */
export const feeGiven = (reply: string, quotes: QuoteFact[]): boolean => {
  const folded = foldGuard(reply);
  const nums = new Set(numbersIn(folded));
  return quotes.some((q) => [q.isStopdesk ? null : q.fee, q.isStopdesk ? q.fee : q.stopdeskFee].some((f) => f !== null && f > 0 && nums.has(f)) || ((q.free || q.fee === 0) && FREE_WORDS.test(folded)));
};
/**
 * journey retest R16-1 (18/11): the quoted wilayas whose fee the reply does not give — one fact per wilaya (its home quote when there is
 * one: it carries the stop-desk fee too). F9 « ch7al tawsil l Setif ? w l Oran stop desk ? w Illizi ? »: three quotes, the reply gave
 * Sétif only — « one fee of any quote » let the Oran stop-desk answer go missing.
 */
export const missingQuotes = (reply: string, quotes: readonly QuoteFact[]): QuoteFact[] => {
  const byWilaya = new Map<string, QuoteFact[]>();
  for (const q of quotes) {
    const k = foldGuard(q.wilaya);
    byWilaya.set(k, [...(byWilaya.get(k) ?? []), q]);
  }
  return [...byWilaya.values()].filter((qs) => !feeGiven(reply, qs)).map((qs) => qs.find((q) => !q.isStopdesk) ?? qs[0]!);
};
/**
 * journey retest R16-1: the quotes whose fee the reply owes — every wilaya the customer's message names (F9: Sétif and Oran), else, when it
 * names none, one fee of any quote (the J03-2 rule: a quote the model made on its own of a wilaya asked earlier needs no fee of its own).
 */
export const owedQuotes = (reply: string, quotes: readonly QuoteFact[], customerText: string | undefined): QuoteFact[] => {
  const said = ` ${foldGuard(customerText ?? '').replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  const named = quotes.filter((q) => [q.wilaya, q.wilayaAr].some((w) => !!w && said.includes(foldGuard(w).replace(/[^\p{L}\p{N}]+/gu, ' ').trim())));
  if (named.length) return missingQuotes(reply, named);
  return quotes.length && !feeGiven(reply, [...quotes]) ? missingQuotes(reply, quotes).slice(0, 1) : [];
};

// --- contradicting the customer (journey retest R2-3) ---------------------------------------------------------------------------
const FIELD_WORDS: Record<OrderField, string> = {
  phone: String.raw`num(?:ero)?|tel(?:ephone)?|phone|number|nemra|ra9m|raqm|رقم|رقمك|الرقم|تليفون|تليفونك|التليفون|الهاتف|هاتفك`,
  wilaya: String.raw`wilaya|ولايه|الولايه|ولايتك`,
  commune: String.raw`commune|baladiya|baladia|بلديه|البلديه|بلديتك`,
  address: String.raw`adresse|l'adresse|ladresse|address|عنوان|عنوانك|العنوان`,
  name: String.raw`nom|name|smitek|smiya|esmek|اسم|اسمك|الاسم`,
};
/** « I did not understand X » (folded text: accents and Arabic marks removed, ى → ي, ة → ه). */
const NOT_UNDERSTOOD = String.raw`n'?ai\s+pas\s+(?:bien\s+|tres\s+bien\s+)?(?:compris|saisi|reconnu)|ne\s+(?:comprends|reconnais)\s+pas|(?:did\s*n'?t|didnt|did\s+not|could\s*n'?t|could\s+not|can'?t|cannot)\s+(?:understand|get|catch|recogni[sz]e)|ma\s*fh[ae]mt(?:ch|ech|ich)|ما\s*فهمتش|ما\s+فهمت|لم\s+افهم|ما\s+عرفتش`;
/** « I am waiting for X ». */
const AWAITING = String.raw`j'?attends?|en\s+attente\s+d|waiting\s+for|n[e]?st[ae]nn?a|نستن[اي]|في\s+انتظار|بانتظار|ننتظر`;
const CLAIM_RES: { kind: 'not_understood' | 'awaiting'; field: OrderField; re: RegExp }[] = (['not_understood', 'awaiting'] as const).flatMap((kind) =>
  (Object.keys(FIELD_WORDS) as OrderField[]).map((field) => ({ kind, field, re: new RegExp(String.raw`(?:${kind === 'not_understood' ? NOT_UNDERSTOOD : AWAITING})[^.!?؟\n]{0,40}?${B}(?:${FIELD_WORDS[field]})${E}`, 'u') })),
);
/** The order fields a sentence says it did not understand / is waiting for. */
export const fieldClaims = (sentence: string): { kind: 'not_understood' | 'awaiting'; field: OrderField }[] => {
  const f = foldGuard(sentence);
  return CLAIM_RES.filter((c) => c.re.test(f)).map(({ kind, field }) => ({ kind, field }));
};
/** The wilaya spellings customers type (letters only: « 06 » is no wilaya inside a phone number). */
const PLACE_ALIASES = Object.keys(WILAYA_ALIASES).map(articleless).filter((a) => /\p{L}/u.test(a));
const placeWords = (t: string) => ` ${foldGuard(t).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
/** The order fields the customer's message gives: a valid phone, a wilaya name, the answer's own `customer` values written in it. */
export const givenFields = (customerText: string, fields: GuardFacts['customerFields'] = {}): Set<OrderField> => {
  const out = new Set<OrderField>();
  if (phonesIn(customerText).size) out.add('phone');
  const w = placeWords(customerText);
  for (const k of ['name', 'wilaya', 'commune', 'address'] as const) {
    const v = fields[k]?.trim();
    if (v && v.length >= 2 && w.includes(placeWords(v))) out.add(k);
  }
  // journey retest R12-1: the articles dropped on both sides (« … ، البليدة »)
  const padded = ` ${articleless(foldPlace(customerText))} `;
  if (PLACE_ALIASES.some((a) => padded.includes(` ${a} `))) out.add('wilaya');
  return out;
};
/** How many words the customer's message has once its phone numbers and the given values are taken out (« 0661234567 » ⇒ 0). */
const restWords = (customerText: string, fields: GuardFacts['customerFields'] = {}) => {
  let w = placeWords(customerText.replace(/\+?\d[\d\s.\-/]{7,}\d/g, ' '));
  for (const v of Object.values(fields)) if (v && v.trim().length >= 2) w = w.replace(placeWords(v), ' ');
  return w.trim().split(/\s+/).filter(Boolean).length;
};

// --- the check --------------------------------------------------------------------------------------------------------------------
/**
 * journey retest R12-2 (17/11): the sentences of a reply that claim the order is registered while no order was created this turn —
 * a sentence naming an order of the conversation (or after this turn's lookup_order, or once an order of the conversation was placed
 * with no newer recap waiting) speaks of that real order; a bare « c'est noté »
 * counts only as the answer to a yes for a recap that waits, or on a turn whose create_order was refused.
 */
export const orderClaimsIn = (parts: string[], facts: Pick<GuardFacts, 'customerText' | 'ordersPlaced' | 'tokens' | 'recapWaiting' | 'orderRefused' | 'orderLookedUp'>): number[] => {
  // an order of this conversation was placed and no newer recap waits: « votre commande est bien enregistrée » speaks of it
  if (facts.orderLookedUp || ((facts.ordersPlaced?.length ?? 0) > 0 && !facts.recapWaiting && !facts.orderRefused)) return [];
  const customerYes = !!facts.customerText && confirmation(facts.customerText) === 'yes' && (!!facts.recapWaiting || !!facts.orderRefused);
  const placed = [...(facts.ordersPlaced ?? []), ...(facts.tokens ?? []).filter((t) => /[a-z]{2,8}-\d{3,}/i.test(t))];
  return parts.flatMap((s, i) => (orderClaim(s, { customerYes, placed }) ? [i] : []));
};
export function checkReply(reply: string, facts: GuardFacts): GuardViolation[] {
  if (!reply.trim()) return [];
  const parts = splitSentences(reply);
  const tokens = new Set(facts.tokens);
  const out: GuardViolation[] = [];
  const money = parts.flatMap((s, i) => moneyAmounts(foldGuard(s)).map((value) => ({ value, sentence: i })));
  const freeDelivery = FREE_WORDS.test(foldGuard(reply));
  money.forEach((m, k) => {
    const others = money.filter((_, j) => j !== k).map((x) => x.value);
    if (!amountAllowed(m.value, facts, others, { freeDelivery })) out.push({ rule: 'unknown_amount', sentence: m.sentence, value: m.value });
  });
  const counts = new Set([0, ...facts.stockCounts]);
  parts.forEach((s, i) => {
    const kind = leakIn(s, tokens);
    if (kind) out.push({ rule: 'technical_leak', sentence: i, kind });
    for (const n of new Set(stockCounts(foldGuard(s)))) if (!counts.has(n)) out.push({ rule: 'stock_count', sentence: i, value: n });
    if (selfNames(s, facts).length) out.push({ rule: 'self_name', sentence: i });
  });
  if (facts.answeredBefore && !facts.freshStart && !facts.customerGreets && greetingAt(reply, facts.agentName) > 0) out.push({ rule: 'repeat_greeting', sentence: 0 });
  // full-test 15/11 AI-CHAT-04 (proposal 5): the language rules (13, 14, 16) checked at run time
  // journey 16/11 J04-2: the conversation's language is kept on a message with one clue only (« Price? »): a reply in the
  // language of that message itself is not a switch
  if (languageSwitched(facts.lang, reply) && !(facts.messageLang && facts.messageLang !== facts.lang && !languageSwitched(facts.messageLang, reply))) out.push({ rule: 'language_switch', sentence: 0 });
  // journey retest R9-3 (17/11): a whole French sentence inside an arabizi reply (« Les tailles disponibles : S et M à 4900 DA … »)
  else if (facts.lang === 'arabizi' && (!facts.messageLang || facts.messageLang === 'arabizi') && frenchSentenceIn(reply, facts.tokens)) out.push({ rule: 'language_switch', sentence: 0 });
  // journey 16/11 J04-3: checked whatever the language verdict (« numéro dyal téléphone » in a French-looking arabizi reply),
  // with the wrong darija « ch7al smitek » (« how much » used for « what »)
  const darijaReply = facts.lang === 'arabizi' || facts.lang === 'ar' || facts.lang === 'mixed' || ['arabizi', 'ar'].includes(replyLanguage(reply) ?? '');
  if (darijaReply && (moroccanIn(reply) || wrongDarijaIn(reply))) out.push({ rule: 'moroccan_darija', sentence: 0 });
  if (new RegExp(SCRIPT_GLUE.source, 'u').test(reply) || gluedWordIn(reply)) out.push({ rule: 'script_mix', sentence: 0 });
  // full-test 15/11 AI-CHAT-02 (proposal 3): a placed order is never « invented », « by mistake » or « nonexistent »
  if (facts.ordersPlaced?.length) parts.forEach((s, i) => {
    if (FALSE_CONFESSION.test(foldGuard(s))) out.push({ rule: 'false_confession', sentence: i });
  });
  // journey 16/11 J03-2: the fee the tool returned this turn is the answer — never dropped for a « merci pour ta patience »
  // journey retest R16-1 (18/11): the fee of EVERY quoted wilaya (F9: Sétif given, the Oran stop-desk quote left out)
  if (facts.quotes?.length && owedQuotes(reply, facts.quotes, facts.customerText).length) out.push({ rule: 'fee_missing', sentence: 0 });
  // UX-079: nothing is offered, priced or reserved on a message that is only a greeting
  if (greetingOnly(facts.customerText)) for (const i of greetingPushes(parts)) out.push({ rule: 'greeting_push', sentence: i });
  // UX-080: « quels produits vous avez ? » answered with a list that leaves products out (H-07: 7 named, 3 forgotten — a service, a product
  // sold beyond its stock, a product whose name put the model off): the server adds them
  if (facts.listable?.length && listMissing(reply, facts.listable).length && isListReply(reply, facts)) out.push({ rule: 'list_incomplete', sentence: 0 });
  // client row 93 (02/12): « et les vest? » answered with no product
  if (familyMissing(reply, facts).length) out.push({ rule: 'family_missing', sentence: 0 });
  // client row 94 (02/12): an alternative of another category than the out-of-stock product
  for (const i of unrelatedOffers(parts, facts)) out.push({ rule: 'unrelated_offer', sentence: i });
  // journey retest R5-1: an out-of-stock product is never offered (N7: « … ou notre parfum Oud 50 ml » to « lunettes de soleil ? »)
  if (facts.unavailable?.length || facts.zeroStock?.length) for (const i of unavailableOffers(parts, facts)) out.push({ rule: 'unavailable_offer', sentence: i });
  // journey retest R6-2: photos announced while none is sent (N9 « Hak tsawer ta3 la robe kabyle brodée », the product has none)
  if (facts.photoSent === false) parts.forEach((s, i) => {
    if (photoClaim(s)) out.push({ rule: 'photo_claim', sentence: i });
  });
  // journey retest R8-1: no invented breakdown (« problème technique de notre côté ») when no tool failed
  if (!facts.systemFailure) parts.forEach((s, i) => {
    if (inventedProblem(s)) out.push({ rule: 'invented_problem', sentence: i });
  });
  // journey retest R8-1 / R8-2: create_order was refused this turn — no recap is shown, so no request to confirm, no « recap coming »
  if (facts.orderRefused) parts.forEach((s, i) => {
    // journey retest R10-2: « Je vous ai bien noté » after the product was refused (N5 T2, out of stock) — nothing was noted
    // journey retest R11-1 (17/11): and the R10-2 request to confirm runs on this turn too (F1b T3 `create_order` refused, then
    // « Pouvez-vous confirmer pour que je passe la commande ? » — neither list had that wording)
    if (recapClaim(s) || confirmRequest(s) || (facts.productRefused && notedClaim(s))) out.push({ rule: 'confirm_without_recap', sentence: i });
  });
  // journey retest R10-2 (17/11): no server recap waits at all — a request to confirm the order confirms nothing (N5 T3 « Pour
  // confirmer : vous voulez bien le Coffret … ? », two « oui » spent before the recap)
  else if (facts.noRecapPending) parts.forEach((s, i) => {
    if (confirmRequest(s)) out.push({ rule: 'confirm_without_recap', sentence: i });
  });
  // journey retest R12-2 (17/11): the guard never runs on the turn whose create_order placed the order (the server sends its own
  // confirmation) — so here no order exists yet, and « سجلتلك الطلب » / « commande enregistrée » / « c'est noté » to a yes is false
  for (const i of orderClaimsIn(parts, facts)) if (!out.some((v) => v.sentence === i && v.rule === 'confirm_without_recap')) out.push({ rule: 'order_claim', sentence: i });
  // journey retest R2-3: never « not understood » / « waiting for » a field the customer's message just gave — nor « not
  // understood » another field when the message only gave one (« ما فهمتش الولاية » after a phone: no wilaya was asked)
  if (facts.customerText?.trim()) {
    const given = givenFields(facts.customerText, facts.customerFields);
    if (given.size) {
      const onlyFields = restWords(facts.customerText, facts.customerFields) <= 2;
      parts.forEach((s, i) => {
        if (fieldClaims(s).some((c) => given.has(c.field) || (c.kind === 'not_understood' && onlyFields))) out.push({ rule: 'contradicts_customer', sentence: i });
      });
    }
  }
  return out;
}

/** journey retest R5-1: words that say a product is out of stock (folded) — a sentence with one names it as unavailable, not as an offer. */
const OUT_OF_STOCK_WORDS = new RegExp(
  [
    'rupture', 'epuise', 'indisponible', String.raw`(?:plus|pas|n'?est\s+plus)\s+(?:disponible|dispo|en\s+stock)`, 'revient', 'reviendra', String.raw`out\s+of\s+stock`, String.raw`sold\s+out`, 'unavailable', String.raw`not\s+(?:available|in\s+stock)`, String.raw`no\s+longer`, String.raw`back\s+soon`,
    'makach', 'makanch', 'mkach', String.raw`ma\s*kaynch`, String.raw`ma\s*kanch`, 'mahouch', 'marahouch', String.raw`machi\s+disponible`, 'kmel', 'khlas', 'tkemmel', 'tkamel',
    'نفذ', 'نفد', 'نفذت', 'نفدت', String.raw`غير\s+متوفر`, String.raw`مش\s+متوفر`, 'ماكانش', 'مكانش', String.raw`ما\s+كانش`, 'ماكاش', 'مكاش', 'ماهوش', 'ماراهوش', 'خلاص', 'كمل', 'تكمل',
  ].join('|'),
  'u',
);
const plainWords = (t: string) => foldGuard(t).replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();
/** The folded name of a product, and without its size words (« parfum oud 50 ml » → « parfum oud ») when two words or more are left. */
const nameKeys = (name: string): string[] => {
  const full = plainWords(name);
  const words = full.split(' ');
  while (words.length && /\d|^(?:ml|cl|l|cm|mm|m|g|kg|x)$/u.test(words[words.length - 1]!)) words.pop();
  return [...new Set([full, ...(words.length >= 2 ? [words.join(' ')] : [])])].filter((k) => k.length >= 4);
};
/**
 * UX-080: a list this long is given whole; a longer catalogue is summed up by the model.
 * UX-136 (03/12): 15 left the shop of 18 products without the server's check — the list forgot « service product with no stock » once
 * in three, while the prompt asks for every product (PRODUCT_LIST).
 */
export const LIST_MAX = 30;
const LIST_ASK = new RegExp(
  [
    String.raw`(?:quels?|quelles?|c['\s]*est\s+quoi|montre[zr]?(?:\s+moi)?|liste(?:\s+de)?|tous?|toute?s?)\s+(?:(?:sont\s+)?(?:les|vos|tes|des)\s+)?(?:produits?|articles?)`,
    String.raw`(?:vos|tes|les|des|la\s+liste\s+des?)\s+(?:produits?|articles?)\s+(?:disponibles?|dispo|en\s+vente|que\s+(?:vous|tu))`,
    String.raw`(?:vous|tu)\s+(?:vendez|vends|proposez|proposes|avez|as)\s+quoi`,
    String.raw`qu['\s]*est\s*ce\s+que?\s*(?:vous|tu)\s+(?:vendez|vends|proposez|proposes|avez|as)(?:\s+(?:comme|en)\s+(?:produits?|articles?))?\s*$`,
    String.raw`(?:what|which)\s+(?:products?|items?)\b`,
    String.raw`what\s+do\s+you\s+(?:sell|have|offer)`,
    String.raw`(?:your|the)\s+(?:products?|catalog(?:ue)?)\s*(?:list)?\s*$`,
    String.raw`(?:show|list)\s+(?:me\s+)?(?:all\s+)?(?:your|the)\s+(?:products?|items?)`,
    String.raw`(?:wach|wech|wesh|ach|chnou|chno|chkoun)\s+(?:3and(?:kom|koum|ek|k)|3ndkom|tbi3ou|tbi3o|kayen)(?:\s+(?:men|mn))?(?:\s+(?:produits?|sel3a|sal3a|articles?))?\s*$`,
    String.raw`(?:wach|wech|wesh|ach|chnou|chno)\s+(?:homa|houma|hiya)?\s*(?:les\s+)?(?:produits?|sel3a|sal3a|articles?)`,
    String.raw`(?:واش|وش|اش|شنو|شنوا|ماذا|ما\s+هي|ماهي|ايش)\s+(?:عندكم|عندك|تبيعو|تبيعوا|تبيع|كاين|المنتجات|المنتوجات|السلعة|هي\s+المنتجات|هي\s+المنتوجات|هما\s+المنتجات)`,
    String.raw`(?:قائمة|ليستة|كل|جميع)\s+(?:ال)?(?:منتجات|منتوجات|سلعة)`,
  ].join('|'),
  'iu',
);
/**
 * client row 93 (02/12): « wash 3ankoum comme produits svp » was read as no list request — the spellings customers type (« wash », « 3ankoum »,
 * « 3ndkm », « c koi vos produits », « واش كاين عندكم سلعة ») : a message made only of these words, one of them naming the products (or a
 * « what » word with « you have ») is the list question.
 */
const HAVE_WORD = /^(?:(?:ch|w)?(?:3|a|e)?a?n+d?(?:kou?m|kum|km|ekou?m|ak|ek)|avez|as|vendez|vends|proposez|tbi3ou?|have|sell|kay[ei]?n[ae]?|عندكم|عندك|عدكم|عندكوم|تبيعو|تبيعوا|كاين)$/u;
const WHAT_WORD = /^(?:w[aeo]?(?:ch|sh)|ach|ash|ch?no?u?|chnou?wa?|ch?kou?n|quoi|koi|quels?|quelles?|what|which|واش|وش|اش|شنو|شنوا|ماذا|ايش|ماهي)$/u;
const GOODS_WORD = /^(?:produits?|prodwits?|brodwi|articles?|sel3a|sal3a|sl3a|sel3at|products?|items?|(?:ال)?(?:منتجات|منتوجات|سلعه|سلع|برودوي))$/u;
const LIST_FILLER = new Set(
  ['comme', 'kima', 'de', 'des', 'les', 'la', 'le', 'l', 'vos', 'tes', 'votre', 'men', 'mn', 'f', 'fi', 'en', 'est', 'ce', 'que', 'qu', 'c', 'cest', 'sont', 'vous', 'tu', 'y', 'a', 'il', 'li', 'lli', 'svp', 'stp', 'please', 'merci', 'khouya', 'khoya', 'khti', 'saha', 'bonjour', 'bonsoir', 'salut', 'slt', 'salam', 'slm', 'hello', 'hi', 'ok', 'do', 'you', 'your', 'the', 'my', 'is', 'are', 'disponibles', 'dispo', 'disponible', 'homa', 'houma', 'hna', 'ga3', 'tout', 'tous', 'toute', 'toutes', 'boutique', 'magasin', 'الا', 'من', 'في', 'هي', 'هما', 'اللي', 'لي', 'كامل', 'خويا', 'اختي', 'السلام', 'عليكم', 'سلام', 'فضلك', 'متوفر', 'متوفره', 'المتوفره'].map((w) => foldGuard(w)),
);
const listWordsOnly = (text: string): boolean => {
  const tokens = plainWords(text).split(' ').filter(Boolean);
  if (!tokens.length || tokens.length > 14) return false;
  const have = tokens.some((t) => HAVE_WORD.test(t));
  const what = tokens.some((t) => WHAT_WORD.test(t));
  const goods = tokens.some((t) => GOODS_WORD.test(t));
  return ((goods && (have || what)) || (have && what)) && tokens.every((t) => HAVE_WORD.test(t) || WHAT_WORD.test(t) || GOODS_WORD.test(t) || LIST_FILLER.has(t));
};
/** UX-080: the customer's message asks what the shop sells (the list of its products). */
export const listAsked = (customerText: string | undefined): boolean => !!customerText && (LIST_ASK.test(plainWords(customerText)) || listWordsOnly(customerText));

// --- client rows 93 / 94 (02/12): the family of a product (« veste », « t-shirt », its category) -------------------------------------
/** The words of a text for a family match: « t-shirts » is one word (« tshirts »), articles of Arabic words dropped. */
const familyTokens = (text: string): string[] =>
  articleless(
    foldGuard(text)
      .replace(/(?<![\p{L}\p{N}])t[-‐‑ ]+(?=shirt)/gu, 't')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim(),
  )
    .split(' ')
    .map((w) => w.replace(/^و(?=\p{Script=Arabic}{4,})/u, ''))
    .filter(Boolean);
/** Words of a category that say nothing of the kind of product. */
const GENERIC_CATEGORY = new Set(['nouveau', 'nouveaute', 'nouveautes', 'nouvelle', 'collection', 'homme', 'femme', 'enfant', 'enfants', 'bebe', 'fille', 'garcon', 'promo', 'promotion', 'soldes', 'general', 'generale', 'autre', 'autres', 'divers', 'produit', 'produits', 'article', 'articles', 'mode', 'hiver', 'ete', 'default']);
const familyStem = (w: string) => (w.length >= 4 ? w.replace(/[sx]$/u, '') : w);
/** The same kind written otherwise: « vest » / « vestes » / « veste » (a plural, or up to two letters missing at the end). */
const sameFamily = (a: string, b: string): boolean => {
  const [x, y] = [familyStem(a), familyStem(b)].sort((m, n) => m.length - n.length) as [string, string];
  return x === y || (x.length >= 4 && y.length - x.length <= 2 && y.startsWith(x));
};
/** The words that name a product's kind: the first word of its name, the words of its category. */
export const familyOf = (name: string, category: string | null | undefined): string[] => {
  const first = familyTokens(name).find((w) => w.length >= 3 && !/^\d+$/u.test(w));
  const cat = category ? familyTokens(category).filter((w) => w.length >= 4 && !GENERIC_CATEGORY.has(familyStem(w)) && !GENERIC_CATEGORY.has(w)) : [];
  return [...new Set([...(first ? [first] : []), ...cat])];
};
const namesFamily = (tokens: readonly string[], p: Pick<ShelfProduct, 'family'>): boolean => tokens.some((t) => t.length >= 3 && p.family.some((f) => sameFamily(t, f)));
const FAMILY_FILLER = new Set(
  ['et', 'w', 'wa', 'o', 'ou', 'aussi', 'les', 'le', 'la', 'des', 'du', 'de', 'd', 'un', 'une', 'l', 'el', 'vos', 'vous', 'tu', 'vous', 'il', 'y', 'a', 'est', 'ce', 'que', 'qu', 'comme', 'kima', 'men', 'mn', 'fi', 'f', 'en', 'ta3kom', 'ta3', 'svp', 'stp', 'please', 'merci', 'khouya', 'khoya', 'khti', 'saha', 'bonjour', 'bonsoir', 'salut', 'slt', 'salam', 'slm', 'hello', 'hi', 'ok', 'bon', 'alors', 'disponibles', 'disponible', 'dispo', 'montrez', 'montre', 'moi', 'voir', 'nchouf', 'nchoufou', 'warrini', 'warili', 'werrini', 'chouf', 'modele', 'modeles', 'categorie', 'rayon', 'and', 'the', 'about', 'any', 'do', 'you', 'have', 'show', 'me', 'your', 'how', 'is', 'are', 'there', 'و', 'من', 'في', 'تاع', 'تاعكم', 'وريني', 'نشوف', 'شوف', 'الا', 'ثاني', 'خويا', 'اختي', 'فضلك', 'عليكم', 'سلام'].map((w) => foldGuard(w)),
);
const FAMILY_CUE = new Set(['et', 'w', 'wa', 'o', 'and', 'aussi', 'kayen', 'kayn']);
const FAMILY_SHOW = new Set(['montrez', 'montre', 'voir', 'nchouf', 'nchoufou', 'warrini', 'warili', 'werrini', 'show', 'وريني', 'نشوف', 'شوف'].map((w) => foldGuard(w)));
/**
 * client row 93: the message only asks for a kind of product (« et les vest? », « kayen des sacs ? », « vous avez des t-shirts », « وعندكم
 * فيستات؟ ») — the products of that family (their first word, or a word of their category), out-of-stock ones included. Empty otherwise.
 */
export const familyAsked = (text: string | undefined, shelf: readonly ShelfProduct[] | undefined): ShelfProduct[] => {
  if (!text?.trim() || !shelf?.length) return [];
  const all = familyTokens(text);
  const tokens = all.filter((t) => !FAMILY_FILLER.has(t) && !HAVE_WORD.test(t) && !WHAT_WORD.test(t) && !GOODS_WORD.test(t));
  // (a question, « et / w … », « vous avez … », « montrez-moi … » — « veste » alone answers « lequel voulez-vous ? »)
  if (!/[?؟]/u.test(text) && !FAMILY_CUE.has(all[0] ?? '') && !/^\s*و/u.test(text) && !all.some((t) => HAVE_WORD.test(t) || WHAT_WORD.test(t) || FAMILY_SHOW.has(t))) return [];
  if (!tokens.length || tokens.length > 3) return [];
  const hits = shelf.filter((p) => namesFamily(tokens, p));
  return tokens.every((t) => hits.some((p) => namesFamily([t], p))) ? hits : [];
};
/** The reply (or its cards) shows one of these products: its name, its first word, or a card. */
const showsOne = (reply: string, products: readonly ShelfProduct[], shownIds: readonly string[]): boolean => {
  const tokens = familyTokens(reply);
  return products.some((p) => shownIds.includes(p.id) || (p.family[0] ? tokens.some((t) => sameFamily(t, p.family[0]!)) : false));
};
/** « Oui, elle est disponible. » about the only product of the kind asked for (« la robe est dispo ? ») answers the question: its name and price follow (journey R18-2). */
const YES_THERE = /(?<![\p{L}])(?:disponibles?|dispo|available|kayna?|kayen|mawjouda?|متوفره?|متوفرين|كاينه?|كاين|موجوده?)(?![\p{L}])/u;
const NOT_WORD = /(?<![\p{L}])(?:pas|plus|non|not|no|nt|makach|makanch|machi|mahich|mahouch|ماكاش|ماهيش|ماهوش|ماشي|غير|لا|ليس|ليست)(?![\p{L}])/u;
/** client row 93: the orderable products of the family the customer asks for, when the reply shows none of them. */
export const familyMissing = (reply: string, facts: Pick<GuardFacts, 'customerText' | 'shelf' | 'shownIds'>): ShelfProduct[] => {
  const asked = familyAsked(facts.customerText, facts.shelf);
  if (!asked.length || showsOne(reply, asked, facts.shownIds ?? [])) return [];
  if (asked.length === 1 && YES_THERE.test(foldGuard(reply)) && !NOT_WORD.test(foldGuard(reply))) return [];
  return asked.filter((p) => !p.out).slice(0, LIST_MAX);
};
/** Words asking for something else than the product named (« autre chose », « okhra », « حاجة أخرى »): any product may be shown. */
const ELSE_ASK = /(?<![\p{L}])(?:autres?|okhra|okhrin|o5ra|another|other|else|alternatives?|similaires?|similar|اخري|اخر|خلاف|غيرها|غيرو)(?![\p{L}])/u;
/**
 * client row 94 (02/12): the out-of-stock product the exchange is about — the one the customer's message names (else the latest one they
 * named, when the reply says it is not there). Null when the customer asks for the list or for something else, or when no product's
 * category is known.
 */
export const goneProduct = (reply: string, facts: Pick<GuardFacts, 'customerText' | 'customerHistory' | 'shelf' | 'productRefused'>): ShelfProduct | null => {
  const shelf = facts.shelf ?? [];
  const said = facts.customerText ?? '';
  if (!shelf.some((p) => p.out) || shelf.every((p) => p.category === undefined) || listAsked(said) || ELSE_ASK.test(foldGuard(said))) return null;
  const named = productNamedIn(said, shelf);
  if (named) return named.out ? named : null;
  if (!facts.productRefused && !OUT_OF_STOCK_WORDS.test(foldGuard(reply))) return null;
  for (const line of (facts.customerHistory ?? '').split(/\n+/).reverse()) {
    const p = line.trim() ? productNamedIn(line, shelf) : null;
    if (p) return p.out ? p : null;
  }
  return null;
};
/** client row 94: `q` may be offered instead of `gone`: the same category, or an ALSO pair. */
const related = (q: ShelfProduct, gone: ShelfProduct): boolean => q.id === gone.id || gone.also.includes(q.id) || (!!q.category && q.category === gone.category);
/** client row 94: the products that may not be offered in this reply (unrelated to the out-of-stock one, never named by the customer). */
const unrelatedTo = (gone: ShelfProduct, facts: Pick<GuardFacts, 'customerText' | 'customerHistory' | 'shelf'>): ShelfProduct[] => {
  const ever = [...(facts.customerHistory ?? '').split(/\n+/), facts.customerText ?? ''];
  return (facts.shelf ?? []).filter((q) => !related(q, gone) && !ever.some((l) => !!l.trim() && !!productNamedIn(l, [q])));
};
/** client row 94: the sentences that offer such a product. */
export const unrelatedOffers = (parts: string[], facts: GuardFacts): number[] => {
  const gone = goneProduct(parts.join(''), facts);
  if (!gone) return [];
  const bad = unrelatedTo(gone, facts);
  return parts.flatMap((s, i) => {
    const t = ` ${plainWords(s)} `;
    return bad.some((q) => q.keys.some((k) => t.includes(` ${k} `))) ? [i] : [];
  });
};
/** client row 94: the cards of this answer without the products that may not be offered. */
export const withoutUnrelatedCards = (cards: string[], reply: string, facts: GuardFacts): string[] => {
  const gone = cards.length ? goneProduct(reply, facts) : null;
  if (!gone) return cards;
  const bad = new Set(unrelatedTo(gone, facts).map((q) => q.id));
  return cards.filter((id) => !bad.has(id));
};
/**
 * client row 94 (17/12 — workflow AIC-010 / 035 / 036 / 038): the products that cannot be ordered now — out of stock in the prompt's
 * catalogue (`shelf.out`: no free unit left and not sold beyond the stock) or given « out of stock » by a search_products / get_product
 * of this turn (the turn's own result wins over the prompt's) — less the ones the customer's own open order holds (`mine`, remark R2).
 * Neither their card nor their photos are sent.
 */
export const unorderableIds = (shelf: readonly Pick<ShelfProduct, 'id' | 'out'>[] | undefined, productResults: readonly unknown[], mine: ReadonlySet<string> = new Set()): Set<string> => {
  const out = new Set((shelf ?? []).filter((p) => p.out).map((p) => p.id));
  for (const result of productResults) {
    const r = result as { products?: unknown } | null;
    const rows: unknown[] = Array.isArray(r?.products) ? r.products : r && typeof r === 'object' ? [r] : [];
    for (const row of rows) {
      const p = row as { id?: unknown; stock?: unknown } | null;
      if (typeof p?.id !== 'string' || typeof p.stock !== 'string') continue;
      if (p.stock === 'out of stock') out.add(p.id);
      else out.delete(p.id);
    }
  }
  for (const id of mine) out.delete(id);
  return out;
};
/**
 * client row 94 (17/12): a catalogue product a customer can order now — stock not tracked (`stock` null), a free unit left, or sold
 * beyond its stock; never a product with variants and none to choose. The same rule as `shelf.out` and the tools' « out of stock »;
 * `stock` is the FREE stock (what the unconfirmed orders hold is taken out, `CatalogueService.present`).
 */
export const orderableNow = (p: { stock: number | null; sellOutOfStock: boolean; hasVariants: boolean; variants: readonly unknown[] }): boolean =>
  !(p.hasVariants && !p.variants.length) && (p.stock === null || p.stock > 0 || p.sellOutOfStock);
const WE_HAVE: Record<'fr' | 'en' | 'ar' | 'arabizi', string> = { fr: 'On a', en: 'We have', ar: 'عندنا', arabizi: '3andna' };
/** client row 94: what is asked when no alternative of the same kind is in stock. */
export const SEE_OTHERS: Record<'fr' | 'en' | 'ar' | 'arabizi', string> = { fr: 'Voulez-vous voir d’autres produits ?', en: 'Would you like to see other products?', ar: 'تحب تشوف منتوجات أخرى؟', arabizi: 'T7ebb tchouf des produits okhrin ?' };
const NOT_THERE: Record<'fr' | 'en' | 'ar' | 'arabizi', (n: string) => string> = { fr: (n) => `${n} n’est pas disponible pour le moment.`, en: (n) => `${n} is not available right now.`, ar: (n) => `${n} ماهوش متوفر درك.`, arabizi: (n) => `${n} makach dork.` };
/** « not there » in words `OUT_OF_STOCK_WORDS` does not hold (standard Arabic « ليس متوفرا », « غير موجود », « لا يوجد »), folded. */
const NOT_THERE_MORE = /(?:ليس|ليست)\s+(?:\S+\s+)?(?:متوفر|موجود)|غير\s+موجود|لا\s+يوجد/u;
/**
 * client row 94 (17/12): the reply of a turn whose card / photos were kept back because the product cannot be ordered now. When it says
 * nowhere that a product is not there, the server's sentence comes first (after an opening greeting) — « Sac cuir n’est pas disponible
 * pour le moment. », « … ماهوش متوفر درك. », « … makach dork. » — one per product, in the language of the reply. `askOthers` (the agent
 * is set to suggest an alternative): when the model wrote nothing, the customer is asked whether they want to see other products.
 */
export const withUnavailableSaid = (reply: string, names: readonly string[], facts: Pick<GuardFacts, 'lang' | 'shopLocale' | 'agentName'>, askOthers = false): string => {
  const text = reply.trim();
  const folded = foldGuard(text);
  if (!names.length || OUT_OF_STOCK_WORDS.test(folded) || NOT_THERE_MORE.test(folded)) return reply;
  const loc = safeLocale(facts.lang, facts.shopLocale);
  const said = [...new Set(names)].map((n) => NOT_THERE[loc](n)).join(' ');
  if (!text) return askOthers ? `${said} ${SEE_OTHERS[loc]}` : said;
  const parts = splitSentences(text);
  const greets = !stripGreeting(parts[0] ?? '', facts.agentName).trim();
  return [greets ? parts[0]!.trim() : '', said, (greets ? parts.slice(1).join('') : text).trim()].filter(Boolean).join(' ');
};
/**
 * UX-080: the ways a list may name a product — its name, its name without the part in brackets, that part alone (live 23/11: « Website
 * Development : service de création de sites web, 30 000 DA » for « Website Development (تصميم وتطوير مواقع إلكترونية) » was read as
 * left out and added a second time).
 */
export const listKeys = (name: string): string[] => {
  const outside = name.replace(/[(（[][^)）\]]*[)）\]]/gu, ' ');
  const inside = [...name.matchAll(/[(（[]([^)）\]]*)[)）\]]/gu)].map((m) => m[1]!);
  return [...new Set([name, outside, ...inside].flatMap((n) => nameKeys(n)))];
};
/** UX-142: the products of the shelf a text names (by the same keys as a list). */
export const shelfNamed = (text: string, shelf: readonly ShelfProduct[] | undefined): ShelfProduct[] => {
  const t = ` ${plainWords(text)} `;
  return (shelf ?? []).filter((p) => p.keys.some((k) => t.includes(` ${k} `)));
};
// --- client rows 55 / 93 (17/12): « Recette Satin : ال » — a line of the product list naming a product the shop does not sell ----------
/** A list mark at the start of a line: « - », « • », « * » …, or a number (« 1. », « 2) »). */
const ITEM_MARK = /^\s*(?:([-•*·▪●◦‣–—])|(\d{1,2})[.)])\s+/u;
/** What ends the name of a list item: « Nom : … », « Nom — … », « Nom - … ». */
const ITEM_SEP = /\s*[:：]\s*|\s+[—–-]\s+/u;
/** Two names in one item (« Robe + Sac », « Robe et Sac »): not judged. */
const ITEM_JOIN = /[+&/,،]|(?<![\p{L}])(?:et|and|ou|or|w|wela|و|أو|او)(?![\p{L}])/u;
/** Heads of the lines of an answer that are no product (the shop's own lines), beside the delivery / address words of `offCatalogueWords`. */
const ITEM_LABELS = new Set(
  ['total', 'sous-total', 'soustotal', 'prix', 'price', 'tarif', 'remise', 'reduction', 'promo', 'promotion', 'offre', 'paiement', 'payment', 'taille', 'tailles', 'size', 'sizes', 'couleur', 'couleurs', 'color', 'colors', 'stock', 'description', 'delai', 'garantie', 'note', 'remarque', 'horaires', 'contact', 'quantite', 'quantity', 'article', 'articles', 'produit', 'produits', 'product', 'products', 'commande', 'order', 'client', 'mode', 'frais', 'gratuit', 'gratuite', 'free', 'retour', 'echange', 'question', 'reponse', 'info', 'infos', 'details', 'soum', 'taman', 'thaman', 'المجموع', 'السعر', 'الثمن', 'سعر', 'ثمن', 'الدفع', 'المقاس', 'المقاسات', 'اللون', 'الألوان', 'الكمية', 'الوصف', 'المنتج', 'المنتجات', 'الطلب', 'الطلبية', 'ملاحظة', 'تخفيض', 'عرض', 'مجاني', 'الضمان'].flatMap((w) => productWords(w)),
);
const ARABIC_LETTER = /[\u0600-\u06ff]/u;
const LATIN_LETTER = /[a-z]/u;
type ListItem = { at: number; mark: 'mark' | 'number' | 'none'; sep: 'colon' | 'dash'; state: 'real' | 'invented' | 'other' };
/**
 * Client rows 55 / 93 (17/12): « Recette Satin : ال » in the list of the shop's products — a product that does not exist. A line of a
 * product list whose name is no product of the shop is taken out; it is never turned into another product. Conservative on purpose:
 *   - a list = lines that follow each other with the same mark (« - », « • », a number, or none) and « name : … » / « name — … »;
 *     at least two of them name real products, and the lines taken out are at most half as many;
 *   - a real name: the product's name as the list guards read it (`listKeys`: case, accents, Arabic marks, the part in brackets, without
 *     its size), with words around it or its variant; a shortened name (every word of it is a word of one product, or two words of one
 *     product and at least half of the line's name);
 *   - an invented name: built with a word of the shop's product names (« Recette … ») but matching none of them. A line that shares no
 *     word with the catalogue is the shop's own line and stays (« Livraison : 600 DA », « Total : … », « Offre spéciale : … »), as do a
 *     question, a line naming two products, a line with a link, a name in a script the catalogue does not use (a transliteration cannot
 *     be checked) and a name the conversation already showed.
 * `realNames`: every name the shop sells under — products, variants, the names this turn's tools gave. `earlier`: what the agent already
 * wrote in the conversation.
 */
export const withoutInventedItems = (reply: string, realNames: readonly string[], earlier = ''): string => {
  if (!reply.includes('\n') || realNames.length < 2) return reply;
  const keys = [...new Set(realNames.flatMap((n) => listKeys(n)))];
  const sets = realNames.map((n) => new Set(productWords(n))).filter((w) => w.size > 0);
  const vocabulary = new Set(sets.flatMap((w) => [...w]));
  const folded = realNames.map((n) => foldGuard(n)).join(' ');
  const scripts = { arabic: ARABIC_LETTER.test(folded), latin: LATIN_LETTER.test(folded) };
  const before = ` ${plainWords(earlier)} `;
  const lines = reply.split('\n');
  const itemOf = (line: string, at: number): ListItem | null => {
    const m = ITEM_MARK.exec(line);
    const body = line.slice(m ? m[0].length : 0);
    const sep = ITEM_SEP.exec(body);
    if (!sep || sep.index < 2 || sep.index > 60) return null;
    const head = body.slice(0, sep.index);
    const rest = body.slice(sep.index + sep[0].length).trim();
    const item = { at, mark: m ? (m[2] ? ('number' as const) : ('mark' as const)) : ('none' as const), sep: /[:：]/u.test(sep[0]) ? ('colon' as const) : ('dash' as const) };
    const plain = plainWords(head);
    const words = productWords(head);
    if (keys.some((k) => ` ${plain} `.includes(` ${k} `))) return { ...item, state: 'real' };
    const shared = (w: Set<string>) => words.filter((x) => w.has(x)).length;
    if (words.length && sets.some((w) => shared(w) === words.length || (shared(w) >= 2 && shared(w) * 2 >= words.length))) return { ...item, state: 'real' };
    const judged =
      !!rest &&
      !/[?؟]/u.test(line) &&
      !/https?:\/\//iu.test(line) &&
      !ITEM_JOIN.test(foldGuard(head)) &&
      plain.split(' ').length <= 6 &&
      // the shop's own lines: delivery, total, price … — and a line that shares no word with the names of the catalogue
      offCatalogueWords(head).some((w) => !ITEM_LABELS.has(w)) &&
      !words.some((w) => ITEM_LABELS.has(w)) &&
      words.some((w) => vocabulary.has(w)) &&
      // a word in a script the catalogue does not use may be a product's name written in the other alphabet
      words.every((w) => (ARABIC_LETTER.test(w) ? scripts.arabic : scripts.latin)) &&
      !(plain.length >= 4 && before.includes(` ${plain} `));
    return { ...item, state: judged ? 'invented' : 'other' };
  };
  const items = lines.map(itemOf);
  const out = new Set<number>();
  const renumber: { from: number; kept: number[] }[] = [];
  for (let i = 0; i < lines.length; ) {
    const first = items[i];
    if (!first) {
      i++;
      continue;
    }
    // the lines of one list: the same mark, one after the other (a marked list may leave an empty line between its items)
    const block: ListItem[] = [first];
    let j = i + 1;
    for (; j < lines.length; j++) {
      const next = items[j];
      if (next && next.mark === first.mark) block.push(next);
      else if (!(first.mark !== 'none' && !lines[j]!.trim() && items[j + 1]?.mark === first.mark)) break;
    }
    const real = block.filter((b) => b.state === 'real');
    const invented = block.filter((b) => b.state === 'invented' && real.some((r) => r.sep === b.sep));
    if (real.length >= 2 && invented.length && invented.length * 2 <= real.length) {
      for (const b of invented) out.add(b.at);
      if (first.mark === 'number') renumber.push({ from: Number(/\d+/u.exec(lines[first.at]!)![0]), kept: block.filter((b) => !out.has(b.at)).map((b) => b.at) });
    }
    i = j;
  }
  if (!out.size) return reply;
  // a numbered list keeps counting 1, 2, 3 …
  for (const { from, kept } of renumber) kept.forEach((at, k) => (lines[at] = lines[at]!.replace(/\d{1,2}(?=[.)])/u, String(from + k))));
  return lines
    .filter((_l, at) => !out.has(at))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};
/**
 * UX-080: the reply is the product list — asked for in words, or itself a list (three or more of the shop's products, at least half of
 * them); client row 93 (02/12): and one product named out of two or three (« wash 3ankoum comme produits svp » ⇒ the T-shirt only).
 */
export const isListReply = (reply: string, facts: Pick<GuardFacts, 'listable' | 'customerText'>): boolean => {
  if (!facts.listable?.length) return false;
  const named = facts.listable.length - listMissing(reply, facts.listable).length;
  return (listAsked(facts.customerText) && (named >= 2 || (named === 1 && facts.listable.length <= 3))) || (named >= 3 && named * 2 >= facts.listable.length);
};
/** UX-080: the listable products the text does not name. */
export const listMissing = (text: string, listable: NonNullable<GuardFacts['listable']>): NonNullable<GuardFacts['listable']> => {
  const t = ` ${plainWords(text)} `;
  return listable.filter((p) => !p.keys.some((k) => t.includes(` ${k} `)));
};
const ALSO: Record<'fr' | 'en' | 'ar' | 'arabizi', { lead: string; at: (name: string, price: string) => string; from: (name: string, price: string) => string; join: string; last: string; cur: string }> = {
  fr: { lead: 'On a aussi', at: (n, p) => `${n} à ${p}`, from: (n, p) => `${n} à partir de ${p}`, join: ', ', last: ' et ', cur: 'DA' },
  en: { lead: 'We also have', at: (n, p) => `${n} at ${p}`, from: (n, p) => `${n} from ${p}`, join: ', ', last: ' and ', cur: 'DA' },
  ar: { lead: 'وعندنا ثاني', at: (n, p) => `${n} بـ ${p}`, from: (n, p) => `${n} ابتداء من ${p}`, join: '، ', last: ' و ', cur: 'دج' },
  arabizi: { lead: '3andna tani', at: (n, p) => `${n} b ${p}`, from: (n, p) => `${n} men ${p}`, join: ', ', last: ' w ', cur: 'DA' },
};
/** « <lead> : A à 1 500 DA, B à partir de 2 000 DA et C à 30 000 DA. » */
const productsSentence = (products: readonly { name: string; price: number; from: boolean }[], lead: string, loc: keyof typeof ALSO): string => {
  const t = ALSO[loc];
  const items = products.map((p) => (p.from ? t.from : t.at)(p.name, `${money(p.price)} ${t.cur}`));
  const list = items.length > 1 ? `${items.slice(0, -1).join(t.join)}${t.last}${items.at(-1)!}` : items[0]!;
  return `${lead}${loc === 'fr' ? ' : ' : ': '}${list}.`;
};
/** UX-080: « On a aussi : A à 1 500 DA, B à partir de 2 000 DA et C à 30 000 DA. » — the products a list left out, in the reply's language. */
export const alsoSentence = (missing: readonly { name: string; price: number; from: boolean }[], lang: AiLanguage, shopLocale?: GuardFacts['shopLocale'], lead?: 'have'): string => {
  const loc = serverTextLanguage(lang, shopLocale);
  return productsSentence(missing, lead ? WE_HAVE[loc] : ALSO[loc].lead, loc);
};

const SOLD_OUT_LEAD: Record<'fr' | 'en' | 'ar' | 'arabizi', string> = { fr: 'En rupture de stock pour le moment', en: 'Out of stock right now', ar: 'ماهمش متوفرين درك', arabizi: 'Makach dork (rupture de stock)' };
/**
 * Shop option `outOfStockInList: mentioned` (owner decision 21/12/2026): the list of what the shop sells ends — before its closing question —
 * with the out-of-stock products, in one sentence that says so (« En rupture de stock pour le moment : Sac à 6 200 DA et Veste à 3 000 DA. »).
 * Written by the server after every guard: the model never lists them, so none can be shown as available, and no card goes with them. A
 * product the reply already names is not repeated; a sentence that would not fit in the message is left out (`max`).
 */
export const withSoldOutListed = (reply: string, facts: Pick<GuardFacts, 'soldOut' | 'listable' | 'customerText' | 'lang' | 'shopLocale'>, max = 2000): string => {
  if (!facts.soldOut?.length || !reply.trim()) return reply;
  if (!(facts.listable ? isListReply(reply, facts) : listAsked(facts.customerText))) return reply;
  // « Montre » is not named by the « Montre connectée » of the list
  let rest = ` ${plainWords(reply)} `;
  for (const k of (facts.listable ?? []).flatMap((p) => p.keys).sort((a, b) => b.length - a.length)) while (rest.includes(` ${k} `)) rest = rest.replace(` ${k} `, ' ');
  const left = facts.soldOut.filter((p) => !p.keys.some((k) => rest.includes(` ${k} `)));
  if (!left.length) return reply;
  const loc = serverTextLanguage(facts.lang, facts.shopLocale);
  const line = productsSentence(left, SOLD_OUT_LEAD[loc], loc);
  const text = reply.trim();
  const sentences = splitSentences(text);
  const tail = sentences.length > 1 && /[?؟]\s*$/.test(sentences.at(-1)!) ? sentences.at(-1)!.trim() : '';
  const head = (tail ? sentences.slice(0, -1).join('') : text).trim();
  const out = [head, line, tail].filter(Boolean).join(head.includes('\n') ? '\n' : ' ');
  return out.length <= max ? out : reply;
};

/**
 * journey retest R5-1 (17/11): the sentences that name an out-of-stock product with no out-of-stock word (in it or in the
 * sentence before), when the customer's message does not name that product — an offer or a suggestion of it. The names of the
 * other products are taken out first (« montre » of an in-stock « Montre connectée »).
 */
export const unavailableOffers = (parts: string[], facts: Pick<GuardFacts, 'unavailable' | 'available' | 'customerText' | 'zeroStock' | 'customerHistory' | 'listable' | 'shelf'>): number[] => {
  const asked = ` ${plainWords(facts.customerText ?? '')} `;
  // client row 93 (02/12): « et les vest? » / « vestes » ask about the « Veste de Pluie … » — its sentence was dropped as an unasked offer and the
  // customer got « Ila t7ebb tcommandi, galli w nkemlou. »
  const family = (text: string | undefined) => {
    const tokens = familyTokens(text ?? '');
    return new Set((facts.shelf ?? []).filter((p) => namesFamily(tokens, p)).flatMap((p) => p.keys));
  };
  const familyNow = family(facts.customerText);
  const familyEver = family([facts.customerHistory ?? '', facts.customerText ?? ''].join(' '));
  const notAsked = (k: string, said: string, kin: Set<string>) => !said.includes(` ${k} `) && !said.includes(` ${k.split(' ')[0]} `) && !kin.has(k);
  // journey retest R17-3 (18/11): a product at stock 0 sold beyond its stock is no offer only when the customer asked for it (now or earlier)
  const ever = ` ${plainWords([facts.customerHistory ?? '', facts.customerText ?? ''].join(' '))} `;
  // UX-080 (client list L55 / L93): … and when they ask what the shop sells — the list names every product that can be ordered
  // Houssem live 24/11 (H-07 10:30, the question typed backwards « ؟ مكدنع يللا تاجتنملا يهام »): the model answered with the list, the
  // question was not read as a list request, and a corrective turn took the product sold beyond its stock out (9.7 s) — a reply that
  // names three or more of the shop's orderable products IS the list of what the shop sells
  const isList = listAsked(facts.customerText) || (!!facts.listable?.length && facts.listable.length - listMissing(parts.join(' '), facts.listable).length >= 3);
  const keys = [...(facts.unavailable ?? []).filter((k) => notAsked(k, asked, familyNow)), ...(isList ? [] : (facts.zeroStock ?? []).filter((k) => notAsked(k, ever, familyEver)))];
  if (!keys.length) return [];
  const others = [...(facts.available ?? [])].filter((o) => !(facts.zeroStock ?? []).includes(o)).sort((a, b) => b.length - a.length);
  const out: number[] = [];
  parts.forEach((s, i) => {
    let t = ` ${plainWords(s)} `;
    for (const o of others) while (t.includes(` ${o} `)) t = t.replace(` ${o} `, ' ');
    if (!keys.some((k) => t.includes(` ${k} `))) return;
    if (OUT_OF_STOCK_WORDS.test(foldGuard(s)) || (i > 0 && OUT_OF_STOCK_WORDS.test(foldGuard(parts[i - 1]!)))) return;
    out.push(i);
  });
  return out;
};

/**
 * journey retest R6-2 (17/11): a sentence that announces photos / pictures as sent or shown (fr / en / arabizi / Arabic script):
 * « voici les photos », « je vous envoie la photo », « here are the pictures », « Hak tsawer ta3 … », « هاهي التصاور ». Not « ma
 * 3andnach tsawer », « pas de photo », « envoyez-moi la photo » (the customer's photo).
 */
export const PHOTO_WORD = String.raw`(?:les\s+|la\s+|des\s+|une\s+|the\s+|a\s+|some\s+|l\s*|el\s*|ال)?(?:photos?|images?|pictures?|pics?|tsawe?r|tswira|tsawra|taswira|sora|swar|صور|صورة|تصاور|تصويرة|تصويره|صوره)`;
const PHOTO_CLAIM = new RegExp(
  [
    String.raw`(?:voici|voila|ci[- ]dessous|ci[- ]joint)\s+${PHOTO_WORD}`,
    String.raw`(?:je\s+vous|je\s+te|on\s+vous)\s+(?:envoie|envoi|envoye|transmets|partage|montre|mets)\s+${PHOTO_WORD}`,
    String.raw`${PHOTO_WORD}\s+(?:(?:sont|est|are|is)\s+)?(?:ci[- ]dessous|ci[- ]jointes?|arrivent|suivent|sont\s+envoyees|est\s+envoyee|en\s+dessous|below|attached|are\s+coming|lta7t|ta7t|لتحت|تحت)`,
    String.raw`here\s+(?:is|are)\s+${PHOTO_WORD}`, String.raw`(?:i'?m|i\s+am|i'?ll|i\s+will)\s+send(?:ing)?\s+(?:you\s+)?${PHOTO_WORD}`,
    String.raw`(?<![\p{L}])(?:hak|hakom|hahom|hahi|haha|hadou|hadi|ha\s+hiya)\s+${PHOTO_WORD}`, String.raw`(?:rani\s+)?nab3a?t(?:lek|lak|lik|elkom)\s+${PHOTO_WORD}`,
    String.raw`(?:هاك|هاكي|هاهي|هاهم|ها\s+هي|ها\s+هم|هاذو|هادو|هاذي|هادي)\s+${PHOTO_WORD}`, String.raw`(?:راني\s+)?(?:نبعثلك|نبعتلك|نرسلك|نبعثلكم)\s+${PHOTO_WORD}`,
  ].join('|'),
  'u',
);
export const photoClaim = (sentence: string): boolean => PHOTO_CLAIM.test(foldGuard(sentence)) || PHOTO_CLAIM.test(sentence.toLowerCase());

/**
 * journey retest R8-1 (17/11): a technical problem / error / bug « on our side » (fr / en / arabizi / Arabic script) — never true
 * when no tool failed: a tool that refused a call or asked for a field is not a breakdown.
 */
const INVENTED_PROBLEM = new RegExp(
  [
    String.raw`(?:probleme|souci|erreur|incident|panne|bug|beug|dysfonctionnement|anomalie|difficulte)s?\s+(?:\S+\s+){0,2}?(?:techniques?|informatiques?|systeme|du\s+systeme|de\s+notre\s+(?:cote|part)|chez\s+nous|internes?)`,
    String.raw`(?<![\p{L}])(?:bug|beug|glitch)(?![\p{L}])`,
    String.raw`(?:technical|system|server)\s+(?:issue|problem|error|glitch|difficult\w*|fault)`,
    String.raw`(?:issue|problem|error)\s+on\s+our\s+(?:side|end)`,
    String.raw`mo?chk?il\s+(?:\S+\s+)?(?:techni\w*|f\s+(?:le\s+)?syst\w*|men\s+3andna)`,
    String.raw`(?:مشكل|مشكلة|مشكله|خلل|عطل|خطا)\s+(?:\S+\s+)?(?:تقني|تقنية|تقنيه|في\s+النظام|في\s+السيستام|من\s+عندنا)`,
  ].join('|'),
  'u',
);
export const inventedProblem = (sentence: string): boolean => INVENTED_PROBLEM.test(foldGuard(sentence)) || INVENTED_PROBLEM.test(sentence.toLowerCase());
/** journey retest R8-2: what the corrective instruction calls each field create_order asked for. */
const FIELD_NAMES: Record<string, string> = { items: 'the product', clientName: 'their name (as they write it)', clientPhone: 'their phone number', wilayaId: 'their wilaya', communeName: 'their commune', address: 'their street address (or offer the stop-desk)', secondPhone: 'a second phone number', notes: 'the note' };
/** journey retest R8-2: the server's question for that field when nothing of the reply is left (no corrective turn fixed it). */
export const FIELD_QUESTIONS: Record<string, Record<'fr' | 'en' | 'ar' | 'arabizi', string>> = {
  items: { fr: 'Quel produit souhaitez-vous commander ?', en: 'Which product would you like to order?', ar: 'واش من منتوج تحب تطلب ؟', arabizi: 'Wach men produit t7ebb ?' },
  clientName: { fr: 'Quel est votre nom ?', en: 'What is your name?', ar: 'واش سميتك ؟', arabizi: 'Wach smitek ?' },
  clientPhone: { fr: 'Quel est votre numéro de téléphone ? (ex : 0555123456)', en: 'What is your phone number? (e.g. 0555123456)', ar: 'عطيني رقم الهاتف تاعك (مثال: 0555123456)', arabizi: 'A3tini numéro ta3ek (ex: 0555123456)' },
  wilayaId: { fr: 'Dans quelle wilaya êtes-vous ?', en: 'Which wilaya are you in?', ar: 'واش من ولاية ؟', arabizi: 'Wach men wilaya ?' },
  communeName: { fr: 'Dans quelle commune êtes-vous ?', en: 'Which commune are you in?', ar: 'واش من بلدية ؟', arabizi: 'Wach men commune (baladiya) ?' },
  address: { fr: 'Quelle est votre adresse (rue, cité, numéro), ou préférez-vous la livraison au bureau du transporteur ?', en: "What is your address (street, building, number), or would you rather collect it at the courier's office?", ar: 'عطيني العنوان تاعك (الشارع، الحي، رقم الدار)، ولا تحب التوصيل للمكتب ؟', arabizi: "A3tini l'adresse ta3ek (rue, cité, numéro ta3 dar), wela t7ebb tawsil l bureau ?" },
};
/** journey retest R14-4: whether the customer wants the product, when the reply's own question was dropped. */
const WANT_QUESTION: Record<'fr' | 'en' | 'ar' | 'arabizi', string> = { fr: 'Souhaitez-vous passer commande ?', en: 'Would you like to order it?', ar: 'تحب تطلب ؟', arabizi: 'T7ebb tcommandi ?' };

/** Folded phrases of a false confession about an order the tools did place (fr / en / arabizi / Arabic script). */
const FALSE_CONFESSION = new RegExp(
  [
    String.raw`j'?ai (utilise|mis|ecrit|donne|rempli)[^.]{0,40}invente`, String.raw`(coordonnees|informations|donnees) inventees`, String.raw`(enregistree?|creee?|passee?) par erreur`, String.raw`par erreur de notre (cote|part)`, String.raw`fausses? (coordonnees|informations|donnees)`, String.raw`rempli (ces|les|vos) (informations|coordonnees) moi`,
    String.raw`n'?ai pas (recupere|eu|recu|obtenu) (vos|de vous|tes)`, String.raw`(vous|tu) ne m'?(avez|as) pas (donne|communique)`, String.raw`commande \S+ n'?existe pas`,
    String.raw`rien n'?a (ete|encore ete) (commande|cree|enregistre|valide)`, String.raw`aucune commande n'?a (ete|encore ete) (creee|enregistree|passee)`,
    String.raw`made (it|them|this) up`, String.raw`by mistake`, String.raw`does ?n[o']t exist`, String.raw`nothing (was|has been) ordered`,
    String.raw`bel ?ghalet`, String.raw`b(el|l) ?khata`, 'بالغلط', 'بالخطا', 'اخترعت', 'ما تسجلت', 'لم يتم تسجيل',
  ].join('|'),
  'u',
);

export { GUARD_MARK };

// --- corrective turn ------------------------------------------------------------------------------------------------------------
const uniq = <T>(xs: T[]) => [...new Set(xs)];
/** The instruction of the one corrective model turn: which rule was broken and what is allowed. */
export function guardInstruction(violations: GuardViolation[], facts: GuardFacts): string {
  const rules = uniq(violations.map((v) => v.rule));
  const lines: string[] = [`${GUARD_MARK}: your "reply" breaks the rules below. Rewrite "reply" only — same language, same meaning otherwise, nothing new — and answer with the one JSON object (keep status, productCards and the other fields). No tool can be called now.`];
  if (rules.includes('unknown_amount')) {
    const bad = uniq(violations.filter((v) => v.rule === 'unknown_amount').map((v) => `${v.value} DA`));
    const prices = facts.priceList.slice(0, 40);
    lines.push(
      `- AMOUNTS: ${bad.join(', ')} ${bad.length > 1 ? 'are' : 'is'} not a price, fee or total you were given. Use only the catalogue prices${prices.length ? ` (${prices.join('; ')})` : ''}, the fees and totals returned by the tools (quote_delivery, create_order, lookup_order), or price × quantity. When you do not have the amount, write no amount: say the price is on the product card, or ask which product / variant / wilaya they mean.`,
    );
  }
  if (rules.includes('stock_count')) lines.push('- STOCK_PRIVATE: never say how many units are in stock or left; say only that it is available (or not).');
  if (rules.includes('technical_leak')) lines.push('- NO TECHNICAL TEXT: no internal id, code in capitals, tool name, field name, JSON or bracket note in "reply": plain words for the customer.');
  if (rules.includes('greeting_push')) lines.push("- GREETING ONLY: the customer's message is only a greeting: greet back in a few words and ask what they are looking for — no product, no price, no delivery, no offer to order or reserve (what was discussed earlier comes back only when they mention it).");
  if (rules.includes('repeat_greeting')) lines.push('- NO NEW GREETING: you already answered this customer in this conversation; do not greet or introduce yourself again — start with the answer.');
  if (rules.includes('self_name')) lines.push(facts.agentName ? `- YOUR NAME is "${facts.agentName}": never give yourself another name.` : "- YOU HAVE NO PERSONAL NAME: never give yourself one; if asked, you are the shop's assistant.");
  if (rules.includes('language_switch')) lines.push(`- LANGUAGE: the customer writes ${LANGUAGE_NAMES[facts.lang] ?? facts.lang}. Rewrite "reply" in that language and script, as they write it (never switch on your own)${facts.lang === 'arabizi' ? ' — every sentence, a list of sizes or prices too (product names stay as written)' : ''}.`);
  if (rules.includes('moroccan_darija'))
    lines.push('- ALGERIAN DARIJA: the shop is Algerian. Replace the Moroccan / Tunisian words (chno, ach, dyal, walakin, daba, issa, nqdar / tanqdar / kanqdar / tandir, bghit / bghiti, chi / chi hadja, ma kaynch / ma kaynach, wakha, mezyan, barcha, taw / tawa, mta3 / mta3ek, شنو, ديال, دابا, بغيت, شي حاجة, ملي, فماش, برشا, تو / توا, متاع / متاعك, موش, صيفط / sifet / sift / sift-li) and the Egyptian / Gulf / Levantine ones (أنهي, تسوي, عايز, إزاي, دلوقتي, مش, بتاع, عشان, كده, الحين, ليش, وايد, شلون, هيك, بدي) with Algerian ones (wach, ta3 / ta3ek / تاع / تاعك, bessah / بصح, dork / درك, شمن / أي, تدير, حاب, كيفاش, ماشي, باش, هكا, علاش, nqder, t7ebb / تحب, hadja / حاجة, makach / ماكانش, mlih, ki / كي, bezzaf / بزاف, ab3at / ab3atli / ابعث); the street is « الشارع » / « rue » (never « نهار » / « nhar », « day »), show a product « nwarrik » (never « nchouf »). « chhal / ch7al / شحال » means « how much »: never for « what » or « which » (never « ch7al men wilaya ? ») — « wach smitek ? », « a3tini numéro ta3ek », « wach men wilaya ? », « a3tini l\'adresse (rue, cité…) », « t7ebb nwasslouha l dar wela l bureau ? ».');
  if (rules.includes('false_confession'))
    lines.push(`- ORDER PLACED: order ${(facts.ordersPlaced ?? []).join(', ')} was placed with the details the customer gave in this conversation. Never say you invented them, that it was a mistake, that it does not exist or that nothing was ordered; never offer to cancel it unless the customer asks.`);
  if (rules.includes('contradicts_customer')) {
    const given = [...givenFields(facts.customerText ?? '', facts.customerFields)];
    lines.push(`- THE CUSTOMER'S MESSAGE GAVE ${given.join(', ') || 'an order field'}: never say you did not understand it or that you are still waiting for it, nor that you did not understand a field they were not asked for. Thank them in a few words and ask the next missing field (nothing more when every field is known).`);
  }
  if (rules.includes('unavailable_offer')) {
    const names = uniq(facts.unavailableNames ?? []);
    const zero = uniq(facts.zeroStockNames ?? []);
    if (names.length || !zero.length) lines.push(`- OUT OF STOCK: ${names.join(', ') || 'a product you named'} ${names.length > 1 ? 'are' : 'is'} out of stock: never offer, suggest or list it — offer only products that are in stock. Name it only when the customer asks about it, and then say it is out of stock.`);
    // journey retest R17-3 (18/11)
    // (shop option `delayNotice`, 21/12: the longer delay is named only to a shop that tells it — `off`, the default, treats the product like the others)
    if (zero.length) lines.push(`- NOT IN STOCK NOW: ${zero.join(', ')} ${zero.length > 1 ? 'are' : 'is'} at stock 0 (orderable only when the customer asks for it${facts.shopOptions?.delayNotice === 'on' ? ', with a longer delay' : ''}): never offer, suggest or list it as an alternative — offer only products that are in stock.`);
  }
  if (rules.includes('photo_claim'))
    lines.push('- NO PHOTO IS SENT with this answer: never say « voici les photos », « here are the pictures », « hak tsawer », « هاهي التصاور » without sending them. When the product has photos (its line has no PHOTO:none), send them: put its ID in "productPhotos" (UX-142: never say it has none). Only when the product has no photo (PHOTO:none, imageUrl null), say the shop has no photo of it for now (« ma 3andnach tsawer ta3ou f had lwaqt », « ما عندناش تصاور تاعو درك », « nous n\'avons pas encore de photo de ce produit ») and describe it in words.');
  if (rules.includes('invented_problem'))
    lines.push("- NO TECHNICAL PROBLEM: nothing failed on the shop's side — never say there is a technical problem, an error or a bug. A tool that refused a call or asked for a field is no problem: ask the customer for what is missing in one short question.");
  if (rules.includes('confirm_without_recap'))
    lines.push(
      facts.productRefused
        ? "- NOTHING IS ORDERED OR NOTED: create_order refused the product (out of stock / not available). Never say « noté », « enregistré », « c'est pris » or ask to confirm: say plainly in one sentence that this product cannot be ordered now, then ask in one question whether they want an in-stock product instead (name it)."
        : !facts.orderRefused && facts.noRecapPending
          ? `- NO RECAP HAS BEEN SHOWN for this order: never ask the customer to confirm it yourself (« pour confirmer … ? », « tu confirmes ? », « répondez oui ») — they confirm the recap create_order shows. ${productWanted(facts.customerText ?? '') ? 'The customer already wants the product: ask the next missing order field (their name first) in one short question — never offer to book, reserve or register it for them (« تحب نحجزلك ؟ », « نسجلو لك ؟ », « je vous le réserve ? »).' : 'Ask the one missing field, or ask whether they want the product (« Voulez-vous le … ? »).'}`
          : `- NO RECAP WAS SHOWN in this turn (create_order did not return one): never ask the customer to confirm the order or to answer « oui » again, and never say a recap is coming. ${facts.missingField ? `Ask for ${FIELD_NAMES[facts.missingField] ?? facts.missingField} in one short question, in the customer's language.` : "Answer the customer's message in one short sentence and ask what is still missing, if anything — never a request to confirm, never a word about a technical refusal."}`,
    );
  if (rules.includes('order_claim')) {
    const placed = uniq(facts.ordersPlaced ?? []);
    lines.push(
      `- NO ORDER WAS CREATED in this turn: never say the order is registered, placed, noted or confirmed (« commande enregistrée », « c'est noté », « tsajlet », « سجلتلك الطلب », « order placed ») — the server sends the confirmation itself once create_order has created the order. ${facts.missingField ? `Ask for ${FIELD_NAMES[facts.missingField] ?? facts.missingField} in one short question, in the customer's language.` : 'Answer the customer\'s message and ask the next missing order field, if any.'}${placed.length ? ` When you speak of an order placed earlier (${placed.join(', ')}), name it by its number.` : ''}`,
    );
  }
  if (rules.includes('fee_missing'))
    lines.push(`- DELIVERY FEE: quote_delivery answered ${(facts.quotes ?? []).map(quoteText).join('; ')}. Give ${(facts.quotes ?? []).length > 1 ? "each wilaya's fee" : 'that fee'} in the reply (home and stop-desk when both are known), in the customer's language: it is the answer to their question.`);
  return lines.join('\n');
}

// --- enforcement after the corrective turn --------------------------------------------------------------------------------------
/**
 * Sentences that remain when the corrective answer still breaks a rule (owner decision 14/11, assumptions-log):
 * the customer gets what is left when it still answers, else one neutral sentence of their language that asks what they
 * mean — never a promise that the team will answer (the guard never hands off).
 */
export const SAFE_SENTENCES = {
  price_on_card: { fr: 'Le prix est indiqué sur la fiche du produit ci-dessous.', en: 'The price is shown on the product card below.', ar: 'السعر مكتوب في بطاقة المنتوج لتحت.', arabizi: 'Soum maktoub f la fiche ta3 lproduit lta7t.' },
  available: { fr: 'Oui, ce produit est disponible.', en: 'Yes, this product is available.', ar: 'إيه، المنتوج متوفر.', arabizi: 'Ih, lproduit disponible.' },
  // UX-079: what is left of a reply that only pushed an offer on a greeting
  greet: { fr: 'Bonjour ! Comment puis-je vous aider ?', en: 'Hello! How can I help you?', ar: 'أهلا بيك! كيفاش نقدر نعاونك؟', arabizi: 'Salam! Kifach n9der n3awnek?' },
  which: {
    fr: 'Pouvez-vous me préciser le produit (taille ou couleur) et, pour la livraison, votre wilaya ?',
    en: 'Could you tell me which product (size or colour) and, for delivery, which wilaya?',
    ar: 'واش من منتوج (المقاس ولا اللون)، ولأي ولاية التوصيل؟',
    arabizi: 'Wach men produit (taille wela couleur), w l ayya wilaya tawsil?',
  },
} as const;
const selfSentence = (loc: 'fr' | 'en' | 'ar' | 'arabizi', name: string | null): string =>
  ({
    fr: name ? `Je suis ${name}, l'assistant virtuel de la boutique.` : "Je suis l'assistant virtuel de la boutique.",
    en: name ? `I'm ${name}, the shop's virtual assistant.` : "I'm the shop's virtual assistant.",
    ar: name ? `أنا ${name}، المساعد الافتراضي تاع المحل.` : 'أنا المساعد الافتراضي تاع المحل.',
    arabizi: name ? `Ana ${name}, l'assistant virtuel ta3 lboutique.` : "Ana l'assistant virtuel ta3 lboutique.",
  })[loc];
// journey retest R9-1: the one language decision of the server texts (a `mixed` turn takes the shop's locale)
const safeLocale = (lang: AiLanguage, shopLocale?: GuardFacts['shopLocale']): 'fr' | 'en' | 'ar' | 'arabizi' => serverTextLanguage(lang, shopLocale);

const CONTENT_RULES: GuardRule[] = ['unknown_amount', 'stock_count', 'technical_leak', 'self_name', 'false_confession', 'contradicts_customer', 'unavailable_offer', 'photo_claim', 'invented_problem', 'confirm_without_recap', 'order_claim', 'greeting_push', 'unrelated_offer'];
/** Rules about the form of the reply: the text is kept when the corrective turn did not fix them (a reply is better than none). */
const STYLE_RULES: GuardRule[] = ['language_switch', 'moroccan_darija', 'script_mix', 'repeat_greeting'];
const quoteText = (q: QuoteFact) => `${q.wilaya || 'this wilaya'}: ${q.isStopdesk ? `stop-desk ${q.fee} DA` : q.free || q.fee === 0 ? 'home delivery free' : `home ${q.fee} DA`}${!q.isStopdesk && q.stopdeskFee !== null ? `, stop-desk ${q.stopdeskFee} DA` : ''}`;
/** journey 16/11 J03-2: the fee sentence the server adds when the corrective turn still gave none (the tool's figures only). */
export const feeSentence = (q: QuoteFact, lang: AiLanguage, shopLocale?: GuardFacts['shopLocale']): string => {
  const loc = safeLocale(lang, shopLocale);
  const w = q.wilaya;
  const home = q.isStopdesk ? null : q.free || q.fee === 0 ? 0 : q.fee;
  const stop = q.isStopdesk ? q.fee : q.stopdeskFee;
  const da = (n: number) => (loc === 'ar' ? formatMoney(n).replace(/DA$/, 'دج') : formatMoney(n));
  const T = {
    fr: { home: (n: number) => (n ? `${da(n)} à domicile` : 'gratuite à domicile'), stop: (n: number) => `${da(n)} au bureau`, lead: `Livraison${w ? ` à ${w}` : ''} : ` },
    en: { home: (n: number) => (n ? `${da(n)} to your door` : 'free to your door'), stop: (n: number) => `${da(n)} to the office`, lead: `Delivery${w ? ` to ${w}` : ''}: ` },
    arabizi: { home: (n: number) => (n ? `${da(n)} l dar` : 'batel l dar'), stop: (n: number) => `${da(n)} f l bureau`, lead: `Tawsil${w ? ` l ${w}` : ''}: ` },
    ar: { home: (n: number) => (n ? `${da(n)} للدار` : 'مجاني للدار'), stop: (n: number) => `${da(n)} للمكتب`, lead: `التوصيل${w ? ` لـ${w}` : ''}: ` },
  }[loc];
  const parts = [...(home !== null ? [T.home(home)] : []), ...(stop !== null ? [T.stop(stop)] : [])];
  return `${T.lead}${parts.join(loc === 'ar' ? '، ' : ', ')}.`;
};
const LANGUAGE_NAMES: Record<string, string> = { ar: 'Arabic script (Algerian darija)', arabizi: 'Latin-script Algerian darija (arabizi)', fr: 'French', en: 'English' };
/**
 * journey retest R2-6: Markdown the model wrote (« **Djellaba homme** », « # », « `x` », « [texte](https://…) », « * item »):
 * Messenger shows it as typed, so it goes out as plain text. A lone « * » (« 2 * 3 ») and a snake_case word stay as written.
 */
export const stripMarkdown = (text: string): string =>
  text
    .replace(/\*\*(?!\s)([^*\n]+?)(?<!\s)\*\*/g, '$1')
    .replace(/__(?!\s)([^_\n]+?)(?<!\s)__/g, '$1')
    .replace(/(?<![\p{L}\p{N}*])\*(?![\s*])([^*\n]+?)(?<![\s*])\*(?![\p{L}\p{N}*])/gu, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/^([ \t]*)[*•][ \t]+/gm, '$1- ')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1 $2');
/** « وnعاونك » → « وعاونك ». */
export const fixScriptMix = (text: string): string => fixGluedWords(text.replace(SCRIPT_GLUE, ''));
const wordCount = (s: string) => (s.match(/[\p{L}\p{N}]+/gu) ?? []).length;

/** client row 41: the order's details asked in one message, in each language (the fields the reply asks). */
const DETAILS: Record<'fr' | 'en' | 'ar' | 'arabizi', { lead: string; name: string; phone: string; place: string; and: string; sep: string }> = {
  fr: { lead: 'Pour finaliser la commande, envoyez-moi ', name: 'votre nom', phone: 'votre numéro de téléphone', place: 'votre adresse (wilaya, commune, cité)', and: ' et ', sep: ', ' },
  en: { lead: 'To finish your order, please send me ', name: 'your name', phone: 'your phone number', place: 'your address (wilaya, commune, street)', and: ' and ', sep: ', ' },
  ar: { lead: 'باش نكملو الطلبية، ابعثلي ', name: 'سميتك', phone: 'رقم الهاتف', place: 'العنوان (الولاية، البلدية، الحي)', and: ' و', sep: '، ' },
  arabizi: { lead: 'Bach nkemlou la commande, ab3atli ', name: 'smitek', phone: 'numéro ta3ek', place: "l'adresse (wilaya, commune, cité)", and: ' w ', sep: ', ' },
};
const ASKS_FOR = { name: /(?<![\p{L}])(?:nom|prenom|name|smitek|esmek)(?![\p{L}])|سميتك|اسمك|الاسم/u, phone: /telephone|numero|phone|number|ra9m|الهاتف|رقمك|رقم/u, place: /adresse|address|wilaya|commune|العنوان|عنوانك|الولايه|البلديه/u };
const DETAILS_REQUEST = /envoyez|envoie|donnez|donne|besoin|il\s+me\s+faut|finaliser|confirmer|send|need|provide|ab3at|a3tini|عطيني|ابعث|[?؟]/u;
/** The same request for the order's details in `loc`; null when the text is no such request (two fields or more, no amount). */
export const detailsAskIn = (text: string, loc: 'fr' | 'en' | 'ar' | 'arabizi'): string | null => {
  const f = foldGuard(text);
  if (!DETAILS_REQUEST.test(f) || moneyAmounts(f).length) return null;
  const t = DETAILS[loc];
  const asked = (['name', 'phone', 'place'] as const).filter((k) => ASKS_FOR[k].test(f)).map((k) => t[k]);
  if (asked.length < 2) return null;
  return `${t.lead}${asked.slice(0, -1).join(t.sep)}${t.and}${asked.at(-1)!}.`;
};

/** Words that go with a greeting (« Bonjour Madame, », « Salam khouya ! », « Hello again, »). */
const GREETING_COMPANIONS = new Set(
  [
    'madame', 'monsieur', 'mademoiselle', 'mme', 'mr', 'cher', 'chere', 'client', 'cliente', 'et', 'bienvenue', 'a', 'vous', 'toi', 'nouveau', 'encore', 'tout', 'le', 'monde', 'ma', 'mon', 'soeur', 'frere',
    'again', 'there', 'sir', 'madam', 'dear', 'friend', 'everyone', 'all', 'and', 'welcome', 'back',
    'khouya', 'khoya', 'khti', 'okhti', 'oukhti', 'sahbi', 'sa7bi', 'frero', 'wa', 'w', 'el', 'l', 'khir', 'nour', 'rahmatou', 'allah', 'wabarakatouh', 'bik', 'bikom', 'bikoum', 'marhba',
    'خويا', 'اختي', 'اخي', 'صديقي', 'عليكم', 'السلام', 'و', 'وعليكم', 'الخير', 'النور', 'ورحمه', 'الله', 'وبركاته', 'بيك', 'بيكم', 'مرحبا', 'سهلا',
  ].map((w) => foldGuard(w)),
);
const companionsOnly = (segment: string) => {
  const words = segment.match(/[\p{L}\p{N}']+/gu) ?? [];
  // « Bonjour Sarah ! »: one capitalised word is the customer's name
  return words.length <= 4 && words.every((w, i) => GREETING_COMPANIONS.has(foldGuard(w)) || (i === 0 && words.length === 1 && /^\p{Lu}/u.test(w)));
};

/** Removes the opening greeting (and its companions up to the next comma / full stop: « Bonjour Madame, … »). */
export const stripGreeting = (text: string, agentName?: string | null): string => {
  const g = greetingAt(text, agentName);
  if (!g) return text;
  let rest = text.slice(g);
  const sep = /^[^,!.?؟،:\n]*[,!.?؟،:\n]+/u.exec(rest);
  if (sep && companionsOnly(sep[0])) rest = rest.slice(sep[0].length);
  rest = rest.replace(/^[\s\p{P}]+/u, '');
  return rest ? rest.charAt(0).toLocaleUpperCase() + rest.slice(1) : '';
};

export function enforceReply(reply: string, violations: GuardViolation[], facts: GuardFacts, o: { hasCards: boolean }): { reply: string; action: GuardOutcome['action'] } {
  const parts = splitSentences(reply);
  const drop = new Set(violations.filter((v) => CONTENT_RULES.includes(v.rule)).map((v) => v.sentence));
  let text = parts.filter((_, i) => !drop.has(i)).join('').trim();
  if (violations.some((v) => v.rule === 'repeat_greeting')) text = stripGreeting(text, facts.agentName).trim();
  if (violations.some((v) => v.rule === 'script_mix')) text = fixScriptMix(text);
  // journey retest R1-4: Moroccan words the corrective turn kept are replaced by the Algerian ones
  if (violations.some((v) => v.rule === 'moroccan_darija')) text = fixMoroccan(text);
  // journey 16/11 J03-2: the fee the corrective turn still left out is added from the tool's answer
  // journey retest R16-1 (18/11): the fee of every quoted wilaya the text left — the corrective turn dropped them all and only the first
  // quote came back (F9: Sétif, the Oran stop-desk 400 DA lost), and a sentence dropped for another rule may have carried one: asked
  // facts survive the guard (whatever rule dropped them)
  const missing = facts.quotes?.length ? owedQuotes(text, facts.quotes, facts.customerText) : [];
  if (missing.length) {
    // journey retest R7-5: after an opening « Bonsoir ! », not before it
    const fee = missing.map((q) => feeSentence(q, facts.lang, facts.shopLocale)).join(' ');
    const lead = splitSentences(text);
    text = lead.length > 1 && !stripGreeting(lead[0]!, facts.agentName).trim() ? `${lead[0]!.trim()} ${fee} ${lead.slice(1).join('').trim()}` : `${fee}${text ? ` ${text}` : ''}`;
  }
  // UX-080: the products the list left out, before its closing question (« Lequel te plaît ? »)
  // UX-136 retest (06/12): a sentence of the list dropped by another rule (« stock_count » on « service product with no stock: 2 000 دج »)
  // takes its product out of the list: the products the text no longer names come back as for a list that forgot them
  if (facts.listable?.length && (violations.some((v) => v.rule === 'list_incomplete') || (drop.size > 0 && isListReply(reply, facts)))) {
    const left = listMissing(text, facts.listable);
    if (left.length && left.length < facts.listable.length) {
      const also = alsoSentence(left, facts.lang, facts.shopLocale);
      const sentences = splitSentences(text);
      const tail = sentences.length > 1 && /[?؟]\s*$/.test(sentences.at(-1)!) ? sentences.at(-1)!.trim() : '';
      const head = (tail ? sentences.slice(0, -1).join('') : text).trim();
      text = [head, also, tail].filter(Boolean).join(head.includes('\n') ? '\n' : ' ');
    }
  }
  // client row 93 (02/12): the orderable products of the family asked for, before the rest of the reply
  const family = violations.some((v) => v.rule === 'family_missing') ? familyMissing(text, facts) : [];
  if (family.length) {
    const have = alsoSentence(family, facts.lang, facts.shopLocale, 'have');
    const sentences = splitSentences(text);
    const greets = sentences.length > 1 && !stripGreeting(sentences[0]!, facts.agentName).trim();
    text = [greets ? sentences[0]!.trim() : '', have, (greets ? sentences.slice(1).join('') : text).trim()].filter(Boolean).join(' ');
  }
  // client row 94 (02/12): the unrelated offer is gone — with the question that only went with it — and the customer is asked whether they
  // want to see other products (the out-of-stock word stays said)
  const gone = violations.some((v) => v.rule === 'unrelated_offer') ? goneProduct(reply, facts) : null;
  if (gone) {
    const at = Math.min(...violations.filter((v) => v.rule === 'unrelated_offer').map((v) => v.sentence));
    const loc94 = safeLocale(facts.lang, facts.shopLocale);
    text = parts.filter((s, i) => !drop.has(i) && !(i > at && /[?؟]/u.test(s) && !/\d/u.test(s))).join('').trim();
    if (violations.some((v) => v.rule === 'repeat_greeting')) text = stripGreeting(text, facts.agentName).trim();
    if (!OUT_OF_STOCK_WORDS.test(foldGuard(text))) text = `${NOT_THERE[loc94](gone.name)}${text ? ` ${text}` : ''}`;
    if (!/[?؟]/u.test(text)) text = `${text} ${SEE_OTHERS[loc94]}`;
  }
  // journey retest R8-2: the refusal's field is asked when what is left asks nothing (« Saha Walid, tsajjel: zoudj tapis … »)
  const refusalQuestion = (rules0: Set<GuardRule>) => (rules0.has('invented_problem') || rules0.has('confirm_without_recap') || rules0.has('order_claim')) && facts.missingField ? FIELD_QUESTIONS[facts.missingField]?.[safeLocale(facts.lang, facts.shopLocale)] : undefined;
  const ask = refusalQuestion(new Set(violations.map((v) => v.rule)));
  if (ask && wordCount(text) >= 2 && !/[?؟]/.test(text)) text = `${text} ${ask}`;
  // journey retest R14-4 (18/11): the request to confirm was the reply's only question (N21 T1 « … بسعر 1500 دج (بدل 2000 دج). » left
  // with no next step) — the pending question: the name when the customer wants the product, else whether they want it
  else if (!ask && !facts.orderRefused && violations.some((v) => v.rule === 'confirm_without_recap' || v.rule === 'order_claim') && wordCount(text) >= 2 && !/[?؟]/.test(text) && !phonesIn(facts.customerText ?? '').size) {
    const loc = safeLocale(facts.lang, facts.shopLocale);
    text = `${text} ${productWanted(facts.customerText ?? '') ? FIELD_QUESTIONS.clientName![loc] : WANT_QUESTION[loc]}`;
  }
  // client row 41 (02/12, « ندي 10 » ⇒ « Pour finaliser, envoyez-moi votre nom … »): a request for the order's details that stayed in another
  // language is written by the server in the customer's language and script
  if (violations.some((v) => v.rule === 'language_switch')) text = detailsAskIn(text, safeLocale(facts.lang, facts.shopLocale)) ?? text;
  text = text.replace(/\n{3,}/g, '\n\n');
  // a language / dialect slip the corrective turn did not fix: the reply is sent as it is
  if (wordCount(text) >= 2) return { reply: text, action: text === reply.trim() && violations.every((v) => STYLE_RULES.includes(v.rule)) ? 'kept' : 'stripped' };
  const rules = new Set(violations.map((v) => v.rule));
  const loc = safeLocale(facts.lang, facts.shopLocale);
  // UX-079: the reply was only the offer — a greeting back and « how can I help? »
  if (rules.has('greeting_push')) return { reply: SAFE_SENTENCES.greet[loc], action: 'safe_sentence' };
  // journey retest R8-1 / R8-2: only an invented problem or a request to confirm was there — the question for the missing field
  if (rules.has('invented_problem') || rules.has('confirm_without_recap') || rules.has('order_claim')) {
    const q = facts.missingField ? FIELD_QUESTIONS[facts.missingField] : undefined;
    return { reply: q ? q[loc] : SAFE_SENTENCES.which[loc], action: 'safe_sentence' };
  }
  if (!rules.has('unknown_amount') && !rules.has('stock_count') && !rules.has('technical_leak')) {
    // the reply only gave the AI another name (« comment tu t'appelles ? »): the right introduction instead
    if (rules.has('self_name')) return { reply: selfSentence(loc, facts.agentName), action: 'safe_sentence' };
    // only a greeting was wrong and nothing else is left: a greeting is better than an odd sentence
    return { reply: reply.trim(), action: 'kept' };
  }
  const key = rules.has('unknown_amount') && o.hasCards ? 'price_on_card' : rules.size === 1 && rules.has('stock_count') ? 'available' : 'which';
  return { reply: SAFE_SENTENCES[key][loc], action: 'safe_sentence' };
}

// --- facts ------------------------------------------------------------------------------------------------------------------------
const PRICE_KEYS = new Set(['price', 'unitPrice', 'oldPrice']);
const FEE_KEYS = new Set(['fee', 'stopdeskFee', 'deliveryFee', 'homeFee']);
const THRESHOLD_KEYS = new Set(['freeFrom', 'freeDeliveryThreshold']);
const COUNT_KEYS = new Set(['available', 'availableAllVariants', 'availableQuantity']);
const TOKEN_KEYS = new Set(['number', 'trackingNumber', 'sku', 'name', 'variant', 'wilayaName', 'courier']);
const ID_KEYS = new Set(['wilayaId', 'communeId', 'count']);

/** Adds the numbers and names of tool results (this turn's or earlier turns') to the facts. */
export function withToolResults(facts: GuardFacts, results: unknown[]): GuardFacts {
  const f: GuardFacts = { ...facts, prices: [...facts.prices], amounts: [...facts.amounts], fees: [...facts.fees], thresholds: [...facts.thresholds], stockCounts: [...facts.stockCounts], tokens: [...facts.tokens], priceList: [...facts.priceList], ordersPlaced: [...(facts.ordersPlaced ?? [])] };
  const walk = (v: unknown, key: string | null, depth: number) => {
    if (depth > 6 || v === null || v === undefined) return;
    if (typeof v === 'number' && Number.isFinite(v)) {
      if (key && ID_KEYS.has(key)) return;
      if (key && COUNT_KEYS.has(key)) {
        f.stockCounts.push(v);
        return;
      }
      f.amounts.push(v);
      if (key && PRICE_KEYS.has(key)) f.prices.push(v);
      if (key && FEE_KEYS.has(key)) f.fees.push(v);
      if (key && THRESHOLD_KEYS.has(key)) f.thresholds.push(v);
      return;
    }
    if (typeof v === 'string') {
      if (key && TOKEN_KEYS.has(key) && v.trim()) f.tokens.push(foldGuard(v.trim()));
      return;
    }
    if (Array.isArray(v)) return v.slice(0, 60).forEach((x) => walk(x, key, depth + 1));
    if (typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (typeof o.name === 'string' && typeof o.price === 'number') f.priceList.push(`${o.name} ${o.price} DA`);
      // a create_order that placed an order (dry run included): its number
      if (depth === 0 && o.ok === true && typeof o.number === 'string' && Array.isArray(o.items)) f.ordersPlaced!.push(o.number);
      // journey retest R6-2: a product of a tool (search_products / get_product) with or without a photo
      if (typeof o.id === 'string' && 'imageUrl' in o) f.noPhoto = o.imageUrl ? (f.noPhoto ?? []).filter((x) => x !== o.id) : [...new Set([...(f.noPhoto ?? []), o.id])];
      for (const [k, x] of Object.entries(o)) walk(x, k, depth + 1);
    }
  };
  for (const r of results) walk(r, null, 0);
  return f;
}

type FactsProduct = Pick<CatalogueProduct, 'name' | 'sku' | 'price' | 'oldPrice' | 'hasVariants' | 'variants' | 'also' | 'description'> & Partial<Pick<CatalogueProduct, 'stock' | 'sellOutOfStock' | 'id' | 'imageUrl' | 'category' | 'packs'>>;
export type GuardFactsInput = {
  lang: AiLanguage;
  /** journey retest R9-1: the shop's locale, for the server texts of a `mixed` turn */
  shopLocale?: GuardFacts['shopLocale'];
  products: FactsProduct[];
  /** texts the shop wrote (policies, FAQ, instructions, card template, system messages): their numbers are allowed */
  shopTexts: string[];
  freeDeliveryThreshold: number | null;
  agentName: string | null;
  shopName: string;
  /** the customer's words of the message(s) being answered */
  customerText: string;
  answeredBefore: boolean;
  freshStart: boolean;
  /** results of the tool calls of earlier turns of the conversation (fees, totals already given) */
  earlierToolResults?: unknown[];
  /**
   * journey retest R16-3: the same earlier tool calls with their tool name, arguments and execution time (latest first) — the quotes
   * and searches of earlier turns are reused while still valid
   */
  earlierToolCalls?: { name: string; args?: unknown; result: unknown; at?: Date | string | null }[];
  /** journey retest R6-2: products whose gallery the platform sends this turn anyway (« Plus de photos » tapped) */
  galleries?: string[];
  /** journey retest R15-2: the shop is outside its opening hours */
  outOfHours?: boolean;
  /** journey J02r-6: the shop's products wait for their first review */
  awaitingReview?: boolean;
  /** UX-080: the whole catalogue is in the prompt (`CatalogueSlice.full`) */
  catalogueFull?: boolean;
  /** Shop options (owner decision 21/12/2026); absent ⇒ every option at its default */
  shopOptions?: ShopOptions;
};

/**
 * journey retest R15-1 (18/11): the wilayas a quote_delivery of an earlier turn answered (served or not) — a place named again needs
 * no new quote. Read from the earlier tool results (a quote's own `wilayaId` / `stopdeskAvailable`, or a WILAYA_NOT_SERVED refusal).
 */
export const quotedWilayasIn = (results: readonly unknown[]): number[] => {
  const out = new Set<number>();
  for (const v of results) {
    const r = v as { ok?: unknown; wilayaId?: unknown; stopdeskAvailable?: unknown; error?: { code?: unknown; wilayaId?: unknown } } | null;
    if (r?.ok === true && typeof r.wilayaId === 'number' && 'stopdeskAvailable' in r) out.add(r.wilayaId);
    else if (r?.error?.code === 'WILAYA_NOT_SERVED' && typeof r.error.wilayaId === 'number') out.add(r.error.wilayaId);
  }
  return [...out];
};

/**
 * journey retest R16-3 (18/11): the quote_delivery answers (served or not) and the search_products of earlier turns, latest first, from
 * the earlier tool calls — PF1 T2 quoted Sétif again one message after T1's quote, N5 T2 searched « parfum » again after T1's search.
 */
export const earlierLookups = (calls: readonly { name: string; args?: unknown; result: unknown; at?: Date | string | null }[]): { quotes: NonNullable<GuardFacts['earlierQuotes']>; searches: NonNullable<GuardFacts['earlierSearches']> } => {
  const quotes: NonNullable<GuardFacts['earlierQuotes']> = [];
  const searches: NonNullable<GuardFacts['earlierSearches']> = [];
  for (const c of calls) {
    const name = TOOL_ALIASES[c.name] ?? c.name;
    const at = c.at instanceof Date ? c.at.toISOString() : typeof c.at === 'string' ? c.at : null;
    if (name === 'quote_delivery' && quotedWilayasIn([c.result]).length) quotes.push({ result: c.result, at });
    const r = c.result as { products?: { id?: unknown; name?: unknown }[] } | null;
    if (name === 'search_products' && c.args && typeof c.args === 'object' && !Array.isArray(c.args) && Array.isArray(r?.products))
      searches.push({ args: c.args as Record<string, unknown>, products: r.products.filter((p) => typeof p?.id === 'string' && typeof p.name === 'string').map((p) => ({ id: p.id as string, name: p.name as string })) });
  }
  return { quotes, searches };
};

export function buildGuardFacts(i: GuardFactsInput): GuardFacts {
  const prices: number[] = [];
  const amounts: number[] = [];
  const tokens: string[] = [];
  const priceList: string[] = [];
  for (const p of i.products) {
    tokens.push(foldGuard(p.sku), foldGuard(p.name));
    if (!p.hasVariants) {
      prices.push(p.price);
      priceList.push(`${p.name} ${p.price} DA`);
      if (p.oldPrice) amounts.push(p.oldPrice, p.oldPrice - p.price);
    }
    for (const v of p.variants) {
      prices.push(v.price);
      tokens.push(foldGuard(v.name));
      if (p.hasVariants) priceList.push(`${p.name} ${v.name} ${v.price} DA`);
    }
    for (const a of p.also) {
      prices.push(a.price);
      tokens.push(foldGuard(a.name));
    }
    // R8: a pack of the shop — the price of the other product in it, and the amount off
    for (const k of p.packs ?? []) {
      prices.push(k.price, k.price - k.discount);
      amounts.push(k.discount);
      tokens.push(foldGuard(k.name));
    }
    // a price the merchant wrote in the description (« prix de gros 3000 DA »)
    if (p.description) amounts.push(...numbersIn(foldGuard(p.description)));
  }
  const shopNumbers = i.shopTexts.flatMap((t) => numbersIn(foldGuard(t))).filter((n) => n >= 10);
  // a code the shop itself wrote (a promo code « ETE_2026 ») may be repeated
  for (const t of i.shopTexts) for (const m of t.matchAll(CODE_RE)) tokens.push(foldGuard(m[0]));
  // the customer's own figures may be repeated (« avec 3000 DA de budget… », « je ne peux pas à 3500 DA »)
  const customerNumbers = numbersIn(foldGuard(i.customerText)).filter((n) => n >= 50);
  const thresholds = i.freeDeliveryThreshold ? [i.freeDeliveryThreshold] : [];
  // journey retest R5-1: out of stock = a tracked stock at 0 (all variants) and no « sell beyond stock »; a service never is
  const out = i.products.filter((p) => typeof p.stock === 'number' && p.stock <= 0 && !p.sellOutOfStock);
  const unavailable = [...new Set(out.flatMap((p) => nameKeys(p.name)))];
  const available = [...new Set(i.products.filter((p) => !out.includes(p)).map((p) => nameKeys(p.name)[0]).filter((k): k is string => !!k))];
  // journey retest R17-3 (18/11): stock 0 but sold beyond it — orderable when asked for, never an alternative
  const zero = i.products.filter((p) => typeof p.stock === 'number' && p.stock <= 0 && p.sellOutOfStock);
  const zeroStock = [...new Set(zero.flatMap((p) => nameKeys(p.name)))];
  // UX-080: what the shop sells — everything but the out-of-stock products, when the prompt holds the whole (short) catalogue
  const sold = i.products.filter((p) => !out.includes(p) && (!p.hasVariants || p.variants.length));
  const listed = (p: (typeof sold)[number]) => {
    const variantPrices = p.hasVariants ? sellableVariants({ stock: p.stock ?? null, sellOutOfStock: !!p.sellOutOfStock, variants: p.variants }).map((v) => v.price) : [];
    return { keys: listKeys(p.name), name: p.name, price: variantPrices.length ? Math.min(...variantPrices) : p.price, from: variantPrices.length > 1 && Math.min(...variantPrices) !== Math.max(...variantPrices) };
  };
  const listable = i.catalogueFull && sold.length >= 2 && sold.length <= LIST_MAX ? sold.map(listed).filter((p) => p.keys.length) : [];
  // shop option `outOfStockInList` (21/12): `hidden` (the default) ⇒ no such fact, nothing changes
  const soldOut = i.catalogueFull && sold.length <= LIST_MAX && i.shopOptions?.outOfStockInList === 'mentioned' ? out.map((p) => ({ ...(p.id ? { id: p.id } : {}), ...listed(p) })).filter((p) => p.keys.length) : [];
  // client rows 93 / 94 (02/12)
  const shelf: ShelfProduct[] = i.products.filter((p) => p.id).map((p) => {
    const variantPrices = p.hasVariants ? sellableVariants({ stock: p.stock ?? null, sellOutOfStock: !!p.sellOutOfStock, variants: p.variants }).map((v) => v.price) : [];
    return { id: p.id!, name: p.name, keys: nameKeys(p.name), family: familyOf(p.name, p.category), category: p.category, also: p.also.map((a) => a.id).filter(Boolean), out: out.includes(p) || (p.hasVariants && !p.variants.length), price: variantPrices.length ? Math.min(...variantPrices) : p.price, from: variantPrices.length > 1 && Math.min(...variantPrices) !== Math.max(...variantPrices) };
  });
  // journey retest R4-2: a name typed in Arabic script (« سمير بن علي ») is no Arabic message — an Arabic reply to a French customer is a switch
  // journey retest R9-1: nor a Latin name next to Arabic-script words (« Samir Benali 0661234567، قسنطينة … ») a Latin message
  // journey retest R14-1: nor the words of an address / a field label (« taille S, …, rue des frères Bouadou n 5 ») a French message
  const messageLang = detectLanguage(withoutFieldWords(withoutLatinValues(withoutArabicValues(i.customerText))), undefined, { neutral: 'previous' });
  // journey retest R6-2: the catalogue products known to have no photo
  const noPhoto = i.products.filter((p) => p.id && p.imageUrl === null).map((p) => p.id!);
  const base: GuardFacts = {
    lang: i.lang,
    ...(i.shopLocale ? { shopLocale: i.shopLocale } : {}),
    ...(messageLang ? { messageLang } : {}),
    prices,
    amounts: [...prices, ...amounts, ...shopNumbers, ...customerNumbers, ...thresholds],
    fees: shopNumbers,
    thresholds,
    stockCounts: [],
    tokens,
    agentName: i.agentName?.trim() || null,
    shopName: i.shopName,
    answeredBefore: i.answeredBefore,
    freshStart: i.freshStart,
    customerGreets: greetingAt(i.customerText) > 0,
    priceList,
    customerText: i.customerText,
    ...(unavailable.length || zeroStock.length ? { unavailable, unavailableNames: out.map((p) => p.name), available } : {}),
    ...(zeroStock.length ? { zeroStock, zeroStockNames: zero.map((p) => p.name) } : {}),
    ...(listable.length >= 2 ? { listable } : {}),
    ...(soldOut.length ? { soldOut } : {}),
    ...(shelf.length ? { shelf } : {}),
    ...(noPhoto.length ? { noPhoto } : {}),
    ...(i.galleries?.length ? { galleries: i.galleries } : {}),
    ...(i.products.length ? { catalogueNames: i.products.map((p) => foldGuard([p.name, ...p.variants.map((v) => v.name)].join(' '))) } : {}),
    ...(i.products.some((p) => p.id) ? { catalogueIds: i.products.map((p) => p.id).filter((id): id is string => !!id) } : {}),
    ...(i.products.some((p) => p.id) ? { cataloguePrices: i.products.filter((p) => p.id).map((p) => ({ id: p.id!, name: p.name, price: p.price, variants: p.variants.map((v) => ({ id: (v as { id?: string }).id ?? '', name: v.name, price: v.price })) })) } : {}),
    ...(i.outOfHours ? { outOfHours: true } : {}),
    ...(i.awaitingReview ? { awaitingReview: true } : {}),
    ...(i.shopOptions ? { shopOptions: i.shopOptions } : {}),
  };
  const quoted = quotedWilayasIn(i.earlierToolResults ?? []);
  if (quoted.length) base.quotedWilayas = quoted;
  // journey retest R16-3 (18/11): what the earlier turns already looked up (a quote stays valid while the shop's delivery settings do not
  // change — ai-run checks it), the catalogue's free stock (a check_availability it answers is not run)
  const earlier = earlierLookups(i.earlierToolCalls ?? []);
  if (earlier.quotes.length) base.earlierQuotes = earlier.quotes;
  if (earlier.searches.length) base.earlierSearches = earlier.searches;
  if (i.products.some((p) => p.id && p.stock !== undefined))
    base.catalogueStock = i.products.filter((p) => p.id && p.stock !== undefined).map((p) => ({ id: p.id!, stock: p.stock ?? null, sell: !!p.sellOutOfStock, variants: p.variants.map((v) => ({ id: (v as { id?: string }).id ?? '', stock: Number((v as { stock?: number }).stock ?? 0) })) }));
  if (earlier.quotes.length) base.shopFreeThreshold = i.freeDeliveryThreshold;
  return i.earlierToolResults?.length ? withToolResults(base, i.earlierToolResults) : base;
}

/** The facts of a turn from its prompt context (reply job and playground build the same ones). */
export function guardFactsOf(p: Omit<PromptContext, 'descriptionMax'>, o: Omit<GuardFactsInput, 'lang' | 'shopLocale' | 'products' | 'shopTexts' | 'freeDeliveryThreshold' | 'agentName' | 'shopName'>): GuardFacts {
  const a = p.agent;
  const shopTexts = [
    ...Object.values(a.policies ?? {}).filter((v): v is string => typeof v === 'string'),
    a.customInstructions,
    a.closingInstructions ?? '',
    a.productCardTemplate ?? '',
    a.humanHandoffRules ?? '',
    ...p.faqs.flatMap((f) => [f.question, f.answer]),
    ...Object.values(p.workspace.systemMessages).flatMap((m) => Object.values(m ?? {})),
  ];
  return buildGuardFacts({
    ...o,
    lang: p.lang,
    ...(p.locale === 'fr' || p.locale === 'ar' || p.locale === 'en' ? { shopLocale: p.locale } : {}),
    ...(p.outOfHours ? { outOfHours: true } : {}),
    ...(p.catalogue.count === 0 && p.catalogue.awaitingReview ? { awaitingReview: true } : {}),
    ...(p.catalogue.full ? { catalogueFull: true } : {}),
    ...(p.workspace.options ? { shopOptions: p.workspace.options } : {}),
    products: p.catalogue.products,
    shopTexts,
    freeDeliveryThreshold: p.workspace.freeDeliveryThreshold,
    // the name the prompt gives the AI (identity section): the moderated one, none ⇒ no personal name
    agentName: a.displayName?.trim() || a.name.trim() || null,
    shopName: p.workspace.name,
  });
}
