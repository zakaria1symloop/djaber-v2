'use client';
// Section 2, under the scene: the figures of the page (CHN-07) and the agent prepared from past conversations (AGT-03).
import { formatNumber } from '@djaber/shared';
import { Ltr, cn } from '@djaber/ui';
import type { ReactNode } from 'react';
import { useT } from '@/lib/i18n';
import { IMPRESSIONS, PAGE_FIGURES } from './posts';

const K = 'public.vitrine.page';
const top = Math.max(...IMPRESSIONS) * 1.06;
const points = IMPRESSIONS.map((v, i) => [(i / (IMPRESSIONS.length - 1)) * 100, 100 - (v / top) * 100] as const);
const path = points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join('');

function Panel({ title, text, children, className }: { title: string; text: string; children: ReactNode; className?: string }) {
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

export function FiguresPanel() {
  const t = useT();
  const number = (v: number) => <Ltr className="tabular-nums">{formatNumber(v)}</Ltr>;
  return (
    <Panel title={t(`${K}.figures`)} text={t(`${K}.figures.text`)}>
      <dl className="m-0 flex flex-wrap items-end gap-x-10 gap-y-4 px-5 pt-6 md:px-8 md:pt-8">
        <div className="flex flex-col-reverse gap-1 max-sm:w-full">
          <dt className="text-[14px] text-text-secondary">{t(`${K}.figures.impressions`)}</dt>
          <dd className="m-0 text-[44px] font-semibold leading-none tracking-[-0.035em] md:text-[56px]">{number(PAGE_FIGURES.impressions)}</dd>
        </div>
        {(['fans', 'engagements'] as const).map((k) => (
          <div key={k} className="flex flex-col-reverse gap-1">
            <dt className="text-[14px] text-text-secondary">{t(`${K}.figures.${k}`)}</dt>
            <dd className="m-0 text-[24px] font-semibold leading-none tracking-[-0.02em]">{number(PAGE_FIGURES[k])}</dd>
          </div>
        ))}
      </dl>
      <div aria-hidden dir="ltr" className="mt-auto h-[150px] px-5 pt-8 md:h-[190px] md:px-8">
        <div className="relative h-full">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
            <path d={`${path}L100 100L0 100Z`} fill="var(--ink-raised-high)" />
            <path d={path} fill="none" stroke="var(--text-primary)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </svg>
          <span className="absolute end-0 size-3 -translate-y-1/2 translate-x-1/2 rounded-full bg-text-primary ring-4 ring-ink-surface" style={{ top: `${points.at(-1)![1]}%` }} />
        </div>
      </div>
    </Panel>
  );
}

export function AgentPanel() {
  const t = useT();
  const asked = [
    { id: 'price', lang: 'fr' },
    { id: 'stock', lang: 'ar' },
    { id: 'delivery', lang: 'fr' },
  ] as const;
  return (
    <Panel title={t(`${K}.agent`)} text={t(`${K}.agent.text`)}>
      <ul className="m-0 flex flex-wrap items-start gap-2 px-5 pt-6 md:px-8 md:pt-8">
        {asked.map((q) => (
          <li key={q.id} lang={q.lang} dir={q.lang === 'ar' ? 'rtl' : 'ltr'} className={cn('rounded-[18px] rounded-es-[5px] bg-ink-raised-high px-4 py-2 text-[15px]', q.lang === 'ar' && '[font-family:var(--font-arabic)]')}>
            {t(`${K}.agent.ask.${q.id}`)}
          </li>
        ))}
      </ul>
      <div className="mt-auto pt-6">
        <div className="mx-5 rounded-t-[16px] bg-text-primary px-5 pb-3 pt-4 text-ink-base md:mx-8 md:px-6">
          <p className="pb-2 text-[15px] font-semibold">{t(`${K}.agent.sheet`)}</p>
          <dl className="m-0 text-[15px]">
            {(['languages', 'tone', 'questions'] as const).map((k) => (
              <div key={k} className="flex justify-between gap-4 border-t border-ink-base/10 py-2.5">
                <dt className="shrink-0 text-ink-base/65">{t(`${K}.agent.${k}`)}</dt>
                <dd className="m-0 text-end font-medium">{t(`${K}.agent.${k}.value`)}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </Panel>
  );
}
