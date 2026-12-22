'use client';
// ADM-11 "Traitement — {type} signalé(e) par {auteur}" (03 SAFE-08): read-only masked extract, one decision
// (confirmer le blocage · liste noire plateforme · signaler à Meta · rejeter), an audited note (≥ 10 chars,
// ADMIN_REASON_REQUIRED), "Clore & notifier {auteur}" / "Demander plus d'infos" (`POST /admin/reports/:id/decide`).
// Errors stay in the panel; the note is guarded on leave.
import { formatDateTime, type AppLocale, type ReportAdminDto } from '@djaber/shared';
import { Button, FormAlert, NotFoundState, Pill, ReportExcerpt, Skeleton, Textarea, toast } from '@djaber/ui';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { AdminQueryError } from '@/features/admin/admin-page';
import { usePlatform } from '@/features/admin/platform';
import { Link } from '@/i18n/navigation';
import { ApiError } from '@/lib/api';
import { reasonText } from '@/lib/actions';
import { errorMessage, useLeaveGuard } from '@/lib/forms';
import { useLocaleCode, useT, type TFunction } from '@/lib/i18n';
import { safetyApi, useReport, useSafetyRefresh } from './api';
import { blockedWordOfReport, decisionOffered, decisionOffKey, excerptTime, isOpenReport, PANEL_DECISIONS, systemReportDetails, type PanelDecision } from './logic';

export const reporterName = (t: TFunction, r: Pick<ReportAdminDto, 'reporter' | 'reporterKind'>) =>
  r.reporter ? `${r.reporter.firstName} ${r.reporter.lastName}`.trim() : t(`adminSafety.reporter.${r.reporterKind}`);

/**
 * The grey line of a report: the reporter's own words, or — for a report opened by a platform auto-rule — the rule said in
 * words (it read « blocked_by_workspaces:3:7d — blacklist proposed », fix 22/12).
 */
export const reportDetails = (t: TFunction, r: Pick<ReportAdminDto, 'reporterKind' | 'details'>): string | null => {
  const sys = systemReportDetails(r);
  if (sys) return t(`adminSafety.systemDetails.${sys.rule}`, { count: sys.count, days: sys.days });
  const word = blockedWordOfReport(r);
  return word ? t('adminSafety.systemDetails.blocked_word', { word }) : r.details;
};

export function TreatmentPanel({ id, fallback, canWrite }: { id: string; fallback?: ReportAdminDto; canWrite: boolean }) {
  const t = useT();
  const q = useReport(id);
  const frame = (children: React.ReactNode) => (
    <section data-testid="report-panel" className="rounded-card border border-line-edge bg-ink-surface p-4 md:p-5">
      {children}
    </section>
  );
  if (q.isPending && !fallback) return frame(<Skeleton className="h-40 w-full" />);
  if (q.isError && !q.data) {
    return frame(
      q.error instanceof ApiError && q.error.status === 404 ? <NotFoundState title={t('state.detail.notFound.title')} description={t('adminSafety.panel.notFound')} /> : <AdminQueryError error={q.error} onRetry={() => void q.refetch()} />,
    );
  }
  const r = (q.data ?? fallback)!;
  // one body per report, whatever its status becomes: a decision refused because a colleague decided first (409) refreshes
  // the report — the refusal and the note typed must survive that refresh (run of 22/12, SAF-010: both were erased)
  return frame(<Body key={r.id} report={r} canWrite={canWrite} refetch={() => void q.refetch()} />);
}

/**
 * Two moderators on one report (12 « Modifié par quelqu'un d'autre », draft kept): under the colleague's decision, the
 * refusal in words and the note this moderator had typed — not sent, kept so it can be read and copied.
 */
export function LostDecision({ error, note }: { error: string | null; note: string }) {
  const t = useT();
  const kept = note.trim();
  if (!error && !kept) return null;
  const label = t.has('adminSafety.panel.noteKept') ? t('adminSafety.panel.noteKept') : t('adminSafety.panel.note');
  return (
    <div className="mt-3 flex flex-col gap-2" data-testid="report-lost-decision">
      {error ? <FormAlert>{error}</FormAlert> : null}
      {kept ? (
        <>
          <p className="ts-label-meta text-text-muted">{label}</p>
          <Textarea className="min-h-16 py-2" aria-label={label} value={note} readOnly data-testid="report-note-kept" />
        </>
      ) : null}
    </div>
  );
}

/** The address of the audited read-only viewer of the reported conversation (04 §13 « Evidence »), when the report has one. */
export const reportConversationHref = (r: Pick<ReportAdminDto, 'target'>): string | null => {
  const id = r.target.meta?.conversationId;
  return id ? `/admin/viewers/conversations/${id}` : null;
};

function Body({ report: r, canWrite, refetch }: { report: ReportAdminDto; canWrite: boolean; refetch: () => void }) {
  const t = useT();
  const locale = useLocaleCode() as AppLocale;
  const refresh = useSafetyRefresh();
  const [decision, setDecision] = useState<PanelDecision | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const open = isOpenReport(r);
  const who = reporterName(t, r);
  const { can } = usePlatform();
  const viewerHref = reportConversationHref(r);
  const { guard } = useLeaveGuard(open && note.trim().length > 0, t('adminSafety.panel.title', { type: t(`adminSafety.type.${r.type}`), reporter: who }));
  const send = useMutation({ mutationFn: (d: PanelDecision) => safetyApi.decide(r.id, { decision: d, note: note.trim(), notifyReporter: d !== 'more_info' }) });
  const run = async (d: PanelDecision | null) => {
    setError(null);
    if (!d) return setError(t('adminSafety.panel.choose'));
    try {
      await send.mutateAsync(d);
      // « auteur notifié » only when someone was: a system report has no author, an anonymous customer no address
      const told = d !== 'more_info' && (r.reporterKind === 'merchant_user' || (r.reporterKind === 'end_customer' && !!r.reporterEmail));
      toast({ tone: 'success', message: [t(`adminSafety.toast.${d}`), told ? t('adminSafety.toast.authorNotified') : null].filter(Boolean).join(' · ') });
      setNote('');
      void refresh();
    } catch (e) {
      const taken = e instanceof ApiError && e.status === 409 && e.code === 'CONFLICT';
      // a colleague decided first: said in words, here, and the panel re-reads the report (the note typed is kept)
      setError(taken && t.has('adminSafety.panel.conflict') ? t('adminSafety.panel.conflict') : errorMessage(e, t));
      if (e instanceof ApiError && e.status === 409) {
        void refresh();
        refetch();
      }
    }
  };
  // full-test 15/11 ADMIN-19.5: authors and signals in words, never `system : « » ` lines nor `MERCHANT_REPORTS_30D:1`
  const lines = r.excerpt.filter((l) => l.text.trim()).map((l) => ({ author: t.has(`adminSafety.author.${l.author}`) ? t(`adminSafety.author.${l.author}`) : l.author, text: l.text, time: excerptTime(l.at), reported: l.reported }));
  const signals = r.signals.map((sig) => signalText(t, sig)).filter((x): x is string => !!x);
  const workspace = r.workspace ? ` (${r.workspace.name})` : '';
  const details = reportDetails(t, r);
  return (
    <div data-report={r.id} data-status={r.status}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-[15px] font-medium">{`${t('adminSafety.panel.title', { type: t(`adminSafety.type.${r.type}`), reporter: who })}${workspace}`}</h2>
        {open ? null : <Pill tone={r.status === 'actioned' ? 'success' : 'neutral'}>{t(`adminSafety.status.${r.status}`)}</Pill>}
      </header>
      <div className="mt-3 grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-2">
          <ReportExcerpt title={lines.length ? t('adminSafety.panel.excerpt', { count: lines.length }) : t('adminSafety.panel.excerptNone')} lines={lines} emptyLabel={details ?? t('adminSafety.panel.noExcerpt')} />
          {details && lines.length ? (
            <p className="ts-label-meta text-text-muted" data-testid="report-details">
              {details}
            </p>
          ) : null}
          {signals.length ? <p className="ts-label-micro text-accent-starred">{signals.join(' · ')}</p> : null}
          {/* 04 §13 « Evidence »: the full number is never shown here — « Afficher » (super admin, reason, audited
              `viewer.unmask`) lives in the read-only viewer of the conversation, one click away (run of 22/12, SAF-007) */}
          {viewerHref && can('admin.workspaces.read') && t.has('adminSafety.panel.openConversation') ? (
            <p className="ts-label-meta text-text-muted">
              <Link href={viewerHref} className="text-accent-inbound hover:underline" data-testid="report-open-conversation">
                {t('adminSafety.panel.openConversation')}
              </Link>
              {t.has('adminSafety.panel.openConversationHint') ? ` · ${t('adminSafety.panel.openConversationHint')}` : ''}
            </p>
          ) : null}
        </div>
        <div>
          <div className="ts-label-micro uppercase text-text-muted">{t('adminSafety.panel.decision')}</div>
          {open ? (
            <>
              <div role="radiogroup" aria-label={t('adminSafety.panel.decision')} className="mt-2 flex flex-col gap-2" data-testid="report-decision">
                {PANEL_DECISIONS.map((d) => {
                  const o = decisionOffered(r, d);
                  if (!o.offered) return null;
                  const off = !canWrite || !o.enabled;
                  // 21/12: a greyed decision says why under its label, in words (it was a hover text reading « Vérifiez les
                  // champs. »). The role refusal is said once under the group (« Lecture seule… »).
                  const offKey = decisionOffKey(o);
                  const why = o.enabled || o.reasonCode === 'FORBIDDEN' ? null : offKey && t.has(offKey) ? t(offKey) : o.reasonCode ? reasonText(t, o.reasonCode) : t('actions.reason.unavailable');
                  const whyId = `report-${r.id}-${d}-why`;
                  return (
                    <label key={d} className={`flex items-start gap-2 text-[14px] ${off ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                      <input type="radio" name={`report-${r.id}`} value={d} checked={decision === d} disabled={off} onChange={() => setDecision(d)} className="mt-1 size-3.5 shrink-0 accent-white" data-decision={d} aria-describedby={why ? whyId : undefined} />
                      <span className="min-w-0">
                        <span className={off ? 'text-text-muted' : undefined}>{t(`adminSafety.decision.${d}`, { reporter: who })}</span>
                        {why ? (
                          <span id={whyId} className="mt-0.5 block ts-label-meta text-text-muted" data-testid={`report-decision-off-${d}`}>
                            {why}
                          </span>
                        ) : null}
                        {/* 21/12: « Signaler à Meta » only records the decision (no call to Meta, and no address of Meta's tool is
                            configured: no link) — the panel says so before the report is closed */}
                        {d === 'reported_to_meta' && decision === d ? (
                          <span className="mt-0.5 block ts-label-meta text-text-muted" data-testid="report-decision-meta-hint">
                            {t('adminSafety.decisionHint.reported_to_meta')}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </div>
              <Textarea className="mt-3 min-h-16 py-2" aria-label={t('adminSafety.panel.note')} placeholder={t('adminSafety.panel.note')} value={note} onChange={(e) => setNote(e.target.value)} disabled={!canWrite} maxLength={500} data-testid="report-note" />
              {error ? <FormAlert className="mt-3">{error}</FormAlert> : null}
              {canWrite ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button variant="primary" onClick={() => void run(decision)} loading={send.isPending && send.variables !== 'more_info'} data-testid="report-close">
                    {r.reporterKind === 'system' ? t('adminSafety.panel.close') : t('adminSafety.panel.closeNotify', { reporter: who })}
                  </Button>
                  <Button variant="ghost" onClick={() => void run('more_info')} loading={send.isPending && send.variables === 'more_info'} data-testid="report-more-info">
                    {t('adminSafety.panel.moreInfo')}
                  </Button>
                </div>
              ) : (
                <p className="mt-3 ts-label-meta text-text-muted">{t('adminSafety.panel.readOnly')}</p>
              )}
            </>
          ) : (
            <p className="mt-2 text-[13px] text-text-secondary" data-testid="report-decided">
              {[r.decision ? t(`adminSafety.decision.${r.decision}`, { reporter: who }) : null, r.resolvedAt ? formatDateTime(r.resolvedAt, locale) : null].filter(Boolean).join(' · ')}
              {r.decisionNote ? <span className="mt-1 block">« {r.decisionNote} »</span> : null}
            </p>
          )}
          {open ? null : <LostDecision error={error} note={note} />}
        </div>
      </div>
      {guard}
    </div>
  );
}

/** `merchant_reports_30d:3` ⇒ « 3 signalements sur cette boutique en 30 j »; an unknown signal is left out (UX-059). */
export function signalText(t: TFunction, signal: string): string | null {
  const [code, n] = signal.split(':');
  const key = `adminSafety.signal.${code}`;
  if (!code || !t.has(key)) return null;
  return t(key, { count: n !== undefined && /^\d+$/.test(n) ? Number(n) : 0 });
}
