// Full-test 15/11 AI-CHAT-01 / -03 (Blocker): the order confirmation is a server fact, not a model flag.
//   1. `create_order` with a valid cart that this conversation never saw as a recap ⇒ CONFIRMATION_REQUIRED with the
//      server's recap and a `draft` key (sha256 of the order's content): the AI shows it and waits.
//   2. A later turn (another customer message) calls `create_order` with the same content ⇒ the order is created only when
//      the customer's message of that turn confirms (« oui », « wah », « نعم », « ok »…); « non » / a change ⇒ refused.
//   The same turn can never prepare and confirm (the draft must come from an EARLIER run), a draft is valid 2 hours,
//   `phoneConfirmed` counts only after the tool asked for it, and the phone must be one the customer typed or is known.
//   journey 16/11 J03-10: « the same content » is the same CORE as the latest recap (phone, wilaya, stop-desk, items with
//   variants and quantities, replaced order) — the name / commune / address may be worded otherwise (the order then keeps
//   the recap's wording, what the customer read); a new word of the customer's own message is a change ⇒ a new recap.
import { createHash } from 'node:crypto';
import { normalizePhoneDz } from '@djaber/shared';
import { prisma, type Prisma } from '@djaber/db';
import type { CourierCompany } from '../../delivery/courier-choice';
import { fold, foldText } from './wilaya-aliases';

export const DRAFT_TTL_MS = 2 * 3_600_000;
/** `create_order` / `cancel_order` results of the earlier runs (`name` absent on old rows: create_order). */
export type OrderCallHistory = { result: unknown; at: Date; name?: string }[];
type DraftContent = { clientName: string; clientPhone: string; secondPhone: string | null; wilayaId: number; communeName: string | null; address: string | null; isStopdesk: boolean; stopdeskId: string | null; items: { productId: string; variantId: string | null; quantity: number }[]; replaces?: { number: string } | null };

const norm = (s: string | null | undefined) => fold(s ?? '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** The key of an order's content: what the customer confirms (never the notes, the flags or the prices the server computes). */
export const draftKey = (r: DraftContent): string =>
  createHash('sha256')
    .update(
      JSON.stringify([
        norm(r.clientName), r.clientPhone, r.secondPhone ?? '', r.wilayaId, norm(r.communeName), norm(r.address), r.isStopdesk, r.stopdeskId ?? '',
        [...r.items].map((i) => `${i.productId}:${i.variantId ?? ''}:${i.quantity}`).sort(), r.replaces?.number.toLowerCase() ?? '',
      ]),
    )
    .digest('hex')
    .slice(0, 24);

/**
 * journey 16/11 J03-10 (Blocker): the key of an order's CORE — what makes it another order: phone, wilaya, stop-desk, items
 * (variants, quantities) and the replaced order. The name, the second phone, the commune and the address are left out: the
 * model rewrites them between the recap and the confirming call (« Cité 500 logements bloc 12 » → « Cité 500 logements bloc
 * 12, El Eulma, Sétif ») and the customer's « oui » was answered with the same recap again, in a loop.
 */
export const coreKey = (r: Pick<DraftContent, 'clientPhone' | 'wilayaId' | 'isStopdesk' | 'stopdeskId' | 'items' | 'replaces'>): string =>
  createHash('sha256')
    .update(JSON.stringify(['core', r.clientPhone, r.wilayaId, r.isStopdesk, r.isStopdesk ? (r.stopdeskId ?? '') : '', [...r.items].map((i) => `${i.productId}:${i.variantId ?? ''}:${i.quantity}`).sort(), r.replaces?.number.toLowerCase() ?? '']))
    .digest('hex')
    .slice(0, 24);

const codeOf = (r: unknown) => (r as { error?: { code?: unknown } } | null)?.error?.code;
const isCreate = (h: OrderCallHistory[number]) => (h.name ?? 'create_order') === 'create_order';
/** The wording of an order the customer reads in the recap (not part of its core). */
export type RecapWording = { clientName: string; secondPhone: string | null; communeName: string | null; address: string | null };
/**
 * journey retest R8-1 (17/11): the order a server recap stands for, as the server built it (`create_order` arguments): kept in
 * the `CONFIRMATION_REQUIRED` result so that a « oui » to that recap places exactly it, whatever the model's confirming call
 * left out (N5 T3: no commune, no address, `customerConfirmed false` ⇒ « not given yet » and no order).
 */
export type DraftOrder = { clientName: string; clientPhone: string; secondPhone: string | null; wilayaId: number; communeName: string | null; address: string | null; isStopdesk: boolean; stopdeskId: string | null; notes: string | null; items: { productId: string; variantId: string | null; quantity: number }[]; replacesOrder: string | null };
/** client row 89: this answer says the customer refused the pending recap (the server's `cancel_order` of that turn). */
export const recapDroppedBy = (result: unknown): boolean => {
  const r = result as { ok?: unknown; recapDropped?: unknown } | null;
  return r?.ok === true && r.recapDropped === true;
};
/** client row 89: when the customer last refused a recap (0: never) — every recap shown up to then is closed. */
const lastDrop = (history: OrderCallHistory | undefined): number => Math.max(0, ...(history ?? []).filter((h) => recapDroppedBy(h.result)).map((h) => h.at.getTime()));
/** The latest recap an earlier turn of this conversation / session showed (fresh), with its core and its wording. */
export type LatestRecap = { draft: string; core: string | null; wording: (RecapWording & { wilaya: string | null }) | null; at: Date; /** journey retest R8-1 */ order: DraftOrder | null; /** journey retest R8-1: every word the recap showed (names, items, place) */ shown: string; /** R8: the pack this recap offered */ packOffer: PackOffer | null; /** PV-03 D6: the delivery companies this recap asked the customer to choose from */ courierChoice: CourierCompany[] | null };
/** R8 (PV-DJABER-02, CDC §6.6.1 « pack au récapitulatif »): the product offered with a recap — its price with the pack, and alone. */
export type PackOffer = { id: string; sourceId: string; name: string; price: number; was: number; discount: number; /** Houssem 31/12: the pack named by its two products (« Robe + Ceinture ») */ pack?: string };
export const packOfferOf = (result: unknown): PackOffer | null => {
  const o = (result as { recap?: { packOffer?: Partial<PackOffer> } } | null)?.recap?.packOffer;
  return o && typeof o.id === 'string' && typeof o.name === 'string' && typeof o.price === 'number' && typeof o.was === 'number' ? (o as PackOffer) : null;
};
/**
 * PV-DJABER-03 D6 / D9: the delivery companies a recap asked the customer to choose from (`recap.courierChoice` of a
 * `CONFIRMATION_REQUIRED` result: the courier account and the name the customer knows), null when it asked nothing.
 */
export const courierQuestionOf = (result: unknown): CourierCompany[] | null => {
  const r = result as { error?: { code?: unknown }; recap?: { courierChoice?: unknown } } | null;
  if (r?.error?.code !== 'CONFIRMATION_REQUIRED' || !Array.isArray(r.recap?.courierChoice)) return null;
  const list = (r.recap.courierChoice as unknown[]).filter((c): c is CourierCompany => !!c && typeof (c as CourierCompany).id === 'string' && typeof (c as CourierCompany).name === 'string' && !!(c as CourierCompany).name.trim());
  return list.length >= 2 ? list : null;
};
const draftOrderOf = (v: unknown): DraftOrder | null => {
  const o = v as Partial<DraftOrder> | null | undefined;
  if (!o || typeof o.clientName !== 'string' || typeof o.clientPhone !== 'string' || typeof o.wilayaId !== 'number' || !Array.isArray(o.items) || !o.items.length) return null;
  if (!o.items.every((i) => i && typeof i.productId === 'string' && typeof i.quantity === 'number')) return null;
  return o as DraftOrder;
};
export const latestRecap = (history: OrderCallHistory | undefined, now = Date.now()): LatestRecap | null => {
  let best: LatestRecap | null = null;
  // client row 89 (02/12): a recap the customer refused (« لا لا نلغي الطلبية ديالي ») is gone — never confirmed by a later « oui »
  const dropped = lastDrop(history);
  for (const h of history ?? []) {
    if (!isCreate(h) || now - h.at.getTime() > DRAFT_TTL_MS || codeOf(h.result) !== 'CONFIRMATION_REQUIRED') continue;
    if (h.at.getTime() <= dropped) continue;
    if (best && best.at.getTime() >= h.at.getTime()) continue;
    const r = h.result as { error: { draft?: unknown; core?: unknown }; recap?: Record<string, unknown>; draftOrder?: unknown };
    if (typeof r.error.draft !== 'string') continue;
    const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
    const rc = r.recap;
    const items = Array.isArray(rc?.items) ? (rc.items as { name?: unknown; variant?: unknown }[]).flatMap((i) => [i?.name, i?.variant]) : [];
    // PV-03 D6: the companies the recap named are words it showed — « oui, Yalidine » is a yes to it (the name is read when the order is placed)
    const courierChoice = courierQuestionOf(h.result);
    const shown = rc ? [rc.clientName, rc.clientPhone, rc.secondPhone, rc.wilaya, rc.wilayaAr, rc.communeName, rc.communeAr, rc.address, ...items, ...(courierChoice ?? []).map((c) => c.name)].filter((x): x is string => typeof x === 'string').join(' ') : '';
    best = { draft: r.error.draft, core: typeof r.error.core === 'string' ? r.error.core : null, wording: rc && typeof rc.clientName === 'string' ? { clientName: rc.clientName, secondPhone: s(rc.secondPhone), communeName: s(rc.communeName), address: s(rc.address), wilaya: s(rc.wilaya) } : null, at: h.at, order: draftOrderOf(r.draftOrder), shown, packOffer: packOfferOf(h.result), courierChoice };
  }
  return best;
};
/**
 * journey retest R10-2 (17/11): a server recap of an earlier turn is still waiting for the customer's « oui » — the latest fresh
 * recap, with no order placed since. Then a request to confirm points at that recap (N19 T5, N20 T4); without one it confirms nothing.
 */
export const recapPending = (history: OrderCallHistory | undefined, now = Date.now()): boolean => {
  const recap = latestRecap(history, now);
  return !!recap && !(history ?? []).some((h) => isCreate(h) && h.at.getTime() >= recap.at.getTime() && (h.result as { ok?: unknown } | null)?.ok === true);
};
/** Words of a bare confirmation (folded): a « oui » with them adds nothing to the recap. */
const CONFIRM_FILLERS = new Set(
  [
    'est', 'cest', 'bien', 'tout', 'bon', 'bonne', 'tres', 'merci', 'beaucoup', 'svp', 'stp', 'please', 'thanks', 'thank', 'you', 'all', 'good', 'fine', 'right', 'correct', 'exact', 'exactement', 'parfait', 'nickel', 'super', 'allez', 'vas', 'vasy', 'go', 'ahead', 'sur', 'surement', 'evidemment',
    'commande', 'order', 'recap', 'confirme', 'confirmer', 'confirm', 'confirmed', 'valide', 'valider', 'accord', 'daccord', 'the', 'and', 'that', 'this', 'its', 'moi', 'pour', 'vous', 'les', 'des', 'une', 'cela', 'ca', 'comme', 'ainsi', 'oui', 'ouii', 'ouiii', 'ouais', 'yes', 'yeah', 'yep', 'okay', 'oki', 'okey',
    'saha', 'sahit', 'sahitek', 'yaatik', 'ya3tik', 'saha', 'khouya', 'khoya', 'khti', 'sahbi', 'inchallah', 'nchallah', 'allah', 'barak', 'baraka', 'fik', 'mlih', 'mli7', 'wah', 'iyeh', 'ayeh', 'safi', 'hakda', 'haka', 'kima', 'kifkif', 'nconfirmi', 'confirmi', 'tamam', 'ok',
    'نعم', 'ايه', 'واه', 'صحيت', 'صحيتو', 'شكرا', 'بارك', 'الله', 'فيك', 'تمام', 'مليح', 'صافي', 'خويا', 'اختي', 'هكا', 'هكذا', 'كيما', 'موافق', 'اكد', 'ناكد', 'الطلبيه', 'الطلبية', 'الكوموند',
    // journey retest R22-2 (18/11): the MSA yes « نعم، أؤكد الطلب » / « نعم، أوافق على الطلب » / « حسناً، أكّد طلبي »
    'أؤكد', 'نؤكد', 'تأكيد', 'أوافق', 'نوافق', 'على', 'حسنا', 'حسناً', 'بالتأكيد', 'طبعا', 'طبعاً', 'أكيد', 'الطلب', 'طلبي', 'فضلك',
  ].map((w) => norm(w)),
);
/** « pack », « el pack », « الباك »… as `norm` writes them. */
const PACK_WORDS = new Set(['pack', 'packs', 'pak', 'paks', 'lpack', 'elpack', 'الباك', 'باك', 'بالباك', 'الباكات', 'باقه', 'الباقه', 'بالباقه', 'باقة', 'الباقة'].flatMap((w) => [norm(w), foldText(w)]));
const PACK_WITHOUT = new Set(['sans', 'pas', 'non', 'nn', 'no', 'not', 'without', 'bla', 'blach', 'machi', 'mach', 'lala', 'juste', 'seulement', 'only', 'just', 'بلا', 'بدون', 'ماشي', 'لا', 'لالا', 'غير', 'برك'].flatMap((w) => [norm(w), foldText(w)]));
/** Words that say nothing else next to « pack »: « avec le pack svp », « zidli el pack », « زيدلي الباك ». */
const PACK_FILLERS = new Set(
  [
    'le', 'la', 'l', 'el', 'al', 'les', 'un', 'de', 'du', 'd', 'avec', 'je', 'j', 'on', 'prends', 'prend', 'prendre', 'prenons', 'veux', 'veut', 'voudrais', 'ajoute', 'ajoutez', 'ajouter', 'rajoute', 'rajoutez', 'mets', 'mettez', 'moi', 'nous', 'en', 'et', 'aussi', 'plait', 'vous', 'il', 's', 'te',
    'the', 'add', 'with', 'i', 'want', 'take', 'a', 'it', 'and', 'my', 'order', 'commande',
    'zid', 'zidli', 'zidlii', 'zidouli', 'zidou', 'nzid', 'nheb', 'n7eb', 'bghit', 'habit', 'hab', 'nakhod', 'nkhod', 'ndir', 'ndirou', 'dir', 'dirli', 'm3a', 'ma3a', 'f', 'b', 'ana', 'wa', 'w', 'ou',
    'زيد', 'زيدلي', 'زيدولي', 'زيدو', 'نزيد', 'نحب', 'حاب', 'حابه', 'بغيت', 'ناخذ', 'ناخد', 'نديه', 'ندي', 'نديرو', 'ديرلي', 'حط', 'حطلي', 'مع', 'و', 'اضف', 'اضيفو', 'اريد', 'من', 'فضلك', 'انا', 'الطلبيه', 'الطلب',
  ].flatMap((w) => [norm(w), foldText(w)]),
);
/**
 * R8: the customer's answer to the pack a recap offered (« écrivez « pack » pour l'ajouter »). `take`: « pack », « oui avec le pack », « زيدلي
 * الباك ». `leave`: « sans le pack », or a bare « non » right after that recap — the question above it asks for the order, so nothing is
 * dropped: the same recap comes back without the pack. `leave_yes`: « oui, sans le pack ». Null: the message says something else.
 */
export const packAnswer = (text: string | undefined): 'take' | 'leave' | 'leave_yes' | null => {
  const t = (text ?? '').trim();
  if (!t || /[?؟]/u.test(t)) return null;
  const all = norm(t).split(' ').filter(Boolean);
  if (!all.some((w) => PACK_WORDS.has(w))) return all.some((w) => BARE_NO.has(foldText(w))) && all.every((w) => BARE_NO.has(foldText(w)) || NO_FILLERS.has(foldText(w))) ? 'leave' : null;
  const without = all.some((w) => PACK_WITHOUT.has(w));
  const rest = all.filter((w) => !PACK_WORDS.has(w) && !PACK_FILLERS.has(w) && !PACK_WITHOUT.has(w));
  const yes = all.some((w) => YES.includes(w) && !PACK_WITHOUT.has(w)) || EMOJI_YES.test(t);
  if (!rest.every((w) => YES.includes(w) || CONFIRM_FILLERS.has(w) || NO_FILLERS.has(foldText(w)) || TAKE_VERBS.has(w))) return null;
  if (!without) return 'take';
  return yes && !all.some((w) => w !== 'la' && BARE_NO.has(foldText(w))) ? 'leave_yes' : 'leave';
};
/**
 * journey retest R8-1: the customer's message only confirms — a yes word, and no word the recap did not show besides the words
 * of a confirmation (« oui », « oui c'est bon », « ih saha », « oui, c'est bien la cité 500 logements bloc 12 à El Eulma, Sétif »).
 * « oui mais livrez à la villa 4 » brings « mais », « livrez », « villa », « 4 »: not a bare yes.
 */
export const bareYes = (text: string, shown: string): boolean => {
  if (confirmation(text) !== 'yes') return false;
  const recap = tokensOf(shown);
  const tokens = [...tokensOf(text)];
  // journey retest R20-1: a « I take it » verb with a number names a quantity (« oui je prends 2 »): a change, not a bare yes
  if (tokens.some((w) => TAKE_VERBS.has(w)) && /\d/u.test(text)) return false;
  // (journey retest R22-2: a filler with the Arabic article — `norm` drops it at the start of a text only: « … أؤكد الطلب » keeps « الطلب »)
  return tokens.every((w) => recap.has(w) || CONFIRM_FILLERS.has(w) || CONFIRM_FILLERS.has(w.replace(/^ال(?=\S{2})/u, '')) || TAKE_VERBS.has(w) || YES.includes(w));
};
/**
 * journey retest R20-1 (18/11): « I take it » with a yes — F3 T5 « ih ndirha » (« yes, I'll take it ») to the recap shown went to the model (1 call,
 * 2.8 s) while the 20 other yes forms of the round were placed by the server: « ih / wah / ok ndirha », « ايه نديرها », « oui je prends (le / la) »,
 * « yes I take it » (folded; words of 1–2 letters are not read).
 */
const TAKE_VERBS = new Set(
  ['ndirha', 'ndiroha', 'ndirouha', 'ndirhoum', 'ndiha', 'nddiha', 'naddiha', 'nakhodha', 'nakhdha', 'nakhedha', 'nechriha', 'nchriha', 'nchrih', 'nadiha', 'نديرها', 'نديروها', 'نديها', 'ناديها', 'ناخذها', 'ناخدها', 'نشريها', 'نشريه', 'prends', 'prend', 'prenons', 'take', 'takes', 'ill'].map((w) => norm(w)),
);

const tokensOf = (...texts: (string | null | undefined)[]) => new Set(texts.flatMap((t) => norm(t).split(' ')).filter((w) => w.length >= 3 || /\d/.test(w)));
/** journey retest R8-1 / R17-2: the `create_order` arguments of the order a server recap stands for (its stored `draftOrder`). */
export const storedOrderArgs = (o: DraftOrder, phoneConfirmed = false): Record<string, unknown> => ({
  clientName: o.clientName,
  clientPhone: o.clientPhone,
  ...(o.secondPhone ? { secondPhone: o.secondPhone } : {}),
  wilayaId: o.wilayaId,
  ...(o.communeName ? { communeName: o.communeName } : {}),
  ...(o.address ? { address: o.address } : {}),
  isStopdesk: o.isStopdesk,
  ...(o.stopdeskId ? { stopdeskId: o.stopdeskId } : {}),
  ...(o.notes ? { notes: o.notes } : {}),
  items: o.items.map((i) => ({ productId: i.productId, ...(i.variantId ? { variantId: i.variantId } : {}), quantity: i.quantity })),
  ...(o.replacesOrder ? { replacesOrder: o.replacesOrder } : {}),
  customerConfirmed: true,
  ...(phoneConfirmed ? { phoneConfirmed: true } : {}),
});
/**
 * journey retest R17-2 (18/11, Major): the customer's message is a plain yes (« oui », « ih », « ايه », « yes », « 👍 », no change, no
 * question) to the server recap that waits — the latest fresh recap of an earlier turn, with its stored order, no order placed since —
 * and the AI's last message was that recap (`recapShownLast`: its request to answer yes). Returns the `create_order` arguments of exactly
 * that recap's order (the server places it, whatever the model does on that turn: N5 T3 « oui » to the substitute's recap got a new
 * confirm question and no order); null otherwise.
 */
export const recapYesArgs = (history: OrderCallHistory | undefined, customerText: string | undefined, recapShownLast: boolean, now = Date.now()): Record<string, unknown> | null => {
  if (!recapShownLast || !customerText?.trim() || /[?؟]/u.test(customerText)) return null;
  const latest = latestRecap(history, now);
  if (!latest?.order || !recapPending(history, now) || !bareYes(customerText, latest.shown)) return null;
  if (orderedBefore(history, latest.draft, now, latest.core ?? undefined)) return null;
  return storedOrderArgs(latest.order, phoneCheckAsked(history, latest.order.clientPhone, now));
};
/**
 * journey 16/11 J03-10: the confirming call words the name / commune / address differently from the recap. It is a real
 * change (⇒ a new recap) only when the new words are the customer's own words of THIS message (« oui, mais livrez à la villa
 * 4 »); words taken from the recap itself, the wilaya or earlier messages (« …, El Eulma, Sétif ») are the same order.
 */
export const wordingChangedNow = (recap: RecapWording & { wilaya?: string | null }, call: RecapWording, customerText: string | null | undefined): boolean => {
  const shown = tokensOf(recap.clientName, recap.secondPhone, recap.communeName, recap.address, recap.wilaya);
  const said = tokensOf(customerText);
  return [...tokensOf(call.clientName, call.secondPhone, call.communeName, call.address)].some((w) => !shown.has(w) && said.has(w));
};

/** An earlier turn of this conversation showed this recap (and it is still fresh). */
/**
 * A server recap of an earlier turn for exactly this order content, still to be confirmed. PV-DJABER-01 R8 retest (29/11 16:23, QA Test 2):
 * a recap already used by an order (CMD-1036) was matched again ⇒ « oui commande jdida » placed CMD-1037 with no new recap — a recap
 * followed by an order placed from the same draft no longer counts: the customer gets a fresh recap.
 */
export const hasDraft = (history: OrderCallHistory | undefined, key: string, now = Date.now()): boolean => {
  const dropped = lastDrop(history);
  const recaps = (history ?? []).filter((h) => h.at.getTime() > dropped && now - h.at.getTime() <= DRAFT_TTL_MS && codeOf(h.result) === 'CONFIRMATION_REQUIRED' && (h.result as { error: { draft?: unknown } }).error.draft === key);
  if (!recaps.length) return false;
  const last = Math.max(...recaps.map((h) => h.at.getTime()));
  const usedAfter = (history ?? []).some((h) => h.at.getTime() >= last && (h.result as { ok?: unknown; draft?: unknown } | null)?.ok === true && (h.result as { draft?: unknown }).draft === key);
  return !usedAfter;
};
/** An earlier turn asked the customer to re-confirm this phone (04 §21 « faux numéro »). */
export const phoneCheckAsked = (history: OrderCallHistory | undefined, phone: string, now = Date.now()): boolean =>
  !!history?.some((h) => now - h.at.getTime() <= DRAFT_TTL_MS && codeOf(h.result) === 'PHONE_CONFIRMATION_REQUIRED' && (h.result as { error: { phone?: unknown } }).error.phone === phone);

const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
const latinDigits = (s: string) => s.replace(ARABIC_DIGITS, (d) => String((d.charCodeAt(0) - (d >= '۰' ? 0x06f0 : 0x0660)) % 10));
const PHONE_WHOLE = /^(?:\+213|00213|0)?[5-7]\d{8}$/;
/**
 * The Algerian phone numbers written in a text (spaces, dots, dashes, +213 and Arabic digits allowed).
 * journey re-run J04r-1 (18/11, Blocker): a number is made of WHOLE digit groups of one line — the customer's messages are joined with
 * line breaks, and every whitespace between two digits used to be dropped: « 0698765⏎0698765432 » (a wrong number, then the right one in the
 * next message) read as « 0698765069 », so the right number was never « known » and every create_order was refused. Groups are separated
 * by one or two spaces / dots / dashes / slashes on the same line; a group is never cut (« 06612345678 », 11 digits, holds no phone).
 */
export const phonesIn = (text: string): Set<string> => {
  const out = new Set<string>();
  for (const run of latinDigits(text).matchAll(/\+?\d+(?:[ \t\u00a0\u202f.\-/]{1,2}\d+)*/g)) {
    const groups = run[0].split(/[ \t\u00a0\u202f.\-/]+/).filter(Boolean);
    for (let i = 0; i < groups.length; i++) {
      let joined = '';
      for (let j = i; j < groups.length; j++) {
        joined += groups[j];
        if (joined.replace(/^\+/, '').length > 14) break;
        if (PHONE_WHOLE.test(joined)) {
          out.add(normalizePhoneDz(joined));
          i = j;
          break;
        }
      }
    }
  }
  return out;
};
/** A message line giving one more number (« et aussi 0770… », « deuxième numéro ») — its phone is a second phone, not a correction. */
const ANOTHER_PHONE = /(?<![\p{L}])(?:aussi|autre|deuxieme|2eme|second|seconde|egalement|also|another|other|kamen|kaman|zada|zadan|زاده|زادة|كمان|ثاني|الثاني|اخر|آخر|و?رقم\s+ثاني)(?![\p{L}])/u;
/**
 * UX-137 (06/12): a message that looks for an order (« je cherche ma commande, numero 0554… », « وين راهي الطلبية تاعي … », « wach sra f
 * la commande … ») — its number is the phone the order was placed with (the customer's or someone else's), not the phone of a new order.
 */
const LOOK_WORDS = /(?<![\p{L}])(?:cherch\p{L}*|recherch\p{L}*|suivi|suivre|track\p{L}*|where|status|statut|etat|ou est|ou en est|w[ae]?ch sra|win rah?i|fin rah?i|وين|فين|واش صرا|راهي|نحوس|نقلب|حال[ةه]|تتبع)(?![\p{L}])/u;
const ORDER_WORDS = /(?<![\p{L}])(?:commandes?|cmd|colis|orders?|parcels?|komand|كوموند|الكوموند|(?:ال)?طلبي[ةه]|(?:ال)?طلب|طلبيتي|كولي)(?![\p{L}])/u;
export const looksForOrder = (line: string): boolean => {
  const t = norm(line);
  return LOOK_WORDS.test(t) && ORDER_WORDS.test(t);
};
/** UX-137: the phones the customer typed only in messages looking for an order (never in another message). */
export const lookupOnlyPhones = (history: string): Set<string> => {
  const looked = new Set<string>();
  const other = new Set<string>();
  for (const line of history.split(/\n+/)) for (const ph of phonesIn(line)) (looksForOrder(line) ? looked : other).add(ph);
  return new Set([...looked].filter((ph) => !other.has(ph)));
};
/**
 * journey re-run J04r-1 (18/11): the phone of the customer's latest message giving exactly one valid number (« 0698765 » then
 * « 0698765432 » ⇒ 0698765432), unless that message adds a second number — the last valid phone the customer gave wins. Null when none.
 */
export const latestPhone = (history: string): string | null => {
  const lines = history.split(/\n+/);
  for (let k = lines.length - 1; k >= 0; k--) {
    const phones = [...phonesIn(lines[k]!)];
    // UX-137: the number of a message looking for an order is not the customer's new phone
    if (!phones.length || looksForOrder(lines[k]!)) continue;
    if (phones.length !== 1 || ANOTHER_PHONE.test(norm(lines[k]!))) return null;
    return phones[0]!;
  }
  return null;
};

/** Values a model writes when it has no name: never a customer's name. */
// journey retest R3-3 (17/11): also with a channel or a number after it (« Client Messenger », « Customer 1 », « زبون فيسبوك »)
// and the platform's own labels (« Utilisateur Messenger », « Facebook User »)
export const PLACEHOLDER_NAME =
  /^(?:(?:client|cliente|customer|test|zboun|zbouna|inconnu|unknown|anonyme|n ?a|x+|nom|name|الزبون|زبون|عميل|العميل)(?: (?:messenger|facebook|fb|instagram|insta|ig|whatsapp|test|inconnu|unknown|anonyme|ai|ia|\d+|ماسنجر|فيسبوك|انستغرام))*|(?:utilisateur|user) (?:messenger|facebook|instagram)|(?:messenger|facebook|instagram) (?:user|utilisateur))$/;
export const isPlaceholderName = (name: string) => PLACEHOLDER_NAME.test(norm(name));

const YES = [
  'oui', 'ouii', 'ouiii', 'ouai', 'ouais', 'wi', 'ok', 'okay', 'oki', 'okey', 'dac', 'daccord', 'd accord', 'confirme', 'confirmer', 'je confirme', 'confirm', 'confirmed', 'valide', 'valider', 'c bon', 'c est bon', 'cbon', 'parfait', 'pas de souci', 'pas de probleme',
  'yes', 'yep', 'yeah', 'yup', 'sure', 'go', 'wah', 'wa', 'waah', 'ih', 'iyeh', 'iyah', 'eyh', 'ey', 'ayeh', 'aywa', 'safi', 'mrigl', 'mriguel', 'mlih', 's7i7', 'sa7', '9bel', 'nconfirmi', 'confirmi', 'n3am', 'na3am', 'tamam', 'bien', 'tres bien', 'nickel', 'top', 'exact', 'exactement', 'c ca', 'c est ca', 'voila',
  'نعم', 'ايه', 'اي', 'واه', 'وه', 'صح', 'صحيح', 'موافق', 'اكد', 'ناكد', 'نوكد', 'تمام', 'مليح', 'صافي', 'اوكي', 'مريقل', 'خلاص',
  // journey retest R22-2 (18/11): Modern Standard Arabic, as `norm` writes it (« أؤكد » ⇒ « اوكد »): C4 T6 « نعم، أؤكد الطلب » went to the model
  'اوكد', 'اوافق', 'نوافق', 'حسنا', 'بالتاكيد', 'طبعا', 'اكيد',
];
const NO = ['non', 'nn', 'no', 'nope', 'machi', 'mchi', 'mach', 'lala', 'la la', 'attend', 'attends', 'wait', 'change', 'changer', 'modifier', 'modifie', 'bedel', 'beddel', 'annule', 'annuler', 'cancel', 'erreur', 'faux', 'pas encore', 'pas maintenant', 'ماشي', 'لالا', 'بدل', 'لا', 'ألغي', 'الغي', 'انتظر', 'غالط'];
const EMOJI_YES = /[👍👌✅✔☑🙏]/u;
const words = (t: string) => ` ${norm(t)} `;
const has = (w: string, list: string[]) => list.some((x) => w.includes(` ${x} `));

/**
 * Does the customer's message of this turn confirm the recap? `no` wins (a negation, a change, « je ne confirme pas »);
 * then a yes word or 👍; else `unclear` (a question, a new value): the AI asks again, nothing is created.
 */
export const confirmation = (text: string): 'yes' | 'no' | 'unclear' => {
  // « pas de souci » is a yes, not a negation
  const w = words(text).replace(/ pas de (soucis?|problemes?) /g, ' ok ');
  if (has(w, NO) || / (ne|n) (.+ )?pas /.test(w)) return 'no';
  return has(w, YES) || EMOJI_YES.test(text) ? 'yes' : 'unclear';
};

// journey retest R4-3 (17/11): `recapShown` / `lastAiText` (J04-4 — the AI's previous message counted as the recap when it
// carried the phone, the total and the products) are gone: a product suggestion repeating the customer's details passed, and
// « oui » placed an order no recap had shown. Only a server recap (`CONFIRMATION_REQUIRED` of an earlier run) is confirmed.

/** The `create_order` / `cancel_order` results of the earlier runs (`aiRun` filter: this conversation, or this playground session) of the last 2 hours. */
export const orderHistoryOf = async (aiRun: Prisma.AiRunWhereInput): Promise<OrderCallHistory> =>
  (await prisma.aiToolCall.findMany({ where: { name: { in: ['create_order', 'cancel_order'] }, executedAt: { gte: new Date(Date.now() - DRAFT_TTL_MS) }, aiRun }, orderBy: { executedAt: 'desc' }, take: 30, select: { name: true, result: true, executedAt: true } })).map((c) => ({ name: c.name, result: c.result, at: c.executedAt! }));

type Placed = { ok?: unknown; number?: unknown; draft?: unknown; core?: unknown; simulated?: unknown; total?: unknown; replaced?: unknown };
/** full-test 15/11 proposal 4 (C06: TEST-2998 then TEST-2283 on « oui c'est bon »): the number of the order an earlier turn already placed with this content. */
export const orderedBefore = (history: OrderCallHistory | undefined, key: string, now = Date.now(), core?: string, o: { anotherAsked?: boolean } = {}): string | null => {
  // Houssem live 23/11 (H-07 CMD-1011): « طلبية جديدة بنفس المنتج » three times — the same content was refused as « already placed »
  // for 2 hours, with no way to order it again. A customer who asks for another order in this message gets it (a new recap first)…
  if (o.anotherAsked) return null;
  const same = (r: { draft?: unknown; core?: unknown }) => r.draft === key || (!!core && r.core === core);
  // journey 16/11 J03-10: the same core (phone, wilaya, items, replaced order) counts too — a reworded address is not another order
  const hits = (history ?? []).filter((h) => isCreate(h) && now - h.at.getTime() <= DRAFT_TTL_MS && (h.result as Placed | null)?.ok === true && same(h.result as Placed));
  const hit = hits.sort((a, b) => b.at.getTime() - a.at.getTime())[0];
  if (!hit) return null;
  // …and the « oui » to the recap shown AFTER that order is that new order, not a repeat of the first one
  const recapAfter = (history ?? []).some((h) => isCreate(h) && h.at.getTime() > hit.at.getTime() && codeOf(h.result) === 'CONFIRMATION_REQUIRED' && same((h.result as { error: { draft?: unknown; core?: unknown } }).error));
  return recapAfter ? null : String((hit.result as Placed).number ?? '') || null;
};
/** Houssem live 23/11: the customer asks for another / a new order in this message (« nouvelle commande », « طلبية جديدة », « wa7da okhra »…). */
const ANOTHER_ORDER = /(?<![\p{L}])(?:nouvelle\s+commande|une?\s+autre\s+commande|autre\s+commande|encore\s+une|deuxieme\s+commande|2e\s+commande|commande\s+jdida|commande\s+okhra|wa7da\s+(?:o?khra|jdida)|wahda\s+(?:o?khra|jdida)|new\s+order|another\s+(?:one|order)|one\s+more|طلبي[ةه]\s+(?:جديد[ةه]|[اأ]خر[ىي]|ثاني[ةه])|طلب\s+جديد|كوموند\s+جديد[ةه]|وحد[ةه]\s+(?:[اأ]خر[ىي]|جديد[ةه])|واحد\s+(?:اخر|آخر|جديد))(?![\p{L}])/iu;
export const anotherOrderAsked = (customerText: string | undefined): boolean => !!customerText && ANOTHER_ORDER.test(fold(customerText));
/** Numbers of the orders the AI placed in this conversation / session (last 2 hours). */
export const placedNumbers = (history: OrderCallHistory | undefined): string[] =>
  (history ?? []).filter((h) => isCreate(h) && (h.result as Placed | null)?.ok === true && typeof (h.result as Placed).number === 'string').map((h) => String((h.result as Placed).number));
/**
 * full-test 15/11 AI-CHAT-16: the playground's own TEST-n orders (dry run), so the merchant can test a change or a
 * cancellation of the order the agent just took — minus those a later simulated cancel or replacement removed.
 */
export const simulatedOrders = (history: OrderCallHistory | undefined): { number: string; total: number; at: Date }[] => {
  const gone = new Set<string>();
  for (const h of history ?? []) {
    const r = h.result as (Placed & { cancelled?: unknown }) | null;
    if (!r?.simulated) continue;
    if (!isCreate(h) && r.ok === true && typeof r.cancelled === 'string') gone.add(r.cancelled.toLowerCase());
    const replaced = r.replaced && typeof r.replaced === 'object' ? (r.replaced as { number?: unknown }).number : null;
    if (isCreate(h) && typeof replaced === 'string') gone.add(replaced.toLowerCase());
  }
  return (history ?? [])
    .filter((h) => isCreate(h) && (h.result as Placed | null)?.ok === true && (h.result as Placed).simulated === true && typeof (h.result as Placed).number === 'string')
    .map((h) => ({ number: String((h.result as Placed).number), total: Number((h.result as Placed).total ?? 0) || 0, at: h.at }))
    .filter((o) => !gone.has(o.number.toLowerCase()));
};

/** The order number a `cancel_order` answer cancelled (live `{ cancelled: { number } }`, playground `{ cancelled: "TEST-n" }`), else null. */
export const cancelledNumber = (result: unknown): string | null => {
  const r = result as { ok?: unknown; cancelled?: unknown } | null;
  if (r?.ok !== true) return null;
  if (typeof r.cancelled === 'string') return r.cancelled;
  const n = (r.cancelled as { number?: unknown } | null | undefined)?.number;
  return typeof n === 'string' ? n : null;
};
/**
 * journey re-run J04r-2 (18/11, Major): the playground's TEST-n orders with their state — the cancelled / replaced ones too. `lookup_order`
 * returned nothing after a cancellation (« elle est bien annulée ? » ⇒ `{orders: []}`, then `cancel_order` ⇒ NO_OPEN_ORDER), and the model
 * wrote « je ne peux pas confirmer que la commande est annulée … ma réponse précédente était trop rapide ».
 */
export const simulatedOrderStates = (history: OrderCallHistory | undefined): { number: string; total: number; at: Date; status: 'new' | 'cancelled'; replacedBy?: string }[] => {
  const cancelled = new Set<string>();
  const replacedBy = new Map<string, string>();
  for (const h of history ?? []) {
    const r = h.result as (Placed & { cancelled?: unknown }) | null;
    if (!r?.simulated) continue;
    const c = !isCreate(h) ? cancelledNumber(r) : null;
    if (c) cancelled.add(c.toLowerCase());
    const replaced = r.replaced && typeof r.replaced === 'object' ? (r.replaced as { number?: unknown }).number : null;
    if (isCreate(h) && r.ok === true && typeof replaced === 'string' && typeof r.number === 'string') replacedBy.set(replaced.toLowerCase(), r.number);
  }
  return (history ?? [])
    .filter((h) => isCreate(h) && (h.result as Placed | null)?.ok === true && (h.result as Placed).simulated === true && typeof (h.result as Placed).number === 'string')
    .map((h) => {
      const number = String((h.result as Placed).number);
      const by = replacedBy.get(number.toLowerCase());
      return { number, total: Number((h.result as Placed).total ?? 0) || 0, at: h.at, status: cancelled.has(number.toLowerCase()) || by ? ('cancelled' as const) : ('new' as const), ...(by ? { replacedBy: by } : {}) };
    });
};
/**
 * journey re-run J04r-2: the order the customer's latest cancellation of this conversation cancelled — when no order was placed after
 * it (a later order is the one being talked about). Null when none.
 */
export const lastCancelled = (history: OrderCallHistory | undefined): string | null => {
  const rows = [...(history ?? [])].sort((a, b) => a.at.getTime() - b.at.getTime());
  let last: string | null = null;
  for (const h of rows) {
    if (isCreate(h)) {
      if ((h.result as Placed | null)?.ok === true) last = null;
      continue;
    }
    last = cancelledNumber(h.result) ?? last;
  }
  return last;
};
/** journey re-run J04r-2: this order number was cancelled (or replaced) earlier in the conversation — the number as written there, else null. */
export const cancelledBefore = (history: OrderCallHistory | undefined, number: string): string | null => {
  const n = number.trim().toLowerCase();
  for (const h of history ?? []) {
    const c = !isCreate(h) ? cancelledNumber(h.result) : null;
    if (c && c.toLowerCase() === n) return c;
    const replaced = isCreate(h) && (h.result as Placed | null)?.ok === true ? ((h.result as Placed).replaced as { number?: unknown } | null | undefined)?.number : null;
    if (typeof replaced === 'string' && replaced.toLowerCase() === n) return replaced;
  }
  return null;
};
/** « elle est bien annulée ? », « c'est annulé ? », « is it cancelled? », « tbatlet ? », « تلغات ؟ » — a question on a cancellation done. */
const CANCELLED_WORD = /(?<![\p{L}])(?:annule|annulee|annules|annulees|cancelled|canceled|mbatla|mbatel|mbatlin|tbatlet|tbatlat|tbatel|tetbatel|batlet|batlouha|tlghat|tel3at|ملغيه|ملغاه|ملغيين|تلغات|اتلغات|تلغت|انلغت|تبطلت|اتبطلت|بطلتوها|لغيتوها|الغيتوها)(?![\p{L}])/u;
export const cancelledAsked = (text: string): boolean => {
  const n = norm(text);
  return CANCELLED_WORD.test(n) && /[?؟]|(?<![\p{L}])(?:bien|vraiment|sur|sure|really|s7i7|bessa7|بصح|صح|اكيد|akid)(?![\p{L}])/u.test(`${text} ${n}`) && n.split(' ').length <= 10;
};

const CANCEL_WORDS = /annul|cancel|batel|btel|(?<![a-z])[nt]?e?lgh[iy]|ألغ|الغ|بطل|باطل|نلغ|تلغ[يو]/;
/** The customer's own words ask for a cancellation (« annule », « cancel », « batel », « ألغي »). */
export const asksCancel = (text: string): boolean => CANCEL_WORDS.test(fold(text)) || CANCEL_WORDS.test(text.toLowerCase());
/** An order number of the shop or of the playground (« CMD-1001 », « TEST-4074 », « commande n° 1042 »). */
const ORDER_REF = /(?<![\p{L}\p{N}])[A-Za-z]{2,8}-\d{3,}(?![\p{N}])|(?:commande|order|طلبية|الطلبية|طلب)\s*(?:n[°o]\.?|num[eé]ro|number|#|رقم)\s*\d{3,}/iu;
/**
 * journey retest R10-3 (17/11): the customer asked to cancel in their last messages (the current one and the two before — a « oui »
 * to « voulez-vous l'annuler ? » follows their own cancel words), or names an order in the current one. Otherwise `cancel_order` is
 * neither offered nor run (N11 T3 `cancel_order {}` on « وين راهي الطلبية تاعي؟ … », a tracking question).
 */
export const cancelAsked = (customerText: string, customerHistory?: string): boolean => {
  const recent = [customerText, ...(customerHistory ?? '').split('\n').filter((l) => l.trim()).slice(-3)];
  return recent.some((t) => asksCancel(t)) || ORDER_REF.test(customerText);
};
/** journey retest R10-3: only the customer's own cancel words (the order reference alone does not make a cancel call runnable). */
export const cancelWordsIn = (customerText: string, customerHistory?: string): boolean =>
  [customerText, ...(customerHistory ?? '').split('\n').filter((l) => l.trim()).slice(-3)].some((t) => asksCancel(t));
/** client row 89: a cancellation asked in whole words (folded by `foldText`) — never « الغد » / « الغالي » / arabizi « batel » (free). */
const CANCEL_REQUEST =
  /(?<![\p{L}\p{N}])(?:n|t)?annul\p{L}*|(?<![\p{L}\p{N}])(?:cancel\p{L}*|[nt]batt?[ea]?l\p{L}*|batt?e?l(?:ha|iha|ou|ouha|hom|li|lha)|[nt]?e?lgh[iy]\p{L}*|(?:ا|ن|ت)?لغي(?:ها|ه|لي|هالي|و|وها|ولي)?|الغو|الغوا|الغوها|(?:ب)?الغاء|[نت]?بطل(?:ها|ه|ي|يها|لي|و|وها|ولي)?)(?![\p{L}\p{N}])/u;
/**
 * client row 89: words that refuse the recap, with no « annuler » in them (folded) — « laisse tomber », « je n'en veux plus », « ma n7ebch »,
 * « ما نحبش », « بدلت رايي », « never mind » — read only right after the recap (« non merci » to a suggestion refuses the suggestion).
 */
const GIVE_UP =
  /(?<![\p{L}\p{N}])(?:laisse[sz]?\s+tomber|veux\s+(?:plus|pas)|voulais\s+pas|change\s+d\s*avis|finalement\s+non|pas\s+interesse\p{L}*|oublie[sz]?|never\s*mind|forget\s+(?:it|about\s+it)|changed\s+my\s+mind|(?:don\s*t|do\s+not)\s+want|not\s+interested|ma\s*n(?:7|h)(?:a|e)?bb?(?:ha|hom|ou|o)?ch|ma\s*b(?:9|q)itch?\s+(?:n7eb|nheb|7ab|hab)|ma\s*ne?chri(?:ha|h)?ch|ma\s*nedd?i(?:ha|h)?ch|ma\s*rani?ch\s+(?:7ab|hab)\p{L}*|bedd?elt\s+ra[yi]\p{L}*|khall?iha|ما\s*نحب(?:ها|هم|و|ه)?ش|ما\s*بقيتش\s+(?:نحب|حاب|حابه|باغي)|ما\s*عدتش\s+(?:نحب|حاب|حابه)|ما\s*نشري(?:ها|ه|هم)?ش|ما\s*ندي(?:ها|ه|هم)?ش|ما\s*(?:نيش|رانيش)\s+(?:حاب|حابه|باغي)|بدلت\s+را[يئ]ي|لم\s+اعد\s+اريد\p{L}*|لا\s+اريد\p{L}*)(?![\p{L}\p{N}])/u;
/** Words of a bare refusal (« non », « لا لا », « lala khouya », « no thanks ») — the message holds nothing else. */
const BARE_NO = new Set(['non', 'nn', 'nan', 'no', 'nope', 'la', 'lala', 'lla', 'laa', 'لا', 'لالا', 'لاا', 'كلا'].map((w) => foldText(w)));
const NO_FILLERS = new Set(['merci', 'svp', 'stp', 'khouya', 'khoya', 'khti', 'saha', 'sahit', 'thanks', 'thank', 'you', 'please', 'pour', 'le', 'moment', 'شكرا', 'خويا', 'اختي', 'صحيت', 'صحيتو', 'والله', 'wallah'].map((w) => foldText(w)));
/** The customer speaks of an order already placed: « la commande déjà passée », « l'ancienne commande », « الطلبية القديمة » (folded). */
const PLACED_REF =
  /(?<![\p{L}\p{N}])(?:deja\s+(?:passe|commande|enregistre|confirme|valide)\p{L}*|(?:commande|order|komande?)\p{L}*\s+(?:deja|d\s*hier|precedente?|ancienne|passee|d\s*avant)|(?:ancienne|precedente)\s+commande|(?:j\s*ai|on\s+a)\s+(?:deja\s+)?(?:passee?|commandee?|faite?)|(?:previous|old|earlier)\s+order|already\s+(?:placed|ordered)|(?:commande|komande?)\p{L}*\s+(?:li\s+(?:fatet|commandit\p{L}*|de?rt\p{L}*)|l\s*9dim\p{L}*|l\s*qdim\p{L}*|ta3\s+lbareh)|(?:ال)?طلبيه\s+(?:اللي\s+)?(?:القديمه|فاتت|السابقه|درتها|طلبتها|تاع\s+البارح))(?![\p{L}\p{N}])/u;
const ORDER_NUMBER = /(?<![\p{L}\p{N}])[A-Za-z]{2,8}-\d{3,}(?!\p{N})|(?<![\p{L}\p{N}])(?:commande|order|komande?|(?:ال)?طلبي[ةه])\s*(?:n[°o]\.?|num[eé]ro|number|#|رقم)?\s*\d{3,}(?!\p{N})/iu;
/** client row 89: the message names an order already placed (its number, « la commande déjà passée », « الطلبية اللي فاتت »). */
export const placedOrderNamed = (text: string): boolean => ORDER_NUMBER.test(text) || PLACED_REF.test(foldText(text));
/** A request said as a question (« tu peux annuler ? », « تقدر تلغيها؟ »); any other question on a cancellation is only a question. */
const POLITE_REQUEST = /(?<![\p{L}])(?:(?:tu|vous)\s+(?:peux|pouvez|pourrais|pourriez)|(?:peux|pouvez|pourrais|pourriez)\s+(?:tu|vous)|can\s+you|could\s+you|t(?:9|q)e?der\p{L}*|تقدر\p{L}*|تنجم\p{L}*|ممكن)(?![\p{L}])/u;
/** « je ne veux pas annuler », « n'annule pas », « ما تلغيش », « don't cancel ». */
const KEEP_IT = /(?<![\p{L}])(?:ne?\s*(?:l[ae]?s?\s+)?annul\p{L}*\s+pas|pas\s+(?:l\s+)?annul\p{L}*|don\s*t\s+cancel|do\s+not\s+cancel|ma\s*t?annul\p{L}*ch|ma\s*t?(?:batl|batel|lghi)\p{L}*ch|ما\s*[تن]?(?:لغي|بطل)\p{L}*ش)(?![\p{L}])/u;
/** Words that only say the refusal: with any other word the message asks something else too (the model answers it). */
const DROP_VOCAB = new Set(
  ['je', 'j', 'ai', 'veux', 'veut', 'voudrais', 'souhaite', 'n', 'ne', 'en', 'plus', 'pas', 'plutot', 'finalement', 'desole', 'desolee', 'sorry', 'it', 'the', 'my', 'that', 'this', 'order', 'i', 'want', 'to', 'don', 't', 'do', 'not', 'changed', 'mind', 'never', 'nevermind', 'forget', 'about', 'can', 'could', 'les', 'l', 'ma', 'cette', 'ce', 'ca', 'c', 'tout', 'toute', 'commande', 'komande', 'order', 'recap', 'recapitulatif', 'laisse', 'laissez', 'tomber', 'change', 'd', 'avis', 'oublie', 'oubliez', 'tu', 'vous', 'peux', 'pouvez', 'me', 'moi', 'interesse', 'interessee', 'interested', 'voulais', 'ta3i', 'dyali', 'had', 'hadi', 'hada', 'bghit', 'n7eb', 'nheb', 'rani', '7ab', 'hab', 'bessah', 'khlas', 'safi', 'khalliha', 'khaliha', 'men', 'fadlek',
    'الطلبيه', 'طلبيه', 'طلبيتي', 'الطلب', 'طلبي', 'الكوموند', 'كوموند', 'ديالي', 'تاعي', 'نتاعي', 'هذي', 'هذا', 'هاذي', 'هاد', 'هادي', 'هذه', 'نحب', 'حاب', 'حابه', 'بغيت', 'راني', 'ما', 'خلاص', 'صافي', 'من', 'فضلك', 'سمحلي', 'اسمحلي', 'تقدر', 'تقدري', 'ممكن', 'اريد', 'ان', 'اود', 'كامل', 'كلش', 'درك', 'بدلت', 'رايي', 'لم', 'اعد'].map((w) => foldText(w)),
);
/**
 * client row 89 (02/12, « لا لا نلغي الطلبية ديالي » after the recap ⇒ the AI proposed to cancel CMD-1026, CMD-1025…): the customer refuses the
 * recap that waits — a cancellation (« annule », « نلغي », « nbatel »), and right after the recap a refusal (« laisse tomber », « ma
 * n7ebch ») or a bare « non » / « لا لا ». Never an order already placed (`placedOrderNamed`), nor a question on a cancellation. `only`: the
 * message asks nothing else — the server answers; else the recap is dropped and the model answers the rest.
 */
export const recapRefused = (text: string | undefined, o: { recapShownLast: boolean }): { only: boolean } | null => {
  const t = (text ?? '').trim();
  if (!t || placedOrderNamed(t) || cancelledAsked(t)) return null;
  const f = foldText(t);
  const tokens = f.split(' ').filter(Boolean);
  if (!tokens.length || KEEP_IT.test(f) || (/[?؟]/u.test(t) && !POLITE_REQUEST.test(f))) return null;
  const said = (w: string) => BARE_NO.has(w) || NO_FILLERS.has(w);
  if (o.recapShownLast && tokens.some((w) => BARE_NO.has(w)) && tokens.every(said)) return { only: true };
  const cancels = CANCEL_REQUEST.test(f);
  const gives = o.recapShownLast && GIVE_UP.test(f);
  if (!cancels && !gives) return null;
  // what is left once the refusal's own words are out
  const only = f.replace(new RegExp(CANCEL_REQUEST.source, 'gu'), ' ').replace(new RegExp(GIVE_UP.source, 'gu'), ' ').split(' ').filter(Boolean).every((w) => said(w) || DROP_VOCAB.has(w));
  // (« je ne veux pas de la livraison à domicile » changes the recap: only a cancellation is read with other words around it)
  return only || cancels ? { only } : null;
};
/** The customer's message of this turn asks for the cancellation (or confirms the one the AI asked about). */
export const wantsCancel = (text: string): boolean => confirmation(text) === 'yes' || asksCancel(text);

/** full-test 15/11 AI-CHAT-05 (proposal 6): what the customer chose for the order being taken (`context.chosen`). */
export type ChosenItem = { productId: string; variantId: string | null; quantity: number | null };
/**
 * The chosen items after a turn: the model's `cart` when it reported one (an empty list never erases — a name-only
 * message must not lose the product), none once an order was placed this turn.
 */
export const nextChosen = (previous: ChosenItem[] | null | undefined, reported: { items?: { productId?: unknown; variantId?: unknown; quantity?: unknown }[] } | null | undefined, placed: boolean): ChosenItem[] | null => {
  if (placed) return null;
  const items = (reported?.items ?? [])
    .filter((i) => typeof i.productId === 'string' && i.productId.trim())
    .slice(0, 10)
    .map((i) => {
      const q = Math.floor(Number(i.quantity));
      return { productId: String(i.productId).trim(), variantId: typeof i.variantId === 'string' && i.variantId.trim() ? i.variantId.trim() : null, quantity: Number.isFinite(q) && q >= 1 && q <= 10_000 ? q : null };
    });
  return items.length ? items : (previous ?? null);
};
/** client row 89: the customer refused the recap that waited in this turn (the products chosen for it are no longer chosen). */
export const recapDroppedThisTurn = (tools: { name: string; result: unknown }[]): boolean => tools.some((t) => recapDroppedBy(t.result));
/** Did a `create_order` of this turn place an order? */
export const placedThisTurn = (tools: { name: string; result: unknown }[]): boolean => tools.some((t) => t.name === 'create_order' && (t.result as { ok?: unknown } | null)?.ok === true);

/**
 * An order « Confirmée » / « En préparation » whose parcel was created and not picked up yet (shop option `shippedWhen: picked_up` — owner
 * decision 21/12/2026): it has not left the shop, whatever the parcel's existence suggests.
 */
export const waitsForPickup = (o: { status?: string | null; deliveryStatus?: string | null }): boolean => (o.status === 'confirmed' || o.status === 'preparing') && o.deliveryStatus === 'sent';
