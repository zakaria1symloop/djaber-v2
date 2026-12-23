'use client';
// The scene of the delivery section (15-vitrine §4): the visitor scrolls and a van takes a parcel from Algiers to a door in
// Tamanrasset, past Ghardaïa; under the road, one sentence at a time says what Djaber does. The road comes out of the dark on
// one side and goes back into it on the other. The sentences are real text; the pictures and the road signs are decoration.
import { cn } from '@djaber/ui';
import { formatNumber } from '@djaber/shared';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useT } from '@/lib/i18n';
import alger from './photos/road-alger.webp';
import ghardaia from './photos/road-ghardaia.webp';
import ground from './photos/road-ground.webp';
import hoggar from './photos/road-hoggar.webp';
import house from './photos/road-house.webp';
import palm from './photos/road-palm.webp';
import parcel from './photos/road-parcel.webp';
import plate from './photos/road-plate.webp';
import vanPhoto from './photos/road-van.webp';
import { COLLECTED, FAR, LAST, PARCEL, PLACES, STEPS, pictureAt } from './road';
import s from './road-scene.module.css';

const K = 'public.vitrine.delivery';
type Photo = { src: string; width: number; height: number };
/** In metres: size of a picture, and where it starts (x, y) from the point of the road it belongs to. */
type Size = { x: number; y: number; w: number; t: number };
const SIZE = {
  van: { x: -6.4, y: -0.75, w: 10.4, t: 3.6 },
  house: { x: -9.456, y: -0.35, w: 14.8, t: 4.6 },
  parcel: { x: -1.5, y: 0.479, w: 2.5, t: 1.15 },
  plate: { x: -2.74, y: 0.1, w: 5.4, t: 4.6 },
} satisfies Record<string, Size>;
/** A far picture of `w` × `t` metres, drawn `k` times smaller, its middle at `x`, its foot at `y` behind the ground. */
const far = (w: number, t: number, k: number, y: number, x = 0): Size => ({ x: x - (w * k) / 2, y, w: w * k, t: t * k });
const TOWNS = [
  { photo: alger, at: PLACES[0].at, size: far(14.4, 7.4, 0.86, 1.3, 0.4), light: 0.62 },
  { photo: ghardaia, at: PLACES[1].at, size: far(14.6, 11.2, 0.6, 1.0, 0.2), light: 0.8 },
  { photo: hoggar, at: PLACES[2].at, size: far(19.2, 7.4, 0.95, 0.9), light: 0.85 },
];
/** Date palms: place on the far layer from the middle of a town, height. */
const PALMS = [
  [1, -4.4, 0.7], [1, 4.3, 0.84], [1, 5.5, 0.66], [1, 6.5, 0.5],
] as const;
const GROUND = 16;
const LETTERS = [
  { lang: 'ar', word: 'توصيل', at: 3.72, width: 1.41, size: 0.44 },
  { lang: 'fr', word: 'Livraison', at: 5.31, width: 1.17, size: 0.235 },
];

const vars = (v: Record<string, number>) => Object.fromEntries(Object.entries(v).map(([k, n]) => [`--${k}`, n])) as CSSProperties;

function Thing({ photo, at, size, light, children, ...rest }: { photo: Photo; at: number; size: Size; light?: number; children?: ReactNode; 'data-place'?: string; 'data-parcel'?: boolean }) {
  return (
    <div className={s.thing} style={{ ...vars({ at, x: size.x, y: size.y, w: size.w, t: size.t }), opacity: light }} {...rest}>
      <img src={photo.src} alt="" width={photo.width} height={photo.height} loading="lazy" decoding="async" draggable={false} />
      {children}
    </div>
  );
}

export function RoadScene() {
  const t = useT();
  const section = useRef<HTMLElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const towns = useRef<HTMLDivElement>(null);
  const land = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const van = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);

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
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return setStep(STEPS.length - 1);
    const box = section.current!;
    const view = scene.current!;
    const dir = getComputedStyle(box).direction === 'rtl' ? -1 : 1;
    const atDoor = view.querySelector<HTMLElement>('[data-parcel]')!;
    let shown = -1;
    let id = 0;
    const move = (el: HTMLElement | null, x: number, y = 0) => el && (el.style.transform = `translate3d(${(dir * x).toFixed(1)}px,${y.toFixed(1)}px,0)`);
    const draw = (progress: number) => {
      const m = van.current!.firstElementChild!.getBoundingClientRect().width / SIZE.van.w;
      const width = view.clientWidth / m;
      const p = pictureAt(progress, width);
      const start = p.camera - width / 2;
      move(world.current, -start * m);
      move(land.current, -(((start % GROUND) + GROUND) % GROUND) * m);
      move(towns.current, (width / 2 - p.camera * FAR) * m);
      // the road is not perfectly flat
      move(van.current, (p.van - p.camera) * m, Math.sin(p.van * 2.3) * Math.sin(p.van * 0.9) * 0.018 * m);
      atDoor.style.visibility = p.step === 2 ? 'visible' : 'hidden';
      view.dataset.progress = progress.toFixed(3);
      setStep(p.step);
    };
    const tick = () => {
      id = 0;
      const r = box.getBoundingClientRect();
      const screen = box.firstElementChild!.clientHeight;
      // the van starts a little before the section fills the screen
      const early = screen * 0.2;
      const wanted = Math.min(1, Math.max(0, (early - r.top) / (r.height - screen + early)));
      // it follows the scroll with a little inertia; far from its place it goes there at once
      const next = shown < 0 || Math.abs(wanted - shown) > 0.4 ? wanted : shown + (wanted - shown) * 0.14;
      const done = Math.abs(wanted - next) < 0.0003;
      shown = done ? wanted : next;
      draw(shown);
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

  return (
    <section ref={section} className={cn(s.section, 'w-full border-b border-line-hairline')} style={vars({ end: LAST })} aria-labelledby="vitrine-delivery" data-testid="vitrine-delivery">
      <div className={cn(s.frame, 'flex flex-col items-center justify-center gap-5 overflow-hidden pb-6 pt-[84px] text-center md:gap-6 [@media(max-height:540px)]:gap-2 [@media(max-height:540px)]:pb-2 [@media(max-height:540px)]:pt-[78px]')}>
        <div className="flex flex-col items-center gap-3 px-4">
          <h2 id="vitrine-delivery" className="text-balance font-display text-[clamp(1.85rem,calc(1.1rem+2.4vw),3.4rem)] font-bold leading-[1.1] tracking-[-0.025em] [@media(max-height:540px)]:text-[1.4rem] rtl:leading-[1.3] rtl:tracking-normal">
            {t(`${K}.title`)}
          </h2>
          <p className="max-w-[760px] text-balance text-[16px] leading-relaxed text-text-secondary md:text-[17px] [@media(max-height:540px)]:hidden">{t(`${K}.text`)}</p>
        </div>
        <div ref={scene} aria-hidden className={s.scene} data-testid="road">
          <div ref={towns} className={s.world} style={vars({ end: LAST * FAR })}>
            {TOWNS.map((x, i) => (
              <Thing key={i} photo={x.photo} at={x.at * FAR} size={x.size} light={x.light} />
            ))}
            {PALMS.map(([town, x, k], i) => (
              <Thing key={i} photo={palm} at={PLACES[town].at * FAR} size={far(4.8, 5.6, k, 1.35, x)} light={0.9} />
            ))}
          </div>
          <div ref={land} className={s.land}>
            {[0, 1, 2, 3].map((i) => (
              <img key={i} src={ground.src} alt="" width={ground.width} height={ground.height} loading="lazy" decoding="async" draggable={false} />
            ))}
          </div>
          <div ref={world} className={s.world}>
            {PLACES.map((p) => (
              <Thing key={p.id} photo={plate} at={p.sign} size={SIZE.plate} data-place={p.id}>
                {/* a town sign is written in Arabic and in Latin letters, whatever the language of the page */}
                <span dir="ltr" className="absolute flex flex-col items-center justify-center whitespace-nowrap font-bold leading-none text-ink-base" style={{ insetInlineStart: 'calc(1.31 * var(--m))', width: 'calc(2.86 * var(--m))', bottom: 'calc(3.03 * var(--m))', height: 'calc(1.36 * var(--m))', gap: 'calc(0.1 * var(--m))' }}>
                  <span lang="ar" style={{ fontSize: 'calc(0.5 * var(--m))' }}>{p.ar}</span>
                  <span lang="fr" className="uppercase tracking-[0.02em]" style={{ fontSize: 'calc(0.33 * var(--m))' }}>{p.fr}</span>
                </span>
              </Thing>
            ))}
            <Thing photo={house} at={LAST - 0.2} size={SIZE.house} />
            <Thing photo={parcel} at={PARCEL} size={SIZE.parcel} data-parcel />
          </div>
          <div ref={van} className={s.van}>
            <Thing photo={vanPhoto} at={0} size={SIZE.van}>
              {/* « delivery » in Arabic and in French, on the two panels of the van, as on the vans of the country */}
              {LETTERS.map((x) => (
                <span key={x.lang} lang={x.lang} className="absolute flex items-center justify-center whitespace-nowrap font-bold leading-none text-ink-base" style={{ insetInlineStart: `calc(${x.at} * var(--m))`, width: `calc(${x.width} * var(--m))`, bottom: 'calc(2.02 * var(--m))', height: 'calc(0.8 * var(--m))', fontSize: `calc(${x.size} * var(--m))` }}>
                  {x.word}
                </span>
              ))}
            </Thing>
          </div>
        </div>
        <ol className={cn(s.steps, 'm-0 list-none p-0 px-4 font-semibold text-[clamp(1.2rem,2vw,1.75rem)] leading-snug')} data-testid="delivery-steps">
          {STEPS.map((k, i) => (
            <li key={k} data-on={i === step} className="text-balance">
              {t(`${K}.step.${k}`, { amount: `\u2066${formatNumber(COLLECTED)}\u00a0DA\u2069` })}
            </li>
          ))}
        </ol>
        <p className="text-[13px] text-text-muted [@media(max-height:540px)]:hidden">{t('public.vitrine.example')}</p>
      </div>
    </section>
  );
}
