// PV-DJABER-03 D6 / D9 (owner decision 22/12/2026) — « L'IA demande au client la société de livraison qu'il souhaite, sans
// insister ; sinon le marchand choisit. » The question is one line of the server recap (like the pack offer): asked ONCE per order,
// never by the model, never again. The answer is read by the server from the customer's own words — never from a model argument:
//   - a message that names ONE of the companies of the question ⇒ that company is recorded with the order (`preferredCourierBy =
//     customer`);
//   - no answer, « n'importe », a name that is none of them, two names, « pas Yalidine » ⇒ nothing is recorded: the team chooses.
// A company name alone never places the order: the customer still answers yes to the recap. Pure.
import type { CourierCompany } from '../../delivery/courier-choice';
import { confirmation, courierQuestionOf, latestRecap, orderedBefore, phoneCheckAsked, recapPending, storedOrderArgs, type OrderCallHistory } from './order-confirmation';
import { foldText } from './wilaya-aliases';

export type { CourierCompany };
export { courierQuestionOf };

const isCreate = (h: OrderCallHistory[number]) => (h.name ?? 'create_order') === 'create_order';
const placedAt = (history: OrderCallHistory | undefined): number => Math.max(0, ...(history ?? []).filter((h) => isCreate(h) && (h.result as { ok?: unknown } | null)?.ok === true).map((h) => h.at.getTime()));

/**
 * The question of the order being taken: the FIRST recap that asked it since the last order placed in the conversation (the history
 * holds the last 2 hours). Null: not asked yet — the next first recap may ask it. Once asked it is never asked again for this order,
 * whatever the customer answered (« sans insister »).
 */
export const courierQuestionAsked = (history: OrderCallHistory | undefined): { at: Date; companies: CourierCompany[] } | null => {
  const since = placedAt(history);
  let first: { at: Date; companies: CourierCompany[] } | null = null;
  for (const h of history ?? []) {
    if (!isCreate(h) || h.at.getTime() <= since) continue;
    const companies = courierQuestionOf(h.result);
    if (companies && (!first || h.at.getTime() < first.at.getTime())) first = { at: h.at, companies };
  }
  return first;
};

// --- reading a company name in the customer's words -------------------------------------------------------------------------
const tokens = (s: string): string[] => foldText(s).split(' ').filter(Boolean);
/** How people write the well-known companies besides their name (folded), by a word of the name the shop shows. */
const SPELLINGS: Record<string, string[]> = {
  yalidine: ['yalidin', 'yaledine', 'yalidine', 'yalidines', 'ياليدين', 'يالدين', 'ياليدان', 'يالدين'],
  zr: ['zr', 'z r', 'zrexpress', 'زاد ار', 'زد ار', 'زاد ار اكسبرس', 'زد ار اكسبرس', 'زر اكسبرس'],
  guepex: ['guepex', 'gepex', 'guepeks', 'قيباكس', 'غيباكس', 'جيباكس', 'قيبكس'],
  ecotrack: ['ecotrack', 'eco track', 'ecotrak', 'ايكوتراك', 'ايكو تراك', 'اكوتراك'],
  maystro: ['maystro', 'maestro', 'مايسترو'],
  noest: ['noest', 'nord et ouest', 'نويست'],
  dhd: ['dhd', 'دي اش دي'],
  procolis: ['procolis', 'pro colis', 'بروكوليس'],
};
/** Words of a company name that name no company on their own. */
const GENERIC = new Set(['express', 'livraison', 'delivery', 'transport', 'transporteur', 'societe', 'company', 'service', 'services', 'colis', 'el', 'al', 'la', 'le', 'de', 'du', 'dz', 'algerie', 'algeria', 'توصيل', 'شركه', 'خدمه'].map((w) => foldText(w)));
/** Everyday words a company name may start with: alone they name no company (« livraison rapide svp » is not « Rapide Colis »). */
const EVERYDAY = new Set(['rapide', 'speed', 'fast', 'top', 'super', 'best', 'bon', 'bonne', 'pro', 'eco', 'flash', 'star', 'first', 'prime', 'plus', 'new', 'mon', 'ma', 'go', 'allo', 'chez', 'mister', 'mr', 'sarl', 'eurl', 'ets', 'سريع', 'توب'].map((w) => foldText(w)));
/** A negative word right before the name: « pas Yalidine », « sauf ZR », « ماشي ياليدين » — not a choice of that company. */
const NEGATIVE = new Set(['pas', 'sauf', 'sans', 'non', 'no', 'not', 'except', 'jamais', 'never', 'machi', 'mechi', 'mach', 'bla', 'blach', 'ماشي', 'مشي', 'مش', 'موش', 'بلا', 'لا', 'الا', 'ماعدا'].map((w) => foldText(w)));
const ARTICLES = new Set(['le', 'la', 'l', 'el', 'al', 'les', 'de', 'du', 'd', 'avec', 'chez', 'par', 'with', 'm3a', 'مع'].map((w) => foldText(w)));

const distance = (a: string, b: string): number => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
};
/** A word as the customer typed it against a word of the name: the same, or one slip in a word of 5 letters or more (two from 8). */
const sameWord = (typed: string, word: string): boolean => typed === word || (word.length >= 5 && typed.length >= 4 && typed[0] === word[0] && distance(typed, word) <= (word.length >= 8 ? 2 : 1));

/** The ways a company may be written: its name, the name in one word, its first distinctive word, the known spellings. */
const formsOf = (company: CourierCompany, others: readonly CourierCompany[]): string[][] => {
  const name = tokens(company.name);
  if (!name.length) return [];
  const forms: string[][] = [name];
  if (name.length > 1) forms.push([name.join('')]);
  const joined = name.join('');
  // the first word alone (« ZR » for « ZR Express ») when it is a name of its own and no other company starts with it
  const first = name[0]!;
  if (name.length > 1 && first.length >= 2 && !GENERIC.has(first) && !EVERYDAY.has(first) && !others.some((o) => o.id !== company.id && tokens(o.name)[0] === first)) forms.push([first]);
  for (const [key, spellings] of Object.entries(SPELLINGS)) if (name.includes(key) || joined === key || (key.length >= 5 && joined.startsWith(key))) for (const s of spellings) forms.push(tokens(s));
  return forms.filter((f) => f.length > 0);
};
/** Where (word index, length) a form stands in the message's words; -1 when it does not. */
const findForm = (words: readonly string[], form: readonly string[]): number => {
  for (let i = 0; i + form.length <= words.length; i++) if (form.every((w, k) => sameWord(words[i + k]!, w))) return i;
  return -1;
};

export type NamedCompanies = { companies: CourierCompany[]; /** a negative word stands right before a name */ negated: boolean; /** the words of the message that are no part of a name */ rest: string[] };
/** The companies of the question a message names. */
export const namedCompanies = (text: string | undefined, companies: readonly CourierCompany[]): NamedCompanies => {
  const words = tokens(text ?? '');
  const used = new Array<boolean>(words.length).fill(false);
  const found: CourierCompany[] = [];
  let negated = false;
  for (const c of companies) {
    // the longest way of writing it that the message holds
    const hit = formsOf(c, companies)
      .sort((a, b) => b.length - a.length || b.join('').length - a.join('').length)
      .map((f) => ({ at: findForm(words, f), length: f.length }))
      .find((h) => h.at >= 0);
    if (!hit) continue;
    found.push(c);
    for (let k = hit.at; k < hit.at + hit.length; k++) used[k] = true;
    let before = hit.at - 1;
    while (before >= 0 && ARTICLES.has(words[before]!)) before--;
    if (before >= 0 && NEGATIVE.has(words[before]!)) negated = true;
  }
  return { companies: found, negated, rest: words.filter((_, k) => !used[k]) };
};

/**
 * The company the customer chose, from their messages written since the question (oldest first): the LAST message that names a
 * company decides — exactly one of them, with no negative word before it. Anything else ⇒ null (nothing is recorded).
 */
export const courierChoiceIn = (messages: readonly string[], companies: readonly CourierCompany[]): CourierCompany | null => {
  for (const text of [...messages].reverse()) {
    const named = namedCompanies(text, companies);
    if (!named.companies.length) continue;
    return named.companies.length === 1 && !named.negated ? named.companies[0]! : null;
  }
  return null;
};

/** Words that say nothing else next to a company name: « je préfère Yalidine svp », « nheb ZR », « مع ياليدين من فضلك ». */
const ANSWER_FILLERS = new Set(
  [
    'je', 'j', 'prefere', 'preferes', 'veux', 'voudrais', 'choisis', 'choisi', 'prends', 'prend', 'avec', 'par', 'chez', 'svp', 'stp', 'merci', 'plutot', 'ce', 'c', 'est', 'sera', 'le', 'la', 'l', 'el', 'al', 'les', 'de', 'du', 'd', 'pour', 'moi', 'livraison', 'societe', 'transporteur', 'il', 'vous', 'plait', 's', 'te', 'on', 'part', 'va', 'bien', 'mieux', 'bon', 'accord',
    'i', 'prefer', 'want', 'choose', 'pick', 'with', 'please', 'the', 'it', 'is', 'by', 'thanks', 'thank', 'you', 'company', 'delivery', 'go', 'for', 'me',
    'nheb', 'n7eb', 'bghit', 'habit', 'hab', 'nkheyer', 'nkhayer', 'nakhtar', 'khir', 'm3a', 'ma3a', 'b', 'f', 'ana', 'w', 'ou', 'wa', 'saha', 'khouya', 'khoya', 'khti', 'nfadel',
    'نحب', 'حاب', 'حابه', 'بغيت', 'نختار', 'نخير', 'نفضل', 'افضل', 'اختار', 'اريد', 'مع', 'عن', 'طريق', 'من', 'فضلك', 'شكرا', 'خير', 'انا', 'و', 'ب', 'في', 'خويا', 'اختي', 'شركه', 'التوصيل', 'توصيل',
  ].map((w) => foldText(w)),
);
const YES_WORD = (w: string) => confirmation(w) === 'yes';
const YES_EMOJI = /[\u{1F44D}\u{1F44C}\u{2705}\u{2714}]/u;

/**
 * The customer's answer to the question of the recap just shown: a message that only names one company (« Yalidine », « je préfère ZR
 * Express svp », « oui avec Yalidine », « ياليدين من فضلك ») — no question, no other request. `yes`: it also says yes to the order
 * (« oui Yalidine »). Null: the message says something else (the model answers; a name in it is still read when the order is placed).
 */
export const courierAnswer = (text: string | undefined, companies: readonly CourierCompany[]): { company: CourierCompany; yes: boolean } | null => {
  const t = (text ?? '').trim();
  if (!t || /[?؟]/u.test(t)) return null;
  const named = namedCompanies(t, companies);
  if (named.companies.length !== 1 || named.negated) return null;
  if (confirmation(t) === 'no') return null;
  if (named.rest.length > 8 || !named.rest.every((w) => ANSWER_FILLERS.has(w) || YES_WORD(w))) return null;
  // the yes is read in the words beside the name: a company called « Top Livraison » or « OK Express » is no yes by its name
  return { company: named.companies[0]!, yes: confirmation(named.rest.join(' ')) === 'yes' || YES_EMOJI.test(t) };
};

/**
 * « oui, je préfère Yalidine » to the recap the AI's last message showed, when that recap asked the question: a yes to exactly that
 * recap (its stored order — as `recapYesArgs` for a plain « oui »), with one company named and nothing else said. Null otherwise.
 */
export const courierYesArgs = (history: OrderCallHistory | undefined, customerText: string | undefined, recapShownLast: boolean, now = Date.now()): Record<string, unknown> | null => {
  if (!recapShownLast || !customerText?.trim()) return null;
  const latest = latestRecap(history, now);
  if (!latest?.order || !recapPending(history, now)) return null;
  const asked = courierQuestionAsked(history);
  if (!asked || !courierAnswer(customerText, asked.companies)?.yes) return null;
  if (orderedBefore(history, latest.draft, now, latest.core ?? undefined)) return null;
  return storedOrderArgs(latest.order, phoneCheckAsked(history, latest.order.clientPhone, now));
};

/**
 * The customer's message only names a company of the question, with no yes beside it: it answers the question, never the order — even
 * when the company's own name holds a word of a yes (« Top Livraison »). Read by the server turn and by `create_order`.
 */
export const courierNameOnly = (history: OrderCallHistory | undefined, customerText: string | undefined): boolean => {
  const asked = courierQuestionAsked(history);
  const answer = asked ? courierAnswer(customerText, asked.companies) : null;
  return !!answer && !answer.yes;
};
