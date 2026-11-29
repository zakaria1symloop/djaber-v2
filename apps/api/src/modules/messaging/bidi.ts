// UX-109 / PV-DJABER-01 R6 (29/11): on Messenger, in an Arabic (right-to-left) message, « 2 000 دج » showed « 0002 » and Lella Seba's
// « 14 000 » showed reversed. The space inside a number is a neutral character between two numbers, which the bidi algorithm sets
// right-to-left (UAX #9 N1: numbers count as R for the neutrals around them) — the two digit groups swap. A LEFT-TO-RIGHT MARK before
// that space makes the space and the digits after it left-to-right (W7 + N1): the number stays one left-to-right run. Only texts with
// Arabic letters are touched; the stored message keeps its text (the change is in what is sent).
const ARABIC = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/;
const LRM = '‎';

export const bidiSafeNumbers = (text: string): string => (ARABIC.test(text) ? text.replace(/(\d)‎?([   ]+)(?=\d)/g, `$1${LRM}$2`) : text);
