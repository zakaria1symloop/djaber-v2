'use client';
// What links a section of the vitrine to the next one (15-vitrine §1): no line, an object goes from one to the other while the
// visitor scrolls, across the space between them. The order of the hero becomes the parcel in front of the shop; the parcel
// delivered becomes the notification of the sale above the prices; Instagram goes from the Pro plan into the phone that shows the
// page; a product of the catalogue takes its place on the shelf; the phone of the shelves becomes the phone of the features.
// Decoration only: hidden from screen readers, absent with reduced motion. `landed` is sent to what the object has become.
import { useEffect, useRef, type ReactNode } from 'react';
import { hourOf } from './day';
import { DayPhone } from './day-section';
import { PlatformGlyph } from './glyphs';
import { SaleNotice } from './phone';
import parcel from './photos/road-parcel.webp';
import perfume from './photos/shelf-perfume.webp';

type Point = { x: number; y: number; w: number };
type Link = {
  id: string;
  /** a photo, or a drawing at its real size */
  photo?: { src: string; width: number; height: number };
  drawing?: ReactNode;
  /** where it leaves, where it lands, and the section it lands in */
  from: string;
  to: string;
  section: string;
  /** place of the top of that section when the object leaves and when it has landed, in heights of the screen */
  leaves: number;
  lands: number;
  start: (r: DOMRect, target: DOMRect, rtl: boolean) => Point;
  turn: number;
  /** how much wider it is in the middle of the way, in px */
  swell?: number;
  /** the object itself leaves: it is not in its first place any more */
  takes?: boolean;
  /** black over a white board, white over the page */
  invert?: boolean;
};
const middle = (r: DOMRect, w: number): Point => ({ x: r.left + r.width / 2, y: r.top + r.height / 2, w });
const LINKS: Link[] = [
  {
    id: 'parcel', photo: parcel, from: '[data-testid=hero-stage]', to: '[data-parcel=shop]', section: 'vitrine-delivery', leaves: 0.95, lands: 0.03, turn: -14,
    // it slips out from under the order sheet
    start: (r, to, rtl) => ({ x: rtl ? r.left + r.width * 0.24 : r.right - r.width * 0.24, y: r.bottom - to.height * 0.3, w: to.width }),
  },
  { id: 'sale', drawing: <SaleNotice className="w-max text-[16px] md:text-[18px]" />, from: '[data-testid=delivery-end]', to: '[data-link=sale]', section: 'vitrine-prices', leaves: 0.96, lands: 0.4, turn: -5, start: (r, to) => middle(r, to.width * 0.55) },
  {
    id: 'instagram', drawing: <PlatformGlyph platform="instagram" className="size-[72px]" />, from: '[data-link=channels]', to: '[data-link=instagram]', section: 'vitrine-page', leaves: 0.97, lands: 0.28, turn: 16, swell: 76, invert: true,
    // it leaves the line « Messenger · Instagram » of the plan
    start: (r, _to, rtl) => ({ x: rtl ? r.right - 60 : r.left + 100, y: r.top + r.height / 2, w: 14 }),
  },
  // the catalogue may already be above the screen: it comes in from the top
  { id: 'product', photo: perfume, from: '[data-flyer=perfume]', to: '[data-link=shelf]', section: 'vitrine-stock', leaves: 0.94, lands: 0.16, turn: 12, start: (r, to) => ({ ...middle(r, to.width * 1.1), y: Math.max(r.top + r.height / 2, -to.height * 0.7) }) },
  { id: 'phone', drawing: <DayPhone minutes={hourOf(0)} locked />, from: '[data-link=stock-phone]', to: '[data-link=day-phone]', section: 'vitrine-day', leaves: 0.9, lands: 0.02, turn: 7, takes: true, start: (r) => middle(r, r.width) },
];
const smooth = (v: number) => v * v * (3 - 2 * v);

export function Handover() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const rtl = getComputedStyle(root.current!).direction === 'rtl';
    const find = (q: string) => document.querySelector<HTMLElement>(q);
    let id = 0;
    const tick = () => {
      id = 0;
      const screen = window.innerHeight;
      LINKS.forEach((link, i) => {
        const el = root.current!.children[i] as HTMLElement;
        const section = find(`[data-testid=${link.section}]`);
        const target = find(link.to);
        const source = find(link.from);
        if (!section || !target || !source) {
          el.style.opacity = '0';
          target?.style.removeProperty('opacity');
          return;
        }
        // a section that stays on the screen stops a little under the top
        const stop = (parseFloat(getComputedStyle(section.firstElementChild!).top) || 0) / screen;
        const p = Math.min(1, Math.max(0, (link.leaves - section.getBoundingClientRect().top / screen) / (link.leaves - link.lands - stop)));
        const flying = p > 0 && p < 1;
        el.style.opacity = flying ? (link.takes ? '1' : String(Math.min(1, p * 9))) : '0';
        // the real one appears when this one has landed
        target.style.opacity = p < 1 ? '0' : '';
        if (link.takes) source.style.opacity = p > 0 ? '0' : '';
        const was = el.dataset.state;
        el.dataset.state = p === 0 ? 'waiting' : flying ? 'flying' : 'landed';
        if (was === 'flying' && p === 1) target.dispatchEvent(new CustomEvent('landed', { bubbles: true }));
        if (!flying) return;
        const to = target.getBoundingClientRect();
        const from = link.start(source.getBoundingClientRect(), to, rtl);
        const e = smooth(p);
        const x = from.x + (to.left + to.width / 2 - from.x) * e;
        const y = from.y + (to.top + to.height / 2 - from.y) * e - Math.sin(Math.PI * p) * screen * 0.07;
        const w = from.w + (to.width - from.w) * e + Math.sin(Math.PI * p) * (link.swell ?? 0);
        if (link.photo) el.style.width = `${w.toFixed(1)}px`;
        // the phone of the features goes down into the dark on a small screen: it is cut little by little
        const whole = link.takes ? el.querySelector<HTMLElement>('[data-phone]')?.offsetHeight : undefined;
        if (whole) el.style.height = `${(whole + (to.height - whole) * e).toFixed(1)}px`;
        const size = link.photo ? { w, h: (w * link.photo.height) / link.photo.width, k: 1 } : { w: el.offsetWidth, h: el.offsetHeight, k: w / el.offsetWidth };
        el.style.transform = `translate3d(${(x - size.w / 2).toFixed(1)}px,${(y - size.h / 2).toFixed(1)}px,0) rotate(${((rtl ? -1 : 1) * link.turn * Math.sin(Math.PI * p)).toFixed(1)}deg) scale(${size.k.toFixed(4)})`;
        // what it goes to can move by itself
        id = id || requestAnimationFrame(tick);
      });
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
      LINKS.forEach((link) => [link.to, link.from].forEach((q) => find(q)?.style.removeProperty('opacity')));
    };
  }, []);
  const place = 'fixed top-0 z-20 max-w-none opacity-0';
  return (
    <div ref={root} aria-hidden data-testid="handover" className="pointer-events-none">
      {LINKS.map((x) =>
        x.photo ? (
          <img key={x.id} src={x.photo.src} alt="" width={x.photo.width} height={x.photo.height} loading="lazy" decoding="async" draggable={false} data-handover={x.id} className={`${place} h-auto`} style={{ left: 0 }} />
        ) : (
          <div key={x.id} data-handover={x.id} className={`${place} w-max motion-reduce:hidden ${x.invert ? 'mix-blend-difference' : ''}`} style={{ left: 0 }}>
            {x.drawing}
          </div>
        ),
      )}
    </div>
  );
}
