'use client';
// BO-06e — « Codes promo » (Figma `1161:54323`, docs/specs/15-back-office-v3.md §5.5): ONE list of the promo codes
// (`GET /admin/promo-codes`). The row of filters is the one of the frame (État · S'applique à = who may use the code);
// « Tous les filtres » adds, in sections, the kind of discount, the offer the code is limited to, the administrator who
// created it, the shop it is reserved for and a shop that used it — offer, administrator and shops are picked among the
// records. Sortable headers. Create / edit and the list of the shops that used a code are the tested dialogs of the old
// « Crédits » page; « Désactiver » asks before it acts.
import type { PromoCodeDto } from '@djaber/shared';
import { ActionsMenu, FrameNote, toast, type Column, type MenuAction } from '@djaber/ui';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useConfirmAction } from '@/components/confirm-action';
import { adminWrite, useAdminInvalidate, useAdminList } from '@/features/admin/api';
import { PromoDialog, RedemptionsDialog } from '@/features/admin/credits/parts';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { AdminPill, useFormats } from '@/features/admin/ui';
import { errorMessage } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { useBoRelationFilter } from '../relation-filter';
import { PersonCell, usePaymentGroups } from './parts';
import { BO_PROMOS_LIST } from './specs';

const STATES = ['active', 'used', 'expired', 'inactive'] as const;
const KINDS = ['percent_discount', 'fixed_discount', 'credits', 'trial_extension'] as const;
/** Who may use a code (`PromoCode.target`). */
const TARGETS = ['all', 'new_workspaces', 'existing', 'workspace'] as const;

export function PromosTab({ creating, onCreatingDone }: { creating: boolean; onCreatingDone: () => void }) {
  const t = useT();
  const f = useFormats();
  const { can } = usePlatform();
  const write = can('admin.billing.write');
  const invalidate = useAdminInvalidate();
  const confirm = useConfirmAction();
  const list = useListState(BO_PROMOS_LIST);
  const promos = useAdminList<PromoCodeDto>('/admin/promo-codes', list.apiQuery());
  const [editing, setEditing] = useState<PromoCodeDto | null>(null);
  const [redemptions, setRedemptions] = useState<PromoCodeDto | null>(null);
  const deactivate = useMutation({ mutationFn: (id: string) => adminWrite(`/admin/promo-codes/${id}/deactivate`, 'POST', {}) });

  // « Tous les filtres » (BO-00b): one section per record — the promo code, the shops
  const g = usePaymentGroups();
  const plan = useBoRelationFilter(list, { key: 'planId', label: t('bo.payments.promos.plan'), entity: 'plan', multi: true });
  const createdBy = useBoRelationFilter(list, { key: 'createdById', label: t('admin.credits.col.createdBy'), entity: 'admin' });
  const reservedFor = useBoRelationFilter(list, { key: 'targetWorkspaceId', label: t('bo.payments.promos.reservedFor'), entity: 'workspace' });
  const usedBy = useBoRelationFilter(list, { key: 'usedByWorkspaceId', label: t('bo.payments.promos.usedBy'), entity: 'workspace' });
  // the row of the frame: État · S'applique à
  const quick: AdminFilter[] = [
    { kind: 'multi', key: 'state', group: g.promo, label: t('admin.subs.col.state'), options: STATES.map((v) => ({ value: v, label: t(`admin.credits.promoState.${v}`) })) },
    { kind: 'multi', key: 'target', group: g.promo, label: t('bo.payments.promos.appliesTo'), options: TARGETS.map((v) => ({ value: v, label: t(`bo.payments.promos.target.${v}`) })) },
  ];
  const panel: AdminFilter[] = [
    { kind: 'multi', key: 'kind', group: g.promo, label: t('bo.payments.promos.kind'), options: KINDS.map((v) => ({ value: v, label: t(`admin.credits.kind.${v}`) })) },
    { ...plan, group: g.promo },
    { ...createdBy, group: g.promo },
    { ...reservedFor, group: g.shop },
    { ...usedBy, group: g.shop },
  ];

  /** « −20 % 3 mois · starter & pro », « +500 crédits », « +7 j d'essai » — the wording of the old page. */
  const effect = (p: PromoCodeDto) => {
    const v = p.kind === 'percent_discount' ? `−${p.value} %` : p.kind === 'fixed_discount' ? `−${f.money(p.value)}` : p.kind === 'credits' ? t('admin.credits.effect.credits', { count: f.num(p.value), countN: p.value }) : t('admin.credits.effect.trial', { days: p.value });
    const per = p.periods ? ` ${t('admin.credits.effect.periods', { count: p.periods })}` : '';
    return `${v}${per}`;
  };
  /** The conditions under the code: who may use it, on which plans, how often, until when. */
  const conditions = (p: PromoCodeDto) =>
    [
      t(`admin.credits.target.${p.target}`),
      p.targetWorkspace ? p.targetWorkspace.name : null,
      p.planSlugs.length ? p.planSlugs.join(' & ') : null,
      t('admin.credits.perWorkspace', { count: p.perWorkspaceLimit }),
      p.validFrom || p.validTo ? `${f.date(p.validFrom)} → ${f.date(p.validTo)}` : t('admin.credits.permanent'),
    ]
      .filter(Boolean)
      .join(' · ');
  const columns: Column<PromoCodeDto>[] = [
    {
      key: 'code',
      header: t('admin.credits.col.code'),
      sortKey: 'code',
      hideable: false,
      cell: (p) => (
        <span className="flex min-w-0 flex-col">
          <span dir="ltr" className="self-start font-mono text-[13px] font-medium">
            {p.code}
          </span>
          <span className="truncate ts-label-meta text-text-muted" dir="auto">
            {conditions(p)}
          </span>
        </span>
      ),
    },
    { key: 'effect', header: t('bo.payments.promos.discount'), sortKey: 'value', cell: (p) => <span dir="auto">{effect(p)}</span> },
    {
      key: 'uses',
      header: t('bo.payments.promos.used'),
      sortKey: 'uses',
      cell: (p) => (
        <span dir="ltr">
          {f.num(p.uses)} / {p.maxUses ? f.num(p.maxUses) : '∞'}
        </span>
      ),
    },
    { key: 'state', header: t('admin.subs.col.state'), sortKey: 'state', cell: (p) => <AdminPill group="Promo.state" value={p.state}>{t(`admin.credits.promoState.${p.state}`)}</AdminPill> },
    { key: 'by', header: t('admin.credits.col.createdBy'), hideBelow: 'xl', cell: (p) => (typeof p.createdBy === 'string' ? <span className="text-text-muted">{t('bo.payments.promos.bySystem')}</span> : <PersonCell person={p.createdBy} />) },
    { key: 'created', header: t('bo.payments.promos.created'), sortKey: 'createdAt', hideBelow: 'lg', cell: (p) => f.short(p.createdAt) },
  ];
  const menu = (p: PromoCodeDto) => {
    const actions: MenuAction[] = [
      ...(write ? [{ key: 'edit', label: t('admin.credits.promo.edit'), onSelect: () => setEditing(p) }] : []),
      { key: 'redemptions', label: t('admin.credits.promo.redemptions', { count: p.uses }), onSelect: () => setRedemptions(p) },
      ...(write
        ? [
            {
              key: 'deactivate',
              label: t('admin.credits.promo.deactivate'),
              destructive: true,
              separated: true,
              // a code that is not active has nothing to switch off: the item stays, greyed, and says why
              disabledReason: p.state === 'active' ? undefined : t('bo.payments.promos.notActive', { state: t(`admin.credits.promoState.${p.state}`) }),
              onSelect:
                p.state === 'active'
                  ? () =>
                      confirm.ask({
                        title: t('admin.credits.promo.deactivateConfirm', { code: p.code }),
                        confirmLabel: t('admin.credits.promo.deactivate'),
                        destructive: true,
                        run: () =>
                          deactivate
                            .mutateAsync(p.id)
                            .then(() => {
                              void invalidate('/admin/promo-codes', '/admin/bo/payments');
                              toast(t('admin.credits.promo.deactivated', { code: p.code }));
                            })
                            .catch((e) => toast({ tone: 'danger', message: errorMessage(e, t) })),
                      })
                  : undefined,
            },
          ]
        : []),
    ];
    return <ActionsMenu label={t('action.actions')} heading={p.code} actions={actions} />;
  };

  return (
    <div className="flex flex-col gap-3" data-testid="bo-payments-tab-promos">
      <AdminFilterBar list={list} search={t('bo.payments.promos.search')} quick={quick} panel={panel} count={promos.data ? t('bo.payments.promos.count', { count: promos.data.total }) : undefined} />
      <AdminListBody
        testId="bo-payments-promos-list"
        filters={[...quick, ...panel]}
        query={promos}
        list={list}
        columns={columns}
        rowKey={(p) => p.id}
        label={t('admin.credits.promos.title')}
        entity={t('bo.payments.promos.entity')}
        empty={{ title: t('admin.credits.promos.empty'), description: t('bo.payments.promos.emptyHint') }}
        rowActions={menu}
      />
      <FrameNote>{t('admin.credits.promos.rules')}</FrameNote>
      <PromoDialog
        promo={editing}
        open={!!editing || creating}
        onClose={() => {
          setEditing(null);
          onCreatingDone();
        }}
      />
      <RedemptionsDialog promo={redemptions} onClose={() => setRedemptions(null)} />
      {confirm.element}
    </div>
  );
}
