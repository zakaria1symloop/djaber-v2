'use client';
// BO-10b — the record of one connected page (Figma `1164:47226`), in a side sheet (`?sheet=<id>`): its picture, the state of its
// connection with Meta, what the shop allowed, the agent that answers, the figures of the period (counts only — never a
// customer's name, phone or message), the messages Meta refused, its history. `GET /admin/bo/social/pages/:id`.
import type { BoSocialPageDto, BoSocialPeriod } from '@djaber/shared';
import { Button, buttonClass, FrameNote, ListSkeleton, Ltr, MonoChip, SectionLabel, SideSheet } from '@djaber/ui';
import type { ReactNode } from 'react';
import { AdminQueryError } from '@/features/admin/admin-page';
import { useAdminGet } from '@/features/admin/api';
import { useFormats } from '@/features/admin/ui';
import { BoIdentity } from '@/features/backoffice/kit';
import { Link } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { PAGE_STATE_TONE, pageState, releaseBlocker, tokenState, type TokenState } from './logic';

const TOKEN_TONE: Record<TokenState, 'neutral' | 'danger' | 'warning' | 'success'> = { none: 'neutral', expired: 'danger', soon: 'warning', valid: 'success' };

function Row({ label, chip, children, testId }: { label: string; chip?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <div className="flex items-start justify-between gap-3" data-testid={testId}>
      <div className="min-w-0">
        <dt className="text-[13px] text-text-secondary">{label}</dt>
        <dd className="mt-0.5 break-words text-[14px] font-medium text-text-primary">{children}</dd>
      </div>
      {chip ? <div className="shrink-0 pt-1">{chip}</div> : null}
    </div>
  );
}

export function SocialPageSheet({ id, period, onClose, onRelease, canRelease }: { id: string | null; period: BoSocialPeriod; onClose: () => void; onRelease: (page: BoSocialPageDto) => void; canRelease: boolean }) {
  const t = useT();
  const f = useFormats();
  const detail = useAdminGet<BoSocialPageDto>(id ? `/admin/bo/social/pages/${id}` : null, { period });
  const d = detail.data;
  const now = new Date();
  const state = d ? pageState(d) : null;
  const token = d ? tokenState(d.connection, now) : null;
  const blocker = d ? releaseBlocker(d) : null;

  return (
    <SideSheet
      open={!!id}
      onClose={onClose}
      title={d ? d.name : detail.isError ? t('state.detail.notFound.title') : t('common.loading')}
      subtitle={d ? `${t(`bo.social.platform.${d.platform}`)} · ${d.workspace.name} · ${d.workspace.plan.name} · ${t('bo.social.sheet.connectedOn', { date: f.short(d.connectedAt) })}` : undefined}
      headerAction={state ? <MonoChip tone={PAGE_STATE_TONE[state]}>{t(`bo.social.state.${state}`)}</MonoChip> : undefined}
      width={460}
      closeLabel={t('action.close')}
    >
      {!id ? null : detail.isPending ? (
        <ListSkeleton rows={5} columns={2} label={t('common.loading')} />
      ) : detail.isError || !d || !state || !token ? (
        <AdminQueryError error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <div className="flex flex-col gap-5" data-testid="bo-social-sheet">
          <div className="flex flex-wrap items-center justify-between gap-3" data-testid="bo-social-sheet-identity">
            <BoIdentity name={d.name} src={d.avatarUrl} size={48} sub={t(`bo.social.platform.${d.platform}`)} />
            <Link href={`/backoffice/shops/${d.workspace.id}`} className="block min-w-0 max-w-[200px] rounded-[8px] hover:opacity-80">
              <BoIdentity name={d.workspace.name} src={d.workspace.logoUrl} size={24} sub={d.workspace.plan.name} />
            </Link>
          </div>
          {state !== 'connected' ? (
            <p className="rounded-card border border-line-edge bg-ink-surface px-3 py-2 text-[13px] text-text-secondary" data-testid="bo-social-sheet-note">
              {t(`bo.social.sheet.note.${state}`)}
            </p>
          ) : null}

          <section className="flex flex-col gap-4">
            <SectionLabel>{t('bo.social.sheet.connection')}</SectionLabel>
            <dl className="flex flex-col gap-4">
              <Row label={t('bo.social.sheet.token')} chip={<MonoChip tone={TOKEN_TONE[token]}>{t(`bo.social.token.${token}`)}</MonoChip>} testId="bo-social-sheet-token">
                {d.connection.tokenExpiresAt ? (
                  <>
                    {t(token === 'expired' ? 'bo.social.sheet.tokenExpiredOn' : 'bo.social.sheet.tokenExpiresOn')} <Ltr>{f.shortTime(d.connection.tokenExpiresAt)}</Ltr>
                  </>
                ) : (
                  t('bo.social.sheet.tokenNoEnd')
                )}
                {d.connection.lastTokenCheckAt ? (
                  <span className="block text-[13px] font-normal text-text-secondary">
                    {t('bo.social.sheet.tokenChecked')} <Ltr>{f.shortTime(d.connection.lastTokenCheckAt)}</Ltr>
                  </span>
                ) : null}
              </Row>
              <Row
                label={t('bo.social.sheet.subscription')}
                chip={<MonoChip tone={d.connection.webhookSubscribed ? 'success' : 'danger'}>{t(d.connection.webhookSubscribed ? 'bo.social.sheet.subscribed' : 'bo.social.sheet.unsubscribed')}</MonoChip>}
                testId="bo-social-sheet-subscription"
              >
                {d.connection.lastInboundAt ? (
                  <>
                    {t('bo.social.sheet.lastInbound')} <Ltr>{f.shortTime(d.connection.lastInboundAt)}</Ltr>
                  </>
                ) : (
                  <span className="font-normal text-text-muted">{t('bo.social.sheet.noInbound')}</span>
                )}
              </Row>
              <Row label={t('bo.social.sheet.metaId')}>
                <Ltr>{d.externalId}</Ltr>
              </Row>
              {d.parent ? <Row label={t('bo.social.sheet.parent')}>{d.parent.name}</Row> : null}
              {d.children.length ? <Row label={t('bo.social.sheet.children')}>{d.children.map((c) => c.name).join(' · ')}</Row> : null}
            </dl>
          </section>

          <section className="flex flex-col gap-3">
            <SectionLabel>{t('bo.social.sheet.scopes')}</SectionLabel>
            {d.grantedScopes.length ? (
              <div className="flex flex-wrap gap-1.5" data-testid="bo-social-sheet-scopes">
                {d.grantedScopes.map((s) => (
                  <MonoChip key={s}>{s}</MonoChip>
                ))}
              </div>
            ) : (
              <p className="text-[13px] text-text-muted">{t('bo.social.sheet.noScopes')}</p>
            )}
          </section>

          <section className="flex flex-col gap-4">
            <SectionLabel>{t('bo.social.sheet.ai')}</SectionLabel>
            <dl>
              <Row
                label={t('bo.social.col.agent')}
                chip={d.agent ? <MonoChip tone={d.agent.isActive && d.agent.status === 'active' ? 'success' : 'warning'}>{t(d.agent.isActive && d.agent.status === 'active' ? 'bo.social.agent.answers' : 'bo.social.agent.paused')}</MonoChip> : null}
                testId="bo-social-sheet-agent"
              >
                {d.agent ? d.agent.name : <span className="font-normal text-text-muted">{t('bo.social.agent.none')}</span>}
              </Row>
            </dl>
          </section>

          <section className="flex flex-col gap-4" data-testid="bo-social-sheet-figures">
            <SectionLabel>{t(`bo.social.period.long.${d.period}`)}</SectionLabel>
            <dl className="flex flex-col gap-4">
              <Row label={t('bo.social.sheet.received')}>
                <Ltr>{f.num(d.figures.received)}</Ltr>
                {d.figures.aiRatePct !== null ? (
                  <>
                    {' · '}
                    {t('bo.social.sheet.aiAnswered', { count: f.num(d.figures.aiAnswered), pct: d.figures.aiRatePct })}
                  </>
                ) : null}
              </Row>
              <Row label={t('bo.social.sheet.orders')}>
                <Ltr>{f.num(d.figures.orders)}</Ltr>
              </Row>
              <Row label={t('bo.social.sheet.refused')}>
                <Ltr>{f.num(d.sends.failed)}</Ltr>
                <span className="block text-[13px] font-normal text-text-secondary">{t('bo.social.sheet.refusedDetail', { sent: f.num(d.sends.sent), skipped: f.num(d.sends.skippedWindow) })}</span>
              </Row>
              <Row label={t('bo.social.sheet.lastError')}>
                {d.lastError ? (
                  <>
                    <Ltr>{d.lastError.code}</Ltr>
                    <span className="block text-[13px] font-normal text-text-secondary">
                      <Ltr>{f.shortTime(d.lastError.at)}</Ltr>
                    </span>
                  </>
                ) : (
                  <span className="font-normal text-text-muted">{t('bo.social.sheet.noError')}</span>
                )}
              </Row>
            </dl>
          </section>

          <section className="flex flex-col gap-3" data-testid="bo-social-sheet-history">
            <SectionLabel>{t('bo.social.sheet.history')}</SectionLabel>
            {d.history.length ? (
              <ol className="flex flex-col gap-2.5">
                {d.history.map((h) => (
                  <li key={h.id} className="flex items-start justify-between gap-3 text-[13px]">
                    <span className="min-w-0">
                      {t.has(`channels.event.${h.kind}`) ? t(`channels.event.${h.kind}`) : h.kind}
                      {h.actorName || h.actorType === 'admin' ? <span className="block ts-label-micro uppercase text-text-muted">{h.actorType === 'admin' ? t('bo.social.sheet.byTeam') : h.actorName}</span> : null}
                    </span>
                    <span className="shrink-0 ts-label-meta text-text-secondary" dir="ltr">
                      {f.shortTime(h.at)}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-[13px] text-text-muted">{t('bo.social.sheet.noHistory')}</p>
            )}
          </section>

          <div className="flex flex-wrap gap-2">
            <Link href={`/backoffice/shops/${d.workspace.id}`} className={buttonClass()} data-testid="bo-social-sheet-shop">
              {t('bo.social.action.shop')}
            </Link>
            {canRelease ? (
              <Button variant="danger" disabled={blocker !== null} title={blocker ? t(`bo.social.release.blocked.${blocker}`) : undefined} onClick={() => onRelease(d)} data-testid="bo-social-sheet-release">
                {t('bo.social.action.release')}
              </Button>
            ) : null}
          </div>
          {canRelease && blocker ? <FrameNote>{t(`bo.social.release.blocked.${blocker}`)}</FrameNote> : null}
          <FrameNote>{t('bo.social.sheet.footnote')}</FrameNote>
        </div>
      )}
    </SideSheet>
  );
}
