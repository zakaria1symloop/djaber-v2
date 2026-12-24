'use client';
// New back office — « Modération », card « Validation par l'IA » above the products to validate (Figma BO-04; 15 §5.3;
// PV-DJABER-03 D16 — owner decision: « the AI accepts products automatically » is an option the admin turns on and off).
// The two switches are the platform setting `moderation_policy` (`GET /admin/settings`); a change is the same audited write
// as the settings screen: `PUT /admin/settings/moderation_policy { value, reason, version }` — reason ≥ 10 characters, kept
// in the journal; a version read before a colleague's change is refused (409) and the card reads the setting again.
// Owner request 24/12/2026 — third line « Consignes pour l'IA »: a free text the administrators write to tell the AI what
// else to forbid, what to leave to a person and what to allow (setting `moderation_ai_instructions`, same audited write).
import { MODERATION_AI_INSTRUCTIONS_MAX, moderationAiInstructionsOf, moderationPolicyOf } from '@djaber/shared';
import { Button, Card, Field, FormAlert, Pill, Skeleton, Textarea } from '@djaber/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { AdminDialog, ReasonField, reasonOk, useOnOpen } from '@/features/admin/dialog-kit';
import { usePlatform } from '@/features/admin/platform';
import { useFormats } from '@/features/admin/ui';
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
  const [writing, setWriting] = useState(false);
  const f = useFormats();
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
  const instructionsRow = settings.data.settings.find((s) => s.key === 'moderation_ai_instructions');
  const instructions = moderationAiInstructionsOf(instructionsRow?.value);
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
        <li className="flex flex-wrap items-center gap-3 py-2.5" data-testid="bo-moderation-ai-instructions" data-on={instructions ? '1' : '0'}>
          <div className="min-w-0 flex-1">
            <div className="text-[14px]">{t('bo.moderation.ai.instructions.title')}</div>
            <div className="text-[12px] text-text-muted">{t('bo.moderation.ai.instructions.hint')}</div>
            {instructions ? (
              <p dir="auto" className="mt-1 line-clamp-2 whitespace-pre-line text-[12px] text-text-secondary">
                {instructions}
              </p>
            ) : null}
          </div>
          <Pill tone={instructions ? 'success' : 'neutral'}>{instructions ? t('bo.moderation.ai.instructions.set', { chars: f.num(instructions.length) }) : t('bo.moderation.ai.instructions.none')}</Pill>
          <Button size="sm" onClick={() => setWriting(true)} data-testid="bo-moderation-ai-instructions-edit">
            {t(canWrite ? (instructions ? 'bo.moderation.ai.instructions.edit' : 'bo.moderation.ai.instructions.write') : 'bo.moderation.ai.instructions.view')}
          </Button>
        </li>
      </ul>
      {canWrite ? null : <p className="ts-label-meta text-text-muted">{t('bo.moderation.ai.readOnly')}</p>}
      <InstructionsDialog open={writing} current={instructions} version={instructionsRow?.version} readingOn={policy.aiReview} write={canWrite} onClose={() => setWriting(false)} />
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

const IDEAS = ['forbid', 'person', 'allow'] as const;

/** « Consignes pour l'IA »: the text, three ready starts, a reason; an empty text removes the instructions. */
function InstructionsDialog({ open, current, version, readingOn, write, onClose }: { open: boolean; current: string; version: number | undefined; readingOn: boolean; write: boolean; onClose: () => void }) {
  const t = useT();
  const f = useFormats();
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  useOnOpen(open, () => {
    setText(current);
    setReason('');
    setError(null);
  });
  const clean = text.trim();
  const over = clean.length > MODERATION_AI_INSTRUCTIONS_MAX;
  const same = clean === current;
  const send = useMutation({ mutationFn: () => opsApi.putSetting('moderation_ai_instructions', { text: clean }, reason.trim(), version ?? 0) });
  const submit = async () => {
    setError(null);
    try {
      await send.mutateAsync();
      await qc.invalidateQueries({ queryKey: opsKeys.settings });
      onClose();
    } catch (e) {
      setError(errorMessage(e, t));
      // a colleague saved meanwhile: the card reads the text again, what is typed here stays
      if (e instanceof ApiError && e.status === 409) void qc.invalidateQueries({ queryKey: opsKeys.settings });
    }
  };
  return (
    <AdminDialog
      open={open}
      onClose={onClose}
      testId="bo-moderation-ai-instructions-dialog"
      size="lg"
      title={t('bo.moderation.ai.instructions.title')}
      context={t('bo.moderation.ai.instructions.context')}
      note={t('bo.moderation.ai.instructions.note')}
      error={error}
      submitLabel={t(clean || !current ? 'action.save' : 'bo.moderation.ai.instructions.remove')}
      onSubmit={() => void submit()}
      pending={send.isPending}
      disabled={!write || same || over || !reasonOk(reason)}
      disabledReason={!write ? t('bo.moderation.ai.readOnly') : over ? t('bo.moderation.ai.instructions.tooLong') : same ? t('bo.moderation.ai.instructions.unchanged') : undefined}
    >
      {readingOn ? null : <FormAlert tone="warning">{t('bo.moderation.ai.instructions.readingOff')}</FormAlert>}
      <Field label={t('bo.moderation.ai.instructions.label')} htmlFor="f-mod-ai-instructions" hint={t('bo.moderation.ai.instructions.count', { chars: f.num(clean.length), max: f.num(MODERATION_AI_INSTRUCTIONS_MAX) })} error={over ? t('bo.moderation.ai.instructions.tooLong') : undefined}>
        <Textarea id="f-mod-ai-instructions" name="instructions" dir="auto" rows={10} value={text} readOnly={!write} placeholder={t('bo.moderation.ai.instructions.placeholder')} onChange={(e) => setText(e.target.value)} />
      </Field>
      {write ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] text-text-muted">{t('bo.moderation.ai.instructions.ideas')}</span>
          {IDEAS.map((k) => (
            <Button key={k} size="sm" variant="ghost" onClick={() => setText((v) => `${v.trimEnd()}${v.trim() ? '\n' : ''}${t(`bo.moderation.ai.instructions.idea.${k}`)} `)} data-testid={`bo-moderation-ai-instructions-idea-${k}`}>
              {t(`bo.moderation.ai.instructions.ideaLabel.${k}`)}
            </Button>
          ))}
        </div>
      ) : null}
      {write ? <ReasonField value={reason} onChange={setReason} /> : null}
    </AdminDialog>
  );
}
