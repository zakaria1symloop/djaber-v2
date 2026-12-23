'use client';
// BO-09g — « Agents types » (Figma `1163:48686`, docs/specs/15-back-office-v3.md §5.6): the agent templates the shops
// choose from when they create an agent (`admin/agent-presets`). ONE list — search, filters by sector and state, sortable
// headers, the number of shops and of agents that use the template — with the row menu Modifier · Dupliquer · Aperçu · Archiver · Restaurer · Supprimer; « Modifier » opens the
// editor of the previous admin (`features/admin/presets/editor`: text per language, versions, checks, publication) in
// place of the list (`?sheet=<id>`, Back returns to the list). A new version is proposed to the shops, never imposed.
import type { AgentPresetAdminDto } from '@djaber/shared';
import { ActionsMenu, Button, Card, Field, Input, ListSkeleton, MonoChip, toast, type Column } from '@djaber/ui';
import { useMutation } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useConfirmAction } from '@/components/confirm-action';
import { AdminQueryError } from '@/features/admin/admin-page';
import { adminWrite, useAdminGet, useAdminInvalidate } from '@/features/admin/api';
import { AdminDialog, NO_ERRORS, toServerErrors, useOnOpen, type ServerErrors } from '@/features/admin/dialog-kit';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { PresetEditor } from '@/features/admin/presets/editor';
import { PresetPreviewDialog, type PresetPreview } from '@/features/admin/presets/onboarding-preview';
import { ReasonConfirmDialog, type ReasonConfirm } from '@/features/admin/reason-confirm';
import { Num } from '@/features/admin/ui';
import { useRouter } from '@/i18n/navigation';
import { toMenuActions } from '@/lib/actions';
import { errorMessage } from '@/lib/forms';
import { useLocaleCode, useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { presetKey, presetList, presetName, presetSectors, presetState } from './logic';
import { aiFilterGroups, useLocalList } from './parts';
import { BO_AI_PRESETS_LIST } from './specs';

type Loc = 'fr' | 'ar' | 'en';
const PATH = '/admin/agent-presets';
const STATUSES = ['published', 'draft', 'archived'] as const;
const STATE_TONE = { recommended: 'success', published: 'info', draft: 'neutral', archived: 'danger' } as const;

/** What the header buttons of the tab open (the page owns the buttons, the tab owns the dialogs). */
export type PresetsAsk = { kind: 'new' } | { kind: 'onboarding' };

export function PresetsTab({ ask, onAsked }: { ask: PresetsAsk | null; onAsked: () => void }) {
  const t = useT();
  const locale = useLocaleCode();
  const router = useRouter();
  const { can } = usePlatform();
  const write = can('admin.presets.write');
  const list = useListState(BO_AI_PRESETS_LIST);
  const all = useAdminGet<AgentPresetAdminDto[]>(PATH);
  const presets = useLocalList<AgentPresetAdminDto>(PATH, (rows) => presetList(rows, list.state, locale));
  const invalidate = useAdminInvalidate();
  const editing = list.state.sheet;
  const detail = useAdminGet<AgentPresetAdminDto>(editing ? `${PATH}/${editing}` : null);
  const [editLocale, setEditLocale] = useState<Loc>('fr');
  const [create, setCreate] = useState<{ copyFrom: AgentPresetAdminDto | null } | null>(null);
  const [reasoned, setReasoned] = useState<ReasonConfirm | null>(null);
  const [preview, setPreview] = useState<PresetPreview | null>(null);
  const confirm = useConfirmAction();
  const m = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn() });
  useEffect(() => {
    if (!ask) return;
    onAsked();
    if (ask.kind === 'new') setCreate({ copyFrom: null });
    else setPreview({ kind: 'onboarding' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask]);

  const archiveReq = (p: AgentPresetAdminDto, archive: boolean): ReasonConfirm => {
    const k = archive ? 'archive' : 'restore';
    return { title: t(`admin.presets.${k}Confirm.title`, { name: p.key }), context: t(`admin.presets.${k}Confirm.description`), submitLabel: t(`admin.presets.action.${k}`), destructive: archive, path: `${PATH}/${p.id}/${k}`, done: t(archive ? 'admin.presets.archived' : 'admin.presets.restored'), invalidate: PATH };
  };
  const remove = (p: AgentPresetAdminDto) =>
    confirm.ask({
      title: t('admin.presets.deleteConfirm.title', { name: p.key }),
      description: t('admin.presets.deleteConfirm.description'),
      confirmLabel: t('admin.presets.action.delete'),
      destructive: true,
      run: async () => {
        try {
          await m.mutateAsync(() => adminWrite(`${PATH}/${p.id}`, 'DELETE'));
          if (editing === p.id) list.openSheet(null);
          void invalidate(PATH);
          toast(t('admin.presets.deleted'));
        } catch (e) {
          toast({ tone: 'danger', message: errorMessage(e, t) });
        }
      },
    });
  const actions = (p: AgentPresetAdminDto) =>
    toMenuActions(
      p.actions,
      {
        edit: { label: t(write ? 'admin.presets.action.edit' : 'action.view'), onSelect: () => list.openSheet(p.id) },
        duplicate: { label: t('admin.presets.action.duplicate'), onSelect: () => setCreate({ copyFrom: p }), hidden: !write },
        preview: { label: t('admin.presets.action.preview'), onSelect: () => setPreview({ kind: 'one', preset: p }) },
        // the agents created from the template, on « Qualité des réponses » (the filter by relation « Agent type »)
        quality: { label: t('bo.ai.presets.action.quality'), onSelect: () => router.push(`/backoffice/ai?tab=quality&groupBy=agent&presetId=${p.id}`), local: true, hidden: !can('admin.ai.read') || !p.agents },
        archive: { label: t('admin.presets.action.archive'), onSelect: () => setReasoned(archiveReq(p, true)), hidden: !write, separated: true },
        restore: { label: t('admin.presets.action.restore'), onSelect: () => setReasoned(archiveReq(p, false)), hidden: !write, separated: true },
        delete: { label: t('admin.presets.action.delete'), destructive: true, onSelect: () => remove(p), hidden: !write },
      },
      t,
    );
  const menu = (p: AgentPresetAdminDto) => {
    const items = actions(p);
    return items.length ? <ActionsMenu label={t('action.actions')} heading={presetName(p, locale)} actions={items} /> : null;
  };

  const sectors = presetSectors(all.data ?? []);
  const g = aiFilterGroups(t);
  const quick: AdminFilter[] = [
    { kind: 'multi', key: 'sector', label: t('bo.ai.presets.filter.sector'), group: g.preset, options: sectors.map((s) => ({ value: s, label: s })) },
    { kind: 'multi', key: 'status', label: t('admin.common.status'), group: g.preset, options: STATUSES.map((s) => ({ value: s, label: t(`admin.presets.status.${s}`) })) },
  ];
  const columns: Column<AgentPresetAdminDto>[] = [
    {
      key: 'name',
      header: t('bo.ai.presets.col.name'),
      sortKey: 'name',
      hideable: false,
      cell: (p) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium">{presetName(p, locale)}</span>
          <span className="truncate ts-label-meta text-text-muted">{p.sectors.length ? p.sectors.join(' · ') : p.key}</span>
        </span>
      ),
    },
    {
      key: 'version',
      header: t('bo.ai.presets.col.version'),
      sortKey: 'version',
      cell: (p) => (
        <span className="flex flex-col">
          <span dir="ltr" className="font-mono">{p.currentVersion ? `v${p.currentVersion}` : '—'}</span>
          {p.draftVersion ? <span className="ts-label-meta text-text-muted">{t('admin.presets.meta.draft', { version: p.draftVersion })}</span> : null}
        </span>
      ),
    },
    { key: 'shops', header: t('bo.ai.presets.col.shops'), sortKey: 'shops', align: 'end', cell: (p) => <Num value={p.shops ?? 0} /> },
    { key: 'agents', header: t('bo.ai.presets.col.agents'), sortKey: 'agents', align: 'end', cell: (p) => <Num value={p.agents} /> },
    { key: 'order', header: t('bo.ai.presets.col.order'), sortKey: 'order', align: 'end', hideBelow: 'lg', cell: (p) => <Num value={p.sortOrder} /> },
    {
      key: 'status',
      header: t('admin.common.status'),
      sortKey: 'status',
      cell: (p) => {
        const s = presetState(p);
        return <MonoChip tone={STATE_TONE[s]}>{t(s === 'recommended' ? 'admin.presets.badge.recommended' : `admin.presets.status.${s}`)}</MonoChip>;
      },
    },
  ];

  const body = editing ? (
    <div className="flex flex-col gap-3" data-testid="bo-ai-preset-editor">
      <div>
        <Button variant="ghost" size="sm" onClick={() => list.openSheet(null)} data-testid="bo-ai-preset-back">
          <ArrowLeft className="size-4 rtl:-scale-x-100" aria-hidden />
          {t('bo.ai.presets.back')}
        </Button>
      </div>
      {detail.isPending ? (
        <Card>
          <ListSkeleton rows={6} columns={2} label={t('common.loading')} />
        </Card>
      ) : detail.isError ? (
        <AdminQueryError error={detail.error} onRetry={() => void detail.refetch()} />
      ) : detail.data ? (
        <PresetEditor key={`${detail.data.id}:${detail.data.draftVersion ?? detail.data.currentVersion}`} preset={detail.data} locale={editLocale} onLocale={setEditLocale} canWrite={write} />
      ) : null}
    </div>
  ) : (
    <>
      <AdminFilterBar list={list} search={t('bo.ai.presets.search')} quick={quick} count={presets.data ? t('admin.common.count', { count: presets.data.total }) : undefined} />
      <AdminListBody
        testId="bo-ai-presets-list"
        filters={quick}
        query={presets}
        list={list}
        columns={columns}
        rowKey={(p) => p.id}
        label={t('bo.ai.tab.presets')}
        entity={t('bo.ai.presets.entity')}
        empty={{ title: t('admin.presets.empty'), action: write ? { label: t('bo.ai.presets.new'), onClick: () => setCreate({ copyFrom: null }) } : undefined }}
        rowActions={menu}
        onRowClick={(p) => list.openSheet(p.id)}
      />
    </>
  );

  return (
    <div className="flex flex-col gap-3" data-testid="bo-ai-tab-presets">
      {body}
      <NewPresetDialog open={!!create} copyFrom={create?.copyFrom ?? null} presets={all.data ?? []} onClose={() => setCreate(null)} onCreated={(id) => list.openSheet(id)} />
      {confirm.element}
      <ReasonConfirmDialog req={reasoned} onClose={() => setReasoned(null)} testId="dlg-bo-ai-preset-archive" />
      <PresetPreviewDialog preview={preview} presets={all.data ?? []} onClose={() => setPreview(null)} />
    </div>
  );
}

/** « + Agent type » / « Dupliquer » — `POST /admin/agent-presets` (a draft v1, copied from a published template or empty). */
function NewPresetDialog({ open, copyFrom, presets, onClose, onCreated }: { open: boolean; copyFrom: AgentPresetAdminDto | null; presets: AgentPresetAdminDto[]; onClose: () => void; onCreated: (id: string) => void }) {
  const t = useT();
  const invalidate = useAdminInvalidate();
  const source = copyFrom ?? presets.find((p) => p.badge === 'recommended' && p.status === 'published') ?? presets.find((p) => p.status === 'published') ?? null;
  const [name, setName] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [key, setKey] = useState('');
  const [from, setFrom] = useState<'copy' | 'empty'>('copy');
  const [sectors, setSectors] = useState('');
  const [errors, setErrors] = useState<ServerErrors>(NO_ERRORS);
  const m = useMutation({ mutationFn: (b: unknown) => adminWrite<AgentPresetAdminDto>(PATH, 'POST', b, true) });
  useOnOpen(open, () => {
    setName('');
    setNameAr('');
    setNameEn('');
    setKey('');
    setFrom(source ? 'copy' : 'empty');
    setSectors('');
    setErrors(NO_ERRORS);
  });
  const submit = async () => {
    setErrors(NO_ERRORS);
    try {
      const p = await m.mutateAsync({
        key: key.trim() || presetKey(name),
        name: { fr: name.trim(), ...(nameAr.trim() ? { ar: nameAr.trim() } : {}), ...(nameEn.trim() ? { en: nameEn.trim() } : {}) },
        sectors: sectors.split(/[·,]/).map((s) => s.trim()).filter(Boolean),
        ...(from === 'copy' && source ? { copyFromPresetId: source.id } : {}),
      });
      void invalidate(PATH);
      toast(t('admin.presets.created', { name: name.trim() }));
      onClose();
      onCreated(p.id);
    } catch (e) {
      setErrors(toServerErrors(e, t, ['key', 'name'], { CONFLICT: 'key' }));
    }
  };
  return (
    <AdminDialog open={open} onClose={onClose} testId="dlg-bo-ai-preset" title={t('bo.ai.presets.dialog.title')} context={t('admin.presets.dialog.context')} submitLabel={t('admin.presets.dialog.submit')} disabled={!name.trim()} pending={m.isPending} error={errors.form} note={t('admin.presets.dialog.note')} onSubmit={() => void submit()}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('admin.presets.dialog.name')} required htmlFor="bp-name" error={errors.fields.name}>
          <Input id="bp-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('admin.presets.dialog.nameAr')} htmlFor="bp-name-ar" hint={t('admin.presets.dialog.nameFallback')}>
          <Input id="bp-name-ar" dir="rtl" value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
        </Field>
        <Field label={t('admin.presets.dialog.nameEn')} htmlFor="bp-name-en" hint={t('admin.presets.dialog.nameFallback')}>
          <Input id="bp-name-en" dir="ltr" value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
        </Field>
        <Field label={t('admin.presets.dialog.key')} htmlFor="bp-key" error={errors.fields.key}>
          <Input id="bp-key" dir="ltr" value={key} placeholder={presetKey(name)} onChange={(e) => setKey(e.target.value.toLowerCase())} />
        </Field>
      </div>
      <div role="radiogroup" aria-label={t('admin.presets.dialog.from')} className="flex flex-col gap-2.5">
        {source ? (
          <label className="flex cursor-pointer items-center gap-2.5 text-[14px]">
            <input type="radio" name="boPresetFrom" checked={from === 'copy'} onChange={() => setFrom('copy')} className="size-4 accent-white" />
            {t('admin.presets.dialog.copy', { name: source.name.fr, version: source.currentVersion })}
          </label>
        ) : null}
        <label className="flex cursor-pointer items-center gap-2.5 text-[14px]">
          <input type="radio" name="boPresetFrom" checked={from === 'empty'} onChange={() => setFrom('empty')} className="size-4 accent-white" />
          {t('admin.presets.dialog.empty')}
        </label>
      </div>
      <Field label={t('admin.presets.dialog.sectors')} htmlFor="bp-sectors">
        <Input id="bp-sectors" value={sectors} onChange={(e) => setSectors(e.target.value)} />
      </Field>
    </AdminDialog>
  );
}
