'use client';
// « Équipe » of Configuration (docs/specs/15-back-office-v3.md §5.10; Figma BO-08g `1165:48101`): the people of Djaber
// who may open the back office. ONE list — the members and the invitations still waiting (`GET /admin/platform-members`,
// read whole; the number of journal lines of the last 30 days comes from `GET /admin/bo/settings/team/activity`) — each
// person with their photo, filters by role, double authentication and state (the row of the frame) and, in « Tous les
// filtres », the administrator who sent an invitation; then « Ce que chaque rôle peut faire », read from the permission
// table the API checks. Change the role (the dialog asks the 2FA code), force the double authentication and close the
// sessions (each asks a reason), invite and revoke are the routes and dialogs of the old « Équipe » screen.
import { BO_SETTINGS_TEAM_ACTIVITY_DAYS, type BoSettingsTeamActivityDto, type PlatformMemberDto, type PlatformTeamDto } from '@djaber/shared';
import { ActionsMenu, Button, MonoChip, OpsPanel, toast, type Column, type MenuAction } from '@djaber/ui';
import { useMutation } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useConfirmAction } from '@/components/confirm-action';
import { adminWrite, useAdminGet, useAdminInvalidate } from '@/features/admin/api';
import { AdminDialog, NO_ERRORS, ReasonField, reasonOk, toServerErrors, useOnOpen, type ServerErrors } from '@/features/admin/dialog-kit';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { ReasonConfirmDialog, type ReasonConfirm } from '@/features/admin/reason-confirm';
import { adminReason } from '@/features/admin/reasons';
import { ChangeRoleDialog, InviteMemberDialog } from '@/features/admin/team/dialogs';
import { fullName, useFormats } from '@/features/admin/ui';
import { BoPage, BoThumb } from '@/features/backoffice/kit';
import { useRouter } from '@/i18n/navigation';
import { toMenuActions } from '@/lib/actions';
import { errorMessage } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { useListState } from '@/lib/use-list-state';
import { useBoRelationFilter } from '../relation-filter';
import { ROLE_CAPABILITIES, TEAM_LOCAL, TEAM_ROLES, TEAM_STATES, roleCapabilities, teamRows, type TeamRow } from './logic';
import { useLocalList, useSectionEyebrow } from './parts';
import { BO_TEAM_LIST } from './specs';

export function TeamSection() {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const confirm = useConfirmAction();
  const invalidate = useAdminInvalidate();
  const { can, userId } = usePlatform();
  const write = can('admin.team.write');
  const eyebrow = useSectionEyebrow('team');
  const team = useAdminGet<PlatformTeamDto>('/admin/platform-members');
  const activity = useAdminGet<BoSettingsTeamActivityDto>('/admin/bo/settings/team/activity');
  const list = useListState(BO_TEAM_LIST);
  const rows = useMemo(() => (team.data ? teamRows(team.data, activity.data ? new Map(activity.data.members.map((m) => [m.userId, m.actions])) : null) : undefined), [team.data, activity.data]);
  const query = useLocalList(team, rows, list, TEAM_LOCAL);
  const [invite, setInvite] = useState(false);
  const [role, setRole] = useState<{ member: PlatformMemberDto; remove: boolean } | null>(null);
  const [force2fa, setForce2fa] = useState<PlatformMemberDto | null>(null);
  const [sessions, setSessions] = useState<ReasonConfirm | null>(null);
  const revoke = useMutation({ mutationFn: (id: string) => adminWrite(`/admin/platform-members/invitations/${id}`, 'DELETE') });

  const members = team.data?.members.length ?? 0;
  const waiting = team.data?.invitations.filter((i) => !i.acceptedAt).length ?? 0;
  // « Tous les filtres » (BO-00b): two sections — the person, the invitation
  const g = { person: t('bo.settings.group.person'), invitation: t('bo.settings.group.invitation') };
  const invitedBy = useBoRelationFilter(list, { key: 'invitedById', label: t('bo.settings.team.filter.invitedBy'), entity: 'admin' });
  // the row of the frame: Rôle · Double authentification · État
  const quick: AdminFilter[] = [
    { kind: 'multi', key: 'role', group: g.person, label: t('admin.team.col.role'), options: TEAM_ROLES.map((v) => ({ value: v, label: t(`bo.settings.team.role.${v}`) })) },
    { kind: 'single', key: 'twoFa', group: g.person, label: t('bo.settings.team.filter.twoFa'), options: (['on', 'off'] as const).map((v) => ({ value: v, label: t(`bo.settings.team.twoFa.${v}`) })) },
    { kind: 'multi', key: 'state', group: g.person, label: t('bo.settings.col.state'), options: TEAM_STATES.map((v) => ({ value: v, label: t(`bo.settings.team.state.${v}`) })) },
  ];
  const panel: AdminFilter[] = [{ ...invitedBy, group: g.invitation }];
  // « NON » says why it matters: the access is blocked, the rule applies from a day, or the account is a test exemption
  const twoFa = (r: TeamRow) => {
    const m = r.member;
    if (!m) return <span className="text-text-muted">—</span>;
    if (m.totpEnabled) return <MonoChip tone="success">{t('bo.settings.team.twoFa.on')}</MonoChip>;
    return (
      <span className="flex flex-col items-start gap-0.5">
        <MonoChip tone={m.accessBlocked ? 'danger' : 'warning'}>{t('bo.settings.team.twoFa.off')}</MonoChip>
        <span className="ts-label-meta text-text-muted">{m.accessBlocked ? t('bo.settings.team.twoFa.blocked') : m.twoFaRequiredFrom ? t('bo.settings.team.twoFa.from', { date: f.date(m.twoFaRequiredFrom) }) : t('bo.settings.team.twoFa.exempt')}</span>
      </span>
    );
  };
  const columns: Column<TeamRow>[] = [
    {
      key: 'person',
      header: t('bo.settings.team.col.person'),
      sortKey: 'person',
      hideable: false,
      className: 'max-w-[280px]',
      cell: (r) => (
        <span className="flex min-w-0 items-center gap-2.5">
          <BoThumb src={r.member?.avatarUrl} name={r.name || r.email} />
          <span className="flex min-w-0 max-w-[216px] flex-col">
            {r.member ? (
              <span className="truncate font-medium" dir="auto">
                {r.name}
                {r.member.userId === userId ? ` (${t('admin.team.you')})` : ''}
              </span>
            ) : null}
            <span dir="ltr" title={r.email} className={r.member ? 'max-w-full self-start truncate ts-label-meta text-text-muted' : 'max-w-full self-start truncate font-medium'}>
              {r.email}
            </span>
            {r.invitation ? <span className="ts-label-meta text-text-muted">{t('bo.settings.team.invitedOn', { date: f.short(r.invitation.createdAt), expires: f.short(r.invitation.expiresAt) })}</span> : null}
          </span>
        </span>
      ),
    },
    { key: 'role', header: t('admin.team.col.role'), sortKey: 'role', cell: (r) => <MonoChip tone={r.role === 'super_admin' ? 'danger' : 'neutral'}>{t(`bo.settings.team.role.${r.role}`)}</MonoChip> },
    { key: 'twoFa', header: t('bo.settings.team.col.twoFa'), sortKey: 'twoFa', cell: twoFa },
    { key: 'lastLogin', header: t('bo.settings.team.col.lastLogin'), sortKey: 'lastLogin', hideBelow: 'lg', cell: (r) => (r.lastLoginAt ? f.ago(r.lastLoginAt) : '—') },
    { key: 'actions', header: t('bo.settings.team.col.actions', { days: BO_SETTINGS_TEAM_ACTIVITY_DAYS }), sortKey: 'actions', ltr: true, hideBelow: '2xl', cell: (r) => (r.actions === null ? '—' : f.num(r.actions)) },
    {
      key: 'state',
      header: t('bo.settings.col.state'),
      sortKey: 'state',
      cell: (r) => <MonoChip tone={r.state === 'active' ? 'success' : r.state === 'blocked' ? 'danger' : 'info'}>{t(`bo.settings.team.state.${r.state}`)}</MonoChip>,
    },
  ];
  const menu = (r: TeamRow) => {
    const m = r.member;
    if (m) {
      const edit = m.actions.find((a) => a.key === 'edit');
      const items: MenuAction[] = [
        ...toMenuActions(
          m.actions,
          {
            edit: { label: t('bo.settings.team.action.role'), onSelect: () => setRole({ member: m, remove: false }), hidden: !write },
            // a confirmation with a reason, never one click
            force_2fa: { label: t('bo.settings.team.action.force2fa'), onSelect: () => setForce2fa(m), destructive: true, hidden: !write },
            sessions: {
              label: t('bo.settings.team.action.sessions'),
              local: true,
              hidden: !can('admin.users.write'),
              onSelect: () =>
                setSessions({
                  title: t('bo.settings.team.action.sessions'),
                  context: `${fullName(m)} · ${m.email}`,
                  submitLabel: t('admin.users.revoke_sessions.submit'),
                  path: `/admin/users/${m.userId}/revoke-sessions`,
                  done: t('admin.users.revoke_sessions.done'),
                  invalidate: '/admin/platform-members',
                }),
            },
            journal: { label: t('bo.settings.team.action.journal'), local: true, hidden: !can('admin.audit.read'), onSelect: () => router.push(`/backoffice/journal?actorId=${m.userId}`) },
          },
          t,
        ),
        // « Retirer de l'équipe » is the role dialog opened on « aucun rôle »: same route, same 2FA code, same refusals
        ...(write && edit ? [{ key: 'remove', label: t('bo.settings.team.action.remove'), destructive: true, separated: true, onSelect: edit.enabled ? () => setRole({ member: m, remove: true }) : undefined, disabledReason: edit.enabled ? undefined : adminReason(t, edit) }] : []),
      ];
      return items.length ? <ActionsMenu label={t('action.actions')} heading={fullName(m) || m.email} actions={items} /> : null;
    }
    const i = r.invitation;
    if (!i || !write) return null;
    return (
      <ActionsMenu
        label={t('action.actions')}
        heading={i.email}
        actions={[
          {
            key: 'revoke',
            label: t('bo.settings.team.action.revoke'),
            destructive: true,
            onSelect: () =>
              confirm.ask({
                title: t('admin.team.invitation.revokeConfirm', { email: i.email }),
                confirmLabel: t('admin.team.invitation.revoke'),
                destructive: true,
                run: () =>
                  revoke
                    .mutateAsync(i.id)
                    .then(() => {
                      void invalidate('/admin/platform-members', '/admin/invitations');
                      toast(t('admin.team.invitation.revoked'));
                    })
                    .catch((e) => toast({ tone: 'danger', message: errorMessage(e, t) })),
              }),
          },
        ]}
      />
    );
  };

  return (
    <BoPage
      permission="admin.team.read"
      eyebrow={eyebrow}
      title={t('bo.settings.team.title')}
      description={team.data ? t('bo.settings.team.sentence', { members, invitations: waiting }) : t('bo.settings.team.description')}
      testId="bo-settings-team"
      actions={
        write ? (
          <Button variant="primary" onClick={() => setInvite(true)} data-testid="bo-settings-invite">
            {t('bo.settings.team.invite')}
          </Button>
        ) : null
      }
    >
      <div className="flex flex-col gap-3" data-testid="bo-settings-tab-team">
        <AdminFilterBar list={list} search={t('bo.settings.team.search')} quick={quick} panel={panel} count={query.data ? t('bo.settings.team.count', { count: query.data.total }) : undefined} />
        <AdminListBody
          testId="bo-settings-team-list"
          filters={[...quick, ...panel]}
          query={query}
          list={list}
          columns={columns}
          rowKey={(r) => r.id}
          label={t('bo.settings.team.title')}
          entity={t('bo.settings.team.entity')}
          empty={{ title: t('bo.settings.team.empty'), action: write ? { label: t('bo.settings.team.invite'), onClick: () => setInvite(true) } : undefined }}
          rowActions={menu}
        />
        <OpsPanel title={t('bo.settings.team.roles.title')} sub={t('bo.settings.team.roles.sub')} data-testid="bo-settings-role-matrix">
          <ul className="flex flex-col divide-y divide-line-hairline">
            {TEAM_ROLES.map((r) => {
              const held = roleCapabilities(r);
              return (
                <li key={r} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center" data-role={r}>
                  <span className="w-40 shrink-0 text-[14px] font-medium">{t(`bo.settings.team.role.${r}`)}</span>
                  <span className="flex flex-wrap gap-1.5">
                    {ROLE_CAPABILITIES.filter((c) => held.includes(c.key)).map((c) => (
                      <MonoChip key={c.key} tone={c.key === 'view' ? 'neutral' : 'info'}>
                        {t(`bo.settings.team.capability.${c.key}`)}
                      </MonoChip>
                    ))}
                  </span>
                </li>
              );
            })}
          </ul>
        </OpsPanel>
      </div>
      <InviteMemberDialog open={invite} onClose={() => setInvite(false)} />
      <ChangeRoleDialog
        user={role ? { id: role.member.userId, name: fullName(role.member), platformRole: role.member.platformRole } : null}
        open={!!role}
        initialRole={role?.remove ? 'none' : undefined}
        onClose={() => setRole(null)}
      />
      <Force2faDialog member={force2fa} onClose={() => setForce2fa(null)} />
      <ReasonConfirmDialog req={sessions} onClose={() => setSessions(null)} testId="bo-settings-dlg-sessions" />
      {confirm.element}
    </BoPage>
  );
}

/** « Forcer la double authentification » — the dialog of the old « Équipe » screen: a reason, then the member sets it up again at the next sign-in. */
function Force2faDialog({ member, onClose }: { member: PlatformMemberDto | null; onClose: () => void }) {
  const t = useT();
  const invalidate = useAdminInvalidate();
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<ServerErrors>(NO_ERRORS);
  const m = useMutation({ mutationFn: (b: { userId: string; reason: string }) => adminWrite(`/admin/platform-members/${b.userId}/force-2fa`, 'POST', { reason: b.reason }) });
  useOnOpen(!!member, () => {
    setReason('');
    setErrors(NO_ERRORS);
  });
  if (!member) return null;
  const submit = async () => {
    setErrors(NO_ERRORS);
    try {
      await m.mutateAsync({ userId: member.userId, reason: reason.trim() });
      void invalidate('/admin/platform-members');
      toast(t('admin.team.forced2fa'));
      onClose();
    } catch (e) {
      setErrors(toServerErrors(e, t, ['reason'], { ADMIN_REASON_REQUIRED: 'reason' }));
    }
  };
  return (
    <AdminDialog
      open
      onClose={onClose}
      testId="bo-settings-dlg-force-2fa"
      size="sm"
      title={t('bo.settings.team.action.force2fa')}
      context={`${fullName(member)} · ${member.email}`}
      note={t('admin.team.force2fa.note')}
      destructive
      submitLabel={t('bo.settings.team.action.force2fa')}
      disabled={!reasonOk(reason)}
      pending={m.isPending}
      error={errors.form}
      onSubmit={() => void submit()}
    >
      <ReasonField value={reason} onChange={setReason} error={errors.fields.reason} />
    </AdminDialog>
  );
}
