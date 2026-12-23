'use client';
// Vitrine, section 3 — « Un vendeur IA pour votre page, à partir de 0 DA » (15-vitrine §5; PUB-02, PUB-04): a hanging shop sign. The
// title is written on the first board, each plan of `GET /plans` is a board hung under it (same lines, prices and links as /pricing).
// The sale of the delivery section arrives on top of it and the sign swings a little while the visitor scrolls.
import { formatNumber } from '@djaber/shared';
import { Ltr, buttonClass, cn } from '@djaber/ui';
import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import type { Read } from '@/lib/public-fetch';
import { cardPrice, planLines, type PublicPlan } from '../logic';
import { PlanAction } from '../pricing-cards';
import { PublicError } from '../shared';
import { SaleNotice } from './phone';
import s from './price-section.module.css';
import { atRest, still, swing, tap } from './swing';

function useSwing() {
  const sign = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = sign.current!;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const boards = [...root.querySelectorAll<HTMLElement>('[data-board]')];
    let state = still(boards.length);
    let id = 0;
    let last = 0;
    let y = window.scrollY;
    let speed = 0;
    let seen = false;
    const tick = (now: number) => {
      id = 0;
      const dt = Math.min(0.03, last ? (now - last) / 1000 : 0.016);
      last = now;
      speed += ((window.scrollY - y) / dt - speed) * 0.25;
      y = window.scrollY;
      state = swing(state, speed, dt);
      const rest = Math.abs(speed) < 4 && atRest(state);
      if (rest) state = still(boards.length);
      // a board hangs from the bottom of the one above, which has moved forward or backward
      const gap = parseFloat(getComputedStyle(root).getPropertyValue('--gap'));
      let out = 0;
      let up = 0;
      boards.forEach((el, i) => {
        const { angle } = state[i]!;
        el.style.setProperty('--turn', (-angle).toFixed(2));
        el.style.setProperty('--out', out.toFixed(1));
        el.style.setProperty('--shade', (Math.abs(angle) / 55).toFixed(3));
        el.style.setProperty('--up', up.toFixed(1));
        const a = (angle * Math.PI) / 180;
        out -= Math.sin(a) * (el.offsetHeight + gap);
        up -= (1 - Math.cos(a)) * (el.offsetHeight + gap);
      });
      if (rest) last = 0;
      else id = requestAnimationFrame(tick);
    };
    const wake = () => {
      if (seen && !id) id = requestAnimationFrame(tick);
    };
    const near = new IntersectionObserver(([e]) => {
      seen = !!e?.isIntersecting;
      y = window.scrollY;
      wake();
    });
    const landed = () => {
      state = tap(state);
      wake();
    };
    near.observe(root);
    root.addEventListener('landed', landed);
    window.addEventListener('scroll', wake, { passive: true });
    return () => {
      cancelAnimationFrame(id);
      near.disconnect();
      root.removeEventListener('landed', landed);
      window.removeEventListener('scroll', wake);
    };
  }, []);
  return sign;
}

/** The two cords that hold a board, and its eyelets (at the bottom too when another board hangs under it). */
const Hang = ({ last }: { last?: boolean }) => (
  <span aria-hidden className="contents">
    <span className={s.cord} />
    <span className={s.cord} />
    <i className={cn(s.eye, 'top-[7px]')} />
    <i className={cn(s.eye, 'top-[7px]')} />
    {last ? null : (
      <>
        <i className={cn(s.eye, 'bottom-[7px]')} />
        <i className={cn(s.eye, 'bottom-[7px]')} />
      </>
    )}
  </span>
);

/** The title of the section with its price written very large: « … à partir de » / « 0 DA ». */
function Title({ price }: { price: number }) {
  const t = useT();
  const [, before, amount, after] = /^(.*?)(§\s*\S+)(.*)$/.exec(t('public.landing.pricing.title', { price: '§' })) ?? [];
  const size = 'font-display font-bold leading-[1.06] tracking-[-0.03em] rtl:leading-[1.3] rtl:tracking-normal';
  if (!amount) return <h2 id="vitrine-prices" className={cn(size, 'text-[clamp(1.75rem,4vw,3.4rem)]')}>{t('public.landing.pricing.title', { price: formatNumber(price) })}</h2>;
  return (
    <h2 id="vitrine-prices" className={cn(size, 'flex flex-col gap-1 text-[clamp(1.65rem,calc(0.9rem+2.7vw),3.35rem)] lg:flex-row lg:items-end lg:justify-between lg:gap-10')}>
      <span className="max-w-[15em] text-balance">{before!.trim()} </span>
      <span className="shrink-0 whitespace-nowrap font-sans text-[clamp(5rem,24vw,8rem)] leading-[0.86] tracking-[-0.06em] lg:text-[clamp(8rem,14vw,12.4rem)] rtl:leading-[1.1]">
        <Ltr>{amount.replace('§', formatNumber(price))}</Ltr>
        {after}
      </span>
    </h2>
  );
}

function PlanBoard({ plan, last, children }: { plan: PublicPlan; last: boolean; children: ReactNode }) {
  const t = useT();
  const light = plan.isFeatured;
  const soft = light ? 'text-ink-base/70' : 'text-text-secondary';
  const both = t('public.pricing.feature.channels.both');
  return (
    <li
      className={cn(s.board, 'grid gap-x-10 gap-y-6 rounded-[18px] border px-6 pb-9 pt-10 md:grid-cols-[300px_minmax(0,1fr)] md:px-12 lg:grid-cols-[340px_minmax(0,1fr)_190px] lg:items-center lg:py-11 xl:grid-cols-[312px_minmax(0,1fr)_184px]', light ? 'border-text-primary bg-text-primary text-ink-base' : 'border-line-edge bg-ink-raised')}
      data-board
      data-testid="pricing-plan"
      data-plan={plan.slug}
      data-featured={light ? 'true' : undefined}
    >
      <Hang last={last} />
      <div className="flex flex-col">
        <h3 className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[26px] font-semibold leading-tight tracking-[-0.015em] rtl:tracking-normal">
          {plan.name}
          {light ? <span className="rounded-full bg-ink-base px-3 py-1 text-[13px] font-medium tracking-normal text-text-primary">{t('public.pricing.badge.featured')}</span> : null}
        </h3>
        {plan.description ? <p className={cn('pt-1 text-pretty text-[15px] leading-snug', soft)}>{plan.description}</p> : null}
        <p className="flex items-baseline gap-2.5 pt-3">
        <Ltr className="text-[72px] font-bold leading-none tracking-[-0.06em] tabular-nums xl:text-[82px]">{formatNumber(cardPrice(plan, 'monthly'))}</Ltr>
        <span className={cn('whitespace-nowrap text-[16px]', soft)}>{t('public.pricing.unit.monthly')}</span>
        </p>
      </div>
      <ul className={cn('m-0 list-none gap-x-6 p-0 text-[15px] leading-snug max-md:border-t max-md:pt-5 xl:columns-2', light ? 'border-ink-base/15' : 'border-line-edge')}>
        {planLines(plan, t, formatNumber).map((line) => (
          <li key={line} className="break-inside-avoid py-[5px]" data-link={line === both ? 'channels' : undefined}>
            {line}
          </li>
        ))}
      </ul>
      {children}
    </li>
  );
}

export function PriceSection({ plans }: { plans: Read<PublicPlan[]> }) {
  const t = useT();
  const sign = useSwing();
  const list = plans.ok ? plans.data : [];
  const price = list.length ? Math.min(...list.map((p) => p.priceMonthly)) : 0;
  return (
    <section className="w-full overflow-x-clip" aria-labelledby="vitrine-prices" data-testid="vitrine-prices">
      <div className="mx-auto flex w-full max-w-[1344px] flex-col items-center px-4 md:px-12">
        <div aria-hidden className="relative z-[2] flex h-[108px] items-start justify-center md:h-[132px]">
          <SaleNotice className="w-max text-[16px] md:text-[18px]" data-link="sale" />
        </div>
        <div ref={sign} className={cn(s.sign, 'w-full')}>
          <div className={cn(s.board, s.top, 'flex flex-col gap-5 rounded-[18px] bg-text-primary px-6 pb-9 pt-10 text-ink-base md:px-12 md:pb-10 md:pt-12')} data-board>
            <Hang />
            <Title price={price} />
            <p className="text-pretty text-[15px] leading-relaxed text-ink-base/70 md:text-[17px]">{t('public.pricing.sub')}</p>
          </div>
          {!plans.ok ? (
            <div className="flex justify-center pt-8">
              <PublicError refId={plans.ref} />
            </div>
          ) : list.length ? (
            <ul className={cn(s.list, 'm-0 list-none p-0')} data-testid="pricing-cards" data-cycle="monthly">
              {list.map((p, i) => (
                <PlanBoard key={p.id} plan={p} last={i === list.length - 1}>
                  <PlanAction plan={p} cycle="monthly" className={cn('w-full !h-12 !text-[15px] md:max-lg:col-span-2', p.isFeatured && '!bg-ink-base !text-text-primary')} />
                </PlanBoard>
              ))}
            </ul>
          ) : (
            <p className="pt-8 text-center text-[15px] text-text-muted">{t('public.pricing.empty')}</p>
          )}
        </div>
        <Link href="/pricing" className={buttonClass({ className: 'mt-12 !h-12 !px-6 !text-[15px]' })}>
          {t('public.landing.pricing.cta')}
        </Link>
      </div>
    </section>
  );
}
