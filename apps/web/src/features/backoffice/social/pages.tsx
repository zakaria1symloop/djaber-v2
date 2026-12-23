'use client';
// Screens of the « social » area of the new back office (docs/specs/15-back-office-v3.md). Placeholder until the area is written.
import { BoPage, BoSoon } from '@/features/backoffice/kit';
import { useT } from '@/lib/i18n';

export function BoSocialPage() {
  const t = useT();
  return (
    <BoPage permission="admin.workspaces.read" title={t('nav.bo.social')}>
      <BoSoon />
    </BoPage>
  );
}

export function BoMetaPage() {
  const t = useT();
  return (
    <BoPage permission="admin.health.read" title={t('nav.bo.social')}>
      <BoSoon />
    </BoPage>
  );
}
