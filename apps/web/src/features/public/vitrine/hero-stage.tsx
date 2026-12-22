'use client';
// Vitrine hero scene (15-vitrine §2), one frame in three parts: the customer's chat, what Djaber does with it, and the
// order sheet the merchant gets, which fills in while the customer writes. Two examples (Messenger, Instagram) that loop;
// the visitor can pick one or pause (WCAG 2.2.2). It plays only while it is on screen, and shows the finished order when
// the visitor asks for reduced motion. The drawing is hidden from screen readers, which get one sentence instead.
import { formatNumber } from '@djaber/shared';
import { Ltr, cn } from '@djaber/ui';
import { ArrowDown, Check, Pause, Play } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useT } from '@/lib/i18n';
import { DjaberNodes, PlatformGlyph, ProductPicture } from './glyphs';
import s from './hero.module.css';
import { ACTIONS, LAST_STEP, LINES, SCENES, STEPS, nextPosition, sheetAt, type ChatLine, type Position, type Scene, type Step } from './scenes';

const ARABIC = '[font-family:var(--font-arabic)]';
const HEAD = 'flex h-[68px] shrink-0 items-center gap-3 px-4 md:px-5';
const Dzd = ({ value }: { value: number }) => <Ltr className="whitespace-nowrap tabular-nums">{`${formatNumber(value)} DA`}</Ltr>;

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
      <div className="flex items-baseline justify-between gap-3 border-t border-line-lit pt-2 font-semibold">
        <span>{k('total')}</span>
        <span className="shrink-0 whitespace-nowrap">{k('totalPrice')}</span>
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
            mine ? 'rounded-ee-[5px] bg-text-primary text-ink-base' : 'rounded-es-[5px] bg-ink-raised-high text-text-primary',
          )}
        >
          {line.id === 'recap' ? <Recap scene={scene} /> : t(`public.hero.scene.${scene.id}.${line.id}`)}
        </div>
      </div>
    </div>
  );
}

function Chat({ scene, step, controls }: { scene: Scene; step: Step; controls: ReactNode }) {
  const t = useT();
  return (
    <div className="flex h-[440px] min-w-0 flex-col bg-ink-surface lg:h-full">
      <div className={cn(HEAD, 'justify-between border-b border-line-hairline lg:max-xl:gap-1 lg:max-xl:pe-2.5')}>
        <div aria-hidden className="min-w-0">
          <p className="truncate text-[15px] font-medium">{t(`public.hero.shop.${scene.id}`)}</p>
          <p className="truncate text-[13px] text-text-secondary">{t(`public.hero.platform.${scene.platform}`)}</p>
        </div>
        {controls}
      </div>
      <div aria-hidden className={cn('flex min-h-0 flex-1 flex-col justify-end overflow-hidden px-3.5 pb-4 [&>*]:shrink-0', step.visible > 3 && s.faded)}>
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

/** The passage from one part to the next, on their common edge: it lights up when something goes through. */
const Passage = ({ on, toSheet }: { on: boolean; toSheet?: boolean }) => (
  <span
    className={cn(
      'absolute start-1/2 top-0 z-10 flex size-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border transition-colors duration-300 rtl:translate-x-1/2',
      toSheet ? 'lg:start-0 lg:top-[68px]' : 'md:start-0 md:top-[68px]',
      on ? 'bg-text-primary text-ink-base' : 'bg-ink-base text-text-secondary',
      !on ? 'border-line-lit' : toSheet ? 'border-ink-base' : 'border-text-primary',
    )}
  >
    <ArrowDown className={cn('size-4', toSheet ? 'lg:-rotate-90 lg:rtl:rotate-90' : 'md:-rotate-90 md:rtl:rotate-90')} />
  </span>
);

function Work({ scene, step, index }: { scene: Scene; step: Step; index: number }) {
  const t = useT();
  return (
    <div aria-hidden className="relative flex min-w-0 flex-col border-t border-line-edge bg-ink-base md:border-s md:border-t-0">
      <Passage on={step.ai === 'reads'} />
      <div className={cn(HEAD, 'border-b border-line-hairline md:ps-7')}>
        <span className="relative flex size-10 shrink-0 items-center justify-center rounded-full border border-line-lit">
          {step.typing ? <span className={cn('absolute inset-0 rounded-full border border-text-primary', s.halo)} /> : null}
          <DjaberNodes className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="text-[15px] font-medium">Djaber</p>
          <p className="truncate text-[13px] text-text-secondary">{t(`public.hero.ai.${step.ai}`)}</p>
        </div>
      </div>
      <ol className="flex flex-1 flex-col px-4 pb-3 pt-5 md:pe-5 md:ps-7">
        {ACTIONS.map(({ id, at }, i) => {
          const done = index >= at;
          return (
            <li key={id} className="relative flex min-h-[60px] flex-1 gap-3.5">
              {i < ACTIONS.length - 1 ? (
                <span className="absolute bottom-0 start-[10px] top-[22px] w-px bg-line-lit">
                  <span className={cn('absolute inset-0 bg-text-primary', s.thread, !done && 'scale-y-0')} />
                </span>
              ) : null}
              <span className={cn('relative flex size-[21px] shrink-0 items-center justify-center rounded-full border transition-colors duration-300', done ? 'border-text-primary bg-text-primary text-ink-base' : 'border-line-lit bg-ink-base')}>
                {done ? <Check className="size-3" strokeWidth={3} /> : null}
              </span>
              <div className="min-w-0 text-[14.5px] leading-[21px]">
                <p className={cn('transition-colors duration-300', done ? 'font-medium text-text-primary' : 'text-text-muted')}>{t(`public.hero.act.${id}`)}</p>
                {done ? (
                  <p key={scene.id} className={cn('text-[13.5px] text-text-secondary', s.write)}>
                    {t(`public.hero.act.${id}.${scene.id}`)}
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const Blank = ({ className }: { className?: string }) => <span className={cn('block h-2.5 rounded-full bg-ink-base/10', className)} />;

function Field({ label, on, value, note, id }: { label: string; on: boolean; value: ReactNode; note: ReactNode; id: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-[13px] text-ink-base/65">{label}</span>
      {on ? (
        <span key={id} className={cn('flex flex-col', s.write)}>
          <span className="text-[15px] font-semibold leading-snug">{value}</span>
          <span className="text-[13.5px] leading-snug text-ink-base/65">{note}</span>
        </span>
      ) : (
        <span className="flex h-[39px] flex-col justify-center gap-2">
          <Blank className="w-20 max-w-full" />
          <Blank className="w-14" />
        </span>
      )}
    </div>
  );
}

const JOURNEY = ['new', 'confirmed', 'shipped', 'delivered'] as const;

/** The merchant's side: the order as a white sheet. Labels are there from the start, values are written as they are known. */
function Sheet({ scene, index }: { scene: Scene; index: number }) {
  const t = useT();
  const d = sheetAt(scene, index);
  const figures = [
    { key: 'today', value: d.today },
    { key: 'toConfirm', value: d.toConfirm },
    { key: 'stock', value: d.stock },
  ] as const;
  return (
    <div aria-hidden className="relative flex min-w-0 flex-col bg-text-primary text-ink-base md:max-lg:col-span-2">
      <Passage on={d.ordered} toSheet />
      <div className={cn(HEAD, 'justify-between border-b border-ink-base/10 lg:ps-7 xl:pe-7')}>
        <div className="min-w-0">
          <p className="truncate text-[15px] font-medium">{t('public.hero.sheet.title')}</p>
          <p className="truncate text-[13px] text-ink-base/65">{d.ordered ? <Ltr>{scene.number}</Ltr> : t('public.hero.sheet.draft')}</p>
        </div>
        {d.ordered ? <span className={cn('shrink-0 rounded-full bg-ink-base px-3.5 py-1.5 text-[13px] font-medium text-text-primary', s.count)}>{t('public.hero.sheet.new')}</span> : null}
      </div>

      <div className="flex flex-1 flex-col justify-between gap-4 px-4 pb-5 pt-4 md:px-5 lg:ps-7 xl:pe-7">
        <div className="flex h-16 items-center gap-4">
          {d.product ? <ProductPicture key={scene.id} scene={scene.id} className={cn('size-16 shrink-0 rounded-[12px]', s.count)} /> : <span className="size-16 shrink-0 rounded-[12px] bg-ink-base/5" />}
          {d.product ? (
            <div key={`${scene.id}-p`} className={cn('flex min-w-0 flex-1 items-center justify-between gap-3', s.write)}>
              <div className="min-w-0">
                <p className="text-[18px] font-semibold leading-snug">{t(`public.hero.sheet.product.${scene.id}`)}</p>
                <p className="text-[14px] text-ink-base/65">{t(`public.hero.sheet.variant.${scene.id}`)}</p>
              </div>
              <p className="shrink-0 text-[16px] font-medium">
                <Dzd value={scene.item} />
              </p>
            </div>
          ) : (
            <div className="flex flex-1 flex-col gap-2.5">
              <Blank className="w-32" />
              <Blank className="w-20" />
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-ink-base/10 pt-3.5 sm:grid-cols-3 lg:max-xl:grid-cols-2">
          <Field id={`${scene.id}-c`} label={t('public.hero.sheet.customer')} on={d.customer} value={t(`public.hero.sheet.customer.${scene.id}`)} note={<Ltr className="whitespace-nowrap">{scene.phone}</Ltr>} />
          <Field id={`${scene.id}-d`} label={t('public.hero.sheet.delivery')} on={d.delivery} value={t(`public.hero.sheet.place.${scene.id}`)} note={<Dzd value={scene.delivery} />} />
          <Field id={`${scene.id}-m`} label={t('public.hero.sheet.payment')} on={d.delivery} value={t('public.hero.sheet.cod')} note={t('public.hero.sheet.cash')} />
        </div>

        <div className="flex h-[58px] items-end justify-between gap-4 border-t border-ink-base/10">
          <span className="pb-1.5 text-[14px] text-ink-base/65">{t('public.hero.sheet.total')}</span>
          {d.total === null ? (
            <Blank className="mb-2.5 h-6 w-36" />
          ) : (
            <span key={scene.id} className={cn('text-[clamp(30px,3vw,42px)] font-semibold leading-none tracking-[-0.03em]', s.write)}>
              <Dzd value={d.total} />
            </span>
          )}
        </div>

        {/* the life of the order: it starts as « Nouvelle »; the merchant confirms, then a courier takes it */}
        <div className="grid grid-cols-[1fr_1fr_1fr_auto]">
          {JOURNEY.map((x, i) => {
            const on = i === 0 && d.ordered;
            return (
              <span key={x} className="relative flex flex-col gap-1.5 pe-1">
                <span className="flex items-center">
                  <span className={cn('size-3 shrink-0 rounded-full border-2 transition-colors duration-300', on ? 'border-ink-base bg-ink-base' : 'border-ink-base/30')} />
                  {i < JOURNEY.length - 1 ? <span className="ms-1 h-px flex-1 bg-ink-base/20" /> : null}
                </span>
                <span className={cn('text-[13px]', on ? 'font-semibold' : 'text-ink-base/65')}>{t(`public.hero.sheet.state.${x}`)}</span>
              </span>
            );
          })}
        </div>

        <div className="grid grid-cols-3 gap-3 xl:grid-cols-[auto_auto_auto] xl:justify-between xl:gap-5 border-t border-ink-base/10 pt-3.5">
          {figures.map(({ key, value }) => (
            <div key={key} className="flex min-w-0 flex-col gap-1 xl:flex-row xl:items-center xl:gap-2.5">
              <span className="text-[26px] font-semibold leading-none tabular-nums">
                <span key={`${scene.id}-${value}`} dir="ltr" className={s.count}>
                  {value}
                </span>
              </span>
              <span className="text-[13px] leading-tight text-ink-base/65">{t(`public.hero.sheet.${key}`)}</span>
            </div>
          ))}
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
    // in pixels, not in share of the height: on a phone the three parts are stacked and much taller than the screen
    const io = new IntersectionObserver(([e]) => setOnScreen(!!e?.isIntersecting), { rootMargin: '-60px 0px' });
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
  const round = 'flex size-10 lg:max-xl:size-9 items-center justify-center rounded-full transition-colors';
  const controls = (
    <div className="flex shrink-0 items-center gap-1">
      <div role="group" aria-label={t('public.hero.stage.platforms')} className="flex gap-1">
        {SCENES.map((x, i) => (
          <button
            key={x.id}
            type="button"
            aria-pressed={i === pos.scene}
            aria-label={t(`public.hero.platform.${x.platform}`)}
            title={t(`public.hero.platform.${x.platform}`)}
            onClick={() => setPos({ scene: i, step: playing ? 0 : LAST_STEP })}
            className={cn(round, i === pos.scene ? 'bg-text-primary text-ink-base' : 'text-text-secondary hover:bg-ink-raised-high hover:text-text-primary')}
            data-testid={`hero-platform-${x.platform}`}
          >
            <PlatformGlyph platform={x.platform} className="size-5" />
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => setPlaying((p) => !p)}
        aria-label={t(playing ? 'public.hero.stage.pause' : 'public.hero.stage.play')}
        title={t(playing ? 'public.hero.stage.pause' : 'public.hero.stage.play')}
        className={cn(round, 'text-text-secondary hover:bg-ink-raised-high hover:text-text-primary')}
        data-testid="hero-play"
      >
        {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4 rtl:-scale-x-100" aria-hidden />}
      </button>
    </div>
  );
  return (
    <figure ref={root} className="relative m-0 w-full" data-testid="hero-stage" data-scene={scene.id} data-step={pos.step} data-playing={playing}>
      <figcaption className="sr-only">{t('public.hero.stage.description')}</figcaption>
      <div className="grid grid-cols-1 overflow-hidden rounded-[20px] border border-line-edge md:grid-cols-2 lg:h-[540px] lg:grid-cols-[286px_246px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] xl:h-[clamp(476px,calc(100dvh-430px),560px)] xl:grid-cols-[350px_300px_minmax(0,1fr)]">
        <Chat scene={scene} step={step} controls={controls} />
        <Work scene={scene} step={step} index={pos.step} />
        <Sheet scene={scene} index={pos.step} />
      </div>
      {/* from 1024 px this line is under the facts (hero.tsx), which then fit on the first screen */}
      <p className="mt-3 text-[13px] text-text-muted lg:hidden">{t('public.hero.stage.example')}</p>
    </figure>
  );
}
