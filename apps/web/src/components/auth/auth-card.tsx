'use client';
// The account pages (login, sign-up, password, e-mail, invitation, new shop): one column on black — logo + tagline, title,
// description, form (Figma "AUTH — Login — default"; look of the public site: 15-vitrine §9).
import { useDocumentTitle } from '@/lib/document-title';
import { cn, type Tone } from '@djaber/ui';
import { useSearchParams } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { Logo } from '@/components/shell/sidebar';
import { Digits, TITLE, calm, fieldStyle, formStyle } from '@/features/public/page';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { useLocaleCode, useT } from '@/lib/i18n';

export function AuthCard({
  title,
  description,
  badge,
  children,
  footer,
  wide,
}: {
  title: string;
  description?: ReactNode;
  badge?: { label: string; tone: Tone };
  children?: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useDocumentTitle(title);
  const t = useT();
  return (
    <div className={cn(calm, formStyle, fieldStyle, 'w-full', wide ? 'max-w-[460px]' : 'max-w-[420px]')}>
      <div className="flex items-center gap-2.5">
        <Logo compact />
        <div>
          <div className="ts-display-s text-[19px] leading-none">
            Djaber<span className="text-text-secondary">.ai</span>
          </div>
          <div className="mt-1 text-[14px] leading-tight text-text-muted">{t('auth.tagline')}</div>
        </div>
      </div>
      {badge ? (
        <p className="mt-9 w-fit rounded-full border border-line-lit px-3.5 py-1 text-[14px] text-text-primary">{badge.label}</p>
      ) : null}
      <h1 className={cn(TITLE, 'text-balance text-[clamp(1.85rem,1.6rem+1vw,2.35rem)] leading-[1.12] rtl:leading-[1.35]', badge ? 'mt-4' : 'mt-9')}>
        <Digits>{title}</Digits>
      </h1>
      {description ? <p className="mt-3 text-pretty text-[16px] leading-relaxed text-text-secondary">{description}</p> : null}
      {children ? <div className="mt-7">{children}</div> : null}
      {footer ? <div className="mt-7 text-[15px] leading-relaxed text-text-secondary">{footer}</div> : null}
      {/* full-test 15/11 PUBLIC-14: FR · AR · EN under every auth card (forgot / reset password, verify e-mail, invitation —
          a user who opens an e-mail link in the wrong language can change it), not only on login / sign-up */}
      <Suspense>
        <LocaleSwitch plain className="mt-6 !justify-start gap-6" />
      </Suspense>
    </div>
  );
}

/** FR · AR · EN — keeps the current path and query. `plain`: the font of the links around it, 44 px high (public header and footer). */
export function LocaleSwitch({ className, plain }: { className?: string; plain?: boolean }) {
  const t = useT();
  const locale = useLocaleCode();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  return (
    <div role="group" aria-label={t('auth.language')} className={cn('flex items-center justify-center gap-3', plain && '-my-[11px]', className)}>
      {routing.locales.map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          aria-pressed={l === locale}
          onClick={() => {
            const q = search.toString();
            router.replace(`${pathname}${q ? `?${q}` : ''}`, { locale: l });
          }}
          className={cn('uppercase', plain ? 'py-[11px] text-[14px] font-medium leading-[22px]' : 'ts-label-meta', l === locale ? 'text-text-primary' : 'text-text-muted hover:text-text-secondary')}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

export function AuthLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <Link href={href} className={cn('text-text-primary underline decoration-line-lit underline-offset-4 hover:decoration-white', className)}>
      {children}
    </Link>
  );
}

/** Small link under a field ("Mot de passe oublié ?"). */
export function MetaLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="w-fit py-1.5 text-[15px] text-text-secondary hover:text-text-primary">
      {children}
    </Link>
  );
}
