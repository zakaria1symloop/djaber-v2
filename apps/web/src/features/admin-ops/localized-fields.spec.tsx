// ADM-12/13/14 — a text in the three languages (`LocalizedFields`): each field stops at the maximum the server accepts
// (`ADMIN_TEXT_MAX.localized`) and the long ones show the « n / max » counter (22/12: maintenance text, incident banner
// and update message took any length, then the save was refused).
import { ADMIN_TEXT_MAX, getMessages } from '@djaber/shared';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MessagesProvider } from '@/lib/i18n';
import { LocalizedFields } from './common';

// the unit tests compile JSX with the classic runtime (node environment)
(globalThis as { React?: unknown }).React = React;

const render = (multiline: boolean, value = { fr: 'Retards sur les notifications', ar: 'تأخر الإشعارات', en: '' }) =>
  renderToStaticMarkup(
    <MessagesProvider locale="fr" messages={getMessages('fr')}>
      <LocalizedFields idPrefix="banner-text" label="Texte" value={value} onChange={() => undefined} multiline={multiline} />
    </MessagesProvider>,
  );
const MAX = ADMIN_TEXT_MAX.localized;

describe('LocalizedFields', () => {
  it('long texts: the three fields carry the server maximum and their counter', () => {
    const html = render(true);
    expect((html.match(/<textarea/g) ?? []).length).toBe(3);
    expect((html.match(new RegExp(`maxLength="${MAX}"`, 'gi')) ?? []).length).toBe(3);
    expect(html).toContain(`${'Retards sur les notifications'.length} / ${MAX}`);
    expect(html).toContain(`${'تأخر الإشعارات'.length} / ${MAX}`);
    expect(html).toContain(`0 / ${MAX}`);
    for (const l of ['fr', 'ar', 'en']) {
      expect(html).toContain(`id="banner-text-${l}-count"`);
      expect(html).toContain(`aria-describedby="banner-text-${l}-count"`);
    }
    // the counter is a number: left to right in an Arabic page too
    expect((html.match(/<bdi dir="ltr">/g) ?? []).length).toBe(3);
  });

  it('one-line texts (incident title): the maximum, no counter', () => {
    const html = render(false);
    expect((html.match(/<input/g) ?? []).length).toBe(3);
    expect((html.match(new RegExp(`maxLength="${MAX}"`, 'gi')) ?? []).length).toBe(3);
    expect(html).not.toContain('-count"');
  });

  it('the Arabic field is written right to left', () => {
    expect(render(true)).toMatch(/<textarea[^>]*id="banner-text-ar"[^>]*dir="rtl"|<textarea[^>]*dir="rtl"[^>]*id="banner-text-ar"/);
  });
});
