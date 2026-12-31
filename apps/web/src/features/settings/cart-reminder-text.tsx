'use client';
// Settings › « Options de la boutique » › « Relances d'un client silencieux » › « Texte des relances » (PV-DJABER-04 point 7):
// the shop writes the text of its reminders — one text for the first, the middle and the last one — in each language. A
// language left empty sends the platform text of each reminder in that language (shown as the placeholder). `{shop}` is the
// only variable. Saved apart from the choices of the page (`PUT /workspace/cart-reminder-text`), with its own button; shown
// while the platform writes the reminders with the shops' texts (`cartRemindersNote(...).text`).
import { CART_REMINDER_TEXT_MAX, unknownVariables, variablesLabel, type AppLocale, type CartReminderText } from '@djaber/shared';
// the platform texts of the three languages (whole catalogue, only on the settings routes that show them — PUBLIC-04)
import { getMessages } from '@djaber/shared/messages';
import { Button, FormAlert, SegmentedControl, Textarea, toast } from '@djaber/ui';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { LOCALE_NAMES } from '@/components/shell/merchant-shell';
import { reminderTextDirty } from '@/features/settings/shop-options';
import { useWorkspaceCache, workspaceApi } from '@/features/workspace/api';
import { routing } from '@/i18n/routing';
import { errorMessage, useLeaveGuard } from '@/lib/forms';
import { useLocaleCode, useT } from '@/lib/i18n';

const EMPTY: CartReminderText = { fr: '', ar: '', en: '' };
const VARIABLES = ['shop'] as const;

export function CartReminderTextCard({ saved, shopName, editable }: { saved: CartReminderText | undefined; shopName: string; editable: boolean }) {
  const t = useT();
  const uiLocale = useLocaleCode() as AppLocale;
  const write = useWorkspaceCache();
  const base = saved ?? EMPTY;
  const [draft, setDraft] = useState<CartReminderText>(base);
  const [locale, setLocale] = useState<AppLocale>(uiLocale);
  const [error, setError] = useState<string | null>(null);
  const dirty = reminderTextDirty(base, draft);
  // a fresh server value (someone else saved, a reload) is taken while nothing is typed here
  useEffect(() => {
    if (!dirty) setDraft(saved ?? EMPTY);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the server value
  }, [saved]);
  const { guard } = useLeaveGuard(dirty, t('settings.options.cartReminders.text.title'));
  const save = useMutation({ mutationFn: workspaceApi.saveCartReminderText });
  const unknownOf = (l: AppLocale) => unknownVariables(draft[l], VARIABLES);
  const badTabs = routing.locales.filter((l) => l !== locale && unknownOf(l).length);
  const blocked = routing.locales.some((l) => unknownOf(l).length || draft[l].length > CART_REMINDER_TEXT_MAX);
  const value = draft[locale];
  const unknown = unknownOf(locale);
  const platformText = getMessages(locale)['customer.cartReminder'] ?? '';
  const preview = (text: string) => text.replace(/\{\s*shop\s*\}/gi, shopName);
  const dir = locale === 'ar' ? 'rtl' : 'ltr';

  const onSave = async () => {
    setError(null);
    try {
      const ws = await save.mutateAsync({ fr: draft.fr.trim(), ar: draft.ar.trim(), en: draft.en.trim() });
      write(ws);
      setDraft(ws.cartReminderText ?? EMPTY);
      toast(t('settings.options.cartReminders.text.saved'));
    } catch (e) {
      setError(errorMessage(e, t));
    }
  };

  return (
    <div className="mt-4 rounded-card border border-line-hairline bg-ink-raised p-3.5" data-testid="cart-reminder-text">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="ts-label-meta me-auto uppercase text-text-primary">{t('settings.options.cartReminders.text.title')}</h3>
        <SegmentedControl
          label={t('settings.systemMessages.locale')}
          value={locale}
          onChange={setLocale}
          options={routing.locales.map((l) => ({ value: l, label: LOCALE_NAMES[l], dir: l === 'ar' ? ('rtl' as const) : ('ltr' as const) }))}
        />
      </div>
      <p className="ts-body mt-2 text-text-secondary">
        {t('settings.options.cartReminders.text.help')}{' '}
        <span className="text-text-muted">
          {t('settings.systemMessages.variables')}{' '}
          <code className="font-mono normal-case" dir="ltr">
            {variablesLabel(VARIABLES)}
          </code>
        </span>
      </p>
      <Textarea
        id="cart-reminder-text-input"
        aria-label={`${t('settings.options.cartReminders.text.title')} — ${LOCALE_NAMES[locale]}`}
        className="mt-3 !min-h-20"
        dir={dir}
        lang={locale}
        value={value}
        maxLength={CART_REMINDER_TEXT_MAX}
        disabled={!editable || save.isPending}
        placeholder={platformText}
        aria-invalid={unknown.length > 0}
        aria-describedby={unknown.length ? 'cart-reminder-text-unknown' : undefined}
        onChange={(e) => setDraft((d) => ({ ...d, [locale]: e.target.value }))}
      />
      <div className="mt-1 flex justify-end">
        <span className="ts-label-micro tabular-nums text-text-muted" dir="ltr">
          {value.length} / {CART_REMINDER_TEXT_MAX}
        </span>
      </div>
      {unknown.length ? (
        <p id="cart-reminder-text-unknown" role="alert" className="ts-label-meta mt-1 text-accent-alert">
          {t('validation.unknownVariable', { names: unknown.join(', '), allowed: variablesLabel(VARIABLES) })}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-start gap-2">
        <span className="ts-label-micro mt-1 text-text-muted">{t('settings.systemMessages.preview')}</span>
        {value.trim() ? (
          <span dir={dir} lang={locale} className="max-w-full rounded-card border border-line-edge bg-ink-surface px-2.5 py-1.5 text-[13px]" data-testid="cart-reminder-text-preview">
            {preview(value)}
          </span>
        ) : (
          <span className="ts-label-meta mt-0.5 text-text-muted" data-testid="cart-reminder-text-fallback">
            {t('settings.options.cartReminders.text.empty')}
          </span>
        )}
      </div>
      {badTabs.length ? <FormAlert className="mt-3">{t('settings.systemMessages.unknownInTabs', { tabs: badTabs.map((l) => LOCALE_NAMES[l]).join(', ') })}</FormAlert> : null}
      {error ? <FormAlert className="mt-3">{error}</FormAlert> : null}
      {editable ? (
        <div className="mt-3 flex justify-end">
          <Button size="sm" variant="secondary" onClick={() => void onSave()} loading={save.isPending} disabled={!dirty || blocked} data-testid="cart-reminder-text-save">
            {save.isPending ? t('common.saving') : t('settings.options.cartReminders.text.save')}
          </Button>
        </div>
      ) : null}
      {guard}
    </div>
  );
}
