'use client';
// Vitrine, section 5 — « Un stock toujours juste » (15-vitrine §6; CAT-05, CAT-09, GDS-06, GDS-07, GDS-08): a wall of shelves, the title
// stands in one of its compartments. An order, a counter sale and a purchase change what is on the shelves, the labels and the list
// of movements on the merchant's phone. The drawing is hidden from screen readers, which get one sentence.
import { Ltr, cn } from '@djaber/ui';
import { BellRing, PackagePlus, ShoppingBag, Store } from 'lucide-react';
import type { CSSProperties } from 'react';
import { useT } from '@/lib/i18n';
import { Dzd, SceneButton } from './parts';
import { Phone } from './phone';
import bag from './photos/shelf-bag.webp';
import bay from './photos/shelf-bay.webp';
import cream from './photos/shelf-cream.webp';
import lipstick from './photos/shelf-lipstick.webp';
import perfume from './photos/shelf-perfume.webp';
import tall from './photos/shelf-tall.webp';
import { SHELVES, STOCK_STEPS, cashAt, lowAt, movesAt, placesOf, stockAt, type Move, type ShelfId } from './stock';
import s from './stock-section.module.css';
import { useScene } from './use-scene';

const K = 'public.vitrine.stock';
const row = (n: number, first: number, last: number) => Array.from({ length: n }, (_, i) => first + ((last - first) / (n - 1)) * i);
/**
 * How the products stand: the photo, its width (% of the shelf), the share of the photo that is under the ground, the places from
 * one side to the other (%), and for the jars how much higher the second row stands (share of the photo).
 */
const STAND: Record<ShelfId, { photo: { src: string; width: number; height: number }; width: number; foot: number; at: number[]; up?: number }> = {
  bag: { photo: bag, width: 50, foot: 14, at: row(3, 19, 81) },
  perfume: { photo: perfume, width: 37, foot: 11.9, at: row(5, 14, 86) },
  cream: { photo: cream, width: 33, foot: 21.7, at: row(4, 14.5, 85.5), up: 61 },
  lipstick: { photo: lipstick, width: 27, foot: 14.3, at: row(9, 8.5, 91.5) },
};
const ICONS = { order: ShoppingBag, counter: Store, alert: BellRing, purchase: PackagePlus };

function Shelf({ id, step }: { id: ShelfId; step: number }) {
  const t = useT();
  const { photo, width, foot, at, up = 0 } = STAND[id];
  const stock = stockAt(id, step);
  const low = lowAt(id, step);
  return (
    <div className="flex h-full min-w-0 flex-col" data-shelf={id} data-stock={stock} data-low={low}>
      <div className={cn(s.bay, 'aspect-[1.3] flex-1 overflow-hidden md:aspect-[1.45]')} style={{ backgroundImage: `url(${bay.src})` }}>
        {Array.from({ length: placesOf(id) }, (_, i) => (
          <img
            key={i}
            src={photo.src}
            alt=""
            width={photo.width}
            height={photo.height}
            loading="lazy"
            decoding="async"
            draggable={false}
            className={s.item}
            style={{ width: `${width}%`, left: `${at[i % at.length]}%`, '--foot': `${foot - Math.floor(i / at.length) * up}%`, '--i': i % at.length } as CSSProperties}
            data-here={i < stock}
            data-link={id === 'perfume' && i === 0 ? 'shelf' : undefined}
          />
        ))}
      </div>
      <div className="flex h-[52px] items-center justify-center bg-[#1f1f1f] px-2 md:h-[60px] md:px-4">
        <span key={String(low)} className={cn('flex h-9 min-w-0 flex-1 items-center justify-between gap-2 rounded-[5px] px-2.5 md:h-10 md:px-3.5', low ? cn(s.low, 'bg-ink-base text-text-primary') : 'bg-text-primary text-ink-base')}>
          <span className={cn('truncate text-[12.5px] font-medium md:text-[15px]', low && 'max-xl:hidden')}>{t(`public.vitrine.page.product.${id}`)}</span>
          {low ? <span className="me-auto shrink-0 whitespace-nowrap rounded-full bg-text-primary px-2 py-[3px] text-[11.5px] font-semibold leading-none text-ink-base md:text-[12.5px]">{t(`${K}.low`)}</span> : null}
          <Ltr key={stock} className={cn(s.count, 'shrink-0 text-[21px] font-bold leading-none tabular-nums md:text-[25px]')}>
            {stock}
          </Ltr>
        </span>
      </div>
    </div>
  );
}

function MoveRow({ move, step }: { move: Move; step: number }) {
  const t = useT();
  const Icon = ICONS[move.id];
  return (
    <li className={cn(s.move, 'flex items-center gap-[0.7em] border-b border-line-hairline py-[0.72em]')}>
      <span className={cn('flex size-[2.35em] shrink-0 items-center justify-center rounded-[0.6em]', move.id === 'alert' ? 'bg-text-primary text-ink-base' : 'bg-ink-raised-high')}>
        <Icon className="size-[1.15em]" strokeWidth={1.9} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[0.92em] font-semibold leading-tight">{t(`${K}.move.${move.id}`)}</span>
        <span className="truncate text-[0.8em] leading-snug text-text-secondary">{t(`public.vitrine.page.product.${move.product}`)}</span>
      </span>
      <span className="shrink-0 text-[0.95em] font-semibold tabular-nums">
        {move.id === 'alert' ? t(`${K}.left`, { count: String(stockAt(move.product, step)) }) : <Ltr>{`${move.quantity > 0 ? '+' : '−'}${Math.abs(move.quantity)}`}</Ltr>}
      </span>
    </li>
  );
}

/** The shelves go on in the dark on both sides of the page. */
const Beyond = ({ side }: { side: string }) => (
  <div aria-hidden className={cn('absolute inset-y-0 hidden w-[50vw] flex-col gap-[10px] opacity-30 md:flex', side)}>
    {[0, 1].map((i) => (
      <span key={i} className="flex min-h-0 flex-1 flex-col">
        <span className="min-h-0 flex-1 bg-[length:auto_100%] bg-repeat-x" style={{ backgroundImage: `url(${bay.src})` }} />
        <span className="h-[60px] bg-[#1f1f1f]" />
      </span>
    ))}
  </div>
);

export function StockSection() {
  const t = useT();
  const { root, step, playing, toggle } = useScene<HTMLElement>(STOCK_STEPS);
  const [one, two, three, four] = SHELVES;
  return (
    <section className="w-full overflow-x-clip" aria-labelledby="vitrine-stock" data-testid="vitrine-stock">
      <div className="mx-auto w-full max-w-[1344px] md:px-12">
        <figure ref={root} className="relative m-0" data-testid="stock-stage" data-step={step} data-playing={playing}>
          <figcaption className="sr-only">{t(`${K}.description`)}</figcaption>
          <Beyond side="end-full me-[10px]" />
          <Beyond side="start-full ms-[10px]" />
          <div className="relative grid grid-cols-2 gap-[6px] md:grid-cols-6 md:gap-[10px] lg:grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,1.04fr)] lg:grid-rows-[1fr_1fr]">
            <div className="col-span-2 flex flex-col md:col-span-4 lg:col-span-2">
              <div className="flex flex-1 flex-col justify-end gap-3 bg-ink-raised px-5 pb-6 pt-10 md:px-9 md:pb-7 md:pt-8">
                <p className="max-w-[44ch] text-pretty text-[16px] leading-relaxed text-text-secondary md:order-first md:mb-auto md:text-[17px]">{t(`${K}.text`)}</p>
                <h2 id="vitrine-stock" className="order-first text-balance font-display text-[clamp(2.1rem,9.4vw,3rem)] font-bold leading-[1.02] tracking-[-0.03em] md:order-none lg:text-[clamp(2.4rem,3.95vw,3.6rem)] rtl:leading-[1.25] rtl:tracking-normal">
                  {t(`${K}.title`)}
                </h2>
              </div>
              <div aria-hidden className="h-[14px] bg-[#1f1f1f] md:h-[60px]" />
            </div>
            <div aria-hidden className="md:col-span-2 lg:col-span-1">
              <Shelf id={one!.id} step={step} />
            </div>
            <div aria-hidden className="contents">
              <div className="col-span-1 md:col-span-2 lg:col-span-1 lg:row-start-2">
                <Shelf id={two!.id} step={step} />
              </div>
              <div className="col-span-1 md:col-span-2 lg:col-span-1 lg:row-start-2">
                <Shelf id={three!.id} step={step} />
              </div>
              <div className="col-span-1 md:col-span-2 lg:col-span-1 lg:row-start-2">
                <Shelf id={four!.id} step={step} />
              </div>
              <div className={cn(s.bay, 'col-span-2 flex items-end justify-center pb-3 pt-6 md:col-span-6 lg:col-span-1 lg:col-start-4 lg:row-span-2 lg:row-start-1 lg:items-center lg:p-0')} style={{ backgroundImage: `url(${tall.src})` }}>
                <Phone minutes={16 * 60 + 5 + step * 7} className="text-[14.5px] lg:text-[min(13.9px,calc(0.92vw+1.5px))]" data-link="stock-phone">
                  <div className="flex items-end justify-between gap-3 px-[1.1em] pb-[0.8em] pt-[0.7em]">
                    <span className="text-[1.3em] font-bold leading-none tracking-[-0.01em] rtl:tracking-normal">{t(`${K}.journal`)}</span>
                  </div>
                  <div className="mx-[1.1em] flex items-center justify-between rounded-[0.8em] bg-ink-raised-high px-[0.9em] py-[0.75em]">
                    <span className="text-[0.88em] text-text-secondary">{t(`${K}.cash`)}</span>
                    <span key={cashAt(step)} className={cn(s.count, 'text-[1.15em] font-bold leading-none')}>
                      <Dzd value={cashAt(step)} />
                    </span>
                  </div>
                  <ul className="m-0 flex list-none flex-col px-[1.1em] pt-[0.5em]">
                    {movesAt(step).map((m) => (
                      <MoveRow key={m.key} move={m} step={step} />
                    ))}
                  </ul>
                </Phone>
              </div>
            </div>
          </div>
        </figure>
        <div className="flex min-h-10 items-center justify-between gap-4 pt-4 max-md:px-4">
          <p className="text-[13px] text-text-muted">{t('public.vitrine.example')}</p>
          <SceneButton playing={playing} onClick={toggle} testid="stock-play" className="motion-reduce:hidden" />
        </div>
      </div>
    </section>
  );
}

// used by the picture of the features section, which shows the same stock at the end of the day
export const STOCK_END = STOCK_STEPS.length - 1;
