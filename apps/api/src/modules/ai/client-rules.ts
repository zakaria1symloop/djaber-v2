// Client rows of 02/12 (Lella Seba) — the server's last word on the text of a reply that is no recap / confirmation. Pure.
//   45  the longer delay of a product sold beyond its stock was said five times: the recap and the confirmation say it, nothing else does
//   51  a service: never a word about delivery, an address or « not delivered »
//   R2  « dirli 6 » while the customer's own order holds every unit ⇒ « غير متوفر حاليًا » instead of the maximum of that order
//   D9  the raw courier code « zrexpress »
import { serverTextLanguage, type AiLanguage } from './language';
import { bareQuantity, quantitiesAsked } from './order-limit';
import { productNamedIn } from './product-named';
import { FIELD_QUESTIONS, foldGuard, SAFE_SENTENCES, splitSentences } from './reply-guard';
import { asksDelivery } from './tools/order-confirmation-text';

type Loc = 'fr' | 'ar' | 'arabizi' | 'en';
const locOf = (lang: AiLanguage | string | undefined): Loc => serverTextLanguage(lang);
const capital = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);
const CLAUSE_SEP = /(\s*[,،;؛]\s*(?:(?:mais|bessah|bssah|but|however|donc|so|et|w|and|بصح|لكن)\s+)?|\s+(?:mais|bessah|bssah|but|however|cependant|par\s+contre|بصح|لكن)\s+)/iu;
/** The last « et / w / and / و » of a clause whose right side says it (`bad`): the left side when it does not. */
const beforeConnector = (clause: string, bad: (s: string) => boolean): string => {
  const cuts = [...clause.matchAll(/\s+(?:(?:et|w|wa|and)\s+|و(?=\p{Script=Arabic}))/giu)];
  for (const m of cuts.reverse()) {
    const left = clause.slice(0, m.index);
    if (bad(clause.slice(m.index! + m[0].length)) && !bad(left) && (left.match(/[\p{L}\p{N}]+/gu) ?? []).length >= 2) return left;
  }
  return '';
};
/** The sentence without the clauses (and brackets) that say it; '' when nothing else is left. */
const withoutClauses = (sentence: string, bad: (s: string) => boolean): string => {
  const end = /([.!?؟…]*\s*)$/u.exec(sentence)?.[1] ?? '';
  const body = sentence.slice(0, sentence.length - end.length).replace(/\s*[(（][^)）]*[)）]/gu, (m) => (bad(m) ? '' : m));
  const parts = body.split(CLAUSE_SEP);
  let out = '';
  for (let k = 0; k < parts.length; k += 2) {
    const clause = parts[k]!;
    const kept = bad(clause) ? beforeConnector(clause, bad) : clause;
    if (!/[\p{L}\p{N}]/u.test(kept)) continue;
    out += out ? `${parts[k - 1] ?? ', '}${kept.trimStart()}` : kept;
  }
  if (!/[\p{L}\p{N}]/u.test(out)) return '';
  return `${/^\s*\p{Lu}/u.test(body) ? capital(out.trimStart()) : out}${end}`;
};
const joined = (parts: string[]) => parts.join('').replace(/[ \t]+\n/g, '\n').trim();

// --- row 45 ---------------------------------------------------------------------------------------------------------------------------
const LATER =
  /(?<![\p{L}])(?:(?:plus|davantage)\s+de\s+temps|plus\s+long(?:ue)?(?:temps)?|un\s+(?:petit\s+)?peu\s+(?:plus\s+(?:tard|de\s+delai)|de\s+retard)|retard\p{L}*|delai\s+(?:plus|un\s+peu|supplementaire)\p{L}*|longer|delayed|[yt]e?t?3at+[aei]?l\p{L}*|t3at+[aei]?l\p{L}*|[yt]tawel\p{L}*|[يت]?تعطل\p{L}*|[يت]طول(?:و|وا)?|وقت\s+(?:اكثر|اطول|زايد|اضافي)|(?:ال)?تاخير|[يت]تاخر\p{L}*)(?![\p{L}])/u;
const DELAY_TOPIC = /livr|delai|temps|expedi|arriv|recev|commande|order|deliver|ship|arrive|tawsil|t(?:w|ou)s[sae]|ywas|wsel|وصل|توصيل|طلبي|تجيك|وقت|3at/u;
/** The customer asks about the delay (or complains of one): the answer may say it. */
const DELAY_ASK = /(?<![\p{L}])(?:delais?|quand|combien\s+de\s+(?:temps|jours)|retard\p{L}*|longtemps|tard|wa9tach|w9tach|waqtach|wqtach|imta|emta|ch7al\s+(?:ta3\s+)?(?:nhar|yam|youm)|when|how\s+long|late|delay\p{L}*|وقتاش|وقتاه|متي|مده|المده|كم\s+يوم|شحال\s+من\s+(?:يوم|نهار)|تعطل\p{L}*|تتعطل|يتعطل|تاخر\p{L}*)(?![\p{L}])/u;
const saysLater = (s: string): boolean => {
  const f = foldGuard(s);
  return LATER.test(f) && DELAY_TOPIC.test(f);
};
/**
 * client row 45 (02/12): the delivery that may take longer (a product sold beyond its stock) is said by the server's recap and confirmation —
 * everywhere else it goes (first answer, quantity answer, field questions), unless the customer asks about the delay.
 */
export const withoutLaterTalk = (reply: string, customerText: string | undefined, lang: AiLanguage | string | undefined): string => {
  if (!saysLater(reply) || DELAY_ASK.test(foldGuard(customerText ?? '')) || asksDelivery(customerText ?? '')) return reply;
  // (the topic is read in the whole sentence: « …, ça prend un peu plus de temps »)
  const text = joined(splitSentences(reply).map((s) => (saysLater(s) ? withoutClauses(s, (c) => LATER.test(foldGuard(c))) : s)));
  return /[\p{L}\p{N}]/u.test(text) ? text : SAFE_SENTENCES.available[locOf(lang)];
};

// --- row 51 ---------------------------------------------------------------------------------------------------------------------------
const DELIVERY =
  /(?<![\p{L}])(?:livraisons?|livr(?:e|es|er|ee|ees|ez|ons|able|ables)|adresses?|address|wilaya|commune|baladiya|domicile|stop\s*-?\s*desk|deliver\p{L}*|shipping|shipped|tawsil|[tnyi]{1,2}was+[ae]?l\p{L}*|3onwan|3nwan|\p{L}{0,3}توصيل\p{L}*|[تنيا]{1,2}توصل\p{L}*|[تني]?وصل(?:و|ها|وها|هالك|وهالك|وك)|(?:ال)?عنوان\p{L}*|(?:ال|لل)?ولايه|ولايتك|(?:ال)?بلديه|للدار)(?![\p{L}])/u;
const PLACE_ITEM =
  /\s*(?:[,،]\s*(?:(?:et|w|and|ainsi\s+que)\s+|و(?=\p{L}))?|\s(?:et|w|wa|and|ou|wela|ainsi\s+que)\s+|\s+و\s*)(?:votre|ton|ta|la|your|the|l\s*['’]?|el|l)?\s*(?:adresse|address|wilaya|commune|baladiya|quartier|cit[ée]|(?:ال)?عنوان(?:ك)?|(?:ال)?ولاي[ةه]|(?:ال)?بلدي[ةه]|(?:ال)?حي)(?:\s+(?:de\s+livraison|compl[èe]te|exacte|ta3ek|ta3ak|تاعك|الكامل))*(?![\p{L}])/giu;
const saysDelivery = (s: string) => DELIVERY.test(foldGuard(s));
/**
 * client row 51 (02/12): a service is not delivered — no sentence about it says anything of a delivery, an address, a wilaya or « ولا يتم
 * توصيلها » / « ne nécessite aucune adresse de livraison ». Only the sentences about the service: the ones naming it, and (`current`: the
 * customer takes it) the ones naming no delivered product. Untouched when the customer's own message speaks of delivery. A field question
 * that held nothing but the place becomes the next missing field (`next`).
 */
export const withoutServiceDelivery = (
  reply: string,
  o: { customerText?: string; services: readonly { id: string; name: string }[]; delivered: readonly { id: string; name: string }[]; current: boolean; next: 'clientName' | 'clientPhone' | null },
  lang: AiLanguage | string | undefined,
): string => {
  if (!o.services.length || !saysDelivery(reply) || saysDelivery(o.customerText ?? '')) return reply;
  let changed = false;
  let asked = false;
  const parts = splitSentences(reply).map((s) => {
    const names = productNamedIn(s, o.services);
    if (!saysDelivery(s) || productNamedIn(s, o.delivered) || (!names && !o.current)) return s;
    changed = true;
    // « envoyez-moi votre nom, votre numéro et votre adresse (wilaya, commune, cité) » keeps the name and the phone
    const list = s.replace(/\s*[(（][^)）]*[)）]/gu, (m) => (/wilaya|commune|cit[ée]|quartier|ولاي|بلدي|الحي/iu.test(m) ? '' : m)).replace(PLACE_ITEM, '');
    const out = saysDelivery(list) ? withoutClauses(list, saysDelivery) : list;
    if (!/[\p{L}\p{N}]/u.test(out)) {
      asked ||= /[?؟]/u.test(s);
      return '';
    }
    return out;
  });
  if (!changed) return reply;
  let text = joined(parts);
  const loc = locOf(lang);
  if (o.next && ((asked && !/[?؟]/u.test(text)) || !/[\p{L}\p{N}]/u.test(text))) text = `${text} ${FIELD_QUESTIONS[o.next]![loc]}`.trim();
  return /[\p{L}\p{N}]/u.test(text) ? text : SAFE_SENTENCES.available[loc];
};

// --- remark D9 ------------------------------------------------------------------------------------------------------------------------
const COURIER_CODES: [RegExp, string][] = [
  [/zr[_-]?express/giu, 'ZR Express'],
  [/ecotrack/giu, 'EcoTrack'],
  [/yalidine/giu, 'Yalidine'],
];
/** Remark D9 (02/12): the courier's name as people know it (« ZR Express »), never its code — links are left as they are. */
export const withCourierNames = (reply: string): string =>
  reply
    .split(/(https?:\/\/\S+|www\.\S+)/u)
    .map((part, k) => (k % 2 ? part : COURIER_CODES.reduce((t, [re, name]) => t.replace(new RegExp(`(?<![\\p{L}\\p{N}@._/-])${re.source}(?![\\p{L}\\p{N}@_/-]|\\.\\p{L})`, 'giu'), name), part)))
    .join('');

// --- remark R2 ------------------------------------------------------------------------------------------------------------------------
/** A product (variant) the customer's own changeable order holds: for a change of that order they can have `max` of it. */
export type OwnOrderLimit = { number: string; productId: string; name: string; held: number; max: number };
/** Remark R2 (02/12): told to the model — the units its CATALOGUE counts as taken are the customer's own. */
export const ownOrderNote = (limits: readonly OwnOrderLimit[]): string =>
  limits.length
    ? `OWN OPEN ORDER: ${limits.map((l) => `order ${l.number} of this customer (still changeable) holds ${l.held} × ${l.name} — for a change of THAT order they can have at most ${l.max} (those ${l.held} included)`).join('; ')}. Another quantity of it asked (« dirli 6 », « خليها 8 ») is a change of that order: never say it is out of stock; up to that maximum ⇒ create_order with replacesOrder and the new quantity; above it ⇒ say that maximum and offer it.`
    : '';
const MAX_TEXT: Record<Loc, (l: OwnOrderLimit) => string> = {
  fr: (l) => `Pour votre commande ${l.number}, le maximum est ${l.max} × ${l.name} (${l.held} déjà dans votre commande).`,
  ar: (l) => `بالنسبة لطلبيتك ${l.number}، الماكسيموم هو ${l.max} × ${l.name} (${l.held} راهم في طلبيتك).`,
  arabizi: (l) => `Fel commande ta3ek ${l.number}, l maximum howa ${l.max} × ${l.name} (${l.held} rahom fel commande ta3ek).`,
  en: (l) => `For your order ${l.number}, the maximum is ${l.max} × ${l.name} (${l.held} already in your order).`,
};
const MAX_ASK: Record<Loc, (l: OwnOrderLimit) => string> = {
  fr: (l) => `Voulez-vous passer à ${l.max} ?`,
  ar: (l) => `تحب نخليها ${l.max} ؟`,
  arabizi: (l) => `T7ebb nkhalliha ${l.max} ?`,
  en: (l) => `Would you like ${l.max}?`,
};
/** The reply says a product is not there (folded). */
const NOT_THERE = /(?<![\p{L}])(?:rupture|indisponible|epuise\p{L}*|(?:pas|plus)\s+(?:disponible|dispo|en\s+stock)|stock\s+insuffisant|out\s+of\s+stock|not\s+(?:available|in\s+stock)|unavailable|makach|makanch|ma\s*kaynch|mahouch|ma\s*rahouch|kmel|غير\s+متوفر\p{L}*|ماهوش\s+متوفر|ماهيش\s+متوفره|ما\s*كانش|ماكاش|مكاش|نفذ\p{L}*|نفد\p{L}*|خلاص|كمل)(?![\p{L}])/u;
/** Remark R2 (02/12): the quantity the customer's message asks for (« dirli 6 », « نحب 6 », « je veux 6 t-shirts »); null when none. */
export const quantitySaid = (text: string | undefined, names: readonly string[]): number | null => {
  // « mettez-en 6 »
  const t = (text ?? '').replace(/(?<=\p{L})[-‐‑](?=\p{L})/gu, ' ');
  const words = names.flatMap((n) => foldGuard(n).split(/[^\p{L}\p{N}]+/u)).filter((w) => w.length >= 4);
  return bareQuantity(t, words) ?? quantitiesAsked(t).find((q) => q.quantity <= 999)?.quantity ?? null;
};
/**
 * Remark R2 (02/12): « dirli 6 » when the customer's own order holds every unit left ⇒ « غير متوفر حاليًا ». The sentence that says it is not
 * available becomes the maximum of that order (and the offer of it, when it is more than the order already holds).
 */
export const withOwnOrderMax = (reply: string, customerText: string | undefined, limits: readonly OwnOrderLimit[], lang: AiLanguage | string | undefined): string => {
  if (!limits.length || !NOT_THERE.test(foldGuard(reply))) return reply;
  const products = limits.map((l) => ({ id: l.productId, name: l.name, l }));
  const named = productNamedIn(customerText ?? '', products);
  const l = (named ?? (products.length === 1 ? products[0]! : null))?.l;
  if (!l || quantitySaid(customerText, [l.name]) === null) return reply;
  const loc = locOf(lang);
  const parts = splitSentences(reply);
  const bad = parts.map((s) => NOT_THERE.test(foldGuard(s)));
  const at = bad.indexOf(true);
  // (an alternative offered because it was « out of stock », and its question, go too)
  const rest = parts.filter((s, i) => !bad[i] && i < at);
  return joined([...rest, `${MAX_TEXT[loc](l)}${l.max > l.held ? ` ${MAX_ASK[loc](l)}` : ''}`]);
};
