// Settings › « Options de la boutique » (03 §20 SET, owner decision 21/12/2026): what one option renders — a radio group
// with its title, the optional help line, one radio per choice and the « Par défaut » tag on the default choice only.
import { DEFAULT_SHOP_OPTIONS, getMessages, SHOP_OPTION_CHOICES, SHOP_OPTION_KEYS, type ShopOptionKey } from '@djaber/shared';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MessagesProvider } from '@/lib/i18n';
import { ShopOptionField } from './shop-option-field';

// the unit tests compile JSX with the classic runtime (node environment)
(globalThis as { React?: unknown }).React = React;

const render = (locale: 'fr' | 'ar' | 'en', name: ShopOptionKey, value: string, disabled = false) =>
  renderToStaticMarkup(
    <MessagesProvider locale={locale} messages={getMessages(locale)}>
      <ShopOptionField name={name} value={value} disabled={disabled} onChange={() => undefined} />
    </MessagesProvider>,
  );
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;
/** The values of the checked radios (attribute order is React's). */
const checked = (html: string) => (html.match(/<input[^>]*>/g) ?? []).filter((i) => i.includes(' checked=""')).map((i) => /value="([^"]+)"/.exec(i)?.[1]);
const TAG = { fr: 'Par défaut', ar: 'افتراضي', en: 'Default' } as const;
const WITH_HELP: ShopOptionKey[] = ['reservedStockRemoval', 'autoSendScope', 'delayNotice', 'suggestionCount', 'courierQuestion', 'cartReminders'];

describe('ShopOptionField', () => {
  it.each(['fr', 'ar', 'en'] as const)('%s: every option is one group — a legend, one radio per choice, the saved one checked, one « Par défaut »', (locale) => {
    for (const name of SHOP_OPTION_KEYS) {
      const html = render(locale, name, DEFAULT_SHOP_OPTIONS[name]);
      expect(count(html, /<fieldset/g), name).toBe(1);
      expect(count(html, /<legend/g), name).toBe(1);
      expect(count(html, /type="radio"/g), name).toBe(SHOP_OPTION_CHOICES[name].length);
      expect(count(html, new RegExp(`name="option-${name}"`, 'g')), name).toBe(SHOP_OPTION_CHOICES[name].length);
      expect(count(html, new RegExp(`>${TAG[locale]}<`, 'g')), name).toBe(1);
      // the saved choice is the checked radio; every radio is named by its label and described by its sentence
      expect(checked(html), name).toEqual([DEFAULT_SHOP_OPTIONS[name]]);
      for (const choice of SHOP_OPTION_CHOICES[name]) {
        expect(html).toContain(`aria-labelledby="option-${name}-${choice}-label"`);
        expect(html).toContain(`id="option-${name}-${choice}-label"`);
        expect(html).toContain(`aria-describedby="option-${name}-${choice}-description"`);
        expect(html).toContain(`id="option-${name}-${choice}-description"`);
      }
      // no key and no unfilled value on screen
      expect(html).not.toMatch(/settings\.options\./);
      expect(html).not.toMatch(/[{}]/);
    }
  });

  it('the tag stays on the default choice when another one is chosen', () => {
    const html = render('fr', 'reservedStockRemoval', 'refuse');
    expect(checked(html)).toEqual(['refuse']);
    expect(html).toMatch(/id="option-reservedStockRemoval-warn-label"[^>]*><span[^>]*>Avertir et demander de forcer<\/span><span[^>]*><span[^>]*>Par défaut<\/span><\/span><\/span>/);
    expect(html).toMatch(/id="option-reservedStockRemoval-refuse-label"[^>]*><span[^>]*>Refuser<\/span><\/span>/);
  });

  it('the help line is shown for the options that have one and describes the group', () => {
    for (const name of SHOP_OPTION_KEYS) {
      const html = render('fr', name, DEFAULT_SHOP_OPTIONS[name]);
      const described = html.includes(`<fieldset aria-describedby="option-${name}-help"`);
      expect(described, name).toBe(WITH_HELP.includes(name));
      expect(html.includes(`id="option-${name}-help"`), name).toBe(WITH_HELP.includes(name));
    }
    expect(render('fr', 'autoSendScope', 'confirm_action')).toContain('S&#x27;applique quand l&#x27;envoi automatique est activé (Livraison › Transporteurs).');
  });

  it('the figures come from the rules: 6 h of silence, 24 hours', () => {
    expect(render('fr', 'unfinishedOrderRows', 'per_request')).toContain('après 6 h de silence');
    expect(render('fr', 'suggestionCount', 'per_order')).toContain('Le compteur repart à zéro après 24 heures.');
  });

  it('a locked group (saving, read-only member) disables its radios and keeps the choice visible', () => {
    const html = render('fr', 'shippedWhen', 'picked_up', true);
    expect(html).toContain('<fieldset disabled=""');
    expect(checked(html)).toEqual(['picked_up']);
    expect(render('fr', 'shippedWhen', 'picked_up')).not.toContain('<fieldset disabled');
  });
});
