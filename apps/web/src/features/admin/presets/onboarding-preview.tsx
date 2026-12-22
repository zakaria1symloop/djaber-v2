'use client';
// ADM-07 — « Aperçu onboarding » (page button) and « Aperçu » (row menu): a read-only view of the cards a merchant is shown
// at onboarding step 4 « Choisissez votre agent IA ». Both buttons opened the admin's OWN shop in a new tab (its home page,
// or the real « Nouvel agent » wizard) — fix 22/12: nothing is opened, nothing is created.
import type { AgentPresetAdminDto } from '@djaber/shared';
import { Button, Dialog, FrameNote } from '@djaber/ui';
import { ArrowRight, Bot } from 'lucide-react';
import type { PresetCard } from '@/features/onboarding/presets';
import { useLocaleCode, useT } from '@/lib/i18n';
import { onboardingPreviewCards, pickText, presetPreviewCard, presetPreviewStatus, type PreviewLocale } from './preview-logic';

export type PresetPreview = { kind: 'onboarding' } | { kind: 'one'; preset: AgentPresetAdminDto };

function CardView({ c }: { c: PresetCard }) {
  const t = useT();
  const name = c.name ?? (c.staticKey ? t(`onboarding.agent.preset.${c.staticKey}.name`) : c.key);
  const tagline = c.tagline ?? (c.staticKey ? t(`onboarding.agent.preset.${c.staticKey}.tagline`) : '');
  return (
    <li data-preset={c.key} className="flex flex-col rounded-card border border-line-hairline bg-ink-surface p-4 text-start">
      <span className="flex w-full items-start justify-between">
        <span className="flex size-10 items-center justify-center rounded-card bg-ink-raised text-accent-money">
          <Bot className="size-5" aria-hidden />
        </span>
        {c.recommended ? <span className="ts-label-micro text-text-muted">{t('onboarding.agent.recommended')}</span> : null}
      </span>
      <span className="ts-display-s mt-3">{name}</span>
      {tagline ? <span className="mt-1 text-[13px] text-text-muted">{tagline}</span> : null}
      {c.staticKey ? (
        <ul className="mt-3 flex flex-col gap-1.5 text-[13px] text-text-secondary">
          {[1, 2, 3].map((n) => (
            <li key={n} className="flex items-center gap-2">
              <span className="size-1 rounded-full bg-text-muted" aria-hidden />
              {t(`onboarding.agent.preset.${c.staticKey}.point${n}`)}
            </li>
          ))}
        </ul>
      ) : null}
      {/* the merchant's button, shown as text: this view creates nothing */}
      <span className="mt-3 inline-flex items-center gap-1.5 text-[14px] font-medium text-text-muted" aria-hidden>
        {t('onboarding.agent.use')}
        <ArrowRight className="size-4 rtl:-scale-x-100" />
      </span>
    </li>
  );
}

export function PresetPreviewDialog({ preview, presets, onClose }: { preview: PresetPreview | null; presets: AgentPresetAdminDto[]; onClose: () => void }) {
  const t = useT();
  const locale = useLocaleCode() as PreviewLocale;
  const one = preview?.kind === 'one' ? preview.preset : null;
  const board = preview?.kind === 'onboarding' ? onboardingPreviewCards(presets, locale) : null;
  const cards = one ? [presetPreviewCard(one, locale)] : (board?.cards ?? []);
  const description = one ? pickText(one.description, locale) : '';
  return (
    <Dialog
      open={!!preview}
      onOpenChange={(o) => !o && onClose()}
      title={one ? t('admin.presets.preview.oneTitle', { name: pickText(one.name, locale) || one.key }) : t('admin.presets.preview.title')}
      description={t('admin.presets.preview.context')}
      closeLabel={t('action.close')}
      size={one ? 'md' : 'lg'}
      footer={
        <Button variant="primary" onClick={onClose}>
          {t('action.close')}
        </Button>
      }
    >
      <div className="flex flex-col gap-3" data-testid="preset-preview" data-kind={preview?.kind}>
        {one ? null : (
          <div>
            <p className="ts-display-s">{t('onboarding.agent.title')}</p>
            <p className="mt-1 text-[13px] text-text-muted">{t('onboarding.agent.description')}</p>
          </div>
        )}
        <ul className={one ? 'grid gap-3' : 'grid gap-3 sm:grid-cols-2'} data-testid="preset-preview-cards">
          {cards.map((c) => (
            <CardView key={c.key} c={c} />
          ))}
        </ul>
        {one && description ? <p className="text-[13px] text-text-secondary">{description}</p> : null}
        {one ? (
          <p className="ts-label-meta text-text-muted" data-testid="preset-preview-status">
            {t(`admin.presets.preview.status.${presetPreviewStatus(one)}`)}
          </p>
        ) : (
          <FrameNote>{t(board?.fallback ? 'admin.presets.preview.fallback' : 'admin.presets.preview.note')}</FrameNote>
        )}
      </div>
    </Dialog>
  );
}
