'use client';
// « Contenus » of Configuration (docs/specs/15-back-office-v3.md §5.10; Figma BO-08d `1165:46590`): the texts the shops
// read — help pages, announcements, legal texts, e-mails (and the other kinds the platform holds). One sub-tab per
// kind, ONE list each (`GET /admin/bo/settings/contents`: sortable on every column). The row of filters is the one of
// the frame (Rubrique · Langue manquante · État · Modifié par · Modifié); « Tous les filtres » holds them all in two
// sections (the content, its changes) and adds who created the entry and, for announcements, who reads it. The people
// are picked among the administrators (`useBoRelationFilter`). The editor of the open entry (`?sheet=<id>`), publish /
// unpublish with their reason, the AI translation and the preview are those of the old « CMS » screen.
import type { BoSettingsContentsMeta, CmsEntryAdminDto, CmsPreviewLinkDto } from '@djaber/shared';
import { ActionsMenu, Button, Checkbox, Field, FrameNote, Input, Select, toast, type Column } from '@djaber/ui';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { adminKey, adminList, adminWrite, useAdminGet, useAdminInvalidate, useAdminJobToast } from '@/features/admin/api';
import { AnnouncementPreviewDialog, entryText } from '@/features/admin/cms/announcement-preview';
import { CmsEditor } from '@/features/admin/cms/editor';
import { AdminDialog, NO_ERRORS, toServerErrors, useOnOpen, type ServerErrors } from '@/features/admin/dialog-kit';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { PublishCmsDialog, UnpublishCmsDialog } from '@/features/admin/reason-confirm';
import { withAdminReasons } from '@/features/admin/reasons';
import { AdminPill, useFormats } from '@/features/admin/ui';
import { useAdminSettings } from '@/features/admin-ops/api';
import { BoPage, BoTabs } from '@/features/backoffice/kit';
import { toMenuActions } from '@/lib/actions';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { useBoRelationFilter } from '../relation-filter';
import { PersonCell, useSectionEyebrow, type SettingsNav } from './parts';
import { BO_CONTENTS_LIST, BO_CONTENT_TABS, type BoContentTab } from './specs';

const LOCALES = ['fr', 'ar', 'en'] as const;
const STATUSES = ['draft', 'scheduled', 'published', 'archived'] as const;
const TARGETS = ['all', 'paid', 'free', 'trial'] as const;

export function ContentsSection({ nav }: { nav: SettingsNav }) {
  const t = useT();
  const f = useFormats();
  const { can } = usePlatform();
  const write = can('admin.cms.write');
  const eyebrow = useSectionEyebrow('contents');
  const type = (nav.tab ?? BO_CONTENT_TABS[0]) as BoContentTab;
  const list = useListState(BO_CONTENTS_LIST);
  const q = { ...list.apiQuery(), type };
  // the key starts with `/admin/cms`: the editor and the dialogs of the old screen refresh this list when they save
  const query = useQuery({
    queryKey: adminKey('/admin/cms#bo-settings-contents', q),
    queryFn: () => adminList<CmsEntryAdminDto, Partial<BoSettingsContentsMeta>>('/admin/bo/settings/contents', q),
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
  });
  const meta = query.data?.meta;
  const open = useAdminGet<CmsEntryAdminDto>(list.state.sheet ? `/admin/cms/${list.state.sheet}` : null);
  // legal texts: how many shops accepted the version in force (the figures of « Documents légaux » of the old settings)
  const settings = useAdminSettings();
  const acceptance = useMemo(() => new Map((settings.data?.legal ?? []).map((d) => [d.cmsEntryId, d])), [settings.data]);
  const track = useAdminJobToast();
  const [create, setCreate] = useState(false);
  const [previewed, setPreviewed] = useState<CmsEntryAdminDto | null>(null);
  const [unpublishing, setUnpublishing] = useState<CmsEntryAdminDto | null>(null);
  const [publishing, setPublishing] = useState<CmsEntryAdminDto | null>(null);

  const categories = meta?.categories;
  // « Tous les filtres » (BO-00b): two sections — the content itself, then who changed it and when
  const g = { content: t('bo.settings.group.content'), change: t('bo.settings.group.change') };
  const updatedBy = useBoRelationFilter(list, { key: 'updatedById', label: t('bo.settings.contents.filter.updatedBy'), entity: 'admin' });
  const createdBy = useBoRelationFilter(list, { key: 'createdById', label: t('bo.settings.contents.filter.createdBy'), entity: 'admin' });
  // the row of the frame: Rubrique · Langue manquante · État · Modifié par · Modifié
  const quick: AdminFilter[] = [
    ...(categories?.length ? [{ kind: 'single' as const, key: 'category', group: g.content, label: t('bo.settings.contents.filter.category'), options: categories.map((c) => ({ value: c, label: c })) }] : []),
    { kind: 'single', key: 'missingLocale', group: g.content, label: t('admin.cms.filter.missing'), options: LOCALES.map((v) => ({ value: v, label: v.toUpperCase() })) },
    { kind: 'multi', key: 'status', group: g.content, label: t('bo.settings.col.state'), options: STATUSES.map((v) => ({ value: v, label: t(`admin.cms.status.${v}`) })) },
    { ...updatedBy, group: g.change },
    { kind: 'date', key: 'updated', group: g.change, label: t('bo.settings.contents.filter.updated'), from: 'from', to: 'to' },
  ];
  const panel: AdminFilter[] = [
    ...(type === 'announcement' ? [{ kind: 'single' as const, key: 'target', group: g.content, label: t('admin.cms.field.target'), options: TARGETS.map((v) => ({ value: v, label: t(`admin.cms.target.${v}`) })) }] : []),
    { ...createdBy, group: g.change },
  ];

  const preview = async (e: CmsEntryAdminDto) => {
    // an announcement has no public page: it is shown as the shops see it (banner, notification, public site)
    if (e.type === 'announcement') return setPreviewed(e);
    try {
      const r = await api<CmsPreviewLinkDto>(`/admin/cms/${e.id}/preview-link`);
      window.open(r.url, '_blank', 'noopener');
    } catch (err) {
      toast({ tone: 'danger', message: errorMessage(err, t) });
    }
  };
  const title = (e: CmsEntryAdminDto) => e.locales.find((l) => l.locale === 'fr')?.title.trim() || e.key;
  const menu = (e: CmsEntryAdminDto) => (
    <ActionsMenu
      label={t('action.actions')}
      heading={title(e)}
      actions={withAdminReasons(
        toMenuActions(
          e.actions,
          {
            edit: { label: t('admin.cms.action.edit'), onSelect: () => list.openSheet(e.id) },
            translate: { label: t('admin.cms.action.translate'), onSelect: () => void track(() => adminWrite<{ jobId: string }>(`/admin/cms/${e.id}/translate`, 'POST', {}), { running: t('admin.cms.translating'), done: t('admin.cms.translated') }), hidden: !write },
            preview: { label: t(e.type === 'announcement' ? 'admin.cms.action.previewAnnouncement' : 'admin.cms.action.preview'), onSelect: () => void preview(e) },
            publish: { label: t('admin.cms.action.publish'), onSelect: () => setPublishing(e), hidden: !write },
            schedule: { label: t('admin.cms.action.schedule'), onSelect: () => list.openSheet(e.id), hidden: !write },
            unpublish: { label: t('bo.settings.contents.unpublish'), onSelect: () => setUnpublishing(e), destructive: true, hidden: !write },
            versions: { label: t('admin.cms.action.versions'), onSelect: () => list.openSheet(e.id) },
          },
          t,
        ),
        e.actions,
        t,
      )}
    />
  );
  const localeChip = (e: CmsEntryAdminDto, l: (typeof LOCALES)[number]) => {
    const s = e.locales.find((x) => x.locale === l)?.status ?? 'missing';
    return (
      <span key={l} title={t(`admin.cms.localeStatus.${s}`)}>
        <AdminPill group="Cms.status" value={s}>
          {l.toUpperCase()}
        </AdminPill>
      </span>
    );
  };
  const windowOf = (e: CmsEntryAdminDto) =>
    e.status === 'scheduled' && e.startsAt ? t('admin.cms.window.scheduled', { date: f.shortTime(e.startsAt) }) : e.startsAt || e.endsAt ? `${e.startsAt ? f.shortTime(e.startsAt) : '…'} → ${e.endsAt ? f.shortTime(e.endsAt) : t('admin.cms.window.noEnd')}` : '—';
  const columns: Column<CmsEntryAdminDto>[] = [
    {
      key: 'title',
      header: t('bo.settings.contents.col.title'),
      sortKey: 'title',
      hideable: false,
      className: 'max-w-[340px]',
      cell: (e) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium" dir="auto">
            {title(e)}
          </span>
          <span className="truncate ts-label-meta text-text-muted">
            {e.category ? <span dir="auto">{e.category} · </span> : null}
            <span dir="ltr">{e.key}</span>
          </span>
        </span>
      ),
    },
    { key: 'locales', header: t('bo.settings.contents.col.locales'), sortKey: 'locales', cell: (e) => <span className="flex flex-wrap gap-1">{LOCALES.map((l) => localeChip(e, l))}</span> },
    { key: 'status', header: t('bo.settings.col.state'), sortKey: 'status', cell: (e) => <AdminPill group="Cms.status" value={e.status}>{t(`admin.cms.status.${e.status}`)}</AdminPill> },
    ...(type === 'announcement' ? [{ key: 'window', header: t('admin.cms.col.window'), hideBelow: 'xl' as const, cell: windowOf }] : []),
    ...(type === 'legal'
      ? [
          {
            key: 'acceptance',
            header: t('bo.settings.contents.col.acceptance'),
            hideBelow: 'lg' as const,
            cell: (e: CmsEntryAdminDto) => {
              const d = acceptance.get(e.id);
              // only a version that asks the shops again has a count worth reading
              return d && (d.requiresReacceptance || d.acceptance.required > 0) ? (
                <span dir="auto" data-testid={`bo-settings-acceptance-${d.key}`}>
                  {t('bo.settings.contents.acceptance', { version: d.version, accepted: f.num(d.acceptance.accepted), required: f.num(d.acceptance.required), pct: d.acceptance.pct })}
                </span>
              ) : (
                '—'
              );
            },
          },
        ]
      : []),
    { key: 'updatedAt', header: t('admin.cms.col.updated'), sortKey: 'updatedAt', cell: (e) => f.ago(e.updatedAt) },
    { key: 'updatedBy', header: t('bo.settings.col.by'), sortKey: 'updatedBy', hideBelow: 'lg', cell: (e) => <PersonCell person={e.updatedBy} /> },
  ];

  return (
    <BoPage
      permission="admin.cms.read"
      eyebrow={eyebrow}
      title={t('bo.settings.contents.title')}
      description={t('bo.settings.contents.description')}
      testId="bo-settings-contents"
      actions={
        write ? (
          <Button variant="primary" onClick={() => setCreate(true)} data-testid="bo-settings-new-content">
            {t('bo.settings.contents.new')}
          </Button>
        ) : null
      }
      tabs={<BoTabs value={type} onChange={(k) => nav.go('contents', k)} tabs={BO_CONTENT_TABS.map((k) => ({ key: k, label: t(`bo.settings.contents.tab.${k}`), count: meta?.counts?.[k] ?? null }))} />}
    >
      <div className="flex flex-col gap-3" data-testid={`bo-settings-tab-${type}`}>
        <AdminFilterBar list={list} search={t('bo.settings.contents.search')} quick={quick} panel={panel} count={query.data ? t('bo.settings.contents.count', { count: query.data.total }) : undefined} />
        <AdminListBody
          testId="bo-settings-contents-list"
          filters={[...quick, ...panel]}
          query={query}
          list={list}
          columns={columns}
          rowKey={(e) => e.id}
          label={t(`bo.settings.contents.tab.${type}`)}
          entity={t('bo.settings.contents.entity')}
          empty={{ title: t('bo.settings.contents.empty', { type: t(`bo.settings.contents.tab.${type}`) }), action: write ? { label: t('bo.settings.contents.new'), onClick: () => setCreate(true) } : undefined }}
          rowActions={menu}
          onRowClick={(e) => list.openSheet(e.id)}
        />
        {type === 'legal' ? <FrameNote>{t('bo.settings.contents.legalNote')}</FrameNote> : null}
        {list.state.sheet && open.data ? <CmsEditor key={`${open.data.id}:${open.data.updatedAt}`} entry={open.data} canWrite={write} onClose={() => list.openSheet(null)} /> : null}
      </div>
      <NewContentDialog open={create} type={type} onClose={() => setCreate(false)} onCreated={(id, ty) => nav.go('contents', ty, { sheet: id })} />
      {previewed ? <AnnouncementPreviewDialog open onClose={() => setPreviewed(null)} text={entryText(previewed)} channels={previewed.channels} link={previewed.link} /> : null}
      <UnpublishCmsDialog entry={unpublishing} onClose={() => setUnpublishing(null)} />
      <PublishCmsDialog entry={publishing} onClose={() => setPublishing(null)} />
    </BoPage>
  );
}

/**
 * « + Contenu » — the create dialog of the old « CMS » screen (`POST /admin/cms`, idempotent): kind, key, French title, the
 * three languages at once. The refusals of the key (`CMS_SLUG_INVALID`, `CMS_SLUG_TAKEN`) are written under the field.
 */
function NewContentDialog({ open, type, onClose, onCreated }: { open: boolean; type: BoContentTab; onClose: () => void; onCreated: (id: string, type: string) => void }) {
  const t = useT();
  const invalidate = useAdminInvalidate();
  const [ty, setTy] = useState<BoContentTab>(type);
  const [slug, setSlug] = useState('');
  const [title, setTitle] = useState('');
  const [all, setAll] = useState(true);
  const [errors, setErrors] = useState<ServerErrors>(NO_ERRORS);
  const m = useMutation({ mutationFn: (b: unknown) => adminWrite<CmsEntryAdminDto>('/admin/cms', 'POST', b, true) });
  useOnOpen(open, () => {
    setTy(type);
    setSlug('');
    setTitle('');
    setAll(true);
    setErrors(NO_ERRORS);
  });
  const submit = async () => {
    setErrors(NO_ERRORS);
    try {
      const e = await m.mutateAsync({ key: slug.trim(), type: ty, locales: { fr: { title: title.trim(), body: '' }, ...(all ? { ar: { title: '', body: '', fallbackToFr: true }, en: { title: '', body: '', fallbackToFr: true } } : {}) } });
      void invalidate('/admin/cms');
      toast(t('admin.cms.created'));
      onClose();
      onCreated(e.id, e.type);
    } catch (err) {
      setErrors(toServerErrors(err, t, ['key', 'type', 'locales'], { CMS_SLUG_INVALID: 'key', CMS_SLUG_TAKEN: 'key' }));
    }
  };
  return (
    <AdminDialog
      open={open}
      onClose={onClose}
      testId="bo-settings-dlg-content"
      title={t('bo.settings.contents.dialog.title')}
      submitLabel={t('admin.cms.dialog.submit')}
      disabled={!slug.trim() || !title.trim()}
      pending={m.isPending}
      error={errors.form}
      note={t(ty === 'legal' || ty === 'help' || ty === 'page' ? 'admin.cms.dialog.note' : ty === 'announcement' ? 'admin.cms.dialog.noteAnnouncement' : 'admin.cms.dialog.noteOther')}
      onSubmit={() => void submit()}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('admin.cms.dialog.type')} htmlFor="bo-nc-type" error={errors.fields.type}>
          <Select id="bo-nc-type" value={ty} onChange={(e) => setTy(e.target.value as BoContentTab)}>
            {BO_CONTENT_TABS.map((k) => (
              <option key={k} value={k}>
                {t(`admin.cms.typeOne.${k}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('admin.cms.dialog.slug')} required htmlFor="bo-nc-slug" hint={t('admin.cms.dialog.slugHint')} error={errors.fields.key}>
          <Input id="bo-nc-slug" dir="ltr" value={slug} onChange={(e) => setSlug(e.target.value)} />
        </Field>
      </div>
      <Field label={t('admin.cms.dialog.titleFr')} required htmlFor="bo-nc-title" error={errors.fields.locales}>
        <Input id="bo-nc-title" value={title} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <label className="flex cursor-pointer items-center gap-2.5 text-[14px]">
        <Checkbox checked={all} onChange={(e) => setAll(e.target.checked)} />
        {t('admin.cms.dialog.allLocales')}
      </label>
    </AdminDialog>
  );
}
