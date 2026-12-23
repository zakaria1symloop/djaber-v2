'use client';
// « Entrer dans la boutique » (docs/specs/15-back-office-v3.md §4; Figma BO-03 `1132:45318`, BO-02j `1159:47618`).
// The administrator chooses to ACT in the shop (write session: they work as its owner, every action logged under their
// name) or only to LOOK (read session, as before). The dialog says beforehand what stays closed: the owner's own account,
// the shop's money, its deletion — and what Djaber left off in Configuration › Règles & limites.
import { IMPERSONATION_SWITCHES, PLATFORM_LIMITS_DEFAULTS, impersonationPolicyOf, type AdminWorkspaceDetailDto, type ImpersonationMode, type ImpersonationStartDto } from '@djaber/shared';
import { RadioCards } from '@djaber/ui';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useAdminSettings } from '@/features/admin-ops/api';
import { adminWrite, useAdminGet } from '@/features/admin/api';
import { AdminDialog, NO_ERRORS, ReasonField, reasonOk, toServerErrors, useOnOpen, type ServerErrors } from '@/features/admin/dialog-kit';
import { usePlatform } from '@/features/admin/platform';
import { useRouter } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { impersonation } from '@/lib/impersonation';

export type EnterShopTarget = { id: string; name: string };

/**
 * `returnTo`: where « Quitter » brings the administrator back (default: the shop's record). `ticketId`: the support ticket
 * the session answers (kept on the session and in the journal).
 */
export function EnterShopDialog({ ws, open, onClose, ticketId, returnTo }: { ws: EnterShopTarget | null; open: boolean; onClose: () => void; ticketId?: string; returnTo?: string }) {
  const t = useT();
  const router = useRouter();
  const { can } = usePlatform();
  const mayAct = can('admin.workspaces.act');
  const [mode, setMode] = useState<ImpersonationMode>(mayAct ? 'write' : 'read');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<ServerErrors>(NO_ERRORS);
  const m = useMutation({ mutationFn: (body: unknown) => adminWrite<ImpersonationStartDto>('/admin/impersonation/sessions', 'POST', body) });
  const settings = useAdminSettings();
  // the owner's account may be blocked — said before the session starts (UX-130)
  const detail = useAdminGet<AdminWorkspaceDetailDto>(open && ws ? `/admin/workspaces/${ws.id}` : null);
  const value = (key: string) => settings.data?.settings.find((x) => x.key === key)?.value;
  const minutes = (value('limits') as { impersonationMinutes?: number } | undefined)?.impersonationMinutes ?? PLATFORM_LIMITS_DEFAULTS.impersonationMinutes;
  const policy = impersonationPolicyOf(value('impersonation'));
  useOnOpen(open, () => {
    setMode(mayAct ? 'write' : 'read');
    setReason('');
    setErrors(NO_ERRORS);
  });
  if (!ws) return null;
  const submit = async () => {
    setErrors(NO_ERRORS);
    try {
      const r = await m.mutateAsync({ workspaceId: ws.id, reason: reason.trim(), mode, ...(ticketId ? { ticketId } : {}) });
      impersonation.start({
        sessionId: r.sessionId,
        token: r.token,
        expiresAt: r.expiresAt,
        workspaceId: r.workspace?.id ?? ws.id,
        workspaceName: r.workspace?.name ?? ws.name,
        mode: r.mode ?? mode,
        policy: r.policy ?? policy,
        returnTo: returnTo ?? `/backoffice/shops/${ws.id}`,
      });
      onClose();
      router.push('/home');
    } catch (e) {
      setErrors(toServerErrors(e, t, ['reason'], { ADMIN_REASON_REQUIRED: 'reason' }));
    }
  };
  const closed = IMPERSONATION_SWITCHES.filter((k) => !policy[k]);
  const opened = IMPERSONATION_SWITCHES.filter((k) => policy[k]);
  return (
    <AdminDialog
      open={open}
      onClose={onClose}
      testId="dlg-enter-shop"
      title={t('bo.enter.title', { name: ws.name })}
      context={t('bo.enter.context', { minutes })}
      submitLabel={t(mode === 'write' ? 'bo.enter.submit.write' : 'bo.enter.submit.read')}
      disabled={!reasonOk(reason)}
      pending={m.isPending}
      error={errors.form}
      onSubmit={() => void submit()}
    >
      {detail.data?.owner.blocked ? (
        <p className="rounded-card border border-accent-alert/60 p-3 text-[13px]" role="status" data-testid="enter-shop-owner-blocked">
          {t('admin.ws.ownerBlockedNote')}
        </p>
      ) : null}
      <RadioCards<ImpersonationMode>
        label={t('bo.enter.mode.label')}
        columns={2}
        value={mode}
        onChange={setMode}
        options={[
          { value: 'write', label: t('bo.enter.mode.write'), description: t('bo.enter.mode.write.hint'), disabledReason: mayAct ? undefined : t('bo.enter.mode.write.denied') },
          { value: 'read', label: t('bo.enter.mode.read'), description: t('bo.enter.mode.read.hint') },
        ]}
      />
      {mode === 'write' ? (
        <div className="flex flex-col gap-3 rounded-card border border-accent-alert/40 p-3 text-[13px] text-text-secondary" data-testid="enter-shop-rules">
          <p>{t('bo.enter.logged')}</p>
          <div>
            <p className="font-medium text-text-primary">{t('bo.enter.never.title')}</p>
            <ul className="mt-1 flex flex-col gap-0.5">
              <li>• {t('bo.enter.never.account')}</li>
              <li>• {t('bo.enter.never.money')}</li>
              <li>• {t('bo.enter.never.shop')}</li>
            </ul>
          </div>
          {closed.length ? (
            <div data-testid="enter-shop-closed">
              <p className="font-medium text-text-primary">{t('bo.enter.closed.title')}</p>
              <ul className="mt-1 flex flex-col gap-0.5">
                {closed.map((k) => (
                  <li key={k}>• {t(`bo.enter.switch.${k}`)}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {opened.length ? (
            <div data-testid="enter-shop-opened">
              <p className="font-medium text-text-primary">{t('bo.enter.opened.title')}</p>
              <ul className="mt-1 flex flex-col gap-0.5">
                {opened.map((k) => (
                  <li key={k}>• {t(`bo.enter.switch.${k}`)}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="rounded-card border border-line-hairline p-3 text-[13px] text-text-secondary" data-testid="enter-shop-rules">
          {t('bo.enter.read.rules')}
        </p>
      )}
      <ReasonField value={reason} onChange={setReason} error={errors.fields.reason} />
    </AdminDialog>
  );
}

/** One call for every screen of the back office that offers « Entrer dans la boutique ». */
export function useEnterShop() {
  const [target, setTarget] = useState<(EnterShopTarget & { ticketId?: string; returnTo?: string }) | null>(null);
  return {
    enter: (ws: EnterShopTarget, o: { ticketId?: string; returnTo?: string } = {}) => setTarget({ ...ws, ...o }),
    dialog: <EnterShopDialog ws={target} open={!!target} onClose={() => setTarget(null)} ticketId={target?.ticketId} returnTo={target?.returnTo} />,
  };
}
