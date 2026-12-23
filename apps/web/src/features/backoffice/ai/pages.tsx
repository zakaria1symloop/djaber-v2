'use client';
// `/backoffice/ai` — « IA » of the new back office (docs/specs/15-back-office-v3.md §5.6; Figma page « Back office V3 —
// proposition », frames BO-09 `1135:45318`, BO-09b `1135:46012` + BO-09i `1163:50763`, BO-09c `1140:25857`, BO-09d
// `1163:45318`, BO-09e `1163:46495`, BO-09f `1163:47620`, BO-09g `1163:48686`, BO-09h `1163:49734`). One screen, eight
// tabs in the URL (`?tab=`), each tab ONE list (plus tiles and one chart): the general instructions every agent follows,
// the models and their providers, what the shops consume, what the AI costs, the price calculator, how the answers end,
// the agent templates, what the agents learn. « Agents types » needs `admin.presets.read`; the rest `admin.ai.read`.
import { Button } from '@djaber/ui';
import { useState } from 'react';
import { usePlatform } from '@/features/admin/platform';
import { useLeaveGuard } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { BoPage, BoTabs, useBoTab, type BoTab } from '../kit';
import { CalculatorTab } from './calculator-tab';
import { CostsTab } from './costs-tab';
import { InstructionsTab } from './instructions-tab';
import { LearningTab } from './learning-tab';
import { ModelsTab, type ModelsAsk } from './models-tab';
import { PresetsTab, type PresetsAsk } from './presets-tab';
import { QualityTab } from './quality-tab';
import { BO_AI_TABS, type BoAiTab } from './specs';
import { UsageTab } from './usage-tab';

export function BoAiPage() {
  const t = useT();
  const { can } = usePlatform();
  const [raw, setTab] = useBoTab(BO_AI_TABS);
  // a role without the key of « Agents types » does not see that tab; its link falls back on the first tab
  const tab: BoAiTab = raw === 'presets' && !can('admin.presets.read') ? 'instructions' : raw;
  // the text being written survives a look at another tab; leaving the screen with it unsaved asks first
  const [draft, setDraft] = useState<string | null>(null);
  const { guard } = useLeaveGuard(draft !== null, t('bo.ai.tab.instructions'));
  const [modelsAsk, setModelsAsk] = useState<ModelsAsk | null>(null);
  const [presetsAsk, setPresetsAsk] = useState<PresetsAsk | null>(null);
  const tabs: BoTab<BoAiTab>[] = BO_AI_TABS.map((key) => ({ key, label: t(`bo.ai.tab.${key}`), ...(key === 'presets' ? { permission: 'admin.presets.read' as const } : {}) }));

  const actions =
    tab === 'models' && can('admin.ai.write') ? (
      <>
        <Button onClick={() => setModelsAsk({ kind: 'test' })} data-testid="bo-ai-test-keys">
          {t('admin.ai.testKeys')}
        </Button>
        <Button onClick={() => setModelsAsk({ kind: 'model' })} data-testid="bo-ai-add-model">
          {t('admin.ai.model.add')}
        </Button>
        <Button variant="primary" onClick={() => setModelsAsk({ kind: 'provider' })} data-testid="bo-ai-add-provider">
          {t('admin.ai.addProvider')}
        </Button>
      </>
    ) : tab === 'presets' ? (
      <>
        <Button variant="ghost" onClick={() => setPresetsAsk({ kind: 'onboarding' })} data-testid="bo-ai-preset-onboarding">
          {t('admin.presets.previewOnboarding')}
        </Button>
        {can('admin.presets.write') ? (
          <Button variant="primary" onClick={() => setPresetsAsk({ kind: 'new' })} data-testid="bo-ai-new-preset">
            {t('bo.ai.presets.new')}
          </Button>
        ) : null}
      </>
    ) : undefined;

  return (
    <BoPage eyebrow={t('nav.bo.ai')} title={t('bo.ai.title')} description={t(`bo.ai.description.${tab}`)} permission="admin.ai.read" actions={actions} tabs={<BoTabs tabs={tabs} value={tab} onChange={setTab} label={t('bo.ai.tabs')} />} testId="bo-ai">
      {tab === 'instructions' ? <InstructionsTab draft={draft} onDraft={setDraft} /> : null}
      {tab === 'models' ? <ModelsTab ask={modelsAsk} onAsked={() => setModelsAsk(null)} /> : null}
      {tab === 'usage' ? <UsageTab /> : null}
      {tab === 'costs' ? <CostsTab /> : null}
      {tab === 'calculator' ? <CalculatorTab /> : null}
      {tab === 'quality' ? <QualityTab /> : null}
      {tab === 'presets' ? <PresetsTab ask={presetsAsk} onAsked={() => setPresetsAsk(null)} /> : null}
      {tab === 'learning' ? <LearningTab /> : null}
      {guard}
    </BoPage>
  );
}
