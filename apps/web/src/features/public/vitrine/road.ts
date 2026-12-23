// Vitrine, delivery section (docs/specs/15-vitrine.md §4): while the visitor scrolls, a van drives from Algiers to a door in
// Tamanrasset, past Ghardaïa. Everything here is in metres along the road. No React.
/** The three places, with the name written on their road sign (the wilayas of the platform) and where the sign stands. */
export const PLACES = [
  { id: 'alger', wilaya: 16, fr: 'Alger', ar: 'الجزائر', at: 0, sign: -6.4 },
  { id: 'ghardaia', wilaya: 47, fr: 'Ghardaïa', ar: 'غرداية', at: 19, sign: 12.4 },
  { id: 'tamanrasset', wilaya: 11, fr: 'Tamanrasset', ar: 'تمنراست', at: 40, sign: 32.4 },
] as const;
const FIRST = PLACES[0].at;
export const LAST = PLACES[2].at;
/** The towns are far away: they move less than the road. */
export const FAR = 0.8;
/** Half a van and a little more: at both ends of the scroll the van is out of the picture. */
export const OUT = 3.6;
/** The parcel, in front of the door. */
export const PARCEL = LAST + 0.19;
/** The bag of the example (6 200 DA) and its home delivery to Tamanrasset (default grid of a new shop), paid at the door. */
export const COLLECTED = 6200 + 1400;

/** What Djaber does, one sentence at a time: before the road, on the road, at the door. */
export const STEPS = ['ready', 'road', 'door'] as const;
const LEAVES = 7;

/** `v` kept between `a` and `b`, with a soft start and a soft stop over `soft` metres. */
export function between(v: number, a: number, b: number, soft = 2) {
  const ease = (d: number) => (d <= -soft ? 0 : d >= soft ? d : (d + soft) ** 2 / (4 * soft));
  return a + ease(v - a) - ease(v - b);
}

/**
 * The picture at a moment of the scroll (0 to 1), for a picture `width` metres wide: the van comes in on one side, the camera
 * follows it from Algiers to Tamanrasset, it goes out on the other side. The parcel appears at the door while the van hides it.
 */
export function pictureAt(progress: number, width: number) {
  const from = FIRST - width / 2 - OUT;
  const to = LAST + width / 2 + OUT;
  const van = from + Math.min(1, Math.max(0, progress)) * (to - from);
  return { van, camera: between(van, FIRST, LAST), step: van < FIRST + LEAVES ? 0 : van < PARCEL ? 1 : 2 };
}
