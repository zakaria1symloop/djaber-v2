'use client';
// Pieces shared by the sections of the vitrine (15-vitrine §1): the title row, amounts, the rows and
// panels of a scene, the facts under it, its button.
import { formatNumber } from '@djaber/shared';
import { Ltr, cn } from '@djaber/ui';
import { Pause, Play } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { useT } from '@/lib/i18n';

export const Dzd = ({ value }: { value: number }) => <Ltr className="whitespace-nowrap tabular-nums">{`${formatNumber(value)} DA`}</Ltr>;
/** Delay of an entrance (`.write`, `.pop` of page-section.module.css). */
export const wait = (seconds: number) => ({ '--wait': `${seconds}s` }) as CSSProperties;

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

/** One line of a sheet: what it is, its value (inside a `<dl>`). */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex h-11 items-center justify-between gap-4 border-t border-line-edge text-[15px]">
      <dt className="shrink-0 text-text-secondary">{label}</dt>
      <dd className="m-0 truncate text-end font-medium">{children}</dd>
    </div>
  );
}

/** Panel under a scene. */
export function Panel({ title, text, children, className }: { title: string; text: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn('flex min-w-0 flex-col overflow-hidden rounded-[24px] border border-line-edge bg-ink-surface', className)}>
      <div className="flex flex-col gap-2 p-5 pb-0 md:p-8 md:pb-0">
        <h3 className="text-[22px] font-semibold leading-tight tracking-[-0.015em] md:text-[24px] rtl:tracking-normal">{title}</h3>
        <p className="max-w-[46ch] text-pretty text-[15px] leading-relaxed text-text-secondary">{text}</p>
      </div>
      {children}
    </section>
  );
}
