'use client';
// /backoffice — « Accueil » of the new back office (docs/specs/15-back-office-v3.md §5.1; Figma BO-01 `1131:45318`,
// BO-01b `1164:48923`). What waits for a decision today — a counter per kind, then ONE list « À traiter » (the kind in
// `?kind=`, the order in `?sort=`) — the alerts of the platform, and the platform in four figures. « Chercher partout »
// (Ctrl K) is mounted by the layout, so it answers on every screen.
import type { AdminAlertDto, BoHomeDto, BoHomeTodoDto, BoHomeTodoKind } from '@djaber/shared';
import { AdminAlertRow, Button, DataTable, EmptyState, Ltr, OpsKpiStrip, OpsKpiTile, Skeleton, buttonClass, type Column } from '@djaber/ui';
import { useSearchParams } from 'next/navigation';
import { useMemo } from 'react';
import { AdminQueryError } from '@/features/admin/admin-page';
import { useAdminGet } from '@/features/admin/api';
import { courierLabel, useFormats } from '@/features/admin/ui';
import { BoPage } from '@/features/backoffice/kit';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { alertHref, isTodoKind, kindHref, parseTodoSort, todoHref, todoRows, TODO_KINDS, type TodoSortKey } from './logic';
import { openBoSearch } from './search';

type T = ReturnType<typeof useT>;
const has = (t: T, key: string, fallback: string | null) => (t.has(key) ? t(key) : fallback);

/** First line of a row: what waits. */
const what = (t: T, r: BoHomeTodoDto): string => {
  if (r.kind === 'ticket') return t(r.late ? 'bo.home.what.ticketLate' : 'bo.home.what.ticket');
  if (r.kind === 'product') return has(t, `bo.home.what.item.${r.code}`, null) ?? t('bo.home.what.product');
  if (r.kind === 'report') return has(t, `bo.home.what.report.${r.detail}`, null) ?? t('bo.home.what.report.other');
  return t(`bo.home.what.${r.kind}`);
};

function Detail({ row, t, money }: { row: BoHomeTodoDto; t: T; money: (n: number) => string }) {
  const parts: React.ReactNode[] = [];
  if (row.ref) parts.push(<Ltr key="ref">{row.ref}</Ltr>);
  if (row.kind === 'payment' && row.amount !== null) parts.push(<Ltr key="amount">{money(row.amount)}</Ltr>);
  if (row.kind === 'payment' && row.code) parts.push(has(t, `bo.payments.method.${row.code}`, row.code));
  if (row.label) parts.push(row.kind === 'product' || row.kind === 'appeal' ? t('bo.home.quoted', { name: row.label }) : row.label);
  if (row.kind === 'report' && row.code) parts.push(has(t, `adminSafety.reason.${row.code}`, row.code));
  if (row.kind === 'channel' && row.code) parts.push(has(t, `channels.platform.${row.code}`, row.code));
  if (row.kind === 'trial' && row.detail) parts.push(t('bo.home.plan', { plan: row.detail }));
  if (!parts.length) return null;
  return (
    <span className="mt-0.5 block truncate ts-label-micro uppercase text-text-muted">
      {parts.map((p, i) => (
        <span key={i}>
          {i ? ' · ' : null}
          {p}
        </span>
      ))}
    </span>
  );
}

export function BoHomePage() {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const home = useAdminGet<BoHomeDto>('/admin/bo/home');
  const alerts = useAdminGet<AdminAlertDto[]>('/admin/alerts');
  const kind = isTodoKind(params.get('kind')) ? (params.get('kind') as BoHomeTodoKind) : null;
  const sort = parseTodoSort(params.get('sort'));
  const setParam = (key: 'kind' | 'sort', value: string | null) => {
    const p = new URLSearchParams(params.toString());
    if (value) p.set(key, value);
    else p.delete(key);
    const qs = p.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  const rows = useMemo(() => todoRows(home.data?.todo ?? [], kind, sort), [home.data, kind, sort]);

  const columns: Column<BoHomeTodoDto>[] = [
    {
      key: 'what',
      header: t('bo.home.col.what'),
      sortKey: 'what',
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate text-[13px] text-text-primary">{what(t, r)}</span>
          <Detail row={r} t={t} money={f.money} />
        </span>
      ),
    },
    {
      key: 'shop',
      header: t('bo.home.col.shop'),
      sortKey: 'shop',
      cell: (r) =>
        r.workspace ? (
          <Link href={`/backoffice/shops/${r.workspace.id}`} className="truncate hover:underline" onClick={(e) => e.stopPropagation()}>
            {r.workspace.name}
          </Link>
        ) : (
          <span className="text-text-muted">{t('bo.home.noShop')}</span>
        ),
    },
    {
      key: 'since',
      header: t('bo.home.col.since'),
      sortKey: 'since',
      cell: (r) =>
        r.kind === 'trial' ? (
          <span className="whitespace-nowrap ts-label-micro uppercase text-text-muted">{t('bo.home.trialEnds', { date: f.short(r.since) })}</span>
        ) : (
          <span className="flex flex-wrap items-center gap-2">
            {r.late ? <span className="whitespace-nowrap rounded border border-accent-alert px-1.5 py-0.5 ts-label-micro uppercase text-accent-alert">{t('bo.home.late')}</span> : null}
            <span className="whitespace-nowrap ts-label-micro uppercase text-text-muted">{f.ago(r.since)}</span>
          </span>
        ),
    },
  ];

  const counters = home.data?.counters;
  const total = kind && counters ? counters[kind] : null;
  return (
    <BoPage
      permission="admin.overview.read"
      eyebrow={t('bo.home.eyebrow')}
      title={t('nav.bo.home')}
      description={t('bo.home.description')}
      testId="bo-home"
      actions={
        <Button onClick={openBoSearch} data-testid="bo-home-search">
          {t('bo.home.search.title')}
          <kbd className="ms-2 ts-label-micro text-text-muted" dir="ltr">
            Ctrl K
          </kbd>
        </Button>
      }
    >
      {home.isPending ? (
        <div className="flex flex-col gap-5" aria-busy data-testid="bo-home-skeleton">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
            {TODO_KINDS.map((k) => (
              <Skeleton key={k} className="h-16 w-full" />
            ))}
          </div>
          <Skeleton className="h-72 w-full" />
        </div>
      ) : home.isError ? (
        <AdminQueryError error={home.error} onRetry={() => void home.refetch()} />
      ) : (
        <>
          <OpsKpiStrip label={t('bo.home.counters')} className="md:grid-cols-4 xl:grid-cols-7">
            {TODO_KINDS.map((k) => {
              const n = home.data.counters[k];
              const late = k === 'ticket' ? home.data.counters.ticketsLate : 0;
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={kind === k}
                  onClick={() => setParam('kind', kind === k ? null : k)}
                  data-testid={`bo-home-counter-${k}`}
                  className="grid rounded-card text-start focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                >
                  <OpsKpiTile
                    className={kind === k ? 'h-full border-text-primary' : 'h-full'}
                    context={t(`bo.home.counter.${k}`)}
                    value={f.num(n)}
                    unit={late ? t('bo.home.counter.late', { count: late }) : undefined}
                    tone={late ? 'danger' : undefined}
                  />
                </button>
              );
            })}
          </OpsKpiStrip>

          {alerts.data?.length ? (
            <section aria-label={t('bo.home.alerts')} className="rounded-card border border-line-edge bg-ink-surface" data-testid="bo-home-alerts">
              <h2 className="border-b border-line-hairline px-4 py-3 ts-label-micro uppercase tracking-[0.18em] text-text-muted">{t('bo.home.alerts')}</h2>
              <ul className="divide-y divide-line-hairline">
                {alerts.data.map((a, i) => (
                  <AdminAlertRow
                    key={`${a.code}:${i}`}
                    data-alert={a.code}
                    tone={a.severity === 'critical' ? 'danger' : 'warning'}
                    title={t.has(`admin.alert.${a.code}`) ? t(`admin.alert.${a.code}`, a.code === 'courier_key_expired' && typeof a.params?.provider === 'string' ? { ...a.params, provider: courierLabel(t, a.params.provider) } : a.params) : a.code}
                    meta={[a.since ? t('admin.overview.alerts.since', { ago: f.ago(a.since) }) : null, t.has(`admin.alert.${a.code}.hint`) ? t(`admin.alert.${a.code}.hint`, a.params) : null].filter(Boolean).join(' · ')}
                    action={
                      <Link href={alertHref(a.code)} className="hover:underline">
                        {t('action.open')}
                      </Link>
                    }
                  />
                ))}
              </ul>
            </section>
          ) : null}

          <section aria-labelledby="bo-home-todo" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="bo-home-todo" className="ts-label-micro uppercase tracking-[0.18em] text-text-muted">
                {kind ? t('bo.home.todo.of', { kind: t(`bo.home.counter.${kind}`) }) : t('bo.home.todo.title')}
              </h2>
              {kind ? (
                <span className="flex flex-wrap items-center gap-3">
                  {total !== null && total > rows.length ? <span className="ts-label-meta text-text-muted">{t('bo.home.todo.partial', { shown: rows.length, total })}</span> : null}
                  <Link href={kindHref(kind)} className={buttonClass({ size: 'sm' })} data-testid="bo-home-all">
                    {t('bo.home.todo.all')}
                  </Link>
                  <Button size="sm" variant="ghost" onClick={() => setParam('kind', null)}>
                    {t('bo.home.todo.reset')}
                  </Button>
                </span>
              ) : null}
            </div>
            {rows.length === 0 ? (
              <div className="rounded-card border border-line-edge bg-ink-surface" data-testid="bo-home-empty">
                <EmptyState title={t(kind ? 'bo.home.todo.emptyKind' : 'bo.home.todo.empty')} description={kind ? undefined : t('bo.home.todo.emptyHint')} />
              </div>
            ) : (
              <DataTable
                label={t('bo.home.todo.title')}
                columns={columns}
                rows={rows}
                rowKey={(r) => `${r.kind}:${r.id}`}
                sort={sort}
                onSortChange={(next) => setParam('sort', `${next.key as TodoSortKey}:${next.dir}`)}
                sortLabel={(header) => t('list.sortBy', { column: header })}
                onRowClick={(r) => router.push(todoHref(r))}
                actionsLabel={t('action.open')}
                rowActions={(r) => (
                  <Link href={todoHref(r)} className={buttonClass({ size: 'sm' })} data-testid={`bo-home-open-${r.kind}`} onClick={(e) => e.stopPropagation()}>
                    {t('action.open')}
                  </Link>
                )}
                card={(r) => (
                  <Link href={todoHref(r)} className="block p-3">
                    <span className="block text-[13px] text-text-primary">{what(t, r)}</span>
                    <Detail row={r} t={t} money={f.money} />
                    <span className="mt-1 block ts-label-meta text-text-muted">
                      {r.workspace?.name ?? t('bo.home.noShop')} · {r.kind === 'trial' ? t('bo.home.trialEnds', { date: f.short(r.since) }) : f.ago(r.since)}
                    </span>
                  </Link>
                )}
              />
            )}
          </section>

          <section aria-labelledby="bo-home-platform" className="flex flex-col gap-3">
            <h2 id="bo-home-platform" className="ts-label-micro uppercase tracking-[0.18em] text-text-muted">
              {t('bo.home.platform.title', { days: home.data.platform.days })}
            </h2>
            <OpsKpiStrip label={t('bo.home.platform.title', { days: home.data.platform.days })} className="md:grid-cols-4 xl:grid-cols-4">
              <OpsKpiTile context={t('bo.home.platform.activeShops')} value={f.num(home.data.platform.activeShops)} data-testid="bo-home-active" />
              <OpsKpiTile context={t('bo.home.platform.newShops')} value={f.num(home.data.platform.newShops)} />
              <OpsKpiTile context={t('bo.home.platform.revenue')} value={f.num(home.data.platform.revenue)} unit="DA" />
              <OpsKpiTile context={t('bo.home.platform.aiReplies')} value={f.num(home.data.platform.aiReplies)} />
            </OpsKpiStrip>
          </section>
        </>
      )}
    </BoPage>
  );
}
