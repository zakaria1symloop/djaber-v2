'use client';
// `/account/deletion` — Figma "PUB — Public account deletion page (djaber.ai/compte/suppression)" (981:41968), PUB-06,
// DEL-01, FL-22, AT-PUB-04. Without `?token`: explanation of the 3 steps + owner note, e-mail + consent, "Recevoir le
// lien de confirmation" → the same neutral "e-mail envoyé" answer always (also when rate-limited, 429). With the e-mail
// link `?token=`: confirm (export option) → deactivated + final date + export / "Annuler la suppression" → cancelled;
// LIEN EXPIRÉ (410 `ACCOUNT_DELETION_TOKEN_EXPIRED`); blocked (`ACCOUNT_OWNS_WORKSPACE`, `WORKSPACE_HAS_DEBT`,
// `ACCOUNT_DELETION_PENDING`); partial deletion ⇒ support link. After confirmation the URL carries the cancel token
// (valid until the date) so a reload keeps the page.
import { AccountDeletionPublicRequestSchema, formatDate, formatNumber, type AccountDeletionPublicDto, type AppLocale } from '@djaber/shared';
import { Button, Checkbox, EmailInput, ErrorState, Field, FormAlert, NumberedSteps, ProgressBar, Skeleton, buttonClass, cn } from '@djaber/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type HTMLAttributes } from 'react';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import { api, ApiError } from '@/lib/api';
import { useLocaleCode, useT } from '@/lib/i18n';
import { canStartExport, deletionView, exportPollMs, isBlockingCode, isDeletionToken, supportMailto } from './logic';
import { BOARD, LARGE_BUTTON, PageTitle, PublicPage, formStyle } from './page';

type Dto = AccountDeletionPublicDto;
type Blocked = { code: 'ACCOUNT_OWNS_WORKSPACE' | 'WORKSPACE_HAS_DEBT' | 'ACCOUNT_DELETION_PENDING'; params: Record<string, string | number> };

const deletionApi = {
  request: (b: { email: string; consent: true; locale: string }) => api<{ sent: true }>('/account-deletion/request', { method: 'POST', body: b }),
  state: (token: string) => api<Dto>(`/account-deletion/confirm/${encodeURIComponent(token)}`),
  confirm: (token: string, exportData: boolean) => api<Dto>(`/account-deletion/confirm/${encodeURIComponent(token)}`, { method: 'POST', body: { exportData } }),
  cancel: (token: string) => api<Dto>(`/account-deletion/cancel/${encodeURIComponent(token)}`, { method: 'POST', body: {} }),
  // UX-047: « Exporter mes données » during the grace (button of the page / of the confirmation e-mail, `&export=1`)
  exportData: (token: string) => api<Dto>(`/account-deletion/export/${encodeURIComponent(token)}`, { method: 'POST', body: {} }),
};

const Board = ({ className, ...rest }: HTMLAttributes<HTMLDivElement> & { 'data-state'?: string; 'data-code'?: string }) => <div className={cn(BOARD, formStyle, 'flex w-full flex-col gap-5 px-5 py-6 sm:px-8 sm:py-8', className)} {...rest} />;
const Message = ({ title, text }: { title: string; text: string }) => (
  <div className="flex flex-col gap-2.5">
    <h2 className="text-balance text-[22px] font-semibold leading-snug [overflow-wrap:anywhere]">{title}</h2>
    <p className="text-pretty text-[16px] leading-relaxed text-text-secondary [overflow-wrap:anywhere]">{text}</p>
  </div>
);

export function AccountDeletionPage() {
  const t = useT();
  const params = useSearchParams();
  const token = params.get('token');
  return (
    <PublicPage>
      <PageTitle title={t('public.deletion.title')} sub={token === null ? t('public.deletion.intro') : undefined} />
      {token !== null ? (
        <div className="w-full max-w-[640px]">
          <TokenFlow token={token} wantsExport={params.get('export') === '1'} />
        </div>
      ) : (
        <RequestFlow />
      )}
    </PublicPage>
  );
}

/* ---------- step 1: e-mail + consent ---------- */
function RequestFlow() {
  const t = useT();
  const locale = useLocaleCode();
  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; consent?: string }>({});
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: (b: { email: string; consent: true }) => deletionApi.request({ ...b, locale }),
    onSuccess: (_d, b) => setSentTo(b.email),
    onError: (e, b) => {
      // 429 RATE_LIMITED keeps the neutral answer (no hint that the address exists, 3 / h / IP)
      if (e instanceof ApiError && e.status === 429) return setSentTo(b.email);
      if (e instanceof ApiError && e.status === 422 && Object.keys(e.body.fields ?? {}).length) {
        const f = e.body.fields;
        return setErrors({ email: f.email ? t(f.email) : undefined, consent: f.consent ? t(f.consent) : undefined });
      }
      setFailure(e instanceof ApiError ? t('public.error.description', { ref: e.body.ref || '—' }) : t('toast.noConnection'));
    },
  });
  const submit = () => {
    setFailure(null);
    const parsed = AccountDeletionPublicRequestSchema.safeParse({ email, consent: consent || undefined });
    if (!parsed.success) {
      const f = parsed.error.flatten().fieldErrors;
      return setErrors({ email: f.email?.[0] ? t(f.email[0]) : undefined, consent: f.consent?.[0] ? t(f.consent[0]) : undefined });
    }
    setErrors({});
    send.mutate({ email: parsed.data.email, consent: true });
  };

  return (
    <div className="grid gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,500px)] lg:items-start xl:gap-x-24">
      <NumberedSteps
        aria-label={t('public.deletion.steps')}
        data-testid="deletion-steps"
        steps={[
          { id: '1', marker: '1', title: t('public.deletion.step1.title'), sub: t('public.deletion.step1.sub') },
          { id: '2', marker: '2', title: t('public.deletion.step2.title'), sub: t('public.deletion.step2.sub') },
          { id: '3', marker: '3', title: t('public.deletion.step3.title'), sub: t('public.deletion.step3.sub') },
          { id: 'owner', marker: '!', tone: 'warning', title: t('public.deletion.owner.title'), sub: t('public.deletion.owner.sub') },
        ]}
      />
      {sentTo ? (
        <Board data-testid="deletion-sent">
          <Message title={t('public.deletion.sent.title')} text={t('public.deletion.sent.text', { email: sentTo })} />
          <Button
            className={cn('self-start', LARGE_BUTTON)}
            onClick={() => {
              setSentTo(null);
              setEmail('');
              setConsent(false);
            }}
          >
            {t('public.deletion.sent.again')}
          </Button>
        </Board>
      ) : (
        <Board data-testid="deletion-form">
          <form
            noValidate
            className="flex flex-col gap-5"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <Field label={t('public.deletion.form.email')} htmlFor="del-email" error={errors.email}>
              <EmailInput id="del-email" value={email} maxLength={254} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!errors.email || undefined} />
            </Field>
            <div className="flex flex-col gap-1.5">
              <label className="flex items-start gap-3 text-text-secondary">
                <Checkbox className="mt-px shrink-0" checked={consent} onChange={(e) => setConsent(e.target.checked)} data-testid="del-consent" aria-invalid={!!errors.consent || undefined} />
                <span>{t('public.deletion.form.consent')}</span>
              </label>
              {errors.consent ? (
                <p role="alert" className="text-accent-alert">
                  {errors.consent}
                </p>
              ) : null}
            </div>
            {failure ? <FormAlert>{failure}</FormAlert> : null}
            <Button type="submit" variant="primary" loading={send.isPending} className="w-full" data-testid="del-submit">
              {t('public.deletion.form.submit')}
            </Button>
          </form>
        </Board>
      )}
      <PartialLink />
    </div>
  );
}

function PartialLink() {
  const t = useT();
  return (
    <div className="flex flex-col gap-1 border-t border-line-edge pt-6 lg:col-span-2" data-testid="deletion-partial">
      <a href={supportMailto(t('public.deletion.partial'))} className="w-fit text-[16px] text-text-primary underline decoration-line-lit underline-offset-4 hover:decoration-white">
        {t('public.deletion.partial')}
      </a>
      <span className="text-[15px] leading-relaxed text-text-muted">{t('public.deletion.partial.sub')}</span>
    </div>
  );
}

/* ---------- steps 2–3: the e-mail link ---------- */
function TokenFlow({ token: initial, wantsExport }: { token: string; wantsExport: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const [token, setToken] = useState(initial);
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const [exportData, setExportData] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const valid = isDeletionToken(token);
  const q = useQuery({
    queryKey: ['public', 'account-deletion', token],
    queryFn: () => deletionApi.state(token),
    enabled: valid,
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 1,
    refetchInterval: (query) => exportPollMs(query.state.data?.export?.status),
  });
  const [after, setAfter] = useState<Dto | null>(null);
  const d = after ?? q.data ?? null;
  const fail = (e: unknown) => {
    if (e instanceof ApiError && isBlockingCode(e.code)) return setBlocked({ code: e.code, params: e.body.params ?? {} });
    if (e instanceof ApiError && e.code === 'ACCOUNT_DELETION_TOKEN_EXPIRED') return setAfter(null), void q.refetch();
    setActionError(e instanceof ApiError ? e.message || t('public.error.description', { ref: e.body.ref || '—' }) : t('toast.noConnection'));
  };
  const confirm = useMutation({
    mutationFn: () => deletionApi.confirm(token, exportData),
    onSuccess: (r) => {
      setAfter(r);
      if (r.cancelToken) {
        // the confirmation link is single use: the page continues with the cancel token (reload-safe)
        setToken(r.cancelToken);
        router.replace(`${pathname}?token=${encodeURIComponent(r.cancelToken)}`, { scroll: false });
        setAfter(null);
      }
    },
    onError: fail,
  });
  const cancel = useMutation({ mutationFn: () => deletionApi.cancel(token), onSuccess: (r) => setAfter(r), onError: fail });
  const startExport = useMutation({
    mutationFn: () => deletionApi.exportData(token),
    // the query keeps polling the export until the file is ready
    onSuccess: (r) => (setAfter(null), qc.setQueryData(['public', 'account-deletion', token], r)),
    onError: fail,
  });
  // the e-mail button « Exporter mes données » opens the page with `&export=1`: the export starts once, then the URL drops it
  const autoExport = useRef(false);
  const graceData = q.data?.status === 'grace' ? q.data : null;
  useEffect(() => {
    if (!wantsExport || autoExport.current || !graceData) return;
    autoExport.current = true;
    if (canStartExport(graceData.export)) startExport.mutate();
    router.replace(`${pathname}?token=${encodeURIComponent(token)}`, { scroll: false });
  }, [wantsExport, graceData, startExport, router, pathname, token]);

  // full-test 15/11 PUBLIC-11: a cut / mistyped link (malformed, 404) is « invalide »; only a 410 is « expiré »
  const invalid = !valid || (q.error instanceof ApiError && q.error.status === 404);
  const expired = invalid || (q.error instanceof ApiError && (q.error.code === 'ACCOUNT_DELETION_TOKEN_EXPIRED' || q.error.status === 410));
  if (blocked) return <BlockedView blocked={blocked} />;
  if (expired) return <ExpiredView invalid={invalid} />;
  if (q.isPending && !after) return <TokenSkeleton />;
  if (q.isError && !after) {
    const ref = q.error instanceof ApiError ? q.error.body.ref || '—' : '—';
    return (
      <Board data-testid="deletion-state" data-state="error">
        <ErrorState className="!border-0 !bg-transparent !p-0" title={t('public.error.title')} description={t('public.error.description', { ref })} action={{ label: t('action.retry'), onClick: () => void q.refetch() }} />
      </Board>
    );
  }
  if (!d) return <TokenSkeleton />;
  const view = deletionView(d.status);
  if (view === 'blocked') return <BlockedView blocked={{ code: d.blockedReason ?? 'ACCOUNT_OWNS_WORKSPACE', params: {} }} />;
  if (view === 'cancelled') return <CancelledView />;
  if (view === 'done') return <ExpiredView />;
  if (view === 'grace')
    return (
      <GraceView
        d={d}
        busy={cancel.isPending}
        exporting={startExport.isPending}
        error={actionError}
        onCancel={() => (setActionError(null), cancel.mutate())}
        onExport={() => (setActionError(null), startExport.mutate())}
      />
    );
  return <ConfirmView d={d} exportData={exportData} setExportData={setExportData} busy={confirm.isPending} error={actionError} onConfirm={() => (setActionError(null), confirm.mutate())} />;
}

function TokenSkeleton() {
  const t = useT();
  return (
    <Board data-testid="deletion-state" data-state="loading">
      <div role="status" aria-label={t('common.loading')} aria-busy="true" className="flex flex-col gap-3">
        <Skeleton className="h-5 w-56" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-10 w-full" />
      </div>
    </Board>
  );
}

function ConfirmView({ d, exportData, setExportData, busy, error, onConfirm }: { d: Dto; exportData: boolean; setExportData: (v: boolean) => void; busy: boolean; error: string | null; onConfirm: () => void }) {
  const t = useT();
  const locale = useLocaleCode() as AppLocale;
  return (
    <Board data-testid="deletion-state" data-state="confirm">
      <Message
        title={t('public.deletion.confirm.title')}
        text={t('public.deletion.confirm.text', { email: d.emailMasked, date: formatDate(d.requestedAt, locale), expires: d.linkExpiresAt ? formatDate(d.linkExpiresAt, locale) : '—' })}
      />
      {d.ownedWorkspaces.length ? <p className="rounded-[10px] bg-ink-raised-high px-4 py-3 text-[15px] leading-relaxed [overflow-wrap:anywhere]">{t('public.deletion.confirm.owned', { names: d.ownedWorkspaces.map((w) => w.name).join(', ') })}</p> : null}
      <label className="flex items-start gap-3 text-text-secondary">
        <Checkbox className="mt-px shrink-0" checked={exportData} onChange={(e) => setExportData(e.target.checked)} data-testid="del-export" />
        <span>{t('public.deletion.confirm.export')}</span>
      </label>
      {error ? <FormAlert>{error}</FormAlert> : null}
      <Button variant="danger" loading={busy} onClick={onConfirm} className="w-full" data-testid="del-confirm">
        {t('public.deletion.confirm.submit')}
      </Button>
    </Board>
  );
}

function GraceView({ d, busy, exporting, error, onCancel, onExport }: { d: Dto; busy: boolean; exporting: boolean; error: string | null; onCancel: () => void; onExport: () => void }) {
  const t = useT();
  const locale = useLocaleCode() as AppLocale;
  const x = d.export;
  return (
    <Board data-testid="deletion-state" data-state="grace">
      <Message title={t('public.deletion.grace.title')} text={t('public.deletion.grace.text', { date: d.scheduledAt ? formatDate(d.scheduledAt, locale) : '—' })} />
      {x ? (
        <div className="flex flex-col gap-3 border-y border-line-edge py-5" data-testid="deletion-export" data-status={x.status}>
          <p className="ts-label-meta text-text-muted">{t('public.deletion.export.title')}</p>
          {x.status === 'done' && x.url ? (
            <div className="flex flex-wrap items-center gap-3">
              <a href={x.url} className={buttonClass({ variant: 'primary', className: LARGE_BUTTON })} data-testid="deletion-export-link">
                {t('public.deletion.export.ready')}
              </a>
              <span className="ts-label-meta text-text-muted">{x.expiresAt ? t('public.deletion.export.readyNote', { date: formatDate(x.expiresAt, locale) }) : t('public.deletion.export.readyShort')}</span>
            </div>
          ) : x.status === 'queued' || x.status === 'running' ? (
            <>
              <ProgressBar value={x.progress} label={t('public.deletion.export.running', { progress: formatNumber(x.progress) })} />
              <p className="text-[15px] text-text-secondary">{t('public.deletion.export.running', { progress: formatNumber(x.progress) })}</p>
            </>
          ) : (
            <p className="text-[15px] text-accent-alert">{t('public.deletion.export.failed')}</p>
          )}
        </div>
      ) : null}
      {error ? <FormAlert>{error}</FormAlert> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button loading={busy} onClick={onCancel} className={LARGE_BUTTON} data-testid="del-cancel">
          {t('public.deletion.grace.cancel')}
        </Button>
        {canStartExport(x) ? (
          <Button loading={exporting} onClick={onExport} className={LARGE_BUTTON} data-testid="del-export-start">
            {t('public.deletion.export.download')}
          </Button>
        ) : null}
        <Link href="/login" className="w-full py-2 text-[15px] text-text-secondary underline decoration-line-lit underline-offset-4 hover:text-text-primary">
          {t('public.deletion.grace.login')}
        </Link>
      </div>
    </Board>
  );
}

function CancelledView() {
  const t = useT();
  return (
    <Board data-testid="deletion-state" data-state="cancelled">
      <Message title={t('public.deletion.cancelled.title')} text={t('public.deletion.cancelled.text')} />
      <Link href="/login" className={buttonClass({ variant: 'primary', className: cn('self-start', LARGE_BUTTON) })}>
        {t('public.header.login')}
      </Link>
    </Board>
  );
}

function ExpiredView({ invalid = false }: { invalid?: boolean }) {
  const t = useT();
  return (
    <Board data-testid="deletion-state" data-state={invalid ? 'invalid' : 'expired'}>
      <Message title={invalid ? t('public.deletion.invalid.title') : t('public.deletion.expired.title')} text={invalid ? t('public.deletion.invalid.text') : t('public.deletion.expired.text')} />
      <Link href="/account/deletion" className={buttonClass({ variant: 'primary', className: cn('self-start', LARGE_BUTTON) })} data-testid="del-restart">
        {t('public.deletion.expired.action')}
      </Link>
    </Board>
  );
}

function BlockedView({ blocked }: { blocked: Blocked }) {
  const t = useT();
  const locale = useLocaleCode() as AppLocale;
  const kind = blocked.code === 'ACCOUNT_OWNS_WORKSPACE' ? 'owner' : blocked.code === 'WORKSPACE_HAS_DEBT' ? 'debt' : 'pending';
  const amount = Number(blocked.params.amount ?? 0);
  const date = typeof blocked.params.scheduledAt === 'string' && blocked.params.scheduledAt ? formatDate(blocked.params.scheduledAt, locale) : '—';
  return (
    <Board data-testid="deletion-state" data-state="blocked" data-code={blocked.code}>
      <Message title={t(`public.deletion.blocked.${kind}.title`)} text={t(`public.deletion.blocked.${kind}.text`, { amount: formatNumber(amount), date })} />
      <div className="flex flex-wrap gap-2.5">
        {kind === 'owner' ? (
          <Link href="/settings/danger" className={buttonClass({ variant: 'primary', className: LARGE_BUTTON })}>
            {t('public.deletion.blocked.settings')}
          </Link>
        ) : kind === 'debt' ? (
          // the unpaid invoice is paid from Plan & facturation ("Payer maintenant"), not from the danger zone
          <Link href="/settings/billing" className={buttonClass({ variant: 'primary', className: LARGE_BUTTON })} data-testid="deletion-pay-invoice">
            {t('public.deletion.blocked.billing')}
          </Link>
        ) : null}
        <a href={supportMailto(t('public.contact.subjectDeletion'))} className={buttonClass({ className: LARGE_BUTTON })}>
          {t('public.help.contact')}
        </a>
      </div>
    </Board>
  );
}
