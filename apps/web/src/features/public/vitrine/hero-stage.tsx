'use client';
// Vitrine hero scene (15-vitrine §2): a customer's chat, the Djaber mark, the merchant's dashboard. The order taken in
// the chat travels through the mark and appears in the dashboard. Two examples (Messenger, Instagram) that loop; the
// visitor can pick one or pause (WCAG 2.2.2). It plays only while it is on screen, and shows the finished order when the
// visitor asks for reduced motion. The drawing is hidden from screen readers, which get one sentence instead.
import { formatNumber } from '@djaber/shared';
import { Ltr, StatusPill, cn } from '@djaber/ui';
import { ChartColumn, House, MessageCircle, Package, Pause, Play, ShoppingBag, Sparkles, Truck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { DjaberNodes, PlatformGlyph, ProductPicture } from './glyphs';
import s from './hero.module.css';
import { LAST_STEP, LINES, SCENES, STEPS, dashboardAt, nextPosition, type ChatLine, type Position, type Scene, type Step } from './scenes';

const ARABIC = '[font-family:var(--font-arabic)]';
const CUSTOMER = {
  messenger: 'bg-accent-inbound',
  instagram: 'bg-[linear-gradient(120deg,var(--accent-orders),var(--accent-alert)_55%,var(--accent-clients))]',
} as const;

function Recap({ scene }: { scene: Scene }) {
  const t = useT();
  const k = (x: string) => t(`public.hero.scene.${scene.id}.recap.${x}`);
  return (
    <div className="flex w-[17rem] max-w-full flex-col gap-2">
      {(['item', 'delivery'] as const).map((r) => (
        <div key={r} className="flex items-baseline justify-between gap-3 text-text-secondary">
          <span>{k(r)}</span>
          <span className="shrink-0 whitespace-nowrap">{k(`${r}Price`)}</span>
        </div>
      ))}
      <div className="flex items-baseline justify-between gap-3 border-t border-line-lit pt-2 font-medium">
        <span>{k('total')}</span>
        <span className="shrink-0 whitespace-nowrap text-accent-money">{k('totalPrice')}</span>
      </div>
      <p>{k('ask')}</p>
    </div>
  );
}

function Line({ line, scene }: { line: ChatLine; scene: Scene }) {
  const t = useT();
  const mine = line.from === 'customer';
  return (
    <div className={s.arrive}>
      <div className={cn('flex flex-col gap-1.5 pt-2.5', mine ? 'items-end' : 'items-start')}>
        {line.photo ? <ProductPicture scene={scene.id} className="size-[92px] rounded-[16px]" /> : null}
        <div
          lang={scene.lang}
          dir={scene.lang === 'ar' ? 'rtl' : 'ltr'}
          className={cn(
            'max-w-[86%] rounded-[18px] px-3.5 py-2 text-[14.5px] leading-snug',
            scene.lang === 'ar' ? ARABIC : '[font-family:var(--f-geist),system-ui,sans-serif]',
            mine ? cn('rounded-ee-[5px] text-black', CUSTOMER[scene.platform]) : 'rounded-es-[5px] bg-ink-raised-high text-text-primary',
          )}
        >
          {line.id === 'recap' ? <Recap scene={scene} /> : t(`public.hero.scene.${scene.id}.${line.id}`)}
        </div>
      </div>
    </div>
  );
}

function Chat({ scene, step }: { scene: Scene; step: Step }) {
  const t = useT();
  return (
    <div className="relative flex h-[430px] min-w-0 flex-col overflow-hidden rounded-[20px] border border-line-edge bg-ink-surface lg:h-full">
      <div className="flex items-center gap-3 border-b border-line-hairline px-4 py-3">
        <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-full text-black', CUSTOMER[scene.platform])}>
          <PlatformGlyph platform={scene.platform} className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="truncate text-[14.5px] font-medium">{t(`public.hero.shop.${scene.id}`)}</p>
          <p className="flex items-center gap-1.5 text-[12.5px] text-text-secondary">
            <span className="size-1.5 rounded-full bg-signal-live" />
            {t('public.hero.ai.answers')}
          </p>
        </div>
      </div>
      <div className={cn('flex min-h-0 flex-1 flex-col justify-end overflow-hidden px-3.5 pb-4 [&>*]:shrink-0', step.visible > 3 && s.faded)}>
        {LINES.slice(0, step.visible).map((l) => (
          <Line key={`${scene.id}-${l.id}`} line={l} scene={scene} />
        ))}
        {step.typing ? (
          <div className="flex pt-2.5">
            <span className="flex gap-1 rounded-[18px] rounded-es-[5px] bg-ink-raised-high px-4 py-3">
              {[0, 1, 2].map((i) => (
                <span key={i} className={cn('size-1.5 rounded-full bg-text-secondary', s.key)} style={{ animationDelay: `${i * 140}ms` }} />
              ))}
            </span>
          </div>
        ) : null}
        {/* takes the free space: the thread starts at the top, then sticks to the bottom once it is longer than the screen */}
        <span className="!shrink grow" />
      </div>
    </div>
  );
}

const Wire = ({ dot, back, id }: { dot: string | null; back?: boolean; id: string }) => (
  <span className="relative block h-8 w-px shrink-0 bg-line-lit lg:h-px lg:w-auto lg:flex-1">
    {dot ? <span key={id} className={cn('size-2 rounded-full', s.travel, back && s.back, dot)} /> : null}
  </span>
);

/** The Djaber mark on the line: the customer's message comes in, the answer goes back, the order goes on to the dashboard. */
function Hub({ scene, step, at }: { scene: Scene; step: Step; at: string }) {
  const t = useT();
  const incoming = step.ai === 'reads';
  const outgoing = step.ai === 'answers' || step.ai === 'done';
  const lit = step.typing || step.ordered;
  return (
    <div className="relative flex flex-col items-center lg:flex-row lg:self-stretch">
      <Wire id={`a-${at}`} dot={incoming ? CUSTOMER[scene.platform] : outgoing ? 'bg-signal-live' : null} back={outgoing} />
      <span className={cn('relative flex size-16 shrink-0 items-center justify-center rounded-full border bg-ink-base transition-colors duration-300', lit ? 'border-signal-live text-signal-live' : 'border-line-lit text-text-primary')}>
        {step.typing ? <span className={cn('absolute inset-0 rounded-full border border-signal-live', s.halo)} /> : null}
        <DjaberNodes className="size-8" />
      </span>
      <Wire id={`b-${at}`} dot={step.ordered ? 'bg-signal-live' : null} />
      <p
        className={cn(
          'absolute start-[calc(50%+3rem)] top-1/2 -translate-y-1/2 whitespace-nowrap text-[13px] transition-colors lg:start-1/2 lg:top-[calc(50%+3rem)] lg:w-32 lg:-translate-x-1/2 lg:translate-y-0 lg:whitespace-normal lg:text-center rtl:lg:translate-x-1/2',
          lit ? 'text-signal-live' : 'text-text-secondary',
        )}
      >
        {t(`public.hero.ai.${step.ai}`)}
      </p>
    </div>
  );
}

const NAV = [
  { key: 'public.hero.nav.home', icon: House },
  { key: 'public.hero.nav.inbox', icon: MessageCircle },
  { key: 'public.hero.nav.orders', icon: ShoppingBag },
  { key: 'public.hero.nav.products', icon: Package },
  { key: 'public.hero.nav.delivery', icon: Truck },
  { key: 'public.hero.nav.analytics', icon: ChartColumn },
] as const;

function Dashboard({ scene, step }: { scene: Scene; step: Step }) {
  const t = useT();
  const d = dashboardAt(scene, step);
  const tiles = [
    { key: 'today', value: d.today },
    { key: 'toConfirm', value: d.toConfirm },
    { key: 'stock', value: d.stock },
  ] as const;
  return (
    <div className="relative flex min-w-0 overflow-hidden rounded-[20px] border border-line-edge bg-ink-surface lg:h-full">
      <div className="hidden w-[188px] shrink-0 flex-col gap-1 border-e border-line-hairline p-3 xl:flex">
        <p className="truncate px-2.5 pb-3 pt-1.5 text-[13.5px] font-medium">{t(`public.hero.shop.${scene.id}`)}</p>
        {NAV.map(({ key, icon: Icon }) => (
          <span key={key} className={cn('flex items-center gap-2.5 rounded-card px-2.5 py-2 text-[13px]', key === 'public.hero.nav.orders' ? 'bg-ink-raised-high text-text-primary' : 'text-text-secondary')}>
            <Icon className="size-4 shrink-0" />
            <span className="truncate">{t(key)}</span>
          </span>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-4 p-4 md:p-5">
        <div className="flex h-9 items-center justify-between gap-3">
          <p className="ts-display-s text-[18px]">{t('public.hero.nav.orders')}</p>
          {step.ordered ? (
            <p key={scene.id} className={cn('flex min-w-0 items-center gap-2 rounded-full border border-signal-live/40 bg-signal-live/10 px-3 py-1.5 text-[12.5px] text-signal-live', s.notice)}>
              <Sparkles className="size-3.5 shrink-0" />
              <span className="truncate">{t('public.hero.dash.notice')}</span>
            </p>
          ) : null}
        </div>
        <div className="grid grid-cols-3 gap-2 md:gap-3">
          {tiles.map(({ key, value }) => (
            <div key={key} className="flex min-w-0 flex-col justify-between gap-1 rounded-card border border-line-edge bg-ink-raised px-3 py-2.5 md:px-4 md:py-3">
              <span className="text-[12px] leading-tight text-text-secondary md:text-[13px]">{t(`public.hero.dash.${key}`)}</span>
              <span className="text-[24px] font-semibold leading-none tabular-nums md:text-[30px]">
                <span key={`${scene.id}-${value}`} dir="ltr" className={cn(s.count, step.ordered && 'text-signal-live')}>
                  {value}
                </span>
              </span>
            </div>
          ))}
        </div>
        <div className="h-[196px] overflow-hidden rounded-card border border-line-edge lg:h-auto lg:min-h-0 lg:flex-1">
          {d.orders.map((o) => {
            const fresh = o.number === scene.order.number;
            return (
              <div key={o.number} className={fresh ? s.arrive : undefined}>
                <div className={cn('flex h-[49px] items-center gap-3 border-b border-line-hairline px-3 md:h-[56px] md:px-4', fresh && s.fresh)}>
                  <span className="hidden w-[84px] shrink-0 text-[13px] text-text-secondary sm:block lg:hidden xl:block">
                    <Ltr>{o.number}</Ltr>
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[13.5px]">{t(`public.hero.dash.client.${o.client}`)}</span>
                  <Ltr className="shrink-0 whitespace-nowrap text-[13.5px] font-medium tabular-nums">{formatNumber(o.total)} DA</Ltr>
                  <span className="flex w-[104px] shrink-0 justify-end">
                    <StatusPill enumKey="Order.status" value={o.status} className="!rounded-[4px] whitespace-nowrap">
                      {t(`enum.Order.status.${o.status}`)}
                    </StatusPill>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
        <div className="flex items-center gap-3 text-[13px] text-text-secondary">
          <ProductPicture scene={scene.id} className="size-9 shrink-0 rounded-card" />
          <span className="min-w-0 flex-1 truncate">{t(`public.hero.dash.product.${scene.id}`)}</span>
          <span className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-ink-raised-high md:w-40">
            <span className="block h-full rounded-full bg-accent-money transition-[width] duration-700" style={{ width: `${(d.stock / (scene.stock + 2)) * 100}%` }} />
          </span>
          <Ltr className="w-6 shrink-0 text-end font-medium tabular-nums text-text-primary">{d.stock}</Ltr>
        </div>
      </div>
    </div>
  );
}

export function HeroStage() {
  const t = useT();
  const root = useRef<HTMLElement>(null);
  const [pos, setPos] = useState<Position>({ scene: 0, step: 0 });
  const [playing, setPlaying] = useState(true);
  const [onScreen, setOnScreen] = useState(false);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setPlaying(false);
      setPos({ scene: 0, step: LAST_STEP });
    }
    const el = root.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setOnScreen(!!e?.isIntersecting), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!playing || !onScreen) return;
    const id = window.setTimeout(() => setPos(nextPosition), STEPS[pos.step]!.ms);
    return () => window.clearTimeout(id);
  }, [playing, onScreen, pos]);

  const scene = SCENES[pos.scene]!;
  const step = STEPS[pos.step]!;
  const at = `${pos.scene}-${pos.step}`;
  return (
    <figure ref={root} className="relative m-0 w-full" data-testid="hero-stage" data-scene={scene.id} data-step={pos.step} data-playing={playing}>
      <figcaption className="sr-only">{t('public.hero.stage.description')}</figcaption>
      {/* the light behind the scene takes the colour of the network, and of the live signal on the dashboard side */}
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        <span
          className={cn(
            'absolute -inset-y-24 start-[-10%] w-[60%] opacity-[0.16] blur-[90px] transition-colors duration-1000',
            scene.platform === 'messenger' ? 'bg-accent-inbound' : 'bg-accent-orders',
          )}
        />
        <span className={cn('absolute -bottom-16 end-0 top-1/3 w-1/2 bg-signal-live blur-[110px] transition-opacity duration-1000', step.ordered ? 'opacity-[0.17]' : 'opacity-[0.05]')} />
      </div>
      <div aria-hidden className="grid grid-cols-1 lg:h-[clamp(430px,calc(100dvh-442px),540px)] lg:grid-cols-[minmax(320px,370px)_128px_minmax(0,1fr)]">
        <Chat scene={scene} step={step} />
        <Hub scene={scene} step={step} at={at} />
        <Dashboard scene={scene} step={step} />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3">
        <div role="group" aria-label={t('public.hero.stage.platforms')} className="flex gap-1 rounded-full border border-line-edge bg-ink-surface p-1">
          {SCENES.map((x, i) => (
            <button
              key={x.id}
              type="button"
              aria-pressed={i === pos.scene}
              onClick={() => setPos({ scene: i, step: playing ? 0 : LAST_STEP })}
              className={cn('flex h-9 items-center gap-2 rounded-full px-4 text-[13.5px] transition-colors', i === pos.scene ? 'bg-ink-raised-high text-text-primary' : 'text-text-secondary hover:text-text-primary')}
              data-testid={`hero-platform-${x.platform}`}
            >
              <PlatformGlyph platform={x.platform} className={cn('size-4', i === pos.scene && (x.platform === 'messenger' ? 'text-accent-inbound' : 'text-accent-orders'))} />
              {t(`public.hero.platform.${x.platform}`)}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          aria-label={t(playing ? 'public.hero.stage.pause' : 'public.hero.stage.play')}
          title={t(playing ? 'public.hero.stage.pause' : 'public.hero.stage.play')}
          className="flex size-11 items-center justify-center rounded-full border border-line-edge bg-ink-surface text-text-secondary transition-colors hover:border-line-lit hover:text-text-primary"
          data-testid="hero-play"
        >
          {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4 rtl:-scale-x-100" aria-hidden />}
        </button>
        <p className="text-[13px] text-text-muted sm:ms-auto">{t('public.hero.stage.example')}</p>
      </div>
    </figure>
  );
}
