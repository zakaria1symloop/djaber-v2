'use client';
// The scene of the delivery section (15-vitrine §4): one picture as wide as the screen. The visitor scrolls, a van takes the
// parcel from the shop in Algiers to a door in Tamanrasset, and what Djaber does is written on the signs of the road.
// The words are real text, in reading order; the pictures are decoration. No timer: nothing moves unless the visitor does.
import { cn } from '@djaber/ui';
import { Check } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useT } from '@/lib/i18n';
import { Dzd } from './parts';
import board from './photos/road-board.webp';
import ground from './photos/road-ground.webp';
import house from './photos/road-house.webp';
import mounts from './photos/road-mounts.webp';
import parcel from './photos/road-parcel.webp';
import shop from './photos/road-shop.webp';
import tall from './photos/road-tall.webp';
import vanPhoto from './photos/road-van.webp';
import warning from './photos/road-warning.webp';
import { COLLECTED, END, PARCEL, PRICES, START, STOPS, TRACKED, TRACKING, pictureAt } from './road';
import s from './road-scene.module.css';

const K = 'public.vitrine.delivery';
type Photo = { src: string; width: number; height: number };
/** In metres: size of a picture, and where it starts (x, y) from the point of the road it belongs to. */
type Size = { x: number; y: number; w: number; t: number };
const SIZE = {
  van: { x: -6.4, y: -0.75, w: 10.4, t: 3.6 },
  shop: { x: -9.604, y: -0.35, w: 15.4, t: 5.1 },
  house: { x: -9.456, y: -0.35, w: 14.8, t: 4.6 },
  board: { x: -6.598, y: -0.4, w: 9.4, t: 6.25 },
  tall: { x: -6.598, y: -0.4, w: 9.4, t: 6.75 },
  warning: { x: -6.598, y: -0.4, w: 9.4, t: 7.1 },
  parcel: { x: -1.5, y: -0.2, w: 2.5, t: 1.15 },
} satisfies Record<string, Size>;
const GROUND = { w: 16, y: -2.3, t: 5 };
const MOUNTS = { w: 24, y: 0.85, t: 4.2, speed: 0.3 };

const vars = (v: Record<string, number>) => Object.fromEntries(Object.entries(v).map(([k, n]) => [`--${k}`, n])) as CSSProperties;

function Picture({ photo }: { photo: Photo }) {
  return <img src={photo.src} alt="" width={photo.width} height={photo.height} loading="lazy" decoding="async" draggable={false} />;
}
function Thing({ photo, at, size, up = 0, className, children, ...rest }: { photo: Photo; at: number; size: Size; up?: number; className?: string; children?: ReactNode; 'data-parcel'?: string }) {
  return (
    <div className={cn(s.thing, className)} style={vars({ at, x: size.x, y: size.y + up, w: size.w, t: size.t })} {...rest}>
      <Picture photo={photo} />
      {children}
    </div>
  );
}
function Land({ photo, w, y, t, times, innerRef }: { photo: Photo; w: number; y: number; t: number; times: number; innerRef: React.Ref<HTMLDivElement> }) {
  return (
    <div ref={innerRef} aria-hidden className={s.land} style={{ ...vars({ w }), bottom: `calc((var(--base) + ${y}) * var(--m))`, height: `calc(${t} * var(--m))` }}>
      {Array.from({ length: times }, (_, i) => (
        <img key={i} src={photo.src} alt="" width={photo.width} height={photo.height} loading="lazy" decoding="async" draggable={false} />
      ))}
    </div>
  );
}

/** Words of a sign: `bottom` and `height` are those of its white part, in metres above the road. */
function Words({ bottom, height, className, children }: { bottom: number; height: number; className?: string; children: ReactNode }) {
  return (
    <div className={cn(s.words, className)} style={{ insetInlineStart: 'calc(4.52 * var(--m))', width: 'calc(4.16 * var(--m))', bottom: `calc(${(bottom + 0.4 + 0.507).toFixed(3)} * var(--m))`, height: `calc(${height} * var(--m))` }}>
      {children}
    </div>
  );
}
const size = (metres: number): CSSProperties => ({ fontSize: `calc(${metres} * var(--m))` });

export function RoadScene() {
  const t = useT();
  const section = useRef<HTMLElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const land = useRef<HTMLDivElement>(null);
  const far = useRef<HTMLDivElement>(null);
  const van = useRef<HTMLDivElement>(null);
  const [still, setStill] = useState(false);

  // all the pictures are loaded one screen before the section, so that no sign comes in without its board
  useEffect(() => {
    const near = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return;
      near.disconnect();
      frame.current?.querySelectorAll('img').forEach((img) => (img.loading = 'eager'));
    }, { rootMargin: '100% 0px' });
    near.observe(section.current!);
    return () => near.disconnect();
  }, []);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return setStill(true);
    const box = section.current!;
    const view = frame.current!;
    const dir = getComputedStyle(box).direction === 'rtl' ? -1 : 1;
    const parcels = { shop: view.querySelector<HTMLElement>('[data-parcel=shop]')!, house: view.querySelector<HTMLElement>('[data-parcel=house]')! };
    let shown = -1;
    let id = 0;
    const move = (el: HTMLElement | null, x: number, y = 0) => el && (el.style.transform = `translate3d(${(dir * x).toFixed(1)}px,${y.toFixed(1)}px,0)`);
    const draw = (progress: number) => {
      const m = van.current!.firstElementChild!.getBoundingClientRect().width / SIZE.van.w;
      const width = view.clientWidth / m;
      const p = pictureAt(progress, width);
      const start = p.camera - width / 2;
      const loop = (x: number, w: number) => ((x % w) + w) % w;
      move(world.current, -start * m);
      move(land.current, -loop(start, GROUND.w) * m);
      move(far.current, -loop(start * MOUNTS.speed, MOUNTS.w) * m);
      // the road is not perfectly flat
      move(van.current, (p.van - p.camera) * m, Math.sin(p.van * 2.3) * Math.sin(p.van * 0.9) * 0.018 * m);
      parcels.shop.style.visibility = p.atShop ? 'visible' : 'hidden';
      parcels.house.style.visibility = p.atHouse ? 'visible' : 'hidden';
      view.dataset.progress = progress.toFixed(3);
    };
    const step = () => {
      id = 0;
      const r = box.getBoundingClientRect();
      const wanted = Math.min(1, Math.max(0, (parseFloat(getComputedStyle(view).top) - r.top) / (r.height - view.clientHeight)));
      // the van follows the scroll with a little inertia; far from its place it goes there at once
      const next = shown < 0 || Math.abs(wanted - shown) > 0.4 ? wanted : shown + (wanted - shown) * 0.16;
      const done = Math.abs(wanted - next) < 0.0003;
      shown = done ? wanted : next;
      draw(shown);
      if (!done) id = requestAnimationFrame(step);
    };
    const wake = () => {
      if (!id) id = requestAnimationFrame(step);
    };
    wake();
    window.addEventListener('scroll', wake, { passive: true });
    window.addEventListener('resize', wake);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener('scroll', wake);
      window.removeEventListener('resize', wake);
    };
  }, []);

  return (
    <section ref={section} className={s.section} style={vars({ road: STOPS.house, drive: STOPS.house + START + END })} aria-labelledby="vitrine-delivery" data-testid="vitrine-delivery">
      <div ref={frame} className={s.frame} data-testid="road" data-still={still} {...(still ? { tabIndex: 0, role: 'region', 'aria-labelledby': 'vitrine-delivery' } : null)}>
        <div className={s.inner}>
          <Land innerRef={far} photo={mounts} times={still ? 4 : 3} {...MOUNTS} />
          <Land innerRef={land} photo={ground} times={still ? 6 : 4} {...GROUND} />
          <div ref={world} className={s.world}>
            <div className={s.sky} style={vars({ at: STOPS.shop, y: 5.05 })}>
              <h2 id="vitrine-delivery" className="font-display text-[clamp(1.95rem,4.3vw,calc(var(--m)*0.74))] font-bold leading-[1.1] tracking-[-0.025em] [@media(max-height:540px)]:text-[1.5rem] rtl:leading-[1.3] rtl:tracking-normal">
                {t(`${K}.title`)}
              </h2>
              <p className="mx-auto max-w-[620px] text-pretty pt-3 text-[clamp(1rem,calc(var(--m)*0.21),1.2rem)] leading-relaxed text-text-secondary [@media(max-height:540px)]:pt-1 [@media(max-height:540px)]:text-[14px] [@media(max-height:540px)]:leading-normal">{t(`${K}.text`)}</p>
            </div>
            <Thing photo={shop} at={STOPS.shop - 0.3} size={SIZE.shop}>
              <p className="absolute inset-x-0 mx-auto flex items-center justify-center whitespace-nowrap font-display font-bold leading-none tracking-[-0.01em] rtl:tracking-normal" style={{ ...size(0.44), insetInlineStart: 'calc(5.95 * var(--m))', insetInlineEnd: 'auto', width: 'calc(7.24 * var(--m))', bottom: 'calc(3.945 * var(--m))', height: 'calc(0.8 * var(--m))' }}>
                {t('public.vitrine.page.profile.name')}
              </p>
            </Thing>
            <Thing photo={parcel} at={PARCEL.shop} size={SIZE.parcel} up={0.643} className={s.loaded} data-parcel="shop" />
            <ol className="m-0 list-none p-0">
              <li>
                <Thing photo={board} at={STOPS.departure} size={SIZE.board}>
                  <Words bottom={2.92} height={2.16} className="justify-center gap-[calc(var(--m)*0.2)]">
                    {['called', 'confirmed', 'label'].map((k) => (
                      <span key={k} className="flex items-center gap-[calc(var(--m)*0.2)] whitespace-nowrap font-semibold leading-tight" style={size(0.315)}>
                        <span className="flex size-[calc(var(--m)*0.4)] shrink-0 items-center justify-center rounded-full bg-ink-base text-text-primary">
                          <Check aria-hidden className="size-[62%]" strokeWidth={3.4} />
                        </span>
                        {t(`${K}.sign.${k}`)}
                      </span>
                    ))}
                  </Words>
                </Thing>
              </li>
              <li>
                <Thing photo={tall} at={STOPS.prices} size={SIZE.tall}>
                  <Words bottom={2.77} height={2.81} className="justify-between py-[calc(var(--m)*0.06)]">
                    <p className="font-medium leading-tight" style={size(0.235)}>
                      {t(`${K}.sign.prices`)}
                    </p>
                    <ul className="m-0 flex list-none flex-col gap-[calc(var(--m)*0.09)] p-0">
                      {PRICES.map((p) => (
                        <li key={p.id} className="flex items-baseline justify-between gap-2 whitespace-nowrap font-bold leading-[1.2]" style={size(0.37)}>
                          <span>{t(`${K}.city.${p.id}`)}</span>
                          <Dzd value={p.home} />
                        </li>
                      ))}
                    </ul>
                  </Words>
                </Thing>
              </li>
              <li>
                <Thing photo={warning} at={STOPS.warning} size={SIZE.warning}>
                  <Words bottom={2.58} height={1.2} className="items-center justify-center text-center">
                    <p className="text-balance font-bold leading-[1.2]" style={size(0.33)}>
                      {t(`${K}.sign.stuck`)}
                    </p>
                  </Words>
                </Thing>
              </li>
              <li>
                <Thing photo={tall} at={STOPS.tracking} size={SIZE.tall}>
                  <Words bottom={2.77} height={2.81} className="justify-between py-[calc(var(--m)*0.06)]">
                    <p className="font-bold leading-tight" style={size(0.3)}>
                      {t(`${K}.sign.tracking`)}
                    </p>
                    <ul className="m-0 flex list-none flex-col gap-[calc(var(--m)*0.075)] p-0">
                      {TRACKING.map((k, i) => (
                        <li key={k} className={cn('flex items-center gap-[calc(var(--m)*0.16)] whitespace-nowrap leading-[1.15]', i > TRACKED ? 'text-ink-base/70' : 'font-semibold')} style={size(0.29)}>
                          <span className={cn('flex size-[calc(var(--m)*0.32)] shrink-0 items-center justify-center rounded-full border-[calc(var(--m)*0.03)]', i < TRACKED ? 'border-ink-base bg-ink-base text-text-primary' : i === TRACKED ? 'border-ink-base' : 'border-ink-base/40')}>
                            {i < TRACKED ? <Check aria-hidden className="size-[66%]" strokeWidth={3.6} /> : i === TRACKED ? <span className="size-1/2 rounded-full bg-ink-base" /> : null}
                          </span>
                          {t(`${K}.track.${k}`)}
                        </li>
                      ))}
                    </ul>
                  </Words>
                </Thing>
              </li>
            </ol>
            <Thing photo={house} at={STOPS.house - 0.2} size={SIZE.house} />
            <Thing photo={parcel} at={PARCEL.house} size={SIZE.parcel} up={0.679} data-parcel="house" />
            <div className={s.sky} style={vars({ at: STOPS.house, y: 4.55 })}>
              <p className="font-display text-[calc(var(--m)*1.5)] [html[lang=en]_&]:text-[min(calc(var(--m)*1.5),15vw)] font-bold leading-none tracking-[-0.04em] rtl:pb-[0.12em] rtl:tracking-normal">{t(`${K}.end`)}</p>
              <p className="pt-[calc(var(--m)*0.2)] text-[clamp(1.05rem,calc(var(--m)*0.3),1.7rem)] font-medium">
                {t(`${K}.end.collected`)} <Dzd value={COLLECTED} />
              </p>
            </div>
          </div>
          <div ref={van} aria-hidden className={s.van}>
            <Thing photo={vanPhoto} at={0} size={SIZE.van} />
          </div>
          <p className={cn(s.note, 'absolute w-fit rounded-full bg-ink-base px-3 py-1 text-[13px] text-text-secondary')}>{t('public.vitrine.example')}</p>
        </div>
      </div>
    </section>
  );
}
