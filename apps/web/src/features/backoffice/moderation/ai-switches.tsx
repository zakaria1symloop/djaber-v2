'use client';
// New back office — « Modération », card « Validation par l'IA » above the products to validate (Figma BO-04; 15 §5.3;
// PV-DJABER-03 D16 — owner decision: « the AI accepts products automatically » is an option the admin turns on and off).
// The two switches are the platform setting `moderation_policy` (`GET /admin/settings`); a change is the same audited write
// as the settings screen: `PUT /admin/settings/moderation_policy { value, reason, version }` — reason ≥ 10 characters, kept
// in the journal; a version read before a colleague's change is refused (409) and the card reads the setting again.
import { moderationPolicyOf } from '@djaber/shared';
import { Button, Card, Pill, Skeleton } from '@djaber/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { AdminDialog, ReasonField, reasonOk, useOnOpen } from '@/features/admin/dialog-kit';
import { usePlatform } from '@/features/admin/platform';
import { opsApi, opsKeys } from '@/features/admin-ops/api';
import { withAiAutoDecide, withAiReview } from '@/features/admin-ops/logic';
import { ApiError } from '@/lib/api';
import { errorMessage } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { aiModeOf } from './logic';

type Switch = 'aiReview' | 'aiAutoDecide';
type Change = { key: Switch; on: boolean };

export function AiSwitchCard() {
  const t = useT();
  const { can } = usePlatform();
  const canRead = can('admin.settings.read');
  const canWrite = can('admin.settings.write');
  const settings = useQuery({ queryKey: opsKeys.settings, queryFn: () => opsApi.settings(), enabled: canRead });
  const [change, setChange] = useState<Change | null>(null);
  if (!canRead) return null;
  if (settings.isPending) return <Skeleton className="h-24 w-full" />;
  if (settings.isError || !settings.data) {
    return (
      <Card className="flex flex-wrap items-center gap-3 px-4 py-3" data-testid="bo-moderation-ai">
        <span className="min-w-0 flex-1 text-[14px] text-text-secondary">{t('bo.moderation.ai.loadError')}</span>
        <Button size="sm" onClick={() => void settings.refetch()}>
          {t('action.retry')}
        </Button>
      </Card>
    );
  }
  const row = settings.data.settings.find((s) => s.key === 'moderation_policy');
  const policy = moderationPolicyOf(row?.value);
  const mode = aiModeOf(policy);
  const lines: { key: Switch; on: boolean; blocked?: string }[] = [
    { key: 'aiReview', on: policy.aiReview },
    { key: 'aiAutoDecide', on: policy.aiAutoDecide, blocked: policy.aiReview ? undefined : t('adminSettings.moderation.aiAutoDecideNeedsReview') },
  ];
  return (
    <Card className="flex flex-col gap-3 px-4 py-4" data-testid="bo-moderation-ai" data-mode={mode}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="ts-label-section uppercase text-text-muted">{t('bo.moderation.ai.title')}</h2>
        <p className="min-w-0 flex-1 text-[14px] text-text-secondary">{t(`bo.moderation.ai.mode.${mode}`)}</p>
      </div>
      <ul className="flex flex-col divide-y divide-line-hairline">
        {lines.map((l) => (
          <li key={l.key} className="flex flex-wrap items-center gap-3 py-2.5" data-testid={`bo-moderation-ai-${l.key}`} data-on={l.on ? '1' : '0'}>
            <div className="min-w-0 flex-1">
              <div className="text-[14px]">{t(`adminSettings.moderation.${l.key}`)}</div>
              <div className="text-[12px] text-text-muted">{t(`adminSettings.moderation.${l.key}Hint`)}</div>
            </div>
            <Pill tone={l.on ? 'success' : 'neutral'}>{t(l.on ? 'bo.moderation.ai.on' : 'bo.moderation.ai.off')}</Pill>
            {canWrite ? (
              <Button size="sm" onClick={() => setChange({ key: l.key, on: !l.on })} disabledReason={!l.on ? l.blocked : undefined} data-testid={`bo-moderation-ai-${l.key}-toggle`}>
                {t(l.on ? 'bo.moderation.ai.turnOff' : 'bo.moderation.ai.turnOn')}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {canWrite ? null : <p className="ts-label-meta text-text-muted">{t('bo.moderation.ai.readOnly')}</p>}
      <SwitchDialog change={change} policy={policy} version={row?.version} onClose={() => setChange(null)} />
    </Card>
  );
}

function SwitchDialog({ change, policy, version, onClose }: { change: Change | null; policy: ReturnType<typeof moderationPolicyOf>; version: number | undefined; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  useOnOpen(!!change, () => {
    setReason('');
    setError(null);
  });
  const send = useMutation({
    mutationFn: (c: Change) => {
      const ai = { aiReview: policy.aiReview, aiAutoDecide: policy.aiAutoDecide };
      const next = c.key === 'aiReview' ? withAiReview(ai, c.on) : withAiAutoDecide(ai, c.on);
      return opsApi.putSetting('moderation_policy', { manualReviewAll: policy.manualReviewAll, ...next }, reason.trim(), version);
    },
  });
  const submit = async () => {
    if (!change) return;
    setError(null);
    try {
      await send.mutateAsync(change);
      await qc.invalidateQueries({ queryKey: opsKeys.settings });
      onClose();
    } catch (e) {
      setError(errorMessage(e, t));
      // a colleague changed the setting meanwhile: the card shows the new state, the reason typed stays
      if (e instanceof ApiError && e.status === 409) void qc.invalidateQueries({ queryKey: opsKeys.settings });
    }
  };
  const label = change ? t(`adminSettings.moderation.${change.key}`) : '';
  // turning the reading off also stops « l'IA décide seule » (one cannot go without the other): said before the write
  const alsoStops = change?.key === 'aiReview' && !change.on && policy.aiAutoDecide;
  return (
    <AdminDialog
      open={!!change}
      onClose={onClose}
      testId="bo-moderation-ai-dialog"
      size="sm"
      title={change?.on ? t('bo.moderation.ai.dialog.on', { label }) : t('bo.moderation.ai.dialog.off', { label })}
      context={change ? t(`adminSettings.moderation.${change.key}Hint`) : undefined}
      note={alsoStops ? t('bo.moderation.ai.dialog.alsoStops') : undefined}
      error={error}
      submitLabel={change?.on ? t('bo.moderation.ai.turnOn') : t('bo.moderation.ai.turnOff')}
      onSubmit={() => void submit()}
      pending={send.isPending}
      disabled={!reasonOk(reason)}
    >
      <ReasonField value={reason} onChange={setReason} />
    </AdminDialog>
  );
}
