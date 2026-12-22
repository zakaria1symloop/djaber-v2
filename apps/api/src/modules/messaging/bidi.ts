// UX-109 / PV-DJABER-01 R6 (29/11): on Messenger, in an Arabic (right-to-left) message, « 2 000 دج » showed « 0002 » / « 000 2 » and
// Lella Seba's « 14 000 » showed reversed. The space inside a number is a neutral between two numbers, laid out right-to-left
// (UAX #9 N1), so the digit groups swap. A LEFT-TO-RIGHT MARK before the space (first fix, 15:28) did not hold in the multi-line recap
// on Messenger (retest 15:43: « المجموع: 400 2 دج »): in a text with Arabic letters the spaces inside a number are removed —
// « 2400 دج » can never be split. Only texts with Arabic letters are touched; the stored message keeps its text.
const ARABIC = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/;

export const bidiSafeNumbers = (text: string): string => (ARABIC.test(text) ? text.replace(/(\d)[\u200e\u200f]?[ \u00a0\u202f]+(?=\d)/g, '$1') : text);

// 06/12 (PV-DJABER-01 R6, the product card): the 29/11 rule above covers the text of a message, not the title and subtitle of a
// product card. In an Arabic conversation the subtitle « صورة 1/3 · 5 200 DA » is a right-to-left line: its Latin currency is laid on
// the other side of the amount (« DA 5 200 »). An invisible mark did not hold on Messenger (above), so the same choice as for the texts:
// a card line with Arabic letters carries its amount as the texts of an Arabic conversation do — the digits without inner space, then
// « دج » (« 5200 دج »), which reads in the right order whatever direction Messenger gives the line. A line without Arabic letters keeps
// « 5 200 DA » (rule 11).
/** The text has Arabic letters: Messenger lays it out right-to-left. */
export const hasArabic = (text: string): boolean => ARABIC.test(text);
/** An amount inside a line with Arabic letters: « 5200 دج » (a no-break space before the currency, as the texts sent). */
export const arabicAmount = (n: number): string => `${Math.round(n)}\u00a0دج`;
/**
 * An amount written inside a text with Arabic letters (a product name on a card: « عرض 2 000 DA ») → « عرض 2000 دج ». Only a number
 * followed by its currency is an amount: the other numbers of the text keep their spaces (« ايفون 12 256 » is not « 12256 »).
 */
export const bidiSafeAmounts = (text: string): string =>
  ARABIC.test(text) ? text.replace(/(?<![\p{N}.,])(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)[ \u00a0\u202f]*(?:DA|DZD|دج)(?![\p{L}\p{N}])/gu, (_m, digits: string) => `${digits.replace(/[ \u00a0\u202f]/g, '')}\u00a0دج`) : text;
