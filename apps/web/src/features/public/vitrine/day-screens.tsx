'use client';
// The six screens of the merchant's phone in the features section (15-vitrine §7), in the order of the blocks of
// `CmsEntry(features)`: messages, order, delivery, stock, figures, notifications. Drawings: hidden from screen readers.
import { formatNumber } from '@djaber/shared';
import { Ltr, cn } from '@djaber/ui';
import { Check, Download, Play } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { useT } from '@/lib/i18n';
import { COURIERS, CourierLogo } from './couriers';
import { FIGURES, WEEK, hourOf } from './day';
import s from './day-section.module.css';
import { DjaberNodes, PlatformGlyph } from './glyphs';
import { Dzd } from './parts';
import { Notice, ORDER_NUMBER, SaleNotice, clock } from './phone';
import bag from './photos/bag.webp';
import cream from './photos/cream.webp';
import lipstick from './photos/lipstick.webp';
import perfume from './photos/perfume.webp';
import { BAG, COLLECTED } from './road';
import { SHELVES, cashAt, lowAt, stockAt } from './stock';
import { STOCK_END } from './stock-section';

const K = 'public.vitrine.day';
const PHOTOS = { bag, cream, lipstick, perfume };
/** The things of a screen come one after the other. */
const turn = (i: number) => ({ '--i': i }) as CSSProperties;
const Photo = ({ of, className }: { of: keyof typeof PHOTOS; className?: string }) => <img src={PHOTOS[of].src} alt="" width={640} height={800} loading="lazy" decoding="async" draggable={false} className={cn('object-cover', className)} />;
const Head = ({ children }: { children: ReactNode }) => <span className="shrink-0 truncate px-[0.89em] pb-[0.6em] pt-[0.52em] text-[1.35em] font-bold leading-tight tracking-[-0.015em] rtl:tracking-normal">{children}</span>;

function Messages() {
  const t = useT();
  const bubble = 'max-w-[82%] rounded-[1.2em] px-[0.95em] py-[0.6em] text-[0.95em] leading-[1.45] [font-family:var(--font-arabic)]';
  return (
    <>
      <div className="flex shrink-0 items-center gap-[0.7em] border-b border-line-hairline px-[1.1em] pb-[0.75em] pt-[0.35em]">
        <span className="flex size-[2.4em] items-center justify-center rounded-full bg-ink-raised-high text-[1em] font-semibold">{t(`${K}.chat.name`).slice(0, 1)}</span>
        <span className="flex-1 text-[1em] font-semibold">{t(`${K}.chat.name`)}</span>
        <PlatformGlyph platform="messenger" className="size-[1.35em]" />
      </div>
      <div dir="ltr" className="flex flex-1 flex-col gap-[0.55em] px-[0.9em] pt-[0.9em]">
        <span className={cn(s.come, 'w-[6.8em] overflow-hidden rounded-[1.2em]')} style={turn(0)}>
          <Photo of="bag" className="aspect-[4/4.4] w-full" />
        </span>
        <span lang="ar" dir="rtl" className={cn(bubble, s.come, 'self-start bg-ink-raised-high')} style={turn(1)}>
          {t(`${K}.chat.ask`)}
        </span>
        <span lang="ar" dir="rtl" className={cn(bubble, s.come, 'self-end bg-text-primary text-ink-base')} style={turn(3)}>
          {t(`${K}.chat.stock`)}
        </span>
        <span className={cn(s.come, 'flex w-[10.5em] items-center gap-[0.6em] self-start rounded-[1.2em] bg-ink-raised-high px-[0.8em] py-[0.65em]')} style={turn(5)}>
          <Play className="size-[1em] shrink-0 fill-current" />
          <span className="flex h-[1.5em] flex-1 items-center justify-between">
            {[4, 7, 11, 6, 13, 9, 15, 8, 12, 5, 9, 4].map((h, i) => (
              <span key={i} className="w-[0.15em] rounded-full bg-text-secondary" style={{ height: `${h / 10}em` }} />
            ))}
          </span>
          <Ltr className="text-[0.75em] text-text-secondary">0:06</Ltr>
        </span>
        <span lang="ar" dir="rtl" className={cn(bubble, s.come, 'self-end bg-text-primary text-ink-base')} style={turn(7)}>
          {t(`${K}.chat.fee`)}
        </span>
        <span dir="auto" className={cn(s.come, 'flex items-center gap-[0.4em] self-end text-[0.76em] text-text-secondary')} style={turn(8)}>
          <DjaberNodes className="size-[1.3em]" />
          {t(`${K}.chat.by`)}
        </span>
      </div>
    </>
  );
}

function Order() {
  const t = useT();
  const line = (key: string, value: ReactNode, i: number) => (
    <span key={key} className={cn(s.come, 'flex items-center justify-between gap-3 border-t border-line-edge py-[0.72em] text-[0.92em]')} style={turn(i)}>
      <span className="shrink-0 text-text-secondary">{t(`${K}.order.${key}`)}</span>
      <span className="truncate font-medium">{value}</span>
    </span>
  );
  return (
    <>
      <Head>{t(`${K}.order.title`)}</Head>
      <div className="flex flex-1 flex-col px-[1.2em]">
        <span className={cn(s.come, 'flex items-center gap-[0.9em] pb-[1em]')} style={turn(0)}>
          <Photo of="bag" className="size-[4.4em] rounded-[0.8em]" />
          <span className="flex flex-col gap-[0.2em]">
            <span className="text-[1em] font-semibold leading-tight">{t('public.vitrine.page.product.bag')}</span>
            <span className="text-[0.92em] text-text-secondary">
              <Dzd value={BAG} />
            </span>
            <Ltr className="whitespace-nowrap text-[0.8em] text-text-secondary">{ORDER_NUMBER}</Ltr>
          </span>
        </span>
        {line('color', t(`${K}.order.color.value`), 1)}
        {line('quantity', 1, 2)}
        {line('address', t(`${K}.order.address.value`), 3)}
        {line('phone', <Ltr>0550 •• •• 14</Ltr>, 4)}
        <span className={cn(s.come, 'flex items-baseline justify-between border-t border-line-edge pt-[0.9em]')} style={turn(5)}>
          <span className="text-[0.92em] text-text-secondary">{t(`${K}.order.total`)}</span>
          <span className="text-[1.55em] font-bold leading-none">
            <Dzd value={COLLECTED} />
          </span>
        </span>
        <span className={cn(s.come, 'mt-[1.5em] flex items-center justify-center gap-[0.5em] rounded-[0.9em] bg-text-primary py-[0.85em] text-[0.95em] font-semibold text-ink-base')} style={turn(7)}>
          <Check className="size-[1.15em]" strokeWidth={2.8} />
          {t(`${K}.order.reserved`)}
        </span>
      </div>
    </>
  );
}

function Delivery() {
  const t = useT();
  return (
    <>
      <Head>{t(`${K}.delivery.title`)}</Head>
      <div className="flex flex-1 flex-col gap-[0.6em] px-[1.2em]">
        {COURIERS.map((c, i) => (
          <span key={c.id} className={cn(s.come, 'flex h-[4em] items-center justify-between rounded-[1em] border px-[1.1em]', i ? 'border-line-lit text-text-secondary' : 'border-text-primary bg-text-primary text-ink-base')} style={turn(i)}>
            <CourierLogo courier={c} className="h-[2.1em] w-[8.6em]" />
            <span className={cn('flex size-[1.4em] items-center justify-center rounded-full border', i ? 'border-line-lit' : 'border-ink-base bg-ink-base text-text-primary')}>{i ? null : <Check className="size-[0.95em]" strokeWidth={3} />}</span>
          </span>
        ))}
        <span className={cn(s.come, 'mt-[0.5em] flex flex-col gap-[0.75em] rounded-[1em] bg-ink-raised-high p-[1.1em]')} style={turn(5)}>
          <span className="flex items-center justify-between text-[0.92em] font-semibold">
            {t('public.vitrine.delivery.sign.label')}
            <Check className="size-[1.1em]" strokeWidth={2.8} />
          </span>
          <span className="flex h-[3.1em] items-stretch justify-between rounded-[0.3em] bg-text-primary px-[0.8em] py-[0.45em]">
            {[3, 1, 2, 1, 1, 3, 1, 2, 2, 1, 3, 1, 1, 2, 1, 3, 2, 1, 1, 2, 1, 3, 1, 2].map((w, i) => (
              <span key={i} className="bg-ink-base" style={{ width: `${w * 0.11}em` }} />
            ))}
          </span>
        </span>
        <span className={cn(s.come, 'flex flex-col gap-[0.75em] rounded-[1em] bg-ink-raised-high p-[1.1em]')} style={turn(7)}>
          <span className="text-[0.92em] font-semibold">{t('public.vitrine.delivery.sign.tracking')}</span>
          <span className="relative flex items-center justify-between">
            <span className="absolute inset-x-0 h-[0.18em] bg-line-lit" />
            <span className="absolute start-0 h-[0.18em] w-2/3 bg-text-primary" />
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className={cn('relative size-[0.9em] rounded-full border-[0.16em]', i < 3 ? 'border-text-primary bg-text-primary' : 'border-text-muted bg-ink-raised-high')} />
            ))}
          </span>
          <span className="text-[0.85em] text-text-secondary">{t('public.vitrine.delivery.sign.out')}</span>
        </span>
      </div>
    </>
  );
}

function Stock() {
  const t = useT();
  return (
    <>
      <Head>{t(`${K}.stock.title`)}</Head>
      <div className="flex flex-1 flex-col px-[1.2em]">
        {SHELVES.map(({ id }, i) => {
          const low = lowAt(id, STOCK_END);
          return (
            <span key={id} className={cn(s.come, 'flex items-center gap-[0.8em] border-t border-line-edge py-[0.75em]')} style={turn(i)}>
              <Photo of={id} className="size-[3.6em] shrink-0 rounded-[0.7em]" />
              <span className="flex min-w-0 flex-1 flex-col items-start gap-[0.3em]">
                <span className="w-full truncate text-[0.95em] font-semibold leading-tight">{t(`public.vitrine.page.product.${id}`)}</span>
                {low ? <span className="rounded-full bg-text-primary px-[0.7em] py-[0.15em] text-[0.72em] font-semibold text-ink-base">{t('public.vitrine.stock.low')}</span> : null}
              </span>
              <Ltr className="text-[1.65em] font-bold leading-none tabular-nums">{stockAt(id, STOCK_END)}</Ltr>
            </span>
          );
        })}
        <span className={cn(s.come, 'mt-[0.9em] flex items-center justify-between rounded-[1em] bg-ink-raised-high px-[1.1em] py-[0.95em]')} style={turn(5)}>
          <span className="text-[0.92em] text-text-secondary">{t('public.vitrine.stock.cash')}</span>
          <span className="text-[1.15em] font-bold leading-none">
            <Dzd value={cashAt(STOCK_END)} />
          </span>
        </span>
      </div>
    </>
  );
}

function Figures() {
  const t = useT();
  const days = t(`${K}.stats.days`).split(' ');
  const most = Math.max(...WEEK);
  return (
    <>
      <Head>{t(`${K}.stats.title`)}</Head>
      <div className="flex flex-1 flex-col px-[1.2em]">
        <span className={cn(s.come, 'flex items-baseline gap-[0.6em]')} style={turn(0)}>
          <span className="text-[3.5em] font-bold leading-none tracking-[-0.04em] tabular-nums">{FIGURES.orders}</span>
          <span className="text-[1em] text-text-secondary">{t(`${K}.stats.orders`)}</span>
        </span>
        <span dir="ltr" className="flex h-[9.4em] items-end justify-between pt-[1.1em]">
          {WEEK.map((n, i) => (
            <span key={i} className="flex w-[1.55em] flex-col items-center gap-[0.4em]">
              <span className={cn(s.grow, 'w-full rounded-t-[0.25em]', n === most ? 'bg-text-primary' : 'bg-text-muted')} style={{ height: `${(n / most) * 6.6}em`, ...turn(i) }} />
              <span className="text-[0.75em] leading-none text-text-secondary">{days[i]}</span>
            </span>
          ))}
        </span>
        <span className="mt-[1em] flex flex-col">
          {(['replies', 'delivered', 'revenue'] as const).map((k, i) => (
            <span key={k} className={cn(s.come, 'flex items-center justify-between border-t border-line-edge py-[0.75em] text-[0.95em]')} style={turn(3 + i)}>
              <span className="text-text-secondary">{t(`${K}.stats.${k}`)}</span>
              <span className="font-semibold">{k === 'revenue' ? <Dzd value={FIGURES.revenue} /> : <Ltr>{formatNumber(FIGURES[k])}</Ltr>}</span>
            </span>
          ))}
        </span>
        <span className={cn(s.come, 'mt-[0.8em] flex items-center justify-center gap-[0.5em] rounded-[0.9em] border border-line-lit py-[0.8em] text-[0.92em] font-medium')} style={turn(7)}>
          <Download className="size-[1.1em]" />
          {t(`${K}.stats.export`)}
        </span>
      </div>
    </>
  );
}

/** The locked phone; without `on` its notifications have not arrived yet. */
export function Lock({ minutes = hourOf(5), empty }: { minutes?: number; empty?: boolean }) {
  const t = useT();
  return (
    <div className="flex flex-1 flex-col px-[0.8em] pt-[2.4em]">
      <Ltr className="pb-[1.5em] text-center text-[4.4em] font-semibold leading-none tracking-[-0.03em] tabular-nums [padding-block-end:0.42em]">{clock(minutes).join(':')}</Ltr>
      {empty ? null : (
        <span className="flex flex-col gap-[0.6em] text-[0.95em]">
          <Notice title={t(`${K}.order.title`)} className={s.come} style={turn(1)}>
            <Ltr>{`CMD-1058 · ${formatNumber(4900)} DA`}</Ltr>
          </Notice>
          <SaleNotice className={s.come} style={turn(3)} />
          <Notice title={t('public.vitrine.stock.low')} className={s.come} style={turn(5)}>
            {t('public.vitrine.page.product.perfume')} · {t('public.vitrine.stock.left', { count: '3' })}
          </Notice>
          <Notice title={t(`${K}.lock.message`)} className={s.come} style={turn(7)}>
            {t(`${K}.chat.name`)}
          </Notice>
        </span>
      )}
    </div>
  );
}

export const SCREENS = [Messages, Order, Delivery, Stock, Figures, Lock] as const;
