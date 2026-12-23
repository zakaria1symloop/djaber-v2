// Vitrine, delivery section (docs/specs/15-vitrine.md §4): a van drives from the shop in Algiers to the customer's house in
// Tamanrasset while the visitor scrolls. Everything here is in metres along the road. No React.
/** What stands along the road, and where. */
export const STOPS = { shop: 0, departure: 11.5, prices: 19.5, warning: 27.5, tracking: 35.5, house: 45 } as const;
/** From the middle of the van to the side of the picture: at the start its front is already in, at the end it is gone. */
export const START = 2;
export const END = 3.6;
/** Place of the parcel, in front of the shop and in front of the door. */
export const PARCEL = { shop: STOPS.shop + 0.92, house: STOPS.house + 0.19 } as const;

/** Prices of the road sign, in dinars: the default grid of a new shop, home delivery (packages/db `DEFAULT_FEES`). */
export const PRICES = [
  { id: 'alger', wilaya: 16, home: 400 },
  { id: 'oran', wilaya: 31, home: 600 },
  { id: 'constantine', wilaya: 25, home: 700 },
  { id: 'tamanrasset', wilaya: 11, home: 1400 },
] as const;
/** The bag of the example (6 200 DA) and its delivery to Tamanrasset, paid at the door. */
export const COLLECTED = 6200 + PRICES[3].home;
/** Steps of the public tracking page `/s/:code` (PUB-08); the third one is where the parcel is when the van passes the sign. */
export const TRACKING = ['sent', 'pickedUp', 'transit', 'out', 'delivered'] as const;
export const TRACKED = 2;

/** `v` kept between `a` and `b`, with a soft start and a soft stop over `soft` metres. */
export function between(v: number, a: number, b: number, soft = 2) {
  const ease = (d: number) => (d <= -soft ? 0 : d >= soft ? d : (d + soft) ** 2 / (4 * soft));
  return a + ease(v - a) - ease(v - b);
}

/**
 * The picture at a moment of the scroll (0 to 1), for a frame `width` metres wide. The van comes to the shop, the camera
 * follows it on the road; it drives to the house and leaves the frame: `camera` is the middle of
 * the picture, `van` the middle of the van. The parcel is loaded, then left at the door, while the van hides it.
 */
export function pictureAt(progress: number, width: number) {
  const from = STOPS.shop - width / 2 - START;
  const to = STOPS.house + width / 2 + END;
  const van = from + Math.min(1, Math.max(0, progress)) * (to - from);
  return { van, camera: between(van, STOPS.shop, STOPS.house), atShop: van < PARCEL.shop, atHouse: van > PARCEL.house };
}
