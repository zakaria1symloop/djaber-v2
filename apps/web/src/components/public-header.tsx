'use client';
// PublicLayout header (02-next-route-map §1, PUB-01; Figma "PUB — Legal (CMS) · Landing & help · Meta data-deletion
// status" / "PUB — Pricing page" header row): logo · Fonctionnalités · Tarifs · Aide · Statut · FR · AR · EN · Se connecter ·
// "Essai gratuit 14 j". The current section is lit. Below 1024 px the four links move into a "Menu" dropdown.
// Vitrine redesign (15-vitrine §2): stays at the top while scrolling, plain text on black like the footer, no line, nothing moves; on
// phones the menu also holds FR · AR · EN, each line 44 px high.
// `actions` replaces the two account links (status page: "S'abonner aux incidents" + "Ouvrir Djaber").
import { buttonClass, cn, Menu, MenuItem, MenuSeparator } from '@djaber/ui';
import { Menu as MenuIcon } from 'lucide-react';
import { Suspense, type ReactNode } from 'react';
import { LocaleSwitch } from '@/components/auth/auth-card';
import { Logo } from '@/components/shell/sidebar';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import { PUBLIC_NAV } from '@/features/public/logic';
import { routing } from '@/i18n/routing';
import { useLocaleCode, useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';

const row = 'min-h-11 !px-3 !text-[15px]';
const isCurrent = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

/**
 * `wideActions`: long custom actions (status page) — the inline links then need ≥ 1280 px instead of ≥ 1024 px.
 * `menuAction`: a custom action too long for a phone header; below 640 px it is the first line of the menu.
 */
export function PublicHeader({ actions, wideActions, menuAction }: { actions?: ReactNode; wideActions?: boolean; menuAction?: { label: string; onSelect: () => void } }) {
  const t = useT();
  const pathname = usePathname();
  const router = useRouter();
  const locale = useLocaleCode();
  const signedIn = useSession().status === 'authenticated';
  return (
    <header className="sticky top-0 z-40 bg-ink-base/85 backdrop-blur-md" data-testid="public-header">
      <div className="mx-auto flex h-16 max-w-[1344px] items-center gap-2 px-4 sm:gap-4 md:h-[72px] md:px-12 lg:gap-8">
        <Link href="/" aria-label="Djaber.ai" className="shrink-0">
          <Logo />
        </Link>
        <nav aria-label={t('public.nav.label')} className={cn('flex items-center gap-6', wideActions ? 'max-xl:hidden' : 'max-lg:hidden')}>
          {PUBLIC_NAV.map((n) => {
            const current = isCurrent(pathname, n.href);
            return (
              <Link
                key={n.href}
                href={n.href}
                aria-current={current ? 'page' : undefined}
                className={cn('whitespace-nowrap py-[11px] text-[15px] leading-[22px] hover:text-text-primary', current ? 'text-text-primary' : 'text-text-secondary')}
              >
                {t(n.key)}
              </Link>
            );
          })}
        </nav>
        <div className="ms-auto flex min-w-0 items-center gap-1 sm:gap-4 md:gap-[18px]">
          <Suspense>
            <LocaleSwitch plain className="max-sm:hidden" />
          </Suspense>
          <span className={cn('max-[359px]:-mx-1.5', wideActions ? 'xl:hidden' : 'lg:hidden')}>
            <Menu
              trigger={
                <button type="button" className={buttonClass({ variant: 'ghost', size: 'sm', className: '!size-11 !p-0' })} aria-label={t('public.nav.menu')} data-testid="public-nav-menu">
                  <MenuIcon className="size-5" aria-hidden />
                </button>
              }
            >
              {menuAction ? (
                <div className="sm:hidden">
                  <MenuItem className={row} onSelect={menuAction.onSelect}>{menuAction.label}</MenuItem>
                  <MenuSeparator />
                </div>
              ) : null}
              {PUBLIC_NAV.map((n) => (
                <MenuItem key={n.href} className={row} onSelect={() => router.push(n.href)}>
                  {t(n.key)}
                </MenuItem>
              ))}
              {signedIn ? null : (
                <MenuItem className={cn(row, 'sm:hidden')} onSelect={() => router.push('/login')}>
                  {t('public.header.login')}
                </MenuItem>
              )}
              <div className="sm:hidden">
                <MenuSeparator />
                {routing.locales.map((l) => (
                  <MenuItem key={l} lang={l} aria-current={l === locale ? 'true' : undefined} className={cn(row, l === locale ? 'text-text-primary' : 'text-text-secondary')} onSelect={() => router.replace(pathname + window.location.search, { locale: l })}>
                    {t(`public.lang.${l}`)}
                  </MenuItem>
                ))}
              </div>
            </Menu>
          </span>
          {actions ?? (signedIn ? (
            // full-test 15/11 PUBLIC-13: a signed-in member opens the app (as on /status), not « Se connecter / Essai gratuit »
            <Link href="/home" className={buttonClass({ variant: 'primary', className: 'shrink-0 !whitespace-nowrap' })} data-testid="public-open-app">
              {t('status.openApp')}
            </Link>
          ) : (
            <>
              <Link href="/login" className="whitespace-nowrap py-[11px] text-[15px] leading-[22px] text-text-secondary hover:text-text-primary max-sm:hidden">
                {t('public.header.login')}
              </Link>
              <Link href="/signup" className={buttonClass({ variant: 'primary', className: 'shrink-0 !whitespace-nowrap max-[359px]:!px-2.5 max-[359px]:!text-[13px]' })}>
                {t('public.header.trial')}
              </Link>
            </>
          ))}
        </div>
      </div>
    </header>
  );
}
