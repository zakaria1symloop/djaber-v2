// The merchant's phone and the notification of Djaber (NTF-01, `shipment.delivered`), shared by the sections of the vitrine and by
// what links them (handover.tsx). Every measure is in `em`: the font size of the phone gives its size.
import { formatNumber } from '@djaber/shared';
import { Ltr, cn } from '@djaber/ui';
import type { HTMLAttributes, ReactNode } from 'react';
import { useT } from '@/lib/i18n';
import { DjaberNodes } from './glyphs';
import { COLLECTED } from './road';

/** Width of the phone in `em`: a phone of 288 px is `text-[16px]`. */
export const PHONE = { w: 18, h: 37.4 } as const;
export const ORDER_NUMBER = 'CMD-1042';
export const clock = (minutes: number) => [Math.floor(minutes / 60) % 24, Math.floor(minutes) % 60].map((n) => String(n).padStart(2, '0')) as [string, string];

export function Phone({ minutes, children, className, ...rest }: { minutes: number; children: ReactNode; className?: string } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div data-phone className={cn('shrink-0 rounded-[3em] border border-line-lit bg-ink-raised p-[0.56em]', className)} style={{ width: `${PHONE.w}em`, height: `${PHONE.h}em` }} {...rest}>
      <div className="relative flex h-full flex-col overflow-hidden rounded-[2.45em] border border-line-hairline bg-ink-base text-text-primary">
        <div className="flex h-[2.5em] shrink-0 items-center justify-between px-[1.6em]">
          <Ltr className="w-[2.6em] text-[0.82em] font-semibold tabular-nums">{clock(minutes).join(':')}</Ltr>
          <span className="h-[1.3em] w-[4.6em] rounded-full bg-ink-raised-high" />
          <span className="flex w-[2.13em] justify-end">
            <span className="flex h-[0.7em] w-[1.4em] items-center rounded-[0.22em] border border-text-secondary p-[0.09em]">
              <span className="h-full w-3/4 rounded-[0.1em] bg-text-primary" />
            </span>
          </span>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Notice({ title, children, className, ...rest }: { title: string; children: ReactNode; className?: string } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('flex items-center gap-[0.7em] rounded-[1.15em] bg-text-primary py-[0.65em] pe-[1.1em] ps-[0.65em] text-ink-base', className)} {...rest}>
      <span className="flex size-[2.5em] shrink-0 items-center justify-center rounded-[0.65em] bg-ink-base text-text-primary">
        <DjaberNodes className="size-[1.55em]" />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-semibold leading-tight">{title}</span>
        <span className="truncate text-[0.88em] leading-snug text-ink-base/70">{children}</span>
      </span>
    </div>
  );
}

/** « Colis livré · CMD-1042 · 6 800 DA »: the end of the delivery section, seen by the merchant. */
export function SaleNotice(rest: { className?: string } & HTMLAttributes<HTMLDivElement>) {
  const t = useT();
  return (
    <Notice title={t('public.vitrine.sale.title')} {...rest}>
      <Ltr className="whitespace-nowrap tabular-nums">{`${ORDER_NUMBER} · ${formatNumber(COLLECTED)} DA`}</Ltr>
    </Notice>
  );
}
