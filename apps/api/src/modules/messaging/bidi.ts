// UX-109 / PV-DJABER-01 R6 (29/11): on Messenger, in an Arabic (right-to-left) message, « 2 000 دج » showed « 0002 » / « 000 2 » and
// Lella Seba's « 14 000 » showed reversed. The space inside a number is a neutral between two numbers, laid out right-to-left
// (UAX #9 N1), so the digit groups swap. A LEFT-TO-RIGHT MARK before the space (first fix, 15:28) did not hold in the multi-line recap
// on Messenger (retest 15:43: « المجموع: 400 2 دج »): in a text with Arabic letters the spaces inside a number are removed —
// « 2400 دج » can never be split. Only texts with Arabic letters are touched; the stored message keeps its text.
const ARABIC = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/;

export const bidiSafeNumbers = (text: string): string => (ARABIC.test(text) ? text.replace(/(\d)[\u200e\u200f]?[ \u00a0\u202f]+(?=\d)/g, '$1') : text);
