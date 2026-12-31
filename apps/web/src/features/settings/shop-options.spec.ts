// Settings › « Options de la boutique » (03 §20 SET, owner decision 21/12/2026): what is unsaved, what is sent, which
// choice carries « Par défaut », and every option / choice has its texts in the three languages.
import { DEFAULT_SHOP_OPTIONS, getMessages, isAnnouncementLink, SHOP_OPTION_CHOICES, SHOP_OPTION_KEYS, SHOP_OPTION_SECTIONS, ShopOptionsPatchSchema, type ShopOptions } from '@djaber/shared';
import { describe, expect, it } from 'vitest';
import { makeT } from '@/lib/format-message';
import { SETTINGS_NAV } from './nav';
import { cartRemindersNote, reminderTextDirty, changedOptions, hasUnsavedOptions, isDefaultChoice, OPTION_TEXT_PARAMS, optionKeys, optionsPatchBody, shownOptions } from './shop-options';

const saved: ShopOptions = { ...DEFAULT_SHOP_OPTIONS };

describe('shop options — unsaved changes', () => {
  it('nothing chosen: the screen shows the saved options and nothing is unsaved', () => {
    expect(shownOptions(saved, {})).toEqual(saved);
    expect(changedOptions(saved, {})).toEqual({});
    expect(hasUnsavedOptions(saved, {})).toBe(false);
    expect(optionsPatchBody(saved, {}, 7)).toBeNull();
  });

  it('a choice shows at once and is the only key sent, with the version', () => {
    const draft = { shippedWhen: 'picked_up' } as const;
    expect(shownOptions(saved, draft)).toEqual({ ...saved, shippedWhen: 'picked_up' });
    expect(hasUnsavedOptions(saved, draft)).toBe(true);
    expect(optionsPatchBody(saved, draft, 7)).toEqual({ options: { shippedWhen: 'picked_up' }, version: 7 });
  });

  it('several choices: every changed key, no other', () => {
    const draft = { reservedStockRemoval: 'refuse', suggestionCount: 'per_day', packOffer: 'per_order' } as const;
    expect(optionsPatchBody(saved, draft, 3)).toEqual({ options: { reservedStockRemoval: 'refuse', suggestionCount: 'per_day', packOffer: 'per_order' }, version: 3 });
  });

  it('a choice put back to the saved value is not a change', () => {
    const draft = { delayNotice: 'off', outOfStockInList: 'mentioned' } as const;
    expect(changedOptions(saved, draft)).toEqual({ outOfStockInList: 'mentioned' });
    expect(hasUnsavedOptions(saved, { delayNotice: 'off' })).toBe(false);
    expect(optionsPatchBody(saved, { delayNotice: 'off' }, 1)).toBeNull();
  });

  it('a choice someone else saved in the meantime is no longer unsaved; the other unsaved choices stay', () => {
    const draft = { autoSendScope: 'all_confirmed', delayNotice: 'on' } as const;
    const fresh: ShopOptions = { ...saved, autoSendScope: 'all_confirmed' };
    expect(changedOptions(fresh, draft)).toEqual({ delayNotice: 'on' });
    expect(shownOptions(fresh, draft)).toEqual({ ...saved, autoSendScope: 'all_confirmed', delayNotice: 'on' });
  });

  it('the saved options are never modified', () => {
    const before = { ...saved };
    shownOptions(saved, { delayNotice: 'on' });
    changedOptions(saved, { delayNotice: 'on' });
    expect(saved).toEqual(before);
  });

  it('the body is accepted by the rule of `PATCH /workspace { options }`', () => {
    for (const key of SHOP_OPTION_KEYS)
      for (const choice of SHOP_OPTION_CHOICES[key]) {
        const body = optionsPatchBody(saved, { [key]: choice }, 1);
        if (isDefaultChoice(key, choice)) expect(body).toBeNull();
        else expect(ShopOptionsPatchSchema.safeParse(body?.options).success).toBe(true);
      }
  });

  it('« Écraser » without a fresh version sends the same keys with no version (the last save wins)', () => {
    expect(optionsPatchBody(saved, { packOffer: 'per_order' }, undefined)).toEqual({ options: { packOffer: 'per_order' }, version: undefined });
  });
});

describe('shop options — « Par défaut »', () => {
  it('the first choice of each option, and only that one', () => {
    for (const key of SHOP_OPTION_KEYS) {
      const [first, ...others] = SHOP_OPTION_CHOICES[key];
      expect(isDefaultChoice(key, first)).toBe(true);
      for (const o of others) expect(isDefaultChoice(key, o)).toBe(false);
    }
  });
});

describe('shop options — the screen lists every option once, with its texts', () => {
  it('the three sections hold every option exactly once', () => {
    expect(SHOP_OPTION_SECTIONS.map((s) => s.section)).toEqual(['stock', 'orders', 'ai']);
    expect(SHOP_OPTION_SECTIONS.flatMap((s) => s.keys).sort()).toEqual([...SHOP_OPTION_KEYS].sort());
  });

  it.each(['fr', 'ar', 'en'] as const)('%s: section titles, option titles, one label and one description per choice', (locale) => {
    const messages = getMessages(locale);
    const t = makeT(locale, messages);
    const texts: string[] = [];
    for (const key of ['nav.settings.options', 'settings.options.title', 'settings.options.description', 'settings.options.default', 'settings.options.saved']) expect(t.has(key), key).toBe(true);
    for (const { section, keys } of SHOP_OPTION_SECTIONS) {
      expect(t.has(optionKeys.section(section)), section).toBe(true);
      for (const key of keys) {
        const params = OPTION_TEXT_PARAMS[key];
        expect(t.has(optionKeys.title(key)), key).toBe(true);
        texts.push(t(optionKeys.title(key), params));
        if (t.has(optionKeys.help(key))) texts.push(t(optionKeys.help(key), params));
        for (const choice of SHOP_OPTION_CHOICES[key]) {
          expect(t.has(optionKeys.choiceLabel(key, choice)), `${key}.${choice}`).toBe(true);
          expect(t.has(optionKeys.choiceDescription(key, choice)), `${key}.${choice}`).toBe(true);
          texts.push(t(optionKeys.choiceLabel(key, choice), params), t(optionKeys.choiceDescription(key, choice), params));
        }
      }
    }
    // no value left unfilled, no key shown as text
    for (const text of texts) {
      expect(text).not.toMatch(/[{}]/);
      expect(text).not.toMatch(/^settings\.options\./);
      expect(text.trim()).not.toBe('');
    }
  });

  it('the figures of the texts come from the rules (6 h of silence, 24 h for « Par jour »)', () => {
    const fr = makeT('fr', getMessages('fr'));
    expect(fr(optionKeys.choiceDescription('unfinishedOrderRows', 'per_request'), OPTION_TEXT_PARAMS.unfinishedOrderRows)).toContain('après 6 h de silence');
    expect(fr(optionKeys.choiceDescription('suggestionCount', 'per_day'), OPTION_TEXT_PARAMS.suggestionCount)).toBe('Le compteur repart à zéro après 24 heures.');
    const ar = makeT('ar', getMessages('ar'));
    expect(ar(optionKeys.choiceDescription('unfinishedOrderRows', 'per_request'), OPTION_TEXT_PARAMS.unfinishedOrderRows)).toContain('6 ساعات');
    expect(ar(optionKeys.choiceDescription('suggestionCount', 'per_day'), OPTION_TEXT_PARAMS.suggestionCount)).toContain('24 ساعةً');
    const en = makeT('en', getMessages('en'));
    expect(en(optionKeys.choiceDescription('unfinishedOrderRows', 'per_request'), OPTION_TEXT_PARAMS.unfinishedOrderRows)).toContain('after 6 hours of silence');
    expect(en(optionKeys.choiceDescription('suggestionCount', 'per_day'), OPTION_TEXT_PARAMS.suggestionCount)).toBe('The count restarts after 24 hours.');
  });
});

describe('shop options — entry of the settings menu', () => {
  it('right after « Mode stock », with the same permission, and an announcement may link to it', () => {
    const i = SETTINGS_NAV.findIndex((n) => n.href === '/settings/stock-mode');
    expect(SETTINGS_NAV[i + 1]).toEqual({ key: 'nav.settings.options', href: '/settings/options', permission: SETTINGS_NAV[i]!.permission });
    expect(isAnnouncementLink('/settings/options')).toBe(true);
  });
});

describe('shop options — « Relances d\'un client silencieux » (PV-01 D4, owner decision 24/12/2026)', () => {
  it('is off by default and offers none, 1, 2 or 3', () => {
    expect(SHOP_OPTION_CHOICES.cartReminders).toEqual(['off', 'one', 'two', 'three']);
    expect(DEFAULT_SHOP_OPTIONS.cartReminders).toBe('off');
    expect(isDefaultChoice('cartReminders', 'off')).toBe(true);
  });
  it('PV-DJABER-04 point 7: says the platform rule, and when the shop’s own text is used', () => {
    expect(cartRemindersNote(undefined)).toBeNull();
    expect(cartRemindersNote({ enabled: true, sender: 'platform' })).toEqual({ key: 'settings.options.cartReminders.rule.platform', tone: 'muted', text: true });
    expect(cartRemindersNote({ enabled: true, sender: 'ai' })).toEqual({ key: 'settings.options.cartReminders.rule.ai', tone: 'muted', text: false });
    expect(cartRemindersNote({ enabled: false, sender: 'platform' })).toEqual({ key: 'settings.options.cartReminders.rule.off', tone: 'warning', text: false });
  });
  it('the text is unsaved when any language differs from the saved one', () => {
    const saved = { fr: 'Bonjour', ar: '', en: '' };
    expect(reminderTextDirty(saved, { ...saved })).toBe(false);
    expect(reminderTextDirty(saved, { ...saved, ar: 'مرحبا' })).toBe(true);
  });
  it('the texts give the hours and the platform rule in the three languages', () => {
    for (const locale of ['fr', 'ar', 'en'] as const) {
      const t = makeT(locale, getMessages(locale));
      for (const choice of SHOP_OPTION_CHOICES.cartReminders) {
        const text = t(optionKeys.choiceDescription('cartReminders', choice), OPTION_TEXT_PARAMS.cartReminders);
        expect(text).not.toMatch(/[{}]|^settings\./);
      }
      for (const k of ['rule.platform', 'rule.ai', 'rule.off', 'text.title', 'text.help', 'text.empty']) expect(t(`settings.options.cartReminders.${k}`)).not.toMatch(/[{}#]|^settings\./);
    }
    const fr = makeT('fr', getMessages('fr'));
    expect(fr(optionKeys.choiceDescription('cartReminders', 'three'), OPTION_TEXT_PARAMS.cartReminders)).toBe('Après 1 h, après 6 h, puis une dernière vers 23 h, juste avant la fin des 24 h.');
    expect(fr('settings.options.cartReminders.rule.platform')).toBe('Les relances envoient votre texte ci-dessous (vide : le texte de Djaber). Elles ne consomment pas de crédits.');
  });
});
