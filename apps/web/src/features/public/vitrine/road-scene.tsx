'use client';
// The scene of the delivery section (15-vitrine §4): the visitor scrolls and a van takes a parcel from the shop to the customer's
// door. What Djaber does is written on three signs that fill in when the van arrives. Real text, in reading order; the pictures
// are decoration. Nothing moves unless the visitor scrolls, apart from the short answers of a sign, a lamp or the door.
import { cn } from '@djaber/ui';
import { Check } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useT } from '@/lib/i18n';
import { Dzd } from './parts';
import alger from './photos/road-alger.webp';
import board from './photos/road-board.webp';
import house from './photos/road-house.webp';
import lamp from './photos/road-lamp.webp';
import palm from './photos/road-palm.webp';
import parcel from './photos/road-parcel.webp';
import shop from './photos/road-shop.webp';
import street from './photos/road-street.webp';
import vanPhoto from './photos/road-van.webp';
import { CHECKS, COLLECTED, DELIVERY, DONE, LAMPS, PALMS, PARCEL, STOPS, TRACK, TRACKED, lampsAt, momentsAt, pictureAt } from './road';
import s from './road-scene.module.css';

const K = 'public.vitrine.delivery';
type Photo = { src: string; width: number; height: number };
/** In metres: size of a picture, and where it starts (x, y) from the point of the street it belongs to. */
type Size = { x: number; y: number; w: number; t: number };
const SIZE = {
  van: { x: -6.4, y: -0.75, w: 10.4, t: 3.6 },
  shop: { x: -9.604, y: -0.35, w: 15.4, t: 5.1 },
  house: { x: -9.456, y: -0.35, w: 14.8, t: 4.6 },
  board: { x: -6.598, y: -0.4, w: 9.4, t: 6.25 },
  parcel: { x: -1.5, y: 0.443, w: 2.5, t: 1.15 },
  lamp: { x: -1.244, y: 0.2, w: 3, t: 6.2 },
  palm: { x: -1.85, y: 0.62, w: 4.03, t: 4.7 },
  town: { x: -4.2, y: 1.45, w: 9.8, t: 5.04 },
} satisfies Record<string, Size>;
const STREET = 16;
/** The town is very far away: it hardly moves. */
const FAR = 0.1;
/** « Delivery » on the two panels of the van, in Arabic and in French, as on the vans of the country. */
const LETTERS = [
  { lang: 'ar', word: 'توصيل', at: 3.72, width: 1.41, size: 0.44 },
  { lang: 'fr', word: 'Livraison', at: 5.31, width: 1.17, size: 0.235 },
];

const vars = (v: Record<string, number>) => Object.fromEntries(Object.entries(v).map(([k, n]) => [`--${k}`, n])) as CSSProperties;
const metres = (n: number) => `calc(${n} * var(--m))`;
const size = (n: number): CSSProperties => ({ fontSize: metres(n) });

function Thing({ photo, at, size: z, className, style, children, ...rest }: { photo: Photo; at: number; size: Size; className?: string; style?: CSSProperties; children?: ReactNode; 'data-parcel'?: string; 'data-on'?: boolean; 'data-lit'?: boolean }) {
  return (
    <div className={cn(s.thing, className)} style={{ ...vars({ at, x: z.x, y: z.y, w: z.w, t: z.t }), ...style }} {...rest}>
      <img src={photo.src} alt="" width={photo.width} height={photo.height} loading="lazy" decoding="async" draggable={false} />
      {children}
    </div>
  );
}

function Sign({ at, on, children }: { at: number; on: boolean; children: ReactNode }) {
  return (
    <li>
      <Thing photo={board} at={at} size={SIZE.board} data-on={on}>
        <div className={s.words}>{children}</div>
      </Thing>
    </li>
  );
}

/** An amount that counts up when it appears; screen readers get the amount itself. */
function Amount({ value, on }: { value: number; on: boolean }) {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    if (!on || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return setShown(on ? value : 0);
    let id = 0;
    const from = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - from) / 800);
      setShown(Math.round((value * (1 - (1 - p) ** 3)) / 100) * 100);
      if (p < 1) id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [value, on]);
  return (
    <>
      <span className="sr-only">
        <Dzd value={value} />
      </span>
      <span aria-hidden>
        <Dzd value={shown} />
      </span>
    </>
  );
}

const Wheel = ({ at }: { at: number }) => (
  <svg viewBox="-23 -23 46 46" className={s.wheel} style={{ left: metres(at - 0.23), bottom: metres(1.01 - 0.23) }}>
    <circle r="22" fill="#c4c4c4" />
    {[0, 72, 144, 216, 288].map((a) => (
      <path key={a} d="M-5.4 -7.5 L-8.6 -16.4 A18.5 18.5 0 0 1 8.6 -16.4 L5.4 -7.5 A9.2 9.2 0 0 0 -5.4 -7.5Z" fill="#161616" transform={`rotate(${a})`} />
    ))}
    <circle r="3.6" fill="#4a4a4a" />
  </svg>
);

export function RoadScene() {
  const t = useT();
  const section = useRef<HTMLElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const town = useRef<HTMLDivElement>(null);
  const land = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const van = useRef<HTMLDivElement>(null);
  const [still, setStill] = useState(false);
  const [moment, setMoment] = useState(0);
  const [lit, setLit] = useState(0);

  // all the pictures are loaded one screen before the section
  useEffect(() => {
    const near = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return;
      near.disconnect();
      scene.current?.querySelectorAll('img').forEach((img) => (img.loading = 'eager'));
    }, { rootMargin: '100% 0px' });
    near.observe(section.current!);
    return () => near.disconnect();
  }, []);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setStill(true);
      setMoment(DONE);
      setLit(LAMPS.length);
      return;
    }
    const box = section.current!;
    const view = scene.current!;
    const dir = getComputedStyle(box).direction === 'rtl' ? -1 : 1;
    const waiting = view.querySelector<HTMLElement>('[data-parcel=shop]')!;
    let shown = -1;
    let id = 0;
    const draw = (progress: number, push: number) => {
      const m = van.current!.firstElementChild!.getBoundingClientRect().width / SIZE.van.w;
      const width = view.clientWidth / m;
      const p = pictureAt(progress, width);
      const start = p.camera - width / 2;
      const move = (el: HTMLElement | null, x: number, more = '') => el && (el.style.transform = `translate3d(${(dir * x * m).toFixed(1)}px,0,0)${more}`);
      move(world.current, -start);
      move(town.current, width / 2 - p.camera * FAR);
      move(land.current, -(((start % STREET) + STREET) % STREET));
      // the van leans back when it speeds up and forward when it brakes, and the street is not perfectly flat
      const lean = Math.max(-0.7, Math.min(0.7, -push * 26));
      move(van.current, p.van - p.camera, ` translateY(${(Math.sin(p.van * 2.3) * Math.sin(p.van * 0.9) * 0.02 * m).toFixed(1)}px) rotate(${(dir * lean).toFixed(2)}deg)`);
      van.current!.style.setProperty('--turn', (p.van / 0.352).toFixed(2));
      waiting.style.visibility = p.van < PARCEL.shop ? 'visible' : 'hidden';
      view.dataset.progress = progress.toFixed(3);
      setMoment(momentsAt(p.van));
      setLit(lampsAt(p.van));
    };
    const tick = () => {
      id = 0;
      const r = box.getBoundingClientRect();
      const pinned = box.firstElementChild!;
      const wanted = Math.min(1, Math.max(0, (parseFloat(getComputedStyle(pinned).top) - r.top) / (r.height - pinned.clientHeight)));
      // it follows the scroll with a little inertia; far from its place it goes there at once
      const next = shown < 0 || Math.abs(wanted - shown) > 0.4 ? wanted : shown + (wanted - shown) * 0.14;
      const done = Math.abs(wanted - next) < 0.0003;
      const push = shown < 0 || done ? 0 : next - shown;
      shown = done ? wanted : next;
      draw(shown, push);
      if (!done) id = requestAnimationFrame(tick);
    };
    const wake = () => {
      if (!id) id = requestAnimationFrame(tick);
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

  const home = moment >= DONE;
  return (
    <section ref={section} className={cn(s.section, 'w-full')} style={vars({ end: STOPS.house })} aria-labelledby="vitrine-delivery" data-testid="vitrine-delivery">
      <div className={cn(s.frame, 'flex flex-col items-center justify-center gap-5 overflow-hidden pb-5 md:gap-6 [@media(max-height:540px)]:gap-1 [@media(max-height:540px)]:pb-1')}>
        <div className="flex flex-col items-center gap-3 px-4 text-center">
          <h2 id="vitrine-delivery" className="text-balance font-display text-[clamp(1.85rem,calc(1.1rem+2.4vw),3.4rem)] font-bold leading-[1.1] tracking-[-0.025em] [@media(max-height:540px)]:text-[1.4rem] rtl:leading-[1.3] rtl:tracking-normal">
            {t(`${K}.title`)}
          </h2>
          <p className="max-w-[760px] text-balance text-[16px] leading-relaxed text-text-secondary md:text-[17px] [@media(max-height:540px)]:hidden">{t(`${K}.text`)}</p>
        </div>
        <div className={s.view}>
          <div ref={scene} className={s.scene} data-testid="road" data-moment={moment} {...(still ? { tabIndex: 0, role: 'region', 'aria-label': t(`${K}.region`) } : null)}>
            <div className={s.inner}>
              <div ref={town} aria-hidden className={s.world}>
                <Thing photo={alger} at={0} size={SIZE.town} className="transition-opacity duration-700" style={{ opacity: home ? 0.1 : 0.2 }} />
              </div>
              <div ref={land} aria-hidden className={s.land}>
                {[0, 1, 2, 3].map((i) => (
                  <img key={i} src={street.src} alt="" width={street.width} height={street.height} loading="lazy" decoding="async" draggable={false} />
                ))}
              </div>
              <div ref={world} className={s.world}>
                {PALMS.map((x) => (
                  <Thing key={x} photo={palm} at={x} size={SIZE.palm} />
                ))}
                {LAMPS.map((x, i) => (
                  <Thing key={x} photo={lamp} at={x} size={SIZE.lamp} data-lit={i < lit}>
                    <span className={cn(s.mirror, 'absolute inset-0')}>
                      <span className={s.light} />
                    </span>
                  </Thing>
                ))}
                <Thing photo={shop} at={STOPS.shop - 0.3} size={SIZE.shop}>
                  <p aria-hidden className="absolute flex items-center justify-center whitespace-nowrap font-display font-bold leading-none tracking-[-0.01em] rtl:tracking-normal" style={{ ...size(0.44), insetInlineStart: metres(5.95), width: metres(7.24), bottom: metres(3.945), height: metres(0.8) }}>
                    {t('public.vitrine.page.profile.name')}
                  </p>
                </Thing>
                <Thing photo={parcel} at={PARCEL.shop} size={SIZE.parcel} data-parcel="shop" />
                <ol className="m-0 list-none p-0">
                  <Sign at={STOPS.order} on={moment > 0}>
                    <span className="flex flex-col gap-[calc(var(--m)*0.2)]">
                      {CHECKS.map((k, i) => (
                        <span key={k} className="flex items-center gap-[calc(var(--m)*0.2)] whitespace-nowrap font-semibold leading-tight" style={{ ...size(0.315), ...vars({ i }) }}>
                          <span className="flex size-[calc(var(--m)*0.4)] shrink-0 items-center justify-center rounded-full border-[calc(var(--m)*0.03)] border-ink-base/40">
                            <span className={cn(s.tick, 'flex size-[calc(var(--m)*0.4)] shrink-0 items-center justify-center rounded-full bg-ink-base text-text-primary')}>
                              <Check aria-hidden className="size-[62%]" strokeWidth={3.4} />
                            </span>
                          </span>
                          <span className={s.line}>{t(`${K}.sign.${k}`)}</span>
                        </span>
                      ))}
                    </span>
                  </Sign>
                  <Sign at={STOPS.price} on={moment > 1}>
                    <span className={cn(s.line, 'font-semibold leading-tight')} style={size(0.3)}>
                      {t(`${K}.sign.price`)}
                    </span>
                    <span className={cn(s.line, 'font-bold leading-[1.15] tracking-[-0.03em]')} style={{ ...size(0.98), ...vars({ i: 1 }) }}>
                      <Amount value={DELIVERY} on={moment > 1} />
                    </span>
                    <span className={cn(s.line, 'whitespace-nowrap leading-tight text-ink-base/75')} style={{ ...size(0.235), ...vars({ i: 2 }) }}>
                      {t(`${K}.sign.wilayas`)}
                    </span>
                  </Sign>
                  <Sign at={STOPS.track} on={moment > 2}>
                    <span className="whitespace-nowrap font-semibold leading-tight" style={size(0.3)}>
                      {t(`${K}.sign.tracking`)}
                    </span>
                    <span aria-hidden className="relative my-[calc(var(--m)*0.26)] flex h-[calc(var(--m)*0.36)] items-center justify-between">
                      <span className="absolute inset-x-0 h-[calc(var(--m)*0.06)] bg-ink-base/20">
                        <span className={cn(s.bar, 'absolute inset-y-0 start-0 bg-ink-base')} style={{ width: `${(TRACKED / (TRACK - 1)) * 100}%` }} />
                      </span>
                      {Array.from({ length: TRACK }, (_, i) => (
                        <span key={i} className="relative flex size-[calc(var(--m)*0.36)] items-center justify-center rounded-full border-[calc(var(--m)*0.045)] border-ink-base/35 bg-text-primary">
                          {i <= TRACKED ? <span className={cn(s.tick, 'absolute inset-[calc(var(--m)*-0.045)] rounded-full bg-ink-base')} style={vars({ i: 1 + i * 2.6 })} /> : null}
                        </span>
                      ))}
                    </span>
                    <span className={cn(s.line, 'font-bold leading-tight')} style={{ ...size(0.38), ...vars({ i: 6 }) }}>
                      {t(`${K}.sign.out`)}
                    </span>
                  </Sign>
                </ol>
                <Thing photo={house} at={STOPS.house - 0.2} size={SIZE.house} data-on={home}>
                  <span aria-hidden className={cn(s.mirror, 'absolute inset-0')}>
                    <span className={s.door}>
                      <span className={s.leaf} style={{ backgroundImage: `url(${house.src})` }} />
                    </span>
                    <span className={s.glow} />
                  </span>
                </Thing>
                <Thing photo={parcel} at={PARCEL.house} size={{ ...SIZE.parcel, y: 0.479 }} className={s.drop} data-parcel="house" data-on={home} />
                <div className={s.sky} style={vars({ at: STOPS.house, y: 4.5 })} data-on={home} data-testid="delivery-end">
                  <p className={cn(s.line, 'font-display text-[calc(var(--m)*1.3)] font-bold leading-none tracking-[-0.04em] [html[lang=en]_&]:text-[min(calc(var(--m)*1.3),15vw)] rtl:pb-[0.12em] rtl:tracking-normal')}>{t(`${K}.end`)}</p>
                  <p className={cn(s.line, 'pt-[calc(var(--m)*0.12)] text-[clamp(1.05rem,calc(var(--m)*0.34),1.6rem)] font-medium')} style={vars({ i: 1.5 })}>
                    {t(`${K}.end.collected`)} <Amount value={COLLECTED} on={home} />
                  </p>
                </div>
              </div>
              <div ref={van} aria-hidden className={s.van}>
                <Thing photo={vanPhoto} at={0} size={SIZE.van}>
                  <span className={cn(s.mirror, 'absolute inset-0')}>
                    <span className={s.beam} />
                    <Wheel at={4.44} />
                    <Wheel at={7.96} />
                  </span>
                  {LETTERS.map((x) => (
                    <span key={x.lang} lang={x.lang} className="absolute flex items-center justify-center whitespace-nowrap font-bold leading-none text-ink-base" style={{ ...size(x.size), insetInlineStart: metres(x.at), width: metres(x.width), bottom: metres(2.02), height: metres(0.8) }}>
                      {x.word}
                    </span>
                  ))}
                </Thing>
              </div>
            </div>
          </div>
        </div>
        <p className="text-[13px] text-text-muted [@media(max-height:540px)]:hidden">{t('public.vitrine.example')}</p>
      </div>
    </section>
  );
}
