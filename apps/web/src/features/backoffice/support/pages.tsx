'use client';
// Screens of the « support » area of the new back office (docs/specs/15-back-office-v3.md). Placeholder until the area is written.
import { BoPage, BoSoon } from '@/features/backoffice/kit';
import { useT } from '@/lib/i18n';

export function BoSupportPage() {
  const t = useT();
  return (
    <BoPage permission="admin.support.read" title={t('nav.bo.support')}>
      <BoSoon />
    </BoPage>
  );
}

export function BoTicketPage() {
  const t = useT();
  return (
    <BoPage permission="admin.support.read" title={t('nav.bo.support')}>
      <BoSoon />
    </BoPage>
  );
}
