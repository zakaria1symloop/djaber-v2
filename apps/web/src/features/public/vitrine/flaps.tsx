'use client';
// Flaps of the departures board (15-vitrine §4). `Flaps`: one sign per flap, turned by script through the signs before the
// right one, like the drum of a real board. `Words`: a flap with whole words on it (states, Arabic: its letters are joined).
import { cn } from '@djaber/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { fill, turns } from './board';
import s from './board.module.css';

const BLANK = '\u00a0';
const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const half = (...names: (string | undefined)[]) => Object.assign(document.createElement('span'), { className: cn(...names) });

/** Turns one flap from sign to sign. A new target while it turns is taken at the next turn. */
function drum(flap: HTMLElement) {
  const base = flap.firstChild as Text;
  let todo: string[] = [];
  let busy = false;
  let parts: HTMLElement[] | null = null;
  const next = async () => {
    busy = true;
    while (todo.length) {
      const sign = todo.shift()!.replace(' ', BLANK);
      if (sign === base.data && !todo.length) break;
      parts ??= [half(s.half, s.lower), half(s.half, s.upper), half(s.half, s.lower)];
      const [stay, fall, land] = parts as [HTMLElement, HTMLElement, HTMLElement];
      stay.textContent = fall.textContent = base.data;
      land.textContent = base.data = sign;
      flap.append(stay, fall, land);
      fall.animate([{ transform: 'rotateX(0)' }, { transform: 'rotateX(-90deg)' }], { duration: 45, easing: 'ease-in', fill: 'both' });
      await land.animate([{ transform: 'rotateX(90deg)' }, { transform: 'rotateX(0)' }], { delay: 45, duration: 50, easing: 'ease-out', fill: 'both' }).finished.catch(() => null);
      parts.forEach((p) => p.remove());
    }
    busy = false;
  };
  return (signs: string[]) => {
    todo = signs;
    if (!busy) void next();
  };
}

/** `rattle`: all the flaps turn once when it becomes true, even if the words stay the same. */
export function Flaps({ text, cells, end, rattle = false, className }: { text: string; cells: number; end?: boolean; rattle?: boolean; className?: string }) {
  const root = useRef<HTMLSpanElement>(null);
  // the first words come from React; from then on the script writes in the flaps
  const [first] = useState(() => fill(text, cells, end));
  const seen = useRef({ signs: first, rattle: false });
  const drums = useRef<((signs: string[]) => void)[]>([]);

  useEffect(() => {
    const signs = fill(text, cells, end);
    const before = seen.current;
    const all = rattle && !before.rattle;
    seen.current = { signs, rattle: before.rattle || rattle };
    const flaps = [...root.current!.children] as HTMLElement[];
    const changed = signs.map((sign, i) => i).filter((i) => all ? signs[i] !== ' ' : signs[i] !== before.signs[i]);
    if (!changed.length) return;
    if (calm()) return changed.forEach((i) => (flaps[i]!.textContent = signs[i]!.replace(' ', BLANK)));
    if (!drums.current.length) drums.current = flaps.map(drum);
    changed.forEach((i, n) => window.setTimeout(() => drums.current[i]!(turns(signs[i]!, signs[i] === ' ' ? 0 : (all ? 5 : 2) + ((i * 7) % 4))), n * 26));
  }, [text, cells, end, rattle]);

  return (
    <span ref={root} className={cn(s.flaps, className)}>
      {first.map((sign, i) => (
        <span key={i} className={s.flap}>
          {sign === ' ' ? BLANK : sign}
        </span>
      ))}
    </span>
  );
}

type Tone = 'grey' | 'white' | 'black';
/** `id` says what is written: the flap turns each time it changes. `face`: classes of the face (padding, size). */
export function Words({ id, tone = 'grey', face, className, children }: { id: string; tone?: Tone; face?: string; className?: string; children: ReactNode }) {
  const [now, setNow] = useState({ id, tone, face, node: children, old: null as { tone: Tone; face?: string; node: ReactNode } | null, n: 0 });
  if (now.id !== id) setNow({ id, tone, face, node: children, old: { tone: now.tone, face: now.face, node: now.node }, n: now.n + 1 });
  return (
    <span className={cn(s.word, className)}>
      <span data-tone={tone} className={cn(s.face, face)}>{children}</span>
      {now.old ? (
        <span key={now.n} className="contents">
          <span data-tone={now.old.tone} className={cn(s.face, s.stay, now.old.face)}>{now.old.node}</span>
          <span data-tone={now.old.tone} className={cn(s.face, s.fall, now.old.face)}>{now.old.node}</span>
          <span data-tone={tone} className={cn(s.face, s.land, face)}>{children}</span>
        </span>
      ) : null}
    </span>
  );
}
