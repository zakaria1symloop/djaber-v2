'use client';
// /settings/options — « Options de la boutique » (03 §20 SET, owner decision 21/12/2026): on the points where shops may
// want a different behaviour, each shop chooses. No Figma frame: built from the settings shell, like its neighbours
// (/settings/workspace for the form, save button, conflict and leave guard). The options, their choices and defaults are
// the shared list (`SHOP_OPTION_SECTIONS`, `SHOP_OPTION_CHOICES`); saved with `PATCH /workspace { options, version }`.
import { completeShopOptions, SHOP_OPTION_SECTIONS, type ShopOptions } from '@djaber/shared';
import { Button, FormAlert, Skeleton, toast } from '@djaber/ui';
import { useMemo, useState } from 'react';
import { ConflictDialog } from '@/components/global-states';
import { Section, SettingsPage } from '@/features/settings/common';
import { ShopOptionField } from '@/features/settings/shop-option-field';
import { CartReminderTextCard } from '@/features/settings/cart-reminder-text';
import { cartRemindersNote, hasUnsavedOptions, optionKeys, optionsPatchBody, shownOptions, type ShopOptionsDraft } from '@/features/settings/shop-options';
import { conflictOf, usePatchWorkspace, useWorkspaceCache } from '@/features/workspace/api';
import type { WorkspaceDto } from '@/lib/contracts';
import { errorMessage, useLeaveGuard } from '@/lib/forms';
import { useLocaleCode, useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { relativeTime } from '@/lib/time';

export default function ShopOptionsPage() {
  const t = useT();
  const { workspaceId } = useSession();
  return (
    <SettingsPage title={t('settings.options.title')} description={t('settings.options.description')} permission="workspace.settings">
      {/* keyed by the shop: unsaved choices made for one shop are never carried to another one (workspace switcher) */}
      <ShopOptionsForm key={workspaceId ?? 'none'} />
    </SettingsPage>
  );
}

function ShopOptionsForm() {
  const t = useT();
  const locale = useLocaleCode();
  const { workspace, can, refetchWorkspace } = useSession();
  const editable = can('workspace.settings');
  const readOnlyReason = editable ? undefined : t('error.READ_ONLY_MEMBER');
  const patch = usePatchWorkspace();
  const write = useWorkspaceCache();
  // the choices made here and not saved yet, kept on top of the saved options: a fresh server version (someone else
  // saved, a reload) shows through for the options the merchant did not touch, and the draft survives a conflict
  const [draft, setDraft] = useState<ShopOptionsDraft>({});
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ current: WorkspaceDto | null; changedBy: string; changedAt: string | null } | null>(null);
  const stored = workspace?.options;
  // an answer without the field (an API not updated yet) reads as the defaults, like a shop that never saved an option
  const saved = useMemo(() => completeShopOptions(stored), [stored]);
  const shown = shownOptions(saved, draft);
  const dirty = hasUnsavedOptions(saved, draft);
  const { guard } = useLeaveGuard(dirty, t('settings.options.title'));

  const send = async (base: ShopOptions, version: number | undefined) => {
    const body = optionsPatchBody(base, draft, version);
    // nothing left to save (the other member saved the same choices)
    if (!body) return setDraft({});
    setError(null);
    try {
      // the answer is written to the workspace cache by the mutation: the saved options become the draft's
      await patch.mutateAsync(body);
      setDraft({});
      toast(t('settings.options.saved'));
    } catch (e) {
      const c = conflictOf<WorkspaceDto>(e);
      if (c) return setConflict(c);
      // shown above the button, the choices kept
      setError(errorMessage(e, t));
    }
  };

  if (!workspace) {
    return (
      <>
        {SHOP_OPTION_SECTIONS.map((s) => (
          <Skeleton key={s.section} className="h-56" />
        ))}
      </>
    );
  }
  const busy = patch.isPending;
  const locked = busy || !editable;
  // PV-DJABER-04 point 7: the platform rule of the reminders (off, the shops' texts, the AI) and the shop's own text
  const reminders = cartRemindersNote(workspace.cartReminders);
  return (
    <>
      <form
        id="shop-options-form"
        noValidate
        aria-busy={busy}
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (dirty && !locked) void send(saved, workspace.version);
        }}
      >
        {SHOP_OPTION_SECTIONS.map(({ section, keys }) => (
          <Section key={section} title={t(optionKeys.section(section))}>
            <div className="flex flex-col divide-y divide-line-hairline" data-section={section}>
              {keys.map((key) => (
                <div key={key} className="py-5 first:pt-0 last:pb-0">
                  <ShopOptionField
                    name={key}
                    value={shown[key]}
                    disabled={locked}
                    onChange={(choice) => setDraft((d) => ({ ...d, [key]: choice }))}
                    note={key === 'cartReminders' && reminders ? { text: t(reminders.key), tone: reminders.tone } : undefined}
                  />
                  {key === 'cartReminders' && (reminders?.text ?? true) && shown.cartReminders !== 'off' ? <CartReminderTextCard saved={workspace.cartReminderText} shopName={workspace.name} editable={editable} /> : null}
                </div>
              ))}
            </div>
          </Section>
        ))}
      </form>

      {error ? <FormAlert>{error}</FormAlert> : null}
      {!editable ? <p className="ts-label-meta text-text-muted">{t('error.READ_ONLY_MEMBER')}</p> : null}
      <div className="flex justify-end">
        <Button type="submit" form="shop-options-form" variant="primary" loading={busy} disabled={!dirty} disabledReason={readOnlyReason} data-testid="shop-options-save">
          {busy ? t('common.saving') : t('action.save')}
        </Button>
      </div>

      <ConflictDialog
        open={!!conflict}
        name={conflict?.changedBy || t('settings.workspace.conflictSomeone')}
        ago={relativeTime(conflict?.changedAt, locale)}
        onClose={() => setConflict(null)}
        onReload={() => {
          // « Recharger »: take the server version, drop the unsaved choices
          if (conflict?.current) write(conflict.current);
          else void refetchWorkspace();
          setDraft({});
          setConflict(null);
        }}
        onOverwrite={() => {
          // « Écraser »: the unsaved choices again, on top of the current version — only the options changed here are
          // sent, so what the other member changed elsewhere in the workspace stays
          const current = conflict?.current;
          setConflict(null);
          if (current) write(current);
          void send(current ? completeShopOptions(current.options) : saved, current?.version);
        }}
      />
      {guard}
    </>
  );
}
