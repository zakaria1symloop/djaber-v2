'use client';
// « Boutiques & ERP » (CDC §8.4, docs/specs/16-store-connectors.md §9): the connected shops, the one opened below with its
// problems or its history (`?shop=` and `?view=` in the address), and the Sage files. Every button follows the server
// `actions`; while an exchange runs or a shop has not answered yet, the screen reads itself again every 3 s.
import { formatDate, formatNumber, IMPORT_MAX_BYTES, isPluginStore, type StoreConnectionDto, type StoreIssueDto, type StoreSyncRunDto } from '@djaber/shared';
import { ActionsMenu, Button, buttonClass, ConfirmDialog, ConnectionNote, DeliveryLogRow, FormAlert, IntegrationRow, Pill, SegmentedControl, StatTile, toast, type Tone } from '@djaber/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { usePathname as useRawPathname, useRouter as useRawRouter, useSearchParams } from 'next/navigation';
import { useRef, useState } from 'react';
import { ListEmpty, QueryError } from '@/components/global-states';
import { actionState, toMenuActions } from '@/lib/actions';
import { errorMessage } from '@/lib/forms';
import { useLocaleCode, useT } from '@/lib/i18n';
import { useWorkspaceId } from '@/lib/session';
import { algiersTime } from '@/features/orders/logic';
import { relativeTime } from '@/lib/time';
import { integrationKeys, integrationsApi, useStore, useStores } from './api';
import { CardSkeleton, IntegrationCard, PlanGate } from './common';
import { StoreDialog, StoreKeyDialog, type StoreKey } from './store-dialog';

const P = 'settings.integrations.stores';
const TONE: Record<StoreConnectionDto['status'], Tone> = { pending: 'warning', active: 'success', error: 'danger' };
export const pluginFile = (kind: string) => `/plugins/djaber-${kind}.zip`;
/** Order in which one exchange is told. */
const COUNTERS = ['productsCreated', 'productsLinked', 'productsUpdated', 'productsOut', 'ordersIn', 'ordersOut', 'statusesIn', 'statusesOut', 'stockIn', 'stockOut', 'problems'] as const;

export function StoresTab() {
  const t = useT();
  const locale = useLocaleCode() as 'fr' | 'ar' | 'en';
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  const q = useStores();
  const params = useSearchParams();
  const path = useRawPathname();
  const router = useRawRouter();
  const [dialog, setDialog] = useState<StoreConnectionDto | 'new' | null>(null);
  const [key, setKey] = useState<StoreKey | null>(null);
  const [toRotate, setToRotate] = useState<StoreConnectionDto | null>(null);
  const [toDelete, setToDelete] = useState<StoreConnectionDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const [fileFor, setFileFor] = useState<string | null>(null);
  const [fileError, setFileError] = useState<{ id: string; message: string } | null>(null);

  const refresh = () => qc.invalidateQueries({ queryKey: integrationKeys.stores(ws) });
  const go = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) p.delete(k);
      else p.set(k, v);
    }
    const s = p.toString();
    router.replace(s ? `${path}?${s}` : path, { scroll: false });
  };

  if (q.isPending) return <CardSkeleton rows={3} label={t(`${P}.title`)} />;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const data = q.data;
  const create = actionState(data.actions, 'create', t);
  const current = data.connections.find((c) => c.id === params.get('shop')) ?? data.connections[0] ?? null;

  const attempt = async (run: () => Promise<unknown>, done?: string) => {
    try {
      await run();
      if (done) toast(done);
    } catch (e) {
      toast({ tone: 'danger', message: errorMessage(e, t) });
    }
    await refresh();
  };
  const exportOrders = (c: StoreConnectionDto, all: boolean) =>
    attempt(async () => {
      const f = await integrationsApi.exportStoreOrders(c.id, all);
      if (!f.count) return toast(t(`${P}.toast.exportEmpty`));
      const url = URL.createObjectURL(new Blob([f.content], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = f.fileName;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast(t(`${P}.toast.exported`, { value: formatNumber(f.count) }));
    });
  const pickFile = (c: StoreConnectionDto) => {
    setFileError(null);
    setFileFor(c.id);
    file.current?.click();
  };
  const sendFile = async (f: File) => {
    if (!fileFor) return;
    if (f.size > IMPORT_MAX_BYTES) return setFileError({ id: fileFor, message: t('error.UPLOAD_TOO_LARGE', { max: `${Math.round(IMPORT_MAX_BYTES / 1_048_576)} Mo` }) });
    setBusy(true);
    try {
      await integrationsApi.importStoreFile(fileFor, f);
      toast(t(`${P}.toast.imported`));
    } catch (e) {
      setFileError({ id: fileFor, message: errorMessage(e, t) });
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  const menu = (c: StoreConnectionDto) => {
    const sync = actionState(c.actions, 'sync', t);
    const out = toMenuActions(
      c.actions,
      {
        sync: { label: t(`${P}.action.sync`), onSelect: () => void attempt(() => integrationsApi.syncStore(c.id, false), t(`${P}.toast.sync`)) },
        import_file: { label: t(`${P}.action.import`), onSelect: () => pickFile(c) },
        export_file: { label: t(`${P}.action.export`), onSelect: () => void exportOrders(c, false) },
        edit: { label: t(`${P}.action.edit`), onSelect: () => setDialog(c) },
        rotate_key: { label: t(`${P}.action.rotate`), onSelect: () => (setError(null), setToRotate(c)) },
        delete: { label: t(`${P}.action.delete`), destructive: true, onSelect: () => (setError(null), setToDelete(c)) },
      },
      t,
    );
    const extra = c.kind === 'sage' ? { key: 'export_all', label: t(`${P}.action.exportAll`), onSelect: () => void exportOrders(c, true) } : sync.present && sync.enabled ? { key: 'sync_full', label: t(`${P}.action.full`), onSelect: () => void attempt(() => integrationsApi.syncStore(c.id, true), t(`${P}.toast.sync`)) } : null;
    if (extra) out.splice(c.kind === 'sage' ? 2 : 1, 0, extra);
    return out;
  };
  const meta = (c: StoreConnectionDto) =>
    [t(`${P}.kind.${c.kind}`), c.url ? new URL(c.url).host : null, c.syncing ? t(`${P}.syncing`) : c.lastSyncAt ? t(`${P}.last`, { ago: relativeTime(c.lastSyncAt, locale) }) : t(`${P}.never`)].filter(Boolean).join(' · ');

  return (
    <>
      <IntegrationCard
        testId="stores-card"
        title={t(`${P}.title`)}
        description={t(`${P}.description`)}
        status={
          <span className="ts-label-meta text-text-muted" data-testid="stores-allowance">
            {t(`${P}.allowance`, { count: data.used, used: formatNumber(data.used), limit: formatNumber(data.limit) })}
          </span>
        }
        action={
          create.present ? (
            <Button variant="primary" onClick={() => setDialog('new')} disabledReason={create.reason} data-testid="store-create">
              {t(`${P}.create`)}
            </Button>
          ) : undefined
        }
      >
        {!data.featureEnabled ? <PlanGate feature="store_connectors" /> : null}
        {data.connections.length === 0 ? (
          <ListEmpty title={t(`${P}.empty`)} description={t(`${P}.emptyHint`)} />
        ) : (
          <ul className="divide-y divide-line-hairline overflow-hidden rounded-card border border-line-edge" data-testid="stores">
            {data.connections.map((c) => (
              <IntegrationRow
                key={c.id}
                data-testid="store-row"
                data-status={c.status}
                data-kind={c.kind}
                className={c.id === current?.id && data.connections.length > 1 ? 'bg-ink-raised' : undefined}
                title={
                  <button type="button" className="max-w-full truncate text-start underline-offset-2 hover:underline" aria-current={c.id === current?.id ? 'true' : undefined} onClick={() => go({ shop: c.id })}>
                    <bdi dir="auto">{c.name}</bdi>
                  </button>
                }
                meta={<span title={meta(c)}>{meta(c)}</span>}
                status={
                  <Pill tone={TONE[c.status]} dot>
                    {t(`${P}.status.${c.status}`)}
                  </Pill>
                }
                actions={<ActionsMenu label={t('action.actions')} actions={menu(c)} />}
              />
            ))}
          </ul>
        )}
      </IntegrationCard>

      {current ? (
        <StoreDetail
          key={current.id}
          c={current}
          view={params.get('view') === 'runs' ? 'runs' : 'issues'}
          onView={(v) => go({ view: v === 'issues' ? null : v })}
          fileError={fileError?.id === current.id ? fileError.message : null}
          busy={busy}
          onImport={() => pickFile(current)}
          onExport={() => void exportOrders(current, false)}
          onChanged={() => void refresh()}
        />
      ) : null}

      <input
        ref={file}
        type="file"
        accept=".csv,.txt,.xlsx"
        className="hidden"
        aria-hidden
        data-testid="store-file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = ''; // the same file can be chosen again after a correction
          if (f) void sendFile(f);
        }}
      />
      <StoreDialog
        target={dialog}
        onClose={() => setDialog(null)}
        onSaved={(c, connectionKey) => {
          setDialog(null);
          void refresh();
          go({ shop: c.id, view: null });
          if (connectionKey) setKey({ kind: c.kind, value: connectionKey });
          else toast(dialog === 'new' ? t(`${P}.toast.created`, { name: c.name }) : t('toast.saved'));
        }}
      />
      <StoreKeyDialog target={key} onClose={() => (setKey(null), void refresh())} />
      <ConfirmDialog
        open={!!toRotate}
        onOpenChange={(o) => !o && setToRotate(null)}
        title={t(`${P}.rotate.title`, { name: toRotate?.name ?? '' })}
        description={t(`${P}.rotate.text`)}
        confirmLabel={t(`${P}.rotate.confirm`)}
        cancelLabel={t('action.cancel')}
        closeLabel={t('action.close')}
        loading={busy}
        onConfirm={async () => {
          if (!toRotate) return;
          setBusy(true);
          setError(null);
          try {
            const c = await integrationsApi.rotateStoreKey(toRotate.id);
            setToRotate(null);
            if (c.connectionKey) setKey({ kind: c.kind, value: c.connectionKey });
          } catch (e) {
            setError(errorMessage(e, t));
          } finally {
            setBusy(false);
            void refresh();
          }
        }}
      >
        {error ? <FormAlert>{error}</FormAlert> : null}
      </ConfirmDialog>
      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={t(`${P}.delete.title`, { name: toDelete?.name ?? '' })}
        description={t(`${P}.delete.text`)}
        confirmLabel={t(`${P}.action.delete`)}
        cancelLabel={t('action.cancel')}
        closeLabel={t('action.close')}
        destructive
        loading={busy}
        onConfirm={async () => {
          if (!toDelete) return;
          setBusy(true);
          setError(null);
          try {
            await integrationsApi.deleteStore(toDelete.id);
            toast(t(`${P}.delete.done`));
            if (params.get('shop') === toDelete.id) go({ shop: null, view: null });
            setToDelete(null);
          } catch (e) {
            setError(errorMessage(e, t));
          } finally {
            setBusy(false);
            void refresh();
          }
        }}
      >
        {error ? <FormAlert>{error}</FormAlert> : null}
      </ConfirmDialog>
    </>
  );
}

function StoreDetail({
  c,
  view,
  onView,
  fileError,
  busy,
  onImport,
  onExport,
  onChanged,
}: {
  c: StoreConnectionDto;
  view: 'issues' | 'runs';
  onView: (v: 'issues' | 'runs') => void;
  fileError: string | null;
  busy: boolean;
  onImport: () => void;
  onExport: () => void;
  onChanged: () => void;
}) {
  const t = useT();
  const locale = useLocaleCode() as 'fr' | 'ar' | 'en';
  const q = useStore(c.id);
  const ignore = useMutation({ mutationFn: (issueId: string) => integrationsApi.ignoreStoreIssue(c.id, issueId) });
  const sage = c.kind === 'sage';
  const importing = actionState(c.actions, 'import_file', t);

  const told = (r: StoreSyncRunDto) => {
    if (r.error) return r.error.message;
    const parts = COUNTERS.filter((k) => r.counts[k]).map((k) => t(`${P}.counter.${k}`, { value: formatNumber(r.counts[k]!) }));
    return parts.length ? parts.join(' · ') : t(`${P}.runs.nothing`);
  };
  const drop = async (i: StoreIssueDto) => {
    try {
      await ignore.mutateAsync(i.id);
      toast(t(`${P}.issues.ignored`));
    } catch (e) {
      toast({ tone: 'danger', message: errorMessage(e, t) });
    }
    onChanged();
  };

  return (
    <IntegrationCard testId="store-detail" state={c.status} title={c.name} description={[t(`${P}.kind.${c.kind}`), c.remoteName, c.remoteVersion].filter(Boolean).join(' · ')}>
      {c.status === 'pending' ? (
        <ConnectionNote
          tone="warning"
          label={t(`${P}.pendingNote.label`)}
          action={
            isPluginStore(c.kind) ? (
              <a href={pluginFile(c.kind)} download className={buttonClass({ size: 'sm' })} data-testid="store-plugin-file">
                <Download className="size-4" aria-hidden />
                {t(`${P}.download`)}
              </a>
            ) : undefined
          }
        >
          {t(isPluginStore(c.kind) ? `${P}.pendingNote.text` : `${P}.pendingNote.odoo`)}
        </ConnectionNote>
      ) : null}
      {c.status === 'error' && c.lastError ? (
        <ConnectionNote tone="danger" label={t(`${P}.errorNote.label`)}>
          <span data-testid="store-error" data-code={c.lastError.code}>
            {c.lastError.message}
          </span>
        </ConnectionNote>
      ) : null}
      {sage ? (
        <ConnectionNote
          label={t(`${P}.sage.label`)}
          action={
            <span className="flex flex-wrap gap-2">
              <Button size="sm" variant="primary" onClick={onImport} loading={busy} disabledReason={importing.enabled ? undefined : (importing.reason ?? t(`${P}.syncing`))} data-testid="store-import">
                {t(`${P}.action.import`)}
              </Button>
              <Button size="sm" onClick={onExport} data-testid="store-export">
                {t(`${P}.action.export`)}
              </Button>
            </span>
          }
        >
          {t(`${P}.sage.text`)}
        </ConnectionNote>
      ) : null}
      {fileError ? <FormAlert>{fileError}</FormAlert> : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile label={t(`${P}.count.products`)} value={formatNumber(c.counts.products)} />
        <StatTile label={t(`${P}.count.orders`)} value={formatNumber(c.counts.orders)} />
        <StatTile label={t(sage ? `${P}.count.waiting` : `${P}.count.issues`)} value={formatNumber(sage ? c.counts.waitingOrders : c.counts.issues)} />
      </div>

      <SegmentedControl
        value={view}
        onChange={onView}
        label={t(`${P}.view.label`)}
        options={[
          { value: 'issues', label: t(`${P}.view.issues`, { count: formatNumber(c.counts.issues) }) },
          { value: 'runs', label: t(`${P}.view.runs`) },
        ]}
      />
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <CardSkeleton rows={2} label={c.name} />
      ) : view === 'issues' ? (
        q.data.issues.length ? (
          <>
            <p className="ts-label-meta text-text-muted">{t(`${P}.issues.hint`)}</p>
            <ul className="divide-y divide-line-hairline overflow-hidden rounded-card border border-line-edge" data-testid="store-issues">
              {q.data.issues.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5" data-testid="store-issue" data-code={i.code}>
                  <div className="min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]">
                    <p className="text-[14px]">
                      <bdi dir="auto">{i.label || i.ref}</bdi>
                    </p>
                    <p className="text-[13px] text-accent-alert">{i.message}</p>
                    <p className="ts-label-micro mt-1 uppercase text-text-muted">
                      {t(`${P}.issue.${i.kind}`)} · {relativeTime(i.updatedAt, locale)}
                    </p>
                  </div>
                  {i.kind === 'order_in' || i.kind === 'status_in' ? (
                    <Button size="sm" onClick={() => void drop(i)} loading={ignore.isPending && ignore.variables === i.id} data-testid="store-issue-ignore">
                      {t(`${P}.issues.ignore`)}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <ListEmpty title={t(`${P}.issues.empty`)} />
        )
      ) : q.data.runs.length ? (
        <ul className="divide-y divide-line-hairline overflow-hidden rounded-card border border-line-edge" data-testid="store-runs">
          {q.data.runs.map((r) => (
            <DeliveryLogRow
              key={r.id}
              time={<span title={formatDate(r.startedAt, locale)}>{algiersTime(r.startedAt)}</span>}
              label={<span title={told(r)}>{told(r)}</span>}
              result={`${formatDate(r.startedAt, locale)} · ${t(`${P}.trigger.${r.trigger}`)}`}
              tone={r.error ? 'danger' : r.counts.problems ? 'warning' : 'neutral'}
            />
          ))}
        </ul>
      ) : (
        <ListEmpty title={t(`${P}.runs.empty`)} />
      )}
    </IntegrationCard>
  );
}
