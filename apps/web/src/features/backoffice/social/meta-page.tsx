'use client';
// /backoffice/social/meta — BO-10c « État de la liaison avec Meta » (Figma `1164:48162`; docs/specs/15-back-office-v3.md
// §5.7): what links Djaber to Facebook and Instagram, for every shop. Read-only, from what the platform already knows:
// `GET /admin/bo/social/meta` (deliveries of Meta to the webhook, messages sent, tokens of the pages, permissions of
// Djaber's Meta application) and `GET /admin/health` (signatures refused, speed of the acknowledgement). Meta itself is
// never called from this screen. Key `admin.health.read`.
import type { BoSocialMetaDto } from '@djaber/shared';
import { BarChart, buttonClass, Card, ChartPanel, FrameNote, ListSkeleton, Ltr, MonoChip, OpsKpiStrip, OpsKpiTile, OpsPanel } from '@djaber/ui';
import type { ReactNode } from 'react';
import { AdminQueryError } from '@/features/admin/admin-page';
import { useAdminGet } from '@/features/admin/api';
import { usePlatform } from '@/features/admin/platform';
import { useFormats } from '@/features/admin/ui';
import { useHealth } from '@/features/admin-ops/api';
import { BoPage } from '@/features/backoffice/kit';
import { Link } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { pct, seconds } from './logic';

const PERMISSION_TONE = { approved: 'success', in_review: 'warning', not_requested: 'neutral', rejected: 'danger' } as const;

function Line({ label, chip, children, testId }: { label: string; chip?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <div className="flex items-start justify-between gap-3 border-t border-line-hairline pt-3 first:border-t-0 first:pt-0" data-testid={testId}>
      <div className="min-w-0">
        <dt className="text-[13px] text-text-secondary">{label}</dt>
        <dd className="mt-0.5 break-words text-[14px] text-text-primary">{children}</dd>
      </div>
      {chip ? <div className="shrink-0 pt-1">{chip}</div> : null}
    </div>
  );
}

export function BoMetaPage() {
  const t = useT();
  const f = useFormats();
  const { can } = usePlatform();
  const allowed = can('admin.health.read');
  const meta = useAdminGet<BoSocialMetaDto>(allowed ? '/admin/bo/social/meta' : null);
  const health = useHealth();
  const d = meta.data;
  const hooks = health.data?.metaWebhooks ?? null;

  return (
    <BoPage
      permission="admin.health.read"
      eyebrow={t('bo.social.meta.eyebrow')}
      title={t('bo.social.meta.title')}
      description={t('bo.social.meta.description')}
      testId="bo-social-meta"
      actions={
        can('admin.workspaces.read') ? (
          <Link href="/backoffice/social" className={buttonClass()} data-testid="bo-social-meta-back">
            <span aria-hidden className="me-1.5 rtl:-scale-x-100">
              ←
            </span>
            {t('bo.social.meta.back')}
          </Link>
        ) : null
      }
    >
      {meta.isPending ? (
        <Card>
          <ListSkeleton rows={5} columns={3} label={t('common.loading')} />
        </Card>
      ) : meta.isError || !d ? (
        <AdminQueryError error={meta.error} onRetry={() => void meta.refetch()} backHref="/backoffice/social" />
      ) : (
        <MetaBody d={d} hooks={hooks} f={f} t={t} />
      )}
    </BoPage>
  );
}

function MetaBody({ d, hooks, f, t }: { d: BoSocialMetaDto; hooks: { invalidSignatures: number; ackUnder1sPct: number | null; ackOver5s: number } | null; f: ReturnType<typeof useFormats>; t: ReturnType<typeof useT> }) {
  const delay = seconds(d.reception.meanHandlingMs);
  const tried = d.sends24h.sent + d.sends24h.failed + d.sends24h.skippedWindow;
  const refusedPct = pct(d.sends24h.failed, tried);
  const windowPct = pct(d.sends24h.skippedWindow, tried);
  return (
    <>
      <OpsKpiStrip label={t('bo.social.meta.kpis')} className="xl:grid-cols-6">
        <OpsKpiTile context={t('bo.social.meta.kpi.received')} value={f.num(d.reception.received24h)} data-testid="bo-social-meta-kpi-received" />
        <OpsKpiTile context={t('bo.social.meta.kpi.errors')} value={f.num(d.reception.errors24h)} tone={d.reception.errors24h > 0 ? 'danger' : undefined} data-testid="bo-social-meta-kpi-errors" />
        <OpsKpiTile context={t('bo.social.meta.kpi.delay')} value={delay === null ? '—' : f.dec(delay, 1)} unit={delay === null ? undefined : t('bo.social.meta.unit.seconds')} data-testid="bo-social-meta-kpi-delay" />
        <OpsKpiTile context={t('bo.social.meta.kpi.sent')} value={f.num(d.sends24h.sent)} data-testid="bo-social-meta-kpi-sent" />
        <OpsKpiTile context={t('bo.social.meta.kpi.refused')} value={f.num(d.sends24h.failed)} tone={d.sends24h.failed > 0 ? 'warning' : undefined} data-testid="bo-social-meta-kpi-refused" />
        <OpsKpiTile context={t('bo.social.meta.kpi.tokens')} value={f.num(d.tokens.expiring7d)} tone={d.tokens.expiring7d > 0 ? 'warning' : undefined} data-testid="bo-social-meta-kpi-tokens" />
      </OpsKpiStrip>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <OpsPanel title={t('bo.social.meta.app.title')} sub={t('bo.social.meta.app.sub')} data-testid="bo-social-meta-app">
          <dl className="mt-4 flex flex-col gap-3">
            <Line label={t('bo.social.meta.app.mode')} chip={<MonoChip tone={d.app.mode === 'live' ? 'success' : 'warning'}>{t(`bo.social.meta.mode.chip.${d.app.mode}`)}</MonoChip>} testId="bo-social-meta-mode">
              {t(`bo.social.meta.mode.${d.app.mode}`)}
            </Line>
            <Line
              label={t('bo.social.meta.app.reception')}
              chip={<MonoChip tone={d.reception.lastEventAt ? 'success' : 'neutral'}>{t(d.reception.lastEventAt ? 'bo.social.meta.reception.on' : 'bo.social.meta.reception.none')}</MonoChip>}
              testId="bo-social-meta-reception"
            >
              {d.reception.lastEventAt ? t('bo.social.meta.reception.last', { ago: f.ago(d.reception.lastEventAt) }) : t('bo.social.meta.reception.never')}
              {d.reception.waiting > 0 ? <span className="block text-[13px] text-text-secondary">{t('bo.social.meta.reception.waiting', { count: d.reception.waiting, countText: f.num(d.reception.waiting) })}</span> : null}
            </Line>
            <Line label={t('bo.social.meta.app.webhook')} chip={<MonoChip tone={d.app.verifyTokenSet ? 'success' : 'danger'}>{t(d.app.verifyTokenSet ? 'bo.social.meta.verify.set' : 'bo.social.meta.verify.missing')}</MonoChip>}>
              <Ltr>{d.app.webhookUrl}</Ltr>
            </Line>
            {d.permissions.length ? (
              d.permissions.map((p) => (
                <Line key={p.scope} label={p.feature || p.scope} chip={<MonoChip tone={PERMISSION_TONE[p.status]}>{t(`bo.social.meta.permission.${p.status}`)}</MonoChip>} testId={`bo-social-meta-permission-${p.scope}`}>
                  <Ltr>{p.scope}</Ltr>
                  {p.status === 'in_review' && p.daysInReview !== null ? <span className="block text-[13px] text-text-secondary">{t('bo.social.meta.permission.days', { count: p.daysInReview })}</span> : null}
                </Line>
              ))
            ) : (
              <Line label={t('bo.social.meta.app.permissions')}>
                <span className="text-text-muted">{t('bo.social.meta.app.noPermissions')}</span>
              </Line>
            )}
          </dl>
        </OpsPanel>

        <OpsPanel title={t('bo.social.meta.limits.title')} sub={t('bo.social.meta.limits.sub')} data-testid="bo-social-meta-limits">
          <dl className="mt-4 flex flex-col gap-3">
            <Line label={t('bo.social.meta.limits.window')} chip={windowPct !== null ? <MonoChip tone={d.sends24h.skippedWindow > 0 ? 'warning' : 'success'}>{`${windowPct} %`}</MonoChip> : null}>
              <Ltr>{f.num(d.sends24h.skippedWindow)}</Ltr>
            </Line>
            <Line label={t('bo.social.meta.limits.refused')} chip={refusedPct !== null ? <MonoChip tone={d.sends24h.failed > 0 ? 'warning' : 'success'}>{`${refusedPct} %`}</MonoChip> : null}>
              <Ltr>{f.num(d.sends24h.failed)}</Ltr>
            </Line>
            <Line label={t('bo.social.meta.limits.signatures')} chip={hooks ? <MonoChip tone={hooks.invalidSignatures > 0 ? 'danger' : 'success'}>{t(hooks.invalidSignatures > 0 ? 'bo.social.meta.limits.toCheck' : 'bo.social.meta.limits.ok')}</MonoChip> : null} testId="bo-social-meta-signatures">
              {hooks ? <Ltr>{f.num(hooks.invalidSignatures)}</Ltr> : <span className="text-text-muted">—</span>}
            </Line>
            <Line label={t('bo.social.meta.limits.ack')}>
              {hooks && hooks.ackUnder1sPct !== null ? <Ltr>{`${f.dec(hooks.ackUnder1sPct, 1)} %`}</Ltr> : <span className="text-text-muted">—</span>}
              {hooks && hooks.ackOver5s > 0 ? <span className="block text-[13px] text-text-secondary">{t('bo.social.meta.limits.ackSlow', { count: hooks.ackOver5s, countText: f.num(hooks.ackOver5s) })}</span> : null}
            </Line>
            <Line label={t('bo.social.meta.limits.tokensExpired')} chip={d.tokens.expired > 0 ? <MonoChip tone="danger">{t('bo.social.token.expired')}</MonoChip> : null}>
              <Ltr>{f.num(d.tokens.expired)}</Ltr>
            </Line>
            <Line
              label={t('bo.social.meta.limits.pages')}
              chip={
                <Link href="/backoffice/social?tab=reconnect" className="text-[13px] text-text-secondary underline-offset-2 hover:underline" data-testid="bo-social-meta-reconnect-link">
                  {t('bo.social.meta.limits.see')}
                </Link>
              }
            >
              {t('bo.social.meta.limits.pagesValue', { redo: f.num(d.pages.needsReconnect), pending: f.num(d.pages.pendingReview), off: f.num(d.pages.webhookOff) })}
            </Line>
          </dl>
        </OpsPanel>
      </div>

      <ChartPanel title={t('bo.social.meta.hourly.title')} data-testid="bo-social-meta-hourly">
        <BarChart
          label={t('bo.social.meta.hourly.title')}
          buckets={d.hourly.map((h) => ({ key: String(h.hour), label: `${String(h.hour).padStart(2, '0')} h`, values: [h.received] }))}
          series={[{ key: 'received', label: t('bo.social.meta.hourly.series'), tone: 'inbound' }]}
          format={(n) => f.num(n)}
          empty={t('bo.social.meta.hourly.empty')}
          startLabel="00 h"
          endLabel="23 h"
          height={160}
        />
      </ChartPanel>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <OpsPanel title={t('bo.social.meta.deliveries.title')} sub={t('bo.social.meta.deliveries.sub')} data-testid="bo-social-meta-deliveries">
          {d.deliveries.length ? (
            <ol className="mt-4 flex flex-col gap-2.5">
              {d.deliveries.map((x) => (
                <li key={x.id} className="flex items-center justify-between gap-3 text-[13px]">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="whitespace-nowrap ts-label-meta text-text-secondary" dir="ltr">
                      {f.shortTime(x.receivedAt)}
                    </span>
                    <span className="truncate">{t(`bo.social.meta.delivery.kind.${x.kind}`)}</span>
                  </span>
                  <MonoChip tone={x.failed ? 'danger' : x.processedAt ? 'success' : 'neutral'}>{t(x.failed ? 'bo.social.meta.delivery.failed' : x.processedAt ? 'bo.social.meta.delivery.handled' : 'bo.social.meta.delivery.waiting')}</MonoChip>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-4 text-[13px] text-text-muted">{t('bo.social.meta.deliveries.empty')}</p>
          )}
        </OpsPanel>

        <OpsPanel title={t('bo.social.meta.errors.title')} sub={t('bo.social.meta.errors.sub')} data-testid="bo-social-meta-errors">
          {d.errors.length ? (
            <ol className="mt-4 flex flex-col gap-2.5">
              {d.errors.map((e) => (
                <li key={e.error} className="flex items-start justify-between gap-3 text-[13px]">
                  <span className="min-w-0">
                    <span className="block break-words" dir="ltr">
                      {e.error}
                    </span>
                    <span className="ts-label-micro uppercase text-text-muted">
                      {t('bo.social.meta.errors.last')} <Ltr>{f.shortTime(e.lastAt)}</Ltr>
                    </span>
                  </span>
                  <MonoChip tone="danger">{`× ${f.num(e.count)}`}</MonoChip>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-4 text-[13px] text-text-muted">{t('bo.social.meta.errors.empty')}</p>
          )}
        </OpsPanel>
      </div>
      <FrameNote>
        {t('bo.social.meta.updated')} <Ltr>{f.shortTime(d.updatedAt)}</Ltr>
      </FrameNote>
    </>
  );
}
