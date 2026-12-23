'use client';
// The frame of the public pages other than the landing (15-vitrine §9): same margins as the header and the footer, the title of the
// page at the start, one calm column of text, boards like those of the landing. Nothing moves.
import { Ltr, cn } from '@djaber/ui';
import { Fragment, type HTMLAttributes, type ReactNode } from 'react';
import s from './calm.module.css';

export const calm = s.calm!;
export const formStyle = s.form!;
export const fieldStyle = s.fields!;
export const sentence = s.sentence!;

/** The boards of the landing: dark, or white for the one that counts. */
export const BOARD = 'rounded-[18px] border border-line-edge bg-ink-raised text-text-primary';
export const WHITE_BOARD = 'rounded-[18px] border border-text-primary bg-text-primary text-ink-base';
export const TITLE = 'font-display font-bold tracking-[-0.03em] [overflow-wrap:anywhere] rtl:tracking-normal';
const PAGE_TITLE = 'text-[clamp(2rem,1.35rem+2.7vw,3.5rem)] leading-[1.08] rtl:leading-[1.3]';
/** Title of a document (guide, legal text): long titles stay on a few lines. */
const DOC_TITLE = 'text-[clamp(1.75rem,1.4rem+1.5vw,2.6rem)] leading-[1.12] rtl:leading-[1.35]';
export const LARGE_BUTTON = '!min-h-12 !px-6 !text-[16px]';

export function PublicPage({ children, className, narrow, ...rest }: { children: ReactNode; className?: string; narrow?: boolean } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn(calm, 'mx-auto flex w-full flex-col px-4 pb-16 pt-8 md:px-12 md:pb-24 md:pt-14', narrow ? 'max-w-[816px] gap-7 md:gap-9' : 'max-w-[1344px] gap-9 md:gap-12', className)} {...rest}>
      {children}
    </div>
  );
}

/** The figures of the display font are uneven (« 0 DA » reads « o DA »): they are written in the font of the text, an amount from left to right. */
export function Digits({ children }: { children: string }) {
  // [text, figure, " DA" or undefined, text, …]
  return children.split(/(\d+(?:[\s\u00a0\u202f]\d{3})*)([\s\u00a0]DA\b)?/).map((part, i, all) => {
    if (i % 3 === 0) return <Fragment key={i}>{part}</Fragment>;
    if (i % 3 === 2) return null;
    return (
      <Ltr key={i} className="whitespace-nowrap">
        <span className="font-sans tracking-[-0.05em]">{part}</span>
        {all[i + 1]}
      </Ltr>
    );
  });
}

export function PageTitle({ title, sub, document, className, ...rest }: { title: string; sub?: ReactNode; document?: boolean; className?: string } & Omit<HTMLAttributes<HTMLHeadingElement>, 'title'>) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-3 md:gap-4', className)}>
      <h1 className={cn(TITLE, 'text-balance', document ? DOC_TITLE : PAGE_TITLE)} {...rest}>
        <Digits>{title}</Digits>
      </h1>
      {sub ? <p className="max-w-[62ch] text-pretty text-[16px] leading-relaxed text-text-secondary md:text-[18px]">{sub}</p> : null}
    </div>
  );
}

/** A remark about the page itself (language missing, preview). */
export function Note({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="w-full rounded-[10px] bg-ink-raised px-4 py-3 text-[15px] leading-relaxed text-text-primary">
      {children}
    </div>
  );
}
