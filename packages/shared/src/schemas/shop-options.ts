// Shop options (owner decision of 21/12/2026, 03 §20 SET « Options de la boutique »): where shops may reasonably want a
// different behaviour, the shop chooses. One JSON object on `Workspace.options`; a key that was never saved reads as its
// default. The default is the corrected behaviour for the four rows the client reported as faults (45, 86, 88, 95) and
// the behaviour of before 21/12 for every other option.
import { z } from 'zod';

/** Every option with its choices. The FIRST choice of each list is the default. */
export const SHOP_OPTION_CHOICES = {
  /** A manual stock exit that takes units held by open orders (client row 95): ask « Forcer », refuse, or accept as before. */
  reservedStockRemoval: ['warn', 'refuse', 'allow'],
  /** « Commandes non finalisées » (client row 88): one row per request of the customer, or one row per conversation as before. */
  unfinishedOrderRows: ['per_request', 'per_conversation'],
  /** The sentence « une partie de la commande peut prendre plus de temps » in the AI's recap and confirmation (client row 45). */
  delayNotice: ['off', 'on'],
  /** How the AI counts its 3 product suggestions (client row 86): per order, per day, or for the whole conversation as before. */
  suggestionCount: ['per_order', 'per_day', 'per_conversation'],
  /** The pack offer at the recap: once per draft order (as before: it may come back after 2 h), or once until an order is placed. */
  packOffer: ['per_draft', 'per_order'],
  /** Out-of-stock products when the AI lists the catalogue: left out (as before), or listed with « en rupture ». */
  outOfStockInList: ['hidden', 'mentioned'],
  /** When an order becomes « Expédiée » and the customer is told « en route »: at parcel creation (as before) or at courier pickup. */
  shippedWhen: ['parcel_created', 'picked_up'],
  /** « Envoi automatique »: only the « Confirmer » action (as before), or every order that reaches « Confirmée » / « En préparation ». */
  autoSendScope: ['confirm_action', 'all_confirmed'],
  /**
   * PV-DJABER-03 D6 / D9 (owner decision 22/12/2026): does the AI ask the customer which delivery company they prefer? For an
   * order delivered to an office only (the default — a home delivery then takes the cheapest company), never, or for every order.
   */
  courierQuestion: ['office', 'off', 'always'],
  /**
   * PV-DJABER-01 D4 (owner decision 24/12/2026): the reminders sent to a customer who received the recap of an order and went
   * silent — none (the default: nothing is sent until the shop chooses), or 1, 2 or 3 per silence, all inside the 24 h during
   * which Meta lets the page write (`CART_REMINDER_HOURS`). The platform turns them off for every shop or chooses who writes
   * them (PV-DJABER-04 point 7, `cart_reminders` setting); the shop's own text is `Workspace.cartReminderText`.
   */
  cartReminders: ['off', 'one', 'two', 'three'],
} as const;

export type ShopOptionKey = keyof typeof SHOP_OPTION_CHOICES;
export type ShopOptions = { [K in ShopOptionKey]: (typeof SHOP_OPTION_CHOICES)[K][number] };

export const SHOP_OPTION_KEYS = Object.keys(SHOP_OPTION_CHOICES) as ShopOptionKey[];

export const DEFAULT_SHOP_OPTIONS = Object.fromEntries(SHOP_OPTION_KEYS.map((k) => [k, SHOP_OPTION_CHOICES[k][0]])) as ShopOptions;

/** The options as the settings screen groups them. */
export const SHOP_OPTION_SECTIONS: { section: 'stock' | 'orders' | 'ai'; keys: ShopOptionKey[] }[] = [
  { section: 'stock', keys: ['reservedStockRemoval'] },
  { section: 'orders', keys: ['unfinishedOrderRows', 'shippedWhen', 'autoSendScope'] },
  { section: 'ai', keys: ['delayNotice', 'suggestionCount', 'packOffer', 'outOfStockInList', 'courierQuestion', 'cartReminders'] },
];

const choice = <K extends ShopOptionKey>(k: K) => z.enum(SHOP_OPTION_CHOICES[k] as unknown as [string, ...string[]], { errorMap: () => ({ message: 'validation.invalid' }) });

/** `PATCH /workspace { options }`: any subset of the options; an unknown key or an unknown choice is a field error. */
export const ShopOptionsPatchSchema = z
  .object(Object.fromEntries(SHOP_OPTION_KEYS.map((k) => [k, choice(k).optional()])) as { [K in ShopOptionKey]: z.ZodOptional<z.ZodEnum<[string, ...string[]]>> })
  .strict();
export type ShopOptionsPatch = Partial<ShopOptions>;

/** The stored `Workspace.options` JSON completed with the defaults; a value that is not one of the choices reads as the default. */
export const completeShopOptions = (stored: unknown): ShopOptions => {
  const s = (stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_SHOP_OPTIONS } as Record<ShopOptionKey, string>;
  for (const k of SHOP_OPTION_KEYS) {
    const v = s[k];
    if (typeof v === 'string' && (SHOP_OPTION_CHOICES[k] as readonly string[]).includes(v)) out[k] = v;
  }
  return out as ShopOptions;
};

/** `cartReminders`: how many reminders a silence of the customer gets. */
export const CART_REMINDER_COUNT: Record<ShopOptions['cartReminders'], number> = { off: 0, one: 1, two: 2, three: 3 };
/**
 * When each reminder leaves, in hours after the customer's last message: the first after 1 h, the last between 22 h 30 and
 * 23 h 30 (Meta closes the conversation at 24 h and the page's own messages do not reopen it), the one in between after 6 h.
 * One reminder = the first; two = the first and the last; three = the three.
 */
export const CART_REMINDER_HOURS = { first: 1, middle: 6, last: 23 } as const;
/** `unfinishedOrderRows: 'per_request'`: after this silence of the customer, their next request opens a new row. */
export const UNFINISHED_ORDER_NEW_REQUEST_HOURS = 6;
/** `suggestionCount: 'per_day'`: the rolling window, in hours. */
export const SUGGESTION_DAY_WINDOW_HOURS = 24;

/**
 * PV-DJABER-04 point 7: the shop's own text of the reminders (one text for the first, the middle and the last one), per language.
 * `PUT /workspace/cart-reminder-text`; an empty language ⇒ the platform text in that language. `{shop}` is the only variable.
 */
export const CART_REMINDER_TEXT_MAX = 1000;
const reminderText = z.string({ invalid_type_error: 'validation.invalid' }).max(CART_REMINDER_TEXT_MAX, 'validation.length');
export const CartReminderTextSchema = z.object({ fr: reminderText, ar: reminderText, en: reminderText }).strict();
export type CartReminderText = z.infer<typeof CartReminderTextSchema>;
/** The stored JSON read back: every language a string (missing or not a string ⇒ '', a text over the limit cut to it). */
export const cartReminderTextOf = (stored: unknown): CartReminderText => {
  const v = (stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}) as Record<string, unknown>;
  const one = (l: 'fr' | 'ar' | 'en') => (typeof v[l] === 'string' ? (v[l] as string).slice(0, CART_REMINDER_TEXT_MAX) : '');
  return { fr: one('fr'), ar: one('ar'), en: one('en') };
};
