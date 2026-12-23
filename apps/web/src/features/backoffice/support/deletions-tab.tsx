'use client';
// /backoffice/support?tab=deletions — tab « Suppressions de données » (Figma BO-05d `1161:49577`). The two kinds of
// requests in ONE list on `GET /admin/bo/support/deletions`: a merchant who asks to delete the account (DEL-02) and an end
// customer whose data a shop holds (MSG-08). The column « Type » and its filter tell them apart. Actions are the existing
// ones: cancel / check again / process now for an account (with a reason), the tracking link and code for customer data.
import type { BoSupportDeletionRowDto, BoSupportDeletionState, DeletionRequestAdminDto } from '@djaber/shared';
import { BoSupportDeletionOriginValues, BoSupportDeletionStateValues } from '@djaber/shared';
import { ActionsMenu, Ltr, MonoChip, Pill, toast, type Column, type MenuAction, type Tone } from '@djaber/ui';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useOffline } from '@/features/orders/offline';
import { adminWrite, useAdminInvalidate, useAdminList } from '@/features/admin/api';
import { AdminDialog, NO_ERRORS, ReasonField, reasonOk, toServerErrors, useOnOpen, type ServerErrors } from '@/features/admin/dialog-kit';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { WorkspacePicker } from '@/features/admin/pickers';
import { usePlatform } from '@/features/admin/platform';
import { adminReason } from '@/features/admin/reasons';
import { copyText, NewDataDeletionDialog } from '@/features/admin/team/data-deletion';
import { dataDeletionSummaryParts } from '@/features/admin/team/data-deletion-logic';
import { blockedReasonsText } from '@/features/admin/team/deletion-logic';
import { fullName, useFormats } from '@/features/admin/ui';
import { useRouter } from '@/i18n/navigation';
import { ApiError } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { filterText } from '@/lib/list-state';
import { useListState } from '@/lib/use-list-state';
import { BO_SUPPORT, useSupportRefresh } from './api';
import { deletionShopId } from './logic';
import { BO_DELETIONS_LIST, shopHref } from './specs';

type DelAction = 'cancel' | 'resolve' | 'process_now';
const STATE_TONE: Record<BoSupportDeletionState, Tone> = { in_progress: 'info', blocked: 'danger', done: 'success', no_data: 'neutral', cancelled: 'neutral' };
const KINDS = ['customer_data', 'account'] as const;

export function DeletionsTab({ create, onCreate, onCloseCreate }: { /** the header « + Nouvelle demande » was pressed */ create: boolean; onCreate: () => void; onCloseCreate: () => void }) {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const { can } = usePlatform();
  const offline = useOffline();
  const canWrite = can('admin.deletion.write');
  const refresh = useSupportRefresh();
  const list = useListState(BO_DELETIONS_LIST);
  const query = useAdminList<BoSupportDeletionRowDto, { counts?: { inProgress: number; blocked: number } }>(`${BO_SUPPORT}/deletions`, list.apiQuery());
  const [del, setDel] = useState<{ req: DeletionRequestAdminDto; action: DelAction } | null>(null);

  const shopId = filterText(list.state, 'workspaceId');
  const [shopName, setShopName] = useState<string | undefined>();
  const shopLabel = shopName ?? query.data?.rows.map((r) => r.workspace ?? r.account?.workspaces.find((w) => w.id === shopId)).find((w) => w?.id === shopId)?.name;

  const quick: AdminFilter[] = [
    { kind: 'single', key: 'kind', label: t('bo.support.deletions.col.kind'), options: KINDS.map((v) => ({ value: v, label: t(`bo.support.deletions.kind.${v}`) })) },
    { kind: 'multi', key: 'origin', label: t('admin.team.dd.filter.source'), options: BoSupportDeletionOriginValues.map((v) => ({ value: v, label: t(`bo.support.deletions.origin.${v}`) })) },
    { kind: 'multi', key: 'state', label: t('bo.support.col.state'), options: BoSupportDeletionStateValues.map((v) => ({ value: v, label: t(`bo.support.deletions.state.${v}`) })) },
    {
      kind: 'custom',
      key: 'workspaceId',
      label: t('bo.support.col.shop'),
      active: shopId ? 1 : 0,
      chip: shopLabel ?? shopId.slice(0, 8),
      clear: () => list.setFilter('workspaceId', null),
      render: () => (
        <WorkspacePicker
          value={shopId || null}
          initialLabel={shopLabel}
          onChange={(id, w) => {
            setShopName(w?.name);
            list.setFilter('workspaceId', id);
          }}
        />
      ),
    },
    { kind: 'date', key: 'requested', label: t('admin.team.dd.col.requested'), from: 'requestedFrom', to: 'requestedTo' },
  ];

  const person = (r: BoSupportDeletionRowDto) => {
    if (r.account) {
      const name = fullName(r.account.user) || t('admin.team.del.anonymous');
      return (
        <span className="block max-w-40" title={`${name} · ${r.account.user.email}`}>
          <span className="block truncate">{name}</span>
          <span dir="ltr" className="block truncate text-start ts-label-micro !normal-case text-text-muted">
            {r.account.user.email}
          </span>
        </span>
      );
    }
    return r.data?.target ? <Ltr className="whitespace-nowrap tabular-nums">{r.data.target}</Ltr> : <span className="text-text-muted">{t('bo.support.deletions.erased')}</span>;
  };
  const shop = (r: BoSupportDeletionRowDto) => {
    if (r.account) {
      const shops = r.account.workspaces;
      if (!shops.length) return <span className="text-text-muted">—</span>;
      const text = shops.map((w) => `${w.name} (${t(`enum.Membership.role.${w.role}`).toLowerCase()})`).join(' · ');
      return (
        <span className="block max-w-40 truncate" title={text}>
          {text}
        </span>
      );
    }
    if (r.workspace) return <span className="block max-w-40 truncate">{r.workspace.name}</span>;
    // a request limited to a shop that no longer exists keeps its line
    return <span className="text-text-muted">{r.data?.workspaceId ? t('bo.support.deletions.shopGone') : t('admin.team.dd.allWorkspaces')}</span>;
  };
  const result = (r: BoSupportDeletionRowDto) => {
    if (r.account) {
      const a = r.account;
      if (a.status === 'anonymised') return t('bo.support.deletions.result.anonymised', { date: f.short(a.processedAt) });
      if (a.status === 'cancelled') return a.cancelledAt ? t('bo.support.deletions.result.cancelled', { date: f.short(a.cancelledAt) }) : <span className="text-text-muted">—</span>;
      if (a.status === 'blocked') return <span className="text-accent-alert">{blockedReasonsText(t, a.blockedReasons.length ? a.blockedReasons : [a.blockedReason]) || t('admin.team.del.reason.other')}</span>;
      if (a.status === 'grace' && a.scheduledAt) return t('bo.support.deletions.result.scheduled', { date: f.short(a.scheduledAt) });
      return <span className="text-text-muted">{t('bo.support.deletions.result.toConfirm')}</span>;
    }
    const d = r.data!;
    if (d.status === 'pending') return <span className="text-text-muted">{t('admin.team.dd.summary.waiting')}</span>;
    const parts = dataDeletionSummaryParts(d);
    const resolution = d.resolution === 'failed' || d.resolution === 'none' ? t(`admin.team.dd.resolution.${d.resolution}`) : null;
    return (
      <span className="flex flex-col">
        <span>{parts.length ? parts.map((p) => t(`admin.team.dd.summary.${p.key}`, { count: p.count })).join(' · ') : t('admin.team.dd.summary.nothing')}</span>
        {resolution ? <span className="ts-label-micro text-accent-alert">{resolution}</span> : null}
      </span>
    );
  };
  /** the pill says the state shared by the two kinds; the line under it keeps the precise status when it says more */
  const state = (r: BoSupportDeletionRowDto) => {
    const detail = r.account?.status === 'pending_confirmation' || r.account?.status === 'grace' ? t(`admin.deletion.status.${r.account.status}`) : r.data?.status === 'not_found' ? t('admin.team.dd.status.not_found') : null;
    const closed = r.data?.completedAt ?? null;
    return (
      <span className="flex flex-col items-start gap-0.5" data-state={r.state}>
        <Pill className="whitespace-nowrap" tone={STATE_TONE[r.state]}>
          {t(`bo.support.deletions.state.${r.state}`)}
        </Pill>
        {detail || closed ? <span className="ts-label-micro text-text-muted">{[detail, closed ? f.short(closed) : null].filter(Boolean).join(' · ')}</span> : null}
      </span>
    );
  };
  const columns: Column<BoSupportDeletionRowDto>[] = [
    { key: 'at', header: t('admin.team.dd.col.requested'), sortKey: 'requestedAt', hideable: false, cell: (r) => <span className="whitespace-nowrap">{f.short(r.requestedAt)}</span> },
    { key: 'code', header: t('admin.team.dd.col.code'), sortKey: 'code', hideBelow: 'lg', cell: (r) => (r.data ? <Ltr className="whitespace-nowrap font-mono text-[12px]">{r.data.code}</Ltr> : <span className="text-text-muted">—</span>) },
    { key: 'kind', header: t('bo.support.deletions.col.kind'), sortKey: 'kind', hideable: false, cell: (r) => <span className="whitespace-nowrap">{t(`bo.support.deletions.kind.${r.kind}`)}</span> },
    { key: 'origin', header: t('admin.team.dd.col.source'), sortKey: 'origin', cell: (r) => <MonoChip tone={r.origin === 'meta' ? 'neutral' : 'info'}>{t(`bo.support.deletions.origin.${r.origin}`)}</MonoChip> },
    { key: 'person', header: t('admin.team.dd.col.target'), sortKey: 'person', cell: person },
    { key: 'shop', header: t('bo.support.col.shop'), sortKey: 'workspace', hideBelow: 'lg', cell: shop },
    { key: 'result', header: t('admin.team.dd.col.result'), hideBelow: '2xl', className: 'max-w-[300px]', cell: result },
    { key: 'state', header: t('bo.support.col.state'), sortKey: 'state', cell: state },
  ];

  const menu = (r: BoSupportDeletionRowDto) => {
    const items: MenuAction[] = [];
    const shopTarget = deletionShopId(r);
    if (r.account) {
      const a = r.account;
      const add = (key: DelAction, extra: Partial<MenuAction> = {}) => {
        const d = a.actions.find((x) => x.key === key);
        if (!canWrite || !d) return;
        const reason = offline ? t('banner.offline') : d.enabled ? undefined : adminReason(t, d);
        items.push({ key, label: t(`bo.support.deletions.action.${key}`), onSelect: reason ? undefined : () => setDel({ req: a, action: key }), disabledReason: reason, ...extra });
      };
      add('process_now', { destructive: true });
      add('resolve');
      add('cancel');
      items.push({ key: 'view', label: t('bo.support.deletions.action.account'), onSelect: () => router.push(`/backoffice/shops?tab=accounts&sheet=${a.user.id}`), separated: items.length > 0 });
    } else if (r.data) {
      const d = r.data;
      items.push({ key: 'copy_link', label: t('admin.team.dd.action.copy_link'), onSelect: () => void copyText(d.statusUrl, t) });
      items.push({ key: 'copy_code', label: t('admin.team.dd.action.copy_code'), onSelect: () => void copyText(d.code, t) });
      items.push({ key: 'open_status', label: t('admin.team.dd.action.open_status'), onSelect: () => window.open(d.statusUrl, '_blank', 'noopener') });
    }
    if (shopTarget) items.push({ key: 'shop', label: t('bo.support.deletions.action.shop'), onSelect: () => router.push(shopHref(shopTarget)), separated: true });
    const heading = r.account ? r.account.user.email : (r.data?.code ?? '');
    return <ActionsMenu label={t('action.actions')} heading={heading} actions={items} />;
  };

  const total = query.data?.total;
  const count = total === undefined ? undefined : t('bo.support.deletions.count', { count: total });

  return (
    <div className="flex flex-col gap-3" data-testid="bo-support-tab-deletions">
      <AdminFilterBar list={list} search={t('bo.support.deletions.search')} quick={quick} count={count} />
      <AdminListBody<BoSupportDeletionRowDto>
        testId="bo-support-deletions"
        filters={quick}
        query={query}
        list={list}
        columns={columns}
        rowKey={(r) => r.key}
        label={t('bo.support.tab.deletions')}
        entity={t('admin.team.dd.entity')}
        empty={{ title: t('bo.support.deletions.empty'), description: t('bo.support.deletions.empty.description'), action: canWrite ? { label: t('bo.support.deletions.new'), onClick: onCreate } : undefined }}
        rowActions={menu}
        card={(r) => (
          <div className="flex w-full flex-col gap-1 px-3 py-3">
            <span className="flex items-center justify-between gap-2">
              <span className="ts-label-meta text-text-muted">{[f.short(r.requestedAt), t(`bo.support.deletions.kind.${r.kind}`)].join(' · ')}</span>
              <Pill className="whitespace-nowrap" tone={STATE_TONE[r.state]}>
                {t(`bo.support.deletions.state.${r.state}`)}
              </Pill>
            </span>
            <span className="min-w-0 text-[14px]">{person(r)}</span>
          </div>
        )}
      />
      <p className="ts-label-micro leading-4 text-text-muted">{t('bo.support.deletions.note')}</p>
      {canWrite ? (
        <NewDataDeletionDialog
          open={create}
          onClose={() => {
            onCloseCreate();
            void refresh();
          }}
        />
      ) : null}
      <DeletionActionDialog req={del?.req ?? null} action={del?.action ?? null} onClose={() => setDel(null)} />
    </div>
  );
}

/**
 * « Annuler » / « Vérifier à nouveau » / « Traiter maintenant » on an account-deletion request: the same endpoints and the
 * same rules as the old « Équipe » screen (`POST /admin/deletion-requests/:id/{cancel|resolve|process-now}`, reason ≥ 10
 * characters kept in the journal). The refusal stays inside the dialog with what was typed.
 */
function DeletionActionDialog({ req, action, onClose }: { req: DeletionRequestAdminDto | null; action: DelAction | null; onClose: () => void }) {
  const t = useT();
  const invalidate = useAdminInvalidate();
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<ServerErrors>(NO_ERRORS);
  const m = useMutation({ mutationFn: (b: { id: string; a: DelAction; reason: string }) => adminWrite<DeletionRequestAdminDto>(`/admin/deletion-requests/${b.id}/${b.a.replace('_', '-')}`, 'POST', { reason: b.reason }) });
  useOnOpen(!!action, () => {
    setReason('');
    setErrors(NO_ERRORS);
  });
  if (!req || !action) return null;
  const submit = async () => {
    setErrors(NO_ERRORS);
    try {
      const after = await m.mutateAsync({ id: req.id, a: action, reason: reason.trim() });
      void invalidate(BO_SUPPORT, '/admin/deletion-requests', '/admin/users');
      // « Vérifier à nouveau » only checks again (DEL-02): a request that stays blocked says so, with the reason in words
      const still = action === 'resolve' && after?.status === 'blocked' ? blockedReasonsText(t, after.blockedReasons?.length ? after.blockedReasons : [after.blockedReason]) : '';
      toast(still ? t('admin.team.del.resolve.still', { reason: still }) : t(`admin.team.del.${action}.done`));
      onClose();
    } catch (e) {
      // « Traiter maintenant » refused while the account still owns a shop — said in the admin's words
      if (action === 'process_now' && e instanceof ApiError && e.code === 'ACCOUNT_OWNS_WORKSPACE') setErrors({ form: t('admin.team.del.process_now.blocked'), fields: {} });
      else setErrors(toServerErrors(e, t, ['reason'], { ADMIN_REASON_REQUIRED: 'reason' }));
    }
  };
  return (
    <AdminDialog
      open
      onClose={onClose}
      testId={`bo-support-deletion-${action}`}
      size="sm"
      title={t(`bo.support.deletions.action.${action}`)}
      context={`${fullName(req.user) || t('admin.team.del.anonymous')} · ${req.user.email}`}
      note={t(`admin.team.del.${action}.note`)}
      destructive={action === 'process_now'}
      submitLabel={t(`bo.support.deletions.action.${action}`)}
      disabled={!reasonOk(reason)}
      pending={m.isPending}
      error={errors.form}
      onSubmit={() => void submit()}
    >
      <ReasonField value={reason} onChange={setReason} error={errors.fields.reason} />
    </AdminDialog>
  );
}
