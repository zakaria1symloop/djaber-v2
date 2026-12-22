'use client';
// Playback shared by the scenes of the vitrine after the hero: a scene plays once when it reaches the middle of the
// screen, can be paused and played again (WCAG 2.2.2), waits while it is off screen, and shows its last step at once when
// the visitor asks for reduced motion. `durations`: how long each step stays (ms); the last one stays for good.
import { useCallback, useEffect, useRef, useState } from 'react';

export function useScene(durations: readonly number[]) {
  const root = useRef<HTMLElement>(null);
  const last = durations.length - 1;
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [onScreen, setOnScreen] = useState(false);
  const finished = step === last;

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setPlaying(false);
      setStep(last);
    }
    const el = root.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setOnScreen(!!e?.isIntersecting), { rootMargin: '-30% 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [last]);

  useEffect(() => {
    if (!playing || !onScreen || finished) return;
    const id = window.setTimeout(() => setStep((x) => x + 1), durations[step]);
    return () => window.clearTimeout(id);
  }, [playing, onScreen, finished, step, durations]);

  const toggle = useCallback(() => {
    if (finished) setStep(0);
    setPlaying((p) => finished || !p);
  }, [finished]);
  return { root, step, state: finished ? ('finished' as const) : playing ? ('playing' as const) : ('paused' as const), toggle };
}
