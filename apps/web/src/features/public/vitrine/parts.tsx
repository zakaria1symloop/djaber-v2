'use client';
// Pieces shared by the sections of the vitrine (15-vitrine §1): the title row, the facts under a scene, the scene button.
import { cn } from '@djaber/ui';
import { Pause, Play, RotateCcw } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '@/lib/i18n';

export function VitrineSection({ id, title, text, children }: { id: string; title: string; text: string; children: ReactNode }) {
  return (
    <section className="w-full border-b border-line-hairline" aria-labelledby={`vitrine-${id}`} data-testid={`vitrine-${id}`}>
      <div className="mx-auto flex w-full max-w-[1344px] flex-col gap-8 px-4 py-16 md:px-12 md:py-24">
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-end lg:gap-12">
          <h2 id={`vitrine-${id}`} className="max-w-[17ch] font-display text-[clamp(1.9rem,7.6vw,2.75rem)] font-bold leading-[1.08] tracking-[-0.02em] xl:text-[52px] rtl:leading-[1.3] rtl:tracking-normal">
            {title}
          </h2>
          <p className="max-w-[560px] text-[17px] leading-relaxed text-text-secondary">{text}</p>
        </div>
        {children}
      </div>
    </section>
  );
}

/** `prefix`.`key` is the title of a fact, `prefix`.`key`.text its sentence. */
export function Facts({ prefix, keys, className, testid }: { prefix: string; keys: readonly string[]; className?: string; testid: string }) {
  const t = useT();
  return (
    <ul className={cn('grid grid-cols-1 gap-x-8 gap-y-6 min-[480px]:grid-cols-2 lg:grid-cols-4', className)} data-testid={testid}>
      {keys.map((f) => (
        <li key={f} className="flex flex-col gap-1.5">
          <span className="text-[20px] font-semibold leading-tight tracking-[-0.01em] rtl:tracking-normal">{t(`${prefix}.${f}`)}</span>
          <span className="text-[14.5px] leading-relaxed text-text-secondary">{t(`${prefix}.${f}.text`)}</span>
        </li>
      ))}
    </ul>
  );
}

export function SceneButton({ state, onClick, testid, className }: { state: 'playing' | 'paused' | 'finished'; onClick: () => void; testid: string; className?: string }) {
  const t = useT();
  const label = t(state === 'playing' ? 'public.hero.stage.pause' : state === 'paused' ? 'public.hero.stage.play' : 'public.vitrine.replay');
  const Icon = state === 'playing' ? Pause : state === 'paused' ? Play : RotateCcw;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn('flex size-10 shrink-0 items-center justify-center rounded-full border border-line-lit text-text-secondary transition-colors hover:bg-ink-raised-high hover:text-text-primary', className)}
      data-testid={testid}
    >
      <Icon className={cn('size-4', state !== 'playing' && 'rtl:-scale-x-100')} aria-hidden />
    </button>
  );
}
