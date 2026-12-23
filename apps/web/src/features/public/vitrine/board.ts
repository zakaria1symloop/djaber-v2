// Vitrine, delivery section (docs/specs/15-vitrine.md §4): a departures board where each line is an order. No React.
/** The 69 wilayas: number, names, home delivery price of a new shop in dinars (seed + `DEFAULT_FEES` of packages/db, compared by a test). */
export const WILAYAS: readonly (readonly [id: number, fr: string, ar: string, home: number])[] = [
  [1, 'Adrar', 'أدرار', 1200],
  [2, 'Chlef', 'الشلف', 550],
  [3, 'Laghouat', 'الأغواط', 800],
  [4, 'Oum El Bouaghi', 'أم البواقي', 700],
  [5, 'Batna', 'باتنة', 700],
  [6, 'Béjaïa', 'بجاية', 600],
  [7, 'Biskra', 'بسكرة', 800],
  [8, 'Béchar', 'بشار', 1100],
  [9, 'Blida', 'البليدة', 450],
  [10, 'Bouira', 'البويرة', 600],
  [11, 'Tamanrasset', 'تمنراست', 1400],
  [12, 'Tébessa', 'تبسة', 800],
  [13, 'Tlemcen', 'تلمسان', 700],
  [14, 'Tiaret', 'تيارت', 650],
  [15, 'Tizi Ouzou', 'تيزي وزو', 600],
  [16, 'Alger', 'الجزائر', 400],
  [17, 'Djelfa', 'الجلفة', 700],
  [18, 'Jijel', 'جيجل', 700],
  [19, 'Sétif', 'سطيف', 600],
  [20, 'Saïda', 'سعيدة', 650],
  [21, 'Skikda', 'سكيكدة', 700],
  [22, 'Sidi Bel Abbès', 'سيدي بلعباس', 700],
  [23, 'Annaba', 'عنابة', 700],
  [24, 'Guelma', 'قالمة', 700],
  [25, 'Constantine', 'قسنطينة', 700],
  [26, 'Médéa', 'المدية', 600],
  [27, 'Mostaganem', 'مستغانم', 650],
  [28, 'M\'Sila', 'المسيلة', 650],
  [29, 'Mascara', 'معسكر', 650],
  [30, 'Ouargla', 'ورقلة', 1100],
  [31, 'Oran', 'وهران', 600],
  [32, 'El Bayadh', 'البيض', 900],
  [33, 'Illizi', 'إليزي', 1500],
  [34, 'Bordj Bou Arreridj', 'برج بوعريريج', 600],
  [35, 'Boumerdès', 'بومرداس', 450],
  [36, 'El Tarf', 'الطارف', 750],
  [37, 'Tindouf', 'تندوف', 1400],
  [38, 'Tissemsilt', 'تيسمسيلت', 650],
  [39, 'El Oued', 'الوادي', 900],
  [40, 'Khenchela', 'خنشلة', 750],
  [41, 'Souk Ahras', 'سوق أهراس', 750],
  [42, 'Tipaza', 'تيبازة', 450],
  [43, 'Mila', 'ميلة', 600],
  [44, 'Aïn Defla', 'عين الدفلة', 600],
  [45, 'Naâma', 'النعامة', 900],
  [46, 'Aïn Témouchent', 'عين تيموشنت', 700],
  [47, 'Ghardaïa', 'غرداية', 900],
  [48, 'Relizane', 'غليزان', 650],
  [49, 'Timimoun', 'تيميمون', 1300],
  [50, 'Bordj Badji Mokhtar', 'برج باجي مختار', 1500],
  [51, 'Ouled Djellal', 'أولاد جلال', 950],
  [52, 'Béni Abbès', 'بني عباس', 1300],
  [53, 'In Salah', 'عين صالح', 1500],
  [54, 'In Guezzam', 'عين قزام', 1600],
  [55, 'Touggourt', 'تقرت', 950],
  [56, 'Djanet', 'جانت', 1500],
  [57, 'El Meghaier', 'المغير', 950],
  [58, 'El Menia', 'المنيعة', 950],
  [59, 'Aflou', 'آفلو', 800],
  [60, 'Barika', 'بريكة', 700],
  [61, 'El Kantara', 'القنطرة', 800],
  [62, 'Bir El Ater', 'بئر العاتر', 800],
  [63, 'El Aricha', 'العريشة', 700],
  [64, 'Ksar Chellala', 'قصر الشلالة', 650],
  [65, 'Aïn Oussera', 'عين وسارة', 700],
  [66, 'Messaad', 'مسعد', 700],
  [67, 'Ksar El Boukhari', 'قصر البخاري', 600],
  [68, 'Bou Saâda', 'بوسعادة', 650],
  [69, 'El Abiodh Sidi Cheikh', 'الأبيض سيدي الشيخ', 900],
];

/** Signs in each part of a line. */
export const SIZE = { name: 14, fee: 5, total: 6, collected: 7 } as const;
/** Names longer than the line. */
const SHORT: Record<number, string> = { 34: 'Bordj Bou Arr.', 50: 'B. B. Mokhtar', 67: 'Ksar Boukhari', 69: 'El Abiodh S.C.' };
const wilaya = (id: number) => WILAYAS[id - 1]!;
export const homeFee = (id: number) => wilaya(id)[3];
export const wilayaName = (id: number, locale: string) => wilaya(id)[locale === 'ar' ? 2 : 1];
/** Name as written on the board, in capitals (Latin letters only). */
export const boardName = (id: number) => (SHORT[id] ?? wilaya(id)[1]).toLocaleUpperCase('fr');

/** Life of an order after the call (ORD-04, DLV-06) and the steps of its tracking (DLV-04). */
export const STATES = ['confirmed', 'label', 'pickedUp', 'transit', 'out', 'delivered'] as const;
export type State = (typeof STATES)[number] | 'stuck';
/** Orders of the example: wilaya, price of the article (those of the catalogue in section 3). `stuck`: no movement on the way. */
export const ORDERS: readonly { wilaya: number; article: number; stuck?: true }[] = [
  { wilaya: 11, article: 6200 },
  { wilaya: 31, article: 3400 },
  { wilaya: 25, article: 8500 },
  { wilaya: 8, article: 4900, stuck: true },
  { wilaya: 16, article: 2500 },
  { wilaya: 47, article: 1800 },
  { wilaya: 23, article: 6200 },
  { wilaya: 5, article: 3400 },
  { wilaya: 30, article: 8500 },
  { wilaya: 13, article: 4900 },
];
export const ARTICLE = 6200;
export const total = (id: number, article: number) => article + homeFee(id);

/** State of each line when the board starts. */
const FIRST = [4, 3, 1, 2, 0] as const;
export const LINES = FIRST.length;
/** One line changes at each tick; after `TICKS` the board is back to its start. */
export const TICKS = LINES * STATES.length * (ORDERS.length / LINES);
export const TICK_MS = 1300;

const changes = (line: number, tick: number) => Math.floor((tick + LINES - 1 - ((line * 2) % LINES)) / LINES);
/** The board after `tick` changes: the order and state of each line, and the money collected at the doors so far. */
export function boardAt(tick: number) {
  let collected = 0;
  const lines = FIRST.map((first, line) => {
    const at = first + changes(line, tick);
    const round = Math.floor(at / STATES.length);
    const orderOf = (r: number) => ORDERS[(line + r * LINES) % ORDERS.length]!;
    for (let r = 0; r <= round; r++) if (r < round || at % STATES.length === STATES.length - 1) collected += total(orderOf(r).wilaya, orderOf(r).article);
    const order = orderOf(round);
    const state: State = STATES[at % STATES.length]!;
    return { wilaya: order.wilaya, total: total(order.wilaya, order.article), state: (order.stuck && state === 'transit' ? 'stuck' : state) as State };
  });
  return { lines, collected };
}

/** The order of the visitor, in the wilaya they chose: it moves on every `EVERY` ticks and leaves the board `REST` ticks after its delivery. */
const EVERY = 2;
const REST = 4;
export function visitorState(ticks: number): State | null {
  return ticks >= (STATES.length - 1) * EVERY + REST ? null : STATES[Math.min(STATES.length - 1, Math.floor(ticks / EVERY))]!;
}

const DRUMS = [' ABCDEFGHIJKLMNOPQRSTUVWXYZ', ' 0123456789'];
/** The signs a flap shows on its way to `to`: the ones just before it on the drum, then itself. */
export function turns(to: string, count: number): string[] {
  const plain = to.normalize('NFD')[0]!;
  const drum = DRUMS.find((d) => d.trim().includes(plain)) ?? DRUMS[0]!;
  const at = Math.max(0, drum.indexOf(plain));
  return [...Array.from({ length: count }, (_, i) => drum[(at - count + i + drum.length * 9) % drum.length]!), to];
}
/** `text` on `cells` flaps, blank flaps before it (`end`) or after it. */
export function fill(text: string, cells: number, end = false): string[] {
  const signs = [...text].slice(0, cells);
  const blank = Array.from({ length: cells - signs.length }, () => ' ');
  return end ? [...blank, ...signs] : [...signs, ...blank];
}
