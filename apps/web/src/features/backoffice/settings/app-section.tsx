'use client';
// « Application & service » of Configuration (docs/specs/15-back-office-v3.md §5.10; Figma BO-08e `1165:47161`): the
// versions of the mobile app and the forced update, the maintenance and the message to every shop, the linked services
// (technical providers, Meta app) and the functions on trial. Everything comes from `GET /admin/settings` (+ `GET
// /admin/meta/app`); the panels hold rows, never a table, and every write opens the tested dialog of the old
// « Paramètres plateforme » screen (the forced update still asks the 2FA code, the maintenance its confirmation).
import { formatDate, formatNumber, type AppVersionDto, type FeatureFlagDto, type MetaPermissionDto, type PlatformProviderDto, type ProviderTestResultDto } from '@djaber/shared';
import { ActionsMenu, Button, ConfirmDialog, Ltr, OpsPanel, Skeleton, StatePill, Switch, toast, type OpsState } from '@djaber/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { OfflineBanner } from '@/components/global-states';
import { AdminQueryError } from '@/features/admin/admin-page';
import { ADMIN_KEY } from '@/features/admin/platform';
import { opsApi, opsKeys, useAdminSettings, useMetaApp } from '@/features/admin-ops/api';
import { useLocalized, useWrite } from '@/features/admin-ops/common';
import { flagOn, flagTarget } from '@/features/admin-ops/logic';
import { AppVersionDialog, FlagDialog, FlagEvaluateDialog, MetaAppDialog, MetaPermissionDialog, ProviderDialog, SettingsHistoryDialog } from '@/features/admin-ops/settings-dialogs';
import { MaintenancePanel } from '@/features/admin-ops/settings-page';
import { BoPage } from '@/features/backoffice/kit';
import { billingApi } from '@/features/billing/api';
import { errorMessage } from '@/lib/forms';
import { useLocaleCode, useT } from '@/lib/i18n';
import { useSectionEyebrow } from './parts';

export function AppSection() {
  const t = useT();
  const locale = useLocaleCode() as 'fr' | 'ar' | 'en';
  const eyebrow = useSectionEyebrow('app');
  const settings = useAdminSettings();
  const write = useWrite('admin.settings.write');
  const [history, setHistory] = useState(false);
  return (
    <BoPage
      permission="admin.settings.read"
      eyebrow={eyebrow}
      title={t('bo.settings.app.title')}
      description={t('bo.settings.app.description')}
      testId="bo-settings-app"
      actions={
        <Button variant="ghost" onClick={() => setHistory(true)} data-testid="bo-settings-app-history">
          {t('adminSettings.history')}
        </Button>
      }
    >
      {write.offline && settings.data ? <OfflineBanner since={formatDate(new Date(settings.dataUpdatedAt), locale)} onRetry={() => void settings.refetch()} /> : null}
      {settings.isPending ? (
        <div aria-busy="true" aria-label={t('common.loading')} className="grid grid-cols-1 gap-5 2xl:grid-cols-2">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
          <Skeleton className="h-56" />
          <Skeleton className="h-56" />
        </div>
      ) : settings.isError && !settings.data ? (
        <AdminQueryError error={settings.error} onRetry={() => void settings.refetch()} />
      ) : settings.data ? (
        // min-w-0: long service names and keys wrap inside their card instead of widening the page on phones
        <div className="grid grid-cols-1 items-start gap-5 2xl:grid-cols-2" data-testid="bo-settings-tab-app">
          <div className="flex min-w-0 flex-col gap-5">
            <MobileAppPanel versions={settings.data.appVersions} />
            <MaintenancePanel data={settings.data} />
            <FlagsPanel flags={settings.data.flags} />
          </div>
          <div className="flex min-w-0 flex-col gap-5">
            <ServicesPanel providers={settings.data.providers} />
            <MetaAppPanel permissions={settings.data.metaPermissions} />
          </div>
        </div>
      ) : null}
      <SettingsHistoryDialog open={history} onClose={() => setHistory(false)} extra={[{ key: 'impersonation', label: t('bo.settings.rules.enter.title') }]} />
    </BoPage>
  );
}

const Stat = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="min-w-0">
    <div className="ts-label-micro uppercase text-text-muted">{label}</div>
    <div className="mt-0.5 text-[14px]">{children}</div>
  </div>
);
const rows = 'flex flex-col divide-y divide-line-hairline rounded-card border border-line-edge';

/* ---------- Application mobile ---------- */
const STORE_STATE: Record<AppVersionDto['storeStatus'], OpsState> = { published: 'ok', rollout: 'ok', in_review: 'warning', rejected: 'incident' };
function MobileAppPanel({ versions }: { versions: AppVersionDto[] }) {
  const t = useT();
  const pick = useLocalized();
  const write = useWrite('admin.settings.write');
  const [edit, setEdit] = useState<AppVersionDto | null>(null);
  return (
    <OpsPanel title={t('bo.settings.app.mobile.title')} sub={t('adminSettings.app.sub')} data-testid="bo-settings-app-versions">
      {versions.length ? (
        <ul className={rows}>
          {versions.map((v) => (
            <li key={v.platform} className="flex flex-col gap-3 px-3 py-3" data-platform={v.platform}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-[14px] font-medium">{t(`adminSettings.platform.${v.platform}`)}</span>
                  <StatePill state={STORE_STATE[v.storeStatus]}>{t(`adminSettings.store.${v.storeStatus}`, { pct: v.rolloutPct ?? 100 })}</StatePill>
                </span>
                {write.allowed ? (
                  <Button size="sm" onClick={() => setEdit(v)} disabledReason={write.disabledReason} data-testid={`bo-settings-app-edit-${v.platform}`}>
                    {t('action.edit')}
                  </Button>
                ) : null}
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Stat label={t('bo.settings.app.mobile.min')}>
                  <Ltr>{v.minVersion}</Ltr>
                </Stat>
                <Stat label={t('bo.settings.app.mobile.recommended')}>
                  <Ltr>{v.recommendedVersion}</Ltr>
                </Stat>
                <Stat label={t('bo.settings.app.mobile.latest')}>
                  <Ltr>
                    {v.latestVersion}
                    {v.latestBuild !== null ? ` (${v.latestBuild})` : ''}
                  </Ltr>
                </Stat>
              </div>
              <Stat label={t('bo.settings.app.mobile.message')}>
                <span className="text-text-secondary" dir="auto">
                  {pick(v.updateMessage) || '—'}
                </span>
              </Stat>
              <p className={v.devicesBelowMin.count ? 'text-[13px] text-accent-starred' : 'text-[13px] text-text-muted'} data-testid={`bo-settings-app-below-${v.platform}`}>
                {t('bo.settings.app.mobile.below', { count: v.devicesBelowMin.count, devices: formatNumber(v.devicesBelowMin.count), pct: v.devicesBelowMin.pct })}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-text-muted">{t('adminSettings.app.empty')}</p>
      )}
      <AppVersionDialog version={edit} onClose={() => setEdit(null)} />
    </OpsPanel>
  );
}

/* ---------- Services reliés ---------- */
const PROVIDER_STATE: Record<PlatformProviderDto['status'], OpsState> = { ok: 'ok', warning: 'warning', error: 'incident', disabled: 'neutral' };
type TestState = { state: 'testing' } | { state: 'done'; result: ProviderTestResultDto } | { state: 'error'; message: string };
function ServicesPanel({ providers }: { providers: PlatformProviderDto[] }) {
  const t = useT();
  const qc = useQueryClient();
  const write = useWrite('admin.settings.write');
  const [tests, setTests] = useState<Record<string, TestState>>({});
  const [edit, setEdit] = useState<PlatformProviderDto | null>(null);
  const test = async (p: PlatformProviderDto) => {
    setTests((c) => ({ ...c, [p.key]: { state: 'testing' } }));
    try {
      const result = await opsApi.testProvider(p.key);
      setTests((c) => ({ ...c, [p.key]: { state: 'done', result } }));
      void qc.invalidateQueries({ queryKey: opsKeys.settings });
    } catch (e) {
      setTests((c) => ({ ...c, [p.key]: { state: 'error', message: errorMessage(e, t) } }));
    }
  };
  // the account line never shows a key: only whether one is stored
  const account = (p: PlatformProviderDto) => {
    const c = p.config;
    const label = ['account', 'label', 'merchant', 'domain', 'sender', 'clientId', 'mode']
      .map((k) => c[k])
      .filter((v) => typeof v === 'string' && v)
      .join(' · ');
    return [label, p.secretSet ? t('adminSettings.provider.key.set') : t('adminSettings.provider.key.unset')].filter(Boolean).join(' · ');
  };
  const health = (p: PlatformProviderDto) => {
    const ts = tests[p.key];
    if (ts?.state === 'testing') return <StatePill state="info">{t('adminSettings.provider.test.testing')}</StatePill>;
    if (ts?.state === 'error') return <span className="text-[12px] text-accent-alert">{ts.message}</span>;
    if (ts?.state === 'done')
      return (
        <span data-testid={`bo-settings-provider-test-${p.key}`} data-state={ts.result.state}>
          <StatePill state={ts.result.state === 'ok' ? 'ok' : 'incident'}>{t(`adminSettings.provider.test.${ts.result.state}`, { ms: ts.result.latencyMs })}</StatePill>
        </span>
      );
    return (
      <StatePill state={PROVIDER_STATE[p.status]}>
        {t(`bo.settings.app.services.state.${p.status}`)}
        {p.lastError ? ` · ${p.lastError}` : ''}
      </StatePill>
    );
  };
  return (
    <OpsPanel title={t('bo.settings.app.services.title')} sub={t('bo.settings.app.services.sub')} data-testid="bo-settings-app-services">
      {providers.length ? (
        <ul className={rows}>
          {providers.map((p) => (
            <li key={p.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5" data-provider={p.key}>
              <span className="min-w-0 flex-1 basis-56">
                <span className="block truncate text-[14px]">{t(`adminSettings.provider.${p.key}`)}</span>
                <span className="block truncate ts-label-meta text-text-muted" dir="auto">
                  {account(p)}
                </span>
                {p.warnings.map((w) => (
                  <span key={w} className="block ts-label-micro !normal-case text-accent-starred">
                    {t.has(`adminSettings.provider.warning.${w}`) ? t(`adminSettings.provider.warning.${w}`) : w}
                  </span>
                ))}
              </span>
              {health(p)}
              {write.allowed ? (
                <span className="flex shrink-0 items-center gap-2">
                  <Button size="sm" variant="ghost" onClick={() => void test(p)} loading={tests[p.key]?.state === 'testing'} disabledReason={write.disabledReason} data-testid={`bo-settings-provider-test-btn-${p.key}`}>
                    {t('action.test')}
                  </Button>
                  <Button size="sm" onClick={() => setEdit(p)} disabledReason={write.disabledReason} data-testid={`bo-settings-provider-edit-${p.key}`}>
                    {t('bo.settings.app.services.configure')}
                  </Button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-text-muted">{t('bo.settings.app.services.empty')}</p>
      )}
      <ProviderDialog provider={edit} onClose={() => setEdit(null)} />
    </OpsPanel>
  );
}

/* ---------- Application Meta: identifiers and the permissions Meta approved ---------- */
const META_STATE: Record<MetaPermissionDto['status'], OpsState> = { approved: 'ok', in_review: 'warning', not_requested: 'neutral', rejected: 'incident' };
function MetaAppPanel({ permissions }: { permissions: MetaPermissionDto[] }) {
  const t = useT();
  const locale = useLocaleCode() as 'fr' | 'ar' | 'en';
  const write = useWrite('admin.settings.write');
  const app = useMetaApp();
  const [edit, setEdit] = useState<MetaPermissionDto | null>(null);
  const [appDialog, setAppDialog] = useState(false);
  const a = app.data;
  return (
    <OpsPanel
      title={t('adminSettings.meta.title')}
      sub={t('adminSettings.meta.sub')}
      data-testid="bo-settings-app-meta"
      end={
        write.allowed && a ? (
          <Button size="sm" onClick={() => setAppDialog(true)} disabledReason={write.disabledReason} data-testid="bo-settings-meta-app-edit">
            {t('bo.settings.app.services.configure')}
          </Button>
        ) : null
      }
    >
      {app.isPending ? (
        <Skeleton className="h-14" />
      ) : !a ? (
        <p className="text-[13px] text-accent-alert">{errorMessage(app.error, t)}</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Stat label={t('adminSettings.meta.field.appId')}>
            <Ltr>{a.appId ?? '—'}</Ltr>
          </Stat>
          <Stat label={t('adminSettings.meta.field.secret')}>{a.secretSet ? t('bo.settings.app.meta.secretSet') : t('bo.settings.app.meta.secretUnset')}</Stat>
          <Stat label={t('adminSettings.meta.field.webhook')}>
            <span className="break-all">
              <Ltr>{a.webhookUrl}</Ltr>
              {a.verifyTokenSet ? ` · ${t('adminSettings.meta.webhook.verified')}` : ''}
              {a.ackRate24hPct !== null ? (
                <>
                  {' · '}
                  <Ltr>{`${a.ackRate24hPct.toLocaleString('fr-FR')} %`}</Ltr>
                </>
              ) : null}
            </span>
          </Stat>
          <Stat label={t('adminSettings.meta.field.mode')}>{t(`adminSettings.meta.mode.${a.mode}`, { count: a.pendingInstagramChannels })}</Stat>
        </div>
      )}
      <div className="mt-4 mb-1.5 ts-label-micro uppercase text-text-muted">{t('bo.settings.app.meta.permissions')}</div>
      {permissions.length ? (
        <ul className={rows}>
          {permissions.map((p) => (
            <li key={p.scope} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5" data-scope={p.scope}>
              <span className="min-w-0 flex-1 basis-56">
                <span className="block truncate font-mono text-[13px]" dir="ltr">
                  {p.scope}
                </span>
                {p.feature ? (
                  <span className="block truncate ts-label-meta text-text-muted" dir="auto">
                    {p.feature}
                  </span>
                ) : null}
              </span>
              <StatePill state={META_STATE[p.status]}>{t(`adminSettings.meta.status.${p.status}`, { days: p.daysInReview ?? 0, date: p.decidedAt ? ` · ${formatDate(p.decidedAt, locale)}` : '' })}</StatePill>
              {write.allowed ? (
                <Button size="sm" variant="ghost" onClick={() => setEdit(p)} disabledReason={write.disabledReason}>
                  {t('adminSettings.meta.changeStatus')}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-text-muted">{t('adminSettings.meta.empty')}</p>
      )}
      <MetaPermissionDialog permission={edit} onClose={() => setEdit(null)} />
      <MetaAppDialog open={appDialog} appId={a?.appId ?? null} onClose={() => setAppDialog(false)} />
    </OpsPanel>
  );
}

/* ---------- Fonctions en essai (feature flags) ---------- */
function FlagsPanel({ flags }: { flags: FeatureFlagDto[] }) {
  const t = useT();
  const qc = useQueryClient();
  const write = useWrite('admin.settings.write');
  const plans = useQuery({ queryKey: [ADMIN_KEY, 'plans-public'], queryFn: billingApi.plans, staleTime: 300_000 });
  const [dialog, setDialog] = useState<{ flag: FeatureFlagDto | null } | null>(null);
  const [evaluate, setEvaluate] = useState<FeatureFlagDto | null>(null);
  const [remove, setRemove] = useState<FeatureFlagDto | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // switching a platform back on: its kept percentage, else the other platform's share; never a silent 100 %
  const [fullOn, setFullOn] = useState<{ flag: FeatureFlagDto; field: 'webPct' | 'mobilePct' } | null>(null);
  const planName = (slug: string) => plans.data?.find((p) => p.slug === slug)?.name ?? slug;
  const onPct = (f: FeatureFlagDto, field: 'webPct' | 'mobilePct') => (f[field] > 0 ? f[field] : f[field === 'webPct' ? 'mobilePct' : 'webPct']);
  const toggle = async (f: FeatureFlagDto, field: 'webPct' | 'mobilePct', on: boolean, pct?: number) => {
    if (on && !pct && onPct(f, field) <= 0) return setFullOn({ flag: f, field });
    setBusy(`${f.key}:${field}`);
    try {
      await opsApi.patchFlag(f.key, { [field]: on ? (pct ?? onPct(f, field)) : 0, ...(on && !f.isActive ? { isActive: true } : {}) });
      await qc.invalidateQueries({ queryKey: opsKeys.settings });
    } catch (e) {
      toast({ tone: 'danger', message: errorMessage(e, t) });
    } finally {
      setBusy(null);
    }
  };
  const doRemove = async () => {
    if (!remove) return;
    setBusy(`${remove.key}:delete`);
    try {
      await opsApi.deleteFlag(remove.key);
      toast({ tone: 'success', message: t('adminSettings.flag.deleted', { key: remove.key }) });
      setRemove(null);
      await qc.invalidateQueries({ queryKey: opsKeys.settings });
    } catch (e) {
      toast({ tone: 'danger', message: errorMessage(e, t) });
    } finally {
      setBusy(null);
    }
  };
  // « 20 % · Pro », « liste : 3 espaces », « désactivé » — the share of the shops that see the function
  const target = (f: FeatureFlagDto) => {
    const x = flagTarget(f);
    if (!f.isActive) return t('adminSettings.flag.target.inactive');
    if (x.workspaces) return t('adminSettings.flag.target.list', { count: x.workspaces });
    const parts = [`${x.pct} %`];
    if (x.plans.length) parts.push(x.plans.map(planName).join(', '));
    if (x.abTest) parts.push(t('adminSettings.flag.target.ab'));
    return parts.join(' · ');
  };
  const sw = (f: FeatureFlagDto, field: 'webPct' | 'mobilePct') => (
    <label className="flex items-center gap-2 ts-label-micro uppercase text-text-muted">
      {t(field === 'webPct' ? 'adminSettings.flags.col.web' : 'adminSettings.flags.col.mobile')}
      <Switch
        checked={flagOn(f, f[field])}
        onCheckedChange={(v) => void toggle(f, field, v)}
        label={t(field === 'webPct' ? 'adminSettings.flag.toggleWeb' : 'adminSettings.flag.toggleMobile', { key: f.key })}
        disabled={!write.allowed || write.offline || busy !== null}
      />
    </label>
  );
  return (
    <OpsPanel
      title={t('bo.settings.app.flags.title')}
      sub={t('bo.settings.app.flags.sub')}
      data-testid="bo-settings-app-flags"
      end={
        write.allowed ? (
          <Button size="sm" variant="ghost" onClick={() => setDialog({ flag: null })} disabledReason={write.disabledReason} data-testid="bo-settings-flag-new">
            {t('bo.settings.app.flags.new')}
          </Button>
        ) : null
      }
    >
      {flags.length ? (
        <ul className={rows}>
          {flags.map((f) => (
            <li key={f.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5" data-flag={f.key}>
              <span className="min-w-0 flex-1 basis-48">
                <span className="block truncate font-mono text-[13px]" dir="ltr">
                  {f.key}
                </span>
                {f.description ? (
                  <span className="block truncate ts-label-meta text-text-muted" dir="auto">
                    {f.description}
                  </span>
                ) : null}
              </span>
              {sw(f, 'webPct')}
              {sw(f, 'mobilePct')}
              <span className="min-w-24 text-[13px] text-text-secondary" title={t('bo.settings.app.flags.share')} dir="auto">
                {target(f)}
              </span>
              <ActionsMenu
                iconOnly
                label={t('action.actions')}
                heading={f.key}
                actions={[
                  ...(write.allowed ? [{ key: 'edit', label: t('action.edit'), onSelect: write.offline ? undefined : () => setDialog({ flag: f }), disabledReason: write.disabledReason }] : []),
                  { key: 'evaluate', label: t('adminSettings.flag.evaluate'), onSelect: () => setEvaluate(f) },
                  ...(write.allowed ? [{ key: 'delete', label: t('action.delete'), destructive: true, separated: true, onSelect: write.offline ? undefined : () => setRemove(f), disabledReason: write.disabledReason }] : []),
                ]}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-text-muted">{t('bo.settings.app.flags.empty')}</p>
      )}
      <FlagDialog open={!!dialog} flag={dialog?.flag ?? null} plans={(plans.data ?? []).map((p) => ({ slug: p.slug, name: p.name }))} onClose={() => setDialog(null)} />
      <FlagEvaluateDialog flag={evaluate} onClose={() => setEvaluate(null)} />
      <ConfirmDialog
        open={!!remove}
        onOpenChange={(o) => !o && setRemove(null)}
        title={t('adminSettings.flag.delete.title', { key: remove?.key ?? '' })}
        description={t('adminSettings.flag.delete.description')}
        confirmLabel={t('action.delete')}
        cancelLabel={t('action.cancel')}
        closeLabel={t('action.close')}
        destructive
        loading={busy === `${remove?.key}:delete`}
        onConfirm={() => void doRemove()}
      />
      <ConfirmDialog
        open={!!fullOn}
        onOpenChange={(o) => !o && setFullOn(null)}
        title={t('adminSettings.flag.fullOn.title', { key: fullOn?.flag.key ?? '' })}
        description={t('adminSettings.flag.fullOn.description')}
        confirmLabel={t('adminSettings.flag.fullOn.confirm')}
        cancelLabel={t('action.cancel')}
        closeLabel={t('action.close')}
        onConfirm={() => {
          const x = fullOn;
          setFullOn(null);
          if (x) void toggle(x.flag, x.field, true, 100);
        }}
      />
    </OpsPanel>
  );
}
