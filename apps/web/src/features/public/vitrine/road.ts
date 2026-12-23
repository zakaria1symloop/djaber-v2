// Vitrine, delivery section (docs/specs/15-vitrine.md §4): while the visitor scrolls, a van takes a parcel from the shop to the
// customer's door. Everything here is in metres along the street. No React.
/** What stands along the street: the shop, three signs that say what Djaber does, the customer's house. */
export const STOPS = { shop: 0, order: 11.4, price: 20.5, track: 29.7, house: 40 } as const;
/** Half a van and a little more: at both ends of the scroll the van is out of the picture. */
export const OUT = 3.6;
/** The parcel, in front of the shop and in front of the door. */
export const PARCEL = { shop: STOPS.shop + 0.92, house: STOPS.house + 0.19 } as const;
export const PALMS = [-9.4, 7.9, 15.3, 24.6, 34.2, 46.2, 49.4] as const;
export const LAMPS = [-7.2, 5.9, 16.4, 25.6, 45] as const;

/** The bag of the example (6 200 DA) and its home delivery: the default price of a new shop for Oran (31). */
export const BAG = 6200;
export const DELIVERY = 600;
export const COLLECTED = BAG + DELIVERY;
/** Checks of the first sign (ORD-04, DLV-06). */
export const CHECKS = ['called', 'confirmed', 'label'] as const;
/** Steps of the tracking page `/s/:code` (PUB-08) on the third sign; the parcel is at the third one. */
export const TRACK = 4;
export const TRACKED = 2;

/** Places of the van where something happens: a sign fills in when the front of the van reaches it, the parcel is left behind. */
const MOMENTS = [STOPS.order - 4, STOPS.price - 4, STOPS.track - 4, STOPS.house + 3] as const;
/** Share of the scroll before the van comes: the delivery companies turn above the shop, then one of them is taken. */
export const PICK = 0.2;
export const PICKED = PICK * 0.72;
/** They already turn while the section arrives (progress below 0). */
export const APPROACH = 0.4;
const TURNS = 2;
/** Turns left before the company in front is taken. */
export const turnsAt = (progress: number) => TURNS * (1 - Math.min(1, Math.max(0, (progress + APPROACH) / (PICKED + APPROACH)))) ** 2;
/** Place of company `i` of `n` on the wheel when `front` is in front: across (-1 to 1) and how near it is (0 to 1). */
export function plateAt(i: number, n: number, front: number) {
  const a = ((i - front) / n) * 2 * Math.PI;
  return { across: Math.sin(a), near: (Math.cos(a) + 1) / 2 };
}
/** The shortest way round from one company to another. */
export const turnTo = (from: number, to: number, n: number) => from + ((((to - from + n / 2) % n) + n) % n) - n / 2;
export const DONE = MOMENTS.length;
export const momentsAt = (van: number) => MOMENTS.filter((x) => van >= x).length;
export const lampsAt = (van: number) => LAMPS.filter((x) => van >= x - 3).length;

/** `v` kept between `a` and `b`, with a soft start and a soft stop over `soft` metres. */
export function between(v: number, a: number, b: number, soft = 2) {
  const ease = (d: number) => (d <= -soft ? 0 : d >= soft ? d : (d + soft) ** 2 / (4 * soft));
  return a + ease(v - a) - ease(v - b);
}

/**
 * The picture at a moment of the scroll (0 to 1), for a picture `width` metres wide: once a company is taken its van comes in, the camera
 * follows it from the shop to the house, it goes out on the other side.
 */
export function pictureAt(scroll: number, width: number) {
  const progress = (scroll - PICK) / (1 - PICK);
  const from = STOPS.shop - width / 2 - OUT;
  const to = STOPS.house + width / 2 + OUT;
  const van = from + Math.min(1, Math.max(0, progress)) * (to - from);
  return { van, camera: between(van, STOPS.shop, STOPS.house) };
}
