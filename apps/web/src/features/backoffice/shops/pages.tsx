'use client';
// Screens of the « shops » area of the new back office (docs/specs/15-back-office-v3.md). Placeholder until the area is written.
import { BoPage, BoSoon } from '@/features/backoffice/kit';
import { useT } from '@/lib/i18n';

export function BoShopsPage() {
  const t = useT();
  return (
    <BoPage permission="admin.workspaces.read" title={t('nav.bo.shops')}>
      <BoSoon />
    </BoPage>
  );
}

export function BoShopPage() {
  const t = useT();
  return (
    <BoPage permission="admin.workspaces.read" title={t('nav.bo.shops')}>
      <BoSoon />
    </BoPage>
  );
}
