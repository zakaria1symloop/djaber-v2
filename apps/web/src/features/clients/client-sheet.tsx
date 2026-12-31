'use client';
// Client detail — Figma "CLI-03 — Clients — list with detail sheet": side sheet over the list (`?sheet=<id>`, ‹ › rows)
// and the same body on the full page `/clients/[id]`. Metrics tiles, merged / placeholder / blocked notices, contact,
// default address, channels, recent orders, counter sales ("DA dépensés" counts them too — tester report 2026-10-19
// UX-003), conversations, "Nouvelle commande pour {prénom}".
import { formatDate, formatMoney, formatNumber, formatPhoneDz, isWilayaSeat, type AppLocale } from '@djaber/shared';
import { ActionsMenu, Banner, Button, buttonClass, MetricTile, SheetSection, SideSheet, Skeleton, StatusPill, TagChips, type MenuAction } from '@djaber/ui';
import { Ltr } from '@djaber/ui';
import type { ReactNode } from 'react';
import { QueryError } from '@/components/global-states';
import { RatingValue } from '@/features/catalog/ui';
import { SaleStatusPill } from '@/features/gds/ui';
import { decimalLabel } from '@/features/orders/logic';
import { Link } from '@/i18n/navigation';
import { useHere, withBack } from '@/lib/back';
import { iso } from '@/lib/format-message';
import { useLocaleCode, useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { relativeTime } from '@/lib/time';
import { useClient } from './api';
import type { Client } from './contracts';
import { clientPill, firstName } from './spec';
import { ClientPillView } from './ui';

const monthYear = (iso: string, locale: AppLocale) => {
  const parts = formatDate(iso, locale).split(' ');
  return parts.slice(1, 2).join(' ');
};

/**
 * journey J09r-1: the card of a client merged into another one (its old URL — a bookmark, a sale history, an export) says so and
 * links the kept card; it shows no figure (they moved to the kept card) and no « archived » notice.
 */
function MergedAwayNotice({ client: c }: { client: Client }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-3" data-testid="client-detail" data-client-state="merged">
      <Banner tone="info">{t('clients.sheet.mergedAway')}</Banner>
      {c.mergedIntoId ? (
        <Link href={`/clients/${c.mergedIntoId}`} className={buttonClass({ variant: 'primary' })} data-testid="client-merged-open">
          {t('clients.sheet.mergedAwayOpen')}
        </Link>
      ) : null}
    </div>
  );
}

/** `pillInHeader`: the full page shows the pill next to the name already (journey J09r-2: it was there twice). */
export function ClientDetailBody({ client: c, pillInHeader = false }: { client: Client; pillInHeader?: boolean }) {
  const t = useT();
  const locale = useLocaleCode() as AppLocale;
  const { can } = useSession();
  const here = useHere();
  if (c.mergedIntoId) return <MergedAwayNotice client={c} />;
  const address = c.addresses.find((a) => a.isDefault) ?? c.addresses[0] ?? null;
  const merged = c.mergedFrom[0];
  const addressText = address
    ? [`${address.wilayaName} (${String(address.wilayaId).padStart(2, '0')})`, isWilayaSeat(address.communeText, address.wilayaName) ? null : address.communeText, address.address, address.isStopdesk ? (address.stopdeskName ?? t('common.stopdesk')) : t('clients.sheet.atHome')].filter(Boolean).join(' · ')
    : null;
  return (
    <div className="flex flex-col gap-5" data-testid="client-detail">
      {clientPill(c) && clientPill(c) !== 'unknown' && (!pillInHeader || c.block?.source === 'platform') ? (
        <div className="flex flex-wrap items-center gap-2">
          {pillInHeader ? null : <ClientPillView client={c} />}
          {c.block?.source === 'platform' ? <span className="ts-label-meta text-text-muted">{t('error.CUSTOMER_BLOCKED_BY_PLATFORM')}</span> : null}
        </div>
      ) : null}
      <div className="grid grid-cols-3 gap-2">
        {/* full-test 15/11 CLIENTS-01: the same count as the list, the menu and the delete dialog (orders not cancelled + counter sales) */}
        <MetricTile label={t('clients.sheet.orders')} value={formatNumber(c.orderCount)} data-metric="orders" />
        <MetricTile label={t('clients.sheet.spentTile')} value={formatMoney(c.metrics.spent)} data-metric="spent" />
        <MetricTile label={t('clients.sheet.returns')} value={`${decimalLabel(c.metrics.returnPct, locale)} %`} tone={c.metrics.returns > 0 ? 'warning' : undefined} data-metric="returns" />
      </div>
      {/* journey 16/11 J05-14: the tile counts the orders not cancelled; the list below also shows the cancelled ones */}
      {c.metrics.cancels > 0 ? (
        <p className="-mt-3 ts-label-meta text-text-muted" data-testid="client-cancels-note">
          {t('clients.sheet.cancelsNotCounted', { count: c.metrics.cancels })}
        </p>
      ) : null}
      {c.metrics.sales > 0 ? (
        <p className="-mt-3 ts-label-meta text-text-muted" data-testid="client-spent-split">
          {/* journey J09-13: amounts isolated (« 4 500 DA » keeps its order in Arabic); J09-2: real plurals */}
          {t('clients.sheet.spentSplit', { orders: iso(formatMoney(c.metrics.ordersSpent)), sales: iso(formatMoney(c.metrics.salesSpent)) })}
          {' · '}
          {t('clients.sheet.countSplit', { orders: Math.max(0, c.orderCount - c.metrics.sales), sales: c.metrics.sales })}
        </p>
      ) : null}
      {/* journeys 16/11 J06-5: a partial counter sale needs the client so that the rest is collected — the card says what is due */}
      {c.metrics.salesDue > 0 ? (
        <p className="-mt-3 ts-label-meta text-accent-starred" data-testid="client-sales-due">
          {can('gds.read') ? (
            <Link href={withBack(`/sales?clientId=${c.id}&hasRemaining=1`, here)} className="underline-offset-2 hover:underline">
              {t('clients.sheet.salesDue', { amount: iso(formatMoney(c.metrics.salesDue)) })}
            </Link>
          ) : (
            t('clients.sheet.salesDue', { amount: iso(formatMoney(c.metrics.salesDue)) })
          )}
        </p>
      ) : null}

      {merged ? <Banner tone="info">{t('clients.sheet.merged', { date: formatDate(merged.at, locale), name: merged.name })}</Banner> : null}
      {c.isPlaceholder ? <Banner tone="warning">{t('clients.sheet.placeholder')}</Banner> : null}
      {c.block ? <Banner tone="danger">{t('clients.sheet.blocked', { date: formatDate(c.block.blockedAt, locale) })}</Banner> : null}
      {c.archived ? <Banner tone="neutral">{t('clients.sheet.archived')}</Banner> : null}

      <SheetSection label={t('clients.sheet.contact')}>
        <dl className="flex flex-col gap-3 text-[14px]">
          <div>
            <dt className="ts-label-micro text-text-muted">{t('common.phone')}</dt>
            <dd>{c.phone ? <span><Ltr className="tabular-nums">{formatPhoneDz(c.phone)}</Ltr> {t('clients.sheet.normalised')}</span> : <span className="text-text-muted">{t('clients.noPhone')}</span>}</dd>
            {c.phone2 ? <dd className="ts-label-meta text-text-muted"><Ltr>{formatPhoneDz(c.phone2)}</Ltr></dd> : null}
          </div>
          <div>
            <dt className="ts-label-micro text-text-muted">{t('common.email')}</dt>
            <dd>{c.email ? <Ltr className="break-all">{c.email}</Ltr> : '—'}</dd>
          </div>
          <div>
            <dt className="ts-label-micro text-text-muted">{t('clients.sheet.defaultAddress')}</dt>
            <dd>{addressText ?? <span className="text-text-muted">{t('clients.sheet.noAddress')}</span>}</dd>
          </div>
          <div>
            <dt className="ts-label-micro text-text-muted">{t('clients.sheet.channels')}</dt>
            <dd>{c.channels.length ? c.channels.map((ch) => `${t(`clients.channel.${ch.platform}`)} · ${ch.name}`).join(', ') : '—'}</dd>
          </div>
          {/* PV-DJABER-04 point 8: the client's own name on Facebook / Instagram (shown when it wrote on that network) */}
          {c.socialNames?.facebook ? (
            <div data-testid="client-facebook-name">
              <dt className="ts-label-micro text-text-muted">{t('clients.sheet.facebookName')}</dt>
              <dd>{c.socialNames.facebook}</dd>
            </div>
          ) : null}
          {c.socialNames?.instagram ? (
            <div data-testid="client-instagram-name">
              <dt className="ts-label-micro text-text-muted">{t('clients.sheet.instagramName')}</dt>
              <dd>{c.socialNames.instagram}</dd>
            </div>
          ) : null}
          {/* PV-DJABER-04 point 8: the average of the ratings the client gave after delivery */}
          <div data-testid="client-rating">
            <dt className="ts-label-micro text-text-muted">{t('clients.sheet.rating')}</dt>
            <dd>{c.rating ? <RatingValue rating={c.rating} long /> : <span className="text-text-muted">{t('clients.sheet.noRating')}</span>}</dd>
          </div>
          {c.tags.length ? (
            <div>
              <dt className="ts-label-micro text-text-muted">{t('common.tags')}</dt>
              <dd className="mt-1">
                <TagChips tags={c.tags} max={8} />
              </dd>
            </div>
          ) : null}
          {c.notes ? (
            <div>
              <dt className="ts-label-micro text-text-muted">{t('clients.dialog.notes')}</dt>
              <dd className="whitespace-pre-wrap text-text-secondary">{c.notes}</dd>
            </div>
          ) : null}
        </dl>
      </SheetSection>

      {can('orders.read') ? (
      <SheetSection label={t('clients.sheet.ordersTitle')} note={c.metrics.orders > c.recentOrders.length ? <Link href={`/orders?clientId=${c.id}`} className="hover:text-text-primary">{t('clients.sheet.allOrders', { count: c.metrics.orders })}</Link> : undefined}>
        {c.recentOrders.length ? (
          <ul className="flex flex-col gap-2" data-testid="client-orders">
            {c.recentOrders.map((o) => (
              <li key={o.id}>
                <Link href={`/orders/${o.id}`} className="flex items-center gap-3 text-[14px] hover:text-text-primary">
                  <span className="min-w-0 flex-1 truncate">
                    <Ltr>#{o.number}</Ltr> · {formatDate(o.orderedAt, locale).split(' ').slice(0, 2).join(' ')}
                  </span>
                  <Ltr className="whitespace-nowrap font-medium tabular-nums">{formatMoney(o.total)}</Ltr>
                  <StatusPill enumKey="Order.status" value={o.status} className="!rounded-[4px]">
                    {t(`enum.Order.status.${o.status}`)}
                  </StatusPill>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ts-label-meta text-text-muted">{t('clients.sheet.noOrders')}</p>
        )}
      </SheetSection>
      ) : null}

      {c.recentSales.length ? (
        <SheetSection label={t('clients.sheet.salesTitle')} note={c.metrics.sales > c.recentSales.length && can('gds.read') ? <Link href={`/sales?clientId=${c.id}`} className="hover:text-text-primary">{t('clients.sheet.allSales', { count: c.metrics.sales })}</Link> : undefined}>
          <ul className="flex flex-col gap-2" data-testid="client-sales">
            {c.recentSales.map((x) => {
              const line = (
                <>
                  <span className="min-w-0 flex-1 truncate">
                    <Ltr>#{x.number}</Ltr> · {formatDate(x.soldAt, locale).split(' ').slice(0, 2).join(' ')}
                  </span>
                  <Ltr className={`whitespace-nowrap font-medium tabular-nums ${x.status === 'cancelled' ? 'text-text-muted line-through' : ''}`}>{formatMoney(x.total)}</Ltr>
                  <SaleStatusPill status={x.status} paymentStatus={x.paymentStatus} />
                </>
              );
              return (
                <li key={x.id}>
                  {can('gds.read') ? (
                    <Link href={withBack(`/sales/${x.id}`, here)} className="flex items-center gap-3 text-[14px] hover:text-text-primary">
                      {line}
                    </Link>
                  ) : (
                    <span className="flex items-center gap-3 text-[14px]">{line}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </SheetSection>
      ) : null}

      {can('inbox.read') ? (
      <SheetSection label={t('clients.sheet.conversations')}>
        {c.conversations.length ? (
          <ul className="flex flex-col gap-2">
            {c.conversations.map((cv) => (
              <li key={cv.id} className="flex items-center gap-3 text-[14px]">
                <span className="min-w-0 flex-1 truncate">
                  {[cv.channel.name, relativeTime(cv.lastMessageAt, locale), t.has(`enum.Conversation.status.${cv.status}`) ? t(`enum.Conversation.status.${cv.status}`).toLowerCase() : null].filter(Boolean).join(' · ')}
                </span>
                <Link href={`/inbox/${cv.id}`} className={buttonClass({ variant: 'ghost', size: 'sm' })}>
                  {t('action.open')}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ts-label-meta text-text-muted">{t('clients.sheet.noConversations')}</p>
        )}
      </SheetSection>
      ) : null}
    </div>
  );
}

export const clientSubtitle = (t: ReturnType<typeof useT>, c: Client, locale: AppLocale) => [t('clients.sheet.since', { month: monthYear(c.createdAt, locale) }), t('clients.sheet.source', { source: t(`clients.source.${c.source}`) })].join(' · ');

/** Footer CTA "Nouvelle commande pour Amina". */
export function NewOrderCta({ client, canOrder }: { client: Client; canOrder: boolean }) {
  const t = useT();
  if (!canOrder) return null;
  return (
    <Link href={`/orders/new?clientId=${client.id}`} className={buttonClass({ variant: 'primary', className: 'w-full' })} data-testid="client-new-order">
      {t('clients.sheet.newOrder', { name: firstName(client.name) })}
    </Link>
  );
}

export function ClientSheet({
  clientId,
  onClose,
  onPrev,
  onNext,
  position,
  menu,
  onEdit,
  canEdit,
  canOrder,
}: {
  clientId: string | null;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  position?: string;
  menu: (c: Client) => MenuAction[];
  onEdit: (c: Client) => void;
  canEdit: boolean;
  canOrder: boolean;
}) {
  const t = useT();
  const locale = useLocaleCode() as AppLocale;
  const q = useClient(clientId);
  const c = q.data;
  let body: ReactNode;
  if (q.isPending) body = <Skeleton className="h-64" />;
  else if (q.isError) body = <QueryError error={q.error} onRetry={() => q.refetch()} />;
  else body = c ? <ClientDetailBody client={c} /> : null;
  return (
    <SideSheet
      open={!!clientId}
      onClose={onClose}
      title={c?.name ?? t('nav.clients')}
      subtitle={c ? clientSubtitle(t, c, locale) : undefined}
      headerAction={
        c && !c.mergedIntoId ? (
          <div className="flex items-center gap-1.5">
            {canEdit ? (
              <Button size="sm" onClick={() => onEdit(c)} data-testid="client-edit">
                {c.isPlaceholder ? t('clients.action.complete') : t('action.edit')}
              </Button>
            ) : null}
            <ActionsMenu label={t('action.actions')} heading={`${c.name}${c.phone ? ` · ${formatPhoneDz(c.phone)}` : ''}`} actions={menu(c)} iconOnly />
          </div>
        ) : undefined
      }
      nav={{ onPrev, onNext, position, prevLabel: t('clients.sheet.prev'), nextLabel: t('clients.sheet.next') }}
      footer={c && !c.mergedIntoId ? <NewOrderCta client={c} canOrder={canOrder} /> : undefined}
      width={440}
      closeLabel={t('action.close')}
    >
      {body}
    </SideSheet>
  );
}
