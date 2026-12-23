'use client';
// BO-07c — « Exporter le journal » (Figma `1164:46578`): what (the filtered list or the whole journal), the two days,
// the format (signed CSV or JSON), with or without the before / after detail, why. `POST /admin/audit-logs/export`
// (`admin.audit.export`) answers a job; the file is signed (`# sha256=`) and the export is itself written in the journal.
import type { AdminAuditExportInput, AuditOrigin } from '@djaber/shared';
import { Field, Input, SegmentedControl, Switch } from '@djaber/ui';
import { useState } from 'react';
import { adminWrite, useAdminInvalidate, useAdminJobToast } from '@/features/admin/api';
import { AdminDialog, NO_ERRORS, toServerErrors, useOnOpen, without, type ServerErrors } from '@/features/admin/dialog-kit';
import { useFormats } from '@/features/admin/ui';
import { useT } from '@/lib/i18n';
import { exportRange, exportRangeProblem } from './logic';

export type JournalExportFilters = { from: string; to: string; period: string; workspaceId: string; actorId: string; origin: string; impersonationSessionId: string; q: string; action: string[]; entity: string[]; /** the « Rôle » filter */ actorRole: string[]; /** the switch « Dans une boutique par l'équipe » */ inShop: boolean };
type Scope = 'filtered' | 'all';
type Format = AdminAuditExportInput['format'];
const REASON_MAX = 500;

export function JournalExportDialog({ open, onClose, filters, total, filtered }: { open: boolean; onClose: () => void; filters: JournalExportFilters; /** lines of the list as it is filtered now */ total: number | null; /** the list has a search or a filter */ filtered: boolean }) {
  const t = useT();
  const f = useFormats();
  const track = useAdminJobToast();
  const invalidate = useAdminInvalidate();
  const [scope, setScope] = useState<Scope>('filtered');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [format, setFormat] = useState<Format>('csv_signed');
  const [includeDiff, setIncludeDiff] = useState(true);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<ServerErrors>(NO_ERRORS);
  const [pending, setPending] = useState(false);
  useOnOpen(open, () => {
    const range = exportRange(filters, new Date());
    setScope(filtered ? 'filtered' : 'all');
    setFrom(range.from);
    setTo(range.to);
    setFormat('csv_signed');
    setIncludeDiff(true);
    setReason('');
    setErrors(NO_ERRORS);
  });
  const problem = exportRangeProblem(from, to);

  const submit = async () => {
    setErrors(NO_ERRORS);
    setPending(true);
    try {
      const body: Record<string, unknown> = { format, from, to, includeDiff, ...(reason.trim() ? { reason: reason.trim() } : {}) };
      if (scope === 'filtered') {
        if (filters.workspaceId) body.workspaceId = filters.workspaceId;
        if (filters.actorId) body.actorId = filters.actorId;
        if (filters.origin) body.origin = filters.origin as AuditOrigin;
        if (filters.impersonationSessionId) body.impersonationSessionId = filters.impersonationSessionId;
        if (filters.action.length) body.action = filters.action;
        if (filters.entity.length) body.entity = filters.entity;
        if (filters.actorRole.length) body.actorRole = filters.actorRole;
        if (filters.inShop) body.impersonation = 'only';
        if (filters.q) body.q = filters.q;
      }
      const job = await adminWrite<{ jobId: string }>('/admin/audit-logs/export', 'POST', body, true);
      onClose();
      // the export is a line of the journal itself
      void invalidate('/admin/audit-logs');
      void track(() => Promise.resolve(job), { running: t('admin.audit.export.running'), done: t('admin.audit.export.done') });
    } catch (e) {
      setErrors(toServerErrors(e, t, ['from', 'to', 'reason', 'action', 'entity', 'actorRole']));
    } finally {
      setPending(false);
    }
  };

  return (
    <AdminDialog
      open={open}
      onClose={onClose}
      testId="bo-journal-export"
      size="md"
      title={t('bo.journal.export.title')}
      context={t('bo.journal.export.context')}
      submitLabel={t('bo.journal.export.submit')}
      disabled={problem !== null}
      disabledReason={problem ? t(`bo.journal.export.problem.${problem}`) : null}
      pending={pending}
      error={errors.form ?? errors.fields.action ?? errors.fields.entity ?? errors.fields.actorRole ?? null}
      onSubmit={() => void submit()}
    >
      <Field label={t('bo.journal.export.what')} hint={scope === 'filtered' && total !== null ? t('bo.journal.export.filteredHint', { count: total, countText: f.num(total) }) : scope === 'all' ? t('bo.journal.export.allHint') : undefined}>
        <SegmentedControl<Scope>
          label={t('bo.journal.export.what')}
          value={scope}
          onChange={setScope}
          options={[
            { value: 'filtered', label: t('bo.journal.export.scope.filtered') },
            { value: 'all', label: t('bo.journal.export.scope.all') },
          ]}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('common.from')} htmlFor="bo-journal-export-from" error={errors.fields.from}>
          <Input
            id="bo-journal-export-from"
            type="date"
            value={from}
            max={to || undefined}
            onChange={(e) => {
              setFrom(e.target.value);
              setErrors((x) => without(x, 'from'));
            }}
            className="[color-scheme:dark]"
          />
        </Field>
        <Field label={t('common.to')} htmlFor="bo-journal-export-to" error={errors.fields.to}>
          <Input
            id="bo-journal-export-to"
            type="date"
            value={to}
            min={from || undefined}
            onChange={(e) => {
              setTo(e.target.value);
              setErrors((x) => without(x, 'to'));
            }}
            className="[color-scheme:dark]"
          />
        </Field>
      </div>
      <Field label={t('bo.journal.export.format')}>
        <SegmentedControl<Format>
          label={t('bo.journal.export.format')}
          value={format}
          onChange={setFormat}
          options={[
            { value: 'csv_signed', label: t('bo.journal.export.format.csv_signed') },
            { value: 'json', label: t('bo.journal.export.format.json') },
          ]}
        />
      </Field>
      <div className="flex items-center justify-between gap-3 text-[14px]">
        <span>{t('bo.journal.export.includeDiff')}</span>
        <Switch checked={includeDiff} onCheckedChange={setIncludeDiff} label={t('bo.journal.export.includeDiff')} />
      </div>
      <Field label={t('bo.journal.export.reason')} htmlFor="bo-journal-export-reason" hint={errors.fields.reason ? undefined : t('bo.journal.export.reasonHint')} error={errors.fields.reason}>
        <Input
          id="bo-journal-export-reason"
          name="exportReason"
          value={reason}
          maxLength={REASON_MAX}
          placeholder={t('bo.journal.export.reasonPlaceholder')}
          onChange={(e) => {
            setReason(e.target.value);
            setErrors((x) => without(x, 'reason'));
          }}
        />
      </Field>
    </AdminDialog>
  );
}
