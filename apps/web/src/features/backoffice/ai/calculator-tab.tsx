'use client';
// BO-09e — « Calculateur » (Figma `1163:46495`, docs/specs/15-back-office-v3.md §5.6): the price calculator of the credits
// (assumptions → real cost, revenue and margin of a message, an image and a voice note; `POST /admin/ai-pricing/simulate`,
// nothing saved) and « Enregistrer une version de grille » (`POST /admin/ai-pricing/versions`, the dialog of the previous
// admin), then ONE list: every pricing version with the one in force, filtered by the administrator who saved it — a
// picker that lists the platform team (`GET /admin/bo/ai/pricing-versions`).
import type { AiPricingDto, AiPricingSimulateInput, AiPricingSimulationDto, BoAiPricingVersionDto } from '@djaber/shared';
import { ActionsMenu, Button, Field, FrameNote, Input, ListSkeleton, MonoChip, OpsKpiTile, OpsPanel, toast, type Column } from '@djaber/ui';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { AdminQueryError } from '@/features/admin/admin-page';
import { calcErrors, calcNumber, type CalcForm } from '@/features/admin/ai/calculator';
import { PricingVersionDialog } from '@/features/admin/ai/dialogs';
import { adminWrite, useAdminGet, useAdminInvalidate, useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { Num, shortName, useFormats } from '@/features/admin/ui';
import { errorMessage } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { useBoRelationFilter } from '../relation-filter';
import { aiFilterGroups } from './parts';
import { BO_AI_PRICING_LIST } from './specs';

const EMPTY: CalcForm = { usdToDzd: '', creditPriceDzd: '', avgTokensPerMessage: '', targetMarginPct: '', text: '', image: '', voice: '' };
const STATE_TONE = { current: 'success', scheduled: 'info', past: 'neutral' } as const;
type Version = BoAiPricingVersionDto;

export function CalculatorTab() {
  const t = useT();
  const f = useFormats();
  const { can } = usePlatform();
  const write = can('admin.ai.write');
  const list = useListState(BO_AI_PRICING_LIST);
  const pricing = useAdminGet<AiPricingDto>('/admin/ai-pricing');
  const versions = useAdminList<Version>('/admin/bo/ai/pricing-versions', list.apiQuery());
  const savedBy = useBoRelationFilter(list, { key: 'createdById', label: t('bo.ai.filter.savedBy'), entity: 'admin' });
  const quick: AdminFilter[] = [{ ...savedBy, group: aiFilterGroups(t).version }];
  const invalidate = useAdminInvalidate();
  const [form, setForm] = useState<CalcForm>(EMPTY);
  // the figures on screen are those of other values since the last edit; errors show on a field once it is edited
  const [stale, setStale] = useState(false);
  const [tried, setTried] = useState(false);
  const [touched, setTouched] = useState<Partial<Record<keyof CalcForm, boolean>>>({});
  const [sim, setSim] = useState<AiPricingSimulationDto | null>(null);
  const [saving, setSaving] = useState(false);
  const simulate = useMutation({ mutationFn: (b: AiPricingSimulateInput) => adminWrite<AiPricingSimulationDto>('/admin/ai-pricing/simulate', 'POST', b) });
  const base = pricing.data?.simulation;
  const dz = (n: number) => String(n).replace('.', f.locale === 'en' ? '.' : ',');
  useEffect(() => {
    if (!base) return;
    setForm({ usdToDzd: dz(base.input.usdToDzd), creditPriceDzd: dz(base.input.creditPriceDzd), avgTokensPerMessage: String(base.input.avgTokensPerMessage), targetMarginPct: String(base.input.targetMarginPct), text: String(base.input.costs.text), image: String(base.input.costs.image), voice: String(base.input.costs.voice) });
    setSim(base);
    setStale(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base]);

  const dec = (v: string) => calcNumber(v) ?? 0;
  const errors = calcErrors(form);
  const errorOf = (k: keyof CalcForm) => {
    const e = tried || touched[k] ? errors[k] : undefined;
    return e ? t(e.key, { min: e.min ?? '', max: e.max ?? '' }) : undefined;
  };
  const input = (): AiPricingSimulateInput => ({ usdToDzd: dec(form.usdToDzd), creditPriceDzd: dec(form.creditPriceDzd), avgTokensPerMessage: dec(form.avgTokensPerMessage), targetMarginPct: dec(form.targetMarginPct), costs: { text: dec(form.text), image: dec(form.image), voice: dec(form.voice), order: sim?.input.costs.order ?? 0 } });
  const run = async () => {
    setTried(true);
    if (Object.keys(errors).length) return;
    try {
      setSim(await simulate.mutateAsync(input()));
      setStale(false);
    } catch (e) {
      toast({ tone: 'danger', message: errorMessage(e, t) });
    }
  };
  const set = (k: keyof CalcForm) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    setForm((x) => ({ ...x, [k]: v }));
    setTouched((x) => ({ ...x, [k]: true }));
    setStale(true);
  };
  /** The values of a saved version go back into the form (nothing is simulated or saved until the buttons are used). */
  const reuse = (v: Version) => {
    setForm((x) => ({ ...x, usdToDzd: dz(v.usdToDzd), creditPriceDzd: dz(v.creditPriceDzd), text: String(v.costs.text), image: String(v.costs.image), voice: String(v.costs.voice), ...(v.avgTokensPerMessage !== null ? { avgTokensPerMessage: String(v.avgTokensPerMessage) } : {}), ...(v.targetMarginPct !== null ? { targetMarginPct: String(v.targetMarginPct) } : {}) }));
    setTouched({});
    setTried(false);
    setStale(true);
    toast(t('bo.ai.calc.reused', { version: v.version }));
    document.getElementById('bo-ai-calculator')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  const shown = stale ? null : sim;
  const text = shown?.rows.find((r) => r.capability === 'text');
  const tile = (cap: 'text' | 'vision' | 'transcription') => {
    const r = shown?.rows.find((x) => x.capability === cap);
    if (!r) return <OpsKpiTile value="—" unit={t(`admin.ai.calc.unit.${cap}`)} />;
    // the model has no price: no cost and no margin can be said
    if (!r.priced) return <OpsKpiTile data-sim={cap} context={t('admin.ai.noPrice')} value="—" unit={t(`admin.ai.calc.unit.${cap}`)} tone="warning" />;
    return <OpsKpiTile data-sim={cap} context={t(`admin.ai.calc.ctx.${cap}`, { credits: r.credits, revenue: f.dec(r.revenueDzd), margin: r.marginPct, warn: r.belowTarget ? t('admin.ai.calc.below') : '' })} value={<span dir="ltr">{`${f.dec(r.realCostDzd)} DA`}</span>} unit={t(`admin.ai.calc.unit.${cap}`)} tone={r.belowTarget ? 'warning' : undefined} />;
  };

  const columns: Column<Version>[] = [
    {
      key: 'version',
      header: t('bo.ai.calc.col.version'),
      sortKey: 'version',
      hideable: false,
      cell: (v) => (
        <span className="flex items-center gap-2">
          <span dir="ltr" className="font-mono">{`v${v.version}`}</span>
          <MonoChip tone={STATE_TONE[v.state]}>{t(`bo.ai.calc.state.${v.state}`)}</MonoChip>
        </span>
      ),
    },
    { key: 'effectiveAt', header: t('admin.ai.pricing.effectiveAt'), sortKey: 'effectiveAt', cell: (v) => <span className="whitespace-nowrap">{f.date(v.effectiveAt)}</span> },
    { key: 'rate', header: t('admin.ai.calc.rate'), sortKey: 'usdToDzd', align: 'end', cell: (v) => <span dir="ltr" className="tabular-nums">{f.dec(v.usdToDzd, 2)}</span> },
    { key: 'price', header: t('bo.ai.calc.col.price'), sortKey: 'creditPriceDzd', align: 'end', cell: (v) => <span dir="ltr" className="whitespace-nowrap tabular-nums">{`${f.dec(v.creditPriceDzd, 2)} DA`}</span> },
    { key: 'text', header: t('bo.ai.calc.col.text'), align: 'end', hideBelow: 'lg', cell: (v) => <Num value={v.costs.text} /> },
    { key: 'image', header: t('admin.ai.calc.credits.image'), align: 'end', hideBelow: 'lg', cell: (v) => <Num value={v.costs.image} /> },
    { key: 'voice', header: t('admin.ai.calc.credits.voice'), align: 'end', hideBelow: 'lg', cell: (v) => <Num value={v.costs.voice} /> },
    { key: 'margin', header: t('admin.ai.calc.margin'), align: 'end', hideBelow: '2xl', cell: (v) => (v.targetMarginPct === null ? '—' : <span dir="ltr">{`${v.targetMarginPct} %`}</span>) },
    { key: 'by', header: t('bo.ai.calc.col.by'), hideBelow: '2xl', cell: (v) => <span className="text-text-secondary">{shortName(v.createdBy) || '—'}</span> },
  ];
  const menu = (v: Version) => <ActionsMenu label={t('action.actions')} heading={t('bo.ai.calc.versionN', { version: v.version })} actions={[{ key: 'reuse', label: t('bo.ai.calc.reuse'), onSelect: () => reuse(v) }]} />;

  return (
    <div className="flex flex-col gap-4" data-testid="bo-ai-tab-calculator">
      <OpsPanel id="bo-ai-calculator" title={t('admin.ai.calc.title')} sub={pricing.data?.current ? t('bo.ai.calc.current', { version: pricing.data.current.version, date: f.date(pricing.data.current.effectiveAt) }) : undefined} data-testid="bo-ai-calculator">
        {pricing.isPending ? (
          <ListSkeleton rows={2} columns={4} label={t('common.loading')} />
        ) : pricing.isError ? (
          <AdminQueryError error={pricing.error} onRetry={() => void pricing.refetch()} />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="ts-label-micro uppercase text-text-muted">{t('bo.ai.calc.assumptions')}</div>
            <div className="grid gap-3 md:grid-cols-4">
              <Field label={t('admin.ai.calc.rate')} htmlFor="bc-rate" error={errorOf('usdToDzd')}>
                <Input id="bc-rate" inputMode="decimal" dir="ltr" value={form.usdToDzd} onChange={set('usdToDzd')} />
              </Field>
              <Field label={t('admin.ai.calc.price')} htmlFor="bc-price" error={errorOf('creditPriceDzd')} hint={typeof sim?.impliedCreditPriceDzd === 'number' ? t('admin.ai.calc.implied', { price: f.dec(sim.impliedCreditPriceDzd) }) : undefined}>
                <Input id="bc-price" inputMode="decimal" dir="ltr" value={form.creditPriceDzd} onChange={set('creditPriceDzd')} />
              </Field>
              <Field label={t('admin.ai.calc.tokens')} htmlFor="bc-tokens" error={errorOf('avgTokensPerMessage')}>
                <Input id="bc-tokens" inputMode="numeric" dir="ltr" value={form.avgTokensPerMessage} onChange={set('avgTokensPerMessage')} />
              </Field>
              <Field label={t('admin.ai.calc.margin')} htmlFor="bc-margin" error={errorOf('targetMarginPct')}>
                <Input id="bc-margin" inputMode="numeric" dir="ltr" value={form.targetMarginPct} onChange={set('targetMarginPct')} />
              </Field>
              {(['text', 'image', 'voice'] as const).map((k) => (
                <Field key={k} label={t(`admin.ai.calc.credits.${k}`)} htmlFor={`bc-${k}`} error={errorOf(k)}>
                  <Input id={`bc-${k}`} inputMode="numeric" dir="ltr" value={form[k]} onChange={set(k)} />
                </Field>
              ))}
            </div>
            <div className="ts-label-micro uppercase text-text-muted">{t('bo.ai.calc.result')}</div>
            <div className="grid gap-3 md:grid-cols-4">
              {tile('text')}
              {tile('vision')}
              {tile('transcription')}
              <OpsKpiTile data-sim="recommendation" context={shown ? t('admin.ai.calc.ctx.reco', { price: f.dec(shown.creditPriceForTargetDzd), margin: form.targetMarginPct }) : undefined} value={text ? t('admin.ai.calc.recoValue', { count: text.recommendedCredits }) : '—'} unit={t('admin.ai.calc.unit.reco')} />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <FrameNote className="min-w-0 flex-1">{t('admin.ai.calc.note')}</FrameNote>
              <Button onClick={() => void run()} loading={simulate.isPending} disabledReason={Object.keys(touched).some((k) => errors[k as keyof CalcForm]) ? t('admin.ai.calc.fixFirst') : undefined} data-testid="bo-ai-simulate">
                {t('admin.ai.calc.simulate')}
              </Button>
              {write && sim ? (
                <Button variant="primary" onClick={() => setSaving(true)} disabledReason={stale ? t('admin.ai.calc.stale') : undefined} data-testid="bo-ai-save-pricing">
                  {t('admin.ai.pricing.versionCta')}
                </Button>
              ) : null}
            </div>
          </div>
        )}
      </OpsPanel>

      <div className="ts-label-micro uppercase text-text-muted">{t('bo.ai.calc.versions')}</div>
      <AdminFilterBar list={list} quick={quick} count={versions.data ? t('admin.common.count', { count: versions.data.total }) : undefined} />
      <AdminListBody
        testId="bo-ai-pricing-list"
        filters={quick}
        query={versions}
        list={list}
        columns={columns}
        rowKey={(v) => v.id}
        label={t('bo.ai.calc.versions')}
        entity={t('bo.ai.calc.entity')}
        empty={{ title: t('bo.ai.calc.empty.title'), description: t('bo.ai.calc.empty.description') }}
        rowActions={menu}
      />
      {sim ? (
        <PricingVersionDialog
          input={{ ...input(), costs: { ...sim.input.costs } }}
          open={saving}
          onClose={() => {
            setSaving(false);
            // a version saved through the dialog is listed at once
            void invalidate('/admin/bo/ai/pricing-versions');
          }}
        />
      ) : null}
    </div>
  );
}
