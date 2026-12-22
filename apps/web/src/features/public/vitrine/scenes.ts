// Vitrine, section 1 (docs/specs/15-vitrine.md §2): the two example conversations of the hero and their timeline.
// No React here. The conversation texts are catalogue keys (`public.hero.scene.*`), the same in the three interface
// languages: they show what a customer really writes (Darija in Arabic script, Arabizi mixed with French).
export type SceneId = 'fashion' | 'beauty';
export type Platform = 'messenger' | 'instagram';

export type ChatLine = { id: 'm1' | 'm2' | 'm3' | 'recap' | 'm5' | 'm6'; from: 'customer' | 'ai'; photo?: true };
/** Same six lines in both scenes: price question on a photo, answer, details, recap, yes, order number. */
export const LINES: readonly ChatLine[] = [
  { id: 'm1', from: 'customer', photo: true },
  { id: 'm2', from: 'ai' },
  { id: 'm3', from: 'customer' },
  { id: 'recap', from: 'ai' },
  { id: 'm5', from: 'customer' },
  { id: 'm6', from: 'ai' },
];

export type Scene = {
  id: SceneId;
  platform: Platform;
  /** language of the conversation, for fonts, direction and screen readers */
  lang: 'ar' | 'fr';
  number: string;
  /** DZD: article, delivery; the total is their sum */
  item: number;
  delivery: number;
  phone: string;
  /** figures of the shop before the order */
  today: number;
  toConfirm: number;
  stock: number;
};
export const SCENES: readonly Scene[] = [
  { id: 'fashion', platform: 'messenger', lang: 'ar', number: 'CMD-1042', item: 4500, delivery: 350, phone: '0550 •• •• ••', today: 8, toConfirm: 2, stock: 6 },
  { id: 'beauty', platform: 'instagram', lang: 'fr', number: 'CMD-1042', item: 2900, delivery: 400, phone: '0661 •• •• ••', today: 14, toConfirm: 3, stock: 21 },
];

/** `ai`: what the header of the Djaber part says. `ms`: how long the step stays. */
export type Step = { visible: number; typing: boolean; ordered: boolean; ai: 'reads' | 'writes' | 'answers' | 'done'; ms: number };
export const STEPS: readonly Step[] = [
  { visible: 1, typing: false, ordered: false, ai: 'reads', ms: 1300 },
  { visible: 1, typing: true, ordered: false, ai: 'writes', ms: 1200 },
  { visible: 2, typing: false, ordered: false, ai: 'answers', ms: 2000 },
  { visible: 3, typing: false, ordered: false, ai: 'reads', ms: 1200 },
  { visible: 3, typing: true, ordered: false, ai: 'writes', ms: 1300 },
  { visible: 4, typing: false, ordered: false, ai: 'answers', ms: 2800 },
  { visible: 5, typing: false, ordered: false, ai: 'reads', ms: 900 },
  { visible: 5, typing: true, ordered: false, ai: 'writes', ms: 900 },
  { visible: 6, typing: false, ordered: true, ai: 'done', ms: 6500 },
];
export const LAST_STEP = STEPS.length - 1;

/** What Djaber does, in order; `at` is the step where it is done. */
export const ACTIONS = [
  { id: 'read', at: 1 },
  { id: 'stock', at: 2 },
  { id: 'details', at: 4 },
  { id: 'recap', at: 5 },
  { id: 'created', at: LAST_STEP },
] as const;

export type Position = { scene: number; step: number };
/** The step after this one; after the last step, the first step of the next scene. */
export const nextPosition = ({ scene, step }: Position): Position => (step < LAST_STEP ? { scene, step: step + 1 } : { scene: (scene + 1) % SCENES.length, step: 0 });

/**
 * The order sheet at a step. A value is written once the conversation has given it: the article when the photo is read,
 * the customer with their message, delivery and total with the recap. The order itself exists only after the customer's
 * yes: it is `new` (ORD-02), adds one to the day and to « À confirmer », and takes one piece from the stock.
 */
export function sheetAt(scene: Scene, step: number) {
  const done = (id: (typeof ACTIONS)[number]['id']) => step >= ACTIONS.find((a) => a.id === id)!.at;
  const n = done('created') ? 1 : 0;
  return {
    product: done('read'),
    customer: done('details'),
    delivery: done('recap'),
    total: done('recap') ? scene.item + scene.delivery : null,
    ordered: n === 1,
    today: scene.today + n,
    toConfirm: scene.toConfirm + n,
    stock: scene.stock - n,
  };
}
