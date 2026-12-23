'use client';
// /backoffice/support?tab=canned — tab « Réponses types » (Figma BO-05c `1161:48604`). ONE list on
// `GET /admin/bo/support/canned-replies` (the replies with their use over 30 days): search, the filters of the frame on the
// row (category, language), « Tous les filtres » in sections — the reply (language still missing, last change), its use
// (never sent in 30 days), its author (a member of the team, picked among the people). Sortable headers, pagination — all
// in the URL. A row opens the reply in a side sheet (`?sheet=`); create and edit are the existing canned-reply dialog,
// delete the existing endpoint behind a confirmation.
import { TicketCategoryValues, type BoSupportCannedRowDto, type CannedReplyDto } from '@djaber/shared';
import { ActionsMenu, Button, ConfirmDialog, EmptyState, ListSkeleton, Ltr, SheetSection, SideSheet, toast, type Column, type MenuAction } from '@djaber/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { opsApi, opsKeys, useCannedReplies } from '@/features/admin-ops/api';
import { userName, useWrite } from '@/features/admin-ops/common';
import { CannedDialog } from '@/features/admin-ops/support-dialogs';
import { useAdminList } from '@/features/admin/api';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { Num, useFormats } from '@/features/admin/ui';
import { BoIdentity } from '@/features/backoffice/kit';
import { useBoRelationFilter } from '@/features/backoffice/relation-filter';
import { errorMessage } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { BO_SUPPORT, useSupportRefresh } from './api';
import { cannedLocales } from './logic';
import { BO_CANNED_LIST } from './specs';

const LOCALES = ['fr', 'ar', 'en'] as const;

export function CannedTab({ create, onCreate, onCloseCreate }: { /** the header « + Réponse type » was pressed */ create: boolean; onCreate: () => void; onCloseCreate: () => void }) {
  const t = useT();
  const f = useFormats();
  const qc = useQueryClient();
  const write = useWrite('admin.support.write');
  const refresh = useSupportRefresh();
  const list = useListState(BO_CANNED_LIST);
  const query = useAdminList<BoSupportCannedRowDto, { used30d?: number }>(`${BO_SUPPORT}/canned-replies`, list.apiQuery());
  const [edit, setEdit] = useState<CannedReplyDto | null>(null);
  const [remove, setRemove] = useState<CannedReplyDto | null>(null);
  const [busy, setBusy] = useState(false);

  // the sheet reads the reply from the page shown, else from the full list of replies (a link, another page of the list)
  const sheetId = list.state.sheet;
  const inPage = sheetId ? (query.data?.rows.find((r) => r.id === sheetId) ?? null) : null;
  const all = useCannedReplies(!!sheetId && !inPage);
  const shown: (CannedReplyDto & { used30d?: number }) | null = inPage ?? (sheetId ? (all.data?.find((r) => r.id === sheetId) ?? null) : null);
  const sheetLoading = !!sheetId && !shown && (query.isPending || all.isPending);

  const afterWrite = () => Promise.all([refresh(), qc.invalidateQueries({ queryKey: opsKeys.canned })]);
  const doRemove = async () => {
    if (!remove) return;
    setBusy(true);
    try {
      await opsApi.deleteCanned(remove.id);
      toast({ tone: 'success', message: t('adminSupport.canned.deleted', { key: remove.key }) });
      if (sheetId === remove.id) list.openSheet(null);
      setRemove(null);
      await afterWrite();
    } catch (e) {
      toast({ tone: 'danger', message: errorMessage(e, t) });
    } finally {
      setBusy(false);
    }
  };

  const g = useMemo(() => ({ reply: t('bo.support.group.canned'), use: t('bo.support.group.use'), author: t('bo.support.group.author') }), [t]);
  const author = useBoRelationFilter(list, { key: 'createdById', label: t('bo.support.canned.filter.author'), entity: 'admin' });
  const quick: AdminFilter[] = useMemo(
    () => [
      { kind: 'multi', key: 'category', group: g.reply, label: t('adminSupport.filter.category'), options: TicketCategoryValues.map((v) => ({ value: v, label: t(`adminSupport.category.${v}`) })) },
      { kind: 'single', key: 'locale', group: g.reply, label: t('bo.support.canned.filter.locale'), options: LOCALES.map((v) => ({ value: v, label: t(`adminSupport.language.${v}`) })) },
    ],
    [t, g],
  );
  const panel: AdminFilter[] = [
    { kind: 'single', key: 'missingLocale', group: g.reply, label: t('bo.support.canned.filter.missing'), options: LOCALES.map((v) => ({ value: v, label: t(`adminSupport.language.${v}`) })) },
    { kind: 'date', key: 'updated', group: g.reply, label: t('bo.support.canned.col.updated'), from: 'updatedFrom', to: 'updatedTo' },
    { kind: 'toggle', key: 'unused', group: g.use, label: t('bo.support.canned.filter.unused'), hint: t('bo.support.canned.filter.unused.hint') },
    { ...author, group: g.author },
  ];
  const filters = [...quick, ...panel];
  const localesText = (r: Pick<CannedReplyDto, 'body'>) => cannedLocales(r).join(' · ').toUpperCase();
  const columns: Column<BoSupportCannedRowDto>[] = [
    {
      key: 'title',
      header: t('bo.support.canned.col.reply'),
      sortKey: 'title',
      hideable: false,
      className: 'w-full min-w-56 max-w-0',
      cell: (r) => (
        <span className="block" title={r.title}>
          <span className="block truncate text-[14px] font-medium">{r.title}</span>
          <span className="block truncate ts-label-micro uppercase text-text-muted">
            <span dir="ltr" className="font-mono normal-case">
              {r.key}
            </span>
            {' · '}
            {r.category ? t(`adminSupport.category.${r.category}`) : t('adminSupport.canned.anyCategory')}
          </span>
        </span>
      ),
    },
    { key: 'category', header: t('adminSupport.filter.category'), sortKey: 'category', hideBelow: 'lg', cell: (r) => <span className="whitespace-nowrap">{r.category ? t(`adminSupport.category.${r.category}`) : <span className="text-text-muted">{t('adminSupport.canned.anyCategory')}</span>}</span> },
    { key: 'locales', header: t('adminSupport.canned.col.locales'), sortKey: 'locales', cell: (r) => <Ltr className="whitespace-nowrap">{localesText(r)}</Ltr> },
    { key: 'used', header: t('bo.support.canned.col.used'), sortKey: 'used', align: 'end', cell: (r) => <Num value={r.used30d} /> },
    { key: 'updated', header: t('bo.support.canned.col.updated'), sortKey: 'updatedAt', hideBelow: 'lg', cell: (r) => <span className="whitespace-nowrap">{f.short(r.updatedAt)}</span> },
    { key: 'author', header: t('bo.support.canned.filter.author'), hideBelow: '2xl', className: 'max-w-[180px]', cell: (r) => <BoIdentity name={userName(r.createdBy)} src={r.createdBy.avatarUrl} size={24} /> },
  ];
  const items = (r: CannedReplyDto, o: { sheet?: boolean } = {}): MenuAction[] => [
    ...(o.sheet ? [] : [{ key: 'open', label: t('action.open'), onSelect: () => list.openSheet(r.id), primary: true }]),
    ...(write.allowed
      ? [
          { key: 'edit', label: t('action.edit'), onSelect: write.offline ? undefined : () => setEdit(r), disabledReason: write.disabledReason },
          { key: 'delete', label: t('action.delete'), destructive: true, separated: true, onSelect: write.offline ? undefined : () => setRemove(r), disabledReason: write.disabledReason },
        ]
      : []),
  ];
  const total = query.data?.total;
  const count = total === undefined ? undefined : t('bo.support.canned.count', { count: total });

  return (
    <div className="flex flex-col gap-3" data-testid="bo-support-tab-canned">
      <AdminFilterBar list={list} search={t('bo.support.canned.search')} quick={quick} panel={panel} count={count} />
      <AdminListBody<BoSupportCannedRowDto>
        testId="bo-support-canned"
        filters={filters}
        query={query}
        list={list}
        columns={columns}
        rowKey={(r) => r.id}
        label={t('adminSupport.canned.title')}
        entity={t('bo.support.canned.entity')}
        empty={{ title: t('adminSupport.canned.empty'), description: t('bo.support.canned.empty.description'), action: write.allowed ? { label: t('bo.support.canned.new'), onClick: onCreate } : undefined }}
        rowActions={(r) => <ActionsMenu label={t('action.actions')} heading={r.key} actions={items(r)} />}
        onRowClick={(r) => list.openSheet(r.id)}
        card={(r) => (
          <button type="button" onClick={() => list.openSheet(r.id)} className="flex w-full flex-col gap-1 px-3 py-3 text-start">
            <span className="truncate text-[14px] font-medium">{r.title}</span>
            <span className="flex items-center justify-between gap-2 ts-label-micro uppercase text-text-muted">
              <Ltr>{localesText(r)}</Ltr>
              <span>{t('bo.support.canned.usedTimes', { count: r.used30d })}</span>
            </span>
          </button>
        )}
      />

      <SideSheet
        open={!!sheetId}
        onClose={() => list.openSheet(null)}
        title={shown?.title ?? (sheetLoading ? t('common.loading') : t('state.detail.notFound.title'))}
        subtitle={shown ? <span dir="ltr">{shown.key}</span> : undefined}
        closeLabel={t('action.close')}
        footer={
          shown && write.allowed ? (
            <>
              <Button variant="ghost" onClick={() => setRemove(shown)} disabledReason={write.disabledReason} data-testid="bo-support-canned-delete">
                {t('action.delete')}
              </Button>
              <Button variant="primary" onClick={() => setEdit(shown)} disabledReason={write.disabledReason} data-testid="bo-support-canned-edit">
                {t('action.edit')}
              </Button>
            </>
          ) : undefined
        }
      >
        {sheetLoading ? (
          <ListSkeleton rows={4} columns={1} label={t('common.loading')} />
        ) : !shown ? (
          <EmptyState title={t('state.detail.notFound.title')} description={t('admin.state.notFound')} />
        ) : (
          <div className="flex flex-col gap-5" data-testid="bo-support-canned-sheet">
            <SheetSection label={t('bo.support.canned.sheet.about')}>
              <dl className="flex flex-col gap-2 text-[13px]">
                <Row label={t('adminSupport.filter.category')}>{shown.category ? t(`adminSupport.category.${shown.category}`) : t('adminSupport.canned.anyCategory')}</Row>
                <Row label={t('adminSupport.canned.col.locales')}>
                  <Ltr>{localesText(shown)}</Ltr>
                </Row>
                {shown.used30d !== undefined ? <Row label={t('bo.support.canned.col.used')}>{t('bo.support.canned.usedTimes', { count: shown.used30d })}</Row> : null}
                <Row label={t('bo.support.canned.col.updated')}>{f.date(shown.updatedAt)}</Row>
                <Row label={t('bo.support.canned.sheet.createdBy')}>
                  <BoIdentity name={userName(shown.createdBy)} src={shown.createdBy.avatarUrl} size={24} />
                </Row>
              </dl>
            </SheetSection>
            {LOCALES.filter((l) => !!shown.body[l]?.trim()).map((l) => (
              <SheetSection key={l} label={t(`adminSupport.language.${l}`)}>
                <p dir={l === 'ar' ? 'rtl' : 'ltr'} className="whitespace-pre-wrap rounded-card border border-line-edge px-3 py-2.5 text-[14px]">
                  {shown.body[l]}
                </p>
              </SheetSection>
            ))}
            <p className="ts-label-micro text-text-muted">{t('bo.support.canned.sheet.how')}</p>
          </div>
        )}
      </SideSheet>

      {write.allowed ? (
        <CannedDialog
          open={create || !!edit}
          reply={edit}
          onClose={() => {
            setEdit(null);
            onCloseCreate();
            void afterWrite();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={!!remove}
        onOpenChange={(o) => !o && setRemove(null)}
        title={t('adminSupport.canned.delete.title', { key: remove?.key ?? '' })}
        description={t('adminSupport.canned.delete.description')}
        confirmLabel={t('action.delete')}
        cancelLabel={t('action.cancel')}
        closeLabel={t('action.close')}
        destructive
        loading={busy}
        onConfirm={() => void doRemove()}
      />
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[130px_1fr] gap-3">
      <dt className="pt-0.5 ts-label-micro uppercase text-text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}
