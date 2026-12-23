'use client';
// Vitrine, delivery section — « De la commande à la porte du client » (15-vitrine §4; ORD-04, DLV-01, 02, 04, 06, 08, PUB-08).
import { VitrineSection } from './parts';
import { FeesPanel, ProblemsPanel } from './delivery-panels';
import { DeliveryStage } from './delivery-stage';
import { useT } from '@/lib/i18n';

export function DeliverySection() {
  const t = useT();
  return (
    <VitrineSection id="delivery" title={t('public.vitrine.delivery.title')} text={t('public.vitrine.delivery.text')}>
      <DeliveryStage />
      <div className="grid gap-4 lg:grid-cols-2 lg:gap-6" data-testid="delivery-panels">
        <FeesPanel />
        <ProblemsPanel />
      </div>
    </VitrineSection>
  );
}
