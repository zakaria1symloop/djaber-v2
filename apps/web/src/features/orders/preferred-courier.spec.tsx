// PV-DJABER-03 D6 / D9 — « Société de livraison souhaitée »: what the team can pick, who named the recorded company, and the reminder
// of « Envoyer au transporteur » (information only: it selects nothing).
import { getMessages } from '@djaber/shared';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MessagesProvider } from '@/lib/i18n';
import { PreferredCourierNote, PreferredCourierSelect, preferredCourierOptions, preferredCourierShown } from './preferred-courier';

// the unit tests compile JSX with the classic runtime (node environment)
(globalThis as { React?: unknown }).React = React;

const couriers = [
  { id: 'zr', displayName: 'ZR Express', isActive: true },
  { id: 'yal', displayName: 'Yalidine', isActive: true },
  { id: 'old', displayName: 'Ancien compte', isActive: false },
];
const render = (locale: 'fr' | 'ar' | 'en', node: React.ReactNode) => renderToStaticMarkup(<MessagesProvider locale={locale} messages={getMessages(locale)}>{node}</MessagesProvider>);

describe('the companies the team may pick', () => {
  it('the active courier accounts by their displayed name; a recorded company whose account was switched off stays listed', () => {
    expect(preferredCourierOptions(couriers, null)).toEqual([{ id: 'zr', name: 'ZR Express' }, { id: 'yal', name: 'Yalidine' }]);
    expect(preferredCourierOptions(couriers, { id: 'old', displayName: 'Ancien compte', by: 'customer' }).map((c) => c.id)).toEqual(['zr', 'yal', 'old']);
    expect(preferredCourierOptions(undefined, null)).toEqual([]);
  });
  it('shown when there is a choice (two companies) or a company already recorded', () => {
    expect(preferredCourierShown(preferredCourierOptions(couriers, null), null)).toBe(true);
    expect(preferredCourierShown([{ id: 'zr', name: 'ZR Express' }], null)).toBe(false);
    expect(preferredCourierShown([{ id: 'zr', name: 'ZR Express' }], { id: 'zr', displayName: 'ZR Express', by: 'cheapest' })).toBe(true);
    expect(preferredCourierShown([], null)).toBe(false);
  });
  it('the select offers « no preference » first, then the companies; the recorded one is selected', () => {
    const html = render('fr', <PreferredCourierSelect id="x" value="yal" onChange={() => undefined} options={preferredCourierOptions(couriers, null)} />);
    expect((html.match(/<option[^>]*>[^<]*/g) ?? []).map((o) => o.replace(/<option[^>]*>/, ''))).toEqual(['Aucune préférence', 'ZR Express', 'Yalidine']);
    expect(html).toMatch(/<option value="yal" selected="">Yalidine/);
  });
});

describe('the reminder of « Envoyer au transporteur »', () => {
  it.each([
    ['fr', 'customer', 'Société souhaitée : Yalidine · choisie par le client. C&#x27;est une information : choisissez le transporteur que vous voulez.'],
    ['fr', 'merchant', 'Yalidine · choisie par vous'],
    ['fr', 'cheapest', 'Yalidine · la moins chère pour cette livraison'],
    ['en', 'customer', 'Preferred company: Yalidine · chosen by the customer. This is a note only: choose the courier you want.'],
    ['ar', 'cheapest', 'Yalidine · الأقل سعراً لهذا التوصيل'],
  ] as const)('%s / %s: names the company and who chose it', (locale, by, text) => {
    const html = render(locale, <PreferredCourierNote order={{ preferredCourier: { id: 'yal', displayName: 'Yalidine', by } }} />);
    expect(html).toContain(text);
    expect(html).not.toMatch(/orders\.preferredCourier\.|[{}]/);
  });
  it('nothing when no company is recorded', () => {
    expect(render('fr', <PreferredCourierNote order={{ preferredCourier: null }} />)).toBe('');
  });
});
