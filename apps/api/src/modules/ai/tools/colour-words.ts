// UX-147 (06/12, Houssem R4 step 1): « الأخضر » chose the green Satin dress, the recap said « Satin dress (red) » — the variant names are
// « red » / « green » and the server's « the variant the customer named wins » (journey retest R8-3) only read the same word. The colours
// customers write, in French, English, Arabic and arabizi, each with its key: a colour named in one language names the variant of that
// colour written in another.
import { foldText } from './wilaya-aliases';

const COLOURS: Record<string, string[]> = {
  red: ['rouge', 'red', 'أحمر', 'احمر', 'حمراء', 'حمرا', 'حمر', 'ahmar', '7mar', 'hmar', 'hamra', '7amra', 'hmra', '7mra'],
  green: ['vert', 'verte', 'green', 'أخضر', 'اخضر', 'خضراء', 'خضرا', 'خضر', 'akhdar', 'khdar', '5dar', 'khadra', '5adra', 'khdra'],
  black: ['noir', 'noire', 'black', 'أسود', 'اسود', 'سوداء', 'سودا', 'كحل', 'كحلة', 'k7al', 'khal', 'kahla', 'ka7la', 'k7la', 'aswad'],
  white: ['blanc', 'blanche', 'white', 'أبيض', 'ابيض', 'بيضاء', 'بيضا', 'byad', 'biad', 'bayda', 'baida', 'abyad'],
  blue: ['bleu', 'bleue', 'blue', 'أزرق', 'ازرق', 'زرقاء', 'زرقا', 'zre9', 'zreq', 'zarga', 'zar9a', 'zerga', 'azra9'],
  yellow: ['jaune', 'yellow', 'أصفر', 'اصفر', 'صفراء', 'صفرا', 'sfar', 'safra', 'asfar'],
  pink: ['rose', 'pink', 'وردي', 'وردية', 'روز', 'rouz', 'roz'],
  grey: ['gris', 'grise', 'grey', 'gray', 'رمادي', 'رمادية', 'gri'],
  brown: ['marron', 'brown', 'بني', 'بنية', 'مارون', 'قهوي', 'gahwi', 'qahwi', '9ahwi'],
  beige: ['beige', 'بيج', 'bej'],
  purple: ['violet', 'violette', 'mauve', 'purple', 'بنفسجي', 'بنفسجية', 'موف', 'mov'],
  orange: ['orange', 'برتقالي', 'برتقالية', 'اورانج', 'oranj'],
  burgundy: ['bordeaux', 'burgundy', 'عنابي', 'بوردو', 'bordo'],
  khaki: ['kaki', 'khaki', 'كاكي'],
};
const WORDS = new Map<string, string>();
for (const [key, words] of Object.entries(COLOURS)) for (const w of words) WORDS.set(foldText(w), key);

/** The colour keys a text names (whole words; an Arabic « ال » or a French « l' » before the word is allowed). */
export const colourKeys = (text: string): Set<string> => {
  const out = new Set<string>();
  for (const raw of foldText(text).split(/\s+/)) {
    if (!raw) continue;
    for (const w of [raw, raw.replace(/^(?:ال|لل|بال|وال)/u, ''), raw.replace(/^l(?=[aeiou7])/u, '')]) {
      const key = WORDS.get(w);
      if (key) out.add(key);
    }
  }
  return out;
};
