'use client';
// BO-09 — « Consignes générales » (Figma `1135:45318`, docs/specs/15-back-office-v3.md §5.6): the instructions every AI
// agent of every shop follows, written by Djaber's administrators. One editor (character counter, « Enregistrer » with a
// reason — each save is a version and a line of the Journal), then ONE list: the versions (who, when, why) with « Voir »
// and « Restaurer », filtered by the administrator who saved them (a picker that lists the platform team). The text applies to every shop from its next message (`GET|PUT /admin/bo/ai/instructions`,
// `POST /admin/bo/ai/instructions/restore`).
import type { AppLocale, BoAiInstructionsDto, BoAiInstructionsVersionDto } from '@djaber/shared';
import { ActionsMenu, Button, Card, FormAlert, FrameNote, MonoChip, SheetSection, SideSheet, Skeleton, Textarea, toast, type Column } from '@djaber/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { AdminQueryError } from '@/features/admin/admin-page';
import { adminKey, adminWrite, useAdminGet, useAdminInvalidate, type AdminList } from '@/features/admin/api';
import { AdminDialog, NO_ERRORS, ReasonField, reasonOk, toServerErrors, useOnOpen, type ServerErrors } from '@/features/admin/dialog-kit';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { Num, shortName, useFormats } from '@/features/admin/ui';
import { api } from '@/lib/api';
import { conflictOf } from '@/lib/conflict';
import { useLocaleCode, useT } from '@/lib/i18n';
import { relativeTime } from '@/lib/time';
import { useListState } from '@/lib/use-list-state';
import { useBoRelationFilter } from '../relation-filter';
import { canRestore, firstLine, instructionsDraft, localList, normalizeInstructions } from './logic';
import { aiFilterGroups } from './parts';
import { BO_AI_VERSIONS_LIST } from './specs';

const PATH = '/admin/bo/ai/instructions';
type Version = BoAiInstructionsVersionDto;

export function InstructionsTab({ draft, onDraft }: { draft: string | null; onDraft: (text: string | null) => void }) {
  const t = useT();
  const f = useFormats();
  const { can } = usePlatform();
  const write = can('admin.ai.write');
  const list = useListState(BO_AI_VERSIONS_LIST);
  const current = useAdminGet<BoAiInstructionsDto>(PATH);
  const who = (v: Pick<Version, 'changedBy'>) => shortName(v.changedBy) || t('bo.ai.instructions.someone');
  const versions = useQuery({
    queryKey: adminKey(PATH, {}),
    queryFn: () => api<BoAiInstructionsDto>(PATH),
    select: (d): AdminList<Version, unknown> => ({ ...localList(d.versions, list.state, { text: (v) => `v${v.version} ${v.reason ?? ''} ${who(v)}`, values: { changedById: (v) => v.changedBy?.id ?? '' }, sortValue: { version: (v) => v.version, chars: (v) => v.chars, by: (v) => who(v) } }), meta: {} }),
  });
  const savedBy = useBoRelationFilter(list, { key: 'changedById', label: t('bo.ai.filter.savedBy'), entity: 'admin', multi: true });
  const quick: AdminFilter[] = [{ ...savedBy, group: aiFilterGroups(t).version }];
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState<Version | null>(null);

  const data = current.data;
  const text = draft ?? data?.text ?? '';
  const state = instructionsDraft(text, data?.text ?? '', data?.maxChars ?? 8000);
  const opened = list.state.sheet ? (data?.versions.find((v) => String(v.version) === list.state.sheet) ?? null) : null;
  const restoreBlock = (v: Version) => {
    const why = canRestore(v, data?.text ?? '');
    return why ? t(`bo.ai.instructions.restoreBlocked.${why}`) : undefined;
  };

  const columns: Column<Version>[] = [
    {
      key: 'version',
      header: t('bo.ai.instructions.col.version'),
      sortKey: 'version',
      hideable: false,
      cell: (v) => (
        <span className="flex items-center gap-2">
          <span dir="ltr" className="font-mono">{`v${v.version}`}</span>
          <MonoChip tone={v.current ? 'success' : 'neutral'}>{t(v.current ? 'bo.ai.instructions.state.current' : 'bo.ai.instructions.state.past')}</MonoChip>
        </span>
      ),
    },
    { key: 'at', header: t('bo.ai.instructions.col.at'), cell: (v) => <span className="whitespace-nowrap">{f.dateTime(v.at)}</span> },
    { key: 'by', header: t('bo.ai.instructions.col.by'), sortKey: 'by', cell: (v) => who(v) },
    { key: 'reason', header: t('admin.common.reason'), cell: (v) => <span className="line-clamp-2 text-text-secondary">{v.reason || '—'}</span> },
    { key: 'text', header: t('bo.ai.instructions.col.text'), hideBelow: 'xl', cell: (v) => <span dir="auto" className="line-clamp-1 text-text-secondary">{v.chars ? firstLine(v.text) : t('bo.ai.instructions.emptyText')}</span> },
    { key: 'chars', header: t('bo.ai.instructions.col.chars'), sortKey: 'chars', align: 'end', hideBelow: 'lg', cell: (v) => <Num value={v.chars} /> },
  ];
  const menu = (v: Version) => (
    <ActionsMenu
      label={t('action.actions')}
      heading={t('bo.ai.instructions.versionN', { version: v.version })}
      actions={[
        { key: 'view', label: t('action.view'), onSelect: () => list.openSheet(String(v.version)) },
        ...(write ? [{ key: 'restore', label: t('action.restore'), onSelect: () => setRestoring(v), disabledReason: restoreBlock(v) }] : []),
      ]}
    />
  );

  return (
    <div className="flex flex-col gap-4" data-testid="bo-ai-tab-instructions">
      {current.isPending ? (
        <Skeleton className="h-[420px] rounded-card" />
      ) : current.isError && !data ? (
        <AdminQueryError error={current.error} onRetry={() => void current.refetch()} />
      ) : data ? (
        <Card className="flex flex-col gap-3 p-5" data-testid="bo-ai-instructions-editor">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="ts-display-s text-[18px]">{t('bo.ai.instructions.title')}</h2>
              <p className="mt-1 max-w-3xl text-[13px] text-text-muted">{t('bo.ai.instructions.lead')}</p>
            </div>
            <MonoChip tone={data.version ? 'success' : 'neutral'}>{data.version ? t('bo.ai.instructions.live', { version: data.version }) : t('bo.ai.instructions.none')}</MonoChip>
          </div>
          <Textarea
            id="bo-ai-instructions"
            dir="auto"
            rows={16}
            value={text}
            readOnly={!write}
            aria-label={t('bo.ai.instructions.title')}
            aria-invalid={state.over || undefined}
            aria-describedby="bo-ai-instructions-count"
            placeholder={write ? t('bo.ai.instructions.placeholder') : t('bo.ai.instructions.emptyText')}
            onChange={(e) => onDraft(e.target.value === data.text ? null : e.target.value)}
            className="min-h-[280px] font-mono text-[13px] leading-6"
          />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span id="bo-ai-instructions-count" data-testid="bo-ai-instructions-count" role="status" className={`ts-label-micro ${state.over ? 'text-accent-alert' : state.near ? 'text-accent-starred' : 'text-text-muted'}`}>
              {state.over ? t('bo.ai.instructions.over', { over: f.num(-state.left), max: f.num(data.maxChars) }) : t('bo.ai.instructions.count', { chars: f.num(state.chars), max: f.num(data.maxChars) })}
            </span>
            <span className="ts-label-micro text-text-muted">{data.updatedAt ? t('bo.ai.instructions.savedBy', { name: shortName(data.updatedBy) || t('bo.ai.instructions.someone'), date: f.dateTime(data.updatedAt) }) : t('bo.ai.instructions.neverSaved')}</span>
          </div>
          {state.clears ? <FormAlert tone="warning">{t('bo.ai.instructions.clears')}</FormAlert> : null}
          <div className="flex flex-wrap items-center gap-3 border-t border-line-hairline pt-3">
            <FrameNote className="min-w-0 flex-1">{t(write ? 'bo.ai.instructions.applies' : 'bo.ai.instructions.readOnly')}</FrameNote>
            {write ? (
              <>
                <Button variant="ghost" onClick={() => onDraft(null)} disabled={draft === null} data-testid="bo-ai-instructions-reset">
                  {t('bo.ai.instructions.reset')}
                </Button>
                <Button variant="primary" onClick={() => setSaving(true)} disabledReason={state.blocked ? t(`bo.ai.instructions.blocked.${state.blocked}`) : undefined} data-testid="bo-ai-instructions-save">
                  {t('action.save')}
                </Button>
              </>
            ) : null}
          </div>
        </Card>
      ) : null}

      <AdminFilterBar list={list} search={t('bo.ai.instructions.search')} quick={quick} count={data ? t('bo.ai.instructions.versionsCount', { shown: data.versions.length, total: data.versionsTotal }) : undefined} />
      <AdminListBody
        testId="bo-ai-instructions-versions"
        filters={quick}
        query={versions}
        list={list}
        columns={columns}
        rowKey={(v) => String(v.version)}
        label={t('bo.ai.instructions.versions')}
        entity={t('bo.ai.instructions.entity')}
        empty={{ title: t('bo.ai.instructions.empty.title'), description: t('bo.ai.instructions.empty.description') }}
        rowActions={menu}
        onRowClick={(v) => list.openSheet(String(v.version))}
      />
      <FrameNote>{t('bo.ai.instructions.who')}</FrameNote>

      <SideSheet
        open={!!opened}
        onClose={() => list.openSheet(null)}
        title={opened ? t('bo.ai.instructions.versionN', { version: opened.version }) : ''}
        subtitle={opened ? `${who(opened)} · ${f.dateTime(opened.at)}` : undefined}
        closeLabel={t('action.close')}
        width={460}
        footer={
          opened && write ? (
            <Button variant="primary" onClick={() => setRestoring(opened)} disabledReason={restoreBlock(opened)} data-testid="bo-ai-instructions-restore">
              {t('bo.ai.instructions.restoreN', { version: opened.version })}
            </Button>
          ) : undefined
        }
      >
        {opened ? (
          <div className="flex flex-col gap-5" data-testid="bo-ai-instructions-version">
            <SheetSection label={t('admin.common.status')}>
              <span>
                <MonoChip tone={opened.current ? 'success' : 'neutral'}>{t(opened.current ? 'bo.ai.instructions.state.current' : 'bo.ai.instructions.state.past')}</MonoChip>
              </span>
            </SheetSection>
            <SheetSection label={t('admin.common.reason')}>
              <p className="text-[13px] text-text-secondary">{opened.reason || '—'}</p>
            </SheetSection>
            <SheetSection label={t('bo.ai.instructions.col.text')} note={t('bo.ai.instructions.chars', { chars: f.num(opened.chars) })}>
              {opened.chars ? (
                <pre dir="auto" className="max-h-[52vh] overflow-auto whitespace-pre-wrap break-words rounded-card border border-line-hairline bg-ink-raised p-3 font-mono text-[12px] leading-5">
                  {opened.text}
                </pre>
              ) : (
                <p className="text-[13px] text-text-muted">{t('bo.ai.instructions.emptyText')}</p>
              )}
            </SheetSection>
          </div>
        ) : null}
      </SideSheet>

      {data ? <SaveDialog open={saving} onClose={() => setSaving(false)} text={normalizeInstructions(text)} current={data} onSaved={() => onDraft(null)} /> : null}
      {data ? <RestoreDialog version={restoring} current={data} onClose={() => setRestoring(null)} onRestored={() => onDraft(null)} /> : null}
    </div>
  );
}

/** Words of a `409 CONFLICT`: another administrator saved a version since this screen read the text. */
function useStale() {
  const t = useT();
  const locale = useLocaleCode() as AppLocale;
  return (e: unknown): string | null => {
    const c = conflictOf<{ version?: number }>(e);
    return c ? t('bo.ai.instructions.conflict', { name: c.changedBy || t('bo.ai.instructions.someone'), ago: c.changedAt ? relativeTime(c.changedAt, locale) : '' }).trim() : null;
  };
}

function SaveDialog({ open, onClose, text, current, onSaved }: { open: boolean; onClose: () => void; text: string; current: BoAiInstructionsDto; onSaved: () => void }) {
  const t = useT();
  const f = useFormats();
  const invalidate = useAdminInvalidate();
  const stale = useStale();
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<ServerErrors>(NO_ERRORS);
  const m = useMutation({ mutationFn: (b: unknown) => adminWrite<BoAiInstructionsDto>(PATH, 'PUT', b) });
  useOnOpen(open, () => {
    setReason('');
    setErrors(NO_ERRORS);
  });
  const submit = async () => {
    setErrors(NO_ERRORS);
    try {
      const saved = await m.mutateAsync({ text, reason: reason.trim(), version: current.version });
      onSaved();
      void invalidate(PATH);
      toast(t('bo.ai.instructions.saved', { version: saved.version }));
      onClose();
    } catch (e) {
      const conflict = stale(e);
      // the text in force changed under this editor: it is read again, the draft stays in the editor
      if (conflict) void invalidate(PATH);
      setErrors(conflict ? { form: conflict, fields: {} } : toServerErrors(e, t, ['reason', 'text'], { ADMIN_REASON_REQUIRED: 'reason' }));
    }
  };
  return (
    <AdminDialog
      open={open}
      onClose={onClose}
      testId="dlg-bo-ai-instructions-save"
      title={t('bo.ai.instructions.save.title')}
      context={text ? t('bo.ai.instructions.save.context', { version: current.version + 1, chars: f.num(text.length) }) : t('bo.ai.instructions.save.contextEmpty', { version: current.version + 1 })}
      submitLabel={t('action.save')}
      disabled={!reasonOk(reason)}
      pending={m.isPending}
      error={errors.form ?? errors.fields.text}
      note={t('bo.ai.instructions.applies')}
      onSubmit={() => void submit()}
    >
      <ReasonField value={reason} onChange={setReason} error={errors.fields.reason} multiline placeholder={t('bo.ai.instructions.save.reasonPlaceholder')} />
    </AdminDialog>
  );
}

function RestoreDialog({ version, current, onClose, onRestored }: { version: BoAiInstructionsVersionDto | null; current: BoAiInstructionsDto; onClose: () => void; onRestored: () => void }) {
  const t = useT();
  const invalidate = useAdminInvalidate();
  const stale = useStale();
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<ServerErrors>(NO_ERRORS);
  const m = useMutation({ mutationFn: (b: unknown) => adminWrite<BoAiInstructionsDto>(`${PATH}/restore`, 'POST', b) });
  useOnOpen(!!version, () => {
    setReason('');
    setErrors(NO_ERRORS);
  });
  const submit = async () => {
    if (!version) return;
    setErrors(NO_ERRORS);
    try {
      const saved = await m.mutateAsync({ version: version.version, reason: reason.trim(), readVersion: current.version });
      onRestored();
      void invalidate(PATH);
      toast(t('bo.ai.instructions.restored', { from: version.version, version: saved.version }));
      onClose();
    } catch (e) {
      const conflict = stale(e);
      if (conflict) void invalidate(PATH);
      setErrors(conflict ? { form: conflict, fields: {} } : toServerErrors(e, t, ['reason', 'version'], { ADMIN_REASON_REQUIRED: 'reason' }));
    }
  };
  return (
    <AdminDialog
      open={!!version}
      onClose={onClose}
      testId="dlg-bo-ai-instructions-restore"
      title={t('bo.ai.instructions.restoreN', { version: version?.version ?? '' })}
      context={t('bo.ai.instructions.restore.context', { version: current.version + 1 })}
      submitLabel={t('action.restore')}
      disabled={!reasonOk(reason)}
      pending={m.isPending}
      error={errors.form ?? errors.fields.version}
      note={t('bo.ai.instructions.applies')}
      onSubmit={() => void submit()}
    >
      <ReasonField value={reason} onChange={setReason} error={errors.fields.reason} multiline />
    </AdminDialog>
  );
}
