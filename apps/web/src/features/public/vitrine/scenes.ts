// Vitrine, section 1 (docs/specs/15-vitrine.md §2): the two example conversations of the hero and their timeline.
// No React here. The conversation texts are catalogue keys (`public.hero.scene.*`), the same in the three interface
// languages: they show what a customer really writes (Darija in Arabic script, Arabizi mixed with French).
export type SceneId = 'fashion' | 'beauty';
export type Platform = 'messenger' | 'instagram';
export type OrderStatus = 'new' | 'confirmed' | 'shipped' | 'delivered';
export type ClientId = 'amina' | 'yasmine' | 'karim' | 'sofiane' | 'lina' | 'walid' | 'meriem';
export type OrderRow = { number: string; client: ClientId; total: number; status: OrderStatus };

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
  order: OrderRow;
  /** figures of the dashboard before the order */
  today: number;
  toConfirm: number;
  stock: number;
};
export const SCENES: readonly Scene[] = [
  { id: 'fashion', platform: 'messenger', lang: 'ar', order: { number: 'CMD-1042', client: 'amina', total: 4850, status: 'new' }, today: 8, toConfirm: 2, stock: 6 },
  { id: 'beauty', platform: 'instagram', lang: 'fr', order: { number: 'CMD-1042', client: 'yasmine', total: 3300, status: 'new' }, today: 14, toConfirm: 3, stock: 21 },
];
/** Orders already in the list before the scene starts. */
export const PAST_ORDERS: readonly OrderRow[] = [
  { number: 'CMD-1041', client: 'karim', total: 6200, status: 'confirmed' },
  { number: 'CMD-1040', client: 'sofiane', total: 3100, status: 'shipped' },
  { number: 'CMD-1039', client: 'lina', total: 9800, status: 'delivered' },
  { number: 'CMD-1038', client: 'walid', total: 2700, status: 'delivered' },
  { number: 'CMD-1037', client: 'meriem', total: 5400, status: 'shipped' },
];

/** `ai`: what the logo between the chat and the dashboard says. `ms`: how long the step stays. */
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

export type Position = { scene: number; step: number };
/** The step after this one; after the last step, the first step of the next scene. */
export const nextPosition = ({ scene, step }: Position): Position => (step < LAST_STEP ? { scene, step: step + 1 } : { scene: (scene + 1) % SCENES.length, step: 0 });

/** What the dashboard shows: the order adds one to the day and to « À confirmer » (an AI order is `new`, ORD-02) and takes one piece from the stock. */
export function dashboardAt(scene: Scene, step: Step) {
  const n = step.ordered ? 1 : 0;
  return {
    today: scene.today + n,
    toConfirm: scene.toConfirm + n,
    stock: scene.stock - n,
    orders: step.ordered ? [scene.order, ...PAST_ORDERS] : [...PAST_ORDERS],
  };
}
