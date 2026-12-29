'use client';
// « Règles & limites » of Configuration (docs/specs/15-back-office-v3.md §5.10 and §4; Figma BO-08f `1165:47640`): the
// rules common to every shop, each one a platform setting with its versions — product validation (`moderation_policy`),
// the links once sent after a 4 or 5-star rating (`review_links`, hidden since 29/12: REVIEW_LINKS_SHOWN), what an administrator may do inside a shop
// (`impersonation`), the limits (`limits`) and the legal contacts (`legal_contacts`). No table here: panels.
// « Enregistrer » asks ONE reason and saves each changed setting with the version this tab read: when another member
// saved meanwhile (409) the panel says who and when, the draft is kept and the untouched fields show the other version
// — the handling of the old « Paramètres plateforme » screen, kept as it was.
import {
  ADMIN_TEXT_MAX,
  formatDate,
  IMPERSONATION_SWITCHES,
  impersonationPolicyOf,
  PLATFORM_LIMITS_DEFAULTS,
  REVIEW_LINK_KEYS,
  REVIEW_LINK_MAX,
  type AdminSettingsDto,
  type ImpersonationSwitch,
  type ModerationPolicy,
  type PlatformLimits,
  type ReviewLinks,
} from '@djaber/shared';
import { Button, buttonClass, Dialog, EmailInput, Field, Input, MonoChip, OpsPanel, Skeleton, Switch, toast, UrlInput } from '@djaber/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { OfflineBanner } from '@/components/global-states';
import { AdminQueryError } from '@/features/admin/admin-page';
import { AdminDialog, NO_ERRORS, ReasonField, reasonOk, toServerErrors, useOnOpen, type ServerErrors } from '@/features/admin/dialog-kit';
import { usePlatform } from '@/features/admin/platform';
import { opsApi, opsKeys, useAdminSettings } from '@/features/admin-ops/api';
import { useWrite } from '@/features/admin-ops/common';
import { aiPolicyOf, rebaseDraft, sameValues, settingRefusal, staleSaveParams, type AiPolicy } from '@/features/admin-ops/logic';
import { SettingsHistoryDialog } from '@/features/admin-ops/settings-dialogs';
import { inRange, LIMIT_FIELDS, LimitsPanel, ModerationPolicyPanel, rangeText, REVIEW_LINKS_SHOWN, ReviewLinksPanel, settingValue, settingVersion, type ContactsForm, type LimitsForm } from '@/features/admin-ops/settings-page';
import { BoPage } from '@/features/backoffice/kit';
import { Link } from '@/i18n/navigation';
import { ApiError } from '@/lib/api';
import { conflictOf } from '@/lib/conflict';
import { errorMessage, fieldError, useLeaveGuard } from '@/lib/forms';
import { useLocaleCode, useT } from '@/lib/i18n';
import { relativeTime } from '@/lib/time';
import { withImpersonationSwitch } from './logic';
import { CartRemindersPanel } from './reminders-panel';
import { useSectionEyebrow } from './parts';

export function RulesSection() {
  const t = useT();
  const locale = useLocaleCode() as 'fr' | 'ar' | 'en';
  const qc = useQueryClient();
  const { can } = usePlatform();
  const eyebrow = useSectionEyebrow('rules');
  const settings = useAdminSettings();
  const write = useWrite('admin.settings.write');
  const [history, setHistory] = useState(false);
  const [limits, setLimits] = useState<LimitsForm | null>(null);
  const [contacts, setContacts] = useState<ContactsForm | null>(null);
  // the values each draft started from — when the server values move under it, the fields the admin did not touch follow
  // them and the touched ones stay
  const [limitsRead, setLimitsRead] = useState<LimitsForm | null>(null);
  const [contactsRead, setContactsRead] = useState<ContactsForm | null>(null);
  const [manualReview, setManualReview] = useState<boolean | null>(null);
  const [aiPolicy, setAiPolicy] = useState<AiPolicy | null>(null);
  const [reviewLinks, setReviewLinks] = useState<ReviewLinks | null>(null);
  const [reviewLinksRead, setReviewLinksRead] = useState<ReviewLinks | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reason, setReason] = useState('');

  // the form starts from the server values (and follows them until the admin types)
  const base = useMemo(() => {
    if (!settings.data) return null;
    const l = { ...PLATFORM_LIMITS_DEFAULTS, ...(settingValue<Partial<PlatformLimits>>(settings.data, 'limits') ?? {}) };
    const c = settingValue<Partial<ContactsForm>>(settings.data, 'legal_contacts') ?? {};
    const r = settingValue<Partial<ReviewLinks>>(settings.data, 'review_links') ?? {};
    return {
      limitsValue: l,
      limits: Object.fromEntries(LIMIT_FIELDS.map((f) => [f, String(l[f])])) as LimitsForm,
      contacts: { accountDeletionUrl: c.accountDeletionUrl ?? '', dpoEmail: c.dpoEmail ?? '' },
      reviewLinks: Object.fromEntries(REVIEW_LINK_KEYS.map((k) => [k, typeof r[k] === 'string' ? r[k] : ''])) as ReviewLinks,
      // no setting ⇒ manual review (as the API)
      manualReview: settingValue<Partial<ModerationPolicy>>(settings.data, 'moderation_policy')?.manualReviewAll !== false,
      aiPolicy: aiPolicyOf(settingValue<Partial<ModerationPolicy>>(settings.data, 'moderation_policy')),
    };
  }, [settings.data]);
  useEffect(() => {
    if (!base) return;
    if (limits && limitsRead && !sameValues(limitsRead, base.limits)) {
      setLimits(rebaseDraft(limits, limitsRead, base.limits));
      setLimitsRead(base.limits);
    }
    if (contacts && contactsRead && !sameValues(contactsRead, base.contacts)) {
      setContacts(rebaseDraft(contacts, contactsRead, base.contacts));
      setContactsRead(base.contacts);
    }
    if (reviewLinks && reviewLinksRead && !sameValues(reviewLinksRead, base.reviewLinks)) {
      setReviewLinks(rebaseDraft(reviewLinks, reviewLinksRead, base.reviewLinks));
      setReviewLinksRead(base.reviewLinks);
    }
  }, [base, limits, limitsRead, contacts, contactsRead, reviewLinks, reviewLinksRead]);
  const editLimits = (l: LimitsForm) => {
    if (!limits && base) setLimitsRead(base.limits);
    setLimits(l);
  };
  const editContacts = (c: ContactsForm) => {
    if (!contacts && base) setContactsRead(base.contacts);
    setContacts(c);
  };
  const editReviewLinks = (r: ReviewLinks) => {
    if (!reviewLinks && base) setReviewLinksRead(base.reviewLinks);
    setReviewLinks(r);
  };
  const formLimits = limits ?? base?.limits ?? null;
  const formContacts = contacts ?? base?.contacts ?? null;
  const limitsDirty = !!limits && !!base && LIMIT_FIELDS.some((f) => limits[f] !== base.limits[f]);
  const contactsDirty = !!contacts && !!base && (contacts.accountDeletionUrl !== base.contacts.accountDeletionUrl || contacts.dpoEmail !== base.contacts.dpoEmail);
  const formManualReview = manualReview ?? base?.manualReview ?? false;
  const formAiPolicy = aiPolicy ?? base?.aiPolicy ?? { aiReview: true, aiAutoDecide: false };
  const policyDirty = !!base && ((manualReview !== null && manualReview !== base.manualReview) || (aiPolicy !== null && (aiPolicy.aiReview !== base.aiPolicy.aiReview || aiPolicy.aiAutoDecide !== base.aiPolicy.aiAutoDecide)));
  const formReviewLinks = reviewLinks ?? base?.reviewLinks ?? null;
  const reviewLinksDirty = !!reviewLinks && !!base && REVIEW_LINK_KEYS.some((k) => reviewLinks[k].trim() !== base.reviewLinks[k]);
  const dirty = limitsDirty || contactsDirty || policyDirty || reviewLinksDirty;
  const { guard } = useLeaveGuard(dirty, t('bo.settings.rules.title'));

  const save = async (why: string) => {
    if (!base || !formLimits || !formContacts || !formReviewLinks || !settings.data) return;
    const read = settings.data;
    setSaving(true);
    setErrors({});
    const next: Record<string, string> = {};
    // another member saved this setting since the tab read it (`409 CONFLICT`): said under its panel with the name and the
    // age; the draft stays, the page reads the values again (see the effect above)
    let stale = false;
    const staleRefused = (e: unknown, panel: string): boolean => {
      const c = conflictOf(e);
      if (!c) return false;
      stale = true;
      next[panel] = t('adminSettings.conflict.form', staleSaveParams(c, t('adminSettings.conflict.someone'), (iso) => relativeTime(iso, locale)));
      return true;
    };
    // each panel is its own setting: a saved one leaves the dirty state even when another one is refused
    const ok = { limits: false, contacts: false, policy: false, reviewLinks: false };
    // a refusal of the reason is written under the « Raison » field (the dialog stays open); `true` when it was one
    const reasonRefused = (e: unknown): boolean => {
      const r = e instanceof ApiError ? settingRefusal(e.code, e.body.fields).reason : undefined;
      if (r) next.reason = r === 'short' ? t('error.ADMIN_REASON_REQUIRED') : (fieldError(t, 'validation.length', { max: ADMIN_TEXT_MAX.reason }) ?? '');
      return !!r;
    };
    try {
      if (limitsDirty) {
        const value = { ...base.limitsValue, ...Object.fromEntries(LIMIT_FIELDS.map((f) => [f, Number(formLimits[f] || 0)])) };
        // a value out of its range is named under its own field
        const outside = LIMIT_FIELDS.filter((f) => !inRange(f, value[f]));
        if (outside.length) for (const f of outside) next[`limit.${f}`] = rangeText(t, f, 'adminSettings.limits.outOfRange');
        else
          try {
            await opsApi.putSetting('limits', value, why, settingVersion(read, 'limits'));
            ok.limits = true;
          } catch (e) {
            const fields = e instanceof ApiError ? (e.body.fields ?? {}) : {};
            const named = LIMIT_FIELDS.filter((f) => fields[`value.${f}`]);
            for (const f of named) next[`limit.${f}`] = rangeText(t, f, 'adminSettings.limits.outOfRange');
            if (!named.length && !staleRefused(e, 'limits') && !reasonRefused(e)) next.limits = errorMessage(e, t);
          }
      }
      if (contactsDirty) {
        try {
          await opsApi.putSetting('legal_contacts', { accountDeletionUrl: formContacts.accountDeletionUrl.trim(), dpoEmail: formContacts.dpoEmail.trim().toLowerCase() }, why, settingVersion(read, 'legal_contacts'));
          ok.contacts = true;
        } catch (e) {
          // the refused contact is named under its own field (URL / e-mail), not only under the panel
          const refused = e instanceof ApiError ? settingRefusal(e.code, e.body.fields).fields : {};
          const url = fieldError(t, refused.accountDeletionUrl, { max: ADMIN_TEXT_MAX.legalUrl });
          const mail = fieldError(t, refused.dpoEmail, { max: ADMIN_TEXT_MAX.email });
          if (url) next['contact.accountDeletionUrl'] = url;
          if (mail) next['contact.dpoEmail'] = mail;
          if (!url && !mail && !staleRefused(e, 'contacts') && !reasonRefused(e)) next.contacts = errorMessage(e, t);
        }
      }
      if (policyDirty) {
        try {
          await opsApi.putSetting('moderation_policy', { manualReviewAll: formManualReview, ...formAiPolicy }, why, settingVersion(read, 'moderation_policy'));
          ok.policy = true;
        } catch (e) {
          if (!staleRefused(e, 'policy') && !reasonRefused(e)) next.policy = errorMessage(e, t);
        }
      }
      if (reviewLinksDirty) {
        try {
          await opsApi.putSetting('review_links', Object.fromEntries(REVIEW_LINK_KEYS.map((k) => [k, formReviewLinks[k].trim()])), why, settingVersion(read, 'review_links'));
          ok.reviewLinks = true;
        } catch (e) {
          // each refused link is named under its own field
          const refused = e instanceof ApiError ? settingRefusal(e.code, e.body.fields).fields : {};
          const named = REVIEW_LINK_KEYS.filter((k) => refused[k]);
          for (const k of named) next[`reviewLink.${k}`] = fieldError(t, refused[k], { max: REVIEW_LINK_MAX }) ?? '';
          if (!named.length && !staleRefused(e, 'reviewLinks') && !reasonRefused(e)) next.reviewLinks = errorMessage(e, t);
        }
      }
      setErrors(next);
      if (ok.limits || ok.contacts || ok.policy || ok.reviewLinks || stale) await qc.invalidateQueries({ queryKey: opsKeys.settings });
      if (ok.limits) {
        setLimits(null);
        setLimitsRead(null);
      }
      if (ok.contacts) {
        setContacts(null);
        setContactsRead(null);
      }
      if (ok.policy) {
        setManualReview(null);
        setAiPolicy(null);
      }
      if (ok.reviewLinks) {
        setReviewLinks(null);
        setReviewLinksRead(null);
      }
      if (!Object.keys(next).length) toast({ tone: 'success', message: t('adminSettings.saved') });
    } finally {
      setSaving(false);
    }
    // the reason dialog closes unless the reason itself was refused
    return !next.reason;
  };

  return (
    <BoPage
      permission="admin.settings.read"
      eyebrow={eyebrow}
      title={t('bo.settings.rules.title')}
      description={t('bo.settings.rules.description')}
      testId="bo-settings-rules"
      actions={
        <>
          <Button variant="ghost" onClick={() => setHistory(true)} data-testid="bo-settings-rules-history">
            {t('adminSettings.history')}
          </Button>
          {write.allowed ? (
            <Button
              variant="primary"
              onClick={() => (setReason(''), setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'reason'))), setReasonOpen(true))}
              loading={saving}
              disabledReason={write.disabledReason ?? (dirty ? undefined : t('adminSettings.noChanges'))}
              data-testid="bo-settings-rules-save"
            >
              {t('action.save')}
            </Button>
          ) : null}
        </>
      }
    >
      {write.offline && settings.data ? <OfflineBanner since={formatDate(new Date(settings.dataUpdatedAt), locale)} onRetry={() => void settings.refetch()} /> : null}
      {settings.isPending ? (
        <div aria-busy="true" aria-label={t('common.loading')} className="grid grid-cols-1 gap-5 2xl:grid-cols-2">
          <Skeleton className="h-72" />
          <Skeleton className="h-72" />
          <Skeleton className="h-56" />
          <Skeleton className="h-56" />
        </div>
      ) : settings.isError && !settings.data ? (
        <AdminQueryError error={settings.error} onRetry={() => void settings.refetch()} />
      ) : settings.data && formLimits && formContacts && formReviewLinks ? (
        <div className="grid grid-cols-1 items-start gap-5 2xl:grid-cols-2" data-testid="bo-settings-tab-rules">
          <div className="flex min-w-0 flex-col gap-5">
            <ModerationPolicyPanel value={formManualReview} onChange={setManualReview} ai={formAiPolicy} onAi={setAiPolicy} error={errors.policy} />
            {can('admin.moderation.read') ? (
              <OpsPanel
                title={t('bo.settings.rules.words.title')}
                sub={t('bo.settings.rules.words.sub')}
                data-testid="bo-settings-rules-words"
                end={
                  <Link href="/backoffice/moderation?tab=rules" className={buttonClass({ size: 'sm' })} data-testid="bo-settings-rules-words-manage">
                    {t('bo.settings.rules.words.manage')}
                  </Link>
                }
              />
            ) : null}
            {REVIEW_LINKS_SHOWN ? <ReviewLinksPanel value={formReviewLinks} onChange={editReviewLinks} error={errors.reviewLinks} fieldErrors={errors} /> : null}
            <CartRemindersPanel settings={settings.data} write={write.allowed} />
          </div>
          <div className="flex min-w-0 flex-col gap-5">
            <EnterShopPanel data={settings.data} />
            <LimitsPanel value={formLimits} onChange={editLimits} error={errors.limits} fieldErrors={errors} />
            <ContactsPanel contacts={formContacts} onContacts={editContacts} error={errors.contacts} fieldErrors={errors} />
          </div>
        </div>
      ) : null}
      <SettingsHistoryDialog open={history} onClose={() => setHistory(false)} extra={[{ key: 'impersonation', label: t('bo.settings.rules.enter.title') }]} />
      <Dialog
        open={reasonOpen}
        onOpenChange={(o) => !o && !saving && setReasonOpen(false)}
        title={t('bo.settings.rules.save.title')}
        description={t('adminSettings.save.sub')}
        closeLabel={t('action.close')}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setReasonOpen(false)} disabled={saving}>
              {t('action.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={saving}
              disabledReason={reason.trim().length < 10 ? t('error.ADMIN_REASON_REQUIRED') : undefined}
              onClick={() => void save(reason.trim()).then((close) => close !== false && setReasonOpen(false))}
              data-testid="bo-settings-rules-save-submit"
            >
              {t('action.save')}
            </Button>
          </>
        }
      >
        <Field label={t('adminOps.reason')} htmlFor="bo-settings-reason" required hint={t('adminOps.reason.min')} error={errors.reason}>
          <Input id="bo-settings-reason" maxLength={ADMIN_TEXT_MAX.reason} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={!!errors.reason || undefined} autoFocus />
        </Field>
      </Dialog>
      {guard}
    </BoPage>
  );
}

/* ---------- Contacts légaux (setting `legal_contacts`) ---------- */
function ContactsPanel({ contacts, onContacts, error, fieldErrors }: { contacts: ContactsForm; onContacts: (c: ContactsForm) => void; error?: string; fieldErrors: Record<string, string> }) {
  const t = useT();
  const write = useWrite('admin.settings.write');
  return (
    <OpsPanel title={t('bo.settings.rules.contacts.title')} sub={t('bo.settings.rules.contacts.sub')} data-testid="bo-settings-rules-contacts">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('adminSettings.legal.deletionUrl')} htmlFor="bo-legal-url" error={fieldErrors['contact.accountDeletionUrl']}>
          <UrlInput id="bo-legal-url" autoComplete="off" maxLength={ADMIN_TEXT_MAX.legalUrl} value={contacts.accountDeletionUrl} readOnly={!write.allowed} onChange={(e) => onContacts({ ...contacts, accountDeletionUrl: e.target.value })} aria-invalid={!!fieldErrors['contact.accountDeletionUrl'] || undefined} />
        </Field>
        <Field label={t('adminSettings.legal.dpo')} htmlFor="bo-legal-dpo" error={fieldErrors['contact.dpoEmail']}>
          <EmailInput id="bo-legal-dpo" autoComplete="off" maxLength={ADMIN_TEXT_MAX.email} value={contacts.dpoEmail} readOnly={!write.allowed} onChange={(e) => onContacts({ ...contacts, dpoEmail: e.target.value })} aria-invalid={!!fieldErrors['contact.dpoEmail'] || undefined} />
        </Field>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-[12px] text-accent-alert">
          {error}
        </p>
      ) : null}
    </OpsPanel>
  );
}

/* ---------- « Interdit à l'administrateur dans une boutique » (setting `impersonation`, spec 15 §4) ---------- */
/**
 * The four switches of what an administrator who entered a shop may do. OFF = forbidden (the default); turning one ON
 * — or OFF again — is its own save: a dialog says what it opens and asks the reason, the whole policy is saved as one
 * version with the version this tab read (409 ⇒ who saved meanwhile, the choice is kept).
 */
function EnterShopPanel({ data }: { data: AdminSettingsDto }) {
  const t = useT();
  const write = useWrite('admin.settings.write');
  const policy = impersonationPolicyOf(settingValue<unknown>(data, 'impersonation'));
  const version = settingVersion(data, 'impersonation');
  const [pending, setPending] = useState<{ key: ImpersonationSwitch; on: boolean } | null>(null);
  return (
    <OpsPanel title={t('bo.settings.rules.security.title')} sub={t('bo.settings.rules.enter.sub')} data-testid="bo-settings-rules-enter">
      <div className="mb-2 ts-label-micro uppercase text-text-muted">{t('bo.settings.rules.enter.title')}</div>
      <ul className="flex flex-col divide-y divide-line-hairline rounded-card border border-line-edge">
        {IMPERSONATION_SWITCHES.map((k) => (
          <li key={k} className="flex items-center justify-between gap-4 px-3 py-2.5" data-switch={k} data-open={policy[k]}>
            <span className="flex min-w-0 flex-col gap-1">
              <span className="text-[14px]">{t(`bo.enter.switch.${k}`)}</span>
              <span className="self-start">
                <MonoChip tone={policy[k] ? 'warning' : 'neutral'}>{t(policy[k] ? 'bo.settings.rules.enter.open' : 'bo.settings.rules.enter.forbidden')}</MonoChip>
              </span>
            </span>
            <Switch checked={policy[k]} onCheckedChange={(on) => setPending({ key: k, on })} disabled={!write.allowed || write.offline} label={t(`bo.enter.switch.${k}`)} />
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[12px] text-text-muted">{t('bo.settings.rules.enter.always')}</p>
      <EnterSwitchDialog pending={pending} data={data} version={version} onClose={() => setPending(null)} />
    </OpsPanel>
  );
}

function EnterSwitchDialog({ pending, data, version, onClose }: { pending: { key: ImpersonationSwitch; on: boolean } | null; data: AdminSettingsDto; version: number; onClose: () => void }) {
  const t = useT();
  const locale = useLocaleCode() as 'fr' | 'ar' | 'en';
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<ServerErrors>(NO_ERRORS);
  const [busy, setBusy] = useState(false);
  useOnOpen(!!pending, () => {
    setReason('');
    setErrors(NO_ERRORS);
  });
  if (!pending) return null;
  const label = t(`bo.enter.switch.${pending.key}`);
  const submit = async () => {
    setErrors(NO_ERRORS);
    setBusy(true);
    try {
      // the other three switches are saved as the server holds them now (read again after a 409), this one as chosen
      await opsApi.putSetting('impersonation', withImpersonationSwitch(impersonationPolicyOf(settingValue<unknown>(data, 'impersonation')), pending.key, pending.on), reason.trim(), version);
      await qc.invalidateQueries({ queryKey: opsKeys.settings });
      toast({ tone: 'success', message: t('adminSettings.saved') });
      onClose();
    } catch (e) {
      const c = conflictOf(e);
      if (c) {
        // someone else saved the policy meanwhile: said here with the name and the age; the choice and the reason stay,
        // the fresh version is read so that saving again replaces it knowingly
        setErrors({ form: t('adminSettings.conflict.dialog', staleSaveParams(c, t('adminSettings.conflict.someone'), (iso) => relativeTime(iso, locale))), fields: {} });
        void qc.invalidateQueries({ queryKey: opsKeys.settings });
      } else setErrors(toServerErrors(e, t, ['reason'], { ADMIN_REASON_REQUIRED: 'reason' }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AdminDialog
      open
      onClose={onClose}
      testId="bo-settings-dlg-enter-switch"
      size="sm"
      title={t(pending.on ? 'bo.settings.rules.enter.dialog.open' : 'bo.settings.rules.enter.dialog.close')}
      context={label}
      note={t(pending.on ? `bo.settings.rules.enter.opens.${pending.key}` : 'bo.settings.rules.enter.closes')}
      destructive={pending.on}
      submitLabel={t(pending.on ? 'bo.settings.rules.enter.dialog.openSubmit' : 'bo.settings.rules.enter.dialog.closeSubmit')}
      disabled={!reasonOk(reason)}
      pending={busy}
      error={errors.form}
      onSubmit={() => void submit()}
    >
      <ReasonField value={reason} onChange={setReason} error={errors.fields.reason} />
    </AdminDialog>
  );
}
