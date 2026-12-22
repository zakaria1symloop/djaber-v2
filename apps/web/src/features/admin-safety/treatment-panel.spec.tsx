// ADM-11 — two moderators on one report (12 « Modifié par quelqu'un d'autre », run of 22/12 SAF-010): the refusal and the
// note typed stay under the colleague's decision; and the address of the audited viewer of a reported conversation.
import { getMessages } from '@djaber/shared';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MessagesProvider } from '@/lib/i18n';
import { LostDecision, reportConversationHref } from './treatment-panel';

// the unit tests compile JSX with the classic runtime (node environment)
(globalThis as { React?: unknown }).React = React;

const render = (error: string | null, note: string) =>
  renderToStaticMarkup(
    <MessagesProvider locale="fr" messages={getMessages('fr')}>
      <LostDecision error={error} note={note} />
    </MessagesProvider>,
  );

describe('LostDecision', () => {
  it('the refusal is said in an alert and the note typed is kept, read-only', () => {
    const html = render('Un autre modérateur vient de traiter ce signalement.', 'Menaces répétées, je propose la liste noire.');
    expect(html).toContain('role="alert"');
    expect(html).toContain('Un autre modérateur vient de traiter ce signalement.');
    expect(html).toContain('data-testid="report-note-kept"');
    expect(html).toContain('Menaces répétées, je propose la liste noire.');
    expect(html).toMatch(/<textarea[^>]*readOnly|<textarea[^>]*readonly/i);
  });
  it('a note typed before a colleague decided is kept even when this moderator clicked nothing', () => {
    const html = render(null, 'Brouillon de note');
    expect(html).not.toContain('role="alert"');
    expect(html).toContain('Brouillon de note');
  });
  it('nothing after one\'s own decision (no refusal, note sent and emptied)', () => {
    expect(render(null, '')).toBe('');
    expect(render(null, '   ')).toBe('');
  });
});

describe('reportConversationHref', () => {
  it('a report with a conversation leads to its read-only viewer', () => {
    expect(reportConversationHref({ target: { kind: 'customer', id: 'c1', label: 'Karim B.', meta: { phone: '06•• •• •• 44', conversationId: 'abc' } } })).toBe('/admin/viewers/conversations/abc');
  });
  it('a report about a shop or a product has none', () => {
    expect(reportConversationHref({ target: { kind: 'workspace', id: 'w1', label: 'Boutique' } })).toBeNull();
    expect(reportConversationHref({ target: { kind: 'product', id: 'p1', label: 'Robe', meta: { workspace: 'Boutique' } } })).toBeNull();
  });
});
