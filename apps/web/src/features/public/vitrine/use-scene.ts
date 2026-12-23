'use client';
// Playback shared by the scenes of the vitrine after the hero: the steps follow each other in a loop while the scene is
// on screen; the visitor can pause it (WCAG 2.2.2); with reduced motion the last step is shown at once and stays.
// `durations`: how long each step stays, in ms.
import { useCallback, useEffect, useRef, useState } from 'react';

export function useScene<T extends HTMLElement>(durations: readonly number[]) {
  const root = useRef<T>(null);
  const last = durations.length - 1;
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [onScreen, setOnScreen] = useState(false);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setPlaying(false);
      setStep(last);
    }
    if (!root.current) return;
    const io = new IntersectionObserver(([e]) => setOnScreen(!!e?.isIntersecting), { rootMargin: '-25% 0px' });
    io.observe(root.current);
    return () => io.disconnect();
  }, [last]);

  useEffect(() => {
    if (!playing || !onScreen) return;
    const id = window.setTimeout(() => setStep((x) => (x === last ? 0 : x + 1)), durations[step]);
    return () => window.clearTimeout(id);
  }, [playing, onScreen, step, last, durations]);

  const toggle = useCallback(() => setPlaying((p) => !p), []);
  return { root, step, playing, onScreen, toggle };
}
