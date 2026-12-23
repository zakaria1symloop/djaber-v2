'use client';
// Screens of the « payments » area of the new back office (docs/specs/15-back-office-v3.md). Placeholder until the area is written.
import { BoPage, BoSoon } from '@/features/backoffice/kit';
import { useT } from '@/lib/i18n';

export function BoPaymentsPage() {
  const t = useT();
  return (
    <BoPage permission="admin.billing.read" title={t('nav.bo.payments')}>
      <BoSoon />
    </BoPage>
  );
}
