'use client';
// Vitrine, section 3 — « Votre page devient votre boutique » (15-vitrine §3; features CHN-01, CHN-07, CHN-08, AGT-03).
import { VitrineSection } from './parts';
import { AgentPanel, FiguresPanel } from './page-panels';
import { PageStage } from './page-stage';
import { useT } from '@/lib/i18n';

export function PageSection() {
  const t = useT();
  return (
    <VitrineSection id="page" title={t('public.vitrine.page.title')} text={t('public.vitrine.page.text')}>
      <PageStage />
      <div className="grid gap-4 lg:grid-cols-2 lg:gap-6" data-testid="page-panels">
        <FiguresPanel />
        <AgentPanel />
      </div>
    </VitrineSection>
  );
}
