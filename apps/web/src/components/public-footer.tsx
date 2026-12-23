'use client';
// PublicLayout footer (PUB-01; Figma "PUB — Pricing page" footer row: © Djaber.ai 2026 · Conditions · Confidentialité ·
// Supprimer mon compte · Statut · Contact; "PUB — Legal (CMS) …": legal links, account deletion, status, store badges).
// Vitrine (15-vitrine §8): the links in one line (two columns on phones), then the copyright and the stores; plain text, nothing moves.
// The FR · AR · EN switch is repeated here on phones (the header hides it below 640 px).
import { Ltr } from '@djaber/ui';
import { Suspense } from 'react';
import { LocaleSwitch } from '@/components/auth/auth-card';
import { LEGAL_FOOTER_KEYS, supportMailto } from '@/features/public/logic';
import { Link } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';

const link = 'max-md:py-[11px] hover:text-text-primary';

export function PublicFooter() {
  const t = useT();
  return (
    <footer className="mt-auto" data-testid="public-footer">
      <div className="mx-auto flex max-w-[1344px] flex-col gap-7 px-4 pb-8 pt-10 text-[15px] leading-[22px] text-text-secondary md:gap-8 md:px-12 md:pb-10 md:pt-12">
        <nav aria-label={t('public.footer.label')} className="grid grid-flow-col grid-cols-[auto_auto] grid-rows-4 justify-between gap-x-4 md:flex md:flex-wrap md:justify-start md:gap-x-5 md:gap-y-4 md:text-[14px] xl:gap-x-8 xl:text-[15px]">
          {LEGAL_FOOTER_KEYS.map((k) => (
            <Link key={k} href={`/legal/${k}`} className={link}>
              {t(`public.footer.${k}`)}
            </Link>
          ))}
          <Link href="/account/deletion" className={link}>
            {t('public.footer.deleteAccount')}
          </Link>
          <Link href="/status" className={link}>
            {t('public.footer.status')}
          </Link>
          {/* visitors: /help/contact needs a session, the support mailbox does not */}
          <a href={supportMailto(t('public.contact.subject'))} className={link} data-testid="footer-contact">
            {t('public.footer.contact')}
          </a>
        </nav>
        <div className="flex flex-col gap-5 text-[14px] text-text-muted md:flex-row-reverse md:items-center md:justify-between">
          <div className="flex flex-col gap-x-8 gap-y-1.5 md:flex-row" aria-label={t('public.footer.stores')} role="group">
            {(['googlePlay', 'appStore'] as const).map((s) => (
              <span key={s} data-testid={`store-${s}`}>
                {t(`public.footer.${s}`)} · {t('public.footer.storesSoon')}
              </span>
            ))}
          </div>
          <div className="flex items-center justify-between gap-4">
            <Ltr>{t('public.footer.copyright', { year: new Date().getFullYear() })}</Ltr>
            <Suspense>
              <LocaleSwitch plain className="sm:hidden" />
            </Suspense>
          </div>
        </div>
      </div>
    </footer>
  );
}
