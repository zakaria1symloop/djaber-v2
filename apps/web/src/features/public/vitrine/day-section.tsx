'use client';
// Vitrine, section 6 — « Fonctionnalités » (15-vitrine §7; PUB-04): a day with Djaber. The blocks of `CmsEntry(features)`, all of them
// and word for word, pass one after the other on both sides of the merchant's phone while the visitor scrolls: each one has its
// hour and its screen. Every block stays in the page for screen readers and search engines; the clock and the phone are decoration.
import type { CmsEntryDto } from '@djaber/shared';
import { buttonClass, cn } from '@djaber/ui';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import type { Read } from '@/lib/public-fetch';
import { markdownSections } from '../logic';
import { CmsBody, PublicError } from '../shared';
import { dayAt, hourOf } from './day';
import { Lock, SCREENS } from './day-screens';
import s from './day-section.module.css';
import { Phone, clock } from './phone';

const digits = 'font-bold leading-[0.8] tracking-[-0.06em] tabular-nums';

/** The phone as it stands in this section; also what flies from the shelves to here (handover.tsx). */
export function DayPhone({ index, minutes, locked, ...rest }: { index?: number; minutes: number; locked?: boolean; 'data-link'?: string }) {
  return (
    <div className={cn(s.phone, s.crop, 'mx-auto w-max max-lg:h-full max-lg:overflow-hidden')} {...rest}>
      <Phone minutes={minutes}>
        {locked ? (
          <Lock minutes={minutes} empty />
        ) : (
          SCREENS.map((Screen, i) => (
            <div key={i} className={s.screen} data-on={i === index}>
              <Screen />
            </div>
          ))
        )}
      </Phone>
    </div>
  );
}

export function DaySection({ features }: { features: Read<CmsEntryDto | null> }) {
  const t = useT();
  const day = useRef<HTMLDivElement>(null);
  const [still, setStill] = useState(false);
  const [now, setNow] = useState({ index: 0, minutes: hourOf(0) as number });
  const entry = features.ok ? features.data : null;
  const blocks = entry ? markdownSections(entry.body).sections : [];
  const n = blocks.length;

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return setStill(true);
    const box = day.current;
    if (!box) return;
    let id = 0;
    const tick = () => {
      id = 0;
      const r = box.getBoundingClientRect();
      const next = dayAt(-r.top / (r.height - box.firstElementChild!.clientHeight), n);
      setNow((old) => (old.index === next.index && old.minutes === next.minutes ? old : next));
    };
    const wake = () => {
      id = id || requestAnimationFrame(tick);
    };
    wake();
    window.addEventListener('scroll', wake, { passive: true });
    window.addEventListener('resize', wake);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener('scroll', wake);
      window.removeEventListener('resize', wake);
    };
  }, [n]);

  const title = entry ? entry.title : t('public.landing.features.title');
  const heading = 'font-display font-bold tracking-[-0.025em] rtl:tracking-normal';
  const more = (
    <div className="flex flex-wrap justify-center gap-2.5 px-4">
      <Link href="/signup" className={buttonClass({ variant: 'primary', className: '!h-12 !px-6 !text-[15px]' })} data-testid="landing-trial-end">
        {t('public.landing.cta.trial')}
      </Link>
      <Link href="/features" className={buttonClass({ className: '!h-12 !px-6 !text-[15px]' })}>
        {t('public.landing.features.more')}
      </Link>
    </div>
  );
  if (!n)
    return (
      <section className="flex w-full flex-col items-center gap-8 px-4" aria-labelledby="vitrine-day" data-testid="vitrine-day">
        <h2 id="vitrine-day" className={cn(heading, 'text-[40px] leading-tight')}>
          {title}
        </h2>
        {features.ok ? null : <PublicError refId={features.ref} />}
        {more}
      </section>
    );
  if (still)
    return (
      <section className="mx-auto flex w-full max-w-[1120px] flex-col gap-12 px-4" aria-labelledby="vitrine-day" data-testid="vitrine-day">
        <h2 id="vitrine-day" className={cn(heading, 'text-[clamp(2.1rem,5vw,3.6rem)] leading-tight')}>
          {title}
        </h2>
        <ol className="m-0 flex list-none flex-col gap-14 p-0" data-testid="feature-blocks">
          {blocks.map((b, i) => (
            <li key={b.title} className="grid gap-6 md:grid-cols-[minmax(0,1fr)_300px] md:items-center" data-testid="feature-block" data-on="true">
              <div className="flex flex-col gap-3">
                <span aria-hidden dir="ltr" className={cn(digits, 'pb-3 text-[64px] md:text-[88px]')}>
                  {clock(hourOf(i)).join(':')}
                </span>
                <h3 className="text-[24px] font-semibold leading-tight">{b.title}</h3>
                <CmsBody body={b.body} className="flex max-w-[52ch] flex-col gap-2 [&_p]:text-[17px]" headingLevel={3} />
              </div>
              <div aria-hidden className="h-[420px] overflow-hidden">
                <DayPhone index={Math.min(i, SCREENS.length - 1)} minutes={hourOf(i)} />
              </div>
            </li>
          ))}
        </ol>
        <p className="text-center text-[13px] text-text-muted">{t('public.vitrine.example')}</p>
        {more}
      </section>
    );
  const [hour, minute] = clock(now.minutes);
  return (
    <section className="flex w-full flex-col gap-10" aria-labelledby="vitrine-day" data-testid="vitrine-day">
      <div ref={day} className={s.day} style={{ '--blocks': n } as CSSProperties} data-testid="day" data-block={now.index} data-time={`${hour}:${minute}`}>
        <div className={cn(s.stage, 'flex flex-col px-4 pt-[84px] md:px-12 lg:pt-[72px]')}>
          <h2 id="vitrine-day" className={cn(heading, s.title, 'z-[2] text-[26px] leading-tight max-lg:text-center lg:absolute lg:start-12 lg:top-[108px] lg:text-[clamp(1.9rem,2.7vw,2.7rem)] xl:start-[max(48px,calc((100vw-1248px)/2))]')}>
            {title}
          </h2>
          <div aria-hidden dir="ltr" className={cn(digits, 'flex justify-center gap-[0.12em] pb-4 pt-5 text-[clamp(84px,27vw,190px)] lg:absolute lg:inset-x-0 lg:top-[36%] lg:grid lg:grid-cols-2 lg:gap-0 lg:p-0 lg:text-[clamp(200px,24vw,430px)] [@media(max-height:700px)]:max-lg:hidden')}>
            <span className="lg:pe-[calc(var(--em)*10.2)] lg:text-end">{hour}</span>
            <span className="lg:hidden">:</span>
            <span className="lg:ps-[calc(var(--em)*9.6)]">{minute}</span>
          </div>
          <div aria-hidden className={cn(s.middle, 'relative z-[1] flex min-h-0 flex-1 flex-col max-lg:pt-3 lg:justify-center')}>
            <DayPhone index={Math.min(now.index, SCREENS.length - 1)} minutes={now.minutes} data-link="day-phone" />
          </div>
          <ol className={cn(s.texts, 'relative m-0 h-[188px] shrink-0 list-none p-0 sm:h-[150px] lg:absolute lg:inset-x-0 lg:bottom-[9svh] lg:mx-auto lg:h-[170px] lg:max-w-[1344px] lg:px-12')} data-testid="feature-blocks">
            {blocks.map((b, i) => (
              <li key={b.title} className={cn(s.block, 'absolute inset-0 flex flex-col gap-2 max-lg:mx-auto max-lg:max-w-[560px] max-lg:text-center lg:inset-x-12 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-[calc(var(--em)*21)]')} style={{ '--off': i < now.index ? '-24px' : '24px' } as CSSProperties} data-on={i === now.index} data-testid="feature-block">
                <h3 className="text-balance text-[21px] font-semibold leading-[1.2] tracking-[-0.015em] lg:text-[clamp(1.6rem,2.15vw,2.1rem)] rtl:tracking-normal">{b.title}</h3>
                <CmsBody body={b.body} className="flex flex-col gap-2 [&_p]:text-pretty [&_p]:text-[15px] [&_p]:leading-relaxed lg:[&_p]:text-[17px]" headingLevel={3} />
              </li>
            ))}
          </ol>
        </div>
      </div>
      <div className="flex flex-col items-center gap-8">
        <p className="text-[13px] text-text-muted">{t('public.vitrine.example')}</p>
        {more}
      </div>
    </section>
  );
}
