// Vitrine, delivery section (docs/specs/15-vitrine.md §4): the example order, the prices and the timeline of the scene.
// No React here. Same rules as the app: the price is the one of the merchant's grid (DLV-01), the amount to collect is
// the article plus the delivery (04 §4), it is collected when the parcel is delivered (04 §1.4).
import { ALGER, AT_GHARDAIA, AT_IN_SALAH, TAMANRASSET } from './algeria';

/** Home and stop-desk price of a few wilayas, in dinars: the default grid of a new shop (packages/db `DEFAULT_FEES`). */
export const FEES = [
  { id: 'alger', wilaya: ALGER, home: 400, desk: 250 },
  { id: 'oran', wilaya: 31, home: 600, desk: 400 },
  { id: 'constantine', wilaya: 25, home: 700, desk: 450 },
  { id: 'bechar', wilaya: 8, home: 1100, desk: 700 },
  { id: 'tamanrasset', wilaya: TAMANRASSET, home: 1400, desk: 900 },
] as const;
export const WILAYA_TOTAL = 69;
export const FREE_FROM = 10000;

const item = 6200;
const delivery = FEES.at(-1)!.home;
export const ORDER = { number: 'CMD-1057', item, delivery, total: item + delivery } as const;

export const PHOTOS = ['pack', 'blank', 'label', 'van', 'door'] as const;
export type Photo = (typeof PHOTOS)[number];
/**
 * `say`: the sentence of the step (catalogue key) · `photo`: the picture shown · `road`: part of the road covered ·
 * `tracked`: how many lines of the customer's tracking page are written · `ms`: how long the step stays.
 */
export type Step = { say: string; photo: Photo; road: number; tracked: number; ms: number };
export const STEPS: readonly Step[] = [
  { say: 'call', photo: 'pack', road: 0, tracked: 0, ms: 2100 },
  { say: 'confirmed', photo: 'pack', road: 0, tracked: 0, ms: 1700 },
  { say: 'prices', photo: 'blank', road: 0, tracked: 0, ms: 2700 },
  { say: 'price', photo: 'blank', road: 0, tracked: 0, ms: 2100 },
  { say: 'label', photo: 'label', road: 0, tracked: 1, ms: 2500 },
  { say: 'pickedUp', photo: 'van', road: AT_GHARDAIA, tracked: 2, ms: 2300 },
  { say: 'transit', photo: 'van', road: AT_IN_SALAH, tracked: 3, ms: 2300 },
  { say: 'out', photo: 'van', road: 1, tracked: 4, ms: 2200 },
  { say: 'delivered', photo: 'door', road: 1, tracked: 5, ms: 7000 },
];
export const DURATIONS: readonly number[] = STEPS.map((x) => x.ms);
export const LAST = STEPS.length - 1;
export const at = (say: string) => STEPS.findIndex((x) => x.say === say);

/** Lines of the public tracking page `/s/:code`, in order (PUB-08; same steps as `parcelSteps`). */
export const TRACKING = ['sent', 'pickedUp', 'transit', 'out', 'delivered'] as const;

/** What is known of the order at a step: a value is written once it is decided. */
export const orderAt = (step: number) => ({
  confirmed: step >= at('confirmed'),
  delivery: step >= at('price') ? ORDER.delivery : null,
  total: step >= at('price') ? ORDER.total : null,
  collected: step >= at('delivered'),
});
