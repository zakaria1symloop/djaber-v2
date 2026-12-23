'use client';
// Screens of the « settings » area of the new back office (docs/specs/15-back-office-v3.md). Placeholder until the area is written.
import { BoPage, BoSoon } from '@/features/backoffice/kit';
import { useT } from '@/lib/i18n';

export function BoSettingsPage() {
  const t = useT();
  return (
    <BoPage permission="admin.settings.read" title={t('nav.bo.settings')}>
      <BoSoon />
    </BoPage>
  );
}
