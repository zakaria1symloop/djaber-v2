'use client';
// /backoffice/shops/[id] — tab « Résumé » (Figma BO-02b `1131:47282`): the figures of the last 30 days, who owns the shop,
// its subscription, pages, agents and members, the main actions, and the last lines of its journal. No table here.
import type { AdminWorkspaceDetailDto, AuditLogDto } from '@djaber/shared';
import { Button, FrameNote, ListSkeleton, Ltr } from '@djaber/ui';
import { AdminQueryError } from '@/features/admin/admin-page';
import { useAdminList } from '@/features/admin/api';
import { courierLabel, fullName, ledgerReason, paymentMethodLabel, useFormats } from '@/features/admin/ui';
import { creditsText } from '@/features/admin/workspaces/status';
import { useT } from '@/lib/i18n';
import { ActionButton, Line, Panel, Tiles } from './parts';
import type { ShopActions } from './shop-actions';
import type { ShopTab } from './specs';

export function ShopSummary({ ws, actions, onTab }: { ws: AdminWorkspaceDetailDto; actions: ShopActions; onTab: (tab: ShopTab) => void }) {
  const t = useT();
  const f = useFormats();
  const owner = ws.owner;
  const sub = ws.subscription;
  const history = useAdminList<AuditLogDto>(`/admin/workspaces/${ws.id}/audit`, { pageSize: 5 });
  const tabLink = (tab: ShopTab, label: string) => (
    <Button size="sm" variant="ghost" onClick={() => onTab(tab)} data-testid={`bo-shop-summary-to-${tab}`}>
      {label}
    </Button>
  );
  return (
    <div className="flex flex-col gap-4" data-testid="bo-shop-tab-summary">
      <Tiles
        testId="bo-shop-summary-tiles"
        tiles={[
          { key: 'orders', label: t('bo.shops.tile.orders30'), value: f.num(ws.kpis30d.orders) },
          { key: 'conversations', label: t('bo.shops.tile.conversations30'), value: f.num(ws.kpis30d.conversations) },
          { key: 'credits', label: t('admin.ws.col.credits'), value: `${ws.kpis30d.creditsUsedPct} %`, sub: t('admin.ws.kpi.credits'), tone: ws.credits.exhausted ? 'danger' : undefined },
          { key: 'pages', label: t('admin.ws.col.pages'), value: f.num(ws.channels.length) },
        ]}
      />
      <div className="flex flex-wrap items-center gap-2" data-testid="bo-shop-summary-actions">
        <ActionButton action={actions.button('impersonate', ws)} label={t('bo.shops.action.enter')} variant="primary" testId="bo-shop-summary-enter" />
        <ActionButton action={actions.button('change_plan', ws)} label={t('bo.shops.action.changePlan')} testId="bo-shop-summary-plan" />
        <ActionButton action={actions.button('extend_trial', ws)} label={t('bo.shops.action.extend')} testId="bo-shop-summary-extend" />
        <ActionButton action={actions.button('add_credits', ws)} label={t('admin.ws.action.add_credits')} testId="bo-shop-summary-credits" />
        <ActionButton action={actions.button('suspend', ws)} label={t('admin.ws.action.suspend')} variant="danger" testId="bo-shop-summary-suspend" />
        <ActionButton action={actions.button('reactivate', ws)} label={t('admin.ws.action.reactivate')} testId="bo-shop-summary-reactivate" />
        <ActionButton action={actions.button('cancel_deletion', ws)} label={t('admin.ws.action.cancel_deletion')} testId="bo-shop-summary-cancel-deletion" />
      </div>
      <FrameNote>{t('bo.shops.summary.enterNote')}</FrameNote>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Panel title={t('admin.ws.tab.summary')} testId="bo-shop-summary-panel">
          <dl className="flex flex-col gap-3">
            <Line label={t('admin.ws.row.owner')}>
              {owner.id ? (
                <>
                  <span className="block">{fullName(owner) || '—'}</span>
                  <Ltr className="block text-text-secondary">{owner.email}</Ltr>
                  <span className="block ts-label-micro text-text-muted">{[owner.emailVerified ? t('admin.ws.verified') : t('enum.Admin.unverified'), owner.totpEnabled ? t('bo.shops.col.totp') : null].filter(Boolean).join(' · ')}</span>
                  {owner.blocked ? (
                    <span className="block text-accent-alert" data-testid="bo-shop-owner-blocked">
                      {t('admin.ws.ownerBlocked')}
                    </span>
                  ) : null}
                </>
              ) : (
                t('bo.shops.row.noOwner')
              )}
            </Line>
            <Line label={t('admin.ws.row.subscription')} action={tabLink('billing', t('bo.shops.tab.billing'))}>
              {sub
                ? [
                    sub.cycle === 'none' ? sub.planName : `${sub.planName} · ${t(`admin.common.cycleOpt.${sub.cycle}`).toLowerCase()}`,
                    sub.cycle === 'none' && !sub.appliedPrice ? null : f.money(sub.appliedPrice),
                    sub.trialEndsAt ? t('admin.ws.trialEnds', { date: f.short(sub.trialEndsAt) }) : t('admin.ws.renews', { date: f.short(sub.currentPeriodEnd) }),
                    sub.dunningStage ? t(`enum.Subscription.dunningStage.${sub.dunningStage}`) : null,
                    sub.method ? paymentMethodLabel(t, sub.method) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : ws.plan.name}
            </Line>
            <Line label={t('admin.ws.row.credits')}>
              {[
                creditsText(ws.credits, f.num, t),
                t('admin.ws.packsBought', { count: ws.creditsDetail.packsBought }),
                ws.creditsDetail.lastGrant
                  ? t('admin.ws.lastGrant', { credits: f.num(ws.creditsDetail.lastGrant.credits), reason: ledgerReason(t, 'grant', ws.creditsDetail.lastGrant.reason, ws.creditsDetail.lastGrant.credits) ?? '—', date: f.short(ws.creditsDetail.lastGrant.at) })
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Line>
            <Line label={t('admin.ws.col.pages')} action={tabLink('ai', t('bo.shops.tab.ai'))}>
              {ws.channels.length ? ws.channels.map((c) => `${c.name} (${t(`bo.shops.network.${c.platform === 'instagram' ? 'instagram' : 'facebook'}`)}, ${t(`enum.Channel.status.${c.status}`).toLowerCase()})`).join(' · ') : t('admin.ws.empty.channels')}
            </Line>
            <Line label={t('admin.ws.row.agents')}>{ws.agents.length ? ws.agents.map((a) => `${a.name} (${t(`enum.Agent.status.${a.status}`).toLowerCase()})`).join(' · ') : t('admin.ws.empty.agents')}</Line>
            <Line label={t('bo.shops.tile.members')} action={tabLink('team', t('bo.shops.tab.team'))}>
              {t('bo.shops.row.members', { count: ws.counts.members })}
            </Line>
            <Line label={t('admin.ws.row.integrations')}>
              {[
                `Google Sheets ${ws.integrations.sheets ? '✓' : '✗'}`,
                ...[...new Set(ws.integrations.couriers.map((c) => c.provider))].map((p) => `${courierLabel(t, p)} ${ws.integrations.couriers.some((x) => x.provider === p && x.ok) ? '✓' : '✗'}`),
                t('admin.ws.apiKeys', { count: ws.integrations.apiKeys }),
                t('admin.ws.webhooks', { count: ws.integrations.webhooks, disabled: ws.integrations.webhooksDisabled }),
              ].join(' · ')}
            </Line>
            <Line label={t('admin.ws.row.stock')}>
              {[
                t(`admin.ws.stockMode.${ws.stockMode}`),
                t('admin.ws.products', { count: ws.counts.products }),
                ws.stockMode === 'advanced' ? t('admin.ws.purchases', { count: ws.counts.purchases }) : null,
                ws.stockMode === 'advanced' ? t('admin.ws.sales', { count: ws.counts.sales }) : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Line>
            <Line label={t('admin.ws.row.activity')}>
              {[ws.lastActivity.web ? t('admin.ws.activityWeb', { ago: f.ago(ws.lastActivity.web) }) : null, ws.lastActivity.mobile ? t('admin.ws.activityMobile', { ago: f.ago(ws.lastActivity.mobile) }) : null].filter(Boolean).join(' · ') || '—'}
            </Line>
            {ws.status === 'suspended' ? (
              <Line label={t('admin.ws.row.suspended')}>{[ws.suspendReason ? t(`admin.ws.suspend.reason.${ws.suspendReason}`) : null, ws.suspendNote, f.date(ws.suspendedAt)].filter(Boolean).join(' · ')}</Line>
            ) : null}
            {ws.deletionScheduledAt ? <Line label={t('admin.ws.row.deletion')}>{f.date(ws.deletionScheduledAt)}</Line> : null}
          </dl>
        </Panel>
        <Panel title={t('bo.shops.summary.history')} testId="bo-shop-summary-history">
          {history.isPending ? (
            <ListSkeleton rows={4} columns={2} label={t('common.loading')} />
          ) : history.isError ? (
            <AdminQueryError error={history.error} onRetry={() => void history.refetch()} />
          ) : !history.data.rows.length ? (
            <p className="ts-label-meta text-text-muted">{t('admin.ws.empty.audit')}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line-hairline">
              {history.data.rows.map((r) => (
                <li key={r.id} className="flex flex-col gap-0.5 py-2 text-[13px] first:pt-0">
                  <span className="flex flex-wrap items-center gap-2 ts-label-micro text-text-muted">
                    <span>{f.shortTime(r.at)}</span>
                    <Ltr>{r.action}</Ltr>
                  </span>
                  <span className="text-text-secondary">{[r.actor.type === 'system' ? t('admin.audit.system') : r.actor.name, r.target.label, r.reason].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
            </ul>
          )}
          <div>{tabLink('journal', t('bo.shops.summary.seeJournal'))}</div>
        </Panel>
      </div>
    </div>
  );
}
