// Incident banner of the merchant app (03 PFS-03, D58, 12 GLOBAL « Banners », AT-OPS-03; tester point 61 of 22/12): the
// text `GET /status` gives is shown in the banner stack, in the user's language, with the link to the status page; hidden
// by the platform ⇒ nothing.
import { getMessages } from '@djaber/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BannerStack, type ShellBanner } from '@/components/shell/banner-stack';
import { MessagesProvider } from '@/lib/i18n';
import { statusKey, type StatusPage } from './api';
import { useIncidentBanner } from './incident-banner';

// the unit tests compile JSX with the classic runtime (node environment)
(globalThis as { React?: unknown }).React = React;

const status = (banner: string | null): StatusPage => ({ overall: banner ? 'degraded' : 'operational', components: [], incidents: [], banner, maintenance: null, updatedAt: '2026-12-22T10:00:00Z' });

function Probe({ others = [] }: { others?: ShellBanner[] }) {
  const incident = useIncidentBanner();
  return <BannerStack banners={incident ? [...others, incident] : others} dismissLabel="Fermer" />;
}
const render = (locale: 'fr' | 'ar' | 'en', banner: string | null, others: ShellBanner[] = []) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(statusKey, status(banner));
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MessagesProvider locale={locale} messages={getMessages(locale)}>
        <Probe others={others} />
      </MessagesProvider>
    </QueryClientProvider>,
  );
};

describe('incident banner in the merchant shell', () => {
  it('fr: the text of the platform, « Incident en cours — … », and the link to the status page', () => {
    const html = render('fr', 'Retards sur l’envoi des notifications');
    expect(html).toContain('data-shell-banner="incident"');
    expect(html).toContain('data-testid="incident-banner-text"');
    expect(html).toContain('Incident en cours — Retards sur l’envoi des notifications.');
    expect(html).toMatch(/<a[^>]*href="\/fr\/status"[^>]*>[^<]*Page de statut publique/);
    // it cannot be dismissed: it leaves when the platform hides it
    expect(html).not.toContain('aria-label="Fermer"');
  });

  it.each([
    ['ar', 'تأخر في إرسال الإشعارات', '/ar/status'],
    ['en', 'Notifications are delayed', '/en/status'],
  ] as const)('%s: the user’s language, the status page of that language', (locale, text, href) => {
    const html = render(locale, text);
    expect(html).toContain(text);
    expect(html).toContain(`href="${href}"`);
    expect(html).not.toContain('Incident en cours');
  });

  it('logical CSS only: the coloured edge follows the reading direction (RTL-safe)', () => {
    const html = render('ar', 'تأخر');
    expect(html).toContain('border-s-2');
    expect(html).not.toMatch(/\b(border-l-|border-r-|pl-|pr-|ml-|mr-|text-left|text-right)/);
  });

  it('hidden by the platform (`banner: null`) ⇒ no banner; the other banners stay', () => {
    expect(render('fr', null)).toBe('');
    const html = render('fr', null, [{ id: 'offline', tone: 'warning', content: 'Hors ligne' }]);
    expect(html).toContain('data-shell-banner="offline"');
  });

  it('priority: under « suspendu », above every other banner', () => {
    expect(render('fr', 'Panne', [{ id: 'suspended', tone: 'danger', content: 'Suspendu' }])).toContain('data-shell-banner="suspended"');
    expect(render('fr', 'Panne', [{ id: 'credits100', tone: 'danger', content: 'Crédits épuisés' }, { id: 'announcement', tone: 'info', content: 'Annonce' }])).toContain('data-shell-banner="incident"');
  });
});
