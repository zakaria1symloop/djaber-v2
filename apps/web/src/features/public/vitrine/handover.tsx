'use client';
// What links a section of the vitrine to the next one (15-vitrine §1): no line and no gap, an object goes from one to the other
// while the visitor scrolls. The order of the hero becomes the parcel in front of the shop; the parcel at the door gives the photo
// that Djaber reads first on the Instagram page. Decoration only: hidden from screen readers, absent with reduced motion.
import { useEffect, useRef } from 'react';
import bag from './photos/bag.webp';
import parcel from './photos/road-parcel.webp';

type Point = { x: number; y: number; w: number };
type Link = {
  id: string;
  photo: { src: string; width: number; height: number };
  /** where it leaves, where it lands, and the section it lands in */
  from: string;
  to: string;
  section: string;
  /** place of the top of that section when the object leaves and when it has landed, in heights of the screen */
  leaves: number;
  lands: number;
  start: (r: DOMRect, target: DOMRect, rtl: boolean) => Point;
  className: string;
  turn: number;
};
const LINKS: Link[] = [
  {
    id: 'parcel', photo: parcel, from: '[data-testid=hero-stage]', to: '[data-parcel=shop]', section: 'vitrine-delivery', leaves: 0.95, lands: 0.03, turn: -14, className: '',
    // it slips out from under the order sheet
    start: (r, to, rtl) => ({ x: rtl ? r.left + r.width * 0.24 : r.right - r.width * 0.24, y: r.bottom - to.height * 0.3, w: to.width }),
  },
  {
    id: 'photo', photo: bag, from: '[data-parcel=house]', to: '[data-flyer=bag]', section: 'vitrine-page', leaves: 0.97, lands: 0.3, turn: 10, className: 'rounded-[6px] shadow-[0_0_0_3px_var(--text-primary)]',
    // it comes out of the parcel
    start: (r) => ({ x: r.left + r.width / 2, y: r.top + r.height * 0.45, w: r.width * 0.2 }),
  },
];
const smooth = (v: number) => v * v * (3 - 2 * v);

export function Handover() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const rtl = getComputedStyle(root.current!).direction === 'rtl';
    let id = 0;
    const tick = () => {
      id = 0;
      const screen = window.innerHeight;
      LINKS.forEach((link, i) => {
        const el = root.current!.children[i] as HTMLElement;
        const section = document.querySelector(`[data-testid=${link.section}]`);
        const target = document.querySelector<HTMLElement>(link.to);
        const source = document.querySelector(link.from);
        if (!section || !target || !source) return;
        // a section that stays on the screen stops a little under the top
        const stop = (parseFloat(getComputedStyle(section.firstElementChild!).top) || 0) / screen;
        const p = Math.min(1, Math.max(0, (link.leaves - section.getBoundingClientRect().top / screen) / (link.leaves - link.lands - stop)));
        const flying = p > 0 && p < 1;
        el.style.opacity = flying ? String(Math.min(1, p * 9)) : '0';
        // the real one appears when this one has landed
        target.style.opacity = p < 1 ? '0' : '';
        el.dataset.state = p === 0 ? 'waiting' : flying ? 'flying' : 'landed';
        if (!flying) return;
        const to = target.getBoundingClientRect();
        const from = link.start(source.getBoundingClientRect(), to, rtl);
        const e = smooth(p);
        const x = from.x + (to.left + to.width / 2 - from.x) * e;
        const y = from.y + (to.top + to.height / 2 - from.y) * e - Math.sin(Math.PI * p) * screen * 0.07;
        const w = from.w + (to.width - from.w) * e;
        el.style.width = `${w.toFixed(1)}px`;
        el.style.transform = `translate3d(${(x - w / 2).toFixed(1)}px,${(y - (w * link.photo.height) / link.photo.width / 2).toFixed(1)}px,0) rotate(${((rtl ? -1 : 1) * link.turn * Math.sin(Math.PI * p)).toFixed(1)}deg)`;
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
      LINKS.forEach((link) => document.querySelector<HTMLElement>(link.to)?.style.removeProperty('opacity'));
    };
  }, []);
  return (
    <div ref={root} aria-hidden data-testid="handover" className="pointer-events-none">
      {LINKS.map((x) => (
        <img key={x.id} src={x.photo.src} alt="" width={x.photo.width} height={x.photo.height} loading="lazy" decoding="async" draggable={false} data-handover={x.id} className={`fixed left-0 top-0 z-20 h-auto max-w-none opacity-0 ${x.className}`} />
      ))}
    </div>
  );
}
