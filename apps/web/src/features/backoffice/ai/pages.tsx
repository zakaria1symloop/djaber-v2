'use client';
// Screens of the « ai » area of the new back office (docs/specs/15-back-office-v3.md). Placeholder until the area is written.
import { BoPage, BoSoon } from '@/features/backoffice/kit';
import { useT } from '@/lib/i18n';

export function BoAiPage() {
  const t = useT();
  return (
    <BoPage permission="admin.ai.read" title={t('nav.bo.ai')}>
      <BoSoon />
    </BoPage>
  );
}
