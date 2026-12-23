'use client';
// BO-07b — the detail of one line of the journal (Figma `1164:45580`), in a side sheet (`?sheet=<id>`): who, where
// (inside which shop, and how when an administrator was acting in it), on what, the reason, what changed (before /
// after, field by field), the context (session, device, address). Read-only: nothing of the journal is ever changed.
import type { AuditLogDto } from '@djaber/shared';
import { Button, buttonClass, FrameNote, ListSkeleton, Ltr, MonoChip, SectionLabel, SideSheet, toast } from '@djaber/ui';
import type { ReactNode } from 'react';
import { AdminQueryError } from '@/features/admin/admin-page';
import { useAdminGet } from '@/features/admin/api';
import { useFormats } from '@/features/admin/ui';
import { BoThumb } from '@/features/backoffice/kit';
import { Link } from '@/i18n/navigation';
import { useT, type TFunction } from '@/lib/i18n';
import { actionKey, changedFields, deviceOf, journalOrigin, roleKey, sessionMinutes, sessionOpen, shownValue } from './logic';

export const ORIGIN_TONE = { team: 'info', in_shop: 'warning', shop: 'neutral', ai: 'success', system: 'neutral', api: 'neutral' } as const;

/** « Zakaria A. » for a person, « Système » / « Agent IA » / « Clé API » for the others. */
export const actorName = (r: AuditLogDto, t: TFunction): string => {
  if (r.actor.id && r.actor.name.trim()) return r.actor.name;
  const origin = journalOrigin(r);
  return origin === 'ai' || origin === 'api' || origin === 'system' ? t(`bo.journal.actor.${origin}`) : r.actor.name || '—';
};
/** The sentence of an action, or its slug when no text names it yet. */
export const actionLabel = (slug: string, t: TFunction): string => (t.has(actionKey(slug)) ? t(actionKey(slug)) : slug);
export const roleLabel = (r: AuditLogDto, t: TFunction): string | null => {
  const key = roleKey(r, (k) => t.has(k));
  return key ? t(key) : null;
};

function Block({ label, chip, children }: { label: string; chip?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <dt className="text-[13px] text-text-secondary">{label}</dt>
        <dd className="mt-0.5 break-words text-[14px] font-medium text-text-primary">{children}</dd>
      </div>
      {chip ? <div className="shrink-0 pt-1">{chip}</div> : null}
    </div>
  );
}

function Value({ v, t }: { v: unknown; t: TFunction }) {
  const s = shownValue(v);
  return (
    <div className="min-h-9 min-w-0 break-words rounded-card border border-line-edge bg-ink-surface px-3 py-2 text-[13px]" dir="auto">
      {s === null ? <span className="text-text-muted">—</span> : typeof s === 'boolean' ? t(s ? 'common.yes' : 'common.no') : s}
    </div>
  );
}

export function JournalSheet({ id, onClose, onSession }: { id: string | null; onClose: () => void; onSession: (sessionId: string) => void }) {
  const t = useT();
  const f = useFormats();
  const detail = useAdminGet<AuditLogDto>(id ? `/admin/audit-logs/${id}` : null);
  const d = detail.data;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast(t('bo.journal.detail.linkCopied'));
    } catch {
      toast({ tone: 'danger', message: t('bo.journal.detail.linkNotCopied') });
    }
  };
  const session = d?.context.impersonation ?? null;
  const fields = d ? changedFields(d.before, d.after) : [];
  const device = d ? deviceOf(d.context.userAgent) : null;
  const now = new Date();
  const origin = d ? journalOrigin(d) : null;
  const role = d ? roleLabel(d, t) : null;
  const ws = d?.target.workspace ?? null;

  return (
    <SideSheet
      open={!!id}
      onClose={onClose}
      title={d ? actionLabel(d.action, t) : detail.isError ? t('state.detail.notFound.title') : t('common.loading')}
      subtitle={d ? <Ltr>{f.dateTime(d.at)}</Ltr> : undefined}
      width={460}
      closeLabel={t('action.close')}
    >
      {!id ? null : detail.isPending ? (
        <ListSkeleton rows={5} columns={2} label={t('common.loading')} />
      ) : detail.isError || !d ? (
        <AdminQueryError error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <div className="flex flex-col gap-5" data-testid="bo-journal-detail">
          <dl className="flex flex-col gap-4">
            <Block label={t('bo.journal.col.who')} chip={origin ? <MonoChip tone={ORIGIN_TONE[origin]}>{t(`bo.journal.origin.chip.${origin}`)}</MonoChip> : null}>
              <span className="flex min-w-0 items-center gap-2">
                {/* a person has a photo; the system, the AI and an API key have none */}
                {d.actor.id ? <BoThumb src={d.actor.avatarUrl} name={actorName(d, t)} size={28} /> : null}
                <span className="min-w-0">
                  {actorName(d, t)}
                  {role ? <span className="font-normal text-text-secondary"> · {role}</span> : null}
                </span>
              </span>
            </Block>
            {ws || session ? (
              <Block label={t('bo.journal.detail.where')} chip={session ? <MonoChip tone="warning">{t('bo.journal.inShop.chip')}</MonoChip> : null}>
                <span data-testid="bo-journal-detail-where" className="flex min-w-0 items-center gap-2">
                  {ws ? <BoThumb src={ws.logoUrl} name={ws.name} size={28} /> : null}
                  <span className="min-w-0">{session ? t(`bo.journal.detail.inShop.${session.mode}`, { shop: ws?.name ?? '—' }) : t('bo.journal.detail.shop', { shop: ws?.name ?? '—' })}</span>
                </span>
              </Block>
            ) : null}
            <Block label={t('bo.journal.detail.target')}>
              <span dir="auto">{d.target.label || '—'}</span>
            </Block>
            <Block label={t('bo.journal.detail.reason')}>
              <span dir="auto" data-testid="bo-journal-detail-reason">
                {d.reason ?? '—'}
              </span>
            </Block>
            {session ? (
              <Block label={t('bo.journal.detail.sessionReason')} chip={session.ticket ? <MonoChip>{session.ticket.number}</MonoChip> : null}>
                <span dir="auto" data-testid="bo-journal-detail-session-reason">
                  {session.reason ?? '—'}
                </span>
              </Block>
            ) : null}
          </dl>

          <section className="flex flex-col gap-3" data-testid="bo-journal-detail-changes">
            <SectionLabel>{t('bo.journal.detail.changed')}</SectionLabel>
            {fields.length === 0 ? (
              <p className="text-[13px] text-text-muted">{t('bo.journal.detail.noChange')}</p>
            ) : (
              fields.map((x) => (
                <div key={x.key} className="flex flex-col gap-1.5">
                  <div className="ts-label-micro text-text-muted" dir="ltr">
                    {x.key}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="flex min-w-0 flex-col gap-1">
                      <span className="ts-label-micro uppercase text-text-muted">{t('admin.audit.detail.before')}</span>
                      <Value v={x.before} t={t} />
                    </div>
                    <div className="flex min-w-0 flex-col gap-1">
                      <span className="ts-label-micro uppercase text-text-muted">{t('admin.audit.detail.after')}</span>
                      <Value v={x.after} t={t} />
                    </div>
                  </div>
                </div>
              ))
            )}
          </section>

          <section className="flex flex-col gap-4">
            <SectionLabel>{t('bo.journal.detail.context')}</SectionLabel>
            <dl className="flex flex-col gap-4">
              {session ? (
                <Block
                  label={t('bo.journal.detail.session')}
                  chip={<MonoChip tone={sessionOpen(session, now) ? 'warning' : 'info'}>{sessionOpen(session, now) ? t('bo.journal.detail.sessionOpen') : t('bo.journal.detail.sessionMinutes', { minutes: sessionMinutes(session, now) })}</MonoChip>}
                >
                  <span data-testid="bo-journal-detail-session">
                    <Ltr>{f.shortTime(session.startedAt)}</Ltr>
                    {session.endedAt ? (
                      <>
                        {' '}
                        <span aria-hidden className="rtl:-scale-x-100">→</span> <Ltr>{f.shortTime(session.endedAt)}</Ltr>
                      </>
                    ) : null}
                    {' · '}
                    {t('bo.journal.detail.sessionActions', { count: session.actionsCount })}
                    {' · '}
                    {t(`bo.journal.detail.mode.${session.mode}`)}
                  </span>
                </Block>
              ) : null}
              <Block label={t('bo.journal.detail.device')}>
                {device ? <Ltr>{[device.browser, device.os].filter(Boolean).join(' · ')}</Ltr> : <span className="font-normal text-text-muted">{origin === 'system' || origin === 'ai' ? t('bo.journal.detail.deviceAuto') : t('bo.journal.detail.deviceUnknown')}</span>}
              </Block>
              <Block label={t('bo.journal.detail.ip')} chip={d.context.twoFactor ? <MonoChip tone="success">{t('bo.journal.detail.twoFactor')}</MonoChip> : null}>
                {d.context.ip ? <Ltr>{d.context.ip}</Ltr> : <span className="font-normal text-text-muted">—</span>}
              </Block>
            </dl>
          </section>

          <div className="flex flex-wrap gap-2">
            {session ? (
              <Button onClick={() => onSession(session.sessionId)} data-testid="bo-journal-detail-session-lines">
                {t('bo.journal.detail.sessionLines', { count: session.actionsCount })}
              </Button>
            ) : null}
            {ws ? (
              <Link href={`/backoffice/shops/${ws.id}`} className={buttonClass()} data-testid="bo-journal-detail-shop">
                {t('bo.journal.action.shop')}
              </Link>
            ) : null}
            <Button onClick={() => void copy()} data-testid="bo-journal-detail-copy">
              {t('bo.journal.detail.copyLink')}
            </Button>
          </div>
          <FrameNote>{t('bo.journal.detail.note')}</FrameNote>
        </div>
      )}
    </SideSheet>
  );
}
