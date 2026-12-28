'use client';
// Create / edit a shop connection (docs/specs/16-store-connectors.md §9) and the connection key shown once. The rules are
// the server's schemas; errors stay in the dialog, what was typed is kept.
import { zodResolver } from '@hookform/resolvers/zod';
import { CreateStoreConnectionSchema, defaultStoreOptions, isPluginStore, UpdateStoreConnectionSchema, type OdooLogin, type StoreConnectionDto, type StoreOptions } from '@djaber/shared';
import { Button, buttonClass, Checkbox, Dialog, Field, FormAlert, Input, PasswordInput, RadioCards, SecretOnce, SegmentedControl, Switch, toast, UrlInput } from '@djaber/ui';
import { Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Controller, useForm, type Resolver } from 'react-hook-form';
import { applyServerErrors, fieldError, useLeaveGuard } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { integrationsApi } from './api';

const P = 'settings.integrations.stores';
type Kind = StoreConnectionDto['kind'];
const KINDS: Kind[] = ['woocommerce', 'prestashop', 'odoo', 'sage'];
type FormValues = { kind: Kind; name: string; odoo: OdooLogin; options: StoreOptions; changeOdoo: boolean };
const NO_LOGIN: OdooLogin = { url: '', database: '', login: '', apiKey: '' };
const SWITCHES = ['productsIn', 'productsOut', 'stock', 'ordersIn', 'ordersOut'] as const;

export function StoreDialog({ target, onClose, onSaved }: { target: StoreConnectionDto | 'new' | null; onClose: () => void; onSaved: (c: StoreConnectionDto, connectionKey: string | null) => void }) {
  const t = useT();
  const initial = target && target !== 'new' ? target : null;
  const open = target !== null;
  const start = (): FormValues =>
    initial
      ? { kind: initial.kind, name: initial.name, odoo: { url: initial.url ?? '', database: initial.odoo?.database ?? '', login: initial.odoo?.login ?? '', apiKey: '' }, options: { ...initial.options }, changeOdoo: false }
      : { kind: 'woocommerce', name: '', odoo: { ...NO_LOGIN }, options: defaultStoreOptions('woocommerce'), changeOdoo: true };
  // what the server receives: the Odoo access only when it is asked, the kind only on creation
  const payload = (v: FormValues) => ({ ...(initial ? {} : { kind: v.kind }), name: v.name, options: v.options, ...(v.kind === 'odoo' && v.changeOdoo ? { odoo: v.odoo } : {}) });
  const resolver: Resolver<FormValues> = async (v, ctx, o) => {
    const r = await (zodResolver(initial ? UpdateStoreConnectionSchema : CreateStoreConnectionSchema) as unknown as Resolver<FormValues>)(payload(v) as FormValues, ctx, o);
    return Object.keys(r.errors).length ? r : { values: v, errors: {} };
  };
  const form = useForm<FormValues>({ resolver, defaultValues: start() });
  const [formError, setFormError] = useState<string | null>(null);
  const { reset } = form;
  useEffect(() => {
    if (open) {
      reset(start());
      setFormError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- filled again when the dialog opens on another connection
  }, [open, initial?.id, reset]);
  const { guard } = useLeaveGuard(open && form.formState.isDirty, initial?.name ?? t(`${P}.dialog.createTitle`));
  const { kind, changeOdoo, options } = form.watch();
  const busy = form.formState.isSubmitting;
  const e = form.formState.errors;

  const submit = form.handleSubmit(async (v) => {
    setFormError(null);
    try {
      if (initial) onSaved(await integrationsApi.updateStore(initial.id, payload(v)), null);
      else {
        const c = await integrationsApi.createStore(payload(v) as Parameters<typeof integrationsApi.createStore>[0]);
        onSaved(c, c.connectionKey);
      }
    } catch (err) {
      setFormError(applyServerErrors(form, err, t, { fields: ['name', 'odoo.url', 'odoo.database', 'odoo.login', 'odoo.apiKey'] }));
    }
  });
  // Sage works by files: only what a file can carry is offered
  const shown = SWITCHES.filter((s) => kind !== 'sage' || s === 'stock');

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && !busy && onClose()}
      title={t(initial ? `${P}.dialog.editTitle` : `${P}.dialog.createTitle`)}
      description={t(`${P}.dialog.context`)}
      closeLabel={t('action.close')}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('action.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="store-form" loading={busy} data-testid="store-submit">
            {t(initial ? 'action.save' : `${P}.dialog.submit`)}
          </Button>
        </>
      }
    >
      <form id="store-form" onSubmit={submit} noValidate className="flex flex-col gap-4" aria-busy={busy} data-testid="store-dialog">
        {initial ? null : (
          <Controller
            control={form.control}
            name="kind"
            render={({ field }) => (
              <RadioCards
                label={t(`${P}.field.kind`)}
                columns={2}
                value={field.value}
                onChange={(k) => {
                  field.onChange(k);
                  // each software has its own usual choices
                  form.setValue('options', defaultStoreOptions(k));
                }}
                options={KINDS.map((k) => ({ value: k, label: t(`${P}.kind.${k}`), description: t(`${P}.kindHint.${k}`) }))}
              />
            )}
          />
        )}
        <Field label={t(`${P}.field.name`)} htmlFor="store-name" required error={fieldError(t, e.name?.message, { max: 80 })}>
          <Input id="store-name" maxLength={80} dir="auto" placeholder={t(`${P}.field.namePlaceholder`)} disabled={busy} aria-invalid={!!e.name} data-testid="store-name" {...form.register('name')} />
        </Field>
        {kind === 'odoo' && initial ? (
          <label className="flex items-center gap-2 text-[14px]">
            <Checkbox {...form.register('changeOdoo')} disabled={busy} data-testid="store-change-odoo" />
            {t(`${P}.field.odooChange`)}
          </label>
        ) : null}
        {kind === 'odoo' && changeOdoo ? (
          <div className="grid gap-4 sm:grid-cols-2" data-testid="store-odoo">
            <Field label={t(`${P}.field.odooUrl`)} htmlFor="store-odoo-url" required error={fieldError(t, e.odoo?.url?.message, { max: 300 })}>
              <UrlInput id="store-odoo-url" autoComplete="off" placeholder="https://entreprise.odoo.com" disabled={busy} aria-invalid={!!e.odoo?.url} {...form.register('odoo.url')} />
            </Field>
            <Field label={t(`${P}.field.odooDatabase`)} htmlFor="store-odoo-db" required error={fieldError(t, e.odoo?.database?.message, { max: 120 })}>
              <Input id="store-odoo-db" dir="ltr" autoComplete="off" disabled={busy} aria-invalid={!!e.odoo?.database} {...form.register('odoo.database')} />
            </Field>
            <Field label={t(`${P}.field.odooLogin`)} htmlFor="store-odoo-login" required error={fieldError(t, e.odoo?.login?.message, { max: 200 })}>
              <Input id="store-odoo-login" dir="ltr" autoComplete="off" disabled={busy} aria-invalid={!!e.odoo?.login} {...form.register('odoo.login')} />
            </Field>
            <Field label={t(`${P}.field.odooKey`)} htmlFor="store-odoo-key" required hint={t(`${P}.field.odooKeyHint`)} error={fieldError(t, e.odoo?.apiKey?.message, { max: 300 })}>
              <PasswordInput id="store-odoo-key" autoComplete="new-password" disabled={busy} aria-invalid={!!e.odoo?.apiKey} showLabel={t('auth.password.show')} hideLabel={t('auth.password.hide')} {...form.register('odoo.apiKey')} />
            </Field>
          </div>
        ) : null}
        <fieldset className="flex flex-col gap-1">
          <legend className="ts-label-meta mb-1.5 uppercase text-text-secondary">{t(`${P}.field.options`)}</legend>
          <div className="divide-y divide-line-hairline rounded-card border border-line-edge">
            {shown.map((s) => (
              <div key={s} className="flex items-center gap-3 px-3 py-2.5" data-option={s}>
                <div className="min-w-0 flex-1">
                  <p className="text-[14px]">{t(`${P}.option.${s}`)}</p>
                  <p className="ts-label-meta text-text-muted">{t(`${P}.option.${s}Hint`)}</p>
                </div>
                <Switch checked={options[s]} disabled={busy} label={t(`${P}.option.${s}`)} onCheckedChange={(on) => form.setValue(`options.${s}`, on, { shouldDirty: true })} />
              </div>
            ))}
            {options.ordersOut ? (
              <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
                <p className="text-[14px]">{t(kind === 'sage' ? `${P}.option.sageOut` : `${P}.option.orderMoment`)}</p>
                <SegmentedControl
                  label={t(`${P}.option.orderMoment`)}
                  value={options.orderMoment}
                  onChange={(m) => form.setValue('options.orderMoment', m, { shouldDirty: true })}
                  options={[
                    { value: 'new', label: t(`${P}.option.moment.new`) },
                    { value: 'confirmed', label: t(`${P}.option.moment.confirmed`) },
                  ]}
                />
              </div>
            ) : null}
          </div>
        </fieldset>
        {formError ? <FormAlert>{formError}</FormAlert> : null}
      </form>
      {guard}
    </Dialog>
  );
}

export type StoreKey = { kind: Kind; value: string };
/** The key is in one answer only: this dialog closes with its button, never by a click beside it. */
export function StoreKeyDialog({ target, onClose }: { target: StoreKey | null; onClose: () => void }) {
  const t = useT();
  const kind = target && isPluginStore(target.kind) ? target.kind : 'woocommerce';
  return (
    <Dialog
      open={!!target}
      onOpenChange={() => undefined}
      title={t(`${P}.key.title`)}
      closeLabel={t('action.close')}
      size="lg"
      footer={
        <Button variant="primary" onClick={onClose} data-testid="store-key-done">
          {t(`${P}.key.done`)}
        </Button>
      }
    >
      {target ? (
        <div className="flex flex-col gap-4">
          <SecretOnce value={target.value} note={t(`${P}.key.note`)} copyLabel={t('action.copy')} copiedLabel={t('toast.copied')} onCopied={() => toast(t('toast.copied'))} testId="store-key" />
          <ol className="flex list-decimal flex-col gap-3 ps-5 text-[14px] text-text-secondary">
            <li>
              <span className="flex flex-wrap items-center gap-3">
                {t(`${P}.key.step1`)}
                <a href={`/plugins/djaber-${kind}.zip`} download className={buttonClass({ size: 'sm' })} data-testid="store-key-plugin">
                  <Download className="size-4" aria-hidden />
                  {t(`${P}.download`)}
                </a>
              </span>
            </li>
            <li>{t(`${P}.key.step2.${kind}`)}</li>
            <li>{t(`${P}.key.step3.${kind}`)}</li>
          </ol>
        </div>
      ) : null}
    </Dialog>
  );
}
