// Settings › « Options de la boutique » (03 §20 SET, owner decision 21/12/2026) — the rules of the screen, without React.
// The options, their choices and their defaults are the shared list (`@djaber/shared` shop-options); this file only says
// what the screen shows, what is unsaved and what `PATCH /workspace { options }` receives.
import { CART_REMINDER_HOURS, DEFAULT_SHOP_OPTIONS, SUGGESTION_DAY_WINDOW_HOURS, UNFINISHED_ORDER_NEW_REQUEST_HOURS, type CartReminderText, type CartRemindersInfo, type ShopOptionKey, type ShopOptions, type ShopOptionsPatch } from '@djaber/shared';

/** The choices the merchant made on the screen and has not saved yet (kept on top of the saved options). */
export type ShopOptionsDraft = ShopOptionsPatch;

/** What the screen shows: the saved options, with the unsaved choices on top. */
export const shownOptions = (saved: ShopOptions, draft: ShopOptionsDraft): ShopOptions => ({ ...saved, ...draft });

/**
 * The unsaved choices that differ from the saved options — only these are sent. A choice put back to its saved value is
 * not a change, nor is a choice someone else saved in the meantime.
 */
export const changedOptions = (saved: ShopOptions, draft: ShopOptionsDraft): ShopOptionsPatch => {
  const out: Record<string, string> = {};
  for (const [key, choice] of Object.entries(draft)) if (choice !== undefined && choice !== saved[key as ShopOptionKey]) out[key] = choice;
  return out as ShopOptionsPatch;
};

/** Unsaved changes: the « Enregistrer » button and the leave guard follow it. */
export const hasUnsavedOptions = (saved: ShopOptions, draft: ShopOptionsDraft): boolean => Object.keys(changedOptions(saved, draft)).length > 0;

/** Body of `PATCH /workspace`: the changed keys only, with the version the screen started from; null when nothing changed. */
export const optionsPatchBody = (saved: ShopOptions, draft: ShopOptionsDraft, version: number | undefined): { options: ShopOptionsPatch; version: number | undefined } | null => {
  const options = changedOptions(saved, draft);
  return Object.keys(options).length ? { options, version } : null;
};

/** The choice that carries the « Par défaut » tag. */
export const isDefaultChoice = (key: ShopOptionKey, choice: string): boolean => DEFAULT_SHOP_OPTIONS[key] === choice;

/** Figures written in the texts of an option, taken from the rule's own constants. */
export const OPTION_TEXT_PARAMS: Partial<Record<ShopOptionKey, Record<string, number>>> = {
  unfinishedOrderRows: { hours: UNFINISHED_ORDER_NEW_REQUEST_HOURS },
  suggestionCount: { hours: SUGGESTION_DAY_WINDOW_HOURS },
  cartReminders: { ...CART_REMINDER_HOURS },
};

/**
 * « Relances d'un client silencieux » (PV-01 D4; PV-DJABER-04 point 7): the line the screen writes under the option — the
 * platform rule — and whether the shop's own text is used (`text`: the card « Texte des relances » is shown). `info` absent
 * (an API not updated yet) ⇒ nothing said, the text card shown.
 */
export const cartRemindersNote = (info: CartRemindersInfo | null | undefined): { key: string; tone: 'muted' | 'warning'; text: boolean } | null => {
  if (!info) return null;
  if (!info.enabled) return { key: 'settings.options.cartReminders.rule.off', tone: 'warning', text: false };
  return info.sender === 'ai' ? { key: 'settings.options.cartReminders.rule.ai', tone: 'muted', text: false } : { key: 'settings.options.cartReminders.rule.platform', tone: 'muted', text: true };
};

/** The shop's text as typed (each language) compared with the saved one: unsaved when any language differs. */
export const reminderTextDirty = (saved: CartReminderText, draft: CartReminderText): boolean => (['fr', 'ar', 'en'] as const).some((l) => saved[l] !== draft[l]);

/** i18n keys of the screen (catalogue `settings.options.*`). The help line of an option is optional. */
export const optionKeys = {
  section: (section: string) => `settings.options.section.${section}`,
  title: (key: ShopOptionKey) => `settings.options.${key}.title`,
  help: (key: ShopOptionKey) => `settings.options.${key}.help`,
  choiceLabel: (key: ShopOptionKey, choice: string) => `settings.options.${key}.${choice}.label`,
  choiceDescription: (key: ShopOptionKey, choice: string) => `settings.options.${key}.${choice}.description`,
};
