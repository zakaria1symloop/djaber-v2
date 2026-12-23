'use client';
// The scene of the delivery section (15-vitrine §4): a departures board as wide as the page. Its first lines are the title
// of the section, the others are the orders of the shop: wilaya, delivery, amount to collect, state. Under it, a belt
// carries the parcels. The visitor puts their own wilaya on the board. Everything drawn is hidden from screen readers,
// which get the title, the text, one sentence and the answer to the chosen wilaya.
import { formatNumber } from '@djaber/shared';
import { cn } from '@djaber/ui';
import { Check, ChevronDown, TriangleAlert } from 'lucide-react';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useLocaleCode, useT } from '@/lib/i18n';
import { ARTICLE, ORDERS, SIZE, TICKS, TICK_MS, WILAYAS, boardAt, boardName, homeFee, total, visitorState, wilayaName, type State } from './board';
import s from './board.module.css';
import { Flaps, Words } from './flaps';
import { SceneButton } from './parts';
import belt from './photos/board-belt.webp';
import parcel0 from './photos/board-parcel-0.webp';
import parcel1 from './photos/board-parcel-1.webp';
import parcel2 from './photos/board-parcel-2.webp';
import { useScene } from './use-scene';

const K = 'public.vitrine.delivery';
const DURATIONS = Array.from({ length: TICKS }, () => TICK_MS);
/** The three parcels of the belt: picture, width, height and shift of the front in metres, space after it. */
const PARCELS = [
  { photo: parcel0, w: 0.8, h: 0.68, x: 0, after: 0.42 },
  { photo: parcel2, w: 0.68, h: 0.56, x: 0.03, after: 0.18 },
  { photo: parcel1, w: 0.74, h: 0.6, x: -0.02, after: 0.62 },
];
const pct = (v: number) => `${(v * 100).toFixed(2)}%`;
/** The white label of a parcel, in the picture (1.16 × 0.9 m, the front starts at 0.5 m). */
const labelOf = (p: (typeof PARCELS)[number]): CSSProperties => ({ insetInlineStart: pct((0.5 + p.x - 0.42 * p.w) / 1.16), width: pct((0.84 * p.w) / 1.16), bottom: pct((0.05 + 0.11 * p.h) / 0.9), height: pct((0.78 * p.h) / 0.9) });

const BARS = [2, 1, 1, 3, 1, 2, 1, 1, 2, 3, 1, 1, 2, 1, 3, 1, 1, 2, 2, 1, 1, 3, 1, 2];
const Barcode = () => (
  <svg viewBox="0 0 60 10" preserveAspectRatio="none" className="block h-[20%] w-full" aria-hidden>
    {BARS.map((w, i) => (
      <rect key={i} x={BARS.slice(0, i).reduce((a, b) => a + b + 1, 0)} width={w} height={10} />
    ))}
  </svg>
);

/** A name on the board: one sign per flap, or the whole word on one flap in Arabic. */
function Name({ text, cells, arabic, rattle, title }: { text: string; cells: number; arabic: boolean; rattle?: boolean; title?: boolean }) {
  if (!arabic) return <Flaps text={text} cells={cells} rattle={rattle} />;
  return (
    <Words id={`${text}${rattle ? '!' : ''}`} className={title ? 'h-[calc(var(--u)*1.8)]' : 'h-[calc(var(--u)*var(--tall))]'} face={cn('whitespace-nowrap px-[calc(var(--u)*0.4)] font-semibold', title ? 'text-[calc(var(--u)*1.3)]' : 'text-[max(15px,calc(var(--u)*0.76))]')}>
      {text}
    </Words>
  );
}
const Amount = ({ value, cells }: { value: number; cells: number }) => (
  <span dir="ltr" className="inline-flex items-center gap-[calc(var(--u)*0.2)]">
    <Flaps text={formatNumber(value).replace(/\s/g, ' ')} cells={cells} end />
    <span className="text-[calc(var(--u)*0.5)] font-medium text-text-secondary">DA</span>
  </span>
);
const Head = ({ children, className }: { children: ReactNode; className?: string }) => <span className={cn('text-[13px] text-text-secondary', className)}>{children}</span>;

const TONE: Partial<Record<State, 'white' | 'black'>> = { delivered: 'white', stuck: 'black' };
const FACE = { white: 'bg-text-primary text-ink-base', black: 'bg-ink-base ring-1 ring-inset ring-text-primary', grey: '' };
const LINE = 'grid items-center gap-x-[calc(var(--u)*0.6)] gap-y-1.5 grid-cols-[calc(var(--u)*14)_auto] @min-[640px]:grid-cols-[calc(var(--u)*14)_auto_minmax(0,1fr)] @min-[1100px]:gap-x-[calc(var(--u)*0.95)] @min-[1100px]:grid-cols-[calc(var(--u)*14)_auto_auto_minmax(0,1fr)]';

export function BoardScene() {
  const t = useT();
  const locale = useLocaleCode();
  const arabic = locale === 'ar';
  const { root, step, playing, onScreen, toggle } = useScene<HTMLDivElement>(DURATIONS);
  // the board rattles once, when it is first seen
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (onScreen) setSeen(true);
  }, [onScreen]);

  // the wilaya chosen by the visitor takes the first line until it is delivered
  const [mine, setMine] = useState<{ id: number; from: number } | null>(null);
  const [extra, setExtra] = useState(0);
  const mineState = mine ? visitorState((step - mine.from + TICKS) % TICKS) : null;
  useEffect(() => {
    if (mine && mineState === 'delivered') setExtra((x) => x + total(mine.id, ARTICLE));
    if (mine && !mineState) setMine(null);
  }, [mine, mineState]);

  const { lines, collected } = boardAt(step);
  const shown = lines.map((line, i) => (i === 0 && mine && mineState ? { wilaya: mine.id, total: total(mine.id, ARTICLE), state: mineState as State } : line));
  const money = (n: number) => `${formatNumber(n)} DA`;
  const title = (key: string) => t(`${K}.${key}`).split('|');

  return (
    <section className="w-full overflow-hidden border-b border-line-hairline pt-10 md:pt-12" aria-labelledby="vitrine-delivery" data-testid="vitrine-delivery">
      <div ref={root} className={cn(s.board, 'mx-auto w-[calc(100%-32px)] max-w-[1520px] md:w-[calc(100%-96px)]')} data-testid="delivery-stage" data-step={step} data-playing={playing}>
        <h2 id="vitrine-delivery">
          <span className="sr-only">{t(`${K}.title`)}</span>
          {(['wide', 'narrow'] as const).map((size) => (
            <span key={size} aria-hidden className={cn(s.title, 'flex-col gap-[calc(var(--u)*0.1)]', size === 'wide' ? 'hidden @min-[640px]:flex' : 'flex @min-[640px]:hidden')}>
              {title(`title.${size}`).map((line, i) =>
                arabic ? (
                  <span key={i} className="flex gap-[calc(var(--u)*0.1)]">
                    {line.split(' ').map((word) => (
                      <Name key={word} title arabic text={word} cells={0} rattle={seen} />
                    ))}
                  </span>
                ) : (
                  <Flaps key={i} text={line.toLocaleUpperCase('fr')} cells={size === 'wide' ? 20 : 14} rattle={seen} />
                ),
              )}
            </span>
          ))}
        </h2>
        <p className="max-w-[1000px] text-pretty py-4 text-[17px] leading-relaxed text-text-secondary">{t(`${K}.text`)}</p>

        <p className="sr-only">{t(`${K}.description`)}</p>
        <div aria-hidden className={cn(s.sheet, 'flex flex-col gap-3 @min-[640px]:gap-[calc(var(--u)*0.16)]')} data-testid="delivery-board">
          <div className={cn(LINE, 'pb-1')}>
            <Head>{t(`${K}.col.wilaya`)}</Head>
            <Head className="w-[calc(var(--u)*6.1)]">{t(`${K}.col.fee`)}</Head>
            <Head className="hidden w-[calc(var(--u)*7.1)] @min-[1100px]:block">{t(`${K}.col.total`)}</Head>
            <Head className="hidden @min-[640px]:block">{t(`${K}.col.state`)}</Head>
          </div>
          {shown.map((line, i) => (
            <div key={i} className={LINE} data-line={i} data-state={line.state}>
              <Name text={arabic ? wilayaName(line.wilaya, locale) : boardName(line.wilaya)} cells={SIZE.name} arabic={arabic} />
              <span className="w-[calc(var(--u)*6.1)]">
                <Amount value={homeFee(line.wilaya)} cells={SIZE.fee} />
              </span>
              <span className="hidden w-[calc(var(--u)*7.1)] @min-[1100px]:block">
                <Amount value={line.total} cells={SIZE.total} />
              </span>
              <Words
                id={line.state}
                className="col-span-2 h-[calc(var(--u)*1.5)] @min-[640px]:col-span-1 @min-[640px]:h-[calc(var(--u)*var(--tall))]"
                face={cn('gap-2 whitespace-nowrap px-[calc(var(--u)*0.45)] text-[max(13px,calc(var(--u)*0.6))] font-semibold uppercase tracking-[0.01em] rtl:tracking-normal', FACE[TONE[line.state] ?? 'grey'])}
                tone={TONE[line.state]}
              >
                {line.state === 'delivered' ? <Check className="size-[1.1em]" strokeWidth={3} /> : line.state === 'stuck' ? <TriangleAlert className="size-[1.1em]" /> : null}
                {t(`${K}.state.${line.state}`)}
              </Words>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-5 pb-6 pt-5 md:pb-0">
          <label className="flex min-w-0 flex-col gap-2 text-[15px] font-medium">
            {t(`${K}.choose`)}
            <span className="relative">
              <select
                value={mine?.id ?? ''}
                onChange={(e) => setMine(e.target.value ? { id: Number(e.target.value), from: step } : null)}
                className="h-12 w-[260px] max-w-full cursor-pointer appearance-none rounded-[10px] border border-line-lit bg-ink-base pe-11 ps-4 text-[16px] text-text-primary transition-colors hover:bg-ink-raised-high"
                data-testid="delivery-wilaya"
              >
                <option value="">{t(`${K}.choose.none`)}</option>
                {WILAYAS.map(([id]) => (
                  <option key={id} value={id}>
                    {String(id).padStart(2, '0')} {wilayaName(id, locale)}
                  </option>
                ))}
              </select>
              <ChevronDown aria-hidden className="pointer-events-none absolute end-4 top-4 size-4 text-text-secondary" />
            </span>
          </label>
          <p aria-live="polite" className="sr-only">
            {mine ? t(`${K}.chosen`, { name: wilayaName(mine.id, locale), fee: money(homeFee(mine.id)), total: money(total(mine.id, ARTICLE)) }) : ''}
          </p>
          <div className="flex items-end gap-4">
            <div aria-hidden className={cn(s.sheet, 'flex flex-col gap-2 text-[15px] font-medium [--u:clamp(20px,2.6cqi,36px)]')} data-testid="delivery-collected" data-value={collected + extra}>
              {t(`${K}.collected`)}
              <Amount value={collected + extra} cells={SIZE.collected} />
            </div>
            <SceneButton playing={playing} onClick={toggle} testid="delivery-play" className="mb-0.5 motion-reduce:hidden" />
          </div>
        </div>
      </div>

      <div aria-hidden className={s.belt} data-testid="delivery-belt">
        <div className={s.rail} style={{ backgroundImage: `url(${belt.src})` }} />
        <div className={s.track} data-still={!(playing && onScreen)} style={{ '--n': ORDERS.length } as CSSProperties}>
          {[...ORDERS, ...ORDERS].map((o, i) => {
            const p = PARCELS[(i % ORDERS.length) % PARCELS.length]!;
            return (
              <div key={i} className={s.parcel} style={{ '--after': p.after } as CSSProperties}>
                <img src={p.photo.src} alt="" width={p.photo.width} height={p.photo.height} loading="lazy" decoding="async" draggable={false} />
                <span className={s.label} style={labelOf(p)}>
                  <span className="text-[calc(var(--m)*0.2)] font-bold leading-[0.9] max-md:text-[calc(var(--m)*0.26)] tracking-[-0.04em]">{String(o.wilaya).padStart(2, '0')}</span>
                  <span className="truncate text-[calc(var(--m)*0.07)] max-md:hidden font-semibold leading-tight">{wilayaName(o.wilaya, locale)}</span>
                  <Barcode />
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <p className="py-4 text-center text-[13px] text-text-secondary">{t('public.vitrine.example')}</p>
    </section>
  );
}
