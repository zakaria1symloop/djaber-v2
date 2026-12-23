'use client';
// BO-06b side sheet « Enregistrer un paiement » (`?sheet=<invoice id>`, docs/specs/15-back-office-v3.md §5.5): the
// invoice (shop, what it bills, amounts, state), the payments already received on it, and — for an invoice that still
// waits for money and a role that may write — the manual payment form (transfer / CCP / cash, reference, day, proof).
// Same endpoint and same rules as the old « Paiement manuel » dialog: `POST /admin/invoices/:id/mark-paid` (idempotent,
// audited `invoice.mark_paid`); the amount left pays the invoice and renews the subscription, a smaller one is a partial
// payment (200 ⚠ INVOICE_PARTIAL_PAYMENT), a bigger one is refused under the field.
import type { AdminInvoiceRowDto, AdminPaymentRowDto } from '@djaber/shared';
import { Button, EmptyState, Field, FormAlert, FrameNote, Input, ListSkeleton, Ltr, NumberInput, SegmentedControl, SheetSection, SideSheet, SubmitBlockedNote, toast } from '@djaber/ui';
import { useMutation } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { AdminQueryError } from '@/features/admin/admin-page';
import { adminWriteRaw, useAdminInvalidate, useAdminList } from '@/features/admin/api';
import { NO_ERRORS, toServerErrors, without, type ServerErrors } from '@/features/admin/dialog-kit';
import { usePlatform } from '@/features/admin/platform';
import { fullName, Money, useFormats } from '@/features/admin/ui';
import { Link } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { uploadWithProgress } from '@/lib/upload';
import { algiersToday, partlyPaid, paymentIssue } from './logic';
import { InvoiceState, methodLabel, openInvoicePdf, shopHref } from './parts';

const METHODS = ['manual_transfer', 'manual_ccp', 'manual_cash'] as const;
type Method = (typeof METHODS)[number];
/** every way of paying: the payments of an invoice are listed whoever took them (the route lists manual ones by default) */
const ALL_PROVIDERS = 'chargily,manual,google_play,app_store';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[130px_1fr] gap-3 text-[13px]">
      <dt className="pt-0.5 ts-label-micro uppercase text-text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

export function BoInvoiceSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  const t = useT();
  const f = useFormats();
  const { can } = usePlatform();
  const q = useAdminList<AdminInvoiceRowDto>('/admin/invoices', { id: id ?? '', pageSize: 25 }, { enabled: !!id });
  // the list keeps the previous answer while the next one loads: an invoice is shown only when it is the one asked for
  const found = id ? (q.data?.rows.find((i) => i.id === id) ?? null) : null;
  const loading = !!id && !found && (q.isPending || q.isPlaceholderData);
  const payable = !!found && can('admin.billing.write') && !!found.actions.find((a) => a.key === 'mark_paid' && a.enabled) && found.remaining > 0;
  const title = payable ? t('bo.payments.action.recordPayment') : (found?.number ?? (loading ? t('common.loading') : t('state.detail.notFound.title')));
  return (
    <SideSheet
      open={!!id}
      onClose={onClose}
      title={title}
      subtitle={found ? [found.number, found.workspace.name, f.money(payable ? found.remaining : found.amount)].join(' · ') : undefined}
      width={460}
      closeLabel={t('action.close')}
      headerAction={
        found ? (
          <Button size="sm" onClick={() => openInvoicePdf(t, found)} data-testid="bo-payments-sheet-pdf">
            {t('bo.payments.action.pdf')}
          </Button>
        ) : undefined
      }
    >
      {loading ? (
        <ListSkeleton rows={6} columns={2} label={t('common.loading')} />
      ) : q.isError && !found ? (
        <AdminQueryError error={q.error} onRetry={() => void q.refetch()} />
      ) : !found ? (
        <EmptyState title={t('state.detail.notFound.title')} description={t('bo.payments.sheet.notFound')} />
      ) : (
        <div className="flex flex-col gap-5" data-testid="bo-payments-sheet">
          <SheetSection label={t('bo.payments.col.invoice')}>
            <dl className="flex flex-col gap-2">
              <Row label={t('bo.payments.col.shop')}>
                <Link href={shopHref(found.workspace.id)} className="hover:underline">
                  {found.workspace.name}
                </Link>
              </Row>
              <Row label={t('bo.payments.col.for')}>{found.label}</Row>
              {found.subscription ? <Row label={t('admin.common.plan')}>{found.subscription.plan.name}</Row> : null}
              <Row label={t('admin.subs.col.state')}>
                <InvoiceState invoice={found} t={t} />
              </Row>
              <Row label={t('bo.payments.col.issued')}>{f.date(found.date)}</Row>
              {found.dueAt ? <Row label={t('bo.payments.col.due')}>{f.date(found.dueAt)}</Row> : null}
              <Row label={t('admin.subs.col.amount')}>
                <Money value={found.amount} />
              </Row>
              {partlyPaid(found) ? (
                <>
                  <Row label={t('bo.payments.sheet.received')}>
                    <Money value={found.amount - found.remaining} />
                  </Row>
                  <Row label={t('bo.payments.sheet.remaining')}>
                    <Money value={found.remaining} />
                  </Row>
                </>
              ) : null}
              {found.paidAt ? <Row label={t('bo.payments.sheet.paidAt')}>{`${f.date(found.paidAt)}${found.method ? ` · ${methodLabel(t, found.method)}` : ''}`}</Row> : null}
            </dl>
          </SheetSection>
          <ReceivedPayments invoice={found} />
          {payable ? <RecordPaymentForm key={`${found.id}:${found.remaining}`} invoice={found} onDone={onClose} /> : null}
        </div>
      )}
    </SideSheet>
  );
}

/** The payments already received on the invoice (`GET /admin/payments`, searched by its number, kept by its id). */
function ReceivedPayments({ invoice }: { invoice: AdminInvoiceRowDto }) {
  const t = useT();
  const f = useFormats();
  const q = useAdminList<AdminPaymentRowDto>('/admin/payments', { q: invoice.number, provider: ALL_PROVIDERS, status: 'paid', pageSize: 25 });
  const rows = (q.data?.rows ?? []).filter((p) => p.invoice?.id === invoice.id);
  return (
    <SheetSection label={t('bo.payments.sheet.payments')}>
      {q.isPending ? (
        <p className="ts-label-meta text-text-muted">{t('common.loading')}</p>
      ) : q.isError ? (
        <FormAlert>{t('state.list.error.title')}</FormAlert>
      ) : rows.length === 0 ? (
        <p className="text-[13px] text-text-muted" data-testid="bo-payments-sheet-no-payment">
          {t('bo.payments.sheet.noPayment')}
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5" data-testid="bo-payments-sheet-received">
          {rows.map((p) => (
            <li key={p.id} className="flex flex-col gap-0.5 rounded-card border border-line-edge px-3 py-2 text-[13px]">
              <span className="flex items-baseline justify-between gap-3">
                <span>{`${f.date(p.paidAt ?? p.createdAt)} · ${methodLabel(t, p.method ?? p.provider)}`}</span>
                <Money value={p.amount} />
              </span>
              <span className="flex flex-wrap items-baseline gap-x-3 ts-label-meta text-text-muted">
                {p.reference ? <Ltr>{p.reference}</Ltr> : null}
                {p.recordedBy ? <span>{t('bo.payments.sheet.recordedBy', { name: fullName(p.recordedBy) })}</span> : null}
                {p.proofUrl ? (
                  <a href={p.proofUrl} target="_blank" rel="noreferrer" className="text-accent-inbound hover:underline">
                    {t('bo.payments.sheet.proofOpen')}
                  </a>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </SheetSection>
  );
}

function RecordPaymentForm({ invoice, onDone }: { invoice: AdminInvoiceRowDto; onDone: () => void }) {
  const t = useT();
  const f = useFormats();
  const invalidate = useAdminInvalidate();
  const [method, setMethod] = useState<Method>('manual_transfer');
  const [reference, setReference] = useState('');
  const [amount, setAmount] = useState(String(invoice.remaining));
  const [paidAt, setPaidAt] = useState(algiersToday());
  const [proof, setProof] = useState<{ id: string; name: string } | null>(null);
  const [uploading, setUploading] = useState<number | null>(null);
  const [errors, setErrors] = useState<ServerErrors>(NO_ERRORS);
  const m = useMutation({ mutationFn: (body: unknown) => adminWriteRaw<{ remaining: number; reactivated: boolean }>(`/admin/invoices/${invoice.id}/mark-paid`, 'POST', body, true) });
  // the form is mounted per invoice and per amount left (`key`): a partial payment recorded elsewhere starts it again
  const n = Number(amount || 0);
  const issue = paymentIssue({ amount, reference, paidAt }, invoice.remaining);
  const partial = n > 0 && n < invoice.remaining;
  const edit = <T,>(field: string, set: (v: T) => void) => (v: T) => {
    setErrors((e) => without(e, field));
    set(v);
  };
  const upload = async (file: File) => {
    setErrors((e) => without(e, 'proofUploadId'));
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('kind', 'payment_proof');
      setUploading(0);
      const r = await uploadWithProgress<{ id: string }>('/uploads', fd, { onProgress: setUploading, platform: true });
      setProof({ id: r.data.id, name: file.name });
    } catch (e) {
      setErrors(toServerErrors(e, t, []));
    } finally {
      setUploading(null);
    }
  };
  const submit = async () => {
    if (issue || uploading !== null || m.isPending) return;
    setErrors(NO_ERRORS);
    try {
      const r = await m.mutateAsync({ method, reference: reference.trim(), amount: n, paidAt, ...(proof ? { proofUploadId: proof.id } : {}), reason: t('admin.subs.pay.auditReason', { reference: reference.trim() }) });
      void invalidate('/admin/subscriptions', '/admin/invoices', '/admin/payments', '/admin/workspaces', '/admin/audit-logs', '/admin/bo/payments');
      const warn = r.meta.warnings?.find((w) => w.code === 'INVOICE_PARTIAL_PAYMENT');
      if (warn) toast({ tone: 'warning', message: t('admin.subs.pay.partial', { remaining: f.money(Number(warn.params?.remaining ?? r.data?.remaining ?? 0)) }) });
      else toast(r.data?.reactivated ? t('admin.subs.pay.doneReactivated') : t('admin.subs.pay.done'));
      onDone();
    } catch (e) {
      // the form keeps what was typed; the refusal is written under its field, or above the button
      setErrors(toServerErrors(e, t, ['method', 'reference', 'amount', 'paidAt', 'proofUploadId']));
    }
  };
  const why =
    uploading !== null || m.isPending
      ? null
      : issue === 'amount'
        ? t('admin.common.why.required', { fields: t('admin.subs.pay.amount') })
        : issue === 'reference'
          ? t('admin.common.why.required', { fields: t('bo.payments.pay.reference') })
          : issue === 'date'
            ? t('admin.common.why.required', { fields: t('bo.payments.pay.date') })
            : null;
  return (
    <SheetSection label={t('bo.payments.action.recordPayment')}>
      <form
        className="flex flex-col gap-3"
        data-testid="bo-payments-pay-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label={t('bo.payments.col.method')} error={errors.fields.method}>
          <SegmentedControl<Method> label={t('bo.payments.col.method')} value={method} onChange={edit('method', setMethod)} options={METHODS.map((x) => ({ value: x, label: t(`bo.payments.method.${x}`) }))} />
        </Field>
        <Field
          label={t('admin.subs.pay.amount')}
          required
          htmlFor="bo-pay-amount"
          hint={partlyPaid(invoice) ? t('bo.payments.pay.remainingHint', { remaining: f.money(invoice.remaining), amount: f.money(invoice.amount) }) : t('bo.payments.pay.amountHint', { amount: f.money(invoice.amount) })}
          error={issue === 'tooMuch' ? t('admin.subs.pay.tooMuch', { max: f.money(invoice.remaining) }) : errors.fields.amount}
        >
          <NumberInput id="bo-pay-amount" value={amount} onValueChange={edit('amount', setAmount)} />
        </Field>
        <Field label={t('bo.payments.pay.reference')} required htmlFor="bo-pay-ref" error={errors.fields.reference}>
          <Input id="bo-pay-ref" dir="ltr" value={reference} onChange={(e) => edit('reference', setReference)(e.target.value)} />
        </Field>
        <Field label={t('bo.payments.pay.date')} required htmlFor="bo-pay-date" error={errors.fields.paidAt}>
          <Input id="bo-pay-date" type="date" value={paidAt} onChange={(e) => edit('paidAt', setPaidAt)(e.target.value)} className="[color-scheme:dark]" />
        </Field>
        <Field label={t('bo.payments.pay.proof')} htmlFor="bo-pay-proof" error={errors.fields.proofUploadId}>
          <label className="flex h-10 cursor-pointer items-center truncate rounded-card border border-line-edge bg-ink-surface px-3 text-[13px] text-text-secondary hover:border-line-lit">
            <input id="bo-pay-proof" type="file" accept="image/*,application/pdf" className="sr-only" onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
            {uploading !== null ? <Ltr>{`${uploading} %`}</Ltr> : proof ? t('bo.payments.pay.proofReplace', { name: proof.name }) : t('admin.subs.pay.proofPick')}
          </label>
        </Field>
        {partial ? <FormAlert tone="warning">{t('admin.subs.pay.partialHint', { remaining: f.money(invoice.remaining - n) })}</FormAlert> : null}
        <FrameNote>{t('admin.subs.pay.note')}</FrameNote>
        {errors.form ? <FormAlert>{errors.form}</FormAlert> : null}
        {why ? (
          <SubmitBlockedNote id="bo-pay-why">
            <span data-testid="bo-payments-pay-why">{why}</span>
          </SubmitBlockedNote>
        ) : null}
        <Button type="submit" variant="primary" className="w-full justify-center" loading={m.isPending} disabled={!!issue || uploading !== null} aria-describedby={why ? 'bo-pay-why' : undefined} data-testid="bo-payments-pay-submit">
          {partial ? t('admin.subs.pay.submitPartial') : t('bo.payments.pay.submit')}
        </Button>
      </form>
    </SheetSection>
  );
}
