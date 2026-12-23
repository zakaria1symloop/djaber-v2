'use client';
// BO-09b / BO-09i — « Modèles & fournisseurs » (Figma `1135:46012`, `1163:50763`; docs/specs/15-back-office-v3.md §5.6):
// six tiles of the last 30 days (answers, orders the AI created, delay, cost, reported answers, answers given by the
// backup model — `GET /admin/bo/ai/quality` and `/costs`), the providers with the state of their key and « Tester la clé »
// (`admin/ai-providers`), then ONE list: the model of each use with its backup (`admin/ai-routes`) — search, filters by
// provider and state on the row (Figma BO-09i), by model in « Tous les filtres »; provider and model are pickers that list
// the records — sortable headers, « Modifier » and « Forcer le secours » in the row menu. The dialogs are the ones
// of the previous admin (`features/admin/ai/dialogs`): same routes, same audit.
import type { AiModelAdminDto, AiProviderAdminDto, AiProviderTestDto, AiRouteDto, BoAiCostMeta, BoAiCostRowDto, BoAiQualityMeta, BoAiQualityRowDto, BoLookupOptionDto } from '@djaber/shared';
import { ActionsMenu, AdminCard, Button, MonoChip, OpsKpiStrip, OpsKpiTile, Skeleton, toast, type Column } from '@djaber/ui';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useConfirmAction } from '@/components/confirm-action';
import { AdminQueryError } from '@/features/admin/admin-page';
import { FailoverDialog, ModelDialog, ProviderKeyDialog, RouteDialog, testFailureOf } from '@/features/admin/ai/dialogs';
import { failoverMenu } from '@/features/admin/ai/failover';
import { keyTestPlan } from '@/features/admin/ai/key-test';
import { adminWrite, useAdminGet, useAdminInvalidate, useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { useFormats } from '@/features/admin/ui';
import { errorMessage } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { compactAmount } from '@/lib/money';
import { useListState } from '@/lib/use-list-state';
import { useBoRelationFilter } from '../relation-filter';
import { delayParts, routeList } from './logic';
import { aiFilterGroups, useLocalList } from './parts';
import { BO_AI_ROUTES_LIST } from './specs';

// as many provider cards per row as fit (≥ 260 px each)
const PROVIDER_GRID = 'grid grid-cols-1 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(260px,1fr))]';
const ROUTE_STATES = ['ok', 'failover', 'degraded'] as const;

/** What the header buttons of the tab open (the page owns the buttons, the tab owns the dialogs). */
export type ModelsAsk = { kind: 'provider' } | { kind: 'model' } | { kind: 'test' };

export function ModelsTab({ ask, onAsked }: { ask: ModelsAsk | null; onAsked: () => void }) {
  const t = useT();
  const f = useFormats();
  const { can } = usePlatform();
  const write = can('admin.ai.write');
  const list = useListState(BO_AI_ROUTES_LIST);
  const providers = useAdminGet<AiProviderAdminDto[]>('/admin/ai-providers');
  const models = useAdminGet<AiModelAdminDto[]>('/admin/ai-models');
  const capLabel = (c: string) => t(`admin.ai.capLong.${c}`);
  // a route names its providers; the « Fournisseur » picker keeps the ids of the records: the same list, read once
  const providerRecords = useAdminGet<BoLookupOptionDto[]>('/admin/bo/lookup/aiProvider');
  const providerIds = Object.fromEntries((providerRecords.data ?? []).map((p) => [p.label, p.id]));
  const routes = useLocalList<AiRouteDto>('/admin/ai-routes', (rows) => routeList(rows, list.state, capLabel, providerIds));
  const g = aiFilterGroups(t);
  const providerFilter = useBoRelationFilter(list, { key: 'providerId', label: t('bo.ai.filter.provider'), entity: 'aiProvider', multi: true });
  const modelFilter = useBoRelationFilter(list, { key: 'modelId', label: t('bo.ai.filter.model'), entity: 'aiModel', multi: true });
  // the tiles: the last 30 days of the whole platform (one line asked, only `meta.totals` is read)
  const quality = useAdminList<BoAiQualityRowDto, BoAiQualityMeta>('/admin/bo/ai/quality', { pageSize: 25 });
  const costs = useAdminList<BoAiCostRowDto, BoAiCostMeta>('/admin/bo/ai/costs', { pageSize: 25 });
  const invalidate = useAdminInvalidate();
  const [keyDlg, setKeyDlg] = useState<{ provider: AiProviderAdminDto | null } | null>(null);
  const [modelDlg, setModelDlg] = useState<{ model: AiModelAdminDto | null } | null>(null);
  const [routeDlg, setRouteDlg] = useState<AiRouteDto | null>(null);
  const [failoverDlg, setFailoverDlg] = useState<{ route: AiRouteDto; on: boolean } | null>(null);
  const confirm = useConfirmAction();
  const patch = useMutation({ mutationFn: (b: { key: string; body: unknown }) => adminWrite(`/admin/ai-providers/${b.key}`, 'PATCH', b.body) });
  const testOne = useMutation({ mutationFn: (key: string) => adminWrite<AiProviderTestDto>(`/admin/ai-providers/${key}/test`, 'POST', {}) });
  const [testing, setTesting] = useState<string | null>(null);

  const toggle = async (p: AiProviderAdminDto) => {
    try {
      await patch.mutateAsync({ key: p.key, body: { isActive: !p.isActive } });
      void invalidate('/admin/ai-providers', '/admin/ai-routes');
      toast(p.isActive ? t('admin.ai.provider.disabled', { name: p.displayName }) : t('admin.ai.provider.enabled', { name: p.displayName }));
    } catch (e) {
      toast({ tone: 'danger', message: errorMessage(e, t) });
    }
  };
  /** Tests the stored key of one provider: the answer (delay, models the key cannot use) or the reason of the refusal. */
  const test = async (p: Pick<AiProviderAdminDto, 'key' | 'displayName'>) => {
    setTesting(p.key);
    try {
      const r = await testOne.mutateAsync(p.key);
      toast(r.missingModels?.length ? { tone: 'warning', message: `${t('admin.ai.provider.testOk', { name: p.displayName, ms: r.latencyMs })} ${t('admin.ai.key.missingModels', { models: r.missingModels.join(', ') })}` } : t('admin.ai.provider.testOk', { name: p.displayName, ms: r.latencyMs }));
    } catch (e) {
      const fail = testFailureOf(e);
      const why = fail.reason && t.has(`admin.ai.key.reason.${fail.reason}`) ? t(`admin.ai.key.reason.${fail.reason}`, { status: fail.status ?? '' }) : null;
      toast({ tone: 'danger', message: `${p.displayName} · ${errorMessage(e, t)}${why ? ` — ${why}` : ''}` });
    } finally {
      setTesting(null);
    }
  };
  const testAll = async () => {
    const { tested, skipped } = keyTestPlan(providers.data ?? []);
    for (const p of tested) await test(p);
    // a provider without a key cannot be tested: it is named with the reason, last
    if (skipped.length) {
      const names = skipped.map((s) => t(`admin.ai.provider.notTested.${s.reason}`, { name: s.name })).join(' · ');
      toast({ tone: skipped.some((s) => s.reason === 'no_key') ? 'danger' : 'warning', message: t('admin.ai.provider.notTested', { count: skipped.length, list: names }), durationMs: 10_000 });
    }
    void invalidate('/admin/ai-providers');
  };
  // the header buttons of the page (« Tester les clés », « + Clé fournisseur », « + Modèle »)
  useEffect(() => {
    if (!ask) return;
    onAsked();
    if (ask.kind === 'provider') setKeyDlg({ provider: null });
    else if (ask.kind === 'model') setModelDlg({ model: null });
    else void testAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask]);

  const pill = (p: AiProviderAdminDto) => {
    if (p.state === 'disabled') return <MonoChip>{t('admin.ai.state.disabled')}</MonoChip>;
    const label = t(`admin.ai.state.${p.state}`);
    if (!p.keyHint) return <MonoChip tone="danger">{`${label} · ${t('admin.ai.state.noKey')}`}</MonoChip>;
    if (p.lastTestOk === false) return <MonoChip tone="danger">{`${label} · ${t('admin.ai.state.keyRejected')}`}</MonoChip>;
    if (p.lastTestOk === null) return <MonoChip tone="warning">{`${label} · ${t('admin.ai.state.untested')}`}</MonoChip>;
    return <MonoChip tone={p.state === 'primary' ? 'success' : 'info'}>{label}</MonoChip>;
  };
  const health = (p: AiProviderAdminDto) => {
    const h = p.health;
    if (!p.isActive || h.errorRatePct === null) return { value: '—' };
    const over = h.errorRatePct > h.thresholdPct;
    return { value: over ? t('admin.ai.health.over', { pct: f.dec(h.errorRatePct, 1), threshold: h.thresholdPct, failover: h.failoverActive ? t('admin.ai.health.failover') : '' }).trim() : t('admin.ai.health.ok', { pct: f.dec(h.errorRatePct, 1) }), tone: over ? ('warning' as const) : undefined };
  };

  const stateCell = (r: AiRouteDto) => (
    <span className="flex flex-col items-start gap-1" data-route-state={r.state}>
      {r.state === 'failover' ? (
        <>
          <MonoChip tone="warning">{r.failoverForced ? (r.failoverSince ? t('admin.ai.route.failoverForcedSince', { since: f.ago(r.failoverSince) }) : t('admin.ai.route.failoverForced')) : t('admin.ai.route.failoverAuto')}</MonoChip>
          {r.primaryIssue ? <span className="text-[12px] text-text-muted">{t(`admin.ai.route.cause.${r.primaryIssue}`)}</span> : null}
        </>
      ) : r.state === 'degraded' ? (
        <>
          <MonoChip tone={r.issue === 'no_model' ? 'danger' : 'warning'}>{t('admin.ai.route.degraded')}</MonoChip>
          {r.issue ? <span className="text-[12px] text-text-muted">{t(`admin.ai.route.issue.${r.issue}`)}</span> : null}
          {r.failoverForced ? <span className="text-[12px] text-text-muted">{t('admin.ai.route.forcedIdle')}</span> : null}
        </>
      ) : (
        <MonoChip tone="success">{t('bo.ai.models.state.ok')}</MonoChip>
      )}
      {(r.tooLarge ?? []).map((x) => {
        const m = x.role === 'primary' ? r.primary : r.fallback;
        return m ? (
          <span key={x.role} className="text-[12px] text-text-muted">
            {t(`admin.ai.route.tooLarge.${x.role}`, { model: m.label, ago: f.ago(x.at) })}
          </span>
        ) : null;
      })}
    </span>
  );
  const model = (m: { provider: string; label: string } | null) => (m ? <span className="flex min-w-0 flex-col"><span className="truncate">{m.label}</span><span className="truncate ts-label-meta text-text-muted">{m.provider}</span></span> : <span className="text-text-muted">{t('admin.ai.noFallback')}</span>);
  const columns: Column<AiRouteDto>[] = [
    { key: 'cap', header: t('bo.ai.models.col.use'), sortKey: 'capability', hideable: false, cell: (r) => capLabel(r.capability) },
    { key: 'primary', header: t('admin.ai.col.primary'), sortKey: 'primary', cell: (r) => model(r.primary) },
    { key: 'fallback', header: t('bo.ai.models.col.fallback'), sortKey: 'fallback', cell: (r) => model(r.fallback) },
    { key: 'state', header: t('admin.ai.col.state'), sortKey: 'state', cell: stateCell },
    { key: 'credits', header: t('admin.ai.col.credits'), sortKey: 'credits', cell: (r) => (r.credits ? t(`admin.ai.creditsUnit.${r.capability}`, { count: r.credits }) : t('admin.ai.included')) },
    { key: 'cost', header: t('admin.ai.col.cost'), hideBelow: 'lg', cell: (r) => (r.priced ? <span dir="ltr">{f.dec(r.realCostUsdPer1k, 5)} $</span> : t('admin.ai.noPrice')) },
    { key: 'margin', header: t('admin.ai.col.margin'), sortKey: 'margin', align: 'end', hideBelow: 'lg', cell: (r) => (r.marginPct === null ? '—' : <span dir="ltr">{`${r.marginPct} %`}</span>) },
  ];
  const menu = (r: AiRouteDto) => {
    const m = failoverMenu(r);
    return (
      <ActionsMenu
        label={t('action.actions')}
        heading={capLabel(r.capability)}
        actions={[
          { key: 'edit', label: t('admin.ai.route.edit'), onSelect: () => setRouteDlg(r) },
          { key: m.action, label: t(m.action === 'clear' ? 'admin.ai.route.clear' : 'admin.ai.route.force'), onSelect: () => setFailoverDlg({ route: r, on: m.action === 'force' }), disabledReason: m.disabledKey ? t(m.disabledKey) : undefined },
        ]}
      />
    );
  };
  // the row of the frame (Fournisseur · État); the model in the panel
  const quick: AdminFilter[] = [
    { ...providerFilter, group: g.model },
    { kind: 'multi', key: 'state', label: t('admin.ai.col.state'), group: g.model, options: ROUTE_STATES.map((s) => ({ value: s, label: t(`bo.ai.models.state.${s}`) })) },
  ];
  const panel: AdminFilter[] = [{ ...modelFilter, group: g.model }];

  const q = quality.data?.meta?.totals;
  const c = costs.data?.meta?.totals;
  const delay = delayParts(q?.avgLatencyMs);
  return (
    <div className="flex flex-col gap-4" data-testid="bo-ai-tab-models">
      <OpsKpiStrip label={t('bo.ai.models.kpis')} className="xl:grid-cols-6">
        <OpsKpiTile context={t('bo.ai.period.30d')} value={q ? f.num(q.replies) : '—'} unit={t('bo.ai.kpi.replies')} />
        <OpsKpiTile context={t('bo.ai.period.30d')} value={c ? f.num(c.aiOrders) : '—'} unit={t('bo.ai.kpi.aiOrders')} />
        <OpsKpiTile context={t('bo.ai.kpi.delayHint')} value={delay ? <span dir="ltr">{`${f.dec(delay.value, 1)} ${delay.unit}`}</span> : '—'} unit={t('bo.ai.kpi.delay')} />
        <OpsKpiTile context={t('bo.ai.kpi.cost')} value={c ? <span dir="ltr">{`${compactAmount(c.cost, f.locale)} DA`}</span> : '—'} unit={c ? t('bo.ai.kpi.costUsd', { usd: f.dec(c.costUsd, 2) }) : undefined} />
        <OpsKpiTile context={t('bo.ai.period.30d')} value={q ? f.num(q.flagged) : '—'} unit={t('bo.ai.kpi.flagged')} tone={q && q.flagged > 0 ? 'warning' : undefined} />
        <OpsKpiTile context={t('bo.ai.period.30d')} value={q ? f.num(q.fallback) : '—'} unit={t('bo.ai.kpi.fallback')} tone={q && q.fallback > 0 ? 'warning' : undefined} />
      </OpsKpiStrip>

      {providers.isPending ? (
        <div role="status" aria-label={t('common.loading')} className={PROVIDER_GRID}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[280px] rounded-card" />
          ))}
        </div>
      ) : providers.isError ? (
        <AdminQueryError error={providers.error} onRetry={() => void providers.refetch()} />
      ) : (
        <div className={PROVIDER_GRID} data-testid="bo-ai-providers">
          {providers.data.map((p) => {
            const h = health(p);
            return (
              <AdminCard
                key={p.key}
                data-provider={p.key}
                title={p.displayName}
                muted={!p.isActive}
                pills={pill(p)}
                rows={[
                  { label: t('admin.ai.card.key'), value: p.keyHint ? [p.keyHint, p.keyAddedAt ? t('admin.ai.card.added', { date: f.short(p.keyAddedAt) }) : null, p.lastTestedAt ? `${t('admin.ai.card.tested', { ago: f.ago(p.lastTestedAt) })} ${p.lastTestOk ? '✓' : '✗'}` : null].filter(Boolean).join(' · ') : t('admin.ai.card.noKey') },
                  {
                    label: t('admin.ai.card.models'),
                    value: p.models.length ? (
                      <span className="flex flex-wrap gap-x-1">
                        {p.models.map((m, i) => (
                          <button key={m.id} type="button" disabled={!write} className={`text-start hover:underline disabled:no-underline${m.isActive ? '' : ' text-text-muted'}`} onClick={() => setModelDlg({ model: (models.data ?? []).find((x) => x.id === m.id) ?? null })}>
                            {m.displayName} ({m.isActive ? m.capabilities.map((cap) => t(`admin.ai.cap.${cap}`)).join(', ') : t('admin.ai.card.modelOff')}){i < p.models.length - 1 ? ' ·' : ''}
                          </button>
                        ))}
                      </span>
                    ) : (
                      '—'
                    ),
                  },
                  { label: t('admin.ai.card.health'), value: h.value, tone: h.tone },
                ]}
                actions={
                  write ? (
                    <>
                      <Button size="sm" onClick={() => void test(p)} loading={testing === p.key} disabled={testing !== null && testing !== p.key} disabledReason={!p.keyHint ? t('error.AI_PROVIDER_NO_KEY') : undefined} data-testid={`bo-ai-test-key-${p.key}`}>
                        {t('bo.ai.models.testKey')}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setKeyDlg({ provider: p })}>
                        {t('admin.ai.card.replaceKey')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        // disabling a provider moves every route using it to its backup: confirmed first
                        onClick={() => (p.isActive ? confirm.ask({ title: t('admin.ai.disableConfirm.title', { name: p.displayName }), description: t('admin.ai.disableConfirm.description'), confirmLabel: t('admin.ai.card.disable'), destructive: true, run: () => toggle(p) }) : void toggle(p))}
                        disabled={patch.isPending}
                        disabledReason={!p.isActive && !p.keyHint ? t('error.AI_PROVIDER_NO_KEY') : !p.isActive && p.lastTestOk === false ? t('admin.ai.state.keyRejectedHint') : undefined}
                      >
                        {p.isActive ? t('admin.ai.card.disable') : t('admin.ai.card.enable')}
                      </Button>
                    </>
                  ) : undefined
                }
              />
            );
          })}
        </div>
      )}

      <AdminFilterBar list={list} search={t('bo.ai.models.search')} quick={quick} panel={panel} count={routes.data ? t('bo.ai.models.count', { count: routes.data.total }) : undefined} />
      <AdminListBody
        testId="bo-ai-routes-list"
        filters={[...quick, ...panel]}
        query={routes}
        list={list}
        columns={columns}
        rowKey={(r) => r.capability}
        label={t('bo.ai.models.table')}
        entity={t('bo.ai.models.entity')}
        empty={{ title: t('bo.ai.models.empty') }}
        rowActions={write ? menu : undefined}
      />

      <ProviderKeyDialog providers={providers.data ?? []} initial={keyDlg?.provider ?? null} open={!!keyDlg} onClose={() => setKeyDlg(null)} />
      <ModelDialog model={modelDlg?.model ?? null} providers={providers.data ?? []} open={!!modelDlg} onClose={() => setModelDlg(null)} />
      <RouteDialog route={routeDlg} models={models.data ?? []} open={!!routeDlg} onClose={() => setRouteDlg(null)} />
      <FailoverDialog req={failoverDlg} models={models.data ?? []} onClose={() => setFailoverDlg(null)} />
      {confirm.element}
    </div>
  );
}
