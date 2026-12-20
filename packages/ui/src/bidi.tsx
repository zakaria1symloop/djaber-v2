// Full-test 15/11 AI-CHAT-18: inside a right-to-left bubble the space of « 4 900 » made the browser show « 900 4 » (a
// neutral between two numbers takes the paragraph's direction). Each number group (digits joined by spaces, dots or
// commas) is isolated left-to-right; a left-to-right text is unchanged.
// Journey 16/11 J03-7: in an Arabic-script text, a run of Latin words (« (stop-desk) », « ZR Express », « Robe kabyle
// M ») is isolated too, its brackets with it — « (-stop » / « desk) » were split over two lines with mirrored brackets.
// Super admin bug hunt 01/12: a link, a time, a date, a phone or a tracking number was cut into several islands (« https »
// « :// » « djaber… », « 10 » « : » « 30 », « 16 » « - » « NDDY… ») laid out in reverse: a word keeps its inner signs
// (`. - _ ' : / @ % & = ? # + ~`), never the sentence's last one, so each is one island.
import { Fragment, type ReactNode } from 'react';

// Latin letters without × (U+00D7) and ÷ (U+00F7): « 2 × T-Shirt » keeps its sign between the two islands
const LETTER = 'A-Za-zÀ-ÖØ-öø-ÿ';
const INNER = String.raw`[${LETTER}0-9'’_.\-:/@%&=?#+~]`;
/** the rest of a word: inner signs allowed, the last character is a letter, a digit, « % » or « / » */
const TAIL = String.raw`(?:${INNER}*[${LETTER}0-9%/])?`;
/** « #CMD-1042 », « +213… », « -10% » (a sign inside a word is part of it; no lookbehind: iOS before 16.4 cannot read one) */
const SIGN = String.raw`[#+\-\u2212]?`;
const LATIN_WORD = String.raw`[${LETTER}]${TAIL}`;
const WORD = String.raw`[${LETTER}0-9]${TAIL}`;
const NUMBER_GROUP = String.raw`\d+(?:[ \u00a0\u202f.,]\d+)*`;
/** « 14 000 », « +213 555 12 34 56 » — not the « 2 10 » of « 2 10:30 », nor the « 16 » of « 16-NDDY… » */
const SPACED_NUMBER = String.raw`${SIGN}\d+(?:[ \u00a0\u202f.,]\d+)+(?![${LETTER}0-9]|[:/\-][${LETTER}0-9])`;
const LATIN_RUN = String.raw`${LATIN_WORD}(?:[ \u00a0]${WORD})*`;
const NUMBERS = new RegExp(NUMBER_GROUP, 'g');
/** a bracketed run or number with its brackets, a signed code, a Latin run, a number group, a word that starts with a digit */
const PART = String.raw`${SPACED_NUMBER}|${LATIN_RUN}|${SIGN}${WORD}`;
const RUNS = new RegExp(String.raw`\((?:${PART})\)|${PART}`, 'g');
const ARABIC = /[؀-ۿ]/;
/** a tracking number, a date, an order number: never cut at its hyphen between two lines (a link may be) */
const isCode = (s: string) => s.length <= 28 && /\d/.test(s) && /[-/]/.test(s) && !/\s|:\/\//.test(s);

const LATIN = new RegExp(`[${LETTER}]`);
/**
 * UX-135 (03/12): a French reply that names a product in Arabic (« Website Development (تصميم وتطوير مواقع إلكترونية) ») is a
 * French text — one Arabic letter used to make every Latin run an island, and `dir="auto"` (which skips the islands) then
 * found only the Arabic name and laid the whole French message out right to left. The words decide: a text is Arabic when
 * it has at least as many Arabic words as Latin ones; a link or a code with digits (« 16-NDDY… », « TEST-8329 ») counts for
 * neither, so an Arabic message with a long tracking link stays Arabic.
 */
export const isArabicText = (text: string): boolean => {
  if (!ARABIC.test(text)) return false;
  let arabic = 0;
  let latin = 0;
  for (const w of text.split(/\s+/)) {
    if (ARABIC.test(w)) arabic++;
    else if (LATIN.test(w) && !/\d|:\/\//.test(w)) latin++;
  }
  return arabic >= latin;
};

/** `text` split into plain parts and `<bdi dir="ltr">` islands (one per match of `re`). */
const isolate = (text: string, re: RegExp): ReactNode => {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push(text.slice(last, m.index));
    out.push(
      <bdi key={m.index} dir="ltr" className={isCode(m[0]) ? 'whitespace-nowrap' : undefined}>
        {m[0]}
      </bdi>,
    );
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <Fragment>{out}</Fragment>;
};

/**
 * `text` with, in an Arabic-script text (most of its letters Arabic), every Latin run, link, time, date, code and number in a `<bdi dir="ltr">`
 * (CLAUDE.md rule 7); in another text, its number groups only.
 */
export function isolateNumbers(text: string): ReactNode {
  if (isArabicText(text)) return isolate(text, RUNS);
  if (!/\d[ \u00a0\u202f.,]\d/.test(text)) return text;
  return isolate(text, NUMBERS);
}
