// ADM-11 « Règles automatiques » — the monthly export follows `admin.safety.write` (run of 22/12, SAF-011: the button was
// offered to every role and answered « accès refusé »).
import { getMessages } from '@djaber/shared';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MessagesProvider } from '@/lib/i18n';
import { ComplianceExport } from './sheets';

// the unit tests compile JSX with the classic runtime (node environment)
(globalThis as { React?: unknown }).React = React;

const render = (canWrite: boolean) =>
  renderToStaticMarkup(
    <MessagesProvider locale="fr" messages={getMessages('fr')}>
      <ComplianceExport canWrite={canWrite} />
    </MessagesProvider>,
  );

describe('ComplianceExport', () => {
  it('a role that may write (moderator, super admin) gets the month and « Exporter »', () => {
    const html = render(true);
    expect(html).toContain('data-testid="safety-export"');
    expect(html).toContain('type="month"');
    expect(html).toContain('Export mensuel pour les stores');
  });
  it('a role that only reads (support, finance, lecture) sees nothing of it', () => {
    expect(render(false)).toBe('');
  });
});
