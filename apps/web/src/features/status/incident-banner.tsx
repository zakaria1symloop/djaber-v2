'use client';
// Incident banner of the merchant app (03 PFS-03, D58; 12 GLOBAL « Banners »: right after "suspendu"; AT-OPS-03).
// The platform shows it from Paramètres plateforme › « Bandeau d'incident » or by declaring an incident with « Afficher
// aussi le bandeau d'incident dans l'app »; `GET /status` (read by the shell every 60 s, as for the maintenance banner)
// gives the text in the user's language. It cannot be dismissed: it leaves when the platform hides it or resolves the
// incident. Before 22/12 only the public status page read it (tester point 61).
import type { ShellBanner } from '@/components/shell/banner-stack';
import { useLocaleCode, useT } from '@/lib/i18n';
import { useStatus } from './api';
import { incidentBannerText } from './logic';

export function useIncidentBanner(): ShellBanner | null {
  const t = useT();
  const locale = useLocaleCode();
  const status = useStatus();
  const text = incidentBannerText(status.data);
  if (!text) return null;
  return {
    id: 'incident',
    tone: 'warning',
    content: <span data-testid="incident-banner-text">{t('status.incidentBanner', { text })}</span>,
    action: { label: t('help.status.open'), href: `/${locale}/status` },
  };
}
