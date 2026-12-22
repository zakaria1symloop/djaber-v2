'use client';
// Pieces shared by the sections of the vitrine (15-vitrine §1): the title row, the facts under a scene, the scene button.
import { cn } from '@djaber/ui';
import { Pause, Play } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '@/lib/i18n';

export function VitrineSection({ id, title, text, children }: { id: string; title: string; text: string; children: ReactNode }) {
  return (
    <section className="w-full border-b border-line-hairline" aria-labelledby={`vitrine-${id}`} data-testid={`vitrine-${id}`}>
      <div className="mx-auto w-full max-w-[1344px] px-4 py-16 md:px-12 md:py-24">
        <div className="grid gap-4 pb-8 md:pb-10 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-end lg:gap-12">
          <h2 id={`vitrine-${id}`} className="max-w-[17ch] font-display text-[clamp(1.9rem,7.6vw,2.75rem)] font-bold leading-[1.08] tracking-[-0.02em] xl:text-[52px] rtl:leading-[1.3] rtl:tracking-normal">
            {title}
          </h2>
          <p className="max-w-[560px] text-pretty text-[17px] leading-relaxed text-text-secondary">{text}</p>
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

/** A fact with its details: title and sentence, then rows « label … value ». Three side by side from 1024 px. */
export function DetailedFacts({ prefix, facts, testid }: { prefix: string; facts: readonly { key: string; rows: readonly { key: string; value: ReactNode }[] }[]; testid: string }) {
  const t = useT();
  return (
    <ul className="grid gap-x-12 gap-y-12 lg:grid-cols-3" data-testid={testid}>
      {facts.map((f) => (
        <li key={f.key} className="grid content-start gap-x-12 gap-y-4 md:max-lg:grid-cols-2">
          <div className="flex flex-col gap-1.5 lg:min-h-[84px]">
            <h3 className="text-[20px] font-semibold leading-tight tracking-[-0.01em] rtl:tracking-normal">{t(`${prefix}.${f.key}`)}</h3>
            <p className="text-pretty text-[14.5px] leading-relaxed text-text-secondary">{t(`${prefix}.${f.key}.text`)}</p>
          </div>
          <dl className="m-0 border-t border-line-edge text-[15px]">
            {f.rows.map((r) => (
              <div key={r.key} className="flex min-h-12 items-center justify-between gap-4 border-b border-line-hairline py-2.5">
                <dt className="text-text-secondary">{t(`${prefix}.${f.key}.${r.key}`)}</dt>
                <dd className="m-0 text-end font-medium">{r.value}</dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ul>
  );
}

export function SceneButton({ playing, onClick, testid, className }: { playing: boolean; onClick: () => void; testid: string; className?: string }) {
  const t = useT();
  const label = t(playing ? 'public.hero.stage.pause' : 'public.hero.stage.play');
  const Icon = playing ? Pause : Play;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn('flex size-10 shrink-0 items-center justify-center rounded-full border border-line-lit text-text-secondary transition-colors hover:bg-ink-raised-high hover:text-text-primary', className)}
      data-testid={testid}
    >
      <Icon className={cn('size-4', !playing && 'rtl:-scale-x-100')} aria-hidden />
    </button>
  );
}
