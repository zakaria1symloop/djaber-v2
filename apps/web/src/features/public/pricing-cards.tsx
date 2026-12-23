'use client';
// Plans of the public pricing page and their button, shared with the landing (Figma "PUB — Pricing page (plans · FAQ · CTA)", PUB-02):
// plans from `GET /plans` (the API lists `Plan.isActive && visibleOnPricing` only — "Agence" is a private offer),
// price per cycle, "Populaire" = `isFeatured` (white board), feature lines, CTA → sign-up with the 14-day trial (D60).
import { formatNumber } from '@djaber/shared';
import { Ltr, buttonClass, cn } from '@djaber/ui';
import type { Cycle } from '@/features/billing/logic';
import { Link } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { cardPrice, isFree, planIntentHref, planLines, signupHref, type PublicPlan } from './logic';
import { BOARD, LARGE_BUTTON, WHITE_BOARD } from './page';

/** The button of a plan. full-test 15/11 PUBLIC-13: a signed-in member goes to Plan & facturation with this plan (route map /pricing). */
export function PlanAction({ plan: p, cycle, className }: { plan: PublicPlan; cycle: Cycle; className?: string }) {
  const t = useT();
  const signedIn = useSession().status === 'authenticated';
  return (
    <Link href={signedIn ? planIntentHref({ plan: p.slug, cycle }) : signupHref(p, cycle)} className={buttonClass({ variant: 'primary', className })} data-testid={`pricing-cta-${p.slug}`}>
      {signedIn ? t('public.pricing.cta.member') : isFree(p) || p.trialDays <= 0 ? t('public.pricing.cta.free') : t('public.pricing.cta.trial', { days: p.trialDays })}
    </Link>
  );
}

/** The plans one under the other, the popular one on the white board (15-vitrine §9; the boards of the landing, without their cords). */
export function PricingCards({ plans, cycle }: { plans: PublicPlan[]; cycle: Cycle }) {
  const t = useT();
  if (!plans.length) return <p className="text-[16px] text-text-muted">{t('public.pricing.empty')}</p>;
  return (
    <div className="flex w-full flex-col gap-3" data-testid="pricing-cards" data-cycle={cycle}>
      {plans.map((p) => {
        const free = isFree(p);
        const light = p.isFeatured;
        const soft = light ? 'text-ink-base/70' : 'text-text-secondary';
        return (
          <article
            key={p.id}
            className={cn(light ? WHITE_BOARD : BOARD, 'grid gap-x-10 gap-y-6 px-5 py-7 sm:px-8 md:grid-cols-[270px_minmax(0,1fr)] md:py-9 lg:grid-cols-[300px_minmax(0,1fr)_190px] lg:items-center lg:px-10 xl:grid-cols-[330px_minmax(0,1fr)_200px]')}
            data-testid="pricing-plan"
            data-plan={p.slug}
            data-featured={light ? 'true' : undefined}
          >
            <div className="flex flex-col">
              <h2 className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[24px] font-semibold leading-tight tracking-[-0.015em] rtl:tracking-normal">
                {p.name}
                {light ? <span className="rounded-full bg-ink-base px-3 py-1 text-[13px] font-medium tracking-normal text-text-primary">{t('public.pricing.badge.featured')}</span> : null}
              </h2>
              {p.description ? <p className={cn('pt-1 text-pretty text-[15px] leading-snug', soft)}>{p.description}</p> : null}
              <p className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 pt-4">
                <Ltr className="text-[56px] font-bold leading-none tracking-[-0.06em] tabular-nums sm:text-[64px]">{formatNumber(cardPrice(p, cycle))}</Ltr>
                <span className={cn('whitespace-nowrap text-[16px]', soft)}>{free || cycle === 'monthly' ? t('public.pricing.unit.monthly') : t('public.pricing.unit.yearly')}</span>
              </p>
              {!free && cycle === 'yearly' ? <p className={cn('pt-2 text-[15px]', soft)}>{t('public.pricing.billedYearly', { amount: formatNumber(p.priceYearly) })}</p> : null}
            </div>
            <ul className={cn('m-0 list-none gap-x-8 border-t p-0 pt-5 text-[16px] leading-snug md:border-t-0 md:pt-0 xl:columns-2', light ? 'border-ink-base/15' : 'border-line-edge')}>
              {planLines(p, t, formatNumber).map((line) => (
                <li key={line} className="break-inside-avoid py-[6px]">
                  {line}
                </li>
              ))}
            </ul>
            <PlanAction plan={p} cycle={cycle} className={cn('w-full md:max-lg:col-span-2', LARGE_BUTTON, light && '!border-ink-base !bg-ink-base !text-text-primary')} />
          </article>
        );
      })}
    </div>
  );
}
